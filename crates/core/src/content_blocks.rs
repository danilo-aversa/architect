//! Immutable, parent-owned payloads. Markdown is authoritative for placement and history.
use super::*;
use pulldown_cmark::{CodeBlockKind, Event, Parser, Tag, TagEnd};
use serde::Deserialize;
use std::{collections::HashSet, ops::Range};

#[path="content_block_references.rs"]
mod references;
#[path="content_block_create.rs"]
pub(super) mod create;
#[path="content_block_index.rs"]
pub(super) mod index;

const KIND: &str = "architect-block";
const MAX_PAYLOAD: usize = 256 * 1024;

pub(super) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch("
        CREATE TABLE content_block_versions (
            project_id TEXT NOT NULL REFERENCES projects(id),
            owner_kind TEXT NOT NULL CHECK(owner_kind IN ('knowledge','section')),
            owner_id TEXT NOT NULL,
            block_id TEXT NOT NULL,
            revision INTEGER NOT NULL CHECK(revision > 0),
            schema_version INTEGER NOT NULL DEFAULT 1,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            summary TEXT NOT NULL,
            payload TEXT NOT NULL,
            PRIMARY KEY(project_id, owner_kind, owner_id, block_id, revision)
        );
        PRAGMA user_version=22;
    ")?;
    tx.commit()?;
    Ok(())
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
struct Pin {
    id: Uuid,
    revision: i64,
}

impl Pin {
    fn parse(value: &str) -> Option<Self> {
        let (id, revision) = value.split_once('@')?;
        let pin = Self { id: Uuid::parse_str(id).ok()?, revision: revision.parse().ok()? };
        (pin.revision > 0 && id == pin.id.to_string() && revision == pin.revision.to_string()).then_some(pin)
    }

    fn marker(&self) -> String {
        format!("\x60\x60\x60{KIND}\n{}@{}\n\x60\x60\x60", self.id, self.revision)
    }
}

fn anchors(body: &str) -> Vec<(Pin, Range<usize>)> {
    if !body.contains(KIND) { return Vec::new(); }
    let mut depth = 0;
    let mut reserved = false;
    let mut pins = Vec::new();
    for (event, range) in Parser::new(body).into_offset_iter() {
        match event {
            Event::Start(tag) => {
                if depth == 0 {
                    reserved = matches!(tag, Tag::CodeBlock(CodeBlockKind::Fenced(ref info)) if info.as_ref() == KIND);
                    if reserved {
                        let source = body[range.clone()].trim_end_matches(['\r', '\n']);
                        let mut lines = source.split('\n').map(|line| line.trim_end_matches('\r'));
                        if let (Some("\x60\x60\x60architect-block"), Some(value), Some("\x60\x60\x60"), None) =
                            (lines.next(), lines.next(), lines.next(), lines.next())
                        {
                            if let Some(pin) = Pin::parse(value) {
                                pins.push((pin, range.start..range.start + source.len()));
                            }
                        }
                    }
                }
                depth += 1;
            }
            Event::End(TagEnd::CodeBlock) if reserved => { reserved = false; depth -= 1; }
            Event::End(_) => depth -= 1,
            _ => {}
        }
    }
    pins
}

pub(super) struct Owner<'a> {
    pub project: &'a str,
    pub kind: &'static str,
    pub id: &'a str,
}

// Two offline edits can leave identical Markdown anchors pointing at different
// immutable blocks. Hash only the versions anchored in this selected snapshot.
pub(super) fn hash_body(c: &Connection, owner: &Owner<'_>, body: &str, hash: &mut sha2::Sha256) -> Result<()> {
    use sha2::Digest;
    hash.update(sha2::Sha256::digest(body));
    let pins = anchors(body);
    if pins.is_empty() { return Ok(()); }
    let mut statement = c.prepare_cached(
        "SELECT json_array(schema_version,kind,title,summary),payload FROM content_block_versions
         WHERE project_id=? AND owner_kind=? AND owner_id=? AND block_id=? AND revision=?"
    )?;
    for (pin, _) in pins {
        let mut rows = statement.query(params![owner.project, owner.kind, owner.id, pin.id.to_string(), pin.revision])?;
        if let Some(row) = rows.next()? {
            hash.update([1]);
            hash.update(row.get_ref(0)?.as_str()?);
            hash.update(sha2::Sha256::digest(row.get_ref(1)?.as_str()?));
        } else {
            hash.update([0]);
        }
    }
    Ok(())
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Column {
    id: Uuid,
    title: String,
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct TableRow {
    id: Uuid,
    cells: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Table {
    columns: Vec<Column>,
    rows: Vec<TableRow>,
}

fn valid_cell(value: &Value, column: &Column) -> bool {
    value.is_null() || match column.kind.as_str() {
        "text" => value.is_string(),
        "number" => value.is_number(),
        "boolean" => value.is_boolean(),
        "date" => value.as_str().is_some_and(|date| chronology::calendar_day(date).is_ok()),
        _ => false,
    }
}

fn table(payload: &Value) -> Result<Table> {
    let data: Table = serde_json::from_value(payload.clone())
        .context("Invalid table payload. Use UUIDs for column and row IDs and an array of cells per row")?;
    ensure!((1..=64).contains(&data.columns.len()), "A table needs between 1 and 64 columns");
    let mut columns = HashSet::new();
    for column in &data.columns {
        ensure!(columns.insert(column.id), "Duplicate column ID");
        ensure!(!column.title.trim().is_empty() && column.title.len() <= 256, "Invalid column title");
        ensure!(["text", "number", "boolean", "date"].contains(&column.kind.as_str()), "Unknown column type");
    }
    let mut rows = HashSet::new();
    for row in &data.rows {
        ensure!(rows.insert(row.id), "Duplicate row ID");
        ensure!(row.cells.len() == data.columns.len(), "Each row needs one cell per column");
        for (cell, column) in row.cells.iter().zip(&data.columns) {
            ensure!(valid_cell(cell,column), "Cell does not match the column type");
        }
    }
    Ok(data)
}

fn validate(kind: &str, data: &Value) -> Result<()> {
    ensure!(serde_json::to_string(data)?.len() <= MAX_PAYLOAD, "Block payload is too large");
    match kind {
        "table" => { table(data)?; }
        "diagram" => { field(data, "source", 12_000, true)?; }
        "drawing" => { field(data, "source", MAX_PAYLOAD, true)?; }
        "chart" => chart(data)?,
        "reference" => references::validate(data)?,
        "interactive" => {
            ensure!(data["format"]=="architect-source-v1" && ui_assets::valid_hash(s(data,"rootHash")?), "Invalid executable source pointer");
        }
        "image" => {
            ensure!(ui_assets::valid_hash(s(data,"assetHash")?), "Invalid managed image reference");
            field(data,"alt",512,true)?;
        }
        _ => bail!("Unsupported content block kind"),
    }
    Ok(())
}


fn chart(payload: &Value) -> Result<()> {
    let labels = payload["data"]["categories"].as_array().context("Chart categories are required")?;
    let series = payload["data"]["series"].as_array().context("Chart series are required")?;
    let configuration = &payload["configuration"];
    let kind = field(configuration, "type", 12, true)?;
    field(configuration, "unit", 64, false)?;
    ensure!(["pie","donut","bar","line","area","scatter"].contains(&kind), "Unsupported chart type");
    ensure!((1..=240).contains(&labels.len()) && (1..=8).contains(&series.len()), "Chart needs 1–240 categories and 1–8 series");
    ensure!(labels.iter().all(|label| label.as_str().is_some_and(chart_label)), "Invalid chart category");
    let circular = kind == "pie" || kind == "donut";
    ensure!(!circular || series.len() == 1, "Pie and donut charts support one series");
    let mut ids = HashSet::new();
    for series in series {
        let key = Uuid::parse_str(s(series,"id")?).context("Each chart series ID must be a UUID")?;
        ensure!(ids.insert(key), "Duplicate chart series ID");
        ensure!(chart_label(s(series,"label")?), "Invalid chart series label");
        let values = series["values"].as_array().context("Chart series has no values")?;
        ensure!(values.len()==labels.len(), "Each chart series needs one entry per category");
        let mut total=0.0;
        for value in values {
            if value.is_null() { continue; }
            let number=value.as_f64().filter(|n| n.is_finite()).context("Chart values must be finite numbers or null")?;
            if circular { ensure!(number >= 0.0, "Pie and donut slices cannot be negative"); total+=number; }
        }
        ensure!(!circular || total.is_finite(), "Pie or donut total is too large");
    }
    Ok(())
}

fn chart_label(label:&str)->bool {
    !label.trim().is_empty() && label.len()<=256 && !label.contains(['\n','\r','\t','\0'])
}

pub(super) fn markdown_projection(c:&Connection, owner:&Owner<'_>, body:&str)->Result<String> {
    let mut output=body.to_owned();
    for (pin, range) in anchors(body).into_iter().rev() {
        let Some(block)=block(c,owner,&pin,true)? else { continue; };
        let mut rendered=markdown_cell(s(&block,"title")?);
        if block["schemaVersion"]==1 {
            match block["kind"].as_str() {
                Some("table") => {
                    let table=table(&block["payload"])?;
                    rendered.push_str("\n\n");
                    let mut line=|cells:Vec<String>| {
                        rendered.push_str("| ");
                        rendered.push_str(&cells.join(" | "));
                        rendered.push_str(" |\n");
                    };
                    line(table.columns.iter().map(|column|markdown_cell(&column.title)).collect());
                    line(table.columns.iter().map(|_|"---".to_owned()).collect());
                    for row in table.rows {
                        line(row.cells.iter().map(|cell| match cell {
                            Value::Null=>String::new(),
                            Value::String(value)=>markdown_cell(value),
                            _=>cell.to_string(),
                        }).collect());
                    }
                }
                Some("diagram") => {
                    let source=s(&block["payload"],"source")?;
                    let width=source.split(|ch|ch!='~').map(str::len).max().unwrap_or(0).max(2)+1;
                    let fence="~".repeat(width);
                    rendered.push_str(&format!("\n\n{fence}mermaid\n{source}\n{fence}"));
                }
                Some("chart") => {
                    let data=&block["payload"]["data"];
                    let categories=data["categories"].as_array().context("Chart categories unavailable")?;
                    let series=data["series"].as_array().context("Chart series unavailable")?;
                    rendered.push_str("\n\n| Category | ");
                    rendered.push_str(&series.iter().map(|series|s(series,"label").map(markdown_cell)).collect::<Result<Vec<_>>>()?.join(" | "));
                    rendered.push_str(" |\n| --- |");
                    rendered.push_str(&" --- |".repeat(series.len()));
                    rendered.push('\n');
                    for (n,label) in categories.iter().enumerate() {
                        rendered.push_str("| ");
                        rendered.push_str(&markdown_cell(label.as_str().unwrap_or_default()));
                        rendered.push_str(" |");
                        for series in series {
                            let value=&series["values"][n];
                            if value.is_number() { rendered.push(' '); rendered.push_str(&value.to_string()); }
                            rendered.push_str(" |");
                        }
                        rendered.push('\n');
                    }
                }
                Some("image") => {
                    rendered.push_str(" — ");
                    rendered.push_str(&markdown_cell(s(&block["payload"],"alt")?));
                }
                _ => {}
            }
        }
        if output.len()-range.len()+rendered.len() > 256*1024 {
            rendered=markdown_cell(s(&block,"title")?);
        }
        if output.len()-range.len()+rendered.len() <= 256*1024 {
            output.replace_range(range,&rendered);
        }
    }
    Ok(output)
}

fn markdown_cell(text:&str)->String{
    text.replace('\\',"\\\\").replace('|',"\\|").replace(['\r','\n','\0']," ")
        .replace(['<','>']," ")
}

fn block(c: &Connection, owner: &Owner<'_>, pin: &Pin, with_payload: bool) -> Result<Option<Value>> {
    let selection = if with_payload { "payload" } else { "NULL" };
    let sql = format!("SELECT kind,title,summary,schema_version,{selection} FROM content_block_versions
        WHERE project_id=? AND owner_kind=? AND owner_id=? AND block_id=? AND revision=?");
    let value = c.query_row(&sql, params![owner.project, owner.kind, owner.id, pin.id.to_string(), pin.revision], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, Option<String>>(4)?))
    }).optional()?;
    value.map(|(kind, title, summary, version, payload)| {
        let mut item = json!({"id":pin.id, "revision":pin.revision.to_string(), "kind":kind,
            "title":title, "summary":summary, "schemaVersion":version});
        if let Some(payload) = payload { item["payload"] = serde_json::from_str(&payload)?; }
        Ok(item)
    }).transpose()
}

// Payloads may have been imported with uppercase or unhyphenated UUIDs.
// The projected table normalizes IDs, so mutations must compare UUID values.
fn matches_id(item: &Value, id: Uuid) -> bool {
    item["id"].as_str().and_then(|s|Uuid::parse_str(s).ok()) == Some(id)
}

fn insert(body: &mut String, offset: usize, marker: &str) -> Result<()> {
    ensure!(body.is_char_boundary(offset), "Invalid UTF-8 insertion offset");
    ensure!(offset == 0 || offset == body.len() || body.as_bytes()[offset - 1] == b'\n',
        "Insert at a Markdown line boundary");
    let before = if offset == 0 { "" } else { "\n\n" };
    let after = if offset == body.len() { "" } else { "\n\n" };
    body.insert_str(offset, &format!("{before}{marker}{after}"));
    Ok(())
}

// A raw Markdown edit may restore a shared revision, but an older local-only
// payload must not become readable by binding it to a new shared snapshot.
fn check_shared_pin(c: &Connection, owner: &Owner<'_>, pin: &Pin, allowed: &mut HashSet<Pin>) -> Result<()> {
    if allowed.contains(pin) { return Ok(()); }
    let mut statement = c.prepare("SELECT json_extract(snapshot,'$.body') FROM note_history
        WHERE project_id=? AND note_id=? AND instr(snapshot,?)>0
        AND json_extract(snapshot,'$.visibility')='AI' AND json_extract(snapshot,'$.archived')=0
        ORDER BY revision DESC")?;
    let mut rows = statement.query(params![owner.project, owner.id, format!("{}@{}",pin.id,pin.revision)])?;
    while let Some(row) = rows.next()? {
        // A quoted example or an ID prefix is not an anchor.
        if anchors(row.get_ref(0)?.as_str()?).iter().any(|(candidate,_)|candidate==pin) {
            allowed.insert(pin.clone());
            return Ok(());
        }
    }
    bail!("Block revision is unavailable in this parent")
}

fn apply(tx: &Transaction<'_>, owner: &Owner<'_>, body: &mut String, edit: &Value, scope:&Value,
    mut allowed: Option<&mut HashSet<Pin>>) -> Result<()> {
    let key = Uuid::parse_str(id(edit, "id")?)?;
    let operation = s(edit, "op")?;
    let mut existing = anchors(body).into_iter().find(|(pin, _)| pin.id == key);
    let offset = edit.get("bodyOffset").filter(|v| !v.is_null())
        .map(|v| v.as_u64().and_then(|n| usize::try_from(n).ok()).context("Invalid bodyOffset")).transpose()?;
    let expected = edit.get("blockRevision").and_then(Value::as_str);
    let placeholder=if edit["draftAnchor"]==true {
        ensure!(operation=="put"&&expected.is_none()&&offset.is_none(),"Only a new block may bind a draft anchor");
        let (pin,range)=existing.take().context("Restore the draft anchor outside Markdown fences before saving")?;
        ensure!(pin.revision==1,"Invalid draft block anchor");
        Some(range)
    }else{None};
    ensure!(existing.as_ref().map(|(pin, _)| pin.revision.to_string()).as_deref() == expected,
        "Block revision conflict; retrieve the parent and block");
    if let (Some((pin,_)), Some(allowed)) = (&existing, allowed.as_deref_mut()) {
        check_shared_pin(tx,owner,pin,allowed)?;
    }

    if operation == "remove" || operation == "move" {
        let (pin, range) = existing.context("Block is not anchored in this parent")?;
        if operation == "remove" {
            body.replace_range(range, "");
        } else {
            let at = offset.unwrap_or(body.len());
            if at==range.start || at==range.end { return Ok(()); }
            ensure!(!range.contains(&at), "Destination is inside the block anchor");
            let at = if at >= range.end { at - range.len() } else { at };
            body.replace_range(range, "");
            insert(body, at, &pin.marker())?;
            ensure!(anchors(body).iter().any(|(p, _)| p == &pin), "Destination is inside a Markdown code fence or container");
        }
        return Ok(());
    }

    ensure!(existing.is_none() || offset.is_none(), "Use move to reposition a block");
    let latest: i64 = tx.query_row("SELECT COALESCE(max(revision),0) FROM content_block_versions
        WHERE project_id=? AND owner_kind=? AND owner_id=? AND block_id=?",
        params![owner.project, owner.kind, owner.id, key.to_string()], |r| r.get(0))?;
    let (kind, title, summary, mut payload) = if operation == "replaceSource" {
        let (pin,_)=existing.as_ref().context("Block is not anchored in this parent")?;
        let old=block(tx,owner,pin,true)?.context("Block source unavailable")?;
        let kind=s(&old,"kind")?;
        ensure!(matches!(kind,"diagram"|"drawing")&&old["schemaVersion"]==1,"Expected a diagram or SVG drawing");
        let mut data=old["payload"].clone();
        context::edit_body(&mut data["source"],&json!({"oldText":edit["oldText"],"newText":edit["newText"]}))?;
        if data==old["payload"] {return Ok(());}
        (kind.to_owned(),s(&old,"title")?.to_owned(),s(&old,"summary")?.to_owned(),data)
    } else if operation == "editSource" {
        let (pin, _)=existing.as_ref().context("Block is not anchored in this parent")?;
        let old=block(tx,owner,pin,false)?.context("Block unavailable")?;
        ensure!(old["kind"]=="interactive" && old["schemaVersion"]==1,"Expected an interactive content block");
        ("interactive".to_owned(),s(&old,"title")?.to_owned(),s(&old,"summary")?.to_owned(),edit.clone())
    } else if operation == "setCell" {
        let (pin, _) = existing.as_ref().context("Block is not anchored in this parent")?;
        let old = block(tx, owner, pin, true)?.context("Block is unavailable")?;
        ensure!(old["kind"] == "table" && old["schemaVersion"] == 1, "Expected a supported table block");
        let row_id = Uuid::parse_str(s(edit, "rowId")?)?;
        let column_id = Uuid::parse_str(s(edit, "columnId")?)?;
        let mut data = old["payload"].clone();
        let column = data["columns"].as_array().context("Missing columns")?.iter()
            .position(|column| matches_id(column,column_id)).context("Column not found")?;
        let row = data["rows"].as_array_mut().context("Missing rows")?.iter_mut()
            .find(|row| matches_id(row,row_id)).context("Row not found")?;
        let value = edit.get("value").context("Missing cell value")?;
        if equal_table_cells(&row["cells"][column],value) { return Ok(()); }
        row["cells"][column] = value.clone();
        ("table".to_owned(), s(&old, "title")?.to_owned(), s(&old, "summary")?.to_owned(), data)
    } else {
        ensure!(operation == "put", "Unknown block operation");
        let kind = field(edit, "kind", 32, true)?;
        let title = field(edit, "title", 256, true)?.trim();
        let summary = field(edit, "summary", 512, false)?.trim();
        (kind.to_owned(), title.to_owned(), summary.to_owned(), edit["payload"].clone())
    };
    ensure!(existing.is_some() || latest == 0, "Block ID already has history; supply a new ID");
    let old = if operation=="put" || kind=="interactive" {
        existing.as_ref().map(|(pin,_)|block(tx,owner,pin,true)?.context("Block is unavailable")).transpose()?
    } else { None };
    if let Some(old)=&old {
        ensure!(old["kind"] == kind && old["schemaVersion"] == 1, "Block kind or schema cannot be changed");
    }
    // The local editor returns the exact captured payload when only the title
    // or description changed. Keep the observation and its original date.
    let unchanged_snapshot = scope.is_null() && payload["mode"]=="snapshot"
        && old.as_ref().is_some_and(|v|v["payload"]==payload);
    if kind=="reference" && !unchanged_snapshot { references::capture(tx,owner.project,&mut payload,scope)?; }
    if kind=="interactive" {
        let initial=old.as_ref().and_then(|block|block["payload"]["rootHash"].as_str());
        payload=architecture::source::edit_owned_tree(tx,owner.project,&key.to_string(),initial,&payload)?;
    }
    if old.as_ref().is_some_and(|old|old["payload"]==payload&&old["title"]==title&&old["summary"]==summary){
        return Ok(());
    }
    validate(&kind, &payload)?;
    if kind=="image" {
        ensure!(ui_assets::exists(tx,owner.project,s(&payload,"assetHash")?)?, "Managed image unavailable in this project");
    }
    let pin = Pin { id: key, revision: latest.checked_add(1).context("Block revision limit reached")? };
    if let Some(range)=existing.map(|(_,range)|range).or(placeholder) {
        body.replace_range(range, &pin.marker());
    } else {
        insert(body, offset.unwrap_or(body.len()), &pin.marker())?;
    }
    ensure!(anchors(body).iter().any(|(p, _)| p == &pin), "Block anchor must be outside Markdown fences and containers");
    tx.execute("INSERT INTO content_block_versions
        (project_id,owner_kind,owner_id,block_id,revision,kind,title,summary,payload) VALUES(?,?,?,?,?,?,?,?,?)",
        params![owner.project,owner.kind,owner.id,key.to_string(),pin.revision,kind,title,summary,serde_json::to_string(&payload)?])?;
    if let Some(allowed) = allowed { allowed.insert(pin); }
    Ok(())
}

pub(super) fn prepare_body(tx: &Transaction<'_>, owner: &Owner<'_>, old: &str, draft: &str, edits: Option<&Value>, scope:&Value) -> Result<String> {
    let mut body = draft.to_owned();
    let shared_note = owner.kind=="knowledge" && !scope.is_null();
    let mut allowed: HashSet<_> = anchors(old).into_iter().map(|(pin, _)| pin).collect();
    if let Some(edits) = edits.filter(|v| !v.is_null()) {
        let operations = edits.as_array().context("Expected block edits")?;
        ensure!(!operations.is_empty() && operations.len() <= 32, "Supply 1–32 block edits");
        for edit in operations { apply(tx, owner, &mut body, edit, scope, shared_note.then_some(&mut allowed))?; }
    }
    ensure!(body.len() <= 256 * 1024, "body is too long");
    if body != old && body.contains(KIND) {
        let mut seen = HashSet::new();
        for (pin, _) in anchors(&body) {
            ensure!(seen.insert(pin.id), "A block can appear only once in its parent");
            // An unchanged unresolved marker from a plain Markdown import remains readable.
            if !allowed.contains(&pin) {
                if shared_note { check_shared_pin(tx,owner,&pin,&mut allowed)?; }
                ensure!(block(tx, owner, &pin, false)?.is_some(), "Block revision is unavailable in this parent");
            }
        }
    }
    Ok(body)
}

pub(super) fn read(c: &Connection, owner: &Owner<'_>, parent: &Value, a: &Value, shared: bool) -> Result<Value> {
    let body = s(parent, "body")?;
    let mut requested = a.get("blockId").filter(|v| !v.is_null())
        .map(|_| Uuid::parse_str(id(a, "blockId")?).map_err(anyhow::Error::from)).transpose()?;
    let view=a["view"].as_str().unwrap_or("outline");
    ensure!(["outline","data","source"].contains(&view),"Unknown content block view");
    let pins = anchors(body);
    if shared && view == "data" && requested.is_none() {
        let title = a["query"].as_str().filter(|v| !v.trim().is_empty())
            .context("Supply blockId or an exact block title in query")?;
        ensure!(a["offset"].as_u64().unwrap_or(0) == 0, "Use offset for the block outline");
        ensure!(a["rowOffset"].as_u64().unwrap_or(0) == 0 || a["revision"].is_string(),
            "Continue with the original parent revision");
        // Check the whole selected revision before loading any payload. A
        // partial outline or an older version could hide a second match.
        for (pin, _) in &pins {
            let item = block(c, owner, pin, false)?.context("Incomplete block list. Supply blockId")?;
            if item["title"] == title {
                ensure!(requested.is_none(), "Multiple blocks have this title. Supply blockId");
                requested = Some(pin.id);
            }
        }
        ensure!(requested.is_some(), "No block with this exact title. Search the outline or supply blockId");
    }
    let cell_offset = a.get("cellOffset").filter(|v| !v.is_null())
        .map(|v| v.as_i64().context("cellOffset must be a signed byte offset")).transpose()?;
    let table_selection = cell_offset.is_some() || !a["rowMatch"].is_null() || !a["columnTitles"].is_null();
    if table_selection {
        ensure!(view=="data" && requested.is_some(),"Select a table block and request its data");
        ensure!(a["rowOffset"].as_u64().unwrap_or(0)==0 || a["revision"].is_string(),
            "Continue the table selection with the original parent revision");
    }
    let with_payload = view!="outline";
    ensure!(!with_payload || requested.is_some(), "Select a block ID to read its content");
    ensure!(view!="source" || a["revision"].is_string() && a["blockRevision"].is_string(),
        "Pin the parent and block revisions before reading source");
    let query = fold_search_text(a["query"].as_str().unwrap_or(""));
    let budget = if shared { context::budget(a) } else { MAX_PAYLOAD + 2048 };
    let (limit, offset) = page(a);
    let mut result = json!({"id":owner.id,"revision":parent["revision"],"items":[],"nextOffset":null});
    let mut matched = 0;
    for (pin, range) in pins {
        if requested.is_some_and(|id| id != pin.id) { continue; }
        if let Some(revision) = a["blockRevision"].as_str() {
            ensure!(revision == pin.revision.to_string(), "Block revision is not anchored in this parent revision");
        }
        let mut item = block(c, owner, &pin, with_payload)?.unwrap_or_else(||
            json!({"id":pin.id,"revision":pin.revision.to_string(),"status":"unavailable"}));
        if !query.is_empty() && !["title","summary","kind"].iter()
            .any(|k| fold_search_text(item[*k].as_str().unwrap_or("")).contains(&query)) { continue; }
        matched += 1;
        if matched <= offset { continue; }
        if matched > offset + limit {
            result["nextOffset"] = json!(matched - 1);
            break;
        }
        item["bodyOffset"] = json!(range.start);
        ensure!(!table_selection || (item["kind"]=="table" && item["schemaVersion"]==1),
            "Row matching and column titles require a supported table block");
        if let Some(offset) = cell_offset {
            let meta=json!({"id":owner.id,"revision":parent["revision"],"blockId":pin.id,"blockRevision":pin.revision.to_string()});
            return read_table_cell(&item,a,meta,offset);
        }
        if view=="source" {
            return read_source(c,owner,parent,&pin,&item,a,shared,budget);
        }
        if view=="data" && !shared && item["kind"]=="interactive" && item["schemaVersion"]==1 {
            let document=a["documentId"].as_str();
            let hash=ui_assets::hash_value(format!("content/{}/{}/{}",document.unwrap_or("knowledge"),owner.id,pin.id).as_bytes());
            let mount=format!("{}-{}-{}-{}-{}",&hash[..8],&hash[8..12],&hash[12..16],&hash[16..20],&hash[20..32]);
            item["runtime"]=json!({"id":mount,"revision":pin.revision.to_string(),
                "target":{"parentId":owner.id,"documentId":document,"parentRevision":parent["revision"],"blockId":pin.id}});
        }
        if with_payload && item["kind"] == "reference" && item["schemaVersion"] == 1 {
            item["reference"]=references::read(c,owner.project,&item["payload"],a,shared);
            if shared { item.as_object_mut().unwrap().remove("payload"); }
        }
        if (shared || table_selection) && with_payload && item["kind"] == "table" && item["schemaVersion"] == 1 {
            filter_table(&mut item, a, budget)?;
        }
        if shared && with_payload && item["kind"]=="chart" && item["schemaVersion"]==1 {
            filter_chart(&mut item,a,budget)?;
        }
        result["items"].as_array_mut().unwrap().push(item);
        if shared && !context::fits(&result, budget)? {
            let items = result["items"].as_array_mut().unwrap();
            items.pop();
            ensure!(!items.is_empty(), "Block response exceeds budget; request fewer rows or columns");
            result["nextOffset"] = json!(matched - 1);
            break;
        }
    }
    ensure!(cell_offset.is_none(),"Table block not found in the selected parent revision");
    Ok(result)
}

fn read_source(c:&Connection,owner:&Owner<'_>,parent:&Value,pin:&Pin,item:&Value,a:&Value,shared:bool,budget:usize)->Result<Value>{
    ensure!(item["schemaVersion"]==1,"Block source is unavailable");
    let mut result=json!({"id":owner.id,"revision":parent["revision"],"blockId":pin.id,"blockRevision":pin.revision.to_string()});
    if item["kind"]=="interactive" {
        let source=json!({"offset":a["sourceOffset"],"limit":a["sourceLimit"],"path":a["path"],"section":a["section"],
            "encoding":a["encoding"],"prefix":a["prefix"],"revision":pin.revision.to_string()});
        let root=s(&item["payload"],"rootHash")?;
        result["source"]=architecture::source::read_owned_tree(c,owner.project,&pin.id.to_string(),
            &pin.revision.to_string(),root,&source,if shared { budget.saturating_sub(400) } else { 2*1024*1024 })?;
    }else{
        ensure!(item["kind"]=="diagram" || item["kind"]=="drawing","This block has no source document");
        let text=s(&item["payload"],"source")?;
        let offset=a["sourceOffset"].as_u64().unwrap_or(0) as usize;
        ensure!(text.is_char_boundary(offset),"Invalid UTF-8 source offset");
        let read=a["sourceLimit"].as_u64().unwrap_or(u32::MAX as u64) as usize;
        let window=context::clip(&text[offset..],read);
        ensure!(!window.is_empty()||offset==text.len(),"Source window does not fit the next character");
        return context::bounded_text(window,budget,|part|{
            let mut value=result.clone();
            let next=offset+part.len();
            value["source"]=json!({"text":part,"offset":offset,"size":text.len(),"nextOffset":(next<text.len()).then_some(next)});
            value
        },"block source");
    }
    if shared { context::bounded(result,budget) } else { Ok(result) }
}

fn table_column_by_title(columns: &[Column], title: &str) -> Result<usize> {
    let mut matches = columns.iter().enumerate().filter(|(_,column)| column.title==title);
    let (index,_) = matches.next().context("Table column title not found")?;
    ensure!(matches.next().is_none(),"Ambiguous table column title; use columnId");
    Ok(index)
}

fn row_match_column(columns: &[Column], selector: &Value) -> Result<usize> {
    match (selector["columnId"].as_str(),selector["columnTitle"].as_str()) {
        (Some(id),None) => {
            let id = Uuid::parse_str(id)?;
            columns.iter().position(|column| column.id==id).context("Match column not found")
        }
        (None,Some(title)) => table_column_by_title(columns,title),
        _ => bail!("Choose one match column by ID or exact title"),
    }
}

fn equal_table_cells(left: &Value, right: &Value) -> bool {
    if left == right { return true; }
    let (Some(a),Some(b)) = (left.as_number(),right.as_number()) else { return false; };
    // Compare 2 and 2.0 equally without rounding a large integer to the nearest float.
    let (real,integer) = match (a.is_f64(),b.is_f64()) {
        (true,false) => (a,b), (false,true) => (b,a), _ => return false,
    };
    let n=real.as_f64().unwrap();
    n.fract()==0.0 && Some(n as i128)==integer.as_i128()
}

fn table_columns<'a>(data: &'a Table, a: &Value) -> Result<Vec<(usize,&'a Column)>> {
    let column_id = a["columnId"].as_str().map(Uuid::parse_str).transpose()?;
    let columns: Vec<_> = if !a["columnTitles"].is_null() {
        let titles = a["columnTitles"].as_array().context("Supply an array of column titles")?;
        ensure!(column_id.is_none(),"Choose columnTitles or columnId");
        ensure!(!titles.is_empty() && titles.len()<=data.columns.len(),"Choose distinct table columns");
        let mut seen = HashSet::new();
        titles.iter().map(|title| {
            let index = table_column_by_title(&data.columns,title.as_str().context("A column title must be text")?)?;
            ensure!(seen.insert(index),"Duplicate projected column");
            Ok((index,&data.columns[index]))
        }).collect::<Result<_>>()?
    } else {
        data.columns.iter().enumerate().filter(|(_, c)| column_id.is_none_or(|id| id == c.id)).collect()
    };
    ensure!(!columns.is_empty(), "Column not found");
    Ok(columns)
}

fn table_rows<'a>(data: &'a Table, a: &Value) -> Result<Vec<&'a TableRow>> {
    let row_id = a["rowId"].as_str().map(Uuid::parse_str).transpose()?;
    let mut rows: Vec<_> = data.rows.iter().filter(|r| row_id.is_none_or(|id| id == r.id)).collect();
    ensure!(row_id.is_none() || !rows.is_empty(), "Row not found");
    if let Some(selector) = a.get("rowMatch").filter(|v| !v.is_null()) {
        let index = row_match_column(&data.columns,selector)?;
        let value = selector.get("value").context("Supply an exact typed match value, including null")?;
        ensure!(valid_cell(value,&data.columns[index]),"Match value does not fit the column type");
        rows.retain(|row| equal_table_cells(&row.cells[index],value));
    }
    Ok(rows)
}

fn read_table_cell(item: &Value, a: &Value, mut meta: Value, offset: i64) -> Result<Value> {
    ensure!(a["rowId"].is_string() || !a["rowMatch"].is_null(),"Choose a row ID or a unique row match");
    ensure!(a["columnId"].is_string() || !a["columnTitles"].is_null(),"Select one column by ID or title");
    ensure!(a["rowOffset"].is_null() && a["rowLimit"].is_null(),"Choose a cell window or a page of rows");
    ensure!(offset<=0 || a["revision"].is_string(),"Continue with the original parent revision");
    let data = table(&item["payload"])?;
    let columns = table_columns(&data,a)?;
    let rows = table_rows(&data,a)?;
    let [(index,column)] = columns.as_slice() else { bail!("Select exactly one column for a cell window"); };
    let [row] = rows.as_slice() else { bail!("The cell window requires exactly one matching row"); };
    let value = &row.cells[*index];
    ensure!(offset==0 || value.is_string(),"A byte offset requires a text value");
    meta["rowId"]=json!(row.id);
    meta["columnId"]=json!(column.id);
    let window=json!({"bodyOffset":offset,"revision":meta["revision"],"budgetBytes":a["budgetBytes"]});
    shared::field_window(&window,"value",value,meta)
}

fn filter_table(item: &mut Value, a: &Value, budget: usize) -> Result<()> {
    let data = table(&item["payload"])?;
    let columns = table_columns(&data,a)?;
    let rows = table_rows(&data,a)?;
    let offset = a["rowOffset"].as_u64().unwrap_or(0) as usize;
    let end = offset.saturating_add(a["rowLimit"].as_u64().unwrap_or(50).clamp(1, 200) as usize).min(rows.len());
    ensure!(offset <= rows.len(), "Invalid row offset");
    item["payload"] = json!({
        "columns":columns.iter().map(|(_, c)|json!({"id":c.id,"title":c.title,"type":c.kind})).collect::<Vec<_>>(),
        "rows":[],"rowCount":rows.len(),"nextRowOffset":null
    });
    // Let an editor discover column IDs and types without reading an unrelated row.
    if a["rowLimit"] == 0 { return Ok(()); }
    let mut stop = offset;
    for row in &rows[offset..end] {
        let cells = columns.iter().map(|(index, _)| &row.cells[*index]).collect::<Vec<_>>();
        item["payload"]["rows"].as_array_mut().unwrap().push(json!({"id":row.id,"cells":cells}));
        if !context::fits(item, budget.saturating_sub(256))? {
            item["payload"]["rows"].as_array_mut().unwrap().pop();
            ensure!(stop > offset, "A table row exceeds the response budget; select fewer columns or read one cell with cellOffset");
            break;
        }
        stop += 1;
    }
    if stop < rows.len() { item["payload"]["nextRowOffset"] = json!(stop); }
    Ok(())
}


pub(super) fn delta(c:&Connection,owner:&Owner<'_>,before:&Value,after:&Value,a:&Value,shared:bool)->Result<Value>{
    ensure!(a["rowMatch"].is_null() && a["columnTitles"].is_null() && a["cellOffset"].is_null(),"Select table data for row or column selection");
    ensure!(rev(before)?<rev(after)?,"Use an earlier parent revision for comparison");
    ensure!(a["view"].is_null()||a["view"]=="outline","Changes return block descriptors");
    let previous=anchors(s(before,"body")?);
    let current=anchors(s(after,"body")?);
    let previous_by_id=previous.iter().map(|(pin,range)|(pin.id,(pin,range.start))).collect::<std::collections::HashMap<_,_>>();
    let current_ids=current.iter().map(|(pin,_)|pin.id).collect::<HashSet<_>>();
    let mut changes=Vec::new();
    for (pin,range) in current{
        let change=match previous_by_id.get(&pin.id){
            None=>"added",
            Some((prior,_)) if prior.revision!=pin.revision=>"revised",
            Some((_,offset)) if *offset!=range.start=>"relocated",
            _=>continue,
        };
        if let Some(mut item)=block(c,owner,&pin,false)?{
            item["bodyOffset"]=json!(range.start);
            item["change"]=json!(change);
            if let Some((prior,_))=previous_by_id.get(&pin.id){item["previousBlockRevision"]=json!(prior.revision.to_string());}
            changes.push(item);
        }
    }
    for (pin,range) in previous {
        if current_ids.contains(&pin.id){continue;}
        if let Some(mut item)=block(c,owner,&pin,false)?{
            item["previousBodyOffset"]=json!(range.start);
            item["change"]=json!("removed");
            changes.push(item);
        }
    }
    let (limit,offset)=page(a);
    let mut metadata=json!({"id":owner.id,"revision":after["revision"],"sinceRevision":before["revision"]});
    let source=json!({"nextOffset":(changes.len()>offset.saturating_add(limit) as usize).then_some(offset+limit)});
    let items=changes.into_iter().skip(offset as usize).take(limit as usize).collect::<Vec<_>>();
    if shared { shared::page_view(a,&source,items,metadata,offset) }else{
        metadata["items"]=json!(items);metadata["nextOffset"]=source["nextOffset"].clone();Ok(metadata)
    }
}

fn filter_chart(item:&mut Value,a:&Value,budget:usize)->Result<()> {
    let source=item["payload"].clone();
    let categories=source["data"]["categories"].as_array().context("Chart categories unavailable")?;
    let series=source["data"]["series"].as_array().context("Chart series unavailable")?;
    let requested=a["seriesId"].as_str().map(Uuid::parse_str).transpose()?;
    let selected=series.iter().filter(|series| requested.is_none_or(|id|matches_id(series,id))).collect::<Vec<_>>();
    ensure!(!selected.is_empty(),"Chart series unavailable");
    let offset=a["rowOffset"].as_u64().unwrap_or(0) as usize;
    ensure!(offset<=categories.len(),"Invalid chart offset");
    let count=a["rowLimit"].as_u64().unwrap_or(24).clamp(1,100) as usize;
    let end=offset.saturating_add(count).min(categories.len());
    for last in (offset..=end).rev(){
        item["payload"]=json!({"configuration":source["configuration"],"data":{
            "categories":&categories[offset..last],
            "series":selected.iter().map(|series|json!({
                "id":series["id"],"label":series["label"],
                "values":&series["values"].as_array().unwrap()[offset..last]
            })).collect::<Vec<_>>(),
            "totalCategories":categories.len(),"nextRowOffset":(last<categories.len()).then_some(last)
        }});
        if context::fits(item,budget.saturating_sub(256))? && (last>offset||offset==end){return Ok(());}
    }
    bail!("Chart rows exceed the response budget; select one series")
}

fn parent_pin(c: &Connection, p: &str, document: Option<&str>, parent: &Value) -> Result<String> {
    match document {
        Some(d) => documents::section_pin(c, p, d, parent),
        None => context::record_pin(c, p, parent),
    }
}

// Check the selected parent before slicing a table, source, or comparison.
// Only the internal reply carries the pin, outside the public response budget.
pub(super) fn read_parent(
    c: &Connection, owner: &Owner<'_>, parent: &Value, before: Option<&Value>, a: &Value, shared: bool,
) -> Result<Value> {
    let pin = if shared && (a["trackRevisions"] == true || a.get("revisionPin").is_some()) {
        let document = if owner.kind == "section" { Some(id(parent, "documentId")?) } else { None };
        let pin = parent_pin(c, owner.project, document, parent)?;
        if let Some(expected) = a.get("revisionPin") {
            ensure!(expected == &pin, "Parent changed in this workspace. Retrieve current record or section metadata");
        }
        Some(pin)
    } else { None };
    let mut result = match before {
        Some(prior) => delta(c, owner, prior, parent, a, shared)?,
        None => read(c, owner, parent, a, shared)?,
    };
    if let Some(pin) = pin {
        result["revisionPin"] = json!(pin);
    }
    Ok(result)
}

pub(super) fn note_read(c: &Connection, a: &Value, shared: bool) -> Result<Value> {
    let p = id(a, "projectId")?;
    let n = id(a, "id")?;
    let current = get_note(c, p, n)?;
    if shared {
        ensure!(current["visibility"] == "AI" && current["archived"] == false, "Record unavailable");
    }
    if a["activeRuntime"]==true { ensure!(current["archived"]==false,"Record unavailable"); }
    const HISTORY:&str="SELECT snapshot FROM note_history WHERE project_id=? AND note_id=? AND revision=?";
    let parent = revision(c, a, current, HISTORY, &[&p, &n])?;
    if shared {
        ensure!(parent["visibility"] == "AI" && parent["archived"] == false, "Record revision unavailable");
    }
    let owner=Owner{project:p,kind:"knowledge",id:n};
    let before = if a["sinceRevision"].is_string(){
        let before=revision(c,&json!({"revision":a["sinceRevision"]}),parent.clone(),HISTORY,&[&p,&n])?;
        if shared {ensure!(before["visibility"]=="AI"&&before["archived"]==false,"Record revision unavailable");}
        Some(before)
    } else { None };
    read_parent(c,&owner,&parent,before.as_ref(),a,shared)
}

pub(super) fn revision(c: &Connection, a: &Value, current: Value, sql: &str, scope: &[&dyn rusqlite::ToSql]) -> Result<Value> {
    if a["revision"].is_null() || a["revision"] == current["revision"] { return Ok(current); }
    let revision = rev(a)?;
    let mut args = scope.to_vec();
    args.push(&revision);
    let snapshot: String = c.query_row(sql, args.as_slice(), |r| r.get(0)).optional()?.context("Parent revision unavailable")?;
    Ok(serde_json::from_str(&snapshot)?)
}

pub(super) fn validate_package(c: &Connection, p: &str) -> Result<()> {
    let leaked: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM content_block_versions b WHERE b.project_id=?1 AND
        ((b.owner_kind='knowledge' AND NOT EXISTS(SELECT 1 FROM notes n WHERE n.project_id=?1 AND n.id=b.owner_id))
        OR (b.owner_kind='section' AND NOT EXISTS(SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id
            WHERE d.project_id=?1 AND s.id=b.owner_id))))", [p], |r| r.get(0))?;
    ensure!(!leaked, "Content block has no parent in this project");
    let mut st = c.prepare("SELECT block_id,schema_version,kind,title,summary,payload FROM content_block_versions WHERE project_id=?")?;
    let mut rows = st.query([p])?;
    while let Some(row) = rows.next()? {
        Uuid::parse_str(&row.get::<_, String>(0)?)?;
        let title: String = row.get(3)?;
        let summary: String = row.get(4)?;
        ensure!(title.len() <= 256 && !title.trim().is_empty() && summary.len() <= 512, "Invalid block description");
        let payload: String = row.get(5)?;
        ensure!(payload.len() <= MAX_PAYLOAD, "Block payload is too large");
        if row.get::<_, i64>(1)? == 1 {
            let kind=row.get_ref(2)?.as_str()?;
            let data=serde_json::from_str(&payload)?;
            validate(kind, &data)?;
        }
    }
    Ok(())
}

pub(super) fn export(c: &Connection, p: &str, out: &mut impl Write) -> Result<()> {
    write!(out, ",\"contentBlocks\":[")?;
    let mut statement = c.prepare("SELECT owner_kind,owner_id,block_id,revision,schema_version,kind,title,summary,payload
        FROM content_block_versions WHERE project_id=? ORDER BY owner_kind,owner_id,block_id,revision")?;
    let mut rows = statement.query([p])?;
    let mut first = true;
    while let Some(row) = rows.next()? {
        if !first { write!(out, ",")?; }
        first = false;
        serde_json::to_writer(&mut *out, &json!({
            "ownerKind":row.get_ref(0)?.as_str()?,"ownerId":row.get_ref(1)?.as_str()?,
            "id":row.get_ref(2)?.as_str()?,"revision":row.get::<_,i64>(3)?.to_string(),
            "schemaVersion":row.get::<_,i64>(4)?,"kind":row.get_ref(5)?.as_str()?,
            "title":row.get_ref(6)?.as_str()?,"summary":row.get_ref(7)?.as_str()?,
            "payload":serde_json::from_str::<Value>(row.get_ref(8)?.as_str()?)?
        }))?;
    }
    write!(out, "]")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn block_pages_and_edits_follow_the_selected_parent_across_copies() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = dispatch(c, "project.create", &json!({"name":"Timetables"}))?["id"].clone();
        let d = Uuid::new_v4();
        dispatch(c, "document.save", &json!({"projectId":p,"id":d,"title":"Trains","summary":""}))?;
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("manual.sqlite");
        c.execute("VACUUM INTO ?1", [path.to_str().unwrap()])?;
        let mut other = open(&path)?;
        for (domain, save, get) in [
            ("document.shared", "document.section.save", "document.shared.get"),
            ("context", "note.save", "context.get"),
        ] {
            let id = Uuid::new_v4();
            let block = Uuid::new_v4();
            let row = Uuid::new_v4();
            let col = Uuid::new_v4();
            let mut input = json!({"projectId":p,"id":id,"body":"Plan","title":"Shift"});
            if domain == "context" {
                input["kind"] = json!("Note");
                input["summary"] = json!("Trip");
                input["visibility"] = json!("AI");
                input["provenance"] = json!("Declared");
            } else {
                input["documentId"] = json!(d);
            }
            let mut marker = Value::Null;
            for (db, value) in [(&mut *c, "North"), (&mut other, "South")] {
                input["blockEdits"] = json!([{"op":"put","id":block,"kind":"table","title":"Platforms",
                    "summary":"","payload":{"columns":[{"id":col,"title":"Route","type":"text"}],
                    "rows":[{"id":row,"cells":[value]}]}}]);
                let saved = dispatch(db, save, &input)?;
                if !marker.is_null() { assert_eq!(saved["body"], marker); }
                marker = saved["body"].clone();
            }
            let read = format!("{domain}.blocks.read");
            let mut args = json!({"projectId":p,"trackRevisions":true,"query":"Platforms"});
            if domain == "document.shared" { args["documentId"] = json!(d); }
            let hits = dispatch(c, &format!("{domain}.blocks.search"), &args)?;
            args["id"] = json!(id);
            args["view"] = json!("data");
            args["revision"] = json!("1");
            let first = dispatch(c, &read, &args)?;
            let pin = first["revisionPin"].clone();
            assert!(pin.is_string());
            assert_eq!(hits["items"][0]["revisionPin"], pin);
            let mut head = json!({"projectId":p,"id":id,"trackRevisions":true});
            if domain == "document.shared" { head["documentId"] = json!(d); }
            assert_eq!(dispatch(c, get, &head)?["revisionPin"], pin);
            assert_ne!(dispatch(&mut other, get, &head)?["revisionPin"], pin);
            args["revisionPin"] = pin.clone();
            let mut edit = head;
            edit["revision"] = json!("1");
            edit["revisionPin"] = pin;
            let patch = json!({"blockEdits":[{"op":"setCell","id":block,"blockRevision":"1",
                "columnId":col,"rowId":row,"value":"Diverted"}]});
            if domain == "context" { edit["patch"] = patch; } else { edit["blockEdits"] = patch["blockEdits"].clone(); }
            let update = format!("{domain}.update");
            for (method, request) in [(&read, &args), (&update, &edit)] {
                let err = dispatch(&mut other, method, request).unwrap_err();
                assert!(err.to_string().contains("changed"), "{err}");
            }
            assert_eq!(dispatch(c, &update, &edit)?["revision"], "2");
            // A newer revision in the same store must leave the pinned history available.
            assert_eq!(dispatch(c, &read, &args)?, first);
        }
        Ok(())
    }

    #[test]
    fn shared_edits_only_reuse_revisions_from_visible_parents() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let project = dispatch(&mut c, "project.create", &json!({"name":"Mixed visibility"}))?;
        let id = Uuid::new_v4();
        let block = Uuid::new_v4();
        let private = save_note(&mut c, &json!({
            "projectId":project["id"], "id":id, "kind":"Note", "title":"Results",
            "summary":"", "body":"", "visibility":"Local", "provenance":"Declared",
            "blockEdits":[{"op":"put","id":block,"kind":"diagram","title":"Draft","summary":"",
                "payload":{"source":"graph TD\nPrivate-->Local"}}]
        }))?;
        let mut public = private.clone();
        public["visibility"] = json!("AI");
        public["blockEdits"] = json!([{"op":"put","id":block,"blockRevision":"1","kind":"diagram",
            "title":"Published","summary":"","payload":{"source":"graph TD\nA-->B"}}]);
        let public = save_note(&mut c, &public)?;
        let update = |revision: &str, patch: Value| json!({"projectId":project["id"],"id":id,
            "revision":revision,"patch":patch,"blockAccess":{}});
        for patch in [
            json!({"body":private["body"]}),
            json!({"bodyEdit":{"oldText":"@2","newText":"@1"}}),
            json!({"body":private["body"],"blockEdits":[{"op":"replaceSource","id":block,
                "blockRevision":"1","oldText":"graph TD","newText":"graph LR"}]}),
        ] {
            assert!(dispatch(&mut c,"context.update",&update("2",patch)).is_err());
            assert_eq!(dispatch(&mut c,"note.get",&public)?,public);
        }
        dispatch(&mut c,"context.update",&update("2",json!({"body":"Summary"})))?;
        dispatch(&mut c,"context.update",&update("3",json!({"body":public["body"]})))?;
        let restored = dispatch(&mut c,"context.blocks.read",&json!({"projectId":project["id"],
            "id":id,"blockId":block,"view":"data"}))?;
        assert_eq!(restored["items"][0]["payload"]["source"],"graph TD\nA-->B");
        Ok(())
    }

    #[test]
    fn identical_put_keeps_parent_and_block_revisions() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let project = dispatch(&mut c,"project.create",&json!({"name":"No-op edits"}))?;
        let mut put = json!({"op":"put","id":Uuid::new_v4(),"kind":"diagram","title":"Diagram",
            "summary":"","payload":{"source":"graph TD\nA-->B"}});
        let note = save_note(&mut c,&json!({"projectId":project["id"],"id":Uuid::new_v4(),
            "title":"Test","body":"","summary":"","kind":"Note","visibility":"AI",
            "provenance":"Declared","blockEdits":[put]}))?;
        let mut draft = note.clone();
        put["blockRevision"] = json!("1");
        draft["blockEdits"] = json!([put]);
        assert_eq!(save_note(&mut c,&draft)?,note);
        draft["blockEdits"][0]["bodyOffset"] = json!(0);
        assert!(save_note(&mut c,&draft).is_err());
        for offset in [0, s(&note,"body")?.len()] {
            draft["blockEdits"] = json!([{"op":"move","id":put["id"],"blockRevision":"1","bodyOffset":offset}]);
            assert_eq!(save_note(&mut c,&draft)?,note);
        }
        Ok(())
    }

    #[test]
    fn block_title_selects_one_exact_match_in_the_requested_revision() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = dispatch(c, "project.create", &json!({"name":"Dispatch"}))?["id"].clone();
        let put = |title: &str| json!({"op":"put","id":Uuid::new_v4(),"kind":"diagram",
            "title":title,"summary":"Übergang","payload":{"source":"flowchart LR\nA-->B"}});
        let first = put("Übergang");
        let mut note = save_note(c, &json!({"projectId":p,"id":Uuid::new_v4(),"title":"Routes","body":"",
            "kind":"Note","summary":"","visibility":"AI","provenance":"Declared",
            "blockEdits":[first,put("Übergang Nord")]}))?;
        let mut read = json!({"projectId":p,"id":note["id"],"view":"data","limit":1,"query":"Übergang"});
        let original = dispatch(c,"context.blocks.read",&read)?;
        assert_eq!(original["items"][0]["id"],first["id"]);
        read["query"] = json!("übergang");
        assert!(dispatch(c,"context.blocks.read",&read).is_err());
        read["query"] = first["title"].clone();
        note["blockEdits"] = json!([put("Übergang")]);
        save_note(c,&note)?;
        assert!(dispatch(c,"context.blocks.read",&read).unwrap_err().to_string().contains("Multiple"));
        read["revision"] = json!("1");
        assert_eq!(dispatch(c,"context.blocks.read",&read)?,original);
        Ok(())
    }

    #[test]
    fn projected_ids_address_imported_cells_and_series() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let project = dispatch(&mut c,"project.create",&json!({"name":"Imported data"}))?;
        let (row,col,block)=(Uuid::new_v4(),Uuid::new_v4(),Uuid::new_v4());
        let mut note = save_note(&mut c,&json!({"projectId":project["id"],"id":Uuid::new_v4(),
            "title":"Test","body":"","summary":"","kind":"Note","visibility":"AI","provenance":"Declared",
            "blockEdits":[{"op":"put","id":block,"kind":"table","title":"Imported","summary":"","payload":{
                "columns":[{"id":col.simple().to_string(),"title":"Total","type":"number"}],
                "rows":[{"id":row.to_string().to_uppercase(),"cells":[2]}]}}]}))?;
        let read=json!({"projectId":project["id"],"id":note["id"],"blockId":block,"view":"data"});
        let table=dispatch(&mut c,"context.blocks.read",&read)?;
        let data=&table["items"][0]["payload"];
        note["blockEdits"]=json!([{"op":"setCell","id":block,"blockRevision":"1","value":2.0,
            "rowId":data["rows"][0]["id"],"columnId":data["columns"][0]["id"]}]);
        assert_eq!(save_note(&mut c,&note)?["revision"],"1");
        note["blockEdits"][0]["value"]=json!(3);
        assert_eq!(save_note(&mut c,&note)?["revision"],"2");
        let after=dispatch(&mut c,"context.blocks.read",&read)?;
        assert_eq!(after["items"][0]["payload"]["rows"][0]["cells"],json!([3]));
        let mut item=json!({"payload":{"configuration":{"type":"bar","unit":""},"data":{
            "categories":["A"],"series":[{"id":col.simple().to_string(),"label":"Total","values":[5]}]}}});
        filter_chart(&mut item,&json!({"seriesId":col}),4096)?;
        assert_eq!(item["payload"]["data"]["series"][0]["values"],json!([5]));
        Ok(())
    }

    #[test]
    fn typed_table_match_and_projection() -> Result<()> {
        let code=Uuid::new_v4();
        let limit=Uuid::new_v4();
        let table=json!({"payload":{"columns":[
            {"id":code,"title":"Code","type":"text"},{"id":limit,"title":"Limit","type":"number"}
        ],"rows":[
            {"id":Uuid::new_v4(),"cells":["0017",0]},
            {"id":Uuid::new_v4(),"cells":["17",null]},
            {"id":Uuid::new_v4(),"cells":["0017",42]}
        ]}});
        let read=|args: Value| -> Result<Value> {
            let mut item=table.clone();
            filter_table(&mut item,&args,4096)?;
            Ok(item["payload"].clone())
        };
        let request=json!({"rowMatch":{"columnTitle":"Code","value":"0017"},"columnTitles":["Limit","Code"],"rowLimit":1});
        let first=read(request.clone())?;
        assert_eq!(first["rowCount"],2);
        assert_eq!(first["nextRowOffset"],1);
        assert_eq!(first["rows"][0]["cells"],json!([0,"0017"]));
        let mut next=request;next["rowOffset"]=first["nextRowOffset"].clone();
        assert_eq!(read(next)?["rows"][0]["cells"],json!([42,"0017"]));
        let by_id=read(json!({"rowMatch":{"columnId":limit,"value":null},"columnId":code}))?;
        assert_eq!(by_id["rows"][0]["cells"],json!(["17"]));
        assert!(read(json!({"rowMatch":{"columnId":limit}})).is_err());
        assert!(read(json!({"rowMatch":{"columnId":limit,"value":false}})).is_err());
        assert!(read(json!({"columnTitles":["Code","Code"]})).is_err());
        let mut ambiguous=table;ambiguous["payload"]["columns"][1]["title"]=json!("Code");
        assert!(filter_table(&mut ambiguous,&json!({"rowMatch":{"columnTitle":"Code","value":"17"}}),4096).is_err());
        assert!(equal_table_cells(&json!(2),&json!(2.0)));
        assert!(!equal_table_cells(&json!(9007199254740993u64),&json!(9007199254740992.0)));
        Ok(())
    }

    #[test]
    fn bounded_table_cell_windows() -> Result<()> {
        let row=Uuid::new_v4();
        let col=Uuid::new_v4();
        let text="line\n\t\"🌊".repeat(300);
        let mut item=json!({"payload":{"columns":[{"id":col,"title":"Report","type":"text"}],
            "rows":[{"id":row,"cells":[text]}]}});
        let mut args=json!({"rowId":row,"columnId":col,"budgetBytes":640,"revision":"1"});
        let read=|item:&Value,a:&Value,offset|read_table_cell(item,a,json!({"revision":"1"}),offset);
        let mut offset=0;
        let mut result=String::new();
        loop {
            let page=read(&item,&args,offset)?;
            assert!(context::fits(&page,640)?);
            assert_eq!(page["bodyOffset"],offset);
            result.push_str(page["value"].as_str().unwrap());
            let Some(next)=page["nextOffset"].as_i64() else { break; };
            assert!(next>offset);
            offset=next;
        }
        assert_eq!(result,text);
        assert_eq!(read(&item,&args,-1)?["value"],"🌊");
        assert!(read(&item,&args,text.len() as i64-1).is_err());
        assert_eq!(read(&item,&args,text.len() as i64)?["value"],"");
        args["revision"]=Value::Null;
        assert!(read(&item,&args,1).is_err());
        item["payload"]["rows"][0]["cells"][0]=Value::Null;
        assert!(read(&item,&args,0)?["value"].is_null());
        assert!(read(&item,&args,-1).is_err());
        Ok(())
    }

    #[test]
    fn only_complete_top_level_fences_have_content_pins() {
        let pin=Pin{id:Uuid::new_v4(),revision:2};
        let marker=pin.marker();
        let body=format!("Résumé 🌊\r\n\r\n{}\r\n\r\nText",marker.replace('\n',"\r\n"));
        let items=anchors(&body);
        assert_eq!(items,vec![(pin.clone(),17..17+marker.len()+2)]);
        for sample in [
            format!("\x60\x60\x60\x60markdown\n{marker}\n\x60\x60\x60\x60"),
            marker.lines().map(|line|format!("> {line}\n")).collect(),
            marker.lines().map(|line|format!("    {line}\n")).collect(),
            marker.trim_end_matches('\x60').to_owned(),
        ] {
            assert!(anchors(&sample).is_empty(),"{sample}");
        }
    }

    #[test]
    fn batch_failure_leaves_parent_and_payload_unchanged() -> Result<()> {
        let mut c=init(Connection::open_in_memory()?)?;
        let p=dispatch(&mut c,"project.create",&json!({"name":"Blocks"}))?;
        let n=Uuid::new_v4().to_string();
        let block=Uuid::new_v4();
        let row=Uuid::new_v4();
        let column=Uuid::new_v4();
        let mut args=json!({"projectId":p["id"],"id":n,"title":"Fixture","kind":"Note",
            "summary":"","body":"Before","provenance":"Declared","visibility":"AI",
            "blockEdits":[{"op":"put","id":block,"kind":"table","title":"Values","summary":"","payload":{
                "columns":[{"id":column,"title":"Number","type":"number"}],"rows":[{"id":row,"cells":[2]}]}}]});
        let record=dispatch(&mut c,"note.save",&args)?;
        assert_eq!(record["revision"],"1");
        args["revision"]=record["revision"].clone();
        args["body"]=record["body"].clone();
        args["blockEdits"]=json!([
            {"op":"setCell","id":block,"rowId":row,"columnId":column,"blockRevision":"1","value":3},
            {"op":"setCell","id":block,"rowId":row,"columnId":column,"blockRevision":"2","value":"bad"}
        ]);
        assert!(dispatch(&mut c,"note.save",&args).is_err());
        let length:i64=c.query_row("SELECT count(*) FROM content_block_versions",[],|row|row.get(0))?;
        assert_eq!(length,1);
        assert_eq!(dispatch(&mut c,"note.get",&args)?,record);
        Ok(())
    }
}
