//! Register references point to authoritative records in the same project.
use super::*;

pub(super) fn split(value:&Value)->Result<(&str,&str)> {
    let (kind,id)=value.as_str().and_then(|v|v.split_once(':')).context("Expected a record reference")?;
    ensure!(matches!(kind,"note"|"entity"|"work"|"document"|"section"|"chat"),"Unknown reference kind");
    ensure!(Uuid::parse_str(id).is_ok(),"Invalid reference ID");
    Ok((kind,id))
}

pub(super) fn resolve(c:&Connection,p:&str,value:&Value)->Result<Value> {
    let (kind,id)=split(value)?;
    let mut target=match kind {
        "note"|"entity"=>{
            let sql=if kind=="note"{
                "SELECT title,archived,kind FROM notes WHERE project_id=? AND id=?"
            }else{
                "SELECT name,archived,kind FROM architecture_entities WHERE project_id=? AND id=?"
            };
            c.query_row(sql,params![p,id],|row|Ok(json!({
                "id":id,"name":row.get::<_,String>(0)?,"archived":row.get::<_,bool>(1)?,"kind":row.get::<_,String>(2)?
            }))).optional()?.context("Referenced record not found in this project")?
        },
        "chat"=>c.query_row("SELECT label FROM chat_slots WHERE project_id=? AND id=?",params![p,id],|row|Ok(json!({
            "id":id,"name":row.get::<_,String>(0)?,"archived":false,"kind":"Chat slot"
        }))).optional()?.context("Referenced chat slot not found in this project")?,
        _=>architecture::external_target(c,p,kind,id)?,
    };
    target["targetKind"]=json!(kind);
    Ok(target)
}

pub(super) fn active(c:&Connection,p:&str,value:&Value)->Result<()> {
    if !value.is_null(){
        ensure!(resolve(c,p,value)?["archived"]==false,"Choose an active reference in this project");
    }
    Ok(())
}

pub(super) fn shared_allowed(c:&Connection,p:&str,value:&Value,grant:&Value)->Result<()> {
    if value.is_null(){return Ok(());}
    let (kind,id)=split(value)?;
    let permitted=match kind {
        "note"=>c.query_row("SELECT EXISTS(SELECT 1 FROM notes WHERE project_id=? AND id=? AND visibility='AI' AND archived=0)",
            params![p,id],|row|row.get::<_,bool>(0))?,
        "entity"=>grant["architecture"]==true,
        "work"|"chat"=>grant["collaboration"]==true,
        "document"=>grant["documentId"]==id,
        "section"=>match grant["documentId"].as_str(){
            Some(document)=>c.query_row("SELECT EXISTS(SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id
                WHERE d.project_id=? AND d.id=? AND s.id=? AND s.archived=0 AND d.archived=0)",
                params![p,document,id],|row|row.get::<_,bool>(0))?,
            None=>false
        },
        _=>false,
    };
    if !permitted || active(c,p,value).is_err(){return Err(discovery::DomainAccessDenied.into());}
    Ok(())
}

pub(super) fn search(c:&Connection,p:&str,a:&Value)->Result<Value> {
    get_project(c,p)?;
    let kind=s(a,"targetKind")?;
    let q=field(a,"query",512,false)?.trim();
    let (limit,offset)=page(a);
    let limit=limit.min(20);
    let sql=match kind {
        "note"=>"SELECT id,title,kind FROM notes WHERE project_id=?1 AND archived=0
            AND (?2='' OR search_text_contains(title||' '||summary,?2)) ORDER BY title,id LIMIT ?3 OFFSET ?4",
        "entity"=>"SELECT id,name,kind FROM architecture_entities WHERE project_id=?1 AND archived=0
            AND (?2='' OR search_text_contains(name||' '||description,?2)) ORDER BY name,id LIMIT ?3 OFFSET ?4",
        "chat"=>"SELECT id,label,role FROM chat_slots WHERE project_id=?1
            AND (?2='' OR search_text_contains(label||' '||role||' '||area,?2)) ORDER BY label,id LIMIT ?3 OFFSET ?4",
        _=>return architecture::external_candidates(c,p,a),
    };
    let mut statement=c.prepare(sql)?;
    let items=statement.query_map(params![p,crate::fold_search_text(q),limit+1,offset],|row|
        Ok(json!({"id":row.get::<_,String>(0)?,"name":row.get::<_,String>(1)?,"detail":row.get::<_,String>(2)?})))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(paged(items,limit,offset))
}

pub(crate) fn validate_package(c:&Connection,p:&str)->Result<()> {
    let mut statement=c.prepare("SELECT co.default_value FROM register_columns co JOIN registers r ON r.id=co.register_id
        WHERE r.project_id=?1 AND co.kind='Record reference' AND co.default_value IS NOT NULL
        UNION ALL SELECT cell.value FROM register_cells cell JOIN register_columns co ON co.id=cell.column_id
        JOIN registers r ON r.id=co.register_id WHERE r.project_id=?1 AND co.kind='Record reference'")?;
    let mut rows=statement.query([p])?;
    while let Some(row)=rows.next()? {
        let value:Value=serde_json::from_str(&row.get::<_,String>(0)?)?;
        if !value.is_null(){resolve(c,p,&value).context("Package contains a reference outside its project")?;}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reference_pickers_fold_latin_accents_and_keep_page_order() {
        let mut connection = init(Connection::open_in_memory().unwrap()).unwrap();
        let project_id = crate::dispatch(&mut connection, "project.create", &json!({"name":"References"}))
            .unwrap()["id"].clone();
        let mut call = |method, mut args: Value| {
            args["projectId"] = project_id.clone();
            crate::dispatch(&mut connection, method, &args).unwrap()
        };
        let new_id = || Uuid::new_v4().to_string();
        for name in ["ÉQUIPE A", "E\u{301}QUIPE B"] {
            call("work.save", json!({
                "id":new_id(),"requestId":new_id(),"title":name,"objective":"Picker","status":"Open",
                "owner":"","area":"","priority":"Normal","nextAction":"","links":""
            }));
            call("chat.create", json!({
                "id":new_id(),"requestId":new_id(),"label":name,"role":"Development","area":"UI",
                "provider":"ChatGPT","link":""
            }));
        }
        for (method, kind) in [("architecture.target.search","work"), ("register.reference.search","chat")] {
            let expected = call(method, json!({"targetKind":kind,"query":"","limit":2}));
            let expected = expected["items"].as_array().unwrap();
            assert_eq!(expected.len(), 2);
            for query in ["equipe", "équipe", "E\u{301}QUIPE"] {
                let first = call(method, json!({"targetKind":kind,"query":query,"limit":1}));
                assert_eq!(first["items"], json!([expected[0]]));
                assert_eq!(first["nextOffset"], 1);
                let second = call(method, json!({"targetKind":kind,"query":query,"limit":1,"offset":1}));
                assert_eq!(second["items"], json!([expected[1]]));
                assert_eq!(second["nextOffset"], Value::Null);
            }
        }
    }
}
