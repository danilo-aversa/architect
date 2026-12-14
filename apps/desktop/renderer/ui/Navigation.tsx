import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon, type IconName } from "./OutlineIcon.js";
import { Button } from "./Buttons.js";
import { AccordionSection } from "./Collections.js";
import { Tooltip } from "./Tooltip.js";
import { isPaletteShortcut,stepActiveIndex,tabAfterClose } from "./interaction-model.js";
import { normalizeSidebarWidth } from "./layout-model.js";

export type NavSubsection = { id:string; label:string; icon:IconName };
export type NavItem = { id:string; label:string; icon:IconName; subsections?:readonly NavSubsection[] };
type NavGroupProps={item:NavItem;active:boolean;activeSubsection?:string|undefined;compact:boolean;open:boolean;onOpen:()=>void;onLeave:()=>void;onClose:()=>void;onNavigate:(id:string,subsection?:string)=>void};
function SidebarNavGroup({item,active,activeSubsection,compact,open,onOpen,onLeave,onClose,onNavigate}:NavGroupProps){
  const anchor=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null),group=useRef<HTMLDivElement>(null),pointerType=useRef(""),keyboardEntry=useRef(false),id=useId();
  const children=item.subsections??[];
  const hasChildren=children.length>0;
  useLayoutEffect(()=>{
    const el=popup.current,button=anchor.current;if(!open||!hasChildren||!el||!button)return;
    if(typeof el.showPopover==="function"&&!el.matches(":popover-open"))el.showPopover();
    function place(){
      if(!el||!button)return;
      const r=button.getBoundingClientRect();
      const rail=button.closest(".wb-nav-sidebar")?.getBoundingClientRect()??r;
      // Use the stable, actual top-layer box, not rounded layout offsets.
      // Keep one flyout geometry in both rail modes; only its anchor changes.
      const viewportWidth=document.documentElement.clientWidth,viewportHeight=document.documentElement.clientHeight;
      const box=el.getBoundingClientRect(),width=box.width,height=box.height;
      const right=viewportWidth-rail.right,left=rail.left;
      const side=right>=width+4||right>=left?"right":"left";
      el.dataset.side=side;
      el.style.left=Math.max(4,Math.min(side==="right"?rail.right:rail.left-width,viewportWidth-width-4))+"px";
      el.style.top=Math.max(4,Math.min(r.top+(r.height-height)/2,viewportHeight-height-4))+"px";
    }
    function outside(event:PointerEvent){if(event.target instanceof Node&&!group.current?.contains(event.target))onClose();}
    document.addEventListener("pointerdown",outside,true);
    place();if(keyboardEntry.current){keyboardEntry.current=false;el.querySelector<HTMLButtonElement>(".wb-nav-subsection")?.focus({preventScroll:true});}const observer=new ResizeObserver(place);observer.observe(button);observer.observe(el);window.addEventListener("resize",place);window.addEventListener("scroll",place,true);
    return()=>{document.removeEventListener("pointerdown",outside,true);observer.disconnect();window.removeEventListener("resize",place);window.removeEventListener("scroll",place,true);if(typeof el.hidePopover==="function"&&el.matches(":popover-open"))el.hidePopover();};
  },[compact,open,hasChildren]);
  function pointerOpen(event:ReactPointerEvent<HTMLDivElement>){if(event.pointerType!=="touch"&&hasChildren)onOpen();}
  return <div ref={group} className="wb-nav-group" data-open={open} data-has-subsections={hasChildren}
    onPointerEnter={e=>{if(e.pointerType!=="touch")onOpen();}} onPointerLeave={()=>{if(!group.current?.querySelector(":focus-visible"))onLeave();}}
    onFocusCapture={e=>{if(hasChildren&&e.target instanceof HTMLElement&&e.target.matches(":focus-visible"))onOpen();}}
    onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget)&&!e.currentTarget.matches(":hover"))onClose();}}
    onKeyDown={e=>{
      if(e.key==="Escape"&&open){e.preventDefault();e.stopPropagation();keyboardEntry.current=false;anchor.current?.focus({preventScroll:true});onClose();return;}
      if(!hasChildren||e.target!==anchor.current||!["ArrowRight","ArrowDown"].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      if(open)popup.current?.querySelector<HTMLButtonElement>(".wb-nav-subsection")?.focus({preventScroll:true});
      else{keyboardEntry.current=true;onOpen();}
    }}>
    <button ref={anchor} type="button" className="wb-button wb-nav-item" aria-label={item.label} title={item.label} aria-current={active?"page":undefined}
      aria-expanded={hasChildren?open:undefined} aria-controls={hasChildren?id:undefined} onPointerDown={e=>{pointerType.current=e.pointerType;}} onClick={e=>{if(hasChildren&&e.detail!==0&&pointerType.current==="touch"&&!open){onOpen();return;}onNavigate(item.id);}}>
      <Icon name={item.icon} size="navigation"/>{!compact&&<span className="wb-nav-label">{item.label}</span>}
    </button>
    {hasChildren&&<div ref={popup} id={id} role="group" aria-label={item.label+" subsections"} popover="manual" className="wb-nav-flyout"
      data-open={open} inert={!open} aria-hidden={!open} onPointerEnter={pointerOpen}>
      <div className="wb-nav-subsection-items">{children.map((child,i)=><button key={child.id} type="button" className="wb-button wb-nav-subsection" style={{"--wb-nav-subsection-index":i} as CSSProperties}
        aria-label={child.label} title={child.label} aria-current={active&&activeSubsection===child.id?"page":undefined} onClick={()=>{onNavigate(item.id,child.id);anchor.current?.focus({preventScroll:true});onClose();}}>
        <Icon name={child.icon}/><span className="wb-nav-label">{child.label}</span>
      </button>)}</div>
    </div>}
  </div>;
}
export type SidebarLayout = { collapsed:boolean; width:number };
export function NavigationFrame({ items, active, activeSubsection, onNavigate, children, status, layout, onLayout, collapseLocked = false }: { items: readonly NavItem[]; active: string; activeSubsection?:string|undefined; onNavigate: (id: string,subsection?:string) => void; children: ReactNode; status?: ReactNode; layout?: SidebarLayout; onLayout?: (value:SidebarLayout)=>void; collapseLocked?: boolean }) {
  const [local,setLocal] = useState<SidebarLayout>({collapsed:false,width:160});
  const {collapsed,width:preferredWidth}=layout??local;
  const width=normalizeSidebarWidth(preferredWidth);
  const [narrow,setNarrow]=useState(()=>window.matchMedia("(max-width: 38rem)").matches),[openGroup,setOpenGroup]=useState<string|null>(null);
  const closeTimer=useRef<ReturnType<typeof setTimeout>|null>(null),frame=useRef<HTMLDivElement>(null);
  const compact=collapsed||narrow;
  function cancelClose(){if(closeTimer.current!==null){clearTimeout(closeTimer.current);closeTimer.current=null;}}
  function openSubsections(id:string){cancelClose();setOpenGroup(id);}
  function closeSubsections(id:string){cancelClose();setOpenGroup(current=>current===id?null:current);}
  function leaveSubsections(id:string){cancelClose();closeTimer.current=setTimeout(()=>{setOpenGroup(current=>current===id?null:current);closeTimer.current=null;},160);}
  useLayoutEffect(()=>{const el=frame.current;if(!el)return;const media=window.matchMedia("(max-width: 38rem)");const measure=()=>{const rem=parseFloat(getComputedStyle(document.documentElement).fontSize)||16;setNarrow(media.matches||(el.clientWidth>0&&el.clientWidth<=38*rem));};measure();const observer=new ResizeObserver(measure);observer.observe(el);media.addEventListener("change",measure);return()=>{observer.disconnect();media.removeEventListener("change",measure);if(closeTimer.current!==null)clearTimeout(closeTimer.current);};},[]);
  useEffect(()=>{setOpenGroup(null);},[compact]);
  function setCollapsed(change:(v:boolean)=>boolean){const next={collapsed:change(collapsed),width};setLocal(next);onLayout?.(next);}
  function setWidth(change:number|((v:number)=>number)){const next={collapsed,width:normalizeSidebarWidth(typeof change==="number"?change:change(width))};setLocal(next);onLayout?.(next);}
  const drag = useRef<{id:number;x:number;width:number} | null>(null);
  const [resizingSidebar,setResizingSidebar]=useState(false);
  const sidebarId = useId();
  const resizeHandle=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{const d=drag.current;drag.current=null;setResizingSidebar(false);if(d&&resizeHandle.current?.hasPointerCapture(d.id))resizeHandle.current.releasePointerCapture(d.id);},[active,activeSubsection,compact,collapseLocked]);
  const mainItems=items.filter(item=>item.id!=="settings"),settingsItems=items.filter(item=>item.id==="settings");
  function navButton(item:NavItem){return <SidebarNavGroup key={item.id} item={item} active={item.id===active} activeSubsection={activeSubsection} compact={compact} open={openGroup===item.id} onOpen={()=>{if(item.subsections?.length)openSubsections(item.id);else{cancelClose();setOpenGroup(null);}}} onLeave={()=>leaveSubsections(item.id)} onClose={()=>closeSubsections(item.id)} onNavigate={onNavigate}/>;}
  function move(e: ReactPointerEvent<HTMLDivElement>) { const d = drag.current; if(!compact&&!collapseLocked&&d?.id === e.pointerId) setWidth(d.width + e.clientX-d.x); }
  function finish(e: ReactPointerEvent<HTMLDivElement>) { if(drag.current?.id !== e.pointerId) return; drag.current=null; setResizingSidebar(false); if(e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); }
  return <div ref={frame} className="wb-nav-layout" data-compact={compact} style={{"--wb-nav-width":compact ? "var(--wb-rail-width)" : width+"px"} as CSSProperties}>
    <nav id={sidebarId} aria-label="Main sections" className="wb-nav-sidebar" data-collapsed={compact}>
      <button type="button" className="wb-button wb-nav-item" aria-label={narrow||collapseLocked?"Sidebar condensed by current layout":collapsed?"Expand sidebar":"Collapse sidebar"} aria-expanded={!compact} disabled={narrow||collapseLocked} onPointerEnter={()=>{cancelClose();setOpenGroup(null);}} onClick={() => {cancelClose();setOpenGroup(null);setCollapsed(v=>!v);}}><Icon name="menu" size="navigation" />{!compact && <span className="wb-nav-label">Sections</span>}</button>
      <div className="wb-nav-main-items">{mainItems.map(navButton)}</div>
      {settingsItems.length>0&&<div className="wb-nav-end-items">{settingsItems.map(navButton)}</div>}
    </nav>
    <div ref={resizeHandle} role="separator" aria-label="Resize sidebar" aria-orientation="vertical" aria-controls={sidebarId} aria-valuemin={120} aria-valuemax={320} aria-valuenow={width} tabIndex={compact||collapseLocked?-1:0} className="wb-split-separator wb-nav-resize" data-dragging={resizingSidebar} hidden={compact||collapseLocked}
      onPointerDown={e=>{if(compact||collapseLocked||e.button!==0||drag.current)return;drag.current={id:e.pointerId,x:e.clientX,width};setResizingSidebar(true);e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onKeyDown={e=>{if(!compact&&!collapseLocked&&["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();setWidth(v=>e.key==="Home"?120:e.key==="End"?320:v+(e.key==="ArrowRight"?8:-8));}}}/>
    <div className="wb-nav-content">{children}</div>
    {status!==undefined&&<footer className="wb-statusbar wb-nav-status">{status}</footer>}
  </div>;
}

type BrowserTab = { id:string; label:string; disabled?:boolean; icon?:IconName; closable?:boolean };
export type TabItem = BrowserTab & { content:ReactNode };
export type WorkspaceTabOptions = {
  label:string; tabs:readonly BrowserTab[]; active:string; onSelect:(id:string)=>void;
};
type BrowserTabsProps = WorkspaceTabOptions & { panelId:string }
  | { label?:string; tabs:readonly TabItem[]; active:string; onSelect:(id:string)=>void; onClose:(id:string)=>void|boolean; onMove:(from:string,to:string)=>void; onAdd?:()=>void };

/** Chrome is the continuation of its panel, not a separately themed card.
 * Read the actual adjoining solid surface at the selected tab's position.
 * A split seam gets a narrow, uniform joining edge rather than a two-tone tab.
 * No consumer-specific page names or theme colour constants. */
function useChromeJoinSurface(strip:React.RefObject<HTMLDivElement|null>,panelId:string,active:string,fixed:boolean){
 useLayoutEffect(()=>{
  const list=strip.current,tabstrip=list?.parentElement;
  const panel=list?.ownerDocument.getElementById(fixed?panelId:panelId+"-panel-"+active);
  const chrome=tabstrip?.closest<HTMLElement>(".ar-tab-chrome");
  const owner=chrome||tabstrip;
  if(!list||!panel||!owner||!tabstrip)return;
  const doc=list.ownerDocument,win=doc.defaultView;
  if(!win)return;
  let frame=0,stopped=false,signature="";
  const oldColor=owner.style.getPropertyValue("--wx-tab-join-surface");
  const oldStripColor=tabstrip.style.getPropertyValue("--wb-tab-active-surface");
  const oldPanelColor=panel.style.getPropertyValue("--wx-tab-join-surface");
  const oldMode=panel.getAttribute("data-wx-tab-join");
  function restore(el:HTMLElement,key:string,value:string){if(value)el.style.setProperty(key,value);else el.style.removeProperty(key);}
  function set(el:HTMLElement,key:string,value:string){if(el.style.getPropertyValue(key)!==value)el.style.setProperty(key,value);}
  // Resolve transparent descendants through the real surface stack. CSS
  // colors are normalized by the browser; opaque theme surfaces need no mix.
  const pixel=doc.createElement("canvas");pixel.width=pixel.height=1;
  const ctx=pixel.getContext("2d",{willReadFrequently:true});
  function surfaceAt(x:number,y:number,cache:Map<Element,string>){
   const hit=doc.elementsFromPoint(x,y).find(el=>panel!.contains(el)&&!el.closest("dialog[open],.wb-floating-surface"))||panel!;
   if(cache.has(hit))return cache.get(hit)!;
   const layers:string[]=[];
   for(let el:Element|null=hit;el;el=el.parentElement){
    const value=win!.getComputedStyle(el).backgroundColor;
    if(value!=="transparent"&&!/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)$/.test(value))layers.unshift(value);
    if(/^rgb\([^/]+\)$/.test(value))break;
   }
   let surface=layers[0]||win!.getComputedStyle(panel!).getPropertyValue("--wb-raised").trim()||"Canvas";
   if(ctx&&layers.length>1){
    ctx.clearRect(0,0,1,1);
    for(const layer of layers){ctx.fillStyle=layer;ctx.fillRect(0,0,1,1);}
    const p=ctx.getImageData(0,0,1,1).data;
    if(p[3]===255)surface="rgb("+p[0]+", "+p[1]+", "+p[2]+")";
   }
   cache.set(hit,surface);return surface;
  }
  function update(){
   if(stopped||!panel!.isConnected||!list!.isConnected||panel!.hidden)return;
   const selected=list!.querySelector<HTMLElement>('.wb-browser-tab[data-active="true"]');
   const p=panel!.getBoundingClientRect(),l=list!.getBoundingClientRect(),t=selected?.getBoundingClientRect();
   if(!t||p.width<1||p.height<8)return;
   const shoulder=Number.parseFloat(win!.getComputedStyle(selected!).getPropertyValue("--wb-browser-tab-radius"))||12;
   const left=Math.max(p.left+1,l.left+1,t.left-shoulder),right=Math.min(p.right-1,l.right-1,t.right+shoulder);
   if(right<left)return;
   // Sample immediately below the joining edge, excluding a previously
   // installed seam band, and never sample text or chrome above the panel.
   const y=Math.min(p.bottom-1,p.top+panel!.clientTop+2);
   const count=Math.max(3,Math.min(32,Math.ceil((right-left)/8)+1)),cache=new Map<Element,string>();
   const colors=Array.from({length:count},(_,i)=>surfaceAt(left+(right-left)*i/(count-1),y,cache));
   const center=surfaceAt(Math.max(left,Math.min(right,(t.left+t.right)/2)),y,cache);
   const mode=colors.every(color=>color===center)?"solid":"mixed";
   const key=center+"|"+mode;
   if(key===signature)return;signature=key;
   set(owner!,"--wx-tab-join-surface",center);set(tabstrip!,"--wb-tab-active-surface",center);set(panel!,"--wx-tab-join-surface",center);
   panel!.setAttribute("data-wx-tab-join",mode);
  }
  function schedule(){if(!stopped&&!frame)frame=win!.requestAnimationFrame(()=>{frame=0;update();});}
  update();schedule();
  const ro=new ResizeObserver(schedule);ro.observe(list);ro.observe(panel);ro.observe(owner);
  const mo=new MutationObserver(records=>{if(records.some(r=>r.target!==panel||r.attributeName!=="style"))schedule();});
  mo.observe(panel,{subtree:true,childList:true,attributes:true,attributeFilter:["class","style","hidden","data-layout","data-list","data-compact","data-mode","data-expanded"]});
  const theme=owner.closest("[data-wb-theme]");if(theme)mo.observe(theme,{attributes:true,attributeFilter:["data-wb-theme","style","class"]});
  list.addEventListener("scroll",schedule,{passive:true});
  panel.addEventListener("animationend",schedule);
  panel.addEventListener("transitionend",schedule);
  win.addEventListener("resize",schedule);
  // A tab reflow may use WAAPI, which has no CSS animationend event.
  for(const a of list.getAnimations({subtree:true}))if(a.id==="wb-tab-reflow")void a.finished.then(schedule,()=>{});
  return()=>{stopped=true;if(frame)win.cancelAnimationFrame(frame);ro.disconnect();mo.disconnect();list.removeEventListener("scroll",schedule);panel.removeEventListener("animationend",schedule);panel.removeEventListener("transitionend",schedule);win.removeEventListener("resize",schedule);restore(owner,"--wx-tab-join-surface",oldColor);restore(tabstrip,"--wb-tab-active-surface",oldStripColor);restore(panel,"--wx-tab-join-surface",oldPanelColor);if(oldMode===null)panel.removeAttribute("data-wx-tab-join");else panel.setAttribute("data-wx-tab-join",oldMode);};
 },[strip,panelId,active,fixed]);
}

export function BrowserTabs(props:BrowserTabsProps) {
  const {tabs,active,onSelect}=props;
  const fixed="panelId" in props;
  const onMove=fixed?undefined:props.onMove;
  const onAdd=fixed?undefined:props.onAdd;
  const generatedId=useId();
  const prefix=fixed?props.panelId:generatedId;
  const buttons=useRef(new Map<string,HTMLButtonElement>());
  const dragged=useRef<string|null>(null);
  const [drop,setDrop]=useState<string|null>(null),[dragging,setDragging]=useState<string|null>(null);
  const strip=useRef<HTMLDivElement>(null),positions=useRef(new Map<string,number>());
  const pendingAddFocus=useRef(false),previousTabs=useRef(tabs.map(tab=>tab.id));
  useLayoutEffect(()=>{
    const list=strip.current;if(!list)return;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next=new Map<string,number>();
    for(const tab of tabs){
      const el=buttons.current.get(tab.id)?.parentElement;if(!el)continue;
      const left=el.offsetLeft,previous=positions.current.get(tab.id);next.set(tab.id,left);
      if(!reduced&&previous!==undefined&&Math.abs(previous-left)>1&&typeof el.animate==="function"){
        for(const animation of el.getAnimations())if(animation.id==="wb-tab-reflow")animation.cancel();
        const animation=el.animate([{transform:"translateX("+(previous-left)+"px)"},{transform:"translateX(0)"}],{duration:150,easing:"ease-out"});animation.id="wb-tab-reflow";
      }
    }
    positions.current=next;
    const button=buttons.current.get(active),selected=button?.parentElement;
    if(selected){
      const gutter=10,left=selected.offsetLeft-gutter,right=selected.offsetLeft+selected.offsetWidth+gutter;
      if(left<list.scrollLeft)list.scrollLeft=left;
      else if(right>list.scrollLeft+list.clientWidth)list.scrollLeft=right-list.clientWidth;
    }
    if(pendingAddFocus.current&&button){pendingAddFocus.current=false;button.focus({preventScroll:true});}
    const removed=previousTabs.current.some(id=>!tabs.some(tab=>tab.id===id));previousTabs.current=tabs.map(tab=>tab.id);
    if(removed&&button)requestAnimationFrame(()=>{if(button.isConnected&&!document.querySelector("dialog[open]")&&document.activeElement===document.body)button.focus({preventScroll:true});});
  },[tabs,active]);
  useChromeJoinSurface(strip,prefix,active,fixed);
  function focus(id:string){
    if(!fixed)onSelect(id);
    buttons.current.get(id)?.focus({preventScroll:!fixed});
  }
  function close(tab:BrowserTab){if(!tab.closable)return;const next=tabAfterClose(tabs.map(t=>t.id),active,tab.id);if(fixed||props.onClose(tab.id)===false)return;if(tab.id===active&&next)focus(next);}
  function key(e:ReactKeyboardEvent<HTMLButtonElement>,tab:BrowserTab){
    // Fixed workspace tabs use manual activation. Handle keyboard activation
    // explicitly so focus navigation and guarded route changes stay distinct.
    if(fixed&&(e.key==="Enter"||e.key===" ")){e.preventDefault();e.stopPropagation();if(!e.repeat&&!tab.disabled&&tab.id!==active)onSelect(tab.id);return;}
    if(e.key==="Delete"&&!fixed&&tab.closable){e.preventDefault();close(tab);return;}
    if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
    if(e.altKey&&!onMove)return;
    const available=tabs.filter(item=>!item.disabled);
    if(!available.length)return;
    e.preventDefault();
    const i=available.indexOf(tab);
    const rtl=getComputedStyle(e.currentTarget).direction==="rtl";
    const step=(e.key==="ArrowRight")!==rtl?1:-1;
    const j=e.key==="Home"?0:e.key==="End"?available.length-1:(i+step+available.length)%available.length;
    const next=available[j];
    if(e.altKey){onMove?.(tab.id,next.id);buttons.current.get(tab.id)?.focus();}
    else focus(next.id);
  }
  return <><div className="wb-browser-tabstrip" data-fixed={fixed}><div ref={strip} role="tablist" aria-label={props.label??"Subsections"} className="wb-browser-tabs">{tabs.map(tab=>{
    const selected=tab.id===active,disabled=tab.disabled&&!selected;
    const activate=()=>{if(!disabled&&(!fixed||!selected))onSelect(tab.id);};
    return <div role="presentation" data-architect-id="browser-tab-surface" data-architect-instance={tab.id} className="wb-browser-tab" key={tab.id} data-active={selected} data-disabled={disabled} data-drop={drop===tab.id} data-dragging={dragging===tab.id}
      onClick={e=>{if(e.target===e.currentTarget&&!disabled){activate();buttons.current.get(tab.id)?.focus({preventScroll:true});}}}
      draggable={!!onMove} onDragStart={e=>{if(!onMove)return;dragged.current=tab.id;setDragging(tab.id);e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",tab.id);}}
      onDragOver={e=>{if(dragged.current){e.preventDefault();e.dataTransfer.dropEffect="move";setDrop(tab.id);}}}
      onDrop={e=>{if(!dragged.current||!onMove)return;e.preventDefault();if(dragged.current!==tab.id)onMove(dragged.current,tab.id);dragged.current=null;setDragging(null);setDrop(null);}} onDragEnd={()=>{dragged.current=null;setDragging(null);setDrop(null);}}>
      <button data-architect-id="browser-tab" data-architect-instance={tab.id} ref={el=>{if(el)buttons.current.set(tab.id,el);else buttons.current.delete(tab.id);}} type="button" role="tab" id={prefix+"-tab-"+tab.id} aria-controls={fixed?props.panelId:prefix+"-panel-"+tab.id} aria-selected={selected} disabled={disabled} tabIndex={selected?0:-1} className="wb-tab" onClick={activate} onKeyDown={e=>key(e,tab)}>{tab.icon&&<Icon name={tab.icon}/>}<span>{tab.label}</span></button>
      {(!fixed&&tab.closable)&&<button type="button" className="wb-button wb-tab-close" data-variant="secondary" aria-label={"Close "+tab.label} tabIndex={-1} onClick={()=>close(tab)}><Icon name="close"/></button>}
      <span className="wb-tab-separator" aria-hidden="true"/>
    </div>;
  })}</div>{onAdd&&<button type="button" className="wb-button wb-tab-add" aria-label="New tab" title="New tab" onClick={()=>{pendingAddFocus.current=true;onAdd();}}><Icon name="add"/></button>}</div>
    {!fixed&&props.tabs.map(tab=><div key={tab.id} id={prefix+"-panel-"+tab.id} role="tabpanel" aria-labelledby={prefix+"-tab-"+tab.id} hidden={tab.id!==active} className="wb-nav-body" tabIndex={0}>{tab.content}</div>)}
  </>;
}

export type NavAction = {id:string;label:string;icon:IconName;run:()=>void;shortcut?:string;group?:string;iconOnly?:boolean;priority?:number};
export function ActionMenu({label,actions,context=false,disabled=false,instanceId,triggerLabel,triggerIcon,align,"data-architect-id":anchorId,"data-architect-instance":anchorInstance}: {"data-architect-id"?:string;"data-architect-instance"?:string;instanceId?:string;label:string;triggerLabel?:string;triggerIcon?:IconName;align?:"start"|"end";actions:readonly NavAction[];context?:boolean;disabled?:boolean}) {
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
  const id=useId();
  function close(restore=false){setOpen(false);if(restore)trigger.current?.focus();}
  useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
  useEffect(()=>{if(!open)return;root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();const owner=root.current?.ownerDocument;if(!owner)return;const outside=(e:PointerEvent)=>{if(e.target&&!root.current?.contains(e.target as Node))setOpen(false);};owner.addEventListener("pointerdown",outside);return()=>owner.removeEventListener("pointerdown",outside);},[open]);
  return <div ref={root} data-composition-id={instanceId} className="wb-nav-menu-anchor" onContextMenu={e=>{if(context&&!disabled){e.preventDefault();setOpen(true);}}} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))close();}} onKeyDown={e=>{
    if(!open)return;
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close(true);return;}
    if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
    e.preventDefault();const nodes=Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')??[]);if(!nodes.length)return;const index=nodes.indexOf(root.current?.ownerDocument.activeElement as HTMLButtonElement);nodes[e.key==="Home"?0:e.key==="End"?nodes.length-1:(index+(e.key==="ArrowDown"?1:-1)+nodes.length)%nodes.length]?.focus();
  }}>
    <button data-architect-id={anchorId} data-architect-instance={anchorInstance} ref={trigger} type="button" className={context||triggerLabel?"wb-button wb-button-with-icon":"wb-button wb-icon-button"} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={id} disabled={disabled} onClick={()=>open?close(true):setOpen(true)}><Icon name={triggerIcon??(context?"menu":triggerLabel?"expand":"more")}/>{triggerLabel?<span className="wb-menu-trigger-label">{triggerLabel}</span>:(context&&label)}</button>
    <div id={id} hidden={!open} className={open?"wb-nav-menu wb-floating-surface":undefined} data-context={context} data-align={align} role="menu" aria-label={label}>
      {actions.map(a=><button data-architect-id="menu-item" data-architect-instance={a.id} key={a.id} type="button" role="menuitem" tabIndex={-1} disabled={disabled} className="wb-button" data-variant="secondary" onClick={()=>{close(true);a.run();}}><Icon name={a.icon}/><span>{a.label}</span>{a.shortcut&&<kbd>{a.shortcut}</kbd>}</button>)}
    </div>
  </div>;
}

export function OverflowToolbar({label,actions,instanceId}: {instanceId?:string;label:string;actions:readonly NavAction[]}) {
  const root=useRef<HTMLDivElement>(null),measure=useRef<HTMLDivElement>(null);
  const [count,setCount]=useState(actions.length);
  const sorted=[...actions].sort((a,b)=>(b.priority??0)-(a.priority??0));
  useLayoutEffect(()=>{
    const el=root.current,m=measure.current;if(!el||!m)return;
    function recalc(){if(!el||!m)return;const widths=Array.from(m.children).map(child=>child.getBoundingClientRect().width);let used=0,n=0;const limit=el.clientWidth;for(let i=0;i<widths.length;i++){const w=widths[i]??0;const next=used+w+(i?4:0);const reserve=i<widths.length-1?36:0;if(next+reserve>limit)break;used=next;n++;}setCount(n);}
    recalc();const observer=new ResizeObserver(recalc);observer.observe(el);observer.observe(m);return()=>observer.disconnect();
  },[actions.length]);
  function divider(i:number){return i>0&&sorted[i]?.group!==sorted[i-1]?.group;}
  return <div data-composition-id={instanceId} className="wb-overflow-toolbar" role="group" aria-label={label} ref={root}>
    <div className="wb-toolbar-measure" ref={measure} aria-hidden="true">{sorted.map((a,i)=><span key={a.id} className="wb-button-with-icon">{divider(i)&&<span className="wb-toolbar-divider"/>}<span className={a.iconOnly?"wb-button wb-icon-button":"wb-button wb-button-with-icon"}><Icon name={a.icon}/>{!a.iconOnly&&a.label}</span></span>)}</div>
    <div className="wb-toolbar-actions">{sorted.slice(0,count).map((a,i)=><span className="wb-button-with-icon" key={a.id}>{divider(i)&&<span className="wb-toolbar-divider"/>}<Button className={a.iconOnly?"wb-icon-button":""} icon={a.icon} aria-label={a.label} title={a.label} onClick={a.run}>{a.iconOnly?null:a.label}</Button></span>)}</div>
    {count<sorted.length&&<ActionMenu label="More toolbar actions" actions={sorted.slice(count)}/>}
  </div>;
}

export type BreadcrumbItem={id:string;label:string;icon?:IconName;run?:()=>void};
/** Ancestors may be navigable or contextual; the last segment is always the current location. */
export function Breadcrumb({items,label,instanceId}: {instanceId?:string;items:readonly BreadcrumbItem[];label?:string}) {
  if(!items.length)return null;
  return <nav data-composition-id={instanceId} className="wb-breadcrumb" aria-label={label??"Breadcrumb"}><ol>{items.map((item,i)=>{
    const current=i===items.length-1;
    const content=<>{item.icon&&<Icon name={item.icon}/>}<span className="wb-breadcrumb-label" data-tooltip-truncate>{item.label}</span></>;
    return <li key={item.id} data-current={current}>
      {i>0&&<span className="wb-breadcrumb-separator" aria-hidden="true"><Icon name="next"/></span>}
      <Tooltip text={item.label} overflowOnly className="wb-breadcrumb-anchor">
        {current?<span className="wb-breadcrumb-segment" aria-current="page">{content}</span>:item.run?<button type="button" className="wb-button wb-breadcrumb-segment wb-breadcrumb-action" onClick={item.run}>{content}</button>:<span className="wb-breadcrumb-segment">{content}</span>}
      </Tooltip>
    </li>;
  })}</ol></nav>;
}

export type Command = NavAction & {category:"Command"|"Function"|"Entity"|"Recent"};
export function CommandPalette({commands,label="Command palette",onQuery,searching=false,searchNote}: {commands:readonly Command[];label?:string;onQuery?:(value:string)=>void;searching?:boolean;searchNote?:string}) {
  const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null),opener=useRef<HTMLElement|null>(null),trigger=useRef<HTMLSpanElement>(null),results=useRef<HTMLDivElement>(null);
  const [query,setQuery]=useState(""),[selected,setSelected]=useState(0);
  const id=useId();
  const filtered=commands.filter(c=>(c.category==="Entity"&&!!query.trim()&&!!onQuery)||(c.label+" "+c.category).toLowerCase().includes(query.trim().toLowerCase())).slice(0,40);
  function open(){const d=dialog.current;if(!d||d.open)return;opener.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setQuery("");onQuery?.("");setSelected(0);d.showModal();input.current?.focus();}
  function close(){dialog.current?.close();}
  useEffect(()=>{const hotkey=(e:KeyboardEvent)=>{if(!isPaletteShortcut(e)||document.querySelector("dialog[open]")||!trigger.current?.getClientRects().length)return;e.preventDefault();open();};document.addEventListener("keydown",hotkey);return()=>document.removeEventListener("keydown",hotkey);},[]);
  useLayoutEffect(()=>{const list=results.current,option=document.getElementById(id+"-option-"+selected);if(!dialog.current?.open||!list||!option)return;const a=list.getBoundingClientRect(),b=option.getBoundingClientRect();if(b.top<a.top)list.scrollTop+=b.top-a.top;else if(b.bottom>a.bottom)list.scrollTop+=b.bottom-a.bottom;},[selected,filtered.length,id]);
  function run(c:Command){opener.current=null;close();c.run();}
  return <><span className="wb-command-trigger" ref={trigger}><Button data-architect-id="command.open" className="wx-command-trigger" variant="link" presentation="icon" aria-label={label} title={label+" (Ctrl+K)"} aria-haspopup="dialog" aria-controls={id+"-dialog"} onClick={open}><Icon name="search"/></Button></span><dialog ref={dialog} id={id+"-dialog"} data-architect-id="command.palette" className="wb-dialog wb-command-dialog wx-command-palette" aria-labelledby={id} onClose={()=>opener.current?.focus()}>
    <h3 id={id} className="wb-h3">Command palette</h3>
    <input data-architect-id="command.search" ref={input} className="wb-input" role="combobox" aria-autocomplete="list" aria-expanded={true} aria-controls={id+"-results"} aria-activedescendant={filtered[selected]?id+"-option-"+selected:undefined} aria-label="Search commands, functions and entities" placeholder="Search commands, functions and entities…" value={query} onChange={e=>{setQuery(e.target.value);onQuery?.(e.target.value);setSelected(0);}} onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return;
      if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();setSelected(v=>stepActiveIndex(filtered.length,v,e.key==="ArrowDown"?1:-1));}
      if(e.key==="Enter"){e.preventDefault();const c=filtered[selected];if(c)run(c);}
    }}/>
    <div ref={results} id={id+"-results"} className="wb-command-results" role="listbox" aria-label="Results">{filtered.map((c,i)=><button data-architect-id="command.result" data-architect-instance={c.id} type="button" role="option" tabIndex={-1} aria-selected={i===selected} id={id+"-option-"+i} key={c.id} className="wb-button wb-command-item" data-variant="secondary" data-highlighted={i===selected} onClick={()=>run(c)}><Icon name={c.icon}/><span>{c.label}<small className="wb-caption"> · {c.category}</small></span>{c.shortcut&&<kbd>{c.shortcut}</kbd>}</button>)}{!filtered.length&&<p className="wb-detail" role="status">{searching?"Searching…":"No results."}</p>}</div>{(searching||searchNote)&&<p className="wx-search-note" role="status">{searching?"Searching project records…":searchNote}</p>}
    <Button data-architect-id="command.close" icon="close" variant="secondary" onClick={close}>Close</Button>
  </dialog></>;
}

export function SecondaryNavigation({label,items,active,onSelect,instanceId}: {instanceId?:string;label:string;items:readonly NavItem[];active:string;onSelect:(id:string)=>void}) {
  const content=<div className="wb-secondary-nav" role="group" aria-label={label}>{items.map(i=><Button key={i.id} variant="secondary" icon={i.icon} aria-pressed={i.id===active} onClick={()=>onSelect(i.id)}>{i.label}</Button>)}</div>;
  return items.length>5?<AccordionSection label={label} instanceId={instanceId} defaultOpen>{content}</AccordionSection>:<div data-composition-id={instanceId}><h3 className="wb-h3 wb-section-heading">{label}</h3>{content}</div>;
}
