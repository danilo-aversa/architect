import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { Icon, type IconName } from "./Icon.js";

export type ContextMenuItem =
  | { kind:"action"; id:string; label:string; icon?:IconName; shortcut?:string; disabled?:boolean; danger?:boolean; run:()=>void }
  | { kind:"submenu"; id:string; label:string; icon?:IconName; disabled?:boolean; items:readonly ContextMenuItem[] }
  | { kind:"separator"; id:string };
type Point={x:number;y:number};
type Level={items:readonly ContextMenuItem[];label:string;parentId?:string};

/** Target-scoped desktop context menu. Owner supplies current allowed actions and effects.
 * IDs must be unique within each level. No native clipboard, filesystem or permission authority. */
export function ContextMenu({label,items,children,focusable=true,className=""}:{
  label:string;items:readonly ContextMenuItem[];children:ReactNode;focusable?:boolean;className?:string;
}){
 const id=useId(),target=useRef<HTMLDivElement>(null),layer=useRef<HTMLDivElement>(null),origin=useRef<HTMLElement|null>(null);
 const [point,setPoint]=useState<Point|null>(null),[path,setPath]=useState<string[]>([]);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null),request=useRef<{level:number;item?:string}|null>(null);
 const levels:Level[]=[{items,label}];
 for(const parentId of path){
   const item=levels[levels.length-1]!.items.find(x=>x.id===parentId);
   if(item?.kind!=="submenu"||item.disabled||!item.items.length)break;
   levels.push({items:item.items,label:item.label,parentId});
 }
 function cancelHover(){if(timer.current!==null){clearTimeout(timer.current);timer.current=null;}}
 function close(restore=false){cancelHover();request.current=null;setPoint(null);setPath([]);if(restore&&origin.current?.isConnected)origin.current.focus({preventScroll:true});}
 function open(at:Point,source:Element){
   if(!items.some(x=>x.kind!=="separator"))return;
   cancelHover();
   const focused=source.closest<HTMLElement>("button,a[href],input,select,textarea,[tabindex]");
   origin.current=focused&&target.current?.contains(focused)?focused:target.current;
   request.current={level:0};setPath([]);setPoint(at);
 }
 function panel(level:number){return layer.current?.querySelector<HTMLElement>('[data-menu-level="'+level+'"]')??null;}
 function buttons(level:number){return Array.from(panel(level)?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')??[]).filter(el=>el.getClientRects().length>0);}
 function collapse(level:number,restore=true){
   cancelHover();const parentId=path[level-1];if(restore)request.current={level:level-1,item:parentId};setPath(path.slice(0,level-1));
 }
 function branch(level:number,item:ContextMenuItem,focus=false){
   cancelHover();
   if(item.kind==="submenu"&&!item.disabled&&item.items.length){
     if(focus)request.current={level:level+1};
     setPath([...path.slice(0,level),item.id]);
   }else setPath(path.slice(0,level));
 }
 function activate(level:number,item:ContextMenuItem){
   if(item.kind==="separator"||item.disabled)return;
   if(item.kind==="submenu"){branch(level,item,true);return;}
   close(true);item.run();
 }
 function navigate(event:KeyboardEvent<HTMLDivElement>,level:number){
   const nodes=buttons(level),current=nodes.indexOf(document.activeElement as HTMLButtonElement);
   if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close(true);return;}
   if(event.key==="Tab"){close(true);return;}
   if(event.key==="ArrowLeft"&&level>0){event.preventDefault();event.stopPropagation();collapse(level);return;}
   if(event.key==="ArrowRight"){
     const item=levels[level]?.items.find(x=>x.id===nodes[current]?.dataset.itemId);
     if(item?.kind==="submenu"&&!item.disabled&&item.items.length){event.preventDefault();event.stopPropagation();branch(level,item,true);}
     return;
   }
   if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)&&nodes.length){
     event.preventDefault();event.stopPropagation();cancelHover();
     const index=event.key==="Home"?0:event.key==="End"?nodes.length-1:(current+(event.key==="ArrowDown"?1:-1)+nodes.length)%nodes.length;
     nodes[index]?.focus();return;
   }
   if(event.key.length===1&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&event.key!==" "){
     const key=event.key.toLocaleLowerCase();
     const ordered=[...nodes.slice(current+1),...nodes.slice(0,current+1)];
     const match=ordered.find(el=>el.dataset.searchLabel?.toLocaleLowerCase().startsWith(key));
     if(match){event.preventDefault();match.focus();}
   }
 }
 useLayoutEffect(()=>{
   const el=layer.current;if(!point||!el)return;
   if(typeof el.showPopover==="function"&&!el.matches(":popover-open"))el.showPopover();
   function place(){
     const margin=8,viewportWidth=window.innerWidth,viewportHeight=window.innerHeight;
     for(let level=0;level<levels.length;level++){
       const box=panel(level);if(!box)continue;
       box.dataset.overlap="false";
       const w=box.offsetWidth;
       let x=point!.x,y=point!.y,side="right";
       if(level===0){if(x+w>viewportWidth-margin)x-=w;if(y+box.offsetHeight>viewportHeight-margin)y-=box.offsetHeight;}
       else {
         const parent=panel(level-1),row=buttons(level-1).find(n=>n.dataset.itemId===levels[level]?.parentId);
         if(!parent||!row)continue;
         const r=parent.getBoundingClientRect(),a=row.getBoundingClientRect();
         const right=viewportWidth-margin-r.right,left=r.left-margin;
         if(right>=w){x=r.right-1;}
         else if(left>=w){x=r.left-w+1;side="left";}
         else {x=r.left;box.dataset.overlap="true";side="overlap";}
         y=a.top-4;
       }
       box.dataset.side=side;
       box.style.left=Math.max(margin,Math.min(x,viewportWidth-w-margin))+"px";
       box.style.top=Math.max(margin,Math.min(y,viewportHeight-box.offsetHeight-margin))+"px";
     }
   }
   place();
   const next=request.current;request.current=null;
   if(next){const nodes=buttons(next.level);(nodes.find(n=>n.dataset.itemId===next.item)??nodes.find(n=>n.getAttribute("aria-disabled")!=="true"&&!n.hasAttribute("data-back"))??nodes[0])?.focus({preventScroll:true});}
   window.addEventListener("resize",place);
   return()=>window.removeEventListener("resize",place);
 },[point,path,items]);
 useEffect(()=>{
   if(!point)return;
   const outside=(event:PointerEvent)=>{if(event.target instanceof Node&&!layer.current?.contains(event.target))close(false);};
   const focusOutside=(event:FocusEvent)=>{if(event.target instanceof Node&&!layer.current?.contains(event.target))close(false);};
   const scroll=(event:Event)=>{if(event.target instanceof Node&&layer.current?.contains(event.target))return;close(false);};
   document.addEventListener("pointerdown",outside,true);document.addEventListener("focusin",focusOutside);
   window.addEventListener("scroll",scroll,true);
   return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("focusin",focusOutside);window.removeEventListener("scroll",scroll,true);cancelHover();};
 },[point]);
 return <div ref={target} className={"wb-context-target "+className} role="group" aria-label={label} tabIndex={focusable?0:undefined}
   onContextMenu={event=>{if(event.defaultPrevented||!(event.target instanceof Element)||event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
     if(!items.some(x=>x.kind!=="separator"))return;
     event.preventDefault();event.stopPropagation();open({x:event.clientX,y:event.clientY},event.target);}}
   onKeyDown={event=>{if(event.defaultPrevented||!(event.target instanceof Element)||layer.current?.contains(event.target))return;
     if(event.target.closest('input,textarea,select,[contenteditable="true"]'))return;
     if(event.key==="ContextMenu"||(event.shiftKey&&event.key==="F10")){
       if(!items.some(x=>x.kind!=="separator"))return;
       event.preventDefault();event.stopPropagation();const r=event.target.getBoundingClientRect();open({x:r.left,y:r.bottom},event.target);
     }}}>
   {children}
   {point&&<div ref={layer} popover="manual" className="wb-context-layer" onContextMenu={e=>{e.preventDefault();e.stopPropagation();}}>
     {levels.map((entry,level)=><div key={level===0?id:entry.parentId+"-"+level} id={id+"-"+level} role="menu" aria-label={level===0?label+" actions":entry.label}
       className="wb-context-menu wb-floating-surface" data-menu-level={level} onPointerEnter={cancelHover} onKeyDown={e=>navigate(e,level)}>
       {level>0&&<button type="button" className="wb-context-back wb-button" role="menuitem" tabIndex={-1} data-back="" onClick={()=>collapse(level)}><Icon name="next"/><span>Back</span></button>}
       {entry.items.map(item=>item.kind==="separator"?<div key={item.id} role="separator" className="wb-context-separator"/>:
         <button key={item.id} type="button" className="wb-context-item wb-button" role="menuitem" tabIndex={-1} data-item-id={item.id} data-search-label={item.label}
           aria-disabled={item.disabled||(item.kind==="submenu"&&!item.items.length)||undefined} aria-haspopup={item.kind==="submenu"?"menu":undefined}
           aria-expanded={item.kind==="submenu"?levels[level+1]?.parentId===item.id:undefined}
           aria-controls={item.kind==="submenu"&&levels[level+1]?.parentId===item.id?id+"-"+(level+1):undefined}
           data-danger={item.kind==="action"&&item.danger||undefined}
           onPointerEnter={event=>{if(event.pointerType==="touch")return;cancelHover();event.currentTarget.focus({preventScroll:true});timer.current=setTimeout(()=>branch(level,item),180);}}
           onPointerLeave={cancelHover} onClick={()=>activate(level,item)}>
           <span className="wb-context-icon">{item.icon&&<Icon name={item.icon}/>}</span><span className="wb-context-label">{item.label}</span>
           {item.kind==="submenu"?<Icon name="next"/>:item.shortcut?<kbd>{item.shortcut}</kbd>:<span aria-hidden="true"/>}
         </button>)}
     </div>)}
   </div>}
 </div>;
}
