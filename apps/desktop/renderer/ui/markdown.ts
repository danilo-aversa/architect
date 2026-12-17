// Small offline Markdown reading projection. No HTML interpretation, network
// images, active external links, plugins or second document representation.
export type Inline = { kind: "text" | "strong" | "emphasis" | "code" | "link"; text: string; destination?: string };
export type ContentBlockPin = {id:string;revision:string};
export type Block =
  | { kind: "heading"; level: number; text: string; sectionId?: string }
  | { kind: "paragraph" | "quote"; text: string }
  | { kind: "code"; text: string; contentBlock?:ContentBlockPin }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "rule" };

export function inlineMarkdown(text: string): Inline[] {
  const result: Inline[] = [];
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_|(?<!!)\[([^\[\]\n]+)\]\(([^()\n]+)\)/g;
  let end = 0;
  for (const m of text.matchAll(pattern)) {
    const start = m.index ?? 0;
    if (start > end) result.push({ kind: "text", text: text.slice(end, start) });
    if (m[1] !== undefined) result.push({ kind: "code", text: m[1] });
    else if (m[2] !== undefined || m[3] !== undefined) result.push({ kind: "strong", text: m[2] ?? m[3] });
    else if (m[4] !== undefined || m[5] !== undefined) result.push({ kind: "emphasis", text: m[4] ?? m[5] });
    else result.push({ kind: "link", text: m[6], destination: m[7] });
    end = start + m[0].length;
  }
  if (end < text.length) result.push({ kind: "text", text: text.slice(end) });
  return result;
}
const heading = /^(#{1,6})[ \t]+(.+)$/;
// Optional author-supplied stable heading anchor. No automatic slug, registry
// or interpretation of link destinations. Case-sensitive and local to Page.
const sectionAnchor = /^(.+?)[ \t]+\{#([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\}[ \t]*$/;
export const validMarkdownSectionId=(value:unknown):value is string=>
  typeof value==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const fence = /^\s{0,3}(`{3,}|~{3,})/;
const list = /^\s{0,3}([-+*]|\d+[.)])[ \t]+(.+)$/;
const rule = /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
function tableDivider(line: string): boolean { const c = cells(line); return c.length >= 2 && c.every(v => /^:?-{3,}:?$/.test(v)); }
function cells(line: string): string[] { return line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim()); }
function readMarkdown(source: string, observeHeading?:(line:number,block:number)=>void): Block[] {
  const lines = source.replace(/^\ufeff/, "").split(/\r\n|\n|\r/);
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i], h = heading.exec(line), f = fence.exec(line), l = list.exec(line);
    if (!line.trim()) { i++; continue; }
    if (f) {
      const body: string[] = []; i++;
      const closing = new RegExp("^\\s{0,3}" + f[1][0] + "{" + f[1].length + ",}\\s*$");
      while (i < lines.length && !closing.test(lines[i])) body.push(lines[i++]);
      const anchor=line==="```architect-block"&&lines[i]==="```"&&body.length===1
        ? /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})@([1-9][0-9]*)$/.exec(body[0]!)
        : null;
      if (i < lines.length) i++;
      blocks.push({ kind: "code", text: body.join("\n"), ...(anchor?{contentBlock:{id:anchor[1]!,revision:anchor[2]!}}:{}) }); continue;
    }
    if (h) {
      observeHeading?.(i,blocks.length);
      const anchor=sectionAnchor.exec(h[2]);
      blocks.push({kind:"heading",level:h[1].length,text:anchor?anchor[1]:h[2],...(anchor?{sectionId:anchor[2]}:{})});
      i++;continue;
    }
    if (rule.test(line)) { blocks.push({ kind: "rule" }); i++; continue; }
    if (line.includes("|") && i + 1 < lines.length && tableDivider(lines[i + 1])) {
      const rows = [cells(line)]; i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push({ kind: "table", rows }); continue;
    }
    if (l) {
      const ordered = /^\d/.test(l[1]), items: string[] = [];
      while (i < lines.length) { const next = list.exec(lines[i]); if (!next || /^\d/.test(next[1]) !== ordered) break; items.push(next[2]); i++; }
      blocks.push({ kind: "list", ordered, items }); continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) quote.push(lines[i++].replace(/^\s{0,3}> ?/, ""));
      blocks.push({ kind: "quote", text: quote.join("\n") }); continue;
    }
    const paragraph = [line]; i++;
    while (i < lines.length && lines[i].trim() && !heading.test(lines[i]) && !fence.test(lines[i]) && !list.test(lines[i]) && !rule.test(lines[i]) && !/^\s{0,3}>/.test(lines[i]) && !(lines[i].includes("|") && i + 1 < lines.length && tableDivider(lines[i + 1]))) paragraph.push(lines[i++]);
    blocks.push({ kind: "paragraph", text: paragraph.join("\n") });
  }
  return blocks;
}
export function parseMarkdown(source:string):Block[]{return readMarkdown(source);}

// Textarea selection offsets use UTF-16 and normalized newlines.
export function editorHeadings(source:string){
 const text=source.replace(/\r\n?/g,"\n");
 const offsets=[0];
 for(let i=0;i<text.length;i++)if(text[i]==="\n")offsets.push(i+1);
 const positions=new Map<number,number>();
 const blocks=readMarkdown(text,(line,index)=>positions.set(index,offsets[line]));
 return blocks.flatMap((block,index)=>{
  if(block.kind!=="heading")return [];
  const offset=positions.get(index)!+(index===0&&text.startsWith("\ufeff")?1:0);
  const title=inlineMarkdown(block.text).map(part=>part.text).join("");
  return [{index,level:block.level,text:title,offset:offset+block.level+1}];
 });
}

/** Documentary destination facts from the same existing reading projection.
 * Do not interpret links inside fenced/inline code or images; never activate,
 * resolve, fetch or authenticate the destination. */
export function markdownLinkLocators(source: string): { label: string; destination: string }[] {
  const links: { label: string; destination: string }[] = [];
  for (const block of parseMarkdown(source)) {
    const texts = block.kind === "heading" || block.kind === "paragraph" || block.kind === "quote" ? [block.text] :
      block.kind === "list" ? block.items : block.kind === "table" ? block.rows.flat() : [];
    for (const text of texts) for (const token of inlineMarkdown(text)) {
      if (token.kind === "link" && token.destination !== undefined) links.push({ label: token.text, destination: token.destination });
    }
  }
  return links;
}


/** Derived from the SAME bounded reading projection, not a document owner.
 * Explicit IDs survive title edits. Ambiguous IDs cannot resolve a section.
 * End excludes the next sibling/ancestor heading; nested blocks stay within
 * their parent range. Unanchored headings are not given synthetic identities. */
export type MarkdownSection = Readonly<{
  id:string; level:number; title:string; parentSectionId:string|null;
  startBlock:number; endBlock:number;
}>;
export function markdownSections(blocks:readonly Block[]):readonly MarkdownSection[]|null {
  const sections:MarkdownSection[]=[],open:{level:number;sectionIndex:number|null}[]=[],seen=new Set<string>();
  for(let i=0;i<blocks.length;i++){
    const block=blocks[i];if(block.kind!=="heading")continue;
    while(open.length&&open[open.length-1].level>=block.level){
      const ended=open.pop()!;
      if(ended.sectionIndex!==null)sections[ended.sectionIndex]={...sections[ended.sectionIndex],endBlock:i};
    }
    const id=block.sectionId;
    if(id===undefined){open.push({level:block.level,sectionIndex:null});continue;}
    if(!validMarkdownSectionId(id)||seen.has(id)||sections.length>=256)return null;
    seen.add(id);
    const parent=[...open].reverse().find(x=>x.sectionIndex!==null);
    const sectionIndex=sections.length;
    sections.push({id,level:block.level,title:block.text,parentSectionId:parent?sections[parent.sectionIndex!].id:null,startBlock:i,endBlock:blocks.length});
    open.push({level:block.level,sectionIndex});
  }
  return sections;
}


/** Read-only, exact direct-section-body edit preview. Reuse the same heading
 * recognition (including fences); preserve BOM, original heading, nested
 * sections, siblings and all bytes outside the selected body. No approval,
 * persistence or new document representation. The existing editor must
 * review the result and save with the exact current Page version. */
export function previewMarkdownSectionBodyEdit(source:string,sectionId:string,replacement:string) {
  if(typeof source!=="string"||source.length>65536||!validMarkdownSectionId(sectionId)||
     typeof replacement!=="string"||replacement.length>65536)return null;
  const headingLines=new Map<number,number>();
  const blocks=readMarkdown(source,(line,block)=>headingLines.set(block,line));
  const section=markdownSections(blocks)?.find(s=>s.id===sectionId);
  if(!section)return null;
  const starts=[source.startsWith("\ufeff")?1:0];
  for(const newline of source.matchAll(/\r\n|\n|\r/g))starts.push(newline.index!+newline[0].length);
  const line=headingLines.get(section.startBlock);
  if(line===undefined||starts[line+1]===undefined)return null; // heading without line separator: use existing editor
  const start=starts[line+1];
  const next=[...headingLines.entries()].find(([block])=>block>section.startBlock);
  const end=next?starts[next[1]]:source.length;
  if(end<start||end>source.length||(end<source.length&&replacement!==""&&!/[\r\n]$/.test(replacement)))return null;
  const proposed=source.slice(0,start)+replacement+source.slice(end);
  if(proposed.length>65536)return null;
  const after=parseMarkdown(proposed);
  // A new/removed heading or an unclosed fence consuming a later heading
  // is outside this exact direct-body operation. Never silently rewrite it.
  const headings=(b:readonly Block[])=>JSON.stringify(b.filter(x=>x.kind==="heading"));
  if(!markdownSections(after)||headings(blocks)!==headings(after))return null;
  return {start,end,proposedMarkdown:proposed};
}
