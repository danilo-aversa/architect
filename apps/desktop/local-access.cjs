// Explicit, revocable local MCP connection to the existing single-writer core.
const {createServer}=require("node:net");
const {randomBytes,timingSafeEqual}=require("node:crypto");
const {writeFileSync,renameSync,rmSync}=require("node:fs");
const {join}=require("node:path");
const reads=new Set(["context.overview","context.search","context.get","context.changes","context.unified","context.decision.links","context.rules"]);
const writes=new Set(["context.create","context.update"]);
const collaborationReads=new Set(["shared.work.list","shared.work.get","shared.chat.list","shared.chat.get","context.task"]);
const registerReads=new Set(["shared.register.info","shared.register.column","shared.register.query","shared.register.cell"]);
const registerWrite="shared.register.set";
const workerMethods=new Set(["coordinator.current","coordinator.assigned","coordinator.start","coordinator.deliver","context.task"]);
const directionMethods=new Set(["coordinator.reserve","coordinator.work.save"]);
const documentReads=new Set(["document.shared.outline","document.shared.get"]);
const githubReads=new Set(["github.shared.status","github.shared.search","github.shared.get"]);
const architectureReads=new Set(["architecture.shared.search","architecture.shared.get","architecture.shared.relations","architecture.shared.prototype.read"]);
const architectureWrites=new Set(["architecture.shared.create","architecture.shared.update","architecture.shared.prototype.edit","architecture.shared.archive","architecture.shared.restore","architecture.shared.edge.create","architecture.shared.edge.update","architecture.shared.edge.archive","architecture.shared.edge.restore"]);
const repositoryReads=new Set(["repository.shared.status","repository.shared.search","repository.shared.read"]);
const uiLabMethods=new Set(["ui.list","ui.capture","ui.capture_prototype","ui.inspect","ui.screenshot","ui.compare","ui.run_tests","ui.cancel","ui.attach"]);
const MAX=1024*1024;
class LocalAccess {
 constructor(core,data,bridge,changed,mutated=()=>{},mode="local",grantId=null,labTemp=null){this.labTemp=labTemp;this.mode=mode;this.grantId=grantId;this.mutated=mutated;this.core=core;this.path=join(data,grantId?"mcp-chat-"+grantId+".json":mode==="remote"?"mcp-remote.json":"mcp-local.json");this.bridge=bridge;this.changed=changed;this.session=null;this.starting=false;this.generation=0;rmSync(this.path,{force:true});}
 status(){const s=this.session;return {mode:this.mode,grantId:this.grantId,direction:s?.direction??false,workerSlotId:s?.workerSlotId??null,workerConversationId:s?.workerConversationId??null,workerLabel:s?.workerLabel??null,active:!!s,lastSuccess:s?.lastSuccess??null,projectId:s?.projectId??null,allowWrite:s?.allowWrite??false,collaboration:s?.collaboration??false,registerId:s?.registerId??null,registerName:s?.registerName??null,registerWrite:s?.registerWrite??false,documentId:s?.documentId??null,documentTitle:s?.documentTitle??null,architectureShared:s?.architectureShared??false,architectureWrite:s?.architectureWrite??false,uiLab:!!s?.lab,repositoryShared:!!s?.repositoryScope,repositoryRoot:s?.repositoryRoot??null,githubShared:!!s?.githubScope,githubName:s?.githubName??null,configPath:this.path,bridge:this.bridge};}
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
   let githubScope=null,githubName=null;if(scope.githubScope!=null){const info=await this.core.call("github.status",{projectId});if(!info.link||info.link.scopeId!==scope.githubScope)throw Error("GitHub attachment changed; refresh the sharing panel");githubScope=info.link.scopeId;githubName=info.link.fullName;}
   const documentId=typeof scope.documentId==="string"&&scope.documentId?scope.documentId:null;let documentTitle=null;
   if(documentId){const doc=await this.core.call("document.get",{projectId,id:documentId});if(doc.archived)throw Error("Document archived");documentTitle=doc.title;}
   const direction=!this.grantId&&collaboration&&scope.direction===true;let workerSlotId=null,workerConversationId=null,workerLabel=null;
   if(this.grantId){const slot=await this.core.call("chat.get",{projectId,id:scope.workerSlotId});if(slot.conversationId!==scope.workerConversationId)throw Error("Conversation changed; refresh the chat list");workerSlotId=slot.id;workerConversationId=slot.conversationId;workerLabel=slot.label;}
   if(generation!==this.generation)throw Error("Connection setup cancelled");this.disable();generation=this.generation;
   const s={projectId,allowWrite,lab:null,direction,workerSlotId,workerConversationId,workerLabel,documentId,documentTitle,architectureShared,architectureWrite,repositoryScope,repositoryRoot,githubScope,githubName,collaboration,registerId,registerName,registerWrite,lastSuccess:null,token:randomBytes(32).toString("hex"),server:null,sockets:new Set()};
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
  socket.on("data",async chunk=>{
   if(handled)return;size+=chunk.length;
   if(size>MAX+1){handled=true;socket.destroy();return;}
   chunks.push(chunk);if(!chunk.includes(10))return;
   handled=true;socket.pause();
   try{
    const frame=Buffer.concat(chunks);chunks=[];
    const newline=frame.indexOf(10);if(newline!==frame.length-1)throw Error("Invalid request");
    const r=JSON.parse(frame.subarray(0,newline).toString("utf8"));
    if(this.session!==s||typeof r.token!=="string"||!/^[0-9a-f]{64}$/.test(r.token)||!timingSafeEqual(Buffer.from(r.token,"utf8"),Buffer.from(s.token,"utf8")))return reject("Connection not authorized");
    if(!r.params||typeof r.params!=="object"||Array.isArray(r.params)||r.params.projectId!==s.projectId)return reject("Project scope mismatch");
    if(uiLabMethods.has(r.method)){
     if(!s.lab)return reject("Enable the UI/UX Lab on this connection");
     const result=await s.lab.call(r.method,r.params);
     if(this.session!==s)return reject("Connection disabled");
     s.lastSuccess=new Date().toISOString();this.changed(this.status());return reply({ok:true,result});
    }
    const isRegister=registerReads.has(r.method)||r.method===registerWrite,isRepository=repositoryReads.has(r.method),isArchitecture=architectureReads.has(r.method)||architectureWrites.has(r.method),isDocument=documentReads.has(r.method),isGithub=githubReads.has(r.method);
    if(!reads.has(r.method)&&!(s.allowWrite&&writes.has(r.method))&&!(s.collaboration&&collaborationReads.has(r.method))&&!(s.registerId&&(registerReads.has(r.method)||(s.registerWrite&&r.method===registerWrite)))&&!(s.repositoryScope&&isRepository)&&!(s.architectureShared&&(architectureReads.has(r.method)||s.architectureWrite&&architectureWrites.has(r.method)))&&!(s.documentId&&isDocument)&&!(s.githubScope&&isGithub)&&!(s.workerSlotId&&workerMethods.has(r.method))&&!(s.direction&&directionMethods.has(r.method)))return reject("Operation not enabled for this connection");
    if(isRegister&&r.params.registerId!=null&&r.params.registerId!==s.registerId)return reject("Register scope mismatch");
    if(isDocument&&r.params.documentId!=null&&r.params.documentId!==s.documentId)return reject("Document scope mismatch");
    const supplied=["context.unified","context.task"].includes(r.method)?{id:r.params.id,query:r.params.query,domains:r.params.domains,perDomain:r.params.perDomain,budgetBytes:r.params.budgetBytes,grant:{architecture:s.architectureShared,documentId:s.documentId,collaboration:s.collaboration,repositoryScope:s.repositoryScope,registerId:s.registerId,githubScope:s.githubScope}}:r.params;
    const params={...supplied,projectId:s.projectId,...(isRegister?{registerId:s.registerId}:{}),...(isDocument?{documentId:s.documentId}:{}),...((isRepository||isArchitecture)?{repositoryScope:s.repositoryScope}:{}),...(isArchitecture?{sharedDocumentId:s.documentId,collaborationShared:s.collaboration,architectureWrite:s.architectureWrite}:{}),...(isGithub?{githubScope:s.githubScope}:{})};
    const result=s.workerSlotId?await this.core.call("coordinator.worker",{projectId:s.projectId,slotId:s.workerSlotId,conversationId:s.workerConversationId,method:r.method,params}):await this.core.call(r.method,params);
    if(architectureWrites.has(r.method))this.mutated({type:"architecture",projectId:s.projectId,id:result.id,revision:result.revision,fromId:result.fromId??null});
    if(writes.has(r.method))this.mutated({type:"knowledge",projectId:s.projectId,id:result.id,revision:result.revision});
    if(["coordinator.reserve","coordinator.work.save","coordinator.start","coordinator.deliver"].includes(r.method))this.mutated({type:"collaboration",kind:r.method==="coordinator.work.save"?"work":"chat",projectId:s.projectId,id:result.id,revision:result.revision});
    if(r.method===registerWrite)this.mutated({type:"register",projectId:s.projectId,registerId:s.registerId,rowId:result.rowId,columnId:result.columnId,revision:result.revision});
    if(this.session!==s)return reject("Connection disabled");
    s.lastSuccess=new Date().toISOString();this.changed(this.status());reply({ok:true,result});
   }catch(e){reject(String(e?.message||"Request rejected").slice(0,512));}
  });
 }
 disable(){this.generation++;const s=this.session;this.session=null;if(s){s.lab?.dispose();for(const socket of s.sockets)socket.destroy();s.server.close();}try{rmSync(this.path,{force:true});}catch{}this.changed(this.status());return this.status();}
}
module.exports={LocalAccess};
