// Source captures reuse the same DOM inspection, rule interpreter, screenshot
// comparison and grant-local capture store as the fixture Lab.
const {app,session,BrowserWindow,nativeImage}=require("electron");
const {randomUUID,createHash}=require("node:crypto");
const {getRuntime,safePrefs,inspectWorld,timed,originFor}=require("./prototype-runtime.cjs");
const {inspectionExpression}=require("./ux-quality-observations.cjs");
const {visibleRoutes,routeDiscovery}=require("./prototype-routes.cjs");
const {normalizeFinding}=require("./ux-dom.cjs");
const {targetsFor,reportQuality}=require("./ux-quality.cjs");
const {spatialContracts}=require("./spatial-layout.cjs");
const {runJourney}=require("./ux-quality-journeys.cjs");
const {previewContract,limits,resolveScenario,previewOptions,inspectTarget,observeScreen,runSteps,recordInGuest}=require("./lab-source-interactions.cjs");

const fingerprint=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Runs only in the isolated offscreen guest. Let finite entrance effects play before
// a recipe. Freeze remaining effects only for the settled terminal screenshot.
async function settleAcquisition({freeze=false}={}){
 const root=document.documentElement;
 const deadline=performance.now()+2200;
 const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
 const timeout=ms=>new Promise(resolve=>setTimeout(resolve,Math.max(1,ms)));
 const pending=()=>root.hasAttribute("data-architect-navigating")||root.dataset.architectReady==="false"||
  document.querySelector('iframe.ar-mermaid-layout[src="./drawing-layout.html"],iframe.ar-mermaid-layout[src="./mermaid-layout.html"]');
 await frame();
 while(pending()&&performance.now()<deadline)await frame();
 if(pending())return {status:"unstable",reason:"Fixture readiness timed out"};
 await frame();await frame();
 const images=[...document.images].filter(e=>e.currentSrc||e.src);
 if(images.length>256)return {status:"unstable",reason:"Image readiness limit exceeded"};
 let decoded=false;
 await Promise.race([Promise.all([document.fonts.ready,...images.map(e=>e.decode())]).then(()=>{decoded=true},()=>{}),timeout(deadline-performance.now())]);
 if(!decoded)return {status:"unstable",reason:"Fonts or images did not settle"};
 const finite=document.getAnimations().filter(a=>(a.playState==="running"||a.pending)&&a.effect?.getComputedTiming().endTime<=1000);
 if(finite.length)await Promise.race([Promise.allSettled(finite.map(a=>a.finished)),timeout(Math.min(1050,deadline-performance.now()))]);
 if(freeze){
  for(const a of document.getAnimations()){
   try{
    if(Number.isFinite(a.effect?.getComputedTiming().endTime))a.finish();
    else{a.pause();a.currentTime=0;}
   }catch{return {status:"unstable",reason:"Animation could not be paused"};}
  }
  const style=document.createElement("style");
  style.textContent="*,*::before,*::after{transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}";
  document.head.append(style);
  // Chromium can retain a one-pixel thumb error from a translated entrance
  // effect. Recompute native scrollbars in the same task, before paint. Reject
  // any resulting shift instead of silently comparing a different position.
  const scrollers=[],nodes=document.getElementsByTagName("*");
  for(let i=0;i<Math.min(nodes.length,4096);i++){
   const e=nodes[i];
   if(e===document.scrollingElement||e.scrollLeft||e.scrollTop)scrollers.push([e,e.scrollLeft,e.scrollTop]);
  }
  const reset=document.createElement("style");
  reset.textContent="*{scrollbar-width:none!important}";
  document.head.append(reset);
  void root.offsetHeight;
  reset.remove();
  void root.offsetHeight;
  for(const [e,x,y] of scrollers){
   if(e.scrollLeft!==x||e.scrollTop!==y)e.scrollTo({left:x,top:y,behavior:"instant"});
   if(e.scrollLeft!==x||e.scrollTop!==y)return {status:"unstable",reason:"Scroll position changed during layout"};
  }
 }
 let changed=true,previous="",frames=0;
 const observer=new MutationObserver(()=>{changed=true;});
 observer.observe(root,{childList:true,subtree:true,characterData:true,attributes:true});
 try{
  while(performance.now()<deadline){
   await frame();
   const layout=[root.scrollWidth,root.scrollHeight,scrollX,scrollY];
   const nodes=document.querySelectorAll("[data-architect-id],button,input,img");
   for(let i=0;i<Math.min(nodes.length,512);i++){
    // Before input, measure the SVG viewport. A rotating decorative path
    // inside it can move forever without changing a single control. Still
    // measure every sampled node after freezing and compare both PNGs.
    const node=nodes[i];
    if(!freeze&&node instanceof SVGElement&&node.ownerSVGElement&&node.closest('[aria-hidden="true"]'))continue;
    const r=node.getBoundingClientRect();layout.push(r.x,r.y,r.width,r.height);
   }
   const next=layout.join(",");
   frames=!changed&&next===previous&&!pending()&&document.fonts.status==="loaded"?frames+1:0;
   if(frames===3)return {status:"settled",frames,images:images.length,animations:finite.length};
   previous=next;changed=false;
  }
  return {status:"unstable",reason:"Layout did not settle"};
 }finally{observer.disconnect();}
}

async function sourceElement(lab,wc,query,q,captureId,state){
 const element=await inspectWorld(wc,inspectTarget,query);
 if(element.status!=="found")return element;
 const reference=target=>"architect:element/"+q.id+"/"+encodeURIComponent(target.anchor)+"?r="+q.revision+(target.instance?"&i="+encodeURIComponent(target.instance):"");
 element.reference=reference(element);
 element.captureId=captureId; element.context=state;
 for(const target of [element,...element.ancestors.filter(t=>t.anchor)]){
  if(!/^[a-zA-Z0-9._:-]{1,160}$/.test(target.anchor))continue;
  const mapping=await lab.core.call("architecture.shared.prototype.source.resolve",{projectId:q.projectId,reference:reference(target),budgetBytes:2048});
  lab.ensure();
  const {status,hash,path,startByte,endByte,revision,latestRevision}=mapping;
  if(target===element)element.source={status,revision,latestRevision};
  if(hash){
   const evidence={status,hash,path,startByte,endByte,revision,latestRevision,reference:reference(target)};
   if(target===element)element.source=evidence;
   else element.parentSource={...evidence,relation:"ancestor"};
   break;
  }
  if(status==="ambiguous")break;
 }
 return element;
}

function boundedPreview(result,budget=16384,updateRoutes){
 const fits=()=>Buffer.byteLength(JSON.stringify({resultType:"complete",content:[{type:"text",text:JSON.stringify(result)}],isError:false}))<=budget;
 if(!Number.isInteger(budget)||budget<1024||budget>32768)throw Error("Invalid preview budget");
 for(const key of ["discover","scenarios"]){
  const page=result[key];
  if(!page)continue;
  while(page.items.length>1&&!fits()){
   page.items.pop();page.nextOffset=page.offset+page.items.length;
   if(key==="discover")updateRoutes?.();
  }
 }
 if(!fits()&&result.interactions?.length){
  result.interactions=result.interactions.map(({index,outcome,step,reason,observed})=>({index,outcome,step,reason,observed}));
 }
 if(!fits())throw Error("Preview exceeds budget. Increase budgetBytes or request discovery and element separately");
 return result;
}

async function sourcePreview(lab,a,{sizes,themes,meta,capacity,job,snapshot}){
 lab.ensure();if(!lab.architectureShared)throw Error("Architecture read sharing is required for executable prototypes");
 const rt=getRuntime(lab.core);
 if(!rt)throw Error("Prototype runtime is unavailable");
 if(lab.running||lab.job?.status==="running"&&job!==lab.job||rt.qualityBusy)throw Error("Visual capture already running");
 const q={id:a.id,projectId:lab.projectId,revision:a.revision},origin=originFor(q.projectId,q.id);
 if(!["status","capture","inspect","journey"].includes(a.operation))throw Error("Unknown prototype preview operation");
 const theme=a.theme??"light",viewport=a.viewport??"1320x850",options=previewOptions(a);
 const routes=options.discover?.routes;
 if(routes&&(!["capture","inspect"].includes(a.operation)||a.animated))throw Error("Route discovery requires a static capture or inspection");
 if(a.operation==="status"&&(options.state||options.inspect||a.scenario!=null))throw Error("Preview state and element inspection require a capture");
 if(a.operation==="journey"&&options.steps.length)throw Error("Choose a named journey or explicit interaction steps, not both");
 if(!themes.includes(theme)||!sizes.includes(viewport))throw Error("Unsupported capture theme or viewport");
 if(a.operation==="journey"&&a.journey!=="keyboard-navigation")throw Error("Supported source journey: keyboard-navigation");
 const [width,height]=viewport.split("x").map(Number),mounts=rt.qualityMounts??=new Map();
 if(!rt.qualitySession){rt.qualitySession=session.fromPartition("architect-source-quality",{cache:false});rt.configureSession(rt.qualitySession,mounts);}
 const ses=rt.qualitySession,abort=new AbortController();let win;
 const check=()=>{lab.ensure();if(abort.signal.aborted||job&&job.status!=="running")throw Error("Prototype capture cancelled");};
 const stop=()=>{abort.abort();if(win&&!win.isDestroyed())win.destroy();};
 rt.qualityBusy=true;lab.running=true;lab.stopSource=stop;lab.sourcePreview={id:q.id,revision:q.revision,operation:a.operation};
 let stage="build";
 const work=async()=>{
  // Keep at most one acquired build per grant. Revalidate the exact source
  // through Core before mounting it. Every capture still gets its own window
  // and a clean browser store. Never share the live viewer's session.
  const prior=lab.acquiredBuild;
  lab.acquiredBuild=undefined;
  if(prior?.origin===origin&&prior.revision===q.revision){
   const current=await rt.sourceReader(q)({offset:0,limit:1});check();
   if(current.revision===q.revision&&current.rootHash===prior.source.rootHash){
    mounts.set(origin,{projectId:q.projectId,id:q.id,current:q.revision,revisions:new Map([[q.revision,prior.source]])});
   }
  }
  const dep=await rt.build({...q,scenarioId:a.scenario},{mounts,partition:"architect-source-quality",check,signal:abort.signal,
   startParameters:Object.fromEntries(options.parameters)});check();
  const source=mounts.get(origin).revisions.get(q.revision),catalogue=source.catalogue;
  const spatial=spatialContracts(source,{id:q.id,revision:q.revision,rootHash:source.rootHash});
  if(source.manifest.provenance?.acquisition==="repository-v1"&&source.rootHash){
   lab.acquiredBuild={origin,prototypeId:q.id,revision:q.revision,source};
  }
  if(a.operation==="status"){
   stage="catalogue";
   const {offset=0,limit=12}=options.discover??{},items=dep.scenarios.slice(offset,offset+limit);
   return boundedPreview({id:q.id,revision:q.revision,state:"built",toolchain:dep.toolchain,entry:dep.entry,rootHash:dep.rootHash,
    ...(catalogue.fingerprint?{scenarios:{items,total:dep.scenarios.length,offset,nextOffset:offset+items.length<dep.scenarios.length?offset+items.length:null,version:catalogue.version,defaults:catalogue.defaults,catalogueHash:catalogue.fingerprint,path:"architect-preview.json"}}:{})},a.budgetBytes);
  }
  stage="scenario";
  const profile=resolveScenario(catalogue,a);
  const effective=previewOptions({parameters:profile.resolved,steps:options.steps});
  const fixtureHash=fingerprint([...source.raw.values()].filter(f=>/^(?:architect-preview.json|architect-fixture.js|fixture(?:-init)?\.[jt]s|preview-config.json)$/.test(f.path)).map(f=>[f.path,f.hash]).sort());
  const contract=previewContract({architectureShared:true,lab});
  const stateFor=steps=>fingerprint({parameters:profile.resolved,steps,journey:a.operation==="journey"?a.journey:null});
  const state=stateFor(options.steps);
  const launchScreen=profile.resolved.screen||profile.resolved.acquiredPage||dep.entry;
  const link=source.manifest.provenance?.reconciliation;
  let base=null;
  if(link&&source.manifest.provenance.acquisition==="repository-v1"&&typeof link.id==="string"&&typeof link.revision==="string"){
   const original=await lab.core.call("architecture.revision",{projectId:q.projectId,id:link.id,revision:link.revision}).catch(()=>null);
   if(original?.model?.ui?.source?.rootHash===link.rootHash)base={id:link.id,rootHash:link.rootHash,revision:link.revision};
   check();
  }
  const identity={projectId:q.projectId,rootHash:dep.rootHash,fixtureHash,profile,recipeHash:state,application:contract.application,analyzer:contract.analyzer,deviceScaleFactor:1,clock:profile.resolved.clock??"fixture-defined",seed:profile.resolved.seed??null};
  stage="clear storage";await ses.clearStorageData();check();
  win=new BrowserWindow({width,height,useContentSize:true,frame:false,show:false,skipTaskbar:true,focusable:false,paintWhenInitiallyHidden:true,webPreferences:{...safePrefs,session:ses,backgroundThrottling:false,spellcheck:false,offscreen:{deviceScaleFactor:1}}});
  lab.window=win;const wc=win.webContents;rt.protect(wc,mounts);
  let error="";wc.on("console-message",details=>{if(details.level==="error")error=String(details.message).slice(0,500);});
  const url=new URL(dep.src);for(const [key,value] of Object.entries(profile.resolved))url.searchParams.set("architect."+key,value);
  const acquired=source.manifest.provenance?.acquisition==="repository-v1";
  if(routes&&!acquired)throw Error("Route discovery requires an acquired prototype");
  if(acquired&&!url.searchParams.has("architect.theme"))url.searchParams.set("architect.theme",theme);
  // Match scripts that sample CSS media queries only once during application startup.
  stage="initialize renderer";await win.loadURL("about:blank");check();
  stage="viewport emulation";
  const channel=wc.debugger;channel.attach("1.3");
  await channel.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:theme}]});
  await channel.sendCommand("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
  check();stage="load guest";await win.loadURL(url.href);check();
  stage="initial layout";
  const initial=await inspectWorld(wc,settleAcquisition,{});check();
  if(error&&a.operation==="journey")throw Error("Prototype execution failed before journey");
  const scenario="prototype:"+q.id,contextBase={projectId:q.projectId,scenario,theme,viewport:{width,height},state:profile.resolved.state||effective.state||"default",rulesAccessible:true,adapter:"executable-prototype",designKey:source.designKey,revision:q.revision,...(a.journey?{journey:a.journey}:{})};
  stage="rules";const rules=snapshot??await lab.snapshotRules();check();
  // Reuse the existing keyboard-navigation journey; it dispatches genuine
  // Chromium Tab events in the isolated guest, never arbitrary caller scripts.
  const checkpoints=[];
  const shoot=async()=>{
   check();
   const shot=await channel.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,clip:{x:0,y:0,width,height,scale:1}});
   let image=nativeImage.createFromBuffer(Buffer.from(shot.data,"base64")),bytes=image.toPNG();
   if(image.isEmpty()||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)throw Error("Prototype viewport and capture differ");
   while(bytes.length>2*1024*1024){const w=image.getSize().width;if(w<500)throw Error("Prototype image exceeds the capture budget");image=image.resize({width:Math.floor(w*.8)});bytes=image.toPNG();}
   return bytes;
  };
  let updateRoutes;
  const capture=async(interactions,step)=>{
   const final=step==null,recipeHash=final?state:stateFor(options.steps.slice(0,step));
   stage="settle";
   const readiness=a.animated||!final?{status:"animated"}:await inspectWorld(wc,settleAcquisition,{freeze:true});
   const id=randomUUID();
   stage="inspect";check();
   const screenObservation=await inspectWorld(wc,observeScreen,{entry:dep.entry});check();
   const screen=screenObservation.screen,context={...contextBase,screen};
   const {targets,indices}=targetsFor(rules,context);
   const element=final&&options.inspect?await sourceElement(lab,wc,options.inspect,q,id,recipeHash):undefined;
   let discover;
   if(final&&options.discover&&!routes)discover=await inspectWorld(wc,inspectTarget,{page:options.discover});
   stage="DOM diagnostics";check();
   const inspected=await wc.executeJavaScriptInIsolatedWorld(997,[{code:inspectionExpression({deep:true,maxNodes:3500,maxFindings:80,qualityTargets:targets,spatial,semantic:true})}]);
   inspected.findings=inspected.findings.map(normalizeFinding);
   inspected.coverage.runtimeObserved=true;
   if(error){
    inspected.counts["runtime-error"]=1;
    inspected.findings.push({rule:"runtime-error",severity:"error",message:"Guest reported a runtime error",element:"document",evidence:{consoleError:true}});
   }
   for(const issue of inspected.findings){
    const t=issue.target;
    if(t?.anchor)t.reference="architect:element/"+q.id+"/"+encodeURIComponent(t.anchor)+"?r="+q.revision+(t.instance?"&i="+encodeURIComponent(t.instance):"");
   }
   stage="screenshot";const bytes=await shoot();
   if(readiness.status==="settled"){
    const second=await shoot();
    if(!bytes.equals(second))Object.assign(readiness,{status:"unstable",reason:"Pixels changed after layout settled"});
   }
   const terminalScreen=await inspectWorld(wc,observeScreen,{entry:dep.entry});check();
   if(JSON.stringify(screenObservation)!==JSON.stringify(terminalScreen))Object.assign(readiness,{status:"unstable",reason:"Screen changed during capture"});
   if(interactions.some(r=>r.outcome!=="pass"))Object.assign(readiness,{status:"unstable",reason:"Recipe did not complete"});
   if(initial.status!=="settled"&&readiness.status==="settled")Object.assign(readiness,initial);
   if(final&&routes){
    stage="route discovery";
    const observed=await inspectWorld(wc,visibleRoutes,{documentURL:url.href.split("#")[0]});check();
    observed.error=!!error;
    ({page:discover,update:updateRoutes}=routeDiscovery(source,q,observed,options.discover,readiness,profile.resolved));
   }
   const comparisonKey=fingerprint([q.projectId,screen,screenObservation.route??null,fixtureHash,recipeHash,contract.application,contract.analyzer]);
   check();
   const v={id,prototypeId:q.id,scenario:effective.state||a.operation==="journey"?scenario+":state:"+recipeHash.slice(0,20):scenario,
    theme,viewport:{width,height},screen,launchScreen,screenObservation,revision:q.revision,source:"electron-executable-prototype",version:app.getVersion(),runtime:process.versions.chrome+"/"+process.platform+"/"+process.arch,deviceScaleFactor:1,createdAt:new Date().toISOString(),
    imageSize:{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)},sha256:createHash("sha256").update(bytes).digest("hex"),bytes,inspection:inspected,interactions,
    conditions:{...identity,recipeHash,readiness,comparisonKey,...(base?{base}:{})}};
   if(element?.source?.hash)v.elementEvidence={reference:element.reference,path:element.source.path,hash:element.source.hash,startByte:element.source.startByte,endByte:element.source.endByte,tokens:element.tokens};
   v.quality=reportQuality({...context,version:v.version},inspected,rules,indices,interactions);
   check();lab.captures.set(v.id,v);while(lab.captures.size>capacity)lab.captures.delete(lab.captures.keys().next().value);
   return {...meta(v),conditions:v.conditions,quality:true,...(a.operation==="inspect"?{coverage:inspected.coverage}:{}),...(interactions.length?{interactions}:{}),...(options.state||a.scenario?{previewState:recipeHash.slice(0,20)}:{}),...(element?{element}:{}),...(discover?{discover}:{}),...(checkpoints.length?{checkpoints}:{})};
  };
  const checkpoint=async(step,results)=>{
   if(!options.checkpoints.includes(step))return;
   const {id,sha256}=await capture([...results],step);
   const frame=lab.get(id);checkpoints.push({step,id,sha256,screen:frame.screen,screenObservation:frame.screenObservation});stage="interactions";
  };
  stage="interactions";
  const interactions=a.operation==="journey"?await runJourney("shell-keyboard","overview",win,fn=>inspectWorld(wc,fn,null)):
   await runSteps(options.steps,(fn,args)=>inspectWorld(wc,fn,args),(method,args)=>{check();return channel.sendCommand(method,args);},check,checkpoint);
  const result=await capture(interactions);
  return boundedPreview(result,a.budgetBytes,updateRoutes);
 };
 try{return await timed(work(),limits.timeoutMs,"Executable prototype preview timed out",stop);}
 catch(e){if(a.operation==="status"&&stage==="build"){check();return {id:q.id,revision:q.revision,state:"failed",message:String(e.message||e).slice(0,1200)};}throw Error("Source preview ("+stage+"): "+String(e.message||e));}
 finally{stop();lab.window=null;lab.stopSource=null;lab.sourcePreview=null;lab.running=false;mounts.clear();try{await ses.clearStorageData();}finally{rt.qualityBusy=false;}}
}

// A local user gesture may share exactly one active prototype surface with
// one already-authorized Lab connection. No remote call can invoke this path.
async function captureLive(lab,rt,p,{meta,capacity,check:checkCapture}){
 if(!lab.architectureShared||lab.projectId!==p.projectId)throw Error("Choose an authorized Lab connection for this project");
 const {wc}=rt.guest(p),scope=rt.purpose(wc),revision=scope.revision,url=wc.getURL();
 if(revision!==p.revision||scope.content)throw Error("Choose the currently displayed design revision");
 const check=()=>{
  checkCapture();
  const current=rt.guest(p);
  if(current.wc!==wc||rt.purpose(wc).revision!==revision||wc.getURL()!==url)throw Error("Presentation changed during capture");
 };
 const capture=async()=>{
   check();const state=await inspectWorld(wc,()=>({width:innerWidth,height:innerHeight,scale:devicePixelRatio,theme:document.querySelector(".wb-shell")?.getAttribute("data-wb-theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")}),null);
   check();const {width,height,scale}=state;
   if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>16000000)throw Error("Presentation exceeds the capture viewport budget");
   const id=randomUUID(),scenario="prototype:"+p.id+":live:"+id,theme=state.theme==="light"?"light":"dark";
   const launchScreen=scope.revisions.get(revision).manifest.entry;
   const screenObservation=await inspectWorld(wc,observeScreen,{entry:launchScreen});check();
   const screen=screenObservation.screen;
   const context={projectId:p.projectId,scenario:"prototype:"+p.id,theme,viewport:{width,height},state:"live",screen,rulesAccessible:true,adapter:"executable-prototype",designKey:scope.revisions.get(revision).designKey,revision};
   const rules=await lab.snapshotRules();check();const {targets,indices}=targetsFor(rules,context);
   const inspection=await wc.executeJavaScriptInIsolatedWorld(997,[{code:inspectionExpression({deep:true,maxNodes:3500,maxFindings:80,qualityTargets:targets})}]);
   check();inspection.findings=inspection.findings.map(normalizeFinding);
   const image=await wc.capturePage(undefined,{stayHidden:true});check();
   if(JSON.stringify(screenObservation)!==JSON.stringify(await inspectWorld(wc,observeScreen,{entry:launchScreen})))throw Error("Screen changed during live capture");
   check();const bytes=image.toPNG();
   if(image.isEmpty()||bytes.length>2*1024*1024)throw Error("Live capture exceeds the PNG budget");
   const v={id,prototypeId:p.id,scenario,theme,viewport:{width,height},screen,launchScreen,screenObservation,revision,source:"electron-executable-prototype",captureMode:"live",version:app.getVersion(),runtime:process.versions.chrome+"/"+process.platform+"/"+process.arch,deviceScaleFactor:scale,createdAt:new Date().toISOString(),imageSize:{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)},sha256:createHash("sha256").update(bytes).digest("hex"),bytes,inspection,interactions:[]};
   v.quality=reportQuality({...context,version:v.version},inspection,rules,indices,[]);
   check();lab.captures.set(id,v);while(lab.captures.size>capacity)lab.captures.delete(lab.captures.keys().next().value);
   return {...meta(v),captureMode:"live"};
 };
 return timed(capture(),12000,"Live presentation capture timed out");
}

// Local diagnostics for the visible guest, without transferring any image or
// evidence to an MCP grant. It is intentionally on-demand.
async function inspectLive(rt,p){
 const {wc}=rt.guest(p),scope=rt.purpose(wc),revision=scope.revision;
 if(scope.content||revision!==p.revision)throw Error("Choose the currently displayed design revision");
 const url=wc.getURL();
 const check=()=>{if(rt.guest(p).wc!==wc||rt.purpose(wc).revision!==revision||wc.getURL()!==url)throw Error("Presentation changed during inspection");};
 const source=scope.revisions.get(revision),spatial=source?spatialContracts(source,{id:scope.id,revision,rootHash:source.rootHash}):null;
 const report=await timed(wc.executeJavaScriptInIsolatedWorld(997,[{code:inspectionExpression({deep:true,maxNodes:3500,maxFindings:80,spatial})}]),8000,"Live diagnostics timed out");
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
module.exports={sourcePreview,captureLive,inspectLive,recordLive,settleAcquisition};
