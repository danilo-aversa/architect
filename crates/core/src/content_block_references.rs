//! Scoped projections of existing project records for Knowledge and Documents.
use super::*;

pub(super) fn validate(value:&Value)->Result<()> {
    let source=&value["target"];
    let kind=field(source,"kind",24,true)?;
    let mode=field(value,"mode",12,true)?;
    ensure!(["component","graph","prototype","work","register","chronology","event"].contains(&kind),"Unsupported project reference target");
    ensure!(["live","pinned","snapshot"].contains(&mode),"Unknown project reference mode");
    if kind!="chronology" { id(source,"id")?; }
    if mode=="pinned" {
        ensure!(["component","prototype","event"].contains(&kind),"This source supports live references and snapshots");
        rev(source)?;
    }
    if kind=="register" {
        let columns=source["columnIds"].as_array().context("Select register columns")?;
        ensure!((1..=8).contains(&columns.len()),"Select 1–8 register columns");
        let mut ids=HashSet::new();
        for column in columns{
            let column=Uuid::parse_str(column.as_str().context("Invalid column ID")?)?;
            ensure!(ids.insert(column),"Duplicate register column");
        }
        let view=s(value,"view")?;
        ensure!(["table","bar","line","pie","area","donut","scatter"].contains(&view),
            "Unsupported register view. Choose table, bar, line, pie, area, donut or scatter");
        ensure!(view=="table"||columns.len()>=2,"A chart requires a category column and at least one numeric series");
        ensure!(view!="pie"&&view!="donut"||columns.len()==2,"Pie and donut require just one numeric series");
    }
    Ok(())
}

fn granted(source:&Value, grants:Option<&Value>)->bool {
    let Some(grants)=grants else { return true; };
    match source["kind"].as_str(){
        Some("component"|"graph"|"prototype")=>grants["architecture"]==true,
        Some("work")=>grants["collaboration"]==true,
        Some("register")=>grants["registerId"].is_string()&&grants["registerId"]==source["id"],
        Some("chronology"|"event")=>true,
        _=>false,
    }
}

fn descriptor(value:&Value)->Value{
    json!({"id":value["id"],"title":value.get("name").unwrap_or(&value["title"]),"revision":value["revision"],
        "kind":value["kind"],"status":value["status"],"updatedAt":value["updatedAt"]})
}

fn entity(c:&Connection,p:&str,id:&str,revision:Option<&str>)->Result<Value>{
    let current=architecture::entity(c,p,id)?;
    ensure!(current["archived"]==false,"Project reference unavailable");
    let v=match revision{
        Some(revision) if current["revision"]!=revision=>architecture::historical_entity(c,p,id,revision)?,
        _=>current,
    };
    ensure!(v["archived"]==false,"Project reference unavailable");
    Ok(v)
}

fn event(c:&Connection,p:&str,i:&str,revision:Option<&str>,shared:bool)->Result<Value>{
    let current=get_note(c,p,i)?;
    ensure!(current["kind"]=="Event"&&current["archived"]==false&&(!shared||current["visibility"]=="AI"),"Project reference unavailable");
    let options=json!({"revision":revision});
    let value=super::revision(c,&options,current,"SELECT snapshot FROM note_history
        WHERE project_id=? AND note_id=? AND revision=?",&[&p,&i])?;
    ensure!(value["kind"]=="Event"&&value["archived"]==false&&(!shared||value["visibility"]=="AI"),"Project reference unavailable");
    Ok(json!({"id":value["id"],"title":value["title"],"revision":value["revision"],"occurredOn":value["occurredOn"]}))
}

fn graph(c:&Connection,p:&str,key:&str,center:&Value)->Result<Value>{
    let mut statement=c.prepare("SELECT e.id,e.from_id,e.target_id,e.relation,e.revision
        FROM architecture_edges e
        JOIN architecture_entities a ON a.project_id=e.project_id AND a.id=e.from_id AND a.archived=0
        JOIN architecture_entities b ON b.project_id=e.project_id AND b.id=e.target_id AND b.archived=0
        WHERE e.project_id=?1 AND e.target_kind='entity' AND e.archived=0 AND (e.from_id=?2 OR e.target_id=?2)
        ORDER BY e.relation,e.id LIMIT 25")?;
    let edges=statement.query_map(params![p,key],|r|Ok(json!({
        "id":r.get::<_,String>(0)?,"fromId":r.get::<_,String>(1)?,"targetId":r.get::<_,String>(2)?,
        "relation":r.get::<_,String>(3)?,"revision":r.get::<_,i64>(4)?.to_string()
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut nodes=vec![descriptor(center)];
    let mut seen=HashSet::from([key]);
    for edge in edges.iter().take(24){
        for direction in ["fromId","targetId"]{
            let id=s(edge,direction)?;
            if seen.insert(id){ nodes.push(descriptor(&entity(c,p,id,None)?)); }
        }
    }
    Ok(json!({"kind":"graph","nodes":nodes,"edges":edges.iter().take(24).collect::<Vec<_>>(),
        "partial":edges.len()>24,"revision":center["revision"]}))
}

fn register(c:&Connection,p:&str,key:&str,value:&Value,a:&Value,shared:bool)->Result<Value>{
    let columns=value["target"]["columnIds"].as_array().context("Select register columns")?;
    let meta=registers::detail(c,p,key)?;
    let definitions=meta["columns"].as_array().context("Register columns unavailable")?;
    let selection=columns.iter().map(|id|definitions.iter().find(|column|&column["id"]==id).context("Register column unavailable"))
        .collect::<Result<Vec<_>>>()?;
    let select_types=selection.iter().map(|column|{
        Ok(match s(column,"kind")?{
            "Text"|"Long text"|"Select"|"Link" => "text",
            "Number" => "number",
            "Checkbox"|"Boolean" => "boolean",
            "Date" => "date",
            _=>bail!("Column type cannot be projected as a content block"),
        })
    }).collect::<Result<Vec<_>>>()?;
    let view=s(value,"view")?;
    if view!="table"{
        ensure!(select_types[1..].iter().all(|kind|*kind=="number"),"Chart series must use numeric register columns");
    }
    let limit=a["rowLimit"].as_u64().unwrap_or(if shared {12}else{60}).clamp(1,if shared {40}else{100});
    let projection=registers::query_rows(c,&meta,&json!({
        "includeReferences":false,"columnIds":columns,"limit":limit,"offset":a["rowOffset"],"rowId":a["rowId"]
    }))?;
    let rows=projection["items"].as_array().context("Register rows unavailable")?;
    let cells=|row:&Value,index:usize| {
        let id=columns[index].as_str().unwrap_or_default();
        let data=&row["cells"][id]["value"];
        match data {
            Value::String(value)=>json!(context::clip(value,if shared{80}else{512})),
            data=>data.clone()
        }
    };
    let data=if view=="table" {
        json!({"kind":"table","data":{
            "columns":selection.iter().zip(select_types).map(|(col,kind)|json!({"id":col["id"],"title":col["name"],"type":kind})).collect::<Vec<_>>(),
            "rows":rows.iter().map(|row|json!({"id":row["id"],"cells":(0..columns.len()).map(|index|cells(row,index)).collect::<Vec<_>>() })).collect::<Vec<_>>()
        }})
    }else{
        let categories=rows.iter().map(|row| match cells(row,0){
            Value::String(value)=>value,
            Value::Null=>"—".to_owned(),
            value=>value.to_string()
        }).collect::<Vec<_>>();
        let mut series=Vec::new();
        for (index,column) in selection.iter().enumerate().skip(1){
            let values=rows.iter().map(|row|cells(row,index)).collect::<Vec<_>>();
            if view=="pie"||view=="donut"{
                ensure!(values.iter().all(|v|v.is_null() || v.as_f64().is_some_and(|v|v.is_finite()&&v>=0.0)),"Circular chart has negative values");
            }
            series.push(json!({"id":column["id"],"label":column["name"],"values":values}));
        }
        json!({"kind":"chart","data":{"categories":categories,"series":series},"configuration":{"type":view,"unit":""}})
    };
    let mut resolved=data;
    resolved["revision"]=meta["revision"].clone();
    resolved["sourceTitle"]=meta["name"].clone();
    resolved["totalRows"]=projection["totalRows"].clone();
    resolved["nextRowOffset"]=projection["nextOffset"].clone();
    Ok(resolved)
}

pub(super) fn resolve(c:&Connection,p:&str,value:&Value,grants:Option<&Value>,a:&Value)->Result<Value>{
    let target=&value["target"];
    ensure!(granted(target,grants),"Project reference unavailable");
    let shared=grants.is_some();
    let revision=(value["mode"]=="pinned").then(||target["revision"].as_str()).flatten();
    let kind=s(target,"kind")?;
    if kind=="chronology" {
        let mut statement=c.prepare("SELECT id,title,occurred_on,revision FROM notes
            WHERE project_id=? AND kind='Event' AND archived=0 AND (?=0 OR visibility='AI')
            ORDER BY occurred_on DESC,id LIMIT 21")?;
        let events=statement.query_map(params![p,shared],|row|Ok(json!({"id":row.get::<_,String>(0)?,
            "title":row.get::<_,String>(1)?,"occurredOn":row.get::<_,String>(2)?,
            "revision":row.get::<_,i64>(3)?.to_string()})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(json!({"kind":"chronology","events":events.iter().take(20).collect::<Vec<_>>(),"partial":events.len()>20}));
    }
    let key=id(target,"id")?;
    match kind {
        "component"|"prototype"|"graph"=>{
            let entity=entity(c,p,key,revision)?;
            if kind=="graph" { return graph(c,p,key,&entity); }
            let mut resolved=descriptor(&entity);
            if kind=="prototype" {
                ensure!(entity.pointer("/model/ui/subtype")==Some(&json!("Prototype")),"Prototype unavailable");
                let native=entity.pointer("/model/ui").context("Prototype model unavailable")?;
                resolved["executable"]=json!(native["source"].is_object());
                if !shared {
                    if native["source"].is_object(){
                        resolved["runtime"]=json!({"id":key,"revision":entity["revision"]});
                    }else{
                        resolved["native"]=json!({"frames":native["frames"],"nodes":native["nodes"],"initialScreen":native["initialScreen"]});
                    }
                }
            }
            resolved["kind"]=json!(kind);
            Ok(resolved)
        }
        "work"=>{
            let work=collaboration::work(c,p,key)?;
            ensure!(work["status"]!="Archived","Work item unavailable");
            Ok(json!({"kind":"work","id":key,"title":work["title"],"status":work["status"],"revision":work["revision"],"workId":work["workId"]}))
        }
        "event"=>{let mut result=event(c,p,key,revision,shared)?;result["kind"]=json!("event");Ok(result)}
        "register"=>register(c,p,key,value,a,shared),
        _=>bail!("Unknown project reference"),
    }
}

pub(super) fn capture(c:&Connection,p:&str,value:&mut Value,scope:&Value)->Result<()>{
    validate(value)?;
    let view=value.as_object_mut().context("Reference payload required")?;
    view.remove("snapshot");
    view.remove("observedAt");
    if value["mode"]=="snapshot" {
        ensure!(["register","graph","component"].iter().any(|kind|value["target"]["kind"]==*kind),
            "This source uses live or pinned references");
        let snapshot=resolve(c,p,value,(!scope.is_null()).then_some(scope),&json!({}))?;
        let at:String=c.query_row(&format!("SELECT {NOW}"),[],|row|row.get(0))?;
        value["snapshot"]=snapshot;
        value["observedAt"]=json!(at);
    }
    Ok(())
}

pub(super) fn read(c:&Connection,p:&str,value:&Value,a:&Value,shared:bool)->Value{
    let grants=shared.then_some(&a["blockAccess"]);
    let target=&value["target"];
    if !granted(target,grants){return json!({"status":"unavailable"});}
    let projection=if value["mode"]=="snapshot" {
        let exists=match (target["kind"].as_str(),target["id"].as_str()){
            (Some("register"),Some(id))=>registers::detail(c,p,id).is_ok(),
            (Some("component"|"graph"),Some(id))=>entity(c,p,id,None).is_ok(),
            _=>false,
        };
        if !exists {return json!({"status":"unavailable"});}
        if shared && target["kind"]=="graph" {
            // An archived graph member may no longer be shared even though the root still exists.
            let nodes=value["snapshot"]["nodes"].as_array().into_iter().flatten();
            if nodes.filter_map(|node|node["id"].as_str()).any(|key|entity(c,p,key,None).is_err()){
                return json!({"status":"unavailable"});
            }
        }
        value["snapshot"].clone()
    }else{
        match resolve(c,p,value,grants,a){Ok(value)=>value,Err(_)=>return json!({"status":"unavailable"})}
    };
    json!({"status":"available","mode":value["mode"],"observedAt":value["observedAt"],"source":target,"projection":projection})
}
