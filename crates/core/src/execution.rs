//! Optional project plan. The work register and chat events remain authoritative.
use super::*;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
mod completion;
mod delivery;
mod planning;
mod selection;
#[cfg(test)]
mod tests;
mod views;
pub(super) fn export(c: &Connection, p: &str, out: &mut impl Write) -> Result<()> {
    let mut q=c.prepare("SELECT kind,data FROM execution_records WHERE project_id=? AND kind!='claim' ORDER BY kind,id")?;
    let mut rows = q.query([p])?;
    let mut any = false;
    while let Some(row) = rows.next()? {
        if !any {
            write!(out, ",\"projectPlan\":[")?;
            any = true;
        } else {
            write!(out, ",")?;
        }
        let data: Value = serde_json::from_str(row.get_ref(1)?.as_str()?)?;
        serde_json::to_writer(
            &mut *out,
            &json!({"entity":row.get::<_,String>(0)?,"record":data}),
        )?;
    }
    if any {
        write!(out, "]")?;
    }
    Ok(())
}
pub(super) fn validate(c: &Connection, p: &str) -> Result<()> {
    let mut st = State::load(c, p)?;
    if st.plan.is_null() {
        ensure!(
            st.works.is_empty() && st.claims.is_empty(),
            "Missing project plan"
        );
        return Ok(());
    }
    ensure!(st.plan["projectId"] == p, "Plan belongs to another project");
    for (id, claim) in &st.claims {
        ensure!(
            st.works.contains_key(id) && claim["id"] == *id,
            "Invalid claim reference"
        );
    }
    let old = st.clone();
    planning::refresh(&mut st, &old)?;
    Graph::new(&st)?;
    Ok(())
}
use selection::Graph;

/// A read-only handoff uses exactly the same eligibility calculation as next_work.
pub(super) fn orientation(c:&Connection,p:&str)->Result<(Value,HashMap<String,Value>)>{
    let state=State::load(c,p)?;
    if state.plan.is_null(){return Ok((json!({"kind":"no_plan"}),HashMap::new()));}
    let access=Access::new(c,p,&json!({"_access":{"role":"reader"}}))?;
    let graph=Graph::new(&state)?;
    Ok((json!({"goal":context::clip(text(&state.plan["productGoal"]),512),
     "scopeRevision":state.plan["scopeRevision"],"scopeState":state.plan["scopeState"],"planRevision":state.plan["planRevision"],
     "completion":graph.counts,"next":graph.hint(&state,&access),"states":graph.states,
     "claims":state.claims.keys().collect::<Vec<_>>()}),completion::evaluate(&state)))
}

type Rows = HashMap<String, Value>;
#[derive(Default, Clone)]
struct State {
    plan: Value,
    outcomes: Rows,
    criteria: Rows,
    increments: Rows,
    works: Rows,
    edges: Rows,
    candidates: Rows,
    evidence: Rows,
    claims: Rows,
    results: Rows,
    records: Rows,
}
pub(super) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch(
        "CREATE UNIQUE INDEX work_scoped_id ON work_items(project_id,id);
    CREATE TABLE execution_records(
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, id TEXT NOT NULL, work_id TEXT,
      data TEXT NOT NULL CHECK(json_valid(data)),
      PRIMARY KEY(project_id,kind,id),
      FOREIGN KEY(project_id,work_id) REFERENCES work_items(project_id,id)
    ) WITHOUT ROWID;
    CREATE INDEX execution_work ON execution_records(project_id,work_id,kind);
    PRAGMA user_version=26;",
    )?;
    tx.commit()?;
    Ok(())
}
fn uid() -> String {
    Uuid::new_v4().to_string()
}
fn hash(v: &Value) -> String {
    format!("{:x}", Sha256::digest(v.to_string()))[..32].to_owned()
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
fn list(v: &Value) -> impl Iterator<Item = &str> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str)
}
fn bump(v: &mut Value) {
    *v = json!((text(v).parse::<u64>().unwrap_or(0) + 1).to_string())
}
fn active(v: &Value) -> bool {
    v.is_object() && v["retired"] != true
}
fn time(c: &Connection) -> Result<String> {
    Ok(c.query_row(&format!("SELECT {NOW}"), [], |r| r.get(0))?)
}
pub(super) fn project_ref(c: &Connection, p: &str) -> Result<String> {
    let epoch: String = c.query_row("SELECT hex(ai_epoch) FROM projects WHERE id=?", [p], |r| {
        r.get(0)
    })?;
    Ok(format!("{p}.{epoch}"))
}
struct Access {
    actor: String,
    project: String,
    epoch: String,
    slot: Option<Value>,
    write: bool,
}
impl Access {
    fn new(c: &Connection, p: &str, a: &Value) -> Result<Self> {
        let grant = &a["_access"];
        let role = if grant.is_null() {
            "desktop"
        } else {
            s(grant, "role")?
        };
        let slot = if role == "worker" {
            Some(collaboration::bound_slot(
                c,
                p,
                id(grant, "slotId")?,
                id(grant, "conversationId")?,
            )?)
        } else {
            None
        };
        let actor = if let Some(row) = &slot {
            format!(
                "worker/{}/{}",
                text(&row["id"]),
                text(&row["conversationId"])
            )
        } else {
            format!("{role}/{}", text(&grant["transport"]))
        };
        Ok(Self {
            actor,
            project: p.into(),
            epoch: project_ref(c, p)?,
            slot,
            write: matches!(role, "direction" | "desktop" | "worker"),
        })
    }
    fn sees(&self, st: &State, w: &str) -> bool {
        self.slot.as_ref().is_none_or(|slot| {
            st.claims.get(w).is_some_and(|c| {
                c["slotId"] == slot["id"]
                    && c["assignmentId"] == slot["assignmentId"]
                    && c["conversationId"] == slot["conversationId"]
                    && c["epoch"] == self.epoch
            })
        })
    }
}
fn store(c: &Connection, p: &str, kind: &str, key: &str, v: &Value) -> Result<()> {
    let w = match kind {
        "work" | "claim" => Some(key),
        "result" => v["workId"].as_str(),
        _ => None,
    };
    c.prepare_cached("INSERT INTO execution_records VALUES(?,?,?,?,?) ON CONFLICT(project_id,kind,id) DO UPDATE SET data=excluded.data")?.execute(params![p,kind,key,w,v.to_string()])?;
    Ok(())
}
impl State {
    fn load(c: &Connection, p: &str) -> Result<Self> {
        let mut st = Self::default();
        let mut q=c.prepare_cached("SELECT kind,id,data FROM execution_records WHERE project_id=? AND kind NOT IN ('history','result')")?;
        let mut rows = q.query([p])?;
        while let Some(row) = rows.next()? {
            let k: String = row.get(0)?;
            let key: String = row.get(1)?;
            let v: Value = serde_json::from_str(row.get_ref(2)?.as_str()?)?;
            let map = match k.as_str() {
                "plan" => {
                    st.plan = v;
                    continue;
                }
                "outcome" => &mut st.outcomes,
                "criterion" => &mut st.criteria,
                "increment" => &mut st.increments,
                "work" => &mut st.works,
                "dependency" => &mut st.edges,
                "claim" => &mut st.claims,
                "candidate" => &mut st.candidates,
                "evidence" => &mut st.evidence,
                _ => bail!("Unknown plan record"),
            };
            map.insert(key, v);
        }
        if st.works.is_empty() {
            return Ok(st);
        }
        let mut q = c.prepare_cached("SELECT * FROM work_items WHERE project_id=?")?;
        for row in q.query_map([p], collaboration::work_row)? {
            let w = row?;
            if st.works.contains_key(text(&w["id"])) {
                st.records.insert(s(&w, "id")?.to_owned(), w);
            }
        }
        ensure!(
            st.records.len() == st.works.len(),
            "Plan references missing Work"
        );
        let mut q=c.prepare_cached("SELECT w.id,r.data FROM execution_records w JOIN execution_records r ON r.project_id=w.project_id AND r.kind='result' AND r.id=json_extract(w.data,'$.lastResultId') WHERE w.project_id=? AND w.kind='work'")?;
        let mut rows = q.query([p])?;
        while let Some(r) = rows.next()? {
            st.results
                .insert(r.get(0)?, serde_json::from_str(r.get_ref(1)?.as_str()?)?);
        }
        Ok(st)
    }
    fn save(&self, c: &Connection, p: &str, old: &Self) -> Result<()> {
        if self.plan != old.plan {
            store(c, p, "plan", "current", &self.plan)?;
        }
        for (kind, map, prior) in [
            ("work", &self.works, &old.works),
            ("outcome", &self.outcomes, &old.outcomes),
            ("criterion", &self.criteria, &old.criteria),
            ("increment", &self.increments, &old.increments),
            ("dependency", &self.edges, &old.edges),
            ("claim", &self.claims, &old.claims),
            ("candidate", &self.candidates, &old.candidates),
            ("evidence", &self.evidence, &old.evidence),
        ] {
            for (k, v) in map {
                if Some(v) != prior.get(k) {
                    store(c, p, kind, k, v)?;
                }
            }
            for k in prior.keys().filter(|k| !map.contains_key(*k)) {
                c.execute(
                    "DELETE FROM execution_records WHERE project_id=? AND kind=? AND id=?",
                    params![p, kind, k],
                )?;
            }
        }
        Ok(())
    }
}
pub(super) fn review(tx:&Transaction,p:&str,ops:&[Value])->Result<()> {
    let access=Access::new(tx,p,&Value::Null)?;
    let mut state=State::load(tx,p)?;
    for batch in ops.chunks(32) {
        let old=state.clone();
        let args=json!({"operations":batch,"expectedScopeRevision":old.plan["scopeRevision"],"requestId":Uuid::new_v4().to_string()});
        planning::update(tx,&mut state,&access,&args)?;
        state.save(tx,p,&old)?;
        log(tx,p,s(&state.plan,"id")?,"execution.update",s(&state.plan,"planRevision")?)?;
    }
    Ok(())
}
pub(super) fn dispatch(c: &mut Connection, m: &str, a: &Value) -> Result<Value> {
    let p = id(a, "projectId")?;
    let write = match m {
        "execution.status" => false,
        "execution.next" => matches!(text(&a["mode"]), "take"),
        "execution.result" | "execution.update" => true,
        _ => bail!("Unknown plan operation"),
    };
    let tx = c.transaction_with_behavior(if write {
        rusqlite::TransactionBehavior::Immediate
    } else {
        rusqlite::TransactionBehavior::Deferred
    })?;
    let access = Access::new(&tx, p, a)?;
    let b = context::budget(a);
    let mut st = State::load(&tx, p)?;
    let mut intent = a.clone();
    let mut key = String::new();
    if write {
        ensure!(
            access.write && (m != "execution.update" || access.slot.is_none()),
            "Plan write access denied"
        );
        ensure!(
            a["projectRef"] == access.epoch,
            "Project changed; refresh project_status"
        );
        intent.as_object_mut().unwrap().remove("budgetBytes");
        key = hash(&json!([access.actor, access.epoch, id(a, "requestId")?]));
        let previous:Option<(String,String,String)>=tx.query_row("SELECT method,arguments,response FROM collaboration_requests WHERE project_id=? AND request_id=?",params![p,key],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
        if let Some((method, args, response)) = previous {
            ensure!(
                method == m && args == hash(&intent),
                "Request ID reused with different arguments"
            );
            let mut receipt: Value = serde_json::from_str(&response)?;
            if access.slot.is_some() {
                ensure!(
                    receipt["assignmentId"] == access.slot.as_ref().unwrap()["assignmentId"]
                        && !receipt["assignmentId"].is_null(),
                    "Assignment ended"
                )
            }
            receipt["replayed"] = json!(true);
            if let Some(w) = receipt["workId"].as_str() {
                if receipt["claimId"].is_string()
                    && st
                        .claims
                        .get(w)
                        .is_none_or(|claim| claim["claimId"] != receipt["claimId"])
                {
                    receipt = json!({"historical":true,"replayed":true,"claimActive":false,"workId":w,"projectRef":access.epoch});
                }
            }
            return context::bounded(receipt, b);
        }
    }
    if st.plan.is_null() && m != "execution.update" {
        return context::bounded(
            json!({"kind":"no_plan","action":"plan","projectRef":access.epoch}),
            b,
        );
    }
    let old = write.then(|| st.clone());
    let mut reply = match m {
        "execution.update" => planning::update(&tx, &mut st, &access, a)?,
        "execution.next" => delivery::next(&tx, &mut st, &access, a)?,
        "execution.result" => delivery::result(&tx, &mut st, &access, a)?,
        _ => views::status(&tx, &st, &access, a)?,
    };
    reply["projectRef"] = json!(access.epoch);
    if let Some(slot) = &access.slot {
        reply["assignmentId"] = slot["assignmentId"].clone();
    }
    let reply = views::fit(reply, b)?;
    if let Some(old) = old {
        st.save(&tx, p, &old)?;
        tx.execute(
            "INSERT INTO collaboration_requests VALUES(?,?,?,?,?)",
            params![p, key, m, hash(&intent), reply.to_string()],
        )?;
        log(&tx, p, s(&st.plan, "id")?, m, s(&st.plan, "planRevision")?)?;
    }
    tx.commit()?;
    Ok(reply)
}
pub(super) fn legacy(tx: &Transaction, p: &str, m: &str, a: &Value, value: &Value) -> Result<()> {
    if !matches!(
        m,
        "work.save" | "chat.reserve" | "chat.finish" | "chat.interrupt" | "chat.handoff"
    ) {
        return Ok(());
    }
    let mut st = State::load(tx, p)?;
    if st.plan.is_null() {
        return Ok(());
    }
    let old = st.clone();
    delivery::legacy(tx, &mut st, p, m, a, value)?;
    st.save(tx, p, &old)
}
