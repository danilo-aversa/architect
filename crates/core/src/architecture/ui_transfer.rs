//! Explicit portable catalogue snapshots. The project's own authored graph and
//! history remain canonical. Import maps source IDs to new local IDs and
//! preserves exact prototype revisions, never overwriting an existing key.
use super::*;
use std::collections::{HashMap,HashSet};
const MAX_BUNDLE:u64=64*1024*1024;
const MAX_ENTITIES:usize=256;
const MAX_HISTORY:usize=2048;
const MAX_EDGES:usize=2048;

fn snapshot_model(v:&Value,source:&str,local:&str,map:&HashMap<String,(String,bool)>)->Result<Value>{
    ensure!(v["projectId"]==source&&v["kind"]=="UI pattern","Invalid catalogue entity scope/type");
    let source_id=id(v,"id")?;let revision=s(v,"revision")?;ensure!(revision.parse::<i64>().is_ok_and(|n|n>0),"Invalid catalogue entity revision");
    let (new_id,_)=map.get(source_id).ok_or_else(||anyhow!("Catalogue contains an unmapped entity"))?;
    let status=ui_choice(v,"status",&["Planned","Implemented","Retired"])?;
    let mut model=validate_model("UI pattern",v)?;
    external_ucs::scope(&model["ui"],local)?;
    ensure!(model.get("ui").is_some(),"Catalogue entry lacks structured UI metadata");
    let refs=model["ui"]["alternatives"].as_array_mut().ok_or_else(||anyhow!("Invalid alternative list"))?;
    for a in refs{
        let source_alt=id(a,"entityId")?;
        a["entityId"]=json!(map.get(source_alt).ok_or_else(||anyhow!("Study references a prototype outside this catalogue"))?.0);
    }
    model["ui"]["origin"]=json!({"projectId":source,"id":source_id,"revision":revision,"status":status});
    let model=validate_model("UI pattern",&json!({"model":model}))?;
    Ok(json!({"id":new_id,"projectId":local,"name":field(v,"name",256,true)?,"kind":"UI pattern","status":if status=="Retired"{"Retired"}else{"Planned"},"description":field(v,"description",16*1024,false)?,"revision":revision,"archived":v["archived"].as_bool().ok_or_else(||anyhow!("Invalid archive state"))?,"updatedAt":field(v,"updatedAt",128,false)?,"model":model,"provenance":"Declared"}))
}
fn verify_source(c:&Connection,p:&str,v:&Value)->Result<()>{
    if let Some(pointer)=v["model"]["ui"].get("source"){
        let root=s(pointer,"rootHash")?;let manifest=source::load_manifest(c,p,root)?;
        ensure!(*pointer==source::source_ref(&manifest,root),"Catalogue source reference does not match its saved manifest");
    }
    Ok(())
}
fn images(v:&Value,hashes:&mut HashSet<String>)->Result<()>{
    for a in model_list(&v["model"]["ui"],"assets",usize::MAX)?{let hash=s(a,"hash")?;ensure!(ui_assets::valid_hash(hash),"Invalid image reference");hashes.insert(hash.to_owned());}Ok(())
}
fn rows(c:&Connection,p:&str)->Result<(Vec<Value>,Vec<Value>,Vec<Value>)>{
    let mut st=c.prepare(&format!("SELECT {ENTITY} FROM architecture_entities WHERE project_id=? AND kind='UI pattern' AND json_extract(model_json,'$.ui.key') IS NOT NULL ORDER BY id LIMIT 257"))?;
    let entities=st.query_map([p],entity_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    ensure!(!entities.is_empty()&&entities.len()<=MAX_ENTITIES,"Catalogue export supports 1–256 structured entities");
    let ids=entities.iter().map(|e|e["id"].as_str().unwrap()).collect::<HashSet<_>>();
    let mut history=Vec::new();
    let mut st=c.prepare("SELECT snapshot FROM architecture_history WHERE project_id=? AND entity_type='entity' AND id=? ORDER BY revision LIMIT 2049")?;
    for e in &entities{
        let mut snapshots=st.query(params![p,e["id"].as_str().unwrap()])?;
        while let Some(row)=snapshots.next()?{let s:Value=serde_json::from_str(&row.get::<_,String>(0)?)?;if s["kind"]=="UI pattern"&&s["model"]["ui"].is_object(){history.push(s);ensure!(history.len()<=MAX_HISTORY,"Catalogue history exceeds 2048 snapshots");}}
    }
    let mut st=c.prepare(&format!("SELECT {EDGE} FROM architecture_edges WHERE project_id=? AND target_kind='entity' AND archived=0 ORDER BY id"))?;
    let mut rs=st.query([p])?;let mut edges=Vec::new();
    while let Some(r)=rs.next()?{let e=edge_row(r)?;if ids.contains(e["fromId"].as_str().unwrap_or(""))&&ids.contains(e["targetId"].as_str().unwrap_or("")){edges.push(e);ensure!(edges.len()<=MAX_EDGES,"Catalogue relationship limit exceeded");}}
    for snapshot in entities.iter().chain(history.iter()){
        for alt in model_list(&snapshot["model"]["ui"],"alternatives",12)?{ensure!(ids.contains(s(alt,"entityId")?),"A study references a historical prototype outside the catalogue");}
    }
    Ok((entities,history,edges))
}
pub(super) fn export_bundle(c:&Connection,p:&str,a:&Value)->Result<Value>{
    get_project(c,p)?;let path=Path::new(field(a,"path",16384,true)?);let include=a["includeAssets"].as_bool().unwrap_or(false);
    let(entities,history,edges)=rows(c,p)?;let mut hashes=HashSet::new();
    for v in entities.iter().chain(history.iter()){images(v,&mut hashes)?;}
    let mut assets=Vec::new();let mut size=0usize;
    for hash in hashes{let mut asset=ui_assets::get(c,p,&hash)?;if !include{asset.as_object_mut().unwrap().remove("hex");}else{size+=asset["hex"].as_str().unwrap_or("").len();ensure!(size as u64<=MAX_BUNDLE,"Catalogue visual assets exceed 64 MiB export limit");}assets.push(asset);}
    let counts=json!({"exported":true,"entities":entities.len(),"history":history.len(),"relationships":edges.len(),"assets":assets.len(),"includedAssets":include});
    let sources=source::export_catalogue(c,p,entities.iter().chain(history.iter()))?;
    let bundle=json!({"prototypeSource":sources,"format":"architect-ui-catalogue","version":1,"sourceProject":p,"entities":entities,"history":history,"relationships":edges,"assets":assets,"includedAssets":include});
    let bytes=serde_json::to_vec(&bundle)?;ensure!(bytes.len() as u64<=MAX_BUNDLE,"Catalogue bundle exceeds 64 MiB");
    file_output::publish(path, "catalogue", "Choose a new catalogue filename", |staged| {
        fs::write(staged, &bytes)?;
        Ok(counts)
    })
}
pub(super) fn import_bundle(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let path=Path::new(field(a,"path",16384,true)?);
    let meta=fs::symlink_metadata(path)?;ensure!(meta.is_file()&&!meta.file_type().is_symlink()&&meta.len()<=MAX_BUNDLE,"Choose a regular catalogue bundle up to 64 MiB");
    let mut bytes=Vec::new();fs::File::open(path)?.take(MAX_BUNDLE+1).read_to_end(&mut bytes)?;ensure!(bytes.len() as u64<=MAX_BUNDLE,"Catalogue bundle too large");
    let bundle:Value=serde_json::from_slice(&bytes)?;
    ensure!(bundle["format"]=="architect-ui-catalogue"&&bundle["version"]==1,"Unknown catalogue bundle format");
    let source=id(&bundle,"sourceProject")?;ensure!(source!=p,"This catalogue belongs to the current project");
    let entities=model_list(&bundle,"entities",MAX_ENTITIES)?;let history=model_list(&bundle,"history",MAX_HISTORY)?;let relationships=model_list(&bundle,"relationships",MAX_EDGES)?;let assets=model_list(&bundle,"assets",MAX_HISTORY)?;
    ensure!(!entities.is_empty(),"Catalogue is empty");
    let tx=c.transaction()?;get_project(&tx,p)?;
    let mut map=HashMap::<String,(String,bool)>::new();let mut keys=HashSet::new();let mut source_revisions=HashMap::new();
    for e in entities{
        let source_id=id(e,"id")?;ensure!(e["projectId"]==source&&e["kind"]=="UI pattern","Catalogue entity scope/type mismatch");
        let model=validate_model("UI pattern",e)?;external_ucs::scope(&model["ui"],p)?;let key=s(&model["ui"],"key")?;ensure!(keys.insert(key.to_owned()),"Duplicate catalogue key");
        let revision=s(e,"revision")?.parse::<i64>()?;ensure!(revision>0,"Invalid entity revision");
        // An existing local key must be checked before reuse by import origin.
        let existing:Option<(String,String)>=tx.query_row("SELECT id,model_json FROM architecture_entities WHERE project_id=?1 AND (json_extract(model_json,'$.ui.key')=?2 OR (json_extract(model_json,'$.ui.origin.projectId')=?3 AND json_extract(model_json,'$.ui.origin.id')=?4)) ORDER BY (json_extract(model_json,'$.ui.key')=?2) DESC,id LIMIT 1",params![p,key,source,source_id],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
        let mapping=if let Some((id,model))=existing{let model:Value=serde_json::from_str(&model)?;let o=&model["ui"]["origin"];
            ensure!(o["projectId"]==source&&o["id"]==source_id&&o["revision"]==revision.to_string(),"Catalogue key or source revision conflicts with existing local data; nothing imported");(id,false)
        }else{(Uuid::new_v4().to_string(),true)};
        ensure!(map.insert(source_id.to_owned(),mapping).is_none(),"Duplicate source entity ID");source_revisions.insert(source_id.to_owned(),revision);
    }
    let mut imported_assets=0;let mut hashes=HashSet::new();
    for a in assets{let hash=s(a,"hash")?;ensure!(ui_assets::valid_hash(hash)&&hashes.insert(hash),"Invalid or duplicate catalogue image");
        if let Some(hex)=a.get("hex").and_then(Value::as_str){let bytes=ui_assets::decode(hex)?;ensure!(ui_assets::hash_value(&bytes)==hash,"Catalogue image checksum mismatch");
            let existed=ui_assets::exists(&tx,p,hash)?;let receipt=ui_assets::insert(&tx,p,&bytes)?;ensure!(receipt["mime"]==a["mime"]&&receipt["width"]==a["width"]&&receipt["height"]==a["height"],"Catalogue image metadata mismatch");if !existed{imported_assets+=1;}
        }
    }
    let mut current=Vec::new();let mut snapshots=Vec::new();let mut snapshot_ids=HashSet::new();let mut required_hashes=HashSet::new();
    for e in entities{let value=snapshot_model(e,source,p,&map)?;images(&value,&mut required_hashes)?;current.push((id(e,"id")?.to_owned(),value));}
    for e in history{
        let id_src=id(e,"id")?;let revision=s(e,"revision")?.parse::<i64>()?;
        ensure!(source_revisions.get(id_src).is_some_and(|last|revision>0&&revision<=*last)&&snapshot_ids.insert((id_src,revision)),"Invalid/duplicate catalogue history revision");
        let value=snapshot_model(e,source,p,&map)?;images(&value,&mut required_hashes)?;snapshots.push((id_src.to_owned(),revision,value));
    }
    for hash in required_hashes{ensure!(ui_assets::exists(&tx,p,&hash)?,"Catalogue references an unavailable image; export with visual assets");}
    let roots=entities.iter().chain(history.iter()).filter_map(|v|v["model"]["ui"]["source"]["rootHash"].as_str().map(str::to_owned)).collect();
    super::source::import_catalogue(&tx,p,&bundle["prototypeSource"],&roots)?;
    for (_,v) in &current { verify_source(&tx,p,v)?; }
    for (_,_,v) in &snapshots { verify_source(&tx,p,v)?; }
    let mut created=0;
    for (source_id,v) in &current{
        if !map[source_id].1{continue;}
        let revision=s(v,"revision")?.parse::<i64>()?;
        tx.execute(&format!("INSERT INTO architecture_entities(id,project_id,name,kind,status,description,revision,archived,updated_at,model_json) VALUES(?,?,?,'UI pattern',?,?,?,?,{NOW},?)"),
          params![s(v,"id")?,p,s(v,"name")?,s(v,"status")?,s(v,"description")?,revision,v["archived"].as_bool().unwrap(),v["model"].to_string()])?;
        created+=1;
    }
    for (source_id,revision,v) in &snapshots{
        if !map[source_id].1||*revision==source_revisions[source_id]{continue;}
        tx.execute("INSERT INTO architecture_history VALUES(?,?,?,?,?)",params![p,"entity",s(v,"id")?,revision,v.to_string()])?;
    }
    for (source_id,v) in &current{
        if map[source_id].1{snapshot_record(&tx,p,s(v,"id")?,"entity","architecture.entity.imported")?;}
    }
    // Validate every exact alternative after all dependency histories exist.
    for v in current.iter().map(|(_,v)|v).chain(snapshots.iter().map(|(_,_,v)|v)){
        validate_reusable_references(&tx,p,&v["model"]["ui"])?;
        for alt in model_list(&v["model"]["ui"],"alternatives",12)?{
            let target=historical_entity(&tx,p,id(alt,"entityId")?,s(alt,"revision")?)?;
            ensure!(target["model"]["ui"]["subtype"]=="Prototype","Catalogue alternative is not a prototype revision");
        }
    }
    let mut linked=0;let mut skipped_edges=0;
    for e in relationships{
        ensure!(e["projectId"]==source&&e["targetKind"]=="entity"&&e["archived"]==false,"Invalid catalogue relationship");
        let from=&map.get(id(e,"fromId")?).ok_or_else(||anyhow!("Unmapped relationship source"))?.0;
        let to=&map.get(id(e,"targetId")?).ok_or_else(||anyhow!("Unmapped relationship target"))?.0;
        if entity(&tx,p,from)?["archived"]==true||entity(&tx,p,to)?["archived"]==true{skipped_edges+=1;continue;}
        let relation=s(e,"relation")?;let rationale=field(e,"rationale",2048,false)?;
        let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_edges WHERE project_id=?1 AND from_id=?2 AND target_id=?3 AND target_kind='entity' AND relation=?4)",params![p,from,to,relation],|r|r.get(0))?;
        if exists{skipped_edges+=1;continue;}
        let i=Uuid::new_v4().to_string();validate_target(&tx,p,from,relation,"entity",Some(to),&i)?;
        tx.execute(&format!("INSERT INTO architecture_edges(id,project_id,from_id,relation,target_kind,target_id,rationale,updated_at) VALUES(?,?,?,?,'entity',?,?,{NOW})"),params![i,p,from,relation,to,rationale])?;
        snapshot_record(&tx,p,&i,"edge","architecture.edge.imported")?;linked+=1;
    }
    tx.commit()?;Ok(json!({"imported":created,"skipped":entities.len()-created,"relationships":linked,"skippedRelationships":skipped_edges,"assets":imported_assets}))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn import_checks_the_canonical_key_before_reusing_a_renamed_origin() {
        let c = &mut init(Connection::open_in_memory().unwrap()).unwrap();
        let source = crate::dispatch(c, "project.create", &json!({"name":"Source"})).unwrap();
        let target = crate::dispatch(c, "project.create", &json!({"name":"Target"})).unwrap();
        let p = source["id"].as_str().unwrap();
        let q = target["id"].as_str().unwrap();
        let temp = tempfile::tempdir().unwrap();
        let first = json!({"path":temp.path().join("first.json"),"includeAssets":true});
        let extended = json!({"path":temp.path().join("extended.json"),"includeAssets":true});
        let design = |project, id, name, key| json!({
            "projectId":project,"id":id,"name":name,"kind":"UI pattern","status":"Planned","description":"",
            "model":{"ui":{"subtype":"Prototype","key":key,"provenance":"Declared"}}
        });

        let key = "prototype.conflict";
        save_entity(c, p, &design(p, Uuid::new_v4().to_string(), "Original", key)).unwrap();
        export_bundle(c, p, &first).unwrap();
        assert_eq!(import_bundle(c, q, &first).unwrap()["imported"], 1);

        let items = list(c, q, &json!({"domain":"ui"})).unwrap();
        let imported_id = items["items"][0]["id"].as_str().unwrap();
        let mut renamed = entity(c, q, imported_id).unwrap();
        renamed["model"]["ui"]["key"] = json!("prototype.conflict.local");
        save_entity(c, q, &renamed).unwrap();
        assert_eq!(import_bundle(c, q, &first).unwrap()["skipped"], 1);

        let local = "ffffffff-ffff-4fff-bfff-ffffffffffff";
        assert!(local > imported_id);
        let owner = save_entity(c, q, &design(q, local.to_owned(), "Independent local owner", key)).unwrap();
        save_entity(c, p, &design(p, Uuid::new_v4().to_string(), "Additional", "prototype.extra")).unwrap();
        export_bundle(c, p, &extended).unwrap();

        let error = import_bundle(c, q, &extended).unwrap_err();
        assert!(error.to_string().contains("key or source revision conflicts"));
        assert_eq!(entity(c, q, local).unwrap(), owner);
        assert!(list(c, q, &json!({"domain":"ui","query":"prototype.extra"})).unwrap()["items"].as_array().unwrap().is_empty());
    }

    #[test]fn transfer_pins_history_and_never_overwrites(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::super::dispatch(&mut c,"project.create",&json!({"name":"Source"})).unwrap()["id"].as_str().unwrap().to_string();
        let q=super::super::super::dispatch(&mut c,"project.create",&json!({"name":"Destination"})).unwrap()["id"].as_str().unwrap().to_string();
        let proto=Uuid::new_v4().to_string();let study=Uuid::new_v4().to_string();let alt=Uuid::new_v4().to_string();
        let mut req=json!({"id":proto,"projectId":p,"name":"First","kind":"UI pattern","status":"Implemented","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.test","provenance":"Declared"}}});
        save_entity(&mut c,&p,&req).unwrap();req["revision"]=json!("1");req["name"]=json!("Second");save_entity(&mut c,&p,&req).unwrap();
        save_entity(&mut c,&p,&json!({"id":study,"projectId":p,"name":"Study","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Study","key":"study.test","provenance":"Declared","alternatives":[{"id":alt,"entityId":proto,"revision":"1"}],"chosenAlternative":alt}}})).unwrap();
        let path=std::env::temp_dir().join(format!("architect-ui-{}.json",Uuid::new_v4()));
        let args=json!({"path":path.to_str().unwrap(),"includeAssets":true});export_bundle(&c,&p,&args).unwrap();
        let published=fs::read(&path).unwrap();
        let collision=export_bundle(&c,&p,&args).unwrap_err();
        assert_eq!(collision.to_string(),"Choose a new catalogue filename");
        assert_eq!(fs::read(&path).unwrap(),published);
        assert_eq!(import_bundle(&mut c,&q,&args).unwrap()["imported"],2);
        let result=list(&c,&q,&json!({"domain":"ui","query":"study.test"})).unwrap();let e=entity(&c,&q,id(&result["items"][0],"id").unwrap()).unwrap();
        let a=&e["model"]["ui"]["alternatives"][0];let pinned=historical_entity(&c,&q,id(a,"entityId").unwrap(),"1").unwrap();assert_eq!(pinned["name"],"First");assert_ne!(pinned["id"],proto);
        assert_eq!(import_bundle(&mut c,&q,&args).unwrap()["imported"],0);
        let mut edited=e.clone();edited["name"]=json!("Local edit");save_entity(&mut c,&q,&edited).unwrap();
        assert_eq!(import_bundle(&mut c,&q,&args).unwrap()["skipped"],2);assert_eq!(entity(&c,&q,id(&e,"id").unwrap()).unwrap()["name"],"Local edit");
        fs::remove_file(path).unwrap();
    }
}
