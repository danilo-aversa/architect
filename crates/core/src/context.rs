//! Model-facing, scoped and bounded project-memory operations.
mod body_diff;
pub(super) mod query;
use super::*;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash,Hasher};

pub(super) fn migrate(c:&mut Connection)->Result<()>{
    let tx=c.transaction()?;
    tx.execute_batch(r#"
ALTER TABLE projects ADD COLUMN ai_seq INTEGER NOT NULL DEFAULT 0;
CREATE TABLE ai_changes(project_id TEXT NOT NULL REFERENCES projects(id),seq INTEGER NOT NULL,
 entity_id TEXT NOT NULL,action TEXT NOT NULL,revision TEXT NOT NULL,at TEXT NOT NULL,
 PRIMARY KEY(project_id,seq));
CREATE INDEX notes_ai_scope ON notes(project_id,visibility,archived,updated_at DESC,id);
INSERT INTO ai_changes(project_id,seq,entity_id,action,revision,at)
 SELECT project_id,row_number() OVER(PARTITION BY project_id ORDER BY id),id,'upsert',CAST(revision AS TEXT),updated_at
 FROM notes WHERE visibility='AI' AND archived=0;
UPDATE projects SET ai_seq=COALESCE((SELECT max(seq) FROM ai_changes WHERE project_id=projects.id),0);
PRAGMA user_version=2;
"#)?;
    tx.commit()?;Ok(())
}
pub(super) fn migrate_rules(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch("ALTER TABLE notes ADD COLUMN rule_area TEXT; CREATE INDEX notes_rule_scope ON notes(project_id,kind,visibility,archived,rule_area,id); PRAGMA user_version=11;")?;
    tx.commit()?;Ok(())
}
pub(super) fn rule_area(a:&Value)->Result<&str>{
    match a.get("ruleArea"){None|Some(Value::Null)=>Ok(""),Some(_)=>Ok(field(a,"ruleArea",256,false)?.trim())}
}
// Explicitly authored, active rules only. Global rules always apply;
// area rules match the Work Item area exactly (case-insensitive ASCII).
// Model writes cannot create or change rules. The read never exposes local-only
// rule IDs, counts, text or references.
fn rules(c:&Connection,a:&Value)->Result<Value>{
    Ok(rules_with_position(c,a)?.0)
}

pub(super) fn rules_with_position(c:&Connection,a:&Value)->Result<(Value,String)>{
    let p=id(a,"projectId")?;let area=rule_area(a)?;let (seq,position)=resume_position(c,p)?;let b=budget(a);
    let limit=a.get("limit").and_then(Value::as_i64).unwrap_or(10).clamp(1,30);
    let key=format!("standing-rules:{}",area.to_ascii_lowercase());
    let offset=if let Some(token)=a.get("cursor").and_then(Value::as_str){
        let o=token.split(':').next().unwrap_or("").parse::<i64>().context("Invalid cursor")?;
        ensure!((0..=1_000_000).contains(&o)&&cursor(p,&key,&position,o)==token,"Rule cursor expired or scope changed; restart");o
    }else{0};
    let mut st=c.prepare("SELECT id,title,revision,COALESCE(rule_area,''),body FROM notes WHERE project_id=? AND kind='Rule' AND visibility='AI' AND archived=0 AND (COALESCE(rule_area,'')='' OR lower(rule_area)=lower(?)) ORDER BY CASE WHEN COALESCE(rule_area,'')='' THEN 0 ELSE 1 END,title,id LIMIT ? OFFSET ?")?;
    let rows=st.query_map(params![p,area,limit+1,offset],|r|{
        let title:String=r.get(1)?;let area:String=r.get(3)?;let body:String=r.get(4)?;
        let preview = clip(&title, 120);
        let excerpt = clip(&body, 256);
        let clipped = preview.len() < title.len() || excerpt.len() < body.len();
        Ok(json!({"id":r.get::<_,String>(0)?,"title":preview,"revision":r.get::<_,i64>(2)?.to_string(),
            "ruleArea":area,"excerpt":excerpt,"detailOnRequest":clipped}))
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    let envelope=|items:&[Value]|json!({"projectId":p,"ruleArea":area,"changeCursor":seq.to_string(),"items":items,"nextCursor":if items.len()<rows.len(){Some(cursor(p,&key,&position,offset+items.len() as i64))}else{None}});
    let mut list=Vec::new();
    for row in rows.iter().take(limit as usize){
        list.push(row.clone());if !fits(&envelope(&list),b)?{
            list.pop();
            if list.is_empty() {
                let title = clip(s(row, "title")?, 64);
                let page = bounded_text(title, b, |part| envelope(&[json!({
                    "id":row["id"],"revision":row["revision"],"title":part,"detailOnRequest":true
                })]), "rule pointer")?;
                return Ok((page, position));
            }
            break;
        }
    }
    Ok((bounded(envelope(&list),b)?,position))
}
fn visible(v:&Value)->bool{v["visibility"]=="AI"&&v["archived"]==false}
pub(super) fn record_change(tx:&Transaction<'_>,p:&str,n:&str,record:&Value)->Result<()>{
    let r=s(record,"revision")?.parse::<i64>()?;
    let prev:Option<String>=tx.query_row("SELECT snapshot FROM note_history WHERE project_id=? AND note_id=? AND revision=?",
        params![p,n,r-1],|row|row.get(0)).optional()?;
    let was=prev.as_deref().map(serde_json::from_str::<Value>).transpose()?.as_ref().is_some_and(visible);
    let now=visible(record);if !was&&!now{return Ok(());}
    tx.execute("UPDATE projects SET ai_seq=ai_seq+1 WHERE id=?",[p])?;
    tx.execute(&format!("INSERT INTO ai_changes(project_id,seq,entity_id,action,revision,at,witness) SELECT id,ai_seq,?,?,?,{NOW},randomblob(12) FROM projects WHERE id=?"),
        params![n,if now{"upsert"}else{"removed"},r.to_string(),p])?;
    Ok(())
}
pub(super) fn budget(a:&Value)->usize{a.get("budgetBytes").and_then(Value::as_u64).unwrap_or(6144).min(32768) as usize}
pub(super) fn wire_size(v:&Value)->Result<usize>{
    // The bridge checks the SDK result before protocol negotiation strips
    // resultType for older peers. Size pages against that complete envelope.
    Ok(serde_json::to_vec(&json!({
        "resultType":"complete",
        "content":[{"type":"text","text":serde_json::to_string(v)?}],
        "isError":false
    }))?.len())
}
pub(super) fn fits(v:&Value,b:usize)->Result<bool>{Ok(wire_size(v)?<=b)}
pub(super) fn bounded(v:Value,b:usize)->Result<Value>{ensure!(fits(&v,b)?,"Response exceeds budget; request a larger budget or smaller scope");Ok(v)}
pub(super) fn shared_page(a:&Value,items:Vec<Value>,more:bool,offset:i64,meta:Value)->Result<Value>{
    let b=budget(a);let total=items.len();
    let envelope=|included:&Vec<Value>|{let mut v=meta.clone();v["items"]=json!(included);v["nextOffset"]=json!(if included.len()<total||more{Some(offset+included.len() as i64)}else{None});v};
    let mut out=Vec::new();
    for item in items{
        out.push(item);
        if !fits(&envelope(&out),b)?{out.pop();ensure!(!out.is_empty(),"Result cannot fit budget; increase it or narrow query");break;}
    }
    bounded(envelope(&out),b)
}
pub(super) fn clip(v:&str,max:usize)->&str{let mut n=v.len().min(max);while !v.is_char_boundary(n){n-=1;}&v[..n]}
/// Fit the largest UTF-8 prefix into a bounded response. The final window
/// must be checked separately because a null cursor can be shorter than a
/// numeric cursor on the preceding window.
pub(super) fn bounded_text(
    text: &str,
    budget: usize,
    make: impl Fn(&str) -> Value,
    field_name: &str,
) -> Result<Value> {
    if text.len() <= budget {
        let complete = make(text);
        if fits(&complete, budget)? {
            return Ok(complete);
        }
    }

    let mut low = 1;
    let mut high = text.len().saturating_sub(1).min(budget);
    let mut best = None;
    while low <= high {
        let mid = low + (high - low) / 2;
        let part = clip(text, mid);
        let candidate = make(part);
        if fits(&candidate, budget)? {
            if !part.is_empty() {
                best = Some(candidate);
            }
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    best.ok_or_else(|| anyhow!("Budget too small for {field_name}"))
}
fn cursor(p:&str,q:&str,position:&str,offset:i64)->String{
    let mut h=DefaultHasher::new();p.hash(&mut h);q.hash(&mut h);position.hash(&mut h);offset.hash(&mut h);
    format!("{offset}:{:016x}",h.finish())
}
fn visible_note_if_present(c:&Connection,p:&str,n:&str)->Result<Option<Value>>{
    Ok(c.query_row(&format!("SELECT {NOTE} FROM notes WHERE project_id=? AND id=? AND visibility='AI' AND archived=0"),params![p,n],note_row).optional()?)
}
fn visible_note(c:&Connection,p:&str,n:&str)->Result<Value>{
    visible_note_if_present(c,p,n)?.context("Visible record not found")
}
fn clipped_fields(preview: &Value, title: &str, summary: &str) -> Vec<&'static str> {
    [("title", title), ("summary", summary)].into_iter()
        .filter_map(|(key, text)| (preview[key] != text).then_some(key))
        .collect()
}

// Complete a metadata preview when it fits. Otherwise identify exactly which
// fields were shortened, making room for the markers in the same footprint.
pub(super) fn fit_metadata(preview: &mut Value, title: &str, summary: &str, budget: usize) -> Result<()> {
    let candidate = |short_title: &str, short_summary: &str| {
        let mut item = preview.clone();
        item["title"] = json!(short_title);
        item["summary"] = json!(short_summary);
        let truncated = clipped_fields(&item, title, summary);
        if !truncated.is_empty() {
            item["truncatedFields"] = json!(truncated);
        }
        item
    };
    let full = candidate(title, summary);
    if fits(&full, budget)? {
        *preview = full;
        return Ok(());
    }

    // Size the actual serialized preview, including its field list and JSON escapes.
    let short_title = s(preview, "title")?;
    let short_summary = s(preview, "summary")?;
    // When only a long title was clipped, keep the already complete summary if possible.
    if short_title != title && short_summary == summary {
        if let Ok(item) = bounded_text(short_title, budget, |part| candidate(part, summary), "metadata title") {
            *preview = item;
            return Ok(());
        }
    }
    *preview = bounded_text(short_summary, budget, |part| candidate(short_title, part), "metadata summary")
        .or_else(|_| bounded(candidate(short_title, ""), budget))
        .or_else(|_| bounded_text(short_title, budget, |part| candidate(part, ""), "metadata title"))
        .or_else(|_| bounded(candidate("", ""), budget))?;
    Ok(())
}

fn hit(r:&Row<'_>)->rusqlite::Result<Value>{
    let title:String=r.get(2)?;let summary:String=r.get(4)?;let excerpt:String=r.get(7)?;
    let mut item=json!({"id":r.get::<_,String>(0)?,"kind":r.get::<_,String>(1)?,"title":clip(&title,256),
      "revision":r.get::<_,i64>(3)?.to_string(),"summary":clip(&summary,384),"provenance":r.get::<_,String>(5)?,
      "updatedAt":r.get::<_,String>(6)?,"excerpt":clip(&excerpt,512)});
    let clipped = clipped_fields(&item, &title, &summary);
    if !clipped.is_empty() { item["truncatedFields"] = json!(clipped); }
    if item["kind"]=="Event" { item["occurredOn"]=json!(r.get::<_,Option<String>>(9)?); }
    if let Some(offset)=r.get::<_,Option<i64>>(8)?.filter(|offset| *offset>0) { item["bodyOffset"]=json!(offset); }
    Ok(item)
}
fn search(c:&Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let q=a.get("query").and_then(Value::as_str).unwrap_or("").trim();
    ensure!(q.len()<=1024,"Search is too long");
    let (_,position)=resume_position(c,p)?;let b=budget(a);let limit=a.get("limit").and_then(Value::as_i64).unwrap_or(5).clamp(1,20);
    let kind = a["kind"].as_str().unwrap_or("");
    ensure!(kind.is_empty() || NOTE_KINDS.contains(&kind),"Invalid Knowledge kind");
    let day = |key| -> Result<Option<&str>> {
        if a[key].is_null() { return Ok(None); }
        Ok(Some(chronology::calendar_day(field(a,key,10,true)?)?))
    };
    let from=day("occurredFrom")?;
    let through=day("occurredThrough")?;
    let dated=from.is_some() || through.is_some();
    ensure!(!dated || kind.is_empty() || kind=="Event","Occurrence dates apply to Events");
    ensure!(!matches!((from,through),(Some(first),Some(last)) if first>last),"Event date range is reversed");
    let successor = match &a["hasVisibleSuccessor"] {
        Value::Null => None,
        Value::Bool(value) => Some(*value),
        _ => bail!("hasVisibleSuccessor must be a boolean"),
    };
    ensure!(successor.is_none() || (!dated && (kind.is_empty() || kind=="Decision")),
        "hasVisibleSuccessor applies to Decisions");
    let kind=if dated { "Event" } else if successor.is_some() { "Decision" } else { kind };
    let successor_filter = successor.map(|visible| {
        let exists = if visible { "EXISTS" } else { "NOT EXISTS" };
        format!(" AND {exists} (SELECT 1 FROM ({}) v WHERE v.project_id=n.project_id AND v.predecessor_id=n.id)", chronology::VISIBLE_SUCCESSORS)
    }).unwrap_or_default();
    let cursor_key=if dated {
        format!("event-search-v1:{}:{}:{q}",from.unwrap_or(""),through.unwrap_or(""))
    } else if let Some(visible)=successor { format!("decision-search-v1:{visible}:{q}") }
    else { format!("knowledge-search-v4:{kind}:{q}") };
    let offset=if let Some(token)=a.get("cursor").and_then(Value::as_str){
        let o=token.split(':').next().unwrap_or("").parse::<i64>().context("Invalid cursor")?;
        ensure!((0..=1_000_000).contains(&o)&&cursor(p,&cursor_key,&position,o)==token,"Cursor expired or search changed; restart search");o
    }else{0};
    let exact = if Uuid::parse_str(q).is_ok() {
        c.query_row(&format!("SELECT id,kind,title,revision,summary,provenance,updated_at,'',NULL,occurred_on FROM notes n
            WHERE project_id=? AND id=? COLLATE NOCASE AND visibility='AI' AND archived=0 AND (?3='' OR kind=?3)
            AND (?4 IS NULL OR occurred_on>=?4) AND (?5 IS NULL OR occurred_on<=?5){successor_filter}"),
            params![p,q,kind,from,through],hit).optional()?
    } else { None };
    // BLOB instr returns UTF-8 bytes for the same FTS passage without display ellipses.
    // Use scoped record fields for ranking so other projects and private notes cannot reorder a cursor.
    let mut items=if let Some(query)=query::Query::parse(q){
        // A title lookup identifies the record. A body snippet for the same
        // words can point into an unrelated historical entry.
        let exact_title = "n.title=:literal COLLATE NOCASE";
        let mut st=c.prepare(&format!("SELECT n.id,n.kind,n.title,n.revision,n.summary,n.provenance,n.updated_at,
 CASE WHEN {exact_title} THEN '' ELSE snippet(notes_fts,2,'','',' … ',16) END,
 CASE WHEN {exact_title} THEN NULL ELSE instr(CAST(notes_fts.body AS BLOB),CAST(snippet(notes_fts,2,'','','',16) AS BLOB))-1 END,n.occurred_on,
 CASE WHEN :has_intent THEN (instr(:kinds, '|' || n.kind || '|')>0 OR
     n.rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH :role_title)) ELSE 0 END AS role_match
 FROM notes_fts JOIN notes n ON n.rowid=notes_fts.rowid
 WHERE notes_fts MATCH :matches AND n.project_id=:project AND n.visibility='AI' AND n.archived=0 AND (:kind='' OR n.kind=:kind) AND (:exact IS NULL OR n.id<>:exact)
 AND (:first_day IS NULL OR n.occurred_on>=:first_day) AND (:last_day IS NULL OR n.occurred_on<=:last_day){successor_filter}
 AND (NOT :explicit_role OR role_match OR n.rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH :direct))
 ORDER BY ({exact_title}) DESC,
          CASE WHEN :has_intent AND NOT :explicit_role THEN n.rowid IN
              (SELECT rowid FROM notes_fts WHERE notes_fts MATCH :title_direct) ELSE 0 END DESC,
          role_match DESC,
          (n.rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH :title)) DESC,
          (n.rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH :summary)) DESC,
          (n.rowid IN (SELECT rowid FROM notes_fts WHERE notes_fts MATCH :phrase)) DESC,
          n.updated_at DESC,n.id LIMIT :limit OFFSET :offset"))?;
        let rows=st.query_map(rusqlite::named_params!{
            ":matches": query.matches,
            ":literal": q,
            ":explicit_role": query.explicit_role,
            ":title_direct": format!("title : ({})", query.direct_matches),
            ":direct": query.direct_matches,
            ":has_intent": query.intent.is_some(),
            ":kinds": query.intent.map_or("", |role| role.kinds()),
            ":role_title": format!("title : ({})",query.intent.map_or("spec", |role| role.titles())),
            ":kind": kind,
            ":first_day": from,
            ":last_day": through,
            ":exact": exact.as_ref().and_then(|item| item["id"].as_str()),
            ":project": p,
            ":title": format!("title : ({})", query.fields),
            ":summary": format!("summary : ({})", query.fields),
            ":phrase": format!("body : ({})", query.phrase),
            ":limit": limit+1,
            ":offset": if exact.is_some(){(offset-1).max(0)}else{offset},
        },hit)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    }else if dated {
        let mut st=c.prepare("SELECT id,kind,title,revision,summary,provenance,updated_at,'',NULL,occurred_on
            FROM notes WHERE project_id=?1 AND kind='Event' AND archived=0 AND visibility='AI'
            AND occurred_on BETWEEN ?2 AND ?3 AND (?4='' OR instr(lower(title||' '||summary||' '||body),lower(?4))>0)
            ORDER BY occurred_on DESC,id LIMIT ?5 OFFSET ?6")?;
        let rows=st.query_map(params![p,from.unwrap_or("0001-01-01"),through.unwrap_or("9999-12-31"),q,limit+1,offset],hit)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows
    }else{
        let mut st=c.prepare(&format!("SELECT id,kind,title,revision,summary,provenance,updated_at,'',NULL,occurred_on FROM notes n WHERE project_id=? AND visibility='AI' AND archived=0
 AND (?2='' OR instr(lower(title||' '||summary||' '||body),lower(?2))>0) AND (?3='' OR kind=?3){successor_filter} ORDER BY updated_at DESC,id LIMIT ?4 OFFSET ?5"))?;
        let rows=st.query_map(params![p,q,kind,limit+1,offset],hit)?.collect::<rusqlite::Result<Vec<_>>>()?;rows
    };
    if offset==0 { if let Some(item)=exact { items.insert(0,item); } }
    let envelope=|list:&[Value]|json!({"projectId":p,"items":list,"nextCursor":if list.len()<items.len(){Some(cursor(p,&cursor_key,&position,offset+list.len() as i64))}else{None},"truncated":list.len()<items.len()});
    let mut list=Vec::new();
    for item in items.iter().take(limit as usize){
        let mut detail = item.clone();
        if successor != Some(false) { chronology::include_successor(c,p,&mut detail)?; }
        list.push(detail);
        if !fits(&envelope(&list),b)?{
            let detail = list.pop().unwrap();
            if list.is_empty(){
                let title = s(item, "title")?;
                let preview = clip(title, 80);
                list.push(json!({"id":item["id"],"revision":item["revision"],"title":preview,"kind":item["kind"],"detailOnRequest":true}));
                if let Some(target) = detail.get("supersededBy") {
                    // Even an unfiltered search can lead to an old decision.
                    // Keep the replacement and matching passage ahead of title length.
                    list[0]["supersededBy"]=json!({"id":target["id"],"revision":target["revision"]});
                    if let Some(offset) = item.get("bodyOffset") { list[0]["bodyOffset"] = offset.clone(); }
                    while !fits(&envelope(&list),b)? {
                        let page = |part:&str| {
                            let mut hit = list[0].clone();
                            hit["title"] = json!(part);
                            hit["truncatedFields"] = json!(["title"]);
                            envelope(&[hit])
                        };
                        if let Ok(result) = bounded_text(preview,b,page,"decision title") { return Ok(result); }
                        let pointer = list[0].as_object_mut().unwrap();
                        if pointer.remove("bodyOffset").is_none() {
                            pointer.remove("supersededBy");
                            break;
                        }
                    }
                }
                if let Some(date)=item.get("occurredOn") {
                    list[0]["occurredOn"]=date.clone();
                    if !fits(&envelope(&list),b)? { list[0].as_object_mut().unwrap().remove("occurredOn"); }
                }
                if preview.len() < title.len() || !fits(&envelope(&list), b)? {
                    list[0]["truncatedFields"] = json!(["title"]);
                    // Escaping can expand even a short title. Fit the complete page with its cursor.
                    let page = |part: &str| {
                        let mut hit = list[0].clone();
                        hit["title"] = json!(part);
                        envelope(&[hit])
                    };
                    if let Ok(result) = bounded_text(preview, b, page, "search title") {
                        return Ok(result);
                    }
                    list[0]["title"] = json!("");
                }
                ensure!(fits(&envelope(&list),b)?,"Budget too small");
                // A compact hit can still lead straight to the matching passage.
                // Keep the selected page, date and successor before optional text.
                if item.get("bodyOffset").is_some() {
                    for key in ["bodyOffset", "provenance", "excerpt"] {
                        list[0][key] = item[key].clone();
                        if !fits(&envelope(&list),b)? {
                            list[0].as_object_mut().unwrap().remove(key);
                            break;
                        }
                    }
                }
            }
            break;
        }
    }
    bounded(envelope(&list),b)
}
fn get(c:&Connection,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;let n=id(a,"id")?;let note=visible_note(c,p,n)?;
    if let Some(expected)=a.get("revision").and_then(Value::as_str){ensure!(note["revision"]==expected,"Record changed; retrieve current summary");}
    check_record_pin(c, p, a, &note)?;
    let mut result = record_view(c, a, p, n, note)?;
    if a["trackRevisions"] == true {
        result["revisionPin"] = match a.get("revisionPin") {
            Some(pin) => pin.clone(),
            None => json!(record_pin(c, p, &result)?),
        };
        observe_successor(c, p, &mut result)?;
    }
    Ok(result)
}

fn record_view(c:&Connection,a:&Value,p:&str,n:&str,note:Value)->Result<Value>{
    if a.get("sinceRevision").is_some() {
        ensure!(a.get("field").is_none() && a.get("heading").is_none(),"Read a field or compare body revisions");
        return body_diff::read(c,a,&note);
    }
    ensure!(a.get("diffOffset").is_none(),"diffOffset requires sinceRevision");
    let b=budget(a);let mut base=json!({"projectId":p,"id":n,"kind":note["kind"],"title":clip(s(&note,"title")?,256),
        "summary":clip(s(&note,"summary")?,384),"provenance":note["provenance"],"revision":note["revision"],"updatedAt":note["updatedAt"]});
    chronology::include_successor(c,p,&mut base)?;
    if note["kind"]=="Rule"{base["ruleArea"]=note["ruleArea"].clone();}
    if !fits(&base,b.saturating_sub(256))?{base["title"]=json!(clip(s(&note,"title")?,80));base["summary"]=json!(clip(s(&note,"summary")?,100));}
    // A nonzero body window already pins this record and revision. Avoid
    // retransmitting the same summary on every page of the source text.
    if a["bodyOffset"].as_i64().is_some_and(|start| start != 0) {
        base.as_object_mut().unwrap().remove("summary");
    }
    if note["kind"]=="Event"{base["occurredOn"]=note["occurredOn"].clone();}
    let compact_identity = || {
        let mut identity=json!({"projectId":p,"id":n,"kind":note["kind"],"revision":note["revision"]});
        if let Some(successor)=base.get("supersededBy") {
            identity["supersededBy"]=json!({"id":successor["id"],"revision":successor["revision"]});
        }
        identity
    };
    if a.get("heading").is_some() {
        ensure!(a["field"].is_null() || a["field"]=="body", "A Markdown heading selects the body");
        return shared::field_window(a,"body",&note["body"],compact_identity());
    }
    if let Some(selected) = a.get("field") {
        let field = selected.as_str().context("Invalid Knowledge field")?;
        ensure!(matches!(field,"title"|"summary"|"body"),"Choose title, summary or body");
        ensure!(a.get("bodyOffset").is_none_or(Value::is_i64),"Invalid field offset");
        return shared::field_window(a,field,&note[field],compact_identity());
    }
    let body=s(&note,"body")?;
    if let Some(offset)=a.get("bodyOffset"){
        let offset=offset.as_i64().ok_or_else(||anyhow!("Invalid body offset"))?;
        ensure!(offset==0||a["revision"].is_string(),"Supply the record revision for body continuation");
        let start=shared::text_start(body,offset)?;
        let window = |metadata: &Value| {
            bounded_text(&body[start..], b, |text| {
                let end = start + text.len();
                let mut candidate = metadata.clone();
                candidate["body"] = json!(text);
                candidate["bodyOffset"] = json!(start);
                candidate["nextOffset"] = json!((end < body.len()).then_some(end));
                candidate["totalBytes"] = json!(body.len());
                candidate
            }, "body window")
        };
        window(&base).or_else(|_| {
            let mut identity=compact_identity();
            if identity.get("supersededBy").is_some() {
                if let Ok(page)=window(&identity) { return Ok(page); }
                identity.as_object_mut().unwrap().remove("supersededBy");
            }
            window(&identity)
        })
    }else{
        let mut preview=base.clone();
        preview["bodyAvailable"]=json!(!body.is_empty());
        let title = s(&note, "title")?;
        let summary = s(&note, "summary")?;
        if fit_metadata(&mut preview, title, summary, b).is_ok() {
            return Ok(preview);
        }
        let mut compact = compact_identity();
        for key in ["title", "summary", "bodyAvailable", "occurredOn", "ruleArea"] {
            if let Some(value) = preview.get(key) {
                compact[key] = value.clone();
            }
        }
        if fit_metadata(&mut compact, title, summary, b).is_ok() {
            return Ok(compact);
        }
        if base.get("supersededBy").is_some() {
            let mut identity=compact_identity();
            identity["bodyAvailable"]=json!(!body.is_empty());
            if fits(&identity,b)? { return Ok(identity); }
            base.as_object_mut().unwrap().remove("supersededBy");
        }
        base["bodyAvailable"]=json!(!body.is_empty());bounded(base,b)
    }
}
pub(super) fn migrate_change_cursors(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    // Portable imports insert the authored project columns and get a new local epoch.
    tx.execute_batch("
        ALTER TABLE projects ADD COLUMN ai_epoch BLOB;
        UPDATE projects SET ai_epoch=randomblob(12);
        CREATE TRIGGER projects_ai_epoch AFTER INSERT ON projects BEGIN
            UPDATE projects SET ai_epoch=randomblob(12) WHERE id=NEW.id;
        END;
        PRAGMA user_version=24;
    ")?;
    tx.commit()?;
    Ok(())
}

pub(super) fn migrate_change_witnesses(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    // Pre-upgrade copies may already have diverged at the same numeric positions.
    // Start a fresh epoch per project without rewriting historical events.
    tx.execute_batch("ALTER TABLE ai_changes ADD COLUMN witness BLOB;
        UPDATE projects SET ai_epoch=randomblob(12);
        PRAGMA user_version=25;")?;
    tx.commit()?;
    Ok(())
}

fn feed_key(epoch: &str, witness: Option<&[u8]>) -> String {
    use sha2::{Digest, Sha256};
    let Some(witness) = witness else { return epoch.to_owned(); };
    let digest = Sha256::new().chain_update(epoch.as_bytes()).chain_update(witness).finalize();
    format!("{digest:x}")[..24].to_owned()
}

// Avoid rescanning the change feed or rehashing a section's blocks on every
// page. Keep only the last observed version per parent on this connection.
pub(super) fn install_revision_cache(c: &Connection) -> Result<()> {
    c.execute_batch("CREATE TEMP TABLE record_pins(
        project_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, revision TEXT NOT NULL,
        pin TEXT NOT NULL, PRIMARY KEY(project_id,kind,id)
    ) WITHOUT ROWID")?;
    Ok(())
}

pub(super) fn cached_pin(
    c: &Connection, p: &str, kind: &str, n: &str, revision: &str,
    compute: impl FnOnce() -> Result<String>,
) -> Result<String> {
    let cached = c.prepare_cached(
        "SELECT pin FROM temp.record_pins WHERE project_id=? AND kind=? AND id=? AND revision=?"
    )?.query_row(params![p, kind, n, revision], |r| r.get(0)).optional()?;
    if let Some(pin) = cached {
        return Ok(pin);
    }
    let pin = compute()?;
    c.prepare_cached("INSERT OR REPLACE INTO temp.record_pins VALUES(?,?,?,?,?)")?
        .execute(params![p, kind, n, revision, pin])?;
    Ok(pin)
}

// Each shared record revision already has a distinct change witness.
// The project epoch also distinguishes portable imports and older histories
// that predate witnesses. Edits to unrelated records leave this key intact.
pub(super) fn record_pin(c: &Connection, p: &str, record: &Value) -> Result<String> {
    let n = id(record, "id")?;
    let revision = s(record, "revision")?;
    cached_pin(c, p, "knowledge", n, revision, || {
        let mut statement = c.prepare_cached(
            "SELECT hex(ai_epoch), (SELECT witness FROM ai_changes
                WHERE project_id=?1 AND entity_id=?2 AND revision=?3
                ORDER BY seq DESC LIMIT 1) FROM projects WHERE id=?1"
        )?;
        let (epoch, witness): (String, Option<Vec<u8>>) = statement.query_row(
            params![p, n, revision],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok(feed_key(&epoch, witness.as_deref()))
    })
}

// Attach receipts only to references that survived the public byte budget.
fn observe_successor(c: &Connection, p: &str, item: &mut Value) -> Result<()> {
    // A comparison uses explicit null to clear a previously visible successor.
    if let Some(target) = item.get_mut("supersededBy").filter(|v| !v.is_null()) {
        target["revisionPin"] = json!(record_pin(c, p, target)?);
    }
    Ok(())
}

fn check_record_pin(c: &Connection, p: &str, a: &Value, record: &Value) -> Result<()> {
    if let Some(pin) = a.get("revisionPin") {
        ensure!(pin == &record_pin(c, p, record)?,
            "Record changed in this workspace. Retrieve current record before continuing");
    }
    Ok(())
}

fn key_at(c: &Connection, project: &str, seq: i64, epoch: &str) -> Result<String> {
    if seq == 0 { return Ok(epoch.to_owned()); }
    let witness: Option<Vec<u8>> = c.query_row(
        "SELECT witness FROM ai_changes WHERE project_id=? AND seq=?", params![project, seq],
        |r| r.get(0),
    ).optional()?.context("Change cursor no longer exists; restart with since=start")?;
    Ok(feed_key(epoch, witness.as_deref()))
}

fn feed_position(c: &Connection, project: &str) -> Result<(i64, String)> {
    c.query_row("SELECT ai_seq,hex(ai_epoch) FROM projects WHERE id=?", [project],
        |r| Ok((r.get(0)?, r.get(1)?))).optional()?.context("Project not found")
}

fn resume_position(c: &Connection, project: &str) -> Result<(i64, String)> {
    let (seq, epoch) = feed_position(c, project)?;
    let key = key_at(c, project, seq, &epoch)?;
    Ok((seq, format!("{key}.{seq}")))
}

fn overview(c: &Connection, a: &Value) -> Result<Value> {
    let p = id(a, "projectId")?;
    let project = get_project(c, p)?;
    let (seq, position) = resume_position(c, p)?;
    let result = json!({"projectId":p,"name":clip(s(&project,"name")?,256),
        "changeCursor":seq.to_string(),"scope":"AI-visible active knowledge only"});
    let mut reply=with_resume_cursor(result, position, budget(a))?;
    if a["_access"].is_object() {
        reply["projectRef"]=json!(execution::project_ref(c,p)?);
        if !fits(&reply,budget(a))? {reply.as_object_mut().unwrap().remove("projectRef");}
    }
    Ok(reply)
}

// Give the existing payload and its continuation fields priority under a tight budget.
pub(super) fn with_resume_cursor(mut result: Value, position: String, budget: usize) -> Result<Value> {
    result["resumeCursor"] = Value::String(position);
    if fits(&result, budget)? { return Ok(result); }
    result.as_object_mut().unwrap().remove("resumeCursor");
    bounded(result, budget)
}

fn feed_bound(c: &Connection, project: &str, token: &str, epoch: &str, mode: Option<&str>) -> Result<i64> {
    let mut parts = token.split('.');
    let key = parts.next().context("Invalid change cursor")?;
    let seq = parts.next().context("Invalid change cursor")?.parse::<i64>().context("Invalid change cursor")?;
    ensure!(key == key_at(c, project, seq, epoch)?, "Change cursor belongs to another project, store or history; restart with since=start");
    if let Some(tag) = parts.next() {
        ensure!(Some(tag) == mode && parts.next().is_none(), "Change cursor mode changed; keep the original until and latestPerRecord");
    }
    Ok(seq)
}
fn changes(c:&Connection,a:&Value)->Result<Value>{
    let p = id(a, "projectId")?;
    let (current, epoch) = feed_position(c, p)?;
    let lower = s(a, "since")?;
    let upper = a.get("until").and_then(Value::as_str);
    let latest = a["latestPerRecord"].as_bool().unwrap_or(false);
    let mode = if latest { "l" } else { "r" };
    let scoped = lower == "start" || lower.contains('.');
    let (since, until) = if scoped {
        let since = if lower == "start" { 0 } else { feed_bound(c, p, lower, &epoch, None)? };
        let until = upper.map(|token| feed_bound(c, p, token, &epoch, Some(mode))).transpose()?.unwrap_or(current);
        (since, until)
    } else {
        let since = lower.parse::<i64>().context("Invalid change cursor")?;
        let until = upper.map(str::parse::<i64>).transpose().context("Use matching numeric or scoped change cursors")?.unwrap_or(current);
        (since, until)
    };
    ensure!(since>=0&&since<=until&&until<=current,"Change cursor out of range; request orientation");
    let b=budget(a);let limit=a.get("limit").and_then(Value::as_i64).unwrap_or(20).clamp(1,100);
    let query = if latest {
        "SELECT seq,entity_id,action,revision,at,witness FROM ai_changes
         WHERE project_id=?1 AND seq IN (
             SELECT MAX(seq) FROM ai_changes
             WHERE project_id=?1 AND seq>?2 AND seq<=?3 GROUP BY entity_id
         ) ORDER BY seq LIMIT ?4"
    } else {
        "SELECT seq,entity_id,action,revision,at,witness FROM ai_changes
         WHERE project_id=?1 AND seq>?2 AND seq<=?3 ORDER BY seq LIMIT ?4"
    };
    let summaries = a["includeSummaries"] == true;
    // Select the event interval first. A later edit or visibility change must
    // never substitute different text for the event's recorded revision.
    let mut st = if summaries {
        c.prepare(&format!("SELECT e.*,n.kind,n.title,n.summary,n.provenance,n.occurred_on,n.rule_area
            FROM ({query}) e LEFT JOIN notes n
            ON e.action='upsert' AND n.project_id=?1 AND n.id=e.entity_id
            AND n.visibility='AI' AND n.archived=0 AND CAST(n.revision AS TEXT)=e.revision
            ORDER BY e.seq"))?
    } else {
        c.prepare(query)?
    };
    let rows=st.query_map(params![p,since,until,limit+1], |r| {
        let seq: i64 = r.get(0)?;
        let mut item = json!({"sequence":seq.to_string(),"id":r.get::<_,String>(1)?,"action":r.get::<_,String>(2)?,
            "revision":r.get::<_,String>(3)?,"at":r.get::<_,String>(4)?});
        let pin = if scoped || a["trackRevisions"] == true {
            let witness: Option<Vec<u8>> = r.get(5)?;
            feed_key(&epoch, witness.as_deref())
        } else { String::new() };
        let position = if scoped { format!("{pin}.{seq}") } else { seq.to_string() };
        if summaries && item["action"] == "upsert" {
            if let Some(kind) = r.get::<_,Option<String>>(6)? {
                item["kind"] = json!(kind);
                item["title"] = json!(r.get::<_,String>(7)?);
                item["summary"] = json!(r.get::<_,String>(8)?);
                item["provenance"] = json!(r.get::<_,String>(9)?);
                if kind == "Event" { item["occurredOn"] = json!(r.get::<_,Option<String>>(10)?); }
                if kind == "Rule" { item["ruleArea"] = json!(r.get::<_,Option<String>>(11)?); }
            } else {
                item["summaryUnavailable"] = json!("notCurrent");
            }
        }
        Ok((item, position, pin))
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    let upper_position = if scoped { format!("{}.{until}", key_at(c, p, until, &epoch)?) } else { until.to_string() };
    let upper_token = if scoped { format!("{upper_position}.{mode}") } else { upper_position.clone() };
    let envelope=|items:&Vec<Value>| {
        let more = items.len() < rows.len();
        let next_since = if more && !items.is_empty() { &rows[items.len()-1].1 } else { &upper_position };
        let mut result=json!({"projectId":p,"items":items,"until":upper_token,"nextSince":next_since,"hasMore":more});
        if latest { result["latestPerRecord"]=json!(true); }
        result
    };
    let mut out = Vec::new();
    for (event, _, _) in rows.iter().take(limit as usize) {
        let mut item = event.clone();
        if summaries { chronology::include_successor(c, p, &mut item)?; }
        out.push(item);
        if !fits(&envelope(&out), b)? {
            out.pop();
            if out.is_empty() {
                ensure!(event.get("summary").is_some(), "Budget too small for change event");
                out.push(json!({"sequence":event["sequence"],"id":event["id"],"revision":event["revision"],
                    "action":event["action"],"at":event["at"],"detailOnRequest":true}));
                ensure!(fits(&envelope(&out), b)?, "Budget too small for change event");
            }
            break;
        }
    }
    let mut result = bounded(envelope(&out),b)?;
    if a["trackRevisions"] == true {
        for (index, (_, _, pin)) in rows.iter().take(out.len()).enumerate() {
            if out[index]["action"] == "upsert" {
                result["items"][index]["revisionPin"] = json!(pin);
                observe_successor(c, p, &mut result["items"][index])?;
            }
        }
    }
    Ok(result)
}
pub(super) fn edit_body(value:&mut Value,edit:&Value)->Result<()> {
    let Value::String(body)=value else { bail!("Invalid record body"); };
    let old=s(edit,"oldText")?;
    let new=s(edit,"newText")?;
    ensure!(edit.as_object().is_some_and(|object| object.len()==2) && !old.is_empty(),
        "Supply a nonempty oldText and a newText");
    let start=body.find(old).context("Quoted text was not found; read the current passage")?;
    ensure!(Some(start)==body.rfind(old),"Quoted text occurs more than once; include adjacent text");
    body.replace_range(start..start+old.len(),new);
    Ok(())
}
fn receipt(v:&Value)->Value{json!({"projectId":v["projectId"],"id":v["id"],"revision":v["revision"],"saved":true})}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    match m{
        "context.overview"=>overview(c,a),
        "context.search" | "context.rules"=>{
            let mut result = if m == "context.rules" { rules(c,a)? } else { search(c,a)? };
            if a["trackRevisions"] == true {
                let p = id(a,"projectId")?;
                for item in result["items"].as_array_mut().context("Expected search results")? {
                    item["revisionPin"] = json!(record_pin(c, p, item)?);
                    observe_successor(c, p, item)?;
                }
            }
            Ok(result)
        },
        "context.get"=>get(c,a),
        "context.blocks.read"=>content_blocks::note_read(c,a,true),
        "context.blocks.search"=>content_blocks::index::search(c,id(a,"projectId")?,None,a),
        "context.changes"=>changes(c,a),
        "context.decision.links"=>{
            let mut result = chronology::shared_links(c,a)?;
            if a["trackRevisions"] == true {
                let p = id(a,"projectId")?;
                if result["successors"].is_array() {
                    result["revisionPin"] = json!(record_pin(c,p,&result)?);
                    for target in result["successors"].as_array_mut().unwrap() {
                        target["revisionPin"] = json!(record_pin(c,p,target)?);
                    }
                } else {
                    // The row ID identifies the link. Only the other endpoint
                    // carries a visible Knowledge revision.
                    for row in result["items"].as_array_mut().context("Expected decision links")? {
                        row["other"]["revisionPin"] = json!(record_pin(c,p,&row["other"])?);
                    }
                }
            }
            Ok(result)
        },
        "context.create" | "context.update" => {
            let tx = c.transaction()?;
            let mut result = write_record(&tx,m,a)?;
            if a["trackRevisions"] == true {
                result["revisionPin"] = json!(record_pin(&tx, id(a,"projectId")?, &result)?);
            }
            tx.commit()?;
            Ok(result)
        }
        _=>bail!("Unknown context operation")
    }
}

pub(super) fn write_record(c:&Transaction<'_>,m:&str,a:&Value)->Result<Value>{
    match m{
        "context.create"=>{
            let p=id(a,"projectId")?;let n=id(a,"id")?;
            ensure!(a["kind"]!="Rule","Standing rules are authored in the desktop app");
            let mut v=a.clone();v["visibility"]=json!("AI");v["revision"]=Value::Null;
            v.as_object_mut().context("Expected object")?.remove("trackRevisions");
            let owner=content_blocks::Owner{project:p,kind:"knowledge",id:n};
            if content_blocks::create::has_edits(a) {
                let previous=visible_note_if_present(c,p,n)?;
                return content_blocks::create::save(c,&owner,&v,previous.as_ref(),
                    |request| Ok(receipt(&save_note_in(c,request)?)));
            }
            if let Some(existing)=visible_note_if_present(c,p,n)?{
                // Compare the values that the original save actually persisted.
                let title = note_title(a)?;
                let occurred = chronology::event_date(a, s(a, "kind")?)?;
                ensure!(existing["title"] == title && existing["occurredOn"].as_str() == occurred
                    && ["kind","summary","body","provenance"].iter().all(|k| existing[*k] == a[*k]),
                    "Record ID already used; retrieve current record");
                content_blocks::create::check_text_retry(c,&owner,s(&existing,"body")?)?;
                return Ok(receipt(&existing));
            }
            v["blockEdits"]=Value::Null;
            Ok(receipt(&save_note_in(c,&v)?))
        },
        "context.update"=>{
            let p=id(a,"projectId")?;let n=id(a,"id")?;let mut v=visible_note(c,p,n)?;
            ensure!(v["kind"]!="Rule","Standing rules are authored in the desktop app");
            ensure!(v["revision"]==a["revision"],"Revision conflict; retrieve current record");
            check_record_pin(c,p,a,&v)?;
            let patch=a.get("patch").and_then(Value::as_object).ok_or_else(||anyhow!("Patch required"))?;
            ensure!(!patch.is_empty()&&patch.keys().all(|k|["title","kind","summary","body","bodyEdit","provenance","occurredOn","blockEdits"].contains(&k.as_str())),"Invalid patch field");
            ensure!(patch.get("kind").is_none_or(|k|k!="Rule"),"Standing rules are authored in the desktop app");
            ensure!(!(patch.contains_key("body") && patch.contains_key("bodyEdit")),"Supply either body or bodyEdit");
            // A missing grant on a shared write must never select the desktop path.
            v["blockAccess"]=if a["blockAccess"].is_object(){a["blockAccess"].clone()}else{json!({})};
            for(k,value)in patch {
                if k=="bodyEdit" { edit_body(&mut v["body"],value)?; }
                else { v[k.as_str()]=value.clone(); }
            }
            Ok(receipt(&save_note_in(c,&v)?))
        },
        _=>bail!("Unknown context operation")
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn project(c:&mut Connection,name:&str)->String{super::super::dispatch(c,"project.create",&json!({"name":name})).unwrap()["id"].as_str().unwrap().to_string()}
    fn add(c:&mut Connection,p:&str,name:&str,visibility:&str,body:&str)->Value{
        let n=Uuid::new_v4().to_string();save_note(c,&json!({"id":n,"projectId":p,"title":name,"kind":"Note","summary":"Summary","body":body,"visibility":visibility,"provenance":"Declared","revision":null})).unwrap()
    }
    #[test]
    fn knowledge_reads_and_writes_reject_independent_copies_at_the_same_revision() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c, "Dispatch");
        let mut note = add(c, &p, "Departure", "AI", "Draft");
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("manual.sqlite");
        c.execute("VACUUM INTO ?1", [path.to_str().unwrap()])?;
        let mut other = open(&path)?;
        for (db, text) in [(&mut *c, "North"), (&mut other, "South")] {
            note["body"] = json!(text);
            assert_eq!(save_note(db, &note)?["revision"], "2");
        }
        let head = json!({"projectId":p,"id":note["id"],"trackRevisions":true});
        let pin = dispatch(c, "context.get", &head)?["revisionPin"].clone();
        let hits = dispatch(c, "context.search", &json!({
            "projectId":p,"query":"Departure","trackRevisions":true
        }))?;
        let feed = dispatch(c, "context.changes", &json!({
            "projectId":p,"since":"1","trackRevisions":true
        }))?;
        let mut pending = json!({"projectId":p,"id":note["id"],"revision":"2",
            "trackRevisions":true,"revisionPin":pin,"patch":{"body":"North revised"}});
        for arg in [json!({"bodyOffset":1}),json!({"field":"body","bodyOffset":1}),
                    json!({"sinceRevision":"1","diffOffset":1})] {
            let mut read = pending.clone();
            read.as_object_mut().unwrap().extend(arg.as_object().unwrap().clone());
            assert!(dispatch(&mut other, "context.get", &read).is_err());
            dispatch(c, "context.get", &read)?;
        }
        assert!(dispatch(&mut other, "context.update", &pending).is_err());
        assert_eq!(get_note(&other, &p, s(&note,"id")?)?["body"], "South");
        assert!(pin.is_string());
        assert_eq!(hits["items"][0]["revisionPin"], pin);
        assert_eq!(feed["items"][0]["revisionPin"], pin);
        drop(other);
        let mut other = open(&path)?;
        let here = dispatch(&mut other, "context.get", &head)?;
        assert_ne!(here["revisionPin"], pin);
        pending["revisionPin"] = here["revisionPin"].clone();
        pending["patch"]["body"] = json!("South revised");
        add(&mut other, &p, "Unrelated", "AI", "Independent");
        let saved = dispatch(&mut other, "context.update", &pending)?;
        assert_eq!(saved["revision"], "3");
        assert_ne!(saved["revisionPin"], pending["revisionPin"]);
        assert_eq!(dispatch(&mut other, "context.get", &head)?["revisionPin"], saved["revisionPin"]);
        let cached: Vec<String> = other.prepare("SELECT revision FROM temp.record_pins")?
            .query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
        assert_eq!(cached, ["3"]);
        drop(other);
        let mut reopened = open(&path)?;
        assert_eq!(reopened.query_row("SELECT count(*) FROM temp.record_pins", [], |r| r.get::<_, i64>(0))?, 0);
        assert_eq!(dispatch(&mut reopened, "context.get", &head)?["revisionPin"], saved["revisionPin"]);
        Ok(())
    }

    #[test]
    fn latest_change_per_record_keeps_removals_and_the_page_boundary() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c,"Shifts");
        let mut a = add(c,&p,"Timetable","AI","Draft");
        let b = add(c,&p,"Briefing","AI","Open");
        let third = add(c,&p,"Notice","AI","Current");
        a["body"] = json!("Approved");
        let mut a = save_note(c,&a)?;
        archive_note(c,&json!({"projectId":p,"id":b["id"],"revision":"1"}),true)?;
        let first = changes(c,&json!({"projectId":p,"since":"0","limit":1,"latestPerRecord":true}))?;
        assert_eq!(first["items"][0]["id"],third["id"]);
        assert_eq!(first["nextSince"],"3");
        a["body"] = json!("Later edit");
        save_note(c,&a)?;
        let last = changes(c,&json!({"projectId":p,"since":first["nextSince"],"until":first["until"],"latestPerRecord":true}))?;
        assert_eq!(last["items"][0]["revision"],"2");
        assert_eq!(last["items"][0]["id"],a["id"]);
        assert_eq!(last["items"][1]["action"],"removed");
        assert_eq!(last["items"][1]["id"],b["id"]);
        assert_eq!(last["nextSince"],"5");
        assert_eq!(last["hasMore"],false);
        let all = changes(c,&json!({"projectId":p,"since":"0","until":"5"}))?;
        assert_eq!(all["items"].as_array().unwrap().len(),5);
        assert!(all.get("latestPerRecord").is_none());
        Ok(())
    }

    #[test]
    fn change_summaries_only_describe_the_current_shared_revision() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c, "Dispatch");
        let a = add(c, &p, "Cutover", "AI", "Never inline body text");
        let mut b = add(c, &p, "Checklist", "AI", "Verify route");
        b["summary"] = json!("Depot 🌊 ".repeat(110));
        let b = save_note(c, &b)?;
        let args = json!({"projectId":p,"since":"start","latestPerRecord":true,"includeSummaries":true});
        let full = changes(c, &args)?;
        assert_eq!(full["items"][0]["title"], a["title"]);
        assert_eq!(full["items"][1]["summary"], b["summary"]);
        assert!(!full.to_string().contains("Never inline body text"));
        let raw = changes(c, &json!({"projectId":p,"since":"0","includeSummaries":true}))?;
        assert_eq!(raw["items"][1]["summaryUnavailable"], "notCurrent");
        assert!(raw["items"][1].get("summary").is_none());
        let mut next = args.clone();
        next["since"] = json!("1");
        next["budgetBytes"] = json!(512);
        let compact = changes(c, &next)?;
        assert_eq!(compact["items"][0]["detailOnRequest"], true);
        assert!(compact["items"][0].get("summary").is_none());
        assert_eq!(compact["nextSince"], "3");
        let mut moved = b.clone();
        moved["visibility"] = json!("Local");
        moved["title"] = json!("Private replacement");
        save_note(c, &moved)?;
        let mut previous = args.clone();
        previous["until"] = full["until"].clone();
        let historical = changes(c, &previous)?;
        assert_eq!(historical["items"][1]["summaryUnavailable"], "notCurrent");
        assert!(historical["items"][1].get("title").is_none());
        assert!(historical["items"][1].get("summary").is_none());
        let gone = changes(c, &args)?;
        assert_eq!(gone["items"][1]["action"], "removed");
        assert!(gone["items"][1].get("summary").is_none());
        let default = changes(c, &json!({"projectId":p,"since":"start","latestPerRecord":true}))?;
        assert!(default["items"][0].get("title").is_none());
        assert_eq!(default["nextSince"], gone["nextSince"]);
        Ok(())
    }

    #[test]
    fn exact_metadata_and_field_windows_respect_the_wire_budget() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=project(c,"Handoff");
        let body="🚉 Check the night route.\n".repeat(75);
        let mut note=add(c,&p,"Night inspection","AI",&body);
        let title="Station 🚉 ".repeat(35);
        let summary="Passenger notice 🌊\n".repeat(45);
        note["title"]=json!(title.trim());
        note["summary"]=json!(summary);
        let current=save_note(c,&note)?;
        let mut args=json!({"projectId":p,"id":current["id"],"revision":current["revision"]});
        let full=get(c,&args)?;
        assert_eq!(full["title"],current["title"]);
        assert_eq!(full["summary"],current["summary"]);
        let exact=wire_size(&full)?;
        args["budgetBytes"]=json!(exact);
        assert_eq!(get(c,&args)?,full);
        args["budgetBytes"]=json!(exact-1);
        let preview=get(c,&args)?;
        assert_eq!(preview["truncatedFields"],json!(["title","summary"]));
        assert!(wire_size(&preview)?<exact);
        args["budgetBytes"]=json!(512);
        for field in ["title","summary","body"] {
            args["field"]=json!(field);
            args.as_object_mut().unwrap().remove("bodyOffset");
            let mut reconstructed=String::new();
            loop {
                let page=get(c,&args)?;
                assert!(wire_size(&page)?<=512);
                assert_eq!(page["field"],field);
                assert_eq!(page["bodyOffset"],reconstructed.len());
                assert!(page.get("body").is_none());
                reconstructed.push_str(s(&page,"value")?);
                if page["nextOffset"].is_null() { break; }
                args["bodyOffset"]=page["nextOffset"].clone();
            }
            assert_eq!(reconstructed,s(&current,field)?);
        }
        args["bodyOffset"]=json!(1);
        assert!(get(c,&args).is_err());
        args["bodyOffset"]=json!(4);
        args["revision"]=json!("1");
        assert!(get(c,&args).is_err());
        args.as_object_mut().unwrap().remove("revision");
        assert!(get(c,&args).is_err());
        Ok(())
    }

    #[test]
    fn short_escaped_metadata_can_use_a_small_preview_budget() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c, "Dispatch");
        let mut note = add(c, &p, &"Nord 🧭 ".repeat(5), "AI", "Dispatch note.");
        note["summary"] = json!("\\\"🌊\"\r\n".repeat(9));
        let current = save_note(c, &note)?;
        let mut args = json!({"projectId":p,"id":current["id"],"revision":current["revision"]});
        let full = get(c, &args)?;
        assert_eq!(full["title"], current["title"]);
        assert_eq!(full["summary"], current["summary"]);
        let exact = wire_size(&full)?;
        assert!(exact > 384);
        args["budgetBytes"] = json!(exact - 1);
        let preview = get(c, &args)?;
        assert_eq!(preview["title"], full["title"]);
        assert_eq!(preview["truncatedFields"], json!(["summary"]));
        assert!(wire_size(&preview)? < exact);
        args["budgetBytes"] = json!(384);
        let smallest = get(c, &args)?;
        assert!(wire_size(&smallest)? <= 384);
        assert!(s(&full, "title")?.starts_with(s(&smallest, "title")?));
        assert!(s(&full, "summary")?.starts_with(s(&smallest, "summary")?));
        assert!(smallest["truncatedFields"].as_array().unwrap().iter().any(|field| field == "summary"));
        Ok(())
    }

    #[test]
    fn knowledge_suffix_is_pinned_and_returns_absolute_boundaries() -> Result<()> {
        let c=&mut init(Connection::open_in_memory()?)?;
        let p=project(c,"Shift log");
        let prefix="first shift\n".repeat(90);
        let note=add(c,&p,"Depot","AI",&format!("{prefix}🚚 done"));
        let mut a=json!({"projectId":p,"id":note["id"],"bodyOffset":-6,"budgetBytes":512});
        assert!(get(c,&a).is_err());
        a["revision"]=note["revision"].clone();
        let tail=get(c,&a)?;
        assert_eq!(tail["body"],"🚚 done");
        assert_eq!(tail["bodyOffset"],prefix.len());
        assert!(tail["nextOffset"].is_null() && tail.get("summary").is_none());
        a["field"]=json!("body");
        assert_eq!(get(c,&a)?["value"],tail["body"]);
        a["bodyOffset"]=json!(i64::MIN);
        let first=get(c,&a)?;
        assert_eq!(first["bodyOffset"],0);
        assert!(first["nextOffset"].as_u64().unwrap()>0);
        a["bodyOffset"]=json!(prefix.len()+1);
        assert!(get(c,&a).is_err());
        a["bodyOffset"]=json!(-6);
        a["revision"]=json!("99");
        assert!(get(c,&a).is_err());
        Ok(())
    }

    #[test]
    fn body_comparisons_require_both_revisions_to_be_shared() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let project_id = project(c,"Private draft");
        let mut note = add(c,&project_id,"Timetable","Local","Unpublished");
        note["visibility"] = json!("AI");
        note["body"] = json!("Published");
        let shared = save_note(c,&note)?;
        let args = json!({"projectId":project_id,"id":shared["id"],"sinceRevision":"1"});
        assert!(get(c,&args).is_err());
        assert_eq!(get(c,&json!({"sinceRevision":"2","id":shared["id"],"projectId":project_id}))?["bodyDiff"],"");
        archive_note(c,&json!({"projectId":project_id,"id":shared["id"],"revision":"2"}),true)?;
        assert!(get(c,&args).is_err());
        Ok(())
    }

    #[test]
    fn body_comparisons_signal_changed_metadata_and_only_visible_successors() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c,"Seasonal timetable");
        let mut note = add(c,&p,"Timetable","AI","Published");
        let mut args = json!({"projectId":p,"id":note["id"],"sinceRevision":"1","budgetBytes":600});
        note["kind"] = json!("Event");
        note["occurredOn"] = json!("2026-10-25");
        let mut event = save_note(c,&note)?;
        let page = get(c,&args)?;
        assert_eq!(page["bodyDiff"],"");
        assert_eq!(page["metadataChanges"],json!({"kind":"Event","occurredOn":"2026-10-25"}));
        event["summary"] = json!("🚉".repeat(300));
        event["body"] = json!("Next service\n".repeat(100));
        let edited = save_note(c,&event)?;
        let small = get(c,&args)?;
        assert_eq!(small["detailOnRequest"],true);
        assert!(small["nextOffset"].is_number());
        args["diffOffset"] = small["nextOffset"].clone();
        args["revision"] = edited["revision"].clone();
        let continuation = get(c,&args)?;
        assert!(continuation.get("metadataChanges").is_none());
        assert!(continuation.get("detailOnRequest").is_none());

        let decision = |title:&str| json!({"projectId":p,"id":Uuid::new_v4().to_string(),
            "title":title,"kind":"Decision","provenance":"Declared","summary":"","body":"Stay open","visibility":"AI"});
        let prior = save_note(c,&decision("November"))?;
        let next = save_note(c,&decision("December"))?;
        super::super::dispatch(c,"decision.supersede",&json!({"projectId":p,"id":prior["id"],
            "linkId":Uuid::new_v4().to_string(),"revision":"1","successorId":next["id"],
            "successorRevision":"1","rationale":"Timetable change"}))?;
        let query = json!({"projectId":p,"id":prior["id"],"sinceRevision":"1","trackRevisions":true});
        let diff = get(c,&query)?;
        assert_eq!(diff["bodyDiff"],"");
        assert_eq!(diff["supersededBy"]["id"],next["id"]);
        assert!(diff["supersededBy"]["revisionPin"].is_string());
        archive_note(c,&json!({"projectId":p,"id":next["id"],"revision":"2"}),true)?;
        let after = get(c,&query)?;
        assert_eq!(after.get("supersededBy"),Some(&Value::Null));
        assert_eq!(after["revisionPin"],diff["revisionPin"]);
        Ok(())
    }

    #[test]
    fn exact_body_edits_preserve_unquoted_text_and_reject_ambiguous_or_stale_writes() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c,"Authoring");
        let note=add(&mut c,&p,"Specification","AI","Préface aaa\nRègle: 日本語\nFin.");
        let request=|revision:&str,patch:Value| json!({"projectId":p,"id":note["id"],"revision":revision,"patch":patch});
        let edit=|old:&str,new:&str| json!({"bodyEdit":{"oldText":old,"newText":new}});
        for bad in [edit("aa","a"),edit("","a"),edit("not present","x"),
            json!({"body":"replace all","bodyEdit":{"oldText":"Fin.","newText":"Fin"}})] {
            assert!(dispatch(&mut c,"context.update",&request("1",bad)).is_err());
        }
        let no_op=dispatch(&mut c,"context.update",&request("1",edit("日本語","日本語"))).unwrap();
        assert_eq!(no_op["revision"],"1");
        let patch=json!({"summary":"Revised","bodyEdit":{"oldText":"Règle: 日本語","newText":"Règle: 東京"}});
        assert_eq!(dispatch(&mut c,"context.update",&request("1",patch.clone())).unwrap()["revision"],"2");
        assert!(dispatch(&mut c,"context.update",&request("1",patch)).is_err());
        assert!(dispatch(&mut c,"context.update",&request("2",edit("東京",&"x".repeat(256*1024)))).is_err());
        let current=visible_note(&c,&p,note["id"].as_str().unwrap()).unwrap();
        assert_eq!(current["revision"],"2");
        assert_eq!(current["summary"],"Revised");
        assert_eq!(current["body"],"Préface aaa\nRègle: 東京\nFin.");
    }
    #[test]
    fn bounded_text_keeps_escaping_utf8_and_the_final_cursor_within_budget() -> Result<()> {
        let text = "\n🌊\u{0003}\"\\a";
        let start = 100_000;
        let make = |part: &str| json!({
            "body": part,
            "nextOffset": (part.len() < text.len()).then_some(start + part.len())
        });
        let whole = wire_size(&make(text))?;
        let preceding = wire_size(&make(&text[..text.len() - 1]))?;
        assert!(preceding > whole);
        assert_eq!(bounded_text(text, whole, make, "body window")?, make(text));

        let first = &text[..1];
        let exact = wire_size(&make(first))?;
        assert!(bounded_text(text, exact - 1, make, "body window").is_err());
        assert_eq!(bounded_text(text, exact, make, "body window")?, make(first));
        let with_unicode = &text[..5];
        let with_unicode_size = wire_size(&make(with_unicode))?;
        assert_eq!(
            bounded_text(text, with_unicode_size - 1, make, "body window")?,
            make(first)
        );
        assert_eq!(bounded_text(text, with_unicode_size, make, "body window")?, make(with_unicode));

        let empty = |part: &str| json!({"body": part, "nextOffset": null});
        assert_eq!(bounded_text("", wire_size(&empty(""))?, empty, "body window")?, empty(""));
        Ok(())
    }

    #[test]
    fn rule_title_clipping_and_compact_pages_retain_the_cursor() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c, "Dispatch");
        let title = r#"A. "CLI" C:\équipe\2026 "Current" vs "Proposé" 🧭 "#.repeat(4);
        for name in [title.as_str(), "B. Release notes"] {
            save_note(c, &json!({
                "projectId":p,"id":Uuid::new_v4().to_string(),"kind":"Rule","title":name,
                "body":"Short guidance","summary":"","provenance":"Declared","visibility":"AI"
            }))?;
        }
        let mut args = json!({"projectId":p,"ruleArea":"Deployment","limit":1});
        let first = rules(c, &args)?;
        assert_eq!(first["items"][0]["detailOnRequest"], true);
        args["budgetBytes"] = json!(384);
        let compact = rules(c, &args)?;
        assert!(fits(&compact, 384)?);
        assert_eq!(compact["nextCursor"], first["nextCursor"]);
        let hit = &compact["items"][0];
        assert_eq!(hit["id"], first["items"][0]["id"]);
        assert_eq!(hit["revision"], first["items"][0]["revision"]);
        let prefix = s(hit, "title")?;
        assert!(!prefix.is_empty() && title.starts_with(prefix));
        args["cursor"] = compact["nextCursor"].clone();
        args["budgetBytes"] = json!(1024);
        let next = rules(c, &args)?;
        assert_eq!(next["items"][0]["title"], "B. Release notes");
        assert_eq!(next["items"][0]["detailOnRequest"], false);
        assert!(next["nextCursor"].is_null());
        Ok(())
    }

    #[test]fn standing_rules_are_scoped_revisioned_and_desktop_authored(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");let other=project(&mut c,"Other");
        let mut visible=Vec::new();
        for (pr,area,visibility,title) in [(&p,"","AI","Global"),(&p,"Core","AI","Core rule"),(&p,"UI","AI","UI rule"),(&p,"Core","Local","PRIVATE_RULE"),(&other,"","AI","OTHER_RULE")]{
            let record=save_note(&mut c,&json!({"projectId":pr,"id":Uuid::new_v4().to_string(),"kind":"Rule","title":title,"summary":"","body":"Follow rule","provenance":"Declared","visibility":visibility,"ruleArea":area})).unwrap();
            if visibility=="AI"&&pr==&p{visible.push(record);}
        }
        let args=json!({"projectId":p,"ruleArea":"core","budgetBytes":2048});
        let found=rules(&c,&args).unwrap();assert_eq!(found["items"].as_array().unwrap().len(),2);
        assert!(!found.to_string().contains("PRIVATE_RULE"));assert!(!found.to_string().contains("OTHER_RULE"));
        let mut tracked = args.clone();
        tracked["trackRevisions"] = json!(true);
        let page = dispatch(&mut c,"context.rules",&tracked).unwrap();
        for rule in page["items"].as_array().unwrap() {
            assert_eq!(rule["revisionPin"],record_pin(&c,&p,rule).unwrap());
        }
        let mut page=args.clone();page["limit"]=json!(1);let first=rules(&c,&page).unwrap();page["cursor"]=first["nextCursor"].clone();assert_eq!(rules(&c,&page).unwrap()["items"][0]["title"],"Core rule");
        assert!(dispatch(&mut c,"context.update",&json!({"projectId":p,"id":visible[0]["id"],"revision":"1","patch":{"body":"AI change"}})).is_err());
        assert!(dispatch(&mut c,"context.create",&json!({"projectId":p,"id":Uuid::new_v4().to_string(),"kind":"Rule"})).is_err());
        archive_note(&mut c,&json!({"projectId":p,"id":visible[0]["id"],"revision":"1"}),true).unwrap();
        assert!(rules(&c,&page).is_err());assert_eq!(rules(&c,&args).unwrap()["items"].as_array().unwrap().len(),1);
    }
    #[test]fn create_and_update_event_dates(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"Timeline");let n=Uuid::new_v4().to_string();
        let mut a=json!({"projectId":p,"id":n,"title":"Event","kind":"Event","summary":"","body":"","provenance":"Declared","occurredOn":"2026-01-15"});
        let receipt=dispatch(&mut c,"context.create",&a).unwrap();assert_eq!(dispatch(&mut c,"context.create",&a).unwrap(),receipt);
        a["occurredOn"]=json!("2026-01-16");assert!(dispatch(&mut c,"context.create",&a).is_err());
        let next=dispatch(&mut c,"context.update",&json!({"projectId":p,"id":n,"revision":"1","patch":{"occurredOn":"2026-01-17"}})).unwrap();
        assert_eq!(next["revision"],"2");assert_eq!(dispatch(&mut c,"context.get",&json!({"projectId":p,"id":n})).unwrap()["occurredOn"],"2026-01-17");
    }
    #[test]fn bounded_scoped_context_and_utf8(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");let q=project(&mut c,"Other");
        let body="delta 🌊 \"\\\n".repeat(900);let visible=add(&mut c,&p,"Visible","AI",&body);
        let hidden=add(&mut c,&p,"Hidden","Local","delta secret");add(&mut c,&q,"Other project","AI","delta");
        let r=dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","budgetBytes":1024})).unwrap();
        assert_eq!(r["items"].as_array().unwrap().len(),1);assert_eq!(r["items"][0]["id"],visible["id"]);assert!(wire_size(&r).unwrap()<=1024);
        let compact=dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","budgetBytes":384})).unwrap();
        assert_eq!(compact["items"][0]["id"],visible["id"]);
        assert!(wire_size(&compact).unwrap()<=384);
        assert!(dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","budgetBytes":40})).is_err());
        assert!(dispatch(&mut c,"context.get",&json!({"projectId":p,"id":hidden["id"]})).is_err());
        let meta=dispatch(&mut c,"context.get",&json!({"projectId":p,"id":visible["id"]})).unwrap();assert!(meta.get("body").is_none());
        let mut offset=0;let mut reconstructed=String::new();loop{
            let page=dispatch(&mut c,"context.get",&json!({"projectId":p,"id":visible["id"],"revision":"1","bodyOffset":offset,"budgetBytes":1024})).unwrap();
            assert!(wire_size(&page).unwrap()<=1024);reconstructed.push_str(page["body"].as_str().unwrap());
            if let Some(next)=page["nextOffset"].as_u64(){assert!(next>offset);offset=next;}else{break;}
        }assert_eq!(reconstructed,body);
    }
    #[test]
    fn small_body_budget_can_omit_large_metadata() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = project(&mut c, "Dispatch");
        let fragment = r#"Quoted state "Ready" and C:\Dispatch. "#;
        let body = "Deploy the validated package. 🧯";
        let record = save_note(&mut c, &json!({
            "projectId":p,"id":Uuid::new_v4().to_string(),"kind":"Requirement","provenance":"Declared",
            "visibility":"AI","title":fragment.repeat(11),"summary":fragment.repeat(90),"body":body
        }))?;

        let mut args = json!({"projectId":p,"id":record["id"],"revision":"1","bodyOffset":0,"budgetBytes":384});
        let compact = get(&c, &args)?;
        assert_eq!(compact["id"], record["id"]);
        assert_eq!(compact["revision"], "1");
        assert_eq!(compact["body"], body);
        assert!(compact["nextOffset"].is_null());
        assert!(wire_size(&compact)? <= 384);

        args["budgetBytes"] = json!(2048);
        let full = get(&c, &args)?;
        assert!(full["title"].is_string() && full["summary"].is_string());
        assert_eq!(full["body"], body);
        Ok(())
    }

    #[test]
    fn heading_windows_pin_absolute_offsets_and_stop_at_the_next_peer() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c,"Review");
        let before = "# Report\r\n~~~md\r\n## Limits\r\n~~~\r\n> ## Limits\r\n\r\n";
        let section = format!("  ## Limits ##\r\n{}\r\n### Notes\r\nRetain this.\r\n", "Δ 🚉 \"\\\n".repeat(90));
        let body = format!("{before}{section}## Next\r\nOther evidence.");
        let note = add(c,&p,"Night shift","AI",&body);
        let mut args = json!({"projectId":p,"id":note["id"],"heading":"Limits","budgetBytes":496});
        let mut text = String::new();
        loop {
            let page = get(c,&args)?;
            assert!(fits(&page,496)?);
            assert_eq!(page["bodyOffset"], before.len()+text.len());
            assert_eq!(page["totalBytes"], body.len());
            assert_eq!(page["sectionEndByte"], before.len()+section.len());
            let chunk = s(&page,"value")?;
            assert!(!chunk.is_empty());
            text.push_str(chunk);
            if page["nextOffset"].is_null() { break; }
            args["bodyOffset"] = page["nextOffset"].clone();
            if args["revision"].is_null() { assert!(get(c,&args).is_err()); }
            args["revision"] = page["revision"].clone();
        }
        assert_eq!(text, section);
        for offset in [-1, 1, body.find('🚉').unwrap() as i64+1, (before.len()+section.len()) as i64] {
            args["bodyOffset"] = json!(offset);
            assert!(get(c,&args).is_err());
        }
        Ok(())
    }

    #[test]
    fn body_continuation_rejects_missing_or_stale_revision() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Runbook");
        let body = "Original step. ".repeat(80);
        let note = add(&mut c, &p, "Deployment", "AI", &body);
        let mut read = json!({"projectId":p,"id":note["id"],"bodyOffset":0,"budgetBytes":1024});
        let first = dispatch(&mut c, "context.get", &read).unwrap();
        assert_eq!(first["revision"], "1");
        assert_eq!(first["summary"],"Summary");
        assert!(first["nextOffset"].as_u64().is_some_and(|offset| offset > 0));
        read["bodyOffset"] = first["nextOffset"].clone();
        assert!(dispatch(&mut c, "context.get", &read).is_err());
        read["revision"] = first["revision"].clone();
        let next = dispatch(&mut c, "context.get", &read).unwrap();
        assert!(next.get("summary").is_none());
        assert_eq!(next["id"],first["id"]);
        assert_eq!(next["title"],first["title"]);
        assert_eq!(next["provenance"],first["provenance"]);
        assert_eq!(next["bodyOffset"],first["nextOffset"]);
        let summary=dispatch(&mut c,"context.get",&json!({"projectId":p,"id":note["id"],"revision":"1","field":"summary"})).unwrap();
        assert_eq!(summary["value"],first["summary"]);
        dispatch(&mut c, "context.update", &json!({
            "projectId":p,"id":note["id"],"revision":"1","patch":{"body":"Revised steps."}
        })).unwrap();
        assert!(dispatch(&mut c, "context.get", &read).is_err());
    }
    #[test]fn visible_delta_and_update(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");
        add(&mut c,&p,"Hidden","Local","never visible");let first=add(&mut c,&p,"Visible","AI","delta");
        assert_eq!(feed_position(&c,&p).unwrap().0,1);
        let updated=dispatch(&mut c,"context.update",&json!({"projectId":p,"id":first["id"],"revision":"1","patch":{"body":"changed"}})).unwrap();
        assert_eq!(updated["revision"],"2");
        assert!(dispatch(&mut c,"context.update",&json!({"projectId":p,"id":first["id"],"revision":"1","patch":{"body":"stale"}})).is_err());
        archive_note(&mut c,&json!({"projectId":p,"id":first["id"],"revision":"2"}),true).unwrap();
        let delta=dispatch(&mut c,"context.changes",&json!({"projectId":p,"since":"0","limit":2})).unwrap();
        assert_eq!(delta["nextSince"],"2");assert_eq!(delta["hasMore"],true);
        let last=dispatch(&mut c,"context.changes",&json!({"projectId":p,"since":"2","until":delta["until"]})).unwrap();
        assert_eq!(last["items"][0]["action"],"removed");assert_eq!(last["nextSince"],"3");
        assert!(dispatch(&mut c,"context.get",&json!({"projectId":p,"id":first["id"]})).is_err());
    }
    #[test]
    fn event_ranges_use_authored_days_before_paging_and_preserve_scope() {
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c,"Timeline");
        let event=|c:&mut Connection,title:&str,date:&str,visibility:&str| save_note(c,&json!({
            "projectId":p,"id":Uuid::new_v4().to_string(),"kind":"Event","title":title,"summary":"",
            "body":"Release entry","visibility":visibility,"provenance":"Observed","occurredOn":date
        })).unwrap();
        let last=event(&mut c,"Release B","2024-02-29","AI");
        let first=event(&mut c,"Release A","2024-02-01","AI");
        let outside=event(&mut c,"Release C","2024-03-01","AI");
        event(&mut c,"Local only","2024-02-28","Local");
        let mut a=json!({"projectId":p,"occurredFrom":"2024-02-01","occurredThrough":"2024-02-29","limit":1});
        let page=search(&c,&a).unwrap();
        assert_eq!(page["items"][0]["id"],last["id"]);
        assert_eq!(page["items"][0]["occurredOn"],"2024-02-29");
        a["cursor"]=page["nextCursor"].clone();
        let second=search(&c,&a).unwrap();
        assert_eq!(second["items"][0]["id"],first["id"]);
        assert!(second["nextCursor"].is_null());
        a["occurredFrom"]=json!("2024-02-02");assert!(search(&c,&a).is_err());
        a.as_object_mut().unwrap().remove("cursor");
        a["query"]=outside["id"].clone();assert_eq!(search(&c,&a).unwrap()["items"],json!([]));
        a["query"]=json!("Release");assert_eq!(search(&c,&a).unwrap()["items"][0]["id"],last["id"]);
        a["kind"]=json!("Decision");assert!(search(&c,&a).is_err());a["kind"]=json!("Event");
        a["occurredFrom"]=json!("2024-03-01");assert!(search(&c,&a).is_err());
        a["occurredFrom"]=json!("2023-02-29");assert!(search(&c,&a).is_err());
    }
    #[test]
    fn exact_title_opens_the_record_but_a_passage_still_points_into_its_body() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c,"Operations");
        let name = "W-0001 — Night routes and implementation checkpoint";
        let body = format!("New timetable\n{}\nNight routes and implementation checkpoint for W-0001. OLD731.", "Zürich 南駅. ".repeat(600));
        let note = add(c,&p,name,"AI",&body);
        for title in [name.to_owned(), name.to_ascii_uppercase()] {
            let result = search(c,&json!({"projectId":p,"query":title}))?;
            let hit = &result["items"][0];
            assert_eq!(hit["id"],note["id"]);
            assert!(hit.get("bodyOffset").is_none());
            assert_eq!(hit["excerpt"],"");
        }
        let result = search(c,&json!({"projectId":p,"query":"Night routes OLD731"}))?;
        let hit = &result["items"][0];
        let offset = hit["bodyOffset"].as_u64().unwrap() as usize;
        assert!(offset>8000 && body[offset..].contains("OLD731"));
        assert!(s(hit,"excerpt")?.contains("OLD731"));
        Ok(())
    }

    #[test]
    fn compact_search_keeps_the_source_passage_without_changing_the_page() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c,"Operations");
        let body = format!("{}\nRoute TRN736514 moved to hall K. Confirm the last transfer.", "Übergang 南駅. ".repeat(600));
        for title in ["Night log A", "Night log B"] {
            save_note(c,&json!({"projectId":p,"id":Uuid::new_v4().to_string(),"kind":"Note",
                "title":title,"summary":"Dispatch notices. ".repeat(32),"body":body,
                "visibility":"AI","provenance":"Observed"}))?;
        }
        add(c,&p,"Private log","Local",&body);
        let mut args = json!({"projectId":p,"query":"TRN736514","limit":1});
        let full = search(c,&args)?;
        let first = &full["items"][0];
        let offset = first["bodyOffset"].as_u64().unwrap() as usize;
        assert!(offset > 8000 && body.is_char_boundary(offset));
        for b in [512,640,768] {
            args["budgetBytes"] = json!(b);
            let page = search(c,&args)?;
            assert!(fits(&page,b)?);
            assert_eq!(page["nextCursor"], full["nextCursor"]);
            let hit = &page["items"][0];
            assert_eq!(hit["id"],first["id"]);
            assert_eq!(hit["detailOnRequest"],true);
            assert_eq!(hit["bodyOffset"],offset);
            if b >= 640 {
                assert_eq!(hit["provenance"],first["provenance"]);
                assert_eq!(hit["excerpt"],first["excerpt"]);
            }
            let read = get(c,&json!({"projectId":p,"id":hit["id"],"revision":hit["revision"],
                "bodyOffset":hit["bodyOffset"],"budgetBytes":1024}))?;
            assert!(s(&read,"body")?.contains("TRN736514 moved to hall K."));
        }
        args["cursor"] = full["nextCursor"].clone();
        let last = search(c,&args)?;
        assert!(last["nextCursor"].is_null());
        assert_ne!(last["items"][0]["id"],first["id"]);
        assert_eq!(last["items"][0]["bodyOffset"],offset);
        Ok(())
    }

    #[test]
    fn search_excerpt_points_into_the_original_revision_in_utf8_bytes() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Review");
        let body = format!("{}\nRéconciliation différée. Replay the previous cursor.", "Résumé 日本語. ".repeat(120));
        let note = add(&mut c, &p, "Decision log", "AI", &body);
        let hit = search(&c, &json!({"projectId":p,"query":"reconciliation differee"})).unwrap()["items"][0].clone();
        let offset = hit["bodyOffset"].as_u64().unwrap() as usize;
        assert!(offset > 0 && body.is_char_boundary(offset));
        let page = get(&c, &json!({"projectId":p,"id":note["id"],"revision":hit["revision"],"bodyOffset":offset,"budgetBytes":1024})).unwrap();
        assert!(page["body"].as_str().unwrap().contains("Réconciliation différée. Replay the previous cursor."));
        assert!(search(&c, &json!({"projectId":p,"query":note["id"]})).unwrap()["items"][0].get("bodyOffset").is_none());
    }
    #[test]
    fn search_handles_title_id_concepts_and_kind_without_expanding_scope() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Reader");
        let exact = add(&mut c, &p, "Context contract", "AI", "Stable pointer.");
        add(&mut c, &p, "Context contract appendix", "AI", "Context contract.");
        let dirty = add(&mut c, &p, "Dirty guards", "AI", "Navigation.");
        let private = add(&mut c, &p, "Dirty guards", "Local", "Local design.");
        for (q,id) in [("Context contract",&exact["id"]),(exact["id"].as_str().unwrap(),&exact["id"]),
            ("how to avoid losing edits when AI updates a document",&dirty["id"]),("modifiche non salvate",&dirty["id"])] {
            let r=search(&c,&json!({"projectId":p,"query":q})).unwrap();
            assert_eq!(r["items"][0]["id"],*id);
            assert!(!r.to_string().contains(private["id"].as_str().unwrap()));
        }
        let mention=add(&mut c,&p,"Cross reference","AI",exact["id"].as_str().unwrap());
        let mut by_id=json!({"projectId":p,"query":exact["id"],"limit":1});
        let first=search(&c,&by_id).unwrap();
        assert_eq!(first["items"][0]["id"],exact["id"]);
        by_id["cursor"]=first["nextCursor"].clone();
        assert_eq!(search(&c,&by_id).unwrap()["items"][0]["id"],mention["id"]);
        let mut args=json!({"projectId":p,"query":"Context contract","kind":"Note","limit":1});
        args["cursor"]=search(&c,&args).unwrap()["nextCursor"].clone();
        args["kind"]=json!("Requirement");
        assert!(search(&c,&args).is_err());
        args.as_object_mut().unwrap().remove("cursor");
        assert_eq!(search(&c,&args).unwrap()["items"],json!([]));
        assert_eq!(search(&c,&json!({"projectId":p,"query":private["id"]})).unwrap()["items"],json!([]));
    }
    #[test]
    fn search_matches_the_requested_source_role_without_changing_literal_lookup() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Offline gateway");
        for (kind,title,body) in [
            ("Note","Storage specification","Retain unsaved changes for Glacier during a reconnect."),
            ("Note","Integrated acceptance observations","Glacier audit query: concorrenza modifiche non salvate."),
            ("Note","Gateway mandate","Investigate Glacier dirty guards."),
            ("Requirement","Retention period","Glacier retains edits for three days."),
            ("Decision","Choose a buffer","Glacier uses a durable journal."),
            ("Solution","Recover the journal","Glacier replays entries on reconnect."),
            ("Event","Gateway rollout","Glacier installation completed."),
            ("Note","Different report","A separate product."),
        ] {
            save_note(&mut c, &json!({"projectId":p,"id":Uuid::new_v4().to_string(),"title":title,
                "kind":kind,"summary":"","body":body,"visibility":"AI","provenance":"Declared",
                "occurredOn":if kind=="Event" {Some("2026-01-01")}else{None}})).unwrap();
        }
        for (q,title) in [
            ("concorrenza modifiche non salvate","Storage specification"),
            ("resoconto Glacier","Integrated acceptance observations"),
            ("mandato Glacier","Gateway mandate"),("requisiti Glacier","Retention period"),
            ("decisione Glacier","Choose a buffer"),("soluzione Glacier","Recover the journal"),
            ("cronologia Glacier","Gateway rollout"),("Gateway mandate","Gateway mandate"),
        ] {
            let r = search(&c,&json!({"projectId":p,"query":q})).unwrap();
            assert_eq!(r["items"][0]["title"],title,"{q}");
            assert!(r["items"].as_array().unwrap().iter().all(|i|i["title"]!="Different report"));
        }
    }

    #[test]
    fn search_prefers_title_summary_and_body_phrase_matches() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Warehouse incident follow-up");
        let title = add(&mut c, &p, "Crane operations", "AI", "Follow freight instructions");
        let summary = save_note(&mut c, &json!({
            "projectId":p,"id":Uuid::new_v4().to_string(),"title":"Dispatch instructions","kind":"Note",
            "summary":"Freight handling","body":"Review crane operations","provenance":"Declared","visibility":"AI"
        })).unwrap();
        let phrase = add(&mut c, &p, "Preflight check", "AI", "Inspect the freight crane");
        let separate = add(&mut c, &p, "Safety check", "AI", "The crane services the freight zone");

        let results = search(&c, &json!({"projectId":p,"query":"freight cran","limit":4})).unwrap();
        let ids = results["items"].as_array().unwrap().iter().map(|item| &item["id"]).collect::<Vec<_>>();
        assert_eq!(ids, vec![&title["id"], &summary["id"], &phrase["id"], &separate["id"]]);
    }

    #[test]
    fn search_cursor_is_stable_when_out_of_scope_notes_change() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Warehouse incident follow-up");
        let other = project(&mut c, "Separate maintenance project");
        let freight = add(&mut c, &p, "Checklist A", "AI", "freight freight freight freight freight freight crane");
        let crane = add(&mut c, &p, "Checklist B", "AI", "crane crane crane crane crane freight crane");
        for i in 0..20 {
            add(&mut c, &other, &format!("Background item {i}"), "AI", "migration checklist");
        }
        for i in 0..8 {
            add(&mut c, &other, &format!("Freight entry {i}"), "AI", "daily freight manifest");
        }

        let args = json!({"projectId":p,"query":"freight crane","limit":1,"budgetBytes":1000});
        let first = search(&c, &args).unwrap();
        let mut next = args.clone();
        next["cursor"] = first["nextCursor"].clone();
        assert!(next["cursor"].is_string());
        for i in 0..36 {
            add(&mut c, &other, &format!("Crane entry {i}"), "AI", "annual crane inspection");
        }
        assert_eq!(search(&c, &args).unwrap(), first);
        for i in 0..48 {
            add(&mut c, &p, &format!("Private freight {i}"), "Local", "daily freight manifest");
        }
        assert_eq!(search(&c, &args).unwrap(), first);
        let last = search(&c, &next).unwrap();
        assert!(last["nextCursor"].is_null());
        let ids = [&first["items"][0]["id"], &last["items"][0]["id"]];
        assert!(ids.contains(&&freight["id"]) && ids.contains(&&crane["id"]));
    }

    #[test]
    fn search_and_rules_reject_other_histories_at_the_same_sequence() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let source_path = dir.path().join("original.sqlite");
        let copy_path = dir.path().join("copy.sqlite");
        let mut source = open(&source_path)?;
        let p = project(&mut source, "Dispatch");
        let add_rule = |c: &mut Connection, title: &str| save_note(c, &json!({
            "projectId":p,"id":Uuid::new_v4().to_string(),"title":title,"kind":"Rule",
            "summary":"","body":title,"provenance":"Declared","visibility":"AI"
        }));
        add_rule(&mut source, "Common dispatch rule")?;
        add_rule(&mut source, "Evening shift")?;
        drop(source);
        fs::copy(&source_path, &copy_path)?;
        let mut source = open(&source_path)?;
        let mut copy = open(&copy_path)?;
        let query = json!({"projectId":p,"limit":1,"query":"","kind":"Rule"});
        for method in ["context.search", "context.rules"] {
            let mut next = query.clone();
            next["cursor"] = dispatch(&mut source, method, &query)?["nextCursor"].clone();
            assert!(next["cursor"].is_string());
            assert_eq!(dispatch(&mut source, method, &next)?, dispatch(&mut copy, method, &next)?);
        }
        add_rule(&mut source, "A North turnout")?;
        add_rule(&mut copy, "A South platform")?;
        for method in ["context.search", "context.rules"] {
            let mut next = query.clone();
            next["cursor"] = dispatch(&mut source, method, &query)?["nextCursor"].clone();
            assert!(dispatch(&mut copy, method, &next).is_err());
            next["cursor"] = dispatch(&mut copy, method, &query)?["nextCursor"].clone();
            assert!(dispatch(&mut copy, method, &next)?["items"][0]["id"].is_string());
        }
        Ok(())
    }

    #[test]
    fn compact_search_fits_escaped_titles_to_the_serialized_page() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c, "Dispatch");
        let label = r#"Suivi "CLI" de "Nord" 🧭 dans C:\équipes\pluie\2026 et "Été""#;
        for title in [label.to_owned(), label.repeat(5)] {
            let note = add(c, &p, &title, "AI", "Dispatch record");
            let args = json!({"projectId":p,"query":note["id"],"budgetBytes":384});
            let mut page = search(c, &args)?;
            assert!(fits(&page, 384)?);
            let hit = &page["items"][0];
            assert_eq!(hit["id"], note["id"]);
            assert_eq!(hit["truncatedFields"], json!(["title"]));
            let prefix = s(hit, "title")?;
            assert!(!prefix.is_empty() && title.starts_with(prefix));
            let next = title[prefix.len()..].chars().next().unwrap();
            page["items"][0]["title"] = json!(format!("{prefix}{next}"));
            assert!(!fits(&page, 384)?);
        }
        let mut args = json!({"projectId":p,"query":"suivi","budgetBytes":384,"limit":1});
        let first = search(c, &args)?;
        assert!(fits(&first, 384)? && first["nextCursor"].is_string());
        args["cursor"] = first["nextCursor"].clone();
        let second = search(c, &args)?;
        assert!(fits(&second, 384)? && second["nextCursor"].is_null());
        assert_ne!(first["items"][0]["id"], second["items"][0]["id"]);
        Ok(())
    }

    #[test]
    fn knowledge_hits_distinguish_partial_text_from_more_matches() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = project(&mut c, "Dispatch");
        let summary = "a".repeat(384);
        let mut note = add(&mut c, &p, &"é".repeat(128), "AI", "Handovers");
        note["summary"] = json!(summary);
        let mut current = save_note(&mut c, &note)?;
        let args = json!({"projectId":p,"query":current["id"]});
        let complete = search(&c, &args)?;
        assert!(complete["items"][0].get("truncatedFields").is_none());
        current["title"] = json!(format!("{}🚉",current["title"].as_str().unwrap()));
        current["summary"] = json!(format!("{summary} Zürich"));
        save_note(&mut c, &current)?;
        let result = search(&c, &args)?;
        assert_eq!(result["truncated"], false);
        assert!(result["nextCursor"].is_null());
        assert_eq!(result["items"][0]["truncatedFields"], json!(["title","summary"]));
        assert_eq!(result["items"][0]["summary"], summary);
        let mut compact = args;
        compact["budgetBytes"] = json!(512);
        let pointer = search(&c, &compact)?;
        assert!(fits(&pointer, 512)?);
        assert_eq!(pointer["items"][0]["detailOnRequest"], true);
        assert_eq!(pointer["items"][0]["truncatedFields"], json!(["title"]));
        Ok(())
    }

    #[test]
    fn copied_workspace_accepts_shared_prefix_and_rejects_divergent_bounds() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let original = dir.path().join("original.sqlite");
        let duplicate = dir.path().join("copy.sqlite");
        let mut source = open(&original)?;
        let p = project(&mut source, "Dispatch");
        let common_note = add(&mut source, &p, "Inspection", "AI", "Initial findings");
        let args = json!({"projectId":p});
        let common = overview(&source, &args)?["resumeCursor"].clone();
        drop(source);
        fs::copy(&original, &duplicate)?;
        let mut source = open(&original)?;
        let mut copy = open(&duplicate)?;
        for (c, title) in [(&mut source, "North inspection"), (&mut copy, "South inspection")] {
            let mut note = common_note.clone();
            note["title"] = json!(title);
            save_note(c, &note)?;
        }
        let source_page = changes(&source, &json!({"projectId":p,"since":common}))?;
        let copy_page = changes(&copy, &json!({"projectId":p,"since":common}))?;
        assert_eq!(source_page["items"][0]["sequence"], "2");
        assert_eq!(copy_page["items"][0]["id"], source_page["items"][0]["id"]);
        assert_eq!(copy_page["items"][0]["revision"], source_page["items"][0]["revision"]);
        assert_ne!(copy_page["nextSince"], source_page["nextSince"]);
        add(&mut copy, &p, "Follow-up", "AI", "New change");
        for bad in [json!({"projectId":p,"since":source_page["nextSince"]}),
                    json!({"projectId":p,"since":common,"until":source_page["until"]})] {
            assert!(changes(&copy, &bad).unwrap_err().to_string().contains("since=start"));
        }
        let continued = changes(&copy, &json!({"projectId":p,"since":copy_page["nextSince"]}))?;
        assert_eq!(continued["items"][0]["sequence"], "3");
        let replay = changes(&copy, &json!({"projectId":p,"since":"start","limit":1}))?;
        assert_eq!(replay["nextSince"], common);
        Ok(())
    }

    #[test]
    fn scoped_change_positions_bind_project_copy_and_paging_mode() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c, "Dispatch");
        let other = project(&mut c, "Survey");
        let args = json!({"projectId":p});
        let origin = overview(&c, &args).unwrap();
        assert_eq!(origin["changeCursor"], "0");
        add(&mut c, &p, "North", "AI", "Opened");
        add(&mut c, &p, "South", "AI", "Closed");
        let page = changes(&c, &json!({"projectId":p,"since":origin["resumeCursor"],
            "latestPerRecord":true,"limit":1})).unwrap();
        assert_eq!(page["hasMore"], true);
        let mut next = json!({"projectId":p,"since":page["nextSince"],"until":page["until"],"latestPerRecord":true});
        add(&mut c, &p, "West", "AI", "Pending");
        let end = changes(&c, &next).unwrap();
        assert_eq!(end["hasMore"], false);
        assert_eq!(end["items"][0]["sequence"], "2");
        assert_eq!(end["until"], page["until"]);
        next["latestPerRecord"] = json!(false);
        assert!(changes(&c, &next).is_err());
        assert!(changes(&c, &json!({"projectId":other,"since":origin["resumeCursor"]})).is_err());
        assert!(changes(&c, &json!({"projectId":other,"since":"start","until":page["until"],"latestPerRecord":true})).is_err());
        let delta = changes(&c, &json!({"projectId":p,"since":end["nextSince"]})).unwrap();
        assert_eq!(delta["items"].as_array().unwrap().len(), 1);
        assert_eq!(delta["items"][0]["sequence"], "3");
        let legacy = changes(&c, &json!({"projectId":p,"since":"1","until":"2"})).unwrap();
        assert_eq!(legacy["nextSince"], "2");
        let replay = changes(&c, &json!({"projectId":p,"since":"start"})).unwrap();
        assert_eq!(replay["items"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn create_retries_compare_the_persisted_title_and_event_date() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c, "Dispatch");
        let mut failed = Vec::new();
        for (title, kind, date) in [
            ("  Route schedule 🚚  ", "Decision", Value::Null),
            ("Fallback policy", "Decision", json!("2026-12-01")),
            ("\tFirst dispatch\n", "Event", json!("2026-12-01")),
        ] {
            let id = Uuid::new_v4().to_string();
            let mut request = json!({"projectId":p,"id":id,"kind":kind,"title":title,
                "body":"A scheduled run","summary":"Dispatch","provenance":"Declared","occurredOn":date});
            let first = dispatch(c, "context.create", &request)?;
            if dispatch(c, "context.create", &request).ok() != Some(first) { failed.push(title); }
            let note = get_note(c, &p, &id)?;
            assert_eq!(note["revision"], "1");
            assert_eq!(note["title"], title.trim());
            assert_eq!(note["occurredOn"].is_string(), kind == "Event");
            request["title"] = json!(format!("{}{}", " ".repeat(512), title));
            assert!(dispatch(c, "context.create", &request).is_err());
            request["title"] = json!(title.trim());
            request["body"] = json!("A scheduled run ");
            assert!(dispatch(c, "context.create", &request).is_err());
        }
        assert!(failed.is_empty(), "identical retries failed for {failed:?}");
        Ok(())
    }

    #[test]fn search_cursor_and_idempotent_create(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c,"One");
        let n=Uuid::new_v4().to_string();let a=json!({"projectId":p,"id":n,"title":"Delta","kind":"Note","summary":"","body":"one","provenance":"Declared"});
        let one=dispatch(&mut c,"context.create",&a).unwrap();assert_eq!(dispatch(&mut c,"context.create",&a).unwrap(),one);
        add(&mut c,&p,"Second","AI","delta");
        let page=dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","limit":1})).unwrap();
        assert!(page["nextCursor"].is_string());add(&mut c,&p,"Third","AI","delta");
        assert!(dispatch(&mut c,"context.search",&json!({"projectId":p,"query":"delta","cursor":page["nextCursor"]})).is_err());
    }
}
