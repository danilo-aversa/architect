// Exercise a real, installed Shell in the same CSS viewport as Architect.
// Device scale is emulated via Chromium; this is independent of the OS monitor.
import assert from "node:assert/strict";
import {mkdir, writeFile, readFile} from "node:fs/promises";
import {join} from "node:path";
import {createRequire} from "node:module";
import comparison from "../apps/desktop/ux-visual-comparison.cjs";
const {PNG}=createRequire(import.meta.url)("playwright-core/lib/utilsBundle");
import desktopTest from "./desktop-test.cjs";

function measureChrome(){
 const get=selector=>{
  const e=document.querySelector(selector);if(!e)throw Error("Missing "+selector);
  const r=e.getBoundingClientRect(),s=getComputedStyle(e);
  return {x:r.x,y:r.y,w:r.width,h:r.height,font:s.fontSize,color:s.color,background:s.backgroundColor};
 };
 return {viewport:[innerWidth,innerHeight],dpi:devicePixelRatio,theme:document.querySelector(".wb-shell").dataset.wbTheme,
  top:get("header.top"),brand:get(".brand"),selector:get('button[aria-label="Select project"]'),sidebar:get(".sidebar"),footer:get("footer.status")};
}
export async function verifyPresentation({app,page,id,artifactDir}){
 await mkdir(artifactDir,{recursive:true});
 const viewer=page.getByLabel("Design presentation",{exact:true}),toolbar=viewer.getByRole("toolbar");
 const guestId=await viewer.locator("webview").evaluate(e=>e.getWebContentsId());
 const guest=async expression=>app.evaluate(async({webContents},{guestId,expression})=>webContents.fromId(guestId).executeJavaScript(expression),{guestId,expression});
 const record=()=>guest("("+measureChrome.toString()+")()");
 const cdp=await page.context().newCDPSession(page);
 const original=await page.evaluate(()=>document.querySelector(".wb-shell").dataset.wbTheme);
 const originalGuest=await guest("localStorage.getItem('theme')");
 const toggle=async name=>{await viewer.evaluate(root=>root.dispatchEvent(new PointerEvent("pointermove",{bubbles:true})));const b=viewer.getByRole("button",{name,exact:true});try{await b.focus({timeout:2000});}catch(error){throw Error(String(error)+" "+JSON.stringify(await viewer.evaluate(root=>({fullscreen:document.fullscreenElement?.id,buttons:[...root.querySelectorAll("button")].map(b=>b.ariaLabel),visible:root.getBoundingClientRect().toJSON()}))));}await b.click();};
 const twoPaints=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
 const screenshot=async (name,guestImage=false)=>{
  if(guestImage){const png=await app.evaluate(async({webContents},g)=>(await webContents.fromId(g).capturePage(undefined,{stayHidden:true})).toPNG().toString("base64"),guestId);await writeFile(join(artifactDir,name+".png"),Buffer.from(png,"base64"));}
  else await desktopTest.captureDesktopPage(app,page,{path:join(artifactDir,name+".png")});
 };
 // The fixtures have identical names, state and chrome. Compare independently measured rectangles, tokens and content pixels.
 const conditions=[[850,580,1,"dark"],[1320,850,1,"dark"],[1920,1080,1.25,"light"],[2560,1440,1.5,"light"]];
 const evidence=[];
 try{
  await page.waitForFunction(()=>!!document.fullscreenElement);
  for(const [width,height,deviceScaleFactor,theme] of conditions){
   if(await page.evaluate(()=>!!document.fullscreenElement)){await toggle("Exit fullscreen");await page.waitForFunction(()=>!document.fullscreenElement); }
   await cdp.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor,mobile:false});
   await page.evaluate(t=>{localStorage.setItem("architect-theme",t);dispatchEvent(new StorageEvent("storage",{key:"architect-theme",newValue:t}));},theme);
   if(await guest("document.querySelector('.wb-shell').dataset.wbTheme")!==theme){
    await guest("location.hash='settings'");await guest("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
    await guest("document.querySelector('input[type=checkbox]').click();location.hash='overview'");
   }
   await page.evaluate(twoPaints);
   const native=await page.evaluate(measureChrome),tag=theme+"-"+width+"-"+deviceScaleFactor;
   await screenshot(tag+"-native");
   await toggle("Fullscreen");await page.waitForFunction(()=>!!document.fullscreenElement);
   // Guest's CSS size must follow the actual host surface; never impose a guest width/height.
   const guestScale=await app.evaluate(async({webContents},{guestId,deviceScaleFactor})=>{
    const child=webContents.fromId(guestId);if(!child.debugger.isAttached())child.debugger.attach("1.3");
    await child.debugger.sendCommand("Emulation.setDeviceMetricsOverride",{width:0,height:0,deviceScaleFactor,mobile:false});return child.getZoomFactor();
   },{guestId,deviceScaleFactor});assert.equal(guestScale,1);
   await page.evaluate(twoPaints);await guest("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
   const live=await record();assert.deepEqual(live.viewport,[width,height],tag+" guest viewport");
   assert.equal(live.theme,native.theme);assert.equal(live.dpi,deviceScaleFactor);assert.equal(native.dpi,deviceScaleFactor);
   for(const name of ["top","brand","selector","sidebar","footer"]){
    for(const k of ["x","y","w","h"])assert.ok(Math.abs(native[name][k]-live[name][k])<=1,JSON.stringify({tag,name,k,native:native[name],live:live[name]}));
    for(const k of ["font","color","background"])assert.equal(live[name][k],native[name][k],tag+" "+name+" "+k);
   }
   await screenshot(tag+"-prototype",true);
   const [a,b]=await Promise.all(["native","prototype"].map(async suffix=>PNG.sync.read(await readFile(join(artifactDir,tag+"-"+suffix+".png")))));
   assert.deepEqual([a.width,a.height],[b.width,b.height]);
   const pixels={};
   for(const name of ["brand","selector"]){
    const rect=native[name],sx=a.width/width,sy=a.height/height;
    const region={x:Math.ceil(rect.x*sx),y:Math.ceil(rect.y*sy),width:Math.floor(rect.w*sx)-1,height:Math.floor(rect.h*sy)-1};
    for(const shot of [a,b]){
     const colors=new Set();
     for(let y=region.y;y<region.y+region.height;y++)for(let x=region.x;x<region.x+region.width;x++)colors.add(shot.data.readUInt32BE((y*shot.width+x)*4));
     assert.ok(colors.size>8,tag+" "+name+" capture must show the control against its background");
    }
    const result=comparison.comparePixels(a.data,b.data,a.width,a.height,{region});
    assert.ok(result.ratio<.01,tag+" "+name+" "+JSON.stringify(result));pixels[name]=result.ratio;
   }
   evidence.push({tag,native,live,pixels});
  }
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  await app.evaluate(async({webContents},g)=>{const dbg=webContents.fromId(g).debugger;await dbg.sendCommand("Emulation.clearDeviceMetricsOverride");},guestId);
  await page.evaluate(twoPaints);
  const grip=toolbar.getByRole("button",{name:"Move toolbar",exact:true});
  await grip.focus();await page.evaluate(twoPaints);await grip.hover();const start=await grip.boundingBox();const before=await viewer.locator("webview").boundingBox();
  await page.mouse.move(start.x+8,start.y+8);await page.mouse.down();await page.mouse.move(90,90,{steps:5});await page.mouse.up();
  await page.waitForFunction(x=>Math.abs(document.querySelector(".prototype-grip").getBoundingClientRect().x-x)>20,start.x,{timeout:3500}).catch(async e=>{throw Error("Toolbar drag failed "+JSON.stringify({start,after:await grip.boundingBox(),before,focus:await toolbar.evaluate(el=>[document.activeElement?.outerHTML.slice(0,120),el.outerHTML.slice(0,330)])})+" "+e);});
  assert.deepEqual(await viewer.locator("webview").boundingBox(),before);
  await grip.focus();await page.keyboard.press("Home");await page.evaluate(()=>document.activeElement?.blur());
  await page.mouse.move(220,175);await page.waitForFunction(()=>getComputedStyle(document.querySelector(".design-viewer-tools")).pointerEvents==="none",{},{timeout:6500}).catch(async e=>{throw Error("Toolbar did not fade: "+JSON.stringify(await toolbar.evaluate(el=>({awake:el.dataset.awake,hover:el.matches(":hover"),focus:el.matches(":focus-within"),active:document.activeElement?.outerHTML.slice(0,120),pointer:getComputedStyle(el).pointerEvents,rect:el.getBoundingClientRect().toJSON(),message:el.parentElement?.querySelector("[role=alert]")?.textContent})))+" "+e);});
  // True guest input must reveal the host overlay again without taking a click.
  await page.mouse.move(228,185,{steps:3});await page.waitForFunction(()=>getComputedStyle(document.querySelector(".design-viewer-tools")).pointerEvents!=="none");
  const info=toolbar.getByRole("button",{name:"Information",exact:true});await info.click();await viewer.getByLabel("Design information").waitFor();
  await page.waitForTimeout(2400);assert.equal(await toolbar.evaluate(e=>getComputedStyle(e).pointerEvents),"auto");await info.click();
  await writeFile(join(artifactDir,"shell-geometry.json"),JSON.stringify({id,conditions:evidence},null,2));
 }finally{
  await cdp.send("Emulation.clearDeviceMetricsOverride").catch(()=>{});await cdp.detach();
  await app.evaluate(async({webContents},id)=>{const dbg=webContents.fromId(id)?.debugger;if(dbg?.isAttached()){await dbg.sendCommand("Emulation.clearDeviceMetricsOverride");dbg.detach();}},guestId).catch(()=>{});
  await page.evaluate(t=>{localStorage.setItem("architect-theme",t);dispatchEvent(new StorageEvent("storage",{key:"architect-theme",newValue:t}));},original);
  const restored=originalGuest==="light"?"light":"dark";
  if(await guest("document.querySelector('.wb-shell').dataset.wbTheme")!==restored){await guest("location.hash='settings'");await guest("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");await guest("document.querySelector('input[type=checkbox]').click();location.hash='overview'");}
 }
 console.log("SOURCE_SHELL_PARITY PASS",JSON.stringify(evidence.map(e=>e.tag)));
}
