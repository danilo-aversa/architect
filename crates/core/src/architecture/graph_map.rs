//! Compact, read-only local graph projection. Authored entities/edges stay the
//! sole topology authority. A bounded transport page is not a graph size limit.
use super::*;
use std::collections::{BTreeMap,HashMap,VecDeque};
use std::hash::{Hash,Hasher};
use std::cell::RefCell;

#[derive(Debug,Hash)]
struct MapNode {
    id:String,name:String,kind:String,status:String,revision:i64,
    x:i64,y:i64,width:i64,height:i64,
}
#[derive(Debug,Hash)]
struct MapEdge { id:String,from_id:String,target_id:String,relation:String,revision:i64 }
struct Snapshot { project:String,seq:i64,revision:String,nodes:Vec<MapNode>,edges:Vec<MapEdge> }
// Only the latest project projection is cached in the Core thread. The existing
// project change sequence fences it; nothing is duplicated on disk.
thread_local!{static MAP_CACHE:RefCell<Option<Snapshot>>=const{RefCell::new(None)};}

fn place(nodes:&mut [MapNode],edges:&[MapEdge]){
    let lookup:HashMap<&str,usize>=nodes.iter().enumerate().map(|(i,n)|(n.id.as_str(),i)).collect();
    let mut outgoing=vec![Vec::<usize>::new();nodes.len()];
    let mut incoming=vec![0usize;nodes.len()];
    for e in edges.iter().filter(|e|e.relation=="contains"){
        if let (Some(&from),Some(&to))=(lookup.get(e.from_id.as_str()),lookup.get(e.target_id.as_str())){
            outgoing[from].push(to);incoming[to]+=1;
        }
    }
    let mut rank=vec![0usize;nodes.len()];
    let mut ready:VecDeque<usize>=incoming.iter().enumerate().filter_map(|(i,n)|(*n==0).then_some(i)).collect();
    while let Some(i)=ready.pop_front(){
        for &j in &outgoing[i]{
            rank[j]=rank[j].max(rank[i]+1);
            incoming[j]-=1;
            if incoming[j]==0{ready.push_back(j);}
        }
    }
    // Containment is acyclic by the domain validator. Non-containment edges
    // may cycle and never participate in rank calculation.
    let max_rank=rank.iter().copied().max().unwrap_or(0);
    let mut levels:BTreeMap<usize,Vec<usize>>=BTreeMap::new();
    for (i,n) in nodes.iter().enumerate(){
        let level=if rank[i]==0&&outgoing[i].is_empty(){
            match n.kind.as_str(){
                "Data entity"=>max_rank+1,
                "Interface"|"Contract"|"Event"|"State machine"=>max_rank+2,
                "Technology"=>max_rank+3,
                _=>0,
            }
        }else{rank[i]};
        levels.entry(level).or_default().push(i);
    }
    drop(lookup);
    let per_column=((nodes.len() as f64).sqrt().ceil() as usize).max(4);
    let mut column=0i64;
    for (_,members) in levels{
        for (row,&i) in members.iter().enumerate(){
            nodes[i].x=32+(column+(row/per_column) as i64)*300;
            nodes[i].y=32+(row%per_column) as i64*126;
        }
        column+=members.len().div_ceil(per_column) as i64;
    }
}

fn snapshot(c:&Connection,p:&str,seq:i64)->Result<Snapshot>{
    let mut ns=c.prepare("SELECT id,name,kind,status,revision FROM architecture_entities WHERE project_id=? AND archived=0 AND kind<>'UI pattern' ORDER BY kind,name COLLATE NOCASE,id")?;
    let mut nodes=ns.query_map([p],|r|Ok(MapNode{id:r.get(0)?,name:r.get(1)?,kind:r.get(2)?,status:r.get(3)?,revision:r.get(4)?,x:0,y:0,width:224,height:86}))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut es=c.prepare("SELECT e.id,e.from_id,e.target_id,e.relation,e.revision FROM architecture_edges e JOIN architecture_entities a ON a.project_id=e.project_id AND a.id=e.from_id JOIN architecture_entities b ON b.project_id=e.project_id AND b.id=e.target_id WHERE e.project_id=? AND e.archived=0 AND e.target_kind='entity' AND a.archived=0 AND b.archived=0 AND a.kind<>'UI pattern' AND b.kind<>'UI pattern' ORDER BY e.id")?;
    let edges=es.query_map([p],|r|Ok(MapEdge{id:r.get(0)?,from_id:r.get(1)?,target_id:r.get(2)?,relation:r.get(3)?,revision:r.get(4)?}))?.collect::<rusqlite::Result<Vec<_>>>()?;
    place(&mut nodes,&edges);
    let mut hash=std::collections::hash_map::DefaultHasher::new();
    p.hash(&mut hash);nodes.hash(&mut hash);edges.hash(&mut hash);
    let revision=format!("{:016x}",hash.finish());
    Ok(Snapshot{project:p.into(),seq,revision,nodes,edges})
}
pub(super) fn read(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let seq:i64=c.query_row("SELECT seq FROM projects WHERE id=?",[p],|r|r.get(0)).optional()?.ok_or_else(||anyhow!("Project not found"))?;
    let limit=a.get("limit").and_then(Value::as_u64).unwrap_or(256).clamp(1,512) as usize;
    let offset=usize::try_from(a.get("offset").and_then(Value::as_u64).unwrap_or(0))?;
    MAP_CACHE.with(|cell|->Result<Value>{
    let mut cached=cell.borrow_mut();
    if cached.as_ref().is_none_or(|s|s.project!=p||s.seq!=seq){*cached=Some(snapshot(c,p,seq)?);}
    let Snapshot{revision,nodes,edges,..}=cached.as_ref().unwrap();
    if let Some(expected)=a.get("revision").and_then(Value::as_str){ensure!(expected==revision.as_str(),"Architecture map changed; reload graph");}
    else{ensure!(offset==0,"Graph continuation requires revision");}
    let total=nodes.len().max(edges.len());ensure!(offset<=total,"Invalid graph offset");
    let end=offset.saturating_add(limit);
    let next=if end<total{Some(end)}else{None};
    Ok(json!({"projectId":p,"revision":revision,"nodeCount":nodes.len(),"edgeCount":edges.len(),
        "nodes":nodes[offset.min(nodes.len())..end.min(nodes.len())].iter().map(|n|json!({"id":n.id,"name":n.name,"kind":n.kind,"status":n.status,"revision":n.revision.to_string(),"x":n.x,"y":n.y,"width":n.width,"height":n.height})).collect::<Vec<_>>(),
        "edges":edges[offset.min(edges.len())..end.min(edges.len())].iter().map(|e|json!({"id":e.id,"fromId":e.from_id,"targetId":e.target_id,"relation":e.relation,"revision":e.revision.to_string()})).collect::<Vec<_>>(),"nextOffset":next}))
    })
}

#[cfg(test)]
mod tests{
    use super::*;
    fn project(c:&mut Connection,name:&str)->String{super::super::super::dispatch(c,"project.create",&json!({"name":name,"root":null})).unwrap()["id"].as_str().unwrap().into()}
    fn entity(c:&mut Connection,p:&str,name:&str,kind:&str)->String{
        let id=Uuid::new_v4().to_string();
        super::super::dispatch(c,"architecture.save",&json!({"projectId":p,"id":id,"name":name,"kind":kind,"status":"Implemented","description":"","model":{}})).unwrap();id
    }
    #[test]fn map_is_project_scoped_complete_paged_and_cycle_tolerant(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c,"Map");let q=project(&mut c,"Other");
        let a=entity(&mut c,&p,"Host","Component");let b=entity(&mut c,&p,"Core","Component");let d=entity(&mut c,&p,"Data","Data entity");
        entity(&mut c,&p,"UI","UI pattern");entity(&mut c,&q,"Private","Component");
        for (from,to,relation) in [(&a,&b,"contains"),(&b,&d,"uses"),(&d,&b,"depends-on")]{
            super::super::dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":Uuid::new_v4().to_string(),"fromId":from,"targetKind":"entity","targetId":to,"relation":relation,"rationale":""})).unwrap();
        }
        let first=read(&c,&p,&json!({"limit":1})).unwrap();assert_eq!(first["nodeCount"],3);assert_eq!(first["edgeCount"],3);
        let all=read(&c,&p,&json!({"limit":10})).unwrap();assert!(all["nextOffset"].is_null());
        let nodes=all["nodes"].as_array().unwrap();let host=nodes.iter().find(|n|n["id"]==a).unwrap();let core=nodes.iter().find(|n|n["id"]==b).unwrap();
        assert!(host["x"].as_i64().unwrap()<core["x"].as_i64().unwrap());
        let mut positions=std::collections::HashSet::new();for n in nodes{assert!(positions.insert((n["x"].as_i64(),n["y"].as_i64())));}
        let second=read(&c,&p,&json!({"limit":1,"offset":1,"revision":first["revision"]})).unwrap();assert_eq!(second["nextOffset"],2);
        entity(&mut c,&p,"New","Component");assert!(read(&c,&p,&json!({"limit":1,"offset":1,"revision":first["revision"]})).is_err());
        let other=read(&c,&q,&json!({})).unwrap();assert_eq!(other["nodeCount"],1);assert_eq!(other["nodes"][0]["name"],"Private");
    }
    #[test]fn native_layout_large_graph_measurement(){
        for n in [100usize,1_000,10_000]{
            let mut nodes:Vec<_>=(0..n).map(|i|MapNode{id:format!("n{i}"),name:format!("Component {i}"),kind:"Component".into(),status:"Implemented".into(),revision:1,x:0,y:0,width:224,height:86}).collect();
            let edges:Vec<_>=(1..n).flat_map(|i|[
                MapEdge{id:format!("c{i}"),from_id:format!("n{}",(i-1)/5),target_id:format!("n{i}"),relation:"contains".into(),revision:1},
                MapEdge{id:format!("d{i}"),from_id:format!("n{i}"),target_id:format!("n{}",(i+17)%n),relation:"depends-on".into(),revision:1}
            ]).collect();
            let start=std::time::Instant::now();place(&mut nodes,&edges);let elapsed=start.elapsed().as_secs_f64()*1000.0;
            let unique:std::collections::HashSet<_>=nodes.iter().map(|n|(n.x,n.y)).collect();assert_eq!(unique.len(),n);
            println!("GRAPH_LAYOUT nodes={} edges={} elapsed_ms={:.3}",n,edges.len(),elapsed);
        }
    }
}
