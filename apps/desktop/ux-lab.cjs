const {passiveTestWindow,showTestWindow}=require("./window-chrome.cjs");
// Isolated Electron UI/UX Lab. No production preload, project database,
// repository, credentials, arbitrary commands, URLs or caller-provided selectors.
const {BrowserWindow,app,session,nativeImage}=require("electron");
const {join,resolve,relative,isAbsolute}=require("node:path");
const {fileURLToPath,pathToFileURL}=require("node:url");
const {randomUUID,createHash}=require("node:crypto");
const {analyzeDom,normalizeFinding}=require("./ux-dom.cjs");
const {mkdtemp,writeFile,rm}=require("node:fs/promises");
const ROOT=resolve(__dirname,"../../build/renderer");
const PRELOAD=join(__dirname,"ux-lab-preload.cjs");
const VIEWS={
 overview:["Overview",[]],
 knowledge:["Knowledge",["Fixture decision"]],
 documents:["Documents",["Fixture design document","Fixture section"]],
 architecture:["Architecture",[]],
 "ui-ux":["UI/UX",["Native Button"]],
 "ui-ux-catalogue":["UI/UX",[]],
 "ui-ux-data-table":["UI/UX",["Native DataTable"]],
 registers:["Registers",["Fixture release register"]],
 repository:["Repository",["VeryLongComponentNameWithoutWordBreaks"]],
 "work-items":["Work items",["Fixture work item"]],
 "chat-coordinator":["Chat Coordinator",["Fixture development slot","Chat history"]],
 github:["GitHub",["Fixture observed issue"]],
 chronology:["Chronology",[]],
 "ai-local":["AI context",["Local connection"]],
 "ai-remote":["AI context",["Remote connection"]],
 "ai-inspector":["AI context",["Context inspector"]],
 settings:["Settings",[]],
 archive:["Archive",["Fixture archived decision"]]
};
const SIZES=["850x580","1024x640","1320x850","1920x1080"],THEMES=["dark","light"];
const READY={"ui-ux-catalogue":".arch-list .wb-list-row","ui-ux-data-table":'[data-native-component="component.data-table"]',"ui-ux":'[data-native-component="component.button"]',knowledge:'[aria-label="Record content"]',documents:'[aria-label="Section content"]',architecture:'[aria-label="Architecture graph canvas"]',registers:".ar-editable-grid",repository:".source-code","work-items":'[aria-label="Work title"]',"chat-coordinator":".collab-record","ai-local":'[aria-label="Shared register"]',"ai-remote":'[aria-label="Shared document"]',"ai-inspector":'[aria-label="Context query"]',settings:'[aria-label="Storage root directory"]',archive:'[aria-label="Record title"]'};
const QUICK=["overview","knowledge","documents","architecture","ui-ux","registers","ai-remote","settings"];
const CAP=16; // per grant; retain useful captures, not a second project store
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const isolated=new Map();let activeWindow=null,liveReference=null;
function previewSession(interactive=false){
 const partition=interactive?"architect-ui-reference":"architect-ux-lab";
 if(isolated.has(partition))return isolated.get(partition);
 const isolatedSession=session.fromPartition(partition,{cache:false});
 isolatedSession.setPermissionRequestHandler((_w,_p,callback)=>callback(false));
 isolatedSession.setPermissionCheckHandler(()=>false);
 isolatedSession.on("will-download",e=>e.preventDefault());
 isolatedSession.webRequest.onBeforeRequest((d,cb)=>{
  try{
   const u=new URL(d.url);
   if(u.protocol==="data:"||u.protocol==="blob:")return cb({cancel:false});
   if(u.protocol!=="file:")return cb({cancel:true});
   const rel=relative(ROOT,fileURLToPath(u));
   cb({cancel:!rel||rel===".."||rel.startsWith(".."+require("node:path").sep)||isAbsolute(rel)});
  }catch{cb({cancel:true});}
 });
 isolated.set(partition,isolatedSession);return isolatedSession;
}
const expression=(fn,arg)=>"("+fn.toString()+")("+JSON.stringify(arg)+")";
async function evaluate(w,fn,arg){if(w.isDestroyed())throw Error("Preview closed");return w.webContents.executeJavaScript(expression(fn,arg),true);}
async function wait(w,fn,arg,label,deadline){
 while(Date.now()<deadline){
  if(await evaluate(w,fn,arg))return;
  await sleep(60);
 }
 throw Error("Preview did not reach "+label);
}
function button({name,partial,act}){
 const els=[...document.querySelectorAll("button,[role=button],summary")].filter(e=>e.getClientRects().length&&!e.disabled&&e.getAttribute("aria-disabled")!=="true");
 const target=els.find(e=>{
  const label=(e.getAttribute("aria-label")||e.textContent||e.title||"").trim();
  return partial?!e.classList.contains("wb-accordion-trigger")&&label.includes(name):label===name;
 });
 if(!target)return false;
 if(act)target.click();return true;
}
async function press(w,name,partial,deadline){await wait(w,button,{name,partial,act:true},name,deadline);}
const OVERVIEW_VIEWS=new Set(["Work items","Chat Coordinator","Chronology"]);
async function openIndex(w,name){
 if(!name)return;
 await evaluate(w,value=>{
  const trigger=[...document.querySelectorAll('.ar-reader-pane[data-compact=true] .ar-reader-pane-tools button')]
   .find(button=>button.getAttribute("aria-label")===value&&button.getClientRects().length);
  if(trigger&&trigger.getAttribute("aria-expanded")!=="true")trigger.click();
  return true;
 },name);
}
async function openView(w,nav,deadline){
 if(nav==="Documents"||nav==="Registers"){
  await press(w,"Knowledge",false,deadline);
  await press(w,nav,false,deadline);
 }else if(nav==="Archive"){
  await press(w,"Knowledge",false,deadline);
  await openIndex(w,"Record index");
  await press(w,"Knowledge actions",false,deadline);
  await press(w,"Archive",false,deadline);
 }else if(nav==="AI context"){
  await press(w,"Settings",false,deadline);
  await press(w,"Permissions and transport",false,deadline);
 }else if(OVERVIEW_VIEWS.has(nav)){
  await press(w,"Overview",false,deadline);
  await press(w,nav,false,deadline);
 }else if(nav==="Repository"||nav==="GitHub"){
  await press(w,"Architecture",false,deadline);
  await press(w,nav,false,deadline);
 }else{
  await press(w,nav,false,deadline);
  if(nav==="UI/UX")await press(w,"Design library",false,deadline);
 }
}
async function render(owner,{scenario,theme,viewport,prototype,prototypeId,revision,screen},interactive=false,parent=null,testMode){
 if(!prototype&&!Object.hasOwn(VIEWS,scenario)||!THEMES.includes(theme)||!SIZES.includes(viewport))throw Error("Unknown fixture scenario, theme or viewport");
 if(activeWindow)throw Error("Another visual capture is running");
 const [width,height]=viewport.split("x").map(Number);
 const w=new BrowserWindow({show:false,useContentSize:true,width,height,title:interactive?"Architect — Live reference (synthetic data)":"Architect UI capture",frame:interactive,...(interactive&&parent&&!parent.isDestroyed()?{parent}:{}),...(passiveTestWindow(testMode)?{focusable:false}:{}),autoHideMenuBar:true,paintWhenInitiallyHidden:true,webPreferences:{
  session:previewSession(interactive),preload:PRELOAD,contextIsolation:true,sandbox:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false,...(!interactive?{offscreen:{deviceScaleFactor:1}}:{}),additionalArguments:theme==="light"?["--ux-lab-light"]:[]
 }});
 activeWindow=w;owner.window=w;
 const deadline=Date.now()+14000;
 let timer,keep=false,debuggerOwned=false;
 const closeWithParent=()=>{if(!w.isDestroyed())w.destroy();};parent?.once("closed",closeWithParent);
 const work=async()=>{
  if(interactive){w.on("page-title-updated",e=>e.preventDefault());if(!parent||parent.isDestroyed())throw Error("Missing live reference owner");w.setParentWindow(parent);}
  w.webContents.setWindowOpenHandler(()=>({action:"deny"}));
  w.webContents.on("will-navigate",e=>e.preventDefault());
  w.webContents.on("will-attach-webview",e=>e.preventDefault());
  await w.loadURL(pathToFileURL(join(ROOT,"index.html")).href);w.webContents.setZoomFactor(1);
  if(!interactive){
   // The monitor work area must not silently change the requested renderer viewport.
   w.setContentSize(width,height);
   const actual=await evaluate(w,()=>({width:innerWidth,height:innerHeight}),null);
   if(actual.width!==width||actual.height!==height){
    const dbg=w.webContents.debugger;dbg.attach("1.3");debuggerOwned=true;
    await dbg.sendCommand("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false,screenWidth:width,screenHeight:height});
    await wait(w,expected=>innerWidth===expected.width&&innerHeight===expected.height,{width,height},"exact requested renderer viewport",deadline);
   }
  }
  await wait(w,()=>!!window.__uxLabFixture&&document.body?.innerText.includes("Online"),null,"fixture startup",deadline);
  const canonicalPrototype=!!prototype?.model?.ui?.frames?.some(f=>f.name===screen&&f.compositionVersion===1);
  if(prototype){
   // Canonical source responds to the requested Lab viewport. Change only the
   // isolated fixture frame, leaving the revision stored in Core untouched.
   const ui=prototype.model.ui;
   const frames=ui.frames?.map(frame=>canonicalPrototype&&frame.name===screen?{...frame,width,height}:frame);
   await evaluate(w,record=>{window.__uxLabFixture.setPrototype(record);return true;},{...prototype,model:{ui:{...ui,frames}}});
   await press(w,"UI/UX",false,deadline);
   await press(w,"Prototype capture",true,deadline);
   await wait(w,()=>!!document.querySelector(".design-viewer .studio-frame"),null,"saved design",deadline);
   await w.webContents.insertCSS(".design-viewer:popover-open{position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;box-sizing:border-box;margin:0;padding:0;border:0}.design-viewer-tools{display:none!important}.design-viewer .studio-stage-scroll{padding:0!important}");
   await evaluate(w,()=>{const viewer=document.querySelector(".design-viewer");viewer.popover="manual";viewer.showPopover();},null);
   await wait(w,name=>[...document.querySelectorAll(".design-viewer .studio-frame")].some(el=>el.getAttribute("aria-label")==="Prototype screen "+name&&el.getBoundingClientRect().width>0),screen,"saved prototype presentation",deadline);
   if(canonicalPrototype){
    await wait(w,expected=>{const frame=document.querySelector('.design-viewer iframe[title="Composition viewport"]'),doc=frame?.contentDocument,root=doc?.querySelector(".composition-preview-root");return !!root?.querySelector("[data-composition-id]")&&frame.contentWindow.innerWidth===expected.width&&frame.contentWindow.innerHeight===expected.height;},{width,height},"mounted canonical composition at exact viewport",deadline);
    await evaluate(w,async()=>{const doc=document.querySelector('.design-viewer iframe[title="Composition viewport"]').contentDocument;await doc.fonts.ready;return true;},null);
   }
   await w.webContents.insertCSS(".studio-window[data-presentation=true] .studio-exit,.studio-window[data-presentation=true] .studio-monitor,.studio-window[data-presentation=true] .studio-player-sizing{visibility:hidden!important}");
  }else{
  const [nav,steps,mode]=VIEWS[scenario];
  if(scenario==="ui-ux-data-table")await evaluate(w,()=>{window.__uxLabFixture.setCatalogue([{name:"Native DataTable",uiKey:"component.data-table",uiSubtype:"Component",model:{ui:{subtype:"Component",key:"component.data-table",provenance:"Declared",nodes:[],scenarios:[]}}}]);return true;},null);
  await openView(w,nav,deadline);
  for(const name of steps){
   if(nav==="Documents")await openIndex(w,"Document index");
   if(nav==="Knowledge"||nav==="Archive")await openIndex(w,"Record index");
   await press(w,name,!["UI/UX","Chat history","Local connection","Remote connection","Context inspector"].includes(name),deadline);
  }
  if(mode==="prototype"){
   await wait(w,()=>{const el=document.querySelector('[aria-label="UI/UX subtype filter"]');if(!el)return false;el.value="Prototype";el.dispatchEvent(new Event("change",{bubbles:true}));return true;},null,"prototype filter",deadline);
   await press(w,"New entity",false,deadline);
   await wait(w,button,{name:"Import implementation capture",partial:false,act:false},"prototype editor",deadline);
  }
  if(READY[scenario])await wait(w,selector=>{const el=document.querySelector(selector);return !!el&&el.getClientRects().length>0;},READY[scenario],"expected "+scenario+" screen",deadline);
  if(scenario==="chronology")await wait(w,button,{name:"Fixture decision",partial:true,act:false},"chronology results",deadline);
  if(scenario==="github")await wait(w,button,{name:"Copy GitHub link",partial:false,act:false},"GitHub observation",deadline);
  if(scenario==="settings"){await press(w,"Advanced storage locations",false,deadline);await wait(w,()=>!!document.querySelector('[aria-label="MCP directory"]')?.getClientRects().length,null,"advanced settings",deadline);}
  }
  // Compare settled frames from both the app and the composition iframe.
  await evaluate(w,async({canonicalPrototype,interactive})=>{
   const frame=canonicalPrototype?document.querySelector('.design-viewer iframe[title="Composition viewport"]')?.contentDocument:null;
   const documents=frame?[document,frame]:[document];
   const renderFrame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   await Promise.all(documents.map(doc=>doc.fonts.ready));
   await renderFrame();
   if(!interactive){
    const finite=[];
    for(const animation of documents.flatMap(doc=>doc.getAnimations())){
     if(!Number.isFinite(animation.effect?.getComputedTiming().endTime)){
      animation.pause();animation.currentTime=0;
     }else if(animation.playState==="running"||animation.pending)finite.push(animation.finished);
    }
    await Promise.allSettled(finite);
    await renderFrame();
   }
   return true;
  },{canonicalPrototype,interactive});
  const errors=await evaluate(w,()=>window.__uxLabFixture.errors(),null);
  if(errors.length)throw Error("Fixture rejected renderer calls: "+errors.join("; ").slice(0,350));
  const inspection=await evaluate(w,analyzeDom,{deep:true,maxNodes:3500,maxFindings:80,canonicalPrototype});
  inspection.findings=inspection.findings.map(normalizeFinding);
  if(inspection.theme!==theme)throw Error("Fixture theme did not match requested theme");
  if(!interactive&&(inspection.viewport.width!==width||inspection.viewport.height!==height))throw Error("Renderer did not reach requested viewport "+viewport);
  // Verify the visible workspace rather than the mounted hidden Knowledge page.
  const expectedPage=prototype?"UI/UX":({"documents":"Knowledge","registers":"Knowledge","work-items":"Work items","chat-coordinator":"Chat Coordinator","ai-local":"AI context","ai-remote":"AI context","ai-inspector":"AI context","ui-ux":"UI/UX","ui-ux-catalogue":"UI/UX","ui-ux-data-table":"UI/UX","archive":"Archive"})[scenario]||VIEWS[scenario][0];
  if(!canonicalPrototype&&inspection.activePage.toLowerCase()!==expectedPage.toLowerCase())throw Error("Expected workspace "+expectedPage+"; visible workspace: "+inspection.activePage);
  if(interactive){if(liveReference&&!liveReference.isDestroyed())liveReference.destroy();liveReference=w;w.once("closed",()=>{parent?.removeListener("closed",closeWithParent);if(liveReference===w)liveReference=null;});w.setTitle("Architect — Live reference (synthetic data)");if(w.getParentWindow()?.id!==parent.id)throw Error("Live reference owner mismatch");showTestWindow(w,testMode);keep=true;return {opened:true,scenario,version:app.getVersion(),windowId:w.id};}
  let crop;
  if(prototype)crop=await evaluate(w,()=>{const el=document.querySelector(".design-viewer .studio-frame");const r=el.getBoundingClientRect(),x=Math.max(0,Math.ceil(r.left)),y=Math.max(0,Math.ceil(r.top));return{x,y,width:Math.floor(Math.min(innerWidth,r.right))-x,height:Math.floor(Math.min(innerHeight,r.bottom))-y};},null);
  if(crop&&(!crop.width||!crop.height))throw Error("Prototype frame is not visible");
  let image;
  if(debuggerOwned){
   const bounds=crop||{x:0,y:0,width,height};
   const shot=await w.webContents.debugger.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip:{...bounds,scale:1}});
   image=nativeImage.createFromBuffer(Buffer.from(shot.data,"base64"));
  }else image=await w.webContents.capturePage(crop,{stayHidden:true});
  if(image.isEmpty())throw Error("Empty Electron capture");
  let bytes=image.toPNG();
  const expected=crop||{width,height};if(bytes.readUInt32BE(16)!==expected.width||bytes.readUInt32BE(20)!==expected.height)throw Error("Capture does not match rendered viewport");
  // Preserve actual rendered pixels whenever within the evidence limit.
  // If downscaling is necessary, record the true output dimensions.
  while(bytes.length>2*1024*1024||image.getSize().width>4096||image.getSize().height>4096){
   const size=image.getSize();if(size.width<500)throw Error("Capture exceeds image budget");
   image=image.resize({width:Math.floor(size.width*.8)});bytes=image.toPNG();
  }
  let compositionSource;
  if(!prototype&&["ui-ux","ui-ux-catalogue","ui-ux-data-table","chronology"].includes(scenario)){
   if(scenario==="chronology"){
   await press(w,"Design chronology from source",false,deadline);
   await press(w,"Open Prototype Studio",false,deadline);
   await press(w,"Composition source",false,deadline);
   await press(w,"Export composition JSON",false,deadline);
   compositionSource=await evaluate(w,()=>document.querySelector('textarea[aria-label="Composition source JSON"]')?.value||"",null);
   }else compositionSource=await evaluate(w,()=>window.__uxLabFixture.readCatalogueSource(),null);
   const source=JSON.parse(compositionSource);
   if(Buffer.byteLength(compositionSource)>250000||source.format!=="architect-composition-v1"||source.frame.width!==width||source.frame.height!==height||!source.nodes?.length)throw Error("Invalid actual source acquisition");
   const sourceErrors=await evaluate(w,()=>window.__uxLabFixture.errors(),null);if(sourceErrors.length)throw Error("Source acquisition fixture rejected calls: "+sourceErrors.join("; ").slice(0,350));
  }
  const id=randomUUID(),size={width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};if(size.width*size.height>16000000)throw Error("Capture dimensions exceed image limit");
  return {id,scenario,theme,viewport:inspection.viewport,imageSize:size,source:prototype?"electron-declarative-prototype":"electron-renderer-fixture",...(prototype?{prototypeId,revision,screen}:{}),version:app.getVersion(),createdAt:new Date().toISOString(),sha256:createHash("sha256").update(bytes).digest("hex"),inspection,bytes,...(compositionSource?{compositionSource}: {})};
 };
 try{return await Promise.race([work(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("Visual capture timed out")),16000);})]);}
 finally{clearTimeout(timer);if(!keep)parent?.removeListener("closed",closeWithParent);if(debuggerOwned&&!w.isDestroyed()&&w.webContents.debugger.isAttached())w.webContents.debugger.detach();if(!keep&&!w.isDestroyed())w.destroy();if(activeWindow===w)activeWindow=null;if(owner.window===w)owner.window=null;}
}
function meta(v){return {id:v.id,scenario:v.scenario,theme:v.theme,viewport:v.viewport,imageSize:v.imageSize,source:v.source,...(v.prototypeId?{prototypeId:v.prototypeId,revision:v.revision,screen:v.screen}:{}),version:v.version,createdAt:v.createdAt,sha256:v.sha256,findings:v.inspection.findings.length,hasCompositionSource:!!v.compositionSource};}
class VisualLab{
 constructor({core,projectId,temp,architectureShared,architectureWrite,mutated,isActive}){Object.assign(this,{core,projectId,temp,architectureShared,architectureWrite,mutated,isActive});this.captures=new Map();this.window=null;this.job=null;this.closed=false;this.running=false;}
 ensure(){if(this.closed||!this.isActive())throw Error("Visual Lab grant revoked");}
 get(id){this.ensure();if(typeof id!=="string"||!this.captures.has(id))throw Error("Capture not available in this grant");return this.captures.get(id);}
 dispose(){this.closed=true;if(this.job?.status==="running")this.job.status="cancelled";if(this.window&&!this.window.isDestroyed())this.window.destroy();this.captures.clear();}
 async capture(a,internal=false){
  this.ensure();if(this.running||!internal&&this.job?.status==="running")throw Error("Visual capture already running");
  this.running=true;
  try{const v=await render(this,a);this.ensure();this.captures.set(v.id,v);while(this.captures.size>CAP)this.captures.delete(this.captures.keys().next().value);return meta(v);}
  finally{this.running=false;}
 }
 async capturePrototype(a){
  this.ensure();if(!this.architectureShared)throw Error("Architecture read sharing is required for saved prototypes");
  if(typeof a.id!=="string"||typeof a.revision!=="string"||typeof a.screen!=="string"||!THEMES.includes(a.theme)||!SIZES.includes(a.viewport))throw Error("Choose an exact prototype revision, screen, theme and viewport");
  const current=await this.core.call("architecture.get",{projectId:this.projectId,id:a.id});this.ensure();
  if(current.archived)throw Error("Restore archived prototype before rendering");
  const record=current.revision===a.revision?current:await this.core.call("architecture.revision",{projectId:this.projectId,id:a.id,revision:a.revision});this.ensure();
  const ui=record.model?.ui;if(record.archived||ui?.subtype!=="Prototype"||record.revision!==a.revision)throw Error("Invalid prototype revision");
  const names=ui.frames?.length?ui.frames.map(f=>f.name):[...new Set((ui.nodes||[]).map(n=>n.screen||"Main"))];
  if(!names.length)names.push("Main");
  if(!names.includes(a.screen))throw Error("Unknown prototype screen");
  // Only the chosen validated declarative model goes into the isolated renderer.
  // Never send source files, images, other records, credentials or application code.
  const prototype={revision:record.revision,model:{ui:{key:ui.key,subtype:"Prototype",provenance:"Declared",scenarios:[],nodes:ui.nodes||[],frames:ui.frames,initialScreen:a.screen,theme:"Current"}}};
  return this.capture({scenario:"prototype:"+a.id+":"+a.screen,prototype,prototypeId:a.id,revision:a.revision,screen:a.screen,theme:a.theme,viewport:a.viewport});
 }
 start(a){
  this.ensure();if(this.running||this.job?.status==="running")throw Error("Visual audit already running");
  if(!["quick","deep"].includes(a.profile)||!THEMES.includes(a.theme)||!SIZES.includes(a.viewport))throw Error("Invalid audit configuration");
  const scenarios=a.profile==="quick"?QUICK:Object.keys(VIEWS);
  const job=this.job={id:randomUUID(),status:"running",total:scenarios.length,completed:0,errors:[],captures:[]};
  // This is a cancellable ordinary in-app development job, not an AI approval workflow.
  void (async()=>{for(const scenario of scenarios){
   if(this.closed||job.status!=="running")break;
   try{const v=await this.capture({scenario,theme:a.theme,viewport:a.viewport},true);job.captures.push(v.id);}
   catch(e){if(!this.closed)job.errors.push({scenario,message:String(e.message||e).slice(0,200)});}
   job.completed++;
  }if(job.status==="running")job.status=job.errors.length?"completed-with-errors":"completed";})();
  return {...job,note:"Poll ui_list; each capture is actual fixture-rendered Electron content."};
 }
 async attach(a){
  this.ensure();if(!this.architectureWrite)throw Error("Architecture write sharing is required");
  const v=this.get(a.captureId),current=await this.core.call("architecture.get",{projectId:this.projectId,id:a.id});
  if(current.archived||current.revision!==a.revision||current.model?.ui?.subtype!=="Prototype")throw Error("Choose a current Prototype and exact revision");
  const ui=current.model.ui,assets=ui.assets||[];
  if(assets.some(x=>x.hash===v.sha256))return {saved:false,alreadyAttached:true,id:a.id,revision:current.revision,sha256:v.sha256};
  if(assets.length>=12)throw Error("Prototype already contains twelve images");
  const caption=(v.prototypeId?"Rendered prototype r"+v.revision+" (simulation): ":"Observed Electron fixture: ")+v.scenario+" | "+v.theme+" | "+v.viewport.width+"×"+v.viewport.height+" | Architect "+v.version;
  const lines=[caption,v.createdAt,"SHA-256 "+v.sha256,...v.inspection.findings.slice(0,5).map(f=>f.severity+" "+f.rule+": "+String(f.message).slice(0,120))];
  const observations=[ui.observations,lines.join("\n")].filter(Boolean).join("\n\n");
  if(Buffer.byteLength(observations)>2048)throw Error("Observations are full; choose another prototype");
  const dir=await mkdtemp(join(this.temp,"ux-capture-"));
  try{
   const path=join(dir,"capture.png");await writeFile(path,v.bytes,{flag:"wx",mode:0o600});this.ensure();
   const asset=await this.core.call("architecture.ui.asset.import",{projectId:this.projectId,path});
   if(asset.hash!==v.sha256)throw Error("Unexpected stored image fingerprint");this.ensure();
   const result=await this.core.call("architecture.shared.update",{projectId:this.projectId,id:a.id,revision:a.revision,architectureWrite:true,patch:{model:{...current.model,ui:{...ui,assets:[...assets,{hash:asset.hash,caption,markers:[]}],observations,theme:ui.theme||v.theme,viewport:ui.viewport||v.viewport.width+"x"+v.viewport.height}}}});
   this.mutated({type:"architecture",projectId:this.projectId,id:result.id,revision:result.revision});return result;
  }finally{await rm(dir,{recursive:true,force:true});}
 }
 async call(method,a){
  this.ensure();
  if(method==="ui.list")return {scenarios:Object.keys(VIEWS),themes:THEMES,viewports:SIZES,captures:[...this.captures.values()].map(meta),job:this.job,note:"Synthetic fixture data only; no access to the user's live project or desktop."};
  if(method==="ui.capture")return this.capture(a);
  if(method==="ui.capture_prototype")return this.capturePrototype(a);
  if(method==="ui.run_tests")return this.start(a);
  if(method==="ui.cancel"){if(this.job?.status==="running")this.job.status="cancelled";if(this.window&&!this.window.isDestroyed())this.window.destroy();return {cancelled:true};}
  if(method==="ui.attach")return this.attach(a);
  const v=this.get(a.id);
  if(method==="ui.inspect")return {...meta(v),...(v.compositionSource?{compositionSource:JSON.parse(v.compositionSource)}:{}),coverage:v.inspection.coverage,activePage:v.inspection.activePage,regions:v.inspection.metrics.regions.slice(0,12),findings:v.inspection.findings.slice(0,30),truncated:v.inspection.findings.length>30};
  if(method==="ui.screenshot")return {...meta(v),imageBase64:v.bytes.toString("base64")};
  if(method==="ui.compare"){
   const prior=this.get(a.baselineId),x=v.imageSize,y=prior.imageSize;
   const crossSource=!!v.prototypeId!==!!prior.prototypeId;
   if((!crossSource&&v.scenario!==prior.scenario)||v.theme!==prior.theme||v.viewport.width!==prior.viewport.width||v.viewport.height!==prior.viewport.height||x.width!==y.width||x.height!==y.height)throw Error("Compare matching scenario (or explicit prototype/implementation pair), theme and dimensions");
   const before=nativeImage.createFromBuffer(prior.bytes).toBitmap(),after=nativeImage.createFromBuffer(v.bytes).toBitmap();if(before.length!==after.length||before.length!==x.width*x.height*4)throw Error("Incompatible pixel buffers");let changed=0,exact=0,maxDelta=0;
   for(let i=0;i<before.length;i+=4){const delta=Math.max(Math.abs(before[i]-after[i]),Math.abs(before[i+1]-after[i+1]),Math.abs(before[i+2]-after[i+2]),Math.abs(before[i+3]-after[i+3]));if(delta>0)exact++;if(delta>16)changed++;maxDelta=Math.max(maxDelta,delta);}
   return {id:v.id,baselineId:prior.id,comparison:crossSource?"prototype-to-implementation":"same-scenario",changedPixels:changed,ratio:changed/(x.width*x.height),exactChangedPixels:exact,exactRatio:exact/(x.width*x.height),maxDelta,note:"Exact differences are unmasked; changedPixels retains the historical threshold of 16. Match fixture data and state before interpreting parity."};
  }
  throw Error("Unknown Visual Lab operation");
 }
}
// Trusted local renderer API: fixed scenarios only; no project or arbitrary code input.
let localTail=Promise.resolve();
function installedScreen(args,interactive=false,parent=null,testMode){
 // One local renderer request at a time; remote grants remain independent.
 const job=localTail.then(()=>renderInstalledScreen(args,interactive,parent,testMode));localTail=job.catch(()=>{});return job;
}
async function renderInstalledScreen({scenario,theme,viewport},interactive=false,parent=null,testMode){
 if(parent?.isDestroyed())throw Error("Reference owner closed");
 if(!Object.hasOwn(VIEWS,scenario)||!THEMES.includes(theme)||!SIZES.includes(viewport))throw Error("Unknown installed screen, theme or viewport");
 const v=await render({window:null},{scenario,theme,viewport},interactive,parent,testMode);
 if(interactive)return v;
 return {...meta(v),mime:"image/png",hex:v.bytes.toString("hex")};
}
module.exports={VisualLab,VIEWS,SIZES,THEMES,installedScreen};
