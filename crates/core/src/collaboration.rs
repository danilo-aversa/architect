//! Informational work register and chat continuity, independent of code execution.
use super::*;

pub(super) fn migrate(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE work_items(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),number INTEGER NOT NULL,
 title TEXT NOT NULL,objective TEXT NOT NULL,status TEXT NOT NULL,next_action TEXT NOT NULL,owner TEXT NOT NULL,
 area TEXT NOT NULL,priority TEXT NOT NULL,links TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL,
 UNIQUE(project_id,number));
CREATE INDEX work_project ON work_items(project_id,number);
CREATE TABLE chat_slots(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),label TEXT NOT NULL,
 role TEXT NOT NULL,area TEXT NOT NULL,availability TEXT NOT NULL,conversation_id TEXT NOT NULL,
 assignment_id TEXT,delivery_id TEXT,revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
CREATE INDEX chat_project ON chat_slots(project_id,label,id);
CREATE TABLE chat_conversations(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 slot_id TEXT NOT NULL REFERENCES chat_slots(id),provider TEXT NOT NULL,link TEXT NOT NULL,
 predecessor_id TEXT REFERENCES chat_conversations(id),created_at TEXT NOT NULL,archived_at TEXT);
CREATE INDEX conversation_slot ON chat_conversations(project_id,slot_id,created_at,id);
CREATE TABLE chat_events(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 slot_id TEXT NOT NULL REFERENCES chat_slots(id),conversation_id TEXT NOT NULL REFERENCES chat_conversations(id),
 kind TEXT NOT NULL,payload TEXT NOT NULL,at TEXT NOT NULL);
CREATE INDEX event_slot ON chat_events(project_id,slot_id,at DESC,id);
CREATE TABLE collaboration_requests(project_id TEXT NOT NULL REFERENCES projects(id),request_id TEXT NOT NULL,
 method TEXT NOT NULL,arguments TEXT NOT NULL,response TEXT NOT NULL,PRIMARY KEY(project_id,request_id));
PRAGMA user_version=3;
"#)?;
    tx.commit()?;Ok(())
}
const WORK:&str="id,project_id,number,title,objective,status,next_action,owner,area,priority,links,revision,updated_at";
const SLOT:&str="id,project_id,label,role,area,availability,conversation_id,assignment_id,delivery_id,revision,updated_at";
pub(super) fn work_row(r:&Row<'_>)->rusqlite::Result<Value>{
    let number:i64=r.get(2)?;
    Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"workId":format!("W-{number:04}"),
    "title":r.get::<_,String>(3)?,"objective":r.get::<_,String>(4)?,"status":r.get::<_,String>(5)?,
    "nextAction":r.get::<_,String>(6)?,"owner":r.get::<_,String>(7)?,"area":r.get::<_,String>(8)?,
    "priority":r.get::<_,String>(9)?,"links":r.get::<_,String>(10)?,"revision":r.get::<_,i64>(11)?.to_string(),"updatedAt":r.get::<_,String>(12)?}))
}
fn slot_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"label":r.get::<_,String>(2)?,
    "role":r.get::<_,String>(3)?,"area":r.get::<_,String>(4)?,"availability":r.get::<_,String>(5)?,
    "conversationId":r.get::<_,String>(6)?,"assignmentId":r.get::<_,Option<String>>(7)?,
    "deliveryId":r.get::<_,Option<String>>(8)?,"revision":r.get::<_,i64>(9)?.to_string(),"updatedAt":r.get::<_,String>(10)?}))
}
// Both the work register and the architecture picker bind the folded query at ?2.
// Keep the indexed number order for browsing. An explicit ID precedes mentions of it.
pub(super) fn work_search(query: &str) -> String {
    let first = if query.starts_with("w-") || Uuid::parse_str(query).is_ok() {
        "(id=?2 COLLATE NOCASE OR printf('w-%04d',number)=?2) DESC,"
    } else {
        ""
    };
    format!("AND (?2='' OR id=?2 COLLATE NOCASE
        OR search_text_contains(title||' '||objective||' '||area||' '||printf('W-%04d',number),?2)
        OR search_text_contains(owner||char(10)||next_action||char(10)||links,?2))
        ORDER BY {first}number")
}

/// Resolve a displayed Work ID within this project; worker lookups reveal only assigned items.
pub(super) fn work_read_id(c: &Connection, project: &str, a: &Value, worker: Option<&str>) -> Result<String> {
    let reference = s(a, "id")?;
    let resolved = if Uuid::parse_str(reference).is_ok() {
        // Keep the indexed exact lookup first. Fall back to the spelling
        // found by Work search only if it identifies a single stored ID.
        c.query_row(
            "SELECT COALESCE(
                (SELECT id FROM work_items WHERE project_id=?1 AND id=?2),
                (SELECT min(id) FROM work_items WHERE project_id=?1 AND id=?2 COLLATE NOCASE
                 HAVING count(*)=1)
            )",
            params![project, reference], |row| row.get::<_, Option<String>>(0),
        )?
    } else {
        let digits = reference.strip_prefix("W-").or_else(|| reference.strip_prefix("w-")).unwrap_or("");
        ensure!((4..=19).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()),
            "Use a Work Item UUID or a project Work ID such as W-0001");
        let number: i64 = digits.parse().context("Work ID number out of range")?;
        c.query_row("SELECT id FROM work_items WHERE project_id=? AND number=?",
            params![project, number], |row| row.get::<_, String>(0)).optional()?
    };
    if let Some(slot) = worker {
        if let Some(id) = resolved.as_deref() {
            if assigned(c, project, slot, id)? { return Ok(id.to_owned()); }
        }
        bail!("Work item is not in this chat's current assignment");
    }
    resolved.ok_or_else(|| anyhow!("Work item not found in this project"))
}
pub(super) fn work(c:&Connection,p:&str,n:&str)->Result<Value>{
    c.query_row(&format!("SELECT {WORK} FROM work_items WHERE project_id=? AND id=?"),params![p,n],work_row)
       .optional()?.ok_or_else(||anyhow!("Work item not found in this project"))
}
fn slot(c:&Connection,p:&str,n:&str)->Result<Value>{
    c.query_row(&format!("SELECT {SLOT} FROM chat_slots WHERE project_id=? AND id=?"),params![p,n],slot_row)
       .optional()?.ok_or_else(||anyhow!("Chat slot not found in this project"))
}
fn event_row(r:&Row<'_>)->rusqlite::Result<Value>{
    let payload:String=r.get(3)?;
    let v:Value=serde_json::from_str(&payload).map_err(|e|rusqlite::Error::FromSqlConversionFailure(3,rusqlite::types::Type::Text,Box::new(e)))?;
    Ok(json!({"id":r.get::<_,String>(0)?,"conversationId":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"payload":v,"at":r.get::<_,String>(4)?}))
}
fn event(c:&Connection,p:&str,n:Option<&str>)->Result<Value>{
    match n{None=>Ok(Value::Null),Some(n)=>Ok(c.query_row("SELECT id,conversation_id,kind,payload,at FROM chat_events WHERE project_id=? AND id=?",params![p,n],event_row)?)}
}
pub(super) fn last_work_delivery(c:&Connection, p:&str, chat:&Value, work:&str) -> Result<Option<Value>> {
    let delivery=&chat["latestDelivery"];
    let Some(assignment)=delivery["payload"]["assignmentId"].as_str() else { return Ok(None); };
    let prior=event(c,p,Some(assignment))?;
    if !prior["payload"]["workIds"].as_array().is_some_and(|ids| ids.iter().any(|id| id==work)) {
        return Ok(None);
    }
    let payload=&delivery["payload"];
    Ok(Some(json!({"id":delivery["id"],"outcome":payload["outcome"],
        "resultExcerpt":context::clip(payload["result"].as_str().unwrap_or(""),180),
        "nextActionExcerpt":context::clip(payload["nextAction"].as_str().unwrap_or(""),140)})))
}
fn current(c:&Connection,p:&str,n:&str)->Result<Value>{
    let mut v=slot(c,p,n)?;
    let conv=s(&v,"conversationId")?;
    let data=c.query_row("SELECT provider,link,predecessor_id,created_at FROM chat_conversations WHERE project_id=? AND slot_id=? AND id=?",
        params![p,n,conv],|r|Ok(json!({"provider":r.get::<_,String>(0)?,"link":r.get::<_,String>(1)?,"predecessorId":r.get::<_,Option<String>>(2)?,"createdAt":r.get::<_,String>(3)?})))?;
    let assignment=event(c,p,v["assignmentId"].as_str())?;let delivery=event(c,p,v["deliveryId"].as_str())?;
    let mut linked=Vec::new();
    if let Some(ids)=assignment["payload"]["workIds"].as_array(){
        for n in ids { if let Some(n)=n.as_str(){let w=work(c,p,n)?;linked.push(json!({"id":w["id"],"workId":w["workId"],"title":w["title"],"status":w["status"]}));} }
    }
    v["conversation"]=data;v["currentAssignment"]=assignment;v["latestDelivery"]=delivery;v["linkedWorkItems"]=json!(linked);Ok(v)
}
// A replacement creates one Handoff on the new conversation. The note travels
// with that snapshot, including a handoff while free, never with a later job.
pub(super) fn handoff_note(c: &Connection, slot: &Value) -> Result<Value> {
    let source = c.query_row(
        "SELECT e.id,e.conversation_id,e.kind,e.payload,e.at,v.predecessor_id
         FROM chat_conversations v JOIN chat_events e
           ON e.project_id=v.project_id AND e.slot_id=v.slot_id AND e.conversation_id=v.id
         WHERE v.project_id=? AND v.slot_id=? AND v.id=? AND v.archived_at IS NULL
           AND v.predecessor_id IS NOT NULL AND e.kind='Handoff'",
        params![id(slot,"projectId")?,id(slot,"id")?,id(slot,"conversationId")?],
        |r| Ok((event_row(r)?, r.get::<_,String>(5)?)),
    ).optional()?;
    if let Some((event, predecessor)) = source {
        let data = &event["payload"];
        if data["predecessorId"] == predecessor
            && data.get("assignmentId") == slot.get("assignmentId")
            && data.get("deliveryId") == slot.get("deliveryId")
        {
            if let Some(text) = data["note"].as_str() { return Ok(json!(text)); }
        }
    }
    Ok(Value::Null)
}

pub(super) fn bound_slot(c:&Connection,p:&str,n:&str,conv:&str)->Result<Value>{
    let v=slot(c,p,n)?;
    ensure!(v["conversationId"]==conv,"Worker conversation replaced; revoke this grant and create one for the successor");
    Ok(v)
}
pub(super) fn assigned(c:&Connection,p:&str,n:&str,work_id:&str)->Result<bool>{let v=slot(c,p,n)?;let assignment=event(c,p,v["assignmentId"].as_str())?;Ok(assignment["payload"]["workIds"].as_array().is_some_and(|ids|ids.iter().any(|id|id==work_id)))}
fn add_event(tx:&Transaction<'_>,p:&str,n:&str,conv:&str,kind:&str,payload:Value)->Result<String>{
    let e=Uuid::new_v4().to_string();
    tx.execute(&format!("INSERT INTO chat_events VALUES(?,?,?,?,?,?,{NOW})"),params![e,p,n,conv,kind,payload.to_string()])?;
    Ok(e)
}
fn add_conversation(tx:&Transaction<'_>,p:&str,n:&str,conv:&str,provider:&str,link:&str,previous:Option<&str>)->Result<()>{
    tx.execute(&format!("INSERT INTO chat_conversations(id,project_id,slot_id,provider,link,predecessor_id,created_at) VALUES(?,?,?,?,?,?,{NOW})"),
        params![conv,p,n,provider,link,previous])?;Ok(())
}
pub(super) const WORK_FIELDS: [&str; 8] = ["title","objective","status","nextAction","owner","area","priority","links"];

pub(super) fn work_save(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let n=id(a,"id")?;
    // Fill omitted update fields after the retry receipt check, in the same transaction.
    let mut merged;
    let a = if !a["revision"].is_null() && WORK_FIELDS.iter().any(|key| a.get(*key).is_none()) {
        ensure!(WORK_FIELDS.iter().any(|key| a.get(*key).is_some()),"Supply a work item field to update");
        let mut current=work(tx,p,n).context("Work item changed; reload")?;
        merged=a.clone();
        for key in WORK_FIELDS {
            if a.get(key).is_none() { merged[key]=current[key].take(); }
        }
        &merged
    } else { a };
    let title=field(a,"title",512,true)?.trim();let objective=field(a,"objective",4096,false)?;
    let status=s(a,"status")?;ensure!(["Open","In progress","Done","Archived"].contains(&status),"Invalid work status");
    let next=field(a,"nextAction",4096,false)?;let owner=field(a,"owner",256,false)?;let area=field(a,"area",256,false)?;
    let priority=s(a,"priority")?;ensure!(["Low","Normal","High","Urgent"].contains(&priority),"Invalid priority");
    let links=field(a,"links",4096,false)?;
    if a.get("revision").map_or(true,Value::is_null){
        let number:i64=tx.query_row("SELECT COALESCE(max(number),0)+1 FROM work_items WHERE project_id=?",[p],|r|r.get(0))?;
        tx.execute(&format!("INSERT INTO work_items(id,project_id,number,title,objective,status,next_action,owner,area,priority,links,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,{NOW})"),
            params![n,p,number,title,objective,status,next,owner,area,priority,links])?;
    }else{
        let expected = rev(a)?;
        let changed = tx.execute(&format!("UPDATE work_items SET title=?1,objective=?2,status=?3,next_action=?4,
            owner=?5,area=?6,priority=?7,links=?8,revision=revision+1,updated_at={NOW}
            WHERE project_id=?9 AND id=?10 AND revision=?11
              AND (title IS NOT ?1 OR objective IS NOT ?2 OR status IS NOT ?3 OR next_action IS NOT ?4
                OR owner IS NOT ?5 OR area IS NOT ?6 OR priority IS NOT ?7 OR links IS NOT ?8)"),
            params![title,objective,status,next,owner,area,priority,links,p,n,expected])?;
        if changed == 0 {
            let current = work(tx,p,n).context("Work item changed; reload")?;
            ensure!(rev(&current)? == expected, "Work item changed; reload");
            return Ok(current);
        }
    }
    let v=work(tx,p,n)?;log(tx,p,n,"work.saved",s(&v,"revision")?)?;Ok(v)
}
fn chat_create(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let n=id(a,"id")?;let label=field(a,"label",256,true)?;let role=field(a,"role",256,true)?;let area=field(a,"area",256,false)?;
    let provider=field(a,"provider",128,false)?;let link=field(a,"link",2048,false)?;
    let conv=Uuid::new_v4().to_string();
    tx.execute(&format!("INSERT INTO chat_slots(id,project_id,label,role,area,availability,conversation_id,updated_at) VALUES(?,?,?,?,?,'Free',?,{NOW})"),
      params![n,p,label,role,area,conv])?;
    add_conversation(tx,p,n,&conv,provider,link,None)?;
    add_event(tx,p,n,&conv,"Created",json!({"label":label,"role":role,"area":area}))?;
    log(tx,p,n,"chat.created","1")?;current(tx,p,n)
}
pub(super) fn chat_action(tx:&Transaction<'_>,p:&str,m:&str,a:&Value)->Result<Value>{
    let n=id(a,"id")?;let conv=id(a,"conversationId")?;let expected=rev(a)?;
    let v=slot(tx,p,n)?;
    ensure!(v["conversationId"]==conv&&s(&v,"revision")?.parse::<i64>()?==expected,"Chat changed or conversation replaced; reload");
    let state=s(&v,"availability")?;
    let mut new_state=state.to_string();let mut new_conv=conv.to_string();
    let mut assignment=v["assignmentId"].as_str().map(str::to_string);
    let mut delivery=v["deliveryId"].as_str().map(str::to_string);
    match m {
      "chat.update"=>{
        let label=field(a,"label",256,true)?;let role=field(a,"role",256,true)?;let area=field(a,"area",256,false)?;
        if v["label"] == label && v["role"] == role && v["area"] == area {
            return current(tx,p,n);
        }
        tx.execute("UPDATE chat_slots SET label=?,role=?,area=? WHERE project_id=? AND id=?",params![label,role,area,p,n])?;
        add_event(tx,p,n,conv,"Updated",json!({"label":label,"role":role,"area":area}))?;
      },
      "chat.reserve"=>{
        ensure!(state=="Free","Only a free slot can be reserved");
        let ids=a.get("workIds").and_then(Value::as_array).ok_or_else(||anyhow!("Work IDs required"))?;
        ensure!(!ids.is_empty()&&ids.len()<=16,"Select one to sixteen work items");
        let mut unique=std::collections::HashSet::new();
        for x in ids {let w=x.as_str().ok_or_else(||anyhow!("Invalid work ID"))?;
          ensure!(unique.insert(w),"Duplicate work ID");ensure!(work(tx,p,w)?["status"]!="Archived","Work item is archived");}
        let brief=field(a,"brief",4096,true)?;
        assignment=Some(add_event(tx,p,n,conv,"Assignment",json!({"workIds":ids,"brief":brief}))?);new_state="Reserved".into();
      },
      "chat.start"=>{
        ensure!(state=="Reserved","Only a reserved slot can start");
        add_event(tx,p,n,conv,"Started",json!({"assignmentId":assignment}))?;new_state="Busy".into();
      },
      "chat.finish"|"chat.interrupt"=>{
        ensure!(state=="Reserved"||state=="Busy","No active assignment");
        let outcome=if m=="chat.interrupt"{"Interrupted"}else{s(a,"outcome")?};
        ensure!(["Completed","Partial","Failed","Interrupted"].contains(&outcome),"Invalid delivery outcome");
        let result=field(a,"result",4096,true)?;let next=field(a,"nextAction",4096,false)?;
        let links=field(a,"links",4096,false)?;
        delivery=Some(add_event(tx,p,n,conv,"Delivery",json!({"assignmentId":assignment,"outcome":outcome,"result":result,"nextAction":next,"links":links}))?);
        assignment=None;new_state="Free".into();
      },
      "chat.handoff"=>{
        let provider=field(a,"provider",128,false)?;let link=field(a,"link",2048,false)?;let note=field(a,"note",4096,true)?;
        new_conv=Uuid::new_v4().to_string();
        tx.execute(&format!("UPDATE chat_conversations SET archived_at={NOW} WHERE project_id=? AND id=?"),params![p,conv])?;
        add_conversation(tx,p,n,&new_conv,provider,link,Some(conv))?;
        add_event(tx,p,n,&new_conv,"Handoff",json!({"predecessorId":conv,"assignmentId":assignment,"deliveryId":delivery,"note":note}))?;
      },
      "chat.suspend"=>{ensure!(state=="Free","Finish or interrupt the assignment first");new_state="Suspended".into();add_event(tx,p,n,conv,"Suspended",json!({}))?;},
      "chat.resume"=>{ensure!(state=="Suspended","Slot is not suspended");new_state="Free".into();add_event(tx,p,n,conv,"Resumed",json!({}))?;},
      _=>bail!("Unknown chat operation")
    }
    ensure!(tx.execute(&format!("UPDATE chat_slots SET availability=?,conversation_id=?,assignment_id=?,delivery_id=?,revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=? AND revision=? AND conversation_id=?"),
      params![new_state,new_conv,assignment,delivery,p,n,expected,conv])?==1,"Chat changed; reload");
    let v=current(tx,p,n)?;log(tx,p,n,m,s(&v,"revision")?)?;Ok(v)
}
// Work excerpts omit fields, and slot detail also contains live titles from
// other records. Bind only the complete snapshot owned by this revision.
fn revision_pin(c: &Connection, record: &Value) -> Result<String> {
    use sha2::{Digest,Sha256};
    let project = id(record,"projectId")?;
    let epoch: String = c.prepare_cached("SELECT hex(ai_epoch) FROM projects WHERE id=?")?
        .query_row([project], |row| row.get(0))?;
    let fields = if record["workId"].is_string() {
        WORK_FIELDS
    } else {
        // Assignment and delivery IDs refer to immutable events.
        ["label","role","area","availability","conversationId","assignmentId","deliveryId","updatedAt"]
    };
    let identity = (epoch,project,id(record,"id")?,s(record,"revision")?,&record["workId"],
        fields.map(|field| &record[field]));
    let digest = Sha256::digest(serde_json::to_vec(&identity)?);
    Ok(format!("{digest:x}")[..24].to_owned())
}

fn check_pin(expected: &Value, actual: &str) -> Result<()> {
    ensure!(expected == actual, "Work or chat changed in this workspace. Retrieve the current record before continuing");
    Ok(())
}

pub(super) fn observe(c: &Connection, a: &Value, record: &Value, out: &mut Value, worker: bool) -> Result<()> {
    if a["trackRevisions"] != true { return Ok(()); }
    let pin = revision_pin(c,record)?;
    if let Some(expected) = a.get("revisionPin") { check_pin(expected,&pin)?; }
    annotate(out,record,pin,worker);
    Ok(())
}

fn annotate(out: &mut Value, record: &Value, pin: String, worker: bool) {
    out["revisionPin"] = json!(pin);
    if record["workId"].is_string() {
        out["revisionAlias"] = record["workId"].clone();
    } else if worker {
        out["revisionAlias"] = json!("@current");
    }
}

// Keep bridge metadata out of the replay identity and stored receipt.
pub(super) fn coordinated(c: &mut Connection, m: &str, args: &Value, request: &Value, receipt: impl FnOnce(&Value) -> Value) -> Result<Value> {
    let record = mutation(c,id(args,"projectId")?,m,args,request.get("revisionPin"))?;
    let mut out = receipt(&record);
    if request["trackRevisions"] == true {
        annotate(&mut out,&record,revision_pin(c,&record)?,matches!(m,"chat.start"|"chat.finish"));
    }
    Ok(out)
}

fn mutation(c:&mut Connection,p:&str,m:&str,a:&Value,expected:Option<&Value>)->Result<Value>{
    let request=id(a,"requestId")?;let arguments=a.to_string();let tx=c.transaction()?;get_project(&tx,p)?;
    let previous:Option<(String,String,String)>=tx.query_row("SELECT method,arguments,response FROM collaboration_requests WHERE project_id=? AND request_id=?",
        params![p,request],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
    if let Some((method,args,response))=previous{ensure!(method==m&&args==arguments,"Request ID already used with different arguments");return Ok(serde_json::from_str(&response)?);}
    if let Some(pin) = expected {
        let n = id(a,"id")?;
        let current = if m=="work.save" { work(&tx,p,n)? } else { slot(&tx,p,n)? };
        check_pin(pin,&revision_pin(&tx,&current)?)?;
    }
    let value=match m{"work.save"=>work_save(&tx,p,a)?,"chat.create"=>chat_create(&tx,p,a)?,_=>chat_action(&tx,p,m,a)?};
    execution::legacy(&tx,p,m,a,&value)?;
    tx.execute("INSERT INTO collaboration_requests VALUES(?,?,?,?,?)",params![p,request,m,arguments,value.to_string()])?;
    tx.commit()?;Ok(value)
}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    match m{
      "work.summary"=>{get_project(c,p)?;let mut counts=json!({"Open":0,"In progress":0,"Done":0,"Archived":0});let mut st=c.prepare("SELECT status,count(*) FROM work_items WHERE project_id=? GROUP BY status")?;let rows=st.query_map([p],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;for (status,n) in rows{counts[&status]=json!(n);}Ok(json!({"counts":counts}))},
      "work.list"=>{get_project(c,p)?;let(l,o)=page(a);let q=a.get("query").and_then(Value::as_str).unwrap_or("");ensure!(q.len()<=512,"Search too long");let status=a.get("status").and_then(Value::as_str).unwrap_or("");ensure!(["","Open","In progress","Done","Archived"].contains(&status),"Invalid work status filter");
        let q=super::fold_search_text(q);
        let mut st=c.prepare(&format!("SELECT {WORK} FROM work_items WHERE project_id=?1 AND (?3='' OR status=?3) {} LIMIT ?4 OFFSET ?5",work_search(&q)))?;
        let rows=st.query_map(params![p,q,status,l+1,o],work_row)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(paged(rows,l,o))},
      "work.get"=>work(c,p,id(a,"id")?),
      "chat.list"=>{get_project(c,p)?;let(l,o)=page(a);let filter=a.get("availability").and_then(Value::as_str).unwrap_or("");
        ensure!(["","Free","Reserved","Busy","Suspended"].contains(&filter),"Invalid availability");
        let query=a.get("query").and_then(Value::as_str).unwrap_or("");
        ensure!(query.len()<=512,"Search too long");
        let mut st=c.prepare(&format!("SELECT {SLOT} FROM chat_slots WHERE project_id=?1
          AND (?2='' OR availability=?2)
          AND (?3='' OR search_text_contains(label||' '||role||' '||area,?3))
          ORDER BY label,id LIMIT ?4 OFFSET ?5"))?;
        let rows=st.query_map(params![p,filter,super::fold_search_text(query),l+1,o],slot_row)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(paged(rows,l,o))},
      "chat.get"=>current(c,p,id(a,"id")?),
      "chat.history"=>{let n=id(a,"id")?;slot(c,p,n)?;let(l,o)=page(a);
        let mut st=c.prepare("SELECT id,conversation_id,kind,payload,at FROM chat_events WHERE project_id=? AND slot_id=? ORDER BY rowid DESC LIMIT ? OFFSET ?")?;
        let rows=st.query_map(params![p,n,l+1,o],event_row)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(paged(rows,l,o))},
      "work.save"|"chat.create"|"chat.update"|"chat.reserve"|"chat.start"|"chat.finish"|"chat.interrupt"|"chat.handoff"|"chat.suspend"|"chat.resume"=>mutation(c,p,m,a,None),
      _=>bail!("Unknown collaboration operation")
    }
}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    // Stream each collection rather than constructing an unbounded snapshot.
    fn array(c:&Connection,p:&str,out:&mut impl Write,name:&str,query:&str,row:fn(&Row<'_>)->rusqlite::Result<Value>)->Result<()>{
        write!(out,",\"{}\":[",name)?;let mut st=c.prepare(query)?;let mut rows=st.query([p])?;let mut first=true;
        while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;serde_json::to_writer(&mut *out,&row(r)?)?;}write!(out,"]")?;Ok(())
    }
    array(c,p,out,"workItems",&format!("SELECT {WORK} FROM work_items WHERE project_id=? ORDER BY number"),work_row)?;
    array(c,p,out,"chatSlots",&format!("SELECT {SLOT} FROM chat_slots WHERE project_id=? ORDER BY id"),slot_row)?;
    array(c,p,out,"chatConversations","SELECT id,slot_id,provider,link,predecessor_id,created_at,archived_at FROM chat_conversations WHERE project_id=? ORDER BY id",|r|Ok(json!({"id":r.get::<_,String>(0)?,"slotId":r.get::<_,String>(1)?,"provider":r.get::<_,String>(2)?,"link":r.get::<_,String>(3)?,"predecessorId":r.get::<_,Option<String>>(4)?,"createdAt":r.get::<_,String>(5)?,"archivedAt":r.get::<_,Option<String>>(6)?})))?;
    array(c,p,out,"chatEvents","SELECT id,conversation_id,kind,payload,at,slot_id FROM chat_events WHERE project_id=? ORDER BY rowid",|r|{let mut v=event_row(r)?;v["slotId"]=json!(r.get::<_,String>(5)?);Ok(v)})?;
    Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    fn project(c:&mut Connection,name:&str)->String{super::super::dispatch(c,"project.create",&json!({"name":name})).unwrap()["id"].as_str().unwrap().to_string()}
    fn uid()->String{Uuid::new_v4().to_string()}
    fn add_work(c:&mut Connection,p:&str)->Value{dispatch(c,"work.save",&json!({"projectId":p,"requestId":uid(),"id":uid(),"title":"Build renderer","objective":"Wire UI","status":"Open","nextAction":"Implement","owner":"","area":"UI","priority":"Normal","links":""})).unwrap()}
    fn add_chat(c:&mut Connection,p:&str,label:&str)->Value{dispatch(c,"chat.create",&json!({"projectId":p,"requestId":uid(),"id":uid(),"label":label,"role":"Development","area":"UI","provider":"ChatGPT","link":""})).unwrap()}
    fn args(p:&str,v:&Value)->Value{json!({"projectId":p,"requestId":uid(),"id":v["id"],"conversationId":v["conversationId"],"revision":v["revision"]})}
    #[test]
    fn work_uuid_reads_follow_search_without_crossing_assignments_or_projects() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c, "Terminal");
        let other = project(c, "Freight");
        let lower = "ac100001-2fe2-491c-a111-123456abcdef";
        let upper = lower.to_ascii_uppercase();
        let mixed = lower.replacen('a', "A", 1);
        let create = |c: &mut Connection, id: &str| dispatch(c, "work.save", &json!({
            "projectId":p,"requestId":uid(),"id":id,"title":"Review","objective":"","owner":"",
            "area":"","nextAction":"Visit platform","links":"","status":"Open","priority":"Normal"
        }));
        create(c, lower)?;
        let slot = add_chat(c, &p, "Planner");
        let mut reserve = args(&p, &slot);
        reserve["workIds"] = json!([lower]);
        reserve["brief"] = json!("Check route");
        dispatch(c, "chat.reserve", &reserve)?;
        let read = |id: &str| json!({"projectId":p,"id":id});
        let worker = slot["id"].as_str();
        let found = dispatch(c, "work.list", &json!({"projectId":p,"query":upper}))?;
        assert_eq!(found["items"][0]["id"], lower);
        assert_eq!(crate::dispatch(c, "shared.work.get", &read(&upper))?["record"]["id"], lower);
        assert_eq!(work_read_id(c, &p, &read(&upper), worker)?, lower);
        assert!(work_read_id(c, &other, &read(&upper), None).is_err());

        // Case variants can already coexist. Prefer exact identifiers and
        // reject ambiguous spellings instead of authorizing a different item.
        create(c, &upper)?;
        assert_eq!(work_read_id(c, &p, &read(&upper), None)?, upper);
        assert!(work_read_id(c, &p, &read(&upper), worker).is_err());
        assert_eq!(work_read_id(c, &p, &read(lower), worker)?, lower);
        assert!(work_read_id(c, &p, &read(&mixed), None).is_err());
        assert!(work_read_id(c, &p, &read(&mixed), worker).is_err());
        Ok(())
    }

    #[test]
    fn handoff_search_keeps_direct_ids_ahead_of_mentions_and_filters_before_paging() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Dispatch");
        let target = uid();
        let reference = uid();
        let mut save = |id: &str, status, action: &str| dispatch(&mut c, "work.save", &json!({
            "projectId":p,"requestId":uid(),"id":id,"title":"Platform access","objective":"",
            "nextAction":action,"owner":"Élodie Martin","area":"","status":status,
            "priority":"Normal","links":format!("Checkpoint {reference}")
        })).unwrap();
        let first = save(&uid(), "Archived", &format!("Review W-0002 and {target}"));
        save(&target, "Open", "Confirm the dépôt");

        for query in ["W-0002", &target.to_ascii_uppercase()] {
            let mut input = json!({"projectId":p,"query":query,"limit":1});
            let page = dispatch(&mut c, "work.list", &input).unwrap();
            assert_eq!(page["items"][0]["id"], target);
            assert_eq!(page["nextOffset"], 1);
            input["offset"] = page["nextOffset"].clone();
            let next = dispatch(&mut c, "work.list", &input).unwrap();
            assert_eq!(next["items"][0]["id"], first["id"]);
            assert!(next["nextOffset"].is_null());
        }
        for query in ["Elodie Martin", "DEPOT", &reference, "w-0002", &target] {
            let input = json!({"projectId":p,"query":query,"status":"Open","targetKind":"work","limit":1});
            for method in ["shared.work.list", "architecture.target.search"] {
                let page = crate::dispatch(&mut c, method, &input).unwrap();
                assert_eq!(page["items"][0]["id"], target);
                assert!(page["nextOffset"].is_null());
            }
        }
    }

    #[test]
    fn work_list_folds_accents_before_status_filters_and_paging() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Primary");
        let other = project(&mut c, "Other");
        let mut save = |project, title, status| dispatch(&mut c, "work.save", &json!({
            "projectId":project,"requestId":uid(),"id":uid(),"title":title,"objective":"",
            "nextAction":"","owner":"","area":"","status":status,"priority":"Normal","links":""
        })).unwrap();
        let first = save(&p, "ÉQUIPE opérationnelle", "Open");
        let second = save(&p, "E\u{301}QUIPE architecture", "Archived");
        save(&other, "ÉQUIPE autre projet", "Open");

        for query in ["ÉQUIPE", "équipe", "equipe"] {
            let input = json!({"projectId":p,"query":query,"limit":1});
            let page = dispatch(&mut c, "work.list", &input).unwrap();
            assert_eq!(page["items"][0]["id"], first["id"]);
            assert_eq!(page["nextOffset"], 1);
            let mut next = input.clone();
            next["offset"] = page["nextOffset"].clone();
            let page = dispatch(&mut c, "work.list", &next).unwrap();
            assert_eq!(page["items"][0]["id"], second["id"]);
            assert!(page["nextOffset"].is_null());

            let mut open = input;
            open["status"] = json!("Open");
            let page = crate::dispatch(&mut c, "shared.work.list", &open).unwrap();
            assert_eq!(page["items"][0]["id"], first["id"]);
            assert!(page["nextOffset"].is_null());
        }
        let work_id = first["workId"].as_str().unwrap().to_ascii_lowercase();
        let match_id = dispatch(&mut c, "work.list", &json!({"projectId":p,"query":work_id})).unwrap();
        assert_eq!(match_id["items"][0]["id"], first["id"]);
        assert_eq!(match_id["items"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn chat_list_combines_search_availability_and_project_before_paging() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Primary");
        let other = project(&mut c, "Other");
        let alpha = add_chat(&mut c, &p, "Alpha WÓRKER");
        let beta = add_chat(&mut c, &p, "Beta WO\u{301}RKER");
        let coder = add_chat(&mut c, &p, "Coder");
        add_chat(&mut c, &other, "Hidden worker");
        dispatch(&mut c, "chat.suspend", &args(&p, &coder)).unwrap();

        let mut input = json!({"projectId":p,"query":"WORKER","availability":"Free","limit":1});
        let first = dispatch(&mut c, "chat.list", &input).unwrap();
        assert_eq!(first["items"][0]["id"], alpha["id"]);
        assert_eq!(first["nextOffset"], 1);
        input["offset"] = first["nextOffset"].clone();
        let second = dispatch(&mut c, "chat.list", &input).unwrap();
        assert_eq!(second["items"][0]["id"], beta["id"]);
        assert!(second["nextOffset"].is_null());
        input["offset"] = json!(0);
        input["query"] = json!("coder");
        assert_eq!(crate::dispatch(&mut c, "shared.chat.list", &input).unwrap()["items"], json!([]));
        input["availability"] = json!("Suspended");
        assert_eq!(dispatch(&mut c, "chat.list", &input).unwrap()["items"][0]["id"], coder["id"]);
        input["query"] = json!("hidden worker");
        input["availability"] = json!("");
        assert_eq!(dispatch(&mut c, "chat.list", &input).unwrap()["items"], json!([]));
        input["query"] = json!("Development");
        assert_eq!(dispatch(&mut c, "chat.list", &input).unwrap()["items"][0]["id"], alpha["id"]);
    }
    #[test]
    fn unchanged_work_item_save_keeps_revision_and_idempotent_receipt() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Primary");
        let initial = add_work(&mut c, &p);
        let id = initial["id"].as_str().unwrap();
        let mut no_op = initial.clone();
        no_op["title"] = json!("  Build renderer  ");
        no_op["requestId"] = json!(uid());
        let seq = |db: &Connection| db.query_row("SELECT seq FROM projects WHERE id=?1", [&p], |row| row.get::<_, i64>(0)).unwrap();
        let initial_seq = seq(&c);

        assert_eq!(dispatch(&mut c, "work.save", &no_op).unwrap(), initial);
        assert_eq!(seq(&c), initial_seq);

        let mut changed = no_op.clone();
        changed["requestId"] = json!(uid());
        changed["nextAction"] = json!("Verify the preview");
        let updated = dispatch(&mut c, "work.save", &changed).unwrap();
        assert_eq!(updated["revision"], "2");
        assert_eq!(seq(&c), initial_seq + 1);

        assert_eq!(dispatch(&mut c, "work.save", &no_op).unwrap(), initial);
        assert_eq!(work(&c, &p, id).unwrap(), updated);
        no_op["requestId"] = json!(uid());
        assert!(dispatch(&mut c, "work.save", &no_op).is_err());
    }

    #[test]
    fn unchanged_slot_save_preserves_the_pending_worker_revision() {
        let c = &mut init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(c, "Coordinator");
        let work = add_work(c, &p);
        let slot = add_chat(c, &p, "Preview worker");
        let mut reserve = args(&p, &slot);
        reserve["workIds"] = json!([work["id"]]);
        reserve["brief"] = json!("Collect preview evidence");
        let reserved = dispatch(c, "chat.reserve", &reserve).unwrap();

        let mut edit = args(&p, &reserved);
        for key in ["label","role","area"] {
            edit[key] = reserved[key].clone();
        }
        assert_eq!(dispatch(c, "chat.update", &edit).unwrap(), reserved);
        assert_eq!(dispatch(c, "chat.update", &edit).unwrap(), reserved);

        let started = dispatch(c, "chat.start", &args(&p, &reserved)).unwrap();
        assert_eq!(started["availability"], "Busy");
        assert_eq!(started["revision"], "3");
        let history = dispatch(c, "chat.history", &json!({"projectId":p,"id":slot["id"]})).unwrap();
        let kinds = history["items"].as_array().unwrap().iter()
            .map(|event| event["kind"].as_str().unwrap()).collect::<Vec<_>>();
        assert_eq!(kinds, ["Started","Assignment","Created"]);
    }

    #[test]fn work_and_chat_atomic_continuity(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");let q=project(&mut c,"Two");
        let w=add_work(&mut c,&p);let a=add_chat(&mut c,&p,"UI");let b=add_chat(&mut c,&p,"Core");
        assert_eq!(w["workId"],"W-0001");assert_ne!(a["id"],b["id"]);
        let mut reserve=args(&p,&a);reserve["workIds"]=json!([w["id"]]);reserve["brief"]=json!("Implement the UI");
        let reserved=dispatch(&mut c,"chat.reserve",&reserve).unwrap();assert_eq!(reserved["availability"],"Reserved");
        assert_eq!(dispatch(&mut c,"chat.reserve",&reserve).unwrap(),reserved);
        reserve["brief"]=json!("different");assert!(dispatch(&mut c,"chat.reserve",&reserve).is_err());
        let mut stale=args(&p,&a);stale["workIds"]=json!([w["id"]]);stale["brief"]=json!("Stale");assert!(dispatch(&mut c,"chat.reserve",&stale).is_err());
        let busy=dispatch(&mut c,"chat.start",&args(&p,&reserved)).unwrap();assert_eq!(busy["availability"],"Busy");
        let mut handoff=args(&p,&busy);handoff["provider"]=json!("ChatGPT");handoff["link"]=json!("");handoff["note"]=json!("Continue same work");
        let successor=dispatch(&mut c,"chat.handoff",&handoff).unwrap();
        assert_eq!(successor["id"],a["id"]);assert_ne!(successor["conversationId"],a["conversationId"]);assert_eq!(successor["assignmentId"],busy["assignmentId"]);
        assert_eq!(successor["currentAssignment"]["payload"]["workIds"][0],w["id"]);
        let mut finish=args(&p,&successor);finish["outcome"]=json!("Partial");finish["result"]=json!("Implemented editor");finish["nextAction"]=json!("Verify selection");finish["links"]=json!("");
        let mut old=finish.clone();old["requestId"]=json!(uid());old["conversationId"]=a["conversationId"].clone();
        assert!(dispatch(&mut c,"chat.finish",&old).is_err());
        let free=dispatch(&mut c,"chat.finish",&finish).unwrap();assert_eq!(free["availability"],"Free");assert!(free["assignmentId"].is_null());
        assert_eq!(free["latestDelivery"]["payload"]["outcome"],"Partial");assert_eq!(work(&c,&p,w["id"].as_str().unwrap()).unwrap()["status"],"Open");
        let detail=last_work_delivery(&c,&p,&free,w["id"].as_str().unwrap()).unwrap().unwrap();
        assert_eq!(detail["nextActionExcerpt"],"Verify selection");
        assert!(last_work_delivery(&c,&p,&free,&uid()).unwrap().is_none());
        let history=dispatch(&mut c,"chat.history",&json!({"projectId":p,"id":a["id"],"limit":20})).unwrap();assert_eq!(history["items"].as_array().unwrap().len(),5);
        assert!(dispatch(&mut c,"chat.get",&json!({"projectId":q,"id":a["id"]})).is_err());
        assert_eq!(dispatch(&mut c,"chat.list",&json!({"projectId":p,"availability":"Free"})).unwrap()["items"].as_array().unwrap().len(),2);
    }
}
