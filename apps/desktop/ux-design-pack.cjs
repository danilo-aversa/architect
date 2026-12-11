// Read only the fixed, bundled design pack generated from the real fixture renderer.
// All imports are authored records in the explicitly selected project; existing
// canonical keys (including archived records) are never replaced.
const {join,resolve}=require("node:path");
const {readFile,mkdtemp,writeFile,rm}=require("node:fs/promises");
const {randomUUID,createHash}=require("node:crypto");
const ROOT=resolve(__dirname,"../../build/renderer/architect-design-pack");
const TITLES={overview:"Overview","design-gallery":"Design gallery","design-viewer":"Design viewer",knowledge:"Knowledge",documents:"Documents",architecture:"Architecture","ui-ux":"UI/UX",registers:"Registers",repository:"Repository","work-items":"Work items","chat-coordinator":"Chat Coordinator",github:"GitHub",chronology:"Chronology","ai-local":"Local connection","ai-remote":"Remote connection","ai-inspector":"Context inspector",settings:"Settings",archive:"Archive","project-settings":"Project settings","new-project":"New project",maintenance:"Maintenance", "prototype-studio":"Prototype Studio"};
const THEMES=["dark","light"];
const validVersion=v=>typeof v==="string"&&/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(v);
function readPack(raw){
 const p=JSON.parse(raw);
 if(p.format!=="architect-design-pack"||p.version!==1||!validVersion(p.appVersion)||!Array.isArray(p.layouts))throw Error("Invalid packaged Architect design library");
 const seen=new Set();
 for(const x of p.layouts){
  if(!Object.hasOwn(TITLES,x.id)||!THEMES.includes(x.theme)||x.file!==x.theme+"-"+x.id+".png"||!Array.isArray(x.nodes)||!Number.isInteger(x.width)||!Number.isInteger(x.height)||x.width<320||x.height<240||seen.has(x.theme+":"+x.id))throw Error("Invalid packaged screen");
  seen.add(x.theme+":"+x.id);
  if(!x.nodes.length)throw Error("Empty packaged screen");
 }
 for(const theme of THEMES)for(const id of Object.keys(TITLES))if(!seen.has(theme+":"+id))throw Error("Missing packaged screen: "+theme+" "+id);
 return p;
}
async function index(core,projectId){
 const byKey=new Map();
 for(const archived of [false,true]){
  let offset=0;
  while(offset!==null){
   const page=await core.call("architecture.list",{projectId,domain:"ui",query:"",limit:30,offset,archived});
   for(const v of page.items)if(v.uiKey)byKey.set(v.uiKey,{...v,archived});
   if(page.nextOffset!==null&&page.nextOffset<=offset)throw Error("Invalid catalogue pagination");
   offset=page.nextOffset;
  }
 }
 return byKey;
}
function layer(n,screen,byKey,rect=n.rect,targetScreen=""){
 const entry=byKey.get(n.componentKey);
 const {kind,label,value,variant,state,appearance,visual,icon}=n;
 return {id:randomUUID(),kind,label,value,variant,state,appearance,visual,icon:icon||"",screen,rect,targetScreen,...(entry&&!entry.archived&&entry.status!=="Retired"?{componentKey:entry.uiKey,componentRevision:entry.revision}:{})};
}
function visualSampleScore(n){return (n.visual==="button"||n.visual==="input"||n.visual==="select"||n.visual==="checkbox"?100:0)+Math.min(n.rect.width,300)*Math.min(n.rect.height,100)/1000+(n.value?10:0);}
function chooseSamples(layouts,byKey){
 const samples=new Map();
 for(const x of layouts)for(const n of x.nodes){
  const entry=byKey.get(n.componentKey);
  if(!entry||entry.archived||entry.status==="Retired"||!["Primitive","Component","Layout","Pattern"].includes(entry.uiSubtype))continue;
  if(n.visual==="box"&&n.rect.width>900&&n.rect.height>500)continue;
  const previous=samples.get(n.componentKey);
  if(!previous||visualSampleScore(n)>visualSampleScore(previous))samples.set(n.componentKey,n);
 }
 return samples;
}
function textNode(label,value,screen,rect,size=16){
 return {id:randomUUID(),kind:"Text",label,value,variant:"secondary",state:"Default",screen,rect,appearance:{fontSize:size},visual:"text"};
}
function gallery(layouts,byKey,theme){
 const samples=chooseSamples(layouts,byKey),entries=[...byKey.values()].filter(e=>!e.archived&&e.status!=="Retired"&&["Primitive","Component","Layout","Pattern"].includes(e.uiSubtype)&&e.uiKey.startsWith("component.")).sort((a,b)=>a.name.localeCompare(b.name));
 const frames=[],nodes=[];
 for(const entry of entries){
  // Keys are unique; names can repeat in authored catalogues.
  const name=entry.uiKey.slice(0,64),frame={name,width:1320,height:850,background:theme==="dark"?"#20242c":"#f2f4f7"};
  frames.push(frame);
  const fg=theme==="dark"?"#dce4ef":"#20242c";
  const title=textNode(entry.name,entry.name,name,{x:40,y:35,width:1200,height:42},28);title.appearance.color=fg;nodes.push(title);
  const descriptor=textNode(entry.uiKey,entry.uiKey+" · r"+entry.revision,name,{x:40,y:90,width:1200,height:24},14);descriptor.appearance.color=fg;nodes.push(descriptor);
  const sample=samples.get(entry.uiKey);
  if(sample){
   const w=Math.min(sample.rect.width,1220),h=Math.min(sample.rect.height,640);
   nodes.push(layer(sample,name,byKey,{x:40,y:150,width:w,height:h}));
   const hint=textNode("Observed specimen","Observed editable specimen from the actual fixture renderer",name,{x:40,y:810,width:1200,height:24},14);hint.appearance.color=fg;nodes.push(hint);
  }else{
   // Do not invent a visual implementation for a non-observed component.
   const hint=textNode("Declared component", "Source-defined catalogue component; no isolated visual specimen in this capture set.",name,{x:40,y:150,width:1200,height:64},18);hint.appearance.color=fg;nodes.push(hint);
   if(entry.description){const description=textNode("Usage",entry.description,name,{x:40,y:230,width:1200,height:100},16);description.appearance.color=fg;nodes.push(description);}
  }
 }
 return {frames,nodes,initialScreen:frames[0]?.name||"",observed:samples.size};
}
async function importPack({core,projectId,temp,root=ROOT}){
 const manifest=await readFile(join(root,"pack.json"),"utf8");
 const pack=readPack(manifest);
 const build=/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(pack.sourceCommit)?pack.sourceCommit.slice(0,16):createHash("sha256").update(manifest).digest("hex").slice(0,16);
 // Seed all shared components and existing source-defined usage/contract records.
 const seed=await core.call("architecture.ui.seed",{projectId});
 const byKey=await index(core,projectId);
 const version=pack.appVersion.toLowerCase(),created=[],skipped=[],observed=[];
 const directory=await mkdtemp(join(temp,"architect-design-pack-"));
 try{
  for(const theme of THEMES){
   const layouts=pack.layouts.filter(x=>x.theme===theme);
   const screenKey="prototype.architect."+version+"."+build+"."+theme+".screens";
   const elementKey="prototype.architect."+version+"."+build+"."+theme+".elements";
   if(byKey.has(screenKey))skipped.push(screenKey);
   else{
    const frames=[],nodes=[],assets=[];
    for(const x of layouts){
     const screen=TITLES[x.id];
     frames.push({name:screen,width:x.width,height:x.height,background:x.background});
     for(const n of x.nodes){
      // Only wire explicit, known navigation labels. Other controls are simulations.
      const target=n.visual==="button"&&Object.values(TITLES).includes(n.navLabel)?n.navLabel:"";
      nodes.push(layer(n,screen,byKey,n.rect,target));
     }
     const bytes=await readFile(join(root,x.file));
     // Packaged paths can be inside app.asar: use Electron's fs and copy to
     // a private temporary file before passing it to the native Rust asset store.
     const path=join(directory,x.file);await writeFile(path,bytes,{flag:"wx",mode:0o600});
     const receipt=await core.call("architecture.ui.asset.import",{projectId,path});
     if(receipt.hash!==createHash("sha256").update(bytes).digest("hex"))throw Error("Reference image fingerprint mismatch");
     if(!assets.some(a=>a.hash===receipt.hash))assets.push({hash:receipt.hash,caption:screen+" · "+theme+" · Architect "+pack.appVersion+" · observed renderer",markers:[]});
    }
    const saved=await core.call("architecture.save",{projectId,id:randomUUID(),kind:"UI pattern",name:"Architect "+pack.appVersion+" ("+build.slice(0,8)+") — "+theme+" screens",status:"Implemented",description:"Editable reconstruction of the installed Architect renderer, with synthetic data. Original screenshots are stored as independent evidence.",model:{ui:{subtype:"Prototype",key:screenKey,provenance:"Observed",framework:"React",libraryVersion:pack.appVersion,theme:theme==="dark"?"Dark":"Light",viewport:"1320x850",sourceReference:"apps/desktop/renderer/main.tsx",observations:"Source commit: "+pack.sourceCommit+". Captured geometry is an approximation of the observed screen; PNG references preserve the exact captured pixels. Only visible fixture states and selected navigation are simulated.",frames,nodes,initialScreen:"Overview",assets}}});
    created.push({id:saved.id,revision:saved.revision,key:screenKey,frames:frames.length,nodes:nodes.length});
   }
   if(byKey.has(elementKey))skipped.push(elementKey);
   else{
    const g=gallery(layouts,byKey,theme);
    if(!g.frames.length)throw Error("Architect component catalogue was not populated");
    const saved=await core.call("architecture.save",{projectId,id:randomUUID(),kind:"UI pattern",name:"Architect "+pack.appVersion+" ("+build.slice(0,8)+") — "+theme+" element library",status:"Implemented",description:"One screen per shared UI component. Observed samples are reusable editable layers; source-defined components without visible samples are marked explicitly.",model:{ui:{subtype:"Prototype",key:elementKey,provenance:"Declared",framework:"React",libraryVersion:pack.appVersion,theme:theme==="dark"?"Dark":"Light",sourceReference:"apps/desktop/renderer/ui/index.ts",observations:"Observed specimens use the selected renderer and exact local catalogue revisions. Non-observed component records retain their original declared contract; no invented implementation.",frames:g.frames,nodes:g.nodes,initialScreen:g.initialScreen}}});
    created.push({id:saved.id,revision:saved.revision,key:elementKey,frames:g.frames.length,nodes:g.nodes.length});observed.push({theme,components:g.observed});
   }
  }
  return {version:pack.appVersion,catalogueCreated:seed.created,catalogueTotal:seed.total,created,skipped,observed};
 }finally{await rm(directory,{recursive:true,force:true});}
}
module.exports={importPack,readPack,TITLES,chooseSamples,gallery};
