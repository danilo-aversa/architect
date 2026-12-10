"use strict";
// Read-only TypeScript/JSX discovery. The compiler parses source and types;
// project build/configuration code is never evaluated by this module.
const fs=require("node:fs"),path=require("node:path"),{createHash}=require("node:crypto");
const {validateManifest,validateComposition}=require("./external-preview.cjs");
const LIB="auto.project",HASH=/^[a-f0-9]{64}$/,MAX_ROUTES=24,MAX_COMPONENTS=240;
const hash=x=>createHash("sha256").update(x).digest("hex");
const key=(kind,name)=>LIB+"."+kind+"-"+hash(name).slice(0,20);
function uuid(value){const s=hash(value);return s.slice(0,8)+"-"+s.slice(8,12)+"-4"+s.slice(13,16)+"-8"+s.slice(17,20)+"-"+s.slice(20,32);}
function fail(message){throw Error(message);}
function pos(root,file){const rel=path.relative(root,file).replace(/\\/g,"/");return rel&&!rel.startsWith("../")&&!path.isAbsolute(rel)?rel:null;}
function typed(name,type,value,options){return {name,type,required:false,...(value!==undefined?{default:value}:{}),...(options?{options}:{})};}
const slot={name:"body",min:0,max:4000,accepts:[]};
const nativeNames=["body","div","section","main","article","aside","header","footer","nav","form","fieldset","legend","label","span","p","h1","h2","h3","h4","h5","h6","strong","em","small","button","a","input","textarea","select","option","ul","ol","li","table","thead","tbody","tr","td","th","img","hr","br","details","summary","figure","figcaption","pre","code"];
const voidTags=new Set(["input","img","hr","br"]);
const nativeAttrs={className:"className",title:"title",ariaLabel:"aria-label",role:"role",id:"id",type:"type",placeholder:"placeholder",value:"value",alt:"alt",href:"href",src:"src",disabled:"disabled",tabIndex:"tabIndex"};
const nativeFields=Object.keys(nativeAttrs).map(n=>typed(n,n==="disabled"?"boolean":n==="tabIndex"?"number":"string"));
const SRC=LIB+".source-expression",OPAQUE=LIB+".source-opaque",FRAGMENT=LIB+".native-fragment",TEXT=LIB+".native-text";
function nativeDescriptors(revision){
 return [...nativeNames.map(tag=>({key:LIB+".native-"+tag,revision,label:"<"+tag+">",props:nativeFields,slots:voidTags.has(tag)?[]:[slot],events:tag==="button"?[{name:"activate",payload:"none"}]:[]})),
 {key:FRAGMENT,revision,label:"Fragment",props:[],slots:[slot],events:[]},{key:TEXT,revision,label:"Text content",props:[typed("text","string","Text")],slots:[],events:[]},
 {key:SRC,revision,label:"Source expression (preserved)",props:[typed("caption","string","Expression")],slots:[slot],events:[]},{key:OPAQUE,revision,label:"Source component (preserved)",props:[typed("caption","string","Component")],slots:[slot],events:[]}];
}
function inspect({root,files,projectId,compilerPath}){
 const ts=require(compilerPath);
 const inventory=files.map(f=>typeof f==="string"?f:f.path),names=new Set(inventory),read=f=>fs.readFileSync(path.join(root,f),"utf8");
 const pkg=names.has("package.json")?JSON.parse(read("package.json")):{},deps={...pkg.dependencies,...pkg.devDependencies};
 if(!deps.react||!deps.vite)return require("./ucs-auto-html.cjs").inspectHtml({root,files,projectId});
 const candidates=inventory.filter(f=>/\.[jt]sx?$/.test(f)&&!/(^|\/)(tests?|__tests__|fixtures|node_modules|vendor)(\/|$)|\.(test|spec|d)\.[jt]sx?$/.test(f)).slice(0,3000);
 const roots=candidates.map(f=>path.join(root,f));
 let config={};if(names.has("tsconfig.json")){const parsed=ts.parseConfigFileTextToJson("tsconfig.json",read("tsconfig.json"));config=parsed.config?.compilerOptions||{};}
 const converted=ts.convertCompilerOptionsFromJson(config,root).options;
 const options={...converted,noEmit:true,allowJs:true,checkJs:false,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,skipLibCheck:true,types:[],incremental:false,composite:false,plugins:undefined};
 const program=ts.createProgram(roots,options),checker=program.getTypeChecker();
 const sfList=program.getSourceFiles().filter(sf=>{const rel=pos(root,sf.fileName);return rel&&names.has(rel)&&candidates.includes(rel);});
 const records=[],seen=new Set(),styles=new Set(),uses=new Set(),diagnostics=[];
 const styleImport=(sf,node)=>{if(!ts.isImportDeclaration(node)||!ts.isStringLiteral(node.moduleSpecifier))return;const spec=node.moduleSpecifier.text;if(!spec.startsWith(".")||!/\.css$/i.test(spec)||/\.module\.css$/i.test(spec))return;const rel=pos(root,path.resolve(path.dirname(sf.fileName),spec));if(rel&&names.has(rel))styles.add(rel);};
 const unwrap=n=>{while(n&&(ts.isParenthesizedExpression(n)||ts.isAsExpression(n)||ts.isNonNullExpression(n)))n=n.expression;return n;};
 const isJsx=n=>n&&(ts.isJsxElement(n)||ts.isJsxSelfClosingElement(n)||ts.isJsxFragment(n));
 function jsxReturn(fn){if(!fn?.body)return null;const body=unwrap(fn.body);if(isJsx(body))return body;if(!ts.isBlock(body))return null;const returns=[];function visit(n){if(n!==body&&ts.isFunctionLike(n))return;if(ts.isReturnStatement(n)){const v=unwrap(n.expression);if(isJsx(v))returns.push(v);return;}ts.forEachChild(n,visit);}visit(body);return returns.length===1?returns[0]:null;}
 function fnDecl(d){if(ts.isFunctionDeclaration(d)||ts.isFunctionExpression(d)||ts.isArrowFunction(d))return d;if(ts.isVariableDeclaration(d)){const v=unwrap(d.initializer);if(v&&(ts.isArrowFunction(v)||ts.isFunctionExpression(v)))return v;}return null;}
 function deref(s){if(s&&(s.flags&ts.SymbolFlags.Alias))try{return checker.getAliasedSymbol(s);}catch{}return s;}
 function componentIdentity(sym){const s=deref(sym),d=s?.valueDeclaration||s?.declarations?.[0];if(!d)return null;const rel=pos(root,d.getSourceFile().fileName);if(!rel||!names.has(rel))return null;return rel+"#"+s.getName();}
 function properties(fn){const sig=checker.getSignatureFromDeclaration(fn),param=sig?.parameters[0];return param?checker.getPropertiesOfType(checker.getTypeOfSymbolAtLocation(param,fn)):[];}
 function scalar(t){
  if(t.isUnion()){const variants=t.types.filter(x=>!(x.flags&(ts.TypeFlags.Undefined|ts.TypeFlags.Null)));if(!variants.length)return null;
   if(variants.every(x=>x.isStringLiteral())){const opts=[...new Set(variants.map(x=>x.value))].slice(0,128);return opts.length?{type:"enum",options:opts}:null;}
   if(variants.every(x=>x.flags&(ts.TypeFlags.Boolean|ts.TypeFlags.BooleanLiteral)))return {type:"boolean"};
   if(variants.length===1)return scalar(variants[0]);return null;}
  if(t.flags&(ts.TypeFlags.String|ts.TypeFlags.StringLiteral))return {type:"string"};
  if(t.flags&(ts.TypeFlags.Number|ts.TypeFlags.NumberLiteral))return {type:"number"};
  if(t.flags&(ts.TypeFlags.Boolean|ts.TypeFlags.BooleanLiteral))return {type:"boolean"};return null;
 }
 function literal(n){n=unwrap(n);if(!n)return undefined;if(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n))return n.text;if(ts.isNumericLiteral(n))return Number(n.text);if(n.kind===ts.SyntaxKind.TrueKeyword)return true;if(n.kind===ts.SyntaxKind.FalseKeyword)return false;return undefined;}
 function defaults(fn){const result={};for(const p of fn.parameters||[]){if(!ts.isObjectBindingPattern(p.name))continue;for(const e of p.name.elements){const n=e.propertyName||e.name;if(ts.isIdentifier(n)){const v=literal(e.initializer);if(v!==undefined)result[n.text]=v;}}}return result;}
 function recipe(t,name,depth=0){
  if(depth>4)return {ok:false};
  if(t.isUnion()){const xs=t.types;if(xs.some(x=>x.flags&ts.TypeFlags.Null)){if(/error$/i.test(name)&&xs.some(x=>x.flags&ts.TypeFlags.String))return {ok:true,value:"Example preview state"};return {ok:true,value:null};}
   for(const x of xs.filter(x=>!(x.flags&ts.TypeFlags.Undefined))){const f=recipe(x,name,depth+1);if(f.ok)return f;}return {ok:false};}
  if(t.isStringLiteral()||t.isNumberLiteral())return {ok:true,value:t.value};
  if(t.flags&ts.TypeFlags.BooleanLiteral)return {ok:true,value:checker.typeToString(t)==="true"};
  if(t.flags&ts.TypeFlags.String)return {ok:true,value:name==="theme"?"light":name+" example"};
  if(t.flags&ts.TypeFlags.Number)return {ok:true,value:0};if(t.flags&ts.TypeFlags.Boolean)return {ok:true,value:false};
  if(t.getCallSignatures().length)return {ok:true,value:{$callback:true}};
  if(checker.isArrayType(t)||checker.isTupleType(t))return {ok:true,value:[]};
  const fields=checker.getPropertiesOfType(t);if(!(t.flags&ts.TypeFlags.Object)||!fields.length||fields.length>20)return {ok:false};
  const value={};for(const f of fields){if(f.flags&ts.SymbolFlags.Optional)continue;const n=f.getName();if(!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(n)||["constructor","prototype","__proto__"].includes(n))return {ok:false};const r=recipe(checker.getTypeOfSymbolAtLocation(f,f.valueDeclaration||f.declarations?.[0]||sfList[0]),n,depth+1);if(!r.ok)return {ok:false};value[n]=r.value;}return {ok:true,value};
 }
 const common=["variant","tone","label","title","icon","className","disabled","compact","value","placeholder","type","open","pressed","selected","size","id","name","href","current","description","text"];
 for(const sf of sfList){
  function visit(n){styleImport(sf,n);if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n)){const identity=componentIdentity(checker.getSymbolAtLocation(n.tagName));if(identity)uses.add(identity);}ts.forEachChild(n,visit);}visit(sf);
  const module=checker.getSymbolAtLocation(sf);if(!module)continue;
  for(const exported of checker.getExportsOfModule(module)){
   const symbol=deref(exported),d=symbol?.valueDeclaration||symbol?.declarations?.[0];if(!d||d.getSourceFile()!==sf)continue;const fn=fnDecl(d),jsx=jsxReturn(fn);if(!jsx)continue;
   const name=exported.getName(),label=name==="default"?(fn.name?.text||path.basename(sf.fileName).replace(/\.[^.]+$/,"")):name;
   if(!/^[A-Z][A-Za-z0-9_]*$/.test(label))continue;
   const rel=pos(root,sf.fileName),identity=rel+"#"+symbol.getName();if(seen.has(identity))continue;seen.add(identity);
   const fields=properties(fn),dfl=defaults(fn),props=[],fixture={},callbacks=[],missing=[];let children=false;
   for(const field of fields){const n=field.getName();if(n==="children"){children=true;continue;}if(!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(n)||["constructor","prototype","__proto__","ref","key"].includes(n))continue;
    const t=checker.getTypeOfSymbolAtLocation(field,fn),required=!(field.flags&ts.SymbolFlags.Optional)&&dfl[n]===undefined;
    if(t.getCallSignatures().length||t.isUnion()&&t.types.some(x=>x.getCallSignatures().length)){callbacks.push(n);if(required)fixture[n]={$callback:true};continue;}
    const sc=scalar(t);if(sc){let value=dfl[n];if(value===undefined&&required){value=sc.type==="enum"?sc.options[0]:sc.type==="boolean"?false:sc.type==="number"?0:/error$/i.test(n)?"Example preview state":/label|title|text/i.test(n)?label:"";}if(value!==undefined)fixture[n]=value;if(common.includes(n)||required||dfl[n]!==undefined)props.push(typed(n,sc.type,value,sc.options));continue;}
    if(required){const f=recipe(t,n);if(f.ok)fixture[n]=f.value;else missing.push(n);}
   }
   if(children&&!props.some(x=>x.name==="content"))props.push(typed("content","string",label));
   records.push({identity,path:rel,exportName:name,label,fn,jsx,sf,props:props.slice(0,60),children,callbacks,fixture,missing,key:key("component",identity),componentRevision:hash(read(rel))});
  }
 }
 const ui=records.filter(r=>/(^|\/)(ui|components|widgets|primitives)(\/|$)/i.test(r.path)&&!r.missing.length).slice(0,MAX_COMPONENTS);
 if(!ui.length){for(const r of records.filter(r=>!r.missing.length&&!/(^|\/)(views|pages|routes|screens|app)(\/|$)/.test(r.path)).slice(0,MAX_COMPONENTS))ui.push(r);}
 const sourceStyles=[...styles].sort();let themeClass="";
 for(const file of sourceStyles){const css=read(file),match=css.match(/\.([a-zA-Z][\w-]*)\s*\[data-theme\s*=\s*["']dark["']\]/);if(match){themeClass=match[1];break;}}
 // Use the actual source-defined application appearance boundary when detected.
 const shellPath="apps/desktop/renderer/ui/ShellSurface.tsx",shellEntry="apps/desktop/renderer/main.tsx",shellBarrel="apps/desktop/renderer/ui/index.ts";
 const shellCss=["apps/desktop/renderer/styles/foundation.css","apps/desktop/renderer/styles/architect-layout.css"];
 const shellRecord=ui.find(r=>r.path===shellPath&&r.exportName==="ShellSurface");
 const sourceAppearance=shellRecord&&names.has(shellEntry)&&names.has(shellBarrel)&&shellCss.every(f=>styles.has(f))&&read(shellPath).includes('data-wb-theme={safe.theme}')&&read(shellPath).includes('data-wb-full-layout={fullLayout}')&&read(shellEntry).includes('<ShellSurface fullLayout appearance=')&&read(shellBarrel).indexOf('import "../styles/foundation.css"')>=0&&read(shellBarrel).indexOf('import "../styles/architect-layout.css"')>read(shellBarrel).indexOf('import "../styles/foundation.css"')?{kind:"architect-shell",path:shellPath,componentKey:shellRecord.key,styles:[...shellCss,...sourceStyles.filter(f=>!shellCss.includes(f))]}:null;
 // Runtime context does not alter component contracts or saved library identity.
 const libraryRevision=hash(JSON.stringify({components:ui.map(r=>[r.identity,r.componentRevision,r.props]),styles:sourceStyles.map(f=>[f,hash(read(f))]),lock:names.has("package-lock.json")?hash(read("package-lock.json")):"",adapter:1}));
 const native=nativeDescriptors(libraryRevision),byIdentity=new Map(ui.map(r=>[r.identity,r])),descriptors=[...native,...ui.map(r=>({key:r.key,revision:r.componentRevision,label:r.label,props:r.props,slots:r.children?[slot]:[],events:r.callbacks.includes("onClick")?[{name:"activate",payload:"none"}]:[]}))];
 const manifest=validateManifest({format:"architect-project-library-v1",projectId,libraryId:LIB,revision:libraryRevision,components:descriptors},projectId);
 const descriptor=new Map(manifest.components.map(c=>[c.key,c]));
 const routes=[];
 function declaredRoute(r){const line=r.sf.text.match(/^\/\/ UCS-SCREEN: (\{[^\r\n]+\})$/m);if(!line)return null;try{const v=JSON.parse(line[1]);return typeof v.key==="string"&&/^[a-z][a-z0-9._-]{0,127}$/.test(v.key)&&typeof v.label==="string"&&v.label.trim()&&v.label.length<=64?v:null;}catch{return null;}}
 for(const r of records.filter(r=>!r.missing.length&&/(^|\/)(views|pages|routes|screens)(\/|$)/i.test(r.path)).sort((a,b)=>Number(!!declaredRoute(b))-Number(!!declaredRoute(a))||Number(uses.has(b.identity))-Number(uses.has(a.identity))||a.label.localeCompare(b.label)).slice(0,MAX_ROUTES)){
  const declaration=declaredRoute(r),routeKey=declaration?.key||key("view",r.identity).slice(LIB.length+1),routeId=uuid(r.identity),nodes=[],maps={},aliases={};let count=0;
  function walk(n,trail){
   if(++count>1500)fail("Screen exceeds editable source limit");const id=uuid(r.identity+":"+trail),start=n.getStart(r.sf),end=n.getEnd();
   let componentKey,props={},children=[],tag="",kind="",openingEnd=null,closingStart=null,attrs=[],dynamic=false,raw=r.sf.text.slice(start,end);
   if(ts.isJsxText(n)){if(!n.getFullText(r.sf).trim())return null;kind="text";componentKey=TEXT;props.text=n.getFullText(r.sf);const full=n.getFullStart();nodes.push({id,componentKey,componentRevision:descriptor.get(componentKey).revision,props,slots:{}});maps[id]={kind,start:full,end,raw:r.sf.text.slice(full,end),props};return id;}
   if(ts.isJsxExpression(n)){
    const value=literal(n.expression);if(typeof value==="string"||typeof value==="number"){kind="text";componentKey=TEXT;props.text=String(value);}
    else{kind="expression";componentKey=SRC;props.caption=(n.expression?.getText(r.sf)||"Comment").slice(0,96);dynamic=true;
     function nested(x){if(isJsx(x)){children.push(x);return;}ts.forEachChild(x,nested);}if(n.expression)nested(n.expression);}
   }else if(ts.isJsxFragment(n)){kind="fragment";componentKey=FRAGMENT;children=[...n.children];openingEnd=n.openingFragment.getEnd();closingStart=n.closingFragment.getStart(r.sf);}
   else if(ts.isJsxElement(n)||ts.isJsxSelfClosingElement(n)){
    kind="element";const opening=ts.isJsxElement(n)?n.openingElement:n;tag=opening.tagName.getText(r.sf);openingEnd=opening.getEnd();closingStart=ts.isJsxElement(n)?n.closingElement.getStart(r.sf):openingEnd;
    const ident=componentIdentity(checker.getSymbolAtLocation(opening.tagName)),match=byIdentity.get(ident);
    componentKey=nativeNames.includes(tag)?LIB+".native-"+tag:match?.key||OPAQUE;
    if(match)aliases[componentKey]=tag;if(componentKey===OPAQUE){props.caption=tag;dynamic=true;}
    for(const a of opening.attributes.properties){if(!ts.isJsxAttribute(a)){dynamic=true;continue;}const original=a.name.getText(r.sf),field=componentKey.startsWith(LIB+".native-")?Object.keys(nativeAttrs).find(x=>nativeAttrs[x]===original):original;
     const v=!a.initializer?true:ts.isStringLiteral(a.initializer)?a.initializer.text:ts.isJsxExpression(a.initializer)?literal(a.initializer.expression):undefined;
     const d=descriptor.get(componentKey)?.props.find(x=>x.name===field);
     if(d&&v!==undefined&&(d.type==="enum"?d.options.includes(v):typeof v===d.type)){props[field]=v;attrs.push({field,original,start:a.getStart(r.sf),end:a.getEnd()});}else if(v===undefined){dynamic=true;attrs.push({field,original,dynamic:true});}
    }
    if(ts.isJsxElement(n))children=[...n.children];
   }else return null;
   const d=descriptor.get(componentKey);if(!d)return null;
   const node={id,componentKey,componentRevision:d.revision,props,slots:{}};nodes.push(node);const childIds=children.map((c,i)=>walk(c,trail+"."+i)).filter(Boolean);
   if(d.slots.length)node.slots.body=childIds;else if(childIds.length)fail("Unsupported children of "+tag);
   maps[id]={kind,start,end,raw,tag,openingEnd,closingStart,attrs,children:childIds,dynamic,props};return id;
  }
  try{
   const rootId=walk(r.jsx,"root");if(!rootId)continue;
   const composition=validateComposition(manifest,{format:"architect-project-composition-v1",projectId,libraryId:LIB,libraryRevision:libraryRevision,rootId,nodes});
   const sourceHash=hash(r.sf.text),scenario={width:1320,height:850,theme:"light"};
   routes.push({key:routeKey,label:declaration?.label||r.label,revision:hash(sourceHash+libraryRevision+routeKey),path:r.path,exportName:r.exportName,rootId,sourceHash,start:r.jsx.getStart(r.sf),end:r.jsx.getEnd(),composition,scenario,maps,aliases,fixture:r.fixture,observedUse:uses.has(r.identity)});
  }catch(e){diagnostics.push(r.label+": "+String(e.message).slice(0,180));}
 }
 return {manifest,styles:sourceStyles,themeClass,sourceAppearance,components:ui.map(r=>({key:r.key,path:r.path,exportName:r.exportName,fixture:r.fixture,callbacks:r.callbacks,children:r.children})),routes,diagnostics,framework:"react-vite",sourceFiles:inventory.length};
}
function sourceText(value){return "{"+JSON.stringify(value).replace(/</g,"\\u003c")+"}";}
function attr(name,value){return name+"="+sourceText(value);}
function patchRoute(route,manifest,raw,source,{instrument=false}={}){
 const graph=validateComposition(manifest,raw),baseline=new Map(route.composition.nodes.map(n=>[n.id,n])),nodes=new Map(graph.nodes.map(n=>[n.id,n]));
 if(graph.rootId!==route.rootId||hash(source)!==route.sourceHash)fail("Source revision changed; reacquire the screen");
 const parents=g=>new Map(g.nodes.flatMap(n=>Object.values(n.slots).flat().map(id=>[id,n.id]))),before=parents(route.composition),after=parents(graph);
 for(const [id,m] of Object.entries(route.maps))if(m.dynamic){if(!nodes.has(id)||before.get(id)!==after.get(id))fail("Dynamic source must remain in its original parent");if(m.kind==="expression"&&JSON.stringify(m.children)!==JSON.stringify(nodes.get(id).slots.body||[]))fail("Dynamic expression structure is read-only");}
 const defs=new Map(manifest.components.map(c=>[c.key,c])),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 function tagFor(n){if(n.componentKey.startsWith(LIB+".native-"))return n.componentKey.slice((LIB+".native-").length);const tag=route.aliases[n.componentKey];if(tag)return tag;fail("Component is not imported by this screen; add its import in source first");}
 function render(id){
  const n=nodes.get(id),m=route.maps[id],old=baseline.get(id),children=n.slots.body||[],d=defs.get(n.componentKey);if(!n||!d)fail("Unavailable source node");
  if(m&&old.componentKey!==n.componentKey)fail("Existing source component identity cannot change");
  if(!m){
   if(n.componentKey===TEXT)return sourceText(n.props.text||"");
   if(n.componentKey===FRAGMENT)return "<>"+children.map(render).join("")+"</>";
   if(n.componentKey===SRC||n.componentKey===OPAQUE)fail("Cannot insert an opaque source expression");
   const tag=tagFor(n),attrs=Object.entries(n.props).filter(([k,v])=>v!==undefined&&k!=="content").map(([k,v])=>attr(n.componentKey.startsWith(LIB+".native-")?nativeAttrs[k]||k:k,v));
   if(instrument&&nativeNames.includes(tag))attrs.push(attr("data-external-node",id));
   const body=children.map(render).join("")||(!children.length&&typeof n.props.content==="string"?sourceText(n.props.content):"");
   return "<"+tag+(attrs.length?" "+attrs.join(" "):"")+(voidTags.has(tag)?"/>":">"+body+"</"+tag+">");
  }
  if(m.kind==="text")return eq(n.props,old.props)?m.raw:sourceText(n.props.text||"");
  if(m.kind==="expression"){
   if(!eq(n.props,old.props))fail("Dynamic expression properties are read-only");
   let text=m.raw;for(const child of [...m.children].sort((a,b)=>route.maps[b].start-route.maps[a].start)){const cm=route.maps[child];text=text.slice(0,cm.start-m.start)+render(child)+text.slice(cm.end-m.start);}return text;
  }
  if(n.componentKey===OPAQUE&&!eq(n.props,old.props))fail("Unresolved component properties are read-only");if(!eq(n.props.content,old.props.content))fail("Edit the existing text child instead of replacing its content property");
  const originalOpening=source.slice(m.start,m.openingEnd),changes=[];
  let opening=originalOpening;
  if(m.kind==="element"){
   for(const field of d.props.map(p=>p.name)){if(field==="caption"||field==="content")continue;if(eq(n.props[field],old.props[field]))continue;const a=m.attrs.find(a=>a.field===field);if(a?.dynamic)fail("Property "+field+" is bound to an existing expression");if(a)changes.push({start:a.start-m.start,end:a.end-m.start,value:n.props[field]===undefined?"":attr(a.original,n.props[field])});else if(n.props[field]!==undefined){const at=originalOpening.lastIndexOf(originalOpening.endsWith("/>")?"/>":">");changes.push({start:at,end:at,value:" "+attr(n.componentKey.startsWith(LIB+".native-")?nativeAttrs[field]||field:field,n.props[field])});}}
   if(instrument&&nativeNames.includes(m.tag)){const at=originalOpening.lastIndexOf(originalOpening.endsWith("/>")?"/>":">");changes.push({start:at,end:at,value:" "+attr("data-external-node",id)});}
   for(const c of changes.sort((a,b)=>b.start-a.start))opening=opening.slice(0,c.start)+c.value+opening.slice(c.end);
  }
  const same=eq(children,m.children||[]);let body;
  if(same){body=source.slice(m.openingEnd,m.closingStart);for(const child of [...children].sort((a,b)=>route.maps[b].start-route.maps[a].start)){const cm=route.maps[child];body=body.slice(0,cm.start-m.openingEnd)+render(child)+body.slice(cm.end-m.openingEnd);}}
  else body=children.map(render).join("\n");
  if(opening.endsWith("/>")){if(!body)return opening;if(voidTags.has(m.tag))fail("Void element cannot contain children");return opening.slice(0,-2)+">"+body+"</"+m.tag+">";}
  return opening+body+source.slice(m.closingStart,m.end);
 }
 return source.slice(0,route.start)+render(route.rootId)+source.slice(route.end);
}
function newViewSource(analysis,input){
 if(!/^[a-z][a-z0-9._-]{0,127}$/.test(input.key)||typeof input.label!=="string"||!input.label.trim()||input.label.length>64)fail("Invalid new screen identity");
 const graph=validateComposition(analysis.manifest,input.composition);
 const directory=analysis.routes.map(r=>path.posix.dirname(r.path)).sort((a,b)=>a.split("/").length-b.split("/").length||a.localeCompare(b))[0];if(!directory)fail("No discovered view directory; choose source integration manually");
 const name="Ucs"+input.key.split(/[^a-z0-9]+/).filter(Boolean).map(s=>s[0].toUpperCase()+s.slice(1)).join("").slice(0,72)+"View",file=directory+"/"+name+".tsx";
 const nodes=new Map(graph.nodes.map(n=>[n.id,n])),components=new Map(analysis.components.map(c=>[c.key,c])),used=new Map();
 function expr(v){if(v&&typeof v==="object"){if(v.$callback===true)return "() => {}";if(Array.isArray(v))return "["+v.map(expr).join(", ")+"]";return "{"+Object.entries(v).map(([k,x])=>JSON.stringify(k)+": "+expr(x)).join(", ")+"}";}return JSON.stringify(v);}
 function render(id){
  const n=nodes.get(id),children=(n.slots.body||[]).map(render);
  if(n.componentKey===TEXT)return sourceText(n.props.text||"");
  if(n.componentKey===FRAGMENT)return "<>"+children.join("")+"</>";
  if(n.componentKey===SRC||n.componentKey===OPAQUE)fail("Source-only expressions cannot be copied into a new screen");
  let tag,attrs={...n.props},isNative=n.componentKey.startsWith(LIB+".native-");
  if(isNative){tag=n.componentKey.slice((LIB+".native-").length);attrs=Object.fromEntries(Object.entries(attrs).map(([k,v])=>[nativeAttrs[k]||k,v]));}
  else {const c=components.get(n.componentKey);if(!c)fail("Unknown project component");if(!used.has(c.key))used.set(c.key,{...c,alias:"UcsComponent"+used.size});tag=used.get(c.key).alias;attrs={...c.fixture,...attrs};for(const callback of c.callbacks)if(attrs[callback]===undefined)attrs[callback]={$callback:true};if(c.children&&!children.length&&typeof n.props.content==="string")children.push(sourceText(n.props.content));delete attrs.content;}
  const properties=Object.entries(attrs).filter(([,v])=>v!==undefined).map(([k,v])=>k+"={"+expr(v)+"}").join(" ");
  return "<"+tag+(properties?" "+properties:"")+(voidTags.has(tag)||!children.length?"/>":">"+children.join("\n")+"</"+tag+">");
 }
 const body=render(graph.rootId),imports=[...used.values()].map(c=>{let target=path.posix.relative(directory,c.path).replace(/\.[jt]sx?$/,"");if(!target.startsWith("."))target="./"+target;return "import { "+(c.exportName==="default"?"default":c.exportName)+" as "+c.alias+" } from "+JSON.stringify(target)+";";});
 for(const css of analysis.styles){let target=path.posix.relative(directory,css);if(!target.startsWith("."))target="./"+target;imports.push("import "+JSON.stringify(target)+";");}
 const source="// UCS-SCREEN: "+JSON.stringify({key:input.key,label:input.label})+"\nimport React from \"react\";\n"+imports.join("\n")+"\n\nexport function "+name+"({theme = \"light\"}: {theme?: \"light\" | \"dark\"} = {}) {\n  return <div className="+sourceText(analysis.themeClass)+" data-theme={theme}>\n"+body+"\n  </div>;\n}\n";
 return {path:file,after:source,before:"",sourceHash:null,exportName:name};
}
module.exports={inspect,patchRoute,newViewSource,hash,uuid,LIB,nativeAttrs,nativeNames,nativeDescriptors,TEXT,FRAGMENT,SRC,OPAQUE};
