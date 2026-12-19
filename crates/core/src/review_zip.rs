use super::*;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};
const FORMAT: &str = "architect-review/1";
const LIMIT: u64 = 512 * 1024 * 1024;
type Files = BTreeMap<String, Value>;
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn pin(v: &Value) -> String {
    hash(v.to_string().as_bytes())
}
fn fields(k: &str) -> &'static str {
    match k {
        "knowledge/records" => "title summary body kind provenance occurredOn ruleArea",
        "knowledge/collections" => "name parentId",
        "knowledge/placements" => "collectionId",
        "tasks" => "title objective nextAction area owner status priority links",
        "architecture/entities" => "name kind status description model",
        "architecture/relationships" => "rationale cardinality",
        "documents/records" => "title summary",
        "documents/sections" => "title body",
        "registers/metadata" => "name columns",
        "registers/rows" => "cells",
        "plan/work" => "criterionIds outcomeIds incrementId workAcceptance order refs",
        "plan/plan" => "productGoal targetDescription constraints",
        "plan/outcome" => "title intent disposition order priority refs",
        "plan/criterion" => "outcomeId statement scope verificationBasis evidenceKind refs",
        "plan/increment" => "order title usableOutcome refs",
        "plan/dependency" => "predecessorWorkId successorWorkId rationale",
        "lab/library" | "lab/designs" => "nodes",
        "semantic/tags" => "name",
        "semantic/links" => "detail",
        "semantic/classifications" => "data",
        _ => "",
    }
}
fn insert(out: &mut Files, k: &str, data: Value, key: &str) -> Result<()> {
    let path = format!("{k}/{key}.json");
    ensure!(
        !path.contains("..") && !path.contains('\\'),
        "Unsafe filename"
    );
    let v = json!({"format":FORMAT,"type":k,"base":pin(&data),"data":data});
    ensure!(out.insert(path, v).is_none(), "Duplicate export identity");
    Ok(())
}
pub(super) fn files(c: &Connection, p: &str) -> Result<Files> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("export.json");
    export_project(c, p, &path, true)?;
    ensure!(
        fs::metadata(&path)?.len() <= LIMIT,
        "Project JSON exceeds 512 MiB"
    );
    let mut src: Value = serde_json::from_reader(fs::File::open(path)?)?;
    let mut out = Files::new();
    for (ptr, k) in [
        ("/notes", "knowledge/records"),
        ("/knowledgeCollections", "knowledge/collections"),
        ("/noteCollectionPositions", "knowledge/placements"),
        ("/workItems", "tasks"),
        ("/documents/records", "documents/records"),
        ("/documents/sections", "documents/sections"),
        ("/architecture/entities", "architecture/entities"),
        ("/architecture/relationships", "architecture/relationships"),
        ("/semanticLinks", "semantic/links"),
        ("/labLibrary","lab/library"),
        ("/labDesigns","lab/designs"),
        ("/projectTags", "semantic/tags"),
        ("/classifications", "semantic/classifications"),
        ("/registers", "registers"),
        ("/projectPlan", "plan"),
    ] {
        let Some(list) = src.pointer_mut(ptr).and_then(Value::as_array_mut) else {
            continue;
        };
        for mut v in list.drain(..) {
            match k {
                "registers" => {
                    let t = id(&v["metadata"], "id")?.to_owned();
                    for mut row in v["rows"]
                        .take()
                        .as_array_mut()
                        .context("Missing rows")?
                        .drain(..)
                    {
                        row["registerId"] = json!(t);
                        let key = format!("{}-{}", t, id(&row, "id")?);
                        insert(&mut out, "registers/rows", row, &key)?;
                    }
                    insert(&mut out, "registers/metadata", v["metadata"].take(), &t)?;
                }
                "plan" => {
                    let kind = s(&v, "entity")?.to_owned();
                    let record = v["record"].take();
                    let key = record["id"]
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| pin(&record));
                    insert(&mut out, &format!("plan/{kind}"), record, &key)?;
                }
                _ => {
                    let mut key = id(
                        &v,
                        if k == "knowledge/placements" {
                            "noteId"
                        } else {
                            "id"
                        },
                    )?
                    .to_owned();
                    if k == "semantic/classifications" {
                        key = format!("{}-{key}", s(&v, "domain")?);
                    }
                    insert(&mut out, k, v, &key)?;
                }
            }
        }
    }
    for (k, v) in src.as_object_mut().unwrap().iter_mut() {
        if k == "project" {
            insert(&mut out, "project", v.take(), "metadata")?;
        } else if !v.is_null() && !v.as_array().is_some_and(Vec::is_empty) {
            insert(&mut out, "reference", v.take(), k)?;
        }
    }
    for v in out.values_mut() {
        v["projectId"] = json!(p);
    }
    Ok(out)
}
fn export(c: &Connection, p: &str, path: &Path, full: bool) -> Result<Value> {
    let snapshot = if full {
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("snapshot.sqlite");
        project_package::export(c, p, &db, true)?;
        ensure!(fs::metadata(&db)?.len() <= LIMIT, "Snapshot too large");
        Some(fs::read(db)?)
    } else {
        None
    };
    let data = files(c, p)?;
    ensure!(data.len() < 49990, "Too many files");
    let mut kinds = BTreeMap::new();
    for k in ORDER {
        kinds.insert(k, fields(k));
    }
    for v in data.values() {
        let k = s(v, "type")?;
        kinds.insert(k, fields(k));
    }
    let manifest = json!({"format":FORMAT,"projectId":p,"snapshot":snapshot.as_deref().map(hash),"files":data.len(),"editableFields":kinds});
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().context("Missing folder")?)?;
    let mut zip = ZipWriter::new(tmp.as_file_mut());
    let mut total = 0;
    let mut add = |name: &str, b: &[u8]| -> Result<()> {
        total += b.len() as u64;
        ensure!(total <= LIMIT, "ZIP content exceeds 512 MiB");
        zip.start_file(
            name,
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
        )?;
        zip.write_all(b)?;
        Ok(())
    };
    add("manifest.json", &serde_json::to_vec_pretty(&manifest)?)?;
    if let Some(bytes) = snapshot {
        add("snapshot.sqlite", &bytes)?;
    }
    add(
        "schemas/item.json",
        &serde_json::to_vec_pretty(
            &json!({"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","required":["format","projectId","type","base","data"],"properties":{"format":{"const":FORMAT},"projectId":{"type":"string","format":"uuid"},"type":{"type":"string"},"base":{"type":["string","null"]},"data":{"type":"object"},"archive":{"type":"boolean"}}}),
        )?,
    )?;
    let mut schemas = BTreeMap::new();
    for k in ORDER {
        let mut properties = BTreeMap::new();
        for field in fields(k).split_whitespace() {
            let ty = match field {
                "cells" | "columns" | "criterionIds" | "outcomeIds" | "refs" => "array",
                "model" | "data" | "detail" => "object",
                "order" => "integer",
                _ => "string",
            };
            properties.insert(field, json!({"type":[ty,"null"]}));
        }
        let key = if k == "knowledge/placements" {
            "noteId"
        } else {
            "id"
        };
        properties.insert(key, json!({"type":"string","format":"uuid"}));
        schemas.insert(
            k,
            json!({"type":"object","required":[key],"properties":properties}),
        );
    }
    add(
        "schemas/data.json",
        &serde_json::to_vec_pretty(
            &json!({"$schema":"https://json-schema.org/draft/2020-12/schema","$defs":schemas}),
        )?,
    )?;
    add("README.md", include_bytes!("../../../docs/REVIEW-ZIP.md"))?;
    for (name, v) in data {
        add(&name, &serde_json::to_vec_pretty(&v)?)?;
    }
    zip.finish()?;
    tmp.persist_noclobber(path)
        .context("Choose a new ZIP filename")?;
    Ok(json!({"exported":true,"files":manifest["files"]}))
}
fn read(path: &Path) -> Result<(Files, Option<Vec<u8>>)> {
    ensure!(
        fs::metadata(path)?.len() <= LIMIT + 32 * 1024 * 1024,
        "Project ZIP too large"
    );
    let mut zip = ZipArchive::new(fs::File::open(path)?)?;
    ensure!(zip.len() <= 50000, "Too many ZIP entries");
    let mut left = LIMIT;
    let mut files = Files::new();
    let mut snapshot = None;
    let mut names = BTreeSet::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i)?;
        ensure!(
            f.enclosed_name().is_some() && !f.is_symlink(),
            "Unsafe ZIP entry"
        );
        if f.is_dir() {
            continue;
        }
        let name = f.name().to_owned();
        ensure!(
            name.len() < 300
                && !name.contains("..")
                && !name.contains('\\')
                && names.insert(name.to_lowercase()),
            "Duplicate or invalid ZIP path"
        );
        ensure!(f.size() <= left, "ZIP exceeds 512 MiB");
        let mut buf = Vec::new();
        (&mut f).take(left + 1).read_to_end(&mut buf)?;
        left = left
            .checked_sub(buf.len() as u64)
            .context("Expanded ZIP too large")?;
        match name.as_str() {
            "snapshot.sqlite" => snapshot = Some(buf),
            "README.md" | "schemas/item.json" | "schemas/data.json" => {}
            _ => {
                ensure!(name.ends_with(".json"), "Unexpected file {name}");
                let v: Value = serde_json::from_slice(&buf)
                    .with_context(|| format!("Invalid JSON in {name}"))?;
                ensure!(v["format"] == FORMAT, "Unsupported format in {name}");
                files.insert(name, v);
            }
        }
    }
    Ok((files, snapshot))
}
fn apply(
    tx: &Transaction<'_>,
    p: &str,
    k: &str,
    mut v: Value,
    new: bool,
    archive: bool,
    ops: &mut Vec<Value>,
) -> Result<()> {
    v["projectId"] = json!(p);
    if archive {
        ensure!(!new, "Cannot archive new items");
        match k {
            "knowledge/records" => {
                archive_note_in(tx, &v, true)?;
            }
            "architecture/entities" | "architecture/relationships" => {
                architecture::archive_in(
                    tx,
                    p,
                    &v,
                    if k.ends_with("entities") {
                        "entity"
                    } else {
                        "edge"
                    },
                    true,
                )?;
            }
            _ => bail!("Archive is not supported for {k}"),
        }
        return Ok(());
    }
    match k {
        "knowledge/records" => {
            if new {
                v["visibility"] = json!("Local");
            }
            save_note_in(tx, &v)?;
        }
        "knowledge/collections" => {
            knowledge_collections::save_in(tx, p, &v)?;
        }
        "knowledge/placements" => {
            v["id"] = v["noteId"].take();
            if new {
                v["revision"] = json!("0");
            }
            knowledge_collections::move_note_in(tx, p, &v)?;
        }
        "tasks" => {
            let saved = collaboration::work_save(tx, p, &v)?;
            execution::legacy(tx, p, "work.save", &v, &saved)?;
        }
        "documents/records" => {
            documents::save_doc_in(tx, p, &v)?;
        }
        "documents/sections" => {
            documents::save_section_in(tx, p, &v)?;
        }
        "architecture/entities" => {
            architecture::save_entity_at_in(tx, p, &v, false)?;
        }
        "architecture/relationships" => {
            if new {
                architecture::create_edge_in(tx, p, &v)?;
            } else {
                architecture::edit_edge_in(tx, p, &v)?;
            }
        }
        "registers/metadata" => registers::review_schema(tx, p, &v, new)?,
        "registers/rows" => {
            registers::review(tx, p, id(&v, "registerId")?, &v, new)?;
        }
        "lab/library" | "lab/designs" => intelligence::lab::import(tx,p,&k[4..],&v,new)?,
        "semantic/tags" | "semantic/classifications" | "semantic/links" => {
            let mut a = json!({"id":v["id"],"revision":v["revision"]});
            match k {
                "semantic/tags" => {
                    a["op"] = json!("tag.save");
                    a["name"] = v["name"].take();
                }
                "semantic/classifications" => {
                    a["op"] = json!("classify");
                    a["domain"] = v["domain"].take();
                    if new {
                        a["revision"] = json!("0");
                    }
                    for key in ["metadata", "aliases", "tags","specs"] {
                        if let Some(value) = v["data"].get(key) {
                            a[key] = value.clone();
                        }
                    }
                }
                _ => {
                    a["op"] = json!(if new { "link.create" } else { "link.update" });
                    for key in ["fromKind", "fromId", "targetKind", "targetId", "relation"] {
                        a[key] = v[key].take();
                    }
                    for key in ["rationale", "scope", "provenance"] {
                        if let Some(value) = v["detail"].get(key) {
                            a[key] = value.clone();
                        }
                    }
                }
            }
            intelligence::apply(
                tx,
                p,
                &json!({"write":true,"architecture":true,"architectureWrite":true,"collaboration":true,"plan":true}),
                &a,
            )?;
        }
        _ => {
            let op = match k {
                "plan/plan" => {
                    if new {
                        "createPlan"
                    } else {
                        "updatePlan"
                    }
                }
                "plan/outcome" => "putOutcome",
                "plan/criterion" => "putCriterion",
                "plan/increment" => "putIncrement",
                "plan/work" => {
                    if new {
                        "attachWork"
                    } else {
                        "patchWork"
                    }
                }
                "plan/dependency" => "putDependency",
                _ => bail!("Read-only file"),
            };
            let mut a = json!({"op":op,"id":v["id"],"reason":"Reviewed project ZIP"});
            if !new {
                a["revision"] = v[if k == "plan/plan" {
                    "planRevision"
                } else {
                    "revision"
                }]
                .clone();
            }
            for f in fields(k).split_whitespace() {
                if let Some(value) = v.get(f) {
                    a[f] = value.clone();
                }
            }
            if k == "plan/work" {
                a["linkRevision"] = v["revision"].clone();
                a["revision"] = collaboration::work(tx, p, id(&v, "id")?)?["revision"].clone();
            }
            ops.push(a);
        }
    }
    Ok(())
}
const ORDER: [&str; 21] = [
    "knowledge/collections",
    "knowledge/records",
    "knowledge/placements",
    "tasks",
    "documents/records",
    "documents/sections",
    "architecture/entities",
    "architecture/relationships",
    "registers/metadata",
    "registers/rows",
    "plan/plan",
    "plan/outcome",
    "plan/increment",
    "plan/criterion",
    "plan/work",
    "plan/dependency",
    "semantic/tags",
    "semantic/classifications",
    "semantic/links",
    "lab/library",
    "lab/designs",
];
pub(super) fn run(c: &mut Connection, m: &str, a: &Value) -> Result<Value> {
    let path = Path::new(field(a, "path", 16384, true)?);
    if m == "review.export" {
        let tx = c.transaction()?;
        return export(&tx, id(a, "projectId")?, path, a["full"] != false);
    }
    let (mut incoming, snapshot) = read(path)?;
    let manifest = incoming.remove("manifest.json").unwrap_or(Value::Null);
    let p = id(
        incoming.values().next().context("Empty review ZIP")?,
        "projectId",
    )?
    .to_owned();
    let p = p.as_str();
    ensure!(
        manifest.is_null() || manifest["projectId"] == p,
        "Manifest belongs to another project"
    );
    let committing = m == "review.apply";
    let before: i64 = c.query_row("PRAGMA data_version", [], |r| r.get(0))?;
    if committing {
        backup::create(c, Path::new(field(a, "backupPath", 16384, true)?))?;
    }
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    ensure!(
        before == tx.query_row("PRAGMA data_version", [], |r| r.get::<_, i64>(0))?,
        "Workspace changed during backup"
    );
    let fresh = !tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)",
        [p],
        |r| r.get::<_, bool>(0),
    )?;
    let snapshot_hash = if fresh {
        ensure!(
            manifest["files"] == incoming.len(),
            "New projects require the complete ZIP"
        );
        let bytes = snapshot.context("Missing full project snapshot")?;
        let h = hash(&bytes);
        ensure!(manifest["snapshot"] == h, "Snapshot checksum mismatch");
        let dir = tempfile::tempdir()?;
        let db = dir.path().join("package.sqlite");
        fs::write(&db, bytes)?;
        let mut clean = init(Connection::open_in_memory()?)?;
        let receipt = project_package::import(&mut clean, &db)?;
        ensure!(receipt["project"]["id"] == p, "Snapshot identity mismatch");
        project_package::copy_into(&clean, &tx, p, true)?;
        h
    } else {
        ensure!(
            a["projectId"] == p,
            "Select the matching project before importing this ZIP"
        );
        String::new()
    };
    let current = files(&tx, p)?;
    if fresh {
        ensure!(
            current.keys().all(|n| incoming.contains_key(n)),
            "Incomplete full project ZIP"
        );
    }
    let project = get_project(&tx, p)?;
    let mut digest = Sha256::new();
    digest.update(snapshot_hash);
    digest.update(project.to_string());
    for (name, item) in &incoming {
        digest.update(name);
        digest.update(pin(item));
        if let Some(old) = current.get(name) {
            digest.update(s(old, "base")?);
        }
    }
    let token = format!("{:x}", digest.finalize());
    let mut preview = Vec::new();
    let mut jobs = vec![];
    let mut conflicts = 0;
    for (name, item) in &incoming {
        ensure!(item["projectId"] == p, "Mixed project IDs");
        let k = s(item, "type")?;
        let data = &item["data"];
        let base = &item["base"];
        ensure!(
            item.get("base").is_some() && item.get("archive").is_none_or(Value::is_boolean),
            "Invalid review envelope {name}"
        );
        let archive = item["archive"] == true;
        let old = current.get(name);
        if let Some(o) = old {
            ensure!(o["type"] == k, "Wrong type for {name}");
            if !archive && (base == &pin(data) || data == &o["data"]) {
                continue;
            }
            if base != &o["base"] {
                conflicts += 1;
                preview.push(json!({"action":"Conflict","path":name}));
                continue;
            }
        } else {
            if !base.is_null() {
                if !archive && base == &pin(data) {
                    continue;
                }
                conflicts += 1;
                preview.push(json!({"action":"Missing locally","path":name}));
                continue;
            }
        }
        let rank = ORDER
            .iter()
            .position(|v| *v == k)
            .with_context(|| format!("Read-only file: {name}"))?;
        let key = id(
            data,
            if k == "knowledge/placements" {
                "noteId"
            } else {
                "id"
            },
        )?;
        let identity = match k {
            "registers/rows" => format!("{}-{key}", id(data, "registerId")?),
            "semantic/classifications" => format!("{}-{key}", s(data, "domain")?),
            _ => key.to_owned(),
        };
        ensure!(
            name == &format!("{k}/{identity}.json"),
            "Expected {k}/{identity}.json"
        );
        let mut changed = vec![];
        let allowed = fields(k).split_whitespace().collect::<Vec<_>>();
        for (field, val) in data.as_object().context("Expected object")? {
            if old.is_some_and(|o| o["data"].get(field) == Some(val)) {
                continue;
            }
            if old.is_none()
                && matches!(
                    field.as_str(),
                    "id" | "noteId"
                        | "registerId"
                        | "domain"
                        | "documentId"
                        | "parentId"
                        | "fromId"
                        | "targetKind"
                        | "targetId"
                        | "relation"
                        | "source"
                        | "fromKind"
                )
            {
                continue;
            }
            ensure!(
                allowed.contains(&field.as_str()),
                "Protected field {field} in {name}"
            );
            changed.push(field.clone());
        }
        if let Some(o) = old {
            ensure!(
                o["data"]
                    .as_object()
                    .unwrap()
                    .keys()
                    .all(|f| data.get(f).is_some()),
                "Keep all fields of {name}"
            );
        }
        ensure!(
            !archive || changed.is_empty(),
            "Archive separately from edits"
        );
        let action = if archive {
            "Archive"
        } else if old.is_none() {
            "Create"
        } else {
            "Update"
        };
        let title = ["title", "name", "statement", "productGoal"]
            .iter()
            .find_map(|k| data[*k].as_str())
            .unwrap_or("")
            .chars()
            .take(100)
            .collect::<String>();
        let changes = changed
            .iter()
            .take(6)
            .map(|key| {
                let clip = |v: &Value| {
                    let raw = v.to_string();
                    let mut t = raw.chars().take(110).collect::<String>();
                    if t.len() < raw.len() {
                        t.push('…');
                    }
                    t
                };
                match old {
                    Some(o) => format!("{key}: {} → {}", clip(&o["data"][key]), clip(&data[key])),
                    None => format!("{key}: {}", clip(&data[key])),
                }
            })
            .collect::<Vec<_>>();
        preview.push(
            json!({"action":action,"path":name,"title":title,"fields":changed,"changes":changes}),
        );
        jobs.push((rank, name, k, data, old.is_none(), archive));
    }
    if conflicts == 0 {
        // Parent folders and document sections must precede children, irrespective of ZIP order.
        let parents: BTreeMap<_, _> = jobs
            .iter()
            .filter(|j| matches!(j.2, "knowledge/collections" | "documents/sections"))
            .map(|j| ((j.2, j.3["id"].as_str().unwrap()), j.3["parentId"].as_str()))
            .collect();
        jobs.sort_by_key(|j| {
            let mut depth = 0;
            let mut next = j.3["parentId"].as_str();
            while let Some(parent) = next {
                depth += 1;
                if depth > 64 {
                    break;
                }
                next = parents.get(&(j.2, parent)).copied().flatten();
            }
            (j.0, depth)
        });
        let mut ops = vec![];
        for (_, name, k, data, new, archive) in jobs {
            if k.starts_with("semantic/") && !ops.is_empty() {
                execution::review(&tx, p, &ops)?;
                ops.clear();
            }
            apply(&tx, p, k, data.clone(), new, archive, &mut ops)
                .map_err(|e| anyhow!("{name}: {e:#}"))?;
        }
        execution::review(&tx, p, &ops)?;
        project_package::validate_scope(&tx, p)?;
        ensure!(
            !tx.prepare("PRAGMA foreign_key_check")?.exists([])?,
            "Broken references"
        );
    }
    let report = json!({"project":project["name"],"fresh":fresh,"files":incoming.len(),"changed":preview.len(),"conflicts":conflicts,"preview":preview,"token":token});
    if committing {
        ensure!(
            conflicts == 0 && a["token"] == token,
            "Preview changed. Review the ZIP again."
        );
        tx.commit()?;
    }
    Ok(report)
}
