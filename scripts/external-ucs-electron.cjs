"use strict";
const assert=require("node:assert/strict"),{spawn}=require("node:child_process"),{randomUUID,randomBytes}=require("node:crypto"),{mkdtempSync,readFileSync,rmSync}=require("node:fs"),{tmpdir}=require("node:os"),{join}=require("node:path");
const electron=require("electron"),{ExternalPreviewClient,validateComposition}=require("../apps/desktop/external-preview.cjs");
const projectId=randomUUID(),token=randomBytes(32).toString("hex"),runner=join(__dirname,"../examples/external-ucs/runner.cjs"),env={...process.env,UCS_PROJECT_ID:projectId,UCS_RUNNER_TOKEN:token,UCS_RUNNER_PORT:"0"};
function launch(extra={}){return spawn(electron,[runner],{env:{...env,...extra},stdio:["ignore","pipe","pipe"],windowsHide:true});}
function ready(child){return new Promise((resolve,reject)=>{let output="",error="";const timer=setTimeout(()=>reject(Error("External runner timeout "+error)),45000);child.stderr.on("data",b=>error+=b);child.stdout.on("data",b=>{output+=b;const match=output.match(/UCS_EXTERNAL_READY (\d+)/);if(match){clearTimeout(timer);resolve(Number(match[1]));}});child.on("exit",code=>{clearTimeout(timer);reject(Error("External runner exited "+code+" "+error));});});}
function completed(child){return new Promise((resolve,reject)=>{let error="";child.stderr.on("data",b=>error+=b);child.on("exit",code=>code===0?resolve():reject(Error("Production fixture failed "+code+" "+error)));});}
(async()=>{const child=launch(),client=new ExternalPreviewClient(),temp=mkdtempSync(join(tmpdir(),"architect-external-"));
 try{
  const port=await ready(child);
  child.stderr.on("data",b=>process.stderr.write(b));
  console.log("UCS_EXTERNAL_CONNECTED",port);
  await assert.rejects(client.connect({projectId:randomUUID(),port,token}));
  await assert.rejects(client.connect({projectId,port,token:randomBytes(32).toString("hex")}));
  const manifest=await client.connect({projectId,port,token});
  console.log("UCS_EXTERNAL_MANIFEST_OK");
  assert.equal(manifest.libraryId,"sample.project");assert.equal(manifest.components.length,3);
  const rootId=randomUUID(),counterId=randomUUID(),textId=randomUUID(),node=(id,key,props,slots={})=>({id,componentKey:manifest.libraryId+"."+key,componentRevision:manifest.revision,props,slots});
  const composition={format:"architect-project-composition-v1",projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId,nodes:[node(rootId,"panel",{title:"External project native library"},{body:[counterId,textId]}),node(counterId,"counter",{label:"Count",initial:2}),node(textId,"text",{text:"Rendered by the actual project library."})]};
  const scenario={width:800,height:500,theme:"light"};
  assert.throws(()=>validateComposition(manifest,{...composition,libraryRevision:"0".repeat(64)}));
  assert.throws(()=>validateComposition(manifest,{...composition,nodes:composition.nodes.map(n=>n.id===rootId?{...n,slots:{body:[counterId,counterId]}}:n)}));
  console.log("UCS_EXTERNAL_RENDER_START");const preview=await client.render(projectId,composition,scenario);assert.equal(preview.geometry.length,3);
  console.log("UCS_EXTERNAL_RENDER_OK");const output=join(temp,"production.png");
  await completed(launch({UCS_PRODUCTION_COMPOSITION:JSON.stringify(composition),UCS_PRODUCTION_SCENARIO:JSON.stringify(scenario),UCS_PRODUCTION_OUTPUT:output}));
  // Both independent processes use the actual project library and same data.
  assert.deepEqual(Buffer.from(preview.pngBase64,"base64"),readFileSync(output));
  const clicked=await client.interact(projectId,preview.sessionId,{nodeId:counterId,event:"activate"});
  assert.notEqual(clicked.pngBase64,preview.pngBase64);
  await assert.rejects(client.interact(projectId,preview.sessionId,{nodeId:textId,event:"activate"}));
  client.disconnect();await assert.rejects(client.render(projectId,composition,scenario));
  console.log("UCS_EXTERNAL_NATIVE PASS",JSON.stringify({components:manifest.components.length,geometry:preview.geometry.length,exactPng:true,interactionChangedPixels:true,scopeNegativeControls:true}));
 }finally{client.disconnect();child.kill();rmSync(temp,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
