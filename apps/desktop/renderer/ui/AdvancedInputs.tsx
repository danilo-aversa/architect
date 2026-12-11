import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "./Buttons.js";
import { Checkbox } from "./Controls.js";
import { Icon, IconButton, type IconName } from "./Icon.js";
import { Tag } from "./DataDisplay.js";
import { stepActiveIndex } from "./interaction-model.js";

export type SuggestionOption={id:string;label:string;detail?:string;icon?:IconName};
/** Controlled query and selection. The owner supplies already scoped suggestions and loading/error. */
export function Autocomplete({label,query,options,selectedId,onQuery,onSelect,loading=false,error,disabled=false,open,onOpenChange}:{
  label:string;query:string;options:readonly SuggestionOption[];selectedId?:string;onQuery:(query:string)=>void;onSelect:(option:SuggestionOption)=>void;loading?:boolean;error?:string;disabled?:boolean;open:boolean;onOpenChange:(open:boolean)=>void;
}){
 const id=useId(),input=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null);
 const [active,setActive]=useState(0);
 const visible=open&&!disabled;
 const index=options.length?Math.max(0,Math.min(active,options.length-1)):-1;
 useEffect(()=>{
   if(!visible||loading||document.activeElement!==input.current||index<0)return;
   const box=list.current,option=document.getElementById(id+"-"+index);
   if(!box||!option)return;
   const a=box.getBoundingClientRect(),b=option.getBoundingClientRect();
   if(b.top<a.top)box.scrollTop+=b.top-a.top;
   else if(b.bottom>a.bottom)box.scrollTop+=b.bottom-a.bottom;
 },[visible,loading,index,id,options]);
 function choose(option:SuggestionOption){
   if(disabled||loading||!options.some(x=>x.id===option.id))return;
   onSelect(option);onOpenChange(false);
 }
 function key(e:KeyboardEvent<HTMLInputElement>){
   if(e.nativeEvent.isComposing)return;
   if(e.key==="Escape"&&visible){e.preventDefault();e.stopPropagation();onOpenChange(false);return;}
   if(disabled||loading)return;
   if(e.key==="ArrowDown"||e.key==="ArrowUp"){
     e.preventDefault();onOpenChange(true);
     setActive(stepActiveIndex(options.length,visible?index:-1,e.key==="ArrowDown"?1:-1));return;
   }
   if(e.key==="Enter"&&visible&&index>=0&&options[index]){e.preventDefault();choose(options[index]!);}
 }
 function match(text:string){
   const term=query.trim(),at=text.toLowerCase().indexOf(term.toLowerCase());
   return !term||at<0?text:<>{text.slice(0,at)}<mark className="wb-autocomplete-match">{text.slice(at,at+term.length)}</mark>{text.slice(at+term.length)}</>;
 }
 return <div className="wb-autocomplete" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))onOpenChange(false);}}>
   <label className="wb-field">{label}<input ref={input} className="wb-input" role="combobox" aria-expanded={visible} aria-controls={visible?id:undefined} aria-autocomplete="list" aria-invalid={!!error||undefined} aria-describedby={error?id+"-error":undefined} aria-activedescendant={visible&&!loading&&index>=0?id+"-"+index:undefined} disabled={disabled} value={query} onFocus={()=>{if(!error&&!selectedId){setActive(0);onOpenChange(true);}}} onChange={e=>{onQuery(e.target.value);setActive(0);onOpenChange(true);}} onKeyDown={key}/></label>
   {error&&<p id={id+"-error"} className="wb-field-error" role="status">{error}</p>}
   {visible&&<><div id={id} ref={list} role="listbox" aria-label={label+" suggestions"} aria-busy={loading||undefined} className="wb-autocomplete-options">
     {!loading&&options.map((option,i)=><button type="button" role="option" tabIndex={-1} aria-selected={selectedId===option.id} data-highlighted={index===i} id={id+"-"+i} key={option.id} className="wb-button wb-autocomplete-option" onMouseDown={e=>e.preventDefault()} onClick={()=>choose(option)}>{option.icon&&<Icon name={option.icon}/>}<span>{match(option.label)}</span>{option.detail&&<span className="wb-caption">{option.detail}</span>}</button>)}
   </div>{loading?<p role="status" className="wb-caption"><Icon name="busy" busy/> Loading suggestions…</p>:!options.length?<p role="status" className="wb-caption">No matches</p>:null}</>}
 </div>;
}

/** Multi-selection of unique strings; predefined mode rejects unknown values. No persistence or owner effects. */
export function TokenInput({label,values,options=[],mode="tags",onChange,disabled=false}:{
 label:string;values:readonly string[];options?:readonly string[];mode?:"tags"|"select";onChange:(values:string[])=>void;disabled?:boolean;
}){
 const [query,setQuery]=useState(""),[error,setError]=useState("");
 const id=useId(),selected=[...new Set(values)];
 function add(input:string){
   if(disabled)return;const value=input.trim();if(!value)return;
   if(mode==="select"&&!options.includes(value)){setError("Choose an available option.");return;}
   if(selected.includes(value)){setError("Already selected.");return;}
   onChange([...selected,value]);setQuery("");setError("");
 }
 function remove(value:string){if(!disabled){onChange(selected.filter(x=>x!==value));setError("");}}
 return <div role="group" aria-label={label} className="wb-token-input wb-section-stack">
   <div className="wb-token-field">{selected.map(value=><span key={value} className="wb-token"><Tag>{value}</Tag><IconButton data-size="small" name="close" label={"Remove "+value} disabled={disabled} onClick={()=>remove(value)}/></span>)}
   <input aria-label={mode==="tags"?"Add tag":"Find option"} aria-invalid={!!error||undefined} aria-describedby={error?id:undefined} className="wb-input" value={query} disabled={disabled} placeholder={mode==="tags"?"Add tag…":"Find option…"} onChange={e=>{setQuery(e.target.value);setError("");}} onKeyDown={e=>{if(e.nativeEvent.isComposing||disabled)return;if(e.key==="Enter"){e.preventDefault();add(query);}if(e.key==="Backspace"&&!query&&selected.length){e.preventDefault();remove(selected[selected.length-1]!);}}}/></div>
   {error&&<p id={id} role="alert" className="wb-field-error">{error}</p>}
   {options.length>0&&<div className="wb-token-choices">{[...new Set(options)].filter(v=>v.toLowerCase().includes(query.toLowerCase())).map(value=><Checkbox key={value} label={value} checked={selected.includes(value)} disabled={disabled} onChange={checked=>checked?add(value):remove(value)}/>)}</div>}
   <Button icon="close" disabled={disabled||!selected.length} onClick={()=>{onChange([]);setError("");setQuery("");}}>Clear selection</Button>
 </div>;
}
