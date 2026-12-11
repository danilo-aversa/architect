import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "./Buttons.js";
import { Dropdown } from "./Controls.js";
import { Icon, IconButton, type IconName } from "./Icon.js";
import { ProgressBar, RelativeDate } from "./DataDisplay.js";

export type FeedbackTone="info"|"success"|"warning"|"danger";
const toneIcons:Record<FeedbackTone,IconName>={info:"info",success:"success",warning:"warning",danger:"error"};
export type Notice={id:string;title:string;message:string;tone:FeedbackTone;created:number;read:boolean;visible:boolean;persistent?:boolean;undo?:()=>void};
const duration=(n:Notice)=>n.persistent?null:n.tone==="danger"?8000:5000;
export function useNotifications(){
  const [notices,setNotices]=useState<Notice[]>([]);
  const sequence=useRef(0),undoActions=useRef(new Map<string,()=>void>());
  function notify(input:Omit<Notice,"id"|"created"|"read"|"visible">){
    const id="notice-"+(++sequence.current);
    const {undo,...details}=input;
    if(undo)undoActions.current.set(id,undo);
    const invokeUndo=()=>{const action=undoActions.current.get(id);if(!action)return;undoActions.current.delete(id);setNotices(prev=>prev.map(n=>{if(n.id!==id)return n;const {undo:discard,...rest}=n;return rest;}));action();};
    setNotices(prev=>[{...details,...(undo?{undo:invokeUndo}:{}),id,created:Date.now(),read:false,visible:true},...prev]);
    return id;
  }
  function dismiss(id:string){setNotices(prev=>prev.map(n=>n.id===id?{...n,visible:false}:n));}
  function markRead(id:string){setNotices(prev=>prev.map(n=>n.id===id?{...n,read:true}:n));}
  function markAllRead(){setNotices(prev=>prev.map(n=>({...n,read:true})));}
  function clearUndo(){undoActions.current.clear();setNotices(prev=>prev.some(n=>n.undo)?prev.map(n=>{const {undo,...rest}=n;return rest;}):prev);}
  return {notices,notify,dismiss,markRead,markAllRead,clearUndo};
}
function Toast({notice,onDismiss}:{notice:Notice;onDismiss:()=>void}){
  const [hover,setHover]=useState(false),[focused,setFocused]=useState(false);
  const dismiss=useRef(onDismiss);
  dismiss.current=onDismiss;
  const remaining=useRef(duration(notice));
  useEffect(()=>{
    const time=remaining.current;if(time===null||hover||focused)return;
    const start=Date.now();
    const timer=setTimeout(()=>dismiss.current(),Math.max(0,time));
    return()=>{clearTimeout(timer);remaining.current=Math.max(0,time-(Date.now()-start));};
  },[hover,focused]);
  return <div className="wb-toast wb-feedback-tone" data-tone={notice.tone} onPointerEnter={()=>setHover(true)} onPointerLeave={()=>setHover(false)}
    onContextMenu={e=>{e.preventDefault();e.stopPropagation();onDismiss();}}
    onFocusCapture={()=>setFocused(true)} onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))setFocused(false);}}>
    <Icon name={toneIcons[notice.tone]} tone={notice.tone}/>
    <div className="wb-toast-content"><div role={notice.tone==="danger"?"alert":"status"}><strong className="wb-feedback-title">{notice.title}</strong><p className="wb-feedback-message">{notice.message}</p></div>
      {notice.undo&&<div className="wb-toast-actions"><Button icon="undo" variant="outline" onClick={()=>{notice.undo?.();onDismiss();}}>Undo</Button></div>}
    </div><IconButton name="close" className="wb-feedback-dismiss" data-variant="secondary" label={"Dismiss "+notice.title} onClick={onDismiss}/>
  </div>;
}
export function ToastStack({notices,onDismiss}:{notices:readonly Notice[];onDismiss:(id:string)=>void}){
  const pending=notices.filter(n=>n.visible).slice().reverse();
  const shown=pending.slice(0,3),queued=pending.length-shown.length;
  return <div className="wb-toast-stack" aria-label="Recent notifications">{shown.map(n=><Toast key={n.id} notice={n} onDismiss={()=>onDismiss(n.id)}/>)}{queued>0&&<div className="wb-toast-queue" role="status">{queued} additional notification{queued===1?"":"s"} queued</div>}</div>;
}
export function NotificationCenter({notices,onRead,onReadAll}:{notices:readonly Notice[];onRead:(id:string)=>void;onReadAll:()=>void}){
  const [filter,setFilter]=useState("all");
  const visible=notices.filter(n=>filter==="all"||(filter==="unread"?!n.read:n.tone===filter));
  return <div><div className="wb-toolbar"><div className="wb-field"><span>Filter</span><Dropdown label="Filter notifications" options={[{value:"all",label:"All"},{value:"unread",label:"Unread"},{value:"info",label:"Info"},{value:"success",label:"Success"},{value:"warning",label:"Warning"},{value:"danger",label:"Error"}]} value={filter} onChange={setFilter}/></div><Button icon="check" disabled={!notices.some(n=>!n.read)} onClick={onReadAll}>Mark all read</Button></div>
    <div className="wb-notification-list">{visible.map(n=><article className="wb-notification-entry" key={n.id} data-read={n.read}><span aria-hidden="true" className="wb-notification-unread" data-read={n.read}/><Icon name={toneIcons[n.tone]} tone={n.tone}/><div><strong>{n.title}</strong><p className="wb-detail">{n.message}</p><div className="wb-caption wb-notification-meta"><span><RelativeDate value={n.created}/> · {n.read?"Read":"Unread"}</span>{n.persistent&&<span className="wb-data-tag">Persistent</span>}{n.undo&&<Button icon="undo" size="small" aria-label={"Undo "+n.title} onClick={()=>n.undo?.()}>Undo</Button>}</div></div>{!n.read&&<IconButton name="check" label={"Mark "+n.title+" read"} onClick={()=>onRead(n.id)}/>}</article>)}
    {!visible.length&&<p className="wb-detail" role="status">{notices.length?"No notifications match this filter.":"No notifications."}</p>}</div></div>;
}
export function Banner({title,message,tone="info",action,onDismiss,instanceId}:{instanceId?:string;title:string;message:string;tone?:FeedbackTone;action?:ReactNode;onDismiss?:()=>void}){
  return <div data-composition-id={instanceId} className="wb-banner wb-feedback-tone" data-tone={tone}><Icon name={toneIcons[tone]} tone={tone}/><div className="wb-banner-content"><strong className="wb-feedback-title">{title}</strong><p className="wb-feedback-message">{message}</p>{action&&<div className="wb-toast-actions">{action}</div>}</div>{onDismiss&&<IconButton name="close" className="wb-feedback-dismiss" data-variant="secondary" label={"Dismiss "+title} onClick={onDismiss}/>}</div>;
}
export function ArmedAction({label,onConfirm,disabled=false,timeout=5000,instanceId}:{instanceId?:string;label:string;onConfirm:()=>void;disabled?:boolean;timeout?:number}){
  const [armed,setArmed]=useState(false);
  const deadline=useRef(0),root=useRef<HTMLDivElement>(null),button=useRef<HTMLButtonElement>(null);
  useEffect(()=>{if(!armed)return;const timer=setTimeout(()=>setArmed(false),timeout);const outside=(e:PointerEvent)=>{if(e.target&&!root.current?.contains(e.target as Node))setArmed(false);};const doc=root.current?.ownerDocument;doc?.addEventListener("pointerdown",outside);return()=>{clearTimeout(timer);doc?.removeEventListener("pointerdown",outside);};},[armed,timeout]);
  useEffect(()=>{if(disabled)setArmed(false);},[disabled]);
  const ready=armed&&!disabled;
  function cancel(){setArmed(false);button.current?.focus();}
  return <div data-composition-id={instanceId} ref={root} className="wb-confirm-arm" data-armed={ready} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setArmed(false);}}
    onKeyDown={e=>{if(e.key==="Escape"&&ready){e.stopPropagation();cancel();}if(e.repeat&&(e.key==="Enter"||e.key===" "))e.preventDefault();}}>
    <button ref={button} type="button" className="wb-button wb-button-with-icon" data-variant="danger" disabled={disabled} onClick={e=>{
      if(disabled||e.detail>1)return;
      if(ready&&Date.now()<=deadline.current){setArmed(false);onConfirm();}
      else{deadline.current=Date.now()+timeout;setArmed(true);}
    }}><Icon name="remove"/>{ready?"Confirm "+label:label}</button>
    {ready&&<><Button icon="close" variant="secondary" onClick={cancel}>Cancel</Button><span className="wb-caption" role="status">Click again within {Math.round(timeout/1000)} seconds to confirm.</span></>}
  </div>;
}
type ModalSize="small"|"medium"|"large"|"custom"|"fullscreen";
export function ModalWindow({open,onClose,title,children,footer,size="medium",customWidth=520,customHeight,critical=false,movable=true,resizable=false,className="",closeLabel,closeDisabled=false,instanceId}:{instanceId?:string;open:boolean;onClose:()=>void;title:string;children:ReactNode;footer?:ReactNode;size?:ModalSize;customWidth?:number;customHeight?:number;critical?:boolean;movable?:boolean;resizable?:boolean;className?:string;closeLabel?:string;closeDisabled?:boolean}){
  const dialog=useRef<HTMLDialogElement>(null),opener=useRef<HTMLElement|null>(null),id=useId();
  const [position,setPosition]=useState<{x:number;y:number}|null>(null);
  const drag=useRef<{id:number;x:number;y:number;left:number;top:number}|null>(null);
  const backdropDown=useRef(false);
  const closeRef=useRef(onClose);closeRef.current=()=>{if(!closeDisabled)onClose();};
  useLayoutEffect(()=>{
    const d=dialog.current;if(!d)return;
    if(open&&!d.open){
      opener.current=d.ownerDocument.activeElement as HTMLElement|null;
      setPosition(null);
      d.style.removeProperty("width");d.style.removeProperty("height");
      d.showModal();
    }else if(!open&&d.open)d.close();
  },[open]);
  useLayoutEffect(()=>()=>{const d=dialog.current;if(d?.open)d.close();opener.current?.focus();},[]);
  function clamp(x:number,y:number){const d=dialog.current;if(!d)return {x,y};return{x:Math.max(0,Math.min((d.ownerDocument.defaultView?.innerWidth||0)-d.offsetWidth,x)),y:Math.max(0,Math.min((d.ownerDocument.defaultView?.innerHeight||0)-d.offsetHeight,y))};}
  useEffect(()=>{if(!open)return;const resize=()=>setPosition(p=>p?clamp(p.x,p.y):p);const view=dialog.current?.ownerDocument.defaultView;view?.addEventListener("resize",resize);return()=>view?.removeEventListener("resize",resize);},[open]);
  function move(e:ReactPointerEvent<HTMLElement>){const a=drag.current;if(a?.id===e.pointerId)setPosition(clamp(a.left+e.clientX-a.x,a.top+e.clientY-a.y));}
  function finish(e:ReactPointerEvent<HTMLElement>){if(drag.current?.id!==e.pointerId)return;drag.current=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}
  const style:CSSProperties={...(size==="custom"?{inlineSize:Math.max(240,customWidth),...(customHeight?{blockSize:Math.max(160,customHeight)}:{})}:{}),...(position?{position:"fixed",right:"auto",bottom:"auto",margin:0,left:position.x,top:position.y,transform:"none"}:{})};
  return <dialog data-composition-id={instanceId} ref={dialog} className={"wb-dialog wb-modal-window "+className} aria-modal="true" data-size={size} data-resizable={resizable} style={style} aria-labelledby={id}
    onCancel={e=>{e.preventDefault();closeRef.current();}}
    onClose={()=>{opener.current?.focus();if(open)closeRef.current();}}
    onPointerDown={e=>{backdropDown.current=e.target===e.currentTarget&&!(e.clientX>=e.currentTarget.getBoundingClientRect().left&&e.clientX<=e.currentTarget.getBoundingClientRect().right&&e.clientY>=e.currentTarget.getBoundingClientRect().top&&e.clientY<=e.currentTarget.getBoundingClientRect().bottom);}}
    onClick={e=>{if(backdropDown.current&&e.target===e.currentTarget&&!critical)closeRef.current();backdropDown.current=false;}}>
    <header className="wb-modal-heading" data-movable={movable} tabIndex={movable?0:undefined} aria-label={movable?title+" — use arrow keys to move":title}
      onPointerDown={e=>{if(!movable||e.button!==0||((e.target as Element)?.closest?.("button")))return;const rect=dialog.current?.getBoundingClientRect();if(!rect)return;drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:rect.left,top:rect.top};e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onKeyDown={e=>{if(!movable||e.target!==e.currentTarget||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;const r=dialog.current?.getBoundingClientRect();if(!r)return;e.preventDefault();setPosition(clamp(r.left+(e.key==="ArrowLeft"?-10:e.key==="ArrowRight"?10:0),r.top+(e.key==="ArrowUp"?-10:e.key==="ArrowDown"?10:0)));}}>
      <h3 id={id} className="wb-h3">{title}</h3><IconButton name="close" label={closeLabel??"Close "+title} disabled={closeDisabled} onClick={()=>closeRef.current()}/>
    </header><div className="wb-modal-body">{children}</div>{footer&&<footer className="wb-modal-footer">{footer}</footer>}
  </dialog>;
}
export function InteractivePopover({label,children,instanceId}:{instanceId?:string;label:string;children:ReactNode}){
  const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),id=useId();
  function close(restore=false){setOpen(false);if(restore)trigger.current?.focus();}
  useEffect(()=>{if(!open)return;const outside=(e:PointerEvent)=>{if(e.target&&!root.current?.contains(e.target as Node))setOpen(false);};const doc=root.current?.ownerDocument;doc?.addEventListener("pointerdown",outside);return()=>doc?.removeEventListener("pointerdown",outside);},[open]);
  return <div data-composition-id={instanceId} ref={root} className="wb-popover-anchor" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))close();}} onKeyDown={e=>{if(e.key==="Escape"&&open){e.stopPropagation();close(true);}}}>
    <button ref={trigger} type="button" className="wb-button wb-button-with-icon" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(v=>!v)}><Icon name="info"/>{label}</button>
    <div id={id} hidden={!open} className={open?"wb-interactive-popover wb-floating-surface":undefined} role="group" aria-label={label}>{children}</div>
  </div>;
}
/** Compact loading indicator; omitted or non-finite progress is indeterminate. */
export function LoadingBadge({label="Loading",progress,instanceId}:{instanceId?:string;label?:string;progress?:number}){
  const value=typeof progress==="number"&&Number.isFinite(progress)?Math.max(0,Math.min(100,Math.round(progress))):undefined;
  return <span data-composition-id={instanceId} className="wb-data-badge wb-loading-badge" data-determinate={value!==undefined} role={value===undefined?"status":undefined}><Icon name="busy" busy/><span className="wb-loading-badge-label">{label}</span>{value!==undefined&&<><span className="wb-loading-badge-value" aria-hidden="true">{value}%</span><progress className="wb-loading-badge-progress" aria-label={label} max={100} value={value}/></>}</span>;
}
export function LoadingState({kind="spinner",label="Loading",instanceId}:{instanceId?:string;kind?:"spinner"|"skeleton";label?:string}){
  return <div data-composition-id={instanceId} role="status" aria-label={label}>{kind==="spinner"?<div className="wb-loading-spinner"><Icon name="busy" busy/>{label}</div>:<div className="wb-skeleton" aria-hidden="true">{[80,100,65].map((n,i)=><span className="wb-skeleton-line" key={i} style={{inlineSize:n+"%"}}/>)}</div>}</div>;
}
export type Activity={id:string;label:string;progress:number;state:"running"|"completed"|"cancelled";cancel?:()=>void};
export function ActivityPanel({activities}:{activities:readonly Activity[]}){
  return <div className="wb-activity-list">{activities.map(a=><div className="wb-activity-row" key={a.id}><Icon name={a.state==="running"?"busy":a.state==="completed"?"success":"close"} busy={a.state==="running"}/><div><ProgressBar label={a.label} value={a.progress} context={a.state==="running"?"Running":a.state==="completed"?"Completed":"Cancelled"}/></div>{a.state==="running"&&a.cancel&&<Button icon="close" onClick={a.cancel}>Cancel</Button>}</div>)}{!activities.length&&<p className="wb-detail">No activities.</p>}</div>;
}
export function ActivityStatus({activities}:{activities:readonly Activity[]}){
  const active=activities.filter(a=>a.state==="running");
  return <footer className="wb-statusbar"><span>{active.length?<><Icon name="busy" busy/>{active.length} active operation{active.length===1?"":"s"}</>:<><Icon name="success" tone="success"/>Ready</>}</span><span>{active.length?Math.round(active.reduce((s,a)=>s+a.progress,0)/active.length)+"%":""}</span></footer>;
}
