import {GuestTheme} from "./DesignSurface.js";
import {useContext,useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode,type PointerEvent as ReactPointerEvent} from "react";
import {Button} from "./Buttons.js";
import {Icon} from "./Icon.js";
import {FieldLabel,FieldSelect} from "./Structure.js";

export type PreviewScenario={id:string;label:string;parameters:Record<string,string>};
type Build={src:string;partition:string;revision:string;entry:string;toolchain:string;scenarios?:PreviewScenario[]};
type Hit={anchor:string;instance?:string;label:string;rect:{x:number;y:number;width:number;height:number};revision:string};
type Scope={projectId:string;id:string};
export type ContentSourceTarget={parentId:string;documentId?:string|null;parentRevision:string;blockId:string};
type KeyInput={key:string;ctrlKey:boolean;altKey:boolean;shiftKey:boolean;metaKey:boolean};
type SurfaceState={applied?:boolean;incompatible?:boolean;pathname?:string;search?:string;hash?:string;scrollX?:number;scrollY?:number;width?:number;height?:number;scale?:number;lightCanvas?:boolean};
type DiagnosticFinding={rule:string;severity:string;message:string;rect:{x:number;y:number;width:number;height:number}};
type SpatialRect={x:number;y:number;width:number;height:number};
export type SpatialLayoutEvidence={key:string;owner:{id?:string;revision?:string;rootHash?:string;path?:string};mode:string;rect:SpatialRect;slots:{slot:string;rect:SpatialRect}[];railMode?:string|null;overrideReason?:string|null;violations:{slot:string;property:string;observed:unknown;expected:unknown}[]};
type DiagnosticReport={revision:string;viewport:{width:number;height:number};findings:DiagnosticFinding[];coverage?:{spatialLayouts?:{declared:number;observed:number;passed:number;failed:number;unknown:number;layouts:SpatialLayoutEvidence[]}}};
export type RevisionComparisonResult={before:{revision:string;hex:string};after:{revision:string;hex:string};comparison:{status:string;ratio?:number;reason?:string;changedPixels?:number};diff?:string};
export type PrototypeHost={
 implementationDiff:import("../implementation-diff.js").ImplementationDiffHost;
 prototypeThumbnail?:(request:Scope&{revision:string;theme:"dark"|"light"})=>Promise<{status:"ready"|"stale"|"unavailable";revision:string;theme:"dark"|"light";rootHash:string;cached:boolean;mime?:string;hex?:string;renderedRevision?:string;imageRootHash?:string}>;
 prototypeCompareRevisions:(request:Scope&{revision:string;baselineRevision:string;theme:"dark"|"light";viewport:string;parameters?:Record<string,string>})=>Promise<RevisionComparisonResult>;
 prototypeRecord:(request:Scope&{guestId:number;revision:string;action:"start"|"stop"|"cancel"})=>Promise<{recording?:boolean;steps?:unknown[];unsupported?:number;truncated?:boolean}>;
 prototypeDiagnostics:(request:Scope&{guestId:number;revision:string})=>Promise<DiagnosticReport>;
 prototypeShareCapture:(request:Scope&{guestId:number;revision:string;mode:"local"|"remote"})=>Promise<{id:string;revision:string;captureMode:string}>;
 prototypeBuild:(request:Scope&{revision:string;scenarioId?:string;contentTarget?:ContentSourceTarget})=>Promise<Build>;
 prototypeInspect:(request:Scope&{guestId:number;x:number;y:number})=>Promise<Hit|null>;
 prototypeSurface:(request:Scope&{guestId:number;action:"metadata"|"advance"|"restore";revision?:string;state?:SurfaceState})=>Promise<SurfaceState>;
 prototypeShortcut:(request:{guestId:number;shortcut:string})=>Promise<unknown>;
 onPrototypeKey:(fn:(input:KeyInput&{guestId:number})=>void)=>()=>void;
 prototypeRelease:(input:Scope)=>Promise<unknown>;
 onPrototypeError:(fn:(input:{guestId:number;message:string})=>void)=>()=>void;
 onPrototypeActivity:(fn:(input:{guestId:number;geometry?:boolean})=>void)=>()=>void;
};
type Guest=HTMLElement&{insertCSS(css:string):Promise<string>;removeInsertedCSS(key:string):Promise<void>;getWebContentsId():number;getURL():string};
export type PresentedSource={revision:string;width:number;height:number;scale:number;cssScale:number;toolchain:string;scenarios?:PreviewScenario[];scenarioId?:string};
const shortcutKey="architect-element-picker-key";
const shortcuts=["F1","F2","F4","F6","F7","F8","F9","Shift+F1","Shift+F2","Shift+F8"];
function savedShortcut(){const key=localStorage.getItem(shortcutKey);return key&&shortcuts.includes(key)?key:"F1";}
export function PickerShortcutSetting({sample=false}:{sample?:boolean}={}){
 const [shortcut,setShortcut]=useState(savedShortcut);
 return <FieldLabel>Select design element<FieldSelect aria-label="Select design element shortcut" value={shortcut} onChange={event=>{const key=event.target.value;setShortcut(key);if(!sample){localStorage.setItem(shortcutKey,key);window.dispatchEvent(new Event(shortcutKey));}}}>
  {shortcuts.map(key=><option key={key}>{key}</option>)}</FieldSelect></FieldLabel>;
}
function binding(input:KeyInput){return [input.ctrlKey&&"Ctrl",input.altKey&&"Alt",input.shiftKey&&"Shift",input.metaKey&&"Meta",input.key.length===1?input.key.toUpperCase():input.key].filter(Boolean).join("+");}
function activeGuest(el:Guest|null){try{return el?.getWebContentsId()||0;}catch{return 0;}}
type SourceProps=Scope&{revision:string;diagnostics?:boolean;guides?:boolean;onSpatialLayouts?:(layouts:SpatialLayoutEvidence[])=>void;scenarioId?:string;contentTarget?:ContentSourceTarget;viewport?:"responsive"|"fixed";width?:number;height?:number;selecting:boolean;stop:()=>void;toggle:()=>void;reveal:()=>void;onPresented:(value:PresentedSource)=>void;onError:(message:string)=>void;onPicked?:(reference:string)=>void};
export function ExecutableSurface(props:SourceProps|{unbound:true}){
 if("unbound" in props)return <div className="native-specimen-surface" role="status">Select a source prototype</div>;
 return <MountedPrototype {...props}/>;
}
function MountedPrototype(props:SourceProps){
 const {projectId,id,revision,selecting}=props,host=window.architect;
 const scenarioId=props.scenarioId||"";
 const outer=useRef<HTMLDivElement>(null),stage=useRef<HTMLDivElement>(null);
 const [board,setBoard]=useState<{width:number;height:number}|null>(null),[fit,setFit]=useState(1);
 const pendingBoard=useRef<{width:number;height:number}|null>(null);
 const mount=useRef<HTMLDivElement>(null),shield=useRef<HTMLDivElement>(null),guest=useRef<Guest|null>(null);
 const themeCss=useContext(GuestTheme);
 const [navigation,setNavigation]=useState(0);
 useEffect(()=>{
  const el=guest.current;
  if(!el||!navigation||!themeCss)return;
  let live=true,key="";
  const clear=(id:string)=>{if(el.isConnected&&id)void el.removeInsertedCSS(id).catch(()=>{});};
  void el.insertCSS(themeCss).then(v=>{if(live)key=v;else clear(v);}).catch(e=>{if(live)callbacks.current.onError(String(e));});
  return()=>{live=false;clear(key);};
 },[themeCss,navigation]);
 const active=useRef<Build|null>(null),desired=useRef<Build|null>(null),restore=useRef<SurfaceState|undefined>(undefined);
 const generation=useRef(0),lastPoint=useRef<{x:number;y:number}|null>(null),inspecting=useRef(false),pickEpoch=useRef(0);
 const [hit,setHit]=useState<Hit|null>(null),[status,setStatus]=useState("");
 const [diagnosticReport,setDiagnosticReport]=useState<DiagnosticReport|null>(null);
 const diagnosticEpoch=useRef(0),[diagnosticRefresh,setDiagnosticRefresh]=useState(0);
 const callbacks=useRef(props);callbacks.current=props;
 useEffect(()=>{
  const epoch=++diagnosticEpoch.current;setDiagnosticReport(null);callbacks.current.onSpatialLayouts?.([]);
  if((!props.diagnostics&&!props.guides)||selecting)return;
  const idGuest=activeGuest(guest.current),shown=active.current;
  if(!idGuest||!shown||shown.revision!==revision)return;
  void host.prototypeDiagnostics({projectId,id,guestId:idGuest,revision}).then(value=>{
   if(epoch===diagnosticEpoch.current){setDiagnosticReport(value);callbacks.current.onSpatialLayouts?.(value.coverage?.spatialLayouts?.layouts??[]);}
  }).catch(e=>{if(epoch===diagnosticEpoch.current)setStatus(String(e));});
  let timer:ReturnType<typeof setTimeout>|undefined;
  const invalidate=()=>{++diagnosticEpoch.current;setDiagnosticReport(null);callbacks.current.onSpatialLayouts?.([]);clearTimeout(timer);timer=setTimeout(()=>setDiagnosticRefresh(v=>v+1),180);};
  window.addEventListener("resize",invalidate);
  const offActivity=host.onPrototypeActivity(input=>{if(input.guestId===idGuest&&input.geometry)invalidate();});
  let initial=true;const observer=new ResizeObserver(()=>{if(initial){initial=false;return;}invalidate();});if(stage.current)observer.observe(stage.current);
  // ResizeObserver's initial notification is not a permanent render loop.
  return()=>{++diagnosticEpoch.current;clearTimeout(timer);offActivity();observer.disconnect();window.removeEventListener("resize",invalidate);};
 },[props.diagnostics,props.guides,selecting,projectId,id,revision,scenarioId,host,diagnosticRefresh]);
 useEffect(()=>{if(!status||selecting)return;const t=setTimeout(()=>setStatus(""),2000);return()=>clearTimeout(t);},[status,selecting]);
 useLayoutEffect(()=>{const el=outer.current;if(!el||!board){setFit(1);return;}const measure=()=>setFit(Math.min(el.clientWidth/board.width,el.clientHeight/board.height));measure();const ro=new ResizeObserver(measure);ro.observe(el);return()=>ro.disconnect();},[board]);
 const report=useCallback(async()=>{
  const current=active.current,guestId=activeGuest(guest.current);if(!current||!guestId)return;
  try{const state=await host.prototypeSurface({projectId,id,guestId,action:"metadata"});
   if(active.current!==current||!guest.current)return;
   guest.current.toggleAttribute("data-light-canvas",state.lightCanvas===true);
   callbacks.current.onPresented({revision:current.revision,width:state.width??guest.current.clientWidth,height:state.height??guest.current.clientHeight,scale:state.scale??window.devicePixelRatio,cssScale:stage.current&&stage.current.clientWidth?stage.current.getBoundingClientRect().width/stage.current.clientWidth:1,toolchain:current.toolchain,scenarios:current.scenarios,scenarioId:current.scenarios?.find(s=>s.id===callbacks.current.scenarioId)?.id});
  }catch{/* Navigation invalidates metadata from the previous document. */}
 },[projectId,id,host]);
 useEffect(()=>{
  const key=host.onPrototypeKey(input=>{if(input.guestId!==activeGuest(guest.current))return;if(binding(input)===savedShortcut())callbacks.current.toggle();else if(input.key==="Escape")callbacks.current.stop();});
  const error=host.onPrototypeError(event=>{if(event.guestId===activeGuest(guest.current))callbacks.current.onError(event.message);});
  const move=host.onPrototypeActivity(input=>{if(input.guestId===activeGuest(guest.current))callbacks.current.reveal();});
  const shortcut=()=>{const guestId=activeGuest(guest.current);if(guestId)void host.prototypeShortcut({guestId,shortcut:savedShortcut()}).catch(e=>callbacks.current.onError(String(e)));};
  window.addEventListener(shortcutKey,shortcut);
  const el=outer.current,observer=new ResizeObserver(()=>void report());if(el)observer.observe(el);
  return()=>{key();move();error();void host.prototypeRelease({projectId,id}).catch(()=>{});observer.disconnect();window.removeEventListener(shortcutKey,shortcut);generation.current++;guest.current?.remove();guest.current=null;active.current=null;desired.current=null;};
 },[projectId,id,host,report]);
 useEffect(()=>{
  const ticket=++generation.current;let valid=true;
  async function load(){
   const build=await host.prototypeBuild({projectId,id,revision,scenarioId,contentTarget:callbacks.current.contentTarget});if(!valid||ticket!==generation.current||!mount.current)return;
   const selectedScenario=build.scenarios?.find(s=>s.id===scenarioId);
   const targetUrl=new URL(build.src);for(const [key,value] of Object.entries(selectedScenario?.parameters||{}))targetUrl.searchParams.set("architect."+key,value);
   build.src=targetUrl.href;
   let el=guest.current;
   if(!el){
    el=document.createElement("webview") as Guest;guest.current=el;
    el.setAttribute("partition",build.partition);el.setAttribute("aria-label","Executable prototype");
    el.addEventListener("dom-ready",async()=>{
     const next=desired.current,guestId=activeGuest(el);if(!next||!guestId||!el||el!==guest.current)return;
     // A ready event from a superseded navigation must not relabel an older document.
     const loaded=new URL(el.getURL()),expected=new URL(next.src);if(loaded.origin!==expected.origin||loaded.pathname!==expected.pathname||loaded.search!==expected.search)return;
     active.current=next;setBoard(pendingBoard.current);setNavigation(n=>n+1);
     try{await host.prototypeShortcut({guestId,shortcut:savedShortcut()});if(restore.current)await host.prototypeSurface({projectId,id,guestId,action:"restore",state:restore.current});}catch(e){if(next===desired.current)callbacks.current.onError(String(e));}
     restore.current=undefined;void report();
    });
    el.addEventListener("render-process-gone",()=>{active.current=null;callbacks.current.onError("Prototype renderer stopped. Save a revision or reopen the design to restart it.");});
    el.addEventListener("did-fail-load",event=>{const load=event as Event&{errorCode:number;errorDescription:string;isMainFrame:boolean};if(load.isMainFrame&&load.errorCode!==-3)callbacks.current.onError(load.errorDescription);});
   }else if(active.current){
    const guestId=activeGuest(el);
    if(guestId&&new URL(active.current.src).search===targetUrl.search){
     const result=await host.prototypeSurface({projectId,id,guestId,action:"advance",revision}).catch(()=>undefined);
     if(!valid||ticket!==generation.current)return;
     if(result?.applied){active.current=build;desired.current=build;callbacks.current.onError("");void report();return;}
     restore.current=result?.incompatible?undefined:result;
    }else{restore.current=undefined;}
   }
   if(!valid||ticket!==generation.current||!mount.current)return;
   pendingBoard.current=callbacks.current.viewport==="fixed"&&callbacks.current.width&&callbacks.current.height?{width:callbacks.current.width,height:callbacks.current.height}:null;
   desired.current=build;callbacks.current.onError("");el.setAttribute("src",build.src);if(!el.isConnected)mount.current.append(el);
  }
  void load().catch(e=>{if(valid&&ticket===generation.current)callbacks.current.onError(String(e));});
  return()=>{valid=false;};
 },[projectId,id,revision,scenarioId,host,report]);
 useLayoutEffect(()=>{pickEpoch.current++;lastPoint.current=null;setHit(null);if(selecting){setStatus("");shield.current?.focus();}},[selecting,revision]);
 async function inspect(x:number,y:number){const guestId=activeGuest(guest.current);if(!guestId)return null;return host.prototypeInspect({projectId,id,guestId,x,y});}
 async function move(x:number,y:number){
  lastPoint.current={x,y};if(inspecting.current)return;inspecting.current=true;const epoch=pickEpoch.current;
  try{while(lastPoint.current&&epoch===pickEpoch.current){const point=lastPoint.current;lastPoint.current=null;
    const value=await inspect(point.x,point.y);if(epoch===pickEpoch.current)setHit(value);}
  }catch(e){if(epoch===pickEpoch.current)setStatus(String(e));}finally{inspecting.current=false;}
 }
 useLayoutEffect(()=>{void report();},[board,fit,report]);
 function point(e:ReactPointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>){const rect=e.currentTarget.getBoundingClientRect();return [(e.clientX-rect.left)*e.currentTarget.clientWidth/rect.width,(e.clientY-rect.top)*e.currentTarget.clientHeight/rect.height] as const;}
 async function choose(x:number,y:number){
  const epoch=pickEpoch.current;
  try{const value=await inspect(x,y);if(epoch!==pickEpoch.current)return;
   if(!value?.anchor||value.revision!==active.current?.revision){setStatus("No source element at this point");return;}
   const query=new URLSearchParams({r:value.revision});if(value.instance)query.set("i",value.instance);
   const reference="architect:element/"+encodeURIComponent(id)+"/"+encodeURIComponent(value.anchor)+"?"+query;
   if(!await host.copyText(reference))throw Error("Copy failed");
   callbacks.current.stop();setStatus("Element reference copied");
   callbacks.current.onPicked?.(reference);
  }catch(e){if(epoch===pickEpoch.current)setStatus(String(e));}
 }
 return <div className="prototype-surface" ref={outer}><div ref={stage} className="prototype-stage" style={board?{width:board.width,height:board.height,transform:"translate(-50%, -50%) scale("+fit+")",left:"50%",top:"50%"}:undefined}><div className="prototype-guest" ref={mount}/>
  {props.guides&&!selecting&&diagnosticReport?.revision===revision&&<div className="prototype-diagnostics-overlay" aria-label="Layout guides" style={{position:"absolute",inset:0,pointerEvents:"none",zIndex:2,overflow:"hidden"}}>
   {(diagnosticReport.coverage?.spatialLayouts?.layouts??[]).flatMap((layout,i)=>layout.slots.map((slot,j)=><div key={i+":"+j} style={{position:"absolute",left:slot.rect.x,top:slot.rect.y,width:slot.rect.width,height:slot.rect.height,boxSizing:"border-box",border:"1px dashed #7da8ff",background:"#7da8ff08"}}><span style={{position:"absolute",top:0,left:0,maxWidth:"100%",overflow:"hidden",whiteSpace:"nowrap",background:"#26395b",color:"#fff",fontSize:11,padding:"2px 4px"}}>{slot.slot} · {Math.round(slot.rect.width)} × {Math.round(slot.rect.height)}</span></div>))}
  </div>}
  {props.diagnostics&&!selecting&&diagnosticReport?.revision===revision&&<div className="prototype-diagnostics-overlay" aria-label="Visual diagnostics" style={{position:"absolute",inset:0,pointerEvents:"none",zIndex:3,overflow:"hidden"}}>
   {diagnosticReport.findings.map((f,i)=><div key={i} style={{position:"absolute",left:f.rect.x,top:f.rect.y,width:f.rect.width,height:f.rect.height,boxSizing:"border-box",border:"1px solid "+(f.severity==="error"?"#ef4444":"#eab308"),background:f.severity==="error"?"#ef444419":"#eab30819"}}><span style={{position:"absolute",top:0,left:0,background:"#202631",color:"#fff",fontSize:11,padding:"2px 4px"}}>{i+1}</span></div>)}
  </div>}
  {selecting&&<div className="prototype-picker" ref={shield} tabIndex={0} role="group" aria-label="Select a design element"
   onPointerDown={e=>{e.preventDefault();e.stopPropagation();}} onPointerUp={e=>{e.preventDefault();e.stopPropagation();}}
   onPointerMove={e=>{const [x,y]=point(e);void move(x,y);}} onClick={e=>{e.preventDefault();e.stopPropagation();const [x,y]=point(e);void choose(x,y);}}
   onKeyDown={e=>{if(e.key==="Enter"&&hit){e.preventDefault();void choose(hit.rect.x+hit.rect.width/2,hit.rect.y+hit.rect.height/2);}}}>
   {hit&&<div className="prototype-pick-outline" style={{left:hit.rect.x,top:hit.rect.y,width:hit.rect.width,height:hit.rect.height}}><span>{hit.label||hit.anchor}</span></div>}
  </div>}</div>
  {props.diagnostics&&diagnosticReport&&<span className="prototype-notice" role="status">{diagnosticReport.findings.length} findings · captured state</span>}
  {status&&<span className="prototype-notice" role="status">{status}</span>}
 </div>;
}

const positionKey="architect-presentation-toolbar-position";
type Position={x:number;y:number};
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
function readPosition():Position{try{const p=JSON.parse(localStorage.getItem(positionKey)||"null");if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y))return {x:clamp(p.x),y:clamp(p.y)};}catch{/* Use the corner for an invalid preference. */}return {x:1,y:0};}
export function PresentationTools({children,sticky,activity,canPick,toggle,stop,selecting}:{children:ReactNode;sticky:boolean;activity:number;canPick:boolean;toggle:()=>void;stop:()=>void;selecting:boolean}){
 const ref=useRef<HTMLDivElement>(null),drag=useRef<{dx:number;dy:number;pointer:number}|null>(null),saved=useRef(readPosition());
 const [xy,setXY]=useState({x:8,y:8}),[awake,setAwake]=useState(true),[hovered,setHovered]=useState(false),[dragging,setDragging]=useState(false),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [shortcut,setShortcut]=useState(savedShortcut);
 const reveal=useCallback(()=>{setAwake(true);clearTimeout(timer.current);timer.current=setTimeout(()=>setAwake(false),2200);},[]);
 const place=useCallback((pos:Position)=>{const bar=ref.current,root=bar?.parentElement;if(!bar||!root)return;const x=Math.max(0,root.clientWidth-bar.offsetWidth-12),y=Math.max(0,root.clientHeight-bar.offsetHeight-12);setXY({x:Math.min(6,root.clientWidth/2)+x*pos.x,y:Math.min(6,root.clientHeight/2)+y*pos.y});},[]);
 function save(pos:Position){saved.current={x:clamp(pos.x),y:clamp(pos.y)};place(saved.current);localStorage.setItem(positionKey,JSON.stringify(saved.current));}
 useLayoutEffect(()=>{const el=ref.current,root=el?.parentElement;if(!el||!root)return;
  const observer=new ResizeObserver(()=>place(saved.current));observer.observe(el);observer.observe(root);place(saved.current);
  root.addEventListener("architect-presentation-activity",reveal);root.addEventListener("pointermove",reveal);root.addEventListener("focusin",reveal);const update=()=>setShortcut(savedShortcut());window.addEventListener(shortcutKey,update);
  return()=>{observer.disconnect();root.removeEventListener("architect-presentation-activity",reveal);root.removeEventListener("pointermove",reveal);root.removeEventListener("focusin",reveal);window.removeEventListener(shortcutKey,update);clearTimeout(timer.current);};
 },[place,reveal]);
 useEffect(()=>{setHovered(false);reveal();},[activity,reveal]);
 useEffect(()=>{reveal();},[sticky,selecting,reveal]);
 useEffect(()=>{if(!canPick)return;const root=ref.current?.parentElement;if(!root)return;
  function handle(e:KeyboardEvent){if(e.repeat)return;if(binding(e)===shortcut){e.preventDefault();e.stopImmediatePropagation();toggle();}else if(e.key==="Escape"&&selecting){e.preventDefault();e.stopImmediatePropagation();stop();}}
  root.addEventListener("keydown",handle,true);return()=>root.removeEventListener("keydown",handle,true);
 },[shortcut,canPick,toggle,stop,selecting]);
 function moveDrag(e:ReactPointerEvent<HTMLElement>){
  const d=drag.current,bar=ref.current,root=bar?.parentElement;if(!d||d.pointer!==e.pointerId||!bar||!root)return;
  const rect=root.getBoundingClientRect();
  saved.current={x:clamp((e.clientX-rect.left-d.dx-6)/Math.max(1,root.clientWidth-bar.offsetWidth-12)),y:clamp((e.clientY-rect.top-d.dy-6)/Math.max(1,root.clientHeight-bar.offsetHeight-12))};
  place(saved.current);
 }
 function endDrag(){if(!drag.current)return;drag.current=null;setDragging(false);save(saved.current);reveal();}
 return <>{dragging&&<div className="prototype-drag-shield" onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}/>}<div ref={ref} className="design-viewer-tools" role="toolbar" aria-label="Design presentation controls" data-awake={awake||hovered||sticky||selecting||dragging} style={{left:xy.x,top:xy.y}} onPointerEnter={()=>{setHovered(true);reveal();}} onPointerLeave={()=>setHovered(false)}>
  <Button presentation="icon" aria-label="Move toolbar" title="Drag or use arrow keys to move toolbar" className="prototype-grip"
   onPointerDown={e=>{if(e.button!==0||!ref.current)return;const rect=ref.current.getBoundingClientRect();drag.current={dx:e.clientX-rect.left,dy:e.clientY-rect.top,pointer:e.pointerId};e.currentTarget.setPointerCapture(e.pointerId);setDragging(true);reveal();}}
   onPointerMove={moveDrag} onLostPointerCapture={endDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
   onKeyDown={e=>{const steps:Record<string,Position>={ArrowLeft:{x:-.05,y:0},ArrowRight:{x:.05,y:0},ArrowUp:{x:0,y:-.05},ArrowDown:{x:0,y:.05}};const step=steps[e.key];if(step){e.preventDefault();save({x:saved.current.x+step.x,y:saved.current.y+step.y});}if(e.key==="Home"){e.preventDefault();save({x:1,y:0});}}}><Icon name="grip"/></Button>
  {canPick&&<Button presentation="icon" aria-label="Select design element" title={"Select design element ("+shortcut+")"} aria-pressed={selecting} onClick={toggle}><Icon name="picker"/></Button>}
  {children}
 </div></>;
}
