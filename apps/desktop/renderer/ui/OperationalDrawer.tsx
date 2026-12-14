import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {Button} from "./Buttons.js";
import {Icon,type IconName} from "./OutlineIcon.js";
import type {DrawerTarget} from "./WorkspaceExperience.js";
import {readCoordination,assignedIds} from "./Supervision.js";
import {workBrief,readReviews,saveReview,deliveryStatus,registerOperationalGuard,type Review} from "./OperationalModel.js";
type Open=(target:DrawerTarget)=>void;
type Mode=""|"status"|"assign"|"brief";
type Props={kind:"work"|"chat";record:any;projectId:string|null;ready:boolean;activePage:string;open:Open;close:()=>void;onSaved:(value:any)=>void};
function Action({anchor,icon,label,onClick,disabled=false,expanded,controls}:{anchor:string;icon:IconName;label:string;onClick:()=>void;disabled?:boolean;expanded?:boolean;controls?:string}){
 return <Button data-architect-id={anchor} className="wx-operation-button" variant="secondary" disabled={disabled} aria-expanded={expanded} aria-controls={controls} onClick={onClick}><Icon name={icon}/><span>{label}</span></Button>;
}
function Notice({message,error=false}:{message:string;error?:boolean}){return message?<p data-architect-id="drawer.operation.feedback" className={"wx-operation-feedback"+(error?" error":"")} role={error?"alert":"status"}>{message}</p>:null;}
function FormActions({cancel,submit,label,disabled,busy}:{cancel:()=>void;submit:()=>void;label:string;disabled?:boolean;busy?:boolean}){return <div className="wx-operation-footer"><Button data-architect-id="drawer.operation.cancel" variant="secondary" disabled={busy} onClick={cancel}>Cancel</Button><Button data-architect-id="drawer.operation.confirm" variant="primary" disabled={disabled||busy} onClick={submit}>{busy?"Saving…":label}</Button></div>;}
export function OperationalActions({kind,record,projectId,ready,activePage,open,close,onSaved}:Props){
 const advancedId=useId();
 const [advanced,setAdvanced]=useState(false),[preflight,setPreflight]=useState<{known:boolean;labels:string[]}|null>(null);
 const [mode,setMode]=useState<Mode>(""),[status,setStatus]=useState(record.status||""),[options,setOptions]=useState<any[]>([]),[choice,setChoice]=useState(""),[query,setQuery]=useState(""),[brief,setBrief]=useState(""),[message,setMessage]=useState(""),[error,setError]=useState(false),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false);
 const pin=useRef<any>(null),mounted=useRef(true),form=useRef<HTMLDivElement>(null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{if(!mode||mode==="brief")return;return registerOperationalGuard(()=>{setError(true);setMessage(busy?"Saving; wait for the receipt.":"Save or cancel this form before leaving.");return false;});},[mode,busy]);
 useLayoutEffect(()=>{if(mode){const el=form.current;el?.closest(".wx-drawer-body,.wx-inspector-body")?.scrollTo({top:0,behavior:"instant"});requestAnimationFrame(()=>el?.querySelector<HTMLElement>("input,textarea,button:not(:disabled)")?.focus({preventScroll:true}));}},[mode]);
 const editable=ready&&!!projectId;
 const isWork=kind==="work",assignable=isWork?["Open","In progress"].includes(record.status):record.availability==="Free";
 function cancel(){if(busy)return;setMode("");setMessage("");setError(false);}
 function fail(reason:unknown){setError(true);setMessage(String(reason instanceof Error?reason.message:reason));}
 function begin(next:Mode){if(busy||!ready)return;pin.current={...record};setMessage("");setError(false);setOptions([]);setChoice("");setQuery("");setStatus(record.status||"");setBrief(next==="assign"&&isWork?workBrief(record).slice(0,4096):next==="brief"?workBrief(record):"");setMode(next);}
 useEffect(()=>{
  if(!projectId||!ready||!["assign","brief"].includes(mode))return;
  let live=true;setLoading(true);
  async function load(){
   try{
    if(mode==="brief"){
     let offset=0,found:any[]=[],partial=false;
     for(let i=0;i<6;i++){const page=await window.architect.call<{items:any[];nextOffset:number|null}>("note.list",{projectId,archived:false,limit:80,offset});found.push(...page.items.filter(n=>n.kind==="Rule"&&n.visibility==="AI"&&(!n.ruleArea||n.ruleArea.toLowerCase()===String(record.area||"").toLowerCase())));if(page.nextOffset===null)break;if(i===5)partial=true;offset=page.nextOffset;}
     const rules=await Promise.all(found.slice(0,8).map(n=>window.architect.call<any>("note.get",{projectId,id:n.id})));
     if(live){setBrief(workBrief(pin.current,rules)+(partial||found.length>8?"\n\nRule list is partial; consult remaining rules before implementation.":rules.length?"":"\n\nNo matching shared rules."));}
    }else{
     const method=isWork?"chat.list":"work.list";let offset=0,items:any[]=[];
     for(let i=0;i<6;i++){const page=await window.architect.call<{items:any[];nextOffset:number|null}>(method,{projectId,...(isWork?{availability:"Free"}:{}),limit:80,offset});items.push(...page.items.filter(x=>isWork?x.availability==="Free":["Open","In progress"].includes(x.status)));if(page.nextOffset===null)break;offset=page.nextOffset;}
     if(live)setOptions(items);
    }
   }catch(e){if(live)fail(e);}finally{if(live)setLoading(false);}
  }
  void load();return()=>{live=false;};
 },[mode,projectId]);
 const option=options.find(v=>v.id===choice);
 function choose(id:string){setChoice(id);const item=options.find(v=>v.id===id);if(!isWork&&item)setBrief(workBrief(item).slice(0,4096));}
 useEffect(()=>{setPreflight(null);if(mode!=="assign"||!choice||!projectId)return;let live=true;const workId=isWork?record.id:choice;void (async()=>{try{const result=await readCoordination(projectId);if(live)setPreflight({known:result.complete,labels:result.slots.filter(s=>assignedIds(s)?.includes(workId)).map(s=>s.label)});}catch{if(live)setPreflight({known:false,labels:[]});}})();return()=>{live=false;};},[mode,choice,projectId,isWork,record.id]);
 async function submit(){
  if(!editable||busy||!pin.current)return;setBusy(true);setMessage("");setError(false);
  try{
   if(mode==="status"){
    if(status===pin.current.status||!["Open","In progress","Done"].includes(status))return;
    const updated=await window.architect.call<any>("work.save",{projectId,id:pin.current.id,revision:pin.current.revision,status,requestId:crypto.randomUUID()});
    if(mounted.current){onSaved(updated);setMode("");setMessage("Status saved.");}
   }else if(mode==="assign"){
    if(!option||!brief.trim())return;
    const work=isWork?pin.current:option,slot=isWork?option:pin.current;
    const currentWork=await window.architect.call<any>("work.get",{projectId,id:work.id});
    if(currentWork.revision!==work.revision||!["Open","In progress"].includes(currentWork.status))throw Error("Work item changed; cancel and reopen the form.");
    const updated=await window.architect.call<any>("chat.reserve",{projectId,id:slot.id,revision:slot.revision,conversationId:slot.conversationId,workIds:[work.id],brief:brief.trim(),requestId:crypto.randomUUID()});
    if(mounted.current){if(!isWork)onSaved(updated);setMode("");setMessage("Assignment reserved · "+updated.label);}
   }
  }catch(e){if(mounted.current)fail(e);}finally{if(mounted.current)setBusy(false);}
 }
 async function copy(){if(!ready||!brief.trim()||busy)return;try{const ok=await window.architect.copyText(brief);if(ok===false)throw Error("Clipboard unavailable");setMessage("Brief copied");setError(false);}catch(e){fail(e);}}
 function related(){window.dispatchEvent(new CustomEvent("architect-lab-related",{detail:{projectId,kind,id:record.id}}));close();}
 return <div ref={form} className="wx-operations" data-mode={mode||"idle"}>
  {!mode?<><div className="wx-operations-idle"><div className="wx-operation-actions">
   {activePage==="overview"&&<Action anchor="drawer.related" icon="link" label={isWork?"Related chats":"Related work"} disabled={!ready} onClick={related}/>}
   <Action anchor="drawer.advanced" icon={advanced?"up":"down"} label={advanced?"Hide advanced":"Advanced"} expanded={advanced} controls={advancedId} disabled={!ready} onClick={()=>setAdvanced(v=>!v)}/>
  </div><div id={advancedId} className="wx-advanced-disclosure" data-expanded={advanced} aria-hidden={!advanced} inert={!advanced}><div className="wx-advanced-disclosure-inner"><div className="wx-operation-actions wx-advanced-actions" data-architect-id="drawer.advanced.actions">
   {isWork&&<Action anchor="drawer.work.status" icon="edit" label="Change status" disabled={!editable||record.status==="Archived"} onClick={()=>begin("status")}/>}
   {assignable&&<Action anchor="drawer.assign" icon="add" label="Assign" disabled={!editable} onClick={()=>begin("assign")}/>}
   {isWork&&<Action anchor="drawer.copy-brief" icon="copy" label="Export brief" disabled={!ready} onClick={()=>begin("brief")}/>}
  </div></div></div></div><Notice message={message} error={error}/></>:<section className="wx-operation-form" data-architect-id="drawer.operation.form">
   <h3>{mode==="status"?"Correct status":mode==="assign"?"Reserve chat":"Operational brief"}</h3>
   {mode==="status"?<><div className="wx-choice-group" role="group" aria-label="Work status">{["Open","In progress","Done"].map(s=><Button data-architect-id="drawer.status.choice" data-architect-instance={s} key={s} variant="secondary" aria-pressed={status===s} disabled={busy} onClick={()=>setStatus(s)}>{s}</Button>)}</div><FormActions cancel={cancel} submit={submit} label="Save status" busy={busy} disabled={!editable||status===pin.current?.status}/></>:mode==="assign"?<>
    <label className="wx-form-label">{isWork?"Available chats":"Active work"}<input data-architect-id="drawer.assign.search" className="wb-input" placeholder="Search…" value={query} disabled={busy} onChange={e=>setQuery(e.target.value)}/></label>
    <div className="wx-assignment-choices" role="group" aria-label={isWork?"Available chats":"Active work"}>
     {options.filter(v=>(v.title||v.label||"").toLowerCase().includes(query.toLowerCase())).slice(0,20).map(v=><Button key={v.id} data-architect-id="drawer.assign.choice" data-architect-instance={v.id} variant="link" className="wx-choice-row" aria-pressed={choice===v.id} disabled={busy} onClick={()=>choose(v.id)}><span><strong>{v.title||v.label}</strong><small>{isWork?v.area:v.status}</small></span>{choice===v.id&&<Icon name="check"/>}</Button>)}
     {loading?<p>Loading…</p>:!options.length?<p>No available {isWork?"chats":"work"}</p>:null}
    </div>
    <label className="wx-form-label">Assignment brief<textarea data-architect-id="drawer.assign.brief" className="wb-input" rows={4} value={brief} maxLength={4096} disabled={busy} onChange={e=>setBrief(e.target.value)}/></label>
    {choice&&<p data-architect-id="drawer.assign.preflight" className="wx-operation-note">{!preflight?"Checking recorded assignments…":preflight.labels.length?"Also assigned to: "+preflight.labels.join(", ")+(preflight.known?". Confirm intentional overlap.":". Other assignments may be unavailable."):preflight.known?"No other recorded assignment.":"Assignment coverage is incomplete."}</p>}
    <p className="wx-operation-note">Reserves the chat. It does not start the agent or change the work owner.</p>
    <FormActions cancel={cancel} submit={submit} label="Confirm assignment" disabled={!editable||!choice||!brief.trim()||loading||!preflight} busy={busy}/>
   </>:<>
    <textarea data-architect-id="drawer.brief.preview" className="wb-input" rows={8} value={brief} readOnly aria-label="Operational brief"/>
    {loading&&<p>Loading applicable rules…</p>}<FormActions cancel={cancel} submit={copy} label="Copy" disabled={loading||!brief.trim()||error}/>
   </>}
   <Notice message={message} error={error}/>
  </section>}
 </div>;
}
type DeliveryTarget=Extract<DrawerTarget,{kind:"reviews"|"delivery"}>;
type Entry={slot:any;delivery:any};
function deliveryDate(value:string){const d=new Date(value);return Number.isFinite(d.getTime())?d.toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}):value;}
export function DeliveryReviewPanel({projectId,ready,target,open}:{projectId:string|null;ready:boolean;target:DeliveryTarget;open:Open}){
 const reviewPin=useRef(0),savedSnapshot=useRef({outcome:"Accepted",note:""});
 const [rows,setRows]=useState<Entry[]>([]),[reviews,setReviews]=useState(()=>readReviews(projectId)),[filter,setFilter]=useState("pending"),[note,setNote]=useState(""),[decision,setDecision]=useState<"Accepted"|"Changes requested">("Accepted"),[message,setMessage]=useState(""),[error,setError]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 useEffect(()=>{if(!projectId||!ready){setLoading(false);return;}let live=true;setLoading(true);
  async function load(){
   try{
    let next:Entry[]=[];
    if(target.kind==="delivery"){const slot=await window.architect.call<any>("chat.get",{projectId,id:target.id});const delivery=slot.latestDelivery?.id===target.deliveryId?slot.latestDelivery:(await window.architect.call<{items:any[]}>("chat.history",{projectId,id:slot.id,offset:0,limit:80})).items.find(v=>v.id===target.deliveryId);if(!delivery)throw Error("Delivery unavailable");next=[{slot,delivery}];}
    else{let offset=0;for(let i=0;i<6;i++){const page=await window.architect.call<{items:any[];nextOffset:number|null}>("chat.list",{projectId,offset,limit:80});for(const slot of page.items)if(slot.latestDelivery?.id)next.push({slot,delivery:slot.latestDelivery});if(page.nextOffset===null)break;offset=page.nextOffset;}}
    if(live){setRows(next.sort((a,b)=>String(b.delivery.at).localeCompare(String(a.delivery.at))));const existing=target.kind==="delivery"?readReviews(projectId)[target.deliveryId]:null;if(existing){setDecision(existing.outcome);setNote(existing.note);reviewPin.current=existing.revision;savedSnapshot.current={outcome:existing.outcome,note:existing.note};}setError(false);}
   }catch(e){if(live){setError(true);setMessage(String(e));}}finally{if(live)setLoading(false);}
  }void load();return()=>{live=false;};
 },[projectId,ready,target.kind,target.kind==="delivery"?target.deliveryId:""]);
 const reviewDirty=target.kind==="delivery"&&(decision!==savedSnapshot.current.outcome||note!==savedSnapshot.current.note);
 useEffect(()=>{if(!reviewDirty&&!busy)return;return registerOperationalGuard(()=>{setError(true);setMessage(busy?"Saving; wait for the receipt.":"Save or cancel your review before leaving.");return false;});},[reviewDirty,busy]);
 function refreshReviews(){setReviews(readReviews(projectId));}
 useEffect(()=>{window.addEventListener("architect-lab-reviews",refreshReviews);return()=>window.removeEventListener("architect-lab-reviews",refreshReviews);},[projectId]);
 if(loading)return <div className="wx-empty">Loading deliveries…</div>;
 if(target.kind==="reviews"){const filtered=rows.filter(({delivery})=>filter==="all"||!reviews[delivery.id]);return <div className="wx-detail wx-review-list">
  <div className="wx-segmented" role="group" aria-label="Delivery filter"><Button data-architect-id="reviews.pending" variant="link" aria-pressed={filter==="pending"} onClick={()=>setFilter("pending")}>Not reviewed ({rows.filter(r=>!reviews[r.delivery.id]).length})</Button><Button data-architect-id="reviews.all" variant="link" aria-pressed={filter==="all"} onClick={()=>setFilter("all")}>All</Button></div>
  <p className="wx-operation-note">Latest deliveries per chat · Optional review</p>
  {filtered.map(({slot,delivery})=><Button key={delivery.id} data-architect-id="reviews.entry" data-architect-instance={delivery.id} className="wx-review-row" variant="link" onClick={()=>open({kind:"delivery",id:slot.id,deliveryId:delivery.id})}><span><strong>{slot.label}</strong><small>{deliveryStatus(delivery.payload?.outcome)} · {deliveryDate(delivery.at)}</small></span><span className="wx-review-status" data-state={reviews[delivery.id]?.outcome||"Pending"}>{reviews[delivery.id]?.outcome||"Not reviewed"}</span><Icon name="next"/></Button>)}
  {!filtered.length&&!error&&<div className="wx-empty">{filter==="pending"?"No unreviewed deliveries":"No recent deliveries"}</div>}<Notice message={message} error={error}/>
 </div>;}
 const row=rows[0];if(!row)return <div className="wx-detail"><Notice message={message||"Delivery unavailable"} error/></div>;
 const existing=reviews[row.delivery.id];
 async function save(){
  if(!ready||busy)return;setBusy(true);
  try{
   const slot=await window.architect.call<any>("chat.get",{projectId,id:row.slot.id});
   if(slot.latestDelivery?.id!==row.delivery.id)throw Error("Latest delivery changed; reopen the review.");
   const saved=saveReview(projectId,{deliveryId:row.delivery.id,slotId:row.slot.id,conversationId:row.delivery.conversationId,outcome:decision,note:note.trim()},reviewPin.current);
   reviewPin.current=saved.revision;savedSnapshot.current={outcome:saved.outcome,note:saved.note};setNote(saved.note);setError(false);setMessage(decision+" · saved");
  }catch(e){setError(true);setMessage(String(e));}finally{setBusy(false);}
 }
 return <div className="wx-detail">
  <div className="wx-detail-kicker"><span>{deliveryStatus(row.delivery.payload?.outcome)}</span><small>{deliveryDate(row.delivery.at)}</small></div>
  <h2 data-architect-id="reviews.title">{row.slot.label}</h2>
  {row.delivery.payload?.result&&<section className="wx-detail-section"><h3>Result</h3><p>{row.delivery.payload.result}</p></section>}
  {row.delivery.payload?.nextAction&&<section className="wx-next-action"><h3>Next action</h3><p>{row.delivery.payload.nextAction}</p></section>}
  <section className="wx-operation-form"><h3>Review (optional)</h3>
   <div role="group" aria-label="Review outcome" className="wx-choice-group">{(["Accepted","Changes requested"] as const).map(v=><Button key={v} data-architect-id="reviews.outcome" data-architect-instance={v} variant="secondary" aria-pressed={v===decision} onClick={()=>setDecision(v)}>{v}</Button>)}</div>
   <label className="wx-form-label">Review note<textarea data-architect-id="reviews.note" className="wb-input" rows={4} value={note} maxLength={4096} onChange={e=>setNote(e.target.value)}/></label>
   <p className="wx-operation-note">This review is saved on this device.</p>
   <div className="wx-operation-footer">{reviewDirty&&<Button data-architect-id="reviews.cancel" variant="secondary" disabled={busy} onClick={()=>{setDecision(savedSnapshot.current.outcome as "Accepted"|"Changes requested");setNote(savedSnapshot.current.note);setError(false);setMessage("");}}>Cancel</Button>}<Button data-architect-id="reviews.save" variant="primary" disabled={busy||!ready||(decision==="Changes requested"&&!note.trim())} onClick={save}>Save review</Button></div>
   {existing&&<small className="wx-review-receipt" data-architect-id="reviews.saved-state">{existing.outcome} · {deliveryDate(existing.reviewedAt)}</small>}
   <Notice message={message} error={error}/>
  </section>
  <Button data-architect-id="reviews.open-chat" variant="secondary" icon="chat" onClick={()=>open({kind:"chat",id:row.slot.id})}>Open chat details</Button>
 </div>;
}
