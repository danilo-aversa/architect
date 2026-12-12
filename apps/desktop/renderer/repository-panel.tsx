import { Icon, ModalWindow, Layout, Text, ScrollableContent, FieldLabel, FieldInput, Button, ListRow, WorkspacePage, AccordionSection, CollectionHeader, WorkspaceEmpty, Metrics, RecordToolbar } from "./ui/index.js";
import {useEffect,useMemo,useRef,useState} from "react";

type GitCommit={sha:string;parent:string|null;parents:string[];merge:boolean;subject:string;author:string;committedAt:number;message:string;messageTruncated:boolean};
type GitChange={path:string;status:string;beforeMode:string|null;afterMode:string|null;textEligible:boolean};
type GitChanges={head:string;sha:string;items:GitChange[];partial:boolean;excluded:number};
type ScanChange={path:string;kind:"added"|"modified"|"removed";hash:string|null;canPreview:boolean};
type ScanChangesPage={generation:string;sinceGeneration:string|null;added:number;modified:number;removed:number;partial:boolean;detailTruncated:boolean;nextOffset:number|null;items:ScanChange[]};
type GitPatch={path:string;patch:string;before:string|null;after:string|null};
type GitHistory={head:string;items:GitCommit[];nextOffset:number|null;partial:boolean;reason:string|null};
export type GitHead={state:string;branch:string|null;commit:string|null;detail:string;checkedAtMs:number;metadataAccess?:"ordinary"|"required"|"granted"};
type Status={watchEnabled:boolean;watchPending:boolean;watchFaulted:boolean;attached:boolean;status:string;hasSnapshot:boolean;generation:string|null;snapshotAtMs:number|null;files:number;semanticFacts:number;semanticPartialFiles:number;incompleteTextFiles:number;callSites:number;callPartialFiles:number;incompleteReferenceFiles:number;parserVersion:string;partial:boolean;errors:number;changed:number;removed:number;readBytes:number;warmCacheHits:number;elapsedMs:number;visited:number;found:number;error?:string};
type FileRef={path:string;size:number;kind:string;syntaxIssue?:string};
type Range={startByte:number;endByte:number;line:number;byteColumn:number};
type Fact={path:string;hash:string;name:string;kind:string;range:Range;declarationRange?:Range;language:string;parseStatus:string;syntaxErrors?:boolean;evidence?:"syntax"|"lexical";resolution?:{status:string;candidates?:string[];reason?:string;config?:string;partialInventory?:boolean;evidence?:string;conditional?:boolean;partialResolution?:boolean}};
type Preview={path:string;hash:string;size:number;offset:number;firstLine:number;text:string;nextOffset:number|null;changedSinceScan:boolean;generation:string};
type FileInfo={path:string;hash:string|null;generation:string;language:string|null;parseStatus:string;syntaxErrors:boolean|null;symbols:number;imports:number;calls:number;callsPartial:boolean;references:number;textTerms:number;textPartial:boolean};
const repositoryModes={files:"Files",symbols:"Symbols",imports:"Imports",calls:"Calls",references:"Type uses",text:"Text"} as const;
type Mode=keyof typeof repositoryModes;
const typeReferenceLanguages=new Set(["Rust","TypeScript","TSX"]);
const syntaxIssueLabels:Record<string,string>={
 "syntax-errors":"Syntax errors",
 "too-large":"File exceeds parser size limit",
 large:"File exceeds index size limit",
 budget:"Syntax extraction budget reached",
 partial:"Parser limits reached",
 "grammar-error":"Parser unavailable",
 "parse-timeout":"Parser timed out",
 cancelled:"Analysis cancelled",
 uninspected:"Scan read limit reached",
 changed:"File changed during scan",
 unreadable:"File could not be read",
};
const api=window.architect;
const encoder=new TextEncoder();
const formatError=(e:unknown)=>(e instanceof Error?e.message:String(e)).replace(/^(?:Error: )?Error invoking remote method 'architect:call': (?:Error: )?/,"");
type SourceLink={id:string;revision:string;name:string;path:string;startByte:number;endByte:number;state:string;choiceGroup?:string;attachment?:string;rationale?:string};
type SourcePage={items:SourceLink[];next:string|null};
function SourceLinkReview({projectId,generation,stale,onClose}:{
 projectId:string;generation:string;stale:boolean;onClose:()=>void;
}){
 const [page,setPage]=useState<SourcePage|null>(null);
 const [after,setAfter]=useState<string|null>(null);
 const [selected,setSelected]=useState<string[]>([]);
 const [saving,setSaving]=useState(false),[error,setError]=useState("");
 const [saved,setSaved]=useState(0);
 const [retry,setRetry]=useState(0);
 useEffect(()=>{
  let active=true;
  setPage(null);setError("");setSelected([]);
  void api.call<SourcePage>("architecture.source.review",{projectId,generation,after})
   .then(result=>{if(active)setPage({...result,items:result.items.sort((a,b)=>a.name.localeCompare(b.name)||a.path.localeCompare(b.path,undefined,{numeric:true})||a.startByte-b.startByte)});})
   .catch(e=>{if(active)setError(formatError(e));});
  return()=>{active=false;};
 },[projectId,generation,after,retry]);
 const verified=page?.items.filter(row=>row.state==="Verified")??[];
 const independent=verified.filter(row=>!row.choiceGroup);
 const hasChoices=independent.length<verified.length;
 const locked=stale||saving||!!error;
 function select(row:SourceLink,checked:boolean){
  setSelected(ids=>{
   if(!checked)return ids.filter(id=>id!==row.id);
   const keep=row.choiceGroup?ids.filter(id=>!verified.some(item=>item.id===id&&item.choiceGroup===row.choiceGroup)):ids;
   return [...keep,row.id];
  });
 }
 function selectIndependent(checked:boolean){
  const choices=verified.filter(row=>row.choiceGroup&&selected.includes(row.id));
  setSelected((checked?[...independent,...choices]:choices).map(row=>row.id));
 }
 async function reconnect(){
  if(!page||locked||!selected.length)return;
  const chosen=verified.filter(row=>selected.includes(row.id));
  const links=chosen.map(({id,revision})=>({id,revision}));
  setSaving(true);
  try{
   const result=await api.call<{reconnected:number}>("architecture.source.reconnect",{projectId,generation,links});
   setSaved(n=>n+result.reconnected);
   const groups=new Set(chosen.map(row=>row.choiceGroup));
   setPage({...page,items:page.items.map(row=>{
    if(selected.includes(row.id))return {...row,state:"Reconnected"};
    if(row.choiceGroup&&groups.has(row.choiceGroup))return {...row,state:"Already linked"};
    return row;
   })});
   setSelected([]);
  }catch(e){setError(formatError(e));}
  finally{setSaving(false);}
 }
 return <ModalWindow open title="Review source links" onClose={()=>{if(!saving)onClose();}} footer={<>
  <Button disabled={saving} onClick={onClose}>Close</Button>
  <Button variant="primary" disabled={locked||!selected.length} onClick={reconnect}>Reconnect selected ({selected.length})</Button>
 </>}>
  {stale&&<Text as="p" role="status">The scan changed. Close and reopen this review.</Text>}
  {error&&<><Text as="p" role="alert">{error}</Text>
   {!stale&&<Button disabled={saving} onClick={()=>setRetry(n=>n+1)}>Review again</Button>}</>}
  {!page&&!error&&<Text as="p" role="status">Checking the attached files…</Text>}
  {saved>0&&<Text as="p" role="status">Reconnected {saved} {saved===1?"source link":"source links"}. History preserved.</Text>}
  {page&&(page.items.length?<><Text as="p">Select links to identical files. Architect checks each byte range again before saving and keeps the previous revision.</Text>
   {hasChoices&&<Text as="p">Some attachments point to the same source. Choose one attachment per component and byte range. Alternatives may appear on another page.</Text>}
   {independent.length>0&&<FieldLabel className="arch-check"><FieldInput type="checkbox" disabled={locked} checked={independent.every(row=>selected.includes(row.id))} onChange={e=>selectIndependent(e.target.checked)}/>{hasChoices?"Select all without alternatives":"Select all verified"} on this page ({independent.length})</FieldLabel>}
   <ScrollableContent label="Source links">{page.items.map(row=>{
    const label=row.name+" · "+row.path+" · bytes "+row.startByte+"–"+row.endByte+
     (row.choiceGroup?" · Attachment "+row.attachment+(row.rationale?" · "+row.rationale:""):"");
    return row.state==="Verified"
     ?<FieldLabel key={row.id} className="arch-check"><FieldInput type="checkbox" disabled={locked} checked={selected.includes(row.id)} onChange={e=>select(row,e.target.checked)}/>{label}</FieldLabel>
     :<Text key={row.id} as="p"><Text as="strong">{row.state}</Text> · {label}</Text>;
   })}</ScrollableContent>
   {page.next&&<Button disabled={locked||selected.length>0} onClick={()=>setAfter(page.next)}>Next links</Button>}
  </>:<Text as="p">No source links from an earlier repository attachment.</Text>)}
 </ModalWindow>;
}
function RepositoryScanChangesDialog({projectId,generation,stale,onClose,onOpen}:{
 projectId:string;generation:string;stale:boolean;onClose:()=>void;onOpen:(path:string,hash:string)=>void;
}){
 const [page,setPage]=useState<ScanChangesPage|null>(null);
 const [offset,setOffset]=useState(0),[busy,setBusy]=useState(true),[error,setError]=useState("");
 useEffect(()=>{
  let active=true;
  setBusy(true);
  setError("");
  void api.call<ScanChangesPage>("repository.changes",{projectId,generation,offset,limit:25,budgetBytes:32768})
   .then(next=>{if(active)setPage(previous=>offset&&previous?{...next,items:[...previous.items,...next.items]}:next);})
   .catch(error=>{if(active)setError(formatError(error));})
   .finally(()=>{if(active)setBusy(false);});
  return()=>{active=false;};
 },[projectId,generation,offset]);
 return <ModalWindow open title="Index changes" onClose={onClose} footer={<Button icon="close" onClick={onClose}>Close</Button>}>
  {stale&&<Text as="p" role="status">A newer scan has finished. Reopen Index changes to see it.</Text>}
  {busy&&<Text as="p" role="status">Loading changes…</Text>}
  {error&&<Text as="p" role="alert">{error}</Text>}
  {page&&(page.sinceGeneration?<>
   <Metrics label="Observed changes" items={[{label:"Added",value:page.added},{label:"Modified",value:page.modified},{label:"Removed",value:page.removed}]}/>
   {page.partial&&<Text as="p">The comparison is incomplete. Some changes could not be verified.</Text>}
   {page.detailTruncated&&<Text as="p">The list reached its detail limit.</Text>}
   {!page.items.length&&<Text as="p">No file changes were observed.</Text>}
   <ScrollableContent label="Observed file changes">{page.items.map(change=>{
    const label=change.kind[0].toUpperCase()+change.kind.slice(1);
    const hash=change.hash;
    return change.canPreview&&hash&&!stale
     ?<ListRow key={change.path} onClick={()=>onOpen(change.path,hash)}><Text as="strong">{change.path}</Text><Text>{label}</Text></ListRow>
     :<Text as="p" key={change.path}>{change.path} · {label}</Text>;
   })}</ScrollableContent>
   {page.nextOffset!==null&&<Button icon="down" disabled={busy||stale} onClick={()=>setOffset(page.nextOffset!)}>More changes</Button>}
  </>:<Text as="p">Scan again to compare with this baseline.</Text>)}
 </ModalWindow>;
}

function SourceLines({preview,range}:{preview:Preview;range:Range|null}){
 return useMemo(()=>{
  let offset=preview.offset;
  return <ScrollableContent className="source-code" label="Source preview">{preview.text.split("\n").map((line,i)=>{
    const start=offset;const length=encoder.encode(line).length;offset+=length+1;
    const hit=range!==null&&start<range.endByte&&start+length+1>range.startByte;
    return <Layout className={hit?"source-highlight":""} key={i}><Text>{preview.firstLine+i}</Text><Text as="code">{line||" "}</Text></Layout>;
  })}</ScrollableContent>;
 },[preview,range]);
}


type LocalChangeMode = "staged" | "unstaged";
type LocalGitChange = { path: string; status: string; after: string | null; textEligible: boolean };
type LocalGitChanges = { index: string; items: LocalGitChange[]; partial: boolean; excluded: number; unavailable?: number };

function LocalGitChangesDialog({projectId, head, onClose}: {projectId: string; head: string; onClose: () => void}) {
 const [mode, setMode] = useState<LocalChangeMode>("staged");
 const [data, setData] = useState<LocalGitChanges | null>(null);
 const [patch, setPatch] = useState<Pick<GitPatch, "path" | "patch"> | null>(null);
 const [error, setError] = useState("");
 const [busy, setBusy] = useState(false);
 const ticket = useRef(0);

 useEffect(() => () => { ticket.current++; }, []);

 async function load(next: LocalChangeMode) {
  const request = ++ticket.current;
  setMode(next);
  setData(null);
  setPatch(null);
  setError("");
  setBusy(true);
  try {
   const result = await api.call<LocalGitChanges>("repository.git." + next, {projectId, head});
   if (ticket.current === request) setData(result);
  } catch (e) {
   if (ticket.current === request) setError(formatError(e));
  } finally {
   if (ticket.current === request) setBusy(false);
  }
 }

 useEffect(() => { void load("staged"); }, [projectId, head]);

 async function open(change: LocalGitChange) {
  if (!data) return;
  const request = ++ticket.current;
  setPatch(null);
  setError("");
  setBusy(true);
  try {
   const selected = await api.call<Pick<GitPatch, "path" | "patch">>("repository.git." + mode + ".patch", {
    projectId, head, index: data.index, path: change.path, after: change.after
   });
   if (ticket.current === request) setPatch(selected);
  } catch (e) {
   if (ticket.current === request) setError(formatError(e));
  } finally {
   if (ticket.current === request) setBusy(false);
  }
 }

 return <ModalWindow open title="Local Git changes" onClose={onClose} footer={<Button icon="close" onClick={onClose}>Close</Button>}>
  <RecordToolbar label="Comparison">
   <Button icon="clock" aria-pressed={mode === "staged"} onClick={() => void load("staged")}>Staged</Button>
   <Button icon="clock" aria-pressed={mode === "unstaged"} onClick={() => void load("unstaged")}>Working tree</Button>
   <Button icon="refresh" disabled={busy} onClick={() => void load(mode)}>Refresh changes</Button>
  </RecordToolbar>
  {mode === "unstaged" && <Text as="small" className="muted">Compares tracked file bytes with the index. Git filters are disabled.</Text>}
  {busy && <Text role="status">Reading changes…</Text>}
  {error && <Text role="alert">{error}</Text>}
  {data?.partial && <Text as="p" className="muted">The local inspection limit was reached.</Text>}
  {!!data?.excluded && <Text as="p" className="muted">{data.excluded} excluded index or tree entries.</Text>}
  {!!data?.unavailable && <Text as="p" className="muted">{data.unavailable} unavailable working files.</Text>}
  {data?.items.length === 0 && <Text as="p">No changes in the inspected files.</Text>}
  {data?.items.map(change => <ListRow key={change.path} selected={patch?.path === change.path}
   disabled={busy || !change.textEligible} onClick={() => void open(change)}>
   <Text as="strong">{change.path}</Text><Text className="muted">{change.status}</Text>
  </ListRow>)}
  {patch && <><Text as="h3">{patch.path}</Text>
   <ScrollableContent format="pre" label="Local file diff" className="arch-source">{patch.patch}</ScrollableContent>
  </>}
 </ModalWindow>;
}

export function RepositoryPanel({projectId,onClose}:{projectId:string;onClose:()=>void}){
 const [status,setStatus]=useState<Status|null>(null),[files,setFiles]=useState<FileRef[]>([]),[facts,setFacts]=useState<Fact[]>([]);
 const [mode,setMode]=useState<Mode>("files"),[exact,setExact]=useState(false),[query,setQuery]=useState(""),[scope,setScope]=useState<string|null>(null),[more,setMore]=useState<number|null>(null);
 const [incompleteOnly,setIncompleteOnly]=useState(false);
 const [scopedPartial,setScopedPartial]=useState(false);
 const [preview,setPreview]=useState<Preview|null>(null),[selected,setSelected]=useState<Fact|null>(null),[info,setInfo]=useState<FileInfo|null>(null);
 const [message,setMessage]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
 const [gitChangesOpen,setGitChangesOpen]=useState(false);
 const [git,setGit]=useState<GitHead|null>(null),[gitBusy,setGitBusy]=useState(false);const gitTicket=useRef(0);
 const [historyOpen,setHistoryOpen]=useState(false),[history,setHistory]=useState<GitHistory|null>(null),[historyBusy,setHistoryBusy]=useState(false),[historyError,setHistoryError]=useState(""),[commitDetail,setCommitDetail]=useState<GitCommit|null>(null);
 const historyTicket=useRef(0),diffTicket=useRef(0);
 const [historyOrder,setHistoryOrder]=useState<"first-parent"|"all-parents">("first-parent"),[parentIndex,setParentIndex]=useState(0);
 const [changes,setChanges]=useState<GitChanges|null>(null),[patch,setPatch]=useState<GitPatch|null>(null),[diffBusy,setDiffBusy]=useState(false),[diffError,setDiffError]=useState("");
 function clearDiff(){diffTicket.current++;setChanges(null);setPatch(null);setDiffBusy(false);setDiffError("");}
 function selectCommit(c:GitCommit){setCommitDetail(c);setParentIndex(0);clearDiff();}
 async function loadChanges(){
  if(!git?.commit||!commitDetail)return;const ticket=++diffTicket.current;setDiffBusy(true);setDiffError("");setPatch(null);setChanges(null);
  try{const r=await api.call<GitChanges>("repository.git.changes",{projectId,head:git.commit,sha:commitDetail.sha,order:historyOrder,parentIndex});if(ticket===diffTicket.current)setChanges(r);}catch(e){if(ticket===diffTicket.current)setDiffError(formatError(e));}finally{if(ticket===diffTicket.current)setDiffBusy(false);}
 }
 async function loadPatch(path:string){
  if(!git?.commit||!commitDetail)return;const ticket=++diffTicket.current;setDiffBusy(true);setDiffError("");setPatch(null);
  try{const r=await api.call<GitPatch>("repository.git.patch",{projectId,head:git.commit,sha:commitDetail.sha,path,order:historyOrder,parentIndex});if(ticket===diffTicket.current)setPatch(r);}catch(e){if(ticket===diffTicket.current)setDiffError(formatError(e));}finally{if(ticket===diffTicket.current)setDiffBusy(false);}
 }
 function closeHistory(){clearDiff();historyTicket.current++;setHistoryOpen(false);setHistory(null);setHistoryBusy(false);setCommitDetail(null);setHistoryError("");}
 async function loadHistory(offset=0,order=historyOrder){
  setHistoryOrder(order);
  if(!git?.commit)return;const ticket=++historyTicket.current;setHistoryOpen(true);setHistoryBusy(true);setHistoryError("");
  if(!offset){setHistory(null);setCommitDetail(null);clearDiff();}
  try{const r=await api.call<GitHistory>("repository.git.history",{projectId,head:git.commit,offset,limit:25,order});if(ticket===historyTicket.current)setHistory(old=>offset&&old?{...r,items:[...old.items,...r.items]}:r);}
  catch(e){if(ticket===historyTicket.current)setHistoryError(formatError(e));}
  finally{if(ticket===historyTicket.current)setHistoryBusy(false);}
 }
 useEffect(()=>{closeHistory();setGitChangesOpen(false);return()=>{historyTicket.current++;};},[projectId,git?.commit]);
 async function changeGitMetadataAccess(approve:boolean){
  const t=++gitTicket.current;
  setGitBusy(true);setMessage("");
  try{
   const next=await api.gitWorktreeMetadata(projectId,approve);
   if(next&&t===gitTicket.current)setGit(next);
  }catch(e){if(t===gitTicket.current)setMessage(formatError(e));}
  finally{if(t===gitTicket.current)setGitBusy(false);}
 }
 async function refreshGit(){const t=++gitTicket.current;setGitBusy(true);try{const v=await api.call<GitHead>("repository.git.head",{projectId});if(t===gitTicket.current)setGit(v);}catch(e){if(t===gitTicket.current){setGit(null);setMessage(formatError(e));}}finally{if(t===gitTicket.current)setGitBusy(false);}}
 useEffect(()=>{setGit(null);if(status?.attached&&status.status!=="unavailable")void refreshGit();return()=>{gitTicket.current++;};},[projectId,status?.attached,status?.status==="unavailable"]);
 const [scanChangesGeneration,setScanChangesGeneration]=useState<string|null>(null);
 const [reviewGeneration,setReviewGeneration]=useState<string|null>(null);
 useEffect(()=>{setScanChangesGeneration(null);setReviewGeneration(null);},[projectId]);
 const mounted=useRef(false),listTicket=useRef(0),previewTicket=useRef(0),statusTicket=useRef(0);
 async function refresh(){
   const ticket=++statusTicket.current;
   try{const s=await api.call<Status>("repository.status",{projectId});if(mounted.current&&ticket===statusTicket.current)setStatus(s);return s;}
   catch(e){if(mounted.current&&ticket===statusTicket.current)setMessage(formatError(e));return null;}
 }
 useEffect(()=>{
   mounted.current=true;let stopped=false;let timer:ReturnType<typeof setTimeout>;
   async function tick(){await refresh();if(!stopped)timer=setTimeout(tick,1000);}
   void tick();return()=>{stopped=true;mounted.current=false;clearTimeout(timer);statusTicket.current++;listTicket.current++;previewTicket.current++;};
 },[projectId]);
 const generation=status?.generation??null;
 async function load(offset=0){
   if(!generation||(mode==="text"&&!query.trim()))return;
   const ticket=++listTicket.current;setLoading(true);
   try{
     if(mode==="files"){
       const r=await api.call<{items:FileRef[];nextOffset:number|null;generation:string}>("repository.list",{projectId,query,limit:60,offset,generation,incompleteSyntaxOnly:incompleteOnly});
       if(ticket===listTicket.current){setFiles(v=>offset?[...v,...r.items]:r.items);setFacts([]);setMore(r.nextOffset);}
     }else{
       const r=await api.call<{items:Fact[];nextOffset:number|null;generation:string;partial:boolean}>("repository.semantic.search",{projectId,query,kind:mode,matchMode:exact?"exact":"contains",limit:25,offset,generation,...(scope?{path:scope}:{})});
       if(ticket===listTicket.current){setFacts(v=>offset?[...v,...r.items]:r.items);setFiles([]);setMore(r.nextOffset);setScopedPartial(!!scope&&r.partial);}
     }
   }catch(e){if(ticket===listTicket.current)setMessage(formatError(e));}
   finally{if(ticket===listTicket.current)setLoading(false);}
 }
 useEffect(()=>{
   listTicket.current++;setFiles([]);setFacts([]);setMore(null);setScopedPartial(false);setLoading(false);
   if(!generation)return;
   const timer=setTimeout(()=>void load(),180);return()=>{clearTimeout(timer);listTicket.current++;};
 },[generation,mode,query,scope,exact,incompleteOnly]);
 useEffect(()=>{
   previewTicket.current++;
   if(preview&&generation!==preview.generation){setPreview(null);setInfo(null);setSelected(null);setMessage("Repository snapshot changed. Select a current result.");}
 },[generation]);
 async function scan(full=false){
   setBusy(true);setMessage("");statusTicket.current++;
   try{setStatus(await api.call<Status>("repository.scan",{projectId,full}));}catch(e){setMessage(formatError(e));}
   finally{setBusy(false);}
 }
 async function toggleWatch(){if(!status)return;setBusy(true);setMessage("");statusTicket.current++;try{setStatus(await api.call<Status>("repository.watch",{projectId,enabled:!status.watchEnabled}));}catch(e){setMessage(formatError(e));}finally{setBusy(false);}}
 async function cancel(){try{await api.call("repository.cancel",{projectId});await refresh();}catch(e){setMessage(formatError(e));}}
 async function open(path:string,offset=0,hash?:string,fact:Fact|null=null){
   if(!generation)return;
   const ticket=++previewTicket.current;setMessage("");setPreview(null);setInfo(null);setSelected(null);
   try{
     const r=await api.call<Preview>("repository.preview",{projectId,path,offset,generation,...(hash?{hash}:{}),...(fact?{focusByte:fact.range.startByte}:{})});
     if(ticket!==previewTicket.current)return;setPreview(r);setSelected(fact);
     const meta=await api.call<FileInfo>("repository.semantic.file",{projectId,path,generation});
     if(ticket===previewTicket.current)setInfo(meta);
   }catch(e){if(ticket===previewTicket.current)setMessage(formatError(e));}
 }
 function chooseMode(next:Mode){setIncompleteOnly(false);setExact(false);setMode(next);setScope(null);setQuery("");}
 function inFile(next:Mode){if(!preview)return;setIncompleteOnly(false);setExact(false);setMode(next);setScope(preview.path);setQuery("");}
 return <WorkspacePage title="Repository" className="repository-dialog" onClose={onClose} tabs={status?.attached?{
  label:"Repository views",active:mode,
  tabs:Object.entries(repositoryModes).map(([id,label])=>({id,label})),
  onSelect(id){if(Object.hasOwn(repositoryModes,id))chooseMode(id as Mode);}
 }:undefined}>
 {!status?<Text as="p" className="muted">Loading repository status…</Text>:!status.attached?<WorkspaceEmpty icon="studio" message="No repository attached"/>:<>
<Layout className="repository-grid"><Layout as="section" aria-label="Indexed files and symbols" className="repository-list"><CollectionHeader label="Index"/>
 
 {scope&&<Layout className="context-tools"><Text as="small" className="muted">{scope}</Text><Button icon="file" onClick={()=>setScope(null)}>All files</Button></Layout>}
 <FieldLabel className="search"><Icon name="search"/><FieldInput aria-label={mode==="files"?"Search repository files":mode==="text"?"Search text terms":"Search syntax observations"} value={query} onChange={e=>setQuery(e.target.value)} placeholder={mode==="files"?"Search file paths":mode==="text"?"Enter a text term":"Search name or path"}/></FieldLabel>
 {mode!=="files"&&<><Button icon="filter" variant={exact?"primary":"secondary"} onClick={()=>setExact(!exact)}>{mode==="text"?"Exact term":"Exact name"}</Button>{!scope&&mode==="calls"&&status.callPartialFiles>0&&<Text as="small" className="muted">{status.callPartialFiles} incomplete call indexes</Text>}{!scope&&mode==="references"&&status.incompleteReferenceFiles>0&&<Text as="small" className="muted">{status.incompleteReferenceFiles} files with incomplete type uses</Text>}{!scope&&mode==="text"&&status.incompleteTextFiles>0&&<Text as="small" className="muted">{status.incompleteTextFiles} files with incomplete text indexing</Text>}</>}
 {scope&&scopedPartial&&<Text as="small" className="muted">Search results may be incomplete.</Text>}
 {files.map(f=><ListRow key={f.path} selected={preview?.path===f.path} onClick={()=>open(f.path)}><Text as="strong">{f.path}</Text><Text className="muted">{f.kind} · {f.size.toLocaleString()} B</Text>{f.syntaxIssue&&<Text className="muted">{syntaxIssueLabels[f.syntaxIssue]??"Analysis incomplete"}</Text>}</ListRow>)}
 {facts.map(f=><ListRow key={f.path+":"+f.range.startByte+":"+f.kind} selected={selected?.path===f.path&&selected.range.startByte===f.range.startByte} onClick={()=>open(f.path,0,f.hash,f)}><Text as="strong">{f.name}</Text><Text className="muted">{f.kind} · {f.path}:{f.range.line}</Text>{f.resolution&&<Text className="muted">{f.resolution.status}</Text>}</ListRow>)}
 {loading&&<Text as="small" className="muted">Loading…</Text>}{!loading&&generation&&!files.length&&!facts.length&&(mode!=="text"||query.trim())&&<Text as="p" className="muted">No matching results.</Text>}
 {more!==null&&<Button icon="down" disabled={loading} onClick={()=>load(more)}>More results</Button>}</Layout>
 <Layout as="section" className="repository-preview"> <RecordToolbar label="Index"><Button icon="refresh" variant="primary" disabled={busy||status.status==="scanning"} onClick={()=>scan()}>Scan repository</Button><Button icon="refresh" disabled={busy||status.status==="scanning"} onClick={()=>scan(true)}>Full rescan</Button><Button icon="refresh" disabled={busy||!status.hasSnapshot} onClick={toggleWatch}>{status.watchEnabled?"Disable auto refresh":"Enable auto refresh"}</Button>{status.status==="scanning"&&<Button icon="close" onClick={cancel}>Cancel scan</Button>}</RecordToolbar>
 {status.status==="scanning"&&<Text as="p" role="status">{status.visited.toLocaleString()} visited · {status.found.toLocaleString()} files</Text>}
 <AccordionSection label="Local Git" defaultOpen><Layout className="context-tools"><Button presentation="icon" aria-label="Refresh Git HEAD" title="Refresh Git HEAD" disabled={gitBusy} onClick={()=>void refreshGit()}><Icon name="clock"/></Button>{git?.commit&&<Button presentation="icon" aria-label="Copy Git commit" title="Copy Git commit" onClick={()=>void api.copyText(git.commit!).catch(e=>setMessage(formatError(e)))}><Icon name="copy"/></Button>}{git?.commit&&<Button icon="clock" disabled={gitBusy} onClick={()=>void loadHistory()}>Git history</Button>}{git?.commit&&<Button icon="github" disabled={gitBusy} onClick={()=>setGitChangesOpen(true)}>Git changes</Button>}{git?.metadataAccess==="required"&&<Button icon="check" disabled={gitBusy} onClick={()=>void changeGitMetadataAccess(true)}>Approve main repository</Button>}{git?.metadataAccess==="granted"&&<Button icon="unlink" disabled={gitBusy} onClick={()=>void changeGitMetadataAccess(false)}>Revoke Git metadata access</Button>}</Layout>{git?<><Metrics label="Local Git HEAD" items={[{label:"Branch",value:git.branch||(git.state==="detached"?"Detached HEAD":"—")},{label:"Commit",value:git.commit?.slice(0,12)||"—"}]}/><Text as="small" className="muted">{git.detail} · {new Date(git.checkedAtMs).toLocaleString()}</Text></>:<Text as="small" className="muted">{gitBusy?"Reading Git HEAD…":"Git metadata unavailable"}</Text>}</AccordionSection>
 <AccordionSection label="Index details">{preview&&<Metrics label="Repository index" items={[{label:"Status",value:status.status+(status.partial?" · partial":"")},{label:"Files",value:status.files.toLocaleString()},{label:"Syntax observations",value:status.semanticFacts.toLocaleString()},{label:"Call sites",value:status.callSites.toLocaleString()}]}/>}{status.hasSnapshot&&<Metrics label="Last scan" items={[{label:"Changed",value:status.changed},{label:"Removed",value:status.removed},{label:"Read errors",value:status.errors},{label:"Warm cache hits",value:status.warmCacheHits},{label:"Duration",value:(status.elapsedMs/1000).toFixed(2)+" s"}]}/>}{status.snapshotAtMs!==null&&<Text as="p" className="muted">Snapshot: {new Date(status.snapshotAtMs).toLocaleString()}. {status.watchEnabled?"":"Manual refresh; changes may not yet be indexed."}</Text>}
 {status.watchEnabled&&<Text as="p" className="muted">{status.watchFaulted?"Auto refresh degraded; disable and re-enable to restore notifications. Periodic reconciliation continues.":status.watchPending?"File changes pending; displayed snapshot may be stale.":"Auto refresh enabled while Architect is running."}</Text>}
 {status.partial&&<Text as="p" className="muted">Inventory is incomplete. Deletion counts are suppressed; missing paths are not proof of deletion.</Text>}
 {generation&&<Button icon="file" onClick={()=>setScanChangesGeneration(generation)}>Index changes</Button>}
 {generation&&<Button disabled={status.status==="scanning"} onClick={()=>setReviewGeneration(generation)}>Review source links</Button>}
 {(status.semanticPartialFiles>0||incompleteOnly)&&<Button aria-pressed={mode==="files"&&incompleteOnly} onClick={()=>{
  const active=mode==="files"&&incompleteOnly;
  chooseMode("files");
  setIncompleteOnly(!active);
 }}>{"Incomplete syntax ("+status.semanticPartialFiles+")"}</Button>}</AccordionSection>
{!preview&&<Metrics label="Repository index" items={[{label:"Status",value:status.status+(status.partial?" · partial":"")},{label:"Files",value:status.files.toLocaleString()},{label:"Syntax observations",value:status.semanticFacts.toLocaleString()},{label:"Call sites",value:status.callSites.toLocaleString()}]}/>}{preview?<><RecordToolbar label={<Text as="strong" title={preview.path}>{preview.path}</Text>}><Button presentation="icon" aria-label="Reload file" title="Reload file" onClick={()=>open(preview.path)}><Icon name="clock"/></Button><Button presentation="icon" aria-label="Copy" title="Copy" onClick={async()=>{try{await api.copyText(preview.text);setMessage("Preview copied");}catch(e){setMessage(formatError(e));}}}><Icon name="copy"/></Button></RecordToolbar>
 {preview.changedSinceScan?<Text as="p" className="muted">Current bytes differ from indexed snapshot. Rescan before using syntax references.</Text>:info?.hash===preview.hash&&<Layout className="context-tools">{info.language?<><Text>{info.language} · {info.parseStatus}{info.syntaxErrors?" · syntax errors":""}</Text><Button icon="file" onClick={()=>inFile("symbols")}>File symbols ({info.symbols})</Button><Button icon="file" onClick={()=>inFile("imports")}>File imports ({info.imports})</Button><Button icon="file" onClick={()=>inFile("calls")}>File calls ({info.calls})</Button>{typeReferenceLanguages.has(info.language)&&<Button icon="file" onClick={()=>inFile("references")}>File type uses ({info.references})</Button>}</>:<><Text>{info.textPartial?"Partial text index":"Text"}</Text><Button icon="file" onClick={()=>inFile("text")}>File text terms ({info.textTerms})</Button></>}</Layout>}
 {selected&&<Layout className="syntax-evidence"><Text as="strong">{selected.kind} · {selected.name}</Text><Text as="p" className="muted">Line {selected.range.line}, UTF-8 byte column {selected.range.byteColumn} · {selected.language} · {selected.parseStatus}{selected.syntaxErrors?" · recovered syntax":""}</Text>
 {selected.evidence!=="lexical"&&mode!=="imports"&&<Button icon="search" onClick={()=>{setMode("calls");setScope(null);setExact(true);setQuery(selected.name);}}>Find call sites by name</Button>}
 {typeReferenceLanguages.has(selected.language)&&mode==="symbols"&&<Button icon="search" onClick={()=>{chooseMode("references");setExact(true);setQuery(selected.name);}}>Find type uses by name</Button>}
 {mode==="references"&&<Button icon="search" onClick={()=>{chooseMode("symbols");setExact(true);setQuery(selected.name);}}>Find declarations by name</Button>}
 {selected.resolution&&<><Text as="p">Module path: {selected.resolution.status}. {selected.resolution.reason||(selected.resolution.config?"Configured in "+selected.resolution.config:selected.kind==="use"?selected.resolution.evidence:"Candidates from indexed paths.")}</Text>{selected.resolution.partialInventory&&<Text as="p" className="muted">Inventory incomplete.</Text>}{selected.resolution.conditional&&<Text as="small" className="muted">Conditional module declaration.</Text>}{selected.resolution.partialResolution&&<Text as="small" className="muted">Some Rust paths were unresolved or coverage was incomplete.</Text>}{selected.resolution.candidates?.map(path=><ListRow  key={path} onClick={()=>open(path)}>{path}</ListRow>)}</>}
 </Layout>}
 <SourceLines preview={preview} range={selected?.range??null}/><Layout className="context-tools"><Text>Byte {preview.offset.toLocaleString()} · {preview.size.toLocaleString()} bytes total</Text>{preview.nextOffset!==null&&<Button icon="next" onClick={()=>open(preview.path,preview.nextOffset!,preview.hash)}>Next window</Button>}</Layout></>:<WorkspaceEmpty icon="studio" message="Select a source record"/>}</Layout></Layout></>}
 {reviewGeneration&&<SourceLinkReview key={projectId+reviewGeneration} projectId={projectId} generation={reviewGeneration} stale={reviewGeneration!==generation||status?.status==="scanning"} onClose={()=>setReviewGeneration(null)}/>}
 {scanChangesGeneration&&<RepositoryScanChangesDialog key={scanChangesGeneration} projectId={projectId} generation={scanChangesGeneration} stale={scanChangesGeneration!==generation} onClose={()=>setScanChangesGeneration(null)} onOpen={(path,hash)=>{setScanChangesGeneration(null);void open(path,0,hash);}}/>}
 {gitChangesOpen&&git?.commit&&<LocalGitChangesDialog key={projectId + git.commit} projectId={projectId} head={git.commit} onClose={()=>setGitChangesOpen(false)}/>}
 {historyOpen&&<ModalWindow open title="Local Git history" onClose={closeHistory} footer={<Button icon="close" onClick={closeHistory}>Close</Button>}>
  <Layout className="context-tools"><Button icon="github" aria-pressed={historyOrder==="first-parent"} disabled={historyBusy} onClick={()=>void loadHistory(0,"first-parent")}>First parent</Button><Button icon="github" aria-pressed={historyOrder==="all-parents"} disabled={historyBusy} onClick={()=>void loadHistory(0,"all-parents")}>All parents</Button><Text as="small" className="muted">{history?.head.slice(0,12)||git?.commit?.slice(0,12)}</Text></Layout>
  {historyError&&<Text role="alert">{historyError}</Text>}{historyBusy&&<Text role="status">Reading commits…</Text>}
  {history?.items.map(c=><ListRow key={c.sha} selected={commitDetail?.sha===c.sha} onClick={()=>selectCommit(c)}><Text as="strong">{c.subject||"(No subject)"}</Text><Text className="muted">{c.sha.slice(0,12)} · {c.author} · {new Date(c.committedAt*1000).toLocaleDateString()}{c.merge?" · Merge":""}</Text></ListRow>)}
  {history?.partial&&<Text as="small" className="muted">{history.reason}</Text>}
  {history?.nextOffset!==null&&history?.nextOffset!==undefined&&<Button icon="down" disabled={historyBusy} onClick={()=>void loadHistory(history.nextOffset!)}>More commits</Button>}
  {commitDetail&&<><RecordToolbar label={commitDetail.sha.slice(0,12)}><Button presentation="icon" aria-label="Copy history commit" title="Copy history commit" onClick={()=>void api.copyText(commitDetail.sha).catch(e=>setHistoryError(formatError(e)))}><Icon name="copy"/></Button><Button icon="file" disabled={diffBusy} onClick={()=>void loadChanges()}>Changed files</Button></RecordToolbar><ScrollableContent format="pre" label="Commit message" className="arch-source">{commitDetail.message}</ScrollableContent>{commitDetail.messageTruncated&&<Text as="small">Message truncated</Text>}{commitDetail.parents.length>1&&<Layout className="context-tools">{commitDetail.parents.map((id,i)=><Button key={i} aria-pressed={i===parentIndex} onClick={()=>{setParentIndex(i);clearDiff();}}>Parent {i+1} · {id.slice(0,12)}</Button>)}</Layout>}</>}
  {diffError&&<Text role="alert">{diffError}</Text>}{diffBusy&&<Text role="status">Reading commit changes…</Text>}
  {changes&&<><Text as="h3">Changed files ({changes.items.length})</Text>{(changes.partial||changes.excluded>0)&&<Text as="small" className="muted">{changes.partial?"Incomplete comparison. ":""}{changes.excluded>0?changes.excluded+" excluded or unsupported entries":""}</Text>}
  {changes.items.map(c=><ListRow key={c.path} selected={patch?.path===c.path} disabled={diffBusy||!c.textEligible} onClick={()=>void loadPatch(c.path)}><Text as="strong">{c.path}</Text><Text className="muted">{c.status} · {c.beforeMode||"—"} → {c.afterMode||"—"}</Text></ListRow>)}</>}
  {patch&&<><Text as="h3">{patch.path}</Text><ScrollableContent format="pre" label="Local commit diff" className="arch-source">{patch.patch||"No textual changes"}</ScrollableContent></>}
 </ModalWindow>}
 <Text as="p" role="status">{message||status?.error}</Text></WorkspacePage>
}
