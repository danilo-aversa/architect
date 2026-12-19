//! Ephemeral counters only; never retain queries or response content.
use super::*;
use std::cell::RefCell;
#[derive(Default)]
struct Count {
    calls: u64,
    bytes: u64,
    ms: u64,
    paged: u64,
    reused: u64,
}
thread_local! {
 static STATS:RefCell<BTreeMap<String,BTreeMap<String,Count>>>=const{RefCell::new(BTreeMap::new())};
}
pub(super) fn query(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let k = format!(
        "{:x}",
        Sha256::digest(json!([execution::project_ref(c, p)?, a["_grant"]]).to_string())
    );
    let view = s(a, "view")?;
    if view == "usage" {
        let rows=STATS.with(|cell|cell.borrow().get(&k).into_iter().flatten().map(|(name,v)|json!({"view":name,"requests":v.calls,"bytes":v.bytes,"estimatedTokens":v.bytes.div_ceil(4),"elapsedMs":v.ms,"paged":v.paged,"reused":v.reused})).collect());
        return paginate(
            a,
            rows,
            json!({"scope":"Successful project queries for this connection since Core started. Estimates use 4 bytes per token."}),
        );
    }
    let start = std::time::Instant::now();
    let result = super::query(c, p, a)?;
    STATS.with(|cell| {
        let mut stats = cell.borrow_mut();
        if stats.len() >= 128 && !stats.contains_key(&k) {
            if let Some(first) = stats.keys().next().cloned() {
                stats.remove(&first);
            }
        }
        let v = stats
            .entry(k)
            .or_default()
            .entry(view.to_owned())
            .or_default();
        v.calls += 1;
        v.bytes += result.to_string().len() as u64;
        v.ms += start.elapsed().as_millis() as u64;
        v.paged += u64::from(!result["nextOffset"].is_null());
        v.reused +=
            u64::from(result["unchanged"] == true) + result["alreadyKnown"].as_u64().unwrap_or(0);
    });
    Ok(result)
}
