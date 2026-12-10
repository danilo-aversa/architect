"use strict";
const assert=require("node:assert/strict"),{randomUUID}=require("node:crypto"),{spawnSync}=require("node:child_process"),{join}=require("node:path"),{mkdtempSync,writeFileSync,rmSync}=require("node:fs"),{tmpdir}=require("node:os");
if(!process.versions.electron){const result=spawnSync(require("electron"),[__filename],{stdio:"inherit",windowsHide:true,timeout:90000});if(result.error)throw result.error;process.exitCode=result.status??1;}else{
 const {app,BrowserWindow}=require("electron"),{StarterPreviewClient,standaloneHtml}=require("../apps/desktop/ucs-web-starter.cjs");
 app.on("window-all-closed",()=>{});
 app.whenReady().then(async()=>{
  const client=new StarterPreviewClient(),projectId=randomUUID(),m=client.connect(projectId),ids=Array.from({length:5},()=>randomUUID()),scenario={width:800,height:500,theme:"light"},node=(i,key,props,slots={})=>({id:ids[i],componentKey:"web.starter."+key,componentRevision:m.revision,props,slots});
  const composition={format:"architect-project-composition-v1",projectId,libraryId:m.libraryId,libraryRevision:m.revision,rootId:ids[0],nodes:[node(0,"stack",{direction:"column"},{body:ids.slice(1)}),node(1,"heading",{text:"New project"}),node(2,"button",{label:"Continue",variant:"outline",toggle:true}),node(3,"input",{label:"Name",value:"Initial"}),node(4,"counter",{label:"Count",initial:2})]};
  const dir=mkdtempSync(join(tmpdir(),"ucs-web-"));let production;
  try{
   assert.equal(m.components.length,10);
   const preview=await client.render(projectId,composition,scenario);assert.equal(preview.geometry.length,5);
   const html=standaloneHtml(projectId,composition,scenario),file=join(dir,"screen.html");writeFileSync(file,html);
   production=new BrowserWindow({show:false,frame:false,useContentSize:true,width:800,height:500,paintWhenInitiallyHidden:true,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,offscreen:{deviceScaleFactor:1},backgroundThrottling:false}});
   await production.loadFile(file);const dbg=production.webContents.debugger;dbg.attach("1.3");await dbg.sendCommand("Emulation.setDeviceMetricsOverride",{width:800,height:500,deviceScaleFactor:1,mobile:false,screenWidth:800,screenHeight:500});
   await production.webContents.executeJavaScript("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
   const actual=await dbg.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip:{x:0,y:0,width:800,height:500,scale:1}});
   assert.equal(preview.pngBase64,actual.data,"Exported HTML must render exactly as preview");
   const counter=await client.interact(projectId,preview.sessionId,{nodeId:ids[4],event:"activate"});assert.notEqual(counter.pngBase64,preview.pngBase64);
   const changed=await client.interact(projectId,preview.sessionId,{nodeId:ids[3],event:"change",value:"Edited"});assert.notEqual(counter.pngBase64,changed.pngBase64);
   const dark=await client.render(projectId,composition,{...scenario,theme:"dark"});assert.notEqual(dark.pngBase64,preview.pngBase64);
   const hostile=structuredClone(composition);hostile.nodes[1].props.text="</script><script>window.injected=true</script>";const safe=standaloneHtml(projectId,hostile,scenario);assert.ok(!safe.includes("</script><script>window.injected=true"));
   await assert.rejects(client.render(randomUUID(),composition,scenario));client.disconnect();assert.equal(client.status(projectId),null);
   console.log("UCS_WEB_STARTER PASS",JSON.stringify({components:m.components.length,standaloneHtmlExact:true,interaction:true,dark:true,scope:true}));
  }finally{if(production&&!production.isDestroyed())production.destroy();client.disconnect();rmSync(dir,{recursive:true,force:true});}
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});
 setTimeout(()=>app.exit(1),90000).unref();
}
