"use strict";
// Independently launched external project process. It owns its executable
// library and never loads code into Architect's trusted Electron process.
const {app,BrowserWindow,session}=require("electron");
const {join,resolve}=require("node:path"),http=require("node:http"),{randomUUID,createHash,timingSafeEqual}=require("node:crypto"),{readFileSync}=require("node:fs");
const {validateManifest,validateComposition,validateScenario,validateInteraction}=require("../../apps/desktop/external-preview.cjs");
const {openProjectScreens}=require("./project-screens.cjs");
const libraryId="sample.project",projectId=process.env.UCS_PROJECT_ID,token=process.env.UCS_RUNNER_TOKEN,port=Number(process.env.UCS_RUNNER_PORT||0);
if(!/^[A-Za-z0-9._~-]{32,256}$/.test(token||""))throw Error("Set UCS_RUNNER_TOKEN explicitly");
const file=join(__dirname,"library.jsx"),fingerprint=createHash("sha256").update(readFileSync(file)).digest("hex");
const revision=fingerprint,component=(key,label,props,slots=[],events=[])=>({key:libraryId+"."+key,revision,label,props,slots,events});
const manifest=validateManifest({format:"architect-project-library-v1",projectId,libraryId,revision,components:[
 component("panel","Project panel",[{name:"title",type:"string",required:true,default:"External project"}],[{name:"body",min:0,max:20,accepts:[libraryId+".counter",libraryId+".text"]}]),
 component("counter","Project counter",[{name:"label",type:"string",required:true,default:"Count"},{name:"initial",type:"number",required:true,default:0}],[],[{name:"activate",payload:"none"}]),
 component("text","Project text",[{name:"text",type:"string",required:true,default:"Project library content"}])
]},projectId);
const html='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>html,body,#root{margin:0;width:100%;height:100%;font:16px Arial,sans-serif;background:#f4efe4;color:#2d2420}html[data-theme=dark],html[data-theme=dark] body,html[data-theme=dark] #root{background:#24232e;color:#f6e8df}.project-panel{box-sizing:border-box;padding:38px;display:flex;flex-direction:column;gap:22px;width:100%;height:100%;border:5px solid #a95050}.project-panel h1{font-size:30px;margin:0}.project-body{display:flex;flex-direction:column;align-items:flex-start;gap:20px}.project-counter{font:inherit;background:#a95050;color:white;border:0;border-radius:20px;padding:14px 28px}.project-text{margin:0;line-height:1.6}</style></head><body><div id="root"></div></body></html>';
app.commandLine.appendSwitch("force-device-scale-factor","1");
const sessions=new Map();
const screens=openProjectScreens(manifest,process.env.UCS_PROJECT_SCREENS?resolve(process.env.UCS_PROJECT_SCREENS):join(__dirname,"screens.json"));
async function bundle(){const vite=await import("vite");const result=await vite.build({configFile:false,logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},build:{write:false,minify:false,lib:{entry:file,name:"ExternalProject",formats:["iife"]}}});const output=(Array.isArray(result)?result[0]:result).output;return output.find(x=>x.type==="chunk").code;}
async function mount(code,composition,scenario){
 const partition=session.fromPartition("external-ucs-"+randomUUID(),{cache:false});
 partition.setPermissionRequestHandler((_w,_p,cb)=>cb(false));partition.setPermissionCheckHandler(()=>false);
 const w=new BrowserWindow({show:false,frame:false,useContentSize:true,width:scenario.width,height:scenario.height,paintWhenInitiallyHidden:true,webPreferences:{session:partition,nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
 w.webContents.on("console-message",(_event,details)=>{if(details.level==="error")console.error("UCS_EXTERNAL_RENDERER_ERROR",details.message);});
 w.webContents.setWindowOpenHandler(()=>({action:"deny"}));w.webContents.on("will-navigate",e=>e.preventDefault());
 try{
  await w.loadURL("data:text/html;charset=utf-8,"+encodeURIComponent(html));
  try{await w.webContents.executeJavaScript(code);}catch(e){throw Error("External bundle initialization failed: "+e.message);}
  try{await w.webContents.executeJavaScript("window.externalProject.mount("+JSON.stringify(composition)+","+JSON.stringify(scenario)+")");}catch(e){throw Error("External React mount failed: "+e.message);}
  await settle(w);return w;
 }catch(e){w.destroy();throw e;}
}
async function settle(w){await w.webContents.executeJavaScript("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");}
async function capture(state,id){
 await settle(state.window);
 const image=await state.window.webContents.capturePage(undefined,{stayHidden:true}),size=image.getSize();
 if(size.width!==state.scenario.width||size.height!==state.scenario.height)throw Error("Incorrect external renderer viewport");
 const geometry=await state.window.webContents.executeJavaScript("Array.from(document.querySelectorAll('[data-external-node]')).map(el=>{const r=el.getBoundingClientRect(),x=Math.max(0,r.left),y=Math.max(0,r.top);return {id:el.dataset.externalNode,x,y,width:Math.min(innerWidth,r.right)-x,height:Math.min(innerHeight,r.bottom)-y}}).filter(g=>g.width>0&&g.height>0)");
 return {format:"architect-project-preview-v1",projectId,libraryId,libraryRevision:revision,sessionId:id,width:size.width,height:size.height,pngBase64:image.toPNG().toString("base64"),geometry};
}
function allowed(req){const supplied=Buffer.from(String(req.headers.authorization||"")),expected=Buffer.from("Bearer "+token);return req.headers["x-architect-project"]===projectId&&supplied.length===expected.length&&timingSafeEqual(supplied,expected);}
function send(res,status,value){res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store"});res.end(JSON.stringify(value));}
async function body(req){let length=0;const chunks=[];for await(const chunk of req){length+=chunk.length;if(length>2*1024*1024)throw Error("Request too large");chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString("utf8"));}
app.on("window-all-closed",()=>{});
app.whenReady().then(async()=>{
 const code=await bundle();
 // Production sample can be launched directly, with exactly the same project
 // library and composition mount used by the preview runner.
 if(process.env.UCS_PRODUCTION_COMPOSITION||process.env.UCS_PRODUCTION_SCREEN){
  const source=process.env.UCS_PRODUCTION_SCREEN?screens.acquire(process.env.UCS_PRODUCTION_SCREEN):{composition:JSON.parse(process.env.UCS_PRODUCTION_COMPOSITION),scenario:JSON.parse(process.env.UCS_PRODUCTION_SCENARIO)};const composition=validateComposition(manifest,source.composition),scenario=validateScenario(source.scenario);
  const w=await mount(code,composition,scenario),image=await w.webContents.capturePage(undefined,{stayHidden:true});
  require("node:fs").writeFileSync(process.env.UCS_PRODUCTION_OUTPUT,image.toPNG());w.destroy();app.exit(0);return;
 }
 let queue=Promise.resolve();
 const server=http.createServer((req,res)=>{
  if(!allowed(req)){send(res,403,{error:"Access denied"});return;}
  if(req.method==="GET"&&req.url==="/v1/library"){send(res,200,manifest);return;}
  if(req.method==="GET"&&req.url==="/v1/screens"){try{send(res,200,{screens:screens.list()});}catch(e){send(res,400,{error:"Invalid source store"});}return;}
  if(req.method!=="POST"||!["/v1/render","/v1/interact","/v1/screen","/v1/screen/apply"].includes(req.url)){send(res,404,{error:"Unknown operation"});return;}
  const task=async()=>{try{
   const input=await body(req);
   if(req.url==="/v1/screen"){send(res,200,screens.acquire(input.key));return;}
   if(req.url==="/v1/screen/apply"){send(res,200,screens.apply(input));return;}
   if(req.url==="/v1/render"){
    const composition=validateComposition(manifest,input.composition),scenario=validateScenario(input.scenario),id=randomUUID(),window=await mount(code,composition,scenario);
    const state={composition,scenario,window};sessions.set(id,state);
    while(sessions.size>8){const key=sessions.keys().next().value;sessions.get(key).window.destroy();sessions.delete(key);}
    send(res,200,await capture(state,id));return;
   }
   const state=sessions.get(input.sessionId);if(!state)throw Error("Unknown session");
   const interaction=validateInteraction(manifest,state.composition,input.interaction);
   if(interaction.event!=="activate")throw Error("Unsupported sample event");
   await state.window.webContents.executeJavaScript("Array.from(document.querySelectorAll('[data-external-node]')).find(el=>el.dataset.externalNode==="+JSON.stringify(interaction.nodeId)+").click()");
   send(res,200,await capture(state,input.sessionId));
  }catch(error){console.error("UCS_EXTERNAL_REQUEST_FAILED",req.url,error?.stack||String(error));send(res,400,{error:"Invalid project request"});}};
  queue=queue.then(task,task);
 });
 server.listen(port,"127.0.0.1",()=>console.log("UCS_EXTERNAL_READY "+server.address().port));
 app.on("before-quit",()=>{server.close();for(const state of sessions.values())state.window.destroy();});
}).catch(error=>{console.error(error);app.exit(1);});
