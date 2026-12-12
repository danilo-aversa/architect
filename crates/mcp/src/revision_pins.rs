//! A bridge can outlive a desktop restart or a restore. Numeric revisions
//! alone cannot distinguish two edits made independently in different copies.
mod history;
pub(super) use history::History;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};

// Each domain can keep several full outlines or search pages, never their text.
const CAPACITY: usize = 4096;
type Key = (String, String, i64);

// Neither the project and entity IDs nor any client content need to be
// persisted. Keep the case-folded index for unambiguous Work Item reads.
#[derive(Clone, Copy, Hash, Eq, PartialEq)]
struct Index {
    exact: [u8; 32],
    folded: [u8; 32],
}

fn index((project, id, revision): Key) -> Index {
    let prefix = Sha256::new().chain_update(revision.to_le_bytes())
        .chain_update(project.as_bytes()).chain_update([0]);
    let exact = prefix.clone().chain_update(id.as_bytes()).finalize().into();
    let folded = if id.bytes().any(|b| b.is_ascii_uppercase()) {
        prefix.chain_update(id.to_ascii_lowercase()).finalize().into()
    } else {
        exact
    };
    Index { exact, folded }
}

#[derive(Default)]
pub(super) struct RevisionPins {
    pins: HashMap<Index, String>,
    order: VecDeque<Index>,
    history: Option<History>,
    pending: Vec<(Index, String, bool)>,
}

// Both UUIDs are primary keys across registers. A batch may omit registerId
// and use the desktop grant. Core also binds the register into its digest.
fn cell_key(project: &str, row: &str, column: &str, cell: &Value) -> Option<Key> {
    Some((project.to_owned(), format!("{row}/{column}"), cell["revision"].as_str()?.parse().ok()?))
}

fn key(project: &str, item: &Value) -> Option<Key> {
    if let (Some(row), Some(col)) = (item["rowId"].as_str(), item["columnId"].as_str()) {
        return cell_key(project, row, col, item);
    }
    // Section IDs are unique across the store. A get may omit documentId
    // because the desktop supplies it from the current grant.
    // Block search hits expose their own identity alongside the parent's.
    let (id, revision) = if item.get("parentRevision").is_some() {
        (&item["parentId"], &item["parentRevision"])
    } else {
        (&item["id"], &item["revision"])
    };
    let revision = revision.as_str()?.parse().ok()?;
    // Worker tools omit the slot ID. Its private alias stays in this bridge.
    // Work reads accept leading zeroes and either case of the W- prefix.
    let id = id.as_str().unwrap_or("@current");
    let number = id.strip_prefix("W-").or_else(|| id.strip_prefix("w-"))
        .and_then(|digits| digits.parse::<i64>().ok());
    let id = number.map_or_else(|| id.to_owned(), |n| format!("W-{n:04}"));
    Some((project.to_owned(), id, revision))
}

impl RevisionPins {
    pub(super) fn prepare(&self, project: &str, params: &mut Value) {
        params["trackRevisions"] = json!(true);
        if let Some(edits) = params.get_mut("edits").and_then(Value::as_array_mut) {
            for edit in edits {
                self.attach(project, edit);
            }
        } else {
            self.attach(project, params);
        }
    }

    // Work reads prefer an exact stored ID, then a unique spelling that
    // differs only by ASCII case. Keep distinct exact IDs separate.
    pub(super) fn match_work_case(&self, project: &str, params: &mut Value) {
        if params.get("revisionPin").is_some() { return; }
        let Some(request) = key(project, params).map(index) else { return };
        let mut candidates = self.pins.iter().filter(|(k, _)| k.folded == request.folded);
        if let (Some((_, pin)), None) = (candidates.next(), candidates.next()) {
            params["revisionPin"] = json!(pin);
        }
    }

    fn attach(&self, project: &str, params: &mut Value) {
        if let Some(pin) = key(project, params).and_then(|k| self.pins.get(&index(k))) {
            params["revisionPin"] = json!(pin);
        }
    }

    pub(super) fn observe(&mut self, project: &str, result: &mut Value, refresh: bool) {
        // A selected parent's block page also contains an items array.
        self.observe_item(project, result, refresh);
        if let Some(Value::Array(receipts)) = result.as_object_mut().and_then(|v| v.remove("revisionPins")) {
            for mut receipt in receipts {
                self.remember(key(project, &receipt), &mut receipt, refresh);
            }
        }
        for field in ["items", "successors"] {
            for item in result.get_mut(field).and_then(Value::as_array_mut).into_iter().flatten() {
                self.observe_item(project, item, false);
                if let Some(row) = item["rowId"].as_str().map(str::to_owned) {
                    if let Some(cells) = item.get_mut("cells").and_then(Value::as_object_mut) {
                        for (column, cell) in cells {
                            self.remember(cell_key(project, &row, column, cell), cell, false);
                        }
                    }
                }
            }
        }
        // Flush the complete response before the client can use the receipt,
        // even if the stdio process is killed immediately afterwards.
        if !self.pending.is_empty() {
            if let Some(history) = &self.history {
                if history.save(&self.pending).is_err() {
                    eprintln!("Architect could not save revision history. Re-read records after restarting MCP.");
                }
            }
            self.pending.clear();
        }
    }

    fn observe_item(&mut self, project: &str, item: &mut Value, refresh: bool) {
        self.remember(key(project, item), item, refresh);
        // Reading a predecessor cannot refresh an edit of its successor.
        for field in ["other", "supersededBy"] {
            if let Some(target) = item.get_mut(field) {
                self.remember(key(project, target), target, false);
            }
        }
    }

    fn remember(&mut self, key: Option<Key>, item: &mut Value, refresh: bool) {
        let Some(fields) = item.as_object_mut() else { return };
        let alias = fields.remove("revisionAlias");
        let Some(Value::String(pin)) = fields.remove("revisionPin") else { return };
        let Some(k) = key else { return };
        if let Some(Value::String(name)) = alias {
            self.insert((k.0.clone(), name, k.2), pin.clone(), refresh);
        }
        self.insert(k, pin, refresh);
    }

    fn insert(&mut self, k: Key, pin: String, refresh: bool) {
        let k = index(k);
        // Browsing a list must not silently rebase a pending edit.
        // A fresh read or a confirmed cell write may replace a same-numbered pin.
        if !refresh && self.pins.contains_key(&k) { return; }
        // A second process may have a different persistent observation even
        // when this client's own in-memory value already matches the review.
        if self.history.is_some() {
            self.pending.push((k, pin.clone(), refresh));
        }
        if let Some(previous) = self.pins.get_mut(&k) {
            *previous = pin;
            return;
        }
        if self.order.len() == CAPACITY {
            if let Some(expired) = self.order.pop_front() {
                self.pins.remove(&expired);
            }
        }
        self.order.push_back(k);
        self.pins.insert(k, pin);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decision_pins_hide_related_records_and_leave_pending_edits_bound() {
        let mut pins = RevisionPins::default();
        let mut links = json!({"items":[{"id":"link","other":{"id":"b","revision":"2","revisionPin":"north"}}]});
        pins.observe("p",&mut links,false);
        let mut page = json!({"id":"a","revision":"1","revisionPin":"first",
            "supersededBy":{"id":"b","revision":"2","revisionPin":"south"}});
        pins.observe("p",&mut page,true);
        let mut path = json!({"id":"a","revision":"1","revisionPin":"outer",
            "successors":[{"id":"c","revision":"3","revisionPin":"last"}]});
        pins.observe("p",&mut path,false);
        assert!(!json!([links,page,path]).to_string().contains("revisionPin"));
        for (id,revision,pin) in [("a","1","first"),("b","2","north"),("c","3","last")] {
            let mut query = json!({"id":id,"revision":revision});
            pins.prepare("p",&mut query);
            assert_eq!(query["revisionPin"],pin);
        }
    }

    #[test]
    fn handoff_pins_preserve_distinct_stored_spellings() {
        let mut pins = RevisionPins::default();
        let query = |pins: &RevisionPins, id: &str| {
            let mut input = json!({"id":id,"revision":"1"});
            pins.prepare("p",&mut input);
            pins.match_work_case("p",&mut input);
            input["revisionPin"].clone()
        };
        let lower = "5aeb0d8c-c39d-4228-9d57-d461d58bf301";
        let upper = lower.to_ascii_uppercase();
        let mixed = lower.replacen('a',"A",1);
        pins.observe("p",&mut json!({"id":lower,"revision":"1","revisionPin":"a"}),true);
        assert_eq!(query(&pins,&upper),"a");
        pins.observe("p",&mut json!({"id":upper,"revision":"1","revisionPin":"b"}),true);
        assert_eq!(query(&pins,lower),"a");
        assert_eq!(query(&pins,&upper),"b");
        assert_eq!(query(&pins,&mixed),Value::Null);
    }

    #[test]
    fn handoff_pins_cover_work_aliases_and_the_current_worker_without_exposing_them() {
        let mut pins = RevisionPins::default();
        let mut response = json!({"id":"work","revision":"2","revisionAlias":"W-0001","revisionPin":"north"});
        pins.observe("p",&mut response,true);
        assert_eq!(response,json!({"id":"work","revision":"2"}));
        for id in ["work","W-0001","w-00001"] {
            let mut query = json!({"id":id,"revision":"2"});
            pins.prepare("p",&mut query);
            assert_eq!(query["revisionPin"],"north");
        }
        let mut slot = json!({"id":"slot","revision":"2","revisionPin":"current","revisionAlias":"@current"});
        pins.observe("p",&mut slot,true);
        assert_eq!(slot,json!({"id":"slot","revision":"2"}));
        let mut request = json!({"revision":"2","requestId":"delivery"});
        pins.prepare("p",&mut request);
        assert_eq!(request["revisionPin"],"current");
        let mut other = json!({"revision":"2"});
        pins.prepare("other",&mut other);
        assert!(other.get("revisionPin").is_none());
    }

    #[test]
    fn register_pins_follow_cells_and_receipts_without_rebasing_on_query() {
        let mut pins = RevisionPins::default();
        let mut page = json!({"registerId":"t","items":[{"rowId":"r","cells":{
            "a":{"value":"preview","revision":"2","revisionPin":"north"},
            "b":{"value":null,"revision":"0","revisionPin":"empty"}
        }}]});
        let mut other = page.clone();
        other["items"][0]["cells"]["a"]["revisionPin"] = json!("south");
        for reply in [&mut page, &mut other] {
            pins.observe("p",reply,false);
            assert!(!reply.to_string().contains("revisionPin"));
        }
        let mut edit = json!({"edits":[
            {"rowId":"r","columnId":"b","revision":"0","value":"20"},
            {"rowId":"r","columnId":"a","revision":"2","value":"Next"},
            {"rowId":"other","columnId":"a","revision":"2","value":"Other"}]});
        pins.prepare("p",&mut edit);
        assert_eq!(edit["edits"][0]["revisionPin"],"empty");
        assert_eq!(edit["edits"][1]["revisionPin"],"north");
        assert!(edit["edits"][2].get("revisionPin").is_none());
        let mut reply = json!({"registerId":"t","rowId":"r","columnId":"a","revision":"2","revisionPin":"south"});
        pins.observe("p",&mut reply,true);
        assert!(reply.get("revisionPin").is_none());
        pins.prepare("p",&mut reply);
        assert_eq!(reply["revisionPin"],"south");
        let mut receipt = json!({"registerId":"t","atomic":true,"revisions":["1","3"],"revisionPins":[
            {"rowId":"r","columnId":"b","revision":"1","revisionPin":"new-b"},
            {"rowId":"r","columnId":"a","revision":"3","revisionPin":"new-a"}]});
        pins.observe("p",&mut receipt,true);
        assert_eq!(receipt,json!({"registerId":"t","atomic":true,"revisions":["1","3"]}));
        let mut req = json!({"registerId":"t","rowId":"r","columnId":"a","revision":"3"});
        pins.prepare("p",&mut req);
        assert_eq!(req["revisionPin"],"new-a");
    }

    #[test]
    fn block_pages_and_search_results_bind_the_parent_and_hide_private_stamps() {
        let mut pins = RevisionPins::default();
        let mut page = json!({"id":"section","revision":"2","revisionPin":"a",
            "items":[{"id":"table","revision":"1","title":"Timetable"}]});
        let mut hits = json!({"items":[{"id":"table","revision":"1","parentId":"note",
            "parentRevision":"3","revisionPin":"b"}]});
        for result in [&mut page, &mut hits] {
            pins.observe("p", result, false);
            assert!(!result.to_string().contains("revisionPin"));
        }
        for (id, revision, pin) in [("section","2",json!("a")), ("note","3",json!("b")), ("table","1",Value::Null)] {
            let mut req = json!({"id":id,"revision":revision});
            pins.prepare("p", &mut req);
            assert_eq!(req["revisionPin"], pin);
        }
    }

    #[test]
    fn pins_stay_private_and_only_metadata_rebinds_divergent_revisions() {
        let mut pins = RevisionPins::default();
        let item = json!({"id":"a","revision":"2"});
        let mut outline = json!({"items":[{"id":"a","revision":"2","revisionPin":"north"}]});
        pins.observe("p", &mut outline, false);
        assert_eq!(outline["items"][0], item);
        let mut different = json!({"id":"a","revision":"2","revisionPin":"south"});
        pins.observe("p", &mut different.clone(), false);
        let mut req = json!({"id":"a","documentId":"d","revision":"02"});
        pins.prepare("p", &mut req);
        assert_eq!(req["revisionPin"], "north");
        for (project, mut input) in [
            ("other", item.clone()),
            ("p", json!({"id":"a"})),
            ("p", json!({"id":"b","revision":"2"})),
            ("p", json!({"id":"a","revision":"3"})),
        ] {
            pins.prepare(project, &mut input);
            assert!(input.get("revisionPin").is_none());
            assert_eq!(input["trackRevisions"], true);
        }
        pins.observe("p", &mut different, true);
        assert_eq!(different, item);
        pins.prepare("p", &mut different);
        assert_eq!(different["revisionPin"], "south");
    }
}
