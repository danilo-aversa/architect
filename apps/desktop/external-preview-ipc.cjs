"use strict";
const {ExternalPreviewClient,validateManifest,validateComposition}=require("./external-preview.cjs");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function registerExternalPreview({ipcMain,trusted,selected,approve,client=new ExternalPreviewClient(),starter=null,saveHtml=null}){
 let epoch=0,active=client;
 function disconnect(){epoch++;client.disconnect();starter?.disconnect();active=client;}
 function guard(event,projectId){if(!trusted(event)||typeof projectId!=="string"||!UUID.test(projectId)||selected()!==projectId)throw Error("External preview unavailable for this project");}
 function handle(name,callback){ipcMain.handle("architect:external-preview-"+name,callback);}
 handle("manifest",(e,p,m)=>{guard(e,p);return validateManifest(m,p);});
 handle("validate",(e,p,m,c)=>{guard(e,p);return validateComposition(validateManifest(m,p),c);});
 handle("status",(e,p)=>{guard(e,p);return active.status(p);});
 handle("starter",(e,p)=>{guard(e,p);if(!starter)throw Error("Web starter unavailable");disconnect();active=starter;return starter.connect(p);});
 handle("starter-export",async(e,p,c,s)=>{guard(e,p);if(!starter||!saveHtml)throw Error("Web starter export unavailable");const started=epoch;const html=require("./ucs-web-starter.cjs").standaloneHtml(p,c,s);return saveHtml(html,()=>{guard(e,p);if(started!==epoch)throw Error("Selected project changed");});});
 handle("connect",async(e,p,options)=>{
  guard(e,p);
  if(!options||typeof options!=="object"||!Number.isInteger(options.port)||options.port<1024||options.port>65535||typeof options.token!=="string"||!/^[A-Za-z0-9._~-]{32,256}$/.test(options.token))throw Error("Invalid local runner connection");
  const started=++epoch;
  if(!await approve(p,options.port))throw Error("External runner connection declined");
  guard(e,p);if(started!==epoch)throw Error("Selected project changed");
  starter?.disconnect();active=client;const manifest=await client.connect({projectId:p,port:options.port,token:options.token});
  guard(e,p);if(started!==epoch)throw Error("Selected project changed");
  return manifest;
 });
 handle("disconnect",(e,p)=>{guard(e,p);disconnect();return true;});
 handle("render",async(e,p,composition,scenario)=>{guard(e,p);const started=epoch;const frame=await active.render(p,composition,scenario);guard(e,p);if(started!==epoch)throw Error("Selected project changed");return frame;});
 handle("interact",async(e,p,sessionId,interaction)=>{guard(e,p);const started=epoch;const frame=await active.interact(p,sessionId,interaction);guard(e,p);if(started!==epoch)throw Error("Selected project changed");return frame;});
 return {disconnect,projectChanged(p){if(selected()!==p)disconnect();}};
}
module.exports={registerExternalPreview};
