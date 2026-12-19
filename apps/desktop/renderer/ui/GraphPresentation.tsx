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



export type MapNode={id:string;name:string;kind:string;status:string;revision:string;x:number;y:number;width:number;height:number;manual?:boolean;collapsed?:boolean;hiddenCount?:number};
export type MapEdge={id:string;fromId:string;targetId:string;relation:string;revision:string;synthetic?:boolean;count?:number};
export type MapPosition={id:string;x:number;y:number};
type Camera={x:number;y:number;scale:number};
type Bounds={x:number;y:number;width:number;height:number};
type Point={x:number;y:number};
type EdgeGeometry={e:MapEdge;a:MapNode;b:MapNode;points:Point[];start:Point;c2:Point;end:Point;bounds:Bounds};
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
function rect(a:Point,b:Point):Bounds{return{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};}
// Orthogonal copper tracks. Keep the output on the right and input on the left.
// Automatic slots leave horizontal and vertical channels between rows and columns.
function edgeGeometry(e:MapEdge,a:MapNode,b:MapNode,lane:number,obstacles:ReturnType<typeof spatialIndex>|null):EdgeGeometry{
 const start={x:a.x+a.width,y:a.y+a.height/2},end={x:b.x,y:b.y+b.height/2};
 const track=Math.max(-12,Math.min(12,lane+(e.id.charCodeAt(0)%5-2)*3));
 const exit=start.x+28+track,entry=end.x-28+track;
 const direct=[start,{x:exit,y:start.y},{x:exit,y:end.y},end];
 const via=(y:number)=>[start,{x:exit,y:start.y},{x:exit,y},{x:entry,y},{x:entry,y:end.y},end];
 const side=b.y<a.y?-1:1;
 const options=[via(start.y+side*(a.height/2+20)+track),via(end.y-side*(b.height/2+20)+track),via(start.y-side*(a.height/2+20)+track),via(end.y+side*(b.height/2+20)+track)];
 if(end.x-start.x>=48&&end.x-start.x<150)options.unshift(direct);
 let points=options[0];
 if(obstacles){
  let best=Infinity;
  for(const path of options){
   let hits=0;
   for(let i=1;i<path.length;i++){
    const box=rect(path[i-1],path[i]);
    for(const n of obstacles(box))if(n!==a&&n!==b)hits++;
   }
   if(hits<best){best=hits;points=path;}
   if(!hits)break;
  }
 }
 const xs=points.map(p=>p.x),ys=points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
 return{e,a,b,start,c2:points[points.length-2],end,points,bounds:{x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y}};
}
function trace(ctx:CanvasRenderingContext2D,g:EdgeGeometry){
 ctx.moveTo(g.start.x,g.start.y);
 for(let i=1;i<g.points.length;i++)ctx.lineTo(g.points[i].x,g.points[i].y);
}
function midpoint(g:EdgeGeometry){
 const i=g.points.length/2,a=g.points[i-1],b=g.points[i];
 return{x:(a.x+b.x)/2,y:(a.y+b.y)/2};
}
function distanceToSegment(p:Point,a:Point,b:Point){const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);}
function fitWithin(n:Bounds,v:Bounds){return n.x>=v.x&&n.y>=v.y&&n.x+n.width<=v.x+v.width&&n.y+n.height<=v.y+v.height;}
/** Grid indexing is a renderer-only projection. Large views can visit the
 * source array directly instead of enumerating millions of empty cells. */
function spatialIndex(nodes:readonly MapNode[]){
 const cell=512,buckets=new Map<string,MapNode[]>();
 for(const n of nodes)for(let y=Math.floor(n.y/cell);y<=Math.floor((n.y+n.height)/cell);y++)for(let x=Math.floor(n.x/cell);x<=Math.floor((n.x+n.width)/cell);x++){
  const key=x+":"+y;const b=buckets.get(key);if(b)b.push(n);else buckets.set(key,[n]);
 }
 return(v:Bounds)=>{
  const x1=Math.floor(v.x/cell),x2=Math.floor((v.x+v.width)/cell),y1=Math.floor(v.y/cell),y2=Math.floor((v.y+v.height)/cell);
  if((x2-x1+1)*(y2-y1+1)>buckets.size*2)return nodes.filter(n=>intersects(n,v));
  const result=new Set<MapNode>();for(let y=y1;y<=y2;y++)for(let x=x1;x<=x2;x++)for(const n of buckets.get(x+":"+y)||[])if(intersects(n,v))result.add(n);
  return [...result];
 };
}
type Gesture={id:number;start:Point;camera:Camera;kind:"pan"|"move"|"box"|"select";node?:string;ids:string[];append:boolean;moved:boolean};
export type GraphViewBookmark={camera:Camera;key:string;bounds:string;w:number;h:number;autoFit:boolean};
type GraphProps={nodes:readonly MapNode[];edges:readonly MapEdge[];selectedIds:readonly string[];selectedEdgeId:string|null;onSelection:(ids:string[])=>void;onEdgeSelect:(id:string|null)=>void;onOpen:(id:string)=>void;onMove?:(positions:MapPosition[])=>void;onCreate?:(point:Point)=>void;busy?:boolean;snap?:boolean;viewKey?:string;viewBookmark?:{current:GraphViewBookmark|null}};
/** Workbench-derived card UI. Canvas handles edges and compact node glyphs;
 * all camera and drag previews are local. Only the completed move is saved. */
export function ArchitectureGraph({nodes,edges,selectedIds,selectedEdgeId,onSelection,onEdgeSelect,onOpen,onMove,onCreate,busy=false,snap=false,viewKey="",viewBookmark}:GraphProps){
 const host=useRef<HTMLDivElement>(null),surface=useRef<HTMLCanvasElement>(null),mini=useRef<HTMLCanvasElement>(null);
 const initialView=viewBookmark?.current;
 const [size,setSize]=useState({w:0,h:0}),[camera,setCamera]=useState<Camera>(()=>initialView?.camera??{x:0,y:0,scale:1}),[moving,setMoving]=useState(false),[themeEpoch,setThemeEpoch]=useState(0);
 const [preview,setPreview]=useState<{ids:string[];dx:number;dy:number}|null>(null),[marquee,setMarquee]=useState<Bounds|null>(null),[miniOverride,setMiniOverride]=useState<boolean|null>(null);
 const gesture=useRef<Gesture|null>(null),frame=useRef(0),autoFit=useRef(initialView?.autoFit??true);
 const overviewCache=useRef<{key:unknown;theme:string;bitmap:HTMLCanvasElement;bounds:Bounds}|null>(null),miniCache=useRef<{key:unknown;theme:string;bitmap:HTMLCanvasElement;w:number;h:number}|null>(null);
 const selected=useMemo(()=>new Set(selectedIds),[selectedIds]);
 const rendered=useMemo(()=>{if(!preview)return nodes;const ids=new Set(preview.ids);return nodes.map(n=>ids.has(n.id)?{...n,x:n.x+preview.dx,y:n.y+preview.dy}:n);},[nodes,preview]);
 const bounds=useMemo(()=>boundsOf(nodes),[nodes]),byId=useMemo(()=>new Map(rendered.map(n=>[n.id,n])),[rendered]);
 const query=useMemo(()=>spatialIndex(rendered),[rendered]);
 const layoutEdges=(byId:Map<string,MapNode>)=>{
  const pairs=new Map<string,MapEdge[]>();for(const e of edges){const key=e.fromId+":"+e.targetId;const pair=pairs.get(key);if(pair)pair.push(e);else pairs.set(key,[e]);}
  const list:EdgeGeometry[]=[],all=[...byId.values()];
  const obstacles=all.some(n=>n.manual)?spatialIndex(all):null;
  for(const pair of pairs.values())for(const [i,e] of pair.entries()){const a=byId.get(e.fromId),b=byId.get(e.targetId);if(a&&b)list.push(edgeGeometry(e,a,b,(i-(pair.length-1)/2)*7,obstacles));}
  return{list,input:new Set(list.map(v=>v.b.id)),output:new Set(list.map(v=>v.a.id))};
 };
 const baseById=useMemo(()=>new Map(nodes.map(n=>[n.id,n])),[nodes]);
 const baseTopology=useMemo(()=>layoutEdges(baseById),[edges,baseById]);
 const topology=useMemo(()=>preview?layoutEdges(byId):baseTopology,[preview,byId,baseTopology]);
 const minScale=Math.min(.06,fitCamera(bounds,size.w,size.h).scale/2);
 const showMini=miniOverride??(size.w>=610&&nodes.length>1);
 function fit(){if(size.w&&size.h){autoFit.current=true;setCamera(fitCamera(bounds,size.w,size.h));}}
 function zoom(factor:number,x=size.w/2,y=size.h/2){autoFit.current=false;setCamera(c=>{const scale=Math.max(minScale,Math.min(3,c.scale*factor));return{x:x-(x-c.x)*scale/c.scale,y:y-(y-c.y)*scale/c.scale,scale};});}
 useLayoutEffect(()=>{const el=host.current;if(!el)return;const measure=()=>setSize({w:el.clientWidth,h:el.clientHeight});measure();const observer=new ResizeObserver(measure);observer.observe(el);return()=>observer.disconnect();},[]);
 const lastFit=useRef<{key:string;bounds:string;w:number;h:number}|null>(initialView??null);
 useLayoutEffect(()=>{
  if(!size.w||!size.h)return;
  const prev=lastFit.current,b=[bounds.x,bounds.y,bounds.width,bounds.height].join(":");
  lastFit.current={key:viewKey,bounds:b,w:size.w,h:size.h};
  if(!prev||prev.key!==viewKey||autoFit.current&&(prev.bounds!==b||prev.w!==size.w||prev.h!==size.h)){fit();return;}
  if(prev.w!==size.w||prev.h!==size.h)setCamera(c=>({...c,x:c.x+(size.w-prev.w)/2,y:c.y+(size.h-prev.h)/2}));
 },[size.w,size.h,viewKey,bounds]);
 useLayoutEffect(()=>{if(viewBookmark&&lastFit.current)viewBookmark.current={...lastFit.current,camera,autoFit:autoFit.current};},[camera,viewKey,size.w,size.h,viewBookmark]);
 useEffect(()=>{const root=host.current?.closest(".wb-shell");if(!root)return;const observer=new MutationObserver(()=>setThemeEpoch(v=>v+1));observer.observe(root,{attributes:true,attributeFilter:["class","data-theme","data-wb-theme"]});return()=>observer.disconnect();},[]);
 useEffect(()=>{const el=host.current;if(!el)return;const wheel=(e:WheelEvent)=>{e.preventDefault();if(gesture.current)return;const r=el.getBoundingClientRect();zoom(Math.exp(-e.deltaY*.0015),e.clientX-r.left,e.clientY-r.top);};el.addEventListener("wheel",wheel,{passive:false});return()=>el.removeEventListener("wheel",wheel);},[size,minScale]);
 const view={x:-camera.x/camera.scale,y:-camera.y/camera.scale,width:size.w/camera.scale,height:size.h/camera.scale};
 const visible=useMemo(()=>query(view),[query,view.x,view.y,view.width,view.height]);
 const detailed=camera.scale>=.52;
 const visibleIds=useMemo(()=>new Set(visible.map(n=>n.id)),[visible]);
 const near=camera.scale>=.12&&nodes.length>=300;
 // A detail viewport is not a map of unrelated remote-to-remote crossings.
 // Keep all actual links incident to a visible endpoint (and an explicitly
 // selected link), with the entire topology still represented at overview.
 const relevantEdges=useMemo(()=>near?topology.list.filter(g=>visibleIds.has(g.a.id)||visibleIds.has(g.b.id)||g.e.id===selectedEdgeId):topology.list,[near,topology,visibleIds,selectedEdgeId]);
 useLayoutEffect(()=>{
  const canvas=surface.current,el=host.current;if(!canvas||!el||!size.w||!size.h)return;
  const token=requestAnimationFrame(()=>{
   const startTime=performance.now(),dpr=Math.min(window.devicePixelRatio||1,2),cw=Math.max(1,Math.round(size.w*dpr)),ch=Math.max(1,Math.round(size.h*dpr));
   if(canvas.width!==cw)canvas.width=cw;if(canvas.height!==ch)canvas.height=ch;
   const ctx=canvas.getContext("2d");if(!ctx)return;
   ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cw,ch);
   const css=getComputedStyle(el),color=(key:string,fallback:string)=>css.getPropertyValue(key).trim()||fallback;
   const border=color("--wb-border","#697386"),accent=color("--wb-accent","#6594fc"),fg=color("--wb-fg","#dce2ed"),muted=color("--wb-muted","#9098a5"),raised=color("--wb-raised","#20242a"),selection=color("--wb-selection","#304b78");
   ctx.setTransform(dpr*camera.scale,0,0,dpr*camera.scale,dpr*camera.x,dpr*camera.y);
   const padding=8/camera.scale,clip={x:view.x-padding,y:view.y-padding,width:view.width+2*padding,height:view.height+2*padding};
   const visibleEdges=relevantEdges.filter(g=>intersects(g.bounds,clip));
   const highlighted=(g:EdgeGeometry)=>g.e.id===selectedEdgeId||selected.has(g.a.id)||selected.has(g.b.id);
   // Keep routes identical across zoom levels. Defer labels and arrows.
   const coarse=camera.scale<.12,useAtlas=coarse&&nodes.length>=300;
   // At distant zoom cache the entire low-detail graph in a bounded raster.
   // Camera motion reprojects pixels instead of rasterizing tens of thousands
   // of long overlapping strokes. Selected/moving nodes and links stay live.
   if(useAtlas){
    const theme=[border,muted,raised].join("|"),old=overviewCache.current;
    if(!old||old.key!==baseTopology||old.theme!==theme){
     const bitmap=document.createElement("canvas"),ratio=Math.min(1,1536/Math.max(bounds.width,bounds.height));
     bitmap.width=Math.max(1,Math.ceil(bounds.width*ratio));bitmap.height=Math.max(1,Math.ceil(bounds.height*ratio));
     const b=bitmap.getContext("2d",{alpha:true,willReadFrequently:true});
     if(b){
      b.setTransform(ratio,0,0,ratio,-bounds.x*ratio,-bounds.y*ratio);
      for(const contains of [false,true]){
       b.beginPath();for(const line of baseTopology.list)if((line.e.relation==="contains")===contains){trace(b,line);}
       b.strokeStyle=border;b.lineWidth=(contains ? 0.85 : 0.5)/ratio;b.globalAlpha=contains ? 0.5 : 0.23;b.stroke();
      }
      b.globalAlpha=1;b.fillStyle=raised;b.strokeStyle=muted;b.lineWidth=.8/ratio;b.beginPath();for(const n of nodes)b.rect(n.x,n.y,n.width,n.height);b.fill();b.stroke();
      // Force one software rasterization at cache creation, not during pan.
      b.getImageData(0,0,1,1);
     }
     overviewCache.current={key:baseTopology,theme,bitmap,bounds};
    }
    const atlas=overviewCache.current!;
    ctx.drawImage(atlas.bitmap,atlas.bounds.x,atlas.bounds.y,atlas.bounds.width,atlas.bounds.height);
   }
   const groups:EdgeGeometry[][]=[[],[],[]];for(const g of visibleEdges){const active=highlighted(g);if(!useAtlas||active)groups[active?2:g.e.relation==="contains"?0:1].push(g);}
   for(const [i,group] of groups.entries()){
    if(!group.length)continue;
    ctx.strokeStyle=i===2?accent:border;ctx.globalAlpha=i===2?1:selected.size||selectedEdgeId?0.18:0.62;ctx.lineWidth=(i===2?2.3:1.05)/camera.scale;ctx.setLineDash([]);
    ctx.beginPath();for(const g of group){trace(ctx,g);}
    if(i===2){ctx.save();ctx.strokeStyle=color("--wb-canvas","#181b20");ctx.lineWidth=6/camera.scale;ctx.stroke();ctx.restore();}
    ctx.stroke();
   }
   ctx.setLineDash([]);ctx.globalAlpha=1;
   if(camera.scale>=.25)for(const g of visibleEdges){
    if(!visibleIds.has(g.b.id)&&!highlighted(g))continue;
    const active=highlighted(g),arrow=4/camera.scale,angle=Math.atan2(g.end.y-g.c2.y,g.end.x-g.c2.x),vx=Math.cos(angle),vy=Math.sin(angle),x=g.end.x,y=g.end.y;
    ctx.fillStyle=active?accent:border;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-vx*arrow*2-vy*arrow,y-vy*arrow*2+vx*arrow);ctx.lineTo(x-vx*arrow*2+vy*arrow,y-vy*arrow*2-vx*arrow);ctx.closePath();ctx.fill();
    if(active&&camera.scale>=.65){const mid=midpoint(g);ctx.font="11px system-ui";ctx.fillStyle=fg;ctx.textAlign="center";ctx.fillText(g.e.relation+(g.e.count?" ×"+g.e.count:""),mid.x,mid.y-7);ctx.textAlign="start";}
   }
   if(!detailed){
    // Fill each group in a single path at overview scale.
    for(const active of useAtlas?[true]:[false,true]){ctx.beginPath();for(const n of visible)if(selected.has(n.id)===active||useAtlas&&preview?.ids.includes(n.id))ctx.rect(n.x,n.y,n.width,n.height);ctx.fillStyle=active?selection:raised;ctx.strokeStyle=active?accent:border;ctx.lineWidth=(active?2:1)/camera.scale;ctx.fill();ctx.stroke();}
    if(camera.scale>=.19)for(const n of visible){
     ctx.fillStyle=selected.has(n.id)?accent:muted;ctx.fillRect(n.x,n.y,4,n.height);ctx.font="12px system-ui";ctx.fillStyle=muted;ctx.fillText(clippedLabel(ctx,n.kind,n.width-22),n.x+11,n.y+22);ctx.font="600 15px system-ui";ctx.fillStyle=fg;ctx.fillText(clippedLabel(ctx,n.name,n.width-22),n.x+11,n.y+48);
     if(n.hiddenCount){ctx.font="12px system-ui";ctx.fillStyle=muted;ctx.fillText("+"+n.hiddenCount+" hidden",n.x+11,n.y+70);}
    }
   }
   const minimap=mini.current;if(minimap){const mw=minimap.clientWidth,mh=minimap.clientHeight;if(mw>12&&mh>12){
    const w=Math.round(mw*dpr),h=Math.round(mh*dpr);if(minimap.width!==w)minimap.width=w;if(minimap.height!==h)minimap.height=h;
    const m=minimap.getContext("2d");if(m){m.setTransform(1,0,0,1,0,0);m.clearRect(0,0,w,h);const z=Math.min((mw-12)/bounds.width,(mh-12)/bounds.height),ox=(mw-bounds.width*z)/2-bounds.x*z,oy=(mh-bounds.height*z)/2-bounds.y*z;m.setTransform(dpr*z,0,0,dpr*z,dpr*ox,dpr*oy);
    const cache=miniCache.current;
    if(!cache||cache.key!==nodes||cache.theme!==muted||cache.w!==w||cache.h!==h){
     const bitmap=document.createElement("canvas");bitmap.width=w;bitmap.height=h;const b=bitmap.getContext("2d");
     if(b){b.setTransform(dpr*z,0,0,dpr*z,dpr*ox,dpr*oy);b.fillStyle=muted;b.beginPath();for(const n of nodes)b.rect(n.x,n.y,n.width,n.height);b.fill();}
     miniCache.current={key:nodes,theme:muted,bitmap,w,h};
    }
    m.setTransform(1,0,0,1,0,0);m.drawImage(miniCache.current!.bitmap,0,0);
    m.setTransform(dpr*z,0,0,dpr*z,dpr*ox,dpr*oy);
    m.fillStyle=accent;for(const id of selectedIds){const n=byId.get(id);if(n)m.fillRect(n.x,n.y,n.width,n.height);}
    m.strokeStyle=accent;m.lineWidth=1.5/z;m.strokeRect(view.x,view.y,view.width,view.height);}
   }}
   el.dataset.graphScale=String(camera.scale);
   el.dataset.graphRenderMs=(performance.now()-startTime).toFixed(3);
   el.dataset.graphPaintCount=String(++frame.current);el.dataset.graphVisibleNodes=String(visible.length);el.dataset.graphVisibleEdges=String(visibleEdges.length);
  });
  return()=>cancelAnimationFrame(token);
 },[size,camera,topology,visible,selected,selectedEdgeId,detailed,bounds,rendered,themeEpoch,baseTopology,nodes,showMini,relevantEdges,visibleIds]);
 function local(e:PointerEvent<HTMLDivElement>){const r=e.currentTarget.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}
 function world(p:Point,c=camera){return{x:(p.x-c.x)/c.scale,y:(p.y-c.y)/c.scale};}
 function nodeAt(pt:Point){const p=world(pt);return query({x:p.x,y:p.y,width:0,height:0}).at(-1);}
 function edgeAt(pt:Point){
  if(camera.scale<.12)return null;
  const p=world(pt),tolerance=7/camera.scale;let best=tolerance,id:string|null=null;
  for(const g of relevantEdges){if(g.e.synthetic||!intersects(g.bounds,{x:p.x-tolerance,y:p.y-tolerance,width:tolerance*2,height:tolerance*2}))continue;
   let a=g.start;for(let i=1;i<g.points.length;i++){const b=g.points[i],d=distanceToSegment(p,a,b);if(d<best){best=d;id=g.e.id;}a=b;}
  }return id;
 }
 function choose(id:string|null,append=false){
  onEdgeSelect(null);if(!id){if(!append)onSelection([]);return;}
  onSelection(append?(selected.has(id)?selectedIds.filter(v=>v!==id):[...selectedIds,id]):[id]);
 }
 function moveDelta(ids:string[],dx:number,dy:number,anchor?:string){
  const n=nodes.find(n=>n.id===(anchor||ids[0]));
  if(snap&&n){dx=Math.round((n.x+dx)/16)*16-n.x;dy=Math.round((n.y+dy)/16)*16-n.y;}
  return{dx:Math.round(dx),dy:Math.round(dy)};
 }
 function movePositions(ids:string[],dx:number,dy:number,anchor?:string){
  const wanted=new Set(ids),d=moveDelta(ids,dx,dy,anchor);return nodes.filter(n=>wanted.has(n.id)).map(n=>({id:n.id,x:n.x+d.dx,y:n.y+d.dy}));
 }
 function down(e:PointerEvent<HTMLDivElement>){
  if(gesture.current||e.button!==0&&e.button!==1)return;
  const pt=local(e),n=e.button===0?nodeAt(pt):undefined,append=e.shiftKey||e.ctrlKey||e.metaKey;
  if(e.button===0&&busy&&n)return;
  const ids=n?(selected.has(n.id)&&!append?[...selectedIds]:[n.id]):[];
  const kind=e.button===1?"pan":n?(append||!onMove?"select":"move"):e.shiftKey?"box":"pan";
  e.preventDefault();e.currentTarget.focus({preventScroll:true});
  gesture.current={id:e.pointerId,start:pt,camera,kind,node:n?.id,ids,append,moved:false};e.currentTarget.setPointerCapture(e.pointerId);
 }
 function move(e:PointerEvent<HTMLDivElement>){const d=gesture.current;if(!d||d.id!==e.pointerId)return;const pt=local(e),dx=pt.x-d.start.x,dy=pt.y-d.start.y;if(!d.moved&&Math.hypot(dx,dy)<3)return;d.moved=true;
  if(d.kind==="pan"){autoFit.current=false;setMoving(true);setCamera({...d.camera,x:d.camera.x+dx,y:d.camera.y+dy});}
  else if(d.kind==="move"){autoFit.current=false;setMoving(true);setPreview({ids:d.ids,...moveDelta(d.ids,dx/d.camera.scale,dy/d.camera.scale,d.node)});}
  else if(d.kind==="box")setMarquee(rect(d.start,pt));
 }
 function end(e:PointerEvent<HTMLDivElement>){
  const d=gesture.current;if(!d||d.id!==e.pointerId)return;gesture.current=null;const pt=local(e);setMoving(false);setPreview(null);setMarquee(null);
  if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  if(d.moved){
   if(d.kind==="move"){onEdgeSelect(null);onSelection(d.ids);onMove?.(movePositions(d.ids,(pt.x-d.start.x)/d.camera.scale,(pt.y-d.start.y)/d.camera.scale,d.node));}
   else if(d.kind==="box"){const box=rect(world(d.start,d.camera),world(pt,d.camera)),ids=query(box).map(n=>n.id);onEdgeSelect(null);onSelection([...new Set(d.append?[...selectedIds,...ids]:ids)]);}
   return;
  }
  if(e.button!==0)return;
  if(d.node)choose(d.node,d.append);
  else{const id=edgeAt(pt);if(id){onSelection([]);onEdgeSelect(id);}else choose(null,d.append);}
 }
 function cancel(){gesture.current=null;setMoving(false);setPreview(null);setMarquee(null);}
 function reveal(n:MapNode){if(fitWithin(n,view))return;autoFit.current=false;setCamera(c=>({...c,x:size.w/2-(n.x+n.width/2)*c.scale,y:size.h/2-(n.y+n.height/2)*c.scale}));}
 return <div className="ar-graph">
  <div className="ar-graph-controls"><ButtonGroup label="Architecture map navigation"><Button size="small" presentation="icon" aria-label="Zoom out" icon="minus" onClick={()=>zoom(1/1.25)}>{null}</Button><span aria-live="off">{Math.round(camera.scale*100)}%</span><Button size="small" presentation="icon" aria-label="Zoom in" icon="add" onClick={()=>zoom(1.25)}>{null}</Button><Button icon="fit" presentation="icon" aria-label="Fit to view" size="small" onClick={fit}/>{onCreate&&<Button size="medium" aria-label="New map node" title="New map node" presentation="icon" disabled={busy} onClick={()=>{const point=world({x:size.w/2,y:size.h/2});onCreate({x:Math.round(point.x-112),y:Math.round(point.y-43)});}}><Icon name="add"/></Button>}<Button size="medium" presentation="icon" aria-label={showMini?"Hide minimap":"Show minimap"} title={showMini?"Hide minimap":"Show minimap"} aria-pressed={showMini} onClick={()=>setMiniOverride(!showMini)}><Icon name="map"/></Button></ButtonGroup></div>
  <div ref={host} className="ar-graph-viewport" role="region" aria-label="Architecture graph canvas" tabIndex={0} data-panning={moving||undefined}
   onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={cancel} onLostPointerCapture={cancel}
   onDoubleClick={e=>{if(busy||e.shiftKey||e.ctrlKey||e.metaKey)return;const box=e.currentTarget.getBoundingClientRect(),n=nodeAt({x:e.clientX-box.left,y:e.clientY-box.top});if(n)onOpen(n.id);}}
   onContextMenu={e=>{if(!onCreate)return;e.preventDefault();if(busy)return;const box=e.currentTarget.getBoundingClientRect(),pt={x:e.clientX-box.left,y:e.clientY-box.top};if(nodeAt(pt))return;const p=world(pt);onCreate({x:Math.round(p.x),y:Math.round(p.y)});}}
   onKeyDown={e=>{if(e.target!==e.currentTarget)return;const delta=40;if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();autoFit.current=false;setCamera(c=>({...c,x:c.x+(e.key==="ArrowLeft"?delta:e.key==="ArrowRight"?-delta:0),y:c.y+(e.key==="ArrowUp"?delta:e.key==="ArrowDown"?-delta:0)}));}else if(e.key==="+"||e.key==="="||e.key==="-"){e.preventDefault();zoom(e.key==="-" ? 0.8 : 1.25);}else if(e.key==="Home"){e.preventDefault();fit();}else if(e.key==="Escape"){choose(null);}}}>
   <canvas ref={surface} className="ar-graph-edges" aria-hidden="true"/>
   {detailed&&visible.map(n=><div key={n.id} className="ar-graph-card" style={{left:camera.x+n.x*camera.scale,top:camera.y+n.y*camera.scale,width:n.width,height:n.height,transform:"scale("+camera.scale+")"}}>
     <GraphNodeCard label={n.name} kind={n.kind} selected={selected.has(n.id)} state={{label:n.hiddenCount?"+"+n.hiddenCount+" hidden":n.status,tone:n.status==="Implemented"?"success":n.status==="Retired"?"neutral":"info"}} ports={{input:topology.input.has(n.id),output:topology.output.has(n.id)}} onClick={e=>{if(e.detail===0)choose(n.id,e.shiftKey||e.ctrlKey||e.metaKey);}} onFocus={e=>{if(e.currentTarget.matches(":focus-visible"))reveal(n);}} onKeyDown={e=>{if(e.key==="Enter"&&e.ctrlKey){e.preventDefault();onOpen(n.id);}else if(onMove&&!busy&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();const step=snap?16:8,ids=selected.has(n.id)?[...selectedIds]:[n.id];onSelection(ids);onMove(movePositions(ids,e.key==="ArrowLeft"?-step:e.key==="ArrowRight"?step:0,e.key==="ArrowUp"?-step:e.key==="ArrowDown"?step:0));}}} aria-label={n.name+" · "+n.kind+(n.hiddenCount?" · "+n.hiddenCount+" hidden":"")}/>
   </div>)}
   {marquee&&<div className="ar-graph-marquee" style={{left:marquee.x,top:marquee.y,width:marquee.width,height:marquee.height}}/>}
   {showMini&&<canvas ref={mini} className="ar-graph-minimap" aria-hidden="true" onPointerDown={e=>{e.stopPropagation();e.preventDefault();const box=e.currentTarget.getBoundingClientRect(),mw=e.currentTarget.clientWidth,mh=e.currentTarget.clientHeight,z=Math.min((mw-12)/bounds.width,(mh-12)/bounds.height),ox=(mw-bounds.width*z)/2-bounds.x*z,oy=(mh-bounds.height*z)/2-bounds.y*z;if(z<=0)return;autoFit.current=false;const x=(e.clientX-box.left-e.currentTarget.clientLeft-ox)/z,y=(e.clientY-box.top-e.currentTarget.clientTop-oy)/z;setCamera(c=>({...c,x:size.w/2-x*c.scale,y:size.h/2-y*c.scale}));}}/>}
  </div>
 </div>;
}
