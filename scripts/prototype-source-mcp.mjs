// Exercise the actual Core and stdio bridge through independent desktop grants.
// Accept either a packaged resources/core directory or a Cargo target directory.
import assert from "node:assert/strict";
import {createHash, randomUUID} from "node:crypto";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import {copyFile, mkdtemp, mkdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import coreApi from "../apps/desktop/core-client.cjs";
import accessApi from "../apps/desktop/local-access.cjs";

const binaries=resolve(process.argv[2]||"target/debug");
const exe=name=>join(binaries,name+(process.platform==="win32"?".exe":""));
const root=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-source-mcp-"));
const cache=join(root,"cache");
await mkdir(cache);
const core=new coreApi.CoreClient(exe("architect-core"),join(root,"core.sqlite"),cache);
const changes=[];
const local=new accessApi.LocalAccess(core,root,exe("architect-mcp"),()=>{},event=>changes.push(event));
const remote=new accessApi.LocalAccess(core,root,exe("architect-mcp"),()=>{},event=>changes.push(event),"remote");
const clients=[];


try{
 const {id:projectId}=await core.call("project.create",{name:"Source grant fixture"});
 const {id:otherId}=await core.call("project.create",{name:"Other project"});
 const grant={architectureShared:true,architectureWrite:true};
 await local.enable(projectId,false,grant);
 await remote.enable(projectId,false,{architectureShared:true});
 const a=openPrototypeMcp(exe("architect-mcp"),local.path),b=openPrototypeMcp(exe("architect-mcp"),remote.path);clients.push(a,b);
 const [toolsA,toolsB]=await Promise.all([a.start(),b.start()]);
 for(const tool of ["read_prototype_source","edit_prototype_source","resolve_prototype_element","purge_prototype_source","ui_source_preview"]){
  const one=toolsA.find(t=>t.name===tool),two=toolsB.find(t=>t.name===tool);
  assert.ok(one);assert.deepEqual(one.inputSchema,two.inputSchema);
 }
 const overview=async client=>(await client.call("project_overview",{})).prototypeSource;
 for(const client of [a,b]){
  const {lab}=await client.call("project_overview",{});
  assert.equal(lab.status,"lab-disabled");assert.equal(lab.bridgeContract,lab.version);
  assert.equal(lab.schemaSha256,createHash("sha256").update(JSON.stringify(toolsA.find(t=>t.name==="ui_source_preview").inputSchema)).digest("hex"));
  await client.denied("ui_list",{});
 }
 assert.deepEqual(await overview(a),{format:"architect-source-v1",read:true,write:true,preview:false});
 assert.deepEqual(await overview(b),{format:"architect-source-v1",read:true,write:false,preview:false});
 const id=randomUUID(),page='<html><body><button data-architect-id="roll">Roll</button></body></html>';
 const escaped=('🌊"\\x\n').repeat(400);
 const doc={id,requestId:randomUUID(),name:"Roll source",key:"prototype.contract.roll",manifest:{kind:"web-static",entry:"index.html",viewport:"responsive"},operations:[{op:"put",path:"index.html",text:page},{op:"put",path:"demo.txt",text:escaped}]};
 await b.denied("edit_prototype_source",doc);
 const created=await a.call("edit_prototype_source",doc);
 assert.equal(created.revision,"1");assert.equal((await a.call("edit_prototype_source",doc)).revision,"1");
 await b.denied("ui_source_preview",{id,revision:"1",operation:"capture"});
 const tree=await b.call("read_prototype_source",{id,revision:"1",limit:1});
 assert.equal(tree.items.length,1);assert.equal(tree.nextOffset,1);
 let start=0,all="";
 do{
  const args={id,revision:"1",path:"demo.txt",offset:start,limit:4096,budgetBytes:900};
  const result=await b.raw("read_prototype_source",args);
  assert.notEqual(result.isError,true,JSON.stringify(result.content));assert.ok(Buffer.byteLength(JSON.stringify(result))<=900);
  const piece=JSON.parse(result.content[0].text);all+=piece.text;
  if(piece.nextOffset==null)break;
  assert.equal(piece.nextOffset,start+Buffer.byteLength(piece.text));assert.ok(piece.nextOffset>start);start=piece.nextOffset;
 }while(true);
 assert.equal(all,escaped);
 const ref="architect:element/"+id+"/roll?r=1";
 const anchor=await b.call("resolve_prototype_element",{reference:ref});assert.equal(anchor.path,"index.html");
 const file=await b.call("read_prototype_source",{id,revision:"1",path:"index.html"});
 assert.equal(file.text,page);
 const commit={id,revision:"1",requestId:randomUUID(),operations:[{op:"patch",path:"index.html",expectedHash:file.hash,startByte:page.indexOf(">Roll")+1,endByte:page.indexOf(">Roll")+5,text:"Roll again"},{op:"rename",path:"demo.txt",to:"log.txt"}]};
 assert.equal((await a.call("edit_prototype_source",commit)).revision,"2");
 assert.equal((await a.call("edit_prototype_source",commit)).revision,"2");
 assert.equal((await a.raw("edit_prototype_source",{...commit,requestId:randomUUID()})).isError,true);
 const rejected=await a.raw("edit_prototype_source",{id,revision:"2",requestId:randomUUID(),operations:[{op:"put",path:"partial.txt",text:"never commit"},{op:"put",path:"../outside",text:"bad"}]});
 assert.equal(rejected.isError,true);assert.equal((await a.raw("read_prototype_source",{id,path:"partial.txt"})).isError,true);
 const old=await b.call("read_prototype_source",{id,revision:"1",path:"index.html"});assert.equal(old.text,page);
 const update=await b.call("read_prototype_source",{id,revision:"2",path:"index.html"});assert.ok(update.text.includes("Roll again"));
 const bytes=Buffer.alloc(1100000);for(let n=0;n<bytes.length;n++)bytes[n]=n%251;
 const uploadId=randomUUID(),hash=createHash("sha256").update(bytes).digest("hex"),changeCount=changes.length;
 for(let offset=0;offset<bytes.length;offset+=128000){
  const chunk=bytes.subarray(offset,offset+128000);
  const staged={id,revision:"2",upload:{uploadId,totalBytes:bytes.length,hash,offset,hex:chunk.toString("hex")}};
  const reply=await a.call("edit_prototype_source",staged);assert.equal(reply.nextOffset,offset+chunk.length);
  if(!offset)assert.equal((await a.call("edit_prototype_source",staged)).nextOffset,chunk.length);
 }
 assert.equal(changes.length,changeCount);
 assert.equal((await a.call("edit_prototype_source",{id,revision:"2",requestId:randomUUID(),operations:[{op:"put",path:"data.bin",uploadId,mime:"application/octet-stream"}]})).revision,"3");
 const binary=await b.call("read_prototype_source",{id,revision:"3",path:"data.bin",encoding:"hex",offset:1099994,limit:6});assert.equal(binary.hex,bytes.subarray(-6).toString("hex"));
 // Real stdio and Core transaction: one saved library update reaches two
 // independent consumer sources and emits both architecture change notices.
 const lib=randomUUID(),consumerIds=[randomUUID(),randomUUID()];
 const libDoc={id:lib,name:"Shared controls test",key:"component.contract.shared",requestId:randomUUID(),manifest:{kind:"web-static",entry:"index.html",component:{autoUpdateConsumers:true}},operations:[{op:"put",path:"index.html",text:"<button>Old</button>"}]};
 await a.call("edit_prototype_source",libDoc);
 for(const [index,consumer] of consumerIds.entries()){
  await a.call("edit_prototype_source",{id:consumer,name:"Design "+index,key:"prototype.contract.consumer-"+index,requestId:randomUUID(),manifest:{kind:"web-static",entry:"index.html"},operations:[{op:"put",path:"index.html",text:"<main>Local content</main>"},{op:"import",fromId:lib,fromRevision:"1",into:"shared"}]});
 }
 const syncRequest={id:lib,revision:"1",requestId:randomUUID(),operations:[{op:"put",path:"index.html",text:"<button>New</button>"}]};
 await b.denied("edit_prototype_source",syncRequest);
 const synced=await a.call("edit_prototype_source",syncRequest);assert.equal(synced.updatedConsumerCount,2);
 for(const consumer of consumerIds){
  assert.ok(changes.some(c=>c.id===consumer&&c.revision==="2"));
  assert.equal((await b.call("read_prototype_source",{id:consumer,path:"shared/index.html"})).text,"<button>New</button>");
  assert.equal((await b.call("read_prototype_source",{id:consumer,revision:"1",path:"shared/index.html"})).text,"<button>Old</button>");
  assert.equal((await b.call("read_prototype_source",{id:consumer,path:"index.html"})).text,"<main>Local content</main>");
 }
 assert.deepEqual(await a.call("edit_prototype_source",syncRequest),synced);
 console.log("LIBRARY_SYNC_MCP_PASS two scoped consumers, preserved historical source and change notifications");
 // The same running Remote stdio client follows a changed desktop grant.
 await remote.enable(projectId,false,grant);
 assert.equal((await overview(b)).write,true);
 const remoteId=randomUUID();
 const remoteCreated=await b.call("edit_prototype_source",{...doc,id:remoteId,key:"prototype.contract.remote",requestId:randomUUID()});
 assert.equal(remoteCreated.revision,"1");
 assert.equal((await a.call("read_prototype_source",{id:remoteId,path:"index.html"})).text,page);
 await b.call("purge_prototype_source",{id:remoteId,revision:"1",confirm:true});
 assert.equal(changes.at(-1).kind,"prototype-source-purged");
 await remote.enable(otherId,false,{architectureShared:true});
 assert.equal((await b.raw("read_prototype_source",{id})).isError,true);
 await overview(b);assert.equal((await b.raw("resolve_prototype_element",{reference:ref})).isError,true);
 await remote.enable(projectId,false,{});await overview(b);
 await b.denied("read_prototype_source",{id});await b.denied("resolve_prototype_element",{reference:ref});
 assert.equal((await a.raw("purge_prototype_source",{id,revision:"3"})).isError,true);
 const archived=await a.call("archive_architecture_entity",{id,revision:"3"});
 await a.call("purge_prototype_source",{id,revision:archived.revision});
 assert.equal((await a.raw("read_prototype_source",{id,revision:"1",path:"index.html"})).isError,true);
 if(process.argv[3]){
  const destination=resolve(process.argv[3]);
  const {id:examples}=await core.call("project.create",{name:"Executable prototype examples"});
  await local.enable(examples,false,grant);await overview(a);
  const seeds=[["architect-shell","Application Shell"],["dice-roller","Dice Roller"],["field-notes","Field Notes"]];
  const files=[];
  for(const [template,name] of seeds){
   const id=randomUUID();
   await a.call("edit_prototype_source",{id,revision:null,requestId:randomUUID(),template,name,key:"prototype.example."+template});
   const tree=await a.call("read_prototype_source",{id,revision:"1"});
   assert.match(tree.rootHash,/^[a-f0-9]{64}$/);files.push({id,hash:tree.rootHash});
  }
  const portable=join(root,"examples.sqlite");
  await core.call("project.package.export",{projectId:examples,path:portable,includeAssets:true});
  const restored=new coreApi.CoreClient(exe("architect-core"),join(root,"restored.sqlite"),cache);
  try{
   await restored.call("project.package.import",{path:portable});
   for(const {id,hash} of files){
    const tree=await restored.call("architecture.prototype.source.read",{projectId:examples,id,revision:"1"});
    assert.equal(tree.rootHash,hash);
    const entry=await restored.call("architecture.prototype.source.read",{projectId:examples,id,revision:"1",path:tree.manifest.entry});
    assert.ok(entry.text.includes("<"));
   }
   await mkdir(dirname(destination),{recursive:true});await copyFile(portable,destination);
   console.log("Portable project passed: three synthetic source examples, reimported with identical revision roots and readable entry points.");
  }finally{restored.stop();}
 }
 console.log("Executable source MCP passed: both descriptors, scoped grants, bounded UTF-8 reads, idempotent atomic edits, historical source, chunked binary upload, picker resolution and purge.");
}finally{
 await Promise.all(clients.map(client=>client.close()));
 local.disable();remote.disable();core.stop();
 await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
