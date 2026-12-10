import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** A single tooltip implementation. A manual native popover escapes clipped scroll containers
 * while retaining theme/font inheritance from its trigger. Fixed-position fallback for older hosts. */
type TooltipProps={instanceId?:string;text:string;children:ReactNode;className?:string;focusable?:boolean;descriptionId?:string;overflowOnly?:boolean;focusOwner?:boolean};
export function Tooltip(props:TooltipProps){return <TooltipSurface {...props}/>;}

export type RichTooltipField={label:string;value:string};
export type RichTooltipSection={title?:string;fields:readonly RichTooltipField[]};
export type RichTooltipData={title:string;description?:string;sections?:readonly RichTooltipSection[];footer?:string};
/** Compact read-only metadata, never controls, denied payloads or the sole source of critical information.
 * Default trigger is non-interactive text. For a focusable child set focusable=false and link its aria-describedby to descriptionId. */
export function RichTooltip({data,children,className="",focusable=true,descriptionId,instanceId}:{instanceId?:string;
 data:RichTooltipData;children:ReactNode;className?:string;focusable?:boolean;descriptionId?:string;
}){
 const generated=useId();
 const text=[data.title,data.description,...(data.sections??[]).flatMap(section=>[section.title,...section.fields.map(field=>field.label+": "+field.value)]),data.footer].filter(Boolean).join(". ");
 return <TooltipSurface instanceId={instanceId} text={text} children={children} className={className} focusable={focusable} descriptionId={descriptionId??generated} rich
   visual={<><span className="wb-rich-tooltip-title">{data.title}</span>{data.description&&<span className="wb-rich-tooltip-description">{data.description}</span>}
   {data.sections?.map((section,i)=><span className="wb-rich-tooltip-section" key={i}>{section.title&&<span className="wb-rich-tooltip-heading">{section.title}</span>}
     <span className="wb-rich-tooltip-fields">{section.fields.map((field,j)=><span className="wb-rich-tooltip-field" key={j}><span>{field.label}</span><span>{field.value}</span></span>)}</span>
   </span>)}{data.footer&&<span className="wb-rich-tooltip-footer">{data.footer}</span>}</>}/>;
}
function TooltipSurface({instanceId,text,children,className="",focusable=false,descriptionId,overflowOnly=false,focusOwner=false,rich=false,visual}:TooltipProps&{rich?:boolean;visual?:ReactNode}){
  const anchor=useRef<HTMLSpanElement>(null),tip=useRef<HTMLSpanElement>(null);
  const [hover,setHover]=useState(false),[focus,setFocus]=useState(false),[dismissed,setDismissed]=useState(false),[visible,setVisible]=useState(false);
  const leaveTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  function cancelLeave(){if(leaveTimer.current!==null){clearTimeout(leaveTimer.current);leaveTimer.current=null;}}
  function leave(){cancelLeave();if(rich){leaveTimer.current=setTimeout(()=>{setHover(false);if(!focus)setVisible(false);},180);}else{setHover(false);setFocus(false);setDismissed(true);setVisible(false);}}
  useEffect(()=>()=>{if(leaveTimer.current!==null)clearTimeout(leaveTimer.current);},[]);
  useEffect(()=>{
    if(!(hover||focus)||dismissed||!text){setVisible(false);return;}
    const delay=anchor.current?.ownerDocument.defaultView?.getComputedStyle(anchor.current).getPropertyValue("--wb-tooltip-delay").trim()||"";
    const ms=delay.endsWith("ms")?parseFloat(delay):delay.endsWith("s")?parseFloat(delay)*1000:300;
    const timer=setTimeout(()=>{const label=anchor.current?.querySelector<HTMLElement>("[data-tooltip-truncate]");if(!overflowOnly||(label&&label.scrollWidth>label.clientWidth+1))setVisible(true);},Number.isFinite(ms)?ms:300);
    return()=>clearTimeout(timer);
  },[hover,focus,dismissed,text,overflowOnly]);
  useEffect(()=>{
    if(!focusOwner)return;
    const owner=anchor.current?.closest("button,summary");if(!owner)return;
    const enter=()=>{if(owner.matches(":focus-visible")){setFocus(true);setDismissed(false);}};
    const leave=()=>{setFocus(false);setVisible(false);};
    const key=(e:Event)=>{if((e as KeyboardEvent).key==="Escape"){setDismissed(true);setVisible(false);}};
    owner.addEventListener("focus",enter);owner.addEventListener("blur",leave);owner.addEventListener("keydown",key);
    return()=>{owner.removeEventListener("focus",enter);owner.removeEventListener("blur",leave);owner.removeEventListener("keydown",key);};
  },[focusOwner]);
  useLayoutEffect(()=>{
    const el=tip.current,a=anchor.current;if(!visible||!el||!a)return;
    const doc=a.ownerDocument,ownerView=doc.defaultView;if(!ownerView)return;const view:Window=ownerView;
    if(typeof el.showPopover==="function"){try{el.showPopover();}catch{/* fixed fallback */}}
    function place(){
      if(!el||!a)return;
      const r=a.getBoundingClientRect(),w=el.offsetWidth,h=el.offsetHeight;
      const left=Math.max(8,Math.min(view.innerWidth-w-8,r.left+(r.width-w)/2));
      const above=r.top-8,below=view.innerHeight-r.bottom-8;
      const preferAbove=above>=h+6||above>=below;
      const top=Math.max(8,Math.min(view.innerHeight-h-8,preferAbove?r.top-h-6:r.bottom+6));
      el.style.left=left+"px";el.style.top=top+"px";
    }
    place();view.addEventListener("resize",place);view.addEventListener("scroll",place,true);
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"){setDismissed(true);setVisible(false);}};
    doc.addEventListener("keydown",escape);
    return()=>{view.removeEventListener("resize",place);view.removeEventListener("scroll",place,true);doc.removeEventListener("keydown",escape);if(typeof el.hidePopover==="function"&&el.matches(":popover-open"))el.hidePopover();};
  },[visible,text,rich]);
  return <span data-composition-id={instanceId} ref={anchor} className={`wb-tooltip-anchor ${className}`} tabIndex={focusable?0:undefined}
    aria-describedby={descriptionId}
    onPointerEnter={event=>{cancelLeave();setHover(true);if(!tip.current?.contains(event.target as Node))setDismissed(false);}} onPointerLeave={leave}
    onPointerDownCapture={()=>{setFocus(false);setDismissed(true);setVisible(false);}}
    onClickCapture={()=>{setFocus(false);setDismissed(true);setVisible(false);}}
    onFocusCapture={event=>{if((event.target as Element)?.matches?.(":focus-visible")){setFocus(true);setDismissed(false);}else setFocus(false);}}
    onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget)){setFocus(false);if(!hover)setVisible(false);}}}
    onKeyDown={event=>{if(event.key === "Escape"){setDismissed(true);setVisible(false);}}}>
    {children}{descriptionId&&<span id={descriptionId} className="wb-sr-only">{text}</span>}
    <span ref={tip} popover="manual" role="tooltip" aria-hidden={!visible} className="wb-icon-tooltip" data-variant={rich?"rich":"simple"} data-visible={visible} onPointerEnter={rich?()=>{cancelLeave();setHover(true);}:undefined} onPointerLeave={rich?leave:undefined}>{visual??text}</span>
  </span>;
}
