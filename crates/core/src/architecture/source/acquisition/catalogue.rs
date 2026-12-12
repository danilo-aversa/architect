//! Reconcile generated profiles by stable ID. A renderer-discovered route
//! and a new static link can point at the same screen in the next scan.
use super::*;
use jsonc_parser::common::Ranged;

fn scenarios(value: &Value) -> Option<&[Value]> {
    let list = value.get("scenarios")?.as_array()?;
    let mut ids = BTreeSet::new();
    if list.len() > 64 {
        return None;
    }
    for item in list {
        let id = item.get("id")?.as_str()?;
        if id.is_empty() || !ids.insert(id) || !item.get("parameters")?.is_object() {
            return None;
        }
    }
    Some(list)
}

fn find<'a>(list: &'a [Value], item: &Value) -> Option<&'a Value> {
    list.iter().find(|other| other["id"] == item["id"])
}

fn same_route(local: &Value, incoming: &Value) -> bool {
    if !local["id"]
        .as_str()
        .is_some_and(|id| id.starts_with("route-"))
        || (!incoming["parameters"]["acquiredHash"].is_string()
            && !incoming["parameters"]["acquiredQuery"].is_string())
    {
        return false;
    }
    // Browser link discovery emits the default data profile explicitly.
    // The rendered menu leaves that default implicit. Keep the saved label,
    // description and parameters if both destinations are otherwise identical.
    let mut params = local["parameters"].clone();
    if params.get("scenario").is_none() {
        params["scenario"] = json!("populated");
    }
    params == incoming["parameters"]
}

pub(super) fn merge(base: &str, design: &str, incoming: &str) -> Option<String> {
    if [base, design, incoming]
        .iter()
        .any(|text| text.len() > 65536)
    {
        return None;
    }
    let parse = |text: &str| serde_json::from_str::<Value>(text).ok();
    let (a, b, c) = (parse(base)?, parse(design)?, parse(incoming)?);
    if a.as_object()?.len() != 1
        || c.as_object()?.len() != 1
        || b.get("dimensions").is_some()
        || b.get("combinations").is_some()
    {
        return None;
    }
    let (prior, local, fresh) = (scenarios(&a)?, scenarios(&b)?, scenarios(&c)?);
    // Keep user order and all unmodified bytes in the saved objects. Only
    // replace profiles whose upstream definition actually changed.
    for item in prior {
        let (current, next) = (find(local, item), find(fresh, item));
        if current != Some(item) && next != Some(item) && current != next {
            return None;
        }
    }
    let parsed = jsonc_parser::parse_to_ast(design, &Default::default(), &Default::default())
        .ok()?
        .value?;
    let object = parsed.as_object()?;
    if object
        .properties
        .iter()
        .filter(|p| p.name.as_str() == "scenarios")
        .count()
        != 1
    {
        return None;
    }
    let array = object.get_array("scenarios")?;
    if array.elements.len() != local.len() {
        return None;
    }
    let newline = if design.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let separator = format!(",{newline}    ");
    let render = |item: &Value| {
        Some(
            serde_json::to_string_pretty(item)
                .ok()?
                .replace('\n', &format!("{newline}    ")),
        )
    };
    let mut profiles = vec![];
    for (item, node) in local.iter().zip(&array.elements) {
        let (old, next) = (find(prior, item), find(fresh, item));
        if old == Some(item) && next != old {
            if let Some(new) = next {
                profiles.push(render(new)?);
            }
        } else {
            if old.is_none() && next.is_some_and(|new| new != item && !same_route(item, new)) {
                return None;
            }
            profiles.push(design.get(node.start()..node.end())?.to_owned());
        }
    }
    for item in fresh {
        if find(prior, item).is_none() && find(local, item).is_none() {
            profiles.push(render(item)?);
        }
    }
    if profiles.len() > 64 {
        return None;
    }
    let start = array
        .elements
        .first()
        .map_or(array.start() + 1, |v| v.start());
    let end = array.elements.last().map_or(start, |v| v.end());
    let mut out = design.to_owned();
    out.replace_range(start..end, &profiles.join(&separator));
    if out.len() > 65536 {
        return None;
    }
    let result = parse(&out)?;
    if scenarios(&result)? == local {
        return Some(design.to_owned());
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn profile(id: &str) -> Value {
        json!({"id":id,"label":id,"parameters":{"scenario":id}})
    }
    fn catalogue(list: &[Value]) -> String {
        serde_json::to_string_pretty(&json!({"scenarios":list})).unwrap()
    }
    #[test]
    fn new_destinations_preserve_authored_fields_order_and_non_ascii_bytes() {
        let a = profile("first");
        let b = profile("second");
        let c = profile("third");
        let base = catalogue(&[a.clone(), b.clone()]);
        let local="{\"other\":{\"scenarios\":[]},\"scenarios\":[{\"id\":\"second\",\"label\":\"Été ]\",\"parameters\":{\"state\":\"fix\"}},{\"id\":\"mine\",\"label\":\"🚲\",\"parameters\":{}}],\"tail\":5}";
        let merged = merge(&base, local, &catalogue(&[a, b, c.clone()])).unwrap();
        assert!(merged.starts_with("{\"other\":{\"scenarios\":[]},\"scenarios\":[{\"id\":\"second\",\"label\":\"Été ]\",\"parameters\":{\"state\":\"fix\"}"));
        assert!(merged.ends_with("],\"tail\":5}"));
        let doc: Value = serde_json::from_str(&merged).unwrap();
        let list = scenarios(&doc).unwrap();
        assert_eq!(list.len(), 3);
        assert_eq!(list[1]["label"], "🚲");
        assert_eq!(list[2], c);
    }
    #[test]
    fn adopting_an_observed_link_keeps_its_label_but_rejects_a_different_destination() {
        let a = profile("first");
        let base = catalogue(std::slice::from_ref(&a));
        let local = catalogue(&[
            a.clone(),
            json!({"id":"route-abc","parameters":{"acquiredHash":"#/archive"},"label":"Archivio"}),
        ]);
        let mut link = json!({"id":"route-abc","parameters":{"scenario":"populated","acquiredHash":"#/archive"},"label":"#/archive"});
        let incoming = catalogue(&[a.clone(), link.clone()]);
        assert_eq!(merge(&base, &local, &incoming), Some(local.clone()));
        link["parameters"]["acquiredHash"] = json!("#/elsewhere");
        assert!(merge(&base, &local, &catalogue(&[a, link])).is_none());
    }
    #[test]
    fn query_only_profiles_keep_their_label_and_require_the_same_query() {
        let local = catalogue(&[
            json!({"id":"route-abc","parameters":{"acquiredQuery":"view=home"},"label":"Start"}),
        ]);
        let build = |query: &str| {
            catalogue(&[
                json!({"id":"route-abc","parameters":{"scenario":"populated","acquiredQuery":query},"label":"Home"}),
            ])
        };
        let empty = catalogue(&[]);
        assert_eq!(
            merge(&empty, &local, &build("view=home")),
            Some(local.clone())
        );
        assert!(merge(&empty, &local, &build("view=settings")).is_none());
    }
    #[test]
    fn upstream_removals_and_renames_respect_user_changes() {
        let a = profile("first");
        let b = profile("second");
        let base = catalogue(&[a.clone(), b.clone()]);
        let mut edited = b.clone();
        edited["label"] = json!("Reviewed");
        let local = catalogue(&[a.clone(), edited.clone()]);
        assert!(merge(&base, &local, &catalogue(std::slice::from_ref(&a))).is_none());
        let mut changed = b.clone();
        changed["label"] = json!("Open");
        assert!(merge(&base, &local, &catalogue(&[a.clone(), changed])).is_none());
        let merged = merge(&base, &local, &catalogue(&[b])).unwrap();
        let doc: Value = serde_json::from_str(&merged).unwrap();
        assert_eq!(doc["scenarios"], json!([edited]));
    }
    #[test]
    fn ambiguous_or_oversized_catalogues_do_not_auto_merge() {
        let empty = catalogue(&[]);
        let a = profile("one");
        let next = catalogue(std::slice::from_ref(&a));
        let full = catalogue(
            &(0..64)
                .map(|i| profile(&format!("id{i}")))
                .collect::<Vec<_>>(),
        );
        for local in [
            full,
            catalogue(&[a.clone(), a]),
            r#"{"scenarios":[],"scenarios":[]}"#.into(),
            r#"{"scenarios":[],"dimensions":{}}"#.into(),
            format!("{}{}", " ".repeat(65520), r#"{"scenarios":[]}"#),
        ] {
            assert!(merge(&empty, &local, &next).is_none());
        }
    }
}
