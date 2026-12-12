//! Bounded projections of explicitly cached GitHub evidence. No network I/O.
use super::*;

pub(super) fn save(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let tx = c.transaction()?;
    let meta = link(&tx, p)?.context("No GitHub repository attached")?;
    ensure!(
        meta["scopeId"] == a["expectedScope"]
            && meta["revision"] == a["expectedRevision"]
            && meta["providerId"] == a["repositoryId"],
        "GitHub attachment changed during evidence read"
    );
    let kind = valid_kind(a)?;
    let key = field(a, "key", 64, true)?;
    let evidence = &a["evidence"];
    let tags = &a["evidenceEtags"];
    ensure!(
        evidence.is_object()
            && tags.is_object()
            && evidence.to_string().len() <= 32768
            && tags.to_string().len() <= 2048,
        "Invalid GitHub evidence size"
    );
    let stamp: String = tx.query_row(&format!("SELECT {NOW}"), [], |r| r.get(0))?;
    let revision = Uuid::new_v4().to_string();
    let updated = tx.execute(
        "UPDATE github_records SET record=json_set(record,'$.evidence',json(?1),
        '$.evidenceEtags',json(?2),'$.evidenceCheckedAt',?3,'$.evidenceRevision',?8)
        WHERE project_id=?4 AND kind=?5 AND key=?6 AND json_extract(record,'$.externalId')=?7
        AND json_extract(record,'$.evidenceRevision') IS ?9
        AND json_extract(record,'$.kind') IN ('Commit','Pull request')",
        params![
            evidence.to_string(),
            tags.to_string(),
            stamp,
            p,
            kind,
            key,
            s(a, "externalId")?,
            revision,
            a["expectedEvidenceRevision"].as_str()
        ],
    )?;
    ensure!(updated == 1, "Observation changed during evidence read");
    tx.commit()?;
    Ok(json!({"checkedAt":stamp,"revision":revision,"saved":true}))
}

pub(super) fn summary(v: &Value) -> Option<Value> {
    let e = v.get("evidence")?;
    let mut out = json!({"checkedAt":v["evidenceCheckedAt"],"sourceSha":e["actions"]["identity"]});
    if e["observedUpdatedAt"] != v["updatedAt"] {
        out["refreshSuggested"] = json!(true);
    }
    if let Some(pr) = e["pull"].get("data") {
        out["pull"] = pr.clone();
        if let Some(old) = e.get("previousHead") {
            out["previousHead"] = old.clone();
        }
    }
    let actions = &e["actions"];
    out["actions"] = json!({"state":actions["state"],"checkedAt":actions["checkedAt"]});
    if let Some(runs) = actions["data"]["runs"].as_array() {
        out["actions"]["runs"] = json!(runs
            .iter()
            .map(|r| json!({"id":r["id"],"name":r["name"],
            "status":r["status"],"conclusion":r["conclusion"]}))
            .collect::<Vec<_>>());
        out["actions"]["more"] = actions["data"]["more"].clone();
    }
    let release = &e["release"];
    // A different latest tag says nothing about older releases. A failed
    // refresh can retain a prior match, with its original observation time.
    if let Some(state) = release.get("state") {
        let data = &release["data"];
        let mut info = json!({"state":state});
        if data["sourceSha"].is_string() {
            for key in ["tag", "sourceSha", "publishedAt", "url"] {
                info[key] = data[key].clone();
            }
        } else if data["match"] == false {
            info["match"] = json!(false);
            info["coverage"] = data["coverage"].clone();
        }
        if state == "unavailable" && release["checkedAt"].is_string() {
            info["checkedAt"] = release["checkedAt"].clone();
        }
        out["release"] = info;
    }
    Some(out)
}

fn valid_sha(key: &str) -> bool {
    matches!(key.len(), 40 | 64) && key.bytes().all(|b| b.is_ascii_hexdigit())
}

fn reference(token: &str, name: &str) -> Option<(&'static str, String, Option<&'static str>)> {
    if valid_sha(token) {
        return Some(("commits", token.to_ascii_lowercase(), Some("Commit")));
    }
    let lower = token.to_ascii_lowercase();
    let repo = name.to_ascii_lowercase();
    if let Some(key) = lower.strip_prefix(&format!("{repo}#")) {
        return key
            .parse::<u64>()
            .ok()
            .filter(|n| *n > 0)
            .map(|n| ("issues", n.to_string(), None));
    }
    let rest = lower
        .strip_prefix(&format!("https://github.com/{repo}/"))?
        .trim_end_matches('/');
    let (path, key) = rest.split_once('/')?;
    match path {
        "pull" | "issues" => key.parse::<u64>().ok().filter(|n| *n > 0).map(|n| {
            (
                "issues",
                n.to_string(),
                Some(if path == "pull" {
                    "Pull request"
                } else {
                    "Issue"
                }),
            )
        }),
        "commit" if valid_sha(key) => Some(("commits", key.to_owned(), Some("Commit"))),
        _ => None,
    }
}

struct ActionReference {
    kind: &'static str,
    key: String,
    expected: Option<&'static str>,
    bare_number: bool,
    acknowledged: bool,
}

// A bare number can confirm a reference already linked to the work. Only a
// named issue/PR or qualified reference can introduce a new association.
fn next_references(next: &str, repo: &str) -> Vec<ActionReference> {
    let lower = next.to_lowercase();
    let words: Vec<_> = lower
        .split(|c: char| c.is_whitespace() || "()<>,;[]".contains(c))
        .filter(|s| !s.is_empty())
        .collect();
    let mut refs = Vec::new();
    for (i, token) in words.iter().enumerate() {
        let word = token.trim_end_matches(['.', ':', '!', '?']);
        let before = &words[..i];
        let pr = before.ends_with(&["pr"]) || before.ends_with(&["pull", "request"]);
        let issue = before.ends_with(&["issue"]);
        let number = word
            .strip_prefix('#')
            .and_then(|n| n.parse::<u64>().ok())
            .filter(|n| *n > 0);
        let reference = reference(word, repo).or_else(|| {
            number.map(|n| {
                let expected = if pr {
                    Some("Pull request")
                } else if issue {
                    Some("Issue")
                } else {
                    None
                };
                ("issues", n.to_string(), expected)
            })
        });
        let Some((kind, key, expected)) = reference else {
            continue;
        };
        let prefix = before
            .strip_suffix(&["pull", "request"])
            .or_else(|| before.strip_suffix(&["pr"]))
            .unwrap_or(before);
        let completed = |s: &str| {
            matches!(
                s.trim_end_matches(['.', ':', '!']),
                "merged"
                    | "closed"
                    | "complete"
                    | "completed"
                    | "integrata"
                    | "chiusa"
                    | "completata"
            )
        };
        let action = match prefix {
            [before @ .., "that" | "the" | "che" | "il" | "la"] => before,
            _ => prefix,
        };
        let requests_verification = action.last().is_some_and(|word| {
            matches!(
                *word,
                "check" | "verify" | "confirm" | "ensure" | "whether" | "if"
                    | "verifica" | "verificare" | "conferma" | "confermare"
                    | "controlla" | "controllare" | "se"
            )
        });
        let suffix = &words[i + 1..];
        let acknowledged = !requests_verification && !token.ends_with('?')
            && (prefix.last().is_some_and(|s| completed(s))
                || matches!(suffix, ["is" | "was" | "è", state, ..] if completed(state))
                || matches!(suffix, ["has", "been", state, ..] if completed(state)));
        refs.push(ActionReference {
            kind,
            key,
            expected,
            bare_number: number.is_some() && !pr && !issue,
            acknowledged,
        });
        if refs.len() == 32 {
            break;
        }
    }
    refs
}

pub(super) fn related(
    c: &Connection,
    p: &str,
    work: &str,
    meta: &Value,
    result: &mut Vec<Value>,
    components: &[Value],
    include_evidence: bool,
) -> Result<()> {
    let (links, number, next): (String, i64, String) = c.query_row(
        "SELECT links,number,next_action FROM work_items WHERE project_id=? AND id=?",
        params![p, work],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let name = s(meta, "fullName")?;
    let work_key = format!("W-{number:04}");
    let mut candidates = Vec::new();
    for token in links.split(|c: char| c.is_whitespace() || "()<>,;[]".contains(c)) {
        if let Some((kind, key, expected)) = reference(token.trim_end_matches('.'), name) {
            if !candidates
                .iter()
                .any(|(k, n, _, _)| *k == kind && n == &key)
            {
                candidates.push((kind, key, expected, "work reference"));
            }
            if candidates.len() >= 32 {
                break;
            }
        }
    }
    let next_refs = next_references(&next, name);
    for r in next_refs.iter().filter(|r| !r.bare_number) {
        if !candidates
            .iter()
            .any(|(k, n, _, _)| *k == r.kind && *n == r.key)
        {
            candidates.push((r.kind, r.key.clone(), r.expected, "next action reference"));
        }
    }
    let mut refs=c.prepare("SELECT kind,key FROM github_records WHERE project_id=?1 AND
        (instr(upper(json_extract(record,'$.title')),?2)>0 OR instr(upper(json_extract(record,'$.excerpt')),?2)>0)
        ORDER BY updated_at DESC,key LIMIT 16")?;
    let found = refs.query_map(params![p, work_key], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    for row in found {
        let (kind, key) = row?;
        candidates.push((
            if kind == "issues" {
                "issues"
            } else {
                "commits"
            },
            key,
            None,
            "external Work ID mention",
        ));
    }
    let mut lookup=c.prepare("SELECT record FROM github_records g WHERE g.project_id=?1 AND g.kind=?2 AND g.key=?3
        AND NOT EXISTS(SELECT 1 FROM work_github_links l WHERE l.project_id=g.project_id AND l.work_id=?4
        AND l.provider_id=?5 AND l.kind=g.kind AND l.key=g.key AND l.external_id=json_extract(g.record,'$.externalId')
        AND l.archived_at IS NOT NULL)")?;
    for (kind, key, expected, association) in candidates {
        if result.len() >= 9 {
            break;
        }
        if result.iter().any(|v| v["kind"] == kind && v["key"] == key) {
            continue;
        }
        let Some(raw) = lookup
            .query_row(params![p, kind, key, work, s(meta, "providerId")?], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
        else {
            continue;
        };
        let record = with_url(serde_json::from_str(&raw)?, name)?;
        if expected.is_some_and(|typ| record["kind"] != typ) {
            continue;
        }
        if association == "external Work ID mention"
            && !["title", "excerpt"].iter().any(|k| {
                record[*k]
                    .as_str()
                    .unwrap_or("")
                    .split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_')
                    .any(|token| token.eq_ignore_ascii_case(&work_key))
            })
        {
            continue;
        }
        result.push(pointer(
            kind,
            &record,
            meta,
            association,
            components,
            include_evidence,
        )?);
    }
    // A next action that explicitly names the closed PR is a review candidate.
    // Neither a merged PR nor a successful run changes a Work Item's status.
    for item in result {
        let refers = next_refs.iter().any(|r| {
            !r.acknowledged
                && item["kind"] == r.kind
                && item["key"] == r.key.as_str()
                && r.expected.is_none_or(|typ| item["recordKind"] == typ)
        });
        if refers && item["recordKind"] == "Pull request" && item["state"] == "closed" {
            item["reviewHint"] = if item.pointer("/evidence/pull/merged")
                == Some(&Value::Bool(true))
                && item.pointer("/evidence/refreshSuggested") != Some(&Value::Bool(true))
            {
                json!("Cached GitHub evidence shows this PR was merged. Check whether the next action still applies.")
            } else {
                json!("Next action references a closed PR; review its wording")
            };
        }
    }
    Ok(())
}

pub(super) fn pointer(
    kind: &str,
    v: &Value,
    meta: &Value,
    association: &str,
    components: &[Value],
    include_evidence: bool,
) -> Result<Value> {
    let mut out = json!({"kind":kind,"key":v["key"],"repositoryId":meta["providerId"],"recordKind":v["kind"],
        "title":context::clip(s(v,"title")?,120),"state":v["state"],"url":v["url"],"updatedAt":v["updatedAt"],
        "association":association,"provenance":"Observed"});
    if association == "external Work ID mention" {
        out["associationProvenance"] = json!("Inferred");
    }
    if !include_evidence {
        return Ok(out);
    }
    if let Some(e) = summary(v) {
        if e["refreshSuggested"] != true && e["pull"]["state"].is_string() {
            out["state"] = e["pull"]["state"].clone();
        }
        out["evidence"] = e;
    }
    if let Some(paths) = v
        .pointer("/evidence/files/data/paths")
        .and_then(Value::as_array)
    {
        let candidates: Vec<_> = components
            .iter()
            .filter(|component| {
                component["sources"].as_array().is_some_and(|sources| {
                    sources
                        .iter()
                        .any(|source| paths.iter().any(|path| path == &source["path"]))
                })
            })
            .map(|component| component["id"].clone())
            .collect();
        if !candidates.is_empty() {
            out["possibleImpact"] = json!({"basis":"matching path in selected commit and shared local snapshot",
            "sourceSha":v.pointer("/evidence/files/identity"),"checkedAt":v.pointer("/evidence/files/checkedAt"),
            "provenance":"Inferred","components":candidates});
        }
    }
    Ok(out)
}
