import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { inlineMarkdown, parseMarkdown, type Block } from "./markdown.js";
import { Icon, IconButton, type IconName } from "./Icon.js";
import { Button } from "./Buttons.js";

function inline(text:string):ReactNode{
  return inlineMarkdown(text).map((part,i)=>{
    switch(part.kind){
      case "strong":return <strong key={i}>{part.text}</strong>;
      case "emphasis":return <em key={i}>{part.text}</em>;
      case "code":return <code key={i}>{part.text}</code>;
      // Library intentionally keeps links inert until trusted navigation is defined.
      case "link":return <span key={i} className="wb-md-link" title={part.destination}>{part.text}</span>;
      default:return <Fragment key={i}>{part.text}</Fragment>;
    }
  });
}
const callouts={
  NOTE:{title:"Note",tone:"info",icon:"info"},
  TIP:{title:"Tip",tone:"success",icon:"success"},
  IMPORTANT:{title:"Important",tone:"important",icon:"info"},
  WARNING:{title:"Warning",tone:"warning",icon:"warning"},
  CAUTION:{title:"Caution",tone:"danger",icon:"error"},
} satisfies Record<string,{title:string;tone:string;icon:IconName}>;

function CodeBlock({text,documentScope}:{text:string;documentScope:object}){
  const scope=useMemo(()=>({}),[documentScope,text]),latest=useRef<object|undefined>(undefined);
  const [receipt,setReceipt]=useState<{scope:object;status:string}>();
  const status=receipt?.scope===scope?receipt.status:"";
  async function copy(){
    const request={};latest.current=request;
    try{await navigator.clipboard.writeText(text);if(latest.current===request)setReceipt({scope,status:"Copied"});}
    catch{if(latest.current===request)setReceipt({scope,status:"Copy unavailable"});}
  }
  return <div className="wb-md-code-block"><div className="wb-md-code-toolbar"><span>Code</span><span role="status">{status}</span><IconButton name="copy" label="Copy code" onClick={()=>{void copy();}}/></div><pre className="wb-code"><code>{text}</code></pre></div>;
}
function MarkdownTable({head,rows}:{head:readonly string[];rows:readonly (readonly string[])[]}){
  const section=useRef<HTMLDivElement>(null),scroll=useRef<HTMLDivElement>(null),table=useRef<HTMLTableElement>(null);
  const [expanded,setExpanded]=useState(false),[canExpand,setCanExpand]=useState(false);
  const id=useId();
  // Preserve all parsed cells, including malformed rows wider than the
  // authored heading. Empty heading cells carry no invented document text.
  const columns=rows.reduce((n,row)=>Math.max(n,row.length),head.length);
  useLayoutEffect(()=>{
    const outer=section.current,region=scroll.current,content=table.current,article=outer?.closest(".wb-markdown");
    if(!outer||!region||!content||!article)return;
    function measure(){
      if(!outer||!region||!content||!article)return;
      const style=getComputedStyle(article);
      const available=article.clientWidth-parseFloat(style.paddingInlineStart)-parseFloat(style.paddingInlineEnd);
      setCanExpand(region.scrollWidth>region.clientWidth+1&&available>outer.clientWidth+2);
    }
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(region);observer.observe(content);observer.observe(article);
    return()=>observer.disconnect();
  },[head,rows,expanded]);
  return <div ref={section} className="wb-md-table" data-expanded={expanded}>
    {(canExpand||expanded)&&<div className="wb-md-table-toolbar"><Button size="small" aria-controls={id} aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?"Restore reading width":"Expand table"}</Button></div>}
    <div ref={scroll} id={id} className="wb-md-table-scroll" role="region" aria-label="Markdown table" tabIndex={0}>
      <table ref={table} style={{minInlineSize:`${columns*8}rem`}}><thead><tr>{head.map((cell,i)=><th key={i} scope="col">{inline(cell)}</th>)}{columns>head.length&&<th colSpan={columns-head.length} aria-label="No authored heading"/>}</tr></thead>
      <tbody>{rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{inline(cell)}</td>)}{columns>row.length&&<td colSpan={columns-row.length}/>}</tr>)}</tbody></table>
    </div>
  </div>;
}
function renderBlock(block:Block,index:number,prefix:string,documentScope:object):ReactNode{
  switch(block.kind){
    case "heading":{
      const Heading=("h"+block.level) as "h1"|"h2"|"h3"|"h4"|"h5"|"h6";
      // S11's parser owns the optional authored anchor. This renderer never
      // generates a durable section ID, resolves typed references or adopts it.
      const sectionId="sectionId" in block&&typeof block.sectionId==="string"?block.sectionId:undefined;
      return <Fragment key={index}><Heading id={prefix+"-heading-"+index} tabIndex={-1}>{inline(block.text)}</Heading>
        {sectionId&&<p className="wb-detail">Authored section identifier: <code>{sectionId}</code> (documentary)</p>}
      </Fragment>;
    }
    case "paragraph":return <p key={index}>{inline(block.text)}</p>;
    case "rule":return <hr key={index}/>;
    case "code":return <CodeBlock key={index} text={block.text} documentScope={documentScope}/>;
    case "quote":{
      const match=/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|[ \t]*$)/i.exec(block.text);
      if(match){
        const item=callouts[match[1]!.toUpperCase() as keyof typeof callouts];
        return <aside key={index} className="wb-md-callout" data-tone={item.tone} aria-label={item.title}>
          <div className="wb-md-callout-heading"><Icon name={item.icon}/><strong>{item.title}</strong></div>
          <div className="wb-md-quote-body">{inline(block.text.slice(match[0].length))}</div>
        </aside>;
      }
      return <blockquote key={index}>{inline(block.text)}</blockquote>;
    }
    case "list":{
      const List=block.ordered?"ol":"ul";
      return <List key={index}>{block.items.map((item,i)=>{
        const task=/^\[([ xX])\]\s+(.+)$/.exec(item);
        if(task)return <li key={i} className="wb-md-task"><span className="wb-md-task-mark" role="img" aria-label={task[1]===" "?"Authored checkbox: unchecked":"Authored checkbox: checked"} data-checked={task[1]!==" "}>{task[1]!==" "&&<Icon name="check"/>}</span><span>{inline(task[2]!)}</span></li>;
        return <li key={i}>{inline(item)}</li>;
      })}</List>;
    }
    case "table":{
      const [head,...rows]=block.rows;
      if(!head)return null;
      return <MarkdownTable key={index} head={head} rows={rows}/>;
    }
  }
}
/** Read-only rendering of the existing Library Markdown projection. No HTML injection,
 * external fetches, active destinations or additional document representation. */
export function MarkdownView({source,label="Markdown document",instanceId}:{instanceId?:string;source:string;label?:string}){
  const blocks=useMemo(()=>parseMarkdown(source),[source]);
  return <MarkdownBlocks instanceId={instanceId} blocks={blocks} label={label}/>;
}

/** Render the same existing S11 parsed projection (e.g. an exact Page section).
 * No reserialization, HTML injection, new parser or active link destinations. */
export function MarkdownBlocks({blocks,label="Markdown document",instanceId}:{instanceId?:string;blocks:readonly Block[];label?:string}){
  const prefix=useId();
  const documentScope=useMemo(()=>({}),[blocks,label]);
  const headings=blocks.flatMap((block,index)=>block.kind==="heading"?[{index,level:block.level,text:block.text}]:[]);
  return <article data-composition-id={instanceId} className="wb-markdown" aria-label={label}>{headings.length>0&&<details className="wb-md-outline"><summary>Contents</summary><div className="wb-md-outline-items">{headings.map(h=><Button key={h.index} size="small" aria-label={"Go to heading level "+h.level+": "+h.text} style={{paddingInlineStart:(Math.min(h.level,3)-1)*12+8}} onClick={event=>{const target=event.currentTarget.ownerDocument.getElementById(prefix+"-heading-"+h.index);target?.scrollIntoView({block:"start"});target?.focus({preventScroll:true});}}>{h.text}</Button>)}</div></details>}{blocks.map((block,index)=>renderBlock(block,index,prefix,documentScope))}</article>;
}
