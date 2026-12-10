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
