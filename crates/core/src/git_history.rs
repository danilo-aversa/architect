//! Native local-only Git history. No Git process, network or worktree mutation.
use super::*;
#[path="git_index.rs"] mod git_index;

pub(super) fn staged(location: &GitLocation, args: &Value) -> Result<Value> {
    git_index::staged(location, args)
}

pub(super) fn staged_patch(location: &GitLocation, args: &Value) -> Result<Value> {
    git_index::staged_patch(location, args)
}
pub(super) fn unstaged(location: &GitLocation, args: &Value) -> Result<Value> {
    git_index::unstaged(location, args)
}

pub(super) fn unstaged_patch(location: &GitLocation, args: &Value) -> Result<Value> {
    git_index::unstaged_patch(location, args)
}

const MAX_HISTORY_OFFSET:u64=5000;
const MAX_DIFF_BYTES: usize = 64 * 1024;
fn open_local(location: &GitLocation)->Result<gix::Repository>{
    location.check_links()?;
    let git=location.common_path();
    let meta=fs::symlink_metadata(&git)?;
    ensure!(meta.is_dir()&&!linked(&meta),"External worktree metadata is not supported");
    for name in ["commondir","gitdir","objects/info/alternates","objects/info/http-alternates"]{
        match fs::symlink_metadata(git.join(name)){
            Ok(_)=>bail!("External or alternate Git object storage is not supported"),
            Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
            Err(e)=>return Err(e.into())
        }
    }
    let deadline=Instant::now()+Duration::from_secs(3);
    let mut stack=vec![git.clone()];let mut visited=0usize;
    while let Some(dir)=stack.pop(){
        let meta=fs::symlink_metadata(&dir)?;
        ensure!(meta.is_dir()&&!linked(&meta),"Linked Git metadata is not supported");
        for e in fs::read_dir(dir)?{
            visited+=1;ensure!(visited<=150_000&&Instant::now()<deadline,"Git metadata exceeds local inspection limits");
            let path=e?.path();let meta=fs::symlink_metadata(&path)?;
            ensure!(!linked(&meta),"Linked Git metadata is not supported");
            if meta.is_dir(){stack.push(path);}
            else{ensure!(meta.is_file(),"Unsupported Git metadata entry");}
        }
    }
    let config=fs::symlink_metadata(git.join("config"))?;
    ensure!(config.is_file()&&config.len()<=1024*1024,"Unsupported Git configuration");
    let options=gix::open::Options::isolated().open_path_as_is(true)
      .config_overrides(["core.bare=true","gitoxide.objects.noReplace=true","gitoxide.objects.allocLimit=16777216"]);
    gix::open_opts(git,options).map_err(|_|anyhow!("Could not open local Git objects in isolated mode"))
}
fn clean(s:&[u8],limit:usize)->String{
    let s=String::from_utf8_lossy(s);let mut result=String::new();
    for ch in s.chars(){
        if ch.is_control()&&!matches!(ch,'\t'|'\n'){continue;}
        if result.len()+ch.len_utf8()>limit{break;}
        result.push(ch);
    }
    result
}
fn commit_id(sha:&str)->Result<gix::ObjectId>{
    ensure!(git_oid(sha),"Invalid commit identifier");
    gix::ObjectId::from_hex(sha.as_bytes()).map_err(|_|anyhow!("Invalid Git object identifier"))
}
// Only called with paths already acquired from the shared browser inventory.
// HEAD is provenance, never a substitute for the working copy's byte hashes.
pub(super) fn browser_head<'a>(location:&GitLocation,paths:impl Iterator<Item=&'a str>)->Result<Value>{
    let head=observe_git_head(location);
    let sha=head["commit"].as_str().context("No Git commit available")?;
    let repo=open_local(location)?;
    let commit=repo.find_commit(commit_id(sha)?)?;
    let tree=commit.tree()?;
    let mut blobs=serde_json::Map::new();
    for path in paths {
        let entry=tree.lookup_entry_by_path(path)?;
        let oid=entry.filter(|e|e.mode().is_blob()).map(|e|e.object_id().to_string());
        blobs.insert(path.to_owned(),json!(oid));
    }
    ensure!(observe_git_head(location)["commit"]==sha,"Git HEAD changed during acquisition");
    Ok(json!({"commit":sha,"tree":tree.id.to_string(),"blobs":blobs}))
}
// Deterministic breadth-first traversal in recorded parent order. First-parent
// mode remains the default; neither mode claims timestamp sorting.
fn all_parents(a:&Value)->Result<bool>{
    match a.get("order").and_then(Value::as_str).unwrap_or("first-parent"){
        "first-parent"=>Ok(false),"all-parents"=>Ok(true),_=>bail!("Unsupported history order")
    }
}
fn queue_parents(commit:&gix::Commit<'_>,all:bool,queue:&mut std::collections::VecDeque<gix::ObjectId>,seen:&mut std::collections::HashSet<gix::ObjectId>)->bool{
    let mut ids=commit.parent_ids();
    for parent in (&mut ids).take(if all{256}else{1}){
        let id=parent.detach();
        if seen.contains(&id){continue;}
        if seen.len()>=MAX_HISTORY_OFFSET as usize{return false;}
        seen.insert(id);queue.push_back(id);
    }
    !all||ids.next().is_none()
}
pub(super) fn history(location: &GitLocation,a:&Value)->Result<Value>{
    let observed=observe_git_head(location);
    let head=observed["commit"].as_str().ok_or_else(||anyhow!("Git HEAD is not resolved"))?;
    let offset=a["offset"].as_u64().unwrap_or(0);
    ensure!(offset<MAX_HISTORY_OFFSET,"History offset exceeds local limit");
    if offset>0||a.get("head").is_some(){ensure!(a["head"]==head,"Git HEAD changed; refresh history");}
    let limit=a["limit"].as_u64().unwrap_or(25).clamp(1,50);
    let repo=open_local(location)?;
    let all=all_parents(a)?;let start=commit_id(head)?;
    let mut queue=std::collections::VecDeque::from([start]);
    let mut seen=std::collections::HashSet::from([start]);
    let mut items=Vec::new();let mut reason=None;
    let deadline=Instant::now()+Duration::from_secs(4);
    let mut at=0u64;
    let mut bounded=false;
    while at<offset+limit{
        let Some(id)=queue.pop_front()else{break;};
        if Instant::now()>=deadline||at>=MAX_HISTORY_OFFSET{reason=Some("History traversal limit reached");break;}
        let commit=match repo.find_commit(id){Ok(v)=>v,Err(_)=>{reason=Some("Commit object missing or unreadable; history may be shallow");break;}};
        if commit.data.len()>16*1024*1024{reason=Some("Commit exceeds local object limit");break;}
        let message=commit.message_raw().map_err(|_|anyhow!("Invalid commit message"))?;
        let author=commit.author().map_err(|_|anyhow!("Invalid commit author"))?;
        let time=commit.time().map_err(|_|anyhow!("Invalid commit timestamp"))?;
        let parents=commit.parent_ids().take(256).map(|p|p.detach().to_string()).collect::<Vec<_>>();
        let merge=parents.len()>1;
        let parent=parents.first();
        if at>=offset{
            let bytes:&[u8]=message.as_ref();
            let subject=clean(bytes.split(|b|*b==b'\n').next().unwrap_or_default(),512);
            items.push(json!({"sha":id.to_string(),"parent":parent,"merge":merge,
                "parents":parents,"subject":subject,"author":clean(author.name.as_ref(),256),"committedAt":time.seconds,
                "message":clean(bytes,8192),"messageTruncated":bytes.len()>8192}));
        }
        at+=1;if !queue_parents(&commit,all,&mut queue,&mut seen){bounded=true;}
    }
    ensure!(observe_git_head(location)["commit"]==head,"Git HEAD changed; refresh history");
    if bounded{reason=Some("History traversal limit reached");}
    let next=if !queue.is_empty()&&at>=offset+limit{Some(at)}else{None};
    Ok(json!({"head":head,"branch":observed["branch"],"items":items,"nextOffset":next,"partial":reason.is_some(),"reason":reason,"order":if all{"all-parents"}else{"first-parent"}}))
}

fn selected_commit<'r>(repo:&'r gix::Repository,head:&str,wanted:&str,all:bool)->Result<gix::Commit<'r>>{
    let wanted=commit_id(wanted)?;let start=commit_id(head)?;let mut queue=std::collections::VecDeque::from([start]);
    let deadline=Instant::now()+Duration::from_secs(4);
    let mut seen=std::collections::HashSet::from([start]);
    for _ in 0..MAX_HISTORY_OFFSET{
        ensure!(Instant::now()<deadline,"History lookup limit reached");
        let Some(id)=queue.pop_front() else{break;};
        let c=repo.find_commit(id).map_err(|_|anyhow!("Commit unavailable"))?;
        ensure!(c.data.len()<=16*1024*1024,"Commit exceeds local object limit");
        if id==wanted{return Ok(c);}
        queue_parents(&c,all,&mut queue,&mut seen);
    }
    bail!("Commit is not in the selected bounded history of HEAD")
}
fn comparison<'r>(repo:&'r gix::Repository,head:&str,wanted:&str,a:&Value)->Result<(Option<gix::ObjectId>,gix::ObjectId,Option<String>)>{
    let commit=selected_commit(repo,head,wanted,all_parents(a)?)?;
    let new=commit.tree_id().map_err(|_|anyhow!("Commit tree unavailable"))?.detach();
    let index=a["parentIndex"].as_u64().unwrap_or(0);ensure!(index<256,"Unsupported parent index");
    let parent=commit.parent_ids().nth(index as usize).map(|p|p.detach());
    ensure!(parent.is_some()||index==0,"Commit parent not found");
    let old=parent.map(|p|repo.find_commit(p).map_err(|_|anyhow!("Parent commit unavailable")).and_then(|v|v.tree_id().map(|id|id.detach()).map_err(|_|anyhow!("Parent tree unavailable")))).transpose()?;
    Ok((old,new,parent.map(|p|p.to_string())))
}
#[derive(Clone,Debug,PartialEq,Eq)]
struct Item{id:gix::ObjectId,kind:String,tree:bool,blob:bool}
fn safe_component(name:&str)->bool{
    !name.is_empty()&&name.len()<=4096&&name!="."&&name!=".."&&!name.contains(['/', '\\', ':'])&&!name.chars().any(char::is_control)&&!denied(name)
}
struct TreeDiff<'r>{
    repo:&'r gix::Repository,deadline:Instant,visited:usize,excluded:usize,items:Vec<Value>,partial:bool
}
impl TreeDiff<'_>{
    fn entries(&mut self,tree:Option<gix::ObjectId>)->Result<std::collections::BTreeMap<String,Item>>{
        let mut map=std::collections::BTreeMap::new();
        let Some(id)=tree else{return Ok(map);};
        let tree=self.repo.find_tree(id).map_err(|_|anyhow!("Git tree unavailable"))?;
        ensure!(tree.data.len()<=16*1024*1024,"Git tree exceeds local object limit");
        for e in tree.iter(){
            self.visited+=1;
            if self.visited>100_000||Instant::now()>=self.deadline{self.partial=true;break;}
            let e=e.map_err(|_|anyhow!("Invalid Git tree entry"))?;
            let bytes:&[u8]=e.filename().as_ref();
            let Ok(name)=std::str::from_utf8(bytes) else{self.excluded+=1;continue;};
            if !safe_component(name){self.excluded+=1;continue;}
            let mode=e.mode();
            ensure!(map.insert(name.to_owned(),Item{id:e.object_id(),kind:format!("{:?}",mode.kind()),tree:mode.is_tree(),blob:mode.is_blob()}).is_none(),"Duplicate Git tree entry");
        }
        Ok(map)
    }
    fn walk(&mut self,old:Option<gix::ObjectId>,new:Option<gix::ObjectId>,prefix:&str,depth:usize)->Result<()>{
        if old==new||self.partial{return Ok(());}
        if depth>=64||self.items.len()>=500||Instant::now()>=self.deadline{self.partial=true;return Ok(());}
        let mut before=self.entries(old)?;let after=self.entries(new)?;
        if self.partial{return Ok(());}
        for (name,b) in after{
            let a=before.remove(&name);
            self.compare(a,Some(b),prefix,&name,depth)?;
            if self.partial{return Ok(());}
        }
        for (name,a) in before{
            self.compare(Some(a),None,prefix,&name,depth)?;
            if self.partial{return Ok(());}
        }
        Ok(())
    }
    fn compare(&mut self,a:Option<Item>,b:Option<Item>,prefix:&str,name:&str,depth:usize)->Result<()>{
        if a==b{return Ok(());}
        let path=if prefix.is_empty(){name.to_owned()}else{format!("{prefix}/{name}")};
        if path.len()>4096{self.excluded+=1;return Ok(());}
        if self.items.len()>=500||Instant::now()>=self.deadline{self.partial=true;return Ok(());}
        let at=a.as_ref().filter(|v|v.tree).map(|v|v.id);
        let bt=b.as_ref().filter(|v|v.tree).map(|v|v.id);
        let af=a.as_ref().filter(|v|!v.tree);
        let bf=b.as_ref().filter(|v|!v.tree);
        if af.is_some()||bf.is_some(){
            let status=match (af,bf){(None,Some(_))=>"added",(Some(_),None)=>"deleted",_=>"modified"};
            self.items.push(json!({"path":path,"status":status,"before":af.map(|v|v.id.to_string()),"after":bf.map(|v|v.id.to_string()),
                "beforeMode":af.map(|v|&v.kind),"afterMode":bf.map(|v|&v.kind),"textEligible":af.map_or(true,|v|v.blob)&&bf.map_or(true,|v|v.blob)}));
        }
        if at.is_some()||bt.is_some(){self.walk(at,bt,&path,depth+1)?;}
        Ok(())
    }
}
pub(super) fn changes(location: &GitLocation,a:&Value)->Result<Value>{
    let head=field(a,"head",64,true)?;let sha=field(a,"sha",64,true)?;
    ensure!(observe_git_head(location)["commit"]==head,"Git HEAD changed; refresh history");
    let repo=open_local(location)?;
    let (old,new,parent)=comparison(&repo,head,sha,a)?;
    let mut diff=TreeDiff{repo:&repo,deadline:Instant::now()+Duration::from_secs(4),visited:0,excluded:0,items:Vec::new(),partial:false};
    diff.walk(old,Some(new),"",0)?;
    diff.items.sort_by(|a,b|a["path"].as_str().cmp(&b["path"].as_str()));
    ensure!(observe_git_head(location)["commit"]==head,"Git HEAD changed; refresh history");
    Ok(json!({"head":head,"sha":sha,"parent":parent,"items":diff.items,"partial":diff.partial,"excluded":diff.excluded}))
}
fn text_at(repo:&gix::Repository,tree:Option<gix::ObjectId>,path:&str)->Result<Option<(String,gix::ObjectId)>>{
    let Some(tree)=tree else{return Ok(None);};
    let tree=repo.find_tree(tree).map_err(|_|anyhow!("Git tree unavailable"))?;
    let Some(entry)=tree.lookup_entry_by_path(path).map_err(|_|anyhow!("Git path unavailable"))? else{return Ok(None);};
    if entry.mode().is_tree(){return Ok(None);}
    ensure!(entry.mode().is_blob(),"Binary mode, symbolic link or submodule; text comparison unavailable");
    let id=entry.object_id();
    Ok(Some((blob_text(repo,id)?,id)))
}
fn blob_text(repo:&gix::Repository,id:gix::ObjectId)->Result<String>{
    // Inspect only the selected object. Large attachments need no decoded buffer.
    let header = repo.find_header(id).map_err(|_| anyhow!("Git blob unavailable"))?;
    ensure!(header.size() <= MAX_DIFF_BYTES as u64, "Binary or large blob; text comparison unavailable");
    let blob=repo.find_blob(id).map_err(|_|anyhow!("Git blob unavailable"))?;
    ensure!(blob.data.len()<=MAX_DIFF_BYTES&&!blob.data.contains(&0),"Binary or large blob; text comparison unavailable");
    let value=std::str::from_utf8(&blob.data).context("Non-UTF-8 blob; text comparison unavailable")?;
    Ok(value.to_owned())
}
fn line_diff(old:&str,new:&str)->Result<String>{
    let before=old.split_inclusive('\n').collect::<Vec<_>>();let after=new.split_inclusive('\n').collect::<Vec<_>>();
    ensure!(before.len()<=1200&&after.len()<=1200,"Text comparison exceeds 1200 lines per side");
    let cols=after.len()+1;let mut table=vec![0u16;(before.len()+1)*cols];
    for i in (0..before.len()).rev(){for j in (0..after.len()).rev(){
        table[i*cols+j]=if before[i]==after[j]{1+table[(i+1)*cols+j+1]}else{table[(i+1)*cols+j].max(table[i*cols+j+1])};
    }}
    let mut result=String::new();let (mut i,mut j)=(0,0);
    let mut emit=|prefix:char,line:&str|{result.push(prefix);result.push_str(line);if !line.ends_with('\n'){result.push_str("\n\\ No newline at end of file\n");}};
    while i<before.len()||j<after.len(){
        if i<before.len()&&j<after.len()&&before[i]==after[j]{emit(' ',before[i]);i+=1;j+=1;}
        else if i<before.len()&&(j==after.len()||table[(i+1)*cols+j]>=table[i*cols+j+1]){emit('-',before[i]);i+=1;}
        else{emit('+',after[j]);j+=1;}
    }
    Ok(result)
}
pub(super) fn patch(location: &GitLocation,a:&Value)->Result<Value>{
    let head=field(a,"head",64,true)?;let sha=field(a,"sha",64,true)?;let path=field(a,"path",4096,true)?;
    ensure!(path.split('/').all(safe_component),"Excluded or unsupported Git path");
    ensure!(observe_git_head(location)["commit"]==head,"Git HEAD changed; refresh history");
    let repo=open_local(location)?;let (old,new,parent)=comparison(&repo,head,sha,a)?;
    let before=text_at(&repo,old,path)?;let after=text_at(&repo,Some(new),path)?;
    ensure!(before.is_some()||after.is_some(),"File is unavailable in commit trees");
    let patch=line_diff(before.as_ref().map(|v|v.0.as_str()).unwrap_or(""),after.as_ref().map(|v|v.0.as_str()).unwrap_or(""))?;
    ensure!(observe_git_head(location)["commit"]==head,"Git HEAD changed; refresh history");
    Ok(json!({"head":head,"sha":sha,"parent":parent,"path":path,"before":before.map(|v|v.1.to_string()),"after":after.map(|v|v.1.to_string()),"patch":patch}))
}

#[cfg(test)]
mod tests{
    use super::*;
    fn git(root:&Path,args:&[&str]){
        let output=std::process::Command::new("git").arg("-C").arg(root)
            .args(["-c","user.name=Architect Fixture","-c","user.email=fixture@example.invalid","-c","commit.gpgsign=false","-c","core.hooksPath=disabled-hooks"])
            .args(args).output().unwrap();
        assert!(output.status.success(),"git fixture failed: {}",String::from_utf8_lossy(&output.stderr));
    }
    #[test]
    fn text_comparison_checks_size_before_decoding_loose_and_packed_blobs() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        git(root, &["init", "-b", "main", "--object-format=sha256"]);
        fs::write(root.join("limit.txt"), vec![b'a'; 65536]).unwrap();
        fs::write(root.join("over.txt"), vec![b'b'; 65537]).unwrap();
        fs::write(root.join("binary.dat"), b"bin\0ary").unwrap();
        git(root, &["add", "."]);
        git(root, &["commit", "-m", "Text comparison boundary"]);
        for packed in [false, true] {
            if packed { git(root, &["repack", "-a", "-d"]); }
            // A full read of the larger blob must fail in the object database.
            // Comparing its header can still report the normal text size limit.
            let options = gix::open::Options::isolated().open_path_as_is(true)
                .config_overrides(["core.bare=true", "gitoxide.objects.allocLimit=65536"]);
            let repo = gix::open_opts(root.join(".git"), options).unwrap();
            let tree = repo.head_commit().unwrap().tree().unwrap();
            let id = |path: &str| tree.lookup_entry_by_path(path).unwrap().unwrap().object_id();
            let over = id("over.txt");
            assert!(repo.find_blob(over).is_err());
            assert!(blob_text(&repo, over).unwrap_err().to_string().contains("large blob"));
            assert_eq!(blob_text(&repo, id("limit.txt")).unwrap().len(), 65536);
            assert!(blob_text(&repo, id("binary.dat")).is_err());
        }
    }

    #[test]fn merge_history_and_explicit_parent_comparison(){
        let dir=std::env::temp_dir().join(format!("architect-merge-{}",Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();let root=dir.canonicalize().unwrap();
            let location = GitLocation::ordinary(&root);
        git(&root,&["init","-b","main","--object-format=sha256"]);
        fs::write(root.join("base.txt"),"base\n").unwrap();git(&root,&["add","."]);git(&root,&["commit","-m","Base"]);
        git(&root,&["checkout","-b","side"]);fs::write(root.join("side.txt"),"side\n").unwrap();git(&root,&["add","."]);git(&root,&["commit","-m","Side"]);
        git(&root,&["checkout","main"]);fs::write(root.join("main.txt"),"main\n").unwrap();git(&root,&["add","."]);git(&root,&["commit","-m","Main"]);
        git(&root,&["merge","--no-ff","side","-m","Merge fixture"]);git(&root,&["gc","--prune=now"]);
        let first=history(&location,&json!({})).unwrap();
        assert_eq!(first["items"].as_array().unwrap().len(),3);
        assert_eq!(first["items"][0]["parents"].as_array().unwrap().len(),2);
        let all=history(&location,&json!({"order":"all-parents","limit":2})).unwrap();
        let second=history(&location,&json!({"order":"all-parents","limit":2,"head":all["head"],"offset":2})).unwrap();
        assert_eq!(second["items"][0]["subject"],"Side");assert_eq!(second["items"][1]["subject"],"Base");
        let side=second["items"][0]["sha"].clone();
        assert!(changes(&location,&json!({"head":all["head"],"sha":side})).is_err());
        assert_eq!(changes(&location,&json!({"head":all["head"],"sha":side,"order":"all-parents"})).unwrap()["items"][0]["path"],"side.txt");
        assert_eq!(changes(&location,&json!({"head":all["head"],"sha":all["head"],"parentIndex":0})).unwrap()["items"][0]["path"],"side.txt");
        assert_eq!(changes(&location,&json!({"head":all["head"],"sha":all["head"],"parentIndex":1})).unwrap()["items"][0]["path"],"main.txt");
        assert_eq!(patch(&location,&json!({"head":all["head"],"sha":all["head"],"parentIndex":1,"path":"main.txt"})).unwrap()["patch"],"+main\n");
        assert!(changes(&location,&json!({"head":all["head"],"sha":all["head"],"parentIndex":2})).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn packed_commit_history_sha1_sha256_and_scope(){
        for format in ["sha1","sha256"]{
            let dir=std::env::temp_dir().join(format!("architect-history-{}",Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();let root=dir.canonicalize().unwrap();
            let location = GitLocation::ordinary(&root);
            git(&root,&["init","-b","main",&format!("--object-format={format}")]);
            fs::write(root.join("a.txt"),"one\n").unwrap();fs::write(root.join("removed.txt"),"remove\n").unwrap();git(&root,&["add","."]);git(&root,&["commit","-m","Initial fixture"]);
            fs::write(root.join("a.txt"),"two\n").unwrap();fs::remove_file(root.join("removed.txt")).unwrap();fs::create_dir(root.join("nested")).unwrap();fs::write(root.join("nested/new.txt"),"new\n").unwrap();fs::write(root.join(".env"),"PRIVATE=1\n").unwrap();git(&root,&["add","-A"]);git(&root,&["commit","-m","Second fixture"]);
            git(&root,&["gc","--prune=now"]);
            let a=history(&location,&json!({"limit":1})).unwrap();
            assert_eq!(a["items"][0]["subject"],"Second fixture");assert_eq!(a["nextOffset"],1);
            let b=history(&location,&json!({"limit":1,"offset":1,"head":a["head"]})).unwrap();
            assert_eq!(b["items"][0]["subject"],"Initial fixture");assert_eq!(b["nextOffset"],Value::Null);
            assert_eq!(a["head"].as_str().unwrap().len(),if format=="sha256"{64}else{40});
            let args=json!({"head":a["head"],"sha":a["head"],"path":"a.txt"});
            let changes=changes(&location,&args).unwrap();assert_eq!(changes["items"].as_array().unwrap().len(),3);
            assert!(changes["items"].as_array().unwrap().iter().any(|v|v["path"]=="nested/new.txt"&&v["status"]=="added"));
            assert!(changes["items"].as_array().unwrap().iter().any(|v|v["path"]=="removed.txt"&&v["status"]=="deleted"));
            assert_eq!(patch(&location,&args).unwrap()["patch"],"-one\n+two\n");
            let mut secret=args.clone();secret["path"]=json!(".env");assert!(patch(&location,&secret).is_err());
            let mut added=args.clone();added["path"]=json!("nested/new.txt");assert_eq!(patch(&location,&added).unwrap()["patch"],"+new\n");
            assert!(history(&location,&json!({"offset":1,"head":"other"})).is_err());
            fs::write(root.join(".git/objects/info/alternates"),"../other\n").unwrap();
            assert!(history(&location,&json!({})).is_err());
            fs::remove_dir_all(dir).unwrap();
        }
    }
    #[test]
    fn staged_changes_are_independent_of_worktree_and_bound_to_index_revision() {
        for format in ["sha1", "sha256"] {
            let dir = std::env::temp_dir().join(format!("architect-index-{}", Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            let root = dir.canonicalize().unwrap();
            let location = GitLocation::ordinary(&root);
            git(&root, &["init", "-b", "main", &format!("--object-format={format}")]);
            git(&root, &["config", "core.autocrlf", "false"]);
            for (file, content) in [("edit.txt", "original\n"), ("delete.txt", "old\n")] {
                fs::write(root.join(file), content).unwrap();
            }
            git(&root, &["add", "."]);
            git(&root, &["commit", "-m", "Initial state"]);
            let head = git_head(&root)["commit"].clone();
            assert!(staged(&location, &json!({"head":head})).unwrap()["items"]
                .as_array().unwrap().is_empty());

            fs::write(root.join("edit.txt"), "staged\n").unwrap();
            fs::write(root.join("new.txt"), "new\n").unwrap();
            fs::write(root.join(".env"), "excluded\n").unwrap();
            fs::remove_file(root.join("delete.txt")).unwrap();
            git(&root, &["add", "-A"]);
            fs::write(root.join("edit.txt"), "unstaged\n").unwrap();
            fs::write(root.join("intent.txt"), "intent\n").unwrap();
            git(&root, &["add", "--intent-to-add", "intent.txt"]);

            let result = staged(&location, &json!({"head":head})).unwrap();
            assert_eq!(result["excluded"], 1);
            let items = result["items"].as_array().unwrap();
            let paths = items.iter().map(|item| (item["path"].as_str(), item["status"].as_str()))
                .collect::<Vec<_>>();
            assert_eq!(paths, [
                (Some("delete.txt"), Some("deleted")),
                (Some("edit.txt"), Some("modified")),
                (Some("new.txt"), Some("added")),
            ]);
            let selection = json!({"head":head,"index":result["index"],"path":"edit.txt"});
            assert_eq!(staged_patch(&location, &selection).unwrap()["patch"], "-original\n+staged\n");


            let worktree = unstaged(&location, &json!({"head":head})).unwrap();
            let work_items = worktree["items"].as_array().unwrap();
            assert_eq!(work_items.len(), 2);
            assert_eq!(work_items[0]["path"], "edit.txt");
            assert_eq!(work_items[1]["path"], "intent.txt");
            assert_eq!(work_items[1]["status"], "added");
            let work_selection = json!({
                "head":head,"index":worktree["index"],"path":"edit.txt","after":work_items[0]["after"]
            });
            assert_eq!(unstaged_patch(&location, &work_selection).unwrap()["patch"], "-staged\n+unstaged\n");
            fs::write(root.join("edit.txt"), "newer\n").unwrap();
            assert!(unstaged_patch(&location, &work_selection).unwrap_err().to_string().contains("Working file changed"));
            git(&root, &["add", "edit.txt"]);
            assert!(staged_patch(&location, &selection).unwrap_err().to_string().contains("index changed"));
            fs::remove_dir_all(dir).unwrap();
        }
    }
    #[test]
    fn linked_worktree_git_access_is_explicit_project_scoped_and_uses_its_private_index() {
        let temp = std::env::temp_dir().join(format!("architect-worktree-{}", Uuid::new_v4()));
        fs::create_dir_all(temp.join("primary")).unwrap();
        let primary = temp.join("primary");
        let working = temp.join("linked");
        git(&primary, &["init", "-b", "main", "--object-format=sha256"]);
        git(&primary, &["config", "core.autocrlf", "false"]);
        fs::write(primary.join("change.txt"), "initial\n").unwrap();
        git(&primary, &["add", "change.txt"]);
        git(&primary, &["commit", "-m", "Primary revision"]);
        git(&primary, &["worktree", "add", "-b", "review", working.to_str().unwrap()]);
        fs::write(working.join("change.txt"), "linked revision\n").unwrap();
        git(&working, &["add", "change.txt"]);
        git(&working, &["commit", "-m", "Linked revision"]);
        fs::write(working.join("change.txt"), "staged in linked\n").unwrap();
        git(&working, &["add", "change.txt"]);
        fs::write(working.join("change.txt"), "changed in linked\n").unwrap();

        let mut c = crate::init(Connection::open_in_memory().unwrap()).unwrap();
        let create = |db: &mut Connection, name| {
            crate::dispatch(db, "project.create", &json!({"name":name,"root":working})).unwrap()["id"].clone()
        };
        let project = create(&mut c, "Linked");
        let other = create(&mut c, "Unapproved");
        let call = crate::repository::dispatch;
        let observe = |db: &mut Connection, p: &Value| {
            call(db, "repository.git.head", &json!({"projectId":p})).unwrap()
        };
        let first = observe(&mut c, &project);
        assert_eq!(first["metadataAccess"], "required");
        let mut approve = json!({"projectId":project,"mainRoot":temp,"rootRevision":first["rootRevision"]});
        assert!(call(&mut c, "repository.git.metadata.approve", &approve).is_err());
        approve["mainRoot"] = json!(primary);
        let allowed = call(&mut c, "repository.git.metadata.approve", &approve).unwrap();
        let head = allowed["commit"].clone();
        assert_eq!(allowed["metadataAccess"], "granted");
        assert_eq!(allowed["branch"], "review");
        assert_ne!(head, git_head(&primary.canonicalize().unwrap())["commit"]);
        assert_eq!(observe(&mut c, &other)["metadataAccess"], "required");

        let history = call(&mut c, "repository.git.history", &json!({"projectId":project,"head":head})).unwrap();
        assert_eq!(history["items"][0]["subject"], "Linked revision");
        for (method, expected) in [
            ("repository.git.staged", "-linked revision\n+staged in linked\n"),
            ("repository.git.unstaged", "-staged in linked\n+changed in linked\n"),
        ] {
            let result = call(&mut c, method, &json!({"projectId":project,"head":head})).unwrap();
            let edit = &result["items"][0];
            assert_eq!(edit["path"], "change.txt");
            let patch = call(&mut c, &format!("{method}.patch"), &json!({
                "projectId":project,"head":head,"index":result["index"],"path":edit["path"],"after":edit["after"]
            })).unwrap();
            assert_eq!(patch["patch"], expected);
        }

        let revoked = call(&mut c, "repository.git.metadata.revoke", &json!({"projectId":project})).unwrap();
        assert_eq!(revoked["metadataAccess"], "required");
        assert!(call(&mut c, "repository.git.history", &json!({"projectId":project,"head":head})).is_err());

        call(&mut c, "repository.git.metadata.approve", &approve).unwrap();
        crate::dispatch(&mut c, "project.update", &json!({"projectId":project,"name":"Linked","root":primary})).unwrap();
        crate::dispatch(&mut c, "project.update", &json!({"projectId":project,"name":"Linked","root":working})).unwrap();
        assert!(call(&mut c, "repository.git.metadata.approve", &approve).is_err());
        assert_eq!(observe(&mut c, &project)["metadataAccess"], "required");
        fs::remove_dir_all(temp).unwrap();
    }
}
