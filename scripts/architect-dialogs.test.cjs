// Run with Electron on the isolated test desktop.
if(!process.versions.electron){
 process.exitCode=require("./desktop-test.cjs").runElectronFixture(__filename,45000);
 return;
}
const {app,BrowserWindow,ipcMain}=require("electron");
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const storage=require("../apps/desktop/storage.cjs");
if(process.env.ARCHITECT_TEST_WINDOW_MODE!=="background")throw Error("Requires background test mode");
const root=fs.mkdtempSync(path.join(app.getPath("userData"),"dialog-test-"));
const paths=storage.ensureDirs(storage.defaults(root));
storage.apply(app,paths);
app.on("window-all-closed",()=>{});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let parent;
async function panel(selector){
 for(let i=0;i<100;i++){
  const child=BrowserWindow.getAllWindows().find(w=>w!==parent);
  if(child&&!child.webContents.isLoading()&&await child.webContents.executeJavaScript("!!document.querySelector("+JSON.stringify(selector)+")")){
   assert.ok(!child.isVisible());
   return script=>child.webContents.executeJavaScript(script);
  }
  await sleep(50);
 }
 throw Error("Missing dialog element "+selector);
}
async function run(){
 const dialog=require("../apps/desktop/architect-dialogs.cjs").createDialogs({background:true});
 const setup=require("../apps/desktop/setup-dialog.cjs").setup;
 const locator=path.join(root,"test.storage.json");
 const bootOptions={argv:[],env:{ARCHITECT_STORAGE_CONFIG:locator},packaged:false,executable:process.execPath};
 const configRoot=path.join(root,"project-storage");
 let relaunched=false;
 await new Promise((resolve,reject)=>{
  const fake={setPath(){},setAppLogsPath(){},commandLine:{appendSwitch(){}},on(){},once(){},whenReady:async()=>{},
   relaunch(){relaunched=true;},quit:resolve,exit:reject};
  const fixture={showOpenDialog:async()=>({filePaths:[configRoot]}),showErrorBox:(_,message)=>reject(Error(message))};
  setup({app:fake,dialog:fixture,storageApi:storage,bootOptions,setupDirectory:root});
 });
 assert.ok(relaunched);
 assert.equal(storage.boot(bootOptions).config.root,configRoot);
 const file=path.join(root,"Record.md");
 fs.writeFileSync(file,"test");
 parent=new BrowserWindow({show:false,focusable:false,webPreferences:{backgroundThrottling:false,preload:path.resolve("apps/desktop/preload.cjs"),additionalArguments:["--architect-custom-dialogs"]}});
 await parent.loadURL("data:text/html,Architect");
 // Feed a disk-backed File through Chromium and the real isolated preload bridge.
 const zip=path.join(root,"Knowledge.zip");
 fs.writeFileSync(zip,"fixture");
 const debug=parent.webContents.debugger;
 debug.attach();
 try{
  await parent.webContents.executeJavaScript("document.body.innerHTML='<input type=file>'");
  const {root:document}=await debug.sendCommand("DOM.getDocument");
  const {nodeId}=await debug.sendCommand("DOM.querySelector",{nodeId:document.nodeId,selector:"input"});
  await debug.sendCommand("DOM.setFileInputFiles",{nodeId,files:[zip]});
  parent.webContents.ipc.handle("architect:records-zip",(_,action,project,file)=>[action,project,file]);
  const args=await parent.webContents.executeJavaScript("window.architect.recordsZip('import','project',document.querySelector('input').files[0])");
  assert.deepEqual(args,["import","project",zip]);
 }finally{debug.detach();}
 const filters=[{extensions:["md"]}];
 dialog.setTheme("dark");
 let result=dialog.showOpenDialog(parent,{title:"Import Markdown",defaultPath:root,filters});
 let evaluate=await panel("section .file");
 assert.equal(await evaluate("document.querySelectorAll('section .file').length"),1);
 await evaluate("document.querySelector('section .file').click();document.querySelector('footer .primary').click();true");
 assert.deepEqual((await result).filePaths,[file]);
 result=dialog.showSaveDialog(parent,{title:"Export Markdown",defaultPath:file,filters});
 evaluate=await panel("section .file");
 await evaluate("document.querySelector('footer .primary').click();true");
 evaluate=await panel(".sub .primary");
 await evaluate("document.querySelector('.sub .primary').click();true");
 assert.equal((await result).filePath,file);
 result=dialog.showOpenDialog(null,{title:"Select folder",defaultPath:root,properties:["openDirectory"]});
 evaluate=await panel("section .folder");
 await evaluate("document.querySelector('.row button:last-child').click();document.querySelector('.sub input').value='Sample';document.querySelector('.sub .primary').click();true");
 await panel("section p");
 await evaluate("document.querySelector('footer .primary').click();true");
 assert.deepEqual((await result).filePaths,[path.join(root,"Sample")]);
 dialog.setTheme("light");
 result=dialog.showMessageBox(parent,{message:"Overwrite?",buttons:["Cancel","Replace"],cancelId:0});
 evaluate=await panel(".light footer");
 await evaluate("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));true");
 assert.equal((await result).response,0);
 ipcMain.once("architect:confirm",(e,message)=>{
  dialog.showMessageBox(parent,{title:"Test",message,buttons:["Cancel","Confirm"],cancelId:0}).then(r=>{e.returnValue=r.response===1;});
 });
 result=parent.webContents.executeJavaScript("window.architect.confirmAction('Check custom confirmation')");
 evaluate=await panel("main h2");
 assert.equal(await evaluate("document.querySelector('main h2').textContent"),"Check custom confirmation");
 await evaluate("document.querySelector('footer .primary').click();true");
 assert.equal(await result,true);
 result=dialog.showErrorBox("Failed","Example");
 evaluate=await panel("main .error");
 await evaluate("document.querySelector('footer button').click();true");
 await result;
 console.log("PASS: file, overwrite, directory creation, cancel, renderer confirmation and error");
}
function finish(code){
 for(const win of BrowserWindow.getAllWindows())win.destroy();
 app.exit(code);
}
setTimeout(()=>{console.error("Timed out");finish(1);},30000);
app.whenReady().then(run).then(()=>finish(0),e=>{console.error(e);finish(1);});
