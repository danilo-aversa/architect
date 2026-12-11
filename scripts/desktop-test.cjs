const {spawnSync}=require("node:child_process");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {testWindowMode}=require("../apps/desktop/window-chrome.cjs");

function desktopTestEnvironment({locator,windowed=true}={}){
 const mode=testWindowMode()??"background";
 return {
  ...process.env,ARCHITECT_TEST_WINDOW_MODE:mode,ARCHITECT_TEST_WINDOWED:windowed?"1":"0",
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
function headlessBrowserOptions(){
 const executablePath=process.env.UX_BROWSER_EXECUTABLE;
 return {headless:true,...(executablePath?{executablePath}:process.platform==="win32"?{channel:"msedge"}:{})};
}
async function openDesignLibrary(page){
 await page.getByRole("button",{name:"UI/UX",exact:true}).click();
 await page.getByRole("button",{name:"Design library",exact:true}).click();
}
module.exports={desktopTestEnvironment,runElectronFixture,headlessBrowserOptions,openDesignLibrary};
