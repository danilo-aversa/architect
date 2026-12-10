//! Explicit consistent SQLite backup of authored data, including uncheckpointed WAL changes.
use super::*;
use rusqlite::OpenFlags;
pub(super) fn create(c:&Connection,path:&Path)->Result<Value>{
    let file=OpenOptions::new().write(true).create_new(true).open(path).context("Choose a new backup filename; existing files are never overwritten")?;
    drop(file);
    let result=(||->Result<Value>{
        let sqlite_path=sqlite_file_path(path)?;
        let target=sqlite_path.to_str().ok_or_else(||anyhow!("Unsupported backup filename encoding"))?;
        c.execute("VACUUM INTO ?1",[target])?;
        let copy=open_sqlite(path,OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let checked:String=copy.query_row("PRAGMA quick_check",[],|r|r.get(0))?;
        ensure!(checked=="ok","Backup integrity check failed");
        let version:i64=copy.query_row("PRAGMA user_version",[],|r|r.get(0))?;
        let projects:i64=copy.query_row("SELECT count(*) FROM projects",[],|r|r.get(0))?;
        drop(copy);
        let file=OpenOptions::new().read(true).write(true).open(path)?;
        file.sync_all()?;
        Ok(json!({"saved":true,"bytes":file.metadata()?.len(),"schemaVersion":version,"projects":projects}))
    })();
    if result.is_err(){let _=fs::remove_file(path);}
    result
}

/// A backup is only accepted if its stored schema matches an actual Architect
/// schema version. Unknown tables/triggers/views are rejected before migration.
/// This is a format check, not a sandbox for hostile SQLite database files.
fn schema(c:&Connection)->Result<Vec<(String,String,String,String)>>{
    let mut st=c.prepare("SELECT type,name,tbl_name,COALESCE(sql,'') FROM sqlite_schema WHERE substr(name,1,7)<>'sqlite_' ORDER BY type,name")?;
    let rows=st.query_map([],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}
pub(super) fn verified(path:&Path)->Result<(Connection,Value)>{
    let meta=fs::metadata(path).context("Backup file unavailable")?;
    ensure!(meta.is_file()&&meta.len()>=100,"Choose an Architect SQLite database");
    ensure!(meta.len()<=2*1024*1024*1024,"Restore currently supports database files up to 2 GiB");
    let mut file=fs::File::open(path)?;
    let mut header=[0u8;16];file.read_exact(&mut header)?;
    ensure!(&header==b"SQLite format 3\0","Not a SQLite database");drop(file);
    let c=open_sqlite(path,OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    c.busy_timeout(Duration::from_secs(3))?;
    c.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;")?;
    let version:i64=c.query_row("PRAGMA user_version",[],|r|r.get(0))?;
    ensure!((1..=SCHEMA_VERSION).contains(&version),"Not a supported Architect database version");
    let expected=init_to_version(Connection::open_in_memory()?,version)?;
    ensure!(schema(&c)?==schema(&expected)?,"Unknown Architect database schema; restore refused");
    let integrity:String=c.query_row("PRAGMA quick_check",[],|r|r.get(0))?;
    ensure!(integrity=="ok","Database integrity check failed");
    {
        let mut st=c.prepare("PRAGMA foreign_key_check")?;let mut rows=st.query([])?;
        ensure!(rows.next()?.is_none(),"Database contains invalid foreign keys");
    }
    let projects:i64=c.query_row("SELECT count(*) FROM projects",[],|r|r.get(0))?;
    Ok((c,json!({"schemaVersion":version,"projects":projects,"bytes":meta.len(),"verified":true})))
}
pub(super) fn inspect(path:&Path)->Result<Value>{let (_,receipt)=verified(path)?;Ok(receipt)}
pub(super) fn restore(source:&Path,destination:&Path)->Result<Value>{
    // The destination is exclusively created by create(); no replacement of the
    // current workspace or an existing file is permitted.
    let (c,_)=verified(source)?;
    let result=create(&c,destination)?;
    drop(c);
    match inspect(destination){
        Ok(verified)=>Ok(json!({"restored":true,"bytes":result["bytes"],"schemaVersion":verified["schemaVersion"],"projects":verified["projects"]})),
        Err(e)=>{let _=fs::remove_file(destination);Err(e.context("Restored copy could not be verified"))}
    }
}

#[cfg(test)]
mod tests{
    use super::*;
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
        super::super::dispatch(&mut copy,"project.update",&json!({"projectId":p,"name":"Restored change","root":null})).unwrap();
        assert_eq!(get_project(&c,&p).unwrap()["name"],"Original");
        drop(copy);
        let foreign=dir.join("foreign.sqlite");let bad=Connection::open(&foreign).unwrap();bad.execute_batch("CREATE TABLE projects(id TEXT); PRAGMA user_version=6;").unwrap();drop(bad);
        assert!(restore(&foreign,&dir.join("bad-copy.sqlite")).is_err());
        let extra=dir.join("extra.sqlite");let unexpected=open(&extra).unwrap();unexpected.execute_batch("CREATE TABLE unexpected(x TEXT);").unwrap();drop(unexpected);
        assert!(inspect(&extra).is_err());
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
        let db=dir.join("old.sqlite");let mut c=open(&db).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Prior project"})).unwrap()["id"].as_str().unwrap().to_owned();
        let note=Uuid::new_v4().to_string();let work=Uuid::new_v4().to_string();
        super::super::dispatch(&mut c,"note.save",&json!({"projectId":p,"id":note,"title":"Prior decision","kind":"Decision","summary":"Summary","body":"Existing content","provenance":"Declared","visibility":"AI","revision":null})).unwrap();
        super::super::dispatch(&mut c,"work.save",&json!({"projectId":p,"requestId":Uuid::new_v4().to_string(),"id":work,"title":"Prior work","objective":"Preserve","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""})).unwrap();
        // Recreate the exact v3 schema by removing only the v4 migration's tables.
        c.execute_batch("DROP TABLE register_views; DROP TABLE architecture_map_nodes; DROP TABLE architecture_map_layout; DROP TABLE ui_assets; DROP TABLE decision_links; DROP INDEX notes_chronology; DROP INDEX notes_rule_scope; ALTER TABLE notes DROP COLUMN rule_area; ALTER TABLE notes DROP COLUMN occurred_on; DROP TABLE work_github_links; DROP TABLE github_records; DROP TABLE github_pages; DROP TABLE github_links; DROP TABLE document_history; DROP TABLE document_sections; DROP TABLE documents; DROP TABLE architecture_history; DROP TABLE architecture_edges; DROP TABLE architecture_entities; ALTER TABLE projects DROP COLUMN root_revision; DROP TABLE register_cells; DROP TABLE register_rows; DROP TABLE register_columns; DROP TABLE registers; PRAGMA user_version=3;").unwrap();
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
