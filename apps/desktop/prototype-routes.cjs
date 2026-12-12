// Read the rendered navigation from a settled, offscreen acquisition. Link
// targets are suggestions. Never click, follow or persist them during a read.
const {createHash,randomUUID}=require("node:crypto");

// Serialized into the isolated browser world. Return only simple local
// fragments. Do not copy URLs, query strings, link text, form data or DOM identifiers.
function visibleRoutes({documentURL}){
 if(location.href.split("#")[0]!==documentURL)return {hashes:[],truncated:false,moved:true};
 const links=document.querySelectorAll("a[href]"),routes=new Set();
 const limit=Math.min(links.length,1024);
 for(let i=0;i<limit;i++){
  const link=links[i],hash=link.getAttribute("href");
  if(!hash||hash.length>120||!/^#\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(hash))continue;
  if(link.closest("[hidden],[inert],[aria-hidden=true],[aria-disabled=true],[data-architect-sensitive]")||
     link.hasAttribute("download")||link.target&&link.target!=="_self")continue;
  if(link.href!==documentURL+hash||/(?:^|[/_-])(?:token|secret|password|api[-_]?key)(?:$|[/_-])/i.test(hash))continue;
  if(!link.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
  const visible=Array.from(link.getClientRects()).slice(0,8).some(r=>{
   const l=Math.max(0,r.left),t=Math.max(0,r.top),w=Math.min(innerWidth,r.right)-l,h=Math.min(innerHeight,r.bottom)-t;
   return w>0&&h>0&&link.contains(document.elementFromPoint(l+w/2,t+h/2));
  });
  if(!visible)continue;
  routes.add(hash);
 }
 return {hashes:[...routes].sort(),truncated:links.length>limit};
}

// Find the end of the actual top-level array without reformatting authored
// JSON, losing unknown fields or confusing brackets in labels with delimiters.
function insertion(text){
 let depth=0,inside=false,end;
 for(const {0:token,index} of text.matchAll(/"(?:\\.|[^"\\])*"|[[\]{}]/g)){
  if(token.startsWith('"')){
   if(depth===1&&JSON.parse(token)==="scenarios"&&/^\s*:\s*\[/.test(text.slice(index+token.length)))inside=true;
  }else if(token==="["||token==="{")depth++;
  else if(--depth===1&&inside){end=index;inside=false;}
 }
 if(end==null)throw Error("Missing scenario array");
 return text.slice(0,end).trimEnd().length;
}

// Match the static acquisition catalogue so the selector distinguishes the
// same fragment on different pages and in different language variants.
function routeLabel(destination,hash,key){
 const page=destination.acquiredPage??"";
 const query=destination.acquiredQuery?"?"+destination.acquiredQuery:"";
 const label=page+query+hash;
 if(Buffer.byteLength(label)<=120)return label;
 const bytes=Buffer.from(label);
 let end=100;
 while((bytes[end]&0xc0)===0x80)end--;
 return bytes.toString("utf8",0,end)+"… "+key.slice(0,8);
}

// Build a single normal, hash-checked source patch for the returned page.
// A client with source write access can submit the batch to edit_prototype_source.
function routeDiscovery(source,q,observed,options,readiness,launch={}){
 const path="architect-preview.json",file=source.raw.get(path);
 const entry=launch.acquiredPage??source.manifest.entry,query=launch.acquiredQuery??"";
 const destination={};
 if(entry!==source.manifest.entry)destination.acquiredPage=entry;
 if(query)destination.acquiredQuery=query;
 const catalogue=source.catalogue;
 const {offset,limit}=options;
 const known=new Set(catalogue.scenarios.map(v=>v.id));
 const existing=new Set(catalogue.scenarios.filter(v=>(v.parameters.acquiredPage??source.manifest.entry)===entry&&(v.parameters.acquiredQuery??"")===query).map(v=>v.parameters.acquiredHash));
 const candidates=[];
 for(const hash of new Set(observed.hashes)){
  const key=createHash("sha256").update(JSON.stringify([entry,query,hash])).digest("hex").slice(0,16);
  const id="route-"+key;
  if(known.has(id)||existing.has(hash))continue;
  candidates.push({id,label:routeLabel(destination,hash,key),parameters:{...destination,acquiredHash:hash}});
 }
 const total=candidates.length;
 const remaining=64-catalogue.scenarios.length;
 const items=candidates.slice(offset,offset+limit);
 const page={kind:"routes",items,total,offset,nextOffset:offset+items.length<total?offset+items.length:null,remaining,truncated:observed.truncated};
 if(observed.moved)page.reason="Navigation left the initial document";
 if(!total)return {page};
 if(readiness.status!=="settled")page.reason="Capture did not settle";
 else if(observed.error)page.reason="Guest reported a runtime error";
 else if(!file)page.reason="Missing scenario catalogue";
 else if(catalogue.dimensions)page.reason="This catalogue defines custom dimensions";
 else if(!remaining)page.reason="Scenario catalogue is full";
 if(page.reason||!items.length)return {page};
 if(items.length>remaining)items.length=remaining;
 const json=file.bytes.toString("utf8"),at=insertion(json);
 const byte=Buffer.byteLength(json.slice(0,at)),requestId=randomUUID();
 const update=()=>{
  page.nextOffset=offset+items.length<total?offset+items.length:null;
  const lines=JSON.stringify(items,null,2).split("\n").slice(1,-1).map(s=>"  "+s);
  const eol=json.includes("\r\n")?"\r\n":"\n";
  const text=(catalogue.scenarios.length?",":"")+eol+lines.join(eol);
  if(file.bytes.length+Buffer.byteLength(text)>65536)return false;
  page.edit={id:q.id,revision:q.revision,requestId,operations:[
   {op:"patch",path,expectedHash:file.hash,startByte:byte,endByte:byte,text}
  ]};
  return true;
 };
 while(!update()){
  if(items.length===1){page.reason="Scenario catalogue exceeds 64 KiB";return {page};}
  items.pop();
 }
 return {page,update};
}

module.exports={visibleRoutes,routeDiscovery};
