// Read-only bounded XLSX import. No file extraction, formula calculation,
// external links, macros, network fetch or execution. Only workbook parts.
const {createHash}=require("node:crypto");
const {posix}=require("node:path");
const {openPackage,readPackage,check,children,child,attr,relationships,resolveRel,webLink,REL}=require("./office-package.cjs");
const MAX_ROWS=5000,MAX_COLS=32,MAX_SHEETS=16;
const MAIN=["http://schemas.openxmlformats.org/spreadsheetml/2006/main","http://purl.oclc.org/ooxml/spreadsheetml/main"];
// Decode each SpreadsheetML text run once. An escaped underscore may introduce
// a literal sequence such as _x0041_, which must not be interpreted again.
function decodeText(text){
 return text.replace(/_x([0-9a-fA-F]{4})_/g,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
}
function richText(n){
 if(!n)return "";
 return n.children.filter(v=>v.uri===n.uri).map(v=>{
  const text=v.local==="t"?v:v.local==="r"?child(v,"t"):null;
  return text?decodeText(text.text):"";
 }).join("");
}
function column(ref,row){
 const m=/^([A-Z]{1,3})([1-9]\d*)$/.exec(ref||"");check(m&&Number(m[2])===row,"Invalid worksheet cell reference");
 let i=0;for(const c of m[1])i=i*26+c.charCodeAt(0)-64;
 return i-1;
}
function cellText(c,strings){
 const formula=child(c,"f");if(formula){check(formula.text.trim(),"Shared or array formula without explicit text is unsupported");return "="+formula.text;}
 const type=attr(c,"t")||"n",v=child(c,"v")?.text??"";
 if(type==="s"){check(/^\d+$/.test(v)&&Number(v)<strings.length,"Invalid shared string index");return strings[Number(v)];}
 if(type==="inlineStr")return richText(child(c,"is"));
 if(type==="b"){check(v==="0"||v==="1"||v==="","Invalid boolean cell");return v===""?"":v==="1"?"TRUE":"FALSE";}
 check(["n","str","e","d"].includes(type),"Unsupported workbook cell type: "+type);return v;
}
function worksheet(root,strings){
 check(root.local==="worksheet"&&MAIN.includes(root.uri),"Invalid worksheet");
 const data=child(root,"sheetData");check(data,"Worksheet has no sheetData");
 let last=0,start=null,width=0;const rows=[];
 for(const n of children(data,"row")){
  const row=Number(attr(n,"r")||last+1);check(Number.isSafeInteger(row)&&row>last&&row<=MAX_ROWS+1,"Worksheet row limit or invalid row order");last=row;
  const values=[];const seen=new Set();let previousColumn=-1;
  for(const c of children(n,"c")){
   const reference=attr(c,"r");
   const i=reference==null?previousColumn+1:column(reference,row);
   previousColumn=i;
   // Ignore truly empty formatting-only cells, including out-of-range styles.
   if(!child(c,"v")&&!child(c,"is")&&!child(c,"f"))continue;
   check(i<MAX_COLS,"Workbook exceeds 32 columns");
   check(!seen.has(i),"Duplicate worksheet cell");seen.add(i);
   const v=cellText(c,strings);check(!v.includes("\0")&&Buffer.byteLength(v)<=4096,"Workbook cell exceeds 4096 UTF-8 bytes or contains NUL");
   check(v.isWellFormed(),"Invalid Unicode in workbook cell");
   values[i]=v;
  }
  if(!values.some(v=>v!==""))continue;
  if(start===null){start=row;width=values.length;check(width>0,"Worksheet has no header");}
  check(values.length<=width,"Data extends beyond the header columns");
  const index=row-start;check(index<=MAX_ROWS,"Worksheet exceeds row limit");
  while(rows.length<index)rows.push(Array(width).fill(""));
  rows.push(Array.from({length:width},(_,i)=>values[i]??""));
 }
 check(rows.length,"Worksheet has no header");
 const seen=new Set();rows[0]=rows[0].map(v=>{const s=v.trim();const key=s.toLowerCase();check(s&&Buffer.byteLength(s)<=128&&!/[\r\n]/.test(s)&&!seen.has(key),"Headers must be unique nonempty single-line names (128 bytes)");seen.add(key);return s;});
 return {rows,start};
}
function linkCell(reference){
 const match=/^([A-Z]{1,3})([1-9]\d*)$/.exec(reference);
 if(!match)return null;
 return {row:Number(match[2]),column:column(reference,Number(match[2]))};
}
async function worksheetLinks(root,path,archive,rows,start){
 const entries=child(root,"hyperlinks");
 if(!entries)return {links:[],omittedLinks:0};
 const base=posix.dirname(path);
 const relPath=posix.join(base,"_rels",posix.basename(path)+".rels");
 const rels=archive.has(relPath)?relationships(await archive.part(relPath),base):new Map();
 const links=new Map();let omittedLinks=0;
 for(const entry of children(entries,"hyperlink")){
  const coordinates=(attr(entry,"ref")||"").split(":");
  const first=linkCell(coordinates[0]),end=coordinates.length===1?first:linkCell(coordinates[1]||"");
  const id=REL.map(ns=>attr(entry,"id",ns)).find(Boolean);
  const position=attr(entry,"location");
  const rel=rels.get(id);
  const url=rel?.type.endsWith("/hyperlink")&&rel.external?webLink(rel.target):null;
  if(url&&position)url.hash=position;
  const target=url?url.href:!id&&position?"#"+position:null;
  if(!target||Buffer.byteLength(target)>2048||/[\u0000-\u001f\u007f]/.test(target)||
     coordinates.length>2||!first||!end||first.row<start||end.row>MAX_ROWS+1||
     end.row<first.row||end.column<first.column||end.column>=rows[0].length){
   omittedLinks++;
   continue;
  }
  while(rows.length<=end.row-start)rows.push(Array(rows[0].length).fill(""));
  for(let row=first.row-start;row<=end.row-start;row++){
   for(let col=first.column;col<=end.column;col++){
    const key=row*MAX_COLS+col;
    check(!links.has(key),"Overlapping worksheet hyperlinks");
    check(links.size<4096,"Worksheet exceeds 4096 linked cells");
    links.set(key,{row,col,target});
   }
  }
 }
 return {links:[...links.values()],omittedLinks};
}
// Count the JSON envelope once. Shared strings and link ranges can expand to
// many copies, so only serialize one row or link at a time.
function sheetBytes(sheet,remaining){
 let bytes=Buffer.byteLength(JSON.stringify({...sheet,rows:[],links:[]}));
 for(const items of [sheet.rows,sheet.links]){
  bytes+=Math.max(0,items.length-1); // commas inside the array
  for(const item of items){
   bytes+=Buffer.byteLength(JSON.stringify(item));
   check(bytes<=remaining,"Workbook text exceeds 1 MiB import payload");
  }
 }
 return bytes;
}
async function parseWorkbook(buffer){
 const archive=await openPackage(buffer,"XLSX");
 const {part}=archive;
 const rootRels=relationships(await part("_rels/.rels"),"");
 const office=[...rootRels.values()].filter(r=>r.type.endsWith("/officeDocument"));
 check(office.length===1,"Expected one workbook relationship");
 const bookPath=resolveRel(office[0],"officeDocument"),base=posix.dirname(bookPath);
 const book=await part(bookPath);check(book.local==="workbook"&&MAIN.includes(book.uri),"Invalid workbook");
 const rels=relationships(await part(posix.join(base,"_rels",posix.basename(bookPath)+".rels")),base);
 const shared=[...rels.values()].filter(r=>r.type.endsWith("/sharedStrings"));
 check(shared.length<=1,"Multiple shared string tables");
 let strings=[];
 if(shared.length){const root=await part(resolveRel(shared[0],"sharedStrings"));check(root.local==="sst"&&MAIN.includes(root.uri),"Invalid shared strings");strings=children(root,"si").map(richText);}
 const sheetList=child(book,"sheets");check(sheetList,"Workbook has no sheets");
 const descriptors=children(sheetList,"sheet");check(descriptors.length>0&&descriptors.length<=MAX_SHEETS,"Workbook must contain 1–16 worksheets");
 const sheets=[],names=new Set(),used=new Set();let dataRows=0,linkedCells=0,omittedLinks=0;
 // Account for the outer array and separators between sheets.
 let remaining=1024*1024-2-(descriptors.length-1);
 for(const n of descriptors){
  const name=attr(n,"name")?.trim();check(name&&Buffer.byteLength(name)<=128&&!/[\r\n\0]/.test(name)&&!names.has(name.toLowerCase()),"Invalid or duplicate worksheet name");names.add(name.toLowerCase());
  const id=REL.map(ns=>attr(n,"id",ns)).find(Boolean);
  const path=resolveRel(rels.get(id),"worksheet");check(!used.has(path),"Duplicate worksheet part");used.add(path);
  const root=await part(path);
  const {rows,start}=worksheet(root,strings);
  const importedLinks=await worksheetLinks(root,path,archive,rows,start);
  dataRows+=rows.length-1;check(dataRows<=MAX_ROWS,"Workbook exceeds 5000 total data rows");
  linkedCells+=importedLinks.links.length;omittedLinks+=importedLinks.omittedLinks;
  const sheet={name,hidden:attr(n,"state")==="hidden"||attr(n,"state")==="veryHidden",rows,links:importedLinks.links};
  remaining-=sheetBytes(sheet,remaining);
  sheets.push(sheet);
 }
 return {digest:createHash("sha256").update(buffer).digest("hex"),sheets,rows:dataRows,linkedCells,omittedLinks};
}
async function readWorkbook(path){return parseWorkbook(await readPackage(path,"XLSX"));}
module.exports={parseWorkbook,readWorkbook};
