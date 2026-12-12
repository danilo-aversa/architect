const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{randomUUID}=require("node:crypto");
const {Janitor,createSession}=require("../apps/desktop/janitor.cjs");
const DAY=86400000,MB=1024*1024;
test("repairing invalid settings clears the fallback warning only after saving",async t=>{
 const {paths,activeTemp}=fixture(t);
 fs.writeFileSync(path.join(paths.configuration,"janitor-policy.json"),'{"logDays":');
 const janitor=new Janitor({paths,activeTemp});
 const fallback=janitor.status();
 assert.match(fallback.warning,/defaults used/);
 assert.throws(()=>janitor.configure({...fallback.policy,logDays:0}));
 assert.equal(janitor.status().warning,fallback.warning);
 const policy={...fallback.policy,logDays:2};
 assert.equal(janitor.configure(policy).warning,"");
 assert.equal((await janitor.inventory()).warning,"");
 assert.deepEqual(new Janitor({paths,activeTemp}).status().policy,policy);
});
function fixture(t){const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"janitor-test-")));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const paths={};for(const k of ["temp","cache","logs","crashes","mcp","configuration","data","backups","exports","plugins"]){paths[k]=path.join(root,k);fs.mkdirSync(paths[k]);}const activeTemp=createSession(paths.temp);const now=Date.now(),old=p=>{const time=new Date(now-40*DAY);fs.utimesSync(p,time,time);};const put=(dir,name,age=true)=>{const p=path.join(dir,name);fs.writeFileSync(p,"fixture");if(age)old(p);return p;};const deadSession=()=>{const pid=12345678,name="architect-session-"+pid+"-"+randomUUID(),p=path.join(paths.temp,name);fs.mkdirSync(p);fs.writeFileSync(path.join(p,".architect-session.json"),JSON.stringify({version:1,name,pid}));put(p,"generated.tmp");old(p);return p;};let cacheSize=800*MB,clears=0;const j=new Janitor({paths,activeTemp,now:()=>now,isAlive:pid=>pid===process.pid,cache:{getCacheSize:async()=>cacheSize,clearCache:async()=>{clears++;cacheSize=0;}}});return {paths,activeTemp,put,old,deadSession,j,clears:()=>clears};}
test("purges recognized expired residue, not durable or unknown files",async t=>{const x=fixture(t),p=x.paths,dead=x.deadSession(),live=x.put(x.activeTemp,"live.tmp");x.old(x.activeTemp);
 const log=x.put(p.logs,"architect.log.1"),dump=x.put(p.crashes,randomUUID()+".dmp"),mcp=x.put(p.mcp,"mcp-remote.json.0123456789abcdef");
 const keep=[live,x.put(p.logs,"architect.log",false),x.put(p.logs,"personal.txt"),x.put(p.mcp,"mcp-remote.json"),x.put(p.mcp,"managed-tunnel.enc"),x.put(p.temp,"unknown.tmp"),...["data","backups","exports","plugins","configuration"].map(k=>x.put(p[k],"architect.log.1"))];
 const r=await x.j.run("startup");for(const f of [dead,log,dump,mcp])assert.equal(fs.existsSync(f),false,f);for(const f of keep)assert.equal(fs.existsSync(f),true,f);assert.equal(x.clears(),1);assert.equal(r.last.cacheAfter,0);assert.ok(r.last.removedFiles>=5,JSON.stringify(r.last));assert.ok((await x.j.inventory()).categories.data.bytes>0);
});
test("rejects links, unmarked sessions and invalid policy; persistence works",async t=>{const x=fixture(t),p=x.paths;const fake=path.join(p.temp,"architect-session-12345678-"+randomUUID());fs.mkdirSync(fake);x.old(fake);const target=x.put(p.data,"protected.txt");try{fs.symlinkSync(target,path.join(p.logs,"architect.log"),"file");}catch(e){if(!["EPERM","EACCES","ENOSYS"].includes(e.code))throw e;}const linkDir=path.join(p.temp,"architect-session-12345678-"+randomUUID());try{fs.symlinkSync(p.data,linkDir,"junction");}catch(e){if(!["EPERM","EACCES","ENOSYS"].includes(e.code))throw e;}
 await x.j.run();assert.ok(fs.existsSync(fake));assert.ok(fs.existsSync(target));assert.throws(()=>x.j.configure({cacheMB:0,logDays:14,crashDays:7}));x.j.configure({cacheMB:256,logDays:30,crashDays:10});const j=new Janitor({paths:p,activeTemp:x.activeTemp});assert.equal(j.policy.cacheMB,256);
});
test("concurrent maintenance coalesces and shutdown stops future work",async t=>{const x=fixture(t);const first=x.j.run(),second=x.j.run();assert.equal(first,second);await first;x.j.stop();assert.equal((await x.j.run()).last.reason,"manual");});

test("interrupted session cleanup retains ownership marker and retries safely",async t=>{const x=fixture(t),dir=x.deadSession(),file=path.join(dir,"generated.tmp"),marker=path.join(dir,".architect-session.json");const unlink=fs.unlinkSync;let simulated=false;try{fs.unlinkSync=function(p,...args){if(p===file&&!simulated){simulated=true;const e=Error("locked fixture");e.code="EBUSY";throw e;}return unlink.call(this,p,...args);};const first=await x.j.run();assert.ok(simulated);assert.ok(first.last.skipped>0);assert.ok(fs.existsSync(file));assert.ok(fs.existsSync(marker));}finally{fs.unlinkSync=unlink;}x.old(dir);await x.j.run();assert.equal(fs.existsSync(dir),false);});

test("repairing invalid limits clears the saved-policy warning only after a successful write",async t=>{
 const x=fixture(t),file=path.join(x.paths.configuration,"janitor-policy.json");
 fs.writeFileSync(file,'{"cacheMB":');
 const j=new Janitor({paths:x.paths,activeTemp:x.activeTemp});
 assert.match(j.status().warning,/Invalid saved maintenance policy/);
 assert.throws(()=>j.configure({cacheMB:63,logDays:50,crashDays:3}));
 assert.match((await j.run()).warning,/Invalid saved maintenance policy/);
 const saved={cacheMB:128,logDays:50,crashDays:3};
 assert.equal(j.configure(saved).warning,"");
 assert.deepEqual((await j.inventory()).policy,saved);
 assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),saved);
});

test("shutdown while measuring cache prevents a late purge",async t=>{
 const x=fixture(t),started=Promise.withResolvers(),size=Promise.withResolvers();
 let reads=0,clears=0;
 const j=new Janitor({paths:x.paths,activeTemp:x.activeTemp,cache:{
  async getCacheSize(){reads++;started.resolve();return size.promise;},
  async clearCache(){clears++;}
 }});
 const pending=j.run();
 await started.promise;j.stop();size.resolve(800*MB);
 const result=await pending;
 assert.equal(clears,0);
 assert.equal(reads,1);
 assert.equal(result.last.removedBytes,0);
 assert.equal(result.busy,false);
});

test("shutdown while reading an expired log preserves the pending file",async t=>{
 const x=fixture(t),log=x.put(x.paths.logs,"architect.log.1");
 const original=fs.promises.lstat;
 let stopped=false;
 try{
  fs.promises.lstat=async function(p,...args){
   const value=await original.call(this,p,...args);
   if(p===log){stopped=true;x.j.stop();}
   return value;
  };
  await x.j.run();
 }finally{fs.promises.lstat=original;}
 assert.ok(stopped);
 assert.equal(fs.readFileSync(log,"utf8"),"fixture");
});

test("interrupted cleanup reports idle and a valid policy write preserves the interruption warning",async t=>{
 const x=fixture(t);
 let interrupted=true;
 const j=new Janitor({paths:x.paths,activeTemp:x.activeTemp,now:()=>{
  if(interrupted)throw Error("Unavailable clock");
  return Date.now();
 }});
 const failed=await j.run();
 assert.equal(failed.busy,false);
 assert.match(failed.warning,/interrupted/);
 assert.equal(j.configure(failed.policy).warning,failed.warning);
 interrupted=false;
 assert.equal((await j.run()).warning,"");
});
