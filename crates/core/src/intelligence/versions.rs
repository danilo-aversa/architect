//! Workspace-local snapshots and revision-pinned alternatives. Never part of portable exports.
use super::*;
type Manifest = BTreeMap<String, Value>;
pub(crate) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch(
        "CREATE TABLE design_versions(
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,id TEXT NOT NULL,
 kind TEXT NOT NULL,name TEXT NOT NULL,scope TEXT NOT NULL,revision INTEGER NOT NULL,
 payload TEXT NOT NULL,snapshot BLOB,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(project_id,id));
 PRAGMA user_version=28;",
    )?;
    tx.commit()?;
    Ok(())
}
fn desktop(g: &Value) -> bool {
    g["transport"] == "desktop"
}
fn scope(g: &Value) -> String {
    if desktop(g) {
        return "desktop".into();
    }
    let mut grant = g.clone();
    if let Some(fields) = grant.as_object_mut() {
        fields.remove("session");
    }
    format!("{:x}", Sha256::digest(grant.to_string()))
}
fn manifest(c: &Connection, p: &str, g: &Value) -> Result<Manifest> {
    if !desktop(g) {
        return graph::manifest(c, p, g);
    }
    let mut out = Manifest::new();
    for (k, v) in review_zip::files(c, p)? {
        let d = &v["data"];
        let title = ["title", "name", "statement", "productGoal", "summary"]
            .into_iter()
            .find_map(|f| d[f].as_str())
            .unwrap_or("");
        out.insert(
            k,
            json!({"hash":v["base"],"title":context::clip(title,120)}),
        );
    }
    Ok(out)
}
pub(crate) fn export(c: &Connection, a: &Value) -> Result<Value> {
    let bytes:Vec<u8>=c.query_row("SELECT snapshot FROM design_versions WHERE project_id=? AND id=? AND scope='desktop' AND kind='baseline'",params![id(a,"projectId")?,id(a,"versionId")?],|r|r.get(0)).context("Portable baseline unavailable")?;
    file_output::publish(
        Path::new(field(a, "path", 16384, true)?),
        "baseline",
        "Choose a new destination",
        |stage| {
            fs::write(stage, &bytes)?;
            Ok(json!({"exported":true,"bytes":bytes.len()}))
        },
    )
}
fn read(c: &Connection, p: &str, g: &Value, i: &str, kind: &str) -> Result<(i64, String)> {
    c.query_row("SELECT revision,payload FROM design_versions WHERE project_id=? AND id=? AND kind=? AND (scope=? OR (? AND kind='proposal'))",params![p,i,kind,scope(g),desktop(g)],|r|Ok((r.get(0)?,r.get(1)?))).context("Version outside this project or scope")
}
fn proposal(c: &Connection, p: &str, g: &Value, i: &str) -> Result<(i64, Vec<Value>)> {
    let (r, data) = read(c, p, g, i, "proposal")?;
    Ok((r, serde_json::from_str(&data)?))
}
fn run(tx: &Transaction, p: &str, g: &Value, ops: &[Value]) -> Result<()> {
    ensure!((1..=100).contains(&ops.len()), "Provide 1 to 100 changes");
    for (n, op) in ops.iter().enumerate() {
        let action = s(op, "op")?;
        ensure!(
            !action.starts_with("proposal.") && !action.starts_with("baseline."),
            "Cannot nest versions"
        );
        if action == "plan.update" {
            ensure!(
                g["direction"] == true && g["plan"] == true && g["collaboration"] == true,
                "Plan and Direction required"
            );
            let (current, _) = execution::orientation(tx, p)?;
            ensure!(
                current["planRevision"].is_string()
                    && op["planRevision"] == current["planRevision"]
                    && op["expectedScopeRevision"] == current["scopeRevision"],
                "Plan changed. Refresh planRevision and expectedScopeRevision"
            );
            let batch = op["operations"]
                .as_array()
                .context("Expected Plan operations")?;
            ensure!(
                (1..=32).contains(&batch.len())
                    && batch.iter().all(|v| matches!(
                        v["op"].as_str(),
                        Some(
                            "updatePlan"
                                | "putOutcome"
                                | "retireOutcome"
                                | "putCriterion"
                                | "retireCriterion"
                                | "putIncrement"
                                | "retireIncrement"
                                | "putDependency"
                                | "removeDependency"
                        )
                    )),
                "Use up to 32 design changes per plan.update"
            );
            execution::review(tx, p, batch)?;
        } else {
            apply(tx, p, g, op)
                .with_context(|| format!("Review proposed change {n} ({action})"))?;
        }
    }
    Ok(())
}
pub(super) fn write(tx: &Transaction, p: &str, g: &Value, a: &Value) -> Result<Value> {
    let i = id(a, "id")?;
    let action = s(a, "op")?;
    let mut revision = 1;
    let mut remaining = None;
    match action {
        "baseline.create" => {
            let name = field(a, "name", 160, true)?;
            let payload = serde_json::to_string(&manifest(tx, p, g)?)?;
            let bytes = if desktop(g) {
                let temp = tempfile::tempdir()?;
                let path = temp.path().join("project.sqlite");
                project_package::export(tx, p, &path, true)?;
                ensure!(
                    fs::metadata(&path)?.len() <= 256 * 1024 * 1024,
                    "Baseline exceeds 256 MiB. Export a portable project instead"
                );
                Some(fs::read(path)?)
            } else {
                None
            };
            tx.execute("INSERT INTO design_versions(project_id,id,kind,name,scope,revision,payload,snapshot) VALUES(?,?,'baseline',?,?,1,?,?)",params![p,i,name,scope(g),payload,bytes])?;
        }
        "proposal.save" => {
            let name = field(a, "name", 160, true)?;
            let ops = a["operations"].as_array().context("Provide operations")?;
            let payload = serde_json::to_string(ops)?;
            ensure!(payload.len() <= 1024 * 1024, "Proposal exceeds 1 MiB");
            tx.execute_batch("SAVEPOINT simulate")?;
            let result = run(tx, p, g, ops);
            tx.execute_batch("ROLLBACK TO simulate; RELEASE simulate")?;
            result?;
            if a["revision"].is_null() {
                tx.execute("INSERT INTO design_versions(project_id,id,kind,name,scope,revision,payload) VALUES(?,?,'proposal',?,?,1,?)",params![p,i,name,scope(g),payload])?;
            } else {
                let old = rev(a)?;
                ensure!(tx.execute("UPDATE design_versions SET payload=?,revision=revision+1,name=? WHERE project_id=? AND id=? AND kind='proposal' AND scope=? AND revision=?",params![payload,name,p,i,scope(g),old])?==1,"Proposal changed or belongs to another scope");
                revision = old + 1;
            }
            remaining = Some(ops.len());
        }
        "baseline.remove" | "proposal.discard" | "proposal.merge" => {
            let kind = if action == "baseline.remove" {
                "baseline"
            } else {
                "proposal"
            };
            let (old, payload) = read(tx, p, g, i, kind)?;
            ensure!(old == rev(a)?, "Version changed");
            let mut rest = vec![];
            if action == "proposal.merge" {
                let ops: Vec<Value> = serde_json::from_str(&payload)?;
                let mut chosen = vec![];
                if a["indices"].is_null() {
                    chosen = ops;
                } else {
                    let indices = a["indices"]
                        .as_array()
                        .context("Expected zero-based indices")?;
                    for (idx, op) in ops.into_iter().enumerate() {
                        if indices.contains(&json!(idx)) {
                            chosen.push(op)
                        } else {
                            rest.push(op)
                        }
                    }
                    ensure!(
                        chosen.len() == indices.len(),
                        "Duplicate or unknown change index"
                    );
                }
                run(tx, p, g, &chosen)?;
            }
            remaining = Some(rest.len());
            if rest.is_empty() {
                tx.execute(
                    "DELETE FROM design_versions WHERE project_id=? AND id=?",
                    params![p, i],
                )?;
            } else {
                revision = old + 1;
                tx.execute(
                    "UPDATE design_versions SET payload=?,revision=? WHERE project_id=? AND id=?",
                    params![serde_json::to_string(&rest)?, revision, p, i],
                )?;
            }
        }
        _ => bail!("Unknown version operation"),
    }
    Ok(json!({"id":i,"revision":revision.to_string(),"remaining":remaining}))
}
pub(super) fn simulate(tx: &Transaction, p: &str, a: &Value) -> Result<()> {
    let g = &a["_grant"];
    let (_, ops) = proposal(tx, p, g, id(a, "branchId")?)?;
    run(tx, p, g, &ops)
}
pub(super) fn query(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let g = &a["_grant"];
    match s(a, "view")? {
        "versions" => {
            let mut st=c.prepare("SELECT id,name,kind,revision,created_at,length(snapshot),scope FROM design_versions WHERE project_id=? AND (scope=? OR (? AND kind='proposal')) ORDER BY created_at DESC,rowid DESC")?;
            let rows=st.query_map(params![p,scope(g),desktop(g)],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"revision":r.get::<_,i64>(3)?.to_string(),"createdAt":r.get::<_,String>(4)?,"bytes":r.get::<_,Option<i64>>(5)?,"editable":r.get::<_,String>(6)?==scope(g)})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            paginate(a, rows, json!({}))
        }
        "proposal" => {
            let (r, ops) = proposal(c, p, g, id(a, "versionId")?)?;
            let mut rows = vec![];
            for (index, op) in ops.into_iter().enumerate() {
                let mut row = json!({"index":index,"op":op["op"],"id":op["id"],"title":context::clip(op["title"].as_str().unwrap_or(""),180)});
                if a["detail"] == true {
                    let raw = op.to_string();
                    if raw.len() > 24000 {
                        let mut rest = raw.as_str();
                        while !rest.is_empty() {
                            let part = context::clip(rest, 11000);
                            row["fragment"] = json!(part);
                            rest = &rest[part.len()..];
                            row["last"] = json!(rest.is_empty());
                            rows.push(row.clone());
                        }
                        continue;
                    }
                    row["operation"] = op;
                }
                rows.push(row);
            }
            paginate(a, rows, json!({"revision":r.to_string()}))
        }
        _ => {
            let load = |field| -> Result<Manifest> {
                Ok(serde_json::from_str(
                    &read(c, p, g, id(a, field)?, "baseline")?.1,
                )?)
            };
            let before = if !a["versionId"].is_null() {
                load("versionId")?
            } else {
                ensure!(a["branchId"].is_string(), "Select a baseline or proposal");
                manifest(c, p, g)?
            };
            let after = if !a["against"].is_null() {
                ensure!(
                    a["branchId"].is_null(),
                    "Choose a proposal or a second baseline"
                );
                load("against")?
            } else if a["branchId"].is_string() {
                let tx = c.transaction()?;
                simulate(&tx, p, a)?;
                manifest(&tx, p, g)?
            } else {
                manifest(c, p, g)?
            };
            let mut rows = vec![];
            for (key, val) in &after {
                if before.get(key) == Some(val) {
                    continue;
                }
                let mut item = json!({"key":key,"action":if before.contains_key(key){"modified"}else{"added"},"title":val["title"]});
                if a["detail"] == true {
                    item["before"] = json!(before.get(key));
                    item["after"] = val.clone();
                }
                rows.push(item);
            }
            let mut removed = 0;
            for (key, v) in &before {
                if !after.contains_key(key) {
                    removed += 1;
                    if desktop(g) {
                        rows.push(json!({"key":key,"action":"removed","title":v["title"]}));
                    }
                }
            }
            paginate(a, rows, json!({"removedOrUnavailable":removed}))
        }
    }
}
