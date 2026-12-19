//! Project design foundations live in a native revisioned Design system entity.
use super::*;
use std::collections::BTreeSet;
mod exchange;
mod inspect;
const KEY: &str = "system.foundations";
const CATEGORIES: &[&str] = &[
    "Color",
    "Typography",
    "Spacing",
    "Shapes",
    "Surface",
    "Elevation",
    "Iconography",
    "Motion",
    "Layout",
    "Other",
];
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or("")
}
fn entries(v: &Value) -> impl Iterator<Item = (&String, &Value)> {
    v.as_object().into_iter().flatten()
}
fn names(v: &Value) -> impl Iterator<Item = &str> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str)
}
fn valid_key(k: &str) -> bool {
    !k.is_empty()
        && k.len() <= 96
        && k.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && !matches!(k, "__proto__" | "constructor" | "prototype")
}
fn css_name(k: &str) -> String {
    format!("--{}", k.replace('.', "-"))
}
fn safe(v: &str) -> bool {
    let lower = v.to_ascii_lowercase();
    !v.trim().is_empty()
        && v.len() <= 256
        && v.chars()
            .all(|c| c.is_alphanumeric() || " #,.%()_-+/'\"".contains(c))
        && ![
            "url",
            "var(",
            "image(",
            "image-set",
            "attr(",
            "element(",
            "expression",
            "/*",
        ]
        .iter()
        .any(|k| lower.contains(k))
}
fn preset(name: &str) -> Result<Value> {
    let mut d: Value = serde_json::from_str(include_str!("foundations/default.json"))?;
    let (brand, radius, font, density) = match name {
        "" | "Studio" => return Ok(d),
        "Editorial" => ("#964421", "4", "Georgia, serif", "Comfortable"),
        "Compact" => ("#006653", "3", "Segoe UI, sans-serif", "Compact"),
        _ => bail!("Choose Studio, Compact or Editorial"),
    };
    d["tokens"]["brand"]["values"]["Light"] = json!(brand);
    for theme in ["Light", "Dark", "Contrast"] {
        for (k, v) in [
            ("radius.medium", radius),
            ("font.body", font),
            ("density", density),
            ("spacing.gap", if name == "Compact" { "6" } else { "16" }),
            (
                "control.height",
                if name == "Compact" { "30" } else { "44" },
            ),
        ] {
            d["tokens"][k]["values"][theme] = json!(v);
        }
    }
    Ok(d)
}
fn raw<'a>(token: &'a Value, theme: &str) -> &'a str {
    token["values"][theme]
        .as_str()
        .or_else(|| token["values"]["Light"].as_str())
        .unwrap_or("")
}
fn resolve(d: &Value, key: &str, theme: &str, target: &str) -> Result<String> {
    let mut k = key;
    for _ in 0..=32 {
        if let Some(v) = d["overrides"][target][k].as_str() {
            return Ok(v.to_owned());
        }
        let t = &d["tokens"][k];
        ensure!(t.is_object(), "Missing variable {k}");
        if let Some(a) = t["alias"].as_str() {
            k = a;
            continue;
        }
        let v = raw(t, theme);
        return Ok(format!("{v}{}", text(t, "unit")));
    }
    bail!("Cycle or excessive alias depth at {key}")
}
fn resolved(d: &Value, theme: &str, target: &str) -> Result<BTreeMap<String, String>> {
    ensure!(names(&d["themes"]).any(|n| n == theme), "Unknown theme");
    let mut out = BTreeMap::new();
    for (k, _) in entries(&d["tokens"]) {
        out.insert(k.clone(), resolve(d, k, theme, target)?);
    }
    for (k, v) in entries(&d["redirects"]) {
        out.insert(
            k.clone(),
            resolve(d, v.as_str().context("Invalid redirect")?, theme, target)?,
        );
    }
    Ok(out)
}
pub(crate) fn validate(d: &Value) -> Result<()> {
    ensure!(
        d.is_object()
            && d.to_string().len() <= 196608
            && entries(d).all(|(k, _)| matches!(
                k.as_str(),
                "themes" | "tokens" | "direction" | "overrides" | "redirects"
            )),
        "Expected a Foundations document up to 192 KiB"
    );
    let themes = d["themes"].as_array().context("Expected themes")?;
    let set = names(&d["themes"]).collect::<BTreeSet<_>>();
    ensure!(
        set.len() == themes.len()
            && set.len() <= 16
            && set.contains("Light")
            && set.contains("Dark")
            && set.iter().all(|k| valid_key(k)
                && !matches!(k.to_ascii_lowercase().as_str(), "current")
                && (!matches!(k.to_ascii_lowercase().as_str(), "light" | "dark")
                    || matches!(*k, "Light" | "Dark"))),
        "Use Light, Dark and up to 14 uniquely named themes"
    );
    ensure!(
        d["direction"].is_object()
            && entries(&d["direction"]).all(|(k, v)| valid_key(k)
                && v.as_str()
                    .is_some_and(|s| s.len() <= 4096 && !s.contains('\0'))),
        "Invalid style direction"
    );
    ensure!(
        d["tokens"].is_object()
            && entries(&d["tokens"]).count() <= 700
            && d["redirects"].is_object()
            && d["overrides"].is_object(),
        "Invalid token map or over 700 variables"
    );
    let mut css = BTreeSet::new();
    for (k, v) in entries(&d["tokens"]) {
        ensure!(
            valid_key(k) && css.insert(css_name(k)),
            "Invalid or colliding CSS name {k}"
        );
        ensure!(
            v.is_object()
                && CATEGORIES.contains(&text(v, "category"))
                && matches!(text(v, "layer"), "Primitive" | "Semantic" | "Component"),
            "Check category and layer for {k}"
        );
        ensure!(
            entries(v).all(|(f, _)| matches!(
                f.as_str(),
                "category" | "layer" | "unit" | "alias" | "values" | "description"
            )) && v
                .get("description")
                .is_none_or(|x| x.as_str().is_some_and(|s| s.len() <= 512))
                && v.get("unit").is_none_or(Value::is_string),
            "Invalid fields for {k}"
        );
        ensure!(
            matches!(
                text(v, "unit"),
                "" | "px" | "rem" | "em" | "%" | "ms" | "s" | "vh" | "vw" | "deg" | "pt"
            ),
            "Check unit for {k}"
        );
        if let Some(a) = v.get("alias") {
            ensure!(
                a.as_str().is_some_and(valid_key) && v.get("values").is_none(),
                "Use an alias or literal values for {k}"
            );
        } else {
            ensure!(
                v["values"]["Light"].is_string()
                    && entries(&v["values"])
                        .all(|(theme, x)| set.contains(theme.as_str())
                            && x.as_str().is_some_and(safe)),
                "Check {k} values. Use plain CSS values, including Light"
            );
        }
        resolve(d, k, "Light", "")?;
    }
    for (k, v) in entries(&d["redirects"]) {
        ensure!(
            valid_key(k)
                && css.insert(css_name(k))
                && v.as_str().is_some_and(|n| d["tokens"][n].is_object()),
            "Invalid redirect {k}"
        );
    }
    for (id, map) in entries(&d["overrides"]) {
        ensure!(
            Uuid::parse_str(id).is_ok()
                && map.is_object()
                && entries(map)
                    .all(|(k, v)| d["tokens"][k].is_object() && v.as_str().is_some_and(safe)),
            "Invalid exception for design {id}"
        );
    }
    Ok(())
}
fn current(c: &Connection, p: &str) -> Result<Value> {
    let row:Option<(String,bool)>=c.query_row("SELECT id,archived FROM architecture_entities WHERE project_id=? AND kind='UI pattern' AND json_extract(model_json,'$.ui.key')=?",params![p,KEY],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
    if let Some((id, archived)) = row {
        ensure!(
            !archived,
            "Restore the archived Foundations design system first"
        );
        let v = architecture::entity(c, p, &id)?;
        ensure!(
            v["model"]["ui"]["foundations"].is_object(),
            "The reserved system.foundations key is already in use"
        );
        return Ok(v);
    }
    Ok(
        json!({"name":"Project foundations","kind":"UI pattern","description":"Project style direction and shared design variables","status":"Planned","revision":"0","model":{"ui":{"key":KEY,"subtype":"Design system","provenance":"Declared","assets":[],"foundations":preset("")?}}}),
    )
}
fn historical(c: &Connection, p: &str, entity: &Value, rev: &str) -> Result<Value> {
    let raw:String=c.query_row("SELECT snapshot FROM architecture_history WHERE project_id=? AND id=? AND entity_type='entity' AND revision=?",params![p,s(entity,"id")?,rev.parse::<i64>()?],|r|r.get(0)).context("Unknown design system revision")?;
    let v: Value = serde_json::from_str(&raw)?;
    validate(&v["model"]["ui"]["foundations"])?;
    Ok(v)
}
fn rename(d: &mut Value, old: &str, new: &str) -> Result<()> {
    ensure!(
        valid_key(new) && d["tokens"][new].is_null(),
        "Choose an unused variable name"
    );
    let map = d["tokens"].as_object_mut().context("Expected tokens")?;
    let v = map.remove(old).context("Variable not found")?;
    map.insert(new.into(), v);
    for item in map.values_mut() {
        if item["alias"] == old {
            item["alias"] = json!(new);
        }
    }
    for v in d["redirects"]
        .as_object_mut()
        .context("Expected redirects")?
        .values_mut()
    {
        if *v == old {
            *v = json!(new);
        }
    }
    d["redirects"][old] = json!(new);
    for scope in d["overrides"]
        .as_object_mut()
        .context("Expected exceptions")?
        .values_mut()
    {
        if let Some(x) = scope.as_object_mut().and_then(|o| o.remove(old)) {
            scope[new] = x;
        }
    }
    Ok(())
}
fn change(mut d: Value, a: &Value) -> Result<Value> {
    if let Some(v) = a.get("data").filter(|v| !v.is_null()) {
        d = v.clone();
        validate(&d)?;
    }
    if let Some(v) = a.get("preset").and_then(Value::as_str) {
        d = preset(v)?;
    }
    if let Some(t) = a.get("themes") {
        d["themes"] = t.clone();
    }
    if let Some(r) = a.get("rename") {
        rename(&mut d, s(r, "from")?, s(r, "to")?)?;
    }
    for f in ["direction", "tokens", "overrides", "redirects"] {
        if let Some(patch) = a.get(f) {
            for (k, v) in patch.as_object().context("Expected a patch map")? {
                if v.is_null() {
                    d[f].as_object_mut().context("Invalid map")?.remove(k);
                } else {
                    d[f][k] = v.clone();
                }
            }
        }
    }
    if let Some(input) = a.get("import") {
        exchange::import(&mut d, input)?;
    }
    if let Some(scale) = a.get("scale") {
        exchange::scale(&mut d, scale)?;
    }
    validate(&d)?;
    Ok(d)
}
pub(super) fn write(tx: &Transaction, p: &str, a: &Value) -> Result<Value> {
    let mut e = current(tx, p)?;
    let i = id(a, "id")?;
    ensure!(
        s(a, "revision")? == e["revision"] && (e["id"].is_null() || e["id"] == i),
        "Foundations changed. Reload before saving"
    );
    if e["id"].is_null() {
        ensure!(
            !tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=? AND id=?)",
                params![p, i],
                |r| r.get::<_, bool>(0)
            )?,
            "Choose a fresh design system ID"
        );
        e.as_object_mut().unwrap().remove("revision");
        e["id"] = json!(i);
    }
    if let Some(r) = a["restore"].as_str() {
        e["model"] = historical(tx, p, &e, r)?["model"].clone();
    }
    let ui = &mut e["model"]["ui"];
    let next = change(ui["foundations"].clone(), a)?;
    if let Some(assets) = a.get("assets") {
        ui["assets"] = assets.clone();
    }
    ui["foundations"] = next;
    e["projectId"] = json!(p);
    let v = architecture::save_entity_at_in(tx, p, &e, false)?;
    Ok(json!({"id":i,"revision":v["revision"]}))
}
pub(super) fn query(c: &Connection, p: &str, a: &Value) -> Result<Value> {
    let g = &a["_grant"];
    ensure!(
        g["architecture"] == true,
        "Share Architecture to access project Foundations"
    );
    let desktop = g["transport"] == "desktop";
    let profile = a["profile"].as_str().unwrap_or("tokens");
    let e = current(c, p)?;
    let options = &a["foundation"];
    let source = if let Some(r) = options["restore"].as_str() {
        historical(c, p, &e, r)?
    } else {
        e.clone()
    };
    let ui = &source["model"]["ui"];
    let d = change(ui["foundations"].clone(), options)?;
    let theme = options["theme"].as_str().unwrap_or("Light");
    let target = text(options, "target");
    let mut meta = json!({"id":e["id"],"revision":e["revision"],"active":e["revision"]!="0","themes":d["themes"],"theme":theme});
    let mut rows = vec![];
    match profile {
        "guide" => {
            return context::bounded(
                json!({
                "read":"project_query view=foundations. profile summary, tokens, history, usage, audit, impact (compare draft), extract, export, legacy. Filter by query. Use foundation:{theme:Light,target:entity UUID} for resolved values. Follow nextOffset.",
                "draft":"Preview with foundation:{tokens:{name:{category:Color,layer:Semantic,values:{Light:#ffffff,Dark:#101010}}},direction:{ai:...}}. Token maps replace named entries, null removes. Alias uses alias instead of values. Units are separate. Overrides map entity IDs to variable names and full CSS values.",
                "edit":"project_edit op=foundation.update, id (system id or fresh UUID), revision (0 initially), plus the draft fields directly. Supports proposal.save and preview. Use restore with a history revision, rename:{from,to}, preset:Studio|Compact|Editorial, scale:{name,color} or scale:{name:type,kind:type,base:15,ratio:1.25}, import:{format:json|css|dtcg,text}. export uses foundation.format json, dtcg, css or markdown. Join text in order.",
                "categories":CATEGORIES,"layers":["Primitive","Semantic","Component"]
                }),
                context::budget(a),
            )
        }
        "summary" => {
            rows = entries(&d["direction"])
                .map(|(k, v)| json!({"name":k,"value":v}))
                .collect();
            meta["variables"] = json!(entries(&d["tokens"]).count());
            meta["moodboard"] = json!(ui["assets"].as_array().map(Vec::len));
        }
        "workspace" | "preview" if desktop => {
            meta["data"] = d.clone();
            meta["assets"] = ui["assets"].clone();
            return Ok(meta);
        }
        "history" => {
            let mut st=c.prepare("SELECT revision,json_extract(snapshot,'$.updatedAt'),json_extract(snapshot,'$.model.ui.foundations.direction.principles') FROM architecture_history WHERE project_id=? AND entity_type='entity' AND id=? ORDER BY revision DESC")?;
            rows=st.query_map(params![p,text(&e,"id")],|r|Ok(json!({"revision":r.get::<_,i64>(0)?.to_string(),"updatedAt":r.get::<_,Option<String>>(1)?,"principles":r.get::<_,Option<String>>(2)?.map(|s|context::clip(&s,150).to_string())})))?.collect::<rusqlite::Result<_>>()?;
        }
        "legacy" => {
            let mut st=c.prepare("SELECT id,name,json_extract(model_json,'$.ui.token') FROM architecture_entities WHERE project_id=? AND kind='UI pattern' AND archived=0 AND json_extract(model_json,'$.ui.token') IS NOT NULL ORDER BY name")?;
            let mut list = st.query([p])?;
            while let Some(r) = list.next()? {
                let t: Value = serde_json::from_str(r.get_ref(2)?.as_str()?)?;
                let name = text(&t, "name");
                let category = match text(&t, "category") {
                    "Radius" => "Shapes",
                    "Density" | "Breakpoint" => "Layout",
                    c => c,
                };
                let mut token = json!({"category":category,"layer":"Primitive","unit":t["unit"],"values":{"Light":t["light"],"Dark":if text(&t,"dark").is_empty(){&t["light"]}else{&t["dark"]}}});
                if !text(&t, "alias").is_empty() {
                    token = json!({"category":category,"layer":"Semantic","alias":t["alias"]});
                }
                rows.push(json!({"id":r.get::<_,String>(0)?,"name":name,"token":token,"title":r.get::<_,String>(1)?}));
            }
        }
        "usage" | "audit" | "impact" => {
            let (items, partial) = inspect::usages(c, p, &d, target)?;
            meta["partial"] = json!(partial);
            if profile == "usage" {
                rows = items;
            } else if profile == "impact" {
                let base = &e["model"]["ui"]["foundations"];
                let before = resolved(
                    base,
                    if names(&base["themes"]).any(|n| n == theme) {
                        theme
                    } else {
                        "Light"
                    },
                    target,
                )?;
                let after = resolved(&d, theme, target)?;
                let mut refs = BTreeMap::<String, usize>::new();
                for item in &items {
                    if matches!(text(item, "type"), "alias" | "variable" | "exception") {
                        *refs.entry(text(item, "name").to_owned()).or_default() += 1;
                    }
                }
                for k in before.keys().chain(after.keys()).collect::<BTreeSet<_>>() {
                    if before.get(k) == after.get(k) {
                        continue;
                    }
                    rows.push(json!({"name":k,"before":before.get(k),"after":after.get(k),"uses":refs.get(k).copied().unwrap_or_default(),"type":if d["redirects"].get(k).is_some(){"redirect"}else if d["tokens"][k]==base["tokens"][k]{"inherited"}else{"edited"}}));
                }
            } else {
                rows = inspect::audit(&d, theme, target)?;
                rows.extend(items.into_iter().filter(|v| {
                    matches!(
                        text(v, "type"),
                        "hardcoded" | "unknown-variable" | "unreferenced"
                    )
                }));
            }
        }
        "extract" => {
            let (files, partial) = repository::engineering::styles(c, p, g)?;
            meta["partial"] = json!(partial);
            for (path, css) in files {
                for (k, v) in exchange::css_vars(&css) {
                    if rows.len() >= 2000 {
                        meta["partial"] = json!(true);
                        break;
                    }
                    rows.push(json!({"path":path,"name":k,"value":v}));
                }
            }
        }
        "export" => {
            let output = exchange::export(
                &d,
                options["format"].as_str().unwrap_or("json"),
                theme,
                target,
            )?;
            let mut rest = output.as_str();
            while !rest.is_empty() {
                let chunk = context::clip(rest, 1600);
                rows.push(json!({"text":chunk}));
                rest = &rest[chunk.len()..];
            }
        }
        "tokens" => {
            let resolved = resolved(&d, theme, target)?;
            for (name, t) in entries(&d["tokens"]) {
                let mut item = json!({"name":name,"css":css_name(name),"resolved":resolved[name],"category":t["category"],"layer":t["layer"],"alias":t["alias"]});
                if a["detail"] == true {
                    item["token"] = t.clone();
                    item["exception"] = d["overrides"][target][name].clone();
                }
                rows.push(item);
            }
        }
        _ => bail!("Unknown Foundations profile. Request profile guide"),
    }
    let q = fold_search_text(text(a, "query"));
    if !q.is_empty() && profile != "export" {
        rows.retain(|v| fold_search_text(&v.to_string()).contains(&q));
    }
    if desktop && options["all"] == true {
        meta["items"] = json!(rows);
        return Ok(meta);
    }
    paginate(a, rows, meta)
}
