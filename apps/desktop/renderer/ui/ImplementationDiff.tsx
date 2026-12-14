import {useEffect,useRef,useState} from "react";
import {Button} from "./Buttons.js";
import {Checkbox} from "./Controls.js";
import {FieldLabel,FieldSelect,FieldOption,Layout,Text} from "./Structure.js";
import {Icon} from "./Icon.js";
import {PrototypeImage,PrototypeComparison} from "./Workspace.js";

export type ImplementationIdentity={application?:{version?:string;build?:string|null;commit?:string|null};designId?:string;revision?:string;rootHash?:string;scenario?:string;screen?:string;theme:string;viewport:{width:number;height:number};packaged?:boolean};
export type ImplementationGroup={id:string;category:string;anchor:string;instance?:string|null;owner?:{id:string;path:string;revision?:string;locked?:boolean};reference?:string|null;confidence:string;status:string;match:string;action:string;changes:{property:string;observed:unknown;expected:unknown}[]};
export type ImplementationRequest={action:string;projectId:string;id?:string;revision?:string;productScenario?:string;scenario?:string|null;theme?:string;viewport?:string;parameters?:Record<string,string>|null;steps?:unknown[];journey?:string|null;mappings?:unknown[];fixtureMatch?:boolean;intent?:string;baselineReportId?:string;reportId?:string;groupId?:string;image?:string;category?:string;verificationOnly?:boolean;refresh?:boolean;offset?:number;limit?:number;budgetBytes?:number};
export type ImplementationReport={id:string;product:ImplementationIdentity;target:ImplementationIdentity;createdAt:string;status:string;reason?:string;productRole:string;intent:string;fixtureMatch:boolean;request:Omit<ImplementationRequest,"action"|"projectId">;coverage:{matched:number;ambiguous:number;unmatched:number;limited:boolean;productAnchors?:number;targetAnchors?:number};pixel?:{ratio:number;exactRatio:number;changedPixels:number}|null;groupCount:number;verification?:{status:string;reason?:string;matched:number;remaining:number};targetStale?:boolean;referenceBuildChanged?:boolean;items?:ImplementationGroup[];nextOffset?:number|null;total?:number};
export type ImplementationReply=Omit<Partial<ImplementationReport>,"items">&{items?:ImplementationGroup[]|ImplementationReport[]|{id:string;status:string}[];hex?:string;mime?:string;application?:ImplementationIdentity["application"]};
export type ImplementationDiffHost=(request:ImplementationRequest)=>Promise<ImplementationReply>;
const scenarios=[["overview","Overview"],["work-items","Tasks"],["chat-coordinator","Coordinator"],["chronology","Chronology"],["knowledge","Knowledge"],["documents","Documents"],["registers","Registers"],["architecture","Architecture"],["repository","Repository"],["github","GitHub"],["ui-ux-gallery","Lab gallery"],["ui-ux","Lab component"],["ui-ux-catalogue","Lab library"],["ui-ux-data-table","Lab table"],["ai-local","AI local"],["ai-remote","AI remote"],["ai-inspector","Context inspector"],["settings","Settings"],["archive","Archive"]];
function preferred(name:string,parameters?:Record<string,string>){
 const key=parameters?.screen??parameters?.acquiredPage??"";
 if(scenarios.some(([v])=>v===key))return key;
 const value=(key+" "+name).toLowerCase();
 for(const [k,re] of [["work-items",/\btasks?\b|work.items/],["ui-ux-catalogue",/\blibrary\b|catalogue/],["ui-ux-gallery",/\bgallery\b|designs/],["chat-coordinator",/coordinator/],["chronology",/chronology/],["documents",/documents/],["registers",/registers/],["knowledge",/knowledge/],["repository",/repository/],["github",/github/],["architecture",/architecture/],["settings",/settings/],["archive",/archive/],["overview",/overview|dashboard/]] as const)if(re.test(value))return k;
 return "overview";
}
const buildLabel=(v:ImplementationIdentity)=>v.application?.build?"Build "+v.application.build+(v.application.commit?" · "+v.application.commit.slice(0,8):""):"Installed renderer "+(v.application?.version??"");
const display=(v:unknown)=>typeof v==="string"?v:v==null?"—":JSON.stringify(v);
const asReport=(r:ImplementationReply)=>r as ImplementationReport;
export function ImplementationDiffPanel({projectId,id,revision,name,theme,parameters,onClose,onOpenSource}:{projectId:string;id:string;revision:string;name:string;theme:"dark"|"light";parameters?:Record<string,string>;onClose:()=>void;onOpenSource?:(id:string)=>void}){
 const host=window.architect.implementationDiff;
 const [productScenario,setProductScenario]=useState(()=>preferred(name,parameters)),[viewport,setViewport]=useState("1320x850"),[fixtureMatch,setFixtureMatch]=useState(false),[intent,setIntent]=useState("review");
 const [saved,setSaved]=useState<ImplementationReport[]>([]),[prior,setPrior]=useState(""),[report,setReport]=useState<ImplementationReport|null>(null),[items,setItems]=useState<ImplementationGroup[]>([]),[next,setNext]=useState<number|null>(null),[category,setCategory]=useState(""),[selected,setSelected]=useState<ImplementationGroup|null>(null);
 const [mode,setMode]=useState<"split"|"product"|"prototype"|"difference">("split"),[pictures,setPictures]=useState<Record<string,string>>({}),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[verificationItems,setVerificationItems]=useState<{id:string;status:string}[]>([]);
 const epoch=useRef(0),readEpoch=useRef(0),imageEpoch=useRef(0);
 const profile=JSON.stringify(parameters??{});
 const loadSaved=async()=>{const r=await host({action:"list",projectId,id,limit:24});setSaved((r.items??[]) as ImplementationReport[]);};
 useEffect(()=>{let active=true;void host({action:"list",projectId,id,limit:24}).then(r=>{if(active)setSaved((r.items??[]) as ImplementationReport[]);}).catch(e=>{if(active)setError(String(e));});return()=>{active=false;++epoch.current;++readEpoch.current;++imageEpoch.current;};},[projectId,id,revision,profile,theme]);
 function receive(r:ImplementationReport){
  ++readEpoch.current;++imageEpoch.current;setReport(r);setItems(r.items??[]);setNext(r.nextOffset??null);setSelected(null);setPictures({});setMode("split");setCategory("");setVerificationItems([]);
 }
 async function run(candidate=false){
  if(busy)return;
  const baseline=candidate?saved.find(r=>r.id===prior):null;if(candidate&&!baseline)return;
  const ticket=++epoch.current;setBusy(true);setError("");setNotice("");
  try{
   const request:ImplementationRequest=baseline?{...baseline.request,action:"run",projectId,baselineReportId:baseline.id,limit:16}:{action:"run",projectId,id,revision,productScenario,theme,viewport,parameters:parameters??null,fixtureMatch,intent,refresh:true,limit:16};
   const r=asReport(await host(request));
   if(ticket===epoch.current){receive(r);void loadSaved().catch(e=>setNotice(String(e)));}
  }catch(e){if(ticket===epoch.current)setError(String(e));}finally{if(ticket===epoch.current)setBusy(false);}
 }
 async function openSaved(){
  if(!prior||busy)return;const ticket=++epoch.current;setBusy(true);setError("");
  try{const r=asReport(await host({action:"read",projectId,reportId:prior,limit:16}));if(ticket===epoch.current)receive(r);}
  catch(e){if(ticket===epoch.current)setError(String(e));}finally{if(ticket===epoch.current)setBusy(false);}
 }
 useEffect(()=>{
  if(!report)return;
  const ticket=++readEpoch.current;setSelected(null);
  void host({action:"read",projectId,reportId:report.id,category:category||undefined,limit:16}).then(r=>{
   if(ticket===readEpoch.current){setItems((r.items??[]) as ImplementationGroup[]);setNext(r.nextOffset??null);}
  }).catch(e=>{if(ticket===readEpoch.current)setError(String(e));});
  if(report.verification)void host({action:"read",projectId,reportId:report.id,verificationOnly:true,limit:64}).then(r=>{if(ticket===readEpoch.current)setVerificationItems((r.items??[]) as {id:string;status:string}[]);}).catch(e=>{if(ticket===readEpoch.current)setError(String(e));});
  return()=>{++readEpoch.current};
 },[report?.id,category,projectId]);
 useEffect(()=>{
  if(!report)return;
  const ticket=++imageEpoch.current;const kinds=mode==="split"?["product","prototype"]:[mode];setPictures({});
  void Promise.all(kinds.map(async image=>[image,await host({action:"image",projectId,reportId:report.id,image,groupId:selected?.id})] as const)).then(values=>{
   if(ticket===imageEpoch.current)setPictures(Object.fromEntries(values.filter(([,r])=>typeof r.hex==="string").map(([k,r])=>[k,r.hex!])));
  }).catch(e=>{if(ticket===imageEpoch.current)setError(String(e));});
  return()=>{++imageEpoch.current};
 },[report?.id,mode,selected?.id,projectId]);
 async function more(){
  if(!report||next==null)return;const ticket=readEpoch.current,offset=next;setNext(null);
  try{const r=await host({action:"read",projectId,reportId:report.id,category:category||undefined,offset,limit:16});
   if(ticket===readEpoch.current){setItems(old=>[...old,...(r.items??[]) as ImplementationGroup[]]);setNext(r.nextOffset??null);}
  }catch(e){if(ticket===readEpoch.current){setError(String(e));setNext(offset);}}
 }
 async function copyHandoff(){
  if(!report)return;
  try{const instruction={tool:"ui_implementation_diff",action:"read",reportId:report.id,offset:0,limit:16,notes:"Read every page. Use exact source owner/reference when available. Unmatched and unverified are review items. Re-run the exact request against a candidate installation with baselineReportId. For repository-acquired designs use acquire_prototype plan/diff for actual source reconciliation."};if(!await window.architect.copyText(JSON.stringify(instruction,null,2)))throw Error("Copy failed");setNotice("MCP handoff copied");}catch(e){setError(String(e));}
 }
 const picture=(k:string,label:string)=>pictures[k]?<PrototypeImage key={report?.id+":"+k+":"+selected?.id} mime="image/png" hex={pictures[k]} alt={label}/>:<Text role="status">Loading evidence…</Text>;
 return <Layout className="design-viewer-comparison" aria-label="Implementation differences">
  <Layout className="context-tools"><Text as="strong">Implementation diff</Text><Button presentation="icon" aria-label="Close implementation differences" onClick={onClose}><Icon name="close"/></Button></Layout>
  <Layout className="context-tools">
   <FieldSelect aria-label="Installed screen" value={productScenario} disabled={busy} onChange={e=>setProductScenario(e.target.value)}>{scenarios.map(([key,label])=><FieldOption key={key} value={key}>{label}</FieldOption>)}</FieldSelect>
   <FieldSelect aria-label="Implementation viewport" value={viewport} disabled={busy} onChange={e=>setViewport(e.target.value)}>{["850x580","1024x640","1320x850","1920x1080"].map(v=><FieldOption key={v} value={v}>{v.replace("x"," × ")}</FieldOption>)}</FieldSelect>
   <FieldSelect aria-label="Comparison intent" value={intent} disabled={busy} onChange={e=>setIntent(e.target.value)}><FieldOption value="review">Review</FieldOption><FieldOption value="implementation">Implementation target</FieldOption></FieldSelect>
   <Checkbox label="Equivalent fixture state" checked={fixtureMatch} disabled={busy} onChange={setFixtureMatch}/>
   <Button icon="view" disabled={busy} onClick={()=>void run()}>{busy?"Comparing…":"Compare installed"}</Button>
  </Layout>
  {saved.length>0&&<Layout className="context-tools"><FieldSelect aria-label="Saved implementation report" value={prior} disabled={busy} onChange={e=>setPrior(e.target.value)}><FieldOption value="">Saved reports</FieldOption>{saved.map(r=><FieldOption value={r.id} key={r.id}>{buildLabel(r.product)} · r{r.target.revision} · {r.product.scenario} · {r.productRole==="candidate"?"Candidate":"Reference"}</FieldOption>)}</FieldSelect><Button disabled={!prior||busy} onClick={()=>void openSaved()}>Open</Button><Button disabled={!prior||busy} onClick={()=>void run(true)}>Verify candidate</Button></Layout>}
  {busy&&<Text role="status">Rendering isolated installed and prototype views…</Text>}
  {error&&<Text role="alert">{error}</Text>}{notice&&<Text role="status">{notice}</Text>}
  {report&&<><Layout className="context-tools"><Text as="small">{buildLabel(report.product)} → r{report.target.revision} · {report.target.theme} · {report.target.viewport.width} × {report.target.viewport.height}</Text><Button icon="copy" onClick={()=>void copyHandoff()}>Copy MCP handoff</Button></Layout>
   {(report.targetStale||report.referenceBuildChanged)&&<Text role="status">{report.targetStale?"Historical design revision. ":""}{report.referenceBuildChanged?"Reference belongs to a different installed build.":""}</Text>}
   {report.status!=="compared"?<Text role="status">{report.reason??"No uniquely mapped elements; review correspondence."}</Text>:<Layout className="context-tools"><Text as="small">{report.coverage.matched} matched · {report.coverage.unmatched+report.coverage.ambiguous} unresolved correspondence{report.coverage.limited?" · limited coverage":""}{report.pixel?" · "+(report.pixel.ratio*100).toFixed(2)+"% visual difference":""}</Text>{!report.fixtureMatch&&<Text as="small">Fixture equivalence not established</Text>}</Layout>}
   <Layout className="context-tools"><Button aria-pressed={mode==="split"} onClick={()=>setMode("split")}>Side by side</Button><Button aria-pressed={mode==="product"} onClick={()=>setMode("product")}>{report.productRole==="candidate"?"Candidate":"Installed"}</Button><Button aria-pressed={mode==="prototype"} onClick={()=>setMode("prototype")}>Prototype</Button>{report.pixel&&<Button aria-pressed={mode==="difference"} onClick={()=>setMode("difference")}>Difference</Button>}</Layout>
   {mode==="split"?<PrototypeComparison>{picture("product",report.productRole==="candidate"?"Candidate":"Installed")}{picture("prototype","Prototype")}</PrototypeComparison>:picture(mode,mode==="product"?"Installed":mode==="prototype"?"Prototype":"Pixel difference")}
   {report.verification&&<Layout className="arch-block"><Text as="strong">Candidate verification</Text><Text>{report.verification.status==="compared"?report.verification.matched+" previously detected groups match · "+report.verification.remaining+" unresolved":report.verification.reason}</Text>{verificationItems.slice(0,12).map(v=><Text key={v.id} as="small">{v.id} · {v.status}</Text>)}</Layout>}
   <Layout className="context-tools"><Text as="strong">Changes</Text><FieldSelect aria-label="Difference category" value={category} onChange={e=>setCategory(e.target.value)}>{[["","All"],["geometry","Geometry"],["appearance","Appearance"],["structure","Structure"],["behavior","Behavior"]].map(([key,label])=><FieldOption key={key} value={key}>{label}</FieldOption>)}</FieldSelect></Layout>
   {items.length===0&&<Text role="status">No differences among the observed mapped properties in this filter. Unmatched states and untested behavior are not certified.</Text>}
   <Layout className="arch-block">{items.map(g=><Layout key={g.id} className="arch-block"><Button aria-pressed={selected?.id===g.id} onClick={()=>{setSelected(g);setMode("split");}}>{g.anchor}{g.instance?" · "+g.instance:""} · {g.category}{g.status==="needs-review"?" · Review":""}</Button>{selected?.id===g.id&&<><Text>{g.action}</Text>{g.owner&&<Layout className="context-tools"><Text as="small">{g.owner.path}{g.owner.revision?" · r"+g.owner.revision:""}</Text>{onOpenSource&&g.owner.id!==id&&<Button icon="next" onClick={()=>onOpenSource(g.owner!.id)}>Open owner</Button>}</Layout>}{g.changes.map((c,i)=><Layout key={i}><Text as="small">{c.property}</Text><Text>{display(c.observed)} → {display(c.expected)}</Text></Layout>)}</>}</Layout>)}</Layout>
   {next!=null&&<Button onClick={()=>void more()}>More differences</Button>}
  </>}
 </Layout>;
}
