//! Collect only the versioned pointers that survived budgeting and packet
//! differencing. Private bridge receipts never participate in packet hashes.
use super::*;

pub(super) fn attach(
    c: &Connection,
    a: &Value,
    mut reply: Value,
    work: Option<&Value>,
    chat: Option<&Value>,
) -> Result<Value> {
    if a["trackRevisions"] != true {
        return Ok(reply);
    }
    let p = id(a, "projectId")?;
    let view = reply.get("changed").unwrap_or(&reply);
    let mut receipts = Vec::new();
    let mut seen = HashSet::new();
    let mut observe = |domain: &str, item: &Value| -> Result<()> {
        let key = id(item, "id")?;
        let revision = s(item, "revision")?;
        if !seen.insert((domain.to_owned(), key.to_owned(), revision.to_owned())) {
            return Ok(());
        }
        let mut receipt = json!({"domain":domain,"id":key,"revision":revision});
        match domain {
            "knowledge" => receipt["revisionPin"] = json!(context::record_pin(c, p, item)?),
            "documents" => {
                receipt["revisionPin"] = json!(documents::section_pin(c, p, id(item, "documentId")?, item)?);
            }
            "work" => {
                let hit;
                let record = if let Some(row) = work.filter(|v| v["id"] == key) {
                    row
                } else {
                    hit = collaboration::work(c, p, key)?;
                    &hit
                };
                ensure!(record["revision"] == revision, "Work changed. Retrieve current record");
                collaboration::observe(c, a, record, &mut receipt, false)?;
            }
            "chat" => collaboration::observe(c, a, item, &mut receipt, true)?,
            _ => unreachable!(),
        }
        receipts.push(receipt);
        Ok(())
    };
    if let Some(row) = work.filter(|_| view["work"].is_object()) {
        observe("work", row)?;
    }
    if let Some(row) = chat.filter(|_| view["chat"].is_object()) {
        observe("chat", row)?;
    }
    for field in ["items", "searchHits", "linkedKnowledge", "linkedDocuments", "rules"] {
        for item in view[field].as_array().into_iter().flatten() {
            let domain = match field {
                "rules" | "linkedKnowledge" => "knowledge",
                "linkedDocuments" if item["kind"] == "section" => "documents",
                _ => match item["domain"].as_str() {
                    Some("knowledge") => "knowledge",
                    Some("documents") => "documents",
                    Some("work") => "work",
                    Some("contentBlocks") if item["parentKind"] == "knowledge" => "knowledge",
                    Some("contentBlocks") if item["parentKind"] == "section" => "documents",
                    _ => continue,
                },
            };
            observe(domain, item)?;
            if let Some(successor) = item.get("supersededBy").filter(|v| v.is_object()) {
                observe("knowledge", successor)?;
            }
        }
    }
    if !receipts.is_empty() {
        reply["revisionPins"] = Value::Array(receipts);
    }
    Ok(reply)
}
