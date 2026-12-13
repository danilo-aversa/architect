//! Atomic synchronization of immutable library imports. Never overwrite local
//! modifications: a conflict rolls back the library save and every consumer.
use super::*;

pub(super) fn propagate(tx:&Transaction<'_>,p:&str,library:&Value)->Result<Vec<Value>> {
    let library_id=s(library,"id")?.to_owned();
    let mut manifests=BTreeMap::<String,Value>::new();
    {
        let mut st=tx.prepare("SELECT e.id,r.manifest FROM architecture_entities e JOIN source_roots r ON r.project_id=e.project_id AND r.root=json_extract(e.model_json,'$.ui.source.rootHash') WHERE e.project_id=? AND e.archived=0")?;
        let rows=st.query_map([p],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))?;
        for row in rows {
            let (id,raw)=row?;
            manifests.insert(id,serde_json::from_str(&raw)?);
        }
    }
    let references=|m:&Value| -> BTreeSet<String> {
        m["libraryPins"].as_array().into_iter().flatten().filter_map(|pin|pin["id"].as_str().map(str::to_owned)).collect()
    };
    let mut affected=BTreeSet::from([library_id.clone()]);
    loop {
        let next=manifests.iter().filter(|(id,m)|!affected.contains(*id)&&references(m).iter().any(|d|affected.contains(d))).map(|(id,_)|id.clone()).collect::<Vec<_>>();
        if next.is_empty(){break;}
        affected.extend(next);
        ensure!(affected.len()<=65,"At most 64 dependent designs per coordinated update");
    }
    let library_manifest=manifests.get(&library_id).context("Library source unavailable")?;
    ensure!(!references(library_manifest).iter().any(|d|affected.contains(d)),"Cyclic library dependency");
    let mut remaining=affected.clone();remaining.remove(&library_id);
    let mut updated=BTreeMap::from([(library_id,library.clone())]);
    let mut receipts=Vec::new();
    while !remaining.is_empty(){
        let next=remaining.iter().find(|id|references(&manifests[*id]).iter().all(|d|!remaining.contains(d))).cloned().context("Cyclic library dependency")?;
        remaining.remove(&next);
        let old=entity(tx,p,&next)?;
        let revision=s(&old,"revision")?;
        let root=root_of(&old)?;
        let mut m=manifests[&next].clone();
        let mut tree=read_tree(tx,p,root)?;
        let pins=m["libraryPins"].as_array().cloned().unwrap_or_default();
        let mut changed=false;
        for pin in pins {
            let from=s(&pin,"id")?;
            let Some(new)=updated.get(from) else {continue};
            let new_rev=s(new,"revision")?;
            if pin["revision"]==new_rev {continue;}
            let dest=s(&pin,"into").context("Library pin has no import directory; update it explicitly")?;
            valid_path(dest)?;
            let prefix=format!("{dest}/");
            let prior_root=s(&pin,"rootHash")?;
            let prior_revision=s(&pin,"revision")?;
            let pinned=historical_entity(tx,p,from,prior_revision)?;
            ensure!(root_of(&pinned)?==prior_root,"Pinned library revision hash mismatch");
            let prior_tree=read_tree(tx,p,prior_root)?;
            let actual:Tree=tree.iter().filter_map(|(path,item)|path.strip_prefix(&prefix).map(|local|(local.to_owned(),item.clone()))).collect();
            ensure!(actual==prior_tree,"Library update conflict in {} at {}: imported files were locally modified",s(&old,"name")?,dest);
            // A package version conflict is not safely resolvable by guessing.
            let new_manifest=load_manifest(tx,p,root_of(new)?)?;
            if let Some(deps)=new_manifest["dependencies"].as_object(){
                let current=m.as_object_mut().unwrap().entry("dependencies").or_insert_with(||json!({})).as_object_mut().context("Invalid dependency map")?;
                for (name,version) in deps {
                    ensure!(current.get(name).is_none_or(|v|v==version),"Library dependency version conflict in {}: {}",s(&old,"name")?,name);
                    current.insert(name.clone(),version.clone());
                }
            }
            tree.retain(|path,_|!path.starts_with(&prefix));
            m["libraryPins"].as_array_mut().context("Missing library pins")?.retain(|v|v!=&pin);
            apply(tx,p,&next,revision,&mut m,&mut tree,&json!({"op":"import","fromId":from,"fromRevision":new_rev,"into":dest}))?;
            changed=true;
        }
        if !changed{updated.insert(next,old);continue;}
        let new_root=save_tree(tx,p,&m,&tree)?;
        if new_root==root {updated.insert(next,old);continue;}
        let mut model=old["model"].clone();
        model["ui"]["source"]=source_ref(&m,&new_root);
        ensure!(tx.execute(&format!("UPDATE architecture_entities SET model_json=?,revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=? AND revision=? AND archived=0"),params![model.to_string(),p,next,revision.parse::<i64>()?])?==1,"Dependent design changed during update");
        let saved=snapshot_record(tx,p,&next,"entity","architecture.entity.updated")?;
        receipts.push(json!({"id":next,"revision":saved["revision"],"rootHash":new_root}));
        updated.insert(next,saved);
    }
    Ok(receipts)
}
