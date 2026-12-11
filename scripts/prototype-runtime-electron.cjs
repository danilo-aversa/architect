"use strict";
// This integration fixture exercises real Chromium, its sandbox, the compiler
// worker and quality engine. The separate installed journey covers Core/MCP.
if(!process.versions.electron){process.exitCode=require("./desktop-test.cjs").runElectronFixture(__filename,90000);}
else{
 const {app,BrowserWindow,webContents}=require("electron"),assert=require("node:assert/strict"),{createHash,randomUUID}=require("node:crypto");
 const {registerPrototypeScheme,PrototypeRuntime}=require("../apps/desktop/prototype-runtime.cjs");
 const {VisualLab}=require("../apps/desktop/ux-lab.cjs");
 registerPrototypeScheme();app.on("window-all-closed",()=>{});
 const p=randomUUID(),id=randomUUID(),tree=new Map();let revision="1",selected=p;
 const manifest={kind:"web-module",entry:"src/main.tsx",dependencies:{react:"19.1.1","react-dom":"19.1.1","fixture-label":"1.0.0"}};
 function revise(files){
  const entries=new Map();for(const [path,value] of Object.entries(files)){const bytes=Buffer.from(value);entries.set(path,{path,hash:createHash("sha256").update(bytes).digest("hex"),size:bytes.length,bytes});}
  tree.set(revision,entries);
 }
 const files={"src/main.tsx":`import React from "react";import {createRoot} from "react-dom/client";import {Dice} from "./Dice";import "./style.css";createRoot(document.querySelector("#root")!).render(<Dice/>);`,
 "src/Dice.tsx":`import React,{useState} from "react";import fixture from './data.json';import {format} from 'fixture-label';export function Dice(){const [count,setCount]=useState(0);return <button data-architect-id="roll" onClick={()=>{localStorage.setItem("roll","yes");setCount(count+1)}}><span>{format(fixture.label)} {count}</span></button>;}`,
 "vendor/fixture-label/package.json":'{"name":"fixture-label","version":"1.0.0","exports":{".":{"browser":"./format.mjs"}}}',"vendor/fixture-label/format.mjs":"export const format=value=>value.trim();",
 "src/data.json":'{"label":"Roll"}',"src/style.css":"button{height:72px;width:210px;color:rgb(90,20,140)}"};
 revise(files);
 const core={async call(method,a){
  if(method==="prototype.source.cleaned")return {acknowledged:true};
  if(method==="architecture.get")return {revision,model:{ui:{source:manifest}}};
  if(method==="architecture.ui.quality_rules")return {rules:[]};
  assert.equal(method,"architecture.prototype.source.read");assert.equal(a.projectId,p);assert.equal(a.id,id);
  const items=tree.get(a.revision);if(!items)throw Error("Unknown revision");
  if(!a.path)return {id,revision:a.revision,manifest,items:[...items.values()].map(({bytes,...f})=>f),nextOffset:null};
  const f=items.get(a.path);return {id,revision:a.revision,hash:f.hash,size:f.size,offset:a.offset,hex:f.bytes.subarray(a.offset,a.offset+a.limit).toString("hex")};
 }};
 let rt,host,lab;
 const wait=async(fn,label)=>{const end=Date.now()+10000;while(Date.now()<end){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,45));}throw Error("Timed out: "+label);};
 app.whenReady().then(async()=>{
  rt=new PrototypeRuntime({core,selected:()=>selected,notify:()=>{}});
  host=new BrowserWindow({width:850,height:580,show:false,webPreferences:{webviewTag:true,sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
  rt.bind(host.webContents);
  await host.loadURL("data:text/html,"+encodeURIComponent('<meta http-equiv="Content-Security-Policy" content="default-src \'none\';style-src \'unsafe-inline\';frame-src architect-prototype:"><style>*{margin:0}webview{position:absolute;inset:0}button{position:absolute;z-index:2;left:5px;top:5px}</style><button id="bar">Toolbar</button>'));
  const load=async()=>{const built=await rt.build({projectId:p,id,revision});
   await host.webContents.executeJavaScript(`((a)=>{let g=document.querySelector("webview");if(!g){g=document.createElement("webview");g.partition=a.partition;}g.src=a.src;if(!g.isConnected)document.body.appendChild(g);})(`+JSON.stringify(built)+")");return built;
  };
  console.log("Executable fixture opening source");await load();console.log("Executable fixture waiting for guest");
  const guest=await wait(()=>[...rt.guests.values()][0]?.wc,"guest attached");const read=code=>guest.executeJavaScript(code);
  await wait(()=>read("document.querySelector('button')?.innerText").catch(()=>null),"React button");
  console.log("Executable fixture rendered React");assert.equal(await read("document.querySelector('button').innerText"),"Roll 0");
  assert.equal(await read("getComputedStyle(document.querySelector('button')).color"),"rgb(90, 20, 140)");
  assert.equal(await read("typeof require+','+typeof process+','+typeof window.architect"),"undefined,undefined,undefined");
  assert.equal(await read("fetch('https://unavailable.invalid/').then(()=>true,()=>false)"),false);
  assert.equal(await read("fetch('http://127.0.0.1:9/').then(()=>true,()=>false)"),false);
  assert.equal(await read("navigator.clipboard.readText().then(()=>true,()=>false)"),false);
  assert.equal(await read("document.permissionsPolicy?.allowsFeature('clipboard-write')??document.featurePolicy?.allowsFeature('clipboard-write')"),false);
  const overlay=await host.webContents.executeJavaScript("document.elementFromPoint(10,10)?.id");assert.equal(overlay,"bar");
  const hit=await rt.inspect({projectId:p,id,guestId:guest.id,x:80,y:26});assert.equal(hit.anchor,"roll");assert.equal(hit.revision,"1");
  await read("(()=>{const c=document.createElement('canvas');c.width=200;c.height=100;c.style='position:absolute;left:300px;top:50px;width:100px;height:50px';c.dataset.architectId='scene';c.dataset.architectObjects=JSON.stringify([{anchor:'piece',instance:'blue',x:10,y:10,width:60,height:60}]);document.body.append(c);})()");
  const logical=await rt.inspect({projectId:p,id,guestId:guest.id,x:310,y:60});assert.equal(logical.anchor,"piece");assert.equal(logical.instance,"blue");
  assert.equal((await rt.inspect({projectId:p,id,guestId:guest.id,x:394,y:95})).anchor,"scene");
  await read("document.querySelector('button').click()");assert.equal(await read("localStorage.getItem('roll')"),"yes");
  revision="2";revise({...files,"src/Dice.tsx":"export function Dice( { bad syntax !"});await assert.rejects(load(),/Dice.tsx:/);
  assert.equal(await read("document.querySelector('button').innerText"),"Roll 1");
  revision="3";revise({...files,"src/data.json":'{"label":"Cast"}'});await load();await wait(()=>read("document.querySelector('button')?.innerText==='Cast 0'").catch(()=>false),"corrected output");
  assert.equal(await read("localStorage.getItem('roll')"),"yes");
  lab=new VisualLab({core,projectId:p,temp:app.getPath("temp"),architectureShared:true,architectureWrite:false,isActive:()=>true});
  console.log("Executable fixture starting quality journey");const evidence=await lab.call("ui.source_preview",{id,revision,operation:"journey",journey:"keyboard-navigation",theme:"light",viewport:"850x580"});
  assert.equal(evidence.revision,"3");assert.equal(evidence.imageSize.width,850);assert.ok(evidence.interactions.length);assert.equal((await lab.call("ui.inspect",{id:evidence.id,view:"summary"})).context.adapter,"executable-prototype");
  const shot=await lab.call("ui.screenshot",{id:evidence.id});assert.ok(shot.imageBase64.startsWith("iVBOR"));
  const oldGuestId=guest.id;console.log("Executable fixture purging browser state");await rt.purge(p,id);assert.equal(rt.live.size,0);
  await host.webContents.executeJavaScript("document.querySelector('webview')?.remove()");await load();
  const replacement=await wait(()=>[...rt.guests.values()].find(g=>!g.wc.isDestroyed()&&g.wc.id!==oldGuestId)?.wc,"replacement guest");await wait(()=>replacement.executeJavaScript("document.querySelector('button')?.innerText").catch(()=>null),"fresh guest");assert.equal(await replacement.executeJavaScript("localStorage.getItem('roll')"),null);
  console.log("EXECUTABLE_RUNTIME PASS React/TSX, CSS, JSON, isolation, DOM picking, overlay, last-good, revision, quality and screenshot");
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);}).finally(()=>{lab?.dispose();rt?.dispose();if(host&&!host.isDestroyed())host.destroy();});
}
