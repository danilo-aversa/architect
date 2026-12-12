//! A read-only view of the existing acquisition merge. No plan database. The
//! receiver recomputes the plan under the same grants before preview or refresh.
use super::*;

pub(super) struct Plan<'a> {
    pub base: &'a Report,
    pub base_hashes: &'a BTreeMap<String, String>,
    pub upstream: &'a Report,
    pub tree: &'a Tree,
    pub root: &'a str,
    pub incoming: &'a BTreeMap<String, String>,
    pub conflicts: &'a [String],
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
            self.conflicts,
        ))?))
    }

    fn moved_to(&self, path: &str) -> Option<&str> {
        let hash = self.base_hashes.get(path)?;
        if self.upstream.files.contains_key(path)
            || self.base_hashes.values().filter(|v| *v == hash).count() != 1
        {
            return None;
        }
        let mut candidates = self
            .upstream
            .files
            .iter()
            .filter(|(k, f)| !self.base_hashes.contains_key(*k) && &f.hash == hash);
        let (key, _) = candidates.next()?;
        candidates.next().is_none().then_some(key)
    }

    fn describe(&self, c: &Connection, p: &str, path: &str) -> Result<Value> {
        let base = self.base_hashes.get(path);
        let upstream = self.upstream.files.get(path).map(|f| &f.hash);
        let previous = self.tree.get(&baseline(path)).map(|f| &f["hash"]);
        let current = self.tree.get(path).map(|f| &f["hash"]);
        let conflict = self.conflicts.iter().any(|k| k == path);
        let generated =
            self.base.generated.contains(path) || self.upstream.generated.contains(path);
        let moved_to = self.moved_to(path);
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
        if let Some(next) = moved_to {
            out["movedTo"] = json!(next);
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
            } else if path.ends_with(".css")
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
