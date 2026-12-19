//! Project graph projection. Native edges and execution facts keep their owners.
use super::*;
mod engineering;
use std::cell::RefCell;
use std::collections::{BTreeSet, VecDeque};
use std::rc::Rc;

// A single disposable projection per Core thread. Never reuse repository
// observations, which can change independently of the SQLite connection.
thread_local! {
 static LAST:RefCell<Option<(String,Rc<Graph>)>>=const{RefCell::new(None)};
}
fn projection(c: &Connection, p: &str, g: &Value, archived: bool) -> Result<Rc<Graph>> {
    if g["session"].is_null() || !g["repositoryScope"].is_null() || !c.is_autocommit() {
        return Ok(Rc::new(Graph::load(c, p, g, archived)?));
    }
    let version: i64 = c.query_row("PRAGMA data_version", [], |r| r.get(0))?;
    let stamp = digest(&json!([
        execution::project_ref(c, p)?,
        g,
        archived,
        version,
        c.total_changes()
    ]));
    LAST.with(|slot| {
        if let Some((_, graph)) = slot.borrow().as_ref().filter(|(k, _)| *k == stamp) {
            return Ok(graph.clone());
        }
        let graph = Rc::new(Graph::load(c, p, g, archived)?);
        slot.replace(Some((stamp, graph.clone())));
        Ok(graph)
    })
}

pub(super) const RELATIONS: &[&str] = &[
    "depends-on",
    "requires",
    "implements",
    "satisfies",
    "defines",
    "documents",
    "justified-by",
    "derived-from",
    "constrains",
    "conflicts-with",
    "affects",
    "validates",
    "verified-by",
    "mitigates",
    "resolves",
    "alternative-to",
    "contains",
    "uses",
    "references",
    "relates-to",
];
pub(super) const DOMAINS: &[&str] = &[
    "note",
    "entity",
    "work",
    "document",
    "section",
    "outcome",
    "criterion",
    "increment",
    "evidence",
    "candidate",
    "register",
];
fn key(k: &str, i: &str) -> String {
    format!("{k}:{i}")
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
fn one(c: &Connection, p: &str, g: &Value, k: &str, i: &str) -> Result<()> {
    let sql=match k{
 "note"=>"SELECT 1 FROM notes WHERE project_id=?1 AND id=?2 AND visibility='AI' AND archived=0",
 "entity" if g["architecture"]==true=>"SELECT 1 FROM architecture_entities WHERE project_id=?1 AND id=?2 AND archived=0",
 "work" if g["collaboration"]==true=>"SELECT 1 FROM work_items WHERE project_id=?1 AND id=?2 AND status!='Archived'",
 "document"=>"SELECT 1 FROM documents WHERE project_id=?1 AND id=?2 AND id=?3 AND archived=0",
 "section"=>"SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=?1 AND s.id=?2 AND d.id=?3 AND s.archived=0 AND d.archived=0",
 "register"=>"SELECT 1 FROM registers WHERE project_id=?1 AND id=?2",
 "outcome"|"criterion"|"increment"|"evidence"|"candidate" if g["plan"]==true=>"SELECT 1 FROM execution_records WHERE project_id=?1 AND id=?2 AND kind=?3 AND coalesce(json_extract(data,'$.retired'),0)=0",
 _=>bail!("Endpoint unavailable")
 };
    let mut stmt = c.prepare_cached(sql)?;
    let found = if stmt.parameter_count() == 2 {
        stmt.exists(params![p, i])?
    } else {
        stmt.exists(params![
            p,
            i,
            if matches!(k, "document" | "section") {
                text(g, "documentId")
            } else {
                k
            }
        ])?
    };
    ensure!(found, "Endpoint unavailable");
    Ok(())
}
pub(super) fn tag_ids(c: &Connection, p: &str) -> Result<BTreeMap<String, Value>> {
    let mut q = c.prepare(
        "SELECT id,name,revision FROM project_tags WHERE project_id=? ORDER BY normalized",
    )?;
    let rows=q.query_map([p],|r|{let i:String=r.get(0)?;Ok((i.clone(),json!({"id":i,"name":r.get::<_,String>(1)?,"revision":r.get::<_,i64>(2)?.to_string(),"uses":0})))})?.collect::<rusqlite::Result<_>>()?;
    Ok(rows)
}
fn tags(v: &Value) -> impl Iterator<Item = &str> {
    v["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}
pub(super) fn write(tx: &Transaction<'_>, p: &str, g: &Value, a: &Value) -> Result<Value> {
    let i = id(a, "id")?;
    let op = s(a, "op")?;
    let revision = match op {
        "tag.save" => {
            let name = field(a, "name", 96, true)?.trim();
            let norm = fold_search_text(&name.split_whitespace().collect::<Vec<_>>().join(" "));
            ensure!(!norm.is_empty(), "Tag name required");
            if a["revision"].is_null() {
                tx.execute(
                    "INSERT INTO project_tags VALUES(?,?,?,?,1)",
                    params![p, i, name, norm],
                )?;
                1
            } else {
                let old = rev(a)?;
                ensure!(tx.execute("UPDATE project_tags SET name=?,normalized=?,revision=revision+1 WHERE project_id=? AND id=? AND revision=?",params![name,norm,p,i,old])?==1,"Stale tag");
                old + 1
            }
        }
        "tag.merge" | "tag.remove" => {
            let to = if op == "tag.merge" {
                let to = id(a, "targetId")?;
                ensure!(
                    to != i && tag_ids(tx, p)?.contains_key(to),
                    "Choose a different target tag"
                );
                Some(to)
            } else {
                None
            };
            let mut st=tx.prepare("SELECT kind,id,data FROM classifications WHERE project_id=?1 AND EXISTS(SELECT 1 FROM json_each(data,'$.tags') WHERE value=?2)")?;
            let rows = st
                .query_map(params![p, i], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for (kind, k, data) in rows {
                one(tx, p, g, &kind, &k)?;
                let mut v: Value = serde_json::from_str(&data)?;
                v["tags"] = json!(tags(&v)
                    .filter(|t| *t != i)
                    .chain(to)
                    .collect::<BTreeSet<_>>());
                tx.execute("UPDATE classifications SET data=?,revision=revision+1 WHERE project_id=? AND kind=? AND id=?",params![v.to_string(),p,kind,k])?;
            }
            ensure!(
                tx.execute(
                    "DELETE FROM project_tags WHERE project_id=? AND id=? AND revision=?",
                    params![p, i, rev(a)?]
                )? == 1,
                "Stale tag"
            );
            0
        }
        "classify" => {
            let k = s(a, "domain")?;
            one(tx, p, g, k, i)?;
            let mut data = json!({"tags":[],"metadata":{},"aliases":[]});
            let old=tx.query_row("SELECT revision,data FROM classifications WHERE project_id=? AND kind=? AND id=?",params![p,k,i],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?))).optional()?;
            let expected = old.as_ref().map_or(0, |x| x.0);
            ensure!(
                a["revision"] == expected.to_string(),
                "Stale classification revision"
            );
            if let Some((_, raw)) = old {
                data = serde_json::from_str(&raw)?;
            }
            if let Some(v) = a.get("metadata") {
                for (name, value) in v.as_object().context("metadata must be an object")? {
                    ensure!(
                        !name.is_empty()
                            && name.len() <= 64
                            && !matches!(
                                name.as_str(),
                                "id" | "revision"
                                    | "visibility"
                                    | "archived"
                                    | "provenance"
                                    | "kind"
                            ),
                        "Invalid metadata field"
                    );
                    if value.is_null() {
                        data["metadata"].as_object_mut().unwrap().remove(name);
                    } else {
                        ensure!(
                            value.is_string() || value.is_number() || value.is_boolean(),
                            "Expected scalar metadata"
                        );
                        data["metadata"][name] = value.clone();
                    }
                }
            }
            for field in ["tags", "aliases"] {
                if let Some(list) = a.get(field) {
                    let list = list.as_array().context("Expected array")?;
                    let mut seen = BTreeSet::new();
                    ensure!(
                        list.len() <= 64
                            && list.iter().all(|v| v.as_str().is_some_and(|x| !x
                                .trim()
                                .is_empty()
                                && x.len() <= 160
                                && seen.insert(x))),
                        "Invalid or duplicate tag or alias"
                    );
                    if field == "tags" {
                        let known = tag_ids(tx, p)?;
                        ensure!(seen.iter().all(|v| known.contains_key(*v)), "Unknown tag");
                    }
                    data[field] = json!(seen);
                }
            }
            if let Some(changes) = a.get("specs") {
                if data["specs"].is_null() {
                    data["specs"] = json!({});
                }
                for (name, doc) in changes.as_object().context("Expected profile map")? {
                    if doc.is_null() {
                        data["specs"]
                            .as_object_mut()
                            .context("Invalid profiles")?
                            .remove(name);
                    } else {
                        data["specs"][name] = doc.clone();
                    }
                }
                engineering::validate(&data["specs"])?;
            }
            ensure!(
                data.to_string().len() <= 32768,
                "Classification exceeds 32 KiB"
            );
            let mut basic = data.clone();
            basic.as_object_mut().unwrap().remove("specs");
            ensure!(
                basic.to_string().len() <= 4096,
                "Classification metadata exceeds 4096 bytes"
            );
            tx.execute("INSERT INTO classifications VALUES(?,?,?,?,?) ON CONFLICT(project_id,kind,id) DO UPDATE SET revision=excluded.revision,data=excluded.data",params![p,k,i,expected+1,data.to_string()])?;
            expected + 1
        }
        "link.create" | "link.update" | "link.archive" | "link.restore" => {
            let create = op == "link.create";
            let (fk, f, tk, t, relation, mut detail, old) = if create {
                let mut fk = s(a, "fromKind")?.to_owned();
                let mut f = id(a, "fromId")?.to_owned();
                let mut tk = s(a, "targetKind")?.to_owned();
                let mut t = id(a, "targetId")?.to_owned();
                let relation = s(a, "relation")?;
                ensure!(
                    RELATIONS.contains(&relation) && !(fk == tk && f == t),
                    "Invalid semantic link"
                );
                ensure!(
                    fk != "entity"
                        || !matches!(
                            tk.as_str(),
                            "entity" | "note" | "work" | "document" | "section"
                        ),
                    "Use edge.create for native architecture links"
                );
                if symmetric(relation) && (&tk, &t) < (&fk, &f) {
                    std::mem::swap(&mut fk, &mut tk);
                    std::mem::swap(&mut f, &mut t);
                }
                (
                    fk,
                    f,
                    tk,
                    t,
                    relation.to_owned(),
                    json!({"scope":"","provenance":"Declared","rationale":""}),
                    0,
                )
            } else {
                let (fk,f,tk,t,rel,raw)=tx.query_row("SELECT from_kind,from_id,target_kind,target_id,relation,detail FROM semantic_links WHERE project_id=? AND id=? AND revision=? AND archived=?",params![p,i,rev(a)?,op=="link.restore"],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?))).context("Link unavailable or stale")?;
                (fk, f, tk, t, rel, serde_json::from_str(&raw)?, rev(a)?)
            };
            one(tx, p, g, &fk, &f)?;
            one(tx, p, g, &tk, &t)?;
            if create || op == "link.update" {
                for name in ["rationale", "scope", "provenance"] {
                    if a.get(name).is_some() {
                        detail[name] =
                            json!(
                                field(a, name, if name == "scope" { 256 } else { 2048 }, false)?
                                    .trim()
                            );
                    }
                }
                ensure!(
                    matches!(
                        text(&detail, "provenance"),
                        "Declared" | "Observed" | "Inferred"
                    ),
                    "Invalid provenance"
                );
            }
            if relation == "contains" && op != "link.archive" {
                let cycle = containment_cycle(tx, p, &fk, &f, &tk, &t, "")?;
                ensure!(!cycle, "Containment cycle");
            }
            if create {
                tx.execute(
                    &format!("INSERT INTO semantic_links VALUES(?,?,?,?,?,?,?,?,1,0,{NOW},{NOW})"),
                    params![p, i, fk, f, relation, tk, t, detail.to_string()],
                )?;
            } else {
                tx.execute(&format!("UPDATE semantic_links SET revision=revision+1,detail=?,archived=?,updated_at={NOW} WHERE project_id=? AND id=?"),params![detail.to_string(),op=="link.archive",p,i])?;
            }
            old + 1
        }
        _ => bail!("Invalid graph operation"),
    };
    Ok(json!({"id":i,"revision":revision.to_string()}))
}
fn symmetric(r: &str) -> bool {
    matches!(r, "conflicts-with" | "alternative-to" | "relates-to")
}

#[derive(Default)]
struct Graph {
    specs: BTreeMap<String, Value>,
    orientation: Value,
    nodes: BTreeMap<String, Value>,
    edges: Vec<Value>,
    adj: BTreeMap<String, Vec<usize>>,
    vocab: BTreeMap<String, Value>,
}
impl Graph {
    fn node(
        &mut self,
        domain: &str,
        i: &str,
        title: &str,
        rev: &str,
        kind: &str,
        status: &str,
    ) -> &mut Value {
        self.nodes.entry(key(domain,i)).or_insert_with(||json!({"domain":domain,"id":i,"title":context::clip(title,512),"revision":rev,"kind":kind,"status":status,"classificationRevision":"0"}))
    }
    fn connect(
        &mut self,
        from: String,
        to: String,
        rel: &str,
        origin: &str,
        i: &str,
        revision: &str,
        detail: Value,
    ) {
        if !self.nodes.contains_key(&from) || !self.nodes.contains_key(&to) {
            return;
        }
        let idx = self.edges.len();
        self.adj.entry(from.clone()).or_default().push(idx);
        self.adj.entry(to.clone()).or_default().push(idx);
        self.edges.push(json!({"id":i,"from":from,"to":to,"relation":rel,"origin":origin,"revision":revision,"detail":detail}));
    }
    fn load(c: &Connection, p: &str, g: &Value, archived: bool) -> Result<Self> {
        let mut graph = Self {
            vocab: tag_ids(c, p)?,
            ..Self::default()
        };
        for (domain,sql) in [
   ("note","SELECT id,title,revision,kind,'',summary,provenance,updated_at FROM notes WHERE project_id=? AND archived=0 AND visibility='AI'"),
   ("entity","SELECT id,name,revision,kind,status,description,'Declared',updated_at FROM architecture_entities WHERE project_id=? AND archived=0"),
   ("work","SELECT id,printf('W-%04d · %s',number,title),revision,'Work Item',status,objective,'Declared',updated_at FROM work_items WHERE project_id=? AND status!='Archived'"),
   ("register","SELECT id,name,revision,'Register','','','Declared',updated_at FROM registers WHERE project_id=?"),
   ("document","SELECT id,title,revision,'Document','',summary,'Declared',updated_at FROM documents WHERE project_id=? AND archived=0 AND id=?"),
   ("section","SELECT s.id,s.title,s.revision,'Section','',substr(s.body,1,512),'Declared',s.updated_at FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=? AND d.id=? AND d.archived=0 AND s.archived=0")
  ]{
   if domain=="entity"&&g["architecture"]!=true||domain=="work"&&g["collaboration"]!=true{continue}
   let mut stmt=c.prepare(sql)?;
   let mut rows=if stmt.parameter_count()==2{stmt.query(params![p,text(g,"documentId")])?}else{stmt.query([p])?};
   while let Some(r)=rows.next()?{
    let n=graph.node(domain,r.get_ref(0)?.as_str()?,r.get_ref(1)?.as_str()?,&r.get::<_,i64>(2)?.to_string(),r.get_ref(3)?.as_str()?,r.get_ref(4)?.as_str()?);
    n["summary"]=json!(context::clip(r.get_ref(5)?.as_str()?,512));n["provenance"]=json!(r.get_ref(6)?.as_str()?);n["updatedAt"]=json!(r.get_ref(7)?.as_str()?);
   }
  }
        for folder in folders(c, p)?.keys() {
            let mut stmt=c.prepare_cached("SELECT note_id,revision FROM note_collection_positions WHERE project_id=? AND collection_id=?")?;
            let mut rows = stmt.query(params![p, folder])?;
            while let Some(r) = rows.next()? {
                if let Some(n) = graph.nodes.get_mut(&key("note", r.get_ref(0)?.as_str()?)) {
                    n["collectionId"] = json!(folder);
                    n["placementRevision"] = json!(r.get::<_, i64>(1)?.to_string());
                }
            }
        }
        if g["plan"] == true {
            let (mut orientation, checks) = execution::orientation(c, p)?;
            graph.execution(c, p, &checks)?;
            if let Some(fields) = orientation.as_object_mut() {
                if let Some(Value::Object(states)) = fields.remove("states") {
                    for (i, state) in states {
                        if let Some(n) = graph.nodes.get_mut(&key("work", &i)) {
                            n["operationalState"] = state;
                        }
                    }
                }
                if let Some(Value::Array(claims)) = fields.remove("claims") {
                    for i in claims {
                        if let Some(n) = graph.nodes.get_mut(&key("work", i.as_str().unwrap())) {
                            n["claimed"] = json!(true);
                        }
                    }
                }
            }
            graph.orientation = orientation;
        }
        if g["collaboration"] == true {
            let mut q=c.prepare("SELECT id,links,area,next_action,owner FROM work_items WHERE project_id=? AND status!='Archived' ORDER BY id")?;
            let mut work = q.query([p])?;
            while let Some(r) = work.next()? {
                let w = key("work", r.get_ref(0)?.as_str()?);
                if let Some(node) = graph.nodes.get_mut(&w) {
                    node["area"] = json!(r.get_ref(2)?.as_str()?);
                    node["nextAction"] = json!(context::clip(r.get_ref(3)?.as_str()?, 512));
                    node["owner"] = json!(r.get_ref(4)?.as_str()?);
                }
                for i in discovery::linked_uuids(r.get_ref(1)?.as_str()?).collect::<BTreeSet<_>>() {
                    for kind in ["entity", "note", "work", "document", "section"] {
                        let end = key(kind, &i.to_string());
                        if end == w {
                            continue;
                        }
                        graph.connect(
                            w.clone(),
                            end.clone(),
                            "references",
                            "work",
                            &format!("{w}/{end}"),
                            "1",
                            json!({}),
                        );
                    }
                }
            }
        }
        let mut st =
            c.prepare("SELECT kind,id,revision,data FROM classifications WHERE project_id=?")?;
        let mut rows = st.query([p])?;
        while let Some(r) = rows.next()? {
            let Some(node) = graph
                .nodes
                .get_mut(&key(r.get_ref(0)?.as_str()?, r.get_ref(1)?.as_str()?))
            else {
                continue;
            };
            let mut data: Value = serde_json::from_str(r.get_ref(3)?.as_str()?)?;
            if let Some(specs) = data.as_object_mut().and_then(|o| o.remove("specs")) {
                if let Some(fields) = specs.as_object().filter(|v| !v.is_empty()) {
                    node["profiles"] = json!(fields.keys().collect::<Vec<_>>());
                    graph
                        .specs
                        .insert(key(text(node, "domain"), text(node, "id")), specs);
                }
            }
            for t in tags(&data) {
                if let Some(tag) = graph.vocab.get_mut(t) {
                    tag["uses"] = json!(tag["uses"].as_u64().unwrap() + 1);
                }
            }
            node["classificationRevision"] = json!(r.get::<_, i64>(2)?.to_string());
            node.as_object_mut()
                .unwrap()
                .extend(data.as_object().context("Invalid classification")?.clone());
        }
        let mut st=c.prepare("SELECT id,predecessor_id,successor_id FROM decision_links WHERE project_id=? AND corrected_at IS NULL ORDER BY id")?;
        let mut rows = st.query([p])?;
        while let Some(r) = rows.next()? {
            let from = key("note", r.get_ref(2)?.as_str()?);
            let to = key("note", r.get_ref(1)?.as_str()?);
            if graph.nodes.contains_key(&from) {
                if let Some(node) = graph.nodes.get_mut(&to) {
                    node["superseded"] = json!(true);
                }
            }
            graph.connect(
                from,
                to,
                "supersedes",
                "decision",
                r.get_ref(0)?.as_str()?,
                "1",
                json!({}),
            );
        }
        if g["architecture"] == true {
            let mut st=c.prepare("SELECT id,from_id,relation,target_kind,target_id,revision,source_json FROM architecture_edges WHERE project_id=? AND archived=? ORDER BY id")?;
            let mut rows = st.query(params![p, archived])?;
            let root = architecture::root_revision(c, p)?;
            let index = if g["repositoryScope"].is_string() {
                repository::shared_reference_index(c, p, g).ok()
            } else {
                None
            };
            while let Some(r) = rows.next()? {
                let i = r.get_ref(0)?.as_str()?;
                let fk = key("entity", r.get_ref(1)?.as_str()?);
                let tk = r.get_ref(3)?.as_str()?;
                let t = if tk == "source" {
                    let Some(ref index) = index else { continue };
                    let src: Value = serde_json::from_str(r.get_ref(6)?.as_str()?)?;
                    if src["rootRevision"].is_string() && src["rootRevision"] != root
                        || !index.contains(text(&src, "path"), text(&src, "hash"))
                        || !graph.nodes.contains_key(&fk)
                    {
                        continue;
                    }
                    graph.node(tk, i, text(&src, "path"), text(&src, "hash"), "Source", "")
                        ["anchor"] = src.clone();
                    i
                } else {
                    r.get_ref(4)?.as_str()?
                };
                graph.connect(
                    fk,
                    key(tk, t),
                    r.get_ref(2)?.as_str()?,
                    "architecture",
                    i,
                    &r.get::<_, i64>(5)?.to_string(),
                    json!({}),
                );
            }
        }
        let mut st=c.prepare("SELECT id,from_kind,from_id,relation,target_kind,target_id,revision,detail,created_at,updated_at FROM semantic_links WHERE project_id=? AND archived=? ORDER BY id")?;
        let mut rows = st.query(params![p, archived])?;
        while let Some(r) = rows.next()? {
            let mut detail: Value = serde_json::from_str(r.get_ref(7)?.as_str()?)?;
            detail["createdAt"] = json!(r.get_ref(8)?.as_str()?);
            detail["updatedAt"] = json!(r.get_ref(9)?.as_str()?);
            graph.connect(
                key(r.get_ref(1)?.as_str()?, r.get_ref(2)?.as_str()?),
                key(r.get_ref(4)?.as_str()?, r.get_ref(5)?.as_str()?),
                r.get_ref(3)?.as_str()?,
                "semantic",
                r.get_ref(0)?.as_str()?,
                &r.get::<_, i64>(6)?.to_string(),
                detail,
            );
        }
        Ok(graph)
    }

    fn execution(
        &mut self,
        c: &Connection,
        p: &str,
        checks: &std::collections::HashMap<String, Value>,
    ) -> Result<()> {
        let mut st=c.prepare("SELECT kind,id,data FROM execution_records WHERE project_id=? AND kind NOT IN ('history','result','claim') AND coalesce(json_extract(data,'$.retired'),0)=0 ORDER BY kind,id")?;
        let mut rows = st.query([p])?;
        let mut refs = Vec::new();
        while let Some(r) = rows.next()? {
            let kind = r.get_ref(0)?.as_str()?;
            let i = r.get_ref(1)?.as_str()?;
            let v: Value = serde_json::from_str(r.get_ref(2)?.as_str()?)?;
            if kind == "dependency" {
                self.connect(
                    key("work", text(&v, "successorWorkId")),
                    key("work", text(&v, "predecessorWorkId")),
                    "depends-on",
                    "plan",
                    i,
                    text(&v, "revision"),
                    json!({"rationale":v["rationale"]}),
                );
                continue;
            }
            if kind == "plan" {
                continue;
            }
            if kind == "work" {
                if let Some(node) = self.nodes.get_mut(&key(kind, i)) {
                    for k in [
                        "workAcceptance",
                        "blocker",
                        "workBasisRevision",
                        "lastResultId",
                    ] {
                        if let Some(value) = v.get(k) {
                            node[k] = value.clone();
                        }
                    }
                    node["linkRevision"] = v["revision"].clone();
                }
            } else {
                let title = ["title", "statement", "identity", "observation"]
                    .iter()
                    .find_map(|k| v[*k].as_str())
                    .unwrap_or(i);
                let status = ["disposition", "result", "verificationBasis"]
                    .iter()
                    .find_map(|k| v[*k].as_str())
                    .unwrap_or("");
                let n = self.node(kind, i, title, text(&v, "revision"), kind, status);
                if kind == "criterion" {
                    if let Some(v) = checks.get(i) {
                        n["verification"] = v.clone();
                    }
                }
                for k in [
                    "criterionRevision",
                    "reference",
                    "scope",
                    "verificationBasis",
                    "impactGeneration",
                    "evidenceKind",
                    "invalidated",
                ] {
                    if let Some(value) = v.get(k) {
                        n[k] = value.clone();
                    }
                }
            }
            for (field, domain, rel) in [
                ("criterionIds", "criterion", "satisfies"),
                ("outcomeIds", "outcome", "implements"),
                ("incrementId", "increment", "contributes-to"),
                ("criterionId", "criterion", "validates"),
                ("candidateId", "candidate", "verifies"),
                ("outcomeId", "outcome", "specifies"),
            ] {
                let vals = &v[field];
                for target in vals
                    .as_array()
                    .into_iter()
                    .flatten()
                    .chain(std::iter::once(vals))
                    .filter_map(Value::as_str)
                {
                    refs.push((
                        key(kind, i),
                        key(domain, target),
                        rel,
                        text(&v, "revision").to_owned(),
                    ));
                }
            }
            for target in v["refs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                refs.push((
                    key(kind, i),
                    key(if kind == "outcome" { "note" } else { "entity" }, target),
                    "references",
                    text(&v, "revision").to_owned(),
                ));
            }
        }
        for (from, to, rel, rev) in refs {
            let i = format!("{from}/{rel}/{to}");
            self.connect(from, to, rel, "plan", &i, &rev, json!({}));
        }
        let mut st=c.prepare("SELECT w.id,r.data FROM execution_records w JOIN execution_records r ON r.project_id=w.project_id AND r.kind='result' AND r.id=json_extract(w.data,'$.lastResultId') WHERE w.project_id=? AND w.kind='work'")?;
        let mut rows = st.query([p])?;
        while let Some(r) = rows.next()? {
            if let Some(n) = self.nodes.get_mut(&key("work", r.get_ref(0)?.as_str()?)) {
                let v: Value = serde_json::from_str(r.get_ref(1)?.as_str()?)?;
                for k in ["summary", "resultKind", "blocker", "stale"] {
                    n["lastResult"][k] = v[k].clone();
                }
            }
        }
        Ok(())
    }
    fn matches(&self, k: &str, n: &Value, a: &Value) -> bool {
        if ["domain", "kind", "status", "provenance"]
            .iter()
            .any(|f| !a[*f].is_null() && a[*f] != n[*f])
        {
            return false;
        }
        if a["ids"]
            .as_array()
            .is_some_and(|ids| !ids.contains(&n["id"]))
            || a["tags"]
                .as_array()
                .is_some_and(|want| !want.iter().all(|t| tags(n).any(|x| t == x)))
        {
            return false;
        }
        if a["metadata"]
            .as_object()
            .is_some_and(|fields| fields.iter().any(|(f, v)| n["metadata"][f] != *v))
        {
            return false;
        }
        if !a["since"].is_null() && text(n, "updatedAt") < text(a, "since")
            || !a["until"].is_null() && text(n, "updatedAt") > text(a, "until")
        {
            return false;
        }
        if a["superseded"]
            .as_bool()
            .is_some_and(|b| b != (n["superseded"] == true))
        {
            return false;
        }
        let linked = self.adj.get(k).is_some_and(|idx| {
            idx.iter().any(|&j| {
                let edge = &self.edges[j];
                (a["relation"].is_null() || edge["relation"] == a["relation"])
                    && (a["relatedTo"].is_null()
                        || edge["from"] == a["relatedTo"]
                        || edge["to"] == a["relatedTo"])
            })
        });
        linked == a["linked"].as_bool().unwrap_or(true)
            || a["linked"].is_null() && a["relatedTo"].is_null() && a["relation"].is_null()
    }
    fn search(&self, a: &Value) -> Vec<Value> {
        let q = fold_search_text(text(a, "query").trim());
        let matches = identifier_search::Query::new(&q);
        let mut hits = Vec::new();
        for (k, v) in &self.nodes {
            if !self.matches(k, v, a) {
                continue;
            }
            let title = fold_search_text(text(v, "title"));
            let aliases = v["aliases"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str);
            let rank = if q.is_empty() {
                4
            } else if [
                text(v, "id"),
                text(&v["metadata"], "logicalId"),
                title.split(' ').next().unwrap_or(""),
            ]
            .iter()
            .any(|s| fold_search_text(s) == q)
            {
                0
            } else if title == q {
                1
            } else if aliases.clone().any(|x| fold_search_text(x) == q) {
                2
            } else if matches.matches(
                &title,
                identifier_search::words(text(v, "title")).as_deref(),
            ) {
                3
            } else if aliases
                .chain(tags(v).map(|t| self.vocab.get(t).map_or("", |v| text(v, "name"))))
                .chain([text(v, "summary")])
                .any(|x| {
                    matches.matches(&fold_search_text(x), identifier_search::words(x).as_deref())
                })
            {
                4
            } else {
                continue;
            };
            let mut row = v.clone();
            if a["detail"] != true {
                row.as_object_mut().unwrap().remove("summary");
            }
            hits.push((
                (
                    rank,
                    v["superseded"] == true,
                    v["metadata"]["authority"] != "canonical",
                    std::cmp::Reverse(text(v, "updatedAt")),
                ),
                row,
            ));
        }
        hits.sort_by_key(|x| x.0);
        hits.into_iter().map(|(_, v)| v).collect()
    }
    fn traverse(&self, a: &Value) -> Result<(Vec<Value>, Value)> {
        let start = key(a["domain"].as_str().unwrap_or("note"), id(a, "id")?);
        ensure!(
            self.nodes.contains_key(&start),
            "Root outside visible scope"
        );
        let depth = a["depth"].as_u64().unwrap_or(2).min(6);
        let mut visited = BTreeMap::from([(start.clone(), 0)]);
        let mut queue = VecDeque::from([start.clone()]);
        let mut order = Vec::new();
        let mut via: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        let mut cut = false;
        while let Some(k) = queue.pop_front() {
            let d = visited[&k];
            order.push(k.clone());
            for &j in self.adj.get(&k).into_iter().flatten() {
                let edge = &self.edges[j];
                let outgoing = edge["from"] == k;
                if !a["relation"].is_null() && a["relation"] != edge["relation"] {
                    continue;
                }
                if !symmetric(text(edge, "relation"))
                    && (a["direction"] == "in" && outgoing || a["direction"] == "out" && !outgoing)
                {
                    continue;
                }
                let other = text(edge, if outgoing { "to" } else { "from" });
                if !visited.contains_key(other) {
                    if d == depth || visited.len() >= 2000 {
                        cut = true;
                        continue;
                    }
                    visited.insert(other.to_owned(), d + 1);
                    queue.push_back(other.to_owned());
                }
                if visited[other] == d + 1 {
                    via.entry(other.to_owned()).or_default().push(j);
                }
            }
        }
        let mut path = BTreeSet::new();
        if a["view"] == "path" {
            id(a, "targetId")?;
        }
        if let Some(target) = a["targetId"].as_str() {
            let end = key(a["targetKind"].as_str().unwrap_or("note"), target);
            if visited.contains_key(&end) {
                path.insert(end);
            }
            for k in order.iter().rev() {
                if path.contains(k) {
                    for &idx in via.get(k).into_iter().flatten() {
                        let edge = &self.edges[idx];
                        path.insert(
                            text(edge, if edge["from"] == *k { "to" } else { "from" }).to_owned(),
                        );
                    }
                }
            }
        }
        let mut result = Vec::new();
        for k in order {
            if !a["targetId"].is_null() && !path.contains(&k) {
                continue;
            }
            let mut n = self.nodes[&k].clone();
            if a["detail"] != true {
                n.as_object_mut().unwrap().remove("summary");
            }
            n["distance"] = json!(visited[&k]);
            if a["view"] == "impact" {
                n["impact"] = json!(if k == start {
                    "changed"
                } else if visited[&k] == 1 {
                    "direct link; review"
                } else {
                    "potential"
                });
            }
            let routes = via.get(&k).map(Vec::as_slice).unwrap_or_default();
            let references=routes.iter().take(12).map(|&j|{
    let e=&self.edges[j];json!({"via":if e["from"]==k{&e["to"]}else{&e["from"]},"relation":e["relation"],"edge":e["id"],"origin":e["origin"],"incoming":e["to"]==k})
   }).collect::<Vec<_>>();
            if routes.len() > references.len() {
                n["moreLinks"] = json!(routes.len() - references.len());
            }
            n["paths"] = json!(references);
            result.push(n);
        }
        Ok((
            result,
            json!({"depth":depth,"truncated":cut,"scope":"visible graph","continuation":"nextOffset, or restart at a boundary node; links for all paths"}),
        ))
    }
}
pub(super) fn manifest(c: &Connection, p: &str, g: &Value) -> Result<BTreeMap<String, Value>> {
    let graph = Graph::load(c, p, g, false)?;
    let mut items = BTreeMap::new();
    let mut insert = |k: String, v: &Value| {
        items.insert(k, json!({"hash":digest(v)}));
    };
    for (k, v) in &graph.nodes {
        insert(k.clone(), v);
    }
    for e in &graph.edges {
        insert(format!("link:{}:{}", text(e, "origin"), text(e, "id")), e);
    }
    for (k, v) in &graph.vocab {
        insert(key("tag", k), v);
    }
    for (k, v) in folders(c, p)? {
        insert(key("collection", &k), &v);
    }
    if g["plan"] == true {
        insert("plan".into(), &graph.orientation);
    }
    Ok(items)
}
pub(super) fn query(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    if a["view"] == "templates" {
        return paginate(
            a,
            engineering::templates()?,
            json!({"write":"classify.specs is a profile map. Replace one profile or remove with null. Rows are ordered."}),
        );
    }
    let graph = projection(c, p, &a["_grant"], a["archived"] == true)?;
    projected(c, p, a, &graph)
}
fn projected(c: &Connection, p: &str, a: &Value, graph: &Graph) -> Result<Value> {
    let view = s(a, "view")?;
    if view == "pack" {
        let mut args = a.clone();
        if args["id"].is_null() {
            ensure!(
                !text(a, "query").trim().is_empty(),
                "Use domain/id or a search query"
            );
            let root = graph
                .search(a)
                .into_iter()
                .next()
                .context("No visible matches")?;
            args["domain"] = root["domain"].clone();
            args["id"] = root["id"].clone();
        }
        args["view"] = json!("context");
        args["detail"] = json!(true);
        args["pack"] = json!(true);
        return projected(c, p, &args, graph);
    }
    if view == "handoff" {
        ensure!(
            a["_grant"]["plan"] == true,
            "Plan sharing required for handoff"
        );
        let mut args = a.clone();
        args["domain"] = json!("work");
        args["detail"] = json!(true);
        args["view"] = json!("context");
        if args["id"].is_null() {
            args["id"] = graph.orientation["next"]["workId"].clone();
        }
        if args["id"].is_null() {
            return context::bounded(graph.orientation.clone(), context::budget(a));
        }
        args["handoff"] = json!(true);
        return projected(c, p, &args, graph);
    }
    if view == "changes" {
        return graph.changes(c, p, a);
    }
    let (mut rows, mut meta) = match view {
        "specs" => (graph.specifications(a), json!({})),
        "trace" => (
            graph.trace(a),
            json!({"scope":"Visible paths only. Verified refers to linked acceptance criteria on the current candidate."}),
        ),
        "health" => {
            let issues = graph.audit(c, p, a)?;
            let trace = graph.trace(a);
            let mut counts = BTreeMap::new();
            for issue in &issues {
                *counts.entry(text(issue, "type")).or_insert(0usize) += 1;
            }
            let groups = counts
                .into_iter()
                .map(|(k, n)| json!({"type":k,"count":n}))
                .collect();
            (
                groups,
                json!({"requirements":trace.len(),"verified":trace.iter().filter(|r|r["verified"]==true).count(),"findings":issues.len(),"plan":graph.orientation["completion"]}),
            )
        }
        "inventory" | "drift" => {
            let (mut items, meta) = repository::engineering::report(
                c,
                p,
                &a["_grant"],
                &graph.specs,
                view == "inventory",
            )?;
            if view == "drift" {
                for edge in &graph.edges {
                    let from = &graph.nodes[text(edge, "from")];
                    let to = &graph.nodes[text(edge, "to")];
                    if from["superseded"] == true && to["domain"] == "entity"
                        || to["superseded"] == true && from["domain"] == "entity"
                    {
                        items.push(json!({"node":edge["from"],"related":edge["to"],"title":from["title"],"type":"obsolete-decision","reason":"An architecture reference uses a superseded decision"}));
                    }
                }
            }
            let q = fold_search_text(text(a, "query"));
            items.retain(|v| {
                (q.is_empty() || fold_search_text(&v.to_string()).contains(&q))
                    && (a["id"].is_null() || text(v, "node").ends_with(text(a, "id")))
            });
            (items, meta)
        }
        "audit" => (
            graph.audit(c, p, a)?,
            json!({"scope":"Visible endpoints only. Coverage gaps are review prompts."}),
        ),
        "tags" => {
            let q = fold_search_text(text(a, "query"));
            let mut tags = graph
                .vocab
                .values()
                .cloned()
                .filter(|v| fold_search_text(text(v, "name")).contains(&q))
                .collect::<Vec<_>>();
            tags.sort_by_key(|v| std::cmp::Reverse(v["uses"].as_i64()));
            (tags, json!({}))
        }
        "links" => {
            let root = a["id"]
                .as_str()
                .map(|i| key(a["domain"].as_str().unwrap_or("note"), i));
            let rows = graph
                .edges
                .iter()
                .filter(|e| {
                    (a["relation"].is_null() || a["relation"] == e["relation"])
                        && (a["origin"].is_null() || a["origin"] == e["origin"])
                        && (a["archived"] != true
                            || matches!(text(e, "origin"), "semantic" | "architecture"))
                        && a["ids"].as_array().is_none_or(|ids| ids.contains(&e["id"]))
                        && root.as_ref().is_none_or(|k| {
                            let both = symmetric(text(e, "relation"));
                            e["from"] == *k && (both || a["direction"] != "in")
                                || e["to"] == *k && (both || a["direction"] != "out")
                        })
                })
                .cloned()
                .map(|mut e| {
                    if a["detail"] != true {
                        e.as_object_mut().unwrap().remove("detail");
                    }
                    e
                })
                .collect();
            (rows, json!({}))
        }
        "search" => {
            let mut hits = graph.search(a);
            if let Some(root) = a["collectionId"].as_str() {
                let ids = branch(&folders(c, p)?, root, a["recursive"] == true)?;
                hits.retain(|n| ids.contains(text(n, "collectionId")));
            }
            (hits, json!({}))
        }
        "impact" | "path" | "context" => graph.traverse(a)?,
        _ => bail!("Unknown graph view"),
    };
    if view == "context" || view == "impact" {
        if a["domain"] == "work" && view == "context" && !rows.is_empty() {
            let area = text(&rows[0], "area");
            let mut stmt=c.prepare("SELECT id FROM notes WHERE project_id=? AND kind='Rule' AND visibility='AI' AND archived=0 AND (coalesce(rule_area,'')='' OR lower(rule_area)=lower(?)) ORDER BY id")?;
            let ids = stmt
                .query_map(params![p, area], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for i in ids {
                if !rows.iter().any(|n| n["domain"] == "note" && n["id"] == i) {
                    if let Some(rule) = graph.nodes.get(&key("note", &i)) {
                        let mut v = rule.clone();
                        v["applicableRule"] = json!(true);
                        v["distance"] = json!(1);
                        rows.push(v);
                    }
                }
            }
        }
        if a["domain"] == "work" && a["_grant"]["githubScope"].is_string() {
            if let Ok(pointers) = github_cache::task_links(c, p, id(a, "id")?, &a["_grant"], &[]) {
                meta["github"] = json!(pointers.iter().take(3).collect::<Vec<_>>());
                meta["moreGitHub"] = json!(pointers.len() > 3);
            } else {
                meta["githubUnavailable"] = json!(true);
            }
        }
        if a["pack"] == true || a["handoff"] == true {
            if a["_grant"]["architecture"] == true && rows.iter().any(|r| r["kind"] == "UI pattern")
            {
                let system:Option<(String,i64,String)>=c.query_row("SELECT id,revision,coalesce(json_extract(model_json,'$.ui.foundations.direction.ai'),'') FROM architecture_entities WHERE project_id=? AND archived=0 AND json_extract(model_json,'$.ui.key')='system.foundations'",[p],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
                if let Some((id, rev, ai)) = system {
                    meta["foundations"] = json!({"id":id,"revision":rev.to_string(),"view":"foundations","profile":"summary","guidance":context::clip(&ai,320)});
                }
            }
            for row in &mut rows {
                let key = key(text(row, "domain"), text(row, "id"));
                if let Some(profiles) = graph.specs.get(&key) {
                    for (name, doc) in profiles.as_object().into_iter().flatten() {
                        let mut summary = doc.clone();
                        if let Some(obj) = summary.as_object_mut() {
                            if let Some(history) = obj.remove("rows") {
                                if matches!(name.as_str(), "test" | "budget") {
                                    obj.insert(
                                        "latest".into(),
                                        json!(history.as_array().and_then(|v| v.last())),
                                    );
                                }
                            }
                        }
                        if summary.to_string().len() > 360 {
                            row["engineering"][name] = json!({"preview":context::clip(&summary.to_string(),220),"more":true});
                        } else {
                            row["engineering"][name] = summary;
                        }
                    }
                }
            }
        }
        if a["handoff"] == true {
            meta["plan"] = graph.orientation.clone();
        }
        let g = &a["_grant"];
        meta["unavailable"] = json!([
            ("architecture", g["architecture"] != true),
            ("work", g["collaboration"] != true),
            ("documents", g["documentId"].is_null()),
            ("plan", g["plan"] != true),
            ("source", g["repositoryScope"].is_null())
        ]
        .into_iter()
        .filter_map(|(name, missing)| missing.then_some(name))
        .collect::<Vec<_>>());
    }
    if let Some(domains) = a["domains"].as_array() {
        rows.retain(|n| domains.contains(&n["domain"]));
    }
    if let Some(kinds) = a["kinds"].as_array() {
        rows.retain(|n| kinds.contains(&n["kind"]));
    }
    if let Some(order) = a["priority"].as_array() {
        rows.sort_by_key(|v| {
            (
                v["distance"].as_i64(),
                order
                    .iter()
                    .position(|k| k == &v["domain"])
                    .unwrap_or(order.len()),
            )
        });
    }
    if matches!(
        view,
        "search"
            | "context"
            | "impact"
            | "path"
            | "links"
            | "audit"
            | "health"
            | "specs"
            | "trace"
            | "drift"
            | "inventory"
    ) {
        let salt = digest(&json!([
            execution::project_ref(c, p)?,
            a["_grant"],
            view,
            a["fields"]
        ]));
        let rev = digest(&json!([salt, rows, meta]));
        if a["knownRevision"] == rev {
            return context::bounded(json!({"unchanged":true,"revision":rev}), context::budget(a));
        }
        if !a["snapshot"].is_null() {
            ensure!(a["snapshot"] == rev, "Snapshot changed; restart query");
        }
        meta["revision"] = json!(rev);
        if view == "context" {
            let mut skipped = 0;
            rows.retain_mut(|v| {
                let pin = digest(&json!([salt, v]));
                if a["known"][key(text(v, "domain"), text(v, "id"))] == pin {
                    skipped += 1;
                    return false;
                }
                v["pin"] = json!(pin);
                true
            });
            meta["alreadyKnown"] = json!(skipped);
        }
    }
    paginate(a, rows, meta)
}

fn digest(v: &Value) -> String {
    format!("{:x}", Sha256::digest(v.to_string()))[..32].to_owned()
}

impl Graph {
    fn audit(&self, c: &Connection, p: &str, a: &Value) -> Result<Vec<Value>> {
        let mut findings = Vec::new();
        let mut names: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for (k, v) in &self.nodes {
            for field in ["logicalId", "term"] {
                let value = if field == "term" && v["kind"] == "Glossary" {
                    text(v, "title")
                } else {
                    text(&v["metadata"], field)
                };
                if !value.is_empty() {
                    names
                        .entry(format!("{field}:{}", fold_search_text(value.trim())))
                        .or_default()
                        .push(k.clone());
                }
            }
        }
        for (k, n) in &self.nodes {
            if !self.matches(k, n, a) || !a["id"].is_null() && a["id"] != n["id"] {
                continue;
            }
            let mut report = |code: &str, severity: &str, why: &str, fix: &str, related: &str| {
                let id = digest(&json!([code, k, related]));
                findings.push(json!({"id":id,"type":code,"severity":severity,"node":k,"title":n["title"],"revision":n["revision"],"reason":why,"suggestion":fix,"related":related}));
            };
            let links = self
                .adj
                .get(k)
                .into_iter()
                .flatten()
                .map(|&i| &self.edges[i])
                .collect::<Vec<_>>();
            let has = |rels: &[&str]| links.iter().any(|e| rels.contains(&text(e, "relation")));
            let peer = |e: &Value| if e["from"] == *k { "to" } else { "from" };
            let kind = text(n, "kind");
            let role = text(&n["metadata"], "role");
            if links.is_empty()
                && n["metadata"]["standalone"] != true
                && matches!(text(n, "domain"), "note" | "entity" | "work")
            {
                report(
                    "isolated",
                    "info",
                    "No visible links",
                    "Link relevant elements or mark metadata.standalone true",
                    "",
                );
            }
            if kind == "Requirement"
                && !has(&["satisfies", "implements", "verified-by", "validates"])
            {
                report(
                    "uncovered",
                    "coverage",
                    "No visible implementation or validation",
                    "Link implementation or acceptance evidence",
                    "",
                );
            }
            if kind == "criterion"
                && !links
                    .iter()
                    .any(|e| self.nodes[text(e, peer(e))]["domain"] == "work")
            {
                report(
                    "unassigned-criterion",
                    "coverage",
                    "No contributing task",
                    "Attach a task with criterionIds",
                    "",
                );
            }
            if kind == "Interface"
                && !links
                    .iter()
                    .any(|e| self.nodes[text(e, peer(e))]["kind"] == "Contract")
            {
                report(
                    "missing-contract",
                    "coverage",
                    "No visible contract",
                    "Review the interface contract",
                    "",
                );
            }
            if role == "risk" && !has(&["mitigates"]) && n["metadata"]["severity"].is_null() {
                report(
                    "unclassified-risk",
                    "warning",
                    "Missing severity and mitigation",
                    "Classify the risk or link a mitigation",
                    "",
                );
            }
            if role == "validation" && !has(&["validates", "verified-by"]) {
                report(
                    "validation-target",
                    "coverage",
                    "Validation has no visible subject",
                    "Link the tested component",
                    "",
                );
            }
            for (field, val) in [
                ("logicalId", text(&n["metadata"], "logicalId")),
                (
                    "term",
                    if kind == "Glossary" {
                        text(n, "title")
                    } else {
                        ""
                    },
                ),
            ] {
                if !val.is_empty() {
                    if let Some(group) =
                        names.get(&format!("{field}:{}", fold_search_text(val.trim())))
                    {
                        if group.len() > 1 {
                            report(
                                "duplicate-name",
                                "possible duplicate",
                                field,
                                "Compare meaning and assign a unique identifier",
                                if group[0] == *k { &group[1] } else { &group[0] },
                            );
                        }
                    }
                }
            }
            for e in links {
                let other = text(e, peer(e));
                let target = &self.nodes[other];
                if target["superseded"] == true && e["relation"] != "supersedes" {
                    report(
                        "obsolete-decision",
                        "warning",
                        "Linked decision has a visible successor",
                        "Review decision history and applicability",
                        other,
                    );
                }
                if e["relation"] == "conflicts-with" {
                    report(
                        "declared-conflict",
                        "review",
                        "An explicit conflict is recorded",
                        "Review the declared scope before changing either endpoint",
                        other,
                    );
                }
                if kind == "evidence"
                    && target["kind"] == "criterion"
                    && n["criterionRevision"] != target["revision"]
                {
                    report(
                        "stale-evidence",
                        "warning",
                        "Criterion revision differs from evidence",
                        "Verify the revised criterion",
                        other,
                    );
                }
                let version = self
                    .specs
                    .get(other)
                    .and_then(|v| v["contract"].get("version"))
                    .unwrap_or(&target["metadata"]["version"]);
                if target["kind"] == "Contract"
                    && n["metadata"]["contractVersion"].is_string()
                    && version.is_string()
                    && n["metadata"]["contractVersion"] != *version
                {
                    report(
                        "contract-version",
                        "review",
                        "Declared contract versions differ",
                        "Review compatibility of these versions",
                        other,
                    );
                }
                if e["from"] == *k
                    && e["relation"] == "depends-on"
                    && n["status"] == "Done"
                    && target["domain"] == "work"
                    && target["status"] != "Done"
                {
                    report(
                        "unresolved-prerequisite",
                        "warning",
                        "Completed task has an unfinished prerequisite",
                        "Review predecessor result",
                        other,
                    );
                }
            }
        }
        if a["_grant"]["write"] == true {
            let mut st=c.prepare("SELECT from_kind,from_id,target_id FROM semantic_links s JOIN notes n ON n.project_id=s.project_id AND n.id=s.target_id WHERE s.project_id=?1 AND s.archived=0 AND s.target_kind='note' AND n.archived=1 AND n.visibility='AI'
    UNION SELECT 'entity',from_id,target_id FROM architecture_edges e JOIN notes n ON n.project_id=e.project_id AND n.id=e.target_id WHERE e.project_id=?1 AND e.archived=0 AND e.target_kind='note' AND n.archived=1 AND n.visibility='AI' ORDER BY 1,2,3")?;
            let mut rows = st.query([p])?;
            while let Some(row) = rows.next()? {
                let k = key(row.get_ref(0)?.as_str()?, row.get_ref(1)?.as_str()?);
                if let Some(n) = self.nodes.get(&k) {
                    if !self.matches(&k, n, a) || !a["id"].is_null() && a["id"] != n["id"] {
                        continue;
                    }
                    let target = row.get_ref(2)?.as_str()?;
                    findings.push(json!({"id":digest(&json!(["archived",k,target])),"type":"archived-reference","node":k,"title":n["title"],"severity":"review","reason":"A shared reference is archived","suggestion":"Review or restore the record","related":key("note",target)}));
                }
            }
        }
        self.engineering_audit(c, p, a, &mut findings)?;
        Ok(findings)
    }
    // Clients retain the small bucket manifest. A changed bucket is a complete replacement,
    // including the empty set. Revocations never echo IDs from a previous snapshot.
    fn changes(&self, c: &Connection, p: &str, a: &Value) -> Result<Value> {
        let scope = digest(&json!([
            execution::project_ref(c, p)?,
            a["_grant"],
            a["domains"]
        ]));
        let mut buckets = vec![BTreeMap::<String, String>::new(); 64];
        let mut add = |k: String, v: &Value| {
            if a["domains"]
                .as_array()
                .is_some_and(|domains| !domains.iter().any(|d| d == k.split(':').next().unwrap()))
            {
                return;
            }
            let slot = Sha256::digest(k.as_bytes())[0] as usize % 64;
            buckets[slot].insert(k, digest(v));
        };
        for (k, n) in &self.nodes {
            add(k.clone(), n);
        }
        for e in &self.edges {
            add(format!("link:{}:{}", text(e, "origin"), text(e, "id")), e);
        }
        for (k, v) in &self.vocab {
            add(key("tag", k), v);
        }
        for (k, v) in folders(c, p)? {
            add(key("collection", &k), &v);
        }
        let g = &a["_grant"];
        if g["collaboration"] == true {
            let mut st =
                c.prepare("SELECT id,revision FROM chat_slots WHERE project_id=? ORDER BY id")?;
            let mut rows = st.query([p])?;
            while let Some(r) = rows.next()? {
                add(
                    key("assignment", r.get_ref(0)?.as_str()?),
                    &json!(r.get::<_, i64>(1)?),
                );
            }
        }
        if g["plan"] == true {
            let mut st=c.prepare("SELECT kind,id,data FROM execution_records WHERE project_id=? AND kind IN ('plan','claim','result') ORDER BY kind,id")?;
            let mut rows = st.query([p])?;
            while let Some(r) = rows.next()? {
                add(
                    key(r.get_ref(0)?.as_str()?, r.get_ref(1)?.as_str()?),
                    &json!(r.get_ref(2)?.as_str()?),
                );
            }
        }
        let hashes = buckets
            .iter()
            .map(|b| digest(&json!(b)))
            .collect::<Vec<_>>();
        let revision = digest(&json!([scope, hashes]));
        if a["knownRevision"] == revision {
            return Ok(json!({"unchanged":true,"revision":revision}));
        }
        let reset = a["scope"] != scope;
        let changed: Vec<_> = (0..64)
            .filter(|&j| reset || a["hashes"][j] != hashes[j])
            .collect();
        let mut items = Vec::new();
        for &j in &changed {
            for (k, v) in &buckets[j] {
                items.push(json!([j, k, v]));
            }
        }
        let mut meta = json!({"revision":revision,"scope":scope,"reset":reset});
        if a["offset"].as_i64().unwrap_or(0) == 0 {
            meta["hashes"] = json!(hashes);
            meta["replace"] = json!(changed);
        } else {
            ensure!(
                a["snapshot"] == revision,
                "Snapshot changed; restart from last complete manifest"
            );
        }
        paginate(a, items, meta)
    }
}
