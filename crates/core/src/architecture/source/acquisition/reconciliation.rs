//! A read-only view of the existing acquisition merge. No plan database. The
//! receiver recomputes the plan under the same grants before preview or refresh.
use super::*;

// Match only exact, unique files. The graph can drop an import while
// leaving its source in the checkout, or start using a duplicate elsewhere.
// Count those cases in the full shared inventory before moving any edits.
pub(super) fn renames(
    repo: &BrowserSources,
    base: &BTreeMap<String, String>,
    upstream: &Report,
) -> BTreeMap<String, String> {
    if repo.partial() || base.keys().all(|from| upstream.files.contains_key(from)) {
        return BTreeMap::new();
    }
    let mut by_hash = BTreeMap::new();
    for (from, hash) in base {
        by_hash
            .entry(hash.as_str())
            .and_modify(|v| *v = None)
            .or_insert(Some(from));
    }
    let mut current = BTreeMap::new();
    for path in repo.paths() {
        if let Some(hash) = repo.fingerprint(path).filter(|h| by_hash.contains_key(h)) {
            current
                .entry(hash)
                .and_modify(|v| *v = None)
                .or_insert(Some(path));
        }
    }
    let mut moves = BTreeMap::new();
    for (to, next) in &upstream.files {
        let hash = next.hash.as_str();
        let Some(&Some(from)) = by_hash.get(hash) else {
            continue;
        };
        if !base.contains_key(to)
            && !upstream.files.contains_key(from)
            && current.get(hash) == Some(&Some(to.as_str()))
            && extension(from) == extension(to)
            && !repo.occupied(from)
        {
            moves.insert(from.clone(), to.clone());
        }
    }
    moves
}

pub(super) fn target_occupied(tree: &Tree, target: &str) -> bool {
    let path = target.to_lowercase();
    let dir = format!("{path}/");
    tree.keys().any(|key| {
        let key = key.to_lowercase();
        key == path
            || key.starts_with(&dir)
            || path
                .strip_prefix(&key)
                .is_some_and(|tail| tail.starts_with('/'))
    })
}

pub(super) struct Plan<'a> {
    pub base: &'a Report,
    pub base_hashes: &'a BTreeMap<String, String>,
    pub upstream: &'a Report,
    pub tree: &'a Tree,
    pub root: &'a str,
    pub incoming: &'a BTreeMap<String, String>,
    pub renames: &'a BTreeMap<String, String>,
    pub conflicts: &'a [String],
    pub merges: &'a BTreeMap<String, String>,
}

pub(super) fn origin(report: &Report) -> Value {
    json!({"generation":report.generation,"commit":report.git["commit"],"tree":report.git["tree"]})
}

impl Plan<'_> {
    pub fn fingerprint(&self, p: &str, a: &Value) -> Result<String> {
        let generated = self
            .incoming
            .iter()
            .map(|(k, text)| (k, digest(text.as_bytes())))
            .collect::<BTreeMap<_, _>>();
        Ok(digest(&serde_json::to_vec(&(
            p,
            &a["id"],
            &a["revision"],
            self.root,
            self.upstream,
            generated,
            self.renames,
            self.conflicts,
            self.merges,
        ))?))
    }

    fn describe(&self, c: &Connection, p: &str, path: &str) -> Result<Value> {
        let base = self.base_hashes.get(path);
        let upstream = self.upstream.files.get(path).map(|f| &f.hash);
        let previous = self.tree.get(&baseline(path)).map(|f| &f["hash"]);
        let current = self.tree.get(path).map(|f| &f["hash"]);
        let conflict = self.conflicts.iter().any(|k| k == path);
        let generated =
            self.base.generated.contains(path) || self.upstream.generated.contains(path);
        let moved_to = self.renames.get(path);
        let state = if conflict {
            "conflict"
        } else if generated {
            "fixture-only"
        } else if moved_to.is_some() {
            "renamed"
        } else if base.is_none() && upstream.is_none() {
            "unmapped"
        } else if base.is_none() {
            "added"
        } else if upstream.is_none() || current.is_none() {
            "deleted"
        } else if base == upstream {
            if current == previous {
                "unchanged"
            } else {
                "design-only"
            }
        } else if current == previous {
            "upstream-only"
        } else {
            "both-edited"
        };
        let mut out = json!({"path":path,"classification":state,"baseHash":base,"annotatedBaseHash":previous,
          "designHash":current,"upstreamHash":upstream,"fixtureOnly":generated});
        if let Some(hash) = self.merges.get(path) {
            out["mergeMethod"] = json!(if path == PREVIEW {
                "scenario-ids"
            } else {
                "html-tags"
            });
            out["mergedHash"] = json!(hash);
        }
        if let Some(next) = moved_to {
            out["movedTo"] = json!(next);
        } else if let Some((from, _)) = self.renames.iter().find(|(_, to)| to.as_str() == path) {
            out["movedFrom"] = json!(from);
        }
        if !self.upstream.git.is_null() && upstream.is_some() {
            out["trackedAtHead"] = json!(self.upstream.git["blobs"][path].is_string());
        }
        if conflict {
            out["resolution"] = json!("Manual review required");
            if let (Some(next), Some(_), Some(file)) =
                (self.incoming.get(path), previous, self.tree.get(path))
            {
                if file["size"].as_u64().unwrap_or(u64::MAX) <= 4 * 1024 * 1024 {
                    if let Ok(design) = text(c, p, self.tree, path) {
                        if !design.contains('\0') {
                            let before = text(c, p, self.tree, &baseline(path))?;
                            out["hunks"] = patches::conflict_hunks(&before, &design, next);
                        }
                    }
                }
            }
        }
        Ok(out)
    }

    pub fn page(
        &self,
        c: &Connection,
        p: &str,
        a: &Value,
        b: usize,
        fingerprint: &str,
    ) -> Result<Value> {
        let mut paths = self
            .base_hashes
            .keys()
            .chain(self.upstream.files.keys())
            .chain(&self.base.generated)
            .chain(&self.upstream.generated)
            .chain(
                self.tree
                    .keys()
                    .filter(|k| k.as_str() != REPORT && !k.starts_with(CACHE)),
            )
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        paths.sort_by_key(|path| {
            if self.conflicts.contains(path) {
                0
            } else if self.merges.contains_key(*path)
                || path.ends_with(".css")
                || path.contains("/ui/")
                || path.contains("/components/")
            {
                1
            } else if self.upstream.generated.contains(*path) {
                3
            } else {
                2
            }
        });
        let offset = a["offset"].as_u64().unwrap_or(0) as usize;
        ensure!(offset <= paths.len(), "Invalid plan offset");
        let mut result = json!({"id":a["id"],"revision":a["revision"],"rootHash":self.root,"saved":false,
          "base":origin(self.base),"upstream":origin(self.upstream),"planHash":fingerprint,
          "total":paths.len(),"conflictCount":self.conflicts.len(),"items":[],"nextOffset":null});
        for (index, path) in paths.iter().enumerate().skip(offset).take(32) {
            let item = self.describe(c, p, path)?;
            result["items"].as_array_mut().unwrap().push(item);
            result["nextOffset"] = json!((index + 1 < paths.len()).then_some(index + 1));
            if !context::fits(&result, b)? {
                result["items"].as_array_mut().unwrap().pop();
                ensure!(index > offset, "Increase plan response budget");
                result["nextOffset"] = json!(index);
                break;
            }
        }
        context::bounded(result, b)
    }
}
