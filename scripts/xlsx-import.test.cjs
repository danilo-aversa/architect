const test=require("node:test");
const assert=require("node:assert/strict");
const {parseWorkbook,readWorkbook}=require("../apps/desktop/xlsx-import.cjs");
const {zip,fixture,linkedFixture,inline,sheet}=require("./xlsx-fixture.cjs");
const {mkdtemp,writeFile,rm,truncate}=require("node:fs/promises");
const {join}=require("node:path");
const {tmpdir}=require("node:os");
test("multi-sheet workbook preserves strings, sparse cells, hidden sheet and inert formulas",async()=>{
 const p=await parseWorkbook(zip(fixture()));assert.equal(p.rows,4);assert.deepEqual(p.sheets[0].rows,[["ID","Expression"],["007","=1+2"],["",""],["","TRUE"]]);assert.equal(p.sheets[1].hidden,true);assert.equal(p.sheets[1].rows[1][0],"R&D");
});
test("rejects external relationships, DTD, invalid headers and out of range values",async()=>{
 const a=fixture();a["xl/_rels/workbook.xml.rels"]=a["xl/_rels/workbook.xml.rels"].replace('Target="worksheets/sheet2.xml"','Target="https://example.invalid/s.xml" TargetMode="External"');await assert.rejects(parseWorkbook(zip(a)),/external/i);
 const b=fixture();b["xl/worksheets/sheet2.xml"]='<!DOCTYPE x [<!ENTITY x "x">]>'+b["xl/worksheets/sheet2.xml"];await assert.rejects(parseWorkbook(zip(b)),/DTD/);
 const c=fixture();c["xl/worksheets/sheet2.xml"]=sheet('<row r="1">'+inline("B1","Name")+'</row>');await assert.rejects(parseWorkbook(zip(c)),/Headers/);
 const d=fixture();d["xl/worksheets/sheet2.xml"]=sheet('<row r="1">'+inline("AG1","Name")+'</row>');await assert.rejects(parseWorkbook(zip(d)),/32 columns/);
});
test("imports implicit worksheet coordinates around explicit and formatting-only cells",async()=>{
 const parts=fixture();
 parts["xl/worksheets/sheet2.xml"]=sheet(
  '<row>'+inline("A1","First").replace(' r="A1"','')+inline("B1","Second")+inline("C1","Third").replace(' r="C1"','')+'</row>'+
  '<row><c r="A2" s="1"/>'+inline("B2","After style").replace(' r="B2"','')+inline("C2","Last").replace(' r="C2"','')+'</row>'+
  '<row><c s="1"/>'+inline("B3","After implicit style").replace(' r="B3"','')+'<c r="XFD3" s="1"/></row>'
 );
 const result=await parseWorkbook(zip(parts));
 assert.deepEqual(result.sheets[1].rows,[["First","Second","Third"],["","After style","Last"],["","After implicit style",""]]);
});
test("reads an XLSX from disk and enforces the file size limit",async t=>{
 const directory=await mkdtemp(join(tmpdir(),"architect-xlsx-"));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const file=join(directory,"small.xlsx");
 const source=zip(fixture());
 await writeFile(file,source);
 assert.deepEqual(await readWorkbook(file),await parseWorkbook(source));
 await truncate(file,4*1024*1024+1);
 await assert.rejects(readWorkbook(file),/at most 4 MiB/);
});

test("preserves linked cells and headers separately from displayed text",async()=>{
 const result=await parseWorkbook(zip(linkedFixture()));
 assert.equal(result.sheets[0].rows[1][0],"007");
 assert.equal(result.sheets[0].rows[1][1],"=1+2");
 assert.deepEqual(result.sheets[0].links,[
  {row:0,col:0,target:"https://example.test/columns"},
  {row:1,col:0,target:"https://example.test/record/007"},
  {row:2,col:1,target:"#'Second'!A2"},
  {row:3,col:1,target:"#'Second'!A2"}
 ]);
 assert.equal(result.linkedCells,4);
 assert.equal(result.omittedLinks,1);
});

test("rejects oversized shared text before loading a later worksheet",async()=>{
 const parts=fixture();
 parts["xl/sharedStrings.xml"]=parts["xl/sharedStrings.xml"].replace(/<si>.*?<\/si>/s,"<si><t>"+"é".repeat(2000)+"</t></si>");
 parts["xl/worksheets/sheet1.xml"]=sheet("<row>"+inline("A1","Notes")+"</row>"+'<row><c t="s"><v>0</v></c></row>'.repeat(300));
 parts["xl/worksheets/sheet2.xml"]=sheet("");
 await assert.rejects(parseWorkbook(zip(parts)),/Workbook text exceeds 1 MiB/);
});

test("counts the exact UTF-8 payload across linked and hidden sheets including escaped text",async()=>{
 const parts=linkedFixture();
 const note="é".repeat(2000)+'"\\\n';
 parts["xl/sharedStrings.xml"]=parts["xl/sharedStrings.xml"].replace("</sst>","<si><t>"+note+"</t></si></sst>");
 const notes="<row>"+inline("A1","Notes 🧭")+"</row>"+'<row><c t="s"><v>1</v></c></row>'.repeat(261);
 const load=size=>{
  parts["xl/worksheets/sheet2.xml"]=sheet(notes+"<row>"+inline("A263","x".repeat(size))+"</row>");
  return parseWorkbook(zip(parts));
 };
 const limit=1024*1024;
 const initial=await load(1);
 const tail=limit-Buffer.byteLength(JSON.stringify(initial.sheets))+1;
 const exact=await load(tail);
 assert.equal(Buffer.byteLength(JSON.stringify(exact.sheets)),limit);
 assert.equal(exact.sheets[1].rows[261][0],note);
 assert.equal(exact.linkedCells,4);
 await assert.rejects(load(tail+1),/Workbook text exceeds 1 MiB/);
});
