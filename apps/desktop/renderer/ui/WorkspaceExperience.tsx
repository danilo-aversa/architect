import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,useCallback,type ReactNode,type CSSProperties} from "react";
import {Button} from "./Buttons.js";
import {Icon,type IconName} from "./OutlineIcon.js";
import {MarkdownView} from "./MarkdownView.js";
import {OperationalActions,DeliveryReviewPanel} from "./OperationalDrawer.js";
import {SessionBrief,CoordinationView,WorkAssignments} from "./Supervision.js";
import {readPreferences,prefKey,deliveryStatus,requestOperationalLeave} from "./OperationalModel.js";
import {Tooltip} from "./Tooltip.js";
import type {McpStatus} from "./McpStatus.js";
import "../styles/workspace-experience.css";
import "../styles/studio-01c.css";

export type DrawerTarget={kind:"work"|"chat"|"activity";id:string}|{kind:"connection";mode:"local"|"remote"}|{kind:"notifications"}|{kind:"inspector"}|{kind:"reviews"}|{kind:"delivery";id:string;deliveryId:string}|{kind:"document";id:string}|{kind:"session"}|{kind:"coordination"}|{kind:"actions";category:"all"|"issues"|"deliveries"};
type Tone="info"|"success"|"warning"|"danger";
type NoticeInput={id:string;title:string;message:string;tone:Tone;target?:DrawerTarget;created?:number};
type Notice=NoticeInput&{read:boolean;created:number};
type ConnectionMap=Partial<Record<"local"|"remote",McpStatus>>;
export type OverviewView={workLimit:number;chatLimit:number;eventLimit:number;activityFilter:string;related:{kind:"work"|"chat";id:string}|null};
type InspectorTrail={target:DrawerTarget;stack:DrawerTarget[];epoch:number;expanded:boolean;parked:boolean};
type Experience={projectId:string|null;ready:boolean;connections:ConnectionMap;target:DrawerTarget|null;open:(target:DrawerTarget,trigger?:HTMLElement)=>void;close:(restore?:boolean)=>void;navigate:(target:DrawerTarget)=>void;notices:Notice[];unread:number;publish:(input:NoticeInput)=>void;mark:(id:string)=>void;markAll:()=>void;clearRead:()=>void;returnToInbox:()=>void;fromInbox:boolean;openNotice:(notice:Notice)=>void;canBack:boolean;back:()=>void;activePage:string;
 inspector:InspectorTrail|null;transientTarget:DrawerTarget|null;transientError:string;openLinked:(target:DrawerTarget)=>void;closeInspector:(restore?:boolean)=>void;backInspector:()=>void;closeTransient:(restore?:boolean)=>void;backTransient:()=>void;transientCanBack:boolean;setInspectorExpanded:(value:boolean)=>void;parkInspector:(restore?:boolean)=>void;resumeInspector:()=>void;focusRequest:number;detailScroll:React.MutableRefObject<Map<string,number>>;showRelated:()=>void;overviewView:React.MutableRefObject<OverviewView|null>;};

const Context=createContext<Experience|null>(null);
export const useWorkspaceExperience=()=>useContext(Context);
const toneIcon:Record<Tone,IconName>={info:"info",success:"success",warning:"warning",danger:"error"};
export const detailNames={work:"Work item",chat:"Chat",activity:"Activity",connection:"Connection",notifications:"Notifications",inspector:"Context Inspector",reviews:"Delivery review",delivery:"Review delivery",document:"Document",session:"Session brief",coordination:"Coordination",actions:"Action center"};
const maxNotices=100;
const clock=(value?:string|number|null)=>{if(!value)return "Not observed";const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}):String(value);};
const same=(a:DrawerTarget|null,b:DrawerTarget|null)=>!!a&&!!b&&JSON.stringify(a)===JSON.stringify(b);
export function ChromeButton({anchor,label,icon,onClick,disabled=false,pressed,expanded}:{anchor:string;label:string;icon:IconName;onClick:()=>void;disabled?:boolean;pressed?:boolean;expanded?:boolean}){
 return <Tooltip text={label}><Button data-architect-id={anchor} className="wx-tool" presentation="icon" size="small" aria-label={label} title={label} aria-pressed={pressed} aria-expanded={expanded} disabled={disabled} onClick={onClick}><Icon name={icon}/></Button></Tooltip>;
}
function loadInbox(key:string,projectId:string|null):Notice[]{
 try{const saved=localStorage.getItem(key);if(saved){const items=JSON.parse(saved);if(Array.isArray(items))return items.filter(n=>n&&typeof n.id==="string"&&typeof n.title==="string"&&typeof n.created==="number"&&typeof n.read==="boolean").slice(0,maxNotices);}}catch{}
 return [];
}
export function WorkspaceExperienceProvider({projectId,ready,activePage,error,connections,onNavigate,children}:{projectId:string|null;ready:boolean;activePage:string;error:string;connections:ConnectionMap;onNavigate:(target:DrawerTarget)=>boolean;children:ReactNode}){
 const key="architect-lab-inbox-v1:"+String(projectId??"workspace");
 const [notices,setNotices]=useState<Notice[]>(()=>loadInbox(key,projectId));
 const seen=useRef<string[]|null>(null);
 if(!seen.current){let saved:string[]=[];try{const raw=JSON.parse(localStorage.getItem(key+":seen")||"[]");if(Array.isArray(raw))saved=raw.filter(v=>typeof v==="string");}catch{}seen.current=[...new Set([...notices.map(n=>n.id),...saved])].slice(0,300);}
 const previousConnections=useRef<Partial<Record<"local"|"remote",boolean>>>({});
 const [inspector,setInspector]=useState<InspectorTrail|null>(null),[transientTarget,setTransientTarget]=useState<DrawerTarget|null>(null),[transientStack,setTransientStack]=useState<DrawerTarget[]>([]),[transientError,setTransientError]=useState(""),[focusRequest,requestFocus]=useState(0);
 const inspectorOpener=useRef<HTMLElement|null>(null),transientOpener=useRef<HTMLElement|null>(null),previousPage=useRef(activePage),detailScroll=useRef(new Map<string,number>()),epoch=useRef(0),noticeSequence=useRef(0);
 useEffect(()=>()=>{noticeSequence.current++;},[]);
 const overviewView=useRef<OverviewView|null>(null);
 const currentInspector=activePage==="overview"?inspector:null;
 const target=currentInspector?.target??null;
 const publish=useCallback((input:NoticeInput)=>{if(!projectId||seen.current?.includes(input.id))return;seen.current=[input.id,...(seen.current||[])].slice(0,300);try{localStorage.setItem(key+":seen",JSON.stringify(seen.current));}catch{}setNotices(old=>old.some(n=>n.id===input.id)?old:[{...input,created:input.created??Date.now(),read:false},...old].slice(0,maxNotices));},[projectId,key]);
 useEffect(()=>{for(const mode of ["local","remote"] as const){const s=connections[mode];if(!s)continue;const enabled=!!s.active&&s.projectId===projectId;const before=previousConnections.current[mode];previousConnections.current[mode]=enabled;if(before===true&&!enabled)publish({id:"connection:"+mode+":"+Date.now(),title:mode==="local"?"Local MCP disabled":"Remote grant disabled",message:"The grant is no longer enabled for this project.",tone:"warning",target:{kind:"connection",mode}});}},[connections,projectId,publish]);
 useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(notices.slice(0,maxNotices)));}catch{}},[key,notices]);
 useEffect(()=>{if(error)publish({id:"shell-error:"+error,title:"Workspace problem",message:error,tone:"danger"});},[error,publish]);
 useEffect(()=>{
  if(!projectId)return;let live=true;
  const off=window.architect.onCollaborationChanged(change=>{
   if(change.projectId!==projectId)return;
   if(change.kind==="chat")void window.architect.call<any>("chat.get",{projectId,id:change.id}).then(slot=>{
    if(!live||!slot)return;
    const delivery=slot.latestDelivery;
    if(delivery?.id)publish({id:"delivery:"+delivery.id,title:"Delivery recorded",message:slot.label,tone:delivery.payload?.outcome==="Failed"?"danger":"success",created:Date.parse(delivery.at)||Date.now(),target:{kind:"chat",id:slot.id}});
    if(slot.availability==="Suspended")publish({id:"suspended:"+slot.id+":"+slot.revision,title:"Chat suspended",message:slot.label,tone:"warning",target:{kind:"chat",id:slot.id}});
   }).catch(()=>{});
   else if(change.kind==="work")void window.architect.call<any>("work.get",{projectId,id:change.id}).then(work=>{
    if(live&&work&&["Open","In progress"].includes(work.status)&&["High","Urgent"].includes(work.priority)&&!work.owner?.trim())publish({id:"unassigned:"+work.id+":"+change.revision,title:"Priority work unassigned",message:work.title,tone:"warning",target:{kind:"work",id:work.id}});
   }).catch(()=>{});
  });
  const offKnowledge=window.architect.onKnowledgeChanged(change=>{if(change.projectId!==projectId)return;void window.architect.call<any>("note.get",{projectId,id:change.id}).then(note=>{if(live&&note?.kind==="Event"&&!note.archived)publish({id:"activity:"+note.id+":"+change.revision,title:note.title,message:"Project chronology",tone:"info",target:{kind:"activity",id:note.id}});}).catch(()=>{});});
  return()=>{live=false;off();offKnowledge();};
 },[projectId,publish]);
 function isTransient(next:DrawerTarget){return next.kind==="notifications"||next.kind==="connection";}
 function activeElement(){return document.activeElement instanceof HTMLElement?document.activeElement:null;}
 function restoreFocus(element:HTMLElement|null,fallback:string){requestAnimationFrame(()=>{const el=element?.isConnected&&element.getClientRects().length?element:document.querySelector<HTMLElement>(fallback);if(!el)return;const pane=el.closest<HTMLElement>(".wx-management");if(pane&&!pane.hidden&&el!==pane){const r=el.getBoundingClientRect(),p=pane.getBoundingClientRect();if(r.top<p.top||r.bottom>p.bottom)el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});}el.focus({preventScroll:true});});}
 function rememberWork(next:DrawerTarget){if(next.kind==="work"){try{localStorage.setItem(prefKey(projectId),JSON.stringify({...readPreferences(projectId),lastWork:next.id,time:Date.now()}));window.dispatchEvent(new Event("architect-lab-preferences"));}catch{}}}
 function closeTransient(restore=true){noticeSequence.current++;const current=transientOpener.current;setTransientTarget(null);setTransientStack([]);setTransientError("");transientOpener.current=null;if(restore)restoreFocus(current,'[data-architect-id="status.notifications"]');}
 function closeInspector(restore=true){if(!requestOperationalLeave())return;const current=inspectorOpener.current;setInspector(null);inspectorOpener.current=null;detailScroll.current.clear();if(restore)restoreFocus(current,'.wx-management .overview-dashboard');}
 function setDetail(next:DrawerTarget,element?:HTMLElement,linked=false,transfer=false):boolean{
  if(!projectId||!ready&&next.kind!=="actions")return false;
  if(currentInspector&&!same(currentInspector.target,next)&&!requestOperationalLeave())return false;
  if(currentInspector&&same(currentInspector.target,next)){setInspector(old=>old?{...old,parked:false}:old);if(transfer||!element)requestFocus(v=>v+1);return true;}
  if(!linked||!currentInspector){detailScroll.current.clear();inspectorOpener.current=element??(transfer?transientOpener.current:activeElement());}
  rememberWork(next);
  setInspector(old=>({target:next,stack:linked&&old?(old.target.kind==="actions"&&next.kind==="actions"?old.stack:[...old.stack,old.target].slice(-12)):[],epoch:linked&&old?old.epoch:++epoch.current,expanded:old?.expanded??false,parked:false}));
  if(transfer||!element||linked)requestFocus(v=>v+1);
  return true;
 }
 function showTransient(next:DrawerTarget,element?:HTMLElement,linked=false){
  if(transientTarget&&!isTransient(transientTarget)&&!same(transientTarget,next)&&!requestOperationalLeave())return;
  if(!transientTarget)transientOpener.current=element??activeElement();
  if(same(transientTarget,next))return;
  noticeSequence.current++;setTransientError("");setTransientStack(old=>linked&&transientTarget?[...old,transientTarget].slice(-12):[]);setTransientTarget(next);
 }
 function open(next:DrawerTarget,element?:HTMLElement){
  if(isTransient(next)){showTransient(next,element);return;}
  if(next.kind==="document"||next.kind==="inspector"){navigate(next);return;}
  if(activePage==="overview"){setDetail(next,element);return;}
  showTransient(next,element);
 }
 function openLinked(next:DrawerTarget){
  if(isTransient(next)){showTransient(next);return;}
  if(activePage==="overview"){setDetail(next,undefined,true);return;}
  showTransient(next,undefined,true);
 }
 function navigate(next:DrawerTarget){if(requestOperationalLeave()&&onNavigate(next))closeTransient(false);}
 useEffect(()=>{if(previousPage.current!==activePage){previousPage.current=activePage;if(transientTarget&&transientTarget.kind!=="notifications")closeTransient(false);}},[activePage]);
 const mark=(id:string)=>setNotices(old=>old.map(n=>n.id===id?{...n,read:true}:n));
 const markAll=()=>setNotices(old=>old.map(n=>({...n,read:true})));
 const clearRead=()=>setNotices(old=>old.filter(n=>!n.read));
 async function openNotice(n:Notice){
  if(!n.target){mark(n.id);return;}
  const next=n.target;const ticket=++noticeSequence.current;
  if(isTransient(next)){mark(n.id);showTransient(next,undefined,true);return;}
  if(!ready||!projectId){setTransientError("Record unavailable while offline.");return;}
  if(!requestOperationalLeave()){setTransientError("Finish or cancel the current detail form before opening this record.");return;}
  if(activePage==="overview"&&next.kind!=="document"&&next.kind!=="inspector"){
   if("id" in next&&["work","chat","activity"].includes(next.kind)){
    const method=next.kind==="work"?"work.get":next.kind==="chat"?"chat.get":"note.get";
    try{const item=await window.architect.call<any>(method,{projectId,id:next.id});if(!item||item.archived||item.status==="Archived")throw Error("Record unavailable");}
    catch{if(ticket===noticeSequence.current)setTransientError("The record is no longer available.");return;}
   }
   if(ticket!==noticeSequence.current)return;
   if(setDetail(next,undefined,false,true)){mark(n.id);closeTransient(false);}
   else setTransientError("Finish or cancel the current detail form before opening this record.");
  }else if(["work","chat","activity","document","inspector"].includes(next.kind)){
   if(onNavigate(next)){mark(n.id);closeTransient(false);}else setTransientError("Unable to open the record. Check the current page.");
  }else{mark(n.id);showTransient(next,undefined,true);}
 }
 function backInspector(){
  if(!requestOperationalLeave())return;
  if(currentInspector?.stack.length){setInspector(old=>old?{...old,target:old.stack.at(-1)!,stack:old.stack.slice(0,-1),parked:false}:old);requestFocus(v=>v+1);}
  else closeInspector();
 }
 function backTransient(){if(transientTarget&&!isTransient(transientTarget)&&!requestOperationalLeave())return;const prev=transientStack.at(-1);if(prev){setTransientTarget(prev);setTransientStack(old=>old.slice(0,-1));setTransientError("");}else closeTransient();}
 function parkInspector(restore=true){if(!requestOperationalLeave())return;setInspector(old=>old?{...old,parked:true,expanded:false}:old);if(restore)restoreFocus(inspectorOpener.current,'.wx-management .overview-dashboard');}
 function resumeInspector(){setInspector(old=>old?{...old,parked:false}:old);requestFocus(v=>v+1);}
 function showRelated(){const compact=document.querySelector('.wx-split[data-layout="compact"]');if(compact)parkInspector(false);else if(currentInspector?.expanded)setInspector(old=>old?{...old,expanded:false}:old);}
 const value:Experience={projectId,ready,connections,target,open,close:closeInspector,navigate,notices,unread:notices.filter(n=>!n.read).length,publish,mark,markAll,clearRead,fromInbox:false,openNotice,activePage,canBack:!!currentInspector?.stack.length,back:backInspector,returnToInbox:()=>{setTransientTarget({kind:"notifications"});setTransientStack([]);setTransientError("");},
 inspector:currentInspector,transientTarget,transientError,openLinked,closeInspector,backInspector,closeTransient,backTransient,transientCanBack:transientStack.length>0,setInspectorExpanded:value=>setInspector(old=>old?{...old,expanded:value,parked:false}:old),parkInspector,resumeInspector,focusRequest,detailScroll,showRelated,overviewView};

 return <Context.Provider value={value}>{children}</Context.Provider>;
}
function connectionLabel(status:McpStatus|undefined,projectId:string|null){return !status?"Unknown":!status.active?"Disabled":status.projectId===projectId?"Enabled":"Other project";}
export function WorkspaceStatusControls(){
 const x=useWorkspaceExperience();if(!x)return null;
 return <>
  {(["local","remote"] as const).map(mode=>{
   const label=mode==="local"?"Local MCP":"Remote grant",state=connectionLabel(x.connections[mode],x.projectId),active=x.transientTarget?.kind==="connection"&&x.transientTarget.mode===mode;
   return <Tooltip key={mode} text={label+" · "+state}><Button data-architect-id={"status.connection."+mode} className="wx-status-control" variant="link" aria-label={label+": "+state} aria-expanded={active} onClick={e=>active?x.closeTransient():x.open({kind:"connection",mode},e.currentTarget)}><span className="wx-status-dot" data-state={state}/><span className="wx-status-mini"><Icon name={mode==="local"?"link":"external"}/></span><span className="wx-status-label">{label}</span></Button></Tooltip>;
  })}
  <span className="wx-status-core" title={x.ready?"Core connected":"Core unavailable"}><span className="wx-status-dot" data-state={x.ready?"Enabled":"Error"}/><span className="wx-status-label">{x.ready?"Online":"Offline"}</span></span>
  <span className="wx-status-divider" aria-hidden="true"/>
  <Tooltip text={x.unread?x.unread+" unread notifications":"Notifications"}><Button data-architect-id="status.notifications" className="wx-bell" variant="link" presentation="icon" aria-label={"Notifications ("+x.unread+" unread)"} aria-expanded={x.transientTarget?.kind==="notifications"} onClick={e=>x.transientTarget?.kind==="notifications"?x.closeTransient():x.open({kind:"notifications"},e.currentTarget)}><Icon name="bell"/>{x.unread>0&&<span className="wx-unread-count" data-architect-id="status.notification-count" key={x.unread}>{x.unread>99?"99+":x.unread}</span>}</Button></Tooltip>
 </>;
}
function ReadState({label}:{label:string}){const tone=["Free","Done","Enabled","Complete","Completed"].includes(label)?"success":["In progress","Busy"].includes(label)?"info":label==="Suspended"?"muted":["High","Urgent","Reserved","Other project"].includes(label)?"warning":["Error","Failed","Interrupted"].includes(label)?"danger":"neutral";return <span className="wx-state" data-tone={tone}><span className="wx-state-dot"/>{label}</span>;}
function DetailField({label,children}:{label:string;children:ReactNode}){return <div className="wx-detail-field"><small>{label}</small><strong>{children}</strong></div>;}
function DetailSection({title,children,anchor}:{title:string;children:ReactNode;anchor?:string}){return <section className="wx-detail-section" data-architect-id={anchor}><h3>{title}</h3>{children}</section>;}
function Inbox({x}:{x:Experience}){
 const [filter,setFilter]=useState<"all"|"unread">("all");
 const rows=x.notices.filter(n=>filter==="all"||!n.read);
 const inbox=useRef<HTMLDivElement>(null);
 function focusAfter(id?:string){
  requestAnimationFrame(()=>{
   const root=inbox.current;if(!root)return;
   const buttons=[...root.querySelectorAll<HTMLButtonElement>('[data-architect-id="notifications.entry"]')];
   const button=buttons.find(b=>b.dataset.architectInstance===id)||buttons[0]||root.querySelector<HTMLButtonElement>('[data-architect-id="notifications.filter.'+filter+'"]');
   button?.focus({preventScroll:true});
  });
 }
 function markOne(id:string){x.mark(id);focusAfter(id);}
 function markAll(){x.markAll();focusAfter();}
 function clearRead(){x.clearRead();focusAfter();}
 return <div ref={inbox} className="wx-inbox">{x.transientError&&<p className="wx-inline-warning" role="alert">{x.transientError}</p>}
  <div className="wx-inbox-tools">
   <div role="group" aria-label="Filter notifications" className="wx-segmented">
    <Button data-architect-id="notifications.filter.all" size="small" variant="link" aria-pressed={filter==="all"} onClick={()=>setFilter("all")}>All</Button>
    <Button data-architect-id="notifications.filter.unread" size="small" variant="link" aria-pressed={filter==="unread"} onClick={()=>setFilter("unread")}>Unread{ x.unread?" ("+x.unread+")":""}</Button>
   </div>
   <div className="wx-tool-group"><ChromeButton anchor="notifications.read-all" icon="check" label="Mark all read" disabled={!x.unread} onClick={markAll}/><ChromeButton anchor="notifications.clear-read" icon="remove" label="Clear read notifications" disabled={!x.notices.some(n=>n.read)} onClick={clearRead}/></div>
  </div>
  {!rows.length?<div className="wx-empty"><span className="wx-empty-icon"><Icon name={filter==="unread"?"check":"bell"}/></span><strong>{filter==="unread"?"You're all caught up":"No notifications"}</strong></div>:<div className="wx-notice-list">{rows.map(n=><article className="wx-notice" key={n.id} data-architect-id="notifications.surface" data-architect-instance={n.id} data-unread={!n.read} data-tone={n.tone}>
   <Button data-architect-id="notifications.entry" data-architect-instance={n.id} variant="link" className="wx-notice-open" onClick={()=>x.openNotice(n)}>
    <span className="wx-notice-icon"><Icon name={toneIcon[n.tone]}/></span><span className="wx-notice-copy"><strong>{n.title}</strong><span>{n.message}</span><small>{clock(n.created)}</small></span>{!n.read&&<span className="wx-notice-dot" aria-label="Unread"/>}
   </Button>
   {!n.read&&<div className="wx-notice-action"><ChromeButton anchor={"notifications.mark."+n.id} icon="check" label={"Mark "+n.title+" read"} onClick={()=>markOne(n.id)}/></div>}
  </article>)}</div>}
 </div>;
}
export function Detail({x,target}:{x:Experience;target:DrawerTarget}){
 const [value,setValue]=useState<any>(null),[error,setError]=useState(""),[pending,setPending]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(!("id" in target)||target.kind==="delivery"||target.kind==="document"||!x.projectId||!x.ready)return;
  let live=true,sequence=0;const id=target.id,projectId=x.projectId,method=target.kind==="work"?"work.get":target.kind==="chat"?"chat.get":"note.get";
  function load(){const ticket=++sequence;setPending(true);setError("");void window.architect.call<any>(method,{projectId,id}).then(result=>{if(live&&ticket===sequence){if(!result||result.archived||result.status==="Archived"){setValue(null);setError("Record is archived or unavailable.");}else setValue(result);setPending(false);}}).catch(reason=>{if(live&&ticket===sequence){setValue(null);setError(String(reason));setPending(false);}});}
  load();
  const off=target.kind==="activity"?window.architect.onKnowledgeChanged(c=>{if(c.projectId===projectId&&c.id===id)load();}):window.architect.onCollaborationChanged(c=>{if(c.projectId===projectId&&c.id===id)load();});
  return()=>{live=false;off();};
 },[target,x.projectId,x.ready,retry]);
 if(target.kind==="notifications")return <Inbox x={x}/>;
 if(target.kind==="session")return <SessionBrief projectId={x.projectId} ready={x.ready} open={x.open}/>;
 if(target.kind==="coordination")return <CoordinationView projectId={x.projectId} ready={x.ready} open={x.open}/>;
 if(target.kind==="reviews"||target.kind==="delivery")return <DeliveryReviewPanel projectId={x.projectId} ready={x.ready} target={target} open={x.open}/>;
 if(target.kind==="connection"){
  const s=x.connections[target.mode],label=target.mode==="local"?"Local MCP":"Remote grant",state=connectionLabel(s,x.projectId);
  return <div className="wx-detail"><div className="wx-detail-hero"><span className="wx-hero-icon"><Icon name="link"/></span><h2>{label}</h2><ReadState label={state}/></div>
   <div className="wx-detail-grid"><DetailField label="Last observed request">{clock(s?.lastSuccess)}</DetailField><DetailField label="Project">{s?.active?(s.projectId===x.projectId?"Current project":"Other project"):"Not enabled"}</DetailField></div>
   {s?.active&&<DetailSection title="Permissions"><div className="wx-detail-grid"><DetailField label="Knowledge">{s.allowWrite?"Read / write":"Read only"}</DetailField><DetailField label="Architecture">{s.architectureShared?(s.architectureWrite?"Read / write":"Read only"):"Private"}</DetailField><DetailField label="Collaboration">{s.collaboration?"Shared":"Private"}</DetailField><DetailField label="Lab">{s.uiLab?"Enabled":"Disabled"}</DetailField></div></DetailSection>}
  </div>;
 }
 if(!value)return <div className="wx-empty">{pending&&x.ready?<><span className="wx-empty-icon"><Icon name="busy" busy/></span><strong>Loading…</strong></>:<><span className="wx-empty-icon"><Icon name="warning"/></span><strong>{x.ready?"Details unavailable":"Core unavailable"}</strong>{error&&<p>{error}</p>}{x.ready&&<Button onClick={()=>setRetry(v=>v+1)} icon="refresh">Retry</Button>}</>}</div>;
 return <div className="wx-detail">
  {error&&<div className="wx-inline-warning" role="status">Last available data · refresh failed <Button size="small" onClick={()=>setRetry(v=>v+1)}>Retry</Button></div>}
  {!x.ready&&<div className="wx-inline-warning">Last available data · offline</div>}
  {target.kind==="work"?<>
   <div className="wx-detail-kicker"><span>{value.workId||"Work item"}</span><ReadState label={value.status}/></div>
   <h2 data-architect-id="overview.detail.title">{value.title}</h2>
   {value.nextAction&&<section className="wx-next-action"><h3>Next action</h3><p>{value.nextAction}</p></section>}
   <OperationalActions key={value.id} kind="work" record={value} projectId={x.projectId} ready={x.ready&&!error&&!pending} activePage={x.activePage} open={x.open} close={x.showRelated} onSaved={setValue}/>
   <div className="wx-detail-grid"><DetailField label="Owner">{value.owner||"Unassigned"}</DetailField><DetailField label="Priority">{value.priority||"Normal"}</DetailField>{value.area&&<DetailField label="Area">{value.area}</DetailField>}</div>
   <WorkAssignments workId={value.id} projectId={x.projectId} ready={x.ready} open={x.open}/>
   {value.objective&&<DetailSection title="Objective" anchor="inspector.objective"><MarkdownView source={String(value.objective).replace(/^\s*#{1,6}\s+Objective\s*(?:\r?\n|$)/i,"")} label="Work item objective" showOutline={false}/></DetailSection>}
   {value.links&&<DetailSection title="References" anchor="inspector.references"><p>{value.links}</p></DetailSection>}
  </>:target.kind==="chat"?<>
   <div className="wx-detail-kicker"><span>{value.role||"Chat slot"}</span><ReadState label={value.availability}/></div>
   <h2 data-architect-id="drawer.chat.title">{value.label}</h2>
   <OperationalActions key={value.id} kind="chat" record={value} projectId={x.projectId} ready={x.ready&&!error&&!pending} activePage={x.activePage} open={x.open} close={x.showRelated} onSaved={setValue}/>
   <div className="wx-detail-grid"><DetailField label="Area">{value.area||"—"}</DetailField><DetailField label="Provider">{value.conversation?.provider||"—"}</DetailField></div>
   <DetailSection title="Current assignment" anchor="inspector.assignment">{value.currentAssignment?<><p>{value.currentAssignment.payload?.brief}</p>{value.linkedWorkItems?.map((w:any)=><Button key={w.id} data-architect-id="drawer.chat.work" data-architect-instance={w.id} className="wx-assignment" variant="secondary" onClick={()=>x.open({kind:"work",id:w.id})}><span><small>{w.workId}</small><strong>{w.title}</strong></span><Icon name="next"/></Button>)}</>:<p className="wx-muted">No current assignment</p>}</DetailSection>
   {value.latestDelivery&&<DetailSection title="Latest delivery" anchor="inspector.latest-delivery"><div className="wx-detail-kicker"><ReadState label={deliveryStatus(value.latestDelivery.payload?.outcome)}/><small>{clock(value.latestDelivery.at)}</small></div><p>{value.latestDelivery.payload?.result}</p>{value.latestDelivery.payload?.nextAction&&<p>{value.latestDelivery.payload.nextAction}</p>}<Button data-architect-id="drawer.chat.review" icon="check" variant="secondary" disabled={!x.ready} onClick={()=>x.open({kind:"delivery",id:value.id,deliveryId:value.latestDelivery.id})}>View delivery</Button></DetailSection>}
  </>:<>
   <div className="wx-detail-kicker"><span>{value.kind||"Event"}</span><small>{clock(value.occurredOn||value.date||value.updatedAt)}</small></div>
   <h2 data-architect-id="drawer.activity.title">{value.title}</h2>
   {value.summary&&<p className="wx-muted">{value.summary}</p>}
   {value.relatedWorkId&&<Button data-architect-id="drawer.activity.related" icon="link" variant="secondary" onClick={()=>x.open({kind:"work",id:value.relatedWorkId})}>Related work</Button>}
   {value.body&&<MarkdownView source={value.body} label="Activity details" showOutline={false}/>}
  </>}
 </div>;
}
export const targetKey=(target:DrawerTarget)=>target.kind+("id" in target?":"+target.id:"mode" in target?":"+target.mode:"")+(target.kind==="delivery"?":"+target.deliveryId:target.kind==="actions"?":"+target.category:"");

// The only modal drawer in the migrated workspace. Other sections retain a
// compatibility detail overlay until their own layout is migrated.
export function TransientDrawer(){
 const x=useWorkspaceExperience(),target=x?.transientTarget??null;
 const dialog=useRef<HTMLDialogElement>(null);
 const key=target?targetKey(target):"";
 useLayoutEffect(()=>{
  const el=dialog.current;if(!el||!target)return;
  if(!el.open&&!document.querySelector("dialog[open]"))el.showModal();
  const focus=()=>el.querySelector<HTMLButtonElement>('[data-architect-id="drawer.close"]')?.focus({preventScroll:true});
  focus();return()=>{if(el.open)el.close();};
 },[key]);
 if(!x||!target)return null;
 const surface:Experience={...x,target,open:x.openLinked,close:x.closeTransient,back:x.backTransient,canBack:x.transientCanBack,showRelated:x.closeTransient};
 const temporary=target.kind==="notifications"||target.kind==="connection";
 function close(){if(!temporary&&!requestOperationalLeave())return;x!.closeTransient();}
 return <dialog ref={dialog} data-architect-id="workspace.transient" className="wx-drawer wx-transient" aria-modal="true" aria-label={detailNames[target.kind]} data-open={true} data-docked={false} style={{"--wx-drawer-width":"420px"} as CSSProperties} onCancel={event=>{event.preventDefault();close();}} onClick={event=>{if(event.target===event.currentTarget){const r=event.currentTarget.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)close();}}}>
  <header className="wx-drawer-header" data-architect-id="drawer.header">
   {x.transientCanBack&&<ChromeButton anchor="drawer.back" icon="previous" label="Back" onClick={x.backTransient}/>}
   <h2>{detailNames[target.kind]}</h2><ChromeButton anchor="drawer.close" icon="close" label="Close drawer" onClick={close}/>
  </header>
  <div className="wx-drawer-body" data-architect-id="drawer.body" key={key}><Detail x={surface} target={target}/></div>
  {target.kind==="connection"?<footer className="wx-drawer-footer"><Button data-architect-id="drawer.context" variant="secondary" icon="view" disabled={!x.ready} onClick={()=>x.navigate({kind:"inspector"})}>Context Inspector</Button><Button data-architect-id="drawer.open-record" variant="primary" icon="next" disabled={!x.ready} onClick={()=>x.navigate(target)}>Open settings</Button></footer>:["work","chat","activity"].includes(target.kind)?<footer className="wx-drawer-footer"><Button data-architect-id="drawer.open-record" variant="primary" icon="next" disabled={!x.ready} onClick={()=>x.navigate(target)}>Open record</Button></footer>:null}
 </dialog>;
}
export const WorkspaceDrawer=TransientDrawer;
