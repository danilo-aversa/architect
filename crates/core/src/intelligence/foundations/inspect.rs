use super::*;
fn lum(s: &str) -> Option<f64> {
    let [r, g, b] = exchange::rgb(s)?.map(|x| {
        if x <= 0.04045 {
            x / 12.92
        } else {
            ((x + 0.055) / 1.055).powf(2.4)
        }
    });
    Some(0.2126 * r + 0.7152 * g + 0.0722 * b)
}
pub(super) fn audit(d: &Value, theme: &str, target: &str) -> Result<Vec<Value>> {
    let v = resolved(d, theme, target)?;
    let mut out = vec![];
    let mut found = BTreeMap::new();
    for (k, t) in entries(&d["tokens"]) {
        let mut report = |kind: &str, reason: String| {
            out.push(json!({"name":k,"type":kind,"theme":theme,"reason":reason}))
        };
        if t["alias"].is_null() {
            let value = &v[k];
            if let Some(first) = found.insert((text(t, "category"), value), k) {
                if matches!(
                    text(t, "category"),
                    "Color" | "Spacing" | "Surface" | "Shapes"
                ) {
                    report(
                        "duplicate",
                        format!("Same value as {first}. Consider an alias."),
                    );
                }
            }
        }
        if k.starts_with("type.") && k.ends_with(".size") {
            let n = v[k]
                .trim_end_matches("px")
                .parse::<f64>()
                .unwrap_or_default();
            let line = v
                .get(&k.replace(".size", ".line"))
                .and_then(|s| s.trim_end_matches("px").parse::<f64>().ok());
            if n > 0. && n < 12. && v[k].ends_with("px") {
                report("small-text", "Text below 12 px".into());
            }
            if n > 0. && line.is_some_and(|l| l < n * 1.1) {
                report("line-height", "Line height below 1.1 × font size".into());
            }
        }
        if k == "control.height"
            && v[k]
                .strip_suffix("px")
                .and_then(|n| n.parse::<f64>().ok())
                .is_some_and(|x| x < 24.)
        {
            report("target-size", "Control height below 24 px".into());
        }
    }
    for (fg, bg) in [
        ("color.text", "color.background"),
        ("color.text", "color.surface"),
        ("color.muted", "color.surface"),
        ("color.text", "surface.input"),
        ("button.primary.text", "button.primary.background"),
        ("button.primary.text", "color.hover"),
        ("color.text", "color.selected"),
    ] {
        let ratio = v
            .get(fg)
            .and_then(|s| lum(s))
            .zip(v.get(bg).and_then(|s| lum(s)))
            .map(|(x, y)| (x.max(y) + 0.05) / (x.min(y) + 0.05));
        out.push(json!({"type":"contrast","name":fg,"background":bg,"theme":theme,"ratio":ratio.map(|r|(100.*r).round()/100.),"passes":ratio.map(|r|r>=4.5),"reason":if ratio.is_some(){"Normal text · target 4.5:1"}else{"Unknown · use opaque colors for this comparison"}}));
    }
    Ok(out)
}
pub(super) fn usages(c: &Connection, p: &str, d: &Value, only: &str) -> Result<(Vec<Value>, bool)> {
    let mut out = vec![];
    let mut partial = false;
    let mut keys = BTreeMap::new();
    for (k, v) in entries(&d["tokens"]) {
        keys.insert(css_name(k), k.as_str());
        if let Some(a) = v["alias"].as_str() {
            out.push(json!({"name":a,"type":"alias","reference":k}));
        }
    }
    for (k, v) in entries(&d["redirects"]) {
        if let Some(a) = v.as_str() {
            keys.insert(css_name(k), a);
        }
    }
    let re = regex::Regex::new(
        r"var\(\s*(--[A-Za-z0-9_-]+)|(?i:(?:color|background(?:-color)?|border-radius|font-size|margin|padding|gap)\s*:\s*(?:#[\da-f]{3,8}\b|\d+(?:\.\d+)?(?:px|rem)\b|(?:rgb|hsl|oklch)a?\([^)]{1,60}\)))",
    )?;
    let mut stmt=c.prepare("SELECT id,name,json_extract(model_json,'$.ui.source.rootHash'),model_json FROM architecture_entities WHERE project_id=? AND kind='UI pattern' AND archived=0 AND json_extract(model_json,'$.ui.key')<>? AND (?='' OR id=?) ORDER BY id")?;
    let mut rows = stmt.query(params![p, KEY, only, only])?;
    let mut files=c.prepare("SELECT f.path,b.bytes FROM source_files f JOIN source_blobs b ON b.project_id=f.project_id AND b.hash=f.hash WHERE f.project_id=? AND f.root=? AND f.size<=1048576 AND (f.mime LIKE 'text/%' OR f.mime LIKE '%javascript%' OR f.mime LIKE '%json%') ORDER BY f.path LIMIT 2001")?;
    let mut budget = 8 * 1024 * 1024;
    while let Some(row) = rows.next()? {
        let id = row.get_ref(0)?.as_str()?;
        let title = row.get_ref(1)?.as_str()?;
        if out.len() >= 5000 || budget == 0 {
            partial = true;
            break;
        }
        for (key, _) in entries(&d["overrides"][id]) {
            out.push(json!({"name":key,"id":id,"reference":title,"type":"exception"}));
        }
        let mut scan = |path: &str, s: &str| -> bool {
            if s.len() > budget || out.len() >= 5000 {
                return false;
            }
            budget -= s.len();
            for (line, content) in s.lines().enumerate() {
                for hit in re.captures_iter(content) {
                    if out.len() >= 5000 {
                        return false;
                    }
                    let mut v = json!({"id":id,"reference":title,"path":path,"line":line+1});
                    if let Some(name) = hit.get(1) {
                        let token = keys.get(name.as_str());
                        v["name"] = json!(token.copied().unwrap_or(name.as_str()));
                        v["type"] = json!(if token.is_some() {
                            "variable"
                        } else {
                            "unknown-variable"
                        });
                    } else {
                        v["type"] = json!("hardcoded");
                        v["name"] = json!(&hit[0]);
                    }
                    out.push(v);
                }
            }
            true
        };
        if !scan("model", row.get_ref(3)?.as_str()?) {
            partial = true;
            break;
        }
        if let Some(root) = row.get::<_, Option<String>>(2)? {
            let mut iter = files.query(params![p, root])?;
            let mut n = 0;
            while let Some(file) = iter.next()? {
                n += 1;
                if n > 2000
                    || !scan(
                        file.get_ref(0)?.as_str()?,
                        &String::from_utf8_lossy(file.get_ref(1)?.as_blob()?),
                    )
                {
                    partial = true;
                    break;
                }
            }
        }
    }
    if only.is_empty() {
        let used = out
            .iter()
            .filter(|v| matches!(text(v, "type"), "variable" | "alias" | "exception"))
            .map(|v| text(v, "name").to_owned())
            .chain(entries(&d["redirects"]).filter_map(|(_, v)| v.as_str().map(str::to_owned)))
            .collect::<BTreeSet<_>>();
        for (k, _) in entries(&d["tokens"]) {
            if !used.contains(k) {
                out.push(json!({"name":k,"type":"unreferenced","reference":"No explicit reference in scanned records"}));
            }
        }
    }
    Ok((out, partial))
}
