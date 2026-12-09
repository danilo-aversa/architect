import {test} from "node:test";
import assert from "node:assert/strict";
import {projectGraph,expandGroupMove} from "../apps/desktop/renderer/architecture-map-model.ts";
const node=(id,collapsed=false)=>({id,name:id,kind:"Component",status:"Implemented",revision:"1",x:0,y:0,width:224,height:86,collapsed});
const edge=(id,fromId,targetId,relation="contains")=>({id,fromId,targetId,relation,revision:"1"});
test("nested groups hide only exclusively owned descendants; shared child stays visible",()=>{
 const nodes=[node("a",true),node("b"),node("shared"),node("hidden"),node("nested"),node("outside")];
 const edges=[edge("1","a","hidden"),edge("2","hidden","nested"),edge("3","a","shared"),edge("4","b","shared"),edge("5","hidden","outside","uses"),edge("6","nested","outside","uses"),edge("7","outside","nested","depends-on")];
 const result=projectGraph(nodes,edges);
 assert.deepEqual(result.nodes.map(n=>n.id),["a","b","shared","outside"]);assert.equal(result.hidden,2);
 assert.equal(result.nodes.find(n=>n.id==="a").hiddenCount,2);assert.equal(result.edges.find(e=>e.synthetic&&e.relation==="uses").count,2);
 assert.ok(result.edges.some(e=>e.synthetic&&e.fromId==="outside"&&e.targetId==="a"));
 assert.equal(projectGraph(nodes,edges,true).nodes.length,6);
 assert.equal(projectGraph(nodes.map(n=>({...n,collapsed:false})),edges).edges.length,7);
});
test("malformed containment cycles retain all nodes instead of losing records",()=>{
 const nodes=[node("a",true),node("b")],edges=[edge("1","a","b"),edge("2","b","a")];
 assert.equal(projectGraph(nodes,edges).nodes.length,2);
});

test("move collapsed group preserves relative positions without moving shared descendants",()=>{
 const nodes=[{...node("a",true),x:32,y:64},{...node("hidden"),x:300,y:126},{...node("shared"),x:600,y:126},node("b")];
 const g=projectGraph(nodes,[edge("1","a","hidden"),edge("2","a","shared"),edge("3","b","shared")]);
 assert.deepEqual(expandGroupMove([{id:"a",x:64,y:96}],nodes,g.ownerByHidden),[{id:"a",x:64,y:96},{id:"hidden",x:332,y:158}]);
});
