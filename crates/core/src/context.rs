//! Model-facing, scoped and bounded project-memory operations.
use super::*;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash,Hasher};

pub(super) fn migrate(c:&mut Connection)->Result<()>{
    let tx=c.transaction()?;
    tx.execute_batch(r#"
ALTER TABLE projects ADD COLUMN ai_seq INTEGER NOT NULL DEFAULT 0;
CREATE TABLE ai_changes(project_id TEXT NOT NULL REFERENCES projects(id),seq INTEGER NOT NULL,
 entity_id TEXT NOT NULL,action TEXT NOT NULL,revision TEXT NOT NULL,at TEXT NOT NULL,
 PRIMARY KEY(project_id,seq));
CREATE INDEX notes_ai_scope ON notes(project_id,visibility,archived,updated_at DESC,id);
INSERT INTO ai_changes(project_id,seq,entity_id,action,revision,at)
 SELECT project_id,row_number() OVER(PARTITION BY project_id ORDER BY id),id,'upsert',CAST(revision AS TEXT),updated_at
 FROM notes WHERE visibility='AI' AND archived=0;
UPDATE projects SET ai_seq=COALESCE((SELECT max(seq) FROM ai_changes WHERE project_id=projects.id),0);
PRAGMA user_version=2;
"#)?;
    tx.commit()?;Ok(())
}
fn visible(v:&Value)->bool{v["visibility"]=="AI"&&v["archived"]==false}
pub(super) fn record_change(tx:&Transaction<'_>,p:&str,n:&str,record:&Value)->Result<()>{
    let r=s(record,"revision")?.parse::<i64>()?;
    let prev:Option<String>=tx.query_row("SELECT snapshot FROM note_history WHERE project_id=? AND note_id=? AND revision=?",
        params![p,n,r-1],|row|row.get(0)).optional()?;
    let was=prev.as_deref().map(serde_json::from_str::<Value>).transpose()?.as_ref().is_some_and(visible);
    let now=visible(record);if !was&&!now{return Ok(());}
    tx.execute("UPDATE projects SET ai_seq=ai_seq+1 WHERE id=?",[p])?;
    tx.execute(&format!("INSERT INTO ai_changes SELECT id,ai_seq,?,?,?,{NOW} FROM projects WHERE id=?"),
        params![n,if now{"upsert"}else{"removed"},r.to_string(),p])?;
    Ok(())
}
fn sequence(c:&Connection,p:&str)->Result<i64>{
    c.query_row("SELECT ai_seq FROM projects WHERE id=?",[p],|r|r.get(0)).optional()?.ok_or_else(||anyhow!("Project not found"))
}
pub(super) fn budget(a:&Value)->usize{a.get("budgetBytes").and_then(Value::as_u64).unwrap_or(6144).clamp(1024,32768) as usize}
fn wire_size(v:&Value)->Result<usize>{Ok(serde_json::to_vec(&json!({"content":[{"type":"text","text":serde_json::to_string(v)?}]}))?.len())}
pub(super) fn fits(v:&Value,b:usize)->Result<bool>{Ok(wire_size(v)?<=b)}
pub(super) fn bounded(v:Value,b:usize)->Result<Value>{ensure!(fits(&v,b)?,"Response exceeds budget; request a larger budget or smaller scope");Ok(v)}
pub(super) fn clip(v:&str,max:usize)->&str{let mut n=v.len().min(max);while !v.is_char_boundary(n){n-=1;}&v[..n]}
fn cursor(p:&str,q:&str,seq:i64,offset:i64)->String{
    let mut h=DefaultHasher::new();p.hash(&mut h);q.hash(&mut h);seq.hash(&mut h);offset.hash(&mut h);
    format!("{offset}:{:016x}",h.finish())
}
fn visible_note(c:&Connection,p:&str,n:&str)->Result<Value>{
    c.query_row(&format!("SELECT {NOTE} FROM notes WHERE project_id=? AND id=? AND visibility='AI' AND archived=0"),params![p,n],note_row)
        .optional()?.ok_or_else(||anyhow!("Visible record not found"))
}
fn hit(r:&Row<'_>)->rusqlite::Result<Value>{
    let title:String=r.get(2)?;let summary:String=r.get(4)?;let excerpt:String=r.get(7)?;
    Ok(json!({"id":r.get::<_,String>(0)?,"kind":r.get::<_,String>(1)?,"title":clip(&title,256),
      "revision":r.get::<_,i64>(3)?.to_string(),"summary":clip(&summary,384),"provenance":r.get::<_,String>(5)?,
      "updatedAt":r.get::<_,String>(6)?,"excerpt":clip(&excerpt,512)}))
}
fn search(c:&Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let q=a.get("query").and_then(Value::as_str).unwrap_or("").trim();
    ensure!(q.len()<=1024,"Search is too long");
    let seq=sequence(c,p)?;let b=budget(a);let limit=a.get("limit").and_then(Value::as_i64).unwrap_or(5).clamp(1,20);
    let offset=if let Some(token)=a.get("cursor").and_then(Value::as_str){
        let o=token.split(':').next().unwrap_or("").parse::<i64>().context("Invalid cursor")?;
        ensure!((0..=1_000_000).contains(&o)&&cursor(p,q,seq,o)==token,"Cursor expired or search changed; restart search");o
    }else{0};
    let terms:Vec<String>=q.split(|ch:char|!ch.is_alphanumeric()).filter(|v|!v.is_empty()).take(16).map(|v|format!("\"{}\"*",v)).collect();
    let items=if !q.is_empty()&&!terms.is_empty(){
        let mut st=c.prepare("SELECT n.id,n.kind,n.title,n.revision,n.summary,n.provenance,n.updated_at,snippet(notes_fts,2,'','',' … ',16)
 FROM notes_fts JOIN notes n ON n.rowid=notes_fts.rowid WHERE notes_fts MATCH ? AND n.project_id=? AND n.visibility='AI' AND n.archived=0
 ORDER BY bm25(notes_fts),n.updated_at DESC,n.id LIMIT ? OFFSET ?")?;
        let rows=st.query_map(params![terms.join(" AND "),p,limit+1,offset],hit)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    }else{
        let mut st=c.prepare("SELECT id,kind,title,revision,summary,provenance,updated_at,'' FROM notes WHERE project_id=? AND visibility='AI' AND archived=0
 AND (?='' OR instr(lower(title||' '||summary||' '||body),lower(?))>0) ORDER BY updated_at DESC,id LIMIT ? OFFSET ?")?;
        let rows=st.query_map(params![p,q,q,limit+1,offset],hit)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    };
    let envelope=|list:&Vec<Value>|json!({"projectId":p,"items":list,"nextCursor":if list.len()<items.len(){Some(cursor(p,q,seq,offset+list.len() as i64))}else{None},"truncated":list.len()<items.len()});
    let mut list=Vec::new();
    for item in items.iter().take(limit as usize){
        list.push(item.clone());
        if !fits(&envelope(&list),b)?{
            list.pop();
            if list.is_empty(){
                list.push(json!({"id":item["id"],"revision":item["revision"],"title":clip(item["title"].as_str().unwrap_or(""),80),"kind":item["kind"],"detailOnRequest":true}));
                ensure!(fits(&envelope(&list),b)?,"Budget too small");
            }
            break;
        }
    }
    bounded(envelope(&list),b)
}
fn get(c:&Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let n=id(a,"id")?;let note=visible_note(c,p,n)?;
    if let Some(expected)=a.get("revision").and_then(Value::as_str){ensure!(note["revision"]==expected,"Record changed; retrieve current summary");}
    let b=budget(a);let mut base=json!({"projectId":p,"id":n,"kind":note["kind"],"title":clip(s(&note,"title")?,256),
        "summary":clip(s(&note,"summary")?,384),"provenance":note["provenance"],"revision":note["revision"],"updatedAt":note["updatedAt"]});
    if !fits(&base,b.saturating_sub(256))?{base["title"]=json!(clip(s(&note,"title")?,80));base["summary"]=json!(clip(s(&note,"summary")?,100));}
    if note["kind"]=="Event"{base["occurredOn"]=note["occurredOn"].clone();}
    let body=s(&note,"body")?;
    if let Some(offset)=a.get("bodyOffset"){
        let start=offset.as_u64().ok_or_else(||anyhow!("Invalid body offset"))? as usize;
        ensure!(start<=body.len()&&body.is_char_boundary(start),"Invalid UTF-8 body offset");
        let remain=&body[start..];let mut low=0usize;let mut high=remain.len().min(b);let mut best=None;
        while low<=high{
            let mid=low+(high-low)/2;let text=clip(remain,mid);let end=start+text.len();
            let mut candidate=base.clone();candidate["body"]=json!(text);candidate["bodyOffset"]=json!(start);
            candidate["nextOffset"]=json!(if end<body.len(){Some(end)}else{None});candidate["totalBytes"]=json!(body.len());
            if fits(&candidate,b)?{best=Some(candidate);low=mid+1;}else{if mid==0{break;}high=mid-1;}
        }
        let v=best.ok_or_else(||anyhow!("Budget too small for body window"))?;
        ensure!(remain.is_empty()||v["body"].as_str().is_some_and(|s|!s.is_empty()),"Budget too small for body window");Ok(v)
    }else{
        base["bodyAvailable"]=json!(!body.is_empty());bounded(base,b)
    }
}
fn changes(c:&Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let current=sequence(c,p)?;let since=s(a,"since")?.parse::<i64>().context("Invalid change cursor")?;
    let until=a.get("until").and_then(Value::as_str).map(str::parse::<i64>).transpose()?.unwrap_or(current);
    ensure!(since>=0&&since<=until&&until<=current,"Change cursor out of range; request orientation");
    let b=budget(a);let limit=a.get("limit").and_then(Value::as_i64).unwrap_or(20).clamp(1,100);
    let mut st=c.prepare("SELECT seq,entity_id,action,revision,at FROM ai_changes WHERE project_id=? AND seq>? AND seq<=? ORDER BY seq LIMIT ?")?;
    let rows=st.query_map(params![p,since,until,limit+1],|r|Ok(json!({"sequence":r.get::<_,i64>(0)?.to_string(),"id":r.get::<_,String>(1)?,"action":r.get::<_,String>(2)?,"revision":r.get::<_,String>(3)?,"at":r.get::<_,String>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let envelope=|items:&Vec<Value>|json!({"projectId":p,"items":items,"until":until.to_string(),"nextSince":if items.len()<rows.len(){items.last().and_then(|v|v["sequence"].as_str()).unwrap_or("0").to_string()}else{until.to_string()},"hasMore":items.len()<rows.len()});
    let mut out=Vec::new();for row in rows.iter().take(limit as usize){out.push(row.clone());if !fits(&envelope(&out),b)?{out.pop();ensure!(!out.is_empty(),"Budget too small for change event");break;}}
    bounded(envelope(&out),b)
}
fn receipt(v:&Value)->Value{json!({"projectId":v["projectId"],"id":v["id"],"revision":v["revision"],"saved":true})}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    match m{
        "context.overview"=>{let p=id(a,"projectId")?;let project=get_project(c,p)?;bounded(json!({"projectId":p,"name":clip(s(&project,"name")?,256),"changeCursor":sequence(c,p)?.to_string(),"scope":"AI-visible active knowledge only"}),budget(a))},
        "context.search"=>search(c,a),
        "context.get"=>get(c,a),
        "context.changes"=>changes(c,a),
        "context.decision.links"=>chronology::shared_links(c,a),
        "context.create"=>{
            let p=id(a,"projectId")?;let n=id(a,"id")?;
            let mut v=a.clone();v["visibility"]=json!("AI");v["revision"]=Value::Null;
            if let Ok(existing)=visible_note(c,p,n){
                ensure!(["title","kind","summary","body","provenance","occurredOn"].iter().all(|k|existing[*k]==v[*k]),"Record ID already used; retrieve current record");
                return Ok(receipt(&existing));
            }
            Ok(receipt(&save_note(c,&v)?))
        },
        "context.update"=>{
            let p=id(a,"projectId")?;let n=id(a,"id")?;let mut v=visible_note(c,p,n)?;
            ensure!(v["revision"]==a["revision"],"Revision conflict; retrieve current record");
            let patch=a.get("patch").and_then(Value::as_object).ok_or_else(||anyhow!("Patch required"))?;
            ensure!(!patch.is_empty()&&patch.keys().all(|k|["title","kind","summary","body","provenance","occurredOn"].contains(&k.as_str())),"Invalid patch field");
            for(k,value)in patch{v[k.as_str()]=value.clone();}
            Ok(receipt(&save_note(c,&v)?))
        },
        _=>bail!("Unknown context operation")
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn project(c:&mut Connection,name:&str)->String{super::super::dispatch(c,"project.create",&json!({"name":name})).unwrap()["id"].as_str().unwrap().to_string()}
    fn add(c:&mut Connection,p:&str,name:&str,visibility:&str,body:&str)->Value{
        let n=Uuid::new_v4().to_string();save_note(c,&json!({"id":n,"projectId":p,"title":name,"kind":"Note","summary":"Summary","body":body,"visibility":visibility,"provenance":"Declared","revision":null})).unwrap()
    }
    #[test]fn create_and_update_event_dates(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"Timeline");let n=Uuid::new_v4().to_string();
        let mut a=json!({"projectId":p,"id":n,"title":"Event","kind":"Event","summary":"","body":"","provenance":"Declared","occurredOn":"2026-01-15"});
        let receipt=dispatch(&mut c,"context.create",&a).unwrap();assert_eq!(dispatch(&mut c,"context.create",&a).unwrap(),receipt);
        a["occurredOn"]=json!("2026-01-16");assert!(dispatch(&mut c,"context.create",&a).is_err());
        let next=dispatch(&mut c,"context.update",&json!({"projectId":p,"id":n,"revision":"1","patch":{"occurredOn":"2026-01-17"}})).unwrap();
        assert_eq!(next["revision"],"2");assert_eq!(dispatch(&mut c,"context.get",&json!({"projectId":p,"id":n})).unwrap()["occurredOn"],"2026-01-17");
    }
    #[test]fn bounded_scoped_context_and_utf8(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");let q=project(&mut c,"Other");
        let body="delta 🌊 \"\\\n".repeat(900);let visible=add(&mut c,&p,"Visible","AI",&body);
        let hidden=add(&mut c,&p,"Hidden","Local","delta secret");add(&mut c,&q,"Other project","AI","delta");
        let r=dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","budgetBytes":1024})).unwrap();
        assert_eq!(r["items"].as_array().unwrap().len(),1);assert_eq!(r["items"][0]["id"],visible["id"]);assert!(wire_size(&r).unwrap()<=1024);
        assert!(dispatch(&mut c,"context.get",&json!({"projectId":p,"id":hidden["id"]})).is_err());
        let meta=dispatch(&mut c,"context.get",&json!({"projectId":p,"id":visible["id"]})).unwrap();assert!(meta.get("body").is_none());
        let mut offset=0;let mut reconstructed=String::new();loop{
            let page=dispatch(&mut c,"context.get",&json!({"projectId":p,"id":visible["id"],"revision":"1","bodyOffset":offset,"budgetBytes":1024})).unwrap();
            assert!(wire_size(&page).unwrap()<=1024);reconstructed.push_str(page["body"].as_str().unwrap());
            if let Some(next)=page["nextOffset"].as_u64(){assert!(next>offset);offset=next;}else{break;}
        }assert_eq!(reconstructed,body);
    }
    #[test]fn visible_delta_and_update(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");
        add(&mut c,&p,"Hidden","Local","never visible");let first=add(&mut c,&p,"Visible","AI","delta");
        assert_eq!(sequence(&c,&p).unwrap(),1);
        let updated=dispatch(&mut c,"context.update",&json!({"projectId":p,"id":first["id"],"revision":"1","patch":{"body":"changed"}})).unwrap();
        assert_eq!(updated["revision"],"2");
        assert!(dispatch(&mut c,"context.update",&json!({"projectId":p,"id":first["id"],"revision":"1","patch":{"body":"stale"}})).is_err());
        archive_note(&mut c,&json!({"projectId":p,"id":first["id"],"revision":"2"}),true).unwrap();
        let delta=dispatch(&mut c,"context.changes",&json!({"projectId":p,"since":"0","limit":2})).unwrap();
        assert_eq!(delta["nextSince"],"2");assert_eq!(delta["hasMore"],true);
        let last=dispatch(&mut c,"context.changes",&json!({"projectId":p,"since":"2","until":delta["until"]})).unwrap();
        assert_eq!(last["items"][0]["action"],"removed");assert_eq!(last["nextSince"],"3");
        assert!(dispatch(&mut c,"context.get",&json!({"projectId":p,"id":first["id"]})).is_err());
    }
    #[test]fn search_cursor_and_idempotent_create(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");
        let n=Uuid::new_v4().to_string();let a=json!({"projectId":p,"id":n,"title":"Delta","kind":"Note","summary":"","body":"one","provenance":"Declared"});
        let one=dispatch(&mut c,"context.create",&a).unwrap();assert_eq!(dispatch(&mut c,"context.create",&a).unwrap(),one);
        add(&mut c,&p,"Second","AI","delta");
        let page=dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","limit":1})).unwrap();
        assert!(page["nextCursor"].is_string());add(&mut c,&p,"Third","AI","delta");
        assert!(dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","cursor":page["nextCursor"]})).is_err());
    }
}
