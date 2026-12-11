// Build only the application's pinned browser dependencies. Prototype sources are
// never loaded as tooling or Node modules, either here or in the installed app.
import {rolldown} from "rolldown";
import {createRequire} from "node:module";
import {mkdir, writeFile, copyFile, readFile, readdir, unlink} from "node:fs/promises";
import {resolve} from "node:path";
// Discover the same production exports that Rolldown puts in the browser bundle.
process.env.NODE_ENV="production";
const require=createRequire(import.meta.url);
const {dependencies}=require("../package.json");
const names=["react","react/jsx-runtime","react-dom","react-dom/client",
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
   return "import * as ns from "+JSON.stringify(entry.replaceAll("\\","/"))+";\nexport default (ns.default ?? ns);\n"+exports.map(k=>"export const "+k+" = ns."+k+";").join("\n");
  }}]
});
const dir=resolve("build/prototype-vendor");
try{
 await mkdir(dir,{recursive:true});
 const previous=await readFile(resolve(dir,"manifest.json"),"utf8").then(JSON.parse).catch(()=>({}));
 const result=await bundle.write({dir,format:"es",minify:true,entryFileNames:"[name].mjs",chunkFileNames:"shared-[hash].mjs"});
 const modules=Object.fromEntries(names.map(name=>[name,name.replaceAll("/","__")+".mjs"]));
 const sheet="fontawesome.css";
 await copyFile(require.resolve("@fortawesome/fontawesome-svg-core/styles.css"),resolve(dir,sheet));
 modules["@fortawesome/fontawesome-svg-core/styles.css"]="fontawesome-style.mjs";
 await writeFile(resolve(dir,"fontawesome-style.mjs"),"const s=document.createElement('link');s.rel='stylesheet';s.href=new URL('./fontawesome.css',import.meta.url).href;document.head.append(s);export default s.href;");
 const versions=Object.fromEntries(names.map(name=>{const pkg=name.startsWith("@")?name.split("/").slice(0,2).join("/"):name.split("/")[0];return [pkg,dependencies[pkg]];}));
 const files=[...new Set([...result.output.map(asset=>asset.fileName),sheet,"fontawesome-style.mjs"])].sort();
 await writeFile(resolve(dir,"manifest.json"),JSON.stringify({modules,versions,files}));
 const old=new Set([...(previous.files||Object.values(previous.modules||{})),...(await readdir(dir)).filter(n=>/^shared-[a-zA-Z0-9_-]+\.mjs$/.test(n))]);
 for(const name of old)if(typeof name==="string"&&/^[a-zA-Z0-9@_.-]+\.(?:mjs|css)$/.test(name)&&!files.includes(name))await unlink(resolve(dir,name)).catch(e=>{if(e.code!=="ENOENT")throw e;});
}finally{await bundle.close();}
