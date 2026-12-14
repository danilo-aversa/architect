const test=require("node:test"),assert=require("node:assert/strict");
const {compareObservations,verification,mergeReports}=require("../apps/desktop/implementation-diff.cjs");
const vp={width:1320,height:850};
const node=(anchor,width=320,more={})=>({anchor,instance:"",visible:true,rect:{x:0,y:0,width,height:55},style:{backgroundColor:"rgb(0, 0, 0)"},tag:"div",...more});
function pair(b,n,extra={}){
 const common={id:"capture",scenario:"work-items",theme:"dark",viewport:vp,imageSize:vp,runtime:"chrome",deviceScaleFactor:1};
 return [{...common,source:"electron-renderer-fixture",readiness:"settled",application:{version:"1",build:"10",commit:"abc"},inspection:{semantic:{nodes:b}}},
 {...common,source:"electron-executable-prototype",prototypeId:"design",revision:"7",conditions:{readiness:{status:"settled"},rootHash:"root",recipeHash:"recipe",fixtureHash:"fixture"},inspection:{semantic:{nodes:n}},...extra}];
}
test("geometry and appearance are measured; dynamic text is not an implementation delta",()=>{
 const [b,n]=pair([node("rail",242,{text:"Three records"})],[node("rail",320,{text:"Different fixture text",style:{backgroundColor:"rgb(20, 20, 20)"}})]);
 const r=compareObservations(b,n,{fixtureMatch:true,intent:"implementation"});assert.equal(r.status,"compared");assert.equal(r.groups.length,2);
 assert.deepEqual(r.groups.find(g=>g.category==="geometry").changes,[{property:"width",observed:242,expected:320}]);
 assert.ok(r.groups.every(g=>g.status==="detected"));
 const review=compareObservations(b,n);assert.ok(review.groups.every(g=>g.status==="needs-review"));
});
test("renamed anchors require explicit mapping; duplicate anchors and missing states never silently match",()=>{
 const [b,n]=pair([node("old"),node("duplicate"),node("duplicate")],[node("new"),node("duplicate")]);
 const r=compareObservations(b,n,{mappings:[{productAnchor:"old",prototypeAnchor:"new"}]});
 assert.equal(r.coverage.matched,1);assert.equal(r.coverage.ambiguous,1);assert.equal(r.groups.length,0);
 assert.equal(compareObservations(b,{...n,theme:"light"}).status,"incomparable");
 assert.equal(compareObservations(b,{...n,conditions:{...n.conditions,readiness:{status:"unstable"}}}).status,"incomparable");
});
test("parent movement is not multiplied across descendants, candidate resolution is evidence-based",()=>{
 const k=JSON.stringify(["panel",""]);
 const [b,n]=pair([node("panel",320),node("child",100,{parent:k,rect:{x:20,y:10,width:100,height:20}})],
 [node("panel",340,{rect:{x:50,y:0,width:340,height:55}}),node("child",100,{parent:k,rect:{x:70,y:10,width:100,height:20}})]);
 const prior={...compareObservations(b,n,{fixtureMatch:true,intent:"implementation"}),id:"report",request:{mappings:[]}};
 assert.ok(prior.groups.every(g=>g.anchor==="panel"));
 const candidate={...compareObservations({...b,inspection:{semantic:{nodes:n.inspection.semantic.nodes}}},n,{fixtureMatch:true,intent:"implementation"}),request:{mappings:[]}};
 assert.ok(verification(prior,candidate).items.every(i=>i.status==="candidate-matches"));
 const missing=compareObservations({...b,inspection:{semantic:{nodes:[]}}},n,{fixtureMatch:true,intent:"implementation"});
 assert.equal(verification(prior,missing).status,"incomparable");
 assert.equal(verification(prior,{...candidate,target:{...candidate.target,rootHash:"new"}}).status,"incomparable");
});
test("shared-owner grouping only combines verified same deltas",()=>{
 const [b,n]=pair([node("rail",242)],[node("rail",320)]);
 const owner={id:"shell",path:"ui/Shell.tsx",locked:true,revision:"3"};
 const a={...compareObservations(b,n,{owners:{rail:owner}}),id:"r1"};
 const z={...compareObservations(b,{...n,prototypeId:"design2"},{owners:{rail:owner}}),id:"r2"};
 assert.equal(mergeReports([a,z]).length,1);assert.equal(mergeReports([a,z])[0].occurrences.length,2);
});

test("explicitly mapped absent element can be verified without inventing a correspondence",()=>{
 const [b,n]=pair([],[node("new")]);
 const opts={fixtureMatch:true,intent:"implementation",mappings:[{productAnchor:"old",prototypeAnchor:"new"}]};
 const prior={...compareObservations(b,n,opts),id:"r",request:{mappings:opts.mappings}};
 assert.equal(prior.groups[0].status,"detected");assert.equal(prior.groups[0].changes[0].property,"element present");
 const candidate={...compareObservations({...b,inspection:{semantic:{nodes:[node("old")]}}},n,opts),request:{mappings:opts.mappings}};
 assert.equal(verification(prior,candidate).items[0].status,"candidate-matches");
});
test("a candidate cannot resolve a difference when expected target geometry changed",()=>{
 const [b,n]=pair([node("rail",242)],[node("rail",320)]);
 const opts={fixtureMatch:true,intent:"implementation"};
 const prior={...compareObservations(b,n,opts),id:"r",request:{mappings:[]}};
 const [b2,n2]=pair([node("rail",340)],[node("rail",340)]);
 const candidate={...compareObservations(b2,n2,opts),request:{mappings:[]}};
 assert.equal(verification(prior,candidate).items[0].status,"unverified");
});

test("paired assertions compare outcomes, input dispatches are never behavioral success evidence",()=>{
 const {withJourneyEvidence}=require("../apps/desktop/implementation-diff.cjs");
 const [b,n]=pair([node("topbar")],[node("topbar")]);
 b.interactions=[{step:"close",outcome:"fail"}];n.interactions=[{index:2,outcome:"pass"}];
 const request={journey:"settings-disclosure",fixtureMatch:true,intent:"implementation",steps:[{action:"click"},{action:"waitFor"}],behaviorMappings:[{productStep:"close",sourceIndex:2}]};
 const r=withJourneyEvidence(compareObservations(b,n),b,n,request);
 assert.equal(r.groups[0].category,"behavior");assert.equal(r.groups[0].status,"detected");assert.equal(r.groups[0].changes[0].expected,"pass");
 const no=withJourneyEvidence(compareObservations(b,n),b,n,{...request,steps:[{action:"click"},{action:"click"}]});
 assert.equal(no.groups.length,0);
});
