"use strict";
// Project source inventory comes from the existing Rust repository index.
// The trusted desktop broker never imports project JS. The user explicitly
// approves the external local developer toolchain; it is not an OS sandbox.
const fs=require("node:fs"),fsp=require("node:fs/promises"),path=require("node:path"),http=require("node:http"),{randomUUID,randomBytes,createHash}=require("node:crypto"),{execFile}=require("node:child_process");
const {validateManifest,validateComposition,validateScenario,validateInteraction,validateFrame,validateRoute}=require("./external-preview.cjs");
const hash=v=>createHash("sha256").update(v).digest("hex");
const ensure=(v,m)=>{if(!v)throw Error(m);};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const safePath=(root,rel)=>{ensure(typeof rel==="string"&&rel.length<4096&&!rel.includes("\\")&&!rel.startsWith("/")&&!rel.split("/").some(s=>!s||s==="."||s===".."||s.includes(":")),"Invalid indexed source path");const p=path.resolve(root,...rel.split("/")),r=path.relative(root,p);ensure(r&&!r.startsWith(".."+path.sep)&&r!==".."&&!path.isAbsolute(r),"Source outside project");return p;};
const canonical=p=>process.platform==="win32"?p.toLowerCase():p;
const allowed=f=>!/(?:^|\/)(?:\.git|node_modules|dist|build|target|coverage|\.env[^/]*|\.npmrc|\.yarnrc[^/]*|secrets?|credentials?|\.architect-ucs[^/]*)(?:\/|$)/i.test(f)&&/\.(?:[cm]?[jt]sx?|css|scss|sass|less|json|jsonc|html|svg|png|jpe?g|gif|webp|woff2?|ttf|ico|wasm|webmanifest|yaml|yml)$/i.test(f);
async function readIndexed(root,item){const p=safePath(root,item.path),real=await fsp.realpath(p);ensure(canonical(real)===canonical(p),"Linked source paths are not acquired");const info=await fsp.stat(real);ensure(info.isFile()&&info.size<=2*1024*1024,"Unsupported indexed source");const b=await fsp.readFile(real);ensure(typeof item.hash==="string"&&hash(b)===item.hash,"Indexed source changed: "+item.path);return b;}
function environment(){const env={};for(const k of Object.keys(process.env))if(["path","systemroot","windir","comspec","pathext","temp","tmp","tmpdir","home","userprofile","localappdata"].includes(k.toLowerCase()))env[k]=process.env[k];env.CI="1";env.NODE_ENV="production";return env;}
class AutomaticPreviewClient{
 constructor({cache,core,rootFor,node="node",workerPath=path.join(__dirname,"ucs-auto-worker.cjs"),electron=null}){this.cache=cache;this.core=core;this.rootFor=rootFor;this.node=node;this.workerPath=workerPath;this.electron=electron;this.state=null;this.epoch=0;this.children=new Set();this.windows=new Set();this.servers=new Set();this.queue=Promise.resolve();}
 status(p){return this.state?.projectId===p&&this.state.discovery?structuredClone(this.state.discovery.manifest):null;}
 require(p){ensure(this.state?.projectId===p&&this.state.discovery,"Discover UI for this project first");return this.state;}
 assertCurrent(s){ensure(this.state===s&&s.epoch===this.epoch,"Selected project changed");}
 disconnect(){this.epoch++;const old=this.state;this.state=null;for(const child of this.children)child.kill();for(const w of this.windows)if(!w.isDestroyed())w.destroy();for(const server of this.servers)server.close();this.children.clear();this.windows.clear();this.servers.clear();if(old){const pending=this.queue;void pending.catch(()=>{}).then(()=>fsp.rm(old.directory,{recursive:true,force:true,maxRetries:3}).catch(()=>{}));}}
 async inventory(p){
  let s=await this.core("repository.status",{projectId:p});ensure(s.attached,"Attach a local source root first");
  if(!s.hasSnapshot||s.watchPending){if(s.status!=="scanning"&&!s.busy)try{await this.core("repository.scan",{projectId:p,full:false});}catch(e){if(!/already running/i.test(String(e)))throw e;}for(let i=0;i<120;i++){s=await this.core("repository.status",{projectId:p});if(s.hasSnapshot&&s.status!=="scanning"&&!s.watchPending)break;if(s.status==="error"||s.status==="unavailable")throw Error(s.error||"Repository index unavailable");await delay(500);}}
  ensure(s.hasSnapshot&&s.generation&&!s.partial,"Complete the repository index before automatic acquisition");
  const items=[];let offset=0;for(let page=0;page<400;page++){const r=await this.core("repository.list",{projectId:p,query:"",limit:100,offset,generation:s.generation});ensure(r.generation===s.generation&&!r.partial,"Repository snapshot changed or incomplete");for(const f of r.items)if(allowed(f.path)&&f.hash)items.push(f);if(r.nextOffset===null){offset=null;break;}ensure(r.nextOffset>offset,"Invalid repository pagination");offset=r.nextOffset;}
  ensure(offset===null&&items.length<=4000,"Project acquisition exceeds supported source inventory");return {generation:s.generation,items};
 }
 async connect(projectId){
  this.disconnect();const epoch=this.epoch,root=await fsp.realpath(await this.rootFor(projectId));ensure(epoch===this.epoch,"Selected project changed");
  const inventory=await this.inventory(projectId);ensure(epoch===this.epoch,"Selected project changed");
  const cache=path.join(this.cache,"ucs-auto");await fsp.mkdir(cache,{recursive:true});const dir=await fsp.mkdtemp(path.join(await fsp.realpath(cache),"project-"));
  const stage=path.join(dir,"source"),state={projectId,epoch,root,directory:dir,stage,inventory,discovery:null,sessions:new Map(),builds:new Map()};this.state=state;
  try{
   await fsp.mkdir(stage);let total=0;for(const item of inventory.items){this.assertCurrent(state);const bytes=await readIndexed(root,item);total+=bytes.length;ensure(total<=64*1024*1024,"Project source exceeds acquisition budget");const dest=safePath(stage,item.path);await fsp.mkdir(path.dirname(dest),{recursive:true});await fsp.writeFile(dest,bytes,{flag:"wx"});}
   const packageFile=path.join(stage,"package.json"),packageJson=fs.existsSync(packageFile)?JSON.parse(await fsp.readFile(packageFile,"utf8")):{};const isReact=!!(packageJson.dependencies?.react||packageJson.devDependencies?.react);
   if(isReact){const deps=await fsp.realpath(path.join(root,"node_modules")).catch(()=>null);ensure(deps,"Install the project's locked dependencies first; discovery does not install or run scripts");
   ensure((await fsp.stat(deps)).isDirectory(),"Project dependencies unavailable");await fsp.symlink(deps,path.join(stage,"node_modules"),process.platform==="win32"?"junction":"dir");}
   await fsp.writeFile(path.join(dir,"worker.cjs"),await fsp.readFile(this.workerPath),{flag:"wx"});await fsp.writeFile(path.join(dir,"ucs-auto-html.cjs"),await fsp.readFile(path.join(path.dirname(this.workerPath),"ucs-auto-html.cjs")),{flag:"wx"});
   if(isReact)await this.completeImports(state);await this.rediscover(state);return structuredClone(state.discovery.manifest);
  }catch(e){if(this.state===state)this.disconnect();throw e;}
 }
 async completeImports(s){
  const paths=new Set(s.inventory.items.map(x=>x.path));let added=0,total=0;
  for(let pass=0;pass<8;pass++){
   const missing=await this.worker(s,{op:"imports",files:[...paths]});let progress=0;
   for(const candidates of missing){this.assertCurrent(s);const found=[];for(const rel of candidates){if(!allowed(rel)||paths.has(rel))continue;const target=safePath(s.root,rel);let info;try{info=await fsp.lstat(target);}catch{continue;}if(!info.isFile()||info.isSymbolicLink()||info.size>2*1024*1024)continue;const actual=await fsp.realpath(target);if(canonical(actual)!==canonical(target))continue;found.push({rel,target});}if(found.length!==1)continue;const {rel,target}=found[0],bytes=await fsp.readFile(target);added++;total+=bytes.length;ensure(added<=128&&total<=16*1024*1024,"Explicit local dependency closure too large");const dest=safePath(s.stage,rel);await fsp.mkdir(path.dirname(dest),{recursive:true});await fsp.writeFile(dest,bytes,{flag:"wx"});s.inventory.items.push({path:rel,hash:hash(bytes),size:bytes.length,kind:"text",dependency:true});paths.add(rel);progress++;}
   if(!progress)return;
  }
  throw Error("Explicit local dependency closure exceeds depth limit");
 }
 async worker(s,config){
  this.assertCurrent(s);const id=randomUUID(),input=path.join(s.directory,id+".json"),output=path.join(s.directory,id+".out.json");await fsp.writeFile(input,JSON.stringify({...config,root:s.stage,projectId:s.projectId}),{flag:"wx"});
  try{await new Promise((resolve,reject)=>{const child=execFile(this.node,[path.join(s.directory,"worker.cjs"),input,output],{cwd:s.stage,env:environment(),windowsHide:true,timeout:120000,maxBuffer:2*1024*1024},(err,_stdout,stderr)=>{this.children.delete(child);if(err)reject(Error("Automatic UI "+config.op+" failed: "+String(stderr||err.message).slice(-1800)));else resolve();});this.children.add(child);});this.assertCurrent(s);const info=await fsp.stat(output);ensure(info.size<=12*1024*1024,"Acquisition result too large");return JSON.parse(await fsp.readFile(output,"utf8"));}
  finally{await Promise.all([input,output].map(f=>fsp.rm(f,{force:true}).catch(()=>{})));}
 }
 async rediscover(s){const result=await this.worker(s,{op:"discover",files:s.inventory.items.map(f=>f.path)});result.manifest=validateManifest(result.manifest,s.projectId);for(const r of result.routes){const valid=validateRoute(result.manifest,{key:r.key,label:r.label,revision:r.revision,composition:r.composition,scenario:r.scenario});Object.assign(r,valid);}this.assertCurrent(s);s.discovery=result;}
 async screens(p){const s=this.require(p);return s.discovery.routes.map(({key,label,revision})=>({key,label,revision}));}
 async acquire(p,key){const s=this.require(p),r=s.discovery.routes.find(r=>r.key===key);ensure(r,"Unknown project screen");return validateRoute(s.discovery.manifest,{key:r.key,label:r.label,revision:r.revision,composition:r.composition,scenario:r.scenario});}
 async queued(fn){const next=this.queue.then(fn,fn);this.queue=next.catch(()=>{});return next;}
 async compiled(s,composition,scenario,routeKey,newRoute){
  const k=hash(JSON.stringify([s.discovery.manifest.revision,composition,scenario,routeKey,newRoute]));if(s.builds.has(k))return s.builds.get(k);
  const out=path.join(s.directory,"build-"+k.slice(0,20));const result=await this.worker(s,{op:"build",discovery:s.discovery,composition,scenario,routeKey,newRoute,out});const entry=safePath(out,result.entry);ensure(fs.existsSync(entry),"Generated application entry missing");const compiled={out,entry:result.entry,route:result.route,patches:result.patches};s.builds.set(k,compiled);return compiled;
 }
 async serve(s,compiled){
  const token=randomBytes(16).toString("hex"),prefix="/"+token+"/",mime={".html":"text/html; charset=utf-8",".js":"application/javascript",".mjs":"application/javascript",".css":"text/css",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp",".woff":"font/woff",".woff2":"font/woff2",".wasm":"application/wasm"};
  const server=http.createServer(async(req,res)=>{try{const u=new URL(req.url,"http://127.0.0.1");ensure(req.method==="GET"&&u.pathname.startsWith(prefix),"Unavailable");const rel=decodeURIComponent(u.pathname.slice(prefix.length))||compiled.entry,p=safePath(compiled.out,rel),actual=await fsp.realpath(p);ensure(canonical(actual)===canonical(p),"Unavailable");const st=await fsp.stat(actual);ensure(st.isFile()&&st.size<=20*1024*1024,"Unavailable");const bytes=await fsp.readFile(actual);res.writeHead(200,{"Content-Type":mime[path.extname(p).toLowerCase()]||"application/octet-stream","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'self' data: blob:; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'"});res.end(bytes);}catch{if(!res.headersSent)res.writeHead(404);res.end();}});
  this.servers.add(server);await new Promise((r,j)=>{server.once("error",j);server.listen(0,"127.0.0.1",r);});this.assertCurrent(s);const origin="http://127.0.0.1:"+server.address().port;return {server,origin,url:origin+prefix+compiled.entry};
 }
 async mount(s,composition,scenario,compiled){
  const {BrowserWindow,session}=this.electron||require("electron"),endpoint=await this.serve(s,compiled),partition=session.fromPartition("architect-aua-"+randomUUID(),{cache:false});
  partition.setPermissionRequestHandler((_w,_p,cb)=>cb(false));partition.setPermissionCheckHandler(()=>false);partition.webRequest.onBeforeRequest({urls:["<all_urls>"]},(details,cb)=>{const u=details.url;cb({cancel:!(u.startsWith(endpoint.origin+"/")||u.startsWith("data:")||u.startsWith("blob:"+endpoint.origin+"/"))});});
  const w=new BrowserWindow({show:false,frame:false,useContentSize:true,width:scenario.width,height:scenario.height,paintWhenInitiallyHidden:true,webPreferences:{session:partition,nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false,offscreen:{deviceScaleFactor:1}}});this.windows.add(w);w.webContents.setWindowOpenHandler(()=>({action:"deny"}));w.webContents.on("will-navigate",e=>e.preventDefault());w.webContents.on("will-attach-webview",e=>e.preventDefault());
  const close=()=>{this.windows.delete(w);this.servers.delete(endpoint.server);endpoint.server.close();};w.once("closed",close);const errors=[];w.webContents.on("console-message",(_e,detail)=>{if(detail?.level==="error"&&errors.length<8)errors.push(detail.message);});
  try{const dbg=w.webContents.debugger;dbg.attach("1.3");await dbg.sendCommand("Emulation.setDeviceMetricsOverride",{width:scenario.width,height:scenario.height,deviceScaleFactor:1,mobile:false,screenWidth:scenario.width,screenHeight:scenario.height});await dbg.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-color-scheme",value:scenario.theme}]});await w.loadURL(endpoint.url+(compiled.route?"#/"+compiled.route:""));this.assertCurrent(s);
   for(let i=0;i<60;i++){if(await w.webContents.executeJavaScript(s.discovery.kind==="html"?"!!document.body?.firstElementChild":"!!document.querySelector('#root')?.firstElementChild"))break;if(i===59)throw Error("Project did not mount: "+errors.join("; "));await delay(100);}
   return {window:w,composition,scenario,route:compiled.route,close};
  }catch(e){if(!w.isDestroyed())w.destroy();else close();throw e;}
 }
 async capture(s,state,id){
  const w=state.window;await w.webContents.executeJavaScript("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
  let geometry=state.route?[{id:state.composition.rootId,x:0,y:0,width:state.scenario.width,height:state.scenario.height}]:await w.webContents.executeJavaScript("Array.from(document.querySelectorAll('[data-ucs-node]')).map(el=>{const r=document.createRange();r.selectNodeContents(el);const b=getComputedStyle(el).display===\"contents\"?r.getBoundingClientRect():el.getBoundingClientRect(),x=Math.max(0,b.left),y=Math.max(0,b.top);return {id:el.dataset.ucsNode,x,y,width:Math.min(innerWidth,b.right)-x,height:Math.min(innerHeight,b.bottom)-y}}).filter(g=>g.width>0&&g.height>0)");
  const ids=new Set(state.composition.nodes.map(n=>n.id));geometry=geometry.filter(g=>ids.has(g.id));
  const shot=await w.webContents.debugger.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip:{x:0,y:0,width:state.scenario.width,height:state.scenario.height,scale:1}}),m=s.discovery.manifest;this.assertCurrent(s);
  return validateFrame({format:"architect-project-preview-v1",projectId:s.projectId,libraryId:m.libraryId,libraryRevision:m.revision,sessionId:id,width:state.scenario.width,height:state.scenario.height,pngBase64:shot.data,geometry},m,state.composition,state.scenario,id);
 }
 async render(p,raw,rawScenario){const s=this.require(p);return this.queued(async()=>{this.assertCurrent(s);const composition=validateComposition(s.discovery.manifest,raw),scenario=validateScenario(rawScenario),compiled=await this.compiled(s,composition,scenario),state=await this.mount(s,composition,scenario,compiled),id=randomUUID();try{const frame=await this.capture(s,state,id);s.sessions.set(id,state);while(s.sessions.size>4){const first=s.sessions.keys().next().value,old=s.sessions.get(first);s.sessions.delete(first);if(!old.window.isDestroyed())old.window.destroy();}return frame;}catch(e){if(!state.window.isDestroyed())state.window.destroy();throw e;}});}
 async interact(p,id,raw){const s=this.require(p);return this.queued(async()=>{this.assertCurrent(s);const state=s.sessions.get(id);ensure(state,"Preview session unavailable");const action=validateInteraction(s.discovery.manifest,state.composition,raw);ensure(action.event==="activate","Unsupported project event");await state.window.webContents.executeJavaScript("Array.from(document.querySelectorAll('[data-ucs-node]')).find(el=>el.dataset.ucsNode==="+JSON.stringify(action.nodeId)+")?.querySelector('button,[role=button]')?.click()");return this.capture(s,state,id);});}
 async plan(p,input){const s=this.require(p);return this.queued(async()=>{this.assertCurrent(s);const r=s.discovery.routes.find(r=>r.key===input.key),create=input.expectedRevision===null;ensure(create?!r:r&&r.revision===input.expectedRevision,"Source revision conflict; rediscover");const c=validateComposition(s.discovery.manifest,input.composition),scenario=validateScenario(input.scenario),patches=await this.worker(s,{op:"patch",discovery:s.discovery,composition:c,routeKey:r?.key,newRoute:create?{key:input.key,label:input.label,composition:c,scenario}:undefined});for(const patch of patches){const target=safePath(s.root,patch.path);if(patch.hash===null)ensure(!fs.existsSync(target),"Source already exists: "+patch.path);else{const current=await fsp.readFile(target);ensure(hash(current)===patch.hash,"Source revision changed: "+patch.path);}}return patches.map(x=>({path:x.path,before:(x.before||"").slice(0,32000),after:x.after.slice(0,32000)}));});}
 async apply(p,input){
  const s=this.require(p);return this.queued(async()=>{
   this.assertCurrent(s);const r=s.discovery.routes.find(r=>r.key===input.key),create=input.expectedRevision===null;ensure(create?!r:r&&r.revision===input.expectedRevision,"Source revision conflict; rediscover before applying");ensure(typeof input.key==="string"&&/^[a-z][a-z0-9._-]{0,127}$/.test(input.key)&&typeof input.label==="string"&&input.label.trim()&&input.label.length<=64,"Invalid route identity");const composition=validateComposition(s.discovery.manifest,input.composition),scenario=validateScenario(input.scenario),compiled=await this.compiled(s,composition,scenario,r?.key,create?{key:input.key,label:input.label,composition,scenario}:undefined),patches=compiled.patches;
   ensure(patches.length<=1,"Only a single source-file edit is supported");if(!patches.length)return this.acquire(p,input.key);const stagedView=await this.mount(s,composition,scenario,compiled);try{await this.capture(s,stagedView,randomUUID());}finally{if(!stagedView.window.isDestroyed())stagedView.window.destroy();}
   const patch=patches[0],live=safePath(s.root,patch.path),stage=safePath(s.stage,patch.path),newFile=patch.hash===null;ensure(canonical(await fsp.realpath(await this.rootFor(p)))===canonical(s.root),"Project root changed");
   if(newFile){ensure(!fs.existsSync(live)&&!fs.existsSync(stage)&&canonical(await fsp.realpath(path.dirname(live)))===canonical(path.dirname(live)),"New source already exists or path is linked");}
   else{const real=await fsp.realpath(live);ensure(canonical(real)===canonical(live)&&hash(await fsp.readFile(live))===patch.hash,"Source revision conflict; rediscover");}
   for(const item of s.inventory.items){this.assertCurrent(s);if(item.path!==patch.path)await readIndexed(s.root,item);}
   const before=s.discovery,oldInventory=s.inventory.items.slice(),restore=async()=>{if(newFile)await fsp.rm(stage,{force:true});else await fsp.writeFile(stage,patch.before,"utf8");s.inventory.items=oldInventory;s.discovery=before;};
   await fsp.writeFile(stage,patch.after,newFile?{encoding:"utf8",flag:"wx"}:"utf8");if(newFile)s.inventory.items.push({path:patch.path,hash:hash(Buffer.from(patch.after)),size:Buffer.byteLength(patch.after),kind:"text"});
   try{await this.rediscover(s);ensure(s.discovery.manifest.revision===before.manifest.revision&&s.discovery.routes.some(route=>route.key===input.key),"Source edit changes library contract; rediscover into a new study");}catch(e){await restore();throw e;}
   this.assertCurrent(s);const tmp=path.join(path.dirname(live),".ucs-"+randomUUID()+".tmp");try{await fsp.writeFile(tmp,patch.after,{encoding:"utf8",flag:"wx"});this.assertCurrent(s);if(newFile){await fsp.copyFile(tmp,live,fs.constants.COPYFILE_EXCL);}else{ensure(hash(await fsp.readFile(live))===patch.hash,"Source changed before apply");await fsp.rename(tmp,live);}}catch(e){await restore();throw e;}finally{await fsp.rm(tmp,{force:true}).catch(()=>{});}
   const item=s.inventory.items.find(x=>x.path===patch.path);if(item)item.hash=hash(Buffer.from(patch.after,"utf8"));s.builds.clear();return this.acquire(p,input.key);
  });
 }
}
module.exports={AutomaticPreviewClient};
