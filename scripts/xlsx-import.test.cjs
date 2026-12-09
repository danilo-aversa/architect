const test=require("node:test");
const assert=require("node:assert/strict");
const {crc32}=require("node:zlib");
const {parseWorkbook}=require("../apps/desktop/xlsx-import.cjs");
const main="http://schemas.openxmlformats.org/spreadsheetml/2006/main",rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships",pkg="http://schemas.openxmlformats.org/package/2006/relationships";
// Standard stored ZIP fixture, generated without external files or spreadsheet apps.
function zip(parts){
 const local=[],central=[];let offset=0;
 for(const [name,value] of Object.entries(parts)){
  const n=Buffer.from(name),v=Buffer.from(value),crc=crc32(v);
  const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(v.length,18);l.writeUInt32LE(v.length,22);l.writeUInt16LE(n.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(v.length,20);c.writeUInt32LE(v.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(l,n,v);central.push(c,n);offset+=l.length+n.length+v.length;
 }
 const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(parts).length,8);end.writeUInt16LE(Object.keys(parts).length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,directory,end]);
}
const inline=(r,v)=>'<c r="'+r+'" t="inlineStr"><is><t>'+v+'</t></is></c>';
const sheet=rows=>'<worksheet xmlns="'+main+'"><sheetData>'+rows+'</sheetData></worksheet>';
const fixture=()=>({
 "_rels/.rels":'<Relationships xmlns="'+pkg+'"><Relationship Id="r1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
 "xl/workbook.xml":'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets><sheet name="First" sheetId="1" r:id="r1"/><sheet name="Second" state="hidden" sheetId="2" r:id="r2"/></sheets></workbook>',
 "xl/_rels/workbook.xml.rels":'<Relationships xmlns="'+pkg+'"><Relationship Id="r1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="'+rel+'/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="r3" Type="'+rel+'/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
 "xl/sharedStrings.xml":'<sst xmlns="'+main+'"><si><r><t>00</t></r><r><t>7</t></r></si></sst>',
 "xl/worksheets/sheet1.xml":sheet('<row r="1">'+inline("A1","ID")+inline("B1","Expression")+'</row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2"><f>1+2</f><v>3</v></c></row><row r="4"><c r="B4" t="b"><v>1</v></c></row>'),
 "xl/worksheets/sheet2.xml":sheet('<row r="1">'+inline("A1","Name")+'</row><row r="2">'+inline("A2","R&amp;D")+'</row>')
});
test("multi-sheet workbook preserves strings, sparse cells, hidden sheet and inert formulas",async()=>{
 const p=await parseWorkbook(zip(fixture()));assert.equal(p.rows,4);assert.deepEqual(p.sheets[0].rows,[["ID","Expression"],["007","=1+2"],["",""],["","TRUE"]]);assert.equal(p.sheets[1].hidden,true);assert.equal(p.sheets[1].rows[1][0],"R&D");
});
test("rejects external relationships, DTD, invalid headers and out of range values",async()=>{
 const a=fixture();a["xl/_rels/workbook.xml.rels"]=a["xl/_rels/workbook.xml.rels"].replace('Target="worksheets/sheet2.xml"','Target="https://example.invalid/s.xml" TargetMode="External"');await assert.rejects(parseWorkbook(zip(a)),/external/i);
 const b=fixture();b["xl/worksheets/sheet2.xml"]='<!DOCTYPE x [<!ENTITY x "x">]>'+b["xl/worksheets/sheet2.xml"];await assert.rejects(parseWorkbook(zip(b)),/DTD/);
 const c=fixture();c["xl/worksheets/sheet2.xml"]=sheet('<row r="1">'+inline("B1","Name")+'</row>');await assert.rejects(parseWorkbook(zip(c)),/Headers/);
 const d=fixture();d["xl/worksheets/sheet2.xml"]=sheet('<row r="1">'+inline("AG1","Name")+'</row>');await assert.rejects(parseWorkbook(zip(d)),/32 columns/);
});
