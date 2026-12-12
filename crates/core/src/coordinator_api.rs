//! Informational coordination mutations. The desktop grants a configured
//! actor capability, not a cryptographically verified ChatGPT conversation.
//! A worker call checks the live slot/conversation in the same core request.
use super::*;

fn receipt(v:&Value)->Value{
    json!({"saved":true,"id":v["id"],"revision":v["revision"],"conversationId":v["conversationId"],
      "availability":v["availability"],"assignmentId":v["assignmentId"],"deliveryId":v["deliveryId"]})
}
fn copy(a:&Value,out:&mut Value,keys:&[&str]){
    for key in keys{if let Some(v)=a.get(*key){out[*key]=v.clone();}}
}
pub(super) fn direction(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    let mut args=json!({"projectId":p,"requestId":id(a,"requestId")?,"id":id(a,"id")?});
    match m{
        "coordinator.reserve"=>{
            copy(a,&mut args,&["conversationId","revision","workIds","brief"]);
            let v=collaboration::dispatch(c,"chat.reserve",&args)?;Ok(receipt(&v))
        },
        "coordinator.work.save"=>{
            copy(a,&mut args,&["revision"]);
            for key in collaboration::WORK_FIELDS {
                if !a[key].is_null() { args[key]=a[key].clone(); }
            }
            let v=collaboration::dispatch(c,"work.save",&args)?;
            Ok(json!({"saved":true,"id":v["id"],"workId":v["workId"],"revision":v["revision"],"status":v["status"]}))
        },
        _=>bail!("Unknown direction operation")
    }
}
// A partial instruction can reverse its meaning. Supply the entire note or
// point to a revision-pinned field read on the bound worker's current_chat.
pub(super) fn show_handoff(note: Value, out: &mut Value, key: &str, budget: usize) -> Result<()> {
    let Some(text) = note.as_str() else { return Ok(()); };
    if text.len() <= 512 {
        out[key]["handoffNote"] = note;
        if context::fits(out,budget)? { return Ok(()); }
        out[key].as_object_mut().unwrap().remove("handoffNote");
    }
    out[key]["handoffNoteOnRequest"] = json!(true);
    if !context::fits(out,budget)? {
        out[key].as_object_mut().unwrap().remove("handoffNoteOnRequest");
    }
    Ok(())
}

pub(super) fn worker(c:&mut Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let slot=id(a,"slotId")?;let conv=id(a,"conversationId")?;
    let bound = collaboration::bound_slot(c,p,slot,conv)?;
    let method=s(a,"method")?;let params=a.get("params").ok_or_else(||anyhow!("Missing call parameters"))?;
    ensure!(params["projectId"]==p,"Project scope mismatch");
    match method{
        "coordinator.current"=>{
            let mut args=json!({"projectId":p,"id":slot});copy(params,&mut args,&["revision","field","bodyOffset","budgetBytes"]);
            if params["field"] == "handoffNote" {
                shared::check_revision(params,&bound)?;
                let meta = json!({"projectId":p,"id":slot,"revision":bound["revision"]});
                return shared::field_window(params,"handoffNote",&collaboration::handoff_note(c,&bound)?,meta);
            }
            let mut view = shared::collaboration(c,"shared.chat.get",&args,Some(&bound))?;
            // Only the host supplies the grant. It may have expired since connection.
            if params["field"].is_null() {
                let shared = a["repositoryScope"].as_str().is_some_and(|scope| {
                    repository::scope_is_current(p, scope)
                });
                view["repositoryShared"] = json!(shared);
                if !context::fits(&view, context::budget(&args))? {
                    view.as_object_mut().unwrap().remove("repositoryShared");
                }
            }
            Ok(view)
        },
        "context.task"=>discovery::task_for(c,params,Some(&bound)),
        "coordinator.assigned"=>{
            let mut args=params.clone();
            args["id"]=json!(collaboration::work_read_id(c,p,params,Some(slot))?);
            shared::dispatch(c,"shared.work.get",&args)
        },
        "coordinator.start"|"coordinator.deliver"=>{
            let mut args=json!({"projectId":p,"id":slot,"conversationId":conv,"requestId":id(params,"requestId")?});
            copy(params,&mut args,&["revision"]);
            if method=="coordinator.deliver"{copy(params,&mut args,&["outcome","result","nextAction","links"]);}
            let v=collaboration::dispatch(c,if method=="coordinator.start"{"chat.start"}else{"chat.finish"},&args)?;
            Ok(receipt(&v))
        },
        // Existing scopes have already been checked by LocalAccess. This
        // narrow allowlist prevents using the wrapper as a general core proxy.
        "context.overview"|"context.search"|"context.get"|"context.blocks.read"|"context.blocks.search"|"context.changes"|"context.create"|"context.update"|"context.unified"|"context.decision.links"|"context.rules"|
        "shared.work.list"|"shared.work.get"|"shared.chat.list"|"shared.chat.get"|
        "shared.register.info"|"shared.register.column"|"shared.register.query"|"shared.register.cell"|"shared.register.set"|
        "repository.shared.status"|"repository.shared.changes"|"repository.shared.search"|"repository.shared.read"|
        "architecture.shared.search"|"architecture.shared.get"|"architecture.shared.relations"|
        "architecture.shared.create"|"architecture.shared.update"|"architecture.shared.archive"|"architecture.shared.restore"|"architecture.shared.edge.create"|"architecture.shared.edge.update"|"architecture.shared.edge.archive"|"architecture.shared.edge.restore"|
        "document.shared.outline"|"document.shared.get"|"document.shared.blocks.read"|"document.shared.blocks.search"|"document.shared.update"|"document.shared.create"|"github.shared.status"|"github.shared.search"|"github.shared.get"=>super::dispatch(c,method,params),
        _=>bail!("Operation not available to worker grants")
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn uid()->String{Uuid::new_v4().to_string()}
    #[test]
    fn work_patch_retries_after_another_edit_without_replaying_it() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Handoff"})).unwrap()["id"].clone();
        let id=uid();
        let mut create=json!({"projectId":p,"id":id,"requestId":uid(),"title":"Upgrade","objective":"Keep all history","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":"evidence"});
        let save=|c:&mut Connection,a:&Value| direction(c,"coordinator.work.save",a);
        assert_eq!(save(&mut c,&create).unwrap()["revision"],"1");
        let patch=json!({"projectId":p,"id":id,"requestId":uid(),"revision":"1","nextAction":"Review"});
        let first=save(&mut c,&patch).unwrap();
        assert_eq!(first["revision"],"2");
        assert_eq!(save(&mut c,&json!({"projectId":p,"id":id,"requestId":uid(),"revision":"2","owner":"Successor"})).unwrap()["revision"],"3");
        assert_eq!(save(&mut c,&patch).unwrap(),first);
        let mut stale=patch.clone();stale["requestId"]=json!(uid());
        assert!(save(&mut c,&stale).is_err());
        let current=collaboration::dispatch(&mut c,"work.get",&json!({"projectId":p,"id":id})).unwrap();
        assert_eq!(current["objective"],create["objective"]);
        assert_eq!(current["links"],create["links"]);
        assert_eq!(current["owner"],"Successor");
        assert_eq!(current["nextAction"],"Review");
        create["id"]=json!(uid());create["requestId"]=json!(uid());create.as_object_mut().unwrap().remove("title");
        assert!(save(&mut c,&create).is_err());
    }
    #[test]
    fn workers_can_pick_from_a_full_assignment_with_a_small_chat_budget() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c,"project.create",&json!({"name":"Dispatch"}))?["id"].clone();
        let slot = uid();
        let created = collaboration::dispatch(c,"chat.create",&json!({"projectId":p,"requestId":uid(),
            "id":slot,"label":"Relay","role":"Night","area":"","provider":"","link":""}))?;
        let mut ids = Vec::new();
        let mut titles = Vec::new();
        for n in 0..16 {
            let id = uid();
            let title = format!("Train {n} → Zürich");
            direction(c,"coordinator.work.save",&json!({"projectId":p,"requestId":uid(),"id":id,
                "title":title,"status":"Open","objective":"","nextAction":"","owner":"","area":"",
                "priority":"Normal","links":""}))?;
            ids.push(id);
            titles.push(title);
        }
        let brief = "Check Train 15 first.";
        let mut state = direction(c,"coordinator.reserve",&json!({"projectId":p,"requestId":uid(),
            "id":slot,"conversationId":created["conversationId"],"revision":"1","workIds":ids,"brief":brief}))?;
        state = collaboration::dispatch(c,"chat.handoff",&json!({"projectId":p,"requestId":uid(),
            "id":slot,"conversationId":state["conversationId"],"revision":state["revision"],
            "note":"Use the east hall.","provider":"","link":""}))?;
        let read = |c: &mut Connection, b: usize| worker(c,&json!({"projectId":p,"slotId":slot,"repositoryScope":null,
            "conversationId":state["conversationId"],"method":"coordinator.current",
            "params":{"projectId":p,"budgetBytes":b,"repositoryShared":true}}));
        for b in [1024,1280,1536,1792,2048,2304,2560,3072,6144] {
            let r = read(c,b)?;
            assert!(context::fits(&r,b)?);
            if b == 6144 || r.get("repositoryShared").is_some() {
                assert_eq!(r["repositoryShared"], false);
            }
            assert_eq!(r["record"]["handoffNote"],"Use the east hall.", "budget {b}");
            if let Some(items) = r["record"]["linkedWorkIds"].as_array() {
                assert_eq!(items.len(),16);
                for (i,item) in items.iter().enumerate() {
                    assert_eq!(item["workId"],format!("W-{:04}",i+1));
                    if b == 2048 || b == 6144 || item.get("title").is_some() {
                        assert_eq!(item["title"],titles[i]);
                    }
                    if b == 6144 {
                        assert_eq!(item["id"],ids[i]);
                        assert_eq!(item["status"],"Open");
                    }
                }
            } else { assert!(b < 2048); }
            if b >= 2048 { assert_eq!(r["record"]["assignmentBriefExcerpt"],brief); }
        }
        let renamed = "駅 \"North\" ".repeat(23) + "terminal";
        direction(c,"coordinator.work.save",&json!({"projectId":p,"id":ids[0],"requestId":uid(),
            "revision":"1","title":renamed}))?;
        assert_eq!(read(c,6144)?["record"]["linkedWorkIds"][0]["title"],renamed);
        let general = shared::dispatch(c,"shared.chat.get",&json!({"projectId":p,"id":slot}))?;
        assert!(general["record"]["linkedWorkIds"][0].get("title").is_none());
        Ok(())
    }

    #[test]
    fn successor_reads_only_the_note_for_its_current_assignment() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(c, "project.create", &json!({"name":"Dispatch"}))?["id"].clone();
        let id = uid();
        let work = uid();
        direction(c, "coordinator.work.save", &json!({"projectId":p,"requestId":uid(),"id":work,
            "title":"Train 204","objective":"Boarding","status":"Open","nextAction":"","owner":"",
            "area":"","priority":"Normal","links":""}))?;
        let change = |c: &mut Connection, method: &str, prior: &Value, mut args: Value| {
            args["projectId"] = p.clone();
            args["id"] = json!(id);
            args["requestId"] = json!(uid());
            copy(prior, &mut args, &["conversationId","revision"]);
            collaboration::dispatch(c,method,&args)
        };
        let read = |c: &mut Connection, slot: &Value, method: &str, mut args: Value| {
            args["projectId"] = p.clone();
            worker(c, &json!({"projectId":p,"slotId":id,"conversationId":slot["conversationId"],
                "method":method,"params":args}))
        };
        let current = "coordinator.current";
        let initial = change(c,"chat.create",&Value::Null,json!({"label":"Night","role":"Travel","area":"","provider":"","link":""}))?;
        let reserve = json!({"workIds":[work],"brief":"Prepare the platform."});
        let assigned = change(c,"chat.reserve",&initial,reserve.clone())?;
        let request = json!({"id":"W-0001","grant":{},"budgetBytes":2048});
        let first = read(c,&assigned,"context.task",request.clone())?;
        assert!(first["chat"].get("handoffNote").is_none());
        let next = change(c,"chat.handoff",&assigned,json!({"provider":"","link":"","note":"Use the east hall."}))?;
        assert!(read(c,&assigned,current,json!({"field":"handoffNote"})).is_err());
        assert_eq!(read(c,&next,current,json!({}))?["record"]["handoffNote"], "Use the east hall.");
        let mut delta = request.clone();
        delta["knownPacketRevision"] = first["packetRevision"].clone();
        let changed = read(c,&next,"context.task",delta.clone())?;
        assert_eq!(changed["changed"]["chat"]["handoffNote"], "Use the east hall.");
        delta["knownPacketRevision"] = changed["packetRevision"].clone();
        assert_eq!(read(c,&next,"context.task",delta)?["unchanged"],true);
        let unbound = json!({"projectId":p,"id":work,"grant":{"collaboration":true},"boundSlotId":id});
        assert!(discovery::task(c,&unbound)?.get("chat").is_none());
        let general = json!({"projectId":p,"id":id});
        assert!(!shared::dispatch(c,"shared.chat.get",&general)?.to_string().contains("east hall"));
        assert!(shared::dispatch(c,"shared.chat.get",&json!({"projectId":p,"id":id,"field":"handoffNote"})).is_err());

        let note = "夜 🚆 \"depart\"\n".repeat(90) + "Check the last train.";
        let last = change(c,"chat.handoff",&next,json!({"provider":"","link":"","note":note}))?;
        assert!(read(c,&next,current,json!({})).is_err());
        let task = read(c,&last,"context.task",request.clone())?;
        assert_eq!(task["chat"]["handoffNoteOnRequest"],true);
        assert!(context::fits(&task,2048)?);
        assert!(!task.to_string().contains("east hall"));
        let mut args = json!({"field":"handoffNote","budgetBytes":430,"revision":last["revision"]});
        let mut full = String::new();
        loop {
            let page = read(c,&last,current,args.clone())?;
            assert!(context::fits(&page,430)?);
            assert_eq!(page["bodyOffset"],full.len());
            full.push_str(s(&page,"value")?);
            if page["nextOffset"].is_null() { break; }
            args["bodyOffset"] = page["nextOffset"].clone();
        }
        assert_eq!(full,note);
        let busy = change(c,"chat.start",&last,json!({}))?;
        assert!(read(c,&busy,current,args).is_err());
        let detail = json!({"field":"handoffNote"});
        assert_eq!(read(c,&busy,current,detail.clone())?["value"],note);
        let report = "The service is paused. ".repeat(14);
        let free = change(c,"chat.interrupt",&busy,json!({"result":report,"nextAction":"","links":""}))?;
        assert!(read(c,&free,current,detail.clone())?["value"].is_null());
        let finished = read(c,&free,current,json!({}))?;
        assert_eq!(finished["record"]["deliveryOutcome"],"Interrupted");
        assert!(finished["record"].get("deliveryForPreviousAssignment").is_none());
        let other = change(c,"chat.reserve",&free,reserve)?;
        assert!(read(c,&other,current,detail)?["value"].is_null());
        assert!(read(c,&other,"context.task",request)?["chat"].get("handoffNoteOnRequest").is_none());
        let rotated = change(c,"chat.handoff",&other,json!({"provider":"","link":"","note":"Use the west hall."}))?;
        let summary = read(c,&rotated,current,json!({}))?;
        let direction = shared::dispatch(c,"shared.chat.get",&general)?;
        for view in [&summary,&direction] {
            assert_eq!(view["record"]["deliveryForPreviousAssignment"],true);
            assert_eq!(view["record"]["deliveryOutcome"],"Interrupted");
            assert_eq!(view["record"]["assignmentId"],other["assignmentId"]);
            assert_eq!(view["record"]["deliveryId"],free["deliveryId"]);
            assert!(!view.to_string().contains(s(&busy,"assignmentId")?));
        }
        let compact = read(c,&rotated,current,json!({"budgetBytes":1200}))?;
        assert!(context::fits(&compact,1200)?);
        assert_eq!(compact["record"]["handoffNote"],"Use the west hall.");
        assert_eq!(compact["record"]["assignmentBriefExcerpt"],"Prepare the platform.");
        assert_eq!(compact["record"]["linkedWorkIds"][0]["workId"],"W-0001");
        assert_eq!(compact["record"]["deliveryForPreviousAssignment"],true);
        let prior = read(c,&rotated,current,json!({"revision":rotated["revision"],"field":"deliveryResult"}))?;
        assert_eq!(prior["deliveryForPreviousAssignment"],true);
        assert_eq!(prior["value"],report);
        Ok(())
    }

    #[test]fn direction_reserve_worker_delivery_idempotency_and_handoff_revocation(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_owned();
        let work=uid();let w=direction(&mut c,"coordinator.work.save",&json!({"projectId":p,"requestId":uid(),"id":work,"title":"Work","objective":"Implement","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""})).unwrap();
        assert_eq!(w["workId"],"W-0001");
        let slot=uid();let initial=collaboration::dispatch(&mut c,"chat.create",&json!({"projectId":p,"requestId":uid(),"id":slot,"label":"01","role":"Development","area":"","provider":"","link":""})).unwrap();let conv=initial["conversationId"].as_str().unwrap().to_owned();
        let reserve=json!({"projectId":p,"id":slot,"conversationId":conv,"requestId":uid(),"revision":"1","workIds":[work],"brief":"Implement"});
        let reserved=direction(&mut c,"coordinator.reserve",&reserve).unwrap();assert_eq!(reserved["availability"],"Reserved");
        assert_eq!(direction(&mut c,"coordinator.reserve",&reserve).unwrap(),reserved);
        let wrap=|method:&str,mut params:Value|{params["projectId"]=json!(p);json!({"projectId":p,"slotId":slot,"conversationId":conv,"method":method,"params":params})};
        let current=worker(&mut c,&wrap("coordinator.current",json!({}))).unwrap();assert_eq!(current["record"]["availability"],"Reserved");
        assert!(worker(&mut c,&wrap("coordinator.assigned",json!({"id":uid()}))).is_err());
        assert!(worker(&mut c,&wrap("context.task",json!({"id":uid(),"grant":{}}))).is_err());
        assert_eq!(worker(&mut c,&wrap("context.task",json!({"id":work,"grant":{},"budgetBytes":2048}))).unwrap()["chat"]["slotId"],slot);
        assert_eq!(worker(&mut c,&wrap("coordinator.assigned",json!({"id":work}))).unwrap()["record"]["title"],"Work");
        // The displayed project number reaches the same record; unknown and unassigned
        // numbers must be indistinguishable to this worker.
        let other=uid();
        direction(&mut c,"coordinator.work.save",&json!({"projectId":p,"requestId":uid(),"id":other,"title":"Other","objective":"Independent","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""})).unwrap();
        for method in ["coordinator.assigned","context.task"] {
            let call=|id:&str| wrap(method,json!({"id":id,"grant":{},"budgetBytes":2048}));
            assert_eq!(worker(&mut c,&call("W-0001")).unwrap(),worker(&mut c,&call(&work)).unwrap());
            assert_eq!(worker(&mut c,&call("W-0002")).unwrap_err().to_string(),worker(&mut c,&call("W-9999")).unwrap_err().to_string());
        }
        let links = |id:&str| wrap("context.task",json!({"id":id,"architectureOffset":0,"grant":{"architecture":true}}));
        assert_eq!(worker(&mut c,&links("W-0001")).unwrap()["workId"],"W-0001");
        assert_eq!(worker(&mut c,&links("W-0002")).unwrap_err().to_string(),worker(&mut c,&links("W-9999")).unwrap_err().to_string());
        let start=wrap("coordinator.start",json!({"requestId":uid(),"revision":"2"}));
        let started=worker(&mut c,&start).unwrap();assert_eq!(started["availability"],"Busy");assert_eq!(worker(&mut c,&start).unwrap(),started);
        let finish=wrap("coordinator.deliver",json!({"requestId":uid(),"revision":"3","outcome":"Partial","result":"One part complete","nextAction":"Finish later","links":""}));
        let finished=worker(&mut c,&finish).unwrap();assert_eq!(finished["availability"],"Free");assert_eq!(worker(&mut c,&finish).unwrap(),finished);
        assert!(worker(&mut c,&wrap("coordinator.reserve",json!({}))).is_err());
        let successor = collaboration::dispatch(&mut c,"chat.handoff",&json!({"projectId":p,"id":slot,"conversationId":conv,"revision":"4","requestId":uid(),"provider":"","link":"","note":"Successor"})).unwrap();
        assert!(worker(&mut c,&wrap("context.overview",json!({}))).is_err());
        assert!(worker(&mut c,&finish).is_err());
        let mut current = wrap("coordinator.current",json!({}));
        current["conversationId"] = successor["conversationId"].clone();
        assert_eq!(worker(&mut c,&current).unwrap()["record"]["handoffNote"],"Successor");
        let later = json!({"projectId":p,"id":slot,"conversationId":successor["conversationId"],
            "requestId":uid(),"revision":successor["revision"],"workIds":[work],"brief":"New shift"});
        direction(&mut c,"coordinator.reserve",&later).unwrap();
        assert!(worker(&mut c,&current).unwrap()["record"].get("handoffNote").is_none());
    }
}
