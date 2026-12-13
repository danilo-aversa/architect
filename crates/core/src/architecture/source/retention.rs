//! Keep recent executable source snapshots and their explicit dependencies.
//! The first source revision is a permanent baseline. Referenced older
//! snapshots are exempt: never break a study, a library pin or saved evidence.
use super::*;
const KEEP_RECENT:usize=20;

fn protect(set:&mut BTreeSet<(String,i64)>,id:&Value,rev:&Value){
    if let (Some(id),Some(rev))=(id.as_str(),rev.as_str().and_then(|v|v.parse::<i64>().ok())){
        if rev>0{set.insert((id.to_owned(),rev));}
    }
}
pub(super) fn prune(c:&Connection,p:&str)->Result<usize>{
    let candidates:Vec<(String,i64)>={
        let mut st=c.prepare("SELECT id,revision FROM (
            SELECT id,revision,ROW_NUMBER() OVER(PARTITION BY id ORDER BY revision DESC) AS position,
            MIN(revision) OVER(PARTITION BY id) AS baseline
            FROM architecture_history WHERE project_id=?1 AND entity_type='entity'
            AND json_type(snapshot,'$.model.ui.source.rootHash')='text'
        ) WHERE position>?2 AND revision<>baseline")?;
        let rows=st.query_map(params![p,KEEP_RECENT as i64],|r|Ok((r.get(0)?,r.get(1)?)))?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    if candidates.is_empty(){return Ok(0);}
    let mut keep=BTreeSet::new();
    // Scan stored manifests, including old consumer revisions. A later
    // maintenance pass can reclaim a library pin whose final owner was pruned.
    {
        let mut st=c.prepare("SELECT manifest FROM source_roots WHERE project_id=?")?;
        let mut rows=st.query([p])?;
        while let Some(row)=rows.next()?{
            let m:Value=serde_json::from_str(row.get_ref(0)?.as_str()?)?;
            for pin in m["libraryPins"].as_array().into_iter().flatten(){
                protect(&mut keep,&pin["id"],&pin["revision"]);
            }
            let provenance=&m["provenance"];
            protect(&mut keep,&provenance["sourceDesign"],&provenance["sourceRevision"]);
            protect(&mut keep,&provenance["reconciliation"]["id"],&provenance["reconciliation"]["revision"]);
        }
    }
    {
        let mut st=c.prepare("SELECT snapshot FROM architecture_history WHERE project_id=? AND entity_type='entity'")?;
        let mut rows=st.query([p])?;
        while let Some(row)=rows.next()?{
            let v:Value=serde_json::from_str(row.get_ref(0)?.as_str()?)?;
            let ui=&v["model"]["ui"];
            for a in ui["alternatives"].as_array().into_iter().flatten(){
                protect(&mut keep,&a["entityId"],&a["revision"]);
            }
            for asset in ui["assets"].as_array().into_iter().flatten(){
                let capture=&asset["capture"];
                protect(&mut keep,&capture["prototypeId"],&capture["sourceRevision"]);
            }
        }
    }
    {
        let mut st=c.prepare("SELECT payload FROM content_block_versions WHERE project_id=? AND kind='reference'")?;
        let mut rows=st.query([p])?;
        while let Some(row)=rows.next()?{
            let block:Value=serde_json::from_str(row.get_ref(0)?.as_str()?)?;
            if block["mode"]=="pinned"{
                protect(&mut keep,&block["target"]["id"],&block["target"]["revision"]);
            }
        }
    }
    let mut removed=0;
    for (id,revision) in candidates {
        if keep.contains(&(id.clone(),revision)){continue;}
        removed+=c.execute("DELETE FROM architecture_history WHERE project_id=? AND entity_type='entity' AND id=? AND revision=? AND revision<>(SELECT revision FROM architecture_entities WHERE project_id=? AND id=?)",params![p,id,revision,p,id])?;
    }
    if removed>0 {collect_unused(c,p)?;}
    Ok(removed)
}
