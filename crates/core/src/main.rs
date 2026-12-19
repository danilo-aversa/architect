use anyhow::{anyhow, bail, ensure, Context, Result};
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction};
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::{self, BufRead, BufReader, BufWriter, Read, Write};
use std::path::Path;
use std::time::Duration;
use unicode_normalization::{char::{canonical_combining_class, decompose_canonical}, UnicodeNormalization};
use uuid::Uuid;
mod context;
mod collaboration;
mod execution;
mod registers;
mod repository;
mod identifier_search;
mod repository_watch;
mod semantic;
mod shared;
mod backup;
mod file_output;
mod project_package;
mod review_zip;
mod architecture;
mod ui_assets;
const NOTE_KINDS: &[&str] = &["Note","Requirement","Feature","Decision","Problem","Solution","Glossary","Event","Rule"];
mod documents;
mod content_blocks;
mod discovery;
mod coordinator_api;
mod github_cache;
mod chronology;
mod knowledge_collections;
mod intelligence;
mod record_zip;

const SCHEMA_VERSION:i64=29;
const MAX_REQUEST: u64 = 2 * 1024 * 1024;
const NOW: &str = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const PROJECT: &str = "id,name,root,updated_at,seq";
const NOTE: &str = "id,project_id,title,kind,summary,body,provenance,visibility,revision,archived,updated_at,occurred_on,rule_area";
const SUMMARY: &str = "id,project_id,title,kind,summary,provenance,visibility,revision,archived,updated_at";

#[cfg(windows)]
fn sqlite_file_path(path: &Path) -> Result<std::path::PathBuf> {
    let path = std::path::absolute(path)?;
    // SQLite appends journal and WAL suffixes to the database filename.
    if path.as_os_str().len() < 240 { return Ok(path); }
    let parent = path.parent().context("Missing SQLite parent directory")?;
    let file = path.file_name().context("Missing SQLite filename")?;
    Ok(fs::canonicalize(parent)?.join(file))
}
#[cfg(not(windows))]
fn sqlite_file_path(path: &Path) -> Result<std::path::PathBuf> { Ok(path.to_owned()) }

fn open_sqlite(path: &Path, flags: rusqlite::OpenFlags) -> Result<Connection> {
    let path = sqlite_file_path(path)?;
    #[cfg(windows)]
    { Ok(Connection::open_with_flags_and_vfs(path, flags, "win32-longpath")?) }
    #[cfg(not(windows))]
    { Ok(Connection::open_with_flags(path, flags)?) }
}
fn open(path: &Path) -> Result<Connection> { init(open_sqlite(path, rusqlite::OpenFlags::default())?) }
fn init(c: Connection) -> Result<Connection> {
    let c=init_to_version(c,SCHEMA_VERSION)?;
    registers::install_page_versions(&c)?;
    documents::install_outline_cache(&c)?;
    context::install_revision_cache(&c)?;
    Ok(c)
}
fn init_to_version(mut c:Connection,target:i64)->Result<Connection>{
    ensure!((1..=SCHEMA_VERSION).contains(&target),"Unsupported schema version");
    c.busy_timeout(Duration::from_secs(3))?;
    c.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;")?;
    install_text_search(&c)?;
    let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    ensure!(version >= 0 && version <= target, "Database belongs to a newer or unsupported Architect version");
    if version == 0 {
        let tx = c.transaction()?;
        tx.execute_batch(r#"
CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT, updated_at TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0);
CREATE TABLE notes(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), title TEXT NOT NULL, kind TEXT NOT NULL,
 summary TEXT NOT NULL, body TEXT NOT NULL, provenance TEXT NOT NULL, visibility TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
 archived INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE INDEX notes_project ON notes(project_id,archived,updated_at DESC,id);
CREATE TABLE note_history(note_id TEXT NOT NULL REFERENCES notes(id), project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
 snapshot TEXT NOT NULL, PRIMARY KEY(note_id,revision));
CREATE INDEX history_project ON note_history(project_id,note_id,revision);
CREATE TABLE changes(project_id TEXT NOT NULL REFERENCES projects(id),seq INTEGER NOT NULL,entity_id TEXT NOT NULL,action TEXT NOT NULL,
 revision TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(project_id,seq));
CREATE VIRTUAL TABLE notes_fts USING fts5(title,summary,body,tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER notes_ai AFTER INSERT ON notes WHEN new.archived=0 BEGIN
 INSERT INTO notes_fts(rowid,title,summary,body) VALUES(new.rowid,new.title,new.summary,new.body);
END;
CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
 DELETE FROM notes_fts WHERE rowid=old.rowid;
 INSERT INTO notes_fts(rowid,title,summary,body) SELECT new.rowid,new.title,new.summary,new.body WHERE new.archived=0;
END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN DELETE FROM notes_fts WHERE rowid=old.rowid; END;
PRAGMA user_version=1;
"#)?;
        tx.commit()?;
    }
    if version < 2 && target >= 2 { context::migrate(&mut c)?; }
    if version < 3 && target >= 3 { collaboration::migrate(&mut c)?; }
    if version < 4 && target >= 4 { registers::migrate(&mut c)?; }
    if version < 5 && target >= 5 { architecture::migrate(&mut c)?; }
    if version < 6 && target >= 6 { documents::migrate(&mut c)?; }
    if version < 7 && target >= 7 { github_cache::migrate(&mut c)?; }
    if version < 8 && target >= 8 { chronology::migrate(&mut c)?; }
    if version < 9 && target >= 9 { architecture::migrate_external_targets(&mut c)?; }
    if version < 10 && target >= 10 { github_cache::migrate_scope(&mut c)?; }
    if version < 11 && target >= 11 { context::migrate_rules(&mut c)?; }
    if version < 12 && target >= 12 { architecture::migrate_models(&mut c)?; }
    if version < 13 && target >= 13 { github_cache::migrate_work_links(&mut c)?; }
    if version < 14 && target >= 14 { ui_assets::migrate(&mut c)?; }
    if version < 15 && target >= 15 { architecture::migrate_map(&mut c)?; }
    if version < 16 && target >= 16 { registers::migrate_views(&mut c)?; }
    if version < 17 && target >= 17 { chronology::migrate_event_sources(&mut c)?; }
    if version < 18 && target >= 18 { registers::migrate_defaults(&mut c)?; }
    if version < 19 && target >= 19 { registers::migrate_source_links(&mut c)?; }
    if version < 20 && target >= 20 { knowledge_collections::migrate(&mut c)?; }
    if version < 21 && target >= 21 { architecture::source::migrate(&mut c)?; }
    if version < 22 && target >= 22 { content_blocks::migrate(&mut c)?; }
    if version < 23 && target >= 23 { content_blocks::index::migrate(&mut c)?; }
    if version < 24 && target >= 24 { context::migrate_change_cursors(&mut c)?; }
    if version < 25 && target >= 25 { context::migrate_change_witnesses(&mut c)?; }
    if version < 26 && target >= 26 { execution::migrate(&mut c)?; }
    if version < 27 && target >= 27 { intelligence::migrate(&mut c)?; }
    if version < 28 && target >= 28 { intelligence::versions::migrate(&mut c)?; }
    if version < 29 && target >= 29 { intelligence::lab::migrate(&mut c)?; }
    Ok(c)
}
fn s<'a>(a:&'a Value,k:&str)->Result<&'a str>{a.get(k).and_then(Value::as_str).ok_or_else(||anyhow!("Missing or invalid {k}"))}
fn field<'a>(a:&'a Value,k:&str,max:usize,required:bool)->Result<&'a str>{
    let v=s(a,k)?;ensure!(v.len()<=max,"{k} is too long");ensure!(!required||!v.trim().is_empty(),"{k} is required");
    ensure!(!v.contains('\0'),"Invalid {k}");Ok(v)
}
fn id<'a>(a:&'a Value,k:&str)->Result<&'a str>{let v=s(a,k)?;ensure!(Uuid::parse_str(v).is_ok(),"Invalid {k}");Ok(v)}
fn rev(a:&Value)->Result<i64>{let r=s(a,"revision")?.parse::<i64>().context("Invalid revision")?;ensure!(r>0,"Invalid revision");Ok(r)}
fn root(a:&Value)->Result<Option<&str>>{match a.get("root"){None|Some(Value::Null)=>Ok(None),_=>{let v=field(a,"root",8192,false)?.trim();Ok(if v.is_empty(){None}else{Some(v)})}}}
fn page(a:&Value)->(i64,i64){(a.get("limit").and_then(Value::as_i64).unwrap_or(40).clamp(1,100),a.get("offset").and_then(Value::as_i64).unwrap_or(0).clamp(0,1_000_000))}
fn paged(mut items:Vec<Value>,limit:i64,offset:i64)->Value{let more=items.len()>limit as usize;items.truncate(limit as usize);json!({"items":items,"nextOffset":if more{Some(offset+limit)}else{None}})}
fn project_row(r:&Row<'_>)->rusqlite::Result<Value>{Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"root":r.get::<_,Option<String>>(2)?,"updatedAt":r.get::<_,String>(3)?,"sequence":r.get::<_,i64>(4)?.to_string()}))}
fn note_row(r:&Row<'_>)->rusqlite::Result<Value>{Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"title":r.get::<_,String>(2)?,"kind":r.get::<_,String>(3)?,"summary":r.get::<_,String>(4)?,"body":r.get::<_,String>(5)?,"provenance":r.get::<_,String>(6)?,"visibility":r.get::<_,String>(7)?,"revision":r.get::<_,i64>(8)?.to_string(),"archived":r.get::<_,i64>(9)?!=0,"updatedAt":r.get::<_,String>(10)?,"occurredOn":r.get::<_,Option<String>>(11)?,"ruleArea":r.get::<_,Option<String>>(12)?}))}
fn summary_row(r:&Row<'_>)->rusqlite::Result<Value>{Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"title":r.get::<_,String>(2)?,"kind":r.get::<_,String>(3)?,"summary":r.get::<_,String>(4)?,"provenance":r.get::<_,String>(5)?,"visibility":r.get::<_,String>(6)?,"revision":r.get::<_,i64>(7)?.to_string(),"archived":r.get::<_,i64>(8)?!=0,"updatedAt":r.get::<_,String>(9)?}))}
fn get_project(c:&Connection,p:&str)->Result<Value>{c.query_row(&format!("SELECT {PROJECT} FROM projects WHERE id=?"),[p],project_row).optional()?.ok_or_else(||anyhow!("Project not found"))}
fn get_note(c:&Connection,p:&str,n:&str)->Result<Value>{c.query_row(&format!("SELECT {NOTE} FROM notes WHERE project_id=? AND id=?"),params![p,n],note_row).optional()?.ok_or_else(||anyhow!("Record not found in this project"))}
fn log(tx:&Transaction<'_>,p:&str,n:&str,action:&str,r:&str)->Result<()>{
    tx.execute(&format!("UPDATE projects SET seq=seq+1,updated_at={NOW} WHERE id=?"),[p])?;
    tx.execute(&format!("INSERT INTO changes SELECT id,seq,?,?,?,{NOW} FROM projects WHERE id=?"),params![n,action,r,p])?;Ok(())
}
fn snapshot(tx:&Transaction<'_>,p:&str,n:&str,action:&str)->Result<Value>{
    let record=get_note(tx,p,n)?;let r=s(&record,"revision")?;
    tx.execute("INSERT INTO note_history VALUES(?,?,?,?)",params![n,p,r.parse::<i64>()?,serde_json::to_string(&record)?])?;
    log(tx,p,n,action,r)?;context::record_change(tx,p,n,&record)?;
    content_blocks::index::refresh(tx,&content_blocks::Owner{project:p,kind:"knowledge",id:n},s(&record,"body")?)?;
    Ok(record)
}
fn save_note(c:&mut Connection,a:&Value)->Result<Value>{
    let tx=c.transaction()?;
    let value=save_note_in(&tx,a)?;
    tx.commit()?;
    Ok(value)
}
fn note_title(a:&Value)->Result<&str>{Ok(field(a,"title",512,true)?.trim())}
fn save_note_in(tx:&Transaction<'_>,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let n=id(a,"id")?;let title=note_title(a)?;
    let kind=field(a,"kind",64,true)?;let summary=field(a,"summary",4096,false)?;let body=field(a,"body",256*1024,false)?;
    let provenance=s(a,"provenance")?;let visibility=s(a,"visibility")?;
    ensure!(NOTE_KINDS.contains(&kind),"Invalid kind");
    ensure!(["Declared","Observed","Inferred"].contains(&provenance),"Invalid provenance");
    ensure!(["Local","AI"].contains(&visibility),"Invalid visibility");
    let occurred=chronology::event_date(a,kind)?;
    let rule_area=if kind=="Rule"{ensure!(provenance=="Declared","Standing rules must be explicitly declared");ensure!(!body.trim().is_empty(),"Rule text is required");Some(context::rule_area(a)?)}else{None};
    get_project(tx,p)?;
    if kind!="Decision"{chronology::ensure_unlinked(tx,p,n)?;}
    if kind!="Event"{chronology::ensure_no_event_source(tx,p,n)?;}
    let before=if a["revision"].is_null(){None}else{Some(get_note(tx,p,n)?)};
    if let Some(current)=&before {
        ensure!(current["archived"]==false && current["revision"]==a["revision"], "Record changed or is archived; reload before saving");
    }
    ensure!(kind!="Rule" || a["blockEdits"].is_null(),"Standing rules are authored as Markdown");
    let body=content_blocks::prepare_body(tx,&content_blocks::Owner{project:p,kind:"knowledge",id:n},
        before.as_ref().and_then(|v|v["body"].as_str()).unwrap_or(""),body,a.get("blockEdits"),&a["blockAccess"])?;
    let action=if a.get("revision").map_or(true,Value::is_null){
        let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM notes WHERE id=?)",[n],|r|r.get(0))?;
        ensure!(!exists,"Record ID already exists; reload before retrying");
        tx.execute(&format!("INSERT INTO notes(id,project_id,title,kind,summary,body,provenance,visibility,updated_at,occurred_on,rule_area) VALUES(?,?,?,?,?,?,?,?,{NOW},?,?)"),params![n,p,title,kind,summary,body,provenance,visibility,occurred,rule_area])?;
        if let Some(collection)=knowledge_collections::optional_collection(a,"collectionId")?{
            knowledge_collections::place_new_note(tx,p,n,collection)?;
        }
        "created"
    }else{
        let expected = rev(a)?;
        let changed = tx.execute(&format!("UPDATE notes SET title=?1,kind=?2,summary=?3,body=?4,
            provenance=?5,visibility=?6,occurred_on=?7,rule_area=?8,revision=revision+1,updated_at={NOW}
            WHERE project_id=?9 AND id=?10 AND revision=?11 AND archived=0
            AND (title,kind,summary,body,provenance,visibility,occurred_on,rule_area)
                IS NOT (?1,?2,?3,?4,?5,?6,?7,?8)"),
            params![title,kind,summary,body,provenance,visibility,occurred,rule_area,p,n,expected])?;
        if changed == 0 {
            let current = get_note(tx,p,n)?;
            ensure!(current["archived"] == false && rev(&current)? == expected,
                "Record changed or is archived; reload before saving");
            return Ok(current);
        }
        "updated"
    };
    snapshot(tx,p,n,action)
}
fn archive_note(c:&mut Connection,a:&Value,archive:bool)->Result<Value>{
    let tx=c.transaction()?;
    let value=archive_note_in(&tx,a,archive)?;
    tx.commit()?;
    Ok(value)
}
pub(crate) fn archive_note_in(tx:&Transaction<'_>,a:&Value,archive:bool)->Result<Value>{
    let p=id(a,"projectId")?;let n=id(a,"id")?;
    ensure!(tx.execute(&format!("UPDATE notes SET archived=?,revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=? AND revision=? AND archived<>?"),params![archive,p,n,rev(a)?,archive])?==1,"Record changed or is already in that state; reload");
    let v=snapshot(tx,p,n,if archive{"archived"}else{"restored"})?;Ok(v)
}
fn install_text_search(c: &Connection) -> Result<()> {
    use rusqlite::functions::FunctionFlags;
    c.create_scalar_function(
        "search_text_contains",
        2,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC | FunctionFlags::SQLITE_DIRECTONLY,
        |ctx| {
            let text = ctx.get_raw(0).as_str_or_null()?;
            let query = ctx.get_raw(1).as_str()?;
            Ok(text.is_some_and(|text| fold_search_text(text).contains(query)))
        },
    )?;
    Ok(())
}

fn fold_search_text(value: &str) -> String {
    if value.is_ascii() {
        return value.to_ascii_lowercase();
    }
    // Fold decomposed Latin accents while preserving combining marks in other scripts.
    let mut folded = String::with_capacity(value.len());
    let mut latin = false;
    let mut remaining = value;
    for bytes in value.as_bytes().chunk_by(|a, b| a.is_ascii() == b.is_ascii()) {
        // Transitions between ASCII and non-ASCII bytes are UTF-8 boundaries.
        let (run, rest) = remaining.split_at(bytes.len());
        remaining = rest;
        if bytes[0].is_ascii() {
            let start = folded.len();
            folded.push_str(run);
            folded[start..].make_ascii_lowercase();
            latin = bytes.last().is_some_and(|byte| byte.is_ascii_alphabetic());
            continue;
        }
        let mut push = |ch: char| {
            if let Some(chars) = fold_decomposed_character(ch, &mut latin) {
                folded.extend(chars);
            }
        };
        // A two-byte non-ASCII run is one scalar. Latin-1 decomposes to a base
        // and at most one mark, so no additional canonical ordering is needed.
        if let Some(ch) = run.chars().next().filter(|ch| run.len() == 2 && ('À'..='ÿ').contains(ch)) {
            decompose_canonical(ch, push);
        } else {
            run.nfd().for_each(&mut push);
        }
    }
    folded
}
fn fold_decomposed_character(ch: char, latin: &mut bool) -> Option<std::char::ToLowercase> {
    if canonical_combining_class(ch) == 0 {
        *latin = ch.is_ascii_alphabetic();
    } else if *latin {
        return None;
    }
    Some(ch.to_lowercase())
}

fn folded_match_offset(value: &str, folded_query: &str) -> Option<usize> {
    if folded_query.is_empty() {
        return None;
    }
    let mut matched = fold_search_text(value).find(folded_query)?;
    if value.is_ascii() {
        return Some(matched);
    }

    // Count the folded bytes emitted by each original character. Canonical
    // ordering may move marks within a cluster, so anchor a leading mark at
    // the start of that original cluster.
    let starts_with_mark = folded_query.chars().next().is_some_and(|ch| canonical_combining_class(ch) != 0);
    let mut latin = false;
    let mut cluster = 0;
    for (offset, ch) in value.char_indices() {
        if starts_with_mark && canonical_combining_class(ch) == 0 {
            cluster = offset;
        }
        let bytes = if ch.is_ascii() {
            latin = ch.is_ascii_alphabetic();
            1
        } else {
            let mut decomposed_bytes = 0;
            decompose_canonical(ch, |part| {
                if let Some(chars) = fold_decomposed_character(part, &mut latin) {
                    decomposed_bytes += chars.map(char::len_utf8).sum::<usize>();
                }
            });
            decomposed_bytes
        };
        if matched < bytes {
            return Some(if starts_with_mark { cluster } else { offset });
        }
        matched -= bytes;
    }
    None
}

fn list_notes(c:&Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;get_project(c,p)?;let (limit,offset)=page(a);
    let archived=a.get("archived").and_then(Value::as_bool).unwrap_or(false);let q=a.get("query").and_then(Value::as_str).unwrap_or("").trim();
    ensure!(q.len()<=1024,"Search is too long");
    let scoped=a.get("collectionId").is_some();
    let collection=knowledge_collections::optional_collection(a,"collectionId")?;
    if let Some(collection)=collection{knowledge_collections::validate_collection(c,p,collection)?;}
    let scope="AND (NOT ?3 OR (SELECT collection_id FROM note_collection_positions WHERE note_id=n.id) IS ?4)";
    let terms:Vec<String>=q.split(|ch:char|!ch.is_alphanumeric()).filter(|v|!v.is_empty()).take(16).map(|v|format!("\"{}\"*",v)).collect();
    // The desktop tree needs a compact, revision-pinned placement for every result.
    let index=a.get("recordIndex").and_then(Value::as_bool).unwrap_or(false);
    let columns=if index {
        "n.id,n.title,n.kind,(SELECT collection_id FROM note_collection_positions WHERE note_id=n.id),COALESCE((SELECT revision FROM note_collection_positions WHERE note_id=n.id),0)".to_owned()
    } else {
        SUMMARY.split(',').map(|x|format!("n.{x}")).collect::<Vec<_>>().join(",")
    };
    let read=|row:&Row<'_>| -> rusqlite::Result<Value> {
        if !index { return summary_row(row); }
        Ok(json!({
            "id":row.get::<_,String>(0)?, "title":row.get::<_,String>(1)?, "kind":row.get::<_,String>(2)?,
            "collectionId":row.get::<_,Option<String>>(3)?, "positionRevision":row.get::<_,i64>(4)?.to_string()
        }))
    };
    let items=if !q.is_empty()&&!archived&&!terms.is_empty(){
        let mut st=c.prepare(&format!("SELECT {columns} FROM notes_fts JOIN notes n ON n.rowid=notes_fts.rowid WHERE notes_fts MATCH ?1 AND n.project_id=?2 AND n.archived=0 {scope} ORDER BY bm25(notes_fts),n.updated_at DESC,n.id LIMIT ?5 OFFSET ?6"))?;
        let rows=st.query_map(params![terms.join(" AND "),p,scoped,collection,limit+1,offset],read)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    } else if archived && !q.is_empty() {
        let query = fold_search_text(q);
        let mut st = c.prepare(&format!("SELECT {columns}, title||' '||summary||' '||body AS search_text FROM notes n
            WHERE project_id=?1 AND archived=?2 {scope} ORDER BY updated_at DESC,id"))?;
        let mut rows = st.query(params![p, archived, scoped, collection])?;
        let mut matches = Vec::new();
        let mut skipped = 0;
        while let Some(row) = rows.next()? {
            if !fold_search_text(row.get_ref("search_text")?.as_str()?).contains(&query) {
                continue;
            }
            if skipped < offset {
                skipped += 1;
                continue;
            }
            matches.push(read(row)?);
            if matches.len() > limit as usize {
                break;
            }
        }
        matches
    }else{
        let mut st=c.prepare(&format!("SELECT {columns} FROM notes n WHERE project_id=?1 AND archived=?2 {scope} AND (?5='' OR instr(lower(title||' '||summary||' '||body),lower(?5))>0) ORDER BY updated_at DESC,id LIMIT ?6 OFFSET ?7"))?;
        let rows=st.query_map(params![p,archived,scoped,collection,q,limit+1,offset],read)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    };Ok(paged(items,limit,offset))
}
fn export_project(c:&Connection,p:&str,path:&Path,include_assets:bool)->Result<Value>{
    let mut project=get_project(c,p)?;project.as_object_mut().unwrap().remove("root");
    file_output::publish(path,"export","Choose a new filename; existing files are never overwritten",|staged|{
        let mut out=BufWriter::new(fs::File::create(staged)?);write!(out,"{{\"format\":\"architect-project\",\"version\":10,\"project\":")?;serde_json::to_writer(&mut out,&project)?;
        write!(out,",\"notes\":[")?;let mut st=c.prepare(&format!("SELECT {NOTE} FROM notes WHERE project_id=? ORDER BY id"))?;
        let mut rows=st.query([p])?;let mut first=true;
        while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;serde_json::to_writer(&mut out,&note_row(r)?)?;}
        write!(out,"],\"history\":[")?;let mut st=c.prepare("SELECT snapshot FROM note_history WHERE project_id=? ORDER BY note_id,revision")?;
        let mut rows=st.query([p])?;let mut first=true;
        while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;let value:Value=serde_json::from_str(&r.get::<_,String>(0)?)?;serde_json::to_writer(&mut out,&value)?;}
        write!(out,"]")?;content_blocks::export(c,p,&mut out)?;collaboration::export(c,p,&mut out)?;execution::export(c,p,&mut out)?;registers::export(c,p,&mut out)?;architecture::export(c,p,&mut out)?;architecture::source::export_json(c,p,&mut out)?;ui_assets::export(c,p,&mut out,include_assets)?;documents::export(c,p,&mut out)?;chronology::export(c,p,&mut out)?;knowledge_collections::export(c,p,&mut out)?;intelligence::export(c,p,&mut out)?;github_cache::export_work_links(c,p,&mut out)?;writeln!(out,"}}")?;out.flush()?;Ok(json!({"exported":true}))
    })
}
fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    match m {
      "project.query"|"project.edit"=>intelligence::dispatch(c,m,a),
      "knowledge.zip.export"|"knowledge.zip.preview"|"knowledge.zip.apply"=>record_zip::run(c,m,a),
      "data.backup"=>backup::create(c,Path::new(field(a,"path",16384,true)?)),
      "data.inspect"=>{
        let path=Path::new(field(a,"path",16384,true)?);
        if a["purpose"]=="openWorkspace" { backup::inspect_workspace(path) } else { backup::inspect(path) }
      },
      "data.workspace.available"=>{
        let path=Path::new(field(a,"path",16384,true)?);
        ensure!(path.is_file(),"The selected workspace database is unavailable");
        let _lock=lock_workspace(path)?;
        Ok(json!({"available":true}))
      },
      "data.restore"=>backup::restore(Path::new(field(a,"source",16384,true)?),Path::new(field(a,"destination",16384,true)?)),
      "ping"=>Ok(json!({"protocol":1,"version":env!("CARGO_PKG_VERSION")})),
      m if m.starts_with("github.")=>github_cache::dispatch(c,m,a),
      "coordinator.worker"=>coordinator_api::worker(c,a),
      m if m.starts_with("coordinator.")=>coordinator_api::direction(c,m,a),
      "context.unified"=>discovery::search(c,a),
      "context.task"=>discovery::task(c,a),
      m if m.starts_with("context.") => context::dispatch(c,m,a),
      m if m.starts_with("work.") || m.starts_with("chat.") => collaboration::dispatch(c,m,a),
      m if m.starts_with("execution.") => execution::dispatch(c,m,a),
      m if m.starts_with("register.") => registers::dispatch(c,m,a),
      m if m.starts_with("repository.") => repository::dispatch(c,m,a),
      m if m.starts_with("shared.") => shared::dispatch(c,m,a),
      "prototype.source.clean"=>architecture::source::clean(c,a),
      "prototype.source.cleaned"=>architecture::source::cleaned(c,a),
      m if m.starts_with("architecture.") => architecture::dispatch(c,m,a),
      m if m.starts_with("document.") => documents::dispatch(c,m,a),
      "project.list"=>{let (l,o)=page(a);let mut st=c.prepare(&format!("SELECT {PROJECT} FROM projects ORDER BY updated_at DESC,id LIMIT ? OFFSET ?"))?;
        let v=st.query_map(params![l+1,o],project_row)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(paged(v,l,o))},
      "project.create"=>{let name=field(a,"name",512,true)?.trim();let r=root(a)?;let p=Uuid::new_v4().to_string();let tx=c.transaction()?;
        tx.execute(&format!("INSERT INTO projects(id,name,root,updated_at) VALUES(?,?,?,{NOW})"),params![p,name,r])?;log(&tx,&p,&p,"project.created","1")?;
        let v=get_project(&tx,&p)?;tx.commit()?;Ok(v)},
      "project.update"=>{let p=id(a,"projectId")?;let name=field(a,"name",512,true)?.trim();let r=root(a)?;let tx=c.transaction()?;let before=get_project(&tx,p)?;let changed=before["root"].as_str()!=r;
        ensure!(tx.execute("UPDATE projects SET name=?,root=?,root_revision=root_revision+? WHERE id=?",params![name,r,if changed{1}else{0},p])?==1,"Project not found");log(&tx,p,p,"project.updated","")?;let v=get_project(&tx,p)?;tx.commit()?;if changed{repository::invalidate(p);}Ok(v)},
      m if m.starts_with("chronology.") || m.starts_with("decision.")=>chronology::dispatch(c,m,a),
      "knowledge.collections.list"|"knowledge.collection.save"|"knowledge.position.get"|"knowledge.position.set"=>knowledge_collections::dispatch(c,m,a),
      "note.list"=>list_notes(c,a),
      "note.blocks.read"=>content_blocks::note_read(c,a,false),
      "note.get"=>get_note(c,id(a,"projectId")?,id(a,"id")?),
      "note.save"=>save_note(c,a),
      "note.archive"=>archive_note(c,a,true),
      "note.restore"=>archive_note(c,a,false),
      "note.history"=>{let p=id(a,"projectId")?;let n=id(a,"id")?;get_note(c,p,n)?;let (l,o)=page(a);
        let mut st=c.prepare("SELECT revision,json_extract(snapshot,'$.updatedAt'),json_extract(snapshot,'$.archived') FROM note_history WHERE project_id=? AND note_id=? ORDER BY revision DESC LIMIT ? OFFSET ?")?;
        let v=st.query_map(params![p,n,l+1,o],|r|Ok(json!({"revision":r.get::<_,i64>(0)?.to_string(),"updatedAt":r.get::<_,String>(1)?,"archived":r.get::<_,i64>(2)?!=0})))?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(paged(v,l,o))},
      "note.revision"=>{let p=id(a,"projectId")?;let n=id(a,"id")?;let r=rev(a)?;
        let data:String=c.query_row("SELECT snapshot FROM note_history WHERE project_id=? AND note_id=? AND revision=?",params![p,n,r],|r|r.get(0)).optional()?.ok_or_else(||anyhow!("Revision not found"))?;Ok(serde_json::from_str(&data)?)},
      "baseline.export"=>intelligence::versions::export(c,a),
      "review.export"|"review.preview"|"review.apply"=>review_zip::run(c,m,a),
      "project.package.export"=>project_package::export(c,id(a,"projectId")?,Path::new(field(a,"path",16384,true)?),a["includeAssets"].as_bool().unwrap_or(false)),
      "project.package.import"=>project_package::import(c,Path::new(field(a,"path",16384,true)?)),
      "project.export"=>export_project(c,id(a,"projectId")?,Path::new(field(a,"path",16384,true)?),a["includeAssets"].as_bool().unwrap_or(false)),
      _=>bail!("Unknown operation"),
    }
}
fn open_existing(path: &Path) -> Result<Connection> {
    // The Settings inspection ran before restart. Recheck the opened file
    // under the workspace lock before init can enable WAL or run migrations.
    let c = open_sqlite(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    backup::validate_schema(&c)?;
    init(c)
}

fn lock_workspace(path: &Path) -> Result<fs::File> {
    // Independently configured Electron profiles still share the database lock.
    let mut lock_path = path.as_os_str().to_os_string();
    lock_path.push(".lock");
    let file = OpenOptions::new().read(true).write(true).create(true).truncate(false)
        .open(lock_path).context("Open workspace lock")?;
    file.try_lock().context("Workspace already open in another Architect process")?;
    Ok(file)
}
fn main()->Result<()>{
    use std::ffi::OsStr;
    let mut args = std::env::args_os().skip(1);
    ensure!(args.next().as_deref()==Some(OsStr::new("--db")),"Usage: architect-core --db PATH");
    let db = args.next().ok_or_else(|| anyhow!("Missing database path"))?;
    let path = Path::new(&db);
    let mut existing = false;
    let mut cache_dir = None;
    while let Some(flag) = args.next() {
        if flag == OsStr::new("--cache") && cache_dir.is_none() {
            cache_dir = Some(args.next().ok_or_else(|| anyhow!("Missing cache path"))?);
        } else if flag == OsStr::new("--existing") && !existing {
            existing = true;
        } else {
            bail!("Unexpected argument");
        }
    }
    let _workspace_lock = lock_workspace(path)?;
    let mut c = if existing {
        open_existing(path)?
    } else {
        open(path)?
    };
    if let Some(dir) = cache_dir {
        let _ = repository::configure_cache(Path::new(&dir), path);
    }
    let mut input=BufReader::new(io::stdin().lock());let mut output=BufWriter::new(io::stdout().lock());
    loop{
        let mut line=Vec::new();let size=input.read_until(b'\n',&mut line)?;if size==0{break;}
        let v=match serde_json::from_slice::<Value>(&line){Ok(v)=>v,Err(_)=>{writeln!(output,"{{\"id\":null,\"ok\":false,\"error\":\"Invalid JSON\"}}")?;output.flush()?;continue;}};
        let call_id=v.get("id").cloned().unwrap_or(Value::Null);
        let response=match s(&v,"method").and_then(|m|{let a=v.get("params").unwrap_or(&Value::Null);ensure!(size as u64<=MAX_REQUEST||m=="architecture.save"&&a["kind"]=="UI pattern"&&a["model"]["ui"]["subtype"]=="Prototype","Request too large");dispatch(&mut c,m,a)}){
            Ok(v)=>json!({"id":call_id,"ok":true,"result":v}),Err(e)=>{
                let mut reply=json!({"id":call_id,"ok":false,"error":e.to_string()});
                if e.is::<discovery::DomainAccessDenied>(){reply["errorCode"]=json!("ACCESS_DENIED");}
                reply
            }};
        serde_json::to_writer(&mut output,&response)?;writeln!(output)?;output.flush()?;
    }Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn opening_existing_workspaces_rechecks_the_file_before_initialization() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("architect.sqlite");
        assert!(open_existing(&path).is_err());
        assert!(!path.exists());

        // A synchronized file can change after the Settings confirmation.
        fs::write(&path, [])?;
        assert!(open_existing(&path).is_err());
        assert_eq!(fs::metadata(&path)?.len(), 0);

        let other = open_sqlite(&path, rusqlite::OpenFlags::default())?;
        other.execute_batch("CREATE TABLE deliveries(id INTEGER PRIMARY KEY); PRAGMA user_version=1;")?;
        drop(other);
        let before = fs::read(&path)?;
        assert!(open_existing(&path).is_err());
        assert_eq!(fs::read(&path)?, before);

        let old = temp.path().join("legacy.sqlite");
        let c = init_to_version(open_sqlite(&old, rusqlite::OpenFlags::default())?, 1)?;
        let id = Uuid::new_v4().to_string();
        c.execute(&format!("INSERT INTO projects(id,name,updated_at) VALUES(?,?,{NOW})"), params![id,"Schedules"])?;
        drop(c);
        let migrated = open_existing(&old)?;
        assert_eq!(get_project(&migrated, &id)?["name"], "Schedules");
        drop(migrated);
        assert_eq!(get_project(&open_existing(&old)?, &id)?["name"], "Schedules");
        Ok(())
    }
    fn project(c:&mut Connection,name:&str)->String{dispatch(c,"project.create",&json!({"name":name})).unwrap()["id"].as_str().unwrap().to_string()}
    fn input(p:&str,n:&str)->Value{json!({"projectId":p,"id":n,"title":"Map renderer","kind":"Note","summary":"Architecture","body":"A searchable river 🌊","provenance":"Declared","visibility":"Local","revision":null})}
    #[test]
    fn archive_search_folds_latin_accents_and_preserves_scoped_pagination() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Archive");
        let q = project(&mut c, "Other workspace");
        let first = Uuid::new_v4().to_string();
        let second = Uuid::new_v4().to_string();
        let active = Uuid::new_v4().to_string();
        let other = Uuid::new_v4().to_string();
        for (project, note, title, archived) in [
            (&p, &first, "Échantillon one", true),
            (&p, &second, "E\u{301}CHANTILLON two", true),
            (&p, &active, "Échantillon active", false),
            (&q, &other, "Échantillon outside", true),
        ] {
            let mut record = input(project, note);
            record["title"] = json!(title);
            dispatch(&mut c, "note.save", &record).unwrap();
            if archived {
                dispatch(&mut c, "note.archive", &json!({"projectId":project,"id":note,"revision":"1"})).unwrap();
            }
        }
        for query in ["échantillon", "ECHANTILLON", "E\u{301}CHANTILLON"] {
            let mut args = json!({"projectId":p,"archived":true,"query":query,"limit":1});
            let page = list_notes(&c, &args).unwrap();
            assert_eq!(page["nextOffset"], 1);
            args["offset"] = page["nextOffset"].clone();
            let next = list_notes(&c, &args).unwrap();
            assert!(next["nextOffset"].is_null());
            let mut ids = vec![id(&page["items"][0], "id").unwrap(), id(&next["items"][0], "id").unwrap()];
            ids.sort_unstable();
            let mut expected = vec![first.as_str(), second.as_str()];
            expected.sort_unstable();
            assert_eq!(ids, expected);
        }
        assert_eq!(fold_search_text("कि"), "कि");
    }
    #[test]fn persistence_search_scope_history(){
        let dir=std::env::temp_dir().join(format!("architect-test-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();let db=dir.join("test.sqlite");let mut c=open(&db).unwrap();
        let p=project(&mut c,"One");let q=project(&mut c,"Two");let n=Uuid::new_v4().to_string();let mut a=input(&p,&n);
        assert_eq!(dispatch(&mut c,"note.save",&a).unwrap()["revision"],"1");
        assert!(dispatch(&mut c,"note.save",&a).is_err());assert!(dispatch(&mut c,"note.get",&json!({"projectId":q,"id":n})).is_err());
        let search=dispatch(&mut c,"note.list",&json!({"projectId":p,"query":"river"})).unwrap();assert_eq!(search["items"].as_array().unwrap().len(),1);assert!(search["items"][0].get("body").is_none());
        assert_eq!(dispatch(&mut c,"note.list",&json!({"projectId":q,"query":"river"})).unwrap()["items"],json!([]));
        a["revision"]=json!("1");a["body"]=json!("Updated forest");assert_eq!(dispatch(&mut c,"note.save",&a).unwrap()["revision"],"2");assert!(dispatch(&mut c,"note.save",&a).is_err());
        a["revision"]=json!("2");
        a["title"]=json!(" Map renderer ");
        let current=get_note(&c,&p,&n).unwrap();
        assert_eq!(dispatch(&mut c,"note.save",&a).unwrap(),current);
        drop(c);let mut c=open(&db).unwrap();assert_eq!(dispatch(&mut c,"note.get",&json!({"projectId":p,"id":n})).unwrap()["body"],"Updated forest");
        assert_eq!(dispatch(&mut c,"note.revision",&json!({"projectId":p,"id":n,"revision":"1"})).unwrap()["body"],"A searchable river 🌊");
        assert_eq!(dispatch(&mut c,"note.list",&json!({"projectId":p,"query":"river"})).unwrap()["items"],json!([]));
        assert_eq!(dispatch(&mut c,"note.archive",&json!({"projectId":p,"id":n,"revision":"2"})).unwrap()["archived"],true);
        assert_eq!(dispatch(&mut c,"note.list",&json!({"projectId":p,"query":"forest"})).unwrap()["items"],json!([]));
        assert_eq!(dispatch(&mut c,"note.restore",&json!({"projectId":p,"id":n,"revision":"3"})).unwrap()["revision"],"4");
        assert_eq!(dispatch(&mut c,"note.history",&json!({"projectId":p,"id":n})).unwrap()["items"].as_array().unwrap().len(),4);
        let output=dir.join("export.json");export_project(&c,&p,&output,false).unwrap();
        let exp:Value=serde_json::from_str(&fs::read_to_string(&output).unwrap()).unwrap();assert_eq!(exp["notes"].as_array().unwrap().len(),1);assert_eq!(exp["history"].as_array().unwrap().len(),4);assert!(exp["project"].get("root").is_none());assert!(export_project(&c,&p,&output,false).is_err());
        drop(c);fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn literal_queries_and_paging(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"Demo");
        for _ in 0..3{let n=Uuid::new_v4().to_string();dispatch(&mut c,"note.save",&input(&p,&n)).unwrap();}
        let page=dispatch(&mut c,"note.list",&json!({"projectId":p,"query":"Map \"renderer\"","limit":2})).unwrap();assert_eq!(page["items"].as_array().unwrap().len(),2);assert_eq!(page["nextOffset"],2);
        let next=dispatch(&mut c,"note.list",&json!({"projectId":p,"query":"Map \"renderer\"","limit":2,"offset":2})).unwrap();assert_eq!(next["items"].as_array().unwrap().len(),1);
    }
}
