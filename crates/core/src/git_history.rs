//! Native local-only Git history. No Git process, network or worktree mutation.
use super::*;
const MAX_HISTORY_OFFSET:u64=5000;
fn open_local(root:&Path)->Result<gix::Repository>{
    let git=root.join(".git");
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
pub(super) fn history(root:&Path,a:&Value)->Result<Value>{
    let observed=git_head(root);
    let head=observed["commit"].as_str().ok_or_else(||anyhow!("Git HEAD is not resolved"))?;
    let offset=a["offset"].as_u64().unwrap_or(0);
    ensure!(offset<MAX_HISTORY_OFFSET,"History offset exceeds local limit");
    if offset>0||a.get("head").is_some(){ensure!(a["head"]==head,"Git HEAD changed; refresh history");}
    let limit=a["limit"].as_u64().unwrap_or(25).clamp(1,50);
    let repo=open_local(root)?;
    let mut current=Some(commit_id(head)?);
    let mut seen=std::collections::HashSet::new();
    let mut items=Vec::new();let mut reason=None;
    let deadline=Instant::now()+Duration::from_secs(4);
    let mut at=0u64;
    while let Some(id)=current{
        if at>=offset+limit{break;}
        if Instant::now()>=deadline||at>=MAX_HISTORY_OFFSET{reason=Some("History traversal limit reached");break;}
        ensure!(seen.insert(id),"Cyclic Git commit history");
        let commit=match repo.find_commit(id){Ok(v)=>v,Err(_)=>{reason=Some("Commit object missing or unreadable; history may be shallow");break;}};
        if commit.data.len()>16*1024*1024{reason=Some("Commit exceeds local object limit");break;}
        let message=commit.message_raw().map_err(|_|anyhow!("Invalid commit message"))?;
        let author=commit.author().map_err(|_|anyhow!("Invalid commit author"))?;
        let time=commit.time().map_err(|_|anyhow!("Invalid commit timestamp"))?;
        let mut parents=commit.parent_ids();
        let parent=parents.next().map(|p|p.detach());
        let merge=parents.next().is_some();
        if at>=offset{
            let bytes:&[u8]=message.as_ref();
            let subject=clean(bytes.split(|b|*b==b'\n').next().unwrap_or_default(),512);
            items.push(json!({"sha":id.to_string(),"parent":parent.map(|p|p.to_string()),"merge":merge,
                "subject":subject,"author":clean(author.name.as_ref(),256),"committedAt":time.seconds,
                "message":clean(bytes,8192),"messageTruncated":bytes.len()>8192}));
        }
        at+=1;current=parent;
    }
    ensure!(git_head(root)["commit"]==head,"Git HEAD changed; refresh history");
    if current.is_some()&&at>=MAX_HISTORY_OFFSET{reason=Some("History traversal limit reached");}
    let next=if reason.is_none()&&current.is_some()&&at>=offset+limit{Some(at)}else{None};
    Ok(json!({"head":head,"branch":observed["branch"],"items":items,"nextOffset":next,"partial":reason.is_some(),"reason":reason,"order":"first-parent"}))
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
    #[test]fn packed_commit_history_sha1_sha256_and_scope(){
        for format in ["sha1","sha256"]{
            let dir=std::env::temp_dir().join(format!("architect-history-{}",Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();let root=dir.canonicalize().unwrap();
            git(&root,&["init","-b","main",&format!("--object-format={format}")]);
            fs::write(root.join("a.txt"),"one\n").unwrap();git(&root,&["add","a.txt"]);git(&root,&["commit","-m","Initial fixture"]);
            fs::write(root.join("a.txt"),"two\n").unwrap();git(&root,&["add","a.txt"]);git(&root,&["commit","-m","Second fixture"]);
            git(&root,&["gc","--prune=now"]);
            let a=history(&root,&json!({"limit":1})).unwrap();
            assert_eq!(a["items"][0]["subject"],"Second fixture");assert_eq!(a["nextOffset"],1);
            let b=history(&root,&json!({"limit":1,"offset":1,"head":a["head"]})).unwrap();
            assert_eq!(b["items"][0]["subject"],"Initial fixture");assert_eq!(b["nextOffset"],Value::Null);
            assert_eq!(a["head"].as_str().unwrap().len(),if format=="sha256"{64}else{40});
            assert!(history(&root,&json!({"offset":1,"head":"other"})).is_err());
            fs::write(root.join(".git/objects/info/alternates"),"../other\n").unwrap();
            assert!(history(&root,&json!({})).is_err());
            fs::remove_dir_all(dir).unwrap();
        }
    }
}
