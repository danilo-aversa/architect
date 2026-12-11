use super::*;
use imara_diff::{Algorithm, Diff, InternedInput};
use std::fmt::Write as _;

// Zero-context unified diff. Keep line endings and distinguish an unterminated last line.
fn unified(before: &str, after: &str) -> Result<String> {
    if before == after {
        return Ok(String::new());
    }
    let input = InternedInput::new(before, after);
    let diff = Diff::compute(Algorithm::Histogram, &input);
    let mut patch = String::new();
    for hunk in diff.hunks() {
        let start = |range: &std::ops::Range<u32>| range.start + u32::from(!range.is_empty());
        writeln!(
            patch,
            "@@ -{},{} +{},{} @@",
            start(&hunk.before),
            hunk.before.len(),
            start(&hunk.after),
            hunk.after.len()
        )?;
        for (prefix, tokens, range) in [
            ('-', &input.before, hunk.before),
            ('+', &input.after, hunk.after),
        ] {
            for &token in &tokens[range.start as usize..range.end as usize] {
                let line = input.interner[token];
                patch.push(prefix);
                patch.push_str(line);
                if !line.ends_with('\n') {
                    patch.push_str("\n\\ No newline at end of file\n");
                }
            }
        }
    }
    Ok(patch)
}

pub(super) fn read(c: &Connection, a: &Value, current: &Value) -> Result<Value> {
    ensure!(
        a.get("bodyOffset").is_none(),
        "Use diffOffset for a body comparison"
    );
    let since = s(a, "sinceRevision")?
        .parse::<i64>()
        .context("Invalid baseline revision")?;
    ensure!(
        since > 0 && since <= rev(current)?,
        "Invalid baseline revision"
    );
    let offset = a
        .get("diffOffset")
        .map(|v| v.as_u64().context("Invalid diff offset"))
        .transpose()?
        .unwrap_or(0);
    let offset = usize::try_from(offset)?;
    ensure!(
        offset == 0 || a["revision"].is_string(),
        "Supply the record revision for diff continuation"
    );

    let baseline: String = c.query_row(
        "SELECT json_extract(snapshot,'$.body') FROM note_history
         WHERE project_id=? AND note_id=? AND revision=?
           AND json_extract(snapshot,'$.visibility')='AI' AND json_extract(snapshot,'$.archived')=0",
        params![s(current, "projectId")?, s(current, "id")?, since], |row| row.get(0)
    ).optional()?.context("Record revision unavailable")?;
    let patch = unified(&baseline, s(current, "body")?)?;
    let remaining = patch.get(offset..).context("Invalid UTF-8 diff offset")?;
    bounded_text(
        remaining,
        budget(a),
        |text| {
            let end = offset + text.len();
            json!({"projectId":current["projectId"], "id":current["id"], "revision":current["revision"], "sinceRevision":since.to_string(),
               "bodyDiff":text, "diffOffset":offset, "nextOffset":(end < patch.len()).then_some(end),
               "totalBytes":patch.len()})
        },
        "body diff",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unified_ranges_and_terminators() -> Result<()> {
        assert_eq!(unified("", "é\r\n")?, "@@ -0,0 +1,1 @@\n+é\r\n");
        assert_eq!(
            unified("x", "")?,
            "@@ -1,1 +0,0 @@\n-x\n\\ No newline at end of file\n"
        );
        assert_eq!(
            unified("x\n", "x")?,
            "@@ -1,1 +1,1 @@\n-x\n+x\n\\ No newline at end of file\n"
        );
        assert_eq!(
            unified("a\nkeep\nc\n", "A\nkeep\nC\n")?,
            "@@ -1,1 +1,1 @@\n-a\n+A\n@@ -3,1 +3,1 @@\n-c\n+C\n"
        );
        assert!(unified("identical", "identical")?.is_empty());
        Ok(())
    }
}
