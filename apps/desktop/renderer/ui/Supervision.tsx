import {useEffect,useState} from "react";
import {Button} from "./Buttons.js";
import {Icon} from "./OutlineIcon.js";
import {prefKey} from "./OperationalModel.js";
import type {DrawerTarget} from "./WorkspaceExperience.js";
type Open=(target:DrawerTarget)=>void;
type Slot={id:string;label:string;revision:string;availability:string;area?:string;currentAssignment?:{id?:string;payload?:{workIds?:string[]}}|null;linkedWorkItems?:{id:string}[];latestDelivery?:{id:string;at:string}|null};
type Work={id:string;title:string;revision:string;status:string;priority?:string;nextAction?:string;owner?:string};
type EventRow={id:string;title:string;revision:string;date?:string};
type Page<T>={items:T[];nextOffset:number|null};
async function readBounded<T extends {id:string}>(method:string,projectId:string,cap:number,args:Record<string,unknown>={}){
 const items=new Map<string,T>();let offset=0;
 for(let i=0;i<20;i++){const page=await window.architect.call<Page<T>>(method,{projectId,limit:80,offset,...args});
  if(!Array.isArray(page.items))throw Error("Invalid project response");
  for(const item of page.items)if(items.size<cap||items.has(item.id))items.set(item.id,item);
  if(page.nextOffset===null)return {items:[...items.values()],complete:offset+page.items.length<=cap};
  if(items.size>=cap)return {items:[...items.values()],complete:false};
  if(!Number.isSafeInteger(page.nextOffset)||page.nextOffset<=offset)throw Error("Invalid continuation");
  offset=page.nextOffset;
 }
 return {items:[...items.values()],complete:false};
}
export function assignedIds(s:Slot):string[]|null{
 if(Array.isArray(s.currentAssignment?.payload?.workIds))return s.currentAssignment!.payload!.workIds!;
 if(s.currentAssignment===null)return [];
 if(Array.isArray(s.linkedWorkItems))return s.linkedWorkItems.map(w=>w.id);
 return null;
}
export async function readCoordination(projectId:string){
 const page=await readBounded<Slot>("chat.list",projectId,320);
 const slots=page.items.slice();
 const missing=slots.map((s,i)=>({s,i})).filter(({s})=>assignedIds(s)===null).slice(0,24);
 for(let i=0;i<missing.length;i+=6)await Promise.all(missing.slice(i,i+6).map(async({s,i})=>{try{const detail=await window.architect.call<Slot>("chat.get",{projectId,id:s.id});if(detail.revision===s.revision)slots[i]=detail;}catch{}}));
 return {slots,complete:page.complete&&slots.every(s=>assignedIds(s)!==null)};
}
function ReadRow({id,anchor,label,detail,onClick}:{id:string;anchor:string;label:string;detail?:string;onClick:()=>void}){return <Button data-architect-id={anchor} data-architect-instance={id} variant="link" className="wx-supervision-row" onClick={onClick}><span><strong>{label}</strong>{detail&&<small>{detail}</small>}</span><Icon name="next"/></Button>;}
function useCoordination(projectId:string|null,ready:boolean){
 const [state,setState]=useState<{slots:Slot[];complete:boolean}|null>(null),[error,setError]=useState(""),[version,retry]=useState(0);
 useEffect(()=>{if(!projectId||!ready){setState(null);return;}let live=true,seq=0;const load=()=>{const ticket=++seq;void readCoordination(projectId).then(value=>{if(live&&ticket===seq){setState(value);setError("");}}).catch(e=>{if(live&&ticket===seq)setError(String(e));});};load();const off=window.architect.onCollaborationChanged(c=>{if(c.projectId===projectId)load();});return()=>{live=false;off();};},[projectId,ready,version]);
 return {state,error,retry:()=>retry(v=>v+1)};
}
export function WorkAssignments({workId,projectId,ready,open}:{workId:string;projectId:string|null;ready:boolean;open:Open}){
 const {state,error,retry}=useCoordination(projectId,ready);
 const assigned=state?.slots.filter(s=>assignedIds(s)?.includes(workId))||[];
 return <section className="wx-detail-section" data-architect-id="drawer.work.assignments"><h3>Recorded assignments</h3>
  {!ready||error?<p className="wx-muted">Assignment data unavailable. {ready&&<Button size="small" onClick={retry}>Retry</Button>}</p>:!state?<p className="wx-muted">Loading assignments…</p>:<>
   {assigned.map(s=><ReadRow key={s.id} anchor="drawer.assignment.slot" id={s.id} label={s.label} detail={s.availability} onClick={()=>open({kind:"chat",id:s.id})}/>)}
   {!assigned.length&&<p className="wx-muted">{state.complete?"No recorded assignment":"No assignment found in available data"}</p>}
   {assigned.length>1&&<p className="wx-operation-note">Multiple recorded assignments. This is not proof of a conflict.</p>}
   {!state.complete&&<p className="wx-operation-note">Assignment coverage is incomplete.</p>}
  </>}
 </section>;
}
export function CoordinationView({projectId,ready,open}:{projectId:string|null;ready:boolean;open:Open}){
 const {state,error,retry}=useCoordination(projectId,ready);
 const [work,setWork]=useState<{items:Work[];complete:boolean}|null>(null),[problem,setProblem]=useState(""),[workVersion,retryWork]=useState(0);
 useEffect(()=>{if(!projectId||!ready)return;let live=true;let seq=0;const load=()=>{const ticket=++seq;void readBounded<Work>("work.list",projectId,500,{status:"Open"}).then(v=>{if(live&&seq===ticket){setWork(v);setProblem("");}}).catch(e=>{if(live&&seq===ticket)setProblem(String(e));});};load();const off=window.architect.onCollaborationChanged(c=>{if(c.projectId===projectId)load();});return()=>{live=false;off();};},[projectId,ready,workVersion]);
 const ranks:Record<string,number>={Urgent:3,High:2,Normal:1,Low:0};
 const candidates=(work?.items.filter(w=>!state?.slots.some(s=>assignedIds(s)?.includes(w.id)))||[]).sort((a,b)=>(ranks[b.priority||"Normal"]??1)-(ranks[a.priority||"Normal"]??1)||a.title.localeCompare(b.title));
 const free=state?.slots.filter(s=>s.availability==="Free")||[];
 return <div className="wx-detail"><section className="wx-detail-section"><h3>Unallocated work</h3>
  {!ready||error||problem?<p>Coordination data unavailable. {ready&&<Button onClick={()=>{retry();retryWork(v=>v+1);}} size="small">Retry</Button>}</p>:!state||!work?<p>Loading coordination…</p>:!state.complete?<p>Assignment coverage incomplete. Unallocated work cannot be established reliably.</p>:<>
   <p className="wx-operation-note">Open work with no recorded chat assignment. Dependencies and file overlap are not assessed.</p>
   <div className="wx-supervision-summary"><div><strong>{work.complete?"":"≥"}{candidates.length}</strong><span>Open, unallocated</span></div><div><strong>{free.length}</strong><span>Recorded free slots</span></div></div>
   {candidates.slice(0,30).map(w=><ReadRow key={w.id} anchor="coordination.work" id={w.id} label={w.title} detail={w.priority==="High"||w.priority==="Urgent"?w.priority+" priority":undefined} onClick={()=>open({kind:"work",id:w.id})}/>)}
   {!candidates.length&&<p>No unallocated open work in available records.</p>}
   {(!work.complete||candidates.length>30)&&<p className="wx-operation-note">Partial list. Consult Work items for more.</p>}
  </>}
 </section></div>;
}
type Snapshot={at:number;work:Work[];slots:Slot[];events:EventRow[];complete:boolean};
const snapshotKey=(p:string|null)=>prefKey(p)+":session-checkpoint-v1";
function loadCheckpoint(p:string|null):Snapshot|null{try{const v=JSON.parse(localStorage.getItem(snapshotKey(p))||"null");return v&&v.complete===true&&typeof v.at==="number"&&Array.isArray(v.work)&&Array.isArray(v.slots)&&Array.isArray(v.events)?v:null;}catch{return null;}}
async function readSnapshot(projectId:string):Promise<Snapshot>{
 const [w,s,e]=await Promise.all([readBounded<Work>("work.list",projectId,500),readCoordination(projectId),readBounded<EventRow>("chronology.list",projectId,200,{archived:false})]);
 // Store only identifiers, revisions, titles and status pointers, never assignment briefs or delivery content.
 return {at:Date.now(),complete:w.complete&&s.complete&&e.complete&&[...w.items,...s.slots,...e.items].every(v=>typeof v.revision==="string"&&v.revision.length>0),work:w.items.map(({id,title,revision,status})=>({id,title,revision,status})),slots:s.slots.map(({id,label,revision,availability,currentAssignment,latestDelivery})=>({id,label,revision,availability,currentAssignment:currentAssignment?{id:currentAssignment.id,payload:{workIds:currentAssignment.payload?.workIds}}:null,latestDelivery:latestDelivery?{id:latestDelivery.id,at:latestDelivery.at}:null})),events:e.items.map(({id,title,revision})=>({id,title,revision}))};
}
export function SessionBrief({projectId,ready,open}:{projectId:string|null;ready:boolean;open:Open}){
 const [baseline,setBaseline]=useState(()=>loadCheckpoint(projectId)),[current,setCurrent]=useState<Snapshot|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(true),[version,retry]=useState(0);
 useEffect(()=>{if(!projectId||!ready){setLoading(false);return;}let live=true,seq=0;const load=()=>{const ticket=++seq;setLoading(true);void readSnapshot(projectId).then(s=>{if(live&&ticket===seq){setCurrent(s);setError("");setLoading(false);}}).catch(e=>{if(live&&ticket===seq){setError(String(e));setLoading(false);}});};load();const changed=(c:{projectId:string})=>{if(c.projectId===projectId)load();};const off=[window.architect.onCollaborationChanged(changed),window.architect.onKnowledgeChanged(changed)];return()=>{live=false;off.forEach(fn=>fn());};},[projectId,ready,version]);
 const comparable=!!baseline&&!!current&&baseline.complete&&current.complete&&!loading&&!error&&ready;
 const workChanges=comparable?current!.work.filter(w=>baseline!.work.find(b=>b.id===w.id)?.revision!==w.revision):[];
 const slotChanges=comparable?current!.slots.filter(s=>baseline!.slots.find(b=>b.id===s.id)?.revision!==s.revision):[];
 const activityChanges=comparable?current!.events.filter(s=>baseline!.events.find(b=>b.id===s.id)?.revision!==s.revision):[];
 const deliveryChanges=comparable?current!.slots.filter(s=>s.latestDelivery?.id&&baseline!.slots.find(b=>b.id===s.id)?.latestDelivery?.id!==s.latestDelivery.id):[];
 const missing=comparable?[...baseline!.work.filter(w=>!current!.work.some(c=>c.id===w.id)),...baseline!.slots.filter(s=>!current!.slots.some(c=>c.id===s.id)),...baseline!.events.filter(s=>!current!.events.some(c=>c.id===s.id))].length:0;
 const hasChanges=workChanges.length+slotChanges.length+deliveryChanges.length+activityChanges.length+missing>0;
 const save=()=>{if(!current?.complete||!ready||loading||error)return;try{localStorage.setItem(snapshotKey(projectId),JSON.stringify(current));setBaseline(current);}catch(e){setError(String(e));}};
 return <div className="wx-detail" data-architect-id="session.brief">
  <div className="wx-detail-kicker"><span>{baseline?"Since checkpoint":"Session checkpoint"}</span>{baseline&&<small>{new Date(baseline.at).toLocaleString()}</small>}</div>
  <p className="wx-operation-note">Compares saved snapshots, not a complete event history. Opening the dashboard does not reset the checkpoint.</p>
  {!ready||error?<><p>Snapshot unavailable.</p>{ready&&<Button size="small" onClick={()=>retry(v=>v+1)}>Retry</Button>}</>:loading?<p>Reading current project…</p>:!current?.complete?<p>Coverage is incomplete. A reliable comparison or new checkpoint is unavailable.</p>:!baseline?<div className="wx-supervision-summary"><div><strong>{current.work.length}</strong><span>Work items</span></div><div><strong>{current.slots.length}</strong><span>Chat slots</span></div></div>:<>
   {workChanges.length>0&&<section className="wx-detail-section"><h3>Work changes · {workChanges.length}</h3>{workChanges.slice(0,20).map(w=><ReadRow key={w.id} anchor="session.work" id={w.id} label={w.title} detail={!baseline!.work.some(b=>b.id===w.id)?"New · "+w.status:baseline!.work.find(b=>b.id===w.id)?.status!==w.status?(baseline!.work.find(b=>b.id===w.id)?.status+" → "+w.status):"Updated · "+w.status} onClick={()=>open({kind:"work",id:w.id})}/>)}</section>}
   {slotChanges.length>0&&<section className="wx-detail-section"><h3>Chat changes · {slotChanges.length}</h3>{slotChanges.slice(0,20).map(s=><ReadRow key={s.id} anchor="session.chat" id={s.id} label={s.label} detail={s.availability} onClick={()=>open({kind:"chat",id:s.id})}/>)}</section>}
   {deliveryChanges.length>0&&<section className="wx-detail-section"><h3>Latest delivery changes · {deliveryChanges.length}</h3>{deliveryChanges.slice(0,20).map(s=><ReadRow key={s.id} anchor="session.delivery" id={s.id} label={s.label} onClick={()=>open({kind:"delivery",id:s.id,deliveryId:s.latestDelivery!.id})}/>)}</section>}
   {activityChanges.length>0&&<section className="wx-detail-section"><h3>Recorded activity changes · {activityChanges.length}</h3>{activityChanges.slice(0,20).map(s=><ReadRow key={s.id} anchor="session.activity" id={s.id} label={s.title} onClick={()=>open({kind:"activity",id:s.id})}/>)}</section>}
   {missing>0&&<p className="wx-operation-note">{missing} previously recorded items no longer returned. This does not establish deletion.</p>}
   {!hasChanges&&<div className="wx-empty wx-session-empty" data-architect-id="session.no-changes"><span className="wx-empty-icon"><Icon name="check"/></span><strong>No recorded changes</strong><small>Since the saved checkpoint</small></div>}
   {[workChanges,slotChanges,deliveryChanges,activityChanges].some(v=>v.length>20)&&<p className="wx-operation-note">First 20 changes per category shown. Open full sections for further detail.</p>}
  </>}
  {(!baseline||hasChanges)&&<Button data-architect-id="session.checkpoint" variant="secondary" icon="check" disabled={!current?.complete||loading||!ready||!!error} onClick={save}>{baseline?"Mark checkpoint reviewed":"Set checkpoint"}</Button>}
 </div>;
}
