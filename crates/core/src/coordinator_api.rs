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
pub(super) fn worker(c:&mut Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let slot=id(a,"slotId")?;let conv=id(a,"conversationId")?;
    collaboration::bound_slot(c,p,slot,conv)?;
    let method=s(a,"method")?;let params=a.get("params").ok_or_else(||anyhow!("Missing call parameters"))?;
    ensure!(params["projectId"]==p,"Project scope mismatch");
    match method{
        "coordinator.current"=>{
            let mut args=json!({"projectId":p,"id":slot});copy(params,&mut args,&["revision","field","bodyOffset","budgetBytes"]);
            shared::dispatch(c,"shared.chat.get",&args)
        },
        "context.task"=>{
            let mut args=params.clone();args["boundSlotId"]=json!(slot);discovery::task(c,&args)
        },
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
        collaboration::dispatch(&mut c,"chat.handoff",&json!({"projectId":p,"id":slot,"conversationId":conv,"revision":"4","requestId":uid(),"provider":"","link":"","note":"Successor"})).unwrap();
        assert!(worker(&mut c,&wrap("context.overview",json!({}))).is_err());
        assert!(worker(&mut c,&finish).is_err());
    }
}
