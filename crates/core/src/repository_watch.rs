//! Bounded filesystem notifications. Events are hints, not an authoritative index.
use anyhow::{anyhow,Result};
use notify::{Config,Event,RecommendedWatcher,RecursiveMode,Watcher};
use std::collections::BTreeSet;
use std::path::Path;
use std::sync::{Arc,Mutex};
use std::time::{Duration,Instant};
use uuid::Uuid;

const MAX_DIRTY:usize=2048;
const QUIET:Duration=Duration::from_millis(750);
const MAX_DELAY:Duration=Duration::from_secs(4);
const MIN_INTERVAL:Duration=Duration::from_secs(2);
const RECONCILE:Duration=Duration::from_secs(300);

#[derive(Default,Debug)]
pub(crate) struct DirtyPaths{pub full:bool,paths:BTreeSet<String>}
fn fold(s:&str)->String{
    #[cfg(windows)] {s.to_lowercase()}
    #[cfg(not(windows))] {s.to_owned()}
}
impl DirtyPaths{
    pub(crate) fn matches(&self,path:&str)->bool{
        if self.full{return true;}
        if self.paths.is_empty(){return false;}
        let key=fold(path);
        if self.paths.contains(&key){return true;}
        key.match_indices('/').any(|(i,_)|self.paths.contains(&key[..i]))
    }
    fn mark(&mut self,path:String){
        if self.full{return;}
        if path.is_empty()||self.paths.len()>=MAX_DIRTY||path.len()>4096{self.all();return;}
        self.paths.insert(path);
    }
    fn all(&mut self){self.full=true;self.paths.clear();}
}
#[derive(Debug)]
struct Signal{dirty:DirtyPaths,first:Option<Instant>,last:Option<Instant>,faulted:bool}
impl Signal{
    fn new()->Self{Self{dirty:DirtyPaths::default(),first:None,last:None,faulted:false}}
    fn touch(&mut self,now:Instant){self.first.get_or_insert(now);self.last=Some(now);}
    fn mark(&mut self,path:String,now:Instant){self.dirty.mark(path);self.touch(now);}
    fn full(&mut self,now:Instant,faulted:bool){self.dirty.all();self.touch(now);self.faulted|=faulted;}
    fn due(&self,now:Instant)->bool{
        match (self.first,self.last){
            (Some(first),Some(last))=>now.saturating_duration_since(last)>=QUIET||now.saturating_duration_since(first)>=MAX_DELAY,
            _=>false,
        }
    }
    fn take(&mut self)->DirtyPaths{self.first=None;self.last=None;std::mem::take(&mut self.dirty)}
}
fn path_key(path:&Path)->Option<String>{
    let s=path.to_str()?;
    #[cfg(windows)]{
        let mut s=s.replace('\\',"/");
        if let Some(rest)=s.strip_prefix("//?/UNC/"){s=format!("//{rest}");}
        else if let Some(rest)=s.strip_prefix("//?/"){s=rest.to_owned();}
        Some(s.trim_end_matches('/').to_lowercase())
    }
    #[cfg(not(windows))]{Some(s.trim_end_matches('/').to_owned())}
}
fn relative(root:&str,path:&Path)->Option<String>{
    let key=path_key(path)?;
    if key==root{return Some(String::new());}
    Some(key.strip_prefix(root)?.strip_prefix('/')?.to_owned())
}
fn event_signal(signal:&mut Signal,event:notify::Result<Event>,root:&str,denied:fn(&str)->bool,now:Instant){
    match event{
        Err(_)=>signal.full(now,true),
        Ok(event)=>{
            if event.need_rescan(){signal.full(now,false);return;}
            if event.kind.is_access(){return;}
            if event.paths.is_empty(){signal.full(now,false);return;}
            for path in event.paths{
                let Some(rel)=relative(root,&path)else{signal.full(now,false);continue;};
                if rel.is_empty()||rel==".git/info/exclude"{signal.full(now,false);continue;}
                if rel.split('/').any(denied){continue;}
                signal.mark(rel,now);
            }
        }
    }
}
pub(crate) struct RepoWatch{
    pub id:String,
    _watcher:RecommendedWatcher,
    signal:Arc<Mutex<Signal>>,
    last_attempt:Instant,
    last_full:Instant,
}
impl RepoWatch{
    pub(crate) fn new(root:&Path,denied:fn(&str)->bool)->Result<Self>{
        let root_key=path_key(root).ok_or_else(||anyhow!("Unsupported watch path encoding"))?;
        let signal=Arc::new(Mutex::new(Signal::new()));
        let target=signal.clone();
        let mut watcher=RecommendedWatcher::new(move|event:notify::Result<Event>|{
            if let Ok(mut state)=target.lock(){event_signal(&mut state,event,&root_key,denied,Instant::now());}
        },Config::default()).map_err(|_|anyhow!("Unable to initialize filesystem notifications"))?;
        watcher.watch(root,RecursiveMode::Recursive).map_err(|_|anyhow!("Unable to watch this repository"))?;
        let now=Instant::now();
        // Reconcile changes between the initial scan and watch registration.
        signal.lock().map_err(|_|anyhow!("Watcher unavailable"))?.full(now,false);
        Ok(Self{id:Uuid::new_v4().to_string(),_watcher:watcher,signal,last_attempt:now,last_full:now})
    }
    pub(crate) fn due(&self,now:Instant)->bool{
        if now.saturating_duration_since(self.last_attempt)<MIN_INTERVAL{return false;}
        if now.saturating_duration_since(self.last_full)>=RECONCILE{return true;}
        self.signal.lock().map(|s|s.due(now)).unwrap_or(false)
    }
    pub(crate) fn take_due(&mut self,now:Instant)->Option<DirtyPaths>{
        if !self.due(now){return None;}
        let mut signal=self.signal.lock().ok()?;
        let periodic=now.saturating_duration_since(self.last_full)>=RECONCILE;
        if !periodic&&!signal.due(now){return None;}
        let mut dirty=signal.take();
        if periodic{dirty.all();}
        self.last_attempt=now;
        if dirty.full{self.last_full=now;}
        Some(dirty)
    }
    pub(crate) fn state(&self)->(bool,bool){
        self.signal.lock().map(|s|(s.first.is_some(),s.faulted)).unwrap_or((false,true))
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn debounce_bounded_queue_and_overflow(){
        let now=Instant::now();let mut signal=Signal::new();
        signal.mark("src".into(),now);assert!(!signal.due(now+Duration::from_millis(500)));
        signal.mark("lib.rs".into(),now+Duration::from_millis(600));
        assert!(!signal.due(now+Duration::from_millis(1000)));
        assert!(signal.due(now+Duration::from_millis(1400)));
        let dirty=signal.take();assert!(dirty.matches("src/main.rs"));assert!(!dirty.matches("src-other/main.rs"));assert!(dirty.matches("lib.rs"));assert!(!signal.due(now+Duration::from_secs(10)));
        for i in 0..=MAX_DIRTY{signal.mark(format!("file{i}"),now);}
        assert!(signal.dirty.full);assert!(signal.dirty.paths.is_empty());assert!(signal.take().matches("anything"));
        signal.full(now,true);assert!(signal.faulted);assert!(signal.take().full);assert!(signal.faulted);
    }
    #[test]fn ignore_and_rename_events(){
        let base=std::env::temp_dir().join("architect-watch-fixture");let key=path_key(&base).unwrap();let now=Instant::now();let mut signal=Signal::new();
        fn denied(n:&str)->bool{n=="node_modules"||n==".env"}
        let event=Event::new(notify::EventKind::Any).add_path(base.join("node_modules/a.js"));
        event_signal(&mut signal,Ok(event),&key,denied,now);assert!(signal.first.is_none());
        let event=Event::new(notify::EventKind::Any).add_path(base.join("src/a.ts")).add_path(base.join("src/b.ts"));
        event_signal(&mut signal,Ok(event),&key,denied,now);let paths=signal.take();assert!(paths.matches("src/a.ts"));assert!(paths.matches("src/b.ts"));
        let event=Event::new(notify::EventKind::Any).add_path(base.clone());
        event_signal(&mut signal,Ok(event),&key,denied,now);assert!(signal.take().full);
    }
}
