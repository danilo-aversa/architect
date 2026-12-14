// A revision is mounted as in-memory responses, never as a path on the host.
// All durable source reads go through Core's project and revision boundary.
const {app,protocol,session,BrowserWindow,webContents}=require("electron");
const {join,extname}=require("node:path");
const {existsSync,readFileSync,renameSync}=require("node:fs");
const {createHash,randomUUID}=require("node:crypto");
const {Worker}=require("node:worker_threads");
const {presentation,restorePresentation,replaceStyles}=require("./prototype-document.cjs");
const {mimeFor,assetModule,JS,CSS_MODULE,applicationRoots}=require("./prototype-compiler.cjs");
const SCHEME="architect-prototype",PARTITION="persist:lab",REV=/^[1-9]\d{0,18}$/;
const LEGACY_PARTITION="persist:architect-executable-prototypes";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest=value=>createHash("sha256").update(value).digest("hex");
const originFor=(project,id)=>SCHEME+"://p-"+digest(project+"/"+id).slice(0,48)+".invalid";
const limits={bytes:(Number(process.env.ARCHITECT_PROTOTYPE_BUILD_MB)||96)*1024*1024,ms:Math.min(120000,Math.max(3000,Number(process.env.ARCHITECT_PROTOTYPE_BUILD_MS)||25000))};
const safePrefs={nodeIntegration:false,nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false,allowRunningInsecureContent:false,plugins:false,experimentalFeatures:false,navigateOnDragDrop:false,disableBlinkFeatures:"WebUSB,WebBluetooth,Serial,HID,DirectSockets,WebTransport,WebRTC,PeerConnection,Presentation,PaymentRequest,FileSystemAccessLocal,ClipboardCustomFormats"};
const csp="default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'none'; child-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'; sandbox allow-scripts allow-same-origin allow-forms";
const headers={"Content-Security-Policy":csp,"Permissions-Policy":"clipboard-read=(), clipboard-write=(), camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), hid=(), payment=(), publickey-credentials-get=(), screen-wake-lock=(), local-network-access=()","Referrer-Policy":"same-origin","X-Content-Type-Options":"nosniff","Cache-Control":"no-store","Cross-Origin-Resource-Policy":"same-origin"};
// The only child documents are Architect's own opaque image renderers.
// A source, pin or URL can never supply HTML or a filesystem path for a frame.
const renderers=new Set(["mermaid-layout.html","drawing-layout.html"]),loadedLayouts=new Map();
function packagedLayout(name){
 if(!renderers.has(name))throw Error("Unknown layout");
 if(!loadedLayouts.has(name)){
  const bytes=readFileSync(join(__dirname,"../../build/renderer",name));
  const hash=bytes.toString("utf8",0,512).match(/script-src '(sha256-[a-zA-Z0-9+/]{43}=)'/)?.[1];
  if(!hash)throw Error("Invalid packaged layout");
  const policy="sandbox allow-scripts; default-src 'none'; script-src '"+hash+"'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
  loadedLayouts.set(name,{bytes,policy});
 }
 return loadedLayouts.get(name);
}
function imageLayouts(manifest,origin,revision,page,files){
 const layouts=new Map();
 const directory=page.slice(0,page.lastIndexOf("/")+1);
 const sources=[...(manifest.libraryPins||[])];
 if(manifest.provenance?.acquisition==="repository-v1")sources.push(manifest.provenance);
 for(const source of sources)if(Array.isArray(source?.imageLayouts)){
  for(const name of source.imageLayouts){
   if(!renderers.has(name))continue;
   if(files.has(directory+name))throw Error("Entry conflicts with packaged layout: "+name);
   const path=(directory+name).split("/").map(encodeURIComponent).join("/");
   layouts.set(origin+"/.architect/r/"+revision+"/"+path,name);
  }
 }
 return layouts;
}
function allowLayoutFrame(record,url,parent){
 const revision=parent&&/^\/\.architect\/r\/(\d+)\//.exec(parent.pathname)?.[1];
 return revision&&parent.protocol===url.protocol&&parent.host===url.host&&record?.revisions.get(revision)?.layouts.has(url.href);
}
function registerPrototypeScheme(){protocol.registerSchemesAsPrivileged([{scheme:SCHEME,privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,codeCache:false}}]);}
function scope(p){
 if(!uuid.test(p?.projectId)||!uuid.test(p?.id))throw Error("Invalid prototype identity");
 return originFor(p.projectId,p.id);
}
function contentScopeId(target){
 const documentId=target.documentId??"knowledge";
 if((documentId!=="knowledge"&&!uuid.test(documentId))||!uuid.test(target.parentId)||!uuid.test(target.blockId)||!REV.test(target.parentRevision))throw Error("Invalid content source identity");
 const hash=digest("content/"+documentId+"/"+target.parentId+"/"+target.blockId);
 return [hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join("-");
}
function decodePath(pathname){
 const parts=pathname.split("/").map(part=>decodeURIComponent(part));
 if(parts.some((p,i)=>i>0&&((!p&&i!==parts.length-1)||p==="."||p===".."||/[\\/\x00-\x1f]/.test(p))))throw Error("Invalid source path");
 return parts.slice(1).join("/");
}
function timed(p,ms,label,abort){
 let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>{reject(Error(label));abort?.();},ms);})]).finally(()=>clearTimeout(timer));
}
function compiler(files,manifest,vendor,priorKeys,priorStyles,signal){
 const file=app.isPackaged?join(process.resourcesPath,"prototype-runtime","prototype-compiler.cjs"):join(__dirname,"prototype-compiler.cjs");
 const compilerPath=app.isPackaged?join(process.resourcesPath,"ucs-typescript","typescript.js"):require.resolve("typescript");
 const worker=new Worker(file,{workerData:{files,manifest,vendor,priorKeys,priorStyles,compilerPath},resourceLimits:{maxOldGenerationSizeMb:256}});
 const stop=()=>void worker.terminate();signal?.addEventListener("abort",stop,{once:true});
 return timed(new Promise((resolve,reject)=>{
  worker.once("error",reject);worker.once("exit",()=>reject(Error("Prototype compilation stopped")));
  worker.once("message",m=>m.error?reject(Error(m.error)):resolve(m.result));
  if(signal?.aborted)stop();
 }),limits.ms,"Prototype compiler timed out",stop).finally(()=>{signal?.removeEventListener("abort",stop);stop();});
}
function inspectorAt({x,y}){
 let el=document.elementFromPoint(x,y);while(el?.shadowRoot?.elementFromPoint){const inner=el.shadowRoot.elementFromPoint(x,y);if(!inner||inner===el)break;el=inner;}
 const chain=[];for(let e=el;e&&chain.length<64;e=e.parentElement||e.getRootNode()?.host)chain.push(e);
 // Canvas/WebGL applications can publish backing-pixel rectangles for logical
 // scene objects. Unmapped pixels retain the ordinary canvas element identity.
 const canvas=chain.find(e=>e.localName==="canvas"&&e.hasAttribute("data-architect-objects"));
 if(canvas){
  const registration=canvas.getAttribute("data-architect-objects");
  if(registration.length<=65536){
   try{
    const objects=JSON.parse(registration),r=canvas.getBoundingClientRect();
    const quad=canvas.getBoxQuads?.({box:"content"})?.[0];
    const axisAligned=chain.every(e=>{const t=getComputedStyle(e).transform;if(t==="none")return true;const m=new DOMMatrixReadOnly(t);return m.is2D&&!m.b&&!m.c&&m.a>0&&m.d>0;});
    if((quad||axisAligned)&&Array.isArray(objects)&&objects.length<=512&&r.width>0&&r.height>0&&canvas.width&&canvas.height){
     const a=quad?.p1||{x:r.x,y:r.y},b=quad?.p2||{x:r.right,y:r.y},d=quad?.p4||{x:r.x,y:r.bottom};
     const m=new DOMMatrix([ (b.x-a.x)/canvas.width,(b.y-a.y)/canvas.width,(d.x-a.x)/canvas.height,(d.y-a.y)/canvas.height,a.x,a.y ]);
     const local=new DOMPoint(x,y).matrixTransform(m.inverse());
     const hits=objects.filter(o=>o&&typeof o.anchor==="string"&&[o.x,o.y,o.width,o.height].every(Number.isFinite)&&o.width>0&&o.height>0&&local.x>=o.x&&local.y>=o.y&&local.x<o.x+o.width&&local.y<o.y+o.height);
     if(hits.length>1)return {ambiguity:"Overlapping logical canvas objects"};
     if(hits.length===1){const o=hits[0],corners=[[0,0],[o.width,0],[0,o.height],[o.width,o.height]].map(([dx,dy])=>new DOMPoint(o.x+dx,o.y+dy).matrixTransform(m)),xs=corners.map(v=>v.x),ys=corners.map(v=>v.y);
      return {anchor:o.anchor,instance:typeof o.instance==="string"?o.instance:undefined,label:String(o.label||o.anchor).slice(0,128),rect:{x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys)}};
     }
    }
   }catch{}
  }
 }
 const control=chain.find(e=>e.matches('button,input,select,textarea,a[href],summary,[role="button"],[role="combobox"],[role="menuitem"],[role="option"]'));
 const element=control?.closest("[data-architect-id]")||chain.find(e=>e.hasAttribute("data-architect-id"));
 if(!element)return null;
 const anchor=element.getAttribute("data-architect-id"),instance=chain.find(e=>e.hasAttribute("data-architect-instance"))?.getAttribute("data-architect-instance")||undefined;
 const root=element.getRootNode();
 const candidates=root.querySelectorAll('[data-architect-id="'+CSS.escape(anchor)+'"]');
 if(candidates.length>1&&(!instance||Array.from(candidates).filter(e=>e.closest("[data-architect-instance]")?.getAttribute("data-architect-instance")===instance).length!==1))return {ambiguity:"Repeated element needs a unique instance key"};
 const rect=element.getBoundingClientRect();
 return {anchor,instance,label:(element.getAttribute("aria-label")||element.getAttribute("title")||anchor).slice(0,128),rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}};
}
function inspectWorld(wc,fn,args){
 return timed(wc.executeJavaScriptInIsolatedWorld(997,[{code:"("+fn.toString()+")("+JSON.stringify(args??null)+")"}]),3000,"Prototype inspection timed out");
}
function durablePartition(){
 // Shorten the per-origin LevelDB paths under Windows cache roots.
 const directory=join(app.getPath("sessionData"),"Partitions");
 const current=join(directory,PARTITION.slice("persist:".length));
 const legacy=join(directory,LEGACY_PARTITION.slice("persist:".length));
 if(existsSync(current)||!existsSync(legacy))return PARTITION;
 try{renameSync(legacy,current);return PARTITION;}
 catch(error){
  if(existsSync(current))return PARTITION;
  console.warn("Lab browser storage migration will be retried on restart:",error.message);
  return LEGACY_PARTITION;
 }
}
const runtimeSet=new Set();
function getRuntime(core){return [...runtimeSet].find(r=>r.core===core);}
class PrototypeRuntime{
 constructor({core,selected,notify}){
  this.core=core;this.selected=selected;this.notify=notify;this.live=new Map();this.guests=new Map();this.jobs=new Map();this.lastStatus=new Map();this.sharing=new Set();
  this.partitionName=durablePartition();
  this.partition=session.fromPartition(this.partitionName,{cache:false});this.configureSession(this.partition,this.live);
  runtimeSet.add(this);
 }
 vendorData(){
  if(!this.vendor){const dir=join(__dirname,"../../build/prototype-vendor");const manifest=JSON.parse(readFileSync(join(dir,"manifest.json"),"utf8"));
   const allowed=new Set(manifest.files),cache=new Map();
   // Only read the browser dependencies requested by a guest. Large font
   // families have many Unicode subsets that most previews never request.
   this.vendor={manifest,files:{get(name){
    if(!allowed.has(name))return;
    if(!cache.has(name))cache.set(name,readFileSync(join(dir,name)));
    return cache.get(name);
   }}};}
  return this.vendor;
 }
 configureSession(s,mounts){
  // Managed protocol responses stay local even offline. Network emulation and
  // the per-session deny rules also apply when guest code creates a worker.
  s.enableNetworkEmulation({offline:true});
  s.setPermissionRequestHandler((_wc,_perm,callback)=>callback(false));
  s.setPermissionCheckHandler(()=>false);s.setDevicePermissionHandler(()=>false);
  s.setDisplayMediaRequestHandler((_request,callback)=>callback({}));
  s.on("will-download",event=>event.preventDefault());
  s.webRequest.onBeforeRequest((d,callback)=>{
   let allowed=false;
   try{const u=new URL(d.url),origin=u.protocol+"//"+u.host,record=mounts.get(origin);
    const from=d.webContentsId&&webContents.fromId(d.webContentsId)?.getURL();
    const initiator=from&&from.startsWith(SCHEME+":")?new URL(from):null;
    allowed=!!record&&u.protocol===SCHEME+":"&&(!initiator||initiator.host===u.host)&&!u.username&&!u.password&&!u.port;
    // Chromium omits Sec-Fetch-Dest on our custom protocol. Enforce the
    // request type here, for both frame navigations and regular fetches.
    if(allowed&&d.resourceType==="subFrame")allowed=!!allowLayoutFrame(record,u,initiator);
    else if(allowed&&u.pathname.endsWith("-layout.html")){
     const revision=/^\/\.architect\/r\/(\d+)\//.exec(u.pathname)?.[1];
     if(record.revisions.get(revision)?.layouts.has(u.href))allowed=false;
    }
    // Computed imports and classic scripts can bypass the compiler. Only
    // redirect same-origin scripts, leaving fetches and media alone.
    if(allowed&&d.resourceType==="script"&&/^\?(raw|url|inline)$/.test(u.search)&&record.revisions.get(record.current)?.webRoot!==undefined){
     u.search="?module="+u.search.slice(1);
     return callback({redirectURL:u.href});
    }
    if((u.protocol==="data:"||u.protocol==="blob:")&&d.resourceType!=="mainFrame"&&d.resourceType!=="subFrame")allowed=!!initiator&&mounts.has(initiator.protocol+"//"+initiator.host);
   }catch{allowed=false;}
   callback({cancel:!allowed});
  });
  s.protocol.handle(SCHEME,req=>{
   try{
    const u=new URL(req.url),origin=u.protocol+"//"+u.host,scope=mounts.get(origin);
    if(!scope||req.method!=="GET"&&req.method!=="HEAD")return new Response(null,{status:403});
    let path=decodePath(u.pathname),bytes,mime,policy=csp;
    if(path.startsWith(".architect/vendor/")){
     bytes=this.vendorData().files.get(path.slice(".architect/vendor/".length));mime=mimeFor(path);
     if(bytes&&mime==="text/css"&&u.searchParams.has("module")){
      bytes=assetModule(path,bytes);mime="text/javascript";
     }
    }
    else{
     const versioned=/^\.architect\/r\/(\d+)\/(.+)$/.exec(path);
     const ref=/^\/\.architect\/r\/(\d+)\//.exec(new URL(req.referrer||origin).pathname);
     const rev=versioned?.[1]||ref?.[1]||scope.current;const built=scope.revisions.get(rev);if(!built)return new Response(null,{status:404});
     const name=built.layouts.get(u.href);
     if(name){
      const layout=packagedLayout(name);
      return new Response(req.method==="HEAD"?null:layout.bytes,{headers:{...headers,"Content-Type":"text/html","Content-Security-Policy":layout.policy}});
     }
     if(versioned)path=versioned[2];
     let asset=built.files.get(path);
     if(!versioned&&built.webRoot!==undefined){
      const root=built.webRoot;
      asset=built.files.get(root+path)??built.files.get(root+"public/"+path)??built.files.get("public/"+path)??asset;
     }else if(!asset&&versioned){
      const pin=built.pins.find(p=>path.startsWith(p.prefix));
      if(pin){
       const name=path.slice(pin.prefix.length),root=pin.prefix+pin.root;
       asset=built.files.get(root+name)??built.files.get(root+"public/"+name)??built.files.get(pin.prefix+"public/"+name);
      }
     }
     if(asset){
      mime=asset.mime;bytes=asset.bytes;
      const mode=u.searchParams.get("module");
      if(mode==="raw"||mode==="url"||(mode==="inline"&&mime==="text/css")||(mode===""&&!JS.test(path))){
       // Never serve injected fixture scripts, rewritten fonts or transpiled
       // output as source text. Only read from this exact revision's mount.
       if(mode==="raw")bytes=built.raw.get(asset.path).bytes;
       bytes=assetModule(asset.path,bytes,mode,asset.cssExports);mime="text/javascript";
      }else if(asset.scoped&&u.searchParams.has("scoped"))bytes=asset.scoped;
     }
     else if(path===built.page){bytes=built.html;mime="text/html";}
     // Same-origin history routes resolve to the entry page only on document requests.
     else if((req.headers.get("sec-fetch-dest")==="document"||req.headers.get("accept")?.includes("text/html"))&&!extname(path)){
      const page=built.files.get(built.page);bytes=page?.bytes||built.html;mime="text/html";
     }
     if(mime==="text/html"&&built.layouts.size)policy=csp.replace("frame-src 'none'","frame-src "+[...built.layouts.keys()].join(" "));
    }
    if(bytes==null)return new Response(null,{status:404,headers});
    return new Response(req.method==="HEAD"?null:bytes,{headers:{...headers,"Content-Security-Policy":policy,"Content-Type":mime,"Content-Length":String(Buffer.byteLength(bytes))}});
   }catch{return new Response(null,{status:400,headers});}
  });
 }
 guard(p){scope(p);if(this.selected()!==p.projectId)throw Error("Select the prototype project");}
 sourceReader(p){
  if(!p.contentTarget)return args=>this.core.call("architecture.prototype.source.read",{projectId:p.projectId,id:p.id,revision:p.revision,...args});
  const target=p.contentTarget;
  if(p.id!==contentScopeId(target))throw Error("Content source scope mismatch");
  const method=target.documentId?"document.section.blocks.read":"note.blocks.read";
  return async args=>{
   const response=await this.core.call(method,{projectId:p.projectId,documentId:target.documentId,id:target.parentId,
     revision:target.parentRevision,blockId:target.blockId,blockRevision:p.revision,view:"source",activeRuntime:true,
     path:args.path,sourceOffset:args.offset,sourceLimit:args.limit,encoding:args.encoding});
   if(!response?.source?.rootHash)throw Error("Executable content revision unavailable");
   return response.source;
  };
 }
 async available(p,check){
  check();
  if(p.contentTarget){await this.sourceReader(p)({limit:1});check();return null;}
  const current=await this.core.call("architecture.get",{projectId:p.projectId,id:p.id});
  check();if(current.archived||!current.model?.ui?.source)throw Error("Executable prototype unavailable");
  return current;
 }
 async snapshot(p,check,prior){
  const read=this.sourceReader(p);
  await this.available(p,check);
  let offset=0,manifest,rootHash;const files=new Map(),hashes=new Map();let total=0;
  do{const page=await read({offset,limit:512});check();manifest??=page.manifest;rootHash??=page.rootHash;
   if(page.rootHash!==rootHash)throw Error("Source tree changed");
   if(String(page.revision)!==p.revision)throw Error("Source revision changed");
   for(const f of page.items){
    // Imported library modules may carry nested acquisition baselines.
    if(/(?:^|\/)\.acquired\/[a-f0-9]{64}\.base$/.test(f.path))continue;
    if(files.has(f.path)||!Number.isSafeInteger(f.size)||f.size<0||(total+=f.size)>limits.bytes)throw Error("Source tree exceeds the configured build size");
    const previous=prior?.raw.get(f.path);
    const html=manifest?.provenance?.acquisition==="repository-v1"&&/\.html?$/i.test(f.path);
    let bytes,inlineModules,fixtureAt;
    if(previous?.hash===f.hash&&(!html||previous.inlineModules)){
     bytes=previous.bytes;
     if(html){inlineModules=previous.inlineModules;fixtureAt=previous.fixtureAt;}
    }else{
     const parts=[];let cursor=0;
     while(cursor<f.size){
      const block=await read({path:f.path,offset:cursor,limit:262144,encoding:"hex",...(html&&!cursor?{includeScriptRanges:true}:{})});check();
      if(html&&!cursor){inlineModules=block.inlineModules??[];fixtureAt=block.fixtureAt;}
      if(block.hash!==f.hash||block.offset!==cursor||typeof block.hex!=="string"||!block.hex.length||block.hex.length%2)throw Error("Incomplete source read: "+f.path);
      const part=Buffer.from(block.hex,"hex");if(!part.length||cursor+part.length>f.size)throw Error("Invalid source bytes");parts.push(part);cursor+=part.length;}
     bytes=Buffer.concat(parts,f.size);if(digest(bytes)!==f.hash)throw Error("Source hash mismatch: "+f.path);
    }
    hashes.set(f.path,f.hash);files.set(f.path,{path:f.path,bytes,hash:f.hash,mime:mimeFor(f.path),inlineModules,fixtureAt});
   }if(page.nextOffset!=null&&page.nextOffset<=offset)throw Error("Invalid tree cursor");offset=page.nextOffset;
  }while(offset!=null);
  if(!manifest?.entry||!files.has(manifest.entry))throw Error("Missing source entry");return {manifest,files,total,rootHash};
 }
 async build(p,{check=()=>this.guard(p),mounts=this.live,partition=this.partitionName,signal,startParameters}={}){
  const origin=scope(p);if(!REV.test(p.revision))throw Error("Choose an exact source revision");check();
  const priorScope=mounts.get(origin),prior=priorScope?.revisions.get(priorScope.current);
  const old=priorScope?.revisions.get(p.revision);
  const info=b=>{
   let page=b.page,query="",hash="";
   if(b.manifest.provenance?.acquisition==="repository-v1"){
    // Select a document from this exact revision, never an arbitrary URL.
    // The viewer, recorder replay and offscreen captures share this path.
    const selected=b.catalogue.scenarios.find(s=>s.id===p.scenarioId);
    const launch={...b.catalogue.defaults,...selected?.parameters,...startParameters};
    if(launch.acquiredPage!=null){
     page=launch.acquiredPage;
     if(!/\.html?$/i.test(page)||b.files.get(page)?.mime!=="text/html")throw Error("Choose a local acquired HTML page");
    }
    if(launch.acquiredQuery!=null){
     query=launch.acquiredQuery;
     if(!query.split("&").every(v=>/^(page|tab|section|view|lang|topic)=[A-Za-z0-9_-]+$/.test(v)))throw Error("Invalid acquired page query");
    }
    if(launch.acquiredHash!=null){
     hash=launch.acquiredHash;
     if(!/^#\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(hash))throw Error("Invalid acquired hash route");
    }
   }
   const url=new URL(origin+"/.architect/r/"+p.revision+"/"+page.split("/").map(encodeURIComponent).join("/"));
   url.search=query;url.hash=hash;
   for(const [k,value] of Object.entries(b.catalogue.defaults))url.searchParams.set("architect."+k,value);
   return {scenarios:b.catalogue.scenarios,rootHash:b.rootHash,src:url.href,partition,revision:p.revision,entry:b.manifest.entry,toolchain:b.toolchain};};
  const ticket=new AbortController();const stop=()=>ticket.abort();
  const key=mounts===this.live?origin:randomUUID();this.jobs.get(key)?.abort();this.jobs.set(key,ticket);signal?.addEventListener("abort",stop,{once:true});
  const valid=()=>{check();if(ticket.signal.aborted||signal?.aborted)throw Error("Superseded prototype build");};
  try{
   if(old){await this.available(p,valid);priorScope.current=p.revision;return info(old);}
   const {manifest,files:raw,total,rootHash}=await this.snapshot(p,valid,prior);valid();
   const v=this.vendorData().manifest,oldCache=prior?.transforms||new Map();
   const inputs=[...raw.values()].map(({path,hash,bytes,inlineModules})=>{
    if(JS.test(path)||CSS_MODULE.test(path)||inlineModules?.length||path.startsWith("vendor/")&&path.endsWith("/package.json")){
     return {path,hash,bytes,inlineModules};
    }
    return {path,hash};
   });
   const built=await compiler(inputs,manifest,v,[...oldCache.keys()],prior?.styleImports,ticket.signal);valid();
   const files=new Map(raw),compiled=new Map(built.output),transforms=new Map();
   for(const [path,key] of built.keys){const code=compiled.get(key)??oldCache.get(key);transforms.set(key,code);files.set(path,{...raw.get(path),mime:JS.test(path)?"text/javascript":"text/html",bytes:Buffer.from(code)});}
   for(const {path,css,js} of built.styles){
    files.set(path,{...raw.get(path),scoped:Buffer.from(css),cssExports:js});
   }
   const moduleEntry=JS.test(manifest.entry);if(!moduleEntry&&!/\.html?$/i.test(manifest.entry))throw Error("Entry must be HTML or a web module");
   const page=moduleEntry?".architect-entry.html":manifest.entry;
   if(moduleEntry&&raw.has(page))throw Error("Entry path conflicts with generated module document");
   let html=moduleEntry?'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div><script type="module" src="./'+manifest.entry.split("/").map(encodeURIComponent).join("/")+'"></script></body></html>':undefined;
   const {webRoot,pins}=applicationRoots(manifest);
   if(webRoot!==undefined){
    for(const [path,f] of files)if(/\.css$/i.test(path)){
     const fonts=bytes=>bytes.toString("utf8").replace(/(["'])(@fontsource\/[a-z0-9-]+\/\d+\.css)\1/g,(match,quote,spec)=>
      Object.hasOwn(v.styles??{},spec)?quote+"/.architect/vendor/"+v.styles[spec]+quote:match);
     files.set(path,{...f,bytes:Buffer.from(fonts(f.bytes)),scoped:f.scoped&&Buffer.from(fonts(f.scoped))});
    }
    // Load editable, guest-only fixtures before the application's first script.
    // Original HTML and source positions remain identical in the revision store.
    if(files.has("architect-fixture.js")){
     const inject=(source,path,at)=>{
      const tag=Buffer.from('<script src="'+"../".repeat(path.split("/").length-1)+'architect-fixture.js"></script>');
      // The first real head, body or script precedes every rewritten module.
      // Byte offsets remain valid after compilation even with non-ASCII text.
      const index=Number.isSafeInteger(at)?at:0;
      return Buffer.concat([source.subarray(0,index),tag,source.subarray(index)]);
     };
     if(moduleEntry)html=inject(Buffer.from(html),page,html.indexOf("</head>")).toString("utf8");
     for(const [path,f] of files)if(/\.html?$/i.test(path))files.set(path,{...f,bytes:inject(f.bytes,path,f.fixtureAt)});
    }
   }
   const catalogue=require("./lab-source-interactions.cjs").readCatalogue(raw.get("architect-preview.json")?.bytes);
   const layouts=imageLayouts(manifest,origin,p.revision,page,raw);
   const result={files,raw,manifest,page,html,webRoot,pins,layouts,transforms,styleImports:built.styleImports,styleAssets:built.styleAssets,total,toolchain:built.toolchain,rootHash,catalogue};
   const current=await this.available(p,valid);
   if(current){
    const observed=current.revision===p.revision?current:await this.core.call("architecture.revision",{projectId:p.projectId,id:p.id,revision:p.revision});valid();result.designKey=observed.model.ui.key;
   }
   const s=priorScope||{projectId:p.projectId,id:p.id,content:!!p.contentTarget,revisions:new Map()};s.current=p.revision;s.revisions.set(p.revision,result);
   const keep=new Set([p.revision]);if(mounts===this.live)for(const g of this.guests.values())if(!g.wc.isDestroyed()&&g.wc.getURL().startsWith(origin+"/"))keep.add(g.revision);
   for(const version of s.revisions.keys())if(!keep.has(version)&&s.revisions.size>2)s.revisions.delete(version);
   mounts.set(origin,s);if(mounts===this.live)this.status(origin,p.revision,{state:"built",toolchain:result.toolchain});return info(result);
  }catch(e){if(!ticket.signal.aborted&&mounts===this.live)this.status(origin,p.revision,{state:"failed",message:String(e.message||e).slice(0,1500)});throw e;}
  finally{signal?.removeEventListener("abort",stop);if(this.jobs.get(key)===ticket)this.jobs.delete(key);}
 }
 status(origin,revision,value){const k=origin+"@"+revision;if(value){this.lastStatus.set(k,value);if(this.lastStatus.size>100)this.lastStatus.delete(this.lastStatus.keys().next().value);}return this.lastStatus.get(k);}
 purpose(wc){
  const u=new URL(wc.getURL()),rev=this.guests.get(wc.id)?.revision;
  const s=this.live.get(u.protocol+"//"+u.host);
  if(!s||!rev||!s.revisions.has(rev)||s.projectId!==this.selected())throw Error("Prototype guest is no longer active");return {...s,revision:rev};
 }
 guest(p){this.guard(p);const g=this.guests.get(p.guestId),s=g&&this.purpose(g.wc);if(!s||s.id!==p.id||s.projectId!==p.projectId)throw Error("Prototype guest outside project");return g;}
 protect(wc,mounts){
  wc.setWindowOpenHandler(()=>({action:"deny"}));wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  wc.on("will-frame-navigate",e=>{const details=e;try{const u=new URL(details.url),origin=u.protocol+"//"+u.host;const existing=wc.getURL();
    if(!details.isMainFrame&&allowLayoutFrame(mounts.get(origin),u,new URL(existing)))return;
    if(details.isMainFrame&&mounts.has(origin)&&(!existing.startsWith(SCHEME+":")||new URL(existing).host===u.host))return;}catch{}e.preventDefault();});
  wc.on("will-redirect",e=>e.preventDefault());wc.on("will-attach-webview",e=>e.preventDefault());wc.on("context-menu",e=>e.preventDefault());
  wc.on("before-input-event",(e,input)=>{if((input.control||input.meta)&&["v","c","x"].includes(input.key.toLowerCase())||input.shift&&["Insert","Delete"].includes(input.key))e.preventDefault();});
 }
 bind(host){
  host.on("will-attach-webview",(e,prefs,params)=>{
   try{const u=new URL(params.src),s=this.live.get(u.protocol+"//"+u.host);
    if(!s||s.projectId!==this.selected()||params.partition!==this.partitionName||params.preload||params.allowpopups||params.webpreferences||params.disablewebsecurity||!/^\/\.architect\/r\/\d+\//.test(u.pathname))throw Error();
    if(s.content&&[...this.guests.values()].filter(g=>g.content&&!g.wc.isDestroyed()).length>=4)throw Error();
    delete prefs.preload;Object.assign(prefs,safePrefs);prefs.partition=this.partitionName;
   }catch{e.preventDefault();}
  });
  host.on("did-attach-webview",(_e,wc)=>{
   this.protect(wc,this.live);const g={wc,shortcut:"F1",lastMove:0,content:false};this.guests.set(wc.id,g);
   wc.on("did-navigate",e=>{const url=e.url||wc.getURL();const target=new URL(url);const rev=/^\/\.architect\/r\/(\d+)\//.exec(target.pathname)?.[1];if(rev)g.revision=rev;
    g.content=this.live.get(target.protocol+"//"+target.host)?.content===true;});
   wc.once("destroyed",()=>this.guests.delete(wc.id));
   wc.on("before-input-event",(e,i)=>{if(i.type!=="keyDown"||i.isAutoRepeat)return;
    const chord=[i.control?"Ctrl":"",i.alt?"Alt":"",i.shift?"Shift":"",i.meta?"Meta":"",i.key.length===1?i.key.toUpperCase():i.key].filter(Boolean).join("+");
    if(chord.toLowerCase()===g.shortcut.toLowerCase()){e.preventDefault();this.notify("key",{guestId:wc.id,key:i.key,code:i.code,ctrlKey:i.control,altKey:i.alt,shiftKey:i.shift,metaKey:i.meta});}
   });
   wc.on("before-mouse-event",(_e,i)=>{if(i.type==="mouseMove"&&Date.now()-g.lastMove>120){g.lastMove=Date.now();this.notify("activity",{guestId:wc.id});}else if(i.type==="mouseUp")this.notify("activity",{guestId:wc.id,geometry:true});});
   wc.on("before-input-event",(_e,i)=>{if(i.type==="keyUp")this.notify("activity",{guestId:wc.id,geometry:true});});
   wc.on("unresponsive",()=>{const id=wc.id;wc.forcefullyCrashRenderer();this.notify("error",{guestId:id,message:"Prototype renderer stopped responding"});});
   wc.on("render-process-gone",(_e,d)=>this.notify("error",{guestId:wc.id,message:"Prototype renderer stopped: "+d.reason}));
  });
 }
 async inspect(p){const {wc}=this.guest(p);if(!Number.isFinite(p.x)||!Number.isFinite(p.y))throw Error("Invalid prototype point");
  const hit=await inspectWorld(wc,inspectorAt,{x:p.x,y:p.y});const s=this.purpose(wc);
  if(hit?.ambiguity)throw Error(hit.ambiguity);
  if(!hit||!hit.anchor||hit.anchor.length>180||hit.instance?.length>180)return null;return {...hit,revision:s.revision};
 }
 async surface(p){
  const guest=this.guest(p),{wc}=guest,scope=this.purpose(wc);
  if(p.action==="metadata")return inspectWorld(wc,presentation,null);
  if(p.action==="advance"){
   const previous=scope.revisions.get(guest.revision),next=scope.revisions.get(p.revision);
   if(!next||scope.current!==p.revision)throw Error("Prototype revision superseded");
   if(previous.raw.size===next.raw.size&&JSON.stringify(previous.manifest)===JSON.stringify(next.manifest)){
    const changed=[];
    for(const [path,file] of next.raw)if(previous.raw.get(path)?.hash!==file.hash)changed.push(path);
    // Class additions, removals and changed compositions need fresh JS bindings.
    const compatible=changed.every(path=>previous.raw.has(path)&&/\.css$/i.test(path)&&
     !next.styleAssets.has(path)&&previous.files.get(path).cssExports===next.files.get(path).cssExports);
    if(compatible&&await inspectWorld(wc,replaceStyles,{paths:changed,revision:p.revision})){
     if(this.live.get(originFor(p.projectId,p.id))?.current!==p.revision)throw Error("Prototype revision superseded");
     guest.revision=p.revision;return {applied:true};
    }
   }
   if(previous.manifest.entry!==next.manifest.entry||previous.manifest.kind!==next.manifest.kind||previous.manifest.stateVersion!==next.manifest.stateVersion)return {incompatible:true};
   return inspectWorld(wc,presentation,null);
  }
  if(p.action==="restore"){const s=p.state||{};
   await inspectWorld(wc,restorePresentation,{revision:scope.revision,pathname:String(s.pathname||"").slice(0,2000),search:String(s.search||"").slice(0,2000),hash:String(s.hash||"").slice(0,2000),scrollX:Number(s.scrollX)||0,scrollY:Number(s.scrollY)||0});return {};}
  throw Error("Unknown prototype surface operation");
 }
 close(projectId,id){const o=originFor(projectId,id);const content=this.live.get(o)?.content;this.jobs.get(o)?.abort();for(const g of this.guests.values()){if(!g.wc.isDestroyed()&&g.wc.getURL().startsWith(o+"/"))g.wc.close({waitForBeforeUnload:false});}this.live.delete(o);
  if(content)void this.partition.clearStorageData({origin:o}).catch(()=>{});
 }
 async maintain(){
  let failed=0,more,prunedSourceRevisions=0;
  do{
   const batch=await this.core.call("prototype.source.clean",{offset:failed});more=batch.more;
   prunedSourceRevisions+=batch.prunedSourceRevisions||0;
   for(const item of batch.pending||[]){try{await this.purge(item.projectId,item.id);}catch{failed++;}}
   if(!batch.pending?.length)break;
  }while(more);
  if(failed)throw Error(failed+" prototype storage cleanup(s) pending");
  return {prunedSourceRevisions};
 }
 async purge(projectId,id){
  // Invalidate every grant immediately after Core commits the purge, before asynchronous storage cleanup.
  require("./ux-lab.cjs").invalidatePrototype(this.core,projectId,id);
  const origin=originFor(projectId,id);const closing=[...this.guests.values()].filter(g=>!g.wc.isDestroyed()&&g.wc.getURL().startsWith(origin+"/")).map(g=>new Promise(resolve=>g.wc.once("destroyed",resolve)));
  this.close(projectId,id);await timed(Promise.all(closing),4000,"Prototype guest did not close");
  await this.partition.clearStorageData({origin});
  await this.partition.clearData({origins:[origin],originMatchingMode:"origin-in-all-contexts"});
  await this.core.call("prototype.source.cleaned",{projectId,id});
 }
 projectChanged(next){for(const [o,s] of this.live)if(next!==s.projectId)this.close(s.projectId,s.id);for(const job of this.jobs.values())job.abort();}
 dispose(){this.projectChanged(null);runtimeSet.delete(this);}
}
module.exports={registerPrototypeScheme,PrototypeRuntime,getRuntime,safePrefs,SCHEME,PARTITION,originFor,inspectWorld,timed};
