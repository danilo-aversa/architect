// Explicit, revocable local MCP connection to the existing single-writer core.
const {createServer}=require("node:net");
const {randomBytes,timingSafeEqual}=require("node:crypto");
const {writeFileSync,renameSync,rmSync}=require("node:fs");
const {join}=require("node:path");
const reads=new Set(["context.overview","context.search","context.get","context.changes"]);
const writes=new Set(["context.create","context.update"]);
const MAX=1024*1024;
class LocalAccess {
 constructor(core,data,bridge,changed,mutated=()=>{}){this.mutated=mutated;this.core=core;this.path=join(data,"mcp-local.json");this.bridge=bridge;this.changed=changed;this.session=null;this.starting=false;rmSync(this.path,{force:true});}
 status(){const s=this.session;return {active:!!s,projectId:s?.projectId??null,allowWrite:s?.allowWrite??false,configPath:this.path,bridge:this.bridge};}
 async enable(projectId,allowWrite){
  if(this.starting)throw Error("Connection is starting");
  if(typeof projectId!=="string"||typeof allowWrite!=="boolean")throw Error("Invalid connection settings");
  this.starting=true;
  try{
   await this.core.call("context.overview",{projectId});
   this.disable();
   const s={projectId,allowWrite,token:randomBytes(32).toString("hex"),server:null,sockets:new Set()};
   s.server=createServer(socket=>this.accept(s,socket));
   try{
    await new Promise((ok,fail)=>{s.server.once("error",fail);s.server.listen(0,"127.0.0.1",()=>{s.server.removeListener("error",fail);ok();});});
    s.server.on("error",()=>{if(this.session===s)this.disable();});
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
    if(this.session!==s||typeof r.token!=="string"||r.token.length!==64||!timingSafeEqual(Buffer.from(r.token,"utf8"),Buffer.from(s.token,"utf8")))return reject("Connection not authorized");
    if(!reads.has(r.method)&&!(s.allowWrite&&writes.has(r.method)))return reject("Operation not enabled for this connection");
    if(!r.params||typeof r.params!=="object"||Array.isArray(r.params)||r.params.projectId!==s.projectId)return reject("Project scope mismatch");
    const result=await this.core.call(r.method,{...r.params,projectId:s.projectId});
    if(writes.has(r.method))this.mutated({projectId:s.projectId,id:result.id,revision:result.revision});
    if(this.session!==s)return reject("Connection disabled");
    reply({ok:true,result});
   }catch(e){reject(String(e?.message||"Request rejected").slice(0,512));}
  });
 }
 disable(){const s=this.session;this.session=null;if(s){for(const socket of s.sockets)socket.destroy();s.server.close();}try{rmSync(this.path,{force:true});}catch{}this.changed(this.status());return this.status();}
}
module.exports={LocalAccess};
