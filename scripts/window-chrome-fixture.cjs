const {app,BrowserWindow,Menu}=require("electron");
const {createArchitectWindow,applyWindowAction}=require("../apps/desktop/window-chrome.cjs");
app.whenReady().then(async()=>{
 const win=createArchitectWindow(BrowserWindow,Menu,{width:850,height:580,show:true,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
 globalThis.windowProbe={state:()=>({fullscreen:win.isFullScreen(),maximized:win.isMaximized(),minimized:win.isMinimized(),menu:Menu.getApplicationMenu()!==null}),action:a=>applyWindowAction(win,a),restore:()=>win.restore(),key:()=>{win.focus();win.webContents.focus();win.webContents.sendInputEvent({type:"keyDown",keyCode:"F11"});win.webContents.sendInputEvent({type:"keyUp",keyCode:"F11"});}};
 await win.loadURL("data:text/html;charset=utf-8,%3Ctitle%3EWindow%20probe%3C%2Ftitle%3E%3Cbody%3ENative%20window%20probe%3C%2Fbody%3E");
});
app.on("window-all-closed",()=>app.quit());
