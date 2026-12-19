//! Bounded project reads and transactional edits over the native records.
use super::*;
pub(crate) mod foundations;
mod graph;
pub(crate) mod lab;
mod usage;
pub(super) mod versions;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};

pub(super) const TABLES: &[&str] = &[
    "knowledge_sharing",
    "semantic_links",
    "project_tags",
    "classifications",
    "project_edits",
];
pub(super) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch("
 CREATE TABLE knowledge_sharing(project_id TEXT NOT NULL REFERENCES projects(id), kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(project_id,kind,id));
 CREATE TABLE semantic_links(project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
 from_kind TEXT NOT NULL, from_id TEXT NOT NULL, relation TEXT NOT NULL, target_kind TEXT NOT NULL, target_id TEXT NOT NULL,
 detail TEXT NOT NULL CHECK(json_valid(detail)), revision INTEGER NOT NULL, archived INTEGER NOT NULL,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(project_id,id));
 CREATE UNIQUE INDEX semantic_unique ON semantic_links(project_id,from_kind,from_id,relation,target_kind,target_id,json_extract(detail,'$.scope')) WHERE archived=0;
 CREATE INDEX semantic_in ON semantic_links(project_id,target_kind,target_id);
 CREATE TABLE project_tags(project_id TEXT NOT NULL REFERENCES projects(id),id TEXT NOT NULL,name TEXT NOT NULL,normalized TEXT NOT NULL,revision INTEGER NOT NULL,
 PRIMARY KEY(project_id,id), UNIQUE(project_id,normalized));
 CREATE TABLE classifications(project_id TEXT NOT NULL REFERENCES projects(id),kind TEXT NOT NULL,id TEXT NOT NULL,
 revision INTEGER NOT NULL,data TEXT NOT NULL CHECK(json_valid(data)), PRIMARY KEY(project_id,kind,id));
 CREATE TABLE project_edits(project_id TEXT NOT NULL REFERENCES projects(id),id TEXT NOT NULL,digest TEXT NOT NULL, failed TEXT NOT NULL, PRIMARY KEY(project_id,id));
 PRAGMA user_version=27;")?;
    tx.commit()?;
    Ok(())
}
pub(super) fn set_shared(c: &Connection, p: &str, k: &str, i: &str, yes: bool) -> Result<()> {
    c.execute(
        if yes {
            "INSERT OR IGNORE INTO knowledge_sharing VALUES(?,?,?)"
        } else {
            "DELETE FROM knowledge_sharing WHERE project_id=? AND kind=? AND id=?"
        },
        params![p, k, i],
    )?;
    Ok(())
}
pub(super) fn is_shared(c: &Connection, p: &str, k: &str, i: &str) -> Result<bool> {
    Ok(c.query_row(
        "SELECT EXISTS(SELECT 1 FROM knowledge_sharing WHERE project_id=? AND kind=? AND id=?)",
        params![p, k, i],
        |r| r.get(0),
    )?)
}
fn folders(c: &Connection, p: &str) -> Result<BTreeMap<String, Value>> {
    let mut st=c.prepare("WITH RECURSIVE tree(id,parent_id,name,revision,path,depth) AS (
 SELECT id,parent_id,name,revision,name,1 FROM knowledge_collections WHERE project_id=?1 AND parent_id IS NULL
 AND id IN (SELECT id FROM knowledge_sharing WHERE project_id=?1 AND kind='collection')
 UNION ALL SELECT k.id,k.parent_id,k.name,k.revision,t.path||' / '||k.name,t.depth+1
 FROM knowledge_collections k JOIN tree t ON t.id=k.parent_id
 JOIN knowledge_sharing s ON s.id=k.id AND s.project_id=k.project_id AND s.kind='collection'
 WHERE k.project_id=?1 AND t.depth<6)
 SELECT t.*,(SELECT COUNT(*) FROM note_collection_positions pos JOIN notes n ON pos.note_id=n.id
 WHERE pos.project_id=?1 AND pos.collection_id=t.id AND n.visibility='AI' AND n.archived=0) FROM tree t")?;
    let mut result=st.query_map([p],|r|{
  let key:String=r.get(0)?;
  Ok((key.clone(),json!({"id":key,"parentId":r.get::<_,Option<String>>(1)?,"name":r.get::<_,String>(2)?,"revision":r.get::<_,i64>(3)?.to_string(),
  "path":r.get::<_,String>(4)?,"depth":r.get::<_,i64>(5)?,"records":r.get::<_,i64>(6)?,"total":r.get::<_,i64>(6)?})))
 })?.collect::<rusqlite::Result<BTreeMap<_,_>>>()?;
    for d in (2..=6).rev() {
        let counts = result
            .values()
            .filter(|v| v["depth"] == d)
            .map(|v| {
                (
                    v["parentId"].as_str().unwrap().to_owned(),
                    v["total"].as_i64().unwrap(),
                )
            })
            .collect::<Vec<_>>();
        for (parent, count) in counts {
            let top = result.get_mut(&parent).unwrap();
            top["total"] = json!(top["total"].as_i64().unwrap() + count);
        }
    }
    Ok(result)
}
fn branch(all: &BTreeMap<String, Value>, root: &str, recursive: bool) -> Result<HashSet<String>> {
    ensure!(all.contains_key(root), "Collection outside visible scope");
    let mut ids = HashSet::from([root.to_owned()]);
    if recursive {
        for _ in 1..6 {
            for (k, v) in all {
                if v["parentId"]
                    .as_str()
                    .is_some_and(|parent| ids.contains(parent))
                {
                    ids.insert(k.clone());
                }
            }
        }
    }
    Ok(ids)
}
fn paginate(a: &Value, rows: Vec<Value>, mut meta: Value) -> Result<Value> {
    let (l, o) = page(a);
    meta["total"] = json!(rows.len());
    let rows = if let Some(fields) = a["fields"].as_array() {
        ensure!(
            !fields.is_empty()
                && fields.len() <= 32
                && fields.iter().all(Value::is_string)
                && a["view"] != "changes",
            "Use 1..32 selected fields, except on change manifests"
        );
        rows.into_iter()
            .map(|mut row| {
                if let Some(object) = row.as_object_mut() {
                    object.retain(|k, _| {
                        k == "id" || k == "domain" || fields.iter().any(|f| f == k.as_str())
                    });
                }
                row
            })
            .collect()
    } else {
        rows
    };
    let total = rows.len();
    let mut page = rows
        .into_iter()
        .skip(o as usize)
        .take(l as usize)
        .collect::<Vec<_>>();
    // Measure one full page in the common case. A bounded binary search avoids
    // serializing every prefix of a large page.
    let envelope = |slice: &[Value]| {
        let mut result = meta.clone();
        result["items"] = json!(slice);
        let next = o as usize + slice.len();
        result["nextOffset"] = json!((next < total).then_some(next));
        result
    };
    let b = context::budget(a);
    let mut hi = page.len();
    let mut lo = 0;
    let whole = envelope(&page);
    if context::fits(&whole, b)? {
        return Ok(whole);
    }
    while lo + 1 < hi {
        let mid = (lo + hi) / 2;
        if context::fits(&envelope(&page[..mid]), b)? {
            lo = mid
        } else {
            hi = mid
        }
    }
    ensure!(lo > 0, "Increase budgetBytes or narrow the request");
    page.truncate(lo);
    context::bounded(envelope(&page), b)
}
fn collections(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    let all = folders(c, p)?;
    let mut rows: Vec<_> = if let Some(root) = a["collectionId"].as_str() {
        let ids = branch(&all, root, a["recursive"] == true)?;
        all.into_values()
            .filter(|v| ids.contains(v["id"].as_str().unwrap()) || v["parentId"] == root)
            .collect()
    } else {
        all.into_values().collect()
    };
    rows.sort_by(|x, y| x["path"].as_str().cmp(&y["path"].as_str()));
    let unfiled:i64=c.query_row("SELECT count(*) FROM notes n LEFT JOIN note_collection_positions k ON n.id=k.note_id WHERE n.project_id=? AND n.visibility='AI' AND n.archived=0 AND k.collection_id IS NULL",[p],|r|r.get(0))?;
    paginate(a, rows, json!({"unfiled":unfiled}))
}
fn require_note(c: &Connection, p: &str, i: &str, archived: bool) -> Result<String> {
    c.query_row("SELECT revision FROM notes WHERE project_id=? AND id=? AND visibility='AI' AND archived=? AND kind!='Rule'",params![p,i,archived],|r|r.get::<_,i64>(0)).map(|n|n.to_string()).context("Record outside visible scope")
}
fn decide(tx: &Transaction<'_>, p: &str, a: &Value, correct: bool) -> Result<Value> {
    let link = id(a, "linkId")?;
    let before = id(a, "id")?;
    let after = id(a, "successorId")?;
    ensure!(
        a["revision"] == require_note(tx, p, before, false)?
            && a["successorRevision"] == require_note(tx, p, after, false)?,
        "Stale decision revision"
    );
    if correct {
        let old = chronology::get_link(tx, p, link)?;
        ensure!(
            old["predecessorId"] == before
                && old["successorId"] == after
                && old["correctedAt"].is_null(),
            "Expected active decision link"
        );
        chronology::correct_in(tx, p, a)?;
        set_shared(tx, p, "correction", link, true)?;
    } else {
        ensure!(
            chronology::get_link(tx, p, link).is_err(),
            "Use a new link ID"
        );
        chronology::supersede_in(tx, p, a)?;
        set_shared(tx, p, "rationale", link, true)?;
    }
    Ok(
        json!({"id":link,"revision":require_note(tx,p,before,false)?,"successorRevision":require_note(tx,p,after,false)?}),
    )
}
pub(super) fn apply(tx: &Transaction<'_>, p: &str, g: &Value, input: &Value) -> Result<Value> {
    let mut a = input.clone();
    let op = s(input, "op")?;
    let i = id(input, "id")?;
    a["projectId"] = json!(p);
    a["blockAccess"] = json!({"architecture":g["architecture"],"collaboration":g["collaboration"],"registerId":g["registerId"]});
    a["sharedDocumentId"] = g["documentId"].clone();
    a["collaborationShared"] = g["collaboration"].clone();
    a["repositoryScope"] = g["repositoryScope"].clone();
    let arch = op.starts_with("lab.") || op == "foundation.update" || op.starts_with("entity.") || op.starts_with("edge.");
    ensure!(
        if arch {
            g["architectureWrite"] == true
        } else {
            g["write"] == true
        },
        "Operation not enabled"
    );
    let v = match op {
        _ if op.starts_with("lab.") => return lab::write(tx,p,g,&a),
        "foundation.update" => return foundations::write(tx, p, &a),
        "baseline.create" | "baseline.remove" | "proposal.save" | "proposal.discard"
        | "proposal.merge" => return versions::write(tx, p, g, input),
        "collection.save" | "collection.remove" | "note.move" => {
            let all = folders(tx, p)?;
            let moving = op == "note.move";
            let key = if moving { "collectionId" } else { "parentId" };
            if !a[key].is_null() {
                ensure!(
                    all.contains_key(id(&a, key)?),
                    "Collection outside visible scope"
                );
            }
            if moving {
                require_note(tx, p, i, false)?;
                let current:Option<String>=tx.query_row("SELECT collection_id FROM note_collection_positions WHERE project_id=? AND note_id=?",params![p,i],|r|r.get(0)).optional()?.flatten();
                ensure!(
                    current.is_none_or(|k| all.contains_key(&k)),
                    "Placement outside visible scope"
                );
                knowledge_collections::move_note_in(tx, p, &a)?
            } else if op == "collection.remove" {
                ensure!(all.contains_key(i)&&tx.execute("DELETE FROM knowledge_collections WHERE project_id=?1 AND id=?2 AND revision=?3 AND NOT EXISTS(SELECT 1 FROM knowledge_collections WHERE parent_id=?2) AND NOT EXISTS(SELECT 1 FROM note_collection_positions WHERE collection_id=?2)",params![p,i,rev(&a)?])?==1,"Only an empty shared leaf at the current revision can be removed");
                set_shared(tx, p, "collection", i, false)?;
                json!({"removed":true})
            } else {
                ensure!(
                    a["revision"].is_null() || all.contains_key(i),
                    "Collection outside visible scope"
                );
                ensure!(a.get("parentId").is_some(), "Specify parentId or null");
                a["shared"] = json!(true);
                knowledge_collections::save_in(tx, p, &a)?
            }
        }
        "decision.supersede" | "decision.correct" => {
            return decide(tx, p, &a, op.ends_with("correct"))
        }
        "note.create" | "note.update" => {
            if !a["collectionId"].is_null() {
                ensure!(
                    op == "note.create" && folders(tx, p)?.contains_key(id(&a, "collectionId")?),
                    "Use note.move with a shared folder"
                );
            }
            context::write_record(
                tx,
                if op == "note.create" {
                    "context.create"
                } else {
                    "context.update"
                },
                &a,
            )?
        }
        "note.archive" | "note.restore" => {
            let restore = op == "note.restore";
            require_note(tx, p, i, restore)?;
            archive_note_in(tx, &a, !restore)?
        }
        "entity.create" => {
            ensure!(a["revision"].is_null(), "Create requires a fresh ID");
            architecture::save_entity_at_in(tx, p, &a, false)?
        }
        "entity.update" => {
            let merged = architecture::shared_patch(tx, p, i, &a)?;
            architecture::save_entity_at_in(tx, p, &merged, false)?
        }
        "entity.archive" | "entity.restore" => {
            architecture::archive_in(tx, p, &a, "entity", op == "entity.archive")?
        }
        "edge.create" => {
            architecture::shared_edge_scope(tx, p, &a, &a)?;
            architecture::create_edge_in(tx, p, &a)?
        }
        "edge.update" | "edge.archive" | "edge.restore" => {
            architecture::shared_edge_scope(tx, p, &a, &architecture::edge(tx, p, i)?)?;
            if op == "edge.update" {
                architecture::edit_edge_in(tx, p, &a)?
            } else {
                architecture::archive_in(tx, p, &a, "edge", op == "edge.archive")?
            }
        }
        "tag.save" | "tag.merge" | "tag.remove" | "classify" | "link.create" | "link.update"
        | "link.archive" | "link.restore" => return graph::write(tx, p, g, &a),
        _ => bail!("Unknown edit operation"),
    };
    Ok(json!({"id":i,"revision":v["revision"]}))
}
fn edit(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let g = &a["_grant"];
    let request = id(a, "requestId")?;
    let ops = a["operations"].as_array().context("Expected operations")?;
    ensure!(
        (1..=100).contains(&ops.len()),
        "Provide 1 to 100 operations"
    );
    let mode = a["mode"].as_str().unwrap_or("atomic");
    ensure!(
        matches!(mode, "atomic" | "preview" | "independent"),
        "Invalid edit mode"
    );
    let digest = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&json!([mode, ops, g]))?)
    );
    let tx = c.transaction()?;
    let saved: Option<(String, String)> = tx
        .query_row(
            "SELECT digest,failed FROM project_edits WHERE project_id=? AND id=?",
            params![p, request],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((old, failed)) = saved {
        ensure!(
            digest == old,
            "Request ID reused with different intent or scope"
        );
        return context::bounded(
            json!({"replayed":true,"requestId":request,"mode":mode,"failedIndices":serde_json::from_str::<Value>(&failed)?}),
            context::budget(a),
        );
    }
    let mut items = Vec::new();
    for (index, input) in ops.iter().enumerate() {
        if mode == "independent" {
            tx.execute_batch("SAVEPOINT item")?;
        }
        match apply(&tx, p, g, input) {
            Ok(v) => items.push(v),
            Err(error) if mode == "independent" => {
                tx.execute_batch("ROLLBACK TO item")?;
                items.push(json!({"index":index,"error":error.to_string()}));
            }
            Err(error) => bail!("Operation {index}: {error}"),
        }
        if mode == "independent" {
            tx.execute_batch("RELEASE item")?;
        }
    }
    let result = context::bounded(
        json!({"items":items,"mode":mode,"requestId":request}),
        context::budget(a),
    )?;
    if mode != "preview" {
        let failed = items
            .iter()
            .enumerate()
            .filter_map(|(j, r)| r.get("error").map(|_| j))
            .collect::<Vec<_>>();
        tx.execute(
            "INSERT INTO project_edits VALUES(?,?,?,?)",
            params![p, request, digest, json!(failed).to_string()],
        )?;
        tx.commit()?;
    }
    Ok(result)
}

fn decisions(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    let mut view = chronology::shared_links(c, a)?;
    if a["followSuccessors"] == true {
        return Ok(view);
    }
    for row in view["items"]
        .as_array_mut()
        .context("Expected decision links")?
    {
        let key = id(row, "id")?.to_owned();
        let link = chronology::get_link(c, p, &key)?;
        for field in ["rationale", "correction"] {
            if is_shared(c, p, field, &key)? {
                row[field] = link[field].clone();
            }
        }
    }
    while !context::fits(&view, context::budget(a))? {
        let rows = view["items"]
            .as_array_mut()
            .context("Expected decision links")?;
        ensure!(
            rows.len() > 1,
            "Increase budgetBytes to read shared rationale"
        );
        rows.pop();
        let next = page(a).1 + rows.len() as i64;
        view["nextOffset"] = json!(next);
    }
    Ok(view)
}
fn records(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    let all = folders(c, p)?;
    let wanted = a["collectionId"]
        .as_str()
        .map(|root| branch(&all, root, a["recursive"] == true))
        .transpose()?;
    let query = fold_search_text(a["query"].as_str().unwrap_or("").trim());
    let mut st=c.prepare("SELECT n.id,n.kind,n.title,n.revision,n.provenance,n.updated_at,k.collection_id,coalesce(k.revision,0),n.summary,
 EXISTS(SELECT 1 FROM decision_links d JOIN notes x ON x.id=d.successor_id AND x.visibility='AI' AND x.archived=0 WHERE d.project_id=n.project_id AND d.predecessor_id=n.id AND d.corrected_at IS NULL)
 FROM notes n LEFT JOIN note_collection_positions k ON n.id=k.note_id AND k.project_id=n.project_id
 WHERE n.project_id=?1 AND n.visibility='AI' AND n.archived=?2
 AND (?3='' OR n.id=?3 OR search_text_contains(n.title,?3) OR search_text_contains(n.summary,?3) OR search_text_contains(n.body,?3))
 ORDER BY n.updated_at DESC,n.id")?;
    let mut rows = st.query(params![p, a["archived"] == true, query])?;
    let mut hits = Vec::new();
    while let Some(r) = rows.next()? {
        let key: String = r.get(0)?;
        let folder: Option<String> = r.get(6)?;
        if a["unfiled"] == true && folder.is_some()
            || wanted
                .as_ref()
                .is_some_and(|ids| !folder.as_ref().is_some_and(|k| ids.contains(k)))
        {
            continue;
        }
        let title: String = r.get(2)?;
        let mut v = json!({"id":key,"kind":r.get::<_,String>(1)?,"title":title,"revision":r.get::<_,i64>(3)?.to_string(),
  "provenance":r.get::<_,String>(4)?,"updatedAt":r.get::<_,String>(5)?});
        if v["kind"] == "Decision" {
            v["superseded"] = json!(r.get::<_, bool>(9)?);
        }
        if folder.as_ref().is_none_or(|k| all.contains_key(k)) {
            v["collectionId"] = json!(folder);
            v["placementRevision"] = json!(r.get::<_, i64>(7)?.to_string());
        }
        if a["detail"] == true {
            v["summary"] = json!(context::clip(&r.get::<_, String>(8)?, 512));
        }
        if ["kind", "provenance", "superseded"]
            .iter()
            .any(|k| !a[*k].is_null() && a[*k] != v[*k])
        {
            continue;
        }
        if a["ids"]
            .as_array()
            .is_some_and(|ids| !ids.contains(&v["id"]))
        {
            continue;
        }
        let rank = if query == key {
            0
        } else if fold_search_text(&title) == query {
            1
        } else if fold_search_text(&title).contains(&query) {
            2
        } else {
            3
        };
        hits.push((rank, v));
    }
    hits.sort_by_key(|x| x.0);
    paginate(a, hits.into_iter().map(|(_, v)| v).collect(), json!({}))
}
fn capabilities(g: &Value) -> Value {
    let mut g = g.clone();
    if let Some(fields) = g.as_object_mut() {
        fields.remove("session");
        let repository = fields
            .remove("repositoryScope")
            .is_some_and(|v| v.is_string());
        fields.insert("repository".into(), json!(repository));
        fields.remove("githubScope");
    }
    json!({"protocol":"architect-project/1","access":g,"queries":["collections","records","decisions","capabilities","search","tags","links","impact","context","path","audit","changes","handoff","templates","specs","trace","health","drift","inventory","usage","pack","versions","compare","proposal","guide","foundations","lab"],
 "domains":graph::DOMAINS,"semanticRelations":graph::RELATIONS,
 "graph":{"link.create":"fromKind,fromId,targetKind,targetId,relation; optional scope,rationale,provenance. Any two distinct visible endpoints except entity to native targets (use edge.create). contains acyclic; use decision.supersede for succession",
 "link.update":"revision, scope/rationale/provenance","link.archive / link.restore":"revision","tag.save":"name, revision on rename","tag.merge / tag.remove":"revision, targetId on merge","classify":"domain, revision=classificationRevision (0 initially), tags (UUIDs), aliases (strings) replace, metadata scalar patch, null removes",
 "path":"domain,id,targetKind,targetId,depth 0..6. context/impact omit target. direction in/out, default both. links returns endpoint keys domain:id. search filters include domain,kind,status,metadata,tags,relatedTo (key),relation,linked,since,until."},
 "knowledgeKinds":NOTE_KINDS,"architectureKinds":architecture::KINDS,
 "architectureRelations":{"entity":["contains","depends-on","implements","exposes","uses","relates-to","produces","consumes","applies-to","alternative-to","derived-from","illustrates","supersedes","conforms-to"],
 "note":["documents","justified-by","requires","relates-to"],"work":["implements","requires","relates-to"],"documentOrSection":["documents","specifies","relates-to"],"source":["evidence"],
 "constraints":"From entity. produces/consumes target Event. applies-to, alternative-to, derived-from, illustrates, supersedes, conforms-to require UI pattern pairs. contains is acyclic."},
 "edit":{"requestId":"fresh UUID; reuse only for identical retry","mode":["atomic","preview","independent"],"operations":"1..100 objects with op and id (UUID), revisions are strings",
 "knowledge":{"collection.save":"name,parentId (null=root),revision for update; six levels, 256 folders, sibling names unique","collection.remove":"revision, empty leaf only","note.move":"collectionId (null=unfiled),revision=placementRevision","note.create":"title,kind,summary,body,provenance; optional occurredOn,collectionId","note.update":"revision,patch as update_knowledge","note.archive / note.restore":"revision","decision.supersede / decision.correct":"id=predecessor,revision,successorId,successorRevision,linkId,rationale or correction"},
 "architecture":{"lab.*":"view lab profile guide for organizing Library and Designs","foundation.update":"revision, draft fields from view foundations profile guide","entity.create":"kind,name,description,status,model","entity.update":"revision,patch as update_architecture_entity","edge.create":"fromId,relation,targetKind,targetId or source,rationale; optional cardinality","edge.update":"revision,rationale; optional cardinality","entity.archive / entity.restore / edge.archive / edge.restore":"revision"}},
 "limits":{"limit":"1..100; follow nextOffset until null","budgetBytes":"default 6144, max 32768","visibility":"AI notes, shared folders and enabled domains only. Standing rules are desktop-authored."}})
}
pub(super) fn dispatch(c: &mut Connection, m: &str, a: &Value) -> Result<Value> {
    let p = id(a, "projectId")?;
    get_project(c, p)?;
    if a["archived"] == true && a["view"] != "records" {
        ensure!(
            a["_grant"]["architectureWrite"] == true || a["_grant"]["write"] == true,
            "Archived links require write access"
        );
    }
    if a["direction"]
        .as_str()
        .is_some_and(|s| !matches!(s, "in" | "out" | "both"))
    {
        bail!("Use direction in, out or both");
    }
    if a["ids"].as_array().is_some_and(|v| v.len() > 1000) {
        bail!("Send at most 1000 IDs per query");
    }
    let mut args = a.clone();
    if args["_grant"]["transport"] == "desktop" {
        if let Ok(info) = repository::share_info(c, p) {
            args["_grant"]["repositoryScope"] = info["scopeId"].clone();
        }
    }
    if m == "project.edit" {
        return edit(c, p, &args);
    }
    if let Some(tokens) = args["tokenBudget"].as_u64() {
        ensure!(tokens >= 128, "Use a token budget of at least 128");
        args["budgetBytes"] = json!(args["budgetBytes"]
            .as_u64()
            .unwrap_or(32768)
            .min(tokens.saturating_mul(4)));
    }
    usage::query(c, p, &args)
}
fn query(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let view = s(a, "view")?;
    if matches!(view, "versions" | "proposal" | "compare") {
        return versions::query(c, p, a);
    }
    if a["branchId"].is_string() {
        let tx = c.transaction()?;
        versions::simulate(&tx, p, a)?;
        return read(&tx, p, a);
    }
    read(c, p, a)
}
fn read(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    match s(a, "view")? {
        "lab" => lab::query(c,p,a),
        "foundations" => foundations::query(c, p, a),
        "guide" => context::bounded(
            json!({
             "profiles":"templates lists fields and columns. project_edit classify with id, domain, revision=classificationRevision and specs:{risk:{probability:3,impact:4}}. Null deletes one profile. specs reads by profile or domain/id, detail=true includes data.",
             "analysis":"trace linked requirements, audit review findings, health grouped counts, drift indexed implementation rules, inventory indexed npm and Cargo dependencies. Inspection only.",
             "context":"pack by domain/id or query, depth 0..6, priority, fields, tokenBudget (~4 bytes/token) or budgetBytes. handoff uses a work id or the next task. usage returns connection counters.",
             "versioning":"project_edit baseline.create or proposal.save with new UUID id and name. Proposal requires operations (native edits or plan.update with planRevision, expectedScopeRevision and operations). Supply revision to revise. versions lists ids. proposal with versionId and detail returns operations. Use budgetBytes=32768. Join large JSON fragments by index through last=true.",
             "alternatives":"branchId simulates a saved proposal on current data. compare versionId vs current or against (another baseline), or compare branchId vs current. proposal.merge with id, revision, optional indices (zero-based). proposal.discard or baseline.remove require id and revision.",
             "privacy":"MCP baselines contain a scoped manifest. Complete portable snapshots are local only."
            }),
            context::budget(a),
        ),
        "capabilities" => context::bounded(capabilities(&a["_grant"]), context::budget(a)),
        "collections" => collections(c, p, a),
        "records" => {
            ensure!(
                a["archived"] != true || a["_grant"]["write"] == true,
                "Archived records require Knowledge write access"
            );
            records(c, p, a)
        }
        "decisions" => decisions(c, p, a),
        "handoff" | "audit" | "changes" | "search" | "tags" | "links" | "impact" | "context"
        | "path" | "templates" | "specs" | "trace" | "health" | "drift" | "inventory" | "pack" => {
            graph::query(c, p, a)
        }
        _ => bail!("Unknown view. Request capabilities"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upgrade_keeps_old_data_local_and_revisions_intact() -> Result<()> {
        let mut old = init_to_version(Connection::open_in_memory()?, 26)?;
        let p = crate::dispatch(
            &mut old,
            "project.create",
            &json!({"name":"Earlier workspace"}),
        )?["id"]
            .clone();
        let i = Uuid::new_v4().to_string();
        let folder = Uuid::new_v4().to_string();
        old.execute(
            "INSERT INTO knowledge_collections(id,project_id,name) VALUES(?,?,'Local only')",
            params![folder, p.as_str().unwrap()],
        )?;
        let record = save_note(
            &mut old,
            &json!({"id":i,"projectId":p,"title":"Previous","body":"retained","kind":"Note","collectionId":folder,"summary":"","visibility":"AI","provenance":"Declared"}),
        )?;
        let mut c = init(old)?;
        assert_eq!(get_note(&c, p.as_str().unwrap(), &i)?, record);
        let page = dispatch(
            &mut c,
            "project.query",
            &json!({"projectId":p,"view":"records"}),
        )?;
        assert_eq!(page["items"][0]["id"], i);
        assert!(!page.to_string().contains(&folder));
        let tree = dispatch(
            &mut c,
            "project.query",
            &json!({"projectId":p,"view":"collections"}),
        )?;
        assert_eq!(tree["total"], 0);
        let local = knowledge_collections::dispatch(
            &mut c,
            "knowledge.collections.list",
            &json!({"projectId":p}),
        )?;
        assert_eq!(local["items"][0]["id"], folder);
        Ok(())
    }
}

/// Portable packages include the actual tables. The JSON export contains
/// authored data only, never per-session request fingerprints.
pub(super) fn export(c: &Connection, p: &str, out: &mut impl Write) -> Result<()> {
    for (name,sql) in [
  ("labLibrary","SELECT json_object('id',project_id,'revision',cast(revision AS TEXT),'nodes',json(nodes)) FROM lab_indexes WHERE project_id=? AND area='library'"),
  ("labDesigns","SELECT json_object('id',project_id,'revision',cast(revision AS TEXT),'nodes',json(nodes)) FROM lab_indexes WHERE project_id=? AND area='designs'"),
  ("semanticLinks","SELECT json_object('id',id,'fromKind',from_kind,'fromId',from_id,'targetKind',target_kind,'targetId',target_id,'relation',relation,'detail',json(detail),'revision',cast(revision AS TEXT),'archived',archived,'createdAt',created_at,'updatedAt',updated_at) FROM semantic_links WHERE project_id=? ORDER BY id"),
  ("projectTags","SELECT json_object('id',id,'name',name,'revision',cast(revision AS TEXT)) FROM project_tags WHERE project_id=? ORDER BY id"),
  ("classifications","SELECT json_object('domain',kind,'id',id,'revision',cast(revision AS TEXT),'data',json(data)) FROM classifications WHERE project_id=? ORDER BY kind,id"),
  ("knowledgeSharing","SELECT json_object('kind',kind,'id',id) FROM knowledge_sharing WHERE project_id=? ORDER BY kind,id")
 ]{
  write!(out,",\"{name}\":[")?;
  let mut st=c.prepare(sql)?;
  let mut rows=st.query([p])?;
  let mut first=true;
  while let Some(row)=rows.next()?{
   if !first{write!(out,",")?;}first=false;
   out.write_all(row.get_ref(0)?.as_str()?.as_bytes())?;
  }
  write!(out,"]")?;
 }
    Ok(())
}

pub(super) fn validate(c: &Connection, p: &str) -> Result<()> {
    let mut check=c.prepare("WITH refs(k,i) AS (
  SELECT from_kind,from_id FROM semantic_links WHERE project_id=?1
  UNION SELECT target_kind,target_id FROM semantic_links WHERE project_id=?1
  UNION SELECT kind,id FROM classifications WHERE project_id=?1
  UNION SELECT kind,id FROM knowledge_sharing WHERE project_id=?1)
 SELECT 1 FROM refs WHERE NOT CASE k
  WHEN 'note' THEN EXISTS(SELECT 1 FROM notes WHERE project_id=?1 AND id=i)
  WHEN 'collection' THEN EXISTS(SELECT 1 FROM knowledge_collections WHERE project_id=?1 AND id=i)
  WHEN 'entity' THEN EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=?1 AND id=i)
  WHEN 'work' THEN EXISTS(SELECT 1 FROM work_items WHERE project_id=?1 AND id=i)
  WHEN 'document' THEN EXISTS(SELECT 1 FROM documents WHERE project_id=?1 AND id=i)
  WHEN 'section' THEN EXISTS(SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=?1 AND s.id=i)
  WHEN 'register' THEN EXISTS(SELECT 1 FROM registers WHERE project_id=?1 AND id=i)
  WHEN 'correction' THEN EXISTS(SELECT 1 FROM decision_links WHERE project_id=?1 AND id=i)
  WHEN 'rationale' THEN EXISTS(SELECT 1 FROM decision_links WHERE project_id=?1 AND id=i)
  ELSE EXISTS(SELECT 1 FROM execution_records WHERE project_id=?1 AND id=i AND kind=k AND k IN ('criterion','increment','outcome','candidate','evidence'))
 END LIMIT 1")?;
    ensure!(!check.exists([p])?, "Invalid project graph endpoint");
    let mut tags=c.prepare("SELECT 1 FROM classifications a,json_each(a.data,'$.tags') t WHERE a.project_id=?1 AND NOT EXISTS(SELECT 1 FROM project_tags b WHERE b.project_id=?1 AND b.id=t.value) LIMIT 1")?;
    ensure!(!tags.exists([p])?, "Unknown project tag");
    Ok(())
}

pub(super) fn containment_cycle(
    c: &Connection,
    p: &str,
    fk: &str,
    f: &str,
    tk: &str,
    t: &str,
    exclude: &str,
) -> Result<bool> {
    Ok(c.query_row("WITH RECURSIVE tree(k,i) AS (
  SELECT ?1,?2
  UNION SELECT target_kind,target_id FROM semantic_links JOIN tree ON from_kind=k AND from_id=i WHERE project_id=?3 AND relation='contains' AND archived=0
  UNION SELECT 'entity',target_id FROM architecture_edges JOIN tree ON k='entity' AND from_id=i WHERE project_id=?3 AND relation='contains' AND archived=0 AND id<>?6
 ) SELECT EXISTS(SELECT 1 FROM tree WHERE k=?4 AND i=?5)",params![tk,t,p,fk,f,exclude],|r|r.get(0))?)
}
