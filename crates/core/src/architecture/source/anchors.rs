use super::*;

// Anchors are authored identities. Never substitute DOM position, CSS selectors
// or a nearest line number for a missing or ambiguous source location.
pub(super) fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 256
        && !s
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || "/?#&".contains(c))
}
// The original "html" cache could include tags inside inline script strings
// and omit real controls following them, even for an unchanged source hash.
const HTML: &str = "html-v2";

fn dialect(path: &str) -> Option<&'static str> {
    match path.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "html" | "htm" | "svg" => Some(HTML),
        "tsx" | "jsx" => Some("tsx"),
        "js" | "mjs" | "cjs" => Some("jsx"),
        _ => None,
    }
}
fn jsx(src: &str, ts: bool) -> Result<Vec<Value>> {
    let mut parser = tree_sitter::Parser::new();
    let language = if ts {
        tree_sitter_typescript::LANGUAGE_TSX.into()
    } else {
        tree_sitter_javascript::LANGUAGE.into()
    };
    parser.set_language(&language)?;
    let tree = parser
        .parse(src, None)
        .context("Source parser unavailable")?;
    let mut cursor = tree.walk();
    let mut found = Vec::new();
    loop {
        let n = cursor.node();
        if n.kind() == "jsx_attribute"
            && n.named_child(0)
                .is_some_and(|k| &src[k.byte_range()] == "data-architect-id")
        {
            if let Some(value) = n.named_child(1) {
                let val = if value.kind() == "jsx_expression" {
                    value.named_child(0)
                } else {
                    Some(value)
                };
                if let Some(lit) = val.filter(|v| v.kind() == "string") {
                    let raw = &src[lit.byte_range()];
                    if raw.len() >= 2 {
                        let a = &raw[1..raw.len() - 1];
                        if valid_id(a) && !a.contains(['\\', '&']) {
                            if let Some(tag) = n.parent() {
                                found.push(json!([a, tag.start_byte(), tag.end_byte()]));
                            }
                        }
                    }
                }
            }
        }
        if cursor.goto_first_child() {
            continue;
        }
        while !cursor.goto_next_sibling() {
            if !cursor.goto_parent() {
                return Ok(found);
            }
        }
    }
}

fn html(src: &str) -> Vec<Value> {
    visit_html(src, |_, _, _, _| {})
}

// Supply the body of text-only elements so dependency discovery and picker
// annotations agree on the end of inline code.
pub(super) fn visit_html<'a>(
    src: &'a str,
    mut visit: impl FnMut(&str, usize, usize, &'a str),
) -> Vec<Value> {
    let bytes = src.as_bytes();
    let lower = src.to_ascii_lowercase();
    let mut at = 0;
    let mut found = Vec::new();
    while let Some(next) = src[at..].find('<') {
        let start = at + next;
        at = start + 1;
        if src[at..].starts_with("!--") {
            at = src[at + 3..]
                .find("-->")
                .map_or(bytes.len(), |n| at + 3 + n + 3);
            continue;
        }
        let name = at;
        while at < bytes.len() && (bytes[at].is_ascii_alphanumeric() || b"-:".contains(&bytes[at]))
        {
            at += 1;
        }
        if at == name {
            continue;
        }
        let tag = &lower[name..at];
        let mut candidates = Vec::new();
        while at < bytes.len() {
            while at < bytes.len() && (bytes[at].is_ascii_whitespace() || bytes[at] == b'/') {
                at += 1;
            }
            if at >= bytes.len() {
                break;
            }
            if bytes[at] == b'>' {
                at += 1;
                break;
            }
            let key = at;
            while at < bytes.len()
                && !bytes[at].is_ascii_whitespace()
                && !b"=/>".contains(&bytes[at])
            {
                at += 1;
            }
            if at == key {
                at += 1;
                continue;
            }
            let attr = &lower[key..at];
            while at < bytes.len() && bytes[at].is_ascii_whitespace() {
                at += 1;
            }
            if bytes.get(at) != Some(&b'=') {
                continue;
            }
            at += 1;
            while at < bytes.len() && bytes[at].is_ascii_whitespace() {
                at += 1;
            }
            let quoted = bytes.get(at).copied().filter(|v| *v == b'\'' || *v == b'"');
            if quoted.is_some() {
                at += 1;
            }
            let begin = at;
            while at < bytes.len()
                && if let Some(q) = quoted {
                    bytes[at] != q
                } else {
                    !bytes[at].is_ascii_whitespace() && bytes[at] != b'>'
                }
            {
                at += 1;
            }
            let val = &src[begin..at];
            if quoted.is_some() && at < bytes.len() {
                at += 1;
            }
            if attr == "data-architect-id" && valid_id(val) && !val.contains('&') {
                candidates.push(val);
            }
        }
        let end = at;
        if ["script", "style", "textarea", "title"].contains(&tag) {
            // A longer tag name such as </script-card> is still body text.
            let closer = format!("</{tag}");
            at = lower[end..]
                .match_indices(closer.as_str())
                .find(|(pos, _)| {
                    bytes.get(end + pos + closer.len()).is_some_and(|b| {
                        b.is_ascii_whitespace() || matches!(*b, b'/' | b'>')
                    })
                })
                .map_or(bytes.len(), |(pos, _)| end + pos);
        }
        visit(tag, start, end, &src[end..at]);
        for a in candidates {
            found.push(json!([a, start, end]));
        }
    }
    found
}

pub(super) fn index(c: &Connection, p: &str, path: &str, hash: &str) -> Result<()> {
    let Some(mode) = dialect(path) else {
        return Ok(());
    };
    if c.query_row("SELECT EXISTS(SELECT 1 FROM source_anchor_cache WHERE project_id=? AND hash=? AND dialect=?)",params![p,hash,mode],|r|r.get::<_,bool>(0))?{return Ok(());}
    let bytes = blob(c, p, hash)?;
    let tags = match std::str::from_utf8(&bytes) {
        Ok(src) if src.contains("data-architect-id") => {
            if mode == HTML {
                html(src)
            } else {
                jsx(src, mode == "tsx")?
            }
        }
        _ => Vec::new(),
    };
    c.execute(
        "INSERT INTO source_anchor_cache VALUES(?,?,?,?)",
        params![p, hash, mode, serde_json::to_string(&tags)?],
    )?;
    Ok(())
}

fn decoded(raw: &str) -> Result<String> {
    let mut out = Vec::new();
    let bytes = raw.as_bytes();
    let mut pos = 0;
    while pos < bytes.len() {
        if bytes[pos] == b'%' {
            let digits = bytes
                .get(pos + 1..pos + 3)
                .context("Invalid percent escape")?;
            out.push(u8::from_str_radix(std::str::from_utf8(digits)?, 16)?);
            pos += 3;
        } else {
            out.push(bytes[pos]);
            pos += 1;
        }
    }
    let text = String::from_utf8(out)?;
    ensure!(
        text.len() <= 1024 && !text.chars().any(char::is_control),
        "Invalid element reference segment"
    );
    Ok(text)
}

// Repair only the requested revision. A stale cache can have zero hits for
// the requested ID, so do this before searching the cached anchor arrays.
fn refresh_legacy_html(c: &Connection, p: &str, root: &str) -> Result<()> {
    let mut st = c.prepare_cached(
        "SELECT f.path,f.hash FROM source_files f
         JOIN source_anchor_cache old USING(project_id,hash)
         WHERE f.project_id=?1 AND f.root=?2 AND old.dialect='html'
         AND NOT EXISTS (SELECT 1 FROM source_anchor_cache a
             WHERE a.project_id=?1 AND a.hash=f.hash AND a.dialect=?3)",
    )?;
    let mut rows = st.query(params![p, root, HTML])?;
    let mut pending = Vec::new();
    while let Some(row) = rows.next()? {
        let path = row.get_ref(0)?.as_str()?;
        if dialect(path) == Some(HTML) {
            pending.push((path.to_owned(), row.get::<_, String>(1)?));
        }
    }
    if !pending.is_empty() {
        let tx = c.unchecked_transaction()?;
        for (path, hash) in pending {
            index(&tx, p, &path, &hash)?;
        }
        tx.commit()?;
    }
    Ok(())
}

fn records(
    c: &Connection,
    p: &str,
    root: &str,
    anchor: &str,
) -> Result<Vec<(String, String, usize, usize)>> {
    let m = load_manifest(c, p, root)?;
    let mut hits = Vec::new();
    // An explicit semantic source mapping is authoritative for dynamically
    // generated markup and simulation-owned logical objects.
    if let Some(array) = m["anchors"].as_array() {
        for mapping in array.iter().filter(|a| a["id"] == anchor) {
            let path = s(mapping, "path")?;
            valid_path(path)?;
            let needle = field(mapping, "match", 8192, true)?;
            let hash: String = c
                .query_row(
                    "SELECT hash FROM source_files WHERE project_id=? AND root=? AND path=?",
                    params![p, root, path],
                    |r| r.get(0),
                )
                .optional()?
                .context("Mapped source path removed")?;
            let data = blob(c, p, &hash)?;
            let text = std::str::from_utf8(&data)?;
            for (at, m) in text.match_indices(needle).take(2) {
                hits.push((path.to_owned(), hash.clone(), at, at + m.len()));
            }
        }
        if array.iter().any(|a| a["id"] == anchor) {
            return Ok(hits);
        }
    }
    refresh_legacy_html(c, p, root)?;
    let mut st=c.prepare("SELECT f.path,f.hash,c.dialect,json_extract(a.value,'$[1]'),json_extract(a.value,'$[2]')
        FROM source_files f JOIN source_anchor_cache c ON c.project_id=f.project_id AND c.hash=f.hash,
        json_each(c.anchors) a WHERE f.project_id=?1 AND f.root=?2 AND c.dialect<>'html'
        AND json_extract(a.value,'$[0]')=?3 ORDER BY f.path")?;
    let mut rows = st.query(params![p, root, anchor])?;
    while let Some(r) = rows.next()? {
        let path: String = r.get(0)?;
        if dialect(&path) == Some(r.get_ref(2)?.as_str()?) {
            hits.push((path, r.get(1)?, r.get(3)?, r.get(4)?));
            if hits.len() > 1 {
                break;
            }
        }
    }
    Ok(hits)
}
pub(super) fn resolve(c: &Connection, p: &str, a: &Value, b: usize) -> Result<Value> {
    let raw = field(a, "reference", 4096, true)?
        .strip_prefix("architect:element/")
        .context("Invalid element reference scheme")?;
    let (main, q) = raw.split_once('?').unwrap_or((raw, ""));
    let (i, encoded) = main.split_once('/').context("Invalid element identity")?;
    Uuid::parse_str(i)?;
    let anchor = decoded(encoded)?;
    ensure!(valid_id(&anchor), "Invalid anchor");
    let mut requested = None;
    let mut instance = None;
    for param in q.split('&').filter(|s| !s.is_empty()) {
        let (k, v) = param
            .split_once('=')
            .context("Invalid reference parameter")?;
        // The F1 picker serializes the query with URLSearchParams. A literal
        // plus is %2B and a space is +. Path segments use encodeURIComponent.
        let v = decoded(&v.replace('+', " "))?;
        match k {
            "r" if requested.is_none() => {
                ensure!(
                    v.parse::<i64>().is_ok_and(|n| n > 0),
                    "Invalid reference revision"
                );
                requested = Some(v);
            }
            "i" if instance.is_none() => instance = Some(v),
            _ => bail!("Unknown or duplicate reference parameter"),
        }
    }
    let current = entity(c, p, i)?;
    active(&current)?;
    let e = selected(c, p, i, requested.as_deref())?;
    let root = root_of(&e)?;
    let loc = records(c, p, root, &anchor)?;
    let mut out = json!({"id":i,"projectId":p,"revision":e["revision"],"latestRevision":current["revision"],"anchor":anchor,"instance":instance});
    if loc.len() != 1 {
        out["status"] = json!(if loc.is_empty() {
            "unmapped"
        } else {
            "ambiguous"
        });
        return context::bounded(out, b);
    }
    let (path, hash, start, end) = &loc[0];
    out["sourceOwner"] = composition::owner(&load_manifest(c,p,root)?,path,i,s(&e,"revision")?);
    out["path"] = json!(path);
    out["hash"] = json!(hash);
    out["startByte"] = json!(start);
    out["endByte"] = json!(end);
    out["status"] = json!(if e["revision"] == current["revision"] {
        "resolved"
    } else {
        "historical"
    });
    if e["revision"] != current["revision"] {
        let new = records(c, p, root_of(&current)?, &anchor)?;
        out["currentStatus"] = json!(match new.len() {
            0 => "deleted",
            1 => "present",
            _ => "ambiguous",
        });
    }
    // Return a short source window when it fits. The hash and byte range always
    // remain sufficient to retrieve the exact source separately.
    let take = (end - start).min(384);
    let bytes: Vec<u8> = c.query_row(
        "SELECT substr(bytes,?,?) FROM source_blobs WHERE project_id=? AND hash=?",
        params![start + 1, take, p, hash],
        |r| r.get(0),
    )?;
    let prefix = match std::str::from_utf8(&bytes) {
        Ok(s) => s,
        Err(e) => std::str::from_utf8(&bytes[..e.valid_up_to()])?,
    };
    out["snippet"] = json!(prefix);
    if !context::fits(&out, b)? {
        out.as_object_mut().unwrap().remove("snippet");
    }
    context::bounded(out, b)
}
