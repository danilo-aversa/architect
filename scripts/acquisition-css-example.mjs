// Disposable React example. Two components import the same class name.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {join} from "node:path";

const path="src/Today.module.css",entry="src/Today.tsx";
const blue="rgb(34, 96, 188)",red="rgb(141, 35, 44)",green="rgb(24, 112, 75)";
const original=`.title {composes: regular from "./type.module.css";color:#2260bc}
@media(max-width:520px){.title{letter-spacing:1px}}
`;
export async function makeBrowserExample(data){
 const root=join(data,"editions");
 const write=(file,text)=>writeFile(join(root,file),text);
 await mkdir(join(root,"src"),{recursive:true});
 await write("index.html",`<!doctype html><html lang="en"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width, initial-scale=1"><title>Editions</title>
 <style>body{background:white;margin:32px}.title{color:purple}</style></head>
 <body><div id="app"></div><script type="module" src="./src/main.tsx"></script></body></html>`);
 await write("src/main.tsx",`import {createRoot} from "react-dom/client";
import {useState} from "react";
import {Today} from "./Today";
import {title} from "./Archive.module.css";
import raw from "./Archive.module.css?raw";
import inline from "./Archive.module.css?inline";
import url from "./Archive.module.css?url";
function App(){
 const [count,setCount]=useState(0);
 return <main><Today/><h2 className={title} data-css={raw===inline?raw:""} data-url={url}>Finished studies</h2>
  <p className="title">In the collection</p>
  <button onClick={()=>setCount(count+1)}>Saved {count}</button></main>;
}
createRoot(document.getElementById("app")).render(<App/>);`);
 await write(entry,`import styles from "./Today.module.css";
export function Today(){
 return <h1 className={styles.title}>On the desk</h1>;
}`);
 await write(path,original);
 await write("src/type.module.css",".regular{font-weight:500}.strong{font-weight:800}\n");
 await write("src/Archive.module.css",".title{color:#8d232c}\n");
 return root;
}

export async function verifyBrowserExample({root,rescan,client,id,preview,screen,observe,snapshot,pickElement,report,until}){
 assert.equal(report.files,6);assert.equal(report.missing,0);
 const colors=()=>observe(`["h1","h2","p"].map(tag=>getComputedStyle(document.querySelector(tag)).color)`);
 assert.deepEqual(await colors(),[blue,red,"rgb(128, 0, 128)"]);
 const css=await observe("document.querySelector('h2').dataset.css");
 assert.equal(css,".title{color:#8d232c}\n");
 assert.equal(await observe("new URL(document.querySelector('h2').dataset.url).search"),"");
 const heading=await pickElement("h1");
 assert.equal(heading.status,"resolved");assert.equal(heading.path,entry);
 const {anchor}=heading;
 const inspect=async(revision,color,extra={})=>{
  const result=await preview(revision,{viewport:"390x844",element:{anchor},...extra});
  assert.equal(result.conditions.readiness.status,"settled");assert.equal(result.element.status,"found");
  assert.equal(result.element.styles.color,color);
 };
 await inspect("1",blue);
 await snapshot("two-titles");
 await observe("document.querySelector('button').click()");await screen("Saved 1");
 const read=revision=>client.call("read_prototype_source",{id,path,revision});
 const edit=async(revision,from,to)=>{
  const source=await read(revision);
  return client.call("edit_prototype_source",{id,revision,requestId:randomUUID(),
   operations:[{op:"put",path,text:source.text.replace(from,to),expectedHash:source.hash}]});
 };
 const weight=()=>observe("getComputedStyle(document.querySelector('h1')).fontWeight");
 assert.equal(await weight(),"500");
 const recolored=await edit("1","#2260bc","#18704b");
 await until(async()=>(await colors())[0]===green,"new title color");
 assert.equal(await observe("document.querySelector('button').innerText"),"Saved 1");
 await inspect(recolored.revision,green);
 console.log("PASS concurrent class names, F1 source, portrait capture and live stylesheet edit preserving React state");
 const bold=await edit(recolored.revision,"regular","strong");
 await until(async()=>await weight()==="800","new CSS module bindings");
 assert.deepEqual(await colors(),[green,red,"rgb(128, 0, 128)"]);
 await inspect(bold.revision,green);await inspect("1",blue);

 await writeFile(join(root,"src/type.module.css"),".regular{font-weight:500}.strong{font-weight:700}\n");
 const generation=await rescan();
 const acquire=(operation,args)=>client.call("acquire_prototype",{id,generation,operation,...args});
 const plan=await acquire("plan",{revision:bold.revision,budgetBytes:18000});
 assert.equal(plan.conflictCount,0);
 const fresh=await acquire("refresh",{revision:bold.revision,planHash:plan.planHash,requestId:randomUUID()});
 assert.equal(fresh.acquisition.parsed,1);
 await until(async()=>await weight()==="700","edited dependency from the repository");
 await inspect(fresh.revision,green);
 const patch=await acquire("diff",{revision:fresh.revision,approvedPaths:[path],budgetBytes:20000});
 assert.match(patch.diff,/composes: strong/);assert.match(patch.diff,/#18704b/);
 assert.doesNotMatch(patch.diff,/data-architect-id|m[a-f0-9]{16}_|diff --git a\/src\/type/);
 execFileSync("git",["apply","--check","-"],{input:patch.diff,cwd:root,windowsHide:true});
 assert.equal(await readFile(join(root,path),"utf8"),original);
 console.log("PASS changed composition, earlier revision, one dependency reanalyzed and source-only CSS diff");

 const library=randomUUID(),consumer=randomUUID();
 const published=await acquire("publish",{id:library,entry,component:"Today",requestId:randomUUID()});
 assert.equal(published.acquisition.missing,0);
 await inspect("1",blue,{id:library});
 await client.call("edit_prototype_source",{id:consumer,name:"Edition",key:"prototype.test."+consumer,requestId:randomUUID(),
  manifest:{kind:"web-module",entry:"shared/architect-component.tsx"},operations:[
   {op:"import",fromId:library,fromRevision:"1",into:"shared"},
   {op:"put",path:"src/type.module.css",text:".regular{color:red!important}"}
  ]});
 await inspect("1",blue,{id:consumer});
 const ref=await client.call("resolve_prototype_element",{reference:"architect:element/"+consumer+"/"+anchor+"?r=1"});
 assert.equal(ref.path,"shared/"+entry);
 console.log("PASS independently published heading, imported CSS composition and pinned source location");
}
