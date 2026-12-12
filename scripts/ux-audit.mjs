// Read-only browser inspection. No production hooks, real user data, AI calls,
// screenshot approval or automatic baseline updates. Browser context is isolated.
import {mkdir,writeFile,readFile,readdir} from "node:fs/promises";
import {join,resolve,basename} from "node:path";
import {performance} from "node:perf_hooks";
import {createHash} from "node:crypto";

export const VERSION=1;
import dom from "../apps/desktop/ux-dom.cjs";
import qualityDom from "../apps/desktop/ux-quality-observations.cjs";
import quality from "../apps/desktop/ux-quality.cjs";
export const {RULES,analyzeDom,normalizeFinding}=dom;
export async function inspect(page,options={}){
 const t=performance.now();
 const settings={deep:!!options.deep,maxNodes:options.deep?9000:3500,maxFindings:options.deep?400:160,qualityTargets:options.qualityTargets};
 const data=options.qualityTargets?await page.evaluate(qualityDom.inspectionExpression(settings)):await page.evaluate(analyzeDom,settings);
 data.findings=data.findings.map(normalizeFinding);data.durationMs=Math.round(performance.now()-t);return data;
}
export async function keyboardAudit(page,{max=45}={}){
 const findings=[],steps=[],seen=new Set();
 // Do not alter focus programmatically; observe real Tab navigation. Caller
 // runs this after capturing stable UI and may restore focus/scroll by reload.
 for(let i=0;i<max;i++){
  await page.keyboard.press("Tab");
  const x=await page.evaluate(()=>{
   const e=document.activeElement;if(!e||e===document.body)return null;
   const r=e.getBoundingClientRect(),s=getComputedStyle(e),cx=Math.max(0,Math.min(innerWidth-1,r.x+r.width/2)),cy=Math.max(0,Math.min(innerHeight-1,r.y+r.height/2)),top=document.elementFromPoint(cx,cy);
   const id=e.id?"#"+CSS.escape(e.id):e.localName+"["+Array.from(e.classList).join(".")+"]";
   const label=(e.getAttribute("aria-label")||e.labels?.[0]?.innerText||e.innerText||e.title||e.localName).slice(0,120);
   const identity=[id,label,Math.round(r.x),Math.round(r.y)].join("|");
   return{selector:id,element:label,identity,rect:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)},obscured:r.bottom<1||r.right<1||r.y>=innerHeight||r.x>=innerWidth||!top||(!e.contains(top)&&!top.contains(e)),indicator:s.outlineStyle!=="none"&&parseFloat(s.outlineWidth)>0||s.boxShadow!=="none"||!!e.closest(".wb-search-control:focus-within")&&getComputedStyle(e.closest(".wb-search-control")).boxShadow!=="none",focusVisible:e.matches(":focus-visible")};
  });
  if(!x)continue;steps.push(x);
  if(x.obscured)findings.push(normalizeFinding({rule:"focus-obscured",selector:x.selector,element:x.element,rect:x.rect,message:"Tab focus is obscured or outside viewport."}));
  if(!x.indicator&&x.focusVisible)findings.push(normalizeFinding({rule:"focus-indicator",selector:x.selector,element:x.element,rect:x.rect,message:"No obvious outline or shadow detected; verify focus style manually."}));
  if(seen.has(x.identity)){if(i<4)findings.push(normalizeFinding({rule:"keyboard-cycle",selector:x.selector,element:x.element,rect:x.rect,message:"Focus returned to the same target early; inspect keyboard order."}));break;}
  seen.add(x.identity);
 }
 return{steps,findings};
}
const escape=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const safe=s=>String(s).replace(/[^a-zA-Z0-9._-]/g,"-").slice(0,150);
const rank={error:0,warning:1,review:2};
export class AuditReport{
 constructor(directory,{profile="deep",source="fixture",commit=process.env.GITHUB_SHA||"local"}={}){
  this.directory=resolve(directory);this.meta={version:VERSION,profile,source,commit,createdAt:new Date().toISOString(),note:"Observed defects and heuristic review prompts, not aesthetic certification. No automatic baseline acceptance."};this.states=[];this.errors=[];this.journeys=[];
 }
 async capture(page,label,{deep=this.meta.profile==="deep",keyboard=false,extra=[],latencyMs=null,axeSource=null,source=this.meta.source,qualityRecords,screenshot=options=>page.screenshot(options)}={}){
  await mkdir(this.directory,{recursive:true});
  // Inspect and capture after in-progress CSS transitions have settled.
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.waitForFunction(()=>{
   const transitioning=document.getAnimations().some(animation=>
    animation instanceof CSSTransition&&(animation.pending||animation.playState==="running"));
   return !transitioning;
  });
  const context={scenario:label,state:"default",theme:"unknown",viewport:page.viewportSize(),adapter:source};
  if(qualityRecords)context.theme=await page.locator("[data-wb-theme]").first().getAttribute("data-wb-theme",{timeout:500}).catch(()=>null)||"unknown";
  const frozen=qualityRecords?quality.targetsFor(qualityRecords,context):null;
  const s=await inspect(page,{deep,qualityTargets:frozen?.targets});
  s.id=safe(String(this.states.length+1).padStart(3,"0")+"-"+label);s.label=label;s.source=source;s.latencyMs=latencyMs;
  if(frozen){s.quality=quality.reportQuality({...context,viewport:s.viewport},s,qualityRecords,frozen.indices);}
  const png=s.id+".png";await screenshot({path:join(this.directory,png),animations:"disabled",scale:"css"});s.screenshot=png;
  if(axeSource){
   try{
    if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({content:axeSource});
    const result=await page.evaluate(async()=>{const v=await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","best-practice"]}});return{version:v.testEngine.version,passes:v.passes.length,incomplete:v.incomplete.map(x=>({id:x.id,nodes:x.nodes.length})),violations:v.violations.map(x=>({id:x.id,impact:x.impact,description:x.description,help:x.help,helpUrl:x.helpUrl,nodes:x.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))};});
    s.axe=result;
    for(const a of result.violations)for(const n of a.nodes.slice(0,20))s.findings.push(normalizeFinding({rule:"axe",severity:a.impact==="critical"||a.impact==="serious"?"error":"warning",selector:n.target.join(" > "),element:a.id,message:a.help+": "+n.summary,rect:null,evidence:{impact:a.impact,helpUrl:a.helpUrl},remediation:a.help}));
   }catch(e){this.errors.push({state:label,stage:"axe",message:String(e)});}
  }
  if(keyboard){s.keyboard=await keyboardAudit(page);s.findings.push(...s.keyboard.findings);}
  s.findings.push(...extra.map(normalizeFinding));
  if(latencyMs!==null&&latencyMs>900)s.findings.push(normalizeFinding({rule:"navigation-latency",selector:"",element:label,message:"Navigation/action to expected DOM state took "+Math.round(latencyMs)+" ms.",rect:null,evidence:{latencyMs}}));
  s.findings.sort((a,b)=>rank[a.severity]-rank[b.severity]);this.states.push(s);
  // One portable, passive evidence manifest per capture. The PNG remains a sibling.
  const bytes=await readFile(join(this.directory,png));
  const evidence={format:"architect.ux.capture.v1",commit:this.meta.commit,source:s.source,createdAt:this.meta.createdAt,label:s.label,theme:s.theme,viewport:s.viewport,screenshot:png,sha256:createHash("sha256").update(bytes).digest("hex"),findings:s.findings.slice(0,20).map(f=>({severity:f.severity,rule:f.rule,message:String(f.message).slice(0,300)}))};
  await writeFile(join(this.directory,png.replace(/\.png$/,".evidence.json")),JSON.stringify(evidence,null,2));
  await this.write();return s;
 }
 async write(){
  await mkdir(this.directory,{recursive:true});
  const summary={states:this.states.length,errors:this.errors.length,findings:{error:0,warning:0,review:0},rules:{},truncatedStates:0};
  for(const s of this.states){if(s.coverage.truncated||s.coverage.findingsTruncated)summary.truncatedStates++;for(const f of s.findings){summary.findings[f.severity]=(summary.findings[f.severity]||0)+1;summary.rules[f.rule]=(summary.rules[f.rule]||0)+1;}}
  // Group by exact rule and element location (with text as a disambiguator).
  // Occurrences remain available: grouping is a triage aid, not a bug count.
  const groups=new Map();
  for(const s of this.states)for(const f of s.findings){
   const key=[f.rule,f.selector,f.element,f.rule==="axe"?f.message.split(":")[0]:""].join("|");
   let g=groups.get(key);if(!g){g={rule:f.rule,severity:f.severity,element:f.element,selector:f.selector,remediation:f.remediation,occurrences:0,states:[]};groups.set(key,g);}
   if(rank[f.severity]<rank[g.severity])g.severity=f.severity;
   g.occurrences++;if(!g.states.includes(s.id))g.states.push(s.id);
  }
  const triage=[...groups.values()].sort((a,b)=>rank[a.severity]-rank[b.severity]||b.occurrences-a.occurrences);
  const payload={...this.meta,summary,triage,journeys:this.journeys,executionErrors:this.errors,states:this.states};
  await writeFile(join(this.directory,"report.json"),JSON.stringify(payload,null,2));
  const html=this.states.map(s=>{
   const boxes=s.findings.map((f,i)=>f.rect&&f.rect.width>0&&f.rect.height>0?'<a href="#'+s.id+'-'+i+'" aria-label="Finding '+(i+1)+'"><rect x="'+Math.max(0,f.rect.x)+'" y="'+Math.max(0,f.rect.y)+'" width="'+Math.min(s.viewport.width,Math.max(3,f.rect.width))+'" height="'+Math.min(s.viewport.height,Math.max(3,f.rect.height))+'" class="'+f.severity+'"/><text x="'+Math.max(3,Math.min(s.viewport.width-25,f.rect.x))+'" y="'+Math.max(13,Math.min(s.viewport.height-3,f.rect.y+12))+'">'+(i+1)+'</text></a>':"").join("");
   const rows=s.findings.map((f,i)=>'<tr id="'+s.id+'-'+i+'"><td>'+ (i+1)+'</td><td class="'+f.severity+'">'+escape(f.severity)+'</td><td><b>'+escape(f.rule)+'</b><br>'+escape(f.message)+'<br><small>'+escape(f.element)+'</small></td><td><code>'+escape(f.selector)+'</code><br>'+escape(f.remediation)+'<details><summary>Evidence</summary><pre>'+escape(JSON.stringify(f.evidence||{},null,2))+'</pre></details></td></tr>').join("");
   return '<section id="'+s.id+'"><h2>'+escape(s.label)+'</h2><p>'+escape(s.source)+' · '+escape(s.theme)+' · '+s.viewport.width+' × '+s.viewport.height+' · '+s.findings.length+' findings · '+s.durationMs+' ms inspection</p><div class="capture"><img src="'+escape(s.screenshot)+'" alt="Captured renderer"><svg viewBox="0 0 '+s.viewport.width+' '+s.viewport.height+'" aria-label="Numbered diagnostic positions">'+boxes+'</svg></div><p><a href="'+escape(s.screenshot)+'">Original screenshot</a>'+ (s.diff?' · <a href="'+escape(s.diff.image)+'">Pixel diff</a>':"")+'</p><details><summary>Coverage and metrics</summary><pre>'+escape(JSON.stringify({coverage:s.coverage,metrics:s.metrics,latencyMs:s.latencyMs,keyboard:s.keyboard?.steps,axe:s.axe?.incomplete,diff:s.diff},null,2))+'</pre></details><table><thead><tr><th>#</th><th>Severity</th><th>Finding</th><th>Location and remediation</th></tr></thead><tbody>'+rows+'</tbody></table></section>';
  }).join("");
  const triageHtml=triage.map(g=>"<tr><td class=\""+g.severity+"\">"+escape(g.severity)+"</td><td>"+escape(g.rule)+"<br>"+escape(g.element)+"</td><td><code>"+escape(g.selector)+"</code><br>"+escape(g.remediation)+"</td><td>"+g.occurrences+" · "+g.states.map(id=>"<a href=\"#"+id+"\">"+escape(id)+"</a>").join(", ")+"</td></tr>").join("");
  const index=this.states.map(s=>'<li><a href="#'+s.id+'">'+escape(s.label)+'</a> ('+s.findings.length+')</li>').join("");
  await writeFile(join(this.directory,"index.html"),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src \'self\'; style-src \'unsafe-inline\'"><title>Architect UX diagnostics</title><style>*{box-sizing:border-box}body{font:14px/1.5 system-ui,sans-serif;background:#f7f8fa;color:#202630;margin:0;padding:24px}main{max-width:1450px;margin:auto}h1,h2{letter-spacing:-.03em}section{margin:40px 0;border-top:1px solid #ccd3de;padding-top:20px}a{color:#254da9}.capture{position:relative;max-width:1200px;background:#fff}.capture img{width:100%;display:block}.capture svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.capture svg a{pointer-events:auto}.capture rect{fill:none;stroke-width:2;vector-effect:non-scaling-stroke}.capture text{font:bold 12px system-ui;paint-order:stroke;stroke:white;stroke-width:3px;fill:#18181b}.capture rect.error{stroke:#d92d20}.capture rect.warning{stroke:#c57600}.capture rect.review{stroke:#2563eb;stroke-dasharray:6 4}.error{color:#b42318}.warning{color:#8f5200}.review{color:#2451a6}table{width:100%;border-collapse:collapse;background:white}td,th{text-align:left;vertical-align:top;padding:9px;border-bottom:1px solid #dde2ea}code,pre{white-space:pre-wrap;overflow-wrap:anywhere}pre{background:#e8ecf1;padding:10px}small{color:#535d6b}tr:target{background:#fff0d9}nav ul{columns:2}details{margin:7px 0}summary{cursor:pointer}</style><main><h1>Architect UX diagnostics</h1><p>'+escape(this.meta.commit)+' · '+escape(this.meta.profile)+' · '+escape(this.meta.source)+'</p><p>'+summary.states+' states · '+summary.findings.error+' errors · '+summary.findings.warning+' warnings · '+summary.findings.review+' review prompts · '+summary.errors+' execution errors</p><p>These are observed findings, not an aesthetic score. Review prompts depend on context. Repeated findings across sizes/themes are not unique defects. Screenshots contain synthetic test data only.</p><details open><summary>Rule totals / execution status / journeys</summary><pre>'+escape(JSON.stringify({summary,executionErrors:this.errors,journeys:this.journeys},null,2))+'</pre></details><details><summary>Grouped triage ('+triage.length+' location groups)</summary><table><thead><tr><th>Severity</th><th>Rule</th><th>Location and remediation</th><th>Occurrences</th></tr></thead><tbody>'+triageHtml+'</tbody></table></details><nav><ul>'+index+'</ul></nav>'+html+'</main></html>');
  return summary;
 }
}
// Explicitly supplied baseline only. Pixel difference is evidence, not a defect.
// Decode in a separate blank browser page so the application is never modified.
export async function compareBaseline(report,browser,baselineDirectory){
 const prior=JSON.parse(await readFile(join(baselineDirectory,"report.json"),"utf8"));
 if(prior.version!==VERSION||prior.source!==report.meta.source)throw Error("Incompatible baseline report source/version");
 const page=await browser.newPage();
 try{for(const s of report.states){
  const before=prior.states.find(v=>v.label===s.label&&v.theme===s.theme&&v.viewport.width===s.viewport.width&&v.viewport.height===s.viewport.height);
  if(!before){s.diff={status:"no matching reference"};continue;}
  if(basename(before.screenshot)!==before.screenshot||!before.screenshot.endsWith(".png"))throw Error("Invalid baseline screenshot path");
  const b64=async p=>"data:image/png;base64,"+(await readFile(p)).toString("base64");
  const result=await page.evaluate(async({a,b})=>{
   const load=async src=>{const img=new Image();img.src=src;await img.decode();return img;},[x,y]=await Promise.all([load(a),load(b)]);
   if(x.width!==y.width||x.height!==y.height)return{status:"different pixel dimensions"};
   const canvas=document.createElement("canvas");canvas.width=x.width;canvas.height=x.height;const c=canvas.getContext("2d",{willReadFrequently:true});
   c.drawImage(x,0,0);const one=c.getImageData(0,0,x.width,x.height);c.drawImage(y,0,0);const two=c.getImageData(0,0,y.width,y.height);let changed=0;
   for(let i=0;i<one.data.length;i+=4){const d=Math.max(Math.abs(one.data[i]-two.data[i]),Math.abs(one.data[i+1]-two.data[i+1]),Math.abs(one.data[i+2]-two.data[i+2]));if(d>16){changed++;two.data[i]=230;two.data[i+1]=35;two.data[i+2]=35;}else{const v=Math.round((two.data[i]+two.data[i+1]+two.data[i+2])/3*.45+140);two.data[i]=two.data[i+1]=two.data[i+2]=v;}}
   c.putImageData(two,0,0);return{status:"compared",changedPixels:changed,ratio:changed/(x.width*x.height),png:canvas.toDataURL("image/png").split(",")[1]};
  },{a:await b64(join(baselineDirectory,before.screenshot)),b:await b64(join(report.directory,s.screenshot))});
  if(result.png){const file=s.id+"-diff.png";await writeFile(join(report.directory,file),Buffer.from(result.png,"base64"));delete result.png;s.diff={...result,image:file};if(result.ratio>.01)s.findings.push(normalizeFinding({rule:"visual-change",selector:"",element:s.label,message:(result.ratio*100).toFixed(2)+"% pixels differ from the selected reference (channel tolerance 16).",rect:null,evidence:{baselineCommit:prior.commit,ratio:result.ratio}}));}else s.diff=result;
 }}finally{await page.close();}
 await report.write();
}
