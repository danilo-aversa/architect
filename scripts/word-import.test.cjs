const test=require("node:test");
const assert=require("node:assert/strict");
const {zip,fixture}=require("./word-fixture.cjs");
const {parseWordDocument}=require("../apps/desktop/word-import.cjs");

test("imports body text, styled hierarchy, safe links and table values",async()=>{
 const result=await parseWordDocument(zip(fixture()));
 assert.match(result.digest,/^[0-9a-f]{64}$/);
 assert.deepEqual(result.sections.map(({title,parent})=>[title,parent]),[
  ["Introduction",null],["Overview",null],["Details",1]
 ]);
 assert.equal(result.sections[0].body,"Intro à è # literal\n\n");
 assert.equal(result.sections[1].body,"Read [reference](https://example.test/guide%28a%29) and local label\n\n");
 assert.equal(result.sections[2].body,"First cell | 007\n\nVisible field result\n\n");
});

test("inherits custom headings and leaves body, cyclic and non-paragraph styles out of the outline",async()=>{
 const source=fixture();
 source["word/styles.xml"]=source["word/styles.xml"].replace("</w:styles>",
  '<w:style w:type="paragraph" w:styleId="Body"><w:basedOn w:val="Heading2"/><w:pPr><w:outlineLvl w:val="9"/></w:pPr></w:style>'+
  '<w:style w:type="paragraph" w:styleId="BodyChild"><w:basedOn w:val="Body"/></w:style>'+
  '<w:style w:type="paragraph" w:styleId="CycleA"><w:basedOn w:val="CycleB"/></w:style>'+
  '<w:style w:type="paragraph" w:styleId="CycleB"><w:basedOn w:val="CycleA"/></w:style>'+
  '<w:style w:type="character" w:styleId="Character"><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style></w:styles>');
 const p=(style,text,properties="")=>'<w:p><w:pPr><w:pStyle w:val="'+style+'"/>'+properties+'</w:pPr><w:r><w:t>'+text+'</w:t></w:r></w:p>';
 source["word/document.xml"]=source["word/document.xml"].replace("</w:body>",
  p("BodyChild","Inherited body")+
  p("CustomSubheading","Explicit body",'<w:outlineLvl w:val="9"/>')+
  p("CycleA","Cyclic style")+p("Character","Character style")+
  p("Body","Explicit heading",'<w:outlineLvl w:val="0"/>')+"</w:body>");
 const result=await parseWordDocument(zip(source));
 assert.deepEqual(result.sections.map(({title,parent})=>[title,parent]),[
  ["Introduction",null],["Overview",null],["Details",1],["Explicit heading",null]
 ]);
 assert.match(result.sections[2].body,/Inherited body\n\nExplicit body\n\nCyclic style\n\nCharacter style\n\n$/);
});

test("rejects external document parts, entity declarations and parent traversal",async()=>{
 const external=fixture();
 external["_rels/.rels"]=external["_rels/.rels"].replace('Target="word/document.xml"','Target="https://example.test/other.xml" TargetMode="External"');
 await assert.rejects(parseWordDocument(zip(external)),/external/i);
 const dtd=fixture();
 dtd["word/document.xml"]='<!DOCTYPE w:document [<!ENTITY x SYSTEM "file:///C:/Secret">]>'+dtd["word/document.xml"];
 await assert.rejects(parseWordDocument(zip(dtd)),/DTD/);
 const traversal=fixture();
 traversal["_rels/.rels"]=traversal["_rels/.rels"].replace("word/document.xml","%2e%2e/word/document.xml");
 await assert.rejects(parseWordDocument(zip(traversal)),/leaves archive/);
});

test("preserves visible content controls and tracked moves in document order",async()=>{
 const source=fixture();
 const p=text=>"<w:p><w:r><w:t>"+text+"</w:t></w:r></w:p>";
 const control=content=>"<w:sdt><w:sdtPr/><w:sdtContent>"+content+"</w:sdtContent></w:sdt>";
 const heading='<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Controlled heading</w:t></w:r></w:p>';
 const table="<w:tbl>"+control("<w:tr>"+control("<w:tc>"+control(p("001"))+"</w:tc>")+
  "<w:tc>"+p("Second cell")+"</w:tc></w:tr>")+"</w:tbl>";
 source["word/document.xml"]=source["word/document.xml"].replace("</w:body>",
  control(heading+p("Controlled paragraph"))+
  "<w:customXml>"+p("Tagged paragraph")+"</w:customXml>"+
  "<w:p><w:moveTo><w:r><w:t>Moved here</w:t></w:r></w:moveTo>"+
  "<w:moveFrom><w:r><w:t>Previous location</w:t></w:r></w:moveFrom>"+
  "<w:del><w:r><w:delText>Deleted text</w:delText></w:r></w:del></w:p>"+
  table+"</w:body>");
 const result=await parseWordDocument(zip(source));
 assert.deepEqual(result.sections.at(-1),{
  title:"Controlled heading",parent:null,
  body:"Controlled paragraph\n\nTagged paragraph\n\nMoved here\n\n001 | Second cell\n\n"
 });
});

test("omits deleted rows and cells but keeps current values and tracked insertions",async()=>{
 const source=fixture();
 const revision=(kind,id)=>'<w:'+kind+' w:id="'+id+'" w:author="Editor"/>';
 const cell=(value,props="")=>"<w:tc><w:tcPr>"+props+"</w:tcPr><w:p><w:r><w:t>"+value+"</w:t></w:r></w:p></w:tc>";
 const row=(cells,props="")=>"<w:tr><w:trPr>"+props+"</w:trPr>"+cells+"</w:tr>";
 const control=content=>"<w:sdt><w:sdtContent>"+content+"</w:sdtContent></w:sdt>";
 const replaced=control(row(cell("Former 047")+cell("Retired depot"),revision("del",1)));
 const inserted=row(cell("NW-048")+cell("North quay"),revision("ins",2));
 const corrected=row(control(cell("Superseded route",revision("cellDel",3)))+cell("Current route",revision("cellIns",4)));
 const removed=row(cell("Withdrawn",revision("cellDel",5)));
 const table="<w:tbl>"+replaced+inserted+corrected+removed+"</w:tbl>";
 source["word/document.xml"]=source["word/document.xml"].replace(/<w:tbl>.*?<\/w:tbl>/s,
  table+"<w:tbl>"+row(cell("Obsolete"),revision("del",6))+"</w:tbl>");
 const result=await parseWordDocument(zip(source));
 assert.equal(result.sections.at(-1).body,"NW-048 | North quay\nCurrent route\n\nVisible field result\n\n");
});

test("keeps Word nonbreaking hyphens in headings, paragraphs and cells",async()=>{
 const source=fixture();
 const hyphen="</w:t><w:noBreakHyphen/><w:t>";
 source["word/document.xml"]=source["word/document.xml"]
  .replace("Overview","Runbook"+hyphen+"48")
  .replace("First cell","NW"+hyphen+"048")
  .replace("Visible field result","Route"+hyphen+"A");
 const result=await parseWordDocument(zip(source));
 assert.equal(result.sections[1].title,"Runbook\u201148");
 assert.equal(result.sections[2].body,"NW\u2011048 | 007\n\nRoute\u2011A\n\n");
});

function parseBody(body){
 const source=fixture();
 source["word/document.xml"]=source["word/document.xml"].replace(/<w:body>[\s\S]*?<\/w:body>/,"<w:body>"+body+"</w:body>");
 return parseWordDocument(zip(source));
}

test("counts repeated Word hyperlinks at the exact UTF-8 section boundary",async()=>{
 const reference='<w:hyperlink r:id="doc"><w:r><w:t>café</w:t></w:r></w:hyperlink>';
 const link="[café](https://example.test/guide%28a%29)";
 const count=5000;
 const padding="x".repeat(256*1024-2-Buffer.byteLength(link)*count);
 const paragraph=extra=>"<w:p>"+reference.repeat(count)+"<w:r><w:t>"+padding+extra+"</w:t></w:r></w:p>";
 const converted=await parseBody(paragraph(""));
 assert.equal(converted.sections[0].body,link.repeat(count)+padding+"\n\n");
 await assert.rejects(parseBody(paragraph("x")),/256 KiB/);
});

test("keeps the exact serialized Word payload limit across escaped sections",async()=>{
 const run=text=>"<w:r><w:t>"+text+"</w:t></w:r>";
 const heading=title=>'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>'+run(title)+'</w:p>';
 const contents='Étage "A" 🧭'.repeat(12000);
 const chapters=Array.from({length:5},(_,index)=>({title:"Équipe "+index,parent:null,body:contents+"\n\n"}));
 const remaining=1024*1024-Buffer.byteLength(JSON.stringify(chapters));
 const body=chapters.map(item=>heading(item.title)+"<w:p>"+run(contents)+"</w:p>").join("");
 const report=extra=>body.replace(/<\/w:p>$/,run("a".repeat(remaining)+extra)+"</w:p>");
 const exact=await parseBody(report(""));
 assert.equal(Buffer.byteLength(JSON.stringify(exact.sections)),1024*1024);
 await assert.rejects(parseBody(report("x")),/1 MiB/);
});

test("stops converting repeated Word links when the document fills before a later section",async()=>{
 const heading=title=>'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>'+title+'</w:t></w:r></w:p>';
 const reference='<w:hyperlink r:id="doc"><w:r><w:t>Daily operations reference</w:t></w:r></w:hyperlink>';
 const chapter=heading("Operations")+"<w:p>"+reference.repeat(3000)+"</w:p>";
 await assert.rejects(parseBody(chapter.repeat(6)+heading("x".repeat(257))),/1 MiB/);
});
