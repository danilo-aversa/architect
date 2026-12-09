import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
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
  assert.equal(l.version,c.version);assert.equal(r.version,c.version);
  assert.deepEqual(await contents(join(local,"skills")),await contents(join(canonical,"skills")));
  assert.deepEqual(await contents(join(remote,"skills")),await contents(join(canonical,"skills")));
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
