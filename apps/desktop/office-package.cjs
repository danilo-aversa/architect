// Bounded, read-only OOXML package parts. Relationship targets never initiate I/O.
const {open}=require("node:fs/promises");
const {posix}=require("node:path");
const unzip=require("unzipper");
const sax=require("sax");
const MAX_FILE=4*1024*1024,MAX_XML=8*1024*1024;
const REL=["http://schemas.openxmlformats.org/officeDocument/2006/relationships","http://purl.oclc.org/ooxml/officeDocument/relationships"];
const PKG="http://schemas.openxmlformats.org/package/2006/relationships";
function check(ok,message){if(!ok)throw Error(message);}
function xml(bytes,label){
 const p=sax.parser(true,{xmlns:true,trim:false,normalize:false,strictEntities:true});
 let root=null,nodes=0;const stack=[];
 p.ondoctype=()=>{throw Error("DTD declarations are not allowed in "+label);};
 p.onerror=e=>{throw Error( "Malformed "+label+" XML: "+e.message.slice(0,150));};
 p.onopentag=tag=>{
  check(++nodes<=160000&&stack.length<40,"Office XML is too complex");
  const v={local:tag.local,uri:tag.uri,attributes:Object.values(tag.attributes),children:[],text:""};
  if(stack.length)stack[stack.length-1].children.push(v);else{check(!root,"Multiple XML roots");root=v;}stack.push(v);
 };
 p.onclosetag=()=>stack.pop();
 p.ontext=p.oncdata=text=>{if(stack.length)stack[stack.length-1].text+=text;};
 // Normalize XML line endings before parsing so character references such as &#13; survive.
 p.write(new TextDecoder("utf-8",{fatal:true}).decode(bytes).replace(/\r\n?/g,"\n")).close();
 check(root&&!stack.length,"Empty or incomplete Office XML");return root;
}
const children=(n,local,ns=n.uri)=>n.children.filter(v=>v.local===local&&v.uri===ns);
const child=(n,local,ns=n.uri)=>n.children.find(v=>v.local===local&&v.uri===ns);
const attr=(n,local,ns="")=>n.attributes.find(v=>v.local===local&&v.uri===ns)?.value;
function targetPath(base,target){
 check(typeof target==="string"&&target.length<=512&&!/[\\?#\0]/.test(target)&&!target.includes(":"),"Invalid Office part reference");
 let decoded;try{decoded=decodeURIComponent(target);}catch{throw Error("Invalid Office part reference");}
 check(!/[\\?#\0:]/.test(decoded),"Invalid Office part reference");
 const path=posix.normalize(decoded.startsWith("/")?decoded.slice(1):posix.join(base,decoded));
 check(path&&!path.startsWith("../")&&path!==".."&&!path.startsWith("/"),"Workbook part leaves archive");return path;
}
function relationships(root,base){
 check(root.local==="Relationships"&&root.uri===PKG,"Invalid Office relationship document");
 const out=new Map();
 for(const n of children(root,"Relationship")){
  const id=attr(n,"Id"),type=attr(n,"Type"),target=attr(n,"Target"),mode=attr(n,"TargetMode");
  check(id&&type&&!out.has(id),"Invalid or duplicate relationship");
  out.set(id,{type,external:mode!=null&&mode!=="Internal",target,base});
 }return out;
}
function resolveRel(r,suffix){
 check(r&&r.type.endsWith("/"+suffix)&&!r.external,"Missing or external Office part: "+suffix);
 return targetPath(r.base,r.target);
}
async function openPackage(buffer,label){
 check(Buffer.isBuffer(buffer)&&buffer.length<=MAX_FILE,label+" input exceeds 4 MiB");
 const zip=await unzip.Open.buffer(buffer);
 check(zip.files.length<=256,"Office package has too many ZIP entries");
 const entries=new Map(),names=new Set();let total=0;
 for(const entry of zip.files){
  const name=entry.path;check(typeof name==="string"&&name.length<=512&&!name.includes("\\")&&!name.startsWith("/")&&!name.split("/").includes("..")&&!names.has(name),"Invalid or duplicate ZIP entry");
  names.add(name);
  if(entry.type==="File")entries.set(name,entry);
 }
 async function part(path){
  const entry=entries.get(path);check(entry,"Missing workbook part: "+path);
  check(Number.isSafeInteger(entry.uncompressedSize)&&entry.uncompressedSize>=0&&entry.uncompressedSize<=MAX_XML-total,"Office XML exceeds expansion limit");
  const chunks=[];let size=0;
  for await(const chunk of entry.stream()){
   size+=chunk.length;check(size<=entry.uncompressedSize&&total+size<=MAX_XML,"Office XML exceeds expansion limit");chunks.push(chunk);
  }
  check(size===entry.uncompressedSize,"Office ZIP size mismatch");total+=size;return xml(Buffer.concat(chunks,size),label);
 }
 return {part,has:path=>entries.has(path)};
}
async function readPackage(path,label){
 const f=await open(path,"r");
 try{
  const stat=await f.stat();check(stat.isFile()&&stat.size<=MAX_FILE,"Choose a "+label+" file of at most 4 MiB");
  const bytes=Buffer.alloc(stat.size+1);let size=0;
  while(size<bytes.length){const {bytesRead}=await f.read(bytes,size,bytes.length-size,size);if(!bytesRead)break;size+=bytesRead;}
  check(size<=MAX_FILE,label+" input exceeds 4 MiB");
  check(size===stat.size,"Office file changed while it was being read; select it again");
  return bytes.subarray(0,size);
 }finally{await f.close();}
}
function webLink(target){
 if(typeof target!=="string"||target.length>2048||/[\u0000-\u001f\u007f]/.test(target))return null;
 try{
  const url=new URL(target);
  return ["http:","https:"].includes(url.protocol)&&!url.username&&!url.password?url:null;
 }catch{return null;}
}
module.exports={openPackage,readPackage,check,children,child,attr,relationships,resolveRel,webLink,REL};
