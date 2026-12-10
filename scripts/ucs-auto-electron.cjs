"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto"),{spawnSync,execFileSync}=require("node:child_process"),{tmpdir}=require("node:os");
if(!process.versions.electron){const result=spawnSync(require("electron"),[__filename],{stdio:"inherit",windowsHide:true,timeout:480000});if(result.error)throw result.error;process.exitCode=result.status??1;}else{
 const {app}=require("electron"),{AutomaticPreviewClient}=require("../apps/desktop/ucs-auto-preview.cjs"),{hash,TEXT}=require("../apps/desktop/ucs-auto-analysis.cjs");
 const sourceRoot=path.resolve(process.env.UCS_SESSION_COMPANION_ROOT||"");assert.ok(process.env.UCS_SESSION_COMPANION_ROOT,"Real Session Companion checkout required");
 const projectId=randomUUID(),cache=fs.mkdtempSync(path.join(tmpdir(),"architect-auto-")),files=execFileSync("git",["ls-files","-z"],{cwd:sourceRoot,encoding:"utf8"}).split("\0").filter(Boolean).filter(rel=>fs.statSync(path.join(sourceRoot,rel)).isFile()).map(rel=>({path:rel,hash:hash(fs.readFileSync(path.join(sourceRoot,rel))),size:fs.statSync(path.join(sourceRoot,rel)).size}));
 const core={async call(method,args){assert.equal(args.projectId||projectId,projectId);if(method==="project.list")return {items:[{id:projectId,root:sourceRoot}],nextOffset:null};if(method==="repository.status")return {hasSnapshot:true,partial:false,generation:"test-index"};if(method==="repository.list")return {items:files.slice(args.offset,args.offset+args.limit),nextOffset:args.offset+args.limit<files.length?args.offset+args.limit:null,generation:"test-index",partial:false};throw Error("Unexpected core call "+method);}};
 app.on("window-all-closed",()=>{});
 app.whenReady().then(async()=>{
  const client=new AutomaticPreviewClient({core,cache,compilerPath:require.resolve("typescript"),approve:async root=>root===sourceRoot});
  try{
   console.log("AUA_DISCOVERY_START",sourceRoot,files.length);
   const manifest=await client.discover(projectId),component=name=>manifest.components.find(c=>c.label===name&&c.key.startsWith("auto.project.component-")),button=component("Button"),icon=component("IconButton");
   assert.ok(button&&icon,"Original Button and IconButton must be discovered");assert.ok(button.props.find(p=>p.name==="variant")?.options?.includes("primary"));assert.ok(button.props.find(p=>p.name==="variant")?.options?.includes("secondary"));
   console.log("AUA_DISCOVERY",JSON.stringify({components:manifest.components.length,button:button.key,icon:icon.key,routes:await client.screens(projectId),diagnostics:client.current.analysis.diagnostics.slice(0,12)}));
   const graph=(c,props)=>{const id=randomUUID();return {format:"architect-project-composition-v1",projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId:id,nodes:[{id,componentKey:c.key,componentRevision:c.revision,props,slots:c.slots.length?{body:[]}:{} }]};};
   const light={width:800,height:500,theme:"light"},first=await client.render(projectId,graph(button,{variant:"primary",content:"Actual project button"}),light),second=await client.render(projectId,graph(button,{variant:"secondary",content:"Actual project button"}),light);assert.notEqual(first.pngBase64,second.pngBase64);
   const buttonState=client.states.get(second.sessionId);assert.equal(await buttonState.window.webContents.executeJavaScript("document.querySelector('button').className.includes('sc-button--secondary')"),true);
   const glyph=await client.render(projectId,graph(icon,{label:"Actual icon"}),light);assert.equal(await client.states.get(glyph.sessionId).window.webContents.executeJavaScript("!!document.querySelector('button.sc-icon-button svg')"),true);
   const route=(await client.screens(projectId)).find(r=>r.label==="Workspace");assert.ok(route,"Actual Workspace source view must be discovered");
   const acquired=await client.acquire(projectId,route.key),preview=await client.render(projectId,acquired.composition,acquired.scenario),state=client.states.get(preview.sessionId);
   const actualText=await state.window.webContents.executeJavaScript("document.body.innerText");assert.ok(actualText.includes("Legacy library"),actualText);assert.ok(actualText.includes("Local storage could not be opened"),actualText);
   const mapped=client.current.analysis.routes.find(r=>r.key===route.key);
   const direct=await client.mount(client.current,acquired.composition,acquired.scenario,mapped,client.epoch,false);try{const parity=await client.capture(client.current,direct,randomUUID());assert.equal(parity.pngBase64,preview.pngBase64,"Instrumented acquisition must preserve actual pixels");}finally{await client.release(direct);}
   console.log("AUA_2A_REAL_PROJECT PASS",JSON.stringify({components:manifest.components.length,variantPixelsDiffer:true,actualButton:true,actualIcon:true,actualWorkspace:true,exactPng:true}));
   const changed=structuredClone(acquired.composition),text=changed.nodes.find(n=>n.componentKey===TEXT&&n.props.text.includes("Local storage could not be opened"));assert.ok(text,"Expected editable actual view text");text.props.text="Storage preview: changed through Architect.";
   const parent=changed.nodes.find(n=>n.slots.body?.includes(text.id));assert.ok(parent);
   const section=changed.nodes.find(n=>n.slots.body?.includes(parent.id));assert.ok(section&&section.slots.body.length>=2);
   const index=section.slots.body.indexOf(parent.id);assert.ok(index>=0);section.slots.body.splice(index,1);section.slots.body.push(parent.id);
   const before=fs.readFileSync(path.join(sourceRoot,mapped.path),"utf8"),request={key:route.key,label:route.label,expectedRevision:route.revision,composition:changed,scenario:acquired.scenario};
   const plan=await client.plan(projectId,request);assert.equal(plan.before,before);assert.ok(plan.after.includes("Storage preview: changed through Architect."));assert.ok(plan.after.includes("async function refresh(target: LibraryStore)"));assert.ok(plan.after.includes("onClick={() => window.location.reload()}"));assert.equal(fs.readFileSync(path.join(sourceRoot,mapped.path),"utf8"),before);
   const applied=await client.apply(projectId,request);assert.notEqual(applied.revision,acquired.revision);const restored=await client.acquire(projectId,route.key);assert.deepEqual(restored.composition,applied.composition);assert.equal(fs.readFileSync(path.join(sourceRoot,mapped.path),"utf8"),plan.after);await assert.rejects(client.apply(projectId,request),/conflict/i);
   const final=await client.render(projectId,restored.composition,restored.scenario),w=client.states.get(final.sessionId).window;assert.equal(await w.webContents.executeJavaScript("document.querySelector('.sc-recovery').lastElementChild.tagName"),"P");assert.ok((await w.webContents.executeJavaScript("document.body.innerText")).includes("Storage preview: changed through Architect."));
   console.log("AUA_2B_REAL_PROJECT PASS",JSON.stringify({appliedLiteral:true,staticChildReorder:true,controllerPreserved:true,staleRevisionRejected:true,reacquired:true}));
  }finally{client.disconnect();fs.rmSync(cache,{recursive:true,force:true});}
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
 setTimeout(()=>app.exit(1),470000).unref();
}
