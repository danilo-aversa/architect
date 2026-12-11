import assert from "node:assert/strict";
import {randomUUID as uid} from "node:crypto";
import {once} from "node:events";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {_electron as electron} from "playwright";
import {openPrototypeMcp} from "./prototype-mcp-client.mjs";
import {openReaderIndex,openWorkspace} from "./ui-navigation.mjs";
import desktopTest from "./desktop-test.cjs";
import storage from "../apps/desktop/storage.cjs";
import coreClient from "../apps/desktop/core-client.cjs";

const temp=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-content-blocks-"));
const locator=join(temp,"Architect.storage.json");
const config=storage.ensureDirs(storage.defaults(join(temp,"storage")));
const {paths}=config;
storage.saveConfig(locator,config,{create:true});
const applicationDir=process.env.ARCHITECT_SMOKE_APP_DIR;
const binaries=resolve(process.env.ARCHITECT_CORE_BIN_DIR||(applicationDir?join(applicationDir,"resources","core"):"target/release"));
let app,mcp,core;
const start=async()=>{
  app=await electron.launch({
    ...(applicationDir?{executablePath:join(applicationDir,"Architect.exe"),args:[]}:{args:[resolve(".")]}),
    env:desktopTest.desktopTestEnvironment({locator,windowed:true})
  });
  const page=await app.firstWindow();page.setDefaultTimeout(15000);
  await page.getByText("Online",{exact:true}).waitFor();
  return page;
};
const button=(page,name)=>page.getByRole("button",{name,exact:true}).first();
const text=(page,name)=>page.getByRole("textbox",{name,exact:true});
try{
  const picture=join(temp,"pixel.png");
  await writeFile(picture,Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082","hex"));
  const seed=new coreClient.CoreClient(join(binaries,"architect-core.exe"),join(paths.data,"architect.sqlite"));
  let asset;
  try{
    const project=await seed.call("project.create",{name:"Content blocks fixture"});
    asset=await seed.call("architecture.ui.asset.import",{projectId:project.id,path:picture});
  }finally{if(seed.child){const closed=once(seed.child,"close");seed.stop();await closed;}}
  let page=await start();
  page.on("pageerror",error=>console.error("Renderer error:",error.message));
  const contentStyleErrors=[];
  const onContentConsole=message=>{
    if(message.text().includes("Applying inline style")&&message.text().includes("Content Security Policy"))contentStyleErrors.push(message.text());
  };
  page.on("console",onContentConsole);
  console.log("Compiled app online");
  const projectPicker=button(page,"Select project");
  if(await projectPicker.isVisible()){
    await projectPicker.click();
    const item=page.getByRole("menuitem",{name:"Content blocks fixture",exact:true});
    if(await item.isVisible())await item.click();
    else await page.keyboard.press("Escape");
  }
  console.log("Project selected");
  await openWorkspace(page,"Knowledge");
  await openReaderIndex(page,"Record index");
  console.log("Knowledge index open");
  await button(page,"Knowledge actions").click();
  await page.getByRole("menuitem",{name:"New record",exact:true}).click();
  await text(page,"Record title").fill("Mixed record");
  const articleInput=text(page,"Content");
  await articleInput.fill("## Results\n\nObserved results 🌊\n\nConclusions");
  await articleInput.press("Control+Home");
  await articleInput.press("ArrowDown");
  await articleInput.press("ArrowDown");
  await page.getByRole("combobox",{name:"Visibility",exact:true}).selectOption("AI");
  console.log("Writing table");
  await button(page,"Insert content block").click();
  await page.getByRole("menuitem",{name:"Table",exact:true}).click();
  await text(page,"Title").fill("Measures");
  await text(page,"Column 1 title").fill("Sample");
  await text(page,"Sample, row 1").fill("001");
  await button(page,"Use table").click();
  for(const [kind,title] of [["Diagram","Offline flow"],["Chart","Quantities"],["Drawing","Vector sketch"]]){
    console.log("Authoring "+kind);
    await button(page,"Insert content block").click();
    await page.getByRole("menuitem",{name:kind,exact:true}).click();
    await text(page,"Title").fill(title);
    if(kind==="Chart")await page.getByRole("combobox",{name:"Chart type"}).selectOption("pie");
    await button(page,"Use block").click();
  }
  await button(page,"Save").click();
  await page.getByText("Saved locally",{exact:true}).waitFor();
  await button(page,"Read").click();
  await page.getByRole("table",{name:"Measures",exact:true}).getByText("001",{exact:true}).waitFor();
  await button(page,"Expand table").click();
  await page.getByRole("dialog",{name:"Measures"}).getByText("001",{exact:true}).waitFor();
  await button(page,"Close expanded table").click();
  for(const [name,tag] of [["Offline flow","IMG"],["Quantities","svg"],["Vector sketch","IMG"]]){
    console.log("Checking "+name);
    const visual=page.getByRole("img",{name,exact:true});
    for(const slot of await page.locator("[data-content-pin]:visible").all())await slot.scrollIntoViewIfNeeded();
    await visual.waitFor();
    assert.equal(await visual.evaluate(element=>element.tagName),tag);
    if(tag==="IMG")await page.waitForFunction(name=>Array.from(document.images).some(image=>image.alt===name&&image.complete&&image.naturalWidth>0),name);
  }

  page.off("console",onContentConsole);
  assert.deepEqual(contentStyleErrors,[],"Content visuals must render without inline style policy violations");
  const fixture=await page.evaluate(async () => {
    const {items:[project]}=await window.architect.call("project.list");
    const {items:[note]}=await window.architect.call("note.list",{projectId:project.id,query:"Mixed record"});
    const doc=await window.architect.call("document.save",{projectId:project.id,id:crypto.randomUUID(),title:"Manual",summary:""});
    const top=await window.architect.call("document.section.save",{projectId:project.id,documentId:doc.id,id:crypto.randomUUID(),title:"Top",body:"Introduction"});
    const projectId=project.id, id=()=>crypto.randomUUID();
    const make=async(name)=>window.architect.call("architecture.save",{projectId,id:id(),name,kind:"Component",status:"Implemented",description:""});
    const producer=await make("Forecast producer"),consumer=await make("Report consumer");
    await window.architect.call("architecture.edge.create",{projectId,id:id(),fromId:consumer.id,targetId:producer.id,targetKind:"entity",relation:"depends-on",rationale:""});
    const source=await window.architect.call("architecture.prototype.source.edit",{projectId,id:id(),revision:null,requestId:id(),name:"Existing preview",
      manifest:{kind:"web-static",entry:"index.html"},operations:[{op:"put",path:"index.html",text:"<h1>Existing prototype content</h1>"}]});
    const registerId=id(),category=id(),count=id(),rowId=id();
    await window.architect.call("register.create",{projectId,registerId,name:"Forecast"});
    await window.architect.call("register.column.add",{projectId,registerId,columnId:category,name:"Quarter",kind:"Text",revision:"1"});
    await window.architect.call("register.column.add",{projectId,registerId,columnId:count,name:"Demand",kind:"Number",revision:"2"});
    await window.architect.call("register.row.add",{projectId,registerId,rowId});
    await window.architect.call("register.cell.set",{projectId,registerId,rowId,columnId:category,revision:"0",value:"First quarter"});
    await window.architect.call("register.cell.set",{projectId,registerId,rowId,columnId:count,revision:"0",value:4});
    const work=await window.architect.call("work.save",{projectId,id:id(),requestId:id(),title:"Review the visual design",objective:"Review the diagram",
      status:"Open",nextAction:"Find the diagram",owner:"Fixture",area:"Knowledge",priority:"Normal",links:""});
    const hidden=await window.architect.call("note.save",{projectId,id:id(),kind:"Note",title:"Local visual",summary:"",body:"",
      visibility:"Local",provenance:"Declared",blockEdits:[{op:"put",id:id(),kind:"diagram",title:"Private compass",summary:"",
        payload:{source:"flowchart LR\nA-->B"}}]});
    return {project:project.id,note:note.id,doc:doc.id,top:top.id,producer:producer.id,consumer:consumer.id,source:source.id,
      work:work.id,hidden:hidden.id,
      forecast:{registerId,category,count,rowId}};
  });
  const enable=(documentWrite,shareTargets=true,mode="local")=>page.evaluate(async ({project,doc,forecast,documentWrite,shareTargets,mode})=>
    window.architect.mcpEnable(project,true,{documentId:doc,documentWrite,architectureShared:shareTargets,collaboration:shareTargets,
      remoteAcknowledged:mode==="remote",registerId:shareTargets?forecast.registerId:null},mode),{...fixture,documentWrite,shareTargets,mode});
  let grant=await enable(true);
  mcp=openPrototypeMcp(join(binaries,"architect-mcp.exe"),grant.configPath);
  const tools=await mcp.start();
  assert(tools.some(tool=>tool.name==="read_content_blocks"));
  await mcp.call("project_overview",{});
  const {items:[descriptor]}=await mcp.call("read_content_blocks",{id:fixture.note,revision:"1",query:"Measures"});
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
  assert(mixedBody.body.indexOf(descriptor.id)<mixedBody.body.indexOf("Conclusions"));
  const imageId=uid();
  const addedImage=await mcp.call("update_knowledge",{id:fixture.note,revision:"2",patch:{blockEdits:[
    {op:"put",id:imageId,kind:"image",title:"Project picture",summary:"",payload:{assetHash:asset.hash,alt:"Managed project raster"}}
  ]}});
  assert.equal(addedImage.revision,"3");
  await page.locator('[data-content-pin="'+imageId+'"]').scrollIntoViewIfNeeded();
  await page.getByRole("img",{name:"Managed project raster",exact:true}).waitFor();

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
  const [graphId,prototypeId,chartId,snapshotId]=Array.from({length:4},()=>uid());
  const reference=(id,title,payload)=>({op:"put",id,title,summary:"",kind:"reference",payload});
  const target={kind:"register",id:fixture.forecast.registerId,columnIds:[fixture.forecast.category,fixture.forecast.count]};
  const linked=await mcp.call("update_document_section",{documentId:fixture.doc,id:section,revision:"4",blockEdits:[
    reference(graphId,"Forecast dependencies",{target:{kind:"graph",id:fixture.producer},mode:"live"}),
    reference(prototypeId,"Pinned prototype",{target:{kind:"prototype",id:fixture.source,revision:"1"},mode:"pinned"}),
    reference(chartId,"Live forecast",{target,view:"bar",mode:"live"}),
    reference(snapshotId,"Forecast snapshot",{target,view:"bar",mode:"snapshot"})
  ]});
  assert.equal(linked.revision,"5");
  const readReference=async blockId=>(await mcp.call("read_content_blocks",{documentId:fixture.doc,id:section,revision:"5",blockId,view:"data"})).items[0];
  const graph=(await readReference(graphId)).reference.projection;
  assert.deepEqual(graph.nodes.map(node=>node.id),[fixture.producer,fixture.consumer]);
  const prototype=(await readReference(prototypeId)).reference.projection;
  assert.equal(prototype.revision,"1");
  assert.equal(prototype.executable,true);
  assert.equal(prototype.runtime,undefined);
  assert.equal((await readReference(chartId)).reference.projection.data.series[0].values[0],4);
  await page.evaluate(async ({project,forecast})=>window.architect.call("register.cell.set",{
    projectId:project,registerId:forecast.registerId,rowId:forecast.rowId,columnId:forecast.count,revision:"1",value:8
  }),fixture);
  assert.equal((await readReference(chartId)).reference.projection.data.series[0].values[0],8);
  assert.equal((await readReference(snapshotId)).reference.projection.data.series[0].values[0],4);

  await openWorkspace(page,"Documents");
  await openReaderIndex(page,"Document index");
  const index=page.getByRole("navigation",{name:"Document index"});
  await index.getByRole("button",{name:"Manual",exact:true}).click();
  const topBranch=index.getByRole("button",{name:"Expand Top",exact:true});
  const expandedBranch=index.getByRole("button",{name:"Collapse Top",exact:true});
  await topBranch.or(expandedBranch).first().waitFor();
  if(await topBranch.isVisible())await topBranch.click();
  await index.getByRole("button",{name:"Nested results",exact:true}).click();
  for(const slot of await page.locator("[data-content-pin]:visible").all())await slot.scrollIntoViewIfNeeded();
  await page.getByRole("img",{name:"Live forecast",exact:true}).waitFor();
  await page.getByText("Forecast producer",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Run preview",exact:true}).waitFor();
  await button(page,"Document details").click();
  const markdownEditor=text(page,"Section Markdown");
  await markdownEditor.fill((await markdownEditor.inputValue())+"\n\nReviewed manually.");
  await button(page,"Save section").click();
  await page.getByText("Section saved",{exact:true}).waitFor();
  const manualSection=await mcp.call("get_document_section",{documentId:fixture.doc,id:section,revision:"6",bodyOffset:0});
  assert.match(manualSection.value,/Reviewed manually\./);
  console.log("PASS one Documents section renders graph, pinned prototype and register chart; live edits and snapshot history verified");

  const calculatorId=uid(),reactId=uid();
  const linkScript='const input=document.querySelector("input"),out=document.querySelector("output"); const fixture=await fetch("./fixture.json").then(r=>r.json()); const update=()=>{out.value=String(Number(input.value)*fixture.unitCost);}; input.addEventListener("input",update); update();';
  const reactCode='import React, {useState} from "react"; import {createRoot} from "react-dom/client"; function App(){ const [value,setValue]=useState<number>(0); return <button onClick={()=>setValue(value+1)}>Count {value}</button>; } createRoot(document.getElementById("root")!).render(<App/>);';
  const interactive=(id,title,manifest,files)=>({op:"put",id,title,summary:"",kind:"interactive",payload:{
    manifest,operations:files.map(([path,text])=>({op:"put",path,text}))
  }});
  const apps=await mcp.call("update_knowledge",{id:fixture.note,revision:"3",patch:{blockEdits:[
    interactive(calculatorId,"Cost simulator",{kind:"web-static",entry:"index.html"},[
      ["index.html",'<h1>Cost simulator guest</h1><label>Units <input type="number" value="2"></label><output></output><link rel="stylesheet" href="./style.css"><script type="module" src="./calc.js"></script>'],
      ["calc.js",linkScript],["style.css","body { font: 18px system-ui; }"],["fixture.json",JSON.stringify({unitCost:10,estimates:Array.from({length:340},(_,n)=>({sku:"SKU-"+n,region:"Office group "+(n%18),units:n+1}))})]
    ]),
    interactive(reactId,"Counter app",{kind:"web-module",entry:"main.tsx",dependencies:{react:"19.1.1","react-dom":"19.1.1"}},[["main.tsx",reactCode]])
  ]}});
  assert.equal(apps.revision,"4");
  const source=(id,revision,blockRevision,path)=>mcp.call("read_content_blocks",{id:fixture.note,revision,blockId:id,blockRevision,view:"source",path});
  const manifest=await source(calculatorId,"4","1");
  assert.deepEqual(manifest.source.items.map(file=>file.path),["calc.js","fixture.json","index.html","style.css"]);
  const selectedFile=await source(reactId,"4","1","main.tsx");
  assert.equal(selectedFile.source.text,reactCode);
  await openWorkspace(page,"Knowledge");
  await openReaderIndex(page,"Record index");
  await page.getByRole("navigation",{name:"Record index"}).getByRole("button",{name:"Mixed record",exact:true}).click();
  const card=(title)=>page.getByRole("region",{name:title,exact:true});
  const launch=async (title,revision="1")=>{
    for(const slot of await page.locator("[data-content-pin]:visible").all())await slot.scrollIntoViewIfNeeded();
    await page.waitForFunction(({title,revision})=>Array.from(document.querySelectorAll("section[data-block-revision]"))
      .some(section=>section.getAttribute("aria-label")===title&&section.getAttribute("data-block-revision")===revision),{title,revision});
    await card(title).getByRole("button",{name:"Run preview",exact:true}).click();
    await page.getByRole("dialog",{name:"Executable preview",exact:true}).waitFor();
  };
  const stop=async()=>{
    await button(page,"Close executable preview").click();
    await page.getByRole("dialog",{name:"Executable preview",exact:true}).waitFor({state:"hidden"});
  };
  const guest=async(code,accepted)=>{
    for(let i=0;i<80;i++){
      const result=await app.evaluate(async ({webContents},source)=>{
        const view=webContents.getAllWebContents().find(view=>view.getType()==="webview"&&view.getURL().startsWith("architect-prototype:"));
        return view?view.executeJavaScript(source).catch(()=>null):null;
      },code);
      if(accepted(result))return result;
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    throw Error("Executable guest result did not arrive");
  };
  assert.equal(await page.locator("webview").count(),0);
  await launch("Cost simulator");
  await guest('document.querySelector("output")?.value',value=>value==="20");
  const security=await guest('[typeof require,typeof process,typeof window.architect,location.protocol]',Array.isArray);
  assert.deepEqual(security,["undefined","undefined","undefined","architect-prototype:"]);
  assert.equal(await guest('(()=>{const input=document.querySelector("input"); input.value="7"; input.dispatchEvent(new Event("input")); return document.querySelector("output").value;})()',value=>value==="70"),"70");
  await stop();
  await launch("Counter app");
  await guest('document.querySelector("button")?.textContent',value=>value==="Count 0");
  assert.equal(await guest('(()=>{const button=document.querySelector("button"); if(button.textContent==="Count 0")button.click(); return button.textContent;})()',value=>value==="Count 1"),"Count 1");
  await stop();

  const broken=await mcp.call("update_knowledge",{id:fixture.note,revision:"4",patch:{blockEdits:[{
    op:"editSource",id:reactId,blockRevision:"1",operations:[{op:"patch",path:"main.tsx",expectedHash:selectedFile.source.hash,
      startByte:0,endByte:Buffer.byteLength(reactCode),text:"export const = ;"}]
  }]}});
  assert.equal(broken.revision,"5");
  await launch("Counter app","2");
  await page.getByRole("dialog",{name:"Executable preview"}).getByRole("alert").waitFor();
  await stop();
  const brokenFile=await source(reactId,"5","2","main.tsx");
  const repaired=await mcp.call("update_knowledge",{id:fixture.note,revision:"5",patch:{blockEdits:[{
    op:"editSource",id:reactId,blockRevision:"2",operations:[{op:"patch",path:"main.tsx",expectedHash:brokenFile.source.hash,
      startByte:0,endByte:Buffer.byteLength(brokenFile.source.text),text:reactCode.replace("Count {value}","Working {value}")}]
  }]}});
  assert.equal(repaired.revision,"6");
  await launch("Counter app","3");
  await guest('document.querySelector("button")?.textContent',value=>value==="Working 0");
  await stop();
  assert.equal((await source(reactId,"4","1","main.tsx")).source.text,reactCode);
  console.log("PASS explicit HTML simulator and React/TS execution, guest boundary, source patches, compile recovery and pinned source history");

  // Both workflows locate the same diagram passage through actual MCP calls.
  const baseline={calls:0,bytes:0},selected={calls:0,bytes:0};
  const measure=(path)=>async(name,args)=>{
    const value=await mcp.call(name,args);path.calls++;path.bytes+=Buffer.byteLength(JSON.stringify(value));return value;
  };
  const full=measure(baseline),narrow=measure(selected);
  const started=performance.now();
  await full("get_knowledge",{id:fixture.note,revision:"6",bodyOffset:0});
  const all=await full("read_content_blocks",{id:fixture.note,revision:"6",budgetBytes:10000});
  let found;
  for(const block of all.items){
    const pinned={id:fixture.note,revision:"6",blockId:block.id,blockRevision:block.revision};
    if(block.kind==="interactive"){
      const tree=await full("read_content_blocks",{...pinned,view:"source"});
      for(const file of tree.source.items){
        let offset=0;
        while(offset!==null){
          const window=await full("read_content_blocks",{...pinned,view:"source",path:file.path,sourceOffset:offset});
          offset=window.source.nextOffset;
        }
      }
    }else{
      const data=await full("read_content_blocks",{...pinned,view:"data"});
      if(block.kind==="diagram"&&data.items[0].payload.source.includes("[Finish]"))found=data.items[0].payload.source;
    }
  }
  baseline.ms=Math.round(performance.now()-started);
  const shortStart=performance.now();
  const match=await narrow("search_project",{query:"Finish",domains:["contentBlocks"]});
  const pointer=match.items.find(item=>item.blockId&&item.id===fixture.note);
  assert(pointer);
  const short=await narrow("read_content_blocks",{id:fixture.note,revision:pointer.revision,
    blockId:pointer.blockId,blockRevision:pointer.blockRevision,view:"source"});
  selected.ms=Math.round(performance.now()-shortStart);
  assert.equal(short.source.text,found);
  assert(baseline.bytes>selected.bytes);
  const task=await mcp.call("context_for_task",{id:fixture.work,query:"Finish",budgetBytes:10000});
  assert(JSON.stringify(task).includes(pointer.blockId));
  assert.equal((await mcp.call("read_content_blocks",{query:"Private compass"})).items.length,0);
  assert.equal((await mcp.raw("read_content_blocks",{id:fixture.hidden})).isError,true);
  const updated=await mcp.call("update_knowledge",{id:fixture.note,revision:"6",patch:{blockEdits:[
    {op:"replaceSource",id:pointer.blockId,blockRevision:pointer.blockRevision,oldText:"[Finish]",newText:"[Published]"}
  ]}});
  assert.equal(updated.revision,"7");
  const delta=await mcp.call("read_content_blocks",{id:fixture.note,revision:"7",sinceRevision:"6"});
  assert.deepEqual(delta.items.map(item=>[item.id,item.change]),[[pointer.blockId,"revised"]]);
  const chart=all.items.find(item=>item.kind==="chart");
  const chartData=await mcp.call("read_content_blocks",{id:fixture.note,revision:"7",blockId:chart.id,view:"data"});
  const one=await mcp.call("read_content_blocks",{id:fixture.note,revision:"7",blockId:chart.id,view:"data",
    seriesId:chartData.items[0].payload.data.series[0].id,rowOffset:1,rowLimit:1});
  assert.deepEqual(one.items[0].payload.data.series[0].values,[4]);
  console.log("PASS focused block discovery, task packet, exact diagram edit, one series values and revision delta");
  console.log("MCP MEASUREMENT "+JSON.stringify({task:"locate diagram source",baseline,selected}));

  await button(page,"Record actions").click();
  await page.getByRole("menuitem",{name:"Edit or view details",exact:true}).click();
  await button(page,"History").click();
  await page.getByRole("region",{name:"Revision history",exact:true}).getByRole("button",{name:/^Revision 6/}).click();
  await button(page,"Use as draft").click();
  await button(page,"Save").click();
  await page.getByText("Saved locally",{exact:true}).waitFor();
  const restoredDiagram=await source(pointer.blockId,"8","1");
  assert.match(restoredDiagram.source.text,/\[Finish\]/);
  const archived=await page.evaluate(({project,note})=>window.architect.call("note.archive",{projectId:project,id:note,revision:"8"}),fixture);
  assert.equal(archived.archived,true);
  assert.equal((await mcp.call("read_content_blocks",{query:"Finish"})).items.length,0);
  await page.evaluate(({project,note})=>window.architect.call("note.restore",{projectId:project,id:note,revision:"9"}),fixture);
  assert.equal((await mcp.call("read_content_blocks",{query:"Finish"})).items.length,1);
  await mcp.close();mcp=null;
  grant=await enable(false,false);
  mcp=openPrototypeMcp(join(binaries,"architect-mcp.exe"),grant.configPath);
  await mcp.start();
  await mcp.call("project_overview",{});
  await mcp.denied("update_document_section",{documentId:fixture.doc,id:section,revision:"4",blockEdits:[block]});
  await mcp.denied("read_content_blocks",{documentId:uid(),id:section});
  for(const id of [graphId,prototypeId,chartId,snapshotId]){
    const hidden=await readReference(id);
    assert.deepEqual(hidden.reference,{status:"unavailable"});
    assert.equal(hidden.payload,undefined);
  }
  await mcp.close();mcp=null;

  const remote=await enable(false,true,"remote");
  assert.equal(remote.mode,"remote");
  mcp=openPrototypeMcp(join(binaries,"architect-mcp.exe"),remote.configPath);
  await mcp.start();
  await mcp.call("project_overview",{});
  const remoteBlocks=await mcp.call("read_content_blocks",{documentId:fixture.doc,query:"Live forecast"});
  assert.equal(remoteBlocks.items[0].id,chartId);
  await mcp.denied("update_document_section",{documentId:fixture.doc,id:section,revision:"6",blockEdits:[block]});
  await mcp.close();mcp=null;
  await page.evaluate(()=>window.architect.mcpDisable("remote"));
  console.log("PASS separately scoped Remote broker routes block reads and enforces document read-only sharing");

  await app.close();app=null;
  page=await start();
  await openWorkspace(page,"Knowledge");
  await openReaderIndex(page,"Record index");
  await page.getByRole("navigation",{name:"Record index"}).getByRole("button",{name:"Mixed record",exact:true}).click();
  await page.getByRole("table",{name:"Measures",exact:true}).getByText("002",{exact:true}).waitFor();
  console.log("PASS compiled Electron table, offline Mermaid, pie chart, SVG and managed raster; restart and real stdio MCP grants, edits and history");

  await app.close();app=null;
  const db=new coreClient.CoreClient(join(binaries,"architect-core.exe"),join(paths.data,"architect.sqlite"));
  core=db;
  const bundle=join(temp,"fixture.architect"),backup=join(temp,"workspace.sqlite"),restored=join(temp,"restored.sqlite");
  const markdown=join(temp,"fixture.md");
  // The removed anchor remains available in historical native revisions.
  await db.call("document.export",{projectId:fixture.project,documentId:fixture.doc,path:markdown});
  assert.match(await readFile(markdown,"utf8"),/Nested results/);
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
      const retained=await instance.call("note.blocks.read",{projectId:fixture.project,id:fixture.note,revision:"4",
        blockId:calculatorId,blockRevision:"1",view:"source",path:"fixture.json"});
      assert.equal(JSON.parse(retained.source.text).unitCost,10);
    }
  }finally{for(const instance of [imported,restoredClient]){if(instance.child){const closed=once(instance.child,"close");instance.stop();await closed;}}}
  console.log("PASS native project export/import and workspace backup/restore preserve exact block revisions");
}catch(error){
  console.error(error);
  throw error;
}finally{
  if(mcp)await mcp.close();
  if(app){
    const killer=setTimeout(()=>app.process().kill(),4000);
    try{await app.close();}finally{clearTimeout(killer);}
  }
  if(core?.child){const closed=once(core.child,"close");core.stop();await closed;}
  await rm(temp,{recursive:true,force:true,maxRetries:3});
}
