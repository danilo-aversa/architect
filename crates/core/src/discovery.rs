//! Bounded cross-domain discovery. Scope is injected by the trusted desktop
//! bridge, never inferred from query text or provided by the MCP caller.
use super::*;
mod observations;
mod packet;
use std::collections::HashSet;
#[derive(Debug)]
pub(super) struct DomainAccessDenied;
impl std::fmt::Display for DomainAccessDenied {
    fn fmt(&self,f:&mut std::fmt::Formatter<'_>)->std::fmt::Result{f.write_str("Requested domain is not shared")}
}
impl std::error::Error for DomainAccessDenied {}
const DOMAINS:[&str;14]=["knowledge","contentBlocks","architecture","documents","work","files","symbols","imports","calls","references","text","register","githubIssues","githubCommits"];
fn enabled(scope:&Value,domain:&str)->bool{
    match domain{
        "knowledge"|"contentBlocks"=>true,
        "architecture"=>scope["architecture"].as_bool()==Some(true),
        "documents"=>scope["documentId"].is_string(),
        "work"=>scope["collaboration"].as_bool()==Some(true),
        "files"|"symbols"|"imports"|"calls"|"references"|"text"=>scope["repositoryScope"].is_string(),
        "register"=>scope["registerId"].is_string(),
        "githubIssues"|"githubCommits"=>scope["githubScope"].is_string(),
        _=>false
    }
}
fn hit(domain:&str,v:&Value,r:&Value,scope:&Value)->Value{
    let title=|key:&str|context::clip(v[key].as_str().unwrap_or(""),128).to_owned();
    let mut pointer=match domain{
        "knowledge"=>json!({"domain":domain,"title":title("title"),"kind":v["kind"],"revision":v["revision"],"id":v["id"]}),
        "contentBlocks"=>json!({"domain":domain,"title":title("title"),"kind":v["kind"],"blockRevision":v["revision"],
            "blockId":v["id"],"id":v["parentId"],"revision":v["parentRevision"],"documentId":v["documentId"],"parentKind":v["parentKind"]}),
        "architecture"=>json!({"domain":domain,"title":title("name"),"kind":v["kind"],"revision":v["revision"],"id":v["id"],"status":v["status"]}),
        "documents"=>json!({"domain":domain,"title":title("title"),"documentId":r["documentId"],"id":v["id"],"revision":v["revision"],"depth":v["depth"]}),
        "work"=>json!({"domain":domain,"title":title("title"),"id":v["id"],"workId":v["workId"],"status":v["status"],"revision":v["revision"]}),
        "files"=>json!({"domain":domain,"path":v["path"],"hash":v["hash"],"generation":r["generation"],"kind":v["kind"]}),
        "symbols"|"imports"|"calls"=>json!({"domain":domain,"title":title("name"),"kind":v["kind"],"path":v["path"],"hash":v["hash"],"generation":r["generation"],"range":v["declarationRange"],"parseStatus":v["parseStatus"]}),
        "references"|"text"=>json!({"domain":domain,"title":title("name"),"kind":v["kind"],"path":v["path"],"hash":v["hash"],
            "generation":r["generation"],"range":v["range"],"parseStatus":v["parseStatus"],"evidence":v["evidence"]}),
        "register"=>json!({"domain":domain,"registerId":scope["registerId"],"rowId":v["id"],"position":v["position"]}),
        "githubIssues"|"githubCommits"=>json!({"domain":domain,"repositoryId":r["repositoryId"],"key":v["key"],"title":title("title"),"kind":v["kind"],"state":v["state"],"url":v["url"],"provenance":"Observed"}),
        _=>Value::Null
    };
    for key in ["bodyOffset","supersededBy","matchBasis","occurredOn","modelMatch"] {
        if let Some(value) = v.get(key) { pointer[key] = value.clone(); }
    }
    pointer
}
fn query_domain(c:&mut Connection,p:&str,q:&str,domain:&str,scope:&Value,n:i64)->Result<(Vec<Value>,bool,bool)>{
    let mut a=json!({"projectId":p,"query":q,"limit":n,"budgetBytes":32768});
    let r=match domain{
        "knowledge"=>context::dispatch(c,"context.search",&a)?,
        "contentBlocks"=>{
            let mut knowledge=content_blocks::index::search(c,p,None,&a)?;
            if let Some(document)=scope["documentId"].as_str(){
                let document=content_blocks::index::search(c,p,Some(document),&a)?;
                let k=knowledge["items"].as_array().cloned().unwrap_or_default();
                let d=document["items"].as_array().cloned().unwrap_or_default();
                let more=k.len()+d.len()>n as usize||knowledge["nextOffset"].is_number()||document["nextOffset"].is_number();
                let items=(0..n as usize).flat_map(|i|[k.get(i),d.get(i)]).flatten().take(n as usize).cloned().collect::<Vec<_>>();
                knowledge["items"]=json!(items);
                knowledge["nextOffset"]=json!(more.then_some(n));
            }
            knowledge
        },
        "architecture"=>architecture::dispatch(c,"architecture.shared.search",&a)?,
        "documents"=>{a["documentId"]=scope["documentId"].clone();documents::dispatch(c,"document.shared.outline",&a)?},
        "work"=>shared::dispatch(c,"shared.work.list",&a)?,
        "files"|"symbols"|"imports"|"calls"|"references"|"text"=>{
            a["repositoryScope"]=scope["repositoryScope"].clone();a["kind"]=json!(domain);
            repository::dispatch(c,"repository.shared.search",&a)?
        },
        "githubIssues"|"githubCommits"=>{a["githubScope"]=scope["githubScope"].clone();a["kind"]=json!(if domain=="githubIssues"{"issues"}else{"commits"});github_cache::dispatch(c,"github.shared.search",&a)?},
        "register"=>{
            // A row pointer is enough for discovery. Do not copy cell values.
            a["registerId"]=scope["registerId"].clone();
            let meta=registers::dispatch(c,"register.get",&a)?;
            let Some(col)=meta["columns"].as_array().and_then(|v|v.first())else{return Ok((Vec::new(),false,false));};
            a["columnIds"]=json!([col["id"]]);
            registers::dispatch(c,"register.query",&a)?
        },
        _=>bail!("Unknown discovery domain")
    };
    let items=r["items"].as_array().ok_or_else(||anyhow!("Invalid discovery response"))?.iter().map(|v|hit(domain,v,&r,scope)).collect();
    let more=r["nextOffset"].is_number()||r["nextCursor"].is_string();
    let incomplete_key = match domain {
        "calls" => "incompleteCallFiles",
        "references" => "incompleteReferenceFiles",
        "text" => "incompleteTextFiles",
        _ => "incompleteSyntaxFiles",
    };
    let partial=r["partialInventory"]==true||r[incomplete_key].as_u64().unwrap_or(0)>0
        ||r["watchPending"]==true||r["watchFaulted"]==true||r["scanStatus"]=="scanning";
    Ok((items,more,partial))
}
pub(super) fn search(c:&mut Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;get_project(c,p)?;
    let q=field(a,"query",512,true)?.trim();
    ensure!(!q.is_empty(),"Use a targeted project query");
    let scope=a.get("grant").ok_or_else(||anyhow!("Discovery requires a connection grant"))?;
    let domains=match a.get("domains"){
        Some(v) if !v.is_null()=>{
            let arr=v.as_array().ok_or_else(||anyhow!("Domains must be an array"))?;
            ensure!(!arr.is_empty()&&arr.len()<=DOMAINS.len(),"Invalid domain selection");
            let mut seen=HashSet::new();let mut result=Vec::new();
            for v in arr{let d=v.as_str().ok_or_else(||anyhow!("Invalid domain"))?;
                ensure!(DOMAINS.contains(&d)&&seen.insert(d),"Unknown or repeated domain");
                if !enabled(scope,d){return Err(DomainAccessDenied.into());}result.push(d);}
            result
        },
        _=>DOMAINS.iter().copied().filter(|d|!matches!(*d,"imports"|"calls"|"references"|"text")&&enabled(scope,d)).collect()
    };
    let n=a.get("perDomain").and_then(Value::as_i64).unwrap_or(3).clamp(1,5);
    let b=context::budget(a);let mut groups=Vec::new();let mut status=Vec::new();let mut upstream=Vec::new();
    for d in domains{
        match query_domain(c,p,q,d,scope,n){
            Ok((items,more,partial))=>{status.push(json!({"domain":d,"state":if partial{"partial"}else{"ok"},"more":more||!items.is_empty()}));groups.push(items);upstream.push(more);},
            // An unavailable snapshot is not the same as a successful search
            // with zero hits. Do not expose host paths from filesystem errors.
            Err(_)=>{status.push(json!({"domain":d,"state":"unavailable","more":false}));groups.push(Vec::new());upstream.push(false);}
        }
    }
    let mut result=json!({"items":[],"domains":status,"query":context::clip(q,128)});
    ensure!(context::fits(&result,b)?,"Budget too small for selected domains; choose fewer domains");
    // Interleave instead of exhausting the budget on the first domain.
    let mut consumed=vec![0usize;groups.len()];
    let mut hints = Vec::new();
    for rank in 0..n as usize{
        let mut order: Vec<_> = (0..groups.len()).collect();
        order.sort_by_key(|i| !groups[*i].get(rank).is_some_and(|item|
            ["id","title","path","workId"].iter().any(|key| item[*key].as_str().is_some_and(|s| s.eq_ignore_ascii_case(q)))));
        for i in order {
            let group=&groups[i];
            let Some(item)=group.get(rank)else{continue;};
            if consumed[i]!=rank{continue;}
            let mut candidate = item.clone();
            let hint = candidate.as_object_mut().and_then(|v| v.remove("modelMatch"));
            result["items"].as_array_mut().unwrap().push(candidate);
            // Count the final pagination flag with the item it describes.
            result["domains"][i]["more"] = json!(upstream[i] || rank + 1 < group.len());
            if !context::fits(&result,b)?{
                result["items"].as_array_mut().unwrap().pop();
                result["domains"][i]["more"] = json!(true);
                continue;
            }
            if let Some(hint) = hint {
                hints.push(("items",result["items"].as_array().unwrap().len()-1, hint));
            }
            consumed[i]+=1;
        }
    }
    let reply = architecture::with_model_matches(context::bounded(result,b)?,b,hints)?;
    observations::attach(c,a,reply,None,None)
}
// Resolve canonical UUIDs in the existing authored links field. Keep the
// original text authoritative and never guess a missing or shortened ID.
pub(super) fn linked_uuids(links: &str) -> impl Iterator<Item=Uuid> + '_ {
    links.split(|c: char| !(c.is_alphanumeric() || c == '-' || c == '_'))
        .filter(|s| s.len() == 36).filter_map(|s| Uuid::parse_str(s).ok())
}

fn work_references(c: &Connection, project: &str, work: &Value, document: Option<&str>, search: Option<&Value>, result: &mut Value, budget: usize) -> Result<Vec<(usize, String, String)>> {
    // The authored links field is bounded to 4096 bytes. Resolve the visible
    // subset in authored order without counting unrelated IDs against a page.
    let mut seen = HashSet::new();
    let links = work["links"].as_str().unwrap_or("");
    let ids = linked_uuids(links).filter(|id| seen.insert(*id)).collect::<Vec<_>>();
    let mut shortened = Vec::new();
    if ids.is_empty() { return Ok(shortened); }
    let references = serde_json::to_string(&ids)?;
    // The next action can prioritize an existing link, never add one. An
    // explicit search match still has first choice of the available space.
    let action = linked_uuids(work["nextAction"].as_str().unwrap_or(""))
        .filter(|id| seen.contains(id)).collect::<Vec<_>>();
    // Follow the existing explicit search ranking across eligible direct links.
    // Recheck visibility and scope when resolving pointers. No section bodies.
    let hits = search.and_then(|v| v["items"].as_array()).map(Vec::as_slice).unwrap_or_default();
    let focus = hits.iter().find(|v| matches!(v["domain"].as_str(),Some("knowledge" | "documents"))
        && v["id"].as_str().and_then(|s| Uuid::parse_str(s).ok()).is_some_and(|id| seen.contains(&id)));
    let exact = focus.and_then(|v| v["id"].as_str()).zip(search.and_then(|v| v["query"].as_str()))
        .is_some_and(|(id, query)| id.eq_ignore_ascii_case(query));
    let mut lookup = c.prepare("WITH refs AS (SELECT key,value FROM json_each(?2)), visible AS (
        SELECT n.id,n.kind,n.title,n.revision,n.summary,n.provenance,n.occurred_on,r.key,0 AS is_doc
        FROM refs r CROSS JOIN notes n ON n.id=r.value
        WHERE n.project_id=?1 AND n.visibility='AI' AND n.archived=0
        UNION ALL
        SELECT d.id,'document',d.title,d.revision,NULL,NULL,NULL,r.key,1
        FROM refs r JOIN documents d ON d.id=r.value
        WHERE d.project_id=?1 AND d.id=?3 AND d.archived=0
        UNION ALL
        SELECT s.id,'section',s.title,s.revision,NULL,NULL,NULL,r.key,1
        FROM refs r CROSS JOIN document_sections s ON s.id=r.value JOIN documents d ON d.id=s.document_id
        WHERE d.project_id=?1 AND d.id=?3 AND d.archived=0 AND s.archived=0
    ) SELECT *, id IN (SELECT value FROM json_each(?6)) AS mentioned FROM visible
      ORDER BY CASE WHEN id=?4 AND is_doc=?5 AND kind<>'document' THEN -2
                    WHEN mentioned THEN -1 ELSE is_doc END,key")?;
    let mut visible = lookup.query(params![project,references,document,focus.and_then(|v| v["id"].as_str()),
        focus.is_some_and(|v| v["domain"] == "documents"),serde_json::to_string(&action)?])?;
    let keys = ["linkedKnowledge","linkedDocuments"];
    let mut selected = [Vec::new(),Vec::new()];
    let mut notes_full = false;
    let mut spare = budget.saturating_sub(context::wire_size(result)?);
    let wrapper = context::wire_size(&json!([]))? - 2;
    while let Some(row) = visible.next()? {
        let group = row.get::<_,usize>(8)?;
        if notes_full && group == 0 { continue; }
        let title: String = row.get(2)?;
        let mut item = json!({"id":row.get::<_,String>(0)?,"kind":row.get::<_,String>(1)?,
            "title":context::clip(&title,128),"revision":row.get::<_,i64>(3)?.to_string()});
        let summary: Option<String> = row.get(4)?;
        if let Some(text) = &summary {
            item["summary"] = json!(context::clip(text,180));
            item["provenance"] = json!(row.get::<_,String>(5)?);
            if item["kind"]=="Event" { item["occurredOn"]=json!(row.get::<_,Option<String>>(6)?); }
            chronology::include_successor(c, project, &mut item)?;
        } else if item["kind"] == "section" {
            item["documentId"] = json!(document);
        }
        let requested = focus.filter(|v| v["id"] == item["id"] && v["documentId"] == item["documentId"]
            && item["kind"] != "document");
        let priority = requested.is_some() || row.get::<_,bool>(9)?;
        if let Some(offset) = requested.filter(|v| v["revision"] == item["revision"]).and_then(|v| v.get("bodyOffset")) {
            item["bodyOffset"] = offset.clone();
        }
        // The first item adds a named array to a nonempty object. Subsequent
        // entries only add a comma. Count both after MCP escaping.
        let overhead = if selected[group].is_empty() {
            context::wire_size(&json!({(keys[group]):[]}))? - wrapper - 1
        } else { 1 };
        let cost = |v:&Value| -> Result<usize> { Ok(context::wire_size(v)? - wrapper + overhead) };
        let mut size = cost(&item)?;
        if size > spare {
            if summary.is_none() {
                item.as_object_mut().unwrap().remove("title");
                size = cost(&item)?;
            } else if priority && item["summary"] != "" {
                item.as_object_mut().unwrap().remove("summary");
                item["truncatedFields"] = if item["title"] == title {
                    json!(["summary"])
                } else { json!(["title","summary"]) };
                size = cost(&item)?;
            }
        }
        // A visible link selected by the caller can use part of an already
        // clipped objective. Keep complete fields and the next action intact.
        if size > spare && exact && requested.is_some() {
            if let Some(prefix) = result["work"]["objectiveExcerpt"].as_str()
                .filter(|&v| v != work["objective"] && size <= spare + v.len()) {
                let left = (spare + prefix.len()).saturating_sub(size + packet::SHORT_REVISION_BYTES);
                if left >= 80 {
                    result["work"]["objectiveExcerpt"] = json!(context::clip(prefix,left));
                } else {
                    result["work"].as_object_mut().unwrap().remove("objectiveExcerpt");
                }
                spare = budget.saturating_sub(context::wire_size(result)?);
            }
        }
        if size > spare {
            if result["linksOmitted"] == false {
                result["linksOmitted"] = json!(true);
                spare += 1; // JSON true is one byte shorter than false.
            }
            if !priority {
                if document.is_none() || group == 1 { break; }
                notes_full = true;
            }
            continue;
        }
        spare -= size;
        let clipped = summary.filter(|s| item.get("summary").is_some() && (item["title"] != title || item["summary"] != *s));
        selected[group].push((row.get::<_,usize>(7)?,item,clipped.map(|s|(title,s))));
    }
    for (key,mut entries) in keys.into_iter().zip(selected) {
        if entries.is_empty() { continue; }
        entries.sort_by_key(|row| row.0);
        let mut items = Vec::with_capacity(entries.len());
        for (_,item,fields) in entries {
            if let Some((title,summary)) = fields { shortened.push((items.len(),title,summary)); }
            items.push(item);
        }
        result[key] = Value::Array(items);
    }
    Ok(shortened)
}
// Every preview is a prefix of architecture_relationships(targetKind=source).
// Leave a usable offset only when the packet also carries the scan generation.
fn append_source(item: &mut Value, anchor: &Value, more: bool, spare: &mut usize) -> Result<()> {
    let mut next = item.clone();
    let fields = next.as_object_mut().unwrap();
    let sources = fields.entry("sources").or_insert_with(|| json!([])).as_array_mut().unwrap();
    sources.push(anchor.clone());
    let count = sources.len();
    if more {
        fields.insert("nextSourceOffset".into(), json!(count));
    } else {
        fields.remove("sourcesOmitted");
        fields.remove("nextSourceOffset");
    }
    let cost = context::wire_size(&next)?.saturating_sub(context::wire_size(item)?);
    if cost <= *spare {
        *item = next;
        *spare -= cost;
    }
    Ok(())
}

// A missing repository index cannot block a task. Defer the last anchor of
// short lists so it never displaces a handoff, GitHub link or search hit.
fn component_sources(c: &Connection, project: &str, scope: &Value, result: &mut Value, budget: usize) -> Result<Vec<(usize,Value)>> {
    const PREVIEW: usize = 2;
    let Some(repository) = scope["repositoryScope"].as_str() else { return Ok(Vec::new()); };
    let args=json!({"repositoryScope":repository,"budgetBytes":4096});
    let mut expanded=HashSet::new();
    let mut pages=Vec::new();
    for index in 0..result["linkedArchitecture"].as_array().unwrap().len() {
        let entity=result["linkedArchitecture"][index]["id"].as_str().unwrap().to_owned();
        if !expanded.insert(entity.clone()) { continue; }
        let page=match architecture::shared_sources(c,project,&entity,&args,(PREVIEW+1) as i64,0) {
            Ok(page) => page,
            Err(_) => { result["linksOmitted"]=json!(true); break; },
        };
        if page["items"].as_array().unwrap().is_empty() { continue; }
        result["linkedArchitecture"][index]["sourcesOmitted"]=json!(true);
        if !context::fits(result,budget)? {
            result["linkedArchitecture"][index].as_object_mut().unwrap().remove("sourcesOmitted");
            result["linksOmitted"]=json!(true);
            break;
        }
        pages.push((index,page));
    }
    // Give each component a first anchor before spending space on second anchors.
    let mut spare = budget.saturating_sub(context::wire_size(result)?);
    for position in 0..PREVIEW {
        for (index,page) in &pages {
            let item = &mut result["linkedArchitecture"][*index];
            if item["sources"].as_array().map_or(0, Vec::len) != position { continue; }
            let anchors = page["items"].as_array().unwrap();
            if let Some(edge) = anchors.get(position) {
                let more = position + 1 < anchors.len() || page["nextOffset"].is_number();
                append_source(item, &edge["source"], more, &mut spare)?;
            }
        }
    }
    // Only keep an extra anchor if it would finish the component in one step.
    Ok(pages.into_iter().filter_map(|(index,mut page)| {
        (page["nextOffset"].is_null() && page["items"][PREVIEW].is_object()
            && result["linkedArchitecture"][index]["nextSourceOffset"] == PREVIEW)
            .then(|| (index, page["items"][PREVIEW]["source"].take()))
    }).collect())
}
fn task_architecture(c:&Connection,p:&str,w:&str,knowledge_ids:&[String],limit:i64,offset:i64)->Result<Vec<Value>> {
    let mut st=c.prepare("SELECT a.id,a.name,a.kind,a.status,a.revision,e.relation,
        CASE WHEN e.target_kind='note' THEN e.target_id END
        FROM architecture_edges e JOIN architecture_entities a ON a.project_id=e.project_id AND a.id=e.from_id
        WHERE e.project_id=?1 AND e.archived=0 AND a.archived=0 AND (
            (e.target_kind='work' AND e.target_id=?2) OR
            (e.target_kind='note' AND e.target_id IN (SELECT n.id FROM json_each(?3) ref JOIN notes n ON n.id=ref.value
                WHERE n.project_id=?1 AND n.visibility='AI' AND n.archived=0)))
        ORDER BY e.target_kind='work' DESC,a.name,a.id,e.id LIMIT ?4 OFFSET ?5")?;
    let rows=st.query_map(params![p,w,serde_json::to_string(knowledge_ids)?,limit,offset],|r|{
        let title:String=r.get(1)?;
        let mut item=json!({"id":r.get::<_,String>(0)?,"title":context::clip(&title,120),
            "kind":r.get::<_,String>(2)?,"status":r.get::<_,String>(3)?,
            "revision":r.get::<_,i64>(4)?.to_string(),"relation":r.get::<_,String>(5)?});
        if let Some(note)=r.get::<_,Option<String>>(6)? { item["viaKnowledgeId"]=json!(note); }
        Ok(item)
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

// Only prioritize declarations already selected for this task's area and grant.
fn reserve_rules(result: &mut Value, page: &mut Value, query: Option<&str>, budget: usize) -> Result<()> {
    let more = !page["nextCursor"].is_null();
    let rules = page["items"].as_array_mut().unwrap();
    if let Some(q) = query.map(str::trim).filter(|q| !q.is_empty()) {
        let target = rules.iter().position(|v| v["id"] == q)
            .or_else(|| rules.iter().position(|v| v["title"] == q));
        if let Some(i) = target { rules[..=i].rotate_right(1); }
    }
    let pointer = |v: &Value| json!({"id":v["id"],"revision":v["revision"],"title":v["title"],"detailOnRequest":true});
    if let Some(rule) = rules.first() {
        result["rules"] = json!([rule]);
    }
    // Reserve the first rule and the action, then identify the remaining
    // rules in standing_rules order before expanding additional excerpts.
    let used = context::wire_size(result)?;
    if used > budget {
        if let Some(first) = rules.first() { result["rules"][0] = pointer(first); }
        if !context::fits(result, budget)? {
            result["work"].as_object_mut().unwrap().remove("nextActionExcerpt");
        }
        if !rules.is_empty() && !context::fits(result, budget)? {
            result["rules"][0].as_object_mut().unwrap().remove("title");
            if !context::fits(result, budget)? { result["rules"] = json!([]); }
        }
        ensure!(context::fits(result, budget)?, "Task area and identity exceed budget. Request a larger budget");
    } else if rules.len() > 1 {
        let empty = context::wire_size(&json!([]))?;
        let mut spare = budget - used;
        for rule in rules.iter().skip(1) {
            let item = pointer(rule);
            // Measure a single array entry and its comma after MCP escaping.
            let cost = context::wire_size(&json!([item]))? - empty + 1;
            if cost > spare { break; }
            result["rules"].as_array_mut().unwrap().push(item);
            spare -= cost;
        }
    }
    if more || result["rules"].as_array().unwrap().len() < rules.len() {
        result["rulesStatus"] = json!("more");
    }
    Ok(())
}

// Explicit task context: authoritative Work Item plus direct authored links,
// then optional lexical discovery. One response budget, no execution gate.
pub(super) fn task(c:&mut Connection,a:&Value)->Result<Value>{
    task_for(c,a,None)
}

pub(super) fn task_for(c: &mut Connection, a: &Value, bound: Option<&Value>) -> Result<Value> {
    let p=id(a,"projectId")?;let b=context::budget(a);
    let scope=a.get("grant").ok_or_else(||anyhow!("Task context requires a connection grant"))?;
    let worker = bound.map(|slot| id(slot,"id")).transpose()?;
    ensure!(scope["collaboration"]==true||worker.is_some(),"Work sharing not enabled");
    let work_id=collaboration::work_read_id(c,p,a,worker)?;
    let w=work_id.as_str();
    let work=collaboration::dispatch(c,"work.get",&json!({"projectId":p,"id":w}))?;
    if !a["architectureOffset"].is_null() {
        ensure!(scope["architecture"]==true,"Architecture sharing not enabled");
        let offset = a["architectureOffset"].as_u64().and_then(|n| u32::try_from(n).ok())
            .ok_or_else(||anyhow!("Use a nonnegative architectureOffset"))? as i64;
        let references = linked_uuids(work["links"].as_str().unwrap_or("")).map(|id| id.to_string()).collect::<Vec<_>>();
        let mut rows = task_architecture(c,p,w,&references,21,offset)?;
        let more = rows.len() > 20;
        rows.truncate(20);
        return context::shared_page(a,rows,more,offset,json!({"id":w,"workId":work["workId"]}));
    }
    let clip=|k:&str,n:usize|context::clip(work[k].as_str().unwrap_or(""),n).to_owned();
    let area=work["area"].as_str().unwrap_or("").trim();
    // Reuse the Knowledge position read before the rules, even if the packet is unchanged.
    let (mut rule_page,position)=context::rules_with_position(c,&json!({"projectId":p,"ruleArea":area,"budgetBytes":32768,"limit":30}))?;
    let mut result=json!({"projectId":p,"changeCursor":rule_page["changeCursor"],"work":{"id":w,"workId":work["workId"],"revision":work["revision"],"title":clip("title",120),"status":work["status"],"nextActionExcerpt":clip("nextAction",120)},
        "linkedArchitecture":[],"linkedMore":false,"searchHits":[],"searchDomains":[],"searchOmitted":false,"rules":[],"ruleArea":area,"rulesStatus":"all pointers","linksOmitted":false});
    reserve_rules(&mut result, &mut rule_page, a["query"].as_str(), b)?;
    result["work"]["objectiveExcerpt"] = json!(clip("objective",200));
    if !context::fits(&result,b)? { result["work"].as_object_mut().unwrap().remove("objectiveExcerpt"); }
    let bound_chat=if let Some(slot)=worker{
        let chat=collaboration::dispatch(c,"chat.get",&json!({"projectId":p,"id":slot}))?;
        result["chat"]=json!({"slotId":slot,"conversationId":chat["conversationId"],"revision":chat["revision"],"availability":chat["availability"],"assignmentId":chat["assignmentId"],"deliveryId":chat["deliveryId"]});
        if !context::fits(&result,b)?{result.as_object_mut().unwrap().remove("chat");}
        Some(chat)
    }else{None};
    let rules = rule_page["items"].as_array().unwrap();
    if !rules.is_empty() {
        let mut spare = b.saturating_sub(context::wire_size(&result)?);
        for (item, rule) in result["rules"].as_array_mut().unwrap().iter_mut().zip(rules) {
            if item.get("excerpt").is_some() { continue; }
            let extra = context::wire_size(rule)?.saturating_sub(context::wire_size(item)?);
            if extra <= spare {
                *item = rule.clone();
                spare -= extra;
            }
        }
    }
    if let Some(chat)=bound_chat.as_ref().filter(|_| result["chat"].is_object()) {
        let detail=&mut result["chat"];
        if let Some(brief)=chat["currentAssignment"]["payload"]["brief"].as_str() {
            detail["assignmentExcerpt"]=json!(context::clip(brief,180));
        }
        if let Some(delivery)=collaboration::last_work_delivery(c,p,chat,w)? { detail["lastWorkDelivery"]=delivery; }
        if !context::fits(&result,b)? {
            let item=result["chat"].as_object_mut().unwrap();
            item.remove("assignmentExcerpt");
            item.remove("lastWorkDelivery");
        }
    }
    let query=match a.get("query"){None|Some(Value::Null)=>clip("title",512),Some(_)=>field(a,"query",512,true)?.trim().to_owned()};
    let found = if query.trim().is_empty() { None } else {
        Some(search(c,&json!({"projectId":p,"query":query,"grant":scope,"perDomain":2,"budgetBytes":32768}))?)
    };
    let explicit = found.as_ref().filter(|_| a["query"].is_string());
    let shortened=work_references(c,p,&work,scope["documentId"].as_str(),explicit,&mut result,b)?;
    let mut last_sources = Vec::new();
    if scope["architecture"]==true{
        let knowledge_ids = result["linkedKnowledge"].as_array().into_iter().flatten()
            .filter_map(|v| v["id"].as_str().map(str::to_owned)).collect::<Vec<_>>();
        let rows = task_architecture(c,p,w,&knowledge_ids,9,0)?;
        result["linkedMore"]=json!(!rows.is_empty());
        for v in rows.iter().take(8){
            result["linkedArchitecture"].as_array_mut().unwrap().push(v.clone());
            if !context::fits(&result,b)?{result["linkedArchitecture"].as_array_mut().unwrap().pop();break;}
        }
        result["linkedMore"]=json!(result["linkedArchitecture"].as_array().unwrap().len()<rows.len());
        last_sources = component_sources(c,p,scope,&mut result,b)?;
    }
    let mut optional_budget = b;
    if scope["githubScope"].is_string(){
        result["githubLinks"]=json!([]);result["githubLinksMore"]=json!(true);
        if context::fits(&result,optional_budget)?{
            if let Ok(links)=github_cache::task_links(c,p,w,scope,result["linkedArchitecture"].as_array().unwrap()){
                // The cache returns explicit references before inferred mentions.
                // Keep the last direct link's delivery facts ahead of those mentions.
                let last_direct = links.iter().rposition(|v| v["associationProvenance"] != "Inferred");
                for (i, v) in links.iter().take(8).enumerate() {
                    result["githubLinks"].as_array_mut().unwrap().push(v.clone());
                    if context::fits(&result, optional_budget)? { continue; }
                    let link = &mut result["githubLinks"][i];
                    link.as_object_mut().unwrap().remove("possibleImpact");
                    if Some(i) == last_direct && link["evidence"].is_object() {
                        github_cache::shorten_evidence(link);
                        // githubLinksMore may also grow from true to false.
                        let with_revision = b.saturating_sub(packet::SHORT_REVISION_BYTES + 1);
                        if context::fits(&result, with_revision)? {
                            optional_budget = with_revision;
                            continue;
                        }
                    }
                    result["githubLinks"][i]["detailOnRequest"] = json!(true);
                    result["githubLinks"][i].as_object_mut().unwrap().remove("evidence");
                    if !context::fits(&result, optional_budget)? {
                        result["githubLinks"].as_array_mut().unwrap().pop();
                        break;
                    }
                }
                result["githubLinksMore"]=json!(result["githubLinks"].as_array().unwrap().len()<links.len());
            }
        }else{result.as_object_mut().unwrap().remove("githubLinks");result.as_object_mut().unwrap().remove("githubLinksMore");}
    }
    let mut hints = Vec::new();
    if let Some(mut found) = found {
        result["searchDomains"]=found["domains"].clone();
        if !context::fits(&result,optional_budget)?{result["searchDomains"]=json!([]);result["searchOmitted"]=json!(true);}
        else{
            for v in found["items"].as_array_mut().unwrap(){
                if v["domain"]=="work"&&v["id"]==w{continue;}
                let github_kind=match v["domain"].as_str(){
                    Some("githubIssues")=>Some("issues"),Some("githubCommits")=>Some("commits"),_=>None,
                };
                if github_kind.is_some_and(|kind|result["githubLinks"].as_array().is_some_and(|items|
                    items.iter().any(|link|link["kind"]==kind && link["key"]==v["key"]
                        && link["repositoryId"]==v["repositoryId"]))){continue;}
                let linked_fields: &[&str] = match v["domain"].as_str() {
                    Some("documents") => &["linkedDocuments"],
                    Some("knowledge") => &["rules", "linkedKnowledge"],
                    Some("architecture") => &["linkedArchitecture"],
                    _ => &[],
                };
                let existing = linked_fields.iter().find_map(|&key| {
                    let index = result[key].as_array()?.iter().position(|item|
                        item["id"] == v["id"] && item["documentId"] == v["documentId"])?;
                    Some((key,index))
                });
                let hint = v.as_object_mut().and_then(|v| v.remove("modelMatch"));
                if let Some((key,index)) = existing {
                    if let Some(hint) = hint.filter(|_| result[key][index]["revision"] == v["revision"]) {
                        hints.push((key,index,hint));
                    }
                    if let Some(offset) = v.get("bodyOffset") {
                        // A passage is only valid for the revision searched.
                        if result[key][index]["revision"] != v["revision"] {
                            result["searchOmitted"] = json!(true);
                            continue;
                        }
                        if result[key][index]["bodyOffset"] == *offset { continue; }
                        result[key][index]["bodyOffset"] = offset.clone();
                        if !context::fits(&result,optional_budget)? {
                            result[key][index].as_object_mut().unwrap().remove("bodyOffset");
                            result["searchOmitted"] = json!(true);
                        }
                    }
                    continue;
                }
                result["searchHits"].as_array_mut().unwrap().push(v.take());
                if !context::fits(&result,optional_budget)?{result["searchHits"].as_array_mut().unwrap().pop();result["searchOmitted"]=json!(true);}
                else if let Some(hint) = hint {
                    hints.push(("searchHits", result["searchHits"].as_array().unwrap().len()-1, hint));
                }
            }
        }
    }
    // Spend at most one search excerpt on richer previews, after all links,
    // rules and search hits. Reserve space for both revision and feed cursors.
    let clipped = shared::clipped_work_fields(&result["work"], &work);
    if !shortened.is_empty() || !clipped.is_empty() {
        let mut spare = b.saturating_sub(context::wire_size(&result)? + 256).min(512);
        for (index,title,summary) in shortened {
            let item = &mut result["linkedKnowledge"][index];
            let before = context::wire_size(item)?;
            context::fit_metadata(item, &title, &summary, before + spare)?;
            spare = spare.saturating_sub(context::wire_size(item)?.saturating_sub(before));
        }
        shared::fit_work_fields(&mut result["work"], &work, clipped, spare)?;
    }
    // Only an already shortened objective may give up part of its preview
    // for the handoff or a short revision. Keep all selected links intact.
    let len = result["work"]["objectiveExcerpt"].as_str().map_or(0,str::len);
    let reclaim = if len < s(&work,"objective")?.len() { len / 2 } else { 0 };
    let mut target = b;
    if let Some(slot) = bound.filter(|_| result["chat"].is_object()) {
        let note = collaboration::handoff_note(c,slot)?;
        if !note.is_null() {
            let used = context::wire_size(&result)?;
            target = used.max(b.saturating_sub(256));
            coordinator_api::show_handoff(note,&mut result,"chat",b.max(used + reclaim))?;
        }
    }
    if reclaim > 0 {
        let used = context::wire_size(&result)?;
        let with_revision = b.saturating_sub(packet::SHORT_REVISION_BYTES);
        if used.saturating_sub(with_revision) <= reclaim { target = target.min(with_revision); }
        let excess = used.saturating_sub(target).min(reclaim);
        if excess > 0 {
            result["work"]["objectiveExcerpt"] = json!(clip("objective",len - excess));
        }
    }
    if !last_sources.is_empty() {
        let mut spare = b.saturating_sub(context::wire_size(&result)? + 256);
        for (index,anchor) in last_sources {
            append_source(&mut result["linkedArchitecture"][index], &anchor, false, &mut spare)?;
        }
    }
    let result=architecture::with_model_matches(result,b.saturating_sub(256),hints)?;
    let reply=packet::finish(result,scope,&query,a["knownPacketRevision"].as_str(),b)?;
    let reply = context::with_resume_cursor(reply,position,b)?;
    observations::attach(c,a,reply,Some(&work),bound_chat.as_ref())
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn discovery_pins_only_the_pointers_left_in_the_final_reply() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let project = super::super::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let key = Uuid::new_v4().to_string();
        let doc = Uuid::new_v4().to_string();
        context::dispatch(c,"context.create",&json!({"projectId":project,"id":key,"title":"Terminal",
            "kind":"Note","provenance":"Observed","summary":"Transfer","body":"Depart North"}))?;
        documents::dispatch(c,"document.save",&json!({"projectId":project,"id":doc,"title":"Guide","summary":""}))?;
        documents::dispatch(c,"document.section.save",&json!({"projectId":project,"documentId":doc,
            "id":key,"title":"Terminal","body":"Departure"}))?;
        let work = Uuid::new_v4().to_string();
        let mut row = json!({"projectId":project,"id":work,"requestId":Uuid::new_v4().to_string(),
            "title":"Terminal","objective":"Inspect","status":"Open","nextAction":"Check North",
            "area":"","owner":"","priority":"Normal","links":format!("{doc}, {key}")});
        super::super::dispatch(c,"work.save",&row)?;
        let mut args = json!({"projectId":project,"query":"Terminal","budgetBytes":4096,
            "domains":["knowledge","documents","work"],"grant":{"documentId":doc,"collaboration":true}});
        let plain = search(c,&args)?;
        args["trackRevisions"] = json!(true);
        let mut tracked = search(c,&args)?;
        let pins = tracked.as_object_mut().unwrap().remove("revisionPins").context("Missing observations")?;
        assert_eq!(plain,tracked);
        let find = |domain:&str| pins.as_array().unwrap().iter().find(|r| r["domain"] == domain).unwrap();
        assert_eq!(find("knowledge")["id"],key);
        assert_eq!(find("documents")["id"],key);
        assert_ne!(find("knowledge")["revisionPin"],find("documents")["revisionPin"]);
        assert_eq!(find("work")["revisionAlias"],"W-0001");

        args["id"] = json!(work);
        let packet = task(c,&args)?;
        assert_eq!(packet["revisionPins"].as_array().unwrap().len(),3);
        assert!(packet["revisionPins"].as_array().unwrap().iter().all(|v|pins.as_array().unwrap().contains(v)));
        args["knownPacketRevision"] = packet["packetRevision"].clone();
        let same = task(c,&args)?;
        assert_eq!(same["unchanged"],true);
        assert!(same.get("revisionPins").is_none());
        row["revision"] = json!("1");
        row["requestId"] = json!(Uuid::new_v4().to_string());
        row["nextAction"] = json!("Reviewed");
        super::super::dispatch(c,"work.save",&row)?;
        let delta = task(c,&args)?;
        assert_eq!(delta["changed"]["work"]["revision"],"2");
        assert_eq!(delta["revisionPins"].as_array().unwrap().len(),1);
        assert_ne!(delta["revisionPins"][0]["revisionPin"],find("work")["revisionPin"]);
        Ok(())
    }

    #[test]
    fn packet_position_tracks_visible_changes_independently_of_task_revision() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = super::super::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let mut work = json!({"projectId":p,"id":Uuid::new_v4().to_string(),"requestId":Uuid::new_v4().to_string(),
            "title":"Shift change","objective":"Preserve inventory","status":"Open","nextAction":"",
            "area":"","owner":"","priority":"Normal","links":""});
        super::super::dispatch(c,"work.save",&work)?;
        let mut args = json!({"projectId":p,"id":work["id"],"query":"barcodes","grant":{"collaboration":true}});
        let first = task(c,&args)?;
        assert!(first["resumeCursor"].is_string());
        args["knownPacketRevision"] = first["packetRevision"].clone();

        let id = Uuid::new_v4().to_string();
        context::dispatch(c,"context.create",&json!({"projectId":p,"id":id,"kind":"Note",
            "title":"Delivery","summary":"Updated manifest","body":"","provenance":"Observed"}))?;
        let same = task(c,&args)?;
        assert_eq!(same["unchanged"],true);
        assert_ne!(same["resumeCursor"],first["resumeCursor"]);
        let feed = context::dispatch(c,"context.changes",&json!({"projectId":p,
            "since":first["resumeCursor"],"until":same["resumeCursor"]}))?;
        assert_eq!(feed["items"][0]["id"],id);
        assert_eq!(feed["nextSince"],same["resumeCursor"]);

        work["revision"] = first["work"]["revision"].clone();
        work["requestId"] = json!(Uuid::new_v4().to_string());
        work["title"] = json!("Shift handoff");
        super::super::dispatch(c,"work.save",&work)?;
        let delta = task(c,&args)?;
        assert_eq!(delta["changed"]["work"]["title"],work["title"]);
        assert_eq!(delta["resumeCursor"],same["resumeCursor"]);
        Ok(())
    }

    #[test]
    fn rule_references_survive_larger_budgets_and_exact_queries_stay_in_scope() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let w = Uuid::new_v4().to_string();
        crate::dispatch(c,"work.save",&json!({"projectId":p,"id":w,"requestId":Uuid::new_v4().to_string(),
            "title":"Review service","status":"Open","nextAction":"Check the current boarding plan. ".repeat(5),
            "objective":"Review ".repeat(36),"owner":"","area":"Dispatch","priority":"Normal","links":""}))?;
        let mut ids = Vec::new();
        for (name, area, visibility) in [
            ("Privacy","","AI"),("Platform","Dispatch","AI"),("Zürich transfer","Dispatch","AI"),
            ("Elsewhere","Maintenance","AI"),("Local","Dispatch","Local"),("Retired","Dispatch","AI")
        ] {
            let id = Uuid::new_v4().to_string();
            crate::dispatch(c,"note.save",&json!({"projectId":p,"id":id,"kind":"Rule","ruleArea":area,
                "title":name,"visibility":visibility,"provenance":"Declared","summary":"",
                "body":format!("Follow {name} \"guide\".\n").repeat(6)}))?;
            ids.push(id);
        }
        crate::dispatch(c,"note.archive",&json!({"projectId":p,"id":ids[5],"revision":"1"}))?;
        let mut args = json!({"projectId":p,"id":w,"grant":{"collaboration":true}});
        let mut previous = Vec::new();
        for budget in [720,768,896,1024,1136,1280,1408,1536,1664,1792,2048,3072,6144] {
            args["budgetBytes"] = json!(budget);
            let r = task(c,&args)?;
            assert!(context::fits(&r,budget)?);
            let listed: Vec<_> = r["rules"].as_array().unwrap().iter().map(|v| v["id"].clone()).collect();
            assert!(listed.starts_with(&previous), "lost rule at {budget}");
            assert_eq!(r["rulesStatus"] == "all pointers",listed.len() == 3);
            previous = listed;
        }
        assert_eq!(previous, json!(&ids[..3]).as_array().unwrap().clone());
        args["budgetBytes"] = json!(1200);
        for query in ["Zürich transfer", &ids[2]] {
            args["query"] = json!(query);
            let r = task(c,&args)?;
            assert_eq!(r["rules"][0]["id"], ids[2]);
            assert!(s(&r["rules"][0],"excerpt")?.contains("Zürich"));
        }
        for denied in &ids[3..] {
            args["query"] = json!(denied);
            let r = task(c,&args)?;
            assert!(!r["rules"].to_string().contains(denied));
        }
        Ok(())
    }

    #[test]
    fn next_action_prioritizes_only_visible_authored_links_after_a_search_match() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let mut ids = Vec::new();
        for n in 0..7 {
            let id = Uuid::new_v4().to_string();
            crate::dispatch(c,"note.save",&json!({"projectId":p,"id":id,"kind":"Note",
                "title":format!("Transfer {n}"),"summary":"Review the last departure. ".repeat(5),
                "visibility":if n==0 {"Local"} else {"AI"},"provenance":"Declared","body":""}))?;
            ids.push(id);
        }
        let w = Uuid::new_v4().to_string();
        crate::dispatch(c,"work.save",&json!({"projectId":p,"id":w,"requestId":Uuid::new_v4().to_string(),
            "title":"Handover","objective":"Confirm arrivals","owner":"","area":"Station","priority":"Normal",
            "status":"Open","links":ids[..6].join(" "),
            "nextAction":format!("Check {}, {}, {}.",ids[0],ids[6],ids[5].to_uppercase())}))?;
        let mut a = json!({"projectId":p,"id":w,"grant":{"collaboration":true},"budgetBytes":1024});
        let linked = |c:&mut Connection, a:&Value| -> Result<Vec<Value>> {
            let packet = task(c,a)?;
            Ok(packet["linkedKnowledge"].as_array().unwrap().iter().map(|v| v["id"].clone()).collect())
        };
        assert_eq!(linked(c,&a)?,[ids[5].clone()]);
        a["query"] = json!(ids[3]);
        assert_eq!(linked(c,&a)?,[ids[3].clone()]);
        a["budgetBytes"] = json!(4096);
        assert_eq!(linked(c,&a)?,ids[1..6]);
        Ok(())
    }

    #[test]
    fn focused_task_retains_a_late_link_in_authored_order_and_tracks_archival() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let mut ids = Vec::new();
        for n in 0..7 {
            let id = Uuid::new_v4().to_string();
            let body = if n == 4 { "Revised arrêt. 南駅 ".repeat(200) + "TRN736514 east hall" } else { String::new() };
            crate::dispatch(c,"note.save",&json!({"projectId":p,"id":id,"kind":"Note",
                "title":format!("Night transfer {n}"),"summary":format!("Line {n}. {}", "Check gates. ".repeat(17)),
                "visibility":if n==6 {"Local"} else {"AI"},"provenance":"Declared","body":body}))?;
            ids.push(id);
        }
        let w = Uuid::new_v4().to_string();
        crate::dispatch(c,"work.save",&json!({"projectId":p,"id":w,"requestId":Uuid::new_v4().to_string(),
            "title":"Plan","objective":"Station changes. ".repeat(15),"nextAction":"Contact dispatch. ".repeat(6),
            "status":"Open","area":"Station","owner":"","priority":"Normal","links":ids.join(" ")}))?;
        let mut a = json!({"projectId":p,"id":w,"grant":{"collaboration":true},"budgetBytes":2048});
        let plain = task(c,&a)?;
        assert_eq!(plain["linkedKnowledge"][0]["id"],ids[0]);
        assert!(!plain.to_string().contains(&ids[4]));
        for query in [&ids[4][..],"Night transfer 4","TRN736514"] {
            a["query"] = json!(query);
            for b in [1536,2048,6144] {
                a["budgetBytes"] = json!(b);
                let view = task(c,&a)?;
                assert!(context::fits(&view,b)?);
                let links = view["linkedKnowledge"].as_array().unwrap();
                let order: Vec<_> = links.iter().map(|v| ids.iter().position(|id| id==&v["id"]).unwrap()).collect();
                assert!(order.windows(2).all(|pair|pair[0]<pair[1]));
                assert_eq!(view["linksOmitted"],links.len()<6);
                assert!(order.contains(&4) && !order.contains(&6));
                assert!(!view["searchHits"].as_array().unwrap().iter().any(|v| v["id"]==ids[4]));
                if query=="TRN736514" {
                    let hit = links.iter().find(|v|v["id"]==ids[4]).unwrap();
                    assert!(hit["bodyOffset"].as_u64().unwrap() > 2000);
                }
            }
        }
        a["budgetBytes"] = json!(2048);
        a["knownPacketRevision"] = task(c,&a)?["packetRevision"].clone();
        assert_eq!(task(c,&a)?["unchanged"],true);
        crate::dispatch(c,"note.archive",&json!({"projectId":p,"id":ids[4],"revision":"1"}))?;
        let updated = task(c,&a)?;
        assert!(updated["unchanged"]!=true && !updated.to_string().contains(&ids[4]));
        Ok(())
    }

    #[test]
    fn task_previews_use_spare_space_after_resolving_all_shared_references() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = super::super::dispatch(c,"project.create",&json!({"name":"Timetables"}))?["id"].clone();
        let short = format!("{} destination Zürich", "é".repeat(90));
        let long = "東京".repeat(140);
        let mut ids = Vec::new();
        for (summary,visibility) in [(&short,"AI"),(&long,"AI"),(&short,"Local")] {
            let id = Uuid::new_v4().to_string();
            super::super::dispatch(c,"note.save",&json!({"projectId":p,"id":id,"kind":"Note",
                "title":"Route","summary":summary,"body":"PRIVATE_BODY","visibility":visibility,"provenance":"Declared"}))?;
            ids.push(id);
        }
        let mut links = vec![ids[0].clone(),ids[2].clone(),ids[0].clone()];
        links.extend((0..32).map(|_|Uuid::new_v4().to_string()));
        links.push(ids[1].clone());
        let w = Uuid::new_v4().to_string();
        super::super::dispatch(c,"work.save",&json!({"projectId":p,"id":w,"requestId":Uuid::new_v4().to_string(),
            "title":"Schedule","objective":"Inspect","status":"Open","nextAction":"","owner":"","area":"",
            "priority":"Normal","links":links.join(" ")}))?;
        let args = json!({"projectId":p,"id":w,"grant":{"collaboration":true}});
        let full = task(c,&args)?;
        let items = full["linkedKnowledge"].as_array().unwrap();
        assert_eq!(items.len(),2);
        assert_eq!(items[0]["id"],ids[0]);
        assert_eq!(items[0]["summary"],short);
        assert!(items[0].get("truncatedFields").is_none());
        assert_eq!(items[1]["id"],ids[1]);
        assert_eq!(items[1]["truncatedFields"],json!(["summary"]));
        assert_eq!(full["linksOmitted"],false);
        assert!(!full.to_string().contains(&ids[2]));
        assert!(!full.to_string().contains("PRIVATE_BODY"));
        Ok(())
    }

    #[test]fn task_packet_prefers_exact_links_and_respects_grants(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_string();
        let w=Uuid::new_v4().to_string();let e=Uuid::new_v4().to_string();
        super::super::dispatch(&mut c,"work.save",&json!({"projectId":p,"id":w,"requestId":Uuid::new_v4().to_string(),"title":"Needle","objective":"Implement","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""})).unwrap();
        architecture::dispatch(&mut c,"architecture.save",&json!({"projectId":p,"id":e,"name":"Different title","kind":"Component","status":"Planned","description":""})).unwrap();
        architecture::dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":Uuid::new_v4().to_string(),"fromId":e,"targetKind":"work","targetId":w,"relation":"implements","rationale":"PRIVATE_RATIONALE"})).unwrap();
        let mut a=json!({"projectId":p,"id":w,"grant":{},"budgetBytes":2048});
        assert!(task(&mut c,&a).is_err());
        a["grant"]=json!({"collaboration":true});let r=task(&mut c,&a).unwrap();assert_eq!(r["linkedArchitecture"],json!([]));
        a["grant"]=json!({"collaboration":true,"architecture":true});let r=task(&mut c,&a).unwrap();
        assert_eq!(r["work"]["id"],w);assert_eq!(r["linkedArchitecture"][0]["id"],e);assert!(context::fits(&r,2048).unwrap());assert!(!r.to_string().contains("PRIVATE_RATIONALE"));
        a["budgetBytes"]=json!(1024);assert!(context::fits(&task(&mut c,&a).unwrap(),1024).unwrap());
    }
    #[test]
    fn model_search_matches_authored_text_before_paging() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = super::super::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let uuid = || Uuid::new_v4().to_string();
        let (contract,other) = (uuid(),uuid());
        let operation = r#"Set "priority""#;
        for (id,name,output) in [(&contract,"Dispatch","Report\nReady"),(&other,"Archive",r"Report\nReady")] {
            architecture::dispatch(c,"architecture.save",&json!({"projectId":p,"id":id,"name":name,
                "kind":"Contract","status":"Planned","description":r#"Team "North""#,
                "model":{"operations":[{"id":uuid(),"name":operation,"input":r"C:\Cases\Review",
                    "output":output,"errors":"Queue\tblocked"}]}}))?;
        }
        architecture::dispatch(c,"architecture.save",&json!({"projectId":p,"id":uuid(),"name":"A directory",
            "kind":"Contract","status":"Planned","description":"",
            "model":{"operations":[{"id":uuid(),"name":"Store","input":r"C:\Depot\"}]}}))?;
        let quotes = architecture::dispatch(c,"architecture.shared.search",&json!({"projectId":p,
            "query":"\"","limit":1}))?;
        assert_eq!(quotes["items"][0]["id"],other);
        assert_eq!(quotes["nextOffset"],1);
        let mut args = json!({"projectId":p,"grant":{"architecture":true},"domains":["architecture"]});
        for (query,property) in [(operation,"name"),(r"c:\cases","input"),("Queue\tblocked","errors")] {
            args["query"] = json!(query);
            let result = search(c,&args)?;
            let items = result["items"].as_array().unwrap();
            assert_eq!(items.len(),2,"{query:?}");
            for hit in items {
                assert_eq!(hit["modelMatch"],json!({"field":"operations","itemName":operation,"property":property}));
            }
        }
        for (query,expected) in [("Report\nReady",&contract),(r"Report\nReady",&other)] {
            let page = architecture::dispatch(c,"architecture.shared.search",&json!({"projectId":p,
                "query":query,"limit":1}))?;
            assert_eq!(page["items"][0]["id"],*expected);
            assert_eq!(page["items"][0]["modelMatch"]["property"],"output");
            assert!(page["nextOffset"].is_null());
        }
        args["query"] = json!(r#"Team "North""#);
        let metadata = search(c,&args)?;
        assert_eq!(metadata["items"].as_array().unwrap().len(),2);
        assert!(metadata["items"][0].get("modelMatch").is_none());
        Ok(())
    }

    #[test]
    fn model_matches_address_one_item_without_displacing_a_hit() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = super::super::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let uuid = || Uuid::new_v4().to_string();
        let (w,e,key) = (uuid(),uuid(),uuid());
        super::super::dispatch(c,"work.save",&json!({"projectId":p,"id":w,"requestId":uuid(),
            "title":"Review","objective":"Inspect","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""}))?;
        architecture::dispatch(c,"architecture.save",&json!({"projectId":p,"id":e,"name":"Schedule",
            "kind":"Contract","status":"Planned","description":"Timetable","model":{"operations":[
                {"id":uuid(),"name":"ReviewBooking","input":"Reserve"},
                {"id":key,"name":"Reserve","errors":"Route already assigned 🚋","output":"Whole contract payload"}
            ]}}))?;
        let grant = json!({"architecture":true,"collaboration":true});
        let mut query = json!({"projectId":p,"grant":grant,"query":"already assigned","domains":["architecture"]});
        let full = search(c,&query)?;
        let hint = &full["items"][0]["modelMatch"];
        assert_eq!(hint,&json!({"field":"operations","itemName":"Reserve","property":"errors"}));
        assert!(!full.to_string().contains("Whole contract payload"));
        let selected = architecture::dispatch(c,"architecture.shared.get",&json!({"projectId":p,"id":e,
            "revision":"1","field":hint["field"],"itemName":hint["itemName"]}))?;
        assert_eq!(serde_json::from_str::<Value>(s(&selected,"value")?)?["id"],key);
        let mut tight = full.clone();
        tight["items"][0].as_object_mut().unwrap().remove("modelMatch");
        query["budgetBytes"] = json!(context::wire_size(&tight)?);
        assert_eq!(search(c,&query)?,tight);
        let mut dedicated = |q:&str| architecture::dispatch(c,"architecture.shared.search",&json!({"projectId":p,"query":q}));
        assert_eq!(dedicated("reserve")?["items"][0]["modelMatch"],
            json!({"field":"operations","itemName":"Reserve","property":"name","more":true}));
        assert_eq!(dedicated(&key)?["items"][0]["modelMatch"]["property"],"id");
        assert!(dedicated("Timetable")?["items"][0].get("modelMatch").is_none());
        let mut args = json!({"projectId":p,"id":w,"grant":grant,"query":"already assigned"});
        assert_eq!(&task(c,&args)?["searchHits"][0]["modelMatch"],hint);
        architecture::dispatch(c,"architecture.edge.create",&json!({"projectId":p,"id":uuid(),
            "fromId":e,"targetKind":"work","targetId":w,"relation":"implements","rationale":"Dispatch"}))?;
        let linked = task(c,&args)?;
        assert_eq!(&linked["linkedArchitecture"][0]["modelMatch"],hint);
        assert!(linked["searchHits"].as_array().unwrap().is_empty());
        args["grant"]["architecture"] = json!(false);
        assert!(!task(c,&args)?.to_string().contains("Reserve"));
        Ok(())
    }
    #[test]
    fn task_architecture_continues_the_preview_and_pages_standalone() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let db = &mut c;
        let p = super::super::dispatch(db,"project.create",&json!({"name":"Rollout"})).unwrap()["id"].clone();
        let work = Uuid::new_v4().to_string();
        collaboration::dispatch(db,"work.save",&json!({"projectId":p,"id":work,"requestId":Uuid::new_v4().to_string(),
            "title":"Release","objective":"Deploy","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""})).unwrap();
        for index in 0..23 {
            let entity = Uuid::new_v4().to_string();
            architecture::dispatch(db,"architecture.save",&json!({"projectId":p,"id":entity,"name":format!("Adapter {index:02}"),
                "kind":"Component","status":"Planned","description":""})).unwrap();
            architecture::dispatch(db,"architecture.edge.create",&json!({"projectId":p,"id":Uuid::new_v4().to_string(),"fromId":entity,
                "targetKind":"work","targetId":work,"relation":"implements","rationale":""})).unwrap();
        }
        let mut args = json!({"projectId":p,"id":"W-0001","grant":{"collaboration":true,"architecture":true}});
        let packet = task(db,&args).unwrap();
        assert_eq!(packet["linkedMore"], true);
        let preview = packet["linkedArchitecture"].as_array().unwrap();
        assert_eq!(preview.len(), 8);
        args["architectureOffset"] = json!(preview.len());
        let rest = task(db,&args).unwrap();
        assert!(rest["nextOffset"].is_null());
        let resumed = preview.iter().chain(rest["items"].as_array().unwrap()).cloned().collect::<Vec<_>>();
        args["architectureOffset"] = json!(0);
        let first = task(db,&args).unwrap();
        assert_eq!(first["nextOffset"], 20);
        args["architectureOffset"] = first["nextOffset"].clone();
        let last = task(db,&args).unwrap();
        let all = first["items"].as_array().unwrap().iter().chain(last["items"].as_array().unwrap()).cloned().collect::<Vec<_>>();
        assert_eq!(all.len(), 23);
        assert_eq!(all, resumed);
    }
    #[test]
    fn packet_uses_only_visible_knowledge_to_find_components() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let db = &mut c;
        let p = super::super::dispatch(db,"project.create",&json!({"name":"Editor"})).unwrap()["id"].clone();
        let work = Uuid::new_v4().to_string();
        let mut notes=Vec::new();
        for visibility in ["AI","Local"] {
            let note=Uuid::new_v4().to_string();
            let component=Uuid::new_v4().to_string();
            super::super::dispatch(db,"note.save",&json!({"projectId":p,"id":note,"title":"Policy",
                "kind":"Requirement","summary":"","body":"","provenance":"Declared","visibility":visibility})).unwrap();
            architecture::dispatch(db,"architecture.save",&json!({"projectId":p,"id":component,"name":visibility,
                "kind":"Component","status":"Planned","description":""})).unwrap();
            architecture::dispatch(db,"architecture.edge.create",&json!({"projectId":p,"id":Uuid::new_v4().to_string(),
                "fromId":component,"targetKind":"note","targetId":note,"relation":"requires","rationale":""})).unwrap();
            notes.push(note);
        }
        super::super::dispatch(db,"work.save",&json!({"projectId":p,"id":work,"requestId":Uuid::new_v4().to_string(),
            "title":"Editor","objective":"Update","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal",
            "links":format!("{}; {} ({}).",notes[0],notes[1],notes[0])})).unwrap();
        let mut args=json!({"projectId":p,"id":work,"grant":{"collaboration":true,"architecture":true}});
        let result=task(db,&args).unwrap();
        assert_eq!(result["linkedKnowledge"].as_array().unwrap().len(),1);
        assert_eq!(result["linkedArchitecture"].as_array().unwrap().len(),1);
        assert_eq!(result["linkedArchitecture"][0]["viaKnowledgeId"],notes[0]);
        assert!(!result.to_string().contains(&notes[1]));
        let focused = json!({"projectId":p,"id":"W-0001","architectureOffset":0,"grant":{"collaboration":true,"architecture":true}});
        let page = task(db,&focused).unwrap();
        assert_eq!(page["items"],result["linkedArchitecture"]);
        assert!(page["nextOffset"].is_null());
        let mut no_architecture = focused.clone();
        no_architecture["grant"]["architecture"] = json!(false);
        assert!(task(db,&no_architecture).is_err());
        args["grant"]["architecture"]=json!(false);
        args["knownPacketRevision"]=result["packetRevision"].clone();
        let narrowed=task(db,&args).unwrap();
        assert_eq!(narrowed["linkedArchitecture"],json!([]));
        assert!(narrowed["work"].is_object());
    }
    #[test]
    fn exact_link_uses_a_clipped_objective_only_for_visible_authored_pointers() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let doc = Uuid::new_v4().to_string();
        let section = Uuid::new_v4().to_string();
        documents::dispatch(c,"document.save",&json!({"projectId":p,"id":doc,"title":"Field guide","summary":""}))?;
        documents::dispatch(c,"document.section.save",&json!({"projectId":p,"documentId":doc,"id":section,
            "title":"Accessible transfer steps","body":"The lift is reserved."}))?;
        let w = Uuid::new_v4().to_string();
        let action = "Find the final transfer time in the attached evidence before authorizing passenger service for the current period.";
        let objective = "Confirm access in Zürich. ".repeat(12);
        crate::dispatch(c,"work.save",&json!({"projectId":p,"id":w,"requestId":Uuid::new_v4().to_string(),
            "title":"Confirm the transfer and arrange passenger assistance","objective":objective,
            "nextAction":action,"status":"In progress","area":"Dispatch","owner":"Night","priority":"Normal","links":section}))?;
        let mut a = json!({"projectId":p,"id":w,"grant":{"collaboration":true,"documentId":doc},"budgetBytes":1024});
        let plain = task(c,&a)?;
        a["query"] = json!(section.to_ascii_uppercase());
        let focused = task(c,&a)?;
        assert!(context::fits(&focused,1024)?);
        assert_eq!(focused["work"]["nextActionExcerpt"],action);
        assert_eq!(focused["linkedDocuments"][0]["id"],section);
        assert_eq!(focused["linkedDocuments"][0]["documentId"],doc);
        assert_eq!(focused["linkedDocuments"][0]["revision"],"1");
        assert!(focused["work"]["objectiveExcerpt"] != plain["work"]["objectiveExcerpt"]);
        a["grant"].as_object_mut().unwrap().remove("documentId");
        let denied = task(c,&a)?;
        assert!(denied.get("linkedDocuments").is_none());
        assert_eq!(denied["work"]["objectiveExcerpt"],plain["work"]["objectiveExcerpt"]);
        Ok(())
    }

    #[test]
    fn focused_section_shares_the_link_budget_and_respects_the_document_grant() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c,"project.create",&json!({"name":"Field team"}))?["id"].clone();
        let doc = Uuid::new_v4().to_string();
        let section = Uuid::new_v4().to_string();
        let title = "Late arrival exception";
        let prefix = "Old notices. 南駅 ".repeat(120);
        documents::dispatch(c,"document.save",&json!({"projectId":p,"id":doc,"title":"Field guide","summary":""}))?;
        documents::dispatch(c,"document.section.save",&json!({"projectId":p,"documentId":doc,"id":section,
            "title":title,"body":format!("{prefix}NONSTOP2354 east hall")}))?;
        let mut ids = Vec::new();
        for n in 0..6 {
            let id = Uuid::new_v4().to_string();
            crate::dispatch(c,"note.save",&json!({"projectId":p,"id":id,"kind":"Note",
                "title":format!("Service {n}"),"summary":"Line changes. ".repeat(12),
                "visibility":"AI","provenance":"Declared","body":format!("See {title} ({section})")}))?;
            ids.push(id);
        }
        let w = Uuid::new_v4().to_string();
        let objective = "Confirm late arrival options at 南駅. ".repeat(10);
        crate::dispatch(c,"work.save",&json!({"projectId":p,"id":w,"requestId":Uuid::new_v4().to_string(),
            "title":"Transfer","objective":objective,"nextAction":"Contact dispatch",
            "status":"Open","area":"Station","owner":"","priority":"Normal",
            "links":format!("{} {doc} {section} {section}",ids.join(" "))}))?;
        let mut a = json!({"projectId":p,"id":w,"grant":{"collaboration":true,"documentId":doc},"budgetBytes":1536});
        let plain = task(c,&a)?;
        assert_eq!(plain["linkedKnowledge"][0]["id"],ids[0]);
        assert!(!plain.to_string().contains(&section));
        for query in [&section[..],title,"NONSTOP2354"] {
            a["query"] = json!(query);
            for b in [1280,1536,2048,6144] {
                a["budgetBytes"] = json!(b);
                let view = task(c,&a)?;
                assert!(context::fits(&view,b)?);
                let linked = view["linkedDocuments"].as_array().unwrap();
                let hit = linked.last().unwrap();
                let preview = view["work"]["objectiveExcerpt"].as_str().unwrap();
                assert!(objective.starts_with(preview) && preview.len() > 80);
                assert!(view["packetRevision"].is_string());
                if preview != objective { assert_eq!(view["work"]["truncatedFields"],json!(["objective"])); }
                assert_eq!(hit["id"],section);
                assert_eq!(hit["documentId"],doc);
                assert_eq!(linked.iter().filter(|v| v["id"]==section).count(),1);
                assert!(!view["searchHits"].as_array().unwrap().iter().any(|v| v["id"]==section));
                if query=="NONSTOP2354" { assert_eq!(hit["bodyOffset"],prefix.len()); }
                if b==6144 { assert_eq!(linked[0]["id"],doc);assert_eq!(view["linksOmitted"],false); }
            }
        }
        a["knownPacketRevision"] = task(c,&a)?["packetRevision"].clone();
        a["grant"].as_object_mut().unwrap().remove("documentId");
        let narrowed = task(c,&a)?;
        assert!(narrowed["unchanged"]!=true && narrowed.get("linkedDocuments").is_none());
        Ok(())
    }

    #[test]
    fn task_document_references_follow_scope_revision_and_budget() {
        let c=&mut init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(c,"project.create",&json!({"name":"Field team"})).unwrap()["id"].clone();
        let doc=Uuid::new_v4().to_string();let other=Uuid::new_v4().to_string();
        let section=Uuid::new_v4().to_string();let hidden=Uuid::new_v4().to_string();
        for (d,i) in [(&doc,&section),(&other,&hidden)] {
            documents::dispatch(c,"document.save",&json!({"projectId":p,"id":d,"title":"Field guide","summary":""})).unwrap();
            documents::dispatch(c,"document.section.save",&json!({"projectId":p,"documentId":d,"id":i,"title":"Procedure",
                "body":format!("{}needle SENSOR_BODY", "context ".repeat(45))})).unwrap();
        }
        let work=Uuid::new_v4().to_string();
        super::super::dispatch(c,"work.save",&json!({"projectId":p,"id":work,"requestId":Uuid::new_v4().to_string(),
            "title":"Field response","objective":"Inspect the referenced instructions","status":"Open","nextAction":"",
            "area":"","owner":"","priority":"Normal","links":format!("{doc}, {section}, {section}, {hidden}")})).unwrap();
        let args=json!({"projectId":p,"id":work,"query":"needle","grant":{"collaboration":true,"documentId":doc}});
        let initial=task(c,&args).unwrap();
        let links=initial["linkedDocuments"].as_array().unwrap();
        assert_eq!(links.len(),2);
        assert_eq!(links[0]["id"],doc);
        assert_eq!(links[1]["documentId"],doc);
        assert_eq!(links[1]["id"],section);
        assert_eq!(links[1]["revision"],"1");
        assert!(links[1]["bodyOffset"].as_u64().unwrap()>0);
        assert!(!initial["searchHits"].as_array().unwrap().iter().any(|v|v["id"]==section));
        assert!(!initial.to_string().contains(&hidden));
        assert!(!initial.to_string().contains("SENSOR_BODY"));
        let mut bounded=args.clone();bounded["budgetBytes"]=json!(1024);
        let small=task(c,&bounded).unwrap();
        assert!(context::fits(&small,1024).unwrap());
        assert!(small["linkedDocuments"].as_array().map_or(0,Vec::len)==2 || small["linksOmitted"]==true);
        let mut next=args.clone();next["knownPacketRevision"]=initial["packetRevision"].clone();
        assert_eq!(task(c,&next).unwrap()["unchanged"],true);
        documents::dispatch(c,"document.section.archive",&json!({"projectId":p,"documentId":doc,"id":section,"revision":"1"})).unwrap();
        let after=task(c,&next).unwrap();
        let retained=after.get("changed").unwrap_or(&after)["linkedDocuments"].as_array().unwrap();
        assert_eq!(retained.len(),1);assert_eq!(retained[0]["id"],doc);
        next["grant"].as_object_mut().unwrap().remove("documentId");
        let revoked=task(c,&next).unwrap();
        assert!(revoked.get("linkedDocuments").is_none());
        assert!(revoked["work"].is_object());
    }
    #[test]fn unified_search_respects_grants_and_single_budget(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_owned();
        let note=Uuid::new_v4().to_string();let secret=Uuid::new_v4().to_string();
        for (id,visibility,title) in [(&note,"AI","needle public"),(&secret,"Local","needle private")]{
            super::super::dispatch(&mut c,"note.save",&json!({"projectId":p,"id":id,"title":title,"kind":"Note","summary":"","body":"needle","provenance":"Declared","visibility":visibility})).unwrap();
        }
        let entity=Uuid::new_v4().to_string();
        architecture::dispatch(&mut c,"architecture.save",&json!({"projectId":p,"id":entity,"name":"needle component","kind":"Component","status":"Planned","description":"needle"})).unwrap();
        let mut a=json!({"projectId":p,"query":"needle","grant":{},"budgetBytes":1024});
        let r=search(&mut c,&a).unwrap();assert_eq!(r["items"].as_array().unwrap().len(),1);assert_eq!(r["items"][0]["id"],note);assert!(!r.to_string().contains("private"));
        a["domains"]=json!(["architecture"]);assert!(search(&mut c,&a).unwrap_err().is::<DomainAccessDenied>());
        a["domains"]=json!(["unknown"]);assert!(!search(&mut c,&a).unwrap_err().is::<DomainAccessDenied>());
        a.as_object_mut().unwrap().remove("domains");a["grant"]=json!({"architecture":true,"repositoryScope":Uuid::new_v4().to_string()});a["budgetBytes"]=json!(2048);
        let r=search(&mut c,&a).unwrap();assert!(context::fits(&r,2048).unwrap());
        assert!(r["items"].as_array().unwrap().iter().any(|v|v["id"]==entity));
        assert!(r["domains"].as_array().unwrap().iter().any(|v|v["domain"]=="files"&&v["state"]=="unavailable"));
        assert!(!r.to_string().contains("private"));

        a["domains"] = json!(["knowledge", "architecture"]);
        let full = search(&mut c, &a).unwrap();
        assert_eq!(full["items"].as_array().unwrap().len(), 2);
        let exact = (1..=2048).find(|budget| context::fits(&full, *budget).unwrap()).unwrap();
        a["budgetBytes"] = json!(exact);
        assert_eq!(search(&mut c, &a).unwrap(), full);
        a["budgetBytes"] = json!(exact - 1);
        let partial = search(&mut c, &a).unwrap();
        assert_eq!(partial["items"].as_array().unwrap().len(), 1);
        assert_eq!(partial["domains"][0]["more"], false);
        assert_eq!(partial["domains"][1]["more"], true);
        assert!(context::fits(&partial, exact - 1).unwrap());
    }
}
