//! Executable prototypes are authored data. Only the trusted desktop web runtime
//! compiles or interprets them. Immutable trees and bytes live in the workspace DB.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

mod acquisition;
mod anchors;
mod composition;
mod spatial_contract;
mod library_sync;
mod retention;
#[cfg(test)]
mod tests;
mod transfer;
mod uploads;
pub(super) use transfer::{export_catalogue, import_catalogue};
pub(crate) use transfer::{export_json, rebuild_anchors, validate_package};
pub(crate) use uploads::{clean, cleaned};

pub(crate) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch("
        CREATE TABLE source_blobs(project_id TEXT NOT NULL REFERENCES projects(id), hash TEXT NOT NULL,
            bytes BLOB NOT NULL, PRIMARY KEY(project_id,hash)) WITHOUT ROWID;
        CREATE TABLE source_roots(project_id TEXT NOT NULL REFERENCES projects(id), root TEXT NOT NULL,
            manifest TEXT NOT NULL, PRIMARY KEY(project_id,root)) WITHOUT ROWID;
        CREATE TABLE source_files(project_id TEXT NOT NULL, root TEXT NOT NULL, path TEXT NOT NULL,
            hash TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>=0),
            PRIMARY KEY(project_id,root,path),
            FOREIGN KEY(project_id,root) REFERENCES source_roots(project_id,root) ON DELETE CASCADE,
            FOREIGN KEY(project_id,hash) REFERENCES source_blobs(project_id,hash)) WITHOUT ROWID;
        CREATE TABLE source_anchor_cache(project_id TEXT NOT NULL,hash TEXT NOT NULL,dialect TEXT NOT NULL,anchors TEXT NOT NULL,
            PRIMARY KEY(project_id,hash,dialect),FOREIGN KEY(project_id,hash) REFERENCES source_blobs(project_id,hash) ON DELETE CASCADE) WITHOUT ROWID;
        CREATE INDEX source_files_blob ON source_files(project_id,hash);
        CREATE TABLE source_requests(project_id TEXT NOT NULL, entity_id TEXT NOT NULL, request_id TEXT NOT NULL,
            digest TEXT NOT NULL, receipt TEXT NOT NULL, PRIMARY KEY(project_id,entity_id,request_id),
            FOREIGN KEY(project_id,entity_id) REFERENCES architecture_entities(project_id,id) ON DELETE CASCADE) WITHOUT ROWID;
        CREATE TABLE source_uploads(project_id TEXT NOT NULL REFERENCES projects(id), entity_id TEXT NOT NULL,
            upload_id TEXT NOT NULL, revision TEXT NOT NULL, hash TEXT NOT NULL, total INTEGER NOT NULL,
            offset INTEGER NOT NULL, bytes BLOB NOT NULL, touched INTEGER NOT NULL,
            PRIMARY KEY(project_id,entity_id,upload_id,offset)) WITHOUT ROWID;
        CREATE TABLE source_runtime_cleanup(project_id TEXT NOT NULL REFERENCES projects(id),entity_id TEXT NOT NULL,
            PRIMARY KEY(project_id,entity_id)) WITHOUT ROWID;
        CREATE INDEX source_uploads_expiry ON source_uploads(touched);
        PRAGMA user_version=21;
    ")?;
    tx.commit()?;
    Ok(())
}

type Tree = BTreeMap<String, Value>;

fn digest(b: &[u8]) -> String {
    ui_assets::hash_value(b)
}

fn byte_limit(name: &str, default: usize) -> usize {
    std::env::var(name)
        .ok()
        .and_then(|v| v.parse().ok())
        .filter(|n| *n > 0)
        .unwrap_or(default)
}
fn file_limit() -> usize {
    byte_limit("ARCHITECT_PROTOTYPE_MAX_FILE_BYTES", 64 * 1024 * 1024)
}
fn tree_limit() -> usize {
    byte_limit("ARCHITECT_PROTOTYPE_MAX_TREE_BYTES", 256 * 1024 * 1024)
}

fn valid_path(path: &str) -> Result<()> {
    ensure!(
        !path.is_empty()
            && path.len() <= 4096
            && !path
                .chars()
                .any(|c| c.is_control() || "\\:*?\"<>|#%".contains(c)),
        "Expected a safe relative source path"
    );
    for part in path.split('/') {
        let stem = part.split('.').next().unwrap().to_uppercase();
        let device = matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CLOCK$" | "CONIN$" | "CONOUT$"
        ) || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|s| {
                s.len() == 1 && s.as_bytes()[0].is_ascii_digit() || matches!(s, "¹" | "²" | "³")
            })
        });
        ensure!(
            !part.is_empty() && part.len() <= 255 && !part.ends_with(['.', ' ']) && !device,
            "Unsupported source path component"
        );
    }
    Ok(())
}

fn inferred_mime(path: &str) -> &'static str {
    match path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "mjs" | "cjs" | "js" | "jsx" => "text/javascript",
        "ts" | "tsx" => "text/typescript",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "wasm" => "application/wasm",
        "txt" | "md" => "text/plain",
        _ => "application/octet-stream",
    }
}

fn mime(v: &str) -> Result<&str> {
    let (a, b) = v.split_once('/').context("Invalid source MIME type")?;
    ensure!(
        !a.is_empty()
            && !b.is_empty()
            && v.len() <= 128
            && [a, b].iter().all(|s| s
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b".+-".contains(&c))),
        "Invalid source MIME type"
    );
    Ok(v)
}

fn validate_manifest(m: &Value) -> Result<()> {
    ensure!(
        m.is_object() && ["web-static", "web-module"].contains(&s(m, "kind")?),
        "Invalid executable runtime kind"
    );
    valid_path(s(m, "entry")?)?;
    if let Some(v) = m.get("viewport") {
        ensure!(
            matches!(v.as_str(), Some("responsive" | "fixed")),
            "Invalid viewport mode"
        );
    }
    if m["viewport"] == "fixed" {
        ensure!(
            m.get("width").is_some() && m.get("height").is_some(),
            "Fixed artboards require width and height in CSS pixels"
        );
    }
    for key in ["width", "height"] {
        if let Some(v) = m.get(key) {
            ensure!(
                v.as_u64().is_some_and(|n| (1..=32768).contains(&n)),
                "Invalid viewport dimension"
            );
        }
    }
    field(m, "toolchain", 128, true)?;
    if let Some(v) = m.get("anchors") {
        for map in v.as_array().context("Expected semantic source mappings")? {
            ensure!(
                anchors::valid_id(s(map, "id")?),
                "Invalid semantic source anchor"
            );
            valid_path(s(map, "path")?)?;
            field(map, "match", 8192, true)?;
        }
    }
    if let Some(v) = m.get("dependencies") {
        for (name, version) in v
            .as_object()
            .context("Dependencies must map package names to exact versions")?
        {
            let v = version
                .as_str()
                .context("Expected an exact dependency version")?;
            let base = v.split(['-', '+']).next().unwrap_or("");
            ensure!(
                !name.is_empty()
                    && name.len() <= 256
                    && !name.starts_with(['.', '/'])
                    && !name.contains("..")
                    && name
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"@/._-".contains(&c))
                    && base.split('.').count() == 3
                    && base
                        .split('.')
                        .all(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
                    && v.len() <= 128
                    && v.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b".-+".contains(&c)),
                "Dependency {name} must have an exact package version"
            );
        }
    }
    if let Some(v) = m.get("component") {
        ensure!(v.is_object(), "Invalid reusable component contract");
        if let Some(auto)=v.get("autoUpdateConsumers"){ensure!(auto.is_boolean(),"Invalid automatic library update policy");}
        if let Some(lock)=v.get("lockImports"){ensure!(lock.is_boolean(),"Invalid managed import policy");}
    }
    if let Some(v) = m.get("libraryPins") {
        for pin in v.as_array().context("Expected library pins array")? {
            id(pin, "id")?;
            rev(pin)?;
        }
    }
    composition::validate(m)?;
    ensure!(
        serde_json::to_vec(m)?.len() <= 512 * 1024,
        "Manifest exceeds transport size"
    );
    Ok(())
}

fn read_tree(c: &Connection, p: &str, root: &str) -> Result<Tree> {
    let mut st = c.prepare(
        "SELECT path,hash,size,mime FROM source_files WHERE project_id=? AND root=? ORDER BY path",
    )?;
    let rows=st.query_map(params![p,root],|r|Ok((r.get::<_,String>(0)?,json!({"hash":r.get::<_,String>(1)?,"size":r.get::<_,usize>(2)?,"mime":r.get::<_,String>(3)?}))))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn validate_tree(tree: &Tree, m: &Value) -> Result<()> {
    validate_manifest(m)?;
    ensure!(
        tree.contains_key(s(m, "entry")?),
        "Source entry point does not exist"
    );
    let mut files = BTreeSet::new();
    let mut dirs = BTreeMap::new();
    let mut size = 0usize;
    for (path, item) in tree {
        valid_path(path)?;
        ensure!(
            ui_assets::valid_hash(s(item, "hash")?),
            "Invalid source content hash"
        );
        mime(s(item, "mime")?)?;
        let n = item["size"].as_u64().context("Invalid source file size")?;
        ensure!(
            n <= file_limit() as u64,
            "Source file exceeds configured limit"
        );
        size = size
            .checked_add(n as usize)
            .context("Source tree size overflow")?;
        let lower = path.to_lowercase();
        ensure!(
            files.insert(lower.clone()) && !dirs.contains_key(&lower),
            "Case collision or file/directory conflict at {path}"
        );
        for (end, _) in path.match_indices('/') {
            let dir = &path[..end];
            let key = dir.to_lowercase();
            ensure!(
                !files.contains(&key) && dirs.insert(key, dir).is_none_or(|prior| prior == dir),
                "Conflicting source directory at {dir}"
            );
        }
    }
    ensure!(
        size <= tree_limit(),
        "Source tree exceeds configured byte limit"
    );
    Ok(())
}

pub(super) fn load_manifest(c: &Connection, p: &str, root: &str) -> Result<Value> {
    let raw: String = c
        .query_row(
            "SELECT manifest FROM source_roots WHERE project_id=? AND root=?",
            params![p, root],
            |r| r.get(0),
        )
        .optional()?
        .context("Executable source revision unavailable")?;
    Ok(serde_json::from_str(&raw)?)
}

fn tree_digest(m: &Value, tree: &Tree) -> Result<String> {
    Ok(digest(&serde_json::to_vec(&(m, tree))?))
}
fn save_tree(c: &Connection, p: &str, m: &Value, tree: &Tree) -> Result<String> {
    validate_tree(tree, m)?;
    spatial_contract::owner_key(c,p,m,tree)?;
    let root = tree_digest(m, tree)?;
    if c.execute(
        "INSERT OR IGNORE INTO source_roots VALUES(?,?,?)",
        params![p, root, m.to_string()],
    )? == 1
    {
        let mut st = c.prepare_cached(
            "INSERT INTO source_files(project_id,root,path,hash,mime,size) VALUES(?,?,?,?,?,?)",
        )?;
        for (path, file) in tree {
            st.execute(params![
                p,
                root,
                path,
                s(file, "hash")?,
                s(file, "mime")?,
                file["size"].as_i64()
            ])?;
            anchors::index(c, p, path, s(file, "hash")?)?;
        }
    }
    Ok(root)
}

pub(super) fn source_ref(m: &Value, root: &str) -> Value {
    let mut v = json!({"format":"architect-source-v1","rootHash":root,"entry":m["entry"],"kind":m["kind"],"viewport":m["viewport"].as_str().unwrap_or("responsive")});
    for k in ["width", "height", "stateVersion"] {
        if let Some(f) = m.get(k) {
            v[k] = f.clone();
        }
    }
    if m.get("component").is_some() {
        v["component"] = json!(true);
        if m["component"]["autoUpdateConsumers"]==true {v["autoUpdateConsumers"]=json!(true);}
    }
    v
}

fn root_of(e: &Value) -> Result<&str> {
    e["model"]["ui"]["source"]["rootHash"]
        .as_str()
        .context("Choose an executable source prototype")
}
fn selected(c: &Connection, p: &str, i: &str, rev: Option<&str>) -> Result<Value> {
    let current = entity(c, p, i)?;
    active(&current)?;
    match rev {
        Some(r) if current["revision"] != r => historical_entity(c, p, i, r),
        _ => Ok(current),
    }
}
fn blob(c: &Connection, p: &str, hash: &str) -> Result<Vec<u8>> {
    Ok(c.query_row(
        "SELECT bytes FROM source_blobs WHERE project_id=? AND hash=?",
        params![p, hash],
        |r| r.get(0),
    )?)
}
fn put(
    c: &Connection,
    p: &str,
    tree: &mut Tree,
    path: &str,
    bytes: &[u8],
    kind: &str,
) -> Result<()> {
    ensure!(
        bytes.len() <= file_limit(),
        "Source file exceeds configured byte limit"
    );
    let hash = digest(bytes);
    c.execute(
        "INSERT OR IGNORE INTO source_blobs VALUES(?,?,?)",
        params![p, hash, bytes],
    )?;
    tree.insert(
        path.to_owned(),
        json!({"hash":hash,"size":bytes.len(),"mime":mime(kind)?}),
    );
    Ok(())
}

fn decode_hex(s: &str) -> Result<Vec<u8>> {
    ensure!(
        s.len() % 2 == 0 && s.len() / 2 <= file_limit() && s.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid binary hex"
    );
    let val = |b: u8| {
        if b <= b'9' {
            b - b'0'
        } else {
            b.to_ascii_lowercase() - b'a' + 10
        }
    };
    Ok(s.as_bytes()
        .chunks_exact(2)
        .map(|p| val(p[0]) * 16 + val(p[1]))
        .collect())
}

pub(super) fn dispatch(c: &mut Connection, p: &str, method: &str, a: &Value) -> Result<Value> {
    let shared = method.starts_with("architecture.shared.");
    let op = method.rsplit('.').next().unwrap_or("");
    if shared && matches!(op, "edit" | "purge" | "acquire") {
        ensure!(
            a["architectureWrite"] == true,
            "Architecture write sharing not enabled"
        );
    }
    let b = if shared || a.get("budgetBytes").is_some() {
        context::budget(a)
    } else {
        2 * 1024 * 1024
    };
    match op {
        "acquire" => acquisition::dispatch(c,p,a,b),
        "edit" => edit(c, p, a, b),
        "read" => read(c, p, a, b),
        "resolve" => anchors::resolve(c, p, a, b),
        "purge" => purge(c, p, a),
        "clean" if !shared => clean(c, a),
        _ => bail!("Unknown executable source operation"),
    }
}

fn read(c: &Connection, p: &str, a: &Value, b: usize) -> Result<Value> {
    let i = id(a, "id")?;
    let e = selected(c, p, i, a["revision"].as_str())?;
    let root = root_of(&e)?;
    read_owned_tree(c,p,i,s(&e,"revision")?,root,a,b)
}

pub(crate) fn read_owned_tree(c: &Connection, p: &str, i: &str, revision: &str, root: &str, a: &Value, b: usize) -> Result<Value> {
    let offset = a["offset"].as_u64().unwrap_or(0);
    ensure!(
        offset <= i64::MAX as u64 && (offset == 0 || a["revision"].is_string()),
        "Exact revision required for a continuation"
    );
    let mut meta = json!({"id":i,"projectId":p,"revision":revision,"rootHash":root});
    if a["section"] == "manifest" {
        let text = serde_json::to_string(&load_manifest(c, p, root)?)?;
        ensure!(
            offset <= text.len() as u64 && text.is_char_boundary(offset as usize),
            "Invalid manifest offset"
        );
        return context::bounded_text(
            &text[offset as usize..],
            b,
            |part| {
                let mut out = meta.clone();
                let end = offset as usize + part.len();
                out["text"] = json!(part);
                out["offset"] = json!(offset);
                out["nextOffset"] = json!((end < text.len()).then_some(end));
                out
            },
            "manifest",
        );
    }
    if let Some(path) = a["path"].as_str() {
        valid_path(path)?;
        let (hash, size, kind): (String, usize, String) = c
            .query_row(
                "SELECT hash,size,mime FROM source_files WHERE project_id=? AND root=? AND path=?",
                params![p, root, path],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
            .context("File is absent from this revision")?;
        ensure!(offset <= size as u64, "File offset out of range");
        let binary = a["encoding"]
            .as_str()
            .map(|k| k == "hex")
            .unwrap_or_else(|| {
                !kind.starts_with("text/")
                    && !["application/json", "image/svg+xml"].contains(&kind.as_str())
            });
        if let Some(enc) = a["encoding"].as_str() {
            ensure!(matches!(enc, "utf8" | "hex"), "Unknown encoding");
        }
        let n = a["limit"]
            .as_u64()
            .unwrap_or(65536)
            .clamp(1, 524288)
            .min(b as u64)
            .min(size as u64 - offset) as usize;
        let bytes: Vec<u8> = c.query_row(
            "SELECT substr(bytes,?,?) FROM source_blobs WHERE project_id=? AND hash=?",
            params![offset as i64 + 1, n, p, hash],
            |r| r.get(0),
        )?;
        // The acquired browser compiler asks for inline script ranges only
        // on the first read of a changed document. Use bytes from the same
        // content hash even when the file needs several transport windows.
        if offset == 0 && a["includeScriptRanges"] == true
            && matches!(path.rsplit('.').next(), Some("html" | "htm")) {
            let whole;
            let source = if bytes.len() == size { &bytes } else {
                whole = blob(c,p,&hash)?;
                &whole
            };
            if let Ok(html) = std::str::from_utf8(source) {
                let (at, modules) = acquisition::script_ranges(html);
                meta["fixtureAt"] = json!(at);
                meta["inlineModules"] = json!(modules);
            }
        }
        let manifest = load_manifest(c,p,root)?;
        if composition::pins(&manifest).any(|pin| pin["locked"]==true) {
            meta["sourceOwner"] = composition::owner(&manifest,path,i,revision);
        }
        meta["path"] = json!(path);
        meta["hash"] = json!(hash);
        meta["size"] = json!(size);
        meta["mime"] = json!(kind);
        meta["offset"] = json!(offset);
        let envelope = |data: &str, end: usize| {
            let mut out = meta.clone();
            out[if binary { "hex" } else { "text" }] = json!(data);
            out["nextOffset"] = json!((end < size).then_some(end));
            out
        };
        if binary {
            let fit = |n: usize| envelope(&ui_assets::encode(&bytes[..n]), offset as usize + n);
            let mut low = 0;
            let mut high = bytes.len();
            while low < high {
                let mid = (low + high).div_ceil(2);
                if context::fits(&fit(mid), b)? {
                    low = mid
                } else {
                    high = mid - 1
                }
            }
            ensure!(
                low > 0 || offset == size as u64,
                "Budget too small for binary source window"
            );
            return context::bounded(fit(low), b);
        }
        let text = match std::str::from_utf8(&bytes) {
            Ok(v) => v,
            Err(err)
                if err.error_len().is_none() && offset + (bytes.len() as u64) < size as u64 =>
            {
                std::str::from_utf8(&bytes[..err.valid_up_to()])?
            }
            Err(_) => bail!("Invalid UTF-8 range; use a byte boundary or hex encoding"),
        };
        ensure!(
            !text.is_empty() || offset == size as u64,
            "Window too short for the next UTF-8 character"
        );
        return context::bounded_text(
            text,
            b,
            |part| envelope(part, offset as usize + part.len()),
            "source window",
        );
    }
    meta["manifest"] = load_manifest(c, p, root)?;
    if !context::fits(&meta, b.saturating_sub(256))? {
        meta.as_object_mut().unwrap().remove("manifest");
        meta["manifestAvailable"] = json!(true);
    }
    let limit = a["limit"].as_u64().unwrap_or(40).clamp(1, 512) as usize;
    let prefix = a["prefix"].as_str().unwrap_or("");
    let mut st=c.prepare("SELECT path,hash,size,mime FROM source_files WHERE project_id=? AND root=? AND substr(path,1,length(?3))=?3 ORDER BY path LIMIT ?4 OFFSET ?5")?;
    let rows=st.query_map(params![p,root,prefix,limit+1,offset as i64],|r|Ok(json!({"path":r.get::<_,String>(0)?,"hash":r.get::<_,String>(1)?,"size":r.get::<_,i64>(2)?,"mime":r.get::<_,String>(3)?})))?;
    let items = rows.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut n = items.len().min(limit);
    loop {
        meta["items"] = json!(&items[..n]);
        meta["nextOffset"] = json!((n < items.len()).then_some(offset + n as u64));
        if context::fits(&meta, b)? && (n > 0 || items.is_empty()) {
            return Ok(meta);
        }
        if n == 0 {
            bail!("Budget too small for one source path");
        }
        n -= 1;
    }
}

fn apply(
    c: &Connection,
    p: &str,
    i: &str,
    revision: &str,
    m: &mut Value,
    tree: &mut Tree,
    op: &Value,
) -> Result<()> {
    let action = s(op, "op")?;
    if action == "setLibraryPolicy" {
        return library_sync::set_policy(c,p,i,revision,m,tree,op);
    }
    if action == "import" {
        let dest = s(op, "into")?;
        valid_path(dest)?;
        composition::guard(m,dest)?;
        let from = id(op, "fromId")?;
        ensure!(from != i, "A prototype cannot import itself");
        let r = s(op, "fromRevision")?;
        let source = selected(c, p, from, Some(r))?;
        let root = root_of(&source)?;
        let published = load_manifest(c, p, root)?;
        ensure!(
            published.get("component").is_some(),
            "Publish the source component before importing it"
        );
        let required_lock = published["component"]["lockImports"] == true;
        let locked = op["locked"].as_bool().unwrap_or(required_lock);
        ensure!(!required_lock || locked, "This published component requires locked imports");
        if let Some(v)=op.get("locked"){ensure!(v.is_boolean(),"Invalid library ownership flag");}
        let policy=op["updatePolicy"].as_str().unwrap_or("follow");
        if op.get("updatePolicy").is_some(){
            ensure!(locked && op["updatePolicy"].is_string(),"Update policy requires a managed import");
        }
        composition::validate_policy(policy)?;
        let prefix = format!("{dest}/");
        ensure!(
            !tree.keys().any(|k| k == dest || k.starts_with(&prefix)),
            "Import destination already exists"
        );
        for (path, item) in read_tree(c, p, root)? {
            tree.insert(format!("{prefix}{path}"), item);
        }
        let mut pin = json!({"id":from,"revision":r,"into":dest,"rootHash":root});
        if locked {
            pin["locked"]=json!(true);
            pin["updatePolicy"]=json!(policy);
            library_sync::merge_dependencies(m,&published,"managed import")?;
        }
        if published["provenance"]["acquisition"] == "repository-v1" {
            // Keep path mappings local to the copied tree. Do not opt the
            // consumer into the original application's fixture or environment.
            pin["acquisition"] = json!("repository-v1");
            pin["module"] = published["component"]["module"].clone();
            if let Some(aliases) = published["provenance"]["aliases"].as_object() {
                pin["aliases"] = json!(aliases);
            }
            if let Some(pages) = published["provenance"]["imageLayouts"].as_array() {
                pin["imageLayouts"] = json!(pages);
            }
            if let Some(needed) = published["dependencies"].as_object() {
                let deps = m
                    .as_object_mut()
                    .context("Expected manifest")?
                    .entry("dependencies")
                    .or_insert_with(|| json!({}))
                    .as_object_mut()
                    .context("Expected dependency map")?;
                for (name, version) in needed {
                    deps.entry(name).or_insert_with(|| version.clone());
                }
            }
        }
        let pins = m
            .as_object_mut()
            .context("Expected manifest")?
            .entry("libraryPins")
            .or_insert_with(|| json!([]))
            .as_array_mut()
            .context("Expected library pin array")?;
        pins.push(pin);
        return Ok(());
    }
    let path = s(op, "path")?;
    valid_path(path)?;
    composition::guard(m,path)?;
    if let Some(h) = op.get("expectedHash") {
        ensure!(
            tree.get(path).map(|f| &f["hash"]).unwrap_or(&Value::Null) == h,
            "Source file hash conflict at {path}"
        );
    }
    match action {
        "put" => {
            let kind = op["mime"].as_str().unwrap_or_else(|| inferred_mime(path));
            let bytes = match (
                op["text"].as_str(),
                op["hex"].as_str(),
                op["uploadId"].as_str(),
            ) {
                (Some(text), None, None) => text.as_bytes().to_vec(),
                (None, Some(hex), None) => decode_hex(hex)?,
                (None, None, Some(upload)) => uploads::consume(c, p, i, revision, upload)?,
                _ => bail!("Provide exactly one of text, hex or uploadId"),
            };
            put(c, p, tree, path, &bytes, kind)?;
        }
        "patch" => {
            let file = tree.get(path).context("Patch path missing")?;
            ensure!(
                op["expectedHash"].is_string(),
                "Patch requires the observed file hash"
            );
            let old = blob(c, p, s(file, "hash")?)?;
            let source = std::str::from_utf8(&old)?;
            let start = op["startByte"].as_u64().context("Missing startByte")? as usize;
            let end = op["endByte"].as_u64().context("Missing endByte")? as usize;
            ensure!(
                start <= end && source.is_char_boundary(start) && source.is_char_boundary(end),
                "Invalid UTF-8 patch range"
            );
            let mut out = source.to_owned();
            out.replace_range(start..end, s(op, "text")?);
            let kind = s(file, "mime")?.to_owned();
            put(c, p, tree, path, out.as_bytes(), &kind)?;
        }
        "remove" => {
            tree.remove(path).context("Remove path missing")?;
        }
        "rename" => {
            let to = s(op, "to")?;
            valid_path(to)?;
            composition::guard(m,to)?;
            ensure!(!tree.contains_key(to), "Rename target already exists");
            let file = tree.remove(path).context("Rename path missing")?;
            tree.insert(to.to_owned(), file);
        }
        "copy" => {
            let source = selected(c, p, id(op, "fromId")?, Some(s(op, "fromRevision")?))?;
            let root = root_of(&source)?;
            let from = s(op, "fromPath")?;
            valid_path(from)?;
            let pos=c.query_row("SELECT hash,size,mime FROM source_files WHERE project_id=? AND root=? AND path=?",params![p,root,from],|r|Ok(json!({"hash":r.get::<_,String>(0)?,"size":r.get::<_,i64>(1)?,"mime":r.get::<_,String>(2)?}))).optional()?.context("Pinned source file not found")?;
            tree.insert(path.to_owned(), pos);
        }
        _ => bail!("Unknown executable source edit operation"),
    }
    Ok(())
}

pub(crate) fn edit_owned_tree(c:&Connection,p:&str,i:&str,initial:Option<&str>,input:&Value)->Result<Value>{
    let mut tree=initial.map(|root| read_tree(c,p,root)).transpose()?.unwrap_or_default();
    let mut m=if input["manifest"].is_object(){input["manifest"].clone()}
        else if let Some(root)=initial{load_manifest(c,p,root)?}
        else{bail!("A source manifest is required");};
    ensure!(m["libraryPins"].is_null()&&m["component"].is_null(),"Block source owns its files and dependencies");
    if m.get("toolchain").is_none(){m["toolchain"]=json!("architect-web-v1-ts5.9.3");}
    if let Some(ops)=input["operations"].as_array(){
        ensure!(ops.len()<=256,"Too many source operations in one edit");
        for op in ops{
            ensure!(matches!(op["op"].as_str(),Some("put"|"patch"|"remove"|"rename"))
                &&op["uploadId"].is_null(),"Unsupported block source operation");
            apply(c,p,i,"",&mut m,&mut tree,op)?;
        }
    }
    let root=save_tree(c,p,&m,&tree)?;
    delete_unused_blobs(c,p)?;
    Ok(source_ref(&m,&root))
}

fn delete_unused_blobs(c:&Connection,p:&str)->Result<()> {
    c.execute("DELETE FROM source_blobs WHERE project_id=?1 AND NOT EXISTS(SELECT 1 FROM source_files f WHERE f.project_id=?1 AND f.hash=source_blobs.hash)",[p])?;
    Ok(())
}

fn edit(c: &mut Connection, p: &str, a: &Value, b: usize) -> Result<Value> {
    commit(c,p,a,b,None)
}

fn commit(c:&mut Connection,p:&str,a:&Value,b:usize, acquisition: Option<(&Value,Value)>) -> Result<Value> {
    let i = id(a, "id")?;
    if a.get("upload").is_some() {
        return uploads::stage(c, p, i, a);
    }
    let request = id(a, "requestId")?;
    let mut payload = acquisition.as_ref().map_or(a,|v| v.0).clone();
    for k in [
        "budgetBytes",
        "architectureWrite",
        "repositoryScope",
        "sharedDocumentId",
        "sharedRegisterId",
        "collaborationShared",
    ] {
        payload.as_object_mut().unwrap().remove(k);
    }
    let fingerprint = digest(&serde_json::to_vec(&payload)?);
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    get_project(&tx, p)?;
    if let Some((prior,receipt))=tx.query_row("SELECT digest,receipt FROM source_requests WHERE project_id=? AND entity_id=? AND request_id=?",params![p,i,request],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?{
        ensure!(prior==fingerprint,"Request ID already used with different edits");
        return context::bounded(serde_json::from_str(&receipt)?,b);
    }
    let revision = a
        .get("revision")
        .context("Supply expected revision or null for create")?;
    let original = if revision.is_null() {
        ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM changes WHERE project_id=? AND entity_id=? AND action='architecture.entity.purged')",params![p,i],|r|r.get::<_,bool>(0))?,"Permanently deleted prototype identity cannot be reused");
        None
    } else {
        let old = entity(&tx, p, i)?;
        active(&old)?;
        ensure!(
            old["revision"] == *revision,
            "Source revision conflict; reload"
        );
        root_of(&old)?;
        Some(old)
    };
    let restored = if let Some(r) = a["restoreRevision"].as_str() {
        ensure!(original.is_some(), "Restore requires an existing prototype");
        Some(historical_entity(&tx, p, i, r)?)
    } else {
        None
    };
    let prior = restored.as_ref().or(original.as_ref());
    let mut tree = match prior {
        Some(e) => read_tree(&tx, p, root_of(e)?)?,
        None => Tree::new(),
    };
    let before = if restored.is_some() {
        read_tree(&tx, p, root_of(original.as_ref().unwrap())?)?
    } else {
        tree.clone()
    };
    let layout_key=match (a["template"].as_str(),a["layoutKey"].as_str()){
        (Some("layout-screen"),key)=>Some(key.unwrap_or("layout.master-detail")),
        (Some("shared-screen"),key)=>key,
        (_,None)=>None,
        _=>bail!("layoutKey requires a new layout-screen or shared-screen"),
    };
    let layout=if let Some(key)=layout_key{
        ensure!(original.is_none(),"Layouts apply to new section templates");
        let layout_id:String=tx.query_row(
            "SELECT id FROM architecture_entities WHERE project_id=? AND archived=0 AND json_extract(model_json,'$.ui.key')=?",
            params![p,key],|row|row.get(0)).optional()?.context("Publish the selected project's layout first")?;
        let owner=selected(&tx,p,&layout_id,None)?;
        let root=root_of(&owner)?;
        let manifest=load_manifest(&tx,p,root)?;
        ensure!(spatial_contract::owner_key(&tx,p,&manifest,&read_tree(&tx,p,root)?)?.as_deref()==Some(key),
            "Selected layout does not expose a compatible contract");
        let master=manifest["component"]["module"]=="ui/MasterDetail.tsx";
        Some((layout_id,s(&owner,"revision")?.to_owned(),master))
    }else{None};
    let template = match a["template"].as_str() {
        Some(k) => {
            ensure!(original.is_none(), "Templates apply only to new prototypes");
            Some(serde_json::from_str::<Value>(match k {
                "architect-shell" => {
                    include_str!(concat!(env!("OUT_DIR"), "/architect-shell.json"))
                }
                "shared-shell" => include_str!(concat!(env!("OUT_DIR"), "/shared-shell.json")),
                "shared-screen" => include_str!(concat!(env!("OUT_DIR"), "/shared-screen.json")),
                "layout-master-detail" => include_str!(concat!(env!("OUT_DIR"), "/layout-master-detail.json")),
                "layout-screen" if layout.as_ref().is_some_and(|v|!v.2) => include_str!(concat!(env!("OUT_DIR"), "/layout-grid-screen.json")),
                "layout-screen" => include_str!(concat!(env!("OUT_DIR"), "/layout-screen.json")),
                "layout-dashboard" => include_str!(concat!(env!("OUT_DIR"), "/layout-dashboard.json")),
                "layout-contextual-workspace" => include_str!(concat!(env!("OUT_DIR"), "/layout-contextual-workspace.json")),
                "layout-gallery" => include_str!(concat!(env!("OUT_DIR"), "/layout-gallery.json")),
                "layout-canvas" => include_str!(concat!(env!("OUT_DIR"), "/layout-canvas.json")),
                "dice-roller" => include_str!(concat!(env!("OUT_DIR"), "/dice-roller.json")),
                "field-notes" => include_str!(concat!(env!("OUT_DIR"), "/field-notes.json")),
                _ => bail!("Unknown executable prototype template"),
            })?)
        }
        None => None,
    };
    let prior_manifest = prior
        .map(|e| load_manifest(&tx, p, root_of(e)?))
        .transpose()?;
    let mut m = a
        .get("manifest")
        .or_else(|| template.as_ref().and_then(|t| t.get("manifest")))
        .or(prior_manifest.as_ref())
        .cloned()
        .context("A source manifest is required")?;
    ensure!(m.is_object(), "Source manifest must be an object");
    if m.get("toolchain").is_none() {
        m["toolchain"] = prior_manifest
            .as_ref()
            .and_then(|v| v.get("toolchain"))
            .cloned()
            .unwrap_or_else(|| json!("architect-web-v1-ts5.9.3"));
    }
    composition::preserve(prior_manifest.as_ref(),&m)?;
    validate_manifest(&m)?;
    if let Some(pins) = m.get_mut("libraryPins").and_then(Value::as_array_mut) {
        let preserved = prior_manifest
            .as_ref()
            .and_then(|v| v["libraryPins"].as_array());
        for pin in pins {
            if preserved.is_some_and(|existing| existing.contains(pin)) {
                continue;
            }
            let component = selected(&tx, p, id(pin, "id")?, Some(s(pin, "revision")?))?;
            let pinned = root_of(&component)?;
            ensure!(load_manifest(&tx,p,pinned)?["component"]["lockImports"]!=true,
                "This component requires a managed import operation");
            ensure!(
                component["model"]["ui"]["source"]["component"] == true,
                "Library pin must reference a published source component"
            );
            if let Some(root) = pin.get("rootHash") {
                ensure!(
                    root == pinned,
                    "Pinned library hash differs from the saved revision"
                );
            }
            if let Some(dir) = pin.get("into") {
                valid_path(dir.as_str().context("Expected pin destination")?)?;
            }
            pin["rootHash"] = json!(pinned);
        }
    }
    if let Some(t) = &template {
        for f in t["files"]
            .as_array()
            .context("Invalid source template files")?
        {
            let mut op = f.clone();
            op["op"] = json!("put");
            apply(&tx, p, i, "", &mut m, &mut tree, &op)?;
        }
    }
    // New section studies consume the canonical project shell. Its exact
    // current revision and complete imported tree become part of this snapshot.
    if a["template"]=="shared-screen" {
        let shell_id:String=tx.query_row(
            "SELECT id FROM architecture_entities WHERE project_id=? AND archived=0 AND json_extract(model_json,'$.ui.key')='component.architect.shell'",
            [p],|row|row.get(0)).optional()?.context("Create the project's shared-shell prototype before creating a shared-screen")?;
        let shell=selected(&tx,p,&shell_id,None)?;
        let contract=load_manifest(&tx,p,root_of(&shell)?)?;
        ensure!(contract["component"]["module"]=="ui/SharedShell.tsx" &&
            contract["component"]["export"]=="SharedShell" &&
            contract["component"]["lockImports"]==true,
            "The canonical shell does not expose the shared-screen contract");
        apply(&tx,p,i,"",&mut m,&mut tree,&json!({
            "op":"import","fromId":shell_id,"fromRevision":s(&shell,"revision")?,
            "into":"shared/shell","locked":true,"updatePolicy":"follow"}))?;
    }
    if let Some((layout_id,layout_revision,master))=&layout {
        apply(&tx,p,i,"",&mut m,&mut tree,&json!({
            "op":"import","fromId":layout_id,"fromRevision":layout_revision,
            "into":"shared/layout","locked":true,"updatePolicy":"follow"}))?;
        if a["template"]=="shared-screen" {
            // Local demo content only. Both the shell and layout are managed
            // imports; later authoring replaces this file, not shared files.
            let demo=if *master {include_str!("../../templates/layout-master-detail/main.tsx")}
                else {include_str!("../../templates/layout-patterns/main.tsx")};
            let mut local=demo.lines().filter(|l|!l.starts_with("import {createRoot}")&&!l.starts_with("createRoot("))
                .collect::<Vec<_>>().join("\n").replace("./ui/","../shared/layout/ui/")
                .replace("./styles/specimen.css","./layout-specimen.css");
            if *master{local=local.replace("function App()","function LayoutDemo()");}
            local.push_str("\nimport type {ShellOverrides} from '../shared/shell/ui/SharedShell.js';\nexport const screenTitle='Section study';\nexport const screenTabs=[{id:'main',label:'Main',icon:'map' as const}];\nexport const overrides:ShellOverrides={};\nexport function Screen(){return <LayoutDemo/>;}\n");
            let specimen=include_str!("../../templates/layout-master-detail/styles/specimen.css");
            let styles=specimen.find(".demo-actions").map(|offset|&specimen[offset..]).context("Missing layout specimen styles")?;
            apply(&tx,p,i,"",&mut m,&mut tree,&json!({"op":"put","path":"src/screen.tsx","text":local}))?;
            apply(&tx,p,i,"",&mut m,&mut tree,&json!({"op":"put","path":"src/layout-specimen.css","text":styles}))?;
        }
    }
    if let Some(ops) = a.get("operations") {
        for op in ops.as_array().context("Expected source edit array")? {
            apply(
                &tx,
                p,
                i,
                revision.as_str().unwrap_or(""),
                &mut m,
                &mut tree,
                op,
            )?;
        }
    }
    let spatial_key=spatial_contract::owner_key(&tx,p,&m,&tree)?;
    let root = save_tree(&tx, p, &m, &tree)?;
    let src = source_ref(&m, &root);
    let name = a["name"]
        .as_str()
        .or_else(|| original.as_ref().and_then(|o| o["name"].as_str()))
        .or_else(|| template.as_ref().and_then(|t| t["name"].as_str()))
        .unwrap_or("Untitled prototype");
    ensure!(
        !name.trim().is_empty() && name.len() <= 256,
        "Invalid prototype name"
    );
    let default_key = if let Some(key)=&spatial_key { key.clone() } else if a["template"]=="shared-shell" {
        "component.architect.shell".to_owned()
    } else if a["template"]=="layout-master-detail" {
        "layout.master-detail".to_owned()
    } else {
        format!("{}.{}",if m.get("component").is_some() {"component"} else {"prototype"},i)
    };
    let key = a["key"]
        .as_str()
        .or_else(|| {
            original
                .as_ref()
                .and_then(|o| o["model"]["ui"]["key"].as_str())
        })
        .unwrap_or(&default_key);
    ensure!(
        !key.is_empty()
            && key.len() <= 128
            && key
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"._-".contains(&c)),
        "Invalid canonical key"
    );
    ensure!(spatial_key.as_deref().is_none_or(|v|v==key),"Spatial layout key must match its contract");
    ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=? AND id<>? AND json_extract(model_json,'$.ui.key')=?)",params![p,i,key],|r|r.get::<_,bool>(0))?,"Canonical key already used");
    let mut model = if let Some(old) = &original {
        old["model"].clone()
    } else {
        validate_ui(
            &json!({"ui":{"key":key,"subtype":"Prototype","provenance":"Declared","nodes":[]}}),
        )?
    };
    model["ui"]["key"] = json!(key);
    model["ui"]["source"] = src.clone();
    let sync = a["syncConsumers"].as_bool().unwrap_or(m["component"]["autoUpdateConsumers"] == true);
    ensure!(!sync || m["component"].is_object(), "Only a published library component can update dependent designs");
    // A synchronization-only request must not manufacture a new library revision.
    let sync_only = sync && original.as_ref().is_some_and(|old| {
        old["model"] == model && old["name"] == name
    });
    if original.is_some() && !sync_only {
        ensure!(tx.execute(&format!("UPDATE architecture_entities SET name=?,model_json=?,revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=? AND revision=? AND archived=0"),params![name,model.to_string(),p,i,rev(a)?])?==1,"Prototype changed during save");
    } else if original.is_none() {
        tx.execute(&format!("INSERT INTO architecture_entities(id,project_id,name,kind,status,description,updated_at,model_json) VALUES(?,?,?,'UI pattern','Planned','',{NOW},?)"),params![i,p,name,model.to_string()])?;
    }
    let saved = if sync_only {
        original.clone().context("Missing library revision")?
    } else {
        snapshot_record(&tx,p,i,"entity",if original.is_some() {"architecture.entity.updated"} else {"architecture.entity.created"})?
    };
    let updated_consumers = if sync { library_sync::propagate(&tx,p,&saved)? } else { Vec::new() };
    let changes = before
        .keys()
        .chain(tree.keys())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .filter(|k| tree.get(*k) != before.get(*k))
        .filter(|k| acquisition.is_none() || !k.starts_with(".acquired/"))
        .collect::<Vec<_>>();
    let mut receipt = json!({"id":i,"projectId":p,"revision":saved["revision"],"saved":true,"source":src,"changedCount":changes.len(),"changedPaths":changes.iter().take(12).collect::<Vec<_>>()});
    if sync {
        receipt["updatedConsumers"] = json!(updated_consumers);
        receipt["updatedConsumerCount"] = json!(updated_consumers.len());
    }
    if let Some((_,summary))=acquisition {
        receipt["acquisition"]=summary;
    }
    let pruned=retention::prune(&tx,p)?;
    if pruned>0 {receipt["prunedSourceRevisions"]=json!(pruned);}
    if !context::fits(&receipt, b)? {
        receipt.as_object_mut().unwrap().remove("changedPaths");
    }
    context::bounded(receipt.clone(), b)?;
    tx.execute(
        "INSERT INTO source_requests VALUES(?,?,?,?,?)",
        params![p, i, request, fingerprint, receipt.to_string()],
    )?;
    // Janitor also applies source retention to pre-existing workspaces.
    delete_unused_blobs(&tx,p)?;
    tx.commit()?;
    Ok(receipt)
}
fn collect_unused(c: &Connection, p: &str) -> Result<()> {
    c.execute("DELETE FROM source_roots WHERE project_id=?1 AND root NOT IN
        (SELECT json_extract(snapshot,'$.model.ui.source.rootHash') FROM architecture_history WHERE project_id=?1 AND entity_type='entity' AND json_type(snapshot,'$.model.ui.source.rootHash')='text'
         UNION SELECT json_extract(payload,'$.rootHash') FROM content_block_versions WHERE project_id=?1 AND kind='interactive' AND schema_version=1 AND json_type(payload,'$.rootHash')='text')",[p])?;
    delete_unused_blobs(c,p)
}
fn purge(c: &mut Connection, p: &str, a: &Value) -> Result<Value> {
    let i = id(a, "id")?;
    let expected = rev(a)?;
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let old = entity(&tx, p, i)?;
    root_of(&old)?;
    ensure!(
        (old["archived"] == true || a["confirm"] == true)
            && s(&old, "revision")? == expected.to_string(),
        "Confirm permanent deletion of the exact source revision"
    );
    ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_edges WHERE project_id=?1 AND (from_id=?2 OR (target_kind='entity' AND target_id=?2)))",params![p,i],|r|r.get::<_,bool>(0))?,"A saved relationship still references this prototype");
    ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_history h,json_each(h.snapshot,'$.model.ui.alternatives') a WHERE h.project_id=?1 AND h.id<>?2 AND json_extract(a.value,'$.entityId')=?2)",params![p,i],|r|r.get::<_,bool>(0))?,"A study still references a revision of this prototype");
    tx.execute(
        "DELETE FROM architecture_history WHERE project_id=? AND entity_type='entity' AND id=?",
        params![p, i],
    )?;
    tx.execute(
        "DELETE FROM source_uploads WHERE project_id=? AND entity_id=?",
        params![p, i],
    )?;
    tx.execute(
        "DELETE FROM architecture_entities WHERE project_id=? AND id=?",
        params![p, i],
    )?;
    collect_unused(&tx, p)?;
    tx.execute(
        "INSERT OR IGNORE INTO source_runtime_cleanup VALUES(?,?)",
        params![p, i],
    )?;
    log(
        &tx,
        p,
        i,
        "architecture.entity.purged",
        &(expected + 1).to_string(),
    )?;
    tx.commit()?;
    Ok(json!({"id":i,"projectId":p,"purged":true}))
}
