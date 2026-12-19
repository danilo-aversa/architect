//! Derived engineering views over the already scoped project projection.
use super::*;

pub(super) fn templates() -> Result<Vec<Value>> {
    Ok(serde_json::from_str(include_str!("catalog.json"))?)
}
fn number(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str()?.parse().ok())
        .filter(|x| x.is_finite())
}
pub(super) fn validate(specs: &Value) -> Result<()> {
    let catalog = templates()?;
    let specs = specs
        .as_object()
        .context("Expected a map of profile names")?;
    for (name, doc) in specs {
        let schema = catalog
            .iter()
            .find(|t| t["key"] == *name)
            .context("Unknown profile. See templates")?;
        let cols = schema["columns"].as_array().unwrap();
        let fields = schema["fields"].as_array().unwrap();
        ensure!(doc.to_string().len() <= 12288, "Profile exceeds 12 KiB");
        let valid = |v: &Value| {
            v.is_number()
                || v.as_str()
                    .is_some_and(|s| s.len() <= 3072 && !s.contains('\0'))
        };
        for (k, v) in doc.as_object().context("Expected structured profile")? {
            if k == "rows" {
                let rows = v.as_array().context("Expected rows")?;
                ensure!(
                    !cols.is_empty() && rows.len() <= 100,
                    "Invalid table or too many rows"
                );
                for row in rows {
                    ensure!(
                        row.as_object().is_some_and(|r| !r.is_empty()
                            && r.iter()
                                .all(|(f, v)| cols.iter().any(|c| c == f) && valid(v))),
                        "Invalid {name} row"
                    );
                    if name == "budget" {
                        ensure!(
                            number(&row["measured"]).is_some(),
                            "Expected numeric measurement"
                        );
                    }
                    if name == "test" {
                        ensure!(
                            matches!(text(row, "result"), "Pass" | "Fail" | "Inconclusive"),
                            "Use Pass, Fail or Inconclusive"
                        );
                    }
                }
            } else {
                ensure!(
                    fields.iter().any(|f| f == k) && valid(v),
                    "Invalid {name} field {k}"
                );
                if name == "risk" && matches!(k.as_str(), "probability" | "impact") {
                    ensure!(
                        number(v).is_some_and(|n| (1.0..=5.0).contains(&n) && n.fract() == 0.0),
                        "Use risk scores 1 to 5"
                    );
                }
                if name == "budget" && k == "limit" {
                    ensure!(number(v).is_some(), "Expected numeric limit");
                }
                if name == "implementation" && k == "path" {
                    let path = v.as_str().context("Expected path")?;
                    ensure!(
                        !path.starts_with('/')
                            && !path.contains([':', '\\'])
                            && !path.split('/').any(|s| s == ".."),
                        "Only relative indexed paths"
                    );
                }
            }
        }
    }
    Ok(())
}

impl Graph {
    pub(super) fn specifications(&self, a: &Value) -> Vec<Value> {
        let mut rows = vec![];
        for (k, profiles) in &self.specs {
            let node = &self.nodes[k];
            if !self.matches(k, node, a) || (!a["id"].is_null() && node["id"] != a["id"]) {
                continue;
            }
            for (name, doc) in profiles.as_object().into_iter().flatten() {
                if !a["profile"].is_null() && a["profile"] != *name {
                    continue;
                }
                if !text(a, "query").is_empty()
                    && !fold_search_text(&format!("{} {} {doc}", text(node, "title"), name))
                        .contains(&fold_search_text(text(a, "query")))
                {
                    continue;
                }
                let mut item = json!({"id":node["id"],"domain":node["domain"],"title":node["title"],"profile":name,"revision":node["classificationRevision"]});
                if a["detail"] == true {
                    item["data"] = doc.clone();
                }
                if name == "risk" {
                    item["score"] = json!(number(&doc["probability"])
                        .zip(number(&doc["impact"]))
                        .map(|(x, y)| x * y));
                }
                if let Some(last) = doc["rows"].as_array().and_then(|v| v.last()) {
                    if name == "budget" {
                        item["overLimit"] = json!(number(&doc["limit"])
                            .zip(number(&last["measured"]))
                            .map(|(x, y)| y > x));
                    }
                    if name == "test" {
                        item["lastResult"] = last["result"].clone();
                    }
                }
                rows.push(item);
            }
        }
        rows
    }
    // Follow only explicit supporting links. Do not infer proof through a shared component or a dependency.
    pub(super) fn trace(&self, a: &Value) -> Vec<Value> {
        let mut rows = Vec::new();
        for (root, n) in &self.nodes {
            if !self.matches(root, n, a) || (!a["id"].is_null() && n["id"] != a["id"]) {
                continue;
            }
            if a["id"].is_null()
                && n["kind"] != "Requirement"
                && !self
                    .specs
                    .get(root)
                    .is_some_and(|s| s.get("requirement").is_some())
            {
                continue;
            }
            let mut paths: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
            let mut seen = BTreeSet::from([root.as_str()]);
            let mut q = VecDeque::from([(root.as_str(), 0)]);
            let mut truncated = false;
            while let Some((at, d)) = q.pop_front() {
                if d >= 4 {
                    continue;
                }
                for &i in self.adj.get(at).into_iter().flatten() {
                    let edge = &self.edges[i];
                    let peer = text(edge, if edge["from"] == at { "to" } else { "from" });
                    let other = &self.nodes[peer];
                    let domain = text(other, "domain");
                    let relation = text(edge, "relation");
                    if !matches!(
                        relation,
                        "implements"
                            | "satisfies"
                            | "requires"
                            | "validates"
                            | "verified-by"
                            | "constrains"
                            | "justified-by"
                            | "specifies"
                            | "defines"
                            | "documents"
                            | "references"
                            | "realized-by"
                            | "implemented-by"
                            | "maps-to"
                            | "tested-by"
                            | "derived-from"
                            | "verifies"
                            | "uses"
                            | "describes"
                    ) && domain != "source"
                    {
                        continue;
                    }
                    if d > 0
                        && !matches!(
                            (text(&self.nodes[at], "domain"), domain),
                            ("entity", "source")
                                | ("work", "criterion" | "entity")
                                | ("criterion", "evidence" | "work")
                                | ("evidence", "candidate")
                                | ("note", "criterion")
                        )
                    {
                        continue;
                    }
                    if seen.len() >= 256 {
                        truncated = true;
                        break;
                    }
                    if !seen.insert(peer) {
                        continue;
                    }
                    let column = match text(other, "kind") {
                        "Decision" => "decision",
                        "Contract" => "contract",
                        _ => domain,
                    };
                    paths.entry(column).or_default().insert(peer);
                    if self
                        .specs
                        .get(peer)
                        .is_some_and(|s| s.get("test").is_some())
                    {
                        paths.entry("test").or_default().insert(peer);
                    }
                    q.push_back((peer, d + 1));
                }
            }
            let checks = paths.get("criterion").cloned().unwrap_or_default();
            let covered = checks
                .iter()
                .filter(|&&k| self.nodes[k]["verification"]["covered"] == true)
                .count();
            let mut tests = BTreeMap::new();
            for &k in paths.get("test").into_iter().flatten() {
                let result = self.specs[k]["test"]["rows"]
                    .as_array()
                    .and_then(|r| r.last())
                    .and_then(|v| v["result"].as_str())
                    .unwrap_or("Unrun");
                *tests.entry(result).or_insert(0usize) += 1;
            }
            let verified = !checks.is_empty() && covered == checks.len() && !truncated;
            let mut row = json!({"id":n["id"],"domain":n["domain"],"title":n["title"],"criteria":checks.len(),"covered":covered,"verified":verified,"truncated":truncated});
            if !tests.is_empty() {
                row["tests"] = json!(tests);
            }
            for (kind, set) in paths {
                row["counts"][kind] = json!(set.len());
                if a["detail"] == true {
                    row["links"][kind] = json!(set.iter().take(12).collect::<Vec<_>>());
                    if a["_grant"]["transport"] == "desktop" {
                        for &k in set.iter().take(12) {
                            row["titles"][k] =
                                json!(context::clip(text(&self.nodes[k], "title"), 96));
                        }
                    }
                    if set.len() > 12 {
                        row["moreLinks"] = json!(true);
                    }
                }
            }
            rows.push(row);
        }
        rows
    }
    pub(super) fn engineering_audit(
        &self,
        c: &Connection,
        p: &str,
        a: &Value,
        out: &mut Vec<Value>,
    ) -> Result<()> {
        let today: String = c.query_row("SELECT date('now')", [], |r| r.get(0))?;
        let mut rules = BTreeMap::new();
        let mut titles = BTreeMap::new();
        let mut bodies = BTreeMap::<_, String>::new();
        let mut aliases = BTreeMap::new();
        let mut stmt=c.prepare("SELECT id,body FROM notes WHERE project_id=? AND visibility='AI' AND archived=0 AND length(body)>=32 ORDER BY id")?;
        let mut notes = stmt.query([p])?;
        let mut repeats = BTreeMap::new();
        while let Some(r) = notes.next()? {
            let k = key("note", r.get_ref(0)?.as_str()?);
            if !self.nodes.contains_key(&k) {
                continue;
            }
            let raw = r.get_ref(1)?.as_str()?;
            let h = Sha256::digest(raw.trim().as_bytes());
            if let Some(first) = bodies.get(&h) {
                repeats.insert(k, first.clone());
            } else {
                bodies.insert(h, k);
            }
        }
        for (k, n) in &self.nodes {
            let spec = self.specs.get(k).unwrap_or(&Value::Null);
            let mut report = |code: &str, why: &str, fix: &str, related: &str| {
                if self.matches(k, n, a) && (a["id"].is_null() || a["id"] == n["id"]) {
                    out.push(json!({"id":digest(&json!([code,k,related,why])),"node":k,"title":n["title"],"type":code,"severity":"review","reason":why,"suggestion":fix,"related":related}));
                }
            };
            if let Some(first) = repeats.get(k) {
                report(
                    "duplicate-body",
                    "Same record text",
                    "Compare histories before choosing a canonical record",
                    first,
                );
            }
            if n["domain"] == "note" && n["superseded"] != true {
                let words = |v: &str| {
                    fold_search_text(v)
                        .split(|c: char| !c.is_alphanumeric())
                        .filter(|w| !w.is_empty())
                        .map(str::to_owned)
                        .collect::<BTreeSet<_>>()
                        .into_iter()
                        .collect::<Vec<_>>()
                        .join(" ")
                };
                let title = words(text(n, "title"));
                if !title.is_empty() {
                    let first = titles.entry((text(n, "kind"), title.clone())).or_insert(k);
                    if *first != k {
                        report(
                            "similar-title",
                            "Same normalized title words",
                            "Compare scope and consolidate aliases",
                            first,
                        );
                    }
                }
                if n["kind"] == "Glossary" || spec.get("glossary").is_some() {
                    for alias in n["aliases"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .chain([
                            text(n, "title"),
                            text(&spec["glossary"], "abbreviation"),
                            text(&spec["glossary"], "term"),
                        ])
                        .filter(|s| !s.is_empty())
                    {
                        let first = aliases.entry(words(alias)).or_insert(k);
                        if *first != k {
                            report(
                                "ambiguous-term",
                                &format!("Overlapping vocabulary: {alias}"),
                                "Clarify meaning and scope",
                                first,
                            );
                        }
                    }
                }
            }
            if n["superseded"] != true {
                if let Some(rule) = spec.get("decision") {
                    let subject = text(rule, "subject");
                    let property = text(rule, "property");
                    if !subject.is_empty() && !property.is_empty() && rule.get("value").is_some() {
                        let (first, value) = rules
                            .entry((
                                fold_search_text(text(rule, "scope")),
                                fold_search_text(subject),
                                fold_search_text(property),
                            ))
                            .or_insert((k, &rule["value"]));
                        if *value != &rule["value"] {
                            report("decision-conflict","Active rules specify different values for the same property and scope","Resolve the conflict or narrow the scope",first);
                        }
                    }
                }
            }
            for (profile, doc) in spec.as_object().into_iter().flatten() {
                let observations = doc["rows"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default();
                let last = observations.last().unwrap_or(&Value::Null);
                match profile.as_str() {
                    "budget"
                        if number(&doc["limit"])
                            .zip(number(&last["measured"]))
                            .is_some_and(|(x, y)| y > x) =>
                    {
                        report(
                            "over-budget",
                            "Latest measurement exceeds the declared limit",
                            "Check the reference and environment",
                            "",
                        )
                    }
                    "risk"
                        if !matches!(text(doc, "status"), "Closed" | "Accepted")
                            && text(doc, "mitigation").is_empty() =>
                    {
                        report(
                            "open-risk",
                            "No mitigation specified",
                            "Record mitigation or acceptance",
                            "",
                        )
                    }
                    "threat" if text(doc, "mitigation").is_empty() => report(
                        "missing-control",
                        "No mitigation specified for this threat",
                        "Review the boundary and control",
                        "",
                    ),
                    "debt"
                        if text(doc, "status") != "Closed" && text(doc, "trigger").is_empty() =>
                    {
                        report(
                            "unplanned-debt",
                            "No repayment trigger",
                            "Record when to revisit the debt",
                            "",
                        )
                    }
                    "assumption" if !matches!(text(doc, "status"), "Confirmed" | "Rejected") => {
                        report(
                            "open-assumption",
                            if !text(doc, "verifyBy").is_empty()
                                && text(doc, "verifyBy") < today.as_str()
                            {
                                "Verification date passed"
                            } else {
                                "Assumption awaits verification"
                            },
                            "Check evidence before relying on it",
                            "",
                        )
                    }
                    "test"
                        if last["result"] == "Fail"
                            && observations.iter().any(|v| v["result"] == "Pass") =>
                    {
                        report(
                            "regression",
                            "Test failed after a previous pass",
                            "Compare environments and version references",
                            "",
                        )
                    }
                    "test" if last["result"] != "Pass" => report(
                        "test-gap",
                        "No passing latest observation",
                        "Review expected and observed behavior",
                        "",
                    ),
                    "contract"
                        if text(doc, "compatibility") == "Breaking"
                            && text(doc, "migration").is_empty() =>
                    {
                        report(
                            "breaking-contract",
                            "Breaking change without a migration",
                            "Describe the upgrade path",
                            "",
                        )
                    }
                    _ => {}
                }
            }
            if n["kind"] == "State machine" {
                let model = architecture::entity(c, p, text(n, "id"))?["model"].clone();
                let mut reachable = BTreeSet::from([text(&model, "initialState")]);
                loop {
                    let count = reachable.len();
                    for t in model["transitions"].as_array().into_iter().flatten() {
                        if reachable.contains(text(t, "from")) {
                            reachable.insert(text(t, "to"));
                        }
                    }
                    if reachable.len() == count {
                        break;
                    }
                }
                for state in model["states"].as_array().into_iter().flatten() {
                    if !reachable.contains(text(state, "id")) {
                        report(
                            "unreachable-state",
                            &format!("No path from initial state to {}", text(state, "name")),
                            "Review transitions",
                            "",
                        );
                    }
                }
            }
        }
        Ok(())
    }
}
