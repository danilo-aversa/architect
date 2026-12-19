//! Read-only repository inventory. Disposable, bounded in-memory cache.
use super::*;
#[path="git_worktree.rs"] mod git_worktree;
use git_worktree::Location as GitLocation;
#[path="repository_aliases.rs"] mod repository_aliases;
#[path="git_history.rs"] mod git_history;
#[path="repository_text.rs"] mod repository_text;
#[path="repository_delta.rs"] mod repository_delta;
#[path="rust_modules.rs"] mod rust_modules;
use semantic::{Analysis,Grammar,MAX_FACTS_TOTAL,MAX_CALLS_TOTAL,MAX_REFERENCES_TOTAL};
use repository_watch::{DirtyPaths,RepoWatch};
use ignore::WalkBuilder;
use sha2::{Digest,Sha256};
use std::collections::HashMap;
use std::path::{Component,PathBuf};
use std::sync::{Arc,Mutex,OnceLock,atomic::{AtomicBool,AtomicU64,AtomicUsize,Ordering}};
use std::time::{Instant,SystemTime};

const MAX_FILES:usize=30_000;
const MAX_ENTRIES:u64=100_000;
const MAX_PATH_BYTES:usize=12*1024*1024;
const MAX_FILE:u64=1024*1024;
const MAX_SCAN_BYTES:u64=128*1024*1024;
const MAX_CACHE:usize=4;
const PREVIEW_BYTES:usize=24*1024;
const MAX_DISK_CACHE:u64=32*1024*1024;
static DISK_CACHE:OnceLock<(PathBuf,String)>=OnceLock::new();
pub(super) fn configure_cache(dir:&Path,db:&Path)->Result<()>{
    let meta=fs::symlink_metadata(dir)?;ensure!(meta.is_dir()&&!linked(&meta),"Unsafe repository cache directory");
    let dir=dir.canonicalize()?;let db=db.canonicalize()?;
    let key=hash(db.to_string_lossy().as_bytes());
    DISK_CACHE.set((dir,key)).map_err(|_|anyhow!("Repository cache already configured"))
}
fn disk_cache_file(p:&str,root:&Path)->Option<PathBuf>{
    let (dir,key)=DISK_CACHE.get()?;
    let identity=cache_identity(p,root);let slot=identity.as_bytes()[0]%4;
    Some(dir.join(format!("architect-repository-{key}-{slot}.json")))
}
fn cache_identity(p:&str,root:&Path)->String{hash(format!("{p}\0{}",root.to_string_lossy()).as_bytes())}
fn load_disk_cache(path:&Path,identity:&str)->HashMap<String,Value>{
    let load=||->Result<HashMap<String,Value>>{
        let meta=fs::symlink_metadata(path)?;ensure!(meta.is_file()&&!linked(&meta)&&meta.len()<=MAX_DISK_CACHE,"Unsafe or oversized repository cache");
        let mut f=fs::File::open(path)?;let mut data=Vec::new();(&mut f).take(MAX_DISK_CACHE+1).read_to_end(&mut data)?;
        ensure!(data.len() as u64<=MAX_DISK_CACHE,"Oversized repository cache");
        let v:Value=serde_json::from_slice(&data)?;
        ensure!(v["version"]==semantic::VERSION&&v["identity"]==identity,"Stale repository cache");
        let entries=v["entries"].as_object().ok_or_else(||anyhow!("Invalid repository cache"))?;
        ensure!(entries.len()<=MAX_FILES,"Oversized repository cache");
        Ok(entries.iter().filter(|(k,_)|k.len()<=4096).map(|(k,v)|(k.clone(),v.clone())).collect())
    };load().unwrap_or_default()
}
fn cache_fact(v:&Value,data:&[u8])->Option<semantic::Fact>{
    let kind=match v["kind"].as_str()?{
        "function"=>"function","struct"=>"struct","enum"=>"enum","union"=>"union","trait"=>"trait","type"=>"type","constant"=>"constant","static"=>"static","module"=>"module","macro"=>"macro","class"=>"class","interface"=>"interface","method"=>"method","variable"=>"variable","use"=>"use","import"=>"import","re-export"=>"re-export","call"=>"call","type use"=>"type use","struct construction"=>"struct construction","struct pattern"=>"struct pattern",_=>return None};
    let range=|v:&Value|->Option<semantic::Range>{
        let start=usize::try_from(v["startByte"].as_u64()?).ok()?;let end=usize::try_from(v["endByte"].as_u64()?).ok()?;
        let line=usize::try_from(v["line"].as_u64()?).ok()?;let column=usize::try_from(v["byteColumn"].as_u64()?).ok()?;
        if start>end||end>data.len()||line==0||column==0||line>data.len()+1||column>data.len()+1{return None;}
        std::str::from_utf8(data.get(start..end)?).ok()?;
        Some(semantic::Range{start,end,line,column})
    };
    let name=v["name"].as_str()?;if name.is_empty()||name.len()>256||name.chars().any(|ch|ch.is_control()&&!(kind=="use"&&matches!(ch,'\r'|'\n'|'\t'))){return None;}
    let r=range(&v["range"])?;let declaration=range(&v["declarationRange"])?;
    if r.start<declaration.start||r.end>declaration.end{return None;}
    let observed=std::str::from_utf8(&data[r.start..r.end]).ok()?;
    let is_import=matches!(kind,"use"|"import"|"re-export");
    let matches=if matches!(kind,"import"|"re-export"){observed.len()>=2&&observed.get(1..observed.len()-1)==Some(name)}else{observed==name};
    if !matches{return None;}
    let relative_literal=is_import&&kind!="use"&&!name.contains('\\')&&(name.starts_with("./")||name.starts_with("../"));
    let rust_scope=if let Some(value)=v.get("rustScope") {
        let raw=value["modules"].as_array()?;
        if raw.len()>24{return None;}
        let modules=raw.iter().map(|name|semantic::rust_name(name.as_str()?).map(str::to_owned)).collect::<Option<Vec<_>>>()?;
        let data=&value["module"];
        let module=if data.is_null(){None}else{
            if kind!="module" {return None;}
            let path=match data.get("path") {
                None|Some(Value::Null)=>None,
                Some(value)=>{
                    let path=value.as_str()?;
                    if path.is_empty()||path.len()>512||path.starts_with('/')||path.contains(['\\',':','\0']){return None;}
                    Some(path.to_owned())
                }
            };
            Some(semantic::RustModule{inline:data["inline"].as_bool()?,path,
                conditional:data["conditional"].as_bool()?,opaque:data["opaque"].as_bool()?})
        };
        if (kind=="module")!=module.is_some(){return None;}
        Some(semantic::RustScope{modules,module})
    }else{None};
    Some(semantic::Fact{kind,name_words:crate::identifier_search::words(name),name:name.to_owned(),range:r,declaration,is_import,relative_literal,rust_scope})
}
fn cached_analysis(v:&Value,digest:&str,g:Grammar,data:&[u8],remaining:usize)->Option<Analysis>{
    if v["hash"]!=digest||v["language"]!=g.label()||data.len()>semantic::MAX_PARSE_BYTES{return None;}
    let facts=v["facts"].as_array()?;let calls=v["calls"].as_array()?;
    let references = v["references"].as_array()?;
    if facts.len()>semantic::MAX_FACTS_PER_FILE || facts.len()>remaining || calls.len()>semantic::MAX_CALLS_PER_FILE
        || references.len()>semantic::MAX_REFERENCES_PER_FILE || (!g.supports_type_references() && !references.is_empty()) {
        return None;
    }
    let is_reference = |f: &semantic::Fact| matches!(f.kind,"type use"|"struct construction"|"struct pattern");
    let facts=facts.iter().map(|f|cache_fact(f,data).filter(|f|f.kind!="call"&&!is_reference(f))).collect::<Option<Vec<_>>>()?;
    let calls=calls.iter().map(|f|cache_fact(f,data).filter(|f|f.kind=="call")).collect::<Option<Vec<_>>>()?;
    let references=references.iter().map(|f|cache_fact(f,data).filter(|f|is_reference(f)
        && (g==Grammar::Rust || f.kind=="type use"))).collect::<Option<Vec<_>>>()?;
    Some(Analysis{grammar:g,facts,calls,calls_partial:false,references,references_partial:false,status:"complete",syntax_errors:false})
}
fn write_disk_cache(path:&Path,identity:&str,s:&Snapshot)->Result<()>{
    let parent=path.parent().ok_or_else(||anyhow!("Missing cache parent"))?;
    let meta=fs::symlink_metadata(parent)?;ensure!(meta.is_dir()&&!linked(&meta),"Unsafe cache parent");
    let mut entries=serde_json::Map::new();let mut size=1024u64;
    for e in &s.files{
        let (Some(a),Some(digest))=(&e.analysis,&e.hash)else{continue;};
        if a.status!="complete"||a.syntax_errors||a.calls_partial||a.references_partial{continue;}
        let v=json!({"hash":digest,"language":a.grammar.label(),"facts":a.facts.iter().map(semantic::Fact::cache_json).collect::<Vec<_>>(),"calls":a.calls.iter().map(semantic::Fact::json).collect::<Vec<_>>(),
            "references":a.references.iter().map(semantic::Fact::json).collect::<Vec<_>>()});
        size+=serde_json::to_vec(&v)?.len() as u64+serde_json::to_vec(&e.path)?.len() as u64+8;
        if size>MAX_DISK_CACHE-1024{break;}
        entries.insert(e.path.clone(),v);
    }
    let bytes=serde_json::to_vec(&json!({"version":semantic::VERSION,"identity":identity,"entries":entries}))?;
    ensure!(bytes.len() as u64<=MAX_DISK_CACHE,"Repository cache limit");
    let temp=parent.join(format!("architect-repository-{}.tmp",Uuid::new_v4()));
    let result=(||->Result<()>{let mut f=fs::OpenOptions::new().write(true).create_new(true).open(&temp)?;f.write_all(&bytes)?;f.sync_all()?;drop(f);
        if let Ok(m)=fs::symlink_metadata(path){ensure!(m.is_file()&&!linked(&m),"Unsafe cache destination");}
        fs::rename(&temp,path)?;Ok(())})();let _=fs::remove_file(&temp);result
}
#[derive(Clone, Debug, PartialEq, Eq)]
struct Entry{path:String,path_words:Option<Box<str>>,size:u64,modified:Option<SystemTime>,kind:&'static str,hash:Option<String>,syntax_issue:Option<&'static str>,text_index:Option<Arc<repository_text::Index>>,analysis:Option<Arc<Analysis>>,aliases:Option<Arc<std::result::Result<repository_aliases::Config,&'static str>>>}
struct Snapshot{generation:String,created_at_ms:u64,files:Vec<Entry>,delta:Option<repository_delta::Delta>,rust_modules:rust_modules::Graph,semantic_count:usize,semantic_partial:usize,call_count:usize,call_partial:usize,reference_count:usize,reference_partial:usize,text_count:usize,text_partial:usize,partial:bool,errors:u64,changed:u64,removed:u64,read_bytes:u64,elapsed:u64,warm_hits:u64}
impl Snapshot {
    fn repeats_watch_snapshot(&self, previous: &Self) -> bool {
        self.changed == 0 && self.removed == 0 && !self.partial && !previous.partial
            && self.delta.as_ref().is_some_and(|delta| !delta.partial)
            && self.files == previous.files
    }
}
#[derive(Clone)]
struct Job{cancel:Arc<AtomicBool>,visited:Arc<AtomicU64>,found:Arc<AtomicU64>}
struct State{scope_id:String,root:PathBuf,watch:Option<RepoWatch>,snapshot:Option<Arc<Snapshot>>,job:Option<Job>,status:&'static str,error:Option<String>,last_used:Instant}
type Cache=HashMap<String,State>;
static CACHE:OnceLock<Mutex<Cache>>=OnceLock::new();
static ACTIVE_WORKERS:AtomicUsize=AtomicUsize::new(0);
static SCHEDULER:OnceLock<std::result::Result<(),String>>=OnceLock::new();
struct ScanPermit;
impl ScanPermit{
    fn acquire()->Result<Self>{
        ACTIVE_WORKERS.try_update(Ordering::AcqRel,Ordering::Acquire,|n|if n<2{Some(n+1)}else{None})
          .map_err(|_|anyhow!("At most two repository scans can run concurrently"))?;
        Ok(Self)
    }
}
impl Drop for ScanPermit{fn drop(&mut self){ACTIVE_WORKERS.fetch_sub(1,Ordering::AcqRel);}}

fn cache()->&'static Mutex<Cache>{CACHE.get_or_init(||Mutex::new(HashMap::new()))}
fn lock()->Result<std::sync::MutexGuard<'static,Cache>>{cache().lock().map_err(|_|anyhow!("Repository cache unavailable"))}
fn denied(name:&str)->bool{
    let n=name.to_ascii_lowercase();
    if n.starts_with("architect-repository-")&&(n.ends_with(".json")||n.ends_with(".tmp")){return true;}
    [".git",".svn",".hg","node_modules","target","dist","build","out","vendor",".next",".nuxt",".cache","coverage",".venv","venv","__pycache__",".idea",".terraform",".ssh",".aws",".gnupg",".npmrc",".pypirc","credentials","credentials.json","secrets","secrets.json","id_rsa","id_ed25519"].contains(&n.as_str())
      ||n.starts_with("mcp-chat-")||n=="mcp-local.json"||n.starts_with("mcp-local.json.")||n=="mcp-remote.json"||n.starts_with("mcp-remote.json.")||n==".env"||n.starts_with(".env.")||n.ends_with(".pem")||n.ends_with(".pfx")||n.ends_with(".p12")||n.ends_with(".key")||n.ends_with(".sqlite")||n.ends_with(".sqlite-wal")||n.ends_with(".sqlite-shm")
}
fn linked(meta:&fs::Metadata)->bool{
    if meta.file_type().is_symlink(){return true;}
    #[cfg(windows)] {use std::os::windows::fs::MetadataExt;if meta.file_attributes()&0x400!=0{return true;}}
    false
}
fn checked_path(root:&Path,relative:&str)->Result<(PathBuf,fs::Metadata)>{
    let rel=Path::new(relative);ensure!(!relative.is_empty()&&relative.len()<=4096,"Invalid relative path");
    let mut full=root.to_path_buf();
    for comp in rel.components(){
        let name=match comp{Component::Normal(n)=>n,_=>bail!("Invalid relative path")};
        let name_utf=name.to_str().ok_or_else(||anyhow!("Unsupported filename encoding"))?;
        ensure!(!denied(name_utf)&&!name_utf.contains(':')&&!name_utf.contains('\\'),"Excluded source path");
        full.push(name);
        let meta=fs::symlink_metadata(&full)?;ensure!(!linked(&meta),"Symbolic links and junctions are excluded");
    }
    let canonical=full.canonicalize()?;ensure!(canonical.starts_with(root),"Source is outside attached root");
    let meta=fs::symlink_metadata(&canonical)?;ensure!(meta.is_file()&&!linked(&meta),"Source is not a regular file");Ok((canonical,meta))
}
fn attached(c:&Connection,p:&str)->Result<Option<PathBuf>>{
    let project=get_project(c,p)?;let Some(root)=project["root"].as_str()else{return Ok(None);};
    let path=Path::new(root).canonicalize().context("Attached root is unavailable")?;
    ensure!(path.is_dir(),"Attached root is not a directory");
    Ok(Some(path))
}
// Read only explicitly permitted Git metadata; .git remains excluded from the source index.
fn git_metadata_file(root:&Path,rel:&Path,cap:u64)->Result<Option<String>>{
    let mut path=root.to_path_buf();
    for part in rel.components(){
        let Component::Normal(name)=part else{bail!("Invalid Git metadata path")};
        let name_text=name.to_str().ok_or_else(||anyhow!("Unsupported metadata path"))?;
        ensure!(!name_text.contains([':', '\\'])&&!name_text.ends_with(['.',' ']),"Invalid Git metadata path");
        let device=name_text.split('.').next().unwrap_or("").to_ascii_uppercase();
        ensure!(!["CON","PRN","AUX","NUL","CONIN$","CONOUT$"].contains(&device.as_str())&&!(device.len()==4&&(device.starts_with("COM")||device.starts_with("LPT"))&&device.as_bytes()[3].is_ascii_digit()),"Unsupported metadata path");
        path.push(name);
        let meta=match fs::symlink_metadata(&path){Ok(v)=>v,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),Err(e)=>return Err(e.into())};
        ensure!(!linked(&meta),"Linked Git metadata is excluded");
    }
    let canonical=path.canonicalize()?;
    ensure!(canonical.starts_with(root),"Git metadata is outside attached root");
    let before=fs::symlink_metadata(&canonical)?;
    ensure!(before.is_file()&&!linked(&before)&&before.len()<=cap,"Git metadata unavailable or exceeds read limit");
    let mut file=fs::File::open(canonical)?;let meta=file.metadata()?;
    ensure!(meta.is_file()&&!linked(&meta)&&meta.len()<=cap,"Git metadata unavailable or exceeds read limit");
    let mut bytes=Vec::new();(&mut file).take(cap+1).read_to_end(&mut bytes)?;
    let after=file.metadata()?;
    ensure!(bytes.len() as u64<=cap&&bytes.len() as u64==after.len()&&meta.len()==after.len()&&meta.modified().ok()==after.modified().ok(),"Git metadata changed during read");
    Ok(Some(String::from_utf8(bytes).context("Unsupported Git metadata encoding")?))
}
fn git_oid(v:&str)->bool{matches!(v.len(),40|64)&&v.bytes().all(|b|b.is_ascii_digit()||matches!(b,b'a'..=b'f'))}
fn git_branch_ref(v:&str)->bool{
    v.starts_with("refs/heads/")&&v.len()<=1024&&!v.contains("..")&&!v.contains("@{")&&!v.chars().any(|c|c.is_control()||matches!(c,' '|'~'|'^'|':'|'?'|'*'|'['|'\\'))&&
    v.split('/').all(|c|!c.is_empty()&&!c.starts_with('.')&&!c.ends_with('.')&&!c.ends_with(".lock"))
}
struct GitMetadataGrant {
    source: PathBuf,
    root_revision: i64,
    main_root: PathBuf,
}

static GIT_METADATA_GRANTS: OnceLock<Mutex<HashMap<String, GitMetadataGrant>>> = OnceLock::new();

fn git_grants() -> Result<std::sync::MutexGuard<'static, HashMap<String, GitMetadataGrant>>> {
    GIT_METADATA_GRANTS.get_or_init(|| Mutex::new(HashMap::new()))
        .lock().map_err(|_| anyhow!("Git metadata approval is unavailable"))
}

fn git_location(root: &Path, approved: Option<&Path>) -> Result<GitLocation> {
    let entry = fs::symlink_metadata(root.join(".git"))?;
    ensure!(!linked(&entry), "Linked Git metadata is excluded");
    if entry.is_dir() {
        return Ok(GitLocation::ordinary(root));
    }
    ensure!(entry.is_file(), "Unsupported Git metadata entry");
    let anchor = approved.ok_or_else(|| anyhow!("Approve this worktree's main repository to read Git metadata"))?;
    GitLocation::linked(root, anchor)
}

fn git_dispatch(c: &Connection, project: &str, root: &Path, method: &str, a: &Value) -> Result<Value> {
    let revision: i64 = c.query_row("SELECT root_revision FROM projects WHERE id=?", [project], |row| row.get(0))?;
    if method == "repository.git.metadata.approve" {
        ensure!(a["rootRevision"] == revision.to_string(), "Attached root changed; reopen the selector");
        let path = Path::new(field(a, "mainRoot", 16384, true)?);
        let anchor = path.canonicalize().context("Approved main repository is unavailable")?;
        let location = git_location(root, Some(&anchor))?;
        ensure!(location.linked_worktree, "This source root already has its own Git metadata");
        let observed = observe_git_head(&location);
        ensure!(observed["state"] != "unavailable", "Git worktree metadata is unavailable");
        git_grants()?.insert(project.to_owned(), GitMetadataGrant {
            source: root.to_owned(), root_revision: revision, main_root: anchor,
        });
        return Ok(observed);
    }
    if method == "repository.git.metadata.revoke" {
        git_grants()?.remove(project);
        return Ok(git_head_view(root, None));
    }
    let approved = {
        let mut grants = git_grants()?;
        if grants.get(project).is_some_and(|grant| grant.source != root || grant.root_revision != revision) {
            grants.remove(project);
        }
        grants.get(project).map(|grant| grant.main_root.clone())
    };
    if method == "repository.git.head" {
        let mut observed = git_head_view(root, approved.as_deref());
        observed["rootRevision"] = json!(revision.to_string());
        return Ok(observed);
    }
    let location = git_location(root, approved.as_deref())?;
    match method {
        "repository.git.staged" => git_history::staged(&location, a),
        "repository.git.staged.patch" => git_history::staged_patch(&location, a),
        "repository.git.unstaged" => git_history::unstaged(&location, a),
        "repository.git.unstaged.patch" => git_history::unstaged_patch(&location, a),
        "repository.git.history" => git_history::history(&location, a),
        "repository.git.changes" => git_history::changes(&location, a),
        "repository.git.patch" => git_history::patch(&location, a),
        _ => bail!("Unknown Git operation"),
    }
}

fn git_view(state: &str, branch: Option<&str>, commit: Option<&str>, detail: &str, metadata_access: &str) -> Value {
    let checked = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    json!({"state":state,"branch":branch,"commit":commit,"detail":detail,
        "checkedAtMs":checked,"metadataAccess":metadata_access})
}

fn git_head_view(root: &Path, approved: Option<&Path>) -> Value {
    match fs::symlink_metadata(root.join(".git")) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound =>
            git_view("not-git", None, None, "No .git entry at the attached root", "ordinary"),
        Ok(meta) if linked(&meta) =>
            git_view("unsupported", None, None, "Symbolic links and junctions are excluded", "ordinary"),
        Ok(meta) if meta.is_file() && approved.is_none() => {
            let marker = git_metadata_file(root, Path::new(".git"), 4096);
            if marker.ok().flatten().is_some_and(|text| text.starts_with("gitdir: ")) {
                git_view("unsupported", None, None, "Approve the main repository to read linked worktree metadata", "required")
            } else {
                git_view("unsupported", None, None, "Unrecognized Git metadata marker", "ordinary")
            }
        },
        _ => match git_location(root, approved) {
            Ok(location) => observe_git_head(&location),
            Err(_) => git_view("unavailable", None, None, "Git metadata unavailable or outside the approved repository",
                if approved.is_some() { "required" } else { "ordinary" }),
        },
    }
}

#[cfg(test)]
fn git_head(root: &Path) -> Value {
    git_head_view(root, None)
}

fn observe_git_head(location: &GitLocation) -> Value {
    let access = if location.linked_worktree { "granted" } else { "ordinary" };
    let make = |state: &str, branch, commit, message| git_view(state, branch, commit, message, access);
    let read = || -> Result<Value> {
        let Some(head) = location.read_head()? else {
            return Ok(make("unresolved", None, None, "Git HEAD is missing"));
        };
        let head = head.trim_end_matches(['\r','\n']);
        if git_oid(head) { return Ok(git_view("detached", None, Some(head), "Detached HEAD", access)); }
        let Some(reference) = head.strip_prefix("ref: ") else {
            return Ok(make("unresolved", None, None, "Unrecognized HEAD format"));
        };
        if !git_branch_ref(reference) { return Ok(make("unsupported", None, None, "Unsupported symbolic HEAD reference")); }
        let branch = &reference["refs/heads/".len()..];
        if let Some(loose) = git_metadata_file(&location.anchor, &Path::new(".git").join(reference), 4096)? {
            let oid = loose.trim_end_matches(['\r','\n']);
            if git_oid(oid) { return Ok(git_view("branch", Some(branch), Some(oid), "Loose reference", access)); }
            return Ok(git_view("unresolved", Some(branch), None, "Unsupported or invalid loose reference", access));
        }
        if let Some(packed) = git_metadata_file(&location.anchor, Path::new(".git/packed-refs"), 4*1024*1024)? {
            for line in packed.lines() {
                if let Some((oid, name)) = line.split_once(' ') {
                    if name == reference && git_oid(oid) {
                        return Ok(git_view("branch", Some(branch), Some(oid), "Packed reference", access));
                    }
                }
            }
        }
        Ok(git_view("unresolved", Some(branch), None, "No supported reference found; branch may be unborn", access))
    };
    read().unwrap_or_else(|_| git_view("unavailable", None, None,
        "Git metadata unavailable, unsafe, changing or above the read limit", access))
}

fn read_source(root:&Path,relative:&str)->Result<(Vec<u8>,fs::Metadata)>{
    let (path,_)=checked_path(root,relative)?;
    let mut f=fs::File::open(path)?;let meta=f.metadata()?;
    ensure!(meta.is_file()&&!linked(&meta)&&meta.len()<=MAX_FILE,"File is unavailable, linked or larger than 1 MiB");
    let mut data=Vec::with_capacity(meta.len() as usize);(&mut f).take(MAX_FILE+1).read_to_end(&mut data)?;
    ensure!(data.len() as u64<=MAX_FILE,"File grew beyond preview limit");
    let after=f.metadata()?;ensure!(meta.len()==after.len()&&meta.modified().ok()==after.modified().ok()&&data.len() as u64==after.len(),"File changed during read");
    Ok((data,meta))
}
fn hash(data:&[u8])->String{format!("{:x}",Sha256::digest(data))}
#[cfg(test)]
fn scan(root:&Path,old:Option<&Snapshot>,job:&Job,full:bool)->Result<Snapshot>{
    scan_cached(root,old,job,full,&DirtyPaths::default(),&HashMap::new())
}
fn load_alias_parents(
    files: &mut [Entry], root: &Path, job: &Job, deadline: Instant, read_bytes: &mut u64
) -> Result<()> {
    let mut queue = files.iter().enumerate().filter_map(|(index, entry)| {
        let basename = entry.path.rsplit('/').next().unwrap_or(&entry.path);
        (repository_aliases::is_config(basename) && entry.aliases.is_some()).then_some(index)
    }).collect::<std::collections::VecDeque<_>>();
    let mut seen: std::collections::HashSet<_> = queue.iter().copied().collect();
    while let Some(index) = queue.pop_front() {
        ensure!(!job.cancel.load(Ordering::Relaxed), "Scan cancelled");
        if Instant::now() >= deadline { break; }
        let Some(Ok(config)) = files[index].aliases.as_deref() else { continue; };
        let parents = config.parents.clone();
        for path in parents {
            if seen.len() >= repository_aliases::MAX_CONFIGS || Instant::now() >= deadline { break; }
            let Ok(index) = files.binary_search_by(|entry| entry.path.cmp(&path)) else { continue; };
            if !seen.insert(index) { continue; }
            let entry = &mut files[index];
            if entry.aliases.is_none() && entry.kind == "text"
                && entry.size <= repository_aliases::MAX_CONFIG_BYTES as u64
                && *read_bytes + entry.size <= MAX_SCAN_BYTES
            {
                let parsed = match read_source(root, &entry.path) {
                    Ok((bytes, _)) => {
                        *read_bytes += bytes.len() as u64;
                        if entry.hash.as_deref() == Some(hash(&bytes).as_str()) {
                            repository_aliases::Config::parse(&entry.path, &bytes)
                        } else {
                            Err("Alias configuration changed during scan")
                        }
                    }
                    Err(_) => Err("Alias configuration could not be read"),
                };
                entry.aliases = Some(Arc::new(parsed));
            }
            queue.push_back(index);
        }
    }
    Ok(())
}

#[derive(Clone, Copy, Default)]
struct EffectiveAliases<'a> {
    base: Option<(&'a Entry, &'a str)>,
    paths: Option<(&'a Entry, &'a repository_aliases::Config)>,
}

fn effective_aliases<'a>(
    snapshot: &'a Snapshot, entry: &'a Entry, stack: &mut Vec<&'a str>,
    memo: &mut HashMap<&'a str, EffectiveAliases<'a>>
) -> std::result::Result<EffectiveAliases<'a>, &'static str> {
    if let Some(resolved) = memo.get(entry.path.as_str()) { return Ok(*resolved); }
    if stack.contains(&entry.path.as_str()) { return Err("Cyclic alias configuration"); }
    if stack.len() >= 16 { return Err("Alias inheritance exceeds the depth limit"); }
    let config = match entry.aliases.as_deref() {
        Some(Ok(config)) => config,
        Some(Err(reason)) => return Err(reason),
        None => return Err("Alias configuration is outside scan limits or unreadable"),
    };
    stack.push(&entry.path);
    let mut effective = EffectiveAliases::default();
    for parent in &config.parents {
        let index = snapshot.files.binary_search_by(|entry| entry.path.cmp(parent))
            .map_err(|_| "Inherited alias configuration is outside the indexed inventory")?;
        let inherited = effective_aliases(snapshot, &snapshot.files[index], stack, memo)?;
        effective.base = inherited.base.or(effective.base);
        effective.paths = inherited.paths.or(effective.paths);
    }
    stack.pop();
    effective.base = config.base.as_deref().map(|base| (entry, base)).or(effective.base);
    if config.has_paths() { effective.paths = Some((entry, config)); }
    memo.insert(&entry.path, effective);
    Ok(effective)
}

fn reusable_analysis(analysis: &Analysis, remaining_facts: usize) -> bool {
    match analysis.status {
        "complete" => analysis.facts.len() <= remaining_facts,
        "too-large" => true,
        // A full per-file fact window cannot expand on an incremental scan.
        // Partial results from a smaller aggregate allowance still get retried.
        "partial" => analysis.facts.len() == semantic::MAX_FACTS_PER_FILE
            && remaining_facts >= semantic::MAX_FACTS_PER_FILE,
        _ => false,
    }
}

fn scan_cached(root:&Path,old:Option<&Snapshot>,job:&Job,full:bool,dirty:&DirtyPaths,warm:&HashMap<String,Value>)->Result<Snapshot>{
    let full=full||dirty.full;
    let start=Instant::now();let mut previous:HashMap<&str,&Entry>=old.map(|v|v.files.iter().map(|e|(e.path.as_str(),e)).collect()).unwrap_or_default();
    let mut files=Vec::new();let mut partial=false;let mut errors=0u64;let mut changed=0u64;let mut read_bytes=0u64;let mut warm_hits=0u64;let mut path_bytes=0usize;let mut semantic_count=0usize;let mut semantic_partial=0usize;let mut call_count=0usize;let mut call_partial=0usize;let mut reference_count=0usize;let mut reference_partial=0usize;
    let mut text_count=0;let mut text_partial=0;
    let mut alias_configs=0;
    let mut builder=WalkBuilder::new(root);
    builder.hidden(false).follow_links(false).require_git(false).git_global(false).git_exclude(true).git_ignore(true).ignore(true).parents(false).max_depth(Some(64));
    builder.filter_entry(|e|e.depth()==0||(!denied(e.file_name().to_str().unwrap_or(""))&&e.metadata().map(|m|!linked(&m)).unwrap_or(false)));
    for item in builder.build(){
        if job.cancel.load(Ordering::Relaxed){bail!("Scan cancelled");}
        let visited=job.visited.fetch_add(1,Ordering::Relaxed)+1;
        if visited>MAX_ENTRIES||start.elapsed()>Duration::from_secs(90)||files.len()>=MAX_FILES{partial=true;break;}
        let entry=match item{Ok(e)=>e,Err(_)=>{errors+=1;continue;}};
        if entry.error().is_some(){errors+=1;}
        if entry.depth()==64&&entry.file_type().is_some_and(|t|t.is_dir()){partial=true;}
        if !entry.file_type().is_some_and(|t|t.is_file()){continue;}
        let rel=match entry.path().strip_prefix(root){Ok(v)=>v,Err(_)=>{errors+=1;continue;}};
        let Some(rel)=rel.to_str()else{errors+=1;continue;};
        #[cfg(not(windows))] if rel.contains('\\'){errors+=1;continue;}
        let rel=rel.replace('\\',"/");
        if rel.len()>4096||path_bytes+rel.len()>MAX_PATH_BYTES{partial=true;continue;}path_bytes+=rel.len();
        let meta=match entry.metadata(){Ok(m)=>m,Err(_)=>{errors+=1;continue;}};
        if linked(&meta){continue;}
        let modified=meta.modified().ok();let size=meta.len();
        let old_entry=previous.remove(rel.as_str());
        let grammar=Grammar::for_path(&rel);
        let is_alias_config=repository_aliases::is_config(rel.rsplit('/').next().unwrap_or(&rel));
        let parse_aliases=is_alias_config&&alias_configs<repository_aliases::MAX_CONFIGS;
        if is_alias_config{alias_configs+=1;}
        let mut aliases=None;
        let mut analysis=None;
        let mut text_index=None;
        let remaining_text=repository_text::MAX_TERMS_TOTAL.saturating_sub(text_count);
        let remaining_facts=MAX_FACTS_TOTAL.saturating_sub(semantic_count);
        let (kind,digest)=if size>MAX_FILE{("large",None)}
          else if let Some(old)=old_entry.filter(|o|{
              !full&&!dirty.matches(&rel)&&modified.is_some()&&o.modified==modified&&o.size==size&&o.hash.is_some()
                  &&(!parse_aliases||o.aliases.is_some())
                  &&(o.kind!="text"||match grammar {
                      Some(_)=>o.analysis.as_ref().is_some_and(|a|reusable_analysis(a,remaining_facts)),
                      None=>o.text_index.as_ref().is_some_and(|index|index.reusable(remaining_text)),
                  })
          }){
              analysis=old.analysis.clone();
              aliases=old.aliases.clone();
              text_index=old.text_index.clone();
              (old.kind,old.hash.clone())
          }
          else if read_bytes+size>MAX_SCAN_BYTES{partial=true;("uninspected",None)}
          else{match read_source(root,&rel){
            Ok((data,read_meta))=>{read_bytes+=data.len() as u64;
                if read_meta.len()!=size||read_meta.modified().ok()!=modified||data.len() as u64!=size{partial=true;("changed",None)}
                else{
                    let text=std::str::from_utf8(&data).ok().filter(|text|!text.contains('\0'));
                    let kind=if text.is_some(){"text"}else{"binary"};
                    let digest=hash(&data);
                    if parse_aliases{aliases=Some(Arc::new(repository_aliases::Config::parse(&rel,&data)));}
                    if let Some(text)=text{if let Some(g)=grammar{
                        if let Some(prior)=old_entry.filter(|o|!full&&o.hash.as_deref()==Some(&digest)).and_then(|o|o.analysis.clone()).filter(|a|reusable_analysis(a,remaining_facts)){analysis=Some(prior);}
                        else if let Some(cached)=warm.get(&rel).filter(|_|!full).and_then(|v|cached_analysis(v,&digest,g,&data,remaining_facts)){warm_hits+=1;analysis=Some(Arc::new(cached));}
                        else{analysis=Some(Arc::new(semantic::analyze(g,&data,&job.cancel,remaining_facts)));}
                    }else{
                        text_index=Some(Arc::new(repository_text::index(text,remaining_text)));
                    }}
                    (kind,Some(digest))
                }
            },
            Err(_)=>{errors+=1;("unreadable",None)}
          }};
        // Reused analyses must fit the current aggregate budget as well. A
        // previously truncated analysis is retried during full reconciliation.
        if analysis.as_ref().is_some_and(|a|a.facts.len()>MAX_FACTS_TOTAL.saturating_sub(semantic_count)){analysis=None;}
        if let Some(a)=&mut analysis{let remaining=MAX_CALLS_TOTAL.saturating_sub(call_count);if a.calls.len()>remaining{let a=Arc::make_mut(a);a.calls.truncate(remaining);a.calls_partial=true;}}
        let syntax_issue=match analysis.as_ref(){
            Some(a) if a.status!="complete"=>Some(a.status),
            Some(a) if a.syntax_errors=>Some("syntax-errors"),
            None if grammar.is_some()&&kind!="binary"=>Some(if kind=="text"{"budget"}else{kind}),
            _=>None,
        };
        if syntax_issue.is_some(){semantic_partial+=1;}
        if let Some(a) = &mut analysis {
            let remaining = MAX_REFERENCES_TOTAL.saturating_sub(reference_count);
            if a.references.len() > remaining {
                let a = Arc::make_mut(a);
                a.references.truncate(remaining);
                a.references_partial = true;
            }
        }
        if let Some(a)=&analysis{
            semantic_count+=a.facts.len();
            call_count+=a.calls.len();
            reference_count+=a.references.len();
            if a.calls_partial{call_partial+=1;}
            if a.references_partial{reference_partial+=1;}
        } else if syntax_issue.is_some(){
            call_partial+=1;
            if grammar.is_some_and(Grammar::supports_type_references){reference_partial+=1;}
        }
        if grammar.is_none()&&kind!="binary" {
            if let Some(index)=&text_index { text_count+=index.terms.len(); }
            if text_index.as_ref().is_none_or(|index|index.partial){text_partial+=1;}
        }
        let e=Entry{path_words:crate::identifier_search::words(&rel),path:rel,size,modified,kind,hash:digest,syntax_issue,text_index,analysis,aliases};
        if old_entry.map_or(true,|o|o.size!=e.size||o.modified!=e.modified||o.hash!=e.hash||o.kind!=e.kind){changed+=1;}
        files.push(e);job.found.store(files.len() as u64,Ordering::Relaxed);
    }
    if job.cancel.load(Ordering::Relaxed){bail!("Scan cancelled");}
    files.sort_by(|a,b|a.path.cmp(&b.path));
    load_alias_parents(&mut files, root, job, start + Duration::from_secs(90), &mut read_bytes)?;
    let removed=if partial||errors>0{0}else{previous.len() as u64};
    let delta = old.map(|old| repository_delta::Delta::between(root, old, &files, partial || errors > 0,
        &job.cancel, start + Duration::from_secs(90)));
    if job.cancel.load(Ordering::Relaxed){bail!("Scan cancelled");}
    let rust_modules=rust_modules::Graph::build(&files);
    Ok(Snapshot{generation:Uuid::new_v4().to_string(),created_at_ms:SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis() as u64,files,delta,rust_modules,semantic_count,semantic_partial,call_count,call_partial,reference_count,reference_partial,text_count,text_partial,partial:partial||errors>0,errors,changed,removed,read_bytes,elapsed:start.elapsed().as_millis() as u64,warm_hits})
}
fn status(state:Option<&State>,attached:bool)->Value{
    let s=state.and_then(|s|s.snapshot.as_ref());
    let j=state.and_then(|s|s.job.as_ref());
    let watch=state.and_then(|s|s.watch.as_ref());let (pending,faulted)=watch.map(|w|w.state()).unwrap_or((false,false));
    json!({"attached":attached,"status":state.map(|s|s.status).unwrap_or("idle"),"error":state.and_then(|s|s.error.as_deref()),
       "watchEnabled":watch.is_some(),"watchPending":pending,"watchFaulted":faulted,"hasSnapshot":s.is_some(),"generation":s.map(|s|&s.generation),"snapshotAtMs":s.map(|s|s.created_at_ms),"semanticFacts":s.map(|s|s.semantic_count).unwrap_or(0),"semanticPartialFiles":s.map(|s|s.semantic_partial).unwrap_or(0),"textTerms":s.map(|s|s.text_count).unwrap_or(0),"incompleteTextFiles":s.map(|s|s.text_partial).unwrap_or(0),"callSites":s.map(|s|s.call_count).unwrap_or(0),"callPartialFiles":s.map(|s|s.call_partial).unwrap_or(0),"referenceUses":s.map(|s|s.reference_count).unwrap_or(0),"incompleteReferenceFiles":s.map(|s|s.reference_partial).unwrap_or(0),"parserVersion":semantic::VERSION,"files":s.map(|s|s.files.len()).unwrap_or(0),"partial":s.is_some_and(|s|s.partial),
       "errors":s.map(|s|s.errors).unwrap_or(0),"changed":s.map(|s|s.changed).unwrap_or(0),"removed":s.map(|s|s.removed).unwrap_or(0),
       "warmCacheHits":s.map(|s|s.warm_hits).unwrap_or(0),"readBytes":s.map(|s|s.read_bytes).unwrap_or(0),"elapsedMs":s.map(|s|s.elapsed).unwrap_or(0),
       "visited":j.map(|j|j.visited.load(Ordering::Relaxed)).unwrap_or(0),"found":j.map(|j|j.found.load(Ordering::Relaxed)).unwrap_or(0)})
}
fn start(p:&str,root:PathBuf,full:bool)->Result<Value>{start_scan(p,root,full,None)}
fn start_scan(p:&str,root:PathBuf,full:bool,automatic:Option<&str>)->Result<Value>{
    let mut all=lock()?;
    if let Some(existing)=all.get(p){if existing.job.is_some(){bail!("A scan is already running for this project");}}
    let permit=ScanPermit::acquire()?;
    let dirty=if let Some(watch_id)=automatic{
        let state=all.get_mut(p).filter(|s|s.root==root).ok_or_else(||anyhow!("Watch attachment changed"))?;
        let watch=state.watch.as_mut().filter(|w|w.id==watch_id).ok_or_else(||anyhow!("Watch stopped"))?;
        watch.take_due(Instant::now()).ok_or_else(||anyhow!("No due repository changes"))?
    }else{DirtyPaths::default()};
    if !all.contains_key(p)&&all.len()>=MAX_CACHE{
        let victim=all.iter().filter(|(_,s)|s.job.is_none()&&s.watch.is_none()).min_by_key(|(_,s)|s.last_used).map(|(k,_)|k.clone()).ok_or_else(||anyhow!("Repository cache is busy"))?;
        all.remove(&victim);
    }
    let previous=all.get(p).filter(|s|s.root==root).and_then(|s|s.snapshot.clone());
    let scope_id=all.get(p).filter(|s|s.root==root).map(|s|s.scope_id.clone()).unwrap_or_else(||Uuid::new_v4().to_string());
    let job=Job{cancel:Arc::new(AtomicBool::new(false)),visited:Arc::new(AtomicU64::new(0)),found:Arc::new(AtomicU64::new(0))};
    let watch=all.get_mut(p).filter(|s|s.root==root).and_then(|s|s.watch.take());
    all.insert(p.to_owned(),State{scope_id,root:root.clone(),watch,snapshot:previous.clone(),job:Some(job.clone()),status:"scanning",error:None,last_used:Instant::now()});
    let result=status(all.get(p),true);drop(all);
    let p=p.to_owned();let worker=job.clone();let project=p.clone();
    let automatic_scan=automatic.is_some();
    let spawn=std::thread::Builder::new().name("architect-repository-scan".into()).spawn(move||{
        let _permit=permit;
        let output=std::panic::catch_unwind(||{
            let path=disk_cache_file(&project,&root);let identity=cache_identity(&project,&root);
            let warm=if previous.is_none()&&!full{path.as_deref().map(|p|load_disk_cache(p,&identity)).unwrap_or_default()}else{HashMap::new()};
            let result=scan_cached(&root,previous.as_deref(),&worker,full,&dirty,&warm);
            if let (Ok(snapshot),Some(path))=(&result,&path){if !worker.cancel.load(Ordering::Relaxed)&&!snapshot.partial&&(previous.is_none()||full||snapshot.changed>0||snapshot.removed>0){let _=write_disk_cache(path,&identity,snapshot);}}
            result
        });
        // Keep the last delta and its generation when a watcher scan finds
        // exactly the same inventory and evidence.
        let unchanged=automatic_scan&&previous.as_deref().is_some_and(|old|
            matches!(&output,Ok(Ok(next)) if next.repeats_watch_snapshot(old)));
        if let Ok(mut all)=lock(){if let Some(s)=all.get_mut(&project){if s.job.as_ref().is_some_and(|j|Arc::ptr_eq(&j.cancel,&worker.cancel)){
            s.job=None;s.last_used=Instant::now();
            if worker.cancel.load(Ordering::Relaxed){s.status="cancelled";s.error=None;}
            else{match output{
                Ok(Ok(v))=>{
                    if !unchanged { s.snapshot=Some(Arc::new(v)); }
                    s.status="ready";s.error=None;
                },
                Ok(Err(_))|Err(_)=>{s.status="failed";s.error=Some("Repository scan failed; refresh to retry".into());}
            }}
        }}}
    });
    if spawn.is_err(){let mut all=lock()?;if let Some(s)=all.get_mut(&p){s.job=None;s.status="failed";}bail!("Unable to start repository scan");}
    Ok(result)
}
pub(super) fn invalidate(p:&str){if let Ok(mut all)=lock(){if let Some(s)=all.remove(p){if let Some(j)=s.job{j.cancel.store(true,Ordering::Relaxed);}}}}
fn ensure_scheduler()->Result<()>{
    let result=SCHEDULER.get_or_init(||std::thread::Builder::new().name("architect-repository-watch".into()).spawn(||loop{
        std::thread::sleep(Duration::from_millis(400));
        let due=if let Ok(all)=lock(){
            let now=Instant::now();
            all.iter().filter_map(|(p,s)|{
                let w=s.watch.as_ref()?;
                if s.job.is_none()&&w.due(now){Some((p.clone(),s.root.clone(),w.id.clone()))}else{None}
            }).collect::<Vec<_>>()
        }else{Vec::new()};
        for (project,root,watch_id) in due{let _=start_scan(&project,root,false,Some(&watch_id));}
    }).map(|_|()).map_err(|_|"Unable to start repository notification scheduler".to_owned()));
    result.as_ref().map(|_|()).map_err(|e|anyhow!("{}",e))
}
fn set_watch(p:&str,root:&Path,enabled:bool)->Result<Value>{
    if !enabled{
        let mut all=lock()?;
        if let Some(s)=all.get_mut(p).filter(|s|s.root==root){s.watch=None;}
        return Ok(status(all.get(p).filter(|s|s.root==root),true));
    }
    let scope={
        let all=lock()?;
        let s=all.get(p).filter(|s|s.root==root&&s.snapshot.is_some()).ok_or_else(||anyhow!("Scan the repository before enabling auto refresh"))?;
        if s.watch.is_some(){return Ok(status(Some(s),true));}
        ensure!(all.values().filter(|s|s.watch.is_some()).count()<2,"At most two repositories can be watched");
        s.scope_id.clone()
    };
    ensure_scheduler()?;
    let watch=RepoWatch::new(root,denied)?;
    let mut all=lock()?;
    let s=all.get_mut(p).filter(|s|s.root==root&&s.scope_id==scope).ok_or_else(||anyhow!("Repository attachment changed"))?;
    s.watch=Some(watch);s.last_used=Instant::now();
    Ok(status(Some(s),true))
}
fn snapshot(p:&str,root:&Path)->Result<Arc<Snapshot>>{
    let mut all=lock()?;let s=all.get_mut(p).filter(|s|s.root==root).ok_or_else(||anyhow!("Scan this repository first"))?;s.last_used=Instant::now();
    s.snapshot.clone().ok_or_else(||anyhow!("No completed repository scan"))
}
// Use the same evidence for partial search results and their file list.
fn index_issue(entry: &Entry, kind: &str) -> Option<&'static str> {
    match (kind, &entry.analysis) {
        ("calls", Some(analysis)) => analysis.calls_partial.then_some(entry.syntax_issue.unwrap_or("call-limit")),
        ("references", Some(analysis)) => analysis.references_partial.then_some(entry.syntax_issue.unwrap_or("reference-limit")),
        ("references", None) => entry.syntax_issue.filter(|_| Grammar::for_path(&entry.path).is_some_and(Grammar::supports_type_references)),
        ("text", _) => match &entry.text_index {
            Some(index) => index.partial.then_some("text-limit"),
            None if entry.kind != "binary" && Grammar::for_path(&entry.path).is_none() => Some(entry.kind),
            None => None,
        },
        _ => entry.syntax_issue,
    }
}
fn list(s:&Snapshot,a:&Value,coverage:Option<&str>)->Result<Value>{
    check_generation(a,s)?;
    let query=crate::identifier_search::Query::new(a.get("query").and_then(Value::as_str).unwrap_or(""));
    ensure!(query.len()<=512,"Search too long");
    let incomplete_only=a["incompleteSyntaxOnly"]==true;
    let (l,o)=page(a);
    let entries=s.search_entries(a["path"].as_str())?;
    let matching=entries.iter().filter_map(|e|{
        if let Some(kind) = coverage { return index_issue(e,kind).map(|issue| (e,Some(issue))); }
        if incomplete_only && e.syntax_issue.is_none() { return None; }
        query.matches(&e.path,e.path_words.as_deref()).then_some((e,None))
    });
    let mut items:Vec<_>=matching.skip(o as usize).take((l+1) as usize).map(|(e,issue)|{
        if let Some(reason) = issue {
            let mut item = json!({"path":e.path,"indexIssue":reason});
            if let Some(hash) = &e.hash { item["hash"] = json!(hash); }
            return item;
        }
        let mut item=json!({"path":e.path,"size":e.size,"kind":e.kind,"hash":e.hash});
        if incomplete_only{item["syntaxIssue"]=json!(e.syntax_issue);}
        item
    }).collect();
    let more=items.len()>l as usize;items.truncate(l as usize);
    Ok(json!({"items":items,"nextOffset":if more{Some(o+l)}else{None},"partial":s.partial,"generation":s.generation}))
}
fn preview(p:&str,root:&Path,a:&Value)->Result<Value>{
    let path=field(a,"path",4096,true)?;
    let s=snapshot(p,root)?;
    let e=s.files.binary_search_by(|e|e.path.as_str().cmp(path)).ok().map(|i|&s.files[i]).ok_or_else(||anyhow!("File not in current repository snapshot"))?;
    check_generation(a,&s)?;
    let (bytes,meta)=read_source(root,path)?;
    ensure!(!bytes.contains(&0),"Binary file cannot be previewed");
    let text=std::str::from_utf8(&bytes).context("Unsupported text encoding")?;
    let current_hash=hash(&bytes);
    let mut offset=a.get("offset").and_then(Value::as_u64).unwrap_or(0);
    if let Some(focus)=a.get("focusByte").and_then(Value::as_u64){
        ensure!(a.get("hash").and_then(Value::as_str).is_some(),"A syntax focus requires its indexed hash");
        ensure!(focus<bytes.len() as u64&&text.is_char_boundary(focus as usize),"Invalid syntax focus");
        let at=focus as usize;let line=bytes[..at].iter().rposition(|b|*b==b'\n').map(|i|i+1).unwrap_or(0);
        // A minified file may have a very long line. Keep the requested byte visible.
        offset=line.max(at.saturating_sub(PREVIEW_BYTES/4)) as u64;
        while !text.is_char_boundary(offset as usize){offset+=1;}
    }
    ensure!(offset<=bytes.len() as u64&&text.is_char_boundary(offset as usize),"Invalid UTF-8 byte offset");
    if let Some(expected)=a.get("hash").and_then(Value::as_str){ensure!(expected==current_hash,"File changed; reopen preview");}
    let start=offset as usize;let mut end=(start+PREVIEW_BYTES).min(bytes.len());while !text.is_char_boundary(end){end-=1;}
    // Count from byte zero so every preview has a reliable human-facing line number.
    let first_line=1+bytes[..start].iter().filter(|b|**b==b'\n').count();
    Ok(json!({"path":path,"size":bytes.len(),"hash":current_hash,"offset":start,"firstLine":first_line,
       "text":&text[start..end],"nextOffset":if end<bytes.len(){Some(end)}else{None},
       "changedSinceScan":e.hash.as_deref()!=Some(&current_hash)||meta.modified().ok()!=e.modified,"generation":s.generation}))
}

fn check_generation(a:&Value,s:&Snapshot)->Result<()>{
    if let Some(g)=a.get("generation").and_then(Value::as_str){ensure!(g==s.generation,"Repository snapshot changed; restart query");}Ok(())
}
fn candidates(s: &Snapshot, base: &str) -> Vec<String> {
    let mut names = vec![base.to_owned()];
    let ext = Path::new(base).extension().and_then(|x| x.to_str()).unwrap_or("");
    if ext.is_empty() {
        for suffix in ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs"] {
            names.push(format!("{base}.{suffix}"));
            names.push(format!("{base}/index.{suffix}"));
        }
    } else if matches!(ext, "js" | "mjs" | "cjs" | "jsx") {
        let stem = &base[..base.len() - ext.len() - 1];
        for suffix in match ext { "mjs" => &["mts"][..], "cjs" => &["cts"][..], _ => &["ts", "tsx"][..] } {
            names.push(format!("{stem}.{suffix}"));
        }
    }
    names.into_iter().filter(|name| s.files.binary_search_by(|e| e.path.cmp(name)).is_ok()).collect()
}

fn closest_alias_config<'a>(s: &'a Snapshot, from: &str) -> Option<&'a Entry> {
    let mut dir = from.rsplit_once('/').map_or("", |(dir, _)| dir);
    loop {
        for name in ["tsconfig.json", "jsconfig.json"] {
            let path = if dir.is_empty() { name.to_owned() } else { format!("{dir}/{name}") };
            if let Ok(index) = s.files.binary_search_by(|entry| entry.path.cmp(&path)) {
                return Some(&s.files[index]);
            }
        }
        if dir.is_empty() { return None; }
        dir = dir.rsplit_once('/').map_or("", |(parent, _)| parent);
    }
}

fn import_status(candidates: &[String]) -> &'static str {
    match candidates.len() { 0 => "unresolved", 1 => "candidate", _ => "ambiguous" }
}

fn resolution(s: &Snapshot, from: &str, f: &semantic::Fact) -> Value {
    if !f.is_import { return Value::Null; }
    if f.relative_literal {
        let Some(base) = semantic::relative_base(from, &f.name) else {
            return json!({"status":"unresolved","reason":"Unsupported or outside root"});
        };
        let matches = candidates(s, &base);
        return json!({"status":import_status(&matches),"candidates":matches,
            "evidence":"path heuristic","partialInventory":s.partial});
    }
    if f.kind == "use" {
        return rust_modules::resolve(s,from,f);
    }
    if f.name.contains('\\') {
        return json!({"status":"unresolved","reason":"Escaped import literal"});
    }
    let Some(entry) = closest_alias_config(s, from) else {
        return json!({"status":"unresolved","reason":"No applicable indexed alias configuration","partialInventory":s.partial});
    };
    let effective = match effective_aliases(s, entry, &mut Vec::new(), &mut HashMap::new()) {
        Ok(config) => config,
        Err(reason) => return json!({"status":"unresolved","reason":reason,"config":entry.path,"configHash":entry.hash,
            "partialInventory":s.partial}),
    };
    let mut matches = Vec::new();
    let mut evidence = "configured path alias";
    let mut source = effective.paths.map(|(paths_entry, _)| paths_entry);
    if let Some((paths_entry, config)) = effective.paths {
        let base = effective.base.map(|(_, base)| base)
            .unwrap_or_else(|| paths_entry.path.rsplit_once('/').map_or("", |(dir, _)| dir));
        for fallbacks in config.base_groups(base, &f.name) {
            if let Some(found) = fallbacks.iter().find_map(|target| {
                let found = candidates(s, target);
                (!found.is_empty()).then_some(found)
            }) {
                matches.extend(found);
            }
        }
    }
    if matches.is_empty() {
        if let Some((base_entry, base)) = effective.base {
            if let Some(target) = repository_aliases::base_url_target(base, &f.name) {
                matches = candidates(s, &target);
                if !matches.is_empty() || source.is_none() {
                    source = Some(base_entry);
                    evidence = "configured baseUrl";
                }
            }
        }
    }
    let Some(source) = source else {
        return json!({"status":"unresolved","reason":"No applicable path mappings","config":entry.path,
            "configHash":entry.hash,"partialInventory":s.partial});
    };
    matches.sort();
    matches.dedup();
    let status = import_status(&matches);
    let truncated = matches.len() > 24;
    matches.truncate(24);
    json!({"status":status,"candidates":matches,"evidence":evidence,"config":source.path,
        "configHash":source.hash,"scopeConfig":entry.path,"partialInventory":s.partial||truncated,
        "reason":matches.is_empty().then_some("No indexed target for this specifier")})
}
// Both the inventory and the retained change details are sorted by indexed path.
fn entries_at_path<'a, T>(
    entries: &'a [T], path: Option<&str>, key: impl Fn(&T) -> &str,
) -> Result<&'a [T]> {
    let Some(path) = path else { return Ok(entries); };
    ensure!(path.len() <= 4096, "Path too long");
    if path.ends_with('/') {
        let start = entries.partition_point(|entry| key(entry) < path);
        let candidates = &entries[start..];
        let count = candidates.partition_point(|entry| key(entry).starts_with(path));
        return Ok(&candidates[..count]);
    }
    Ok(entries.binary_search_by(|entry| key(entry).cmp(path))
        .map_or(&[], |index| std::slice::from_ref(&entries[index])))
}

impl Snapshot {
    fn search_entries(&self, path: Option<&str>) -> Result<&[Entry]> {
        entries_at_path(&self.files, path, |entry| &entry.path)
    }
}

fn semantic_search(s:&Snapshot,a:&Value)->Result<Value>{
    check_generation(a,s)?;
    let query=a.get("query").and_then(Value::as_str).unwrap_or("").trim();
    let terms=crate::identifier_search::Query::new(query);
    ensure!(terms.len()<=512,"Search too long");
    let path=a.get("path").and_then(Value::as_str);
    let kind=a.get("kind").and_then(Value::as_str).unwrap_or("symbols");ensure!(["symbols","imports","calls","references","text"].contains(&kind),"Invalid semantic kind");
    let match_mode=a.get("matchMode").and_then(Value::as_str).unwrap_or("contains");ensure!(["contains","exact"].contains(&match_mode),"Invalid match mode");
    let exact=match_mode=="exact";
    let (l,o)=page(a);let l=l.min(30);let mut items=Vec::new();let mut skipped=0i64;let mut more=false;let mut response_bytes=0usize;
    if kind=="text" { return text_search(s,query,&terms,exact,path,l,o); }
    let entries = s.search_entries(path)?;
    // Search syntax names first. A path-only hit still helps users explore a
    // file, but cannot by itself establish that a call targets the search term.
    // Each pass preserves path/source order without sorting or retaining hits.
    'pages: for path_only in [false, true] {
        if path_only && (exact || query.is_empty()) {
            break;
        }
        for entry in entries {
            if path_only && !terms.matches(&entry.path, entry.path_words.as_deref()) {
                continue;
            }
            let (Some(analysis), Some(hash)) = (&entry.analysis, &entry.hash) else { continue; };
            let observations = match kind {
                "calls" => &analysis.calls,
                "references" => &analysis.references,
                _ => &analysis.facts,
            };
            for fact in observations {
                if fact.is_import != (kind == "imports") { continue; }
                let name_matches = if exact { fact.name == query } else {
                    terms.matches(&fact.name, fact.name_words.as_deref())
                };
                if name_matches == path_only { continue; }
                if skipped < o { skipped += 1; continue; }
                if items.len() >= l as usize { more = true; break 'pages; }
                let mut item = fact.json();
                item["path"] = json!(entry.path);
                item["hash"] = json!(hash);
                item["language"] = json!(analysis.grammar.label());
                item["parseStatus"] = json!(analysis.status);
                item["syntaxErrors"] = json!(analysis.syntax_errors);
                if path_only { item["matchBasis"] = json!("path"); }
                if fact.is_import { item["resolution"] = resolution(s, &entry.path, fact); }
                let cost = serde_json::to_vec(&item)?.len();
                if !items.is_empty() && response_bytes + cost > 512 * 1024 {
                    more = true;
                    break 'pages;
                }
                response_bytes += cost;
                items.push(item);
            }
        }
    }
    let incomplete = if path.is_some() {
        entries.iter().any(|entry| index_issue(entry,kind).is_some())
    } else {
        match kind {
            "calls" => s.call_partial > 0,
            "references" => s.reference_partial > 0,
            _ => s.semantic_partial > 0,
        }
    };
    Ok(json!({"items":items,"nextOffset":if more{Some(o+items.len() as i64)}else{None},"generation":s.generation,
        "parserVersion":semantic::VERSION,"partial":s.partial||incomplete,"evidence":"syntax"}))
}
fn text_search(
    snapshot: &Snapshot, query: &str, terms: &crate::identifier_search::Query, exact: bool, path: Option<&str>, limit: i64, offset: i64,
) -> Result<Value> {
    let entries = snapshot.search_entries(path)?;
    let mut items=Vec::new();
    let mut skipped=0;
    let mut more=false;
    let mut bytes=0;
    if !query.is_empty() {
        'files:for entry in entries {
            let (Some(index),Some(hash))=(&entry.text_index,&entry.hash)else{continue;};
            for term in &index.terms {
                let matches=if exact{term.name==query}else{terms.matches(&term.name,term.name_words.as_deref())};
                if !matches{continue;}
                if skipped<offset{skipped+=1;continue;}
                if items.len()>=limit as usize{more=true;break 'files;}
                let item=json!({"path":entry.path,"hash":hash,"name":term.name,"range":term.range.json(),
                    "kind":"Text term","language":"Text","parseStatus":if index.partial{"partial"}else{"indexed"},
                    "evidence":"lexical"});
                let size=serde_json::to_vec(&item)?.len();
                if !items.is_empty()&&bytes+size>512*1024{more=true;break 'files;}
                bytes+=size;
                items.push(item);
            }
        }
    }
    let partial=snapshot.partial||path.map_or(snapshot.text_partial>0,|_|{
        entries.iter().any(|entry| index_issue(entry,"text").is_some())
    });
    let next=more.then_some(offset+items.len() as i64);
    Ok(json!({"items":items,"nextOffset":next,"generation":snapshot.generation,"partial":partial,"evidence":"lexical"}))
}

fn file_semantics(p:&str,root:&Path,a:&Value)->Result<Value>{
    let s=snapshot(p,root)?;check_generation(a,&s)?;let path=field(a,"path",4096,true)?;
    let e=s.files.binary_search_by(|e|e.path.as_str().cmp(path)).ok().map(|i|&s.files[i]).ok_or_else(||anyhow!("File not in snapshot"))?;
    let analysis=e.analysis.as_deref();
    Ok(json!({"path":path,"hash":e.hash,"generation":s.generation,"language":Grammar::for_path(path).map(|g|g.label()),
      "parseStatus":analysis.map(|a|a.status).unwrap_or("not-indexed"),"syntaxErrors":analysis.map(|a|a.syntax_errors),
      "textTerms":e.text_index.as_ref().map(|index|index.terms.len()).unwrap_or(0),"textPartial":e.text_index.as_ref().is_some_and(|index|index.partial),
      "symbols":analysis.map(|a|a.facts.iter().filter(|f|!f.is_import).count()).unwrap_or(0),
      "imports":analysis.map(|a|a.facts.iter().filter(|f|f.is_import).count()).unwrap_or(0),"calls":analysis.map(|a|a.calls.len()).unwrap_or(0),"callsPartial":analysis.is_none_or(|a|a.calls_partial),"references":analysis.map(|a|a.references.len()).unwrap_or(0),"parserVersion":semantic::VERSION}))
}


// The scope ID belongs to an attached root's cache lifetime, NOT to a scan
// generation. It is not exposed to MCP. Changing the attachment or evicting
// its cache invalidates a prior grant, even if a path is later reattached.
pub(super) mod engineering;
pub(super) fn share_info(c:&Connection,p:&str)->Result<Value>{
    let project=get_project(c,p)?;
    let root=attached(c,p)?;
    let all=lock()?;
    let state=all.get(p).filter(|s|Some(&s.root)==root.as_ref()&&s.snapshot.is_some());
    Ok(json!({"root":project["root"],"scopeId":state.map(|s|&s.scope_id),"ready":state.is_some()}))
}
// A worker grant can outlive an attachment or an evicted index. Report
// its state without extending the snapshot lifetime or rescanning files.
pub(super) fn scope_is_current(project: &str, scope: &str) -> bool {
    lock().is_ok_and(|all| all.get(project).is_some_and(|state| {
        state.scope_id == scope && state.snapshot.is_some()
    }))
}

fn authorized_snapshot(p:&str,root:&Path,a:&Value)->Result<Arc<Snapshot>>{
    let granted=id(a,"repositoryScope")?;
    let mut all=lock()?;
    let state=all.get_mut(p).filter(|s|s.root==root&&s.scope_id==granted).ok_or_else(||anyhow!("Repository grant expired; enable it again in Architect"))?;
    state.last_used=Instant::now();
    state.snapshot.clone().ok_or_else(||anyhow!("Repository snapshot unavailable"))
}

/// Lab reads the same pinned, scoped inventory as read_source. No fallback
/// to the filesystem for missing browser dependencies.
pub(crate) struct BrowserSources {
    index: SharedReferenceIndex,
    root: PathBuf,
}
pub(crate) fn browser_sources(c:&Connection,p:&str,a:&Value)->Result<BrowserSources>{
    let index=shared_reference_index(c,p,a)?;
    ensure!(a["generation"]==index.generation(), "Pin the current repository generation");
    Ok(BrowserSources{index,root:attached(c,p)?.context("Repository unavailable")?})
}
impl BrowserSources {
    pub fn git_evidence<'a>(&self,c:&Connection,p:&str,paths:impl Iterator<Item=&'a str>)->Result<Value>{
        let revision:i64=c.query_row("SELECT root_revision FROM projects WHERE id=?",[p],|row|row.get(0))?;
        let approved=git_grants()?.get(p).filter(|g|g.source==self.root&&g.root_revision==revision).map(|g|g.main_root.clone());
        let Ok(location)=git_location(&self.root,approved.as_deref()) else{return Ok(Value::Null)};
        if observe_git_head(&location)["commit"].is_null(){return Ok(Value::Null);}
        // Unsupported Git formats must not block acquisition of shared source.
        Ok(git_history::browser_head(&location,paths).unwrap_or(Value::Null))
    }
    pub fn paths(&self)->impl Iterator<Item=&str> {
        self.index.0.files.iter().filter(|e|e.kind=="text").map(|e|e.path.as_str())
    }
    pub fn partial(&self)->bool { self.index.partial() }
    pub fn alias(&self,from:&str,spec:&str)->Result<Option<String>> {
        let snapshot=&self.index.0;
        let index=snapshot.files.binary_search_by(|e|e.path.as_str().cmp(from)).map_err(|_|anyhow!("Source missing from snapshot"))?;
        let fact=snapshot.files[index].analysis.as_ref().and_then(|analysis|analysis.facts.iter().find(|f|f.is_import&&f.name==spec));
        let Some(fact)=fact else{return Ok(None)};
        // Require an exact indexed import first. Only the acquisition resolver
        // strips the browser mode, leaving the shared semantic facts intact.
        let resolved=match spec.split_once('?') {
            Some((path,"raw"|"inline"|"url")) if !path.contains('#') => {
                let mut asset=fact.clone();
                asset.name=path.to_owned();
                resolution(snapshot,from,&asset)
            }
            _=>resolution(snapshot,from,fact),
        };
        if resolved["status"]!="candidate"{return Ok(None)}
        for config in ["scopeConfig","config"]{
            if let Some(path)=resolved[config].as_str(){self.read(path)?;}
        }
        Ok(resolved["candidates"][0].as_str().filter(|path|self.fingerprint(path).is_some()).map(str::to_owned))
    }
    // Test the shared inventory only. A binary or unparsed entry still
    // occupies its own path, including file/directory collisions on Windows.
    pub fn occupied(&self,path:&str)->bool{
        fn prefix(file:&str,other:&str)->bool{
            other.get(..file.len()).is_some_and(|s|s.eq_ignore_ascii_case(file))
                && matches!(other.as_bytes().get(file.len()),None|Some(b'/'))
        }
        self.index.0.files.iter().any(|entry|prefix(path,&entry.path)||prefix(&entry.path,path))
    }
    pub fn matches_asset(&self,path:&str,bytes:&[u8])->bool{
        let files=&self.index.0.files;
        files.binary_search_by(|e|e.path.as_str().cmp(path)).ok().is_some_and(|i|files[i].hash.as_deref()==Some(&hash(bytes)))
    }
    pub fn fingerprint(&self,path:&str)->Option<&str>{
        self.index.hash(path)
    }
    pub fn read(&self,path:&str)->Result<Vec<u8>> {
        let expected=self.fingerprint(path).context("Not in the shared text inventory")?;
        let (bytes,_)=read_source(&self.root,path).map_err(|_|anyhow!("Unavailable source {path}, rescan locally"))?;
        ensure!(hash(&bytes)==expected&&!bytes.contains(&0)&&std::str::from_utf8(&bytes).is_ok(),"Source changed at {path}, rescan locally");
        Ok(bytes)
    }
}

/// Read-only membership view of an indexed checkout.
pub(super) struct SharedReferenceIndex(Arc<Snapshot>);
impl SharedReferenceIndex {
    pub(super) fn partial(&self)->bool{self.0.partial}
    pub(super) fn generation(&self)->&str{&self.0.generation}
    pub(super) fn hash(&self,path:&str)->Option<&str>{
        let index=self.0.files.binary_search_by(|e|e.path.as_str().cmp(path)).ok()?;
        let file=&self.0.files[index];
        if file.kind=="text" { file.hash.as_deref() } else { None }
    }
    pub(super) fn contains(&self,path:&str,hash:&str)->bool{
        self.hash(path)==Some(hash)
    }
}
// Desktop review uses the attached root. MCP always requires authorized_snapshot below.
pub(super) fn desktop_reference_index(c:&Connection,p:&str,a:&Value)->Result<SharedReferenceIndex>{
    let root=attached(c,p)?.context("Attach a repository first")?;
    let current=snapshot(p,&root)?;
    ensure!(current.generation==id(a,"generation")?,"Repository scan changed. Review the links again.");
    Ok(SharedReferenceIndex(current))
}
pub(super) fn shared_reference_index(c:&Connection,p:&str,a:&Value)->Result<SharedReferenceIndex>{
    let root=attached(c,p)?.ok_or_else(||anyhow!("Repository scope unavailable"))?;
    let snapshot=authorized_snapshot(p,&root,a)?;check_generation(a,&snapshot)?;
    if a.get("offset").and_then(Value::as_u64).unwrap_or(0)>0{ensure!(a.get("generation").and_then(Value::as_str).is_some(),"Continue with the original snapshot generation");}
    Ok(SharedReferenceIndex(snapshot))
}

fn snapshot_changes(snapshot: &Snapshot, a: &Value) -> Result<Value> {
    check_generation(a, snapshot)?;
    let (limit, offset) = page(a);
    ensure!(offset == 0 || a["generation"].is_string(), "Continue with the original snapshot generation");
    let delta = snapshot.delta.as_ref();
    let since = delta.map(|d| d.since_generation.as_str());
    if let Some(expected) = a["sinceGeneration"].as_str() {
        ensure!(since == Some(expected), "Previous repository snapshot is no longer available for comparison");
    }
    let path = a["path"].as_str();
    let changes = entries_at_path(delta.map_or(&[][..], |d| d.items.as_slice()), path, |item| &item.path)?;
    let mut result = json!({
        "generation": snapshot.generation, "sinceGeneration": since, "snapshotAtMs": snapshot.created_at_ms,
        "added": delta.map_or(0, |d| d.added), "modified": delta.map_or(0, |d| d.modified),
        "removed": delta.map_or(0, |d| d.removed), "partial": delta.map_or(snapshot.partial, |d| d.partial),
        "detailTruncated": delta.is_some_and(|d| d.detail_truncated),
        "nextOffset": null, "items": [],
    });
    if path.is_some() {
        // The global counters include changes whose details could not be retained.
        // Within a path only retained observations can be counted.
        for kind in ["added", "modified", "removed"] {
            result[kind] = json!(changes.iter().filter(|change| change.kind == kind).count());
        }
    }
    let b = context::budget(a);
    let set_next = |result: &mut Value, next: usize| {
        result["nextOffset"] = json!((next < changes.len()).then_some(next));
    };
    let first = offset as usize;
    for (i, change) in changes.iter().enumerate().skip(first).take(limit as usize) {
        result["items"].as_array_mut().expect("change array").push(json!({
            "path": change.path, "kind": change.kind, "hash": change.hash, "canPreview": change.can_preview,
        }));
        set_next(&mut result, i + 1);
        if !context::fits(&result, b)? {
            let items = result["items"].as_array_mut().expect("change array");
            items.pop();
            ensure!(!items.is_empty(), "Change result cannot fit budget; increase it");
            set_next(&mut result, i);
            break;
        }
    }
    context::bounded(result, b)
}
fn shared_status(p:&str,root:&Path,a:&Value)->Result<Value>{
    let snapshot=authorized_snapshot(p,root,a)?;
    let all=lock()?;let state=all.get(p).filter(|s|s.scope_id==a["repositoryScope"].as_str().unwrap_or(""));
    context::bounded(json!({"generation":snapshot.generation,"snapshotAtMs":snapshot.created_at_ms,"watchEnabled":state.is_some_and(|s|s.watch.is_some()),"files":snapshot.files.len(),"syntaxFacts":snapshot.semantic_count,"callSites":snapshot.call_count,
      "partialInventory":snapshot.partial,"incompleteSyntaxFiles":snapshot.semantic_partial,"incompleteCallFiles":snapshot.call_partial,
      "textTerms":snapshot.text_count,"incompleteTextFiles":snapshot.text_partial,
      "status":state.map(|s|s.status).unwrap_or("unavailable"),"watchPending":state.and_then(|s|s.watch.as_ref()).is_some_and(|w|w.state().0),"watchFaulted":state.and_then(|s|s.watch.as_ref()).is_some_and(|w|w.state().1),"parserVersion":semantic::VERSION,
      "evidence":"syntax and path heuristics; no compiler resolution","refresh":"Use the Architect desktop to scan."}),context::budget(a))
}
// A metadata difference can explain an empty or outdated snapshot result.
// Matching metadata cannot establish freshness. Only read_source verifies bytes.
fn rescan_reason(root: &Path, entry: &Entry) -> Option<&'static str> {
    if entry.kind != "text" { return None; }
    let Ok((_,meta)) = checked_path(root,&entry.path) else { return Some("indexed file unavailable"); };
    if meta.len() != entry.size { return Some("file size changed"); }
    if let (Some(indexed),Ok(current)) = (entry.modified,meta.modified()) {
        if current != indexed { return Some("file timestamp changed"); }
    }
    None
}
fn shared_search(p:&str,root:&Path,a:&Value)->Result<Value>{
    let snapshot=authorized_snapshot(p,root,a)?;
    check_generation(a,&snapshot)?;
    let (limit,offset)=page(a);
    ensure!(offset==0||a.get("generation").and_then(Value::as_str).is_some(),"Continue with the original snapshot generation");
    let kind=a.get("kind").and_then(Value::as_str).unwrap_or("files");
    ensure!(["files","symbols","imports","calls","references","text","coverage"].contains(&kind),"Invalid repository search kind");
    let query=field(a,"query",512,true)?;
    let coverage = (kind=="coverage").then_some(query.trim());
    if let Some(index) = coverage {
        ensure!(matches!(index,"symbols"|"imports"|"calls"|"references"|"text"),"For coverage, use query symbols, imports, calls, references or text");
    }
    let mut request=a.clone();request["limit"]=json!(a.get("limit").and_then(Value::as_i64).unwrap_or(5).clamp(1,20).min(limit));
    let response=if kind=="files" || coverage.is_some(){list(&snapshot,&request,coverage)?}else{semantic_search(&snapshot,&request)?};
    let scope_partial=&response["partial"];
    let items=response["items"].as_array().ok_or_else(||anyhow!("Invalid search response"))?;
    let b=context::budget(a);
    let (scan_status,watch_pending,watch_faulted)={let all=lock()?;let state=all.get(p);let flags=state.and_then(|s|s.watch.as_ref()).map(|w|w.state()).unwrap_or((false,false));(state.map(|s|s.status).unwrap_or("unavailable"),flags.0,flags.1)};
    let envelope=|included:&Vec<Value>|{ let mut response=json!({"generation":snapshot.generation,"snapshotAtMs":snapshot.created_at_ms,"scanStatus":scan_status,"watchPending":watch_pending,"watchFaulted":watch_faulted,"kind":kind,"items":included,
      "nextOffset":if included.len()<items.len()||response["nextOffset"].is_number(){Some(offset+included.len() as i64)}else{None},
      "partialInventory":snapshot.partial,"incompleteSyntaxFiles":snapshot.semantic_partial,"incompleteCallFiles":snapshot.call_partial,
      "incompleteTextFiles":snapshot.text_partial,"parserVersion":semantic::VERSION});
      if kind=="references" || coverage==Some("references"){response["incompleteReferenceFiles"]=json!(snapshot.reference_partial);}
      if let Some(index) = coverage { response["index"] = json!(index); }
      if a["path"].is_string(){response["partial"]=scope_partial.clone();}
      response
    };
    let mut out=Vec::new();
    for item in items{
        out.push(item.clone());
        if !context::fits(&envelope(&out),b)?{
            out.pop();
            ensure!(!out.is_empty(),"Search result cannot fit budget; increase it or use a shorter path query");
            break;
        }
    }
    let mut result = envelope(&out);
    // Only diagnose a file already present in the authorized snapshot.
    // Never echo a missing path or suggest a lexical index we do not have.
    if let Some(path) = a["path"].as_str().filter(|v| !v.ends_with('/')) {
        if let Some(entry) = snapshot.search_entries(Some(path))?.first() {
            if let Some(reason) = rescan_reason(root,entry) {
                result["rescanReason"] = json!(reason);
                if !context::fits(&result,b)? { result = envelope(&out); }
            } else if offset == 0 && out.is_empty() && kind != "files" {
                let index = coverage.unwrap_or(kind);
                let grammar = Grammar::for_path(path);
                let issue = match index {
                    _ if entry.kind == "binary" => Some("binary"),
                    "text" if grammar.is_some() => Some("no-text-index"),
                    "text" => index_issue(entry,index),
                    _ if grammar.is_none() => Some("no-syntax-grammar"),
                    "references" if !grammar.is_some_and(Grammar::supports_type_references) => Some("unsupported-references"),
                    _ => index_issue(entry,index),
                };
                if let Some(reason) = issue {
                    result["indexIssue"] = json!(reason);
                    if index != "text" && entry.text_index.is_some() { result["tryKind"] = json!("text"); }
                    // A parsed file has no lexical postings. Reuse its permitted
                    // fingerprint for a literal read without a second file lookup.
                    if kind == "text" && reason == "no-text-index" && entry.kind == "text" {
                        result["source"] = json!({"path":path,"hash":entry.hash});
                        if !context::fits(&result,b)? { result.as_object_mut().unwrap().remove("source"); }
                    }
                    if !context::fits(&result,b)? { result = envelope(&out); }
                }
            }
        }
    }
    context::bounded(result,b)
}
fn shared_read(p:&str,root:&Path,a:&Value)->Result<Value>{
    let snapshot=authorized_snapshot(p,root,a)?;
    let generation=id(a,"generation")?;ensure!(snapshot.generation==generation,"Repository snapshot changed; restart query");
    let path=field(a,"path",4096,true)?;
    let expected=field(a,"hash",64,true)?;
    ensure!(expected.len()==64&&expected.bytes().all(|b|b.is_ascii_hexdigit()),"Invalid source fingerprint");
    let entry=snapshot.files.binary_search_by(|e|e.path.as_str().cmp(path)).ok().map(|i|&snapshot.files[i]).ok_or_else(||anyhow!("File not in shared inventory"))?;
    // Only indexed UTF-8 bytes may be returned. Supplying a new hash obtained
    // elsewhere cannot authorize unindexed content. An ordinary local preview
    // is intentionally more permissive and is not exposed to the bridge.
    ensure!(entry.kind=="text"&&entry.hash.as_deref()==Some(expected),"File or fingerprint not in shared text inventory");
    let (bytes,_)=read_source(root,path).map_err(|_|anyhow!("Indexed source is unavailable; rescan locally"))?;
    ensure!(hash(&bytes)==expected,"Indexed source changed; rescan locally before reading");
    ensure!(!bytes.contains(&0),"Binary content is not shared");
    let text=std::str::from_utf8(&bytes).context("Unsupported source encoding")?;
    let b = context::budget(a);
    let find = (!a["find"].is_null()).then(||field(a,"find",512,true)).transpose()?;
    let after = a["afterBytes"].as_u64();
    ensure!(a["afterBytes"].is_null() || (find.is_some() && after.is_some()),
        "Use a nonnegative afterBytes only with find");
    let window = |range: &Value, single: bool| -> Result<_> {
        let start = if single && find.is_some() && range["startByte"].is_null() { 0 }
            else { range["startByte"].as_u64().ok_or_else(||anyhow!("Supply startByte, find or ranges"))? };
        let end = if single && range["endByte"].is_null() { bytes.len() as u64 }
            else { range["endByte"].as_u64().ok_or_else(||anyhow!("Each range requires endByte"))? };
        ensure!(start <= end && end <= bytes.len() as u64, "Invalid source range");
        let (start,end) = (start as usize,end as usize);
        ensure!(text.is_char_boundary(start) && text.is_char_boundary(end), "Range must use UTF-8 byte boundaries");
        Ok((start,end))
    };
    let position = |start: usize| {
        let line = 1 + bytes[..start].iter().filter(|b| **b == b'\n').count();
        let line_start = bytes[..start].iter().rposition(|b| *b == b'\n').map(|i| i+1).unwrap_or(0);
        (line,start-line_start+1)
    };
    // A batch shares one verified file. Keep its exact ranges in request order
    // and fail the whole read if any range is invalid or the result cannot fit.
    if !a["ranges"].is_null() {
        ensure!(find.is_none() && a["startByte"].is_null() && a["endByte"].is_null(), "Supply ranges without find, startByte or endByte");
        let ranges = a["ranges"].as_array().filter(|r| (1..=8).contains(&r.len()))
            .ok_or_else(||anyhow!("Supply 1 to 8 byte ranges for one file"))?;
        let mut items = Vec::with_capacity(ranges.len());
        let mut spare = b;
        let too_large = "Use fewer or shorter ranges, or a single startByte for a paged read";
        for range in ranges {
            let (start,end) = window(range,false)?;
            let (line,column) = position(start);
            ensure!(end-start <= spare, too_large);
            spare -= end-start;
            items.push(json!({"startByte":start,"endByte":end,"firstLine":line,"firstByteColumn":column,"text":&text[start..end]}));
        }
        let result = json!({"path":path,"hash":expected,"generation":generation,"items":items,"evidence":"indexed source bytes"});
        ensure!(context::fits(&result,b)?, too_large);
        return Ok(result);
    }
    let (mut start,requested_end) = window(a,true)?;
    // Locate a literal in the already verified bytes, including strings and
    // comments outside the syntax index. Never return bytes outside the window.
    let matched = if let Some(needle) = find {
        let Some(relative) = text[start..requested_end].find(needle) else {
            return context::bounded(json!({"path":path,"hash":expected,"generation":generation,
                "match":null,"nextOffset":null}),b);
        };
        let at = start + relative;
        let line_start = text[start..at].rfind('\n').map_or(start, |i| start+i+1);
        start = line_start.max(context::clip(text,at.saturating_sub(96)).len());
        Some((at,at+needle.len()))
    } else { None };
    let (line,column) = position(start);
    let remain = &text[start..requested_end];
    let remain = if let Some((_,to)) = matched {
        // The default covers the whole preview. An explicit allowance starts
        // at the end of the literal, regardless of preceding indentation.
        let limit = after.map_or(1024, |n| to-start + n.min(b as u64) as usize);
        context::clip(remain,limit)
    } else { remain };
    let make = |part:&str| {
        let end = start+part.len();
        let mut reply = json!({"path":path,"hash":expected,"generation":generation,"startByte":start,
            "endByte":end,"requestedEndByte":requested_end,"firstLine":line,"firstByteColumn":column,
            "text":part,"nextOffset":(end<requested_end).then_some(end),"evidence":"indexed source bytes"});
        if let Some((from,to)) = matched {
            reply["match"] = json!({"startByte":from,"endByte":to});
        }
        reply
    };
    let reply = context::bounded_text(remain,b,make,"source window")?;
    if let Some((_,end)) = matched {
        ensure!(reply["endByte"].as_u64().is_some_and(|last|last >= end as u64),
            "Increase budgetBytes to include the full match");
    }
    Ok(reply)
}


/// A local authored source link is captured only from a current indexed text
/// fingerprint. The reference is independent of the volatile snapshot ID.
pub(super) fn capture_reference(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let root=attached(c,p)?.ok_or_else(||anyhow!("Attach and scan a repository first"))?;
    let snapshot=snapshot(p,&root)?;let generation=id(a,"generation")?;
    ensure!(snapshot.generation==generation,"Repository snapshot changed; select a current source");
    let path=field(a,"path",4096,true)?;let expected=field(a,"hash",64,true)?;
    let e=snapshot.files.binary_search_by(|e|e.path.as_str().cmp(path)).ok().map(|i|&snapshot.files[i]).ok_or_else(||anyhow!("File not in snapshot"))?;
    ensure!(e.kind=="text"&&e.hash.as_deref()==Some(expected),"Indexed text fingerprint required");
    let (bytes,_)=read_source(&root,path)?;ensure!(hash(&bytes)==expected,"Source changed; rescan before linking");
    let text=std::str::from_utf8(&bytes).context("Unsupported source encoding")?;
    let start=a.get("startByte").and_then(Value::as_u64).unwrap_or(0);
    let end=a.get("endByte").and_then(Value::as_u64).unwrap_or(bytes.len() as u64);
    ensure!(start<=end&&end<=bytes.len() as u64&&text.is_char_boundary(start as usize)&&text.is_char_boundary(end as usize),"Invalid source byte range");
    let first_line=1+bytes[..start as usize].iter().filter(|b|**b==b'\n').count();
    // Name/kind are derived from indexed facts, not user-supplied evidence.
    let fact=e.analysis.as_ref().and_then(|a|a.facts.iter().find(|f|f.declaration.start==start as usize&&f.declaration.end==end as usize));
    Ok(json!({"path":path,"hash":expected,"startByte":start,"endByte":end,"firstLine":first_line,
        "symbol":fact.map(|f|&f.name),"symbolKind":fact.map(|f|f.kind),"parserVersion":fact.map(|_|semantic::VERSION),"evidence":"observed source bytes"}))
}
pub(super) fn inspect_reference(c:&Connection,p:&str,source:&Value,offset:Option<u64>)->Result<Value>{
    let root=match attached(c,p){Ok(Some(root))=>root,_=>return Ok(json!({"state":"unavailable","source":source}))};
    let path=s(source,"path")?;let expected=s(source,"hash")?;
    let (bytes,_)=match read_source(&root,path){Ok(v)=>v,Err(_)=>return Ok(json!({"state":"unavailable","source":source}))};
    if hash(&bytes)!=expected{return Ok(json!({"state":"changed","source":source}));}
    let text=std::str::from_utf8(&bytes).context("Unsupported source encoding")?;
    let start=source["startByte"].as_u64().ok_or_else(||anyhow!("Invalid stored reference"))?;
    let end=source["endByte"].as_u64().ok_or_else(||anyhow!("Invalid stored reference"))?;
    let at=offset.unwrap_or(start);
    ensure!(start<=at&&at<=end&&end<=bytes.len() as u64&&text.is_char_boundary(at as usize)&&text.is_char_boundary(end as usize),"Invalid reference window");
    let at=at as usize;let mut stop=(at+PREVIEW_BYTES).min(end as usize);while !text.is_char_boundary(stop){stop-=1;}
    let first_line=1+bytes[..at].iter().filter(|b|**b==b'\n').count();
    Ok(json!({"state":"verified","source":source,"text":&text[at..stop],"firstLine":first_line,"offset":at,"nextOffset":if stop<end as usize{Some(stop)}else{None}}))
}

pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    if m=="repository.share.info"{return share_info(c,p);}
    if m=="repository.watch"&&a.get("enabled").and_then(Value::as_bool)==Some(false){
        get_project(c,p)?;let mut all=lock()?;if let Some(s)=all.get_mut(p){s.watch=None;}return Ok(status(all.get(p),get_project(c,p)?["root"].is_string()));
    }
    let root=match attached(c,p){Ok(root)=>root,Err(e) if m=="repository.status"=>{let mut all=lock()?;if let Some(s)=all.get_mut(p){s.watch=None;if let Some(j)=&s.job{j.cancel.store(true,Ordering::Relaxed);}}let mut v=status(None,get_project(c,p)?["root"].is_string());v["status"]=json!("unavailable");v["error"]=json!(e.to_string());return Ok(v);},Err(e)=>return Err(e)};
    if m=="repository.status"{let all=lock()?;return Ok(status(all.get(p).filter(|s|Some(&s.root)==root.as_ref()),root.is_some()));}
    let root=root.ok_or_else(||anyhow!("Attach a local source root in project settings first"))?;
    match m{
        m if m.starts_with("repository.git.")=>git_dispatch(c,p,&root,m,a),
        "repository.scan"=>start(p,root,a.get("full").and_then(Value::as_bool).unwrap_or(false)),
        "repository.watch"=>set_watch(p,&root,a.get("enabled").and_then(Value::as_bool).ok_or_else(||anyhow!("Explicit enabled flag required"))?),
        "repository.cancel"=>{let all=lock()?;if let Some(s)=all.get(p).filter(|s|s.root==root){if let Some(j)=&s.job{j.cancel.store(true,Ordering::Relaxed);}}Ok(json!({"cancelRequested":true}))},
        "repository.list"=>list(snapshot(p,&root)?.as_ref(),a,None),
        "repository.changes"=>snapshot_changes(snapshot(p,&root)?.as_ref(),a),
        "repository.preview"=>preview(p,&root,a),
        "repository.semantic.search"=>semantic_search(snapshot(p,&root)?.as_ref(),a),
        "repository.semantic.file"=>file_semantics(p,&root,a),
        "repository.shared.status"=>shared_status(p,&root,a),
        "repository.shared.changes"=>snapshot_changes(authorized_snapshot(p,&root,a)?.as_ref(),a),
        "repository.shared.search"=>shared_search(p,&root,a),
        "repository.shared.read"=>shared_read(p,&root,a),
        _=>bail!("Unknown repository operation")
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn job()->Job{Job{cancel:Arc::new(AtomicBool::new(false)),visited:Arc::new(AtomicU64::new(0)),found:Arc::new(AtomicU64::new(0))}}
    #[test]
    fn current_chat_reports_only_the_live_repository_grant() -> Result<()> {
        let c = &mut crate::init(Connection::open_in_memory()?)?;
        let temp = tempfile::tempdir()?;
        let root = temp.path().canonicalize()?;
        let project = crate::dispatch(c, "project.create", &json!({"name":"Trains","root":root}))?;
        let p = project["id"].as_str().unwrap();
        let slot = crate::dispatch(c, "chat.create", &json!({
            "projectId":p,"requestId":Uuid::new_v4().to_string(),"id":Uuid::new_v4().to_string(),
            "label":"Dispatch","role":"Planner","area":"","provider":"","link":""
        }))?;
        let scope = Uuid::new_v4().to_string();
        let snapshot = Arc::new(scan(&root, None, &job(), false)?);
        lock()?.insert(p.to_owned(), State {
            scope_id:scope.clone(), root:root.clone(), watch:None, snapshot:Some(snapshot),
            job:None, status:"ready", error:None, last_used:Instant::now(),
        });
        let read = |c: &mut Connection, granted: &str| crate::dispatch(c, "coordinator.worker", &json!({
            "projectId":p,"slotId":slot["id"],"conversationId":slot["conversationId"],
            "repositoryScope":granted,"repositoryShared":true,"method":"coordinator.current",
            "params":{"projectId":p,"repositoryScope":scope,"repositoryShared":true,"budgetBytes":4096}
        }));
        assert_eq!(read(c, &scope)?["repositoryShared"], true);
        let wrong = read(c, &Uuid::new_v4().to_string())?;
        crate::dispatch(c, "project.update", &json!({"projectId":p,"name":"Trains","root":null}))?;
        assert_eq!(read(c, &scope)?["repositoryShared"], false);
        assert_eq!(wrong["repositoryShared"], false);
        Ok(())
    }

    #[test]fn git_head_is_bounded_read_only_and_resolves_loose_packed_and_detached(){
        let temp=std::env::temp_dir().join(format!("architect-git-{}",Uuid::new_v4()));
        fs::create_dir_all(temp.join(".git/refs/heads/feature")).unwrap();let root=temp.canonicalize().unwrap();
        let sha="a".repeat(40);let sha256="b".repeat(64);
        fs::write(root.join(".git/HEAD"),"ref: refs/heads/feature/map\n").unwrap();
        fs::write(root.join(".git/refs/heads/feature/map"),format!("{sha}\n")).unwrap();
        let v=git_head(&root);assert_eq!(v["state"],"branch");assert_eq!(v["branch"],"feature/map");assert_eq!(v["commit"],sha);
        fs::remove_file(root.join(".git/refs/heads/feature/map")).unwrap();
        fs::write(root.join(".git/packed-refs"),format!("# pack-refs with: peeled\n{sha256} refs/heads/feature/map\n")).unwrap();
        let v=git_head(&root);assert_eq!(v["commit"],sha256);assert_eq!(v["detail"],"Packed reference");
        fs::write(root.join(".git/HEAD"),format!("{sha256}\n")).unwrap();assert_eq!(git_head(&root)["state"],"detached");
        fs::write(root.join(".git/HEAD"),"ref: refs/heads/unborn\n").unwrap();assert_eq!(git_head(&root)["state"],"unresolved");
        fs::write(root.join(".git/HEAD"),"ref: refs/heads/../../outside\n").unwrap();assert_eq!(git_head(&root)["state"],"unsupported");
        fs::write(root.join(".git/HEAD"),"x".repeat(4097)).unwrap();assert_eq!(git_head(&root)["state"],"unavailable");
        fs::remove_dir_all(root.join(".git")).unwrap();assert_eq!(git_head(&root)["state"],"not-git");
        fs::write(root.join(".git"),"gitdir: ../outside/.git\n").unwrap();assert_eq!(git_head(&root)["state"],"unsupported");
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]fn disk_cache_reuses_only_current_hash_and_grammar(){
        let dir=std::env::temp_dir().join(format!("architect-cache-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();let root=dir.canonicalize().unwrap();
        let source=root.join("main.rs");fs::write(&source,"fn original() {}\n").unwrap();
        fs::write(root.join("main.ts"),"interface Holder {} function view(row: Holder) { return row; }").unwrap();
        let first=scan(&root,None,&job(),true).unwrap();let file=root.join("cache.json");
        write_disk_cache(&file,"fixture",&first).unwrap();let warm=load_disk_cache(&file,"fixture");
        assert_eq!(warm.len(),2);assert!(load_disk_cache(&file,"other").is_empty());
        let hit=scan_cached(&root,None,&job(),false,&DirtyPaths::default(),&warm).unwrap();assert_eq!(hit.warm_hits,2);assert!(hit.read_bytes>0);
        let cached = hit.files.iter().find(|e|e.path=="main.ts").unwrap().analysis.as_ref().unwrap();
        assert_eq!(cached.references.iter().map(|reference|reference.name.as_str()).collect::<Vec<_>>(),["Holder"]);
        let data=fs::read(&source).unwrap();let original=cached_analysis(&warm["main.rs"],&hash(&data),Grammar::Rust,&data,100).unwrap();
        assert_eq!(original.facts[0].name,"original");assert!(cached_analysis(&warm["main.rs"],&hash(&data),Grammar::TypeScript,&data,100).is_none());
        let mut tampered=warm["main.rs"].clone();tampered["facts"][0]["name"]=json!("fabricated");assert!(cached_analysis(&tampered,&hash(&data),Grammar::Rust,&data,100).is_none());
        fs::write(&source,"fn modified() {}\n").unwrap();let fresh=scan_cached(&root,None,&job(),false,&DirtyPaths::default(),&warm).unwrap();
        assert_eq!(fresh.files.iter().find(|e|e.path=="main.rs").unwrap().analysis.as_ref().unwrap().facts[0].name,"modified");
        fs::write(&file,"not JSON").unwrap();assert!(load_disk_cache(&file,"fixture").is_empty());fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn unchanged_files_at_the_fact_limit_reuse_partial_analysis_until_a_full_scan() {
        let temp = std::env::temp_dir().join(format!("architect-reuse-limited-{}", Uuid::new_v4()));
        fs::create_dir(&temp).unwrap();
        let root = temp.canonicalize().unwrap();
        let source=(0..540).map(|i|format!("export function observed_{i}() {{}}\n")).collect::<String>();
        fs::write(root.join("limited.ts"), &source).unwrap();

        let initial=scan(&root,None,&job(),true).unwrap();
        let entry=initial.files.iter().find(|file|file.path=="limited.ts").unwrap();
        let analysis=entry.analysis.as_ref().unwrap();
        assert_eq!(analysis.status,"partial");
        assert_eq!(entry.syntax_issue,Some("partial"));
        assert_eq!(analysis.facts.len(),semantic::MAX_FACTS_PER_FILE);
        assert!(reusable_analysis(analysis,semantic::MAX_FACTS_PER_FILE));
        assert!(!reusable_analysis(analysis,semantic::MAX_FACTS_PER_FILE-1));

        let unchanged=scan(&root,Some(&initial),&job(),false).unwrap();
        assert_eq!(unchanged.read_bytes,0);
        assert_eq!(unchanged.semantic_partial,1);
        assert!(Arc::ptr_eq(analysis,unchanged.files[0].analysis.as_ref().unwrap()));

        let fresh=scan(&root,Some(&unchanged),&job(),true).unwrap();
        assert_eq!(fresh.read_bytes,source.len() as u64);
        assert_eq!(fresh.semantic_partial,1);
        assert!(!Arc::ptr_eq(analysis,fresh.files[0].analysis.as_ref().unwrap()));
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]fn ignored_files_safe_preview_incremental(){
        let temp=std::env::temp_dir().join(format!("architect-repo-{}",Uuid::new_v4()));fs::create_dir_all(temp.join("src")).unwrap();let root=temp.canonicalize().unwrap();
        fs::write(root.join(".gitignore"),"ignored.txt\n").unwrap();fs::write(root.join("ignored.txt"),"no").unwrap();fs::write(root.join(".env"),"secret").unwrap();fs::write(root.join("mcp-local.json"),"private grant").unwrap();fs::write(root.join("mcp-remote.json.tmp"),"private grant").unwrap();
        fs::create_dir(root.join("node_modules")).unwrap();fs::write(root.join("node_modules/x.js"),"no").unwrap();
        fs::write(root.join("src/main.rs"),"fn main() { /* 🌊 */ }\n").unwrap();fs::write(root.join("src/bin.dat"),[0,1,2]).unwrap();
        let first=scan(&root,None,&job(),false).unwrap();
        assert!(first.files.iter().any(|e|e.path=="src/main.rs"&&e.kind=="text"));
        assert!(first.files.iter().any(|e|e.path=="src/bin.dat"&&e.kind=="binary"));
        for blocked in ["ignored.txt",".env","node_modules/x.js","mcp-local.json","mcp-remote.json.tmp"]{assert!(!first.files.iter().any(|e|e.path==blocked),"{blocked}");}
        assert!(checked_path(&root,"../outside").is_err());assert!(checked_path(&root,".env").is_err());assert!(checked_path(&root,"src/main.rs").is_ok());
        let next=scan(&root,Some(&first),&job(),false).unwrap();assert_eq!(next.changed,0);assert_eq!(next.read_bytes,0);assert_eq!(first.semantic_count,1);assert!(Arc::ptr_eq(first.files.iter().find(|e|e.path=="src/main.rs").unwrap().analysis.as_ref().unwrap(),next.files.iter().find(|e|e.path=="src/main.rs").unwrap().analysis.as_ref().unwrap()));
        let full=scan(&root,Some(&next),&job(),true).unwrap();assert_eq!(full.changed,0);assert!(full.read_bytes>0);
        fs::write(root.join("src/main.rs"),"fn updated() {}\n// new length").unwrap();fs::remove_file(root.join("src/bin.dat")).unwrap();
        let updated=scan(&root,Some(&next),&job(),false).unwrap();assert_eq!(updated.changed,1);assert_eq!(updated.removed,1);
        assert!(snapshot_changes(&first,&json!({})).unwrap()["sinceGeneration"].is_null());
        let delta_first = snapshot_changes(&updated,&json!({"sinceGeneration":next.generation,"limit":1})).unwrap();
        assert_eq!(delta_first["generation"],updated.generation);
        assert_eq!(delta_first["removed"],1);
        assert_eq!(delta_first["items"][0]["kind"],"removed");
        assert!(delta_first["items"][0]["hash"].is_null());
        assert_eq!(delta_first["nextOffset"],1);
        let delta_second = snapshot_changes(&updated,&json!({"generation":updated.generation,"offset":1})).unwrap();
        assert_eq!(delta_second["items"][0]["path"],"src/main.rs");
        assert_eq!(delta_second["items"][0]["kind"],"modified");
        assert!(delta_second["nextOffset"].is_null());
        assert!(snapshot_changes(&updated,&json!({"offset":1})).is_err());
        assert!(snapshot_changes(&updated,&json!({"sinceGeneration":first.generation})).is_err());
        let incomplete = repository_delta::Delta::between(&root,&next,&updated.files,true,&AtomicBool::new(false),Instant::now()+Duration::from_secs(5));
        assert_eq!(incomplete.removed,0);
        assert!(incomplete.partial);
        let cancelled=job();cancelled.cancel.store(true,Ordering::Relaxed);assert!(scan(&root,None,&cancelled,false).is_err());
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn scoped_changes_page_confirmed_details_and_keep_completeness_flags() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        for dir in ["src", "src/nested", "src-other"] {
            fs::create_dir(root.join(dir)).unwrap();
        }
        fs::write(root.join("src/nested/old.rs"), "fn old() {}").unwrap();
        let initial = scan(&root, None, &job(), false).unwrap();
        fs::remove_file(root.join("src/nested/old.rs")).unwrap();
        for name in ["src/new.rs", "src-other/sibling.rs"] {
            fs::write(root.join(name), "fn added() {}").unwrap();
        }
        let mut updated = scan(&root, Some(&initial), &job(), true).unwrap();
        let page = snapshot_changes(&updated, &json!({"path":"src/","limit":1})).unwrap();
        assert_eq!((page["added"].as_u64(), page["removed"].as_u64()), (Some(1), Some(1)));
        assert_eq!(page["items"][0]["path"], "src/nested/old.rs");
        assert!(page["items"][0]["hash"].is_null());
        assert_eq!(page["nextOffset"], 1);
        let next = snapshot_changes(&updated, &json!({"path":"src/","offset":1,"generation":updated.generation})).unwrap();
        assert_eq!(next["items"][0]["path"], "src/new.rs");
        assert!(next["nextOffset"].is_null());
        let exact = snapshot_changes(&updated, &json!({"path":"src/nested/old.rs"})).unwrap();
        assert_eq!(exact["removed"], 1);
        assert!(exact["nextOffset"].is_null());
        assert!(snapshot_changes(&updated, &json!({"path":"src/","sinceGeneration":"expired"})).is_err());

        // Simulate a confirmed change whose detail was dropped under the retention cap.
        let delta = updated.delta.as_mut().unwrap();
        delta.items.retain(|entry| entry.path != "src/new.rs");
        delta.detail_truncated = true;
        delta.partial = true;
        let scoped = snapshot_changes(&updated, &json!({"path":"src/new.rs"})).unwrap();
        assert!(scoped["items"].as_array().unwrap().is_empty());
        assert_eq!(scoped["added"], 0);
        assert_eq!(scoped["partial"], true);
        assert_eq!(scoped["detailTruncated"], true);
        assert_eq!(snapshot_changes(&updated, &json!({})).unwrap()["added"], 2);
    }

    #[cfg(windows)]
    #[test]
    fn case_only_rename_reconciles_exact_indexed_spellings() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir(root.join("src")).unwrap();
        let old_path = "src/Résumé.ts";
        let new_path = "src/résumé.ts";
        fs::write(root.join(old_path), "export function review() {}\n").unwrap();
        let initial = scan(&root, None, &job(), false).unwrap();
        fs::rename(root.join(old_path), root.join(new_path)).unwrap();
        let updated = scan(&root, Some(&initial), &job(), false).unwrap();
        let delta = snapshot_changes(&updated, &json!({"sinceGeneration":initial.generation})).unwrap();
        assert_eq!(delta["added"], 1);
        assert_eq!(delta["removed"], 1);
        assert_eq!(delta["partial"], false);
        assert_eq!(delta["items"][0]["path"], old_path);
        assert_eq!(delta["items"][0]["kind"], "removed");
        assert!(delta["items"][0]["hash"].is_null());
        assert_eq!(delta["items"][1]["path"], new_path);
        assert_eq!(delta["items"][1]["kind"], "added");
        assert_eq!(updated.files[0].hash, initial.files[0].hash);

        fs::rename(root.join(new_path), root.join(old_path)).unwrap();
        fs::write(root.join(".ignore"), format!("{old_path}\n")).unwrap();
        let hidden = scan(&root, Some(&updated), &job(), false).unwrap();
        let delta = snapshot_changes(&hidden, &json!({"sinceGeneration":updated.generation})).unwrap();
        assert_eq!(delta["removed"], 0);
        assert_eq!(delta["partial"], true);
        assert!(delta["items"].as_array().unwrap().iter().all(|item|
            item["path"] != old_path && item["path"] != new_path
        ));
    }

    #[test]fn import_candidates_and_deleted_symbols(){
        let dir=std::env::temp_dir().join(format!("architect-semantic-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();let root=dir.canonicalize().unwrap();
        fs::write(root.join("main.ts"),"import {foo} from './dep';\nimport './missing';\nexport const run=()=>foo();").unwrap();
        fs::write(root.join("dep.ts"),"export function foo() {}").unwrap();
        let first=scan(&root,None,&job(),false).unwrap();
        let main=first.files.iter().find(|e|e.path=="main.ts").unwrap().analysis.as_ref().unwrap();
        let dep=main.facts.iter().find(|f|f.name=="./dep").unwrap();assert_eq!(resolution(&first,"main.ts",dep)["status"],"candidate");
        let missing=main.facts.iter().find(|f|f.name=="./missing").unwrap();assert_eq!(resolution(&first,"main.ts",missing)["status"],"unresolved");
        fs::write(root.join("dep.js"),"export function foo() {}").unwrap();
        let second=scan(&root,Some(&first),&job(),false).unwrap();assert_eq!(resolution(&second,"main.ts",dep)["status"],"ambiguous");
        fs::remove_file(root.join("dep.ts")).unwrap();fs::remove_file(root.join("dep.js")).unwrap();
        let third=scan(&root,Some(&second),&job(),false).unwrap();assert_eq!(resolution(&third,"main.ts",dep)["status"],"unresolved");assert_eq!(third.removed,2);
        assert!(check_generation(&json!({"generation":first.generation}),&third).is_err());fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn alias_evidence_follows_the_nearest_indexed_config_and_snapshot() {
        let temp = std::env::temp_dir().join(format!("architect-alias-{}", Uuid::new_v4()));
        fs::create_dir_all(temp.join("app/first")).unwrap();
        fs::create_dir_all(temp.join("app/second")).unwrap();
        let root = temp.canonicalize().unwrap();
        fs::write(root.join("tsconfig.json"), r#"{
            // The nearest config is authoritative even when invalid.
            "compilerOptions": {"paths": {"@lib/*": ["root/*"]}},
        }"#).unwrap();
        fs::write(root.join("app/tsconfig.json"), r#"{
            "compilerOptions": {
              "baseUrl": ".",
              "paths": {
                "@lib/*": ["missing/*", "first/*", "second/*"],
                "@lib/special": ["second/file"],
                "@outside/*": ["../../outside/*"],
              },
            },
        }"#).unwrap();
        let source = "import '@lib/file';\nexport {value} from '@lib/special';\nimport '@outside/file';";
        fs::write(root.join("app/main.ts"), source).unwrap();
        for path in ["app/first/file.ts", "app/second/file.ts"] {
            fs::write(root.join(path), "export const value = 1;").unwrap();
        }
        let query = |snapshot: &Snapshot, specifier: &str| {
            let main = snapshot.files.iter().find(|e| e.path == "app/main.ts").unwrap();
            let fact = main.analysis.as_ref().unwrap().facts.iter().find(|f| f.name == specifier).unwrap();
            resolution(snapshot, &main.path, fact)
        };
        let first = scan(&root, None, &job(), false).unwrap();
        let observed = query(&first, "@lib/file");
        assert_eq!(observed["status"], "candidate");
        assert_eq!(observed["candidates"], json!(["app/first/file.ts"]));
        assert_eq!(observed["config"], "app/tsconfig.json");
        assert_eq!(query(&first, "@lib/special")["candidates"], json!(["app/second/file.ts"]));
        assert_eq!(query(&first, "@outside/file")["status"], "unresolved");

        let reused = scan(&root, Some(&first), &job(), false).unwrap();
        assert_eq!(reused.read_bytes, 0);
        assert_eq!(query(&reused, "@lib/file"), observed);

        fs::write(root.join("app/tsconfig.json"), r#"{"compilerOptions":{"paths":{"@lib/*":["second/*"]}}}"#).unwrap();
        let second = scan(&root, Some(&reused), &job(), false).unwrap();
        let updated = query(&second, "@lib/file");
        assert_ne!(observed["configHash"], updated["configHash"]);
        assert_eq!(updated["candidates"], json!(["app/second/file.ts"]));
        assert_eq!(query(&first, "@lib/file"), observed);

        fs::write(root.join("app/tsconfig.json"), r#"{"extends":"../tsconfig.json"}"#).unwrap();
        let third = scan(&root, Some(&second), &job(), false).unwrap();
        let inherited = query(&third, "@lib/file");
        assert_eq!(inherited["status"], "unresolved");
        assert_eq!(inherited["config"], "tsconfig.json");
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn alias_inheritance_reuses_cached_parents_and_applies_overrides_in_order() {
        let temp = std::env::temp_dir().join(format!("architect-alias-inheritance-{}", Uuid::new_v4()));
        for dir in ["app", "configs", "base", "override"] {
            fs::create_dir_all(temp.join(dir)).unwrap();
        }
        let root = temp.canonicalize().unwrap();
        let base = root.join("configs/base.json");
        let later = root.join("configs/override.json");
        fs::write(&base, r#"{"compilerOptions":{"baseUrl":"../base","paths":{"@shared/*":["*"]}}}"#).unwrap();
        fs::write(&later, r#"{"compilerOptions":{"baseUrl":"../override"}}"#).unwrap();
        fs::write(root.join("app/tsconfig.json"), r#"{"extends":["../configs/base","../configs/override.json"]}"#).unwrap();
        fs::write(root.join("app/main.ts"), "import '@shared/module'").unwrap();
        for dir in ["base", "override"] {
            fs::write(root.join(dir).join("module.ts"), "export const test = true").unwrap();
        }
        let query = |snapshot: &Snapshot| {
            let source = snapshot.files.iter().find(|entry| entry.path=="app/main.ts").unwrap();
            let fact = source.analysis.as_ref().unwrap().facts.iter().find(|fact| fact.is_import).unwrap();
            resolution(snapshot, &source.path, fact)
        };
        let first = scan(&root, None, &job(), false).unwrap();
        let initial = query(&first);
        assert_eq!(initial["candidates"], json!(["override/module.ts"]));
        assert_eq!(initial["config"], "configs/base.json");
        assert_eq!(initial["scopeConfig"], "app/tsconfig.json");

        let reused = scan(&root, Some(&first), &job(), false).unwrap();
        assert_eq!(reused.read_bytes, 0);
        assert_eq!(query(&reused), initial);

        fs::write(&later, r#"{"compilerOptions":{"baseUrl":"../base"}}"#).unwrap();
        let second = scan(&root, Some(&reused), &job(), false).unwrap();
        assert_eq!(query(&second)["candidates"], json!(["base/module.ts"]));

        fs::write(&base, r#"{"extends":"./override.json"}"#).unwrap();
        fs::write(&later, r#"{"extends":"./base.json"}"#).unwrap();
        let third = scan(&root, Some(&second), &job(), true).unwrap();
        assert_eq!(query(&third)["reason"], "Cyclic alias configuration");
        fs::write(root.join("app/tsconfig.json"), r#"{"extends":"@vendor/tsconfig"}"#).unwrap();
        let fourth = scan(&root, Some(&third), &job(), false).unwrap();
        assert_eq!(query(&fourth)["reason"], "External alias configuration is unsupported");
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn base_url_resolves_bare_imports_with_indexed_configuration_provenance() {
        let temp = std::env::temp_dir().join(format!("architect-base-url-{}", Uuid::new_v4()));
        for dir in ["app", "config", "src/mapped", "src/components"] {
            fs::create_dir_all(temp.join(dir)).unwrap();
        }
        let root = temp.canonicalize().unwrap();
        fs::write(root.join("config/base.json"), r#"{"compilerOptions":{"baseUrl":"../src"}}"#).unwrap();
        fs::write(root.join("app/tsconfig.json"), r#"{"extends":"../config/base","compilerOptions":{"paths":{"components/Button":["mapped/button"],"components/Input":["missing/input"]}}}"#).unwrap();
        fs::write(root.join("app/main.ts"), "import 'components/Button';\nimport 'components/Input';\nimport 'components/Label';\nimport 'npm-only';\nimport 'components/../outside';").unwrap();
        for path in ["src/mapped/button.ts","src/components/Button.ts","src/components/Input.ts","src/components/Label.ts","src/outside.ts"] {
            fs::write(root.join(path), "export const component = true;").unwrap();
        }
        let first = scan(&root, None, &job(), false).unwrap();
        let query = |snapshot: &Snapshot, specifier: &str| {
            let main = snapshot.files.iter().find(|e| e.path == "app/main.ts").unwrap();
            let fact = main.analysis.as_ref().unwrap().facts.iter().find(|f| f.name == specifier).unwrap();
            resolution(snapshot, &main.path, fact)
        };
        let observed = query(&first, "components/Label");
        assert_eq!(observed["status"], "candidate");
        assert_eq!(observed["candidates"], json!(["src/components/Label.ts"]));
        assert_eq!(observed["evidence"], "configured baseUrl");
        assert_eq!(observed["scopeConfig"], "app/tsconfig.json");
        assert_eq!(observed["config"], "config/base.json");
        assert!(observed["configHash"].is_string());
        assert_eq!(query(&first, "components/Button")["candidates"], json!(["src/mapped/button.ts"]));
        assert_eq!(query(&first, "components/Input")["candidates"], json!(["src/components/Input.ts"]));
        assert_eq!(query(&first, "npm-only")["status"], "unresolved");
        assert_eq!(query(&first, "components/../outside")["status"], "unresolved");

        fs::write(root.join("app/tsconfig.json"), r#"{"compilerOptions":{"baseUrl":"../src"}}"#).unwrap();
        let second = scan(&root, Some(&first), &job(), false).unwrap();
        let updated = query(&second, "components/Label");
        assert_eq!(updated["candidates"], observed["candidates"]);
        assert_eq!(updated["config"], "app/tsconfig.json");
        let updated_config = second.files.iter().find(|entry| entry.path == "app/tsconfig.json").unwrap();
        assert_eq!(updated["configHash"], json!(updated_config.hash));
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn rust_module_candidates_follow_declarations_scopes_and_path_attributes() {
        let temp=std::env::temp_dir().join(format!("architect-rust-modules-{}",Uuid::new_v4()));
        let root=temp.join("repo");
        for dir in ["src/regular","src/inline","src/nested","src/ambiguous"]{
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        let root=root.canonicalize().unwrap();
        fs::write(root.join("Cargo.toml"),"[package]\nname=\"fixture\"\nversion=\"0.1.0\"").unwrap();
        fs::write(root.join("src/lib.rs"),r#"
mod regular;
#[path="nested/other.rs"]
mod alias;
mod inline {
    pub mod nested;
    use super::regular::Here;
}
mod ambiguous;
#[cfg(unix)]
mod possible;
#[cfg_attr(unix, path = "other.rs")]
mod opaque;
use crate::regular::Here;
use crate::{regular::{self, Here as Renamed}, alias::Else, inline::nested::Nested};
use crate::{
    regular::Here,
    alias::Else,
};
use crate::ambiguous::Both;
use crate::possible::Conditional;
use crate::unlisted::Here;
use crate::opaque::Opaque;
use vendor::Here;
fn inspect(_: Here) {}
"#).unwrap();
        fs::write(root.join("src/regular.rs"),"pub struct Here; mod own; use self::own::Child;").unwrap();
        fs::write(root.join("src/regular/own.rs"),"pub struct Child;").unwrap();
        fs::write(root.join("src/nested/other.rs"),"pub struct Else;").unwrap();
        fs::write(root.join("src/inline/nested.rs"),"pub struct Nested;").unwrap();
        for path in ["src/ambiguous.rs","src/ambiguous/mod.rs"] {
            fs::write(root.join(path),"pub struct Both;").unwrap();
        }
        fs::write(root.join("src/possible.rs"),"pub struct Conditional;").unwrap();
        fs::write(root.join("src/unlisted.rs"),"pub struct Here;").unwrap();
        fs::write(root.join("src/opaque.rs"),"pub struct Opaque;").unwrap();
        let initial=scan(&root,None,&job(),true).unwrap();
        let query=|snapshot:&Snapshot,path:&str,import:&str| {
            let item=snapshot.files.iter().find(|e|e.path==path).unwrap();
            let fact=item.analysis.as_ref().unwrap().facts.iter().find(|f|f.name==import&&f.is_import).unwrap();
            resolution(snapshot,path,fact)
        };
        let query_lib=|snapshot:&Snapshot,import:&str|query(snapshot,"src/lib.rs",import);
        assert_eq!(query_lib(&initial,"crate::regular::Here")["candidates"],json!(["src/regular.rs"]));
        assert_eq!(query(&initial,"src/regular.rs","self::own::Child")["candidates"],json!(["src/regular/own.rs"]));
        assert_eq!(query_lib(&initial,"super::regular::Here")["candidates"],json!(["src/regular.rs"]));
        let group="crate::{regular::{self, Here as Renamed}, alias::Else, inline::nested::Nested}";
        assert_eq!(query_lib(&initial,group)["candidates"],json!(["src/inline/nested.rs","src/nested/other.rs","src/regular.rs"]));
        assert_eq!(query_lib(&initial,group)["status"],"candidate");
        let multiline="crate::{\n    regular::Here,\n    alias::Else,\n}";
        assert_eq!(query_lib(&initial,multiline)["candidates"],json!(["src/nested/other.rs","src/regular.rs"]));
        assert_eq!(query_lib(&initial,"crate::ambiguous::Both")["status"],"ambiguous");
        assert_eq!(query_lib(&initial,"crate::possible::Conditional")["conditional"],true);
        for unknown in ["crate::unlisted::Here","crate::opaque::Opaque","vendor::Here"]{
            assert_eq!(query_lib(&initial,unknown)["status"],"unresolved");
        }

        let file=temp.join("cache.json");
        write_disk_cache(&file,"rust fixture",&initial).unwrap();
        let warm=load_disk_cache(&file,"rust fixture");
        let restarted=scan_cached(&root,None,&job(),false,&DirtyPaths::default(),&warm).unwrap();
        assert!(restarted.warm_hits>0);
        let cached_lib = restarted.files.iter().find(|entry| entry.path=="src/lib.rs").unwrap();
        let cached_analysis = cached_lib.analysis.as_ref().unwrap();
        let cached_references = &cached_analysis.references;
        let query = crate::identifier_search::Query::new("regular here");
        assert!(cached_analysis.facts.iter().any(|fact| fact.is_import
            && query.matches(&fact.name, fact.name_words.as_deref())));
        assert_eq!(cached_references.iter().map(|fact| (fact.name.as_str(), fact.kind)).collect::<Vec<_>>(), [("Here","type use")]);
        assert_eq!(query_lib(&initial,group),query_lib(&restarted,group));
        assert_eq!(query_lib(&initial,multiline),query_lib(&restarted,multiline));
        fs::remove_file(root.join("src/nested/other.rs")).unwrap();
        let updated=scan(&root,Some(&restarted),&job(),false).unwrap();
        assert_eq!(query_lib(&updated,group)["partialResolution"],true);
        assert_eq!(query_lib(&updated,group)["candidates"],json!(["src/inline/nested.rs","src/regular.rs"]));
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn exact_symbol_search_includes_compact_decimal_conditionals() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().canonicalize().unwrap();
        for (name, expression) in [("dense", "dim?.5:1"), ("spaced", "dim ? .5 : 1"), ("zero", "dim?0.5:1")] {
            let function = "export function opacity(dim:boolean)";
            fs::write(root.join(format!("{name}.ts")), format!("{function}{{return {expression}}}")).unwrap();
            fs::write(root.join(format!("{name}.tsx")), format!("{function}{{return <div style={{{{opacity:{expression}}}}} />}}")).unwrap();
        }
        let snapshot = scan(&root, None, &job(), true).unwrap();
        let query = json!({"query":"opacity","kind":"symbols","matchMode":"exact","limit":8});
        let result = semantic_search(&snapshot, &query).unwrap();
        assert_eq!(result["items"].as_array().unwrap().len(), 6);
        assert_eq!(result["partial"], false);
    }

    #[test]
    fn semantic_name_hits_precede_path_only_hits_across_pages() {
        let temp = std::env::temp_dir().join(format!("architect-ranked-symbols-{}", Uuid::new_v4()));
        fs::create_dir(&temp).unwrap();
        let root = temp.canonicalize().unwrap();
        fs::write(root.join("a-max-satisfying.js"), "function wrapper() { unrelated() }").unwrap();
        fs::write(root.join("z-main.js"), "function maxSatisfying() {}\nmaxSatisfying();").unwrap();
        let snapshot = scan(&root, None, &job(), false).unwrap();
        for (kind, incidental) in [("symbols", "wrapper"), ("calls", "unrelated")] {
            let mut query = json!({"query":"maxSatisfying","kind":kind,"limit":1});
            let first = semantic_search(&snapshot, &query).unwrap();
            assert_eq!(first["items"][0]["name"], "maxSatisfying");
            assert!(first["items"][0].get("matchBasis").is_none());
            assert_eq!(first["nextOffset"], 1);
            query["offset"] = first["nextOffset"].clone();
            let second = semantic_search(&snapshot, &query).unwrap();
            assert_eq!(second["items"][0]["name"], incidental);
            assert_eq!(second["items"][0]["matchBasis"], "path");
            assert!(second["nextOffset"].is_null());
            query["matchMode"] = json!("exact");
            assert_eq!(semantic_search(&snapshot, &query).unwrap()["items"], json!([]));
        }
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn file_scoped_search_keeps_source_order_and_reports_its_own_coverage() {
        let temp = std::env::temp_dir().join(format!("architect-scoped-search-{}", Uuid::new_v4()));
        fs::create_dir(&temp).unwrap();
        let root = temp.canonicalize().unwrap();
        fs::write(root.join("a-broken.ts"), "const = ;").unwrap();
        fs::write(root.join("b-other.ts"), "function target() {}").unwrap();
        fs::write(root.join("z-selected.ts"), "function target() {}\nfunction again() {}\n").unwrap();
        fs::write(root.join("z-notes.yml"), "needle another\n").unwrap();
        for dir in ["app/nested","app-legacy"] { fs::create_dir_all(root.join(dir)).unwrap(); }
        for file in ["app/target.ts","app/nested/target.ts","app-legacy/target.ts"] {
            fs::write(root.join(file),"function target() {}\ntarget();").unwrap();
        }
        fs::write(root.join("app/zz-broken.ts"),"const = ;").unwrap();
        fs::write(root.join("app/zz-calls.ts"),"observe();\n".repeat(300)).unwrap();
        fs::write(root.join("app-legacy/zz-other.ts"),"const = ;").unwrap();
        fs::write(root.join("app/nested/notes.yml"),"needle").unwrap();
        let project = Uuid::new_v4().to_string();
        let scope = Uuid::new_v4().to_string();
        let snap = Arc::new(scan(&root, None, &job(), false).unwrap());
        let generation = snap.generation.clone();
        assert!(snap.semantic_partial > 0);
        lock().unwrap().insert(project.clone(), State {
            scope_id: scope.clone(), root: root.clone(), watch: None, snapshot: Some(snap),
            job: None, status: "ready", error: None, last_used: Instant::now(),
        });

        let current = snapshot(&project, &root).unwrap();
        let query = |args: &Value| semantic_search(&current, args).unwrap();
        let mut args = json!({"kind":"symbols","path":"z-selected.ts","limit":1,"generation":generation});
        let first = query(&args);
        assert_eq!(first["partial"], false);
        assert_eq!(first["items"][0]["name"], "target");
        assert_eq!(first["nextOffset"], 1);
        args["offset"] = json!(1);
        let second = query(&args);
        assert_eq!(second["items"][0]["name"], "again");
        assert!(second["nextOffset"].is_null());
        args["offset"] = json!(0);
        args["path"] = json!("a-broken.ts");
        assert_eq!(query(&args)["partial"], true);
        args["path"] = json!("invalid/path.ts");
        let missing = query(&args);
        assert_eq!(missing["items"], json!([]));
        assert_eq!(missing["partial"], false);
        args.as_object_mut().unwrap().remove("path");
        assert_eq!(query(&args)["partial"], true);

        let shared = shared_search(&project, &root, &json!({
            "repositoryScope":scope,"generation":generation,"kind":"text","query":"needle","path":"z-notes.yml"
        })).unwrap();
        assert_eq!(shared["items"][0]["path"], "z-notes.yml");
        assert_eq!(shared["generation"], generation);
        let scoped = |kind:&str, term:&str, path:&str, offset:u64| shared_search(&project,&root,&json!({
            "repositoryScope":scope,"generation":generation,"kind":kind,"query":term,"path":path,
            "matchMode":"exact","limit":1,"offset":offset
        })).unwrap();
        for kind in ["files","symbols","calls"] {
            let first=scoped(kind,"target","app/",0);
            let second=scoped(kind,"target","app/",1);
            assert_eq!(first["items"][0]["path"],"app/nested/target.ts");
            assert_eq!(first["nextOffset"],1);
            assert_eq!(second["items"][0]["path"],"app/target.ts");
            assert!(second["nextOffset"].is_null());
        }
        assert_eq!(scoped("symbols","target","app/",0)["partial"],true);
        assert_eq!(scoped("symbols","target","app/nested/",0)["partial"],false);
        let files = scoped("coverage","symbols","app/",0);
        assert_eq!(files["index"],"symbols");
        assert_eq!(files["items"][0]["path"],"app/zz-broken.ts");
        assert_eq!(files["items"][0]["indexIssue"],"syntax-errors");
        assert!(files["items"][0]["hash"].is_string());
        assert!(files["nextOffset"].is_null());
        assert_eq!(scoped("coverage","calls","app/",0)["nextOffset"],1);
        let calls = scoped("coverage","calls","app/",1);
        assert_eq!(calls["items"][0]["path"],"app/zz-calls.ts");
        assert_eq!(calls["items"][0]["indexIssue"],"call-limit");
        assert!(calls["nextOffset"].is_null());
        assert_eq!(scoped("calls","missing","app/zz-calls.ts",0)["indexIssue"],"call-limit");
        assert_eq!(scoped("symbols","missing","app/zz-calls.ts",0)["partial"],false);
        let lexical = scoped("symbols","needle","app/nested/notes.yml",0);
        assert_eq!(lexical["indexIssue"],"no-syntax-grammar");
        assert_eq!(lexical["tryKind"],"text");
        assert!(scoped("symbols","needle","missing.yml",0).get("tryKind").is_none());
        let mut coverage = json!({"repositoryScope":scope,"generation":generation,"kind":"coverage","query":"files"});
        assert!(shared_search(&project,&root,&coverage).is_err());
        coverage["query"] = json!("symbols");
        coverage["generation"] = json!(Uuid::new_v4().to_string());
        assert!(shared_search(&project,&root,&coverage).is_err());
        coverage["generation"] = json!(generation);
        coverage["repositoryScope"] = json!(Uuid::new_v4().to_string());
        assert!(shared_search(&project,&root,&coverage).is_err());
        assert_eq!(scoped("text","needle","app/",0)["items"][0]["path"],"app/nested/notes.yml");
        assert_eq!(scoped("symbols","target","absent/",0)["items"],json!([]));
        invalidate(&project);
        fs::remove_dir_all(temp).unwrap();
    }
    #[test]
    fn exact_search_warns_only_for_an_indexed_text_file_with_observed_changes() -> Result<()> {
        let temp = std::env::temp_dir().join(format!("architect-stale-{}",Uuid::new_v4()));
        fs::create_dir(&temp)?;
        let root = temp.canonicalize()?;
        let file = root.join("src/api.rs");
        fs::create_dir(root.join("src"))?;
        fs::write(&file,"fn before() {}\n")?;
        fs::write(root.join(".env"),"excluded")?;
        fs::write(root.join("binary.dat"),[0,1,2])?;
        let project = Uuid::new_v4().to_string();
        let scope = Uuid::new_v4().to_string();
        let snap = Arc::new(scan(&root,None,&job(),false)?);
        let generation = &snap.generation;
        lock()?.insert(project.clone(),State{scope_id:scope.clone(),root:root.clone(),watch:None,
            snapshot:Some(snap.clone()),job:None,status:"ready",error:None,last_used:Instant::now()});
        let find = |path:&str,query:&str,budget:usize| shared_search(&project,&root,&json!({
            "path":path,"query":query,"kind":"symbols","generation":generation,"budgetBytes":budget,"repositoryScope":scope}));
        let clean = find("src/api.rs","before",1024)?;
        assert!(clean.get("rescanReason").is_none());
        let exact = context::wire_size(&clean)?;
        fs::write(&file,"fn after() {}\n")?;
        let miss = find("src/api.rs","after",1024)?;
        assert_eq!(miss["items"],json!([]));
        assert_eq!(miss["rescanReason"],"file size changed");
        assert_eq!(miss["partial"],false);
        let hit = find("src/api.rs","before",1024)?;
        assert_eq!(hit["items"],clean["items"]);
        assert_eq!(hit["rescanReason"],miss["rescanReason"]);
        assert_eq!(find("src/api.rs","before",exact)?,clean);
        fs::write(&file,"fn second() {}\n")?;
        fs::OpenOptions::new().write(true).open(&file)?.set_modified(std::time::UNIX_EPOCH + Duration::from_secs(86400))?;
        assert_eq!(find("src/api.rs","second",1024)?["rescanReason"],"file timestamp changed");
        fs::remove_file(&file)?;
        fs::remove_file(root.join("binary.dat"))?;
        assert_eq!(find("src/api.rs","before",1024)?["rescanReason"],"indexed file unavailable");
        for path in ["src/",".env","binary.dat","unindexed.rs"] {
            assert!(find(path,"after",1024)?.get("rescanReason").is_none());
        }
        invalidate(&project);
        fs::remove_dir_all(temp)?;
        Ok(())
    }
    #[test]
    fn literal_reads_locate_labels_in_verified_code_and_preserve_byte_bounds() -> Result<()> {
        let temp = std::env::temp_dir().join(format!("architect-literal-{}",Uuid::new_v4()));
        fs::create_dir(&temp)?;
        let root = temp.canonicalize()?;
        let label = "Nuit 🚉 [1].*";
        let code = format!("// 北\r\ntest(\"{label}\", () => {{}});\n// {}\n// {label}\n","北".repeat(900));
        let file = root.join("cases.ts");
        fs::write(&file,&code)?;
        fs::write(root.join(".env"),label)?;
        let project = Uuid::new_v4().to_string();
        let scope = Uuid::new_v4().to_string();
        let snap = Arc::new(scan(&root,None,&job(),false)?);
        let generation = snap.generation.clone();
        lock()?.insert(project.clone(),State{scope_id:scope.clone(),root:root.clone(),watch:None,
            snapshot:Some(snap),job:None,status:"ready",error:None,last_used:Instant::now()});
        let mut query = json!({"repositoryScope":scope,"generation":generation,"path":"cases.ts",
            "kind":"text","query":label,"budgetBytes":1024});
        let hint = shared_search(&project,&root,&query)?;
        assert_eq!(hint["indexIssue"],"no-text-index");
        assert_eq!(hint["source"]["hash"],hash(code.as_bytes()));
        query["path"] = json!(".env");
        assert!(shared_search(&project,&root,&query)?.get("source").is_none());
        let mut args = json!({"repositoryScope":scope,"generation":generation,"path":hint["source"]["path"],
            "hash":hint["source"]["hash"],"find":label,"budgetBytes":1024});
        let first = shared_read(&project,&root,&args)?;
        assert!(context::fits(&first,1024)?);
        assert_eq!(first["firstLine"],2);
        assert_eq!(first["firstByteColumn"],1);
        assert_eq!(first["match"]["startByte"],code.find(label).unwrap());
        assert_eq!(first["match"]["endByte"],code.find(label).unwrap()+label.len());
        assert_eq!(first["nextOffset"],first["endByte"]);
        assert!(s(&first,"text")?.contains(label));
        let mut longer = args.clone();
        longer["budgetBytes"] = json!(4096);
        let preview = shared_read(&project,&root,&longer)?;
        assert!(s(&preview,"text")?.len()<=1024);
        let at = first["match"]["endByte"].as_u64().unwrap() as usize;
        longer["afterBytes"] = json!(0);
        assert_eq!(shared_read(&project,&root,&longer)?["endByte"],at);
        longer["afterBytes"] = json!(1500);
        let expanded = shared_read(&project,&root,&longer)?;
        assert_eq!(expanded["match"],first["match"]);
        let end = context::clip(&code,at+1500).len();
        assert_eq!(expanded["endByte"],end);
        assert_eq!(expanded["nextOffset"],end);
        longer["endByte"] = json!(at+1);
        assert_eq!(shared_read(&project,&root,&longer)?["nextOffset"],Value::Null);
        longer["startByte"] = json!(at);
        assert_eq!(shared_read(&project,&root,&longer)?["match"],Value::Null);
        longer["find"] = Value::Null;
        assert!(shared_read(&project,&root,&longer).is_err());
        args["startByte"] = first["match"]["endByte"].clone();
        let last = shared_read(&project,&root,&args)?;
        assert_eq!(last["firstLine"],4);
        assert_eq!(last["match"]["startByte"],code.rfind(label).unwrap());
        args["endByte"] = last["match"]["startByte"].clone();
        let miss = shared_read(&project,&root,&args)?;
        assert_eq!(miss.get("match"),Some(&Value::Null));
        assert!(miss.get("text").is_none());
        args["find"] = json!("北".repeat(150));
        args["budgetBytes"] = json!(600);
        assert!(shared_read(&project,&root,&args).is_err());
        args["budgetBytes"] = json!(2048);
        args["ranges"] = json!([{"startByte":0,"endByte":1}]);
        assert!(shared_read(&project,&root,&args).is_err());
        args["ranges"] = Value::Null;
        fs::write(&file,"// changed")?;
        assert!(shared_read(&project,&root,&args).is_err());
        invalidate(&project);
        fs::remove_dir_all(temp)?;
        Ok(())
    }
    #[test]fn shared_source_scope_budget_and_invalidation(){
        let dir=std::env::temp_dir().join(format!("architect-shared-repo-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();let root=dir.canonicalize().unwrap();
        let body=format!("fn target() {{}}\n// {}", "🌊 \"\\".repeat(800));fs::write(root.join("source.rs"),&body).unwrap();fs::write(root.join(".env"),"privateSearchTerm").unwrap();
        let prose="🌊 ÉnergieCircuit";
        fs::write(root.join("settings.yml"),prose).unwrap();
        let project=Uuid::new_v4().to_string();let scope=Uuid::new_v4().to_string();let snap=Arc::new(scan(&root,None,&job(),false).unwrap());let generation=snap.generation.clone();let h=hash(body.as_bytes());
        lock().unwrap().insert(project.clone(),State{scope_id:scope.clone(),root:root.clone(),watch:None,snapshot:Some(snap),job:None,status:"ready",error:None,last_used:Instant::now()});
        let mut a=json!({"repositoryScope":scope,"generation":generation,"query":"target","kind":"symbols","budgetBytes":1024});
        let hit=shared_search(&project,&root,&a).unwrap();assert!(context::fits(&hit,1024).unwrap());assert_eq!(hit["items"][0]["name"],"target");
        let lexical=json!({"repositoryScope":scope,"generation":generation,"query":"énergiecircuit","kind":"text","budgetBytes":1024});
        let terms=shared_search(&project,&root,&lexical).unwrap();
        assert!(context::fits(&terms,1024).unwrap());
        let term=&terms["items"][0];
        assert_eq!(term["evidence"],"lexical");
        let pointer=json!({"repositoryScope":scope,"generation":generation,"path":term["path"],"hash":term["hash"],
            "startByte":term["range"]["startByte"],"endByte":term["range"]["endByte"]});
        assert_eq!(shared_read(&project,&root,&pointer).unwrap()["text"],"ÉnergieCircuit");
        let mut batch = json!({"repositoryScope":scope,"generation":generation,"path":term["path"],"hash":term["hash"],
            "budgetBytes":1024,"ranges":[{"startByte":5,"endByte":prose.len()},{"startByte":0,"endByte":4}]});
        let grouped = shared_read(&project,&root,&batch).unwrap();
        assert!(context::fits(&grouped,1024).unwrap());
        assert_eq!(grouped["items"][0]["text"],"ÉnergieCircuit");
        assert_eq!(grouped["items"][0]["firstByteColumn"],6);
        assert_eq!(grouped["items"][1]["text"],"🌊");
        let rejects = |field:&str,value:Value| {
            let mut invalid = batch.clone();
            invalid[field] = value;
            assert!(shared_read(&project,&root,&invalid).is_err());
        };
        rejects("startByte",json!(0));
        rejects("endByte",json!(4));
        rejects("generation",json!(Uuid::new_v4().to_string()));
        rejects("repositoryScope",json!(Uuid::new_v4().to_string()));
        rejects("path",json!(".env"));
        rejects("hash",json!(h));
        rejects("ranges",json!([]));
        rejects("ranges",json!(vec![batch["ranges"][0].clone();9]));
        for invalid in [json!({"startByte":0,"endByte":2}),json!({"startByte":4,"endByte":3}),
            json!({"startByte":0,"endByte":99999}),json!({"startByte":4})] {
            rejects("ranges",json!([batch["ranges"][1],invalid]));
        }
        let exact = context::wire_size(&grouped).unwrap();
        rejects("budgetBytes",json!(exact-1));
        batch["budgetBytes"] = json!(exact);
        assert_eq!(shared_read(&project,&root,&batch).unwrap(),grouped);
        let mut excluded=lexical.clone();excluded["query"]=json!("privateSearchTerm");
        assert_eq!(shared_search(&project,&root,&excluded).unwrap()["items"],json!([]));
        fs::write(root.join("settings.yml"),"different text").unwrap();
        assert!(shared_read(&project,&root,&pointer).is_err());
        assert!(shared_read(&project,&root,&batch).is_err());
        a["path"]=json!("source.rs");a["hash"]=json!(h);a["startByte"]=json!(0);a["endByte"]=json!(body.len());
        let mut all=String::new();loop{let page=shared_read(&project,&root,&a).unwrap();assert!(context::fits(&page,1024).unwrap());all.push_str(page["text"].as_str().unwrap());
            if let Some(next)=page["nextOffset"].as_u64(){assert!(next>a["startByte"].as_u64().unwrap());a["startByte"]=json!(next);}else{break;}}
        assert_eq!(all,body);
        a["startByte"]=json!(0);a["path"]=json!(".env");assert!(shared_read(&project,&root,&a).is_err());
        a["path"]=json!("source.rs");fs::write(root.join("source.rs"),"fn changed() {}").unwrap();assert!(shared_read(&project,&root,&a).is_err());
        a["hash"]=json!(hash(b"fn changed() {}"));a["endByte"]=json!(15);assert!(shared_read(&project,&root,&a).is_err());
        invalidate(&project);assert!(shared_status(&project,&root,&a).is_err());fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn symlink_excluded(){
        #[cfg(unix)]{
            use std::os::unix::fs::symlink;
            let temp=std::env::temp_dir().join(format!("architect-link-{}",Uuid::new_v4()));fs::create_dir_all(temp.join("root")).unwrap();
            fs::write(temp.join("secret.txt"),"secret").unwrap();symlink(temp.join("secret.txt"),temp.join("root/link.txt")).unwrap();
            let root=temp.join("root").canonicalize().unwrap();assert!(checked_path(&root,"link.txt").is_err());assert!(scan(&root,None,&job(),false).unwrap().files.is_empty());fs::remove_dir_all(temp).unwrap();
        }
    }
}
