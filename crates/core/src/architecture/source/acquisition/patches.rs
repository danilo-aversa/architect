use super::*;
use imara_diff::{Algorithm, Diff, InternedInput};
use std::fmt::Write;
use std::ops::Range;

#[derive(PartialEq, Eq)]
struct Change {
    lines: Range<usize>,
    insert: String,
}

fn changes(before: &str, after: &str) -> Vec<Change> {
    let input = InternedInput::new(before, after);
    let diff = Diff::compute(Algorithm::Histogram, &input);
    diff.hunks()
        .map(|h| Change {
            lines: h.before.start as usize..h.before.end as usize,
            insert: input.after[h.after.start as usize..h.after.end as usize]
                .iter()
                .map(|&v| input.interner[v])
                .collect(),
        })
        .collect()
}

// Never guess which side to discard. Merge disjoint line edits and identical
// changes, leaving overlapping replacement or insertion sites for the author.
pub(super) fn merge(base: &str, design: &str, incoming: &str) -> Option<String> {
    if design == incoming || base == design {
        return Some(incoming.into());
    }
    if base == incoming {
        return Some(design.into());
    }
    let mut edits = changes(base, design);
    edits.extend(changes(base, incoming));
    edits.sort_by_key(|e| (e.lines.start, e.lines.end));
    edits.dedup();
    let lines = base.split_inclusive('\n').collect::<Vec<_>>();
    let mut output = String::new();
    let mut cursor = 0;
    let mut last = None;
    for edit in edits {
        // Inserting immediately before a changed line is disjoint. Two
        // different insertions at the same boundary are still a conflict.
        if edit.lines.start < cursor || edit.lines.is_empty() && last == Some(edit.lines.start) {
            return None;
        }
        output.extend(lines[cursor..edit.lines.start].iter().copied());
        output.push_str(&edit.insert);
        cursor = edit.lines.end;
        last = Some(edit.lines.start);
    }
    output.extend(lines[cursor..].iter().copied());
    Some(output)
}

// The same line boundaries as merge(), with bounded excerpts for manual review.
pub(super) fn conflict_hunks(base: &str, design: &str, next: &str) -> Value {
    let slice = |s: &str| s.chars().take(180).collect::<String>();
    let hunks = |after: &str| {
        changes(base,after).into_iter().take(3).map(|change|{
        let before=base.split_inclusive('\n').skip(change.lines.start).take(change.lines.len()).collect::<String>();
        json!({"startLine":change.lines.start+1,"removedLines":change.lines.len(),"before":slice(&before),"replacement":slice(&change.insert)})
    }).collect::<Vec<_>>()
    };
    json!({"design":hunks(design),"upstream":hunks(next),"excerpt":true})
}

const NO_NEWLINE: &str = "\n\\ No newline at end of file\n";

fn line(patch: &mut String, prefix: char, text: &str) {
    patch.push(prefix);
    patch.push_str(text);
    if !text.ends_with('\n') {
        patch.push_str(NO_NEWLINE);
    }
}

const PATCH_LIMIT: usize = 8 * 1024 * 1024;

// Append just one path. A rejected request never publishes a partial page.
fn append_unified(
    out: &mut String,
    path: &str,
    before: Option<&str>,
    after: Option<&str>,
) -> Result<()> {
    if after == before {
        return Ok(());
    }
    writeln!(out, "diff --git a/{path} b/{path}")?;
    if before.is_none() {
        writeln!(out, "new file mode 100644")?;
    } else if after.is_none() {
        writeln!(out, "deleted file mode 100644")?;
    }
    // Git uses a mode-only patch for an empty file creation or removal.
    if before.unwrap_or_default().is_empty() && after.unwrap_or_default().is_empty() {
        ensure!(out.len() <= PATCH_LIMIT, "Select fewer changes");
        return Ok(());
    }
    if before.is_some() {
        writeln!(out, "--- a/{path}\t")?;
    } else {
        writeln!(out, "--- /dev/null")?;
    }
    let before = before.unwrap_or_default();
    if after.is_some() {
        writeln!(out, "+++ b/{path}\t")?;
    } else {
        writeln!(out, "+++ /dev/null")?;
    }
    let after = after.unwrap_or_default();
    // A whole-file addition or deletion has exactly one hunk. There is no
    // reason to intern lines, compute an edit script or retain another copy.
    if before.is_empty() || after.is_empty() {
        let (prefix, text) = if before.is_empty() {
            ('+', after)
        } else {
            ('-', before)
        };
        let count = text.split_inclusive('\n').count();
        if prefix == '+' {
            writeln!(out, "@@ -0,0 +1,{count} @@")?;
        } else {
            writeln!(out, "@@ -1,{count} +0,0 @@")?;
        }
        let suffix = if text.ends_with('\n') {
            0
        } else {
            NO_NEWLINE.len()
        };
        let end = out.len() + text.len() + count + suffix;
        ensure!(end <= PATCH_LIMIT, "Select fewer changes");
        if end > out.capacity() {
            out.reserve_exact(end.next_power_of_two() - out.len());
        }
        for item in text.split_inclusive('\n') {
            line(out, prefix, item);
        }
        return Ok(());
    }
    let edits = changes(before, after);
    let lines = before.split_inclusive('\n').collect::<Vec<_>>();
    let (mut i, mut delta) = (0, 0isize);
    while i < edits.len() {
        let start = edits[i].lines.start.saturating_sub(3);
        let mut end = edits[i].lines.end;
        let mut last = i + 1;
        while last < edits.len() && edits[last].lines.start <= end + 6 {
            end = edits[last].lines.end;
            last += 1;
        }
        end = (end + 3).min(lines.len());
        let mut body = String::new();
        let mut cursor = start;
        let mut count = end - start;
        for edit in &edits[i..last] {
            for s in &lines[cursor..edit.lines.start] {
                line(&mut body, ' ', s)
            }
            for s in &lines[edit.lines.clone()] {
                line(&mut body, '-', s)
            }
            count -= edit.lines.len();
            for s in edit.insert.split_inclusive('\n') {
                line(&mut body, '+', s);
                count += 1;
            }
            cursor = edit.lines.end;
        }
        for s in &lines[cursor..end] {
            line(&mut body, ' ', s)
        }
        let old = end - start;
        writeln!(
            out,
            "@@ -{},{old} +{},{count} @@",
            start + usize::from(old > 0),
            start as isize + delta + isize::from(count > 0)
        )?;
        ensure!(
            out.len() + body.len() <= PATCH_LIMIT,
            "Select fewer changes"
        );
        out.push_str(&body);
        delta += count as isize - old as isize;
        i = last;
    }
    Ok(())
}

// A button can move to another module while retaining its picker ID. Only
// use evidence from this pinned revision and byte-checked repository files.
// An unselected contributor supplies marker evidence, never a patch hunk.
fn verify_markers(
    repo: &BrowserSources,
    path: &str,
    file: &Source,
    base: &str,
    verified: &mut BTreeSet<String>,
) -> Result<String> {
    let source = String::from_utf8(repo.read(path)?)?;
    ensure!(
        digest(source.as_bytes()) == file.hash,
        "Refresh before exporting {path}"
    );
    let ids = analysis::generated(&source, base);
    ensure!(
        analysis::strip(base, &ids, "") == source,
        "Baseline mismatch at {path}"
    );
    verified.extend(ids);
    Ok(source)
}

pub(super) fn export(
    c: &Connection,
    p: &str,
    a: &Value,
    b: usize,
    repo: &BrowserSources,
    tree: &Tree,
    report: &Report,
) -> Result<Value> {
    let paths = a["approvedPaths"]
        .as_array()
        .context("Select approved source paths")?;
    ensure!((1..=64).contains(&paths.len()), "Select 1–64 paths");
    let mut seen = BTreeSet::new();
    let mut patch = String::new();
    let mut selected = Vec::new();
    // Keep verified picker IDs between files, never all decoded designs.
    let mut verified = BTreeSet::new();
    for path in paths {
        let path = path.as_str().context("Expected source path")?;
        valid_path(path)?;
        ensure!(seen.insert(path), "Duplicate approved path");
        ensure!(
            !path.starts_with(CACHE)
                && ![REPORT, FIXTURE, PREVIEW].contains(&path)
                && !report.generated.contains(path)
                && !path.split('/').any(|p| p.eq_ignore_ascii_case(".git")),
            "Generated and internal files cannot be exported"
        );
        let mut design = tree
            .contains_key(path)
            .then(|| text(c, p, tree, path))
            .transpose()?;
        ensure!(
            design
                .as_ref()
                .is_none_or(|v| v.len() <= 4 * 1024 * 1024 && !v.contains('\0')),
            "Choose a text edit up to 4 MiB"
        );
        if a["handoff"] == true {
            selected.push(
                json!({"path":path,"baseHash":report.files.get(path).map(|v|&v.hash),
             "designHash":tree.get(path).map(|v|&v["hash"]),"blob":report.git["blobs"][path]}),
            );
        }
        let source = if let Some(file) = report.files.get(path) {
            let base = text(c, p, tree, &baseline(path))?;
            Some(verify_markers(repo, path, file, &base, &mut verified)?)
        } else {
            // A create-only hunk cannot overwrite an unindexed local file.
            ensure!(design.is_some(), "No such file in the selected design");
            ensure!(
                !tree.contains_key(&baseline(path)) && !repo.occupied(path),
                "A new design file overlaps a repository path at {path}"
            );
            None
        };
        if let Some(content) = &mut design {
            let mut wanted = analysis::markers(content);
            if !wanted.is_empty() {
                wanted.retain(|id| !verified.contains(id));
                // Foreign markers may be owned by an unselected module or
                // by a module later in the same approval list.
                for (other, file) in &report.files {
                    if wanted.is_empty() {
                        break;
                    }
                    if seen.contains(other.as_str()) || file.facts.anchors == 0 {
                        continue;
                    }
                    let base = text(c, p, tree, &baseline(other))?;
                    if !analysis::markers(&base).is_disjoint(&wanted) {
                        verify_markers(repo, other, file, &base, &mut verified)?;
                        wanted.retain(|id| !verified.contains(id));
                    }
                }
                *content =
                    analysis::strip(content, &verified, source.as_deref().unwrap_or_default());
            }
        }
        append_unified(&mut patch, path, source.as_deref(), design.as_deref())?;
    }
    let offset = a["offset"].as_u64().unwrap_or(0) as usize;
    let hash = digest(patch.as_bytes());
    context::bounded_text(
        patch.get(offset..).context("Invalid diff offset")?,
        b,
        |part| {
            let end = offset + part.len();
            let mut page = json!({"revision":a["revision"],"diff":part,"hash":hash,"totalBytes":patch.len(),"nextOffset":(end<patch.len()).then_some(end)});
            if offset == 0 && a["handoff"] == true {
                page["handoff"] = json!({"id":a["id"],"rootHash":a["designRootHash"],"base":reconciliation::origin(report),
                    "reconciledFrom":report.reconciled_from,"upstream":a["upstream"],"paths":paths,"files":selected,"unresolved":a["review"],
                    "captures":a["evidence"],"excluded":"Generated fixtures, bootstrap, acquisition annotations and unselected files",
                    "verification":"Check the assembled SHA-256 and git apply --check in a disposable checkout. Replay accepted profiles and review unselected conflicts in plan."});
            }
            page
        },
        "approved file patch",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn whole_files_preserve_bytes_and_obey_the_combined_patch_limit() {
        let mut create = String::new();
        let data = "uno\r\ndue 🌊";
        append_unified(&mut create, "text.js", None, Some(data)).unwrap();
        assert_eq!(
            create,
            concat!(
                "diff --git a/text.js b/text.js\nnew file mode 100644\n",
                "--- /dev/null\n+++ b/text.js\t\n@@ -0,0 +1,2 @@\n",
                "+uno\r\n+due 🌊\n\\ No newline at end of file\n"
            )
        );
        let mut delete = String::new();
        append_unified(&mut delete, "text.js", Some(data), None).unwrap();
        assert!(
            delete.ends_with("@@ -1,2 +0,0 @@\n-uno\r\n-due 🌊\n\\ No newline at end of file\n")
        );
        let mut combined = "x".repeat(PATCH_LIMIT - create.len());
        append_unified(&mut combined, "text.js", None, Some(data)).unwrap();
        assert_eq!(combined.len(), PATCH_LIMIT);
        combined.truncate(PATCH_LIMIT - create.len() + 1);
        assert!(append_unified(&mut combined, "text.js", None, Some(data)).is_err());
    }

    #[test]
    fn disjoint_and_overlapping_edits() {
        assert_eq!(merge("a\nb\nc", "D\nb\nc", "a\nb\nT").unwrap(), "D\nb\nT");
        assert_eq!(
            merge("a\nb\n", "a\nB\n", "a\nnew\nb\n").unwrap(),
            "a\nnew\nB\n"
        );
        assert!(merge("a\n", "d\n", "t\n").is_none());
        assert!(merge("a", "d\na", "t\na").is_none());
        assert_eq!(merge("x", "🌊", "🌊").unwrap(), "🌊");
    }
}
