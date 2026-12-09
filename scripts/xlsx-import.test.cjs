const test=require("node:test");
const assert=require("node:assert/strict");
const {parseWorkbook}=require("../apps/desktop/xlsx-import.cjs");
const {zip,fixture,inline,sheet}=require("./xlsx-fixture.cjs");
test("multi-sheet workbook preserves strings, sparse cells, hidden sheet and inert formulas",async()=>{
 const p=await parseWorkbook(zip(fixture()));assert.equal(p.rows,4);assert.deepEqual(p.sheets[0].rows,[["ID","Expression"],["007","=1+2"],["",""],["","TRUE"]]);assert.equal(p.sheets[1].hidden,true);assert.equal(p.sheets[1].rows[1][0],"R&D");
});
test("rejects external relationships, DTD, invalid headers and out of range values",async()=>{
 const a=fixture();a["xl/_rels/workbook.xml.rels"]=a["xl/_rels/workbook.xml.rels"].replace('Target="worksheets/sheet2.xml"','Target="https://example.invalid/s.xml" TargetMode="External"');await assert.rejects(parseWorkbook(zip(a)),/external/i);
 const b=fixture();b["xl/worksheets/sheet2.xml"]='<!DOCTYPE x [<!ENTITY x "x">]>'+b["xl/worksheets/sheet2.xml"];await assert.rejects(parseWorkbook(zip(b)),/DTD/);
 const c=fixture();c["xl/worksheets/sheet2.xml"]=sheet('<row r="1">'+inline("B1","Name")+'</row>');await assert.rejects(parseWorkbook(zip(c)),/Headers/);
 const d=fixture();d["xl/worksheets/sheet2.xml"]=sheet('<row r="1">'+inline("AG1","Name")+'</row>');await assert.rejects(parseWorkbook(zip(d)),/32 columns/);
});
