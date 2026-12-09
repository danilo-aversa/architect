//! Compact local graph projection and independently revisioned layout. Authored entities/edges stay the
//! sole topology authority. A bounded transport page is not a graph size limit.
use super::*;
use std::collections::{BTreeMap,HashMap,VecDeque};
use std::hash::{Hash,Hasher};
use std::cell::RefCell;

#[derive(Debug,Hash)]
struct MapNode {
    id:String,name:String,kind:String,status:String,revision:i64,
    x:i64,y:i64,width:i64,height:i64,manual:bool,collapsed:bool,
}
#[derive(Debug,Hash)]
struct MapEdge { id:String,from_id:String,target_id:String,relation:String,revision:i64 }
struct Snapshot { project:String,seq:i64,layout_revision:i64,revision:String,nodes:Vec<MapNode>,edges:Vec<MapEdge> }
// Only the latest project projection is cached in the Core thread. The existing
// project change sequence fences it; nothing is duplicated on disk.
thread_local!{static MAP_CACHE:RefCell<Option<Snapshot>>=const{RefCell::new(None)};}


pub(super) fn migrate(c:&mut Connection)->Result<()>{
    let tx=c.transaction()?;
    tx.execute_batch("CREATE TABLE architecture_map_layout(project_id TEXT PRIMARY KEY REFERENCES projects(id),revision INTEGER NOT NULL);
CREATE TABLE architecture_map_nodes(project_id TEXT NOT NULL REFERENCES projects(id),entity_id TEXT NOT NULL REFERENCES architecture_entities(id),x INTEGER,y INTEGER,collapsed INTEGER NOT NULL DEFAULT 0,CHECK ((x IS NULL)=(y IS NULL)),PRIMARY KEY(project_id,entity_id));
PRAGMA user_version=15;")?;
    tx.commit()?;Ok(())
}
fn layout_revision(c:&Connection,p:&str)->Result<i64>{
    Ok(c.query_row("SELECT revision FROM architecture_map_layout WHERE project_id=?",[p],|r|r.get(0)).optional()?.unwrap_or(0))
}
fn ensure_node(c:&Connection,p:&str,n:&str)->Result<()>{
    let exists:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=? AND id=? AND archived=0 AND kind<>'UI pattern')",params![p,n],|r|r.get(0))?;
    ensure!(exists,"Map node not active in this project");Ok(())
}
pub(super) fn insert_position(tx:&Transaction<'_>,p:&str,n:&str,a:&Value)->Result<()>{
    let expected=s(a,"layoutRevision")?.parse::<i64>().context("Invalid layout revision")?;
    ensure!(layout_revision(tx,p)?==expected,"Map layout changed; reload before creating");
    let x=a.get("x").and_then(Value::as_i64).ok_or_else(||anyhow!("Invalid x coordinate"))?;
    let y=a.get("y").and_then(Value::as_i64).ok_or_else(||anyhow!("Invalid y coordinate"))?;
    ensure!(x.abs_diff(0)<=1_000_000_000&&y.abs_diff(0)<=1_000_000_000,"Coordinate outside supported extent");
    ensure_node(tx,p,n)?;
    tx.execute("INSERT INTO architecture_map_nodes(project_id,entity_id,x,y) VALUES(?,?,?,?)",params![p,n,x,y])?;
    tx.execute("INSERT INTO architecture_map_layout(project_id,revision) VALUES(?,1) ON CONFLICT(project_id) DO UPDATE SET revision=revision+1",[p])?;
    Ok(())
}
/// One atomic layout gesture; never writes authored entity/edge revisions.
pub(super) fn write(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let expected=s(a,"layoutRevision")?.parse::<i64>().context("Invalid layout revision")?;
    let tx=c.transaction()?;get_project(&tx,p)?;
    ensure!(layout_revision(&tx,p)?==expected,"Map layout changed; reload before saving");
    let reset=a.get("resetPositions").and_then(Value::as_bool).unwrap_or(false);
    let expand=a.get("expandAll").and_then(Value::as_bool).unwrap_or(false);
    if reset{tx.execute("UPDATE architecture_map_nodes SET x=NULL,y=NULL WHERE project_id=?",[p])?;}
    if expand{tx.execute("UPDATE architecture_map_nodes SET collapsed=0 WHERE project_id=?",[p])?;}
    let empty=Vec::new();let changes=a.get("changes").map(|v|v.as_array().ok_or_else(||anyhow!("Invalid map changes"))).transpose()?.unwrap_or(&empty);
    let mut seen=std::collections::HashSet::new();
    for change in changes{
        let n=id(change,"id")?;ensure!(seen.insert(n),"Duplicate map node");ensure_node(&tx,p,n)?;
        let position=match (change.get("x"),change.get("y")){
            (None,None)=>None,
            (Some(Value::Null),Some(Value::Null))=>Some((None,None)),
            (Some(x),Some(y))=>{
                let x=x.as_i64().ok_or_else(||anyhow!("Invalid x coordinate"))?;
                let y=y.as_i64().ok_or_else(||anyhow!("Invalid y coordinate"))?;
                ensure!(x.abs_diff(0)<=1_000_000_000&&y.abs_diff(0)<=1_000_000_000,"Coordinate outside supported extent");
                Some((Some(x),Some(y)))
            },
            _=>bail!("Both coordinates required")
        };
        let collapsed=change.get("collapsed").map(|v|v.as_bool().ok_or_else(||anyhow!("Invalid group state"))).transpose()?;
        ensure!(position.is_some()||collapsed.is_some(),"No layout change");
        tx.execute("INSERT OR IGNORE INTO architecture_map_nodes(project_id,entity_id) VALUES(?,?)",params![p,n])?;
        if let Some((x,y))=position{tx.execute("UPDATE architecture_map_nodes SET x=?,y=? WHERE project_id=? AND entity_id=?",params![x,y,p,n])?;}
        if let Some(value)=collapsed{tx.execute("UPDATE architecture_map_nodes SET collapsed=? WHERE project_id=? AND entity_id=?",params![value,p,n])?;}
    }
    tx.execute("DELETE FROM architecture_map_nodes WHERE project_id=? AND x IS NULL AND collapsed=0",[p])?;
    if reset||expand||!changes.is_empty(){
        tx.execute("INSERT INTO architecture_map_layout(project_id,revision) VALUES(?,1) ON CONFLICT(project_id) DO UPDATE SET revision=revision+1",[p])?;
    }
    let revision=layout_revision(&tx,p)?;
    tx.commit()?;Ok(json!({"saved":true,"projectId":p,"layoutRevision":revision.to_string()}))
}
/// Local map editor may change a structural link type with the ordinary domain
/// validators, preserving edge identity, historical revision and cardinality.
pub(super) fn edit_relationship(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"id")?;let expected=rev(a)?;let relation=s(a,"relation")?;
    let rationale=field(a,"rationale",2048,false)?;
    let tx=c.transaction()?;let old=edge(&tx,p,i)?;
    ensure!(old["targetKind"]=="entity"&&old["archived"]==false,"Not an active structural relationship");
    let from=s(&old,"fromId")?;let to=s(&old,"targetId")?;
    ensure_node(&tx,p,from)?;ensure_node(&tx,p,to)?;
    validate_target(&tx,p,from,relation,"entity",Some(to),i)?;
    let multiplicity=cardinality(&tx,p,from,"entity",Some(to),relation,a.get("cardinality").or_else(||old.get("cardinality")))?;
    let duplicate:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_edges WHERE project_id=? AND from_id=? AND target_kind='entity' AND target_id=? AND relation=? AND archived=0 AND id<>?)",params![p,from,to,relation,i],|r|r.get(0))?;
    ensure!(!duplicate,"Relationship already exists");
    ensure!(tx.execute(&format!("UPDATE architecture_edges SET relation=?,rationale=?,cardinality_json=?,revision=revision+1,updated_at={NOW} WHERE id=? AND project_id=? AND revision=? AND archived=0"),params![relation,rationale,multiplicity,i,p,expected])?==1,"Relationship changed; reload before saving");
    let v=snapshot_record(&tx,p,i,"edge","architecture.edge.updated")?;tx.commit()?;Ok(v)
}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    write!(out,",\"mapLayout\":{{\"revision\":{},\"nodes\":[",layout_revision(c,p)?)?;
    let mut st=c.prepare("SELECT entity_id,x,y,collapsed FROM architecture_map_nodes WHERE project_id=? ORDER BY entity_id")?;
    let mut rows=st.query([p])?;let mut first=true;
    while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;serde_json::to_writer(&mut *out,&json!({"id":r.get::<_,String>(0)?,"x":r.get::<_,Option<i64>>(1)?,"y":r.get::<_,Option<i64>>(2)?,"collapsed":r.get::<_,bool>(3)?}))?;}
    write!(out,"]}}")?;Ok(())
}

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

// Manual coordinates take priority. Pack the remaining automatic rectangles
// around them without changing any saved position or authored revision.
fn avoid_manual_overlap(nodes:&mut [MapNode]){
    if !nodes.iter().any(|n|n.manual){return;}
    type Rect=(i64,i64,i64,i64);
    let mut grid:HashMap<(i64,i64),Vec<Rect>>=HashMap::new();
    fn cells(r:Rect)->impl Iterator<Item=(i64,i64)>{
        let (x,y,w,h)=r;let x0=x.div_euclid(256);let x1=(x+w+12).div_euclid(256);let y0=y.div_euclid(256);let y1=(y+h+12).div_euclid(256);
        (x0..=x1).flat_map(move|x|(y0..=y1).map(move|y|(x,y)))
    }
    fn insert(grid:&mut HashMap<(i64,i64),Vec<Rect>>,r:Rect){for cell in cells(r){grid.entry(cell).or_default().push(r);}}
    for n in nodes.iter().filter(|n|n.manual){insert(&mut grid,(n.x,n.y,n.width,n.height));}
    for n in nodes.iter_mut().filter(|n|!n.manual){
        loop{
            let rect=(n.x,n.y,n.width,n.height);
            let mut bottom=n.y;
            for cell in cells(rect){if let Some(items)=grid.get(&cell){for &(x,y,w,h) in items{
                if n.x<x+w+12&&n.x+n.width+12>x&&n.y<y+h+12&&n.y+n.height+12>y{bottom=bottom.max(y+h+12);}
            }}}
            if bottom==n.y{insert(&mut grid,rect);break;}
            n.y=32+(bottom-32).div_euclid(126)*126;
            if n.y<bottom{n.y+=126;}
        }
    }
}
fn snapshot(c:&Connection,p:&str,seq:i64,layout_revision:i64)->Result<Snapshot>{
    let mut ns=c.prepare("SELECT id,name,kind,status,revision FROM architecture_entities WHERE project_id=? AND archived=0 AND kind<>'UI pattern' ORDER BY kind,name COLLATE NOCASE,id")?;
    let mut nodes=ns.query_map([p],|r|Ok(MapNode{id:r.get(0)?,name:r.get(1)?,kind:r.get(2)?,status:r.get(3)?,revision:r.get(4)?,x:0,y:0,width:224,height:86,manual:false,collapsed:false}))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut es=c.prepare("SELECT e.id,e.from_id,e.target_id,e.relation,e.revision FROM architecture_edges e JOIN architecture_entities a ON a.project_id=e.project_id AND a.id=e.from_id JOIN architecture_entities b ON b.project_id=e.project_id AND b.id=e.target_id WHERE e.project_id=? AND e.archived=0 AND e.target_kind='entity' AND a.archived=0 AND b.archived=0 AND a.kind<>'UI pattern' AND b.kind<>'UI pattern' ORDER BY e.id")?;
    let edges=es.query_map([p],|r|Ok(MapEdge{id:r.get(0)?,from_id:r.get(1)?,target_id:r.get(2)?,relation:r.get(3)?,revision:r.get(4)?}))?.collect::<rusqlite::Result<Vec<_>>>()?;
    place(&mut nodes,&edges);
    let mut st=c.prepare("SELECT entity_id,x,y,collapsed FROM architecture_map_nodes WHERE project_id=?")?;
    let positions=st.query_map([p],|r|Ok((r.get::<_,String>(0)?,(r.get::<_,Option<i64>>(1)?,r.get::<_,Option<i64>>(2)?,r.get::<_,bool>(3)?))))?.collect::<rusqlite::Result<HashMap<_,_>>>()?;
    for n in &mut nodes{if let Some((x,y,collapsed))=positions.get(&n.id){if let (Some(x),Some(y))=(x,y){n.x=*x;n.y=*y;n.manual=true;}n.collapsed=*collapsed;}}
    avoid_manual_overlap(&mut nodes);
    let mut hash=std::collections::hash_map::DefaultHasher::new();
    p.hash(&mut hash);nodes.hash(&mut hash);edges.hash(&mut hash);
    let revision=format!("{:016x}",hash.finish());
    Ok(Snapshot{project:p.into(),seq,layout_revision,revision,nodes,edges})
}
pub(super) fn read(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let seq:i64=c.query_row("SELECT seq FROM projects WHERE id=?",[p],|r|r.get(0)).optional()?.ok_or_else(||anyhow!("Project not found"))?;
    let limit=a.get("limit").and_then(Value::as_u64).unwrap_or(256).clamp(1,512) as usize;
    let offset=usize::try_from(a.get("offset").and_then(Value::as_u64).unwrap_or(0))?;
    let layout_revision=layout_revision(c,p)?;
    MAP_CACHE.with(|cell|->Result<Value>{
    let mut cached=cell.borrow_mut();
    if cached.as_ref().is_none_or(|s|s.project!=p||s.seq!=seq||s.layout_revision!=layout_revision){*cached=Some(snapshot(c,p,seq,layout_revision)?);}
    let Snapshot{revision,nodes,edges,..}=cached.as_ref().unwrap();
    if let Some(expected)=a.get("revision").and_then(Value::as_str){ensure!(expected==revision.as_str(),"Architecture map changed; reload graph");}
    else{ensure!(offset==0,"Graph continuation requires revision");}
    let total=nodes.len().max(edges.len());ensure!(offset<=total,"Invalid graph offset");
    let end=offset.saturating_add(limit);
    let next=if end<total{Some(end)}else{None};
    Ok(json!({"projectId":p,"revision":revision,"layoutRevision":layout_revision.to_string(),"nodeCount":nodes.len(),"edgeCount":edges.len(),
        "nodes":nodes[offset.min(nodes.len())..end.min(nodes.len())].iter().map(|n|json!({"id":n.id,"name":n.name,"kind":n.kind,"status":n.status,"revision":n.revision.to_string(),"x":n.x,"y":n.y,"width":n.width,"height":n.height,"manual":n.manual,"collapsed":n.collapsed})).collect::<Vec<_>>(),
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
    #[test]fn manual_positions_groups_and_revisioned_relationship_edits(){
        let dir=std::env::temp_dir().join(format!("architect-map-layout-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();
        let db=dir.join("map.sqlite");
        let mut c=open(&db).unwrap();let p=project(&mut c,"Map");let q=project(&mut c,"Other");
        let a=entity(&mut c,&p,"Parent","Component");let b=entity(&mut c,&p,"Child","Component");let private=entity(&mut c,&q,"Private","Component");
        let e=Uuid::new_v4().to_string();
        super::super::dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":e,"fromId":a,"targetId":b,"targetKind":"entity","relation":"contains","rationale":""})).unwrap();
        let before=read(&c,&p,&json!({})).unwrap();
        let saved=write(&mut c,&p,&json!({"layoutRevision":"0","changes":[{"id":a,"x":-128,"y":256,"collapsed":true},{"id":b,"x":512,"y":384}]})).unwrap();assert_eq!(saved["layoutRevision"],"1");
        assert!(write(&mut c,&p,&json!({"layoutRevision":"0","resetPositions":true})).is_err());
        assert!(write(&mut c,&p,&json!({"layoutRevision":"1","changes":[{"id":a,"x":0,"y":0},{"id":private,"collapsed":true}]})).is_err());
        assert!(read(&c,&p,&json!({"revision":before["revision"]})).is_err());
        drop(c);MAP_CACHE.with(|c|*c.borrow_mut()=None);let mut c=open(&db).unwrap();
        let v=read(&c,&p,&json!({})).unwrap();
        let n=v["nodes"].as_array().unwrap().iter().find(|n|n["id"]==a).unwrap();
        assert_eq!(n["x"],-128);assert_eq!(n["y"],256);assert_eq!(n["collapsed"],true);assert_eq!(n["manual"],true);
        assert_eq!(n["revision"],"1");assert_eq!(read(&c,&q,&json!({})).unwrap()["layoutRevision"],"0");
        let v=edit_relationship(&mut c,&p,&json!({"id":e,"revision":"1","relation":"depends-on","rationale":"New meaning"})).unwrap();assert_eq!(v["revision"],"2");assert_eq!(v["relation"],"depends-on");
        assert!(edit_relationship(&mut c,&p,&json!({"id":e,"revision":"1","relation":"uses","rationale":""})).is_err());
        let v=write(&mut c,&p,&json!({"layoutRevision":"1","resetPositions":true,"expandAll":true})).unwrap();assert_eq!(v["layoutRevision"],"2");
        assert!(read(&c,&p,&json!({})).unwrap()["nodes"].as_array().unwrap().iter().all(|n|n["manual"]==false&&n["collapsed"]==false));
        drop(c);fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn create_at_position_is_atomic(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"Map");
        let id=Uuid::new_v4().to_string();let mut a=json!({"projectId":p,"id":id,"name":"New map component","kind":"Component","status":"Planned","description":"","model":{},"x":64,"y":128,"layoutRevision":"9"});
        assert!(super::super::dispatch(&mut c,"architecture.map.node.create",&a).is_err());assert_eq!(read(&c,&p,&json!({})).unwrap()["nodeCount"],0);
        a["layoutRevision"]=json!("0");let created=super::super::dispatch(&mut c,"architecture.map.node.create",&a).unwrap();assert_eq!(created["revision"],"1");
        let v=read(&c,&p,&json!({})).unwrap();assert_eq!(v["layoutRevision"],"1");assert_eq!(v["nodes"][0]["x"],64);assert_eq!(v["nodes"][0]["manual"],true);
    }
    #[test]fn automatic_nodes_avoid_manual_obstacles(){
        let mut nodes:Vec<_>=(0..4).map(|i|MapNode{id:format!("n{i}"),name:format!("Component {i}"),kind:"Component".into(),status:"Implemented".into(),revision:1,x:32,y:32+i*126,width:224,height:86,manual:false,collapsed:false}).collect();
        nodes[3].manual=true;nodes[3].y=158;avoid_manual_overlap(&mut nodes);
        assert_eq!(nodes[3].y,158);
        for (i,a) in nodes.iter().enumerate(){for b in &nodes[i+1..]{assert!(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y,"overlap {:?} {:?}",a,b);}}
    }
    #[test]fn native_layout_large_graph_measurement(){
        for n in [100usize,1_000,10_000]{
            let mut nodes:Vec<_>=(0..n).map(|i|MapNode{id:format!("n{i}"),name:format!("Component {i}"),kind:"Component".into(),status:"Implemented".into(),revision:1,x:0,y:0,width:224,height:86,manual:false,collapsed:false}).collect();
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
