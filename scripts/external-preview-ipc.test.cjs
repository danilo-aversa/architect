"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto");
const {registerExternalPreview}=require("../apps/desktop/external-preview-ipc.cjs");
function setup(){
 const p=randomUUID(),q=randomUUID(),event={},methods=new Map();let selected=p,permit=true,active=null,approval=async()=>permit,render=async()=>({pixels:true});const client={disconnect(){active=null;},status:p=>active===p?{projectId:p}:null,async connect({projectId}){active=projectId;return {projectId};},render:(...a)=>render(...a),async interact(){return {interaction:true};}};
 const controller=registerExternalPreview({ipcMain:{handle:(name,fn)=>methods.set(name,fn)},trusted:e=>e===event,selected:()=>selected,approve:(...a)=>approval(...a),client});
 return {p,q,event,controller,invoke:(name,...args)=>methods.get("architect:external-preview-"+name)(event,...args),raw:(name,...args)=>methods.get("architect:external-preview-"+name)(...args),switchTo(v){controller.projectChanged(v);selected=v;},setPermit:v=>permit=v,setApproval:v=>approval=v,setRender:v=>render=v};
}
const opts={port:43555,token:"x".repeat(32)};
test("consent and selected-project scope",async()=>{
 const s=setup();s.setPermit(false);await assert.rejects(s.invoke("connect",s.p,opts),/declined/);assert.equal(s.invoke("status",s.p),null);
 await assert.rejects(s.invoke("connect",s.q,opts),/unavailable/);s.setPermit(true);await assert.rejects(s.invoke("connect",s.p,{...opts,port:80}),/Invalid/);
 assert.throws(()=>s.raw("status",{},s.p),/unavailable/);
 assert.deepEqual(await s.invoke("connect",s.p,opts),{projectId:s.p});assert.deepEqual(s.invoke("status",s.p),{projectId:s.p});
 assert.deepEqual(await s.invoke("render",s.p,{},{}),{pixels:true});assert.deepEqual(await s.invoke("interact",s.p,randomUUID(),{}),{interaction:true});
 s.switchTo(s.q);assert.equal(s.invoke("status",s.q),null);assert.throws(()=>s.invoke("status",s.p),/unavailable/);
});
test("project switch invalidates consent and in-flight preview",async()=>{
 const s=setup();let release;const permission=new Promise(r=>release=r);s.setApproval(()=>permission);
 const connecting=s.invoke("connect",s.p,opts);s.switchTo(s.q);s.switchTo(s.p);release(true);await assert.rejects(connecting,/changed/);assert.equal(s.invoke("status",s.p),null);
 s.setApproval(async()=>true);await s.invoke("connect",s.p,opts);let finish;const rendering=new Promise(r=>finish=r);s.setRender(()=>rendering);
 const pending=s.invoke("render",s.p,{},{});s.invoke("disconnect",s.p);finish({pixels:true});await assert.rejects(pending,/changed/);
});

test("source application requires explicit approval and project scope",async()=>{
 const p=randomUUID(),q=randomUUID(),event={},methods=new Map();let selected=p,permit=false,applied=0;const client={disconnect(){},status(){return null;},async screens(){return [{key:"home",label:"Home",revision:"a".repeat(64)}];},async acquire(_p,key){return {key};},async apply(_p,input){applied++;return {key:input.key};}};
 const controller=registerExternalPreview({ipcMain:{handle:(name,fn)=>methods.set(name,fn)},trusted:e=>e===event,selected:()=>selected,approve:async()=>true,approveApply:async()=>permit,client});const invoke=(name,...args)=>methods.get("architect:external-preview-"+name)(event,...args);
 assert.equal((await invoke("screens",p))[0].key,"home");assert.equal((await invoke("acquire",p,"home")).key,"home");await assert.rejects(invoke("apply",p,{key:"home",expectedRevision:null}),/declined/);assert.equal(applied,0);permit=true;await assert.rejects(invoke("apply",q,{key:"home",expectedRevision:null}),/unavailable/);assert.equal(applied,0);assert.equal((await invoke("apply",p,{key:"home",expectedRevision:null})).key,"home");assert.equal(applied,1);
});

 test("approved starter registers exactly one canonical library and preserves saved revisions",async()=>{
 const p=randomUUID(),event={},methods=new Map();let selected=p,records=[],saves=0,active=false;
 const {StarterPreviewClient}=require("../apps/desktop/ucs-web-starter.cjs");const starter=new StarterPreviewClient();const core={async call(method,a){assert.equal(a.projectId,p);if(method==="architecture.list")return {items:records.map(r=>({id:r.id,uiKey:"library.external"})),nextOffset:null};assert.equal(method,"architecture.save");saves++;const saved={...a,revision:"1"};records.push(saved);return saved;}};
 const controller=registerExternalPreview({ipcMain:{handle:(name,fn)=>methods.set(name,fn)},trusted:e=>e===event,selected:()=>selected,approve:async()=>true,core,starter,client:{disconnect(){},status(){return null;}}});const invoke=(name,...args)=>methods.get("architect:external-preview-"+name)(event,...args);
 const manifest=await invoke("starter",p);assert.equal(manifest.libraryId,"web.starter");assert.equal(saves,1);assert.deepEqual(records[0].model.ui.externalLibrary,manifest);await invoke("starter",p);assert.equal(saves,1);assert.equal(records[0].revision,"1");controller.disconnect();
 });
 test("project switch during discovery prevents library registration",async()=>{
 const p=randomUUID(),q=randomUUID(),event={},methods=new Map();let selected=p,finish,saves=0;const waiting=new Promise(r=>finish=r);
 const {StarterPreviewClient}=require("../apps/desktop/ucs-web-starter.cjs");const starter=new StarterPreviewClient(),manifest=starter.connect(p);const automatic={disconnect(){},discover(){return waiting;},status(){return null;}};const core={async call(){saves++;throw Error("Unexpected core call");}};
 const controller=registerExternalPreview({ipcMain:{handle:(name,fn)=>methods.set(name,fn)},trusted:e=>e===event,selected:()=>selected,approve:async()=>true,core,automatic,client:{disconnect(){},status(){return null;}}});const pending=methods.get("architect:external-preview-discover")(event,p);controller.projectChanged(q);selected=q;finish(manifest);await assert.rejects(pending,/unavailable|changed/);assert.equal(saves,0);
 });
