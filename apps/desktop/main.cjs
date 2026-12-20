const {app,BrowserWindow,ipcMain,dialog:nativeDialog,clipboard,Menu,safeStorage,session}=require("electron");
const {join,resolve,extname}=require("node:path");const {randomUUID}=require("node:crypto");const github=require("./github-client.cjs");
const {mkdirSync,readdirSync,realpathSync,existsSync,rmSync,statSync}=require("node:fs");
const {mkdtemp,rm}=require("node:fs/promises");const {once}=require("node:events");const {CoreClient}=require("./core-client.cjs");const {LocalAccess,ProjectAccess}=require("./local-access.cjs");const {installedScreen}=require("./ux-lab.cjs");
const storageApi=require("./storage.cjs");const {registerExternalPreview}=require("./external-preview-ipc.cjs");const {StarterPreviewClient}=require("./ucs-web-starter.cjs");const {AutomaticPreviewClient}=require("./ucs-auto-preview.cjs");let externalPreview,storage;
const {createArchitectWindow,applyWindowAction,testWindowMode,passiveTestWindow,showTestWindow,cancelPassiveDialogs,watchTestOwner}=require("./window-chrome.cjs");
const workspaceSwitchArgument="--architect-open-workspace=";
const {registerPrototypeScheme,PrototypeRuntime}=require("./prototype-runtime.cjs");
registerPrototypeScheme();
let labRuntime,testMode,prototypeRuntime,prototypeThumbnails;
try{testMode=testWindowMode();}
catch(e){console.error(e.message);app.exit(1);return;}
const passive=passiveTestWindow(testMode);
const dialog=passive?nativeDialog:require("./architect-dialogs.cjs").createDialogs();
if(passive)cancelPassiveDialogs(dialog);
const bootOptions={argv:process.argv,env:process.env,executable:process.execPath,packaged:app.isPackaged};
let startupError,setupDirectory;
try{
 if(testMode&&!process.env.ARCHITECT_STORAGE_CONFIG)throw Error("Architect tests require an explicit isolated storage locator");
 storage=storageApi.boot({...bootOptions,choose:parent=>{
  if(testMode)throw Error("Architect test storage locator is missing");
  setupDirectory=parent;return null;
 }});
 if(storage)storageApi.apply(app,storage.config);
}catch(error){storage=null;startupError=error;}
const allowed=new Set(["project.query","project.edit","execution.status","execution.update","execution.next","execution.result","ping","project.list","project.create","project.update","knowledge.collections.list","knowledge.collection.save","knowledge.position.get","knowledge.position.set","note.list","note.blocks.read","note.get","note.save","note.archive","note.restore","note.history","note.revision","decision.links","decision.candidates","decision.supersede","decision.correct","chronology.list","chronology.github.import","context.overview","context.search","context.get","context.changes","work.list","work.get","work.save","work.summary","chat.list","chat.get","chat.history","chat.create","chat.update","chat.reserve","chat.start","chat.finish","chat.interrupt","chat.handoff","chat.suspend","chat.resume","register.list","register.get","register.reference.search","register.create","register.rename","register.column.add","register.column.preview","register.column.update","register.row.add","register.query","register.cell.get","register.cell.set","register.cells.set","register.tsv.parse","register.views.list","register.view.save","register.view.delete","repository.status","repository.git.head","repository.git.history","repository.git.staged","repository.git.staged.patch","repository.git.unstaged","repository.git.unstaged.patch","repository.git.changes","repository.git.patch","repository.scan","repository.cancel","repository.list","repository.changes","repository.preview","repository.semantic.search","repository.semantic.file","repository.share.info","repository.watch","architecture.prototype.source.edit","architecture.prototype.source.read","architecture.prototype.source.resolve","architecture.prototype.source.purge","architecture.list","architecture.map","architecture.map.node.create","architecture.map.layout","architecture.map.edge.get","architecture.map.edge.update","architecture.ui.seed","architecture.ui.asset.get","architecture.knowledge.links","architecture.record.links","architecture.target.search","architecture.get","architecture.revision","architecture.save","architecture.archive","architecture.restore","architecture.edges","architecture.edge.create","architecture.edge.update","architecture.edge.archive","architecture.edge.restore","architecture.source.inspect","architecture.source.review","architecture.source.reconnect","architecture.history","document.list","document.get","document.save","document.archive","document.restore","document.sections","document.section.get","document.section.blocks.read","document.section.save","document.section.move","document.section.archive","document.section.restore","document.history","github.status","github.list","github.record.get","github.work.links","github.record.links","github.work.link","github.work.unlink"]);let win,core,local,remote,tunnel,projectAccess,janitor,activeTemp,storageChanging=false;const workers=new Map();
async function stopCore(client){
 const closed=client.child?once(client.child,"close").catch(()=>{}):null;
 client.stop();
 await closed;
}
function stopWorkers(){for(const worker of workers.values())worker.disable();workers.clear();}
function retireWorkerConversation(projectId,slotId,conversationId){
  const bindings=new Set(["local","remote"].map(mode=>JSON.stringify([projectId,mode,slotId,conversationId])));
  for(const [id,worker] of workers){
    if(!bindings.has(worker.workerKey))continue;
    workers.delete(id);
    try{worker.disable();}catch{console.warn("Could not remove a retired worker configuration.");}
  }
}
function trusted(e){return !storageChanging&&win&&!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame;}
if(!storage){
 if(passive){console.error(startupError);app.exit(1);return;}
 require("./setup-dialog.cjs").setup({app,dialog,storageApi,bootOptions,setupDirectory,startupError});
}else if(!app.requestSingleInstanceLock()){app.quit();}else{
 const {Janitor,createSession}=require("./janitor.cjs");
 try{activeTemp=createSession(storage.config.paths.temp);app.setPath("temp",activeTemp);process.env.TEMP=activeTemp;process.env.TMP=activeTemp;process.env.TMPDIR=activeTemp;}catch(e){app.whenReady().then(()=>dialog.showErrorBox("Architect maintenance storage unavailable",String(e.message||e))).finally(()=>app.exit(1));return;}
 app.on("second-instance",()=>{if(!passive&&win){if(win.isMinimized())win.restore();win.focus();}});
 app.whenReady().then(async()=>{
  const exe="architect-core"+(process.platform==="win32"?".exe":"");
  const coreExecutable=app.isPackaged?join(process.resourcesPath,"core",exe):join(__dirname,"../../target/release",exe);
  const requestedWorkspace=process.argv.find(arg=>arg.startsWith(workspaceSwitchArgument));
  let workspaceNotice;
  if(requestedWorkspace){
    let candidate;
    try{
      const target=realpathSync(requestedWorkspace.slice(workspaceSwitchArgument.length));
      const next=storageApi.validate({...storage.config,paths:{...storage.config.paths,data:target}},storage.forbidden);
      candidate=new CoreClient(coreExecutable,join(next.paths.data,"architect.sqlite"),next.paths.cache,{existing:true});
      await candidate.call("ping");
      storage.config=storageApi.saveConfig(storage.file,next,{forbidden:storage.forbidden});
      core=candidate;
    }catch{
      if(candidate)await stopCore(candidate);
      workspaceNotice="Could not open the selected workspace. Architect kept the previous workspace.";
    }
  }
  const paths=storage.config.paths,data=paths.data,mcpData=paths.mcp;
  janitor=new Janitor({paths,activeTemp,cache:session.defaultSession,cleanSources:()=>prototypeRuntime?.maintain()});
  ipcMain.handle("architect:janitor-status",e=>{if(!trusted(e))throw Error("Operation not available.");return janitor.inventory();});
  ipcMain.handle("architect:janitor-run",async e=>{if(!trusted(e))throw Error("Operation not available.");await janitor.run("manual");return janitor.inventory();});
  ipcMain.handle("architect:janitor-policy",(e,value)=>{if(!trusted(e))throw Error("Operation not available.");return janitor.configure(value);});
  for(const name of readdirSync(mcpData)){if(/^mcp-chat-[0-9a-f-]{36}\.json(?:\.[0-9a-f]+)?$/.test(name))rmSync(join(mcpData,name),{force:true});}
  core??=new CoreClient(coreExecutable,join(data,"architect.sqlite"),paths.cache);
  const bridge=app.isPackaged?join(process.resourcesPath,"core","architect-mcp.exe"):join(__dirname,"../../target/release","architect-mcp"+(process.platform==="win32"?".exe":""));
  const notify=status=>{if(win&&!win.isDestroyed())win.webContents.send("architect:mcp-status",status);};
  const mutate=change=>{if(change.kind==="prototype-source-purged"||change.kind==="architecture-archived")void prototypeThumbnails?.forget(change.projectId,change.id);if(change.kind==="prototype-source-purged")void prototypeRuntime?.purge(change.projectId,change.id).catch(()=>console.warn("Prototype state cleanup deferred"));else if(change.kind==="architecture-archived")prototypeRuntime?.close(change.projectId,change.id);if(win&&!win.isDestroyed())win.webContents.send(change.type==="architecture"?"architect:architecture-changed":change.type==="register"?"architect:register-changed":change.type==="document"?"architect:document-changed":change.type==="collaboration"?"architect:collaboration-changed":"architect:knowledge-changed",change);};
  local=new LocalAccess(core,mcpData,bridge,notify,mutate,"local",null,activeTemp);
  remote=new LocalAccess(core,mcpData,bridge,notify,mutate,"remote",null,activeTemp);
  const {TunnelManager}=require("./tunnel-manager.cjs");
  tunnel=new TunnelManager({directory:mcpData,workspace:realpathSync(data),remote,crypto:safeStorage,notify:s=>{if(win&&!win.isDestroyed())win.webContents.send("architect:tunnel-status",s);}});
  projectAccess=new ProjectAccess({local,remote,directory:mcpData,workspace:realpathSync(data),crypto:safeStorage});
  if(tunnel.settings?.grant){try{projectAccess.migrateRemote(tunnel.settings.grant);tunnel.persist({...tunnel.settings,grant:null});}catch{tunnel.failClosed("Could not migrate project authorization");}}
  prototypeRuntime=new PrototypeRuntime({core,selected:()=>projectAccess.selected,notify:(type,value)=>{if(win&&!win.isDestroyed())win.webContents.send("architect:prototype-"+type,value);}});
  const {PrototypeThumbnails}=require("./prototype-thumbnails.cjs");
  const {previewContract}=require("./lab-source-interactions.cjs");
  prototypeThumbnails=new PrototypeThumbnails({runtime:prototypeRuntime,cache:realpathSync(paths.cache),rendererKey:JSON.stringify([1,previewContract({}).application,process.versions.chrome]),isActive:p=>!storageChanging&&projectAccess.selected===p&&!!win&&!win.isDestroyed()});
  const {configureImplementationDiff,implementationDiff}=require("./implementation-diff-service.cjs");
  configureImplementationDiff(core,realpathSync(paths.cache));
  ipcMain.handle("architect:implementation-diff",async(e,p)=>{
   if(!trusted(e)||!p||projectAccess.selected!==p.projectId)throw Error("Operation not available.");
   const {VisualLab}=require("./ux-lab.cjs"),lab=new VisualLab({core,projectId:p.projectId,temp:activeTemp,architectureShared:true,architectureWrite:false,mutated:()=>{},isActive:()=>!storageChanging&&projectAccess.selected===p.projectId&&!!win&&!win.isDestroyed()});
   try{const result=await implementationDiff(lab,p);if(result.imageBase64){const hex=Buffer.from(result.imageBase64,"base64").toString("hex");return {...result,imageBase64:undefined,hex};}return result;}finally{lab.dispose();}
  });
  const {LabRuntime}=require("./lab-runtime.cjs");
  labRuntime=new LabRuntime({catalog:require('./runtime-catalog.cjs').runtimeCatalog(bridge,{local,remote}),core,data,temp:activeTemp,window:()=>win,mutate,thumbnails:prototypeThumbnails,
   selected:()=>storageChanging?null:projectAccess.selected});
  local.runtime=remote.runtime=labRuntime;
  ipcMain.handle("architect:runtime",(e,p,action,args)=>{
   if(!trusted(e))throw Error("Operation not available.");
   if(action==="importFile"||action==="exportFile")return require("./runtime-portable.cjs").transfer(labRuntime,dialog,win,paths.exports,p,action,args);
   return labRuntime.call(p,action,args);
  });
  ipcMain.handle("architect:prototype-thumbnail",(e,p)=>{if(!trusted(e))throw Error("Operation not available.");return prototypeThumbnails.get(p);});
  for(const [name,handler] of Object.entries({build:p=>prototypeRuntime.build(p),inspect:p=>prototypeRuntime.inspect(p),surface:p=>prototypeRuntime.surface(p),shortcut:p=>{const g=prototypeRuntime.guests.get(p.guestId);if(!g||typeof p.shortcut!=="string"||p.shortcut.length>60)throw Error("Invalid picker shortcut");prototypeRuntime.purpose(g.wc);g.shortcut=p.shortcut;return true;},release:p=>{prototypeRuntime.guard(p);prototypeRuntime.close(p.projectId,p.id);return true;}})){ipcMain.handle("architect:prototype-"+name,(e,p)=>{if(!trusted(e))throw Error("Operation not available.");return handler(p);});}
  ipcMain.handle("architect:prototype-compare-revisions",(e,p)=>{
   if(!trusted(e)||!p||projectAccess.selected!==p.projectId)throw Error("Operation not available.");
   prototypeRuntime.guard(p);
   if(p.baselineRevision===p.revision)throw Error("Choose two distinct revisions");
   return require("./ux-lab.cjs").compareSourceRevisions({core,projectId:p.projectId,temp:activeTemp,isActive:()=>!storageChanging&&projectAccess.selected===p.projectId&&!!win&&!win.isDestroyed(),id:p.id,baselineRevision:p.baselineRevision,revision:p.revision,theme:p.theme,viewport:p.viewport,parameters:p.parameters});
  });
  ipcMain.handle("architect:prototype-record",(e,p)=>{if(!trusted(e))throw Error("Operation not available.");return require("./prototype-quality.cjs").recordLive(prototypeRuntime,p);});
  ipcMain.handle("architect:prototype-diagnostics",(e,p)=>{if(!trusted(e))throw Error("Operation not available.");return require("./prototype-quality.cjs").inspectLive(prototypeRuntime,p);});
  ipcMain.handle("architect:prototype-share-capture",async(e,p)=>{
   if(!trusted(e)||!p||!["local","remote"].includes(p.mode))throw Error("Operation not available.");
   const access=p.mode==="local"?local:remote,grant=access.session;
   if(!grant?.lab||!grant.architectureShared||grant.projectId!==p.projectId)throw Error("Enable Lab and Architecture sharing on the selected connection");
   return grant.lab.captureLive(prototypeRuntime,p);
  });
  externalPreview=registerExternalPreview({ipcMain,trusted,core,onUnavailable:projectId=>{if(win&&!win.isDestroyed())win.webContents.send("architect:external-preview-unavailable",projectId);},selected:()=>projectAccess.selected,starter:new StarterPreviewClient(),automatic:new AutomaticPreviewClient({core,cache:paths.cache,compilerPath:app.isPackaged?join(process.resourcesPath,"ucs-typescript","typescript.js"):require.resolve("typescript"),approve:async root=>(await dialog.showMessageBox(win,{type:"question",title:"Discover project UI",message:"Run the trusted local project renderer?",detail:"Source: "+root+"\nArchitect copies indexed source to its configured cache. The existing project dependencies and Vite run in a separate developer process without inherited account tokens. This is not an OS sandbox; run only projects you trust. The first discovered project UI library is saved in Architect; existing libraries and studies are preserved. No dependency installation or network access is requested.",buttons:["Cancel","Discover UI"],defaultId:0,cancelId:0,noLink:true})).response===1}),approveApply:async(p,key,create,plan)=>(await dialog.showMessageBox(win,{type:"question",title:"Apply project screen",message:create?"Create a new screen in the connected project?":"Replace the linked screen in the connected project?",detail:"Project: "+p+"\nScreen: "+key+"\nThe approved renderer owns the target source. Existing source revision must still match."+(plan?"\nFile: "+plan.path+"\n"+String(plan.diff||"").slice(0,2200):""),buttons:["Cancel","Apply"],defaultId:0,cancelId:0,noLink:true})).response===1,readSource:async guard=>{const choice=await dialog.showOpenDialog(win,{title:"Acquire screen source",properties:["openFile"],filters:[{name:"Canonical screen source",extensions:["json","html"]}]});if(choice.canceled||!choice.filePaths[0])return null;guard();const fs=require("node:fs/promises"),handle=await fs.open(choice.filePaths[0],"r");try{const info=await handle.stat();if(!info.isFile()||info.size>4*1024*1024)throw Error("Invalid or oversized screen source");const data=Buffer.alloc(info.size+1);const {bytesRead}=await handle.read(data,0,data.length,0);if(bytesRead!==info.size)throw Error("Source changed during read");guard();return data.subarray(0,bytesRead).toString("utf8");}finally{await handle.close();}},saveSource:async(source,guard)=>{const choice=await dialog.showSaveDialog(win,{title:"Export screen composition",defaultPath:"screen.ucs.json",filters:[{name:"UCS source",extensions:["json"]}]});if(choice.canceled||!choice.filePath)return {saved:false};guard();await require("node:fs/promises").writeFile(choice.filePath,source,{encoding:"utf8"});return {saved:true};},saveHtml:async(html,guard)=>{const choice=await dialog.showSaveDialog(win,{title:"Export project web page",defaultPath:"screen.html",filters:[{name:"HTML",extensions:["html"]}]});if(choice.canceled||!choice.filePath)return {saved:false};guard();await require("node:fs/promises").writeFile(choice.filePath,html,{encoding:"utf8"});return {saved:true};},approve:async(p,port)=>(await dialog.showMessageBox(win,{type:"question",title:"Connect project preview",message:"Connect to the separately launched local project renderer?",detail:"Project: "+p+"\nEndpoint: 127.0.0.1:"+port+"\nOnly connect to a runner you started and trust. Preview compositions will be sent to this process. The access token is not saved.",buttons:["Cancel","Connect"],defaultId:0,cancelId:0,noLink:true})).response===1});
  ipcMain.handle("architect:mcp-select-project",(e,p)=>{if(!trusted(e))throw Error("Operation not available.");if(p!==projectAccess.selected){void labRuntime.reset();prototypeRuntime.projectChanged(p);}externalPreview.projectChanged(p);return projectAccess.select(p).then(result=>{tunnel.publish();return result;});});
  ipcMain.handle("architect:tunnel-status",e=>{if(!trusted(e))throw Error("Operation not available.");return tunnel.status();});
  ipcMain.handle("architect:tunnel-choose",async e=>{if(!trusted(e))throw Error("Operation not available.");const r=await dialog.showOpenDialog(win,{title:"Choose OpenAI tunnel-client.exe",properties:["openFile"],filters:[{name:"Executable",extensions:["exe"]}]});return r.canceled?null:r.filePaths[0];});
  ipcMain.handle("architect:tunnel-configure",(e,input)=>{if(!trusted(e)||process.platform!=="win32")throw Error("Windows secure tunnel configuration unavailable");const old=tunnel.settings;if(old&&(String(input?.tunnelId||"").trim()!==old.tunnelId||(typeof input?.apiKey==="string"&&input.apiKey.trim()&&input.apiKey.trim()!==old.key)))projectAccess.clear("remote");return tunnel.configure(input);});
  ipcMain.handle("architect:tunnel-action",(e,action)=>{if(!trusted(e))throw Error("Operation not available.");if(action==="start")return tunnel.start();if(action==="stop")return tunnel.stop();if(action==="restart")return tunnel.restart();throw Error("Invalid tunnel action");});
  function connection(mode){if(mode==="remote")return remote;if(mode==="local"||mode==null)return local;throw Error("Invalid connection mode");}
  ipcMain.handle("architect:mcp-status",(e,mode)=>{if(!trusted(e))throw Error("Operation not available.");return connection(mode).status();});
  ipcMain.handle("architect:mcp-enable",(e,p,w,scope,mode)=>{if(!trusted(e))throw Error("Operation not available.");if(mode==="remote"&&scope?.remoteAcknowledged!==true)throw Error("Explicit remote authorization required");return projectAccess.enable(p,w,scope,mode||"local").then(status=>{if(mode==="remote")tunnel.grantEnabled();return status;});});
  ipcMain.handle("architect:mcp-disable",(e,mode)=>{if(!trusted(e))throw Error("Operation not available.");const status=projectAccess.revoke(mode||"local");prototypeRuntime.projectChanged(null);if(mode==="remote")tunnel.publish();return status;});
  ipcMain.handle("architect:worker-list",(e,p,mode)=>{
    if(!trusted(e)||!["local","remote"].includes(mode))throw Error("Invalid worker grant request");
    for(const [id,w] of workers){if(!w.session&&!w.starting)workers.delete(id);}
    return [...workers.values()].map(w=>w.status()).filter(s=>s.projectId===p&&s.mode===mode);
  });
  ipcMain.handle("architect:worker-enable",async(e,p,scope,mode)=>{
    if(!trusted(e)||!["local","remote"].includes(mode)||!scope||typeof scope!=="object")throw Error("Invalid worker grant request");
    if(mode==="remote"&&scope.remoteAcknowledged!==true)throw Error("Explicit remote authorization required");
    for(const [id,w] of workers){if(!w.session&&!w.starting)workers.delete(id);}
    const key=JSON.stringify([p,mode,scope.workerSlotId,scope.workerConversationId]);if([...workers.values()].some(w=>w.workerKey===key))throw Error("This conversation already has a grant in this mode");
    if(workers.size>=16)throw Error("At most sixteen worker grants; revoke unused grants");
    const id=randomUUID();const worker=new LocalAccess(core,mcpData,bridge,()=>{},mutate,mode,id);worker.workerKey=key;workers.set(id,worker);
    try{const status=await worker.enable(p,scope.allowWrite===true,scope);if(workers.get(id)!==worker){worker.disable();throw Error("Worker setup cancelled");}return status;}catch(e){worker.disable();workers.delete(id);throw e;}
  });
  ipcMain.handle("architect:worker-disable",(e,id)=>{
    if(!trusted(e)||!workers.has(id))throw Error("Worker grant not found");
    const worker=workers.get(id);worker.disable();workers.delete(id);return true;
  });
  const githubTokens=new Map(),githubBusy=new Set();
  ipcMain.handle("architect:github-sync",async(e,p,request)=>{
    if(!trusted(e)||!request||typeof request!=="object")throw Error("Invalid GitHub request");
    if(githubBusy.has(p))throw Error("GitHub sync already running");
    githubBusy.add(p);
    try{
      const cached=await core.call("github.status",{projectId:p}),old=cached.link;
      const name=github.repositoryName(request.name),kind=request.kind,page=request.page;
      const existingToken=githubTokens.get(p);const token=request.token||(existingToken?.name.toLowerCase()===name.toLowerCase()?existingToken.token:"");
      const repository=await github.metadata(name,{token});
      const replacement=old&&old.providerId!==repository.providerId;
      if(replacement&&request.replace!==true)throw Error("Repository identity changed; explicitly connect the replacement");
      const current=old&&!replacement&&old.defaultBranch===repository.defaultBranch&&old.private===repository.private;
      const previous=current?cached.pages.find(v=>v.kind===kind&&v.page===page):null;
      const result=await github.fetchPage(repository,kind,page,{token,etag:previous?.etag});
      const applied=await core.call("github.apply",{projectId:p,repository,kind,page,expectedRevision:old?.revision??null,expectedScope:old?.scopeId??null,replace:!!replacement,...result});
      if(token)githubTokens.set(p,{name:repository.fullName,token});else githubTokens.delete(p);
      return applied;
    }finally{githubBusy.delete(p);}
  });
  ipcMain.handle("architect:github-detail",async(e,p,request)=>{
    if(!trusted(e)||githubBusy.has(p))throw Error("GitHub operation unavailable");
    githubBusy.add(p);
    try{return await github.readAttachedDetail(core,p,request,{getToken:link=>{const value=githubTokens.get(p);return value?.name.toLowerCase()===link.fullName.toLowerCase()?value.token:"";}});}
    finally{githubBusy.delete(p);}
  });
  ipcMain.handle("architect:github-forget-token",(e,p)=>{if(!trusted(e)||githubBusy.has(p))throw Error("GitHub operation unavailable");githubTokens.delete(p);return true;});
  ipcMain.handle("architect:github-detach",async(e,p,revision)=>{if(!trusted(e)||githubBusy.has(p))throw Error("GitHub operation unavailable");const v=await core.call("github.detach",{projectId:p,revision});githubTokens.delete(p);return v;});
  ipcMain.handle("architect:ui-screen",async(e,input)=>{if(!trusted(e)||!input||typeof input.scenario!=="string"||typeof input.theme!=="string"||typeof input.viewport!=="string")throw Error("Invalid screen request");return installedScreen({scenario:input.scenario,theme:input.theme,viewport:input.viewport},input.interactive===true,win,testMode);});
  ipcMain.handle("architect:call",async(e,m,p)=>{
    if(!trusted(e)||!allowed.has(m))throw Error("Operation not available.");
    const instance=core;
    if(m.startsWith("execution.")&&p?._access!==undefined)throw Error("Invalid desktop context");
    if(m==="project.query"||m==="project.edit"){
      p={...p,_grant:{transport:"desktop",write:true,direction:true,architecture:true,architectureWrite:true,collaboration:true,plan:true,documentId:p.documentId??null}};
    }
    const value=await instance.call(m,p);
    if(m==="project.update"&&labRuntime.p===p.projectId&&labRuntime.repository!==(value.root||null))await labRuntime.reset();
    if((m==="execution.update"||m==="execution.result"||m==="execution.next"&&p.mode==="take")&&core===instance&&!storageChanging)
      mutate({type:"collaboration",kind:"work",projectId:p.projectId,id:value.workId??"",revision:value.revision??""});
    if(m==="architecture.prototype.source.purge"){await prototypeThumbnails.forget(p.projectId,p.id);await prototypeRuntime.purge(p.projectId,p.id);}
    if(m==="architecture.prototype.source.edit"&&value.saved===true&&core===instance&&!storageChanging){
      mutate({type:"architecture",projectId:value.projectId,id:value.id,revision:value.revision});
      for(const item of value.updatedConsumers||[])mutate({type:"architecture",projectId:value.projectId,id:item.id,revision:item.revision});
    }
    if(m==="architecture.archive"){void prototypeThumbnails.forget(p.projectId,p.id);prototypeRuntime.close(p.projectId,p.id);}
    if(m==="chat.handoff"&&core===instance&&!storageChanging){
      // A replay can return a historical successor. Retire only the request's predecessor.
      retireWorkerConversation(value.projectId,value.id,p.conversationId);
      mutate({type:"collaboration",kind:"chat",projectId:value.projectId,id:value.id,
        revision:value.revision,retiredConversationId:p.conversationId});
    }
    return value;
  });
  ipcMain.handle("architect:git-worktree-metadata", async(event, projectId, approve) => {
    if (!trusted(event) || typeof projectId !== "string" || typeof approve !== "boolean") {
      throw Error("Operation not available.");
    }
    const instance = core;
    if (!approve) return instance.call("repository.git.metadata.revoke",{projectId});
    const observed = await instance.call("repository.git.head",{projectId});
    if (observed.metadataAccess !== "required" || !trusted(event) || core !== instance) {
      throw Error("Worktree metadata approval is unavailable.");
    }
    const result = await dialog.showOpenDialog(win,{
      title:"Approve the main Git repository for this worktree", properties:["openDirectory"]
    });
    if (result.canceled || !result.filePaths[0]) return null;
    if (!trusted(event) || core !== instance) throw Error("Workspace changed while selecting the repository.");
    return instance.call("repository.git.metadata.approve",{
      projectId, mainRoot:result.filePaths[0], rootRevision:observed.rootRevision
    });
  });
  ipcMain.handle("architect:root",async e=>{if(!trusted(e))throw Error("Operation not available.");const r=await dialog.showOpenDialog(win,{properties:["openDirectory"]});return r.canceled?null:r.filePaths[0];});
  ipcMain.handle("architect:register-import",async(e,projectId,delimiter)=>{
    if(!trusted(e)||!["comma","semicolon","tab","xlsx"].includes(delimiter))throw Error("Invalid import request");
    if(delimiter==="xlsx"){
      const instance=core;
      const selection=await dialog.showOpenDialog(win,{title:"Import Excel workbook",properties:["openFile"],filters:[{name:"Excel workbook",extensions:["xlsx"]}]});
      if(selection.canceled||!selection.filePaths[0])return null;
      const {readWorkbook}=require("./xlsx-import.cjs");const preview=await readWorkbook(selection.filePaths[0]);
      if(!trusted(e)||instance!==core)throw Error("Workspace changed during import.");
      const answer=await dialog.showMessageBox(win,{type:"question",buttons:["Cancel","Import workbook"],defaultId:0,cancelId:0,title:"Preview workbook import",message:preview.sheets.length+" worksheets · "+preview.rows+" data rows",detail:preview.sheets.map(s=>s.name+(s.hidden?" (hidden)":"")+": "+(s.rows.length-1)+" rows, "+s.rows[0].length+" columns").join("\n")+"\n\nOne new register per sheet. Cells are imported as text; formulas are inert. "+preview.linkedCells+" linked cells and headers retain their source links."+(preview.omittedLinks?" "+preview.omittedLinks+" unsupported hyperlinks will be omitted.":"")});
      if(answer.response!==1)return null;
      const actual=await readWorkbook(selection.filePaths[0]);if(actual.digest!==preview.digest)throw Error("Workbook changed since preview; select it again");
      if(!trusted(e)||instance!==core)throw Error("Workspace changed during import.");
      return instance.call("register.import.workbook",{projectId,sheets:actual.sheets});
    }
    const selection=await dialog.showOpenDialog(win,{title:"Import CSV or TSV as a new register",properties:["openFile"],filters:[{name:"Delimited UTF-8",extensions:["csv","tsv","txt"]}]});
    if(selection.canceled||!selection.filePaths[0])return null;
    const args={projectId,path:selection.filePaths[0],delimiter};
    const preview=await core.call("register.import.preview",args);
    const answer=await dialog.showMessageBox(win,{type:"question",buttons:["Cancel","Import new register"],defaultId:0,cancelId:0,title:"Preview register import",message:preview.name+" — "+preview.rows+" rows, "+preview.columns.length+" columns",detail:"Columns: "+preview.columns.slice(0,8).map(v=>v.slice(0,60)).join(" | ")+(preview.columns.length>8?" …":"")+"\n\nPreview (first eight columns):\n"+preview.sample.map(row=>row.slice(0,8).map(v=>JSON.stringify(v)).join(" | ")).join("\n")+"\n\nAll cells are imported as text. No existing register will be overwritten."});
    if(answer.response!==1)return null;
    return core.call("register.import.commit",{...args,digest:preview.digest});
  });
  ipcMain.handle("architect:register-export",async(e,projectId,registerId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Export entire register as CSV",defaultPath:join(paths.exports,"register.csv"),filters:[{name:"CSV",extensions:["csv"]}]});
    if(r.canceled||!r.filePath)return {exported:false};
    return core.call("register.export.csv",{projectId,registerId,path:r.filePath});
  });
  ipcMain.handle("architect:document-import",async(e,projectId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const instance=core;
    const selection=await dialog.showOpenDialog(win,{title:"Import document",properties:["openFile"],filters:[
      {name:"Supported documents",extensions:["md","markdown","docx"]},
      {name:"Markdown",extensions:["md","markdown"]},
      {name:"Word document",extensions:["docx"]}
    ]});
    if(selection.canceled||!selection.filePaths[0])return null;
    if(!trusted(e)||core!==instance)throw Error("Workspace changed during import.");
    const path=selection.filePaths[0];
    const extension=extname(path).toLowerCase();
    if(extension===".md"||extension===".markdown")return instance.call("document.import",{projectId,path});
    if(extension!==".docx")throw Error("Choose a Markdown or DOCX document.");

    const {readWordDocument}=require("./word-import.cjs");
    const preview=await readWordDocument(path);
    if(!trusted(e)||core!==instance)throw Error("Workspace changed during import.");
    const headings=preview.sections.slice(0,5).map(section=>section.title).join(" · ");
    const answer=await dialog.showMessageBox(win,{type:"question",buttons:["Cancel","Import document"],defaultId:0,cancelId:0,
      title:"Preview Word import",message:preview.title+" · "+preview.sections.length+" sections",
      detail:headings+(preview.sections.length>5?" …":"")+"\n\nImports heading structure, text and HTTP(S) links. Tables become text. Layout, images and embedded objects are omitted."});
    if(answer.response!==1)return null;
    const actual=await readWordDocument(path);
    if(actual.digest!==preview.digest)throw Error("Word document changed since preview; select it again.");
    if(!trusted(e)||core!==instance)throw Error("Workspace changed during import.");
    return instance.call("document.import.word",{projectId,...actual});
  });
  async function reviewZip(e,action,projectId,droppedPath){
    const instance=core;
    function check(){
      if(!trusted(e)||instance!==core||projectId&&projectAccess.selected!==projectId)throw Error("Workspace or project changed. Reopen the ZIP.");
    }
    check();
    const filters=[{name:"Architect project review",extensions:["zip"]}];
    if(action==="export"){
      const mode=await dialog.showMessageBox(win,{type:"question",title:"Export project ZIP",message:"Which package do you need?",detail:"JSON for review includes project data, local records and history. Full project also includes a portable database for restoring into a new workspace. Share either only with trusted tools.",buttons:["Cancel","JSON for review","Full project"],defaultId:1,cancelId:0});
      if(!mode.response)return null;
      check();
      const result=await dialog.showSaveDialog(win,{title:"Export project for review",defaultPath:join(paths.exports,mode.response===1?"Project-review.zip":"Project-full.zip"),filters});
      if(result.canceled||!result.filePath)return null;
      check();
      return instance.call("review.export",{projectId,path:result.filePath,full:mode.response===2});
    }
    if(action!=="import")throw Error("Invalid review action.");
    let file=droppedPath;
    if(file===undefined){
      const choice=await dialog.showOpenDialog(win,{title:"Import project or review changes",properties:["openFile"],filters});
      if(choice.canceled||!choice.filePaths.length)return null;
      file=choice.filePaths[0];
    }
    check();
    if(typeof file!=="string"||!require("node:path").isAbsolute(file)||extname(file).toLowerCase()!==".zip")throw Error("Choose one project ZIP.");
    const args={projectId,path:file};
    const plan=await instance.call("review.preview",args);
    check();
    const lines=plan.preview.map(v=>[v.action,v.title,v.path,v.fields?.join(", ")].filter(Boolean).join(" · ").replace(/[\r\n]/g," ")+(v.changes?.length?"\n  "+v.changes.join("\n  "):""));
    const apply=plan.fresh||plan.changed>0;
    const blocked=plan.conflicts>0||!apply;
    const message=plan.conflicts?plan.conflicts+" conflicts · import blocked":plan.fresh?"Import a new project from the full snapshot?":apply?"Apply "+plan.changed+" changes to "+plan.project+"?":"No changes to import";
    const note=plan.conflicts?"Re-export the current project and reconcile conflicting files.":plan.fresh?"Includes local records, project history, assets and saved source. Only restore trusted snapshots.":"Omitted files stay unchanged. Archive actions retain history.";
    const choice=await dialog.showMessageBox(win,{type:blocked?"info":"warning",title:"Review project ZIP",message,
      detail:[plan.project+" · "+plan.files+" files",note,...(!blocked?["A workspace backup will be saved before import."]:[]),...lines].join("\n"),
      buttons:blocked?["Close"]:["Cancel",plan.fresh?"Import project":"Apply changes"],cancelId:0,defaultId:0,noLink:true});
    if(blocked||choice.response!==1)return null;
    check();
    const backupPath=join(paths.backups,"Before-review-"+randomUUID()+".sqlite");
    const result=await instance.call("review.apply",{...args,token:plan.token,backupPath});
    return {review:true,project:result.project,changed:result.changed,fresh:result.fresh,backup:require("node:path").basename(backupPath)};
  }
  ipcMain.handle("architect:review-zip",reviewZip);
  ipcMain.handle("architect:records-zip",async(e,action,projectId,droppedPath)=>{
    const instance=core;
    function check(){if(!trusted(e)||instance!==core)throw Error("Workspace changed during ZIP operation.");}
    check();
    const filters=[{name:"ZIP archive",extensions:["zip"]}];
    if(action==="export"){
      const result=await dialog.showSaveDialog(win,{title:"Export all active records, including local records",defaultPath:join(paths.exports,"Knowledge.zip"),filters});
      if(result.canceled||!result.filePath)return null;
      check();
      return instance.call("knowledge.zip.export",{projectId,path:result.filePath});
    }
    if(action!=="import")throw Error("Invalid ZIP action.");
    let file=droppedPath;
    if(file===undefined){
      const result=await dialog.showOpenDialog(win,{title:"Import all or edited Markdown records",properties:["openFile"],filters});
      if(result.canceled||!result.filePaths.length)return null;
      file=result.filePaths[0];
    }
    check();
    if(typeof file!=="string"||!require("node:path").isAbsolute(file)||extname(file).toLowerCase()!==".zip")throw Error("Choose a ZIP archive.");
    const args={projectId,path:file};
    const plan=await instance.call("knowledge.zip.preview",args);
    check();
    if(plan.reviewZip)return reviewZip(e,"import",projectId,file);
    if(!plan.changed)return plan;
    const lines=plan.preview.map(item=>(item.new?"[New] ":"")+(item.conflict?"[Conflict] ":"")+(item.empty?"[Empty] ":"")+item.title.replace(/[\r\n]/g," ").slice(0,100));
    if(plan.changed>lines.length)lines.push("… and "+(plan.changed-lines.length)+" more");
    const warning=plan.conflicts?plan.conflicts+" records also changed locally. Continuing will overwrite those local changes.\n\n":"";
    const answer=await dialog.showMessageBox(win,{type:"warning",title:"Import Knowledge ZIP",
      message:"Create "+plan.created+" local records and update "+(plan.changed-plan.created)+" existing records?",
      detail:require("node:path").basename(file)+"\n\n"+warning+lines.join("\n")+"\n\n"+plan.unchanged+" unchanged. Missing records are kept. Previous versions remain in History.",
      buttons:["Cancel",plan.conflicts?"Overwrite local changes":"Import records"],cancelId:0,defaultId:0,noLink:true});
    if(answer.response!==1)return null;
    check();
    return instance.call("knowledge.zip.apply",{...args,token:plan.token});
  });
  ipcMain.on("architect:dialog-theme",(e,theme)=>{if(trusted(e))dialog.setTheme?.(theme);});
  ipcMain.on("architect:confirm",(e,message)=>{
    if(!trusted(e)||typeof message!=="string"||passive){e.returnValue=false;return;}
    dialog.showMessageBox(win,{title:"Confirm action",message,buttons:["Cancel","Confirm"],defaultId:0,cancelId:0})
     .then(result=>{e.returnValue=result.response===1;},()=>{e.returnValue=false;});
  });
  ipcMain.handle("architect:asset-file",async e=>{
    if(!trusted(e))throw Error("Operation not available.");
    const result=await dialog.showOpenDialog(win,{title:"Import asset",properties:["openFile"]});
    if(result.canceled||!trusted(e))return null;
    const file=result.filePaths[0],handle=await require("node:fs/promises").open(file,"r");
    try{
     const stat=await handle.stat();
     if(!stat.isFile()||stat.size>384*1024)throw Error("Choose an asset of at most 384 KiB.");
     const bytes=Buffer.alloc(stat.size+1);
     const read=await handle.read(bytes,0,bytes.length,0);
     if(!trusted(e)||read.bytesRead!==stat.size)throw Error("File or workspace changed during import.");
     return {name:require("node:path").basename(file),hex:bytes.subarray(0,stat.size).toString("hex")};
    }finally{await handle.close();}
  });
  ipcMain.handle("architect:record-markdown",async(e,action,title,body)=>{
    const instance=core;
    function check(){if(!trusted(e)||instance!==core)throw Error("Workspace changed during Markdown operation.");}
    check();
    return require("./record-markdown.cjs").recordMarkdown({dialog,win,exportsDir:paths.exports,check},action,title,body);
  });
  ipcMain.handle("architect:document-export",async(e,projectId,documentId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Export Markdown document",defaultPath:join(paths.exports,"document.md"),filters:[{name:"Markdown",extensions:["md"]}]});
    if(r.canceled||!r.filePath)return {exported:false};
    return core.call("document.export",{projectId,documentId,path:r.filePath});
  });

  const importingDesignPacks = new Set();
  ipcMain.handle("architect:ui-design-pack-import", async (event, projectId) => {
    if (!trusted(event) || typeof projectId !== "string") throw Error("Operation not available.");
    if (importingDesignPacks.has(projectId)) throw Error("Design library import already in progress.");
    const instance = core;
    importingDesignPacks.add(projectId);
    try {
      return await require("./ux-design-pack.cjs").importPack({
        projectId, temp: activeTemp, core: {
          call(method, args) {
            if (!trusted(event) || core !== instance) throw Error("Workspace changed during import.");
            return instance.call(method, args);
          }
        }
      });
    } finally {
      importingDesignPacks.delete(projectId);
    }
  });
  ipcMain.handle("architect:ui-bundle-import",async(e,projectId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showOpenDialog(win,{title:"Import Lab catalogue",properties:["openFile"],filters:[{name:"Architect catalogue",extensions:["json"]}]});
    if(r.canceled||!r.filePaths[0])return null;
    return core.call("architecture.ui.bundle.import",{projectId,path:r.filePaths[0]});
  });
  ipcMain.handle("architect:ui-bundle-export",async(e,projectId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Export Lab catalogue",defaultPath:join(paths.exports,"architect-ui-catalogue.json"),filters:[{name:"Architect catalogue",extensions:["json"]}]});
    if(r.canceled||!r.filePath)return null;
    const choice=await dialog.showMessageBox(win,{type:"question",message:"Include reference image bytes?",detail:"Only import/export between projects you intend to share. Source code and private credentials are not included.",buttons:["Metadata only","Include images","Cancel"],defaultId:0,cancelId:2});
    if(choice.response===2)return null;
    return core.call("architecture.ui.bundle.export",{projectId,path:r.filePath,includeAssets:choice.response===1});
  });
  ipcMain.handle("architect:ui-evidence-import",async(e,projectId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showOpenDialog(win,{title:"Import implementation capture",properties:["openFile"],filters:[{name:"UX capture manifest",extensions:["json"]}]});
    if(r.canceled||!r.filePaths[0])return null;
    if(!trusted(e))throw Error("Operation not available.");
    const v=await require("./ux-evidence.cjs").readEvidence(r.filePaths[0]);
    if(!trusted(e))throw Error("Operation not available.");
    const asset=await core.call("architecture.ui.asset.import",{projectId,path:v.imagePath});
    if(asset.hash!==v.sha256)throw Error("Capture image changed during import");
    return {hash:asset.hash,caption:v.caption,observations:v.observations,theme:v.theme,viewport:v.viewport};
  });
  ipcMain.handle("architect:ui-image-import",async(e,projectId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showOpenDialog(win,{title:"Import Lab reference image",properties:["openFile"],filters:[{name:"Reference image",extensions:["png","jpg","jpeg","webp"]}]});
    if(r.canceled||!r.filePaths[0])return null;
    return core.call("architecture.ui.asset.import",{projectId,path:r.filePaths[0]});
  });
  ipcMain.handle("architect:export",async(e,projectId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Export project",defaultPath:join(paths.exports,"architect-project.json"),filters:[{name:"Architect JSON",extensions:["json"]}]});
    if(r.canceled||!r.filePath)return {exported:false};
    if(versionId){
      if(!trusted(e)||projectAccess.selected!==projectId)throw Error("Select the project again.");
      return core.call("baseline.export",{projectId,versionId,path:r.filePath});
    }
    const assets=await core.call("architecture.ui.asset.count",{projectId});let includeAssets=false;
    if(assets.count){const choice=await dialog.showMessageBox(win,{type:"question",message:"Include Lab reference images?",detail:"Images may contain private information. Export metadata only or include original image bytes.",buttons:["Metadata only","Include images","Cancel"],defaultId:0,cancelId:2});if(choice.response===2)return {exported:false};includeAssets=choice.response===1;}
    return core.call("project.export",{projectId,path:r.filePath,includeAssets});
  });
  ipcMain.handle("architect:project-package-export",async(e,projectId,versionId)=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Export portable project",defaultPath:join(paths.exports,"architect-project.sqlite"),filters:[{name:"Architect portable project",extensions:["sqlite"]}]});
    if(r.canceled||!r.filePath)return {exported:false};
    const assets=await core.call("architecture.ui.asset.count",{projectId});let includeAssets=false;
    if(assets.count){const choice=await dialog.showMessageBox(win,{type:"question",message:"Include Lab reference images?",detail:"The package can contain private authored content. Images are optional.",buttons:["Metadata only","Include images","Cancel"],defaultId:0,cancelId:2});if(choice.response===2)return {exported:false};includeAssets=choice.response===1;}
    if(!trusted(e))throw Error("Operation not available.");
    return core.call("project.package.export",{projectId,path:r.filePath,includeAssets});
  });
  ipcMain.handle("architect:project-package-import",async e=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showOpenDialog(win,{title:"Import a trusted portable project",properties:["openFile"],filters:[{name:"Architect portable project",extensions:["sqlite"]}]});
    if(r.canceled||!r.filePaths[0])return null;
    if(!trusted(e))throw Error("Operation not available.");
    return core.call("project.package.import",{path:r.filePaths[0]});
  });
  ipcMain.handle("architect:copy",(e,text)=>{if(!trusted(e)||typeof text!=="string"||Buffer.byteLength(text)>require("./record-markdown.cjs").limit)throw Error("Invalid copy request");clipboard.writeText(text);return true;});
  ipcMain.handle("architect:backup",async e=>{if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showSaveDialog(win,{title:"Back up all Architect projects",defaultPath:join(paths.backups,"Architect-backup.sqlite"),filters:[{name:"SQLite database",extensions:["sqlite"]}]});
    if(r.canceled||!r.filePath)return {saved:false};
    return core.call("data.backup",{path:r.filePath});
  });
  // Recovery must work even when the current workspace cannot be opened.
  async function recoveryCall(method,params){
    const directory=await mkdtemp(join(activeTemp,"workspace-recovery-"));
    const recovery=new CoreClient(coreExecutable,join(directory,"architect.sqlite"));
    try{return await recovery.call(method,params);}
    finally{
      await stopCore(recovery);
      await rm(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{});
    }
  }
  function validateBackupSource(source){
    const current=join(data,"architect.sqlite");
    const live=statSync(current,{bigint:true,throwIfNoEntry:false});
    if(!live)return;
    const selected=statSync(source,{bigint:true});
    const sameIdentity=live.ino!==0n&&live.ino===selected.ino&&live.dev===selected.dev;
    if(sameIdentity||realpathSync(source)===realpathSync(current))throw Error("Choose a backup, not the current workspace database.");
  }
  let lastRestored=null;
  // Match the backup staging files used by Core and SQLite. A stopped restore
  // can leave these in the destination before architect.sqlite is published.
  const restoreStagingFile=/^\.architect-backup-[A-Za-z0-9]{6}\.partial(?:-journal)?$/;
  ipcMain.handle("architect:restore-copy",async e=>{
    if(!trusted(e))throw Error("Operation not available.");
    const source=await dialog.showOpenDialog(win,{title:"Choose a trusted Architect SQLite backup",properties:["openFile"],filters:[{name:"SQLite database",extensions:["sqlite","db"]}]});
    if(source.canceled||!source.filePaths[0])return null;
    const backup=source.filePaths[0];
    validateBackupSource(backup);
    const dest=await dialog.showOpenDialog(win,{title:"Choose an empty directory for the restored copy",properties:["openDirectory","createDirectory"]});
    if(dest.canceled||!dest.filePaths[0])return null;
    const directory=storageApi.outside(realpathSync(dest.filePaths[0]),storage.forbidden);
    storageApi.validate({...storage.config,paths:{...paths,data:directory}},storage.forbidden);
    const containsOtherEntries=readdirSync(directory,{withFileTypes:true}).some(entry=>!entry.isFile()||!restoreStagingFile.test(entry.name));
    if(directory===realpathSync(data)||containsOtherEntries)throw Error("Choose a different empty directory. Existing data is not overwritten.");
    validateBackupSource(backup);
    const receipt=await recoveryCall("data.restore",{source:backup,destination:join(directory,"architect.sqlite")});
    lastRestored=directory;return {...receipt,directory};
  });
  async function openWorkspace(directory){
    const target=storageApi.outside(realpathSync(directory),storage.forbidden);if(target===realpathSync(data))return {opened:false};
    storageApi.validate({...storage.config,paths:{...paths,data:target}},storage.forbidden);
    const db=join(target,"architect.sqlite");if(!existsSync(db))throw Error("The selected directory does not contain architect.sqlite.");
    const info=await recoveryCall("data.inspect",{path:db,purpose:"openWorkspace"});
    const warning=(info.imageIssue?"A reference image is damaged. Reimport the original image before backing up this workspace.\n\n":"")+
      (info.sourceIssue?"Lab source integrity check failed. Some revisions may be unreadable. Keep any earlier backups and open this workspace only to recover readable data.\n\n":"");
    const answer=await dialog.showMessageBox(win,{type:warning?"warning":"question",buttons:["Cancel","Open workspace"],defaultId:0,cancelId:0,
      title:"Switch Architect workspace",message:"Open the selected workspace?",detail:warning+target+"\n"+info.projects+" projects. Current workspace stays on disk. AI connections will be disabled; save any unsaved changes before continuing."});
    if(answer.response!==1)return {opened:false};
    return changeStorage({...storage.config,paths:{...paths,data:target}},false,target);
  }
  async function changeStorage(next,copy,openExisting){
    if(storageChanging)throw Error("Storage change in progress");
    storageChanging=true;await labRuntime.reset();prototypeRuntime.projectChanged(null);
    try{
      if(openExisting)await recoveryCall("data.workspace.available",{path:join(openExisting,"architect.sqlite")});
      const checked=storageApi.ensureDirs(next,storage.forbidden);
      externalPreview?.disconnect();tunnel.revoke();projectAccess.clear();stopWorkers();
      if(copy){const db=join(checked.paths.data,"architect.sqlite");await core.call("data.backup",{path:db});await core.call("data.inspect",{path:db});}
      return restartWithStorage(checked,openExisting);
    }catch(e){storageChanging=false;throw e;}
  }
  function restartWithStorage(next,openExisting){
    const args=process.argv.slice(1).filter(arg=>!arg.startsWith("--architect-data-dir=")&&!arg.startsWith("--architect-storage-config=")&&!arg.startsWith(workspaceSwitchArgument));
    args.push("--architect-storage-config="+storage.file);
    if(openExisting)args.push(workspaceSwitchArgument+next.paths.data);
    else storageApi.saveConfig(storage.file,next,{forbidden:storage.forbidden});
    app.relaunch({args});app.quit();return {opened:true};
  }
  ipcMain.handle("architect:storage-info",e=>{if(!trusted(e))throw Error("Operation not available.");return {...storage.config,locator:storage.file,...(workspaceNotice?{notice:workspaceNotice}:{})};});
  ipcMain.handle("architect:storage-change",async(e,request)=>{
    if(!trusted(e)||!request||typeof request!=="object")throw Error("Invalid storage change.");
    const category=request.category;
    if(category!=="root"&&!storageApi.KEYS.includes(category))throw Error("Invalid storage category.");
    const selected=await dialog.showOpenDialog(win,{title:"Choose "+category+" directory",defaultPath:category==="root"?storage.config.root:paths[category],properties:["openDirectory","createDirectory"]});
    if(selected.canceled||!selected.filePaths[0])return {opened:false};
    const destination=storageApi.outside(realpathSync(selected.filePaths[0]),storage.forbidden);
    const next=storageApi.validate(category==="root"?storageApi.defaults(destination):{...storage.config,paths:{...paths,[category]:destination}},storage.forbidden);
    if(JSON.stringify(next)===JSON.stringify(storage.config))return {opened:false};
    const dbChanged=next.paths.data!==data,db=join(next.paths.data,"architect.sqlite");
    if(dbChanged&&existsSync(db))throw Error("Destination contains an existing workspace. Use Open existing workspace; no database was overwritten.");
    const answer=await dialog.showMessageBox(win,{type:"question",buttons:["Cancel","Apply and restart"],defaultId:0,cancelId:0,title:"Change Architect storage",message:"Apply the selected storage directories?",detail:(dbChanged?"The database will be copied using a consistent SQLite backup. The original remains intact.\n":"The database stays in its current directory.\n")+"Existing backups, exports, plugins and logs remain at their old locations. Cache and temporary data can be regenerated; appearance may reset if its directory changes. MCP grants are revoked. Save all drafts before continuing."});
    if(answer.response!==1)return {opened:false};
    return changeStorage(next,dbChanged);
  });
  ipcMain.handle("architect:open-restored",async e=>{if(!trusted(e)||!lastRestored)throw Error("No restored workspace in this session.");return openWorkspace(lastRestored);});
  ipcMain.handle("architect:open-workspace",async e=>{
    if(!trusted(e))throw Error("Operation not available.");
    const r=await dialog.showOpenDialog(win,{title:"Open existing Architect workspace directory",properties:["openDirectory"]});
    return r.canceled||!r.filePaths[0]?{opened:false}:openWorkspace(r.filePaths[0]);
  });
  ipcMain.handle("architect:data-path",e=>{if(!trusted(e))throw Error("Operation not available.");return data;});
  win=createArchitectWindow(BrowserWindow,Menu,{width:1320,height:850,minWidth:850,minHeight:580,title:"Architect",backgroundColor:"#15181e",webPreferences:{preload:join(__dirname,"preload.cjs"),additionalArguments:passive?[]:["--architect-custom-dialogs"],contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,webviewTag:true}},{windowed:process.env.ARCHITECT_TEST_WINDOWED==="1",testMode});
  ipcMain.handle("architect:window-action",(e,action)=>{if(!trusted(e))throw Error("Operation not available.");if(action==="state")return {maximized:win.isMaximized(),fullscreen:win.isFullScreen()};if(passive&&action!=="close")throw Error("Native window controls require interactive test mode");applyWindowAction(win,action);});
  ipcMain.handle("architect:open-document-link",async(e,value)=>{
   if(!trusted(e)||passive||typeof value!=="string"||value.length>8192)throw Error("Link unavailable.");
   const url=new URL(value);
   if(!["https:","http:"].includes(url.protocol)||url.username||url.password)throw Error("Link unavailable.");
   await require("electron").shell.openExternal(url.href);
  });
  win.webContents.setWindowOpenHandler(()=>({action:"deny"}));win.webContents.on("will-navigate",e=>e.preventDefault());
  // The runtime rejects attachments outside the selected project and prototype session.
  prototypeRuntime.bind(win.webContents);
  win.webContents.on("did-start-loading",()=>labRuntime.detach());
  win.on("closed",()=>{win=null;prototypeRuntime.dispose();app.quit();});core.on("unavailable",()=>{void labRuntime.reset();prototypeRuntime.projectChanged(null);externalPreview?.disconnect();tunnel?.revoke();try{projectAccess?.clear();}catch{}local?.disable();remote?.disable();stopWorkers();if(win&&!win.isDestroyed())win.webContents.send("architect:unavailable");});
  const mainWindow=win;
  let closingDuringLoad=false;
  const closing=()=>{closingDuringLoad=true;};
  mainWindow.once("close",closing);
  try{
    await mainWindow.loadFile(join(__dirname,"../../build/renderer/index.html"));
  }catch(error){
    // Chromium rejects an unfinished navigation when the window closes.
    if(mainWindow.isDestroyed()||(closingDuringLoad&&["ERR_ABORTED","ERR_FAILED"].includes(error.code)))return;
    throw error;
  }finally{mainWindow.removeListener("close",closing);}
  if(mainWindow.isDestroyed())return;
  if(passive)showTestWindow(mainWindow,testMode);
  janitor.start();void tunnel.restore();
 }).catch(async e=>{await dialog.showErrorBox("Architect could not start",e.message);app.quit();});
 const testOwnerWatch=watchTestOwner(testMode,app,BrowserWindow);
 app.on("window-all-closed",()=>app.quit());
 let stopping=false;
 app.on("will-quit",event=>{
  if(stopping)return;
  stopping=true;
  clearInterval(testOwnerWatch);
  const pending=[externalPreview?.shutdown(),labRuntime?.shutdown()].filter(Boolean);
  const previewCleanup=pending.length?Promise.allSettled(pending):null;
  janitor?.stop();tunnel?.close();local?.disable();remote?.disable();stopWorkers();core?.stop();
  if(previewCleanup){
   event.preventDefault();
   let timer;
   const deadline=new Promise(resolve=>{timer=setTimeout(resolve,3000);});
   void Promise.race([previewCleanup,deadline]).finally(()=>{clearTimeout(timer);setImmediate(()=>app.quit());});
  }
 });
}
