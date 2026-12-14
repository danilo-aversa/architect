use super::*;

fn make_claim(
    st: &State,
    g: &Graph,
    w: &str,
    epoch: &str,
    actor: &str,
    slot: Option<&Value>,
    now: &str,
) -> Value {
    let row = &st.records[w];
    let link = &st.works[w];
    let basis: BTreeMap<_, _> = list(&link["criterionIds"])
        .map(|k| {
            (
                k,
                json!([
                    st.criteria[k]["revision"],
                    st.criteria[k]["impactGeneration"],
                    st.outcomes[text(&st.criteria[k]["outcomeId"])]["disposition"]
                ]),
            )
        })
        .collect();
    let mut claim = json!({"id":w,"claimId":uid(),"epoch":epoch,"actor":actor,"at":now,"workRevision":row["revision"],
      "workBasisRevision":link["workBasisRevision"],"dependencyBasis":g.basis[w],"inputs":g.inputs[w],"criteria":basis,
      "nextAction":row["nextAction"],"status":row["status"]});
    if let Some(slot) = slot {
        claim["slotId"] = slot["id"].clone();
        claim["assignmentId"] = slot["assignmentId"].clone();
        claim["conversationId"] = slot["conversationId"].clone();
    }
    claim
}
fn owned(st: &State, x: &Access, w: &str, a: &Value) -> Result<Value> {
    let claim = st.claims.get(w).context("No active claim")?;
    ensure!(claim["epoch"] == x.epoch, "Recover claim after restore");
    ensure!(
        if x.slot.is_some() {
            x.sees(st, w)
        } else {
            claim["actor"] == x.actor && claim["claimId"] == a["claimId"]
        },
        "Explicit claim or live assignment required"
    );
    Ok(claim.clone())
}
fn chat(tx: &Transaction, p: &str, slot: &Value, method: &str, mut args: Value) -> Result<Value> {
    for k in ["id", "conversationId", "revision"] {
        args[k] = slot[k].clone();
    }
    collaboration::chat_action(tx, p, method, &args)
}
pub(super) fn attach_existing(
    tx: &Transaction,
    st: &mut State,
    x: &Access,
    old: &State,
) -> Result<()> {
    let mut slots=tx.prepare("SELECT s.id,s.assignment_id,s.conversation_id,e.payload FROM chat_slots s JOIN chat_events e ON s.assignment_id=e.id AND s.project_id=e.project_id WHERE s.project_id=?")?;
    let mut rows = slots.query([&x.project])?;
    let mut graph = None;
    while let Some(r) = rows.next()? {
        let slot = json!({"id":r.get::<_,String>(0)?,"assignmentId":r.get::<_,String>(1)?,"conversationId":r.get::<_,String>(2)?});
        let payload: Value = serde_json::from_str(r.get_ref(3)?.as_str()?)?;
        for w in list(&payload["workIds"]) {
            if st.works.get(w).is_none_or(|v| !active(v)) || old.works.get(w).is_some_and(active) {
                continue;
            }
            ensure!(
                !st.claims.contains_key(w),
                "Conflicting assignments; resolve this Work first"
            );
            if graph.is_none() {
                graph = Some(Graph::new(st)?);
            }
            let claim = make_claim(
                st,
                graph.as_ref().unwrap(),
                w,
                &x.epoch,
                "assignment",
                Some(&slot),
                &time(tx)?,
            );
            st.claims.insert(w.into(), claim);
        }
    }
    Ok(())
}
pub(super) fn legacy(
    tx: &Transaction,
    st: &mut State,
    p: &str,
    m: &str,
    a: &Value,
    v: &Value,
) -> Result<()> {
    let n = id(v, "id")?;
    if m == "work.save" {
        if st.works.contains_key(n) {
            let mut old = st.clone();
            if let Some(link) = st.works.get_mut(n) {
                old.records.get_mut(n).unwrap()["status"] = link["observedStatus"].clone();
                link["observedStatus"] = v["status"].clone();
            }
            planning::refresh(st, &old)?;
        }
    } else if m == "chat.reserve" {
        let g = Graph::new(st)?;
        for w in list(&a["workIds"]) {
            if st.works.get(w).is_none_or(|l| !active(l)) && !st.claims.contains_key(w) {
                continue;
            }
            ensure!(
                !st.claims.contains_key(w) && g.states[w] == "Ready",
                "Planned Work is not Ready or already assigned"
            );
            let claim = make_claim(
                st,
                &g,
                w,
                &project_ref(tx, p)?,
                "assignment",
                Some(v),
                &time(tx)?,
            );
            st.claims.insert(w.into(), claim);
        }
    } else if m == "chat.handoff" {
        for claim in st.claims.values_mut().filter(|c| c["slotId"] == n) {
            claim["conversationId"] = v["conversationId"].clone();
            claim["claimId"] = json!(uid());
        }
    } else {
        st.claims.retain(|_, claim| claim["slotId"] != n);
    }
    Ok(())
}
fn patch(
    tx: &Transaction,
    st: &mut State,
    x: &Access,
    w: &str,
    status: &str,
    next: &Value,
) -> Result<()> {
    let mut change = json!({"id":w,"revision":st.records[w]["revision"],"status":status});
    if next.is_string() {
        change["nextAction"] = next.clone();
    }
    let row = collaboration::work_save(tx, &x.project, &change)?;
    st.records.insert(w.into(), row);
    st.works.get_mut(w).unwrap()["observedStatus"] = json!(status);
    Ok(())
}
pub(super) fn recover(
    tx: &Transaction,
    st: &mut State,
    x: &Access,
    w: &str,
    k: &str,
    op: &Value,
) -> Result<()> {
    if k == "recoverClaim" {
        ensure!(
            st.claims.contains_key(w) || st.records[w]["status"] == "In progress",
            "No claim to recover"
        );
        if let Some(claim) = st.claims.remove(w) {
            if !op["claimId"].is_null() {
                ensure!(op["claimId"] == claim["claimId"], "Claim changed");
            }
            if let Some(slot) = claim["slotId"].as_str() {
                let row =
                    collaboration::bound_slot(tx, &x.project, slot, s(&claim, "conversationId")?)?;
                ensure!(
                    row["assignmentId"] == claim["assignmentId"],
                    "Assignment changed"
                );
                chat(
                    tx,
                    &x.project,
                    &row,
                    "chat.interrupt",
                    json!({"result":op["reason"],"links":"","nextAction":""}),
                )?;
                st.claims.retain(|_, c| c["slotId"] != slot);
            }
        }
        if st.records[w]["status"] == "In progress" {
            patch(tx, st, x, w, "Open", &Value::Null)?;
        }
    } else {
        let result = st.results.get(w).context("No blocked result")?;
        ensure!(
            matches!(text(&result["resultKind"]), "Blocked" | "Failed"),
            "No blocked result"
        );
        st.works.get_mut(w).unwrap()["resolved"] = result["id"].clone();
    }
    Ok(())
}
pub(super) fn next(tx: &Transaction, st: &mut State, x: &Access, a: &Value) -> Result<Value> {
    let mode = s(a, "mode")?;
    ensure!(
        matches!(mode, "resume" | "peek" | "take"),
        "Use peek, take or resume"
    );
    let g = Graph::new(st)?;
    let hint = g.hint(st, x);
    let mut w = text(&a["workId"]).to_owned();
    if mode == "resume" || a["claimId"].is_string() {
        if w.is_empty() {
            w = st
                .claims
                .iter()
                .filter(|(k, c)| {
                    if x.slot.is_some() {
                        x.sees(st, k)
                    } else {
                        c["claimId"] == a["claimId"]
                    }
                })
                .map(|(k, _)| k.clone())
                .min()
                .context("Specify an active claim")?;
        }
        let claim = owned(st, x, &w, a)?;
        return views::packet(tx, st, x, &g, &w, Some(&claim), a);
    }
    if g.counts["complete"] == true {
        return Ok(hint);
    }
    if w.is_empty() {
        if hint["kind"] != "Work" {
            return Ok(hint);
        }
        w = s(&hint, "workId")?.to_owned();
    }
    if !x.sees(st, &w) || !st.works.contains_key(&w) {
        return Ok(json!({"kind":"NoAccess","action":"no_access"}));
    }
    if g.states[&w] != "Ready" && !(x.slot.is_some() && g.states[&w] == "Active") {
        return Ok(
            json!({"kind":"Action","action":if st.claims.contains_key(&w){"active_elsewhere"}else{"inspect_or_plan"},"reason":g.states[&w],"alternative":hint}),
        );
    }
    if mode == "take" {
        if let Some(slot) = &x.slot {
            if slot["availability"] == "Reserved" {
                chat(tx, &x.project, slot, "chat.start", json!({}))?;
            }
        } else {
            ensure!(!st.claims.contains_key(&w), "Already claimed");
            patch(tx, st, x, &w, "In progress", &Value::Null)?;
            let claim = make_claim(st, &g, &w, &x.epoch, &x.actor, None, &time(tx)?);
            st.claims.insert(w.clone(), claim);
        }
    }
    let claim = if mode == "take" {
        Some(st.claims.get(&w).context("Claim unavailable")?.clone())
    } else {
        None
    };
    let mut packet = views::packet(tx, st, x, &g, &w, claim.as_ref(), a)?;
    if mode == "take" && x.slot.is_none() {
        packet["operationalState"] = json!("Active");
        packet.as_object_mut().unwrap().remove("needsReconcile");
    }
    Ok(packet)
}
fn finish_slot(
    tx: &Transaction,
    st: &mut State,
    x: &Access,
    a: &Value,
    work: &str,
    result_id: &str,
) -> Result<()> {
    let Some(slot) = &x.slot else { return Ok(()) };
    let another = st.claims.keys().any(|k| k != work && x.sees(st, k));
    if another && a["releaseAssignment"] != true {
        return Ok(());
    }
    let outcome = match text(&a["resultKind"]) {
        "Failed" => "Failed",
        "Interrupted" => "Interrupted",
        "Partial" | "Blocked" => "Partial",
        _ => "Completed",
    };
    chat(
        tx,
        &x.project,
        slot,
        "chat.finish",
        json!({"outcome":outcome,"result":format!("Work result {result_id}"),"nextAction":a["nextAction"].as_str().unwrap_or(""),"links":result_id}),
    )?;
    st.claims.retain(|_, c| c["slotId"] != slot["id"]);
    Ok(())
}
pub(super) fn result(tx: &Transaction, st: &mut State, x: &Access, a: &Value) -> Result<Value> {
    let kind = s(a, "resultKind")?;
    let now = time(tx)?;
    field(a, "summary", 2048, true)?;
    let id_result = id(a, "requestId")?;
    let mut stale = false;
    let mut changed = HashSet::new();
    let mut concurrent = HashSet::new();
    let mut allowed = HashSet::new();
    let mut work = String::new();
    let ev = a["evidence"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    ensure!(ev.len() <= 32, "Too many observations");
    if kind == "verification" {
        let cid = id(&a["subject"], "criterionId")?;
        ensure!(
            ev.iter().any(|e| e["criterionId"] == cid),
            "Supply evidence for this criterion"
        );
        if x.slot.is_some() {
            for (w, l) in &st.works {
                if x.sees(st, w) {
                    allowed.extend(list(&l["criterionIds"]).map(String::from));
                    if list(&l["criterionIds"]).any(|c| c == cid) {
                        work = w.clone();
                    }
                }
            }
            ensure!(!work.is_empty(), "Criterion not assigned");
        }
    } else {
        let w = id(&a["subject"], "workId")?;
        ensure!(
            x.sees(st, w) && st.works.contains_key(w),
            "Work unavailable"
        );
        work = w.into();
        let g = Graph::new(st)?;
        let link = &st.works[w];
        let row = &st.records[w];
        let recon = kind == "reconciliation";
        let claim = if recon {
            ensure!(
                x.slot.is_none()
                    && !st.claims.contains_key(w)
                    && !matches!(g.states[w], "Waiting" | "OutOfScope"),
                "Resolve claim or prerequisite first"
            );
            ensure!(
                !text(&a["resultBasis"]).is_empty()
                    || a["references"].as_array().is_some_and(|v| !v.is_empty()),
                "Supply reconciliation evidence"
            );
            make_claim(st, &g, w, &x.epoch, &x.actor, None, &now)
        } else {
            owned(st, x, w, a)?
        };
        ensure!(
            a["expectedWorkRevision"] == claim["workRevision"]
                && a["workBasisRevision"] == claim["workBasisRevision"]
                && a["dependencyBasis"] == claim["dependencyBasis"],
            "Review the original claim basis"
        );
        allowed.extend(claim["criteria"].as_object().unwrap().keys().cloned());
        stale = claim["workBasisRevision"] != link["workBasisRevision"]
            || claim["dependencyBasis"] != g.basis[w]
            || matches!(g.states[w], "Waiting" | "OutOfScope")
            || row["status"] != claim["status"]
            || row["nextAction"] != claim["nextAction"];
        for c in &allowed {
            stale |= claim["criteria"][c][0] != st.criteria[c]["revision"];
            stale |= claim["criteria"][c][2]
                != st.outcomes[text(&st.criteria[c]["outcomeId"])]["disposition"];
            if claim["criteria"][c][1] != st.criteria[c]["impactGeneration"] {
                concurrent.insert(c.clone());
            }
        }
        ensure!(
            matches!(
                kind,
                "Completed"
                    | "Partial"
                    | "Failed"
                    | "Interrupted"
                    | "Blocked"
                    | "checkpoint"
                    | "reconciliation"
            ),
            "Unknown result kind"
        );
        let done = kind == "Completed" || recon;
        if !done {
            field(a, "nextAction", 4096, true)?;
        }
        if kind == "Blocked" {
            field(&a["blocker"], "cause", 512, true)?;
            field(&a["blocker"], "resumeWhen", 512, true)?;
        }
        let output = a["outputBasis"]
            .as_str()
            .or(a["resultBasis"].as_str())
            .filter(|v| !v.trim().is_empty())
            .unwrap_or(id_result);
        let same = st
            .results
            .get(w)
            .is_some_and(|r| r["outputBasis"] == output);
        if !stale && !same && (done || kind == "Partial" || a["resultBasis"].is_string()) {
            changed = allowed.clone();
            for c in list(&a["affectedCriteria"]) {
                ensure!(
                    x.slot.is_none() || allowed.contains(c),
                    "Criterion outside assignment"
                );
                changed.insert(c.into());
            }
            for cid in &changed {
                completion::impact(st, cid)?;
            }
        }
        let mut r = json!({"id":id_result,"workId":w,"resultKind":if done{"Completed"}else{kind},"actor":x.actor,"at":now,"workBasisRevision":claim["workBasisRevision"],"dependencyBasis":claim["dependencyBasis"],"inputs":claim["inputs"],"stale":stale,"outputBasis":output,"assignmentId":claim["assignmentId"]});
        for key in [
            "summary",
            "nextAction",
            "references",
            "blocker",
            "resultBasis",
            "strategy",
            "followUpSuggestions",
        ] {
            if let Some(v) = a.get(key) {
                r[key] = v.clone();
            }
        }
        if kind != "checkpoint" {
            ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM execution_records WHERE project_id=? AND kind='result' AND id=?)",params![x.project,id_result],|r|r.get::<_,bool>(0))?,"Result already recorded");
            store(tx, &x.project, "result", id_result, &r)?;
        }
        if !stale {
            patch(
                tx,
                st,
                x,
                w,
                if done {
                    "Done"
                } else if kind == "checkpoint" {
                    "In progress"
                } else {
                    "Open"
                },
                &a["nextAction"],
            )?;
            if kind != "checkpoint" {
                st.works.get_mut(w).unwrap()["lastResultId"] = json!(id_result);
                st.results.insert(w.into(), r);
            } else {
                let c = st.claims.get_mut(w).unwrap();
                c["workRevision"] = st.records[w]["revision"].clone();
                c["status"] = json!("In progress");
                c["nextAction"] = a["nextAction"].clone();
                c["summary"] = a["summary"].clone();
                c["at"] = json!(now);
            }
        }
    }
    if !a["candidate"].is_null() {
        ensure!(
            x.slot.is_none() && !stale,
            "Candidate selection requires current Direction"
        );
        completion::candidate(st, &a["candidate"], &x.actor, &now)?;
    }
    for e in ev {
        let cid = id(e, "criterionId")?;
        ensure!(
            x.slot.is_none() || allowed.contains(cid),
            "Criterion not assigned"
        );
        completion::evidence(
            st,
            e,
            &x.actor,
            &now,
            changed.contains(cid) || stale && allowed.contains(cid),
            stale || concurrent.contains(cid),
        )?;
    }
    if !work.is_empty() && kind != "checkpoint" {
        let hold = x.slot.is_some()
            && kind == "Completed"
            && a["releaseAssignment"] == false
            && !stale
            && allowed
                .iter()
                .any(|c| completion::evaluate(st)[c]["covered"] != true);
        if !hold {
            st.claims.remove(&work);
            finish_slot(tx, st, x, a, &work, id_result)?;
        }
    }
    let graph = Graph::new(st)?;
    Ok(
        json!({"saved":true,"resultId":id_result,"stale":stale,"workRevision":st.records.get(&work).map(|w|&w["revision"]),"claimReleased":!work.is_empty()&&!st.claims.contains_key(&work),"evidenceIds":ev.iter().map(|v|&v["id"]).collect::<Vec<_>>(),"next":graph.hint(st,x)}),
    )
}
