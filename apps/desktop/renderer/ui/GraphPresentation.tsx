import { useEffect,useLayoutEffect,useMemo,useRef,useState,type ComponentPropsWithoutRef,type PointerEvent } from "react";
import { Button,ButtonGroup } from "./Buttons.js";
import { Icon, type IconName } from "./Icon.js";
import { StatusBadge, type StatusTone } from "./DataDisplay.js";

export type GraphNodeState={label:string;tone:StatusTone};
export type GraphNodePorts={input?:boolean;output?:boolean};
/** Selectable graph record. Port booleans indicate connection presence, not execution.
 * The caller owns coordinates, gestures, keyboard movement, topology and actual states. */
export function GraphNodeCard({label,kind,icon,state,ports,selected,uncertain=false,className="",...props}:Omit<ComponentPropsWithoutRef<"button">,"children"|"type"|"aria-pressed"|"title">&{
 label:string;kind:string;icon?:IconName;state?:GraphNodeState;ports?:GraphNodePorts;selected:boolean;uncertain?:boolean;
}){
 return <button {...props} type="button" className={"wb-graph-node "+className} aria-pressed={selected} data-uncertain={uncertain||undefined} data-has-state={!!state}>
   {ports?.input!==undefined&&<span className="wb-graph-port" data-side="in" data-connected={ports.input} aria-hidden="true"/>}
   <span className="wb-graph-node-header">{icon&&<span className="wb-graph-node-icon"><Icon name={icon}/></span>}<span className="wb-graph-node-kind" title={kind}>{kind}</span></span>
   <strong className="wb-graph-node-title" title={label}>{label}</strong>
   {state&&<span className="wb-graph-node-footer"><StatusBadge label={state.label} tone={state.tone}/></span>}
   {ports?.output!==undefined&&<span className="wb-graph-port" data-side="out" data-connected={ports.output} aria-hidden="true"/>}
 </button>;
}

/** Compact vector equivalent for fixed-coordinate relation maps, 48 units tall.
 * The caller owns geometry; full metadata remains in the accessible name and title. */
export function GraphNodeGlyph({x,y,width=144,label,detail,selected,onSelect,muted=false,uncertain=false,accessibleLabel}:{
 x:number;y:number;width?:number;label:string;detail:string;selected:boolean;onSelect:()=>void;muted?:boolean;uncertain?:boolean;accessibleLabel?:string;
}){
 const max=Math.max(4,Math.floor((width-26)/7));
 const short=(value:string)=>value.length>max?value.slice(0,max-1)+"…":value;
 return <g className="wb-graph-glyph" role="button" tabIndex={0} aria-label={accessibleLabel??label} aria-pressed={selected} data-muted={muted||undefined} data-uncertain={uncertain||undefined}
   transform={"translate("+x+" "+y+")"} onClick={onSelect} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onSelect();}}}>
   <title>{label+" · "+detail}</title>
   <rect className="wb-graph-glyph-body" width={width} height={48} rx={8}/>
   <rect className="wb-graph-glyph-rail" x={0} y={7} width={3} height={34} rx={1.5}/>
   <circle className="wb-graph-glyph-mark" cx={width-10} cy={12} r={2.5}/>
   <text className="wb-graph-glyph-detail" x={12} y={16}>{short(detail)}</text>
   <text className="wb-graph-glyph-label" x={12} y={35}>{short(label)}</text>
 </g>;
}


export type MapNode={id:string;name:string;kind:string;status:string;x:number;y:number;width:number;height:number};
export type MapEdge={id:string;fromId:string;targetId:string;relation:string};
type Camera={x:number;y:number;scale:number};
type Bounds={x:number;y:number;width:number;height:number};
function intersects(n:Bounds,v:Bounds){return n.x+n.width>=v.x&&n.x<=v.x+v.width&&n.y+n.height>=v.y&&n.y<=v.y+v.height;}
function boundsOf(nodes:readonly MapNode[]):Bounds{
 if(!nodes.length)return{x:0,y:0,width:1,height:1};
 let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity;
 for(const n of nodes){x=Math.min(x,n.x);y=Math.min(y,n.y);r=Math.max(r,n.x+n.width);b=Math.max(b,n.y+n.height);}
 return{x,y,width:Math.max(1,r-x),height:Math.max(1,b-y)};
}
function fitCamera(bounds:Bounds,w:number,h:number):Camera{
 const scale=Math.min(1.35,Math.max(0.000001,Math.min((Math.max(1,w-48))/bounds.width,(Math.max(1,h-48))/bounds.height)));
 return{x:(w-bounds.width*scale)/2-bounds.x*scale,y:(h-bounds.height*scale)/2-bounds.y*scale,scale};
}
function clippedLabel(ctx:CanvasRenderingContext2D,label:string,width:number){
 if(ctx.measureText(label).width<=width)return label;
 let lo=0,hi=label.length;while(lo<hi){const m=Math.ceil((lo+hi)/2);if(ctx.measureText(label.slice(0,m)+"…").width<=width)lo=m;else hi=m-1;}
 return label.slice(0,lo)+"…";
}
/** Generic visual graph surface, recovered Workbench card/port semantics. The
 * caller owns graph data; camera and hit testing never invoke the Core. */
export function ArchitectureGraph({nodes,edges,selected,onSelect,onOpen}:{nodes:readonly MapNode[];edges:readonly MapEdge[];selected:string|null;onSelect:(id:string|null)=>void;onOpen:(id:string)=>void}){
 const host=useRef<HTMLDivElement>(null),surface=useRef<HTMLCanvasElement>(null),mini=useRef<HTMLCanvasElement>(null);
 const [size,setSize]=useState({w:0,h:0}),[camera,setCamera]=useState<Camera>({x:0,y:0,scale:1}),[moving,setMoving]=useState(false),[themeEpoch,setThemeEpoch]=useState(0);
 const drag=useRef<{id:number;x:number;y:number;camera:Camera;moved:boolean}|null>(null);
 const bounds=useMemo(()=>boundsOf(nodes),[nodes]),byId=useMemo(()=>new Map(nodes.map(n=>[n.id,n])),[nodes]);
 const topology=useMemo(()=>{
  const list=edges.flatMap(e=>{const a=byId.get(e.fromId),b=byId.get(e.targetId);return a&&b?[{e,a,b}]:[]});
  const input=new Set(list.map(v=>v.b.id)),output=new Set(list.map(v=>v.a.id));
  return{list,input,output};
 },[edges,byId]);
 const minScale=Math.min(.06,fitCamera(bounds,size.w,size.h).scale/2);
 function fit(){if(size.w&&size.h)setCamera(fitCamera(bounds,size.w,size.h));}
 function zoom(factor:number,x=size.w/2,y=size.h/2){setCamera(c=>{const scale=Math.max(minScale,Math.min(3,c.scale*factor));return{x:x-(x-c.x)*scale/c.scale,y:y-(y-c.y)*scale/c.scale,scale};});}
 useLayoutEffect(()=>{const el=host.current;if(!el)return;const measure=()=>setSize({w:el.clientWidth,h:el.clientHeight});measure();const observer=new ResizeObserver(measure);observer.observe(el);return()=>observer.disconnect();},[]);
 const lastFit=useRef("");
 useLayoutEffect(()=>{if(!size.w||!size.h)return;const key=[bounds.x,bounds.y,bounds.width,bounds.height].join(":");if(lastFit.current!==key){lastFit.current=key;fit();}},[size.w,size.h,bounds]);
 useEffect(()=>{const root=host.current?.closest(".wb-shell");if(!root)return;const observer=new MutationObserver(()=>setThemeEpoch(v=>v+1));observer.observe(root,{attributes:true,attributeFilter:["class","data-theme"]});return()=>observer.disconnect();},[]);
 useEffect(()=>{const el=host.current;if(!el)return;const wheel=(e:WheelEvent)=>{e.preventDefault();const r=el.getBoundingClientRect();zoom(Math.exp(-e.deltaY*.0015),e.clientX-r.left,e.clientY-r.top);};el.addEventListener("wheel",wheel,{passive:false});return()=>el.removeEventListener("wheel",wheel);},[size,minScale]);
 const view={x:-camera.x/camera.scale,y:-camera.y/camera.scale,width:size.w/camera.scale,height:size.h/camera.scale};
 const visible=useMemo(()=>nodes.filter(n=>intersects(n,view)),[nodes,view.x,view.y,view.width,view.height]);
 const detailed=camera.scale>=.52;
 useLayoutEffect(()=>{
  const canvas=surface.current,el=host.current;if(!canvas||!el||!size.w||!size.h)return;
  const frame=requestAnimationFrame(()=>{
   const dpr=Math.min(window.devicePixelRatio||1,2);
   canvas.width=Math.max(1,Math.round(size.w*dpr));canvas.height=Math.max(1,Math.round(size.h*dpr));
   const ctx=canvas.getContext("2d");if(!ctx)return;
   const css=getComputedStyle(el),color=(key:string,fallback:string)=>css.getPropertyValue(key).trim()||fallback;
   const border=color("--wb-border","#697386"),accent=color("--wb-accent","#6594fc"),fg=color("--wb-fg","#dce2ed"),muted=color("--wb-muted","#9098a5"),raised=color("--wb-raised","#20242a"),selection=color("--wb-selection","#304b78");
   ctx.setTransform(dpr*camera.scale,0,0,dpr*camera.scale,dpr*camera.x,dpr*camera.y);
   ctx.lineWidth=1.5/camera.scale;
   for(const {e,a,b} of topology.list){
    const highlighted=selected===a.id||selected===b.id;
    const ax=a.x+a.width,ay=a.y+a.height/2,bx=b.x,by=b.y+b.height/2, bend=Math.max(25,Math.abs(bx-ax)*.44);
    if(!intersects({x:Math.min(ax,bx)-bend,y:Math.min(ay,by)-16,width:Math.abs(bx-ax)+2*bend,height:Math.abs(by-ay)+32},view))continue;
    ctx.strokeStyle=highlighted?accent:border;ctx.globalAlpha=highlighted?1:.65;ctx.lineWidth=(highlighted?2.3:1.15)/camera.scale;
    ctx.setLineDash(e.relation==="contains"?[]:[6/camera.scale,4/camera.scale]);
    ctx.beginPath();ctx.moveTo(ax,ay);ctx.bezierCurveTo(ax+bend,ay,bx-bend,by,bx,by);ctx.stroke();ctx.setLineDash([]);
    if(camera.scale>=.25){const arrow=5/camera.scale;ctx.fillStyle=highlighted?accent:border;ctx.beginPath();ctx.moveTo(bx,by);ctx.lineTo(bx-arrow*2,by-arrow);ctx.lineTo(bx-arrow*2,by+arrow);ctx.closePath();ctx.fill();}
    if(highlighted&&camera.scale>=.65){ctx.globalAlpha=1;ctx.font="11px system-ui";ctx.fillStyle=fg;ctx.textAlign="center";ctx.fillText(e.relation,(ax+bx)/2,(ay+by)/2-7);ctx.textAlign="start";}
   }
   ctx.globalAlpha=1;
   if(!detailed)for(const n of visible){
    ctx.fillStyle=n.id===selected?selection:raised;ctx.strokeStyle=n.id===selected?accent:border;ctx.lineWidth=(n.id===selected?2:1)/camera.scale;
    ctx.fillRect(n.x,n.y,n.width,n.height);ctx.strokeRect(n.x,n.y,n.width,n.height);
    ctx.fillStyle=n.id===selected?accent:muted;ctx.fillRect(n.x,n.y,4,n.height);
    if(camera.scale>=.19){ctx.font="12px system-ui";ctx.fillStyle=muted;ctx.fillText(clippedLabel(ctx,n.kind,n.width-22),n.x+11,n.y+22);ctx.font="600 15px system-ui";ctx.fillStyle=fg;ctx.fillText(clippedLabel(ctx,n.name,n.width-22),n.x+11,n.y+48);}
   }
   const minimap=mini.current;if(minimap){const mw=minimap.clientWidth,mh=minimap.clientHeight;if(!mw||!mh)return;minimap.width=Math.round(mw*dpr);minimap.height=Math.round(mh*dpr);const m=minimap.getContext("2d");if(!m)return;const z=Math.min((mw-12)/bounds.width,(mh-12)/bounds.height),ox=(mw-bounds.width*z)/2-bounds.x*z,oy=(mh-bounds.height*z)/2-bounds.y*z;m.setTransform(dpr*z,0,0,dpr*z,dpr*ox,dpr*oy);m.fillStyle=muted;for(const n of nodes){m.fillStyle=n.id===selected?accent:muted;m.fillRect(n.x,n.y,n.width,n.height);}m.strokeStyle=accent;m.lineWidth=1.5/z;m.strokeRect(view.x,view.y,view.width,view.height);}
  });
  return()=>cancelAnimationFrame(frame);
 },[size,camera,topology,visible,selected,detailed,bounds,nodes,themeEpoch]);
 function local(e:PointerEvent<HTMLDivElement>){const r=e.currentTarget.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
 function down(e:PointerEvent<HTMLDivElement>){
  if(e.button!==0&&e.button!==1)return;
  if(e.button===0&&(e.target as HTMLElement).closest("button"))return;
  e.preventDefault();e.currentTarget.focus({preventScroll:true});const pt=local(e);
  drag.current={id:e.pointerId,x:pt.x,y:pt.y,camera,moved:false};e.currentTarget.setPointerCapture(e.pointerId);
 }
 function move(e:PointerEvent<HTMLDivElement>){const d=drag.current;if(!d||d.id!==e.pointerId)return;const pt=local(e),dx=pt.x-d.x,dy=pt.y-d.y;if(!d.moved&&Math.hypot(dx,dy)<3)return;d.moved=true;setMoving(true);setCamera({...d.camera,x:d.camera.x+dx,y:d.camera.y+dy});}
 function end(e:PointerEvent<HTMLDivElement>){const d=drag.current;if(!d||d.id!==e.pointerId)return;drag.current=null;setMoving(false);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);if(!d.moved&&e.button===0){const pt=local(e),x=(pt.x-camera.x)/camera.scale,y=(pt.y-camera.y)/camera.scale,n=nodes.find(n=>x>=n.x&&x<=n.x+n.width&&y>=n.y&&y<=n.y+n.height);onSelect(n?.id??null);}}
 function cancel(){drag.current=null;setMoving(false);}
 return <div className="ar-graph">
  <div className="ar-graph-controls"><ButtonGroup label="Architecture map navigation"><Button size="small" aria-label="Zoom out" onClick={()=>zoom(1/1.25)}>−</Button><span aria-live="off">{Math.round(camera.scale*100)}%</span><Button size="small" aria-label="Zoom in" onClick={()=>zoom(1.25)}>+</Button><Button size="small" onClick={fit}>Fit to view</Button></ButtonGroup></div>
  <div ref={host} className="ar-graph-viewport" role="region" aria-label="Architecture graph canvas" tabIndex={0} data-panning={moving||undefined}
   onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={cancel}
   onKeyDown={e=>{if(e.target!==e.currentTarget)return;const delta=40;if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();setCamera(c=>({...c,x:c.x+(e.key==="ArrowLeft"?delta:e.key==="ArrowRight"?-delta:0),y:c.y+(e.key==="ArrowUp"?delta:e.key==="ArrowDown"?-delta:0)}));}else if(e.key==="+"||e.key==="="||e.key==="-"){e.preventDefault();zoom(e.key==="-"?.8:1.25);}else if(e.key==="Home"){e.preventDefault();fit();}}}>
   <canvas ref={surface} className="ar-graph-edges" aria-hidden="true"/>
   {detailed&&visible.map(n=><div key={n.id} className="ar-graph-card" style={{left:camera.x+n.x*camera.scale,top:camera.y+n.y*camera.scale,width:n.width,height:n.height,transform:"scale("+camera.scale+")"}}>
     <GraphNodeCard label={n.name} kind={n.kind} selected={selected===n.id} state={{label:n.status,tone:n.status==="Implemented"?"success":n.status==="Retired"?"neutral":"info"}} ports={{input:topology.input.has(n.id),output:topology.output.has(n.id)}} onClick={()=>onSelect(n.id)} onDoubleClick={()=>onOpen(n.id)} aria-label={n.name+" · "+n.kind}/>
   </div>)}
   <canvas ref={mini} className="ar-graph-minimap" aria-hidden="true" onPointerDown={e=>{e.stopPropagation();e.preventDefault();const box=e.currentTarget.getBoundingClientRect(),mw=e.currentTarget.clientWidth,mh=e.currentTarget.clientHeight,z=Math.min((mw-12)/bounds.width,(mh-12)/bounds.height),ox=(mw-bounds.width*z)/2-bounds.x*z,oy=(mh-bounds.height*z)/2-bounds.y*z;if(z<=0)return;const x=(e.clientX-box.left-e.currentTarget.clientLeft-ox)/z,y=(e.clientY-box.top-e.currentTarget.clientTop-oy)/z;setCamera(c=>({...c,x:size.w/2-x*c.scale,y:size.h/2-y*c.scale}));}}/>
  </div>
 </div>;
}
