import {useEffect,useRef,useState} from "react";
import {Icon,AccordionSection,Button,CollectionHeader,FieldGroup,FieldInput,FieldLabel,FieldOption,FieldSelect,FieldTextArea,Form,Layout,ListRow,MasterDetail,workspaceIndexRailScope,ChromeButton,Text,WorkspaceEmpty,WorkspacePage,type WorkspaceTabOptions} from "./ui/index.js";

type Plan={id:string;productGoal:string;targetDescription:string;constraints:string;scopeState:string;scopeRevision:string;planRevision:string;candidateId?:string};
type Entry={
 entity:"outcome"|"criterion"|"work"|"increment"|"dependency"|"evidence"|"candidate"|"gap";
 id:string;revision:string;title?:string;order?:number;intent?:string;disposition?:string;refs?:string[];
 scope?:string;prerequisitesReady?:boolean;outcomeId?:string;statement?:string;verificationBasis?:string;evidenceKind?:string;impactGeneration?:string;
 usableOutcome?:string;incrementId?:string;workId?:string;criterionIds?:string[];outcomeIds?:string[];workAcceptance?:string;
 status?:string;linkRevision?:string;operationalState?:string;objective?:string;nextAction?:string;
 predecessorWorkId?:string;successorWorkId?:string;rationale?:string;
 criterionId?:string;result?:string;observation?:string;reference?:string;subject?:string;candidateId?:string;
 identity?:string;reason?:string;action?:string;summary?:string;claimActive?:boolean;covered?:boolean;blocker?:{cause:string;resumeWhen:string;scope?:string;owner?:string;reference?:string};latestResult?:{summary:string;resultKind:string;stale?:boolean;blocker?:{cause:string;resumeWhen:string}};
 recoveryRequired?:boolean;basisChanged?:boolean;
};
type Next={kind:string;action?:string;reason?:string;workId?:string;criterionId?:string};
type Receipt=Next&{workRevision:string;workBasisRevision:string;dependencyBasis:string;claimId:string;objective:string;workAcceptance:string};
type Snapshot={projectRef:string;plan?:Plan;completion?:{complete:boolean;covered:number;total:number;included:number};next?:Next;items?:Entry[];nextCursor?:string};
type Mode="createPlan"|"updatePlan"|"adoptScope"|"putOutcome"|"putCriterion"|"putIncrement"|"attachWork"|"patchWork"|"putDependency"|"removeDependency"|"recoverClaim"|"setBlock"|"resolveBlock"|"setCandidate"|"verification"|"delivery"|"resume"|"detachWork";
type Editor={mode:Mode;id:string;record?:Entry;values:Record<string,string>};
type Task={id:string;workId:string;revision:string;title:string;status:string};
type Props={projectId:string;ready:boolean;initialWork:string;tabs:WorkspaceTabOptions;onOpenWork:(id:string)=>void;onOpenArchitecture:(id:string)=>void;onOpenNote:(id:string)=>void;onClose:()=>void};
const titles:Record<Mode,string>={createPlan:"Create plan",updatePlan:"Edit target",adoptScope:"Adopt scope",putOutcome:"Scope outcome",putCriterion:"Acceptance criterion",putIncrement:"Increment",attachWork:"Link task",patchWork:"Edit contribution",putDependency:"Add prerequisite",removeDependency:"Remove prerequisite",recoverClaim:"Recover task",setBlock:"Declare external block",resolveBlock:"Resolve blocker",setCandidate:"Select candidate",verification:"Record evidence",delivery:"Report result",resume:"Resume task",detachWork:"Detach task"};
const uuid=()=>crypto.randomUUID();
const message=(error:unknown)=>error instanceof Error?error.message:String(error);
const ids=(s:string)=>s?.split(/[\s,]+/).filter(Boolean)??[];
const label=(r:Entry)=>r.statement||r.title||r.identity||r.observation||r.reason||r.workId||r.id;
const state=(r:Entry)=>r.disposition||r.operationalState||r.status||r.verificationBasis||r.result;
const options=(...values:string[])=>values.map(v=>[v,v] as const);

export function PlanPanel({projectId,ready,initialWork,tabs,onClose,onOpenWork,onOpenArchitecture,onOpenNote}:Props){
 const [snapshot,setSnapshot]=useState<Snapshot>(),[rows,setRows]=useState<Entry[]>([]),[selected,setSelected]=useState(initialWork);
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [editor,setEditor]=useState<Editor>(),[changed,setChanged]=useState(false),[packet,setPacket]=useState<Receipt>();
 const [tasks,setTasks]=useState<Task[]>([]),[query,setQuery]=useState("");
 const request=useRef({key:"",id:""}),ticket=useRef(0),editing=useRef(false),writing=useRef(false);
 const plan=snapshot?.plan,completion=snapshot?.completion,next=snapshot?.next;
 const outcomes=rows.filter(r=>r.entity==="outcome"),criteria=rows.filter(r=>r.entity==="criterion"),increments=rows.filter(r=>r.entity==="increment");
 const work=rows.filter(r=>r.entity==="work"),edges=rows.filter(r=>r.entity==="dependency"),evidence=rows.filter(r=>r.entity==="evidence");
 const find=(id?:string)=>id?rows.find(r=>r.id===id||r.workId===id):undefined;
 const item=find(selected),candidate=find(plan?.candidateId);
 const taskName=(id?:string)=>{const w=find(id);return w?[w.workId,w.title].filter(Boolean).join(" · "):id||"Task";};
 const allow=()=>!writing.current&&(!changed||confirm("Discard unsaved plan changes?"));
 const cancel=()=>{editing.current=false;setEditor(undefined);setError("");setChanged(false);};
 const select=(id:string)=>{if(allow()){setPane("detail");cancel();setSelected(id);setNotice("");}};
 async function refresh(){
  if(!ready||editing.current)return;
  const n=++ticket.current;setLoading(true);setError("");
  const read=(view:string,cursor?:string)=>window.architect.call<Snapshot>("execution.status",{projectId,view,cursor,budgetBytes:32768});
  try{
   const root=await read("summary");
   const records:Entry[]=[];
   if(root.plan){
    for(const view of ["scope","plan","criterion"]){
     let cursor:string|undefined;
     do{
      const page=await read(view,cursor);
      if(n!==ticket.current||editing.current)return;
      if(page.projectRef!==root.projectRef||page.plan?.planRevision!==root.plan.planRevision||page.plan?.scopeRevision!==root.plan.scopeRevision)throw Error("Plan changed while reading. Refresh to see the current plan.");
      records.push(...page.items??[]);
      if(cursor&&cursor===page.nextCursor)throw Error("Invalid plan continuation");
      cursor=page.nextCursor;
     }while(cursor);
    }
   }
   if(n===ticket.current&&!editing.current){
    setSnapshot(root);setRows([...new Map(records.map(r=>[r.entity+r.id,r])).values()]);
    setPacket(current=>current&&records.some(r=>r.entity==="work"&&r.id===current.workId&&r.claimActive&&!r.recoveryRequired)?current:undefined);
   }
  }catch(e){if(n===ticket.current)setError(message(e));}finally{if(n===ticket.current)setLoading(false);}
 }
 useEffect(()=>{
  void refresh();
  let timer:number|undefined;
  const off=window.architect.onCollaborationChanged(c=>{
   if(c.projectId!==projectId||writing.current)return;
   if(editing.current){setNotice("The project changed. Your draft is preserved.");return;}
   clearTimeout(timer);timer=window.setTimeout(()=>void refresh(),150);
  });
  return()=>{off();clearTimeout(timer);ticket.current++;};
 },[projectId,ready]);
 useEffect(()=>{
  if(editor?.mode!=="attachWork")return;
  let live=true;
  const timer=setTimeout(()=>void window.architect.call<{items:Task[]}>("work.list",{projectId,query,offset:0,limit:80})
   .then(p=>{if(live)setTasks(p.items.filter(w=>w.status!=="Archived"));}).catch(e=>{if(live)setError(message(e));}),120);
  return()=>{live=false;clearTimeout(timer);};
 },[query,editor?.mode,projectId]);
 const begin=(mode:Mode,r?:Entry,defaults:Record<string,string>={})=>{
  if(!allow())return;
  setPane("detail");setNotice("");setError("");setChanged(false);setTasks([]);setQuery("");editing.current=true;
  setEditor({mode,id:r?.id||uuid(),record:r,values:{
   productGoal:plan?.productGoal??"",targetDescription:plan?.targetDescription??"",constraints:plan?.constraints??"",
   title:r?.title??"",intent:r?.intent??"",disposition:r?.disposition??"Included",order:String(r?.order??0),
   scope:r?.scope??"",statement:r?.statement??"",outcomeId:r?.outcomeId??"",verificationBasis:r?.verificationBasis??"Target",evidenceKind:r?.evidenceKind??"manual",
   usableOutcome:r?.usableOutcome??"",incrementId:r?.incrementId??"",workAcceptance:r?.workAcceptance??"",refs:r?.refs?.join("\n")??"",
   criterionIds:r?.criterionIds?.join(" ")??"",source:"Existing task",result:"Pass",resultKind:"Completed",candidateId:plan?.candidateId??"",...defaults
  }});
 };
 const values=editor?.values??{};
 function field(key:string,value:string){
  setChanged(true);setEditor(e=>e&&({...e,values:{...e.values,[key]:value}}));
 }
 function input(k:string,name:string,kind:"short"|"long"|"optional"|"order"="short"){
  return <FieldLabel className="edit-label">{name}{kind==="long"?<FieldTextArea rows={3} aria-label={name} required value={values[k]??""} onChange={e=>field(k,e.target.value)}/>:<FieldInput aria-label={name} type={kind==="order"?"number":"text"} required={kind!=="optional"} value={values[k]??""} onChange={e=>field(k,e.target.value)}/>}</FieldLabel>;
 }
 function choice(k:string,name:string,choices:ReadonlyArray<readonly [string,string]>,empty?:string){
  return <FieldLabel className="edit-label">{name}<FieldSelect aria-label={name} required={!empty} value={values[k]??""} onChange={e=>field(k,e.target.value)}>
   <FieldOption value="">{empty??"Choose…"}</FieldOption>{choices.map(([id,text])=><FieldOption key={id} value={id}>{text}</FieldOption>)}
  </FieldSelect></FieldLabel>;
 }
 function editFields({mode,record:r}:Editor){
  const reason=input("reason","Reason"),order=input("order","Order","order"),title=input("title","Title");
  switch(mode){
   case "createPlan":case "updatePlan":return <>{input("productGoal","Product goal","long")}{input("targetDescription","Delivery target","long")}{input("constraints","Constraints","optional")}{plan&&reason}</>;
   case "putOutcome":return <>{title}{input("intent","Intent","long")}{choice("disposition","Disposition",options("Included","Deferred","Excluded","Unresolved"))}{order}{input("refs","Knowledge IDs (optional)","optional")}{plan?.scopeState==="Active"&&reason}</>;
   case "putCriterion":return <>{choice("outcomeId","Outcome",outcomes.map(o=>[o.id,label(o)]))}{input("statement","Observable criterion","long")}{input("scope","Scope (component, version, environment or dataset)","optional")}{choice("verificationBasis","Verify against",options("Target","Increment"))}{choice("evidenceKind","Evidence kind",options("manual","test","artifact"))}{plan?.scopeState==="Active"&&reason}</>;
   case "putIncrement":return <>{title}{input("usableOutcome","Usable outcome","long")}{order}</>;
   case "patchWork":case "attachWork":return <>
    {mode==="attachWork"&&<>{choice("source","Task source",options("Existing task","New task"))}
     {values.source==="New task"?<>{title}{input("objective","Task objective","long")}</>:<>
      <FieldLabel className="edit-label">Find task<FieldInput aria-label="Find task" value={query} onChange={e=>{field("task","");setQuery(e.target.value);}}/></FieldLabel>
      {choice("task","Existing task",tasks.filter(t=>!find(t.id)).map(t=>[t.id,t.workId+" · "+t.title]))}
     </>}
    </>}
    {choice("incrementId","Increment",increments.map(i=>[i.id,label(i)]),"No increment")}
    {input("workAcceptance","Task acceptance","long")}
    <Text as="strong">Contributes to</Text>
    {criteria.map(c=><FieldLabel className="mcp-checkbox" key={c.id}><FieldInput type="checkbox" checked={ids(values.criterionIds).includes(c.id)} onChange={e=>field("criterionIds",(e.target.checked?[...ids(values.criterionIds),c.id]:ids(values.criterionIds).filter(k=>k!==c.id)).join(" "))}/>{label(c)}</FieldLabel>)}
    {order}{input("refs","Architecture IDs (optional)","optional")}</>;
   case "putDependency":return <>{choice("predecessorWorkId","Prerequisite",work.filter(w=>w.id!==r?.id).map(w=>[w.id,taskName(w.id)]))}{input("rationale","Why this task needs it","long")}</>;
   case "setCandidate":return <>{input("identity","Immutable identity (commit or digest)")}{input("reference","Artifact reference")}</>;
   case "verification":return <>
    <Text as="p">{r?.statement}</Text>{r?.scope&&<Text as="p">Scope · {r.scope}</Text>}
    {r?.verificationBasis==="Increment"&&choice("candidateId","Evidence subject",candidate?[[candidate.id,label(candidate)]]:[],"Current increment")}
    {values.candidateId?<Text as="p">Candidate · {candidate?.identity}</Text>:input("subject","Verified revision or build")}
    {choice("result","Observation",options("Pass","Fail","Inconclusive"))}
    {input("observation","Observed behavior","long")}{input("reference","Reproducible reference")}
    {evidence.filter(e=>e.criterionId===r?.id&&e.result==="Fail").map(e=><FieldLabel key={e.id} className="mcp-checkbox"><FieldInput type="checkbox" checked={ids(values.resolves).includes(e.id)} onChange={ev=>field("resolves",(ev.target.checked?[...ids(values.resolves),e.id]:ids(values.resolves).filter(k=>k!==e.id)).join(" "))}/>Resolves · {e.observation}</FieldLabel>)}
   </>;
   case "delivery":return <>{choice("resultKind","Result",options("Completed","Partial","Blocked","Failed","Interrupted","checkpoint"))}{input("summary","Result summary","long")}{values.resultKind!=="Completed"&&input("nextAction","Next action","long")}{values.resultKind==="Blocked"&&<>{input("cause","Cause")}{input("resumeWhen","Resume when")}</>}{input("resultBasis","Output revision or artifact (optional)","optional")}</>;
   case "setBlock":return <>{input("reason","Cause")}{input("resumeWhen","Resume when")}{input("owner","Owner","optional")}{input("scope","Scope","optional")}{input("reference","Reference","optional")}</>;
   case "resume":return input("claimId","Claim ID");
   default:return <>{r&&<Text as="p">{label(r)}</Text>}{reason}</>;
  }
 }
 function operation({id,record:r,mode:op,values:v}:Editor){
  const revision=r?.revision,order=Number(v.order),reason=v.reason||undefined;
  switch(op){
   case "createPlan":case "updatePlan":return {op,id:plan?.id??id,productGoal:v.productGoal,targetDescription:v.targetDescription,constraints:v.constraints,reason};
   case "adoptScope":return {op,reason};
   case "putOutcome":return {op,id,revision,title:v.title,intent:v.intent,disposition:v.disposition,order,refs:ids(v.refs),reason};
   case "putCriterion":return {op,id,revision,scope:v.scope,outcomeId:v.outcomeId,statement:v.statement,verificationBasis:v.verificationBasis,evidenceKind:v.evidenceKind,reason};
   case "putIncrement":return {op,id,revision,title:v.title,usableOutcome:v.usableOutcome,order};
   case "attachWork":case "patchWork":{
    const contribution={workAcceptance:v.workAcceptance,incrementId:v.incrementId||null,criterionIds:ids(v.criterionIds),order,refs:ids(v.refs)};
    if(op==="attachWork"&&v.source==="New task")return {op:"createWork",id,title:v.title,objective:v.objective,...contribution};
    const task=op==="attachWork"?tasks.find(t=>t.id===v.task):r;
    if(!task)throw Error("Choose an existing task.");
    return {op,id:task.id,revision:task.revision,linkRevision:r?.linkRevision,...contribution};
   }
   case "putDependency":return {op,id:v.edgeId,predecessorWorkId:v.predecessorWorkId,successorWorkId:id,rationale:v.rationale};
   case "setCandidate":return {op,candidate:{id,identity:v.identity,reference:v.reference}};
   case "setBlock":return {op,id,revision,linkRevision:r?.linkRevision,reason,resumeWhen:v.resumeWhen,owner:v.owner,scope:v.scope,reference:v.reference};
   case "resolveBlock":return {op,id,revision,linkRevision:r?.linkRevision,reason};
   case "detachWork":return {op,id,revision,linkRevision:r?.linkRevision,reason};
   default:return {op,id,revision,reason};
  }
 }
 async function mutate(method:string,args:Record<string,unknown>){
  if(!snapshot||writing.current)return;
  writing.current=true;setBusy(true);setError("");setNotice("");ticket.current++;setLoading(false);
  try{
   const body={...args,projectId,projectRef:snapshot.projectRef,budgetBytes:32768};
   const key=JSON.stringify([method,body]);
   if(request.current.key!==key)request.current={key,id:uuid()};
   const response=await window.architect.call<Receipt&{warnings?:string[];stale?:boolean}>("execution."+method,{...body,requestId:request.current.id});
   request.current.key="";
   cancel();
   if(method==="next"){
    if(response.kind==="Work"&&response.claimId){
     setPacket(response);setSelected(response.workId??"");
    }else setNotice([response.kind,response.action,response.reason].filter(Boolean).join(" · "));
   }else{
    if(method==="result"&&args.resultKind!=="verification"){
     if(args.resultKind==="checkpoint"&&packet)setPacket({...packet,workRevision:response.workRevision??packet.workRevision});
     else setPacket(undefined);
    }
    const change=editor?.mode;
    if(editor?.mode==="attachWork")setSelected(values.source==="New task"?editor.id:values.task);
    if(change==="putOutcome"||change==="putCriterion"||change==="putIncrement")setSelected(editor?.id??"");
    if(change==="detachWork")setSelected("");
    setNotice([response.stale?"Saved for review. The task changed during execution.":"Saved",...response.warnings??[]].join(" · "));
   }
   await refresh();
  }catch(e){setError(message(e));}finally{writing.current=false;setBusy(false);}
 }
 function save(e:Editor){
  const {mode,id,values:v,record:r}=e;
  if(mode==="resume")return mutate("next",{mode:"resume",workId:id,claimId:v.claimId});
  if(mode==="delivery"&&packet)return mutate("result",{subject:{workId:packet.workId},expectedWorkRevision:packet.workRevision,workBasisRevision:packet.workBasisRevision,dependencyBasis:packet.dependencyBasis,claimId:packet.claimId,resultKind:v.resultKind,summary:v.summary,nextAction:v.nextAction||undefined,resultBasis:v.resultBasis||undefined,blocker:v.resultKind==="Blocked"?{cause:v.cause,resumeWhen:v.resumeWhen}:undefined});
  if(mode==="verification"&&r)return mutate("result",{subject:{criterionId:id},resultKind:"verification",summary:v.observation,
    evidence:[{id:v.evidenceId,criterionId:id,criterionRevision:r.revision,scope:r.scope,evidenceKind:v.evidenceKind,result:v.result,observation:v.observation,reference:v.reference,resolves:ids(v.resolves),candidateId:v.candidateId||undefined,subject:v.candidateId?undefined:v.subject,impactGeneration:v.candidateId?undefined:r.impactGeneration}]});
  try{return mutate("update",{expectedScopeRevision:plan?.scopeRevision,operations:[operation(e)]});}catch(err){setError(message(err));}
 }
 const row=(r:Entry)=><ListRow key={r.id} data-architect-id="plan.entry" data-architect-instance={r.id} label={r.entity==="work"?taskName(r.id):label(r)} detail={state(r)} selected={item===r} onClick={()=>select(r.id)} disabled={busy}/>;
 const [filter,setFilter]=useState("");
 const [pane,setPane]=useState<"index"|"detail">("detail");
 const [group,setGroup]=useState("");
 const matches=(r:Entry)=>[label(r),r.workId,state(r)].join(" ").toLowerCase().includes(filter.trim().toLowerCase());
 const list=(text:string,entries:Entry[],mode:Mode)=>group&&group!==text?null:<><CollectionHeader label={text+" · "+entries.filter(matches).length} addLabel={titles[mode]} onAdd={()=>begin(mode)} disabled={busy||loading}/>{entries.filter(matches).map(r=><Button variant="link" className="task-row" data-architect-id="plan.entry" data-architect-instance={r.id} key={r.id} aria-pressed={item===r} title={label(r)} disabled={busy} onClick={()=>select(r.id)}><Text as="strong" className="task-row-title">{r.entity==="work"?taskName(r.id):label(r)}</Text><Text as="small" className="muted">{state(r)}</Text></Button>)}</>;
 const links=(r:Entry)=>r.refs?.map(id=><Button size="small" key={id} onClick={()=>r.entity==="outcome"?onOpenNote(id):onOpenArchitecture(id)}>{(r.entity==="outcome"?"Knowledge ":"Architecture ")+id}</Button>);
 const claimed=packet?.workId===item?.id&&packet;
 function detail(r:Entry){
  const task=r.entity==="work";
  return <>
   <Text as="h2">{task?taskName(r.id):label(r)}</Text><Layout className="task-metadata"><Layout><Text as="small">Status</Text><Text as="strong">{state(r)}</Text></Layout></Layout>
   {r.reason&&<Text as="p">{r.reason}</Text>}
   {r.entity==="outcome"&&<>
    <Text as="p">{r.intent}</Text>
    <Layout className="context-tools"><Button onClick={()=>begin("putOutcome",r)}>Edit outcome</Button>{links(r)}</Layout>
    <CollectionHeader label="Acceptance criteria" addLabel="Add criterion" onAdd={()=>begin("putCriterion",undefined,{outcomeId:r.id})}/>
    {criteria.filter(c=>c.outcomeId===r.id).map(row)}
   </>}
   {r.entity==="criterion"&&<>
    <Layout className="context-tools"><Button onClick={()=>select(r.outcomeId!)}>View outcome</Button><Button onClick={()=>begin("putCriterion",r)}>Edit criterion</Button>
    <Button variant="primary" disabled={!candidate&&r.verificationBasis==="Target"} onClick={()=>begin("verification",r,{evidenceId:uuid()})}>Record evidence</Button></Layout>
    {r.scope&&<Text as="p">Scope · {r.scope}</Text>}<Text as="p">{r.evidenceKind} · revision {r.revision} · {r.covered?"Covered by the selected candidate":r.action||"Awaiting evidence"}</Text>
    {r.verificationBasis==="Target"&&!candidate&&<Button onClick={()=>begin("setCandidate")}>Select candidate</Button>}
    {evidence.some(e=>e.criterionId===r.id)&&<AccordionSection label="Evidence history">
    {evidence.filter(e=>e.criterionId===r.id).map(e=><Layout key={e.id} as="section">
     <Text as="strong">{e.result} · {find(e.candidateId)?.identity||e.subject||"Increment"}</Text>
     <Text as="p">{e.observation}</Text><Text as="small">{e.reference}</Text>
    </Layout>)}
    </AccordionSection>}
    {work.some(t=>t.criterionIds?.includes(r.id))&&<CollectionHeader label="Contributing tasks"/>}{work.filter(t=>t.criterionIds?.includes(r.id)).map(row)}
   </>}
   {r.entity==="increment"&&<>
    <Text as="p">{r.usableOutcome}</Text>
    <Layout className="context-tools"><Button onClick={()=>begin("putIncrement",r)}>Edit increment</Button><Button onClick={()=>begin("attachWork",undefined,{incrementId:r.id})}>Link task</Button></Layout>
    {work.filter(w=>w.incrementId===r.id).map(row)}
   </>}
   {task&&<>
    <Text as="p">{r.objective}</Text>
    {r.workAcceptance&&<><Text as="h3">Task acceptance</Text><Text as="p">{r.workAcceptance}</Text></>}
    {r.nextAction&&<Text as="p">Next · {r.nextAction}</Text>}
    {r.latestResult&&<Text as="p">Last result · {r.latestResult.resultKind} · {r.latestResult.summary}{r.latestResult.stale?" · Needs review":""}</Text>}
    {r.recoveryRequired?<Text as="p">Recover this task before taking it again.</Text>:r.basisChanged&&<Text as="p">Task requirements or prerequisites changed during execution.</Text>}
    <Text as="small" className="muted">{plan?.scopeState} · Prerequisites {r.prerequisitesReady?"met":"pending"} · {r.claimActive?"Claimed":"Unclaimed"}</Text>
    {r.blocker&&<Text as="p" className="task-warning">{[r.blocker.cause,"Resume when "+r.blocker.resumeWhen,r.blocker.scope,r.blocker.owner,r.blocker.reference].filter(Boolean).join(" · ")}</Text>}
    <Layout className="context-tools">
     <Button onClick={()=>onOpenWork(r.id)}>Open task</Button><Button onClick={()=>begin("patchWork",r)}>Edit contribution</Button>
     {claimed?<Button variant="primary" onClick={()=>begin("delivery",r)}>Report result</Button>:r.claimActive?!r.recoveryRequired&&<Button disabled={!!packet} onClick={()=>begin("resume",r)}>Resume task</Button>:<Button disabled={!!packet||r.operationalState!=="Ready"||plan?.scopeState!=="Active"} onClick={()=>void mutate("next",{mode:"take",workId:r.id})}>Take task</Button>}
     {r.claimActive&&<Button onClick={()=>begin("recoverClaim",r)}>Recover task</Button>}
     {!r.blocker&&!r.claimActive&&r.status==="Open"&&<Button onClick={()=>begin("setBlock",r)}>Declare external block</Button>}
     {r.blocker&&<Button onClick={()=>begin("resolveBlock",r)}>Resolve blocker</Button>}
     {links(r)}
    </Layout>
    {claimed&&<FieldLabel className="edit-label">Claim ID for resuming<FieldInput readOnly value={claimed.claimId}/></FieldLabel>}
    {!!r.criterionIds?.length&&<CollectionHeader label="Scope & evidence"/>}{criteria.filter(c=>r.criterionIds?.includes(c.id)).map(row)}
    <CollectionHeader label="Prerequisites" addLabel="Add prerequisite" onAdd={()=>begin("putDependency",r,{edgeId:uuid()})}/>
    {edges.filter(e=>e.successorWorkId===r.id).map(e=><Layout className="context-tools" key={e.id}>
      <Button variant="link" onClick={()=>select(e.predecessorWorkId!)}>{taskName(e.predecessorWorkId)}</Button><Text>{e.rationale}</Text>
      <Button size="small" onClick={()=>begin("removeDependency",e)}>Remove prerequisite</Button>
    </Layout>)}
    <AccordionSection label="Task settings"><Button onClick={()=>begin("detachWork",r)}>Detach task</Button></AccordionSection>
   </>}
  </>;
 }
 return <WorkspacePage title="Plan" tabs={tabs} onClose={onClose} canLeave={allow} className="tasks-dialog plan-page">
  <MasterDetail label="Plan workspace" className="tasks-workspace" railScope={workspaceIndexRailScope} compactPane={pane} onCompactPaneChange={setPane}
   indexHeader={ctx=><><Text as="h2">Plan</Text>{plan&&<ChromeButton anchor="plan.add" label="Add outcome" icon="add" onClick={()=>begin("putOutcome")}/>}<ChromeButton anchor="plan.hide" label="Hide plan index" icon="previous" onClick={ctx.toggleIndex}/></>}
   index={<Layout className="collab-list" as="section" aria-label="Plan contents">
    {plan&&<Layout className="task-list-controls">
     <Layout className="task-search"><Icon name="search"/><FieldInput type="search" aria-label="Filter plan" placeholder="Search plan" value={filter} onChange={event=>setFilter(event.target.value)}/></Layout>
     <FieldSelect aria-label="Plan section" value={group} onChange={e=>setGroup(e.target.value)}><FieldOption value="">All sections</FieldOption>{["Scope","Increments","Tasks"].map(k=><FieldOption key={k} value={k}>{k}</FieldOption>)}</FieldSelect>
    </Layout>}
    <ListRow icon="tasks" label="Plan overview" selected={!item} disabled={busy} onClick={()=>select("")}/>
    {plan&&<>

     {list("Scope",outcomes,"putOutcome")}
     {list("Increments",increments,"putIncrement")}
     {list("Tasks",work,"attachWork")}
    </>}
   </Layout>}
   detailHeader={ctx=><>
    {!ctx.indexVisible&&<ChromeButton anchor="plan.show" label="Show plan index" icon={ctx.compact?"previous":"tasks"} onClick={ctx.showIndex}/>}
    <Text className="task-toolbar-id">{editor?titles[editor.mode]:item?({work:"Task",criterion:"Acceptance criterion",outcome:"Outcome",increment:"Increment",candidate:"Candidate",dependency:"Dependency",evidence:"Evidence",gap:"Gap"}[item.entity]):"Overview"}</Text>
    <Layout className="task-toolbar-actions">
     {editor?<ChromeButton anchor="plan.cancel" icon="close" label="Cancel" disabled={busy} onClick={cancel}/>:<>
      {packet&&<ChromeButton anchor="plan.current" icon="tasks" label="Current claim" disabled={busy} onClick={()=>select(packet.workId!)}/>}
      <ChromeButton anchor="plan.refresh" icon="refresh" label="Refresh plan" disabled={busy||loading||!ready} onClick={()=>void refresh()}/>
     </>}
    </Layout>
   </>}>
   <Layout as="section" className="collab-detail" key={editor?.mode||item?.id||"overview"}>
    {error&&<Text as="p" className="task-warning" role="alert">{error}</Text>}
    {notice&&<Text as="p" role="status">{notice}</Text>}
    {editor?<Form className="record-editor" onSubmit={event=>{event.preventDefault();void save(editor);}}>
      <FieldGroup disabled={busy||!ready}>{editFields(editor)}
       <Layout className="context-tools"><Button variant="primary" data-architect-id="plan.save" type="submit">{busy?"Saving…":"Save"}</Button></Layout>
      </FieldGroup>
     </Form>:!snapshot?<WorkspaceEmpty icon="tasks" loading={loading} message={loading?"Reading plan…":"Plan unavailable"}/>:!plan?
     <WorkspaceEmpty icon="tasks" message="No project plan" description="Define a delivery target and link existing tasks to measurable outcomes." action={<Button variant="primary" onClick={()=>begin("createPlan")} disabled={busy||!ready}>Create plan</Button>}/>:
     <FieldGroup disabled={busy||loading||!ready}>
      {item?detail(item):<>
      <Text as="h2">{plan.productGoal}</Text>
      <Layout className="task-metadata">
       <Layout><Text as="small">Status</Text><Text as="strong">{plan.scopeState}</Text></Layout>
       <Layout><Text as="small">Outcomes</Text><Text as="strong">{outcomes.length}</Text></Layout>
       <Layout><Text as="small">Criteria verified</Text><Text as="strong">{completion?.covered??0} / {completion?.total??0}</Text></Layout>
       <Layout><Text as="small">Tasks</Text><Text as="strong">{work.length}</Text></Layout>
      </Layout>
      <Layout className="task-next">
       <Text as="h3"><Icon name="next"/>{completion?.complete?"All criteria verified":packet?"Current task":"Next action"}</Text>
       {packet?<Button variant="link" onClick={()=>select(packet.workId!)}>{taskName(packet.workId)}</Button>:<>

      {!completion?.complete&&<Layout className="context-tools">
       <Text className="task-next-text">{[next?.action,next?.reason].filter(Boolean).join(" · ")}</Text>
       {plan.scopeState==="Draft"&&<Button variant="primary" onClick={()=>begin("adoptScope")}>Adopt scope</Button>}
       {next?.workId&&<Button onClick={()=>select(next.workId!)}>{taskName(next.workId)}</Button>}
       {next?.criterionId&&<Button onClick={()=>select(next.criterionId!)}>View criterion</Button>}
       {next?.kind==="Work"&&<Button variant={plan.scopeState==="Draft"?"secondary":"primary"} disabled={!!packet} onClick={()=>void mutate("next",{mode:"take"})}>Take next task</Button>}
      </Layout>}
       </>}
      </Layout>
      {plan.targetDescription&&<Layout className="task-objective"><Text as="h3">Delivery target</Text><Text as="p">{plan.targetDescription}</Text></Layout>}
      {selected&&!item&&<Layout className="context-tools"><Text>Task outside the plan</Text><Button onClick={()=>begin("attachWork",undefined,{task:selected})}>Link task to plan</Button></Layout>}
      <Layout className="plan-outcomes task-relations">
       <CollectionHeader label="Outcomes"/>
       {outcomes.length===0&&<Text as="p" className="muted">Add an outcome to define what the delivery must achieve.</Text>}
       {outcomes.map(o=>{
        const checks=criteria.filter(c=>c.outcomeId===o.id);
        return <AccordionSection key={o.id} label={label(o)+" · "+(o.disposition==="Included"?checks.filter(c=>c.covered).length+"/"+checks.length:o.disposition)} defaultOpen={o.disposition==="Included"&&outcomes.length<=3}>
         {o.intent&&<Text as="p">{o.intent}</Text>}
         {checks.map(row)}
         <Button size="small" onClick={()=>select(o.id)}>View outcome</Button>
        </AccordionSection>;
       })}
      </Layout>
      {!candidate&&<Layout className="context-tools"><Button onClick={()=>begin("setCandidate")}>Select candidate</Button></Layout>}
      <Layout className="task-relations"><AccordionSection label="Plan details">
       {plan.constraints&&<Text as="p">{plan.constraints}</Text>}
       {candidate&&<Layout className="context-tools"><Text>{candidate.identity} · {candidate.reference}</Text><Button onClick={()=>begin("setCandidate")}>Change candidate</Button></Layout>}
       <Text as="p" className="muted">Scope revision {plan.scopeRevision} · Plan revision {plan.planRevision}</Text>
       <Button onClick={()=>begin("updatePlan")}>Edit target</Button>
      </AccordionSection></Layout>
     </>}
    </FieldGroup>}
   </Layout>
  </MasterDetail>
 </WorkspacePage>;
}
