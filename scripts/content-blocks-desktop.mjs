import assert from "node:assert/strict";
import {randomUUID as uid} from "node:crypto";
import {once} from "node:events";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {_electron as electron} from "playwright";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import {openReaderIndex,openWorkspace} from "./ui-navigation.mjs";
import desktopTest from "./desktop-test.cjs";
import storage from "../apps/desktop/storage.cjs";
import coreClient from "../apps/desktop/core-client.cjs";

const temp=await mkdtemp(join(tmpdir(),"architect-content-blocks-"));
const locator=join(temp,"Architect.storage.json");
const config=storage.ensureDirs(storage.defaults(join(temp,"storage")));
const {paths}=config;
storage.saveConfig(locator,config,{create:true});
const binaries=resolve(process.env.ARCHITECT_CORE_BIN_DIR||"target/release");
let app,mcp,core;
const start=async()=>{
  app=await electron.launch({args:[resolve(".")],env:desktopTest.desktopTestEnvironment({locator,windowed:true})});
  const page=await app.firstWindow();page.setDefaultTimeout(15000);
  await page.getByText("Online",{exact:true}).waitFor();
  return page;
};
const button=(page,name)=>page.getByRole("button",{name,exact:true}).first();
const text=(page,name)=>page.getByRole("textbox",{name,exact:true});
try{
  let page=await start();
  await button(page,"Select project").click();
  await page.getByRole("menuitem",{name:"New project",exact:true}).click();
  await text(page,"Project name").fill("Content blocks fixture");
  await button(page,"Create project").click();
  await openWorkspace(page,"Knowledge");
  await openReaderIndex(page,"Record index");
  await button(page,"Knowledge actions").click();
  await page.getByRole("menuitem",{name:"New record",exact:true}).click();
  await text(page,"Record title").fill("Mixed record");
  await text(page,"Content").fill("## Results\n\nObserved results 🌊");
  await page.getByRole("combobox",{name:"Visibility",exact:true}).selectOption("AI");
  await button(page,"Insert table").click();
  await text(page,"Title").fill("Measures");
  await text(page,"Column 1 title").fill("Sample");
  await text(page,"Sample, row 1").fill("001");
  await button(page,"Use table").click();
  await button(page,"Save").click();
  await page.getByText("Saved locally",{exact:true}).waitFor();
  await button(page,"Read").click();
  await page.getByRole("table",{name:"Measures",exact:true}).getByText("001",{exact:true}).waitFor();
  await button(page,"Expand table").click();
  await page.getByRole("dialog",{name:"Measures"}).getByText("001",{exact:true}).waitFor();
  await button(page,"Close expanded table").click();

  const fixture=await page.evaluate(async () => {
    const {items:[project]}=await window.architect.call("project.list");
    const {items:[note]}=await window.architect.call("note.list",{projectId:project.id,query:"Mixed record"});
    const doc=await window.architect.call("document.save",{projectId:project.id,id:crypto.randomUUID(),title:"Manual",summary:""});
    const top=await window.architect.call("document.section.save",{projectId:project.id,documentId:doc.id,id:crypto.randomUUID(),title:"Top",body:"Introduction"});
    return {project:project.id,note:note.id,doc:doc.id,top:top.id};
  });
  const enable=(documentWrite)=>page.evaluate(async ({project,doc,documentWrite})=>
    window.architect.mcpEnable(project,true,{documentId:doc,documentWrite},"local"),{...fixture,documentWrite});
  let grant=await enable(true);
  mcp=openPrototypeMcp(join(binaries,"architect-mcp.exe"),grant.configPath);
  const tools=await mcp.start();
  assert(tools.some(tool=>tool.name==="read_content_blocks"));
  await mcp.call("project_overview",{});
  const {items:[descriptor]}=await mcp.call("read_content_blocks",{id:fixture.note,revision:"1"});
  assert.equal(descriptor.title,"Measures");
  assert.equal(descriptor.payload,undefined);
  const table=await mcp.call("read_content_blocks",{id:fixture.note,revision:"1",blockId:descriptor.id,view:"data"});
  const data=table.items[0].payload;
  const rowId=data.rows[0].id,columnId=data.columns[0].id;
  const cell={op:"setCell",id:descriptor.id,blockRevision:"1",rowId,columnId,value:"002"};
  const note=await mcp.call("update_knowledge",{id:fixture.note,revision:"1",patch:{blockEdits:[cell]}});
  assert.equal(note.revision,"2");
  const stale=await mcp.raw("update_knowledge",{id:fixture.note,revision:"1",patch:{blockEdits:[cell]}});
  assert.equal(stale.isError,true);
  const historic=await mcp.call("read_content_blocks",{id:fixture.note,revision:"1",blockId:descriptor.id,view:"data",rowId,columnId});
  assert.deepEqual(historic.items[0].payload.rows[0].cells,["001"]);
  await page.getByRole("table",{name:"Measures",exact:true}).getByText("002",{exact:true}).waitFor();
  const mixedBody=await mcp.call("get_knowledge",{id:fixture.note,revision:"2",bodyOffset:0});
  assert.match(mixedBody.body,/Observed results 🌊/);

  const outline=await mcp.call("document_outline",{documentId:fixture.doc});
  const section=uid(),secondBlock=uid(),firstRow=uid(),firstColumn=uid();
  await mcp.call("create_document_section",{documentId:fixture.doc,id:section,outlineRevision:outline.outlineRevision,parentId:fixture.top,title:"Nested results",body:"Summary"});
  const block={op:"put",id:secondBlock,kind:"table",title:"Nested table",summary:"",payload:{
    columns:[{id:firstColumn,title:"Count",type:"number"}],rows:[{id:firstRow,cells:[0]}]
  }};
  const added=await mcp.call("update_document_section",{documentId:fixture.doc,id:section,revision:"1",blockEdits:[block]});
  assert.equal(added.revision,"2");
  const skipped=await mcp.raw("update_document_section",{documentId:fixture.doc,id:section,revision:"2",blockEdits:[
    {op:"move",id:secondBlock,blockRevision:"1",bodyOffset:0},
    {op:"setCell",id:secondBlock,blockRevision:"1",rowId:firstRow,columnId:firstColumn,value:"invalid number"}
  ]});
  assert.equal(skipped.isError,true);
  const before=await mcp.call("read_content_blocks",{documentId:fixture.doc,id:section,revision:"2",blockId:secondBlock,view:"data"});
  assert.equal(before.items[0].bodyOffset,9);
  assert.deepEqual(before.items[0].payload.rows[0].cells,[0]);
  const moved=await mcp.call("update_document_section",{documentId:fixture.doc,id:section,revision:"2",blockEdits:[{op:"move",id:secondBlock,blockRevision:"1",bodyOffset:0}]});
  assert.equal(moved.revision,"3");
  const ordered=await mcp.call("read_content_blocks",{documentId:fixture.doc,id:section,revision:"3"});
  assert.equal(ordered.items[0].bodyOffset,0);
  await mcp.call("update_document_section",{documentId:fixture.doc,id:section,revision:"3",blockEdits:[{op:"remove",id:secondBlock,blockRevision:"1"}]});
  assert.deepEqual((await mcp.call("read_content_blocks",{documentId:fixture.doc,id:section,revision:"4"})).items,[]);
  await mcp.close();mcp=null;
  grant=await enable(false);
  mcp=openPrototypeMcp(join(binaries,"architect-mcp.exe"),grant.configPath);
  await mcp.start();
  await mcp.call("project_overview",{});
  await mcp.denied("update_document_section",{documentId:fixture.doc,id:section,revision:"4",blockEdits:[block]});
  await mcp.denied("read_content_blocks",{documentId:uid(),id:section});
  await mcp.close();mcp=null;

  await app.close();app=null;
  page=await start();
  await openWorkspace(page,"Knowledge");
  await openReaderIndex(page,"Record index");
  await page.getByRole("navigation",{name:"Record index"}).getByRole("button",{name:"Mixed record",exact:true}).click();
  await page.getByRole("table",{name:"Measures",exact:true}).getByText("002",{exact:true}).waitFor();
  console.log("PASS compiled Electron authoring, rendering and restart; real stdio MCP read, edit, history, atomic rollback and document grants");

  await app.close();app=null;
  const db=new coreClient.CoreClient(join(binaries,"architect-core.exe"),join(paths.data,"architect.sqlite"));
  core=db;
  const bundle=join(temp,"fixture.architect"),backup=join(temp,"workspace.sqlite"),restored=join(temp,"restored.sqlite");
  await db.call("project.package.export",{projectId:fixture.project,path:bundle,includeAssets:true});
  await db.call("data.backup",{path:backup});
  await db.call("data.restore",{source:backup,destination:restored});
  const imported=new coreClient.CoreClient(join(binaries,"architect-core.exe"),join(temp,"imported.sqlite"));
  const restoredClient=new coreClient.CoreClient(join(binaries,"architect-core.exe"),restored);
  try{
    await imported.call("project.package.import",{path:bundle});
    for(const instance of [imported,restoredClient]){
      const old=await instance.call("note.blocks.read",{projectId:fixture.project,id:fixture.note,revision:"1",blockId:descriptor.id,view:"data"});
      assert.deepEqual(old.items[0].payload.rows[0].cells,["001"]);
      const historicalSection=await instance.call("document.section.blocks.read",{projectId:fixture.project,documentId:fixture.doc,id:section,revision:"2",blockId:secondBlock,view:"data"});
      assert.deepEqual(historicalSection.items[0].payload.rows[0].cells,[0]);
    }
  }finally{for(const instance of [imported,restoredClient]){if(instance.child){const closed=once(instance.child,"close");instance.stop();await closed;}}}
  console.log("PASS native project export/import and workspace backup/restore preserve exact block revisions");
}finally{
  if(mcp)await mcp.close();
  if(app)await app.close();
  if(core?.child){const closed=once(core.child,"close");core.stop();await closed;}
  await rm(temp,{recursive:true,force:true,maxRetries:3});
}
