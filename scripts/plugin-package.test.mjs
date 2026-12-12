import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join,resolve,relative,sep,isAbsolute} from "node:path";
import {execFileSync} from "node:child_process";

const script=resolve("plugins/package.mjs"),canonical=resolve("plugins/architect");
async function contents(root,rel=""){
 const out={};
 for(const entry of await readdir(join(root,rel),{withFileTypes:true})){
  const key=rel?rel+"/"+entry.name:entry.name;
  if(entry.isDirectory())Object.assign(out,await contents(root,key));
  else if(entry.isFile())out[key]=(await readFile(join(root,key))).toString("base64");
  else throw Error("Unexpected package entry: "+key);
 }
 return out;
}
test("local and remote packaging share skills, version and distinct identities without copying private config",async()=>{
 const root=await mkdtemp(join(tmpdir(),"architect-package-test-"));
 try{
  const local=join(root,"local"),remote=join(root,"remote"),config=join(root,"private.json");
  await writeFile(config,JSON.stringify({token:"PRIVATE_FIXTURE_ONLY"}));
  const run=(...args)=>execFileSync(process.execPath,[script,...args],{stdio:"pipe"});
  run("local","--bridge",process.execPath,"--config",config,"--out",local);
  // A reserved test hostname is a manifest-format fixture, not a live endpoint.
  run("remote","--url","https://example.invalid/mcp","--out",remote);
  const json=async(p)=>JSON.parse(await readFile(p,"utf8"));
  const c=await json(join(canonical,"plugin.json")),l=await json(join(local,"plugin.json")),r=await json(join(remote,"plugin.json"));
  assert.equal(l.name,"architect-local");assert.equal(r.name,"architect-remote");
  for(const manifest of [l,r])assert.ok(manifest.extensions["com.openai"].interface.shortDescription.length<=30);
  assert.equal(l.version,c.version);assert.equal(r.version,c.version);
  assert.deepEqual(await contents(join(local,"skills")),await contents(join(canonical,"skills")));
  assert.deepEqual(await contents(join(remote,"skills")),await contents(join(canonical,"skills")));
  const appFile=join(root,"mapping.json"),registered=join(root,"registered");
  const mapping={apps:{architect:{id:"asdk_app_FORMAT_TEST_ONLY"}}};
  const bindApp=()=>run("remote","--registered-app",appFile,"--out",registered);
  await writeFile(appFile,JSON.stringify({apps:{architect:{id:"plugin_asdk_app_FORMAT_TEST_ONLY"}}}));
  assert.throws(bindApp,/real single Architect app mapping/);
  await writeFile(appFile,JSON.stringify(mapping));
  bindApp();
  assert.deepEqual(await json(join(registered,".app.json")),mapping);
  assert.equal((await json(join(registered,"plugin.json"))).extensions["com.openai"].apps,"./.app.json");
  assert.deepEqual(await contents(join(registered,"skills")),await contents(join(local,"skills")));
  const lm=await json(join(local,"mcp.json")),rmc=await json(join(remote,"mcp.json"));
  assert.deepEqual(lm.mcpServers.architect,{type:"stdio",command:resolve(process.execPath),args:["--config",config]});
  assert.equal(rmc.mcpServers.architect.type,"streamable-http");
  assert.equal(rmc.mcpServers.architect.extensions["com.openai"].auth.type,"oauth");
  assert.deepEqual((await readdir(local)).sort(),["mcp.json","plugin.json","skills"]);
  assert.deepEqual((await readdir(remote)).sort(),["mcp.json","plugin.json","skills"]);
  assert.throws(()=>run("local","--bridge",process.execPath,"--out",local));
  assert.throws(()=>run("remote","--url","http://example.invalid/mcp","--out",join(root,"bad")));
  assert.throws(()=>run("remote","--url","https://example.invalid/mcp?token=fixture","--out",join(root,"bad")));
 }finally{await rm(root,{recursive:true,force:true});}
});


test("worker packages preserve the copied grant scope and coexist with the general Local package",async()=>{
 // The binder requires its output outside AppData, even if Windows TEMP points there.
 const root=await mkdtemp(resolve(".architect-worker-package-test-"));
 try{
  const bridge=join(root,"architect-mcp.exe");
  await writeFile(bridge,"fixture, never executed");
  const prep=resolve("scripts/prepare-remote-plugin.mjs"),setup=join(root,"setup");
  const generate=(...args)=>execFileSync(process.execPath,[script,...args],{stdio:"pipe"});
  const json=async path=>JSON.parse(await readFile(path,"utf8"));
  const make=(config,out)=>generate("local","--bridge",bridge,"--config",config,"--out",out);
  const localConfig=join(root,"mcp-local.json"),localPackage=join(root,"general");
  await writeFile(localConfig,JSON.stringify({token:"PRIVATE_FIXTURE_ONLY"}));
  make(localConfig,localPackage);
  const general=await json(join(localPackage,"plugin.json"));
  const identities=new Set([general.name]);
  if(process.platform==="win32")execFileSync(process.execPath,[prep,setup,"local"],{stdio:"pipe"});
  for(const id of ["40cf2165-64b7-46b9-847b-9d88047bdf19","1fcd9b33-6227-4af9-aee1-665bc429d3db"]){
   const label=id.slice(0,8),name="architect-worker-"+label;
   const config=join(root,"mcp-chat-"+id+".json"),pkg=join(root,label);
   await writeFile(config,JSON.stringify({token:"PRIVATE_FIXTURE_ONLY"}));
   make(config,pkg);
   const meta=await json(join(pkg,"plugin.json")),mcp=await json(join(pkg,"mcp.json"));
   assert.equal(meta.name,"architect-local-worker-"+id);
   assert.equal(meta.extensions["com.openai"].interface.displayName,"Architect Local Worker "+label);
   assert.ok(meta.extensions["com.openai"].interface.shortDescription.length<=30);
   assert.equal(meta.extensions["com.openai"].requires_local_executor,true);
   assert.equal(meta.version,general.version);
   assert.deepEqual(mcp.mcpServers,{[name]:{type:"stdio",command:bridge,args:["--config",config]}});
   assert.deepEqual(await contents(join(pkg,"skills")),await contents(join(localPackage,"skills")));
   assert.deepEqual((await readdir(pkg)).sort(),["mcp.json","plugin.json","skills"]);
   assert.ok(!JSON.stringify(mcp).includes("PRIVATE_FIXTURE_ONLY"));
   assert.ok(!identities.has(meta.name));
   identities.add(meta.name);
   if(process.platform!=="win32")continue;
   const descriptor=join(root,label+".json"),zip=join(root,label+".zip"),expanded=join(root,label+"-expanded");
   const bind=(output,location)=>execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-File",join(setup,"Bind-ArchitectLocal.ps1"),
    output,location,"-ClientConfigPath",descriptor],{stdio:"pipe"});
   const command={command:bridge,args:["--config",config]};
   await writeFile(descriptor,JSON.stringify({mcpServers:{"architect-worker-deadbeef":command}}));
   assert.throws(()=>bind("-OutputZip",zip),error=>String(error.stderr).includes("does not match the grant filename"));
   await writeFile(descriptor,JSON.stringify({mcpServers:{[name]:command}}));
   bind("-OutputZip",zip);
   await mkdir(expanded);
   execFileSync("tar.exe",["-xf",zip,"-C",expanded],{stdio:"pipe"});
   const bound=await json(join(expanded,"plugin.json"));
   assert.equal(bound.name,meta.name);
   assert.equal(bound.version,meta.version);
   assert.equal(bound.extensions["com.openai"].interface.displayName,meta.extensions["com.openai"].interface.displayName);
   assert.equal(bound.extensions["com.openai"].interface.shortDescription,meta.extensions["com.openai"].interface.shortDescription);
   assert.equal(bound.extensions["com.openai"].requires_local_executor,true);
   assert.deepEqual(await json(join(expanded,"mcp.json")),mcp);
   assert.deepEqual((await readdir(expanded)).sort(),["mcp.json","plugin.json","skills"]);
   assert.deepEqual(await contents(join(expanded,"skills")),await contents(join(pkg,"skills")));
   const marketplace=join(root,label+"-codex");
   const install=bind("-OutputMarketplace",marketplace).toString("utf8");
   assert.ok(install.includes("codex plugin add "+bound.name+"@"+bound.name));
   const catalog=await json(join(marketplace,".agents","plugins","marketplace.json"));
   assert.deepEqual(catalog,{name:bound.name,plugins:[{
    name:bound.name,source:{source:"local",path:"./plugins/"+bound.name},
    policy:{installation:"AVAILABLE",authentication:"ON_INSTALL"},category:"Productivity"
   }]});
   assert.deepEqual(await contents(join(marketplace,"plugins",bound.name)),await contents(expanded));
  }
  assert.equal(identities.size,3);
 }finally{await rm(root,{recursive:true,force:true});}
});

test("skill guides resolve within the distributed skill library",async()=>{
 const root=join(canonical,"skills");
 const files=await contents(root);
 const linked=new Set();
 for(const [name,bytes] of Object.entries(files)){
  if(!name.endsWith(".md"))continue;
  const text=Buffer.from(bytes,"base64").toString("utf8");
  for(const [,url] of text.matchAll(/\]\(([^)]+)\)/g)){
   if(url.startsWith("https://")||url.startsWith("#"))continue;
   const dest=relative(root,resolve(root,dirname(name),url.split("#")[0])).split(sep).join("/");
   assert.ok(!isAbsolute(dest)&&Object.hasOwn(files,dest),name+" links to missing "+url);
   linked.add(dest);
  }
 }
 for(const name of Object.keys(files)){
  if(name.includes("/references/")&&name.endsWith(".md"))assert.ok(linked.has(name),"Unlinked guide "+name);
 }
});
