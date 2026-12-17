// First launch has no approved runtime directory yet. Use a disposable
// session beside the locator, then restart into the selected configuration.
const fs=require("node:fs");
const path=require("node:path");
function setup({app,dialog,storageApi,bootOptions,setupDirectory,startupError}){
 const {env,packaged,executable}=bootOptions;
 const install=packaged?path.dirname(executable):null;
 const forbidden=[env.APPDATA,env.LOCALAPPDATA,env.USERPROFILE&&path.join(env.USERPROFILE,"AppData"),install].filter(Boolean);
 const previousTemp=Object.fromEntries(["TEMP","TMP","TMPDIR"].map(key=>[key,process.env[key]]));
 let temporary;
 try{
  const parent=storageApi.outside(setupDirectory||(install?path.dirname(install):process.cwd()),forbidden);
  temporary=fs.mkdtempSync(path.join(parent,".architect-setup-"));
  storageApi.apply(app,storageApi.ensureDirs(storageApi.defaults(temporary),forbidden));
 }catch(error){console.error(startupError||error);app.exit(1);return;}
 app.on("window-all-closed",()=>{});
 app.once("quit",()=>{
  try{fs.rmSync(temporary,{recursive:true,force:true});}catch(error){console.warn(error.message);}
 });
 app.whenReady().then(async()=>{
  if(startupError)throw startupError;
  for(;;){
   const selected=await dialog.showOpenDialog(null,{title:"Choose a folder for Architect data outside AppData and the program folder",
    defaultPath:setupDirectory,properties:["openDirectory","createDirectory"]});
   if(selected.canceled)return;
   try{
    const root=selected.filePaths[0];
    if(storageApi.contained(temporary,storageApi.outside(root,forbidden)))throw Error("Choose a permanent storage folder.");
    storageApi.boot({...bootOptions,choose:()=>root});
   }catch(error){await dialog.showErrorBox("Cannot use this folder",error.message);continue;}
   for(const [key,value] of Object.entries(previousTemp)){
    if(value===undefined)delete process.env[key];else process.env[key]=value;
   }
   app.relaunch();return;
  }
 }).catch(error=>dialog.showErrorBox("Architect storage unavailable",String(error.message||error))).finally(()=>app.quit());
}
module.exports={setup};
