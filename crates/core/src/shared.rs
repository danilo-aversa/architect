//! Bounded model-facing views over authoritative collaboration and register records.
//! The transport explicitly grants scope. These operations never enumerate unshared projects.
use super::*;
use context::{budget,bounded,fits,clip};
fn object_fields(v:&Value,keys:&[&str])->Value{
    let mut m=serde_json::Map::new();for k in keys{if let Some(value)=v.get(*k){m.insert((*k).into(),value.clone());}}Value::Object(m)
}
fn short(v:&Value,n:usize)->Value{
    match v.as_str(){Some(s)=>json!(clip(s,n)),None=>v.clone()}
}
fn project_args(a:&Value)->Result<Value>{Ok(json!({"projectId":id(a,"projectId")?}))}
fn paging(a:&Value,max:i64)->(i64,i64){(a.get("limit").and_then(Value::as_i64).unwrap_or(5).clamp(1,max),a.get("offset").and_then(Value::as_i64).unwrap_or(0).clamp(0,1_000_000))}
pub(super) fn page_view(a:&Value,source:&Value,items:Vec<Value>,meta:Value,offset:i64)->Result<Value>{
    let b=budget(a);let total=items.len();let more=source["nextOffset"].is_number();
    let envelope=|included:&Vec<Value>|{
        let mut v=meta.clone();v["items"]=json!(included);let has_more=included.len()<total||more;
        v["nextOffset"]=json!(if has_more{Some(offset+included.len() as i64)}else{None});v["truncated"]=json!(has_more);v
    };
    let mut out=Vec::new();for item in items{out.push(item);if !fits(&envelope(&out),b)?{out.pop();ensure!(!out.is_empty(),"Result cannot fit budget; reduce columns or increase budget");break;}}
    bounded(envelope(&out),b)
}
const WORK_METADATA: &[(&str, usize)] = &[("title",160), ("owner",160), ("area",160)];
const CHAT_METADATA: &[(&str, usize)] = &[("label",128), ("role",128), ("area",128), ("provider",80)];

fn compact_metadata(record: &mut Value, fields: &[(&str, usize)]) -> Result<()> {
    let mut clipped = Vec::new();
    for &(key, limit) in fields {
        if record[key].as_str().is_some_and(|text| text.len() > limit) {
            record[key] = short(&record[key], limit);
            clipped.push(key);
        }
    }
    if let Some(&key) = clipped.iter().max_by_key(|&&key| record[key].as_str().map_or(0, str::len)) {
        // Keep the marker inside the previous preview footprint, including
        // JSON string escaping, so a page that fit before still fits.
        let previous = context::wire_size(record)?;
        record["truncatedFields"] = json!(clipped);
        let overhead = context::wire_size(record)? - previous;
        let text = s(record, key)?;
        record[key] = json!(clip(text, text.len().saturating_sub(overhead)));
    }
    Ok(())
}

fn work_summary(v:&Value)->Value{
    let mut out=object_fields(v,&["id","workId","title","status","priority","owner","area","revision"]);
    out["objectiveExcerpt"]=short(&v["objective"],320);
    out["nextActionExcerpt"]=short(&v["nextAction"],160);
    out
}
fn chat_summary(v:&Value)->Value{
    object_fields(v,&["id","label","role","area","availability","conversationId","assignmentId","deliveryId","revision","updatedAt"])
}
pub(super) fn field_window(a:&Value,field:&str,value:&Value,mut meta:Value)->Result<Value>{
    let b=budget(a);meta["field"]=json!(field);
    let offset=a["bodyOffset"].as_u64().unwrap_or(0);
    ensure!(offset==0||a["revision"].is_string(),"Supply the record revision for field continuation");
    let Some(text)=value.as_str() else {meta["value"]=value.clone();return bounded(meta,b);};
    ensure!(offset<=text.len() as u64&&text.is_char_boundary(offset as usize),"Invalid UTF-8 byte offset");
    let start = offset as usize;
    context::bounded_text(&text[start..], b, |part| {
        let end = start + part.len();
        let mut candidate = meta.clone();
        candidate["value"] = json!(part);
        candidate["bodyOffset"] = json!(start);
        candidate["totalBytes"] = json!(text.len());
        candidate["nextOffset"] = json!((end < text.len()).then_some(end));
        candidate
    }, "field window")
}
fn check_revision(a:&Value,v:&Value)->Result<()>{
    if let Some(expected)=a.get("revision").and_then(Value::as_str){ensure!(v["revision"]==expected,"Record changed; retrieve current revision");}Ok(())
}
fn collaboration(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let mut args=project_args(a)?;
    let work = matches!(m, "shared.work.list" | "shared.work.get");
    let metadata = if work { WORK_METADATA } else { CHAT_METADATA };
    match m{
        "shared.work.list"|"shared.chat.list"=>{
            let(l,o)=paging(a,20);args["limit"]=json!(l);args["offset"]=json!(o);
            args["query"]=a["query"].clone();
            let filter=if work{"status"}else{"availability"};
            args[filter]=a[filter].clone();
            let r=super::collaboration::dispatch(c,if work{"work.list"}else{"chat.list"},&args)?;
            let items = r["items"].as_array().unwrap().iter().map(|v| {
                let mut summary = if work { work_summary(v) } else { chat_summary(v) };
                compact_metadata(&mut summary, metadata)?;
                Ok(summary)
            }).collect::<Result<Vec<_>>>()?;
            page_view(a,&r,items,json!({"projectId":args["projectId"],"scope":if work{"work items"}else{"current chat slots"}}),o)
        },
        "shared.work.get"|"shared.chat.get"=>{
            args["id"]=if work { json!(super::collaboration::work_read_id(c,id(a,"projectId")?,a,None)?) } else { json!(id(a,"id")?) };
            let r=super::collaboration::dispatch(c,if work{"work.get"}else{"chat.get"},&args)?;check_revision(a,&r)?;
            let mut meta=json!({"projectId":args["projectId"],"id":r["id"],"revision":r["revision"]});
            if let Some(field)=a.get("field").and_then(Value::as_str){
                let value = if metadata.iter().any(|&(key, _)| key == field) {
                    if field == "provider" { &r["conversation"]["provider"] } else { &r[field] }
                } else if work{match field{"objective"|"nextAction"|"links"=>&r[field],_=>bail!("Unknown work detail field")}}
                  else{match field{"assignmentBrief"=>&r["currentAssignment"]["payload"]["brief"],"deliveryResult"=>&r["latestDelivery"]["payload"]["result"],
                    "deliveryNextAction"=>&r["latestDelivery"]["payload"]["nextAction"],"deliveryLinks"=>&r["latestDelivery"]["payload"]["links"],
                    "conversationLink"=>&r["conversation"]["link"],_=>bail!("Unknown chat detail field")}};
                return field_window(a,field,value,meta);
            }
            if work{meta["record"]=work_summary(&r);meta["detailFields"]=json!(["objective","nextAction","links"]);}
            else{
                let mut out=chat_summary(&r);
                let assignment=&r["currentAssignment"];let delivery=&r["latestDelivery"];
                out["assignmentBriefExcerpt"]=short(&assignment["payload"]["brief"],192);
                out["linkedWorkIds"]=json!(r["linkedWorkItems"].as_array().map(|v|v.iter().map(|w|object_fields(w,&["id","workId","status"])).collect::<Vec<_>>()).unwrap_or_default());
                out["deliveryOutcome"]=delivery["payload"]["outcome"].clone();
                out["deliveryResultExcerpt"]=short(&delivery["payload"]["result"],192);
                out["provider"]=r["conversation"]["provider"].clone();
                meta["record"]=out;meta["detailFields"]=json!(["assignmentBrief","deliveryResult","deliveryNextAction","deliveryLinks","conversationLink"]);
            }
            // Prefer exact names on individual reads, keeping the compact list
            // representation and revision-pinned field reads for tighter budgets.
            if fits(&meta, budget(a))? { return Ok(meta); }
            compact_metadata(&mut meta["record"], metadata)?;
            if !fits(&meta,budget(a))?{
                if let Some(obj)=meta["record"].as_object_mut(){obj.remove("linkedWorkIds");obj.remove("objectiveExcerpt");obj.remove("nextActionExcerpt");obj.remove("assignmentBriefExcerpt");obj.remove("deliveryResultExcerpt");}
                meta["detailsOmitted"]=json!(true);
            }
            bounded(meta,budget(a))
        },
        _=>bail!("Unknown shared collaboration operation")
    }
}
fn register(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let mut args=project_args(a)?;args["registerId"]=json!(id(a,"registerId")?);
    args["includeReferences"]=json!(false);
    match m{
        "shared.register.info"=>{
            let(l,o)=paging(a,20);
            if !a["viewQuery"].is_null() {
                ensure!(a["columnNames"].is_null(),"Choose a view search or a column lookup");
                return super::registers::shared_view_names(c,a,l,o);
            }
            let r=super::registers::dispatch(c,"register.get",&args)?;
            let all=r["columns"].as_array().unwrap();
            let mut meta=json!({"registerId":r["id"],"name":short(&r["name"],128),"revision":r["revision"]});
            let mut columns=Vec::new();
            let mut limit=l;
            if a["columnNames"].is_null() {
                columns.extend(all);
            } else {
                let names=a["columnNames"].as_array().context("Supply a list of column names")?;
                ensure!((1..=8).contains(&names.len()),"Select 1–8 column names");
                let mut missing=Vec::new();
                let mut seen=std::collections::HashSet::new();
                for requested in names {
                    let name=requested.as_str().context("Invalid column name")?;
                    ensure!(!name.trim().is_empty() && name.len()<=128,"Invalid column name");
                    if !seen.insert(name.to_ascii_lowercase()) { continue; }
                    match all.iter().find(|col| col["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name))) {
                        Some(col)=>columns.push(col),
                        None=>missing.push(name),
                    }
                }
                if !missing.is_empty() { meta["missingColumnNames"]=json!(missing); }
                if a["limit"].is_null() { limit=names.len() as i64; }
            }
            let items=columns.iter().skip(o as usize).take(limit as usize).map(|col|{
                let mut v=object_fields(col,&["id","name","kind","position"]);
                v["optionCount"]=json!(col["options"].as_array().map(|a|a.len()).unwrap_or(0));v
            }).collect::<Vec<_>>();
            let source=json!({"nextOffset":if ((o+limit) as usize)<columns.len(){Some(o+limit)}else{None}});
            page_view(a,&source,items,meta,o)
        },
        "shared.register.column"=>{
            let r=super::registers::dispatch(c,"register.get",&args)?;
            let col=id(a,"columnId")?;
            let c=r["columns"].as_array().unwrap().iter().find(|v|v["id"]==col).ok_or_else(||anyhow!("Column not found"))?;
            let (l,o)=paging(a,20);let options=c["options"].as_array().unwrap();
            let values=options.iter().skip(o as usize).take(l as usize).cloned().collect::<Vec<_>>();
            let source=json!({"nextOffset":if ((o+l) as usize)<options.len(){Some(o+l)}else{None}});
            page_view(a,&source,values,json!({"registerId":r["id"],"column":object_fields(c,&["id","name","kind"]),"revision":r["revision"]}),o)
        },
        "shared.register.query"=>{
            for k in ["columnIds","query","sortColumnId","direction","filters","rowId"] {
                if !a[k].is_null() { args[k]=a[k].clone(); }
            }
            let mut meta = if !a["viewName"].is_null() || !a["viewId"].is_null() {
                super::registers::apply_shared_view(c,a,&mut args)?
            } else {
                ensure!(a["viewRevision"].is_null() && a["columnOffset"].is_null(),"Select a saved view first");
                json!({})
            };
            let (l,o)=paging(a,20);args["limit"]=json!(l);args["offset"]=json!(o);
            let cols=args["columnIds"].as_array().context("Explicit columnIds or a saved view required")?;
            ensure!(!cols.is_empty()&&cols.len()<=8,"Select 1–8 columns per request");
            let r=super::registers::dispatch(c,"register.query",&args)?;
            meta["registerId"]=args["registerId"].clone();
            meta["totalRows"]=r["totalRows"].clone();
            meta["columnIds"]=args["columnIds"].clone();
            if meta["viewId"].is_string() {
                let schema=r["register"]["columns"].as_array().context("Missing register columns")?;
                meta["columnNames"]=Value::Array(cols.iter().filter_map(|id|schema.iter().find(|c|c["id"]==*id))
                    .map(|column|column["name"].clone()).collect());
            }
            let page = |preview_bytes| {
                let items = r["items"].as_array().unwrap().iter().map(|row| {
                    let mut cells = serde_json::Map::new();
                    for key in cols.iter().filter_map(Value::as_str) {
                        let cell = &row["cells"][key];
                        let value = &cell["value"];
                        let revision = cell["revision"].as_str().unwrap_or("0");
                        let truncated = value.as_str().is_some_and(|v| v.len() > preview_bytes);
                        cells.insert(key.to_owned(), json!({
                            "value":short(value,preview_bytes),"revision":revision,"detailOnRequest":truncated
                        }));
                    }
                    json!({"rowId":row["id"],"position":row["position"],"cells":cells})
                }).collect();
                page_view(a,&r,items,meta.clone(),o)
            };
            // Escaping can make a short text preview too large on the wire.
            // Keep the row and its revisions when more compact previews fit.
            page(192).or_else(|_| page(32)).or_else(|_| page(0))
        },
        "shared.register.cell"=>{
            args["rowId"]=json!(id(a,"rowId")?);args["columnId"]=json!(id(a,"columnId")?);
            let r=super::registers::dispatch(c,"register.cell.get",&args)?;check_revision(a,&r)?;
            field_window(a,"value",&r["value"],json!({"registerId":args["registerId"],"rowId":args["rowId"],"columnId":args["columnId"],"revision":r["revision"]}))
        },
        "shared.register.set"=>{
            if let Some(edits) = a.get("edits") {
                ensure!(["rowId","columnId","value","revision"].iter().all(|key| a.get(*key).is_none()),
                    "Choose a single cell or a batch of edits");
                let edits = edits.as_array().context("Edits must be an array")?;
                ensure!((1..=100).contains(&edits.len()), "Batch requires 1–100 edits");
                args["edits"] = Value::Array(edits.iter().map(|edit| {
                    let mut cell = object_fields(edit,&["rowId","columnId","revision","value"]);
                    cell["referenceGrant"] = a["referenceGrant"].clone();
                    cell["includeReferences"] = json!(false);
                    cell
                }).collect());
                let saved = super::registers::dispatch(c,"register.cells.set",&args)?;
                let revisions: Vec<_> = saved["items"].as_array().unwrap().iter().map(|item| &item["revision"]).collect();
                return Ok(json!({"registerId":args["registerId"],"atomic":true,"revisions":revisions}));
            }
            args["rowId"]=json!(id(a,"rowId")?);args["columnId"]=json!(id(a,"columnId")?);args["revision"]=json!(s(a,"revision")?);
            args["value"]=a.get("value").ok_or_else(||anyhow!("Cell value required"))?.clone();
            args["referenceGrant"]=a["referenceGrant"].clone();
            let r=super::registers::dispatch(c,"register.cell.set",&args)?;
            Ok(json!({"registerId":args["registerId"],"rowId":r["rowId"],"columnId":r["columnId"],"revision":r["revision"],"saved":true}))
        },
        _=>bail!("Unknown shared register operation")
    }
}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    if m.starts_with("shared.register."){register(c,m,a)}else{collaboration(c,m,a)}
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn collaboration_metadata_can_be_recovered_exactly_from_a_compact_preview() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c, "project.create", &json!({"name":"Dispatch"}))?["id"].clone();
        let uid = || Uuid::new_v4().to_string();
        let name = "Départ 🧭 \"Nord\" ".repeat(11);
        let work = crate::dispatch(c, "work.save", &json!({
            "projectId":p,"requestId":uid(),"id":uid(),"title":format!("{name}{name}A"),
            "owner":format!("{name}B"),"area":format!("{name}C"),"status":"Open","priority":"Normal",
            "objective":"Check manifests","nextAction":"","links":""
        }))?;
        let chat = crate::dispatch(c, "chat.create", &json!({
            "projectId":p,"requestId":uid(),"id":uid(),"label":format!("{name}D"),
            "role":format!("{name}E"),"area":format!("{name}F"),"provider":"Équipe ".repeat(14),"link":""
        }))?;
        for (domain, row, keys) in [
            ("work", &work, vec!["title", "owner", "area"]),
            ("chat", &chat, vec!["label", "role", "area", "provider"]),
        ] {
            let method = format!("shared.{domain}.get");
            let args = json!({"projectId":p,"id":row["id"],"budgetBytes":32768});
            let full = dispatch(c, &method, &args)?;
            assert!(full["record"].get("truncatedFields").is_none());
            let list = dispatch(c, &format!("shared.{domain}.list"), &json!({"projectId":p}))?;
            let item = &list["items"][0];
            let mut legacy = item.clone();
            legacy.as_object_mut().unwrap().remove("truncatedFields");
            let limits = if domain == "work" { WORK_METADATA } else { CHAT_METADATA };
            for &(key, cap) in limits {
                if key != "provider" { legacy[key] = short(&row[key], cap); }
            }
            assert!(context::wire_size(item)? <= context::wire_size(&legacy)?);
            assert_eq!(item["truncatedFields"], json!(&keys[..3]));
            assert!(item.get("provider").is_none());
            let mut query = args.clone();
            query["budgetBytes"] = json!(context::wire_size(&full)? - 1);
            let preview = dispatch(c, &method, &query)?;
            assert!(fits(&preview, budget(&query))?);
            assert_eq!(preview["record"]["truncatedFields"], json!(keys));
            for field in keys {
                let value = if field == "provider" { &row["conversation"][field] } else { &row[field] };
                assert_eq!(&full["record"][field], value);
                let mut read = json!({"projectId":p,"id":row["id"],"field":field,"budgetBytes":385});
                let mut assembled = String::new();
                loop {
                    let piece = dispatch(c, &method, &read)?;
                    assert!(fits(&piece, 385)?);
                    assert_eq!(piece["bodyOffset"], assembled.len());
                    assembled.push_str(s(&piece, "value")?);
                    if piece["nextOffset"].is_null() { break; }
                    read["bodyOffset"] = piece["nextOffset"].clone();
                    read["revision"] = piece["revision"].clone();
                }
                assert_eq!(value, &json!(assembled));
                read["revision"] = json!("99");
                assert!(dispatch(c, &method, &read).is_err());
            }
            query["field"] = json!("projectId");
            assert!(dispatch(c, &method, &query).is_err());
        }
        Ok(())
    }

    #[test]
    fn register_saved_view_pins_its_layout_and_revision() {
        let c = &mut init(Connection::open_in_memory().unwrap()).unwrap();
        let p = crate::dispatch(c,"project.create",&json!({"name":"Dispatch"})).unwrap()["id"].clone();
        let register = Uuid::new_v4().to_string();
        let other = Uuid::new_v4().to_string();
        for r in [&register,&other] {
            crate::dispatch(c,"register.create",&json!({"projectId":p,"registerId":r,"name":r})).unwrap();
        }
        let mut columns = Vec::new();
        for i in 0..10 {
            let id=Uuid::new_v4().to_string();
            crate::dispatch(c,"register.column.add",&json!({"projectId":p,"registerId":register,
                "columnId":id,"revision":(i+1).to_string(),"name":format!("Header {i}"),"kind":"Text"})).unwrap();
            columns.push(id);
        }
        let view=Uuid::new_v4().to_string();
        let mut save=json!({"projectId":p,"registerId":register,"viewId":view,"name":"Dispatch review",
            "settings":{"query":"","direction":"asc","sortColumnId":"","columns":columns.iter().take(9).rev().map(|id|json!({"id":id})).collect::<Vec<_>>()}});
        crate::dispatch(c,"register.view.save",&save).unwrap();
        let lookup=json!({"projectId":p,"registerId":register,"viewQuery":"dispatch"});
        let matches=dispatch(c,"shared.register.info",&lookup).unwrap();
        assert_eq!(matches["items"],json!([{"viewId":view,"viewName":"Dispatch review","viewRevision":"1"}]));
        let mut elsewhere=lookup.clone();elsewhere["registerId"]=json!(other);
        assert!(dispatch(c,"shared.register.info",&elsewhere).unwrap()["items"].as_array().unwrap().is_empty());
        let named=json!({"projectId":p,"registerId":register,"viewName":"DISPATCH REVIEW"});
        let page=dispatch(c,"shared.register.query",&named).unwrap();
        assert_eq!(page["viewId"],view);
        assert_eq!(page["columnNames"][0],"Header 8");
        assert_eq!(page["nextColumnOffset"],8);
        let mut next=json!({"projectId":p,"registerId":register,"viewId":view,"columnOffset":8});
        assert!(dispatch(c,"shared.register.query",&next).is_err());
        next["viewRevision"]=page["viewRevision"].clone();
        let last=dispatch(c,"shared.register.query",&next).unwrap();
        assert_eq!(last["columnIds"],json!([columns[0]]));
        assert!(last["nextColumnOffset"].is_null());
        for (key,value) in [("registerId",json!(other)),("columnIds",json!([columns[9]])),("direction",json!("desc"))] {
            let mut denied=named.clone();denied[key]=value;
            assert!(dispatch(c,"shared.register.query",&denied).is_err());
        }
        save["revision"]=page["viewRevision"].clone();
        save["settings"]["direction"]=json!("desc");
        crate::dispatch(c,"register.view.save",&save).unwrap();
        assert!(dispatch(c,"shared.register.query",&next).is_err());
        assert_eq!(dispatch(c,"shared.register.query",&named).unwrap()["viewRevision"],"2");
    }

    #[test]
    fn register_query_uses_smaller_previews_for_escaped_cells() {
        let c = &mut init(Connection::open_in_memory().unwrap()).unwrap();
        let p = crate::dispatch(c, "project.create", &json!({"name":"Wide register"})).unwrap()["id"].clone();
        let register = Uuid::new_v4().to_string();
        let code = Uuid::new_v4().to_string();
        let payload = Uuid::new_v4().to_string();
        let row = Uuid::new_v4().to_string();
        crate::dispatch(c, "register.create", &json!({
            "projectId":p,"registerId":register,"name":"Wide verification matrix"
        })).unwrap();
        for (column, name, revision, kind) in [
            (&code, "Code", "1", "Text"),
            (&payload, "Payload", "2", "Long text"),
        ] {
            crate::dispatch(c, "register.column.add", &json!({
                "projectId":p,"registerId":register,"columnId":column,"name":name,"revision":revision,"kind":kind
            })).unwrap();
        }
        crate::dispatch(c, "register.row.add", &json!({"projectId":p,"registerId":register,"rowId":row})).unwrap();
        for (column, value) in [(&code, json!("001")), (&payload, json!("\"".repeat(4_000)))] {
            crate::dispatch(c, "register.cell.set", &json!({
                "projectId":p,"registerId":register,"rowId":row,"columnId":column,"revision":"0","value":value
            })).unwrap();
        }
        let mut labels=json!({"projectId":p,"registerId":register,"columnNames":["PAYLOAD","missing","Code","payload"],"limit":1});
        let first=dispatch(c,"shared.register.info",&labels).unwrap();
        assert_eq!(first["items"][0]["id"],payload);
        assert_eq!(first["missingColumnNames"],json!(["missing"]));
        labels["offset"]=first["nextOffset"].clone();
        let second=dispatch(c,"shared.register.info",&labels).unwrap();
        assert_eq!(second["items"][0]["id"],code);
        assert!(second["nextOffset"].is_null());
        labels["columnNames"]=json!([]);
        assert!(dispatch(c,"shared.register.info",&labels).is_err());
        let mut input = json!({"projectId":p,"registerId":register,"columnIds":[code,payload],"budgetBytes":900});
        let compact = dispatch(c, "shared.register.query", &input).unwrap();
        assert!(fits(&compact, 900).unwrap());
        assert_eq!(compact["items"][0]["rowId"], row);
        assert_eq!(compact["items"][0]["cells"][&code]["value"], "001");
        let preview = &compact["items"][0]["cells"][&payload];
        assert_eq!(preview["revision"], "1");
        assert_eq!(preview["detailOnRequest"], true);
        assert!(preview["value"].as_str().unwrap().len() < 192);

        input["budgetBytes"] = json!(1900);
        let full = dispatch(c, "shared.register.query", &input).unwrap();
        assert_eq!(full["items"][0]["cells"][&payload]["value"].as_str().unwrap().len(), 192);
        let another = Uuid::new_v4().to_string();
        crate::dispatch(c,"register.row.add",&json!({"projectId":p,"registerId":register,"rowId":another})).unwrap();
        input["rowId"]=json!(row);
        input["limit"]=json!(1);
        let selected=dispatch(c,"shared.register.query",&input).unwrap();
        assert_eq!(selected["items"],full["items"]);
        assert!(selected["nextOffset"].is_null());
        input["filters"]=json!([{"columnId":code,"operator":"eq","value":"002"}]);
        assert_eq!(dispatch(c,"shared.register.query",&input).unwrap()["items"],json!([]));
        input["filters"]=json!([]);
        input["rowId"]=json!(another);
        let blank=dispatch(c,"shared.register.query",&input).unwrap();
        assert_eq!(blank["items"][0]["rowId"],another);
        assert!(blank["items"][0]["cells"][&code]["value"].is_null());
        input["rowId"]=json!(Uuid::new_v4().to_string());
        assert_eq!(dispatch(c,"shared.register.query",&input).unwrap()["items"],json!([]));
        input["rowId"]=json!("invalid");
        assert!(dispatch(c,"shared.register.query",&input).is_err());
    }

    #[test]fn bounded_register_projection_and_revision(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Test"})).unwrap()["id"].as_str().unwrap().to_owned();
        let t=Uuid::new_v4().to_string();let col=Uuid::new_v4().to_string();let row=Uuid::new_v4().to_string();
        let base=json!({"projectId":p,"registerId":t});
        let mut a=base.clone();a["name"]=json!("Register");super::super::registers::dispatch(&mut c,"register.create",&a).unwrap();
        let mut a=base.clone();a["columnId"]=json!(col);a["name"]=json!("Text");a["kind"]=json!("Long text");a["revision"]=json!("1");
        super::super::registers::dispatch(&mut c,"register.column.add",&a).unwrap();
        let mut a=base.clone();a["rowId"]=json!(row);super::super::registers::dispatch(&mut c,"register.row.add",&a).unwrap();
        let content="🌊 \"\\".repeat(400);
        let mut a=base.clone();a["rowId"]=json!(row);a["columnId"]=json!(col);a["value"]=json!(content);a["revision"]=json!("0");
        assert_eq!(dispatch(&mut c,"shared.register.set",&a).unwrap()["revision"],"1");
        assert!(dispatch(&mut c,"shared.register.set",&a).is_err());
        let mut q=base.clone();q["columnIds"]=json!([col]);q["budgetBytes"]=json!(1024);
        let v=dispatch(&mut c,"shared.register.query",&q).unwrap();assert!(fits(&v,1024).unwrap());assert_eq!(v["items"][0]["cells"][&col]["detailOnRequest"],true);
        a["budgetBytes"]=json!(1024);a.as_object_mut().unwrap().remove("value");
        a.as_object_mut().unwrap().remove("revision");
        let first = dispatch(&mut c, "shared.register.cell", &a).unwrap();
        assert_eq!(first["revision"], "1");
        assert!(first["nextOffset"].as_u64().is_some_and(|offset| offset > 0));
        a["bodyOffset"] = first["nextOffset"].clone();
        assert!(dispatch(&mut c, "shared.register.cell", &a).is_err());
        a["revision"] = first["revision"].clone();
        let mut all=String::new();let mut offset=0;
        loop{a["bodyOffset"]=json!(offset);let r=dispatch(&mut c,"shared.register.cell",&a).unwrap();assert!(fits(&r,1024).unwrap());all.push_str(r["value"].as_str().unwrap());if let Some(next)=r["nextOffset"].as_u64(){assert!(next>offset);offset=next;}else{break;}}
        assert_eq!(all,content);
    }
}
