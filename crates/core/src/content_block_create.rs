//! First revision of a shared Knowledge record or Documents section.
use super::*;
use std::collections::{BTreeMap, HashMap};

// Some clients materialize an omitted optional list as []. Only that shape
// and null are text-only. Route malformed values to the usual validator.
pub(crate) fn has_edits(request: &Value) -> bool {
    let edits = &request["blockEdits"];
    !edits.is_null() && !edits.as_array().is_some_and(Vec::is_empty)
}

// Only complete top-level paragraphs are placement targets. Offsets refer to
// the submitted text, even when several blocks follow the same paragraph.
fn paragraphs(body: &str) -> HashMap<&str, Option<usize>> {
    let mut positions = HashMap::new();
    let mut depth = 0;
    for (event, range) in Parser::new(body).into_offset_iter() {
        match event {
            Event::Start(tag) => {
                if depth == 0 && matches!(tag, Tag::Paragraph) {
                    let text = body[range.clone()].trim_end_matches(['\r', '\n']);
                    positions.entry(text).and_modify(|at| *at = None)
                        .or_insert(Some(range.start + text.len()));
                }
                depth += 1;
            }
            Event::End(_) => depth -= 1,
            _ => {}
        }
    }
    positions
}

fn prepare(request: &mut Value) -> Result<()> {
    let body = field(request, "body", MAX_PAYLOAD, false)?;
    ensure!(anchors(body).is_empty(), "Supply new blocks through blockEdits, without authored anchors");
    let edits = request["blockEdits"].as_array().context("Expected block edits")?;
    ensure!((1..=32).contains(&edits.len()), "Supply 1–32 new blocks");
    let paragraphs = edits.iter().any(|e| !e["afterText"].is_null()).then(|| paragraphs(body));
    let mut ids = HashSet::new();
    let mut groups = BTreeMap::<usize, Vec<String>>::new();
    for (index, edit) in edits.iter().enumerate() {
        ensure!(edit["op"] == "put" && edit.as_object().is_some_and(|obj|
            obj.keys().all(|k| matches!(k.as_str(), "op"|"id"|"kind"|"title"|"summary"|"payload"|"afterText"))),
            "Create accepts only new put operations with optional afterText");
        let key = Uuid::parse_str(s(edit, "id")?)
            .with_context(|| format!("blockEdits[{index}].id must be a fresh UUID"))?;
        ensure!(ids.insert(key), "Duplicate block ID");
        let at = if edit["afterText"].is_null() {
            body.len()
        } else {
            let quote = field(edit, "afterText", MAX_PAYLOAD, true)?;
            paragraphs.as_ref().and_then(|p| p.get(quote)).copied().flatten()
                .context("afterText must match exactly one complete top-level Markdown paragraph")?
        };
        groups.entry(at).or_default().push(Pin { id: key, revision: 1 }.marker());
    }
    let mut draft = body.to_owned();
    for (at, markers) in groups.into_iter().rev() {
        let before = if at == 0 || body[..at].ends_with("\n\n") { "" }
            else if body[..at].ends_with('\n') { "\n" } else { "\n\n" };
        // A matched paragraph already ends at a line break or at end-of-body.
        draft.insert_str(at, &format!("{before}{}", markers.join("\n\n")));
    }
    ensure!(draft.len() <= MAX_PAYLOAD, "body with block anchors is too long");
    // Bind these draft markers through the same save path as the desktop editor.
    request["body"] = json!(draft);
    for edit in request["blockEdits"].as_array_mut().context("Expected block edits")? {
        edit["draftAnchor"] = json!(true);
    }
    Ok(())
}

// The existing request ledger is local to this workspace and excluded from
// project packages. Its public request IDs are UUIDs, disjoint from this prefix.
fn request_key(owner: &Owner<'_>) -> String {
    format!("content.create:{}:{}", owner.kind, owner.id)
}

// Neither a copy of the stored anchors nor removing every block in a later
// revision turns the original mixed request into a text-only create.
pub(crate) fn check_text_retry(c: &Connection, owner: &Owner<'_>, body: &str) -> Result<()> {
    let mixed: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM collaboration_requests WHERE project_id=? AND request_id=?)",
        params![owner.project, request_key(owner)], |r| r.get(0),
    )?;
    ensure!(!mixed && anchors(body).is_empty(), "Parent ID already used. Retrieve the current revision");
    Ok(())
}

fn digest(request: &Value) -> Result<String> {
    let mut input = request.clone();
    input.as_object_mut().context("Expected object")?.remove("blockAccess");
    input.sort_all_objects();
    Ok(ui_assets::hash_value(&serde_json::to_vec(&input)?))
}

pub(crate) fn save(
    tx: &Transaction<'_>,
    owner: &Owner<'_>,
    input: &Value,
    existing: Option<&Value>,
    write: impl FnOnce(&Value) -> Result<Value>,
) -> Result<Value> {
    let key = request_key(owner);
    let hash = digest(input)?;
    let mut request = input.clone();
    if !request["blockAccess"].is_object() {
        request["blockAccess"] = json!({});
    }
    if let Some(record) = existing {
        ensure!(record["revision"] == "1" && record["archived"] == false,
            "Parent changed or archived. Retrieve the current revision");
        let receipt: String = tx.query_row(
            "SELECT response FROM collaboration_requests WHERE project_id=? AND request_id=?
             AND method='content.create' AND arguments=?",
            params![owner.project, key, hash], |r| r.get(0)
        ).optional()?.context("Parent ID already used with different content. Retrieve the current revision")?;
        // Never recapture snapshots or replay executable file operations.
        for edit in input["blockEdits"].as_array().context("Expected block edits")? {
            if edit["kind"] == "reference" {
                let pin = Pin { id: Uuid::parse_str(id(edit, "id")?)?, revision: 1 };
                let saved = block(tx, owner, &pin, true)?.context("Project reference unavailable")?;
                let view = references::read(tx, owner.project, &saved["payload"], &request, true);
                ensure!(view["status"] == "available", "Project reference unavailable");
            }
        }
        return Ok(serde_json::from_str(&receipt)?);
    }
    // The scoped lookup above deliberately hides private records and other
    // documents. Detect a collision before looking at any block history.
    let lookup = match owner.kind {
        "knowledge" => "SELECT EXISTS(SELECT 1 FROM notes WHERE id=?)",
        "section" => "SELECT EXISTS(SELECT 1 FROM document_sections WHERE id=?)",
        _ => bail!("Unknown block parent"),
    };
    let taken: bool = tx.query_row(lookup, [owner.id], |r| r.get(0))?;
    ensure!(!taken, "Parent ID already used. Retrieve the current revision");
    prepare(&mut request)?;
    for edit in request["blockEdits"].as_array().context("Expected block edits")? {
        if edit["kind"] == "reference" && edit["payload"]["mode"] != "snapshot" {
            references::validate(&edit["payload"])?;
            references::resolve(tx, owner.project, &edit["payload"], Some(&request["blockAccess"]), &json!({}))?;
        }
    }
    let mut receipt = write(&request)?;
    let pins: Vec<_> = anchors(s(&request, "body")?).into_iter()
        .map(|(pin, _)| json!({"id":pin.id, "revision":pin.revision.to_string()})).collect();
    ensure!(pins.len() == input["blockEdits"].as_array().context("Expected block edits")?.len(),
        "A block placement is inside a Markdown fence or container");
    receipt["blocks"] = Value::Array(pins);
    tx.execute("INSERT INTO collaboration_requests(project_id,request_id,method,arguments,response)
        VALUES(?,?,'content.create',?,?)", params![owner.project, key, hash, receipt.to_string()])?;
    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(p: &Value, body: &str) -> Value {
        json!({"projectId":p,"id":Uuid::new_v4(),"title":"Paths","summary":"",
            "body":body,"kind":"Note","provenance":"Declared","blockEdits":[diagram()]})
    }

    fn diagram() -> Value {
        json!({"op":"put","id":Uuid::new_v4(),"kind":"diagram","title":"Flow",
            "summary":"","payload":{"source":"flowchart LR\nA-->B"}})
    }

    #[test]
    fn first_save_preserves_original_paragraphs_and_tie_order() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = dispatch(&mut c, "project.create", &json!({"name":"Mixed"}))?;
        let mut req = note(&p["id"], "# Notes\r\n\r\nDébut 🌊\r\n\r\nLater\r\n\r\nEnd");
        let mut a = diagram();
        a["afterText"] = json!("Later");
        let mut b = diagram();
        b["afterText"] = json!("Début 🌊");
        let mut d = diagram();
        d["afterText"] = b["afterText"].clone();
        let last = diagram();
        req["blockEdits"] = json!([a,b,d,last]);
        let receipt = dispatch(&mut c, "context.create", &req)?;
        assert_eq!(receipt["revision"], "1");
        let expected = [&b, &d, &a, &last].map(|v| json!({"id":v["id"],"revision":"1"}));
        assert_eq!(receipt["blocks"], json!(expected));
        let body = dispatch(&mut c, "note.get", &req)?;
        let text = s(&body, "body")?;
        let positions = anchors(text);
        assert_eq!(positions.len(), 4);
        assert!(positions[1].1.end < text.find("Later").unwrap());
        assert!(positions[2].1.end < text.find("End").unwrap());
        assert!(positions[3].1.start > text.find("End").unwrap());
        assert_eq!(dispatch(&mut c, "context.create", &req)?, receipt);
        let mut copied = req.clone();
        copied["body"] = body["body"].clone();
        copied.as_object_mut().unwrap().remove("blockEdits");
        assert!(dispatch(&mut c, "context.create", &copied).is_err());
        let mut changed = req.clone();
        changed["blockEdits"][0]["payload"]["source"] = json!("flowchart LR\nB-->C");
        assert!(dispatch(&mut c, "context.create", &changed).is_err());
        changed = req.clone();
        changed["blockEdits"][0]["afterText"] = json!("End");
        assert!(dispatch(&mut c, "context.create", &changed).is_err());
        dispatch(&mut c, "context.update", &json!({"projectId":p["id"],"id":req["id"],
            "revision":"1","patch":{"title":"Edited"}}))?;
        assert!(dispatch(&mut c, "context.create", &req).is_err());
        Ok(())
    }

    #[test]
    fn reject_ambiguous_or_unusable_placements_and_updates_on_create() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = dispatch(&mut c, "project.create", &json!({"name":"Placement"}))?;
        for body in ["One\n\nOne", "One more", "~~~\nOne\n~~~", "- One", "> One", "## One"] {
            let mut req = note(&p["id"], body);
            req["blockEdits"][0]["afterText"] = json!("One");
            assert!(dispatch(&mut c, "context.create", &req).is_err(), "{body}");
        }
        for invalid in [json!({"op":"remove","id":Uuid::new_v4(),"blockRevision":"1"}),
            json!({"op":"put","draftAnchor":true}),json!({"op":"put","blockRevision":"1"})] {
            let mut req = note(&p["id"], "One");
            req["blockEdits"][0].as_object_mut().unwrap().extend(invalid.as_object().unwrap().clone());
            assert!(dispatch(&mut c, "context.create", &req).is_err());
        }
        let mut req = note(&p["id"], "");
        req["blockEdits"] = json!([req["blockEdits"][0],req["blockEdits"][0]]);
        assert!(dispatch(&mut c, "context.create", &req).is_err());
        Ok(())
    }

    #[test]
    fn hidden_parent_rejects_reuse_before_resolving_blocks() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = dispatch(&mut c, "project.create", &json!({"name":"Hidden"}))?;
        let req = note(&p["id"], "Private");
        let mut private = req.clone();
        private["visibility"] = json!("Local");
        dispatch(&mut c, "note.save", &private)?;
        let mut other = req.clone();
        other["blockEdits"] = json!([diagram()]);
        for request in [&req, &other] {
            let err = dispatch(&mut c, "context.create", request).unwrap_err();
            assert_eq!(err.to_string(), "Parent ID already used. Retrieve the current revision");
        }
        assert!(dispatch(&mut c, "context.get", &req).is_err());
        Ok(())
    }

    #[test]
    fn failed_last_put_rolls_back_parent_history_and_receipt() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = dispatch(&mut c, "project.create", &json!({"name":"Atomic"}))?;
        let mut req = note(&p["id"], "Full text");
        let mut invalid = diagram();
        invalid["payload"] = json!({});
        req["blockEdits"] = json!([diagram(),invalid]);
        assert!(dispatch(&mut c, "context.create", &req).is_err());
        for table in ["notes","note_history","content_block_versions","collaboration_requests"] {
            let count:i64 = c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r|r.get(0))?;
            assert_eq!(count,0,"{table}");
        }
        req["blockEdits"][1] = diagram();
        let first = dispatch(&mut c, "context.create", &req)?;
        assert_eq!(first["blocks"].as_array().unwrap().len(),2);
        assert_eq!(dispatch(&mut c, "context.create", &req)?,first);
        Ok(())
    }
}
