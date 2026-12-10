"use strict";
// Bounded static HTML adapter: original document/head/CSS remain the source.
// Unsupported mixed content or dynamic body scripts are rejected, not imitated.
const fs=require("node:fs"),path=require("node:path"),{createHash}=require("node:crypto");
const hash=v=>createHash("sha256").update(typeof v==="string"?v:JSON.stringify(v)).digest("hex"),ensure=(v,m)=>{if(!v)throw Error(m);};
const id=v=>{const h=hash(v).slice(0,32);return h.slice(0,8)+"-"+h.slice(8,12)+"-4"+h.slice(13,16)+"-8"+h.slice(17,20)+"-"+h.slice(20);};
const key=s=>s.toLowerCase().replace(/\.html?$/,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,100);
const tags=["body","main","section","article","header","footer","nav","aside","div","h1","h2","h3","h4","p","span","button","label","input","textarea","ul","ol","li","a","img","hr","br","strong","em","small","form"];
const voids=new Set(["input","img","hr","br"]),attrMap={className:"class",id:"id",title:"title",ariaLabel:"aria-label",style:"style",type:"type",value:"value",placeholder:"placeholder",href:"href",src:"src",alt:"alt",disabled:"disabled"};
const escape=s=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function decode(s){return s.replace(/&(#x[a-f0-9]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(_,v)=>v[0]==="#"?String.fromCodePoint(v[1].toLowerCase()==="x"?parseInt(v.slice(2),16):Number(v.slice(1))):({amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\u00a0"})[v.toLowerCase()]);}
const attrs=(open,tag)=>{const rest=open.slice(tag.length+1,-1).replace(/\/$/,""),result=Object.create(null);for(const match of rest.matchAll(/([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)){const k=match[1].toLowerCase();ensure(!Object.hasOwn(result,k),"Duplicate HTML attribute");result[k]=match[2]??match[3]??match[4]??null;}return result;};
const token=/<(?:!--[\s\S]*?--|\/?[a-zA-Z][\w:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*)>/g;
function parse(source,file,projectId,manifest){
 const body=/<body\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/i.exec(source),close=/<\/body\s*>/i.exec(source);ensure(body&&close&&body.index<close.index,"Static HTML requires an explicit body");
 const bodyStart=body.index,bodyEnd=body.index+body[0].length,bodyClose=close.index;
 const root={tag:"body",start:bodyStart,openEnd:bodyEnd,closeStart:bodyClose,end:close.index+close[0].length,open:body[0],attrs:attrs(body[0],"body"),children:[]};
 const stack=[root],bodyText=source.slice(bodyEnd,bodyClose);
 for(const m of bodyText.matchAll(token)){const raw=m[0],start=bodyEnd+m.index,end=start+raw.length;if(raw.startsWith("<!--"))continue;
  const match=/^<(\/?)([a-z][\w:-]*)/i.exec(raw);ensure(match,"Unsupported markup");const tag=match[2].toLowerCase();
  if(match[1]){const n=stack.pop();ensure(n&&n!==root&&n.tag===tag,"Unsupported or unbalanced HTML structure");n.closeStart=start;n.end=end;continue;}
  ensure(tags.includes(tag)&&tag!=="body","Unsupported static body element: "+tag);const node={tag,start,openEnd:end,closeStart:end,end,open:raw,attrs:attrs(raw,tag),children:[]};stack.at(-1).children.push(node);if(!voids.has(tag)&&!raw.endsWith("/>"))stack.push(node);
 }
 ensure(stack.length===1,"Unbalanced HTML");
 const nodes=[],anchors={},ids=new Set();
 function visit(n,trail){const ident=n.attrs.id?file+"#"+n.attrs.id:file+":"+trail.join("."),uuid=id(projectId+":"+ident);ensure(!ids.has(uuid),"Duplicate HTML source identity");ids.add(uuid);
  const component=manifest.components.find(c=>c.key==="auto.html."+n.tag),props={};
  for(const p of component.props){if(p.name==="text")continue;const a=attrMap[p.name];if(Object.hasOwn(n.attrs,a))props[p.name]=p.type==="boolean"?true:decode(n.attrs[a]??"");}
  if(!n.children.length&&!voids.has(n.tag)){const raw=source.slice(n.openEnd,n.closeStart);ensure(!raw.includes("<")||/^<!--[\s\S]*?-->$/.test(raw.trim()),"Unsupported mixed markup");if(raw.trim()&&!raw.includes("<")){ensure(n.tag!=="body","A text-only body is not structurally editable");props.text=decode(raw.trim());}}
  else if(n.children.length){let cursor=n.openEnd;for(const child of n.children){ensure(/^\s*(?:<!--[\s\S]*?-->\s*)*$/.test(source.slice(cursor,child.start)),"Mixed HTML content requires a dedicated adapter");cursor=child.end;}ensure(/^\s*(?:<!--[\s\S]*?-->\s*)*$/.test(source.slice(cursor,n.closeStart)),"Mixed HTML content requires a dedicated adapter");}
  const children=n.children.map((c,i)=>visit(c,[...trail,i]));nodes.push({id:uuid,componentKey:component.key,componentRevision:component.revision,props,slots:component.slots.length?{body:children}:{}});
  anchors[uuid]={...n,children,props};return uuid;
 }
 const rootId=visit(root,[0]);nodes.sort((a,b)=>a.id===rootId?-1:b.id===rootId?1:anchors[a.id].start-anchors[b.id].start);
 return {composition:{format:"architect-project-composition-v1",projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId,nodes},anchors,bodyStart,bodyEnd:root.end,head:source.slice(0,bodyStart),tail:source.slice(root.end)};
}
function discover(cfg){
 const {root,projectId,files}=cfg,css=files.filter(f=>f.endsWith(".css")).sort(),html=files.filter(f=>/\.html?$/i.test(f)&&!/(?:^|\/)(?:test|tests|fixtures|node_modules|public\/vendor)(?:\/|$)/i.test(f)).slice(0,64);
 ensure(html.length,"No ordinary static HTML pages found");
 const revision=hash(["static-html-v1",css.map(f=>[f,hash(fs.readFileSync(path.join(root,f),"utf8"))])]),libraryId="auto.html";
 const prop=(name,type="string")=>({name,type,required:false});
 const components=tags.map(tag=>({key:libraryId+"."+tag,label:tag,revision,props:[...(!voids.has(tag)&&tag!=="body"?[prop("text")]:[]),...["className","id","title","ariaLabel","style"].map(n=>prop(n)),...(["button","input"].includes(tag)?[prop("type"),prop("value"),prop("disabled","boolean")]:[]),...(tag==="input"?[prop("placeholder")]:[]),...(tag==="a"?[prop("href")]:[]),...(tag==="img"?[prop("src"),prop("alt")]:[])],slots:voids.has(tag)?[]:[{name:"body",min:0,max:4000,accepts:[]}],events:tag==="button"?[{name:"activate",payload:"none"}]:[]}));
 const manifest={format:"architect-project-library-v1",projectId,libraryId,revision,components},routes=[],skipped=[];
 for(const file of html){const source=fs.readFileSync(path.join(root,file),"utf8");try{const parsed=parse(source,file,projectId,manifest);const k=key(file);if(routes.some(r=>r.key===k))throw Error("Ambiguous page identity");routes.push({key:k,label:file.slice(0,64),sourceFile:file,sourceHash:hash(source),revision:hash(source),composition:parsed.composition,scenario:{width:1320,height:850,theme:"light"},editable:true,anchors:parsed.anchors,head:parsed.head,tail:parsed.tail});}catch(e){skipped.push({path:file,reason:String(e.message||e)});}}
 ensure(routes.length,"No supported static HTML pages; "+skipped.map(x=>x.reason).slice(0,3).join("; "));
 return {kind:"html",manifest,routes,css,skipped,entries:{},files};
}
function stringify(discovery,composition,source,route,instrument=false){
 const equal=(a,b)=>JSON.stringify(Object.entries(a||{}).sort(([x],[y])=>x.localeCompare(y)))===JSON.stringify(Object.entries(b||{}).sort(([x],[y])=>x.localeCompare(y)));
 const byId=new Map(composition.nodes.map(n=>[n.id,n])),anchors=route?.anchors||{};
 const original=route?route.composition:null,old=new Map((original?.nodes||[]).map(n=>[n.id,n]));
 function render(id){
  const n=byId.get(id),tag=n.componentKey.slice("auto.html.".length),prior=anchors[id],previous=old.get(id),props=n.props;ensure(tags.includes(tag),"Unsupported HTML element");
  let open="<"+tag;
  if(prior&&prior.tag===tag){const preserved={...prior.attrs};for(const [prop,attr] of Object.entries(attrMap)){if(Object.hasOwn(previous.props,prop)&&!Object.hasOwn(props,prop))delete preserved[attr];if(Object.hasOwn(props,prop)){if(prop==="disabled"){if(props[prop])preserved[attr]=null;else delete preserved[attr];}else preserved[attr]=props[prop]===previous.props[prop]?prior.attrs[attr]:String(props[prop]);}}for(const [attr,v] of Object.entries(preserved)){ensure(/^[a-z_:][a-z0-9_.:-]*$/i.test(attr),"Unsupported HTML attribute");open+=" "+attr+(v===null?"":'="'+escape(Object.hasOwn(prior.attrs,attr)&&prior.attrs[attr]===v?decode(v):v)+'"');}}
  else for(const [prop,v] of Object.entries(props)){const a=attrMap[prop];if(a&&prop!=="disabled")open+=" "+a+'="'+escape(v)+'"';else if(prop==="disabled"&&v)open+=" disabled";}
  if(instrument)open+=' data-ucs-node="'+id+'"';open+=">";
  if(voids.has(tag))return open;
  const children=n.slots.body||[],same=prior&&previous&&children.join("|")===(previous.slots.body||[]).join("|"),oldProps=previous?.props||{};
  if(prior&&!instrument&&equal(props,oldProps)&&same&&children.every(c=>render(c)===source.slice(anchors[c].start,anchors[c].end)))return source.slice(prior.start,prior.end);
  let inner="";
  if(children.length){ensure(!props.text,"Use either text or child elements");if(same){let cursor=prior.openEnd;for(const child of children){inner+=source.slice(cursor,anchors[child].start)+render(child);cursor=anchors[child].end;}inner+=source.slice(cursor,prior.closeStart);}else inner="\n"+children.map(render).join("\n")+"\n";}
  else inner=prior&&props.text===oldProps.text?source.slice(prior.openEnd,prior.closeStart):escape(props.text??"");
  return open+inner+"</"+tag+">";
 }
 const root=byId.get(composition.rootId);ensure(root?.componentKey==="auto.html.body","A complete HTML screen requires a body root");
 return render(composition.rootId);
}
function patches(root,discovery,route,composition,newRoute){
 if(newRoute){ensure(/^[a-z][a-z0-9-]{0,35}$/.test(newRoute.key),"Invalid new HTML screen key");const file=newRoute.key+".html";ensure(!fs.existsSync(path.join(root,file)),"HTML screen already exists");const head='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+discovery.css.filter(f=>!f.includes('"')).map(f=>'<link rel="stylesheet" href="'+escape(f)+'">').join("")+'</head>';return [{path:file,hash:null,before:null,after:head+stringify(discovery,composition,"",null)+"</html>\n"}];}
 ensure(route,"Unknown static HTML screen");const source=fs.readFileSync(path.join(root,route.sourceFile),"utf8");ensure(hash(source)===route.sourceHash,"HTML source changed");const after=route.head+stringify(discovery,composition,source,route)+route.tail;return after===source?[]:[{path:route.sourceFile,hash:hash(source),before:source,after}];
}
async function build(cfg){
 const {root,discovery,composition,out,routeKey,newRoute}=cfg,route=routeKey?discovery.routes.find(r=>r.key===routeKey):discovery.routes.find(r=>r.composition.rootId===composition.rootId);
 fs.mkdirSync(out,{recursive:true});for(const file of discovery.files.filter(f=>/\.(css|js|mjs|svg|png|jpe?g|gif|webp|woff2?|ttf|ico)$/i.test(f))){const dest=path.join(out,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(root,file),dest);}
 const changes=(route||newRoute)?patches(root,discovery,route,composition,newRoute):[];
 let entry=route?.sourceFile||newRoute?.key+".html"||"preview.html",html;
 if(route){const source=fs.readFileSync(path.join(root,route.sourceFile),"utf8");html=route.head+stringify(discovery,composition,source,route,true)+route.tail;}
 else{const page=changes[0]?.after||'<!doctype html><html><head><meta charset="utf-8">'+discovery.css.map(f=>'<link rel="stylesheet" href="'+escape(f)+'">').join("")+'</head><body></body></html>';const head=page.slice(0,page.indexOf("<body")),tail=page.slice(page.lastIndexOf("</body>")+7);const rootNode=composition.nodes.find(n=>n.id===composition.rootId);if(rootNode.componentKey==="auto.html.body")html=head+stringify(discovery,composition,"",null,true)+tail;else{const fake={...composition,rootId:id("html-preview:"+composition.rootId),nodes:[{id:id("html-preview:"+composition.rootId),componentKey:"auto.html.body",componentRevision:discovery.manifest.revision,props:{},slots:{body:[composition.rootId]}},...composition.nodes]};html=head+stringify(discovery,fake,"",null,true)+tail;}}
 if(entry==="undefined.html")entry="preview.html";const dest=path.join(out,entry);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,html,"utf8");return {entry,route:null,patches:changes};
}
module.exports={discover,patches,build};
