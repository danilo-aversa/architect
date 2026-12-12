//! Cached external observations. No token, network or source execution in Rust.
use super::*;
mod evidence;
const PAGE_LIMIT: i64 = 20;
pub(super) fn migrate(c:&mut Connection)->Result<()>{
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE github_links(project_id TEXT PRIMARY KEY REFERENCES projects(id),provider_id TEXT NOT NULL,full_name TEXT NOT NULL,default_branch TEXT NOT NULL,private INTEGER NOT NULL,revision INTEGER NOT NULL DEFAULT 1,checked_at TEXT NOT NULL);
CREATE TABLE github_pages(project_id TEXT NOT NULL REFERENCES github_links(project_id) ON DELETE CASCADE,kind TEXT NOT NULL,page INTEGER NOT NULL,etag TEXT,has_more INTEGER NOT NULL,checked_at TEXT NOT NULL,PRIMARY KEY(project_id,kind,page));
CREATE TABLE github_records(project_id TEXT NOT NULL REFERENCES github_links(project_id) ON DELETE CASCADE,kind TEXT NOT NULL,key TEXT NOT NULL,updated_at TEXT NOT NULL,record TEXT NOT NULL,PRIMARY KEY(project_id,kind,key));
CREATE INDEX github_records_order ON github_records(project_id,kind,updated_at DESC,key);
PRAGMA user_version=7;
"#)?;tx.commit()?;Ok(())
}
pub(super) fn migrate_scope(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch("ALTER TABLE github_links ADD COLUMN scope_id TEXT; UPDATE github_links SET scope_id=lower(hex(randomblob(16))); PRAGMA user_version=10;")?;
    tx.commit()?;Ok(())
}
pub(super) fn migrate_work_links(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE work_github_links(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),work_id TEXT NOT NULL REFERENCES work_items(id),
 provider_id TEXT NOT NULL,repository_name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('issues','commits')),
 key TEXT NOT NULL,external_id TEXT NOT NULL,record_kind TEXT NOT NULL,created_at TEXT NOT NULL,archived_at TEXT
);
CREATE INDEX work_github_by_work ON work_github_links(project_id,work_id,archived_at,created_at,id);
CREATE INDEX work_github_by_record ON work_github_links(project_id,provider_id,kind,key,external_id,archived_at,id);
CREATE UNIQUE INDEX work_github_active_unique ON work_github_links(project_id,work_id,provider_id,kind,key,external_id) WHERE archived_at IS NULL;
PRAGMA user_version=13;
"#)?;tx.commit()?;Ok(())
}
const WORK_LINK:&str="id,work_id,provider_id,repository_name,kind,key,external_id,record_kind,created_at,archived_at";
fn work_link_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"workId":r.get::<_,String>(1)?,"repositoryId":r.get::<_,String>(2)?,"repositoryName":r.get::<_,String>(3)?,
        "kind":r.get::<_,String>(4)?,"key":r.get::<_,String>(5)?,"externalId":r.get::<_,String>(6)?,"recordKind":r.get::<_,String>(7)?,
        "createdAt":r.get::<_,String>(8)?,"archivedAt":r.get::<_,Option<String>>(9)?}))
}
fn get_work_link(c:&Connection,p:&str,i:&str)->Result<Value>{
    c.query_row(&format!("SELECT {WORK_LINK} FROM work_github_links WHERE project_id=? AND id=?"),params![p,i],work_link_row).optional()?.ok_or_else(||anyhow!("GitHub work link not found"))
}
fn observation(c:&Connection,p:&str,kind:&str,key:&str)->Result<Value>{
    let meta=link(c,p)?.ok_or_else(||anyhow!("No GitHub repository attached"))?;
    cached_observation(c,p,kind,key,&meta)
}
fn cached_observation(c:&Connection,p:&str,kind:&str,key:&str,meta:&Value)->Result<Value>{
    let raw:String=c.query_row("SELECT record FROM github_records WHERE project_id=? AND kind=? AND key=?",params![p,kind,key],|r|r.get(0)).optional()?.ok_or_else(||anyhow!("Observation is not in the current cache"))?;
    let mut v=with_url(serde_json::from_str(&raw)?,s(meta,"fullName")?)?;
    v["repositoryId"]=meta["providerId"].clone();Ok(v)
}
pub(super) fn local_record(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let mut v=observation(c,p,valid_kind(a)?,field(a,"key",64,true)?)?;
    if a["includeEvidence"]!=true{
        let fields=v.as_object_mut().unwrap();
        for key in ["evidence","evidenceEtags","evidenceCheckedAt","evidenceRevision"]{fields.remove(key);}
    }
    if let Some(expected)=a.get("repositoryId").and_then(Value::as_str){ensure!(v["repositoryId"]==expected,"Repository attachment changed");}
    if let Some(expected)=a.get("externalId").and_then(Value::as_str){ensure!(v["externalId"]==expected,"External identity changed");}
    Ok(v)
}
fn decorate_work_link(c:&Connection,p:&str,mut v:Value)->Result<Value>{
    let w=c.query_row("SELECT number,title,status FROM work_items WHERE project_id=? AND id=?",params![p,s(&v,"workId")?],|r|Ok(json!({"id":v["workId"],"workId":format!("W-{:04}",r.get::<_,i64>(0)?),"title":r.get::<_,String>(1)?,"status":r.get::<_,String>(2)?})))?;
    v["work"]=w;
    let observed=observation(c,p,s(&v,"kind")?,s(&v,"key")?).ok().filter(|o|o["repositoryId"]==v["repositoryId"]&&o["externalId"]==v["externalId"]);
    v["observation"]=observed.map(|o|json!({"title":o["title"],"state":o["state"],"url":o["url"],"updatedAt":o["updatedAt"]})).unwrap_or(Value::Null);
    Ok(v)
}
fn work_links(c:&Connection,p:&str,a:&Value,by_record:bool)->Result<Value>{
    get_project(c,p)?;let(l,o)=page(a);let l=l.min(20);
    let include_archived=a["includeArchived"].as_bool().unwrap_or(false);
    let rows=if by_record{
        let record=local_record(c,p,a)?;
        let mut st=c.prepare(&format!("SELECT {WORK_LINK} FROM work_github_links WHERE project_id=? AND provider_id=? AND kind=? AND key=? AND external_id=? AND (? OR archived_at IS NULL) ORDER BY archived_at IS NOT NULL,created_at,id LIMIT ? OFFSET ?"))?;
        let rows=st.query_map(params![p,s(&record,"repositoryId")?,valid_kind(a)?,s(&record,"key")?,s(&record,"externalId")?,include_archived,l+1,o],work_link_row)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    }else{
        let work=id(a,"workId")?;
        ensure!(c.query_row("SELECT EXISTS(SELECT 1 FROM work_items WHERE project_id=? AND id=?)",params![p,work],|r|r.get::<_,bool>(0))?,"Work item not found in this project");
        let mut st=c.prepare(&format!("SELECT {WORK_LINK} FROM work_github_links WHERE project_id=? AND work_id=? AND (? OR archived_at IS NULL) ORDER BY archived_at IS NOT NULL,created_at,id LIMIT ? OFFSET ?"))?;
        let rows=st.query_map(params![p,work,include_archived,l+1,o],work_link_row)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    };
    let items=rows.into_iter().map(|v|decorate_work_link(c,p,v)).collect::<Result<Vec<_>>>()?;Ok(paged(items,l,o))
}
fn create_work_link(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"id")?;let w=id(a,"workId")?;let kind=valid_kind(a)?;
    let tx=c.transaction()?;let record=local_record(&tx,p,a)?;let meta=link(&tx,p)?.unwrap();
    ensure!(a["repositoryId"]==record["repositoryId"]&&a["externalId"]==record["externalId"],"Reload the current observation before linking");
    ensure!(tx.query_row("SELECT EXISTS(SELECT 1 FROM work_items WHERE project_id=? AND id=? AND status<>'Archived')",params![p,w],|r|r.get::<_,bool>(0))?,"Active Work item not found in this project");
    if let Ok(existing)=get_work_link(&tx,p,i){
        ensure!(existing["workId"]==w&&existing["repositoryId"]==record["repositoryId"]&&existing["kind"]==kind&&existing["externalId"]==record["externalId"]&&existing["archivedAt"].is_null(),"Link ID already used");
        return decorate_work_link(&tx,p,existing);
    }
    tx.execute(&format!("INSERT INTO work_github_links(id,project_id,work_id,provider_id,repository_name,kind,key,external_id,record_kind,created_at) VALUES(?,?,?,?,?,?,?,?,?,{NOW})"),
        params![i,p,w,s(&record,"repositoryId")?,s(&meta,"fullName")?,kind,s(&record,"key")?,s(&record,"externalId")?,s(&record,"kind")?])?;
    log(&tx,p,i,"github.work.linked","1")?;let v=decorate_work_link(&tx,p,get_work_link(&tx,p,i)?)?;tx.commit()?;Ok(v)
}
fn archive_work_link(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"id")?;let tx=c.transaction()?;let existing=get_work_link(&tx,p,i)?;
    if existing["archivedAt"].is_null(){
        tx.execute(&format!("UPDATE work_github_links SET archived_at={NOW} WHERE project_id=? AND id=? AND archived_at IS NULL"),params![p,i])?;
        log(&tx,p,i,"github.work.unlinked","2")?;
    }
    let v=decorate_work_link(&tx,p,get_work_link(&tx,p,i)?)?;tx.commit()?;Ok(v)
}
// Only matching observations in the currently granted cache are returned to AI.
pub(super) fn task_links(c:&Connection,p:&str,w:&str,scope:&Value,components:&[Value])->Result<Vec<Value>>{
    let meta=shared_scope(c,p,scope)?;
    let mut st=c.prepare("SELECT l.kind,l.key,g.record FROM work_github_links l JOIN github_records g ON g.project_id=l.project_id AND g.kind=l.kind AND g.key=l.key AND json_extract(g.record,'$.externalId')=l.external_id WHERE l.project_id=? AND l.work_id=? AND l.provider_id=? AND l.archived_at IS NULL ORDER BY l.created_at,l.id LIMIT 9")?;
    let rows=st.query_map(params![p,w,s(&meta,"providerId")?],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut result=Vec::new();
    for (kind,_key,raw) in rows{
        let v=with_url(serde_json::from_str(&raw)?,s(&meta,"fullName")?)?;
        result.push(evidence::pointer(&kind,&v,&meta,"authored link",components,scope["githubEvidence"]==true)?);
    }
    evidence::related(c,p,w,&meta,&mut result,components,scope["githubEvidence"]==true)?;
    Ok(result)
}
pub(super) fn export_work_links(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    write!(out,",\"githubWorkLinks\":[")?;let mut st=c.prepare(&format!("SELECT {WORK_LINK} FROM work_github_links WHERE project_id=? ORDER BY created_at,id"))?;
    let mut rows=st.query([p])?;let mut first=true;
    while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;serde_json::to_writer(&mut *out,&work_link_row(r)?)?;}
    write!(out,"]")?;Ok(())
}
fn link(c:&Connection,p:&str)->Result<Option<Value>>{
    Ok(c.query_row("SELECT provider_id,full_name,default_branch,private,revision,checked_at,scope_id FROM github_links WHERE project_id=?",[p],|r|Ok(json!({
        "providerId":r.get::<_,String>(0)?,"fullName":r.get::<_,String>(1)?,"defaultBranch":r.get::<_,String>(2)?,"private":r.get::<_,bool>(3)?,
        "revision":r.get::<_,i64>(4)?.to_string(),"checkedAt":r.get::<_,String>(5)?,"scopeId":r.get::<_,String>(6)?
    }))).optional()?)
}
fn status(c:&Connection,p:&str)->Result<Value>{
    get_project(c,p)?;let mut st=c.prepare("SELECT kind,page,etag,has_more,checked_at FROM github_pages WHERE project_id=? ORDER BY kind,page")?;
    let pages=st.query_map([p],|r|Ok(json!({"kind":r.get::<_,String>(0)?,"page":r.get::<_,i64>(1)?,"etag":r.get::<_,Option<String>>(2)?,"hasMore":r.get::<_,bool>(3)?,"checkedAt":r.get::<_,String>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut counts=serde_json::Map::new();for kind in ["issues","commits"]{counts.insert(kind.into(),json!(c.query_row("SELECT count(*) FROM github_records WHERE project_id=? AND kind=?",params![p,kind],|r|r.get::<_,i64>(0))?));}
    Ok(json!({"link":link(c,p)?,"pages":pages,"counts":counts}))
}
fn repo_name(s:&str)->bool{
    let Some((owner,name))=s.split_once('/')else{return false;};
    !owner.is_empty()&&!name.is_empty()&&owner.len()<=100&&name.len()<=100&&name!="."&&name!=".."&&
    owner.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-')&&name.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'-'|b'_'|b'.'))
}
fn valid_kind(a:&Value)->Result<&str>{let kind=s(a,"kind")?;ensure!(["issues","commits"].contains(&kind),"Invalid GitHub record kind");Ok(kind)}
fn valid_record(kind:&str,v:&Value)->Result<Value>{
    let key=field(v,"key",64,true)?;let external=field(v,"externalId",64,true)?;
    let typ=s(v,"kind")?;let state=field(v,"state",16,false)?;
    if kind=="issues"{ensure!(key.parse::<u64>().is_ok_and(|n|n>0)&&external.parse::<u64>().is_ok_and(|n|n>0)&&["Issue","Pull request"].contains(&typ)&&["open","closed"].contains(&state),"Invalid issue record");}
    else{ensure!([40,64].contains(&key.len())&&key.bytes().all(|b|b.is_ascii_hexdigit())&&key==external&&typ=="Commit"&&state.is_empty(),"Invalid commit record");}
    Ok(json!({"key":key,"externalId":external,"kind":typ,"state":state,"title":field(v,"title",512,false)?,
        "updatedAt":field(v,"updatedAt",64,false)?,"excerpt":field(v,"excerpt",1024,false)?,"author":field(v,"author",128,false)?}))
}
fn apply(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let meta=a.get("repository").ok_or_else(||anyhow!("Repository metadata required"))?;
    let provider=field(meta,"providerId",64,true)?;ensure!(provider.parse::<u64>().is_ok_and(|n|n>0),"Invalid GitHub repository ID");
    let name=field(meta,"fullName",201,true)?;ensure!(repo_name(name),"Invalid GitHub repository name");
    let branch=field(meta,"defaultBranch",256,true)?;let private=meta["private"].as_bool().ok_or_else(||anyhow!("Invalid private flag"))?;
    let kind=valid_kind(a)?;let page=a["page"].as_i64().ok_or_else(||anyhow!("Invalid page"))?;ensure!((1..=PAGE_LIMIT).contains(&page),"Invalid page");
    let not_modified=a["notModified"].as_bool().unwrap_or(false);let tag=a["etag"].as_str();if let Some(tag)=tag{ensure!(tag.len()<=256&&!tag.contains(['\r','\n','\0']),"Invalid ETag");}
    let tx=c.transaction()?;get_project(&tx,p)?;let previous=link(&tx,p)?;
    ensure!(previous.as_ref().and_then(|v|v["revision"].as_str())==a["expectedRevision"].as_str(),"GitHub attachment changed; refresh");
    if let Some(expected)=a["expectedScope"].as_str(){ensure!(previous.as_ref().and_then(|v|v["scopeId"].as_str())==Some(expected),"GitHub attachment changed; refresh");}
    let replacement=previous.as_ref().is_some_and(|v|v["providerId"]!=provider);
    if replacement{ensure!(a["replace"]==true&&page==1&&!not_modified,"Confirm replacing the GitHub attachment");tx.execute("DELETE FROM github_links WHERE project_id=?",[p])?;}
    if previous.is_none()||replacement{
        ensure!(page==1&&!not_modified,"Start at the first page");
        tx.execute(&format!("INSERT INTO github_links(project_id,provider_id,full_name,default_branch,private,checked_at,scope_id) VALUES(?,?,?,?,?,{NOW},?)"),params![p,provider,name,branch,private,Uuid::new_v4().simple().to_string()])?;
    }else{
        let old=previous.as_ref().unwrap();
        if old["private"]!=private{
            ensure!(page==1&&!not_modified,"Repository visibility changed; refresh from page one");
            tx.execute("DELETE FROM github_records WHERE project_id=?",[p])?;
            tx.execute("DELETE FROM github_pages WHERE project_id=?",[p])?;
        }
        if old["defaultBranch"]!=branch{ensure!(kind!="commits"||page==1&&!not_modified,"Default branch changed; refresh commits from page one");tx.execute("DELETE FROM github_records WHERE project_id=? AND kind='commits'",[p])?;tx.execute("DELETE FROM github_pages WHERE project_id=? AND kind='commits'",[p])?;}
        tx.execute(&format!("UPDATE github_links SET full_name=?,default_branch=?,private=?,scope_id=CASE WHEN private<>? THEN ? ELSE scope_id END,revision=revision+1,checked_at={NOW} WHERE project_id=?"),params![name,branch,private,private,Uuid::new_v4().simple().to_string(),p])?;
    }
    if page>1{
        ensure!(tx.query_row("SELECT EXISTS(SELECT 1 FROM github_pages WHERE project_id=?1 AND kind=?2 AND page=?3 AND has_more=1) AND NOT EXISTS(SELECT 1 FROM github_pages WHERE project_id=?1 AND kind=?2 AND page<=?3 AND has_more=0)",params![p,kind,page-1],|r|r.get::<_,bool>(0))?,"Fetch preceding pages first");
    }
    if not_modified{
        ensure!(tx.execute(&format!("UPDATE github_pages SET checked_at={NOW},etag=COALESCE(?,etag) WHERE project_id=? AND kind=? AND page=?"),params![tag,p,kind,page])?==1,"No cached page for 304 response");
    }else{
        let records=a["records"].as_array().ok_or_else(||anyhow!("GitHub records required"))?;ensure!(records.len()<=30,"Too many GitHub records");
        let more=a["hasMore"].as_bool().ok_or_else(||anyhow!("Invalid continuation state"))?;
        let mut keys=std::collections::HashSet::new();
        for v in records{
            let record=valid_record(kind,v)?;let key=s(&record,"key")?;ensure!(keys.insert(key.to_owned()),"Duplicate external record");
            // Do not replace a more recent observation with an older one
            // from shifting page boundaries.
            tx.execute("INSERT INTO github_records VALUES(?,?,?,?,?) ON CONFLICT(project_id,kind,key) DO UPDATE SET updated_at=excluded.updated_at,record=CASE
                WHEN json_extract(github_records.record,'$.externalId')=json_extract(excluded.record,'$.externalId')
                AND json_type(github_records.record,'$.evidence')='object' THEN json_set(excluded.record,
                    '$.evidence',json_extract(github_records.record,'$.evidence'),
                    '$.evidenceEtags',json_extract(github_records.record,'$.evidenceEtags'),
                    '$.evidenceCheckedAt',json_extract(github_records.record,'$.evidenceCheckedAt'),
                    '$.evidenceRevision',json_extract(github_records.record,'$.evidenceRevision'))
                ELSE excluded.record END WHERE excluded.updated_at>=github_records.updated_at
                  AND excluded.record<>json_remove(github_records.record,'$.evidence','$.evidenceEtags','$.evidenceCheckedAt','$.evidenceRevision')",
                params![p,kind,key,s(&record,"updatedAt")?,record.to_string()])?;
        }
        // External observations are a disposable cache, not authored history.
        // Retain at most 3,000 recent records per kind even after repeated refreshes.
        tx.execute("DELETE FROM github_records WHERE project_id=?1 AND kind=?2 AND key IN (SELECT key FROM github_records WHERE project_id=?1 AND kind=?2 ORDER BY updated_at DESC,key LIMIT -1 OFFSET 3000)",params![p,kind])?;
        tx.execute(&format!("INSERT INTO github_pages(project_id,kind,page,etag,has_more,checked_at) VALUES(?,?,?,?,?,{NOW}) ON CONFLICT(project_id,kind,page) DO UPDATE SET etag=excluded.etag,has_more=excluded.has_more,checked_at=excluded.checked_at"),params![p,kind,page,tag,more])?;
    }
    // A terminal page invalidates later page markers, but cached observations
    // can still serve durable links and searches. Also repair old markers on 304.
    tx.execute("DELETE FROM github_pages WHERE project_id=?1 AND kind=?2 AND page > (SELECT MIN(page) FROM github_pages WHERE project_id=?1 AND kind=?2 AND has_more=0)",params![p,kind])?;
    let v=status(&tx,p)?;tx.commit()?;Ok(v)
}
fn with_url(mut v:Value,name:&str)->Result<Value>{
    let path=match s(&v,"kind")?{"Issue"=>"issues","Pull request"=>"pull","Commit"=>"commit",_=>bail!("Unknown cached record")};
    v["url"]=json!(format!("https://github.com/{name}/{path}/{}",s(&v,"key")?));v["provenance"]=json!("Observed");Ok(v)
}
fn query_records(c:&Connection,p:&str,a:&Value,meta:&Value,head:Option<&str>)->Result<(Value,Value)>{
    let kind=valid_kind(a)?;
    let q=a.get("query").and_then(Value::as_str).unwrap_or("");ensure!(q.len()<=512,"Search too long");
    let record_kind=a["recordKind"].as_str();
    let state=a["state"].as_str();
    ensure!(a["recordKind"].is_null() || matches!((kind,record_kind),
        ("issues",Some("Issue"|"Pull request")) | ("commits",Some("Commit"))),
        "Choose a recordKind in the selected GitHub collection");
    ensure!(a["state"].is_null() || (kind=="issues" && matches!(state,Some("open"|"closed"))),
        "Use open or closed with the issues collection");
    let query=super::fold_search_text(q);
    let(l,o)=page(a);let l=l.min(30);
    let filters="FROM github_records WHERE project_id=?1 AND kind=?2
        AND (?3 IS NULL OR json_extract(record,'$.kind')=?3)
        AND (?4 IS NULL OR json_extract(record,'$.state')=?4)
        AND (?5='' OR search_text_contains(json_extract(record,'$.title')||' '||json_extract(record,'$.excerpt')||' '||key,?5))";
    let order="ORDER BY updated_at DESC,key";
    let mut items=Vec::new();
    let mut revision=meta["revision"].clone();
    let name=s(meta,"fullName")?;
    if let Some(head)=head {
        use sha2::{Digest,Sha256};
        ensure!(kind=="issues" && matches!(record_kind,None|Some("Pull request")),
            "Use headRef with kind=issues and pull requests");
        // A selected pull can refresh independently of the page cache. Bind
        // continuation to matching evidence even outside the requested window.
        let mut digest=Sha256::new().chain_update(serde_json::to_vec(&(&meta["scopeId"],&revision,head,state,q))?);
        let mut st=c.prepare(&format!("SELECT record,json_extract(record,'$.evidenceRevision') {filters}
            AND json_extract(record,'$.evidence.pull.data.head.ref')=?6 {order}"))?;
        let mut rows=st.query(params![p,kind,"Pull request",state,query,head])?;
        let mut index=0;
        while let Some(row)=rows.next()? {
            digest.update(row.get::<_,String>(1)?);
            if (o..=o+l).contains(&index) {
                items.push(with_url(serde_json::from_str(&row.get::<_,String>(0)?)?,name)?);
            }
            index+=1;
        }
        revision=json!(&format!("{:x}",digest.finalize())[..24]);
    } else {
        let mut st=c.prepare(&format!("SELECT json_remove(record,'$.evidence','$.evidenceEtags','$.evidenceRevision','$.evidenceCheckedAt')
            {filters} {order} LIMIT ?6 OFFSET ?7"))?;
        let mut rows=st.query(params![p,kind,record_kind,state,query,l+1,o])?;
        while let Some(row)=rows.next()? {
            items.push(with_url(serde_json::from_str(&row.get::<_,String>(0)?)?,name)?);
        }
    }
    Ok((paged(items,l,o),revision))
}
fn shared_scope(c:&Connection,p:&str,a:&Value)->Result<Value>{
    use sha2::{Digest,Sha256};
    let expected=s(a,"githubScope")?;let mut v=link(c,p)?.ok_or_else(||anyhow!("GitHub attachment unavailable"))?;
    ensure!(v["scopeId"]==expected,"GitHub attachment changed; reconnect with a new grant");
    // The local page counter restarts on attachment and can repeat in a
    // restored workspace. Bind shared reads to this copy and attachment.
    let epoch:String=c.query_row("SELECT hex(ai_epoch) FROM projects WHERE id=?",[p],|r|r.get(0))?;
    let digest=Sha256::digest(serde_json::to_vec(&(p,epoch,expected,&v["revision"]))?);
    v["revision"]=json!(&format!("{digest:x}")[..24]);
    Ok(v)
}
fn shared_status(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let v=shared_scope(c,p,a)?;
    let mut result=json!({"repositoryId":v["providerId"],"fullName":v["fullName"],"defaultBranch":v["defaultBranch"],"private":v["private"],"checkedAt":v["checkedAt"],"revision":v["revision"],"evidenceShared":a["githubEvidence"]==true,"pageLimitPerKind":PAGE_LIMIT,"coverage":"Cached observations, not live or complete inventory"});
    // Older caches can retain page markers beyond an earlier terminal response.
    let mut st=c.prepare("WITH summary AS (
        SELECT kind, MAX(checked_at) AS latest, COUNT(*) AS cached_pages,
               COALESCE(MIN(CASE WHEN has_more=0 THEN page END), MAX(page)) AS last_page
        FROM github_pages WHERE project_id=?1 GROUP BY kind
    )
    SELECT s.kind,s.latest,s.cached_pages,g.page,g.has_more,g.checked_at
    FROM summary s JOIN github_pages g ON g.project_id=?1 AND g.kind=s.kind AND g.page=s.last_page
    ORDER BY s.kind")?;
    let pages=st.query_map([p],|r|Ok(json!({
        "kind":r.get::<_,String>(0)?, "lastCheckedAt":r.get::<_,String>(1)?, "cachedPages":r.get::<_,i64>(2)?,
        "lastPage":{"number":r.get::<_,i64>(3)?, "hasMore":r.get::<_,bool>(4)?, "checkedAt":r.get::<_,String>(5)?}
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    result["observations"]=Value::Array(pages);
    let budget=context::budget(a);
    if context::fits(&result,budget)? { return Ok(result); }
    // Preserve the original status contract for callers with a small wire budget.
    result.as_object_mut().unwrap().remove("pageLimitPerKind");
    for collection in result["observations"].as_array_mut().unwrap() {
        collection.as_object_mut().unwrap().remove("lastPage");
    }
    context::bounded(result,budget)
}
fn observation_preview(v:&Value)->Result<Value>{
    let title=s(v,"title")?;
    let preview=context::clip(title,160);
    let mut item=json!({"key":v["key"],"kind":v["kind"],"title":preview,
        "state":v["state"],"updatedAt":v["updatedAt"],"url":v["url"],"provenance":"Observed"});
    if preview.len()<title.len() { item["titleTruncated"]=json!(true); }
    Ok(item)
}
fn shared_search(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let meta=shared_scope(c,p,a)?;let mut req=a.clone();let(l,o)=page(a);let l=l.min(20);req["limit"]=json!(l);
    let head=if a["headRef"].is_null() { None } else {
        ensure!(a["githubEvidence"]==true,"GitHub evidence is not shared on this connection");
        // The desktop caps refs at 256 UTF-8 bytes. The last scalar may take
        // four bytes, so a longer cached prefix can be ambiguous.
        Some(field(a,"headRef",252,true)?)
    };
    let (r,revision)=query_records(c,p,&req,&meta,head)?;
    if o>0||!a["revision"].is_null(){ensure!(a["revision"]==revision,"GitHub cache changed; restart search");}
    let source=r["items"].as_array().unwrap();let b=context::budget(a);
    let coverage=if head.is_some(){"Cached PR evidence only. Check head.repositoryId for forks."}else{"Cached observations only"};
    let mut result=json!({"repositoryId":meta["providerId"],"revision":revision,"coverage":coverage,"items":[],"nextOffset":1000000});
    for v in source{
        let mut item=observation_preview(v)?;
        if head.is_some() {
            let e=&v["evidence"];
            let pr=&e["pull"]["data"];
            let h=&pr["head"];
            item["pull"]=json!({"head":{"ref":h["ref"],"sha":h["sha"],"repositoryId":h["repositoryId"]},
                "base":{"ref":pr["base"]["ref"]},"state":pr["state"],
                "merged":pr["merged"],"mergeSha":pr["mergeSha"],"checkedAt":v["evidenceCheckedAt"]});
            if e["observedUpdatedAt"]!=v["updatedAt"] || pr["state"]!=v["state"] {item["refreshSuggested"]=json!(true);}
        }
        result["items"].as_array_mut().unwrap().push(item);
        if !context::fits(&result,b)?{result["items"].as_array_mut().unwrap().pop();ensure!(!result["items"].as_array().unwrap().is_empty(),"Budget too small");break;}
    }
    let count=result["items"].as_array().unwrap().len();
    result["nextOffset"]=json!(if count<source.len()||r["nextOffset"].is_number(){Some(o+count as i64)}else{None});
    // The branch cursor covers every match. Detail reads use the page or the
    // selected PR's evidence revision. Keep the same hits on tight budgets.
    if head.is_some() && count>0 {
        let mut pinned=result.clone();
        pinned["cacheRevision"]=meta["revision"].clone();
        for (item,record) in pinned["items"].as_array_mut().unwrap().iter_mut().zip(source) {
            item["evidenceRevision"]=record["evidenceRevision"].clone();
        }
        if context::fits(&pinned,b)? { return Ok(pinned); }
    }
    context::bounded(result,b)
}
// Keep commit identities, freshness and individual run outcomes together.
// A changed head needs both revisions even in the shorter view.
pub(super) fn shorten_evidence(item: &mut Value) {
    let evidence = &mut item["evidence"];
    let changed_head = evidence["previousHead"].is_string();
    if let Some(pr) = evidence.get_mut("pull").and_then(Value::as_object_mut) {
        pr.remove("base");
        pr.remove("id");
        pr.remove("mergedAt");
        if !changed_head {
            pr.remove("head");
        }
    }
    if let Some(release) = evidence.get_mut("release").and_then(Value::as_object_mut) {
        release.remove("url");
    }
    item["detailOnRequest"] = json!(true);
}
fn shared_get(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let meta=shared_scope(c,p,a)?;
    let v = if !a["eventId"].is_null() {
        ensure!(a["kind"].is_null() && a["key"].is_null(), "Choose eventId or kind and key");
        let (kind,external,url): (String,String,String) = c.query_row(
            "SELECT s.kind,s.external_id,s.url FROM github_event_sources s
             JOIN notes n ON n.project_id=s.project_id AND n.id=s.note_id
             WHERE s.project_id=? AND s.note_id=? AND s.repository_id=?
             AND n.kind='Event' AND n.visibility='AI' AND n.archived=0",
            params![p,id(a,"eventId")?,s(&meta,"providerId")?], |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?))
        ).optional()?.context("No shared event source in this GitHub attachment")?;
        // Imported URLs retain the observation key even if the repository is renamed.
        let key = url.rsplit('/').next().filter(|key| !key.is_empty()).context("Invalid event source URL")?;
        let observed = cached_observation(c,p,&kind,key,&meta)?;
        ensure!(observed["externalId"] == external, "The cached observation no longer matches the event source");
        observed
    } else {
        cached_observation(c,p,valid_kind(a)?,field(a,"key",64,true)?,&meta)?
    };
    // Text belongs to the cached page. A separate evidence refresh has its own revision.
    if let Some(field)=a["field"].as_str(){
        if matches!(field,"title"|"excerpt") {
            shared::check_revision(a,&meta)?;
            return shared::field_window(a,field,&v[field],json!({"repositoryId":meta["providerId"],
                "revision":meta["revision"],"key":v["key"],"kind":v["kind"],"updatedAt":v["updatedAt"]}));
        }
        ensure!(["evidence","pull","actions","jobs","artifacts","release","files"].contains(&field),"Unknown GitHub evidence field");
        ensure!(a["githubEvidence"]==true,"GitHub evidence is not shared on this connection");
        if let Some(revision)=a["revision"].as_str(){ensure!(v["evidenceRevision"]==revision,"Evidence changed; restart the read");}
        let value=v.get("evidence").context("No evidence cached for this observation; use Refresh evidence on the desktop")?;
        let section=if field=="evidence"{value}else{value.get(field).context("Field not observed for this selection")?};
        return shared::field_window(a,field,&json!(section.to_string()),json!({"repositoryId":meta["providerId"],
            "revision":v["evidenceRevision"],"key":v["key"],"checkedAt":v["evidenceCheckedAt"],"encoding":"JSON"}));
    }
    ensure!(a["field"].is_null(),"Unknown GitHub observation field");
    ensure!(a["bodyOffset"].as_u64().unwrap_or(0)==0,"Choose a field to continue a GitHub observation");
    shared::check_revision(a,&meta)?;
    let mut result=observation_preview(&v)?;
    result["repositoryId"]=meta["providerId"].clone();
    result["revision"]=meta["revision"].clone();
    result["coverage"]=json!("Cached observation; no live fetch");
    if let Some(evidence)=(a["githubEvidence"]==true).then(||evidence::summary(&v)).flatten(){
        result["evidenceRevision"]=v["evidenceRevision"].clone();
        result["evidence"]=evidence;
        let available = context::budget(a).saturating_sub(100);
        if !context::fits(&result, available)? {
            shorten_evidence(&mut result);
            if !context::fits(&result, available)? {
                result.as_object_mut().unwrap().remove("detailOnRequest");
                result.as_object_mut().unwrap().remove("evidence");
                result["evidenceOnRequest"] = json!(true);
            }
        }
    }
    let excerpt=s(&v,"excerpt")?;
    let b=context::budget(a);
    let mut n=excerpt.len().min(1024);
    loop {
        let part=context::clip(excerpt,n);
        result["excerpt"]=json!(part);
        result["excerptTruncated"]=json!(part.len()<excerpt.len());
        if context::fits(&result,b)? { break; }
        ensure!(n>0,"Budget too small");
        n/=2;
    }
    // Use spare room without displacing evidence or the excerpt.
    if result["titleTruncated"]==true {
        let mut full=result.clone();
        full.as_object_mut().unwrap().remove("titleTruncated");
        full["title"]=v["title"].clone();
        if context::fits(&full,b)? { return Ok(full); }
    }
    Ok(result)
}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    match m{
        "github.status"=>status(c,p),
        "github.evidence.save"=>evidence::save(c,p,a),
        "github.shared.status"=>shared_status(c,p,a),
        "github.shared.search"=>shared_search(c,p,a),
        "github.shared.get"=>shared_get(c,p,a),
        "github.list"=>{
            let meta=link(c,p)?.context("No GitHub repository attached")?;
            let (mut result,_)=query_records(c,p,a,&meta,None)?;
            result["repository"]=meta;
            result["coverage"]=json!("Cached observed pages; not a complete repository inventory");
            Ok(result)
        },
        "github.record.get"=>local_record(c,p,a),
        "github.work.links"=>work_links(c,p,a,false),
        "github.record.links"=>work_links(c,p,a,true),
        "github.work.link"=>create_work_link(c,p,a),
        "github.work.unlink"=>archive_work_link(c,p,a),
        "github.apply"=>apply(c,p,a),
        "github.detach"=>{let tx=c.transaction()?;ensure!(tx.execute("DELETE FROM github_links WHERE project_id=? AND revision=?",params![p,rev(a)?])?==1,"GitHub attachment changed");tx.commit()?;Ok(json!({"detached":true}))},
        _=>bail!("Unknown GitHub cache operation")
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn imported_event_lookup_requires_visible_event_and_matching_cached_identity() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = crate::dispatch(&mut c,"project.create",&json!({"name":"Carrier"})).unwrap()["id"].as_str().unwrap().to_owned();
        let mut cache=json!({"projectId":p,"kind":"issues","page":1,"hasMore":false,
            "repository":{"providerId":"17","fullName":"owner/old","private":false,"defaultBranch":"main"},
            "records":[{"key":"8","externalId":"52","kind":"Pull request","title":"Receipt","state":"closed",
                "updatedAt":"2026-01-03","excerpt":"","author":"owner"}]});
        let attached=apply(&mut c,&p,&cache).unwrap();
        let mut event=crate::dispatch(&mut c,"chronology.github.import",&json!({"projectId":p,"repositoryId":"17",
            "kind":"issues","key":"8","externalId":"52"})).unwrap()["event"].clone();
        let query=json!({"githubScope":attached["link"]["scopeId"],"eventId":event["id"]});
        assert!(shared_get(&c,&p,&query).is_err());
        event["visibility"]=json!("AI");
        event["title"]=json!("Editorial sign-off");
        let event=save_note(&mut c,&event).unwrap();
        let direct=json!({"githubScope":query["githubScope"],"kind":"issues","key":"8"});
        assert_eq!(shared_get(&c,&p,&query).unwrap(),shared_get(&c,&p,&direct).unwrap());
        for (key,value) in [("kind",json!("issues")),("key",json!("8")),("githubScope",json!("other")),("field",json!("pull"))] {
            let mut denied=query.clone();denied[key]=value;
            assert!(shared_get(&c,&p,&denied).is_err());
        }
        cache["expectedRevision"]=attached["link"]["revision"].clone();
        cache["repository"]["fullName"]=json!("owner/renamed");
        let renamed=apply(&mut c,&p,&cache).unwrap();
        assert_eq!(shared_get(&c,&p,&query).unwrap()["url"],"https://github.com/owner/renamed/pull/8");
        cache["expectedRevision"]=renamed["link"]["revision"].clone();
        cache["records"][0]["externalId"]=json!("53");
        let refreshed=apply(&mut c,&p,&cache).unwrap();
        assert!(shared_get(&c,&p,&query).is_err());
        cache["expectedRevision"]=refreshed["link"]["revision"].clone();
        cache["records"][0]["externalId"]=json!("52");
        let restored=apply(&mut c,&p,&cache).unwrap();
        assert_eq!(shared_get(&c,&p,&query).unwrap()["key"],"8");
        cache["expectedRevision"]=restored["link"]["revision"].clone();
        cache["replace"]=json!(true);
        cache["repository"]["providerId"]=json!("18");
        let swapped=apply(&mut c,&p,&cache).unwrap();
        let mut other_repo=query.clone();other_repo["githubScope"]=swapped["link"]["scopeId"].clone();
        assert!(shared_get(&c,&p,&other_repo).is_err());
        cache["expectedRevision"]=swapped["link"]["revision"].clone();
        cache["repository"]["providerId"]=json!("17");
        let fresh=apply(&mut c,&p,&cache).unwrap();
        let mut reconnected=query.clone();reconnected["githubScope"]=fresh["link"]["scopeId"].clone();
        crate::dispatch(&mut c,"note.archive",&event).unwrap();
        assert!(shared_get(&c,&p,&reconnected).is_err());
    }
    #[test]
    fn branch_lookup_requires_evidence_and_tracks_independent_head_changes() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=crate::dispatch(c,"project.create",&json!({"name":"Integration"}))?["id"].clone();
        let records:Vec<_>=(1..=4).map(|key|json!({
            "key":key.to_string(),"externalId":key.to_string(),"kind":"Pull request",
            "title":"Review","updatedAt":"2026-01-01","state":"closed","excerpt":"feature/trips","author":"owner"
        })).collect();
        let source=dispatch(c,"github.apply",&json!({"projectId":p,"kind":"issues","page":1,"hasMore":false,
            "repository":{"providerId":"17","fullName":"owner/repo","defaultBranch":"main","private":true},"records":records}))?;
        let scope=&source["link"]["scopeId"];
        let save=|c:&mut Connection,key:&str,head:&str,previous:&Value|dispatch(c,"github.evidence.save",&json!({
            "projectId":p,"expectedScope":scope,"expectedRevision":"1","repositoryId":"17","kind":"issues",
            "key":key,"externalId":key,"expectedEvidenceRevision":previous,"evidenceEtags":{},
            "evidence":{"observedUpdatedAt":"2026-01-01","pull":{"data":{
                "head":{"ref":head,"sha":"a".repeat(40),"repositoryId":if key=="2" {"18"} else {"17"}},
                "base":{"ref":"main"},"state":"closed","merged":key=="1"}},
                "jobs":{"data":["internal job"]}}}));
        save(c,"1","feature/trips",&Value::Null)?;
        let old=save(c,"2","feature/trips",&Value::Null)?;
        save(c,"3","Feature/trips",&Value::Null)?;
        let mut a=json!({"projectId":p,"githubScope":scope,"kind":"issues","headRef":"feature/trips","limit":1});
        let page_revision=dispatch(c,"github.shared.status",&a)?["revision"].clone();
        assert!(dispatch(c,"github.shared.search",&a).is_err());
        a["githubEvidence"]=json!(true);
        let first=dispatch(c,"github.shared.search",&a)?;
        assert_eq!(first["items"][0]["pull"]["merged"],true);
        assert!(!first.to_string().contains("internal job"));
        a["offset"]=first["nextOffset"].clone();
        a["revision"]=first["revision"].clone();
        let second=dispatch(c,"github.shared.search",&a)?;
        assert_eq!(second["items"][0]["pull"]["head"]["repositoryId"],"18");
        assert!(second["nextOffset"].is_null());
        let detail=json!({"projectId":p,"githubScope":scope,"githubEvidence":true,"kind":"issues","key":"2",
            "field":"jobs","revision":second["items"][0]["evidenceRevision"]});
        assert_eq!(detail["revision"],old["revision"]);
        assert_eq!(dispatch(c,"github.shared.get",&detail)?["value"],r#"{"data":["internal job"]}"#);
        save(c,"2","feature/other",&old["revision"])?;
        assert!(dispatch(c,"github.shared.get",&detail).unwrap_err().to_string().contains("Evidence changed"));
        assert!(dispatch(c,"github.shared.search",&a).unwrap_err().to_string().contains("restart"));
        let ordinary=dispatch(c,"github.shared.search",&json!({"projectId":p,"kind":"issues","githubScope":scope}))?;
        assert_eq!(ordinary["revision"],page_revision);
        assert_eq!(ordinary["items"].as_array().unwrap().len(),4);
        assert!(ordinary["items"][0].get("pull").is_none());
        assert_eq!(second["cacheRevision"],ordinary["revision"]);
        assert!(ordinary.get("cacheRevision").is_none() && ordinary["items"][0].get("evidenceRevision").is_none());
        Ok(())
    }

    #[test]
    fn filter_issue_observations_before_paging() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=super::super::dispatch(c,"project.create",&json!({"name":"Integration"}))?["id"].clone();
        let data=[("1","Issue","open"),("2","Pull request","closed"),("3","Pull request","open"),("4","Pull request","open")];
        let records:Vec<_>=data.iter().map(|(key,kind,state)|json!({
            "key":key,"externalId":key,"kind":kind,"state":state,"title":"Épreuve","updatedAt":"2026-01-01",
            "excerpt":"open pull request","author":"owner"
        })).collect();
        let source=dispatch(c,"github.apply",&json!({"projectId":p,"kind":"issues","page":1,"hasMore":true,
            "repository":{"providerId":"17","fullName":"owner/repo","defaultBranch":"main","private":false},"records":records}))?;
        let mut args=json!({"projectId":p,"githubScope":source["link"]["scopeId"],"kind":"issues",
            "recordKind":"Pull request","state":"open","query":"E\u{301}PREUVE","limit":1});
        let first=dispatch(c,"github.shared.search",&args)?;
        assert_eq!(first["items"][0]["key"],"3");
        assert_eq!(first["items"][0]["title"],"Épreuve");
        assert_eq!(first["nextOffset"],1);
        args["offset"]=first["nextOffset"].clone();
        args["revision"]=first["revision"].clone();
        let second=dispatch(c,"github.shared.search",&args)?;
        assert_eq!(second["items"][0]["key"],"4");
        assert!(second["nextOffset"].is_null());
        args["kind"]=json!("commits");
        assert!(dispatch(c,"github.list",&args).is_err());
        Ok(())
    }

    #[test]
    fn shared_pages_cannot_continue_on_another_attachment_or_workspace_copy() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=crate::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].as_str().unwrap().to_owned();
        let records:Vec<_>=["1","2"].into_iter().map(|key|json!({
            "key":key,"externalId":key,"kind":"Issue","title":"Departure","state":"open",
            "updatedAt":"2026-01-01","excerpt":"First train","author":"owner"
        })).collect();
        let page=json!({"kind":"issues","page":1,"hasMore":false,"records":records,
            "repository":{"providerId":"17","fullName":"owner/repo","private":true,"defaultBranch":"main"}});
        let attached=apply(c,&p,&page)?;
        let mut a=json!({"githubScope":attached["link"]["scopeId"],"kind":"issues","limit":1});
        let first=shared_search(c,&p,&a)?;
        assert_eq!(first["revision"],shared_status(c,&p,&a)?["revision"]);
        a["revision"]=first["revision"].clone();
        a["offset"]=first["nextOffset"].clone();
        a["key"]=first["items"][0]["key"].clone();
        a["field"]=json!("excerpt");
        a["bodyOffset"]=json!(1);
        assert_eq!(shared_get(c,&p,&a)?["value"],"irst train");
        assert_eq!(shared_search(c,&p,&a)?["items"][0]["key"],"2");

        let temp=tempfile::tempdir()?;
        let copy=temp.path().join("copy.sqlite");
        crate::backup::create(c,&copy)?;
        let copied=crate::open(&copy)?;
        dispatch(c,"github.detach",&json!({"projectId":p,"revision":attached["link"]["revision"]}))?;
        let renewed=apply(c,&p,&page)?;
        assert_eq!(renewed["link"]["revision"],attached["link"]["revision"]);
        for (db,scope) in [(&*c,&renewed["link"]["scopeId"]),(&copied,&attached["link"]["scopeId"])] {
            a["githubScope"]=scope.clone();
            a["revision"]=first["revision"].clone();
            assert!(shared_search(db,&p,&a).unwrap_err().to_string().contains("restart"));
            assert!(shared_get(db,&p,&a).unwrap_err().to_string().contains("changed"));
            a["revision"]=shared_status(db,&p,&a)?["revision"].clone();
            assert_eq!(shared_get(db,&p,&a)?["value"],"irst train");
        }
        Ok(())
    }

    #[test]
    fn observation_text_uses_the_cache_revision_without_sharing_evidence() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=super::super::dispatch(c,"project.create",&json!({"name":"Timetable"}))?["id"].clone();
        let title=format!("{}🚆 — keep service", "x".repeat(159));
        let text="Evening service — 22:41\n".repeat(30);
        let mut page=json!({"projectId":p,"kind":"issues","page":1,"hasMore":false,
            "repository":{"providerId":"17","fullName":"owner/repo","defaultBranch":"main","private":true},
            "records":[{"key":"21","externalId":"31","kind":"Issue","state":"open","title":title,
                "updatedAt":"2026-10-25","excerpt":text,"author":"tester"}]});
        let source=dispatch(c,"github.apply",&page)?;
        let mut a=json!({"projectId":p,"githubScope":source["link"]["scopeId"],"kind":"issues","key":"21"});
        let id=p.as_str().unwrap();
        let list=shared_search(c,id,&a)?;
        assert_eq!(list["items"][0]["titleTruncated"],true);
        a["revision"]=list["revision"].clone();
        let get=|a:&Value|shared_get(c,id,a);
        let detail=get(&a)?;
        assert_eq!(detail["title"],title);
        assert!(detail.get("titleTruncated").is_none());
        a["field"]=json!("title");
        assert_eq!(get(&a)?["value"],title);
        a["field"]=json!("excerpt");
        a["budgetBytes"]=json!(390);
        let first=get(&a)?;
        assert!(first["nextOffset"].is_number());
        a["bodyOffset"]=first["nextOffset"].clone();
        let next=get(&a)?;
        assert!(text.starts_with(&format!("{}{}",s(&first,"value")?,s(&next,"value")?)));
        a["field"]=json!("pull");
        assert!(get(&a).unwrap_err().to_string().contains("not shared"));
        page["expectedScope"]=a["githubScope"].clone();
        page["expectedRevision"]=source["link"]["revision"].clone();
        page["records"][0]["excerpt"]=json!("Updated");
        dispatch(c,"github.apply",&page)?;
        a["field"]=json!("excerpt");
        assert!(shared_get(c,id,&a).unwrap_err().to_string().contains("changed"));
        a["field"]=Value::Null;
        a["bodyOffset"]=Value::Null;
        assert!(shared_get(c,id,&a).unwrap_err().to_string().contains("changed"));
        Ok(())
    }

    #[test]fn stable_attachment_cache_304_and_replacement(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_owned();
        let mut a=json!({"projectId":p,"repository":{"providerId":"123","fullName":"owner/repo","defaultBranch":"main","private":false},"kind":"issues","page":1,"etag":"tag","hasMore":true,"records":[{"key":"1","externalId":"345","kind":"Issue","title":"Issue one","state":"open","updatedAt":"2026-01-01","excerpt":"Test","author":"owner"}]});
        let v=dispatch(&mut c,"github.apply",&a).unwrap();assert_eq!(v["counts"]["issues"],1);
        let scope=v["link"]["scopeId"].clone();
        let work=Uuid::new_v4().to_string();let link_id=Uuid::new_v4().to_string();
        collaboration::dispatch(&mut c,"work.save",&json!({"projectId":p,"id":work,"requestId":Uuid::new_v4().to_string(),"title":"Work","objective":"","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""})).unwrap();
        let request=json!({"projectId":p,"id":link_id,"workId":work,"kind":"issues","key":"1","repositoryId":"123","externalId":"345"});
        assert_eq!(dispatch(&mut c,"github.work.link",&request).unwrap()["observation"]["title"],"Issue one");
        assert_eq!(task_links(&c,&p,&work,&json!({"githubScope":scope}),&[]).unwrap().len(),1);
        assert_eq!(dispatch(&mut c,"github.record.links",&request).unwrap()["items"][0]["work"]["id"],work);
        let args=json!({"projectId":p,"kind":"issues","githubScope":scope,"budgetBytes":1024});
        assert_eq!(dispatch(&mut c,"github.shared.search",&args).unwrap()["items"][0]["key"],"1");
        assert!(dispatch(&mut c,"github.shared.search",&json!({"projectId":p,"kind":"issues","githubScope":"wrong"})).is_err());
        assert!(dispatch(&mut c,"github.apply",&a).is_err());
        a["expectedRevision"]=v["link"]["revision"].clone();a["notModified"]=json!(true);a["repository"]["fullName"]=json!("owner/renamed");
        let v=dispatch(&mut c,"github.apply",&a).unwrap();assert_eq!(v["counts"]["issues"],1);
        assert_eq!(v["link"]["scopeId"],scope);
        assert_eq!(dispatch(&mut c,"github.shared.status",&args).unwrap()["evidenceShared"],false);
        let list=dispatch(&mut c,"github.list",&json!({"projectId":p,"kind":"issues"})).unwrap();assert_eq!(list["items"][0]["url"],"https://github.com/owner/renamed/issues/1");
        a["expectedRevision"]=v["link"]["revision"].clone();a["repository"]["providerId"]=json!("456");a["notModified"]=json!(false);a["records"]=json!([]);a["hasMore"]=json!(false);
        assert!(dispatch(&mut c,"github.apply",&a).is_err());assert_eq!(status(&c,&p).unwrap()["counts"]["issues"],1);
        a["replace"]=json!(true);let v=dispatch(&mut c,"github.apply",&a).unwrap();assert_eq!(v["counts"]["issues"],0);
        assert!(dispatch(&mut c,"github.shared.status",&args).is_err());
        let refs=dispatch(&mut c,"github.work.links",&json!({"projectId":p,"workId":work})).unwrap();assert_eq!(refs["items"][0]["id"],link_id);assert!(refs["items"][0]["observation"].is_null());
        assert!(task_links(&c,&p,&work,&json!({"githubScope":scope}),&[]).is_err());
        dispatch(&mut c,"github.work.unlink",&json!({"projectId":p,"id":link_id})).unwrap();assert_eq!(dispatch(&mut c,"github.work.links",&json!({"projectId":p,"workId":work})).unwrap()["items"],json!([]));
        assert_eq!(dispatch(&mut c,"github.work.links",&json!({"projectId":p,"workId":work,"includeArchived":true})).unwrap()["items"].as_array().unwrap().len(),1);
        dispatch(&mut c,"github.detach",&json!({"projectId":p,"revision":v["link"]["revision"]})).unwrap();assert!(status(&c,&p).unwrap()["link"].is_null());
    }

    #[test]
    fn short_handoff_keeps_direct_delivery_evidence_before_inferred_mentions() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c,"project.create",&json!({"name":"Depot"}))?["id"].as_str().unwrap().to_owned();
        let pr = json!({"key":"10","externalId":"52","kind":"Pull request","title":"Update","state":"closed",
            "author":"owner","updatedAt":"2026-01-03","excerpt":""});
        let mut example = pr.clone();
        example["key"] = json!("22");
        example["externalId"] = json!("72");
        example["excerpt"] = json!("Example W-0001");
        let page = apply(c,&p,&json!({"kind":"issues","page":1,"hasMore":false,"records":[pr,example],
            "repository":{"providerId":"17","fullName":"owner/repo","private":true,"defaultBranch":"main"}}))?;
        let scope = &page["link"]["scopeId"];
        let work = Uuid::new_v4().to_string();
        collaboration::dispatch(c,"work.save",&json!({"projectId":p,"id":work,"requestId":Uuid::new_v4().to_string(),
            "title":"Delivery","objective":"Trace source","status":"Open","nextAction":"Review PR #10",
            "owner":"","area":"","priority":"Normal","links":"owner/repo#10"}))?;
        let sha = "a".repeat(64);
        let mut save = json!({"kind":"issues","key":"10","externalId":"52","repositoryId":"17",
            "expectedScope":scope,"expectedRevision":"1","evidenceEtags":{},
            "evidence":{"observedUpdatedAt":"2026-01-03",
                "pull":{"data":{"merged":true,"state":"closed","mergeSha":sha,
                    "head":{"sha":"b".repeat(64),"ref":"x".repeat(240)},"base":{"sha":"c".repeat(64),"ref":"main"}}},
                "actions":{"identity":sha,"state":"observed","data":{"more":true,"runs":[
                    {"id":"32","name":"Tests","status":"completed","conclusion":"failure"},
                    {"id":"34","name":"Lint","status":"completed","conclusion":"skipped"}]}},
                "release":{"state":"observed","data":{"coverage":"latest published release","match":false}}}});
        let receipt = evidence::save(c,&p,&save)?;
        let mut a = json!({"projectId":p,"id":work,"query":"delivery","budgetBytes":2048,
            "grant":{"collaboration":true,"githubScope":scope,"githubEvidence":true}});
        let first = discovery::task(c,&a)?;
        let direct = &first["githubLinks"][0];
        assert_eq!(direct["key"],"10");
        assert_eq!(direct["detailOnRequest"],true);
        assert_eq!(direct["evidence"]["release"],json!({"coverage":"latest published release","match":false,"state":"observed"}));
        assert_eq!(direct["evidence"]["actions"]["runs"][0]["conclusion"],"failure");
        assert_eq!(direct["evidence"]["actions"]["runs"][1]["conclusion"],"skipped");
        assert_eq!(direct["evidence"]["actions"]["more"],true);
        assert!(first["packetRevision"].is_string());
        assert_eq!(first["githubLinksMore"],first["githubLinks"].as_array().unwrap().len()<2);
        assert_eq!(first["work"]["status"],"Open");
        a["knownPacketRevision"] = first["packetRevision"].clone();
        assert_eq!(discovery::task(c,&a)?["unchanged"],true);
        save["expectedEvidenceRevision"] = receipt["revision"].clone();
        save["evidence"]["release"] = json!({"state":"unavailable","checkedAt":"2026-01-03",
            "data":{"sourceSha":sha,"tag":"v3","publishedAt":"2026-01-02","url":"https://github.com/owner/repo/releases/tag/v3"}});
        evidence::save(c,&p,&save)?;
        let next = discovery::task(c,&a)?;
        let link = &next.get("changed").unwrap_or(&next)["githubLinks"][0];
        assert_eq!(link["evidence"]["release"]["state"],"unavailable");
        assert_eq!(link["evidence"]["release"]["checkedAt"],"2026-01-03");
        assert_eq!(link["evidence"]["release"]["sourceSha"],sha);
        assert_eq!(link["evidence"]["pull"]["mergeSha"],sha);
        let direct = shared_get(c,&p,&json!({"kind":"issues","key":"10","githubScope":scope,
            "githubEvidence":true,"budgetBytes":1536}))?;
        assert_eq!(direct["detailOnRequest"],true);
        assert_eq!(direct["evidence"]["release"],link["evidence"]["release"]);
        a["budgetBytes"] = json!(6144);
        let full = discovery::task(c,&a)?;
        assert_eq!(full["githubLinks"][1]["associationProvenance"],"Inferred");
        assert!(full["githubLinks"][0]["evidence"]["pull"]["head"].is_object());
        a["grant"]["githubEvidence"] = json!(false);
        assert!(!discovery::task(c,&a)?.to_string().contains(&sha));
        Ok(())
    }

    #[test]
    fn selected_evidence_survives_page_refresh_and_respects_grants_and_work_references(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_owned();
        let mut page=json!({"projectId":p,"repository":{"providerId":"17","fullName":"owner/repo","defaultBranch":"main","private":true},
            "kind":"issues","page":1,"hasMore":false,"records":[{"key":"8","externalId":"52","kind":"Pull request",
            "title":"Editor work","state":"open","updatedAt":"2026-01-01","excerpt":"","author":"fixture"}]});
        let first=apply(&mut c,&p,&page).unwrap();let scope=first["link"]["scopeId"].clone();
        let work=Uuid::new_v4().to_string();
        collaboration::dispatch(&mut c,"work.save",&json!({"projectId":p,"id":work,"requestId":Uuid::new_v4().to_string(),
            "title":"Unrelated title","objective":"","status":"Open","nextAction":"Review PR #8","owner":"","area":"","priority":"Normal",
            "links":"https://github.com/owner/repo/pull/8 owner/repo#8 https://github.com/other/private/pull/9"})).unwrap();
        let read=json!({"projectId":p,"kind":"issues","key":"8","githubScope":scope,"githubEvidence":true});
        assert_eq!(shared_status(&c,&p,&read).unwrap()["evidenceShared"],true);
        let save=json!({"kind":"issues","key":"8","externalId":"52","repositoryId":"17","expectedScope":scope,"expectedRevision":"1",
            "evidenceEtags":{"actions":"tag"},"evidence":{"observedUpdatedAt":"2026-01-01","pull":{"data":{"state":"closed","merged":true}},
            "actions":{"identity":"sha","state":"observed","data":{"runs":[{"id":"7","name":"private run","status":"completed","conclusion":"failure"}]}},
            "files":{"data":{"paths":["editor.rs"]}}}});
        let receipt=evidence::save(&mut c,&p,&save).unwrap();
        assert!(evidence::save(&mut c,&p,&save).is_err());
        let component=json!({"id":"editor","sources":[{"path":"editor.rs"}]});
        let links=task_links(&c,&p,&work,&read,&[component]).unwrap();
        assert_eq!(links.len(),1);assert_eq!(links[0]["association"],"work reference");
        assert!(links[0]["reviewHint"].as_str().unwrap().contains("merged"));assert_eq!(links[0]["possibleImpact"]["provenance"],"Inferred");
        for (next, expected) in [("Review PR #8.",1),("Review owner/repo#8",1),("Review other/repo#8",0),
            ("Review https://github.com/other/repo/pull/8",0),("Review item #8",0),("Review issue #8",0),
            ("Verify whether PR #8 has been merged before rollout",1),("Confirm that PR #8 was merged",1),
            ("PR #8 is merged?",1),("Merged PR #8?",1),("Verifica se la PR #8 è integrata prima del rilascio",1)] {
            let other = Uuid::new_v4().to_string();
            collaboration::dispatch(&mut c,"work.save",&json!({"projectId":p,"id":other,"requestId":Uuid::new_v4().to_string(),
                "title":"Review","objective":"","status":"Open","nextAction":next,"owner":"","area":"","priority":"Normal","links":""})).unwrap();
            let refs=task_links(&c,&p,&other,&read,&[]).unwrap();
            assert_eq!(refs.len(),expected,"{next}");
            if expected==1 {
                assert_eq!(refs[0]["association"],"next action reference");
                assert!(refs[0]["reviewHint"].as_str().unwrap().contains("merged"));
            }
        }
        assert_eq!(links[0]["evidence"]["actions"]["runs"][0]["conclusion"],"failure");
        let done=Uuid::new_v4().to_string();
        collaboration::dispatch(&mut c,"work.save",&json!({"projectId":p,"id":done,"requestId":Uuid::new_v4().to_string(),
            "title":"Next increment","objective":"","status":"Open","nextAction":"Review PR #57. The former review of PR #8 is complete.",
            "priority":"Normal","owner":"","area":"","links":""})).unwrap();
        let historical=task_links(&c,&p,&done,&read,&[]).unwrap();
        assert_eq!(historical.len(),1);assert!(historical[0].get("reviewHint").is_none());
        let mut field=read.clone();field["field"]=json!("actions");
        field["revision"]=receipt["revision"].clone();
        assert!(shared_get(&c,&p,&field).unwrap()["value"].as_str().unwrap().contains("private run"));
        field["githubEvidence"]=json!(false);assert!(shared_get(&c,&p,&field).is_err());
        assert!(!task_links(&c,&p,&work,&field,&[]).unwrap()[0].to_string().contains("private run"));
        page["expectedRevision"]=first["link"]["revision"].clone();
        page["records"][0]["updatedAt"]=json!("2026-01-02");
        let second=apply(&mut c,&p,&page).unwrap();
        assert_eq!(shared_get(&c,&p,&read).unwrap()["evidence"]["refreshSuggested"],true);
        page["expectedRevision"]=second["link"]["revision"].clone();
        page["repository"]["private"]=json!(false);
        let reset=apply(&mut c,&p,&page).unwrap();
        assert!(shared_get(&c,&p,&read).is_err());
        let mut reconnected=read.clone();reconnected["githubScope"]=reset["link"]["scopeId"].clone();
        assert!(shared_get(&c,&p,&reconnected).unwrap().get("evidence").is_none());
    }
    #[test]fn terminal_page_discards_later_page_markers_but_keeps_observations(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_owned();
        let mut a=json!({"projectId":p,"repository":{"providerId":"123","fullName":"owner/repo","defaultBranch":"main","private":false},"kind":"issues","page":1,"hasMore":true,"records":[]});
        let first=apply(&mut c,&p,&a).unwrap();
        a["expectedRevision"]=first["link"]["revision"].clone();
        a["page"]=json!(2);
        a["records"]=json!([{"key":"1","externalId":"345","kind":"Issue","title":"Observed","state":"open","updatedAt":"2026-01-01","excerpt":"","author":"owner"}]);
        let second=apply(&mut c,&p,&a).unwrap();
        a["expectedRevision"]=second["link"]["revision"].clone();
        a["page"]=json!(1);
        a["records"]=json!([]);
        a["hasMore"]=json!(false);
        let terminal=apply(&mut c,&p,&a).unwrap();
        assert_eq!(terminal["pages"].as_array().unwrap().len(),1);
        assert_eq!(terminal["counts"]["issues"],1);
        a["expectedRevision"]=terminal["link"]["revision"].clone();
        c.execute("INSERT INTO github_pages(project_id,kind,page,has_more,checked_at) VALUES(?,'issues',2,1,'2026-01-01')",[&p]).unwrap();
        let shared=shared_status(&c,&p,&json!({"githubScope":terminal["link"]["scopeId"]})).unwrap();
        assert_eq!(shared["pageLimitPerKind"],PAGE_LIMIT);
        let compact=shared_status(&c,&p,&json!({"githubScope":terminal["link"]["scopeId"],"budgetBytes":512})).unwrap();
        assert_eq!(compact["observations"][0]["cachedPages"],2);
        assert!(compact["observations"][0].get("lastPage").is_none());
        assert!(compact.get("pageLimitPerKind").is_none());
        let collection=&shared["observations"][0];
        assert_eq!(collection["cachedPages"],2);
        assert_eq!(collection["lastPage"],json!({"number":1,"hasMore":false,"checkedAt":terminal["pages"][0]["checkedAt"]}));
        a["page"]=json!(3);
        assert!(apply(&mut c,&p,&a).is_err());
        a["page"]=json!(1);
        a["notModified"]=json!(true);
        let repaired=apply(&mut c,&p,&a).unwrap();
        assert_eq!(repaired["pages"].as_array().unwrap().len(),1);
        assert_eq!(repaired["counts"]["issues"],1);
    }
}
