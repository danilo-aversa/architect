"use strict";
// This process runs only after local developer execution consent. It reads a
// staged copy; no project config, npm scripts or code run during discovery.
const fs=require("node:fs"),path=require("node:path"),{createRequire}=require("node:module"),{pathToFileURL}=require("node:url"),{createHash}=require("node:crypto");
const hash=v=>createHash("sha256").update(typeof v==="string"||Buffer.isBuffer(v)?v:JSON.stringify(v)).digest("hex");
const slash=p=>p.split(path.sep).join("/"),key=s=>s.toLowerCase().replace(/[^a-z0-9]+/g,".").replace(/^\.+|\.+$/g,"").slice(0,100);
const ensure=(v,m)=>{if(!v)throw Error(m);};
const literal=v=>JSON.stringify(v).replace(/</g,"\\u003c");
const read=(root,p)=>fs.readFileSync(path.join(root,p),"utf8");
const inside=(root,p)=>{const r=path.relative(root,p);return r&&!r.startsWith(".."+path.sep)&&r!==".."&&!path.isAbsolute(r);};
function stableId(v){const h=hash(v).slice(0,32);return h.slice(0,8)+"-"+h.slice(8,12)+"-4"+h.slice(13,16)+"-8"+h.slice(17,20)+"-"+h.slice(20);}
function discover(cfg){
 const {root,projectId,files}=cfg,req=createRequire(path.join(root,"package.json")),ts=req("typescript"),pkg=JSON.parse(read(root,"package.json"));
 ensure(pkg.dependencies?.react||pkg.devDependencies?.react,"React project required");
 const fileSet=new Set(files),sources=files.filter(p=>/\.[cm]?[jt]sx?$/.test(p)&&!/(?:^|\/)(?:tests?|__tests__|scripts|node_modules)(?:\/|$)|\.(?:test|spec)\./i.test(p));
 const config=ts.findConfigFile(root,ts.sys.fileExists,"tsconfig.json");
 let opts={jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,allowJs:true,skipLibCheck:true};
 if(config){const parsed=ts.readConfigFile(config,ts.sys.readFile);if(!parsed.error)opts={...opts,...ts.parseJsonConfigFileContent(parsed.config,ts.sys,root).options,noEmit:true};}
 const program=ts.createProgram(sources.map(p=>path.join(root,p)),opts),checker=program.getTypeChecker();
 const sfList=program.getSourceFiles().filter(sf=>inside(root,sf.fileName)&&fileSet.has(slash(path.relative(root,sf.fileName))));
 const relative=sf=>slash(path.relative(root,sf.fileName)),walk=(n,fn)=>{fn(n);ts.forEachChild(n,c=>walk(c,fn));};
 const entries={},components=[],skipped=[],seen=new Set();
 const actual=s=>s.flags&ts.SymbolFlags.Alias?checker.getAliasedSymbol(s):s;
 const exportsOf=sf=>{const m=checker.getSymbolAtLocation(sf);return m?checker.getExportsOfModule(m):[];};
 function getFn(sym){const decl=sym.valueDeclaration||sym.declarations?.[0];if(!decl)return null;let n=ts.isVariableDeclaration(decl)?decl.initializer:decl;if(n&&ts.isCallExpression(n)&&/^(memo|forwardRef)$/.test(n.expression.getText().split(".").at(-1)))n=n.arguments[0];return n&&(ts.isFunctionDeclaration(n)||ts.isFunctionExpression(n)||ts.isArrowFunction(n))?n:null;}
 function isVisual(fn){let found=false;walk(fn,n=>{if(ts.isJsxElement(n)||ts.isJsxSelfClosingElement(n)||ts.isJsxFragment(n))found=true;});return found;}
 function primitive(type){
  const values=type.isUnion()?type.types.filter(t=>!(t.flags&(ts.TypeFlags.Undefined|ts.TypeFlags.Null))):[type];
  if(values.length&&values.every(t=>t.isStringLiteral())){const options=[...new Set(values.map(t=>t.value))];return options.length<=128?{type:"enum",options}:null;}
  if(values.length&&values.every(t=>t.flags&(ts.TypeFlags.Boolean|ts.TypeFlags.BooleanLiteral)))return {type:"boolean"};
  if(values.length&&values.every(t=>t.flags&(ts.TypeFlags.String|ts.TypeFlags.StringLiteral)))return {type:"string"};
  if(values.length&&values.every(t=>t.flags&(ts.TypeFlags.Number|ts.TypeFlags.NumberLiteral)))return {type:"number"};
  return null;
 }
 function simpleDefault(n){if(!n)return undefined;if(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n))return n.text;if(ts.isNumericLiteral(n))return Number(n.text);if(n.kind===ts.SyntaxKind.TrueKeyword)return true;if(n.kind===ts.SyntaxKind.FalseKeyword)return false;return undefined;}
 function contract(fn,name){
  const signature=checker.getSignatureFromDeclaration(fn),param=signature?.parameters[0],decl=fn.parameters[0],type=param&&checker.getTypeOfSymbolAtLocation(param,decl||fn),bindings=new Map();
  if(decl&&ts.isObjectBindingPattern(decl.name))for(const e of decl.name.elements)if(!e.dotDotDotToken&&ts.isIdentifier(e.name))bindings.set((e.propertyName||e.name).getText(),simpleDefault(e.initializer));
  const props=[],callbacks=[],slots=[],common=new Set(["children","disabled","className","title","type","value","placeholder","onClick","onChange","checked","id","role"]);
  for(const s of type?checker.getPropertiesOfType(type):[]){
   const n=s.name;if(!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(n)||["ref","key","constructor","prototype"].includes(n))continue;
   const own=s.declarations?.some(d=>inside(root,d.getSourceFile().fileName)&&!relative(d.getSourceFile()).startsWith("node_modules/"));
   if(!bindings.has(n)&&!own&&!common.has(n))continue;
   const t=checker.getTypeOfSymbolAtLocation(s,s.valueDeclaration||s.declarations?.[0]||fn),required=!(s.flags&ts.SymbolFlags.Optional)&&bindings.get(n)===undefined;
   if(n==="children"){slots.push({name:"body",min:0,max:200,accepts:[]});props.push({name:"childrenText",type:"string",required:false,default:name});continue;}
   if(checker.getNonNullableType(t).getCallSignatures().length&&/^on[A-Z]/.test(n)){callbacks.push({name:n,event:n==="onClick"?"activate":null});continue;}
   const d=primitive(t);if(!d){if(required)return {reason:"Required complex property "+n};continue;}
   let v=bindings.get(n);if(v===undefined&&required)v=d.type==="enum"?d.options[0]:d.type==="boolean"?false:d.type==="number"?0:name;
   props.push({name:n,...d,required,...(v!==undefined&&(d.type!=="enum"||d.options.includes(v))?{default:v}:{})});
  }
  return {props:props.slice(0,64),slots,callbacks,events:callbacks.filter(x=>x.event).slice(0,1).map(x=>({name:x.event,payload:"none"}))};
 }
 const uiSources=sfList.filter(sf=>/(?:^|\/)(?:ui|components?|design-system)(?:\/|$)/i.test(relative(sf)));const ordered=(uiSources.length?uiSources:sfList.filter(sf=>/\.[jt]sx$/.test(relative(sf))&&!/(?:main|entry|router)\.[jt]sx?$/.test(relative(sf)))).sort((a,b)=>Number(/\/index\.[jt]sx?$/.test(relative(b)))-Number(/\/index\.[jt]sx?$/.test(relative(a)))||relative(a).localeCompare(relative(b)));
 for(const sf of ordered){for(const e of exportsOf(sf)){
  const sym=actual(e),fn=getFn(sym),n=e.name==="default"?sym.name:e.name;
  if(!/^[A-Z][A-Za-z0-9_]*$/.test(n)||!fn||!isVisual(fn)||seen.has(sym))continue;
  const f=relative(fn.getSourceFile());if(!fileSet.has(f))continue;seen.add(sym);
  const c=contract(fn,n);if(c.reason){skipped.push({name:n,path:f,reason:c.reason});continue;}
  const id="auto.react."+key(f.replace(/\.[^.]+$/,"")+"."+n);if(entries[id])continue;
  components.push({key:id,label:n,revision:hash(read(root,f)),props:c.props,slots:c.slots,events:c.events});
  entries[id]={file:relative(sf),exportName:e.name,callbacks:c.callbacks,definition:f};
  if(components.length>=160)break;
 }if(components.length>=160)break;}
 let application=null;
 for(const sf of sfList.filter(sf=>/(?:main|entry|index)\.[jt]sx?$/.test(relative(sf))))walk(sf,n=>{if(application||!ts.isCallExpression(n)||!ts.isPropertyAccessExpression(n.expression)||n.expression.name.text!=="render")return;const arg=n.arguments[0];if(!arg||!(ts.isJsxSelfClosingElement(arg)||ts.isJsxElement(arg)))return;const tag=ts.isJsxElement(arg)?arg.openingElement.tagName:arg.tagName,sym=checker.getSymbolAtLocation(tag);if(!sym)return;const fn=getFn(actual(sym));if(!fn||!isVisual(fn))return;const file=relative(fn.getSourceFile()),exp=exportsOf(fn.getSourceFile()).find(e=>actual(e)===actual(sym));if(exp&&fileSet.has(file))application={file,exportName:exp.name,entry:relative(sf),entryTag:tag.getText(),renameStart:fn.name?.getStart(fn.getSourceFile()),renameEnd:fn.name?.end};});
 const routeNames=new Set(),associations=new Map();
 for(const sf of sfList.filter(sf=>/(?:router|route|app)\.[jt]sx?$/i.test(relative(sf))))walk(sf,n=>{if(ts.isStringLiteral(n)&&/^#\/[a-z][a-z0-9-]{0,35}$/.test(n.text))routeNames.add(n.text);});
 for(const sf of sfList){
  const aliases=new Map();
  walk(sf,n=>{if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer&&ts.isBinaryExpression(n.initializer)&&n.initializer.operatorToken.kind===ts.SyntaxKind.EqualsEqualsEqualsToken&&ts.isStringLiteral(n.initializer.right)&&/\.page$/.test(n.initializer.left.getText()))aliases.set(n.name.text,n.initializer.right.text);});
  walk(sf,n=>{if(!ts.isConditionalExpression(n)||!ts.isIdentifier(n.condition)||!aliases.has(n.condition.text))return;const child=n.whenTrue,tag=ts.isJsxElement(child)?child.openingElement.tagName:ts.isJsxSelfClosingElement(child)?child.tagName:null;if(!tag)return;const sym=checker.getSymbolAtLocation(tag);if(!sym)return;const fn=getFn(actual(sym));if(fn&&isVisual(fn))associations.set("#/"+aliases.get(n.condition.text),fn);});
 }
 const routeEntries=[],routeDefs=[];
 const generated=application?readGenerated(read(root,application.file)):null;
 for(const r of generated?.routes||[])routeNames.delete("#/"+r.key);
 function anchors(fn){
  if(!fn)return [];const sf=fn.getSourceFile(),file=relative(sf),list=[],seen=new Map();
  const isElement=n=>ts.isJsxElement(n)||ts.isJsxSelfClosingElement(n),tag=n=>ts.isJsxElement(n)?n.openingElement.tagName.getText(sf):ts.isJsxSelfClosingElement(n)?n.tagName.getText(sf):"";
  function identity(node,kind,field=""){const parts=[kind,field];for(let n=node;n&&n!==fn;n=n.parent){if(isElement(n)){const t=tag(n),parent=n.parent,siblings=parent&&(ts.isJsxElement(parent)||ts.isJsxFragment(parent))?parent.children.filter(c=>isElement(c)&&tag(c)===t):[];parts.push(t+":"+Math.max(0,siblings.indexOf(n)));}else if(ts.isConditionalExpression(n))parts.push("conditional:"+hash(n.condition.getText(sf)).slice(0,10));}return kind+"_"+hash(parts).slice(0,12);}
  function add(kind,node,value,extra={}){if(list.length>=256)return;const base=identity(node,kind,extra.field||""),count=seen.get(base)||0;seen.set(base,count+1);list.push({name:base+(count?"_"+count:""),kind,file,start:node.getStart(sf),end:node.end,value,...extra});}
  walk(fn,n=>{
   if(ts.isJsxText(n)){const raw=n.getFullText(sf),v=raw.trim();if(v&&v.length<=256&&!/[\r\n]/.test(v))add("text",n,v,{start:n.pos,end:n.end});}
   if(ts.isJsxExpression(n)&&n.expression&&ts.isStringLiteral(n.expression)&&!ts.isJsxAttribute(n.parent)&&n.expression.text.length<=256)add("text",n,n.expression.text);
   if(ts.isJsxAttribute(n)&&n.initializer&&["label","title","placeholder","aria-label","alt","className","variant"].includes(n.name.getText())){const v=ts.isStringLiteral(n.initializer)?n.initializer:ts.isJsxExpression(n.initializer)&&n.initializer.expression&&ts.isStringLiteral(n.initializer.expression)?n.initializer.expression:null;if(v&&v.text.length<=256){const field=n.name.getText(),opening=n.parent.parent,sym=checker.getSymbolAtLocation(opening.tagName),target=sym&&getFn(actual(sym)),d=target&&contract(target,opening.tagName.getText()).props?.find(p=>p.name===field);add(field==="variant"||field==="className"?"property":"label",n.initializer,v.text,{field,...(d?.type==="enum"?{options:d.options}:{})});}}
  });
  let reorder=null;walk(fn,n=>{if(reorder||!ts.isJsxElement(n))return;const siblings=n.children.filter(c=>!(ts.isJsxText(c)&&!c.getFullText(sf).trim()));for(let i=0;i+1<siblings.length;i++){const a=siblings[i],b=siblings[i+1];if(!(ts.isJsxElement(a)&&ts.isJsxElement(b))||tag(a)===tag(b))continue;const start=a.getStart(sf),end=b.end,between=sf.text.slice(a.end,b.getStart(sf));if(!/^\s*$/.test(between)||end-start>30000)continue;reorder={name:identity(n,"order",[tag(a),tag(b)].sort().join(":")),kind:"order",file,start,end,firstEnd:a.end,secondStart:b.getStart(sf),value:"original"};break;}});
  const result=list.sort((a,b)=>a.name.localeCompare(b.name)).slice(0,reorder?63:64);if(reorder)result.push(reorder);return result.sort((a,b)=>a.name.localeCompare(b.name));
 }
 if(application)for(const route of [...routeNames].sort().slice(0,24)){
  const target=associations.get(route),a=anchors(target),id="auto.react.screen."+key(route);
  const desc={key:id,revision:hash([application.file,route,a.map(x=>[x.name,x.kind,x.options])]),label:"Screen "+route.slice(2)+(a.length?"":" · preview only"),props:a.map(x=>x.kind==="order"?{name:x.name,type:"enum",required:true,options:["original","reversed"],default:"original"}:x.options?{name:x.name,type:"enum",required:true,options:x.options,default:x.options[0]}:{name:x.name,type:"string",required:true,default:""}),slots:[],events:[]};
  const sourceFile=target?relative(target.getSourceFile()):application.file,sourceHash=hash(read(root,sourceFile));
  routeDefs.push(desc);routeEntries.push({key:key(route),label:desc.label,componentKey:id,hashRoute:route,anchors:a,sourceHash,editable:a.length>0,sourceFile});
 }
 const css=files.filter(f=>/(?:^|\/)(?:ui|components?|styles?|app|src)(?:\/|$)/i.test(f)&&/(?:^|\/)(?:styles?|root|index|global|theme)\.css$/i.test(f)).slice(0,16);
 let wrapperClass="";for(const f of css){const matches=[...read(root,f).matchAll(/\.([a-zA-Z_][\w-]*)\s*\[\s*data-theme\s*=/g)];if(matches.length){wrapperClass=matches[0][1];break;}}
 ensure(components.length||routeEntries.length,"No supported exported UI components or screen routes found");
 const libraryId="auto.react",all=[...components,...routeDefs],revision=hash([all.map(c=>[c.key,c.revision,c.props,c.slots,c.events]),css.map(f=>[f,hash(read(root,f))]),files.filter(f=>/^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|package\.json|tsconfig\.json)$/.test(f)).map(f=>[f,hash(read(root,f))])]);
 const manifest={format:"architect-project-library-v1",projectId,libraryId,revision,components:all};
 const routes=routeEntries.map(r=>{const c=all.find(c=>c.key===r.componentKey),rootId=stableId(projectId+":"+r.key);const composition={format:"architect-project-composition-v1",projectId,libraryId,libraryRevision:revision,rootId,nodes:[{id:rootId,componentKey:c.key,componentRevision:c.revision,props:Object.fromEntries(r.anchors.map(a=>[a.name,a.value])),slots:{}}]};return {...r,revision:hash([r.sourceHash,r.key]),composition,scenario:{width:1320,height:850,theme:"light"}};});
 let themeKey="";for(const sf of sfList)walk(sf,n=>{if(themeKey||!ts.isVariableDeclaration(n)||!ts.isIdentifier(n.name)||!/^THEME(?:_KEY|Key)$/i.test(n.name.text)||!n.initializer||!ts.isStringLiteral(n.initializer))return;if(n.initializer.text.length<=128&&/theme/i.test(n.initializer.text))themeKey=n.initializer.text;});
 const result={manifest,entries,routes,application,css,wrapperClass,themeKey,skipped,aliases:opts.paths||{},baseUrl:opts.baseUrl?slash(path.relative(root,opts.baseUrl)):""};
 if(generated){const original=read(root,application.file),block=generateBlock(result,generated.routes,generated.originalName,generated.exportName);ensure(original.slice(generated.start)===block,"Generated route source changed outside the canonical editor");for(const item of generated.routes){const composition={...item.composition,projectId,libraryRevision:revision};ensure(composition.nodes.every(n=>all.some(c=>c.key===n.componentKey&&c.revision===n.componentRevision)),"Generated route library revision unavailable");routes.push({key:item.key,label:item.label,hashRoute:"#/"+item.key,componentKey:composition.nodes[0].componentKey,sourceFile:application.file,sourceHash:hash(original),editable:true,generated:true,revision:hash([hash(original),item.key]),composition,scenario:item.scenario});}}
 return result;
}
const BEGIN="\n/* ARCHITECT-UCS-ROUTES-V1:";
function readGenerated(source){const start=source.indexOf(BEGIN);if(start<0)return null;ensure(source.indexOf(BEGIN,start+BEGIN.length)<0,"Multiple generated route blocks");const end=source.indexOf(" */",start+BEGIN.length);ensure(end>start,"Invalid generated route block");const raw=source.slice(start+BEGIN.length,end),data=JSON.parse(Buffer.from(raw,"base64").toString("utf8"));ensure(data&&Array.isArray(data.routes)&&data.routes.length<=32&&/^[A-Za-z_$][\w$]*$/.test(data.originalName)&&/^[A-Za-z_$][\w$]*$/.test(data.exportName),"Invalid generated route metadata");return {...data,start};}
function generateBlock(discovery,routes,originalName,exportName){
 const app=discovery.application;ensure(app,"No application root");const from=path.posix.dirname(app.file),used=new Set(routes.flatMap(r=>r.composition.nodes.map(n=>n.componentKey))),imports=['import * as ArchitectUcsReact from "react";'],aliases={};
 function relative(f){const p=path.posix.relative(from,f).replace(/\.[cm]?[jt]sx?$/,"");return p.startsWith(".")?p:"./"+p;}
 for(const id of [...used].sort()){const e=discovery.entries[id];ensure(e,"A new screen must use actual project library components, not an opaque route");const alias="ArchitectUcsComponent"+Object.keys(aliases).length;aliases[id]={alias,callbacks:e.callbacks};imports.push("import * as "+alias+" from "+literal(relative(e.file))+";");}
 // The original application imports its own global styles; do not reorder them.
 function jsx(composition,id){const n=composition.nodes.find(n=>n.id===id),d=aliases[n.componentKey];ensure(d,"Unknown generated component");const props={...n.props},text=props.childrenText;delete props.childrenText;const children=(n.slots.body||[]).map(c=>jsx(composition,c));const cb=d.callbacks.map(c=>literal(c.name)+":()=>{}");const expr="ArchitectUcsReact.createElement("+d.alias+"["+literal(discovery.entries[n.componentKey].exportName)+"],{..."+literal(props)+" as const"+(cb.length?","+cb.join(","):"")+"}"+(children.length?","+children.join(","):text!==undefined?","+literal(text):"")+")";return expr;}
 const views=routes.map((r,i)=>"function ArchitectUcsView"+i+"(){return ArchitectUcsReact.createElement('div',{className:"+literal(discovery.wrapperClass)+",'data-theme':"+literal(r.scenario.theme)+",'data-app-theme':"+literal(r.scenario.theme)+"},"+jsx(r.composition,r.composition.rootId)+");}");
 const meta=Buffer.from(JSON.stringify({routes,originalName,exportName}),"utf8").toString("base64");
 return BEGIN+meta+" */\n"+imports.join("\n")+"\n"+views.join("\n")+"\nexport function "+exportName+"(){const hash=ArchitectUcsReact.useSyncExternalStore(cb=>{window.addEventListener('hashchange',cb);return()=>window.removeEventListener('hashchange',cb)},()=>location.hash,()=>\"\");"+routes.map((r,i)=>"if(hash==="+literal("#/"+r.key)+")return <ArchitectUcsView"+i+"/>;").join("")+"return <"+originalName+"/>;}\n";
}
function generatedPatch(root,discovery,input,create=true){
 const app=discovery.application;ensure(app&&/^[A-Za-z_$][\w$]*$/.test(app.exportName)&&app.exportName!=="default","Automatic new routes require a named application export");ensure(/^[a-z][a-z0-9-]{0,35}$/.test(input.key),"New hash route must use lowercase letters, digits or hyphens");
 const original=read(root,app.file),old=readGenerated(original),routes=old?.routes||[];ensure(create?!discovery.routes.some(r=>r.key===input.key):routes.some(r=>r.key===input.key),"Project route already exists or is not generated");
 const item={key:input.key,label:input.label,composition:input.composition,scenario:input.scenario};let prefix,originalName,exportName=app.exportName;
 if(old){ensure(original.slice(old.start)===generateBlock(discovery,old.routes,old.originalName,old.exportName),"Generated route source changed");prefix=original.slice(0,old.start);originalName=old.originalName;exportName=old.exportName;}
 else{ensure(Number.isInteger(app.renameStart)&&Number.isInteger(app.renameEnd)&&original.slice(app.renameStart,app.renameEnd)===app.exportName&&!original.includes("ArchitectUcsOriginalApp"),"Application export cannot be wrapped safely");const rest=original.slice(0,app.renameStart)+original.slice(app.renameEnd);ensure(!new RegExp("\\b"+app.exportName+"\\b").test(rest),"Application root has other references; explicit adapter required");originalName="ArchitectUcsOriginalApp";prefix=original.slice(0,app.renameStart)+originalName+original.slice(app.renameEnd);}
 const next=create?[...routes,item]:routes.map(r=>r.key===item.key?item:r);ensure(next.length<=32,"Too many generated project screens");
 return [{path:app.file,hash:hash(original),before:original,after:prefix+generateBlock(discovery,next,originalName,exportName)}];
}
function patches(root,discovery,route,composition){
 if(route?.generated)return generatedPatch(root,discovery,{key:route.key,label:route.label,composition,scenario:route.scenario},false);
 ensure(route&&route.editable,"This screen has no supported editable source mapping");
 const n=composition.nodes[0];ensure(composition.nodes.length===1&&n.componentKey===route.componentKey,"Opaque route root cannot be structurally replaced");
 const files=new Map();for(const a of route.anchors)if(n.props[a.name]!==a.value){if(!files.has(a.file))files.set(a.file,[]);files.get(a.file).push(a);}
 return [...files].map(([file,changes])=>{
  const original=read(root,file);ensure(hash(original)===route.sourceHash,"Source revision changed; rediscover before applying");
  const order=changes.filter(a=>a.kind==="order"),text=changes.filter(a=>a.kind!=="order"),edits=text.map(a=>({start:a.start,end:a.end,value:"{"+literal(n.props[a.name])+"}"}));
  for(const a of order){ensure(n.props[a.name]==="reversed","Unsupported sibling order");const part=(start,end)=>{let v=original.slice(start,end);for(const e of edits.filter(e=>e.start>=start&&e.end<=end).sort((a,b)=>b.start-a.start))v=v.slice(0,e.start-start)+e.value+v.slice(e.end-start);return v;};const replacement=part(a.secondStart,a.end)+original.slice(a.firstEnd,a.secondStart)+part(a.start,a.firstEnd);for(let i=edits.length-1;i>=0;i--)if(edits[i].start>=a.start&&edits[i].end<=a.end)edits.splice(i,1);edits.push({start:a.start,end:a.end,value:replacement});}
  let modified=original;for(const e of edits.sort((a,b)=>b.start-a.start))modified=modified.slice(0,e.start)+e.value+modified.slice(e.end);
  return {path:file,hash:hash(original),before:original,after:modified};
 });
}
async function build(cfg){
 const {root,discovery,composition,scenario,out,routeKey,newRoute}=cfg,req=createRequire(path.join(root,"package.json")),vite=await import(pathToFileURL(req.resolve("vite")).href);
 const route=routeKey?discovery.routes.find(r=>r.key===routeKey):discovery.routes.find(r=>r.generated?r.composition.rootId===composition?.rootId:r.componentKey===composition?.nodes?.[0]?.componentKey);
 const entry=path.join(root,".architect-ucs-entry.tsx"),html=path.join(root,".architect-ucs-preview.html"),imports=['import React from "react";','import {createRoot} from "react-dom/client";'];
 let body,overrides=[];
 if(route||newRoute){ensure(discovery.application,"Missing application entry");imports.push("import * as Application from "+literal("./"+discovery.application.file)+";");if(newRoute)overrides=generatedPatch(root,discovery,newRoute,true);else if(composition&&route.editable)overrides=patches(root,discovery,route,composition);body=(discovery.themeKey?"try{localStorage.setItem("+literal(discovery.themeKey)+","+literal(scenario.theme)+")}catch{};":"")+"const App=Application["+literal(discovery.application.exportName)+"];location.hash="+literal(newRoute?"#/"+newRoute.key:route.hashRoute)+";createRoot(document.getElementById('root')).render(React.createElement(App));";}
 else{
  const used=new Set((composition?.nodes||[]).map(n=>n.componentKey)),bindings=[];
  for(const [id,e] of Object.entries(discovery.entries))if(used.has(id)){const alias="C"+bindings.length;imports.push("import * as "+alias+" from "+literal("./"+e.file)+";");bindings.push(literal(id)+":{component:"+alias+"["+literal(e.exportName)+"],callbacks:"+literal(e.callbacks)+"}");}
  for(const f of discovery.css)imports.push("import "+literal("./"+f)+";");
  body="const definitions={"+bindings.join(",")+"},composition="+literal(composition)+",nodes=new Map(composition.nodes.map(n=>[n.id,n]));function render(id){const n=nodes.get(id),d=definitions[n.componentKey];if(!d)throw Error('Unknown component');const props={...n.props};const text=props.childrenText;delete props.childrenText;for(const c of d.callbacks)props[c.name]=()=>{};const children=(n.slots.body||[]).map(render);return React.createElement('span',{key:id,'data-ucs-node':id,style:{display:'contents'}},React.createElement(d.component,props,...(children.length?children:text!==undefined?[text]:[])));}createRoot(document.getElementById('root')).render(React.createElement('div',{className:"+literal(discovery.wrapperClass)+",'data-theme':"+literal(scenario.theme)+",'data-app-theme':"+literal(scenario.theme)+"},render(composition.rootId)));";
 }
 fs.writeFileSync(entry,imports.join("\n")+"\n"+body,{encoding:"utf8",flag:"wx"});fs.writeFileSync(html,'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0"><div id="root"></div><script type="module" src="/.architect-ucs-entry.tsx"></script></body></html>',{encoding:"utf8",flag:"wx"});
 const alias=[];for(const [k,v] of Object.entries(discovery.aliases||{})){if(k.endsWith("/*")&&Array.isArray(v)&&v[0]?.endsWith("/*")){const replacement=path.resolve(root,discovery.baseUrl||"",v[0].slice(0,-2));ensure(inside(root,replacement),"Unsupported source alias outside staged root");alias.push({find:k.slice(0,-2),replacement});}}
 try{await vite.build({root,configFile:false,envFile:false,publicDir:false,base:"./",logLevel:"error",resolve:{alias},plugins:[{name:"ucs-source-overlay",enforce:"pre",transform(code,id){const f=slash(path.relative(root,id.split("?")[0])),p=overrides.find(x=>x.path===f);if(p){ensure(hash(code)===p.hash,"Staged source changed");return p.after;}return null;}}],build:{outDir:out,emptyOutDir:true,minify:false,target:"esnext",rollupOptions:{input:html}}});}
 finally{fs.rmSync(entry,{force:true});fs.rmSync(html,{force:true});}
 return {entry:".architect-ucs-preview.html",route:route?.key||newRoute?.key||null,patches:overrides};
}
function missingImports(cfg){
 const {root,files}=cfg,req=createRequire(path.join(root,"package.json")),ts=req("typescript"),known=new Set(files),result=[],seen=new Set();
 for(const file of files.filter(f=>/\.[cm]?[jt]sx?$/.test(f))){
  const src=read(root,file),imports=ts.preProcessFile(src,true,true).importedFiles;
  for(const item of imports){const spec=item.fileName;if(!/^\.\.?\//.test(spec)||spec.includes("\\")||spec.includes("?")||spec.includes("#"))continue;const base=path.posix.normalize(path.posix.join(path.posix.dirname(file),spec));if(base.startsWith("../")||base.startsWith("/")||base.includes(":"))continue;
   const ext=path.posix.extname(base),candidates=ext?[base,...(/\.[cm]?js$/.test(ext)?[base.slice(0,-ext.length)+".ts",base.slice(0,-ext.length)+".tsx"]:[])]:[base,...[".ts",".tsx",".js",".jsx",".mjs",".cjs",".json",".css"].map(e=>base+e),...["index.ts","index.tsx","index.js","index.jsx"].map(e=>base+"/"+e)];
   if(candidates.some(p=>known.has(p)||fs.existsSync(path.join(root,p))))continue;const k=candidates.join("|");if(!seen.has(k)){seen.add(k);result.push(candidates);}if(result.length>=256)return result;
  }
 }
 return result;
}
async function main(){const config=JSON.parse(fs.readFileSync(process.argv[2],"utf8")),packageFile=path.join(config.root,"package.json"),pkg=fs.existsSync(packageFile)?JSON.parse(fs.readFileSync(packageFile,"utf8")):{};const staticHtml=config.discovery?.kind==="html"||!(pkg.dependencies?.react||pkg.devDependencies?.react),adapter=staticHtml?require("./ucs-auto-html.cjs"):null;let result;if(config.op==="imports")result=missingImports(config);else if(config.op==="discover")result=adapter?adapter.discover(config):discover(config);else if(config.op==="build")result=adapter?await adapter.build(config):await build(config);else if(config.op==="patch")result=adapter?adapter.patches(config.root,config.discovery,config.discovery.routes.find(r=>r.key===config.routeKey),config.composition,config.newRoute):config.newRoute?generatedPatch(config.root,config.discovery,config.newRoute,true):patches(config.root,config.discovery,config.discovery.routes.find(r=>r.key===config.routeKey),config.composition);else throw Error("Unknown acquisition operation");fs.writeFileSync(process.argv[3],JSON.stringify(result),"utf8");}
main().catch(e=>{console.error(e.stack||String(e));process.exitCode=1;});
