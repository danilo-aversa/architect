const {spawn}=require("node:child_process");
const {EventEmitter}=require("node:events");
const {StringDecoder}=require("node:string_decoder");
class CoreClient extends EventEmitter{
 constructor(exe,db,cache=null,{existing=false}={}){super();this.exe=exe;this.db=db;this.cache=cache;this.existing=existing;this.child=null;this.pending=new Map();this.seq=0;}
 start(){
  if(this.child)return;
  const child=spawn(this.exe,["--db",this.db,...(this.cache?["--cache",this.cache]:[]),...(this.existing?["--existing"]:[])],{stdio:["pipe","pipe","pipe"],windowsHide:true,shell:false});this.child=child;
  let parts=[];const decoder=new StringDecoder("utf8");
  const fail=err=>{if(this.child!==child)return;this.child=null;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(err);}this.pending.clear();if(!child.killed)child.kill();this.emit("unavailable");};
  child.on("error",()=>fail(new Error("Cannot start Architect core.")));// The close event follows exit and the end of the stdio streams.
  child.on("close",()=>fail(new Error("Architect core stopped.")));child.stdin.on("error",()=>fail(new Error("Core connection closed.")));child.stderr.on("data",()=>{});
  child.stdout.on("data",chunk=>{if(this.child!==child)return;const fragments=decoder.write(chunk).split("\n");for(let i=0;i<fragments.length;i++){parts.push(fragments[i]);if(i===fragments.length-1)break;const line=parts.join("");parts=[];let r;try{r=JSON.parse(line);if(!r||typeof r.id!=="string"||typeof r.ok!=="boolean")throw new Error("Invalid core reply.");}catch{fail(new Error("Invalid core reply."));return;}const p=this.pending.get(r.id);if(!p)continue;clearTimeout(p.timer);this.pending.delete(r.id);if(r.ok){p.resolve(r.result);}else{const error=new Error(String(r.error||"Core operation failed."));if(r.errorCode==="ACCESS_DENIED")error.code=r.errorCode;p.reject(error);}}});
 }
 call(method,params={}){
  this.start();if(this.pending.size>=32)return Promise.reject(new Error("Too many pending requests."));
  const id=String(++this.seq),line=JSON.stringify({id,method,params})+"\n";if(Buffer.byteLength(line)>2*1024*1024&&!(method==="architecture.save"&&params.kind==="UI pattern"&&params.model?.ui?.subtype==="Prototype"))return Promise.reject(new Error("Request too large."));
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error("Core timed out. Reload before retrying a write."));},["architecture.save","architecture.get","architecture.revision","architecture.history","architecture.shared.prototype.edit","architecture.shared.prototype.read","architecture.ui.bundle.import","architecture.ui.bundle.export","knowledge.zip.export","knowledge.zip.preview","knowledge.zip.apply","review.export","review.preview","review.apply","project.export","project.package.export","project.package.import","data.backup","data.restore","data.inspect","document.import","document.export","register.import.preview","register.import.commit","register.import.workbook","register.export.csv"].includes(method)?120000:15000);this.pending.set(id,{resolve,reject,timer});this.child.stdin.write(line,err=>{if(err){clearTimeout(timer);this.pending.delete(id);reject(new Error("Could not send request."));}});});
 }
 stop(){const c=this.child;if(!c)return;this.child=null;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(new Error("Architect closed."));}this.pending.clear();c.stdin.end();const t=setTimeout(()=>{if(c.exitCode===null&&!c.killed)c.kill();},1000);t.unref();}
}
module.exports={CoreClient};
