// Run with Electron in a separate background desktop only.
const {app,BrowserWindow}=require("electron");
const fs=require("node:fs"),path=require("node:path"),http=require("node:http");
const assert=require("node:assert/strict");
const {RuntimeBrowser}=require("../apps/desktop/runtime-browser.cjs");
if(process.env.ARCHITECT_TEST_WINDOW_MODE!=="background")throw Error("Background test mode required");
const data=fs.mkdtempSync(path.join(process.env.RUNNER_TEMP||require("node:os").tmpdir(),"runtime-browser-"));
for(const name of ["userData","sessionData","crashDumps","logs"])app.setPath(name,data);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-gpu");
const html='<!doctype html><html lang="en"><title>Counter</title><body style="background:white"><h1 id="output" data-architect-component="component.heading" data-architect-source="src/ui.tsx:31:5">Zero</h1><input id="name" aria-label="Name"><button id="inc">Count</button><button id="api">Query</button><div id="result" style="color:#ddd">none</div><img><div id="clip" data-architect-source="../unsafe" style="position:fixed;left:-10px;top:200px;width:50px;height:20px;background:#224"></div><script>'+
 'window.bootTicket=location.hash;setTimeout(()=>{window.delayedTicket=location.hash;history.replaceState(null,"",location.pathname)},120);let n=0; const el=id=>document.getElementById(id); el("inc").onclick=()=>{el("output").innerText="Count "+(++n);localStorage.setItem("n",""+n)};'+
 'el("api").onclick=async()=>{try{el("result").textContent=await (await fetch("/api?token=private")).text()}catch{el("result").textContent="offline"}};'+
 'console.log("Auth token=private");</script></body></html>';
const server=http.createServer((req,res)=>{
 if(req.url==="/lab"){
  res.writeHead(302,{Location:"/#ticket=redirect-once","Set-Cookie":"sid=server-cookie; HttpOnly; Path=/"}).end();return;
 }
 if(req.url==="/signed"){res.end(req.headers.cookie||"guest");return;}
 if(req.url.startsWith("/api")){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({kind:"product",password:"secret-value"}));return;}
 res.writeHead(200,{"content-type":"text/html"});res.end(html);
});
app.whenReady().then(async()=>{
 let win,a,b,native,code=1;
 const timer=setTimeout(()=>{console.error("Runtime test timed out");app.exit(1);},38000);
 try{
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const url="http://127.0.0.1:"+server.address().port;
  const logs=[];
  win=new BrowserWindow({show:false,skipTaskbar:true,focusable:false,width:1050,height:850});
  await win.loadURL("about:blank");
  const make=id=>new RuntimeBrowser({win,urls:[url],id,log:(type,msg)=>logs.push([type,msg])});
  a=make("one");b=make("two");
  assert.equal(a.authStatus().active,false);
  await a.start({url,width:640,height:480,theme:"dark",locale:"it-IT",payloads:true,seed:{local:{test:"1"}}});
  await b.start({url,width:640,height:480});
  assert.equal(b.wc.isOffscreen(),true);
  const act=(type,selector,args={})=>a.call("interact",{type,selector,...args});
  await assert.rejects(a.call("navigate",{url:"http://127.0.0.1:1"}),/Unapproved/);
  assert.equal(await a.wc.executeJavaScript("typeof process+typeof require"),"undefinedundefined");
  assert.equal(await a.wc.executeJavaScript('fetch("http://127.0.0.1:1/").then(()=>true,()=>false)'),false);
  assert.equal((await a.call("state")).theme,"dark");
  assert.equal((await a.call("state")).locale,"it-IT");
  assert.deepEqual((await a.call("storage")).local,["test"]);
  assert.deepEqual((await b.call("storage")).local,[]);
  a.bounds(null);
  await act("wait","#inc");await act("wait",undefined,{ms:200});
  const ref=await a.call("capture");
  assert.equal(ref.width,640);assert.equal(ref.height,480);
  assert.equal((await a.call("compare",{hex:ref.hex})).changed,0);
  assert((await a.call("inspect",{selector:"#output"})).styles.fontSize);
  assert.equal((await a.call("inspect",{selector:"#output"})).componentKey,"component.heading");
  assert.deepEqual((await a.call("inspect",{selector:"#output"})).source,{path:"src/ui.tsx",line:31,column:5});
  assert.equal((await a.call("inspect",{selector:"#clip"})).source,undefined);
  const selector="#clip",clip=await a.call("capture",{selector});
  assert.equal(clip.width,40);assert.equal(clip.height,20);
  assert.equal((await a.call("reference",{selector,hex:ref.hex})).hex,clip.hex);
  await assert.rejects(a.call("capture",{selector:"#missing"}),/not found/);
  assert((await a.call("accessibility")).issues.some(v=>v.rule==="text-contrast"));
  await act("click","#inc");
  await act("assert","#output",{text:"Count 1"});
  assert.equal((await b.call("inspect",{selector:"#output"})).text,"Zero");
  await act("wait",undefined,{ms:100});
  assert((await a.call("compare",{hex:ref.hex,mode:"overlay"})).changed>0);
  assert.equal((await a.call("compare",{selector,hex:ref.hex})).changed,0);
  assert.equal((await a.call("compare",{selector,hex:clip.hex})).changed,0);
  await a.wc.executeJavaScript('document.querySelector("#clip").style.background="red";console.error("Example fault");{const end=performance.now()+130;while(performance.now()<end){}}');
  await act("wait",undefined,{ms:100});
  assert((await a.call("compare",{selector,hex:clip.hex,referenceScope:"component"})).changed>0);
  const telemetry=await a.call("telemetry");
  assert(telemetry.vitals.ttfbMs!=null);
  assert(telemetry.longTasks.count>0&&telemetry.longTasks.maxMs>=100);
  assert(telemetry.errors.some(row=>row.message.includes("Example fault")));
  assert(telemetry.warnings.length);
  await act("fill","#name",{value:"Type"});
  await assert.rejects(act("assert","#missing",{ms:50}),/not matched/);
  await a.call("record");
  // Target only the isolated guest, no Windows input or focus manipulation.
  const rect=(await a.call("inspect",{selector:"#inc"})).rect;
  for(const type of ["mousePressed","mouseReleased"])await a.cdp("Input.dispatchMouseEvent",{type,x:rect.x+10,y:rect.y+10,button:"left",clickCount:1});
  await act("assert","#output",{text:"Count 2"});
  const recorded=await a.call("record",{enabled:false});
  assert(recorded.steps.some(i=>i.type==="click"));
  await a.call("replay",recorded);
  await act("assert","#output",{text:"Count 3"});
  await act("click","#api");
  await act("wait","#result",{text:"product"});
  await act("wait",undefined,{ms:100});
  assert(!JSON.stringify(await a.call("network")).includes("product"));
  const preview=JSON.stringify(await a.call("network",{payloads:true}));
  assert(preview.includes("product"));assert(!preview.includes("secret-value")&&!preview.includes("private"));
  await a.call("simulate",{latency:50,cpu:2,loss:0,mocks:[{path:"/api",status:409,body:"mocked"}]});
  await act("click","#api");await act("wait","#result",{text:"mocked"});
  await a.call("simulate",{offline:true,mocks:[]});
  await act("click","#api");await act("wait","#result",{text:"offline"});
  await a.call("simulate",{offline:false,locale:"en-US",theme:"light",dpi:1.5,width:500,height:300});
  assert.equal((await a.call("state")).width,500);
  assert.equal((await a.call("state")).dpi,1.5);
  assert.equal((await a.call("state")).locale,"en-US");
  const hi=await a.call("capture"),scaled=await a.call("capture",{selector});
  assert.equal(scaled.width,hi.width*40/500);
  assert.equal(scaled.height,hi.height*20/300);
  assert.equal((await a.call("reference",{selector,hex:hi.hex})).hex,scaled.hex);
  assert((await a.call("metrics")).nodes>0);
  assert((await a.call("profile",{ms:150})).samples>0);
  a.bounds(null);
  await a.call("reset");
  assert.deepEqual((await a.call("storage")).local,["test"]);
  await act("assert","#output",{text:"Zero"});
  assert((await a.call("capture")).hex.length>100);
  assert(!JSON.stringify(logs).includes("private"));
  const signed=client=>client.wc.executeJavaScript('fetch("/signed").then(r=>r.text())');
  await b.wc.executeJavaScript('document.body.style.height="1500px";document.querySelector("#output").style.cssText="position:absolute;top:800px"');
  await b.call("interact",{type:"scroll",y:690});
  const scrolled=await b.call("capture");
  assert.equal((await b.call("compare",{selector:"#output",hex:scrolled.hex})).changed,0);
  const login=await a.setAuth({cookies:[{name:"sid",value:"test-login"}],ttlSeconds:60});
  assert(login.active&&Date.parse(login.expiresAt)>Date.now());
  assert.equal(await signed(a),"sid=test-login");
  assert.equal(await signed(b),"guest");
  assert.equal(await a.wc.executeJavaScript("document.cookie"),"");
  await a.wc.executeJavaScript('document.querySelector("#output").innerText="test-login";console.log("test-login")');
  assert.equal((await a.call("inspect",{selector:"#output"})).text,"[redacted]");
  await assert.rejects(a.call("capture"),/Capture blocked/);
  await a.clearAuth();
  assert.equal(a.authStatus().active,false);
  assert.equal(a.wc.getURL(),"about:blank");
  assert.deepEqual(await a.session.cookies.get({}),[]);
  await a.setAuth({ticket:"test-ticket"});
  assert.equal(await a.wc.executeJavaScript("window.bootTicket"),"#ticket=test-ticket");
  assert(!a.wc.getURL().includes("#"));
  await a.call("reload");
  assert.equal(await a.wc.executeJavaScript("window.bootTicket"),"");
  assert(!a.wc.getURL().includes("#"));
  await b.close();b=make("redirect");
  await b.start({url:url+"/lab",width:640,height:480,auth:{ttlSeconds:90}});
  assert.equal(await signed(b),"sid=server-cookie");
  assert.equal(b.authStatus().active,true);
  assert.equal(await b.wc.executeJavaScript("window.bootTicket"),"#ticket=redirect-once");
  assert.equal(await b.wc.executeJavaScript("window.delayedTicket"),"#ticket=redirect-once");
  assert(!b.wc.getURL().includes("#"));
  await b.wc.executeJavaScript('console.log("server-cookie redirect-once")');
  assert(!/test-login|test-ticket|redirect-once|server-cookie/.test(JSON.stringify([logs,await b.call("network",{payloads:true})])));
  await b.clearAuth();
  assert.deepEqual(await b.session.cookies.get({}),[]);
  console.log("PASS selector clipping, source locations, telemetry, temporary login and redaction");
  // The quiet launcher verifies a private desktop before creating this process.
  // Never present even a non-activating fixture on the user's actual desktop.
  if(/^CodexTest-[a-f0-9]{32}$/.test(process.env.CODEX_TEST_DESKTOP||"")){
   win.showInactive();
   assert(!win.isFocused());
   native=make("native");
   await native.start({url,width:640,height:480});
   assert.equal(native.wc.isOffscreen(),false);
   const rect={x:20,y:25,width:480,height:350};
   native.bounds(rect);
   await native.call("interact",{type:"wait",ms:300});
   const first=await native.call("capture");
   assert.equal(first.width,640);
   assert.equal((await native.call("compare",{hex:first.hex})).changed,0);
   await native.call("interact",{type:"click",selector:"#inc"});
   await native.call("interact",{type:"assert",selector:"#output",text:"Count 1"});
   assert((await native.call("compare",{hex:first.hex})).changed>0);
   const expected=await native.call("capture");
   native.bounds(null);
   assert.equal((await native.call("capture")).width,640);
   assert.equal((await native.call("compare",{hex:expected.hex,selector:"#clip"})).changed,0);
   native.bounds(rect);
   assert.equal((await native.call("capture")).width,640);
   assert(!win.isFocused());
   console.log("PASS native guest attached, detached, reattached and captured");
  }
  console.log("PASS isolated Electron clients, seed/reset, diagnostics, mocks, simulation, scoped input, recording, replay and image comparison");
  code=0;
 }catch(e){console.error(e.stack);}
 finally{
  clearTimeout(timer);
  await native?.close();await a?.close();await b?.close();
  win?.destroy();server.closeAllConnections();server.close();
  app.exit(code);
 }
});
app.on("quit",()=>{try{fs.rmSync(data,{recursive:true,force:true});}catch{}});
