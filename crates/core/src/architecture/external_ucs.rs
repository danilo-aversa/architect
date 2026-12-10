//! Persist project-specific UCS data only. No executable source or credentials.
use super::*;
use std::collections::{HashMap,HashSet};
fn exact(v:&Value,allowed:&[&str])->bool{v.as_object().is_some_and(|o|o.keys().all(|k|allowed.contains(&k.as_str())))}
fn key(v:&str)->bool{!v.is_empty()&&v.len()<=128&&v.as_bytes()[0].is_ascii_lowercase()&&v.bytes().all(|c|c.is_ascii_lowercase()||c.is_ascii_digit()||b"._-".contains(&c))}
fn prop(v:&str)->bool{!v.is_empty()&&v.len()<=64&&(v.as_bytes()[0].is_ascii_alphabetic())&&v.bytes().all(|c|c.is_ascii_alphanumeric()||c==b'_')&&!["constructor","prototype","__proto__"].contains(&v)}
fn hash(v:&str)->bool{v.len()==64&&v.bytes().all(|c|c.is_ascii_digit()||(b'a'..=b'f').contains(&c))}
fn uuid(v:&str)->bool{Uuid::parse_str(v).is_ok()&&v.len()==36}
fn text(v:&Value,max:usize)->bool{v.as_str().is_some_and(|s|s.chars().count()<=max)}
fn arr<'a>(v:&'a Value,k:&str,max:usize)->Result<&'a Vec<Value>>{let a=v[k].as_array().ok_or_else(||anyhow!("External UCS: missing array {k}"))?;ensure!(a.len()<=max,"External UCS: too many {k}");Ok(a)}
fn typed(v:&Value,d:&Value)->bool{match d["type"].as_str(){Some("string")=>text(v,4096),Some("number")=>v.as_f64().is_some_and(|n|n.is_finite()&&n.abs()<=1e9),Some("boolean")=>v.is_boolean(),Some("enum")=>d["options"].as_array().is_some_and(|opts|opts.contains(v)),_=>false}}
fn library(m:&Value)->Result<()> {
    ensure!(exact(m,&["format","projectId","libraryId","revision","components"])&&m["format"]=="architect-project-library-v1"&&uuid(s(m,"projectId")?)&&key(s(m,"libraryId")?)&&hash(s(m,"revision")?),"External UCS: invalid library identity");
    let prefix=format!("{}.",s(m,"libraryId")?);let comps=arr(m,"components",512)?;ensure!(!comps.is_empty(),"External UCS: empty library");let mut keys=HashSet::new();
    for c in comps{
        let k=s(c,"key")?;
        ensure!(exact(c,&["key","revision","label","props","slots","events"])&&key(k)&&k.starts_with(&prefix)&&keys.insert(k)&&hash(s(c,"revision")?)&&text(&c["label"],512)&&!s(c,"label")?.trim().is_empty(),"External UCS: invalid component");
        let mut names=HashSet::new();
        for p in arr(c,"props",64)?{
            let n=s(p,"name")?;let t=s(p,"type")?;
            ensure!(exact(p,&["name","type","required","default","options"])&&prop(n)&&names.insert(n)&&["string","number","boolean","enum"].contains(&t)&&p["required"].is_boolean(),"External UCS: invalid property");
            if t=="enum"{let opts=arr(p,"options",128)?;let mut unique=HashSet::new();ensure!(!opts.is_empty()&&opts.iter().all(|x|text(x,128)&&unique.insert(x.as_str().unwrap())),"External UCS: invalid enum");}else{ensure!(p.get("options").is_none(),"External UCS: unexpected options");}
            if let Some(v)=p.get("default"){ensure!(typed(v,p),"External UCS: invalid default");}
        }
        names.clear();
        for slot in arr(c,"slots",32)?{
            let n=s(slot,"name")?;let min=slot["min"].as_u64().ok_or_else(||anyhow!("External UCS: invalid minimum"))?;let max=slot["max"].as_u64().ok_or_else(||anyhow!("External UCS: invalid maximum"))?;
            let mut unique=HashSet::new();ensure!(exact(slot,&["name","min","max","accepts"])&&prop(n)&&names.insert(n)&&min<=max&&max<=4000&&arr(slot,"accepts",512)?.iter().all(|x|x.as_str().is_some_and(|k|key(k)&&unique.insert(k))),"External UCS: invalid slot");
        }
        names.clear();
        for e in arr(c,"events",32)?{let n=s(e,"name")?;ensure!(exact(e,&["name","payload"])&&prop(n)&&names.insert(n)&&["none","string","boolean","number"].contains(&s(e,"payload")?),"External UCS: invalid event");}
    }
    for c in comps{for slot in arr(c,"slots",32)?{ensure!(arr(slot,"accepts",512)?.iter().all(|x|x.as_str().is_some_and(|k|keys.contains(k))),"External UCS: unknown slot type");}}
    Ok(())
}
pub(super) fn validate_library(m:&Value)->Result<Value>{ensure!(serde_json::to_vec(m)?.len()<=2*1024*1024,"External UCS: library too large");library(m)?;Ok(m.clone())}
fn composition(m:&Value,c:&Value,complete:bool)->Result<()>{
    ensure!(exact(c,&["format","projectId","libraryId","libraryRevision","rootId","nodes"])&&c["format"]=="architect-project-composition-v1"&&c["projectId"]==m["projectId"]&&c["libraryId"]==m["libraryId"]&&c["libraryRevision"]==m["revision"],"External UCS: composition identity mismatch");
    let nodes=arr(c,"nodes",4000)?;
    if nodes.is_empty(){ensure!(!complete&&c["rootId"].is_null(),"External UCS: missing root");return Ok(());}
    let root=s(c,"rootId")?;ensure!(uuid(root),"External UCS: invalid root");
    let registry:HashMap<&str,&Value>=arr(m,"components",512)?.iter().map(|x|(x["key"].as_str().unwrap(),x)).collect();
    let mut by_id=HashMap::new();
    for n in nodes{
        let id=s(n,"id")?;let component=registry.get(s(n,"componentKey")?).ok_or_else(||anyhow!("External UCS: unavailable component"))?;
        ensure!(exact(n,&["id","componentKey","componentRevision","props","slots"])&&uuid(id)&&by_id.insert(id,n).is_none()&&n["componentRevision"]==component["revision"],"External UCS: invalid node identity");
        let props=n["props"].as_object().ok_or_else(||anyhow!("External UCS: missing properties"))?;
        let slots=n["slots"].as_object().ok_or_else(||anyhow!("External UCS: missing slots"))?;
        let desc=arr(component,"props",64)?;let sd=arr(component,"slots",32)?;
        ensure!(props.keys().all(|k|desc.iter().any(|d|d["name"].as_str()==Some(k.as_str())))&&slots.keys().all(|k|sd.iter().any(|d|d["name"].as_str()==Some(k.as_str()))),"External UCS: unknown property or slot");
        for p in desc{let k=s(p,"name")?;if let Some(v)=props.get(k).or_else(||p.get("default")){ensure!(typed(v,p),"External UCS: invalid property value");}else{ensure!(!complete||p["required"]==false,"External UCS: missing required property");}}
    }
    ensure!(by_id.contains_key(root),"External UCS: unknown root");
    let mut parents=HashSet::new();let mut children=HashMap::<&str,Vec<&str>>::new();
    for (id,n) in &by_id{
        let desc=registry[s(n,"componentKey")?];let mut list=Vec::new();
        for slot in arr(desc,"slots",32)?{
            let name=s(slot,"name")?;let values:&[Value]=match n["slots"].get(name){Some(v)=>v.as_array().ok_or_else(||anyhow!("External UCS: invalid slot array"))?.as_slice(),None=>&[]};
            ensure!(values.len()<=slot["max"].as_u64().unwrap() as usize&&(!complete||values.len()>=slot["min"].as_u64().unwrap() as usize),"External UCS: slot cardinality");
            let accepted=arr(slot,"accepts",512)?;
            for child in values{let cid=child.as_str().ok_or_else(||anyhow!("External UCS: invalid child ID"))?;let cn=by_id.get(cid).ok_or_else(||anyhow!("External UCS: unknown child"))?;ensure!(cid!=root&&parents.insert(cid)&&(accepted.is_empty()||accepted.contains(&cn["componentKey"])),"External UCS: invalid child or duplicate parent");list.push(cid);}
        }
        children.insert(*id,list);
    }
    ensure!(parents.len()+1==nodes.len(),"External UCS: disconnected nodes");
    let mut seen=HashSet::new();let mut stack=vec![(root,0)];
    while let Some((id,depth))=stack.pop(){ensure!(depth<=64&&seen.insert(id),"External UCS: cyclic or deep composition");for child in &children[id]{stack.push((*child,depth+1));}}
    ensure!(seen.len()==nodes.len(),"External UCS: disconnected nodes");Ok(())
}
pub(super) fn validate(v:&Value)->Result<Value>{
    ensure!(exact(v,&["format","manifest","screens","initialScreen"])&&v["format"]=="architect-project-design-v1"&&serde_json::to_vec(v)?.len()<=4*1024*1024,"External UCS: invalid design");
    let m=&v["manifest"];library(m)?;
    let screens=arr(v,"screens",64)?;ensure!(!screens.is_empty(),"External UCS: no screens");let mut ids=HashSet::new();let mut names=HashSet::new();
    for screen in screens{
        let id=s(screen,"id")?;let name=s(screen,"name")?;
        ensure!(exact(screen,&["id","name","scenario","composition","baseline","source"])&&uuid(id)&&ids.insert(id)&&text(&screen["name"],64)&&!name.trim().is_empty()&&names.insert(name),"External UCS: invalid screen");
        let sc=&screen["scenario"];
        ensure!(exact(sc,&["width","height","theme"])&&sc["width"].as_u64().is_some_and(|n|(320..=1920).contains(&n))&&sc["height"].as_u64().is_some_and(|n|(240..=1080).contains(&n))&&["light","dark"].contains(&s(sc,"theme")?),"External UCS: invalid scenario");
        composition(m,&screen["composition"],false)?;if let Some(b)=screen.get("baseline"){composition(m,b,true)?;}
        if let Some(link)=screen.get("source"){ensure!(exact(link,&["key","revision","label","scenario"])&&key(s(link,"key")?)&&hash(s(link,"revision")?)&&text(&link["label"],64)&&!s(link,"label")?.trim().is_empty()&&screen.get("baseline").is_some(),"External UCS: invalid source link");let base=&link["scenario"];ensure!(exact(base,&["width","height","theme"])&&base["width"].as_u64().is_some_and(|n|(320..=1920).contains(&n))&&base["height"].as_u64().is_some_and(|n|(240..=1080).contains(&n))&&["light","dark"].contains(&s(base,"theme")?),"External UCS: invalid source scenario");}
    }
    ensure!(ids.contains(s(v,"initialScreen")?),"External UCS: invalid start screen");Ok(v.clone())
}
pub(super) fn scope(ui:&Value,p:&str)->Result<()>{
    if let Some(v)=ui.get("externalLibrary"){ensure!(v["projectId"]==p,"External UCS: library belongs to another project");}
    if let Some(v)=ui.get("externalComposition"){ensure!(v["manifest"]["projectId"]==p,"External UCS: design belongs to another project");}
    Ok(())
}
// The project has one independently revisioned library. The manifest in a
// design is an immutable rendering snapshot, not another authoritative library.
pub(super) fn registered_library(c:&Connection,p:&str,id:&str,ui:&Value)->Result<()>{
    let old_model:Option<String>=c.query_row("SELECT model_json FROM architecture_entities WHERE project_id=?1 AND id=?2",params![p,id],|row|row.get(0)).optional()?;
    let old:Value=old_model.map(|m|serde_json::from_str(&m)).transpose()?.unwrap_or(Value::Null);
    let previous=&old["ui"];
    if let Some(m)=ui.get("externalLibrary"){
        if let Some(prior)=previous.get("externalLibrary"){ensure!(prior["libraryId"]==m["libraryId"],"Project UI library identity cannot change");}
        let prior:Option<String>=c.query_row("SELECT json_extract(snapshot,'$.model.ui.externalLibrary') FROM architecture_history WHERE project_id=?1 AND entity_type='entity' AND id=?2 AND json_extract(snapshot,'$.model.ui.externalLibrary.revision')=?3 LIMIT 1",params![p,id,s(m,"revision")?],|r|r.get(0)).optional()?;
        if let Some(prior)=prior{ensure!(serde_json::from_str::<Value>(&prior)?==*m,"Library revision already identifies different component contracts");}
    }else if previous.get("externalLibrary").is_some(){bail!("Cannot remove the registered project UI library");}
    if let Some(d)=ui.get("externalComposition"){
        let m=&d["manifest"];
        // Existing pre-registry designs remain editable on their exact historic
        // snapshot. New designs and changed libraries must come from the registry.
        if previous["externalComposition"]["manifest"]==*m{return Ok(());}
        let registered:Option<String>=c.query_row("SELECT id FROM architecture_entities WHERE project_id=?1 AND archived=0 AND json_extract(model_json,'$.ui.key')='library.external' AND json_extract(model_json,'$.ui.externalLibrary.libraryId')=?2",params![p,s(m,"libraryId")?],|r|r.get(0)).optional()?;
        let library=registered.ok_or_else(||anyhow!("Register the project UI library before saving this design"))?;
        let known:Option<String>=c.query_row("SELECT json_extract(snapshot,'$.model.ui.externalLibrary') FROM architecture_history WHERE project_id=?1 AND entity_type='entity' AND id=?2 AND json_extract(snapshot,'$.model.ui.externalLibrary.revision')=?3 LIMIT 1",params![p,library,s(m,"revision")?],|r|r.get(0)).optional()?;
        ensure!(known.map(|v|serde_json::from_str::<Value>(&v)).transpose()?.as_ref()==Some(m),"Design library revision is not registered in this project");
    }
    Ok(())
}
// MCP uses the same validated and revisioned external design as Studio.
// Only declared design data is edited; no preview execution or source writes.
pub(super) fn read_mcp(a:&Value,v:&Value)->Result<Value>{
    let ui=&v["model"]["ui"];let design=&ui["externalComposition"];
    let library=ui.get("externalLibrary").unwrap_or(&design["manifest"]);
    let section=a["section"].as_str().unwrap_or("library");let (_,offset)=page(a);
    ensure!(offset==0||a["revision"]==v["revision"],"Supply exact revision for continuation");
    let items:Vec<Value>=match section{
        "library"=>arr(library,"components",512)?.clone(),
        "externalScreens"|"frames"=>arr(design,"screens",64)?.iter().map(|screen|json!({"id":screen["id"],"name":screen["name"],"scenario":screen["scenario"],"rootId":screen["composition"]["rootId"],"nodeCount":screen["composition"]["nodes"].as_array().map(|n|n.len()).unwrap_or(0),"source":screen["source"]})).collect(),
        "externalNodes"|"nodes"=>{let screen=s(a,"screen")?;let item=arr(design,"screens",64)?.iter().find(|x|x["id"]==screen||x["name"]==screen).ok_or_else(||anyhow!("Unknown external screen"))?;arr(&item["composition"],"nodes",4000)?.clone()},
        _=>bail!("Choose library, externalScreens or externalNodes")
    };
    let limit=a["limit"].as_u64().unwrap_or(20).clamp(1,100) as usize;let total=items.len();let start=(offset as usize).min(total);let end=(start+limit).min(total);
    shared_page(a,items[start..end].to_vec(),end<total,offset,json!({"id":v["id"],"revision":v["revision"],"section":section,"initialScreen":design["initialScreen"],"total":total,"external":true,"libraryId":library["libraryId"],"libraryRevision":library["revision"]}))
}
fn external_screen_mut<'a>(design:&'a mut Value,op:&Value)->Result<&'a mut Value>{
    let screen=id(op,"screenId")?;
    design["screens"].as_array_mut().ok_or_else(||anyhow!("Invalid external screens"))?.iter_mut().find(|x|x["id"]==screen).ok_or_else(||anyhow!("Unknown external screen"))
}
fn external_node_mut<'a>(screen:&'a mut Value,op:&Value)->Result<&'a mut Value>{
    let node=id(op,"nodeId")?;
    screen["composition"]["nodes"].as_array_mut().ok_or_else(||anyhow!("Invalid external nodes"))?.iter_mut().find(|n|n["id"]==node).ok_or_else(||anyhow!("Unknown external node"))
}
pub(super) fn edit_mcp(c:&Connection,p:&str,ui:&mut Value,ops:&[Value])->Result<()>{
    ensure!(ops.len()<=256,"Use bounded external edit batches");
    let mut at=0;
    if ops.first().is_some_and(|op|op["op"]=="useProjectLibrary"){
        ensure!(ui.get("externalComposition").is_none()&&ui.get("frames").is_none()&&ui["nodes"].as_array().is_some_and(|n|n.is_empty()),"Only an empty prototype can adopt a project library");
        let op=&ops[0];let library_id=id(op,"libraryEntityId")?;let revision=s(op,"libraryEntityRevision")?;
        let current=entity(c,p,library_id)?;active(&current)?;
        let stored=historical_entity(c,p,library_id,revision)?;
        ensure!(stored["model"]["ui"]["key"]=="library.external","Choose the registered project library");
        let manifest=validate_library(&stored["model"]["ui"]["externalLibrary"])?;
        ensure!(manifest["projectId"]==p,"Library belongs to another project");
        ui["externalComposition"]=json!({"format":"architect-project-design-v1","manifest":manifest,"screens":[],"initialScreen":""});at=1;
    }
    let design=ui.get_mut("externalComposition").ok_or_else(||anyhow!("Select a project library first"))?;
    for op in &ops[at..]{
        match s(op,"op")?{
            "addExternalScreen"=>{
                let i=id(op,"screenId")?;let name=field(op,"name",64,true)?;let m=&design["manifest"];
                let screen=json!({"id":i,"name":name,"scenario":op["scenario"],"composition":{"format":"architect-project-composition-v1","projectId":p,"libraryId":m["libraryId"],"libraryRevision":m["revision"],"rootId":null,"nodes":[]}});
                let frames=design["screens"].as_array_mut().ok_or_else(||anyhow!("Invalid screens"))?;
                ensure!(!frames.iter().any(|f|f["id"]==i||f["name"]==name),"External screen already exists");frames.push(screen);
                if design["initialScreen"].as_str().unwrap_or("").is_empty(){design["initialScreen"]=json!(i);}
            },
            "renameExternalScreen"=>{let name=field(op,"name",64,true)?;external_screen_mut(design,op)?["name"]=json!(name);},
            "setExternalScenario"=>{external_screen_mut(design,op)?["scenario"]=op["scenario"].clone();},
            "setExternalInitial"=>{let i=id(op,"screenId")?;external_screen_mut(design,op)?;design["initialScreen"]=json!(i);},
            "removeExternalScreen"=>{
                let i=id(op,"screenId")?;external_screen_mut(design,op)?;
                let frames=design["screens"].as_array_mut().unwrap();frames.retain(|f|f["id"]!=i);
                let next=frames.first().map(|f|f["id"].clone()).unwrap_or(Value::Null);
                if design["initialScreen"]==i{design["initialScreen"]=next;}
            },
            "putExternalNode"=>{
                let node=op.get("node").ok_or_else(||anyhow!("Node required"))?;let i=id(node,"id")?;
                let screen=external_screen_mut(design,op)?;let nodes=screen["composition"]["nodes"].as_array_mut().unwrap();
                if let Some(old)=nodes.iter_mut().find(|n|n["id"]==i){*old=node.clone();}else{nodes.push(node.clone());}
            },
            "setExternalRoot"=>{let root=op.get("nodeId").ok_or_else(||anyhow!("Root ID required"))?;ensure!(root.is_null()||root.as_str().is_some_and(uuid),"Invalid root ID");external_screen_mut(design,op)?["composition"]["rootId"]=root.clone();},
            "setExternalProperty"=>{
                let field=s(op,"property")?;ensure!(prop(field),"Invalid property name");
                let node=external_node_mut(external_screen_mut(design,op)?,op)?;
                let props=node["props"].as_object_mut().ok_or_else(||anyhow!("Invalid node properties"))?;
                let value=op.get("value").ok_or_else(||anyhow!("Property value required; null removes it"))?;
                if value.is_null(){props.remove(field);}else{props.insert(field.to_owned(),value.clone());}
            },
            "setExternalSlot"=>{
                let field=s(op,"slot")?;ensure!(prop(field),"Invalid slot name");
                let children=op["children"].as_array().ok_or_else(||anyhow!("Slot children must be an array"))?;
                let node=external_node_mut(external_screen_mut(design,op)?,op)?;node["slots"][field]=json!(children);
            },
            "removeExternalNode"=>{
                let i=id(op,"nodeId")?;let screen=external_screen_mut(design,op)?;let graph=&mut screen["composition"];
                let nodes=graph["nodes"].as_array_mut().unwrap();ensure!(nodes.iter().any(|n|n["id"]==i),"Unknown external node");
                let mut removed=HashSet::from([i.to_owned()]);
                loop{let prior=removed.len();for n in nodes.iter(){if n["id"].as_str().is_some_and(|id|removed.contains(id)){for children in n["slots"].as_object().into_iter().flat_map(|x|x.values()){for child in children.as_array().into_iter().flatten(){if let Some(id)=child.as_str(){removed.insert(id.to_owned());}}}}}if removed.len()==prior{break;}}
                nodes.retain(|n|!n["id"].as_str().is_some_and(|id|removed.contains(id)));
                for n in nodes.iter_mut(){if let Some(slots)=n["slots"].as_object_mut(){for children in slots.values_mut(){if let Some(list)=children.as_array_mut(){list.retain(|child|!child.as_str().is_some_and(|id|removed.contains(id)));}}}}
                if graph["rootId"].as_str().is_some_and(|id|removed.contains(id)){graph["rootId"]=Value::Null;}
            },
            _=>bail!("Unknown external prototype edit operation")
        }
    }
    *design=validate(design)?;Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn external_design_round_trip_and_negative_controls(){
        let p=Uuid::new_v4().to_string();let root=Uuid::new_v4().to_string();let child=Uuid::new_v4().to_string();let screen=Uuid::new_v4().to_string();let rev="a".repeat(64);
        let m=json!({"format":"architect-project-library-v1","projectId":p,"libraryId":"test","revision":rev,"components":[{"key":"test.panel","revision":rev,"label":"Panel","props":[],"slots":[{"name":"body","min":0,"max":2,"accepts":["test.text"]}],"events":[]},{"key":"test.text","revision":rev,"label":"Text","props":[{"name":"text","type":"string","required":true}],"slots":[],"events":[]}]});
        let c=json!({"format":"architect-project-composition-v1","projectId":p,"libraryId":"test","libraryRevision":rev,"rootId":root,"nodes":[{"id":root,"componentKey":"test.panel","componentRevision":rev,"props":{},"slots":{"body":[child]}},{"id":child,"componentKey":"test.text","componentRevision":rev,"props":{"text":"Hello"},"slots":{}}]});
        let design=json!({"format":"architect-project-design-v1","manifest":m,"screens":[{"id":screen,"name":"Main","scenario":{"width":800,"height":500,"theme":"light"},"composition":c,"baseline":c}],"initialScreen":screen});
        assert_eq!(validate(&design).unwrap(),design);
        let mut linked=design.clone();linked["screens"][0]["source"]=json!({"key":"home","revision":"a".repeat(64),"label":"Home","scenario":{"width":800,"height":500,"theme":"light"}});assert_eq!(validate(&linked).unwrap(),linked);let mut invalid=linked.clone();invalid["screens"][0]["source"]["key"]=json!("../other");assert!(validate(&invalid).is_err());
        let mut db=init(Connection::open_in_memory().unwrap()).unwrap();let project=super::super::super::dispatch(&mut db,"project.create",&json!({"name":"External UCS persistence"})).unwrap()["id"].as_str().unwrap().to_owned();
        let mut stored=design.clone();stored["manifest"]["projectId"]=json!(project);for screen in stored["screens"].as_array_mut().unwrap(){screen["composition"]["projectId"]=json!(project);screen["baseline"]["projectId"]=json!(project);}
        let library_record=Uuid::new_v4().to_string();let library_request=json!({"projectId":project,"id":library_record,"name":"Project UI library","kind":"UI pattern","status":"Implemented","description":"","model":{"ui":{"subtype":"Design system","key":"library.external","provenance":"Declared","externalLibrary":stored["manifest"]}}});
        let registered=super::super::dispatch(&mut db,"architecture.save",&library_request).unwrap();assert_eq!(registered["model"]["ui"]["externalLibrary"],stored["manifest"]);
        let loaded=super::super::dispatch(&mut db,"architecture.get",&json!({"projectId":project,"id":library_record})).unwrap();assert_eq!(loaded["model"]["ui"]["externalLibrary"],stored["manifest"]);
        let mut duplicate=library_request.clone();duplicate["id"]=json!(Uuid::new_v4().to_string());assert!(super::super::dispatch(&mut db,"architecture.save",&duplicate).is_err());
        // Real project library is read incrementally by MCP; no giant manifest
        // is supplied by the AI when it creates a design.
        let lib_read=super::super::dispatch(&mut db,"architecture.shared.prototype.read",&json!({"projectId":project,"id":library_record,"section":"library","limit":1})).unwrap();
        assert_eq!(lib_read["items"].as_array().unwrap().len(),1);assert_eq!(lib_read["nextOffset"],1);
        let mcp_record=Uuid::new_v4().to_string();let mcp_screen=Uuid::new_v4().to_string();let mcp_root=Uuid::new_v4().to_string();let mcp_child=Uuid::new_v4().to_string();
        let create=json!({"projectId":project,"architectureWrite":true,"id":mcp_record,"name":"AI authoring","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.external.mcp","provenance":"Declared","nodes":[]}}});
        assert_eq!(super::super::dispatch(&mut db,"architecture.shared.create",&create).unwrap()["revision"],"1");
        let mut edit=json!({"projectId":project,"architectureWrite":true,"id":mcp_record,"revision":"1","operations":[{"op":"useProjectLibrary","libraryEntityId":library_record,"libraryEntityRevision":"1"},{"op":"addExternalScreen","screenId":mcp_screen,"name":"Main","scenario":{"width":800,"height":500,"theme":"light"}},{"op":"putExternalNode","screenId":mcp_screen,"node":{"id":mcp_root,"componentKey":"test.panel","componentRevision":rev,"props":{},"slots":{"body":[mcp_child]}}},{"op":"putExternalNode","screenId":mcp_screen,"node":{"id":mcp_child,"componentKey":"test.text","componentRevision":rev,"props":{"text":"From MCP"},"slots":{}}},{"op":"setExternalRoot","screenId":mcp_screen,"nodeId":mcp_root}]});
        assert_eq!(super::super::dispatch(&mut db,"architecture.shared.prototype.edit",&edit).unwrap()["revision"],"2");
        assert!(super::super::dispatch(&mut db,"architecture.shared.prototype.edit",&edit).is_err());
        let read=json!({"projectId":project,"id":mcp_record,"revision":"2","section":"externalNodes","screen":mcp_screen});
        let nodes=super::super::dispatch(&mut db,"architecture.shared.prototype.read",&read).unwrap();assert_eq!(nodes["total"],2);assert_eq!(nodes["items"][1]["props"]["text"],"From MCP");
        edit["revision"]=json!("2");edit["operations"]=json!([{"op":"setExternalProperty","screenId":mcp_screen,"nodeId":mcp_child,"property":"text","value":"Edited by MCP"}]);
        edit["architectureWrite"]=json!(false);assert!(super::super::dispatch(&mut db,"architecture.shared.prototype.edit",&edit).is_err());edit["architectureWrite"]=json!(true);
        assert_eq!(super::super::dispatch(&mut db,"architecture.shared.prototype.edit",&edit).unwrap()["revision"],"3");
        let saved=super::super::dispatch(&mut db,"architecture.get",&json!({"projectId":project,"id":mcp_record})).unwrap();assert_eq!(saved["model"]["ui"]["externalComposition"]["screens"][0]["composition"]["nodes"][1]["props"]["text"],"Edited by MCP");
        edit["revision"]=json!("3");edit["operations"][0]["value"]=json!(42);assert!(super::super::dispatch(&mut db,"architecture.shared.prototype.edit",&edit).is_err());
        let record=Uuid::new_v4().to_string();let mut request=json!({"projectId":project,"id":record,"name":"External design","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.external.persist","provenance":"Declared","externalComposition":stored}}});
        let first=super::super::dispatch(&mut db,"architecture.save",&request).unwrap();assert_eq!(first["model"]["ui"]["externalComposition"],stored);
        let mut unregistered=request.clone();unregistered["id"]=json!(Uuid::new_v4().to_string());unregistered["model"]["ui"]["key"]=json!("prototype.external.invalid");unregistered["model"]["ui"]["externalComposition"]["manifest"]["components"][0]["label"]=json!("Different component contract");assert!(super::super::dispatch(&mut db,"architecture.save",&unregistered).is_err());
        let mut revision_collision=library_request.clone();revision_collision["revision"]=json!("1");revision_collision["model"]["ui"]["externalLibrary"]["components"][0]["label"]=json!("Different component contract");assert!(super::super::dispatch(&mut db,"architecture.save",&revision_collision).is_err());
        let mut next=library_request.clone();next["revision"]=json!("1");next["model"]["ui"]["externalLibrary"]["revision"]=json!("b".repeat(64));next["model"]["ui"]["externalLibrary"]["components"][0]["label"]=json!("Updated panel");assert_eq!(super::super::dispatch(&mut db,"architecture.save",&next).unwrap()["revision"],"2");
        let mut historic=request.clone();historic["id"]=json!(Uuid::new_v4().to_string());historic["model"]["ui"]["key"]=json!("prototype.external.historical");assert_eq!(super::super::dispatch(&mut db,"architecture.save",&historic).unwrap()["revision"],"1");
        let reloaded=super::super::dispatch(&mut db,"architecture.get",&json!({"projectId":project,"id":record})).unwrap();assert_eq!(reloaded["model"]["ui"]["externalComposition"],stored);
        request["revision"]=json!("1");request["model"]["ui"]["externalComposition"]["screens"][0]["composition"]["nodes"][1]["props"]["text"]=json!("Edited");let revised=super::super::dispatch(&mut db,"architecture.save",&request).unwrap();assert_eq!(revised["revision"],"2");
        let prior=super::super::dispatch(&mut db,"architecture.revision",&json!({"projectId":project,"id":record,"revision":"1"})).unwrap();assert_eq!(prior["model"]["ui"]["externalComposition"],stored);
        let ui=json!({"externalComposition":design});assert!(scope(&ui,&p).is_ok());assert!(scope(&ui,&Uuid::new_v4().to_string()).is_err());
        let mut bad=design.clone();bad["screens"][0]["composition"]["nodes"][0]["slots"]["body"]=json!([child,child]);assert!(validate(&bad).is_err());
        let mut bad=design.clone();bad["screens"][0]["composition"]["nodes"][1]["props"]["text"]=json!(12);assert!(validate(&bad).is_err());
        let mut bad=design.clone();bad["screens"][0]["composition"]["nodes"][1]["componentRevision"]=json!("b".repeat(64));assert!(validate(&bad).is_err());
        let mut empty=design.clone();empty["screens"][0]["composition"]["nodes"]=json!([]);empty["screens"][0]["composition"]["rootId"]=Value::Null;assert!(validate(&empty).is_ok());
    }
}
