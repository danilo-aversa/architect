//! Project Lab hierarchy. Ordered siblings use their order in the array.
//! Only placements are stored. Entity names and project classifications stay live.
use super::*;
use std::collections::{HashMap, HashSet};

pub(crate) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch("CREATE TABLE lab_indexes(project_id TEXT NOT NULL REFERENCES projects(id),area TEXT NOT NULL CHECK(area IN ('library','designs')),revision INTEGER NOT NULL,nodes TEXT NOT NULL,PRIMARY KEY(project_id,area));PRAGMA user_version=29;")?;
    tx.commit()?;
    Ok(())
}
fn area(a: &Value) -> Result<&str> {
    let key = s(a, "profile")?;
    ensure!(
        matches!(key, "library" | "designs"),
        "Choose profile library or designs"
    );
    Ok(key)
}
fn load(c: &Connection, p: &str, key: &str) -> Result<(i64, Vec<Value>)> {
    let row: Option<(i64, String)> = c
        .query_row(
            "SELECT revision,nodes FROM lab_indexes WHERE project_id=? AND area=?",
            params![p, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((rev, data)) = row {
        Ok((rev, serde_json::from_str(&data)?))
    } else {
        Ok((0, vec![]))
    }
}
fn folder(v: &Value) -> bool {
    v.get("folder").is_some()
}
fn check(rows: &[Value]) -> Result<()> {
    let mut ids = HashSet::new();
    let mut parents = HashMap::new();
    let mut names = HashSet::new();
    for v in rows {
        let i = id(v, "id")?;
        ensure!(
            ids.insert(i)
                && v.as_object()
                    .unwrap()
                    .keys()
                    .all(|k| matches!(k.as_str(), "id" | "parentId" | "folder" | "favorite"))
                && v.get("favorite").is_none_or(Value::is_boolean),
            "Duplicate ID or invalid Lab placement"
        );
        if folder(v) {
            let name = field(v, "folder", 128, true)?.trim();
            ensure!(
                names.insert((v["parentId"].as_str(), fold_search_text(name))),
                "Folder name already in use"
            );
            parents.insert(i, v["parentId"].as_str());
        }
    }
    for v in rows {
        if v["parentId"].is_null() {
            continue;
        }
        let mut at = Some(id(v, "parentId")?);
        let mut seen = HashSet::new();
        while let Some(k) = at {
            ensure!(
                seen.insert(k) && seen.len() <= 64,
                "Folder cycle or depth above 64"
            );
            at = *parents.get(k).context("Unknown parent folder")?;
        }
    }
    Ok(())
}
pub(crate) fn validate(c: &Connection, p: &str) -> Result<()> {
    for a in ["library", "designs"] {
        check(&load(c, p, a)?.1)?;
    }
    Ok(())
}
fn save(tx: &Transaction, p: &str, key: &str, old: i64, rows: &[Value]) -> Result<()> {
    check(rows)?;
    tx.execute("INSERT INTO lab_indexes VALUES(?,?,?,?) ON CONFLICT(project_id,area) DO UPDATE SET revision=excluded.revision,nodes=excluded.nodes",params![p,key,old+1,serde_json::to_string(rows)?])?;
    Ok(())
}
pub(crate) fn import(tx: &Transaction, p: &str, key: &str, v: &Value, new: bool) -> Result<()> {
    let (old, _) = load(tx, p, key)?;
    ensure!(
        id(v, "id")? == p && if new { old == 0 } else { rev(v)? == old },
        "Stale Lab index"
    );
    let rows = v["nodes"].as_array().context("Expected placements")?;
    let mut exists=tx.prepare("SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=? AND id=? AND kind='UI pattern')")?;
    for item in rows.iter().filter(|v| !folder(v)) {
        ensure!(
            exists.query_row(params![p, id(item, "id")?], |r| r.get::<_, bool>(0))?,
            "Missing Lab item"
        );
    }
    save(tx, p, key, old, rows)
}
fn catalogue(
    c: &Connection,
    p: &str,
    key: &str,
    rows: &mut Vec<Value>,
) -> Result<HashMap<String, Value>> {
    let mut st=c.prepare("SELECT e.id,e.name,e.revision,json_extract(e.model_json,'$.ui.key'),json_extract(e.model_json,'$.ui.subtype'),json_extract(e.model_json,'$.ui.source.component'),coalesce(t.revision,0),coalesce(json_extract(t.data,'$.tags'),'[]'),e.status,e.updated_at FROM architecture_entities e LEFT JOIN classifications t ON t.project_id=e.project_id AND t.kind='entity' AND t.id=e.id WHERE e.project_id=? AND e.kind='UI pattern' AND e.archived=0 ORDER BY CASE WHEN ?='designs' THEN e.updated_at END DESC,e.name COLLATE NOCASE,e.id")?;
    let tags = graph::tag_ids(c, p)?;
    let mut known: HashSet<String> = rows
        .iter()
        .map(|r| r["id"].as_str().unwrap_or("").into())
        .collect();
    let mut items = HashMap::new();
    let mut rs = st.query(params![p, key])?;
    while let Some(r) = rs.next()? {
        let k = r.get::<_, Option<String>>(3)?.unwrap_or_default();
        let subtype = r
            .get::<_, Option<String>>(4)?
            .unwrap_or_else(|| "Pattern".into());
        let component = r.get::<_, Option<bool>>(5)?.unwrap_or(false);
        let design = matches!(subtype.as_str(), "Study" | "Prototype")
            && !component
            && !k.starts_with("component.");
        if k == "system.foundations" || design != (key == "designs") {
            continue;
        }
        let i: String = r.get(0)?;
        if known.insert(i.clone()) {
            rows.push(json!({"id":i}));
        }
        let tag_ids: Vec<String> = serde_json::from_str(r.get_ref(7)?.as_str()?)?;
        let labels = tag_ids
            .iter()
            .filter_map(|t| tags.get(t).map(|v| v["name"].clone()))
            .collect::<Vec<_>>();
        items.insert(i.clone(),json!({"id":i,"name":r.get::<_,String>(1)?,"revision":r.get::<_,i64>(2)?.to_string(),"uiKey":k,"uiSubtype":subtype,"uiSourceComponent":component,"classificationRevision":r.get::<_,i64>(6)?.to_string(),"tags":labels,"status":r.get::<_,String>(8)?,"updatedAt":r.get::<_,String>(9)?}));
    }
    Ok(items)
}
pub(super) fn query(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    ensure!(
        a["_grant"]["architecture"] == true,
        "Share Architecture to read Lab"
    );
    if a["profile"] == "guide" {
        return Ok(
            json!({"read":"view lab, profile library or designs. Follow nextOffset. Items have parentId, favorite, tags (names), revision and classificationRevision. Folders have folder (name). Null parent means root. query matches name/key/tag. tags filters by names. duplicateName flags candidates only.",
 "edit":"Architecture write. Use project_edit operations with profile, id and indexRevision string from this view. lab.folder with fresh UUID, name, optional parentId. lab.move with parentId (null=root), optional beforeId or afterId. lab.rename name, lab.remove lifts folder contents or archives one record, lab.duplicate newId and name copies a branch, lab.favorite favorite boolean. For rename/remove/duplicate of a record also pass revision. lab.tags replaces tag names using tags array and classificationRevision. Each operation increments indexRevision. Preview using mode preview."}),
        );
    }
    let key = area(a)?;
    let (version, mut rows) = load(c, p, key)?;
    let items = catalogue(c, p, key, &mut rows)?;
    let mut names = HashMap::new();
    for item in items.values() {
        *names.entry(fold_search_text(s(item, "name")?)).or_insert(0) += 1;
    }
    let q = fold_search_text(a["query"].as_str().unwrap_or(""));
    let mut result = vec![];
    for mut v in rows {
        if folder(&v) {
            v["name"] = v["folder"].clone();
        } else if let Some(item) = items.get(id(&v, "id")?) {
            v.as_object_mut()
                .unwrap()
                .extend(item.as_object().unwrap().clone());
            v["duplicateName"] = json!(names[&fold_search_text(s(item, "name")?)] > 1);
        } else {
            continue;
        }
        if !q.is_empty()
            && !["name", "uiKey", "tags"]
                .iter()
                .any(|k| fold_search_text(&v[*k].to_string()).contains(&q))
        {
            continue;
        }
        if let Some(filter) = a["tags"].as_array() {
            if !filter
                .iter()
                .all(|t| v["tags"].as_array().is_some_and(|x| x.contains(t)))
            {
                continue;
            }
        }
        result.push(v)
    }
    paginate(
        a,
        result,
        json!({"indexRevision":version.to_string(),"profile":key}),
    )
}
fn set_tags(
    tx: &Transaction,
    p: &str,
    g: &Value,
    i: &str,
    revision: &str,
    tags: &Value,
) -> Result<()> {
    let values = tags.as_array().context("Expected tag names")?;
    ensure!(values.len() <= 32, "Too many tags");
    let mut ids = vec![];
    for t in values {
        let name = t
            .as_str()
            .context("Expected a tag name")?
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let existing: Option<String> = tx
            .query_row(
                "SELECT id FROM project_tags WHERE project_id=? AND normalized=?",
                params![p, fold_search_text(&name)],
                |r| r.get(0),
            )
            .optional()?;
        let tag = if let Some(tag) = existing {
            tag
        } else {
            let tag = Uuid::new_v4().to_string();
            graph::write(tx, p, g, &json!({"op":"tag.save","id":tag,"name":name}))?;
            tag
        };
        if !ids.contains(&tag) {
            ids.push(tag);
        }
    }
    graph::write(
        tx,
        p,
        g,
        &json!({"op":"classify","domain":"entity","id":i,"revision":revision,"tags":ids}),
    )?;
    Ok(())
}
pub(super) fn write(tx: &Transaction, p: &str, g: &Value, a: &Value) -> Result<Value> {
    ensure!(g["architecture"] == true, "Share Architecture to edit Lab");
    let key = area(a)?;
    let i = id(a, "id")?;
    let (version, mut rows) = load(tx, p, key)?;
    ensure!(
        s(a, "indexRevision")? == version.to_string(),
        "Lab index changed. Refresh and retry"
    );
    let items = catalogue(tx, p, key, &mut rows)?;
    let op = s(a, "op")?;
    if op == "lab.folder" {
        ensure!(!rows.iter().any(|v|v["id"]==i)&&!tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=? AND id=?)",params![p,i],|r|r.get::<_,bool>(0))?,"Choose a fresh folder ID");
        rows.push(
            json!({"id":i,"folder":field(a,"name",128,true)?.trim(),"parentId":a["parentId"]}),
        );
    } else {
        let pos = rows
            .iter()
            .position(|v| v["id"] == i && (folder(v) || items.contains_key(i)))
            .context("Unknown Lab item")?;
        let f = folder(&rows[pos]);
        if !f && matches!(op, "lab.rename" | "lab.remove" | "lab.duplicate") {
            ensure!(
                s(a, "revision")? == items[i]["revision"],
                "Lab item changed"
            );
        }
        match op {
            "lab.move" => {
                let mut v = rows.remove(pos);
                v["parentId"] = a
                    .get("parentId")
                    .context("Specify parentId or null")?
                    .clone();
                let at = if let Some(t) = a.get("beforeId").or_else(|| a.get("afterId")) {
                    rows.iter()
                        .position(|x| x["id"] == *t && x["parentId"] == v["parentId"])
                        .context("Invalid sibling")?
                        + usize::from(a.get("afterId").is_some())
                } else {
                    rows.len()
                };
                rows.insert(at, v);
            }
            "lab.favorite" => {
                rows[pos]["favorite"] =
                    json!(a["favorite"].as_bool().context("Expected favorite")?)
            }
            "lab.tags" if !f => set_tags(tx, p, g, i, s(a, "classificationRevision")?, &a["tags"])?,
            "lab.rename" if f => rows[pos]["folder"] = json!(field(a, "name", 128, true)?.trim()),
            "lab.rename" => {
                let mut v = architecture::entity(tx, p, i)?;
                v["name"] = a["name"].clone();
                architecture::save_entity_at_in(tx, p, &v, false)?;
            }
            "lab.remove" if f => {
                let removed = rows.remove(pos);
                for v in &mut rows {
                    if v["parentId"] == i {
                        v["parentId"] = removed["parentId"].clone();
                    }
                }
            }
            "lab.remove" => {
                architecture::archive_in(tx, p, a, "entity", true)?;
            }
            "lab.duplicate" => {
                let new = id(a, "newId")?;
                ensure!(!rows.iter().any(|v| v["id"] == new), "Choose a fresh ID");
                let mut mapping = HashMap::from([(i.to_owned(), new.to_owned())]);
                let mut todo = vec![i.to_owned()];
                while let Some(next) = todo.pop() {
                    for v in &rows {
                        if v["parentId"] == next && (folder(v) || items.contains_key(id(v, "id")?))
                        {
                            let child = id(v, "id")?.to_owned();
                            mapping.insert(child.clone(), Uuid::new_v4().to_string());
                            if folder(v) {
                                todo.push(child);
                            }
                        }
                    }
                }
                let mut copies = vec![];
                for v in &rows {
                    let original = id(v, "id")?;
                    let Some(copy) = mapping.get(original) else {
                        continue;
                    };
                    let mut row = v.clone();
                    row["id"] = json!(copy);
                    if original != i {
                        row["parentId"] = json!(mapping[s(v, "parentId")?]);
                    }
                    let name = if original == i {
                        field(a, "name", if f { 128 } else { 256 }, true)?.trim()
                    } else if folder(v) {
                        s(v, "folder")?
                    } else {
                        s(&items[original], "name")?
                    };
                    if folder(v) {
                        row["folder"] = json!(name);
                    } else {
                        architecture::copy_lab(tx, p, original, copy, name)?;
                        let tags = &items[original]["tags"];
                        if tags.as_array().is_some_and(|t| !t.is_empty()) {
                            set_tags(tx, p, g, copy, "0", tags)?;
                        }
                    }
                    copies.push(row)
                }
                rows.extend(copies);
            }
            _ => bail!("Unsupported Lab operation for this item"),
        }
    }
    save(tx, p, key, version, &rows)?;
    Ok(json!({"id":i,"indexRevision":(version+1).to_string(),"newId":a["newId"]}))
}
