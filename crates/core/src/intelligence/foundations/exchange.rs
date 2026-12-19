use super::*;
pub(super) fn rgb(s: &str) -> Option<[f64; 3]> {
    let s = s.trim().to_ascii_lowercase();
    if let Some(hex) = s.strip_prefix('#') {
        if !hex.bytes().all(|c| c.is_ascii_hexdigit()) || !matches!(hex.len(), 3 | 6) {
            return None;
        }
        let mut c = [0.; 3];
        for (i, x) in c.iter_mut().enumerate() {
            *x = if hex.len() == 3 {
                u8::from_str_radix(&hex[i..i + 1], 16).ok()? as f64 / 15.
            } else {
                u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).ok()? as f64 / 255.
            };
        }
        return Some(c);
    }
    let (mode, values) = s.strip_suffix(')')?.split_once('(')?;
    let v = values
        .split([',', ' '])
        .filter(|x| !x.is_empty())
        .collect::<Vec<_>>();
    if v.len() != 3 {
        return None;
    }
    let num = |n: usize| {
        v[n].trim_end_matches("deg")
            .trim_end_matches('%')
            .parse::<f64>()
            .ok()
            .filter(|x| x.is_finite())
    };
    let (x, y, z) = (num(0)?, num(1)?, num(2)?);
    let result = match mode {
        "rgb" => {
            let mut out = [x, y, z];
            for (i, c) in out.iter_mut().enumerate() {
                *c /= if v[i].ends_with('%') { 100. } else { 255. };
            }
            out
        }
        "hsl" => {
            let (s, l) = (y / 100., z / 100.);
            let f = |n: f64| {
                let k = (n + x / 30.).rem_euclid(12.);
                l - s * l.min(1. - l) * ((k - 3.).min(9. - k)).clamp(-1., 1.)
            };
            [f(0.), f(8.), f(4.)]
        }
        "oklch" => {
            let l = if v[0].ends_with('%') { x / 100. } else { x };
            let (b, a) = z.to_radians().sin_cos();
            let (a, b) = (a * y, b * y);
            let (x, y, z) = (
                (l + 0.39633778 * a + 0.21580376 * b).powi(3),
                (l - 0.10556135 * a - 0.06385417 * b).powi(3),
                (l - 0.08948418 * a - 1.29148555 * b).powi(3),
            );
            [
                4.07674166 * x - 3.30771159 * y + 0.23096993 * z,
                -1.268438 * x + 2.6097574 * y - 0.3413194 * z,
                -0.004196 * x - 0.7034186 * y + 1.7076146 * z,
            ]
            .map(|n| {
                if n <= 0.0031308 {
                    12.92 * n
                } else {
                    1.055 * n.powf(1. / 2.4) - 0.055
                }
            })
        }
        _ => return None,
    };
    Some(result.map(|n| n.clamp(0., 1.)))
}
pub(super) fn scale(d: &mut Value, a: &Value) -> Result<()> {
    let key = field(a, "name", 78, true)?;
    if a["kind"] == "type" {
        let base = a["base"].as_f64().context("Expected base size")?;
        let ratio = a["ratio"].as_f64().context("Expected ratio")?;
        ensure!(
            (8.0..=48.).contains(&base) && (1.0..=2.).contains(&ratio),
            "Use 8–48 px and a ratio between 1 and 2"
        );
        for (style, ex) in [
            ("caption", -1),
            ("body", 0),
            ("code", 0),
            ("h2", 1),
            ("h1", 2),
            ("display", 3),
        ] {
            let px = (base * ratio.powi(ex)).round();
            for (suffix, n) in [("size", px), ("line", (px * 1.4).ceil())] {
                let k = format!("type.{style}.{suffix}");
                d["tokens"][k] = json!({"category":"Typography","layer":"Semantic","unit":"px","values":{"Light":n.to_string()}});
            }
        }
    } else {
        let color = rgb(s(a, "color")?).context("Use an opaque HEX, RGB, HSL or OKLCH color")?;
        for step in [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] {
            let mut value = "#".to_string();
            for c in color {
                let n = if step < 500 {
                    1. - (1. - c) * step as f64 / 500.
                } else {
                    c * (1000 - step) as f64 / 500.
                };
                value.push_str(&format!("{:02x}", (255. * n).round() as u8));
            }
            d["tokens"][format!("{key}.{step}")] =
                json!({"category":"Color","layer":"Primitive","values":{"Light":value}});
        }
    }
    Ok(())
}
fn category(value: &str) -> &'static str {
    if rgb(value).is_some() || value.starts_with('#') {
        "Color"
    } else if value.ends_with("px") || value.ends_with("rem") {
        "Spacing"
    } else {
        "Other"
    }
}
fn token(value: &str) -> Value {
    if let Some(k) = value.strip_prefix('{').and_then(|v| v.strip_suffix('}')) {
        json!({"category":"Other","layer":"Semantic","alias":k})
    } else {
        json!({"category":category(value),"layer":"Primitive","values":{"Light":value}})
    }
}
pub(super) fn css_vars(source: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let re = regex::Regex::new(r"(?m)--([A-Za-z0-9_-]+)\s*:\s*([^;{}\r\n]+)").unwrap();
    for m in re.captures_iter(source) {
        let (name, v) = (&m[1], m[2].trim());
        if valid_key(name)
            && (safe(v)
                || v.strip_prefix("var(--")
                    .and_then(|v| v.strip_suffix(')'))
                    .is_some_and(valid_key))
        {
            out.entry(name.into()).or_insert_with(|| v.to_owned());
        }
    }
    out
}
fn walk(v: &Value, path: &str, out: &mut Value) -> Result<()> {
    if let Some(x) = v.get("$value") {
        let value = if x.is_object() {
            if let Some(parts) = x["components"].as_array() {
                ensure!(
                    x["colorSpace"] == "srgb" && parts.len() == 3,
                    "Use sRGB DTCG colors"
                );
                let mut c = String::from("#");
                for n in parts {
                    let f = n.as_f64().context("Expected numeric channel")?;
                    c.push_str(&format!("{:02x}", (255. * f.clamp(0., 1.)).round() as u8));
                }
                if let Some(alpha) = x["alpha"].as_f64().filter(|n| *n < 1.) {
                    c.push_str(&format!(
                        "{:02x}",
                        (alpha.clamp(0., 1.) * 255.).round() as u8
                    ));
                }
                c
            } else {
                format!(
                    "{}{}",
                    x.get("value").context("Unsupported composite token")?,
                    s(x, "unit")?
                )
            }
        } else {
            x.as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| x.to_string())
        };
        ensure!(valid_key(path), "Invalid variable name {path}");
        out[path] = token(&value);
    } else {
        if let Some(root) = v.get("$root") {
            walk(root, path, out)?;
        }
        for (k, child) in entries(v).filter(|(k, _)| !k.starts_with('$')) {
            let next = if path.is_empty() {
                k.clone()
            } else {
                format!("{path}.{k}")
            };
            walk(child, &next, out)?;
        }
    }
    Ok(())
}
pub(super) fn import(d: &mut Value, input: &Value) -> Result<()> {
    let content = field(input, "text", 512 * 1024, true)?;
    let mut incoming = json!({});
    match s(input, "format")? {
        "json" => {
            let doc: Value = serde_json::from_str(content)?;
            validate(&doc)?;
            *d = doc;
            return Ok(());
        }
        "css" => {
            let vars = css_vars(content);
            let redirect_map = entries(&d["redirects"])
                .map(|(k, _)| (css_name(k), k.clone()))
                .collect::<BTreeMap<_, _>>();
            let normalize = |k: &str| {
                entries(&d["tokens"])
                    .find(|(name, _)| css_name(name) == format!("--{k}"))
                    .map(|(k, _)| k.clone())
                    .or_else(|| redirect_map.get(&format!("--{k}")).cloned())
                    .unwrap_or_else(|| k.into())
            };
            for (k, v) in vars {
                let name = normalize(&k);
                let mut t =
                    if let Some(a) = v.strip_prefix("var(--").and_then(|v| v.strip_suffix(')')) {
                        token(&format!("{{{}}}", normalize(a)))
                    } else {
                        token(&v)
                    };
                if let Some(old) = d["tokens"].get(&name) {
                    for field in ["category", "layer"] {
                        t[field] = old[field].clone();
                    }
                }
                if d["redirects"].get(&name).is_some() {
                    if t["alias"] == d["redirects"][&name] {
                        continue;
                    }
                }
                incoming[name] = t;
            }
        }
        "dtcg" => walk(&serde_json::from_str(content)?, "", &mut incoming)?,
        _ => bail!("Choose json, css or dtcg"),
    }
    ensure!(
        entries(&incoming).next().is_some(),
        "No supported variables found"
    );
    for (k, v) in entries(&incoming) {
        d["redirects"]
            .as_object_mut()
            .context("Expected redirects")?
            .remove(k);
        d["tokens"][k] = v.clone();
    }
    Ok(())
}
fn dtcg(value: &str) -> Value {
    if let Some(rgb) = rgb(value) {
        return json!({"$type":"color","$value":{"colorSpace":"srgb","components":rgb}});
    }
    for unit in ["px", "rem", "ms", "s"] {
        if let Some(n) = value
            .strip_suffix(unit)
            .and_then(|n| n.parse::<f64>().ok())
            .filter(|n| n.is_finite())
        {
            return json!({"$type":if unit.ends_with('s'){"duration"}else{"dimension"},"$value":{"value":n,"unit":unit}});
        }
    }
    if let Ok(n) = value.parse::<f64>() {
        if n.is_finite() {
            return json!({"$type":"number","$value":n});
        }
    }
    json!({"$type":"string","$value":value})
}
pub(super) fn export(d: &Value, format: &str, theme: &str, target: &str) -> Result<String> {
    let values = resolved(d, theme, target)?;
    match format {
        "json" => Ok(serde_json::to_string_pretty(d)?),
        "css" => {
            let mut out = String::from(":root {\n");
            for (k, v) in &values {
                let alias = d["redirects"][k]
                    .as_str()
                    .or_else(|| d["tokens"][k]["alias"].as_str());
                let literal = if let Some(a) = alias.filter(|_| d["overrides"][target][k].is_null())
                {
                    format!("var({})", css_name(a))
                } else {
                    v.clone()
                };
                out.push_str(&format!("  {}: {};\n", css_name(k), literal));
            }
            Ok(out + "}\n")
        }
        "dtcg" => {
            let mut doc = json!({});
            for (k, v) in &values {
                if d["redirects"].get(k).is_some() {
                    continue;
                }
                let mut current = &mut doc;
                for part in k.split('.') {
                    if current.get("$value").is_some() {
                        let root = current.take();
                        *current = json!({"$root":root});
                    }
                    current = &mut current[part];
                }
                ensure!(current.is_null(), "DTCG path collision at {k}");
                *current = if let Some(a) = d["tokens"][k]["alias"]
                    .as_str()
                    .filter(|_| d["overrides"][target][k].is_null())
                {
                    json!({"$value":format!("{{{a}}}")})
                } else {
                    dtcg(v)
                };
            }
            Ok(serde_json::to_string_pretty(&doc)?)
        }
        "markdown" => {
            let mut out = format!("# Design foundations · {theme}\n\n");
            for (k, v) in entries(&d["direction"]) {
                out.push_str(&format!("## {k}\n\n{}\n\n", v.as_str().unwrap_or("")));
            }
            out.push_str(
                "## Variables\n\n| Name | Category | Value | Alias |\n|---|---|---|---|\n",
            );
            for (k, t) in entries(&d["tokens"]) {
                out.push_str(&format!(
                    "| `{k}` | {} | `{}` | {} |\n",
                    text(t, "category"),
                    values[k],
                    text(t, "alias")
                ));
            }
            Ok(out)
        }
        _ => bail!("Choose json, css, dtcg or markdown"),
    }
}
