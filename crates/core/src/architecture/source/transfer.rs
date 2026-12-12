use super::*;

// A source-backed project transfer is self-contained even when optional raster
// evidence is excluded. Library imports already hold immutable source copies.
pub(crate) fn validate_package(c: &Connection, p: &str) -> Result<()> {
    ensure!(!c.query_row("SELECT EXISTS(SELECT 1 FROM source_blobs b WHERE b.project_id=?1 AND NOT EXISTS(SELECT 1 FROM source_files f WHERE f.project_id=?1 AND f.hash=b.hash))",[p],|r|r.get::<_,bool>(0))?,"Unreferenced portable source content");
    let schema:i64=c.query_row("PRAGMA user_version",[],|row|row.get(0))?;
    // Subtract each set of owners once. A correlated lookup would parse the
    // same revision history again for every root in the project.
    let blocks = if schema >= 22 {
        "EXCEPT SELECT json_extract(payload,'$.rootHash') FROM content_block_versions
         WHERE project_id=?1 AND kind='interactive' AND schema_version=1"
    } else {
        ""
    };
    let unreferenced = format!(
        "SELECT EXISTS(
            SELECT root FROM source_roots WHERE project_id=?1
            EXCEPT SELECT json_extract(snapshot,'$.model.ui.source.rootHash')
                   FROM architecture_history WHERE project_id=?1 AND entity_type='entity'
            {blocks}
        )"
    );
    ensure!(
        !c.query_row(&unreferenced, [p], |r| r.get::<_, bool>(0))?,
        "Unreferenced portable source tree"
    );
    let mut blobs = c.prepare("SELECT hash,bytes FROM source_blobs WHERE project_id=?")?;
    let mut rs = blobs.query([p])?;
    while let Some(r) = rs.next()? {
        let hash: String = r.get(0)?;
        let bytes = r.get_ref(1)?.as_blob()?;
        ensure!(
            bytes.len() <= file_limit() && digest(bytes) == hash,
            "Invalid portable source blob checksum or size"
        );
    }
    let mut roots = c.prepare("SELECT root,manifest FROM source_roots WHERE project_id=?")?;
    let mut rs = roots.query([p])?;
    while let Some(r) = rs.next()? {
        let root: String = r.get(0)?;
        let m: Value = serde_json::from_str(&r.get::<_, String>(1)?)?;
        let tree = read_tree(c, p, &root)?;
        validate_tree(&tree, &m)?;
        ensure!(
            root == tree_digest(&m, &tree)?,
            "Portable source tree checksum mismatch"
        );
    }
    ensure!(!c.query_row("SELECT EXISTS(SELECT 1 FROM source_files f LEFT JOIN source_blobs b ON f.project_id=b.project_id AND f.hash=b.hash WHERE f.project_id=? AND (b.hash IS NULL OR length(b.bytes)<>f.size))",[p],|r|r.get::<_,bool>(0))?,"Incomplete portable source file");
    // A shared tree can still have an owner when another reference is broken.
    // Check each pointer against the verified trees in this project.
    let mut references = vec![
        "SELECT json_extract(model_json,'$.ui.source') FROM architecture_entities WHERE project_id=? AND json_type(model_json,'$.ui.source') IS NOT NULL",
        "SELECT json_extract(snapshot,'$.model.ui.source') FROM architecture_history WHERE project_id=? AND json_type(snapshot,'$.model.ui.source') IS NOT NULL"
    ];
    if schema >= 22 {
        references.push("SELECT payload FROM content_block_versions
            WHERE project_id=? AND kind='interactive' AND schema_version=1");
    }
    for sql in references {
        let mut st = c.prepare(sql)?;
        let mut rows = st.query([p])?;
        while let Some(row) = rows.next()? {
            let pointer: Value = serde_json::from_str(row.get_ref(0)?.as_str()?)?;
            let root = s(&pointer, "rootHash")?;
            ensure!(
                source_ref(&load_manifest(c, p, root)?, root) == pointer,
                "Invalid portable source reference"
            );
        }
    }
    Ok(())
}

pub(crate) fn rebuild_anchors(c: &Connection, p: &str) -> Result<()> {
    let mut st = c.prepare("SELECT DISTINCT path,hash FROM source_files WHERE project_id=?")?;
    let mut rows = st.query([p])?;
    while let Some(r) = rows.next()? {
        anchors::index(c, p, &r.get::<_, String>(0)?, &r.get::<_, String>(1)?)?;
    }
    Ok(())
}
pub(crate) fn export_catalogue<'a>(
    c: &Connection,
    p: &str,
    records: impl Iterator<Item = &'a Value>,
) -> Result<Value> {
    let roots = records
        .filter_map(|v| {
            v["model"]["ui"]["source"]["rootHash"]
                .as_str()
                .map(str::to_owned)
        })
        .collect::<BTreeSet<_>>();
    let mut trees = BTreeMap::new();
    let mut hashes = BTreeSet::new();
    for root in roots {
        let files = read_tree(c, p, &root)?;
        for item in files.values() {
            hashes.insert(s(item, "hash")?.to_owned());
        }
        trees.insert(
            root.clone(),
            json!({"manifest":load_manifest(c,p,&root)?,"files":files}),
        );
    }
    let mut blobs = BTreeMap::new();
    let mut bytes = 0usize;
    for hash in hashes {
        let data = blob(c, p, &hash)?;
        bytes += data.len();
        ensure!(
            bytes <= 32 * 1024 * 1024,
            "Source exceeds catalogue transfer size; use portable project export"
        );
        blobs.insert(hash, ui_assets::encode(&data));
    }
    Ok(json!({"trees":trees,"blobs":blobs}))
}
pub(crate) fn import_catalogue(
    c: &Connection,
    p: &str,
    data: &Value,
    required: &BTreeSet<String>,
) -> Result<()> {
    if data.is_null() {
        ensure!(required.is_empty(), "Catalogue omits executable source");
        return Ok(());
    }
    let trees = data["trees"]
        .as_object()
        .context("Expected catalogue source trees")?;
    ensure!(
        trees.keys().collect::<BTreeSet<_>>() == required.iter().collect(),
        "Catalogue source revision set mismatch"
    );
    let blobs = data["blobs"]
        .as_object()
        .context("Expected catalogue source blobs")?;
    let mut used = BTreeSet::new();
    for (root, v) in trees {
        let files: Tree = serde_json::from_value(v["files"].clone())?;
        let m = &v["manifest"];
        validate_tree(&files, m)?;
        ensure!(
            tree_digest(m, &files)? == *root,
            "Catalogue source tree checksum mismatch"
        );
        for item in files.values() {
            let hash = s(item, "hash")?;
            let hex = blobs
                .get(hash)
                .and_then(Value::as_str)
                .context("Catalogue source file missing")?;
            ensure!(
                hex.len() / 2 == item["size"].as_u64().unwrap() as usize,
                "Catalogue source file size mismatch"
            );
            if used.insert(hash.to_owned()) {
                let bytes = decode_hex(hex)?;
                ensure!(digest(&bytes) == hash, "Catalogue source checksum mismatch");
                c.execute(
                    "INSERT OR IGNORE INTO source_blobs VALUES(?,?,?)",
                    params![p, hash, bytes],
                )?;
            }
        }
        save_tree(c, p, m, &files)?;
    }
    ensure!(
        blobs.len() == used.len(),
        "Unreferenced catalogue source data"
    );
    Ok(())
}
pub(crate) fn export_json(c: &Connection, p: &str, out: &mut impl Write) -> Result<()> {
    write!(out, ",\"prototypeSource\":{{\"trees\":{{")?;
    let mut st =
        c.prepare("SELECT root,manifest FROM source_roots WHERE project_id=? ORDER BY root")?;
    let mut rows = st.query([p])?;
    let mut first = true;
    while let Some(r) = rows.next()? {
        if !first {
            write!(out, ",")?;
        }
        first = false;
        let root: String = r.get(0)?;
        serde_json::to_writer(&mut *out, &root)?;
        write!(out, ":")?;
        serde_json::to_writer(
            &mut *out,
            &json!({"manifest":serde_json::from_str::<Value>(&r.get::<_,String>(1)?)?,"files":read_tree(c,p,&root)?}),
        )?;
    }
    write!(out, "}},\"blobs\":{{")?;
    let mut st =
        c.prepare("SELECT hash,bytes FROM source_blobs WHERE project_id=? ORDER BY hash")?;
    let mut rows = st.query([p])?;
    let mut first = true;
    while let Some(r) = rows.next()? {
        if !first {
            write!(out, ",")?;
        }
        first = false;
        serde_json::to_writer(&mut *out, &r.get::<_, String>(0)?)?;
        write!(out, ":\"")?;
        for chunk in r.get_ref(1)?.as_blob()?.chunks(32768) {
            out.write_all(ui_assets::encode(chunk).as_bytes())?;
        }
        write!(out, "\"")?;
    }
    write!(out, "}}}}")?;
    Ok(())
}
