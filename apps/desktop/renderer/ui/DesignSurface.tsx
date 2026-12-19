import {createContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {Button} from "./Buttons.js";
import {FieldInput} from "./Structure.js";

export type DesignToken={category:string;layer:string;values?:Record<string,string>;alias?:string;unit?:string;description?:string};
export type DesignSystem={
 themes:string[];direction:Record<string,string>;tokens:Record<string,DesignToken>;
 overrides:Record<string,Record<string,string>>;redirects:Record<string,string>;
};
export const GuestTheme=createContext("");
export function designValues(data:DesignSystem,theme:string,target=""){
 const values:Record<string,string>=Object.create(null);
 function resolve(name:string):string{
  for(let i=0;i<=32;i++){
   const forced=data.overrides[target]?.[name];
   if(typeof forced==="string")return forced;
   const token=data.tokens[name];
   if(!token)return "";
   if(token.alias){name=token.alias;continue;}
   return (token.values?.[theme]??token.values?.Light??"")+(token.unit||"");
  }
  return "";
 }
 for(const name of Object.keys(data.tokens))values[name]=resolve(name);
 for(const [name,alias] of Object.entries(data.redirects))values[name]=resolve(alias);
 return values;
}
// Font binaries are machine-local. Only family names enter shared project data.
type LocalFace={project:string;name:string;weight:string;bytes:ArrayBuffer};
async function fonts(project:string,face?:LocalFace):Promise<LocalFace[]>{
 const db=await new Promise<IDBDatabase>((ok,fail)=>{
  const open=indexedDB.open("architect-design-fonts",1);
  open.onupgradeneeded=()=>open.result.createObjectStore("fonts",{keyPath:["project","name","weight"]}).createIndex("project","project");
  open.onsuccess=()=>ok(open.result);open.onerror=()=>fail(open.error);
 });
 try{
  return await new Promise<LocalFace[]>((ok,fail)=>{
   const tx=db.transaction("fonts",face?"readwrite":"readonly"),store=tx.objectStore("fonts");
   if(face)store.put(face);
   const request=store.index("project").getAll(project);
   tx.oncomplete=()=>ok(request.result);tx.onabort=()=>fail(tx.error);
  });
 }finally{db.close();}
}
const installed=new Map<string,FontFace>();
async function register(face:LocalFace){
 const family="ar-"+face.project+"-"+face.name.replace(/ /g,"-"),key=family+":"+face.weight;
 const loaded=await new FontFace(family,face.bytes,{weight:face.weight}).load();
 const old=installed.get(key);if(old)document.fonts.delete(old);
 document.fonts.add(loaded);installed.set(key,loaded);return family;
}
const fontEvent="architect-local-font";
export function DesignFile({label,accept,onFile,projectId,fontName,fontWeight,onError}:{label:string;accept:string;onFile:(text:string,name:string)=>void;projectId?:string;fontName?:string;fontWeight?:string;onError:(message:string)=>void}){
 const ref=useRef<HTMLInputElement>(null);
 async function read(file:File){
  try{
   if(projectId){
    if(file.size>8*1024*1024||!/[.](woff2?|otf|ttf)$/i.test(file.name))throw Error("Choose a font up to 8 MiB.");
    const name=fontName?.trim()||file.name.replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9 -]/g," ");
    if(!/^[a-zA-Z0-9 -]{1,64}$/.test(name))throw Error("Use letters, numbers, spaces and hyphens in the font name.");
    const face={project:projectId,name,weight:fontWeight||"400",bytes:await file.arrayBuffer()};
    await register(face);await fonts(projectId,face);window.dispatchEvent(new CustomEvent(fontEvent,{detail:projectId}));onFile("",name);
   }else{
    if(file.size>524288)throw Error("Choose a text file up to 512 KiB.");
    onFile(await file.text(),file.name);
   }
  }catch(e){onError(String(e));}
 }
 return <><input type="file" hidden ref={ref} accept={accept} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void read(file);}}/><Button size="small" onClick={()=>ref.current?.click()}>{label}</Button></>;
}
export function DesignDownload({filename,text,label}:{filename:string;text:string;label:string}){
 function download(){
  const url=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),20000);
 }
 return <Button disabled={!text} size="small" onClick={download}>{label}</Button>;
}
export function DesignColor({value,label,onChange}:{value:string;label:string;onChange?:(value:string)=>void}){
 const safe=CSS.supports("color",value)?value:"transparent";
 if(!onChange)return <span className="design-chip" style={{backgroundColor:safe}} title={value}/>;
 return <span className="design-chip" style={{backgroundColor:safe}}><FieldInput aria-label={label} type="color" value={/^#[0-9a-f]{6}$/i.test(value)?value:"#000000"} onChange={e=>onChange(e.target.value)}/></span>;
}
export function useDesignSystem(projectId:string){
 const [saved,setSaved]=useState<{project:string;data:DesignSystem}>();
 useEffect(()=>{
  let live=true,ticket=0;
  function refresh(){
   const current=++ticket;
   void window.architect.call<{active:boolean;data:DesignSystem}>("project.query",{projectId,view:"foundations",profile:"workspace"}).then(r=>{
    if(live&&current===ticket)setSaved(r?.active?{project:projectId,data:r.data}:undefined);
   }).catch(()=>{if(live&&current===ticket)setSaved(undefined);});
  }
  refresh();const off=window.architect.onArchitectureChanged(v=>{if(v.projectId===projectId)refresh();});
  return()=>{live=false;off();};
 },[projectId]);
 return saved?.project===projectId?saved.data:undefined;
}
export function DesignSurface({projectId,target="",data:system,theme,children}:{projectId:string;target?:string;data?:DesignSystem;theme:string;children:ReactNode}){
 const [faces,setFaces]=useState<Record<string,string>>({});
 const root=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  if(!system)return;
  let live=true;
  const refresh=async()=>{
   const all=await fonts(projectId);const map:Record<string,string>={};
   for(const face of all){if(!live)return;map[face.name]=await register(face);}
   if(live)setFaces(map);
  };
  const load=()=>void refresh().catch(()=>{});
  load();window.addEventListener(fontEvent,load);return()=>{live=false;window.removeEventListener(fontEvent,load);};
 },[projectId,!!system]);
 const vars=useMemo(()=>{
  const result:Record<string,string>={};
  if(!system)return result;
  const values=designValues(system,theme,target);
  for(const [name,val] of Object.entries(values)){
   if(!/^[a-zA-Z0-9._-]{1,96}$/.test(name)||!val||val.length>264||!/^[\p{L}\p{N} #,.%()_+/'"-]+$/u.test(val)||/url|image-set|(?:image|var|attr|element)\s*\(|expression|\/\*/i.test(val))continue;
   const first=val.split(",")[0].trim();
   result["--"+name.replaceAll(".","-")]=Object.hasOwn(faces,first)?faces[first]+", "+val:val;
  }
  return result;
 },[system,theme,target,faces]);
 useLayoutEffect(()=>{
  const host=root.current;
  if(!host||!system)return;
  const touched=new Set<HTMLElement>();
  function paint(){
   for(const el of [host!,...host!.querySelectorAll<HTMLElement>("[data-preview-theme],[data-specimen-theme],.wb-shell")]){
    if(touched.has(el))continue;
    touched.add(el);
    for(const [k,v] of Object.entries(vars))el.style.setProperty(k,v);
   }
  }
  paint();const obs=new MutationObserver(paint);obs.observe(host,{childList:true,subtree:true});
  return()=>{obs.disconnect();for(const el of touched)for(const k of Object.keys(vars))el.style.removeProperty(k);};
 },[vars,!!system]);
 const css=system?":root{"+Object.entries(vars).map(([k,v])=>k+":"+v+" !important;").join("")+"}":"";
 return <GuestTheme.Provider value={css}><div ref={root} className="design-scope" data-styled={!!system}>{children}</div></GuestTheme.Provider>;
}
