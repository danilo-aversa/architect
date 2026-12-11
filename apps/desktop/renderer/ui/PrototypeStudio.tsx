// Shared visual editor and player for bounded, declarative prototype documents.
// This is a simulation: no imported code, network requests or executable markup.
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode,type PointerEvent as ReactPointerEvent,type CSSProperties} from "react";
import {createPortal} from "react-dom";
import ucsRegistry from "./ucs-registry.json";
import {Button,ButtonGroup,ToggleButton,SplitButton,type ButtonVariant,type ButtonSize} from "./Buttons.js";
import {Icon,IconButton,icons,type IconName} from "./Icon.js";
import {FieldInput,FieldLabel,FieldSelect,FieldOption,FieldTextArea,NavButton,Text,RecordTitleInput,Form,FieldGroup,ScrollableContent,ConnectionDot} from "./Structure.js";
import {AccordionSection,ListRow,FilterChip,Pagination} from "./Collections.js";
import {ActionMenu,Breadcrumb,OverflowToolbar,SecondaryNavigation} from "./Navigation.js";
import {Tooltip,RichTooltip} from "./Tooltip.js";
import {MarkdownView} from "./MarkdownView.js";
import {Checkbox,Switch,TextField,TextArea,Slider,ReadOnlyValue,SettingRow,RadioGroup,Dropdown,NumberField,SearchField} from "./Controls.js";
import {PasswordField,FieldCounter} from "./FieldExtras.js";
import {StatusBadge,Tag,ProgressBar,DataTable} from "./DataDisplay.js";
import {Banner,LoadingBadge,LoadingState,ModalWindow,ArmedAction,InteractivePopover} from "./Feedback.js";
import type {DataRow,DataColumn} from "./data-model.js";
import {NativeInstance,nativeInstanceKind,NativeButton} from "./NativeInstances.js";
import {NativeComponentPreview,hasNativeSpecimen} from "./NativeSpecimens.js";
import {WorkspacePage,WorkspaceEmpty,CollectionHeader,RecordToolbar,RecordBody} from "./Workspace.js";
import {Layout} from "./Structure.js";
import {Panel,EmptyState,ScrollRegion,SplitPane,SelectableCard} from "./Surfaces.js";
import {Divider} from "./Collections.js";
import {ShellSurface} from "./ShellSurface.js";
import {ArchitectShell,architectRouteOptions,prototypeRoutes,type ArchitectShellChrome,type ArchitectShellAction} from "./ArchitectShell.js";

export type StudioRect={x:number;y:number;width:number;height:number};
export type StudioAppearance={background?:string;color?:string;fontSize?:number;radius?:number;borderColor?:string;borderWidth?:number;fontWeight?:number;align?:"left"|"center"|"right"};
export type StudioLayout={direction:"row"|"column"|"grid";gap:number;padding:number;align:"start"|"center"|"end"|"stretch";columns:number};
export type StudioSizeMode="fixed"|"fill"|"hug";
export type StudioTableData={columns:Omit<DataColumn,"display">[];rows:DataRow[]};
export type StudioComponentDefinition={key:string;revision:string;source:string};
export type StudioChoice={value:string;label:string};
export type StudioRange={min:number;max:number;step:number};
export type StudioNode={choices?:StudioChoice[];range?:StudioRange;filterValue?:string;definition?:StudioComponentDefinition;tableData?:StudioTableData;parentId?:string;slot?:string;layout?:StudioLayout;widthMode?:StudioSizeMode;heightMode?:StudioSizeMode;id:string;kind:string;label:string;value:string;variant:ButtonVariant;state:string;screen?:string;targetScreen?:string;rect?:StudioRect;appearance?:StudioAppearance;group?:string;componentKey?:string;componentRevision?:string;visual?:"text"|"box"|"button"|"input"|"checkbox"|"select"|"icon";icon?:string;size?:ButtonSize;presentation?:"standard"|"icon";textRole?:"span"|"p"|"h1"|"h2"|"h3"|"small"|"code"|"strong";selected?:boolean;expanded?:boolean;collapsible?:boolean;tone?:"info"|"success"|"warning"|"danger"|"neutral"|"running";nativeTitle?:string;actionLabel?:string;shellChrome?:ArchitectShellChrome};
export type StudioSourceLink={sourceName:string;baseline:string;origins:{source:string;local:string}[]};
export type StudioFrame={sourceLink?:StudioSourceLink;name:string;width:number;height:number;background:string;layout?:StudioLayout;compositionVersion?:1};
export type StudioDocument={frames?:StudioFrame[];nodes:StudioNode[];initialScreen?:string;externalComposition?:import("./ExternalStudio.js").ExternalDesign};
export type StudioCatalogueItem={key:string;name:string;revision:string;kind:string;sample?:StudioNode;definition?:StudioComponentDefinition;available?:boolean};
export const studioKinds=["Heading","Text","Button","Input","Checkbox","Accordion","Frame","Card","Sidebar","Navigation","Table","Modal"];

// The same trusted registry is used by the catalogue specimen and Studio.
export const studioNativeKind=nativeInstanceKind;
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,Math.round(v)));
const color=(v:string|undefined)=>v&&/^#[0-9a-f]{6}$/i.test(v)?v:undefined;
const blankFrame=(name:string,width=1440,height=900):StudioFrame=>({name,width,height,background:""});
const nodeScreen=(n:StudioNode)=>n.screen||"Main";
const defaultLayout=(direction:StudioLayout["direction"]="column"):StudioLayout=>({direction,gap:3,padding:3,align:"stretch",columns:3});
function containerSlots(n:StudioNode):string[]{
 if(n.visual)return [];
 switch(n.componentKey){
  case "component.panel":case "layout.workspace-page":return ["body","actions"];
  case "component.architect-shell":return ["body","status"];
  case "component.application-frame":return ["body","header","inspector","bottom","status"];
  case "component.split-pane":return ["first","second"];
  case "component.layout":case "component.button-group":case "component.scroll-region":case "component.record-body":case "component.record-toolbar":case "component.collection-header":case "component.field-group":case "component.navigation-frame":case "component.prototype-canvas":case "component.workspace-navigation":return ["body"];
  default:return !n.componentKey&&n.kind==="Frame"&&n.layout?["body"]:[];
 }
}
function layoutStyle(layout:StudioLayout):CSSProperties{
 const space=(n:number)=>n===0?"0px":"var(--wb-space-"+Math.min(5,Math.max(1,n))+")";
 return {"--studio-gap":space(layout.gap),"--studio-padding":space(layout.padding),"--studio-align":layout.align,"--studio-columns":layout.columns} as CSSProperties;
}
function AutoLayout({layout,children,root=false,instanceId}:{layout:StudioLayout;children:ReactNode;root?:boolean;instanceId?:string}){
 return <div className="studio-auto-layout" data-composition-id={instanceId} data-direction={layout.direction} data-root={root||undefined} style={layoutStyle(layout)}>{children}</div>;
}
function descendants(nodes:StudioNode[],id:string){const result=new Set([id]);let changed=true;while(changed){changed=false;for(const node of nodes)if(node.parentId&&result.has(node.parentId)&&!result.has(node.id)){result.add(node.id);changed=true;}}return result;}

export function studioFrames(value:StudioDocument):StudioFrame[]{
 if(value.frames?.length)return value.frames;
 const names=[...new Set(value.nodes.map(nodeScreen))];
 return (names.length?names:["Main"]).map(name=>blankFrame(name,1440,Math.max(900,100+value.nodes.filter(n=>nodeScreen(n)===name).length*62)));
}
function defaultRect(n:StudioNode,i:number,frame:StudioFrame):StudioRect{
 const shell=["component.architect-shell","component.application-frame","component.navigation-frame","layout.workspace-page","component.workspace-navigation","component.architecture-graph"].includes(n.componentKey||"");
 const width=shell?Math.min(900,frame.width-32):n.kind==="Heading"||n.kind==="Text"?Math.min(480,frame.width-32):n.kind==="Table"?Math.min(560,frame.width-32):n.kind==="Sidebar"?180:n.kind==="Frame"||n.kind==="Card"||n.kind==="Modal"?Math.min(340,frame.width-32):Math.min(220,frame.width-32);
 const height=shell?Math.min(600,frame.height-32):n.componentKey==="component.source-editor"?220:n.componentKey==="component.data-table"?400:n.componentKey==="component.editable-grid"?220:n.componentKey==="component.modal"?64:n.componentKey==="component.field-text-area"||n.componentKey==="component.text-area"?120:n.kind==="Input"?88:["Frame","Card","Sidebar","Modal","Table"].includes(n.kind)?160:n.kind==="Accordion"?90:48;
 return fitRect({x:16,y:Math.min(24+i*62,frame.height-height),width,height},frame);
}
function fitRect(rect:StudioRect,frame:StudioFrame):StudioRect{
 const width=clamp(rect.width,1,frame.width),height=clamp(rect.height,1,frame.height);
 return {width,height,x:clamp(rect.x,0,frame.width-width),y:clamp(rect.y,0,frame.height-height)};
}
// New elements should start in free space instead of overlapping the prior
// element simply because its native height exceeds the old fixed row stride.
// Existing authored placements are never moved by insertion.
function placeNewRect(rect:StudioRect,frame:StudioFrame,nodes:StudioNode[]):StudioRect{
 const occupied=nodes.map((node,i)=>node.rect||defaultRect(node,i,frame)),right=frame.width-rect.width,bottom=frame.height-rect.height;
 const xs=[...new Set([Math.min(16,right),...occupied.map(r=>r.x+r.width+12).filter(x=>x<=right)])].sort((a,b)=>a-b);
 for(const x of xs.slice(0,128)){
  let y=Math.min(24,bottom);
  for(let tries=0;tries<=occupied.length&&y<=bottom;tries++){
   const collisions=occupied.filter(r=>x<r.x+r.width+8&&x+rect.width+8>r.x&&y<r.y+r.height+8&&y+rect.height+8>r.y);
   if(!collisions.length)return {...rect,x,y};
   y=Math.max(...collisions.map(r=>r.y+r.height+12));
  }
 }
 return rect; // A full canvas still allows intentional layering.
}
export function normalizeStudio(value:StudioDocument):StudioDocument{
 const frames=studioFrames(value),byName=new Map(frames.map(f=>[f.name,f])),counts=new Map<string,number>();
 return {frames,initialScreen:frames.some(f=>f.name===value.initialScreen)?value.initialScreen:frames[0].name,nodes:value.nodes.map(n=>{
  const frame=byName.get(nodeScreen(n))||frames[0],index=counts.get(frame.name)||0;counts.set(frame.name,index+1);
  return {...n,screen:frame.name,rect:fitRect(n.rect||defaultRect(n,index,frame),frame)};
 })};
}
function StudioNodeContent({node:n,onAction,slots}:{node:StudioNode;onAction:(label:string,target?:string)=>void;slots?:Record<string,ReactNode>}){
 const [value,setValue]=useState(n.value),[checked,setChecked]=useState(n.value==="true");
 const items=n.value.split("\n").filter(Boolean);
 const disabled=n.state==="Disabled";
 const key=n.componentKey||"";
 if(n.visual){const glyph=n.icon&&Object.hasOwn(icons,n.icon)?<Icon name={n.icon as IconName}/>:null;const text=n.value;
  if(n.visual==="box")return null;
  if(n.visual==="icon")return glyph;
  if(n.visual==="button")return <Button className="studio-observed-control" aria-label={n.label} disabled={disabled} onClick={()=>onAction(n.label,n.targetScreen)}>{glyph}{text}</Button>;
  if(n.visual==="input")return <FieldInput className="studio-observed-control" aria-label={n.label} disabled={disabled} value={value} onChange={e=>setValue(e.target.value)}/>;
  if(n.visual==="select")return <FieldSelect className="studio-observed-control" aria-label={n.label} disabled={disabled}><FieldOption value={text}>{text}</FieldOption></FieldSelect>;
  if(n.visual==="checkbox")return <Checkbox label={n.label} checked={checked} disabled={disabled} onChange={setChecked}/>;
  return <Text className="studio-observed-text">{text}</Text>;
 }
 if(studioNativeKind(key))return <div className="studio-native-binding" data-native-binding={key}><NativeInstance node={n} onAction={onAction} slots={slots}/></div>;
 if(key)return <Text role="status">Unavailable native instance: {key}</Text>;
 if(n.kind==="Button")return <Button variant={n.variant} disabled={disabled} loading={n.state==="Loading"} onClick={()=>onAction(n.label,n.targetScreen)}>{n.label}</Button>;
 if(n.kind==="Heading")return <h2>{n.label}</h2>;
 if(n.kind==="Text")return <p>{n.label}</p>;
 if(n.kind==="Input")return <FieldLabel>{n.label}<FieldInput value={value} disabled={disabled} onChange={e=>setValue(e.target.value)}/></FieldLabel>;
 if(n.kind==="Checkbox")return <FieldLabel><FieldInput type="checkbox" checked={checked} disabled={disabled} onChange={e=>setChecked(e.target.checked)}/>{n.label}</FieldLabel>;
 if(n.kind==="Accordion")return <AccordionSection label={n.label}><p>{n.value}</p></AccordionSection>;
 if(n.kind==="Navigation"||n.kind==="Sidebar")return <div className={"studio-structure studio-"+n.kind.toLowerCase()}><strong>{n.label}</strong>{items.map((item,i)=><Button key={i} size="small" variant="secondary" disabled={disabled} onClick={()=>onAction(item,i===0?n.targetScreen:undefined)}>{item}</Button>)}</div>;
 if(n.kind==="Table")return <div className="studio-structure"><strong>{n.label}</strong><table><tbody>{items.map((row,i)=><tr key={i}>{row.split("|").map((cell,j)=>i===0?<th key={j}>{cell.trim()}</th>:<td key={j}>{cell.trim()}</td>)}</tr>)}</tbody></table></div>;
 if(n.kind==="Frame")return slots?.body??<div className="studio-structure">{n.label}</div>;
 return <div className="studio-structure"><strong>{n.label}</strong><p>{n.value}</p>{n.kind==="Modal"&&<Button icon="next" size="small" onClick={()=>onAction(n.label,n.targetScreen)}>Continue</Button>}</div>;
}

/** UCS v1: canonical, editable presentation compositions. Both the application
 * and Studio render these same native instances. Legacy spatial documents
 * retain their original semantics; they are not silently qualified as UCS. */
type CompositionDescriptor={kind:string;slots:string[];props:string[];states:string[];variants?:boolean;rootOnly?:boolean;onlyChildren?:string[];onlyParent?:string;roles?:string[];freeRole?:boolean;valueOptions?:string[]};
const compositionRegistry:Readonly<Record<string,CompositionDescriptor>>=Object.freeze(ucsRegistry.components);
const compositionKeys=Object.keys(compositionRegistry);
// A descriptor cannot advertise a component absent from the compiled library.
const compositionKinds:Readonly<Record<string,string>>=Object.freeze(Object.fromEntries(compositionKeys.filter(key=>key==="component.composed"||nativeInstanceKind(key)===compositionRegistry[key].kind).map(key=>[key,compositionRegistry[key].kind])));
function descriptorFor(key:string){return Object.hasOwn(compositionRegistry,key)?compositionRegistry[key]:undefined;}
function compositionSlots(n:StudioNode):string[]{return descriptorFor(n.componentKey||"")?.slots||[];}
const compositionFormat=ucsRegistry.format;
const actionKeys=Object.entries(compositionRegistry).filter(([,d])=>d.props.includes("actionLabel")).map(([key])=>key);
const contentKeys=["component.panel","component.field-input","component.field-label","component.field-select","component.field-option","component.collection-header","component.text-field","component.field-text-area","component.text-area","component.slider","component.read-only-value","component.progress-bar","component.banner","component.empty-state","component.loading-badge","component.loading-state","component.dropdown","component.radio-group","component.search-field","component.number-field","component.record-title-input","component.field-counter","component.pagination","component.tooltip","component.rich-tooltip","component.secondary-navigation","component.markdown-view"];
const layoutRoles=["knowledge-workspace","arch-layout","arch-list","arch-detail"];
const validChrome=(c:ArchitectShellChrome):boolean=>!!c&&Array.isArray(c.projects)&&c.projects.length<=1000&&c.projects.every(p=>!!p&&typeof p.id==="string"&&p.id.length>0&&p.id.length<=128&&typeof p.name==="string"&&p.name.length<=512)&&new Set(c.projects.map(p=>p.id)).size===c.projects.length&&(c.selectedProjectId===null||c.projects.some(p=>p.id===c.selectedProjectId))&&["moreProjects","busy","ready","backupBusy","mcpActive","remoteActive","darkTheme"].every(k=>typeof c[k as keyof ArchitectShellChrome]==="boolean")&&typeof c.error==="string"&&c.error.length<=4096&&typeof c.message==="string"&&c.message.length<=4096;
function copyChrome(c:ArchitectShellChrome):ArchitectShellChrome{return {projects:c.projects.map(p=>({id:p.id,name:p.name})),selectedProjectId:c.selectedProjectId,moreProjects:c.moreProjects,busy:c.busy,ready:c.ready,backupBusy:c.backupBusy,error:c.error,message:c.message,mcpActive:c.mcpActive,remoteActive:c.remoteActive,darkTheme:c.darkTheme};}
function validRole(n:StudioNode){
 if(!n.nativeTitle)return true;
 const descriptor=descriptorFor(n.componentKey||"");
 return typeof n.nativeTitle==="string"&&n.nativeTitle.length<=512&&!!(descriptor?.freeRole||descriptor?.roles?.includes(n.nativeTitle));
}
function compositionIssues(frame:StudioFrame,nodes:StudioNode[],ancestors:readonly string[]=[]):string[]{
 const issues:string[]=[],byId=new Map<string,StudioNode>();
 if(frame.compositionVersion!==1||frame.background||frame.layout)issues.push("Expected a UCS v1 frame without spatial overrides");
 if(typeof frame.name!=="string"||!frame.name||frame.name.length>64||!Number.isInteger(frame.width)||!Number.isInteger(frame.height)||frame.width<320||frame.height<240||frame.width>2147483647||frame.height>2147483647)issues.push("Invalid screen geometry");
 for(const n of nodes){
  if(typeof n.id!=="string"||!/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(n.id)||byId.has(n.id))issues.push("Invalid or duplicate instance ID");
  byId.set(n.id,n);
  if(!n.componentKey||!Object.hasOwn(compositionKinds,n.componentKey)||compositionKinds[n.componentKey]!==n.kind)issues.push("Unsupported UCS instance: "+(n.componentKey||n.kind));
  if(typeof n.componentRevision!=="string"||!n.componentRevision||!/^\d+$/.test(n.componentRevision)||Number(n.componentRevision)<1)issues.push("Missing catalogue revision: "+n.label);
  if(n.screen!==frame.name||n.visual||n.appearance||n.group||n.widthMode||n.heightMode)issues.push("Spatial or observed overrides are not supported: "+n.label);
  if(typeof n.label!=="string"||!n.label.trim()||n.label.length>(n.componentKey==="component.text"?4096:512)||typeof n.value!=="string"||n.value.length>512||!["primary","secondary","outline","danger","link"].includes(n.variant)||!["Default","Disabled","Loading"].includes(n.state))issues.push("Invalid instance properties");
  if(n.icon&&(typeof n.icon!=="string"||!Object.hasOwn(icons,n.icon)))issues.push("Unknown icon: "+n.icon);
  if(n.size&&!["small","medium","large"].includes(n.size))issues.push("Invalid button size");
  if(n.presentation&&!["standard","icon"].includes(n.presentation))issues.push("Invalid presentation");
  if(n.textRole&&!["span","p","h1","h2","h3","small","code","strong"].includes(n.textRole))issues.push("Invalid text role");
  if(!validRole(n))issues.push("Unregistered layout role: "+n.nativeTitle);
  if(n.layout&&(n.componentKey!=="component.layout"||n.nativeTitle||!["row","column","grid"].includes(n.layout.direction)||!["start","center","end","stretch"].includes(n.layout.align)||![n.layout.gap,n.layout.padding,n.layout.columns].every(Number.isInteger)||n.layout.gap<0||n.layout.gap>5||n.layout.padding<0||n.layout.padding>5||n.layout.columns<1||n.layout.columns>6))issues.push("Invalid layout contract: "+n.label);
  if(n.targetScreen&&(typeof n.targetScreen!=="string"||n.targetScreen.length>64||!["component.button","component.nav-button"].includes(n.componentKey||"")))issues.push("Invalid native navigation target");
  if(n.parentId&&typeof n.parentId!=="string"||n.slot&&!["body","actions","first","second"].includes(n.slot))issues.push("Invalid parent or slot");
  if(n.actionLabel&&(typeof n.actionLabel!=="string"||n.actionLabel.length>512))issues.push("Invalid action binding");
  if(["expanded","collapsible","selected"].some(k=>n[k as "expanded"]!==undefined&&typeof n[k as "expanded"]!=="boolean"))issues.push("Invalid boolean instance property");
  if(n.tone&&!(n.componentKey==="component.banner"?["info","success","warning","danger"]:["info","success","warning","danger","neutral","running"]).includes(n.tone))issues.push("Invalid tone");
  if(["component.slider","component.progress-bar","component.loading-badge"].includes(n.componentKey||"")&&n.value!==""&&(!/^[0-9]+(?:[.][0-9]+)?$/.test(n.value)||Number(n.value)>100))issues.push("Invalid percentage");
  if(n.componentKey==="component.loading-state"&&!["","spinner","skeleton"].includes(n.value))issues.push("Invalid loading presentation");
  if(n.choices!==undefined&&!validChoices(n.choices))issues.push("Invalid choice options: "+n.label);
  if(n.range!==undefined&&!validRange(n.range))issues.push("Invalid numeric range: "+n.label);
  if(n.filterValue!==undefined&&(typeof n.filterValue!=="string"||n.filterValue.length>128))issues.push("Invalid search filter");
  if(n.componentKey==="component.password-field"&&n.value!=="")issues.push("Password specimens must not persist credentials");
  if(["component.dropdown","component.radio-group"].includes(n.componentKey||"")&&n.value!==""&&!choicesFor(n).some(c=>c.value===n.value))issues.push("Selected value is not a choice");
  if(n.componentKey==="component.search-field"&&n.filterValue&&!choicesFor(n).some(c=>c.value===n.filterValue))issues.push("Unknown search filter");
  if(["component.field-counter","component.pagination"].includes(n.componentKey||"")&&n.value!==""&&(!/^[0-9]+$/.test(n.value)||Number(n.value)>1000000))issues.push("Invalid count");
  if(["component.field-counter","component.pagination"].includes(n.componentKey||"")&&n.range&&(!Number.isInteger(n.range.max)||n.range.max<0))issues.push("Count limit must be a nonnegative integer");
  if(n.tableData!==undefined&&!validTableData(n.tableData))issues.push("Invalid native table data");
  if(n.componentKey==="component.composed"){try{readComponentDefinition(n.definition,ancestors);if(n.componentRevision!==n.definition?.revision)throw Error("Revision mismatch");}catch{issues.push("Invalid reusable component revision: "+n.label);}}else if(n.definition!==undefined)issues.push("Unexpected component definition");
  const descriptor=descriptorFor(n.componentKey||"");
  if(descriptor){
   for(const prop of ["icon","size","presentation","textRole","expanded","collapsible","selected","nativeTitle","actionLabel","layout","shellChrome","tone","tableData","definition","choices","range","filterValue"] as const){
    const value=n[prop];if(value!==undefined&&value!==""&&!descriptor.props.includes(prop))issues.push("Unregistered property "+prop+": "+n.label);
   }
   if(descriptor.valueOptions&&!descriptor.valueOptions.includes(n.value))issues.push("Invalid component value: "+n.label);
   if(!descriptor.states.includes(n.state)||!descriptor.variants&&n.variant!=="secondary")issues.push("Unsupported registry state or variant: "+n.label);
   if(descriptor.rootOnly&&n.parentId||descriptor.onlyParent&&!n.parentId)issues.push("Invalid registry root: "+n.label);
  }
  if(n.shellChrome&&(n.componentKey!=="component.architect-shell"||!validChrome(n.shellChrome)))issues.push("Invalid shell data");
  if(n.componentKey==="component.architect-shell"&&(n.parentId||!["","project"].includes(n.value)))issues.push("Shell must be the root; use empty content or project state");
  const rect=n.rect;
  if(!rect||![rect.x,rect.y,rect.width,rect.height].every(Number.isInteger)||rect.x<0||rect.y<0||rect.width<1||rect.height<1||rect.x+rect.width>frame.width||rect.y+rect.height>frame.height)issues.push("Invalid editor bounds: "+n.label);
 }
 const roots=nodes.filter(n=>!n.parentId);
 if(roots.length!==1)issues.push("A composition needs exactly one root");
 for(const n of nodes){
  if(!n.parentId)continue;
  const parent=byId.get(n.parentId);
  if(!parent||!compositionSlots(parent).includes(n.slot||"body"))issues.push("Invalid slot: "+n.label);
  if(parent&&!compositionAccepts(parent,n.componentKey||""))issues.push("Invalid typed child: "+n.label);
  const visited=new Set([n.id]);let current:StudioNode|undefined=n;
  while(current?.parentId){if(visited.has(current.parentId)||visited.size>64){issues.push("Cyclic or too deeply nested composition");break;}visited.add(current.parentId);current=byId.get(current.parentId);}
 }
 return issues;
}
const defaultChoices=():StudioChoice[]=>[{value:"one",label:"First option"},{value:"two",label:"Second option"}];
function validChoices(choices:StudioChoice[]){return Array.isArray(choices)&&choices.length>0&&choices.length<=100&&choices.every(c=>!!c&&typeof c.value==="string"&&c.value.length>0&&c.value.length<=128&&typeof c.label==="string"&&c.label.trim().length>0&&c.label.length<=128&&Object.keys(c).length===2)&&new Set(choices.map(c=>c.value)).size===choices.length&&new Set(choices.map(c=>c.label)).size===choices.length;}
function validRange(range:StudioRange){return !!range&&Object.keys(range).length===3&&[range.min,range.max,range.step].every(Number.isFinite)&&range.min>=-1000000&&range.max<=1000000&&range.min<=range.max&&range.step>0&&range.step<=1000000;}
const choicesFor=(n:StudioNode)=>n.choices&&validChoices(n.choices)?n.choices:defaultChoices();
const rangeFor=(n:StudioNode)=>n.range&&validRange(n.range)?n.range:{min:0,max:100,step:1};
function validTableData(data:StudioTableData):boolean{
 if(!data||typeof data!=="object"||!Array.isArray(data.columns)||data.columns.length<1||data.columns.length>7||!Array.isArray(data.rows)||data.rows.length>1000)return false;
 const keys=["id","name","status","category","reference","progress","updated"];
 return data.columns.every(c=>!!c&&keys.includes(c.id)&&typeof c.label==="string"&&c.label.length>0&&c.label.length<=128&&(c.numeric===undefined||typeof c.numeric==="boolean")&&Object.keys(c).every(k=>["id","label","numeric"].includes(k)))&&new Set(data.columns.map(c=>c.id)).size===data.columns.length&&data.rows.every(row=>!!row&&Object.keys(row).length===7&&keys.every(k=>k==="progress"||k==="updated"?typeof row[k]==="number"&&Number.isFinite(row[k]):typeof row[k as keyof DataRow]==="string"&&String(row[k as keyof DataRow]).length<=512)&&!!row.id&&row.progress>=0&&row.progress<=100&&Math.abs(row.updated)<=8640000000000000)&&new Set(data.rows.map(row=>row.id)).size===data.rows.length;
}
const defaultTableData=():StudioTableData=>({columns:[{id:"name",label:"Name"},{id:"status",label:"Status"}],rows:[{id:"example",name:"Example",status:"Ready",category:"",reference:"",progress:0,updated:0}]});
function copyTableData(data:StudioTableData):StudioTableData{return {columns:data.columns.map(c=>({id:c.id,label:c.label,...(c.numeric===undefined?{}:{numeric:c.numeric})})),rows:data.rows.map(r=>({id:r.id,name:r.name,status:r.status,category:r.category,reference:r.reference,progress:r.progress,updated:r.updated}))};}
function canonicalNode(n:StudioNode):StudioNode{
 // Preserve the actual presentation contract, not editor selection or CSS.
 const {id,kind,label,value,variant,state,screen,componentKey,componentRevision,parentId,slot,rect,layout,icon,size,presentation,textRole,expanded,collapsible,nativeTitle,actionLabel,selected,shellChrome,tone,tableData,definition,choices,range,filterValue}=n;
 return {id,kind,label,value,variant,state,screen,componentKey,componentRevision,parentId:parentId||undefined,slot:parentId?slot||"body":undefined,rect:rect?{x:rect.x,y:rect.y,width:rect.width,height:rect.height}:undefined,layout:layout?{direction:layout.direction,gap:layout.gap,padding:layout.padding,align:layout.align,columns:layout.columns}:undefined,icon:icon||undefined,size,presentation,textRole,expanded,collapsible,selected,tone,choices:choices?.map(c=>({value:c.value,label:c.label})),range:range?{min:range.min,max:range.max,step:range.step}:undefined,filterValue,definition:definition?{key:definition.key,revision:definition.revision,source:definition.source}:undefined,tableData:tableData?copyTableData(tableData):undefined,nativeTitle:nativeTitle||undefined,actionLabel:actionLabel||undefined,shellChrome:shellChrome?copyChrome(shellChrome):undefined,targetScreen:n.targetScreen||""};
}
/** Only declarative, non-recursive native definitions; no JS or external code. */
function readComponentDefinition(definition:StudioComponentDefinition|undefined,ancestors:readonly string[]=[]):CanonicalComposition{
 if(!definition||!/^component\.composed\.[0-9a-f-]{36}$/.test(definition.key)||!/^\d+$/.test(definition.revision)||Number(definition.revision)<1||typeof definition.source!=="string"||definition.source.length>250000)throw Error("Invalid reusable definition identity");
 if(ancestors.length>=8||ancestors.includes(definition.key))throw Error("Cyclic or too deeply nested reusable component");
 const raw=JSON.parse(definition.source);
 if(!Array.isArray(raw?.nodes)||raw.nodes.length<1||raw.nodes.length>250||raw.nodes.some((n:StudioNode)=>!n||n.componentKey==="component.architect-shell"||n.componentKey==="layout.workspace-page"||n.targetScreen))throw Error("Reusable definitions must contain only standalone native components");
 return decodeCompositionSource(definition.source,[...ancestors,definition.key]);
}
export function reusableComponentSource(frame:StudioFrame,nodes:StudioNode[],id:string,name:string):string{
 const root=nodes.find(n=>n.id===id);if(!root)throw Error("Select a component root");
 const ids=descendants(nodes,id);
 const source=exportCompositionSource({...frame,name:name.trim().slice(0,64),sourceLink:undefined},nodes.filter(n=>ids.has(n.id)).map(n=>({...n,screen:name.trim().slice(0,64),...(n.id===id?{parentId:undefined,slot:undefined}:{})})));
 readComponentDefinition({key:"component.composed.00000000-0000-0000-0000-000000000000",revision:"1",source});
 return source;
}
function componentAvailable(node:StudioNode,catalogue:StudioCatalogueItem[]){
 if(node.componentKey==="component.composed")return catalogue.some(item=>item.definition?.key===node.definition?.key&&item.definition?.revision===node.definition?.revision&&item.definition?.source===node.definition?.source&&item.available!==false);
 return catalogue.some(item=>item.key===node.componentKey&&item.revision===node.componentRevision&&item.available!==false);
}
function instanceNodes(n:StudioNode){
 const definition=readComponentDefinition(n.definition),root=definition.nodes.find(x=>!x.parentId)!;
 const ids=new Map(definition.nodes.map(x=>[x.id,x.id===root.id?n.id:stableInstanceId(n.id+":"+x.id)]));
 return {...definition,nodes:definition.nodes.map(x=>({...x,id:ids.get(x.id)!,parentId:x.parentId?ids.get(x.parentId):undefined}))};
}
function instanceActionIds(n:StudioNode):string[]{
 return instanceNodes(n).nodes.flatMap(child=>child.componentKey==="component.composed"?instanceActionIds(child).map(id=>n.id+":"+id):[...(actionKeys.includes(child.componentKey||"")?[n.id+":"+(child.actionLabel||child.label)]:[]),...(child.componentKey==="component.search-field"?[n.id+":"+(child.actionLabel||child.label)+":filter"]:[])]);
}
function stableInstanceId(key:string){const parts=[2166136261,2246822507,3266489909,668265263].map(seed=>{let h=seed;for(const c of key)h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;return h.toString(16).padStart(8,"0");}).join("");return parts.slice(0,8)+"-"+parts.slice(8,12)+"-"+parts.slice(12,16)+"-"+parts.slice(16,20)+"-"+parts.slice(20,32);}
export function workspaceComposition(includeShell=true):StudioDocument{
 // This is the source of the production no-project Workspace page, not a
 // manually recreated visual specimen. The application consumes it below.
 const frame:StudioFrame={name:"Workspace",width:1320,height:850,background:"",compositionVersion:1};
 const page="29190001-2026-4dec-8000-000000000001",body="29190001-2026-4dec-8000-000000000002",shell="29190001-2026-4dec-8000-000000000004";
 const base={value:"",variant:"secondary" as const,state:"Default",screen:frame.name,componentRevision:"1",targetScreen:"",rect:{x:0,y:0,width:1,height:1}};
 return {frames:[frame],initialScreen:frame.name,nodes:[
  ...(includeShell?[{...base,id:shell,kind:"Frame",label:"Workspace",componentKey:"component.architect-shell",expanded:false,nativeTitle:"overview"}]:[]),
  {...base,id:page,kind:"Frame",label:"Overview",componentKey:"layout.workspace-page",nativeTitle:"knowledge-page",...(includeShell?{parentId:shell,slot:"body"}:{})},
  {...base,id:body,kind:"Frame",label:"Workspace content",componentKey:"component.layout",nativeTitle:"knowledge-workspace",parentId:page,slot:"body"},
  {...base,id:"29190001-2026-4dec-8000-000000000003",kind:"Card",label:"No project selected",componentKey:"component.workspace-empty",icon:"workbench",parentId:body,slot:"body"}
 ]};
}
/** Source-defined UI/UX catalogue. The owner supplies visible data and
 * symbolic actions; the same editable nodes are used by the running route. */
export type CatalogueNativeDetail={name:string;key:string;revision:string|null;archived:boolean;theme:"Current"|"Light"|"Dark";saveDisabled:boolean;canDesign:boolean;hasConcept:boolean};
export type CatalogueCompositionData={discoverAvailable?:boolean;viewport?:{width:number;height:number};detail?:CatalogueNativeDetail;projectName:string;chrome:ArchitectShellChrome;expanded:boolean;query:string;archived:boolean;subtype:string;types:readonly string[];filters:readonly {label:string;value:string}[];items:readonly {id:string;name:string;type:string;matches:readonly string[]}[];selectedId?:string;more:boolean;busy:boolean;blocked:boolean;dirty:boolean;message:string;error:string};
export function catalogueComposition(data:CatalogueCompositionData,scope:"screen"|"page"|"rail"="screen"):StudioDocument{
 const frame:StudioFrame={name:data.detail?("UI/UX "+data.detail.name).slice(0,64):"UI/UX catalogue",width:data.viewport?.width||1320,height:data.viewport?.height||850,background:"",compositionVersion:1},nodes:StudioNode[]=[];
 function stableId(key:string){const parts=[2166136261,2246822507,3266489909,668265263].map(seed=>{let h=seed;for(const c of key)h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;return h.toString(16).padStart(8,"0");}).join("");return parts.slice(0,8)+"-"+parts.slice(8,12)+"-"+parts.slice(12,16)+"-"+parts.slice(16,20)+"-"+parts.slice(20,32);}
 function put(key:string,componentKey:string,label:string,parentId?:string,props:Partial<StudioNode>={}){
  const id=stableId("architect.catalogue.v1:"+key);nodes.push({id,kind:compositionKinds[componentKey],label,value:"",variant:"secondary",state:"Default",screen:frame.name,componentKey,componentRevision:"1",targetScreen:"",rect:{x:0,y:0,width:1,height:1},...(parentId?{parentId,slot:"body"}:{}),...props});return id;
 }
 const shell=scope==="screen"?put("shell","component.architect-shell",data.projectName,undefined,{value:"project",expanded:data.expanded,nativeTitle:"ui-ux",shellChrome:copyChrome(data.chrome)}):undefined;
 const page=scope!=="rail"?put("page","layout.workspace-page","UI/UX",shell,{nativeTitle:"architecture-dialog",value:"catalogue:library"}):undefined;
 if(page){
  put("gallery-tab","component.button","Design gallery",page,{slot:"actions",actionLabel:"workspace-tab:catalogue:gallery",state:data.blocked||data.dirty?"Disabled":"Default"});
  put("library-tab","component.button","Design library",page,{slot:"actions",actionLabel:"workspace-tab:catalogue:library"});
 }
 const layout=page?put("layout","component.layout","Catalogue layout",page,{nativeTitle:"arch-layout"}):undefined;
 const rail=put("rail","component.layout","Architecture records",layout,{nativeTitle:"arch-list"});
 const header=put("header","component.collection-header","UI/UX catalogue",rail,{value:"New entity",actionLabel:"create",state:data.blocked?"Disabled":"Default"});
 if(data.discoverAvailable)put("discover","component.button","Discover UI",header,{presentation:"icon",icon:"search",actionLabel:"catalogue:discover",state:data.blocked||data.dirty?"Disabled":"Default"});
 put("seed","component.button","Import Architect UI catalogue",header,{presentation:"icon",icon:"library",actionLabel:"seed",state:data.blocked||data.dirty?"Disabled":"Default"});
 const transfer=put("transfer","component.action-menu","Catalogue transfer",header,{state:data.blocked||data.dirty?"Disabled":"Default"});
 if(!data.detail&&!data.selectedId)put("catalogue-design","component.button","Design catalogue from source",header,{presentation:"icon",icon:"lab",actionLabel:"catalogue:design",state:data.blocked?"Disabled":"Default"});
 for(const [id,label,icon] of [["design-pack","Import Architect screen library","library"],["import","Import catalogue bundle","file"],["export","Export catalogue bundle","copy"]])put("transfer:"+id,"component.button",label,transfer,{icon,actionLabel:"transfer:"+id});
 const search=put("search","component.field-label","Search",rail,{nativeTitle:"search"});put("search-icon","component.icon","Search icon",search,{icon:"search"});put("query","component.field-input","Search UI/UX",search,{nativeTitle:"Search UI/UX",value:data.query,actionLabel:"query"});
 const archived=put("archived","component.field-select","Archived entities",rail,{nativeTitle:"collection-filter",value:data.archived?"archived":"active",actionLabel:"archived",state:data.busy?"Disabled":"Default"});put("active","component.field-option","Active entities",archived,{value:"active"});put("archived-option","component.field-option","Archived entities",archived,{value:"archived"});
 const subtype=put("subtype","component.field-select","UI/UX subtype filter",rail,{value:data.subtype,actionLabel:"subtype"});put("all-types","component.field-option","All UI/UX types",subtype);for(const type of data.types)put("type:"+type,"component.field-option",type,subtype,{value:type});
 const usage=put("usage","component.accordion","Usage filters",rail);
 for(const filter of data.filters){const field=put("filter:"+filter.label,"component.field-label",filter.label,usage,{value:filter.label});put("filter-input:"+filter.label,"component.field-input","Usage "+filter.label.toLowerCase()+" filter",field,{value:filter.value,actionLabel:"filter:"+filter.label});}
 for(const item of data.items){const row=put("row:"+item.id,"component.list-row",item.name,rail,{actionLabel:"select:"+item.id,selected:item.id===data.selectedId,state:data.busy?"Disabled":"Default"});put("row-name:"+item.id,"component.text",item.name,row,{textRole:"strong"});put("row-type:"+item.id,"component.text",item.type,row,{textRole:"small"});item.matches.forEach((match,i)=>put("row-match:"+item.id+":"+i,"component.text",match,row,{textRole:"small"}));}
 if(data.more)put("more","component.button","More entities",rail,{actionLabel:"more"});
 if(data.query&&!data.items.length)put("no-results","component.text","No results",rail,{textRole:"p",nativeTitle:"muted"});
 if(layout){
  const detail=put("detail","component.layout","Entity detail",layout,{nativeTitle:"arch-detail"});
  if(data.detail){
   const record=data.detail,toolbar=put("record-toolbar","component.record-toolbar",(record.archived?"Archived":record.revision?"Revision "+record.revision:"New entity")+(data.dirty?" · Unsaved":""),detail);
   put("visual","component.toggle-button","Visual",toolbar,{selected:true,icon:"view",actionLabel:"record:visual"});
   if(record.hasConcept)put("concept","component.toggle-button","Concept",toolbar,{selected:false,icon:"lab",actionLabel:"record:concept"});
   put("details","component.toggle-button","Details",toolbar,{selected:false,icon:"document",actionLabel:"record:details"});
   if(record.revision){
    const menu=put("record-menu","component.action-menu","Record actions",toolbar,{state:data.blocked?"Disabled":"Default"});
    for(const [id,label,icon] of [["map","Relationships map","map"],["history","Entity history","clock"],["archive",record.archived?"Restore entity":"Archive entity","archive"]])put("record:"+id,"component.button",label,menu,{icon,actionLabel:"record:"+id});
   }
   if(record.canDesign)put("design-source","component.button","Design from source",toolbar,{icon:"lab",actionLabel:"record:design",state:data.blocked?"Disabled":"Default"});
   if(!record.archived)put("save","component.button","Save entity",toolbar,{icon:"save",variant:"primary",actionLabel:"record:save",state:record.saveDisabled?"Disabled":"Default"});
   const visual=put("visual-body","component.layout","Visual workspace",detail,{nativeTitle:"arch-visual-body"});
   const heading=put("visual-heading","component.layout","Visual heading",visual,{nativeTitle:"arch-visual-heading"});
   put("record-title","component.text",record.name||"Untitled UI element",heading,{textRole:"h2"});
   const controls=put("visual-controls","component.layout","Visual controls",heading,{nativeTitle:"arch-visual-controls"});
   const themeLabel=put("theme-label","component.field-label","Visual theme",controls,{nativeTitle:"edit-label",value:"Visual theme"});
   const theme=put("theme","component.field-select","Visual theme",themeLabel,{value:record.theme,actionLabel:"record:theme"});
   for(const name of ["Current","Light","Dark"])put("theme:"+name,"component.field-option",name,theme,{value:name});
   const surface=put("visual-surface","component.layout","Native visual surface",visual,{nativeTitle:"arch-visual-surface"});
   const surfaceControls=put("surface-controls","component.layout","Native controls",surface,{nativeTitle:"arch-visual-controls"});
   put("identity","component.text","Native component · compiled Architect UI",surfaceControls,{textRole:"small",nativeTitle:"arch-visual-identity"});
   put("full","component.button","Full screen component",surfaceControls,{icon:"maximize",actionLabel:"record:full"});
   put("native-component","component.native-component-preview","Native component preview",surface,{value:record.key,nativeTitle:record.theme.toLowerCase()});
  }else put("empty","component.workspace-empty",data.items.length?"Select an entity":"No entities",detail,{icon:"map"});
  if(data.message)put("message","component.text",data.message,detail,{textRole:"p",nativeTitle:"status"});
  if(data.error)put("error","component.text",data.error,detail,{textRole:"p",nativeTitle:"alert"});
 }
 return {frames:[frame],initialScreen:frame.name,nodes};
}
/** Chronology is an actual production composition. Controller state and
 * navigation remain outside the presentation source. */
export type ChronologyCompositionData={projectName:string;chrome:ArchitectShellChrome;expanded:boolean;viewport?:{width:number;height:number};busy:boolean;archived:boolean;loaded:boolean;more:boolean;items:readonly {id:string;title:string;kind:string;summary:string;provenance:string;date:string|null;superseded:boolean;sourceUrl?:string|null}[]};
export function chronologyComposition(data:ChronologyCompositionData,includeShell=true):StudioDocument{
 const frame:StudioFrame={name:"Chronology",width:data.viewport?.width||1320,height:data.viewport?.height||850,background:"",compositionVersion:1},nodes:StudioNode[]=[];
 function put(key:string,componentKey:string,label:string,parentId?:string,props:Partial<StudioNode>={}){
  const id=stableInstanceId("architect.chronology.v1:"+key);
  nodes.push({id,kind:compositionKinds[componentKey],label,value:"",variant:"secondary",state:"Default",screen:frame.name,componentKey,componentRevision:"1",targetScreen:"",rect:{x:0,y:0,width:1,height:1},...(parentId?{parentId,slot:"body"}:{}),...props});return id;
 }
 const shell=includeShell?put("shell","component.architect-shell",data.projectName,undefined,{value:"project",expanded:data.expanded,nativeTitle:"timeline",shellChrome:copyChrome(data.chrome)}):undefined;
 const page=put("page","layout.workspace-page","Chronology",shell,{value:"overview:timeline"});
 for(const [id,label,icon] of [["overview","Dashboard","map"],["collaboration","Work items","tasks"],["chat","Chat Coordinator","chat"],["timeline","Chronology","clock"]]){
  put("tab:"+id,"component.button",label,page,{slot:"actions",actionLabel:"workspace-tab:overview:"+id,icon,state:data.busy?"Disabled":"Default"});
 }
 const tools=put("tools","component.layout","Chronology actions",page,{nativeTitle:"context-tools"});
 put("new","component.button","New event",tools,{variant:"primary",presentation:"icon",icon:"add",state:data.busy?"Disabled":"Default",actionLabel:"chronology:new"});
 put("archive","component.checkbox","Archived records",tools,{selected:data.archived,actionLabel:"chronology:archive"});
 put("refresh","component.button","Refresh chronology",tools,{actionLabel:"chronology:refresh"});
 put("design","component.button","Design chronology from source",tools,{presentation:"icon",icon:"lab",state:data.busy||!data.loaded?"Disabled":"Default",actionLabel:"chronology:design"});
 for(const item of data.items){
  const row=put("row:"+item.id,"component.list-row",item.title,page,{actionLabel:"chronology:select:"+item.id});
  put("title:"+item.id,"component.text",item.title,row,{textRole:"strong"});
  put("details:"+item.id,"component.text",(item.date||"Unknown date")+" · "+item.kind+" · "+item.provenance+(item.sourceUrl?" · GitHub":"")+(item.superseded?" · superseded":""),row,{textRole:"small"});
  if(item.summary.trim())put("summary:"+item.id,"component.text",item.summary,row,{textRole:"p"});
 }
 if(data.loaded&&!data.items.length)put("empty","component.text","No editorial events or decisions.",page,{textRole:"p"});
 if(data.more)put("more","component.button","More chronology",page,{actionLabel:"chronology:more"});
 return {frames:[frame],initialScreen:frame.name,nodes};
}
export function exportCompositionSource(frame:StudioFrame,nodes:StudioNode[]):string{
 const issues=compositionIssues(frame,nodes);if(issues.length)throw Error(issues.join("; "));
 return JSON.stringify({format:compositionFormat,library:ucsRegistry.library,frame:{name:frame.name,width:frame.width,height:frame.height,background:"",compositionVersion:1},nodes:nodes.map(canonicalNode)},null,2);
}
export function importCompositionSource(source:string):{frame:StudioFrame;nodes:StudioNode[]}{return decodeCompositionSource(source,[]);}
function decodeCompositionSource(source:string,ancestors:readonly string[]):{frame:StudioFrame;nodes:StudioNode[]}{
 const data=JSON.parse(source);
 if(!data||typeof data!=="object"||data.format!==compositionFormat||data.library!==ucsRegistry.library||!data.frame||!Array.isArray(data.nodes)||data.nodes.some((n:unknown)=>!n||typeof n!=="object"||Array.isArray(n)))throw Error("Expected an Architect UCS v1 source document");
 const frame=data.frame as StudioFrame,nodes=data.nodes as StudioNode[];
 const issues=compositionIssues(frame,nodes,ancestors);if(issues.length)throw Error(issues.join("; "));
 return {frame:{name:frame.name,width:frame.width,height:frame.height,background:"",compositionVersion:1},nodes:nodes.map(canonicalNode)};
}
/** Conservative three-way synchronization of trusted canonical data. No
 * code evaluation, repository writes, generated JSX inversion or silent
 * conflict resolution. A caller must supply the actual common baseline. */
type CanonicalComposition=ReturnType<typeof importCompositionSource>;
function reconcileComposition(baseText:string,designText:string,sourceText:string):CanonicalComposition{
 const base=importCompositionSource(baseText),design=importCompositionSource(designText),source=importCompositionSource(sourceText);
 const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
 const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
 const conflicts:string[]=[];
 function mergeValue(base:unknown,design:unknown,source:unknown,path:string):unknown{
  if(same(design,source))return design;
  if(same(base,design))return source;
  if(same(base,source))return design;
  if(object(base)&&object(design)&&object(source)){
   const out:Record<string,unknown>={};
   for(const key of new Set([...Object.keys(base),...Object.keys(design),...Object.keys(source)])){
    // All keys come from canonicalNode or normalized frame, but also avoid
    // inherited properties if the schema expands in the future.
    if(["__proto__","constructor","prototype"].includes(key)){conflicts.push(path+"."+key);continue;}
    const v=mergeValue(base[key],design[key],source[key],path+"."+key);
    if(v!==undefined)out[key]=v;
   }
   return out;
  }
  conflicts.push(path);return design;
 }
 const root=(d:CanonicalComposition)=>d.nodes.find(n=>!n.parentId)?.id;
 if(root(base)!==root(design)||root(base)!==root(source))throw Error("Source conflict: common root instance ID is required");
 const frame=mergeValue(base.frame,design.frame,source.frame,"frame") as StudioFrame;
 // Screen names are derived from the merged frame, rather than producing a
 // conflict for every node on a screen rename.
 const index=(d:CanonicalComposition)=>new Map(d.nodes.map(n=>[n.id,{...canonicalNode(n),screen:undefined}]));
 const b=index(base),d=index(design),t=index(source),merged=new Map<string,StudioNode>();
 for(const id of new Set([...b.keys(),...d.keys(),...t.keys()])){
  const node=mergeValue(b.get(id),d.get(id),t.get(id),"instance "+id) as StudioNode|undefined;
  if(node)merged.set(id,{...node,screen:frame.name});
 }
 // Preserve authored slot order. Concurrent structural edits are reported
 // as conflicts when their sequence is ambiguous, not guessed from pixels.
 const sequence=(d:CanonicalComposition)=>d.nodes.map(n=>n.id).filter(id=>merged.has(id));
 const baseOrder=sequence(base),designOrder=sequence(design),sourceOrder=sequence(source);
 let order:string[];
 if(same(designOrder,sourceOrder))order=designOrder;
 else if(same(baseOrder,designOrder))order=sourceOrder;
 else if(same(baseOrder,sourceOrder))order=designOrder;
 else {conflicts.push("instance order");order=designOrder;}
 if(conflicts.length)throw Error("Source conflict: "+conflicts.join("; "));
 const nodes=order.map(id=>merged.get(id)!);
 if(nodes.length!==merged.size)throw Error("Source conflict: unresolved instance ordering");
 return importCompositionSource(exportCompositionSource(frame,nodes));
}
export function linkCompositionSource(document:StudioDocument):StudioDocument{
 const frames=(document.frames||[]).map(frame=>{const nodes=document.nodes.filter(n=>nodeScreen(n)===frame.name);const source=importCompositionSource(exportCompositionSource(frame,nodes));return {...frame,sourceLink:sourceLinkFor(source,source,new Map(nodes.map(n=>[n.id,n.id])))}});
 return {...document,frames};
}
function sourceLinkFor(source:CanonicalComposition,localized:CanonicalComposition,origins:Map<string,string>):StudioSourceLink{
 const baseline=exportCompositionSource(localized.frame,localized.nodes);
 if(new TextEncoder().encode(baseline).length>2_000_000||origins.size>4000)throw Error("Source baseline exceeds supported size");
 return {sourceName:source.frame.name,baseline,origins:[...origins].map(([source,local])=>({source,local}))};
}
function localizedSource(source:CanonicalComposition,name:string,ids:Map<string,string>):CanonicalComposition{
 return {frame:{...source.frame,name},nodes:source.nodes.map(n=>({...n,id:ids.get(n.id)!,parentId:n.parentId?ids.get(n.parentId):undefined,screen:name,targetScreen:n.targetScreen===source.frame.name?name:n.targetScreen}))};
}
function compositionAccepts(parent:StudioNode|undefined,key:string):boolean{
 const child=descriptorFor(key);if(!child)return false;
 if(!parent)return !child.onlyParent;
 const parentKey=parent.componentKey||"",container=descriptorFor(parentKey);
 return !!container?.slots.length&&!child.rootOnly&&(!child.onlyParent||child.onlyParent===parentKey)&&(!container.onlyChildren||container.onlyChildren.includes(key));
}
function compositionLayerOrder(nodes:StudioNode[]):{node:StudioNode;depth:number}[]{
 const out:{node:StudioNode;depth:number}[]=[],seen=new Set<string>(),byParent=new Map<string,StudioNode[]>();
 for(const n of nodes){const key=n.parentId||"";const siblings=byParent.get(key)||[];siblings.push(n);byParent.set(key,siblings);}
 function visit(n:StudioNode,depth:number){if(seen.has(n.id))return;seen.add(n.id);out.push({node:n,depth});for(const child of byParent.get(n.id)||[])visit(child,depth+1);}
 for(const n of byParent.get("")||[])visit(n,0);
 // Invalid or disconnected drafts remain visible and repairable.
 for(const n of nodes)if(!seen.has(n.id))visit(n,0);
 return out;
}
/** Same renderer in both production and Studio. No studio-node/content
 * wrappers, sample data or visual fallback are inserted into the tree. */
type ShellRuntime={chrome:ArchitectShellChrome;expanded:boolean;onExpanded:(v:boolean)=>void;onAction:ArchitectShellAction};
function CompositionShell({node,children,onAction,runtime,darkTheme}:{node:StudioNode;children:ReactNode;onAction:ArchitectShellAction;runtime?:ShellRuntime;darkTheme:boolean}){
 const [expanded,setExpanded]=useState(node.expanded??false),[route,setRoute]=useState(node.nativeTitle||"knowledge");
 useEffect(()=>{setExpanded(node.expanded??false);setRoute(node.nativeTitle||"knowledge");},[node.id,node.expanded,node.nativeTitle]);
 const hasProject=node.value==="project";
 const chrome:ArchitectShellChrome=runtime?.chrome??node.shellChrome??{projects:hasProject?[{id:"preview-project",name:node.label}]:[],selectedProjectId:hasProject?"preview-project":null,moreProjects:false,busy:false,ready:true,backupBusy:false,error:"",message:"",mcpActive:false,remoteActive:false,darkTheme};
 return <ArchitectShell instanceId={node.id} projectName={node.label} expanded={runtime?.expanded??expanded} onExpanded={runtime?.onExpanded??setExpanded} hasProject={hasProject} routes={prototypeRoutes(route,id=>{setRoute(id);onAction(id);})} chrome={{...chrome,darkTheme:runtime?chrome.darkTheme:darkTheme}} onChromeAction={runtime?.onAction??onAction}>{children}</ArchitectShell>;
}
type PageRuntime={onClose:()=>void;canLeave:()=>boolean;closeDisabled:boolean};
function CompositionField({node,children,onAction,controlled}:{node:StudioNode;children:ReactNode;onAction:ArchitectShellAction;controlled:boolean}){
 const [local,setLocal]=useState(node.value);useEffect(()=>setLocal(node.value),[node.id,node.value]);
 const value=controlled?node.value:local,change=(v:string)=>{if(!controlled)setLocal(v);onAction(node.actionLabel||node.label,v);};
 if(node.componentKey==="component.field-select")return <FieldSelect data-composition-id={node.id} className={node.nativeTitle||""} aria-label={node.label} value={value} disabled={node.state==="Disabled"} onChange={e=>change(e.target.value)}>{children}</FieldSelect>;
 return <FieldInput data-composition-id={node.id} aria-label={node.label} placeholder={node.nativeTitle} value={value} disabled={node.state==="Disabled"} onChange={e=>change(e.target.value)}/>;
}
function CompositionControl({node:n,onAction,onNavigate,controlled,children,actions}:{node:StudioNode;onAction:ArchitectShellAction;onNavigate?:(screen:string,action:string)=>void;controlled:boolean;children?:ReactNode;actions?:ReactNode}){
 const [local,setLocal]=useState(n.value),[checked,setChecked]=useState(n.selected??false),[open,setOpen]=useState(n.expanded??true),[filter,setFilter]=useState(n.filterValue||choicesFor(n)[0]?.value||"");
 useEffect(()=>{setLocal(n.value);setChecked(n.selected??false);setOpen(n.expanded??true);setFilter(n.filterValue||choicesFor(n)[0]?.value||"");},[n.id,n.value,n.selected,n.expanded,n.filterValue,n.choices]);
 const value=controlled?n.value:local,selected=controlled?n.selected??false:checked,disabled=n.state==="Disabled",id=n.actionLabel||n.label;
 const change=(v:string)=>{if(!controlled)setLocal(v);onAction(id,v);},toggle=(v:boolean)=>{if(!controlled)setChecked(v);onAction(id,v);};
 const icon=n.icon&&Object.hasOwn(icons,n.icon)?n.icon as IconName:undefined;
 switch(n.componentKey){
  case "component.radio-group":return <RadioGroup instanceId={n.id} label={n.label} options={choicesFor(n).map(c=>c.label)} value={choicesFor(n).find(c=>c.value===value)?.label||""} onChange={label=>change(choicesFor(n).find(c=>c.label===label)!.value)}/>;
  case "component.dropdown":return <Dropdown instanceId={n.id} label={n.label} options={choicesFor(n)} value={value} onChange={change} searchable={n.expanded??false} disabled={disabled}/>;
  case "component.search-field":return <SearchField instanceId={n.id} label={n.label} value={value} onChange={change} filter={controlled?n.filterValue||choicesFor(n)[0].value:filter} filters={choicesFor(n)} onFilter={v=>{if(!controlled)setFilter(v);onAction(id+":filter",v);}}/>;
  case "component.number-field":return <NumberField instanceId={n.id} label={n.label} value={value} onChange={change} {...rangeFor(n)}/>;
  case "component.password-field":return <PasswordField instanceId={n.id} label={n.label} value={local} onChange={v=>{setLocal(v);onAction(id,v);}} disabled={disabled} autoComplete="off"/>;
  case "component.record-title-input":return <RecordTitleInput instanceId={n.id} label={n.label} value={value} onChange={change} maxLength={512}/>;
  case "component.pagination":return <Pagination instanceId={n.id} label={n.label} page={value===""?(n.range?.max===0?0:1):Number(value)} pageCount={n.range?.max??10} onPage={v=>change(String(v))} disabled={disabled}/>;
  case "component.checkbox":return <Checkbox instanceId={n.id} label={n.label} checked={selected} onChange={toggle} disabled={disabled}/>;
  case "component.switch":return <Switch instanceId={n.id} label={n.label} checked={selected} onChange={toggle}/>;
  case "component.toggle-button":return <ToggleButton data-composition-id={n.id} variant={n.variant} size={n.size} presentation={n.presentation} aria-label={n.presentation==="icon"?n.label:undefined} icon={icon} pressed={selected} onToggle={toggle} disabled={disabled}>{n.presentation==="icon"?undefined:n.label}</ToggleButton>;
  case "component.nav-button":return <NavButton data-composition-id={n.id} active={selected} disabled={disabled} onClick={()=>{onAction(id);if(n.targetScreen)onNavigate?.(n.targetScreen,id);}}>{icon&&<Icon name={icon}/>}<Text>{n.label}</Text></NavButton>;
  case "component.text-field":return <TextField instanceId={n.id} label={n.label} value={value} onChange={change} disabled={disabled}/>;
  case "component.field-text-area":return <FieldTextArea data-composition-id={n.id} aria-label={n.label} value={value} onChange={e=>change(e.target.value)} disabled={disabled}/>;
  case "component.text-area":return <TextArea instanceId={n.id} label={n.label} value={value} onChange={change} disabled={disabled}/>;
  case "component.slider":return <Slider instanceId={n.id} label={n.label} value={Number(value)||0} onChange={v=>change(String(v))}/>;
  case "component.selectable-card":return <SelectableCard instanceId={n.id} title={n.label} selected={selected} onSelect={()=>toggle(!selected)}>{children}</SelectableCard>;
  case "component.modal":return <ModalWindow instanceId={n.id} open={controlled?n.expanded??true:open} title={n.label} onClose={()=>{if(!controlled)setOpen(false);onAction(id,false);}} footer={actions}>{children}</ModalWindow>;
  default:return null;
 }
}
function CompositionSecondaryNav({node:n,childrenNodes,controlled,onAction}:{node:StudioNode;childrenNodes:StudioNode[];controlled:boolean;onAction:ArchitectShellAction}){
 const [active,setActive]=useState(n.value);useEffect(()=>setActive(n.value),[n.id,n.value]);
 return <SecondaryNavigation instanceId={n.id} label={n.label} items={childrenNodes.map(item=>({id:item.id,label:item.label,icon:(item.icon||"file") as IconName}))} active={controlled?n.value:active} onSelect={id=>{if(!controlled)setActive(id);const item=childrenNodes.find(c=>c.id===id);onAction(n.actionLabel||n.label,id);if(item)onAction(item.actionLabel||item.label);}}/>;
}
function CompositionRenderer({frame,nodes,hidden=false,onAction=()=>{},onNavigate,shellRuntime,darkTheme=true,controlled=false,pageRuntime,embedded=false}:{frame:StudioFrame;nodes:StudioNode[];hidden?:boolean;onAction?:ArchitectShellAction;onNavigate?:(screen:string,action:string)=>void;shellRuntime?:ShellRuntime;darkTheme?:boolean;controlled?:boolean;pageRuntime?:PageRuntime;embedded?:boolean}){
 const local=nodes.filter(n=>nodeScreen(n)===frame.name),issues=compositionIssues(frame,local);
 if(issues.length)return <Text role="status">{local.length?issues.join("; "):"Insert a root component to start the composition."}</Text>;
 function render(n:StudioNode):ReactNode{
  const children=local.filter(child=>child.parentId===n.id);
  const slot=(name:string)=>children.filter(child=>(child.slot||"body")===name).map(render);
  const body=slot("body"),actions=slot("actions"),icon=n.icon&&Object.hasOwn(icons,n.icon)?n.icon as IconName:undefined;
  const action=()=>{const id=n.actionLabel||n.label;onAction(id);if(n.targetScreen)onNavigate?.(n.targetScreen,id);};
  switch(n.componentKey){
   case "component.composed":{const definition=instanceNodes(n);return <CompositionRenderer key={n.id} frame={definition.frame} nodes={definition.nodes} darkTheme={darkTheme} controlled={false} embedded={!!n.parentId||embedded} onAction={(action,value)=>onAction(n.id+":"+action,value)}/>;}
   case "component.radio-group":case "component.dropdown":case "component.search-field":case "component.number-field":case "component.password-field":case "component.record-title-input":case "component.pagination":case "component.checkbox":case "component.switch":case "component.toggle-button":case "component.nav-button":case "component.text-field":case "component.field-text-area":case "component.text-area":case "component.slider":case "component.selectable-card":case "component.modal":return <CompositionControl key={n.id} node={n} onAction={onAction} onNavigate={onNavigate} controlled={controlled} actions={actions.length?actions:undefined}>{body}</CompositionControl>;
   case "component.tooltip":return <Tooltip key={n.id} instanceId={n.id} text={n.value||n.label} focusable>{body}</Tooltip>;
   case "component.rich-tooltip":return <RichTooltip key={n.id} instanceId={n.id} data={{title:n.label,description:n.value,sections:n.choices?[{fields:n.choices.map(c=>({label:c.label,value:c.value}))}]:undefined}}>{body}</RichTooltip>;
   case "component.interactive-popover":return <InteractivePopover key={n.id} instanceId={n.id} label={n.label}>{body}</InteractivePopover>;
   case "component.armed-action":return <ArmedAction key={n.id} instanceId={n.id} label={n.label} onConfirm={action} disabled={n.state==="Disabled"}/>;
   case "component.split-button":return <SplitButton key={n.id} instanceId={n.id} label={n.label} icon={icon} variant={n.variant} size={n.size} disabled={n.state==="Disabled"} onAction={action} options={children.map(item=>({id:item.id,label:item.label,icon:(item.icon||"file") as IconName,disabled:item.state==="Disabled",onSelect:()=>onAction(item.actionLabel||item.label)}))}/>;
   case "component.overflow-toolbar":return <OverflowToolbar key={n.id} instanceId={n.id} label={n.label} actions={children.map(item=>({id:item.id,label:item.label,icon:(item.icon||"file") as IconName,run:()=>onAction(item.actionLabel||item.label)}))}/>;
   case "component.breadcrumb":return <Breadcrumb key={n.id} instanceId={n.id} label={n.label} items={children.map(item=>({id:item.id,label:item.label,icon:item.icon as IconName|undefined,run:()=>onAction(item.actionLabel||item.label)}))}/>;
   case "component.secondary-navigation":return <CompositionSecondaryNav key={n.id} node={n} childrenNodes={children} controlled={controlled} onAction={onAction}/>;
   case "component.context-menu":return <ActionMenu key={n.id} instanceId={n.id} label={n.label} context disabled={n.state==="Disabled"} actions={children.map(item=>({id:item.id,label:item.label,icon:(item.icon||"file") as IconName,run:()=>onAction(item.actionLabel||item.label)}))}/>;
   case "component.markdown-view":return <MarkdownView key={n.id} instanceId={n.id} label={n.label} source={n.value}/>;
   case "component.icon-button":return <IconButton key={n.id} data-composition-id={n.id} name={icon||"add"} label={n.label} disabled={n.state==="Disabled"} onClick={action}/>;
   case "component.field-counter":return <FieldCounter key={n.id} instanceId={n.id} label={n.label} count={Number(n.value)||0} max={n.range?.max}/>;
   case "component.filter-chip":return <FilterChip key={n.id} instanceId={n.id} label={n.label} disabled={n.state==="Disabled"} onRemove={action}/>;
   case "component.connection-dot":return <ConnectionDot key={n.id} instanceId={n.id} className={n.selected?"online":""}/>;
   case "component.form":return <Form key={n.id} data-composition-id={n.id} onSubmit={event=>{event.preventDefault();action();}}>{body}</Form>;
   case "component.field-group":return <FieldGroup key={n.id} data-composition-id={n.id} disabled={n.state==="Disabled"}>{body}</FieldGroup>;
   case "component.scrollable-content":return <ScrollableContent key={n.id} instanceId={n.id} label={n.label}>{body}</ScrollableContent>;
   case "component.read-only-value":return <ReadOnlyValue key={n.id} instanceId={n.id} label={n.label} value={n.value}/>;
   case "component.setting-row":return <SettingRow key={n.id} instanceId={n.id} label={n.label}>{body}</SettingRow>;
   case "component.status-badge":return <StatusBadge key={n.id} instanceId={n.id} label={n.label} tone={n.tone}/>;
   case "component.tag":return <Tag key={n.id} instanceId={n.id}>{n.label}</Tag>;
   case "component.progress-bar":return <ProgressBar key={n.id} instanceId={n.id} label={n.label} value={Number(n.value)||0}/>;
   case "component.banner":return <Banner key={n.id} instanceId={n.id} title={n.label} message={n.value} tone={n.tone as "info"|"success"|"warning"|"danger"|undefined} action={actions.length?actions:undefined} onDismiss={n.actionLabel?action:undefined}/>;
   case "component.empty-state":return <EmptyState key={n.id} instanceId={n.id} icon={icon} message={n.label} description={n.value} action={actions.length?actions:undefined}/>;
   case "component.scroll-region":return <ScrollRegion key={n.id} instanceId={n.id} label={n.label}>{body}</ScrollRegion>;
   case "component.split-pane":return <SplitPane key={n.id} instanceId={n.id} label={n.label} resizable={n.expanded??true} first={slot("first")} second={slot("second")}/>;
   case "component.data-table":{const data=n.tableData||defaultTableData();return <DataTable key={n.id} instanceId={n.id} columns={data.columns} rows={data.rows}/>;}
   case "component.loading-badge":return <LoadingBadge key={n.id} instanceId={n.id} label={n.label} progress={n.value===""?undefined:Number(n.value)}/>;
   case "component.loading-state":return <LoadingState key={n.id} instanceId={n.id} label={n.label} kind={n.value==="skeleton"?"skeleton":"spinner"}/>;
   case "component.native-component-preview":return <NativeComponentPreview key={n.id} instanceId={n.id} componentKey={n.value} theme={n.nativeTitle==="light"?"light":n.nativeTitle==="dark"?"dark":"current"}/>;
   case "component.record-toolbar":return <RecordToolbar key={n.id} instanceId={n.id} label={n.label}>{body}</RecordToolbar>;
   case "component.record-body":return <RecordBody key={n.id} instanceId={n.id}>{body}</RecordBody>;
   case "component.architect-shell":return <CompositionShell key={n.id} node={n} runtime={shellRuntime} darkTheme={darkTheme} onAction={onAction}>{body}</CompositionShell>;
   case "layout.workspace-page":{
    const actionNodes=children.filter(item=>item.slot==="actions");
    const tabNodes=actionNodes.filter(item=>item.actionLabel?.startsWith("workspace-tab:"));
    const visibleActions=actionNodes.filter(item=>!tabNodes.includes(item)).map(render);
    return <WorkspacePage key={n.id} instanceId={n.id} title={n.label} managed={!!pageRuntime}
     onClose={pageRuntime?.onClose} canLeave={pageRuntime?.canLeave} closeDisabled={pageRuntime?.closeDisabled}
     hidden={hidden&&!n.parentId} className={n.nativeTitle||""} headerActions={visibleActions.length?visibleActions:undefined}
     tabs={tabNodes.length?{label:n.label==="Chronology"?"Overview views":n.label+" views",active:n.value,
      tabs:tabNodes.map(item=>({id:item.actionLabel!.slice(14),label:item.label,icon:item.icon as IconName|undefined,disabled:item.state==="Disabled"})),
      onSelect:id=>onAction(id)}:undefined}>{body}</WorkspacePage>;
   }
   case "component.layout":return n.layout?<AutoLayout key={n.id} instanceId={n.id} layout={n.layout} root={!n.parentId&&!embedded}>{body}</AutoLayout>:<Layout key={n.id} data-composition-id={n.id} as={["arch-list","arch-detail"].includes(n.nativeTitle||"")?"section":"div"} aria-label={n.nativeTitle==="arch-list"?"Architecture records":n.nativeTitle==="arch-visual-body"?"Visual workspace":undefined} className={n.nativeTitle||""}>{body}</Layout>;
   case "component.workspace-empty":return <WorkspaceEmpty key={n.id} instanceId={n.id} icon={icon||"folder"} message={n.label}/>;
   case "component.panel":return <Panel key={n.id} instanceId={n.id} title={n.label} collapsible={n.collapsible} defaultOpen={n.expanded??true} actions={actions.length?actions:undefined}>{body.length?body:n.value}</Panel>;
   case "component.button":return <NativeButton key={n.id} instanceId={n.id} label={n.label} variant={n.variant} size={n.size} icon={n.icon} presentation={n.presentation} state={n.state} onAction={action}/>;
   case "component.button-group":return <ButtonGroup key={n.id} instanceId={n.id} label={n.label}>{body}</ButtonGroup>;
   case "component.text":return <Text key={n.id} data-composition-id={n.id} as={n.textRole||"p"} className={["muted","arch-visual-identity"].includes(n.nativeTitle||"")?n.nativeTitle:""} role={n.nativeTitle==="status"||n.nativeTitle==="alert"?n.nativeTitle:undefined}>{n.label}</Text>;
   case "component.divider":return <Divider key={n.id} instanceId={n.id}/>;
   case "component.collection-header":return <CollectionHeader key={n.id} instanceId={n.id} label={n.label} addLabel={n.value} onAdd={n.actionLabel?action:undefined} disabled={n.state==="Disabled"}>{body}</CollectionHeader>;
   case "component.field-label":return <FieldLabel key={n.id} data-composition-id={n.id} className={n.nativeTitle||""}>{n.value}{body}</FieldLabel>;
   case "component.field-input":case "component.field-select":return <CompositionField key={n.id} node={n} onAction={onAction} controlled={controlled}>{body}</CompositionField>;
   case "component.field-option":return <FieldOption key={n.id} data-composition-id={n.id} value={n.value}>{n.label}</FieldOption>;
   case "component.accordion":return <AccordionSection key={n.id} instanceId={n.id} label={n.label} defaultOpen={n.expanded??false}>{body}</AccordionSection>;
   case "component.list-row":return <ListRow key={n.id} data-composition-id={n.id} selected={n.selected} disabled={n.state==="Disabled"} onClick={action}>{body}</ListRow>;
   case "component.icon":return <Icon key={n.id} instanceId={n.id} name={icon||"file"}/>;
   case "component.action-menu":return <ActionMenu key={n.id} instanceId={n.id} label={n.label} disabled={n.state==="Disabled"} actions={children.map(item=>({id:item.id,label:item.label,icon:(item.icon&&Object.hasOwn(icons,item.icon)?item.icon:"file") as IconName,run:()=>onAction(item.actionLabel||item.label)}))}/>;
   default:return null; // rejected by compositionIssues before rendering
  }
 }
 return <>{render(local.find(n=>!n.parentId)!)}</>;
}

/** Apply controller-owned data only. Stable identity, layout and action
 * definitions remain in canonical source and cannot be changed by data. */
export function bindCompositionData(frame:StudioFrame,nodes:StudioNode[],bindings:Readonly<Record<string,unknown>>={}):StudioNode[]{
 const known=new Set(nodes.map(n=>n.id));
 for(const id of Object.keys(bindings))if(!known.has(id))throw Error("Unknown composition binding: "+id);
 const bound=nodes.map(n=>{
  const supplied=Object.hasOwn(bindings,n.id)?bindings[n.id]:undefined;
  if(supplied===undefined)return n;
  if(!supplied||typeof supplied!=="object"||Array.isArray(supplied))throw Error("Invalid composition binding: "+n.id);
  const props=Object.entries(supplied),descriptor=descriptorFor(n.componentKey||"");
  const allowed=["label","value","state",...["selected","expanded","shellChrome","tableData","choices","range","filterValue"].filter(key=>descriptor?.props.includes(key))];
  for(const [key,value] of props){
   if(!allowed.includes(key))throw Error("Cannot bind structural property "+key);
   if(["label","value","state"].includes(key)&&typeof value!=="string"||["selected","expanded"].includes(key)&&typeof value!=="boolean"||key==="shellChrome"&&(!value||typeof value!=="object"||!validChrome(value as ArchitectShellChrome)))throw Error("Invalid binding "+key+": "+n.id);
  }
  return {...n,...Object.fromEntries(props)};
 });
 const issues=compositionIssues(frame,bound);if(issues.length)throw Error(issues.join("; "));
 return bound;
}
/** Generate an integration module, not a second renderer. All strings are
 * escaped data; the module is compiled by the owner's external build. */
const flowFormat="architect-composition-flow-v1";
export function exportCompositionFlow(document:StudioDocument):string{
 const frames=document.frames||[];
 if(!frames.length||frames.length>128||new Set(frames.map(f=>f.name)).size!==frames.length||frames.some(f=>f.compositionVersion!==1))throw Error("Flow requires unique canonical screens");
 const names=new Set(frames.map(f=>f.name)),ids=new Set<string>();
 if(!document.initialScreen||!names.has(document.initialScreen))throw Error("Unknown flow start screen");
 for(const node of document.nodes){if(ids.has(node.id)||!node.screen||!names.has(node.screen)||node.targetScreen&&!names.has(node.targetScreen))throw Error("Invalid flow identity or transition: "+node.label);ids.add(node.id);}
 const screens=frames.map(frame=>JSON.parse(exportCompositionSource(frame,document.nodes.filter(n=>nodeScreen(n)===frame.name))));
 return JSON.stringify({format:flowFormat,library:ucsRegistry.library,initialScreen:document.initialScreen,screens},null,2);
}
export function importCompositionFlow(source:string):StudioDocument{
 const data=JSON.parse(source);
 if(!data||data.format!==flowFormat||data.library!==ucsRegistry.library||!Array.isArray(data.screens)||data.screens.length<1||data.screens.length>128)throw Error("Expected an Architect UCS flow document");
 const screens=data.screens.map((entry:unknown)=>importCompositionSource(JSON.stringify(entry))) as CanonicalComposition[];
 const document={frames:screens.map(s=>s.frame),nodes:screens.flatMap(s=>s.nodes),initialScreen:data.initialScreen};
 exportCompositionFlow(document);
 return document;
}
export function exportCompositionFlowIntegration(document:StudioDocument):string{
 const source=exportCompositionFlow(document);
 const screens=(document.frames||[]).map(f=>f.name);
 const screenType=screens.map(name=>JSON.stringify(name)).join(" | ");
 return [
  "// Generated canonical native flow. Controllers and data services stay outside.",
  'import { useState } from "react";',
  'import { importCompositionFlow, renderComposition, bindCompositionData } from "./ui/index.js";',
  "export const source = "+JSON.stringify(source)+";",
  "export const composition = importCompositionFlow(source);",
  "export type ScreenId = "+screenType+";",
  'export function Flow({bindings = {}, onAction, darkTheme = true}: {bindings?: Readonly<Record<string, unknown>>; onAction: (id: string, value?: string | boolean) => void; darkTheme?: boolean}) {',
  '  const [active, setActive] = useState<ScreenId>(composition.initialScreen as ScreenId);',
  '  const frame = composition.frames!.find(f => f.name === active)!;',
  '  const nodes = composition.nodes.filter(n => n.screen === active);',
  '  const localBindings = Object.fromEntries(nodes.filter(n => Object.hasOwn(bindings, n.id)).map(n => [n.id, bindings[n.id]]));',
  '  return renderComposition({frame, nodes: bindCompositionData(frame, nodes, localBindings), controlled: true, darkTheme, onAction, onNavigate: screen => setActive(screen as ScreenId)});',
  '}',""
 ].join("\n");
}
export function exportCompositionIntegration(frame:StudioFrame,nodes:StudioNode[]):string{
 const source=exportCompositionSource(frame,nodes);
 const actions=new Set<string>();
 for(const n of nodes){
  if(n.componentKey==="component.composed"){for(const action of instanceActionIds(n))actions.add(action);}
  if(actionKeys.includes(n.componentKey||"")&&(n.componentKey!=="component.collection-header"||n.actionLabel))actions.add(n.actionLabel||n.label);
  if(n.componentKey==="component.search-field")actions.add((n.actionLabel||n.label)+":filter");
  if(n.componentKey==="component.architect-shell"){
   for(const route of architectRouteOptions())actions.add(route.id);
   for(const id of ["new-project","import-project","select-project","more-projects","dismiss","retry","theme","settings","minimize","maximize","close"])actions.add(id);
  }
 }
 const ids=[...actions].sort().map(id=>JSON.stringify(id)).join(" | ")||"never";
 const fields=nodes.map(n=>{
  const d=descriptorFor(n.componentKey||"")!;
  const state=d.states.map(v=>JSON.stringify(v)).join(" | ");
  const props=["label?: string","value?: string","state?: "+state];
  for(const key of ["selected","expanded"])if(d.props.includes(key))props.push(key+"?: boolean");
  if(d.props.includes("shellChrome"))props.push("shellChrome?: ArchitectShellChrome");
  if(d.props.includes("choices"))props.push("choices?: NonNullable<StudioNode[\"choices\"]>");
  if(d.props.includes("range"))props.push("range?: NonNullable<StudioNode[\"range\"]>");
  if(d.props.includes("filterValue"))props.push("filterValue?: string");
  if(d.props.includes("tableData"))props.push("tableData?: NonNullable<StudioNode[\"tableData\"]>");
  return "  "+JSON.stringify(n.id)+"?: { "+props.join("; ")+" };";
 }).join("\n");
 return [
  "// Generated from canonical UCS source. Do not edit the renderer or controller here.",
  'import { importCompositionSource, renderComposition, bindCompositionData, type ArchitectShellChrome, type StudioNode } from "./ui/index.js";',
  "export const source = "+JSON.stringify(source)+";",
  "export const composition = importCompositionSource(source);",
  "export type ActionId = "+ids+";",
  "export type Bindings = {\n"+fields+"\n};",
  "export function Screen({bindings = {}, onAction, darkTheme = true, onNavigate}: {bindings?: Bindings; onAction: (id: ActionId, value?: string | boolean) => void; darkTheme?: boolean; onNavigate?: (screen: string, action: string) => void}) {",
  "  const nodes = bindCompositionData(composition.frame, composition.nodes, bindings);",
  "  return renderComposition({frame: composition.frame, nodes, controlled: true, darkTheme, onNavigate, onAction: (id, value) => onAction(id as ActionId, value)});",
  "}",
  ""
 ].join("\n");
}
/** Public runtime function, not an authorable visual component. */
export function renderComposition(props:Parameters<typeof CompositionRenderer>[0]){return <CompositionRenderer {...props}/>;}
function CompositionCanvas({frame,nodes,edit,selected,onSelect,onAction,onNavigate,darkTheme}:{frame:StudioFrame;nodes:StudioNode[];edit:boolean;selected:string[];onSelect?:(id:string,multi:boolean)=>void;onAction?:(label:string)=>void;onNavigate?:(screen:string,action:string)=>void;darkTheme:boolean}){
 const host=useRef<HTMLDivElement>(null),[bounds,setBounds]=useState<StudioRect[]>([]);
 useLayoutEffect(()=>{
  if(!edit||!host.current){setBounds([]);return;}
  const root=host.current;
  const elements=Array.from(root.querySelectorAll<HTMLElement>("[data-composition-id]")).filter(e=>selected.includes(e.getAttribute("data-composition-id")||""));
  const measure=()=>{const r=root.getBoundingClientRect(),scale=r.width/root.clientWidth||1;setBounds(elements.map(e=>{const b=e.getBoundingClientRect();return{x:(b.x-r.x)/scale,y:(b.y-r.y)/scale,width:b.width/scale,height:b.height/scale};}));};
  const observer=new ResizeObserver(measure);observer.observe(root);elements.forEach(e=>observer.observe(e));measure();
  return()=>observer.disconnect();
 },[frame,nodes,edit,selected]);
 return <div className="composition-preview-root" ref={host} onClickCapture={edit?e=>{const target=(e.target as Element)?.closest?.("[data-composition-id]")??null;e.preventDefault();e.stopPropagation();if(target&&host.current?.contains(target)){let element:Element|null=target;while(element&&host.current.contains(element)){const id=element.getAttribute("data-composition-id");if(nodes.some(n=>n.id===id)){onSelect?.(id!,e.ctrlKey||e.shiftKey||e.metaKey);break;}element=element.parentElement;}}}:undefined} onKeyDownCapture={edit?e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();e.stopPropagation();}}:undefined}>
  <CompositionRenderer frame={frame} nodes={nodes} onAction={onAction} onNavigate={onNavigate} darkTheme={darkTheme}/>
  {edit&&bounds.map((rect,i)=><div key={i} aria-hidden="true" className="composition-selection-overlay" style={{left:rect.x,top:rect.y,width:rect.width,height:rect.height}}/>)}
 </div>;
}
// The iframe has no src, no executable markup and no script permission.
// Its initial same-origin blank document receives only trusted compiled styles
// and the React portal. Browser media queries and viewport units are now local.
function CompositionViewport({frame,nodes,edit,selected,onSelect,onAction,onNavigate,onEscape,darkTheme}:{frame:StudioFrame;nodes:StudioNode[];edit:boolean;selected:string[];onSelect?:(id:string,multi:boolean)=>void;onAction?:(label:string)=>void;onNavigate?:(screen:string,action:string)=>void;onEscape?:()=>void;darkTheme:boolean}){
 const ref=useRef<HTMLIFrameElement>(null),[mount,setMount]=useState<HTMLElement|null>(null),[failure,setFailure]=useState("");
 const escape=useRef(onEscape);escape.current=onEscape;
 const initialized=useRef<Document|null>(null);
 function prepare(){
  const doc=ref.current?.contentDocument;
  if(!doc||doc.URL!=="about:srcdoc"||!doc.body||!doc.head||initialized.current===doc)return;
  initialized.current=doc;
  try{
   if(doc.compatMode!=="CSS1Compat")throw Error("Composition viewport requires standards mode");
   doc.documentElement.lang=document.documentElement.lang||"en";
   const sheets=Array.from(document.querySelectorAll<HTMLLinkElement|HTMLStyleElement>("link[rel=stylesheet],style"));
   const pending:Promise<void>[]=[];
   for(const sheet of sheets){
    const cloned=doc.importNode(sheet,true);
    if(sheet.tagName==="LINK"){
     const link=cloned as HTMLLinkElement;link.href=(sheet as HTMLLinkElement).href;
     pending.push(new Promise((resolve,reject)=>{link.addEventListener("load",()=>resolve(),{once:true});link.addEventListener("error",()=>reject(Error("Compiled stylesheet unavailable in composition viewport")),{once:true});}));
    }
    doc.head.appendChild(cloned);
   }
   const root=doc.createElement("div");root.id="root";doc.body.appendChild(root);
   doc.addEventListener("keydown",event=>{if(event.key==="Escape"&&escape.current&&!event.defaultPrevented&&!doc.querySelector("dialog[open]")){event.preventDefault();escape.current();}});
   void Promise.all(pending).then(()=>{if(initialized.current===doc)setMount(root);}).catch(error=>{if(initialized.current===doc)setFailure(String(error));});
  }catch(error){setFailure(String(error));}
 }
 useLayoutEffect(()=>{prepare();return()=>{initialized.current=null;};},[]);
 return <><iframe ref={ref} title="Composition viewport" srcDoc={"<!doctype html><html><head><meta charset=\"utf-8\"></head><body></body></html>"} sandbox="allow-same-origin" className="composition-viewport" onLoad={prepare}/>{failure&&<Text role="alert">{failure}</Text>}{mount&&createPortal(<ShellSurface fullLayout appearance={{theme:darkTheme?"dark":"light",density:"comfortable",accent:"blue",scale:{heading:1,description:1,detail:1}}}><CompositionCanvas frame={frame} nodes={nodes} edit={edit} selected={selected} onSelect={onSelect} onAction={onAction} onNavigate={onNavigate} darkTheme={darkTheme}/></ShellSurface>,mount)}</>;
}
function frameTheme(theme:string):"light"|"dark"|"current"{return theme==="Light"?"light":theme==="Dark"?"dark":"current";}
type Transform={id:string;rect:StudioRect};
function StudioStage({frame,nodes,theme,selected=[],zoom=0,edit=false,presentation="fit",onSelect,onTransform,onAction,onEscape}:{frame:StudioFrame;nodes:StudioNode[];theme:string;selected?:string[];zoom?:number;edit?:boolean;presentation?:"fit"|"actual"|"adaptive";onSelect?:(id:string,multi:boolean)=>void;onTransform?:(moves:Transform[])=>void;onAction?:(label:string,target?:string)=>void;onEscape?:()=>void}){
 const host=useRef<HTMLDivElement>(null),[size,setSize]=useState({width:800,height:540}),[moving,setMoving]=useState<Transform[]>([]);
 const drag=useRef<{pointer:number;startX:number;startY:number;scale:number;rects:Transform[];resize:boolean;limits:{x0:number;x1:number;y0:number;y1:number}}|null>(null);
 useLayoutEffect(()=>{const el=host.current;if(!el)return;const update=()=>setSize({width:el.clientWidth,height:el.clientHeight});const observer=new ResizeObserver(update);observer.observe(el);update();return()=>observer.disconnect();},[]);
 const adaptive=presentation==="adaptive"&&!!(frame.layout||frame.compositionVersion)&&!edit;
 const hostPadding=host.current?Number.parseFloat(getComputedStyle(host.current).paddingLeft)*2:24;
 const scale=adaptive||presentation==="actual"?1:zoom||Math.max(.01,Math.min(edit?1:Infinity,(size.width-hostPadding)/frame.width,(size.height-hostPadding)/frame.height));
 const canvasWidth=adaptive?Math.max(1,size.width):frame.width,canvasHeight=adaptive?Math.max(1,size.height):frame.height;
 const local=nodes.filter(n=>nodeScreen(n)===frame.name);
 function begin(e:ReactPointerEvent<HTMLButtonElement>,n:StudioNode,resize:boolean){
  if(e.button!==0)return;e.preventDefault();e.stopPropagation();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);
  const multi=e.ctrlKey||e.metaKey||e.shiftKey;
  onSelect?.(n.id,multi);
  if(multi||n.parentId||frame.layout)return;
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
 const byParent=new Map<string,StudioNode[]>();for(const n of local){const key=n.parentId||"";const list=byParent.get(key)||[];list.push(n);byParent.set(key,list);}
 function renderNode(n:StudioNode,i:number):ReactNode{const flow=!!n.parentId||!!frame.layout,children=byParent.get(n.id)||[],slots=children.length||n.layout?Object.fromEntries(containerSlots(n).flatMap(slot=>{const list=children.filter(child=>(child.slot||"body")===slot);return list.length||slot==="body"&&n.layout?[[slot,<AutoLayout layout={slot==="actions"?{...defaultLayout("row"),padding:0,gap:2}:n.layout||defaultLayout()}>{list.map((child,index)=>renderNode(child,index))}</AutoLayout>]]:[];})):undefined;const rect=moving.find(m=>m.id===n.id)?.rect||n.rect||defaultRect(n,i,frame);const native=!!n.componentKey&&!n.visual, a=native?{}:n.appearance||{},active=selected.includes(n.id);
     const style:CSSProperties={left:flow?undefined:rect.x,top:flow?undefined:rect.y,width:flow&&n.widthMode!=="fixed"&&n.widthMode?undefined:rect.width,height:flow&&n.heightMode!=="fixed"&&n.heightMode?undefined:rect.height,zIndex:flow?undefined:i+1,backgroundColor:color(a.background),color:color(a.color),fontSize:a.fontSize,borderRadius:a.radius,borderColor:color(a.borderColor),borderWidth:a.borderWidth,borderStyle:a.borderWidth?"solid":undefined,fontWeight:a.fontWeight,textAlign:a.align};
     return <div key={n.id} data-node-id={n.id} data-flow={flow||undefined} data-width-mode={n.widthMode||"fixed"} data-height-mode={n.heightMode||"fixed"} data-container={!!slots||undefined} data-kind={n.kind} data-visual={n.visual} data-native-instance={native||undefined} data-instance-mode={n.visual?"observed":native?"native":"concept"} data-selected={active} className="studio-node" style={style}>
      <div className="studio-node-content" inert={edit&&!slots}><StudioNodeContent key={n.id+":"+n.kind+":"+n.value+":"+n.icon+":"+n.size+":"+n.presentation+":"+n.textRole+":"+n.selected+":"+n.expanded+":"+n.collapsible+":"+n.tone+":"+n.componentKey+":"+n.nativeTitle} node={n} slots={slots} onAction={(label,target)=>{if(!edit)onAction?.(label,target);}}/></div>
      {edit&&<button type="button" className="studio-node-select" aria-label={"Select "+n.label} aria-description="Drag to move; drag the bottom-right corner to resize. Arrow keys move; Alt plus arrow keys resize." aria-pressed={active}
       onPointerDown={e=>{const resize=resizeCorner(e,active);e.currentTarget.style.cursor=resize?"nwse-resize":"move";begin(e,n,resize);}}
       {...handlers} onPointerMove={e=>{move(e);if(!drag.current)e.currentTarget.style.cursor=resizeCorner(e,active)?"nwse-resize":"move";}}
       onPointerLeave={e=>{if(!drag.current)e.currentTarget.style.removeProperty("cursor");}}
       onClick={e=>{if(e.detail===0)onSelect?.(n.id,e.ctrlKey||e.shiftKey);}}
       onKeyDown={e=>{
        if(flow||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;e.preventDefault();
        const step=e.altKey?8:e.shiftKey?10:1;
        const dx=e.key==="ArrowLeft"?-step:e.key==="ArrowRight"?step:0,dy=e.key==="ArrowUp"?-step:e.key==="ArrowDown"?step:0;
        onTransform?.([{id:n.id,rect:fitRect(e.altKey?{...rect,width:rect.width+dx,height:rect.height+dy}:{...rect,x:rect.x+dx,y:rect.y+dy},frame)}]);
       }}/>} 
     </div>;
 }
 const roots=frame.compositionVersion===1?[]:(byParent.get("")||[]).map(renderNode);
 return <div className="studio-stage-scroll" ref={host} data-edit={edit} data-adaptive={adaptive||undefined}>
  <div className="studio-stage-size" style={{width:canvasWidth*scale,height:canvasHeight*scale}}>
   <div className="studio-frame" data-preview-theme={frameTheme(theme)} aria-label={"Prototype screen "+frame.name} style={{width:canvasWidth,height:canvasHeight,transform:scale===1?undefined:"scale("+scale+")",backgroundColor:color(frame.background)}}>
    {frame.compositionVersion===1?<CompositionViewport frame={frame} nodes={local} edit={edit} selected={selected} onSelect={onSelect} onAction={label=>onAction?.(label)} onNavigate={(target,label)=>onAction?.(label,target)} onEscape={onEscape} darkTheme={theme==="Dark"||(theme!=="Light"&&host.current?.closest("[data-wb-theme]")?.getAttribute("data-wb-theme")!=="light")}/>:frame.layout?<AutoLayout layout={frame.layout} root>{roots}</AutoLayout>:roots}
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
 const [screen,setScreen]=useState(initial),[last,setLast]=useState(""),[sizing,setSizing]=useState<"fit"|"actual"|"adaptive">("adaptive");
 const frame=frames.find(f=>f.name===screen)||frames[0];
 const body=<div className="studio-player" data-fullscreen={fullscreen}>
  {!fullscreen&&<div className="studio-toolbar"><FieldLabel>Screen<FieldSelect aria-label="Studio playback screen" value={frame.name} onChange={e=>{setScreen(e.target.value);setLast("");}}>{frames.map(f=><FieldOption key={f.name}>{f.name}</FieldOption>)}</FieldSelect></FieldLabel><Button icon="refresh" onClick={()=>{setScreen(initial);setLast("");}}>Reset flow</Button></div>}
  {fullscreen&&<div className="studio-player-sizing"><ButtonGroup label="Preview sizing" joined>{(["fit","actual","adaptive"] as const).map(mode=><Button icon="fit" key={mode} size="small" aria-pressed={sizing===mode} disabled={mode==="adaptive"&&!frame.layout&&!frame.compositionVersion} onClick={()=>setSizing(mode)}>{mode==="fit"?"Fit":mode==="actual"?"100%":"Adaptive"}</Button>)}</ButtonGroup></div>}
  <StudioStage frame={frame} nodes={value.nodes} theme={theme} onEscape={fullscreen?onClose:undefined} presentation={fullscreen?(sizing==="adaptive"&&!frame.layout&&!frame.compositionVersion?"fit":sizing):"fit"} onAction={(label,target)=>{setLast(label);if(target&&frames.some(f=>f.name===target))setScreen(target);}}/>
  {!fullscreen&&last&&<small role="status">Action: {last}</small>}
 </div>;
 return fullscreen?<StudioWindow title="Full screen prototype" presentation onClose={onClose||(()=>{})}>{body}</StudioWindow>:body;
}
function ChoiceEditor({node,onChange}:{node:StudioNode;onChange:(patch:Partial<StudioNode>)=>void}){
 const options=choicesFor(node),[draft,setDraft]=useState(JSON.stringify(options,null,2)),[error,setError]=useState("");
 useEffect(()=>{setDraft(JSON.stringify(options,null,2));setError("");},[node.id,node.choices]);
 return <><FieldLabel>Options JSON<FieldTextArea aria-label="Choice options JSON" rows={6} value={draft} onChange={e=>setDraft(e.target.value)}/></FieldLabel><Button icon="check" size="small" onClick={()=>{try{const choices=JSON.parse(draft);if(!validChoices(choices))throw Error("Use unique option labels and values");onChange({choices,...(node.componentKey==="component.search-field"?{filterValue:choices.some((c:StudioChoice)=>c.value===node.filterValue)?node.filterValue:choices[0].value}:["component.radio-group","component.dropdown"].includes(node.componentKey||"")?{value:choices.some((c:StudioChoice)=>c.value===node.value)?node.value:choices[0].value}:{})});setError("");}catch(e){setError(String(e));}}}>Apply options</Button>{error&&<Text role="alert">{error}</Text>}</>;
}
function TableDataEditor({data,onChange}:{data:StudioTableData;onChange:(data:StudioTableData)=>void}){
 const serialized=JSON.stringify(data,null,2),[draft,setDraft]=useState(serialized),[error,setError]=useState("");
 useEffect(()=>{setDraft(serialized);setError("");},[serialized]);
 return <><FieldLabel>Table data JSON<FieldTextArea aria-label="Table data JSON" rows={8} value={draft} onChange={e=>setDraft(e.target.value)}/></FieldLabel><Button icon="check" size="small" onClick={()=>{try{const next=JSON.parse(draft);if(!validTableData(next))throw Error("Invalid table schema");onChange(copyTableData(next));setError("");}catch(e){setError(String(e));}}}>Apply table data</Button>{error&&<Text role="alert">{error}</Text>}</>;
}
function NumberProperty({label,value,min,max,onChange}:{label:string;value:number;min:number;max:number;onChange:(n:number)=>void}){
 return <FieldLabel>{label}<FieldInput type="number" aria-label={label} min={min} max={max} value={value} onChange={e=>{if(e.target.value!=="")onChange(clamp(Number(e.target.value)||min,min,max));}}/></FieldLabel>;
}
function ColorProperty({label,value,onChange}:{label:string;value:string;onChange:(v:string)=>void}){
 return <div className="studio-color"><FieldLabel>{label}<FieldInput type="color" aria-label={label} value={color(value)||"#808080"} onChange={e=>onChange(e.target.value)}/></FieldLabel><Button icon="refresh" size="small" onClick={()=>onChange("")} disabled={!value}>Reset</Button></div>;
}
function LayoutProperties({value,onChange,prefix}:{value:StudioLayout;onChange:(v:StudioLayout)=>void;prefix:string}){
 return <><FieldLabel>Direction<FieldSelect aria-label={prefix+" direction"} value={value.direction} onChange={e=>onChange({...value,direction:e.target.value as StudioLayout["direction"]})}>{["row","column","grid"].map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>
 <div className="studio-property-grid"><FieldLabel>Gap<FieldSelect aria-label={prefix+" gap"} value={String(value.gap)} onChange={e=>onChange({...value,gap:Number(e.target.value)})}>{[0,1,2,3,4,5].map(v=><FieldOption key={v} value={v}>{[0,4,8,12,16,24][v]} px</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel>Padding<FieldSelect aria-label={prefix+" padding"} value={String(value.padding)} onChange={e=>onChange({...value,padding:Number(e.target.value)})}>{[0,1,2,3,4,5].map(v=><FieldOption key={v} value={v}>{[0,4,8,12,16,24][v]} px</FieldOption>)}</FieldSelect></FieldLabel></div>
 <FieldLabel>Alignment<FieldSelect aria-label={prefix+" alignment"} value={value.align} onChange={e=>onChange({...value,align:e.target.value as StudioLayout["align"]})}>{["start","center","end","stretch"].map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>
 {value.direction==="grid"&&<NumberProperty label={prefix+" columns"} value={value.columns} min={1} max={6} onChange={columns=>onChange({...value,columns})}/>}</>;
}
export function StudioEditor({value,onChange,onClose,catalogue=[],theme="Current",sourceDocuments=[],onPublishComponent,onResolveDefinition}:{value:StudioDocument;onChange:(v:StudioDocument)=>void;onClose:()=>void;catalogue?:StudioCatalogueItem[];theme?:string;sourceDocuments?:StudioDocument[];onPublishComponent?:(name:string,source:string)=>Promise<void>;onResolveDefinition?:(definition:StudioComponentDefinition)=>Promise<boolean>}){
 const [screen,setScreen]=useState(value.initialScreen||studioFrames(value)[0].name),[selected,setSelected]=useState<string[]>([]),[zoom,setZoom]=useState(0),[preview,setPreview]=useState(false),[previewTheme,setPreviewTheme]=useState(theme),[query,setQuery]=useState(""),[rename,setRename]=useState(""),[paletteMode,setPaletteMode]=useState<"library"|"concept">("library");
 const doc=value.frames?.length?value:normalizeStudio(value),frames=doc.frames!,frame=frames.find(f=>f.name===screen)||frames[0],local=doc.nodes.filter(n=>nodeScreen(n)===frame.name),active=local.find(n=>n.id===selected.at(-1)),selection=local.filter(n=>selected.includes(n.id));
 const [history,setHistory]=useState<StudioDocument[]>([]),[future,setFuture]=useState<StudioDocument[]>([]);
 const [sourceText,setSourceText]=useState(""),[sourceOpen,setSourceOpen]=useState(false),[sourceStatus,setSourceStatus]=useState(""),[sourceBaseDraft,setSourceBaseDraft]=useState<string|null>(null),[integrationText,setIntegrationText]=useState("");
 const canonical=frame.compositionVersion===1;
 const [componentName,setComponentName]=useState(""),[publishingComponent,setPublishingComponent]=useState(false);
 async function publishComponent(){if(!active||!onPublishComponent||publishingComponent)return;setPublishingComponent(true);try{const name=componentName.trim();if(!name)throw Error("Enter a component name");await onPublishComponent(name,reusableComponentSource(frame,local,active.id,name));setComponentName("");setSourceStatus("Reusable component saved in project library");}catch(error){setSourceStatus(String(error));}finally{setPublishingComponent(false);}}
 const sourceBase=sourceBaseDraft??frame.sourceLink?.baseline??"";
 const liveValue=useRef(value);liveValue.current=value;
 const studioMounted=useRef(true);useEffect(()=>{studioMounted.current=true;return()=>{studioMounted.current=false;};},[]);
 const [checkingSource,setCheckingSource]=useState(false);
 const sourceBusy=useRef(false);
 async function verifyComponents(nodes:StudioNode[]){
  const checked=new Set<string>();
  for(const node of nodes){if(componentAvailable(node,catalogue))continue;const definition=node.definition;const token=definition?JSON.stringify(definition):"";if(definition&&checked.has(token))continue;if(!definition||!onResolveDefinition||!(await onResolveDefinition(definition)))throw Error("Project catalogue revision unavailable: "+(definition?.key||node.componentKey)+" r"+node.componentRevision);checked.add(token);}
  if(!studioMounted.current||liveValue.current!==value)throw Error("Design changed during source verification; retry with the current draft");
 }
 async function sourceOperation(action:()=>Promise<void>){if(sourceBusy.current)return;sourceBusy.current=true;setCheckingSource(true);try{await action();}catch(error){setSourceStatus(String(error));}finally{sourceBusy.current=false;setCheckingSource(false);}}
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
 function changeScreen(name:string){setScreen(name);setSelected([]);setRename("");setPaletteMode("library");setSourceStatus("");setSourceBaseDraft(null);}
 function unique(base:string){let name=base.slice(0,64),i=2;while(frames.some(f=>f.name===name))name=base.slice(0,56)+" "+i++;return name;}
 function addComposition(){
  const name=unique("Composition");commit({frames:[...frames,{...blankFrame(name),compositionVersion:1}],nodes:doc.nodes});changeScreen(name);
 }
 function importSource(source:string){void sourceOperation(async()=>{
   const acquired=importCompositionSource(source),name=unique(acquired.frame.name);
   if(acquired.nodes.some(n=>n.targetScreen&&n.targetScreen!==acquired.frame.name&&!frames.some(f=>f.name===n.targetScreen)))throw Error("Unknown source transition; import the entire flow");
   await verifyComponents(acquired.nodes);
   const used=new Set(doc.nodes.map(n=>n.id));
   const remap=new Map(acquired.nodes.map(n=>[n.id,used.has(n.id)?crypto.randomUUID():n.id]));
   const next=localizedSource(acquired,name,remap);
   const sourceLink=sourceLinkFor(acquired,next,remap);
   commit({frames:[...frames,{...next.frame,sourceLink}],nodes:[...doc.nodes,...next.nodes]});changeScreen(name);setSourceStatus("Imported source composition");
  });
 }
 function importFlow(){void sourceOperation(async()=>{
  const incoming=importCompositionFlow(sourceText),existingNames=new Set(frames.map(f=>f.name)),used=new Set(doc.nodes.map(n=>n.id)),ids=new Map<string,string>();
  if(incoming.frames!.some(f=>existingNames.has(f.name)))throw Error("Flow screen name already exists; rename or remove it before import");
  await verifyComponents(incoming.nodes);
  for(const n of incoming.nodes){let id=n.id;while(used.has(id))id=crypto.randomUUID();ids.set(n.id,id);used.add(id);}
  const next=incoming.frames!.map(frame=>{const source={frame,nodes:incoming.nodes.filter(n=>n.screen===frame.name)},localized=localizedSource(source,frame.name,ids);return {...localized,frame:{...frame,sourceLink:sourceLinkFor(source,localized,new Map(source.nodes.map(n=>[n.id,ids.get(n.id)!])))}};});
  commit({frames:[...frames,...next.map(s=>s.frame)],nodes:[...doc.nodes,...next.flatMap(s=>s.nodes)],initialScreen:incoming.initialScreen});changeScreen(incoming.initialScreen!);setSourceStatus("Imported canonical flow");
 });}
 function canonicalFlow(){const selectedFrames=frames.filter(f=>f.compositionVersion===1);return {frames:selectedFrames,nodes:doc.nodes.filter(n=>selectedFrames.some(f=>f.name===n.screen)),initialScreen:selectedFrames.some(f=>f.name===doc.initialScreen)?doc.initialScreen:selectedFrames[0]?.name};}
 function exportFlow(integration=false){try{const selected=canonicalFlow();if(integration)setIntegrationText(exportCompositionFlowIntegration(selected));else setSourceText(exportCompositionFlow(selected));setSourceStatus(integration?"Flow integration module ready":"Canonical flow ready");}catch(error){setSourceStatus(String(error));}}
 function exportIntegration(){try{setIntegrationText(exportCompositionIntegration(frame,local));setSourceStatus("Integration module ready");}catch(error){setSourceStatus(String(error));}}
 function captureSourceBase(){try{const base=exportCompositionSource(frame,local),parsed=importCompositionSource(base),ids=new Map(local.map(n=>[n.id,n.id]));const sourceLink=sourceLinkFor(parsed,parsed,ids);commit({frames:frames.map(f=>f.name===frame.name?{...f,sourceLink}:f)});setSourceBaseDraft(null);setSourceText(base);setSourceStatus("Current source copied as common baseline");}catch(error){setSourceStatus(String(error));}}
 function mergeSource(){void sourceOperation(async()=>{
   const baseline=importCompositionSource(sourceBase),incoming=importCompositionSource(sourceText);
   const other=doc.nodes.filter(n=>nodeScreen(n)!==frame.name),used=new Set(other.map(n=>n.id));
   const link=sourceBaseDraft===null?frame.sourceLink:undefined;
   const ids=new Map<string,string>(link?.origins.map(o=>[o.source,o.local])||[]);
   const incomingRoot=incoming.nodes.find(n=>!n.parentId)!.id,baseRoot=baseline.nodes.find(n=>!n.parentId)!.id;
   // An exported local copy and its original source can both be updated.
   // Preserve the original mapping for the latter and use identity for the former.
   if(incomingRoot===baseRoot&&ids.get(incomingRoot)!==baseRoot){ids.clear();baseline.nodes.forEach(n=>ids.set(n.id,n.id));}
   if(!ids.size)baseline.nodes.forEach(n=>ids.set(n.id,n.id));
   const taken=new Set([...used,...local.map(n=>n.id),...ids.values()]);
   for(const node of incoming.nodes)if(!ids.has(node.id)){let id=node.id;while(taken.has(id))id=crypto.randomUUID();ids.set(node.id,id);taken.add(id);}
   const sourceName=link&&incoming.frame.name===link.sourceName?baseline.frame.name:incoming.frame.name;
   const translated=localizedSource(incoming,sourceName,ids);
   const merged=reconcileComposition(sourceBase,exportCompositionSource(frame,local),exportCompositionSource(translated.frame,translated.nodes));
   if(frames.some(f=>f.name!==frame.name&&f.name===merged.frame.name))throw Error("Source conflict: screen name already exists");
   if(merged.nodes.some(n=>n.targetScreen&&n.targetScreen!==merged.frame.name&&!frames.some(f=>f.name===n.targetScreen)))throw Error("Unknown merged transition");
   if(merged.nodes.some(n=>used.has(n.id)))throw Error("Source conflict: instance ID already used by another screen");
   await verifyComponents(merged.nodes);
   const sourceLink=sourceLinkFor(incoming,translated,ids);
   commit({frames:frames.map(f=>f.name===frame.name?{...merged.frame,sourceLink}:f),nodes:[...other,...merged.nodes],initialScreen:doc.initialScreen===frame.name?merged.frame.name:doc.initialScreen});changeScreen(merged.frame.name);setSourceStatus("Source merged; review and export the result");
  });
 }
 function exportSource(){
  try{setSourceText(exportCompositionSource(frame,local));setSourceOpen(true);setSourceStatus("Source ready");}catch(error){setSourceOpen(true);setSourceStatus(String(error));}
 }
 function importWorkspace(){importDocument(workspaceComposition());}
 function importDocument(source:StudioDocument){try{importSource(exportCompositionSource(source.frames![0],source.nodes));}catch(error){setSourceStatus(String(error));}}
 function addFrame(duplicate=false){
  const name=unique(duplicate?frame.name+" copy":"Screen "+(frames.length+1)).slice(0,64);
  const groups=new Map<string,string>();for(const n of local)if(n.group&&!groups.has(n.group))groups.set(n.group,crypto.randomUUID());
  const ids=new Map(local.map(n=>[n.id,crypto.randomUUID()]));
  const copied=duplicate?local.map(n=>({...n,id:ids.get(n.id)!,parentId:n.parentId?ids.get(n.parentId):undefined,screen:name,group:n.group?groups.get(n.group):"",targetScreen:n.targetScreen===frame.name?name:n.targetScreen})):[];
  commit({frames:[...frames,duplicate?{...frame,name,sourceLink:undefined}:blankFrame(name)],nodes:[...doc.nodes,...copied]});changeScreen(name);
 }
 function renameFrame(){const name=rename.trim();if(!name||name===frame.name||name.length>64||frames.some(f=>f.name===name))return;commit({frames:frames.map(f=>f.name===frame.name?{...f,name}:f),nodes:doc.nodes.map(n=>({...n,screen:nodeScreen(n)===frame.name?name:nodeScreen(n),targetScreen:n.targetScreen===frame.name?name:n.targetScreen})),initialScreen:doc.initialScreen===frame.name?name:doc.initialScreen});changeScreen(name);}
 function removeFrame(){if(frames.length<2||!confirm("Remove this screen and its elements?"))return;const next=frames.filter(f=>f.name!==frame.name);commit({frames:next,nodes:doc.nodes.filter(n=>nodeScreen(n)!==frame.name).map(n=>n.targetScreen===frame.name?{...n,targetScreen:""}:n),initialScreen:doc.initialScreen===frame.name?next[0].name:doc.initialScreen});changeScreen(next[0].name);}
 function updateFrame(p:Partial<StudioFrame>){const next={...frame,...p};commit({frames:frames.map(f=>f.name===frame.name?next:f),nodes:doc.nodes.map(n=>nodeScreen(n)===frame.name?{...n,rect:fitRect(n.rect!,next)}:n)});}
 function addNode(kind:string,item?:StudioCatalogueItem){
 if(canonical){
  if(!item||!Object.hasOwn(compositionKinds,item.definition?"component.composed":item.key))return;
  const key=item.definition?"component.composed":item.key;
  const root=local.find(n=>!n.parentId);
  const parent=active&&compositionAccepts(active,key)?active:root&&compositionAccepts(root,key)?root:undefined;
  if(root&&item.key==="component.architect-shell"){setSourceStatus("ArchitectShell must be the root");return;}
  if(root&&!parent||!root&&!compositionAccepts(undefined,key)){setSourceStatus("Select a compatible container with an available slot");return;}
  const n:StudioNode={id:crypto.randomUUID(),kind:compositionKinds[key],label:item.name,value:"",variant:"secondary",state:"Default",screen:frame.name,componentKey:key,componentRevision:item.revision,definition:item.definition,targetScreen:"",parentId:parent?.id,slot:parent?compositionSlots(parent)[0]:undefined,rect:{x:0,y:0,width:1,height:1},...(item.key==="component.layout"?{layout:defaultLayout()}:{}),...(item.key==="component.button"?{size:"medium" as const,presentation:"standard" as const}:{}),...(item.key==="component.data-table"?{tableData:defaultTableData()}:{}),...(item.key==="component.modal"?{expanded:true}:{}),...(item.key==="component.native-component-preview"?{value:"component.button",nativeTitle:"current"}:{}),...(["component.radio-group","component.dropdown","component.search-field"].includes(item.key)?{choices:defaultChoices(),...(["component.radio-group","component.dropdown"].includes(item.key)?{value:"one"}:{filterValue:"one"})}:{}),...(item.key==="component.number-field"?{value:"0",range:{min:0,max:100,step:1}}:{}),...(item.key==="component.pagination"?{value:"1",range:{min:0,max:10,step:1}}:{}),...(item.key==="component.markdown-view"?{value:"## Section\nContent"}:{})};
  commit({nodes:[...doc.nodes,n]});setSelected([n.id]);setSourceStatus("");return;
 }
 const n:StudioNode={id:crypto.randomUUID(),kind,label:item?.name|| (kind==="Button"?"Action":kind),value:kind==="Table"?"Name | Status\nExample | Ready":kind==="Sidebar"||kind==="Navigation"?"Home\nSettings":"",variant:"primary",state:"Default",screen:frame.name,targetScreen:"",...(item?{componentKey:item.key,componentRevision:item.revision,size:"medium" as const,presentation:"standard" as const}:{})};if(!item&&kind==="Frame")n.layout=defaultLayout();if(item?.sample&&!item.key){const sample=item.sample;Object.assign(n,{...sample,id:n.id,screen:frame.name,targetScreen:"",componentKey:item.key,componentRevision:item.revision});n.rect=fitRect({...sample.rect!,x:16,y:Math.min(24+local.length*32,frame.height-1)},frame);}else n.rect=placeNewRect(defaultRect(n,local.length,frame),frame,local);commit({nodes:[...doc.nodes,n]});setSelected([n.id]);}
 function removeNodes(){if(!selection.length)return;const removed=new Set(selection.flatMap(n=>[...descendants(local,n.id)]));commit({nodes:doc.nodes.filter(n=>!removed.has(n.id))});setSelected([]);}
 function group(ungroup=false){if(!selection.length)return;const group=ungroup?"":crypto.randomUUID();commit({nodes:doc.nodes.map(n=>selected.includes(n.id)?{...n,group}:n)});}
 function align(axis:"x"|"y"){if(selection.length<2||frame.layout||selection.some(n=>n.parentId))return;const at=Math.min(...selection.map(n=>n.rect![axis]));updateNodes(selection.map(n=>({id:n.id,rect:fitRect({...n.rect!,[axis]:at},frame)})));}
 function layer(front:boolean){const a=doc.nodes.filter(n=>selected.includes(n.id)),b=doc.nodes.filter(n=>!selected.includes(n.id));commit({nodes:front?[...b,...a]:[...a,...b]});}
 function reparent(parentId:string){if(!active||canonical&&!parentId&&!!active.parentId)return;const parent=local.find(n=>n.id===parentId),slots=parent?(canonical?compositionSlots(parent):containerSlots(parent)):[];if(parentId&&(!parent||!slots.length||descendants(local,active.id).has(parentId)||canonical&&!compositionAccepts(parent,active.componentKey||"")))return;updateActive({parentId:parentId||undefined,slot:parentId?slots[0]:undefined,widthMode:canonical?undefined:parentId?"fill":active.widthMode,heightMode:canonical?undefined:parentId?"hug":active.heightMode});}
 function moveSibling(direction:-1|1){if(!active||!canonical||!active.parentId)return;const siblings=local.filter(n=>n.parentId===active.parentId&&(n.slot||"body")===(active.slot||"body"));const target=siblings[siblings.indexOf(active)+direction];if(!target)return;const nodes=[...doc.nodes],a=nodes.indexOf(active),b=nodes.indexOf(target);[nodes[a],nodes[b]]=[nodes[b],nodes[a]];commit({nodes});}
 function wrapSelection(){if(!selection.length||selection.some(n=>(n.parentId||"")!==(selection[0].parentId||"")||(n.slot||"body")!==(selection[0].slot||"body")))return;const id=crypto.randomUUID(),first=selection[0],rect=first.rect!;const container:StudioNode={id,kind:"Frame",label:"Auto layout",value:"",variant:"secondary",state:"Default",screen:frame.name,parentId:first.parentId,slot:first.slot,layout:defaultLayout(),rect:fitRect({...rect,width:Math.max(rect.width,240),height:Math.max(rect.height,180)},frame),widthMode:"fill",heightMode:"hug"};commit({nodes:[...doc.nodes.map(n=>selected.includes(n.id)?{...n,parentId:id,slot:"body",widthMode:"fill" as const,heightMode:"hug" as const}:n),container]});setSelected([id]);}
 const filtered=catalogue.filter(v=>(canonical?Object.hasOwn(compositionKinds,v.definition?"component.composed":v.key):!v.definition)&&(v.name+" "+v.key).toLowerCase().includes(query.toLowerCase()));
 return <StudioWindow title="Prototype Studio" onClose={onClose}>
  <div className="studio-toolbar studio-main-toolbar">
   <Button presentation="icon" aria-label="Undo studio edit" title="Undo" disabled={!history.length} onClick={undo}><Icon name="up"/></Button><Button presentation="icon" aria-label="Redo studio edit" title="Redo" disabled={!future.length} onClick={redo}><Icon name="down"/></Button>
   <Button icon="office" disabled={canonical||selection.length<2||!!frame.layout||selection.some(n=>n.parentId)} onClick={()=>align("x")}>Align left</Button><Button icon="office" disabled={canonical||selection.length<2||!!frame.layout||selection.some(n=>n.parentId)} onClick={()=>align("y")}>Align top</Button>
   <Button icon="workbench" disabled={canonical||selection.length<2} onClick={()=>group()}>Group</Button><Button icon="workbench" disabled={!selection.some(n=>n.group)} onClick={()=>group(true)}>Ungroup</Button>
   <Button icon="office" disabled={!selection.length} onClick={()=>layer(true)}>Front</Button><Button icon="previous" disabled={!selection.length} onClick={()=>layer(false)}>Back</Button>
   <Button presentation="icon" aria-label="Remove selected elements" title="Remove selected elements" disabled={!selection.length} onClick={removeNodes}><Icon name="remove"/></Button>
   <Button icon="settings" disabled={canonical||!selection.length||selection.some(n=>(n.parentId||"")!==(selection[0].parentId||"")||(n.slot||"body")!==(selection[0].slot||"body"))} onClick={wrapSelection}>Auto layout</Button><span className="studio-toolbar-spacer"/>
   <FieldLabel>Zoom<FieldSelect aria-label="Studio zoom" value={String(zoom)} onChange={e=>setZoom(Number(e.target.value))}><FieldOption value="0">Fit</FieldOption>{[.25,.5,.75,1,1.5].map(z=><FieldOption key={z} value={z}>{Math.round(z*100)}%</FieldOption>)}</FieldSelect></FieldLabel>
   <FieldLabel>Theme<FieldSelect aria-label="Studio theme" value={previewTheme} onChange={e=>setPreviewTheme(e.target.value)}>{["Current","Light","Dark"].map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect></FieldLabel>
   <Button variant="primary" onClick={()=>setPreview(true)}><Icon name="maximize"/>Preview full screen</Button>
  </div>
  <div className="studio-editor">
   <aside className="studio-rail">
    <div className="studio-section-heading"><strong>Screens</strong><Button presentation="icon" aria-label="Add screen" title="Add screen" onClick={()=>addFrame()}><Icon name="add"/></Button></div>
    {frames.map(f=><Button key={f.name} aria-pressed={f.name===frame.name} onClick={()=>changeScreen(f.name)}>{f.name}{f.name===doc.initialScreen?" · Start":""}</Button>)}
    <div className="studio-toolbar"><Button icon="copy" size="small" onClick={()=>addFrame(true)}>Duplicate</Button><Button icon="remove" size="small" disabled={frames.length<2} onClick={removeFrame}>Remove</Button></div>
    <Button icon="add" size="small" disabled={!catalogue.some(item=>Object.hasOwn(compositionKinds,item.key)&&item.available!==false)} onClick={addComposition}>New composition</Button><Button icon="upload" size="small" disabled={!workspaceComposition().nodes.every(n=>componentAvailable(n,catalogue))} onClick={importWorkspace}>Import Workspace source</Button>{sourceDocuments.map(source=><Button icon="upload" key={source.frames?.[0]?.name} size="small" disabled={!source.nodes.every(n=>componentAvailable(n,catalogue))} onClick={()=>importDocument(source)}>Import {source.frames?.[0]?.name} source</Button>)}<Button icon="studio" size="small" onClick={()=>setSourceOpen(v=>!v)}>Composition source</Button>{sourceOpen&&<><FieldLabel>Source JSON<textarea className="wb-input ar-native-textarea" aria-label="Composition source JSON" rows={6} value={sourceText} onChange={e=>setSourceText(e.target.value)}/></FieldLabel><Button icon="upload" size="small" disabled={checkingSource} onClick={()=>importSource(sourceText)}>Import composition JSON</Button><Button icon="download" size="small" disabled={!canonical} onClick={exportSource}>Export composition JSON</Button><Button icon="upload" size="small" disabled={checkingSource} onClick={importFlow}>Import canonical flow</Button><Button icon="download" size="small" onClick={()=>exportFlow()}>Export canonical screens</Button><Button icon="download" size="small" onClick={()=>exportFlow(true)}>Export flow integration</Button>{canonical&&<><Button icon="download" size="small" onClick={exportIntegration}>Export TypeScript integration</Button>{integrationText&&<FieldLabel>Integration module<textarea className="wb-input ar-native-textarea" aria-label="Integration module" rows={6} readOnly value={integrationText}/></FieldLabel>}<FieldLabel>Common base JSON<textarea className="wb-input ar-native-textarea" aria-label="Common base JSON" rows={4} value={sourceBase} onChange={e=>setSourceBaseDraft(e.target.value)}/></FieldLabel><Button icon="edit" size="small" onClick={captureSourceBase}>Use current as merge base</Button>{frame.sourceLink&&<Text as="small">Source linked · {frame.sourceLink.sourceName}</Text>}<Button icon="edit" size="small" disabled={checkingSource||!sourceBase.trim()||!sourceText.trim()} onClick={mergeSource}>Merge incoming source</Button></>}</>}{sourceStatus&&<Text role="status">{sourceStatus}</Text>}
    <ButtonGroup label="Studio palette" joined><Button icon="library" aria-pressed={paletteMode==="library"} onClick={()=>setPaletteMode("library")}>Library</Button><Button icon="view" disabled={canonical} aria-pressed={!canonical&&paletteMode==="concept"} onClick={()=>setPaletteMode("concept")}>Concept shapes</Button></ButtonGroup>
    {!canonical&&paletteMode==="concept"?<div className="studio-palette">{studioKinds.map(kind=><Button size="small" key={kind} aria-label={"Insert "+kind} onClick={()=>addNode(kind)}>{kind}</Button>)}</div>:<>
    <FieldInput aria-label="Find catalogue component" placeholder="Find component" value={query} onChange={e=>setQuery(e.target.value)}/>
    {filtered.map(item=><Button key={item.key} size="small" disabled={item.available===false} onClick={()=>addNode(item.kind,item)} title={item.key+" · r"+item.revision+(item.available===false?" · No standalone native instance":"")}>{item.name}{item.available===false?" · Unavailable":""}</Button>)}
    {!filtered.length&&<small>No matching catalogue entries</small>}{canonical&&active&&onPublishComponent&&<><FieldLabel>Reusable component name<FieldInput aria-label="Reusable component name" value={componentName} maxLength={64} onChange={e=>setComponentName(e.target.value)}/></FieldLabel><Button icon="save" size="small" disabled={!componentName.trim()||publishingComponent} onClick={()=>void publishComponent()}>Publish selected subtree</Button></>}{canonical&&active?.definition&&<><Text as="small">{active.definition.key} · r{active.definition.revision}</Text><Button icon="library" size="small" disabled={!catalogue.some(item=>item.definition?.key===active.definition?.key&&item.revision!==active.componentRevision)} onClick={()=>{const latest=catalogue.find(item=>item.definition?.key===active.definition?.key);if(!latest?.definition)return;commit({nodes:doc.nodes.map(node=>node.definition?.key===latest.definition?.key?{...node,definition:latest.definition,componentRevision:latest.revision}:node)});}}>Update all instances to library revision</Button></>}</>}
   </aside>
   <main className="studio-workspace"><div className="studio-frame-label">{frame.name} · {frame.width} × {frame.height}{canonical?" · UCS v1":""}</div><StudioStage frame={frame} nodes={doc.nodes} theme={previewTheme} onEscape={onClose} zoom={zoom} edit selected={selected} onSelect={select} onTransform={updateNodes}/></main>
   <aside className="studio-inspector">
    <div className="studio-section-heading"><strong>Screen</strong></div>
    <FieldLabel>Name<FieldInput aria-label="Screen name" placeholder={frame.name} value={rename} maxLength={64} onChange={e=>setRename(e.target.value)}/></FieldLabel><Button icon="edit" size="small" disabled={!rename.trim()||frames.some(f=>f.name===rename.trim())} onClick={renameFrame}>Rename screen</Button>
    <div className="studio-property-grid"><NumberProperty label="Screen width" value={frame.width} min={320} max={2147483647} onChange={width=>updateFrame({width})}/><NumberProperty label="Screen height" value={frame.height} min={240} max={2147483647} onChange={height=>updateFrame({height})}/></div>
    <div className="studio-toolbar">{[["Desktop",1440,900],["Tablet",768,1024],["Mobile",390,844]].map(([label,width,height])=><Button key={label} size="small" onClick={()=>updateFrame({width:Number(width),height:Number(height)})}>{label}</Button>)}</div>
    {!canonical&&<><FieldLabel>Screen layout<FieldSelect aria-label="Screen layout" value={frame.layout?.direction||"absolute"} onChange={e=>updateFrame({layout:e.target.value==="absolute"?undefined:{...frame.layout||defaultLayout(),direction:e.target.value as StudioLayout["direction"]}})}>{["absolute","row","column","grid"].map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>
    {frame.layout&&<LayoutProperties prefix="Screen layout" value={frame.layout} onChange={layout=>updateFrame({layout})}/>}
    <ColorProperty label="Screen background" value={frame.background} onChange={background=>updateFrame({background})}/></>}
    <Button icon="check" size="small" disabled={doc.initialScreen===frame.name} onClick={()=>commit({initialScreen:frame.name})}>Set as start screen</Button>
    <div className="studio-section-heading"><strong>Layers</strong><small>{local.length} / {doc.nodes.length}</small></div>
    {(canonical?compositionLayerOrder(local):local.map(node=>({node,depth:node.parentId?1:0}))).map(({node:n,depth})=><Button key={n.id} size="small" aria-pressed={selected.includes(n.id)} onClick={e=>select(n.id,e.ctrlKey||e.shiftKey)} icon={depth?"next":undefined} style={{paddingInlineStart:8+Math.min(depth,8)*10}}>{n.kind} · {n.label}</Button>)}
    {active&&<><div className="studio-section-heading"><strong>Properties</strong></div><Text as="small">{active.visual?"Observed reconstruction":active.componentKey?"Native library instance":"Concept shape"}</Text>
     <FieldLabel>Label{canonical&&active.componentKey==="component.text"?<FieldTextArea aria-label="Element label" value={active.label} maxLength={4096} rows={3} onChange={e=>updateActive({label:e.target.value})}/>:<FieldInput aria-label="Element label" value={active.label} maxLength={512} onChange={e=>updateActive({label:e.target.value})}/>}</FieldLabel>
     {(!canonical||contentKeys.includes(active.componentKey||""))&&<FieldLabel>Content<textarea className="wb-input ar-native-textarea" aria-label="Element content" value={active.value} maxLength={512} rows={3} onChange={e=>updateActive({value:e.target.value})}/></FieldLabel>}
     <FieldLabel>Parent container<FieldSelect aria-label="Parent container" value={active.parentId||""} onChange={e=>reparent(e.target.value)}><FieldOption value="" disabled={canonical&&!!active.parentId}>Screen</FieldOption>{local.filter(n=>(canonical?compositionAccepts(n,active.componentKey||""):containerSlots(n).length>0)&&!descendants(local,active.id).has(n.id)).map(n=><FieldOption key={n.id} value={n.id}>{n.label}</FieldOption>)}</FieldSelect></FieldLabel>
     {canonical&&active.parentId&&<ButtonGroup label="Sibling order"><Button icon="up" size="small" onClick={()=>moveSibling(-1)}>Move earlier</Button><Button icon="down" size="small" onClick={()=>moveSibling(1)}>Move later</Button></ButtonGroup>}
     {active.parentId&&<FieldLabel>Container slot<FieldSelect aria-label="Container slot" value={active.slot||"body"} onChange={e=>updateActive({slot:e.target.value})}>{(canonical?compositionSlots:containerSlots)(local.find(n=>n.id===active.parentId)!).map(slot=><FieldOption key={slot}>{slot}</FieldOption>)}</FieldSelect></FieldLabel>}
     {!canonical&&(active.parentId||frame.layout)&&<div className="studio-property-grid">{(["widthMode","heightMode"] as const).map(key=><FieldLabel key={key}>{key==="widthMode"?"Width":"Height"}<FieldSelect aria-label={key==="widthMode"?"Width sizing":"Height sizing"} value={active[key]||"fixed"} onChange={e=>updateActive({[key]:e.target.value as StudioSizeMode})}>{["fixed","fill","hug"].map(mode=><FieldOption key={mode}>{mode}</FieldOption>)}</FieldSelect></FieldLabel>)}</div>}
     {(canonical?active.componentKey==="component.layout"&&!active.nativeTitle:containerSlots(active).length>0)&&<LayoutProperties prefix="Container layout" value={active.layout||defaultLayout()} onChange={layout=>updateActive({layout})}/>}
     {!canonical&&<div className="studio-property-grid">{(["x","y","width","height"] as const).filter(k=>!(active.parentId||frame.layout)||k==="width"||k==="height").map(k=><NumberProperty key={k} label={"Element "+k} value={active.rect![k]} min={k==="x"||k==="y"?0:1} max={k==="x"||k==="width"?frame.width:frame.height} onChange={v=>updateActive({rect:fitRect({...active.rect!,[k]:v},frame)})}/>)}</div>}
     {(!active.componentKey||active.visual)&&<><ColorProperty label="Element background" value={active.appearance?.background||""} onChange={background=>updateActive({appearance:{...active.appearance,background}})}/><ColorProperty label="Text color" value={active.appearance?.color||""} onChange={color=>updateActive({appearance:{...active.appearance,color}})}/>
     <div className="studio-property-grid"><NumberProperty label="Font size" value={active.appearance?.fontSize||14} min={1} max={512} onChange={fontSize=>updateActive({appearance:{...active.appearance,fontSize}})}/><NumberProperty label="Corner radius" value={active.appearance?.radius||0} min={0} max={1024} onChange={radius=>updateActive({appearance:{...active.appearance,radius}})}/></div></>}
     {active.componentKey&&!active.visual&&(canonical?Object.keys(compositionRegistry).filter(k=>compositionRegistry[k].props.includes("icon")):["component.button","component.split-button","component.nav-button","component.icon-button","component.icon","component.list-row","component.workspace-empty","component.empty-state","component.tree-view","component.secondary-navigation"]).includes(active.componentKey)&&<FieldLabel>Icon<FieldSelect aria-label="Instance icon" value={active.icon||""} onChange={e=>updateActive({icon:e.target.value})}><FieldOption value="">No icon</FieldOption>{Object.keys(icons).map(icon=><FieldOption key={icon}>{icon}</FieldOption>)}</FieldSelect></FieldLabel>}
     {(canonical?descriptorFor(active.componentKey||"")?.props.includes("size"):["component.button","component.split-button"].includes(active.componentKey||""))&&!active.visual&&<><FieldLabel>Size<FieldSelect aria-label="Instance size" value={active.size||"medium"} onChange={e=>updateActive({size:e.target.value as ButtonSize})}>{["small","medium","large"].map(size=><FieldOption key={size}>{size}</FieldOption>)}</FieldSelect></FieldLabel>{(!canonical||descriptorFor(active.componentKey||"")?.props.includes("presentation"))&&<FieldLabel>Presentation<FieldSelect aria-label="Instance presentation" value={active.presentation||"standard"} onChange={e=>updateActive({presentation:e.target.value as StudioNode["presentation"]})}>{["standard","icon"].map(p=><FieldOption key={p}>{p}</FieldOption>)}</FieldSelect></FieldLabel>}</>}
     {active.componentKey==="component.text"&&!active.visual&&<FieldLabel>Text role<FieldSelect aria-label="Instance text role" value={active.textRole||"p"} onChange={e=>updateActive({textRole:e.target.value as StudioNode["textRole"]})}>{["span","p","h1","h2","h3","small","code","strong"].map(role=><FieldOption key={role}>{role}</FieldOption>)}</FieldSelect></FieldLabel>}
     {active.componentKey&&!active.visual&&(canonical?descriptorFor(active.componentKey)?.props.includes("selected"):["component.nav-button","component.toggle-button","component.list-row","component.checkbox","component.switch","component.selectable-card","component.connection-dot","component.setting-row"].includes(active.componentKey))&&<FieldLabel>Selected / checked<FieldSelect aria-label="Instance selected" value={String(active.selected??active.value==="true")} onChange={e=>updateActive({selected:e.target.value==="true"})}><FieldOption value="false">No</FieldOption><FieldOption value="true">Yes</FieldOption></FieldSelect></FieldLabel>}
     {active.componentKey&&!active.visual&&(canonical?descriptorFor(active.componentKey)?.props.includes("expanded"):["component.accordion","component.accordion-group","component.panel","component.architect-shell"].includes(active.componentKey))&&<FieldLabel>Expanded<FieldSelect aria-label="Instance expanded" value={String(active.expanded??["component.panel","component.modal","component.split-pane"].includes(active.componentKey))} onChange={e=>updateActive({expanded:e.target.value==="true"})}><FieldOption value="false">No</FieldOption><FieldOption value="true">Yes</FieldOption></FieldSelect></FieldLabel>}
     {active.componentKey==="component.panel"&&!active.visual&&<FieldLabel>Collapsible<FieldSelect aria-label="Instance collapsible" value={String(active.collapsible??false)} onChange={e=>updateActive({collapsible:e.target.value==="true"})}><FieldOption value="false">No</FieldOption><FieldOption value="true">Yes</FieldOption></FieldSelect></FieldLabel>}
     {active.componentKey&&!active.visual&&["component.status-badge","component.banner"].includes(active.componentKey)&&<FieldLabel>Tone<FieldSelect aria-label="Instance tone" value={active.tone||"info"} onChange={e=>updateActive({tone:e.target.value as StudioNode["tone"]})}>{(active.componentKey==="component.banner"?["info","success","warning","danger"]:["info","success","warning","danger","neutral","running"]).map(tone=><FieldOption key={tone}>{tone}</FieldOption>)}</FieldSelect></FieldLabel>}
     {canonical&&active.componentKey==="component.architect-shell"&&<FieldLabel>Project state<FieldSelect aria-label="Shell project state" value={active.value} onChange={e=>updateActive({value:e.target.value})}><FieldOption value="">No project</FieldOption><FieldOption value="project">Project selected</FieldOption></FieldSelect></FieldLabel>}
     {active.componentKey==="component.architect-shell"&&!active.visual&&<FieldLabel>Active page<FieldSelect aria-label="Shell active page" value={active.nativeTitle||(canonical?"knowledge":"ui-ux")} onChange={e=>updateActive({nativeTitle:e.target.value})}>{architectRouteOptions().map(route=><FieldOption key={route.id} value={route.id}>{route.label}</FieldOption>)}</FieldSelect></FieldLabel>}
     {!canonical&&active.componentKey==="component.modal"&&!active.visual&&<><FieldLabel>Modal title<FieldInput aria-label="Instance modal title" value={active.nativeTitle||""} onChange={e=>updateActive({nativeTitle:e.target.value})}/></FieldLabel><FieldLabel>Action label<FieldInput aria-label="Instance action label" value={active.actionLabel||""} onChange={e=>updateActive({actionLabel:e.target.value})}/></FieldLabel></>}
     {(!canonical||descriptorFor(active.componentKey||"")?.variants)&&<><FieldLabel>Variant<FieldSelect aria-label="Studio element variant" value={active.variant} onChange={e=>updateActive({variant:e.target.value as ButtonVariant})}>{["primary","secondary","outline","danger","link"].map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>
     </>}
     {(!canonical||(descriptorFor(active.componentKey||"")?.states.length||0)>1)&&<FieldLabel>State<FieldSelect aria-label="Studio element state" value={active.state} onChange={e=>updateActive({state:e.target.value})}>{(canonical?descriptorFor(active.componentKey||"")?.states||["Default"]:["Default","Disabled","Loading"]).map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>}
     {(canonical?["component.button","component.nav-button"].includes(active.componentKey||""):["Button","Navigation","Sidebar","Modal"].includes(active.kind))&&<FieldLabel>Navigate to<FieldSelect aria-label="Navigate to screen" value={active.targetScreen||""} onChange={e=>updateActive({targetScreen:e.target.value})}><FieldOption value="">No transition</FieldOption>{frames.map(f=><FieldOption key={f.name}>{f.name}</FieldOption>)}</FieldSelect></FieldLabel>}
     {canonical&&active.componentKey==="component.native-component-preview"&&<><FieldLabel>Native component<FieldSelect aria-label="Native preview component" value={active.value} onChange={e=>updateActive({value:e.target.value})}>{descriptorFor(active.componentKey)?.valueOptions?.filter(hasNativeSpecimen).map(key=><FieldOption key={key}>{key}</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel>Native theme<FieldSelect aria-label="Native preview theme" value={active.nativeTitle||"current"} onChange={e=>updateActive({nativeTitle:e.target.value})}>{["current","light","dark"].map(theme=><FieldOption key={theme}>{theme}</FieldOption>)}</FieldSelect></FieldLabel></>}
     {canonical&&descriptorFor(active.componentKey||"")?.props.includes("choices")&&<ChoiceEditor key={active.id} node={active} onChange={updateActive}/>}
     {canonical&&descriptorFor(active.componentKey||"")?.props.includes("range")&&<div className="studio-property-grid">{(["min","max","step"] as const).map(key=><FieldLabel key={key}>{key}<FieldInput type="number" aria-label={"Numeric "+key} value={rangeFor(active)[key]} onChange={e=>{const range={...rangeFor(active),[key]:Number(e.target.value)};if(validRange(range))updateActive({range});}}/></FieldLabel>)}</div>}
     {canonical&&active.componentKey==="component.search-field"&&<FieldLabel>Initial filter<FieldSelect aria-label="Initial search filter" value={active.filterValue||choicesFor(active)[0].value} onChange={e=>updateActive({filterValue:e.target.value})}>{choicesFor(active).map(c=><FieldOption key={c.value} value={c.value}>{c.label}</FieldOption>)}</FieldSelect></FieldLabel>}
     {canonical&&active.componentKey==="component.data-table"&&<TableDataEditor key={active.id} data={active.tableData||defaultTableData()} onChange={tableData=>updateActive({tableData})}/>}
     {canonical&&actionKeys.includes(active.componentKey||"")&&<FieldLabel>Action ID<FieldInput aria-label="Composition action ID" value={active.actionLabel||""} onChange={e=>updateActive({actionLabel:e.target.value})}/></FieldLabel>}
     {active.componentKey&&<small>{active.componentKey} · r{active.componentRevision} · {active.visual?"Observed reconstruction; not a native instance":studioNativeKind(active.componentKey)?"Current compiled control; catalogue revision is a reference, not a historical binary":"Unavailable native instance"}</small>}
    </>}
   </aside>
  </div>
  {preview&&<StudioPlayer value={doc} theme={previewTheme} initialScreen={frame.name} fullscreen onClose={()=>setPreview(false)}/>}
 </StudioWindow>;
}
