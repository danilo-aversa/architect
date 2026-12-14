import {useEffect,useLayoutEffect,useMemo,useRef,useState,Fragment,type ReactNode} from "react";
import {useOverviewPreferences,readReviews,activityIcon,prefKey} from "./OperationalModel.js";
import {Button,Layout,Text,Panel,ScrollableContent,WorkspacePage,type WorkspaceTabOptions,type IconName} from "./index.js";
import {Icon} from "./OutlineIcon.js";
import {useWorkspaceExperience,ChromeButton,type DrawerTarget} from "./WorkspaceExperience.js";
import {WorkspaceSplit} from "./WorkspaceSplit.js";
import type {McpStatus} from "./McpStatus.js";
import "../styles/overview-dashboard.css";

type Work={id:string;revision?:string;workId?:string;title:string;status:string;priority?:string;owner?:string;area?:string;objective?:string;nextAction?:string;links?:string;updatedAt?:string};
type Slot={id:string;conversationId?:string;latestDelivery?:{id:string;conversationId:string;at:string;payload:{outcome?:string;result?:string;nextAction?:string}}|null;label:string;area:string;role:string;availability:string;revision:string;updatedAt?:string;assignmentId?:string|null;currentAssignment?:{payload?:{workIds?:string[];brief?:string}}|null;linkedWorkItems?:{id:string;workId:string;title:string;status:string}[]};
type Event={id:string;title:string;kind:string;activityType?:string;relatedWorkId?:string;summary?:string;date:string|null;superseded?:boolean};
type Page<T>={items:T[];nextOffset:number|null};
type Bounded<T>={items:T[];complete:boolean};
type Slice<T>={value?:T;pending:boolean;error?:string};
type Data={counts:Slice<Record<string,number>>;work:Slice<Bounded<Work>>;done:Slice<Bounded<Work>>;chats:Slice<Bounded<Slot>>;events:Slice<Event[]>};
type Props={projectId:string|null;ready:boolean;error:string;connections:Partial<Record<"local"|"remote",McpStatus>>;lastRequest?:{mode:string;at:string};tabs?:WorkspaceTabOptions;onWork:(id:string|null,filter?:string,create?:boolean)=>void;onChat:(id:string|null,filter?:string)=>void;onHistory:()=>void};
const api=()=>window.architect;
const blank=():Data=>({counts:{pending:true},work:{pending:true},done:{pending:true},chats:{pending:true},events:{pending:true}});
const workRank:Record<string,number>={Urgent:3,High:2,Normal:1,Low:0};
const slotRank:Record<string,number>={Busy:0,Reserved:1,Free:2,Suspended:3};
const isPriority=(w:Work)=>(workRank[w.priority||"Normal"]??1)>=2;
const compareWork=(a:Work,b:Work)=>(workRank[b.priority||"Normal"]??1)-(workRank[a.priority||"Normal"]??1)||Number(b.status==="In progress")-Number(a.status==="In progress")||(a.workId||a.id).localeCompare(b.workId||b.id,undefined,{numeric:true});
const sortSlots=(a:Slot,b:Slot)=>(slotRank[a.availability]??4)-(slotRank[b.availability]??4)||a.label.localeCompare(b.label,undefined,{numeric:true});
const reason=(e:unknown)=>e instanceof Error?e.message:String(e);
async function pages<T extends {id:string}>(method:string,args:Record<string,unknown>,max:number):Promise<Bounded<T>>{
 const items=new Map<string,T>();let offset=0;
 for(let page=0;page<20;page++){
  const result=await api().call<Page<T>>(method,{...args,offset,limit:80});
  if(!Array.isArray(result.items))throw Error("Invalid project response");
  for(const item of result.items)if(items.size<max||items.has(item.id))items.set(item.id,item);
  if(result.nextOffset===null)return {items:[...items.values()],complete:items.size<max||offset+result.items.length<=max};
  if(items.size>=max)return {items:[...items.values()],complete:false};
  if(!Number.isSafeInteger(result.nextOffset)||result.nextOffset<=offset)throw Error("Invalid project page continuation");
  offset=result.nextOffset;
 }
 return {items:[...items.values()],complete:false};
}
function tone(state:string){
 if(["Done","Free","Enabled"].includes(state))return "success";
 if(["In progress","Busy"].includes(state))return "info";
 if(state==="Suspended")return "muted";
 if(["Urgent","Reserved","High","Different project"].includes(state))return "warning";
 if(["Error","Failed","Unavailable"].includes(state))return "danger";
 return "neutral";
}
function State({label}:{label:string}){return <span className="ov-state" data-tone={tone(label)}><span className="ov-dot" aria-hidden="true"/><span>{label}</span></span>;}
function CompactEmpty({icon,children,action}:{icon:IconName;children:ReactNode;action?:ReactNode}){
 return <Layout className="ov-empty"><Icon name={icon}/><Text>{children}</Text>{action}</Layout>;
}
function LoadingRows({count=3,kind="detail"}:{count?:number;kind?:"work"|"chat"|"activity"|"detail"}){
 return <Layout className={"ov-skeleton ov-skeleton-"+kind} role="status" aria-label="Loading project data">{Array.from({length:count},(_,i)=><span key={i} aria-hidden="true"/>)}</Layout>;
}
function SourceNotice({slice,ready,retry}:{slice:Slice<unknown>;ready:boolean;retry:()=>void}){
 if((ready&&!slice.error)||slice.value===undefined)return null;
 return <Layout className="ov-source-notice" role="status"><Icon name="warning"/><Text>{slice.value!==undefined?"Last available data · ":""}{!ready?"Core unavailable":"Refresh failed"}</Text>{ready&&<Button size="small" variant="link" onClick={retry}>Retry</Button>}</Layout>;
}
function OpenAll({label,anchor,onClick,disabled=false}:{label:string;anchor:string;onClick:()=>void;disabled?:boolean}){
 return <ChromeButton anchor={anchor} label={label} icon="next" disabled={disabled} onClick={onClick}/>;
}
function Metric({label,anchor,value,state,icon,onClick,disabled,pending,stale,selected,highlighted,onPoint}:{label:string;anchor:string;value?:string|number;state:string;icon:IconName;onClick:()=>void;disabled:boolean;pending?:boolean;stale?:boolean;selected?:boolean;highlighted?:boolean;onPoint?:(active:boolean)=>void}){
 const display=value===undefined?"—":value;
 return <Button data-architect-id={anchor} className="ov-metric" data-tone={tone(state)} variant="link" disabled={disabled} onClick={onClick} aria-pressed={!!selected} data-highlighted={!!highlighted} onMouseEnter={()=>onPoint?.(true)} onMouseLeave={()=>onPoint?.(false)} onFocus={()=>onPoint?.(true)} onBlur={()=>onPoint?.(false)} aria-label={label+": "+(value===undefined?(pending?"Loading":"Unavailable"):value)+(stale?", last available":"")} title={stale?"Last available count":selected?"Clear "+label.toLowerCase()+" filter":"Filter "+label.toLowerCase()}>
  <span className="ov-metric-caption"><Icon name={icon}/>{label}</span>
  <span className="ov-metric-number" data-architect-id={anchor+".count"} key={String(display)}>{display}</span>
  <span className="ov-metric-affordance" aria-hidden="true"><Icon name={selected?"close":"down"}/></span>
  {stale&&value!==undefined?<small>Last available</small>:value===undefined?<small>{pending&&!stale?"Loading":"Unavailable"}</small>:null}
 </Button>;
}
type DistributionPart={label:string;value:number;color:string};
function Distribution({parts,label,slots,selected,highlighted,onFilter,onPoint,onSlot,slotPoint}:{parts:DistributionPart[];label:string;slots?:Slot[];selected:string;highlighted:string;onFilter:(s:string)=>void;onPoint:(s:string)=>void;onSlot?:(s:Slot,el:HTMLElement)=>void;slotPoint?:(s:string|null)=>void}){
 const sum=parts.reduce((a,b)=>a+b.value,0);
 const description=label+": "+parts.map(p=>p.label+" "+p.value).join(", ");
 const individual=!!slots&&sum>0&&sum<=32;


 return <div className={"ov-distribution"+(individual?" ov-slot-distribution":"")} role="group" aria-label={description} onKeyDown={event=>{const buttons=[...event.currentTarget.querySelectorAll<HTMLButtonElement>(".ov-chart-segment")];const index=buttons.indexOf(document.activeElement as HTMLButtonElement);if(index<0||!buttons.length)return;if(event.key==="Enter"||event.key===" "){event.preventDefault();event.stopPropagation();if(!event.repeat)buttons[index].click();return;}if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;event.preventDefault();event.stopPropagation();const next=event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+(event.key==="ArrowLeft"?-1:1)+buttons.length)%buttons.length;buttons[next].focus();}}>
  {sum>0?(individual?parts.flatMap(p=>slots!.filter(s=>s.availability===p.label).map(s=><button type="button" className="ov-chart-segment" data-part={p.color} data-architect-id="overview.chart.slot" data-architect-instance={s.id} data-highlighted={highlighted===p.label} data-selected={selected===p.label} key={s.id} title={s.label+" · "+s.availability} aria-label={s.label+" · "+s.availability} onMouseEnter={()=>{onPoint(p.label);slotPoint?.(s.id);}} onMouseLeave={()=>{onPoint("");slotPoint?.(null);}} onFocus={()=>{onPoint(p.label);slotPoint?.(s.id);}} onBlur={()=>{onPoint("");slotPoint?.(null);}} onClick={e=>onSlot?.(s,e.currentTarget)}><span/></button>)):parts.filter(p=>p.value>0).map(p=><button type="button" className="ov-chart-segment" data-architect-id={slots?"overview.chart.capacity":"overview.chart.work"} data-architect-instance={p.label} data-part={p.color} data-highlighted={highlighted===p.label} data-selected={selected===p.label} aria-pressed={selected===p.label} key={p.label} style={{flexGrow:p.value}} title={p.label+": "+p.value+" of "+sum} aria-label={p.label+": "+p.value+" of "+sum} onMouseEnter={()=>onPoint(p.label)} onMouseLeave={()=>onPoint("")} onFocus={()=>{onPoint(p.label);}} onBlur={()=>onPoint("")} onClick={()=>onFilter(p.label)}><span/></button>)):<span className="ov-distribution-empty"/>}
 </div>;
}
function shortDate(value:string|null){
 if(!value)return "Undated";
 const d=new Date(value);if(!Number.isFinite(d.getTime()))return value;
 return new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",timeZone:"UTC"}).format(d);
}
function requestTime(value:string){const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"}):value;}
function useData(projectId:string|null,ready:boolean,workFilter:string){
 const [data,setData]=useState<Data>(blank),[generation,refresh]=useState(0);
 useEffect(()=>{
  if(!projectId||!ready)return;
  let live=true,timer:ReturnType<typeof setTimeout>;
  function load<K extends keyof Data>(key:K,task:()=>Promise<NonNullable<Data[K]["value"]>>){
   setData(s=>({...s,[key]:{...s[key],pending:true,error:undefined}}));
   void task().then(value=>{if(live)setData(s=>({...s,[key]:{value,pending:false}}));}).catch(e=>{if(live)setData(s=>({...s,[key]:{...s[key],pending:false,error:reason(e)}}));});
  }
  load("counts",async()=>(await api().call<{counts:Record<string,number>}>("work.summary",{projectId})).counts);
  load("work",async()=>{
   const [active,open]=await Promise.all([pages<Work>("work.list",{projectId,status:"In progress"},500),pages<Work>("work.list",{projectId,status:"Open"},500)]);
   return {items:[...active.items,...open.items].sort(compareWork),complete:active.complete&&open.complete};
  });
  load("chats",async()=>{
   const base=await pages<Slot>("chat.list",{projectId},320);
   const items=base.items.slice();
   // Only hydrate a bounded set when the list contract omits assignment data.
   // Never infer a relationship from the free-text owner.
   const missing=items.map((s,i)=>({s,i})).filter(({s})=>s.linkedWorkItems===undefined&&s.currentAssignment===undefined).slice(0,24);
   for(let i=0;i<missing.length;i+=6)await Promise.all(missing.slice(i,i+6).map(async({s,i})=>{try{const detail=await api().call<Slot>("chat.get",{projectId,id:s.id});if(detail.revision===s.revision)items[i]=detail;}catch{}}));
   return {...base,items};
  });
  load("events",async()=>(await api().call<Page<Event>>("chronology.list",{projectId,archived:false,limit:12})).items);
  const changed=(c:{projectId:string})=>{if(c.projectId!==projectId)return;clearTimeout(timer);timer=setTimeout(()=>refresh(v=>v+1),90);};
  const off=[api().onCollaborationChanged(changed),api().onKnowledgeChanged(changed)];
  return()=>{live=false;clearTimeout(timer);off.forEach(fn=>fn());};
 },[projectId,ready,generation]);
 useEffect(()=>{
  if(!projectId||!ready||workFilter!=="Done")return;
  let live=true;setData(s=>({...s,done:{...s.done,pending:true,error:undefined}}));
  void pages<Work>("work.list",{projectId,status:"Done"},500).then(value=>{if(live)setData(s=>({...s,done:{value,pending:false}}));}).catch(e=>{if(live)setData(s=>({...s,done:{...s.done,pending:false,error:reason(e)}}));});
  return()=>{live=false;};
 },[projectId,ready,workFilter,generation]);
 return {data,reload:()=>refresh(v=>v+1),generation};
}

function ownerLabel(owner?:string){if(!owner?.trim())return "Unassigned";return owner.split(/\s+[—–]\s+/)[0]||owner;}
/** Animate the actual panel body height, without cloning interactive rows or
 * coupling the independent columns. Rebase interrupted animations; skip
 * first mount, project switches, hidden panes, and viewport reflow. */
function useOverviewListMotion(projectId:string|null,work:string,chats:string,activity:string){
 const previous=useRef(new Map<string,{signature:string;height:number;width:number;viewport:number;project:string|null}>());
 useLayoutEffect(()=>{
  const root=document.querySelector<HTMLElement>(".overview-dashboard");
  if(!root)return;
  const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  for(const [anchor,signature] of [["main.panel.5",work],["overview.chats",chats],["main.panel.24",activity]]){
   const el=root.querySelector<HTMLElement>('[data-architect-id="'+anchor+'"] > .wb-panel-body');
   if(!el||!el.getClientRects().length){previous.current.delete(anchor);continue;}
   const old=previous.current.get(anchor);
   const running=el.getAnimations().find(animation=>animation.id==="overview-list-resize");
   const changed=old?.signature!==signature;
   if(!changed&&running&&!reduced)continue;
   const from=running?parseFloat(getComputedStyle(el).height):old?.height;
   running?.cancel();
   const rect=el.getBoundingClientRect(),height=parseFloat(getComputedStyle(el).height);
   previous.current.set(anchor,{signature,height,width:rect.width,viewport:window.innerHeight,project:projectId});
   if(!changed||reduced||!old||old.project!==projectId||Math.abs(old.width-rect.width)>1||old.viewport!==window.innerHeight||from===undefined||!Number.isFinite(from)||!Number.isFinite(height)||Math.abs(from-height)<2)continue;
   const animation=el.animate([{height:from+"px",overflow:"clip"},{height:height+"px",overflow:"clip"}],{duration:190,easing:"cubic-bezier(.2,.8,.2,1)"});
   animation.id="overview-list-resize";
  }
 });
}
export function OverviewDashboard({projectId,ready,error,connections,tabs,onWork,onChat,onHistory}:Props){
 const layer=useWorkspaceExperience();
 const [prefs,setPrefs]=useOverviewPreferences(projectId);
 const workFilter=prefs.workFilter,chatFilter=prefs.chatFilter;
 const {data,reload}=useData(projectId,ready,workFilter);
 const [workLimit,setWorkLimit]=useState(()=>layer?.overviewView.current?.workLimit??6),[chatLimit,setChatLimit]=useState(()=>layer?.overviewView.current?.chatLimit??5),[eventLimit,setEventLimit]=useState(()=>layer?.overviewView.current?.eventLimit??3);
 const [activityFilter,setActivityFilter]=useState(()=>layer?.overviewView.current?.activityFilter??""),[workPoint,setWorkPoint]=useState(""),[chatPoint,setChatPoint]=useState("");
 const [point,setPoint]=useState<{kind:"work"|"chat";id:string}|null>(null);
 const [related,setRelated]=useState<{kind:"work"|"chat";id:string}|null>(()=>layer?.overviewView.current?.related??null);
 useLayoutEffect(()=>{if(layer)layer.overviewView.current={workLimit,chatLimit,eventLimit,activityFilter,related};},[workLimit,chatLimit,eventLimit,activityFilter,related,layer?.overviewView]);
 const [revealRequest,setRevealRequest]=useState<{kind:"work"|"chat"|"activity";id:string}|null>(null);
 const [resume,setResume]=useState<Work|null>(null);
 useEffect(()=>{const apply=(event:globalThis.Event)=>{
   const next=(event as CustomEvent).detail;if(next?.projectId!==projectId||!["work","chat"].includes(next.kind)||typeof next.id!=="string")return;
   setRelated({kind:next.kind,id:next.id});
   if(next.kind==="chat"){setPrefs(p=>({...p,workFilter:""}));setWorkLimit(6);}else{setPrefs(p=>({...p,chatFilter:""}));setChatLimit(5);}
   requestAnimationFrame(()=>requestAnimationFrame(()=>{const panel=document.querySelector<HTMLElement>(next.kind==="chat"?'[data-architect-id="main.panel.5"]':'[data-architect-id="overview.chats"]');const first=panel?.querySelector<HTMLElement>(next.kind==="chat"?".ov-work-row:not(:disabled)":".ov-chat-row:not(:disabled)")??panel?.querySelector<HTMLElement>("button:not(:disabled)");if(first){first.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});first.focus({preventScroll:true});}}));
 };window.addEventListener("architect-lab-related",apply as EventListener);return()=>window.removeEventListener("architect-lab-related",apply as EventListener);},[projectId,setPrefs]);
 const [reviews,setReviews]=useState(()=>readReviews(projectId));
 // Save only the scroll position for this exact project/profile; not an app-global state.
 useLayoutEffect(()=>{if(!projectId)return;const el=document.querySelector<HTMLElement>(".wx-management");if(!el)return;
  const key=prefKey(projectId)+":scroll";let restored=false,timer:ReturnType<typeof setTimeout>;
  const restore=()=>{if(restored)return;try{const saved=JSON.parse(localStorage.getItem(key)||"null");if(saved&&Date.now()-saved.at<30*86400000&&Number.isFinite(saved.top)&&saved.top>=0&&el.scrollHeight-el.clientHeight>=saved.top){el.scrollTop=saved.top;restored=true;}}catch{restored=true;}};
  restore();const observer=new ResizeObserver(restore);for(const child of el.children)observer.observe(child);
  const save=()=>{if(el.hidden)return;restored=true;clearTimeout(timer);timer=setTimeout(()=>{try{localStorage.setItem(key,JSON.stringify({top:el.scrollTop,at:Date.now()}));}catch{}},120);};
  el.addEventListener("scroll",save,{passive:true});return()=>{observer.disconnect();el.removeEventListener("scroll",save);clearTimeout(timer);if(restored&&!el.hidden)try{localStorage.setItem(key,JSON.stringify({top:el.scrollTop,at:Date.now()}));}catch{}};
 },[projectId]);
 useEffect(()=>{const update=()=>setReviews(readReviews(projectId));window.addEventListener("architect-lab-reviews",update);return()=>window.removeEventListener("architect-lab-reviews",update);},[projectId]);
 useEffect(()=>{if(!projectId||!ready||!prefs.lastWork){setResume(null);return;}let live=true;void api().call<Work>("work.get",{projectId,id:prefs.lastWork}).then(w=>{if(live)setResume(w.status==="Archived"?null:w);}).catch(()=>{if(live)setResume(null);});return()=>{live=false;};},[projectId,ready,prefs.lastWork,data.work.value]);
 const allWork=data.work.value?.items||[],allSlots=data.chats.value?.items||[];
 const activeSlice=workFilter==="Done"?data.done:data.work;
 const workSource=activeSlice.value?.items||[];
 const relatedIds=(s:Slot)=>s.currentAssignment?.payload?.workIds??s.linkedWorkItems?.map(w=>w.id)??[];
 const relatedTo=(slotId:string,workId:string)=>!!allSlots.find(s=>s.id===slotId&&relatedIds(s).includes(workId));
 const selectedTarget=layer?.inspector?.target;
 const currentPoint=point||(selectedTarget?.kind==="work"||selectedTarget?.kind==="chat"?{kind:selectedTarget.kind,id:selectedTarget.id}:null);
 const matchWork=(id:string)=>currentPoint?.kind==="chat"&&relatedTo(currentPoint.id,id);
 const matchSlot=(id:string)=>currentPoint?.kind==="work"&&relatedTo(id,currentPoint.id);
 const workMatches=workSource.filter(w=>(!workFilter||w.status===workFilter)&&(!related||related.kind!=="chat"||relatedTo(related.id,w.id)));
 const chatMatches=allSlots.filter(s=>(!chatFilter||s.availability===chatFilter)&&(!related||related.kind!=="work"||relatedTo(s.id,related.id))).sort(sortSlots);
 const shownWork=workMatches.slice(0,workLimit);
 const shownSlots=useMemo(()=>{const visible=chatMatches.slice(0,chatLimit),free=chatMatches.find(s=>s.availability==="Free");if(!chatFilter&&!related&&visible.length&&!visible.some(s=>s.availability==="Free")&&free)visible[visible.length-1]=free;return visible;},[chatMatches,chatLimit,chatFilter,related]);
 function filterWork(value:string){setPrefs(p=>({...p,workFilter:p.workFilter===value?"":value}));setRelated(null);setWorkLimit(6);}
 function filterChat(value:string){setPrefs(p=>({...p,chatFilter:p.chatFilter===value?"":value}));setRelated(null);setChatLimit(5);}
 function openWork(id:string,element?:HTMLElement){setPrefs(p=>({...p,lastWork:id}));layer?.open({kind:"work",id},element);}
 function pointAt(kind:"work"|"chat",id:string,active:boolean){setPoint(p=>active?{kind,id}:p?.id===id?null:p);}
 const deliveries=allSlots.filter(s=>s.latestDelivery?.id).map(s=>({slot:s,delivery:s.latestDelivery!}));
 const pendingReview=deliveries.filter(d=>!reviews[d.delivery.id]);
 const reviewAvailable=ready&&!data.chats.error&&pendingReview.length>0;
 const count=(key:string)=>data.counts.value?.[key];
 const slotCount=(key:string)=>data.chats.value?(data.chats.value.complete?"":"≥")+allSlots.filter(s=>s.availability===key).length:undefined;
 const totalActive=count("Open")!==undefined&&count("In progress")!==undefined?count("Open")!+count("In progress")!:undefined;
 const isSelected=(kind:string,id:string)=>selectedTarget?.kind===kind&&"id" in selectedTarget&&selectedTarget.id===id;
 const issues:{key:string;label:string;icon:IconName;action:()=>void;target?:DrawerTarget;disabled?:boolean;group?:"Data"|"Work"|"Coordination"}[]=[];
 if(!ready||error)issues.push({key:"core",label:!ready?"Core unavailable":error,icon:"warning",action:reload,disabled:!ready});
 if(data.work.error||data.counts.error)issues.push({key:"work-error",label:"Work data unavailable",icon:"warning",action:reload,disabled:!ready});
 if(data.chats.error)issues.push({key:"chat-error",label:"Chat data unavailable",icon:"warning",action:reload,disabled:!ready});
 if(data.events.error)issues.push({key:"activity-error",label:"Activity unavailable",icon:"warning",action:reload,disabled:!ready});
 if(ready&&!data.work.error&&!data.chats.error&&data.chats.value?.complete&&allSlots.every(s=>s.currentAssignment!==undefined||s.linkedWorkItems!==undefined))for(const w of allWork.filter(w=>isPriority(w)&&!w.owner?.trim()&&!allSlots.some(s=>relatedIds(s).includes(w.id))))issues.push({key:"work-"+w.id,label:"No recorded assignment · "+w.title,icon:"tasks",target:{kind:"work",id:w.id},action:()=>openWork(w.id)});
 if(ready&&!data.chats.error&&!data.work.error)for(const s of allSlots.filter(s=>s.availability==="Suspended"&&relatedIds(s).some(id=>allWork.some(w=>w.id===id&&w.status!=="Done"&&w.status!=="Archived"))))issues.push({key:"chat-"+s.id,label:ownerLabel(s.label)+" · assignment paused",icon:"chat",target:{kind:"chat",id:s.id},action:()=>layer?.open({kind:"chat",id:s.id},undefined)});
 for(const mode of ["local","remote"] as const)if(ready&&connections[mode]?.active&&connections[mode]?.projectId!==projectId)issues.push({key:mode,label:(mode==="local"?"Local MCP":"Remote grant")+" · different project",icon:"link",target:{kind:"connection",mode},action:()=>layer?.open({kind:"connection",mode},undefined)});
 const notify=layer?.publish;
 useEffect(()=>{for(const [key,value] of [["work",data.work.error||data.counts.error],["chats",data.chats.error],["activity",data.events.error]] as const)if(value)notify?.({id:"overview-"+key+"-error:"+value,title:"Unable to refresh "+key,message:value,tone:"warning"});},[data.work.error,data.counts.error,data.chats.error,data.events.error,notify]);
 const staleCounts=!ready||!!data.counts.error,staleChats=!ready||!!data.chats.error;
 const exactWork=!!data.counts.value&&!staleCounts&&["Open","In progress","Done"].every(k=>Number.isSafeInteger(count(k))&&count(k)!>=0);
 const exactChats=!!data.chats.value?.complete&&!staleChats&&allSlots.every(s=>["Busy","Free","Reserved","Suspended"].includes(s.availability));
 const workParts:DistributionPart[]=[{label:"Open",value:count("Open")??0,color:"neutral"},{label:"In progress",value:count("In progress")??0,color:"info"},{label:"Done",value:count("Done")??0,color:"success"}];
 const chatParts:DistributionPart[]=[{label:"Busy",color:"info"},{label:"Free",color:"success"},{label:"Reserved",color:"warning"},{label:"Suspended",color:"muted"}].map(p=>({...p,value:allSlots.filter(s=>s.availability===p.label).length}));
 const issueGroups=new Map<string,typeof issues>();
 for(const issue of issues){const group=issue.key.startsWith("work-")&&!issue.key.endsWith("-error")?"Work":issue.key.startsWith("chat-")&&!issue.key.endsWith("-error")?"Coordination":"Data";issueGroups.set(group,[...(issueGroups.get(group)||[]),issue]);}
 const timeline=(data.events.value||[]).map(e=>({...e,type:e.activityType||"Event"})).filter(e=>!activityFilter||e.type===activityFilter);
 useOverviewListMotion(projectId,JSON.stringify([shownWork.map(w=>w.id),workFilter,activeSlice.error]),JSON.stringify([shownSlots.map(s=>s.id),chatFilter,data.chats.error]),JSON.stringify([timeline.slice(0,eventLimit).map(e=>e.id),activityFilter,data.events.error]));
 const activityTypes=[...new Set((data.events.value||[]).map(e=>e.activityType||"Event"))];
 const allOwners=[...new Set([...allWork,...workSource].map(w=>w.owner?.trim()).filter(Boolean))];
 const workTotal=related?.kind==="chat"?workMatches.length:workFilter?count(workFilter):totalActive;
 const canExpandWork=workMatches.length>workLimit,canExpandChat=chatMatches.length>chatLimit;
 const activeWorkTitle=related?.kind==="chat"?"Related active work":workFilter==="Done"?"Completed work":workFilter==="Open"?"Open work":workFilter==="In progress"?"In progress":"Current work";
 const activeChatTitle=related?.kind==="work"?"Related chats":chatFilter?chatFilter+" chats":"Coordinator";
 function displayOwner(owner?:string){const short=ownerLabel(owner);return allOwners.filter(v=>ownerLabel(v)===short).length>1?owner||short:short;}
 const revealWork=selectedTarget?.kind==="work"?[...allWork,...(data.done.value?.items||[])].find(w=>w.id===selectedTarget.id):undefined;
 const revealChat=selectedTarget?.kind==="chat"?allSlots.find(s=>s.id===selectedTarget.id):undefined;
 const revealEvent=selectedTarget?.kind==="activity"?data.events.value?.find(v=>v.id===selectedTarget.id):undefined;
 const canRevealWork=!!revealWork&&!shownWork.some(w=>w.id===revealWork.id)&&[...allWork,...(data.done.value?.items||[])].filter(w=>w.status===revealWork.status).findIndex(w=>w.id===revealWork.id)<30;
 const canRevealChat=!!revealChat&&!shownSlots.some(s=>s.id===revealChat.id)&&allSlots.filter(s=>s.availability===revealChat.availability).sort(sortSlots).findIndex(s=>s.id===revealChat.id)<20;
 const canRevealEvent=!!revealEvent&&!timeline.slice(0,eventLimit).some(v=>v.id===revealEvent.id);
 function revealSelected(){
  if(canRevealWork&&revealWork){setRelated(null);setPrefs(p=>({...p,workFilter:revealWork.status}));setWorkLimit(30);setRevealRequest({kind:"work",id:revealWork.id});}
  else if(canRevealChat&&revealChat){setRelated(null);setPrefs(p=>({...p,chatFilter:revealChat.availability}));setChatLimit(20);setRevealRequest({kind:"chat",id:revealChat.id});}
  else if(canRevealEvent&&revealEvent){setActivityFilter("");setEventLimit(12);setRevealRequest({kind:"activity",id:revealEvent.id});}
  else return;
  layer?.showRelated();
 }
 useLayoutEffect(()=>{if(!revealRequest)return;const selector=revealRequest.kind==="work"?"main.listrow.14":revealRequest.kind==="chat"?"overview.chat.row":"main.listrow.26";const el=document.querySelector<HTMLElement>('[data-architect-id="'+selector+'"][data-architect-instance="'+CSS.escape(revealRequest.id)+'"]');if(!el||!el.getClientRects().length)return;requestAnimationFrame(()=>{el.scrollIntoView({block:"nearest",behavior:"instant"});el.focus({preventScroll:true});});setRevealRequest(null);},[revealRequest,workFilter,chatFilter,workLimit,chatLimit,eventLimit,data.work.value,data.done.value,data.chats.value,data.events.value,layer?.inspector?.parked,layer?.inspector?.expanded]);
 const actionCategory=selectedTarget?.kind==="actions"?selectedTarget.category:"all";
 const actionQueue=<div className="wx-detail wx-action-queue" data-architect-id="action.center.queue">
  <div className="wx-action-tabs wx-segmented" role="group" aria-label="Action center filter">{(["all","issues","deliveries"] as const).map(category=><Button key={category} data-architect-id="action.center.filter" data-architect-instance={category} variant="link" aria-pressed={actionCategory===category} onClick={()=>layer?.openLinked({kind:"actions",category})}>{category==="all"?"All":category==="issues"?"Interventions":"Deliveries"}</Button>)}</div>
  {actionCategory!=="deliveries"&&<section className="wx-detail-section"><h3>Interventions · {issues.length}</h3>
   {!issues.length?<Text className="wx-muted">No current interventions recorded.</Text>:[...issueGroups].map(([group,items])=><div className="wx-action-group" key={group}><h4>{group}</h4>{items.map(issue=><Button key={issue.key} data-architect-id="action.center.issue" data-architect-instance={issue.key} variant="link" className="wx-supervision-row" disabled={issue.disabled} onClick={()=>issue.target?layer?.openLinked(issue.target):issue.action()}><Icon name="warning"/><span><strong>{issue.label}</strong></span><Icon name={issue.target?"next":"refresh"}/></Button>)}</div>)}
  </section>}
  {actionCategory!=="issues"&&<section className="wx-detail-section"><h3>Unreviewed deliveries · {data.chats.value?.complete?"":"≥"}{pendingReview.length}</h3>
   {!ready||data.chats.error||!data.chats.value?<Text className="wx-muted">Delivery data unavailable.</Text>:!pendingReview.length?<Text className="wx-muted">No unreviewed latest deliveries.</Text>:pendingReview.map(({slot,delivery})=><Button key={delivery.id} data-architect-id="action.center.delivery" data-architect-instance={delivery.id} variant="link" className="wx-supervision-row" onClick={()=>layer?.openLinked({kind:"delivery",id:slot.id,deliveryId:delivery.id})}><span><strong>{slot.label}</strong><small>{delivery.payload?.outcome||"Recorded"}</small></span><Icon name="next"/></Button>)}
   {deliveries.length>0&&<Button data-architect-id="action.center.history" variant="secondary" size="small" disabled={!ready} onClick={()=>layer?.openLinked({kind:"reviews"})}>View all latest deliveries</Button>}
  </section>}
 </div>;
 return <WorkspacePage data-architect-id="main.overview.1" title="Overview" tabs={tabs} headerActions={<>{layer?.inspector?.parked&&<ChromeButton anchor="inspector.resume" label="Show selected detail" icon="view" onClick={layer.resumeInspector}/>}{resume&&<Button data-architect-id="overview.resume" className="ov-resume" variant="link" size="small" title={resume.title} onClick={e=>openWork(resume.id,e.currentTarget)}><Icon name="clock"/>Resume</Button>}<ChromeButton anchor="overview.session" label="Session brief" icon="file" disabled={!ready||!projectId} onClick={()=>layer?.open({kind:"session"})}/><ChromeButton anchor="overview.refresh" icon="refresh" label="Refresh overview" onClick={reload} disabled={!ready||!projectId}/></>}>
 {!projectId?<CompactEmpty icon="folder">Select a project to begin.</CompactEmpty>:<WorkspaceSplit actionQueue={actionQueue} onReveal={canRevealWork||canRevealChat||canRevealEvent?revealSelected:undefined}><ScrollableContent label="Project overview" className="workspace-content overview-dashboard">
  {(!!issues.length||reviewAvailable)&&<Layout className="ov-attention ov-action-center" as="section" aria-label="Action center" data-architect-id="overview.attention">
   <Button data-architect-id="overview.action-center" variant="link" className="ov-action-title" aria-pressed={selectedTarget?.kind==="actions"&&actionCategory==="all"} onClick={event=>layer?.open({kind:"actions",category:"all"},event.currentTarget)}>Action center</Button>
   <Layout className="ov-attention-items">{!!issues.length&&<Button data-architect-id="overview.attention.item" data-architect-instance="all" className="ov-attention-action" variant="link" size="small" aria-pressed={selectedTarget?.kind==="actions"&&actionCategory==="issues"} onClick={event=>layer?.open({kind:"actions",category:"issues"},event.currentTarget)}><Icon name="warning"/><span>{issues.length} {issues.length===1?"intervention":"interventions"}</span><Icon name="next"/></Button>}
    {reviewAvailable&&<Button data-architect-id="overview.review" className="ov-action-review" variant="link" size="small" aria-pressed={selectedTarget?.kind==="actions"&&actionCategory==="deliveries"} onClick={event=>layer?.open({kind:"actions",category:"deliveries"},event.currentTarget)} title="Latest deliveries not yet reviewed; review is optional"><Icon name="check"/><span>{data.chats.value?.complete?"":"≥"}{pendingReview.length} unreviewed {pendingReview.length===1?"delivery":"deliveries"}</span><Icon name="next"/></Button>}
   </Layout>
  </Layout>}
  <Layout className="ov-grid ov-integrated-grid ov-semantic-grid" data-architect-id="main.layout.4">
   <section className="ov-recap ov-recap-work" aria-label="Workload" data-architect-id="overview.workload">
    <header className="ov-recap-heading" data-architect-id="overview.workload.header"><h2>Workload</h2>{workFilter&&<ChromeButton anchor="overview.work.reset" label="Clear work filter" icon="close" onClick={()=>filterWork(workFilter)}/>}</header>
    <div className="ov-recap-body" data-architect-id="overview.workload.body">
    <Layout className="ov-metric-group ov-metric-work" role="group" aria-label="Work item counts">
    <Metric anchor="overview.metric.open" label="Open" icon="tasks" value={count("Open")} state="Open" pending={data.counts.pending} stale={staleCounts} disabled={!ready||count("Open")===undefined} selected={workFilter==="Open"} highlighted={workPoint==="Open"} onPoint={active=>setWorkPoint(active?"Open":"")} onClick={()=>filterWork("Open")}/>
    <Metric anchor="overview.metric.progress" label="In progress" icon="clock" value={count("In progress")} state="In progress" pending={data.counts.pending} stale={staleCounts} disabled={!ready||count("In progress")===undefined} selected={workFilter==="In progress"} highlighted={workPoint==="In progress"} onPoint={active=>setWorkPoint(active?"In progress":"")} onClick={()=>filterWork("In progress")}/>
    <Metric anchor="overview.metric.done" label="Done" icon="success" value={count("Done")} state="Done" pending={data.counts.pending} stale={staleCounts} disabled={!ready||count("Done")===undefined} selected={workFilter==="Done"} highlighted={workPoint==="Done"} onPoint={active=>setWorkPoint(active?"Done":"")} onClick={()=>filterWork("Done")}/>
    </Layout>
    {exactWork?<Distribution parts={workParts} label="Distribution of non-archived work items" selected={workFilter} highlighted={workPoint} onFilter={filterWork} onPoint={setWorkPoint}/>:<div className="ov-distribution ov-distribution-unknown" aria-label="Distribution unavailable"/>}
    </div>
   </section>
   <section className="ov-recap ov-recap-capacity" aria-label="AI capacity" data-architect-id="overview.capacity">
    <header className="ov-recap-heading ov-capacity-heading" data-architect-id="overview.capacity.header"><h2>AI capacity</h2>{exactChats&&chatParts.some(p=>(p.label==="Reserved"||p.label==="Suspended")&&p.value>0)&&<div className="ov-other-slots">{chatParts.filter(p=>(p.label==="Reserved"||p.label==="Suspended")&&p.value>0).map(p=><Button data-architect-id="overview.capacity.other" data-architect-instance={p.label} variant="link" className="ov-other-slot" key={p.label} data-tone={p.label==="Reserved"?"warning":"muted"} disabled={!ready} aria-pressed={chatFilter===p.label} data-highlighted={chatPoint===p.label} onClick={()=>filterChat(p.label)} aria-label={p.label+": "+p.value}><span className="ov-dot"/>{p.value} {p.label.toLowerCase()}</Button>)}</div>}</header>
    <div className="ov-recap-body" data-architect-id="overview.capacity.body">
    <Layout className="ov-metric-group ov-metric-chats" role="group" aria-label="Recorded chat availability">
    <Metric anchor="overview.metric.busy" label="Busy" icon="chat" value={slotCount("Busy")} state="Busy" pending={data.chats.pending} stale={staleChats} disabled={!ready||!data.chats.value} selected={chatFilter==="Busy"} highlighted={chatPoint==="Busy"} onPoint={active=>setChatPoint(active?"Busy":"")} onClick={()=>filterChat("Busy")}/>
    <Metric anchor="overview.metric.free" label="Free" icon="success" value={slotCount("Free")} state="Free" pending={data.chats.pending} stale={staleChats} disabled={!ready||!data.chats.value} selected={chatFilter==="Free"} highlighted={chatPoint==="Free"} onPoint={active=>setChatPoint(active?"Free":"")} onClick={()=>filterChat("Free")}/>
    </Layout>
    {exactChats?<Distribution parts={chatParts} label="Recorded availability of all chat slots" slots={[...allSlots].sort(sortSlots)} selected={chatFilter} highlighted={chatPoint} onFilter={filterChat} onPoint={setChatPoint} slotPoint={id=>setPoint(id?{kind:"chat",id}:null)} onSlot={(s,el)=>layer?.open({kind:"chat",id:s.id},el)}/>:<div className="ov-distribution ov-distribution-unknown" aria-label="Distribution unavailable"/>}
    </div>
   </section>
   <div className="ov-primary-column"><div className="ov-work-unit" data-architect-id="overview.work-unit"><Panel title={activeWorkTitle} variant="workspace" data-architect-id="main.panel.5" actions={<>
    {related?.kind==="chat"&&<ChromeButton anchor="overview.related.clear-work" label="Clear related work" icon="close" onClick={()=>setRelated(null)}/>}<OpenAll label="View all tasks" anchor="main.button.8" disabled={!ready} onClick={()=>onWork(null,workFilter)}/>
   </>} footer={shownWork.length>0&&(canExpandWork||workLimit>6||activeSlice.value?.complete===false)?<>{activeSlice.value?.complete===false&&<Text>Partial results</Text>}{(canExpandWork||workLimit>6)&&<Button data-architect-id="overview.work.expand" variant="link" size="small" className="ov-expand" aria-expanded={workLimit>6} onClick={()=>setWorkLimit(v=>canExpandWork&&v<30?Math.min(v+6,30):6)}>{canExpandWork&&workLimit<30?"Show more":"Show less"}<Icon name={canExpandWork&&workLimit<30?"down":"up"}/></Button>}{canExpandWork&&workLimit>=30&&<OpenAll anchor="overview.work.full" label="Open complete list" onClick={()=>onWork(null,workFilter)}/>}</>:undefined}>
    <SourceNotice slice={activeSlice} ready={ready} retry={reload}/>
    {shownWork.length?<Layout className="ov-work-list" aria-label="Prioritized work items" data-architect-id="main.layout.13">
     {shownWork.map(w=><Button key={w.id} data-architect-id="main.listrow.14" data-architect-instance={w.id} variant="link" className="ov-work-row" title={w.title+" · "+(w.owner||"Unassigned")+" · "+(w.priority||"Normal")+" · "+w.status} aria-pressed={isSelected("work",w.id)} data-related={!!matchWork(w.id)} onMouseEnter={()=>pointAt("work",w.id,true)} onMouseLeave={()=>pointAt("work",w.id,false)} onFocus={()=>pointAt("work",w.id,true)} onBlur={()=>pointAt("work",w.id,false)} onClick={e=>openWork(w.id,e.currentTarget)}>
      <span className="ov-work-title" data-architect-id="main.text.15" data-architect-instance={w.id}>{w.title}</span>
      {isPriority(w)?<span className="ov-priority" data-tone={tone(w.priority||"High")} title={w.priority+" priority"} aria-label={w.priority+" priority"}><Icon name={w.priority==="Urgent"?"warning":"up"}/></span>:<span className="ov-priority-placeholder" aria-hidden="true"/>}
      <span className="ov-owner" title={w.owner||"Unassigned"} data-unassigned={!w.owner?.trim()}>{displayOwner(w.owner)}</span>
      <State label={w.status}/><span className="ov-row-arrow"><Icon name="next"/></span>
     </Button>)}
    </Layout>:activeSlice.pending&&ready&&!activeSlice.error?<LoadingRows kind="work" count={6}/>:activeSlice.value&&!activeSlice.error?<CompactEmpty icon="tasks" action={workFilter||related?.kind==="chat"?<Button data-architect-id="overview.work.clear-empty" size="small" onClick={()=>{setPrefs(p=>({...p,workFilter:""}));setRelated(null);}}>Clear filter</Button>:(!connections.local?.active||connections.local.projectId!==projectId)&&(!connections.remote?.active||connections.remote.projectId!==projectId)?<Button data-architect-id="overview.empty.connection" variant="secondary" size="small" disabled={!ready} onClick={()=>layer?.open({kind:"connection",mode:"local"})}>AI connections</Button>:undefined}>{activeSlice.value.complete===false||related?.kind==="chat"&&allSlots.find(s=>s.id===related.id)?.currentAssignment===undefined&&allSlots.find(s=>s.id===related.id)?.linkedWorkItems===undefined?"No matching items in loaded results":workFilter||related?.kind==="chat"?"No matching work":"No active work recorded"}</CompactEmpty>:<CompactEmpty icon="warning" action={ready&&<Button size="small" onClick={reload}>Retry</Button>}>Work items unavailable</CompactEmpty>}
   </Panel></div></div>
   <div className="ov-companion-column"><div className="ov-chat-unit" data-architect-id="overview.chat-unit"><Panel title={activeChatTitle} variant="workspace" data-architect-id="overview.chats" actions={<>{(chatFilter||related?.kind==="work")&&<ChromeButton anchor="overview.chat.reset" label="Clear chat filter" icon="close" onClick={()=>{setPrefs(p=>({...p,chatFilter:""}));setRelated(null);setChatLimit(5);}}/>}<ChromeButton anchor="overview.coordination" label="Inspect unallocated work" icon="tasks" disabled={!ready} onClick={()=>layer?.open({kind:"coordination"})}/><OpenAll anchor="overview.chats.all" label="View all chat slots" disabled={!ready} onClick={()=>onChat(null,chatFilter)}/></>} footer={shownSlots.length>0&&(canExpandChat||chatLimit>5)?<>{(canExpandChat||chatLimit>5)&&<Button data-architect-id="overview.chat.expand" variant="link" className="ov-expand" size="small" aria-expanded={chatLimit>5} onClick={()=>setChatLimit(v=>canExpandChat&&v<20?Math.min(v+5,20):5)}>{canExpandChat&&chatLimit<20?"Show more":"Show less"}<Icon name={canExpandChat&&chatLimit<20?"down":"up"}/></Button>}</>:undefined}>
     <SourceNotice slice={data.chats} ready={ready} retry={reload}/>
     {shownSlots.length?<Layout className="ov-chat-list" aria-label="Recorded chat availability">
      {shownSlots.map(s=><Button key={s.id} data-architect-id="overview.chat.row" data-architect-instance={s.id} title={s.label+" · "+s.availability+" (recorded availability)"} variant="link" className="ov-chat-row" aria-pressed={isSelected("chat",s.id)} data-related={!!matchSlot(s.id)} onMouseEnter={()=>pointAt("chat",s.id,true)} onMouseLeave={()=>pointAt("chat",s.id,false)} onFocus={()=>pointAt("chat",s.id,true)} onBlur={()=>pointAt("chat",s.id,false)} disabled={!ready} onClick={e=>layer?.open({kind:"chat",id:s.id},e.currentTarget)}>
       <span className="ov-avatar" aria-hidden="true">{s.label.startsWith("Codex")?s.label.match(/\d+/)?.[0]||"C":s.label.slice(0,1)}</span><strong>{s.label}</strong><State label={s.availability}/><span className="ov-row-arrow"><Icon name="next"/></span>
      </Button>)}
     </Layout>:data.chats.pending&&ready&&!data.chats.error?<LoadingRows kind="chat" count={5}/>:data.chats.value&&!data.chats.error?<CompactEmpty icon="chat" action={chatFilter||related?.kind==="work"?<Button data-architect-id="overview.chat.clear-empty" size="small" onClick={()=>{setPrefs(p=>({...p,chatFilter:""}));setRelated(null);}}>Clear filter</Button>:undefined}>{!data.chats.value.complete||related?.kind==="work"&&allSlots.some(s=>s.currentAssignment===undefined&&s.linkedWorkItems===undefined)?"No matches in loaded slots":chatFilter||related?.kind==="work"?"No matching chats":"No chat slots recorded"}</CompactEmpty>:<CompactEmpty icon="warning" action={ready&&<Button size="small" onClick={reload}>Retry</Button>}>Chat data unavailable</CompactEmpty>}
    </Panel></div>
   <Layout className="ov-secondary" data-architect-id="overview.secondary-column"><Panel title="Recent activity" variant="workspace" data-architect-id="main.panel.24" actions={<>{activityTypes.length>1&&<select data-architect-id="overview.activity.filter" className="ov-event-filter" aria-label="Activity type" value={activityFilter} onChange={e=>{setActivityFilter(e.target.value);setEventLimit(3);}}><option value="">All</option>{activityTypes.map(t=><option key={t}>{t}</option>)}</select>}<OpenAll anchor="overview.activity.all" label="View chronology" disabled={!ready} onClick={onHistory}/></>} footer={timeline.length>3?<Button data-architect-id="overview.activity.expand" size="small" variant="link" className="ov-expand" aria-expanded={eventLimit>3} onClick={()=>setEventLimit(v=>v<timeline.length?Math.min(v+3,timeline.length):3)}>{eventLimit<timeline.length?"Show more":"Show less"}<Icon name={eventLimit<timeline.length?"down":"up"}/></Button>:undefined}>
     <SourceNotice slice={data.events} ready={ready} retry={reload}/>
     {timeline.length?<Layout className="ov-activity" data-architect-id="main.layout.25">
      {timeline.slice(0,eventLimit).map((e,index)=><Fragment key={e.id}>{(index===0||timeline[index-1].date!==e.date)&&<div className="ov-day-heading">{shortDate(e.date)}</div>}<Button key={e.id} data-architect-id="main.listrow.26" data-architect-instance={e.id} variant="link" className="ov-event-row" aria-pressed={isSelected("activity",e.id)} title={e.type+" · "+e.title+(e.date?" · "+e.date:"")} disabled={!ready} onClick={event=>layer?.open({kind:"activity",id:e.id},event.currentTarget)}>
       <span className="ov-event-marker"><Icon name={activityIcon(e.type)}/></span><span className="ov-event-title">{e.title}</span><span className="ov-row-arrow"><Icon name="next"/></span>
      </Button></Fragment>)}
     </Layout>:data.events.pending&&ready&&!data.events.error?<LoadingRows kind="activity" count={3}/>:data.events.value&&!data.events.error?<CompactEmpty icon="clock">{activityFilter?"No matching recent events":"No recorded activity"}</CompactEmpty>:<CompactEmpty icon="warning" action={ready&&<Button size="small" onClick={reload}>Retry</Button>}>Activity unavailable</CompactEmpty>}
    </Panel></Layout></div>
  </Layout>
 </ScrollableContent></WorkspaceSplit>}
 </WorkspacePage>;
}
