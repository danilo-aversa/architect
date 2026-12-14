import {useEffect,useState} from "react";
import {CommandPalette,type Command} from "./Navigation.js";
import type {DrawerTarget} from "./WorkspaceExperience.js";
import type {ArchitectRoutes} from "./ArchitectShell.js";
import {readPreferences} from "./OperationalModel.js";
import type {IconName} from "./Icon.js";
const entries:[string,string,IconName][]=[["overview","Dashboard","map"],["collaboration","Tasks","tasks"],["chat","Coordinator","chat"],["timeline","Chronology","clock"],["knowledge","Knowledge","library"],["documents","Documents","document"],["architecture","Architecture","architecture"],["ui-ux","Lab","lab"],["settings","Settings","settings"],["repository","Repository","studio"],["github","GitHub","github"],["context","AI context","view"],["registers","Registers","office"]];
export function OperationalPalette({projectId,ready,routes,open,navigate}:{projectId:string|null;ready:boolean;routes:ArchitectRoutes;open:(target:DrawerTarget)=>void;navigate:(target:DrawerTarget)=>void}){
 const [query,setQuery]=useState(""),[results,setResults]=useState<{query:string;items:any[];pending:number;partial:boolean;error:boolean}>({query:"",items:[],pending:0,partial:false,error:false}),[recent,setRecent]=useState<any>(null);
 useEffect(()=>{
  if(!projectId||!ready||!query.trim())return;
  let live=true;const current=query.trim();setResults({query:current,items:[],pending:4,partial:false,error:false});
  const timer=setTimeout(()=>{for(const [kind,method] of [["work","work.list"],["chat","chat.list"],["activity","note.list"],["document","document.list"]])void window.architect.call<{items:any[];nextOffset:number|null}>(method,{projectId,query:current,limit:12,offset:0,archived:false}).then(page=>{
   if(live)setResults(old=>({...old,items:[...old.items,...page.items.filter(v=>!v.archived&&v.status!=="Archived").map(v=>({kind,id:v.id,label:v.title||v.label}))],pending:old.pending-1,partial:old.partial||page.nextOffset!==null}));
  }).catch(()=>{if(live)setResults(old=>({...old,pending:old.pending-1,error:true}));});},160);
  return()=>{live=false;clearTimeout(timer);};
 },[projectId,ready,query]);
 useEffect(()=>{
  if(!projectId||!ready){setRecent(null);return;}let live=true;const load=()=>{const id=readPreferences(projectId).lastWork;if(!id){setRecent(null);return;}void window.architect.call<any>("work.get",{projectId,id}).then(v=>{if(live)setRecent(v.status==="Archived"?null:v);}).catch(()=>{if(live)setRecent(null);});};
  load();window.addEventListener("architect-lab-preferences",load);return()=>{live=false;window.removeEventListener("architect-lab-preferences",load);};
 },[projectId,ready]);
 const commands:Command[]=entries.filter(([key])=>routes[key]&&!routes[key].disabled).map(([key,label,icon])=>({id:key,label,icon,category:"Command",run:routes[key].run}));
 if(ready&&projectId){
  if(recent)commands.unshift({id:"resume",label:"Resume · "+recent.title,icon:"clock",category:"Recent",run:()=>open({kind:"work",id:recent.id})});
  commands.push({id:"notifications",label:"Notifications",icon:"bell",category:"Function",run:()=>open({kind:"notifications"})},{id:"review",label:"Review deliveries",icon:"check",category:"Function",run:()=>open({kind:"reviews"})},{id:"session",label:"Session brief",icon:"clock",category:"Function",run:()=>open({kind:"session"})},{id:"coordination",label:"Inspect unallocated work",icon:"tasks",category:"Function",run:()=>open({kind:"coordination"})});
  if(query.trim()===results.query)for(const item of results.items)commands.push({id:item.kind+":"+item.id,label:item.label,category:"Entity",icon:item.kind==="work"?"tasks":item.kind==="chat"?"chat":"file",run:()=>item.kind==="document"?navigate({kind:"document",id:item.id}):open({kind:item.kind,id:item.id})});
 }
 return <CommandPalette commands={commands} onQuery={setQuery} searching={!!query.trim()&&(results.query!==query.trim()||results.pending>0)} searchNote={results.query===query.trim()&&query.trim()?(results.error?"Some record sources are unavailable.":results.partial?"More matches available in the full sections.":undefined):undefined}/>;
}
