// Semantic UI comparison. Inputs are bounded observations from isolated
// renderer captures, never a caller-provided script or a live project DOM.
const {createHash}=require("node:crypto");
const hash=v=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const keyOf=n=>JSON.stringify([n.anchor,n.instance||""]);
const clean=v=>typeof v==="string"?v.slice(0,160):"";
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const geometry=["x","y","width","height"];
const styleProperties=["backgroundColor","color","borderTopWidth","borderRightWidth","borderBottomWidth","borderLeftWidth","borderTopColor","borderRightColor","borderBottomColor","borderLeftColor","borderRadius","boxShadow","fontFamily","fontSize","fontWeight","lineHeight","letterSpacing","paddingTop","paddingRight","paddingBottom","paddingLeft","rowGap","columnGap","display","flexDirection","alignItems","justifyContent"];
const stateProperties=["role","tag","disabled","expanded","selected","checked","visible","icon","component"];
function groupIndex(nodes){
 const by=new Map();
 for(const n of nodes||[]){const k=keyOf(n);if(!by.has(k))by.set(k,[]);by.get(k).push(n);}
 return by;
}
function identity(v){
 return {captureId:v.id,sha256:v.sha256,source:v.source,scenario:v.scenario,screen:v.screen??null,revision:v.revision??null,designId:v.prototypeId??null,
  application:v.conditions?.application??v.application??null,rootHash:v.conditions?.rootHash??null,profile:v.conditions?.profile?.resolved??null,
  recipeHash:v.conditions?.recipeHash??null,fixtureHash:v.conditions?.fixtureHash??null,journey:v.journey??null,
  theme:v.theme,viewport:v.viewport,imageSize:v.imageSize,runtime:v.runtime,deviceScaleFactor:v.deviceScaleFactor,readiness:v.conditions?.readiness?.status??v.readiness??null,
  createdAt:v.createdAt,packaged:v.packaged??null};
}
function incompatibility(product,target){
 if(product.source!=="electron-renderer-fixture"||target.source!=="electron-executable-prototype")return "Choose an isolated installed-renderer capture and a saved executable design";
 if(product.readiness!=="settled"||target.conditions?.readiness?.status!=="settled")return "A capture is not settled";
 if(product.theme!==target.theme||!equal(product.viewport,target.viewport)||product.runtime!==target.runtime||product.deviceScaleFactor!==target.deviceScaleFactor)return "Theme, viewport, runtime or device scale differs";
 if(!equal(product.imageSize,product.viewport)||!equal(target.imageSize,target.viewport))return "Capture was resized; exact geometry and pixel comparison unavailable";
 if(!product.inspection?.semantic||!target.inspection?.semantic)return "Capture has no semantic observation";
 if(product.inspection.counts?.["runtime-error"]||target.inspection.counts?.["runtime-error"])return "Renderer reported an execution error";
 if(!product.application?.version||!target.conditions?.rootHash)return "Missing application or design identity";
 return null;
}
function compareObservations(product,target,{fixtureMatch=false,mappings=[],owners={},intent="review",pixel=null}={}){
 const before=identity(product),after=identity(target),reason=incompatibility(product,target);
 const common={version:1,product:before,target:after,intent:intent==="implementation"?"implementation":"review",fixtureMatch:fixtureMatch===true,fixtureMatchBasis:fixtureMatch?"caller-declared equivalent synthetic state":"not established",pixel};
 if(reason)return {...common,status:"incomparable",reason,groups:[],coverage:{matched:0,ambiguous:0,unmatched:0,limited:true},checks:[]};
 const left=groupIndex(product.inspection.semantic.nodes),right=groupIndex(target.inspection.semantic.nodes),used=new Set(),mapped=new Map(),groups=[],checks=[],ambiguous=[];
 const addMapping=(b,a)=>{
  const bk=keyOf(b),ak=keyOf(a);
  if(mapped.has(ak)||used.has(bk))throw Error("Mappings must be one-to-one");
  mapped.set(ak,bk);used.add(bk);
 };
 if(!Array.isArray(mappings)||mappings.length>64)throw Error("Choose at most 64 explicit anchor mappings");
 for(const m of mappings){
  if(!m||typeof m.productAnchor!=="string"||!m.productAnchor||m.productAnchor.length>160||typeof m.prototypeAnchor!=="string"||!m.prototypeAnchor||m.prototypeAnchor.length>160)throw Error("Invalid semantic mapping");
  addMapping({anchor:m.productAnchor,instance:m.productInstance},{anchor:m.prototypeAnchor,instance:m.prototypeInstance});
 }
 for(const ak of right.keys())if(left.has(ak)&&!mapped.has(ak)&&!used.has(ak)){mapped.set(ak,ak);used.add(ak);}
 const coverage={matched:0,ambiguous:0,unmatched:0,limited:!!product.inspection.semantic.truncated||!!target.inspection.semantic.truncated,
  productAnchors:product.inspection.semantic.nodes.length,targetAnchors:target.inspection.semantic.nodes.length,
  behavior:"Only recorded journey outcomes; ordinary captures do not establish behavioral equivalence"};
 const confirmed=fixtureMatch===true;
 const explicit=new Set(mappings.map(m=>JSON.stringify([m.prototypeAnchor,m.prototypeInstance||""])));
 function group(n,b,category,changes,match){
  const owner=n&&Object.hasOwn(owners,n.anchor)?owners[n.anchor]:null;
  const anchor=n?.anchor??b?.anchor,instance=n?.instance??b?.instance??null;
  const identity=owner?.locked&&owner.id&&owner.path?[owner.id,owner.path,anchor,instance]:[after.designId,anchor,instance];
  const id=hash([identity,category,match==="unmatched"?(n?"target-only":"product-only"):null]).slice(0,24);
  const reference=n?"architect:element/"+after.designId+"/"+encodeURIComponent(anchor)+"?r="+after.revision+(instance?"&i="+encodeURIComponent(instance):""):null;
  const action=category==="geometry"?"Align the measured element or its owning layout":category==="appearance"?"Apply the target visual properties at the owning component":category==="structure"?"Reconcile the mapped element or verify fixture/state correspondence":category==="behavior"?"Reconcile the observed state or tested interaction":"Review the unmatched observation";
  groups.push({id,category,anchor,instance,owner,reference,confidence:match==="unique"&&confirmed&&(!(n?.keyKind==="semantic"||b?.keyKind==="semantic")||explicit.has(keyOf(n)))?"mapped":"review",status:match==="unique"&&confirmed&&intent==="implementation"&&(!(n?.keyKind==="semantic"||b?.keyKind==="semantic")||explicit.has(keyOf(n)))?"detected":"needs-review",match,changes,beforeRect:b?.visible?b.rect:null,afterRect:n?.visible?n.rect:null,action});
 }
 const matched=new Map();
 for(const [ak,bk] of mapped){
  const b=left.get(bk),n=right.get(ak);
  if(b?.length!==1||n?.length!==1){
   if(explicit.has(ak)&&!coverage.limited&&(!b||b.length===1)&&(!n||n.length===1)){
    const [anchor,instance]=JSON.parse(ak),bn=b?.[0],nn=n?.[0],observed=!!bn,expected=!!nn;
    checks.push({key:ak,category:"structure",property:"element present",same:observed===expected,expectedHash:hash(expected)});
    if(observed!==expected){
     const placeholder=nn||{anchor,instance,visible:false};
     group(placeholder,bn,"structure",[{property:"element present",observed,expected}],"explicit-absence");
     const item=groups.at(-1);if(!nn)item.reference=null;
     if(confirmed){item.confidence="mapped";item.status=intent==="implementation"?"detected":"needs-review";}
     coverage.unmatched++;
    }
    continue;
   }
   ambiguous.push({product:bk,prototype:ak});continue;
  }
  matched.set(ak,{b:b[0],n:n[0]});
 }
 const equalProperty=(category,property,b,n)=>category==="geometry"?Number.isFinite(b)&&Number.isFinite(n)&&Math.abs(b-n)<=1:equal(b,n);
 for(const [ak,{b,n}] of matched){
  coverage.matched++;
  checks.push({key:ak,category:"structure",property:"element present",same:true,expectedHash:hash(true)});
  const categories={geometry:[],appearance:[],structure:[],behavior:[]};
  const record=(category,property,observed,expected)=>{
   const same=equalProperty(category,property,observed,expected);
   checks.push({key:ak,category,property,same,expectedHash:hash(expected??null)});
   if(!same)categories[category].push({property,observed:observed??null,expected:expected??null});
  };
  if(b.visible&&n.visible){
   // Position relative to a matched semantic parent avoids duplicating
   // every descendant displacement when an entire panel moves.
   const parent=n.parent?matched.get(n.parent):null;
   const relative=parent&&b.parent===keyOf(parent.b)&&parent.b.visible&&parent.n.visible;
   for(const p of geometry){
    const shift=p==="x"||p==="y";
    record("geometry",shift&&relative?"relative "+p:p,b.rect[p]-(shift&&relative?parent.b.rect[p]:0),n.rect[p]-(shift&&relative?parent.n.rect[p]:0));
   }
   for(const p of styleProperties)if(b.style?.[p]!==undefined&&n.style?.[p]!==undefined)record("appearance",p,b.style[p],n.style[p]);
  }
  for(const p of stateProperties)record(["role","tag","component","icon"].includes(p)?"structure":"behavior",p,b[p]??null,n[p]??null);
  if(b.parent||n.parent){
   const expected=n.parent?matched.get(n.parent):null;
   if(expected||!n.parent&&!b.parent)record("structure","parent",b.parent||null,expected?keyOf(expected.b):null);
  }
  if(b.order!=null&&n.order!=null&&b.parent&&n.parent&&matched.get(n.parent)?.b&&keyOf(matched.get(n.parent).b)===b.parent){
   // Compare relative order of the matched siblings, not absolute indices
   // that also count dynamic rows present only in one fixture.
   const siblings=[...matched.values()].filter(x=>x.b.parent===b.parent&&x.n.parent===n.parent);
   const bOrder=siblings.filter(x=>x.b.order<b.order).length,nOrder=siblings.filter(x=>x.n.order<n.order).length;
   record("structure","matched sibling order",bOrder,nOrder);
  }
  for(const [category,changes] of Object.entries(categories))if(changes.length)group(n,b,category,changes,"unique");
 }
 for(const [ak,ns] of right)if(!matched.has(ak)){
  if(mapped.has(ak))continue;
  if(ns.length!==1){coverage.ambiguous++;continue;}
  coverage.unmatched++;
  if(ns[0].visible)group(ns[0],null,"structure",[{property:"element correspondence",observed:null,expected:"Target element present"}],"unmatched");
 }
 for(const [bk,bs] of left)if(!used.has(bk)){
  if(bs.length!==1){coverage.ambiguous++;continue;}
  coverage.unmatched++;
  if(bs[0].visible)group(null,bs[0],"structure",[{property:"element correspondence",observed:"Product element present",expected:null}],"unmatched");
 }
 coverage.ambiguous+=ambiguous.length;
 // Even explicitly requested mappings with missing endpoints stay unknown.
 coverage.ambiguousMappings=ambiguous.slice(0,64);
 const observedJourney=(v)=>(v.interactions||[]).map(x=>({step:x.step??x.index,outcome:x.outcome}));
 const pJourney=observedJourney(product),tJourney=observedJourney(target);
 if(pJourney.length||tJourney.length)coverage.journeys={product:pJourney.slice(0,24),target:tJourney.slice(0,24),comparable:false,note:"Different recipe adapters; compare outcomes manually unless a shared journey was mapped"};
 coverage.limited=coverage.limited||coverage.ambiguous>0;
 groups.sort((a,b)=>Number(b.match==="unique")-Number(a.match==="unique")||a.anchor.localeCompare(b.anchor)||a.category.localeCompare(b.category));
 const totalGroups=groups.length;
 return {...common,status:coverage.matched||checks.length?"compared":"unmapped",groups:groups.slice(0,1200),coverage:{...coverage,limited:coverage.limited||totalGroups>1200,totalGroups},checks:checks.slice(0,25000)};
}
function verification(previous,next){
 const a=previous.target,b=next.target;
 if(!a||!b||a.designId!==b.designId||a.revision!==b.revision||a.rootHash!==b.rootHash||a.theme!==b.theme||!equal(a.viewport,b.viewport)||a.recipeHash!==b.recipeHash||a.fixtureHash!==b.fixtureHash||previous.fixtureMatch!==next.fixtureMatch||previous.product.scenario!==next.product.scenario||previous.product.journey!==next.product.journey||
  !equal(previous.request?.mappings??[],next.request?.mappings??[]))return {status:"incomparable",reason:"Target, mapping, fixture or capture conditions changed"};
 if(next.status!=="compared"&&!next.coverage?.behaviorOnly)return {status:"incomparable",reason:next.reason||"No comparable candidate evidence"};
 const map=new Map(next.checks.map(c=>[JSON.stringify([c.key,c.category,c.property]),c]));
 return {status:"compared",baselineReportId:previous.id,items:previous.groups.map(g=>{
  if(!["unique","explicit-absence"].includes(g.match)||g.confidence!=="mapped"||g.status!=="detected")return {id:g.id,status:"unverified"};
  const results=g.changes.map(c=>{const check=map.get(JSON.stringify([JSON.stringify([g.anchor,g.instance||""]),g.category,c.property]));return check&&check.expectedHash===hash(c.expected??null)?check.same:undefined;});
  return {id:g.id,status:results.every(v=>v===true)?"candidate-matches":results.some(v=>v===false)?"still-different":"unverified"};
 })};
}
function mergeReports(reports){
 const by=new Map();
 for(const r of reports)for(const g of r.groups){
  // Group across screens only when the target owner is source-resolved,
  // and the change is the same. Never infer a causal owner from pixels.
  const key=g.owner?.locked&&g.match==="unique"?hash([g.id,g.changes]):hash([r.id,g.id]);
  let v=by.get(key);
  if(!v){v={...g,groupId:key.slice(0,24),occurrences:[]};by.set(key,v);}
  v.occurrences.push({reportId:r.id,designId:r.target.designId,revision:r.target.revision,screen:r.target.screen,scenario:r.product.scenario,theme:r.target.theme,viewport:r.target.viewport});
 }
 return [...by.values()];
}

function compareJourneyEvidence(product,target,request){
 const source=target.interactions||[],installed=product.interactions||[],result=[];
 const shared=request.sourceJourney==="keyboard-navigation"&&request.journey==="shell-keyboard";
 const mappings=shared?[{productStep:"tab-focus",sourceStep:"tab-focus"},{productStep:"tab-advance",sourceStep:"tab-advance"}]:request.behaviorMappings||[];
 for(const m of mappings){
  const before=installed.find(x=>x.step===m.productStep);
  const after=shared?source.find(x=>x.step===m.sourceStep):source.find(x=>x.index===m.sourceIndex);
  const assertion=shared||["assertVisible","assertText","waitFor"].includes(request.steps?.[m.sourceIndex-1]?.action);
  const comparable=!!before&&!!after&&assertion&&["pass","fail"].includes(before.outcome)&&["pass","fail"].includes(after.outcome);
  result.push({key:m.productStep,product:before?.outcome??"unobserved",prototype:after?.outcome??"unobserved",
   comparable,observed:comparable?before.outcome:null,expected:comparable?after.outcome:null});
 }
 return result;
}
function withJourneyEvidence(report,product,target,request){
 const evidence=compareJourneyEvidence(product,target,request);
 if(!evidence.length)return report;
 report.coverage.journeys={comparable:evidence.some(e=>e.comparable),items:evidence,note:"Only paired, executed assertions are compared"};
 for(const e of evidence){
  if(!e.comparable)continue;
  const anchor="journey:"+request.journey+":"+e.key,property="assertion outcome",same=e.observed===e.expected;
  report.checks.push({key:keyOf({anchor}),category:"behavior",property,same,expectedHash:hash(e.expected)});
  if(!same)report.groups.unshift({id:hash([report.target.designId,anchor,"behavior"]).slice(0,24),category:"behavior",anchor,instance:null,owner:null,reference:null,
   confidence:request.fixtureMatch?"mapped":"review",status:request.fixtureMatch&&request.intent==="implementation"&&e.expected==="pass"?"detected":"needs-review",match:"unique",changes:[{property,observed:e.observed,expected:e.expected}],beforeRect:null,afterRect:null,action:"Reproduce the paired assertion in the installed renderer and target recipe"});
 }
 report.coverage.totalGroups=report.groups.length;
 // Preserve explicit geometric incomparability; recorded behavior is
 // independent evidence. Never compare pixels of failed terminal recipes.
 if(report.status==="incomparable"&&evidence.some(e=>e.comparable))report.coverage.behaviorOnly=true;
 return report;
}

module.exports={hash,identity,compareObservations,verification,mergeReports,styleProperties,withJourneyEvidence};
