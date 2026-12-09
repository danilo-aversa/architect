// Native window chrome is deliberately independent of the database and renderer.
function createArchitectWindow(BrowserWindow,Menu,options,{windowed=false}={}){
 Menu.setApplicationMenu(null);
 const win=new BrowserWindow({...options,frame:false,autoHideMenuBar:true,fullscreen:!windowed});
 win.webContents.on("before-input-event",(event,input)=>{
  if(input.type==="keyDown"&&input.key==="F11"&&!input.isAutoRepeat){event.preventDefault();win.setFullScreen(!win.isFullScreen());}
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
module.exports={createArchitectWindow,applyWindowAction};
