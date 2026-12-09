const {app,BrowserWindow,ipcMain,dialog,clipboard}=require("electron");
const {join,resolve}=require("node:path");const {mkdirSync}=require("node:fs");const {CoreClient}=require("./core-client.cjs");const {LocalAccess}=require("./local-access.cjs");
if(process.env.ARCHITECT_DATA_DIR){const dir=resolve(process.env.ARCHITECT_DATA_DIR);mkdirSync(dir,{recursive:true});app.setPath("userData",dir);}
const allowed=new Set(["ping","project.list","project.create","project.update","note.list","note.get","note.save","note.archive","note.restore","note.history","note.revision","context.overview","context.search","context.get","context.changes","work.list","work.get","work.save","chat.list","chat.get","chat.history","chat.create","chat.update","chat.reserve","chat.start","chat.finish","chat.interrupt","chat.handoff","chat.suspend","chat.resume","register.list","register.get","register.create","register.rename","register.column.add","register.row.add","register.query","register.cell.get","register.cell.set","register.cells.set","repository.status","repository.scan","repository.cancel","repository.list","repository.preview","repository.semantic.search","repository.semantic.file","repository.share.info","repository.watch","architecture.list","architecture.get","architecture.save","architecture.archive","architecture.restore","architecture.edges","architecture.edge.create","architecture.edge.update","architecture.edge.archive","architecture.edge.restore","architecture.source.inspect","architecture.history","document.list","document.get","document.save","document.archive","document.restore","document.sections","document.section.get","document.section.save","document.section.move","document.section.archive","document.section.restore","document.history"]);let win,core,local,remote;
function trusted(e){return win&&!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame;}
if(!app.requestSingleInstanceLock()){app.quit();}else{
 app.on("second-instance",()=>{if(win){if(win.isMinimized())win.restore();win.focus();}});
 app.whenReady().then(()=>{
  const data=app.getPath("userData");mkdirSync(data,{recursive:true});
  const exe="architect-core"+(process.platform==="win32"?".exe":"");
  core=new CoreClient(app.isPackaged?join(process.resourcesPath,"core",exe):join(__dirname,"../../target/release",exe),join(data,"architect.sqlite"));
  const bridge=app.isPackaged?join(process.resourcesPath,"core","architect-mcp.exe"):join(__dirname,"../../target/release","architect-mcp"+(process.platform==="win32"?".exe":""));
  const notify=status=>{if(win&&!win.isDestroyed())win.webContents.send("architect:mcp-status",status);};
  const mutate=change=>{if(win&&!win.isDestroyed())win.webContents.send(change.type==="register"?"architect:register-changed":"architect:knowledge-changed",change);};
  local=new LocalAccess(core,data,bridge,notify,mutate,"local");
  remote=new LocalAccess(core,data,bridge,notify,mutate,"remote");
  function connection(mode){if(mode==="remote")return remote;if(mode==="local"||mode==null)return local;throw Error("Invalid connection mode");}
  ipcMain.handle("architect:mcp-status",(e,mode)=>{if(!trusted(e))throw Error("Operation not available.");return connection(mode).status();});
  ipcMain.handle("architect:mcp-enable",(e,p,w,scope,mode)=>{if(!trusted(e))throw Error("Operation not available.");if(mode==="remote"&&scope?.remoteAcknowledged!==true)throw Error("Explicit remote authorization required");return connection(mode).enable(p,w,scope);});
  ipcMain.handle("architect:mcp-disable",(e,mode)=>{if(!trusted(e))throw Error("Operation not available.");return connection(mode).disable();});
  ipcMain.handle("architect:call",(e,m,p)=>{if(!trusted(e)||!allowed.has(m))throw Error("Operation not available.");return core.call(m,p);});
  ipcMain.handle("architect:root",async e=>{if(!trusted(e))throw Error("Operation not available.");const r=await dialog.showOpenDialog(win,{properties:["openDirectory"]});return r.canceled?null:r.filePaths[0];});
  ipcMain.handle("architect:document-import",async(e,projectId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showOpenDialog(win,{title:"Import Markdown document",properties:["openFile"],filters:[{name:"Markdown",extensions:["md","markdown"]}]});
    if(r.canceled||!r.filePaths[0])return null;
    return core.call("document.import",{projectId,path:r.filePaths[0]});
  });
  ipcMain.handle("architect:document-export",async(e,projectId,documentId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Export Markdown document",defaultPath:"document.md",filters:[{name:"Markdown",extensions:["md"]}]});
    if(r.canceled||!r.filePath)return {exported:false};
    return core.call("document.export",{projectId,documentId,path:r.filePath});
  });
  ipcMain.handle("architect:export",async(e,projectId)=>{if(!trusted(e))throw Error("Operation not available.");const r=await dialog.showSaveDialog(win,{title:"Export project",defaultPath:"architect-project.json",filters:[{name:"Architect JSON",extensions:["json"]}]});return r.canceled||!r.filePath?{exported:false}:core.call("project.export",{projectId,path:r.filePath});});
  ipcMain.handle("architect:copy",(e,text)=>{if(!trusted(e)||typeof text!=="string"||Buffer.byteLength(text)>65536)throw Error("Invalid copy request");clipboard.writeText(text);return true;});
  ipcMain.handle("architect:backup",async e=>{if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Back up all Architect projects",defaultPath:"Architect-backup.sqlite",filters:[{name:"SQLite database",extensions:["sqlite"]}]});
    if(r.canceled||!r.filePath)return {saved:false};
    return core.call("data.backup",{path:r.filePath});
  });
  ipcMain.handle("architect:data-path",e=>{if(!trusted(e))throw Error("Operation not available.");return data;});
  win=new BrowserWindow({width:1320,height:850,minWidth:850,minHeight:580,title:"Architect",backgroundColor:"#15181e",webPreferences:{preload:join(__dirname,"preload.cjs"),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));win.webContents.on("will-navigate",e=>e.preventDefault());win.webContents.on("will-attach-webview",e=>e.preventDefault());
  win.on("closed",()=>{win=null;});core.on("unavailable",()=>{local?.disable();remote?.disable();if(win&&!win.isDestroyed())win.webContents.send("architect:unavailable");});
  return win.loadFile(join(__dirname,"../../build/renderer/index.html"));
 }).catch(e=>{dialog.showErrorBox("Architect could not start",e.message);app.quit();});
 app.on("window-all-closed",()=>app.quit());app.on("before-quit",()=>{local?.disable();remote?.disable();core?.stop();});
}
