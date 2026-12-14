use super::*;
fn project(c: &mut Connection) -> String {
    crate::dispatch(c, "project.create", &json!({"name":"Source fixture"})).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned()
}
fn uuid() -> String {
    Uuid::new_v4().to_string()
}
fn create(p: &str, i: &str, text: &str) -> Value {
    json!({"projectId":p,"id":i,"requestId":uuid(),"revision":null,"name":"Component preview",
        "manifest":{"kind":"web-module","entry":"src/app.tsx","dependencies":{"react":"19.1.1"}},
        "operations":[{"op":"put","path":"src/app.tsx","text":text},{"op":"put","path":"logo.bin","hex":"000aff"}]})
}
fn call(c: &mut Connection, op: &str, a: Value) -> Result<Value> {
    crate::dispatch(c, &format!("architecture.prototype.source.{op}"), &a)
}
fn count(c: &Connection, table: &str) -> usize {
    c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[test]
fn edits_are_atomic_scoped_idempotent_and_replayable() {
    let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
    let p = project(&mut c);
    let q = project(&mut c);
    let i = uuid();
    let code = "export const App=()=> <button data-architect-id=\"selector\">🌊</button>;";
    let first = create(&p, &i, code);
    let saved = call(&mut c, "edit", first.clone()).unwrap();
    assert_eq!(saved["revision"], "1");
    assert_eq!(call(&mut c, "edit", first.clone()).unwrap(), saved);
    let mut invalid = first.clone();
    invalid["operations"][0]["text"] = json!("changed");
    assert!(call(&mut c, "edit", invalid).is_err());
    let hash = digest(code.as_bytes());
    let start = code.find("🌊").unwrap();
    let mut edit = json!({"projectId":p,"id":i,"revision":"1","requestId":uuid(),"operations":[
        {"op":"patch","path":"src/app.tsx","expectedHash":hash,"startByte":start,"endByte":start+4,"text":"Changed"},
        {"op":"put","path":"src/../escape","text":"absent"}]});
    assert!(call(&mut c, "edit", edit.clone()).is_err());
    let read = json!({"projectId":p,"id":i,"revision":"1","path":"src/app.tsx"});
    assert_eq!(call(&mut c, "read", read.clone()).unwrap()["text"], code);
    edit["operations"].as_array_mut().unwrap().pop();
    assert_eq!(call(&mut c, "edit", edit.clone()).unwrap()["revision"], "2");
    edit["requestId"] = json!(uuid());
    assert!(call(&mut c, "edit", edit).is_err());
    let old = call(&mut c, "read", read.clone()).unwrap();
    assert_eq!(old["text"], code);
    let foreign = json!({"projectId":q,"id":i,"revision":"1","path":"src/app.tsx"});
    assert!(call(&mut c, "read", foreign).is_err());
    let reference = format!("architect:element/{i}/selector?r=1&i=row%201");
    let selection = call(
        &mut c,
        "resolve",
        json!({"projectId":p,"reference":reference}),
    )
    .unwrap();
    assert_eq!(selection["status"], "historical");
    assert_eq!(selection["currentStatus"], "present");
    assert_eq!(selection["instance"], "row 1");
    assert_eq!(selection["path"], "src/app.tsx");
    assert_eq!(
        &code[selection["startByte"].as_u64().unwrap() as usize
            ..selection["endByte"].as_u64().unwrap() as usize],
        "<button data-architect-id=\"selector\">"
    );
    assert!(call(
        &mut c,
        "resolve",
        json!({"projectId":q,"reference":reference})
    )
    .is_err());
    assert_eq!(count(&c, "source_blobs"), 3);
    let restored = call(
        &mut c,
        "edit",
        json!({"projectId":p,"id":i,"revision":"2","requestId":uuid(),"restoreRevision":"1"}),
    )
    .unwrap();
    assert_eq!(restored["source"]["rootHash"], saved["source"]["rootHash"]);
    assert_eq!(count(&c, "source_roots"), 2);
    assert!(crate::dispatch(&mut c, "architecture.shared.prototype.source.edit", &first).is_err());
    let mut legacy = entity(&c, &p, &i).unwrap();
    legacy["model"]["ui"]
        .as_object_mut()
        .unwrap()
        .remove("source");
    assert!(save_entity(&mut c, &p, &legacy).is_err());
    for name in [
        "C:/x",
        "a\\b",
        "/x",
        "x/",
        "COM1.txt",
        "..",
        "a/../b",
        "x.",
        "x%2fother",
        "x:<ads>",
        "a/CONOUT$",
        "\\\\unc",
        "dir/\u{1}",
    ] {
        assert!(valid_path(name).is_err(), "{name}");
    }
}

#[test]
fn legacy_html_offsets_are_rebuilt_for_existing_and_historical_designs() -> Result<()> {
    let mut c = init(Connection::open_in_memory()?)?;
    let p = project(&mut c);
    let i = uuid();
    let page = r#"<script>const sample='</script-card><button data-architect-id="copy">Demo</button><textarea>';</script><button data-architect-id="copy">Copy</button><button data-architect-id="save">Record</button>"#;
    let second = format!("<h1>Invoice 📇</h1>{page}");
    for (revision, text) in [(Value::Null, page), (json!("1"), second.as_str())] {
        let hash = digest(text.as_bytes());
        let mut edit = json!({"projectId":p,"id":i,"requestId":uuid(),"revision":revision,
            "operations":[{"op":"put","path":"index.html","text":text}]});
        if revision.is_null() {
            edit["manifest"] = json!({"kind":"web-static","entry":"index.html"});
        } else {
            edit["operations"][0]["expectedHash"] = json!(digest(page.as_bytes()));
        }
        call(&mut c, "edit", edit)?;
        // Old scanners indexed the example button and missed both live controls.
        let start = text.find("<button").unwrap();
        let end = start + text[start..].find('>').unwrap() + 1;
        assert_eq!(c.execute(
            "UPDATE source_anchor_cache SET dialect='html',anchors=? WHERE project_id=? AND hash=?",
            params![json!([["copy",start,end]]).to_string(),p,hash],
        )?, 1);
    }
    let resolve = |c: &mut Connection, anchor: &str, rev: &str| {
        call(c, "resolve", json!({"projectId":p,"reference":format!("architect:element/{i}/{anchor}?r={rev}")}))
    };
    let old = resolve(&mut c, "save", "1")?;
    assert_eq!(old["status"], "historical");
    assert_eq!(old["currentStatus"], "present");
    assert_eq!(old["startByte"], page.rfind("<button").unwrap());
    let now = resolve(&mut c, "copy", "2")?;
    assert_eq!(now["status"], "resolved");
    assert_eq!(
        now["startByte"],
        second.find("</script>").unwrap() + "</script>".len()
    );
    assert_eq!(now["hash"], digest(second.as_bytes()));
    let changes = c.total_changes();
    assert_eq!(resolve(&mut c, "copy", "2")?, now);
    assert_eq!(resolve(&mut c, "save", "1")?, old);
    assert_eq!(c.total_changes(), changes);
    assert_eq!(count(&c, "source_roots"), 2);
    Ok(())
}

#[test]
fn pages_validate_boundaries_and_disambiguate_only_real_anchors() {
    let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
    let p = project(&mut c);
    let i = uuid();
    let text=format!("<!-- <b data-architect-id='selector'> --><script>let x=\"<a data-architect-id='selector'>\";</script><button data-architect-id='selector'>A</button><button data-architect-id='twice'>B</button><div data-architect-id='twice'></div>{}","🌊\\\" ".repeat(1200));
    let first = json!({"projectId":p,"id":i,"requestId":uuid(),"revision":null,"manifest":{"kind":"web-static","entry":"index.html","anchors":[{"id":"scene","path":"index.html","match":"<script>let x="}]},"operations":[{"op":"put","path":"index.html","text":text}]});
    call(&mut c, "edit", first).unwrap();
    for (id, kind) in [
        ("selector", "resolved"),
        ("twice", "ambiguous"),
        ("scene", "resolved"),
        ("missing", "unmapped"),
    ] {
        let r = call(
            &mut c,
            "resolve",
            json!({"projectId":p,"reference":format!("architect:element/{i}/{id}?r=1")}),
        )
        .unwrap();
        assert_eq!(r["status"], kind);
    }
    let mut offset = 0;
    let mut result = String::new();
    loop {
        let page=crate::dispatch(&mut c,"architecture.shared.prototype.source.read",&json!({"projectId":p,"id":i,"revision":"1","path":"index.html","budgetBytes":800,"offset":offset})).unwrap();
        assert!(context::fits(&page, 800).unwrap());
        result.push_str(page["text"].as_str().unwrap());
        if let Some(next) = page["nextOffset"].as_u64() {
            assert!(next > offset);
            offset = next;
        } else {
            break;
        }
    }
    assert_eq!(result, text);
}

#[test]
fn source_owners_include_interactive_history_only_in_the_same_project() -> Result<()> {
    // The first source schema has no content_block_versions table.
    let legacy = crate::init_to_version(Connection::open_in_memory()?, 21)?;
    validate_package(&legacy, &uuid())?;
    let mut c = init(Connection::open_in_memory()?)?;
    let p = project(&mut c);
    let other = project(&mut c);
    let block = uuid();
    let payload = json!({"manifest":{"kind":"web-static","entry":"index.html"},
        "operations":[{"op":"put","path":"index.html","text":"<p>First</p>"}]});
    let mut note = json!({"projectId":p,"id":uuid(),"kind":"Note","title":"Inspection",
        "summary":"","body":"Plan","provenance":"Declared","visibility":"AI",
        "blockEdits":[{"op":"put","id":block,"kind":"interactive","title":"Plan","summary":"","payload":payload}]});
    let saved = crate::dispatch(&mut c, "note.save", &note)?;
    note["revision"] = saved["revision"].clone();
    note["body"] = saved["body"].clone();
    note["blockEdits"] = json!([{"op":"editSource","id":block,"blockRevision":"1",
        "operations":[{"op":"put","path":"index.html","text":"<p>Second</p>"}]}]);
    crate::dispatch(&mut c, "note.save", &note)?;
    assert_eq!(count(&c, "source_roots"), 2);
    validate_package(&c, &p)?;

    // Identical content belonging to another project cannot justify an orphan.
    edit_owned_tree(&c, &other, &uuid(), None, &payload)?;
    let issue = validate_package(&c, &other).unwrap_err();
    assert_eq!(issue.to_string(), "Unreferenced portable source tree");
    validate_package(&c, &p)?;

    // Sharing a tree keeps it owned even if one of its historical references breaks.
    let sibling = json!({"projectId":p,"id":uuid(),"kind":"Note","title":"Second visit",
        "summary":"","body":"Plan","provenance":"Declared","visibility":"AI",
        "blockEdits":[{"op":"put","id":uuid(),"kind":"interactive","title":"Plan","summary":"","payload":payload}]});
    crate::dispatch(&mut c, "note.save", &sibling)?;
    validate_package(&c, &p)?;
    assert_eq!(c.execute(
        "UPDATE content_block_versions SET payload=json_set(payload,'$.rootHash',?1)
         WHERE project_id=?2 AND block_id=?3 AND revision=1",
        params!["0".repeat(64), p, block],
    )?, 1);
    assert!(validate_package(&c, &p).is_err());
    Ok(())
}

#[test]
fn backups_reject_damaged_lab_history_before_publication() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut c = init(Connection::open_in_memory()?)?;
    let unrelated = project(&mut c);
    let p = project(&mut c);
    let id = uuid();
    let old = "export const title = 'Coast';";
    let new = "export const title = 'Forest';";
    call(&mut c, "edit", create(&p, &id, old))?;
    call(&mut c, "edit", json!({"projectId":p,"id":id,"revision":"1","requestId":uuid(),
        "operations":[{"op":"put","path":"src/app.tsx","text":new}]}))?;
    let clean = dir.path().join("clean.sqlite");
    let broken = dir.path().join("broken.sqlite");
    let target = dir.path().join("retry.sqlite");
    backup::create(&c, &clean)?;
    assert_eq!(backup::inspect_workspace(&clean)?, backup::inspect(&clean)?);
    let hash = digest(old.as_bytes());
    let damage = |db: &Connection| -> Result<()> {
        assert_eq!(db.execute("UPDATE source_blobs SET bytes=? WHERE project_id=? AND hash=?",
            params![old.replace("Coast","Toast").as_bytes(),p,hash])?, 1);
        Ok(())
    };
    fs::copy(&clean, &broken)?;
    damage(&Connection::open(&broken)?)?;
    damage(&c)?;
    let read = |revision: &str| json!({"projectId":p,"id":id,"revision":revision,"path":"src/app.tsx"});
    assert_eq!(call(&mut c, "read", read("2"))?["text"], new);
    project_package::export(&c, &unrelated, &dir.path().join("other.sqlite"), false)?;
    assert!(backup::create(&c, &target).is_err());
    assert!(!target.exists());
    assert!(backup::inspect(&broken).is_err());
    let info = backup::inspect_workspace(&broken)?;
    assert_eq!(info["verified"], false);
    assert!(info["sourceIssue"].is_string());
    assert!(info.get("imageIssue").is_none());
    assert!(backup::restore(&broken, &target).is_err());
    assert!(!target.exists());
    backup::restore(&clean, &target)?;
    let mut reopened = open(&target)?;
    assert_eq!(call(&mut reopened, "read", read("1"))?["text"], old);
    assert_eq!(call(&mut reopened, "read", read("2"))?["text"], new);
    Ok(())
}

#[test]
fn chunks_pins_backups_transport_and_purge_leave_no_orphans() {
    let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
    let p = project(&mut c);
    let lib = uuid();
    let child = uuid();
    let token = uuid();
    let content = vec![0xab; 80_000];
    let hash = digest(&content);
    let chunk = |offset: usize| json!({"projectId":p,"id":lib,"revision":null,"upload":{"uploadId":token,"totalBytes":content.len(),"hash":hash,"offset":offset,"hex":ui_assets::encode(&content[offset..offset+40_000])}});
    call(&mut c, "edit", chunk(0)).unwrap();
    assert_eq!(call(&mut c, "edit", chunk(0)).unwrap()["nextOffset"], 40000);
    let scratch = tempfile::tempdir().unwrap();
    let backup = scratch.path().join("workspace.sqlite");
    backup::create(&c, &backup).unwrap();
    let (copy, _) = backup::verified(&backup).unwrap();
    assert_eq!(count(&copy, "source_uploads"), 0);
    call(&mut c, "edit", chunk(40_000)).unwrap();
    let mut a = create(&p, &lib, "export const App=()=>null;");
    a["manifest"]["component"] = json!({"props":[],"variants":[],"events":[]});
    a["operations"]
        .as_array_mut()
        .unwrap()
        .push(json!({"op":"put","path":"tone.bin","uploadId":token}));
    call(&mut c, "edit", a).unwrap();
    assert_eq!(count(&c, "source_uploads"), 0);
    let mut use_it = create(&p, &child, "export const App=()=>null;");
    use_it["operations"]
        .as_array_mut()
        .unwrap()
        .push(json!({"op":"import","into":"vendor/shared","fromId":lib,"fromRevision":"1"}));
    call(&mut c, "edit", use_it).unwrap();
    let bytes=call(&mut c,"read",json!({"projectId":p,"id":child,"path":"vendor/shared/tone.bin","limit":19,"encoding":"hex"})).unwrap();
    assert_eq!(bytes["hex"], "ab".repeat(19));
    call(
        &mut c,
        "purge",
        json!({"projectId":p,"id":lib,"revision":"1","confirm":true}),
    )
    .unwrap();
    assert!(call(&mut c, "read", json!({"projectId":p,"id":lib})).is_err());
    assert!(call(&mut c, "edit", create(&p, &lib, "new")).is_err());
    let file = scratch.path().join("portable.sqlite");
    project_package::export(&c, &p, &file, false).unwrap();
    let mut dest = init(Connection::open_in_memory().unwrap()).unwrap();
    project_package::import(&mut dest, &file).unwrap();
    assert_eq!(call(&mut dest,"read",json!({"projectId":p,"id":child,"path":"vendor/shared/tone.bin","encoding":"hex","limit":19})).unwrap(),bytes);
    let archive = crate::dispatch(
        &mut dest,
        "architecture.archive",
        &json!({"projectId":p,"id":child,"revision":"1"}),
    )
    .unwrap();
    assert!(call(
        &mut dest,
        "read",
        json!({"projectId":p,"id":child,"revision":"1"})
    )
    .is_err());
    call(
        &mut dest,
        "purge",
        json!({"projectId":p,"id":child,"revision":archive["revision"]}),
    )
    .unwrap();
    for table in [
        "source_blobs",
        "source_files",
        "source_roots",
        "source_anchor_cache",
        "source_uploads",
        "source_requests",
    ] {
        assert_eq!(count(&dest, table), 0, "{table}");
    }
}

#[test]
fn catalogue_and_backup_recover_exact_history_and_reject_tampering() {
    let scratch = tempfile::tempdir().unwrap();
    let mut c = open(&scratch.path().join("workspace.sqlite")).unwrap();
    let p = project(&mut c);
    let q = project(&mut c);
    let i = uuid();
    let code = "export const App=()=> <div data-architect-id=\"item\"/>;";
    let first = create(&p, &i, code);
    call(&mut c, "edit", first).unwrap();
    let update = json!({"projectId":p,"id":i,"revision":"1","requestId":uuid(),"operations":[{"op":"rename","path":"src/app.tsx","to":"src/moved.tsx"}],"manifest":{"kind":"web-module","entry":"src/moved.tsx","dependencies":{"react":"19.1.1"}}});
    call(&mut c, "edit", update).unwrap();
    let file = scratch.path().join("catalogue.json");
    super::super::ui_transfer::export_bundle(&c, &p, &json!({"path":file,"includeAssets":false}))
        .unwrap();
    let mut tamper: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    let hash = digest(code.as_bytes());
    tamper["prototypeSource"]["blobs"][&hash] = json!("abcd");
    let bad = scratch.path().join("invalid.json");
    fs::write(&bad, serde_json::to_vec(&tamper).unwrap()).unwrap();
    assert!(super::super::ui_transfer::import_bundle(&mut c, &q, &json!({"path":bad})).is_err());
    assert_eq!(
        super::super::ui_transfer::import_bundle(&mut c, &q, &json!({"path":file})).unwrap()
            ["imported"],
        1
    );
    let imported: String = c
        .query_row(
            "SELECT id FROM architecture_entities WHERE project_id=?",
            [&q],
            |r| r.get(0),
        )
        .unwrap();
    assert_ne!(i, imported);
    let historic = call(
        &mut c,
        "read",
        json!({"projectId":q,"id":imported,"revision":"1","path":"src/app.tsx"}),
    )
    .unwrap();
    assert_eq!(historic["text"], code);
    assert_eq!(historic["hash"], hash);
    let reference = format!("architect:element/{imported}/item?r=2");
    assert_eq!(
        call(
            &mut c,
            "resolve",
            json!({"projectId":q,"reference":reference})
        )
        .unwrap()["path"],
        "src/moved.tsx"
    );
    let snapshot = scratch.path().join("backup.sqlite");
    let recovered = scratch.path().join("recovered.sqlite");
    backup::create(&c, &snapshot).unwrap();
    drop(c);
    backup::restore(&snapshot, &recovered).unwrap();
    let mut reopened = open(&recovered).unwrap();
    assert_eq!(
        call(
            &mut reopened,
            "read",
            json!({"projectId":q,"id":imported,"revision":"1","path":"src/app.tsx"})
        )
        .unwrap(),
        historic
    );
}

#[test]
fn concurrent_editors_publish_one_complete_revision() {
    let scratch = tempfile::tempdir().unwrap();
    let db = scratch.path().join("concurrent.sqlite");
    let mut c = open(&db).unwrap();
    let p = project(&mut c);
    let i = uuid();
    call(&mut c, "edit", create(&p, &i, "export const App=()=>null;")).unwrap();
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
    let handles=["A","B"].map(|value|{
        let p=p.clone();let i=i.clone();let db=db.clone();let barrier=barrier.clone();
        std::thread::spawn(move||{
            let mut connection=open(&db).unwrap();barrier.wait();
            call(&mut connection,"edit",json!({"projectId":p,"id":i,"revision":"1","requestId":uuid(),"operations":[
                {"op":"put","path":"left.txt","text":value},{"op":"put","path":"right.txt","text":value}]}))
        })
    });
    let results = handles.map(|h| h.join().unwrap());
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    let left = call(
        &mut c,
        "read",
        json!({"projectId":p,"id":i,"path":"left.txt"}),
    )
    .unwrap();
    let right = call(
        &mut c,
        "read",
        json!({"projectId":p,"id":i,"path":"right.txt"}),
    )
    .unwrap();
    assert_eq!(left["text"], right["text"]);
    assert_eq!(left["revision"], "2");
}

#[test]
fn abandonment_and_cancel_reclaim_staging_without_deleting_source() {
    let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
    let p = project(&mut c);
    let i = uuid();
    call(&mut c, "edit", create(&p, &i, "export const App=()=>null;")).unwrap();
    let token = uuid();
    let stage = json!({"projectId":p,"id":i,"revision":"1","upload":{"uploadId":token,"offset":0,"totalBytes":2,"hash":digest(b"12"),"hex":"31"}});
    call(&mut c, "edit", stage.clone()).unwrap();
    call(
        &mut c,
        "edit",
        json!({"projectId":p,"id":i,"revision":"1","upload":{"uploadId":token,"cancel":true}}),
    )
    .unwrap();
    assert_eq!(count(&c, "source_uploads"), 0);
    call(&mut c, "edit", stage).unwrap();
    c.execute("UPDATE source_uploads SET touched=0", [])
        .unwrap();
    assert_eq!(
        crate::dispatch(&mut c, "prototype.source.clean", &json!({})).unwrap()["expiredChunks"],
        1
    );
    assert_eq!(count(&c, "source_uploads"), 0);
    assert_eq!(count(&c, "source_blobs"), 2);
}

#[test]
fn purge_cleanup_survives_restart_until_acknowledged() {
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("store.sqlite");
    let mut c = open(&file).unwrap();
    let p = project(&mut c);
    let i = uuid();
    call(&mut c, "edit", create(&p, &i, "export const App=()=>null;")).unwrap();
    call(
        &mut c,
        "purge",
        json!({"projectId":p,"id":i,"revision":"1","confirm":true}),
    )
    .unwrap();
    drop(c);
    let mut c = open(&file).unwrap();
    let jobs = crate::dispatch(&mut c, "prototype.source.clean", &json!({})).unwrap();
    assert_eq!(jobs["pending"], json!([{"projectId":p,"id":i}]));
    assert_eq!(
        crate::dispatch(
            &mut c,
            "prototype.source.cleaned",
            &json!({"projectId":uuid(),"id":i})
        )
        .unwrap()["acknowledged"],
        false
    );
    assert_eq!(
        crate::dispatch(
            &mut c,
            "prototype.source.cleaned",
            &json!({"projectId":p,"id":i})
        )
        .unwrap()["acknowledged"],
        true
    );
    assert_eq!(
        crate::dispatch(&mut c, "prototype.source.clean", &json!({})).unwrap()["pending"],
        json!([])
    );
}

#[test]
fn fixed_artboards_require_two_explicit_valid_dimensions() {
    let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
    let p = project(&mut c);
    let i = uuid();
    let mut req = create(&p, &i, "export const App=()=>null;");
    req["manifest"]["viewport"] = json!("fixed");
    for dimensions in [
        json!({}),
        json!({"width":850}),
        json!({"height":580}),
        json!({"width":0,"height":580}),
    ] {
        let mut invalid = req.clone();
        invalid["manifest"]
            .as_object_mut()
            .unwrap()
            .extend(dimensions.as_object().unwrap().clone());
        assert!(call(&mut c, "edit", invalid).is_err());
    }
    req["manifest"]["width"] = json!(850);
    req["manifest"]["height"] = json!(580);
    let saved = call(&mut c, "edit", req).unwrap();
    assert_eq!(saved["source"]["width"], 850);
    assert_eq!(saved["source"]["height"], 580);
}

#[test]
fn coordinated_library_updates_are_atomic_transitive_scoped_and_versioned() -> Result<()> {
    let mut c=init(Connection::open_in_memory()?)?;
    let p=project(&mut c);
    let other=project(&mut c);
    let lib=uuid();
    let direct=uuid();
    let nested=uuid();
    let leaf=uuid();
    let isolated=uuid();
    let mut publish=create(&p,&lib,"export const App=()=> 'first';");
    publish["manifest"]["component"]=json!({"module":"src/app.tsx","autoUpdateConsumers":true});
    call(&mut c,"edit",publish)?;
    let mut first=create(&p,&direct,"export const App=()=> 'local';");
    first["operations"].as_array_mut().unwrap().push(json!({"op":"import","fromId":lib,"fromRevision":"1","into":"shared/lib"}));
    call(&mut c,"edit",first)?;
    let mut middle=create(&p,&nested,"export const App=()=>null;");
    middle["manifest"]["component"]=json!({"module":"src/app.tsx"});
    middle["operations"].as_array_mut().unwrap().push(json!({"op":"import","fromId":lib,"fromRevision":"1","into":"kit/lib"}));
    call(&mut c,"edit",middle)?;
    let mut last=create(&p,&leaf,"export const App=()=>null;");
    last["operations"].as_array_mut().unwrap().push(json!({"op":"import","fromId":nested,"fromRevision":"1","into":"shared/middle"}));
    call(&mut c,"edit",last)?;
    call(&mut c,"edit",create(&other,&isolated,"export const App=()=>null;"))?;
    let update=json!({"projectId":p,"id":lib,"revision":"1","requestId":uuid(),"operations":[
        {"op":"put","path":"src/app.tsx","text":"export const App=()=> 'second';"},
        {"op":"remove","path":"logo.bin"},
        {"op":"put","path":"new.txt","text":"new"}]});
    let receipt=call(&mut c,"edit",update.clone())?;
    assert_eq!(receipt["updatedConsumerCount"],3);
    assert_eq!(call(&mut c,"edit",update)?,receipt);
    for id in [&direct,&nested,&leaf]{assert_eq!(entity(&c,&p,id)?["revision"],"2");}
    assert_eq!(entity(&c,&other,&isolated)?["revision"],"1");
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":direct,"path":"src/app.tsx"}))?["text"],"export const App=()=> 'local';");
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":leaf,"path":"shared/middle/kit/lib/src/app.tsx"}))?["text"],"export const App=()=> 'second';");
    assert!(call(&mut c,"read",json!({"projectId":p,"id":direct,"path":"shared/lib/logo.bin"})).is_err());
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":direct,"revision":"1","path":"shared/lib/src/app.tsx"}))?["text"],"export const App=()=> 'first';");
    // Disabling propagation leaves exact pins; an explicit synchronization
    // catches up without creating another library revision.
    let third=call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":"2","requestId":uuid(),"syncConsumers":false,"operations":[{"op":"put","path":"src/app.tsx","text":"export const App=()=> 'third';"}]}))?;
    assert_eq!(third["revision"],"3");
    assert_eq!(entity(&c,&p,&direct)?["revision"],"2");
    let manual=call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":"3","requestId":uuid(),"syncConsumers":true}))?;
    assert_eq!(manual["revision"],"3");
    assert_eq!(manual["updatedConsumerCount"],3);
    let repeat=call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":"3","requestId":uuid(),"syncConsumers":true}))?;
    assert_eq!(repeat["updatedConsumerCount"],0);
    // A consumer-local override in the imported namespace must not be lost.
    call(&mut c,"edit",json!({"projectId":p,"id":direct,"revision":"3","requestId":uuid(),"operations":[{"op":"put","path":"shared/lib/new.txt","text":"local override"}]}))?;
    let bad=call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":"3","requestId":uuid(),"operations":[{"op":"put","path":"new.txt","text":"fourth"}]}));
    assert!(bad.unwrap_err().to_string().contains("locally modified"));
    assert_eq!(entity(&c,&p,&lib)?["revision"],"3");
    assert_eq!(entity(&c,&p,&nested)?["revision"],"3");
    assert_eq!(entity(&c,&p,&leaf)?["revision"],"3");
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":direct,"path":"shared/lib/new.txt"}))?["text"],"local override");
    Ok(())
}

#[test]
fn source_retention_reclaims_unreferenced_revisions_and_preserves_baseline_pins_and_studies() -> Result<()> {
    let mut c=init(Connection::open_in_memory()?)?;
    let p=project(&mut c);
    let lib=uuid();
    let consumer=uuid();
    let study=uuid();
    let alternative=uuid();
    let mut first=create(&p,&lib,"export const App=()=> 'r1';");
    first["manifest"]["component"]=json!({"module":"src/app.tsx"});
    call(&mut c,"edit",first)?;
    call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":"1","requestId":uuid(),"operations":[{"op":"put","path":"src/app.tsx","text":"export const App=()=> 'r2';"}]}))?;
    let mut child=create(&p,&consumer,"export const App=()=>null;");
    child["operations"].as_array_mut().unwrap().push(json!({"op":"import","fromId":lib,"fromRevision":"2","into":"kit"}));
    call(&mut c,"edit",child)?;
    let r3=call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":"2","requestId":uuid(),"operations":[{"op":"put","path":"src/app.tsx","text":"export const App=()=> 'r3';"}]}))?;
    crate::dispatch(&mut c,"architecture.save",&json!({"projectId":p,"id":study,"name":"Pinned study","kind":"UI pattern","status":"Planned","description":"","revision":null,"model":{"ui":{"subtype":"Study","key":"study.retention","provenance":"Declared","alternatives":[{"id":alternative,"entityId":lib,"revision":"3","evaluation":"Keep this approved comparison"}],"chosenAlternative":alternative}}}))?;
    for rev in 3..26 {
        call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":rev.to_string(),"requestId":uuid(),"operations":[{"op":"put","path":"src/app.tsx","text":format!("export const App=()=> 'r{}';",rev+1)}]}))?;
    }
    for rev in ["1","2","3","7","26"] {
        assert!(call(&mut c,"read",json!({"projectId":p,"id":lib,"revision":rev,"path":"src/app.tsx"})).is_ok(),"{rev}");
    }
    assert!(call(&mut c,"read",json!({"projectId":p,"id":lib,"revision":"4","path":"src/app.tsx"})).is_err());
    let retained:i64=c.query_row("SELECT count(*) FROM architecture_history WHERE project_id=? AND id=? AND entity_type='entity'",params![p,lib],|r|r.get(0))?;
    assert_eq!(retained,23);
    assert_eq!(count(&c,"source_roots"),24); // 23 library snapshots plus the consumer
    assert_eq!(r3["source"]["rootHash"],historical_entity(&c,&p,&lib,"3")?["model"]["ui"]["source"]["rootHash"]);
    // Reproduce an old workspace with an excess unreferenced snapshot; the
    // existing Janitor operation must clean it independently of editing.
    let mut legacy=historical_entity(&c,&p,&lib,"1")?;
    legacy["revision"]=json!("4");
    c.execute("INSERT INTO architecture_history VALUES(?,'entity',?,4,?)",params![p,lib,legacy.to_string()])?;
    let result=crate::dispatch(&mut c,"prototype.source.clean",&json!({"projectId":p}))?;
    assert_eq!(result["prunedSourceRevisions"],1);
    assert_eq!(crate::dispatch(&mut c,"prototype.source.clean",&json!({"projectId":p}))?["prunedSourceRevisions"],0);
    transfer::validate_package(&c,&p)?;
    Ok(())
}


#[test]
fn managed_composition_protects_owner_and_keeps_pinned_and_local_content() -> Result<()> {
    let mut c=init(Connection::open_in_memory()?)?;
    let p=project(&mut c);
    let lib=uuid();
    let follow=uuid();
    let fixed=uuid();
    let original="export const App=()=> <button data-architect-id=\"shell-tabs\">Tabs one</button>;";
    let updated="export const App=()=> <button data-architect-id=\"shell-tabs\">Tabs two</button>;";
    let mut owner=create(&p,&lib,original);
    owner["manifest"]["component"]=json!({"module":"src/app.tsx","lockImports":true,"autoUpdateConsumers":true});
    call(&mut c,"edit",owner)?;
    for (id,policy) in [(&follow,"follow"),(&fixed,"pinned")]{
        let mut child=create(&p,id,"export const App=()=>null;");
        child["operations"].as_array_mut().unwrap().extend([
            json!({"op":"import","fromId":lib,"fromRevision":"1","into":"shared/shell","updatePolicy":policy}),
            json!({"op":"put","path":"src/overrides.ts","text":"export const tabHeight=44;"})
        ]);
        call(&mut c,"edit",child)?;
    }
    let read_file=|c:&mut Connection,id:&str,revision:&str,path:&str|call(c,"read",
        json!({"projectId":p,"id":id,"revision":revision,"path":path}));
    let imported=read_file(&mut c,&follow,"1","shared/shell/src/app.tsx")?;
    assert_eq!(imported["sourceOwner"]["id"],lib);
    assert_eq!(imported["sourceOwner"]["locked"],true);
    assert_eq!(imported["sourceOwner"]["revision"],"1");
    assert_eq!(read_file(&mut c,&follow,"1","src/overrides.ts")?["sourceOwner"]["locked"],false);
    let reference=format!("architect:element/{follow}/shell-tabs?r=1");
    let resolved=call(&mut c,"resolve",json!({"projectId":p,"reference":reference}))?;
    assert_eq!(resolved["sourceOwner"]["id"],lib);
    assert_eq!(resolved["sourceOwner"]["path"],"src/app.tsx");
    for op in [
        json!({"op":"put","path":"shared/shell/src/app.tsx","text":"bad"}),
        json!({"op":"put","path":"SHARED/SHELL/new.ts","text":"bad"}),
        json!({"op":"remove","path":"shared/shell/logo.bin"}),
        json!({"op":"rename","path":"shared/shell/src/app.tsx","to":"local.tsx"}),
        json!({"op":"rename","path":"src/overrides.ts","to":"shared/shell/override.ts"}),
        json!({"op":"copy","fromId":lib,"fromRevision":"1","fromPath":"src/app.tsx","path":"shared/shell/copied.tsx"})
    ]{
        let err=call(&mut c,"edit",json!({"projectId":p,"id":follow,"revision":"1","requestId":uuid(),"operations":[op]})).unwrap_err();
        assert!(err.to_string().contains("Locked library path"),"{err}");
    }
    let mut manifest=call(&mut c,"read",json!({"projectId":p,"id":follow,"limit":1}))?["manifest"].clone();
    manifest.as_object_mut().unwrap().remove("libraryPins");
    assert!(call(&mut c,"edit",json!({"projectId":p,"id":follow,"revision":"1","requestId":uuid(),"manifest":manifest})).is_err());
    let saved=call(&mut c,"edit",json!({"projectId":p,"id":lib,"revision":"1","requestId":uuid(),"operations":[
        {"op":"put","path":"src/app.tsx","text":updated}]}))?;
    assert_eq!(saved["updatedConsumerCount"],1);
    assert_eq!(read_file(&mut c,&follow,"2","shared/shell/src/app.tsx")?["text"],updated);
    assert_eq!(read_file(&mut c,&follow,"1","shared/shell/src/app.tsx")?["text"],original);
    assert_eq!(read_file(&mut c,&fixed,"1","shared/shell/src/app.tsx")?["text"],original);
    assert_eq!(read_file(&mut c,&follow,"2","src/overrides.ts")?["text"],"export const tabHeight=44;");
    call(&mut c,"edit",json!({"projectId":p,"id":fixed,"revision":"1","requestId":uuid(),"operations":[
        {"op":"setLibraryPolicy","into":"shared/shell","updatePolicy":"follow"}]}))?;
    assert_eq!(read_file(&mut c,&fixed,"2","shared/shell/src/app.tsx")?["text"],updated);
    assert_eq!(read_file(&mut c,&fixed,"2","src/overrides.ts")?["text"],"export const tabHeight=44;");
    assert_eq!(read_file(&mut c,&fixed,"2","shared/shell/src/app.tsx")?["sourceOwner"]["updatePolicy"],"follow");
    transfer::validate_package(&c,&p)?;
    Ok(())
}


#[test]
fn shared_shell_template_imports_automatically_and_updates_two_sections() -> Result<()> {
    let mut c=init(Connection::open_in_memory()?)?;
    let p=project(&mut c);
    let other=project(&mut c);
    let shell=uuid();
    let a=uuid();
    let b=uuid();
    let create_screen=|id:&str,project:&str|json!({"projectId":project,"id":id,"revision":null,
        "requestId":uuid(),"template":"shared-screen"});
    assert!(call(&mut c,"edit",create_screen(&a,&p)).is_err());
    call(&mut c,"edit",json!({"projectId":p,"id":shell,"revision":null,
        "requestId":uuid(),"template":"shared-shell"}))?;
    assert_eq!(entity(&c,&p,&shell)?["model"]["ui"]["key"],"component.architect.shell");
    assert!(call(&mut c,"edit",create_screen(&uuid(),&other)).is_err());
    for id in [&a,&b] {
        call(&mut c,"edit",create_screen(id,&p))?;
        let record=call(&mut c,"read",json!({"projectId":p,"id":id,"limit":1}))?;
        let pin=&record["manifest"]["libraryPins"][0];
        assert_eq!(pin["id"],shell);
        assert_eq!(pin["locked"],true);
        assert_eq!(pin["updatePolicy"],"follow");
        assert_eq!(record["manifest"]["dependencies"]["@fortawesome/react-fontawesome"],"3.5.0");
    }
    let source=call(&mut c,"read",json!({"projectId":p,"id":b,"path":"src/screen.tsx"}))?;
    let override_source=s(&source,"text")?.replace("ShellOverrides={}", "ShellOverrides={tabHeight:48}");
    assert_ne!(override_source,s(&source,"text")?);
    call(&mut c,"edit",json!({"projectId":p,"id":b,"revision":"1","requestId":uuid(),"operations":[
        {"op":"put","path":"src/screen.tsx","text":override_source}]}))?;
    let before=call(&mut c,"read",json!({"projectId":p,"id":shell,"path":"styles/shared-shell.css"}))?;
    let updated=s(&before,"text")?.replace("--shell-tab-height:38px","--shell-tab-height:44px");
    assert_ne!(updated,s(&before,"text")?);
    let saved=call(&mut c,"edit",json!({"projectId":p,"id":shell,"revision":"1","requestId":uuid(),"operations":[
        {"op":"put","path":"styles/shared-shell.css","text":updated}]}))?;
    assert_eq!(saved["updatedConsumerCount"],2);
    for (id,revision) in [(&a,"2"),(&b,"3")] {
        assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":id,"revision":revision,
            "path":"shared/shell/styles/shared-shell.css"}))?["text"],updated);
    }
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":a,"revision":"1",
        "path":"shared/shell/styles/shared-shell.css"}))?["text"],before["text"]);
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":b,"path":"src/screen.tsx"}))?["text"],override_source);
    let ref_text=format!("architect:element/{a}/shell-tabs?r=2");
    let resolved=call(&mut c,"resolve",json!({"projectId":p,"reference":ref_text}))?;
    assert_eq!(resolved["sourceOwner"]["id"],shell);
    assert_eq!(resolved["sourceOwner"]["revision"],"2");
    assert_eq!(resolved["sourceOwner"]["locked"],true);
    transfer::validate_package(&c,&p)?;
    Ok(())
}


#[test]
fn master_detail_layout_template_is_managed_and_propagates_contract() -> Result<()> {
    let mut c=init(Connection::open_in_memory()?)?;
    let p=project(&mut c);
    let owner=uuid();
    let a=uuid();
    let b=uuid();
    let make=|id:&str,template:&str|json!({"projectId":p,"id":id,"revision":null,"requestId":uuid(),"template":template});
    assert!(call(&mut c,"edit",make(&a,"layout-screen")).is_err());
    call(&mut c,"edit",make(&owner,"layout-master-detail"))?;
    assert_eq!(entity(&c,&p,&owner)?["model"]["ui"]["key"],"layout.master-detail");
    for id in [&a,&b] {
        call(&mut c,"edit",make(id,"layout-screen"))?;
        let read=call(&mut c,"read",json!({"projectId":p,"id":id,"limit":1}))?;
        let pin=&read["manifest"]["libraryPins"][0];
        assert_eq!(pin["id"],owner);
        assert_eq!(pin["into"],"shared/layout");
        assert_eq!(pin["locked"],true);
        assert_eq!(pin["updatePolicy"],"follow");
    }
    let before=call(&mut c,"read",json!({"projectId":p,"id":owner,"path":"spatial-layout.json"}))?;
    let mut contract:Value=serde_json::from_str(s(&before,"text")?)?;
    contract["rail"]["default"]=json!(300);
    let changed=serde_json::to_string(&contract)?;
    let local=call(&mut c,"read",json!({"projectId":p,"id":a,"path":"main.tsx"}))?;
    let update=call(&mut c,"edit",json!({"projectId":p,"id":owner,"revision":"1","requestId":uuid(),"operations":[
        {"op":"put","path":"spatial-layout.json","text":changed}]}))?;
    assert_eq!(update["updatedConsumerCount"],2);
    for id in [&a,&b] {
        let read=call(&mut c,"read",json!({"projectId":p,"id":id,"revision":"2","path":"shared/layout/spatial-layout.json"}))?;
        assert_eq!(read["text"],changed);
        assert_eq!(read["sourceOwner"]["id"],owner);
        assert_eq!(read["sourceOwner"]["locked"],true);
    }
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":a,"path":"main.tsx"}))?["hash"],local["hash"]);
    assert_eq!(call(&mut c,"read",json!({"projectId":p,"id":a,"revision":"1","path":"shared/layout/spatial-layout.json"}))?["text"],before["text"]);
    transfer::validate_package(&c,&p)?;
    Ok(())
}


#[test]
fn all_spatial_families_are_selectable_and_compose_with_shell() -> Result<()> {
    let mut c=init(Connection::open_in_memory()?)?;
    let p=project(&mut c);
    let shell=uuid();
    call(&mut c,"edit",json!({"projectId":p,"id":shell,"revision":null,"requestId":uuid(),"template":"shared-shell"}))?;
    for (template,key) in [("layout-dashboard","layout.dashboard"),("layout-master-detail","layout.master-detail"),
        ("layout-contextual-workspace","layout.contextual-workspace"),("layout-gallery","layout.gallery"),("layout-canvas","layout.canvas")] {
        let owner=uuid();
        call(&mut c,"edit",json!({"projectId":p,"id":owner,"revision":null,"requestId":uuid(),"template":template}))?;
        assert_eq!(entity(&c,&p,&owner)?["model"]["ui"]["key"],key);
        let child=uuid();
        call(&mut c,"edit",json!({"projectId":p,"id":child,"revision":null,"requestId":uuid(),"template":"shared-screen","layoutKey":key}))?;
        let r=call(&mut c,"read",json!({"projectId":p,"id":child,"limit":1}))?;
        assert_eq!(r["manifest"]["libraryPins"].as_array().unwrap().len(),2);
        assert!(r["manifest"]["libraryPins"].as_array().unwrap().iter().any(|pin|pin["id"]==owner&&pin["locked"]==true));
        let path=call(&mut c,"read",json!({"projectId":p,"id":child,"path":"src/screen.tsx"}))?;
        assert!(s(&path,"text")?.contains("../shared/layout/ui/"));
        let bad=call(&mut c,"edit",json!({"projectId":p,"id":owner,"revision":"1","requestId":uuid(),"operations":[
            {"op":"put","path":"spatial-layout.json","text":"{}"}]}));
        assert!(bad.is_err());
    }
    transfer::validate_package(&c,&p)?;
    Ok(())
}
