// Only the dedicated, sandboxed dialog can browse paths. The main renderer
// receives the result of its operation, never a general filesystem capability.
const {app,BrowserWindow,nativeTheme}=require("electron");
const fs=require("node:fs/promises");
const path=require("node:path");
const {randomUUID}=require("node:crypto");

function createDialogs({background=false}={}){
 let lastFolder,theme;
 function present(parent,mode,options){
  const message=mode==="message",save=mode==="save",directory=options.properties?.includes("openDirectory");
  const cancel=message?{response:options.cancelId??options.buttons?.indexOf("Cancel")??-1,checkboxChecked:false}:{canceled:true,filePaths:[]};
  const night=theme?theme==="dark":nativeTheme.shouldUseDarkColors;
  const panel=new BrowserWindow({
   parent:parent||undefined,modal:!!parent,show:false,frame:false,autoHideMenuBar:true,fullscreenable:false,
   minimizable:false,maximizable:!message,focusable:!background,title:options.title||"Architect",
   width:message?500:760,height:message?370:540,minWidth:message?360:520,minHeight:message?230:380,
   backgroundColor:night?"#191c22":"#ffffff",
   webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,partition:"dialog-"+randomUUID(),
    preload:path.join(__dirname,"dialog-preload.cjs"),backgroundThrottling:false,devTools:false}
  });
  const wc=panel.webContents;
  wc.setWindowOpenHandler(()=>({action:"deny"}));
  wc.on("will-navigate",e=>e.preventDefault());
  const defaultPath=options.defaultPath||"";
  const places=message?[]:["desktop","documents","downloads","home"].map(key=>[key[0].toUpperCase()+key.slice(1),app.getPath(key)]);
  let folder=path.isAbsolute(defaultPath)?(save?path.dirname(defaultPath):defaultPath):lastFolder||app.getPath("documents");
  const extensions=(options.filters||[]).flatMap(f=>f.extensions.map(e=>e.toLowerCase()));
  function matches(name){return !extensions.length||extensions.includes("*")||extensions.includes(path.extname(name).slice(1).toLowerCase());}
  function child(name){
   if(!name||name==="."||name===".."||path.basename(name)!==name||name.includes("\0")||
      (process.platform==="win32"&&(/[<>:"|?*]|[. ]$/.test(name)||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))))throw Error("Enter a valid name.");
   return path.join(folder,name);
  }
  return new Promise((resolve,reject)=>{
   let settled=false;
   function finish(value,error){
    if(settled)return;
    settled=true;
    if(!panel.isDestroyed())panel.destroy();
    if(error)reject(error);else resolve(value);
   }
   panel.once("closed",()=>finish(cancel));
   wc.once("render-process-gone",()=>finish(cancel));
   wc.once("preload-error",(_event,_path,error)=>finish(null,error));
   wc.ipc.handle("architect-dialog",async(event,command,arg)=>{
    if(event.senderFrame!==wc.mainFrame||settled)return;
    if(command==="init")return {options,mode,night,directory,folder,places,name:save?path.basename(defaultPath):""};
    if(command==="ready"){if(!background)panel.show();return;}
    if(command==="cancel"){finish(cancel);return;}
    if(message){
     if(command==="answer"&&Number.isInteger(arg)&&arg>=0&&arg<options.buttons.length)finish({response:arg,checkboxChecked:false});
     return;
    }
    try{
     if(command==="drives"){
      if(process.platform!=="win32"||background)return [];
      const drives=await Promise.all(Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ",async letter=>{
       const drive=letter+":\\";
       try{await fs.access(drive);return drive;}catch{return null;}
      }));
      return drives.filter(Boolean);
     }
     if(command==="mkdir"){await fs.mkdir(child(arg));return {created:true};}
     if(command==="list"){
      const next=path.resolve(folder,arg||".");
      const entries=await fs.readdir(next,{withFileTypes:true});
      const items=entries.filter(d=>d.isDirectory()||(!directory&&d.isFile()&&matches(d.name)))
       .map(d=>({name:d.name,dir:d.isDirectory()})).sort((a,b)=>Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name,undefined,{numeric:true}));
      folder=next;
      return {folder,items};
     }
     if(command==="select"){
      let name=arg.name;
      if(save&&!name.trim())throw Error("Enter a file name.");
      if(save&&!path.extname(name)&&extensions[0]&&extensions[0]!=="*")name+="."+extensions[0];
      const file=directory&&!name?folder:child(name);
      const info=await fs.stat(file).catch(e=>{if(e.code!=="ENOENT")throw e;});
      if(!directory&&info?.isDirectory())return {navigate:file};
      if(directory&&!info?.isDirectory())throw Error("Choose an existing folder.");
      if(!directory&&!matches(name))throw Error("Choose a supported file type: "+extensions.join(", "));
      if(!directory&&!save&&!info?.isFile())throw Error("Choose an existing file.");
      if(save&&info&&!arg.replace)return {overwrite:name};
      lastFolder=folder;
      finish(save?{canceled:false,filePath:file}:{canceled:false,filePaths:[file]});
     }
    }catch(error){return {error:error.message};}
   });
   const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>Architect</title></head><body></body></html>';
   panel.loadURL("data:text/html;charset=utf-8,"+encodeURIComponent(html)).catch(e=>finish(null,e));
  });
 }
 return {
  setTheme(value){if(value==="light"||value==="dark")theme=value;},
  showOpenDialog:(win,opts)=>present(win,"open",opts),
  showSaveDialog:(win,opts)=>present(win,"save",opts),
  showMessageBox:(win,opts)=>present(win,"message",opts),
  showErrorBox:(title,message)=>present(null,"message",{title,message,type:"error",buttons:["Close"],cancelId:0})
 };
}
module.exports={createDialogs};
