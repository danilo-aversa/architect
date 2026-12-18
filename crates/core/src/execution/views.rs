use super::*;
pub(super) fn fit(mut r: Value, b: usize) -> Result<Value> {
    for k in [
        "warnings",
        "next",
        "changed",
        "rules",
        "overlap",
        "criteria",
        "prerequisites",
        "objective",
        "nextAction",
        "workAcceptance",
        "latestResult",
        "title",
    ] {
        if context::fits(&r, b)? {
            return Ok(r);
        }
        if r.as_object_mut().unwrap().remove(k).is_some() {
            r["needsDetails"] = json!(true);
        }
    }
    context::bounded(r, b)
}
fn work(st: &State, g: &Graph, x: &Access, w: &str) -> Value {
    let mut row = st.records[w].clone();
    let link = &st.works[w];
    for key in [
        "criterionIds",
        "incrementId",
        "outcomeIds",
        "order",
        "workAcceptance",
        "workBasisRevision",
        "refs",
    ] {
        row[key] = link[key].clone();
    }
    row["linkRevision"] = link["revision"].clone();
    row["operationalState"] = json!(g.states[w]);
    row["dependencyBasis"] = json!(g.basis[w]);
    row["prerequisiteIds"] = json!(g
        .pred
        .get(w)
        .into_iter()
        .flatten()
        .filter(|k| x.sees(st, k))
        .collect::<Vec<_>>());
    row["claimActive"] = json!(st.claims.contains_key(w));
    if let Some(claim) = st.claims.get(w) {
        row["recoveryRequired"] = json!(claim["epoch"] != x.epoch);
        row["basisChanged"] = json!(
            claim["workBasisRevision"] != link["workBasisRevision"]
                || claim["dependencyBasis"] != g.basis[w]
        );
        row["claimedAt"] = claim["at"].clone();
    }
    if let Some(r) = st.results.get(w) {
        row["latestResult"] = r.clone();
        if g.states[w]=="Blocked"{row["blocker"] = r["blocker"].clone();}
    }
    if link["blocker"].is_object(){row["blocker"]=link["blocker"].clone();}
    row["prerequisitesReady"]=json!(g.pred.get(w).into_iter().flatten().all(|id|g.states.get(id)==Some(&"Completed")));
    row["scopeState"]=st.plan["scopeState"].clone();
    if x.slot.is_some() {
        for key in ["links", "refs", "outcomeIds", "incrementId", "latestResult"] {
            row.as_object_mut().unwrap().remove(key);
        }
    }
    row
}
pub(super) fn status(c: &Connection, st: &State, x: &Access, a: &Value) -> Result<Value> {
    let graph = Graph::new(st)?;
    let worker = x.slot.is_some();
    let view = a["view"].as_str().unwrap_or("summary");
    let mut r = json!({"projectRef":x.epoch,"next":graph.hint(st,x),"capabilities":{"write":x.write,"planning":x.write&&!worker}});
    if worker {
        r["assignmentId"] = x.slot.as_ref().unwrap()["assignmentId"].clone();
    } else {
        r["plan"] = st.plan.clone();
        r["completion"] = graph.counts.clone();
        r["warnings"] = json!(graph.warnings(st));
    }
    let mut rows = Vec::new();
    let filter = &a["filters"];
    let wanted = list(&a["ids"]).collect::<HashSet<_>>();
    let mut add = |kind: &str, mut row: Value| {
        if !wanted.is_empty()
            && !["id", "criterionId", "workId"]
                .iter()
                .any(|k| wanted.contains(text(&row[*k])))
        {
            return;
        }
        for k in ["outcomeId", "incrementId", "status"] {
            if !filter[k].is_null()
                && filter[k] != row[k]
                && filter[k] != row["id"]
                && filter[k] != row["operationalState"]
            {
                return;
            }
        }
        row["entity"] = json!(kind);
        if let Some(q) = filter["query"].as_str() {
            if !row.to_string().to_lowercase().contains(&q.to_lowercase()) {
                return;
            }
        }
        rows.push(row);
    };
    let allowed = st
        .works
        .iter()
        .filter(|(k, _)| x.sees(st, k))
        .flat_map(|(_, link)| list(&link["criterionIds"]))
        .collect::<HashSet<_>>();
    match view {
        "summary" | "work" | "plan" | "scope" | "criterion" | "gaps" => {}
        _ => bail!("Unknown Plan view"),
    }
    if matches!(view, "work" | "plan") {
        for (k, v) in &st.works {
            if x.sees(st, k) && (active(v) || st.claims.contains_key(k)) {
                add("work", work(st, &graph, x, k));
            }
        }
        if !worker && view == "plan" {
            for row in st.increments.values().filter(|v| active(v)) {
                add("increment", row.clone());
            }
            for row in st.edges.values().filter(|v| active(v)) {
                add("dependency", row.clone());
            }
        }
    }
    if view == "scope" && !worker {
        for row in st.outcomes.values().filter(|v| active(v)) {
            add("outcome", row.clone());
        }
    }
    if matches!(view, "scope" | "criterion") {
        for (k, v) in &st.criteria {
            if !active(v) || worker && !allowed.contains(k.as_str()) {
                continue;
            }
            let mut row = v.clone();
            row.as_object_mut()
                .unwrap()
                .extend(graph.criteria[k].as_object().unwrap().clone());
            if worker {
                for key in ["refs", "outcomeId", "passId", "failureId", "coverageId"] {
                    row.as_object_mut().unwrap().remove(key);
                }
            }
            add("criterion", row);
        }
        if view == "criterion" && !worker {
            for v in st.candidates.values() {
                add("candidate", v.clone());
            }
            for v in st.evidence.values() {
                add("evidence", v.clone());
            }
        }
    }
    if view == "gaps" {
        for gap in &graph.gaps {
            if worker && !allowed.contains(text(&gap["criterionId"])) {
                continue;
            }
            let mut item = gap.clone();
            if worker {
                item.as_object_mut().unwrap().remove("candidateId");
            }
            add("gap", item);
        }
    }
    rows.sort_by(|a, b| {
        (
            &a["order"].as_u64(),
            text(&a["entity"]),
            text(&a["id"]),
            text(&a["criterionId"]),
        )
            .cmp(&(
                &b["order"].as_u64(),
                text(&b["entity"]),
                text(&b["id"]),
                text(&b["criterionId"]),
            ))
    });
    let seq: i64 = c.query_row("SELECT seq FROM projects WHERE id=?", [&x.project], |r| {
        r.get(0)
    })?;
    let revision = hash(&json!([x.epoch, x.actor, seq, view, filter, a["ids"]]));
    if a["knownRevision"] == revision && a["cursor"].is_null() {
        return Ok(json!({"unchanged":true,"revision":revision}));
    }
    let offset = if let Some(token) = a["cursor"].as_str() {
        let (pin, index) = token.split_once(':').context("Invalid cursor")?;
        ensure!(pin == revision, "Plan changed; restart view");
        index.parse::<usize>()?
    } else {
        0
    };
    ensure!(offset <= rows.len(), "Invalid cursor");
    r["revision"] = json!(revision);
    r["items"] = json!([]);
    let b = context::budget(a);
    for k in ["warnings", "next", "completion", "capabilities", "plan"] {
        if context::wire_size(&r)? + 200 < b {
            break;
        }
        if r.as_object_mut().unwrap().remove(k).is_some() {
            r["needsDetails"] = json!(true);
        }
    }
    let mut size = context::wire_size(&r)? + 80;
    for (i, item) in rows.into_iter().enumerate().skip(offset) {
        size += serde_json::to_string(&item)?.escape_default().count() + 1;
        if size > b {
            ensure!(
                i > offset,
                "First item exceeds budget; request a larger budget"
            );
            r["nextCursor"] = json!(format!("{revision}:{i}"));
            break;
        }
        r["items"].as_array_mut().unwrap().push(item);
    }
    Ok(r)
}
pub(super) fn packet(
    tx: &Transaction,
    st: &State,
    x: &Access,
    g: &Graph,
    w: &str,
    claim: Option<&Value>,
    a: &Value,
) -> Result<Value> {
    let row = &st.records[w];
    let link = &st.works[w];
    let mut r = json!({"kind":"Work","workId":w,"number":row["workId"],"workRevision":row["revision"],"workBasisRevision":link["workBasisRevision"],"dependencyBasis":g.basis[w],
        "title":row["title"],"objective":row["objective"],"workAcceptance":link["workAcceptance"],"nextAction":row["nextAction"],"operationalState":g.states[w]});
    if let Some(claim) = claim {
        for k in ["claimId", "workBasisRevision", "dependencyBasis"] {
            r[k] = claim[k].clone();
        }
        r["workRevision"] = claim["workRevision"].clone();
        if claim["workBasisRevision"] != link["workBasisRevision"]
            || claim["dependencyBasis"] != g.basis[w]
            || g.states[w] != "Active"
        {
            r["needsReconcile"] = json!(true);
        }
    }
    r["criteria"]=json!(list(&link["criterionIds"]).filter_map(|k|st.criteria.get(k)).filter(|c|active(c)).map(|c|json!({"id":c["id"],"statement":c["statement"],"scope":c["scope"],"revision":c["revision"],"impactGeneration":c["impactGeneration"],"verificationBasis":c["verificationBasis"],"evidenceKind":c["evidenceKind"]})).collect::<Vec<_>>());
    r["prerequisites"] = json!(g
        .pred
        .get(w)
        .into_iter()
        .flatten()
        .filter(|k| x.sees(st, k))
        .map(|k| json!({"id":k,"outputBasis":g.inputs[w][k]}))
        .collect::<Vec<_>>());
    if let Some(result) = st.results.get(w) {
        r["latestResult"] = json!({"summary":result["summary"],"nextAction":result["nextAction"],"blocker":result["blocker"]});
    }
    if x.slot.is_none() {
        let overlap: Vec<_> = st
            .claims
            .keys()
            .filter(|k| {
                k.as_str() != w
                    && list(&link["refs"])
                        .any(|reference| list(&st.works[*k]["refs"]).any(|v| v == reference))
            })
            .collect();
        if !overlap.is_empty() {
            r["overlap"] = json!(overlap);
        }
        if !link["refs"].is_null() {
            r["refs"] = link["refs"].clone();
        }
    }
    let (page, position) = context::rules_with_position(
        tx,
        &json!({"projectId":x.project,"ruleArea":row["area"],"limit":8,"budgetBytes":4096}),
    )?;
    r["rules"] = page["items"].clone();
    r["contextForTask"] = row["workId"].clone();
    if page["hasMore"] == true || page["truncated"] == true {
        r["needsDetails"] = json!(true)
    }
    let pin = hash(&json!([
        x.actor,
        x.epoch,
        position,
        st.plan["scopeRevision"],
        r
    ]));
    if a["knownPacketRevision"] == pin && a["mode"] != "take" {
        return Ok(json!({"kind":"Work","unchanged":true,"packetRevision":pin,"workId":w}));
    }
    r["packetRevision"] = json!(pin);
    Ok(r)
}
