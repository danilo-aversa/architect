import {createContext,useContext,useEffect,useState,type ReactNode} from "react";
import {MasterDetail as Grid,masterDetailContract,type MasterDetailProps} from "../../../../crates/core/templates/layout-master-detail/ui/MasterDetail.js";
export {workspaceIndexRailScope} from "../../../../crates/core/templates/layout-master-detail/ui/MasterDetail.js";
const SpatialContract=createContext(masterDetailContract);
export function SpatialContractProvider({children,projectId}:{children:ReactNode;projectId:string|null}){
 const [current,setCurrent]=useState<{projectId:string;value:typeof masterDetailContract}>();
 useEffect(()=>{
  if(!projectId)return;
  let active=true,reading=false,pending=false,last="";
  async function refresh(){
   if(!active||!projectId)return;
   if(reading){pending=true;return}
   reading=true;
   try{
    type Owner={uiKey?:string;uiSourceComponent?:boolean;id:string;revision:number};
    let offset:number|null=0,owner:Owner|undefined;
    while(active&&offset!==null&&!owner){
     const page:{items:Owner[];nextOffset:number|null}=await window.architect.call("architecture.list",{projectId,domain:"ui",query:masterDetailContract.key,limit:30,offset});
     owner=page.items.find(i=>i.uiKey===masterDetailContract.key&&i.uiSourceComponent);
     offset=page.nextOffset??null;
    }
    if(!active)return;
    if(!owner){last="";setCurrent(undefined);return}
    const stamp=owner.id+":"+owner.revision;
    if(stamp===last)return;
    const source=await window.architect.call<{text:string}>("architecture.prototype.source.read",{projectId,id:owner.id,revision:owner.revision,path:"spatial-layout.json"});
    const value=JSON.parse(source.text);
    if(value?.header)value.header.paddingInline??=masterDetailContract.header.paddingInline;
    function valid(base:unknown,v:unknown):boolean{
     if(typeof base==="number")return typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=8192;
     if(base&&typeof base==="object")return !!v&&typeof v==="object"&&Object.entries(base).every(([k,b])=>valid(b,Reflect.get(v,k)));
     return base===v;
    }
    if(!valid(masterDetailContract,value)||value.version!==1||!value.rail.step||value.rail.min>value.rail.default||value.rail.default>value.rail.max)return;
    if(active){last=stamp;setCurrent({projectId,value})}
   }catch{/* Keep the last valid geometry during a concurrent revision or offline use. */}
   finally{reading=false;if(pending){pending=false;void refresh()}}
  }
  void refresh();
  let timer:number|undefined;
  const unsubscribe=window.architect.onArchitectureChanged(change=>{
   if(change.projectId!==projectId)return;
   clearTimeout(timer);
   timer=window.setTimeout(refresh,100);
  });
  window.addEventListener("focus",refresh);
  return ()=>{active=false;unsubscribe();clearTimeout(timer);window.removeEventListener("focus",refresh)};
 },[projectId]);
 return <SpatialContract.Provider value={current?.projectId===projectId?current.value:masterDetailContract}>{children}</SpatialContract.Provider>;
}
export function MasterDetail(props:MasterDetailProps){
 const contract=useContext(SpatialContract);
 return <Grid contract={contract} {...props}/>;
}
