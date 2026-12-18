//! Local authored documents. Stable section identity and independent revisions.
use super::*;
#[path="document_markdown.rs"] mod document_markdown;
use sha2::{Digest,Sha256};
const DOC:&str="id,project_id,title,summary,revision,archived,updated_at,origin";
const SECTION:&str="id,document_id,parent_id,position,title,body,revision,archived,updated_at";
const MAX_SECTIONS:i64=1000;
const MAX_DEPTH:i64=6;
const MAX_BODY:usize=256*1024;
const MAX_IMPORT:u64=1024*1024;

pub(super) fn migrate(c:&mut Connection)->Result<()>{
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE documents(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),title TEXT NOT NULL,summary TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,archived INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,
 origin TEXT,import_digest TEXT,UNIQUE(project_id,id)
);
CREATE INDEX documents_project ON documents(project_id,archived,title,id);
CREATE UNIQUE INDEX documents_import_unique ON documents(project_id,import_digest) WHERE import_digest IS NOT NULL;
CREATE TABLE document_sections(
 id TEXT PRIMARY KEY,document_id TEXT NOT NULL REFERENCES documents(id),parent_id TEXT,
 position INTEGER NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,archived INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,
 UNIQUE(document_id,id),UNIQUE(document_id,position),
 FOREIGN KEY(document_id,parent_id) REFERENCES document_sections(document_id,id)
);
CREATE INDEX document_sections_parent ON document_sections(document_id,parent_id,archived,position);
CREATE TABLE document_history(
 project_id TEXT NOT NULL REFERENCES projects(id),document_id TEXT NOT NULL REFERENCES documents(id),
 record_id TEXT NOT NULL,record_kind TEXT NOT NULL,revision INTEGER NOT NULL,snapshot TEXT NOT NULL,
 PRIMARY KEY(document_id,record_kind,record_id,revision)
);
PRAGMA user_version=6;
"#)?;tx.commit()?;Ok(())
}
fn doc_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"title":r.get::<_,String>(2)?,"summary":r.get::<_,String>(3)?,
        "revision":r.get::<_,i64>(4)?.to_string(),"archived":r.get::<_,bool>(5)?,"updatedAt":r.get::<_,String>(6)?,"origin":r.get::<_,Option<String>>(7)?}))
}
fn section_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"documentId":r.get::<_,String>(1)?,"parentId":r.get::<_,Option<String>>(2)?,"position":r.get::<_,i64>(3)?,
        "title":r.get::<_,String>(4)?,"body":r.get::<_,String>(5)?,"revision":r.get::<_,i64>(6)?.to_string(),"archived":r.get::<_,bool>(7)?,"updatedAt":r.get::<_,String>(8)?}))
}
fn doc(c:&Connection,p:&str,d:&str)->Result<Value>{
    c.query_row(&format!("SELECT {DOC} FROM documents WHERE project_id=? AND id=?"),params![p,d],doc_row).optional()?.ok_or_else(||anyhow!("Document not found in this project"))
}
fn section(c:&Connection,d:&str,i:&str)->Result<Value>{
    c.query_row(&format!("SELECT {SECTION} FROM document_sections WHERE document_id=? AND id=?"),params![d,i],section_row).optional()?.ok_or_else(||anyhow!("Section not found in this document"))
}
fn active(v:&Value)->Result<()>{ensure!(v["archived"]==false,"Document or section is archived");Ok(())}
fn optional_id<'a>(a:&'a Value,k:&str)->Result<Option<&'a str>>{
    match a.get(k){None|Some(Value::Null)=>Ok(None),_=>Ok(Some(id(a,k)?))}
}
fn history(tx:&Transaction<'_>,p:&str,d:&str,i:&str,typ:&str,action:&str)->Result<Value>{
    let value=if typ=="document"{doc(tx,p,d)?}else{section(tx,d,i)?};let revision=s(&value,"revision")?;
    tx.execute("INSERT INTO document_history VALUES(?,?,?,?,?,?)",params![p,d,i,typ,revision.parse::<i64>()?,value.to_string()])?;
    log(tx,p,i,action,revision)?;
    if typ=="section" {
        content_blocks::index::refresh(tx,&content_blocks::Owner{project:p,kind:"section",id:i},s(&value,"body")?)?;
    }
    Ok(value)
}
fn touch_doc(tx:&Transaction<'_>,d:&str)->Result<()>{
    tx.execute(&format!("UPDATE documents SET updated_at={NOW} WHERE id=?"),[d])?;Ok(())
}
fn save_doc(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let tx=c.transaction()?;
    let v=save_doc_in(&tx,p,a)?;tx.commit()?;Ok(v)
}
pub(super) fn save_doc_in(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let d=id(a,"id")?;let title=field(a,"title",256,true)?.trim();ensure!(!title.contains(['\r','\n']),"Document title must be one line");let summary=field(a,"summary",4096,false)?;
    get_project(&tx,p)?;
    let action=if a.get("revision").map_or(true,Value::is_null){
        tx.execute(&format!("INSERT INTO documents(id,project_id,title,summary,updated_at) VALUES(?,?,?,?,{NOW})"),params![d,p,title,summary])?;
        "document.created"
    }else{
        ensure!(tx.execute(&format!("UPDATE documents SET title=?,summary=?,revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=? AND revision=? AND archived=0"),params![title,summary,p,d,rev(a)?])?==1,"Document changed or archived; reload");
        "document.updated"
    };
    let v=history(&tx,p,d,d,"document",action)?;Ok(v)
}
fn depth(c:&Connection,d:&str,parent:Option<&str>)->Result<i64>{
    let mut at=parent.map(str::to_owned);let mut depth=0;
    while let Some(i)=at{
        depth+=1;ensure!(depth<=MAX_DEPTH,"Section hierarchy too deep");
        let (parent, archived): (Option<String>, bool) = c.query_row(
            "SELECT parent_id,archived FROM document_sections WHERE document_id=? AND id=?",
            params![d,i], |row| Ok((row.get(0)?,row.get(1)?)),
        ).optional()?.ok_or_else(||anyhow!("Section not found in this document"))?;
        ensure!(!archived,"Document or section is archived");
        at=parent;
    }
    Ok(depth)
}
fn subtree_height(c:&Connection,d:&str,i:&str,parent:Option<&str>)->Result<i64>{
    let mut st=c.prepare("WITH RECURSIVE sub(id,level) AS (SELECT ?1,1 UNION ALL SELECT s.id,sub.level+1 FROM document_sections s JOIN sub ON s.parent_id=sub.id WHERE s.document_id=?2 AND sub.level<=?3) SELECT max(level),max(CASE WHEN id=?4 THEN 1 ELSE 0 END) FROM sub")?;
    let (height,cycle):(i64,i64)=st.query_row(params![i,d,MAX_DEPTH,parent],|r|Ok((r.get(0)?,r.get(1)?)))?;
    ensure!(cycle==0,"Section cannot be placed inside its own subtree");Ok(height)
}
fn next_position(c:&Connection,d:&str)->Result<i64>{
    let n:i64=c.query_row("SELECT COALESCE(max(position),0)+1 FROM document_sections WHERE document_id=?",[d],|r|r.get(0))?;ensure!(n>0,"Invalid section position");Ok(n)
}
fn save_section(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let tx=c.transaction()?;
    let saved=save_section_in(&tx,p,a)?;
    tx.commit()?;
    Ok(saved)
}
pub(super) fn save_section_in(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let d=id(a,"documentId")?;let i=id(a,"id")?;let title=field(a,"title",256,true)?.trim();ensure!(!title.contains(['\r','\n']),"Section title must be one line");let body=field(a,"body",MAX_BODY,false)?;
    active(&doc(tx,p,d)?)?;
    let before=if a["revision"].is_null(){None}else{Some(section(tx,d,i)?)};
    if let Some(current)=&before {
        ensure!(current["archived"]==false && current["revision"]==a["revision"],"Section changed or archived; reload");
    }
    let body=content_blocks::prepare_body(tx,&content_blocks::Owner{project:p,kind:"section",id:i},
        before.as_ref().and_then(|v|v["body"].as_str()).unwrap_or(""),body,a.get("blockEdits"),&a["blockAccess"])?;
    let action=if a.get("revision").map_or(true,Value::is_null){
        let parent=optional_id(a,"parentId")?;
        ensure!(depth(tx,d,parent)?<MAX_DEPTH,"Maximum section depth reached");
        let count:i64=tx.query_row("SELECT count(*) FROM document_sections WHERE document_id=?",[d],|r|r.get(0))?;
        ensure!(count<MAX_SECTIONS,"Document section limit reached");
        let pos=next_position(tx,d)?;
        tx.execute(&format!("INSERT INTO document_sections(id,document_id,parent_id,position,title,body,updated_at) VALUES(?,?,?,?,?,?,{NOW})"),params![i,d,parent,pos,title,body])?;
        "document.section.created"
    }else{
        let existing=before.as_ref().context("Section not found")?;
        if a.get("parentId").is_some(){ensure!(optional_id(a,"parentId")?==existing["parentId"].as_str(),"Use section move to change parent");}
        let expected = rev(a)?;
        ensure!(existing["archived"] == false && rev(&existing)? == expected,
            "Section changed or archived; reload");
        if existing["title"] == title && existing["body"] == body {
            return Ok(existing.clone());
        }
        ensure!(tx.execute(&format!("UPDATE document_sections SET title=?,body=?,revision=revision+1,updated_at={NOW} WHERE document_id=? AND id=? AND revision=? AND archived=0"),params![title,body,d,i,expected])?==1,"Section changed or archived; reload");
        "document.section.updated"
    };
    touch_doc(tx,d)?;history(tx,p,d,i,"section",action)
}
fn move_section(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let d=id(a,"documentId")?;let i=id(a,"id")?;let expected=rev(a)?;let mode=s(a,"mode")?;
    let tx=c.transaction()?;active(&doc(&tx,p,d)?)?;let old=section(&tx,d,i)?;active(&old)?;
    ensure!(s(&old,"revision")?.parse::<i64>()?==expected,"Section changed; reload");
    if mode=="parent"{
        let parent=optional_id(a,"parentId")?;ensure!(parent!=Some(i),"Section cannot contain itself");
        if old["parentId"].as_str()==parent{return Ok(old);}
        ensure!(depth(&tx,d,parent)?+subtree_height(&tx,d,i,parent)?<=MAX_DEPTH,"Maximum section depth reached");
        let pos=next_position(&tx,d)?;
        tx.execute(&format!("UPDATE document_sections SET parent_id=?,position=?,revision=revision+1,updated_at={NOW} WHERE id=?"),params![parent,pos,i])?;
    }else{
        ensure!(["up","down"].contains(&mode),"Unknown move operation");
        let pos=old["position"].as_i64().unwrap();let parent=old["parentId"].as_str();
        let cmp=if mode=="up"{"<"}else{">"};let order=if mode=="up"{"DESC"}else{"ASC"};
        let neighbor:Option<(String,i64)>=tx.query_row(&format!("SELECT id,position FROM document_sections WHERE document_id=? AND parent_id IS ? AND archived=0 AND position {cmp} ? ORDER BY position {order} LIMIT 1"),params![d,parent,pos],|r|Ok((r.get(0)?,r.get(1)?))).optional()?;
        let Some((other,other_pos))=neighbor else{return Ok(old);};
        // Unique position across the document; temporary zero is never committed.
        tx.execute("UPDATE document_sections SET position=0 WHERE id=?",[i])?;
        tx.execute(&format!("UPDATE document_sections SET position=?,revision=revision+1,updated_at={NOW} WHERE id=?"),params![pos,other])?;
        tx.execute(&format!("UPDATE document_sections SET position=?,revision=revision+1,updated_at={NOW} WHERE id=?"),params![other_pos,i])?;
        history(&tx,p,d,&other,"section","document.section.reordered")?;
    }
    touch_doc(&tx,d)?;let v=history(&tx,p,d,i,"section","document.section.moved")?;tx.commit()?;Ok(v)
}
fn archive_doc(c:&mut Connection,p:&str,a:&Value,archive:bool)->Result<Value>{
    let d=id(a,"id")?;let tx=c.transaction()?;
    ensure!(tx.execute(&format!("UPDATE documents SET archived=?,revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=? AND revision=? AND archived<>?"),params![archive,p,d,rev(a)?,archive])?==1,"Document changed or already in that state; reload");
    let v=history(&tx,p,d,d,"document",if archive{"document.archived"}else{"document.restored"})?;tx.commit()?;Ok(v)
}
fn archive_section(c:&mut Connection,p:&str,a:&Value,archive:bool)->Result<Value>{
    let d=id(a,"documentId")?;let i=id(a,"id")?;let tx=c.transaction()?;active(&doc(&tx,p,d)?)?;let old=section(&tx,d,i)?;
    if archive{
        let child:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM document_sections WHERE document_id=? AND parent_id=? AND archived=0)",params![d,i],|r|r.get(0))?;
        ensure!(!child,"Archive or move active child sections first");
    }else{depth(&tx,d,old["parentId"].as_str())?;}
    ensure!(tx.execute(&format!("UPDATE document_sections SET archived=?,revision=revision+1,updated_at={NOW} WHERE document_id=? AND id=? AND revision=? AND archived<>?"),params![archive,d,i,rev(a)?,archive])?==1,"Section changed or already in that state; reload");
    touch_doc(&tx,d)?;let v=history(&tx,p,d,i,"section",if archive{"document.section.archived"}else{"document.section.restored"})?;tx.commit()?;Ok(v)
}
const TREE:&str="WITH RECURSIVE tree(id,depth,sort_key) AS (
 SELECT id,?3,printf('%016d',position) FROM document_sections WHERE document_id=?1 AND parent_id IS ?2
 UNION ALL SELECT s.id,t.depth+1,t.sort_key||'/'||printf('%016d',s.position)
 FROM document_sections s JOIN tree t ON s.parent_id=t.id WHERE s.document_id=?1 AND t.depth<6
)";
fn sections(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let d=id(a,"documentId")?;let meta=doc(c,p,d)?;let(l,o)=page(a);
    let include_archived=a.get("includeArchived").and_then(Value::as_bool).unwrap_or(false);
    let query=a.get("query").and_then(Value::as_str).unwrap_or("");ensure!(query.len()<=512,"Search too long");
    let folded_query=super::fold_search_text(query);
    let ancestor = optional_id(a,"ancestorId")?;
    let first_depth = depth(c,d,ancestor)? + 1;
    let sql=format!("{TREE} SELECT s.id,s.parent_id,s.title,s.revision,s.archived,t.depth,length(CAST(s.body AS BLOB)),
       CASE WHEN ?5<>'' THEN s.body END
       FROM tree t JOIN document_sections s ON t.id=s.id WHERE (?4 OR s.archived=0)
       AND (?5='' OR s.id=?5 COLLATE NOCASE OR search_text_contains(s.title||' '||s.body,?5))
       ORDER BY (s.id=?5 COLLATE NOCASE OR s.title=?8 COLLATE NOCASE) DESC,t.sort_key LIMIT ?6 OFFSET ?7");
    let mut st=c.prepare(&sql)?;
    let items=st.query_map(params![d,ancestor,first_depth,include_archived,folded_query,l+1,o,query],|r|{
        let mut item=json!({"id":r.get::<_,String>(0)?,"parentId":r.get::<_,Option<String>>(1)?,"title":r.get::<_,String>(2)?,"revision":r.get::<_,i64>(3)?.to_string(),"archived":r.get::<_,bool>(4)?,"depth":r.get::<_,i64>(5)?,"bodyBytes":r.get::<_,i64>(6)?});
        if let Some(body)=r.get_ref(7)?.as_str_or_null()? {
            if let Some(offset)=super::folded_match_offset(body,&folded_query) {
                item["bodyOffset"]=json!(offset);
            }
        }
        Ok(item)
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut result=paged(items,l,o);result["document"]=meta;Ok(result)
}
#[derive(Debug)]
struct Imported{title:String,level:usize,parent:Option<usize>,body:String}
fn heading(line:&str)->Option<(usize,String)>{
    let stripped=line.trim_start_matches(' ');if line.len()-stripped.len()>3{return None;}
    let n=stripped.bytes().take_while(|b|*b==b'#').count();
    if !(1..=6).contains(&n){return None;}
    let rest=&stripped[n..];if !rest.is_empty()&&!rest.starts_with([' ','\t']){return None;}
    let trimmed=rest.trim();
    let no_hash=trimmed.trim_end_matches('#');
    let title=if no_hash.len()<trimmed.len()&&(no_hash.is_empty()||no_hash.ends_with([' ','\t'])){no_hash.trim_end()}else{trimmed};
    Some((n,title.to_owned()))
}
fn fence(line:&str)->Option<(u8,usize,&str)>{
    let stripped=line.trim_start_matches(' ');if line.len()-stripped.len()>3{return None;}
    let first=*stripped.as_bytes().first()?;if !matches!(first,b'\x60'|b'~'){return None;}
    let n=stripped.bytes().take_while(|b|*b==first).count();if n<3{return None;}
    Some((first,n,&stripped[n..]))
}
fn markdown_lines(mut text:&str)->impl Iterator<Item=&str>{
    std::iter::from_fn(move || {
        if text.is_empty(){return None;}
        let end=text.find(['\r','\n']).map_or(text.len(),|i|{
            if text[i..].starts_with("\r\n"){i+2}else{i+1}
        });
        let (line,rest)=text.split_at(end);
        text=rest;
        Some(line)
    })
}
fn update_fence(line: &str, state: &mut Option<(u8, usize)>) {
    if let Some((ch, n, rest)) = fence(line) {
        if let Some((open, min)) = *state {
            if ch == open && n >= min && rest.trim().is_empty() { *state = None; }
        } else if ch != b'\x60' || !rest.contains('\x60') {
            *state = Some((ch, n));
        }
    }
}
// Use the original byte ranges for both document imports and focused reads.
fn visit_markdown_headings(
    text: &str,
    mut visit: impl FnMut(usize, std::ops::Range<usize>, String) -> Result<()>,
) -> Result<()> {
    use pulldown_cmark::{Event, Options, Parser, Tag};

    ensure!(!text.contains('\0'), "Markdown contains NUL bytes");
    // The parser expects LF or CRLF. Normalize lone CR for parsing only and keep byte offsets.
    let bytes = text.as_bytes();
    let mut normalized = None;
    for (index, &byte) in bytes.iter().enumerate() {
        if byte == b'\r' && bytes.get(index + 1) != Some(&b'\n') {
            normalized.get_or_insert_with(|| bytes.to_vec())[index] = b'\n';
        }
    }
    let syntax = match normalized.as_deref() {
        Some(bytes) => std::str::from_utf8(bytes)?,
        None => text,
    };
    let options = Options::ENABLE_YAML_STYLE_METADATA_BLOCKS | Options::ENABLE_PLUSES_DELIMITED_METADATA_BLOCKS;
    let mut nesting = 0;
    for (event, span) in Parser::new_ext(syntax, options).into_offset_iter() {
        let level = match event {
            Event::Start(tag) => {
                let top_level = nesting == 0;
                nesting += 1;
                match tag {
                    Tag::Heading { level, .. } if top_level => level as usize,
                    _ => continue,
                }
            }
            Event::End(_) => {
                nesting -= 1;
                continue;
            }
            _ => continue,
        };
        let start = text[..span.start].rfind(['\r', '\n']).map_or(0, |i| i + 1);
        let raw = text[start..span.end].trim_end_matches(['\r', '\n']);
        let end = start + raw.len();
        let ending = if text[end..].starts_with("\r\n") { 2 }
            else if text[end..].starts_with(['\r', '\n']) { 1 } else { 0 };
        let title = match heading(raw) {
            Some((_, title)) => title,
            None => {
                let (title, _) = raw.rsplit_once(['\r', '\n']).context("Invalid Setext heading")?;
                title.split(['\r', '\n']).map(str::trim).filter(|line| !line.is_empty())
                    .collect::<Vec<_>>().join(" ")
            }
        };
        visit(level, start..end + ending, title)?;
    }
    Ok(())
}

pub(super) fn heading_range(text: &str, title: &str) -> Result<std::ops::Range<usize>> {
    let mut matched = None;
    let mut end = text.len();
    visit_markdown_headings(text, |level, span, name| {
        if let Some((depth, _)) = matched {
            if level <= depth { end = end.min(span.start); }
        }
        if name == title {
            ensure!(matched.is_none(), "Repeated Markdown heading. Use bodyOffset instead");
            matched = Some((level, span.start));
        }
        Ok(())
    })?;
    let (_, start) = matched.context("Markdown heading not found")?;
    Ok(start..end)
}

fn parse_markdown(text: &str) -> Result<Vec<Imported>> {
    let mut items: Vec<Imported> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    let mut body_start = 0;
    visit_markdown_headings(text, |level, span, title| {
        let title = if title.is_empty() { "Untitled section".to_owned() } else { title };
        ensure!(title.len() <= 256, "Markdown heading too long");
        finish_markdown_body(&mut items, &text[body_start..span.start])?;
        body_start = span.end;

        while stack.last().is_some_and(|i| items[*i].level >= level) { stack.pop(); }
        let parent = stack.last().copied();
        stack.push(items.len());
        items.push(Imported { title, level, parent, body: String::new() });
        ensure!(items.len() <= MAX_SECTIONS as usize, "Too many Markdown sections");
        Ok(())
    })?;
    finish_markdown_body(&mut items, &text[body_start..])?;
    if items.is_empty() {
        items.push(Imported { title: "Introduction".into(), level: 1, parent: None, body: String::new() });
    }
    Ok(items)
}

fn finish_markdown_body(items: &mut Vec<Imported>, body: &str) -> Result<()> {
    ensure!(body.len() <= MAX_BODY, "Markdown section too large");
    if let Some(last) = items.last_mut() {
        last.body = body.to_owned();
    } else if !body.is_empty() {
        items.push(Imported { title: "Introduction".into(), level: 1, parent: None, body: body.to_owned() });
    }
    Ok(())
}
enum ImportSections {
    Architect(document_markdown::Reader<std::io::BufReader<fs::File>>, fs::Metadata),
    Converted(std::vec::IntoIter<document_markdown::Section>),
}

fn import_markdown(c: &mut Connection, p: &str, path: &Path) -> Result<Value> {
    use std::io::{BufRead, BufReader, Seek};

    let file = fs::File::open(path)?;
    let before = file.metadata()?;
    ensure!(before.is_file(), "Choose a regular Markdown file");
    let mut reader = BufReader::new(file);
    let origin = path.file_name().and_then(|v| v.to_str()).ok_or_else(|| anyhow!("Invalid filename"))?;

    let (document, input, digest) = if document_markdown::marked(reader.fill_buf()?) {
        ensure!(before.len() <= document_markdown::MAX_BYTES, "Architect Markdown export exceeds document limits");
        let mut hashed = Sha256::new();
        let mut buffer = [0; 32 * 1024];
        let mut bounded = (&mut reader).take(document_markdown::MAX_BYTES + 1);
        while let size @ 1.. = bounded.read(&mut buffer)? { hashed.update(&buffer[..size]); }
        ensure!(bounded.limit() > 0, "Architect Markdown export exceeds document limits");
        reader.rewind()?;
        let (document, contents) = document_markdown::Reader::open(reader)?;
        (document, ImportSections::Architect(contents, before), format!("{:x}", hashed.finalize()))
    } else {
        let mut bytes = Vec::new();
        reader.take(MAX_IMPORT + 1).read_to_end(&mut bytes)?;
        ensure!(bytes.len() as u64 <= MAX_IMPORT, "Markdown import is limited to 1 MiB");
        let text = std::str::from_utf8(&bytes).context("Markdown must be UTF-8")?.trim_start_matches('\u{feff}');
        let title = path.file_stem().and_then(|v| v.to_str()).ok_or_else(|| anyhow!("Invalid filename"))?.trim();
        ensure!(!title.is_empty() && title.len() <= 256, "Invalid document title");
        let items = parse_markdown(text)?;
        let ids = (0..items.len()).map(|_| Uuid::new_v4().to_string()).collect::<Vec<_>>();
        let sections = items.into_iter().zip(&ids).map(|(item, id)| document_markdown::Section {
            id: id.clone(),
            parent: item.parent.map(|parent| ids[parent].clone()),
            title: item.title,
            body: item.body,
        }).collect::<Vec<_>>();
        let document = document_markdown::Document {
            id: Uuid::new_v4().to_string(), title: title.to_owned(), summary: String::new(),
        };
        (document, ImportSections::Converted(sections.into_iter()), format!("{:x}", Sha256::digest(&bytes)))
    };
    save_import(c, p, document, input, origin, &digest)
}

fn import_word(c: &mut Connection, p: &str, args: &Value) -> Result<Value> {
    let title = field(args, "title", 256, true)?.trim();
    let origin = field(args, "origin", 512, true)?;
    ensure!(!title.is_empty() && !origin.contains(['/', '\\']), "Invalid Word document filename");
    let digest = field(args, "digest", 64, true)?;
    ensure!(digest.len()==64 && digest.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()), "Invalid Word source digest");

    let items = args["sections"].as_array().context("Word sections required")?;
    ensure!((1..=MAX_SECTIONS as usize).contains(&items.len()), "Invalid Word section count");
    let mut ids = Vec::<String>::with_capacity(items.len());
    let mut depths = Vec::<i64>::with_capacity(items.len());
    let mut sections = Vec::with_capacity(items.len());
    let mut bytes = 0;
    for item in items {
        let section_title = field(item, "title", 256, true)?.trim();
        ensure!(!section_title.is_empty(), "Invalid Word section title");
        let body = field(item, "body", MAX_BODY, false)?;
        bytes += section_title.len() + body.len();
        ensure!(bytes <= MAX_IMPORT as usize, "Converted Word document exceeds 1 MiB");
        let (parent, depth) = if item["parent"].is_null() {
            (None, 1)
        } else {
            let index = item["parent"].as_u64().context("Invalid Word section parent")?;
            ensure!(index < ids.len() as u64, "Word section parent must precede its child");
            let index = index as usize;
            (Some(ids[index].clone()), depths[index] + 1)
        };
        ensure!(depth <= MAX_DEPTH, "Word document has too many heading levels");
        let id = Uuid::new_v4().to_string();
        ids.push(id.clone());
        depths.push(depth);
        sections.push(document_markdown::Section {id, parent, title: section_title.to_owned(), body: body.to_owned()});
    }
    let document = document_markdown::Document {id: Uuid::new_v4().to_string(), title: title.to_owned(), summary: String::new()};
    save_import(c, p, document, ImportSections::Converted(sections.into_iter()), origin, digest)
}

fn save_import(
    c: &mut Connection, p: &str, document: document_markdown::Document,
    mut input: ImportSections, origin: &str, digest: &str,
) -> Result<Value> {
    let tx = c.transaction()?;
    get_project(&tx, p)?;
    let existing: Option<String> = tx.query_row(
        "SELECT id FROM documents WHERE project_id=? AND import_digest=?", params![p, digest], |row| row.get(0),
    ).optional()?;
    if let Some(id) = existing {
        return Ok(json!({"document":doc(&tx,p,&id)?,"alreadyImported":true}));
    }
    let d = &document.id;
    let collision: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM documents WHERE id=?)", [d], |row| row.get(0),
    )?;
    ensure!(!collision, "Document ID already exists in this workspace");
    tx.execute(&format!("INSERT INTO documents(id,project_id,title,summary,origin,import_digest,updated_at)
        VALUES(?,?,?,?,?,?,{NOW})"), params![d,p,document.title,document.summary,origin,digest])?;
    history(&tx, p, d, d, "document", "document.imported")?;
    let mut position = 0;
    loop {
        let section = match &mut input {
            ImportSections::Architect(reader, _) => reader.next()?,
            ImportSections::Converted(iter) => iter.next(),
        };
        let Some(section) = section else { break; };
        position += 1;
        tx.execute(&format!("INSERT INTO document_sections(id,document_id,parent_id,position,title,body,updated_at)
            VALUES(?,?,?,?,?,?,{NOW})"), params![section.id,d,section.parent,position,section.title,section.body])?;
        history(&tx, p, d, &section.id, "section", "document.section.imported")?;
    }
    if let ImportSections::Architect(reader, before) = input {
        let after = reader.into_inner().get_ref().metadata()?;
        ensure!(before.len() == after.len() && before.modified()? == after.modified()?,
            "Markdown export changed during import");
    }
    let value = doc(&tx, p, d)?;
    tx.commit()?;
    Ok(json!({"document":value,"alreadyImported":false,"sections":position}))
}

fn export_markdown(c: &mut Connection, p: &str, d: &str, path: &Path) -> Result<Value> {
    // The metadata and streamed section bodies must describe the same snapshot.
    let snapshot = c.transaction()?;
    let document = doc(&snapshot, p, d)?;
    let count: usize = snapshot.query_row(
        "SELECT count(*) FROM document_sections WHERE document_id=? AND archived=0",
        [d], |row| row.get(0),
    )?;
    file_output::publish(path, "export", "Choose a new export filename; existing files are never overwritten", |staged| {
        let mut out = BufWriter::new(fs::File::create(staged)?);
        out.write_all(document_markdown::document_marker(&document, count)?.as_bytes())?;
        let mut st = snapshot.prepare(&format!("{TREE} SELECT s.id,s.parent_id,s.title,s.body,t.depth
            FROM tree t JOIN document_sections s ON t.id=s.id WHERE s.archived=0 ORDER BY t.sort_key"))?;
        let mut rows = st.query(params![d,Option::<&str>::None,1])?;
        let mut written = 0;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let parent: Option<String> = row.get(1)?;
            let title: String = row.get(2)?;
            let body: String = row.get(3)?;
            let body=content_blocks::markdown_projection(&snapshot,&content_blocks::Owner{project:p,kind:"section",id:&id},&body)?;
            let level: usize = row.get(4)?;
            out.write_all(document_markdown::section_marker(&id, parent.as_deref(), &title, body.len(), level)?.as_bytes())?;
            out.write_all(document_markdown::heading_line(&title, level).as_bytes())?;
            out.write_all(body.as_bytes())?;
            out.write_all(document_markdown::section_separator(&body).as_bytes())?;
            written += 1;
        }
        ensure!(written == count, "Could not export every active section");
        out.flush()?;
        Ok(json!({"exported":true}))
    })
}

// The bridge binds documentId to the one explicitly selected document.
// Section text and historical revisions are never returned by outline/search.
fn shared_document(c:&Connection,p:&str,m:&str,a:&Value)->Result<Value>{
    let d=id(a,"documentId")?;let document=doc(c,p,d)?;active(&document)?;
    let b=context::budget(a);
    match m{
        "document.shared.outline"=>{
            let mut req=a.clone();req["includeArchived"]=json!(false);
            req["limit"]=json!(a.get("limit").and_then(Value::as_i64).unwrap_or(5).clamp(1,20));
            let stamp=outline_stamp(c,d)?;
            let (_,offset)=page(&req);
            if offset>0{ensure!(a["outlineRevision"]==stamp,"Document outline changed or missing revision; restart search");}
            let r=sections(c,p,&req)?;
            let items=r["items"].as_array().ok_or_else(||anyhow!("Invalid outline response"))?.iter().map(|v|{let mut item=json!({
                "id":v["id"],"parentId":v["parentId"],"title":context::clip(v["title"].as_str().unwrap_or(""),128),
                "revision":v["revision"],"depth":v["depth"],"bodyBytes":v["bodyBytes"]
            });if let Some(offset)=v.get("bodyOffset"){item["bodyOffset"]=offset.clone();}item}).collect::<Vec<_>>();
            shared::page_view(a,&r,items,json!({"documentId":d,"title":context::clip(s(&document,"title")?,128),
                "outlineRevision":stamp,"documentRevision":document["revision"]}),offset)
        },
        "document.shared.get"=>{
            let i=id(a,"id")?;let v=section(c,d,i)?;active(&v)?;
            if let Some(expected)=a.get("revision").and_then(Value::as_str){ensure!(v["revision"]==expected,"Section changed; retrieve current metadata");}
            check_section_pin(c,p,d,&v,a)?;
            let mut meta=json!({"documentId":d,"id":i,"revision":v["revision"]});
            if a.get("bodyOffset").is_some() || a.get("heading").is_some(){
                ensure!(a["revision"].as_str().is_some(),"Read section metadata first and supply its revision");
                ensure!(a.get("bodyOffset").is_none_or(Value::is_i64),"Invalid bodyOffset");
                return shared::field_window(a,"body",&v["body"],meta);
            }
            meta["title"]=json!(context::clip(s(&v,"title")?,128));meta["parentId"]=v["parentId"].clone();
            meta["bodyBytes"]=json!(s(&v,"body")?.len());context::bounded(meta,b)
        },
        _=>bail!("Unknown shared document operation")
    }
}
// Update an existing active section only; the bridge binds documentId and independently authorizes writes.
fn shared_section_update(c:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let d=id(a,"documentId")?;let i=id(a,"id")?;let expected=rev(a)?;
    active(&doc(c,p,d)?)?;
    let mut section=section(c,d,i)?;active(&section)?;
    ensure!(rev(&section)?==expected,"Section changed or archived; reload");
    check_section_pin(c,p,d,&section,a)?;
    ensure!(["title","body","bodyEdit","blockEdits"].iter().any(|key| a.get(*key).is_some()),"Provide title, body, bodyEdit or blockEdits");
    ensure!(a.get("body").is_none() || a.get("bodyEdit").is_none(),"Supply either body or bodyEdit");
    if let Some(title)=a.get("title"){section["title"]=title.clone();}
    if let Some(body)=a.get("body"){section["body"]=body.clone();}
    if let Some(edit)=a.get("bodyEdit"){context::edit_body(&mut section["body"],edit)?;}
    if let Some(edits)=a.get("blockEdits"){
        section["blockEdits"]=edits.clone();
        section["blockAccess"]=if a["blockAccess"].is_object(){a["blockAccess"].clone()}else{json!({})};
    }
    let saved=save_section_in(c,p,&section)?;
    Ok(json!({"saved":true,"documentId":d,"id":i,"revision":saved["revision"]}))
}
// Create only within the selected active document; a stable ID makes an exact retry safe.
fn shared_section_create(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let d=id(a,"documentId")?;let i=id(a,"id")?;let expected=field(a,"outlineRevision",80,true)?;
    let title=field(a,"title",256,true)?.trim();let body=field(a,"body",MAX_BODY,false)?;let parent=optional_id(a,"parentId")?;
    active(&doc(tx,p,d)?)?;
    let receipt=|v:&Value,c:&Connection|->Result<Value>{Ok(json!({"saved":true,"documentId":d,"id":i,"revision":v["revision"],"outlineRevision":outline_stamp(c,d)?}))};
    // Do not mistake unrelated IDs, changed payloads or archived sections for a retry.
    let existing:Option<Value>=tx.query_row(&format!("SELECT {SECTION} FROM document_sections WHERE document_id=? AND id=?"),params![d,i],section_row).optional()?;
    let owner=content_blocks::Owner{project:p,kind:"section",id:i};
    if content_blocks::create::has_edits(a) {
        let mut input=a.clone();
        // The retry ledger must remain independent of bridge capabilities.
        input.as_object_mut().context("Expected object")?.remove("trackRevisions");
        input["revision"]=Value::Null;
        depth(tx,d,parent)?;
        return content_blocks::create::save(tx,&owner,&input,existing.as_ref(),|request|{
            ensure!(outline_stamp(tx,d)?==expected,"Document outline changed; retrieve current outline");
            receipt(&save_section_in(tx,p,request)?,tx)
        });
    }
    if let Some(v)=existing{
        ensure!(v["revision"]=="1"&&v["archived"]==false&&v["title"]==title&&v["body"]==body&&v["parentId"].as_str()==parent,"Section ID already exists with different content or revision");
        content_blocks::create::check_text_retry(tx,&owner,body)?;
        return receipt(&v,tx);
    }
    ensure!(outline_stamp(tx,d)?==expected,"Document outline changed; retrieve current outline");
    let req=json!({"documentId":d,"id":i,"title":title,"body":body,"parentId":parent});
    receipt(&save_section_in(tx,p,&req)?,tx)
}
// Revisions are unique within a section on this connection, but two copies
// of the workspace can independently reach the same revision. Cache only the
// current body digest locally so later pages need not reread large bodies.
pub(super) fn install_outline_cache(c: &Connection) -> Result<()> {
    c.execute_batch("CREATE TEMP TABLE outline_bodies(
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, digest BLOB NOT NULL
    ) WITHOUT ROWID")?;
    Ok(())
}

fn check_section_pin(c: &Connection, p: &str, d: &str, v: &Value, a: &Value) -> Result<()> {
    if let Some(pin) = a.get("revisionPin") {
        ensure!(pin == &section_pin(c, p, d, v)?,
            "Section changed in this workspace. Retrieve current section metadata before continuing");
    }
    Ok(())
}

// Block reads can select a historical snapshot. A search result or receipt
// only has metadata, in which case it must describe the active section.
pub(super) fn section_pin(c: &Connection, p: &str, d: &str, v: &Value) -> Result<String> {
    let i = id(v, "id")?;
    let revision = s(v, "revision")?;
    context::cached_pin(c, p, "section", i, revision, || {
        let current;
        let snapshot = if v.get("body").is_some() {
            v
        } else {
            current = section(c, d, i)?;
            ensure!(current["revision"] == revision, "Section changed. Retrieve current section metadata");
            &current
        };
        let epoch: String = c.prepare_cached("SELECT hex(ai_epoch) FROM projects WHERE id=?")?
            .query_row([p], |row| row.get(0))?;
        let identity = json!([epoch,p,d,i,revision,snapshot["parentId"],snapshot["position"],snapshot["title"]]);
        let owner = content_blocks::Owner { project: p, kind: "section", id: i };
        let mut stamp = Sha256::new().chain_update(identity.to_string());
        content_blocks::hash_body(c, &owner, s(snapshot, "body")?, &mut stamp)?;
        Ok(format!("{:x}", stamp.finalize())[..24].to_owned())
    })
}

fn outline_stamp(c: &Connection, d: &str) -> Result<String> {
    let identity: String = c.query_row(
        "SELECT json_array(hex(p.ai_epoch),d.project_id,d.id,d.revision,d.title)
         FROM documents d JOIN projects p ON p.id=d.project_id WHERE d.id=?1",
        [d], |r| r.get(0),
    )?;
    let mut stamp = Sha256::new().chain_update(identity);
    // Position order and parent IDs determine traversal. Body matches can
    // change filtered pages even when the titles and byte lengths agree.
    let mut st = c.prepare_cached(
        "SELECT json_array(s.id,s.parent_id,s.position,s.revision,s.title),
                b.digest, s.id, s.revision, CASE WHEN b.id IS NULL THEN s.body END
         FROM document_sections s LEFT JOIN temp.outline_bodies b
           ON b.id=s.id AND b.revision=s.revision
         WHERE s.document_id=?1 AND s.archived=0 ORDER BY s.position"
    )?;
    let mut rows = st.query([d])?;
    let mut missing = Vec::new();
    while let Some(row) = rows.next()? {
        stamp.update(row.get_ref(0)?.as_str()?);
        if let Some(digest) = row.get_ref(1)?.as_blob_or_null()? {
            stamp.update(digest);
        } else {
            let digest = Sha256::digest(row.get_ref(4)?.as_str()?);
            stamp.update(digest);
            missing.push((row.get::<_, String>(2)?, row.get::<_, i64>(3)?, digest));
        }
    }
    if !missing.is_empty() {
        let mut save = c.prepare("INSERT OR REPLACE INTO temp.outline_bodies VALUES(?,?,?)")?;
        for (id, revision, digest) in missing {
            save.execute(params![id, revision, &digest[..]])?;
        }
    }
    Ok(format!("{:x}", stamp.finalize())[..24].to_owned())
}

// Only the desktop-to-bridge response carries these stamps. Size the public
// response first and fingerprint only the sections actually returned.
fn shared_sections(c: &mut Connection, p: &str, m: &str, a: &Value) -> Result<Value> {
    // Validate the observed version, perform any write and derive its receipt
    // in the same snapshot. A failed stamp must not leave a committed edit.
    let tx = c.transaction()?;
    let mut result = match m {
        "document.shared.update" => shared_section_update(&tx, p, a)?,
        "document.shared.create" => shared_section_create(&tx, p, a)?,
        _ => shared_document(&tx, p, m, a)?,
    };
    if a["trackRevisions"] == true {
        let d = id(a, "documentId")?;
        let attach = |v: &mut Value| -> Result<()> {
            v["revisionPin"] = json!(section_pin(&tx, p, d, v)?);
            Ok(())
        };
        if let Some(items) = result.get_mut("items").and_then(Value::as_array_mut) {
            for item in items { attach(item)?; }
        } else if m == "document.shared.get" && a["revisionPin"].is_string() {
            result["revisionPin"] = a["revisionPin"].clone();
        } else {
            attach(&mut result)?;
        }
    }
    tx.commit()?;
    Ok(result)
}

fn read_blocks(c:&Connection,p:&str,a:&Value,shared:bool)->Result<Value>{
    let d=id(a,"documentId")?;
    let i=id(a,"id")?;
    let document=doc(c,p,d)?;
    let current=section(c,d,i)?;
    if shared || a["activeRuntime"]==true { active(&document)?; active(&current)?; }
    const HISTORY:&str="SELECT snapshot FROM document_history
        WHERE project_id=? AND document_id=? AND record_id=? AND record_kind='section' AND revision=?";
    let parent=content_blocks::revision(c,a,current,HISTORY,&[&p,&d,&i])?;
    if shared { active(&parent)?; }
    let owner=content_blocks::Owner{project:p,kind:"section",id:i};
    let before = if a["sinceRevision"].is_string(){
        let before=content_blocks::revision(c,&json!({"revision":a["sinceRevision"]}),parent.clone(),HISTORY,&[&p,&d,&i])?;
        if shared { active(&before)?; }
        Some(before)
    } else { None };
    content_blocks::read_parent(c,&owner,&parent,before.as_ref(),a,shared)
}

pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    match m{
        "document.shared.outline"|"document.shared.get"|"document.shared.update"|"document.shared.create"=>shared_sections(c,p,m,a),
        "document.shared.blocks.read"=>read_blocks(c,p,a,true),
        "document.shared.blocks.search"=>{let d=id(a,"documentId")?;active(&doc(c,p,d)?)?;content_blocks::index::search(c,p,Some(d),a)},
        "document.section.blocks.read"=>read_blocks(c,p,a,false),
        "document.list"=>{
            get_project(c,p)?;let(l,o)=page(a);let q=a.get("query").and_then(Value::as_str).unwrap_or("");ensure!(q.len()<=512,"Search too long");
            let archived=a.get("archived").and_then(Value::as_bool).unwrap_or(false);
            let mut st=c.prepare(&format!("SELECT {DOC} FROM documents WHERE project_id=?1 AND archived=?2 AND (?3='' OR search_text_contains(title||' '||summary,?3)) ORDER BY title COLLATE NOCASE,id LIMIT ?4 OFFSET ?5"))?;
            let items=st.query_map(params![p,archived,super::fold_search_text(q),l+1,o],doc_row)?.collect::<rusqlite::Result<Vec<_>>>()?;Ok(paged(items,l,o))
        },
        "document.get"=>doc(c,p,id(a,"id")?),
        "document.save"=>save_doc(c,p,a),
        "document.archive"=>archive_doc(c,p,a,true),
        "document.restore"=>archive_doc(c,p,a,false),
        "document.sections"=>sections(c,p,a),
        "document.section.get"=>{let d=id(a,"documentId")?;doc(c,p,d)?;section(c,d,id(a,"id")?)},
        "document.section.save"=>save_section(c,p,a),
        "document.section.move"=>move_section(c,p,a),
        "document.section.archive"=>archive_section(c,p,a,true),
        "document.section.restore"=>archive_section(c,p,a,false),
        "document.import"=>import_markdown(c,p,Path::new(field(a,"path",16384,true)?)),
        "document.import.word"=>import_word(c,p,a),
        "document.export"=>export_markdown(c,p,id(a,"documentId")?,Path::new(field(a,"path",16384,true)?)),
        "document.history"=>{
            let d=id(a,"documentId")?;doc(c,p,d)?;let i=id(a,"id")?;let kind=s(a,"recordKind")?;
            if kind=="document"{ensure!(i==d,"Invalid document identity");}else{ensure!(kind=="section","Invalid record kind");section(c,d,i)?;}
            let(l,o)=page(a);let l=l.min(3);
            let mut st=c.prepare("SELECT snapshot FROM document_history WHERE project_id=? AND document_id=? AND record_id=? AND record_kind=? ORDER BY revision DESC LIMIT ? OFFSET ?")?;
            let items=st.query_map(params![p,d,i,kind,l+1,o],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?.into_iter().map(|s|serde_json::from_str::<Value>(&s).map_err(Into::into)).collect::<Result<Vec<_>>>()?;
            Ok(paged(items,l,o))
        },
        _=>bail!("Unknown document operation")
    }
}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    write!(out,",\"documents\":{{")?;
    for (idx,(key,sql)) in [
        ("records",format!("SELECT {DOC} FROM documents WHERE project_id=? ORDER BY id")),
        ("sections",format!("SELECT {} FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=? ORDER BY s.document_id,s.position",SECTION.split(',').map(|v|format!("s.{v}")).collect::<Vec<_>>().join(","))),
        ("history","SELECT snapshot FROM document_history WHERE project_id=? ORDER BY document_id,record_kind,record_id,revision".into())
    ].into_iter().enumerate(){
        if idx>0{write!(out,",")?;}write!(out,"\"{key}\":[")?;
        let mut st=c.prepare(&sql)?;let mut rows=st.query([p])?;let mut first=true;
        while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;let value=match idx{0=>doc_row(r)?,1=>section_row(r)?,_=>serde_json::from_str(&r.get::<_,String>(0)?)?};serde_json::to_writer(&mut *out,&value)?;}
        write!(out,"]")?;
    }
    write!(out,"}}")?;Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    fn uid()->String{Uuid::new_v4().to_string()}
    fn project(c:&mut Connection)->String{super::super::dispatch(c,"project.create",&json!({"name":"Document fixture"})).unwrap()["id"].as_str().unwrap().to_owned()}
    fn create(c:&mut Connection,p:&str,d:&str,title:&str,parent:Option<&str>)->Value{
        dispatch(c,"document.section.save",&json!({"projectId":p,"documentId":d,"id":uid(),"title":title,"parentId":parent,"body":"Body 🌊"})).unwrap()
    }
    #[test]fn hierarchy_scoped_reorder_archive_and_history(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);let d=uid();
        dispatch(&mut c,"document.save",&json!({"projectId":p,"id":d,"title":"Manual","summary":""})).unwrap();
        let a=create(&mut c,&p,&d,"A",None);let b=create(&mut c,&p,&d,"B",None);let child=create(&mut c,&p,&d,"Child",a["id"].as_str());
        assert!(dispatch(&mut c,"document.section.move",&json!({"projectId":p,"documentId":d,"id":a["id"],"revision":"1","mode":"parent","parentId":child["id"]})).is_err());
        assert!(dispatch(&mut c,"document.section.archive",&json!({"projectId":p,"documentId":d,"id":a["id"],"revision":"1"})).is_err());
        dispatch(&mut c,"document.section.move",&json!({"projectId":p,"documentId":d,"id":b["id"],"revision":"1","mode":"up"})).unwrap();
        let tree=dispatch(&mut c,"document.sections",&json!({"projectId":p,"documentId":d})).unwrap();assert_eq!(tree["items"][0]["id"],b["id"]);assert_eq!(tree["items"][2]["depth"],2);assert!(tree["items"][2].get("body").is_none());
        let mut edit=child.clone();edit["projectId"]=json!(p);edit["body"]=json!("Revised");assert_eq!(dispatch(&mut c,"document.section.save",&edit).unwrap()["revision"],"2");assert!(dispatch(&mut c,"document.section.save",&edit).is_err());
        assert!(dispatch(&mut c,"document.section.get",&json!({"projectId":q,"documentId":d,"id":child["id"]})).is_err());
        let history=dispatch(&mut c,"document.history",&json!({"projectId":p,"documentId":d,"id":child["id"],"recordKind":"section"})).unwrap();assert_eq!(history["items"][1]["body"],"Body 🌊");
    }
    #[test]
    fn document_search_folds_accents_without_changing_original_byte_offsets() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let d = uid();
        dispatch(&mut c, "document.save", &json!({
            "projectId":p,"id":d,"title":"ÉCHANTILLON guide","summary":""
        })).unwrap();

        let first = uid();
        let second = uid();
        let prefix = "Start 🧭 café. Καλημέρα. ";
        let second_prefix = "Follow-up 🌊 ";
        let expected = "ÉCHANTILLON utile";
        for (id, body) in [
            (&first, format!("{prefix}{expected}")),
            (&second, format!("{second_prefix}E\u{301}CHANTILLON traité")),
        ] {
            dispatch(&mut c, "document.section.save", &json!({
                "projectId":p,"documentId":d,"id":id,"title":"Procedure","body":body
            })).unwrap();
        }

        for query in ["échantillon", "echantillon", "ÉCHANTILLON"] {
            let docs = dispatch(&mut c, "document.list", &json!({"projectId":p,"query":query})).unwrap();
            assert_eq!(docs["items"][0]["id"], d);
            let mut input = json!({"projectId":p,"documentId":d,"query":query,"limit":1,"budgetBytes":1024});
            let current = dispatch(&mut c, "document.shared.outline", &input).unwrap();
            assert_eq!(current["items"][0]["id"], first);
            assert_eq!(current["items"][0]["bodyOffset"], prefix.len());
            assert!(current["items"][0].get("body").is_none());

            input["offset"] = current["nextOffset"].clone();
            input["outlineRevision"] = current["outlineRevision"].clone();
            let next = dispatch(&mut c, "document.shared.outline", &input).unwrap();
            assert_eq!(next["items"][0]["id"], second);
            assert_eq!(next["items"][0]["bodyOffset"], second_prefix.len());

            let body = dispatch(&mut c, "document.shared.get", &json!({
                "projectId":p,"documentId":d,"id":first,"revision":"1","bodyOffset":prefix.len(),"budgetBytes":1024
            })).unwrap();
            assert_eq!(body["value"], expected);
        }
        // A reordered non-Latin combining mark anchors in the original cluster.
        let prefix = "Start 🧭 ";
        let text = format!("{prefix}α\u{315}\u{301}");
        assert_eq!(super::super::folded_match_offset(&text, "\u{301}"), Some(prefix.len()));
    }

    #[test]fn shared_sections_scope_revision_and_budget(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);let d=uid();let private=uid();
        for (project,doc) in [(&p,&d),(&q,&private)]{dispatch(&mut c,"document.save",&json!({"projectId":project,"id":doc,"title":"Manual","summary":""})).unwrap();}
        let a=create(&mut c,&p,&d,"Shared A",None);let b=create(&mut c,&p,&d,"Shared B",None);
        let hidden=create(&mut c,&q,&private,"Private",None);
        let page=dispatch(&mut c,"document.shared.outline",&json!({"projectId":p,"documentId":d,"limit":1,"budgetBytes":1024})).unwrap();
        assert!(context::fits(&page,1024).unwrap());assert_eq!(page["items"][0]["id"],a["id"]);assert!(page["items"][0].get("body").is_none());
        assert!(dispatch(&mut c,"document.shared.get",&json!({"projectId":p,"documentId":d,"id":hidden["id"]})).is_err());
        assert!(dispatch(&mut c,"document.shared.outline",&json!({"projectId":p,"documentId":private})).is_err());
        let mut edit=b.clone();edit["projectId"]=json!(p);edit["body"]=json!("🌊 \"\\\n".repeat(900));
        let expected=edit["body"].as_str().unwrap().to_owned();dispatch(&mut c,"document.section.save",&edit).unwrap();
        assert!(dispatch(&mut c,"document.shared.outline",&json!({"projectId":p,"documentId":d,"offset":1,"outlineRevision":page["outlineRevision"]})).is_err());
        let mut args=json!({"projectId":p,"documentId":d,"id":b["id"],"revision":"2","bodyOffset":0,"budgetBytes":1024});
        let mut body=String::new();loop{let r=dispatch(&mut c,"document.shared.get",&args).unwrap();assert!(context::fits(&r,1024).unwrap());body.push_str(r["value"].as_str().unwrap());if let Some(next)=r["nextOffset"].as_u64(){assert!(next>args["bodyOffset"].as_u64().unwrap());args["bodyOffset"]=json!(next);}else{break;}}
        assert_eq!(body,expected);
        args["bodyOffset"]=json!(-5);
        let tail=dispatch(&mut c,"document.shared.get",&args).unwrap();
        assert_eq!(tail["value"],"🌊 \"\\\n");
        assert_eq!(tail["bodyOffset"],expected.len()-"🌊 \"\\\n".len());
        assert!(tail["nextOffset"].is_null());
        let match_page=dispatch(&mut c,"document.shared.outline",&json!({"projectId":p,"documentId":d,"query":"\""})).unwrap();
        assert_eq!(match_page["items"][0]["bodyOffset"],"🌊 ".len() as u64);
        dispatch(&mut c,"document.archive",&json!({"projectId":p,"id":d,"revision":"1"})).unwrap();
        assert!(dispatch(&mut c,"document.shared.get",&args).is_err());
    }
    #[test]
    fn scoped_outline_preserves_document_depth_and_filters_before_paging() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let d = uid();
        let other = uid();
        for doc in [&d,&other] {
            dispatch(&mut c,"document.save",&json!({"projectId":p,"id":doc,"title":"Manual","summary":""})).unwrap();
        }
        let root = create(&mut c,&p,&d,"Region",None);
        let group = create(&mut c,&p,&d,"Dispatch",root["id"].as_str());
        let first = create(&mut c,&p,&d,"Exception",group["id"].as_str());
        let nested = create(&mut c,&p,&d,"Escalation",group["id"].as_str());
        let second = create(&mut c,&p,&d,"Exception",nested["id"].as_str());
        create(&mut c,&p,&d,"Exception",root["id"].as_str());
        let foreign = create(&mut c,&p,&other,"Dispatch",None);
        let mut args = json!({"projectId":p,"documentId":d,"ancestorId":group["id"],"query":"Exception","limit":1});
        let page = dispatch(&mut c,"document.shared.outline",&args).unwrap();
        assert_eq!(page["items"][0]["id"],first["id"]);
        assert_eq!(page["items"][0]["depth"],3);
        args["outlineRevision"] = page["outlineRevision"].clone();
        args["offset"] = page["nextOffset"].clone();
        let rest = dispatch(&mut c,"document.shared.outline",&args).unwrap();
        assert_eq!(rest["items"][0]["id"],second["id"]);
        assert_eq!(rest["items"][0]["depth"],4);
        assert!(rest["nextOffset"].is_null());
        create(&mut c,&p,&d,"Later",group["id"].as_str());
        assert!(dispatch(&mut c,"document.shared.outline",&args).is_err());
        args["offset"] = json!(0);
        args["ancestorId"] = foreign["id"].clone();
        assert!(dispatch(&mut c,"document.shared.outline",&args).is_err());
        args["ancestorId"] = first["id"].clone();
        assert_eq!(dispatch(&mut c,"document.shared.outline",&args).unwrap()["items"],json!([]));
        dispatch(&mut c,"document.section.archive",&json!({"projectId":p,"documentId":d,"id":first["id"],"revision":"1"})).unwrap();
        assert!(dispatch(&mut c,"document.shared.outline",&args).is_err());
    }
    #[test]
    fn outline_pages_and_creates_reject_diverging_copies_with_equal_revision_totals() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c);
        let d = uid();
        dispatch(c, "document.save", &json!({"projectId":p,"id":d,"title":"Manual","summary":""}))?;
        let first = create(c, &p, &d, "North", None);
        let parent = create(c, &p, &d, "Transfers", None);
        let edit = |c: &mut Connection, title: &str| dispatch(c, "document.section.save", &json!({
            "projectId":p,"documentId":d,"id":parent["id"],"revision":"1","title":title,"body":"Plan"
        }));

        // Two independent edits starting from the same closed workspace.
        let dir = tempfile::tempdir()?;
        let temp = dir.path().join("manual.sqlite");
        c.execute("VACUUM INTO ?1", [temp.to_str().unwrap()])?;
        let mut other = open(&temp)?;
        assert_eq!(outline_stamp(c, &d)?, outline_stamp(&other, &d)?);
        edit(c, "Route 17")?;
        let page = json!({"projectId":p,"documentId":d,"limit":1});
        let before = dispatch(c, "document.shared.outline", &page)?;
        assert_eq!(before["items"][0]["id"], first["id"]);
        edit(&mut other, "Route 42")?;
        let mut next = page.clone();
        next["offset"] = before["nextOffset"].clone();
        next["outlineRevision"] = before["outlineRevision"].clone();
        let pending = json!({"projectId":p,"documentId":d,"parentId":parent["id"],"id":uid(),
            "outlineRevision":before["outlineRevision"],"title":"Train 17","body":"Transfer notes"});
        for (method, args) in [("document.shared.outline", &next), ("document.shared.create", &pending)] {
            let err = dispatch(&mut other, method, args).unwrap_err();
            assert!(err.to_string().contains("Document outline changed"), "{err}");
        }
        assert!(section(&other, &d, s(&pending, "id")?).is_err());
        next["outlineRevision"] = dispatch(&mut other, "document.shared.outline", &page)?["outlineRevision"].clone();
        assert_eq!(dispatch(&mut other, "document.shared.outline", &next)?["items"][0]["title"], "Route 42");

        // Same titles, IDs, revisions and byte counts, different search results.
        for (db, body) in [(&mut *c, "West"), (&mut other, "East")] {
            dispatch(db, "document.section.save", &json!({
                "projectId":p,"documentId":d,"id":parent["id"],"revision":"2","title":"Transfer","body":body
            }))?;
        }
        let west = outline_stamp(c, &d)?;
        let east = outline_stamp(&other, &d)?;
        assert_ne!(west, east);
        drop(other);
        let mut other = open(&temp)?;
        assert_eq!(outline_stamp(&other, &d)?, east);

        // A section can be read with or without a preceding outline. The
        // bridge keeps the same private stamp in either case.
        let head = json!({"projectId":p,"documentId":d,"id":parent["id"],"trackRevisions":true});
        let meta = dispatch(c, "document.shared.get", &head)?;
        assert!(meta["revisionPin"].is_string());
        let outline = dispatch(c, "document.shared.outline", &json!({
            "projectId":p,"documentId":d,"trackRevisions":true
        }))?;
        assert_eq!(outline["items"][1]["revisionPin"], meta["revisionPin"]);
        let mut window = head.clone();
        window["revision"] = meta["revision"].clone();
        window["bodyOffset"] = json!(1);
        window["revisionPin"] = meta["revisionPin"].clone();
        let mut edit = head.clone();
        edit["revision"] = meta["revision"].clone();
        edit["revisionPin"] = meta["revisionPin"].clone();
        edit["body"] = json!("Changed");
        for (method, args) in [("document.shared.get", &window), ("document.shared.update", &edit)] {
            let err = dispatch(&mut other, method, args).unwrap_err();
            assert!(err.to_string().contains("Section changed"), "{err}");
        }
        assert_eq!(outline_stamp(&other, &d)?, east);
        let here = dispatch(&mut other, "document.shared.get", &head)?;
        assert_ne!(here["revisionPin"], meta["revisionPin"]);
        window["revisionPin"] = here["revisionPin"].clone();
        assert_eq!(dispatch(&mut other, "document.shared.get", &window)?["value"], "ast");
        create(c, &p, &d, "Unrelated", None);
        window["revisionPin"] = meta["revisionPin"].clone();
        assert_eq!(dispatch(c, "document.shared.get", &window)?["value"], "est");
        let receipt = dispatch(c, "document.shared.update", &edit)?;
        assert_eq!(receipt["revision"], "4");
        assert_ne!(receipt["revisionPin"], meta["revisionPin"]);
        assert_eq!(receipt["revisionPin"], dispatch(c, "document.shared.get", &head)?["revisionPin"]);
        Ok(())
    }

    #[test]
    fn mixed_section_retry_survives_bridge_change() -> Result<()> {
        let c = &mut init(Connection::open_in_memory()?)?;
        let p = project(c);
        let d = uid();
        dispatch(c, "document.save", &json!({"projectId":p,"id":d,"title":"Manual","summary":""}))?;
        for tracked in [true, false] {
            let input = json!({
                "projectId":p,"documentId":d,"id":uid(),"title":"Route","body":"Plan",
                "outlineRevision":outline_stamp(c, &d)?,
                "blockEdits":[{"op":"put","id":uid(),"kind":"diagram","title":"Flow",
                    "summary":"","payload":{"source":"flowchart LR\nA-->B"}}]
            });
            let mut tracked_input = input.clone();
            tracked_input["trackRevisions"] = json!(true);
            let create = "document.shared.create";
            let request = |track: bool| if track { &tracked_input } else { &input };
            let mut first = dispatch(c, create, request(tracked))?;
            let mut retry = dispatch(c, create, request(!tracked))?;
            assert_eq!(first["revisionPin"].is_string(), tracked);
            assert_eq!(retry["revisionPin"].is_string(), !tracked);
            for receipt in [&mut first, &mut retry] {
                receipt.as_object_mut().unwrap().remove("revisionPin");
            }
            assert_eq!(first, retry);
            assert_eq!(first["blocks"][0]["revision"], "1");
        }
        Ok(())
    }

    #[test]fn shared_section_create_is_scoped_revisioned_and_retry_safe(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);let d=uid();let private=uid();
        for (project,doc) in [(&p,&d),(&q,&private)]{dispatch(&mut c,"document.save",&json!({"projectId":project,"id":doc,"title":"Manual","summary":""})).unwrap();}
        let parent=create(&mut c,&p,&d,"Parent",None);let hidden=create(&mut c,&q,&private,"Private",None);
        let stamp=outline_stamp(&c,&d).unwrap();let id=uid();
        let args=json!({"projectId":p,"documentId":d,"id":id,"outlineRevision":stamp,"parentId":parent["id"],"title":"New section","body":"Body"});
        let first=dispatch(&mut c,"document.shared.create",&args).unwrap();assert_eq!(first["revision"],"1");assert_ne!(first["outlineRevision"],args["outlineRevision"]);
        assert_eq!(dispatch(&mut c,"document.shared.create",&args).unwrap(),first);
        let mut stale=args.clone();stale["id"]=json!(uid());assert!(dispatch(&mut c,"document.shared.create",&stale).is_err());
        let mut collision=args.clone();collision["body"]=json!("Different");assert!(dispatch(&mut c,"document.shared.create",&collision).is_err());
        let mut foreign=args.clone();foreign["id"]=json!(uid());foreign["outlineRevision"]=first["outlineRevision"].clone();foreign["parentId"]=hidden["id"].clone();assert!(dispatch(&mut c,"document.shared.create",&foreign).is_err());
        foreign["documentId"]=json!(private);assert!(dispatch(&mut c,"document.shared.create",&foreign).is_err());
        let v=section(&c,&d,&id).unwrap();assert_eq!(v["parentId"],parent["id"]);assert_eq!(v["body"],"Body");
        let history=dispatch(&mut c,"document.history",&json!({"projectId":p,"documentId":d,"id":id,"recordKind":"section"})).unwrap();assert_eq!(history["items"].as_array().unwrap().len(),1);
    }
    #[test]
    fn section_passage_edit_preserves_order_history_and_other_text() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let d = uid();
        dispatch(&mut c,"document.save",&json!({"projectId":p,"id":d,"title":"Manual","summary":""})).unwrap();
        let parent = create(&mut c,&p,&d,"Part",None);
        let row = create(&mut c,&p,&d,"Handoff",parent["id"].as_str());
        let mut update = json!({"projectId":p,"documentId":d,"id":row["id"],"revision":"1",
            "title":"Receipt","bodyEdit":{"oldText":"🌊","newText":"été à 東京"}});
        let stamp = outline_stamp(&c,&d).unwrap();
        for patch in [json!({"body":"conflict"}), json!({"bodyEdit":{"oldText":"absent","newText":"oops"}}),
                      json!({"revision":"2"}), json!({"title":"two\nlines"})] {
            let mut bad = update.clone();
            for (key,value) in patch.as_object().unwrap(){bad[key]=value.clone();}
            assert!(dispatch(&mut c,"document.shared.update",&bad).is_err());
        }
        assert_eq!(outline_stamp(&c,&d).unwrap(),stamp);
        let receipt = dispatch(&mut c,"document.shared.update",&update).unwrap();
        assert_eq!(receipt["revision"],"2");
        let saved = section(&c,&d,row["id"].as_str().unwrap()).unwrap();
        assert_eq!(saved["body"],"Body été à 東京");
        assert_eq!(saved["title"],"Receipt");
        assert_eq!(saved["parentId"],parent["id"]);
        assert_eq!(saved["position"],row["position"]);
        update["revision"]=receipt["revision"].clone();
        update["bodyEdit"]=json!({"oldText":"été","newText":"été"});
        assert_eq!(dispatch(&mut c,"document.shared.update",&update).unwrap(),receipt);
        let history=dispatch(&mut c,"document.history",&json!({"projectId":p,"documentId":d,"id":row["id"],"recordKind":"section"})).unwrap();
        assert_eq!(history["items"][1]["body"],"Body 🌊");
    }
    #[test]fn shared_section_write_is_revisioned_scoped_and_preserves_history(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);let d=uid();let private=uid();
        for (project,doc) in [(&p,&d),(&q,&private)]{dispatch(&mut c,"document.save",&json!({"projectId":project,"id":doc,"title":"Manual","summary":""})).unwrap();}
        let parent=create(&mut c,&p,&d,"Parent",None);let a=create(&mut c,&p,&d,"Section",parent["id"].as_str());let hidden=create(&mut c,&q,&private,"Private",None);
        let args=json!({"projectId":p,"documentId":d,"id":a["id"],"revision":"1","body":"New body"});
        let receipt=dispatch(&mut c,"document.shared.update",&args).unwrap();assert_eq!(receipt["revision"],"2");assert_eq!(receipt["saved"],true);assert!(receipt.get("body").is_none());
        let saved=section(&c,&d,a["id"].as_str().unwrap()).unwrap();assert_eq!(saved["title"],"Section");assert_eq!(saved["body"],"New body");assert_eq!(saved["parentId"],parent["id"]);
        let outline=outline_stamp(&c,&d).unwrap();
        let same=json!({"projectId":p,"documentId":d,"id":a["id"],"revision":"2","title":" Section ","body":"New body"});
        assert_eq!(dispatch(&mut c,"document.shared.update",&same).unwrap(),receipt);
        assert_eq!(outline_stamp(&c,&d).unwrap(),outline);
        assert!(dispatch(&mut c,"document.shared.update",&args).is_err());
        let mut invalid=args.clone();invalid["id"]=hidden["id"].clone();assert!(dispatch(&mut c,"document.shared.update",&invalid).is_err());
        invalid["documentId"]=json!(private);assert!(dispatch(&mut c,"document.shared.update",&invalid).is_err());
        invalid=args.clone();invalid["revision"]=Value::Null;assert!(dispatch(&mut c,"document.shared.update",&invalid).is_err());
        invalid=args.clone();invalid["id"]=json!(uid());assert!(dispatch(&mut c,"document.shared.update",&invalid).is_err());
        let title=json!({"projectId":p,"documentId":d,"id":a["id"],"revision":"2","title":"Renamed"});
        assert_eq!(dispatch(&mut c,"document.shared.update",&title).unwrap()["revision"],"3");
        assert_eq!(section(&c,&d,a["id"].as_str().unwrap()).unwrap()["body"],"New body");
        let history=dispatch(&mut c,"document.history",&json!({"projectId":p,"documentId":d,"id":a["id"],"recordKind":"section"})).unwrap();assert_eq!(history["items"][2]["body"],"Body 🌊");
        dispatch(&mut c,"document.section.archive",&json!({"projectId":p,"documentId":d,"id":a["id"],"revision":"3"})).unwrap();
        let mut archived=title;archived["revision"]=json!("4");assert!(dispatch(&mut c,"document.shared.update",&archived).is_err());
    }
    #[test]fn markdown_fences_import_dedupe_and_export(){
        let input="Intro\r\n# A\r\nText\r\n~~~rust\r\n# Not heading\r\n~~~\r\n### Child ###\r\nChild body\r\n# B\r\nLast";
        let parsed=parse_markdown(input).unwrap();assert_eq!(parsed.len(),4);assert_eq!(parsed[2].parent,Some(1));assert!(parsed[1].body.contains("# Not heading"));assert_eq!(parsed[2].title,"Child");
        let dir=std::env::temp_dir().join(format!("architect-docs-{}",uid()));fs::create_dir(&dir).unwrap();let path=dir.join("Guide.md");fs::write(&path,input).unwrap();
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let first=import_markdown(&mut c,&p,&path).unwrap();assert_eq!(first["sections"],4);
        let again=import_markdown(&mut c,&p,&path).unwrap();assert_eq!(again["document"]["id"],first["document"]["id"]);assert_eq!(again["alreadyImported"],true);
        let out=dir.join("out.md");export_markdown(&mut c,&p,first["document"]["id"].as_str().unwrap(),&out).unwrap();
        let exported=fs::read_to_string(&out).unwrap();assert!(exported.contains("## Child"));assert!(exported.contains("# Not heading"));assert!(export_markdown(&mut c,&p,first["document"]["id"].as_str().unwrap(),&out).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn imports_top_level_atx_and_setext_headings_without_losing_body_bytes() {
        let input = concat!(
            "---\r\n", "title: Field notes\r\n", "---\r\n", "\r\n",
            "Overview of\r\n", "the café\r\n", "============\r\n",
            "Body α\r\n", "\r\n",
            "---\r\n",
            "<!--\r\n", "# Comment heading\r\n", "-->\r\n", "\r\n",
            "    # Code heading\r\n", "\r\n",
            "> # Quoted heading\r\n", "\r\n",
            "- # List heading\r\n", "\r\n", "***\r\n", "\r\n",
            "  Details\r\n", "  -------\r\n",
            "First paragraph\r\n", "\r\n",
            "   # Final ###\r\n", "End"
        );
        let temp = std::env::temp_dir().join(format!("architect-heading-import-{}.md", uid()));
        fs::write(&temp, input).unwrap();
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let result = import_markdown(&mut c, &p, &temp).unwrap();
        fs::remove_file(temp).unwrap();
        let id = result["document"]["id"].as_str().unwrap();
        let outline = dispatch(&mut c, "document.sections", &json!({"projectId":p,"documentId":id})).unwrap();
        let rows = outline["items"].as_array().unwrap();
        assert_eq!(rows.iter().map(|row| row["title"].as_str().unwrap()).collect::<Vec<_>>(),
            ["Introduction", "Overview of the café", "Details", "Final"]);
        assert_eq!(rows[2]["parentId"], rows[1]["id"]);
        assert!(rows[3]["parentId"].is_null());
        let body = |index: usize| section(&c, id, rows[index]["id"].as_str().unwrap()).unwrap()["body"].clone();
        assert_eq!(body(0), "---\r\ntitle: Field notes\r\n---\r\n\r\n");
        assert_eq!(body(1), concat!(
            "Body α\r\n\r\n---\r\n",
            "<!--\r\n# Comment heading\r\n-->\r\n\r\n",
            "    # Code heading\r\n\r\n",
            "> # Quoted heading\r\n\r\n",
            "- # List heading\r\n\r\n***\r\n\r\n"
        ));
        assert_eq!(body(2), "First paragraph\r\n\r\n");
        assert_eq!(body(3), "End");
    }
    #[test]
    fn heading_reads_use_the_import_parser_without_import_limits() {
        let text = "---\rtitle: Plan\r---\r\rChange log\r==========\r## Review\r# End";
        assert_eq!(&text[heading_range(text,"Change log").unwrap()], "Change log\r==========\r## Review\r");
        for text in ["# Plan\n## Plan\n", "    # Plan\n", "> # Plan\n", "- # Plan\n",
            "<!--\n# Plan\n-->\n", "~~~\n# Plan\n~~~", "# Plan B"] {
            assert!(heading_range(text,"Plan").is_err());
        }
        let long = format!("# {}\n# Plan\nBody", "A".repeat(300));
        assert_eq!(&long[heading_range(&long,"Plan").unwrap()], "# Plan\nBody");
        assert!(parse_markdown(&long).is_err());
        assert_eq!(parse_markdown("##\n").unwrap()[0].title, "Untitled section");
        assert!(heading_range("##\n","Untitled section").is_err());
    }

    #[test]fn markdown_accepts_mixed_line_endings_without_changing_bodies(){
        let input="Intro\r# First\rBody one\r\n~~~\r# Fenced\r~~~\r## Child\nBody two\r# Last\rFinal body";
        let parsed=parse_markdown(input).unwrap();
        assert_eq!(parsed.iter().map(|section|section.title.as_str()).collect::<Vec<_>>(),["Introduction","First","Child","Last"]);
        assert_eq!(parsed[0].body,"Intro\r");
        assert_eq!(parsed[1].body,"Body one\r\n~~~\r# Fenced\r~~~\r");
        assert_eq!(parsed[2].body,"Body two\r");
        assert_eq!(parsed[2].parent,Some(1));
        assert_eq!(parsed[3].body,"Final body");
    }
    #[test]fn markdown_export_round_trips_titles_with_trailing_hashes(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c);
        let d=uid();
        dispatch(&mut c,"document.save",&json!({"projectId":p,"id":d,"title":"Manual","summary":""})).unwrap();
        let titles=["Item #","###","Language C#","Plain"];
        for title in titles{create(&mut c,&p,&d,title,None);}
        let path=std::env::temp_dir().join(format!("architect-heading-{}.md",uid()));
        export_markdown(&mut c,&p,&d,&path).unwrap();
        let exported=fs::read_to_string(&path).unwrap();
        fs::remove_file(path).unwrap();
        let (_, mut reader) = document_markdown::Reader::open(std::io::Cursor::new(exported.as_bytes())).unwrap();
        let mut restored = Vec::new();
        while let Some(section) = reader.next().unwrap() { restored.push(section.title); }
        assert_eq!(restored, titles);
        for title in titles {
            assert_eq!(heading(document_markdown::heading_line(title, 1).trim_end()).unwrap().1, title);
        }
    }

    #[test]
    fn markdown_counts_only_active_sections_and_supports_legacy_exports() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("Runbook.md");
        let mut source = init(Connection::open_in_memory()?)?;
        let p = project(&mut source);
        let d = uid();
        dispatch(&mut source, "document.save", &json!({"projectId":p,"id":d,"title":"Runbook","summary":""}))?;
        let archived = create(&mut source, &p, &d, "Replaced", None);
        dispatch(&mut source, "document.section.archive", &json!({
            "projectId":p,"documentId":d,"id":archived["id"],"revision":"1"
        }))?;
        export_markdown(&mut source, &p, &d, &path)?;
        let mut target = init(Connection::open_in_memory()?)?;
        let q = project(&mut target);
        assert_eq!(import_markdown(&mut target, &q, &path)?["sections"], 0);

        let current = create(&mut source, &p, &d, "Current", None);
        let active = temp.path().join("Current.md");
        export_markdown(&mut source, &p, &d, &active)?;
        let export = fs::read_to_string(&active)?;
        let (_, contents) = export.split_once('\n').unwrap();
        let copy = temp.path().join("Copy.md");
        let mut target = init(Connection::open_in_memory()?)?;
        let q = project(&mut target);
        let mut header = json!({"id":d,"title":"Runbook","summary":""});
        for count in [json!(0), json!(2), json!(-1), json!(null), json!("1"), json!(MAX_SECTIONS + 1)] {
            header["sectionCount"] = count;
            fs::write(&copy, format!("<!-- architect-document-v1 {header} -->\n{contents}"))?;
            assert!(import_markdown(&mut target, &q, &copy).is_err());
        }
        header.as_object_mut().unwrap().remove("sectionCount");
        fs::write(&copy, format!("<!-- architect-document-v1 {header} -->\n{contents}"))?;
        let restored = import_markdown(&mut target, &q, &copy)?;
        assert_eq!(restored["sections"], 1);
        assert_eq!(restored["document"]["id"], d);
        assert_eq!(section(&target, &d, s(&current, "id")?)?["body"], "Body 🌊");
        Ok(())
    }

    #[test]
    fn exported_markdown_restores_stable_section_links_and_exact_bodies() {
        let mut source = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut source);
        let document_id = uid();
        let root = uid();
        let child = uid();
        let body = format!("Intro 🌊\r\n## Authored heading\n[Jump](#{child})\n~~~text\n# Inside fence");
        dispatch(&mut source, "document.save", &json!({
            "projectId":p,"id":document_id,"title":"Reference -- Guide","summary":"Summary 🌊"
        })).unwrap();
        for (id, parent, title, text) in [
            (&root, None, "Primary #", body.as_str()),
            (&child, Some(root.as_str()), "Nested", "Body without final newline"),
        ] {
            dispatch(&mut source, "document.section.save", &json!({
                "projectId":p,"documentId":document_id,"id":id,"parentId":parent,"title":title,"body":text
            })).unwrap();
        }

        let temp = std::env::temp_dir().join(format!("architect-document-roundtrip-{}", uid()));
        fs::create_dir(&temp).unwrap();
        let path = temp.join("Renamed on disk.md");
        export_markdown(&mut source, &p, &document_id, &path).unwrap();
        assert!(fs::read_to_string(&path).unwrap().contains("# Inside fence\n~~~\n\n<!-- architect-section-v1"));

        let mut target = init(Connection::open_in_memory().unwrap()).unwrap();
        let q = project(&mut target);
        let truncated = temp.join("Interrupted export.md");
        let bytes = fs::read_to_string(&path).unwrap();
        let boundaries = bytes.match_indices("<!-- architect-section-v1 ").map(|(start, _)| start);
        for end in boundaries.chain([bytes.len() - 3]) {
            fs::write(&truncated, &bytes[..end]).unwrap();
            assert!(import_markdown(&mut target, &q, &truncated).is_err(), "Accepted {end} bytes");
            for table in ["documents", "document_sections", "document_history"] {
                let count: i64 = target.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap();
                assert_eq!(count, 0, "Partial import committed to {table}");
            }
        }
        let restored = import_markdown(&mut target, &q, &path).unwrap();
        assert_eq!(restored["document"]["id"], document_id);
        assert_eq!(restored["document"]["title"], "Reference -- Guide");
        assert_eq!(restored["document"]["summary"], "Summary 🌊");
        assert_eq!(restored["sections"], 2);
        let restored_root = section(&target, &document_id, &root).unwrap();
        let restored_child = section(&target, &document_id, &child).unwrap();
        assert_eq!(restored_root["body"], body);
        assert_eq!(restored_child["parentId"], root);
        assert_eq!(restored_child["body"], "Body without final newline");
        assert!(import_markdown(&mut target, &q, &path).unwrap()["alreadyImported"].as_bool().unwrap());

        let other_project = project(&mut target);
        assert!(import_markdown(&mut target, &other_project, &path).is_err());
        assert_eq!(target.query_row("SELECT count(*) FROM documents", [], |row| row.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(target.query_row("SELECT count(*) FROM document_sections", [], |row| row.get::<_, i64>(0)).unwrap(), 2);
        fs::remove_dir_all(temp).unwrap();
    }
}
