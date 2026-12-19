//! Single-project transport: authored rows only, stable identities, no attached root or grants.
use super::*;
use rusqlite::{params_from_iter,types::Value as SqlValue};
use std::path::PathBuf;

const MAGIC:i64=0x4152504b;
const TABLES:&[(&str,&str)]=&[
 ("knowledge_collections","project_id=?1"),("notes","project_id=?1"),("note_collection_positions","project_id=?1"),("note_history","project_id=?1"),("github_event_sources","project_id=?1"),("changes","project_id=?1"),("ai_changes","project_id=?1"),
 ("work_items","project_id=?1"),("chat_slots","project_id=?1"),("chat_conversations","project_id=?1"),
 ("execution_records","project_id=?1"),
 // Chat history uses insertion order, including events with identical timestamps.
 // Keep that order when both staging the package and importing it into a workspace.
 ("chat_events","project_id=?1 ORDER BY rowid"),
 ("registers","project_id=?1"),("register_views","register_id IN (SELECT id FROM registers WHERE project_id=?1)"),("register_columns","register_id IN (SELECT id FROM registers WHERE project_id=?1)"),
 ("register_rows","register_id IN (SELECT id FROM registers WHERE project_id=?1)"),("register_cells","register_id IN (SELECT id FROM registers WHERE project_id=?1)"),
 ("architecture_entities","project_id=?1"),("architecture_edges","project_id=?1"),("architecture_history","project_id=?1"),
 ("source_blobs","project_id=?1"),("source_roots","project_id=?1"),("source_files","project_id=?1"),
 ("architecture_map_layout","project_id=?1"),("architecture_map_nodes","project_id=?1"),
 ("documents","project_id=?1"),("document_sections","document_id IN (SELECT id FROM documents WHERE project_id=?1)"),
 ("document_history","project_id=?1"),("content_block_versions","project_id=?1"),("decision_links","project_id=?1"),("work_github_links","project_id=?1"),("ui_assets","project_id=?1"),
 ("lab_indexes","project_id=?1"),("knowledge_sharing","project_id=?1"),("semantic_links","project_id=?1"),("project_tags","project_id=?1"),("classifications","project_id=?1"),("project_edits","project_id=?1")
];
const EXCLUDED:&[&str]=&["collaboration_requests","github_links","github_pages","github_records"];
struct Scratch(PathBuf);
impl Scratch{
 fn create()->Result<Self>{let p=std::env::temp_dir().join(format!("architect-project-{}",Uuid::new_v4()));fs::create_dir(&p)?;Ok(Self(p))}
}
impl Drop for Scratch{fn drop(&mut self){let _=fs::remove_dir_all(&self.0);}}
fn copy_rows(source:&Connection,destination:&Connection,table:&str,selection:&str,p:&str)->Result<usize>{
 let mut st=source.prepare(&format!("SELECT * FROM {table} WHERE {selection}"))?;
 let n=st.column_count();
 let marks=vec!["?";n].join(",");
 let columns=st.column_names().into_iter()
  .map(|column|format!("\"{}\"",column.replace('"',"\"\""))).collect::<Vec<_>>().join(",");
 let mut insert=destination.prepare(&format!("INSERT INTO {table}({columns}) VALUES({marks})"))?;
 let mut rows=st.query([p])?;let mut count=0usize;
 while let Some(row)=rows.next()?{
  let values=(0..n).map(|i|row.get::<_,SqlValue>(i)).collect::<rusqlite::Result<Vec<_>>>()?;
  insert.execute(params_from_iter(values))?;count+=1;
 }
 Ok(count)
}
fn copy_project(source:&Connection,destination:&mut Connection,p:&str,include_assets:bool)->Result<Value>{
 let tx=destination.transaction()?;
 let receipt=copy_into(source,&tx,p,include_assets)?;
 tx.commit()?;
 Ok(receipt)
}
pub(super) fn copy_into(source:&Connection,tx:&Transaction<'_>,p:&str,include_assets:bool)->Result<Value>{
 tx.execute_batch("PRAGMA defer_foreign_keys=ON;")?;
 ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)",[p],|r|r.get::<_,bool>(0))?,"Project already exists; no records were overwritten");
 // Fixed columns, not a transfer of local filesystem attachment.
 let row=source.query_row("SELECT id,name,updated_at,seq,ai_seq,root_revision FROM projects WHERE id=?",[p],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,i64>(3)?,r.get::<_,i64>(4)?,r.get::<_,i64>(5)?)))?;
 tx.execute("INSERT INTO projects(id,name,root,updated_at,seq,ai_seq,root_revision) VALUES(?,?,NULL,?,?,?,?)",params![row.0,row.1,row.2,row.3,row.4,row.5])?;
 let source_version:i64=source.query_row("PRAGMA user_version",[],|row|row.get(0))?;
 let mut counts=serde_json::Map::new();
 for (table,selection) in TABLES{
  if source_version<29 && *table=="lab_indexes"{continue;}
  if source_version<27 && intelligence::TABLES.contains(table) {continue;}
  if source_version<26 && *table=="execution_records" {continue;}
  if source_version<21&&table.starts_with("source_"){continue;}
  if source_version<22&&*table=="content_block_versions"{continue;}
  if *table=="ui_assets"&&!include_assets{continue;}
  if *table=="register_views"&&source_version<16{continue;}
  if *table=="github_event_sources"&&source_version<17{continue;}
  if source_version<20&&["knowledge_collections","note_collection_positions"].contains(table){continue;}
  counts.insert((*table).into(),json!(copy_rows(source,&tx,table,selection,p)?));
 }
 validate_scope(&tx,p)?;
 architecture::source::rebuild_anchors(&tx,p)?;
 content_blocks::index::rebuild(&tx,p)?;
 {let mut st=tx.prepare("PRAGMA foreign_key_check")?;let mut rows=st.query([])?;ensure!(rows.next()?.is_none(),"Project contains broken references");}
 let project=get_project(&tx,p)?;
 Ok(json!({"project":project,"counts":counts}))
}
pub(super) fn validate_scope(c:&Connection,p:&str)->Result<()>{
 // Foreign keys alone do not fence polymorphic or legacy non-composite links.
 let queries=[
 "SELECT 1 FROM note_history h WHERE h.project_id=?1 AND NOT EXISTS(SELECT 1 FROM notes n WHERE n.id=h.note_id AND n.project_id=?1)",
 "SELECT 1 FROM decision_links l WHERE l.project_id=?1 AND (NOT EXISTS(SELECT 1 FROM notes n WHERE n.id=l.predecessor_id AND n.project_id=?1) OR NOT EXISTS(SELECT 1 FROM notes n WHERE n.id=l.successor_id AND n.project_id=?1))",
 "SELECT 1 FROM chat_conversations c WHERE c.project_id=?1 AND (NOT EXISTS(SELECT 1 FROM chat_slots s WHERE s.id=c.slot_id AND s.project_id=?1) OR (c.predecessor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM chat_conversations x WHERE x.id=c.predecessor_id AND x.project_id=?1)))",
 "SELECT 1 FROM chat_slots s WHERE s.project_id=?1 AND NOT EXISTS(SELECT 1 FROM chat_conversations c WHERE c.id=s.conversation_id AND c.project_id=?1 AND c.slot_id=s.id)",
 "SELECT 1 FROM chat_events e WHERE e.project_id=?1 AND NOT EXISTS(SELECT 1 FROM chat_conversations c WHERE c.id=e.conversation_id AND c.slot_id=e.slot_id AND c.project_id=?1)",
 "SELECT 1 FROM architecture_edges e WHERE e.project_id=?1 AND ((e.target_kind='entity' AND NOT EXISTS(SELECT 1 FROM architecture_entities a WHERE a.id=e.target_id AND a.project_id=?1)) OR (e.target_kind='note' AND NOT EXISTS(SELECT 1 FROM notes n WHERE n.id=e.target_id AND n.project_id=?1)) OR (e.target_kind='work' AND NOT EXISTS(SELECT 1 FROM work_items w WHERE w.id=e.target_id AND w.project_id=?1)) OR (e.target_kind='document' AND NOT EXISTS(SELECT 1 FROM documents d WHERE d.id=e.target_id AND d.project_id=?1)) OR (e.target_kind='section' AND NOT EXISTS(SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE s.id=e.target_id AND d.project_id=?1)))",
 "SELECT 1 FROM architecture_map_nodes m WHERE m.project_id=?1 AND NOT EXISTS(SELECT 1 FROM architecture_entities a WHERE a.id=m.entity_id AND a.project_id=?1)",
 "SELECT 1 FROM document_history h WHERE h.project_id=?1 AND NOT EXISTS(SELECT 1 FROM documents d WHERE d.id=h.document_id AND d.project_id=?1)",
 "SELECT 1 FROM work_github_links l WHERE l.project_id=?1 AND NOT EXISTS(SELECT 1 FROM work_items w WHERE w.id=l.work_id AND w.project_id=?1)"
 ];
 for q in queries{ensure!(!c.query_row(&format!("SELECT EXISTS({q})"),[p],|r|r.get::<_,bool>(0))?,"Project contains a reference outside its scope");}
 let version:i64=c.query_row("PRAGMA user_version",[],|row|row.get(0))?;
 if version>=17{
  ensure!(!c.query_row("SELECT EXISTS(SELECT 1 FROM github_event_sources s WHERE s.project_id=?1 AND NOT EXISTS(SELECT 1 FROM notes n WHERE n.id=s.note_id AND n.project_id=?1 AND n.kind='Event'))",[p],|row|row.get::<_,bool>(0))?,"Project contains a source outside its event scope");
 }
 if version>=16{
  let mut statement=c.prepare("SELECT id FROM registers WHERE project_id=?")?;
  let rows=statement.query_map([p],|row|row.get::<_,String>(0))?;
  for register in rows{let register=register?;registers::validate_views(c,&register)?;if version>=18{registers::validate_defaults(c,&register)?;}}
  if version>=18{registers::references::validate_package(c,p)?;}
  if version>=19{registers::validate_source_links(c,p)?;}
 }
 if version>=20{knowledge_collections::validate_tree(c,p)?;}
 if version>=21{architecture::source::validate_package(c,p)?;}
 if version>=22{content_blocks::validate_package(c,p)?;}
 if version>=26{execution::validate(c,p)?;}
 if version>=27{intelligence::validate(c,p)?;}
 if version>=29{intelligence::lab::validate(c,p)?;}
 Ok(())
}
pub(super) fn export(c:&Connection,p:&str,path:&Path,include_assets:bool)->Result<Value>{
 let scratch=Scratch::create()?;
 let mut package=open(&scratch.0.join("package.sqlite")).context("Could not stage portable project")?;
 let mut receipt=copy_project(c,&mut package,p,include_assets)?;
 package.pragma_update(None,"application_id",MAGIC)?;
 let saved=backup::create(&package,path)?;
 receipt["exported"]=json!(true);receipt["bytes"]=saved["bytes"].clone();receipt["includedAssets"]=json!(include_assets);
 Ok(receipt)
}
pub(super) fn import(c:&mut Connection,path:&Path)->Result<Value>{
 let (source,info)=backup::open_for_copy(path)?;
 ensure!(info["schemaVersion"].as_i64().is_some_and(|version|(15..=SCHEMA_VERSION).contains(&version)),"Unsupported portable project schema version");
 ensure!(source.query_row("PRAGMA application_id",[],|r|r.get::<_,i64>(0))?==MAGIC,"Choose an Architect portable project package, not a workspace backup");
 ensure!(info["projects"]==1,"A portable package must contain exactly one project");
 let p=source.query_row("SELECT id FROM projects WHERE root IS NULL",[],|r|r.get::<_,String>(0))?;
 Uuid::parse_str(&p).context("Invalid project identity")?;
 for table in EXCLUDED{ensure!(source.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0))?==0,"Package contains nonportable data");}
 validate_scope(&source,&p)?;
 let mut receipt=copy_project(&source,c,&p,true)?;
 receipt["imported"]=json!(true);Ok(receipt)
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn roundtrip_preserves_history_and_scope_and_refuses_collision(){
  let d=Scratch::create().unwrap();let file=d.0.join("transfer.sqlite");
  let mut source=init(Connection::open_in_memory().unwrap()).unwrap();
  let p=dispatch(&mut source,"project.create",&json!({"name":"Portable","root":"/private/root"})).unwrap()["id"].as_str().unwrap().to_owned();
  let q=dispatch(&mut source,"project.create",&json!({"name":"Other private project"})).unwrap()["id"].as_str().unwrap().to_owned();
  let id=Uuid::new_v4().to_string();let other=Uuid::new_v4().to_string();
  let mut record=json!({"projectId":p,"id":id,"title":"First","kind":"Decision","summary":"","body":"Unicode 🌊","provenance":"Declared","visibility":"Local","revision":null});
  let saved=dispatch(&mut source,"note.save",&record).unwrap();record["revision"]=saved["revision"].clone();record["title"]=json!("Second");dispatch(&mut source,"note.save",&record).unwrap();
  dispatch(&mut source,"note.save",&json!({"projectId":q,"id":other,"title":"Do not transfer","kind":"Note","summary":"","body":"Other project secret","provenance":"Declared","visibility":"Local","revision":null})).unwrap();
  export(&source,&p,&file,false).unwrap();assert!(export(&source,&p,&file,false).is_err());
  let mut target=init(Connection::open_in_memory().unwrap()).unwrap();
  dispatch(&mut target,"project.create",&json!({"name":"Already here"})).unwrap();
  let r=import(&mut target,&file).unwrap();assert_eq!(r["project"]["id"],p);assert!(r["project"]["root"].is_null());
  let source_cursor=dispatch(&mut source,"context.overview",&json!({"projectId":p})).unwrap()["resumeCursor"].clone();
  assert!(dispatch(&mut target,"context.changes",&json!({"projectId":p,"since":source_cursor})).is_err());
  assert!(dispatch(&mut source,"context.changes",&json!({"projectId":p,"since":source_cursor})).is_ok());
  assert_eq!(get_note(&target,&p,&id).unwrap()["title"],"Second");
  assert_eq!(target.query_row("SELECT count(*) FROM note_history WHERE project_id=?",[&p],|r|r.get::<_,i64>(0)).unwrap(),2);
  assert_eq!(target.query_row("SELECT count(*) FROM projects",[],|r|r.get::<_,i64>(0)).unwrap(),2);
  assert!(get_note(&target,&q,&other).is_err());assert!(import(&mut target,&file).is_err());
  assert_eq!(get_note(&target,&p,&id).unwrap()["body"],"Unicode 🌊");
  let backup=d.0.join("backup.sqlite");backup::create(&source,&backup).unwrap();assert!(import(&mut target,&backup).is_err());
 }
 #[test]
 fn chat_history_keeps_event_order_through_portable_transfer() -> Result<()> {
    let dir = Scratch::create()?;
    let path = dir.0.join("chat.sqlite");
    let mut source = init(Connection::open_in_memory()?)?;
    let project = dispatch(&mut source, "project.create", &json!({"name":"Dispatch"}))?;
    let p = project["id"].as_str().unwrap();
    let id = Uuid::new_v4().to_string();
    let mut chat = dispatch(&mut source, "chat.create", &json!({
        "projectId":p,"id":id,"requestId":Uuid::new_v4().to_string(),
        "label":"Queue","role":"Maintainer","area":"Scheduler","provider":"ChatGPT","link":""
    }))?;
    for action in ["chat.suspend", "chat.resume"] {
        chat = dispatch(&mut source, action, &json!({
            "projectId":p,"id":id,"requestId":Uuid::new_v4().to_string(),
            "conversationId":chat["conversationId"],"revision":chat["revision"]
        }))?;
    }
    // Two actions share a clock tick. The later one still comes first in history.
    source.execute("UPDATE chat_events SET at=CASE WHEN kind='Created' THEN '2026-01-01T10:00:00Z' ELSE '2026-01-01T10:00:01Z' END WHERE project_id=?", [p])?;
    let history = json!({"projectId":p,"id":id});
    let before = dispatch(&mut source, "chat.history", &history)?;
    export(&source, p, &path, false)?;
    let mut target = init(Connection::open_in_memory()?)?;
    import(&mut target, &path)?;
    let after = dispatch(&mut target, "chat.history", &history)?;
    assert_eq!(after["items"][0]["kind"], "Resumed");
    assert_eq!(after, before);
    Ok(())
 }

 #[test]fn reject_cross_project_reference_and_rollback(){
  let d=Scratch::create().unwrap();let file=d.0.join("invalid.sqlite");
  let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
  let p=dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_owned();
  let q=dispatch(&mut c,"project.create",&json!({"name":"Two"})).unwrap()["id"].as_str().unwrap().to_owned();
  let id=Uuid::new_v4().to_string();
  c.execute("INSERT INTO architecture_entities(id,project_id,name,kind,status,description,updated_at) VALUES(?,?,'Entity','Component','Planned','','now')",params![id,q]).unwrap();
  c.execute("INSERT INTO architecture_map_nodes(project_id,entity_id) VALUES(?,?)",params![p,id]).unwrap();
  assert!(export(&c,&p,&file,false).is_err());assert!(!file.exists());
 }

 #[test]
 fn metadata_only_packages_preserve_editable_ui_records_and_relationships() {
    let scratch = Scratch::create().unwrap();
    let mut source = init(Connection::open_in_memory().unwrap()).unwrap();
    let project = dispatch(&mut source, "project.create", &json!({"name":"Portable UI"})).unwrap();
    let p = project["id"].as_str().unwrap();
    let image_hex = ui_assets::tests::PNG_HEX;
    let asset = ui_assets::insert(&source, p, &ui_assets::decode(image_hex).unwrap()).unwrap();
    let note = Uuid::new_v4().to_string();
    dispatch(&mut source, "note.save", &json!({
        "projectId":p,"id":note,"title":"UI requirements","kind":"Note",
        "summary":"","body":"Persist evidence","provenance":"Declared","visibility":"Local"
    })).unwrap();
    let entity = Uuid::new_v4().to_string();
    let mut record = json!({
        "projectId":p,"id":entity,"name":"Prototype","kind":"UI pattern","status":"Planned","description":"",
        "model":{"ui":{"subtype":"Prototype","key":"prototype.portable","provenance":"Declared",
            "assets":[{"hash":asset["hash"],"caption":"Example","markers":[]}]}}
    });
    let saved = dispatch(&mut source, "architecture.save", &record).unwrap();
    let edge = Uuid::new_v4().to_string();
    dispatch(&mut source, "architecture.edge.create", &json!({
        "projectId":p,"id":edge,"fromId":entity,"targetKind":"note","targetId":note,
        "relation":"justified-by","rationale":"Requirements"
    })).unwrap();

    for include_assets in [false, true] {
        let path = scratch.0.join(format!("assets-{include_assets}.sqlite"));
        export(&source, p, &path, include_assets).unwrap();
        let mut target = init(Connection::open_in_memory().unwrap()).unwrap();
        import(&mut target, &path).unwrap();
        let image = ui_assets::get(&target, p, asset["hash"].as_str().unwrap());
        if include_assets {
            assert_eq!(image.unwrap()["hex"], image_hex);
        } else {
            assert!(image.is_err());
        }
        let relationships = dispatch(&mut target, "architecture.edges", &json!({"projectId":p,"entityId":entity})).unwrap();
        assert!(relationships["items"].as_array().unwrap().iter().any(|rel|
            rel["id"] == edge && rel["targetId"] == note
        ));

        let mut update = record.clone();
        update["revision"] = saved["revision"].clone();
        update["name"] = json!("Edited after transport");
        let edited = dispatch(&mut target, "architecture.save", &update).unwrap();
        assert_eq!(edited["model"]["ui"]["assets"][0]["hash"], asset["hash"]);
        assert_ne!(edited["revision"], saved["revision"]);

        update["revision"] = edited["revision"].clone();
        update["model"]["ui"]["assets"][0]["hash"] = json!("1".repeat(64));
        assert!(dispatch(&mut target, "architecture.save", &update).is_err());
    }
    record["description"] = json!("The original remains editable");
    record["revision"] = saved["revision"].clone();
    assert!(dispatch(&mut source, "architecture.save", &record).is_ok());
 }
    #[test]
    fn saved_register_views_preserve_column_layout_and_revisions_in_portable_packages() {
        let scratch=Scratch::create().unwrap();
        let mut source=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=dispatch(&mut source,"project.create",&json!({"name":"Register layouts"})).unwrap()["id"].clone();
        let q=dispatch(&mut source,"project.create",&json!({"name":"Other workspace project"})).unwrap()["id"].clone();
        let register=Uuid::new_v4().to_string();
        let code=Uuid::new_v4().to_string();
        let number=Uuid::new_v4().to_string();
        let view=Uuid::new_v4().to_string();
        dispatch(&mut source,"register.create",&json!({"projectId":p,"registerId":register,"name":"Inventory"})).unwrap();
        for (rev,column,name,kind) in [("1",&code,"Code","Text"),("2",&number,"Quantity","Number")] {
            dispatch(&mut source,"register.column.add",&json!({
                "projectId":p,"registerId":register,"columnId":column,"name":name,"kind":kind,"revision":rev,
                "defaultValue":if kind=="Number"{json!(0)}else{Value::Null}
            })).unwrap();
        }
        let mut request=json!({
            "projectId":p,"registerId":register,"viewId":view,"name":"Quantity first",
            "settings":{"query":"mat","direction":"desc","sortColumnId":number,
                "columns":[{"id":number,"width":240},{"id":code,"width":null}],
                "filters":[{"columnId":number,"operator":"gte","value":0}]}
        });
        let saved=dispatch(&mut source,"register.view.save",&request).unwrap();
        request["revision"]=saved["revision"].clone();
        request["settings"]["columns"][0]["width"]=json!(4096);
        assert!(dispatch(&mut source,"register.view.save",&request).is_err());
        request["settings"]["columns"][0]["width"]=json!(260);
        let updated=dispatch(&mut source,"register.view.save",&request).unwrap();
        assert_ne!(saved["revision"],updated["revision"]);
        assert!(dispatch(&mut source,"register.view.save",&request).is_err());
        assert!(dispatch(&mut source,"register.views.list",&json!({"projectId":q,"registerId":register})).is_err());

        let path=scratch.0.join("views.sqlite");
        export(&source,p.as_str().unwrap(),&path,false).unwrap();
        let mut target=init(Connection::open_in_memory().unwrap()).unwrap();
        import(&mut target,&path).unwrap();
        let listed=dispatch(&mut target,"register.views.list",&json!({"projectId":p,"registerId":register})).unwrap();
        assert_eq!(listed["items"][0],updated);
        let row=dispatch(&mut target,"register.row.add",&json!({"projectId":p,"registerId":register,"rowId":Uuid::new_v4().to_string()})).unwrap();
        assert_eq!(row["cells"][&number]["value"],0);
    }

    #[test]
    fn imports_pre_default_register_columns_and_views() {
        let scratch=Scratch::create().unwrap();
        let old=init_to_version(Connection::open_in_memory().unwrap(),17).unwrap();
        let (p,r,c,v)=(Uuid::new_v4().to_string(),Uuid::new_v4().to_string(),Uuid::new_v4().to_string(),Uuid::new_v4().to_string());
        old.execute(&format!("INSERT INTO projects(id,name,updated_at) VALUES(?,'Old project',{NOW})"),[&p]).unwrap();
        old.execute(&format!("INSERT INTO registers(id,project_id,name,updated_at) VALUES(?,?,'Old register',{NOW})"),params![r,p]).unwrap();
        old.execute("INSERT INTO register_columns(id,register_id,name,kind,position) VALUES(?,?,'Quantity','Number',1)",params![c,r]).unwrap();
        let view=json!({"query":"","sortColumnId":"","direction":"asc","columns":[{"id":c,"width":null}],
            "filters":[{"columnId":c,"operator":"eq","value":0}]});
        old.execute(&format!("INSERT INTO register_views(id,register_id,name,settings,updated_at) VALUES(?,?,'Zero',?,{NOW})"),params![v,r,view.to_string()]).unwrap();
        old.pragma_update(None,"application_id",MAGIC).unwrap();
        let path=scratch.0.join("old-registers.sqlite");backup::create(&old,&path).unwrap();
        let mut target=init(Connection::open_in_memory().unwrap()).unwrap();
        import(&mut target,&path).unwrap();
        let register=dispatch(&mut target,"register.get",&json!({"projectId":p,"registerId":r})).unwrap();
        assert_eq!(register["columns"][0]["id"],c);
        assert!(register["columns"][0]["defaultValue"].is_null());
        let views=dispatch(&mut target,"register.views.list",&json!({"projectId":p,"registerId":r})).unwrap();
        assert_eq!(views["items"][0]["settings"],view);
    }

    #[test]
    fn imports_version_fifteen_portable_packages_after_register_views_migration() {
        let scratch=Scratch::create().unwrap();
        let previous=init_to_version(Connection::open_in_memory().unwrap(),15).unwrap();
        let p=Uuid::new_v4().to_string();
        previous.execute(&format!("INSERT INTO projects(id,name,updated_at) VALUES(?,?,{NOW})"),params![p,"Legacy package"]).unwrap();
        previous.pragma_update(None,"application_id",MAGIC).unwrap();
        let path=scratch.0.join("legacy.sqlite");
        backup::create(&previous,&path).unwrap();
        let mut target=init(Connection::open_in_memory().unwrap()).unwrap();
        let receipt=import(&mut target,&path).unwrap();
        assert_eq!(receipt["project"]["id"],p);
        assert_eq!(receipt["project"]["name"],"Legacy package");
    }
}
