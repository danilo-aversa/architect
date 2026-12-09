//! Explicit consistent SQLite backup of authored data, including uncheckpointed WAL changes.
use super::*;
use rusqlite::OpenFlags;
pub(super) fn create(c:&Connection,path:&Path)->Result<Value>{
    let file=OpenOptions::new().write(true).create_new(true).open(path).context("Choose a new backup filename; existing files are never overwritten")?;
    drop(file);
    let result=(||->Result<Value>{
        let target=path.to_str().ok_or_else(||anyhow!("Unsupported backup filename encoding"))?;
        c.execute("VACUUM INTO ?1",[target])?;
        let copy=Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_ONLY)?;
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
    #[test]fn schema_three_upgrade_preserves_prior_authored_data(){
        let dir=std::env::temp_dir().join(format!("architect-migrate-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();
        let db=dir.join("old.sqlite");let mut c=open(&db).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Prior project"})).unwrap()["id"].as_str().unwrap().to_owned();
        let note=Uuid::new_v4().to_string();let work=Uuid::new_v4().to_string();
        super::super::dispatch(&mut c,"note.save",&json!({"projectId":p,"id":note,"title":"Prior decision","kind":"Decision","summary":"Summary","body":"Existing content","provenance":"Declared","visibility":"AI","revision":null})).unwrap();
        super::super::dispatch(&mut c,"work.save",&json!({"projectId":p,"requestId":Uuid::new_v4().to_string(),"id":work,"title":"Prior work","objective":"Preserve","status":"Open","nextAction":"","owner":"","area":"","priority":"Normal","links":""})).unwrap();
        // Recreate the exact v3 schema by removing only the v4 migration's tables.
        c.execute_batch("DROP TABLE document_history; DROP TABLE document_sections; DROP TABLE documents; DROP TABLE architecture_history; DROP TABLE architecture_edges; DROP TABLE architecture_entities; ALTER TABLE projects DROP COLUMN root_revision; DROP TABLE register_cells; DROP TABLE register_rows; DROP TABLE register_columns; DROP TABLE registers; PRAGMA user_version=3;").unwrap();
        drop(c);
        let mut c=open(&db).unwrap();
        assert_eq!(get_note(&c,&p,&note).unwrap()["body"],"Existing content");
        assert_eq!(super::super::dispatch(&mut c,"work.get",&json!({"projectId":p,"id":work})).unwrap()["title"],"Prior work");
        assert_eq!(super::super::dispatch(&mut c,"context.overview",&json!({"projectId":p})).unwrap()["changeCursor"],"1");
        assert!(super::super::dispatch(&mut c,"register.create",&json!({"projectId":p,"registerId":Uuid::new_v4().to_string(),"name":"New register"})).is_ok());
        drop(c);fs::remove_dir_all(dir).unwrap();
    }
}
