const test=require("node:test");
const assert=require("node:assert/strict");
const {validContract,spatialContracts,observeSpatial}=require("../apps/desktop/spatial-layout.cjs");
const contract=require("../crates/core/templates/layout-master-detail/spatial-layout.json");
test("spatial expectations come from a locked, exact source import",()=>{
 assert.equal(validContract(contract),true);
 assert.equal(validContract({...contract,rail:{...contract.rail,default:999}}),false);
 const path="shared/layout/spatial-layout.json",pin={id:"owner",revision:"2",rootHash:"a".repeat(64),into:"shared/layout",locked:true};
 const raw=new Map([[path,{bytes:Buffer.from(JSON.stringify(contract))}]]);
 const input={manifest:{libraryPins:[pin]},raw};
 assert.deepEqual(spatialContracts(input,{}).contracts[0],{contract,owner:{id:"owner",revision:"2",rootHash:pin.rootHash,path}});
 assert.equal(spatialContracts({...input,manifest:{libraryPins:[{...pin,locked:false}]}},{}).contracts.length,0);
});
test("measured rail divergence is reported with the expected and observed width",()=>{
 const attrs={"data-spatial-layout":contract.key,"data-spatial-mode":"split","data-spatial-rail-mode":"default"};
 const style={backgroundColor:"rgb(29, 32, 38)",borderTopWidth:"0px",borderBottomWidth:"1px",paddingTop:"20px",paddingLeft:"28px",paddingRight:"28px",paddingBottom:"24px",rowGap:"16px"};
 const node=(x,y,width,height,clientWidth=width)=>({bounds:{x,y,width,height},clientWidth,clientLeft:0,getAttribute:k=>attrs[k],closest:()=>workspace,style});
 let nodes={};const workspace=node(0,0,1258,718);
 workspace.querySelectorAll=selector=>{const key=/data-spatial-slot="([^"]+)"/.exec(selector)?.[1];return nodes[key]?[nodes[key]]:[];};
 const root={querySelectorAll:()=>[workspace]};
 function run(width){
  const detail=1258-width;nodes={index:node(0,0,width,718,width-1),indexHeader:node(0,0,width-1,55),splitter:node(width-5,55,10,663),detail:node(width,0,detail,718),detailHeader:node(width,0,detail,55),detailScroll:node(width,55,detail,663),article:node(width,55,detail,300)};
  const findings=[],coverage=observeSpatial({root,css:e=>e.style,rect:e=>e.bounds,visible:()=>true,view:{innerHeight:850},spatial:{contracts:[{contract,owner:{id:"owner",revision:"1"}}],problems:[]},finding:(...args)=>findings.push(args)});
  return {findings,coverage};
 }
 assert.equal(run(320).coverage.passed,1);
 const result=run(242);assert.equal(result.coverage.failed,1);
 assert.ok(result.findings[0][4].violations.some(v=>v.slot==="index"&&v.property==="width"&&v.observed===242&&v.expected===320));
});

test("each additional layout has a valid independent spatial contract",()=>{
 for(const kind of ["dashboard","contextual-workspace","gallery","canvas"]){
  const c=require("../crates/core/templates/layout-patterns/"+kind+".json");
  assert.equal(validContract(c),true,kind);
  assert.equal(validContract({...c,gap:-1}),false,kind);
 }
});
