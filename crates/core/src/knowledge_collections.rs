//! Project-scoped hierarchy of Knowledge collections and revisioned note placement.
use super::*;
use std::collections::HashMap;

const MAX_COLLECTIONS: usize = 256;
const MAX_DEPTH: usize = 6;
const COLLECTION: &str = "id,parent_id,name,revision";

pub(super) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch(
        "CREATE TABLE knowledge_collections(
            id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
            parent_id TEXT, name TEXT NOT NULL CHECK(length(CAST(name AS BLOB)) BETWEEN 1 AND 256),
            revision INTEGER NOT NULL DEFAULT 1 CHECK(typeof(revision)='integer' AND revision>0),
            UNIQUE(project_id,id),
            FOREIGN KEY(project_id,parent_id) REFERENCES knowledge_collections(project_id,id)
         );
         CREATE UNIQUE INDEX knowledge_collection_name
           ON knowledge_collections(project_id,COALESCE(parent_id,''),name COLLATE NOCASE);
         CREATE UNIQUE INDEX knowledge_note_project ON notes(project_id,id);
         CREATE TABLE note_collection_positions(
            note_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, collection_id TEXT,
            revision INTEGER NOT NULL DEFAULT 1 CHECK(typeof(revision)='integer' AND revision>0),
            FOREIGN KEY(project_id,note_id) REFERENCES notes(project_id,id),
            FOREIGN KEY(project_id,collection_id) REFERENCES knowledge_collections(project_id,id)
         );
         CREATE INDEX knowledge_position_collection
           ON note_collection_positions(project_id,collection_id,note_id);
         PRAGMA user_version=20;"
    )?;
    tx.commit()?;
    Ok(())
}

pub(super) fn optional_collection<'a>(a: &'a Value, key: &str) -> Result<Option<&'a str>> {
    match a.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => Ok(Some(id(a, key)?)),
    }
}

fn collection_row(row: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id":row.get::<_,String>(0)?,"parentId":row.get::<_,Option<String>>(1)?,
        "name":row.get::<_,String>(2)?,"revision":row.get::<_,i64>(3)?.to_string()
    }))
}

pub(super) fn validate_collection(c: &Connection, p: &str, collection: &str) -> Result<()> {
    ensure!(c.query_row(
        "SELECT EXISTS(SELECT 1 FROM knowledge_collections WHERE project_id=? AND id=?)",
        params![p,collection], |row| row.get::<_,bool>(0)
    )?, "Collection not found in this project");
    Ok(())
}

pub(super) fn validate_tree(c: &Connection, p: &str) -> Result<()> {
    let mut statement = c.prepare(
        "SELECT id,parent_id FROM knowledge_collections WHERE project_id=? LIMIT ?"
    )?;
    let rows = statement.query_map(params![p,MAX_COLLECTIONS+1], |row| {
        Ok((row.get::<_,String>(0)?,row.get::<_,Option<String>>(1)?))
    })?.collect::<rusqlite::Result<HashMap<_,_>>>()?;
    ensure!(rows.len()<=MAX_COLLECTIONS,"Too many Knowledge collections");
    for id in rows.keys() {
        Uuid::parse_str(id).context("Invalid collection identity")?;
        let mut current = Some(id.as_str());
        for _ in 0..MAX_DEPTH {
            let Some(item) = current else { break; };
            current = rows.get(item).ok_or_else(||anyhow!("Collection parent is outside this project"))?.as_deref();
        }
        ensure!(current.is_none(),"Collection hierarchy is cyclic or exceeds six levels");
    }
    Ok(())
}

fn save(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let tx=c.transaction()?;
    let value=save_in(&tx,p,a)?;
    tx.commit()?;
    Ok(value)
}
pub(crate) fn save_in(tx: &Transaction<'_>, p: &str, a: &Value) -> Result<Value> {
    let id = id(a,"id")?;
    let name = field(a,"name",256,true)?.trim();
    ensure!(!name.is_empty() && !name.chars().any(char::is_control),"Invalid collection name");
    let parent = optional_collection(a,"parentId")?;

    get_project(tx,p)?;
    if let Some(parent) = parent { validate_collection(tx,p,parent)?; }
    if a.get("revision").is_some_and(|value|!value.is_null()) {
        ensure!(tx.execute(
            "UPDATE knowledge_collections SET name=?,parent_id=?,revision=revision+1
             WHERE project_id=? AND id=? AND revision=?",
            params![name,parent,p,id,rev(a)?]
        )?==1,"Collection changed; reload it");
    } else {
        tx.execute(
            "INSERT INTO knowledge_collections(id,project_id,parent_id,name) VALUES(?,?,?,?)",
            params![id,p,parent,name]
        )?;
    }
    validate_tree(tx,p)?;
    if let Some(shared)=a["shared"].as_bool() {
        intelligence::set_shared(tx,p,"collection",id,shared)?;
    }
    let mut result=tx.query_row(
        &format!("SELECT {COLLECTION} FROM knowledge_collections WHERE project_id=? AND id=?"),
        params![p,id],collection_row
    )?;

    if intelligence::is_shared(tx,p,"collection",id)? { result["shared"]=json!(true); }
    Ok(result)
}

fn position(c: &Connection, p: &str, note: &str) -> Result<(Option<String>,i64,bool)> {
    c.query_row("SELECT k.collection_id,COALESCE(k.revision,0),n.archived
        FROM notes n LEFT JOIN note_collection_positions k ON k.note_id=n.id AND k.project_id=n.project_id
        WHERE n.project_id=? AND n.id=?", params![p,note], |row| {
            Ok((row.get(0)?,row.get(1)?,row.get(2)?))
        }).optional()?.ok_or_else(||anyhow!("Record not found in this project"))
}

fn position_value(collection: Option<&str>, revision: i64) -> Value {
    json!({"collectionId":collection,"revision":revision.to_string()})
}

pub(super) fn place_new_note(tx: &Transaction<'_>, p: &str, note: &str, collection: &str) -> Result<()> {
    validate_collection(tx,p,collection)?;
    tx.execute("INSERT INTO note_collection_positions(note_id,project_id,collection_id) VALUES(?,?,?)",
        params![note,p,collection])?;
    Ok(())
}

fn move_note(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let tx=c.transaction()?;
    let value=move_note_in(&tx,p,a)?;
    tx.commit()?;
    Ok(value)
}
pub(crate) fn move_note_in(tx: &Transaction<'_>, p: &str, a: &Value) -> Result<Value> {
    let note=id(a,"id")?;
    ensure!(a.get("collectionId").is_some(),"Specify a collection or null for Unfiled");
    let target=optional_collection(a,"collectionId")?;
    // Placement begins at revision zero before the first move.
    let revision_text=s(a,"revision")?;
    let expected=revision_text.parse::<i64>().context("Invalid placement revision")?;
    ensure!(expected>=0 && expected.to_string()==revision_text,"Invalid placement revision");

    let (parent,revision,archived)=position(tx,p,note)?;
    ensure!(!archived,"Restore the record before moving it");
    ensure!(expected==revision,"Record collection changed; reload it");
    if target==parent.as_deref() { return Ok(position_value(target,revision)); }
    if let Some(target)=target { validate_collection(tx,p,target)?; }
    let next=revision.checked_add(1).context("Placement revision is exhausted")?;
    tx.execute("INSERT INTO note_collection_positions(note_id,project_id,collection_id,revision) VALUES(?,?,?,?)
        ON CONFLICT(note_id) DO UPDATE SET collection_id=excluded.collection_id,revision=excluded.revision",
        params![note,p,target,next])?;

    Ok(position_value(target,next))
}

pub(super) fn dispatch(c: &mut Connection, method: &str, a: &Value) -> Result<Value> {
    let p=id(a,"projectId")?;
    match method {
        "knowledge.collections.list" => {
            get_project(c,p)?;
            let mut statement=c.prepare(
                &format!("SELECT {COLLECTION} FROM knowledge_collections WHERE project_id=? ORDER BY name COLLATE NOCASE,id")
            )?;
            let mut items=statement.query_map([p],collection_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
            for item in &mut items {
                if intelligence::is_shared(c,p,"collection",id(item,"id")?)? { item["shared"]=json!(true); }
            }
            Ok(json!({"items":items}))
        }
        "knowledge.collection.save" => save(c,p,a),
        "knowledge.position.get" => {
            let (target,revision,_)=position(c,p,id(a,"id")?)?;
            Ok(position_value(target.as_deref(),revision))
        }
        "knowledge.position.set" => move_note(c,p,a),
        _ => bail!("Unknown Knowledge collection operation"),
    }
}

pub(super) fn export(c: &Connection, p: &str, out: &mut impl Write) -> Result<()> {
    write!(out,",\"knowledgeCollections\":[")?;
    let mut collections=c.prepare(&format!(
        "SELECT {COLLECTION} FROM knowledge_collections WHERE project_id=? ORDER BY id"
    ))?;
    let items=collections.query_map([p],collection_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    for (index,item) in items.iter().enumerate() {
        if index>0 { write!(out,",")?; }
        serde_json::to_writer(&mut *out,item)?;
    }
    write!(out,"],\"noteCollectionPositions\":[")?;
    let mut positions=c.prepare("SELECT note_id,collection_id,revision FROM note_collection_positions WHERE project_id=? ORDER BY note_id")?;
    let mut rows=positions.query([p])?;
    let mut first=true;
    while let Some(row)=rows.next()? {
        if !first { write!(out,",")?; }
        first=false;
        serde_json::to_writer(&mut *out,&json!({
            "noteId":row.get::<_,String>(0)?,"collectionId":row.get::<_,Option<String>>(1)?,
            "revision":row.get::<_,i64>(2)?.to_string()
        }))?;
    }
    write!(out,"]")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn project(c:&mut Connection,name:&str)->String{
        crate::dispatch(c,"project.create",&json!({"name":name})).unwrap()["id"].as_str().unwrap().to_owned()
    }
    fn add_collection(c:&mut Connection,p:&str,name:&str,parent:Value)->Value{
        dispatch(c,"knowledge.collection.save",&json!({
            "projectId":p,"id":Uuid::new_v4().to_string(),"name":name,"parentId":parent
        })).unwrap()
    }
    fn add_note(c:&mut Connection,p:&str,title:&str,collection:Value)->Value{
        crate::dispatch(c,"note.save",&json!({
            "projectId":p,"id":Uuid::new_v4().to_string(),"title":title,"kind":"Note",
            "summary":"","body":"database operations","provenance":"Declared","visibility":"AI",
            "collectionId":collection
        })).unwrap()
    }
    #[test]
    fn stable_tree_and_note_positions_survive_project_transfer() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c,"Collection project");
        let q=project(&mut c,"Other project");
        let root=add_collection(&mut c,&p,"Operations",Value::Null);
        let child=add_collection(&mut c,&p,"Databases",root["id"].clone());
        let foreign=add_collection(&mut c,&q,"Private",Value::Null);
        let record=add_note(&mut c,&p,"My database",child["id"].clone());
        let unfiled=add_note(&mut c,&p,"Another database",Value::Null);
        for search in ["","data"] {
            let tree=crate::dispatch(&mut c,"note.list",&json!({"projectId":p,"recordIndex":true,"query":search})).unwrap();
            let entries=tree["items"].as_array().unwrap();
            assert_eq!(entries.len(),2);
            let filed=entries.iter().find(|r|r["id"]==record["id"]).unwrap();
            assert_eq!(filed["collectionId"],child["id"]);
            assert_eq!(filed["positionRevision"],"1");
            assert_eq!(entries.iter().find(|r|r["id"]==unfiled["id"]).unwrap()["positionRevision"],"0");
        }
        let cycle=json!({"projectId":p,"id":root["id"],"revision":root["revision"],"name":"Operations","parentId":child["id"]});
        assert!(dispatch(&mut c,"knowledge.collection.save",&cycle).is_err());
        let mut mv=json!({"projectId":p,"id":record["id"],"revision":"1","collectionId":foreign["id"]});
        assert!(dispatch(&mut c,"knowledge.position.set",&mv).is_err());
        let mut query=json!({"projectId":p,"query":"data","collectionId":child["id"],"limit":1});
        let found=crate::dispatch(&mut c,"note.list",&query).unwrap();
        assert_eq!(found["items"][0]["id"],record["id"]);
        assert!(found["nextOffset"].is_null());
        query["collectionId"]=Value::Null;
        assert_eq!(crate::dispatch(&mut c,"note.list",&query).unwrap()["items"][0]["id"],unfiled["id"]);

        mv["collectionId"]=root["id"].clone();
        assert_eq!(dispatch(&mut c,"knowledge.position.set",&mv).unwrap()["revision"],"2");
        assert!(dispatch(&mut c,"knowledge.position.set",&mv).is_err());
        assert_eq!(get_note(&c,&p,record["id"].as_str().unwrap()).unwrap()["revision"],record["revision"]);
        let edited=dispatch(&mut c,"knowledge.collection.save",&json!({
            "projectId":p,"id":child["id"],"revision":child["revision"],"name":"Runtime stores","parentId":root["id"]
        })).unwrap();
        assert_eq!(edited["id"],child["id"]);
        assert_eq!(edited["revision"],"2");

        let directory=std::env::temp_dir().join(format!("architect-collection-test-{}",Uuid::new_v4()));
        fs::create_dir(&directory).unwrap();
        let path=directory.join("collections.sqlite");
        project_package::export(&c,&p,&path,false).unwrap();
        let mut restored=init(Connection::open_in_memory().unwrap()).unwrap();
        project_package::import(&mut restored,&path).unwrap();
        let folders=dispatch(&mut restored,"knowledge.collections.list",&json!({"projectId":p})).unwrap();
        assert!(folders["items"].as_array().unwrap().contains(&edited));
        let where_now=dispatch(&mut restored,"knowledge.position.get",&mv).unwrap();
        assert_eq!(where_now,json!({"collectionId":root["id"],"revision":"2"}));
        assert_eq!(get_note(&restored,&p,record["id"].as_str().unwrap()).unwrap()["body"],"database operations");
        fs::remove_dir_all(directory).unwrap();
    }
}
