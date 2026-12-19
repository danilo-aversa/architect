import {createContext,useContext,useId,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from "react";
import {Icon,type IconName} from "./Icon.js";
import {Button} from "./Buttons.js";
import {EmptyState} from "./Surfaces.js";
import {BrowserTabs,type WorkspaceTabOptions} from "./Navigation.js";
import {requestOperationalLeave} from "./OperationalModel.js";
type Leave=()=>boolean;
type Navigation={register:(leave:Leave)=>()=>void;request:()=>boolean};
const WorkspaceContext=createContext<Navigation|null>(null);
/** A single active full-height page. Navigation observes the same dirty/busy
 * guard as the page close action; no bypass of feature-specific save logic. */
export function WorkspaceNavigation({children}:{children:ReactNode}){
 const current=useRef<Leave|null>(null);
 const value=useMemo<Navigation>(()=>({
  register(leave){current.current=leave;return()=>{if(current.current===leave)current.current=null;}},
  request(){return requestOperationalLeave()&&(current.current?.()??true);}
 }),[]);
 return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}
export function useWorkspaceNavigation(){const value=useContext(WorkspaceContext);if(!value)throw Error("Missing workspace navigation");return value.request;}
export function WorkspacePage({title,onClose,canLeave,closeDisabled=false,children,headerActions,tabs,subtitle,className="",hidden=false,managed=true,instanceId,"data-architect-id":anchorId}:{"data-architect-id"?:string;title:string;instanceId?:string;headerActions?:ReactNode;tabs?:WorkspaceTabOptions;subtitle?:string;onClose?:()=>void;canLeave?:()=>boolean;closeDisabled?:boolean;children:ReactNode;className?:string;hidden?:boolean;managed?:boolean}){
 const navigation=useContext(WorkspaceContext);
 const leave=useRef<Leave>(()=>true);
 leave.current=()=>{if(closeDisabled||canLeave&&!canLeave())return false;onClose?.();return true;};
 const heading=useRef<HTMLHeadingElement>(null);
 const panelId=useId();
 useLayoutEffect(()=>{if(!managed||hidden)return;const release=navigation?.register(()=>leave.current());heading.current?.focus({preventScroll:true});return release;},[navigation,managed,hidden]);
 return <section data-architect-id={anchorId} data-composition-id={instanceId} className={"ar-workspace-page "+className} aria-label={title} hidden={hidden}>
  {tabs?<div className="ar-tab-chrome">
   <h1 className="ar-accessible-page-title" ref={heading} tabIndex={-1}>{title}</h1>
   <BrowserTabs {...tabs} panelId={panelId}/>
   {headerActions&&<div className="ar-tab-actions">{headerActions}</div>}
  </div>:<header className="ar-page-header" data-tabbed={false}>
   {subtitle?<div className="ar-page-heading"><h1 ref={heading} tabIndex={-1}>{title}</h1><p>{subtitle}</p></div>:<h1 ref={heading} tabIndex={-1}>{title}</h1>}
   {headerActions&&<div className="ar-page-actions">{headerActions}</div>}
  </header>}
  <div className="ar-page-body" id={tabs?panelId:undefined} role={tabs?"tabpanel":undefined} aria-labelledby={tabs?panelId+"-tab-"+tabs.active:undefined} tabIndex={tabs?0:undefined}>{children}</div>
 </section>;
}

/** One panel instance stays mounted when the window moves between columns and drawers. */
const outlineWidthKey="architect-reader-outline-width";
const clampOutline=(value:number)=>Math.max(164,Math.min(420,Math.round(value)));
function initialOutline(){
 try{return clampOutline(Number(localStorage.getItem(outlineWidthKey))||220);}catch{return 220;}
}

export function ReaderPane({side,label,children}:{side:"index"|"outline";label:string;children:ReactNode}){
 const query=side==="index"?"(max-width: 979px)":"(max-width: 1199px)";
 const subscribe=useMemo(()=> (notify:()=>void)=>{
  const media=window.matchMedia(query);
  media.addEventListener("change",notify);
  return()=>media.removeEventListener("change",notify);
 },[query]);
 const compact=useSyncExternalStore(subscribe,()=>window.matchMedia(query).matches);
 const [shown,setShown]=useState(true),[popped,setPopped]=useState(false);
 const id=useId();
 const index=side==="index",key=index?"architect-reader-index-width":outlineWidthKey;
 const min=index?220:164,max=index?520:420,normal=index?292:220;
 const clamp=(n:number)=>Math.max(min,Math.min(max,Math.round(n)));
 const [width,setWidth]=useState(()=>{if(!index)return initialOutline();try{return clamp(Number(localStorage.getItem(key))||normal)}catch{return normal}});
 const resize=useRef<{x:number;width:number}|null>(null);
 function adjust(value:number){
  const next=clamp(value);
  setWidth(next);
  try{localStorage.setItem(key,String(next));}catch{/* Keep the in-session width. */}
 }
 const resizable=shown&&!compact;
 const expanded=compact?popped:shown;
 const triggerLabel=(compact?"":shown?"Hide ":"Show ")+label;
 return <div className="ar-reader-pane" data-side={side} data-compact={compact} data-shown={shown} style={resizable?{inlineSize:width}:undefined}>
  {resizable&&<div role="separator" aria-label={index?"Resize "+label.toLowerCase():"Resize table of contents"} aria-orientation="vertical"
   className="ar-outline-handle" tabIndex={0} aria-controls={id} aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
   onPointerDown={e=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);resize.current={x:e.clientX,width};}}
   onPointerMove={e=>{if(resize.current&&e.currentTarget.hasPointerCapture(e.pointerId))adjust(resize.current.width+(index?1:-1)*(e.clientX-resize.current.x));}}
   onLostPointerCapture={()=>{resize.current=null;}}
   onDoubleClick={()=>adjust(normal)}
   onKeyDown={e=>{
    const step=(index?-1:1)*(e.shiftKey?32:8);
    const next={ArrowLeft:width+step,ArrowRight:width-step,Home:min,End:max,Enter:normal}[e.key];
    if(next!==undefined){e.preventDefault();adjust(next);}
   }}/>}
  <div className="ar-reader-pane-tools">
   {side==="outline"&&!compact&&shown&&<h3>{label}</h3>}
   <Button size="small" variant="outline" presentation={compact?"standard":"icon"}
    icon={side==="index"?(expanded?"panelClose":"panelOpen"):(expanded?"outlineClose":"outlineOpen")} aria-label={triggerLabel} title={triggerLabel} aria-expanded={expanded} aria-controls={id}
    popoverTarget={compact?id:undefined} onClick={compact?undefined:()=>setShown(v=>!v)}>{compact?triggerLabel:null}</Button>
  </div>
  <div id={id} className="ar-reader-pane-scroll" popover={compact?"auto":undefined}
   hidden={!compact&&!shown} onToggle={event=>setPopped(event.currentTarget.matches(":popover-open"))}
   onClick={event=>{if(compact&&side==="index"&&event.target instanceof Element&&event.target.closest("[data-reader-destination]"))event.currentTarget.hidePopover();}}>
   {children}
  </div>
 </div>;
}

export function DocumentationWorkspace({label,navigation,children}:{label:string;navigation:ReactNode;children:ReactNode}){
 return <div className="ar-document-workspace"><ReaderPane side="index" label={label}>{navigation}</ReaderPane>{children}</div>;
}

export function CollectionHeader({label,addLabel,onAdd,disabled=false,children,instanceId}:{instanceId?:string;label:string;addLabel?:string;onAdd?:()=>void;disabled?:boolean;children?:ReactNode}){
 return <div className="ar-collection-header" data-composition-id={instanceId}><span className="ar-collection-label">{label}</span><div className="ar-collection-actions">{children}{onAdd&&<Button variant="primary" presentation="icon" aria-label={addLabel} title={addLabel} disabled={disabled} onClick={onAdd}><Icon name="add"/></Button>}</div></div>;
}
export function WorkspaceEmpty({icon,message,instanceId,loading=false,error=false,description,action}:{instanceId?:string;icon:IconName;message:string;loading?:boolean;error?:boolean;description?:string;action?:ReactNode}){
 return <div className="ar-workspace-empty" data-composition-id={instanceId} role={error?"alert":undefined}><EmptyState icon={icon} message={message} loading={loading} description={description||undefined} action={action}/></div>;
}
export function Metrics({label,items}:{label:string;items:readonly {label:string;value:string|number}[]}){
 return <div className="ar-metrics" role="group" aria-label={label}>{items.map(item=><div className="ar-metric" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}</div>;
}

/** Revision/status occupies the start, record actions the end, in every editor. */
export function RecordToolbar({label,children,instanceId}:{instanceId?:string;label:ReactNode;children?:ReactNode}){
 return <div data-composition-id={instanceId} className="editor-toolbar ar-record-toolbar"><span className="eyebrow">{label}</span><div className="actions">{children}</div></div>;
}

/** Keep record actions outside the scrolling content, as in Knowledge. */
export function RecordBody({children,instanceId,reading=false}:{instanceId?:string;children:ReactNode;reading?:boolean}){
 return <div data-composition-id={instanceId} className="ar-record-body">{reading?<article className="ar-reader-article">{children}</article>:children}</div>;
}

// Bounded local-only visual preview. The data URL is constructed solely from a
// validated raster MIME and hex bytes, never an arbitrary imported URL.
export function PrototypeCanvas({theme,viewport,children}:{theme:"current"|"light"|"dark";viewport:"compact"|"tablet"|"full";children:ReactNode}){
 return <section className="ar-prototype-canvas" aria-label="Prototype canvas" data-preview-theme={theme} data-preview-width={viewport}>{children}</section>;
}
export function PrototypeImage({mime,hex,alt,variant="reference",markers=[]}:{mime:string;hex:string;alt:string;variant?:"reference"|"thumbnail"|"presentation";markers?:readonly {id:string;x:number;y:number;label:string;componentKey?:string}[]}){
 const [annotated,setAnnotated]=useState(true),[error,setError]=useState(false),[active,setActive]=useState<string|null>(null);
 const src=useMemo(()=>{if(!["image/png","image/jpeg","image/webp"].includes(mime)||hex.length>4*1024*1024||hex.length%2||!/^[a-f0-9]+$/.test(hex))return "";let bytes="";for(let i=0;i<hex.length;i+=2)bytes+=String.fromCharCode(parseInt(hex.slice(i,i+2),16));return "data:"+mime+";base64,"+btoa(bytes);},[mime,hex]);
 if(variant==="thumbnail")return src&&!error?<img className="ar-prototype-thumbnail" src={src} alt={alt} onError={()=>setError(true)}/>:<span className="wb-card-media-icon"><Icon name="file"/></span>;
 if(!src||error)return <p role="alert">Reference image cannot be displayed.</p>;
 const mark=markers.find(m=>m.id===active);
 return <figure className="ar-prototype-image"><div className="ar-prototype-image-stage"><img src={src} alt={alt} onError={()=>setError(true)}/>{annotated&&markers.map((m,i)=><Button presentation="icon" size="small" variant="primary" className="ar-prototype-marker" key={m.id} aria-label={"Annotation "+(i+1)+": "+m.label} aria-pressed={active===m.id} style={{left:Math.max(0,Math.min(100,m.x))+"%",top:Math.max(0,Math.min(100,m.y))+"%"}} onClick={()=>setActive(v=>v===m.id?null:m.id)}>{i+1}</Button>)}</div>{variant!=="presentation"&&<figcaption>{alt}</figcaption>}{markers.length>0&&<Button icon="view" size="small" onClick={()=>{setAnnotated(v=>!v);setActive(null);}}>{annotated?"Hide annotations":"Show annotations"}</Button>}{annotated&&mark&&<p>{mark.label}{mark.componentKey?" · "+mark.componentKey:""}</p>}</figure>;
}

export function PrototypeComparison({children}:{children:ReactNode}){return <div className="ar-prototype-comparison" role="group" aria-label="Prototype comparison">{children}</div>;}
