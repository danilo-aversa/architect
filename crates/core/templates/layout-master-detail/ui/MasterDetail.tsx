import {useLayoutEffect,useRef,useState,type ReactNode,type CSSProperties,type RefObject} from "react";
import contract from "../spatial-layout.json";
import "../styles/master-detail.css";
export const masterDetailContract=contract;
type Pane="index"|"detail";
type Context={compact:boolean;showIndex:()=>void;showDetail:()=>void;toggleIndex:()=>void;indexVisible:boolean};
type Slot=ReactNode|((context:Context)=>ReactNode);
export type MasterDetailProps={label:string;indexHeader:Slot;index:Slot;detailHeader:Slot;children:Slot;initialPane?:Pane;railWidth?:number;onRailWidthChange?:(width:number)=>void;guides?:boolean;collapsed?:boolean;onCollapsedChange?:(collapsed:boolean)=>void;compactPane?:Pane;onCompactPaneChange?:(pane:Pane)=>void};
const render=(slot:Slot,context:Context)=>typeof slot==="function"?slot(context):slot;
function useSize(ref:RefObject<HTMLElement|null>){
 const [size,setSize]=useState({width:0,height:0,windowHeight:0});
 useLayoutEffect(()=>{const e=ref.current;if(!e)return;const measure=()=>setSize(old=>{
  const next={width:e.clientWidth,height:e.clientHeight,windowHeight:window.innerHeight};
  return old.width===next.width&&old.height===next.height&&old.windowHeight===next.windowHeight?old:next;
 });measure();const observer=new ResizeObserver(measure);observer.observe(e);window.addEventListener("resize",measure);
 return()=>{observer.disconnect();window.removeEventListener("resize",measure)}},[ref]);
 return size;
}
export function MasterDetail({label,indexHeader,index,detailHeader,children,initialPane="detail",railWidth,onRailWidthChange,guides=false,collapsed,onCollapsedChange,compactPane,onCompactPaneChange}:MasterDetailProps){
 const c=contract,[localWidth,setLocalWidth]=useState<number|undefined>(),[localCollapsed,setLocalCollapsed]=useState(false),[localPane,setLocalPane]=useState<Pane>(initialPane),[resizing,setResizing]=useState(false);
 const root=useRef<HTMLDivElement>(null),scroll=useRef<HTMLDivElement>(null),size=useSize(root),detailSize=useSize(scroll),drag=useRef<{x:number;width:number}|null>(null);
 const preferred=railWidth??localWidth??c.rail.default;
 const clamp=(n:number)=>Math.max(c.rail.min,Math.min(c.rail.max,Number.isFinite(n)?n:c.rail.default));
 const width=clamp(preferred),compact=size.width>0&&size.width<c.compactAt;
 const hidden=collapsed??localCollapsed,pane=compactPane??localPane;
 const listVisible=compact?pane==="index":!hidden,detailVisible=!compact||pane==="detail";
 const mode=compact?pane:listVisible?"split":"detail";
 const changeWidth=(n:number)=>{const v=clamp(n);setLocalWidth(v);onRailWidthChange?.(v)};
 const setHidden=(v:boolean)=>{setLocalCollapsed(v);onCollapsedChange?.(v)};
 const selectPane=(v:Pane)=>{setLocalPane(v);onCompactPaneChange?.(v)};
 const context:Context={compact,indexVisible:listVisible,showIndex:()=>compact?selectPane("index"):setHidden(false),showDetail:()=>compact?selectPane("detail"):setHidden(true),toggleIndex:()=>compact?selectPane(pane==="index"?"detail":"index"):setHidden(!hidden)};
 const a=c.article,variant=detailSize.width>0&&detailSize.width<=a.narrow.at?a.narrow:detailSize.width>0&&detailSize.width<=a.medium.at?a.medium:a;
 const short=size.windowHeight>0&&size.windowHeight<=a.short.at;
 const [top,inline,bottom]=variant.padding;
 const geometry={"--sp-rail":width+"px","--sp-header":c.header.height+"px","--sp-divider":c.header.bottomBorder+"px","--sp-splitter":c.splitter+"px","--sp-article-max":a.maxWidth+"px","--sp-article-padding":(short?a.short.top:top)+"px "+inline+"px "+(short?a.short.bottom:bottom)+"px","--sp-article-gap":(short?a.short.gap:variant.gap)+"px"} as CSSProperties;
 function finish(){drag.current=null;setResizing(false)}
 return <div ref={root} aria-label={label} className="spatial-master-detail" data-spatial-layout={c.key} data-spatial-mode={mode} data-spatial-compact={compact} data-spatial-rail-mode={railWidth===undefined&&localWidth===undefined?"default":"resized"} data-spatial-rail-width={width} data-spatial-resizing={resizing} data-spatial-guides={guides} data-architect-id="spatial.master-detail" style={geometry}>
  <aside data-spatial-slot="index" data-architect-id="spatial.index" className="spatial-index" hidden={!listVisible} inert={!listVisible} aria-label="Index">
   <header data-spatial-slot="indexHeader" data-architect-id="spatial.index.header" className="spatial-header">{render(indexHeader,context)}</header>
   <div className="spatial-index-scroll">{render(index,context)}</div>
  </aside>
  {mode==="split"&&<div data-spatial-slot="splitter" data-architect-id="spatial.splitter" className="spatial-splitter" role="separator" aria-label="Resize index" aria-orientation="vertical" aria-valuemin={c.rail.min} aria-valuemax={c.rail.max} aria-valuenow={width} tabIndex={0}
   onPointerDown={e=>{if(e.button!==0)return;drag.current={x:e.clientX,width};e.currentTarget.setPointerCapture(e.pointerId);setResizing(true)}} onPointerMove={e=>{if(drag.current)changeWidth(drag.current.width+e.clientX-drag.current.x)}} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
   onKeyDown={e=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;e.preventDefault();changeWidth(e.key==="Home"?c.rail.min:e.key==="End"?c.rail.max:width+(e.key==="ArrowLeft"?-c.rail.step:c.rail.step))}}/>}
  <section className="spatial-detail" data-spatial-slot="detail" data-architect-id="spatial.detail" aria-label="Detail" hidden={!detailVisible} inert={!detailVisible}>
   <header data-spatial-slot="detailHeader" data-architect-id="spatial.detail.header" className="spatial-header spatial-detail-header">{render(detailHeader,context)}</header>
   <div ref={scroll} data-spatial-slot="detailScroll" data-architect-id="spatial.detail.scroll" className="spatial-detail-scroll" role="region" aria-label="Detail content" tabIndex={0}>
    <article data-spatial-slot="article" data-architect-id="spatial.article" className="spatial-article">{render(children,context)}</article>
   </div>
  </section>
 </div>;
}
