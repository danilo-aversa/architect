// Read the authored body of a Word document as bounded, inert Markdown sections.
const {createHash}=require("node:crypto");
const {posix,basename,extname}=require("node:path");
const {
 openPackage,readPackage,check,children,child,attr,relationships,resolveRel,webLink,REL
}=require("./office-package.cjs");

const WORD=[
 "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
 "http://purl.oclc.org/ooxml/wordprocessingml/main"
];
const isWord=node=>WORD.includes(node.uri);
const value=(node,name="val")=>node&&attr(node,name,node.uri);
const wordChild=(node,local)=>node?.children.find(n=>n.local===local&&isWord(n));
const escapeText=text=>text.replace(/[\\[\]<>*_~|`]/g,"\\$&").replace(/^([#>+-]|\d+[.)])(?=\s)/gm,"\\$1");
const inlineContainers=new Set(["r","ins","moveTo","customXml","smartTag","sdt","sdtContent","fldSimple"]);
const blockContainers=new Set(["customXml","ins","moveTo"]);
const SECTION_BYTES=256*1024;
const DOCUMENT_BYTES=1024*1024;
const documentLimit="Word document has no supported content or exceeds 1 MiB of converted text";

function* wordContent(node,kinds){
 for(const item of node.children){
  if(!isWord(item))continue;
  if(kinds.includes(item.local)){yield item;continue;}
  if(item.local==="sdt"){
   const content=wordChild(item,"sdtContent");
   if(content)yield* wordContent(content,kinds);
  }else if(blockContainers.has(item.local)){
   yield* wordContent(item,kinds);
  }
 }
}

function inline(node,link){
 if(!isWord(node))return "";
 if(node.local==="t")return link?escapeText(node.text):node.text;
 if(node.local==="tab")return "\t";
 if(node.local==="noBreakHyphen")return "\u2011";
 if(node.local==="br"||node.local==="cr")return "\n";
 if(inlineContainers.has(node.local))return node.children.map(n=>inline(n,link)).join("");
 if(node.local!=="hyperlink")return "";
 const label=node.children.map(n=>inline(n,link)).join("");
 if(!link||!label)return label;
 const id=REL.map(ns=>attr(node,"id",ns)).find(Boolean);
 const href=link(id);
 if(href)return "["+label.replace(/\n/g," ")+"]("+href+")";
 const anchor=value(node,"anchor");
 return anchor?label+" (#"+escapeText(anchor)+")":label;
}

function outlineLevel(properties){
 const level=value(wordChild(properties,"outlineLvl"));
 return level===undefined?undefined:/^[0-5]$/.test(level)?Number(level)+1:null;
}

function headingFromStyle(styles){
 const resolved=new Map();
 return id=>{
  const chain=new Set();
  let level=null;
  while(id&&!chain.has(id)){
   if(resolved.has(id)){level=resolved.get(id);break;}
   chain.add(id);
   const style=styles.get(id);
   if(style?.level!==undefined){level=style.level;break;}
   const builtIn=/^heading([1-9])$/i.exec(id);
   if(builtIn){if(Number(builtIn[1])<=6)level=Number(builtIn[1]);break;}
   id=style?.basedOn;
  }
  for(const name of chain)resolved.set(name,level);
  return level;
 };
}

function headingLevel(node,inheritedHeading){
 const properties=wordChild(node,"pPr");
 const level=outlineLevel(properties);
 return level===undefined?inheritedHeading(value(wordChild(properties,"pStyle"))):level;
}

function paragraph(node,link){
 return node.children.map(n=>inline(n,link)).join("");
}

function table(node,link){
 const lines=[];
 for(const row of wordContent(node,["tr"])){
  // Tracked deletions can mark the row or cell while leaving its runs intact.
  if(wordChild(wordChild(row,"trPr"),"del"))continue;
  const cells=[];
  for(const cell of wordContent(row,["tc"])){
   if(wordChild(wordChild(cell,"tcPr"),"cellDel"))continue;
   cells.push([...wordContent(cell,["p"])].map(p=>paragraph(p,link).trim().replace(/\s*\n\s*/g," ")).join(" / "));
  }
  if(cells.length)lines.push(cells.join(" | "));
 }
 return lines.length?lines.join("\n"):null;
}

async function parseWordDocument(bytes){
 const {part,has}=await openPackage(bytes,"DOCX");
 const packageRels=relationships(await part("_rels/.rels"),"");
 const office=[...packageRels.values()].filter(r=>r.type.endsWith("/officeDocument"));
 check(office.length===1,"Expected one Word document relationship");
 const path=resolveRel(office[0],"officeDocument"),base=posix.dirname(path);
 const relPath=posix.join(base,"_rels",posix.basename(path)+".rels");
 const rels=has(relPath)?relationships(await part(relPath),base):new Map();
 const root=await part(path);
 check(isWord(root)&&root.local==="document","Invalid Word document");
 const body=child(root,"body");
 check(body,"Word document has no body");
 const styles=new Map();
 const styleParts=[...rels.values()].filter(r=>r.type.endsWith("/styles"));
 check(styleParts.length<=1,"Multiple Word styles parts");
 if(styleParts.length){
  const sheet=await part(resolveRel(styleParts[0],"styles"));
  check(isWord(sheet)&&sheet.local==="styles","Invalid Word styles");
  for(const style of children(sheet,"style")){
   if(!isWord(style))continue;
   const type=value(style,"type"),id=value(style,"styleId");
   if(!id||(type&&type!=="paragraph"))continue;
   styles.set(id,{level:outlineLevel(wordChild(style,"pPr")),basedOn:value(wordChild(style,"basedOn"))});
  }
 }
 const inheritedHeading=headingFromStyle(styles);
 const sections=[],headings=[];
 const links=new Map();
 let current=null,currentBytes=0,blockLinkBytes=0;
 let documentBytes=2; // JSON array brackets
 function link(id){
  if(!links.has(id)){
   const rel=rels.get(id);
   const url=rel?.type.endsWith("/hyperlink")&&rel.external?webLink(rel.target):null;
   links.set(id,url?.href.replace(/[()]/g,ch=>ch==="("?"%28":"%29"));
  }
  const href=links.get(id);
  if(href){
   // A single relationship can be repeated throughout a table or paragraph.
   // Its URL survives whitespace normalization, so check before joining the block.
   blockLinkBytes+=Buffer.byteLength(href);
   check(currentBytes+blockLinkBytes<=SECTION_BYTES,"Word section exceeds 256 KiB");
  }
  return href;
 }
 function section(title,parent){
  check(sections.length<1000&&title.length>0&&Buffer.byteLength(title)<=256,"Word document has too many sections or an overlong title");
  const item={title,parent,body:""};
  documentBytes+=Buffer.byteLength(JSON.stringify(item))+(sections.length?1:0);
  check(documentBytes<=DOCUMENT_BYTES,documentLimit);
  sections.push(item);
  currentBytes=0;
  return item;
 }
 for(const block of wordContent(body,["p","tbl"])){
  const level=block.local==="p"?headingLevel(block,inheritedHeading):null;
  if(level!==null){
   const title=paragraph(block).replace(/\s+/g," ").trim();
   if(title){
    while(headings.length&&headings.at(-1).level>=level)headings.pop();
    current=section(title,headings.at(-1)?.index??null);
    headings.push({level,index:sections.length-1});
    continue;
   }
  }
  blockLinkBytes=0;
  const text=block.local==="tbl"?table(block,link):paragraph(block,link);
  if(text===null||(!current&&!text.trim()))continue;
  current??=section("Introduction",null);
  const content=text+"\n\n";
  currentBytes+=Buffer.byteLength(content);
  check(currentBytes<=SECTION_BYTES,"Word section exceeds 256 KiB");
  // The empty body already contributed its quotes in the section header.
  documentBytes+=Buffer.byteLength(JSON.stringify(content))-2;
  check(documentBytes<=DOCUMENT_BYTES,documentLimit);
  current.body+=content;
 }
 check(sections.length,documentLimit);
 return {digest:createHash("sha256").update(bytes).digest("hex"),sections};
}

async function readWordDocument(path){
 const origin=basename(path);
 const title=basename(origin,extname(origin)).trim();
 check(title&&Buffer.byteLength(title)<=256,"Invalid Word document filename");
 return {origin,title,...await parseWordDocument(await readPackage(path,"DOCX"))};
}

module.exports={parseWordDocument,readWordDocument};
