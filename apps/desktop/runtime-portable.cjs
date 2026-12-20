"use strict";
const fs=require("node:fs/promises"),path=require("node:path");
const {validateServices}=require("./runtime-runner.cjs");
const pick=(v,keys)=>Object.fromEntries(keys.split(" ").filter(k=>Object.hasOwn(v,k)).map(k=>[k,v[k]]));
function portable(v){
 if(!v||typeof v!=="object")throw Error("Expected a launch profile");
 const profile=pick(v,"name instances url seed isolation timeoutSeconds readyTimeoutSeconds cpuPercent memoryMB");
 profile.services=validateServices(v.services).map(service=>{
  const s=pick(service,"id program args cwd port dependsOn image once env");
  const values=[s.program,...s.args,...Object.values(s.env||{}),profile.seed||""];
  if(values.some(x=>typeof x!=="string"||/(?:^|[=\s])(?:[a-z]:[\\/]|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)|(?:password|passwd|secret|token|ticket|authorization|cookie|credential|api[-_]?key|bearer)\b|:\/\/[^/\s]*@/i.test(x)))throw Error("Use relative paths and remove credentials from launch parameters");
  return s;
 });
 if(profile.url&&/[?#]/.test(profile.url))throw Error("Remove query and fragment from the preview URL");
 return profile;
}
async function transfer(runtime,dialog,win,dir,p,action,args){
 runtime.ensure(p);
 const filters=[{name:"Runtime JSON",extensions:["json"]}];
 if(action==="exportFile"){
  const data=await runtime.call(p,"export",{profileId:args.profileId});
  const result=await dialog.showSaveDialog(win,{title:"Export launch profile",defaultPath:path.join(dir,"Runtime-profile.json"),filters});
  if(result.canceled||!result.filePath)return;
  runtime.ensure(p);
  await fs.writeFile(result.filePath,JSON.stringify(data,null,2),{mode:0o600});
  return {saved:true};
 }
 const result=await dialog.showOpenDialog(win,{title:"Import profile or scenario",filters,properties:["openFile"]});
 if(result.canceled||!result.filePaths.length)return;
 runtime.ensure(p);
 const file=await fs.open(result.filePaths[0],"r");
 try{
  const stat=await file.stat();
  if(!stat.isFile()||stat.size>512000)throw Error("Choose a JSON file under 500 KB");
  let bundle;
  try{bundle=JSON.parse((await file.readFile("utf8")).replace(/^\uFEFF/,""));}catch{throw Error("Invalid Runtime JSON");}
  return await runtime.call(p,"import",{bundle,name:path.basename(result.filePaths[0],".json")});
 }finally{await file.close();}
}
module.exports={portable,transfer};
