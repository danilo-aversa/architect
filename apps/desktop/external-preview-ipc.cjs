"use strict";
const {ExternalPreviewClient,validateManifest,validateComposition}=require("./external-preview.cjs");
const {randomUUID}=require("node:crypto");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Discovery is a local, explicitly authorized operation. Publish only its first
// canonical library; subsequent revisions and other libraries require explicit
// promotion in Studio. Core enforces uniqueness and revision history.
async function registerDiscoveredLibrary(core,projectId,manifest,guard){
 if(!core)return;
 const checked=validateManifest(manifest,projectId);
 let offset=0;
 do{
  guard();const page=await core.call("architecture.list",{projectId,domain:"ui",query:"library.external",limit:30,offset});guard();
  if(page.items.some(item=>item.uiKey==="library.external"))return;
  if(page.nextOffset==null)break;
  if(page.nextOffset<=offset)throw Error("Invalid library catalogue pagination");
  offset=page.nextOffset;
 }while(true);
 guard();
 const saved=await core.call("architecture.save",{projectId,id:randomUUID(),revision:null,name:"Project UI library — "+checked.libraryId,kind:"UI pattern",status:"Implemented",description:"Canonical project component library; revisioned independently from studies.",model:{ui:{subtype:"Design system",key:"library.external",provenance:"Declared",nodes:[],scenarios:[],externalLibrary:checked}}});
 guard();
 if(!saved?.id||!saved?.revision)throw Error("Project library registration was not confirmed");
 return saved;
}
function registerExternalPreview({ipcMain,trusted,selected,approve,core=null,onUnavailable,client=new ExternalPreviewClient(onUnavailable),starter=null,automatic=null,saveHtml=null,approveApply=null,saveSource=null,readSource=null}){
 let epoch=0,active=client;
 function disconnect(){epoch++;client.disconnect();starter?.disconnect();automatic?.disconnect();active=client;}
 function guard(event,projectId){if(!trusted(event)||typeof projectId!=="string"||!UUID.test(projectId)||selected()!==projectId)throw Error("External preview unavailable for this project");}
 function handle(name,callback){ipcMain.handle("architect:external-preview-"+name,callback);}
 handle("manifest",(e,p,m)=>{guard(e,p);return validateManifest(m,p);});
 handle("validate",(e,p,m,c)=>{guard(e,p);return validateComposition(validateManifest(m,p),c);});
 handle("status",(e,p)=>{guard(e,p);return active.status(p);});
 handle("discover",async(e,p)=>{guard(e,p);if(!automatic)throw Error("Automatic UI acquisition unavailable");disconnect();const started=epoch;active=automatic;try{const manifest=await automatic.discover(p);guard(e,p);if(started!==epoch)throw Error("Selected project changed");await registerDiscoveredLibrary(core,p,manifest,()=>{guard(e,p);if(started!==epoch)throw Error("Selected project changed");});return manifest;}catch(e){if(started===epoch)disconnect();throw e;}});
 handle("plan",async(e,p,input)=>{guard(e,p);if(!active.plan)throw Error("Source diff is unavailable for this renderer");const started=epoch,result=await active.plan(p,input);guard(e,p);if(started!==epoch)throw Error("Selected project changed");return result;});
 handle("starter",async(e,p)=>{guard(e,p);if(!starter)throw Error("Web starter unavailable");disconnect();const started=epoch;active=starter;try{const manifest=await starter.connect(p);await registerDiscoveredLibrary(core,p,manifest,()=>{guard(e,p);if(started!==epoch)throw Error("Selected project changed");});return manifest;}catch(e){if(started===epoch)disconnect();throw e;}});
 handle("starter-export",async(e,p,c,s)=>{guard(e,p);if(!starter||!saveHtml)throw Error("Web starter export unavailable");const started=epoch;const html=require("./ucs-web-starter.cjs").standaloneHtml(p,c,s);return saveHtml(html,()=>{guard(e,p);if(started!==epoch)throw Error("Selected project changed");});});
 handle("connect",async(e,p,options)=>{
  guard(e,p);
  if(!options||typeof options!=="object"||!Number.isInteger(options.port)||options.port<1024||options.port>65535||typeof options.token!=="string"||!/^[A-Za-z0-9._~-]{32,256}$/.test(options.token))throw Error("Invalid local runner connection");
  const started=++epoch;
  if(!await approve(p,options.port))throw Error("External runner connection declined");
  guard(e,p);if(started!==epoch)throw Error("Selected project changed");
  starter?.disconnect();automatic?.disconnect();active=client;const manifest=await client.connect({projectId:p,port:options.port,token:options.token});
  guard(e,p);if(started!==epoch)throw Error("Selected project changed");
  return manifest;
 });
 handle("screens",async(e,p)=>{guard(e,p);if(!active.screens)throw Error("This renderer does not expose project screens");const started=epoch,result=await active.screens(p);guard(e,p);if(started!==epoch)throw Error("Selected project changed");return result;});
 handle("acquire",async(e,p,key)=>{guard(e,p);if(!active.acquire)throw Error("This renderer does not expose source acquisition");const started=epoch,result=await active.acquire(p,key);guard(e,p);if(started!==epoch)throw Error("Selected project changed");return result;});
 handle("apply",async(e,p,input)=>{guard(e,p);if(!active.apply||!approveApply)throw Error("Source application is unavailable for this renderer");if(!input||typeof input.key!=="string"||!/^[a-z][a-z0-9._-]{0,127}$/.test(input.key))throw Error("Invalid source key");const started=epoch;const plan=active.plan?await active.plan(p,input):null;guard(e,p);if(started!==epoch)throw Error("Selected project changed");if(!await approveApply(p,input.key,input.expectedRevision===null,plan))throw Error("Source application declined");guard(e,p);if(started!==epoch)throw Error("Selected project changed");const result=await active.apply(p,input);guard(e,p);if(started!==epoch)throw Error("Selected project changed after source request; reacquire the source to verify");return result;});
 handle("import-source",async(e,p,m)=>{guard(e,p);if(!readSource)throw Error("Source import unavailable");const manifest=validateManifest(m,p),started=epoch,guardRead=()=>{guard(e,p);if(started!==epoch)throw Error("Selected project changed");};const raw=await readSource(guardRead);guardRead();if(raw===null)return null;if(typeof raw!=="string"||Buffer.byteLength(raw,"utf8")>4*1024*1024)throw Error("Invalid or oversized source");if(raw.trimStart().startsWith("<")){if(manifest.libraryId!=="web.starter")throw Error("HTML source requires the matching web starter library");const result=require("./ucs-web-starter.cjs").importStandaloneHtml(p,raw);return {...result,composition:validateComposition(manifest,result.composition)};}return {composition:validateComposition(manifest,JSON.parse(raw))};});
 handle("export-source",async(e,p,m,c)=>{guard(e,p);if(!saveSource)throw Error("Source export unavailable");const source=JSON.stringify(validateComposition(validateManifest(m,p),c),null,2)+"\n",started=epoch;return saveSource(source,()=>{guard(e,p);if(started!==epoch)throw Error("Selected project changed");});});
 handle("disconnect",(e,p)=>{guard(e,p);disconnect();return true;});
 handle("render",async(e,p,composition,scenario)=>{guard(e,p);const started=epoch;const frame=await active.render(p,composition,scenario);guard(e,p);if(started!==epoch)throw Error("Selected project changed");return frame;});
 handle("interact",async(e,p,sessionId,interaction)=>{guard(e,p);const started=epoch;const frame=await active.interact(p,sessionId,interaction);guard(e,p);if(started!==epoch)throw Error("Selected project changed");return frame;});
 return {disconnect,shutdown(){disconnect();return automatic?.pendingCleanup?.();},projectChanged(p){if(selected()!==p)disconnect();}};
}
module.exports={registerExternalPreview,registerDiscoveredLibrary};
