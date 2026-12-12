// Worker only. transform operates on the supplied bytes. Never use bundle,
// project configuration, custom resolvers or a filename read from disk.
const {transform}=require("lightningcss");
const {posix}=require("node:path");
const {createHash}=require("node:crypto");

function compileStyles(files,roots,pins){
 const sources=new Map(files.map(file=>[file.path,file]));
 const owner=path=>pins.find(pin=>path.startsWith(pin.prefix));
 const active=new Set(),done=new Map();
 let remaining=8*1024*1024,bindings=65536;
 function visit(path){
  if(done.has(path))return done.get(path);
  const fail=message=>{throw Error(path+": "+message);};
  if(active.has(path))fail("Circular CSS module composition");
  if(active.size>=64)fail("CSS module composition too deep");
  active.add(path);
  const prefix="m"+createHash("sha256").update(path).digest("hex").slice(0,16)+"_";
  let result;
  try{
   result=transform({filename:path,code:Buffer.from(sources.get(path).bytes),cssModules:{pattern:prefix+"[local]"}});
  }catch(error){
   const loc=error.loc;
   fail((loc?"line "+loc.line+", column "+loc.column+": ":"")+error.message);
  }
  const imports=new Set(),classes=new Map(),resolving=new Set();
  function expand(key){
   if(classes.has(key))return classes.get(key);
   if(resolving.has(key))fail("Circular CSS class composition: "+key);
   if(resolving.size>=64)fail("CSS class composition too deep");
   if(!Object.hasOwn(result.exports,key))fail("Unknown CSS class: "+key);
   resolving.add(key);
   const item=result.exports[key],names=new Set([item.name]);
   for(const part of item.composes){
    if(part.type==="global"){names.add(part.name);continue;}
    let inherited;
    if(part.type==="local")inherited=expand(part.name.slice(prefix.length));
    else{
     const spec=part.specifier;
     if(!/^\.{1,2}\//.test(spec)||/[\\?#:]/.test(spec)||!/\.module\.css$/i.test(spec))fail("Expected a relative .module.css composition");
     const target=posix.join(posix.dirname(path),spec);
     if(!sources.has(target)||owner(target)!==owner(path))fail("Unavailable CSS module: "+spec);
     const rel=posix.relative(posix.dirname(path),target).split("/").map(encodeURIComponent).join("/");
     imports.add((rel.startsWith("../")?"":"./")+rel+"?module");
     inherited=visit(target).classes.get(part.name);
     if(!inherited)fail("Unknown CSS class "+part.name+" in "+spec);
    }
    for(const name of inherited.split(" "))names.add(name);
   }
   const value=[...names].join(" ");
   remaining-=value.length+key.length;
   if(remaining<0||--bindings<0)fail("CSS module export budget exceeded");
   classes.set(key,value);resolving.delete(key);
   return value;
  }
  // Lightning CSS returns an unordered table. Stable iteration also makes
  // a declaration-only edit eligible for an in-place stylesheet swap.
  const keys=Object.keys(result.exports).sort();
  const values=Object.fromEntries(keys.map(key=>[key,expand(key)]));
  const declarations=[...imports].map(url=>"import "+JSON.stringify(url)+";");
  declarations.push("const styles=JSON.parse("+JSON.stringify(JSON.stringify(values))+");export default styles;");
  for(const [index,key] of keys.entries()){
   if(key!=="default"&&/^[a-zA-Z_$][a-zA-Z_$0-9]*$/.test(key)){
    declarations.push("const c"+index+"=styles["+JSON.stringify(key)+"];export {c"+index+" as "+key+"};");
   }
  }
  const style={path,css:result.code.toString("utf8"),js:declarations.join("\n")};
  active.delete(path);done.set(path,{style,classes});
  return done.get(path);
 }
 for(const path of roots)visit(path);
 return [...done.values()].map(item=>item.style);
}

module.exports={compileStyles};
