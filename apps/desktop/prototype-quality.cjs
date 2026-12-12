// Source captures reuse the same DOM inspection, rule interpreter, screenshot
// comparison and grant-local capture store as the fixture Lab.
const {app,session,BrowserWindow,nativeImage}=require("electron");
const {randomUUID,createHash}=require("node:crypto");
const {getRuntime,safePrefs,inspectWorld,timed,originFor}=require("./prototype-runtime.cjs");
const {inspectionExpression}=require("./ux-quality-observations.cjs");
const {normalizeFinding}=require("./ux-dom.cjs");
const {targetsFor,reportQuality}=require("./ux-quality.cjs");
const {runJourney}=require("./ux-quality-journeys.cjs");
const {previewOptions,inspectTarget,runSteps,recordInGuest}=require("./lab-source-interactions.cjs");

// Let initial layout and short transitions complete before recording evidence.
// Long-running effects belong to the prototype and must remain interactive.
async function settleAcquisition(){
 const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
 const root=document.documentElement;
 const deadline=performance.now()+1500;
 while(root.hasAttribute("data-architect-navigating")&&performance.now()<deadline)await frame();
 if(root.hasAttribute("data-architect-navigating"))throw Error("The generated scenario did not reach its target");
 await frame();await frame();
 await document.fonts.ready;
 const transitions=document.getAnimations().filter(a=>
  (a.playState==="running"||a.pending)&&a.effect?.getComputedTiming().endTime<=1000);
 if(transitions.length){
  await Promise.race([Promise.allSettled(transitions.map(a=>a.finished)),new Promise(r=>setTimeout(r,1000))]);
  await frame();await frame();
 }
 return true;
}

async function sourcePreview(lab,a,{sizes,themes,meta,capacity}){
 lab.ensure();if(!lab.architectureShared)throw Error("Architecture read sharing is required for executable prototypes");
 const rt=getRuntime(lab.core);
 if(!rt)throw Error("Prototype runtime is unavailable");
 if(lab.running||lab.job?.status==="running"||rt.qualityBusy)throw Error("Visual capture already running");
 const q={id:a.id,projectId:lab.projectId,revision:a.revision},origin=originFor(q.projectId,q.id);
 if(!["status","capture","inspect","journey"].includes(a.operation))throw Error("Unknown prototype preview operation");
 const theme=a.theme??"light",viewport=a.viewport??"1320x850",options=previewOptions(a);
 if(a.operation==="status"&&(options.state||options.inspect))throw Error("Preview state and element inspection require a capture");
 if(a.operation==="journey"&&options.steps.length)throw Error("Choose a named journey or explicit interaction steps, not both");
 if(!themes.includes(theme)||!sizes.includes(viewport))throw Error("Unsupported capture theme or viewport");
 if(a.operation==="journey"&&a.journey!=="keyboard-navigation")throw Error("Supported source journey: keyboard-navigation");
 const [width,height]=viewport.split("x").map(Number),mounts=rt.qualityMounts??=new Map();
 if(!rt.qualitySession){rt.qualitySession=session.fromPartition("architect-source-quality",{cache:false});rt.configureSession(rt.qualitySession,mounts);}
 const ses=rt.qualitySession,abort=new AbortController();let win;
 const check=()=>{lab.ensure();if(abort.signal.aborted)throw Error("Prototype capture cancelled");};
 const stop=()=>{abort.abort();if(win&&!win.isDestroyed())win.destroy();};
 rt.qualityBusy=true;lab.running=true;lab.stopSource=stop;lab.sourcePreview={id:q.id,revision:q.revision,operation:a.operation};
 let stage="build";
 const work=async()=>{
  const dep=await rt.build(q,{mounts,partition:"architect-source-quality",check,signal:abort.signal});check();
  if(a.operation==="status")return {id:q.id,revision:q.revision,state:"built",toolchain:dep.toolchain,entry:dep.entry};
  stage="clear storage";await ses.clearStorageData();check();
  win=new BrowserWindow({width,height,useContentSize:true,frame:false,show:false,skipTaskbar:true,focusable:false,paintWhenInitiallyHidden:true,webPreferences:{...safePrefs,session:ses,backgroundThrottling:false,spellcheck:false,offscreen:{deviceScaleFactor:1}}});
  lab.window=win;const wc=win.webContents;rt.protect(wc,mounts);
  let error="";wc.on("console-message",details=>{if(details.level==="error")error=String(details.message).slice(0,500);});
  const url=new URL(dep.src);for(const [key,value] of options.parameters)url.searchParams.set("architect."+key,value);
  const acquired=mounts.get(origin).revisions.get(q.revision).manifest.provenance?.acquisition==="repository-v1";
  if(acquired&&!url.searchParams.has("architect.theme"))url.searchParams.set("architect.theme",theme);
  // Match scripts that sample CSS media queries only once during application startup.
  stage="initialize renderer";await win.loadURL("about:blank");check();
  stage="viewport emulation";
  const channel=wc.debugger;channel.attach("1.3");
  await channel.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme}]});
  await channel.sendCommand("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
  check();stage="load guest";await win.loadURL(url.href);check();
  stage="initial layout";
  await inspectWorld(wc,acquired?settleAcquisition:async()=>{await document.fonts.ready;return true;},null);check();
  if(error)throw Error("Prototype execution: "+error);
  const scenario="prototype:"+q.id,context={projectId:q.projectId,scenario,theme,viewport:{width,height},state:options.state||"default",rulesAccessible:true,adapter:"executable-prototype",designKey:mounts.get(origin).revisions.get(q.revision).designKey,revision:q.revision,...(a.journey?{journey:a.journey}:{})};
  stage="rules";const rules=await lab.snapshotRules();check();const {targets,indices}=targetsFor(rules,context);
  // Reuse the existing keyboard-navigation journey; it dispatches genuine
  // Chromium Tab events in the isolated guest, never arbitrary caller scripts.
  stage="interactions";const interactions=a.operation==="journey"?await runJourney("shell-keyboard","overview",win,fn=>inspectWorld(wc,fn,null)):await runSteps(options.steps,(fn,args)=>inspectWorld(wc,fn,args),(method,args)=>channel.sendCommand(method,args),check);
  if(acquired&&interactions.length){
   stage="interaction layout";await inspectWorld(wc,settleAcquisition,null);check();
   if(error)throw Error("Prototype execution: "+error);
  }
  const element=options.inspect?await inspectWorld(wc,inspectTarget,options.inspect):undefined;
  stage="DOM diagnostics";check();const inspected=await wc.executeJavaScriptInIsolatedWorld(997,[{code:inspectionExpression({deep:true,maxNodes:3500,maxFindings:80,qualityTargets:targets})}]);
  inspected.findings=inspected.findings.map(normalizeFinding);
  stage="screenshot";const shot=await channel.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,clip:{x:0,y:0,width,height,scale:1}});
  let image=nativeImage.createFromBuffer(Buffer.from(shot.data,"base64")),bytes=image.toPNG();
  if(image.isEmpty()||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)throw Error("Prototype viewport and capture differ");
  while(bytes.length>2*1024*1024){const w=image.getSize().width;if(w<500)throw Error("Prototype image exceeds the capture budget");image=image.resize({width:Math.floor(w*.8)});bytes=image.toPNG();}
  check();const v={id:randomUUID(),prototypeId:q.id,scenario:options.state?scenario+":state:"+options.state:scenario,theme,viewport:{width,height},screen:dep.entry,revision:q.revision,source:"electron-executable-prototype",version:app.getVersion(),runtime:process.versions.chrome+"/"+process.platform+"/"+process.arch,deviceScaleFactor:1,createdAt:new Date().toISOString(),imageSize:{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)},sha256:createHash("sha256").update(bytes).digest("hex"),bytes,inspection:inspected,interactions};
  v.quality=reportQuality({...context,version:v.version},inspected,rules,indices,interactions);
  lab.captures.set(v.id,v);while(lab.captures.size>capacity)lab.captures.delete(lab.captures.keys().next().value);
  return {...meta(v),quality:true,...(a.operation==="inspect"?{coverage:inspected.coverage}:{}),...(interactions.length?{interactions}: {}),...(options.state?{previewState:options.state}:{}),...(element?{element}:{})};
 };
 try{return await timed(work(),45000,"Executable prototype preview timed out",stop);}
 catch(e){if(a.operation==="status"){check();return {id:q.id,revision:q.revision,state:"failed",message:String(e.message||e).slice(0,1200)};}throw Error("Source preview ("+stage+"): "+String(e.message||e));}
 finally{stop();lab.window=null;lab.stopSource=null;lab.sourcePreview=null;lab.running=false;mounts.clear();try{await ses.clearStorageData();}finally{rt.qualityBusy=false;}}
}

// A local user gesture may share exactly one active prototype surface with
// one already-authorized Lab connection. No remote call can invoke this path.
async function captureLive(lab,rt,p,{meta,capacity}){
 lab.ensure();
 if(!lab.architectureShared||lab.projectId!==p.projectId)throw Error("Choose an authorized Lab connection for this project");
 if(lab.running||lab.job?.status==="running")throw Error("Visual capture already running");
 const {wc}=rt.guest(p),scope=rt.purpose(wc),revision=scope.revision,url=wc.getURL();
 if(revision!==p.revision||scope.content)throw Error("Choose the currently displayed design revision");
 let expired=false;
 const check=()=>{lab.ensure();if(expired)throw Error("Live capture expired");const current=rt.guest(p);if(current.wc!==wc||rt.purpose(wc).revision!==revision||wc.getURL()!==url)throw Error("Presentation changed during capture");};
 lab.running=true;
 try{
  return await timed((async()=>{
   check();const state=await inspectWorld(wc,()=>({width:innerWidth,height:innerHeight,scale:devicePixelRatio,theme:document.querySelector(".wb-shell")?.getAttribute("data-wb-theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}),null);
   check();const {width,height,scale}=state;
   if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>16000000)throw Error("Presentation exceeds the capture viewport budget");
   const id=randomUUID(),scenario="prototype:"+p.id+":live:"+id,theme=state.theme==="light"?"light":"dark";
   const context={projectId:p.projectId,scenario:"prototype:"+p.id,theme,viewport:{width,height},state:"live",rulesAccessible:true,adapter:"executable-prototype",designKey:scope.revisions.get(revision).designKey,revision};
   const rules=await lab.snapshotRules();check();const {targets,indices}=targetsFor(rules,context);
   const inspection=await wc.executeJavaScriptInIsolatedWorld(997,[{code:inspectionExpression({deep:true,maxNodes:3500,maxFindings:80,qualityTargets:targets})}]);
   check();inspection.findings=inspection.findings.map(normalizeFinding);
   const image=await wc.capturePage(undefined,{stayHidden:true});check();const bytes=image.toPNG();
   if(image.isEmpty()||bytes.length>2*1024*1024)throw Error("Live capture exceeds the PNG budget");
   const v={id,prototypeId:p.id,scenario,theme,viewport:{width,height},screen:scope.revisions.get(revision).manifest.entry,revision,source:"electron-executable-prototype",captureMode:"live",version:app.getVersion(),runtime:process.versions.chrome+"/"+process.platform+"/"+process.arch,deviceScaleFactor:scale,createdAt:new Date().toISOString(),imageSize:{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)},sha256:createHash("sha256").update(bytes).digest("hex"),bytes,inspection,interactions:[]};
   v.quality=reportQuality({...context,version:v.version},inspection,rules,indices,[]);
   check();lab.captures.set(id,v);while(lab.captures.size>capacity)lab.captures.delete(lab.captures.keys().next().value);
   return {...meta(v),captureMode:"live"};
  })(),12000,"Live presentation capture timed out",()=>{expired=true;});
 }finally{lab.running=false;}
}

// Local diagnostics for the visible guest, without transferring any image or
// evidence to an MCP grant. It is intentionally on-demand.
async function inspectLive(rt,p){
 const {wc}=rt.guest(p),scope=rt.purpose(wc),revision=scope.revision;
 if(scope.content||revision!==p.revision)throw Error("Choose the currently displayed design revision");
 const url=wc.getURL();
 const check=()=>{if(rt.guest(p).wc!==wc||rt.purpose(wc).revision!==revision||wc.getURL()!==url)throw Error("Presentation changed during inspection");};
 const report=await timed(wc.executeJavaScriptInIsolatedWorld(997,[{code:inspectionExpression({deep:true,maxNodes:3500,maxFindings:80})}]),8000,"Live diagnostics timed out");
 check();return {revision,viewport:report.viewport,coverage:report.coverage,findings:report.findings.map(normalizeFinding)};
}
async function recordLive(rt,p){
 if(!["start","stop","cancel"].includes(p.action))throw Error("Unknown recorder action");
 const {wc}=rt.guest(p),scope=rt.purpose(wc);
 if(scope.content||p.action!=="cancel"&&scope.revision!==p.revision)throw Error("Presentation revision changed");
 const url=wc.getURL();
 const result=await inspectWorld(wc,recordInGuest,{action:p.action});
 if(rt.guest(p).wc!==wc||wc.getURL()!==url||p.action!=="cancel"&&rt.purpose(wc).revision!==scope.revision)throw Error("Presentation changed during recording");
 if(result.steps)return {...result,steps:previewOptions({steps:result.steps}).steps};
 return result;
}
module.exports={sourcePreview,captureLive,inspectLive,recordLive};
