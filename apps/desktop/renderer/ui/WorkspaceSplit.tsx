import {useEffect,useLayoutEffect,useRef,useState,type ReactNode,type CSSProperties,type PointerEvent as ReactPointerEvent,type KeyboardEvent as ReactKeyboardEvent} from "react";
import {Button} from "./Buttons.js";
import {useWorkspaceExperience,ChromeButton,Detail,detailNames,targetKey} from "./WorkspaceExperience.js";
import {prefKey} from "./OperationalModel.js";
import "../styles/contextual-workspace.css";

const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(max,n));
function readWidth(key:string):number|null{try{const n=Number(localStorage.getItem(key));return Number.isFinite(n)&&n>=440&&n<=820?n:null;}catch{return null;}}
export function WorkspaceSplit({children,actionQueue,onReveal}:{children:ReactNode;actionQueue:ReactNode;onReveal?:()=>void}){
 const x=useWorkspaceExperience(),state=x?.inspector,target=state?.target;
 const root=useRef<HTMLDivElement>(null),manager=useRef<HTMLDivElement>(null),panel=useRef<HTMLElement>(null),body=useRef<HTMLDivElement>(null),content=useRef<HTMLDivElement>(null);
 const [available,setAvailable]=useState(0),[dragging,setDragging]=useState(false);
 const key=prefKey(x?.projectId??null)+":inspector-width:overview";
 const [preferred,setPreferred]=useState<number|null>(()=>readWidth(key));
 const drag=useRef<{start:number;width:number}|null>(null),managerScroll=useRef(0),pendingWidth=useRef<number|null>(null),frame=useRef(0),managerHidden=useRef(false),restoringScroll=useRef(false);
 const compact=available>0&&available<1080,gutter=available>=1600?24:16,usable=Math.max(0,available-2*gutter-24);
 const maximum=Math.max(440,Math.min(820,usable-560)),width=clamp(preferred??clamp(usable*.4,460,620),440,maximum);
 const managementWidth=usable-width;
 const shown=!!target&&(!compact||!state?.parked),full=shown&&(compact||state?.expanded),split=shown&&!full;
 const layout=!shown?"closed":full?(compact?"compact":"expanded"):managementWidth>=1000?"wide":"split";
 const targetId=target?targetKey(target):"",epoch=state?.epoch??0;
 const scrollKey=epoch+":"+targetId;
 useLayoutEffect(()=>{const el=root.current;if(!el)return;const measure=()=>setAvailable(el.clientWidth);measure();const ro=new ResizeObserver(measure);ro.observe(el);return()=>ro.disconnect();},[]);
 useEffect(()=>{setPreferred(readWidth(key));},[key]);
 useLayoutEffect(()=>{const el=manager.current;if(el&&!full&&managerHidden.current)el.scrollTop=managerScroll.current;managerHidden.current=!!full;},[full]);
 useLayoutEffect(()=>{
  if(!target||!shown||!body.current)return;
  const el=body.current;
  const desired=x?.detailScroll.current.get(scrollKey)??0;
  let active=true,releaseFrame=0;restoringScroll.current=true;
  const restore=()=>{if(active&&el.scrollHeight-el.clientHeight>=desired){el.scrollTop=desired;active=false;releaseFrame=requestAnimationFrame(()=>{restoringScroll.current=false;});}};
  el.scrollTop=desired;restore();
  const ro=new ResizeObserver(restore);if(content.current)ro.observe(content.current);
  const stop=()=>{active=false;restoringScroll.current=false;};
  el.addEventListener("wheel",stop,{passive:true});el.addEventListener("pointerdown",stop);el.addEventListener("keydown",stop);
  const timer=setTimeout(()=>{active=false;restoringScroll.current=false;},3000);
  return()=>{cancelAnimationFrame(releaseFrame);restoringScroll.current=false;clearTimeout(timer);ro.disconnect();el.removeEventListener("wheel",stop);el.removeEventListener("pointerdown",stop);el.removeEventListener("keydown",stop);};
 },[scrollKey,shown]);
 const previousFocusRequest=useRef(0),previousFull=useRef(false);
 useLayoutEffect(()=>{
  if(!shown||!target||x?.transientTarget)return;
  const requested=x?.focusRequest!==previousFocusRequest.current,fullChanged=full!==previousFull.current;
  previousFocusRequest.current=x?.focusRequest??0;previousFull.current=full;
  if(requested||fullChanged&&full){requestAnimationFrame(()=>{if(!document.querySelector("dialog[open]"))panel.current?.querySelector<HTMLElement>('[data-architect-id="inspector.heading"]')?.focus({preventScroll:true});});}
 },[scrollKey,shown,full,x?.focusRequest,x?.transientTarget]);
 useEffect(()=>()=>cancelAnimationFrame(frame.current),[]);
 function persist(n:number){setPreferred(n);try{localStorage.setItem(key,String(n));}catch{}}
 function queue(n:number){pendingWidth.current=clamp(n,440,maximum);if(!frame.current)frame.current=requestAnimationFrame(()=>{frame.current=0;if(pendingWidth.current!==null)setPreferred(pendingWidth.current);});}
 function startResize(event:ReactPointerEvent<HTMLDivElement>){if(event.button!==0)return;drag.current={start:event.clientX,width};pendingWidth.current=width;event.currentTarget.setPointerCapture(event.pointerId);setDragging(true);}
 function moveResize(event:ReactPointerEvent<HTMLDivElement>){if(drag.current)queue(drag.current.width+drag.current.start-event.clientX);}
 function endResize(){if(!drag.current)return;drag.current=null;cancelAnimationFrame(frame.current);frame.current=0;if(pendingWidth.current!==null)persist(pendingWidth.current);pendingWidth.current=null;setDragging(false);}
 function keyResize(event:ReactKeyboardEvent<HTMLDivElement>){if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;event.preventDefault();persist(clamp(event.key==="Home"?440:event.key==="End"?maximum:width+(event.key==="ArrowLeft"?20:-20),440,maximum));}
 const detail=x&&target?{...x,open:x.openLinked,close:x.closeInspector,back:x.backInspector,canBack:!!state?.stack.length}:null;
 const canBack=!!state?.stack.length;
 return <div ref={root} data-architect-id="workspace.split" className="wx-split" onKeyDown={event=>{if(shown&&event.key==="Escape"&&!event.defaultPrevented&&!x?.transientTarget&&!document.querySelector("dialog[open]")){event.preventDefault();event.stopPropagation();if(compact&&!canBack)x?.parkInspector();else x?.closeInspector();}}} data-layout={layout} data-recaps={layout==="split"&&managementWidth>=680?"paired":"stacked"} data-dragging={dragging} style={{"--wx-inspector-width":width+"px","--wx-split-gutter":gutter+"px"} as CSSProperties}>
  <div ref={manager} className="ar-page-body wx-management" data-architect-id="workspace.management" hidden={!!full} inert={!!full} onScroll={event=>{if(!full)managerScroll.current=event.currentTarget.scrollTop;}}>{children}</div>
  {split&&<div data-architect-id="inspector.resize" className="wx-inspector-splitter" role="separator" aria-label="Resize inspector" aria-orientation="vertical" aria-valuemin={440} aria-valuemax={maximum} aria-valuenow={Math.round(width)} tabIndex={0} onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize} onKeyDown={keyResize}/>}
  {target&&detail&&<aside key="inspector" ref={panel} data-architect-id="workspace.inspector" className="wx-inspector" role="region" aria-label={detailNames[target.kind]} hidden={!shown} inert={!shown}>
   <header className="wx-inspector-header" data-architect-id="inspector.header">
    {(canBack||compact)&&<ChromeButton anchor="inspector.back" icon="previous" label={canBack?"Back":"Back to overview"} onClick={()=>canBack?x?.backInspector():x?.parkInspector()}/>}
    <h2 tabIndex={-1} data-architect-id="inspector.heading">{detailNames[target.kind]}</h2>
    {onReveal&&<ChromeButton anchor="inspector.reveal" icon="search" label="Reveal in list" onClick={onReveal}/>}
    {!compact&&<ChromeButton anchor="inspector.expand" icon={state?.expanded?"restore":"maximize"} label={state?.expanded?"Restore split":"Expand details"} pressed={!!state?.expanded} onClick={()=>x?.setInspectorExpanded(!state?.expanded)}/>}
    <ChromeButton anchor="inspector.close" icon="close" label="Close inspector" onClick={()=>x?.closeInspector()}/>
   </header>
   <div ref={body} className="wx-inspector-body" data-architect-id="inspector.body" role="region" aria-label="Detail content" tabIndex={0} onScroll={event=>{if(shown&&!restoringScroll.current)x?.detailScroll.current.set(scrollKey,event.currentTarget.scrollTop);}}>
    <div ref={content} className="wx-inspector-content" key={scrollKey}>{target.kind==="actions"?actionQueue:<Detail x={detail} target={target}/>}</div>
   </div>
   {["work","chat","activity"].includes(target.kind)&&<footer className="wx-inspector-footer" data-architect-id="inspector.footer"><Button data-architect-id={target.kind==="work"?"main.button.7":"drawer.open-record"} variant="link" icon="next" disabled={!x?.ready} onClick={()=>x?.navigate(target)}>{target.kind==="work"?"Open work item":target.kind==="chat"?"Open Coordinator":"Open record"}</Button></footer>}
  </aside>}
 </div>;
}
