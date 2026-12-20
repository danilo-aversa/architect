"use strict";
const {execFile}=require("node:child_process");
const {createHash}=require("node:crypto");
const {promisify}=require("node:util");

function runtimeCatalog(bridge,connections){
 let pending;
 async function read(){
  try{
   const {stdout}=await promisify(execFile)(bridge,["--catalog"],{windowsHide:true,timeout:6000,maxBuffer:64000});
   const names=JSON.parse(stdout).sort();
   if(!names.length||names.some(n=>typeof n!=="string"))throw Error();
   return {count:names.length,runtime:names.includes("lab_runtime"),fallback:["project_query","project_edit"].every(n=>names.includes(n)),fingerprint:createHash("sha256").update(JSON.stringify(names)).digest("hex").slice(0,12),names};
  }catch{return {error:"Cannot read the installed MCP catalogue. Check the bridge version."};}
 }
 return async(p,auth,clientTools)=>{
  pending??=read().finally(()=>{pending=null;});
  const {names,...server}=await pending;
  if(names&&Array.isArray(clientTools))server.missingInClient=names.filter(name=>!clientTools.includes(name));
  const grants={};
  for(const [mode,connection] of Object.entries(connections)){
   if(auth&&mode!==auth.mode)continue;
   const s=connection.session;
   grants[mode]=s?.projectId===p?{active:true,architecture:!!s.architectureShared,write:!!s.architectureWrite,last:s.runtimeLastCall}:{active:false};
  }
  return {server,grants};
 };
}
module.exports={runtimeCatalog};
