"use strict";
// This process runs only after explicit trusted-developer execution consent.
// Vite runs outside Architect's trusted process and uses the staged project.
const fs=require("node:fs"),path=require("node:path"),{pathToFileURL}=require("node:url"),{createRequire}=require("node:module");
const {inspect}=require("./ucs-auto-analysis.cjs");
(async()=>{
 const request=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
 if(request.operation==="inspect"){const result=inspect(request);fs.writeFileSync(request.output,JSON.stringify(result));return;}
 if(request.operation!=="build")throw Error("Unknown acquisition worker operation");
 const root=fs.realpathSync.native(request.root),projectRequire=createRequire(path.join(root,"package.json")),vite=await import(pathToFileURL(projectRequire.resolve("vite")).href);
 const ts=require(request.compilerPath);
 let aliases={};const config=path.join(root,"tsconfig.json");
 if(fs.existsSync(config)){const v=ts.parseConfigFileTextToJson(config,fs.readFileSync(config,"utf8")).config?.compilerOptions||{},base=path.resolve(root,v.baseUrl||".");for(const [k,list] of Object.entries(v.paths||{})){if(k.endsWith("/*")&&Array.isArray(list)&&typeof list[0]==="string"&&list[0].endsWith("/*")){const target=path.resolve(base,list[0].slice(0,-2));if(target.startsWith(root+path.sep))aliases[k.slice(0,-2)]=target;}}}
 // Never load the target's Vite config automatically. A project with custom
 // plugins/defines needs a deliberate trusted adapter extension.
 await vite.build({root,configFile:false,publicDir:false,logLevel:"error",base:"./",resolve:{alias:aliases},define:{"process.env.NODE_ENV":JSON.stringify("production")},build:{outDir:request.output,emptyOutDir:true,assetsInlineLimit:10000000,minify:false,target:"es2022",rollupOptions:{input:fs.realpathSync.native(path.join(root,request.entry))}}});
})().catch(e=>{console.error(e?.stack||String(e));process.exitCode=1;});
