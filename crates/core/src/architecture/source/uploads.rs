use super::*;

// Staged chunks belong to one project, prototype, expected revision and upload.
// No source tree can reference a partial upload. Cancel, purge and expiry reclaim it.
fn expire(c: &Connection) -> Result<usize> {
    Ok(c.execute(
        "DELETE FROM source_uploads WHERE touched < unixepoch()-86400",
        [],
    )?)
}
pub(crate) fn clean(c: &mut Connection, a: &Value) -> Result<Value> {
    let n = expire(c)?;
    let offset = a["offset"].as_i64().unwrap_or(0).max(0);
    let mut pruned = 0usize;
    if offset == 0 {
        let projects = {
            let mut st=c.prepare("SELECT DISTINCT project_id FROM source_roots WHERE ?1 IS NULL OR project_id=?1")?;
            let rows=st.query_map([a["projectId"].as_str()], |r| r.get::<_,String>(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for p in projects {
            let tx=c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            pruned += retention::prune(&tx,&p)?;
            tx.commit()?;
        }
    }
    let mut st=c.prepare("SELECT project_id,entity_id FROM source_runtime_cleanup WHERE ?1 IS NULL OR project_id=?1 ORDER BY project_id,entity_id LIMIT 65 OFFSET ?2")?;
    let rows = st.query_map(params![a["projectId"].as_str(), offset], |r| {
        Ok(json!({"projectId":r.get::<_,String>(0)?,"id":r.get::<_,String>(1)?}))
    })?;
    let mut pending = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    let more = pending.len() > 64;
    pending.truncate(64);
    Ok(json!({"expiredChunks":n,"prunedSourceRevisions":pruned,"pending":pending,"more":more}))
}
pub(crate) fn cleaned(c: &Connection, a: &Value) -> Result<Value> {
    let n = c.execute(
        "DELETE FROM source_runtime_cleanup WHERE project_id=? AND entity_id=?",
        params![id(a, "projectId")?, id(a, "id")?],
    )?;
    Ok(json!({"acknowledged":n==1}))
}
pub(super) fn stage(c: &mut Connection, p: &str, i: &str, a: &Value) -> Result<Value> {
    let u = &a["upload"];
    let token = id(u, "uploadId")?;
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    get_project(&tx, p)?;
    expire(&tx)?;
    if u["cancel"] == true {
        let n = tx.execute(
            "DELETE FROM source_uploads WHERE project_id=? AND entity_id=? AND upload_id=?",
            params![p, i, token],
        )?;
        tx.commit()?;
        return Ok(json!({"id":i,"uploadId":token,"cancelled":n>0}));
    }
    let rev = a.get("revision").context("Expected revision is required")?;
    if rev.is_null() {
        ensure!(
            !tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE id=?)",
                [i],
                |r| r.get::<_, bool>(0)
            )?,
            "Prototype ID already exists"
        );
    } else {
        let e = entity(&tx, p, i)?;
        active(&e)?;
        root_of(&e)?;
        ensure!(e["revision"] == *rev, "Source revision conflict; reload");
    }
    let revision = rev.as_str().unwrap_or("");
    let hash = s(u, "hash")?;
    let total = u["totalBytes"].as_u64().context("Expected totalBytes")?;
    let offset = u["offset"].as_u64().context("Expected byte offset")?;
    ensure!(
        ui_assets::valid_hash(hash) && total > 0 && total <= file_limit() as u64 && offset < total,
        "Invalid staged file metadata"
    );
    let bytes = decode_hex(s(u, "hex")?)?;
    ensure!(
        !bytes.is_empty() && offset + bytes.len() as u64 <= total,
        "Invalid staged chunk length"
    );
    let existing=tx.query_row("SELECT hash,total,revision,offset+length(bytes) FROM source_uploads WHERE project_id=? AND entity_id=? AND upload_id=? ORDER BY offset DESC LIMIT 1",params![p,i,token],|r|Ok((r.get::<_,String>(0)?,r.get::<_,u64>(1)?,r.get::<_,String>(2)?,r.get::<_,u64>(3)?))).optional()?;
    let next = if let Some((h, n, r, end)) = existing {
        ensure!(
            h == hash && n == total && r == revision,
            "Upload metadata changed"
        );
        end
    } else {
        0
    };
    ensure!(offset <= next, "Missing upload bytes at offset {next}");
    let end = if offset < next {
        ensure!(tx.query_row("SELECT EXISTS(SELECT 1 FROM source_uploads WHERE project_id=? AND entity_id=? AND upload_id=? AND offset=? AND bytes=?)",params![p,i,token,offset,bytes],|r|r.get::<_,bool>(0))?,"Retried chunk differs");
        next
    } else {
        let used: usize = tx.query_row(
            "SELECT COALESCE(sum(length(bytes)),0) FROM source_uploads WHERE project_id=?",
            [p],
            |r| r.get(0),
        )?;
        ensure!(
            used + bytes.len() <= tree_limit(),
            "Source upload staging budget exceeded; commit or cancel older uploads"
        );
        tx.execute(
            "INSERT INTO source_uploads VALUES(?,?,?,?,?,?,?,?,unixepoch())",
            params![p, i, token, revision, hash, total, offset, bytes],
        )?;
        offset + bytes.len() as u64
    };
    tx.execute("UPDATE source_uploads SET touched=unixepoch() WHERE project_id=? AND entity_id=? AND upload_id=?",params![p,i,token])?;
    tx.commit()?;
    Ok(json!({"id":i,"uploadId":token,"nextOffset":end,"complete":end==total}))
}
pub(super) fn consume(
    c: &Connection,
    p: &str,
    i: &str,
    revision: &str,
    token: &str,
) -> Result<Vec<u8>> {
    let mut st=c.prepare("SELECT offset,bytes,total,hash FROM source_uploads WHERE project_id=? AND entity_id=? AND revision=? AND upload_id=? AND touched>=unixepoch()-86400 ORDER BY offset")?;
    let mut rows = st.query(params![p, i, revision, token])?;
    let mut out = Vec::new();
    let mut total = 0usize;
    let mut hash = String::new();
    while let Some(row) = rows.next()? {
        let start: usize = row.get(0)?;
        let bytes: Vec<u8> = row.get(1)?;
        total = row.get(2)?;
        hash = row.get(3)?;
        ensure!(
            out.len() == start && start + bytes.len() <= file_limit(),
            "Invalid staged chunk sequence"
        );
        out.extend_from_slice(&bytes);
    }
    ensure!(
        !out.is_empty() && out.len() == total && digest(&out) == hash,
        "Upload incomplete, expired, or SHA-256 mismatch"
    );
    drop(rows);
    drop(st);
    c.execute(
        "DELETE FROM source_uploads WHERE project_id=? AND entity_id=? AND upload_id=?",
        params![p, i, token],
    )?;
    Ok(out)
}
