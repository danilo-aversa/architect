import { useId, useState, type ReactNode, type ComponentPropsWithoutRef } from "react";
import { Button } from "./Buttons.js";
import { Icon, IconButton, type IconName } from "./Icon.js";

/** Record row. label and extra must be non-interactive; put independent actions beside the row. */
export function ListRow({label,detail,icon,selected,onClick,extra,className="",children,depth=0,disabled=false,...props}:{
  label?:ReactNode;detail?:string;icon?:IconName;selected?:boolean;onClick?:()=>void;extra?:ReactNode;className?:string;
  children?:ReactNode;depth?:number;disabled?:boolean;
} & Omit<ComponentPropsWithoutRef<"button">,"children"|"onClick"|"disabled"|"style">){
  const level=Math.max(0,Math.min(5,Math.floor(depth)));
  const contents=<>{icon&&<Icon name={icon}/>}<span className="wb-list-row-text">{children??<><strong title={typeof label==="string"?label:undefined}>{label}</strong>{detail&&<span className="wb-caption">{detail}</span>}</>}</span>{extra}</>;
  return onClick?<Button {...props} className={"wb-list-row ar-record-row "+className} data-depth={level} aria-pressed={selected} disabled={disabled} onClick={onClick}>{contents}</Button>:<div className={"wb-list-row ar-record-row "+className} data-depth={level} data-selected={!!selected}>{contents}</div>;
}

export type AccordionItem={id:string;label:string;content:ReactNode;disabled?:boolean};
/** The consumer owns open IDs; no owner data is mutated by expanding a group. */
export function Accordion({label,items,opened,onChange,multiple=false,instanceId}:{instanceId?:string;
  label:string;items:readonly AccordionItem[];opened:readonly string[];onChange:(ids:string[])=>void;multiple?:boolean;
}){
  const prefix=useId();
  const valid=items.filter(item=>opened.includes(item.id)).map(item=>item.id);
  const expanded=multiple?valid:valid.slice(0,1);
  function toggle(id:string){onChange(expanded.includes(id)?expanded.filter(x=>x!==id):multiple?[...expanded,id]:[id]);}
  return <div className="wb-accordion wb-section-stack" data-composition-id={instanceId} role="group" aria-label={label}>{items.map((item,index)=>{
    const active=expanded.includes(item.id),id=prefix+"-"+index;
    return <div className="wb-accordion-item" key={item.id}><Button id={id+"-trigger"} className="wb-accordion-trigger" aria-expanded={active} aria-controls={id} icon="expand" disabled={item.disabled} onClick={()=>toggle(item.id)}>{item.label}</Button>
      <div id={id} className="wb-accordion-content" role="region" aria-labelledby={id+"-trigger"} hidden={!active}>{item.content}</div></div>;
  })}</div>;
}

export function Divider({orientation="horizontal",instanceId}:{orientation?:"horizontal"|"vertical";instanceId?:string}){
  return <span data-composition-id={instanceId} className="wb-divider" role="separator" aria-orientation={orientation} data-orientation={orientation}/>;
}

export function FilterChip({label,onRemove,disabled=false,instanceId}:{instanceId?:string;label:string;onRemove:()=>void;disabled?:boolean}){
  return <span data-composition-id={instanceId} className="wb-filter-chip"><span>{label}</span><IconButton name="close" label={"Remove filter "+label} disabled={disabled} onClick={onRemove}/></span>;
}

/** One-based page numbers; zero pages is a distinct empty state, not page 1. */
export function Pagination({label="Pagination",page,pageCount,onPage,disabled=false,instanceId}:{instanceId?:string;
  label?:string;page:number;pageCount:number;onPage:(page:number)=>void;disabled?:boolean;
}){
  const valid=Number.isInteger(pageCount)&&pageCount>=0&&Number.isInteger(page)&&((pageCount===0&&page===0)||(page>=1&&page<=pageCount));
  return <nav data-composition-id={instanceId} className="wb-toolbar wb-pagination" aria-label={label}>
    <Button size="small" disabled={disabled||!valid||page<=1} onClick={()=>onPage(page-1)}>Previous</Button>
    <span role="status" className="wb-detail">{!valid?"Page unavailable":pageCount===0?"No pages":"Page "+page+" of "+pageCount}</span>
    <Button size="small" disabled={disabled||!valid||pageCount===0||page>=pageCount} onClick={()=>onPage(page+1)}>Next</Button>
  </nav>;
}

/** A single section uses the canonical Accordion, retaining mounted content. */
export function AccordionSection({label,defaultOpen=false,children,instanceId}:{instanceId?:string;label:string;defaultOpen?:boolean;children:ReactNode}){
 const [opened,setOpened]=useState<string[]>(()=>defaultOpen?["section"]:[]);
 return <Accordion instanceId={instanceId} label={label} items={[{id:"section",label,content:children}]} opened={opened} onChange={setOpened}/>;
}
