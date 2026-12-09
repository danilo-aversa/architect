// Read-only bounded XLSX import. No file extraction, formula calculation,
// external links, macros, network fetch or execution. Only workbook parts.
const {open}=require("node:fs/promises");
const {createHash}=require("node:crypto");
const {posix}=require("node:path");
const unzip=require("unzipper");
const sax=require("sax");
const MAX_FILE=4*1024*1024,MAX_XML=8*1024*1024,MAX_ROWS=5000,MAX_COLS=32,MAX_SHEETS=16;
const MAIN=["http://schemas.openxmlformats.org/spreadsheetml/2006/main","http://purl.oclc.org/ooxml/spreadsheetml/main"];
const REL=["http://schemas.openxmlformats.org/officeDocument/2006/relationships","http://purl.oclc.org/ooxml/officeDocument/relationships"];
const PKG="http://schemas.openxmlformats.org/package/2006/relationships";
function check(ok,message){if(!ok)throw Error(message);}
function xml(bytes){
 const p=sax.parser(true,{xmlns:true,trim:false,normalize:false,strictEntities:true});
 let root=null,nodes=0;const stack=[];
 p.ondoctype=()=>{throw Error("DTD declarations are not allowed in XLSX");};
 p.onerror=e=>{throw Error("Malformed XLSX XML: "+e.message.slice(0,150));};
 p.onopentag=tag=>{
  check(++nodes<=160000&&stack.length<40,"Workbook XML is too complex");
  const v={local:tag.local,uri:tag.uri,attributes:Object.values(tag.attributes),children:[],text:""};
  if(stack.length)stack[stack.length-1].children.push(v);else{check(!root,"Multiple XML roots");root=v;}stack.push(v);
 };
 p.onclosetag=()=>stack.pop();
 p.ontext=p.oncdata=text=>{if(stack.length)stack[stack.length-1].text+=text;};
 p.write(new TextDecoder("utf-8",{fatal:true}).decode(bytes)).close();
 check(root&&!stack.length,"Empty or incomplete workbook XML");return root;
}
const children=(n,local,ns=n.uri)=>n.children.filter(v=>v.local===local&&v.uri===ns);
const child=(n,local,ns=n.uri)=>n.children.find(v=>v.local===local&&v.uri===ns);
const attr=(n,local,ns="")=>n.attributes.find(v=>v.local===local&&v.uri===ns)?.value;
function targetPath(base,target){
 check(typeof target==="string"&&target.length<=512&&!/[\\?#\0]/.test(target)&&!target.includes(":"),"Invalid workbook part reference");
 let decoded;try{decoded=decodeURIComponent(target);}catch{throw Error("Invalid workbook part reference");}
 check(!/[\\?#\0:]/.test(decoded),"Invalid workbook part reference");
 const path=posix.normalize(decoded.startsWith("/")?decoded.slice(1):posix.join(base,decoded));
 check(path&&!path.startsWith("../")&&path!==".."&&!path.startsWith("/"),"Workbook part leaves archive");return path;
}
function relationships(root,base){
 check(root.local==="Relationships"&&root.uri===PKG,"Invalid XLSX relationship document");
 const out=new Map();
 for(const n of children(root,"Relationship")){
  const id=attr(n,"Id"),type=attr(n,"Type"),target=attr(n,"Target"),mode=attr(n,"TargetMode");
  check(id&&type&&!out.has(id),"Invalid or duplicate relationship");
  out.set(id,{type,external:mode!=null&&mode!=="Internal",target,base});
 }return out;
}
function resolveRel(r,suffix){
 check(r&&r.type.endsWith("/"+suffix)&&!r.external,"Missing or external workbook part: "+suffix);
 return targetPath(r.base,r.target);
}
function richText(n){
 if(!n)return "";
 return n.children.filter(v=>v.uri===n.uri).map(v=>v.local==="t"?v.text:v.local==="r"?(child(v,"t")?.text||""):"").join("");
}
function column(ref,row){
 const m=/^([A-Z]{1,3})([1-9]\d*)$/.exec(ref||"");check(m&&Number(m[2])===row,"Invalid worksheet cell reference");
 let i=0;for(const c of m[1])i=i*26+c.charCodeAt(0)-64;
 return i-1;
}
function cellText(c,strings){
 const formula=child(c,"f");if(formula){check(formula.text.trim(),"Shared or array formula without explicit text is unsupported");return "="+formula.text;}
 const type=attr(c,"t")||"n",v=child(c,"v")?.text??"";
 if(type==="s"){check(/^\d+$/.test(v)&&Number(v)<strings.length,"Invalid shared string index");return strings[Number(v)];}
 if(type==="inlineStr")return richText(child(c,"is"));
 if(type==="b"){check(v==="0"||v==="1"||v==="","Invalid boolean cell");return v===""?"":v==="1"?"TRUE":"FALSE";}
 check(["n","str","e","d"].includes(type),"Unsupported workbook cell type: "+type);return v;
}
function worksheet(root,strings){
 check(root.local==="worksheet"&&MAIN.includes(root.uri),"Invalid worksheet");
 const data=child(root,"sheetData");check(data,"Worksheet has no sheetData");
 let last=0,start=null,width=0;const rows=[];
 for(const n of children(data,"row")){
  const row=Number(attr(n,"r")||last+1);check(Number.isSafeInteger(row)&&row>last&&row<=MAX_ROWS+1,"Worksheet row limit or invalid row order");last=row;
  const values=[];const seen=new Set();let previousColumn=-1;
  for(const c of children(n,"c")){
   const reference=attr(c,"r");
   const i=reference==null?previousColumn+1:column(reference,row);
   previousColumn=i;
   // Ignore truly empty formatting-only cells, including out-of-range styles.
   if(!child(c,"v")&&!child(c,"is")&&!child(c,"f"))continue;
   check(i<MAX_COLS,"Workbook exceeds 32 columns");
   check(!seen.has(i),"Duplicate worksheet cell");seen.add(i);
   const v=cellText(c,strings);check(!v.includes("\0")&&Buffer.byteLength(v)<=4096,"Workbook cell exceeds 4096 UTF-8 bytes or contains NUL");
   values[i]=v;
  }
  if(!values.some(v=>v!==""))continue;
  if(start===null){start=row;width=values.length;check(width>0,"Worksheet has no header");}
  check(values.length<=width,"Data extends beyond the header columns");
  const index=row-start;check(index<=MAX_ROWS,"Worksheet exceeds row limit");
  while(rows.length<index)rows.push(Array(width).fill(""));
  rows.push(Array.from({length:width},(_,i)=>values[i]??""));
 }
 check(rows.length,"Worksheet has no header");
 const seen=new Set();rows[0]=rows[0].map(v=>{const s=v.trim();const key=s.toLowerCase();check(s&&Buffer.byteLength(s)<=128&&!/[\r\n]/.test(s)&&!seen.has(key),"Headers must be unique nonempty single-line names (128 bytes)");seen.add(key);return s;});
 return rows;
}
async function parseWorkbook(buffer){
 check(Buffer.isBuffer(buffer)&&buffer.length<=MAX_FILE,"XLSX input exceeds 4 MiB");
 const zip=await unzip.Open.buffer(buffer);
 check(zip.files.length<=256,"Workbook has too many ZIP entries");
 const entries=new Map();let total=0;
 for(const entry of zip.files){
  const name=entry.path;check(typeof name==="string"&&name.length<=512&&!name.includes("\\")&&!name.startsWith("/")&&!name.split("/").includes("..")&&!entries.has(name),"Invalid or duplicate ZIP entry");
  if(entry.type==="File")entries.set(name,entry);
 }
 async function part(path){
  const entry=entries.get(path);check(entry,"Missing workbook part: "+path);
  check(Number.isSafeInteger(entry.uncompressedSize)&&entry.uncompressedSize>=0&&entry.uncompressedSize<=MAX_XML-total,"Workbook XML exceeds expansion limit");
  const chunks=[];let size=0;
  for await(const chunk of entry.stream()){
   size+=chunk.length;check(size<=entry.uncompressedSize&&total+size<=MAX_XML,"Workbook XML exceeds expansion limit");chunks.push(chunk);
  }
  check(size===entry.uncompressedSize,"Workbook ZIP size mismatch");total+=size;return xml(Buffer.concat(chunks,size));
 }
 const rootRels=relationships(await part("_rels/.rels"),"");
 const office=[...rootRels.values()].filter(r=>r.type.endsWith("/officeDocument"));
 check(office.length===1,"Expected one workbook relationship");
 const bookPath=resolveRel(office[0],"officeDocument"),base=posix.dirname(bookPath);
 const book=await part(bookPath);check(book.local==="workbook"&&MAIN.includes(book.uri),"Invalid workbook");
 const rels=relationships(await part(posix.join(base,"_rels",posix.basename(bookPath)+".rels")),base);
 const shared=[...rels.values()].filter(r=>r.type.endsWith("/sharedStrings"));
 check(shared.length<=1,"Multiple shared string tables");
 let strings=[];
 if(shared.length){const root=await part(resolveRel(shared[0],"sharedStrings"));check(root.local==="sst"&&MAIN.includes(root.uri),"Invalid shared strings");strings=children(root,"si").map(richText);}
 const sheetList=child(book,"sheets");check(sheetList,"Workbook has no sheets");
 const descriptors=children(sheetList,"sheet");check(descriptors.length>0&&descriptors.length<=MAX_SHEETS,"Workbook must contain 1–16 worksheets");
 const sheets=[],names=new Set(),used=new Set();let dataRows=0;
 for(const n of descriptors){
  const name=attr(n,"name")?.trim();check(name&&Buffer.byteLength(name)<=128&&!/[\r\n\0]/.test(name)&&!names.has(name.toLowerCase()),"Invalid or duplicate worksheet name");names.add(name.toLowerCase());
  const id=REL.map(ns=>attr(n,"id",ns)).find(Boolean);
  const path=resolveRel(rels.get(id),"worksheet");check(!used.has(path),"Duplicate worksheet part");used.add(path);
  const rows=worksheet(await part(path),strings);dataRows+=rows.length-1;check(dataRows<=MAX_ROWS,"Workbook exceeds 5000 total data rows");
  sheets.push({name,hidden:attr(n,"state")==="hidden"||attr(n,"state")==="veryHidden",rows});
 }
 check(Buffer.byteLength(JSON.stringify(sheets))<=1024*1024,"Workbook text exceeds 1 MiB import payload");
 return {digest:createHash("sha256").update(buffer).digest("hex"),sheets,rows:dataRows};
}
async function readWorkbook(path){
 const f=await open(path,"r");
 try{
  const stat=await f.stat();check(stat.isFile()&&stat.size<=MAX_FILE,"Choose an XLSX file of at most 4 MiB");
  const bytes=Buffer.alloc(stat.size+1);let size=0;
  while(size<bytes.length){const {bytesRead}=await f.read(bytes,size,bytes.length-size,size);if(!bytesRead)break;size+=bytesRead;}
  check(size<=MAX_FILE,"XLSX input exceeds 4 MiB");
  check(size===stat.size,"Workbook changed while it was being read; select it again");
  return await parseWorkbook(bytes.subarray(0,size));
 }finally{await f.close();}
}
module.exports={parseWorkbook,readWorkbook};
