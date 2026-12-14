// Executable composition for the four non-master-detail layout families.
import {Children,useLayoutEffect,useRef,useState,type ReactNode,type CSSProperties} from "react";
import rawContract from "../dashboard.json";
import "../styles/spatial-pattern.css";
type Family="dashboard"|"contextual-workspace"|"gallery"|"canvas";
type Contract={version:1;key:string;kind:Family;inset:number;compactInset:number;gap:number;compactAt:number;headerHeight:number;splitter?:number;primaryWeight?:number;cardMin?:number;rail?:{default:number;min:number;max:number;step:number}};
export const spatialContract=rawContract as Contract;
type Context={compact:boolean;secondaryVisible:boolean;expanded:boolean;toggleSecondary:()=>void;toggleExpand:()=>void;showPrimary:()=>void};
type Slot=ReactNode|((context:Context)=>ReactNode);
export type SpatialLayoutProps={contract?:Contract;label:string;header:Slot;children:ReactNode;secondary?:ReactNode;guides?:boolean;initialSecondary?:boolean;railOverride?:{width:number;reason:string}};
const render=(slot:Slot,context:Context)=>typeof slot==="function"?slot(context):slot;
export function SpatialLayout({contract:c=spatialContract,label,header,children,secondary,guides=false,initialSecondary=true,railOverride}:SpatialLayoutProps){
 const root=useRef<HTMLDivElement>(null),body=useRef<HTMLDivElement>(null),drag=useRef<{x:number;width:number}|null>(null);
 const [available,setAvailable]=useState(0),[bodyWidth,setBodyWidth]=useState(0),[open,setOpen]=useState(initialSecondary),[expanded,setExpanded]=useState(false),[localWidth,setLocalWidth]=useState<number|undefined>(),[resizing,setResizing]=useState(false);
 useLayoutEffect(()=>{const e=root.current,b=body.current;if(!e||!b)return;const update=()=>{setAvailable(e.clientWidth);setBodyWidth(b.clientWidth)};update();const observer=new ResizeObserver(update);observer.observe(e);observer.observe(b);return()=>observer.disconnect()},[]);
 const compact=available>0&&available<c.compactAt,hasSecondary=secondary!==undefined&&secondary!==null;
 const pane=c.kind==="contextual-workspace"||c.kind==="canvas",right=c.kind==="contextual-workspace";
 const secondaryVisible=hasSecondary&&open,full=secondaryVisible&&(expanded||compact)&&pane;
 const primaryVisible=!full,split=secondaryVisible&&primaryVisible&&pane;
 const mode=c.kind==="gallery"?"gallery":c.kind==="dashboard"?(compact||!hasSecondary?"stack":"columns"):full?"secondary":split?"split":"primary";
 const r=c.rail,width=r?Math.max(r.min,Math.min(r.max,localWidth??railOverride?.width??r.default)):0,inset=compact?c.compactInset:c.inset;
 const cols=c.kind==="gallery"?Math.max(1,Math.floor((Math.max(0,bodyWidth-2*inset)+c.gap)/((c.cardMin||264)+c.gap))):1;
 const context={compact,secondaryVisible,expanded:full,toggleSecondary:()=>{setOpen(v=>!v);setExpanded(false)},toggleExpand:()=>{setOpen(true);setExpanded(v=>!v)},showPrimary:()=>{setExpanded(false);if(compact)setOpen(false)}};
 const setWidth=(v:number)=>{if(r)setLocalWidth(Math.min(r.max,Math.max(r.min,v)))};
 const finish=()=>{drag.current=null;setResizing(false)};
 const geometry={"--sp-inset":inset+"px","--sp-gap":c.gap+"px","--sp-header":c.headerHeight+"px","--sp-weight":(c.primaryWeight||60)+"fr","--sp-other-weight":(100-(c.primaryWeight||60))+"fr","--sp-columns":cols,"--sp-rail":width+"px","--sp-splitter":(c.splitter??10)+"px"} as CSSProperties;
 return <div ref={root} className="spatial-pattern" aria-label={label} data-architect-id="spatial.pattern" data-spatial-layout={c.key} data-spatial-kind={c.kind} data-spatial-mode={mode} data-spatial-guides={guides} data-spatial-compact={compact} data-spatial-resizing={resizing} data-spatial-rail-mode={localWidth!==undefined?"resized":railOverride?"override":"default"} data-spatial-rail-width={width} data-spatial-override-reason={railOverride?.reason} style={geometry}>
  <header className="spatial-pattern-header" data-spatial-slot="header" data-architect-id="spatial.header">{render(header,context)}</header>
  <div ref={body} className="spatial-pattern-body" data-spatial-slot="body" data-architect-id="spatial.body">
   {c.kind==="gallery"?<div className="spatial-pattern-grid" data-spatial-slot="grid" data-architect-id="spatial.grid">{Children.toArray(children).map((child,i)=><div className="spatial-pattern-card" data-spatial-slot="card" data-architect-id="spatial.card" data-architect-instance={String(i)} key={i}>{child}</div>)}</div>:<>
    <section className="spatial-pattern-primary" data-spatial-slot="primary" data-architect-id="spatial.primary" hidden={!primaryVisible} inert={!primaryVisible} aria-label={c.kind==="canvas"?"Canvas":"Primary content"}>{children}</section>
    {hasSecondary&&<aside className="spatial-pattern-secondary" data-spatial-slot="secondary" data-architect-id="spatial.secondary" hidden={pane&&!secondaryVisible} inert={pane&&!secondaryVisible} aria-label={right?"Inspector":c.kind==="canvas"?"Tools":"Secondary content"}>{secondary}</aside>}
    {split&&r&&<div className="spatial-pattern-splitter" data-spatial-slot="splitter" data-architect-id="spatial.splitter" role="separator" aria-label="Resize secondary area" aria-orientation="vertical" aria-valuemin={r.min} aria-valuemax={r.max} aria-valuenow={width} tabIndex={0}
     onPointerDown={e=>{if(e.button!==0)return;drag.current={x:e.clientX,width};e.currentTarget.setPointerCapture(e.pointerId);setResizing(true)}} onPointerMove={e=>{if(drag.current)setWidth(drag.current.width+(right?-1:1)*(e.clientX-drag.current.x))}} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
     onKeyDown={e=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;e.preventDefault();setWidth(e.key==="Home"?r.min:e.key==="End"?r.max:width+(e.key==="ArrowLeft"?-1:1)*(right?-1:1)*r.step)}}/>}
   </>}
  </div>
 </div>;
}
