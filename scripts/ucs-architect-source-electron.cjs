"use strict";
// Acquire the actual Architect checkout through the ordinary source discovery
// adapter (not the internal native catalogue). Never write project source.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto"),{spawnSync,execFileSync}=require("node:child_process"),{tmpdir}=require("node:os");
if(!process.versions.electron){
 const r=spawnSync(require("electron"),[__filename],{stdio:"inherit",windowsHide:true,timeout:180000});if(r.error)throw r.error;process.exitCode=r.status??1;
}else{
 const {app}=require("electron"),{AutomaticPreviewClient}=require("../apps/desktop/ucs-auto-preview.cjs"),{hash}=require("../apps/desktop/ucs-auto-analysis.cjs");
 const root=fs.realpathSync.native(path.resolve(__dirname,"..")),projectId=randomUUID(),cache=fs.mkdtempSync(path.join(tmpdir(),"architect-self-ucs-"));
 const files=execFileSync("git",["ls-files","-z"],{cwd:root,encoding:"utf8"}).split("\0").filter(Boolean).filter(rel=>fs.statSync(path.join(root,rel)).isFile()).map(rel=>({path:rel,hash:hash(fs.readFileSync(path.join(root,rel))),size:fs.statSync(path.join(root,rel)).size}));
 const core={async call(method,args){if(method==="project.list")return {items:[{id:projectId,root}],nextOffset:null};assert.equal(args.projectId,projectId);if(method==="repository.status")return {hasSnapshot:true,partial:false,generation:"architect-source"};if(method==="repository.list")return {items:files.slice(args.offset,args.offset+args.limit),nextOffset:args.offset+args.limit<files.length?args.offset+args.limit:null,generation:"architect-source",partial:false};throw Error("Unexpected core call "+method);}};
 app.on("window-all-closed",()=>{});
 app.whenReady().then(async()=>{
  const client=new AutomaticPreviewClient({core,cache,compilerPath:require.resolve("typescript"),approve:async approved=>path.normalize(approved)===path.normalize(root)});
  try{
   const m=await client.discover(projectId),source=client.current.analysis.components.find(c=>c.path==="apps/desktop/renderer/ui/Buttons.tsx"&&c.exportName==="Button");
   assert.ok(source,"Actual Architect Button source must be discovered");
   const def=m.components.find(c=>c.key===source.key);assert.ok(def?.props.some(p=>p.name==="variant"&&p.options?.includes("primary")&&p.options?.includes("secondary")));
   const id=randomUUID(),screen={width:800,height:500,theme:"light"},graph=variant=>({format:"architect-project-composition-v1",projectId,libraryId:m.libraryId,libraryRevision:m.revision,rootId:id,nodes:[{id,componentKey:def.key,componentRevision:def.revision,props:{variant,content:"Real Architect Button"},slots:{body:[]}}]});
   const first=await client.render(projectId,graph("primary"),screen),second=await client.render(projectId,graph("secondary"),screen);
   assert.notEqual(first.pngBase64,second.pngBase64);
   const actual=await client.states.get(second.sessionId).window.webContents.executeJavaScript("(()=>{const b=document.querySelector('button.wb-button');return b&&{text:b.textContent,variant:b.dataset.variant,display:getComputedStyle(b).display}})()");
   assert.equal(actual?.text,"Real Architect Button");assert.equal(actual.variant,"secondary");assert.equal(actual.display,"inline-flex");
   assert.equal(hash(fs.readFileSync(path.join(root,source.path))),files.find(f=>f.path===source.path).hash);
   console.log("UCS_ARCHITECT_REAL_SOURCE PASS",JSON.stringify({components:m.components.length,library:m.libraryId,actualSource:source.path,actualButton:true,variantPixelsDiffer:true,noSourceWrite:true}));
  }finally{client.disconnect();await client.queue.catch(()=>{});try{fs.rmSync(cache,{recursive:true,force:true});}catch{}}
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});setTimeout(()=>app.exit(1),175000).unref();
}
