"use strict";
// This integration fixture exercises real Chromium, its sandbox, the compiler
// worker and quality engine. The separate installed journey covers Core/MCP.
if(!process.versions.electron){process.exitCode=require("./desktop-test.cjs").runElectronFixture(__filename,90000);}
else{
 const {app,BrowserWindow,webContents}=require("electron"),assert=require("node:assert/strict"),{createHash,randomUUID}=require("node:crypto");
 const {registerPrototypeScheme,PrototypeRuntime}=require("../apps/desktop/prototype-runtime.cjs");
 const {VisualLab}=require("../apps/desktop/ux-lab.cjs");
 registerPrototypeScheme();app.on("window-all-closed",()=>{});
 const p=randomUUID(),id=randomUUID(),other=randomUUID(),notices=[],tree=new Map();let revision="1",selected=p;
 const manifest={kind:"web-module",entry:"src/main.tsx",dependencies:{react:"19.1.1","react-dom":"19.1.1","fixture-label":"1.0.0","@fontsource/space-grotesk":require("../package.json").devDependencies["@fontsource/space-grotesk"]}};
 function revise(files){
  const entries=new Map();for(const [path,value] of Object.entries(files)){const bytes=Buffer.from(value);entries.set(path,{path,hash:createHash("sha256").update(bytes).digest("hex"),size:bytes.length,bytes});}
  tree.set(revision,entries);
 }
 const files={"src/main.tsx":`import React from "react";import {createRoot} from "react-dom/client";import {Dice} from "./Dice";import "@fontsource/space-grotesk/400.css";import "./style.css";createRoot(document.querySelector("#root")!).render(<Dice/>);`,
 "src/Dice.tsx":`import React,{useState} from "react";import {createPortal} from "react-dom";import fixture from './data.json';import {format} from 'fixture-label';export function Dice(){const [count,setCount]=useState(0);return <><button data-architect-id="roll" onClick={()=>{localStorage.setItem("roll","yes");setCount(count+1)}}><span>{format(fixture.label)} {count}</span></button>{createPortal(<dialog><button data-architect-id="portal-action"><svg width="20" height="20"><circle cx="10" cy="10" r="9"/></svg></button></dialog>,document.body)}</>;}`,
 "vendor/fixture-label/package.json":'{"name":"fixture-label","version":"1.0.0","exports":{".":{"browser":"./format.mjs"}}}',"vendor/fixture-label/format.mjs":"export const format=value=>value.trim();",
 "src/data.json":'{"label":"Roll"}',"src/style.css":"button{height:72px;width:210px;color:rgb(90,20,140)}"};
 revise(files);
 const acquiredId=randomUUID();
 let sample="Library",archived=false,reads=0,probes=0;
 const source={kind:"web-static",entry:"index.html",provenance:{acquisition:"repository-v1"}};
 function readAcquired(a){
  const bytes=Buffer.from(`<!doctype html><html data-architect-ready="false"><body>
   <div aria-hidden="true"><svg width="90" height="90">
    <g data-architect-id="spinning"><rect x="1" y="1" width="14" height="8"/></g>
   </svg></div>
   <h1 data-architect-id="title">Opening…</h1>
   <script>
    document.querySelector("g").animate([{transform:"translateX(0px)"},{transform:"translateX(48px)"}],{duration:900,iterations:Infinity});
    setTimeout(()=>{
     document.querySelector("h1").textContent=localStorage.ran?"Stale storage":"${sample}";
     localStorage.ran="1";document.documentElement.dataset.architectReady="true";
    },240);
   </script></body></html>`);
  const hash=createHash("sha256").update(bytes).digest("hex");
  if(!a.path){
   probes++;
   return {id:acquiredId,revision:a.revision,manifest:source,rootHash:hash,items:[{path:"index.html",hash,size:bytes.length}],nextOffset:null};
  }
  reads++;return {hash,offset:a.offset,hex:bytes.toString("hex")};
 }
 const core={async call(method,a){
  if(method==="architecture.shared.prototype.source.resolve"&&a.reference.includes(acquiredId))return {status:"unresolved"};
  if(a?.id===acquiredId){
   if(method==="architecture.get")return {revision:a.revision,archived,model:{ui:{source}}};
   if(method==="architecture.revision")return {revision:a.revision,model:{ui:{source}}};
   if(method==="architecture.prototype.source.read")return readAcquired(a);
  }
  if(method==="prototype.source.cleaned")return {acknowledged:true};
  if(method==="architecture.get")return {revision,model:{ui:{source:manifest}}};
  if(method==="architecture.ui.quality_rules")return {rules:[]};
  assert.equal(method,"architecture.prototype.source.read");assert.equal(a.projectId,p);assert.ok(a.id===id||a.id===other);
  const items=tree.get(a.revision);if(!items)throw Error("Unknown revision");
  if(!a.path)return {id,revision:a.revision,manifest,items:[...items.values()].map(({bytes,...f})=>f),nextOffset:null};
  const f=items.get(a.path);return {id,revision:a.revision,hash:f.hash,size:f.size,offset:a.offset,hex:f.bytes.subarray(a.offset,a.offset+a.limit).toString("hex")};
 }};
 let rt,host,lab;
 const wait=async(fn,label)=>{const end=Date.now()+10000;while(Date.now()<end){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,45));}throw Error("Timed out: "+label);};
 async function exerciseBrowser(guest,inspect){
  const read=js=>guest.executeJavaScript(js),channel=guest.debugger;
  channel.attach("1.3");guest.setBackgroundThrottling(false);
  try{
   await read(`(()=>{
    const form=document.createElement("form");form.innerHTML='<select aria-label="Color"><option>Red</option><option>Green</option></select><button type="submit">Apply</button><output></output>';form.onsubmit=e=>{e.preventDefault();form.querySelector("output").value=form.querySelector("select").value;};document.body.append(form);
    const target=document.createElement("div");target.id="drop";target.style="position:absolute;left:300px;top:230px;width:120px;height:60px";target.ondragover=e=>e.preventDefault();target.ondrop=e=>{e.preventDefault();target.textContent=e.dataTransfer.getData("text/plain");};document.body.append(target);
    const sprite=document.createElement("div");sprite.id="sprite";document.body.append(sprite);const a=sprite.animate([{opacity:0},{opacity:1}],{duration:500,iterations:Infinity});a.currentTime=250;
    const c=document.createElement("canvas");const ctx=c.getContext("2d");ctx.fillStyle="#f00";ctx.fillRect(0,0,20,20);window.fixturePixel=Array.from(ctx.getImageData(1,1,1,1).data);
    const audio=document.createElement("button");audio.id="tone";audio.style="position:absolute;left:440px;top:300px";audio.textContent="Tone";audio.onclick=async()=>{if(!navigator.userActivation.isActive)return;const ctx=new AudioContext(),osc=ctx.createOscillator(),gain=ctx.createGain();gain.gain.value=0;osc.connect(gain);gain.connect(ctx.destination);await ctx.resume();osc.start();osc.stop(ctx.currentTime+.01);audio.dataset.state=ctx.state;osc.onended=()=>ctx.close();};document.body.append(audio);
    const button=document.createElement("button");button.dataset.architectId="row";button.dataset.architectInstance="one";button.style="position:absolute;left:500px;top:60px;transform:rotate(8deg)";button.innerHTML='<svg viewBox="0 0 20 20" width="20"><circle cx="10" cy="10" r="10"/></svg>';document.body.append(button);const second=button.cloneNode(true);second.dataset.architectInstance="two";second.style.top="165px";document.body.append(second);
   })()`);
   assert.deepEqual(await read("window.fixturePixel"),[255,0,0,255]);const time=await read("document.querySelector('#sprite').getAnimations()[0].currentTime");
   await wait(()=>read("document.querySelector('#sprite').getAnimations()[0].currentTime > "+time+ " + 10"),"live animation");
   const gl=await read(`(()=>{const gl=document.createElement('canvas').getContext('webgl',{preserveDrawingBuffer:true});if(!gl)return false;gl.clearColor(0,1,0,1);gl.clear(gl.COLOR_BUFFER_BIT);const p=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);return [...p];})()`);
   if(gl)assert.deepEqual(gl,[0,255,0,255]);console.log("Executable WebGL",gl?"verified green pixel":"context unavailable");
   async function key(key,code,vk){for(const type of ["keyDown","keyUp"])await channel.sendCommand("Input.dispatchKeyEvent",{type,key,code,windowsVirtualKeyCode:vk});}
   async function pointer(selector){return read("(()=>{const r=document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");}
   async function click(selector){const point=await pointer(selector);for(const type of ["mousePressed","mouseReleased"])await channel.sendCommand("Input.dispatchMouseEvent",{type,...point,button:"left",clickCount:1});}
   await read("document.querySelector('select').focus()");await key("ArrowDown","ArrowDown",40);await click("button[type=submit]");assert.equal(await read("document.querySelector('output').value"),"Green");
   const data={items:[{mimeType:"text/plain",data:"moved"}],dragOperationsMask:1};
   for(const type of ["dragEnter","dragOver","drop"])await channel.sendCommand("Input.dispatchDragEvent",{type,x:340,y:250,data});
   assert.equal(await read("document.querySelector('#drop').textContent"),"moved");
   await click("#tone");await wait(()=>read("document.querySelector('#tone').dataset.state==='running'"),"audio user activation");
   let point=await pointer('[data-architect-instance="two"] svg circle');assert.equal((await inspect(point)).instance,"two");
   await read("document.querySelector('[data-architect-instance=two]').dataset.architectInstance='one'");await assert.rejects(inspect(point),/unique instance/);
   await read("document.querySelector('dialog').showModal()");point=await pointer("dialog button svg");
   const hit=await inspect(point);assert.equal(hit.anchor,"portal-action");assert.equal(await read("document.querySelector('dialog').parentElement===document.body"),true);await read("document.querySelector('dialog').close()");
   console.log("Executable browser features PASS animated frames, Canvas, SVG/portal, transformed identities, dropdown, submit, drag/drop, silent audio");
  }finally{if(!guest.isDestroyed()&&channel.isAttached())channel.detach();}
 }
 async function exerciseIsolation(guest,read){
  const built=await rt.build({projectId:p,id:other,revision});
  await host.webContents.executeJavaScript(`((a)=>{const g=document.createElement("webview");g.id="second-guest";g.partition=a.partition;g.src=a.src;document.body.appendChild(g);})(`+JSON.stringify(built)+")");
  const second=await wait(()=>[...rt.guests.values()].find(g=>g.wc.id!==guest.id)?.wc,"second guest");
  await wait(()=>second.executeJavaScript("document.querySelector('button')?.innerText").catch(()=>null),"second source");
  assert.notEqual(second.getOSProcessId(),guest.getOSProcessId());
  assert.equal(await second.executeJavaScript("localStorage.getItem('roll')"),null);await second.executeJavaScript("localStorage.setItem('roll','second')");
  assert.equal(await read("localStorage.getItem('roll')"),"yes");
  await assert.rejects(rt.inspect({projectId:p,id:other,guestId:guest.id,x:5,y:5}),/outside project/);
  await assert.rejects(rt.inspect({projectId:randomUUID(),id,guestId:guest.id,x:5,y:5}),/Select the prototype project/);
  const crashed=new Promise(resolve=>second.once("render-process-gone",resolve));second.forcefullyCrashRenderer();await crashed;
  assert.equal(await read("document.querySelector('button').innerText"),"Cast 0");
  assert.ok(notices.some(e=>e.type==="error"&&e.data.guestId===second.id));
  await host.webContents.executeJavaScript("document.querySelector('#second-guest').reload()");
  await wait(()=>second.executeJavaScript("document.querySelector('button')?.innerText").catch(()=>null),"recovered guest");
  assert.equal(await second.executeJavaScript("localStorage.getItem('roll')"),"second");
  await rt.purge(p,other);await host.webContents.executeJavaScript("document.querySelector('#second-guest')?.remove()");
  console.log("Executable scope isolation PASS separate renderer processes and storage, scope denials, crash containment and recovery");
 }
 async function exerciseAcquiredBuild(){
  const capture=(rev="1")=>lab.call("ui.source_preview",{id:acquiredId,revision:rev,operation:"capture",
   theme:"dark",viewport:"850x580",element:{anchor:"title"}});
  const first=await capture();
  assert.equal(first.conditions.readiness.status,"settled",first.conditions.readiness.reason);
  assert.equal(first.element.text,"Library");assert.equal(reads,1);
  const compiled=lab.acquiredBuild.source,priorProbes=probes;
  const second=await capture();
  assert.equal(second.element.text,"Library");assert.equal(second.conditions.readiness.status,"settled");
  assert.equal(reads,1);assert.ok(probes>priorProbes);assert.equal(lab.acquiredBuild.source,compiled);
  assert.equal(rt.qualityMounts.size,0);
  assert.equal((await capture("2")).element.text,"Library");assert.equal(reads,2);
  sample="Updated";
  assert.equal((await capture("2")).element.text,"Updated");assert.equal(reads,3);
  archived=true;await assert.rejects(capture("2"),/unavailable/);
  assert.equal(rt.qualityMounts.size,0);assert.equal(lab.acquiredBuild,undefined);
  archived=false;await capture("2");
  assert.ok(lab.acquiredBuild);
  lab.dispose();assert.equal(lab.acquiredBuild,undefined);
  lab=new VisualLab({core,projectId:p,temp:app.getPath("temp"),architectureShared:true,architectureWrite:false,isActive:()=>true});
  console.log("Executable acquisition PASS async readiness, decorative SVG, scoped build reuse, fresh storage, revision, root and archive checks");
 }
 async function exerciseCancellation(){
  const capture=()=>lab.call("ui.source_preview",{id,revision,operation:"capture",theme:"light",viewport:"850x580"});
  for(const revoke of [false,true]){
   const pending=capture();const rejected=assert.rejects(pending,/cancel|revok|stopp|supersed/i);
   const live=await lab.call("ui.list",{});assert.deepEqual(live.sourcePreview,{id,revision,operation:"capture"});
   if(revoke)lab.dispose();else assert.equal((await lab.call("ui.cancel",{})).cancelled,true);
   await rejected;assert.equal(rt.qualityBusy,false);assert.equal(rt.qualityMounts.size,0);
   if(revoke)await assert.rejects(lab.call("ui.list",{}),/revoked/);
   else assert.equal((await lab.call("ui.list",{})).sourcePreview,undefined);
  }
  console.log("Executable capture lifecycle PASS scoped live job, cancellation, revocation and cleanup");
 }
 app.whenReady().then(async()=>{
  rt=new PrototypeRuntime({core,selected:()=>selected,notify:(type,data)=>notices.push({type,data})});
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
  await wait(()=>read(`document.fonts.load('400 24px "Space Grotesk"', 'Roll').then(faces=>faces.some(face=>face.status==="loaded"))`),"bundled font imported from TSX");
  assert.equal(await read("typeof require+','+typeof process+','+typeof window.architect"),"undefined,undefined,undefined");
  assert.equal(await read("fetch('https://unavailable.invalid/').then(()=>true,()=>false)"),false);
  assert.equal(await read("fetch('http://127.0.0.1:9/').then(()=>true,()=>false)"),false);
  assert.equal(await read("navigator.clipboard.readText().then(()=>true,()=>false)"),false);
  assert.equal(await read("document.permissionsPolicy?.allowsFeature('clipboard-write')??document.featurePolicy?.allowsFeature('clipboard-write')"),false);
  const overlay=await host.webContents.executeJavaScript("document.elementFromPoint(10,10)?.id");assert.equal(overlay,"bar");
  await exerciseBrowser(guest,point=>rt.inspect({projectId:p,id,guestId:guest.id,...point}));
  const hit=await rt.inspect({projectId:p,id,guestId:guest.id,x:80,y:26});assert.equal(hit.anchor,"roll");assert.equal(hit.revision,"1");
  await read("(()=>{const c=document.createElement('canvas');c.width=200;c.height=100;c.style='position:absolute;left:300px;top:50px;width:100px;height:50px';c.dataset.architectId='scene';c.dataset.architectObjects=JSON.stringify([{anchor:'piece',instance:'blue',x:10,y:10,width:60,height:60}]);document.body.append(c);})()");
  const logical=await rt.inspect({projectId:p,id,guestId:guest.id,x:310,y:60});assert.equal(logical.anchor,"piece");assert.equal(logical.instance,"blue");
  assert.equal((await rt.inspect({projectId:p,id,guestId:guest.id,x:394,y:95})).anchor,"scene");
  await read("document.querySelector('button').click()");assert.equal(await read("localStorage.getItem('roll')"),"yes");
  revision="2";revise({...files,"src/Dice.tsx":"export function Dice( { bad syntax !"});await assert.rejects(load(),/Dice.tsx:/);
  assert.equal(await read("document.querySelector('button').innerText"),"Roll 1");
  revision="3";revise({...files,"src/data.json":'{"label":"Cast"}'});await load();await wait(()=>read("document.querySelector('button')?.innerText==='Cast 0'").catch(()=>false),"corrected output");
  assert.equal(await read("localStorage.getItem('roll')"),"yes");
  await read("document.querySelector('button').click();window.ephemeralToken='present';history.pushState({active:true},'', '/projects/active?sort=recent#item')");
  const r4={...files,"src/data.json":'{"label":"Cast"}',"src/style.css":"button{height:72px;width:210px;color:rgb(10,40,90)}"};
  revision="4";revise(r4);await rt.build({projectId:p,id,revision});
  const advance=()=>rt.surface({projectId:p,id,revision,guestId:guest.id,action:"advance"});
  assert.equal((await advance()).applied,true);
  assert.deepEqual(await read("[window.ephemeralToken,document.querySelector('button').innerText,getComputedStyle(document.querySelector('button')).color,location.pathname,location.search]"),["present","Cast 1","rgb(10, 40, 90)","/projects/active","?sort=recent"]);
  assert.equal((await rt.inspect({projectId:p,id,guestId:guest.id,x:80,y:26})).revision,revision);
  revision="5";revise({...r4,"src/main.tsx":r4["src/main.tsx"]+"\n// updated program"});await rt.build({projectId:p,id,revision});const priorState=await advance();
  assert.equal(priorState.applied,undefined);assert.equal(priorState.hash,"#item");await load();
  await wait(()=>read("document.querySelector('button')?.innerText==='Cast 0'").catch(()=>false),"new program mounted");
  await rt.surface({projectId:p,id,guestId:guest.id,action:"restore",state:priorState});
  assert.deepEqual(await read("[location.pathname,location.search,location.hash,localStorage.getItem('roll')]"),["/projects/active","?sort=recent","#item","yes"]);
  console.log("Executable live presentation PASS CSS-only source revision retained in-memory React state; compatible JS revision restored pathname, query and hash");
  lab=new VisualLab({core,projectId:p,temp:app.getPath("temp"),architectureShared:true,architectureWrite:false,isActive:()=>true});
  console.log("Executable fixture starting quality journey");const evidence=await lab.call("ui.source_preview",{id,revision,operation:"journey",journey:"keyboard-navigation",theme:"light",viewport:"850x580"});
  assert.equal(evidence.revision,revision);assert.equal(evidence.imageSize.width,850);assert.ok(evidence.interactions.length);assert.equal((await lab.call("ui.inspect",{id:evidence.id,view:"summary"})).context.adapter,"executable-prototype");
  const shot=await lab.call("ui.screenshot",{id:evidence.id});assert.ok(shot.imageBase64.startsWith("iVBOR"));
  await exerciseAcquiredBuild();await exerciseCancellation();assert.equal(lab.acquiredBuild,undefined);
  await exerciseIsolation(guest,read);
  const oldGuestId=guest.id;console.log("Executable fixture purging browser state");await rt.purge(p,id);assert.equal(rt.live.size,0);
  await host.webContents.executeJavaScript("document.querySelector('webview')?.remove()");await load();
  const replacement=await wait(()=>[...rt.guests.values()].find(g=>!g.wc.isDestroyed()&&g.wc.id!==oldGuestId)?.wc,"replacement guest");await wait(()=>replacement.executeJavaScript("document.querySelector('button')?.innerText").catch(()=>null),"fresh guest");assert.equal(await replacement.executeJavaScript("localStorage.getItem('roll')"),null);
  console.log("EXECUTABLE_RUNTIME PASS React/TSX, CSS, JSON, isolation, DOM picking, overlay, last-good, revision, quality and screenshot");
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);}).finally(()=>{lab?.dispose();rt?.dispose();if(host&&!host.isDestroyed())host.destroy();});
}
