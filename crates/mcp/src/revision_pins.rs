//! A bridge can outlive a desktop restart or a restore. Numeric revisions
//! alone cannot distinguish two edits made independently in different copies.
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};

// Each domain can keep several full outlines or search pages, never their text.
const CAPACITY: usize = 4096;
type Key = (String, String, i64);

#[derive(Default)]
pub(super) struct RevisionPins {
    pins: HashMap<Key, String>,
    order: VecDeque<Key>,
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
    Some((
        project.to_owned(),
        id.as_str()?.to_owned(),
        revision.as_str()?.parse().ok()?,
    ))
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

    fn attach(&self, project: &str, params: &mut Value) {
        if let Some(pin) = key(project, params).and_then(|k| self.pins.get(&k)) {
            params["revisionPin"] = json!(pin);
        }
    }

    pub(super) fn observe(&mut self, project: &str, result: &mut Value, refresh: bool) {
        // A selected parent's block page also contains an items array.
        self.remember(key(project, result), result, refresh);
        if let Some(Value::Array(receipts)) = result.as_object_mut().and_then(|v| v.remove("revisionPins")) {
            for mut receipt in receipts {
                self.remember(key(project, &receipt), &mut receipt, refresh);
            }
        }
        if let Some(items) = result.get_mut("items").and_then(Value::as_array_mut) {
            for item in items {
                self.remember(key(project, item), item, false);
                if let Some(row) = item["rowId"].as_str().map(str::to_owned) {
                    if let Some(cells) = item.get_mut("cells").and_then(Value::as_object_mut) {
                        for (column, cell) in cells {
                            self.remember(cell_key(project, &row, column, cell), cell, false);
                        }
                    }
                }
            }
        }
    }

    fn remember(&mut self, key: Option<Key>, item: &mut Value, refresh: bool) {
        let Some(Value::String(pin)) = item.as_object_mut().and_then(|v| v.remove("revisionPin"))
        else {
            return;
        };
        let Some(k) = key else { return };
        // Browsing a list must not silently rebase a pending edit.
        // A fresh read or a confirmed cell write may replace a same-numbered pin.
        if let Some(previous) = self.pins.get_mut(&k) {
            if refresh {
                *previous = pin;
            }
            return;
        }
        if self.order.len() == CAPACITY {
            if let Some(expired) = self.order.pop_front() {
                self.pins.remove(&expired);
            }
        }
        self.order.push_back(k.clone());
        self.pins.insert(k, pin);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
