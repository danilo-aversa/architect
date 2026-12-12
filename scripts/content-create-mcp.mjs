// Real stdio and broker sessions over a disposable project. No user's project or network tunnel.
import assert from "node:assert/strict";
import {randomUUID as uid} from "node:crypto";
import {once} from "node:events";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import access from "../apps/desktop/local-access.cjs";
import coreApi from "../apps/desktop/core-client.cjs";

const binaries=resolve(process.argv[2]||process.env.ARCHITECT_CORE_BIN_DIR||"target/debug");
const exe=name=>join(binaries,"architect-"+name+(process.platform==="win32"?".exe":""));
const root=await mkdtemp(join(tmpdir(),"architect-first-revision-"));
const database=join(root,"test.sqlite");
let core,grant,client;
async function stop(){
  if(client){await client.close();client=null;}
  grant?.disable();
  if(core?.child){const exit=once(core.child,"close");core.stop();await exit;}
}
const put=(kind,title,payload,afterText)=>({op:"put",id:uid(),kind,title,summary:"",payload,afterText});
const rejected=async(name,args,reason)=>{
  const raw=await client.raw(name,args);
  assert.equal(raw.isError,true,JSON.stringify(raw));
  if(reason)assert.match(raw.content[0].text,reason);
};

async function journey(mode){
  core=new coreApi.CoreClient(exe("core"),database);
  const {id:projectId}=await core.call("project.create",{name:"Mixed authoring "+mode});
  const documentId=uid(),foreign=uid();
  for(const id of [documentId,foreign])await core.call("document.save",{projectId,id,title:id,summary:""});
  const component=uid();
  await core.call("architecture.save",{projectId,id:component,name:"Before",kind:"Component",status:"Implemented",description:""});
  const connect=async(shared,write=true,doc=documentId)=>{
    grant=new access.LocalAccess(core,root,exe("mcp"),()=>{},()=>{},mode);
    await grant.enable(projectId,write,{documentId:doc,documentWrite:write,architectureShared:shared});
    client=openPrototypeMcp(exe("mcp"),grant.path);
    const tools=await client.start();
    for(const name of ["create_knowledge","create_document_section"]){
      const schema=tools.find(t=>t.name===name).inputSchema;
      assert(schema.properties.blockEdits);
      assert.match(JSON.stringify(schema),/afterText/);
    }
    await client.call("project_overview",{});
  };
  await connect(true);
  const {outlineRevision}=await client.call("document_outline",{documentId});
  const intro="Présentation 🌊";
  const table=put("table","Rates",{
    columns:[{id:uid(),title:"Code",type:"text"},{id:uid(),title:"Price",type:"number"}],
    rows:[{id:uid(),cells:["001",0]},{id:uid(),cells:["002",12]}]
  },intro);
  const diagram=put("diagram","Paths",{source:"flowchart LR\nA-->B"},intro);
  const snapshot=()=>put("reference","Original",{mode:"snapshot",target:{kind:"component",id:component}});
  const app=put("interactive","Example",{manifest:{kind:"web-static",entry:"index.html"},
    operations:[{op:"put",path:"index.html",text:"<strong>Example</strong>"}]});
  const section={documentId,outlineRevision,id:uid(),body:intro+"\n\nLast paragraph.",title:"Results",
    blockEdits:[app,table,diagram,snapshot()]};
  const note={id:uid(),kind:"Note",title:"Observations",summary:"",provenance:"Declared",body:"Evidence",
    blockEdits:[snapshot(),put("chart","Delays",{configuration:{type:"line",unit:"h"},
      data:{categories:["Week one","Week two"],series:[{id:uid(),label:"Median",values:[3,4]}]}})]};

  await rejected("create_document_section",{...section,outlineRevision:"stale"},/outline changed/i);
  await rejected("create_document_section",{...section,parentId:uid()});
  await rejected("create_document_section",{...section,blockEdits:[app,{...table,payload:{}}]});
  await rejected("create_knowledge",{...note,body:"~~~\nexample"},/anchor|fence/i);
  await rejected("create_knowledge",{...note,blockEdits:[{...diagram,id:"flow"}]},/blockEdits\[0\].id.*UUID/);
  await rejected("create_knowledge",{...note,blockEdits:Array.from({length:33},()=>snapshot())},/32/);
  assert.equal((await client.call("document_outline",{documentId})).outlineRevision,outlineRevision);
  const docReceipt=await client.call("create_document_section",section);
  assert.equal(docReceipt.revision,"1");
  assert.deepEqual(docReceipt.blocks.map(b=>b.id),[table.id,diagram.id,app.id,section.blockEdits[3].id]);
  const receipt=await client.call("create_knowledge",note);
  assert.equal(receipt.revision,"1");
  assert.deepEqual(receipt.blocks,note.blockEdits.map(({id})=>({id,revision:"1"})));
  const {value}=await client.call("get_document_section",{id:section.id,documentId,revision:"1",bodyOffset:0});
  assert.match(value,/architect-block/);
  const {blockEdits,...textOnly}=section;
  await rejected("create_document_section",{...textOnly,body:value},/already used/i);
  const reordered=JSON.parse(JSON.stringify(note,(_,v)=>v && typeof v==="object" && !Array.isArray(v)
    ?Object.fromEntries(Object.entries(v).reverse()):v));
  assert.deepEqual(await client.call("create_knowledge",reordered),receipt);
  await rejected("create_knowledge",{...note,blockEdits:note.blockEdits.slice(0,1)});
  await rejected("create_document_section",{...section,blockEdits:[...section.blockEdits].reverse()});
  const captured=async()=> (await client.call("read_content_blocks",{id:note.id,blockId:note.blockEdits[0].id,view:"data"})).items[0].reference;
  const before=await captured();
  assert.equal(before.projection.title,"Before");
  await core.call("architecture.save",{projectId,id:component,name:"After",kind:"Component",status:"Implemented",description:"",revision:"1"});
  await stop();

  core=new coreApi.CoreClient(exe("core"),database);
  await connect(false);
  await rejected("create_knowledge",note,/reference unavailable/i);
  await rejected("create_document_section",section,/reference unavailable/i);
  for(const mode of ["live","snapshot","pinned"]){
    const target={kind:"component",id:component,...(mode==="pinned"?{revision:"1"}:{})};
    const block=put("reference","Restricted",{mode,target});
    await rejected("create_knowledge",{...note,id:uid(),blockEdits:[block],blockAccess:{architecture:true}},/reference unavailable/i);
    await rejected("create_document_section",{...section,id:uid(),outlineRevision:docReceipt.outlineRevision,blockEdits:[block]},/reference unavailable/i);
  }
  await client.close();grant.disable();
  await connect(true,false);
  await client.denied("create_knowledge",note);
  await client.denied("create_document_section",section);
  await client.close();grant.disable();
  await connect(true,true,foreign);
  await client.denied("create_document_section",section);
  await client.close();grant.disable();
  await connect(true);
  assert.deepEqual(await client.call("create_document_section",section),docReceipt);
  assert.deepEqual(await client.call("create_knowledge",note),receipt);
  assert.deepEqual(await captured(),before);
  const parent={id:section.id,documentId,revision:"1"};
  const headers=(await client.call("read_content_blocks",{...parent,blockId:table.id,view:"data",rowLimit:0})).items[0].payload;
  assert.deepEqual(headers,{columns:table.payload.columns,rows:[],rowCount:2,nextRowOffset:null});
  const source=await client.call("read_content_blocks",{...parent,blockId:app.id,blockRevision:"1",view:"source",path:"index.html"});
  assert.equal(source.source.text,app.payload.operations[0].text);
  const cell=async revision=>(await client.call("read_content_blocks",{...parent,revision,blockId:table.id,view:"data",
    rowMatch:{columnTitle:"Code",value:"001"},columnTitles:["Price"]})).items[0].payload.rows[0].cells[0];
  assert.equal(await cell("1"),0);
  const change={...parent,blockEdits:[{op:"setCell",id:table.id,blockRevision:"1",rowId:table.payload.rows[0].id,
    columnId:table.payload.columns[1].id,value:8}]};
  assert.equal((await client.call("update_document_section",change)).revision,"2");
  await rejected("update_document_section",change);
  await rejected("create_document_section",section);
  assert.equal(await cell("1"),0);
  assert.equal(await cell("2"),8);
  // An older writer can still create text, lose the second write, then recover.
  const plain={id:uid(),kind:"Note",title:"Procedure",summary:"",body:"Start by checking the request.",provenance:"Declared"};
  const saved=await client.call("create_knowledge",{...plain,blockEdits:[]});
  assert.deepEqual(await client.call("create_knowledge",plain),saved);
  const patch=block=>({id:saved.id,revision:saved.revision,patch:{blockEdits:[block]}});
  const flow=put("diagram","Procedure",{source:"flowchart TD\nA-->B"});
  await rejected("update_knowledge",patch({...flow,payload:{}}));
  const current=await client.call("get_knowledge",{id:saved.id,revision:"1",bodyOffset:0});
  assert.equal(current.body,plain.body);
  assert.equal((await client.call("read_content_blocks",{id:saved.id})).items.length,0);
  assert.equal((await client.call("update_knowledge",patch(flow))).revision,"2");
  assert.equal((await client.call("read_content_blocks",{id:saved.id})).items[0].id,flow.id);
  const textSection={documentId,id:uid(),title:"Plain",body:"Print the order.",
    outlineRevision:(await client.call("document_outline",{documentId})).outlineRevision};
  const textReceipt=await client.call("create_document_section",{...textSection,blockEdits:[]});
  assert.deepEqual(await client.call("create_document_section",textSection),textReceipt);
  assert.equal(textReceipt.blocks,undefined);
  console.log("PASS",mode,"mixed first revision, source recovery, atomic rollback, retries across restart, scope changes, snapshots and typed follow-up");
  await stop();
}
try{
  await journey("local");
  await journey("remote");
}finally{
  await stop();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
