const assert=require("node:assert/strict");
const {spawn,spawnSync}=require("node:child_process");
const {once}=require("node:events");
const {createWriteStream,mkdtempSync,rmSync}=require("node:fs");
const {finished}=require("node:stream/promises");
const {writeFile}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {testWindowMode}=require("../apps/desktop/window-chrome.cjs");

function desktopTestEnvironment({locator,windowed=true}={}){
 const mode=testWindowMode()??"background";
 return {
  ...process.env,ARCHITECT_TEST_WINDOW_MODE:mode,ARCHITECT_TEST_WINDOWED:windowed?"1":"0",
  ARCHITECT_TEST_OWNER_PID:String(process.pid),
  ...(locator?{ARCHITECT_STORAGE_CONFIG:locator}:{})
 };
}
function runElectronFixture(entry,timeout){
 const data=mkdtempSync(join(process.env.RUNNER_TEMP||tmpdir(),"architect-electron-"));
 try{
  const result=spawnSync(require("electron"),["--user-data-dir="+data,entry],{
   env:desktopTestEnvironment(),stdio:"inherit",windowsHide:true,timeout
  });
  if(result.error)throw result.error;
  return result.status??1;
 }finally{rmSync(data,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
}
function runBoundedDesktopTest(args,{timeoutMs,idleTimeoutMs,env=process.env,logPath}){
 const windows=process.platform==="win32";
 const log=logPath?createWriteStream(logPath):null;
 const captureOutput=Boolean(log||idleTimeoutMs);
 const child=spawn(process.execPath,args,{env,stdio:captureOutput?["ignore","pipe","pipe"]:"inherit",windowsHide:true,detached:!windows});
 let stopped=false,idleTimer;
 function stop(message){
  if(stopped)return;
  stopped=true;
  console.error(message);
  if(log&&!log.destroyed)log.write(message+"\n");
  if(child.pid&&child.exitCode===null&&child.signalCode===null){
   if(windows){
    const taskkill=join(process.env.SystemRoot||"C:\\Windows","System32","taskkill.exe");
    spawnSync(taskkill,["/PID",String(child.pid),"/T","/F"],{windowsHide:true,stdio:"ignore",timeout:5000});
   }else{
    try{process.kill(-child.pid,"SIGKILL");}catch(error){
     if(error.code!=="ESRCH")console.error(error.message);
    }
   }
   child.kill("SIGKILL");
  }
  child.stdout?.destroy();
  child.stderr?.destroy();
 }
 function resetIdle(){
  if(!idleTimeoutMs||stopped)return;
  clearTimeout(idleTimer);
  idleTimer=setTimeout(()=>stop("Desktop test had no output for "+idleTimeoutMs+" ms"),idleTimeoutMs);
 }
 const interrupt=()=>stop("Desktop test interrupted");
 const terminate=()=>stop("Desktop test terminated");
 let logError;
 const logging=log?finished(log).catch(error=>{logError=error;stop("Could not write the desktop audit log");}):null;
 if(captureOutput){
  child.stdout.on("data",resetIdle);
  child.stderr.on("data",resetIdle);
  child.stdout.pipe(process.stdout,{end:false});
  child.stderr.pipe(process.stderr,{end:false});
  if(log){
   child.stdout.pipe(log,{end:false});
   child.stderr.pipe(log,{end:false});
  }
 }
 resetIdle();
 const timer=setTimeout(()=>stop("Desktop test exceeded "+timeoutMs+" ms"),timeoutMs);
 process.once("SIGINT",interrupt);
 process.once("SIGTERM",terminate);
 return new Promise((resolve,reject)=>{
  child.once("error",reject);
  child.once("close",code=>resolve(stopped?1:(code??1)));
 }).finally(async()=>{
  clearTimeout(timer);
  clearTimeout(idleTimer);
  process.off("SIGINT",interrupt);
  process.off("SIGTERM",terminate);
  if(log){
   log.end();
   await logging;
   if(logError)throw logError;
  }
 });
}
// ElectronApplication.close() waits for Playwright's target/session bookkeeping.
// A crashed/replaced guest can leave that bookkeeping pending. The native close
// request plus the owned OS child's exit is the actual shutdown contract.
async function closeDesktopWindow(child,requestClose,{timeoutMs=10000}={}){
 assert.ok(child?.pid&&child.exitCode===null&&child.signalCode===null,"Desktop process must be running before shutdown");
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),timeoutMs);
 const exited=once(child,"exit",{signal:controller.signal});
 // Subscribe before dispatch. A successful OS exit must not depend on a
 // renderer/CDP promise that can be stranded by destruction of its target.
 const request=Promise.resolve().then(requestClose).catch(error=>{
  if(!/target.*closed|context.*destroyed|browser.*closed|connection.*closed|page.*closed/i.test(String(error)))throw error;
 });
 try{
  const [code,signal]=await Promise.race([exited,request.then(()=>exited)]);
  assert.equal(signal,null,"Desktop was terminated instead of exiting normally");
  assert.equal(code,0,"Desktop did not exit successfully");
  return {code,signal};
 }catch(error){
  if(controller.signal.aborted)throw Error("Native desktop exit exceeded "+timeoutMs+" ms",{cause:error});
  throw error;
 }finally{clearTimeout(timer);controller.abort();}
}
function headlessBrowserOptions(){
 const executablePath=process.env.UX_BROWSER_EXECUTABLE;
 return {headless:true,...(executablePath?{executablePath}:process.platform==="win32"?{channel:"msedge"}:{})};
}
async function openAuthoringFixture(page,projectId,name,key,{discover=false}={}){
 const {openWorkspace}=await import("./ui-navigation.mjs");
 await page.evaluate(async({projectId,name,key,discover})=>{
  await window.architect.call("architecture.save",{projectId,id:crypto.randomUUID(),revision:null,name,kind:"UI pattern",status:"Planned",description:"",model:{ui:{key,subtype:"Prototype",provenance:"Declared",nodes:[],scenarios:[],...(discover?{sourceReference:"auto:discover"}:{})}}});
 },{projectId,name,key,discover});
 await openWorkspace(page,"Chronology");
 await page.getByRole("button",{name:"Design chronology from source",exact:true}).click();
 await page.getByRole("textbox",{name:"Search Lab",exact:true}).fill(key);
 page.once("dialog",dialog=>dialog.accept());
 await page.locator(".arch-list").getByRole("button",{name,exact:true}).click();
}
async function openDesignLibrary(page){
 await page.getByRole("button",{name:"Lab",exact:true}).click();
 await page.getByRole("tab",{name:"Design library",exact:true}).click();
}
async function captureDesktopPage(app,page,options={}){
 if(!app||testWindowMode()==="interactive")return page.screenshot(options);
 // BrowserWindow capture paints the hidden renderer without waiting for a
 // visible Chromium surface or bringing the window to the foreground.
 await page.evaluate(async()=>{await document.fonts.ready;});
 const window=await app.browserWindow(page);
 try{
  const result=await window.evaluate(async win=>{
   const image=await win.webContents.capturePage(undefined,{stayHidden:true});
   if(image.isEmpty())throw Error("Electron captured an empty renderer");
   return image.toPNG().toString("base64");
  });
  const image=Buffer.from(result,"base64");
  if(options.path)await writeFile(options.path,image);
  return image;
 }finally{await window.dispose();}
}
async function confirmDesktopAction(page,action,accept,expected){
 if(testWindowMode()==="interactive"){
  await Promise.all([page.waitForEvent("dialog").then(async dialog=>{
   const type=dialog.type(),message=dialog.message();
   await (accept?dialog.accept():dialog.dismiss());
   assert.equal(type,"confirm");
   assert.match(message,expected);
  }),action()]);
  return;
 }
 return confirmRendererAction(page,action,accept,expected);
}
async function confirmRendererAction(page,action,accept,expected){
 // Answer the application prompt in its renderer, including on hidden windows.
 const probe=await page.evaluateHandle(accept=>{
  const original=window.confirm,messages=[];
  window.confirm=message=>{messages.push(String(message));return accept;};
  return {messages,restore:()=>{window.confirm=original;}};
 },accept);
 try{
  await action();
  const messages=await probe.evaluate(probe=>probe.messages);
  assert.equal(messages.length,1);
  assert.match(messages[0],expected);
 }finally{
  try{await probe.evaluate(probe=>probe.restore());}finally{await probe.dispose();}
 }
}
module.exports={desktopTestEnvironment,runElectronFixture,runBoundedDesktopTest,closeDesktopWindow,headlessBrowserOptions,openAuthoringFixture,openDesignLibrary,captureDesktopPage,confirmDesktopAction,confirmRendererAction};
