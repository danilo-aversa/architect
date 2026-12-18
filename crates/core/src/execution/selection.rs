use super::*;
type Links = HashMap<String, Vec<String>>;

pub(super) struct Graph {
    pub pred: Links,
    pub basis: HashMap<String, String>,
    pub inputs: Rows,
    pub states: HashMap<String, &'static str>,
    pub criteria: Rows,
    pub counts: Value,
    pub gaps: Vec<Value>,
    pub order: Vec<String>,
    pub included: HashSet<String>,
}
fn priority(v: &Value) -> u8 {
    match text(&v["priority"]) {
        "Urgent" => 0,
        "High" => 1,
        "Low" => 3,
        _ => 2,
    }
}
fn order(v: &Value) -> u64 {
    v["order"].as_u64().unwrap_or(u64::MAX)
}
fn excluded(st: &State, w: &Value) -> bool {
    let mut ids = list(&w["outcomeIds"])
        .chain(
            list(&w["criterionIds"]).filter_map(|c| st.criteria.get(c)?.get("outcomeId")?.as_str()),
        )
        .peekable();
    ids.peek().is_some()
        && ids.all(|id| {
            st.outcomes.get(id).is_none_or(|o| {
                !active(o) || matches!(text(&o["disposition"]), "Deferred" | "Excluded")
            })
        })
}
fn topology(st: &State, pred: &Links) -> Result<Vec<String>> {
    let mut n = HashMap::new();
    let mut queue = VecDeque::new();
    let mut children = Links::new();
    for w in st.works.keys() {
        if let Some(ps) = pred.get(w) {
            n.insert(w.clone(), ps.len());
            for p in ps {
                children.entry(p.clone()).or_default().push(w.clone());
            }
        } else {
            queue.push_back(w.clone())
        }
    }
    let mut sorted = Vec::new();
    while let Some(w) = queue.pop_front() {
        for child in children.get(&w).into_iter().flatten() {
            let degree = n.get_mut(child).context("Unknown dependency")?;
            *degree -= 1;
            if *degree == 0 {
                queue.push_back(child.clone())
            }
        }
        sorted.push(w);
    }
    if sorted.len() != st.works.len() {
        let mut path = vec![];
        let mut seen = HashMap::new();
        let mut w = n
            .iter()
            .find(|(_, d)| **d > 0)
            .context("Dependency cycle")?
            .0;
        loop {
            let label = text(&st.records[w]["workId"]);
            if let Some(i) = seen.insert(w, path.len()) {
                path.push(label);
                path[i..].reverse();
                bail!("Dependency cycle: {}", path[i..].join(" -> "))
            }
            path.push(label);
            w = pred[w]
                .iter()
                .find(|p| n.get(*p).copied().unwrap_or(0) > 0)
                .context("Broken prerequisite")?;
        }
    }
    Ok(sorted)
}
impl Graph {
    pub fn new(st: &State) -> Result<Self> {
        let mut pred = Links::new();
        for row in st.edges.values().filter(|v| active(v)) {
            let p = s(row, "predecessorWorkId")?;
            let w = s(row, "successorWorkId")?;
            ensure!(
                st.works.contains_key(p) && st.works.contains_key(w),
                "Dependency endpoint outside plan"
            );
            pred.entry(w.into()).or_default().push(p.into());
        }
        for ps in pred.values_mut() {
            ps.sort_unstable()
        }
        let sorted = topology(st, &pred)?;
        let mut basis = HashMap::new();
        let mut inputs = Rows::new();
        let mut states = HashMap::new();
        let mut direct = Links::new();
        for k in &sorted {
            let link = &st.works[k];
            let row = &st.records[k];
            let mut used = BTreeMap::new();
            let mut waiting = false;
            for p in pred.get(k).into_iter().flatten() {
                waiting |= states.get(p) != Some(&"Completed");
                used.insert(p, st.results.get(p).map(|r| &r["outputBasis"]));
            }
            let values = json!(used);
            let dep = hash(&values);
            let result = st.results.get(k).unwrap_or(&Value::Null);
            let state = if !active(link) || row["status"] == "Archived" || excluded(st, link) {
                "OutOfScope"
            } else if link["blocker"].is_object(){
                "Blocked"
            } else if waiting {
                "Waiting"
            } else if row["status"] == "Done" {
                if result["resultKind"] != "Completed"
                    || result["workBasisRevision"] != link["workBasisRevision"]
                {
                    "NeedsResult"
                } else if result["dependencyBasis"] != dep {
                    "NeedsReconcile"
                } else {
                    "Completed"
                }
            } else if st.claims.contains_key(k) || row["status"] == "In progress" {
                "Active"
            } else if matches!(text(&result["resultKind"]), "Blocked" | "Failed")
                && result["workBasisRevision"] == link["workBasisRevision"]
                && link["resolved"] != result["id"]
                && text(&result["strategy"]).trim().is_empty()
            {
                "Blocked"
            } else {
                "Ready"
            };
            if state != "OutOfScope" {
                for c in list(&link["criterionIds"]) {
                    direct.entry(c.into()).or_default().push(k.clone());
                }
            }
            states.insert(k.clone(), state);
            basis.insert(k.clone(), dep);
            inputs.insert(k.clone(), values);
        }
        let mut criteria = completion::evaluate(st);
        let mut gaps = vec![];
        let mut included = HashSet::new();
        let mut needed = HashSet::new();
        let mut rank = HashMap::new();
        let mut defined = HashSet::new();
        let mut target = false;
        let mut total = 0;
        let mut covered = 0;
        for (k, c) in &st.criteria {
            let o = s(c, "outcomeId")?;
            let outcome = st.outcomes.get(o).context("Invalid outcome reference")?;
            if !active(c) || !active(outcome) || outcome["disposition"] != "Included" {
                continue;
            }
            included.insert(k.clone());
            defined.insert(o);
            total += 1;
            target |= c["verificationBasis"] == "Target";
            let v = criteria
                .get_mut(k)
                .context("Missing criterion projection")?;
            if v["action"] == "unknown"
                && c["verificationBasis"] == "Target"
                && st.plan["candidateId"].is_string()
                && !direct.contains_key(k)
            {
                v["action"] = json!("verify");
                v["reason"] = json!("Check the selected delivery candidate");
            }
            if v["covered"] == true {
                covered += 1;
                continue;
            }
            let ws = direct.get(k).map(Vec::as_slice).unwrap_or_default();
            if v["action"] == "unknown" {
                let available = ws.iter().any(|w| {
                    states[w] == "Completed"
                        && st.results.get(w).is_some_and(|r| {
                            !text(&r["resultBasis"]).is_empty()
                                || r["references"].as_array().is_some_and(|v| !v.is_empty())
                        })
                });
                if available && ws.iter().all(|w| states[w] == "Completed") {
                    v["action"] = json!("verify");
                    v["reason"] = json!("Verify the delivered behavior");
                } else {
                    v["action"] = json!("inspect_or_plan");
                }
            }
            if matches!(text(&v["action"]), "inspect_or_plan" | "repair") {
                for w in ws {
                    needed.insert(w.clone());
                    let r = (priority(outcome), order(outcome));
                    rank.entry(w.clone())
                        .and_modify(|v| *v = r.min(*v))
                        .or_insert(r);
                }
            }
            gaps.push(json!({"action":v["action"],"reason":v["reason"],"criterionId":k,"criterionRevision":c["revision"],"impactGeneration":c["impactGeneration"],"candidateId":st.plan["candidateId"]}));
        }
        let mut count = 0;
        for (k, o) in st.outcomes.iter().filter(|(_, r)| active(r)) {
            if o["disposition"] == "Included" {
                count += 1;
                if !defined.contains(k.as_str()) {
                    gaps.push(json!({"action":"plan","outcomeId":k,"reason":"Add an observable acceptance criterion"}));
                }
            } else if o["disposition"] == "Unresolved" {
                gaps.push(json!({"action":"scope_decision","outcomeId":k,"reason":"Resolve product scope"}));
            }
        }
        if st.plan["scopeState"] != "Active" || count == 0 || !target {
            gaps.push(json!({"action":"plan","reason":"Adopt scope with an Included outcome and a Target criterion"}));
        }
        if total > 0 && covered == total && st.plan["candidateId"].is_null() {
            gaps.push(
                json!({"action":"create_candidate","reason":"Select the delivery candidate"}),
            );
        }
        gaps.sort_by_key(|r| {
            (
                match text(&r["action"]) {
                    "repair" => 0,
                    "verify" => 1,
                    "inspect_or_plan" => 2,
                    "create_candidate" => 3,
                    _ => 4,
                },
                r.to_string(),
            )
        });
        let mut ordered = vec![];
        let mut by_state = BTreeMap::new();
        for k in sorted.iter().rev() {
            if needed.contains(k) {
                let r = rank[k];
                for p in pred.get(k).into_iter().flatten() {
                    needed.insert(p.clone());
                    rank.entry(p.clone())
                        .and_modify(|v| *v = r.min(*v))
                        .or_insert(r);
                }
            } else if !matches!(states[k], "Completed" | "OutOfScope") {
                states.insert(k.clone(), "Residual");
            }
            if needed.contains(k) {
                ordered.push(k.clone());
            }
            *by_state.entry(states[k]).or_insert(0) += 1;
        }
        ordered.sort_by_key(|w| {
            let link = &st.works[w];
            let row = &st.records[w];
            (
                rank[w],
                st.increments
                    .get(text(&link["incrementId"]))
                    .filter(|i| active(i))
                    .map(order)
                    .unwrap_or(u64::MAX),
                priority(row),
                order(link),
                text(&row["workId"])
                    .trim_start_matches("W-")
                    .parse::<u64>()
                    .unwrap_or_default(),
            )
        });
        let counts = json!({"complete":gaps.is_empty(),"covered":covered,"total":total,"included":count,"work":by_state,"claims":st.claims.len()});
        Ok(Self {
            pred,
            basis,
            inputs,
            states,
            criteria,
            counts,
            gaps,
            order: ordered,
            included,
        })
    }
    pub fn warnings(&self, st: &State) -> Vec<String> {
        self.order
            .iter()
            .filter(|k| self.states[*k] == "OutOfScope")
            .map(|k| format!("Unavailable prerequisite {}", st.records[k]["workId"]))
            .chain(
                st.claims
                    .keys()
                    .filter(|w| self.states[*w] != "Active")
                    .map(|w| format!("Review claim on {}", st.records[w]["workId"])),
            )
            .take(10)
            .collect()
    }
    pub fn hint(&self, st: &State, x: &Access) -> Value {
        let worker = x.slot.is_some();
        if worker {
            for w in st.claims.keys().filter(|w| x.sees(st, w)) {
                if self.states[w] != "Completed" {
                    continue;
                }
                if let Some(gap) = self.gaps.iter().find(|g| {
                    let c = text(&g["criterionId"]);
                    g["action"] == "verify"
                        && self.included.contains(c)
                        && list(&st.works[w]["criterionIds"]).any(|id| id == c)
                }) {
                    let mut action = gap.clone();
                    action["kind"] = json!("Action");
                    action["workId"] = json!(w);
                    return action;
                }
            }
        }
        if self.counts["complete"] == true && !worker {
            return json!({"kind":"Complete","candidateId":st.plan["candidateId"],"reason":"Scope satisfied on recorded evidence"});
        }
        let mut fallback = None;
        for w in &self.order {
            if !x.sees(st, w) {
                continue;
            }
            let state = self.states[w];
            let claim = st.claims.get(w);
            if claim.is_none() && state == "Ready" || worker && claim.is_some() && state == "Active"
            {
                return json!({"kind":"Work","workId":w,"reason":"Required and prerequisites available"});
            }
            let action = if let Some(claim) = claim {
                if claim["epoch"] != x.epoch {
                    "recover"
                } else {
                    "active_elsewhere"
                }
            } else {
                match state {
                    "NeedsReconcile" | "NeedsResult" => "reconcile_result",
                    "Active" => "recover",
                    "Blocked" => "external_block",
                    "OutOfScope" => "plan",
                    _ => continue,
                }
            };
            fallback
                .get_or_insert(json!({"kind":"Action","workId":w,"action":action,"reason":state}));
        }
        if worker {
            return fallback.unwrap_or_else(||json!({"kind":"NoAccess","action":"no_access","reason":"No available assignment"}));
        }
        let mut g = self.gaps.first().cloned().unwrap_or_default();
        if let Some(other) = fallback {
            if !matches!(text(&g["action"]), "verify" | "create_candidate") {
                return other;
            }
        }
        g["kind"] = json!("Action");
        g
    }
}
