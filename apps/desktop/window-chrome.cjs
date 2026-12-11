// Native window chrome is deliberately independent of the database and renderer.
function testWindowMode(env=process.env){
 const mode=env.ARCHITECT_TEST_WINDOW_MODE;
 if(mode!==undefined&&!["background","inactive","interactive"].includes(mode))throw Error("Invalid Architect test window mode");
 return mode;
}
function watchTestOwner(mode,app,BrowserWindow,env=process.env){
 const owner=Number(env.ARCHITECT_TEST_OWNER_PID);
 if(!mode||!Number.isInteger(owner)||owner<1||owner>0x7fffffff)return;
 const timer=setInterval(()=>{
  try{process.kill(owner,0);}
  catch(error){
   if(error.code==="ESRCH"){
    clearInterval(timer);
    // The vanished runner cannot handle a pending renderer confirmation.
    for(const window of BrowserWindow.getAllWindows()){
     if(!window.isDestroyed())window.destroy();
    }
    app.quit();
   }
  }
 },1000);
 timer.unref();
 return timer;
}
function passiveTestWindow(mode){return mode==="background"||mode==="inactive";}
function showTestWindow(win,mode){
 if(mode==="inactive")win.showInactive();
 else if(mode!=="background")win.show();
}
function createArchitectWindow(BrowserWindow,Menu,options,{windowed=false,testMode}={}){
 Menu.setApplicationMenu(null);
 const passive=passiveTestWindow(testMode);
 const win=new BrowserWindow({
  ...options,frame:false,autoHideMenuBar:true,fullscreen:!passive&&!windowed,
  // Keep DOM fullscreen working without promoting a passive window on Windows.
  ...(passive?{show:false,focusable:false,paintWhenInitiallyHidden:true,webPreferences:{
   ...options.webPreferences,backgroundThrottling:false,disableHtmlFullscreenWindowResize:true
  }}:{})
 });
 win.webContents.on("before-input-event",(event,input)=>{
  if(!passive&&input.type==="keyDown"&&input.key==="F11"&&!input.isAutoRepeat){event.preventDefault();win.setFullScreen(!win.isFullScreen());}
 });
 return win;
}
function applyWindowAction(win,action){
 if(!win||win.isDestroyed())throw Error("Window unavailable");
 switch(action){
  case "minimize":win.minimize();break;
  case "maximize":
   if(win.isFullScreen()){
    win.once("leave-full-screen",()=>{if(!win.isDestroyed())win.maximize();});
    win.setFullScreen(false);
   }else if(win.isMaximized())win.unmaximize();else win.maximize();
   break;
  case "fullscreen":win.setFullScreen(!win.isFullScreen());break;
  case "close":win.close();break;
  default:throw Error("Unknown window action");
 }
}
// Native pickers and prompts require a fixture response in a passive test.
// Keep production Electron dialogs and the policy decisions in their callers.
function cancelPassiveDialogs(dialog){
 dialog.showErrorBox=(title,message)=>console.error(title+"\n"+message);
 dialog.showOpenDialog=async()=>({canceled:true,filePaths:[]});
 dialog.showSaveDialog=async()=>({canceled:true});
 dialog.showMessageBox=async(...args)=>{
  const {cancelId,buttons}=args.at(-1);
  const response=cancelId??buttons?.findIndex(label=>label.toLowerCase()==="cancel")??-1;
  if(response<0)throw Error("Native prompt requires a fixture response in passive tests");
  return {response,checkboxChecked:false};
 };
}
module.exports={watchTestOwner,createArchitectWindow,applyWindowAction,testWindowMode,passiveTestWindow,showTestWindow,cancelPassiveDialogs};
