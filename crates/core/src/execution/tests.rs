use super::*;
struct Fixture {
    db: Connection,
    p: String,
    epoch: String,
    ids: Vec<String>,
    criterion: String,
}
impl Fixture {
    fn new() -> Result<Self> {
        let mut db = init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(&mut db, "project.create", &json!({"name":"Local notebook"}))?
            ["id"]
            .as_str()
            .unwrap()
            .to_string();
        let epoch = project_ref(&db, &p)?;
        let ids = vec![uid(), uid(), uid()];
        let criterion = uid();
        let outcome = uid();
        let mut ops = vec![
            json!({"op":"createPlan","id":uid(),"productGoal":"Keep notes","targetDescription":"Portable notebook"}),
            json!({"op":"putOutcome","id":outcome,"title":"Read after restart","disposition":"Included"}),
            json!({"op":"putCriterion","id":criterion,"outcomeId":outcome,"statement":"Read sample after restarting","verificationBasis":"Target","evidenceKind":"test"}),
            json!({"op":"adoptScope"}),
        ];
        for (i, w) in ids.iter().enumerate() {
            ops.push(json!({"op":"createWork","id":w,"title":(["Storage","Editor","Reopen"][i]),"objective":"Reopen sample","criterionIds":if i==2{vec![&criterion]}else{vec![]}}));
            if i > 0 {
                ops.push(json!({"op":"putDependency","id":uid(),"predecessorWorkId":ids[i-1],"successorWorkId":w,"rationale":"Uses upstream output"}));
            }
        }
        let mut f = Self {
            db,
            p,
            epoch,
            ids,
            criterion,
        };
        f.call("update", json!({"operations":ops}))?;
        Ok(f)
    }
    fn call(&mut self, method: &str, mut a: Value) -> Result<Value> {
        a["projectId"] = json!(self.p);
        a["projectRef"] = json!(self.epoch);
        if a["requestId"].is_null() {
            a["requestId"] = json!(uid())
        }
        dispatch(&mut self.db, &format!("execution.{method}"), &a)
    }
    fn take(&mut self) -> Result<Value> {
        self.call("next", json!({"mode":"take"}))
    }
    fn finish(&mut self, t: &Value, output: &str) -> Result<Value> {
        self.call("result",json!({"subject":{"workId":t["workId"]},"resultKind":"Completed","claimId":t["claimId"],"workBasisRevision":t["workBasisRevision"],"dependencyBasis":t["dependencyBasis"],"expectedWorkRevision":t["workRevision"],"summary":"Reopened exact note","resultBasis":output}))
    }
    fn edit(&mut self, index: usize, key: &str, v: &str) -> Result<()> {
        let w = &self.ids[index];
        let r = collaboration::work(&self.db, &self.p, w)?;
        collaboration::dispatch(
            &mut self.db,
            "work.save",
            &json!({"projectId":self.p,"requestId":uid(),"id":w,"revision":r["revision"],(key):v}),
        )?;
        Ok(())
    }
    fn state(&self, index: usize) -> Result<&'static str> {
        Ok(Graph::new(&State::load(&self.db, &self.p)?)?.states[&self.ids[index]])
    }
}
#[test]
fn upstream_output_controls_operational_completion() -> Result<()> {
    let mut f = Fixture::new()?;
    for i in 0..3 {
        let task = f.take()?;
        assert_eq!(task["workId"], f.ids[i]);
        f.finish(&task, "v1")?;
    }
    f.edit(0, "status", "Open")?;
    assert_eq!(f.state(2)?, "Waiting");
    let task = f.take()?;
    f.finish(&task, "v1")?;
    assert_eq!(f.state(2)?, "Completed");
    f.edit(0, "status", "Open")?;
    let task = f.take()?;
    f.finish(&task, "v2")?;
    assert_eq!(f.state(1)?, "NeedsReconcile");
    assert_eq!(f.state(2)?, "Waiting");
    let data = f.call("status", json!({"view":"work","ids":[f.ids[1]]}))?;
    let b = &data["items"][0];
    f.call("result",json!({"subject":{"workId":b["id"]},"resultKind":"reconciliation","summary":"Editor output unchanged","resultBasis":"v2","outputBasis":"v1","expectedWorkRevision":b["revision"],"dependencyBasis":b["dependencyBasis"],"workBasisRevision":b["workBasisRevision"]}))?;
    assert_eq!(f.state(2)?, "Completed");
    Ok(())
}
#[test]
fn restore_keeps_authored_truth_but_requires_explicit_recovery() -> Result<()> {
    let mut f = Fixture::new()?;
    let t = f.take()?;
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("notes.architect");
    project_package::export(&f.db, &f.p, &file, false)?;
    let mut peer = init(Connection::open_in_memory()?)?;
    project_package::import(&mut peer, &file)?;
    let st = State::load(&peer, &f.p)?;
    assert!(st.criteria.contains_key(&f.criterion));
    let p = &f.p;
    let epoch = project_ref(&peer, p)?;
    assert_ne!(epoch, f.epoch);
    let take = json!({"projectId":p,"projectRef":f.epoch,"mode":"take","requestId":uid()});
    assert!(dispatch(&mut peer, "execution.next", &take).is_err());
    let peek = dispatch(
        &mut peer,
        "execution.next",
        &json!({"projectId":p,"mode":"peek"}),
    )?;
    assert_eq!(peek["action"], "recover");
    dispatch(
        &mut peer,
        "execution.update",
        &json!({"projectId":p,"projectRef":epoch,"requestId":uid(),"operations":[{"op":"recoverClaim","id":t["workId"],"revision":t["workRevision"],"reason":"Restored independent copy"}]}),
    )?;
    let second = dispatch(
        &mut peer,
        "execution.next",
        &json!({"projectId":p,"projectRef":epoch,"mode":"take","requestId":uid()}),
    )?;
    assert_ne!(second["claimId"], t["claimId"]);
    Ok(())
}
#[test]
fn semantic_conflicts_keep_results_while_cosmetic_edits_survive() -> Result<()> {
    let mut f = Fixture::new()?;
    let t = f.take()?;
    f.edit(0, "title", "Changed label")?;
    assert_eq!(f.finish(&t, "v1")?["stale"], false);
    assert_eq!(
        collaboration::work(&f.db, &f.p, &f.ids[0])?["title"],
        "Changed label"
    );
    let second = f.take()?;
    f.edit(1, "objective", "Different requirement")?;
    assert_eq!(f.finish(&second, "v2")?["stale"], true);
    assert_ne!(f.state(1)?, "Completed");
    assert_ne!(f.state(2)?, "Ready");
    Ok(())
}
