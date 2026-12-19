import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ContextMenu,type ContextMenuItem } from "./ContextMenu.js";
import { Button, ToggleButton } from "./Buttons.js";
import { Checkbox, Dropdown } from "./Controls.js";
import { Icon, IconButton, type IconName } from "./Icon.js";
import { Panel, SelectableCard } from "./Surfaces.js";
import { Tooltip } from "./Tooltip.js";
import {Accordion,AccordionSection} from "./Collections.js";
import { filterSort, selectRows, nextSort, moveColumn, virtualWindow, copyViewConfig, type ViewConfig, type DataRow, type DataColumn, type SortKey } from "./data-model.js";

export type StatusTone="info"|"success"|"warning"|"danger"|"neutral"|"running";
export function statusTone(state:string):StatusTone {
  switch(state.toLowerCase()) {
    case "completed": case "done": case "passed": case "resolved": case "approved": return "success";
    case "failed": case "error": case "blocked": return "danger";
    case "review": case "paused": case "warning": return "warning";
    case "running": return "running";
    case "in progress": return "info";
    case "archived": case "skipped": case "queued": case "idle": case "cancelled": case "not run": return "neutral";
    default: return "info";
  }
}
export function StatusBadge({label,tone="info",instanceId}:{instanceId?:string;label:string;tone?:StatusTone}){
  const name:Record<StatusTone,IconName>={info:"info",success:"success",warning:"warning",danger:"error",neutral:"clock",running:"busy"};
  return <span className="wb-data-badge" data-composition-id={instanceId} data-tone={tone}><Icon name={name[tone]} busy={tone==="running"}/>{label}</span>;
}
export function Tag({children,instanceId}:{instanceId?:string;children:ReactNode}){return <span className="wb-data-tag" data-composition-id={instanceId}>{children}</span>;}
export function ProgressBar({label,value,context,instanceId}:{instanceId?:string;label:string;value:number;context?:string}){
  const n=Number.isFinite(value)?Math.min(100,Math.max(0,value)):undefined;
  return <div className="wb-progress" data-composition-id={instanceId}><div className="wb-progress-caption"><span>{label}{context?" · "+context:""}</span><span className="wb-numeric">{n===undefined?"Unknown":n+"%"}</span></div><progress aria-label={label} max={100} {...(n===undefined?{}:{value:n})}/></div>;
}
export function relativeDateText(value:number,now=Date.now(),locale="en-GB"){
  if(!Number.isFinite(value)||!Number.isFinite(now)||!Number.isFinite(new Date(value).getTime()))return "Unknown date";
  const seconds=Math.round((value-now)/1000),abs=Math.abs(seconds);
  const unit:Intl.RelativeTimeFormatUnit=abs<60?"second":abs<3600?"minute":abs<86400?"hour":"day";
  const divisor=unit==="second"?1:unit==="minute"?60:unit==="hour"?3600:86400;
  return new Intl.RelativeTimeFormat(locale,{numeric:"auto"}).format(Math.round(seconds/divisor),unit);
}
export function RelativeDate({value,now=Date.now()}:{value:number;now?:number}){
  const relative=relativeDateText(value,now);
  if(relative==="Unknown date")return <span className="wb-detail">{relative}</span>;
  const absolute=new Date(value).toLocaleString("en-GB");
  return <time dateTime={new Date(value).toISOString()} title={absolute} aria-label={relative+" ("+absolute+")"}>{relative}</time>;
}
export function RecordIndexRegion({children,disabled,onFiles}:{
 children:ReactNode;disabled:boolean;onFiles:(files:File[])=>void;
}){
 const [indexDrop,setIndexDrop]=useState(false);
 return <section className="ar-layout collection knowledge-index"
  data-file-hover={indexDrop||undefined}
  onDragOver={event=>{
   if(!event.dataTransfer.types.includes("Files"))return;
   event.preventDefault();
   event.dataTransfer.dropEffect=disabled?"none":"copy";
   setIndexDrop(!disabled);
  }}
  onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setIndexDrop(false);}}
  onDropCapture={event=>{
   setIndexDrop(false);
   if(!event.dataTransfer.types.includes("Files"))return;
   const files=Array.from(event.dataTransfer.files);
   const zip=files.some(file=>/\.zip$/i.test(file.name));
   if(!zip&&!disabled&&event.target instanceof Element&&event.target.closest("[data-reader-destination]"))return;
   event.preventDefault();
   if(disabled)return;
   onFiles(files);
  }}>{children}</section>;
}

export type TreeNode={id:string;label:string;icon?:IconName;children?:readonly TreeNode[];selectable?:boolean;disabled?:boolean;group?:boolean;defaultExpanded?:boolean};
export function TreeView({nodes,selected,onSelect,label="Hierarchy",storageKey,revealId,fileTree=false,organizeFolders=false,searching=false,onMove,recordMenu,onFiles}:{onFiles?:(id:string,files:File[])=>void;recordMenu?:(id:string)=>ContextMenuItem[];fileTree?:boolean;organizeFolders?:boolean;searching?:boolean;onMove?:(source:string,target:string,after:boolean,inside?:boolean)=>void;nodes:readonly TreeNode[];selected:string;onSelect:(id:string)=>void;label?:string;storageKey?:string;revealId?:string}){
 const [remembered,setRemembered]=useState<Record<string,boolean>>(()=>{
  try{return storageKey?JSON.parse(localStorage.getItem(storageKey)??"{}") as Record<string,boolean>:{};}catch{return {};}
 });
 function expand(id:string,opened:boolean){
  const next={...remembered,[id]:opened};
  setRemembered(next);
  if(storageKey)try{localStorage.setItem(storageKey,JSON.stringify(next));}catch{/* The session still retains expansion. */}
 }
 function includesSelection(node:TreeNode):boolean{return node.id===selected||!!node.children?.some(includesSelection);}
 const [drag,setDrag]=useState<string|null>(null);
 const [over,setOver]=useState<{id:string;edge:"before"|"after"|"inside"}|null>(null);
 const [searchClosed,setSearchClosed]=useState<Set<string>>(new Set());
 useEffect(()=>{if(!searching)setSearchClosed(new Set());},[searching]);
 function finishDrag(){setDrag(null);setOver(null);}
 function dropProps(node:TreeNode){
  if(!fileTree||(!onMove&&!onFiles))return {};
  function destination(event:React.DragEvent<HTMLButtonElement>){
   const bounds=event.currentTarget.getBoundingClientRect();
   const part=(event.clientY-bounds.top)/bounds.height;
   return node.group&&(!organizeFolders||part>=.25&&part<=.75)?"inside" as const:event.clientY<bounds.top+bounds.height/2?"before" as const:"after" as const;
  }
  return {
   draggable:!!onMove&&(!node.group||organizeFolders),
   "data-drop":over?.id===node.id?over.edge:undefined,
   onDragStart:(event:React.DragEvent<HTMLButtonElement>)=>{
    event.dataTransfer.effectAllowed="move";
    event.dataTransfer.setData("application/x-architect-record",node.id);
    setDrag(node.id);
   },
   onDragEnd:finishDrag,
   onDragOver:(event:React.DragEvent<HTMLButtonElement>)=>{
    if(event.dataTransfer.types.includes("Files")){
     event.preventDefault();
     const archive=Array.from(event.dataTransfer.items).some(item=>item.type.includes("zip"));
     const allowed=onFiles&&!node.group&&!node.disabled&&!archive;
     if(allowed&&over?.id!==node.id)setOver({id:node.id,edge:"inside"});
     return;
    }
    if(drag===node.id||(!drag&&!(organizeFolders&&event.dataTransfer.types.includes("application/x-architect-lab"))))return;
    event.preventDefault();event.dataTransfer.dropEffect="move";
    const edge=destination(event);
    if(over?.id!==node.id||over.edge!==edge)setOver({id:node.id,edge});
   },
   onDragLeave:(event:React.DragEvent<HTMLButtonElement>)=>{
    if(!event.currentTarget.contains(event.relatedTarget as Node|null))setOver(null);
   },
   onDrop:(event:React.DragEvent<HTMLButtonElement>)=>{
    if(event.dataTransfer.types.includes("Files")){
     finishDrag();if(event.defaultPrevented)return;
     event.preventDefault();event.stopPropagation();
     if(!node.group&&!node.disabled)onFiles?.(node.id,Array.from(event.dataTransfer.files));
     return;
    }
    const source=drag||(organizeFolders&&event.dataTransfer.getData("application/x-architect-lab"));
    if(!source||source===node.id)return;
    event.preventDefault();
    const edge=destination(event);
    if(edge==="inside")expand(node.id,true);
    onMove?.(source,node.id,edge==="after",edge==="inside");finishDrag();
   }
  };
 }
 function leaf(node:TreeNode,branch=false,open?:boolean){
  function activate(){
   if(open!==undefined){
    if(searching){
     const next=new Set(searchClosed);
     if(open)next.add(node.id);else next.delete(node.id);
     setSearchClosed(next);
    }else expand(node.id,!open);
    if(!open||organizeFolders)onSelect(node.id);
    return;
   }
   if(branch)expand(node.id,true);
   onSelect(node.id);
  }
  return <Button className="wb-tree-leaf" variant="link" icon={open===undefined?node.icon??"file":open?"folderOpen":"folder"}
   aria-expanded={open} aria-current={node.id===selected?"page":undefined} aria-pressed={node.id===selected}
   data-reader-destination={!node.group&&(node.selectable||!node.children)||undefined}
   disabled={node.disabled} onClick={activate} {...dropProps(node)}>
   <Tooltip text={node.label} className="wb-tree-label-anchor" overflowOnly focusOwner><span className="wb-tree-label" data-tooltip-truncate>{node.label}</span></Tooltip>
  </Button>;
 }
 function render(items:readonly TreeNode[]){
  return <ul>{items.map(node=>{
   if(fileTree && node.group){
    const open=searching?!searchClosed.has(node.id):remembered[node.id]??!!(node.defaultExpanded||includesSelection(node));
    return <li key={node.id}>{organizeFolders&&recordMenu?<ContextMenu label={node.label} items={recordMenu(node.id)} focusable={false}>{leaf(node,false,open)}</ContextMenu>:leaf(node,false,open)}
     {open&&!!node.children?.length&&render(node.children)}
    </li>;
   }
   if(!node.children)return <li key={node.id}>{recordMenu&&!node.group?
    <ContextMenu label={node.label} items={recordMenu(node.id)} focusable={false}>{leaf(node)}</ContextMenu>:leaf(node)}</li>;
   const opened=node.id===revealId||(remembered[node.id]??(node.defaultExpanded||includesSelection(node)));
   return <li key={node.id}><Accordion variant="tree" label={node.label} items={[{id:node.id,label:node.label,content:render(node.children),
    leading:node.selectable?leaf(node,true):undefined,iconOnly:node.selectable,disabled:node.disabled||node.id===revealId}]}
    opened={opened?[node.id]:[]} onChange={ids=>expand(node.id,ids.length>0)}/></li>;
  })}</ul>;
 }
 return <nav className="wb-tree" data-file-tree={fileTree||undefined} aria-label={label}
  onDragOver={event=>{if(fileTree&&event.dataTransfer.types.includes("Files")){event.preventDefault();event.dataTransfer.dropEffect="none";}}}
  onDrop={event=>{if(fileTree&&event.dataTransfer.types.includes("Files")){event.preventDefault();finishDrag();}}}>
  {render(nodes)}
  {drag&&nodes.some(node=>node.group)&&!nodes.some(node=>node.id==="unfiled")&&
   <Button className="wb-tree-leaf wb-drop-root" variant="link" icon="file" {...dropProps({id:"unfiled",group:true,label:"Move to root"})}>Move to root</Button>}
 </nav>;
}

export function SeriesBars({items,label,multicolor=false}:{items:readonly {label:string;value:number}[];label:string;multicolor?:boolean}){
  const max=Math.max(1,...items.map(x=>x.value));
  return <div className="wb-chart-bars" role="group" aria-label={label}>{items.map((item,i)=><div key={item.label} className="wb-chart-row"><span>{item.label}</span><span className="wb-chart-track" aria-hidden="true"><span className="wb-chart-fill" style={{inlineSize:Math.max(0,item.value)/max*100+"%",background:multicolor?"var(--wb-chart-"+(i%5+1)+")":"var(--wb-chart-1)"}}/></span><span className="wb-numeric">{item.value}</span></div>)}</div>;
}
type Saved=ViewConfig&{name:string};

export function DataTable({rows,columns,instanceId}:{instanceId?:string;rows:readonly DataRow[];columns:readonly DataColumn[]}){
  const id=useId(),scroll=useRef<HTMLDivElement>(null),table=useRef<HTMLTableElement>(null),header=useRef<HTMLTableRowElement>(null),searchInput=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState(""),[filters,setFilters]=useState<Record<string,string>>({}),[sort,setSort]=useState<SortKey[]>([]);
  const [order,setOrder]=useState(()=>columns.map(c=>String(c.id))),[hidden,setHidden]=useState<string[]>([]),[saved,setSaved]=useState<Saved[]>([]),[preset,setPreset]=useState("");
  const [columnWidths,setColumnWidths]=useState<Record<string,number>>({}),[resizing,setResizing]=useState<string|null>(null);
  const resize=useRef<{id:string;start:number;width:number;unit:number}|null>(null);
  const [selected,setSelected]=useState<string[]>([]),[active,setActive]=useState<string|null>(null),anchor=useRef<string|null>(null);
  const [inline,setInline]=useState<string|null>(null),[inspector,setInspector]=useState<string|null>(null),[view,setView]=useState<"list"|"cards">("list");
  const [offset,setOffset]=useState(0),[height,setHeight]=useState(288),[rowHeight,setRowHeight]=useState(26),[drop,setDrop]=useState<string|null>(null),dragged=useRef<string|null>(null);
  const now=useMemo(()=>Date.now(),[rows]);
  const searchableColumns=useMemo(()=>columns.map(c=>c.id==="updated"?{...c,display:(row:DataRow)=>relativeDateText(row.updated,now)+" "+new Date(row.updated).toLocaleString("en-GB")}:c),[columns,now]);
  const filtered=useMemo(()=>filterSort(rows,searchableColumns,query,filters,sort),[rows,searchableColumns,query,filters,sort]);
  const ids=useMemo(()=>filtered.map(r=>r.id),[filtered]);
  const visibleSelected=selected.filter(id=>ids.includes(id)).length;
  const activeFilterCount=columns.filter(c=>!!filters[c.id]?.trim()).length;
  const hiddenFilterCount=columns.filter(c=>hidden.includes(c.id)&&!!filters[c.id]?.trim()).length;
  const visible=order.filter(c=>!hidden.includes(c)).map(c=>columns.find(x=>x.id===c)).filter((c):c is DataColumn=>!!c);
  const entries=useMemo(()=>filtered.flatMap(row=>inline===row.id?[{row,detail:false},{row,detail:true}]:[{row,detail:false}]),[filtered,inline]);
  const {start,end,before,after}=virtualWindow(entries.length,offset,rowHeight,Math.min(height,576));
  const current=active&&ids.includes(active)?active:ids[0]??null;
  const focusVisible=entries.slice(start,end).some(e=>!e.detail&&e.row.id===current);
  const info=rows.find(r=>r.id===inspector);
  useLayoutEffect(()=>{
    const el=scroll.current,h=header.current;if(!el||!h)return;
    const measure=()=>{setHeight(Math.min(576,el.clientHeight||288));setRowHeight(Math.max(26,Math.ceil(h.getBoundingClientRect().height)));setOffset(el.scrollTop);};
    measure();const observer=new ResizeObserver(measure);observer.observe(el);observer.observe(h);return()=>observer.disconnect();
  },[view]);
  useEffect(()=>{if(scroll.current){scroll.current.scrollTop=0;setOffset(0);}},[query,filters,sort]);
  function choose(row:DataRow,toggle=false,range=false){setSelected(prev=>selectRows(ids,prev,anchor.current,row.id,toggle,range));setActive(row.id);if(!range)anchor.current=row.id;}
  function focusRow(row:DataRow){setActive(row.id);const i=entries.findIndex(e=>!e.detail&&e.row.id===row.id);const el=scroll.current;if(el&&i>=0){const top=i*rowHeight;if(top<el.scrollTop)el.scrollTop=top;else if(top+rowHeight>el.scrollTop+el.clientHeight-rowHeight)el.scrollTop=top+2*rowHeight-el.clientHeight;setOffset(el.scrollTop);}}
  function save(){const name=preset.trim();if(!name)return;setSaved(prev=>[...prev.filter(p=>p.name!==name),{name,...copyViewConfig({sort,order,hidden,widths:columnWidths,query,filters})}]);}
  function restore(name:string){const p=saved.find(s=>s.name===name);if(p){const copy=copyViewConfig(p);setSort(copy.sort);setOrder(copy.order);setHidden(copy.hidden);setColumnWidths(copy.widths);setQuery(copy.query);setFilters(copy.filters);setPreset(p.name);}}
  function cell(row:DataRow,c:DataColumn){if(c.id==="status")return <StatusBadge label={row.status} tone={statusTone(row.status)}/>;if(c.id==="category")return <Tag>{row.category}</Tag>;if(c.id==="updated")return <RelativeDate value={row.updated} now={now}/>;return <span className="wb-data-cell-text">{c.display?.(row)??row[c.id]}</span>;}
  const defaultWidths=useMemo(()=>Object.fromEntries(columns.map(c=>[c.id,c.id==="name"?44:c.id==="status"?18:c.id==="category"?19:c.id==="progress"?11:c.id==="updated"?16:Math.min(32,rows.reduce((max,r)=>Math.max(max,String(c.display?.(r)??r[c.id]).length+3),Math.max(9,c.label.length+6)))])),[columns,rows]);
  const widths=visible.map(c=>columnWidths[c.id]??defaultWidths[c.id]??12);
  function resizeColumn(key:string,width:number){setColumnWidths(prev=>({...prev,[key]:Math.max(8,Math.min(64,Math.round(width)))}));}
  const config=<div className="wb-data-config-content">
    <div className="wb-data-config-group"><span className="wb-detail">Visible columns</span><div className="wb-data-config-columns">{order.map(key=>{const c=columns.find(x=>x.id===key);if(!c)return null;return <Checkbox key={key} label={c.label} checked={!hidden.includes(key)} disabled={!hidden.includes(key)&&visible.length===1} onChange={checked=>setHidden(prev=>checked?prev.filter(x=>x!==key):[...prev,key])}/>;})}</div></div>
    <div className="wb-data-config-group"><span className="wb-detail">Saved views</span><div className="wb-data-config-actions">
      <input className="wb-input" aria-label="Configuration name" placeholder="Configuration name" value={preset} onChange={e=>setPreset(e.target.value)}/><Button disabled={!preset.trim()} onClick={save} icon="save">Save view</Button>
      <Dropdown label="Restore saved view" value="" options={[{value:"",label:"Restore view…"},...saved.map(p=>({value:p.name,label:p.name}))]} onChange={name=>{if(name)restore(name);}}/>
      <Button icon="refresh" onClick={()=>{setSort([]);setHidden([]);setOrder(columns.map(c=>String(c.id)));setFilters({});setQuery("");setColumnWidths({});}}>Reset view</Button>
    </div></div></div>;
  return <div data-composition-id={instanceId}>
    <div className="wb-data-toolbar"><input ref={searchInput} className="wb-input" aria-label="Search all rows" placeholder="Search all rows…" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<IconButton name="close" label="Clear table search" onClick={()=>{setQuery("");searchInput.current?.focus();}}/>}
      <ToggleButton pressed={view==="list"} onToggle={()=>setView("list")}>List</ToggleButton><ToggleButton pressed={view==="cards"} onToggle={()=>setView("cards")}>Cards</ToggleButton>
      <Button disabled={!current} icon="view" onClick={()=>setInspector(current)}>Inspector</Button>
      <Button disabled={!current||view!=="list"} icon="expand" onClick={()=>setInline(v=>v===current?null:current)}>{inline!==null&&inline===current?"Collapse row":"Expand row"}</Button>
    </div>
    <AccordionSection label="Columns and saved views" icon="settings">{config}</AccordionSection>
    <AccordionSection label="Column filters" icon="filter" leading={activeFilterCount>0&&<Tag>{activeFilterCount} active</Tag>}><div className="wb-data-filters">{columns.map(c=><label key={c.id} className="wb-field"><span>{c.label}{hidden.includes(c.id)?" (hidden column)":""}</span><input className="wb-input" aria-label={"Filter "+c.label} placeholder={"Filter "+c.label} value={filters[c.id]??""} onChange={e=>setFilters(prev=>({...prev,[c.id]:e.target.value}))}/></label>)}</div>{activeFilterCount>0&&<div className="wb-toolbar wb-data-filter-summary"><Button icon="filter" size="small" onClick={()=>setFilters({})}>Clear column filters</Button>{hiddenFilterCount>0&&<span className="wb-detail">{hiddenFilterCount} on hidden columns</span>}</div>}</AccordionSection>
    <div className="wb-data-toolbar"><p className="wb-detail" role="status">{filtered.length} records · {selected.length} selected{selected.length>visibleSelected?` (${selected.length-visibleSelected} outside filter)`:""} · Shift-click headers for multi-sort</p>{selected.length>0&&<Button icon="close" onClick={()=>{setSelected([]);anchor.current=null;(table.current??searchInput.current)?.focus({preventScroll:true});}}>Clear selection</Button>}</div>
    <div className="wb-data-layout" data-inspector={!!info}>
      <div>{view==="list"?<div ref={scroll} className="wb-data-scroll" style={{blockSize:"18rem",maxBlockSize:"18rem",overflow:"auto"}} onScroll={e=>setOffset(e.currentTarget.scrollTop)}>
        <table ref={table} className="wb-data-table" role="grid" aria-label="Project records" aria-multiselectable="true" aria-rowcount={entries.length+1} aria-colcount={visible.length} tabIndex={0}
          aria-activedescendant={current&&focusVisible?id+"-row-"+current:undefined}
          style={{"--wb-data-row-height":rowHeight+"px","--wb-data-min-width":widths.reduce((a,b)=>a+b,0)+"ch"} as CSSProperties}
          onKeyDown={e=>{if(e.target!==e.currentTarget)return;if(!filtered.length)return;const index=Math.max(0,ids.indexOf(current??""));const next=e.key==="Home"?0:e.key==="End"?filtered.length-1:e.key==="ArrowDown"?Math.min(filtered.length-1,index+1):e.key==="ArrowUp"?Math.max(0,index-1):-1;
            if(next>=0){e.preventDefault();const row=filtered[next]!;if(e.shiftKey)choose(row,e.ctrlKey||e.metaKey,true);focusRow(row);}else if(e.key===" "||e.key==="Enter"){e.preventDefault();choose(filtered[index]!,e.ctrlKey||e.metaKey,e.shiftKey);}}}>
          <colgroup>{visible.map((c,i)=><col key={c.id} style={{width:widths[i]+"ch"}}/>)}</colgroup>
          <thead><tr ref={header} aria-rowindex={1}>{visible.map((c,i)=>{const index=sort.findIndex(s=>s.id===c.id),direction=sort[index]?.direction;return <th key={c.id} scope="col" data-numeric={!!c.numeric} aria-sort={index===0?(direction==="asc"?"ascending":"descending"):undefined} data-drop={drop===c.id} data-resizing={resizing===c.id} draggable={resizing===null}
            onDragStart={e=>{dragged.current=c.id;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",c.id);}}
            onDragOver={e=>{if(dragged.current){e.preventDefault();setDrop(c.id);}}} onDragEnd={()=>{dragged.current=null;setDrop(null);}}
            onDrop={e=>{e.preventDefault();const from=dragged.current;if(from)setOrder(prev=>moveColumn(prev,from,c.id));dragged.current=null;setDrop(null);}}>
            <button type="button" aria-label={c.label+(direction?", "+direction+", sort priority "+(index+1):", not sorted")} onClick={e=>setSort(prev=>nextSort(prev,c.id,e.shiftKey))} onKeyDown={e=>{if(e.altKey&&(e.key==="ArrowLeft"||e.key==="ArrowRight")){e.preventDefault();const target=visible[i+(e.key==="ArrowRight"?1:-1)];if(target)setOrder(prev=>moveColumn(prev,c.id,target.id));}}}>{c.label}{direction&&<span className="wb-sort-order">{direction==="asc"?"↑":"↓"}{index+1}</span>}</button><span className="wb-column-resize" role="separator" aria-orientation="vertical" aria-label={"Resize "+c.label} aria-valuemin={8} aria-valuemax={64} aria-valuenow={widths[i]!} tabIndex={0} data-resizing={resizing===c.id}
              onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();e.currentTarget.focus();const cell=e.currentTarget.parentElement;if(!cell)return;resize.current={id:c.id,start:e.clientX,width:widths[i]!,unit:Math.max(1,cell.getBoundingClientRect().width/widths[i]!)};setResizing(c.id);e.currentTarget.setPointerCapture(e.pointerId);}}
              onPointerMove={e=>{const drag=resize.current;if(drag?.id===c.id)resizeColumn(c.id,drag.width+(e.clientX-drag.start)/drag.unit);}}
              onPointerUp={()=>{resize.current=null;setResizing(null);}} onPointerCancel={()=>{resize.current=null;setResizing(null);}} onLostPointerCapture={()=>{resize.current=null;setResizing(null);}}
              onKeyDown={e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();e.stopPropagation();resizeColumn(c.id,widths[i]!+(e.key==="ArrowRight"?1:-1)*(e.shiftKey?4:1));}}}/></th>;})}</tr></thead>
          <tbody>{before>0&&<tr aria-hidden="true" className="wb-data-spacer"><td colSpan={visible.length} style={{height:before,"--wb-spacer-height":before+"px"} as CSSProperties}/></tr>}
          {entries.slice(start,end).map(({row,detail},i)=>detail?<tr key={row.id+"-detail"} aria-rowindex={start+i+2} className="wb-data-detail"><td colSpan={visible.length}>{row.reference} · {row.progress}% complete <button type="button" className="wb-button" onClick={()=>setInspector(row.id)}>Inspect</button></td></tr>:
            <tr id={id+"-row-"+row.id} key={row.id} aria-rowindex={start+i+2} aria-selected={selected.includes(row.id)} data-active={row.id===current} data-data-row="" data-stripe={((start+i)%2===1)}
              onMouseDown={e=>{if(e.button===0&&(e.shiftKey||e.ctrlKey||e.metaKey))e.preventDefault();}} onClick={e=>{choose(row,e.ctrlKey||e.metaKey,e.shiftKey);table.current?.focus({preventScroll:true});}} onDoubleClick={()=>setInline(v=>v===row.id?null:row.id)}>
              {visible.map(c=><td key={c.id} className={c.numeric?"wb-numeric":undefined}>{cell(row,c)}</td>)}</tr>)}
          {after>0&&<tr aria-hidden="true" className="wb-data-spacer"><td colSpan={visible.length} style={{height:after,"--wb-spacer-height":after+"px"} as CSSProperties}/></tr>}</tbody>
        </table>{!filtered.length&&<p className="wb-detail">No matching records.</p>}
      </div>:<CardPage rows={filtered} selected={selected} onSelect={row=>choose(row)} />}
      </div>
      {info&&<Panel title="Inspector" actions={<IconButton name="close" label="Close inspector" onClick={()=>setInspector(null)}/>}><div className="wb-data-inspector"><h3 className="wb-h3">{info.name}</h3><dl><dt>Reference</dt><dd>{info.reference}</dd><dt>State</dt><dd><StatusBadge label={info.status} tone={statusTone(info.status)}/></dd><dt>Category</dt><dd>{info.category}</dd><dt>Updated</dt><dd><RelativeDate value={info.updated} now={now}/></dd></dl><ProgressBar label="Completion" value={info.progress}/></div></Panel>}
    </div>
  </div>;
}
function CardPage({rows,selected,onSelect}:{rows:readonly DataRow[];selected:readonly string[];onSelect:(row:DataRow)=>void}){
  const [page,setPage]=useState(0),size=24,max=Math.max(0,Math.ceil(rows.length/size)-1),current=Math.min(page,max);
  useEffect(()=>{if(page!==current)setPage(current);},[page,current]);
  return <div><div className="wb-grid">{rows.slice(current*size,(current+1)*size).map(row=><SelectableCard key={row.id} title={row.name} selected={selected.includes(row.id)} onSelect={()=>onSelect(row)}/>)}</div>
    {!rows.length&&<p className="wb-detail">No matching records.</p>}<div className="wb-data-toolbar"><Button icon="previous" disabled={current===0} onClick={()=>setPage(current-1)}>Previous</Button><span className="wb-detail">{rows.length?`Page ${current+1} / ${max+1}`:"0 records"}</span><Button icon="next" disabled={current>=max} onClick={()=>setPage(current+1)}>Next</Button></div></div>;
}
