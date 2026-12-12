//! Current block descriptors for scoped discovery. The Markdown body remains authoritative.
use super::*;

pub(crate) fn migrate(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch("
        CREATE TABLE content_block_positions (
            project_id TEXT NOT NULL REFERENCES projects(id),
            owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, block_id TEXT NOT NULL,
            block_revision INTEGER NOT NULL, body_offset INTEGER NOT NULL, terms TEXT NOT NULL,
            PRIMARY KEY(project_id,owner_kind,owner_id,block_id)
        ) WITHOUT ROWID;
        PRAGMA user_version=23;
    ")?;
    let mut projects=tx.prepare("SELECT id FROM projects")?;
    let ids=projects.query_map([],|row|row.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    drop(projects);
    for project in ids { rebuild(&tx,&project)?; }
    tx.commit()?;
    Ok(())
}

pub(crate) fn refresh(c:&Connection,owner:&Owner<'_>,body:&str)->Result<()> {
    if c.query_row("PRAGMA user_version",[],|row|row.get::<_,i64>(0))?<23 { return Ok(()); }
    c.execute("DELETE FROM content_block_positions WHERE project_id=? AND owner_kind=? AND owner_id=?",
        params![owner.project,owner.kind,owner.id])?;
    for (pin,range) in anchors(body) {
        let Some(block)=block(c,owner,&pin,true)? else { continue; };
        let mut terms=String::new();
        if block["schemaVersion"]==1 {
            let data=&block["payload"];
            match block["kind"].as_str(){
                Some("diagram")=>terms.push_str(context::clip(data["source"].as_str().unwrap_or_default(),2048)),
                Some("table"|"chart")=>{
                    let (names,key)=if block["kind"]=="table"{(&data["columns"],"title")}
                        else{(&data["data"]["series"],"label")};
                    for value in names.as_array().into_iter().flatten(){
                        if let Some(name)=value[key].as_str(){terms.push_str(name);terms.push(' ');}
                    }
                }
                _=>{}
            }
        }
        c.execute("INSERT OR REPLACE INTO content_block_positions VALUES(?,?,?,?,?,?,?)",
            params![owner.project,owner.kind,owner.id,pin.id.to_string(),pin.revision,range.start,
                context::clip(&terms,2048)])?;
    }
    Ok(())
}

pub(crate) fn rebuild(c:&Connection,project:&str)->Result<()> {
    let regions=[
        ("knowledge","SELECT id,body FROM notes WHERE project_id=?"),
        ("section","SELECT s.id,s.body FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=?"),
    ];
    for (kind,sql) in regions {
        let mut statement=c.prepare(sql)?;
        let mut rows=statement.query([project])?;
        while let Some(row)=rows.next()? {
            let id=row.get_ref(0)?.as_str()?;
            let body=row.get_ref(1)?.as_str()?;
            refresh(c,&Owner{project,kind,id},body)?;
        }
    }
    Ok(())
}

pub(crate) fn search(c:&Connection,p:&str,document:Option<&str>,a:&Value)->Result<Value> {
    ensure!(a["rowMatch"].is_null() && a["columnTitles"].is_null() && a["cellOffset"].is_null(),"Select a parent and table block for row or column selection");
    let q=field(a,"query",512,true)?.trim();
    ensure!(!q.is_empty(),"Use a targeted block query");
    let (parent,document_column,scope)=if document.is_some(){
        ("JOIN document_sections parent ON parent.id=x.owner_id JOIN documents d ON d.id=parent.document_id AND d.project_id=x.project_id",
        "d.id","x.owner_kind='section' AND d.archived=0 AND d.id=?3")
    }else{
        ("JOIN notes parent ON parent.id=x.owner_id AND parent.project_id=x.project_id",
        "NULL","x.owner_kind='knowledge' AND parent.visibility='AI'")
    };
    let sql=format!("SELECT x.block_id,x.block_revision,v.kind,v.title,v.summary,x.owner_kind,x.owner_id,parent.revision,{document_column},x.body_offset
        FROM content_block_positions x
        JOIN content_block_versions v ON v.project_id=x.project_id AND v.owner_kind=x.owner_kind AND v.owner_id=x.owner_id
            AND v.block_id=x.block_id AND v.revision=x.block_revision
        {parent}
        WHERE x.project_id=?1 AND parent.archived=0 AND ({scope}) AND
            (x.block_id=?2 OR search_text_contains(v.title||' '||v.summary||' '||v.kind||' '||x.terms,?2))
        ORDER BY (x.block_id=?2 OR v.title=?4 COLLATE NOCASE) DESC, parent.updated_at DESC, x.owner_id, x.body_offset
        LIMIT ?5 OFFSET ?6");
    let (limit,offset)=page(a);
    let limit=limit.min(20);
    let mut statement=c.prepare(&sql)?;
    let rows=statement.query_map(params![p,fold_search_text(q),document,q,limit+1,offset],|row|Ok(json!({
        "id":row.get::<_,String>(0)?,"revision":row.get::<_,i64>(1)?.to_string(),"kind":row.get::<_,String>(2)?,
        "title":context::clip(row.get_ref(3)?.as_str()?,128),"summary":context::clip(row.get_ref(4)?.as_str()?,160),
        "parentKind":row.get::<_,String>(5)?,"parentId":row.get::<_,String>(6)?,
        "parentRevision":row.get::<_,i64>(7)?.to_string(),"documentId":row.get::<_,Option<String>>(8)?,
        "bodyOffset":row.get::<_,i64>(9)?
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let metadata=json!({"documentId":document});
    let source=json!({"nextOffset":(rows.len()>limit as usize).then_some(offset+limit)});
    let mut page = shared::page_view(a,&source,rows.into_iter().take(limit as usize).collect(),metadata,offset)?;
    if a["trackRevisions"] == true {
        for item in page["items"].as_array_mut().context("Expected block search results")? {
            let parent = json!({"id":item["parentId"],"revision":item["parentRevision"]});
            item["revisionPin"] = json!(parent_pin(c, p, document, &parent)?);
        }
    }
    Ok(page)
}
