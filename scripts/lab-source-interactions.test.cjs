const {test}=require("node:test");
const assert=require("node:assert/strict");
const {previewOptions,runSteps,readScenarios}=require("../apps/desktop/lab-source-interactions.cjs");
test("resolve named profiles and reject disallowed combinations without changing the saved catalogue",()=>{
 const {readCatalogue,resolveScenario}=require("../apps/desktop/lab-source-interactions.cjs");
 const cat=readCatalogue(Buffer.from(JSON.stringify({version:1,dimensions:{
  screen:{values:["home","tasks"],default:"home"},data:{values:["normal","dense"],default:"normal"}
 },combinations:[{screen:["home"],data:["normal"]},{screen:["tasks"]}],scenarios:[{id:"tasks",label:"Tasks",description:"Task list",parameters:{screen:"tasks"}}]})));
 assert.deepEqual(resolveScenario(cat,{scenario:"tasks",parameters:{data:"dense"}}).resolved,{data:"dense",screen:"tasks"});
 assert.equal(cat.scenarios[0].parameters.data,"normal");
 for(const a of [{scenario:"unknown"},{parameters:{data:"dense"}},{parameters:{screen:"other"}},{parameters:{constructor:"x"}}])assert.throws(()=>resolveScenario(cat,a),/Unsupported/);
 assert.deepEqual(resolveScenario(readCatalogue(),{parameters:{mode:"old"}}).resolved,{mode:"old"});
});
test("state identity is deterministic, independent of parameter order and element inspection",()=>{
 const a=previewOptions({parameters:{screen:"overview",scenario:"normal"},steps:[{action:"press",key:"Tab"}]});
 const b=previewOptions({parameters:{scenario:"normal",screen:"overview"},steps:[{action:"press",key:"Tab"}],element:{anchor:"title"}});
 assert.equal(a.state,b.state);assert.notEqual(a.state,previewOptions({parameters:{screen:"overview",scenario:"blocked"}}).state);assert.equal(previewOptions({}).state,null);
});
test("reject arbitrary scripts, unbounded recipes and invalid targets",()=>{
 for(const a of [{steps:[{action:"execute",script:"x"}]},{steps:[{action:"click",anchor:""}]},{steps:[{action:"press",key:"F12"}]},{parameters:{"../path":"x"}},{steps:Array.from({length:25},()=>({action:"press",key:"Tab"}))},{steps:[{action:"fill",anchor:"a",text:"x".repeat(513)}]}])assert.throws(()=>previewOptions(a));
});
test("ambiguous targets fail closed without dispatching input",async()=>{
 const calls=[];const result=await runSteps([{action:"click",anchor:"same"}],async()=>({status:"ambiguous",matches:2}),async(...args)=>calls.push(args),()=>{});
 assert.equal(result[0].outcome,"error");assert.equal(calls.length,0);
});
test("real dispatcher contract uses a matched anchor and verifies text",async()=>{
 const calls=[];const steps=previewOptions({steps:[{action:"click",anchor:"a"},{action:"assertText",anchor:"b",text:"Ready"}]}).steps;
 const result=await runSteps(steps,async()=>({status:"found",visible:true,hit:true,disabled:false,text:"Ready",point:{x:12,y:14}}),async(...args)=>calls.push(args),()=>{});
 assert.equal(result.length,2);assert.ok(result.every(v=>v.outcome==="pass"));assert.equal(calls.length,2);assert.equal(calls[0][1].type,"mousePressed");
});

test("named scenarios are optional, bounded and unique",()=>{
 assert.deepEqual(readScenarios(undefined),[]);
 const scenario={id:"empty",label:"Empty",parameters:{scenario:"empty",screen:"overview"}};
 assert.deepEqual(readScenarios(Buffer.from(JSON.stringify({scenarios:[scenario]}))),[scenario]);
 assert.throws(()=>readScenarios(Buffer.from(JSON.stringify({scenarios:[scenario,scenario]}))));
 assert.throws(()=>readScenarios(Buffer.from(JSON.stringify({scenarios:[{...scenario,parameters:{"../path":"x"}}]}))));
});

test("recipe validation bounds deadlines, checkpoint count, paging and input",()=>{
 const steps=[{action:"doubleClick",anchor:"item"},{action:"hover",anchor:"help"},{action:"scroll",anchor:"list",deltaY:-240},{action:"waitFor",anchor:"dialog",condition:"hidden",timeoutMs:100}];
 assert.deepEqual(previewOptions({steps,checkpoints:[1,3]}).steps,steps);
 for(const a of [{steps,checkpoints:[0]},{steps,checkpoints:[1,2,3,4]},{steps:[{...steps[3],timeoutMs:9000}]},{steps:[{...steps[2],deltaY:5000}]},{discover:{limit:41}}])assert.throws(()=>previewOptions(a));
});

test("a sensitive control stops the recipe and returns bounded state without the input",async()=>{
 const results=await runSteps([{action:"fill",anchor:"field",text:"private"},{action:"press",key:"Enter"}],
  async()=>({status:"found",visible:true,editable:true,sensitive:true,text:"private"}),async()=>assert.fail("input dispatched"),()=>{});
 assert.equal(results.length,1);assert.equal(results[0].index,1);assert.equal(results[0].outcome,"error");
 assert.equal(results[0].observed.visible,true);assert.ok(!JSON.stringify(results).includes("private"));
});

const {routeDiscovery}=require("../apps/desktop/prototype-routes.cjs");
function suggest(value,extra={}){
 const bytes=Buffer.from(JSON.stringify(value,null,2).replaceAll("\n","\r\n"));
 const file={bytes,hash:"observed"};
 const source={raw:new Map([["architect-preview.json",file]]),manifest:{entry:"index.html"},
  catalogue:require("../apps/desktop/lab-source-interactions.cjs").readCatalogue(bytes)};
 const observed={links:["#/archive","#/notes","#/today"],truncated:false,...extra.observed};
 const result=routeDiscovery(source,{id:"design",revision:"7"},observed,{offset:0,limit:10,...extra.page},
  {status:extra.status??"settled"},extra.launch);
 return {...result,bytes};
}
test("suggestions preserve UTF-8 bytes, unrelated fields and catalogue formatting across page reductions",()=>{
 const value={header:{scenarios:["nested"]},scenarios:[{id:"old",label:'Été ["] 🐚',parameters:{acquiredHash:"#/archive"}}],extra:[33]};
 const {page,update,bytes}=suggest(value);
 assert.deepEqual(page.items.map(v=>v.label),["#/notes","#/today"]);
 assert.equal(page.edit.id,"design");assert.equal(page.edit.revision,"7");
 const insert=()=>{
  const [op]=page.edit.operations;
  assert.equal(op.op,"patch");assert.equal(op.path,"architect-preview.json");
  assert.equal(op.expectedHash,"observed");assert.equal(op.startByte,op.endByte);
  assert.ok(op.text.startsWith(",\r\n"));
  return JSON.parse(Buffer.concat([bytes.subarray(0,op.startByte),Buffer.from(op.text),bytes.subarray(op.endByte)]));
 };
 assert.deepEqual(insert(),{...value,scenarios:value.scenarios.concat(page.items)});
 page.items.pop();update();
 assert.deepEqual(insert(),{...value,scenarios:value.scenarios.concat(page.items)});
 assert.equal(page.nextOffset,1);
 assert.equal(suggest(value,{page:{offset:1}}).page.items[0].label,"#/today");
 const launch={acquiredPage:"other.html",acquiredQuery:"lang=en"};
 const other=suggest(value,{launch}).page;
 assert.deepEqual(other.items[0].parameters,{...launch,acquiredHash:"#/archive"});
 assert.notEqual(other.items[1].id,page.items[0].id);
});
test("route labels distinguish pages and locale queries in the same scenario selector",()=>{
 const value={scenarios:[]},hash="#/sales";
 const route=launch=>suggest(value,{launch,observed:{links:[hash]}}).page.items[0];
 const fr=route({acquiredPage:"summary.html",acquiredQuery:"lang=fr"});
 const it=route({acquiredPage:"summary.html",acquiredQuery:"lang=it"});
 assert.equal(fr.label,"summary.html?lang=fr#/sales");
 assert.equal(it.label,"summary.html?lang=it#/sales");
 assert.equal(route({acquiredPage:"orders.html"}).label,"orders.html#/sales");
 assert.equal(route({acquiredQuery:"lang=it"}).label,"?lang=it#/sales");
 assert.equal(route({}).label,hash);
 assert.notEqual(fr.id,it.id);
 const long={acquiredPage:"a".repeat(99)+"🚚.html"};
 const first=route({...long,acquiredQuery:"lang=fr"}),second=route({...long,acquiredQuery:"lang=it"});
 assert.ok(Buffer.byteLength(first.label)<=120);
 assert.ok(first.label.isWellFormed());
 assert.ok(!first.label.includes("\uFFFD"));
 assert.notEqual(first.label,second.label);
 assert.equal(first.parameters.acquiredPage,long.acquiredPage);
 assert.equal(first.parameters.acquiredHash,hash);
});
test("query links replace previous parameters while equivalent fragments share a single scenario",()=>{
 const launch={acquiredPage:"reports.html",acquiredQuery:"lang=it"};
 const value={scenarios:[{id:"personal",label:"Favourite",parameters:{...launch,acquiredHash:"#/archive"}}]};
 const observed={links:["#/archive","#/today","?lang=it#/today","?view=history","?lang=fr&view=history#/today"]};
 const {page}=suggest(value,{launch,observed});
 assert.deepEqual(page.items.map(v=>v.label),["reports.html?lang=it#/today","reports.html?view=history","reports.html?lang=fr&view=history#/today"]);
 assert.deepEqual(page.items[1].parameters,{acquiredPage:"reports.html",acquiredQuery:"view=history"});
 assert.deepEqual(page.items[2].parameters,{acquiredPage:"reports.html",acquiredQuery:"lang=fr&view=history",acquiredHash:"#/today"});
 const repeated=suggest({scenarios:value.scenarios.concat(page.items)},{launch,observed});
 assert.equal(repeated.page.total,0);assert.equal(repeated.page.edit,undefined);
});
test("scenario discovery respects a full catalogue, custom dimensions and unstable captures",()=>{
 const scenarios=Array.from({length:64},(_,i)=>({id:String(i),label:"Old",parameters:{}}));
 for(const {page} of [suggest({scenarios}),suggest({scenarios:[],dimensions:{}}),
  suggest({scenarios:[]},{status:"unstable"}),suggest({scenarios:[]},{observed:{error:true}}),
  suggest({scenarios:[],extra:"x".repeat(65460)})]){
  assert.equal(page.edit,undefined);assert.ok(page.reason);
 }
 const {page}=suggest({scenarios:scenarios.slice(1)});
 assert.equal(page.items.length,1);assert.equal(page.nextOffset,1);
 assert.equal(page.total,3);assert.ok(page.edit);
 assert.deepEqual(previewOptions({discover:{routes:true}}).discover,{routes:true,offset:0,limit:12});
 assert.throws(()=>previewOptions({discover:{routes:"all"}}));
});
