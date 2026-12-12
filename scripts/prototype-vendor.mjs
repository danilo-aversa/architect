// Build only the application's pinned browser dependencies. Prototype sources are
// never loaded as tooling or Node modules, either here or in the installed app.
import {rolldown} from "rolldown";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {mkdir, writeFile, copyFile, readFile, readdir, unlink} from "node:fs/promises";
import {resolve} from "node:path";
// Discover the same production exports that Rolldown puts in the browser bundle.
process.env.NODE_ENV="production";
const require=createRequire(import.meta.url);
const {dependencies,devDependencies}=require("../package.json");
const names=["clipper2-ts","@flatten-js/core","react","react/jsx-runtime","react-dom","react-dom/client",
 "@fortawesome/fontawesome-svg-core","@fortawesome/free-solid-svg-icons",
 "@fortawesome/free-regular-svg-icons","@fortawesome/react-fontawesome"];
const entries=Object.fromEntries(names.map(name=>[name.replaceAll("/","__"),"architect-vendor:"+name]));
const bundle=await rolldown({
 input:entries,platform:"browser",
 transform:{define:{"process.env.NODE_ENV":JSON.stringify("production"),"process.env":JSON.stringify({NODE_ENV:"production"})}},
 plugins:[{name:"installed-browser-vendor",resolveId(id){if(id.startsWith("architect-vendor:"))return "\0"+id;},
  load(id){if(!id.startsWith("\0architect-vendor:"))return;
   const name=id.slice("\0architect-vendor:".length),entry=require.resolve(name);
   const exports=Object.keys(require(name)).filter(k=>/^[A-Za-z_$][\w$]*$/.test(k)&&k!=="default"&&k!=="__esModule");
   return "import * as ns from "+JSON.stringify(entry.replaceAll("\\","/"))+";\nexport default "+(name==="clipper2-ts"?"ns":"(ns.default ?? ns)")+";\n"+exports.map(k=>"export const "+k+" = ns."+k+";").join("\n");
  }}]
});
const dir=resolve("build/prototype-vendor");
// Package identity is captured at build time. Never read a user's repository at runtime.
let commit=null;
try{
 const head=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();
 if(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)&&!execFileSync("git",["status","--porcelain","--untracked-files=no"],{encoding:"utf8"}).trim())commit=head;
}catch{}
await mkdir(resolve("build"),{recursive:true});
await writeFile(resolve("build/lab-build.json"),JSON.stringify({commit,build:/^\d+$/.test(process.env.GITHUB_RUN_NUMBER??"")?process.env.GITHUB_RUN_NUMBER:null}));
try{
 await mkdir(dir,{recursive:true});
 const previous=await readFile(resolve(dir,"manifest.json"),"utf8").then(JSON.parse).catch(()=>({}));
 const result=await bundle.write({dir,format:"es",minify:true,entryFileNames:"[name].mjs",chunkFileNames:"shared-[hash].mjs"});
 const modules=Object.fromEntries(names.map(name=>[name,name.replaceAll("/","__")+".mjs"]));
 const acquiredJsx="acquired-jsx-runtime.mjs";
 await copyFile(resolve("scripts/acquired-jsx-runtime.mjs"),resolve(dir,acquiredJsx));
 const sheet="fontawesome.css";
 await copyFile(require.resolve("@fortawesome/fontawesome-svg-core/styles.css"),resolve(dir,sheet));
 const versions=Object.fromEntries(names.map(name=>{const pkg=name.startsWith("@")?name.split("/").slice(0,2).join("/"):name.split("/")[0];return [pkg,dependencies[pkg]??devDependencies[pkg]];}));
 await copyFile(resolve("node_modules/qrcode-generator/dist/qrcode.mjs"),resolve(dir,"qrcode.mjs"));
 modules["qrcode-generator"]="qrcode.mjs";
 versions["qrcode-generator"]=devDependencies["qrcode-generator"];
 const styles={};
 const assets=new Set();
 const families=require("./prototype-fonts.json");
 for(const [family,weights] of Object.entries(families)){
  const pkg="@fontsource/"+family;
  versions[pkg]=devDependencies[pkg];
  for(const weight of weights){
   const spec=pkg+"/"+weight+".css",file=family+"-"+weight+".css";
   const css=await readFile(resolve("node_modules",spec),"utf8");
   const fonts=new Set();
   const modern=css.replace(/, url\([^)]*\.woff\) format\('woff'\)/g,"").replace(/url\(\.\/files\/([a-z0-9-]+\.woff2)\)/g,(_,name)=>{
    fonts.add(name);assets.add(name);
    return "url(./"+name+")";
   });
   for(const name of fonts)
    await copyFile(resolve("node_modules",pkg,"files",name),resolve(dir,name));
   await writeFile(resolve(dir,file),modern);
   styles[spec]=file;
  }
 }
 for(const pkg of ["clipper2-ts","@flatten-js/core","@flatten-js/interval-tree",...Object.keys(families).map(f=>"@fontsource/"+f)]){
  await copyFile(resolve("node_modules",pkg,"LICENSE"),resolve(dir,pkg.replace("/","-")+"-LICENSE.txt"));
 }
 // Module imports need a JavaScript entry even when CSS imports already resolve the sheet.
 for(const [spec,file] of Object.entries({"@fortawesome/fontawesome-svg-core/styles.css":sheet,...styles})){
  const entry=file===sheet?"fontawesome-style.mjs":file+".mjs";
  modules[spec]=entry;
  await writeFile(resolve(dir,entry),"const s=document.createElement('link');s.rel='stylesheet';s.href=new URL("+JSON.stringify("./"+file)+",import.meta.url).href;document.head.append(s);export default s.href;");
 }
 const files=[...new Set([...result.output.map(asset=>asset.fileName),acquiredJsx,sheet,...Object.values(modules),...Object.values(styles),...assets])].sort();
 await writeFile(resolve(dir,"manifest.json"),JSON.stringify({modules,versions,styles,files,acquiredJsx}));
 const old=new Set([...(previous.files||Object.values(previous.modules||{})),...(await readdir(dir)).filter(n=>/^shared-[a-zA-Z0-9_-]+\.mjs$/.test(n))]);
 for(const name of old)if(typeof name==="string"&&/^[a-zA-Z0-9@_.-]+\.(?:mjs|css)$/.test(name)&&!files.includes(name))await unlink(resolve(dir,name)).catch(e=>{if(e.code!=="ENOENT")throw e;});
}finally{await bundle.close();}
