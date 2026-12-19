import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type KeyboardEvent as ReactKeyboardEvent} from "react";
import {Accordion,Button,FieldInput,FieldLabel,FieldSelect,FieldOption,FieldTextArea,MarkdownView,Layout,Text,WorkspaceEmpty,CollectionScrollRegion,CollectionArticle,CollectionHeading} from "./ui/index.js";
import {OutlineIcon as Icon,type OutlineIconName as IconName} from "./ui/index.js";
import {ChromeButton} from "./ui/index.js";
import {prefKey} from "./ui/index.js";
import {assignedIds,readCoordination} from "./ui/index.js";
import {utf8Bytes,queryText,listKeyboard,searchEscape,focusOverviewSearch,taskContext} from "./overview-interaction.js";
import {MasterDetail,workspaceIndexRailScope} from "./ui/index.js";

type Work={id:string;projectId:string;workId?:string;title:string;objective:string;status:string;nextAction:string;owner:string;area:string;priority:string;links:string;revision:string|null};
type Page<T>={items:T[];nextOffset:number|null};
type GithubTarget={kind:"issues"|"commits";key:string;repositoryId:string;externalId:string};
type ArchitectureLink={id:string;relation:string;rationale:string;archived:boolean;entityId:string;name:string;kind:string;status:string;entityArchived:boolean};
type GithubLink=GithubTarget&{id:string;repositoryName:string;recordKind:string;archivedAt:string|null;observation:{title:string;state:string;url:string;updatedAt:string}|null};
type Props={onOpenPlan:(id:string)=>void;projectId:string;ready:boolean;onDirty:(value:boolean)=>void;onBusy:(value:boolean)=>void;initialWorkId?:string;initialStatus?:string;initialNewWork?:boolean;onOpenArchitecture:(id:string,archived:boolean)=>void;onOpenGithub:(target?:GithubTarget,workId?:string)=>void;onOpenChat:(id:string)=>void};
type Sort="priority"|"status"|"id"|"title";
type View={query:string;status:string;priority:string;owner:string;area:string;sort:Sort;selection:string|null;collapsed:boolean;listTop:number;detailTops:Record<string,number>};
const statuses=["Open","In progress","Done","Archived"];
const priorities=["Low","Normal","High","Urgent"];
const priorityRank:Record<string,number>={Urgent:0,High:1,Normal:2,Low:3};
const statusRank:Record<string,number>={"In progress":0,Open:1,Done:2,Archived:3};
const authored=["title","objective","status","priority","owner","area","nextAction","links"] as const;
const fieldLimits={title:512,objective:4096,owner:256,area:256,nextAction:4096,links:4096} as const;
const fieldNames={title:"Title",objective:"Objective",owner:"Owner",area:"Area",nextAction:"Next action",links:"References"};
function oversized(w:Work|null){return w?(Object.keys(fieldLimits) as Array<keyof typeof fieldLimits>).filter(k=>utf8Bytes(w[k])>fieldLimits[k]):[];}
function changedWork(w:Work|null,base:Work|null){if(!w)return false;const b=base??{title:"",objective:"",status:"Open",priority:"Normal",owner:"",area:"",nextAction:"",links:""};return authored.some(k=>w[k]!==b[k]);}
const api=()=>window.architect;
const reason=(e:unknown)=>e instanceof Error?e.message:String(e);
const defaults:View={query:"",status:"",priority:"",owner:"",area:"",sort:"priority",selection:null,collapsed:false,listTop:0,detailTops:{}};
const keyFor=(p:string)=>prefKey(p)+":tasks-v1";
function readView(p:string):View{try{const v=JSON.parse(localStorage.getItem(keyFor(p))||"null");if(!v)return {...defaults,detailTops:{}};return {query:typeof v.query==="string"?queryText(v.query):"",status:statuses.includes(v.status)?v.status:"",priority:priorities.includes(v.priority)?v.priority:"",owner:typeof v.owner==="string"?v.owner:"",area:typeof v.area==="string"?v.area:"",sort:["priority","status","id","title"].includes(v.sort)?v.sort:"priority",selection:typeof v.selection==="string"?v.selection:null,collapsed:v.collapsed===true,listTop:Math.max(0,Number(v.listTop)||0),detailTops:v.detailTops&&typeof v.detailTops==="object"?v.detailTops:{}};}catch{return {...defaults,detailTops:{}};}}
function initialView(p:Props){const v=readView(p.projectId);if(p.initialStatus!==undefined){v.status=statuses.includes(p.initialStatus)?p.initialStatus:"";v.query="";v.priority="";v.owner="";v.area="";v.listTop=0;}if(p.initialWorkId)v.selection=p.initialWorkId;if(p.initialNewWork)v.listTop=0;return v;}
function blank(p:string):Work{return {id:crypto.randomUUID(),projectId:p,title:"",objective:"",status:"Open",nextAction:"",owner:"",area:"",priority:"Normal",links:"",revision:null};}
function tone(state:string){return ["Done","Free"].includes(state)?"success":["In progress","Busy"].includes(state)?"info":["Urgent","High","Reserved"].includes(state)?"warning":state==="Suspended"?"muted":"neutral";}
function State({label}:{label:string}){return <Text className="task-state" data-tone={tone(label)}><Text className="task-dot" aria-hidden="true"/>{label}</Text>;}
function Priority({value}:{value:string}){return <Text className="task-priority" data-tone={tone(value)}>{value==="High"||value==="Urgent"?<Icon name={value==="Urgent"?"warning":"up"}/>:value==="Low"?<Icon name="down"/>:null}{value||"Normal"}</Text>;}
function Tool({anchor,label,icon,onClick,disabled=false,pressed,expanded}:{anchor:string;label:string;icon:IconName;onClick:()=>void;disabled?:boolean;pressed?:boolean;expanded?:boolean}){return <ChromeButton anchor={anchor} label={label} icon={icon} onClick={onClick} disabled={disabled} pressed={pressed} expanded={expanded}/>;}
function Empty({icon="tasks",children,action}:{icon?:IconName;children:ReactNode;action?:ReactNode}){return <Layout className="task-empty"><Icon name={icon}/><Text>{children}</Text>{action}</Layout>;}
function compare(a:Work,b:Work,sort:Sort){
 const id=(a.workId||a.id).localeCompare(b.workId||b.id,undefined,{numeric:true});
 const status=(statusRank[a.status]??9)-(statusRank[b.status]??9),priority=(priorityRank[a.priority]??9)-(priorityRank[b.priority]??9);
 return sort==="id"?id:sort==="title"?a.title.localeCompare(b.title)||id:sort==="status"?status||priority||id:Number(["Done","Archived"].includes(a.status))-Number(["Done","Archived"].includes(b.status))||priority||status||id;
}
async function readWorkPage(projectId:string,query:string,status:string,start=0){
 const rows=new Map<string,Work>();let offset=start;
 for(let i=0;i<20;i++){const p=await api().call<Page<Work>>("work.list",{projectId,query,status,offset,limit:Math.min(80,160-rows.size)});
 if(!Array.isArray(p?.items))throw Error("Invalid task list");
 for(const w of p.items)if(rows.size<160||rows.has(w.id))rows.set(w.id,w);
 if(p.nextOffset===null)return {items:[...rows.values()],nextOffset:null};
 if(!Number.isSafeInteger(p.nextOffset)||p.nextOffset<=offset)throw Error("Invalid task continuation");offset=p.nextOffset;if(rows.size>=160)return {items:[...rows.values()],nextOffset:offset};
 }return {items:[...rows.values()],nextOffset:offset};
}
function useLinks<T extends {id:string}>(method:string,projectId:string,recordId:string,enabled:boolean,extra:Record<string,unknown>,version:number){
 const [rows,setRows]=useState<T[]>([]),[next,setNext]=useState<number|null>(null),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const seq=useRef(0),lastArgs=useRef("");const argsKey=JSON.stringify(extra);
 async function load(offset=0){const t=++seq.current;setBusy(true);setError("");try{const r=await api().call<Page<T>>(method,{projectId,...extra,offset,limit:20});if(!Array.isArray(r?.items))throw Error("Invalid links response");if(t===seq.current){setRows(v=>offset?[...new Map([...v,...r.items].map(x=>[x.id,x])).values()]:r.items);setNext(r.nextOffset);setLoaded(true);}}catch(e){if(t===seq.current)setError(reason(e));}finally{if(t===seq.current)setBusy(false);}}
 useEffect(()=>{const key=JSON.stringify([projectId,recordId,argsKey,version]);if(lastArgs.current!==key){lastArgs.current=key;setLoaded(false);setRows([]);setNext(null);setError("");}if(enabled)void load();else setBusy(false);return()=>{seq.current++;};},[projectId,recordId,enabled,argsKey,version]);
 return {rows,next,loaded,busy,error,load};
}
function LinkFeedback({loaded,busy,error,empty,retry}:{loaded:boolean;busy:boolean;error:string;empty:boolean;retry:()=>void}){return error?<Empty icon="warning" action={<Button size="small" onClick={retry}>Retry</Button>}>{error}</Empty>:!loaded||busy&&empty?<Text className="task-muted" role="status">Loading…</Text>:empty?<Text className="task-muted">No linked records</Text>:null;}
function AssignedChats({projectId,workId,enabled,onOpen}:{projectId:string;workId:string;enabled:boolean;onOpen:(id:string)=>void}){
 const [value,setValue]=useState<Awaited<ReturnType<typeof readCoordination>>|null>(null),[error,setError]=useState(""),[version,retry]=useState(0);
 useEffect(()=>{if(!enabled)return;let live=true,seq=0;const load=()=>{const t=++seq;void readCoordination(projectId).then(v=>{if(live&&t===seq){setValue(v);setError("");}}).catch(e=>{if(live&&t===seq)setError(reason(e));});};setValue(null);setError("");load();const off=api().onCollaborationChanged(c=>{if(c.projectId===projectId)load();});return()=>{live=false;off();};},[projectId,enabled,version]);
 const assigned=value?.slots.filter(s=>assignedIds(s)?.includes(workId))||[];
 return <Layout className="task-links">{error?<Empty icon="warning" action={<Button size="small" onClick={()=>retry(v=>v+1)}>Retry</Button>}>{error}</Empty>:!value?<Text className="task-muted" role="status">Loading assignments…</Text>:<>
 {assigned.map(s=><Button className="task-link-row" variant="link" data-architect-id="tasks.assignment" data-architect-instance={s.id} key={s.id} onClick={()=>onOpen(s.id)}><Icon name="chat"/><Text><Text as="strong">{s.label}</Text>{s.area&&<Text as="small">{s.area}</Text>}</Text><State label={s.availability}/><Icon name="next"/></Button>)}
 {!assigned.length&&<Text className="task-muted">{value.complete?"No recorded assignments":"No assignments found in available data"}</Text>}
 {!value.complete&&<Text className="task-warning" role="status">Assignment coverage incomplete</Text>}
 </>}</Layout>;
}
function ArchitectureLinks({projectId,workId,enabled,onOpen}:{projectId:string;workId:string;enabled:boolean;onOpen:Props["onOpenArchitecture"]}){
 const link=useLinks<ArchitectureLink>("architecture.record.links",projectId,workId,enabled,{targetKind:"work",id:workId},0);
 return <Layout className="task-links"><Layout className="task-link-tools"><Tool anchor="tasks.architecture.refresh" label="Refresh architecture" icon="refresh" disabled={link.busy} onClick={()=>void link.load()}/></Layout>
 {link.rows.map(r=><Button variant="link" className="task-link-row" data-architect-id="tasks.architecture.link" data-architect-instance={r.id} key={r.id} onClick={()=>onOpen(r.entityId,r.entityArchived)}><Icon name="architecture"/><Text><Text as="strong">{r.name}</Text><Text as="small">{r.kind} · {r.relation}{r.archived||r.entityArchived?" · Archived":""}</Text>{r.rationale&&<Text as="small" className="task-rationale">{r.rationale}</Text>}</Text><Icon name="next"/></Button>)}
 <LinkFeedback loaded={link.loaded} busy={link.busy} error={link.error} empty={!link.rows.length} retry={()=>void link.load()}/>
 {link.next!==null&&<Button size="small" variant="link" disabled={link.busy} onClick={()=>void link.load(link.next!)}>Show more<Icon name="down"/></Button>}</Layout>;
}
function GithubLinks({projectId,workId,enabled,onOpen}:{projectId:string;workId:string;enabled:boolean;onOpen:Props["onOpenGithub"]}){
 const [archived,setArchived]=useState(false),[mutation,setMutation]=useState(false),[problem,setProblem]=useState("");
 const link=useLinks<GithubLink>("github.work.links",projectId,workId,enabled,{workId,includeArchived:archived},0);
 async function unlink(id:string){if(mutation||link.busy||!confirm("Archive this GitHub link?"))return;setMutation(true);setProblem("");try{await api().call("github.work.unlink",{projectId,id});await link.load();}catch(e){setProblem(reason(e));}finally{setMutation(false);}}
 return <Layout className="task-links"><Layout className="task-link-tools"><Tool anchor="tasks.github.add" label="Link GitHub record" icon="add" disabled={mutation} onClick={()=>onOpen(undefined,workId)}/><Tool anchor="tasks.github.refresh" label="Refresh GitHub links" icon="refresh" disabled={link.busy||mutation} onClick={()=>void link.load()}/><Tool anchor="tasks.github.archived" label={archived?"Hide archived links":"Include archived links"} icon="archive" pressed={archived} disabled={mutation} onClick={()=>setArchived(v=>!v)}/></Layout>
 {link.rows.map(r=><Layout className="task-linked-record" key={r.id}><Button variant="link" className="task-link-row" data-architect-id="tasks.github.link" data-architect-instance={r.id} disabled={!r.observation||mutation} onClick={()=>onOpen(r)}><Icon name="github"/><Text><Text as="strong">{r.observation?.title||r.repositoryName+" · "+r.key}</Text><Text as="small">{r.recordKind} · {r.observation?.state||"Not in current cache"}{r.archivedAt?" · Archived":""}</Text></Text><Icon name="next"/></Button>{!r.archivedAt&&<Tool anchor={"tasks.github.unlink."+r.id} label="Archive GitHub link" icon="unlink" disabled={mutation||link.busy} onClick={()=>void unlink(r.id)}/>}</Layout>)}
 <LinkFeedback loaded={link.loaded} busy={link.busy} error={link.error||problem} empty={!link.rows.length} retry={()=>void link.load()}/>
 {link.next!==null&&<Button size="small" variant="link" disabled={link.busy} onClick={()=>void link.load(link.next!)}>Show more<Icon name="down"/></Button>}</Layout>;
}
function Objective({source}:{source:string}){const body=source.replace(/^\s*#{1,6}\s+Objective\s*(?:\r?\n|$)/i,"");return body.trim()?<MarkdownView source={body} label="Task objective" showOutline={false}/>:<Text className="task-muted">No objective recorded</Text>;}
function AreaField({label,anchor,value,onChange,multi=false,disabled=false,invalid=false}:{label:string;anchor:string;value:string;onChange:(s:string)=>void;multi?:boolean;disabled?:boolean;invalid?:boolean}){return <FieldLabel className="task-edit-field"><Text>{label}</Text>{multi?<FieldTextArea data-architect-id={anchor} aria-label={label} aria-invalid={invalid||undefined} disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}/>:<FieldInput data-architect-id={anchor} aria-label={label} aria-invalid={invalid||undefined} disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}/>}</FieldLabel>;}
function TaskRelations({record,projectId,onOpenArchitecture,onOpenGithub,onOpenChat}:{record:Work;projectId:string;onOpenArchitecture:Props["onOpenArchitecture"];onOpenGithub:Props["onOpenGithub"];onOpenChat:Props["onOpenChat"]}){
 const [opened,setOpened]=useState<string[]>([]),[copied,setCopied]=useState(false);
 return <Layout as="section" className="task-relations" aria-label="Task relationships"><Accordion label="Task relationships" multiple opened={opened} onChange={setOpened} items={[
 {id:"chats",anchor:"tasks.relations.chats",label:"Assigned chats",icon:"chat",outline:true,content:<AssignedChats projectId={projectId} workId={record.id} enabled={opened.includes("chats")} onOpen={onOpenChat}/>},
 {id:"references",anchor:"tasks.relations.references",label:"References",icon:"link",outline:true,content:record.links.trim()?<Layout className="task-references"><MarkdownView source={record.links} label="References" showOutline={false}/><Tool anchor="tasks.references.copy" label={copied?"Copied":"Copy references"} icon={copied?"check":"copy"} onClick={()=>{void api().copyText(record.links).then(ok=>{if(ok!==false)setCopied(true);}).catch(()=>setCopied(false));}}/></Layout>:<Text className="task-muted">No references recorded</Text>},
 {id:"architecture",anchor:"tasks.relations.architecture",label:"Architecture",icon:"architecture",outline:true,content:<ArchitectureLinks projectId={projectId} workId={record.id} enabled={opened.includes("architecture")} onOpen={onOpenArchitecture}/>},
 {id:"github",anchor:"tasks.relations.github",label:"GitHub",icon:"github",outline:true,content:<GithubLinks projectId={projectId} workId={record.id} enabled={opened.includes("github")} onOpen={onOpenGithub}/>}
 ]}/></Layout>;
}
export function TaskPanel(props:Props){
 const {projectId,ready,onDirty,onBusy,initialWorkId,initialNewWork,onOpenArchitecture,onOpenGithub,onOpenChat}=props;
 const [view,setView]=useState<View>(()=>initialView(props)),[compact,setCompact]=useState(false),[compactList,setCompactList]=useState(!initialWorkId&&!initialNewWork);
 const [items,setItems]=useState<Work[]>([]),[nextOffset,setNextOffset]=useState<number|null>(null),[moreLoading,setMoreLoading]=useState(false),[moreError,setMoreError]=useState(""),[loading,setLoading]=useState(true),[listError,setListError]=useState(""),[refresh,setRefresh]=useState(0),[filters,setFilters]=useState(false);
 const [record,setRecord]=useState<Work|null>(null),[draft,setDraft]=useState<Work|null>(()=>initialNewWork?blank(projectId):null),[pendingId,setPendingId]=useState<string|null>(null),[detailError,setDetailError]=useState(""),[failedId,setFailedId]=useState<string|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[conflict,setConflict]=useState(false),[saveError,setSaveError]=useState("");
 const dirty=changedWork(draft,record),invalidFields=oversized(draft);
 const listVisible=compact?compactList:!view.collapsed;
 const detailVisible=!compact||!compactList;
 const root=useRef<HTMLDivElement>(null),listRef=useRef<HTMLDivElement>(null),detailRef=useRef<HTMLDivElement>(null),heading=useRef<HTMLHeadingElement>(null);
 const mutation=useRef(false),receipt=useRef<{signature:string;id:string}|null>(null),filterPending=useRef(false);
 const latest=useRef({record,draft,dirty,busy,view,conflict,pendingId});latest.current={record,draft,dirty,busy,view,conflict,pendingId};
 const seq=useRef(0),listSeq=useRef(0),initial=useRef(false),mounted=useRef(true),restoreList=useRef(true),restoreDetail=useRef(false),focusDetail=useRef(false),listTop=useRef(view.listTop),detailTops=useRef({...view.detailTops}),persistTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 function persist(){try{const v=latest.current.view;const tops=Object.fromEntries(Object.entries(detailTops.current).slice(-30));localStorage.setItem(keyFor(projectId),JSON.stringify({...v,listTop:listTop.current,detailTops:tops}));}catch{}}
 function persistSoon(){if(persistTimer.current)clearTimeout(persistTimer.current);persistTimer.current=setTimeout(persist,100);}
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;seq.current++;listSeq.current++;if(persistTimer.current)clearTimeout(persistTimer.current);persist();};},[projectId]);
 useEffect(()=>persist(),[view]);
 useLayoutEffect(()=>{onDirty(dirty);onBusy(busy);},[dirty,busy,onDirty,onBusy]);
 useEffect(()=>{
  if(!ready){setLoading(false);setListError("Core unavailable");return;}
  const t=++listSeq.current;setLoading(true);setListError("");setMoreLoading(false);setMoreError("");setNextOffset(null);
  const timer=setTimeout(()=>{void readWorkPage(projectId,view.query,view.status).then(r=>{if(mounted.current&&t===listSeq.current){setItems(r.items);setNextOffset(r.nextOffset);setLoading(false);}}).catch(e=>{if(mounted.current&&t===listSeq.current){setListError(reason(e));setLoading(false);}});},view.query?150:0);
  return()=>{clearTimeout(timer);listSeq.current++;};
 },[projectId,ready,view.query,view.status,refresh]);
 async function loadMore(){if(nextOffset===null||loading||moreLoading)return;const t=++listSeq.current;setMoreLoading(true);setMoreError("");try{const r=await readWorkPage(projectId,view.query,view.status,nextOffset);if(mounted.current&&t===listSeq.current){setItems(v=>[...new Map([...v,...r.items].map(w=>[w.id,w])).values()]);setNextOffset(r.nextOffset);}}catch(e){if(mounted.current&&t===listSeq.current)setMoreError(reason(e));}finally{if(mounted.current&&t===listSeq.current)setMoreLoading(false);}}
 const owners=useMemo(()=>[...new Set([...items.map(w=>w.owner?.trim()||"Unassigned"),...(view.owner?[view.owner]:[])])].sort(),[items,view.owner]);
 const areas=useMemo(()=>[...new Set([...items.map(w=>w.area?.trim()||"Unspecified"),...(view.area?[view.area]:[])])].sort(),[items,view.area]);
 const shown=useMemo(()=>items.filter(w=>(!view.priority||w.priority===view.priority)&&(!view.owner||(w.owner?.trim()||"Unassigned")===view.owner)&&(!view.area||(w.area?.trim()||"Unspecified")===view.area)).sort((a,b)=>compare(a,b,view.sort)),[items,view.priority,view.owner,view.area,view.sort]);
 const hasFilters=!!(view.query||view.status||view.priority||view.owner||view.area);
 function updateFilters(patch:Partial<View>){const current=latest.current.view;if(!Object.entries(patch).some(([k,v])=>current[k as keyof View]!==v))return;if(patch.query!==undefined&&patch.query!==current.query||patch.status!==undefined&&patch.status!==current.status){listSeq.current++;setLoading(true);}if(Object.keys(patch).some(k=>k!=="sort"))filterPending.current=true;listTop.current=0;if(listRef.current)listRef.current.scrollTop=0;restoreList.current=false;setView(v=>({...v,...patch}));}
 function clearFilters(){updateFilters({query:"",status:"",priority:"",owner:"",area:""});}
 function canDiscard(){return !mutation.current&&!latest.current.busy&&(!latest.current.dirty||confirm("Discard unsaved changes?"));}
 function storeDetail(){const current=latest.current.record;if(current&&detailRef.current){delete detailTops.current[current.id];detailTops.current[current.id]=detailRef.current.scrollTop;}}
 async function choose(id:string,options:{guard?:boolean;show?:boolean;fallback?:boolean}={}){
  if(options.guard!==false&&!canDiscard())return;
  initial.current=true;storeDetail();receipt.current=null;setFailedId(null);const ticket=++seq.current;
  setPendingId(id);setDetailError("");setNotice("");setSaveError("");setConflict(false);setDraft(null);
  if(options.show!==false){restoreList.current=true;setCompactList(false);focusDetail.current=compact;}
  try{const value=await api().call<Work>("work.get",{projectId,id});if(!value||value.id!==id||value.projectId!==projectId)throw Error("Task unavailable");
   if(mounted.current&&ticket===seq.current){restoreDetail.current=true;setRecord(value);setView(v=>({...v,selection:id}));}
  }catch(e){if(mounted.current&&ticket===seq.current){if(options.fallback){setRecord(null);setView(v=>({...v,selection:null}));const first=shown.find(w=>w.id!==id);if(first){void choose(first.id,{guard:false,show:options.show});return;}}setRecord(null);setFailedId(id);setDetailError(reason(e));}}
  finally{if(mounted.current&&ticket===seq.current)setPendingId(null);}
 }
 useEffect(()=>{
  if(!ready||initial.current||initialNewWork||filterPending.current)return;
  if(initialWorkId){initial.current=true;void choose(initialWorkId,{guard:false});return;}
  if(loading||listError||!shown.length)return;
  initial.current=true;
  const preferred=view.selection;
  if(preferred&&shown.some(w=>w.id===preferred))void choose(preferred,{guard:false,show:false,fallback:true});
  else if(shown.length)void choose(shown[0].id,{guard:false,show:false});
 },[ready,loading,listError,shown,initialWorkId,initialNewWork]);
 useEffect(()=>{if(!filterPending.current||loading||listError||pendingId)return;filterPending.current=false;if(draft||mutation.current)return;if(!record||!shown.some(w=>w.id===record.id)){if(shown.length)void choose(shown[0].id,{guard:false,show:false});else{seq.current++;setRecord(null);setFailedId(null);setDetailError("");initial.current=false;}}},[loading,listError,shown,draft,pendingId,record?.id]);
 useLayoutEffect(()=>{if(!loading&&listVisible&&restoreList.current&&listRef.current){listRef.current.scrollTop=listTop.current;restoreList.current=false;}},[loading,listVisible,shown.length]);
 useLayoutEffect(()=>{if(record&&detailVisible&&restoreDetail.current&&detailRef.current){detailRef.current.scrollTop=Math.max(0,Number(detailTops.current[record.id])||0);restoreDetail.current=false;}if(record&&detailVisible&&focusDetail.current&&!pendingId){focusDetail.current=false;heading.current?.focus({preventScroll:true});}},[record?.id,detailVisible,pendingId]);
 useEffect(()=>{const off=api().onCollaborationChanged(change=>{
  if(change.projectId!==projectId||change.kind!=="work")return;
  setRefresh(v=>v+1);
  const old=latest.current.record;if(!old||old.id!==change.id||mutation.current||latest.current.busy||latest.current.pendingId)return;
  if(latest.current.draft){setConflict(true);setNotice("");return;}
  const ticket=++seq.current;
  void api().call<Work>("work.get",{projectId,id:old.id}).then(value=>{if(mounted.current&&seq.current===ticket&&!latest.current.draft&&!latest.current.busy&&latest.current.record?.id===old.id&&value?.id===old.id)setRecord(value);}).catch(e=>{if(mounted.current&&ticket===seq.current)setDetailError(reason(e));});
 });return off;},[projectId]);
 function create(){if(!ready||!canDiscard())return;receipt.current=null;setFailedId(null);initial.current=true;storeDetail();seq.current++;setPendingId(null);setRecord(null);setDraft(blank(projectId));setCompactList(false);setDetailError("");setSaveError("");setConflict(false);setNotice("");}
 function edit(){if(!record||!ready||pendingId||mutation.current)return;receipt.current=null;storeDetail();if(detailRef.current)detailRef.current.scrollTop=0;setDraft({...record});setSaveError("");setNotice("");setConflict(false);}
 function field<K extends typeof authored[number]>(k:K,value:Work[K]){setDraft(w=>w?{...w,[k]:value}:null);}
 function cancel(){if(!canDiscard())return;receipt.current=null;setDraft(null);setSaveError("");setNotice("");if(conflict&&record){void choose(record.id,{guard:false});}else setConflict(false);if(!record){const previous=shown.find(w=>w.id===view.selection)||shown[0];if(previous)void choose(previous.id,{guard:false,show:false});else if(compact)setCompactList(true);}requestAnimationFrame(()=>root.current?.querySelector<HTMLElement>(record?'[data-architect-id="tasks.edit"]':'[data-architect-id="tasks.new"]')?.focus({preventScroll:true}));}
 async function save(){
  const local=latest.current.draft;if(!local||mutation.current||latest.current.busy||latest.current.conflict||!ready||!local.title.trim()||!latest.current.dirty||oversized(local).length)return;
  mutation.current=true;setBusy(true);setSaveError("");setNotice("");
  const args={id:local.id,projectId,revision:local.revision,...Object.fromEntries(authored.map(k=>[k,local[k]]))};const signature=JSON.stringify(args),requestId=receipt.current?.signature===signature?receipt.current.id:crypto.randomUUID();receipt.current={signature,id:requestId};
  try{const v=await api().call<Work>("work.save",{...args,requestId});if(!v?.revision||v.id!==local.id||v.projectId!==projectId)throw Error("Invalid save response");
   if(mounted.current){receipt.current=null;setRecord(v);setDraft(null);setConflict(false);setView(w=>({...w,selection:v.id}));setNotice("Saved");setRefresh(n=>n+1);}
  }catch(e){if(mounted.current){const msg=reason(e);setSaveError(msg);if(/changed|conflict|revision|stale/i.test(msg))setConflict(true);}}
  finally{mutation.current=false;if(mounted.current)setBusy(false);}
 }
 function reloadRecord(){if(failedId||record)void choose(failedId||record!.id,{guard:true});}
 function copyContext(value:string,label="Copied"){void api().copyText(value).then(ok=>{if(ok===false)throw Error("Clipboard unavailable");setNotice(label);}).catch(e=>setSaveError(reason(e)));}
 useEffect(()=>{if(!draft)return;const frame=requestAnimationFrame(()=>root.current?.querySelector<HTMLTextAreaElement>(".task-title-editor textarea")?.focus({preventScroll:true}));return()=>cancelAnimationFrame(frame);},[!!draft,draft?.id]);
 useEffect(()=>{if(!notice)return;const t=setTimeout(()=>setNotice(""),2400);return()=>clearTimeout(t);},[notice]);
 useEffect(()=>{const handler=(e:KeyboardEvent)=>{if(focusOverviewSearch(e,root.current,"collaboration-panel.search-work-items.21",()=>{restoreList.current=true;setCompactList(true);setView(v=>v.collapsed?{...v,collapsed:false}:v);}))return;if(!root.current?.getClientRects().length||document.querySelector("dialog[open]"))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"&&latest.current.draft){e.preventDefault();void save();}};window.addEventListener("keydown",handler);return()=>window.removeEventListener("keydown",handler);});
 const active=draft||record,selected=record?.id,hiddenSelection=!!record&&!loading&&!listError&&!shown.some(w=>w.id===record.id);
 const filterCount=[view.priority,view.owner,view.area].filter(Boolean).length;
 return <MasterDetail label="Tasks workspace" className="tasks-workspace" rootRef={root} detailScrollRef={detailRef} indexScroll={false}
  indexLabel="Tasks" detailLabel="Task detail" detailScrollLabel="Task content"
  anchors={{root:"tasks.workspace",index:"tasks.rail",indexHeader:"tasks.rail.header",splitter:"tasks.resize",detail:"tasks.detail",detailHeader:"tasks.detail.toolbar",detailScroll:"tasks.detail.scroll",article:"tasks.record"}}
  railScope={workspaceIndexRailScope} collapsed={view.collapsed} onCollapsedChange={collapsed=>setView(v=>({...v,collapsed}))}
  compactPane={compactList?"index":"detail"} onCompactPaneChange={pane=>setCompactList(pane==="index")} onCompactChange={setCompact}
  onDetailScroll={e=>{const current=latest.current.record;if(current&&detailVisible){delete detailTops.current[current.id];detailTops.current[current.id]=e.currentTarget.scrollTop;persistSoon();}}}
  indexHeader={<><Text as="h2">Tasks</Text><Tool anchor="tasks.new" label="New task" icon="add" disabled={!ready||busy} onClick={create}/>{!compact&&<Tool anchor="tasks.hide-list" label="Hide task list" icon="previous" onClick={()=>{restoreList.current=true;setView(v=>({...v,collapsed:true}));}}/>}</>} index={<>{/* local list controls and records */}<Layout className="task-list-controls">
    <Layout className="task-search"><Icon name="search"/><FieldInput data-architect-id="collaboration-panel.search-work-items.21" aria-label="Search tasks" placeholder="Search tasks" value={view.query} onKeyDown={e=>searchEscape(e,view.query,()=>updateFilters({query:""}))} onChange={e=>updateFilters({query:queryText(e.target.value)})}/>{view.query&&<Tool anchor="tasks.search.clear" label="Clear search" icon="close" onClick={()=>updateFilters({query:""})}/>}</Layout>
    <Layout className="task-filter-bar"><FieldSelect data-architect-id="collaboration-panel.fieldselect.22" aria-label="Task status" value={view.status} onChange={e=>updateFilters({status:e.target.value})}><FieldOption value="">All statuses</FieldOption>{statuses.map(s=><FieldOption key={s}>{s}</FieldOption>)}</FieldSelect><Tool anchor="tasks.filters" label="More filters" icon="filter" pressed={filters||filterCount>0} expanded={filters} onClick={()=>setFilters(v=>!v)}/><Tool anchor="tasks.refresh" label="Refresh tasks" icon="refresh" disabled={loading||!ready} onClick={()=>setRefresh(v=>v+1)}/></Layout>
    <Layout className="task-filter-options" data-expanded={filters} inert={!filters} aria-hidden={!filters}><Layout><Layout className="task-filter-inner">
     <FieldLabel>Priority<FieldSelect data-architect-id="tasks.filter.priority" value={view.priority} onChange={e=>updateFilters({priority:e.target.value})}><FieldOption value="">All priorities</FieldOption>{priorities.map(s=><FieldOption key={s}>{s}</FieldOption>)}</FieldSelect></FieldLabel>
     <FieldLabel>Owner<FieldSelect data-architect-id="tasks.filter.owner" value={view.owner} onChange={e=>updateFilters({owner:e.target.value})}><FieldOption value="">All owners</FieldOption>{owners.map(s=><FieldOption key={s}>{s}</FieldOption>)}</FieldSelect></FieldLabel>
     <FieldLabel>Area<FieldSelect data-architect-id="tasks.filter.area" value={view.area} onChange={e=>updateFilters({area:e.target.value})}><FieldOption value="">All areas</FieldOption>{areas.map(s=><FieldOption key={s}>{s}</FieldOption>)}</FieldSelect></FieldLabel>
     <FieldLabel>Sort by<FieldSelect data-architect-id="tasks.sort" value={view.sort} onChange={e=>updateFilters({sort:e.target.value as Sort})}><FieldOption value="priority">Priority</FieldOption><FieldOption value="status">Status</FieldOption><FieldOption value="id">ID</FieldOption><FieldOption value="title">Title</FieldOption></FieldSelect></FieldLabel>
    </Layout></Layout></Layout>
    {(hasFilters||filterCount>0)&&<Layout className="task-filter-summary"><Text>{[view.status,view.priority,view.owner,view.area].filter(Boolean).join(" · ")||"Search active"}</Text><Button data-architect-id="tasks.filters.clear" size="small" variant="link" onClick={clearFilters}>Clear</Button></Layout>}
   </Layout>
   <CollectionScrollRegion viewportRef={listRef} className="task-list" data-architect-id="tasks.list" role="region" aria-label="Task list" tabIndex={0} onKeyDown={listKeyboard} aria-busy={loading||moreLoading} onScroll={e=>{if(listVisible){listTop.current=e.currentTarget.scrollTop;persistSoon();}}}>
    {loading&&!shown.length?<Layout className="task-list-loading" role="status" aria-label="Loading tasks">{Array.from({length:6},(_,i)=><Text key={i}/>)}</Layout>:listError?<Empty icon="warning" action={<Button size="small" onClick={()=>setRefresh(v=>v+1)}>Retry</Button>}>{listError}</Empty>:!shown.length?<Empty icon={hasFilters?"search":"tasks"} action={hasFilters||!detailVisible?<Button data-architect-id="tasks.empty.action" size="small" onClick={hasFilters?clearFilters:create} disabled={!ready||busy}>{hasFilters?"Clear filters":"New task"}</Button>:undefined}>{hasFilters?(nextOffset!==null?"No matches in loaded tasks":"No matching tasks"):"No tasks yet"}</Empty>:shown.map(w=><Button variant="link" className="task-row" data-architect-id="collaboration-panel.listrow.23" data-architect-instance={w.id} key={w.id} aria-pressed={pendingId?pendingId===w.id:selected===w.id} title={[w.title,w.workId,w.status,w.priority+" priority",w.owner||"Unassigned",w.area].filter(Boolean).join(" · ")} aria-label={[w.title,w.status,w.priority+" priority",w.workId,w.owner||"Unassigned",w.area].filter(Boolean).join(" · ")} disabled={busy||loading} onClick={()=>void choose(w.id)}>
     <Text as="strong" className="task-row-title">{w.title}</Text>
     <Text className="task-row-meta"><State label={w.status}/>{w.priority==="Urgent"&&<Text className="task-row-urgent" title="Urgent priority" aria-hidden="true"><Icon name="warning"/></Text>}</Text>
    </Button>)}
    {!loading&&!listError&&nextOffset!==null&&<Layout className="task-load-more"><Button data-architect-id="tasks.load-more" variant="link" disabled={moreLoading} onClick={()=>void loadMore()}>{moreLoading?"Loading…":"Show more"}<Icon name="down"/></Button><Text className="task-muted">Filters and sorting apply to loaded tasks.</Text>{moreError&&<Text className="task-warning" role="alert">{moreError}</Text>}</Layout>}
   </CollectionScrollRegion></>} detailHeader={<>
    {(compact||view.collapsed)&&<Tool anchor="tasks.show-list" label={compact?"Back to tasks":"Show task list"} icon={compact?"previous":"tasks"} onClick={()=>{if(compact){storeDetail();restoreDetail.current=true;restoreList.current=true;setCompactList(true);requestAnimationFrame(()=>listRef.current?.querySelector<HTMLElement>(".task-row[aria-pressed=true]")?.focus({preventScroll:true}));}else setView(v=>({...v,collapsed:false}));}}/>}
    {record&&!draft?<Button data-architect-id="tasks.copy-id" variant="link" className="task-toolbar-id task-id-copy" title="Copy task ID" aria-label={"Copy task ID "+(record.workId||record.id)} disabled={!!pendingId} onClick={()=>copyContext(record.workId||record.id)}>{record.workId||"Task"}</Button>:<Text className="task-toolbar-id">{active?.workId||(draft?"New task":"Tasks")}</Text>}
    {dirty&&<Text className="task-unsaved" role="status"><Text className="task-dot"/>Unsaved</Text>}{notice&&<Text className="task-saved" role="status"><Icon name="check"/>{notice}</Text>}
    <Layout className="task-toolbar-actions">{draft?<><Button data-architect-id="tasks.cancel" variant="secondary" disabled={busy} onClick={cancel}>Cancel</Button><Button data-architect-id="collaboration-panel.button.29" variant="primary" disabled={!ready||busy||conflict||!draft.title.trim()||!dirty||invalidFields.length>0} onClick={()=>void save()}><Icon name="save"/>{busy?"Saving…":"Save"}</Button></>:record?<><Tool anchor="tasks.copy-context" label="Copy task context (Markdown)" icon="copy" disabled={!!pendingId} onClick={()=>copyContext(taskContext(record),"Context copied")}/><Button data-architect-id="tasks.plan" presentation="icon" icon="map" aria-label="Plan" disabled={!ready||!!pendingId} onClick={()=>props.onOpenPlan(record.id)}/><Button data-architect-id="tasks.edit" presentation="icon" aria-label="Edit" icon="edit" disabled={!ready||!!pendingId} onClick={edit}/></>:null}</Layout>
   </>}>
    {pendingId?<Layout className="task-detail-loading"><Layout className="task-list-loading" role="status" aria-label="Loading task"><Text/><Text/><Text/></Layout></Layout>:active?<CollectionArticle key={active.id} className="task-article">
     {hiddenSelection&&!draft&&<Layout className="task-inline-notice"><Icon name="info"/><Text>Selected task is outside the current results.</Text>{hasFilters&&<Button size="small" variant="link" onClick={clearFilters}>Clear filters</Button>}</Layout>}
     {detailError&&<Layout className="task-inline-notice" data-tone="danger" role="alert"><Icon name="warning"/><Text>{detailError}</Text><Button size="small" variant="link" onClick={reloadRecord}>Reload</Button></Layout>}
     {conflict&&draft&&<Layout className="task-inline-notice" data-architect-id="tasks.conflict" data-tone="warning" role="alert"><Icon name="warning"/><Text>The task changed elsewhere. Your draft is preserved. Copy your changes before reloading the current revision.</Text><Button data-architect-id="tasks.conflict.copy" size="small" variant="link" onClick={()=>{void api().copyText(JSON.stringify(draft,null,2)).then(ok=>{if(ok!==false)setNotice("Draft copied");}).catch(e=>setSaveError(reason(e)));}}>Copy draft</Button><Button data-architect-id="tasks.conflict.reload" size="small" variant="link" onClick={reloadRecord}>Reload</Button></Layout>}
     {saveError&&!conflict&&<Layout className="task-inline-notice" data-architect-id="tasks.save.error" data-tone="danger" role="alert"><Icon name="warning"/><Text>{saveError}</Text></Layout>}
     {draft&&invalidFields.length>0&&<Layout className="task-inline-notice" data-architect-id="tasks.validation" data-tone="danger" role="alert"><Icon name="warning"/><Text>{invalidFields.map(k=>fieldNames[k]+" exceeds "+fieldLimits[k]+" UTF-8 bytes").join(" · ")}</Text></Layout>}
     {draft?<Layout  className="task-title-editor"><Text as="h2" className="overview-sr-only">Task editor</Text><FieldTextArea data-architect-id="tasks.title.edit" aria-label="Task title" placeholder="Task title" aria-invalid={invalidFields.includes("title")||undefined} value={draft.title} disabled={busy} onChange={e=>field("title",e.target.value.replace(/[\r\n]+/g," "))}/></Layout>:<CollectionHeading headingRef={heading} data-architect-id="tasks.title" tabIndex={-1}>{active.title}</CollectionHeading>}
     <Layout className="task-metadata" data-architect-id="tasks.metadata">
      {draft?<><FieldLabel>Status<FieldSelect data-architect-id="collaboration-panel.fieldselect.31" aria-label="Status" value={draft.status} disabled={busy} onChange={e=>field("status",e.target.value)}>{statuses.map(s=><FieldOption key={s}>{s}</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel>Priority<FieldSelect data-architect-id="collaboration-panel.fieldselect.32" aria-label="Priority" value={draft.priority} disabled={busy} onChange={e=>field("priority",e.target.value)}>{priorities.map(s=><FieldOption key={s}>{s}</FieldOption>)}</FieldSelect></FieldLabel><AreaField label="Owner" anchor="tasks.owner.edit" invalid={invalidFields.includes("owner")} disabled={busy} value={draft.owner} onChange={v=>field("owner",v)}/><AreaField label="Area" anchor="tasks.area.edit" invalid={invalidFields.includes("area")} disabled={busy} value={draft.area} onChange={v=>field("area",v)}/></>:<><Layout><Text as="small">Status</Text><State label={active.status}/></Layout><Layout><Text as="small">Priority</Text><Priority value={active.priority}/></Layout><Layout><Text as="small">Owner</Text><Text as="strong">{active.owner||"Unassigned"}</Text></Layout><Layout><Text as="small">Area</Text><Text as="strong">{active.area||"Unspecified"}</Text></Layout></>}
     </Layout>
     <Layout as="section" className="task-next" data-architect-id="tasks.next-action"><Text as="h3"><Icon name="next"/>Next action</Text>{draft?<FieldTextArea data-architect-id="tasks.next.edit" aria-invalid={invalidFields.includes("nextAction")||undefined} aria-label="Next action" value={draft.nextAction} disabled={busy} onChange={e=>field("nextAction",e.target.value)} placeholder="Next action"/>:active.nextAction.trim()?<Layout className="task-next-text">{active.nextAction}</Layout>:<Text className="task-muted">No next action recorded</Text>}</Layout>
     <Layout as="section" className="task-objective" data-architect-id="tasks.objective"><Text as="h3">Objective</Text>{draft?<FieldTextArea data-architect-id="tasks.objective.edit" aria-invalid={invalidFields.includes("objective")||undefined} aria-label="Objective" value={draft.objective} disabled={busy} onChange={e=>field("objective",e.target.value)} placeholder="Objective (Markdown)"/>:<Objective source={active.objective}/>}</Layout>
     {draft?<Layout as="section" className="task-objective task-edit-references"><Text as="h3">References</Text><FieldTextArea data-architect-id="tasks.references.edit" aria-invalid={invalidFields.includes("links")||undefined} aria-label="References" value={draft.links} disabled={busy} onChange={e=>field("links",e.target.value)} placeholder="References"/></Layout>:record?.revision&&<TaskRelations key={record.id+":"+record.revision} record={record} projectId={projectId} onOpenChat={onOpenChat} onOpenArchitecture={onOpenArchitecture} onOpenGithub={onOpenGithub}/>}
    </CollectionArticle>:<Layout className="task-detail-empty"><Empty icon={detailError||listError?"warning":"tasks"} action={detailError||listError&&!listVisible?<Button data-architect-id="tasks.retry-detail" size="small" onClick={()=>{if(failedId){void choose(failedId,{guard:false});return;}setDetailError("");initial.current=false;setRefresh(v=>v+1);}}>Retry</Button>:!loading&&!listError&&!items.length?<Button data-architect-id="tasks.first" variant="primary" onClick={create} disabled={!ready}>New task</Button>:undefined}>{detailError|| (loading?"Loading tasks…":listError?"Tasks unavailable":items.length?"Select a task":"No tasks yet")}</Empty></Layout>}
 </MasterDetail>;
}
