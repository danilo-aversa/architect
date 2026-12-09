//! User registers. Cell-level revisions; no formula execution.
use super::*;
use std::collections::{HashMap,HashSet};

const MAX_COLS: i64=32;
const MAX_CELL_BYTES:usize=4096;
const MAX_ROWS:i64=20;
const MAX_QUERY_BYTES:usize=2*1024*1024;
const TABLE:&str="id,project_id,name,revision,updated_at";
const COLUMN:&str="id,name,kind,position,options";

pub(super) fn migrate(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE registers(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 name TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
CREATE INDEX registers_project ON registers(project_id,name,id);
CREATE TABLE register_columns(id TEXT PRIMARY KEY,register_id TEXT NOT NULL REFERENCES registers(id),
 name TEXT NOT NULL,kind TEXT NOT NULL,position INTEGER NOT NULL,options TEXT NOT NULL DEFAULT '[]',
 UNIQUE(register_id,position),UNIQUE(register_id,id));
CREATE TABLE register_rows(id TEXT PRIMARY KEY,register_id TEXT NOT NULL REFERENCES registers(id),
 position INTEGER NOT NULL,UNIQUE(register_id,position),UNIQUE(register_id,id));
CREATE TABLE register_cells(register_id TEXT NOT NULL,row_id TEXT NOT NULL,column_id TEXT NOT NULL,
 value TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,
 PRIMARY KEY(register_id,row_id,column_id),
 FOREIGN KEY(register_id,row_id) REFERENCES register_rows(register_id,id),
 FOREIGN KEY(register_id,column_id) REFERENCES register_columns(register_id,id));
CREATE INDEX register_cells_column ON register_cells(register_id,column_id,row_id);
PRAGMA user_version=4;
"#)?;
    tx.commit()?;Ok(())
}
fn table_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"name":r.get::<_,String>(2)?,"revision":r.get::<_,i64>(3)?.to_string(),"updatedAt":r.get::<_,String>(4)?}))
}
fn parse_json(col:usize,s:&str)->rusqlite::Result<Value>{serde_json::from_str(s).map_err(|e|rusqlite::Error::FromSqlConversionFailure(col,rusqlite::types::Type::Text,Box::new(e)))}
fn column_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"position":r.get::<_,i64>(3)?,"options":parse_json(4,&r.get::<_,String>(4)?)?}))
}
fn table(c:&Connection,p:&str,t:&str)->Result<Value>{
    c.query_row(&format!("SELECT {TABLE} FROM registers WHERE project_id=? AND id=?"),params![p,t],table_row).optional()?.ok_or_else(||anyhow!("Register not found in this project"))
}
fn columns(c:&Connection,t:&str)->Result<Vec<Value>>{
    let mut st=c.prepare(&format!("SELECT {COLUMN} FROM register_columns WHERE register_id=? ORDER BY position"))?;
    let v=st.query_map([t],column_row)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(v)
}
fn detail(c:&Connection,p:&str,t:&str)->Result<Value>{
    let mut v=table(c,p,t)?;v["columns"]=json!(columns(c,t)?);Ok(v)
}
fn column(c:&Connection,t:&str,k:&str)->Result<Value>{
    c.query_row(&format!("SELECT {COLUMN} FROM register_columns WHERE register_id=? AND id=?"),params![t,k],column_row).optional()?.ok_or_else(||anyhow!("Column not found in this register"))
}
fn ensure_row(c:&Connection,t:&str,r:&str)->Result<()>{
    ensure!(c.query_row("SELECT EXISTS(SELECT 1 FROM register_rows WHERE register_id=? AND id=?)",params![t,r],|r|r.get::<_,bool>(0))?,"Row not found in this register");Ok(())
}
fn valid_date(v:&str)->bool{
    let bytes=v.as_bytes();if bytes.len()!=10||bytes[4]!=b'-'||bytes[7]!=b'-'||!bytes.iter().enumerate().all(|(i,b)|i==4||i==7||b.is_ascii_digit()){return false;}
    let y=v[..4].parse::<u32>().unwrap_or(0);let m=v[5..7].parse::<u32>().unwrap_or(0);let d=v[8..].parse::<u32>().unwrap_or(0);
    let leap=y%4==0&&(y%100!=0||y%400==0);let max=match m{1|3|5|7|8|10|12=>31,4|6|9|11=>30,2 if leap=>29,2=>28,_=>0};y>0&&d>0&&d<=max
}
fn validate_cell(col:&Value,v:&Value)->Result<()>{
    if v.is_null(){return Ok(());}
    match s(col,"kind")?{
        "Text"|"Long text"|"Link"=>{
            let value=v.as_str().ok_or_else(||anyhow!("Expected text"))?;ensure!(value.len()<=MAX_CELL_BYTES&&!value.contains('\0'),"Text too long or invalid");
            if col["kind"]=="Link"&&!value.is_empty(){ensure!(value.starts_with("https://")||value.starts_with("http://"),"Expected HTTP(S) URL");ensure!(!value.chars().any(char::is_whitespace),"Invalid URL");}
        },
        "Number"=>{let n=v.as_f64().ok_or_else(||anyhow!("Expected number"))?;ensure!(n.is_finite()&&n.abs()<=9_007_199_254_740_991.0,"Number outside supported range");},
        "Boolean"=>{ensure!(v.is_boolean(),"Expected boolean");},
        "Date"=>{ensure!(v.as_str().is_some_and(valid_date),"Expected a valid YYYY-MM-DD date");},
        "Select"=>{ensure!(v.is_string()&&col["options"].as_array().is_some_and(|o|o.contains(v)),"Value not in select options");},
        _=>bail!("Unknown column type")
    }
    Ok(())
}
fn add_column(tx:&Transaction<'_>,t:&str,a:&Value)->Result<()>{
    let k=id(a,"columnId")?;let name=field(a,"name",128,true)?.trim();let kind=s(a,"kind")?;
    ensure!(["Text","Long text","Number","Date","Boolean","Select","Link"].contains(&kind),"Invalid column type");
    let opts=a.get("options").cloned().unwrap_or(json!([]));let list=opts.as_array().ok_or_else(||anyhow!("Options must be an array"))?;
    if kind=="Select"{let mut seen=HashSet::new();ensure!(!list.is_empty()&&list.len()<=32,"Select needs 1–32 options");for v in list{let s=v.as_str().ok_or_else(||anyhow!("Invalid option"))?;ensure!(!s.trim().is_empty()&&s.len()<=128&&!s.contains('\0')&&seen.insert(s),"Invalid or duplicate option");}}
    else{ensure!(list.is_empty(),"Options are valid only for Select");}
    let pos:i64=tx.query_row("SELECT COALESCE(max(position),0)+1 FROM register_columns WHERE register_id=?",[t],|r|r.get(0))?;
    ensure!(pos<=MAX_COLS,"Register column limit reached");
    let duplicate:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM register_columns WHERE register_id=? AND name=? COLLATE NOCASE)",params![t,name],|r|r.get(0))?;
    ensure!(!duplicate,"A column with this name exists");
    tx.execute("INSERT INTO register_columns(id,register_id,name,kind,position,options) VALUES(?,?,?,?,?,?)",params![k,t,name,kind,pos,opts.to_string()])?;Ok(())
}
fn touch(tx:&Transaction<'_>,p:&str,t:&str,action:&str,r:&str,schema:bool)->Result<()>{
    tx.execute(&format!("UPDATE registers SET updated_at={NOW},revision=revision+? WHERE id=? AND project_id=?"),params![if schema{1}else{0},t,p])?;
    log(tx,p,t,action,r)
}
fn set_cell(tx:&Transaction<'_>,t:&str,a:&Value)->Result<Value>{
    let r=id(a,"rowId")?;let k=id(a,"columnId")?;ensure_row(tx,t,r)?;let col=column(tx,t,k)?;
    let v=a.get("value").ok_or_else(||anyhow!("Cell value required"))?;validate_cell(&col,v)?;
    let expected=s(a,"revision")?.parse::<i64>().context("Invalid cell revision")?;ensure!(expected>=0&&expected<i64::MAX,"Invalid cell revision");
    let old:Option<(String,i64)>=tx.query_row("SELECT value,revision FROM register_cells WHERE register_id=? AND row_id=? AND column_id=?",params![t,r,k],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    let current=old.as_ref().map(|(_,r)|*r).unwrap_or(0);
    ensure!(current==expected,"Cell changed; reload current value and revision before saving");
    if old.as_ref().is_some_and(|(s,_)|serde_json::from_str::<Value>(s).ok().as_ref()==Some(v))||old.is_none()&&v.is_null(){return Ok(json!({"rowId":r,"columnId":k,"value":v,"revision":current.to_string()}));}
    let next=current+1;
    tx.execute(&format!("INSERT INTO register_cells(register_id,row_id,column_id,value,revision,updated_at) VALUES(?,?,?,?,?,{NOW})
        ON CONFLICT(register_id,row_id,column_id) DO UPDATE SET value=excluded.value,revision=excluded.revision,updated_at=excluded.updated_at"),params![t,r,k,v.to_string(),next])?;
    Ok(json!({"rowId":r,"columnId":k,"value":v,"revision":next.to_string()}))
}
fn query(c:&Connection,p:&str,t:&str,a:&Value)->Result<Value>{
    let meta=detail(c,p,t)?;
    let cols=meta["columns"].as_array().unwrap();let valid:HashSet<&str>=cols.iter().filter_map(|v|v["id"].as_str()).collect();
    let selected:HashSet<&str>=if let Some(v)=a.get("columnIds"){
        let arr=v.as_array().ok_or_else(||anyhow!("Invalid column selection"))?;ensure!(!arr.is_empty()&&arr.len()<=MAX_COLS as usize,"Invalid column selection");
        let ids=arr.iter().map(|v|v.as_str().ok_or_else(||anyhow!("Invalid column ID"))).collect::<Result<HashSet<_>>>()?;ensure!(ids.is_subset(&valid),"Unknown column");ids
    }else{valid.clone()};
    let sort=a.get("sortColumnId").and_then(Value::as_str).unwrap_or("");ensure!(sort.is_empty()||valid.contains(sort),"Unknown sort column");
    let direction=a.get("direction").and_then(Value::as_str).unwrap_or("asc");ensure!(["asc","desc"].contains(&direction),"Invalid sort direction");
    let q=a.get("query").and_then(Value::as_str).unwrap_or("");ensure!(q.len()<=512,"Search too long");
    let (limit,offset)=page(a);let limit=limit.min(MAX_ROWS);
    let order=if direction=="desc"{"DESC"}else{"ASC"};
    // JSON preserves type and null. Sort nulls last; position is the stable tie-break.
    let sql=format!("SELECT r.id,r.position FROM register_rows r
        LEFT JOIN register_cells sc ON sc.register_id=r.register_id AND sc.row_id=r.id AND sc.column_id=?1
        WHERE r.register_id=?2 AND (?3='' OR EXISTS(SELECT 1 FROM register_cells f WHERE f.register_id=r.register_id AND f.row_id=r.id AND json_type(f.value)!='null' AND instr(lower(CAST(json_extract(f.value,'$') AS TEXT)),lower(?3))>0))
        ORDER BY CASE WHEN ?1='' THEN 0 WHEN sc.value IS NULL OR json_type(sc.value)='null' THEN 1 ELSE 0 END,
        json_extract(sc.value,'$') {order},r.position,r.id LIMIT ?4 OFFSET ?5");
    let mut st=c.prepare(&sql)?;
    let ids=st.query_map(params![sort,t,q,limit+1,offset],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut items=Vec::new();let mut response_bytes=serde_json::to_vec(&meta)?.len()+512;let mut cellq=c.prepare("SELECT column_id,value,revision FROM register_cells WHERE register_id=? AND row_id=?")?;
    for (r,pos) in ids.iter().take(limit as usize){
        let cells=cellq.query_map(params![t,r],|r|Ok((r.get::<_,String>(0)?,parse_json(1,&r.get::<_,String>(1)?)?,r.get::<_,i64>(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let mut map=HashMap::new();for (k,v,rev) in cells{if selected.contains(k.as_str()){map.insert(k,json!({"value":v,"revision":rev.to_string()}));}}
        let item=json!({"id":r,"position":pos,"cells":map});let cost=serde_json::to_vec(&item)?.len()+1;
        if response_bytes+cost>MAX_QUERY_BYTES{ensure!(!items.is_empty(),"A row exceeds the query budget; select fewer columns");break;}
        response_bytes+=cost;items.push(item);
    }
    let count:i64=c.query_row("SELECT count(*) FROM register_rows WHERE register_id=?",[t],|r|r.get(0))?;
    let next=if ids.len()>items.len(){Some(offset+items.len() as i64)}else{None};
    Ok(json!({"register":meta,"items":items,"totalRows":count,"nextOffset":next}))
}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    if m=="register.list"{get_project(c,p)?;let(l,o)=page(a);let mut st=c.prepare(&format!("SELECT {TABLE} FROM registers WHERE project_id=? ORDER BY name,id LIMIT ? OFFSET ?"))?;
        let v=st.query_map(params![p,l+1,o],table_row)?.collect::<rusqlite::Result<Vec<_>>>()?;return Ok(paged(v,l,o));}
    let t=id(a,"registerId")?;
    match m{
        "register.get"=>detail(c,p,t),
        "register.query"=>query(c,p,t,a),
        "register.cell.get"=>{table(c,p,t)?;let r=id(a,"rowId")?;let k=id(a,"columnId")?;ensure_row(c,t,r)?;column(c,t,k)?;
            let v=c.query_row("SELECT value,revision FROM register_cells WHERE register_id=? AND row_id=? AND column_id=?",params![t,r,k],|r|Ok(json!({"value":parse_json(0,&r.get::<_,String>(0)?)?,"revision":r.get::<_,i64>(1)?.to_string()}))).optional()?.unwrap_or(json!({"value":null,"revision":"0"}));Ok(v)},
        "register.create"=>{let name=field(a,"name",256,true)?.trim();let tx=c.transaction()?;get_project(&tx,p)?;
            tx.execute(&format!("INSERT INTO registers(id,project_id,name,updated_at) VALUES(?,?,?,{NOW})"),params![t,p,name])?;
            log(&tx,p,t,"register.created","1")?;let v=detail(&tx,p,t)?;tx.commit()?;Ok(v)},
        "register.rename"|"register.column.add"=>{let tx=c.transaction()?;let meta=table(&tx,p,t)?;let expected=rev(a)?;
            ensure!(s(&meta,"revision")?.parse::<i64>()?==expected,"Register schema changed; reload");
            if m=="register.rename"{let name=field(a,"name",256,true)?.trim();tx.execute("UPDATE registers SET name=? WHERE id=?",params![name,t])?;}else{add_column(&tx,t,a)?;}
            touch(&tx,p,t,m,&(expected+1).to_string(),true)?;let v=detail(&tx,p,t)?;tx.commit()?;Ok(v)},
        "register.row.add"=>{let r=id(a,"rowId")?;let tx=c.transaction()?;table(&tx,p,t)?;
            let position:i64=tx.query_row("SELECT COALESCE(max(position),0)+1 FROM register_rows WHERE register_id=?",[t],|r|r.get(0))?;
            tx.execute("INSERT INTO register_rows VALUES(?,?,?)",params![r,t,position])?;
            touch(&tx,p,t,m,"",false)?;tx.commit()?;Ok(json!({"id":r,"position":position,"cells":{}}))},
        "register.cell.set"=>{let tx=c.transaction()?;table(&tx,p,t)?;let v=set_cell(&tx,t,a)?;touch(&tx,p,t,m,s(&v,"revision")?,false)?;tx.commit()?;Ok(v)},
        "register.cells.set"=>{let edits=a.get("edits").and_then(Value::as_array).ok_or_else(||anyhow!("Edits required"))?;ensure!(!edits.is_empty()&&edits.len()<=100,"Batch requires 1–100 edits");
            let tx=c.transaction()?;table(&tx,p,t)?;let mut result=Vec::new();let mut seen=HashSet::new();
            for edit in edits{ensure!(seen.insert((id(edit,"rowId")?,id(edit,"columnId")?)),"Duplicate cell in batch");result.push(set_cell(&tx,t,edit)?);}
            touch(&tx,p,t,m,"",false)?;tx.commit()?;Ok(json!({"items":result,"atomic":true}))},
        _=>bail!("Unknown register operation")
    }
}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    write!(out,",\"registers\":[")?;let mut st=c.prepare(&format!("SELECT {TABLE} FROM registers WHERE project_id=? ORDER BY id"))?;
    let mut rows=st.query([p])?;let mut first=true;
    while let Some(row)=rows.next()?{if !first{write!(out,",")?;}first=false;let mut meta=table_row(row)?;let t=s(&meta,"id")?.to_owned();meta["columns"]=json!(columns(c,&t)?);
        write!(out,"{{\"metadata\":")?;serde_json::to_writer(&mut *out,&meta)?;write!(out,",\"rows\":[")?;
        let mut rs=c.prepare("SELECT id,position FROM register_rows WHERE register_id=? ORDER BY position")?;let mut rr=rs.query([&t])?;
        let mut first_row=true;let mut cs=c.prepare("SELECT column_id,value,revision FROM register_cells WHERE register_id=? AND row_id=? ORDER BY column_id")?;
        while let Some(r)=rr.next()?{if !first_row{write!(out,",")?;}first_row=false;let rid:String=r.get(0)?;let pos:i64=r.get(1)?;
            let cells=cs.query_map(params![&t,&rid],|r|Ok(json!({"columnId":r.get::<_,String>(0)?,"value":parse_json(1,&r.get::<_,String>(1)?)?,"revision":r.get::<_,i64>(2)?.to_string()})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            serde_json::to_writer(&mut *out,&json!({"id":rid,"position":pos,"cells":cells}))?;
        }write!(out,"]}}")?;
    }write!(out,"]")?;Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    fn uid()->String{Uuid::new_v4().to_string()}
    fn project(c:&mut Connection)->String{super::super::dispatch(c,"project.create",&json!({"name":"Test"})).unwrap()["id"].as_str().unwrap().to_string()}
    #[test]fn independent_cells_atomic_batch_scope_and_types(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let other=project(&mut c);let t=uid();let a=uid();let b=uid();let row=uid();
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Technologies"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":a,"name":"Code","kind":"Text","revision":"1"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":b,"name":"Active","kind":"Boolean","revision":"2"})).unwrap();
        dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row})).unwrap();
        let x=json!({"projectId":p,"registerId":t,"rowId":row,"columnId":a,"value":"001","revision":"0"});
        assert_eq!(dispatch(&mut c,"register.cell.set",&x).unwrap()["revision"],"1");
        let y=json!({"projectId":p,"registerId":t,"rowId":row,"columnId":b,"value":false,"revision":"0"});
        assert_eq!(dispatch(&mut c,"register.cell.set",&y).unwrap()["revision"],"1");
        let mut stale=x.clone();stale["value"]=json!("bad");assert!(dispatch(&mut c,"register.cell.set",&stale).is_err());
        let mut bad=y.clone();bad["value"]=json!("false");bad["revision"]=json!("1");
        let batch=json!({"projectId":p,"registerId":t,"edits":[{"rowId":row,"columnId":a,"revision":"1","value":"changed"},bad]});
        assert!(dispatch(&mut c,"register.cells.set",&batch).is_err());
        let page=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"query":"001"})).unwrap();
        assert_eq!(page["items"][0]["cells"][&a]["value"],"001");assert_eq!(page["items"][0]["cells"][&b]["value"],false);
        assert!(dispatch(&mut c,"register.get",&json!({"projectId":other,"registerId":t})).is_err());
        let mut clear=x;clear["revision"]=json!("1");clear["value"]=Value::Null;
        assert_eq!(dispatch(&mut c,"register.cell.set",&clear).unwrap()["revision"],"2");
        assert_eq!(dispatch(&mut c,"register.cell.get",&clear).unwrap(),json!({"value":null,"revision":"2"}));
        let mut output=Vec::new();export(&c,&p,&mut output).unwrap();
        let json:Value=serde_json::from_str(&format!("{{\"test\":0{}}}",String::from_utf8(output).unwrap())).unwrap();assert_eq!(json["registers"][0]["rows"][0]["cells"].as_array().unwrap().len(),2);
        assert!(valid_date("2024-02-29"));assert!(!valid_date("2025-02-29"));assert!(!valid_date("2026-13-01"));
    }
    #[test]fn oversized_pages_continue_without_dropping_rows(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let t=uid();
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Wide register"})).unwrap();
        let mut cols=Vec::new();
        for n in 0..32{let col=uid();dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":col,"name":format!("Column {n}"),"kind":"Long text","revision":(n+1).to_string()})).unwrap();cols.push(col);}
        let text="\u{0001}".repeat(4096);
        for _ in 0..5{let r=uid();dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":r})).unwrap();
            let edits=cols.iter().map(|k|json!({"rowId":r,"columnId":k,"revision":"0","value":text})).collect::<Vec<_>>();
            dispatch(&mut c,"register.cells.set",&json!({"projectId":p,"registerId":t,"edits":edits})).unwrap();}
        let mut offset=0;let mut positions=Vec::new();
        loop{let page=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"limit":20,"offset":offset})).unwrap();
            assert!(serde_json::to_vec(&page).unwrap().len()<=MAX_QUERY_BYTES);
            for row in page["items"].as_array().unwrap(){positions.push(row["position"].as_i64().unwrap());}
            if let Some(next)=page["nextOffset"].as_i64(){assert!(next>offset);offset=next;}else{break;}}
        assert_eq!(positions,vec![1,2,3,4,5]);
    }
    #[test]fn typed_sort_projection_and_paging(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let t=uid();let n=uid();
        dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Numbers"})).unwrap();
        dispatch(&mut c,"register.column.add",&json!({"projectId":p,"registerId":t,"columnId":n,"name":"Value","kind":"Number","revision":"1"})).unwrap();
        for v in [json!(10),json!(2),json!(0),Value::Null]{let r=uid();dispatch(&mut c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":r})).unwrap();dispatch(&mut c,"register.cell.set",&json!({"projectId":p,"registerId":t,"rowId":r,"columnId":n,"value":v,"revision":"0"})).unwrap();}
        let a=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"sortColumnId":n,"limit":2,"columnIds":[n]})).unwrap();
        assert_eq!(a["items"][0]["cells"][&n]["value"],0);assert_eq!(a["items"][1]["cells"][&n]["value"],2);assert_eq!(a["nextOffset"],2);
        let b=dispatch(&mut c,"register.query",&json!({"projectId":p,"registerId":t,"sortColumnId":n,"limit":2,"offset":2})).unwrap();
        assert_eq!(b["items"][0]["cells"][&n]["value"],10);assert_eq!(b["nextOffset"],Value::Null);
    }
}
