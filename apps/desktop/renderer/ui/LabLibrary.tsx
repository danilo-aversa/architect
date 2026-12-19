import {useLabIndex} from "./LabIndex.js";
import {DesignSurface,useDesignSystem} from "./DesignSurface.js";
import {useEffect,useId,useState,useRef,useLayoutEffect,type ReactNode} from "react";
import "../styles/lab-rework.css";
import {Button} from "./Buttons.js";
import {Icon} from "./Icon.js";
import {BrowserTabs} from "./Navigation.js";
import {NativeComponentPreview,nativeSpecimenKeys} from "./NativeSpecimens.js";
import {WorkspaceEmpty} from "./Workspace.js";
import {MasterDetail,workspaceIndexRailScope} from "./MasterDetail.js";
import {SpatialLayout} from "./SpatialLayout.js";
type LibraryItem={key:string;name:string;group:string;groupId:string;nativeKey?:string};
type LibraryGroup={id:string;name:string;items:LibraryItem[]};
const nativeKeys=new Map(nativeSpecimenKeys().map(key=>[key.slice(key.indexOf(".")+1),key]));
const libraryLabels:Record<string,string>={"browser-tabs":"Chrome tabs","ai-first":"AI-first design","shared-controls":"Shared controls","native-component-preview":"Native component preview","workspace-page":"Workspace page","icon-button":"Icon button","field-text-area":"Field text area"};
const labelFor=(key:string)=>libraryLabels[key]||key.charAt(0).toUpperCase()+key.slice(1).replaceAll("-"," ");
const groupDefinitions:[string,string,string[]][]=[
  [
    "buttons",
    "Buttons & actions",
    [
      "button",
      "icon-button",
      "button-group",
      "split-button",
      "toggle-button",
      "nav-button",
      "armed-action",
      "action-menu",
      "context-menu",
      "overflow-toolbar",
      "command-palette"
    ]
  ],
  [
    "inputs",
    "Inputs",
    [
      "text-field",
      "number-field",
      "password-field",
      "text-area",
      "dropdown",
      "autocomplete",
      "search-field",
      "checkbox",
      "radio-group",
      "switch",
      "slider",
      "token-input",
      "form",
      "field-group",
      "field-input",
      "field-label",
      "field-option",
      "field-select",
      "field-text-area",
      "field-counter",
      "setting-row",
      "record-title-input"
    ]
  ],
  [
    "navigation",
    "Navigation",
    [
      "browser-tabs",
      "breadcrumb",
      "list-row",
      "tree-view",
      "pagination",
      "secondary-navigation",
      "navigation-frame",
      "workspace-navigation"
    ]
  ],
  [
    "layout",
    "Layout & surfaces",
    [
      "panel",
      "accordion",
      "accordion-group",
      "divider",
      "layout",
      "split-pane",
      "scroll-region",
      "scrollable-content",
      "selectable-card",
      "collection-header",
      "record-toolbar",
      "record-body",
      "documentation-workspace",
      "document-reader",
      "workspace-page",
      "application-titlebar",
      "application-frame",
      "architect-shell",
      "shell-surface"
    ]
  ],
  [
    "data",
    "Data display",
    [
      "data-table",
      "editable-grid",
      "grid-head",
      "grid-body",
      "grid-row",
      "grid-header",
      "grid-cell",
      "metrics",
      "series-bars",
      "progress-bar",
      "tag",
      "status-badge",
      "connection-dot",
      "read-only-value",
      "relative-date",
      "markdown-view",
      "markdown-blocks",
      "architecture-graph",
      "graph-node-card",
      "graph-node-glyph",
      "text",
      "icon",
      "filter-chip",
      "activity-panel",
      "activity-status"
    ]
  ],
  [
    "feedback",
    "Feedback & overlays",
    [
      "empty-state",
      "workspace-empty",
      "loading-state",
      "loading-badge",
      "banner",
      "modal",
      "interactive-popover",
      "tooltip",
      "rich-tooltip",
      "toast-stack",
      "notification-center"
    ]
  ],
  [
    "prototype",
    "Prototype tools",
    [
      "prototype-canvas",
      "prototype-image",
      "prototype-comparison",
      "studio-editor",
      "studio-player",
      "studio-window",
      "external-studio",
      "external-player",
      "source-editor",
      "executable-surface",
      "presentation-tools",
      "picker-shortcut-setting",
      "native-component-preview"
    ]
  ]
];
const usedNative=new Set<string>();
const libraryGroups:LibraryGroup[]=groupDefinitions.map(([id,name,keys])=>({id,name,items:keys.filter(key=>nativeKeys.has(key)&&!usedNative.has(key)).map(key=>{usedNative.add(key);return {key,name:labelFor(key),group:name,groupId:id,nativeKey:nativeKeys.get(key)}})})).filter(g=>g.items.length);
const otherNative=[...nativeKeys.keys()].filter(key=>!usedNative.has(key)).sort((a,b)=>a.localeCompare(b));
if(otherNative.length)libraryGroups.push({id:"other",name:"Other components",items:otherNative.map(key=>({key,name:labelFor(key),group:"Other components",groupId:"other",nativeKey:nativeKeys.get(key)}))});
for(const [id,name,keys] of [["foundations","Foundations",["colors","typography","spacing"]],["guidelines","Guidelines",["ai-first","shared-controls"]]] as const)libraryGroups.push({id,name,items:keys.map(key=>({key,name:labelFor(key),group:name,groupId:id}))});
libraryGroups.unshift({id:"layouts",name:"Layouts",items:[["layout-dashboard","L01 — Dashboard"],["layout-master-detail","L02 — Master-detail"],["layout-contextual","L03 — Contextual workspace"],["layout-gallery","L04 — Gallery"],["layout-canvas","L05 — Canvas"]].map(([key,name])=>({key,name,group:"Layouts",groupId:"layouts"}))});
const libItems=libraryGroups.flatMap(g=>g.items);
function libraryMatches(item:LibraryItem,query:string){const q=query.trim().toLowerCase();return !q||[item.name,item.key,item.nativeKey||"",item.group,item.key==="browser-tabs"?"browser tabs":" "].some(v=>v.toLowerCase().includes(q))}
function ChromeTabsSpecimen({theme}:{theme:"current"|"light"|"dark"}){
 const [active,setActive]=useState("overview"),panel=useId();
 const tabs=[{id:"overview",label:"Dashboard",icon:"map" as const},{id:"work",label:"Work items",icon:"tasks" as const},{id:"chat",label:"Chat Coordinator",icon:"chat" as const}];
 return <div className="lab-showcase" data-specimen-theme={theme}>
  <div className="lab-chrome-demo" aria-label="Chrome tabs example"><div className="ar-tab-chrome"><BrowserTabs label="Example tabs" tabs={tabs} active={active} onSelect={setActive} panelId={panel}/></div><div className="lab-tab-demo-body" id={panel} role="tabpanel" aria-labelledby={panel+"-tab-"+active} tabIndex={0}><span data-architect-id="lab.tab-specimen-active">{tabs.find(t=>t.id===active)?.label}</span></div></div>
 </div>;
}
function LayoutSpecimen({selected}:{selected:string}){
 const [guides,setGuides]=useState(false),[choice,setChoice]=useState("Record 1");
 const tools=<Button aria-pressed={guides} size="small" onClick={()=>setGuides(v=>!v)}>Guides</Button>;
 const tile=(title:string)=><section className="lab-layout-sample-panel" key={title}><strong>{title}</strong></section>;
 const anchors={root:"lab.specimen.layout",index:"lab.specimen.index",indexHeader:"lab.specimen.index-header",splitter:"lab.specimen.resize",detail:"lab.specimen.detail",detailHeader:"lab.specimen.detail-header",detailScroll:"lab.specimen.scroll",article:"lab.specimen.article"};
 return <div className="lab-layout-specimen">{selected==="layout-master-detail"?<MasterDetail label="Master-detail specimen" anchors={anchors} guides={guides} indexHeader={ctx=><><strong>Index</strong><Button presentation="icon" size="small" aria-label="Hide index" onClick={ctx.showDetail}><Icon name="previous"/></Button></>} index={ctx=><div className="lab-layout-sample-list">{["Record 1","Record 2","Record 3"].map(name=><Button key={name} aria-pressed={choice===name} onClick={()=>{setChoice(name);if(ctx.compact)ctx.showDetail()}}>{name}</Button>)}</div>} detailHeader={ctx=><>{!ctx.indexVisible&&<Button presentation="icon" size="small" aria-label="Show index" onClick={ctx.showIndex}><Icon name="next"/></Button>}<strong>{choice}</strong><div className="lab-layout-sample-actions">{tools}</div></>}>{tile(choice)}{tile("Details")}</MasterDetail>:<LayoutPatternSample selected={selected} guides={guides} tools={tools}/>}</div>;
}
function LayoutPatternSample({selected,guides,tools}:{selected:string;guides:boolean;tools:ReactNode}){
 const family=selected==="layout-dashboard"?"dashboard":selected==="layout-contextual"?"contextual-workspace":selected==="layout-gallery"?"gallery":"canvas";
 const pane=selected==="layout-contextual"||selected==="layout-canvas";
 const tile=(title:string)=><section className="lab-layout-sample-panel" key={title}><strong>{title}</strong></section>;
 return <SpatialLayout family={family} label="Layout specimen" guides={guides} header={ctx=><><strong>{selected==="layout-dashboard"?"Dashboard":selected==="layout-gallery"?"Gallery":selected==="layout-canvas"?"Canvas":"Workspace"}</strong><div className="lab-layout-sample-actions">{pane&&<><Button size="small" aria-pressed={ctx.secondaryVisible} onClick={ctx.toggleSecondary}>{selected==="layout-canvas"?"Tools":"Inspector"}</Button>{ctx.secondaryVisible&&<Button size="small" onClick={ctx.expanded?ctx.showPrimary:ctx.toggleExpand}>{ctx.expanded?"Restore":"Expand"}</Button>}</>}{tools}</div></>} secondary={selected==="layout-gallery"?undefined:tile(selected==="layout-contextual"?"Inspector":selected==="layout-canvas"?"Tools":"Secondary")}>
 {selected==="layout-gallery"?Array.from({length:6},(_,i)=>tile("Design "+(i+1))):pane?tile("Main area"):<>{tile("Overview")}{tile("Current work")}</>}
 </SpatialLayout>;
}
function LibrarySpecimen({selected,theme}:{selected:string;theme:"current"|"light"|"dark"}){
 const [last,setLast]=useState(""),[colorDetails,setColorDetails]=useState("");useEffect(()=>{setLast("");setColorDetails("")},[selected]);
 if(selected.startsWith("layout-"))return <LayoutSpecimen key={selected} selected={selected}/>;
 if(selected==="browser-tabs")return <div data-native-component="component.browser-tabs"><ChromeTabsSpecimen theme={theme}/></div>;
 if(selected==="button")return <div data-native-component="component.button" className="lab-showcase" data-specimen-theme={theme}>
  <section className="lab-showcase-section"><header><h2>Variants and states</h2></header><div className="lab-sample-table"><div className="lab-sample-row lab-sample-head"><span>Variant</span><span>Default</span><span>With icon</span><span>Disabled</span><span>Loading</span></div>{(["primary","secondary","outline","danger","link"] as const).map(v=><div className="lab-sample-row" key={v}><span>{v}</span><Button variant={v} onClick={()=>setLast("Action: "+v)}>Button</Button><Button icon="save" variant={v} onClick={()=>setLast(v+" · icon")}>Save</Button><Button variant={v} disabled>Disabled</Button><Button variant={v} loading>Loading</Button></div>)}</div></section>
  <section className="lab-showcase-section"><header><h2>Sizes</h2></header><div className="lab-size-samples">{(["small","medium","large"] as const).map(s=><div key={s}><span>{s}</span><Button variant="primary" size={s} onClick={()=>setLast(s+" · button")}>Button</Button><Button presentation="icon" aria-label={s+" icon button"} size={s} onClick={()=>setLast(s+" · icon")}><Icon name="add"/></Button></div>)}</div></section>
  <span className="lab-visually-hidden" role="status">{last}</span>
 </div>;
 if(selected==="colors")return <div className="lab-showcase" data-specimen-theme={theme}><section className="lab-showcase-section"><header><h2>Semantic colors</h2></header><div className="lab-color-grid">{[["Canvas","--wb-canvas"],["Chrome","--wb-surface"],["Panel","--wb-raised"],["Header","--ax-section-header"],["Accent","--wb-accent"],["Success","--wb-success"],["Warning","--wb-warning"],["Danger","--wb-danger"]].map(([n,v])=><button type="button" className="lab-color" key={n} data-architect-id="lab.color-token" data-architect-instance={n.toLowerCase()} data-revealed={colorDetails===v} aria-label={n+" color, token "+v} onClick={()=>setColorDetails(old=>old===v?"":v)}><span className="lab-color-swatch" style={{background:"var("+v+")"}}/><span>{n}</span><small className="lab-token-label" aria-hidden="true">{v}</small></button>)}</div></section></div>;
 if(selected==="typography")return <div className="lab-showcase" data-specimen-theme={theme}><section className="lab-showcase-section"><header><h2>Type hierarchy</h2></header><div className="lab-type-list">{[[26,"View title"],[16,"Section title"],[14,"Content and controls"],[12,"Supporting metadata"]].map(([s,n])=><div key={String(s)}><span style={{fontSize:Number(s),fontWeight:Number(s)>14?600:400}}>{n}</span><small>{s} px</small></div>)}</div></section></div>;
 if(selected==="spacing")return <div className="lab-showcase" data-specimen-theme={theme}><section className="lab-showcase-section"><header><h2>Spacing scale</h2></header><div className="lab-type-list">{[4,8,12,16,24,32,48].map(s=><div key={s}><span>{s} px</span><span className="lab-spacing-demo" style={{width:s}}/></div>)}</div></section></div>;
 if(selected==="ai-first"||selected==="shared-controls")return <div className="lab-showcase" data-specimen-theme={theme}><section className="lab-showcase-section"><header><h2>{selected==="ai-first"?"AI-first design":"Shared controls"}</h2></header><div className="lab-guideline">{selected==="ai-first"?<><p>AI authors through MCP. The user explores, directs and reviews.</p><p>Keep creation, editing and administration in secondary paths. Preserve exact revisions, provenance, accessibility and recovery.</p><p className="lab-muted">Architect Design Standard v1.4 · AX-02.5</p></>:<><p>Shared controls is the revisioned dependency pinned by section prototypes.</p><p>Changes propagate only through the supported library synchronization contract. Inspect actual pins and conflicts before updating.</p></>}</div></section></div>;
 const item=libItems.find(i=>i.key===selected);
 return item?.nativeKey?<div className="lab-native-showcase"><NativeComponentPreview componentKey={item.nativeKey} theme={theme}/></div>:<WorkspaceEmpty icon="library" message="Preview unavailable"/>;
}

type LibraryRecord={id:string;name:string;uiKey?:string;uiSubtype?:string;uiSourceComponent?:boolean};
type LibraryProps={archived:boolean;onReload:()=>void;projectId:string;dark:boolean;records:LibraryRecord[];query:string;onQuery:(value:string)=>void;selected?:{id:string;name:string;key:string};onSelect:(id:string,edit?:boolean)=>void;onClear:()=>void;tools:ReactNode;children:ReactNode;more:ReactNode};
export function LabLibrary({archived,onReload,projectId,dark,records,query,onQuery,selected,onSelect,onClear,tools,children,more}:LibraryProps){
 const [key,setKey]=useState(""),[theme,setTheme]=useState("current");
 const system=useDesignSystem(projectId);
 const lab=useLabIndex(projectId,"library",!archived,query,onSelect,(id,op)=>{
  onReload();
  if(op==="new"||op==="edit")onSelect(id,true);
  else if(op==="rename"&&selected?.id===id)onSelect(id);
  if(op==="remove"&&selected?.id===id)onClear();
 });
 const selectedTheme=theme==="current"?(dark?"Dark":"Light"):theme==="light"?"Light":theme==="dark"?"Dark":theme;
 const [groups,setGroups]=useState<string[]>(["buttons"]),[closedSearch,setClosedSearch]=useState<string[]>([]),[info,setInfo]=useState(false);
 const specimen=selected&&(lab.ready?lab.rows:records).some(r=>r.id===selected.id&&!r.uiSourceComponent)?libItems.find(i=>i.nativeKey===selected.key.replace(/^component\.copy\.[0-9a-f-]{36}\./,"component.")):undefined;
 const belongsToNative=(r:LibraryRecord)=>libItems.some(i=>i.nativeKey===r.uiKey);
 const projectItems=records.filter(r=>r.uiSourceComponent||!belongsToNative(r));
 const projectGroups:LibraryGroup[]=[...new Set(projectItems.map(r=>r.uiSourceComponent&&r.uiKey?.startsWith("layout.")?"Project layouts":"Project components"))].map(name=>({id:name,name,items:projectItems.filter(r=>(r.uiSourceComponent&&r.uiKey?.startsWith("layout.")?"Project layouts":"Project components")===name).map(r=>({key:r.id,name:r.name,group:name,groupId:name}))}));
 const title=selected?.name||specimen?.name||"Design library";
 const allGroups=[...projectGroups,...libraryGroups.map(g=>({...g,items:g.items.filter(i=>records.some(r=>!r.uiSourceComponent&&r.uiKey===i.nativeKey))}))];
 const match=(i:LibraryItem)=>libraryMatches(i,query)||projectItems.some(r=>r.id===i.key&&r.uiKey?.includes(query))||records.some(r=>r.uiKey===i.nativeKey&&r.name.toLowerCase().includes(query.toLowerCase()));
 return <MasterDetail label="Design library" className="lab-library-shared" indexLabel="Design library index" detailLabel="Library component" detailScrollLabel="Component specimen" railScope={workspaceIndexRailScope}
 anchors={{root:"lab.library-workspace",index:"lab.library-index",indexHeader:"lab.library-rail-header",splitter:"lab.library-resizer",detail:"lab.library-detail",detailHeader:"lab.library-header",detailScroll:"lab.library-scroll",article:"lab.library-article"}}
 indexHeader={ctx=><><label className="lab-search lab-library-search"><Icon name="search"/><input data-architect-id="lab.library-search" aria-label="Search Lab" placeholder="Search library" value={query} onChange={e=>{setClosedSearch([]);onQuery(e.target.value)}}/></label>{lab.tools}<Button presentation="icon" aria-label="Hide library index" onClick={ctx.toggleIndex}><Icon name="previous"/></Button></>}
 index={ctx=>lab.ready?lab.index(ctx,selected?.id):<div className="lab-library-groups">{allGroups.map(g=>{
  const items=g.items.filter(match);if(!items.length)return null;
  const project=projectGroups.includes(g),expanded=query?!closedSearch.includes(g.id):project?!groups.includes(g.id):groups.includes(g.id);
  return <section key={g.id} className="lab-library-category"><h2><button className="lab-library-category-toggle" data-architect-id="lab.library-group" data-architect-instance={g.id} aria-expanded={expanded} onClick={()=>{const setter=query?setClosedSearch:setGroups;setter(ids=>ids.includes(g.id)?ids.filter(i=>i!==g.id):[...ids,g.id])}}><span>{g.name}</span><Icon name={expanded?"down":"next"}/></button></h2>
  {expanded&&items.map(item=>{const record=project?records.find(r=>r.id===item.key):records.find(r=>!r.uiSourceComponent&&r.uiKey===item.nativeKey);return <button key={item.key} className="lab-library-row" data-architect-id="lab.library-item" data-architect-instance={item.key} aria-current={(record&&selected?record.id===selected.id:!selected&&item.key===key)||undefined} onClick={()=>{setKey(item.key);setInfo(false);if(record)onSelect(record.id);else onClear();if(ctx.compact)ctx.showDetail()}}>{record?.name||item.name}</button>})}</section>
 })}{!allGroups.some(g=>g.items.some(match))&&<p>No matching components</p>}{more}</div>}
 detailHeader={ctx=><>{!ctx.indexVisible&&<Button presentation="icon" aria-label="Show library index" onClick={ctx.showIndex}><Icon name="next"/></Button>}<strong data-architect-id="lab.library-name">{title}</strong><div className="lab-library-tools">
 {specimen&&<select className="lab-select" aria-label="Specimen theme" value={theme} onChange={e=>setTheme(e.target.value as typeof theme)}>{["current","light","dark",...(system?.themes||[]).filter(n=>!["Light","Dark"].includes(n))].map(v=><option key={v}>{v}</option>)}</select>}
 <Button presentation="icon" aria-label="Component details" aria-pressed={info} onClick={()=>setInfo(v=>!v)}><Icon name="info"/></Button>{tools}</div></>}>
 {!lab.ready&&lab.error&&<p role="alert">{lab.error}</p>}
 {info&&<section className="lab-detail-section"><h3>Component details</h3><p>{title}</p><p>{selected?.key||specimen?.nativeKey||specimen?.group}</p>{selected&&<code>{selected.id}</code>}</section>}
 {specimen?<DesignSurface data={system} projectId={projectId} target={selected?.id} theme={selectedTheme}><LibrarySpecimen selected={specimen.key} theme={theme==="current"?"current":selectedTheme==="Light"?"light":"dark"}/></DesignSurface>:children}
 </MasterDetail>;
}

export function LabInspector({children,onClose}:{children:ReactNode;onClose:()=>void}){
 const ref=useRef<HTMLElement>(null),drag=useRef({x:0,width:440});
 const [preferred,setWidth]=useState(440),[available,setAvailable]=useState(0),[expanded,setExpanded]=useState(false);
 const max=Math.min(620,Math.max(360,available-620)),width=Math.min(max,preferred);
 const compact=available<1080,full=compact||expanded;
 useLayoutEffect(()=>{
  const host=ref.current?.parentElement;
  if(!host)return;
  const measure=()=>setAvailable(host.clientWidth);
  const observer=new ResizeObserver(measure);observer.observe(host);measure();
  return ()=>observer.disconnect();
 },[]);
 useLayoutEffect(()=>{
  const host=ref.current?.parentElement;
  if(!host)return;
  host.style.setProperty("--lab-drawer-width",full?"0px":width+8+"px");
  return ()=>{host.style.removeProperty("--lab-drawer-width")};
 },[full,width]);
 useLayoutEffect(()=>{
  const previous=document.activeElement;
  ref.current?.focus({preventScroll:true});
  return ()=>{if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true})};
 },[]);
 const resize=(n:number)=>setWidth(Math.min(max,Math.max(360,n)));
 return <aside ref={ref} className="lab-live-inspector" data-full={full} aria-label="Design information" tabIndex={-1}
  onKeyDown={e=>{if(e.key==="Escape"&&!e.defaultPrevented){e.stopPropagation();onClose()}}}>
  {!full&&<div role="separator" aria-label="Resize workspace inspector" aria-orientation="vertical" aria-valuemin={360} aria-valuemax={max} aria-valuenow={width} tabIndex={0} className="lab-resizer"
   onPointerDown={e=>{if(!e.button){drag.current={x:e.clientX,width};e.currentTarget.setPointerCapture(e.pointerId)}}}
   onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))resize(drag.current.width+drag.current.x-e.clientX)}}
   onDoubleClick={()=>setWidth(440)}
   onKeyDown={e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();resize(e.key==="Home"?360:e.key==="End"?max:width+(e.key==="ArrowLeft"?20:-20))}}}/>}
  <section className="lab-drawer">
   <header className="lab-drawer-header"><h2>Design information</h2>
    {!compact&&<Button presentation="icon" aria-label={expanded?"Dock inspector":"Expand inspector"} onClick={()=>setExpanded(v=>!v)}><Icon name={expanded?"restore":"maximize"}/></Button>}
    <Button presentation="icon" aria-label="Close inspector" onClick={onClose}><Icon name="close"/></Button>
   </header>
   <div className="lab-drawer-content design-viewer-info">{children}</div>
  </section>
 </aside>
}
