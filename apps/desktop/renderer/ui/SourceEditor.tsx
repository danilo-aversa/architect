import { useState, useRef, useLayoutEffect } from "react";
import { Button } from "./Buttons.js";

/** Controlled text editor with illustrative lexical preview; no filesystem or language service. */
export function SourceEditor({value,onChange,label,language,styled=false,previewMode,onPreviewModeChange}:{value:string;onChange:(value:string)=>void;label:string;language:string;styled?:boolean;previewMode?:boolean;onPreviewModeChange?:(value:boolean)=>void}){
 const [localPreview,setLocalPreview]=useState(styled),[cursor,setCursor]=useState({line:1,column:1});
 const preview=previewMode??localPreview;
 const gutter=useRef<HTMLDivElement>(null),sourceInput=useRef<HTMLTextAreaElement>(null);
 function setPreview(next:boolean){if(onPreviewModeChange)onPreviewModeChange(next);else setLocalPreview(next);if(!next)requestAnimationFrame(()=>sourceInput.current?.focus({preventScroll:true}));}
 useLayoutEffect(()=>{const el=sourceInput.current,g=gutter.current;if(!el||!g)return;const sync=()=>{g.style.paddingBlockEnd=(8+Math.max(0,el.offsetHeight-el.clientHeight))+"px";g.scrollTop=el.scrollTop;};sync();const observer=new ResizeObserver(sync);observer.observe(el);return()=>observer.disconnect();},[preview,value]);
 const lines=value.split("\n");
 function updateCursor(text:string,offset:number){const prefix=text.slice(0,offset).split("\n");setCursor({line:prefix.length,column:(prefix[prefix.length-1]?.length??0)+1});}
 function tokens(line:string){if(language!=="TypeScript")return line;return line.split(/(\b(?:export|const|let|function|return|if|true|false)\b|\b\d+(?:\.\d+)?\b|"[^"]*"|'[^']*'|\/\/.*$)/g).map((token,i)=><span key={i} data-syntax={/^(export|const|let|function|return|if|true|false)$/.test(token)?"keyword":/^\d/.test(token)?"number":/^[\"']/.test(token)?"string":token.startsWith("//")?"comment":undefined}>{token}</span>);}
 return <div className="wb-source-editor">
 {styled&&<div className="wb-toolbar wb-source-toolbar"><Button icon="edit" aria-pressed={!preview} onClick={()=>setPreview(false)}>Edit source</Button><Button icon="edit" aria-pressed={preview} onClick={()=>setPreview(true)}>Styled preview</Button><span className="wb-caption">Illustrative lexical colors · no language engine</span></div>}
 {preview?<div className="wb-source-preview" role="region" aria-label={label+" styled preview"} tabIndex={0}>{lines.map((line,index)=><div className="wb-source-line" key={index} data-current={cursor.line===index+1}><span aria-hidden="true" className="wb-source-number">{index+1}</span><code>{tokens(line)||" "}</code></div>)}</div>:<div className="wb-source-edit"><div ref={gutter} aria-hidden="true" className="wb-source-gutter">{lines.map((_,index)=><div key={index} data-current={cursor.line===index+1}>{index+1}</div>)}</div><textarea ref={sourceInput} aria-label={label} className="wb-source-text" spellCheck={false} wrap="off" value={value} onSelect={e=>updateCursor(e.currentTarget.value,e.currentTarget.selectionStart)} onChange={e=>{onChange(e.target.value);updateCursor(e.target.value,e.target.selectionStart);}} onScroll={e=>{if(gutter.current)gutter.current.scrollTop=e.currentTarget.scrollTop;}}/></div>}
 <div className="wb-toolbar wb-source-status"><span>{language}</span><span className="wb-source-spacer"/><span>{preview?"Read-only preview":"Ln "+Math.min(cursor.line,lines.length)+", Col "+Math.min(cursor.column,(lines[Math.min(cursor.line,lines.length)-1]?.length??0)+1)}</span><span>{lines.length} {lines.length===1?"line":"lines"}</span><span>UTF-8</span></div></div>;
}
