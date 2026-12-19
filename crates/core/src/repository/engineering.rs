//! Read-only model checks over an authorized, already built repository index.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
fn manifests(root: &Path, snap: &Snapshot) -> (Vec<Value>, bool) {
    let mut items = vec![];
    let mut remaining = 8 * 1024 * 1024;
    let mut partial = snap.partial;
    for file in &snap.files {
        let kind = file.path.rsplit('/').next().unwrap_or("");
        if !matches!(kind, "package.json" | "package-lock.json" | "Cargo.lock") {
            continue;
        }
        if file.kind != "text" || file.size > remaining {
            partial = true;
            continue;
        }
        remaining -= file.size;
        let Ok((bytes, _)) = read_source(root, &file.path) else {
            partial = true;
            continue;
        };
        if Some(hash(&bytes)) != file.hash {
            partial = true;
            continue;
        }
        let mut append = |name: &str, version: &str, license: &str, section: &str| {
            if items.len() >= 20000 {
                partial = true;
                return;
            }
            // A dependency spec can be an authenticated URL, a local path or a script.
            let safe = |s: &str| {
                if s.len() <= 200
                    && s.chars()
                        .all(|c| c.is_alphanumeric() || ".-+_^~ =*|<>()".contains(c))
                {
                    s.to_owned()
                } else {
                    "[non-version reference]".to_string()
                }
            };
            items.push(json!({"title":context::clip(name,200),"version":safe(version),"license":safe(license),"path":file.path,"section":section,"type":"dependency"}));
        };
        if kind == "Cargo.lock" {
            for package in String::from_utf8_lossy(&bytes).split("[[package]]").skip(1) {
                let get = |key: &str| {
                    package
                        .lines()
                        .find_map(|l| l.strip_prefix(key))
                        .and_then(|v| serde_json::from_str::<String>(v.trim()).ok())
                };
                if let (Some(n), Some(v)) = (get("name ="), get("version =")) {
                    append(&n, &v, "", "locked");
                }
            }
        } else {
            let Ok(doc) = serde_json::from_slice::<Value>(&bytes) else {
                partial = true;
                continue;
            };
            for section in [
                "dependencies",
                "devDependencies",
                "optionalDependencies",
                "peerDependencies",
                "packages",
            ] {
                for (name, v) in doc[section].as_object().into_iter().flatten() {
                    if section == "packages" && !name.is_empty() {
                        append(
                            name.rsplit("node_modules/").next().unwrap_or(name),
                            text(v, "version"),
                            text(v, "license"),
                            "locked",
                        );
                    } else if let Some(version) = v.as_str() {
                        append(name, version, "", section);
                    }
                }
            }
        }
    }
    (items, partial)
}
pub(crate) fn report(
    c: &Connection,
    p: &str,
    g: &Value,
    specs: &BTreeMap<String, Value>,
    inventory: bool,
) -> Result<(Vec<Value>, Value)> {
    ensure!(
        g["repositoryScope"].is_string(),
        "Attach, index and share the repository before inspecting code"
    );
    let root = attached(c, p)?.context("Attach a repository and enable its index")?;
    let snap = authorized_snapshot(p, &root, g)?;
    let mut meta = json!({"generation":snap.generation,"partial":snap.partial,"observedAt":snap.created_at_ms});
    if inventory {
        let (mut items, partial) = manifests(&root, &snap);
        let mut declared = BTreeMap::new();
        for (k, v) in specs {
            if let Some(d) = v.get("dependency") {
                declared.insert(text(d, "package"), (k, d));
            }
        }
        let mut observed = BTreeSet::new();
        for item in &mut items {
            observed.insert(text(item, "title").to_owned());
            if let Some((key, d)) = declared.get(text(item, "title")) {
                item["node"] = json!(key);
                item["declaredVersion"] = d["version"].clone();
                item["declaredLicense"] = d["license"].clone();
                item["different"] =
                    json!(!text(d, "version").is_empty() && d["version"] != item["version"]);
                item["licenseMismatch"] = json!(
                    !text(d, "license").is_empty()
                        && !text(item, "license").is_empty()
                        && d["license"] != item["license"]
                );
            }
        }
        for (name, (key, d)) in declared {
            if !name.is_empty() && !observed.contains(name) {
                items.push(json!({"node":key,"type":"unobserved-dependency","title":name,"declaredVersion":d["version"],"declaredLicense":d["license"],"reason":"No match in inspected manifests"}));
            }
        }
        meta["partial"] = json!(partial);
        return Ok((items, meta));
    }
    ensure!(
        g["architecture"] == true,
        "Share architecture for drift checks"
    );
    let mut rows = vec![];
    let mut mapped = BTreeSet::new();
    let index = SharedReferenceIndex(snap.clone());
    let mut stmt=c.prepare("SELECT id,name,status,kind,model_json FROM architecture_entities WHERE project_id=? AND archived=0 AND kind!='UI pattern' ORDER BY id")?;
    let mut records = stmt.query([p])?;
    let mut anchors = BTreeMap::<String, Vec<Value>>::new();
    let revision = architecture::root_revision(c, p)?;
    let mut q=c.prepare("SELECT from_id,source_json FROM architecture_edges WHERE project_id=? AND target_kind='source' AND archived=0 ORDER BY id")?;
    let mut edges = q.query([p])?;
    while let Some(e) = edges.next()? {
        let v: Value = serde_json::from_str(e.get_ref(1)?.as_str()?)?;
        if v["rootRevision"] == revision {
            anchors.entry(e.get(0)?).or_default().push(v);
        }
    }
    let mut inspected = 0;
    while let Some(n) = records.next()? {
        let id = n.get_ref(0)?.as_str()?;
        let title = n.get_ref(1)?.as_str()?;
        let key = format!("entity:{id}");
        let rule = &specs.get(&key).unwrap_or(&Value::Null)["implementation"];
        let mut report = |code: &str, path: &str, why: &str| {
            rows.push(json!({"node":key,"type":code,"title":title,"path":path,"reason":why}))
        };
        for src in anchors.get(id).into_iter().flatten() {
            let path = text(src, "path");
            if let Some(hash) = index.hash(path) {
                mapped.insert(path.to_owned());
                if hash != text(src, "hash") {
                    report(
                        "source-changed",
                        path,
                        "Source revision differs from the declared evidence",
                    );
                }
            } else {
                report(
                    "unresolved-anchor",
                    "",
                    "A source anchor is outside the current text index",
                );
            }
        }
        let path = text(rule, "path");
        if path.is_empty() {
            if !anchors.contains_key(id)
                && n.get_ref(2)?.as_str()? == "Implemented"
                && n.get_ref(3)?.as_str()? == "Component"
            {
                report(
                    "unmapped-component",
                    "",
                    "No implementation rule or source evidence",
                );
            }
            continue;
        }
        let mut found = false;
        let mut symbols = BTreeSet::new();
        let mut complete = true;
        let start = snap.files.partition_point(|f| f.path.as_str() < path);
        for file in snap.files[start..].iter().take_while(|f| {
            if path.ends_with('/') {
                f.path.starts_with(path)
            } else {
                f.path == path
            }
        }) {
            if file.kind != "text" {
                continue;
            }
            inspected += 1;
            if inspected > 100000 {
                meta["partial"] = json!(true);
                complete = false;
                break;
            }
            found = true;
            mapped.insert(file.path.clone());
            let expected = text(rule, "expectedHash");
            if !expected.is_empty() && !path.ends_with('/') && !index.contains(path, expected) {
                report(
                    "source-changed",
                    path,
                    "Expected hash differs from indexed file",
                );
            }
            let Some(analysis) = &file.analysis else {
                complete = false;
                continue;
            };
            complete &= file.syntax_issue.is_none() && !analysis.syntax_errors;
            for f in &analysis.facts {
                if !f.is_import {
                    symbols.insert(f.name.as_str());
                    continue;
                }
                if text(rule, "forbiddenImports")
                    .split(',')
                    .map(str::trim)
                    .any(|s| !s.is_empty() && f.name.starts_with(s))
                {
                    report(
                        "forbidden-import",
                        &file.path,
                        &format!(
                            "Indexed import matches a prohibited prefix: {}",
                            context::clip(&f.name, 160)
                        ),
                    );
                }
            }
        }
        if !found {
            report(
                "path-not-indexed",
                path,
                "Declared path not found in the selected index",
            );
            continue;
        }
        let symbol = text(rule, "symbol");
        if !symbol.is_empty() && !symbols.contains(symbol) {
            report(
                if complete {
                    "missing-symbol"
                } else {
                    "symbol-unconfirmed"
                },
                path,
                "Declared symbol not observed",
            );
        }
        if matches!(n.get_ref(3)?.as_str()?, "Contract" | "Interface") {
            let model: Value = serde_json::from_str(n.get_ref(4)?.as_str()?)?;
            for op in model["operations"].as_array().into_iter().flatten() {
                if !symbols.contains(text(op, "name")) {
                    report(
                        "contract-review",
                        path,
                        &format!(
                            "Operation not observed as a named symbol: {}",
                            text(op, "name")
                        ),
                    );
                }
            }
        }
    }
    for f in &snap.files {
        if f.analysis.is_some() && !mapped.contains(&f.path) {
            rows.push(json!({"type":"unmapped-source","path":f.path,"title":f.path,"reason":"Indexed module without visible architecture mapping"}));
        }
    }
    Ok((rows, meta))
}

pub(crate) fn styles(c: &Connection, p: &str, g: &Value) -> Result<(Vec<(String, String)>, bool)> {
    ensure!(
        g["repositoryScope"].is_string(),
        "Attach, index and share the repository before extracting CSS"
    );
    let root = attached(c, p)?.context("Repository unavailable")?;
    let snap = authorized_snapshot(p, &root, g)?;
    let mut files = vec![];
    let mut partial = snap.partial;
    let mut budget = 4 * 1024 * 1024;
    for f in &snap.files {
        if ![".css", ".scss", ".less", ".vue", ".svelte", ".html"]
            .iter()
            .any(|ext| f.path.ends_with(ext))
        {
            continue;
        }
        if f.kind != "text" || f.size > budget || files.len() >= 200 {
            partial = true;
            continue;
        }
        budget -= f.size;
        if let Ok((bytes, _)) = read_source(&root, &f.path) {
            if Some(hash(&bytes)) == f.hash {
                files.push((f.path.clone(), String::from_utf8_lossy(&bytes).into_owned()));
                continue;
            }
        }
        partial = true;
    }
    Ok((files, partial))
}
