//! Structured assertions stored in ordinary project UI Guidelines.
use super::*;

fn object<'a>(value: &'a Value, fields: &[&str]) -> Result<&'a serde_json::Map<String, Value>> {
    let object = value.as_object().context("Expected a quality rule object")?;
    ensure!(
        object.keys().all(|key| fields.contains(&key.as_str())),
        "Unsupported quality rule field"
    );
    Ok(object)
}

fn choice<'a>(map: &'a Value, key: &str, values: &[&str]) -> Result<&'a str> {
    let value = field(map, key, 64, true)?;
    ensure!(values.contains(&value), "Unsupported quality rule {key}");
    Ok(value)
}

fn range(value: &Value, limit: u64) -> Result<()> {
    object(value, &["min", "max"])?;
    let min = value["min"].as_u64().context("Missing integer minimum")?;
    let max = value["max"].as_u64().context("Missing integer maximum")?;
    ensure!(min <= max && max <= limit, "Invalid quality rule range");
    Ok(())
}

fn target(value: &Value) -> Result<()> {
    let keys = object(value, &["key", "role", "name", "componentKey"])?;
    ensure!(!keys.is_empty(), "Quality rule needs a semantic target");
    for key in ["key", "role", "name", "componentKey"] {
        if keys.contains_key(key) {
            field(value, key, 160, true)?;
        }
    }
    Ok(())
}

fn scope(value: &Value) -> Result<()> {
    let keys = object(value, &["scenario", "screen", "designKey", "theme", "state", "width", "height"])?;
    for key in ["scenario", "screen", "designKey", "state"] {
        if keys.contains_key(key) {
            field(value, key, 256, true)?;
        }
    }
    if keys.contains_key("theme") {
        choice(value, "theme", &["dark", "light"])?;
    }
    for key in ["width", "height"] {
        if let Some(size) = keys.get(key) {
            range(size, 16384)?;
        }
    }
    Ok(())
}

const PROPERTIES: &[&str] = &[
    "width", "height", "gap", "color", "backgroundColor", "fontSize", "borderRadius",
    "display", "hasIcon", "hasAccessibleName", "selectionAccent",
];

pub(super) fn validate(value: &Value) -> Result<Value> {
    let keys = object(value, &["version", "severity", "scope", "exception", "assertion"])?;
    ensure!(value["version"] == 1, "Unsupported quality rule version");
    choice(value, "severity", &["error", "warning", "review"])?;
    if let Some(context) = keys.get("scope") {
        scope(context)?;
    }
    if let Some(exception) = keys.get("exception") {
        object(exception, &["scope", "reason"])?;
        scope(&exception["scope"])?;
        ensure!(
            exception["scope"].as_object().is_some_and(|v| !v.is_empty()),
            "Quality rule exception needs a specific scope"
        );
        field(exception, "reason", 512, true)?;
    }

    let assertion = &value["assertion"];
    let kind = field(assertion, "kind", 32, true)?;
    let fields: &[&str] = match kind {
        "exists" | "absent" => &["kind", "target"],
        "count" => &["kind", "target", "range"],
        "property" => &["kind", "target", "property", "allowed", "range", "tokenKey"],
        "matchProperty" => &["kind", "target", "reference", "property", "relation"],
        "geometry" => &["kind", "target", "reference", "relation", "tolerance"],
        "diagnostics" => &["kind", "diagnostic"],
        "interaction" => &["kind", "journey", "step"],
        _ => bail!("Unsupported quality rule assertion"),
    };
    object(assertion, fields)?;
    if fields.contains(&"target") {
        target(&assertion["target"])?;
    }
    if fields.contains(&"reference") {
        target(&assertion["reference"])?;
    }
    match kind {
        "count" => range(&assertion["range"], 10000)?,
        "property" => {
            let property = choice(assertion, "property", PROPERTIES)?;
            let numeric = matches!(property, "width" | "height" | "gap" | "fontSize" | "borderRadius");
            if assertion.get("tokenKey").is_some() {
                ensure!(assertion.get("allowed").is_none() && assertion.get("range").is_none(), "Choose one property expectation");
                ensure!(numeric || matches!(property, "color" | "backgroundColor"), "Property cannot be compared to a Foundation token");
                let key = field(assertion, "tokenKey", 128, true)?;
                ensure!(key.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b".-_".contains(&b)), "Invalid Foundation token key");
            } else if let Some(allowed) = assertion.get("allowed") {
                ensure!(assertion.get("range").is_none(), "Choose one property expectation");
                let values = allowed.as_array().context("Invalid allowed values")?;
                ensure!((1..=16).contains(&values.len()), "Invalid allowed value count");
                for v in values {
                    let valid = if numeric {
                        v.as_f64().is_some_and(|n| (0.0..=16384.0).contains(&n))
                    } else if matches!(property, "hasIcon" | "hasAccessibleName" | "selectionAccent") {
                        v.is_boolean()
                    } else {
                        v.as_str().is_some_and(|s| !s.trim().is_empty() && s.len() <= 128)
                    };
                    ensure!(valid, "Invalid expected property value");
                }
            } else {
                ensure!(numeric, "Range requires a numeric property");
                range(&assertion["range"], 16384)?;
            }
        }
        "matchProperty" => {
            choice(assertion, "property", PROPERTIES)?;
            choice(assertion, "relation", &["same", "different"])?;
        }
        "geometry" => {
            choice(assertion, "relation", &["contained", "alignLeft", "alignTop", "alignRight", "alignBottom", "above", "leftOf", "topRight", "seamBelow"])?;
            ensure!(assertion["tolerance"].as_f64().is_some_and(|v| (0.0..=100.0).contains(&v)), "Invalid geometry tolerance");
        }
        "diagnostics" => { field(assertion, "diagnostic", 64, true)?; }
        "interaction" => {
            field(assertion, "journey", 64, true)?;
            field(assertion, "step", 64, true)?;
        }
        _ => {}
    }
    Ok(value.clone())
}

pub(super) fn active(c: &Connection, project: &str) -> Result<Value> {
    // Read one SQLite snapshot, scoped to the connected project. Planned, retired
    // and archived records remain available through ordinary catalogue reads.
    let mut statement = c.prepare(
        "SELECT r.id, r.revision, r.name, json_extract(r.model_json, '$.ui.key'),
                json_extract(r.model_json, '$.ui.sourceReference'),
                json_extract(r.model_json, '$.ui.qualityRule'), t.id, t.revision,
                json_extract(t.model_json, '$.ui.token')
         FROM architecture_entities r
         LEFT JOIN architecture_entities t ON t.project_id=r.project_id AND t.archived=0
           AND t.kind='UI pattern' AND t.status='Implemented'
           AND json_extract(t.model_json, '$.ui.subtype')='Foundation token'
           AND json_extract(t.model_json, '$.ui.key')=json_extract(r.model_json, '$.ui.qualityRule.assertion.tokenKey')
         WHERE r.project_id=? AND r.archived=0 AND r.kind='UI pattern' AND r.status='Implemented'
           AND json_extract(r.model_json, '$.ui.subtype')='Guideline'
           AND json_type(r.model_json, '$.ui.qualityRule')='object'
         ORDER BY r.id LIMIT 257",
    )?;
    let mut rules = Vec::new();
    for row in statement.query_map([project], |row| {
        Ok((
            row.get::<_, String>(0)?, row.get::<_, i64>(1)?, row.get::<_, String>(2)?,
            row.get::<_, String>(3)?, row.get::<_, String>(4)?, row.get::<_, String>(5)?,
            row.get::<_, Option<String>>(6)?, row.get::<_, Option<i64>>(7)?,
            row.get::<_, Option<String>>(8)?,
        ))
    })? {
        let (id, revision, name, key, source, rule, token_id, token_revision, token) = row?;
        ensure!(rules.len() < 256, "The active quality rule set exceeds the supported run size");
        let mut record = json!({
            "id": id, "revision": revision.to_string(), "name": name, "key": key,
            "source": source, "rule": serde_json::from_str::<Value>(&rule)?,
        });
        if let (Some(id), Some(revision), Some(token)) = (token_id, token_revision, token) {
            record["token"] = json!({"id": id, "revision": revision.to_string(), "values": serde_json::from_str::<Value>(&token)?});
        }
        rules.push(record);
    }
    Ok(json!({"rules": rules}))
}

pub(super) fn capture_conditions(value: &Value) -> Result<Value> {
    let keys = object(value, &["scenario", "theme", "viewport", "source", "version", "screen", "runtime", "deviceScaleFactor", "prototypeId", "sourceRevision", "comparisonKey", "rootHash", "readiness"])?;
    if ["comparisonKey","rootHash","readiness"].iter().any(|key|keys.contains_key(*key)){
        ensure!(keys.contains_key("prototypeId"),"Missing executable source identity");
        for key in ["comparisonKey","rootHash"]{
            let hash=s(value,key)?;
            ensure!(hash.len()==64&&hash.bytes().all(|b|b.is_ascii_hexdigit()),"Invalid captured source fingerprint");
        }
        choice(value,"readiness",&["settled","unstable","animated"])?;
    }
    choice(value, "theme", &["dark", "light"])?;
    choice(value, "source", &["electron-renderer-fixture", "electron-declarative-prototype", "electron-executable-prototype"])?;
    if keys.contains_key("prototypeId") || keys.contains_key("sourceRevision") {
        ensure!(value["source"]=="electron-executable-prototype","Source revision requires executable evidence");
        id(value,"prototypeId")?;
        ensure!(s(value,"sourceRevision")?.parse::<u64>().is_ok_and(|r|r>0),"Invalid captured source revision");
    }
    field(value, "scenario", 512, true)?;
    field(value, "version", 64, true)?;
    field(value, "runtime", 128, true)?;
    if keys.contains_key("screen") {
        field(value, "screen", 256, true)?;
    }
    let viewport = &value["viewport"];
    object(viewport, &["width", "height"])?;
    for dimension in ["width", "height"] {
        ensure!(viewport[dimension].as_u64().is_some_and(|v| (1..=4096).contains(&v)), "Invalid capture viewport");
    }
    ensure!(value["deviceScaleFactor"].as_f64().is_some_and(|v| (0.25..=8.0).contains(&v)), "Invalid device scale factor");
    Ok(value.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quality_guidelines_stay_revisioned_and_portable() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let create = |c: &mut Connection, name| {
            crate::dispatch(c, "project.create", &json!({"name": name})).unwrap()["id"]
                .as_str().unwrap().to_string()
        };
        let project = create(&mut c, "Authored quality rules");
        let other = create(&mut c, "Independent quality rules");
        let id = Uuid::new_v4().to_string();
        let rule = json!({
            "version": 1, "severity": "error",
            "scope": {"designKey": "prototype.test", "screen": "Compact"},
            "assertion": {"kind": "absent", "target": {"role": "button", "name": "Save entity"}}
        });
        let mut payload = json!({
            "id": id, "projectId": project, "name": "Gallery assertion", "kind": "UI pattern",
            "status": "Planned", "description": "",
            "model": {"ui": {"subtype": "Guideline", "key": "guideline.test", "provenance": "Declared", "qualityRule": rule}}
        });
        save_entity(&mut c, &project, &payload).unwrap();
        assert_eq!(active(&c, &project).unwrap()["rules"], json!([]));
        payload["revision"] = json!("1");
        payload["status"] = json!("Implemented");
        save_entity(&mut c, &project, &payload).unwrap();
        assert_eq!(active(&c, &project).unwrap()["rules"][0]["revision"], "2");
        assert_eq!(active(&c, &other).unwrap()["rules"], json!([]));
        assert_eq!(historical_entity(&c, &project, &id, "1").unwrap()["model"]["ui"]["qualityRule"], rule);
        let path = std::env::temp_dir().join(format!("architect-quality-{}.json", Uuid::new_v4()));
        let request = json!({"path": path, "includeAssets": true});
        ui_transfer::export_bundle(&c, &project, &request).unwrap();
        ui_transfer::import_bundle(&mut c, &other, &request).unwrap();
        fs::remove_file(path).unwrap();
        assert_eq!(active(&c, &other).unwrap()["rules"], json!([]));
        let list = list(&c, &other, &json!({"query":"guideline.test","domain":"ui"})).unwrap();
        let other_id = list["items"][0]["id"].as_str().unwrap();
        assert_ne!(other_id, id);
        let mut imported = entity(&c, &other, other_id).unwrap();
        assert_eq!(imported["status"], "Planned");
        assert_eq!(imported["model"]["ui"]["qualityRule"], rule);
        imported["status"] = json!("Implemented");
        save_entity(&mut c, &other, &imported).unwrap();
        assert_eq!(active(&c, &other).unwrap()["rules"][0]["rule"], rule);
    }
}
