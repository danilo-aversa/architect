const {app,BrowserWindow,Menu}=require("electron");
const {createArchitectWindow,applyWindowAction,testWindowMode,passiveTestWindow,showTestWindow,watchTestOwner}=require("../apps/desktop/window-chrome.cjs");
const testMode=testWindowMode();
const testOwnerWatch=watchTestOwner(testMode,app,BrowserWindow);
app.on("will-quit",()=>clearInterval(testOwnerWatch));
app.whenReady().then(async()=>{
 const win=createArchitectWindow(BrowserWindow,Menu,{width:850,height:580,show:true,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}},{testMode});
 globalThis.windowProbe={state:()=>({fullscreen:win.isFullScreen(),maximized:win.isMaximized(),minimized:win.isMinimized(),visible:win.isVisible(),focused:win.isFocused(),menu:Menu.getApplicationMenu()!==null}),action:a=>applyWindowAction(win,a),restore:()=>win.restore(),key:()=>{if(passiveTestWindow(testMode))throw Error("Focus requires interactive mode");win.focus();win.webContents.focus();win.webContents.sendInputEvent({type:"keyDown",keyCode:"F11"});win.webContents.sendInputEvent({type:"keyUp",keyCode:"F11"});}};
 const html='<title>Window probe</title><body style="background:white;color:black"><h1>Native window probe</h1><input aria-label="Probe text"><button onclick="this.textContent=&quot;Saved&quot;">Save</button></body>';
 await win.loadURL("data:text/html;charset=utf-8,"+encodeURIComponent(html));
 if(passiveTestWindow(testMode))showTestWindow(win,testMode);
});
app.on("window-all-closed",()=>app.quit());
