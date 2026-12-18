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
// Use the original field names as read selectors, including for excerpts.
// Never put an excerpt back if it was omitted to fit the task identity.
pub(super) fn clipped_work_fields(summary: &Value, work: &Value) -> Vec<(&'static str, &'static str)> {
    [("nextActionExcerpt", "nextAction"), ("objectiveExcerpt", "objective"),
     ("title", "title"), ("owner", "owner"), ("area", "area")]
        .into_iter()
        .filter(|&(key, field)| summary.get(key).is_some_and(|value| value != &work[field]))
        .collect()
}

pub(super) fn fit_work_fields(
    summary: &mut Value, work: &Value, clipped: Vec<(&str, &str)>, mut spare: usize,
) -> Result<usize> {
    // A longer prefix still requires a field read. Only spend space on
    // a complete value, including any extra escaping in the MCP envelope.
    let complete = |summary: &mut Value, key: &str, field: &str, space: usize| -> Result<Option<usize>> {
        if s(work, field)?.len() > s(summary, key)?.len() + space { return Ok(None); }
        let cost = context::wire_size(&work[field])? - context::wire_size(&summary[key])?;
        if cost > space { return Ok(None); }
        summary[key] = work[field].clone();
        Ok(Some(cost))
    };
    let mut partial = Vec::new();
    for (key, field) in clipped {
        if let Some(cost) = complete(summary,key,field,spare)? { spare -= cost; }
        else { partial.push((key,field)); }
    }
    if let Some((&(key, last), earlier)) = partial.split_last() {
        let limit = context::wire_size(summary)? + spare;
        let mut markers = Vec::with_capacity(partial.len());
        for &(preview, field) in earlier {
            // Removing one selector saves its ASCII name, two escaped quotes
            // and a comma. A short ending can cost less than that marker.
            if complete(summary,preview,field,field.len()+5)?.is_none() { markers.push(field); }
        }
        markers.push(last);
        summary["truncatedFields"] = json!(markers);
        // Pay for the marker inside an already shortened excerpt, never a sibling.
        if !fits(summary, limit)? {
            let current = s(summary, key)?;
            *summary = context::bounded_text(current, limit, |prefix| {
                let mut candidate = summary.clone();
                candidate[key] = json!(prefix);
                candidate
            }, "work preview")?;
        }
        spare = limit.saturating_sub(context::wire_size(summary)?).min(spare);
    } else {
        // All shortened fields fit after page selection, including any
        // metadata that had a marker in the compact preview.
        summary.as_object_mut().unwrap().remove("truncatedFields");
    }
    Ok(spare)
}

fn chat_summary(v:&Value)->Value{
    object_fields(v,&["id","label","role","area","availability","conversationId","assignmentId","deliveryId","revision","updatedAt"])
}
// A suffix may start inside a code point. Absolute offsets, including every
// returned continuation, must already be on a boundary.
pub(super) fn text_start(text: &str, offset: i64) -> Result<usize> {
    if offset < 0 {
        let start = (text.len() as u64).saturating_sub(offset.unsigned_abs());
        return Ok(text.floor_char_boundary(start as usize));
    }
    let start = usize::try_from(offset)?;
    ensure!(text.is_char_boundary(start), "Invalid UTF-8 byte offset");
    Ok(start)
}

pub(super) fn field_window(a:&Value,field:&str,value:&Value,mut meta:Value)->Result<Value>{
    let b=budget(a);meta["field"]=json!(field);
    let offset=match &a["bodyOffset"] {
        Value::Null => 0,
        v => v.as_i64().ok_or_else(||anyhow!("Invalid field offset"))?,
    };
    ensure!(offset==0||a["revision"].is_string(),"Supply the record revision for field continuation");
    let Some(text)=value.as_str() else {meta["value"]=value.clone();return bounded(meta,b);};
    let (start, limit) = if field == "body" && a.get("heading").is_some() {
        ensure!(offset >= 0, "Use an absolute bodyOffset with heading");
        let range = documents::heading_range(text, crate::field(a,"heading",256,true)?.trim())?;
        let start = if offset == 0 { range.start } else { text_start(text,offset)? };
        ensure!(range.contains(&start), "Offset outside the requested Markdown section");
        meta["sectionEndByte"] = json!(range.end);
        (start, range.end)
    } else {
        (text_start(text,offset)?, text.len())
    };
    context::bounded_text(&text[start..limit], b, |part| {
        let end = start + part.len();
        let mut candidate = meta.clone();
        candidate["value"] = json!(part);
        candidate["bodyOffset"] = json!(start);
        candidate["totalBytes"] = json!(text.len());
        candidate["nextOffset"] = json!((end < limit).then_some(end));
        candidate
    }, "field window")
}
pub(super) fn check_revision(a:&Value,v:&Value)->Result<()>{
    if let Some(expected)=a.get("revision").and_then(Value::as_str){ensure!(v["revision"]==expected,"Record changed; retrieve current revision");}Ok(())
}
// The worker already has the assigned Work IDs. Preserve the selected list
// and note before spending any spare space on complete, live titles.
fn fit_assignment(view: &mut Value, chat: &Value, limit: usize) -> Result<()> {
    let Some(rows) = chat["linkedWorkItems"].as_array().filter(|v| !v.is_empty()) else { return Ok(()); };
    if view["record"].get("linkedWorkIds").is_none() {
        // The full list did not fit. Every displayed Work ID is accepted by
        // assigned_work and context_for_task. Never imply a partial assignment.
        view["record"]["linkedWorkIds"] = Value::Array(rows.iter()
            .map(|w| object_fields(w,&["workId"])).collect());
        if !fits(view,limit)? {
            view["record"].as_object_mut().unwrap().remove("linkedWorkIds");
        }
        // A short, complete brief can still fit even when all IDs cannot.
        let brief = &chat["currentAssignment"]["payload"]["brief"];
        if brief.as_str().is_some_and(|s| s.len() <= 192) {
            view["record"]["assignmentBriefExcerpt"] = brief.clone();
            if !fits(view,limit)? {
                view["record"].as_object_mut().unwrap().remove("assignmentBriefExcerpt");
            }
        }
    }
    let mut spare = limit.saturating_sub(context::wire_size(view)?).min(1024);
    let empty = context::wire_size(&json!({}))?;
    let Some(items) = view["record"].get_mut("linkedWorkIds").and_then(Value::as_array_mut) else { return Ok(()); };
    for (item, row) in items.iter_mut().zip(rows) {
        let cost = context::wire_size(&json!({"title":row["title"]}))? - empty + 1;
        if cost <= spare {
            item["title"] = row["title"].clone();
            spare -= cost;
        }
    }
    Ok(())
}

pub(super) fn collaboration(c:&mut Connection,m:&str,a:&Value,bound:Option<&Value>)->Result<Value>{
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
            let records = r["items"].as_array().unwrap();
            let items = records.iter().map(|v| {
                let mut summary = if work { work_summary(v) } else { chat_summary(v) };
                compact_metadata(&mut summary, metadata)?;
                Ok(summary)
            }).collect::<Result<Vec<_>>>()?;
            let mut view = page_view(a,&r,items,json!({"projectId":args["projectId"],"scope":if work{"work items"}else{"current chat slots"}}),o)?;
            // Select the page before spending spare space on individual records.
            if work {
                let mut spare = budget(a).saturating_sub(context::wire_size(&view)?).min(512);
                for (item, record) in view["items"].as_array_mut().unwrap().iter_mut().zip(records) {
                    let clipped = clipped_work_fields(item, record);
                    spare = fit_work_fields(item, record, clipped, spare)?;
                }
            }
            for (item, record) in view["items"].as_array_mut().unwrap().iter_mut().zip(records) {
                collaboration::observe(c,a,record,item,false)?;
            }
            Ok(view)
        },
        "shared.work.get"|"shared.chat.get"=>{
            args["id"]=if work { json!(super::collaboration::work_read_id(c,id(a,"projectId")?,a,None)?) } else { json!(id(a,"id")?) };
            let r=super::collaboration::dispatch(c,if work{"work.get"}else{"chat.get"},&args)?;check_revision(a,&r)?;
            let mut meta=json!({"projectId":args["projectId"],"id":r["id"],"revision":r["revision"]});
            let delivery = &r["latestDelivery"]["payload"];
            let prior = r["assignmentId"].is_string() && delivery["assignmentId"].is_string()
                && r["assignmentId"] != delivery["assignmentId"];
            if let Some(field)=a.get("field").and_then(Value::as_str){
                let value = if metadata.iter().any(|&(key, _)| key == field) {
                    if field == "provider" { &r["conversation"]["provider"] } else { &r[field] }
                } else if work{match field{"objective"|"nextAction"|"links"=>&r[field],_=>bail!("Unknown work detail field")}}
                  else{match field{"assignmentBrief"=>&r["currentAssignment"]["payload"]["brief"],"deliveryResult"=>&delivery["result"],
                    "deliveryNextAction"=>&delivery["nextAction"],"deliveryLinks"=>&delivery["links"],
                    "conversationLink"=>&r["conversation"]["link"],_=>bail!("Unknown chat detail field")}};
                if prior && field.starts_with("delivery") { meta["deliveryForPreviousAssignment"] = json!(true); }
                let mut out = field_window(a,field,value,meta)?;
                collaboration::observe(c,a,&r,&mut out,false)?;
                return Ok(out);
            }
            if work {
                meta["record"] = work_summary(&r);
                meta["detailFields"] = json!(["objective","nextAction","links"]);
            }
            else{
                let mut out=chat_summary(&r);
                out["assignmentBriefExcerpt"]=short(&r["currentAssignment"]["payload"]["brief"],192);
                out["linkedWorkIds"]=json!(r["linkedWorkItems"].as_array().map(|v|v.iter().map(|w|object_fields(w,&["id","workId","status"])).collect::<Vec<_>>()).unwrap_or_default());
                if prior {
                    out["deliveryForPreviousAssignment"] = json!(true);
                } else if bound.is_none() || r["deliveryId"].is_string() || r["assignmentId"].is_null() {
                    out["deliveryOutcome"]=delivery["outcome"].clone();
                    out["deliveryResultExcerpt"]=short(&delivery["result"],192);
                }
                out["provider"]=r["conversation"]["provider"].clone();
                meta["record"]=out;meta["detailFields"]=json!(["assignmentBrief","deliveryResult","deliveryNextAction","deliveryLinks","conversationLink"]);
            }
            // Prefer exact names on individual reads, keeping the compact list
            // representation and revision-pinned field reads for tighter budgets.
            if !fits(&meta, budget(a))? {
                compact_metadata(&mut meta["record"], metadata)?;
            }
            if !fits(&meta,budget(a))?{
                if let Some(obj)=meta["record"].as_object_mut(){obj.remove("linkedWorkIds");obj.remove("objectiveExcerpt");obj.remove("nextActionExcerpt");obj.remove("assignmentBriefExcerpt");obj.remove("deliveryResultExcerpt");}
                meta["detailsOmitted"]=json!(true);
            }
            if work {
                let clipped = clipped_work_fields(&meta["record"], &r);
                if !clipped.is_empty() {
                    let spare = budget(a).saturating_sub(context::wire_size(&meta)?).min(512);
                    fit_work_fields(&mut meta["record"], &r, clipped, spare)?;
                    if meta["record"]["title"] != r["title"] {
                        meta["detailFields"].as_array_mut().unwrap().push(json!("title"));
                        if !fits(&meta, budget(a))? { meta["detailFields"].as_array_mut().unwrap().pop(); }
                    }
                }
            } else if let Some(slot) = bound {
                coordinator_api::show_handoff(collaboration::handoff_note(c,slot)?,&mut meta,"record",budget(a))?;
                fit_assignment(&mut meta,&r,budget(a))?;
            }
            // A reused slot retains its delivery. Spend space on the live work
            // and handoff first, without revealing the prior assignment's IDs.
            if prior {
                meta["record"]["deliveryOutcome"] = delivery["outcome"].clone();
                meta["record"]["deliveryResultExcerpt"] = short(&delivery["result"],192);
                for field in ["deliveryResultExcerpt","deliveryOutcome"] {
                    if fits(&meta,budget(a))? { break; }
                    meta["record"].as_object_mut().unwrap().remove(field);
                }
            }
            let mut out = bounded(meta,budget(a))?;
            collaboration::observe(c,a,&r,&mut out,false)?;
            Ok(out)
        },
        _=>bail!("Unknown shared collaboration operation")
    }
}
fn named_column<'a>(all:&'a [Value],name:&str)->Result<Option<&'a Value>>{
    ensure!(!name.trim().is_empty() && name.len()<=128,"Invalid column name");
    let mut matches=all.iter().filter(|col|col["name"].as_str().is_some_and(|n|n.eq_ignore_ascii_case(name)));
    let column=matches.next();
    ensure!(matches.next().is_none(),"Ambiguous heading. Use columnIds.");
    Ok(column)
}
fn named_columns<'a,'b>(all:&'a [Value],requested:&'b Value)->Result<(Vec<&'a Value>,Vec<&'b str>)>{
    let names=requested.as_array().context("Supply a list of column names")?;
    ensure!((1..=8).contains(&names.len()),"Select 1–8 column names");
    let mut columns=Vec::new();
    let mut missing=Vec::new();
    let mut seen=std::collections::HashSet::new();
    for requested in names {
        let name=requested.as_str().context("Invalid column name")?;
        if !seen.insert(name.to_ascii_lowercase()) {continue;}
        match named_column(all,name)? {
            Some(col)=>columns.push(col),
            None=>missing.push(name),
        }
    }
    Ok((columns,missing))
}
fn register(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    if a["registerId"].is_null() && matches!(m,"shared.register.info"|"shared.register.query") {
        let mut args=project_args(a)?;
        let (limit,offset)=paging(a,20);
        args["limit"]=json!(2);
        let first=super::registers::dispatch(c,"register.list",&args)?;
        if a["listRegisters"]!=true && first["items"].as_array().unwrap().len()==1 {
            let mut selected=a.clone();
            selected["registerId"]=first["items"][0]["id"].clone();
            return register(c,m,&selected);
        }
        args["limit"]=json!(limit);
        args["offset"]=json!(offset);
        let page=super::registers::dispatch(c,"register.list",&args)?;
        let items=page["items"].as_array().unwrap().iter().map(|r|
            json!({"registerId":r["id"],"name":short(&r["name"],128)})).collect();
        return page_view(a,&page,items,json!({"kind":"registers","next":"Pass registerId to shared_register_info or query_register"}),offset);
    }
    let mut args=project_args(a)?;args["registerId"]=json!(id(a,"registerId")?);
    args["includeReferences"]=json!(false);
    if a["trackRevisions"] == true { args["trackRevisions"] = json!(true); }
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
            let (columns,limit)=if a["columnNames"].is_null() {
                (all.iter().collect(),l)
            } else {
                let (columns,missing)=named_columns(all,&a["columnNames"])?;
                if !missing.is_empty() { meta["missingColumnNames"]=json!(missing); }
                (columns,if a["limit"].is_null(){8}else{l})
            };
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
            // Read the definition, change marker, row selection and cells together.
            let tx=c.transaction()?;
            let c=&*tx;
            for k in ["columnIds","query","sortColumnId","direction","filters","rowId"] {
                if !a[k].is_null() { args[k]=a[k].clone(); }
            }
            let named=!a["columnNames"].is_null();
            let mut meta = if !a["viewName"].is_null() || !a["viewId"].is_null() {
                ensure!(!named,"Choose columnNames or a saved view");
                super::registers::apply_shared_view(c,a,&mut args)?
            } else {
                ensure!(a["viewRevision"].is_null() && a["columnOffset"].is_null(),"Select a saved view first");
                json!({})
            };
            let register=super::registers::detail(c,id(a,"projectId")?,id(a,"registerId")?)?;
            if !a["dataVersion"].is_null() {
                let version=super::registers::data_version(c,&register)?;
                ensure!(a["dataVersion"]==version,"Register data changed or continuation expired. Restart from the first row and column.");
            }
            let schema=register["columns"].as_array().context("Missing register columns")?;
            if named {
                ensure!(a["columnIds"].is_null(),"Choose columnNames or columnIds");
                let (columns,missing)=named_columns(schema,&a["columnNames"])?;
                ensure!(missing.is_empty(),"Unknown heading. Check shared_register_info(columnNames).");
                args["columnIds"]=Value::Array(columns.iter().map(|col|col["id"].clone()).collect());
            }
            let (mut l,o)=paging(a,20);
            if let Some(filters)=args.get_mut("filters").and_then(Value::as_array_mut) {
                for filter in filters {
                    ensure!(filter["columnName"].is_null()!=filter["columnId"].is_null(),
                        "Choose columnName or columnId for each filter");
                    if !filter["columnName"].is_null() {
                        let column=named_column(schema,s(filter,"columnName")?)?
                            .context("Unknown filter heading. Check shared_register_info(columnNames).")?;
                        filter["columnId"]=column["id"].clone();
                    }
                    // Give each requested key room for one row, within the usual byte budget.
                    if a["limit"].is_null() && filter["operator"]=="in" {
                        if let Some(keys)=filter["value"].as_array() { l=l.max(keys.len() as i64); }
                    }
                }
            }
            args["limit"]=json!(l);args["offset"]=json!(o);
            let cols=args["columnIds"].as_array().filter(|v| (1..=8).contains(&v.len()))
                .context("Use 1–8 columnNames or columnIds from shared_register_info, or viewName/viewId")?;
            let r=super::registers::query_rows(c,&register,&args)?;
            meta["registerId"]=args["registerId"].clone();
            meta["totalRows"]=r["totalRows"].clone();
            meta["columnIds"]=args["columnIds"].clone();
            if named||meta["viewId"].is_string() {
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
                    let mut item=json!({"rowId":row["id"],"position":row["position"],"cells":cells});
                    if let Some(index)=row.get("matchIndex") { item["matchIndex"]=index.clone(); }
                    item
                }).collect();
                page_view(a,&r,items,meta.clone(),o)
            };
            // Escaping can make a short text preview too large on the wire.
            // Keep the row and its revisions when more compact previews fit.
            let mut out=page(192).or_else(|_| page(32)).or_else(|_| page(0))?;
            // A partial page cannot establish a missing key or a unique match.
            if out["nextOffset"].is_null() && r["matchCounts"].is_array() {
                out["matchCounts"]=r["matchCounts"].clone();
                if !fits(&out,budget(a))? { out.as_object_mut().unwrap().remove("matchCounts"); }
            }
            // Only the first page can anchor a selection. Keep the sole row
            // readable even if a very small budget cannot fit a marker.
            if a["dataVersion"].is_null() && o==0 && a["columnOffset"].as_u64().unwrap_or(0)==0
                && (out["nextOffset"].is_number() || out["nextColumnOffset"].is_number()) {
                out["dataVersion"]=json!(super::registers::data_version(c,&register)?);
                if !fits(&out,budget(a))? {
                    if out["items"].as_array().unwrap().len()>1 {
                        meta["dataVersion"]=out["dataVersion"].clone();
                        out=page_view(a,&out,out["items"].as_array().unwrap().clone(),meta,o)?;
                    } else {
                        out.as_object_mut().unwrap().remove("dataVersion");
                    }
                }
            }
            // Only pin the returned rows, after fitting the public page. Use
            // the complete typed values from the very same read transaction.
            if let Some(pins) = super::registers::CellPins::tracked(c,a)? {
                let rows = r["items"].as_array().unwrap();
                for (preview, row) in out["items"].as_array_mut().unwrap().iter_mut().zip(rows) {
                    for column in schema {
                        let k = s(column,"id")?;
                        if let Some(cell) = preview["cells"].get_mut(k) {
                            cell["revisionPin"] = json!(pins.pin(s(row,"id")?,column,&row["cells"][k]["value"])?);
                        }
                    }
                }
            }
            tx.commit()?;
            Ok(out)
        },
        "shared.register.cell"=>{
            args["rowId"]=json!(id(a,"rowId")?);args["columnId"]=json!(id(a,"columnId")?);
            let r=super::registers::dispatch(c,"register.cell.get",&args)?;check_revision(a,&r)?;
            if let Some(pin) = a.get("revisionPin") {
                ensure!(pin == &r["revisionPin"], "Cell changed in this workspace. Retrieve current cell before continuing");
            }
            let mut out = field_window(a,"value",&r["value"],json!({"registerId":args["registerId"],"rowId":args["rowId"],"columnId":args["columnId"],"revision":r["revision"]}))?;
            if let Some(pin) = r.get("revisionPin") { out["revisionPin"] = pin.clone(); }
            Ok(out)
        },
        "shared.register.set"=>{
            if let Some(edits) = a.get("edits") {
                ensure!(["rowId","columnId","value","revision"].iter().all(|key| a.get(*key).is_none()),
                    "Choose a single cell or a batch of edits");
                let edits = edits.as_array().context("Edits must be an array")?;
                ensure!((1..=100).contains(&edits.len()), "Batch requires 1–100 edits");
                args["edits"] = Value::Array(edits.iter().map(|edit| {
                    let mut cell = object_fields(edit,&["rowId","columnId","revision","value","revisionPin"]);
                    cell["referenceGrant"] = a["referenceGrant"].clone();
                    cell["includeReferences"] = json!(false);
                    cell
                }).collect());
                let saved = super::registers::dispatch(c,"register.cells.set",&args)?;
                let items = saved["items"].as_array().unwrap();
                let revisions: Vec<_> = items.iter().map(|item| &item["revision"]).collect();
                let mut out = json!({"registerId":args["registerId"],"atomic":true,"revisions":revisions});
                if a["trackRevisions"] == true {
                    out["revisionPins"] = Value::Array(items.iter().map(|item|
                        object_fields(item,&["rowId","columnId","revision","revisionPin"])).collect());
                }
                return Ok(out);
            }
            args["rowId"]=json!(id(a,"rowId")?);args["columnId"]=json!(id(a,"columnId")?);args["revision"]=json!(s(a,"revision")?);
            args["value"]=a.get("value").ok_or_else(||anyhow!("Cell value required"))?.clone();
            args["referenceGrant"]=a["referenceGrant"].clone();
            if let Some(pin) = a.get("revisionPin") { args["revisionPin"] = pin.clone(); }
            let r=super::registers::dispatch(c,"register.cell.set",&args)?;
            let mut out = json!({"registerId":args["registerId"],"rowId":r["rowId"],"columnId":r["columnId"],"revision":r["revision"],"saved":true});
            if let Some(pin) = r.get("revisionPin") { out["revisionPin"] = pin.clone(); }
            Ok(out)
        },
        _=>bail!("Unknown shared register operation")
    }
}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    if m.starts_with("shared.register."){register(c,m,a)}else{collaboration(c,m,a,None)}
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
            let list_method = format!("shared.{domain}.list");
            let mut page = dispatch(c, &list_method, &json!({"projectId":p}))?;
            if domain == "work" {
                assert_eq!(page["items"][0]["title"], row["title"]);
            }
            // With no spare bytes, the original preview still fits and names
            // every field that requires a revision-pinned read.
            let legacy = &mut page["items"][0];
            legacy.as_object_mut().unwrap().remove("truncatedFields");
            let limits = if domain == "work" { WORK_METADATA } else { CHAT_METADATA };
            for &(key, cap) in limits {
                if key != "provider" { legacy[key] = short(&row[key], cap); }
            }
            let limit = context::wire_size(&page)?;
            let compact = dispatch(c, &list_method, &json!({"projectId":p,"budgetBytes":limit}))?;
            assert!(fits(&compact, limit)?);
            let item = &compact["items"][0];
            assert_eq!(item["truncatedFields"], json!(&keys[..3]));
            assert!(item.get("provider").is_none());
            let mut query = args.clone();
            query["budgetBytes"] = json!(context::wire_size(&full)? - 1);
            let preview = dispatch(c, &method, &query)?;
            assert!(fits(&preview, budget(&query))?);
            let shortened: Vec<_> = keys.iter().copied()
                .filter(|&key| preview["record"][key] != full["record"][key]).collect();
            assert!(!shortened.is_empty());
            assert_eq!(preview["record"]["truncatedFields"], json!(shortened));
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
    fn work_handoff_keeps_late_constraints_and_marks_exact_field_reads() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let project = crate::dispatch(c, "project.create", &json!({"name":"Dispatch"}))?["id"].clone();
        let id = Uuid::new_v4().to_string();
        let action = format!("{}Use the night timetable.", "駅".repeat(41));
        let objective = format!("{}Use the side entrance.", "é".repeat(101));
        let mut work = json!({"projectId":project,"id":id,"requestId":Uuid::new_v4().to_string(),
            "title":"Platform change","priority":"Normal","status":"Open","area":"Transit","owner":"",
            "nextAction":action,"objective":objective,"links":""});
        crate::dispatch(c, "work.save", &work)?;
        let mut args = json!({"projectId":project,"id":"W-0001","grant":{"collaboration":true}});
        let first = discovery::task(c, &args)?;
        assert_eq!(first["work"]["nextActionExcerpt"], action);
        assert_eq!(first["work"]["objectiveExcerpt"], objective);
        assert!(first["work"].get("truncatedFields").is_none());
        assert!(first["resumeCursor"].is_string());
        args["knownPacketRevision"] = first["packetRevision"].clone();
        assert_eq!(discovery::task(c, &args)?["unchanged"], true);

        work["requestId"] = json!(Uuid::new_v4().to_string());
        work["revision"] = first["work"]["revision"].clone();
        work["nextAction"] = json!(action.replace("night","revised"));
        crate::dispatch(c, "work.save", &work)?;
        let changed = discovery::task(c, &args)?;
        assert_eq!(changed["changed"]["work"]["nextActionExcerpt"], work["nextAction"]);
        assert_eq!(changed["resumeCursor"], first["resumeCursor"]);
        let mut read = json!({"projectId":project,"id":id,"revision":"1","field":"nextAction"});
        assert!(dispatch(c, "shared.work.get", &read).is_err());
        read["revision"] = json!("2");
        assert_eq!(dispatch(c, "shared.work.get", &read)?["value"], work["nextAction"]);
        Ok(())
    }

    #[test]
    fn work_details_mark_both_metadata_and_excerpts_after_fitting() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c, "project.create", &json!({"name":"Dispatch"}))?["id"].clone();
        let work = crate::dispatch(c, "work.save", &json!({
            "projectId":p,"requestId":Uuid::new_v4().to_string(),"id":Uuid::new_v4().to_string(),
            "title":"Route ".repeat(70),"owner":"A".repeat(220),"area":"B".repeat(220),
            "status":"Open","priority":"Normal","objective":"é".repeat(600),
            "nextAction":"Review ".repeat(26),"links":""
        }))?;
        let mut compact = work_summary(&work);
        compact_metadata(&mut compact, WORK_METADATA)?;
        let limit = context::wire_size(&compact)? + 32;
        let clipped = clipped_work_fields(&compact, &work);
        fit_work_fields(&mut compact, &work, clipped, 32)?;
        assert!(fits(&compact, limit)?);
        assert_eq!(compact["nextActionExcerpt"], work["nextAction"]);
        assert_eq!(compact["truncatedFields"], json!(["objective","title","owner","area"]));

        let detail = dispatch(c, "shared.work.get", &json!({"projectId":p,"id":work["id"]}))?;
        assert_eq!(detail["record"]["truncatedFields"], json!(["objective"]));
        assert_eq!(detail["record"]["nextActionExcerpt"], work["nextAction"]);
        Ok(())
    }

    #[test]
    fn work_pages_preserve_membership_and_flag_only_clipped_fields() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let project = crate::dispatch(c, "project.create", &json!({"name":"Dispatch"}))?["id"].clone();
        let title = "🚆".repeat(110);
        let text = "\"東京\n".repeat(220);
        for _ in 0..3 {
            crate::dispatch(c, "work.save", &json!({"projectId":project,"id":Uuid::new_v4().to_string(),
                "requestId":Uuid::new_v4().to_string(),"title":title,"priority":"Normal","status":"Open",
                "owner":"","area":"","objective":text,"nextAction":text,"links":""}))?;
        }
        let mut args = json!({"projectId":project,"limit":2,"budgetBytes":4096});
        let page = dispatch(c, "shared.work.list", &args)?;
        assert_eq!(page["items"].as_array().unwrap().len(), 2);
        assert_eq!(page["nextOffset"], 2);
        assert!(fits(&page, 4096)?);
        args["offset"] = page["nextOffset"].clone();
        assert_eq!(dispatch(c, "shared.work.list", &args)?["items"].as_array().unwrap().len(), 1);
        for item in page["items"].as_array().unwrap() {
            let fields = item["truncatedFields"].as_array().unwrap();
            for (key, field) in [("title","title"),("objectiveExcerpt","objective"),("nextActionExcerpt","nextAction")] {
                let read = json!({"projectId":project,"id":item["id"],"revision":item["revision"],"field":field});
                let full = dispatch(c, "shared.work.get", &read)?;
                let expected = if field == "title" { &title } else { &text };
                assert_eq!(full["value"], *expected);
                assert!(expected.starts_with(s(item, key)?));
                assert_eq!(fields.contains(&json!(field)), item[key] != full["value"]);
            }
        }
        Ok(())
    }

    #[test]
    fn a_complete_action_can_cost_less_than_its_truncation_marker() -> Result<()> {
        let prefix="a".repeat(120);
        let original=json!({"nextActionExcerpt":prefix,"objectiveExcerpt":"b".repeat(200)});
        let limit=context::wire_size(&original)?;
        for (ending, expected) in [(" r59.",true),("🚚🚚🚚abc",true),("🚚🚚🚚abcd",false),("\"\"\"\"",false)] {
            let work=json!({"nextAction":format!("{prefix}{ending}"),"objective":"b".repeat(500)});
            let mut view=original.clone();
            let clipped=clipped_work_fields(&view,&work);
            assert_eq!(fit_work_fields(&mut view,&work,clipped,0)?,0);
            assert!(fits(&view,limit)?);
            assert_eq!(view["nextActionExcerpt"]==work["nextAction"],expected);
            let fields=if expected { json!(["objective"]) } else { json!(["nextAction","objective"]) };
            assert_eq!(view["truncatedFields"],fields);
            assert!(s(&view,"objectiveExcerpt")?.len()>=149);
        }
        Ok(())
    }

    #[test]
    fn register_key_sets_report_exact_matches_only_across_complete_results() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=crate::dispatch(c,"project.create",&json!({"name":"Handoff"}))?["id"].clone();
        let (t,code,number)=(Uuid::new_v4().to_string(),Uuid::new_v4().to_string(),Uuid::new_v4().to_string());
        crate::dispatch(c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Trips"}))?;
        for (id,name,kind,revision) in [(&code,"Code","Text","1"),(&number,"Number","Number","2")] {
            crate::dispatch(c,"register.column.add",&json!({"projectId":p,"registerId":t,
                "columnId":id,"name":name,"kind":kind,"revision":revision}))?;
        }
        let prefix="🚂".repeat(60);
        let (a,b)=(format!("{prefix}A"),format!("{prefix}B"));
        for (i,key) in [a.as_str(),"007",b.as_str(),a.as_str()].into_iter().enumerate() {
            let row=Uuid::new_v4().to_string();
            crate::dispatch(c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row}))?;
            for (id,value) in [(&code,json!(key)),(&number,json!(i))] {
                crate::dispatch(c,"register.cell.set",&json!({"projectId":p,"registerId":t,"rowId":row,
                    "columnId":id,"value":value,"revision":"0"}))?;
            }
        }
        let query=|c:&mut Connection,q:&Value|dispatch(c,"shared.register.query",q);
        let mut q=json!({"projectId":p,"registerId":t,"columnNames":["Code","Number"],
            "filters":[{"columnName":"code","operator":"in","value":[b,"missing",a]}]});
        let full=query(c,&q)?;
        assert_eq!(full["matchCounts"],json!([1,0,2]));
        assert_eq!(full["items"][0]["cells"][&code]["value"],full["items"][1]["cells"][&code]["value"]);
        assert_eq!(full["items"][0]["matchIndex"],2);
        assert_eq!(full["items"][1]["matchIndex"],0);
        q["budgetBytes"]=json!(1024);
        let first=query(c,&q)?;
        assert!(fits(&first,1024)?);
        assert!(first["nextOffset"].is_number() && first.get("matchCounts").is_none());
        q["offset"]=first["nextOffset"].clone();
        q["budgetBytes"]=json!(6144);
        let last=query(c,&q)?;
        assert!(last["nextOffset"].is_null() && last.get("matchCounts").is_none());
        q["offset"]=json!(0);
        q["filters"]=json!([{"columnId":number,"operator":"in","value":[0.0,2]},
            {"columnName":"Code","operator":"ne","value":b}]);
        assert_eq!(query(c,&q)?["matchCounts"],json!([1,0]));
        for bad in [json!([0,0.0]),json!([]),json!([0,false]),json!([null]),json!(0),json!((0..17).collect::<Vec<_>>())] {
            q["filters"][0]["value"]=bad;
            assert!(query(c,&q).is_err());
        }
        q["filters"]=json!([{"columnId":code,"operator":"in","value":["007"]}]);
        let save=json!({"projectId":p,"registerId":t,"viewId":Uuid::new_v4().to_string(),"name":"Trips",
            "settings":{"query":"","direction":"asc","sortColumnId":"","columns":[{"id":code}],"filters":q["filters"]}});
        assert!(crate::dispatch(c,"register.view.save",&save).unwrap_err().to_string().contains("only available in a query"));
        q["columnNames"]=json!(["Number"]);
        assert!(query(c,&q).is_err());
        Ok(())
    }

    #[test]
    fn register_pages_reject_changed_membership_at_the_same_row_count() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=crate::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let uid=||Uuid::new_v4().to_string();
        let (t,state)=(uid(),uid());
        crate::dispatch(c,"register.create",&json!({"projectId":p,"registerId":t,"name":"Trips"}))?;
        crate::dispatch(c,"register.column.add",&json!({"projectId":p,"registerId":t,
            "columnId":state,"name":"Open","kind":"Boolean","revision":"1"}))?;
        let rows=[uid(),uid(),uid(),uid(),uid()];
        for (i,row) in rows.iter().enumerate() {
            crate::dispatch(c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row}))?;
            crate::dispatch(c,"register.cell.set",&json!({"projectId":p,"registerId":t,"rowId":row,
                "columnId":state,"value":i<4,"revision":"0"}))?;
        }
        let mut query=json!({"projectId":p,"registerId":t,"columnIds":[state],"limit":2,
            "filters":[{"columnId":state,"operator":"eq","value":true}]});
        let read=|c:&mut Connection,q:&Value|dispatch(c,"shared.register.query",q);
        let first=read(c,&query)?;
        assert!(first["dataVersion"].is_string());
        query["offset"]=first["nextOffset"].clone();
        query["dataVersion"]=first["dataVersion"].clone();
        let last=read(c,&query)?;
        assert_eq!(last["items"][0]["rowId"],rows[2]);
        assert!(last.get("dataVersion").is_none());
        let mut swap=json!({"projectId":p,"registerId":t,"edits":[
            {"columnId":state,"rowId":rows[0],"revision":"1","value":false},
            {"columnId":state,"rowId":rows[4],"revision":"8","value":true}]});
        assert!(dispatch(c,"shared.register.set",&swap).is_err());
        assert_eq!(read(c,&query)?,last);
        swap["edits"][1]["revision"]=json!("1");
        dispatch(c,"shared.register.set",&swap)?;
        assert!(read(c,&query).unwrap_err().to_string().contains("Restart"));
        query["dataVersion"]=Value::Null;
        let legacy=read(c,&query)?;
        assert_eq!(legacy["totalRows"],first["totalRows"]);
        assert_eq!(legacy["items"][0]["rowId"],rows[3]);
        query["offset"]=json!(0);
        let fresh=read(c,&query)?;
        assert_ne!(fresh["dataVersion"],first["dataVersion"]);
        assert_eq!(fresh["items"][0]["rowId"],rows[1]);
        query["limit"]=json!(5);
        assert!(read(c,&query)?.get("dataVersion").is_none());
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
        assert!(page["dataVersion"].is_string());
        next["dataVersion"]=page["dataVersion"].clone();
        let last=dispatch(c,"shared.register.query",&next).unwrap();
        assert_eq!(last["columnIds"],json!([columns[0]]));
        assert!(last["nextColumnOffset"].is_null());
        for t in [&other,&register] {
            crate::dispatch(c,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":Uuid::new_v4().to_string()})).unwrap();
            let result=dispatch(c,"shared.register.query",&next);
            if t==&other { assert_eq!(result.unwrap(),last); }
            else { assert!(result.unwrap_err().to_string().contains("Restart")); }
        }
        next["dataVersion"]=dispatch(c,"shared.register.query",&named).unwrap()["dataVersion"].clone();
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
        let mut unscoped=json!({"projectId":p,"registerId":register});
        for ids in [Value::Null,json!([]),json!(vec![&code;9])] {
            unscoped["columnIds"]=ids;
            let error=dispatch(c,"shared.register.query",&unscoped).unwrap_err();
            assert!(error.to_string().contains("shared_register_info"));
        }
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
        let mut by_name=json!({"projectId":p,"registerId":register,
            "columnNames":["payload","CODE","Code"],"budgetBytes":1900});
        let direct=dispatch(c,"shared.register.query",&by_name).unwrap();
        assert_eq!(direct["items"],full["items"]);
        assert_eq!(direct["columnNames"],json!(["Payload","Code"]));
        assert_eq!(direct["columnIds"],json!([payload,code]));
        assert!(fits(&direct,1900).unwrap());
        for key in ["columnIds","viewId","viewName"] {
            let mut mixed=by_name.clone();
            mixed[key]=if key=="columnIds"{json!([code])}else{json!("unknown")};
            assert!(dispatch(c,"shared.register.query",&mixed).is_err());
        }
        by_name["columnNames"]=json!(["Code","misspelled"]);
        assert!(dispatch(c,"shared.register.query",&by_name).unwrap_err().to_string().contains("shared_register_info"));
        let ambiguous=json!([{"name":"Code"},{"name":"CODE"}]);
        assert!(named_columns(ambiguous.as_array().unwrap(),&json!(["code"])).is_err());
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

    #[test]
    fn register_pins_reject_divergent_cells_and_roll_back_the_whole_batch() -> Result<()> {
        let mut north = init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(&mut north,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let uid = || Uuid::new_v4().to_string();
        let (t,row,route,seats) = (uid(),uid(),uid(),uid());
        crate::dispatch(&mut north,"register.create",&json!({"projectId":p,"registerId":t,"name":"Trips"}))?;
        for (i,col) in [&route,&seats].into_iter().enumerate() {
            crate::dispatch(&mut north,"register.column.add",&json!({"projectId":p,"registerId":t,
                "columnId":col,"name":col,"kind":"Text","revision":(i+1).to_string()}))?;
        }
        crate::dispatch(&mut north,"register.row.add",&json!({"projectId":p,"registerId":t,"rowId":row}))?;
        let dir = tempfile::tempdir()?;
        let copy = dir.path().join("south.db");
        north.execute("VACUUM INTO ?1",[copy.to_str().unwrap()])?;
        let mut south = init(Connection::open(copy)?)?;
        let mut cell = json!({"projectId":p,"registerId":t,"rowId":row,"columnId":route,
            "trackRevisions":true,"budgetBytes":1024});
        let mut edit = cell.clone();
        edit["revision"] = json!("0");
        let prefix = "same preview ".repeat(120);
        for (db,end) in [(&mut north,"North"),(&mut south,"South")] {
            edit["value"] = json!(format!("{prefix}{end}"));
            dispatch(db,"shared.register.set",&edit)?;
        }
        let query = json!({"projectId":p,"registerId":t,"trackRevisions":true,
            "columnIds":[route,seats],"budgetBytes":1024});
        let page = dispatch(&mut north,"shared.register.query",&query)?;
        let cells = &page["items"][0]["cells"];
        assert_eq!(cells[&route]["detailOnRequest"],true);
        let first = dispatch(&mut north,"shared.register.cell",&cell)?;
        assert!(first["nextOffset"].is_number());
        let pin = &cells[&route]["revisionPin"];
        assert_eq!(first["revisionPin"],*pin);
        let mut next = cell.clone();
        next["bodyOffset"] = first["nextOffset"].clone();
        next["revision"] = json!("1");
        next["revisionPin"] = pin.clone();
        assert!(dispatch(&mut north,"shared.register.cell",&next).is_ok());
        assert!(dispatch(&mut south,"shared.register.cell",&next).is_err());
        edit["revision"] = json!("1");
        edit["revisionPin"] = pin.clone();
        edit["value"] = json!("stale");
        assert!(dispatch(&mut south,"shared.register.set",&edit).is_err());
        let mut batch = json!({"projectId":p,"registerId":t,"trackRevisions":true,"edits":[
            {"rowId":row,"columnId":seats,"revision":"0","revisionPin":cells[&seats]["revisionPin"],"value":"26"},
            edit]});
        let error = dispatch(&mut south,"shared.register.set",&batch).unwrap_err();
        assert!(error.to_string().contains("Edit 2"),"{error}");
        let restored = dispatch(&mut south,"shared.register.query",&query)?;
        let untouched = &restored["items"][0]["cells"];
        assert_eq!(untouched[&seats]["revision"],"0");
        assert_eq!(untouched[&route]["value"],cells[&route]["value"]);
        assert_ne!(untouched[&route]["revisionPin"],*pin);
        let fresh = dispatch(&mut south,"shared.register.cell",&cell)?;
        batch["edits"][1]["revisionPin"] = fresh["revisionPin"].clone();
        batch["edits"][1]["value"] = json!("South revised");
        let receipt = dispatch(&mut south,"shared.register.set",&batch)?;
        assert_eq!(receipt["revisions"],json!(["1","2"]));
        cell["revision"] = json!("2");
        cell["revisionPin"] = receipt["revisionPins"][1]["revisionPin"].clone();
        assert!(cell["revisionPin"].is_string());
        assert_eq!(dispatch(&mut south,"shared.register.cell",&cell)?["value"],"South revised");
        Ok(())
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
