"use strict";
const fs=require("node:fs"),fsp=require("node:fs/promises"),path=require("node:path"),{spawn}=require("node:child_process"),{randomUUID}=require("node:crypto"),{fileURLToPath}=require("node:url");
const {validateComposition,validateScenario,validateInteraction,validateFrame}=require("./external-preview.cjs");
const {hash,patchRoute,newViewSource,LIB,nativeNames,nativeAttrs,TEXT,FRAGMENT,SRC,OPAQUE}=require("./ucs-auto-analysis.cjs");
const {patchHtml,newHtmlSource}=require("./ucs-auto-html.cjs");
const slash=s=>s.replace(/\\/g,"/"),json=v=>JSON.stringify(v).replace(/</g,"\\u003c").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029");
const MAX_FILES=10000,MAX_BYTES=128*1024*1024;
function ensure(v,m){if(!v)throw Error(m);}
function inside(root,target){const rel=path.relative(root,target);return rel!==""&&!rel.startsWith(".."+path.sep)&&rel!==".."&&!path.isAbsolute(rel);}
function safeRelative(rel){return typeof rel==="string"&&rel.length<4096&&!path.isAbsolute(rel)&&!rel.split(/[\\/]/).some(p=>!p||p==="."||p===".."||p.includes(":"))&&!/(^|\/)(\.git|node_modules|\.env[^/]*|\.npmrc|\.ssh|secrets?|credentials?)(\/|$)|\.(pem|key|pfx|p12)$/i.test(slash(rel));}
async function safeFile(root,rel){
 ensure(safeRelative(rel),"Unsafe source path");let current=root;
 for(const part of rel.split("/")){current=path.join(current,part);const st=await fsp.lstat(current);ensure(!st.isSymbolicLink(),"Linked source is unavailable");}
 const real=await fsp.realpath(current);ensure(inside(root,real),"Source escapes project");const st=await fsp.stat(real);ensure(st.isFile(),"Source is not a regular file");return real;
}
async function inventory(core,projectId){
 let offset=0,project;
 do{const page=await core.call("project.list",{offset,limit:100});project=page.items.find(p=>p.id===projectId);if(project)break;offset=page.nextOffset;}while(offset!==null);
 ensure(project?.root,"Attach a local source root before Discover UI");
 const root=await fsp.realpath(project.root);let status=await core.call("repository.status",{projectId});
 if(!status.hasSnapshot||status.watchPending||status.watchFaulted||status.status!==undefined){if(status.status!=="scanning")await core.call("repository.scan",{projectId});for(let i=0;i<120;i++){await new Promise(r=>setTimeout(r,250));status=await core.call("repository.status",{projectId});if(status.hasSnapshot&&status.status!=="scanning")break;}}
 ensure(status.hasSnapshot&&!status.partial,"Repository index unavailable or incomplete; refresh Repository first");
 const files=[];offset=0;let generation=status.generation;
 do{const page=await core.call("repository.list",{projectId,generation,offset,limit:100});ensure(page.generation===generation&&!page.partial,"Repository changed during discovery");files.push(...page.items);ensure(files.length<=MAX_FILES,"Project exceeds automatic acquisition file limit");offset=page.nextOffset;}while(offset!==null);
 return {root,files,generation};
}
function diffText(before,after){const a=before.split("\n"),b=after.split("\n");let start=0,end=0;while(start<a.length&&start<b.length&&a[start]===b[start])start++;while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++;return ["@@ line "+(start+1)+" @@",...a.slice(Math.max(0,start-2),start).map(l=>"  "+l),...a.slice(start,a.length-end).map(l=>"- "+l),...b.slice(start,b.length-end).map(l=>"+ "+l),...a.slice(a.length-end,a.length-end+2).map(l=>"  "+l)].join("\n").slice(0,32000);}
function allowedEnvironment(temp){const out={};for(const k of ["PATH","Path","SystemRoot","SYSTEMROOT","WINDIR","COMSPEC","ComSpec","PATHEXT","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS"])if(process.env[k])out[k]=process.env[k];return {...out,TEMP:temp,TMP:temp,TMPDIR:temp,HOME:temp,USERPROFILE:temp,APPDATA:temp,LOCALAPPDATA:temp,ELECTRON_RUN_AS_NODE:"1",NODE_ENV:"production",CI:"1"};}
class AutomaticPreviewClient{
 constructor({core,cache,compilerPath,approve,executable=process.execPath,worker=path.join(__dirname,"ucs-auto-worker.cjs"),browser}){Object.assign(this,{core,cache,compilerPath,approve,executable,worker,browser});this.current=null;this.epoch=0;this.queue=Promise.resolve();this.windows=new Set();this.states=new Map();this.children=new Set();this.discoveries=new Set();this.cleanups=new Set();}
 status(p){return this.current?.projectId===p?structuredClone(this.current.analysis.manifest):null;}
 require(p){ensure(this.current?.projectId===p,"Discover UI for this project first");return this.current;}
 disconnect(){
  this.epoch++;
  const old=this.current;
  this.current=null;
  for(const child of this.children)try{child.kill();}catch{}
  this.children.clear();
  for(const w of this.windows)try{if(!w.isDestroyed())w.destroy();}catch{}
  this.windows.clear();
  this.states.clear();
  if(old){
   const cleanup=this.queue.finally(()=>fsp.rm(old.work,{recursive:true,force:true,maxRetries:3,retryDelay:50})).catch(()=>{});
   this.cleanups.add(cleanup);
   void cleanup.then(()=>this.cleanups.delete(cleanup));
  }
 }
 pendingCleanup(){
  const pending=[...this.discoveries,...this.cleanups];
  return pending.length?Promise.allSettled(pending):null;
 }
 async enqueue(fn){const next=this.queue.then(fn,fn);this.queue=next.catch(()=>{});return next;}
 async workerCall(stage,operation,extra={},epoch=this.epoch){
  ensure(epoch===this.epoch,"Project changed");const id=randomUUID(),request=path.join(stage.work,id+".json"),output=operation==="inspect"?path.join(stage.work,id+".result.json"):path.join(stage.work,id);
  await fsp.writeFile(request,JSON.stringify({operation,root:stage.root,projectId:stage.projectId,files:stage.files,compilerPath:this.compilerPath,output,...extra}),{flag:"wx"});
  try{
   ensure(epoch===this.epoch,"Project changed");
   await new Promise((resolve,reject)=>{
   const child=spawn(this.executable,[this.worker,request],{cwd:stage.root,env:allowedEnvironment(stage.work),windowsHide:true,stdio:["ignore","ignore","pipe"]});this.children.add(child);
   let stderr="";child.stderr.on("data",b=>{stderr=(stderr+b.toString()).slice(-4000);});const timer=setTimeout(()=>{child.kill();reject(Error("Project build timed out"));},120000);
   child.once("error",e=>{clearTimeout(timer);this.children.delete(child);reject(e);});child.once("exit",code=>{clearTimeout(timer);this.children.delete(child);if(code===0)resolve();else reject(Error("Project "+operation+" failed: "+stderr.slice(-2500)));});
  });ensure(epoch===this.epoch,"Project changed");if(operation==="inspect"){const result=JSON.parse(await fsp.readFile(output,"utf8"));await fsp.unlink(output);return result;}return output;}
  finally{await fsp.rm(request,{force:true});}
 }
 discover(projectId){
  const operation=this.discoverProject(projectId);
  this.discoveries.add(operation);
  const finished=()=>this.discoveries.delete(operation);
  void operation.then(finished,finished);
  return operation;
 }
 async discoverProject(projectId){
  this.disconnect();const epoch=this.epoch,info=await inventory(this.core,projectId);ensure(epoch===this.epoch,"Project changed");
  // No target package code has run before the user approves this exact root.
  ensure(await this.approve(info.root),"Project execution declined");ensure(epoch===this.epoch,"Project changed");
  const projectCache=path.join(this.cache,"ucs-auto",projectId);
  await fsp.mkdir(projectCache,{recursive:true});
  // Electron loads preview files by URL on Windows. Keep generated segments
  // short so a nested user-selected cache does not exhaust the path budget.
  let work=await fsp.mkdtemp(path.join(projectCache,"run-"));
  const files=[];let total=0;
  try{
   work=fs.realpathSync.native(work);
   const root=path.join(work,"source");
   await fsp.mkdir(root);
   for(const f of info.files){if(!safeRelative(f.path)||!f.hash||f.size>16*1024*1024)continue;total+=f.size;ensure(total<=MAX_BYTES,"Project exceeds staging size limit");const actual=await safeFile(info.root,f.path),bytes=await fsp.readFile(actual);ensure(hash(bytes)===f.hash,"Source changed since indexing: "+f.path);const dest=path.join(root,f.path);await fsp.mkdir(path.dirname(dest),{recursive:true});await fsp.writeFile(dest,bytes,{flag:"wx"});files.push({path:f.path,hash:f.hash});}
   // The repository index deliberately omits vendor directories. A trusted
   // local build may still need a specifically imported vendored module.
   // Follow only literal relative source imports into vendor, not arbitrary
   // ignored directories; never follow links or include secret paths.
   const ts=require(this.compilerPath),known=new Set(files.map(f=>f.path));let vendorBytes=0;
   for(let i=0;i<files.length;i++){const f=files[i];if(!/\.[cm]?[jt]sx?$/.test(f.path))continue;const data=await fsp.readFile(path.join(root,f.path),"utf8");for(const item of ts.preProcessFile(data,true,true).importedFiles){const spec=item.fileName;if(!spec.startsWith(".")||spec.includes("\\")||spec.includes("?")||spec.includes("#"))continue;const rel=path.posix.normalize(path.posix.join(path.posix.dirname(f.path),spec));if(!safeRelative(rel)||!rel.split("/").includes("vendor")||!/\.[cm]?[jt]sx?$|\.css$|\.json$/.test(rel)||known.has(rel))continue;let actual;try{actual=await safeFile(info.root,rel);}catch{continue;}const bytes=await fsp.readFile(actual);vendorBytes+=bytes.length;ensure(bytes.length<=2*1024*1024&&vendorBytes<=8*1024*1024&&files.length<MAX_FILES&&total+vendorBytes<=MAX_BYTES,"Imported vendor source exceeds staging budget");const dest=path.join(root,rel);await fsp.mkdir(path.dirname(dest),{recursive:true});await fsp.writeFile(dest,bytes,{flag:"wx"});files.push({path:rel,hash:hash(bytes),runtimeDependency:true});known.add(rel);}}
   const packageFile=path.join(root,"package.json"),pkg=fs.existsSync(packageFile)?JSON.parse(await fsp.readFile(packageFile,"utf8")):{},deps={...pkg.dependencies,...pkg.devDependencies};
   if(deps.react&&deps.vite){const installed=await fsp.realpath(path.join(info.root,"node_modules")).catch(()=>null);ensure(installed&&inside(info.root,installed),"Install the project's locked dependencies before real preview");
   await fsp.symlink(installed,path.join(root,"node_modules"),process.platform==="win32"?"junction":"dir");}
   const stage={projectId,root,work,sourceRoot:info.root,files,generation:info.generation};stage.analysis=await this.workerCall(stage,"inspect",{},epoch);ensure(stage.analysis.manifest.components.length>0&&epoch===this.epoch,"Discovery returned no UI components");
   this.current=stage;return structuredClone(stage.analysis.manifest);
  }catch(e){try{await fsp.rm(work,{recursive:true,force:true});}catch{}throw e;}
 }
 async screens(p){const s=this.require(p);return s.analysis.routes.map(({key,label,revision})=>({key,label,revision}));}
 async acquire(p,key){const s=this.require(p),r=s.analysis.routes.find(r=>r.key===key);ensure(r,"Unknown discovered screen");const live=await safeFile(s.sourceRoot,r.path);ensure(hash(await fsp.readFile(live))===r.sourceHash,"Source changed; run Discover UI again");return structuredClone({key:r.key,label:r.label,revision:r.revision,composition:r.composition,scenario:r.scenario});}
 entry(stage,composition,scenario,route){
  const a=stage.analysis,used=new Set(composition.nodes.map(n=>n.componentKey)),components=route?[]:a.components.filter(c=>used.has(c.key)),imports=components.map((c,i)=>"import {"+(c.exportName==="default"?"default":c.exportName)+" as C"+i+"} from "+json("./"+c.path)+";").join("\n");
  const appearance=a.sourceAppearance,css=(appearance?.styles||a.styles).map(p=>"import "+json("./"+p)+";").join("\n"),defs=components.map((c,i)=>json(c.key)+":{component:C"+i+",fixture:"+json(c.fixture)+",callbacks:"+json(c.callbacks)+",children:"+c.children+"}").join(",");
  const routeImport=route?"import {"+(route.exportName==="default"?"default":route.exportName)+" as ActualView} from "+json("./"+route.path)+";\n":"";
  const appearanceImport=appearance?.kind==="architect-shell"?"import {ShellSurface as SourceAppearance} from "+json("./"+appearance.path)+";\n":"";
  const rootNode=composition.nodes.find(n=>n.id===composition.rootId);
  const ownShell=appearance?.componentKey===rootNode?.componentKey;
  const renderView=route?"h(ActualView,props)":"tree(graph.rootId)";
  const wrap=appearance?.kind==="architect-shell"&&!ownShell?"h(SourceAppearance,{fullLayout:true,appearance:{theme:scenario.theme,density:'comfortable',accent:'blue',scale:{heading:1,description:1,detail:1}}},"+renderView+")":route?renderView:"h('div',{className:"+json(a.themeClass)+",'data-theme':scenario.theme},"+renderView+")";
  const code="import React from 'react'; import {createRoot} from 'react-dom/client';\n"+css+"\n"+imports+"\n"+appearanceImport+routeImport+"\n"+
   "const components={"+defs+"};const graph="+json(composition)+",scenario="+json(scenario)+",byId=new Map(graph.nodes.map(n=>[n.id,n]));const h=React.createElement;const native="+json(nativeAttrs)+";const library="+json(LIB)+";\n"+
   "function revive(v){if(v&&typeof v==='object'){if(v.$callback===true)return ()=>{};if(Array.isArray(v))return v.map(revive);return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,revive(x)]));}return v;}\n"+
   "function tree(id){const n=byId.get(id),children=(n.slots.body||[]).map(tree);if(n.componentKey==="+json(TEXT)+")return n.props.text;if(n.componentKey==="+json(FRAGMENT)+")return h(React.Fragment,{key:id},...children);if(n.componentKey==="+json(SRC)+"||n.componentKey==="+json(OPAQUE)+")throw Error('Source-only node cannot be used in a new composition');const tag=n.componentKey.slice((library+'.native-').length);if(n.componentKey.startsWith(library+'.native-')){const p=Object.fromEntries(Object.entries(n.props).map(([k,v])=>[native[k]||k,v]));return h(tag,{...p,key:id,'data-external-node':id},...children);}const d=components[n.componentKey];if(!d)throw Error('Unknown component');const p={...revive(d.fixture),...n.props,key:id,'data-external-node':id};delete p.content;for(const name of d.callbacks)p[name]??=()=>{};if(d.children&&!children.length&&n.props.content!==undefined)children.push(n.props.content);return h(d.component,p,...children);}\n"+
   "document.documentElement.dataset.theme=scenario.theme;document.body.dataset.theme=scenario.theme;const root=createRoot(document.getElementById('root'));"+
   (route?"const props=revive("+json(route.fixture)+");if(Object.hasOwn(props,'theme'))props.theme=scenario.theme;":"")+"root.render("+wrap+");"+
   "window.__ucsReady=true;";
  return code;
 }
 async build(stage,composition,scenario,route,epoch,instrument=true){
  if(stage.analysis.framework==="static-html"){const output=await fsp.mkdtemp(path.join(stage.work,"view-"));try{for(const f of stage.files){const target=path.join(output,f.path);await fsp.mkdir(path.dirname(target),{recursive:true});await fsp.copyFile(path.join(stage.root,f.path),target);}const plan=route?{path:route.path,after:patchHtml(route,stage.analysis.manifest,composition,await fsp.readFile(path.join(stage.root,route.path),"utf8"),{instrument})}:newHtmlSource(stage.analysis,{key:"ucs-preview-"+randomUUID(),label:"Preview",composition},{instrument});const file=path.join(output,plan.path);const secured=plan.after.replace(/<head\b[^>]*>/i,m=>m+'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'none\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; font-src \'self\' data:; connect-src \'none\'; object-src \'none\'; base-uri \'none\'">');await fsp.writeFile(file,secured);return {output,file};}catch(e){await fsp.rm(output,{recursive:true,force:true});throw e;}}
  const name=".ucs-preview-"+randomUUID(),entry=name+".tsx",html=name+".html",file=route?path.join(stage.root,route.path):null,source=file?await fsp.readFile(file,"utf8"):null;
  try{
   if(route)await fsp.writeFile(file,patchRoute(route,stage.analysis.manifest,composition,source,{instrument}));
   await fsp.writeFile(path.join(stage.root,entry),this.entry(stage,composition,scenario,route),{flag:"wx"});
   await fsp.writeFile(path.join(stage.root,html),'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:; font-src \'self\' data:; connect-src \'none\'; object-src \'none\'; base-uri \'none\'"></head><body style="margin:0"><div id="root"></div><script type="module" src="./'+entry+'"></script></body></html>',{flag:"wx"});
   const output=await this.workerCall(stage,"build",{entry:html},epoch);return {output,file:path.join(output,html)};
  }finally{if(file)await fsp.writeFile(file,source);await fsp.rm(path.join(stage.root,entry),{force:true});await fsp.rm(path.join(stage.root,html),{force:true});}
 }
 async mount(stage,graph,scenario,route,epoch,instrument=true){
  const bundle=await this.build(stage,graph,scenario,route,epoch,instrument),{BrowserWindow,session}=this.browser||require("electron");
  ensure(epoch===this.epoch,"Project changed");const partition=session.fromPartition("architect-ucs-auto-"+randomUUID(),{cache:false});
  partition.setPermissionRequestHandler((_w,_p,cb)=>cb(false));partition.setPermissionCheckHandler(()=>false);partition.on("will-download",e=>e.preventDefault());
  partition.webRequest.onBeforeRequest((d,cb)=>{try{const u=new URL(d.url);if(u.protocol==="data:"){cb({cancel:false});return;}if(u.protocol!=="file:"){cb({cancel:true});return;}const target=fs.realpathSync(fileURLToPath(u));cb({cancel:!inside(bundle.output,target)});}catch{cb({cancel:true});}});
  const w=new BrowserWindow({show:false,frame:false,useContentSize:true,width:scenario.width,height:scenario.height,paintWhenInitiallyHidden:true,webPreferences:{session:partition,nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false,offscreen:{deviceScaleFactor:1}}});
  this.windows.add(w);w.webContents.setWindowOpenHandler(()=>({action:"deny"}));w.webContents.on("will-navigate",e=>e.preventDefault());w.webContents.on("will-attach-webview",e=>e.preventDefault());
  let error="";w.webContents.on("console-message",(_event,details)=>{if(details?.level==="error")error=(error+" "+details.message).slice(-2000);});
  try{await w.loadFile(bundle.file);const dbg=w.webContents.debugger;dbg.attach("1.3");await dbg.sendCommand("Emulation.setDeviceMetricsOverride",{width:scenario.width,height:scenario.height,deviceScaleFactor:1,mobile:false,screenWidth:scenario.width,screenHeight:scenario.height});await dbg.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
   for(let i=0;i<30;i++){const ready=await w.webContents.executeJavaScript(stage.analysis.framework==="static-html"?"document.readyState==='complete' && !!document.body":"!!window.__ucsReady && !!document.querySelector('#root')?.firstElementChild");if(ready)break;if(i===29)throw Error("Actual view failed to mount: "+error);await new Promise(r=>setTimeout(r,100));}
   return {window:w,composition:graph,scenario,bundle};
  }catch(e){this.windows.delete(w);if(!w.isDestroyed())w.destroy();await fsp.rm(bundle.output,{recursive:true,force:true});throw e;}
 }
 async capture(stage,state,id){
  const w=state.window;await w.webContents.executeJavaScript("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
  const geometry=await w.webContents.executeJavaScript("Array.from(document.querySelectorAll('[data-external-node]')).map(el=>{const r=el.getBoundingClientRect(),x=Math.max(0,r.left),y=Math.max(0,r.top);return {id:el.dataset.externalNode,x,y,width:Math.min(innerWidth,r.right)-x,height:Math.min(innerHeight,r.bottom)-y}}).filter(g=>g.width>0&&g.height>0)");
  const ids=new Set(state.composition.nodes.map(n=>n.id)),seen=new Set(),mapped=geometry.filter(g=>ids.has(g.id)&&!seen.has(g.id)&&seen.add(g.id));
  const shot=await w.webContents.debugger.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip:{x:0,y:0,width:state.scenario.width,height:state.scenario.height,scale:1}});
  const m=stage.analysis.manifest;return validateFrame({format:"architect-project-preview-v1",projectId:m.projectId,libraryId:m.libraryId,libraryRevision:m.revision,sessionId:id,width:state.scenario.width,height:state.scenario.height,pngBase64:shot.data,geometry:mapped},m,state.composition,state.scenario,id);
 }
 async release(state){this.windows.delete(state.window);if(!state.window.isDestroyed())state.window.destroy();await fsp.rm(state.bundle.output,{recursive:true,force:true}).catch(()=>{});}
 async render(p,raw,rawScenario){
  const stage=this.require(p),graph=validateComposition(stage.analysis.manifest,raw),scenario=validateScenario(rawScenario),epoch=this.epoch;
  return this.enqueue(async()=>{ensure(epoch===this.epoch,"Project changed");const route=stage.analysis.routes.find(r=>r.rootId===graph.rootId),id=randomUUID(),state=await this.mount(stage,graph,scenario,route,epoch);try{const frame=await this.capture(stage,state,id);ensure(epoch===this.epoch,"Project changed");this.states.set(id,state);while(this.states.size>3){const key=this.states.keys().next().value,old=this.states.get(key);this.states.delete(key);await this.release(old);}return frame;}catch(e){await this.release(state);throw e;}});
 }
 async interact(p,id,raw){const stage=this.require(p),epoch=this.epoch;return this.enqueue(async()=>{ensure(epoch===this.epoch,"Project changed");const state=this.states.get(id);ensure(state,"Preview session unavailable");const action=validateInteraction(stage.analysis.manifest,state.composition,raw);ensure(action.event==="activate","Unsupported inferred interaction");await state.window.webContents.executeJavaScript("Array.from(document.querySelectorAll('[data-external-node]')).find(el=>el.dataset.externalNode==="+json(action.nodeId)+")?.click()");return this.capture(stage,state,id);});}
 async plan(p,input){const s=this.require(p),r=s.analysis.routes.find(x=>x.key===input.key);if(input.expectedRevision===null){ensure(!r,"Project screen key already exists");const plan=s.analysis.framework==="static-html"?newHtmlSource(s.analysis,input):newViewSource(s.analysis,input),parent=path.dirname(path.join(s.sourceRoot,plan.path));ensure((parent===s.sourceRoot||inside(s.sourceRoot,parent))&&await fsp.realpath(parent)===parent,"New view directory is unavailable or linked");ensure(!fs.existsSync(path.join(s.sourceRoot,plan.path)),"New view source already exists");return {...plan,diff:diffText("",plan.after)};}ensure(r&&input.expectedRevision===r.revision,"Source revision conflict; reacquire before applying");const live=await safeFile(s.sourceRoot,r.path),source=await fsp.readFile(live,"utf8");ensure(hash(source)===r.sourceHash,"Source changed; reacquire before applying");const next=(s.analysis.framework==="static-html"?patchHtml:patchRoute)(r,s.analysis.manifest,input.composition,source);return {path:r.path,before:source,after:next,sourceHash:r.sourceHash,diff:diffText(source,next)};}
 async createView(s,input,plan,epoch){
  const live=path.join(s.sourceRoot,plan.path),staged=path.join(s.root,plan.path),oldFiles=s.files,oldAnalysis=s.analysis,scenario=validateScenario(input.scenario);
  ensure(!fs.existsSync(live)&&!fs.existsSync(staged),"New view source already exists");
  await fsp.writeFile(staged,plan.after,{flag:"wx"});s.files=[...s.files,{path:plan.path,hash:hash(plan.after)}];let committed=false;
  try{
   const next=await this.workerCall(s,"inspect",{},epoch);ensure(next.manifest.revision===oldAnalysis.manifest.revision,"New view changed project library contract");const route=next.routes.find(r=>r.key===input.key);ensure(route,"New view could not be acquired from generated source");
   s.analysis=next;const state=await this.mount(s,route.composition,scenario,route,epoch);try{await this.capture(s,state,randomUUID());}finally{await this.release(state);}
   const parent=path.dirname(live);ensure(epoch===this.epoch&&await fsp.realpath(parent)===parent&&!fs.existsSync(live),"New view destination changed");
   const temp=path.join(parent,"."+path.basename(live)+"."+randomUUID()+".tmp");try{await fsp.writeFile(temp,plan.after,{flag:"wx"});await fsp.link(temp,live);committed=true;}finally{await fsp.rm(temp,{force:true});}
   return {key:route.key,label:route.label,revision:route.revision,composition:route.composition,scenario};
  }finally{if(!committed){s.files=oldFiles;s.analysis=oldAnalysis;await fsp.rm(staged,{force:true});}}
 }
 async apply(p,input){
  const s=this.require(p),epoch=this.epoch;return this.enqueue(async()=>{ensure(epoch===this.epoch,"Project changed");const route=s.analysis.routes.find(x=>x.key===input.key);const plan=await this.plan(p,input);if(input.expectedRevision===null)return this.createView(s,input,plan,epoch);ensure(route&&input.expectedRevision===route.revision,"Source revision conflict; reacquire before applying");
   const graph=validateComposition(s.analysis.manifest,input.composition),scenario=validateScenario(input.scenario),state=await this.mount(s,graph,scenario,route,epoch);try{await this.capture(s,state,randomUUID());}finally{await this.release(state);}
   const live=await safeFile(s.sourceRoot,plan.path);ensure(epoch===this.epoch&&hash(await fsp.readFile(live))===plan.sourceHash,"Source changed before apply");
   const staged=path.join(s.root,plan.path);await fsp.writeFile(staged,plan.after);let result;
   try{result=await this.workerCall(s,"inspect",{},epoch);ensure(result.manifest.revision===s.analysis.manifest.revision,"Edit unexpectedly changed library contract");const next=result.routes.find(x=>x.key===route.key);ensure(next,"Edited view could not be reacquired");}catch(e){await fsp.writeFile(staged,plan.before);throw e;}
   const temp=path.join(path.dirname(live),"."+path.basename(live)+"."+randomUUID()+".tmp");try{await fsp.writeFile(temp,plan.after,{flag:"wx"});ensure(epoch===this.epoch&&hash(await fsp.readFile(live))===plan.sourceHash,"Source changed before apply");await fsp.rename(temp,live);}catch(e){await fsp.writeFile(staged,plan.before);throw e;}finally{await fsp.rm(temp,{force:true});}
   s.analysis=result;s.files=s.files.map(f=>f.path===plan.path?{...f,hash:hash(plan.after)}:f);const next=result.routes.find(x=>x.key===route.key);return {key:next.key,label:next.label,revision:next.revision,composition:next.composition,scenario};
  });
 }
}
module.exports={AutomaticPreviewClient,inventory};
