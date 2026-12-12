// The worker compiles browser code as data. It never imports a module from the
// source tree. No prototype tsconfig, Vite plugin or package script is evaluated.
const {parentPort,workerData}=require("node:worker_threads");
const {posix}=require("node:path");
const {createHash}=require("node:crypto");
const JS=/\.(?:[cm]?js|jsx|tsx?)$/i;
const CSS=/\.css$/i;
const CSS_MODULE=/\.module\.css$/i;
const mimeFor=p=>({".html":"text/html",".htm":"text/html",".css":"text/css",".js":"text/javascript",".mjs":"text/javascript",".jsx":"text/javascript",".ts":"text/javascript",".tsx":"text/javascript",".json":"application/json",".svg":"image/svg+xml",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp",".gif":"image/gif",".ico":"image/x-icon",".avif":"image/avif",".woff":"font/woff",".woff2":"font/woff2",".ttf":"font/ttf",".otf":"font/otf",".wav":"audio/wav",".mp3":"audio/mpeg",".ogg":"audio/ogg",".mp4":"video/mp4",".webm":"video/webm",".wasm":"application/wasm"}[posix.extname(p).toLowerCase()]||"application/octet-stream");

// The compiler and protocol must prefer the same saved files when the
// application is nested or a component has been copied into another design.
function applicationRoots(manifest){
 const root=entry=>typeof entry==="string"?entry.slice(0,entry.lastIndexOf("/")+1):"";
 const webRoot=manifest.provenance?.acquisition==="repository-v1"?root(manifest.component?.module??manifest.entry):undefined;
 const pins=(manifest.libraryPins??[]).filter(p=>p?.acquisition==="repository-v1"&&p.into)
  .map(p=>({prefix:p.into+"/",root:root(p.module)}));
 return {webRoot,pins};
}

function compile({files,manifest,vendor,compilerPath,priorKeys=[],priorStyles=new Map()}){
 const ts=require(compilerPath);
 const identity="architect-web-v1-ts"+ts.version;if(manifest.toolchain&&manifest.toolchain!==identity)throw Error("Required prototype toolchain unavailable: "+manifest.toolchain);
 const paths=new Set(files.map(x=>x.path)),prior=new Set(priorKeys),output=[],keys=[];
 if(!paths.has(manifest.entry))throw Error("Missing prototype entry: "+manifest.entry);
 const deps=manifest.dependencies||{};
 const sourcePackages=new Map(),descriptors=files.filter(f=>f.path.startsWith("vendor/")&&f.path.endsWith("/package.json"));
 for(const [name,version] of Object.entries(deps)){
  const file=descriptors.find(f=>f.path==="vendor/"+name+"/package.json");
  if(file){
   const meta=JSON.parse(Buffer.from(file.bytes).toString("utf8"));
   if(meta.name!==name||meta.version!==version)throw Error("Vendored package and lock differ: "+name+"@"+version);
   sourcePackages.set(name,meta);
  }else if(vendor.versions[name]!==version)throw Error("Offline dependency unavailable: "+name+"@"+version);
 }
 const acquired=manifest.provenance?.acquisition==="repository-v1";
 const aliases=Object.assign(Object.create(null),acquired?manifest.provenance.aliases:null);
 for(const pin of manifest.libraryPins??[]){
  if(!pin.into||!pin.aliases)continue;
  const prefix=pin.into+"/";
  for(const [path,map] of Object.entries(pin.aliases)){
   const from=prefix+path;
   if(!paths.has(from))continue;
   const targets=Object.create(null);
   for(const [name,target] of Object.entries(map??{})){
    if(typeof target==="string"&&paths.has(prefix+target))targets[name]=prefix+target;
   }
   aliases[from]=targets;
  }
 }
 const {webRoot,pins}=applicationRoots(manifest);
 pins.sort((a,b)=>b.prefix.length-a.prefix.length);
 const sortedPaths=[...paths].sort();
 const globBudget={patterns:512,comparisons:8000000};
 const defaults={MODE:"production",DEV:false,PROD:true,SSR:false,BASE_URL:"/"};
 const environment={...defaults};
 if(acquired)for(const [key,value] of Object.entries(manifest.provenance.browserEnv??{}))if(/^VITE_[A-Z0-9_]+$/.test(key)&&typeof value==="string")environment[key]=value;
 const context=createHash("sha256").update(JSON.stringify([ts.version,manifest.entry,acquired,webRoot,pins,environment,aliases,sortedPaths,deps,vendor,descriptors.map(f=>f.hash)])).digest("hex");
 const packageName=s=>s.startsWith("@")?s.split("/").slice(0,2).join("/"):s.split("/")[0];
 // Preserve the actual import edges of cached JS. A raw-only sheet is data,
 // even if its name happens to end with .module.css.
 const styleImports=new Map();
 let sheets;
 function specifier(spec,from){
  // Keep resource semantics separate from lookup. A published component
  // can also be imported into a hand-authored web module.
  const mode=/\?(raw|url|inline)$/.exec(spec)?.[1];
  if(mode)spec=spec.slice(0,-mode.length-1);
  const rooted=spec.startsWith("/");
  const alias=aliases?.[from]?.[spec];
  const mapped=typeof alias==="string"&&paths.has(alias);
  if(mapped)spec="/"+alias;
  if(mode&&!spec.startsWith(".")&&!spec.startsWith("/"))throw Error(from+": expected local asset for ?"+mode);
  if(!spec.startsWith(".")&&!spec.startsWith("/")){
   const pkg=packageName(spec);
   if(!Object.hasOwn(deps,pkg))throw Error(from+": undeclared browser import "+spec);
   const meta=sourcePackages.get(pkg);
   if(!meta&&Object.hasOwn(vendor.styles??{},spec))return "/.architect/vendor/"+encodeURIComponent(vendor.styles[spec])+"?module";
   if(!meta&&acquired&&spec==="react/jsx-runtime"&&vendor.acquiredJsx)return "/.architect/vendor/"+encodeURIComponent(vendor.acquiredJsx);
   if(!meta){if(!Object.hasOwn(vendor.modules,spec))throw Error(from+": unavailable browser import "+spec);return "/.architect/vendor/"+encodeURIComponent(vendor.modules[spec]);}
   const part=spec===pkg?".":"."+spec.slice(pkg.length);
   const condition=v=>typeof v==="string"?v:v&&typeof v==="object"?condition(v.browser??v.import??v.default):null;
   const exp=meta.exports;
   const target=exp?(typeof exp==="object"&&Object.keys(exp).some(k=>k.startsWith("."))?condition(exp[part]):part==="."?condition(exp):null):
    part==="."?(typeof meta.browser==="string"?meta.browser:meta.module||meta.main||"index.js"):part;
   if(typeof target!=="string"||target.startsWith("/")||target.includes("\\")||target.split("/").includes(".."))throw Error(from+": unavailable package subpath "+spec);
   spec="/"+posix.join("vendor",pkg,target);

  }
  const normalized=posix.normalize(spec.startsWith("/")?spec.slice(1):posix.join(posix.dirname(from),spec)).replace(/\/$/,"");
  const nodeNext=/\.m?js$/.test(normalized)?[".ts",".tsx",".jsx"].map(ext=>normalized.replace(/\.m?js$/,ext)):[];
  const options=[normalized,...nodeNext,...[".ts",".tsx",".jsx",".js",".mjs",".json","/index.ts","/index.tsx","/index.js","/index.jsx"].map(ext=>normalized+ext)];
  if(!mapped&&rooted){
   const pin=pins.find(p=>from.startsWith(p.prefix));
   const root=pin?.root??webRoot;
   if(root!==undefined){
    const prefix=pin?.prefix??"";
    const relative=options.splice(0);
    for(const dir of new Set([root,root+"public/","public/",""])){
     options.push(...relative.map(path=>prefix+dir+path));
    }
   }
  }
  const found=options.find(p=>paths.has(p));
  if(!found)throw Error(from+": source import not found: "+spec);
  let rel=posix.relative(posix.dirname(from),found).split("/").map(encodeURIComponent).join("/");
  if(!rel.startsWith("../")&&!rel.startsWith("./"))rel="./"+rel;
  if(mode==="inline"&&!CSS.test(found))throw Error(from+": ?inline requires a CSS file: "+spec);
  if(mode){
   if(CSS.test(found))sheets.assets.add(found);
   return rel+"?module="+mode;
  }
  if(CSS_MODULE.test(found))sheets.modules.add(found);
  return rel+(JS.test(found)?"":"?module");
 }
 // Transpile first (including automatic JSX-runtime imports), then resolve
 // import/export declarations in the emitted program against the saved tree.
 function rewrite(code,from,inline=false){
  const tree=ts.createSourceFile(from+".mjs",code,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),replacements=[];
  const pin=pins.find(p=>from.startsWith(p.prefix));
  // A pin has its own revision-relative base. Do not inherit VITE_ settings
  // from either the original project or the consuming application.
  const base=pin&&("../".repeat(from.slice(pin.prefix.length).split("/").length-1)||"./");
  const env=pin?"({..."+JSON.stringify(defaults)+",BASE_URL:new URL("+JSON.stringify(base)+",import.meta.url).href})":"("+JSON.stringify(environment)+")";
  const imports=[];
  let names,nextId=0;
  const bind=url=>{
   names??=new Set(code.match(/__architectGlob_\d+/g));
   let id;
   do{id="__architectGlob_"+nextId++;}while(names.has(id));
   imports.push("import * as "+id+" from "+url+";\n");
   return id;
  };
  function walk(n){let lit;
   if((acquired||pin)&&ts.isPropertyAccessExpression(n)&&n.expression.kind===ts.SyntaxKind.MetaProperty&&n.expression.keywordToken===ts.SyntaxKind.ImportKeyword&&n.name.text==="env"){
    replacements.push([n.getStart(tree),n.getEnd(),env]);
    return;
   }
   if((acquired||pin)&&ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&
      n.expression.expression.kind===ts.SyntaxKind.MetaProperty&&n.expression.expression.keywordToken===ts.SyntaxKind.ImportKeyword&&n.expression.name.text==="glob"){
    const value=require("./prototype-globs.cjs").expand({ts,node:n,paths:sortedPaths,from,pin,pins,webRoot,specifier,bind,globBudget});
    replacements.push([n.getStart(tree),n.getEnd(),value]);
    return;
   }
   if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n))lit=n.moduleSpecifier;
   else if(ts.isCallExpression(n)&&n.expression.kind===ts.SyntaxKind.ImportKeyword)lit=n.arguments[0];
   if(lit&&ts.isStringLiteralLike(lit)){
    const name=lit.text;
    // Leave unknown bare names to the document's own import map.
    if(!inline||name.startsWith(".")||name.startsWith("/")||Object.hasOwn(deps,packageName(name))||aliases[from]?.[name]){
     replacements.push([lit.getStart(tree),lit.getEnd(),JSON.stringify(specifier(name,from))]);
    }
   }
   ts.forEachChild(n,walk);
  }
  walk(tree);
  for(const [start,end,value] of replacements.reverse()){
   // Only generated JavaScript literals can be new markup in an HTML page.
   code=code.slice(0,start)+(inline?value.replaceAll("<","\\u003c"):value)+code.slice(end);
  }
  if(imports.length){
   const start=code.startsWith("#!")?code.indexOf("\n")+1:0;
   const declarations=imports.join("");
   code=code.slice(0,start)+(inline?declarations.replaceAll("<","\\u003c"):declarations)+code.slice(start);
  }
  return code;
 }
 for(const file of files){
  const inline=acquired&&/\.html?$/i.test(file.path)&&file.inlineModules?.length;
  if(!inline&&!JS.test(file.path))continue;
  const key=context+"."+file.hash+"."+file.path;keys.push([file.path,key]);
  if(prior.has(key)){
   if(priorStyles.has(key))styleImports.set(key,priorStyles.get(key));
   continue;
  }
  sheets={modules:new Set(),assets:new Set()};
  styleImports.set(key,sheets);
  if(inline){
   // Core indexes UTF-8 bytes. Slice bytes before decoding so edited or
   // international text before a module cannot move its replacements.
   const bytes=Buffer.from(file.bytes),parts=[];
   let cursor=0;
   for(const [start,end] of file.inlineModules){
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<cursor||end<start||end>bytes.length)throw Error(file.path+": stale inline module range");
    parts.push(bytes.toString("utf8",cursor,start),rewrite(bytes.toString("utf8",start,end),file.path,true));
    cursor=end;
   }
   parts.push(bytes.toString("utf8",cursor));
   output.push([key,parts.join("")]);
   continue;
  }
  const source=Buffer.from(file.bytes).toString("utf8"),result=ts.transpileModule(source,{fileName:file.path,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,allowJs:true,isolatedModules:true,inlineSourceMap:true,inlineSources:true}});
  const error=result.diagnostics?.find(d=>d.category===ts.DiagnosticCategory.Error);
  if(error){const pos=error.file&&error.start!=null?error.file.getLineAndCharacterOfPosition(error.start):null;
   throw Error(file.path+(pos?":"+String(pos.line+1)+":"+String(pos.character+1):"")+": "+ts.flattenDiagnosticMessageText(error.messageText," "));}
  output.push([key,rewrite(result.outputText,file.path)]);
 }
 const roots=new Set(),styleAssets=new Set();
 for(const [key,{modules,assets}] of styleImports){
  if(!modules.size&&!assets.size)styleImports.delete(key);
  for(const path of modules)roots.add(path);
  for(const path of assets)styleAssets.add(path);
 }
 const styles=roots.size?require("./prototype-css.cjs").compileStyles(files,roots,pins):[];
 return {keys,output,styleImports,styleAssets,styles,toolchain:"TypeScript "+ts.version};
}
function assetModule(path,bytes,mode,cssExports){
 const url="new URL(import.meta.url.split('?')[0])";
 if(mode==="url")return "export default "+url+".href;";
 if(mode==="raw"||mode==="inline"&&CSS.test(path))return "export default "+JSON.stringify(bytes.toString("utf8"))+";";
 if(CSS.test(path)){
  const href=url+".href"+(cssExports?"+'?scoped'":"");
  return "const link=document.createElement('link');link.rel='stylesheet';link.href="+href+";document.head.append(link);\n"+(cssExports??"export default link.href;");
 }
 if(/\.json$/i.test(path))return "export default JSON.parse("+JSON.stringify(bytes.toString("utf8"))+");";
 return "export default "+url+".href;";
}
module.exports={compile,mimeFor,assetModule,JS,CSS_MODULE,applicationRoots};
if(parentPort){
 try{parentPort.postMessage({result:compile(workerData)});}
 catch(error){parentPort.postMessage({error:String(error.message||error).slice(0,1500)});}
}
