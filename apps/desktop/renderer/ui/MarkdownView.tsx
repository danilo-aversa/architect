import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { editorHeadings, inlineMarkdown, parseMarkdown, type Block } from "./markdown.js";
import { Icon, IconButton, type IconName } from "./Icon.js";
import { Button } from "./Buttons.js";
import {AccordionSection} from "./Collections.js";
import {ReaderPane} from "./Workspace.js";

type EditorialLink={href:string;open:()=>void};
type ResolveLink=(destination:string)=>EditorialLink|undefined;
function inline(text:string,resolveLink?:ResolveLink):ReactNode{
  return inlineMarkdown(text).map((part,i)=>{
    switch(part.kind){
      case "strong":return <strong key={i}>{part.text}</strong>;
      case "emphasis":return <em key={i}>{part.text}</em>;
      case "code":return <code key={i}>{part.text}</code>;
      case "link":{
       const link=part.destination?resolveLink?.(part.destination):undefined;
       return link?<a key={i} href={link.href} className="wb-md-link" onClick={event=>{event.preventDefault();link.open();}}>{part.text}</a>:<span key={i} className="wb-md-link" title={part.destination}>{part.text}</span>;
      }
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
function MarkdownTable({head,rows,resolveLink}:{head:readonly string[];rows:readonly (readonly string[])[];resolveLink?:ResolveLink}){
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
    {(canExpand||expanded)&&<div className="wb-md-table-toolbar"><Button icon="fit" size="small" aria-controls={id} aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{expanded?"Restore reading width":"Expand table"}</Button></div>}
    <div ref={scroll} id={id} className="wb-md-table-scroll" role="region" aria-label="Markdown table" tabIndex={0}>
      <table ref={table} style={{minInlineSize:`${columns*8}rem`}}><thead><tr>{head.map((cell,i)=><th key={i} scope="col">{inline(cell,resolveLink)}</th>)}{columns>head.length&&<th colSpan={columns-head.length} aria-label="No authored heading"/>}</tr></thead>
      <tbody>{rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{inline(cell,resolveLink)}</td>)}{columns>row.length&&<td colSpan={columns-row.length}/>}</tr>)}</tbody></table>
    </div>
  </div>;
}
function renderBlock(block:Block,index:number,prefix:string,documentScope:object,resolveLink?:ResolveLink):ReactNode{
  switch(block.kind){
    case "heading":{
      const Heading=("h"+block.level) as "h1"|"h2"|"h3"|"h4"|"h5"|"h6";
      // S11's parser owns the optional authored anchor. This renderer never
      // generates a durable section ID, resolves typed references or adopts it.
      const sectionId="sectionId" in block&&typeof block.sectionId==="string"?block.sectionId:undefined;
      return <Fragment key={index}><Heading id={prefix+"-heading-"+index} tabIndex={-1}>{inline(block.text,resolveLink)}</Heading>
        {sectionId&&<p className="wb-detail">Authored section identifier: <code>{sectionId}</code> (documentary)</p>}
      </Fragment>;
    }
    case "paragraph":return <p key={index}>{inline(block.text,resolveLink)}</p>;
    case "rule":return <hr key={index}/>;
    case "code":return <CodeBlock key={index} text={block.text} documentScope={documentScope}/>;
    case "quote":{
      const match=/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|[ \t]*$)/i.exec(block.text);
      if(match){
        const item=callouts[match[1]!.toUpperCase() as keyof typeof callouts];
        return <aside key={index} className="wb-md-callout" data-tone={item.tone} aria-label={item.title}>
          <div className="wb-md-callout-heading"><Icon name={item.icon}/><strong>{item.title}</strong></div>
          <div className="wb-md-quote-body">{inline(block.text.slice(match[0].length),resolveLink)}</div>
        </aside>;
      }
      return <blockquote key={index}>{inline(block.text,resolveLink)}</blockquote>;
    }
    case "list":{
      const List=block.ordered?"ol":"ul";
      return <List key={index}>{block.items.map((item,i)=>{
        const task=/^\[([ xX])\]\s+(.+)$/.exec(item);
        if(task)return <li key={i} className="wb-md-task"><span className="wb-md-task-mark" role="img" aria-label={task[1]===" "?"Authored checkbox: unchecked":"Authored checkbox: checked"} data-checked={task[1]!==" "}>{task[1]!==" "&&<Icon name="check"/>}</span><span>{inline(task[2]!,resolveLink)}</span></li>;
        return <li key={i}>{inline(item,resolveLink)}</li>;
      })}</List>;
    }
    case "table":{
      const [head,...rows]=block.rows;
      if(!head)return null;
      return <MarkdownTable key={index} head={head} rows={rows} resolveLink={resolveLink}/>;
    }
  }
}
/** Read-only rendering of the existing Library Markdown projection. No HTML injection,
 * external fetches, active destinations or additional document representation. */
export function MarkdownView({source,label="Markdown document",instanceId,showOutline=true}:{instanceId?:string;source:string;label?:string;showOutline?:boolean}){
  const blocks=useMemo(()=>parseMarkdown(source),[source]);
  return <MarkdownBlocks instanceId={instanceId} blocks={blocks} label={label} showOutline={showOutline}/>;
}

/** Render the same existing S11 parsed projection (e.g. an exact Page section).
 * No reserialization, HTML injection, new parser or active link destinations. */
export function MarkdownBlocks({blocks,label="Markdown document",instanceId,showOutline=true}:{showOutline?:boolean;instanceId?:string;blocks:readonly Block[];label?:string}){
  const prefix=useId();
  const documentScope=useMemo(()=>({}),[blocks,label]);
  const headings=blocks.flatMap((block,index)=>block.kind==="heading"?[{index,level:block.level,text:block.text}]:[]);
  return <article data-composition-id={instanceId} className="wb-markdown" aria-label={label}>{showOutline&&headings.length>0&&<AccordionSection label="Contents"><div className="wb-md-outline-items">{headings.map(h=><Button key={h.index} size="small" variant="link" aria-label={"Go to heading level "+h.level+": "+h.text} onClick={event=>{const target=event.currentTarget.ownerDocument.getElementById(prefix+"-heading-"+h.index);target?.scrollIntoView({block:"start"});target?.focus({preventScroll:true});}}>{h.text}</Button>)}</div></AccordionSection>}{blocks.map((block,index)=>renderBlock(block,index,prefix,documentScope))}</article>;
}

type ReaderPin=NonNullable<Extract<Block,{kind:"code"}>["contentBlock"]>;
function DeferredReaderBlock({pin,render,root}:{pin:ReaderPin;render:(pin:ReaderPin)=>ReactNode;root:{current:HTMLDivElement|null}}){
  const mount=useRef<HTMLDivElement>(null);
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    if(ready||!mount.current)return;
    const candidate=mount.current;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){setReady(true);observer.disconnect();}
    },{root:root.current,rootMargin:"440px 0px"});
    observer.observe(candidate);
    return()=>observer.disconnect();
  },[ready,root]);
  return <div ref={mount} className="ar-deferred-content" data-content-pin={pin.id}>{ready?render(pin):null}</div>;
}

type ReaderLink={label:string;onSelect:()=>void};
type ReaderHeading={index:number;level:number;text:string;slug:string;authored?:string};

function PageOutline({headings,active,id,jump}:{
 headings:readonly Pick<ReaderHeading,"index"|"level"|"text">[];active:number|null|undefined;id:string;jump:(index:number)=>void;
}){
 const outline=useRef<HTMLElement>(null);
 const [expanded,setExpanded]=useState<Set<string>>(()=>new Set());
 type Branch={heading:typeof headings[number];key:string;children:Branch[]};
 const roots:Branch[]=[],parents:Branch[]=[];
 let currentKey="";
 for(const heading of headings){
  while(parents.length&&parents[parents.length-1].heading.level>=heading.level)parents.pop();
  const parent=parents[parents.length-1];
  const siblings=parent?.children??roots;
  const key=(parent?.key??"")+"-"+siblings.length;
  const item:Branch={heading,key,children:[]};
  siblings.push(item);
  parents.push(item);
  if(heading.index===active)currentKey=key;
 }
 function toggle(key:string){
  setExpanded(previous=>{
   const next=new Set(previous);
   if(next.has(key))next.delete(key);else next.add(key);
   return next;
  });
 }
 function renderLevel(items:Branch[],parentKey=""){
  return <ul id={id+"-outline"+parentKey}>{items.map(({heading:h,key,children})=>{
   const open=expanded.has(key),branch=children.length>0;
   const containsActive=!open&&currentKey.startsWith(key+"-");
   return <li key={key}>
    <div className="ar-outline-row" data-current-branch={containsActive||undefined}>
     {branch?<Button variant="link" presentation="icon" size="small" icon={open?"down":"next"}
      aria-label={(open?"Collapse ":"Expand ")+h.text} aria-expanded={open}
      aria-controls={open?id+"-outline"+key:undefined} onClick={()=>toggle(key)}>{null}</Button>:<span aria-hidden="true"/>}
     <a title={h.text} href={"#"+id+"-heading-"+h.index} aria-current={active===h.index?"location":undefined}
      onClick={e=>{e.preventDefault();jump(h.index);}}>{h.text}</a>
    </div>
    {branch&&open&&renderLevel(children,key)}
   </li>;
  })}</ul>;
 }
 useEffect(()=>{
  const current=outline.current?.querySelector<HTMLElement>('[aria-current="location"]');
  const panel=current?.closest<HTMLElement>(".ar-reader-pane-scroll");
  if(!current||!panel||!panel.getClientRects().length)return;
  const row=current.getBoundingClientRect(),box=panel.getBoundingClientRect();
  if(row.top<box.top||row.bottom>box.bottom)panel.scrollTop+=row.top-box.top-panel.clientHeight/3;
 },[active,expanded]);
 if(!headings.length)return null;
 return <ReaderPane side="outline" label="On this page">
   <nav className="ar-reader-outline" aria-label="On this page" ref={outline}>
    {renderLevel(roots)}
   </nav>
  </ReaderPane>;
}

export function MarkdownEditorLayout({source,caret,children,onWrite,disabled}:{
 source:string;caret:number;children:ReactNode;onWrite:()=>void;disabled:boolean;
}){
 const id=useId(),root=useRef<HTMLDivElement>(null);
 const headings=useMemo(()=>editorHeadings(source),[source]);
 let active:number|undefined;
 for(const heading of headings){
  if(heading.offset-heading.level-1>caret)break;
  active=heading.index;
 }
 function jump(index:number){
  const heading=headings.find(h=>h.index===index);
  if(!heading||disabled)return;
  root.current?.querySelector<HTMLElement>(".ar-reader-pane-scroll:popover-open")?.hidePopover();
  onWrite();
  requestAnimationFrame(()=>{
   const input=root.current?.querySelector<HTMLTextAreaElement>("textarea.body-input");
   if(!input||input.disabled)return;
   input.focus({preventScroll:true});
   input.setSelectionRange(heading.offset,heading.offset);
   input.scrollIntoView({block:"center",behavior:"instant"});
   // Measure the wrapped lines before the heading using the textarea's own typography.
   const copy=input.cloneNode(false) as HTMLTextAreaElement;
   copy.removeAttribute("id");
   copy.setAttribute("aria-hidden","true");
   Object.assign(copy.style,{position:"absolute",visibility:"hidden",inset:"0 auto auto 0",width:input.clientWidth+"px",
    boxSizing:"border-box",border:"0",blockSize:"0",minBlockSize:"0",overflow:"hidden"});
   copy.value=input.value.slice(0,heading.offset);
   input.after(copy);
   input.scrollTop=Math.max(0,copy.scrollHeight-input.clientHeight/3);
   copy.remove();
  });
 }
 return <div ref={root} className="ar-document-page ar-edit-page">
  {children}
  {!disabled&&<PageOutline headings={headings} active={active} id={id} jump={jump}/>}
 </div>;
}

export function DocumentReader({pageId,title,description,source,label,breadcrumbs=[],previous,next,notice,children,renderContentBlock}:{
 pageId:string;title:string;description?:string;source?:string;label:string;
 breadcrumbs?:readonly ReaderLink[];previous?:ReaderLink;next?:ReaderLink;notice?:ReactNode;children?:ReactNode;
 renderContentBlock?:(pin:ReaderPin)=>ReactNode;
}){
 const id=useId();
 const blocks=useMemo(()=>parseMarkdown(source??""),[source]);
 const headings=useMemo(()=>{
  const used=new Set<string>();
  return blocks.flatMap((block,index):ReaderHeading[]=>{
   if(block.kind!=="heading")return [];
   const text=inlineMarkdown(block.text).map(part=>part.text).join("");
   const base=text.normalize("NFC").toLocaleLowerCase().replace(/[^\p{L}\p{N}_ -]/gu,"").trim().replace(/ +/g,"-")||"section";
   let slug=base,ordinal=1;
   while(used.has(slug))slug=base+"-"+ordinal++;
   used.add(slug);
   const authored="sectionId" in block&&typeof block.sectionId==="string"?block.sectionId:undefined;
   return [{index,level:block.level,text,slug,authored}];
  });
 },[blocks]);
 const [linkError,setLinkError]=useState("");

 const scroll=useRef<HTMLDivElement>(null),article=useRef<HTMLElement>(null);
 const positions=useRef(new Map<string,number>());
 const [active,setActive]=useState<number|undefined>();
 const documentScope=useMemo(()=>({}),[pageId,blocks]);
 useLayoutEffect(()=>{
  if(!scroll.current)return;
  scroll.current.scrollTop=positions.current.get(pageId)??0;
 },[pageId]);
 useEffect(()=>{
  const body=scroll.current,content=article.current,view=body?.ownerDocument.defaultView;
  if(!body||!content||!view)return;
  const targets=headings.map(h=>({index:h.index,element:body.ownerDocument.getElementById(id+"-heading-"+h.index)}));
  let frame=0;
  function update(){
   if(!body)return;
   const top=body.getBoundingClientRect().top+56;
   let current:number|undefined=targets[0]?.index;
   for(const target of targets){
    if(!target.element||target.element.getBoundingClientRect().top>top)break;
    current=target.index;
   }
   if(body.scrollHeight>body.clientHeight+1&&body.scrollTop+body.clientHeight>=body.scrollHeight-3)current=targets.at(-1)?.index;
   setActive(current);
  }
  function queue(){if(view){view.cancelAnimationFrame(frame);frame=view.requestAnimationFrame(update);}}
  const resize=new ResizeObserver(queue);
  resize.observe(body);resize.observe(content);
  function handleScroll(){
   if(!body)return;
   positions.current.set(pageId,body.scrollTop);
   if(positions.current.size>50)positions.current.delete(positions.current.keys().next().value!);
   queue();
  }
  body.addEventListener("scroll",handleScroll,{passive:true});
  update();
  return()=>{view.cancelAnimationFrame(frame);resize.disconnect();body.removeEventListener("scroll",handleScroll);};
 },[headings,id,pageId]);
 function jump(index:number){
  const body=scroll.current,target=body?.ownerDocument.getElementById(id+"-heading-"+index);
  if(!body||!target)return;
  const popup=target.closest(".ar-document-page")?.querySelector<HTMLElement>('.ar-reader-pane-scroll:popover-open');
  const view=body.ownerDocument.defaultView;
  const reduced=view?.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const move=()=>{
   target.focus({preventScroll:true});
   setActive(index);
   body.scrollTo({top:body.scrollTop+target.getBoundingClientRect().top-body.getBoundingClientRect().top-18,behavior:reduced?"instant":"smooth"});
  };
  if(popup&&view){popup.hidePopover();view.requestAnimationFrame(move);}else move();
 }
 function resolveLink(destination:string):EditorialLink|undefined{
  if(destination.startsWith("#")){
   let slug:string;
   try{slug=decodeURIComponent(destination.slice(1));}catch{return;}
   const heading=headings.find(h=>h.authored===slug||h.slug===slug);
   return heading?{href:"#"+id+"-heading-"+heading.index,open:()=>jump(heading.index)}:undefined;
  }
  if(!window.architect?.openDocumentLink)return;
  try{
   const url=new URL(destination);
   if(!["https:","http:"].includes(url.protocol)||url.username||url.password)return;
   return {href:url.href,open:()=>{setLinkError("");void window.architect.openDocumentLink?.(url.href).catch(()=>setLinkError("Could not open this link."));}};
  }catch{return;}
 }
 return <div className="ar-document-page" data-outline={!!headings.length}>
  <div className="ar-document-scroll" ref={scroll} role="region" aria-label={label} tabIndex={0}>
   <article className="ar-reader-article" ref={article}>
    {breadcrumbs.length>0&&<nav aria-label="Breadcrumb" className="ar-reader-breadcrumb"><ol>{breadcrumbs.map((item,i)=><li key={i}><Button variant="link" size="small" onClick={item.onSelect}>{item.label}</Button><Icon name="next"/></li>)}</ol></nav>}
    <h2>{title}</h2>
    {description&&<p className="reader-summary">{description}</p>}
    {notice}
    {!!blocks.length&&<div className="wb-markdown">{blocks.map((block,index)=>block.kind==="code"&&block.contentBlock&&renderContentBlock
      ? <DeferredReaderBlock key={pageId+":"+block.contentBlock.id+":"+index} pin={block.contentBlock} render={renderContentBlock} root={scroll}/>
      : renderBlock(block,index,id,documentScope,resolveLink))}</div>}
    {linkError&&<p role="alert">{linkError}</p>}
    {children}
    {(previous||next)&&<nav className="ar-reader-neighbours" aria-label="Adjacent pages">
     {previous&&<Button variant="outline" icon="previous" aria-label={"Previous page: "+previous.label} onClick={previous.onSelect}><span><small>Previous</small>{previous.label}</span></Button>}
     {next&&<Button variant="outline" icon="next" aria-label={"Next page: "+next.label} onClick={next.onSelect}><span><small>Next</small>{next.label}</span></Button>}
    </nav>}
   </article>
  </div>
  <PageOutline key={pageId} headings={headings} active={active} id={id} jump={jump}/>
 </div>;
}
