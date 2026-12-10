"use strict";
// Bounded source-preserving adapter for explicit, balanced static HTML.
// Browser parsing/rendering remains the actual implementation; scripts,
// implicit-close markup and unsupported dynamic templates are not guessed.
const fs=require("node:fs"),path=require("node:path");
const {validateManifest,validateComposition}=require("./external-preview.cjs");
const {hash,uuid,LIB,nativeAttrs,nativeNames,nativeDescriptors,TEXT,FRAGMENT,SRC,OPAQUE}=require("./ucs-auto-analysis.cjs");
const VOID=new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr"]);
function ensure(v,m){if(!v)throw Error(m);}
const attrNames=Object.fromEntries(Object.entries(nativeAttrs).map(([k,v])=>[k,k==="className"?"class":k==="tabIndex"?"tabindex":v]));
function decode(text){return text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi,(all,key)=>{const k=key.toLowerCase();if(k.startsWith("#")){const n=k.startsWith("#x")?parseInt(k.slice(2),16):Number(k.slice(1));return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):all;}return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:"\u00a0"}[k]||all;});}
const esc=v=>String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function tokenEnd(source,start){let quote="";for(let i=start+1;i<source.length;i++){const ch=source[i];if(quote){if(ch===quote)quote="";}else if(ch==="'"||ch==='"')quote=ch;else if(ch===">")return i+1;}throw Error("Unclosed HTML tag");}
function parseAttrs(source,start,end,tag){
 const list=[],raw=source.slice(start,end),head=raw.match(/^<[A-Za-z][A-Za-z0-9:-]*/);ensure(head,"Invalid HTML tag");
 let i=head[0].length;const re=/\s+([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/y;
 while(i<raw.length){if(/^\s*\/?>$/.test(raw.slice(i)))break;re.lastIndex=i;const m=re.exec(raw);ensure(m,"Unsupported HTML attribute syntax");i=re.lastIndex;const original=m[1],name=original.toLowerCase(),value=m[2]??m[3]??m[4];ensure(!/^on[a-z]/i.test(name),"Inline event handlers require a dynamic HTML adapter");ensure(!["src","href","action","formaction"].includes(name)||!/^javascript:/i.test((value||"").trim()),"Executable URL unsupported");const field=Object.keys(attrNames).find(k=>attrNames[k].toLowerCase()===name);let decoded=value===undefined?true:decode(value);if(field==="disabled")decoded=true;if(field==="tabIndex")decoded=Number(decoded);list.push({field,original,start:start+m.index,end:start+i,value:decoded,raw:m[0]});}
 return list;
}
function parseBody(source,file,manifest){
 ensure(!/<script\b/i.test(source),"Scripted HTML requires a dynamic adapter");
 const body=/<body\b/i.exec(source);ensure(body,"Explicit body required");const endBody=/<\/body\s*>/i.exec(source);ensure(endBody&&endBody.index>body.index,"Explicit closing body required");
 const descriptors=new Map(manifest.components.map(c=>[c.key,c])),maps={},nodes=[],stack=[];let rootId=null,offset=body.index,count=0;
 function add(kind,componentKey,props,start,end,extra={}){
  ensure(++count<=2000,"HTML composition exceeds source limit");const parent=stack.at(-1),id=uuid(file+":"+(parent?parent.id+"."+parent.children.length:"root"));
  const d=descriptors.get(componentKey),n={id,componentKey,componentRevision:d.revision,props,slots:d.slots.length?{body:[]}:{}};
  nodes.push(n);const m={id,kind,start,end,raw:source.slice(start,end),children:[],...extra};maps[id]=m;
  if(parent){parent.children.push(id);const pn=nodes.find(x=>x.id===parent.id);ensure(pn.slots.body,"Void element cannot contain children");pn.slots.body.push(id);}else{ensure(rootId===null,"Multiple HTML roots");rootId=id;}
  return m;
 }
 while(offset<endBody.index+endBody[0].length){
  if(source.startsWith("<!--",offset)){const close=source.indexOf("-->",offset+4);ensure(close>=0,"Unclosed HTML comment");add("opaque",OPAQUE,{caption:"HTML comment"},offset,close+3,{dynamic:true});offset=close+3;continue;}
  if(source[offset]==="<"){
   const finish=tokenEnd(source,offset),raw=source.slice(offset,finish),closing=/^<\/([a-zA-Z][\w:-]*)\s*>$/.exec(raw);
   if(closing){const current=stack.pop();ensure(current&&current.tag===closing[1].toLowerCase(),"Implicit or unbalanced HTML closing tags are not editable");current.closingStart=offset;current.end=finish;current.raw=source.slice(current.start,finish);offset=finish;continue;}
   const opening=/^<([a-zA-Z][\w:-]*)/.exec(raw);ensure(opening,"Unsupported markup inside body");const tag=opening[1].toLowerCase(),known=nativeNames.includes(tag),componentKey=known?LIB+".native-"+tag:OPAQUE,attrs=parseAttrs(source,offset,finish,tag),props=known?{}:{caption:tag};
   for(const a of attrs){const d=descriptors.get(componentKey).props.find(p=>p.name===a.field);if(d&&typeof a.value===d.type)props[a.field]=a.value;}
   const m=add("element",componentKey,props,offset,finish,{tag,attrs,openingEnd:finish,closingStart:finish,dynamic:!known});
   if(tag==="style"){const close=/<\/style\s*>/ig;close.lastIndex=finish;const match=close.exec(source);ensure(match,"Unclosed style element");m.kind="opaque";m.end=close.lastIndex;m.raw=source.slice(offset,m.end);offset=m.end;continue;}
   if(!VOID.has(tag)){ensure(!/\/>$/.test(raw),"Self-closing non-void HTML unsupported");stack.push(m);}offset=finish;continue;
  }
  const next=source.indexOf("<",offset),finish=next<0?endBody.index:next,raw=source.slice(offset,finish);ensure(finish>offset,"Invalid HTML text");if(raw.trim())add("text",TEXT,{text:decode(raw)},offset,finish);offset=finish;
 }
 ensure(!stack.length&&rootId,"Unbalanced HTML body");
 const composition=validateComposition(manifest,{format:"architect-project-composition-v1",projectId:manifest.projectId,libraryId:LIB,libraryRevision:manifest.revision,rootId,nodes});
 return {rootId,composition,maps,start:maps[rootId].start,end:maps[rootId].end};
}
function inspectHtml({root,files,projectId}){
 const names=files.map(f=>typeof f==="string"?f:f.path),pages=names.filter(f=>/\.html?$/i.test(f)&&!/(^|\/)(test|tests|fixtures|node_modules)(\/|$)/.test(f)).slice(0,64),styles=names.filter(f=>/\.css$/i.test(f)).sort();
 ensure(pages.length,"No supported React/Vite or static HTML source found");
 const sources=pages.map(file=>({file,source:fs.readFileSync(path.join(root,file),"utf8")})),inline=new Set();
 for(const {source} of sources)for(const m of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi))inline.add(hash(m[1]));
 const revision=hash(JSON.stringify({framework:"static-html",styles:styles.map(f=>[f,hash(fs.readFileSync(path.join(root,f)))]),inline:[...inline].sort(),adapter:1}));
 const manifest=validateManifest({format:"architect-project-library-v1",projectId,libraryId:LIB,revision,components:nativeDescriptors(revision)},projectId),routes=[],diagnostics=[];
 for(const {file,source} of sources)try{
  const result=parseBody(source,file,manifest),marker=source.match(/<!-- UCS-SCREEN: (\{[^\r\n]+?\}) -->/),decl=marker?JSON.parse(marker[1]):null;
  const routeKey=decl&&/^[a-z][a-z0-9._-]{0,127}$/.test(decl.key)?decl.key:"html-"+hash(file).slice(0,20);
  const title=decode(source.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]?.trim()||path.posix.basename(file)).slice(0,64);
  routes.push({...result,key:routeKey,label:title,revision:hash(hash(source)+revision+routeKey),sourceHash:hash(source),path:file,scenario:{width:1320,height:850,theme:"light"},html:true,head:source.match(/<head\b[^>]*>[\s\S]*?<\/head\s*>/i)?.[0]||"<head><meta charset=\"utf-8\"></head>"});
 }catch(e){diagnostics.push(file+": "+e.message);}
 ensure(routes.length,"No supported balanced static HTML page: "+diagnostics.slice(0,3).join("; "));
 return {manifest,routes,diagnostics,framework:"static-html",styles,themeClass:"",components:[],sourceFiles:names.length};
}
function attribute(field,value){const name=attrNames[field]||field;if(typeof value==="boolean")return value?" "+name:"";return " "+name+'="'+esc(value)+'"';}
function htmlTree(manifest,raw,{instrument=false,route,source}={}){
 const graph=validateComposition(manifest,raw),nodes=new Map(graph.nodes.map(n=>[n.id,n])),baseline=route?new Map(route.composition.nodes.map(n=>[n.id,n])):new Map(),maps=route?.maps||{},eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 if(route){ensure(graph.rootId===route.rootId&&hash(source)===route.sourceHash,"HTML source changed");const parents=g=>new Map(g.nodes.flatMap(n=>Object.values(n.slots).flat().map(c=>[c,n.id]))),a=parents(route.composition),b=parents(graph);for(const [id,m] of Object.entries(maps))if(m.dynamic)ensure(nodes.has(id)&&a.get(id)===b.get(id),"Opaque HTML must remain in its original parent");}
 function render(id){
  const n=nodes.get(id),m=maps[id],old=baseline.get(id),children=n.slots.body||[];
  if(m)ensure(old.componentKey===n.componentKey,"HTML source component identity cannot change");
  if(n.componentKey===TEXT)return m&&eq(n.props,old.props)?m.raw:esc(n.props.text||"");
  if(n.componentKey===FRAGMENT)return children.map(render).join("");
  if(!m){ensure(n.componentKey!==OPAQUE&&n.componentKey!==SRC,"Cannot create opaque HTML");const tag=n.componentKey.slice((LIB+".native-").length);ensure(nativeNames.includes(tag),"Unsupported HTML element");const attrs=Object.entries(n.props).map(([k,v])=>attribute(k,v)).join("")+(instrument?attribute("data-external-node",id):"");return "<"+tag+attrs+">"+(VOID.has(tag)?"":children.map(render).join("")+"</"+tag+">");}
  if(m.kind==="opaque"){ensure(eq(n.props,old.props)&&eq(children,m.children),"Opaque HTML is read-only");return m.raw;}
  if(n.componentKey===OPAQUE)ensure(eq(n.props,old.props),"Opaque HTML properties are read-only");
  const original=source.slice(m.start,m.openingEnd),changes=[];let opening=original;
  for(const field of new Set([...Object.keys(n.props),...Object.keys(old.props)])){if(field==="caption"||eq(n.props[field],old.props[field]))continue;const a=m.attrs.find(a=>a.field===field),value=n.props[field]===undefined?"":attribute(field,n.props[field]);if(a)changes.push({start:a.start-m.start,end:a.end-m.start,value});else if(value){const at=original.lastIndexOf(original.endsWith("/>")?"/>":">");changes.push({start:at,end:at,value});}}
  if(instrument){const at=original.lastIndexOf(original.endsWith("/>")?"/>":">");changes.push({start:at,end:at,value:attribute("data-external-node",id)});}
  for(const c of changes.sort((a,b)=>b.start-a.start))opening=opening.slice(0,c.start)+c.value+opening.slice(c.end);
  if(VOID.has(m.tag))return opening;
  let body;if(eq(children,m.children)){body=source.slice(m.openingEnd,m.closingStart);for(const child of [...children].sort((a,b)=>maps[b].start-maps[a].start)){const cm=maps[child];body=body.slice(0,cm.start-m.openingEnd)+render(child)+body.slice(cm.end-m.openingEnd);}}else body=children.map(render).join("\n");
  return opening+body+source.slice(m.closingStart,m.end);
 }
 return render(graph.rootId);
}
function patchHtml(route,manifest,raw,source,opts={}){return source.slice(0,route.start)+htmlTree(manifest,raw,{...opts,route,source})+source.slice(route.end);}
function newHtmlSource(analysis,input,{instrument=false}={}){
 ensure(/^[a-z][a-z0-9._-]{0,127}$/.test(input.key)&&typeof input.label==="string"&&input.label.trim()&&input.label.length<=64,"Invalid HTML route identity");
 const original=analysis.routes[0],dir=path.posix.dirname(original.path),file=(dir==="."?"":dir+"/")+input.key+".html",graph=validateComposition(analysis.manifest,input.composition);
 let head=original.head;if(/<title\b/i.test(head))head=head.replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/i,"<title>"+esc(input.label)+"</title>");else head=head.replace(/<\/head\s*>/i,"<title>"+esc(input.label)+"</title></head>");
 let body=htmlTree(analysis.manifest,graph,{instrument});if(graph.nodes.find(n=>n.id===graph.rootId).componentKey!==LIB+".native-body")body="<body>"+body+"</body>";
 const source='<!doctype html>\n<!-- UCS-SCREEN: '+JSON.stringify({key:input.key}).replace(/</g,"\\u003c")+' -->\n<html lang="en">'+head+body+"</html>\n";
 return {path:file,after:source,before:"",sourceHash:null};
}
module.exports={inspectHtml,patchHtml,newHtmlSource};
