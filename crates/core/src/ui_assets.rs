//! Local immutable UI reference images. Bytes are inside the configured SQLite
//! database so VACUUM INTO backup/restore preserves historical references.
use super::*;
use sha2::{Digest,Sha256};
const MAX_IMAGE:usize=2*1024*1024;
pub(super) fn migrate(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch("CREATE TABLE ui_assets(project_id TEXT NOT NULL REFERENCES projects(id),hash TEXT NOT NULL,mime TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,bytes BLOB NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(project_id,hash)); PRAGMA user_version=14;")?;
    tx.commit()?;Ok(())
}
fn le24(b:&[u8])->u32{u32::from(b[0])|(u32::from(b[1])<<8)|(u32::from(b[2])<<16)}
fn image_info(b:&[u8],verify_png_crc:bool)->Result<(&'static str,u32,u32)>{
    ensure!(b.len()<=MAX_IMAGE&&b.len()>=24,"Image must be 24 bytes–2 MiB");
    let (mime,w,h)=if b.starts_with(b"\x89PNG\r\n\x1a\n"){
        ensure!(b.len()>=33&&&b[12..16]==b"IHDR"&&u32::from_be_bytes(b[8..12].try_into()?)==13,"Invalid PNG header");
        let w=u32::from_be_bytes(b[16..20].try_into()?);let h=u32::from_be_bytes(b[20..24].try_into()?);
        let mut at=8;let mut data=false;let mut end=false;
        while at+12<=b.len(){
            let n=u32::from_be_bytes(b[at..at+4].try_into()?) as usize;
            ensure!(n<=b.len()-at-12,"Truncated PNG chunk");
            let kind=&b[at+4..at+8];
            let checksum_at=at+8+n;
            // PNG marks critical chunks with an uppercase first byte.
            if verify_png_crc&&kind[0].is_ascii_uppercase(){
                let expected=u32::from_be_bytes(b[checksum_at..checksum_at+4].try_into()?);
                ensure!(crc32fast::hash(&b[at+4..checksum_at])==expected,"PNG image data is corrupted");
            }
            if kind==b"IDAT"{data=true;}
            if kind==b"IEND"{ensure!(n==0&&checksum_at+4==b.len(),"Invalid PNG end");end=true;break;}
            at=checksum_at+4;
        }
        ensure!(data&&end,"Incomplete PNG");("image/png",w,h)
    }else if b.starts_with(&[0xff,0xd8]){
        ensure!(b.ends_with(&[0xff,0xd9]),"Incomplete JPEG");
        let mut at=2;let mut dims=None;
        while at<b.len(){ensure!(b[at]==0xff,"Invalid JPEG marker");while at<b.len()&&b[at]==0xff{at+=1;}if at>=b.len(){break;}let marker=b[at];at+=1;
            if marker==0xda||marker==0xd9{break;}
            if marker==1||(0xd0..=0xd7).contains(&marker){continue;}
            ensure!(at+2<=b.len(),"Truncated JPEG segment");let n=u16::from_be_bytes(b[at..at+2].try_into()?) as usize;ensure!(n>=2&&n<=b.len()-at,"Invalid JPEG segment");
            if [0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].contains(&marker){ensure!(n>=8,"Invalid JPEG frame");dims=Some((u16::from_be_bytes(b[at+5..at+7].try_into()?) as u32,u16::from_be_bytes(b[at+3..at+5].try_into()?) as u32));break;}at+=n;}
        let (w,h)=dims.ok_or_else(||anyhow!("JPEG dimensions missing"))?;("image/jpeg",w,h)
    }else if b.starts_with(b"RIFF")&&&b[8..12]==b"WEBP"{
        ensure!(u32::from_le_bytes(b[4..8].try_into()?) as usize+8==b.len(),"Invalid WebP container");
        let mut at=12;let mut dims=None;
        while at+8<=b.len(){let k=&b[at..at+4];let n=u32::from_le_bytes(b[at+4..at+8].try_into()?) as usize;let start=at+8;ensure!(n<=b.len()-start,"Truncated WebP chunk");let data=&b[start..start+n];
            if k==b"VP8X"&&n>=10{ensure!(data[0]&2==0,"Animated WebP is not supported");dims=Some((le24(&data[4..7])+1,le24(&data[7..10])+1));}
            else if k==b"VP8 "&&n>=10&&data[3..6]==[0x9d,1,0x2a]&&dims.is_none(){dims=Some(((u16::from_le_bytes(data[6..8].try_into()?)&0x3fff) as u32,(u16::from_le_bytes(data[8..10].try_into()?)&0x3fff) as u32));}
            else if k==b"VP8L"&&n>=5&&data[0]==0x2f&&dims.is_none(){let bits=u32::from_le_bytes(data[1..5].try_into()?);dims=Some(((bits&0x3fff)+1,((bits>>14)&0x3fff)+1));}
            at=start+n+(n%2);}
        let(w,h)=dims.ok_or_else(||anyhow!("WebP dimensions missing"))?;("image/webp",w,h)
    }else{bail!("Choose a PNG, JPEG or WebP reference image")};
    ensure!(w>0&&h>0&&w<=4096&&h<=4096&&u64::from(w)*u64::from(h)<=16_000_000,"Image dimensions exceed the reference limit");Ok((mime,w,h))
}
pub(super) fn hash_value(b:&[u8])->String{format!("{:x}",Sha256::digest(b))}
pub(super) fn valid_hash(hash:&str)->bool{hash.len()==64&&hash.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b))}
pub(super) fn encode(b:&[u8])->String{
    const HEX:&[u8]=b"0123456789abcdef";let mut out=String::with_capacity(b.len()*2);
    for &v in b{out.push(HEX[(v>>4)as usize] as char);out.push(HEX[(v&15)as usize]as char);}out
}
pub(super) fn decode(s:&str)->Result<Vec<u8>>{
    ensure!(s.len()%2==0&&s.len()<=MAX_IMAGE*2,"Invalid image payload");
    let nibble=|b:u8|->Result<u8>{match b{b'0'..=b'9'=>Ok(b-b'0'),b'a'..=b'f'=>Ok(b-b'a'+10),_=>bail!("Invalid image hex")}};
    s.as_bytes().chunks_exact(2).map(|p|Ok((nibble(p[0])?<<4)|nibble(p[1])?)).collect()
}
pub(super) fn insert(c:&Connection,p:&str,bytes:&[u8])->Result<Value>{
    get_project(c,p)?;let(mime,w,h)=image_info(bytes,true)?;let hash=hash_value(bytes);
    // The validated input reproduces this exact digest. Repair a damaged copy
    // in place, keeping its references and creation time. Healthy retries leave the row unchanged.
    c.execute(&format!("INSERT INTO ui_assets(project_id,hash,mime,width,height,bytes,created_at)
        VALUES(?,?,?,?,?,?,{NOW}) ON CONFLICT(project_id,hash) DO UPDATE SET
        mime=excluded.mime,width=excluded.width,height=excluded.height,bytes=excluded.bytes
        WHERE ui_assets.mime<>excluded.mime OR ui_assets.width<>excluded.width
           OR ui_assets.height<>excluded.height OR ui_assets.bytes<>excluded.bytes"),
        params![p,hash,mime,w,h,bytes])?;
    Ok(json!({"hash":hash,"mime":mime,"width":w,"height":h,"size":bytes.len()}))
}
pub(super) fn import(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let path=Path::new(field(a,"path",16384,true)?);let meta=fs::symlink_metadata(path)?;
    ensure!(meta.is_file()&&!meta.file_type().is_symlink()&&meta.len()<=MAX_IMAGE as u64,"Choose a regular image file up to 2 MiB");
    let mut bytes=Vec::new();fs::File::open(path)?.take(MAX_IMAGE as u64+1).read_to_end(&mut bytes)?;
    insert(c,p,&bytes)
}
pub(super) fn exists(c:&Connection,p:&str,hash:&str)->Result<bool>{
    ensure!(valid_hash(hash),"Invalid image hash");
    Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM ui_assets WHERE project_id=? AND hash=?)",params![p,hash],|r|r.get(0))?)
}
fn validate_stored(hash:&str,mime:&str,w:u32,h:u32,bytes:&[u8])->Result<()>{
    // Stored images can predate the PNG import check. Their persisted SHA-256
    // remains the integrity check when reading historical references.
    ensure!(bytes.len()<=MAX_IMAGE,"Reference image exceeds the size limit");
    ensure!(hash_value(bytes)==hash,"Reference image checksum mismatch");
    let (actual,aw,ah)=image_info(bytes,false)?;
    ensure!(actual==mime&&aw==w&&ah==h,"Reference image metadata mismatch");
    Ok(())
}
pub(super) fn snapshot_issue(c:&Connection)->Result<Option<String>>{
    // Visit only included images. Metadata-only packages retain their references.
    let mut st=c.prepare("SELECT hash,mime,width,height,bytes FROM ui_assets")?;
    let mut rows=st.query([])?;
    while let Some(row)=rows.next()? {
        // A damaged image can be recovered in an existing workspace. SQLite
        // read and type errors must still abort the entire operation.
        if let Err(issue)=validate_stored(row.get_ref(0)?.as_str()?,row.get_ref(1)?.as_str()?,
                        row.get(2)?,row.get(3)?,row.get_ref(4)?.as_blob()?) {
            return Ok(Some(issue.to_string()));
        }
    }
    Ok(None)
}
pub(super) fn get(c:&Connection,p:&str,hash:&str)->Result<Value>{
    ensure!(valid_hash(hash),"Invalid image hash");
    let(mime,w,h,bytes):(String,u32,u32,Vec<u8>)=c.query_row("SELECT mime,width,height,bytes FROM ui_assets WHERE project_id=? AND hash=?",params![p,hash],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional()?.ok_or_else(||anyhow!("Reference image not found in this project"))?;
    validate_stored(hash,&mime,w,h,&bytes)?;
    Ok(json!({"hash":hash,"mime":mime,"width":w,"height":h,"size":bytes.len(),"hex":encode(&bytes)}))
}
pub(super) fn count(c:&Connection,p:&str)->Result<i64>{get_project(c,p)?;Ok(c.query_row("SELECT count(*) FROM ui_assets WHERE project_id=?",[p],|r|r.get(0))?)}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write,include:bool)->Result<()>{
    write!(out,",\"uiAssets\":{{\"included\":{},\"items\":[",include)?;
    let mut st=c.prepare("SELECT hash,mime,width,height,length(bytes) FROM ui_assets WHERE project_id=? ORDER BY hash")?;
    let mut rows=st.query([p])?;let mut first=true;
    while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;let hash:String=r.get(0)?;
        let item=if include{get(c,p,&hash)?}else{json!({"hash":hash,"mime":r.get::<_,String>(1)?,"width":r.get::<_,u32>(2)?,"height":r.get::<_,u32>(3)?,"size":r.get::<_,i64>(4)?})};
        serde_json::to_writer(&mut *out,&item)?;
    }
    write!(out,"]}}")?;Ok(())
}
#[cfg(test)]
pub(super) mod tests{
    use super::*;
    pub(crate) const PNG_HEX:&str="89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082";
    #[test]fn corrupted_png_is_rejected_before_storage(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let project=super::super::dispatch(&mut c,"project.create",&json!({"name":"Image fixture"})).unwrap();
        let id=project["id"].as_str().unwrap();
        let mut bytes=decode(PNG_HEX).unwrap();
        let idat=bytes.windows(4).position(|chunk|chunk==b"IDAT").unwrap();
        bytes[idat+4]^=0x40;
        let error=insert(&c,id,&bytes).unwrap_err();
        assert_eq!(error.to_string(),"PNG image data is corrupted");
        assert_eq!(count(&c,id).unwrap(),0);
    }
    #[test]
    fn reimport_repairs_only_the_matching_project_image() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let a = super::super::dispatch(&mut c, "project.create", &json!({"name":"Dispatch"}))?;
        let b = super::super::dispatch(&mut c, "project.create", &json!({"name":"Delivery"}))?;
        let p = a["id"].as_str().unwrap();
        let q = b["id"].as_str().unwrap();
        let bytes = decode(PNG_HEX)?;
        let asset = insert(&c, p, &bytes)?;
        let hash = asset["hash"].as_str().unwrap();
        insert(&c, q, &bytes)?;
        let mut damaged = bytes.clone();
        let idat = damaged.windows(4).position(|v| v == b"IDAT").unwrap();
        damaged[idat + 7] ^= 1;
        c.execute("UPDATE ui_assets SET bytes=?,created_at='2025-01-01' WHERE project_id=?",params![damaged,p])?;
        c.execute("UPDATE ui_assets SET width=2 WHERE project_id=?", [q])?;
        assert!(insert(&c, p, &damaged).is_err());
        assert!(get(&c, p, hash).is_err());
        assert_eq!(insert(&c, p, &bytes)?, asset);
        assert_eq!(get(&c, p, hash)?["hex"], PNG_HEX);
        assert_eq!(c.query_row("SELECT created_at FROM ui_assets WHERE project_id=?", [p], |row| row.get::<_, String>(0))?, "2025-01-01");
        assert!(get(&c, q, hash).is_err());
        assert_eq!(insert(&c, q, &bytes)?, asset);
        assert_eq!(get(&c, q, hash)?["width"], 1);
        let before = c.total_changes();
        assert_eq!(insert(&c, q, &bytes)?, asset);
        assert_eq!(c.total_changes(), before);
        assert_eq!(count(&c, p)?, 1);
        assert_eq!(count(&c, q)?, 1);
        Ok(())
    }

    #[test]
    fn historical_image_with_its_original_hash_survives_transfer() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let project = super::super::dispatch(&mut c, "project.create", &json!({"name":"Historical"}))?;
        let p = project["id"].as_str().unwrap();
        let mut bytes = decode(PNG_HEX)?;
        // The older importer accepted PNGs with a stale chunk CRC.
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        let hash = hash_value(&bytes);
        c.execute(&format!("INSERT INTO ui_assets(project_id,hash,mime,width,height,bytes,created_at)
                  VALUES(?,?,'image/png',1,1,?,{NOW})"), params![p,hash,bytes])?;
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("legacy.sqlite");
        project_package::export(&c, p, &path, true)?;
        let mut target = init(Connection::open_in_memory()?)?;
        project_package::import(&mut target, &path)?;
        assert_eq!(get(&target, p, &hash)?["hex"], encode(&bytes));
        Ok(())
    }
    #[test]fn immutable_asset_scope_and_backup(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"A"})).unwrap()["id"].as_str().unwrap().to_string();
        let q=super::super::dispatch(&mut c,"project.create",&json!({"name":"B"})).unwrap()["id"].as_str().unwrap().to_string();
        let bytes=decode(PNG_HEX).unwrap();let v=insert(&c,&p,&bytes).unwrap();let hash=v["hash"].as_str().unwrap();
        assert_eq!(insert(&c,&p,&bytes).unwrap(),v);assert_eq!(count(&c,&p).unwrap(),1);assert!(get(&c,&q,hash).is_err());assert_eq!(get(&c,&p,hash).unwrap()["hex"],PNG_HEX);
        assert!(insert(&c,&p,b"<svg onload='alert(1)'></svg>").is_err());
        let mut bad=bytes.clone();bad[16..20].copy_from_slice(&u32::MAX.to_be_bytes());assert!(insert(&c,&p,&bad).is_err());
        let path=std::env::temp_dir().join(format!("architect-assets-{}.sqlite",Uuid::new_v4()));
        backup::create(&c,&path).unwrap();let restored=open(&path).unwrap();assert_eq!(get(&restored,&p,hash).unwrap()["hex"],PNG_HEX);drop(restored);fs::remove_file(path).unwrap();
    }
}
