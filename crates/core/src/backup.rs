//! Explicit consistent SQLite backup of authored data, including uncheckpointed WAL changes.
use super::*;
use rusqlite::OpenFlags;
const BACKUP_EXISTS: &str = "Choose a new backup filename; existing files are never overwritten";

pub(super) fn create(c: &Connection, path: &Path) -> Result<Value> {
    file_output::publish(path, "backup", BACKUP_EXISTS, |staged| stage(c, staged))
}

fn stage(c: &Connection, staged: &Path) -> Result<Value> { stage_copy(c,staged,false) }

const LAB_SOURCE_ISSUE: &str = "Lab source integrity check failed";

fn check_sources(c: &Connection, rebuild: bool) -> Result<()> {
    let mut projects = c.prepare("SELECT id FROM projects")?;
    let ids = projects.query_map([], |row| row.get::<_, String>(0))?;
    for id in ids {
        let project = id?;
        // Historical revisions can reference bytes the current preview never reads.
        architecture::source::validate_package(c, &project).context(LAB_SOURCE_ISSUE)?;
        if rebuild {
            architecture::source::rebuild_anchors(c, &project)?;
        }
    }
    Ok(())
}

fn stage_copy(c: &Connection, staged: &Path, rebuilding:bool) -> Result<Value> {
    let sqlite_path = sqlite_file_path(staged)?;
    let target = sqlite_path.to_str().ok_or_else(|| anyhow!("Unsupported backup filename encoding"))?;
    c.execute("VACUUM INTO ?1", [target])?;

    let mut copy = open_sqlite(staged, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    let version:i64=copy.query_row("PRAGMA user_version",[],|row|row.get(0))?;
    // Each published copy can evolve independently, even when opened directly as a workspace.
    if version>=24 { copy.execute("UPDATE projects SET ai_epoch=randomblob(12)",[])?; }
    // Interrupted uploads are disposable and must not be restored as authored data.
    if version>=21 && copy.execute("DELETE FROM source_uploads",[])? > 0 { copy.execute_batch("VACUUM")?; }
    if version>=21 {
        let tx=copy.transaction()?;
        if rebuilding { tx.execute("DELETE FROM source_anchor_cache",[])?; }
        check_sources(&tx, rebuilding)?;
        tx.commit()?;
    }
    let checked: String = copy.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    ensure!(checked == "ok", "Backup integrity check failed");
    // Restore verifies its source before copying and inspects the result.
    if !rebuilding && version>=14 {
        if let Some(issue)=ui_assets::snapshot_issue(&copy)? { bail!(issue); }
    }
    let projects: i64 = copy.query_row("SELECT count(*) FROM projects", [], |r| r.get(0))?;
    drop(copy);

    let bytes = fs::metadata(staged)?.len();
    Ok(json!({"saved":true,"bytes":bytes,"schemaVersion":version,"projects":projects}))
}

pub(super) fn validate_schema(c: &Connection) -> Result<i64> {
    let version: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    ensure!((1..=SCHEMA_VERSION).contains(&version), "Not a supported Architect database version");
    let expected = init_to_version(Connection::open_in_memory()?, version)?;
    ensure!(schema(c)? == schema(&expected)?, "Unknown Architect database schema; restore refused");
    Ok(version)
}

/// A backup is only accepted if its stored schema matches an actual Architect
/// schema version. Unknown tables/triggers/views are rejected before migration.
/// This is a format check, not a sandbox for hostile SQLite database files.
fn schema(c:&Connection)->Result<Vec<(String,String,String,String)>>{
    let mut st=c.prepare("SELECT type,name,tbl_name,COALESCE(sql,'') FROM sqlite_schema WHERE substr(name,1,7)<>'sqlite_' ORDER BY type,name")?;
    let rows=st.query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}
fn check_database(path:&Path)->Result<(Connection,Value,Option<String>)>{
    let meta=fs::metadata(path).context("Backup file unavailable")?;
    ensure!(meta.is_file()&&meta.len()>=100,"Choose an Architect SQLite database");
    ensure!(meta.len()<=2*1024*1024*1024,"Restore currently supports database files up to 2 GiB");
    let mut file=fs::File::open(path)?;
    let mut header=[0u8;16];file.read_exact(&mut header)?;
    ensure!(&header==b"SQLite format 3\0","Not a SQLite database");drop(file);
    let c=open_sqlite(path,OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    c.busy_timeout(Duration::from_secs(3))?;
    c.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")?;
    let version=validate_schema(&c)?;
    let integrity:String=c.query_row("PRAGMA quick_check",[],|r|r.get(0))?;
    ensure!(integrity=="ok","Database integrity check failed");
    {
        let mut st=c.prepare("PRAGMA foreign_key_check")?;let mut rows=st.query([])?;
        ensure!(rows.next()?.is_none(),"Database contains invalid foreign keys");
    }
    let image_issue=if version>=14 { ui_assets::snapshot_issue(&c)? } else { None };
    let projects:i64=c.query_row("SELECT count(*) FROM projects",[],|r|r.get(0))?;
    Ok((c,json!({"schemaVersion":version,"projects":projects,"bytes":meta.len()}),image_issue))
}
// Restore checks Lab sources on the staged copy. Project import checks them
// in validate_scope. Neither caller needs to hash the same blobs twice here.
pub(super) fn open_for_copy(path:&Path)->Result<(Connection,Value)>{
    let (c,info,issue)=check_database(path)?;
    if let Some(reason)=issue { bail!(reason); }
    Ok((c,info))
}
pub(super) fn verified(path:&Path)->Result<(Connection,Value)>{
    let (c,mut info)=open_for_copy(path)?;
    if info["schemaVersion"].as_i64().is_some_and(|v| v >= 21) {
        check_sources(&c, false)?;
    }
    info["verified"]=json!(true);
    Ok((c,info))
}
pub(super) fn inspect_workspace(path:&Path)->Result<Value>{
    let (c,mut info,issue)=check_database(path)?;
    info["verified"]=json!(issue.is_none());
    if let Some(reason)=issue { info["imageIssue"]=json!(reason); }
    if info["schemaVersion"].as_i64().is_some_and(|v| v >= 21) {
        if let Err(error) = check_sources(&c, false) {
            // Only a workspace with readable structure can be opened for recovery.
            if error.is::<rusqlite::Error>() { return Err(error); }
            info["sourceIssue"] = json!(LAB_SOURCE_ISSUE);
            info["verified"] = json!(false);
        }
    }
    Ok(info)
}
pub(super) fn inspect(path:&Path)->Result<Value>{let (_,receipt)=verified(path)?;Ok(receipt)}
pub(super) fn restore(source:&Path,destination:&Path)->Result<Value>{
    // The destination is exclusively created by create(); no replacement of the
    // current workspace or an existing file is permitted.
    let (c,_)=open_for_copy(source)?;
    let result=file_output::publish(destination,"backup",BACKUP_EXISTS,|staged|stage_copy(&c,staged,true))?;
    drop(c);
    match open_for_copy(destination){
        Ok((_,info))=>Ok(json!({"restored":true,"bytes":result["bytes"],"schemaVersion":info["schemaVersion"],"projects":info["projects"]})),
        Err(e)=>{let _=fs::remove_file(destination);Err(e.context("Restored copy could not be verified"))}
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn damaged_reference_images_do_not_occupy_transfer_destinations() -> Result<()> {
        let directory = tempfile::tempdir()?;
        let mut source = init(Connection::open_in_memory()?)?;
        let project = dispatch(&mut source, "project.create", &json!({"name":"Routes"}))?;
        let p = project["id"].as_str().unwrap();
        let png = ui_assets::decode(ui_assets::tests::PNG_HEX)?;
        let asset = ui_assets::insert(&source, p, &png)?;
        let hash = asset["hash"].as_str().unwrap();
        for portable in [true, false] {
            let clean = directory.path().join(format!("clean-{portable}.sqlite"));
            let damaged = directory.path().join(format!("damaged-{portable}.sqlite"));
            if portable {
                project_package::export(&source, p, &clean, true)?;
            } else {
                create(&source, &clean)?;
            }
            // Simulate a changed image byte without damaging the SQLite structure.
            let mut copy = fs::read(&clean)?;
            let start = copy.windows(png.len()).position(|v| v == png).unwrap();
            let idat = png.windows(4).position(|v| v == b"IDAT").unwrap();
            copy[start + idat + 7] ^= 1;
            fs::write(&damaged, copy)?;
            let check = |error: anyhow::Error| assert!(error.to_string().contains("checksum mismatch"), "{error}");
            check(inspect(&damaged).unwrap_err());
            if !portable {
                let info = inspect_workspace(&damaged)?;
                assert_eq!(info["verified"], false);
                assert_eq!(info["imageIssue"], "Reference image checksum mismatch");
                assert_eq!(info["projects"], 1);
                assert_eq!(inspect_workspace(&clean)?, inspect(&clean)?);
            }
            let target = if portable {
                let mut target = init(Connection::open_in_memory()?)?;
                check(project_package::import(&mut target, &damaged).unwrap_err());
                assert!(get_project(&target, p).is_err());
                project_package::import(&mut target, &clean)?;
                target
            } else {
                let destination = directory.path().join("restored.sqlite");
                check(restore(&damaged, &destination).unwrap_err());
                assert!(!destination.exists());
                restore(&clean, &destination)?;
                open(&destination)?
            };
            assert_eq!(ui_assets::get(&target, p, hash)?["hex"], ui_assets::tests::PNG_HEX);
        }
        Ok(())
    }

    #[test]
    fn invalid_image_metadata_prevents_publication_but_images_can_be_omitted() -> Result<()> {
        let directory = tempfile::tempdir()?;
        let mut source = init(Connection::open_in_memory()?)?;
        let project = dispatch(&mut source, "project.create", &json!({"name":"Routes"}))?;
        let p = project["id"].as_str().unwrap();
        ui_assets::insert(&source, p, &ui_assets::decode(ui_assets::tests::PNG_HEX)?)?;
        source.execute("UPDATE ui_assets SET width=width+1", [])?;
        let path = directory.path().join("transfer.sqlite");
        assert!(create(&source, &path).unwrap_err().to_string().contains("metadata mismatch"));
        assert!(!path.exists());
        assert!(project_package::export(&source, p, &path, true).is_err());
        assert!(!path.exists());
        project_package::export(&source, p, &path, false)?;
        let mut target = init(Connection::open_in_memory()?)?;
        project_package::import(&mut target, &path)?;
        assert_eq!(ui_assets::count(&target, p)?, 0);
        Ok(())
    }

    #[test]
    fn backup_staging_can_be_abandoned_before_publication() -> Result<()> {
        let directory = tempfile::tempdir()?;
        let source = init(Connection::open_in_memory()?)?;
        let destination = directory.path().join("selected-backup.sqlite");

        let mut staged_path = std::path::PathBuf::new();
        let aborted: Result<()> = file_output::publish(&destination, "backup", BACKUP_EXISTS, |path| {
            staged_path = path.to_owned();
            let receipt = stage(&source, path)?;
            assert_eq!(receipt["bytes"], fs::metadata(path)?.len());
            assert!(!destination.exists());
            bail!("The caller stopped before publication")
        });
        assert!(aborted.is_err());
        assert!(!staged_path.exists());
        assert!(!destination.exists());

        assert_eq!(create(&source, &destination)?["saved"], true);
        assert_eq!(inspect(&destination)?["verified"], true);
        Ok(())
    }

    #[test]fn backup_includes_committed_wal_and_does_not_overwrite(){
        let dir=std::env::temp_dir().join(format!("architect-backup-{}",Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let db=dir.join("live.sqlite");let target=dir.join("copy.sqlite");
        let mut c=open(&db).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Original project"})).unwrap();
        let id=p["id"].as_str().unwrap();
        let note=Uuid::new_v4().to_string();
        super::super::dispatch(&mut c,"note.save",&json!({"projectId":id,"id":note,"title":"Decision","kind":"Decision","summary":"","body":"Keep the WAL data 🌊","provenance":"Declared","visibility":"Local","revision":null})).unwrap();
        let receipt=create(&c,&target).unwrap();assert_eq!(receipt["saved"],true);assert_eq!(receipt["projects"],1);
        assert!(create(&c,&target).is_err());
        let copy=open(&target).unwrap();assert_eq!(get_note(&copy,id,&note).unwrap()["body"],"Keep the WAL data 🌊");
        assert_eq!(get_project(&copy,id).unwrap()["name"],"Original project");
        drop(copy);drop(c);fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn restore_copy_validates_schema_and_preserves_original(){
        let dir=std::env::temp_dir().join(format!("architect-restore-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();
        let db=dir.join("live.sqlite");let backup=dir.join("backup.sqlite");let restored=dir.join("restored.sqlite");
        let mut c=open(&db).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Original"})).unwrap()["id"].as_str().unwrap().to_owned();
        create(&c,&backup).unwrap();
        assert_eq!(inspect(&backup).unwrap()["projects"],1);
        let receipt=restore(&backup,&restored).unwrap();assert_eq!(receipt["restored"],true);
        assert!(restore(&backup,&restored).is_err());assert!(restore(&backup,&db).is_err());
        let mut copy=open(&restored).unwrap();assert_eq!(get_project(&copy,&p).unwrap()["name"],"Original");
        let source_cursor=context::dispatch(&mut c,"context.overview",&json!({"projectId":p})).unwrap()["resumeCursor"].clone();
        assert!(context::dispatch(&mut copy,"context.changes",&json!({"projectId":p,"since":source_cursor})).is_err());
        let mut saved=open(&backup).unwrap();
        let backup_cursor=context::dispatch(&mut saved,"context.overview",&json!({"projectId":p})).unwrap()["resumeCursor"].clone();
        assert_ne!(source_cursor,backup_cursor);
        assert!(context::dispatch(&mut copy,"context.changes",&json!({"projectId":p,"since":backup_cursor})).is_err());
        drop(saved);
        super::super::dispatch(&mut copy,"project.update",&json!({"projectId":p,"name":"Restored change","root":null})).unwrap();
        assert_eq!(get_project(&c,&p).unwrap()["name"],"Original");
        drop(copy);
        let foreign=dir.join("foreign.sqlite");let bad=Connection::open(&foreign).unwrap();bad.execute_batch("CREATE TABLE projects(id TEXT); PRAGMA user_version=6;").unwrap();drop(bad);
        assert!(restore(&foreign,&dir.join("bad-copy.sqlite")).is_err());
        let extra=dir.join("extra.sqlite");let unexpected=open(&extra).unwrap();unexpected.execute_batch("CREATE TABLE unexpected(x TEXT);").unwrap();drop(unexpected);
        assert!(inspect(&extra).is_err());
        assert!(inspect_workspace(&extra).is_err());
        drop(c);fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn restore_older_schema_then_migrate(){
        let dir=std::env::temp_dir().join(format!("architect-restore-old-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();
        let backup=dir.join("old.sqlite");let copy=dir.join("copy.sqlite");
        let old=init_to_version(Connection::open(&backup).unwrap(),1).unwrap();
        let p=Uuid::new_v4().to_string();old.execute(&format!("INSERT INTO projects(id,name,updated_at) VALUES(?,?,{NOW})"),params![p,"Old project"]).unwrap();drop(old);
        assert_eq!(restore(&backup,&copy).unwrap()["schemaVersion"],1);
        let new=open(&copy).unwrap();assert_eq!(get_project(&new,&p).unwrap()["name"],"Old project");
        assert_eq!(new.query_row("PRAGMA user_version",[],|r|r.get::<_,i64>(0)).unwrap(),SCHEMA_VERSION);
        drop(new);fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn schema_three_upgrade_preserves_prior_authored_data(){
        let dir=std::env::temp_dir().join(format!("architect-migrate-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();
        let db=dir.join("old.sqlite");
        let c=init_to_version(open_sqlite(&db,OpenFlags::default()).unwrap(),3).unwrap();
        let p=Uuid::new_v4().to_string();
        let note=Uuid::new_v4().to_string();
        let work=Uuid::new_v4().to_string();
        c.execute(&format!("INSERT INTO projects(id,name,updated_at,seq,ai_seq) VALUES(?,?,{NOW},1,1)"),params![p,"Prior project"]).unwrap();
        c.execute(&format!("INSERT INTO notes(id,project_id,title,kind,summary,body,provenance,visibility,updated_at) VALUES(?,?,?,'Decision','Summary',?,'Declared','AI',{NOW})"),params![note,p,"Prior decision","Existing content"]).unwrap();
        c.execute(&format!("INSERT INTO ai_changes VALUES(?,1,?,'upsert','1',{NOW})"),params![p,note]).unwrap();
        c.execute(&format!("INSERT INTO work_items(id,project_id,number,title,objective,status,next_action,owner,area,priority,links,updated_at) VALUES(?,?,1,?,'Preserve','Open','','','','Normal','',{NOW})"),params![work,p,"Prior work"]).unwrap();
        drop(c);
        let mut c=open(&db).unwrap();
        assert_eq!(get_note(&c,&p,&note).unwrap()["body"],"Existing content");
        assert_eq!(super::super::dispatch(&mut c,"work.get",&json!({"projectId":p,"id":work})).unwrap()["title"],"Prior work");
        assert_eq!(super::super::dispatch(&mut c,"context.overview",&json!({"projectId":p})).unwrap()["changeCursor"],"1");
        assert!(super::super::dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":Uuid::new_v4().to_string(),"name":"New register"})).is_ok());
        drop(c);fs::remove_dir_all(dir).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn backup_and_restore_support_long_configured_paths() {
        let temp=std::env::temp_dir().join(format!("architect-long-path-{}",Uuid::new_v4()));
        let mut long=temp.clone();
        while long.to_string_lossy().len()<300 { long.push("configured-workspace-location"); }
        fs::create_dir_all(&long).unwrap();
        let db=long.join("workspace.sqlite");
        let copy=long.join("backup.sqlite");
        let restored=long.join("restored.sqlite");
        let mut source=open(&db).expect("open workspace at the configured path");
        let project=crate::dispatch(&mut source,"project.create",&json!({"name":"Long path fixture"})).unwrap();
        assert_eq!(create(&source,&copy).unwrap()["projects"],1);
        assert!(create(&source,&copy).is_err());
        assert_eq!(restore(&copy,&restored).unwrap()["restored"],true);
        let target=open(&restored).unwrap();
        assert_eq!(get_project(&target,project["id"].as_str().unwrap()).unwrap()["name"],"Long path fixture");
        let portable=long.join("portable-project.sqlite");
        let id=project["id"].as_str().unwrap();
        crate::project_package::export(&source,id,&portable,false).unwrap();
        let mut fresh=init(Connection::open_in_memory().unwrap()).unwrap();
        assert_eq!(crate::project_package::import(&mut fresh,&portable).unwrap()["project"]["id"],id);
        drop(target);drop(source);
        fs::remove_dir_all(temp).unwrap();
    }
}
