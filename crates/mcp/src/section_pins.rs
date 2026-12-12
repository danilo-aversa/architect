//! A bridge can outlive a desktop restart or a restore. Numeric revisions
//! alone cannot distinguish two edits made independently in different copies.
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};

// Keep several full outlines (at most 1,000 sections each), never their text.
const CAPACITY: usize = 4096;
type Key = (String, String, i64);

#[derive(Default)]
pub(super) struct SectionPins {
    pins: HashMap<Key, String>,
    order: VecDeque<Key>,
}

fn key(project: &str, section: &Value) -> Option<Key> {
    // Section IDs are unique across the store. A get may omit documentId
    // because the desktop supplies it from the current grant.
    Some((
        project.to_owned(),
        section["id"].as_str()?.to_owned(),
        section["revision"].as_str()?.parse().ok()?,
    ))
}

impl SectionPins {
    pub(super) fn prepare(&self, project: &str, params: &mut Value) {
        params["trackSections"] = json!(true);
        if let Some(pin) = key(project, params).and_then(|k| self.pins.get(&k)) {
            params["sectionPin"] = json!(pin);
        }
    }

    pub(super) fn observe(&mut self, project: &str, result: &mut Value, refresh: bool) {
        if let Some(items) = result.get_mut("items").and_then(Value::as_array_mut) {
            for item in items {
                self.remember(project, item, false);
            }
        } else {
            self.remember(project, result, refresh);
        }
    }

    fn remember(&mut self, project: &str, item: &mut Value, refresh: bool) {
        let Some(Value::String(pin)) = item.as_object_mut().and_then(|v| v.remove("sectionPin"))
        else {
            return;
        };
        let Some(k) = key(project, item) else { return };
        // Browsing another outline must not silently rebase a pending edit.
        // Only a fresh metadata request may replace a same-numbered pin.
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
    fn pins_stay_private_and_only_metadata_rebinds_divergent_revisions() {
        let mut pins = SectionPins::default();
        let item = json!({"id":"a","revision":"2"});
        let mut outline = json!({"items":[{"id":"a","revision":"2","sectionPin":"north"}]});
        pins.observe("p", &mut outline, false);
        assert_eq!(outline["items"][0], item);
        let mut different = json!({"id":"a","revision":"2","sectionPin":"south"});
        pins.observe("p", &mut different.clone(), false);
        let mut req = json!({"id":"a","documentId":"d","revision":"02"});
        pins.prepare("p", &mut req);
        assert_eq!(req["sectionPin"], "north");
        for (project, mut input) in [
            ("other", item.clone()),
            ("p", json!({"id":"a"})),
            ("p", json!({"id":"b","revision":"2"})),
            ("p", json!({"id":"a","revision":"3"})),
        ] {
            pins.prepare(project, &mut input);
            assert!(input.get("sectionPin").is_none());
            assert_eq!(input["trackSections"], true);
        }
        pins.observe("p", &mut different, true);
        assert_eq!(different, item);
        pins.prepare("p", &mut different);
        assert_eq!(different["sectionPin"], "south");
    }
}
