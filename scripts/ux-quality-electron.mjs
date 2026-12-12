// Background-only desktop acceptance against the real Core, Electron and stdio MCP.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {mkdir,mkdtemp,rm} from "node:fs/promises";
import {join,resolve} from "node:path";
import {createInterface} from "node:readline";
import {_electron as electron} from "playwright";
import storage from "../apps/desktop/storage.cjs";
import desktop from "./desktop-test.cjs";

const packaged=process.env.ARCHITECT_SMOKE_APP_DIR;
const executablePath=packaged?join(resolve(packaged),"Architect.exe"):process.env.ARCHITECT_ELECTRON;
const parent=resolve(process.env.RUNNER_TEMP||"build");
await mkdir(parent,{recursive:true});
const isolated=await mkdtemp(join(parent,"architect-ui-quality-"));
const locator=join(isolated,"Architect.storage.json");
storage.saveConfig(locator,storage.ensureDirs(storage.defaults(join(isolated,"Storage"))),{create:true});
const clients=[];
let app;

async function connect(status){
 const child=spawn(status.bridge,["--config",status.configPath],{windowsHide:true,stdio:["pipe","pipe","pipe"]});
 const pending=new Map();let sequence=0;
 const closed=new Promise(resolve=>child.once("close",resolve));
 createInterface({input:child.stdout}).on("line",line=>{
  const message=JSON.parse(line);
  pending.get(message.id)?.(message);
 });
 function request(method,params){
  return new Promise((resolve,reject)=>{
   const id=++sequence,timeout=setTimeout(()=>{pending.delete(id);reject(Error("MCP timeout: "+method));},26000);
   pending.set(id,message=>{clearTimeout(timeout);pending.delete(id);resolve(message);});
   child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");
  });
 }
 clients.push(async()=>{child.stdin.end();child.kill();await closed;});
 const init=await request("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"ui-quality-acceptance",version:"1"}});
 assert.ok(init.result,JSON.stringify(init.error));
 child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
 return {
  list:()=>request("tools/list",{}),
  async call(name,args,options={}){
   const response=await request("tools/call",{name,arguments:args});
   assert.ok(response.result,JSON.stringify(response.error));
   const {isError,content}=response.result;
   if(options.deny){assert.equal(isError,true);return;}
   assert.equal(!!isError,false,content[0]?.text);
   if(name==="ui_inspect"&&args.budgetBytes)assert.ok(Buffer.byteLength(JSON.stringify(response.result))<=args.budgetBytes,"MCP evidence exceeded its budget");
   if(options.image)assert.equal(content[1]?.type,"image");
   return JSON.parse(content[0].text);
  },
 };
}

try{
 app=await electron.launch({...(executablePath?{executablePath}:{}),args:packaged?[]:[resolve(".")],
  timeout:30000,env:desktop.desktopTestEnvironment({locator})});
 const page=await app.firstWindow();
 await page.getByText("Online",{exact:true}).waitFor({timeout:30000});
 const project=await page.evaluate(()=>window.architect.call("project.create",{name:"Quality fixture A"}));
 const other=await page.evaluate(()=>window.architect.call("project.create",{name:"Quality fixture B"}));
 const enable=(id,shared=true)=>page.evaluate(async({id,shared})=>{
  await window.architect.mcpSelectProject(id);
  return window.architect.mcpEnable(id,false,{architectureShared:shared,architectureWrite:shared,uiLab:true},"local");
 },{id,shared});
 const status=await enable(project.id);
 assert.equal(status.uiLab,true);
 const author=await connect(status),reviewer=await connect(status);
 const listed=(await reviewer.list()).result.tools;
 assert.ok(listed.find(t=>t.name==="ui_capture").inputSchema.properties.quality);
 assert.ok(listed.find(t=>t.name==="ui_inspect").inputSchema.properties.budgetBytes);
 const create=(id,name,ui,options)=>author.call("create_architecture_entity",{
  id,kind:"UI pattern",name,description:"A standalone acceptance fixture",status:"Implemented",model:{ui:{provenance:"Declared",...ui}},
 },options);

 const design=randomUUID(),ruleId=randomUUID(),node=randomUUID();
 const frame="Quality fixture";
 function prototype(label){
  return {subtype:"Prototype",key:"prototype.quality.fixture",provenance:"Declared",
   initialScreen:frame,frames:[{name:frame,width:850,height:580,background:"#15181e"}],
   nodes:[{id:node,kind:"Button",screen:frame,label,value:"",variant:"primary",state:"Default",rect:{x:120,y:120,width:180,height:44}}]};
 }
 const initial=await create(design,"Quality test screen",prototype("Rename"));
 assert.equal(initial.revision,"1");
 const assertion={kind:"exists",target:{role:"button",name:"Save draft"}};
 const rule={subtype:"Guideline",key:"guideline.quality.required-save",qualityRule:{version:1,severity:"error",scope:{designKey:"prototype.quality.fixture",screen:frame},assertion}};
 const saved=await create(ruleId,"Required Save draft control",rule);
 assert.equal(saved.revision,"1");
 const invalid={...rule,key:"guideline.quality.invalid",qualityRule:{...rule.qualityRule,assertion:{...assertion,script:"alert(1)"}}};
 await create(randomUUID(),"Rejected field",invalid,{deny:true});

 const capture=(revision,theme="dark")=>reviewer.call("ui_capture_prototype",{id:design,revision,screen:frame,theme,viewport:"850x580",quality:true});
 const summary=id=>reviewer.call("ui_inspect",{id,view:"summary",budgetBytes:1024});
 const before=await capture("1");
 const failed=await summary(before.id);
 assert.equal(failed.context.projectId,project.id);
 assert.equal(failed.ruleCount,1);
 const full=await reviewer.call("ui_inspect",{id:before.id,view:"summary"});
 assert.deepEqual(failed.summary,full.summary);
 assert.equal(failed.ruleSnapshot,full.ruleSnapshot);
 assert.deepEqual(failed.coverage.authored,full.coverage.authored);
 assert.equal(failed.summary.fail,1,"Only the missing action should fail on the saved presentation");
 const filtered=await reviewer.call("ui_inspect",{id:before.id,view:"findings",rule:ruleId,budgetBytes:1024});
 assert.equal(filtered.items[0].outcome,"fail");
 const group=await reviewer.call("ui_inspect",{id:before.id,view:"findings",group:filtered.items[0].key,budgetBytes:1024});
 assert.equal(group.items[0].observed,0);
 assert.deepEqual(group.items[0].target,assertion.target);
 assert.equal(group.items[0].expected.min,1);
 assert.equal(group.items[0].screenshotId,before.id);
 await reviewer.call("ui_screenshot",{id:before.id},{image:true});
 const pinned=await author.call("ui_attach_capture",{id:design,revision:"1",captureId:before.id});
 assert.equal(pinned.revision,"2");
 const readback=await author.call("get_architecture_entity",{id:design,revision:"2",field:"model",bodyOffset:0});
 assert.ok(JSON.stringify(readback).includes(before.sha256));
 const corrected=await author.call("update_architecture_entity",{id:design,revision:"2",
  patch:{model:{ui:{...prototype("Save draft"),assets:[{hash:before.sha256,caption:"Fixture",markers:[]}]}}}});
 assert.equal(corrected.revision,"3");
 const after=await capture("3");
 const verified=await summary(after.id);
 assert.equal(verified.summary.pass,1);
 assert.equal(verified.summary.fail,0,"Obscured host controls are outside the saved presentation");
 assert.equal((await reviewer.call("ui_inspect",{id:after.id,view:"findings",rule:ruleId})).total,0);
 const pinnedOptions={id:design,revision:"2",assetHash:before.sha256};
 const comparison=await reviewer.call("ui_compare",{id:after.id,baseline:pinnedOptions,includeDiff:true},{image:true});
 assert.equal(comparison.status,"compared");
 assert.ok(comparison.changedPixels>0);
 assert.deepEqual(comparison.baseline.revision,"2");
 assert.ok(comparison.changedBounds.width>0);
 const light=await capture("3","light");
 assert.equal((await reviewer.call("ui_compare",{id:light.id,baseline:pinnedOptions,includeDiff:true})).status,"incomparable");
 const masked=await reviewer.call("ui_compare",{id:after.id,baseline:pinnedOptions,region:comparison.changedBounds,
  masks:[{rect:comparison.changedBounds,reason:"The fixture label is intentionally dynamic"}]});
 assert.equal(masked.status,"incomparable");
 const imageRef=randomUUID();
 await create(imageRef,"Image-only evidence",{subtype:"Prototype",key:"prototype.quality.image-only",
  assets:[{hash:before.sha256,caption:"Observed PNG",markers:[]}]});
 const unsupported=await reviewer.call("ui_capture_prototype",{id:imageRef,revision:"1",screen:"Main",theme:"dark",viewport:"850x580",quality:true});
 assert.equal(unsupported.status,"unsupported");
 const legacy=await reviewer.call("ui_compare",{id:after.id,baseline:{...pinnedOptions,revision:"3"}});
 assert.equal(legacy.status,"incomparable");
 const crop=await reviewer.call("ui_compare",{id:after.id,baseline:pinnedOptions,region:comparison.changedBounds,includeDiff:true},{image:true});
 assert.equal(crop.changedPixels,comparison.changedPixels);
 assert.ok(crop.comparedPixels<comparison.comparedPixels);
 const older=await summary(before.id);
 assert.equal(older.ruleSnapshot,failed.ruleSnapshot);

 const rule2=await author.call("update_architecture_entity",{id:ruleId,revision:"1",patch:{model:{ui:{...rule,provenance:"Declared",qualityRule:{
  ...rule.qualityRule,assertion:{...assertion,target:{role:"button",name:"Never observed"}},
  exception:{scope:{theme:"dark"},reason:"The dark fixture uses a different explicit control"},
 }}}}});
 assert.equal(rule2.revision,"2");
 await author.call("update_architecture_entity",{id:ruleId,revision:"1",patch:{name:"Stale edit"}},{deny:true});
 const waived=await capture("3");
 const waivedSummary=await summary(waived.id);
 assert.equal(waivedSummary.summary.notApplicable,1);
 assert.notEqual(waivedSummary.ruleSnapshot,failed.ruleSnapshot);
 assert.equal((await reviewer.call("ui_inspect",{id:waived.id,view:"rules"})).items[0].revision,"2");
 assert.equal((await reviewer.call("ui_inspect",{id:before.id,view:"rules"})).items[0].revision,"1");

 const tokenId=randomUUID(),tokenRuleId=randomUUID(),tokenKey="token.quality.fixture-width";
 const token={subtype:"Foundation token",key:tokenKey,provenance:"Declared",
  token:{category:"Spacing",name:"Fixture control width",unit:"px",dark:"180",light:"160"}};
 await create(tokenId,"Fixture control width",token);
 await create(tokenRuleId,"Width follows the project token",{subtype:"Guideline",key:"guideline.quality.token-width",
  qualityRule:{version:1,severity:"error",scope:{designKey:"prototype.quality.fixture",screen:frame},
   assertion:{kind:"property",target:{role:"button",name:"Save draft"},property:"width",tokenKey}}});
 const tokenGood=await capture("3");
 assert.equal((await summary(tokenGood.id)).summary.pass,1);
 const tokenBad=await capture("3","light");
 const tokenFinding=await reviewer.call("ui_inspect",{id:tokenBad.id,view:"findings",rule:tokenRuleId});
 const tokenEvidence=await reviewer.call("ui_inspect",{id:tokenBad.id,view:"findings",group:tokenFinding.items[0].key});
 assert.equal(tokenEvidence.items[0].observed,180);
 assert.equal(tokenEvidence.items[0].expected.value,"160");
 assert.equal(tokenEvidence.items[0].expected.id,tokenId);
 await author.call("update_architecture_entity",{id:tokenId,revision:"1",patch:{model:{ui:{...token,token:{...token.token,light:"180"}}}}});
 const tokenFixed=await capture("3","light");
 const tokenSnapshot=await reviewer.call("ui_inspect",{id:tokenFixed.id,view:"rules"});
 assert.equal(tokenSnapshot.items.find(item=>item.id===tokenRuleId).token.revision,"2");
 assert.equal((await reviewer.call("ui_inspect",{id:tokenFixed.id,view:"findings",rule:tokenRuleId})).total,0);

 const titlebarId=randomUUID();
 await create(titlebarId,"One native titlebar group",{subtype:"Guideline",key:"guideline.quality.native-titlebar",
  qualityRule:{version:1,severity:"error",scope:{scenario:"overview"},
   assertion:{kind:"count",target:{key:"window-controls"},range:{min:1,max:1}}}});
 const overview=await reviewer.call("ui_capture",{scenario:"overview",theme:"dark",viewport:"1320x850",journey:"shell-keyboard"});
 assert.equal((await summary(overview.id)).summary.pass,1);
 const keyboard=await reviewer.call("ui_inspect",{id:overview.id,view:"interactions"});
 assert.deepEqual(keyboard.items.map(i=>i.outcome),["pass","pass"],JSON.stringify(keyboard));
 const settings=await reviewer.call("ui_capture",{scenario:"settings",theme:"light",viewport:"850x580",journey:"settings-disclosure"});
 const disclosure=await reviewer.call("ui_inspect",{id:settings.id,view:"interactions"});
 assert.deepEqual(disclosure.items.map(i=>i.outcome),["pass","pass"],JSON.stringify(disclosure));
 await reviewer.call("ui_capture",{scenario:"overview",theme:"dark",viewport:"850x580",journey:"unregistered"},{deny:true});
 const catalogueChecks=[
  ["gallery-authoring","ui-ux-gallery","absent","gallery-authoring"],
  ["gallery-fullscreen","ui-ux-gallery","exists","fullscreen"],
  ["library-authoring","ui-ux","absent","library-authoring"],
  ["library-specimen","ui-ux","exists","specimen"],
 ];
 for(const [key,scenario,kind,targetKey] of catalogueChecks){
  await create(randomUUID(),key,{subtype:"Guideline",key:"guideline.quality."+key,
   qualityRule:{version:1,severity:"error",scope:{scenario},assertion:{kind,target:{key:targetKey}}}});
 }
 for(const scenario of ["ui-ux-gallery","ui-ux"]){
  const capture=await reviewer.call("ui_capture",{scenario,theme:"dark",viewport:"1320x850",quality:true});
  const evidence=await summary(capture.id);
  assert.equal(evidence.summary.pass,2,JSON.stringify(evidence));
 }

 const job=await reviewer.call("ui_run_tests",{profile:"quick",theme:"dark",viewport:"850x580",quality:true});
 let sweep;
 for(let attempt=0;attempt<24;attempt++){
  sweep=await summary(job.id);
  if(sweep.coverage.available)break;
  await new Promise(resolve=>setTimeout(resolve,300));
 }
 assert.ok(sweep.coverage.available>0,JSON.stringify(sweep));
 assert.equal(sweep.ruleCount,7);
 await reviewer.call("ui_cancel",{});
 const cancelled=await summary(job.id);
 assert.equal(cancelled.context.status,"cancelled");
 assert.equal(cancelled.summary.error,0);

 for(let index=0;index<16;index++){
  await create(randomUUID(),"Paged quality rule "+index,{subtype:"Guideline",key:"guideline.quality.page-"+index,
   qualityRule:{version:1,severity:"error",scope:{scenario:"overview"},assertion}});
 }
 const pagedCapture=await reviewer.call("ui_capture",{scenario:"overview",theme:"dark",viewport:"850x580",quality:true});
 const rulesArgs={id:pagedCapture.id,view:"rules"};
 const wideRules=await reviewer.call("ui_inspect",{...rulesArgs,budgetBytes:8192});
 assert.equal(wideRules.total,sweep.ruleCount+16);
 const pagedRules=[];
 let offset=0;
 do{
  const result=await reviewer.call("ui_inspect",{...rulesArgs,budgetBytes:1024,offset});
  assert.equal(result.total,wideRules.total);
  assert.ok(result.items.length>0&&result.items.length<wideRules.total);
  assert.ok(result.nextOffset===null||result.nextOffset===offset+result.items.length);
  pagedRules.push(...result.items);
  offset=result.nextOffset;
 }while(offset!==null);
 assert.deepEqual(pagedRules,wideRules.items);

 const second=await connect(await enable(other.id));
 await reviewer.call("ui_inspect",{id:before.id,view:"summary"},{deny:true});
 await second.call("ui_inspect",{id:before.id,view:"summary"},{deny:true});
 await second.call("get_architecture_entity",{id:ruleId},{deny:true});
 const secondCapture=await second.call("ui_capture",{scenario:"overview",theme:"dark",viewport:"850x580",quality:true});
 assert.equal((await second.call("ui_inspect",{id:secondCapture.id,view:"summary"})).ruleCount,0);
 const limited=await connect(await enable(other.id,false));
 await limited.call("ui_compare",{id:secondCapture.id,baseline:pinnedOptions},{deny:true});
 await limited.call("create_architecture_entity",{id:randomUUID(),kind:"UI pattern",name:"Denied",description:"Denied",status:"Implemented",model:{ui:rule}},{deny:true});
 console.log(JSON.stringify({native:"overview and settings",projectIsolation:true,ruleId,before:failed.summary,
  after:verified.summary,changedPixels:comparison.changedPixels,diff:comparison.changedBounds,
  keyboard:keyboard.items.map(i=>i.step),disclosure:disclosure.items.map(i=>i.step)},null,2));
}finally{
 for(const close of clients)await close();
 if(app)await app.close();
 await rm(isolated,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
