//! Bounded cross-domain discovery. Scope is injected by the trusted desktop
//! bridge, never inferred from query text or provided by the MCP caller.
use super::*;
use std::collections::HashSet;
const DOMAINS:[&str;8]=["knowledge","architecture","documents","work","files","symbols","imports","register"];
fn enabled(scope:&Value,domain:&str)->bool{
    match domain{
        "knowledge"=>true,
        "architecture"=>scope["architecture"].as_bool()==Some(true),
        "documents"=>scope["documentId"].is_string(),
        "work"=>scope["collaboration"].as_bool()==Some(true),
        "files"|"symbols"|"imports"=>scope["repositoryScope"].is_string(),
        "register"=>scope["registerId"].is_string(),
        _=>false
    }
}
fn hit(domain:&str,v:&Value,r:&Value,scope:&Value)->Value{
    let title=|key:&str|context::clip(v[key].as_str().unwrap_or(""),128).to_owned();
    match domain{
        "knowledge"=>json!({"domain":domain,"title":title("title"),"kind":v["kind"],"revision":v["revision"],"id":v["id"]}),
        "architecture"=>json!({"domain":domain,"title":title("name"),"kind":v["kind"],"revision":v["revision"],"id":v["id"],"status":v["status"]}),
        "documents"=>json!({"domain":domain,"title":title("title"),"documentId":r["documentId"],"id":v["id"],"revision":v["revision"],"depth":v["depth"]}),
        "work"=>json!({"domain":domain,"title":title("title"),"id":v["id"],"workId":v["workId"],"status":v["status"],"revision":v["revision"]}),
        "files"=>json!({"domain":domain,"path":v["path"],"hash":v["hash"],"generation":r["generation"],"kind":v["kind"]}),
        "symbols"|"imports"=>json!({"domain":domain,"title":title("name"),"kind":v["kind"],"path":v["path"],"hash":v["hash"],"generation":r["generation"],"range":v["declarationRange"],"parseStatus":v["parseStatus"]}),
        "register"=>json!({"domain":domain,"registerId":scope["registerId"],"rowId":v["id"],"position":v["position"]}),
        _=>Value::Null
    }
}
fn query_domain(c:&mut Connection,p:&str,q:&str,domain:&str,scope:&Value,n:i64)->Result<(Vec<Value>,bool,bool)>{
    let mut a=json!({"projectId":p,"query":q,"limit":n,"budgetBytes":32768});
    let r=match domain{
        "knowledge"=>context::dispatch(c,"context.search",&a)?,
        "architecture"=>architecture::dispatch(c,"architecture.shared.search",&a)?,
        "documents"=>{a["documentId"]=scope["documentId"].clone();documents::dispatch(c,"document.shared.outline",&a)?},
        "work"=>shared::dispatch(c,"shared.work.list",&a)?,
        "files"|"symbols"|"imports"=>{
            a["repositoryScope"]=scope["repositoryScope"].clone();a["kind"]=json!(domain);
            repository::dispatch(c,"repository.shared.search",&a)?
        },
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
    let partial=r["partialInventory"]==true||r["incompleteSyntaxFiles"].as_u64().unwrap_or(0)>0||r["watchPending"]==true||r["watchFaulted"]==true||r["scanStatus"]=="scanning";
    Ok((items,more,partial))
}
pub(super) fn search(c:&mut Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;get_project(c,p)?;
    let q=field(a,"query",512,true)?.trim();
    ensure!(!q.is_empty(),"Use a targeted project query");
    let scope=a.get("grant").ok_or_else(||anyhow!("Discovery requires a connection grant"))?;
    let domains=match a.get("domains"){
        Some(v)=>{
            let arr=v.as_array().ok_or_else(||anyhow!("Domains must be an array"))?;
            ensure!(!arr.is_empty()&&arr.len()<=DOMAINS.len(),"Invalid domain selection");
            let mut seen=HashSet::new();let mut result=Vec::new();
            for v in arr{let d=v.as_str().ok_or_else(||anyhow!("Invalid domain"))?;
                ensure!(DOMAINS.contains(&d)&&seen.insert(d),"Unknown or repeated domain");
                ensure!(enabled(scope,d),"Requested domain is not shared");result.push(d);}
            result
        },
        None=>DOMAINS.iter().copied().filter(|d|*d!="imports"&&enabled(scope,d)).collect()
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
    ensure!(context::fits(&result,b.saturating_sub(16))?,"Budget too small for selected domains; choose fewer domains");
    // Interleave instead of exhausting the budget on the first domain.
    let mut consumed=vec![0usize;groups.len()];
    for rank in 0..n as usize{
        for (i,group) in groups.iter().enumerate(){
            let Some(item)=group.get(rank)else{continue;};
            if consumed[i]!=rank{continue;}
            result["items"].as_array_mut().unwrap().push(item.clone());
            if !context::fits(&result,b)?{result["items"].as_array_mut().unwrap().pop();continue;}
            consumed[i]+=1;
        }
    }
    for (i,group) in groups.iter().enumerate(){result["domains"][i]["more"]=json!(upstream[i]||consumed[i]<group.len());}
    context::bounded(result,b)
}
#[cfg(test)]
mod tests{
    use super::*;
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
        a["domains"]=json!(["architecture"]);assert!(search(&mut c,&a).is_err());
        a.as_object_mut().unwrap().remove("domains");a["grant"]=json!({"architecture":true,"repositoryScope":Uuid::new_v4().to_string()});a["budgetBytes"]=json!(2048);
        let r=search(&mut c,&a).unwrap();assert!(context::fits(&r,2048).unwrap());
        assert!(r["items"].as_array().unwrap().iter().any(|v|v["id"]==entity));
        assert!(r["domains"].as_array().unwrap().iter().any(|v|v["domain"]=="files"&&v["state"]=="unavailable"));
        assert!(!r.to_string().contains("private"));
    }
}
