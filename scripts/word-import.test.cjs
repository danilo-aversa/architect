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
