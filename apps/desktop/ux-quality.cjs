const {createHash}=require("node:crypto");

function applies(scope={},context){
 return (!scope.scenario||scope.scenario===context.scenario)&&(!scope.screen||scope.screen===context.screen)&&(!scope.designKey||scope.designKey===context.designKey)&&(!scope.theme||scope.theme===context.theme)&&
  (!scope.state||scope.state===context.state)&&(!scope.width||inRange(context.viewport.width,scope.width))&&
  (!scope.height||inRange(context.viewport.height,scope.height));
}
const inRange=(value,range)=>value>=range.min&&value<=range.max;
const countsOnly=kind=>kind==="exists"||kind==="absent"||kind==="count";
function targetsFor(records,context){
 const targets=[],indices=new Map();
 for(const {rule} of records){
  if(!applies(rule.scope,context)||rule.exception&&applies(rule.exception.scope,context))continue;
  for(const target of [rule.assertion.target,rule.assertion.reference]){
   if(!target)continue;
   const key=JSON.stringify(target);
   const countOnly=countsOnly(rule.assertion.kind);
   if(!indices.has(key)){
    indices.set(key,targets.length);
    targets.push({...target,countOnly});
   }else if(!countOnly)targets[indices.get(key)].countOnly=false;
  }
 }
 return {targets,indices};
}

function geometry(relation,a,b,t){
 const right=r=>r.x+r.width,bottom=r=>r.y+r.height,near=(x,y)=>Math.abs(x-y)<=t;
 switch(relation){
  case "contained":return a.x>=b.x-t&&a.y>=b.y-t&&right(a)<=right(b)+t&&bottom(a)<=bottom(b)+t;
  case "alignLeft":return near(a.x,b.x);
  case "alignTop":return near(a.y,b.y);
  case "alignRight":return near(right(a),right(b));
  case "alignBottom":return near(bottom(a),bottom(b));
  case "above":return bottom(a)<=b.y+t;
  case "leftOf":return right(a)<=b.x+t;
  case "topRight":return near(a.y,b.y)&&near(right(a),right(b));
  case "seamBelow":return near(bottom(a),b.y)&&a.x<right(b)&&right(a)>b.x;
 }
}
const diagnosticChecks=new Set([
 "invalid-geometry","keyboard-reachability","runtime-error","control-name","title-only","target-size","control-overlap","covered-control","sticky-occlusion",
 "horizontal-clipping","text-clipping","text-overlap","text-contrast","small-text","horizontal-overflow","unreachable-content",
 "toolbar-density","primary-competition","toolbar-wrap","toolbar-gap","field-alignment","tiny-scroll-region",
 "unused-surface","long-line","heading-order","duplicate-id","scrollable-region-focus","clipped-label",
]);
const deepChecks=new Set(["scrollable-region-focus","clipped-label","long-line","toolbar-gap","tiny-scroll-region","unused-surface"]);
const controlChecks=new Set(["control-name","title-only","keyboard-reachability"]);
const hitChecks=new Set(["covered-control","sticky-occlusion"]);
const diagnosticOutcome=severity=>({error:"fail",warning:"warning",review:"observation"})[severity]||"observation";
const finding=(outcome,observed,expected,target,reason)=>({outcome,observed,expected,target,reason});
const unknown=(reason,target=null)=>finding("unknown",null,null,target,reason);
const evidenceOf=e=>e&&({role:e.role,name:e.name,component:e.component,selector:e.selector,rect:e.rect});
function diagnostic(a,inspection){
 const code=a.diagnostic;
 if(!diagnosticChecks.has(code))return [unknown("This capture did not execute the diagnostic")];
 const coverage=inspection.coverage;
 if(deepChecks.has(code)&&!coverage.deep)return [unknown("This diagnostic requires a deep inspection")];
 if(code==="runtime-error"&&!coverage.runtimeObserved)return [unknown("Guest runtime errors were not observed")];
 if(code==="invalid-geometry"&&!Number.isInteger(coverage.geometryChecked))return [unknown("Geometry was not measured")];
 if(code==="text-overlap"&&!Number.isInteger(coverage.textLineBoxes))return [unknown("The active renderer did not execute text-overlap analysis")];
 const issues=inspection.findings.filter(f=>f.rule===code).map(f=>finding(diagnosticOutcome(f.severity),f.evidence??null,"No matching diagnostic finding",{...f.target,selector:f.selector,name:f.element,rect:f.rect},f.message));
 if(coverage.truncated||(inspection.counts[code]||0)>issues.length)issues.push(unknown("Diagnostic evidence is incomplete"));
 if(code==="text-overlap"&&(coverage.textOverlapTruncated||coverage.findingsTruncated))issues.push(unknown("Text overlap coverage is incomplete"));
 if(code==="text-contrast"&&(!coverage.contrastChecked||coverage.contrastUnknown))issues.push(unknown("Some text contrast could not be calculated"));
 if(issues.length)return issues;
 const noTargets=!coverage.inspectedNodes||controlChecks.has(code)&&!coverage.controls||
  code==="invalid-geometry"&&!coverage.geometryChecked||code==="text-overlap"&&!coverage.textLineBoxes||
  code==="target-size"&&coverage.targetSizeChecked===0||hitChecks.has(code)&&coverage.hitTested===0||
  code==="control-overlap"&&coverage.visibleControls<2||code==="small-text"&&coverage.textRuns===0;
 if(noTargets)return [finding("notApplicable",null,null,null,"No eligible targets in the observed scope")];
 return [finding("pass",0,"No matching diagnostic finding")];
}

function normalizedColor(value){
 if(typeof value!=="string")return null;
 value=value.trim();
 if(value==="transparent")return "00000000";
 const hex=/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)?.[1];
 if(hex){
  const full=hex.length<=4?[...hex].map(char=>char+char).join(""):hex;
  return (full.length===6?full+"ff":full).toLowerCase();
 }
 const rgb=/^rgba?\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})(?:,\s*(\d+(?:\.\d+)?|\.\d+))?\s*\)$/.exec(value);
 if(!rgb)return null;
 const [r,g,b]=rgb.slice(1,4).map(Number),alpha=Number(rgb[4]??1);
 return [r,g,b].some(v=>v>255)||alpha>1?null:[r,g,b,Math.round(alpha*255)].map(n=>n.toString(16).padStart(2,"0")).join("");
}
function allowedColor(value,allowed){
 if(allowed.includes(value))return true;
 const observed=normalizedColor(value),expected=allowed.map(normalizedColor);
 if(observed===null)return null;
 if(expected.includes(observed))return true;
 return expected.includes(null)?null:false;
}
function checkToken(a,token,theme,value,target){
 const literal=token?.values?.[theme]?.trim();
 const expected={tokenKey:a.tokenKey,...(token?{id:token.id,revision:token.revision}:{}),value:literal??null};
 if(!literal||value==null)return finding("unknown",value,expected,target,"Foundation token or computed property is unavailable");
 let observed,requested;
 if(a.property==="color"||a.property==="backgroundColor"){
  observed=normalizedColor(value);requested=normalizedColor(literal);
 }else{
  const match=/^(\d+(?:\.\d+)?)(px)?$/.exec(literal);
  if(match&&(match[2]==="px"||token.values.unit==="px"||Number(match[1])===0))requested=Number(match[1]);
  observed=value;
 }
 if(observed==null||requested==null)return finding("unknown",value,expected,target,"Foundation token is not a comparable literal");
 return finding(observed===requested?"pass":"fail",value,expected,target);
}

function check(a,get,inspection,interactions,token,theme){
 if(a.kind==="diagnostics")return diagnostic(a,inspection);
 if(a.kind==="interaction"){
  const step=interactions.find(item=>item.journey===a.journey&&item.step===a.step);
  return [step?finding(step.outcome,step.observed,step.expected,step.target,step.reason):unknown("The named journey step was not observed")];
 }
 const observed=get(a.target);
 if(!observed?.supported)return [unknown(observed?.reason||"Semantic observations unavailable",a.target)];
 if(countsOnly(a.kind)){
  const range=a.kind==="exists"?{min:1,max:null}:a.kind==="absent"?{min:0,max:0}:a.range;
  const count=observed.count;
  if(observed.searchTruncated&&(range.max===null?count<range.min:count<=range.max))return [unknown("Target search was truncated",a.target)];
  const ok=count>=range.min&&(range.max===null||count<=range.max);
  return [finding(ok?"pass":"fail",count,range,evidenceOf(observed.matches[0])??a.target)];
 }
 if(!observed.count)return [unknown("The semantic target was not observed",a.target)];
 const reference=a.reference?get(a.reference):null;
 const other=reference?.matches?.[0];
 if(a.reference&&(!reference?.supported||reference.count!==1||reference.searchTruncated||!other))
  return [unknown("Reference target is missing, ambiguous or incomplete",a.reference)];
 const findings=observed.matches.map(item=>{
  const target=evidenceOf(item);
  if(a.kind==="geometry"){
   const expected={relation:a.relation,reference:evidenceOf(other),tolerance:a.tolerance};
   return finding(geometry(a.relation,item.rect,other.rect,a.tolerance)?"pass":"fail",item.rect,expected,target);
  }
  const value=item.properties[a.property];
  if(a.tokenKey)return checkToken(a,token,theme,value,target);
  const expected=a.kind==="matchProperty"?{relation:a.relation,reference:evidenceOf(other),value:other.properties[a.property]}:a.allowed??a.range;
  if(value==null||(a.kind==="matchProperty"&&expected.value==null))return finding("unknown",value,expected,target,"Computed property is unavailable or ambiguous");
  let ok;
  if(a.kind==="matchProperty")ok=(a.relation==="same")===(value===expected.value);
  else if(a.property==="color"||a.property==="backgroundColor")ok=allowedColor(value,a.allowed);
  else ok=a.allowed?a.allowed.includes(value):inRange(value,a.range);
  if(ok===null)return finding("unknown",value,expected,target,"Color is not a comparable literal");
  return finding(ok?"pass":"fail",value,expected,target);
 });
 if(observed.truncated)findings.push(unknown("Target observations were truncated",a.target));
 return findings;
}

function reportQuality(context,inspection,records,indices,interactions=[]){
 const groups=new Map();
 const coverage={...inspection.coverage,builtInFindings:inspection.findings.length,authored:{active:records.length,eligible:0,observed:0,notApplicable:0,unknown:0,skipped:0,truncated:!!(inspection.coverage.truncated||inspection.coverage.findingsTruncated||inspection.quality?.some(o=>o.truncated))}};
 const summary={pass:0,fail:0,warning:0,observation:0,notApplicable:0,unknown:0,error:0};
 function add(item,rule){
  summary[item.outcome]++;
  if(item.outcome==="pass")return;
  const signature=[rule.id??rule.key,item.outcome,[item.target?.component,item.target?.role,item.target?.name||item.target?.selector],item.reason??null];
  const key=createHash("sha256").update(JSON.stringify(signature)).digest("hex").slice(0,20);
  if(!groups.has(key))groups.set(key,{key,rule,occurrences:[]});
  groups.get(key).occurrences.push(item);
 }
 for(const issue of inspection.findings)add(finding(diagnosticOutcome(issue.severity),issue.evidence??null,null,
  {...issue.target,selector:issue.selector,name:issue.element,rect:issue.rect},issue.message),{key:issue.rule,severity:issue.severity});
 for(const step of interactions)if(step.outcome!=="pass")add(step,{key:step.journey+"/"+step.step,severity:step.outcome==="error"?"error":"warning"});
 const get=target=>inspection.quality?.[indices.get(JSON.stringify(target))];
 for(const record of records){
  const {rule,token,...reference}=record;
  const source={...reference,severity:rule.severity};
  if(!applies(rule.scope,context)){coverage.authored.notApplicable++;add(finding("notApplicable",null,null,null,"Scenario, state, theme or viewport outside rule scope"),source);continue;}
  if(rule.exception&&applies(rule.exception.scope,context)){coverage.authored.skipped++;add(finding("notApplicable",null,null,null,rule.exception.reason),source);continue;}
  const outcomes=check(rule.assertion,get,inspection,interactions,token,context.theme);
  if(outcomes.length&&outcomes.every(v=>v.outcome==="notApplicable"))coverage.authored.notApplicable++;
  else{
   coverage.authored.eligible++;
   if(!outcomes.length||outcomes.some(v=>v.outcome==="unknown"))coverage.authored.unknown++;
   else coverage.authored.observed++;
  }
  for(const item of outcomes){
   if(item.outcome==="fail")item.outcome=diagnosticOutcome(rule.severity);
   add(item,source);
  }
 }
 return {context,summary,groups:[...groups.values()],rules:ruleRevisions(records),
  coverage,interactions};
}

function ruleRevisions(records){
 return records.map(({id,revision,token})=>({id,revision,...(token?{token:{id:token.id,revision:token.revision}}:{})}));
}
function evidenceBytes(evidence){
 // The stdio bridge measures the complete result, including the escaped JSON in its text block.
 const result={resultType:"complete",content:[{type:"text",text:JSON.stringify(evidence)}],isError:false};
 return Buffer.byteLength(JSON.stringify(result));
}
function inspectQuality(capture,a){
 const report=capture.quality;
 if(!report)throw Error("Capture did not request quality evidence");
 const budget=a.budgetBytes??4096,offset=a.offset??0;
 if(!Number.isInteger(budget)||budget<1024||budget>32768||!Number.isInteger(offset)||offset<0)throw Error("Invalid evidence page or byte budget");
 const {context,summary,coverage,rules,groups,interactions}=report;
 if(a.view==="summary"){
  const out={id:capture.id,context,summary,coverage,ruleCount:rules.length,groupCount:groups.length,
   ruleSnapshot:createHash("sha256").update(JSON.stringify(rules)).digest("hex"),journeySteps:interactions.length};
  if(evidenceBytes(out)<=budget)return out;
  // Keep the outcome, rule snapshot and coverage limits intact at the minimum budget.
  const {authored,truncated,findingsTruncated,textOverlapTruncated,contrastUnknown,completed,scheduled,available,lost}=coverage;
  out.compact=true;
  out.coverage={authored,truncated,findingsTruncated,textOverlapTruncated,contrastUnknown,completed,scheduled,available,lost};
  if(evidenceBytes(out)<=budget)return out;
  const {projectId,status,rulesAccessible,scenario,theme,viewport,state}=context;
  out.context={projectId,status,rulesAccessible,scenario,theme,viewport,state};
  if(evidenceBytes(out)>budget)out.context={projectId,status,rulesAccessible};
  if(evidenceBytes(out)>budget)throw Error("Budget cannot fit quality summary");
  return out;
 }
 let items,group;
 if(a.view==="rules")items=rules;
 else if(a.view==="interactions")items=interactions;
 else if(a.group){
  group=groups.find(g=>g.key===a.group);
  if(!group)throw Error("Finding group not available in this capture");
  items=group.occurrences;
 }else items=groups.filter(g=>!a.rule||a.rule===(g.rule.id??g.rule.key))
   .map(g=>({key:g.key,rule:g.rule,outcome:g.occurrences[0].outcome,count:g.occurrences.length}));
 // Pages repeat only the run ID and the selected evidence, not the full summary.
 const page={id:capture.id,...(group?{group:group.key,rule:group.rule}:{}),total:items.length,items:[],nextOffset:null};
 // Count the escaped UTF-8 bytes once per item. The empty page already includes [] and a four-byte null cursor.
 let used=evidenceBytes(page)-4;
 for(let i=offset;i<items.length;i++){
  const item=group&&!Object.hasOwn(items[i],"screenshotId")?{...items[i],screenshotId:capture.id}:items[i];
  const next=i+1<items.length?i+1:null;
  const size=Buffer.byteLength(JSON.stringify(JSON.stringify(item)))-2+(page.items.length?1:0);
  if(used+size+String(next).length>budget){
   if(!page.items.length)throw Error("Budget cannot fit this evidence item; request a larger budget");
   break;
  }
  page.items.push(item);page.nextOffset=next;used+=size;
 }
 if(evidenceBytes(page)>budget)throw Error("Budget cannot fit evidence page");
 return page;
}

function inspectSweep(job,captures,a){
 const reports=job.captures.map(id=>captures.get(id)).filter(v=>v?.quality);
 const groups=new Map(),interactions=[];
 const summary={pass:0,fail:0,warning:0,observation:0,notApplicable:0,unknown:0,error:job.errors.length};
 const coverage={completed:job.completed,scheduled:job.total,available:reports.length,lost:job.captures.length-reports.length};
 for(const capture of reports){
  if(capture.quality.coverage.authored){
   coverage.authored??={active:job.rules?.length??0,eligible:0,observed:0,notApplicable:0,unknown:0,skipped:0,truncated:false};
   for(const name of ["eligible","observed","notApplicable","unknown","skipped"])coverage.authored[name]+=capture.quality.coverage.authored[name];
   coverage.authored.truncated||=capture.quality.coverage.authored.truncated;
  }
  for(const key of Object.keys(summary))summary[key]+=capture.quality.summary[key];
  for(const group of capture.quality.groups){
   if(!groups.has(group.key))groups.set(group.key,{key:group.key,rule:group.rule,occurrences:[]});
   if(a.view!=="findings")continue;
   groups.get(group.key).occurrences.push(...group.occurrences.map(item=>({
    ...item,scenario:capture.scenario,screenshotId:capture.id,
   })));
  }
  interactions.push(...capture.quality.interactions);
 }
 for(const [index,error] of job.errors.entries()){
  const key="execution-"+index;
  groups.set(key,{key,rule:{key:"capture-execution",severity:"error"},occurrences:[{
   outcome:"error",reason:error.message,scenario:error.scenario??null,screenshotId:null,
  }]});
 }
 return inspectQuality({id:job.id,quality:{
  context:{...job.context,status:job.status},summary,groups:[...groups.values()],rules:job.rules??[],coverage,interactions,
 }},a);
}
module.exports={targetsFor,reportQuality,inspectQuality,inspectSweep,ruleRevisions};
