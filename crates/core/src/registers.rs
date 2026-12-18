//! User registers. Cell-level revisions; no formula execution.
use super::*;
#[path="register_views.rs"] mod register_views;
#[path="register_references.rs"] pub(super) mod references;
pub(super) use register_views::{apply_shared_view,shared_view_names};
pub(super) use register_views::migrate as migrate_views;
pub(super) use register_views::validate as validate_views;
use std::collections::{HashMap,HashSet};
use sha2::{Digest,Sha256};

const MAX_COLS: i64=32;
const MAX_CELL_BYTES:usize=4096;
const MAX_ROWS:i64=20;
const MAX_FILTERS:usize=8;
const MAX_QUERY_BYTES:usize=2*1024*1024;
const TABLE:&str="id,project_id,name,revision,updated_at";
const COLUMN:&str="id,name,kind,position,options,default_value";

pub(super) fn migrate(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE registers(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 name TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
CREATE INDEX registers_project ON registers(project_id,name,id);
CREATE TABLE register_columns(id TEXT PRIMARY KEY,register_id TEXT NOT NULL REFERENCES registers(id),
 name TEXT NOT NULL,kind TEXT NOT NULL,position INTEGER NOT NULL,options TEXT NOT NULL DEFAULT '[]',
 UNIQUE(register_id,position),UNIQUE(register_id,id));
CREATE TABLE register_rows(id TEXT PRIMARY KEY,register_id TEXT NOT NULL REFERENCES registers(id),
 position INTEGER NOT NULL,UNIQUE(register_id,position),UNIQUE(register_id,id));
CREATE TABLE register_cells(register_id TEXT NOT NULL,row_id TEXT NOT NULL,column_id TEXT NOT NULL,
 value TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,
 PRIMARY KEY(register_id,row_id,column_id),
 FOREIGN KEY(register_id,row_id) REFERENCES register_rows(register_id,id),
 FOREIGN KEY(register_id,column_id) REFERENCES register_columns(register_id,id));
CREATE INDEX register_cells_column ON register_cells(register_id,column_id,row_id);
PRAGMA user_version=4;
"#)?;
    tx.commit()?;Ok(())
}
pub(super) fn migrate_defaults(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch("ALTER TABLE register_columns ADD COLUMN default_value TEXT; PRAGMA user_version=18;")?;
    tx.commit()?;
    Ok(())
}

pub(super) fn migrate_source_links(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch("ALTER TABLE register_columns ADD COLUMN source_link TEXT;
        ALTER TABLE register_cells ADD COLUMN source_link TEXT;
        PRAGMA user_version=19;")?;
    tx.commit()?;
    Ok(())
}

fn validate_source_link(target: &str) -> Result<()> {
    ensure!(target.len()<=2048 && !target.chars().any(char::is_control),"Invalid workbook link");
    if let Some(location)=target.strip_prefix('#') {
        ensure!(!location.trim().is_empty(),"Invalid workbook location");
        return Ok(());
    }
    let rest=target.strip_prefix("https://").or_else(||target.strip_prefix("http://")).context("Expected an HTTP(S) workbook link")?;
    let authority=rest.split(['/','?','#']).next().unwrap_or("");
    ensure!(!authority.is_empty()&&!authority.contains('@')&&!target.contains('\\')&&!target.chars().any(char::is_whitespace),"Invalid HTTP(S) workbook link");
    Ok(())
}

pub(super) fn validate_source_links(c: &Connection, p: &str) -> Result<()> {
    let mut statement=c.prepare("SELECT co.source_link FROM register_columns co JOIN registers r ON r.id=co.register_id WHERE r.project_id=?1 AND co.source_link IS NOT NULL
        UNION ALL SELECT cell.source_link FROM register_cells cell JOIN registers r ON r.id=cell.register_id WHERE r.project_id=?1 AND cell.source_link IS NOT NULL")?;
    for target in statement.query_map([p],|row|row.get::<_,String>(0))? {
        validate_source_link(&target?).context("Invalid source link in portable project")?;
    }
    Ok(())
}

pub(super) fn validate_defaults(c:&Connection,register:&str)->Result<()> {
    for column in columns(c,register)? {
        validate_cell(&column,&column["defaultValue"]).context("Invalid column default in package")?;
    }
    Ok(())
}

fn table_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"name":r.get::<_,String>(2)?,"revision":r.get::<_,i64>(3)?.to_string(),"updatedAt":r.get::<_,String>(4)?}))
}
fn parse_json(col:usize,s:&str)->rusqlite::Result<Value>{serde_json::from_str(s).map_err(|e|rusqlite::Error::FromSqlConversionFailure(col,rusqlite::types::Type::Text,Box::new(e)))}
fn column_row(r:&Row<'_>)->rusqlite::Result<Value>{
    let stored=r.get::<_,Option<String>>(5)?;
    let default=stored.as_deref().map(|value|parse_json(5,value)).transpose()?;
    Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"position":r.get::<_,i64>(3)?,"options":parse_json(4,&r.get::<_,String>(4)?)?,"defaultValue":default}))
}
fn table(c:&Connection,p:&str,t:&str)->Result<Value>{
    c.query_row(&format!("SELECT {TABLE} FROM registers WHERE project_id=? AND id=?"),params![p,t],table_row).optional()?.ok_or_else(||anyhow!("Register not found in this project"))
}
fn columns(c:&Connection,t:&str)->Result<Vec<Value>>{
    let mut st=c.prepare(&format!("SELECT {COLUMN} FROM register_columns WHERE register_id=? ORDER BY position"))?;
    let v=st.query_map([t],column_row)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(v)
}
pub(super) fn detail(c:&Connection,p:&str,t:&str)->Result<Value>{
    let mut v=table(c,p,t)?;v["columns"]=json!(columns(c,t)?);Ok(v)
}

// The workspace lock gives both transports and the desktop one Core connection.
// Cache only opaque markers for paged registers. touch() updates the parent in
// the write transaction, so a rollback also preserves any outstanding marker.
pub(super) fn install_page_versions(c:&Connection)->Result<()> {
    c.execute_batch("
        CREATE TEMP TABLE register_page_versions(id TEXT PRIMARY KEY, token TEXT NOT NULL);
        CREATE TEMP TRIGGER invalidate_register_pages AFTER UPDATE ON main.registers BEGIN
            DELETE FROM register_page_versions WHERE id=NEW.id;
        END;
    ")?;
    Ok(())
}

pub(super) fn data_version(c:&Connection,register:&Value)->Result<String>{
    let t=id(register,"id")?;
    if let Some(version)=c.query_row("SELECT token FROM temp.register_page_versions WHERE id=?",
        [t],|row|row.get(0)).optional()? { return Ok(version); }
    Ok(c.query_row("INSERT INTO temp.register_page_versions VALUES(?,lower(hex(randomblob(12)))) RETURNING token",
        [t],|row|row.get(0))?)
}
fn add_column_source_links(c: &Connection, t: &str, meta: &mut Value) -> Result<()> {
    let mut st=c.prepare("SELECT id,source_link FROM register_columns WHERE register_id=? AND source_link IS NOT NULL")?;
    let links=st.query_map([t],|row|Ok((row.get::<_,String>(0)?,row.get::<_,String>(1)?)))?.collect::<rusqlite::Result<HashMap<_,_>>>()?;
    for column in meta["columns"].as_array_mut().unwrap() {
        if let Some(target)=links.get(s(column,"id")?) {
            column["sourceLink"]=json!(target);
        }
    }
    Ok(())
}
fn column(c:&Connection,t:&str,k:&str)->Result<Value>{
    c.query_row(&format!("SELECT {COLUMN} FROM register_columns WHERE register_id=? AND id=?"),params![t,k],column_row).optional()?.ok_or_else(||anyhow!("Column not found in this register"))
}
fn ensure_row(c:&Connection,t:&str,r:&str)->Result<()>{
    ensure!(c.query_row("SELECT EXISTS(SELECT 1 FROM register_rows WHERE register_id=? AND id=?)",params![t,r],|r|r.get::<_,bool>(0))?,"Row not found in this register");Ok(())
}
fn valid_date(v:&str)->bool{
    let bytes=v.as_bytes();if bytes.len()!=10||bytes[4]!=b'-'||bytes[7]!=b'-'||!bytes.iter().enumerate().all(|(i,b)|i==4||i==7||b.is_ascii_digit()){return false;}
    let y=v[..4].parse::<u32>().unwrap_or(0);let m=v[5..7].parse::<u32>().unwrap_or(0);let d=v[8..].parse::<u32>().unwrap_or(0);
    let leap=y%4==0&&(y%100!=0||y%400==0);let max=match m{1|3|5|7|8|10|12=>31,4|6|9|11=>30,2 if leap=>29,2=>28,_=>0};y>0&&d>0&&d<=max
}
fn validate_cell(col:&Value,v:&Value)->Result<()>{
    if v.is_null(){return Ok(());}
    match s(col,"kind")?{
        "Text"|"Long text"|"Link"=>{
            let value=v.as_str().ok_or_else(||anyhow!("Expected text"))?;
            ensure!(value.len()<=MAX_CELL_BYTES,"Cell text exceeds {MAX_CELL_BYTES} UTF-8 bytes");
            ensure!(!value.contains('\0'),"Cell text contains a U+0000 character");
            if col["kind"]=="Link"&&!value.is_empty(){ensure!(value.starts_with("https://")||value.starts_with("http://"),"Expected HTTP(S) URL");ensure!(!value.chars().any(char::is_whitespace),"Invalid URL");}
        },
        "Number"=>{let n=v.as_f64().ok_or_else(||anyhow!("Expected number"))?;ensure!(n.is_finite()&&n.abs()<=9_007_199_254_740_991.0,"Number outside supported range");},
        "Boolean"=>{ensure!(v.is_boolean(),"Expected boolean");},
        "Date"=>{ensure!(v.as_str().is_some_and(valid_date),"Expected a valid YYYY-MM-DD date");},
        "Record reference"=>{references::split(v)?;},
        "Select"=>{ensure!(v.is_string()&&col["options"].as_array().is_some_and(|o|o.contains(v)),"Value not in select options");},
        _=>bail!("Unknown column type")
    }
    Ok(())
}
fn validate_filter(column:&Value, op:&str, value:&Value)->Result<()> {
    match op {
        "null"|"notNull"=>ensure!(value.is_null(),"Null checks do not take a value"),
        "eq"|"ne"=>ensure!(!value.is_null(),"Use a null check for missing values"),
        "lt"|"lte"|"gt"|"gte"=>{
            ensure!(matches!(column["kind"].as_str(),Some("Number"|"Date")),"Ordering filters require a number or date column");
            ensure!(!value.is_null(),"Filter value is required");
        }
        _=>bail!("Unknown filter condition")
    }
    validate_cell(column,value)
}

fn key_index(keys:&[Value], cell:&Value)->Option<usize> {
    // SQLite treats integer and real representations of a number as equal.
    keys.iter().position(|key|key==cell || (key.is_number() && key.as_f64()==cell.as_f64()))
}

fn normalize_filters(columns:&[Value], raw:Option<&Value>, selected:Option<&HashSet<&str>>)->Result<Vec<Value>> {
    let Some(raw)=raw else { return Ok(Vec::new()); };
    let items=raw.as_array().ok_or_else(||anyhow!("Filters must be an array"))?;
    ensure!(items.len()<=MAX_FILTERS,"Use at most {MAX_FILTERS} filters");
    let mut has_set=false;
    items.iter().map(|filter|{
        let key=id(filter,"columnId")?;
        let column=columns.iter().find(|column| column["id"]==key).context("Filter column is outside this register")?;
        let op=s(filter,"operator")?;
        let value=filter.get("value").unwrap_or(&Value::Null);
        if op=="in" {
            ensure!(!has_set,"Use at most one 'in' filter per query");
            has_set=true;
            ensure!(selected.context("The 'in' filter is only available in a query")?.contains(key),
                "Include the 'in' filter column in the selected columns");
            let keys=value.as_array().context("The 'in' filter requires a list of values")?;
            ensure!((1..=16).contains(&keys.len()),"Supply 1–16 distinct values");
            for (i,key) in keys.iter().enumerate() {
                validate_filter(column,"eq",key)?;
                ensure!(key_index(&keys[..i],key).is_none(),"Supply distinct values for 'in'");
            }
        } else {
            validate_filter(column,op,value)?;
        }
        Ok(json!({"columnId":key,"operator":op,"value":value}))
    }).collect()
}

fn column_definition(a:&Value)->Result<(&str,&str,Value)>{
    let name=field(a,"name",128,true)?.trim();let kind=s(a,"kind")?;
    ensure!(!name.is_empty(),"Column name is required");
    ensure!(["Text","Long text","Number","Date","Boolean","Select","Link","Record reference"].contains(&kind),"Invalid column type");
    let opts=a.get("options").cloned().unwrap_or(json!([]));let list=opts.as_array().ok_or_else(||anyhow!("Options must be an array"))?;
    if kind=="Select"{let mut seen=HashSet::new();ensure!(!list.is_empty()&&list.len()<=32,"Select needs 1–32 options");for v in list{let s=v.as_str().ok_or_else(||anyhow!("Invalid option"))?;ensure!(!s.trim().is_empty()&&s.len()<=128&&!s.contains('\0')&&seen.insert(s),"Invalid or duplicate option");}}
    else{ensure!(list.is_empty(),"Options are valid only for Select");}
    Ok((name,kind,opts))
}
fn add_column(tx:&Transaction<'_>,p:&str,t:&str,a:&Value)->Result<()>{
    let k=id(a,"columnId")?;let (name,kind,opts)=column_definition(a)?;
    let pos:i64=tx.query_row("SELECT COALESCE(max(position),0)+1 FROM register_columns WHERE register_id=?",[t],|r|r.get(0))?;
    ensure!(pos<=MAX_COLS,"Register column limit reached");
    let duplicate:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM register_columns WHERE register_id=? AND name=? COLLATE NOCASE)",params![t,name],|r|r.get(0))?;
    ensure!(!duplicate,"A column with this name exists");
    let default=a.get("defaultValue").unwrap_or(&Value::Null);
    validate_cell(&json!({"kind":kind,"options":opts}),default).context("Invalid column default")?;
    if kind=="Record reference"{references::active(tx,p,default)?;}
    let stored=(!default.is_null()).then(||default.to_string());
    tx.execute("INSERT INTO register_columns(id,register_id,name,kind,position,options,default_value) VALUES(?,?,?,?,?,?,?)",params![k,t,name,kind,pos,opts.to_string(),stored])?;Ok(())
}
fn convert_column_value(target: &Value, value: &Value) -> Result<Value> {
    let original_error = match validate_cell(target,value) {
        Ok(()) => return Ok(value.clone()),
        Err(error) => error,
    };
    let kind = s(target,"kind")?;
    let converted = match (kind, value) {
        ("Number", Value::String(text)) => {
            let number: serde_json::Number = text.parse().context("Expected canonical numeric text")?;
            ensure!(number.to_string() == *text, "Numeric conversion would change the original text");
            Value::Number(number)
        }
        ("Boolean", Value::String(text)) if text == "true" || text == "false" => json!(text == "true"),
        ("Text" | "Long text" | "Select", Value::Number(_) | Value::Bool(_)) => json!(value.to_string()),
        _ => return Err(original_error),
    };
    validate_cell(target, &converted)?;
    Ok(converted)
}

fn preview_cell(value: &Value) -> Value {
    match value.as_str() {
        Some(text) => json!(if text.len()>100 { format!("{}…",context::clip(text,100)) } else { text.to_owned() }),
        None => value.clone(),
    }
}

fn edit_column(c:&mut Connection,p:&str,t:&str,a:&Value,apply:bool)->Result<Value>{
    use rusqlite::TransactionBehavior;
    let behavior = if apply { TransactionBehavior::Immediate } else { TransactionBehavior::Deferred };
    let tx = c.transaction_with_behavior(behavior)?;
    let expected = rev(a)?;
    let meta = table(&tx,p,t)?;
    ensure!(s(&meta,"revision")?.parse::<i64>()? == expected, "Register schema changed; reload");
    let id = id(a,"columnId")?;
    let original = column(&tx,t,id)?;
    let (name,kind,options) = column_definition(a)?;
    let duplicate: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM register_columns WHERE register_id=? AND id<>? AND name=? COLLATE NOCASE)",
        params![t,id,name], |row| row.get(0),
    )?;
    ensure!(!duplicate,"A column with this name exists");
    let mut target=json!({"name":name,"kind":kind,"options":options});
    let default=match a.get("defaultValue"){
        Some(value)=>value.clone(),
        None=>convert_column_value(&target,&original["defaultValue"]).context("Choose a compatible column default")?,
    };
    validate_cell(&target,&default).context("Invalid column default")?;
    if kind=="Record reference"&&(original["kind"]!=kind||original["defaultValue"]!=default){references::active(&tx,p,&default)?;}
    target["defaultValue"]=default;
    let schema_changed=["name","kind","options","defaultValue"].iter().any(|key|original[*key]!=target[*key]);

    let mut digest = Sha256::new();
    digest.update(serde_json::to_vec(&json!([p,t,id,expected,target]))?);
    let mut converted = Vec::new();
    let mut examples = Vec::new();
    let mut conflicts = Vec::new();
    let mut changes = 0usize;
    let mut invalid = 0usize;
    {
        let mut stm = tx.prepare(
            "SELECT c.row_id,r.position,c.value,c.revision FROM register_cells c
             JOIN register_rows r ON r.register_id=c.register_id AND r.id=c.row_id
             WHERE c.register_id=? AND c.column_id=? ORDER BY c.row_id",
        )?;
        let mut rows = stm.query(params![t,id])?;
        while let Some(row) = rows.next()? {
            let row_id: String = row.get(0)?;
            let position: i64 = row.get(1)?;
            let raw: String = row.get(2)?;
            let revision: i64 = row.get(3)?;
            digest.update(serde_json::to_vec(&json!([row_id,position,raw,revision]))?);
            let before = parse_json(2,&raw)?;
            let result=convert_column_value(&target,&before).and_then(|converted|{
                if kind=="Record reference"&&original["kind"]!=kind{references::active(&tx,p,&converted)?;}
                Ok(converted)
            });
            match result {
                Ok(after) if after != before && revision<i64::MAX => {
                    changes += 1;
                    if examples.len()<4 {
                        examples.push(json!({"row":position,"before":preview_cell(&before),"after":preview_cell(&after)}));
                    }
                    if apply { converted.push((row_id,after.to_string())); }
                },
                Ok(after) if after == before => {},
                outcome => {
                    let error = outcome.err().map(|error| error.to_string()).unwrap_or_else(|| "Cell revision is exhausted".to_owned());
                    invalid += 1;
                    if conflicts.len()<4 {
                        conflicts.push(json!({"row":position,"before":preview_cell(&before),"reason":error}));
                    }
                }
            }
        }
    }
    let (view_updates,blocked_views)=register_views::convert_column_filters(&tx,t,id,&target,&mut digest)?;
    let token = format!("{:x}",digest.finalize());
    let result = if apply {
        ensure!(s(a,"token")?==token, "Column or cells changed; preview the conversion again");
        ensure!(invalid==0,"Column contains incompatible values");
        ensure!(blocked_views.is_empty(),"Edit the incompatible filters in the saved views first");
        if schema_changed {
            let next=expected.checked_add(1).context("Register revision is exhausted")?;
            let mut update = tx.prepare(&format!(
                "UPDATE register_cells SET value=?,revision=revision+1,updated_at={NOW} WHERE register_id=? AND column_id=? AND row_id=?"
            ))?;
            for (row_id,value) in converted { update.execute(params![value,t,id,row_id])?; }
            drop(update);
            let stored=(!target["defaultValue"].is_null()).then(||target["defaultValue"].to_string());
            tx.execute("UPDATE register_columns SET name=?,kind=?,options=?,default_value=? WHERE register_id=? AND id=?",
                params![name,kind,options.to_string(),stored,t,id])?;
            for (id,settings) in view_updates {
                tx.execute(&format!("UPDATE register_views SET settings=?,revision=revision+1,updated_at={NOW} WHERE register_id=? AND id=?"),
                    params![settings.to_string(),t,id])?;
            }
            touch(&tx,p,t,"register.column.update",&next.to_string(),true)?;
        }
        detail(&tx,p,t)?
    } else {
        json!({"token":token,"converted":changes,"incompatible":invalid,"examples":examples,"conflicts":conflicts,"blockedViews":blocked_views})
    };
    tx.commit()?;
    Ok(result)
}

fn touch(tx:&Transaction<'_>,p:&str,t:&str,action:&str,r:&str,schema:bool)->Result<()>{
    tx.execute(&format!("UPDATE registers SET updated_at={NOW},revision=revision+? WHERE id=? AND project_id=?"),params![if schema{1}else{0},t,p])?;
    log(tx,p,t,action,r)
}
// A row cursor changes on any write. Cell edits must instead survive changes
// to other cells, but detect divergent values at the same numeric revision.
pub(super) struct CellPins(Sha256);

impl CellPins {
    pub(super) fn tracked(c: &Connection, a: &Value) -> Result<Option<Self>> {
        if a["trackRevisions"] != true { return Ok(None); }
        let project = id(a,"projectId")?;
        let epoch: String = c.prepare_cached("SELECT hex(ai_epoch) FROM projects WHERE id=?")?
            .query_row([project], |row| row.get(0))?;
        let scope = serde_json::to_vec(&(epoch, project, id(a,"registerId")?))?;
        Ok(Some(Self(Sha256::new().chain_update(scope))))
    }

    pub(super) fn pin(&self, row: &str, column: &Value, value: &Value) -> Result<String> {
        let identity = (row, &column["id"], &column["name"], &column["kind"], value);
        let digest = self.0.clone().chain_update(serde_json::to_vec(&identity)?).finalize();
        Ok(format!("{digest:x}")[..24].to_owned())
    }
}

pub(super) fn review_schema(tx:&Transaction<'_>,p:&str,a:&Value,new:bool)->Result<()> {
    let t=id(a,"id")?;
    let name=field(a,"name",256,true)?.trim();
    let mut existing=Vec::new();
    if new {
        tx.execute(&format!("INSERT INTO registers(id,project_id,name,updated_at) VALUES(?,?,?,{NOW})"),params![t,p,name])?;
        log(tx,p,t,"register.created","1")?;
    } else {
        let mut current=table(tx,p,t)?;
        current["columns"]=json!(columns(tx,t)?);
        add_column_source_links(tx,t,&mut current)?;
        existing=current["columns"].as_array().unwrap().clone();
        if current["name"]!=name {
            tx.execute("UPDATE registers SET name=? WHERE id=? AND project_id=?",params![name,t,p])?;
            touch(tx,p,t,"register.rename","",true)?;
        }
    }
    let incoming=a["columns"].as_array().context("Specify columns")?;
    ensure!(incoming.starts_with(&existing),"Existing columns must be preserved. Append new columns only.");
    for col in &incoming[existing.len()..] {
        let mut spec=col.clone();
        spec["columnId"]=json!(id(col,"id")?);
        add_column(tx,p,t,&spec)?;
        touch(tx,p,t,"register.column.add","",true)?;
    }
    Ok(())
}
pub(super) fn review(tx:&Transaction<'_>,p:&str,t:&str,a:&Value,new:bool)->Result<()> {
    table(tx,p,t)?;
    let r=id(a,"id")?;
    if new {
        tx.execute("INSERT INTO register_rows SELECT ?,?,COALESCE(max(position),0)+1 FROM register_rows WHERE register_id=?",params![r,t,t])?;
    }
    let mut seen=HashSet::new();
    for cell in a["cells"].as_array().context("Expected cells")? {
        let k=id(cell,"columnId")?;
        ensure!(seen.insert(k),"Repeated cell");
        let v=json!({"rowId":r,"columnId":k,"revision":cell["revision"].as_str().unwrap_or("0"),"value":cell.get("value").context("Missing cell value")?});
        set_cell(tx,p,t,&v,None)?;
    }
    if new {
        tx.execute(&format!("INSERT OR IGNORE INTO register_cells(register_id,row_id,column_id,value,revision,updated_at) SELECT register_id,?,id,default_value,1,{NOW} FROM register_columns WHERE register_id=? AND default_value IS NOT NULL AND json_type(default_value)<>'null'"),params![r,t])?;
    }
    touch(tx,p,t,"register.cells.set","",false)?;
    Ok(())
}
fn set_cell(tx:&Transaction<'_>,p:&str,t:&str,a:&Value,pins:Option<&CellPins>)->Result<Value>{
    let r=id(a,"rowId")?;let k=id(a,"columnId")?;ensure_row(tx,t,r)?;let col=column(tx,t,k)?;
    let v=a.get("value").ok_or_else(||anyhow!("Cell value required"))?;validate_cell(&col,v)?;
    let expected=s(a,"revision")?.parse::<i64>().context("Invalid cell revision")?;ensure!(expected>=0&&expected<i64::MAX,"Invalid cell revision");
    let old:Option<(String,i64,Option<String>)>=tx.query_row("SELECT value,revision,source_link FROM register_cells WHERE register_id=? AND row_id=? AND column_id=?",params![t,r,k],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
    let current=old.as_ref().map(|(_,r,_)|*r).unwrap_or(0);
    let receipt=|revision:i64|->Result<Value>{
        let mut result=json!({"rowId":r,"columnId":k,"value":v,"revision":revision.to_string()});
        if let Some(pins) = pins {
            result["revisionPin"] = json!(pins.pin(r,&col,v)?);
        }
        if a["includeReferences"]!=false {
            if let Some(target)=old.as_ref().and_then(|cell|cell.2.as_ref()) { result["sourceLink"]=json!(target); }
        }
        if a.get("referenceGrant").is_none()&&col["kind"]=="Record reference"&&!v.is_null(){
            result["reference"]=references::resolve(tx,p,v)?;
        }
        Ok(result)
    };
    ensure!(current==expected,"Cell changed; reload current value and revision before saving");
    let previous = old.as_ref().map(|(raw,_,_)| serde_json::from_str::<Value>(raw))
        .transpose()?.unwrap_or(Value::Null);
    if let (Some(pins), Some(pin)) = (pins, a.get("revisionPin")) {
        ensure!(pin == &pins.pin(r,&col,&previous)?, "Cell changed in this workspace. Reload current value and revision before saving");
    }
    if &previous == v { return receipt(current); }
    if col["kind"]=="Record reference"{
        if let Some(grant)=a.get("referenceGrant"){references::shared_allowed(tx,p,v,grant)?;}else{references::active(tx,p,v)?;}
    }
    let next=current+1;
    tx.execute(&format!("INSERT INTO register_cells(register_id,row_id,column_id,value,revision,updated_at) VALUES(?,?,?,?,?,{NOW})
        ON CONFLICT(register_id,row_id,column_id) DO UPDATE SET value=excluded.value,revision=excluded.revision,updated_at=excluded.updated_at"),params![t,r,k,v.to_string(),next])?;
    receipt(next)
}
// Use the same project-scoped detail that was used to select the columns.
// Callers load it from this connection, never from client arguments.
pub(super) fn query_rows(c:&Connection,meta:&Value,a:&Value)->Result<Value>{
    let p=id(meta,"projectId")?;let t=id(meta,"id")?;
    let include_references=a["includeReferences"]!=false;
    let cols=meta["columns"].as_array().unwrap();let valid:HashSet<&str>=cols.iter().filter_map(|v|v["id"].as_str()).collect();
    let selected:HashSet<&str>=if let Some(v)=a.get("columnIds"){
        let arr=v.as_array().ok_or_else(||anyhow!("Invalid column selection"))?;ensure!(!arr.is_empty()&&arr.len()<=MAX_COLS as usize,"Invalid column selection");
        let ids=arr.iter().map(|v|v.as_str().ok_or_else(||anyhow!("Invalid column ID"))).collect::<Result<HashSet<_>>>()?;ensure!(ids.is_subset(&valid),"Unknown column");ids
    }else{valid.clone()};
    let sort=a.get("sortColumnId").and_then(Value::as_str).unwrap_or("");ensure!(sort.is_empty()||valid.contains(sort),"Unknown sort column");
    let direction=a.get("direction").and_then(Value::as_str).unwrap_or("asc");ensure!(["asc","desc"].contains(&direction),"Invalid sort direction");
    let q=a.get("query").and_then(Value::as_str).unwrap_or("");ensure!(q.len()<=512,"Search too long");
    let filters=normalize_filters(cols,a.get("filters"),Some(&selected))?;
    let lookup=filters.iter().find(|f| f["operator"]=="in")
        .map(|f| (f["columnId"].as_str().unwrap(),f["value"].as_array().unwrap()));
    let (limit,offset)=page(a);let limit=limit.min(MAX_ROWS);
    let row_position=|r:&Row<'_>|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?));
    let order=if direction=="desc"{"DESC"}else{"ASC"};
    let row_id = if a["rowId"].is_null() { None } else { Some(id(a,"rowId")?) };
    let ids=if row_id.is_none()&&sort.is_empty()&&q.is_empty()&&filters.is_empty(){
        let sql=format!("SELECT id,position FROM register_rows WHERE register_id=? ORDER BY position {order} LIMIT ? OFFSET ?");
        let mut st=c.prepare(&sql)?;
        let rows=st.query_map(params![t,limit+1,offset],row_position)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    }else{
        // Apply the direction to row order only when no column supplies the primary order.
        let position_order=if sort.is_empty(){order}else{"ASC"};
        // A saved row UUID uses its index; a general search keeps the original query plan.
        let row_filter = if row_id.is_some() { "r.id=?7" } else { "?7 IS NULL" };
        // JSON preserves type and null. Sort nulls last; position is the stable tie-break.
        let sql=format!("WITH rules AS MATERIALIZED (
                SELECT json_extract(value,'$.columnId') cid,json_extract(value,'$.operator') op,
                       json_type(value,'$.value') kind,json_extract(value,'$.value') operand
                FROM json_each(?6)),
            keys AS MATERIALIZED (
                SELECT k.type,k.value FROM rules f,json_each(CASE WHEN f.op='in' THEN f.operand END) k)
            SELECT r.id,r.position FROM register_rows r
            LEFT JOIN register_cells sc ON sc.register_id=r.register_id AND sc.row_id=r.id AND sc.column_id=?1
            WHERE r.register_id=?2 AND {row_filter} AND (?3='' OR EXISTS(SELECT 1 FROM register_cells f WHERE f.register_id=r.register_id AND f.row_id=r.id AND json_type(f.value)!='null' AND search_text_contains(CAST(json_extract(f.value,'$') AS TEXT),?3)))
            AND NOT EXISTS (
                SELECT 1 FROM rules rule
                LEFT JOIN register_cells fc ON fc.register_id=r.register_id AND fc.row_id=r.id AND fc.column_id=rule.cid
                WHERE (CASE rule.op
                    WHEN 'null' THEN COALESCE(json_type(fc.value),'null')='null'
                    WHEN 'notNull' THEN json_type(fc.value)<>'null'
                    WHEN 'in' THEN EXISTS (SELECT 1 FROM keys k
                        WHERE (json_type(fc.value)=k.type OR
                            (json_type(fc.value) IN ('integer','real') AND k.type IN ('integer','real')))
                        AND json_extract(fc.value,'$')=k.value)
                    ELSE (json_type(fc.value)=rule.kind
                          OR (json_type(fc.value) IN ('integer','real') AND rule.kind IN ('integer','real')))
                         AND (CASE rule.op
                            WHEN 'eq' THEN json_extract(fc.value,'$')=rule.operand
                            WHEN 'ne' THEN json_extract(fc.value,'$')<>rule.operand
                            WHEN 'lt' THEN json_extract(fc.value,'$')<rule.operand
                            WHEN 'lte' THEN json_extract(fc.value,'$')<=rule.operand
                            WHEN 'gt' THEN json_extract(fc.value,'$')>rule.operand
                            WHEN 'gte' THEN json_extract(fc.value,'$')>=rule.operand
                         END)
                END) IS NOT TRUE)
            ORDER BY CASE WHEN ?1='' THEN 0 WHEN sc.value IS NULL OR json_type(sc.value)='null' THEN 1 ELSE 0 END,
            json_extract(sc.value,'$') {order},r.position {position_order},r.id LIMIT ?4 OFFSET ?5");
        let mut st=c.prepare(&sql)?;
        let rows=st.query_map(params![sort,t,super::fold_search_text(q),limit+1,offset,serde_json::to_string(&filters)?,row_id],row_position)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let refs:HashSet<&str>=cols.iter().filter(|col|col["kind"]=="Record reference").filter_map(|col|col["id"].as_str()).collect();
    let mut items=Vec::new();let mut response_bytes=serde_json::to_vec(&meta)?.len()+512;let mut cellq=c.prepare("SELECT column_id,value,revision,source_link FROM register_cells WHERE register_id=? AND row_id=?")?;
    let mut counts=lookup.map_or_else(Vec::new,|(_,keys)|vec![0;keys.len()]);
    for (r,pos) in ids.iter().take(limit as usize){
        let mut cells=cellq.query(params![t,r])?;
        let mut map=HashMap::new();
        while let Some(cell)=cells.next()?{
            let k:String=cell.get(0)?;
            if selected.contains(k.as_str()){
                let v=parse_json(1,&cell.get::<_,String>(1)?)?;
                let revision:i64=cell.get(2)?;
                let mut value=json!({"value":v,"revision":revision.to_string()});
                if include_references {
                    if let Some(target)=cell.get::<_,Option<String>>(3)? { value["sourceLink"]=json!(target); }
                }
                if include_references && refs.contains(k.as_str()) && !v.is_null() {
                    let info=references::resolve(c,p,&v)?;
                    value["reference"]=info;
                }
                map.insert(k,value);
            }
        }
        let mut item=json!({"id":r,"position":pos,"cells":map});
        if let Some((column,keys))=lookup {
            let index=key_index(keys,&item["cells"][column]["value"]).context("Register key changed. Retry the query.")?;
            counts[index]+=1;
            item["matchIndex"]=json!(index);
        }
        let cost=serde_json::to_vec(&item)?.len()+1;
        if response_bytes+cost>MAX_QUERY_BYTES{ensure!(!items.is_empty(),"A row exceeds the query budget; select fewer columns");break;}
        response_bytes+=cost;items.push(item);
    }
    let count:i64=c.query_row("SELECT count(*) FROM register_rows WHERE register_id=?",[t],|r|r.get(0))?;
    let next=if ids.len()>items.len(){Some(offset+items.len() as i64)}else{None};
    let mut result=json!({"items":items,"totalRows":count,"nextOffset":next});
    if offset==0 && next.is_none() && !counts.is_empty() { result["matchCounts"]=json!(counts); }
    Ok(result)
}

// Import is deliberately text-only: no coercion of identifiers, dates, zeroes,
// formula-like strings or locale-specific decimals. No partial import.
const MAX_IMPORT_BYTES:u64=1024*1024;
const MAX_IMPORT_ROWS:usize=5000;
fn delimiter(a:&Value)->Result<char>{
    match s(a,"delimiter")?{"comma"=>Ok(','),"semicolon"=>Ok(';'),"tab"=>Ok('\t'),_=>bail!("Unknown delimiter")}
}
fn parse_delimited_fields(text:&str,separator:char)->Result<Vec<Vec<String>>>{
    ensure!(!text.contains('\0'),"Delimited file contains NUL bytes");
    #[derive(PartialEq,Eq)]enum State{Start,Plain,Quoted,Closed}
    let mut state=State::Start;let mut field=String::new();let mut row=Vec::new();let mut rows=Vec::new();let mut chars=text.trim_start_matches('\u{feff}').chars().peekable();
    let mut pending=false;
    fn push_field(row:&mut Vec<String>,field:&mut String)->Result<()>{
        ensure!(row.len()<MAX_COLS as usize,"Too many columns (maximum 32)");
        ensure!(field.len()<=MAX_CELL_BYTES,"Cell exceeds 4096 UTF-8 bytes");
        row.push(std::mem::take(field));Ok(())
    }
    fn push_row(rows:&mut Vec<Vec<String>>,row:&mut Vec<String>)->Result<()>{
        ensure!(rows.len()<=MAX_IMPORT_ROWS,"Too many data rows (maximum 5000)");
        if let Some(header)=rows.first(){ensure!(header.len()==row.len(),"Row {} has {} columns; expected {}",rows.len()+1,row.len(),header.len());}
        rows.push(std::mem::take(row));Ok(())
    }
    while let Some(ch)=chars.next(){
        pending=true;
        if state==State::Quoted{
            if ch=='"'{if chars.peek()==Some(&'"'){chars.next();field.push('"');}else{state=State::Closed;}}
            else{field.push(ch);}
        }else if ch==separator{
            push_field(&mut row,&mut field)?;state=State::Start;
        }else if ch=='\r'||ch=='\n'{
            if ch=='\r'&&chars.peek()==Some(&'\n'){chars.next();}
            push_field(&mut row,&mut field)?;push_row(&mut rows,&mut row)?;state=State::Start;pending=false;
        }else{
            match state{
                State::Start if ch=='"'=>state=State::Quoted,
                State::Start|State::Plain=>{ensure!(ch!='"',"Unexpected quote in unquoted field at row {}",rows.len()+1);field.push(ch);state=State::Plain;},
                State::Closed=>bail!("Unexpected character after quoted field at row {}",rows.len()+1),
                State::Quoted=>unreachable!()
            }
        }
        ensure!(field.len()<=MAX_CELL_BYTES,"Cell exceeds 4096 UTF-8 bytes at row {}",rows.len()+1);
    }
    ensure!(state!=State::Quoted,"Unclosed quoted field");
    if pending{push_field(&mut row,&mut field)?;push_row(&mut rows,&mut row)?;}
    Ok(rows)
}
fn parse_delimited(text:&str,separator:char)->Result<Vec<Vec<String>>>{
    let mut rows=parse_delimited_fields(text,separator)?;
    ensure!(!rows.is_empty(),"File has no header row");
    let mut names=HashSet::new();
    for h in &mut rows[0]{*h=h.trim().to_owned();ensure!(!h.is_empty()&&h.len()<=128&&!h.contains(['\r','\n']),"Column names must be nonempty, single-line and at most 128 bytes");ensure!(names.insert(h.to_ascii_lowercase()),"Duplicate column name: {}",h);}
    Ok(rows)
}
fn import_input(a:&Value)->Result<(String,String,Vec<Vec<String>>)>{
    use sha2::{Digest,Sha256};
    let path=Path::new(field(a,"path",16384,true)?);
    let file=fs::File::open(path)?;ensure!(file.metadata()?.is_file(),"Choose a regular file");
    let mut bytes=Vec::new();file.take(MAX_IMPORT_BYTES+1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64<=MAX_IMPORT_BYTES,"Import is limited to 1 MiB");
    let digest=format!("{:x}",Sha256::digest(&bytes));
    let name=path.file_stem().and_then(|v|v.to_str()).ok_or_else(||anyhow!("Invalid filename"))?.trim().to_owned();
    ensure!(!name.is_empty()&&name.len()<=256,"Invalid register name");
    let text=std::str::from_utf8(&bytes).context("CSV/TSV must be UTF-8")?;
    let rows=parse_delimited(text,delimiter(a)?)?;
    Ok((digest,name,rows))
}
fn import_preview(c:&Connection,p:&str,a:&Value)->Result<Value>{
    get_project(c,p)?;let(digest,name,rows)=import_input(a)?;
    Ok(json!({"digest":digest,"name":name,"columns":rows[0],"rows":rows.len()-1,
      "sample":rows.iter().skip(1).take(3).map(|row|row.iter().map(|v|context::clip(v,80)).collect::<Vec<_>>()).collect::<Vec<_>>()}))
}
fn import_rows(tx:&Transaction<'_>,p:&str,name:&str,rows:&[Vec<String>],links:&HashMap<(usize,usize),String>)->Result<Value>{
    let t=Uuid::new_v4().to_string();
    tx.execute(&format!("INSERT INTO registers(id,project_id,name,updated_at) VALUES(?,?,?,{NOW})"),params![t,p,name])?;
    let mut col_ids=Vec::new();
    for (index,header) in rows[0].iter().enumerate(){
        let id=Uuid::new_v4().to_string();
        add_column(tx,p,&t,&json!({"columnId":id,"name":header,"kind":"Long text"}))?;
        if let Some(target)=links.get(&(0,index)) {
            tx.execute("UPDATE register_columns SET source_link=? WHERE register_id=? AND id=?",params![target,t,id])?;
        }
        col_ids.push(id);
    }
    {
        let mut row_insert=tx.prepare("INSERT INTO register_rows VALUES(?,?,?)")?;
        let mut cell_insert=tx.prepare(&format!("INSERT INTO register_cells(register_id,row_id,column_id,value,revision,updated_at,source_link) VALUES(?,?,?,?,1,{NOW},?)"))?;
        for (i,row) in rows.iter().skip(1).enumerate(){
            let id=Uuid::new_v4().to_string();row_insert.execute(params![id,t,i as i64+1])?;
            for (index,(col,value)) in col_ids.iter().zip(row).enumerate(){
                cell_insert.execute(params![t,id,col,serde_json::to_string(value)?,links.get(&(i+1,index))])?;
            }
        }
    }
    log(tx,p,&t,"register.imported","1")?;detail(tx,p,&t)
}
fn import_commit(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let(digest,name,rows)=import_input(a)?;ensure!(s(a,"digest")?==digest,"File changed since preview; select it again");
    let tx=c.transaction()?;get_project(&tx,p)?;let v=import_rows(&tx,p,&name,&rows,&HashMap::new())?;tx.commit()?;
    Ok(json!({"register":v,"rows":rows.len()-1,"imported":true}))
}
fn import_workbook(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let sheets=a["sheets"].as_array().ok_or_else(||anyhow!("Workbook sheets required"))?;
    ensure!(!sheets.is_empty()&&sheets.len()<=16&&serde_json::to_vec(sheets)?.len()<=1024*1024,"Workbook exceeds import limits");
    let mut total=0;let mut parsed=Vec::new();let mut names=HashSet::new();
    for sheet in sheets{
        let name=field(sheet,"name",128,true)?.trim().to_owned();
        ensure!(!name.contains(['\r','\n','\0'])&&names.insert(name.to_ascii_lowercase()),"Invalid or duplicate worksheet name");
        let mut rows:Vec<Vec<String>>=serde_json::from_value(sheet["rows"].clone()).context("Workbook cells must be text")?;
        ensure!(!rows.is_empty()&&rows.len()<=MAX_IMPORT_ROWS+1,"Invalid worksheet row count");
        let width=rows[0].len();ensure!(width>0&&width<=MAX_COLS as usize,"Invalid column count");
        total+=rows.len()-1;ensure!(total<=MAX_IMPORT_ROWS,"Workbook exceeds 5000 data rows");
        for row in &rows{ensure!(row.len()==width&&row.iter().all(|v|v.len()<=MAX_CELL_BYTES&&!v.contains('\0')),"Invalid workbook cell or row width");}
        let mut headers=HashSet::new();
        for v in &mut rows[0]{*v=v.trim().to_owned();ensure!(!v.is_empty()&&v.len()<=128&&!v.contains(['\r','\n'])&&headers.insert(v.to_ascii_lowercase()),"Invalid or duplicate column name");}
        let mut links=HashMap::new();
        if let Some(input)=sheet.get("links") {
            let input=input.as_array().context("Workbook links must be a list")?;
            ensure!(input.len()<=4096,"Worksheet exceeds 4096 linked cells");
            for link in input {
                let row=link["row"].as_u64().context("Invalid workbook link row")?;
                let col=link["col"].as_u64().context("Invalid workbook link column")?;
                ensure!(row<rows.len() as u64 && col<width as u64,"Workbook link is outside the imported table");
                let target=field(link,"target",2048,true)?;
                validate_source_link(target)?;
                ensure!(links.insert((row as usize,col as usize),target.to_owned()).is_none(),"Overlapping worksheet hyperlinks");
            }
        }
        parsed.push((name,rows,links));
    }
    let tx=c.transaction()?;get_project(&tx,p)?;let mut created=Vec::new();
    for (name,rows,links) in &parsed{created.push(import_rows(&tx,p,name,rows,links)?);}
    let first=created[0].clone();tx.commit()?;
    Ok(json!({"register":first,"registers":created,"rows":total,"imported":true}))
}
fn csv_field(out:&mut impl Write,v:&Value)->Result<()>{
    let mut text=match v{Value::Null=>String::new(),Value::String(s)=>s.clone(),_=>v.to_string()};
    // Formula injection protection for spreadsheet consumers. JSON project
    // export remains the lossless typed interchange format.
    if v.is_string()&&(text.trim_start().starts_with(['=','+','-','@'])||text.starts_with(['\t','\r','\n'])){text.insert(0,'\'');}
    write!(out,"\"{}\"",text.replace('"',"\"\""))?;Ok(())
}
fn csv_record(out:&mut impl Write,values:&[Value])->Result<()>{
    for(i,v)in values.iter().enumerate(){if i>0{write!(out,",")?;}csv_field(out,v)?;}
    write!(out,"\r\n")?;Ok(())
}
fn export_csv(c:&Connection,p:&str,t:&str,path:&Path)->Result<Value>{
    let meta=detail(c,p,t)?;let cols=meta["columns"].as_array().unwrap();ensure!(!cols.is_empty(),"Register has no columns");
    file_output::publish(path,"export","Choose a new CSV filename; existing files are not overwritten",|staged|{
        let mut out=BufWriter::new(fs::File::create(staged)?);out.write_all(b"\xef\xbb\xbf")?;
        csv_record(&mut out,&cols.iter().map(|v|v["name"].clone()).collect::<Vec<_>>())?;
        let column_index=cols.iter().enumerate().map(|(i,v)|(v["id"].as_str().unwrap(),i)).collect::<HashMap<_,_>>();
        let mut st=c.prepare("SELECT r.id,c.column_id,c.value FROM register_rows r LEFT JOIN register_cells c ON c.register_id=r.register_id AND c.row_id=r.id WHERE r.register_id=? ORDER BY r.position,r.id,c.column_id")?;
        let mut rows=st.query([t])?;let mut current=None;let mut values=vec![Value::Null;cols.len()];let mut count=0i64;
        while let Some(row)=rows.next()?{
            let id:String=row.get(0)?;
            if current.as_ref()!=Some(&id){if current.is_some(){csv_record(&mut out,&values)?;count+=1;values.fill(Value::Null);}current=Some(id);}
            if let Some(col)=row.get::<_,Option<String>>(1)?{
                if let Some(i)=column_index.get(col.as_str()){let v:String=row.get(2)?;values[*i]=serde_json::from_str(&v)?;}
            }
        }
        if current.is_some(){csv_record(&mut out,&values)?;count+=1;}
        out.flush()?;Ok(json!({"exported":true,"rows":count}))
    })
}

pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    if m=="register.reference.search"{return references::search(c,p,a);}
    if m=="register.import.preview"{return import_preview(c,p,a);}
    if m=="register.import.commit"{return import_commit(c,p,a);}
    if m=="register.import.workbook"{return import_workbook(c,p,a);}
    if m=="register.list"{get_project(c,p)?;let(l,o)=page(a);let mut st=c.prepare(&format!("SELECT {TABLE} FROM registers WHERE project_id=? ORDER BY name,id LIMIT ? OFFSET ?"))?;
        let v=st.query_map(params![p,l+1,o],table_row)?.collect::<rusqlite::Result<Vec<_>>>()?;return Ok(paged(v,l,o));}
    let t=id(a,"registerId")?;
    match m{
        "register.get"=>{let mut result=detail(c,p,t)?;if a["includeReferences"]!=false { add_column_source_links(c,t,&mut result)?; } Ok(result)},
        "register.views.list"|"register.view.save"|"register.view.delete"=>register_views::dispatch(c,p,t,m,a),
        "register.tsv.parse"=>{
            table(c,p,t)?;
            let rows=parse_delimited_fields(field(a,"text",64*1024,false)?,'\t')?;
            let cells:usize=rows.iter().map(Vec::len).sum();
            ensure!((1..=100).contains(&cells),"Paste requires 1–100 cells");
            Ok(json!({"rows":rows}))
        },
        "register.export.csv"=>export_csv(c,p,t,Path::new(field(a,"path",16384,true)?)),
        "register.query"=>{
            let mut meta=detail(c,p,t)?;
            if a["includeReferences"]!=false {add_column_source_links(c,t,&mut meta)?;}
            let mut result=query_rows(c,&meta,a)?;
            result["register"]=meta;
            Ok(result)
        },
        "register.column.preview"=>edit_column(c,p,t,a,false),
        "register.column.update"=>edit_column(c,p,t,a,true),
        "register.cell.get"=>{table(c,p,t)?;let r=id(a,"rowId")?;let k=id(a,"columnId")?;ensure_row(c,t,r)?;let col=column(c,t,k)?;
            let include_references=a["includeReferences"]!=false;
            let mut v=c.query_row("SELECT value,revision,source_link FROM register_cells WHERE register_id=? AND row_id=? AND column_id=?",params![t,r,k],|r|{
                let mut cell=json!({"value":parse_json(0,&r.get::<_,String>(0)?)?,"revision":r.get::<_,i64>(1)?.to_string()});
                if include_references {
                    if let Some(target)=r.get::<_,Option<String>>(2)? { cell["sourceLink"]=json!(target); }
                }
                Ok(cell)
            }).optional()?.unwrap_or(json!({"value":null,"revision":"0"}));
            if let Some(pins) = CellPins::tracked(c,a)? {
                v["revisionPin"] = json!(pins.pin(r,&col,&v["value"])?);
            }
            if a["includeReferences"]!=false&&col["kind"]=="Record reference"&&!v["value"].is_null(){
                v["reference"]=references::resolve(c,p,&v["value"])?;
            }
            Ok(v)},
        "register.create"=>{let name=field(a,"name",256,true)?.trim();let tx=c.transaction()?;get_project(&tx,p)?;
            tx.execute(&format!("INSERT INTO registers(id,project_id,name,updated_at) VALUES(?,?,?,{NOW})"),params![t,p,name])?;
            log(&tx,p,t,"register.created","1")?;let v=detail(&tx,p,t)?;tx.commit()?;Ok(v)},
        "register.rename"|"register.column.add"=>{let tx=c.transaction()?;let meta=table(&tx,p,t)?;let expected=rev(a)?;
            ensure!(s(&meta,"revision")?.parse::<i64>()?==expected,"Register schema changed; reload");
            if m=="register.rename"{let name=field(a,"name",256,true)?.trim();tx.execute("UPDATE registers SET name=? WHERE id=?",params![name,t])?;}else{add_column(&tx,p,t,a)?;}
            touch(&tx,p,t,m,&(expected+1).to_string(),true)?;let v=detail(&tx,p,t)?;tx.commit()?;Ok(v)},
        "register.row.add"=>{let r=id(a,"rowId")?;let tx=c.transaction()?;table(&tx,p,t)?;
            let position:i64=tx.query_row("SELECT COALESCE(max(position),0)+1 FROM register_rows WHERE register_id=?",[t],|r|r.get(0))?;
            tx.execute("INSERT INTO register_rows VALUES(?,?,?)",params![r,t,position])?;
            tx.execute(&format!("INSERT INTO register_cells(register_id,row_id,column_id,value,revision,updated_at)
                SELECT register_id,?,id,default_value,1,{NOW} FROM register_columns
                WHERE register_id=? AND default_value IS NOT NULL AND json_type(default_value)<>'null'"),params![r,t])?;
            let cells=columns(&tx,t)?.into_iter().filter(|col|!col["defaultValue"].is_null()).map(|col|
                (col["id"].as_str().unwrap().to_owned(),json!({"value":col["defaultValue"],"revision":"1"})))
                .collect::<serde_json::Map<_,_>>();
            touch(&tx,p,t,m,"",false)?;tx.commit()?;Ok(json!({"id":r,"position":position,"cells":cells}))},
        "register.cell.set"=>{
            let tx=c.transaction()?;table(&tx,p,t)?;
            let pins = CellPins::tracked(&tx,a)?;
            let v=set_cell(&tx,p,t,a,pins.as_ref())?;
            touch(&tx,p,t,m,s(&v,"revision")?,false)?;tx.commit()?;Ok(v)
        },
        "register.cells.set"=>{let edits=a.get("edits").and_then(Value::as_array).ok_or_else(||anyhow!("Edits required"))?;ensure!(!edits.is_empty()&&edits.len()<=100,"Batch requires 1–100 edits");
            let tx=c.transaction()?;table(&tx,p,t)?;let mut result=Vec::new();let mut seen=HashSet::new();
            let pins = CellPins::tracked(&tx,a)?;
            for (index, edit) in edits.iter().enumerate() {
                ensure!(seen.insert((id(edit,"rowId")?,id(edit,"columnId")?)),"Duplicate cell in batch");
                let saved = set_cell(&tx,p,t,edit,pins.as_ref()).map_err(|error| {
                    let message = format!("Edit {}: {error}",index+1);
                    error.context(message)
                })?;
                result.push(saved);
            }
            touch(&tx,p,t,m,"",false)?;tx.commit()?;Ok(json!({"items":result,"atomic":true}))},
        _=>bail!("Unknown register operation")
    }
}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    write!(out,",\"registers\":[")?;let mut st=c.prepare(&format!("SELECT {TABLE} FROM registers WHERE project_id=? ORDER BY id"))?;
    let mut rows=st.query([p])?;let mut first=true;
    while let Some(row)=rows.next()?{if !first{write!(out,",")?;}first=false;let mut meta=table_row(row)?;let t=s(&meta,"id")?.to_owned();meta["columns"]=json!(columns(c,&t)?);meta["views"]=json!(register_views::list(c,&t)?);
        add_column_source_links(c,&t,&mut meta)?;
        write!(out,"{{\"metadata\":")?;serde_json::to_writer(&mut *out,&meta)?;write!(out,",\"rows\":[")?;
        let mut rs=c.prepare("SELECT id,position FROM register_rows WHERE register_id=? ORDER BY position")?;let mut rr=rs.query([&t])?;
        let mut first_row=true;let mut cs=c.prepare("SELECT column_id,value,revision,source_link FROM register_cells WHERE register_id=? AND row_id=? ORDER BY column_id")?;
        while let Some(r)=rr.next()?{if !first_row{write!(out,",")?;}first_row=false;let rid:String=r.get(0)?;let pos:i64=r.get(1)?;
            let cells=cs.query_map(params![&t,&rid],|r|{
                let mut cell=json!({"columnId":r.get::<_,String>(0)?,"value":parse_json(1,&r.get::<_,String>(1)?)?,"revision":r.get::<_,i64>(2)?.to_string()});
                if let Some(target)=r.get::<_,Option<String>>(3)?{cell["sourceLink"]=json!(target);}
                Ok(cell)
            })?.collect::<rusqlite::Result<Vec<_>>>()?;
            serde_json::to_writer(&mut *out,&json!({"id":rid,"position":pos,"cells":cells}))?;
        }write!(out,"]}}")?;
    }write!(out,"]")?;Ok(())
}
#[cfg(test)]
mod tests{
    #[test]
    fn register_text_reports_byte_limit_and_null_character_separately() {
        let column = json!({"kind":"Long text"});
        let at_limit = "🌊".repeat(MAX_CELL_BYTES / 4);
        assert!(validate_cell(&column, &json!(at_limit)).is_ok());
        let oversized = validate_cell(&column, &json!(at_limit + "x")).unwrap_err();
        assert_eq!(oversized.to_string(), "Cell text exceeds 4096 UTF-8 bytes");
        let nul = validate_cell(&column, &json!("a\0b")).unwrap_err();
        assert_eq!(nul.to_string(), "Cell text contains a U+0000 character");
    }

    #[test]fn workbook_import_is_atomic_and_preserves_inert_text(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Workbook"})).unwrap()["id"].as_str().unwrap().to_string();
        let mut a=json!({"projectId":p,"sheets":[{"name":"First","rows":[["ID","Formula"],["007","=1+2"]]},{"name":"Second","rows":[["Name"],["Test"]]}]});
        a["sheets"][1]["rows"][0][0]=json!("");
        assert!(dispatch(&mut c,"register.import.workbook",&a).is_err());assert_eq!(dispatch(&mut c,"register.list",&json!({"projectId":p})).unwrap()["items"],json!([]));
        a["sheets"][1]["rows"][0][0]=json!("Name");
        a["sheets"][0]["links"]=json!([{"row":0,"col":0,"target":"#Second!A1"},{"row":1,"col":0,"target":"https://example.test/record/007"}]);
        let v=dispatch(&mut c,"register.import.workbook",&a).unwrap();assert_eq!(v["registers"].as_array().unwrap().len(),2);
        let id=v["register"]["id"].clone();let rows=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":id})).unwrap();
        let col=v["register"]["columns"][0]["id"].as_str().unwrap();let formula=v["register"]["columns"][1]["id"].as_str().unwrap();
        assert_eq!(rows["items"][0]["cells"][col]["value"],"007");assert_eq!(rows["items"][0]["cells"][formula]["value"],"=1+2");
        assert_eq!(rows["register"]["columns"][0]["sourceLink"],"#Second!A1");
        assert_eq!(rows["items"][0]["cells"][col]["sourceLink"],"https://example.test/record/007");
        let mut cell=json!({"projectId":p,"registerId":id,"rowId":rows["items"][0]["id"],"columnId":col,"revision":"1","value":"Title"});
        assert_eq!(dispatch(&mut c,"register.cell.set",&cell).unwrap()["sourceLink"],"https://example.test/record/007");
        cell["revision"]=json!("2");
        let shared=crate::dispatch(&mut c,"shared.register.cell",&cell).unwrap();
        assert_eq!(shared["value"],"Title");
        assert!(shared.get("sourceLink").is_none());
        let mut output=b"{\"project\":null".to_vec();
        export(&c,&p,&mut output).unwrap();
        output.push(b'}');
        let exported:Value=serde_json::from_slice(&output).unwrap();
        assert!(exported.to_string().contains("https://example.test/record/007"));
        assert!(exported.to_string().contains("#Second!A1"));
    }

    use super::*;
    fn uid()->String{Uuid::new_v4().to_string()}
    fn project(c:&mut Connection)->String{super::super::dispatch(c,"project.create",&json!({"name":"Test"})).unwrap()["id"].as_str().unwrap().to_string()}
    #[test]
    fn chat_register_references_follow_the_slot_through_handoff() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c);
        let other=project(&mut c);
        let (t,col,row,slot_id)=(uid(),uid(),uid(),uid());
        let slot=crate::dispatch(&mut c,"chat.create",&json!({
            "projectId":p,"requestId":uid(),"id":slot_id,"label":"Build review","role":"Reviewer","area":"","provider":"ChatGPT","link":""
        })).unwrap();
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Chat references"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"revision":"1","name":"Slot","kind":"Record reference","columnId":col})).unwrap();
        dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row})).unwrap();
        let value=format!("chat:{slot_id}");
        let mut cell=json!({"projectId":p,"registerId":t,"columnId":col,"rowId":row,"revision":"0","value":value});
        let denied=crate::dispatch(&mut c,"shared.register.set",&cell).unwrap_err();
        assert!(denied.is::<crate::discovery::DomainAccessDenied>());
        // The selected connection supplies the grant for every edit in the batch.
        let second = uid();
        dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":second})).unwrap();
        let mut batch = json!({"projectId":p,"registerId":t,"edits":[
            {"rowId":second,"columnId":col,"revision":"0","value":value,"referenceGrant":{"collaboration":true}}
        ]});
        let denied=crate::dispatch(&mut c,"shared.register.set",&batch).unwrap_err();
        assert!(denied.is::<crate::discovery::DomainAccessDenied>());
        batch["referenceGrant"]=json!({"collaboration":true});
        assert_eq!(crate::dispatch(&mut c,"shared.register.set",&batch).unwrap(),
            json!({"registerId":t,"atomic":true,"revisions":["1"]}));
        cell["referenceGrant"]=json!({"collaboration":true});
        assert_eq!(crate::dispatch(&mut c,"shared.register.set",&cell).unwrap()["saved"],true);
        let successor=crate::dispatch(&mut c,"chat.handoff",&json!({
            "projectId":p,"requestId":uid(),"id":slot_id,"conversationId":slot["conversationId"],
            "revision":slot["revision"],"note":"Continue review","provider":"ChatGPT","link":""
        })).unwrap();
        assert_ne!(successor["conversationId"],slot["conversationId"]);
        let received=dispatch(&mut c,"register.cell.get",&cell).unwrap();
        assert_eq!(received["reference"]["id"],slot_id);
        assert_eq!(received["reference"]["name"],"Build review");
        assert_eq!(received["value"],value);
        assert!(references::resolve(&c,&other,&cell["value"]).is_err());
        let found=references::search(&c,&p,&json!({"targetKind":"chat","query":"Reviewer"})).unwrap();
        assert_eq!(found["items"][0]["id"],slot_id);
        let hidden=references::search(&c,&other,&json!({"targetKind":"chat","query":"Reviewer"})).unwrap();
        assert_eq!(hidden["items"],json!([]));
    }

    #[test]
    fn register_search_matches_latin_accents_with_typed_filters_and_paging() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let t = uid();
        let description = uid();
        let quantity = uid();
        dispatch(&mut c, "register.create", &json!({
            "projectId":p,"registerId":t,"name":"Inventory"
        })).unwrap();
        for (column, name, kind, revision) in [
            (&description, "Description", "Text", "1"),
            (&quantity, "Quantity", "Number", "2"),
        ] {
            dispatch(&mut c, "register.column.add", &json!({
                "projectId":p,"registerId":t,"columnId":column,"name":name,"kind":kind,"revision":revision
            })).unwrap();
        }
        let rows = [uid(), uid(), uid()];
        for (row, label, amount) in [
            (&rows[0], json!("ÉCHANTILLON nord"), 17),
            (&rows[1], json!("E\u{301}CHANTILLON sud"), 0),
            (&rows[2], Value::Null, 3),
        ] {
            dispatch(&mut c, "register.row.add", &json!({
                "projectId":p,"registerId":t,"rowId":row
            })).unwrap();
            for (column, value) in [(&description, label), (&quantity, json!(amount))] {
                dispatch(&mut c, "register.cell.set", &json!({
                    "projectId":p,"registerId":t,"rowId":row,"columnId":column,"value":value,"revision":"0"
                })).unwrap();
            }
        }
        for query in ["échantillon", "echantillon", "ÉCHANTILLON"] {
            let mut args = json!({
                "projectId":p,"registerId":t,"query":query,"columnIds":[quantity],
                "sortColumnId":quantity,"limit":1,
                "filters":[{"columnId":quantity,"operator":"gte","value":0}]
            });
            let first = dispatch(&mut c, "register.query", &args).unwrap();
            assert_eq!(first["items"][0]["id"], rows[1]);
            assert!(first["items"][0]["cells"].get(&description).is_none());
            assert_eq!(first["nextOffset"], 1);

            let shared = crate::dispatch(&mut c, "shared.register.query", &args).unwrap();
            assert_eq!(shared["items"][0]["rowId"], rows[1]);
            args["offset"] = first["nextOffset"].clone();
            let second = dispatch(&mut c, "register.query", &args).unwrap();
            assert_eq!(second["items"][0]["id"], rows[0]);
            assert!(second["nextOffset"].is_null());
        }
        let numeric = dispatch(&mut c, "register.query", &json!({
            "projectId":p,"registerId":t,"query":"17"
        })).unwrap();
        assert_eq!(numeric["items"][0]["id"], rows[0]);
        assert_eq!(numeric["items"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn register_references_are_scoped_and_follow_archived_records() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c);let other=project(&mut c);
        let (t,col,row,local,ai,foreign)=(uid(),uid(),uid(),uid(),uid(),uid());
        for (project,id,name,visibility) in [
            (&p,&local,"Local-only note","Local"),(&p,&ai,"Shared note","AI"),(&other,&foreign,"Foreign note","AI")
        ] {
            save_note(&mut c,&json!({"projectId":project,"id":id,"kind":"Note","title":name,
                "body":"","summary":"","provenance":"Declared","visibility":visibility})).unwrap();
        }
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"References"})).unwrap();
        let mut definition=json!({"projectId":p,"registerId":t,"revision":"1","name":"Source","kind":"Record reference",
            "columnId":col,"defaultValue":format!("note:{foreign}")});
        assert!(dispatch(&mut c,"register.column.add",&definition).is_err());
        definition["defaultValue"]=Value::Null;
        dispatch(&mut c,"register.column.add",&definition).unwrap();
        dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row})).unwrap();
        let mut cell=json!({"projectId":p,"registerId":t,"columnId":col,"rowId":row,"revision":"0","value":format!("note:{foreign}")});
        assert!(dispatch(&mut c,"register.cell.set",&cell).is_err());
        cell["value"]=json!(format!("note:{local}"));
        let saved=dispatch(&mut c,"register.cell.set",&cell).unwrap();
        assert_eq!(saved["reference"]["name"],"Local-only note");

        let scope=crate::dispatch(&mut c,"shared.register.query",&json!({"projectId":p,"registerId":t,"columnIds":[col]})).unwrap();
        assert_eq!(scope["items"][0]["cells"][&col]["value"],format!("note:{local}"));
        assert!(!scope.to_string().contains("Local-only note"));

        let x=uid();
        dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":x})).unwrap();
        cell["rowId"]=json!(x);
        let denied=crate::dispatch(&mut c,"shared.register.set",&cell).unwrap_err();
        assert!(denied.is::<crate::discovery::DomainAccessDenied>());
        crate::dispatch(&mut c,"note.archive",&json!({"projectId":p,"id":local,"revision":"1"})).unwrap();
        cell["rowId"]=json!(row);
        let read=dispatch(&mut c,"register.cell.get",&cell).unwrap();
        assert_eq!(read["reference"]["archived"],true);
        cell["rowId"]=json!(x);
        cell["value"]=json!(format!("note:{ai}"));
        assert_eq!(crate::dispatch(&mut c,"shared.register.set",&cell).unwrap()["saved"],true);

        let results=dispatch(&mut c,"register.reference.search",&json!({"projectId":p,"targetKind":"note","query":"note"})).unwrap();
        assert_eq!(results["items"].as_array().unwrap().len(),1);
        assert_eq!(results["items"][0]["id"],ai);
    }

    #[test]
    fn typed_defaults_affect_only_future_rows_and_remain_editable() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c);
        let (t,flag,count,label,before,after,latest)=(uid(),uid(),uid(),uid(),uid(),uid(),uid());
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Defaults"})).unwrap();
        let add_row=|c:&mut Connection,row:&str|
            dispatch(c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row})).unwrap();
        assert_eq!(add_row(&mut c,&before)["cells"],json!({}));
        for (i,column,name,kind,value) in [(1,&flag,"Ready","Boolean",json!(false)),
            (2,&count,"Count","Number",json!(0)),(3,&label,"Label","Text",json!(""))] {
            dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":column,
                "name":name,"kind":kind,"revision":i.to_string(),"defaultValue":value})).unwrap();
        }
        let created=add_row(&mut c,&after);
        assert_eq!(created["cells"][&flag],json!({"value":false,"revision":"1"}));
        assert_eq!(created["cells"][&count],json!({"value":0,"revision":"1"}));
        assert_eq!(created["cells"][&label],json!({"value":"","revision":"1"}));
        let mut change=json!({"projectId":p,"registerId":t,"columnId":count,"name":"Count","kind":"Number","revision":"4","defaultValue":"8"});
        assert!(dispatch(&mut c,"register.column.preview",&change).is_err());
        change["defaultValue"]=json!(8);
        let preview=dispatch(&mut c,"register.column.preview",&change).unwrap();
        assert_eq!(preview["converted"],0);
        change["token"]=preview["token"].clone();
        dispatch(&mut c,"register.column.update",&change).unwrap();
        assert_eq!(add_row(&mut c,&latest)["cells"][&count]["value"],8);
        let state=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t})).unwrap();
        assert!(state["items"][0]["cells"][&count].is_null());
        assert_eq!(state["items"][1]["cells"][&count]["value"],0);
        assert_eq!(state["items"][2]["cells"][&count]["value"],8);
        dispatch(&mut c,"register.cell.set",&json!({"projectId":p,"registerId":t,"rowId":latest,
            "columnId":count,"revision":"1","value":null})).unwrap();
        let recorded=dispatch(&mut c,"register.cell.get",&json!({"projectId":p,"registerId":t,
            "rowId":latest,"columnId":count})).unwrap();
        assert_eq!(recorded,json!({"value":null,"revision":"2"}));
    }

    #[test]
    fn typed_filters_distinguish_zero_false_empty_and_null_before_paging() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c);
        let (t,num,flag,code)=(uid(),uid(),uid(),uid());
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Inventory"})).unwrap();
        for (i,column,name,kind) in [(1,&num,"Quantity","Number"),(2,&flag,"Ready","Boolean"),(3,&code,"Code","Text")] {
            dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":column,"name":name,"kind":kind,"revision":i.to_string()})).unwrap();
        }
        let rows: Vec<_>=(0..4).map(|_|uid()).collect();
        for (i,row) in rows.iter().enumerate() {
            dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row})).unwrap();
            let values=[(json!(0),json!(false),json!("")),(json!(0),json!(true),json!("001")),
                (json!(2),json!(false),json!("001")),(Value::Null,Value::Null,Value::Null)];
            let (n,f,s)=&values[i];
            for (column,value) in [(&num,n),(&flag,f),(&code,s)] {
                dispatch(&mut c,"register.cell.set",&json!({"projectId":p,"registerId":t,"columnId":column,"rowId":row,"value":value,"revision":"0"})).unwrap();
            }
        }
        let filter=|column:&str,operator:&str,value:Value|json!({"columnId":column,"operator":operator,"value":value});
        let mut read=|filters:Vec<Value>|dispatch(&mut c,"register.query",&json!({
            "projectId":p,"registerId":t,"filters":filters,"columnIds":[code],"limit":1
        }));
        let zero=read(vec![filter(&num,"eq",json!(0)),filter(&flag,"eq",json!(false))]).unwrap();
        assert_eq!(zero["items"][0]["id"],rows[0]);
        assert_eq!(zero["items"][0]["cells"][&code]["value"],"");
        assert!(zero["items"][0]["cells"][&flag].is_null());
        let next=read(vec![filter(&num,"gte",json!(0)),filter(&code,"eq",json!("001"))]).unwrap();
        assert_eq!(next["items"][0]["id"],rows[1]);
        assert_eq!(next["nextOffset"],1);
        assert_eq!(read(vec![filter(&code,"null",Value::Null)]).unwrap()["items"][0]["id"],rows[3]);
        assert_eq!(read(vec![filter(&code,"eq",json!(""))]).unwrap()["items"][0]["id"],rows[0]);
        assert!(read(vec![filter(&flag,"eq",json!(0))]).is_err());
        assert!(read(vec![filter(&code,"gte",json!("001"))]).is_err());
    }

    #[test]
    fn column_conversion_preserves_ids_and_revalidates_exact_cells() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let other = project(&mut c);
        let (t,col,row,row2) = (uid(),uid(),uid(),uid());
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Costs"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":col,"name":"Cost text","kind":"Text","revision":"1"})).unwrap();
        for row_id in [&row,&row2] {
            dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row_id})).unwrap();
        }
        let mut cell = json!({"projectId":p,"registerId":t,"rowId":row,"columnId":col,"revision":"0","value":"42"});
        let mut cell2 = json!({"projectId":p,"registerId":t,"rowId":row2,"columnId":col,"revision":"0","value":"007"});
        dispatch(&mut c,"register.cell.set",&cell).unwrap();
        dispatch(&mut c,"register.cell.set",&cell2).unwrap();
        let mut change = json!({"projectId":other,"registerId":t,"columnId":col,"revision":"2","name":"Cost","kind":"Number"});
        assert!(dispatch(&mut c,"register.column.preview",&change).is_err());
        change["projectId"] = json!(p);
        let invalid = dispatch(&mut c,"register.column.preview",&change).unwrap();
        assert_eq!(invalid["incompatible"],1);
        assert_eq!(invalid["conflicts"][0]["before"],"007");
        change["token"] = invalid["token"].clone();
        assert!(dispatch(&mut c,"register.column.update",&change).is_err());
        assert_eq!(dispatch(&mut c,"register.cell.get",&cell2).unwrap()["value"],"007");
        assert_eq!(table(&c,&p,&t).unwrap()["revision"],"2");

        cell2["revision"] = json!("1");
        cell2["value"] = Value::Null;
        dispatch(&mut c,"register.cell.set",&cell2).unwrap();
        let view=uid();
        let mut view_req=json!({"projectId":p,"registerId":t,"viewId":view,"name":"Filtered",
            "settings":{"query":"","direction":"asc","sortColumnId":"","columns":[{"id":col}],
            "filters":[{"columnId":col,"operator":"eq","value":"007"}]}});
        dispatch(&mut c,"register.view.save",&view_req).unwrap();
        let blocked=dispatch(&mut c,"register.column.preview",&change).unwrap();
        assert_eq!(blocked["incompatible"],0);
        assert_eq!(blocked["blockedViews"],json!(["Filtered"]));
        change["token"]=blocked["token"].clone();
        assert!(dispatch(&mut c,"register.column.update",&change).is_err());
        view_req["revision"]=json!("1");
        view_req["settings"]["filters"][0]["value"]=json!("17");
        dispatch(&mut c,"register.view.save",&view_req).unwrap();
        let preview = dispatch(&mut c,"register.column.preview",&change).unwrap();
        assert_eq!(preview["incompatible"],0);
        assert_eq!(preview["examples"][0]["after"],42);
        cell["revision"] = json!("1");
        cell["value"] = json!("17");
        dispatch(&mut c,"register.cell.set",&cell).unwrap();
        change["token"] = preview["token"].clone();
        assert!(dispatch(&mut c,"register.column.update",&change).unwrap_err().to_string().contains("preview"));
        let refreshed = dispatch(&mut c,"register.column.preview",&change).unwrap();
        change["token"] = refreshed["token"].clone();
        let saved = dispatch(&mut c,"register.column.update",&change).unwrap();
        assert_eq!(saved["revision"],"3");
        assert_eq!(saved["columns"][0]["id"],col);
        assert_eq!(saved["columns"][0]["name"],"Cost");
        assert_eq!(saved["columns"][0]["kind"],"Number");
        let saved_view=register_views::list(&c,&t).unwrap().remove(0);
        assert_eq!(saved_view["settings"]["filters"][0]["value"],17);
        assert_eq!(saved_view["revision"],"3");
        assert_eq!(dispatch(&mut c,"register.cell.get",&cell).unwrap(),json!({"value":17,"revision":"3"}));
        assert_eq!(dispatch(&mut c,"register.cell.get",&cell2).unwrap(),json!({"value":null,"revision":"2"}));
        cell["revision"] = json!("2");
        cell["value"] = json!(25);
        assert!(dispatch(&mut c,"register.cell.set",&cell).is_err());
    }

    #[test]fn independent_cells_atomic_batch_scope_and_types(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let other=project(&mut c);let t=uid();let a=uid();let b=uid();let row=uid();
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Technologies"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":a,"name":"Code","kind":"Text","revision":"1"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":b,"name":"Active","kind":"Boolean","revision":"2"})).unwrap();
        dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row})).unwrap();
        let x=json!({"projectId":p,"registerId":t,"rowId":row,"columnId":a,"value":"001","revision":"0"});
        assert_eq!(dispatch(&mut c,"register.cell.set",&x).unwrap()["revision"],"1");
        let y=json!({"projectId":p,"registerId":t,"rowId":row,"columnId":b,"value":false,"revision":"0"});
        assert_eq!(dispatch(&mut c,"register.cell.set",&y).unwrap()["revision"],"1");
        let mut stale=x.clone();stale["value"]=json!("bad");assert!(dispatch(&mut c,"register.cell.set",&stale).is_err());
        let mut bad=y.clone();bad["value"]=json!("false");bad["revision"]=json!("1");
        let batch=json!({"projectId":p,"registerId":t,"edits":[{"rowId":row,"columnId":a,"revision":"1","value":"changed"},bad]});
        assert!(dispatch(&mut c,"register.cells.set",&batch).is_err());
        let page=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"query":"001"})).unwrap();
        assert_eq!(page["items"][0]["cells"][&a]["value"],"001");assert_eq!(page["items"][0]["cells"][&b]["value"],false);
        assert!(dispatch(&mut c,"register.get",&json!({"projectId":other,"registerId":t})).is_err());
        let shared_batch=json!({"projectId":p,"registerId":t,"edits":[
            {"rowId":row,"columnId":a,"revision":"1","value":"002"},
            {"rowId":row,"columnId":b,"revision":"0","value":true}
        ]});
        let conflict=crate::dispatch(&mut c,"shared.register.set",&shared_batch).unwrap_err();
        assert!(conflict.to_string().contains("Edit 2: Cell changed"));
        assert_eq!(dispatch(&mut c,"register.cell.get",&x).unwrap()["value"],"001");
        let mut clear=x;clear["revision"]=json!("1");clear["value"]=Value::Null;
        assert_eq!(dispatch(&mut c,"register.cell.set",&clear).unwrap()["revision"],"2");
        assert_eq!(dispatch(&mut c,"register.cell.get",&clear).unwrap(),json!({"value":null,"revision":"2"}));
        let mut output=Vec::new();export(&c,&p,&mut output).unwrap();
        let json:Value=serde_json::from_str(&format!("{{\"test\":0{}}}",String::from_utf8(output).unwrap())).unwrap();assert_eq!(json["registers"][0]["rows"][0]["cells"].as_array().unwrap().len(),2);
        assert!(valid_date("2024-02-29"));assert!(!valid_date("2025-02-29"));assert!(!valid_date("2026-13-01"));
    }
    #[test]fn delimited_import_export_is_atomic_and_preserves_text(){
        let parsed=parse_delimited("\u{feff}Code;Notes\r\n001;\"line1\r\nline2; \"\"quoted\"\"\"\r\n002;=SUM(1)\r\n003;\r\n",';').unwrap();
        assert_eq!(parsed[1][0],"001");assert_eq!(parsed[1][1],"line1\r\nline2; \"quoted\"");assert_eq!(parsed[3][1],"");
        for bad in ["A,A\n1,2","A,B\n1","A\n\"unfinished","A\n\"x\"z","A\nx\"y"]{assert!(parse_delimited(bad,',').is_err(),"{bad}");}
        let dir=std::env::temp_dir().join(format!("architect-csv-{}",uid()));fs::create_dir(&dir).unwrap();
        let path=dir.join("Import.csv");fs::write(&path,"Code,Description\r\n001,\"hello, world\"\r\n002,=1+1\r\n003,\r\n").unwrap();
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);
        let mut a=json!({"projectId":p,"path":path.to_str().unwrap(),"delimiter":"comma"});
        let preview=dispatch(&mut c,"register.import.preview",&a).unwrap();assert_eq!(preview["rows"],3);
        a["digest"]=json!("wrong");assert!(dispatch(&mut c,"register.import.commit",&a).is_err());
        assert_eq!(dispatch(&mut c,"register.list",&json!({"projectId":p})).unwrap()["items"],json!([]));
        a["digest"]=preview["digest"].clone();let receipt=dispatch(&mut c,"register.import.commit",&a).unwrap();
        let register=&receipt["register"];let t=register["id"].as_str().unwrap();let col=register["columns"][0]["id"].as_str().unwrap();let col2=register["columns"][1]["id"].as_str().unwrap();
        let r=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t})).unwrap();
        assert_eq!(r["items"][0]["cells"][col]["value"],"001");assert_eq!(r["items"][1]["cells"][col2]["value"],"=1+1");assert_eq!(r["items"][2]["cells"][col2]["value"],"");
        let out=dir.join("export.csv");let args=json!({"projectId":p,"registerId":t,"path":out.to_str().unwrap()});
        assert_eq!(dispatch(&mut c,"register.export.csv",&args).unwrap()["rows"],3);
        let text=fs::read_to_string(&out).unwrap();assert!(text.contains("\"001\",\"hello, world\""));assert!(text.contains("\"'=1+1\""));assert!(dispatch(&mut c,"register.export.csv",&args).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn oversized_pages_continue_without_dropping_rows(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let t=uid();
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Wide register"})).unwrap();
        let mut cols=Vec::new();
        for n in 0..32{let col=uid();dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":col,"name":format!("Column {n}"),"kind":"Long text","revision":(n+1).to_string()})).unwrap();cols.push(col);}
        let text="\u{0001}".repeat(4096);
        for _ in 0..5{let r=uid();dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":r})).unwrap();
            let edits=cols.iter().map(|k|json!({"rowId":r,"columnId":k,"revision":"0","value":text})).collect::<Vec<_>>();
            dispatch(&mut c,"register.cells.set",&json!({"projectId":p,"registerId":t,"edits":edits})).unwrap();}
        let mut offset=0;let mut positions=Vec::new();
        loop{let page=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"limit":20,"offset":offset})).unwrap();
            assert!(serde_json::to_vec(&page).unwrap().len()<=MAX_QUERY_BYTES);
            for row in page["items"].as_array().unwrap(){positions.push(row["position"].as_i64().unwrap());}
            if let Some(next)=page["nextOffset"].as_i64(){assert!(next>offset);offset=next;}else{break;}}
        assert_eq!(positions,vec![1,2,3,4,5]);
    }
    #[test]fn typed_sort_projection_and_paging(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let t=uid();let n=uid();
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Numbers"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":n,"name":"Value","kind":"Number","revision":"1"})).unwrap();
        for v in [json!(10),json!(2),json!(0),Value::Null]{let r=uid();dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":r})).unwrap();dispatch(&mut c,"register.cell.set",&json!({"projectId":p,"registerId":t,"rowId":r,"columnId":n,"value":v,"revision":"0"})).unwrap();}
        let natural=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"limit":2,"offset":1,"columnIds":[n]})).unwrap();
        assert_eq!(natural["items"][0]["cells"][&n]["value"],2);
        assert_eq!(natural["items"][1]["cells"][&n]["value"],0);
        assert_eq!(natural["nextOffset"],3);
        let a=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"sortColumnId":n,"limit":2,"columnIds":[n]})).unwrap();
        assert_eq!(a["items"][0]["cells"][&n]["value"],0);assert_eq!(a["items"][1]["cells"][&n]["value"],2);assert_eq!(a["nextOffset"],2);
        let b=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"sortColumnId":n,"limit":2,"offset":2})).unwrap();
        assert_eq!(b["items"][0]["cells"][&n]["value"],10);assert_eq!(b["nextOffset"],Value::Null);
    }
    #[test]
    fn descending_row_order_respects_paging_and_filters() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let t = uid();
        let n = uid();
        dispatch(&mut c, "register.create", &json!({"projectId":p,"registerId":t,"name":"Rows"})).unwrap();
        dispatch(&mut c, "register.column.add", &json!({"projectId":p,"registerId":t,"columnId":n,"name":"Value","kind":"Number","revision":"1"})).unwrap();
        for v in [10, 0, 20, 30] {
            let r = uid();
            dispatch(&mut c, "register.row.add", &json!({"projectId":p,"registerId":t,"rowId":r})).unwrap();
            dispatch(&mut c, "register.cell.set", &json!({"projectId":p,"registerId":t,"rowId":r,"columnId":n,"value":v,"revision":"0"})).unwrap();
        }
        let positions = |page: &Value| page["items"].as_array().unwrap().iter()
            .map(|row| row["position"].as_i64().unwrap()).collect::<Vec<_>>();
        let mut args = json!({"projectId":p,"registerId":t,"direction":"desc","limit":2});
        let first = dispatch(&mut c, "register.query", &args).unwrap();
        assert_eq!(positions(&first), [4, 3]);
        assert_eq!(first["nextOffset"], 2);
        args["offset"] = first["nextOffset"].clone();
        let second = dispatch(&mut c, "register.query", &args).unwrap();
        assert_eq!(positions(&second), [2, 1]);
        assert!(second["nextOffset"].is_null());
        args["offset"] = json!(0);
        args["limit"] = json!(4);
        args["filters"] = json!([{"columnId":n,"operator":"gt","value":0}]);
        let filtered = dispatch(&mut c, "register.query", &args).unwrap();
        assert_eq!(positions(&filtered), [4, 3, 1]);
    }
    #[test]
    fn register_paste_parses_grids_without_headers_or_cell_writes() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let other = project(&mut c);
        let register = uid();
        dispatch(&mut c, "register.create", &json!({
            "projectId":p,"registerId":register,"name":"Clipboard"
        })).unwrap();
        let mut args = json!({
            "projectId":p,"registerId":register,"text":"001\t\"quoted\tcell\"\r\n002\t\r\n"
        });
        let result=dispatch(&mut c,"register.tsv.parse",&args).unwrap();
        assert_eq!(result["rows"],json!([["001","quoted\tcell"],["002",""]]));
        args["text"] = json!("one\ttwo\nthree");
        assert!(dispatch(&mut c,"register.tsv.parse",&args).is_err());
        args["text"] = json!("x\n".repeat(101));
        assert!(dispatch(&mut c,"register.tsv.parse",&args).is_err());
        args["text"] = json!("x");
        args["projectId"] = json!(other);
        assert!(dispatch(&mut c,"register.tsv.parse",&args).is_err());
        assert_eq!(dispatch(&mut c,"register.query",&json!({
            "projectId":p,"registerId":register
        })).unwrap()["totalRows"],0);
    }
}
