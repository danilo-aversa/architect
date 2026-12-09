import { useId,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode,type RefObject,type PointerEvent as ReactPointerEvent } from "react";
import { NavigationFrame,type NavItem,type SidebarLayout } from "./Navigation.js";
import { Icon, IconButton } from "./Icon.js";
import { Panel } from "./Surfaces.js";
import { clampInspector,resolveLayout,type SectionLayout } from "./layout-model.js";
export type WindowControls={minimize:()=>void;maximize:()=>void;close:()=>void;maximized:boolean;minimized:boolean};
export function ApplicationTitlebar({title,windowControls,preview=false}:{title:string;windowControls:WindowControls;preview?:boolean}){
  return <header className="wb-app-titlebar"><span className="wb-app-title"><Icon name="workbench"/><span>{title}</span></span><div className="wb-window-controls" role="group" aria-label={preview?"Preview window controls":"Window controls"}>
      <IconButton name="minus" label={windowControls.minimized?(preview?"Restore preview":"Restore window"):(preview?"Minimize preview":"Minimize window")} onClick={windowControls.minimize}/>
      <IconButton name="maximize" label={windowControls.maximized?(preview?"Exit browser full screen":"Restore window size"):(preview?"Maximize preview":"Maximize window")} onClick={windowControls.maximize}/>
      <IconButton name="close" label={preview?"Close layout preview":"Close window"} onClick={windowControls.close}/>
    </div></header>;
}
export function ApplicationFrame({title,items,active,activeSubsection,onNavigate,layout,onLayout,focus,header,children,inspector,bottom,status,overlay,windowControls,rootRef,preview=false}:{
  title:string;items:readonly NavItem[];active:string;activeSubsection?:string|undefined;onNavigate:(id:string,subsection?:string)=>void;layout:SectionLayout;onLayout:(v:SectionLayout)=>void;focus:boolean;header:ReactNode;children:ReactNode;inspector:ReactNode;bottom:ReactNode;status:ReactNode;overlay?:ReactNode;windowControls:WindowControls;rootRef:RefObject<HTMLDivElement|null>;preview?:boolean;
}){
  const area=useRef<HTMLDivElement>(null),[available,setAvailable]=useState(0),id=useId(),[resizing,setResizing]=useState(false),drag=useRef<{id:number;x:number;width:number}|null>(null);
  useLayoutEffect(()=>{const el=area.current;if(!el)return;const measure=()=>setAvailable(el.clientWidth);measure();const observer=new ResizeObserver(measure);observer.observe(el);return()=>observer.disconnect();},[]);
  const effective=resolveLayout(layout,available,focus);
  const separator=useRef<HTMLDivElement>(null);
  const canResize=effective.inspectorVisible&&!effective.inspectorOverlay&&effective.inspectorMax>240;
  // A drag is local to the visible section and the current dock geometry.
  // Never apply a delayed captured pointer to a newly selected section.
  useLayoutEffect(()=>{const d=drag.current;drag.current=null;setResizing(false);if(d&&separator.current?.hasPointerCapture(d.id))separator.current.releasePointerCapture(d.id);},[active,activeSubsection,canResize,effective.inspectorMax]);
  const sidebar:SidebarLayout={collapsed:effective.sidebarCollapsed,width:layout.width};
  function changeSidebar(next:SidebarLayout){if(focus||available>0&&available<800)return;onLayout({...layout,...next});}
  function resize(n:number){if(canResize)onLayout({...layout,inspectorWidth:clampInspector(n,effective.inspectorMax)});}
  function move(e:ReactPointerEvent<HTMLDivElement>){const d=drag.current;if(d?.id===e.pointerId)resize(d.width+d.x-e.clientX);}
  function finish(e:ReactPointerEvent<HTMLDivElement>){if(drag.current?.id!==e.pointerId)return;drag.current=null;setResizing(false);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}
  return <div ref={rootRef} className="wb-app-frame" data-minimized={windowControls.minimized}>
    <ApplicationTitlebar title={title} windowControls={windowControls} preview={preview}/>
    <div className="wb-app-global-header">{header}</div>
    <div className="wb-app-workspace" ref={area}>
      <NavigationFrame items={items} active={active} activeSubsection={activeSubsection} onNavigate={onNavigate} layout={sidebar} onLayout={changeSidebar} collapseLocked={focus||available>0&&available<800}>
        <div className="wb-app-columns" style={{"--wb-app-inspector-width":effective.inspectorWidth+"px"} as CSSProperties}>
          <div className="wb-app-center">{children}</div>
          <div ref={separator} className="wb-split-separator wb-app-inspector-separator" data-dragging={resizing} role="separator" aria-label="Resize inspector" aria-orientation="vertical" aria-controls={id+"-inspector"} aria-valuemin={240} aria-valuemax={effective.inspectorMax} aria-valuenow={effective.inspectorWidth} tabIndex={canResize?0:-1} hidden={!canResize}
            onPointerDown={e=>{if(!canResize||e.button!==0||drag.current)return;drag.current={id:e.pointerId,x:e.clientX,width:effective.inspectorWidth};setResizing(true);e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);}}
            onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
            onKeyDown={e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();resize(e.key==="Home"?240:e.key==="End"?effective.inspectorMax:effective.inspectorWidth+(e.key==="ArrowLeft"?8:-8));}}}/>
          <aside id={id+"-inspector"} className="wb-app-inspector" data-overlay={effective.inspectorOverlay} hidden={!effective.inspectorVisible}><Panel title="Inspector" actions={<IconButton name="close" label="Close inspector" onClick={()=>onLayout({...layout,inspector:false})}/>}>{inspector}</Panel></aside>
        </div>
        <section className="wb-app-bottom" aria-label="Activity and diagnostics" data-overlay={effective.bottomOverlay} hidden={!effective.bottomVisible}><Panel title="Activity and diagnostics" actions={<IconButton name="close" label="Close bottom panel" onClick={()=>onLayout({...layout,bottom:false})}/>}>{bottom}</Panel></section>
      </NavigationFrame>
    </div>
    <footer className="wb-statusbar wb-app-status">{status}</footer>{overlay}
  </div>;
}
