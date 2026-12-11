const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {boot,defaults,validate,saveConfig,apply}=require("../apps/desktop/storage.cjs");
function fixture(fn){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.RUNNER_TEMP||os.tmpdir(),"architect-storage-test-")));
 try{const install=path.join(dir,"Program"),roaming=path.join(dir,"AppData","Roaming"),local=path.join(dir,"AppData","Local");
 for(const p of [install,roaming,local])fs.mkdirSync(p,{recursive:true});
 fn({dir,install,env:{APPDATA:roaming,LOCALAPPDATA:local,USERPROFILE:dir},executable:path.join(install,"Architect.exe"),argv:[],packaged:true});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test("cancel creates no data; first launch and ordinary restart persist explicit locations",()=>fixture(x=>{
 assert.equal(boot({...x,choose:()=>null}),null);assert.deepEqual(fs.readdirSync(x.env.APPDATA),[]);
 const root=path.join(x.dir,"Workspace"),a=boot({...x,choose:()=>root});
 assert.equal(a.file,path.join(x.dir,"Program.storage.json"));assert.equal(a.config.root,root);
 const b=boot({...x,choose:()=>{throw Error("Must not prompt again");}});assert.deepEqual(b.config,a.config);
 const next={...b.config,paths:{...b.config.paths,mcp:path.join(x.dir,"Custom MCP")}};saveConfig(b.file,next,{forbidden:b.forbidden});
 const c=boot({...x,choose:()=>{throw Error("Must not prompt again");}});assert.equal(c.config.paths.mcp,next.paths.mcp);
 const calls=[],fake={setPath:(k,v)=>calls.push([k,v]),setAppLogsPath:v=>calls.push(["logs",v]),commandLine:{appendSwitch:(k,v)=>calls.push([k,v])}};
 const old={TEMP:process.env.TEMP,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR};
 try{apply(fake,c.config);assert.deepEqual(Object.fromEntries(calls),{appData:c.config.paths.configuration,userData:c.config.paths.configuration,sessionData:c.config.paths.cache,temp:c.config.paths.temp,crashDumps:c.config.paths.crashes,logs:c.config.paths.logs,"disk-cache-dir":c.config.paths.cache});assert.equal(process.env.TEMP,c.config.paths.temp);}
 finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
 assert.deepEqual(fs.readdirSync(x.env.APPDATA),[]);assert.deepEqual(fs.readdirSync(x.env.LOCALAPPDATA),[]);
}));
test("forbidden, overlapping and unavailable locations fail without fallback",()=>fixture(x=>{
 assert.throws(()=>boot({...x,choose:()=>path.join(x.env.APPDATA,"Architect")}),/cannot be placed/);
 assert.throws(()=>boot({...x,choose:()=>path.join(x.install,"Data")}),/cannot be placed/);
 const root=path.join(x.dir,"Workspace"),a=boot({...x,choose:()=>root});
 assert.throws(()=>validate({...a.config,paths:{...a.config.paths,mcp:a.config.paths.data}},a.forbidden),/overlapping/);
 fs.renameSync(root,root+"-offline");assert.throws(()=>boot({...x,choose:()=>null}),/unavailable/);
 assert.deepEqual(fs.readdirSync(x.env.APPDATA),[]);
}));
