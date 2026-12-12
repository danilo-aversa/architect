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
