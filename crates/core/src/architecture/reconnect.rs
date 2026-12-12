//! Desktop-only recovery of declared evidence after a repository is reattached.
//! Historical paths stay out of MCP until the user reconnects an exact match.
use super::*;

const PAGE: usize = 40;

fn check(
    c: &Connection,
    p: &str,
    index: &repository::SharedReferenceIndex,
    saved: &Value,
) -> Result<Value, &'static str> {
    let path = saved["path"].as_str().ok_or("Unavailable")?;
    let hash = index.hash(path).ok_or("Unavailable")?;
    if saved["hash"] != hash {
        return Err("Changed");
    }
    if !saved["startByte"].is_u64() || !saved["endByte"].is_u64() {
        return Err("Invalid range");
    }
    // Derive the symbol and line from current source, never from imported labels.
    repository::capture_reference(
        c,
        p,
        &json!({
            "path":path,"hash":hash,"generation":index.generation(),
            "startByte":saved["startByte"],"endByte":saved["endByte"]
        }),
    )
    .map_err(|_| "Unverified")
}

pub(super) fn review(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    let index = repository::desktop_reference_index(c, p, a)?;
    let root = root_revision(c, p)?;
    let after = if a["after"].is_null() {
        ""
    } else {
        id(a, "after")?
    };
    // A stable cursor keeps the next page reachable even after a user reconnects
    // some of the links on this one.
    let mut statement = c.prepare(
        "SELECT e.id,e.revision,e.source_json,n.name,e.from_id,e.rationale FROM architecture_edges e
         JOIN architecture_entities n ON n.project_id=e.project_id AND n.id=e.from_id
         WHERE e.project_id=?1 AND e.archived=0 AND n.archived=0 AND e.target_kind='source'
         AND json_extract(e.source_json,'$.rootRevision')<>?2 AND e.id>?3 ORDER BY e.id LIMIT ?4",
    )?;
    let mut rows = statement.query(params![p, root, after, PAGE + 1])?;
    // Older attachments can resolve to one current link. Match the inputs to
    // capture_reference, not stale parser labels. Include choices on other
    // pages so bulk selection never decides which history to keep.
    let mut alternatives = c.prepare(
        "SELECT min(id) FROM (
            SELECT id FROM architecture_edges
            WHERE project_id=?1 AND from_id=?2 AND archived=0 AND target_kind='source'
              AND json_extract(source_json,'$.rootRevision')<>?3
              AND json_extract(source_json,'$.path')=?4 AND json_extract(source_json,'$.hash')=?5
              AND json_extract(source_json,'$.startByte')=?6 AND json_extract(source_json,'$.endByte')=?7
            ORDER BY id LIMIT 2
        ) HAVING count(*)=2",
    )?;
    let mut items: Vec<Value> = Vec::new();
    let mut next = Value::Null;
    while let Some(row) = rows.next()? {
        if items.len() == PAGE {
            next = items[PAGE - 1]["id"].clone();
            break;
        }
        let source: Value = serde_json::from_str(&row.get::<_, String>(2)?)?;
        let mut choice: Option<String> = None;
        let state = match check(c, p, &index, &source) {
            Ok(mut current) => {
                current["rootRevision"] = json!(root);
                let owner: String = row.get(4)?;
                if reference_exists(c, p, &owner, &current.to_string())? {
                    "Already linked"
                } else {
                    choice = alternatives.query_row(
                        params![p, owner, root, current["path"].as_str(), current["hash"].as_str(),
                            current["startByte"].as_u64(), current["endByte"].as_u64()],
                        |r| r.get(0),
                    ).optional()?;
                    "Verified"
                }
            }
            Err(reason) => reason,
        };
        let mut item = json!({
            "id":row.get::<_,String>(0)?, "revision":row.get::<_,i64>(1)?.to_string(),
            "name":row.get::<_,String>(3)?, "path":source["path"], "state":state,
            "startByte":source["startByte"],"endByte":source["endByte"]
        });
        if let Some(group) = choice {
            item["choiceGroup"] = json!(group);
            item["attachment"] = source["rootRevision"].clone();
            item["rationale"] = json!(row.get::<_, String>(5)?);
        }
        items.push(item);
    }
    Ok(json!({"items":items,"next":next}))
}

pub(super) fn apply(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let links = a["links"]
        .as_array()
        .filter(|v| (1..=PAGE).contains(&v.len()))
        .context("Select verified source links from one page")?;
    let tx = c.transaction()?;
    let index = repository::desktop_reference_index(&tx, p, a)?;
    let root = root_revision(&tx, p)?;
    for link in links {
        let i = id(link, "id")?;
        let expected = rev(link)?;
        let old = edge(&tx, p, i)?;
        let owner = s(&old, "fromId")?;
        active(&old)?;
        active(&entity(&tx, p, owner)?)?;
        ensure!(
            old["targetKind"] == "source"
                && old["source"]["rootRevision"].is_string()
                && old["source"]["rootRevision"] != root
                && old["revision"] == link["revision"],
            "Source link changed. Review the links again."
        );
        let mut source = check(&tx, p, &index, &old["source"]).map_err(|_| {
            anyhow!("Source no longer verified. Rescan and review the links again.")
        })?;
        source["rootRevision"] = json!(root);
        let encoded = source.to_string();
        ensure!(
            !reference_exists(&tx, p, owner, &encoded)?,
            "This source is already linked. Review the links again."
        );
        ensure!(
            tx.execute(
                &format!("UPDATE architecture_edges SET source_json=?,revision=revision+1,updated_at={NOW}
                          WHERE project_id=? AND id=? AND revision=? AND archived=0"),
                params![encoded, p, i, expected]
            )? == 1,
            "Source link changed. Review the links again."
        );
        snapshot_record(&tx, p, i, "edge", "architecture.edge.reconnected")?;
    }
    tx.commit()?;
    Ok(json!({"reconnected":links.len()}))
}
