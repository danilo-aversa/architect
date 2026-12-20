// Explicit, revocable local MCP connection to the existing single-writer core.
const {createServer}=require("node:net");
const {createHash,randomBytes,timingSafeEqual}=require("node:crypto");
const {writeFileSync,renameSync,rmSync,existsSync,statSync,lstatSync,realpathSync,readFileSync}=require("node:fs");
const {join,isAbsolute}=require("node:path");
const {previewContract}=require("./lab-source-interactions.cjs");
const reads=new Set(["context.overview","context.search","context.get","context.blocks.read","context.blocks.search","context.changes","context.unified","context.decision.links","context.rules"]);
const writes=new Set(["context.create","context.update"]);
const collaborationReads=new Set(["shared.work.list","shared.work.get","shared.chat.list","shared.chat.get","context.task"]);
const registerReads=new Set(["shared.register.info","shared.register.column","shared.register.query","shared.register.cell"]);
const registerWrite="shared.register.set";
const workerMethods=new Set(["coordinator.current","coordinator.assigned","coordinator.start","coordinator.deliver","context.task"]);
const planMethods=new Set(["execution.status","execution.update","execution.next","execution.result"]);
const directionMethods=new Set(["coordinator.reserve","coordinator.work.save"]);
const documentReads=new Set(["document.shared.outline","document.shared.get","document.shared.blocks.read","document.shared.blocks.search"]);
const documentWrites=new Set(["document.shared.update","document.shared.create"]);
const githubReads=new Set(["github.shared.status","github.shared.search","github.shared.get"]);
const architectureReads=new Set(["architecture.shared.search","architecture.shared.get","architecture.shared.relations","architecture.shared.prototype.read","architecture.shared.prototype.source.read","architecture.shared.prototype.source.resolve"]);
const acquire="architecture.shared.prototype.source.acquire";
const architectureWrites=new Set([acquire,"architecture.shared.create","architecture.shared.update","architecture.shared.prototype.edit","architecture.shared.prototype.source.edit","architecture.shared.prototype.source.purge","architecture.shared.archive","architecture.shared.restore","architecture.shared.edge.create","architecture.shared.edge.update","architecture.shared.edge.archive","architecture.shared.edge.restore"]);
const repositoryReads=new Set(["repository.shared.status","repository.shared.changes","repository.shared.search","repository.shared.read"]);
const uiLabMethods=new Set(["ui.list","ui.capture","ui.capture_prototype","ui.source_preview","ui.implementation_diff","ui.inspect","ui.screenshot","ui.compare","ui.run_tests","ui.cancel","ui.attach"]);
const MAX=1024*1024;
// An index scope belongs to one Core process. Only an explicit desktop opt-in
// can bind a later scan to the same filesystem object. Never trust a client ID.
function repositoryIdentity(root){
 if(!root||!isAbsolute(root))return null;
 try{
  const path=realpathSync.native(root);
  const st=lstatSync(root,{bigint:true});
  if(!st.isDirectory()||st.isSymbolicLink()||!st.ino||st.birthtimeNs<=0n)return null;
  return createHash("sha256").update(JSON.stringify([root,path,String(st.dev),String(st.ino),String(st.birthtimeNs)])).digest("hex");
 }catch{return null;}
}
class LocalAccess {
 constructor(core,data,bridge,changed,mutated=()=>{},mode="local",grantId=null,labTemp=null){this.labTemp=labTemp;this.mode=mode;this.grantId=grantId;this.mutated=mutated;this.core=core;this.path=join(data,grantId?"mcp-chat-"+grantId+".json":mode==="remote"?"mcp-remote.json":"mcp-local.json");this.bridge=bridge;this.changed=changed;this.session=null;this.starting=false;this.generation=0;rmSync(this.path,{force:true});}
 status(){const s=this.session;return {mode:this.mode,grantId:this.grantId,planShared:s?.planShared??false,direction:s?.direction??false,workerSlotId:s?.workerSlotId??null,workerConversationId:s?.workerConversationId??null,workerLabel:s?.workerLabel??null,active:!!s,lastSuccess:s?.lastSuccess??null,projectId:s?.projectId??null,allowWrite:s?.allowWrite??false,collaboration:s?.collaboration??false,registerId:s?.registerId??null,registerName:s?.registerName??null,registerWrite:s?.registerWrite??false,documentId:s?.documentId??null,documentTitle:s?.documentTitle??null,documentWrite:s?.documentWrite??false,architectureShared:s?.architectureShared??false,architectureWrite:s?.architectureWrite??false,uiLab:!!s?.lab,repositoryShared:!!s?.repositoryScope,repositoryRestore:s?.repositoryRestore??null,repositoryRoot:s?.repositoryRoot??null,githubShared:!!s?.githubScope,githubName:s?.githubName??null,configPath:this.path,bridge:this.bridge};}
 async enable(projectId,allowWrite,scope={}){
  if(this.starting)throw Error("Connection is starting");
  if(typeof projectId!=="string"||typeof allowWrite!=="boolean")throw Error("Invalid connection settings");
  if(!scope||typeof scope!=="object"||Array.isArray(scope))throw Error("Invalid sharing scope");
  const architectureShared=scope.architectureShared===true,architectureWrite=architectureShared&&scope.architectureWrite===true,collaboration=scope.collaboration===true,registerId=typeof scope.registerId==="string"&&scope.registerId?scope.registerId:null,registerWrite=!!registerId&&scope.registerWrite===true;
  this.starting=true;let generation=this.generation;
  try{
   await this.core.call("context.overview",{projectId});
   let registerName=null;if(registerId){const info=await this.core.call("register.get",{projectId,registerId});registerName=info.name;}
   let repositoryScope=null,repositoryRoot=null;if(scope.repositoryScope!=null){const info=await this.core.call("repository.share.info",{projectId});if(!info.ready||info.scopeId!==scope.repositoryScope)throw Error("Repository attachment changed; refresh the sharing panel");repositoryScope=info.scopeId;repositoryRoot=info.root;}
   const remember=repositoryScope&&!this.grantId&&scope.rememberRepository===true;
   const identity=remember?repositoryIdentity(repositoryRoot):null;
   if(remember&&!identity)throw Error("Cannot verify this source folder. Use session-only sharing.");
   let githubScope=null,githubName=null;if(scope.githubScope!=null){const info=await this.core.call("github.status",{projectId});if(!info.link||info.link.scopeId!==scope.githubScope)throw Error("GitHub attachment changed; refresh the sharing panel");githubScope=info.link.scopeId;githubName=info.link.fullName;}
   const documentId=typeof scope.documentId==="string"&&scope.documentId?scope.documentId:null;const canWriteDocument=!!documentId&&scope.documentWrite===true;let documentTitle=null;
   if(documentId){const doc=await this.core.call("document.get",{projectId,id:documentId});if(doc.archived)throw Error("Document archived");documentTitle=doc.title;}
   const direction=!this.grantId&&collaboration&&scope.direction===true;let workerSlotId=null,workerConversationId=null,workerLabel=null;
   if(this.grantId){const slot=await this.core.call("chat.get",{projectId,id:scope.workerSlotId});if(slot.conversationId!==scope.workerConversationId)throw Error("Conversation changed; refresh the chat list");workerSlotId=slot.id;workerConversationId=slot.conversationId;workerLabel=slot.label;}
   if(generation!==this.generation)throw Error("Connection setup cancelled");this.disable();generation=this.generation;
   const planShared=scope.planShared===true&&(collaboration||!!workerSlotId);
   const s={projectId,allowWrite,lab:null,planShared,direction,workerSlotId,workerConversationId,workerLabel,documentId,documentTitle,documentWrite:canWriteDocument,architectureShared,architectureWrite,repositoryScope,repositoryRoot,identity,repositoryRestore:identity?"verified":null,githubScope,githubName,githubEvidence:!!githubScope&&scope.githubEvidence===true,collaboration,registerId,registerName,registerWrite,lastSuccess:null,token:randomBytes(32).toString("hex"),server:null,sockets:new Set()};
   if(!this.grantId&&scope.uiLab===true&&this.labTemp){const {VisualLab}=require("./ux-lab.cjs");s.lab=new VisualLab({core:this.core,projectId,temp:this.labTemp,architectureShared,architectureWrite,mutated:this.mutated,isActive:()=>this.session===s});}
   s.server=createServer(socket=>this.accept(s,socket));
   try{
    await new Promise((ok,fail)=>{s.server.once("error",fail);s.server.listen(0,"127.0.0.1",()=>{s.server.removeListener("error",fail);ok();});});
    s.server.on("error",()=>{if(this.session===s)this.disable();});
    if(generation!==this.generation)throw Error("Connection setup cancelled");
    this.session=s;
    const temp=this.path+"."+randomBytes(8).toString("hex");
    try{writeFileSync(temp,JSON.stringify({port:s.server.address().port,token:s.token,projectId}),{mode:0o600,flag:"wx"});renameSync(temp,this.path);}finally{rmSync(temp,{force:true});}
   }catch(e){if(this.session===s)this.disable();else s.server.close();throw e;}
   this.changed(this.status());return this.status();
  }finally{this.starting=false;}
 }
 accept(s,socket){
  if(this.session!==s||s.sockets.size>=32){socket.destroy();return;}
  s.sockets.add(socket);socket.on("error",()=>{});socket.on("close",()=>s.sockets.delete(socket));
  socket.setTimeout(22000,()=>socket.destroy());
  let chunks=[],size=0,handled=false;
  const reply=(value)=>{if(!socket.destroyed)socket.end(JSON.stringify(value)+"\n");};
  const reject=message=>reply({ok:false,error:message});
  const deny=message=>reply({ok:false,error:message,errorCode:"ACCESS_DENIED"});
  socket.on("data",async chunk=>{
   if(handled)return;size+=chunk.length;
   if(size>MAX+1){handled=true;socket.destroy();return;}
   chunks.push(chunk);if(!chunk.includes(10))return;
   handled=true;socket.pause();
   try{
    const frame=Buffer.concat(chunks);chunks=[];
    const newline=frame.indexOf(10);if(newline!==frame.length-1)throw Error("Invalid request");
    const r=JSON.parse(frame.subarray(0,newline).toString("utf8"));
    if(this.session!==s||typeof r.token!=="string"||!/^[0-9a-f]{64}$/.test(r.token)||!timingSafeEqual(Buffer.from(r.token,"utf8"),Buffer.from(s.token,"utf8")))return deny("Connection not authorized");
    if(!r.params||typeof r.params!=="object"||Array.isArray(r.params)||r.params.projectId!==s.projectId)return deny("Project scope mismatch");
    if(s.identity&&s.repositoryScope&&repositoryIdentity(s.repositoryRoot)!==s.identity){
     s.repositoryScope=null;s.repositoryRoot=null;s.repositoryRestore="unavailable";this.changed(this.status());
    }
    if(r.method===acquire&&!s.repositoryScope)return deny("Enable repository sharing for acquisition");
    if(r.method==="lab.runtime"){
     if(this.grantId||!this.runtime||!s.architectureShared)return deny("Enable Architecture on a project connection");
     socket.setTimeout(182000);
     const via=r.params.via||"lab_runtime";
     if(via==="project_edit"){
      const id=r.params.requestId;
      if(typeof id!=="string"||!/^([a-f0-9]{8}-)([a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))return deny("Expected requestId UUID");
      const requests=s.runtimeRequests??=new Map();
      const digest=require("node:crypto").createHash("sha256").update(JSON.stringify(r.params)).digest("hex");
      if(requests.has(id))return deny(requests.get(id)===digest?"Already submitted. Read Runtime status before retrying":"Request ID already used");
      if(requests.size>=4096)return deny("Reconnect before submitting more Runtime edits");
      requests.set(id,digest);
     }
     const result=await this.runtime.call(s.projectId,r.params.action,r.params.args,{
      via,mode:this.mode,scope:s.runtimeScope??=randomBytes(16).toString("hex"),active:()=>this.session===s&&!socket.destroyed,control:s.architectureWrite,
      write:s.allowWrite,collaboration:s.collaboration,plan:s.planShared,repository:s.repositoryRoot
     });
     if(this.session!==s)return deny("Connection disabled");
     s.runtimeLastCall={via,at:new Date().toISOString()};
     s.lastSuccess=s.runtimeLastCall.at;this.changed(this.status());return reply({ok:true,result});
    }
    if(uiLabMethods.has(r.method)){
     if(!s.lab)return deny("Enable Lab on this connection");
     if(r.method==="ui.run_tests"&&r.params.profile==="source"&&!s.architectureShared)return deny("Enable Architecture sharing on this connection");
     if(r.method==="ui.source_preview"){
      if(!s.architectureShared)return deny("Enable Architecture sharing on this connection");
      socket.setTimeout(52000);
     }
     if(r.method==="ui.implementation_diff"){
      if(!s.architectureShared)return deny("Enable Architecture sharing on this connection");
      socket.setTimeout(80000);
     }
     const result=await s.lab.call(r.method,r.params);
     if(r.method==="ui.list")result.lab=previewContract(s);
     if(this.session!==s)return deny("Connection disabled");
     s.lastSuccess=new Date().toISOString();this.changed(this.status());return reply({ok:true,result});
    }
    const isRegister=registerReads.has(r.method)||r.method===registerWrite,isRepository=repositoryReads.has(r.method),isArchitecture=architectureReads.has(r.method)||architectureWrites.has(r.method),isDocument=documentReads.has(r.method)||documentWrites.has(r.method),isGithub=githubReads.has(r.method);
    const plan=planMethods.has(r.method);
    const planRead=r.method==="execution.status"||r.method==="execution.next"&&r.params.mode==="peek";
    // General project connections can read all project registers. Worker grants stay scoped.
    const projectRead=registerReads.has(r.method)&&!this.grantId;
    const registerId=projectRead?(r.method==="shared.register.info"&&r.params.listRegisters===true?null:r.params.registerId??s.registerId):s.registerId;
    if(isRegister&&!projectRead&&!s.registerId)return deny("No register enabled for this operation");
    if(isRegister&&r.method===registerWrite&&!s.registerWrite)return deny("Register is read-only. Enable cell updates in Plan and register access.");
    if(plan&&(!s.planShared||!planRead&&!s.direction&&(!s.workerSlotId||r.method==="execution.update"||r.params.candidate!=null)))return deny(s.planShared?"Plan operation requires Direction or a permitted worker assignment":"Enable collaboration and Plan in Plan and register access for this connection");
    const intelligence=r.method==="project.query"||r.method==="project.edit";
    if(intelligence&&(s.workerSlotId||r.method==="project.edit"&&!s.allowWrite&&!s.architectureWrite))return deny("Requires an authorized general project connection");
    if(!intelligence&&!projectRead&&!plan&&!reads.has(r.method)&&!(s.allowWrite&&writes.has(r.method))&&!(s.collaboration&&collaborationReads.has(r.method))&&!(s.registerId&&(registerReads.has(r.method)||(s.registerWrite&&r.method===registerWrite)))&&!(s.repositoryScope&&isRepository)&&!(s.architectureShared&&(architectureReads.has(r.method)||s.architectureWrite&&architectureWrites.has(r.method)))&&!(s.documentId&&(documentReads.has(r.method)||(s.documentWrite&&documentWrites.has(r.method))))&&!(s.githubScope&&isGithub)&&!(s.workerSlotId&&workerMethods.has(r.method))&&!(s.direction&&directionMethods.has(r.method)))return deny(isRepository?"Repository not shared with this connection":"Operation not enabled for this connection");
    if(isRegister&&!projectRead&&r.params.registerId!=null&&r.params.registerId!==s.registerId)return deny("Register scope mismatch");
    if(isDocument&&r.params.documentId!=null&&r.params.documentId!==s.documentId)return deny("Document scope mismatch");
    if(r.method===acquire){
     delete r.params.evidence;
     if(r.params.captureIds!=null){
      if(!s.lab)return deny("Enable Lab for capture references");
      if(r.params.operation!=="diff"||!r.params.handoff||!Array.isArray(r.params.captureIds)||r.params.captureIds.length>6)throw Error("Select at most six captures for a diff handoff");
      r.params.evidence=r.params.captureIds.map(id=>{
       const v=s.lab.get(id);
       if(v.prototypeId!==r.params.id||v.revision!==r.params.revision||v.conditions?.readiness.status!=="settled")throw Error("Choose settled evidence for this exact design revision");
       return {id:v.id,sha256:v.sha256,screen:v.screen,theme:v.theme,viewport:v.viewport,recipeHash:v.conditions.recipeHash,
        profile:v.conditions.profile.resolved,ruleSnapshot:createHash("sha256").update(JSON.stringify(v.quality.rules)).digest("hex"),
        rules:v.quality.rules.slice(0,8),element:v.elementEvidence};
      });
     }
    }
    const supplied=["context.unified","context.task"].includes(r.method)?{id:r.params.id,query:r.params.query,domains:r.params.domains,perDomain:r.params.perDomain,knownPacketRevision:r.params.knownPacketRevision,architectureOffset:r.params.architectureOffset,budgetBytes:r.params.budgetBytes,
     ...(r.params.trackRevisions===true?{trackRevisions:true}:{}),
     grant:{architecture:s.architectureShared,documentId:s.documentId,collaboration:s.collaboration,repositoryScope:s.repositoryScope,registerId:s.registerId,githubScope:s.githubScope,githubEvidence:s.githubEvidence}}:r.params;
    const blockRequest=writes.has(r.method)||documentWrites.has(r.method)||["context.blocks.read","document.shared.blocks.read"].includes(r.method);
    const blockAccess={architecture:s.architectureShared,collaboration:s.collaboration,registerId:s.registerId};
    const params={...supplied,projectId:s.projectId,...(blockRequest?{blockAccess}:{}),...(isRegister?{registerId}:{}),...(r.method===registerWrite?{referenceGrant:{architecture:s.architectureShared,collaboration:s.collaboration,documentId:s.documentId}}:{}),...(isDocument?{documentId:s.documentId}:{}),...((isRepository||isArchitecture)?{repositoryScope:s.repositoryScope}:{}),...(isArchitecture?{sharedDocumentId:s.documentId,collaborationShared:s.collaboration,architectureWrite:s.architectureWrite}:{}),...(isGithub?{githubScope:s.githubScope,githubEvidence:s.githubEvidence}:{})};
    // Only the live connection may supply a Plan role or worker binding.
    delete params._access;
    if(intelligence)params._grant={...(r.method==="project.query"?{session:s.graphSession??=randomBytes(16).toString("hex")} :{}),transport:this.mode,write:s.allowWrite,direction:s.direction,architecture:s.architectureShared,architectureWrite:s.architectureWrite,
     documentId:s.documentId,registerId:s.registerId,collaboration:s.collaboration,plan:s.planShared,repositoryScope:s.repositoryScope,githubScope:s.githubScope,githubEvidence:s.githubEvidence};

    if(plan||s.planShared&&r.method==="context.overview"){
     params._access={transport:this.mode,role:s.workerSlotId?"worker":s.direction?"direction":"reader",
      ...(s.workerSlotId?{slotId:s.workerSlotId,conversationId:s.workerConversationId}:{})};
    }
    const result=s.workerSlotId&&!plan?await this.core.call("coordinator.worker",{projectId:s.projectId,slotId:s.workerSlotId,conversationId:s.workerConversationId,repositoryScope:s.repositoryScope,method:r.method,params}):await this.core.call(r.method,params);
    if(r.method==="context.overview"&&result&&typeof result==="object"){
     result.access={
      ...(!s.workerSlotId?{intelligence:{read:"project_query",view:"capabilities",...(s.allowWrite||s.architectureWrite?{edit:"project_edit"}:{})}}:{}),
      transport:this.mode,
      plan:s.planShared?{role:params._access.role,read:"project_status",ready:"next_work",...(s.direction?{edit:"plan_update",dependencies:["putDependency","removeDependency"]}:{}),...(s.direction||s.workerSlotId?{result:"work_result"}:{}),missingTools:"Refresh the connector tool catalog if these tools are missing."}:"private",
      register:this.grantId&&!s.registerId?"private":{scope:this.grantId?"selected":"project",...(this.grantId?{}:{list:{listRegisters:true}}),name:s.registerName,read:"shared_register_info",query:"query_register",write:s.registerWrite,writeRegisterId:s.registerWrite?s.registerId:null},
      workRelationships:s.architectureShared&&s.collaboration
     };
    }
    // Live server capabilities are authoritative even when a client caches tool descriptions.
    if(r.method==="context.overview"&&result&&typeof result==="object"&&!Array.isArray(result))result.uiUcs={protocol:"external-ucs-v1",...(s.architectureShared?{foundations:"project_query view=foundations profile=summary"}:{}),architectureRead:s.architectureShared,architectureWrite:s.architectureWrite,visualLab:!!s.lab,readSections:s.architectureShared?["frames","nodes","library","externalScreens","externalNodes"]:[],libraryKey:"library.external"};
    if(r.method==="context.overview"&&result&&this.runtime&&s.architectureShared&&!this.grantId)result.runtime={tool:"lab_runtime",fallback:{tool:"project_query",view:"runtime",profile:"guide"}};
    if(r.method==="context.overview"&&result?.uiUcs)result.prototypeSource={format:"architect-source-v1",read:s.architectureShared,write:s.architectureWrite,preview:s.architectureShared&&!!s.lab};
    if(r.method==="context.overview"&&result?.prototypeSource)result.lab=previewContract(s);
    if(r.method==="context.overview"&&result?.prototypeSource&&s.repositoryScope&&s.architectureWrite)result.prototypeSource.acquisition="acquire_prototype";
    if(architectureWrites.has(r.method)&&(r.method!==acquire||result.saved)&&!(r.method==="architecture.shared.prototype.source.edit"&&result.uploadId))this.mutated({type:"architecture",projectId:s.projectId,id:result.id,revision:result.revision,fromId:result.fromId??null,...(r.method==="architecture.shared.prototype.source.purge"?{kind:"prototype-source-purged"}:r.method==="architecture.shared.archive"?{kind:"architecture-archived"}:{})});
    if(r.method==="architecture.shared.prototype.source.edit"&&Array.isArray(result.updatedConsumers))for(const item of result.updatedConsumers)this.mutated({type:"architecture",projectId:s.projectId,id:item.id,revision:item.revision});
    if(r.method==="project.edit"&&!result.replayed&&result.mode!=="preview"){
     for(const [index,op] of r.params.operations.entries()){
      if(result.items?.[index]?.error)continue;
      this.mutated({type:/^(edge|entity|foundation|lab)\./.test(op.op)?"architecture":"knowledge",projectId:s.projectId,id:op.id,revision:result.items?.[index]?.revision});
     }
    }
    if(writes.has(r.method))this.mutated({type:"knowledge",projectId:s.projectId,id:result.id,revision:result.revision});
    if(plan&&!planRead&&(r.method!=="execution.next"||r.params.mode==="take"&&result.claimId)&&!result.replayed)this.mutated({type:"collaboration",kind:"work",projectId:s.projectId,id:result.workId??"",revision:result.revision??""});
    if(["coordinator.reserve","coordinator.work.save","coordinator.start","coordinator.deliver"].includes(r.method))this.mutated({type:"collaboration",kind:r.method==="coordinator.work.save"?"work":"chat",projectId:s.projectId,id:result.id,revision:result.revision});
    if(documentWrites.has(r.method))this.mutated({type:"document",projectId:s.projectId,documentId:s.documentId,id:result.id,revision:result.revision});
    if(r.method===registerWrite){
     const change={type:"register",projectId:s.projectId,registerId:s.registerId};
     if(!result.atomic)Object.assign(change,{rowId:result.rowId,columnId:result.columnId,revision:result.revision});
     this.mutated(change);
    }
    if(this.session!==s)return deny("Connection disabled");
    s.lastSuccess=new Date().toISOString();this.changed(this.status());reply({ok:true,result});
   }catch(e){
    const message=String(e?.message||"Request rejected").slice(0,512);
    if(e?.code==="ACCESS_DENIED")deny(message);else reject(message);
   }
  });
 }
 disable(){this.generation++;const s=this.session;this.session=null;if(s){this.runtime?.revoke(this.mode);s.lab?.dispose();for(const socket of s.sockets)socket.destroy();s.server.close();}try{rmSync(this.path,{force:true});}catch{}this.changed(this.status());return this.status();}
}
// The general transport descriptor stays fixed. Only the selected project's
// independently authorized profile is active. No port or token is persisted.
class ProjectAccess {
 constructor({local,remote,directory,workspace,crypto}){
  this.connections={local,remote};this.workspace=workspace;this.crypto=crypto;
  this.file=join(directory,"mcp-project-grants.enc");this.selected=null;this.epoch=0;
  this.versions={local:0,remote:0};this.queue=Promise.resolve();
  this.grants={local:new Map(),remote:new Map()};this.loaded=existsSync(this.file);
  if(this.loaded)try{
   if(!crypto.isEncryptionAvailable()||statSync(this.file).size>1024*1024)throw Error("Invalid saved grants");
   const saved=JSON.parse(crypto.decryptString(readFileSync(this.file)));
   if(saved.version!==1||saved.workspace!==workspace)throw Error("Different workspace");
   for(const mode of ["local","remote"])for(const entry of saved[mode]||[]){
    if(typeof entry.projectId!=="string"||typeof entry.allowWrite!=="boolean"||!entry.scope||typeof entry.scope!=="object")throw Error("Invalid saved scope");
    if(mode==="remote"&&entry.scope.remoteAcknowledged!==true)throw Error("Invalid remote authorization");
    this.grants[mode].set(entry.projectId,entry);
   }
  }catch{this.grants.local.clear();this.grants.remote.clear();}
 }
 save(){
  const temp=this.file+"."+randomBytes(8).toString("hex");
  try{
   if(!this.crypto.isEncryptionAvailable())throw Error("Secure project permission storage unavailable");
   const content={version:1,workspace:this.workspace,local:[...this.grants.local.values()],remote:[...this.grants.remote.values()]};
   const bytes=this.crypto.encryptString(JSON.stringify(content));if(bytes.length>1024*1024)throw Error("Saved project permissions too large");
   writeFileSync(temp,bytes,{mode:0o600,flag:"wx"});renameSync(temp,this.file);
  }catch(e){
   this.epoch++;this.grants.local.clear();this.grants.remote.clear();
   this.connections.local.disable();this.connections.remote.disable();
   try{rmSync(this.file,{force:true});}catch{}
   throw e;
  }finally{rmSync(temp,{force:true});}
 }
 migrateRemote(grant){
  if(!this.loaded&&grant?.projectId&&typeof grant.allowWrite==="boolean"&&grant.scope?.remoteAcknowledged===true){
   this.grants.remote.set(grant.projectId,grant);this.save();
  }
 }
 run(fn){const next=this.queue.then(fn);this.queue=next.catch(()=>{});return next;}
 // Activate the other grants immediately. A shared scan can finish later, but
 // only the sessions that requested it may receive the resulting scope.
 async restoreRepository(projectId,entries){
  const current=({connection,session})=>this.selected===projectId&&connection.session===session;
  const core=entries[0].connection.core;
  const info=()=>core.call("repository.share.info",{projectId});
  try{
   let repo=await info();
   const matches=entry=>current(entry)&&entry.identity===repositoryIdentity(repo.root);
   if(!entries.some(matches))return;
   if(!repo.ready){
    let state=await core.call("repository.status",{projectId});
    if(!entries.some(matches))return;
    if(state.status!=="scanning"&&!state.hasSnapshot)state=await core.call("repository.scan",{projectId,full:false});
    for(let i=0;state.status==="scanning"&&i<240;i++){
     await new Promise(resolve=>setTimeout(resolve,250));
     if(!entries.some(current))return;
     state=await core.call("repository.status",{projectId});
    }
    if(state.status!=="ready")return;
    repo=await info();
   }
   if(!repo.ready||!repo.scopeId)return;
   for(const entry of entries){
    if(!matches(entry))continue;
    Object.assign(entry.session,{repositoryScope:repo.scopeId,repositoryRoot:repo.root,identity:entry.identity,repositoryRestore:"verified"});
   }
  }catch{
   // Missing attachment or failed scan. Leave source access off.
  }finally{
   for(const entry of entries.filter(current)){
    if(!entry.session.repositoryScope)entry.session.repositoryRestore="unavailable";
    entry.connection.changed(entry.connection.status());
   }
  }
 }
 select(projectId){
  if(projectId!==null&&typeof projectId!=="string")throw Error("Invalid selected project");
  if(this.selected===projectId)return this.queue.then(()=>({errors:[]}));
  this.selected=projectId;const epoch=++this.epoch;
  this.connections.local.disable();this.connections.remote.disable();
  const versions={...this.versions};
  return this.run(async()=>{
   const errors=[],pending=[];
   for(const mode of ["local","remote"]){
    if(epoch!==this.epoch||versions[mode]!==this.versions[mode])continue;
    const grant=this.grants[mode].get(projectId);if(!grant)continue;
    try{
     const connection=this.connections[mode],scope={...grant.scope};
     const identity=grant.repositoryIdentity;
     let expired=false;
     if(scope.repositoryScope){
      // A session-only grant is still valid when switching projects within
      // the same scan lifetime. Never upgrade a legacy grant to persistent.
      const info=await connection.core.call("repository.share.info",{projectId}).catch(()=>null);
      if(epoch!==this.epoch||versions[mode]!==this.versions[mode])continue;
      if(!info?.ready||info.scopeId!==scope.repositoryScope){scope.repositoryScope=null;expired=true;}
     }
     await connection.enable(projectId,grant.allowWrite,scope);
     if(epoch!==this.epoch||versions[mode]!==this.versions[mode]){connection.disable();continue;}
     if(identity){
      connection.session.repositoryRestore="checking";
      connection.changed(connection.status());
      pending.push({connection,session:connection.session,identity});
     }else if(expired){
      connection.session.repositoryRestore="unavailable";
      connection.changed(connection.status());
     }
    }
    catch(e){if(epoch===this.epoch&&versions[mode]===this.versions[mode]){this.connections[mode].disable();errors.push(mode+": "+String(e.message||e));}}
   }
   if(pending.length&&epoch===this.epoch)void this.restoreRepository(projectId,pending);
   return {errors};
  });
 }
 enable(projectId,allowWrite,scope,mode){
  const c=this.connections[mode];if(!c||projectId!==this.selected)throw Error("Authorize only the selected project");
  if(mode==="remote"&&scope?.remoteAcknowledged!==true)throw Error("Explicit remote authorization required");
  const epoch=this.epoch,version=++this.versions[mode];
  return this.run(async()=>{
   if(epoch!==this.epoch||version!==this.versions[mode])throw Error("Project authorization changed");
   if(scope?.editPlanningAccess===true){
    const live=c.session;
    if(!live||live.projectId!==projectId)throw Error("Refresh the active connection");
    allowWrite=live.allowWrite;
    scope={collaboration:scope.collaboration,direction:scope.direction,planShared:scope.planShared,
     registerId:scope.registerId,registerWrite:scope.registerWrite,remoteAcknowledged:scope.remoteAcknowledged,
     architectureShared:live.architectureShared,architectureWrite:live.architectureWrite,uiLab:!!live.lab,
     documentId:live.documentId,documentWrite:live.documentWrite,repositoryScope:live.repositoryScope,
     rememberRepository:!!live.identity,githubScope:live.githubScope,githubEvidence:live.githubEvidence};
   }
   const status=await c.enable(projectId,allowWrite,scope);
   if(epoch!==this.epoch||version!==this.versions[mode]){c.disable();throw Error("Project authorization changed");}
   const s=c.session;
   this.grants[mode].set(projectId,{projectId,allowWrite:s.allowWrite,repositoryIdentity:s.identity,scope:{remoteAcknowledged:mode==="remote",collaboration:s.collaboration,planShared:s.planShared,direction:s.direction,architectureShared:s.architectureShared,architectureWrite:s.architectureWrite,uiLab:!!s.lab,registerId:s.registerId,registerWrite:s.registerWrite,documentId:s.documentId,documentWrite:s.documentWrite,repositoryScope:s.identity?null:s.repositoryScope,githubScope:s.githubScope,githubEvidence:s.githubEvidence}});
   this.save();return status;
  });
 }
 revoke(mode){
  const c=this.connections[mode];if(!c)throw Error("Invalid connection mode");
  this.versions[mode]++;const status=c.disable();this.grants[mode].delete(this.selected);this.save();return status;
 }
 clear(mode){
  for(const name of mode?[mode]:["local","remote"]){
   this.versions[name]++;this.connections[name].disable();this.grants[name].clear();
  }
  this.save();
 }
}
module.exports={LocalAccess,ProjectAccess};
