use super::*;
use sha2::{Digest,Sha256};
use std::collections::HashSet;
use zip::{write::SimpleFileOptions,ZipArchive,ZipWriter};

const MAX_FILES: usize=10000;
const MAX_BYTES: u64=128*1024*1024;
const MAX_BODY: u64=256*1024;

// Bind the baseline to each file so a chat can return just the edited Markdown.
fn digest(body:&str)->String{
    format!("{:x}",Sha256::digest(body.as_bytes()))[..24].to_owned()
}

fn filename(record:&Value)->Result<String>{
    let title:String=s(record,"title")?.chars().take(64).map(|c|
        if c.is_control()||r#"<>:"/\|?*"#.contains(c){'-'}else{c}
    ).collect();
    Ok(format!("Record {} -- {}.{}.md",title.trim(),id(record,"id")?,digest(s(record,"body")?)))
}

fn export(c:&Connection,p:&str,path:&Path)->Result<Value>{
    let mut temp=tempfile::NamedTempFile::new_in(path.parent().context("Missing ZIP folder")?)?;
    let mut zip=ZipWriter::new(temp.as_file_mut());
    let options=SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut stmt=c.prepare(&format!("SELECT {NOTE} FROM notes WHERE project_id=? AND archived=0 ORDER BY title,id"))?;
    let mut count=0;
    let mut bytes=0;
    for row in stmt.query_map([p],note_row)?{
        let record=row?;
        let body=s(&record,"body")?;
        count+=1;
        bytes+=body.len() as u64;
        ensure!(count<=MAX_FILES&&bytes<=MAX_BYTES,"ZIP limit: 10,000 records or 128 MiB of Markdown");
        zip.start_file(filename(&record)?,options)?;
        zip.write_all(body.as_bytes())?;
    }
    ensure!(count>0,"No active records to export");
    zip.finish()?.sync_all()?;
    temp.persist(path)?;
    Ok(json!({"exported":count}))
}

// Plain Markdown has no Architect ID. Give its relative path a stable project-local
// identity, without treating a matching display title as permission to overwrite.
fn local_key(project:&str,name:&str)->String{
    let hash=Sha256::digest(format!("knowledge-zip\0{project}\0{name}"));
    let mut bytes=[0u8;16];
    bytes.copy_from_slice(&hash[..16]);
    bytes[6]=(bytes[6]&15)|128;
    bytes[8]=(bytes[8]&63)|128;
    Uuid::from_bytes(bytes).to_string()
}

fn identity(project:&str,name:&Path)->Result<(String,String,Option<String>)>{
    let stem=name.file_stem().and_then(|v|v.to_str()).context("Invalid record filename")?;
    if let Some((title,suffix))=stem.rsplit_once(" -- "){
        if let Some((key,hash))=suffix.split_once('.') {
            if let Ok(uuid)=Uuid::parse_str(key){
                ensure!(hash.len()==24&&hash.bytes().all(|b|b.is_ascii_hexdigit()),"Invalid record fingerprint");
                return Ok((uuid.to_string(),title.strip_prefix("Record ").unwrap_or(title).to_owned(),Some(hash.to_owned())));
            }
        }
    }
    let relative=name.to_str().context("Invalid file path")?.replace('\\',"/");
    Ok((local_key(project,&relative),stem.to_owned(),None))
}

fn import(c:&mut Connection,p:&str,path:&Path,approval:Option<&str>)->Result<Value>{
    let file=fs::File::open(path)?;
    let size=file.metadata()?.len();
    let mut archive=ZipArchive::new(file)?;
    if approval.is_none() && archive.file_names().any(|n|n=="manifest.json" || n.ends_with(".json") && n.contains('/')) && !archive.file_names().any(|n|n.to_lowercase().ends_with(".md") && n!="README.md"){
        return Ok(json!({"reviewZip":true}));
    }
    ensure!(size<=MAX_BYTES+16*1024*1024,"ZIP is too large");
    ensure!(archive.len()<=MAX_FILES*2,"Too many ZIP entries");
    let tx=c.transaction()?;
    let mut seen=HashSet::new();
    let mut bytes=0;
    let mut unchanged=0;
    let mut created=0;
    let mut changes=Vec::new();
    let mut conflicts=0;
    let mut preview=Vec::new();
    let mut fingerprint=Sha256::new();
    for index in 0..archive.len(){
        let mut entry=archive.by_index(index)?;
        let name=entry.enclosed_name().context("Unsafe ZIP path")?;
        if entry.is_dir()||name.starts_with("__MACOSX"){continue;}
        let Some(ext)=name.extension().and_then(|s|s.to_str()) else{continue};
        if !ext.eq_ignore_ascii_case("md")&&!ext.eq_ignore_ascii_case("markdown"){continue;}
        ensure!(!entry.is_symlink()&&entry.size()<=MAX_BODY+3,"Invalid or oversized Markdown file");
        let (mut key,title,base)=identity(p,&name)?;
        let owner:Option<String>=tx.query_row("SELECT project_id FROM notes WHERE id=?",[&key],|r|r.get(0)).optional()?;
        if owner.as_deref().is_some_and(|other|other!=p){
            key=local_key(p,&key);
        }
        ensure!(seen.insert(key.clone()),"Duplicate record in ZIP: {key}");
        ensure!(seen.len()<=MAX_FILES,"Too many Markdown files");
        let mut text=String::new();
        entry.by_ref().take(MAX_BODY+4).read_to_string(&mut text)?;
        bytes+=text.len() as u64;
        ensure!(bytes<=MAX_BYTES&&text.len() as u64==entry.size(),"Invalid ZIP size or more than 128 MiB of Markdown");
        let body=text.strip_prefix('\u{feff}').unwrap_or(&text);
        ensure!(body.len() as u64<=MAX_BODY&&!body.contains('\0'),"Invalid Markdown for {key}");
        let existing=tx.query_row(&format!("SELECT {NOTE} FROM notes WHERE project_id=? AND id=?"),
            params![p,key],note_row).optional()?;
        let new=existing.is_none();
        let mut record=existing.unwrap_or_else(||json!({
            "projectId":p,"id":key,"title":title,"kind":"Note","summary":"","revision":null,
            "provenance":"Declared","visibility":"Local","collectionId":null
        }));
        let mut conflict=false;
        if new{
            created+=1;
        }else{
            let current=s(&record,"body")?;
            if body==current||base.as_deref()==Some(&digest(body)){
                unchanged+=1;
                continue;
            }
            ensure!(record["archived"]==false,"Cannot replace archived record: {}",record["title"]);
            conflict=base.as_deref()!=Some(&digest(current));
        }
        if conflict{conflicts+=1;}
        if preview.len()<10{
            preview.push(json!({"new":new,"title":record["title"],"conflict":conflict,"empty":body.trim().is_empty()}));
        }
        fingerprint.update(serde_json::to_vec(&json!([p,key,record["revision"],record["title"],base,body]))?);
        record["body"]=json!(body);
        changes.push(record);
    }
    ensure!(!seen.is_empty(),"No exported Markdown records found in this ZIP");
    let token=format!("{:x}",fingerprint.finalize());
    let count=changes.len();
    if let Some(expected)=approval{
        ensure!(token==expected,"ZIP or project changed after preview. Review the import again.");
        for record in &changes{save_note_in(&tx,record)?;}
        tx.commit()?;
    }
    Ok(json!({"changed":count,"created":created,"unchanged":unchanged,"conflicts":conflicts,"preview":preview,"token":token}))
}

pub(super) fn run(c:&mut Connection,method:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    get_project(c,p)?;
    let path=Path::new(field(a,"path",16384,true)?);
    ensure!(path.extension().is_some_and(|ext|ext.eq_ignore_ascii_case("zip")),"Choose a .zip file");
    match method{
        "knowledge.zip.export"=>export(c,p,path),
        "knowledge.zip.preview"=>import(c,p,path,None),
        "knowledge.zip.apply"=>import(c,p,path,Some(s(a,"token")?)),
        _=>bail!("Unknown record ZIP operation"),
    }
}

#[cfg(test)]
mod tests{
    use super::*;
    fn write_zip(path:&Path,entries:&[(&str,&str)]){
        let mut zip=ZipWriter::new(fs::File::create(path).unwrap());
        for (name,body) in entries{
            zip.start_file(*name,SimpleFileOptions::default()).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
    }
    #[test]
    fn complete_and_partial_zip_round_trip()->Result<()>{
        let mut db=init(Connection::open_in_memory()?)?;
        let project=dispatch(&mut db,"project.create",&json!({"name":"Example"}))?;
        let p=s(&project,"id")?;
        let mut create=|kind:&str|save_note(&mut db,&json!({"id":Uuid::new_v4().to_string(),"projectId":p,"kind":kind,
            "title":"Same / title","summary":"keep","visibility":"Local","provenance":"Declared","body":"Original è"}));
        let first=create("Note")?;
        let second=create("Rule")?;
        let temp=tempfile::tempdir()?;
        let path=temp.path().join("notes.zip");
        let a=filename(&first)?;
        let b=filename(&second)?;
        let read=|db:&Connection| get_note(db,p,id(&first,"id").unwrap()).unwrap();
        assert_eq!(export(&db,p,&path)?["exported"],2);
        assert_eq!(import(&mut db,p,&path,None)?["unchanged"],2);
        write_zip(&path,&[(&a,"Updated"),(&b,"")]);
        let preview=import(&mut db,p,&path,None)?;
        assert!(import(&mut db,p,&path,Some(s(&preview,"token")?)).is_err());
        assert_eq!(read(&db)["revision"],"1");
        write_zip(&path,&[(&a,"Updated")]);
        assert!(import(&mut db,p,&path,Some(s(&preview,"token")?)).is_err());
        let preview=import(&mut db,p,&path,None)?;
        assert_eq!(preview["changed"],1);
        import(&mut db,p,&path,Some(s(&preview,"token")?))?;
        assert_eq!(read(&db)["body"],"Updated");
        assert_eq!(read(&db)["summary"],"keep");
        assert_eq!(read(&db)["revision"],"2");
        assert_eq!(get_note(&db,p,id(&second,"id")?)?["revision"],"1");
        assert_eq!(import(&mut db,p,&path,None)?["changed"],0);
        write_zip(&path,&[(&a,"Original è"),(&b,"New rule")]);
        let full=import(&mut db,p,&path,None)?;
        assert_eq!(full["changed"],1);
        import(&mut db,p,&path,Some(s(&full,"token")?))?;
        assert_eq!(read(&db)["body"],"Updated");
        write_zip(&path,&[(&a,"Conflicting change")]);
        let conflict=import(&mut db,p,&path,None)?;
        assert_eq!(conflict["conflicts"],1);
        let mut local=read(&db);
        local["body"]=json!("Concurrent update");
        save_note(&mut db,&local)?;
        assert!(import(&mut db,p,&path,Some(s(&conflict,"token")?)).is_err());
        write_zip(&path,&[(&a,"x"),(&format!("sub/{a}"),"y")]);
        assert!(import(&mut db,p,&path,None).is_err());
        let other=dispatch(&mut db,"project.create",&json!({"name":"Other"}))?;
        let target=s(&other,"id")?;
        write_zip(&path,&[(&a,"Original è"),("New page.md","New text"),("docs/Test.md","## Heading")]);
        let add=import(&mut db,target,&path,None)?;
        assert_eq!(add["created"],3);
        import(&mut db,target,&path,Some(s(&add,"token")?))?;
        assert_eq!(import(&mut db,target,&path,None)?["changed"],0);
        let fresh=get_note(&db,target,&local_key(target,"New page.md"))?;
        assert_eq!(fresh["visibility"],"Local");
        assert_eq!(fresh["title"],"New page");
        assert_eq!(read(&db)["body"],"Concurrent update");
        write_zip(&path,&[("New page.md","Changed")]);
        let update=import(&mut db,target,&path,None)?;
        assert_eq!(update["created"],0);
        assert_eq!(update["conflicts"],1);
        import(&mut db,target,&path,Some(s(&update,"token")?))?;
        assert_eq!(get_note(&db,target,&local_key(target,"New page.md"))?["body"],"Changed");
        Ok(())
    }
}
