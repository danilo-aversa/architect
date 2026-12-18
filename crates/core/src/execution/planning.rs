use super::*;

fn merge(mut row: Value, op: &Value, keys: &[&str]) -> Value {
    for k in keys {
        if let Some(v) = op.get(k) {
            row[*k] = v.clone()
        }
    }
    row
}
fn validate_refs(row: &Value, k: &str) -> Result<()> {
    if let Some(v) = row.get(k) {
        let array = v.as_array().context("Expected list of references")?;
        let mut unique = HashSet::new();
        ensure!(
            array.len() <= 128
                && array
                    .iter()
                    .all(|n| !text(n).is_empty() && text(n).len() <= 512 && unique.insert(text(n))),
            "Invalid or duplicate reference in {k}"
        );
    }
    Ok(())
}
fn check_revision(old: &Value, op: &Value, key: &str) -> Result<()> {
    ensure!(
        old["revision"] == op[key],
        "Stale {key}; reload {}",
        text(&op["id"])
    );
    Ok(())
}
fn put(st: &mut State, op: &Value, kind: &str) -> Result<bool> {
    let id = id(op, "id")?;
    let (rows, keys): (&mut Rows, &[&str]) = match kind {
        "Outcome" => (
            &mut st.outcomes,
            &[
                "title",
                "intent",
                "disposition",
                "order",
                "priority",
                "refs",
            ],
        ),
        "Criterion" => (
            &mut st.criteria,
            &[
                "outcomeId",
                "statement",
                "scope",
                "verificationBasis",
                "evidenceKind",
                "refs",
            ],
        ),
        "Increment" => (
            &mut st.increments,
            &["order", "title", "usableOutcome", "refs"],
        ),
        "Dependency" => (
            &mut st.edges,
            &["predecessorWorkId", "successorWorkId", "rationale"],
        ),
        _ => bail!("Unknown plan element"),
    };
    let old = rows.get(id).cloned().unwrap_or(Value::Null);
    check_revision(&old, op, "revision")?;
    let mut row = merge(
        if old.is_null() {
            json!({"id":id})
        } else {
            old.clone()
        },
        op,
        keys,
    );
    row["retired"] = json!(text(&op["op"]).starts_with("retire") || op["op"] == "removeDependency");
    ensure!(!old.is_null() || active(&row), "Missing element");
    validate_refs(&row, "refs")?;
    if let Some(order) = row.get("order") {
        ensure!(order.as_u64().is_some(), "Invalid order")
    }
    if kind == "Outcome" || kind == "Increment" {
        field(&row, "title", 512, true)?;
    }
    match kind {
        "Outcome" => {
            ensure!(
                matches!(
                    text(&row["disposition"]),
                    "Included" | "Deferred" | "Excluded" | "Unresolved"
                ),
                "Invalid disposition"
            );
            if row.get("intent").is_some() {
                field(&row, "intent", 2048, false)?;
            }
        }
        "Criterion" => {
            field(&row, "statement", 2048, true)?;
            if row.get("scope").is_some(){field(&row,"scope",512,false)?;}
            ensure!(
                matches!(text(&row["verificationBasis"]), "Increment" | "Target")
                    && matches!(text(&row["evidenceKind"]), "test" | "manual" | "artifact"),
                "Invalid verification basis or evidence kind"
            );
            if old.is_null() {
                row["impactGeneration"] = json!("1");
            }
        }
        "Increment" => {
            field(&row, "usableOutcome", 2048, true)?;
        }
        _ => {
            field(&row, "rationale", 1024, true)?;
        }
    }
    if row == old {
        return Ok(false);
    }
    bump(&mut row["revision"]);
    rows.insert(id.into(), row);
    Ok(true)
}
fn work(tx: &Transaction, st: &mut State, p: &str, op: &Value, kind: &str) -> Result<()> {
    let w = id(op, "id")?;
    let prior = st.works.get(w).cloned().unwrap_or(Value::Null);
    let attaching = matches!(kind, "createWork" | "attachWork");
    ensure!(
        attaching != active(&prior),
        "Work link already exists or missing"
    );
    let row = if kind == "createWork" {
        ensure!(op["revision"].is_null(), "Cannot create with revision");
        let fields = merge(
            json!({"id":w,"objective":"","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""}),
            op,
            &collaboration::WORK_FIELDS,
        );
        collaboration::work_save(tx, p, &fields)?
    } else {
        let record = collaboration::work(tx, p, w)?;
        check_revision(&record, op, "revision")?;
        if kind == "patchWork"
            && collaboration::WORK_FIELDS
                .iter()
                .any(|k| op.get(k).is_some())
        {
            collaboration::work_save(tx, p, op)?
        } else {
            record
        }
    };
    let keys = [
        "criterionIds",
        "outcomeIds",
        "incrementId",
        "workAcceptance",
        "order",
        "refs",
    ];
    if !attaching && (kind == "detachWork" || keys.iter().any(|k| op.get(k).is_some())) {
        check_revision(&prior, op, "linkRevision")?;
    }
    let mut link = merge(
        if prior.is_null() {
            json!({"id":w,"criterionIds":[],"outcomeIds":[],"workAcceptance":""})
        } else {
            prior.clone()
        },
        op,
        &keys,
    );
    link["retired"] = json!(kind == "detachWork");
    for key in ["criterionIds", "outcomeIds", "refs"] {
        validate_refs(&link, key)?;
    }
    field(&link, "workAcceptance", 2048, false)?;
    if link != prior {
        bump(&mut link["revision"]);
    }
    st.records.insert(w.into(), row);
    st.works.insert(w.into(), link);
    Ok(())
}
pub(super) fn refresh(st: &mut State, old: &State) -> Result<()> {
    let mut deps: HashMap<&str, Vec<&str>> = HashMap::new();
    for edge in st.edges.values().filter(|v| active(v)) {
        let a = s(edge, "predecessorWorkId")?;
        let b = s(edge, "successorWorkId")?;
        ensure!(
            st.works.contains_key(a) && st.works.contains_key(b),
            "Dependency outside plan"
        );
        deps.entry(b).or_default().push(a);
    }
    for (id, link) in &mut st.works {
        let row = &st.records[id];
        link["observedStatus"] = row["status"].clone();
        ensure!(
            link["incrementId"].is_null() || st.increments.contains_key(text(&link["incrementId"])),
            "Unknown increment"
        );
        ensure!(
            list(&link["criterionIds"]).all(|k| st.criteria.contains_key(k))
                && list(&link["outcomeIds"]).all(|k| st.outcomes.contains_key(k)),
            "Unknown scope reference"
        );
        let mut input = deps.remove(id.as_str()).unwrap_or_default();
        input.sort_unstable();
        ensure!(
            !input.windows(2).any(|p| p[0] == p[1]),
            "Duplicate dependency"
        );
        let mut ids = list(&link["criterionIds"]).collect::<Vec<_>>();
        ids.sort_unstable();
        let fingerprint = hash(&json!([
            row["objective"],
            link["workAcceptance"],
            ids,
            link["retired"],
            input
        ]));
        let before = old.records.get(id).unwrap_or(&Value::Null);
        let reopened = matches!(text(&before["status"]), "Done" | "Archived")
            && before["status"] != row["status"];
        if reopened || link["fingerprint"] != fingerprint {
            link["fingerprint"] = json!(fingerprint);
            bump(&mut link["workBasisRevision"]);
            link["resolved"] = Value::Null;
        }
    }
    for c in st.criteria.values() {
        ensure!(
            st.outcomes.contains_key(text(&c["outcomeId"])),
            "Unknown outcome"
        );
    }
    Ok(())
}
pub(super) fn update(tx: &Transaction, st: &mut State, x: &Access, a: &Value) -> Result<Value> {
    let ops = a["operations"].as_array().context("Supply operations")?;
    ensure!((1..=32).contains(&ops.len()), "Use 1–32 operations");
    let before = st.clone();
    let mut scope = false;
    let mut changes = vec![];
    let now = time(tx)?;
    for op in ops {
        let k = s(op, "op")?;
        let key = text(&op["id"]);
        ensure!(
            k == "createPlan" || !st.plan.is_null(),
            "Create a plan first"
        );
        let mut strategic = false;
        match k {
            "createPlan" => {
                ensure!(st.plan.is_null(), "Plan already exists");
                st.plan = merge(
                    json!({"id":id(op,"id")?,"projectId":x.project,"scopeState":"Draft","constraints":""}),
                    op,
                    &["productGoal", "targetDescription", "constraints"],
                );
                scope = true;
            }
            "updatePlan" | "adoptScope" => {
                if !op["id"].is_null() {
                    ensure!(op["id"] == st.plan["id"], "Unknown plan")
                }
                if !op["revision"].is_null() {
                    ensure!(op["revision"] == st.plan["planRevision"], "Plan changed")
                }
                let prior = st.plan.clone();
                if k == "adoptScope" {
                    st.plan["scopeState"] = json!("Active");
                } else {
                    st.plan = merge(
                        prior.clone(),
                        op,
                        &["productGoal", "targetDescription", "constraints"],
                    );
                }
                strategic = prior != st.plan && prior["scopeState"] == "Active";
                if prior["targetDescription"] != st.plan["targetDescription"] {
                    st.plan["candidateId"] = Value::Null;
                }
                scope |= prior != st.plan;
            }
            "putOutcome" | "retireOutcome" | "putCriterion" | "retireCriterion"
            | "putIncrement" | "retireIncrement" | "putDependency" | "removeDependency" => {
                let kind = k
                    .trim_start_matches("put")
                    .trim_start_matches("retire")
                    .trim_start_matches("remove");
                if put(st, op, kind)? && matches!(kind, "Criterion" | "Outcome") {
                    scope = true;
                    strategic = before.plan["scopeState"] == "Active";
                }
            }
            "createWork" | "attachWork" | "patchWork" | "detachWork" => {
                work(tx, st, &x.project, op, k)?
            }
            "setCandidate" => completion::candidate(st, &op["candidate"], &x.actor, &now)?,
            "invalidateCriterion" => {
                field(op, "reason", 1024, true)?;
                check_revision(
                    st.criteria.get(key).context("Unknown criterion")?,
                    op,
                    "revision",
                )?;
                completion::impact(st, key)?;
            }
            "setBlock" => {
                check_revision(st.records.get(key).context("Unknown Work")?,op,"revision")?;
                let row=&st.records[key];
                ensure!(!st.claims.contains_key(key)&&!matches!(text(&row["status"]),"Done"|"Archived"|"In progress"),"Block an open unclaimed task");
                let link=st.works.get_mut(key).context("Task outside plan")?;
                ensure!(active(link),"Task detached");
                check_revision(link,op,"linkRevision")?;
                let cause=field(op,"reason",512,true)?;
                let resume=field(op,"resumeWhen",512,true)?;
                let mut block=json!({"cause":cause,"resumeWhen":resume});
                for name in ["owner","scope","reference"]{
                    if op.get(name).is_some(){block[name]=json!(field(op,name,512,false)?);}
                }
                link["blocker"]=block;
                bump(&mut link["revision"]);
            }
            "resolveBlock" if st.works.get(key).is_some_and(|link|link["blocker"].is_object())=>{
                field(op,"reason",1024,true)?;
                check_revision(&st.records[key],op,"revision")?;
                let link=st.works.get_mut(key).unwrap();
                check_revision(link,op,"linkRevision")?;
                link.as_object_mut().unwrap().remove("blocker");
                bump(&mut link["revision"]);
            }
            "resolveBlock" | "recoverClaim" => {
                field(op, "reason", 1024, true)?;
                check_revision(st.records.get(key).context("Unknown Work")?, op, "revision")?;
                delivery::recover(tx, st, x, key, k, op)?;
            }
            _ => bail!("Unknown plan operation: {k}"),
        }
        if strategic {
            field(op, "reason", 1024, true).context("Explain this scope change")?;
        }
        if scope || matches!(k, "setBlock" | "recoverClaim" | "resolveBlock" | "invalidateCriterion") {
            store(
                tx,
                &x.project,
                "history",
                &uid(),
                &json!({"operation":op,"actor":x.actor,"at":now,"scopeRevision":before.plan["scopeRevision"]}),
            )?;
        }
        changes.push(if key.is_empty() {
            text(&st.plan["id"]).to_owned()
        } else {
            key.to_owned()
        });
    }
    field(&st.plan, "productGoal", 2048, true)?;
    field(&st.plan, "targetDescription", 2048, true)?;
    field(&st.plan, "constraints", 2048, false)?;
    if scope {
        ensure!(
            before.plan.is_null() || a["expectedScopeRevision"] == before.plan["scopeRevision"],
            "Scope changed; refresh project_status"
        );
        bump(&mut st.plan["scopeRevision"]);
    }
    bump(&mut st.plan["planRevision"]);
    refresh(st, &before)?;
    delivery::attach_existing(tx, st, x, &before)?;
    let graph = Graph::new(st)?;
    let revisions: Vec<_> = changes
        .iter()
        .map(|k| {
            if let Some(w) = st.records.get(k) {
                json!({"id":k,"revision":w["revision"],"linkRevision":st.works[k]["revision"]})
            } else {
                let revision = [&st.criteria, &st.outcomes, &st.increments, &st.edges]
                    .iter()
                    .find_map(|m| m.get(k))
                    .map(|r| &r["revision"])
                    .unwrap_or(&st.plan["planRevision"]);
                json!({"id":k,"revision":revision})
            }
        })
        .collect();
    Ok(
        json!({"saved":true,"changed":revisions,"scopeRevision":st.plan["scopeRevision"],"planRevision":st.plan["planRevision"],"next":graph.hint(st,x),"warnings":graph.warnings(st)}),
    )
}
