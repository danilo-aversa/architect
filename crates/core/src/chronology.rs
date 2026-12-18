//! Authored decision supersession and editorial chronology. The underlying
//! Knowledge records remain authoritative, including their revision history.
use super::*;

pub(super) fn migrate(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
ALTER TABLE notes ADD COLUMN occurred_on TEXT;
CREATE INDEX notes_chronology ON notes(project_id,kind,archived,occurred_on,id);
CREATE TABLE decision_links(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 predecessor_id TEXT NOT NULL REFERENCES notes(id),successor_id TEXT NOT NULL REFERENCES notes(id),
 predecessor_revision TEXT NOT NULL,successor_revision TEXT NOT NULL,
 rationale TEXT NOT NULL,created_at TEXT NOT NULL,corrected_at TEXT,correction TEXT,
 CHECK(predecessor_id<>successor_id)
);
CREATE UNIQUE INDEX decision_current_successor ON decision_links(project_id,predecessor_id) WHERE corrected_at IS NULL;
CREATE INDEX decision_incoming ON decision_links(project_id,successor_id,created_at,id);
PRAGMA user_version=8;
"#)?;
    tx.commit()?;Ok(())
}
pub(super) fn migrate_event_sources(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch(
        "CREATE TABLE github_event_sources(
            project_id TEXT NOT NULL REFERENCES projects(id),
            note_id TEXT NOT NULL UNIQUE REFERENCES notes(id),
            kind TEXT NOT NULL CHECK(kind IN ('issues','commits')),
            repository_id TEXT NOT NULL,
            external_id TEXT NOT NULL,
            url TEXT NOT NULL,
            PRIMARY KEY(project_id,kind,repository_id,external_id)
        );
        PRAGMA user_version=17;",
    )?;
    tx.commit()?;
    Ok(())
}

pub(super) fn ensure_no_event_source(c: &Connection, project: &str, note: &str) -> Result<()> {
    let sourced: bool = c.query_row(
        "SELECT EXISTS(SELECT 1 FROM github_event_sources WHERE project_id=? AND note_id=?)",
        params![project, note],
        |row| row.get(0),
    )?;
    ensure!(!sourced, "An imported event must retain its Event type");
    Ok(())
}

fn import_github_event(c: &mut Connection, project: &str, input: &Value) -> Result<Value> {
    let kind = s(input, "kind")?;
    let repository = field(input, "repositoryId", 64, true)?;
    let external = field(input, "externalId", 64, true)?;
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let record = github_cache::local_record(&tx, project, input)?;
    let previous: Option<String> = tx.query_row(
        "SELECT note_id FROM github_event_sources WHERE project_id=? AND kind=? AND repository_id=? AND external_id=?",
        params![project, kind, repository, external],
        |row| row.get(0),
    ).optional()?;
    if let Some(note) = previous {
        return Ok(json!({"event":get_note(&tx,project,&note)?,"created":false}));
    }

    let observed_date = s(&record, "updatedAt")?.get(..10).context("GitHub record has no observation date")?;
    let record_kind = s(&record, "kind")?;
    let key = s(&record, "key")?;
    let title = s(&record, "title")?.trim();
    let note_id = Uuid::new_v4().to_string();
    let event = save_note_in(&tx, &json!({
        "id":note_id, "projectId":project,
        "title":if title.is_empty(){record_kind}else{title},
        "kind":"Event", "occurredOn":observed_date, "provenance":"Observed", "visibility":"Local",
        "summary":if kind=="commits"{"GitHub commit observed".to_owned()}else{format!("GitHub {record_kind} #{key} · cached update")},
        "body":""
    }))?;
    tx.execute(
        "INSERT INTO github_event_sources(project_id,note_id,kind,repository_id,external_id,url) VALUES(?,?,?,?,?,?)",
        params![project, note_id, kind, repository, external, s(&record,"url")?],
    )?;
    tx.commit()?;
    Ok(json!({"event":event,"created":true}))
}

pub(super) fn event_date<'a>(a:&'a Value,kind:&str)->Result<Option<&'a str>>{
    if kind!="Event"{return Ok(None);}
    Ok(Some(calendar_day(field(a,"occurredOn",10,true)?)?))
}
pub(super) fn calendar_day(date:&str)->Result<&str>{
    let b=date.as_bytes();
    ensure!(b.len()==10&&b[4]==b'-'&&b[7]==b'-'&&b.iter().enumerate().all(|(i,c)|i==4||i==7||c.is_ascii_digit()),"Event date must be YYYY-MM-DD");
    let y=date[..4].parse::<u32>()?;let m=date[5..7].parse::<u32>()?;let day=date[8..].parse::<u32>()?;
    let max=match m{1|3|5|7|8|10|12=>31,4|6|9|11=>30,2 if y%4==0&&(y%100!=0||y%400==0)=>29,2=>28,_=>0};
    ensure!(y>0&&day>0&&day<=max,"Invalid event date");Ok(date)
}
pub(super) fn ensure_unlinked(c:&Connection,p:&str,n:&str)->Result<()>{
    let linked:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM decision_links WHERE project_id=? AND (predecessor_id=? OR successor_id=?))",params![p,n,n],|r|r.get(0))?;
    ensure!(!linked,"A decision with historical supersession links must retain its Decision type");Ok(())
}
fn decision(c:&Connection,p:&str,n:&str)->Result<Value>{
    let v=get_note(c,p,n)?;ensure!(v["kind"]=="Decision","Record is not a decision");Ok(v)
}
fn link_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"predecessorId":r.get::<_,String>(1)?,"successorId":r.get::<_,String>(2)?,
        "predecessorRevision":r.get::<_,String>(3)?,"successorRevision":r.get::<_,String>(4)?,"rationale":r.get::<_,String>(5)?,
        "createdAt":r.get::<_,String>(6)?,"correctedAt":r.get::<_,Option<String>>(7)?,"correction":r.get::<_,Option<String>>(8)?}))
}
const LINK:&str="id,predecessor_id,successor_id,predecessor_revision,successor_revision,rationale,created_at,corrected_at,correction";
pub(super) fn get_link(c:&Connection,p:&str,i:&str)->Result<Value>{
    c.query_row(&format!("SELECT {LINK} FROM decision_links WHERE project_id=? AND id=?"),params![p,i],link_row).optional()?.ok_or_else(||anyhow!("Decision link not found"))
}
fn links(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let n=id(a,"id")?;decision(c,p,n)?;let(l,o)=page(a);let l=l.min(20);
    let mut st=c.prepare(&format!("SELECT {LINK} FROM decision_links WHERE project_id=? AND (predecessor_id=? OR successor_id=?) ORDER BY corrected_at IS NOT NULL,created_at DESC,id LIMIT ? OFFSET ?"))?;
    let mut items=st.query_map(params![p,n,n,l+1,o],link_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    for v in &mut items{
        let other=if v["predecessorId"]==n{v["successorId"].as_str().unwrap()}else{v["predecessorId"].as_str().unwrap()};
        let target=decision(c,p,other)?;
        v["other"]=json!({"id":target["id"],"title":target["title"],"revision":target["revision"],"archived":target["archived"]});
    }
    let superseded:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM decision_links WHERE project_id=? AND predecessor_id=? AND corrected_at IS NULL)",params![p,n],|r|r.get(0))?;
    let mut result=paged(items,l,o);result["superseded"]=json!(superseded);Ok(result)
}
// Each recursive step applies the current project grant before it can become a predecessor.
fn successor_path(c: &Connection, p: &str, start: &str, a: &Value) -> Result<Value> {
    ensure!(a["offset"].as_u64().unwrap_or(0) == 0, "Continue a successor path from nextFromId");
    let limit = a["limit"].as_u64().unwrap_or(12).clamp(1, 20) as usize;
    let mut statement = c.prepare("WITH RECURSIVE path(id,title,revision,depth) AS (
        SELECT id,title,revision,0 FROM notes
        WHERE project_id=?1 AND id=?2 AND kind='Decision' AND visibility='AI' AND archived=0
        UNION ALL
        SELECT n.id,n.title,n.revision,path.depth+1 FROM path
        JOIN decision_links l ON l.project_id=?1 AND l.predecessor_id=path.id AND l.corrected_at IS NULL
        JOIN notes n ON n.project_id=l.project_id AND n.id=l.successor_id
        WHERE path.depth<?3 AND n.kind='Decision' AND n.visibility='AI' AND n.archived=0
    ) SELECT path.id,path.title,path.revision,(SELECT ai_seq FROM projects WHERE id=?1),
        tip.summary,tip.provenance
      FROM path LEFT JOIN notes tip ON tip.project_id=?1 AND tip.id=path.id
        AND path.depth=(SELECT max(depth) FROM path) AND path.depth>0 AND path.depth<?3
        AND length(CAST(tip.summary AS BLOB)) BETWEEN 1 AND 384
      ORDER BY path.depth")?;
    let mut rows = statement.query(params![p,start,(limit+1) as i64])?;
    let root = rows.next()?.context("Visible decision not found")?;
    let revision = root.get::<_,i64>(2)?.to_string();
    let change_cursor = root.get::<_,i64>(3)?.to_string();
    let mut successors = Vec::new();
    let mut details = None;
    while let Some(row) = rows.next()? {
        let title: String = row.get(1)?;
        successors.push(json!({"id":row.get::<_,String>(0)?,"revision":row.get::<_,i64>(2)?.to_string(),
            "title":context::clip(&title,120)}));
        if let Some(summary) = row.get::<_,Option<String>>(4)? {
            details = Some((summary,row.get::<_,String>(5)?));
        }
    }
    let budget = context::budget(a);
    for count in (0..=limit.min(successors.len())).rev() {
        let more = count < successors.len();
        if count == 0 && more { break; }
        let mut page = json!({"id":start,"revision":revision,"changeCursor":change_cursor,"successors":&successors[..count],
            "nextFromId":if more { &successors[count-1]["id"] } else { &Value::Null }});
        // Add only a complete summary of the last visible successor. Always
        // retain the same number of pointers and the same continuation.
        if let Some((summary,provenance)) = details.take().filter(|_| !more && count > 0) {
            page["successors"][count-1]["summary"] = json!(summary);
            page["successors"][count-1]["provenance"] = json!(provenance);
            if context::fits(&page,budget)? { return Ok(page); }
            page["successors"][count-1] = successors[count-1].clone();
        }
        if context::fits(&page,budget)? { return Ok(page); }
    }
    bail!("Budget too small for successor path")
}
// This projection filters both endpoints before paging. Local-only or archived
// records, their IDs, and the private rationale are never sent to MCP.
pub(super) fn shared_links(c:&Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let n=id(a,"id")?;
    if a["followSuccessors"]==true { return successor_path(c,p,n,a); }
    let current=decision(c,p,n)?;
    ensure!(current["visibility"]=="AI"&&current["archived"]==false,"Visible decision not found");
    let (limit,offset)=page(a);let limit=limit.min(20);
    let mut st=c.prepare("SELECT d.id,d.predecessor_id,d.successor_id,d.created_at,d.corrected_at,o.id,o.title,o.revision
        FROM decision_links d JOIN notes o ON o.project_id=d.project_id AND o.id=CASE WHEN d.predecessor_id=?2 THEN d.successor_id ELSE d.predecessor_id END
        WHERE d.project_id=?1 AND (d.predecessor_id=?2 OR d.successor_id=?2)
        AND o.visibility='AI' AND o.archived=0 AND o.kind='Decision'
        ORDER BY d.corrected_at IS NOT NULL,d.created_at DESC,d.id LIMIT ?3 OFFSET ?4")?;
    let rows=st.query_map(params![p,n,limit+1,offset],|r|{
        let predecessor:String=r.get(1)?;let title:String=r.get(6)?;
        Ok(json!({"id":r.get::<_,String>(0)?,"direction":if predecessor==n{"superseded-by"}else{"supersedes"},
            "createdAt":r.get::<_,String>(3)?,"correctedAt":r.get::<_,Option<String>>(4)?,
            "other":{"id":r.get::<_,String>(5)?,"title":context::clip(&title,160),"revision":r.get::<_,i64>(7)?.to_string()}}))
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    let budget=context::budget(a);let envelope=|items:&Vec<Value>|json!({"projectId":p,"id":n,"items":items,"nextOffset":if items.len()<rows.len(){Some(offset+items.len() as i64)}else{None}});
    let mut out=Vec::new();for row in rows.iter().take(limit as usize){out.push(row.clone());if !context::fits(&envelope(&out),budget)?{out.pop();ensure!(!out.is_empty(),"Budget too small");break;}}
    context::bounded(envelope(&out),budget)
}
// One shared definition for filtered search and its supersededBy projection.
pub(super) const VISIBLE_SUCCESSORS: &str = "SELECT d.project_id,d.predecessor_id,s.id,s.title,s.revision
    FROM decision_links d JOIN notes s ON s.project_id=d.project_id AND s.id=d.successor_id
    WHERE d.corrected_at IS NULL AND s.kind='Decision' AND s.visibility='AI' AND s.archived=0";

/// Attach only an uncorrected link whose successor is itself visible. A
/// missing pointer makes no claim about decisions outside the connection.
pub(super) fn include_successor(c: &Connection, project: &str, item: &mut Value) -> Result<()> {
    if item["kind"] == "Decision" {
        let successor = c.query_row(
            &format!("SELECT id,title,revision FROM ({VISIBLE_SUCCESSORS}) WHERE project_id=? AND predecessor_id=?"),
            params![project,item["id"].as_str()], |row| {
                let title: String = row.get(1)?;
                Ok(json!({"id":row.get::<_,String>(0)?,"title":context::clip(&title,120),
                    "revision":row.get::<_,i64>(2)?.to_string()}))
            }).optional()?;
        if let Some(successor) = successor { item["supersededBy"] = successor; }
    }
    Ok(())
}
fn candidates(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let n=id(a,"id")?;decision(c,p,n)?;let(l,o)=page(a);let l=l.min(30);
    let query = fold_search_text(field(a,"query",1024,false)?.trim());
    let mut st=c.prepare("SELECT id,title,revision FROM notes
        WHERE project_id=?1 AND id<>?2 AND kind='Decision' AND archived=0
        AND (?3='' OR search_text_contains(title||' '||summary,?3))
        ORDER BY title,id LIMIT ?4 OFFSET ?5")?;
    let items=st.query_map(params![p,n,query,l+1,o],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"revision":r.get::<_,i64>(2)?.to_string()})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(paged(items,l,o))
}
fn touch(tx:&Transaction<'_>,p:&str,n:&str,action:&str)->Result<()>{
    tx.execute(&format!("UPDATE notes SET revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=?"),params![p,n])?;
    snapshot(tx,p,n,action)?;Ok(())
}
fn supersede(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let tx=c.transaction()?;
    let value=supersede_in(&tx,p,a)?;
    if a["shareReason"]==true { intelligence::set_shared(&tx,p,"rationale",id(a,"linkId")?,true)?; }
    tx.commit()?;
    Ok(value)
}
pub(crate) fn supersede_in(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"linkId")?;let predecessor=id(a,"id")?;let successor=id(a,"successorId")?;
    let rationale=field(a,"rationale",2048,true)?.trim();
    ensure!(predecessor!=successor,"A decision cannot supersede itself");

    if let Ok(existing)=get_link(tx,p,i){
        ensure!(existing["predecessorId"]==predecessor&&existing["successorId"]==successor&&existing["rationale"]==rationale&&existing["predecessorRevision"]==a["revision"]&&existing["successorRevision"]==a["successorRevision"],"Link ID already used");
        return Ok(existing);
    }
    let before=decision(tx,p,predecessor)?;let after=decision(tx,p,successor)?;
    ensure!(before["archived"]==false&&after["archived"]==false,"Restore archived decisions first");
    ensure!(before["revision"]==a["revision"]&&after["revision"]==a["successorRevision"],"Decision changed; reload both decisions");
    let cycle:bool=tx.query_row("WITH RECURSIVE chain(id) AS (SELECT ?1 UNION SELECT l.successor_id FROM decision_links l JOIN chain c ON l.predecessor_id=c.id WHERE l.project_id=?2 AND l.corrected_at IS NULL) SELECT EXISTS(SELECT 1 FROM chain WHERE id=?3)",params![successor,p,predecessor],|r|r.get(0))?;
    ensure!(!cycle,"Supersession would create a cycle");
    let already:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM decision_links WHERE project_id=? AND predecessor_id=? AND corrected_at IS NULL)",params![p,predecessor],|r|r.get(0))?;
    ensure!(!already,"Decision already has a successor; correct that link first");
    tx.execute(&format!("INSERT INTO decision_links(id,project_id,predecessor_id,successor_id,predecessor_revision,successor_revision,rationale,created_at) VALUES(?,?,?,?,?,?,?,{NOW})"),params![i,p,predecessor,successor,s(&before,"revision")?,s(&after,"revision")?,rationale])?;
    touch(tx,p,predecessor,"decision.superseded")?;touch(tx,p,successor,"decision.successor")?;
    let v=get_link(tx,p,i)?;Ok(v)
}
fn correct(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let tx=c.transaction()?;
    let value=correct_in(&tx,p,a)?;
    if a["shareReason"]==true { intelligence::set_shared(&tx,p,"correction",id(a,"linkId")?,true)?; }
    tx.commit()?;
    Ok(value)
}
pub(crate) fn correct_in(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"linkId")?;let reason=field(a,"correction",2048,true)?.trim();
    let link=get_link(tx,p,i)?;
    if !link["correctedAt"].is_null(){ensure!(link["correction"]==reason,"Link already corrected");return Ok(link);}
    let before=s(&link,"predecessorId")?;let after=s(&link,"successorId")?;
    tx.execute(&format!("UPDATE decision_links SET corrected_at={NOW},correction=? WHERE project_id=? AND id=? AND corrected_at IS NULL"),params![reason,p,i])?;
    touch(tx,p,before,"decision.link.corrected")?;touch(tx,p,after,"decision.link.corrected")?;
    let v=get_link(tx,p,i)?;Ok(v)
}
fn timeline(c:&Connection,p:&str,a:&Value)->Result<Value>{
    get_project(c,p)?;let(l,o)=page(a);let l=l.min(30);
    let archived=a.get("archived").and_then(Value::as_bool).unwrap_or(false);
    let kind=a.get("recordKind").map(|_|field(a,"recordKind",32,false)).transpose()?.unwrap_or("");
    ensure!(["","Decision","Event"].contains(&kind),"Invalid chronology record kind");
    let query=fold_search_text(a.get("query").map(|_|field(a,"query",512,false)).transpose()?.unwrap_or("").trim());
    // Event dates are authored; decisions are ordered by their first saved revision.
    // These are not inferred milestones or raw repository events.
    let mut st=c.prepare("SELECT n.id,n.title,n.kind,n.summary,n.provenance,n.archived,
        CASE WHEN n.kind='Event' THEN n.occurred_on ELSE substr(json_extract(h.snapshot,'$.updatedAt'),1,10) END AS event_day,
        EXISTS(SELECT 1 FROM decision_links d WHERE d.project_id=n.project_id AND d.predecessor_id=n.id AND d.corrected_at IS NULL),
        source.url
        FROM notes n LEFT JOIN note_history h ON h.project_id=n.project_id AND h.note_id=n.id AND h.revision=1
        LEFT JOIN github_event_sources source ON source.note_id=n.id AND source.project_id=n.project_id
        WHERE n.project_id=?1 AND n.kind IN ('Decision','Event') AND n.archived=?2
        AND (?3='' OR n.kind=?3)
        AND (?4='' OR search_text_contains(n.title||' '||n.summary,?4))
        ORDER BY event_day DESC,n.id LIMIT ?5 OFFSET ?6")?;
    let items=st.query_map(params![p,archived,kind,query,l+1,o],|r|Ok(json!({"id":r.get::<_,String>(0)?,"title":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"summary":r.get::<_,String>(3)?,"provenance":r.get::<_,String>(4)?,"archived":r.get::<_,bool>(5)?,"date":r.get::<_,Option<String>>(6)?,"superseded":r.get::<_,bool>(7)?,"sourceUrl":r.get::<_,Option<String>>(8)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(paged(items,l,o))
}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    match m{"decision.links"=>links(c,p,a),"decision.candidates"=>candidates(c,p,a),"decision.supersede"=>supersede(c,p,a),"decision.correct"=>correct(c,p,a),"chronology.list"=>timeline(c,p,a),"chronology.github.import"=>import_github_event(c,p,a),_=>bail!("Unknown chronology operation")}
}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    write!(out,",\"decisionLinks\":[")?;
    let mut st=c.prepare(&format!("SELECT {LINK} FROM decision_links WHERE project_id=? ORDER BY created_at,id"))?;
    let mut rows=st.query([p])?;let mut first=true;
    while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;serde_json::to_writer(&mut *out,&link_row(r)?)?;}
    write!(out,"],\"githubEventSources\":[")?;
    let mut statement = c.prepare(
        "SELECT note_id,kind,repository_id,external_id,url FROM github_event_sources WHERE project_id=? ORDER BY note_id",
    )?;
    let mut rows = statement.query([p])?;
    let mut first = true;
    while let Some(row) = rows.next()? {
        if !first { write!(out,",")?; }
        first = false;
        serde_json::to_writer(&mut *out, &json!({
            "noteId": row.get::<_,String>(0)?,
            "kind": row.get::<_,String>(1)?,
            "repositoryId": row.get::<_,String>(2)?,
            "externalId": row.get::<_,String>(3)?,
            "url": row.get::<_,String>(4)?
        }))?;
    }
    write!(out,"]")?;
    Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    fn uid()->String{Uuid::new_v4().to_string()}
    fn project(c:&mut Connection)->String{super::super::dispatch(c,"project.create",&json!({"name":"Project"})).unwrap()["id"].as_str().unwrap().to_string()}
    fn record(c:&mut Connection,p:&str,kind:&str,date:Value)->Value{
        save_note(c,&json!({"id":uid(),"projectId":p,"title":kind,"kind":kind,"summary":"Summary","body":"Original rationale","provenance":"Declared","visibility":"Local","occurredOn":date})).unwrap()
    }
    #[test]
    fn successor_pages_stop_at_hidden_archived_and_corrected_decisions() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let other = project(&mut c);
        let ids: Vec<_> = (0..26).map(|_| uid()).collect();
        let mut links = Vec::new();
        for (index,id) in ids.iter().enumerate() {
            save_note(&mut c,&json!({"projectId":p,"id":id,"kind":"Decision","title":format!("Policy {index}"),
                "visibility":"AI","summary":format!("Transfer policy {index}"),"body":"Declared policy","provenance":"Declared"})).unwrap();
            if index > 0 {
                let predecessor = &ids[index-1];
                let prior = get_note(&c,&p,predecessor).unwrap();
                let link = uid();
                supersede(&mut c,&p,&json!({"id":predecessor,"revision":prior["revision"],"linkId":link,
                    "successorId":id,"successorRevision":"1","rationale":"Internal editorial text"})).unwrap();
                links.push(link);
            }
        }
        let mut query = json!({"projectId":p,"id":ids[0],"followSuccessors":true,"limit":20,"budgetBytes":1024});
        let initial = shared_links(&c,&query).unwrap();
        assert!(context::fits(&initial,1024).unwrap());
        assert!(!initial["nextFromId"].is_null());
        assert!(!initial.to_string().contains("Transfer policy"));
        let last = shared_links(&c,&json!({"projectId":p,"id":ids[22],"followSuccessors":true,"limit":3})).unwrap();
        assert_eq!(last["nextFromId"],Value::Null);
        assert!(last["successors"][0].get("summary").is_none());
        assert_eq!(last["successors"][2]["summary"],"Transfer policy 25");
        assert_eq!(last["successors"][2]["provenance"],"Declared");
        let tight = shared_links(&c,&json!({"projectId":p,"id":ids[22],"followSuccessors":true,
            "budgetBytes":context::wire_size(&last).unwrap()-1})).unwrap();
        assert_eq!(tight["nextFromId"],Value::Null);
        assert_eq!(tight["successors"][2]["id"],ids[25]);
        assert!(tight["successors"][2].get("summary").is_none());
        assert!(tight["successors"][2].get("provenance").is_none());
        let mut all = Vec::new();
        loop {
            let page = shared_links(&c,&query).unwrap();
            assert_eq!(page["changeCursor"],initial["changeCursor"]);
            let rows = page["successors"].as_array().unwrap();
            all.extend(rows.iter().map(|r| r["id"].as_str().unwrap().to_string()));
            if page["nextFromId"].is_null() { break; }
            assert_eq!(page["nextFromId"],rows.last().unwrap()["id"]);
            query["id"] = page["nextFromId"].clone();
        }
        assert_eq!(all,ids[1..]);
        query["id"]=json!(ids[0]);
        query["projectId"]=json!(other);
        assert!(shared_links(&c,&query).is_err());
        query["projectId"]=json!(p);
        query["offset"]=json!(1);
        assert!(shared_links(&c,&query).is_err());
        query["offset"]=json!(0);
        let mut third=get_note(&c,&p,&ids[2]).unwrap();
        third["visibility"]=json!("Local");
        save_note(&mut c,&third).unwrap();
        let stopped=shared_links(&c,&query).unwrap();
        assert_ne!(stopped["changeCursor"],initial["changeCursor"]);
        assert_eq!(stopped["successors"].as_array().unwrap().len(),1);
        assert_eq!(stopped["successors"][0]["summary"],"Transfer policy 1");
        assert_eq!(stopped["nextFromId"],Value::Null);
        assert!(!stopped.to_string().contains(&ids[2]));
        assert!(!stopped.to_string().contains("Internal editorial text"));
        let mut child_query=query.clone();child_query["id"]=json!(ids[2]);
        assert!(shared_links(&c,&child_query).is_err());
        let mut third=get_note(&c,&p,&ids[2]).unwrap();third["visibility"]=json!("AI");
        let third=save_note(&mut c,&third).unwrap();
        crate::dispatch(&mut c,"note.archive",&third).unwrap();
        assert_eq!(shared_links(&c,&query).unwrap()["successors"],stopped["successors"]);
        correct(&mut c,&p,&json!({"linkId":links[0],"correction":"Wrong predecessor"})).unwrap();
        let corrected=shared_links(&c,&query).unwrap();
        assert_eq!(corrected["successors"],json!([]));
        assert_eq!(corrected["nextFromId"],Value::Null);
    }
    #[test]
    fn github_events_are_local_idempotent_and_portable() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let other = project(&mut c);
        let mut cache = json!({
            "projectId":p,"kind":"issues","page":1,"hasMore":false,
            "repository":{"providerId":"123","fullName":"owner/repo","defaultBranch":"main","private":true},
            "records":[{"key":"7","externalId":"345","kind":"Issue","title":"Observed issue",
                "state":"open","updatedAt":"2026-03-10T12:00:00Z","excerpt":"Private body","author":"owner"}]
        });
        let mut request = json!({"projectId":p,"kind":"issues","key":"7","repositoryId":"123","externalId":"345"});
        let attached = crate::dispatch(&mut c,"github.apply",&cache).unwrap();
        request["projectId"] = json!(other);
        assert!(crate::dispatch(&mut c,"chronology.github.import",&request).is_err());
        request["projectId"] = json!(p);
        request["externalId"] = json!("999");
        assert!(crate::dispatch(&mut c,"chronology.github.import",&request).is_err());
        request["externalId"] = json!("345");

        let saved = crate::dispatch(&mut c,"chronology.github.import",&request).unwrap();
        assert_eq!(saved["created"],true);
        let mut event = saved["event"].clone();
        assert_eq!(event["occurredOn"],"2026-03-10");
        assert_eq!(event["provenance"],"Observed");
        assert_eq!(event["visibility"],"Local");
        assert_eq!(event["body"],"");
        event["title"] = json!("Edited milestone");
        let mut event = save_note(&mut c,&event).unwrap();
        event["kind"] = json!("Note");
        assert!(save_note(&mut c,&event).is_err());
        let archived = crate::dispatch(&mut c,"note.archive",&event).unwrap();

        cache["repository"]["fullName"] = json!("owner/renamed");
        cache["records"][0]["updatedAt"] = json!("2026-04-04T10:00:00Z");
        cache["records"][0]["title"] = json!("Updated on GitHub");
        cache["expectedRevision"] = attached["link"]["revision"].clone();
        let refreshed = crate::dispatch(&mut c,"github.apply",&cache).unwrap();
        let repeat = crate::dispatch(&mut c,"chronology.github.import",&request).unwrap();
        assert_eq!(repeat["created"],false);
        assert_eq!(repeat["event"], archived);

        crate::dispatch(&mut c,"github.detach",&json!({"projectId":p, "revision":refreshed["link"]["revision"]})).unwrap();
        assert!(crate::dispatch(&mut c,"chronology.github.import",&request).is_err());
        let timeline_request = json!({"projectId":p,"archived":true});
        let timeline = crate::dispatch(&mut c,"chronology.list",&timeline_request).unwrap();
        assert_eq!(timeline["items"].as_array().unwrap().len(),1);
        assert_eq!(timeline["items"][0]["title"],"Edited milestone");
        assert_eq!(timeline["items"][0]["sourceUrl"],"https://github.com/owner/repo/issues/7");
        assert_eq!(timeline["items"][0]["id"],archived["id"]);

        let folder = std::env::temp_dir().join(format!("architect-event-test-{}",uid()));
        fs::create_dir(&folder).unwrap();
        let package = folder.join("project.sqlite");
        crate::project_package::export(&c,&p,&package,false).unwrap();
        let mut restored = init(Connection::open_in_memory().unwrap()).unwrap();
        crate::project_package::import(&mut restored,&package).unwrap();
        assert_eq!(crate::dispatch(&mut restored,"chronology.list",&timeline_request).unwrap(),timeline);
        let structured = folder.join("project.json");
        export_project(&restored,&p,&structured,false).unwrap();
        let json_export:Value = serde_json::from_slice(&fs::read(structured).unwrap()).unwrap();
        assert_eq!(json_export["githubEventSources"][0]["externalId"],"345");
        fs::remove_dir_all(&folder).unwrap();
    }

    #[test]fn supersession_correction_scope_and_cycles(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);
        let a=record(&mut c,&p,"Decision",Value::Null);let b=record(&mut c,&p,"Decision",Value::Null);let foreign=record(&mut c,&q,"Decision",Value::Null);
        let mut req=json!({"projectId":p,"id":a["id"],"successorId":foreign["id"],"revision":"1","successorRevision":"1","linkId":uid(),"rationale":"New design"});
        assert!(dispatch(&mut c,"decision.supersede",&req).is_err());req["successorId"]=b["id"].clone();
        let link=dispatch(&mut c,"decision.supersede",&req).unwrap();assert_eq!(dispatch(&mut c,"decision.supersede",&req).unwrap(),link);
        assert_eq!(dispatch(&mut c,"decision.links",&json!({"projectId":p,"id":a["id"]})).unwrap()["superseded"],true);
        let reverse=json!({"projectId":p,"id":b["id"],"successorId":a["id"],"revision":"2","successorRevision":"2","linkId":uid(),"rationale":"Cycle"});
        assert!(dispatch(&mut c,"decision.supersede",&reverse).is_err());
        let mut changed=get_note(&c,&p,a["id"].as_str().unwrap()).unwrap();changed["kind"]=json!("Note");assert!(save_note(&mut c,&changed).is_err());
        dispatch(&mut c,"decision.correct",&json!({"projectId":p,"linkId":link["id"],"correction":"Wrong link"})).unwrap();
        let result=dispatch(&mut c,"decision.links",&json!({"projectId":p,"id":a["id"]})).unwrap();assert_eq!(result["superseded"],false);assert!(!result["items"][0]["correctedAt"].is_null());
        assert_eq!(get_note(&c,&p,a["id"].as_str().unwrap()).unwrap()["body"],"Original rationale");
    }
    #[test]fn shared_decision_links_filter_private_endpoints_and_rationale(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);
        let mut a=record(&mut c,&p,"Decision",Value::Null);let mut b=record(&mut c,&p,"Decision",Value::Null);
        a["visibility"]=json!("AI");a=save_note(&mut c,&a).unwrap();
        let req=json!({"projectId":p,"id":a["id"],"successorId":b["id"],"revision":"2","successorRevision":"1","linkId":uid(),"rationale":"PRIVATE_RATIONALE"});
        dispatch(&mut c,"decision.supersede",&req).unwrap();
        let args=json!({"projectId":p,"id":a["id"],"budgetBytes":1024});
        assert_eq!(shared_links(&c,&args).unwrap()["items"],json!([]));
        assert!(shared_links(&c,&json!({"projectId":p,"id":b["id"]})).is_err());
        assert!(context::dispatch(&mut c,"context.get",&args).unwrap().get("supersededBy").is_none());
        b=get_note(&c,&p,b["id"].as_str().unwrap()).unwrap();b["visibility"]=json!("AI");save_note(&mut c,&b).unwrap();
        let result=shared_links(&c,&args).unwrap();assert_eq!(result["items"][0]["other"]["id"],b["id"]);assert!(!result.to_string().contains("PRIVATE_RATIONALE"));
        for request in [args.clone(),json!({"projectId":p,"id":a["id"],"bodyOffset":0,"budgetBytes":384})] {
            let detail=context::dispatch(&mut c,"context.get",&request).unwrap();
            assert_eq!(detail["supersededBy"]["id"],b["id"]);
            assert!(!detail.to_string().contains("PRIVATE_RATIONALE"));
        }
        let latest=get_note(&c,&p,b["id"].as_str().unwrap()).unwrap();
        archive_note(&mut c,&json!({"projectId":p,"id":b["id"],"revision":latest["revision"]}),true).unwrap();
        assert_eq!(shared_links(&c,&args).unwrap()["items"],json!([]));
        assert!(context::dispatch(&mut c,"context.get",&args).unwrap().get("supersededBy").is_none());
    }
    #[test]
    fn compact_decision_hit_keeps_the_replacement_and_original_passage() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c);
        let prefix = "Change history. Zürich. 南駅 ".repeat(110);
        let title = "ADR-014 — Preserve invoice references when exporting a ledger to another workspace";
        let old = save_note(c,&json!({"projectId":p,"id":uid(),"title":title,"kind":"Decision",
            "visibility":"AI","provenance":"Declared","summary":"Legacy invoice number",
            "body":format!("{prefix}DEPRECATED784 on an invoice line")}))?;
        let new = save_note(c,&json!({"projectId":p,"id":uid(),"title":"Stable ID","kind":"Decision",
            "visibility":"AI","provenance":"Inferred","summary":"Use the stable invoice ID.","body":"Updated"}))?;
        let link = supersede(c,&p,&json!({"id":old["id"],"revision":old["revision"],"linkId":uid(),
            "successorId":new["id"],"successorRevision":new["revision"],"rationale":"Internal editorial text"}))?;
        let args = json!({"projectId":p,"query":"DEPRECATED784","budgetBytes":512,"limit":1});
        let page = context::dispatch(c,"context.search",&args)?;
        assert!(context::fits(&page,512)?);
        let hit = &page["items"][0];
        assert_eq!(hit["id"],old["id"]);
        assert_eq!(hit["supersededBy"]["id"],new["id"]);
        let passage = context::dispatch(c,"context.get",&json!({"projectId":p,"id":hit["id"],
            "revision":hit["revision"],"bodyOffset":hit["bodyOffset"],"budgetBytes":1024}))?;
        assert!(hit["bodyOffset"].as_u64().unwrap() > 3000);
        assert!(passage["body"].as_str().unwrap().contains("DEPRECATED784"));
        assert_eq!(hit["truncatedFields"],json!(["title"]));
        assert!(title.starts_with(hit["title"].as_str().unwrap()));
        let trail = json!({"projectId":p,"id":old["id"],"followSuccessors":true});
        let path = shared_links(c,&trail)?;
        assert_eq!(path["successors"][0]["revision"],hit["supersededBy"]["revision"]);
        assert_eq!(path["successors"][0]["provenance"],"Inferred");
        assert!(!path.to_string().contains("Internal editorial text"));
        let head = json!({"projectId":p,"id":new["id"],"trackRevisions":true});
        let pin = context::dispatch(c,"context.get",&head)?["revisionPin"].clone();
        assert!(pin.is_string());
        let mut tracked = args.clone();
        tracked["trackRevisions"] = json!(true);
        assert_eq!(context::dispatch(c,"context.search",&tracked)?["items"][0]["supersededBy"]["revisionPin"],pin);
        let mut prior = json!({"projectId":p,"id":old["id"],"trackRevisions":true});
        assert_eq!(context::dispatch(c,"context.get",&prior)?["supersededBy"]["revisionPin"],pin);
        let edges = context::dispatch(c,"context.decision.links",&prior)?;
        assert_eq!(edges["items"][0]["other"]["revisionPin"],pin);
        assert!(edges["items"][0].get("revisionPin").is_none());
        prior["followSuccessors"] = json!(true);
        let chain = context::dispatch(c,"context.decision.links",&prior)?;
        assert_eq!(chain["successors"][0]["revisionPin"],pin);
        assert!(chain["revisionPin"].is_string());
        let mut current = get_note(c,&p,new["id"].as_str().unwrap())?;
        current["summary"] = json!("東京".repeat(75));
        save_note(c,&current)?;
        let changed = shared_links(c,&trail)?;
        assert_ne!(changed["changeCursor"],path["changeCursor"]);
        assert!(changed["successors"][0].get("summary").is_none());
        correct(c,&p,&json!({"linkId":link["id"],"correction":"Wrong link"}))?;
        assert!(context::dispatch(c,"context.search",&args)?["items"][0].get("supersededBy").is_none());
        Ok(())
    }

    #[test]
    fn search_filters_by_visible_successor_across_query_paths() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = project(&mut c);
        let create = |c: &mut Connection, title, visibility| save_note(c, &json!({
            "projectId":p,"id":uid(),"title":title,"kind":"Decision","summary":"","body":"Dispatch",
            "provenance":"Declared","visibility":visibility
        }));
        let a = create(&mut c, "North routing", "AI")?;
        let b = create(&mut c, "West routing", "AI")?;
        let visible = create(&mut c, "Day shift", "AI")?;
        let hidden = create(&mut c, "Night shift", "Local")?;
        let link = |c: &mut Connection, old: &Value, new: &Value| supersede(c,&p,&json!({
            "id":old["id"],"successorId":new["id"],"revision":old["revision"],
            "successorRevision":new["revision"],"linkId":uid(),"rationale":"Internal dispatch record"
        }));
        let first = link(&mut c, &a, &visible)?;
        link(&mut c, &b, &hidden)?;
        let search = |c: &mut Connection, args: Value| {
            let mut query = args;
            query["projectId"] = json!(p);
            context::dispatch(c,"context.search",&query)
        };
        for term in [json!(""), json!("routing"), a["id"].clone()] {
            let page = search(&mut c,json!({"query":term,"hasVisibleSuccessor":true}))?;
            assert_eq!(page["items"].as_array().unwrap().len(), 1);
            assert_eq!(page["items"][0]["id"], a["id"]);
            assert_eq!(page["items"][0]["supersededBy"]["id"], visible["id"]);
        }
        let compact=search(&mut c,json!({"query":a["id"],"hasVisibleSuccessor":true,"budgetBytes":512}))?;
        assert_eq!(compact["items"][0]["supersededBy"]["id"],visible["id"]);
        assert!(context::fits(&compact,512)?);
        let hidden_link = search(&mut c,json!({"query":b["id"],"hasVisibleSuccessor":false}))?;
        assert_eq!(hidden_link["items"][0]["id"], b["id"]);
        assert!(hidden_link["items"][0].get("supersededBy").is_none());
        let next = search(&mut c,json!({"query":"","hasVisibleSuccessor":false,"limit":1}))?["nextCursor"].clone();
        assert!(next.is_string());
        assert!(search(&mut c,json!({"query":"","hasVisibleSuccessor":true,"cursor":next})).is_err());
        assert!(search(&mut c,json!({"kind":"Event","hasVisibleSuccessor":false})).is_err());
        assert!(search(&mut c,json!({"occurredFrom":"2026-01-01","hasVisibleSuccessor":true})).is_err());
        correct(&mut c,&p,&json!({"linkId":first["id"],"correction":"No replacement"}))?;
        assert_eq!(search(&mut c,json!({"query":"","hasVisibleSuccessor":true}))?["items"],json!([]));
        Ok(())
    }

    #[test]
    fn chronology_and_successor_search_match_accents_before_paging() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c);
        let current = record(c, &p, "Decision", Value::Null);
        let mut create = |title: &str, summary: &str| save_note(c, &json!({
            "id":uid(),"projectId":p,"title":title,"kind":"Decision","summary":summary,
            "body":"Épreuve","provenance":"Declared","visibility":"Local"
        }));
        let first = create("Ligne Nord", "E\u{301}preuve du soir")?;
        let second = create("Épreuve tramway", "")?;
        create("Autre ligne", "")?;

        for query in ["epreuve", " ÉPREUVE ", "e\u{301}preuve"] {
            let mut input = json!({"projectId":p,"id":current["id"],"query":query,"limit":1});
            let page = candidates(c, &p, &input)?;
            assert_eq!(page["items"][0]["id"], first["id"]);
            assert_eq!(page["nextOffset"], 1);
            input["offset"] = page["nextOffset"].clone();
            let last = candidates(c, &p, &input)?;
            assert_eq!(last["items"][0]["id"], second["id"]);
            assert!(last["nextOffset"].is_null());

            let timeline = timeline(c, &p, &json!({"query":query}))?;
            let items = timeline["items"].as_array().unwrap();
            assert_eq!(items.len(), 2);
            assert!(items.iter().any(|r| r["title"] == second["title"]));
            assert!(items.iter().any(|r| r["summary"] == first["summary"]));
        }
        Ok(())
    }

    #[test]
    fn chronology_search_filters_before_paging_and_preserves_authored_dates() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let other = project(&mut c);
        let event = |c: &mut Connection, project: &str, title: &str, summary: &str, date: &str| {
            save_note(c, &json!({
                "id":uid(),"projectId":project,"title":title,"kind":"Event","summary":summary,
                "body":"Original rationale","provenance":"Declared","visibility":"Local","occurredOn":date
            })).unwrap()
        };
        let latest = event(&mut c, &p, "Deployment confirmed", "", "2025-03-08");
        let older = event(&mut c, &p, "Rollout opened", "Deployment rehearsal", "2025-03-07");
        event(&mut c, &p, "Unrelated event", "", "2025-03-10");
        event(&mut c, &other, "Foreign deployment", "", "2025-03-11");
        let archived = event(&mut c, &p, "Archived deployment", "", "2025-03-09");
        archive_note(&mut c, &json!({"projectId":p,"id":archived["id"],"revision":archived["revision"]}), true).unwrap();
        record(&mut c, &p, "Decision", Value::Null);

        let mut input = json!({"projectId":p,"recordKind":"Event","query":" DEPLOYMENT ","limit":1});
        let first = dispatch(&mut c, "chronology.list", &input).unwrap();
        assert_eq!(first["items"][0]["id"], latest["id"]);
        assert_eq!(first["items"][0]["date"], "2025-03-08");
        assert_eq!(first["nextOffset"], 1);
        input["offset"] = first["nextOffset"].clone();
        let second = dispatch(&mut c, "chronology.list", &input).unwrap();
        assert_eq!(second["items"][0]["id"], older["id"]);
        assert!(second["nextOffset"].is_null());
        input["offset"] = json!(0);
        input["archived"] = json!(true);
        assert_eq!(dispatch(&mut c, "chronology.list", &input).unwrap()["items"][0]["id"], archived["id"]);
        input["recordKind"] = json!("Note");
        assert!(dispatch(&mut c, "chronology.list", &input).is_err());
    }
    #[test]fn event_dates_and_editorial_timeline(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);
        assert!(event_date(&json!({"occurredOn":"2025-02-29"}),"Event").is_err());
        assert!(event_date(&json!({"occurredOn":"2024-02-29"}),"Event").is_ok());
        let event=record(&mut c,&p,"Event",json!("2024-02-29"));record(&mut c,&p,"Note",Value::Null);
        let result=dispatch(&mut c,"chronology.list",&json!({"projectId":p})).unwrap();
        assert_eq!(result["items"].as_array().unwrap().len(),1);assert_eq!(result["items"][0]["id"],event["id"]);assert_eq!(result["items"][0]["date"],"2024-02-29");
    }
}
