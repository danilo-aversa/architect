//! Conditional reads of a bounded task packet. Recompute from the current
//! grant on each request. The client can discard its revision at any time.
use super::*;
use sha2::{Digest, Sha256};

// Cost of adding the escaped packetRevision field with a 24-character stamp.
pub(super) const SHORT_REVISION_BYTES: usize = 48;

// Every optional packet field belongs to exactly one replaceable group.
// Missing keys in a changed group are explicitly removed from the prior view.
const GROUPS: &[&[&str]] = &[
    &["work", "chat"],
    &["rules", "ruleArea", "rulesStatus"],
    &[
        "linkedArchitecture",
        "linkedMore",
        "linkedKnowledge",
        "linkedDocuments",
        "linksOmitted",
        "githubLinks",
        "githubLinksMore",
    ],
    &["searchHits", "searchDomains", "searchOmitted"],
];

fn stamp(value: &Value) -> Result<String> {
    let digest = Sha256::digest(serde_json::to_vec(value)?);
    Ok(format!("{digest:x}")[..24].to_owned())
}

pub(super) fn finish(
    mut packet: Value,
    scope: &Value,
    query: &str,
    known: Option<&str>,
    budget: usize,
) -> Result<Value> {
    let project = &packet["projectId"];
    let work = &packet["work"]["id"];
    let mut stamps = vec![stamp(&json!([
        "task-packet-v1",
        project,
        work,
        scope,
        query,
        budget
    ]))?];
    for keys in GROUPS {
        let values = keys.iter().map(|key| &packet[*key]).collect::<Vec<_>>();
        stamps.push(stamp(&json!(values))?);
    }
    let revision = stamps.join(".");
    // The short stamp can prove equality but cannot identify which groups changed.
    let unchanged = match known {
        Some(token) if token.len() == 24 => token == stamp(&json!(revision))?,
        Some(token) => token == revision,
        None => false,
    };
    if unchanged {
        return context::bounded(
            json!({"projectId":project,"id":work,"changeCursor":packet["changeCursor"],
            "packetRevision":known,"unchanged":true}),
            budget,
        );
    }
    let prior = known
        .filter(|token| token.len() == revision.len())
        .map(|s| s.split('.').collect::<Vec<_>>())
        .unwrap_or_default();
    if prior.len() == stamps.len() && prior[0] == stamps[0] {
        let mut delta = json!({"projectId":project,"id":work,"changeCursor":packet["changeCursor"],"packetRevision":revision});
        let mut changed = serde_json::Map::new();
        let mut removed = Vec::new();
        for (i, keys) in GROUPS.iter().enumerate() {
            if prior[i + 1] == stamps[i + 1] {
                continue;
            }
            for key in *keys {
                if let Some(value) = packet.get(*key) {
                    changed.insert((*key).to_owned(), value.clone());
                } else {
                    removed.push(*key);
                }
            }
        }
        delta["changed"] = Value::Object(changed);
        if !removed.is_empty() {
            delta["removed"] = json!(removed);
        }
        if context::fits(&delta, budget)? && delta.to_string().len() < packet.to_string().len() {
            return Ok(delta);
        }
    }
    packet["packetRevision"] = json!(revision);
    if !context::fits(&packet, budget)? {
        packet["packetRevision"] = json!(stamp(&json!(revision))?);
        if !context::fits(&packet, budget)? {
            packet.as_object_mut().unwrap().remove("packetRevision");
        }
    }
    context::bounded(packet, budget)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn short_revision_retains_content_and_checks_scope_before_confirming_equality() {
        let scope = json!({"architecture":true,"documentId":"d"});
        let packet = json!({"projectId":"p","work":{"id":"w"},"changeCursor":"8",
            "linkedKnowledge":[{"id":"n","summary":"a".repeat(710)}]});
        let first = finish(packet.clone(), &scope, "goal", None, 1024).unwrap();
        let token = first["packetRevision"].as_str().unwrap();
        assert_eq!(token.len(), 24);
        assert_eq!(context::wire_size(&first).unwrap() - context::wire_size(&packet).unwrap(), SHORT_REVISION_BYTES);
        assert_eq!(first["linkedKnowledge"], packet["linkedKnowledge"]);
        assert_eq!(
            finish(packet.clone(), &scope, "goal", Some(token), 1024).unwrap()["unchanged"],
            true
        );
        let mut updated = packet.clone();
        updated["linkedKnowledge"][0]["id"] = json!("x");
        assert_eq!(
            finish(updated, &scope, "goal", Some(token), 1024).unwrap()["linkedKnowledge"][0]["id"],
            "x"
        );
        for (different_scope, query, budget) in [
            (json!({"architecture":true}), "goal", 1024),
            (scope.clone(), "different", 1024),
            (scope.clone(), "goal", 1040),
        ] {
            let reset =
                finish(packet.clone(), &different_scope, query, Some(token), budget).unwrap();
            assert!(reset["work"].is_object());
            assert_ne!(reset["packetRevision"], token);
        }
        let no_room = finish(packet.clone(), &scope, "goal", None, 930).unwrap();
        assert_eq!(no_room, packet);
    }
    #[test]
    fn delta_replaces_changed_groups_and_resets_after_a_scope_or_query_change() {
        let packet = json!({"projectId":"p","work":{"id":"w","revision":"1"},"changeCursor":"8",
            "linkedKnowledge":[{"id":"n","summary":"a".repeat(900)}],"searchHits":[],"rules":[]});
        let scope = json!({"architecture":true});
        let first = finish(packet.clone(), &scope, "goal", None, 6144).unwrap();
        let revision = first["packetRevision"].as_str();
        let mut updated = packet.clone();
        updated["changeCursor"] = json!("9");
        let same = finish(updated.clone(), &scope, "goal", revision, 6144).unwrap();
        assert_eq!(same["unchanged"], true);
        assert_eq!(same["changeCursor"], "9");
        updated["work"]["revision"] = json!("2");
        let delta = finish(updated.clone(), &scope, "goal", revision, 6144).unwrap();
        assert_eq!(delta["changed"], json!({"work":{"id":"w","revision":"2"}}));
        assert!(
            finish(updated.clone(), &scope, "different", revision, 6144).unwrap()["work"]
                .is_object()
        );
        assert!(
            finish(updated.clone(), &json!({}), "goal", revision, 6144).unwrap()["work"]
                .is_object()
        );
        updated["searchHits"] = json!([{"id":"unrelated","title":"b".repeat(900)}]);
        let prior = finish(updated.clone(), &scope, "goal", None, 6144).unwrap();
        updated.as_object_mut().unwrap().remove("linkedKnowledge");
        let revoked = finish(
            updated,
            &scope,
            "goal",
            prior["packetRevision"].as_str(),
            6144,
        )
        .unwrap();
        assert!(revoked["removed"]
            .as_array()
            .unwrap()
            .contains(&json!("linkedKnowledge")));
        assert!(!revoked.to_string().contains(&"a".repeat(100)));
    }
}
