"use strict";
// This client executes no project code. Only an explicitly connected loopback
// runner can provide project-specific native pixels and geometry.
const http=require("node:http");
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY=/^[a-z][a-z0-9._-]{0,127}$/;
const HASH=/^[0-9a-f]{64}$/;
const TOKEN=/^[A-Za-z0-9._~-]{32,256}$/;
const PROPERTY=/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const BAD=new Set(["__proto__","prototype","constructor"]);
const MAX_REQUEST=2*1024*1024,MAX_RESPONSE=8*1024*1024,MAX_NODES=4000;
function ensure(value,message){if(!value)throw Error(message);}
function object(v){return v!==null&&typeof v==="object"&&!Array.isArray(v);}
function keys(v,allowed){return object(v)&&Object.keys(v).every(k=>allowed.includes(k)&&!BAD.has(k));}
function name(v){return typeof v==="string"&&PROPERTY.test(v)&&!BAD.has(v);}
function str(v,max=512){return typeof v==="string"&&v.length<=max;}
function unique(list,key){return new Set(list.map(key)).size===list.length;}
function typed(value,p){
 switch(p.type){
  case "string":return str(value,4096);
  case "number":return typeof value==="number"&&Number.isFinite(value)&&Math.abs(value)<=1e9;
  case "boolean":return typeof value==="boolean";
  case "enum":return p.options.includes(value);
  default:return false;
 }
}
function validateManifest(raw,projectId){
 ensure(keys(raw,["format","projectId","libraryId","revision","components"])&&raw.format==="architect-project-library-v1"&&raw.projectId===projectId&&UUID.test(projectId),"Runner project identity mismatch");
 ensure(typeof raw.libraryId==="string"&&KEY.test(raw.libraryId)&&typeof raw.revision==="string"&&HASH.test(raw.revision),"Invalid library identity");
 ensure(Array.isArray(raw.components)&&raw.components.length>0&&raw.components.length<=512&&unique(raw.components,c=>c?.key),"Invalid project library components");
 const components=raw.components.map(c=>{
  ensure(keys(c,["key","revision","label","props","slots","events"])&&typeof c.key==="string"&&KEY.test(c.key)&&c.key.startsWith(raw.libraryId+".")&&str(c.label)&&c.label.trim()&&typeof c.revision==="string"&&HASH.test(c.revision),"Invalid component contract");
  ensure(Array.isArray(c.props)&&c.props.length<=64&&unique(c.props,p=>p?.name)&&Array.isArray(c.slots)&&c.slots.length<=32&&unique(c.slots,s=>s?.name)&&Array.isArray(c.events)&&c.events.length<=32&&unique(c.events,e=>e?.name),"Invalid component members");
  const props=c.props.map(p=>{
   ensure(keys(p,["name","type","required","default","options"])&&name(p.name)&&["string","number","boolean","enum"].includes(p.type)&&typeof p.required==="boolean","Invalid typed property");
   if(p.type==="enum")ensure(Array.isArray(p.options)&&p.options.length>0&&p.options.length<=128&&p.options.every(v=>str(v,128))&&new Set(p.options).size===p.options.length,"Invalid enum options");else ensure(p.options===undefined,"Unexpected enum options");
   if(p.default!==undefined)ensure(typed(p.default,p),"Invalid property default");
   return {name:p.name,type:p.type,required:p.required,...(p.default!==undefined?{default:p.default}:{}),...(p.options?{options:[...p.options]}:{})};
  });
  const slots=c.slots.map(s=>{
   ensure(keys(s,["name","min","max","accepts"])&&name(s.name)&&Number.isInteger(s.min)&&Number.isInteger(s.max)&&s.min>=0&&s.max>=s.min&&s.max<=MAX_NODES&&Array.isArray(s.accepts)&&s.accepts.length<=512&&new Set(s.accepts).size===s.accepts.length&&s.accepts.every(k=>typeof k==="string"&&KEY.test(k)),"Invalid typed slot");
   return {name:s.name,min:s.min,max:s.max,accepts:[...s.accepts]};
  });
  const events=c.events.map(e=>{ensure(keys(e,["name","payload"])&&name(e.name)&&["none","string","boolean","number"].includes(e.payload),"Invalid typed event");return {name:e.name,payload:e.payload};});
  return {key:c.key,revision:c.revision,label:c.label,props,slots,events};
 });
 const available=new Set(components.map(c=>c.key));
 for(const c of components)for(const slot of c.slots)ensure(slot.accepts.every(k=>available.has(k)),"Unknown slot component type");
 return {format:raw.format,projectId,libraryId:raw.libraryId,revision:raw.revision,components};
}
function validateComposition(manifest,raw){
 ensure(keys(raw,["format","projectId","libraryId","libraryRevision","rootId","nodes"])&&raw.format==="architect-project-composition-v1"&&raw.projectId===manifest.projectId&&raw.libraryId===manifest.libraryId&&raw.libraryRevision===manifest.revision&&typeof raw.rootId==="string"&&UUID.test(raw.rootId),"Composition library or project mismatch");
 ensure(Array.isArray(raw.nodes)&&raw.nodes.length>0&&raw.nodes.length<=MAX_NODES&&unique(raw.nodes,n=>n?.id),"Invalid project composition nodes");
 const registry=new Map(manifest.components.map(c=>[c.key,c]));
 const nodes=raw.nodes.map(n=>{
  ensure(keys(n,["id","componentKey","componentRevision","props","slots"])&&typeof n.id==="string"&&UUID.test(n.id)&&object(n.props)&&object(n.slots),"Invalid project instance");
  const c=registry.get(n.componentKey);ensure(c&&c.revision===n.componentRevision,"Component revision unavailable");
  ensure(Object.keys(n.props).every(k=>!BAD.has(k)&&c.props.some(p=>p.name===k))&&Object.keys(n.slots).every(k=>!BAD.has(k)&&c.slots.some(s=>s.name===k)),"Unknown project property or slot");
  const props={},slots={};
  for(const p of c.props){
   const value=Object.hasOwn(n.props,p.name)?n.props[p.name]:p.default;
   ensure(value!==undefined?typed(value,p):!p.required,"Missing or invalid project property "+p.name);
   if(value!==undefined)props[p.name]=value;
  }
  for(const s of c.slots){
   const children=Object.hasOwn(n.slots,s.name)?n.slots[s.name]:[];
   ensure(Array.isArray(children)&&children.length>=s.min&&children.length<=s.max&&children.every(id=>typeof id==="string"&&UUID.test(id))&&new Set(children).size===children.length,"Invalid project slot children");
   slots[s.name]=[...children];
  }
  return {id:n.id,componentKey:n.componentKey,componentRevision:n.componentRevision,props,slots};
 });
 const byId=new Map(nodes.map(n=>[n.id,n])),parents=new Map();
 ensure(byId.has(raw.rootId),"Unknown composition root");
 for(const n of nodes){const c=registry.get(n.componentKey);for(const s of c.slots)for(const childId of n.slots[s.name]){
  const child=byId.get(childId);ensure(child&&childId!==raw.rootId&&!parents.has(childId)&&(!s.accepts.length||s.accepts.includes(child.componentKey)),"Invalid child identity, type or duplicate parent");parents.set(childId,n.id);
 }}
 ensure(parents.size===nodes.length-1,"Disconnected composition");
 const visited=new Set();function visit(id,depth){ensure(depth<=64&&!visited.has(id),"Cyclic or too deeply nested composition");visited.add(id);for(const children of Object.values(byId.get(id).slots))for(const child of children)visit(child,depth+1);}visit(raw.rootId,0);
 ensure(visited.size===nodes.length,"Disconnected composition");
 return {format:raw.format,projectId:raw.projectId,libraryId:raw.libraryId,libraryRevision:raw.libraryRevision,rootId:raw.rootId,nodes};
}
function validateScenario(raw){
 ensure(keys(raw,["width","height","theme"])&&Number.isInteger(raw.width)&&Number.isInteger(raw.height)&&raw.width>=320&&raw.width<=1920&&raw.height>=240&&raw.height<=1080&&["light","dark"].includes(raw.theme),"Invalid project preview scenario");
 return {width:raw.width,height:raw.height,theme:raw.theme};
}
function validateInteraction(manifest,composition,raw){
 ensure(keys(raw,["nodeId","event","value"])&&typeof raw.nodeId==="string"&&name(raw.event),"Invalid project interaction");
 const n=composition.nodes.find(n=>n.id===raw.nodeId),descriptor=manifest.components.find(c=>c.key===n?.componentKey),event=descriptor?.events.find(e=>e.name===raw.event);
 ensure(event&&(event.payload==="none"?raw.value===undefined:typed(raw.value,{type:event.payload})),"Unknown or invalid project interaction");
 return {nodeId:raw.nodeId,event:raw.event,...(raw.value!==undefined?{value:raw.value}:{})};
}
function validateFrame(raw,manifest,composition,scenario,expectedSession){
 ensure(keys(raw,["format","projectId","libraryId","libraryRevision","sessionId","width","height","pngBase64","geometry"])&&raw.format==="architect-project-preview-v1"&&raw.projectId===manifest.projectId&&raw.libraryId===manifest.libraryId&&raw.libraryRevision===manifest.revision&&typeof raw.sessionId==="string"&&UUID.test(raw.sessionId)&&(!expectedSession||raw.sessionId===expectedSession)&&raw.width===scenario.width&&raw.height===scenario.height,"Runner preview identity mismatch");
 ensure(typeof raw.pngBase64==="string"&&raw.pngBase64.length<=MAX_RESPONSE&&/^[A-Za-z0-9+/]+={0,2}$/.test(raw.pngBase64),"Invalid runner preview bytes");
 const png=Buffer.from(raw.pngBase64,"base64");
 ensure(png.length>=33&&png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&png.toString("ascii",12,16)==="IHDR"&&png.readUInt32BE(16)===raw.width&&png.readUInt32BE(20)===raw.height,"Runner returned invalid PNG geometry");
 const ids=new Set(composition.nodes.map(n=>n.id));
 ensure(Array.isArray(raw.geometry)&&raw.geometry.length<=ids.size&&unique(raw.geometry,g=>g?.id),"Invalid runner geometry");
 const geometry=raw.geometry.map(g=>{ensure(keys(g,["id","x","y","width","height"])&&ids.has(g.id)&&[g.x,g.y,g.width,g.height].every(Number.isFinite)&&g.x>=0&&g.y>=0&&g.width>0&&g.height>0&&g.x+g.width<=raw.width+.01&&g.y+g.height<=raw.height+.01,"Invalid runner node bounds");return {id:g.id,x:g.x,y:g.y,width:g.width,height:g.height};});
 return {format:raw.format,projectId:raw.projectId,libraryId:raw.libraryId,libraryRevision:raw.libraryRevision,sessionId:raw.sessionId,width:raw.width,height:raw.height,pngBase64:raw.pngBase64,geometry};
}
function validateRouteSummary(raw){
 ensure(keys(raw,["key","label","revision"])&&typeof raw.key==="string"&&KEY.test(raw.key)&&str(raw.label,64)&&raw.label.trim()&&typeof raw.revision==="string"&&HASH.test(raw.revision),"Invalid project screen identity");return {key:raw.key,label:raw.label,revision:raw.revision};
}
function validateRoute(manifest,raw){
 ensure(keys(raw,["key","label","revision","composition","scenario"]),"Invalid project screen");
 const summary=validateRouteSummary({key:raw.key,label:raw.label,revision:raw.revision});
 return {...summary,composition:validateComposition(manifest,raw.composition),scenario:validateScenario(raw.scenario)};
}
class RunnerUnavailable extends Error{}
function requestJSON(connection,path,body){
 ensure(["/v1/library","/v1/render","/v1/interact","/v1/screens","/v1/screen","/v1/screen/apply"].includes(path),"Invalid runner operation");
 const payload=body===undefined?null:Buffer.from(JSON.stringify(body));
 ensure(!payload||payload.length<=MAX_REQUEST,"Preview request too large");
 return new Promise((resolve,reject)=>{
  const req=http.request({hostname:"127.0.0.1",port:connection.port,path,method:payload?"POST":"GET",headers:{Authorization:"Bearer "+connection.token,"X-Architect-Project":connection.projectId,Accept:"application/json",...(payload?{"Content-Type":"application/json","Content-Length":payload.length}:{})},agent:false,timeout:15000},res=>{
   if(res.statusCode!==200||!/^application\/json(?:;|$)/i.test(String(res.headers["content-type"]||""))){res.resume();reject(Error("External project runner rejected "+path+" (HTTP "+res.statusCode+")"));return;}
   let size=0;const chunks=[];res.on("data",chunk=>{size+=chunk.length;if(size>MAX_RESPONSE){res.destroy();reject(Error("Runner response too large"));}else chunks.push(chunk);});
   res.on("error",()=>reject(new RunnerUnavailable("Runner response interrupted")));
   res.on("end",()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));}catch{reject(Error("Invalid runner JSON"));}});
  });
  const deadline=setTimeout(()=>req.destroy(new RunnerUnavailable("External project runner timed out")),15000);
  req.once("close",()=>clearTimeout(deadline));
  req.on("timeout",()=>req.destroy(new RunnerUnavailable("External project runner timed out")));
  req.on("error",error=>reject(error instanceof RunnerUnavailable?error:new RunnerUnavailable("External project runner unavailable")));
  req.end(payload||undefined);
 });
}
class ExternalPreviewClient{
 constructor(onUnavailable=()=>{}){this.connection=null;this.epoch=0;this.onUnavailable=onUnavailable;}
 disconnect(){this.epoch++;this.connection=null;}
 status(projectId){return this.connection?.projectId===projectId?structuredClone(this.connection.manifest):null;}
 async connect({projectId,port,token}){
  ensure(typeof projectId==="string"&&UUID.test(projectId)&&Number.isInteger(port)&&port>=1024&&port<=65535&&typeof token==="string"&&TOKEN.test(token),"Invalid local runner connection");
  this.disconnect();const epoch=this.epoch,connection={projectId,port,token,sessions:new Map()};
  const manifest=validateManifest(await requestJSON(connection,"/v1/library"),projectId);
  ensure(epoch===this.epoch,"Runner connection changed");connection.manifest=manifest;this.connection=connection;return structuredClone(manifest);
 }
 require(projectId){ensure(this.connection?.projectId===projectId,"External project runner not connected");return this.connection;}
 async request(connection,path,body){
  try{return await requestJSON(connection,path,body);}
  catch(error){
   if(error instanceof RunnerUnavailable&&connection===this.connection){
    this.disconnect();
    this.onUnavailable(connection.projectId);
   }
   throw error;
  }
 }
 async screens(projectId){
  const c=this.require(projectId),epoch=this.epoch,raw=await this.request(c,"/v1/screens");ensure(epoch===this.epoch&&c===this.connection,"Runner connection changed");
  ensure(keys(raw,["screens"])&&Array.isArray(raw.screens)&&raw.screens.length<=512&&unique(raw.screens,x=>x?.key),"Invalid project screen catalogue");return raw.screens.map(validateRouteSummary);
 }
 async acquire(projectId,key){
  const c=this.require(projectId),epoch=this.epoch;ensure(typeof key==="string"&&KEY.test(key),"Invalid project screen key");const result=validateRoute(c.manifest,await this.request(c,"/v1/screen",{key}));
  ensure(epoch===this.epoch&&c===this.connection&&result.key===key,"Runner screen changed");return result;
 }
 async apply(projectId,raw){
  const c=this.require(projectId),epoch=this.epoch;ensure(keys(raw,["key","label","expectedRevision","composition","scenario"])&&typeof raw.key==="string"&&KEY.test(raw.key)&&str(raw.label,64)&&raw.label.trim()&&(raw.expectedRevision===null||typeof raw.expectedRevision==="string"&&HASH.test(raw.expectedRevision)),"Invalid source application request");
  const composition=validateComposition(c.manifest,raw.composition),scenario=validateScenario(raw.scenario),result=validateRoute(c.manifest,await this.request(c,"/v1/screen/apply",{key:raw.key,label:raw.label,expectedRevision:raw.expectedRevision,composition,scenario}));
  ensure(epoch===this.epoch&&c===this.connection&&result.key===raw.key&&JSON.stringify(result.composition)===JSON.stringify(composition)&&JSON.stringify(result.scenario)===JSON.stringify(scenario),"Applied source differs from requested composition");return result;
 }
 async render(projectId,raw,rawScenario){
  const c=this.require(projectId),composition=validateComposition(c.manifest,raw),scenario=validateScenario(rawScenario),epoch=this.epoch;
  const frame=validateFrame(await this.request(c,"/v1/render",{composition,scenario}),c.manifest,composition,scenario);
  ensure(epoch===this.epoch&&c===this.connection,"Runner connection changed");
  c.sessions.set(frame.sessionId,{composition,scenario});while(c.sessions.size>8)c.sessions.delete(c.sessions.keys().next().value);
  return frame;
 }
 async interact(projectId,sessionId,raw){
  const c=this.require(projectId),state=c.sessions.get(sessionId),epoch=this.epoch;ensure(state,"Preview session unavailable");
  const interaction=validateInteraction(c.manifest,state.composition,raw);
  const frame=validateFrame(await this.request(c,"/v1/interact",{sessionId,interaction}),c.manifest,state.composition,state.scenario,sessionId);
  ensure(epoch===this.epoch&&c===this.connection,"Runner connection changed");return frame;
 }
}
module.exports={ExternalPreviewClient,validateManifest,validateComposition,validateScenario,validateInteraction,validateFrame,validateRoute,validateRouteSummary};
