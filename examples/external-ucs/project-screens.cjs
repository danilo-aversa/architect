"use strict";
// Project-owned, declarative production route store. It is not a generic
// source-file editor: the adapter selects one fixed JSON source file.
const fs=require("node:fs"),{dirname,basename,join}=require("node:path"),{createHash,randomUUID}=require("node:crypto");
const {validateComposition,validateScenario}=require("../../apps/desktop/external-preview.cjs");
const KEY=/^[a-z][a-z0-9._-]{0,127}$/,HASH=/^[a-f0-9]{64}$/;
function ensure(v,m){if(!v)throw Error(m);}
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==="object")return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v;}
function hash(v){return createHash("sha256").update(JSON.stringify(canonical(v))).digest("hex");}
function openProjectScreens(manifest,file){
 const defaultFile=join(__dirname,"screens.json");
 function checked(source){
  ensure(source&&source.format==="sample-project-screens-v1"&&Array.isArray(source.screens)&&source.screens.length<=512,"Invalid project screen store");
  const keys=new Set();return {format:source.format,screens:source.screens.map(s=>{
   ensure(s&&typeof s.key==="string"&&KEY.test(s.key)&&!keys.has(s.key)&&typeof s.label==="string"&&s.label.trim()&&s.label.length<=64,"Invalid project route");keys.add(s.key);
   const composition=validateComposition(manifest,{format:"architect-project-composition-v1",projectId:manifest.projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId:s.rootId,nodes:s.nodes.map(n=>({...n,componentRevision:manifest.components.find(c=>c.key===n.componentKey)?.revision}))});
   const scenario=validateScenario(s.scenario);return {key:s.key,label:s.label,scenario,rootId:composition.rootId,nodes:composition.nodes.map(({componentRevision,...node})=>node)};
  })};
 }
 function read(){const input=fs.readFileSync(file,"utf8");ensure(Buffer.byteLength(input)<=2*1024*1024,"Source store too large");return checked(JSON.parse(input));}
 if(!fs.existsSync(file)){ensure(file!==defaultFile,"Default production source missing");fs.copyFileSync(defaultFile,file,fs.constants.COPYFILE_EXCL);}
 function route(s){return {key:s.key,label:s.label,revision:hash({screen:s,libraryRevision:manifest.revision}),scenario:s.scenario,composition:validateComposition(manifest,{format:"architect-project-composition-v1",projectId:manifest.projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId:s.rootId,nodes:s.nodes.map(n=>({...n,componentRevision:manifest.components.find(c=>c.key===n.componentKey)?.revision}))})};}
 function find(store,key){ensure(typeof key==="string"&&KEY.test(key),"Invalid route key");const s=store.screens.find(s=>s.key===key);ensure(s,"Unknown project route");return s;}
 function acquire(key){return route(find(read(),key));}
 function list(){return read().screens.map(s=>{const {key,label,revision}=route(s);return {key,label,revision};});}
 function apply(input){
  ensure(input&&typeof input.key==="string"&&KEY.test(input.key)&&typeof input.label==="string"&&input.label.trim()&&input.label.length<=64&&(input.expectedRevision===null||typeof input.expectedRevision==="string"&&HASH.test(input.expectedRevision)),"Invalid source application");
  const composition=validateComposition(manifest,input.composition),scenario=validateScenario(input.scenario),before=read(),prior=before.screens.find(s=>s.key===input.key);
  ensure(prior?route(prior).revision===input.expectedRevision:input.expectedRevision===null,"Source revision conflict; reacquire before applying");
  const replacement={key:input.key,label:input.label,scenario,rootId:composition.rootId,nodes:composition.nodes.map(({componentRevision,...node})=>node)};
  const next=checked({...before,screens:prior?before.screens.map(s=>s.key===input.key?replacement:s):[...before.screens,replacement]});
  const data=JSON.stringify(next,null,2)+"\n";ensure(Buffer.byteLength(data)<=2*1024*1024,"Source store too large");
  const tmp=join(dirname(file),"."+basename(file)+"."+randomUUID()+".tmp");try{fs.writeFileSync(tmp,data,{encoding:"utf8",flag:"wx"});ensure(hash(read())===hash(before),"Source changed during apply");fs.renameSync(tmp,file);}finally{try{fs.unlinkSync(tmp);}catch(e){if(e.code!=="ENOENT")throw e;}}
  return acquire(input.key);
 }
 return {list,acquire,apply};
}
module.exports={openProjectScreens};
