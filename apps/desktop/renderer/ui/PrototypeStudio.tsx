// Shared visual editor and player for bounded, declarative prototype documents.
// This is a simulation: no imported code, network requests or executable markup.
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode,type PointerEvent as ReactPointerEvent,type CSSProperties} from "react";
import {Button,ToggleButton,type ButtonVariant,type ButtonSize} from "./Buttons.js";
import {Icon,IconButton,icons,type IconName} from "./Icon.js";
import {FieldInput,FieldLabel,FieldSelect,FieldOption,FieldTextArea,FieldGroup,NavButton,RecordTitleInput,Text} from "./Structure.js";
import {AccordionSection,ListRow,Divider} from "./Collections.js";
import {Checkbox,Switch,TextField,TextArea,Dropdown,NumberField,ReadOnlyValue,RadioGroup} from "./Controls.js";
import {PasswordField,FieldCounter} from "./FieldExtras.js";
import {StatusBadge,Tag,ProgressBar,DataTable} from "./DataDisplay.js";
import type {DataRow,DataColumn} from "./data-model.js";
import {LoadingBadge,LoadingState,ModalWindow} from "./Feedback.js";
import {Panel,SelectableCard} from "./Surfaces.js";
import {RecordToolbar,CollectionHeader} from "./Workspace.js";

export type StudioRect={x:number;y:number;width:number;height:number};
export type StudioAppearance={background?:string;color?:string;fontSize?:number;radius?:number;borderColor?:string;borderWidth?:number;fontWeight?:number;align?:"left"|"center"|"right"};
export type StudioNode={id:string;kind:string;label:string;value:string;variant:ButtonVariant;state:string;screen?:string;targetScreen?:string;rect?:StudioRect;appearance?:StudioAppearance;group?:string;componentKey?:string;componentRevision?:string;visual?:"text"|"box"|"button"|"input"|"checkbox"|"select"|"icon";icon?:string;size?:ButtonSize;presentation?:"standard"|"icon";textRole?:"span"|"p"|"h1"|"h2"|"h3"|"small"|"code"};
export type StudioFrame={name:string;width:number;height:number;background:string};
export type StudioDocument={frames?:StudioFrame[];nodes:StudioNode[];initialScreen?:string};
export type StudioCatalogueItem={key:string;name:string;revision:string;kind:string;sample?:StudioNode;available?:boolean};
export const studioKinds=["Heading","Text","Button","Input","Checkbox","Accordion","Frame","Card","Sidebar","Navigation","Table","Modal"];

// An explicit mapping replaces heuristic name-to-placeholder conversion.
const nativeKinds:Record<string,string>={"component.button":"Button","component.nav-button":"Button","component.toggle-button":"Button","component.icon-button":"Button","component.list-row":"Button","component.field-input":"Input","component.field-label":"Input","component.field-select":"Input","component.field-option":"Input","component.field-text-area":"Input","component.text-field":"Input","component.text-area":"Input","component.dropdown":"Input","component.number-field":"Input","component.password-field":"Input","component.record-title-input":"Input","component.checkbox":"Checkbox","component.switch":"Checkbox","component.radio-group":"Checkbox","component.accordion":"Accordion","component.text":"Text","component.tag":"Text","component.status-badge":"Text","component.progress-bar":"Text","component.read-only-value":"Text","component.field-counter":"Text","component.loading-badge":"Text","component.loading-state":"Text","component.divider":"Text","component.panel":"Card","component.selectable-card":"Card","component.record-toolbar":"Frame","component.collection-header":"Frame","component.data-table":"Table","component.modal":"Modal"};
export function studioNativeKind(key:string):string|null{return Object.hasOwn(nativeKinds,key)?nativeKinds[key]:null;}
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,Math.round(v)));
const color=(v:string|undefined)=>v&&/^#[0-9a-f]{6}$/i.test(v)?v:undefined;
const blankFrame=(name:string,width=1440,height=900):StudioFrame=>({name,width,height,background:""});
const nodeScreen=(n:StudioNode)=>n.screen||"Main";
export function studioFrames(value:StudioDocument):StudioFrame[]{
 if(value.frames?.length)return value.frames;
 const names=[...new Set(value.nodes.map(nodeScreen))];
 return (names.length?names:["Main"]).map(name=>blankFrame(name,1440,Math.max(900,100+value.nodes.filter(n=>nodeScreen(n)===name).length*62)));
}
function defaultRect(n:StudioNode,i:number,frame:StudioFrame):StudioRect{
 const width=n.kind==="Heading"||n.kind==="Text"?Math.min(480,frame.width-32):n.kind==="Table"?Math.min(560,frame.width-32):n.kind==="Sidebar"?180:n.kind==="Frame"||n.kind==="Card"||n.kind==="Modal"?Math.min(340,frame.width-32):Math.min(220,frame.width-32);
 const height=n.componentKey==="component.data-table"?180:n.componentKey==="component.modal"?64:n.componentKey==="component.field-text-area"||n.componentKey==="component.text-area"?120:n.kind==="Input"?72:["Frame","Card","Sidebar","Modal","Table"].includes(n.kind)?160:n.kind==="Accordion"?90:48;
 return {x:16,y:Math.min(24+i*62,frame.height-height),width,height};
}
function fitRect(rect:StudioRect,frame:StudioFrame):StudioRect{
 const width=clamp(rect.width,1,frame.width),height=clamp(rect.height,1,frame.height);
 return {width,height,x:clamp(rect.x,0,frame.width-width),y:clamp(rect.y,0,frame.height-height)};
}
export function normalizeStudio(value:StudioDocument):StudioDocument{
 const frames=studioFrames(value),byName=new Map(frames.map(f=>[f.name,f])),counts=new Map<string,number>();
 return {frames,initialScreen:frames.some(f=>f.name===value.initialScreen)?value.initialScreen:frames[0].name,nodes:value.nodes.map(n=>{
  const frame=byName.get(nodeScreen(n))||frames[0],index=counts.get(frame.name)||0;counts.set(frame.name,index+1);
  return {...n,screen:frame.name,rect:fitRect(n.rect||defaultRect(n,index,frame),frame)};
 })};
}
// The catalogue and studio use this exact native Button instance factory.
export function StudioNativeButton({label,variant,size,icon,presentation,state,onAction}:{label:string;variant:ButtonVariant;size?:ButtonSize;icon?:string;presentation?:"standard"|"icon";state:string;onAction:()=>void}){
 const glyph=icon&&Object.hasOwn(icons,icon)?icon as IconName:undefined;
 return <Button variant={variant} size={size} icon={glyph} presentation={presentation} aria-label={presentation==="icon"?label:undefined} disabled={state==="Disabled"} loading={state==="Loading"} onClick={onAction}>{presentation==="icon"?null:label}</Button>;
}
function StudioNodeContent({node:n,onAction}:{node:StudioNode;onAction:(label:string,target?:string)=>void}){
 const [value,setValue]=useState(n.value),[checked,setChecked]=useState(n.value==="true"),[open,setOpen]=useState(false);
 const items=n.value.split("\n").filter(Boolean);
 const disabled=n.state==="Disabled";
 const key=n.componentKey||"",action=()=>onAction(n.label,n.targetScreen);
 const icon=n.icon&&Object.hasOwn(icons,n.icon)?n.icon as IconName:undefined;
 const choices=(items.length?items:["Option A","Option B","Option C"]).map((label,i)=>({label,value:String(i)}));
 const [choice,setChoice]=useState(choices[0].value);
 if(n.visual){const glyph=n.icon&&Object.hasOwn(icons,n.icon)?<Icon name={n.icon as IconName}/>:null;const text=n.value;
  if(n.visual==="box")return null;
  if(n.visual==="icon")return glyph;
  if(n.visual==="button")return <Button className="studio-observed-control" aria-label={n.label} disabled={disabled} onClick={()=>onAction(n.label,n.targetScreen)}>{glyph}{text}</Button>;
  if(n.visual==="input")return <FieldInput className="studio-observed-control" aria-label={n.label} disabled={disabled} value={value} onChange={e=>setValue(e.target.value)}/>;
  if(n.visual==="select")return <FieldSelect className="studio-observed-control" aria-label={n.label} disabled={disabled}><FieldOption value={text}>{text}</FieldOption></FieldSelect>;
  if(n.visual==="checkbox")return <Checkbox label={n.label} checked={checked} disabled={disabled} onChange={setChecked}/>;
  return <Text className="studio-observed-text">{text}</Text>;
 }
 if(studioNativeKind(key)){
  let control:ReactNode;
  switch(key){
  case "component.button":control=<StudioNativeButton label={n.label} variant={n.variant} size={n.size} icon={n.icon} presentation={n.presentation} state={n.state} onAction={action}/>;break;
  case "component.nav-button":control=<NavButton active={checked} disabled={disabled} onClick={()=>{setChecked(true);action();}}>{icon&&<Icon name={icon}/>} {n.label}</NavButton>;break;
  case "component.toggle-button":control=<ToggleButton pressed={checked} onToggle={v=>{setChecked(v);action();}} disabled={disabled} variant={n.variant}>{n.label}</ToggleButton>;break;
  case "component.icon-button":control=<IconButton name={icon||"add"} label={n.label} disabled={disabled} onClick={action}/>;break;
  case "component.list-row":control=<ListRow label={n.label} detail={n.value} selected={checked} disabled={disabled} onClick={()=>{setChecked(true);action();}}/>;break;
  case "component.field-input":case "component.field-label":control=<FieldLabel>{n.label}<FieldInput value={value} disabled={disabled} onChange={e=>setValue(e.target.value)}/></FieldLabel>;break;
  case "component.field-select":case "component.field-option":control=<FieldLabel>{n.label}<FieldSelect aria-label={n.label} disabled={disabled} value={choice} onChange={e=>setChoice(e.target.value)}>{choices.map(o=><FieldOption key={o.value} value={o.value}>{o.label}</FieldOption>)}</FieldSelect></FieldLabel>;break;
  case "component.field-text-area":control=<FieldLabel>{n.label}<FieldTextArea value={value} disabled={disabled} onChange={e=>setValue(e.target.value)} rows={3}/></FieldLabel>;break;
  case "component.text-field":control=<TextField label={n.label} value={value} onChange={setValue} disabled={disabled}/>;break;
  case "component.text-area":control=<TextArea label={n.label} value={value} onChange={setValue} disabled={disabled}/>;break;
  case "component.dropdown":control=<Dropdown label={n.label} value={choice} options={choices} onChange={setChoice} disabled={disabled}/>;break;
  case "component.number-field":control=<NumberField label={n.label} value={value||"0"} onChange={setValue} min={-1000000} max={1000000}/>;break;
  case "component.password-field":control=<PasswordField label={n.label} value={value} onChange={setValue} disabled={disabled} autoComplete="off"/>;break;
  case "component.record-title-input":control=<RecordTitleInput label={n.label} value={value} onChange={setValue} maxLength={512}/>;break;
  case "component.checkbox":control=<Checkbox label={n.label} checked={checked} onChange={setChecked} disabled={disabled}/>;break;
  case "component.switch":control=<Switch label={n.label} checked={checked} onChange={setChecked}/>;break;
  case "component.radio-group":control=<RadioGroup label={n.label} options={choices.map(o=>o.label)} value={choices.find(o=>o.value===choice)?.label||choices[0].label} onChange={v=>setChoice(choices.find(o=>o.label===v)?.value||"0")}/>;break;
  case "component.accordion":control=<AccordionSection label={n.label}><p>{n.value}</p></AccordionSection>;break;
  case "component.text":control=<Text as={n.textRole||"p"}>{n.label}</Text>;break;
  case "component.tag":control=<Tag>{n.label}</Tag>;break;
  case "component.status-badge":control=<StatusBadge label={n.label} tone={n.state==="Loading"?"running":disabled?"neutral":"info"}/>;break;
  case "component.progress-bar":control=<ProgressBar label={n.label} value={Math.max(0,Math.min(100,Number(n.value)||0))}/>;break;
  case "component.read-only-value":control=<ReadOnlyValue label={n.label} value={n.value}/>;break;
  case "component.field-counter":control=<FieldCounter count={n.value.length} label={n.label}/>;break;
  case "component.loading-badge":control=<LoadingBadge label={n.label}/>;break;
  case "component.loading-state":control=<LoadingState label={n.label}/>;break;
  case "component.divider":control=<Divider/>;break;
  case "component.panel":control=<Panel title={n.label}>{n.value}</Panel>;break;
  case "component.selectable-card":control=<SelectableCard title={n.label} selected={checked} onSelect={()=>{setChecked(v=>!v);action();}}>{n.value}</SelectableCard>;break;
  case "component.record-toolbar":control=<RecordToolbar label={n.label}><Button variant={n.variant} onClick={action}>Save</Button></RecordToolbar>;break;
  case "component.collection-header":control=<CollectionHeader label={n.label} addLabel="Add" onAdd={action} disabled={disabled}/>;break;
  case "component.data-table":{const data=items.map(line=>line.split("|").map(v=>v.trim()));const headings=data.shift()||["Name","Status"];const keys:DataColumn["id"][]=["name","status","category","reference","progress","updated"];const columns:DataColumn[]=headings.slice(0,keys.length).map((label,i)=>({id:keys[i],label,display:(row:DataRow)=>data[Number(row.id.slice(1))]?.[i]||""}));const rows:DataRow[]=data.map((cells,i)=>({id:"r"+i,name:cells[0]||"",status:cells[1]||"",category:"",reference:"",progress:0,updated:0}));control=<DataTable columns={columns} rows={rows}/>;break;}
  case "component.modal":control=<><Button variant={n.variant} disabled={disabled} onClick={()=>setOpen(true)}>{n.label}</Button><ModalWindow open={open} title={n.label} onClose={()=>setOpen(false)} footer={<Button variant="primary" onClick={()=>{setOpen(false);action();}}>Apply</Button>}><Text as="p">{n.value}</Text></ModalWindow></>;break;
  }
  return <div className="studio-native-binding" data-native-binding={key}>{control}</div>;
 }
 if(key)return <Text role="status">Unavailable native instance: {key}</Text>;
 if(n.kind==="Button")return <Button variant={n.variant} disabled={disabled} loading={n.state==="Loading"} onClick={()=>onAction(n.label,n.targetScreen)}>{n.label}</Button>;
 if(n.kind==="Heading")return <h2>{n.label}</h2>;
 if(n.kind==="Text")return <p>{n.label}</p>;
 if(n.kind==="Input")return <FieldLabel>{n.label}<FieldInput value={value} disabled={disabled} onChange={e=>setValue(e.target.value)}/></FieldLabel>;
 if(n.kind==="Checkbox")return <FieldLabel><FieldInput type="checkbox" checked={checked} disabled={disabled} onChange={e=>setChecked(e.target.checked)}/>{n.label}</FieldLabel>;
 if(n.kind==="Accordion")return <AccordionSection label={n.label}><p>{n.value}</p></AccordionSection>;
 if(n.kind==="Navigation"||n.kind==="Sidebar")return <div className={"studio-structure studio-"+n.kind.toLowerCase()}><strong>{n.label}</strong>{items.map((item,i)=><Button key={i} size="small" variant="secondary" disabled={disabled} onClick={()=>onAction(item,i===0?n.targetScreen:undefined)}>{item}</Button>)}</div>;
 if(n.kind==="Table")return <div className="studio-structure"><strong>{n.label}</strong><table><tbody>{items.map((row,i)=><tr key={i}>{row.split("|").map((cell,j)=>i===0?<th key={j}>{cell.trim()}</th>:<td key={j}>{cell.trim()}</td>)}</tr>)}</tbody></table></div>;
 if(n.kind==="Frame")return <div className="studio-structure">{n.label}</div>;
 return <div className="studio-structure"><strong>{n.label}</strong><p>{n.value}</p>{n.kind==="Modal"&&<Button size="small" onClick={()=>onAction(n.label,n.targetScreen)}>Continue</Button>}</div>;
}
function frameTheme(theme:string):"light"|"dark"|"current"{return theme==="Light"?"light":theme==="Dark"?"dark":"current";}
type Transform={id:string;rect:StudioRect};
function StudioStage({frame,nodes,theme,selected=[],zoom=0,edit=false,onSelect,onTransform,onAction}:{frame:StudioFrame;nodes:StudioNode[];theme:string;selected?:string[];zoom?:number;edit?:boolean;onSelect?:(id:string,multi:boolean)=>void;onTransform?:(moves:Transform[])=>void;onAction?:(label:string,target?:string)=>void}){
 const host=useRef<HTMLDivElement>(null),[size,setSize]=useState({width:800,height:540}),[moving,setMoving]=useState<Transform[]>([]);
 const drag=useRef<{pointer:number;startX:number;startY:number;scale:number;rects:Transform[];resize:boolean;limits:{x0:number;x1:number;y0:number;y1:number}}|null>(null);
 useLayoutEffect(()=>{const el=host.current;if(!el)return;const update=()=>setSize({width:el.clientWidth,height:el.clientHeight});const observer=new ResizeObserver(update);observer.observe(el);update();return()=>observer.disconnect();},[]);
 const scale=zoom||Math.max(Number.EPSILON,Math.min(1,(size.width-24)/frame.width,(size.height-24)/frame.height));
 const local=nodes.filter(n=>nodeScreen(n)===frame.name);
 function begin(e:ReactPointerEvent<HTMLButtonElement>,n:StudioNode,resize:boolean){
  if(e.button!==0)return;e.preventDefault();e.stopPropagation();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);
  const multi=e.ctrlKey||e.metaKey||e.shiftKey;
  onSelect?.(n.id,multi);
  if(multi)return;
  const ids=resize?[n.id]:selected.includes(n.id)?selected:n.group?local.filter(x=>x.group===n.group).map(x=>x.id):[n.id];
  const rects=local.filter(x=>ids.includes(x.id)).map(x=>({id:x.id,rect:x.rect||defaultRect(x,local.indexOf(x),frame)}));
  const minX=Math.min(...rects.map(v=>v.rect.x)),minY=Math.min(...rects.map(v=>v.rect.y)),maxX=Math.max(...rects.map(v=>v.rect.x+v.rect.width)),maxY=Math.max(...rects.map(v=>v.rect.y+v.rect.height));
  drag.current={pointer:e.pointerId,startX:e.clientX,startY:e.clientY,scale,rects,resize,limits:{x0:-minX,x1:frame.width-maxX,y0:-minY,y1:frame.height-maxY}};
 }
 function calculate(e:ReactPointerEvent<HTMLButtonElement>){
  const d=drag.current;if(!d||d.pointer!==e.pointerId)return [];
  const dx=(e.clientX-d.startX)/d.scale,dy=(e.clientY-d.startY)/d.scale;
  return d.rects.map(({id,rect})=>({id,rect:d.resize?fitRect({...rect,width:clamp(rect.width+dx,16,frame.width-rect.x),height:clamp(rect.height+dy,16,frame.height-rect.y)},frame):{...rect,x:rect.x+clamp(dx,d.limits.x0,d.limits.x1),y:rect.y+clamp(dy,d.limits.y0,d.limits.y1)}}));
 }
 function move(e:ReactPointerEvent<HTMLButtonElement>){if(drag.current?.pointer===e.pointerId)setMoving(calculate(e));}
 function finish(e:ReactPointerEvent<HTMLButtonElement>,commit:boolean){
  if(drag.current?.pointer!==e.pointerId)return;const changes=calculate(e);drag.current=null;setMoving([]);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);if(commit&&changes.length)onTransform?.(changes);
 }
 // One interactive canvas target per element. The corner of the selected
 // element performs resize; the rest performs move. Screen-space geometry
 // preserves a usable hot zone even when the frame is scaled to fit.
 function resizeCorner(e:ReactPointerEvent<HTMLButtonElement>,active:boolean){
  if(!active)return false;
  const b=e.currentTarget.getBoundingClientRect();
  return e.clientX>=b.right-Math.min(24,b.width/3)&&e.clientY>=b.bottom-Math.min(24,b.height/2);
 }
 const handlers={onPointerMove:move,onPointerUp:(e:ReactPointerEvent<HTMLButtonElement>)=>finish(e,true),onPointerCancel:(e:ReactPointerEvent<HTMLButtonElement>)=>finish(e,false),onLostPointerCapture:(e:ReactPointerEvent<HTMLButtonElement>)=>finish(e,false)};
 return <div className="studio-stage-scroll" ref={host} data-edit={edit}>
  <div className="studio-stage-size" style={{width:frame.width*scale,height:frame.height*scale}}>
   <div className="studio-frame" data-preview-theme={frameTheme(theme)} aria-label={"Prototype screen "+frame.name} style={{width:frame.width,height:frame.height,transform:"scale("+scale+")",backgroundColor:color(frame.background)}}>
    {local.map((n,i)=>{const rect=moving.find(m=>m.id===n.id)?.rect||n.rect||defaultRect(n,i,frame);const native=!!n.componentKey&&!n.visual, a=native?{}:n.appearance||{},active=selected.includes(n.id);
     const style:CSSProperties={left:rect.x,top:rect.y,width:rect.width,height:rect.height,zIndex:i+1,backgroundColor:color(a.background),color:color(a.color),fontSize:a.fontSize,borderRadius:a.radius,borderColor:color(a.borderColor),borderWidth:a.borderWidth,borderStyle:a.borderWidth?"solid":undefined,fontWeight:a.fontWeight,textAlign:a.align};
     return <div key={n.id} data-node-id={n.id} data-kind={n.kind} data-visual={n.visual} data-native-instance={native||undefined} data-selected={active} className="studio-node" style={style}>
      <div className="studio-node-content" inert={edit}><StudioNodeContent key={n.id+":"+n.kind+":"+n.value+":"+n.icon+":"+n.size+":"+n.presentation+":"+n.textRole} node={n} onAction={(label,target)=>onAction?.(label,target)}/></div>
      {edit&&<button type="button" className="studio-node-select" aria-label={"Select "+n.label} aria-description="Drag to move; drag the bottom-right corner to resize. Arrow keys move; Alt plus arrow keys resize." aria-pressed={active}
       onPointerDown={e=>{const resize=resizeCorner(e,active);e.currentTarget.style.cursor=resize?"nwse-resize":"move";begin(e,n,resize);}}
       {...handlers} onPointerMove={e=>{move(e);if(!drag.current)e.currentTarget.style.cursor=resizeCorner(e,active)?"nwse-resize":"move";}}
       onPointerLeave={e=>{if(!drag.current)e.currentTarget.style.removeProperty("cursor");}}
       onClick={e=>{if(e.detail===0)onSelect?.(n.id,e.ctrlKey||e.shiftKey);}}
       onKeyDown={e=>{
        if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;e.preventDefault();
        const step=e.altKey?8:e.shiftKey?10:1;
        const dx=e.key==="ArrowLeft"?-step:e.key==="ArrowRight"?step:0,dy=e.key==="ArrowUp"?-step:e.key==="ArrowDown"?step:0;
        onTransform?.([{id:n.id,rect:fitRect(e.altKey?{...rect,width:rect.width+dx,height:rect.height+dy}:{...rect,x:rect.x+dx,y:rect.y+dy},frame)}]);
       }}/>} 
     </div>;
    })}
   </div>
  </div>
 </div>;
}
export function StudioWindow({title,onClose,children,presentation=false}:{title:string;onClose:()=>void;children:ReactNode;presentation?:boolean}){
 const ref=useRef<HTMLDialogElement>(null),closer=useRef(onClose),ownedFullscreen=useRef(false);closer.current=onClose;
 const [monitorError,setMonitorError]=useState("");
 async function monitor(){try{setMonitorError("");if(document.fullscreenElement){if(ownedFullscreen.current)await document.exitFullscreen();ownedFullscreen.current=false;}else{await document.documentElement.requestFullscreen();ownedFullscreen.current=true;}}catch(e){setMonitorError(String(e));}}
 useLayoutEffect(()=>{const d=ref.current,opener=document.activeElement instanceof HTMLElement?document.activeElement:null;if(d&&!d.open)d.showModal();return()=>{if(d?.open)d.close();if(ownedFullscreen.current&&document.fullscreenElement)void document.exitFullscreen().catch(()=>{});opener?.focus();};},[]);
 return <dialog ref={ref} className="studio-window" data-presentation={presentation} aria-label={title} aria-modal="true" onCancel={e=>{e.preventDefault();e.stopPropagation();closer.current();}}>
  {!presentation&&<header className="studio-window-heading"><strong>{title}</strong><Button presentation="icon" aria-label="Close Prototype Studio" title="Close Prototype Studio" onClick={onClose}><Icon name="close"/></Button></header>}
  {children}
  {presentation&&<><Button className="studio-monitor" presentation="icon" aria-label="Toggle monitor fullscreen" title="Toggle monitor fullscreen" onClick={()=>void monitor()}><Icon name="maximize"/></Button>{monitorError&&<small role="alert">{monitorError}</small>}<Button className="studio-exit" presentation="icon" aria-label="Exit full screen preview" title="Exit full screen preview (Esc)" onClick={onClose}><Icon name="close"/></Button></>}
 </dialog>;
}
export function StudioPlayer({value,theme,initialScreen,fullscreen=false,onClose}:{value:StudioDocument;theme:string;initialScreen?:string;fullscreen?:boolean;onClose?:()=>void}){
 const frames=studioFrames(value),initial=frames.find(f=>f.name===initialScreen)?.name||frames.find(f=>f.name===value.initialScreen)?.name||frames[0].name;
 const [screen,setScreen]=useState(initial),[last,setLast]=useState("");
 const frame=frames.find(f=>f.name===screen)||frames[0];
 const body=<div className="studio-player" data-fullscreen={fullscreen}>
  {!fullscreen&&<div className="studio-toolbar"><FieldLabel>Screen<FieldSelect aria-label="Studio playback screen" value={frame.name} onChange={e=>{setScreen(e.target.value);setLast("");}}>{frames.map(f=><FieldOption key={f.name}>{f.name}</FieldOption>)}</FieldSelect></FieldLabel><Button onClick={()=>{setScreen(initial);setLast("");}}>Reset flow</Button></div>}
  <StudioStage frame={frame} nodes={value.nodes} theme={theme} onAction={(label,target)=>{setLast(label);if(target&&frames.some(f=>f.name===target))setScreen(target);}}/>
  {!fullscreen&&last&&<small role="status">Action: {last}</small>}
 </div>;
 return fullscreen?<StudioWindow title="Full screen prototype" presentation onClose={onClose||(()=>{})}>{body}</StudioWindow>:body;
}
function NumberProperty({label,value,min,max,onChange}:{label:string;value:number;min:number;max:number;onChange:(n:number)=>void}){
 return <FieldLabel>{label}<FieldInput type="number" aria-label={label} min={min} max={max} value={value} onChange={e=>{if(e.target.value!=="")onChange(clamp(Number(e.target.value)||min,min,max));}}/></FieldLabel>;
}
function ColorProperty({label,value,onChange}:{label:string;value:string;onChange:(v:string)=>void}){
 return <div className="studio-color"><FieldLabel>{label}<FieldInput type="color" aria-label={label} value={color(value)||"#808080"} onChange={e=>onChange(e.target.value)}/></FieldLabel><Button size="small" onClick={()=>onChange("")} disabled={!value}>Reset</Button></div>;
}
export function StudioEditor({value,onChange,onClose,catalogue=[],theme="Current"}:{value:StudioDocument;onChange:(v:StudioDocument)=>void;onClose:()=>void;catalogue?:StudioCatalogueItem[];theme?:string}){
 const [screen,setScreen]=useState(value.initialScreen||studioFrames(value)[0].name),[selected,setSelected]=useState<string[]>([]),[zoom,setZoom]=useState(0),[preview,setPreview]=useState(false),[previewTheme,setPreviewTheme]=useState(theme),[query,setQuery]=useState(""),[rename,setRename]=useState("");
 const doc=value.frames?.length?value:normalizeStudio(value),frames=doc.frames!,frame=frames.find(f=>f.name===screen)||frames[0],local=doc.nodes.filter(n=>nodeScreen(n)===frame.name),active=local.find(n=>n.id===selected.at(-1)),selection=local.filter(n=>selected.includes(n.id));
 const [history,setHistory]=useState<StudioDocument[]>([]),[future,setFuture]=useState<StudioDocument[]>([]);
 function commit(p:Partial<StudioDocument>){setHistory(h=>[...h,doc]);setFuture([]);onChange({...doc,...p});}
 function undo(){if(!history.length)return;setFuture(f=>[doc,...f]);onChange(history.at(-1)!);setHistory(h=>h.slice(0,-1));setSelected([]);}
 function redo(){if(!future.length)return;setHistory(h=>[...h,doc]);onChange(future[0]);setFuture(f=>f.slice(1));setSelected([]);}
 function updateNodes(changes:Transform[]){
  const byId=new Map(changes.map(change=>[change.id,change.rect]));
  let changed=false;
  const nodes=doc.nodes.map(n=>{
   const rect=byId.get(n.id);
   if(!rect)return n;
   const before=n.rect||defaultRect(n,local.indexOf(n),frame);
   if(before.x===rect.x&&before.y===rect.y&&before.width===rect.width&&before.height===rect.height)return n;
   changed=true;
   return {...n,rect};
  });
  if(changed)commit({nodes});
 }
 function updateActive(p:Partial<StudioNode>){if(active)commit({nodes:doc.nodes.map(n=>n.id===active.id?{...n,...p}:n)});}
 function select(id:string,multi:boolean){const n=local.find(x=>x.id===id);if(!n)return;const ids=n.group?local.filter(x=>x.group===n.group).map(x=>x.id):[id];setSelected(v=>multi?(ids.every(i=>v.includes(i))?v.filter(i=>!ids.includes(i)):[...new Set([...v,...ids])]):v.includes(id)?v:ids);}
 function changeScreen(name:string){setScreen(name);setSelected([]);setRename("");}
 function unique(base:string){let name=base.slice(0,64),i=2;while(frames.some(f=>f.name===name))name=base.slice(0,56)+" "+i++;return name;}
 function addFrame(duplicate=false){
  const name=unique(duplicate?frame.name+" copy":"Screen "+(frames.length+1)).slice(0,64);
  const groups=new Map<string,string>();for(const n of local)if(n.group&&!groups.has(n.group))groups.set(n.group,crypto.randomUUID());
  const copied=duplicate?local.map(n=>({...n,id:crypto.randomUUID(),screen:name,group:n.group?groups.get(n.group):"",targetScreen:n.targetScreen===frame.name?name:n.targetScreen})):[];
  commit({frames:[...frames,duplicate?{...frame,name}:blankFrame(name)],nodes:[...doc.nodes,...copied]});changeScreen(name);
 }
 function renameFrame(){const name=rename.trim();if(!name||name===frame.name||name.length>64||frames.some(f=>f.name===name))return;commit({frames:frames.map(f=>f.name===frame.name?{...f,name}:f),nodes:doc.nodes.map(n=>({...n,screen:nodeScreen(n)===frame.name?name:nodeScreen(n),targetScreen:n.targetScreen===frame.name?name:n.targetScreen})),initialScreen:doc.initialScreen===frame.name?name:doc.initialScreen});changeScreen(name);}
 function removeFrame(){if(frames.length<2||!confirm("Remove this screen and its elements?"))return;const next=frames.filter(f=>f.name!==frame.name);commit({frames:next,nodes:doc.nodes.filter(n=>nodeScreen(n)!==frame.name).map(n=>n.targetScreen===frame.name?{...n,targetScreen:""}:n),initialScreen:doc.initialScreen===frame.name?next[0].name:doc.initialScreen});changeScreen(next[0].name);}
 function updateFrame(p:Partial<StudioFrame>){const next={...frame,...p};commit({frames:frames.map(f=>f.name===frame.name?next:f),nodes:doc.nodes.map(n=>nodeScreen(n)===frame.name?{...n,rect:fitRect(n.rect!,next)}:n)});}
 function addNode(kind:string,item?:StudioCatalogueItem){const n:StudioNode={id:crypto.randomUUID(),kind,label:item?.name|| (kind==="Button"?"Action":kind),value:kind==="Table"?"Name | Status\nExample | Ready":kind==="Sidebar"||kind==="Navigation"?"Home\nSettings":"",variant:"primary",state:"Default",screen:frame.name,targetScreen:"",...(item?{componentKey:item.key,componentRevision:item.revision,size:"medium" as const,presentation:"standard" as const}:{})};if(item?.sample&&!item.key){const sample=item.sample;Object.assign(n,{...sample,id:n.id,screen:frame.name,targetScreen:"",componentKey:item.key,componentRevision:item.revision});n.rect=fitRect({...sample.rect!,x:16,y:Math.min(24+local.length*32,frame.height-1)},frame);}else n.rect=defaultRect(n,local.length,frame);commit({nodes:[...doc.nodes,n]});setSelected([n.id]);}
 function removeNodes(){if(!selection.length)return;commit({nodes:doc.nodes.filter(n=>!selected.includes(n.id))});setSelected([]);}
 function group(ungroup=false){if(!selection.length)return;const group=ungroup?"":crypto.randomUUID();commit({nodes:doc.nodes.map(n=>selected.includes(n.id)?{...n,group}:n)});}
 function align(axis:"x"|"y"){if(selection.length<2)return;const at=Math.min(...selection.map(n=>n.rect![axis]));updateNodes(selection.map(n=>({id:n.id,rect:fitRect({...n.rect!,[axis]:at},frame)})));}
 function layer(front:boolean){const a=doc.nodes.filter(n=>selected.includes(n.id)),b=doc.nodes.filter(n=>!selected.includes(n.id));commit({nodes:front?[...b,...a]:[...a,...b]});}
 const filtered=catalogue.filter(v=>(v.name+" "+v.key).toLowerCase().includes(query.toLowerCase()));
 return <StudioWindow title="Prototype Studio" onClose={onClose}>
  <div className="studio-toolbar studio-main-toolbar">
   <Button presentation="icon" aria-label="Undo studio edit" title="Undo" disabled={!history.length} onClick={undo}><Icon name="up"/></Button><Button presentation="icon" aria-label="Redo studio edit" title="Redo" disabled={!future.length} onClick={redo}><Icon name="down"/></Button>
   <Button disabled={selection.length<2} onClick={()=>align("x")}>Align left</Button><Button disabled={selection.length<2} onClick={()=>align("y")}>Align top</Button>
   <Button disabled={selection.length<2} onClick={()=>group()}>Group</Button><Button disabled={!selection.some(n=>n.group)} onClick={()=>group(true)}>Ungroup</Button>
   <Button disabled={!selection.length} onClick={()=>layer(true)}>Front</Button><Button disabled={!selection.length} onClick={()=>layer(false)}>Back</Button>
   <Button presentation="icon" aria-label="Remove selected elements" title="Remove selected elements" disabled={!selection.length} onClick={removeNodes}><Icon name="remove"/></Button>
   <span className="studio-toolbar-spacer"/>
   <FieldLabel>Zoom<FieldSelect aria-label="Studio zoom" value={String(zoom)} onChange={e=>setZoom(Number(e.target.value))}><FieldOption value="0">Fit</FieldOption>{[.25,.5,.75,1,1.5].map(z=><FieldOption key={z} value={z}>{Math.round(z*100)}%</FieldOption>)}</FieldSelect></FieldLabel>
   <FieldLabel>Theme<FieldSelect aria-label="Studio theme" value={previewTheme} onChange={e=>setPreviewTheme(e.target.value)}>{["Current","Light","Dark"].map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect></FieldLabel>
   <Button variant="primary" onClick={()=>setPreview(true)}><Icon name="maximize"/>Preview full screen</Button>
  </div>
  <div className="studio-editor">
   <aside className="studio-rail">
    <div className="studio-section-heading"><strong>Screens</strong><Button presentation="icon" aria-label="Add screen" title="Add screen" onClick={()=>addFrame()}><Icon name="add"/></Button></div>
    {frames.map(f=><Button key={f.name} aria-pressed={f.name===frame.name} onClick={()=>changeScreen(f.name)}>{f.name}{f.name===doc.initialScreen?" · Start":""}</Button>)}
    <div className="studio-toolbar"><Button size="small" onClick={()=>addFrame(true)}>Duplicate</Button><Button size="small" disabled={frames.length<2} onClick={removeFrame}>Remove</Button></div>
    <div className="studio-section-heading"><strong>Concept shapes</strong></div>
    <div className="studio-palette">{studioKinds.map(kind=><Button size="small" key={kind} aria-label={"Insert "+kind} onClick={()=>addNode(kind)}>{kind}</Button>)}</div>
    <div className="studio-section-heading"><strong>Library instances</strong></div>
    <FieldInput aria-label="Find catalogue component" placeholder="Find component" value={query} onChange={e=>setQuery(e.target.value)}/>
    {filtered.map(item=><Button key={item.key} size="small" disabled={item.available===false} onClick={()=>addNode(item.kind,item)} title={item.key+" · r"+item.revision+(item.available===false?" · No instance adapter":"")}>{item.name}{item.available===false?" · Unavailable":""}</Button>)}
    {!filtered.length&&<small>No matching catalogue entries</small>}
   </aside>
   <main className="studio-workspace"><div className="studio-frame-label">{frame.name} · {frame.width} × {frame.height}</div><StudioStage frame={frame} nodes={doc.nodes} theme={previewTheme} zoom={zoom} edit selected={selected} onSelect={select} onTransform={updateNodes}/></main>
   <aside className="studio-inspector">
    <div className="studio-section-heading"><strong>Screen</strong></div>
    <FieldLabel>Name<FieldInput aria-label="Screen name" placeholder={frame.name} value={rename} maxLength={64} onChange={e=>setRename(e.target.value)}/></FieldLabel><Button size="small" disabled={!rename.trim()||frames.some(f=>f.name===rename.trim())} onClick={renameFrame}>Rename screen</Button>
    <div className="studio-property-grid"><NumberProperty label="Screen width" value={frame.width} min={320} max={2147483647} onChange={width=>updateFrame({width})}/><NumberProperty label="Screen height" value={frame.height} min={240} max={2147483647} onChange={height=>updateFrame({height})}/></div>
    <div className="studio-toolbar">{[["Desktop",1440,900],["Tablet",768,1024],["Mobile",390,844]].map(([label,width,height])=><Button key={label} size="small" onClick={()=>updateFrame({width:Number(width),height:Number(height)})}>{label}</Button>)}</div>
    <ColorProperty label="Screen background" value={frame.background} onChange={background=>updateFrame({background})}/>
    <Button size="small" disabled={doc.initialScreen===frame.name} onClick={()=>commit({initialScreen:frame.name})}>Set as start screen</Button>
    <div className="studio-section-heading"><strong>Layers</strong><small>{local.length} / {doc.nodes.length}</small></div>
    {[...local].reverse().map(n=><Button key={n.id} size="small" aria-pressed={selected.includes(n.id)} onClick={e=>select(n.id,e.ctrlKey||e.shiftKey)}>{n.kind} · {n.label}</Button>)}
    {active&&<><div className="studio-section-heading"><strong>Properties</strong></div>
     <FieldLabel>Label<FieldInput aria-label="Element label" value={active.label} maxLength={512} onChange={e=>updateActive({label:e.target.value})}/></FieldLabel>
     <FieldLabel>Content<textarea className="wb-input ar-native-textarea" aria-label="Element content" value={active.value} maxLength={512} rows={3} onChange={e=>updateActive({value:e.target.value})}/></FieldLabel>
     <div className="studio-property-grid">{(["x","y","width","height"] as const).map(k=><NumberProperty key={k} label={"Element "+k} value={active.rect![k]} min={k==="x"||k==="y"?0:1} max={k==="x"||k==="width"?frame.width:frame.height} onChange={v=>updateActive({rect:fitRect({...active.rect!,[k]:v},frame)})}/>)}</div>
     {(!active.componentKey||active.visual)&&<><ColorProperty label="Element background" value={active.appearance?.background||""} onChange={background=>updateActive({appearance:{...active.appearance,background}})}/><ColorProperty label="Text color" value={active.appearance?.color||""} onChange={color=>updateActive({appearance:{...active.appearance,color}})}/>
     <div className="studio-property-grid"><NumberProperty label="Font size" value={active.appearance?.fontSize||14} min={1} max={512} onChange={fontSize=>updateActive({appearance:{...active.appearance,fontSize}})}/><NumberProperty label="Corner radius" value={active.appearance?.radius||0} min={0} max={1024} onChange={radius=>updateActive({appearance:{...active.appearance,radius}})}/></div></>}
     {active.componentKey&&!active.visual&&["component.button","component.nav-button","component.icon-button"].includes(active.componentKey)&&<FieldLabel>Icon<FieldSelect aria-label="Instance icon" value={active.icon||""} onChange={e=>updateActive({icon:e.target.value})}><FieldOption value="">No icon</FieldOption>{Object.keys(icons).map(icon=><FieldOption key={icon}>{icon}</FieldOption>)}</FieldSelect></FieldLabel>}
     {active.componentKey==="component.button"&&!active.visual&&<><FieldLabel>Size<FieldSelect aria-label="Instance size" value={active.size||"medium"} onChange={e=>updateActive({size:e.target.value as ButtonSize})}>{["small","medium","large"].map(size=><FieldOption key={size}>{size}</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel>Presentation<FieldSelect aria-label="Instance presentation" value={active.presentation||"standard"} onChange={e=>updateActive({presentation:e.target.value as StudioNode["presentation"]})}>{["standard","icon"].map(p=><FieldOption key={p}>{p}</FieldOption>)}</FieldSelect></FieldLabel></>}
     {active.componentKey==="component.text"&&!active.visual&&<FieldLabel>Text role<FieldSelect aria-label="Instance text role" value={active.textRole||"p"} onChange={e=>updateActive({textRole:e.target.value as StudioNode["textRole"]})}>{["span","p","h1","h2","h3","small","code"].map(role=><FieldOption key={role}>{role}</FieldOption>)}</FieldSelect></FieldLabel>}
     <FieldLabel>Variant<FieldSelect aria-label="Studio element variant" value={active.variant} onChange={e=>updateActive({variant:e.target.value as ButtonVariant})}>{["primary","secondary","outline","danger","link"].map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>
     <FieldLabel>State<FieldSelect aria-label="Studio element state" value={active.state} onChange={e=>updateActive({state:e.target.value})}>{["Default","Disabled","Loading"].map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>
     {["Button","Navigation","Sidebar","Modal"].includes(active.kind)&&<FieldLabel>Navigate to<FieldSelect aria-label="Navigate to screen" value={active.targetScreen||""} onChange={e=>updateActive({targetScreen:e.target.value})}><FieldOption value="">No transition</FieldOption>{frames.map(f=><FieldOption key={f.name}>{f.name}</FieldOption>)}</FieldSelect></FieldLabel>}
     {active.componentKey&&<small>{active.componentKey} · r{active.componentRevision} · {active.visual?"Observed reconstruction; not a native instance":studioNativeKind(active.componentKey)?"Current compiled control; catalogue revision is a reference, not a historical binary":"Unavailable native instance"}</small>}
    </>}
   </aside>
  </div>
  {preview&&<StudioPlayer value={doc} theme={previewTheme} initialScreen={frame.name} fullscreen onClose={()=>setPreview(false)}/>}
 </StudioWindow>;
}
