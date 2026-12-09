// Passive import of one capture produced by the external UX harness.
const fs=require("node:fs/promises");
const path=require("node:path");
const crypto=require("node:crypto");
const MAX_IMAGE=2*1024*1024;
async function boundedFile(file,max){
  const info=await fs.lstat(file);
  if(!info.isFile()||info.isSymbolicLink()||info.size>max)throw Error("Invalid or oversized evidence file");
  const handle=await fs.open(file,"r");
  try{
    const current=await handle.stat();
    if(!current.isFile()||current.size>max)throw Error("Invalid or oversized evidence file");
    const buffer=Buffer.alloc(max+1);
    let offset=0;
    while(offset<buffer.length){const {bytesRead}=await handle.read(buffer,offset,buffer.length-offset,null);if(!bytesRead)break;offset+=bytesRead;}
    if(offset>max)throw Error("Evidence file exceeds size limit");
    return buffer.subarray(0,offset);
  }finally{await handle.close();}
}
const fit=(value,max)=>{let out="";for(const ch of value){if(Buffer.byteLength(out+ch)>max)break;out+=ch;}return out;};
const clean=(value,max)=>typeof value==="string"?value.replace(/[\x00-\x1f\x7f]/g," ").slice(0,max):"";
async function readEvidence(file){
  const e=JSON.parse((await boundedFile(file,64*1024)).toString("utf8"));
  if(e?.format!=="architect.ux.capture.v1"||typeof e.source!=="string"||!/^[a-zA-Z0-9._-]{1,80}$/.test(e.source))throw Error("Unsupported UX capture");
  if(typeof e.screenshot!=="string"||!/^[a-zA-Z0-9._-]+\.png$/.test(e.screenshot)||path.basename(file)!==e.screenshot.replace(/\.png$/,".evidence.json"))throw Error("Invalid capture filename");
  if(!/^[a-f0-9]{64}$/.test(e.sha256||""))throw Error("Missing image fingerprint");
  const directory=await fs.realpath(path.dirname(file)),imagePath=path.join(directory,e.screenshot);
  if(await fs.realpath(imagePath)!==imagePath)throw Error("External or symbolic image reference");
  const bytes=await boundedFile(imagePath,MAX_IMAGE);
  if(bytes.length<24||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||crypto.createHash("sha256").update(bytes).digest("hex")!==e.sha256)throw Error("Capture image fingerprint or format mismatch");
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
  if(!width||!height||width>4096||height>4096||width*height>16000000)throw Error("Capture dimensions exceed asset limits");
  const commit=clean(e.commit,128),source=clean(e.source,80),label=clean(e.label,180),theme=clean(e.theme,64),date=clean(e.createdAt,50);
  const caption="Observed capture: "+label+" | "+theme+" | "+width+"×"+height+" | "+source+" | "+commit;
  const findings=Array.isArray(e.findings)?e.findings.slice(0,8).map(f=>clean(f.severity,16)+" "+clean(f.rule,64)+": "+clean(f.message,130)):[];
  return {imagePath,bytes,sha256:e.sha256,commit,createdAt:date,source,label,caption:fit(caption,500),observations:fit([caption,date,"Diagnostic observations (not a design approval):",...findings].join("\n"),1800),theme,viewport:width+"x"+height};
}
module.exports={readEvidence,boundedFile};
