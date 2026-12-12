// Real Electron offscreen Lab smoke. No database or project credentials.
const {app}=require("electron");
// Production retains its main window. The standalone smoke must not quit
// when the first temporary offscreen capture window closes.
app.on("window-all-closed",()=>{});
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {mkdirSync,writeFileSync}=require("node:fs");
const {join}=require("node:path");
const {VisualLab}=require("../apps/desktop/ux-lab.cjs");
const projectId=randomUUID(),id=randomUUID(),screen="Main";
const rect={x:0,y:0,width:1,height:1};
let record={revision:"1",archived:false,model:{ui:{subtype:"Prototype",key:"prototype.lab-native",frames:[{name:screen,width:800,height:500,background:"",compositionVersion:1}],nodes:[{id:randomUUID(),kind:"Button",label:"Lab native button",value:"",variant:"primary",state:"Default",screen,rect,componentKey:"component.button",componentRevision:"1"}],initialScreen:screen}}};
async function verifyCancelledReads(args){
 for(const method of ["architecture.ui.quality_rules","architecture.get","architecture.revision"]){
  const entered=Promise.withResolvers(),reply=Promise.withResolvers();
  const core={async call(name){
   if(method==="architecture.revision"&&name==="architecture.get")return {...record,revision:"2"};
   assert.equal(name,method);
   entered.resolve();
   return reply.promise;
  }};
  const lab=new VisualLab({core,projectId,architectureShared:true,architectureWrite:false,isActive:()=>true});
  try{
   const pending=method==="architecture.ui.quality_rules"
    ?lab.call("ui.capture",{scenario:"knowledge",quality:true,theme:args.theme,viewport:args.viewport})
    :lab.capturePrototype(args);
   await Promise.race([entered.promise,pending.then(()=>assert.fail("Expected a pending Core read"))]);
   await lab.call("ui.cancel",{});
   reply.resolve(method==="architecture.ui.quality_rules"?{rules:[]}:record);
   await assert.rejects(pending,/cancelled/i);
   await new Promise(resolve=>setImmediate(resolve));
   assert.deepEqual((await lab.call("ui.list",{})).captures,[]);
   assert.equal(lab.window,null);
  }finally{lab.dispose();}
 }
 console.log("UCS_LAB_CANCEL_READS PASS rules, current record and historical revision");
}
app.whenReady().then(async()=>{
 const lab=new VisualLab({core:{call:async(method,args)=>{assert.equal(method,"architecture.get");assert.equal(args.projectId,projectId);assert.equal(args.id,id);return record;}},projectId,architectureShared:true,architectureWrite:false,isActive:()=>true});
 try{
  const args={id,revision:"1",screen,theme:"light",viewport:"1320x850"};
  await verifyCancelledReads(args);
  const result=await lab.capturePrototype(args);
  assert.deepEqual(result.imageSize,{width:1320,height:850});
  const inspection=await lab.call("ui.inspect",{id:result.id});assert.equal(inspection.coverage.controls,1);assert.equal(inspection.viewport.width,1320);
  const same=await lab.call("ui.compare",{id:result.id,baselineId:result.id});assert.equal(same.exactChangedPixels,0);assert.equal(same.maxDelta,0);
  console.log("UCS_LAB_FIRST_CAPTURE PASS",JSON.stringify(result));
  const implementation=await lab.capture({scenario:"ui-ux",theme:"light",viewport:"1320x850"});
  const comparison=await lab.call("ui.compare",{id:result.id,baselineId:implementation.id});assert.equal(comparison.comparison,"prototype-to-implementation");assert.ok(comparison.exactChangedPixels>0);assert.ok(comparison.exactChangedPixels>=comparison.changedPixels);
  // Acquire exact canonical source from the visible real route, then load it
  // as a saved composition into the same Electron Lab. No hand reconstruction.
  const sourceInspection=await lab.call("ui.inspect",{id:implementation.id});
  const source=sourceInspection.compositionSource;
  assert.ok(source?.nodes.some(n=>n.componentKey==="component.architect-shell"));
  assert.ok(source.nodes.some(n=>n.componentKey==="component.native-component-preview"&&n.value==="component.button"));
  record={revision:"1",archived:false,model:{ui:{subtype:"Prototype",key:"prototype.lab-native",frames:[source.frame],nodes:source.nodes,initialScreen:source.frame.name}}};
  const sourcePreview=await lab.capturePrototype({...args,screen:source.frame.name});
  const parity=await lab.call("ui.compare",{id:sourcePreview.id,baselineId:implementation.id});
  assert.equal(parity.comparison,"prototype-to-implementation");
  assert.ok(parity.exactRatio<0.001,"Unexpected visual difference: "+JSON.stringify(parity));
  console.log("UCS_LAB_ACQUIRED_SOURCE PASS",JSON.stringify(parity));
  const chronology=await lab.capture({scenario:"chronology",theme:"light",viewport:"1320x850"});
  const chronologySource=(await lab.call("ui.inspect",{id:chronology.id})).compositionSource;
  assert.ok(chronologySource?.nodes.some(n=>n.componentKey==="component.architect-shell"&&n.nativeTitle==="timeline"));
  assert.ok(chronologySource.nodes.some(n=>n.componentKey==="component.checkbox"&&n.actionLabel==="chronology:archive"));
  assert.ok(chronologySource.nodes.some(n=>n.componentKey==="component.text"&&n.label.includes("Fixture decision")));
  record={revision:"1",archived:false,model:{ui:{subtype:"Prototype",key:"prototype.lab-native",frames:[chronologySource.frame],nodes:chronologySource.nodes,initialScreen:chronologySource.frame.name}}};
  const chronologyPreview=await lab.capturePrototype({...args,screen:chronologySource.frame.name});
  const chronologyParity=await lab.call("ui.compare",{id:chronologyPreview.id,baselineId:chronology.id});
  assert.equal(chronologyParity.comparison,"prototype-to-implementation");
  assert.ok(chronologyParity.exactRatio<0.001,"Unexpected Chronology visual difference: "+JSON.stringify(chronologyParity));
  console.log("UCS_LAB_CHRONOLOGY_SOURCE PASS",JSON.stringify(chronologyParity));
  // Study 01 replacement must come from the three actual native route
  // states, not visual reconstruction or the old spatial reference.
  const studySources={Button:source},studyParity={Button:parity};
  for(const [name,scenario] of [["Catalogue","ui-ux-catalogue"],["Table","ui-ux-data-table"]]){
   const actual=await lab.capture({scenario,theme:"light",viewport:"1320x850"});
   const acquired=(await lab.call("ui.inspect",{id:actual.id})).compositionSource;
   assert.ok(acquired?.nodes.some(n=>n.componentKey==="component.architect-shell"));
   if(name==="Table")assert.ok(acquired.nodes.some(n=>n.componentKey==="component.native-component-preview"&&n.value==="component.data-table"));
   else {assert.ok(acquired.nodes.some(n=>n.actionLabel==="query"));assert.ok(!acquired.nodes.some(n=>n.actionLabel==="catalogue:design"));}
   record={revision:"1",archived:false,model:{ui:{subtype:"Prototype",key:"prototype.lab-native",frames:[acquired.frame],nodes:acquired.nodes,initialScreen:acquired.frame.name}}};
   const preview=await lab.capturePrototype({...args,screen:acquired.frame.name});
   const comparison=await lab.call("ui.compare",{id:preview.id,baselineId:actual.id});
   assert.ok(comparison.exactRatio<0.001,"Unexpected Study 01 visual difference: "+JSON.stringify(comparison));
   studySources[name]=acquired;studyParity[name]=comparison;
   console.log("UCS_LAB_STUDY01_"+name.toUpperCase()+" PASS",JSON.stringify(comparison));
  }
  // Combine the acquired sources into one revisioned Studio document.
  // Local instance IDs must be unique across screens; preserve their original
  // source identity and baseline so future source sync remains possible.
  const studyDocument={initialScreen:"Catalogue",frames:[],nodes:[]};
  for(const name of ["Catalogue","Button","Table"]){
   const acquired=studySources[name],ids=new Map(acquired.nodes.map(node=>[node.id,randomUUID()]));
   const frame={...acquired.frame,name};
   const nodes=acquired.nodes.map(node=>({...node,id:ids.get(node.id),screen:name,...(node.parentId?{parentId:ids.get(node.parentId)}:{}),targetScreen:node.targetScreen===acquired.frame.name?name:node.targetScreen}));
   const baseline=JSON.stringify({...acquired,frame,nodes});
   studyDocument.frames.push({...frame,sourceLink:{sourceName:acquired.frame.name,baseline,origins:[...ids].map(([source,local])=>({source,local}))}});
   studyDocument.nodes.push(...nodes);
  }
  assert.equal(new Set(studyDocument.nodes.map(n=>n.id)).size,studyDocument.nodes.length);
  record={revision:"1",archived:false,model:{ui:{subtype:"Prototype",key:"prototype.lab-native",...studyDocument}}};
  for(const name of ["Catalogue","Button","Table"]){
   const preview=await lab.capturePrototype({...args,screen:name});
   const comparison=await lab.call("ui.compare",{id:preview.id,baselineId:studyParity[name].baselineId});
   assert.equal(comparison.exactChangedPixels,0,"Combined study is not exact: "+name+" "+JSON.stringify(comparison));
   console.log("UCS_LAB_STUDY01_COMBINED_"+name.toUpperCase()+" PASS",JSON.stringify(comparison));
  }
  // The exported fixture contains only synthetic data. Machine-readable log
  // chunks support migration without copying or reconstructing the elements.
  const serialized=JSON.stringify(studyDocument);
  for(let offset=0;offset<serialized.length;offset+=1800)console.log("UCS_STUDY01_SOURCE_CHUNK",JSON.stringify({offset,total:serialized.length,data:serialized.slice(offset,offset+1800)}));
  const png=await lab.call("ui.screenshot",{id:result.id});mkdirSync("artifacts/ucs-lab",{recursive:true});writeFileSync(join("artifacts/ucs-lab","canonical.png"),Buffer.from(png.imageBase64,"base64"));
  writeFileSync(join("artifacts/ucs-lab","diagnostics.json"),JSON.stringify({result,inspection,comparison,parity,chronologyParity},null,2));
  writeFileSync(join("artifacts/ucs-lab","acquired-composition.json"),JSON.stringify(source,null,2));
  writeFileSync(join("artifacts/ucs-lab","study01-acquired.json"),JSON.stringify({sources:studySources,parity:studyParity},null,2));
  writeFileSync(join("artifacts/ucs-lab","study01-combined.json"),JSON.stringify(studyDocument,null,2));
  console.log("UCS_LAB_NATIVE PASS",JSON.stringify({result,comparison,controls:inspection.coverage.controls}));
 }finally{lab.dispose();}
}).then(()=>app.exit(0),error=>{console.error(error);app.exit(1);});
setTimeout(()=>{console.error("UCS Lab smoke timeout");app.exit(1);},150000).unref();
