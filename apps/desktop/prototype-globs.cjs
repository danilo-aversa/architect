// Static Vite imports in a disposable compiler worker. Match only revision
// paths. Never consult the host filesystem or evaluate the options object.
const {posix}=require("node:path");

function pattern(raw,root,from,fail){
 const exclude=raw.startsWith("!");
 let path=exclude?raw.slice(1):raw;
 if(Buffer.byteLength(path)>512||/[\\:?#\[\]!()%\x00-\x1f\x7f]/.test(path)||path.split("*").length>17||
    !/^[^{}]*(?:\{[a-zA-Z0-9._-]+(?:,[a-zA-Z0-9._-]+){1,15}\}[^{}]*)?$/.test(path))fail("unsupported pattern");
 const rooted=path.startsWith("/"),parent=path.startsWith("../");
 let base=posix.dirname(from);
 if(rooted){base=root;path=path.slice(1);}
 else if(exclude&&path.startsWith("**/"))base="";
 else if(path.startsWith("./"))path=path.slice(2);
 else if(!path.startsWith("../"))fail("expected a local path");
 while(path.startsWith("../")){
  if(!parent||!base||base===".")fail("pattern leaves the project");
  base=posix.dirname(base);
  path=path.slice(3);
 }
 if(path.split("/").some(part=>!part||part==="."||part===".."||part.includes("**")&&part!=="**"))fail("expected a normalized pattern");
 const prefix=!base||base==="."?"":base.replace(/\/$/,"")+"/";
 return {exclude,rooted,match:file=>file.startsWith(prefix)&&posix.matchesGlob(file.slice(prefix.length),path)};
}

function options(ts,node,fail){
 const settings=Object.create(null);
 if(!node)return settings;
 if(!ts.isObjectLiteralExpression(node))fail("expected literal options");
 for(const p of node.properties){
  if(!ts.isPropertyAssignment(p)||!(ts.isIdentifier(p.name)||ts.isStringLiteral(p.name)))fail("expected literal option names");
  const key=p.name.text,value=p.initializer;
  if(Object.hasOwn(settings,key))fail("duplicate option");
  if(key==="eager"&&[ts.SyntaxKind.TrueKeyword,ts.SyntaxKind.FalseKeyword].includes(value.kind)){
   settings.eager=value.kind===ts.SyntaxKind.TrueKeyword;
  }else if(key==="import"&&ts.isStringLiteralLike(value)&&/^(?:\*|[A-Za-z_$][\w$]*)$/.test(value.text)){
   settings.import=value.text;
  }else if(key==="query"&&ts.isStringLiteralLike(value)&&/^\?(raw|url|inline)$/.test(value.text)){
   settings.query=value.text;
  }else fail("unsupported or dynamic option "+key);
 }
 return settings;
}

// Derive the map again after a Lab edit adds or deletes files. A published
// copy sees just its own paths, even in a hand-authored consumer.
function expand({ts,node,paths,from,pin,pins,webRoot,specifier,bind,globBudget}){
 const fail=reason=>{throw Error(from+": import.meta.glob: "+reason);};
 const [arg,opts]=node.arguments;
 if(!arg||node.arguments.length>2)fail("expected a pattern and optional settings");
 const settings=options(ts,opts,fail);
 const list=ts.isArrayLiteralExpression(arg)?arg.elements:[arg];
 if(!list.length||list.length>32||!list.every(ts.isStringLiteralLike))fail("expected up to 32 literal patterns");
 const entries=[];
 function add(key,path){
  if(entries.length>=768)fail("too many matched browser files");
  const url=JSON.stringify(specifier(path+(settings.query??""),from));
  const select=settings.import&&settings.import!=="*"?"["+JSON.stringify(settings.import)+"]":"";
  const value=settings.eager?bind(url)+select:"()=>import("+url+")"+(select?".then(m=>m"+select+")":"");
  entries.push("["+JSON.stringify(key)+"]:"+value);
 }
 if(ts.isStringLiteralLike(arg)&&!/[*!?{\[]/.test(arg.text)){
  // Keep the existing single-file resolver, including its import aliases.
  if(pin&&arg.text.startsWith(".")){
   const target=posix.join(posix.dirname(from),arg.text);
   if(pins.find(p=>target.startsWith(p.prefix))!==pin)fail("pattern leaves the library copy");
  }
  add(arg.text,arg.text);
 }else{
  const prefix=pin?.prefix??"",root=pin?.root??webRoot??"";
  const local=from.slice(prefix.length);
  globBudget.patterns-=list.length;
  globBudget.comparisons-=list.length*paths.length;
  if(globBudget.patterns<0||globBudget.comparisons<0)fail("too many module patterns");
  const groups=list.map(item=>pattern(item.text,root,local,fail));
  if(!groups.some(g=>!g.exclude))fail("missing positive pattern");
  for(const file of paths){
   if(file===from||!file.startsWith(prefix)||pins.find(p=>file.startsWith(p.prefix))!==pin)continue;
   const path=file.slice(prefix.length);
   if(/^(?:architect-fixture\.js|architect-(?:acquisition|preview)\.json|architect-component\.tsx)$/.test(path)||
      path.split("/").some(s=>s.startsWith(".")||s==="node_modules"))continue;
   const first=groups.find(g=>!g.exclude&&g.match(path));
   if(!first||groups.some(g=>g.exclude&&g.match(path)))continue;
   let relative=posix.relative(posix.dirname(local),path);
   if(!relative.startsWith("../"))relative="./"+relative;
   const key=first.rooted?"/"+path.slice(root.length):relative;
   add(key,relative);
  }
 }
 return "({"+entries.join(",")+"})";
}
module.exports={expand};
