import {ChronologyPanel} from "./chronology-panel.js";
import {RuntimeSettings,OverviewDashboard as Overview, WorkspaceExperienceProvider, SpatialContractProvider, type DrawerTarget} from "./ui/index.js";
import { PickerShortcutSetting, type PrototypeHost, renderComposition, workspaceComposition, chronologyComposition, linkCompositionSource, type StudioDocument, ArchitectShell, RecordTitleInput, ScrollableContent, Layout, Text, Form, FieldGroup, FieldLabel, FieldInput, FieldSelect, FieldOption, FieldTextArea, NavButton, ConnectionDot, Button, ButtonGroup, ListRow, Icon, ShellSurface, ModalWindow, WorkspacePage, Panel, type WorkspaceTabOptions, StatusBadge, statusTone, WorkspaceNavigation, useWorkspaceNavigation, AccordionSection, ActionMenu, MarkdownEditorLayout, MarkdownView, DocumentationWorkspace, DocumentReader, TreeView, RecordIndexRegion, CollectionHeader, WorkspaceEmpty, Switch, RecordBody, RecordToolbar } from "./ui/index.js";
import {useCallback,useEffect,useMemo,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {ContextPanel} from "./context-panel";
import type {McpStatus,TunnelStatus,TunnelSettings} from "./local-mcp";
import {PlanPanel} from "./plan-panel.js";
import {CollaborationPanel} from "./collaboration-panel";
import {RegisterPanel,type RegisterTarget} from "./register-panel";
import {RepositoryPanel} from "./repository-panel";
import {ArchitecturePanel} from "./architecture-panel";
import {DocumentsPanel} from "./documents-panel";
import {KnowledgeCollectionsDialog,knowledgeCollectionOptions,knowledgeCollectionTree,orderedRecords,type IndexRecord,listKnowledgeCollections,type KnowledgeCollection,type NoteCollectionPosition} from "./knowledge-collections";
import {GithubPanel} from "./github-panel";
import {JanitorPanel} from "./janitor-panel";
import type {JanitorStatus,JanitorPolicy} from "./janitor-panel";
type Project={id:string;name:string;root:string|null;sequence:string;updatedAt:string};
import {ContentBlockCard,ContentBlockEditor,type ContentBlockEdit} from "./content-blocks.js";

type Note={blockEdits?:ContentBlockEdit[];id:string;projectId:string;title:string;kind:string;summary:string;body:string;provenance:string;visibility:string;revision:string|null;archived:boolean;updatedAt?:string;occurredOn?:string|null;ruleArea?:string|null;collectionId?:string|null};
type KnowledgeLink={id:string;relation:string;rationale:string;archived:boolean;entityId:string;name:string;kind:string;status:string;entityArchived:boolean};
type DecisionCandidate={id:string;title:string;revision:string};
type DecisionLink={id:string;predecessorId:string;successorId:string;rationale:string;createdAt:string;correctedAt:string|null;correction:string|null;other:DecisionCandidate&{archived:boolean}};
type TimelineItem={id:string;title:string;kind:string;summary:string;provenance:string;archived:boolean;date:string|null;superseded:boolean;sourceUrl?:string|null};
type Page<T>={items:T[];nextOffset:number|null};type History={revision:string;updatedAt:string;archived:boolean};
type ReviewReceipt={review:true;project:string;fresh:boolean;changed:number;backup:string};
declare global{interface Window{architect:PrototypeHost&{runtime:<T=unknown>(projectId:string,action:string,args?:unknown)=>Promise<T>;openDocumentLink?:(url:string)=>Promise<void>;captureUiScreen?:(input:{scenario:string;theme:"dark"|"light";viewport:string;interactive?:boolean})=>Promise<{opened?:boolean;createdAt?:string;scenario:string;version:string;mime?:string;hex?:string;imageSize?:{width:number;height:number};theme?:string;source?:string}>;windowAction:(action:"minimize"|"maximize"|"close"|"fullscreen"|"state")=>Promise<void|{maximized:boolean;fullscreen:boolean}>;call:<T=any>(m:string,p?:Record<string,unknown>)=>Promise<T>;gitWorktreeMetadata:(projectId:string,approve:boolean)=>Promise<import("./repository-panel.js").GitHead|null>;chooseRoot:()=>Promise<string|null>;importUiDesignPack:(p:string)=>Promise<{version:string;created:{id:string}[];skipped:string[]}>;importUiBundle:(p:string)=>Promise<{imported:number;skipped:number;relationships:number;skippedRelationships:number;assets:number}|null>;exportUiBundle:(p:string)=>Promise<{exported:boolean;entities:number;history:number;relationships:number;assets:number;includedAssets:boolean}|null>;importUiEvidence:(p:string)=>Promise<{hash:string;caption:string;observations:string;theme:string;viewport:string}|null>;importUiImage:(p:string)=>Promise<{hash:string;mime:string;width:number;height:number;size:number}|null>;exportPortableProject:(id:string,versionId?:string)=>Promise<{exported:boolean;bytes?:number}>;importPortableProject:()=>Promise<{imported:boolean;project:Project}|null>;exportProject:(id:string)=>Promise<{exported:boolean}>;importRegister:(p:string,delimiter:string)=>Promise<{register:{id:string};registers?:Array<{id:string}>;rows:number;imported:boolean}|null>;exportRegister:(p:string,r:string)=>Promise<{exported:boolean;rows?:number}>;importDocument:(p:string)=>Promise<{document:{id:string;projectId:string;title:string;summary:string;revision:string|null;archived:boolean;origin?:string|null};alreadyImported:boolean;sections?:number}|null>;confirmAction?:(message:string)=>boolean;dialogTheme?:(theme:string)=>void;assetFile:()=>Promise<{name:string;hex:string}|null>;reviewZip:(action:"export"|"import",projectId?:string,file?:File)=>Promise<{exported:true;files:number}|ReviewReceipt|null>;recordsZip:(action:"export"|"import",projectId:string,file?:File)=>Promise<ReviewReceipt|{exported:number}|{changed:number;created:number;unchanged:number}|null>;recordMarkdown:(action:"export"|"import",title:string,body?:string)=>Promise<string|true|null>;exportDocument:(p:string,d:string)=>Promise<{exported:boolean}>;dataPath:()=>Promise<string>;storageInfo:()=>Promise<{root:string;paths:Record<string,string>;locator:string;notice?:string}>;janitorStatus:()=>Promise<JanitorStatus>;janitorRun:()=>Promise<JanitorStatus>;janitorPolicy:(value:JanitorPolicy)=>Promise<JanitorStatus>;storageChange:(category:string)=>Promise<{opened:boolean}>;backup:()=>Promise<{saved:boolean;bytes?:number;projects?:number}>;restoreCopy:()=>Promise<{restored:boolean;directory:string;projects:number;bytes:number}|null>;openRestored:()=>Promise<{opened:boolean}>;openWorkspace:()=>Promise<{opened:boolean}>;copyText:(text:string)=>Promise<boolean>;githubDetail:(p:string,request:Record<string,unknown>)=>Promise<unknown>;githubSync:(p:string,request:Record<string,unknown>)=>Promise<unknown>;githubForgetToken:(p:string)=>Promise<boolean>;githubDetach:(p:string,revision:string)=>Promise<{detached:boolean}>;workerList:(p:string,mode:"local"|"remote")=>Promise<McpStatus[]>;workerEnable:(p:string,scope:Record<string,unknown>,mode:"local"|"remote")=>Promise<McpStatus>;workerDisable:(id:string)=>Promise<boolean>;tunnelStatus:()=>Promise<TunnelStatus>;tunnelChoose:()=>Promise<string|null>;tunnelConfigure:(input:TunnelSettings)=>Promise<TunnelStatus>;tunnelAction:(action:"start"|"stop"|"restart")=>Promise<TunnelStatus>;onTunnelStatus:(fn:(s:TunnelStatus)=>void)=>()=>void;mcpSelectProject:(projectId:string|null)=>Promise<{errors:string[]}>;mcpStatus:(mode?:"local"|"remote")=>Promise<McpStatus>;mcpEnable:(p:string,w:boolean,scope?:{editPlanningAccess?:boolean;collaboration:boolean;planShared?:boolean;registerId:string|null;registerWrite:boolean;remoteAcknowledged?:boolean;repositoryScope?:string|null;rememberRepository?:boolean;architectureShared?:boolean;architectureWrite?:boolean;uiLab?:boolean;documentId?:string|null;documentWrite?:boolean;direction?:boolean;githubScope?:string|null;githubEvidence?:boolean},mode?:"local"|"remote")=>Promise<McpStatus>;mcpDisable:(mode?:"local"|"remote")=>Promise<McpStatus>;onMcpStatus:(fn:(s:McpStatus)=>void)=>()=>void;onArchitectureChanged:(fn:(change:{projectId:string;id:string;kind?:string;revision:string;fromId:string|null})=>void)=>()=>void;onCollaborationChanged:(fn:(change:{projectId:string;kind:"work"|"chat";id:string;revision:string;retiredConversationId?:string})=>void)=>()=>void;onDocumentChanged:(fn:(change:{projectId:string;documentId:string;id:string;revision:string})=>void)=>()=>void;onRegisterChanged:(fn:(change:{projectId:string;registerId:string;rowId?:string;columnId?:string;revision?:string})=>void)=>()=>void;onKnowledgeChanged:(fn:(change:{projectId:string;id:string;revision:string})=>void)=>()=>void;onUnavailable:(fn:()=>void)=>()=>void}}}
const api=window.architect;
if(api.confirmAction)window.confirm=message=>api.confirmAction!(String(message??""));
const kinds=["Note","Requirement","Feature","Decision","Problem","Solution","Glossary","Event","Rule"];
const fresh=(p:string):Note=>({id:crypto.randomUUID(),projectId:p,title:"",kind:"Note",summary:"",body:"",provenance:"Declared",visibility:"Local",revision:null,archived:false});
const date=(v?:string)=>v?new Date(v).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"}):"Not saved";

function transferError(error:unknown,operation:"import"|"export"|"restore"|"backup"|"open"|"storage"){
 const text=error instanceof Error?error.message:String(error);
 const reason=text.replace(/^(?:Error: )?Error invoking remote method 'architect:[^']+': (?:Error: )?/,"");
 if(reason.startsWith("Lab source integrity check failed")){
  if(operation==="backup")return "Backup not saved. Lab source integrity check failed. Keep your earlier backups.";
  if(operation==="storage")return "Storage unchanged. Lab source integrity check failed. Keep your earlier backups.";
  if(operation==="restore")return "Lab source integrity check failed. Choose an intact backup.";
 }
 if(!/^Reference image (?:checksum|metadata) mismatch$/.test(reason))return reason;
 if(operation==="backup"||operation==="export"||operation==="storage")return reason+". Reimport the original image, then try again.";
 if(operation==="restore")return reason+". Choose an intact backup.";
 return reason+". Choose an intact copy of the "+(operation==="open"?"workspace.":"project.");
}

function App(){
 const requestLeave=useWorkspaceNavigation();
 const [basePage,setBasePage]=useState<"overview"|"knowledge">("overview");
 const [connections,setConnections]=useState<Partial<Record<"local"|"remote",McpStatus>>>({});
 const [lastRequest,setLastRequest]=useState<Record<string,{mode:string;at:string}>>({});
 const [projects,setProjects]=useState<Project[]>([]),[project,setProject]=useState<Project|null>(null),[projectMore,setProjectMore]=useState<number|null>(null);
 const [notes,setNotes]=useState<IndexRecord[]>([]),[query,setQuery]=useState(""),[archive,setArchive]=useState(false);
 const [notesPending,setNotesPending]=useState(false),[notesError,setNotesError]=useState("");
 const [collections,setCollections]=useState<{projectId:string;items:KnowledgeCollection[]}|null>(null);
 const [collectionSelection,setCollectionSelection]=useState<{projectId:string;value:string}|null>(null);
 const [collectionDialog,setCollectionDialog]=useState<string|null>(null);
 const [notePosition,setNotePosition]=useState<{noteId:string;value:NoteCollectionPosition}|null>(null);
 const [positionReload,setPositionReload]=useState(0);
 const positionRequest=useRef(0);
 const collectionFilter=collectionSelection?.projectId===project?.id?collectionSelection?.value??"":"";
 const activeCollections=collections?.projectId===project?.id?collections?.items:undefined;
 const collectionChoices=useMemo(()=>knowledgeCollectionOptions(activeCollections??[]),[activeCollections]);
 const [previewId,setPreviewId]=useState<string|null>(null);
 const [readingEdit,setReadingEdit]=useState(false),[searchOpen,setSearchOpen]=useState(false);
 const [knowledgeCaret,setKnowledgeCaret]=useState<{id:string;offset:number}>();
 const [note,setNote]=useState<Note|null>(null),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState(""),[ready,setReady]=useState(false);
 const [planTarget,setPlanTarget]=useState<string|null>(null);
 const [collaborationOpen,setCollaborationOpen]=useState(false),[registersOpen,setRegistersOpen]=useState(false),[repositoryOpen,setRepositoryOpen]=useState(false),[architectureOpen,setArchitectureOpen]=useState(false),[documentsOpen,setDocumentsOpen]=useState(false),[githubOpen,setGithubOpen]=useState(false);
 const [contextSection,setContextSection]=useState<"local"|"remote"|"inspector"|"explorer">("local");
 const [contextOpen,setContextOpen]=useState(false),[mcpActive,setMcpActive]=useState(false),[remoteActive,setRemoteActive]=useState(false);

 useEffect(()=>{
  let live=true;
  const receive=(s:McpStatus)=>{
   if(!live||s.workerSlotId)return;
   setConnections(v=>({...v,[s.mode]:s}));
   if(s.mode==="local")setMcpActive(s.active);else setRemoteActive(s.active);
   if(s.projectId&&s.lastSuccess){
    const id=s.projectId,at=s.lastSuccess;
    setLastRequest(v=>v[id]?.at>=at?v:{...v,[id]:{mode:s.mode,at}});
   }
  };
  const unsubscribe=api.onMcpStatus(receive);
  for(const mode of ["local","remote"] as const)void api.mcpStatus(mode).then(receive).catch(()=>{});
  return()=>{live=false;unsubscribe();};
 },[]);
 const [modal,setModal]=useState<"new"|"edit"|"settings"|null>(null),[name,setName]=useState(""),[root,setRoot]=useState<string|null>(null),[dataPath,setDataPath]=useState(""),[storageInfo,setStorageInfo]=useState<{root:string;paths:Record<string,string>;locator:string}|null>(null);
 const [backupBusy,setBackupBusy]=useState(false),[backupResult,setBackupResult]=useState(""),[restored,setRestored]=useState<{directory:string;projects:number}|null>(null);
 const [sidebarExpanded,setSidebarExpanded]=useState(false),[chatPage,setChatPage]=useState(false);
 const [windowExpanded,setWindowExpanded]=useState(false);
 useEffect(()=>{
  let alive=true,sequence=0;
  const refresh=()=>{
   const request=++sequence;
   void api.windowAction("state").then(state=>{if(alive&&request===sequence&&state)setWindowExpanded(state.maximized||state.fullscreen);}).catch(()=>{});
  };
  refresh();window.addEventListener("resize",refresh);window.addEventListener("focus",refresh);
  return()=>{alive=false;window.removeEventListener("resize",refresh);window.removeEventListener("focus",refresh);};
 },[]);
 useEffect(()=>{const shortcut=(e:KeyboardEvent)=>{if(e.key==="F11"&&!e.repeat){e.preventDefault();void api.windowAction("fullscreen").catch(err=>setError(String(err)));}};window.addEventListener("keydown",shortcut);return()=>window.removeEventListener("keydown",shortcut);},[]);
 const [theme,setTheme]=useState(()=>localStorage.getItem("architect-theme")||"dark"),[history,setHistory]=useState<History[]|null>(null),[historyMore,setHistoryMore]=useState<number|null>(null),[old,setOld]=useState<Note|null>(null);
 useEffect(()=>{api.dialogTheme?.(theme);},[theme]);
 useEffect(()=>{
  const appearance=(event:StorageEvent)=>{if(event.key==="architect-theme"&&(event.newValue==="dark"||event.newValue==="light"))setTheme(event.newValue);};
  window.addEventListener("storage",appearance);
  return()=>window.removeEventListener("storage",appearance);
 },[]);
 const listReq=useRef(0),detailReq=useRef(0),linkReq=useRef(0);
 const draftVersion=useRef(0),blockEditorOpen=useRef(false);
 const onBlockEditingChange=useCallback((editing:boolean)=>{
  blockEditorOpen.current=editing;
  if(editing)draftVersion.current++;
 },[]);
 const sharedNoteDraftNotice="AI updated this record. Reload before saving; your draft is preserved.";
 const selectionDraftNotice="Kept changes made while the record was loading.";
 const [links,setLinks]=useState<{noteId:string;items:KnowledgeLink[];nextOffset:number|null}|null>(null),[linksBusy,setLinksBusy]=useState(false);
 const [architectureDomain,setArchitectureDomain]=useState<"model"|"ui">("model");
 const [acquiredSource,setAcquiredSource]=useState<{projectId:string;document:StudioDocument}|null>(null);
 const [workFilter,setWorkFilter]=useState<string|undefined>(undefined),[chatFilter,setChatFilter]=useState<string|undefined>(undefined),[newWork,setNewWork]=useState(false),[overviewRouteEpoch,setOverviewRouteEpoch]=useState(0);
 const [chatTarget,setChatTarget]=useState<string|null>(null);
 const [architectureTarget,setArchitectureTarget]=useState<{id:string;archived:boolean}|null>(null);
 const [documentTarget,setDocumentTarget]=useState<{id:string;sectionId?:string}|null>(null),[workTarget,setWorkTarget]=useState<string|null>(null);
 const [githubTarget,setGithubTarget]=useState<{kind:"issues"|"commits";key:string;repositoryId:string;externalId:string}|null>(null),[githubWork,setGithubWork]=useState<string|null>(null);
 function openGithub(target?:{kind:"issues"|"commits";key:string;repositoryId:string;externalId:string},workId?:string){setCollaborationOpen(false);setWorkTarget(null);setGithubTarget(target||null);setGithubWork(workId||null);setGithubOpen(true);}
 function openWorkFromGithub(id:string){setGithubOpen(false);setGithubTarget(null);setGithubWork(null);setWorkTarget(id);setChatPage(false);setCollaborationOpen(true);}
 function openArchitecture(id:string,archived:boolean){setArchitectureDomain("model");setDocumentsOpen(false);setCollaborationOpen(false);setDocumentTarget(null);setWorkTarget(null);setArchitectureTarget({id,archived});setArchitectureOpen(true);}
 function openExternal(kind:"document"|"section"|"work",id:string,documentId?:string){setArchitectureOpen(false);setArchitectureTarget(null);if(kind==="work"){setWorkTarget(id);setChatPage(false);setCollaborationOpen(true);}else{setDocumentTarget({id:kind==="document"?id:documentId!,sectionId:kind==="section"?id:undefined});setDocumentsOpen(true);}}
 function openRegisterReference(target:RegisterTarget){
  if(target.targetKind==="note"&&!discard())return;
  setRegistersOpen(false);
  if(target.targetKind==="note"){
   setBasePage("knowledge");setArchive(target.archived);void selectNote(target.id,true);
  }else if(target.targetKind==="entity"){
   openArchitecture(target.id,target.archived);
   if(target.kind==="UI pattern")setArchitectureDomain("ui");
  }else if(target.targetKind==="chat"){
   setWorkTarget(null);setChatTarget(target.id);setChatPage(true);setCollaborationOpen(true);
  }else openExternal(target.targetKind,target.id,target.documentId);
 }
 const [decisions,setDecisions]=useState<{noteId:string;items:DecisionLink[];nextOffset:number|null;superseded:boolean}|null>(null),[decisionBusy,setDecisionBusy]=useState(false);
 const [correctionTarget,setCorrectionTarget]=useState<string|null>(null),[correctionReason,setCorrectionReason]=useState("");
 const [candidateQuery,setCandidateQuery]=useState(""),[candidates,setCandidates]=useState<Page<DecisionCandidate>|null>(null),[successor,setSuccessor]=useState<DecisionCandidate|null>(null),[reason,setReason]=useState(""),[shareReason,setShareReason]=useState(false),[linkId,setLinkId]=useState("");
 const [timelineOpen,setTimelineOpen]=useState(false);
 const decisionTicket=useRef(0),candidateTicket=useRef(0);
 const decisionDirty=correctionReason!==""||reason!==""||successor!==null;
 const knowledgeDirty=dirty||decisionDirty;
 const projectDirty=modal==="new"?(name!==""||root!==null):
  modal==="edit"&&(name!==project?.name||root!==project?.root);
 const resetDecisionDraft=useCallback(()=>{
  candidateTicket.current++;
  setCandidates(null);setSuccessor(null);setReason("");setShareReason(false);setCandidateQuery("");setLinkId("");
  setCorrectionTarget(null);setCorrectionReason("");
 },[]);
 useEffect(()=>{decisionTicket.current++;setDecisions(null);resetDecisionDraft();},[project?.id,note?.id,note?.revision,resetDecisionDraft]);
 function discardDecisionDraft(){return !decisionDirty||window.confirm("Discard unsaved decision link changes?");}
 function beginDecisionEdit(correctionId:string|null){
  if(correctionId===null?!!linkId:correctionTarget===correctionId)return;
  if(!discardDecisionDraft())return;
  resetDecisionDraft();
  if(correctionId===null)setLinkId(crypto.randomUUID());else setCorrectionTarget(correctionId);
 }
 function toggleDecisionLinks(){
  if(!decisions){void loadDecisionLinks();return;}
  if(!discardDecisionDraft())return;
  decisionTicket.current++;setDecisions(null);resetDecisionDraft();
 }
 async function loadDecisionLinks(offset=0){if(!project||!note?.revision)return;const t=++decisionTicket.current,noteId=note.id;try{const r=await api.call<Page<DecisionLink>&{superseded:boolean}>("decision.links",{projectId:project.id,id:noteId,offset});if(t===decisionTicket.current)setDecisions(v=>({noteId,items:offset&&v?.noteId===noteId?[...v.items,...r.items]:r.items,nextOffset:r.nextOffset,superseded:r.superseded}));}catch(e){if(t===decisionTicket.current)fail(e);}}
 async function findSuccessors(offset=0){if(!project||!note?.revision)return;const t=++candidateTicket.current;try{const r=await api.call<Page<DecisionCandidate>>("decision.candidates",{projectId:project.id,id:note.id,query:candidateQuery,offset});if(t===candidateTicket.current)setCandidates(v=>({items:offset?[...(v?.items||[]),...r.items]:r.items,nextOffset:r.nextOffset}));}catch(e){if(t===candidateTicket.current)fail(e);}}
 async function changeDecision(method:string,args:Record<string,unknown>){if(!note?.revision||!project||dirty||busy||decisionBusy)return;setDecisionBusy(true);setBusy(true);setError("");try{await api.call(method,{projectId:project.id,...args});const updated=await api.call<Note>("note.get",{projectId:project.id,id:note.id});setNote(updated);setHistory(null);setMessage("Decision relationship saved");await loadNotes(project,query,archive,0);}catch(e){fail(e);}finally{setDecisionBusy(false);setBusy(false);}}

 useEffect(()=>{linkReq.current++;setLinks(null);setLinksBusy(false);},[project?.id,note?.id,architectureOpen]);
 async function loadLinks(offset=0){
  if(!note?.revision||!project)return;const t=++linkReq.current,noteId=note.id;setLinksBusy(true);setError("");
  try{const r=await api.call<Page<KnowledgeLink>>("architecture.knowledge.links",{projectId:project.id,id:noteId,limit:20,offset});
   if(t===linkReq.current)setLinks(v=>({noteId,items:offset&&v?.noteId===noteId?[...v.items,...r.items]:r.items,nextOffset:r.nextOffset}));
  }catch(e){if(t===linkReq.current)fail(e);}finally{if(t===linkReq.current)setLinksBusy(false);}
 }
 useEffect(()=>{localStorage.setItem("architect-theme",theme)},[theme]);
 useEffect(()=>{if(project)localStorage.setItem("architect-selected-project",project.id);},[project?.id]);
 useEffect(()=>{const clean=api.onUnavailable(()=>{setReady(false);setError("Core disconnected. Reconnect before retrying a write.");});void boot();void api.dataPath().then(setDataPath).catch(()=>{});void api.storageInfo().then(info=>{setStorageInfo(info);if(info.notice)setMessage(info.notice);}).catch(e=>setError(String(e)));return clean;},[]);
 useEffect(()=>{const f=(e:BeforeUnloadEvent)=>{if(knowledgeDirty||projectDirty||blockEditorOpen.current){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",f);return()=>window.removeEventListener("beforeunload",f);},[knowledgeDirty,projectDirty]);
 useEffect(()=>{
  if(!project)return;
  let active=true;const projectId=project.id;
  void listKnowledgeCollections(projectId)
   .then(result=>{if(active)setCollections({projectId,items:result.items});})
   .catch(reason=>{if(active)fail(reason);});
  return()=>{active=false;};
 },[project?.id]);
 useEffect(()=>{
  if(!note?.revision)return;
  const request=++positionRequest.current,noteId=note.id;
  void api.call<NoteCollectionPosition>("knowledge.position.get",{projectId:note.projectId,id:noteId})
   .then(value=>{if(request===positionRequest.current)setNotePosition({noteId,value});})
   .catch(reason=>{if(request===positionRequest.current)fail(reason);});
  return()=>{positionRequest.current++;};
 },[note?.id,note?.projectId,note?.revision,positionReload]);
 useEffect(()=>{const t=setTimeout(()=>void loadNotes(project,query,archive,0),180);return()=>{clearTimeout(t);listReq.current++;}},[project?.id,query,archive]);
 useEffect(()=>api.onKnowledgeChanged(change=>{
  if(change.projectId!==project?.id)return;
  void loadNotes(project,query,archive,0);
  if(note?.id!==change.id)return;
  if(knowledgeDirty||blockEditorOpen.current||busy){setMessage(sharedNoteDraftNotice);return;}
  void selectNote(change.id,false,true);
 }),[project?.id,query,archive,note?.id,knowledgeDirty,busy]);
 function fail(e:unknown){setError(e instanceof Error?e.message:String(e));}
 async function boot(){setError("");try{await api.call("ping");const p=await api.call<Page<Project>>("project.list",{limit:40});setProjects(p.items);setProjectMore(p.nextOffset);const selected=p.items.find(x=>x.id===localStorage.getItem("architect-selected-project"))||p.items[0]||null;const scope=await api.mcpSelectProject(selected?.id??null);setProject(selected);setReady(true);if(scope.errors.length)setMessage(scope.errors.join("; "));}catch(e){setReady(false);fail(e);}}
 async function refreshProjects(){const p=await api.call<Page<Project>>("project.list",{limit:40});setProjects(p.items);setProjectMore(p.nextOffset);}
 async function loadNotes(p:Project|null,q:string,a:boolean,offset:number){
  const token=++listReq.current;
  if(!p){setNotes([]);setNotesPending(false);return;}
  setNotesPending(true);setNotesError("");
  try{
   const records=new Map<string,IndexRecord>();
   for(;;){
    const page=await api.call<Page<IndexRecord>>("note.list",{projectId:p.id,query:q,archived:a,limit:100,offset,recordIndex:true});
    if(token!==listReq.current)return;
    for(const entry of page.items)records.set(entry.id,entry);
    if(page.nextOffset===null||page.nextOffset<=offset)break;
    offset=page.nextOffset;
   }
   setNotes(orderedRecords(p.id,[...records.values()]));
  }catch(e){if(token===listReq.current){setNotesError(e instanceof Error?e.message:String(e));fail(e);}}
  finally{if(token===listReq.current)setNotesPending(false);}
 }
 function discard(){return !(knowledgeDirty||blockEditorOpen.current)||window.confirm("Discard unsaved changes?");}
 function clear(){setPreviewId(null);setReadingEdit(false);detailReq.current++;setNote(null);setDirty(false);setHistory(null);setOld(null);}
 async function switchProject(p:Project){if(busy||!discard())return;setBusy(true);try{const scope=await api.mcpSelectProject(p.id);clear();setProject(p);setQuery("");setArchive(false);setNotes([]);if(scope.errors.length)setMessage(scope.errors.join("; "));}catch(e){fail(e);}finally{setBusy(false);}}
 async function selectNote(id:string,confirmed=false,refresh=false){
  if(busy||!project||(!confirmed&&!discard()))return;
  const token=++detailReq.current,version=draftVersion.current;
  setError("");
  try{
   const n=await api.call<Note>("note.get",{projectId:project.id,id});
   if(token!==detailReq.current)return;
   // A discard confirmation only applies to the draft at the time of the click.
   if(version!==draftVersion.current){setMessage(refresh?sharedNoteDraftNotice:selectionDraftNotice);return;}
   setMessage(current=>current===selectionDraftNotice||current===sharedNoteDraftNotice?"":current);
   if(!n.archived)localStorage.setItem("architect-note:"+n.projectId,n.id);
   resetDecisionDraft();setPreviewId(null);setReadingEdit(false);setNote(n);setDirty(false);setHistory(null);setOld(null);
  }catch(e){if(token===detailReq.current)fail(e);}
 }
 function addNote(){if(!project||busy||!discard())return;detailReq.current++;setReadingEdit(true);setArchive(false);setNote({...fresh(project.id),collectionId:collectionFilter&&collectionFilter!=="unfiled"?collectionFilter:null});setDirty(false);setHistory(null);setOld(null);setMessage("");}
 function field<K extends keyof Note>(k:K,v:Note[K]){draftVersion.current++;setNote(n=>n?{...n,[k]:v}:n);setDirty(true);setMessage("");}
 async function save(){if(!note||busy||note.archived||(!dirty&&note.revision)||!note.title.trim()||(note.kind==="Event"&&!note.occurredOn)||!discardDecisionDraft())return;setBusy(true);setError("");try{const n=await api.call<Note>("note.save",note);setNote(n);setDirty(false);setMessage("Saved locally");setHistory(null);await loadNotes(project,query,archive,0);await refreshProjects();}catch(e){fail(e);}finally{setBusy(false);}}
 async function moveNoteToCollection(value:string){
  if(!note||busy||note.archived)return;
  if(!note.revision){field("collectionId",value||null);return;}
  if(notePosition?.noteId!==note.id)return;
  // A move changes the placement revision independently of the record.
  // Retire any lookup started by an earlier record save.
  positionRequest.current++;
  setBusy(true);setError("");
  try{
   const position=await api.call<NoteCollectionPosition>("knowledge.position.set",{
    projectId:note.projectId,id:note.id,revision:notePosition.value.revision,collectionId:value||null
   });
   setNotePosition({noteId:note.id,value:position});
   // A placement receipt says nothing about a concurrent edit to the text.
   setMessage(current=>current===sharedNoteDraftNotice?current:"Collection updated");
   await loadNotes(project,query,archive,0);
  }catch(reason){fail(reason);setPositionReload(count=>count+1);}
  finally{setBusy(false);}
 }
 async function toggleArchive(){if(!note?.revision||busy||!discard())return;const was=note.archived;if(!was&&!window.confirm("Archive this record? Its history will be preserved."))return;setBusy(true);setError("");try{const n=await api.call<Note>(was?"note.restore":"note.archive",{projectId:note.projectId,id:note.id,revision:note.revision});setNote(n);setDirty(false);setHistory(null);setOld(null);setMessage(was?"Record restored":"Record archived");await loadNotes(project,query,archive,0);}catch(e){fail(e);}finally{setBusy(false);}}
 function openProjectDialog(edit:boolean){if(busy||(!edit&&!discard()))return;setName(edit&&project?project.name:"");setRoot(edit&&project?project.root:null);setModal(edit?"edit":"new");}
 async function submitProject(){if(busy||!name.trim())return;setBusy(true);setError("");try{const p=await api.call<Project>(modal==="edit"?"project.update":"project.create",{name,root,projectId:project?.id});if(modal==="new"){const scope=await api.mcpSelectProject(p.id);clear();setQuery("");setArchive(false);if(scope.errors.length)setMessage(scope.errors.join("; "));}setProject(p);setModal(null);await refreshProjects();setMessage("Project saved");}catch(e){fail(e);}finally{setBusy(false);}}
 async function exportPortableProject(){if(!project||busy||dirty||projectDirty)return;setBusy(true);setError("");try{const r=await api.exportPortableProject(project.id);if(r.exported){setModal(null);setMessage("Portable project exported · "+r.bytes?.toLocaleString()+" bytes");}}catch(e){setError(transferError(e,"export"));}finally{setBusy(false);}}
 async function importPortableProject(){if(busy||!ready||!requestLeave()||!discard())return;setBusy(true);setError("");try{const r=await api.importPortableProject();if(r?.imported){await refreshProjects();setMessage("Project imported · "+r.project.name+" · Select it in Projects");}}catch(e){setError(transferError(e,"import"));}finally{setBusy(false);}}
 async function exportProject(){if(!project||busy||dirty)return;setBusy(true);try{const r=await api.exportProject(project.id);if(r.exported)setMessage("Project exported (JSON)");}catch(e){setError(transferError(e,"export"));}finally{setBusy(false);}}
 async function loadHistory(offset=0){if(!note?.revision)return;const token=detailReq.current;try{const r=await api.call<Page<History>>("note.history",{projectId:note.projectId,id:note.id,limit:30,offset});if(token===detailReq.current){setHistory(v=>offset?[...(v||[]),...r.items]:r.items);setHistoryMore(r.nextOffset);}}catch(e){fail(e);}}
 async function showRevision(revision:string){if(!note)return;const token=detailReq.current;try{const r=await api.call<Note>("note.revision",{projectId:note.projectId,id:note.id,revision});if(token===detailReq.current)setOld(r);}catch(e){fail(e);}}
 function copyRevision(){if(!old||!note||note.archived||!discard())return;const {title,kind,summary,body,provenance,visibility,occurredOn,ruleArea}=old;resetDecisionDraft();draftVersion.current++;setNote({...note,title,kind,summary,body,provenance,visibility,occurredOn,ruleArea,blockEdits:undefined});setOld(null);setDirty(true);}
 useEffect(()=>{const f=(e:KeyboardEvent)=>{if(activePage==="knowledge"&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"&&readingEdit&&note&&!note.archived&&!document.querySelector("[aria-modal=true]")){e.preventDefault();void save();}};window.addEventListener("keydown",f);return()=>window.removeEventListener("keydown",f);});
 useEffect(()=>{
  function searchShortcut(e:KeyboardEvent){
   if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=="k"||!project||activePage!=="knowledge"||document.querySelector("[aria-modal=true]"))return;
   e.preventDefault();

   setSearchOpen(true);
   requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('input[aria-label="Search knowledge"]')?.focus());
  }
  window.addEventListener("keydown",searchShortcut);
  return()=>window.removeEventListener("keydown",searchShortcut);
 });
 const activePage=modal==="settings"?"settings":githubOpen?"github":documentsOpen?"documents":architectureOpen?(architectureDomain==="ui"?"ui-ux":"architecture"):repositoryOpen?"repository":registersOpen?"registers":planTarget!==null?"plan":collaborationOpen?(chatPage?"chat":"collaboration"):contextOpen?"context":timelineOpen?"timeline":basePage;
 useEffect(()=>{if(activePage==="knowledge"&&!readingEdit&&note?.kind==="Decision"&&note.revision&&!note.archived)void loadDecisionLinks();},[activePage,readingEdit,note?.id,note?.revision]);
 function go(page:string,action:()=>void,allowSame=false){if(!allowSame&&activePage===page&&page!=="knowledge")return false;if(!requestLeave())return false;action();return true;}
 function showRecords(){go("knowledge",()=>{if(archive){if(!discard())return;clear();setArchive(false);}setBasePage("knowledge");if(project&&!note&&!archive){const saved=localStorage.getItem("architect-note:"+project.id);if(saved)void selectNote(saved,true);}});}
 function showDocuments(){go("documents",()=>{setDocumentTarget(null);setDocumentsOpen(true);});}
 async function changeStorage(category:string){
  setBackupBusy(true);setBackupResult("");
  try{await api.storageChange(category);}
  catch(error){setBackupResult(transferError(error,"storage"));}
  finally{setBackupBusy(false);}
 }
 function knowledgeTabs(active:"records"|"documents"|"registers"){
  return {
   label:"Knowledge views",active,
   tabs:[{id:"records",label:"Records",icon:"library",disabled:busy},{id:"documents",label:"Documents",icon:"document",disabled:busy||!ready},{id:"registers",label:"Registers",icon:"office",disabled:busy||!ready}] as const,
   onSelect(id:string){
    if(id==="records")showRecords();
    if(id==="documents")showDocuments();
    if(id==="registers")go("registers",()=>setRegistersOpen(true));
   }
  };
 }

 const shellChrome={projects:projects.map(({id,name})=>({id,name})),selectedProjectId:project?.id??null,moreProjects:projectMore!==null,busy,ready,backupBusy,error,message,mcpActive,remoteActive,darkTheme:theme==="dark",windowExpanded};
 function shellAction(id:string,value?:string|boolean){
  switch(id){
   case "new-project":if(requestLeave())openProjectDialog(false);break;
   case "import-project":void importPortableProject();break;
   case "select-project":{const p=projects.find(p=>p.id===value);if(p&&p.id!==project?.id&&requestLeave())switchProject(p);break;}
   case "more-projects":void (async()=>{try{const r=await api.call<Page<Project>>("project.list",{offset:projectMore,limit:40});setProjects(v=>[...v,...r.items]);setProjectMore(r.nextOffset);}catch(e){fail(e);}})();break;
   case "dismiss":setError("");break;
   case "retry":void boot();break;
   case "theme":setTheme(value?"dark":"light");break;
   case "settings":go("settings",()=>setModal("settings"));break;
   case "minimize":case "maximize":void api.windowAction(id).catch(fail);break;
   case "close":if(discard()&&requestLeave()){resetDecisionDraft();setDirty(false);setTimeout(()=>void api.windowAction("close").catch(fail),0);}break;
  }
 }
 const workspaceSource=workspaceComposition(),workspaceContent=workspaceComposition(false);
 function designChronology(items:TimelineItem[],archived:boolean,more:boolean){
  if(!project||busy)return;
  const chronologyData={projectName:project.name,chrome:shellChrome,expanded:sidebarExpanded,busy,archived,loaded:true,more,items};
    try{const source=linkCompositionSource(chronologyComposition({...chronologyData,viewport:{width:Math.max(320,window.innerWidth),height:Math.max(240,window.innerHeight)}}));go("ui-ux",()=>{setAcquiredSource({projectId:project.id,document:source});setArchitectureTarget(null);setArchitectureDomain("ui");setArchitectureOpen(true);});}catch(e){fail(e);}
 }
 function openChronologyRecord(id:string,archived:boolean){
  if(!project||!ready||busy||!discard())return false;
  return go("knowledge",()=>{clear();setArchive(archived);setBasePage("knowledge");void selectNote(id,true);},true);
 }
 const routes={
      overview:{active:["overview","collaboration","plan","chat","timeline","context"].includes(activePage),disabled:busy,run:()=>go("overview",()=>{if(discard()){clear();setBasePage("overview");}})},
      knowledge:{active:activePage==="documents"||activePage==="registers"||(activePage==="knowledge"&&!archive),disabled:busy,run:showRecords},
      architecture:{active:["architecture","repository","github"].includes(activePage),disabled:busy||!ready,run:()=>go("architecture",()=>{setArchitectureTarget(null);setArchitectureDomain("model");setArchitectureOpen(true);})},
      "ui-ux":{active:activePage==="ui-ux",disabled:busy||!ready,run:()=>go("ui-ux",()=>{setArchitectureTarget(null);setArchitectureDomain("ui");setArchitectureOpen(true);})},
      settings:{active:activePage==="settings",disabled:busy||backupBusy,run:()=>go("settings",()=>setModal("settings"))},
      timeline:{active:activePage==="timeline",disabled:busy||!ready,run:()=>go("timeline",()=>{setTimelineOpen(true);})},
      registers:{active:activePage==="registers",disabled:busy||!ready,run:()=>go("registers",()=>setRegistersOpen(true))},
      archive:{active:activePage==="knowledge"&&archive,disabled:busy,run:()=>go("knowledge",()=>{if(!archive){if(!discard())return;clear();setArchive(true);setBasePage("knowledge");}})},
      repository:{active:activePage==="repository",disabled:busy||!ready,run:()=>go("repository",()=>setRepositoryOpen(true))},
      github:{active:activePage==="github",disabled:busy||!ready,run:()=>go("github",()=>openGithub())},
      plan:{active:activePage==="plan",disabled:busy||!ready,run:()=>go("plan",()=>setPlanTarget(""))},
      collaboration:{active:activePage==="collaboration",disabled:busy||!ready,run:()=>go("collaboration",()=>{setWorkTarget(null);setWorkFilter(undefined);setNewWork(false);setChatPage(false);setCollaborationOpen(true);})},
      chat:{active:activePage==="chat",disabled:busy||!ready,run:()=>go("chat",()=>{setWorkTarget(null);setChatTarget(null);setChatFilter(undefined);setChatPage(true);setCollaborationOpen(true);})},
      context:{active:activePage==="context",disabled:busy||!ready,run:()=>go("context",()=>{setContextSection("local");setContextOpen(true);})},
      "project-settings":{disabled:busy,run:()=>{if(requestLeave())openProjectDialog(true);}},
      "export-project":{disabled:busy||dirty,run:exportProject}
 };
 function overviewTabs(active:string):WorkspaceTabOptions{
  const tabs=[{id:"overview",label:"Dashboard",icon:"map"},{id:"plan",label:"Plan",icon:"map"},{id:"collaboration",label:"Tasks",icon:"tasks"},{id:"chat",label:"Coordinator",icon:"chat"},{id:"timeline",label:"Chronology",icon:"clock"}] as const;
  return {label:"Overview views",active,tabs:tabs.map(tab=>({...tab,disabled:!!routes[tab.id].disabled})),
   onSelect:id=>{const target=tabs.find(tab=>tab.id===id);if(target)routes[target.id].run();}
  };
 }
 function dashboardWork(id:string|null,filter="",create=false){if(!ready||busy)return false;return go("collaboration",()=>{setWorkTarget(id);setWorkFilter(filter);setNewWork(create);setChatPage(false);setCollaborationOpen(true);setOverviewRouteEpoch(v=>v+1);},true);}
 function dashboardChat(id:string|null,filter=""){if(!ready||busy)return false;return go("chat",()=>{setChatTarget(id);setChatFilter(filter);setChatPage(true);setCollaborationOpen(true);setOverviewRouteEpoch(v=>v+1);},true);}
 function dashboardNote(id:string){if(!ready||busy||!discard())return false;return go("knowledge",()=>{setArchive(false);setBasePage("knowledge");void selectNote(id,true);},true);}
 function dashboardConnection(mode:"local"|"remote"|"inspector"|"explorer"="local"){if(!ready||busy)return false;return go("context",()=>{setContextSection(mode);setContextOpen(true);setOverviewRouteEpoch(v=>v+1);},true);}
 function navigateDrawer(target:DrawerTarget){switch(target.kind){case "document":return !!project&&ready&&!busy&&go("documents",()=>{setDocumentTarget({id:target.id});setDocumentsOpen(true);},true);case "work":return dashboardWork(target.id);case "chat":return dashboardChat(target.id);case "activity":return dashboardNote(target.id);case "connection":return dashboardConnection(target.mode);case "inspector":return dashboardConnection("inspector");default:return false;}}
 const architectureLinksAction=<Button presentation="icon" aria-label="Architecture links" title="Architecture links" disabled={busy||linksBusy} onClick={()=>{if(links){linkReq.current++;setLinks(null);}else void loadLinks();}}><Icon name="map"/></Button>;
 const linkedArchitecture=note&&links?.noteId===note.id&&<Layout className="arch-block"><Layout className="context-tools"><Text as="h2">Linked architecture</Text><Button icon="refresh" disabled={linksBusy} onClick={()=>loadLinks()}>Refresh links</Button></Layout>
 {links.items.map(link=><ListRow key={link.id} disabled={busy} onClick={()=>{setArchitectureDomain(link.kind==="UI pattern"?"ui":"model");setArchitectureTarget({id:link.entityId,archived:link.entityArchived});setArchitectureOpen(true);}}><Text as="strong">{link.name}</Text><Text as="small">{link.kind} · {link.status} · {link.relation}{link.archived?" · archived link":""}{link.entityArchived?" · archived entity":""}</Text>{link.rationale&&<Text as="p">{link.rationale}</Text>}</ListRow>)}
 {!links.items.length&&<Text as="p" className="muted">No linked architecture.</Text>}{links.nextOffset!==null&&<Button icon="down" disabled={linksBusy} onClick={()=>loadLinks(links.nextOffset!)}>More links</Button>}</Layout>;
 const collectionTree=knowledgeCollectionTree(activeCollections??[],notes,busy,!!query.trim());
 function chooseKnowledgeNode(id:string){
  if(id.startsWith("record:")){void selectNote(id.slice(7));return;}
  if(project)setCollectionSelection({projectId:project.id,value:id==="unfiled"?"":id});
 }
 async function reviewed(result:ReviewReceipt){
  await refreshProjects();
  if(!result.fresh&&project){
   if(note?.revision)await selectNote(note.id,true,true);
   await loadNotes(project,query,archive,0);
  }
  setMessage((result.fresh?"Imported "+result.project+" · Select it in Projects":result.changed+" changes applied")+" · Backup saved: "+result.backup);
 }
 async function reviewProject(action:"export"|"import",file?:File){
  if(!ready||busy||dirty||knowledgeDirty||projectDirty||blockEditorOpen.current){setError("Finish pending edits before transferring a project.");return;}
  setBusy(true);setError("");setMessage("");
  try{
   const result=await api.reviewZip(action,project?.id,file);
   if(result&&"review" in result)await reviewed(result);
   else if(result)setMessage("Project review ZIP exported · "+result.files+" JSON files");
  }catch(e){fail(e);}finally{setBusy(false);}
 }
 async function transferRecords(action:"export"|"import",file?:File){
  if(!project||busy)return;
  if(knowledgeDirty||blockEditorOpen.current){
   setError("Save or discard your draft before transferring records.");return;
  }
  setBusy(true);setError("");setMessage("");
  try{
   const result=await api.recordsZip(action,project.id,file);
   if(result&&"review" in result){await reviewed(result);return;}
   if(!result)return;
   if("exported" in result){
    setMessage(result.exported+" records exported. Keep the filenames when editing Markdown.");
    return;
   }
   setMessage("Created: "+result.created+" · Updated: "+(result.changed-result.created)+" · Unchanged: "+result.unchanged);
   if(result.changed){
    if(note?.revision)await selectNote(note.id,true,true);
    await loadNotes(project,query,archive,0);
    await refreshProjects();
   }
  }catch(reason){fail(reason);}
  finally{setBusy(false);}
 }
 async function markdownAction(id:string,action:"copy"|"export"|"import",file?:File){
  if(!project||busy)return;
  const current=note?.id===id;
  if(action==="import"&&current&&(knowledgeDirty||blockEditorOpen.current)){
   setError("Save or discard this record’s changes before importing Markdown.");return;
  }
  setBusy(true);setError("");
  try{
   const record=current&&action!=="import"?note:await api.call<Note>("note.get",{projectId:project.id,id});
   if(action==="copy"){
    await api.copyText(record.body);
    setMessage("Markdown copied");
   }else if(action==="export"){
    if(await api.recordMarkdown("export",record.title,record.body))setMessage("Markdown exported");
   }else{
    if(record.archived)throw Error("Restore the record before importing Markdown.");
    if(file&&(!/\.(md|markdown)$/i.test(file.name)||file.size>256*1024+3))throw Error("Drop one .md or .markdown file up to 256 KiB.");
    const body=file?new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer()):await api.recordMarkdown("import",record.title);
    if(typeof body!=="string"||body===record.body)return;
    if(body.includes("\0")||new TextEncoder().encode(body).length>256*1024)throw Error("Choose a UTF-8 Markdown file up to 256 KiB.");
    const origin=file?"Import “"+file.name+"”?\n\n":"";
    const warning=body.trim()?"":"The file is empty. ";
    if(!window.confirm(origin+warning+"Replace the entire Markdown content of “"+record.title+"”? The previous version will remain in History."))return;
    const saved=await api.call<Note>("note.save",{...record,body});
    if(current){
     detailReq.current++;setNote(saved);setPreviewId(null);setHistory(null);setOld(null);
     setKnowledgeCaret(undefined);
    }
    setMessage("Markdown imported");
    await loadNotes(project,query,archive,0);
    await refreshProjects();
   }
  }catch(reason){fail(reason);}
  finally{setBusy(false);}
 }
 async function dropRecord(source:string,target:string,after:boolean){
  if(!project||busy||archive||query.trim()||notesPending||source===target)return;
  const moving=notes.find(n=>"record:"+n.id===source);
  const anchor=notes.find(n=>"record:"+n.id===target);
  if(!moving||(!anchor&&target!=="unfiled"&&!activeCollections?.some(c=>c.id===target)))return;
  const collectionId=anchor?anchor.collectionId:target==="unfiled"?null:target;
  const next=notes.filter(n=>n!==moving);
  const index=anchor?next.indexOf(anchor)+Number(after):next.length;
  setBusy(true);
  try{
   let positionRevision=moving.positionRevision;
   if(collectionId!==moving.collectionId){
    const position=await api.call<NoteCollectionPosition>("knowledge.position.set",{
     projectId:project.id,id:moving.id,collectionId,revision:positionRevision
    });
    positionRevision=position.revision;
    if(note?.id===moving.id){
     positionRequest.current++;
     setNotePosition({noteId:moving.id,value:position});
    }
   }
   next.splice(index,0,{...moving,collectionId,positionRevision});
   setNotes(next);
   localStorage.setItem("architect-record-order:"+project.id,JSON.stringify(next.map(n=>n.id)));
  }catch(reason){
   fail(reason);setPositionReload(count=>count+1);
   await loadNotes(project,query,archive,0);
  }finally{setBusy(false);}
 }
 function recordBreadcrumbs(){
  const byId=new Map((activeCollections??[]).map(item=>[item.id,item]));
  const result:{label:string;onSelect:()=>void}[]=[];
  let id=notePosition?.noteId===note?.id?notePosition?.value.collectionId:null;
  while(id&&result.length<6){
   const item=byId.get(id);if(!item)break;
   result.unshift({label:item.name,onSelect:()=>chooseKnowledgeNode(item.id)});
   id=item.parentId;
  }
  return result;
 }
 const knowledgeContents=project?<RecordIndexRegion disabled={archive||busy}
  onFiles={files=>{
   if(files.length!==1||!/\.zip$/i.test(files[0].name)){setError("Drop one ZIP on the index, or one Markdown file on a record.");return;}
   void transferRecords("import",files[0]);
  }}>
  <Layout className="collection-head"><CollectionHeader label={archive?"Archive":"Records"}>
   <Button presentation="icon" aria-label="Search knowledge" title="Search knowledge" aria-expanded={searchOpen} onClick={()=>{setSearchOpen(v=>!v);if(searchOpen)setQuery("");}}><Icon name="search"/></Button>
   {archive?<Button presentation="icon" aria-label="Return to records" title="Return to records" onClick={showRecords}><Icon name="previous"/></Button>:<ActionMenu label="Knowledge actions" disabled={busy||!ready} actions={[
    {id:"create",label:"New record",icon:"add",run:addNote},{id:"collections",label:"Manage collections",icon:"folder",run:()=>setCollectionDialog(project.id)},
    {id:"explorer",label:"Project intelligence",icon:"map",run:()=>dashboardConnection("explorer")},
    {id:"zip-export",label:"Export records ZIP…",icon:"download",run:()=>void transferRecords("export")},
    {id:"zip-import",label:"Import records ZIP…",icon:"upload",run:()=>void transferRecords("import")},
    {id:"archive",label:"Archive",icon:"archive",run:routes.archive.run}
   ]}/>}
  </CollectionHeader>{searchOpen&&<FieldLabel className="search"><Icon name="search"/><FieldInput autoFocus aria-label="Search knowledge" placeholder="Search knowledge" value={query} onChange={e=>setQuery(e.target.value)}/></FieldLabel>}</Layout>
  <Layout className="notes-list"><TreeView fileTree key={project.id+":"+archive} nodes={collectionTree} label="Record index" storageKey={"architect-record-tree:"+project.id}
   selected={note?.revision?"record:"+note.id:collectionFilter} searching={!!query.trim()} onSelect={chooseKnowledgeNode}
   recordMenu={key=>[
    {kind:"action",id:"copy-markdown",label:"Copy Markdown",icon:"copy",disabled:busy,run:()=>void markdownAction(key.slice(7),"copy")},
    {kind:"action",id:"export-markdown",label:"Export Markdown…",icon:"download",disabled:busy,run:()=>void markdownAction(key.slice(7),"export")},
    {kind:"action",id:"import-markdown",label:"Import Markdown…",icon:"upload",disabled:busy||archive,run:()=>void markdownAction(key.slice(7),"import")}
   ]}
   onFiles={archive||busy||notesPending?undefined:(key,files)=>{
    if(files.length!==1){setError("Drop one Markdown file at a time.");return;}
    void markdownAction(key.slice(7),"import",files[0]);
   }}
   onMove={archive||busy||notesPending||query.trim()||!activeCollections?undefined:dropRecord}/>
   {notesError&&<Text as="p" role="alert">{notesError}</Text>}
   {notesPending&&!notes.length&&<Text as="p" role="status">Loading records…</Text>}
  </Layout>
 </RecordIndexRegion>:null;
 const knowledgeReader=project?(<Layout as="section" className="editor knowledge-editor">{!note?<WorkspaceEmpty icon="library" message={notesPending&&!notes.length?"Loading records…":archive?"No record selected":notes.length?"Select a record":"No records"} loading={notesPending&&!notes.length}/>:!readingEdit&&note.revision&&!archive?<>
 <RecordToolbar label={note.archived?"Archived record":"Record"}>{architectureLinksAction}{!note.archived&&<Button icon="edit" onClick={()=>setReadingEdit(true)}>Edit</Button>}<ActionMenu label="Record actions" actions={[{id:"details",label:note.archived?"View details":"Edit or view details",icon:note.archived?"info":"edit",run:()=>setReadingEdit(true)}]}/></RecordToolbar>
 <DocumentReader pageId={note.id} title={note.title} description={note.summary} source={note.body} label="Record content" breadcrumbs={recordBreadcrumbs()}
  renderContentBlock={pin=><ContentBlockCard key={pin.revision} parent={note} pin={pin}/>}
  notice={decisions?.noteId===note.id&&decisions.superseded&&<Layout className="arch-block"><Text role="status">Superseded decision</Text>{decisions.items.filter(link=>link.predecessorId===note.id&&!link.correctedAt).map(link=><Button key={link.id} variant="link" onClick={()=>void selectNote(link.other.id,true)}>{link.other.title}</Button>)}</Layout>}>
  {linkedArchitecture}
 </DocumentReader>
 </>:<>
 <RecordToolbar label={(note.archived?"Archived":note.revision?"Revision "+note.revision:"New record")+(dirty?" · Unsaved":"")}>{note.revision&&!archive&&<Button icon="view" size="small" disabled={busy} onClick={()=>{if(!discard())return;if(dirty)void selectNote(note.id,true);else{resetDecisionDraft();setReadingEdit(false);}}}>Read</Button>}{note.revision&&<><Button presentation="icon" aria-label="History" title="History" disabled={busy} onClick={()=>history?setHistory(null):loadHistory()}><Icon name="clock"/></Button>{architectureLinksAction}{note.kind==="Decision"&&<Button presentation="icon" aria-label="Decision links" title="Decision links" disabled={busy||dirty} onClick={toggleDecisionLinks}><Icon name="file"/></Button>}<Button presentation="icon" aria-label={note.archived?"Restore":"Archive"} title={note.archived?"Restore":"Archive"} disabled={busy} onClick={toggleArchive}><Icon name="folder"/></Button></>}{!note.archived&&<Button variant="primary" disabled={busy||!note.title.trim()||(!dirty&&!!note.revision)||(note.kind==="Event"&&!note.occurredOn)} onClick={save}><Icon name="save"/>Save</Button>}</RecordToolbar>
 <MarkdownEditorLayout key={note.id} source={note.body} caret={knowledgeCaret?.id===note.id?knowledgeCaret.offset:0}
  onWrite={()=>setPreviewId(null)} disabled={busy||note.archived}>
 <Layout className="editor-scroll"><FieldGroup className="record-editor" disabled={busy||note.archived}><RecordTitleInput label="Record title" placeholder="Untitled record" value={note.title} maxLength={512} onChange={v=>field("title",v)}/>
 <Layout className="metadata record-properties"><FieldLabel>Type<FieldSelect value={note.kind} onChange={e=>{field("kind",e.target.value);if(e.target.value==="Rule")field("provenance","Declared");}}>{kinds.map(k=><FieldOption key={k}>{k}</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel>Provenance<FieldSelect disabled={note.kind==="Rule"} value={note.provenance} onChange={e=>field("provenance",e.target.value)}>{["Declared","Observed","Inferred"].map(k=><FieldOption key={k}>{k}</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel>Visibility<FieldSelect value={note.visibility} onChange={e=>field("visibility",e.target.value)}><FieldOption value="Local">Local only</FieldOption><FieldOption value="AI">AI-visible</FieldOption></FieldSelect></FieldLabel>
 <FieldLabel>Collection
  <FieldSelect aria-label="Record collection" disabled={!activeCollections||(!!note.revision&&notePosition?.noteId!==note.id)}
   value={note.revision?(notePosition?.noteId===note.id?notePosition.value.collectionId??"":""):note.collectionId??""}
   onChange={event=>void moveNoteToCollection(event.target.value)}>
   <FieldOption value="">Unfiled</FieldOption>
   {collectionChoices.map(item=><FieldOption key={item.id} value={item.id}>{item.path}</FieldOption>)}
  </FieldSelect>
 </FieldLabel></Layout>
 {note.kind==="Rule"&&<FieldLabel className="edit-label">Rule scope (empty = entire project)<FieldInput aria-label="Rule area" value={note.ruleArea||""} maxLength={256} placeholder="Work Item area" onChange={e=>field("ruleArea",e.target.value)}/></FieldLabel>}
 {note.kind==="Event"&&<FieldLabel className="edit-label">Event date<FieldInput type="date" aria-label="Event date" value={note.occurredOn||""} onChange={e=>field("occurredOn",e.target.value)}/></FieldLabel>}
 <FieldLabel className="edit-label">Summary<FieldTextArea aria-label="Summary" className="summary-input" placeholder="Concise description" value={note.summary} maxLength={4096} onChange={e=>field("summary",e.target.value)}/></FieldLabel><Layout className="knowledge-writing">
  <Layout className="knowledge-writing-head"><Text>Content</Text>
   <Button size="small" icon={previewId===note.id?"edit":"view"} aria-pressed={previewId===note.id}
    onClick={()=>setPreviewId(previewId===note.id?null:note.id)}>{previewId===note.id?"Write":"Preview"}</Button>
  </Layout>
  {previewId===note.id&&<Layout className="knowledge-preview"><MarkdownView source={note.body} showOutline={false} label="Content preview"/></Layout>}
  <FieldTextArea hidden={previewId===note.id} aria-label="Content" className="body-input" placeholder="Write in Markdown or plain text…" value={note.body} onChange={e=>field("body",e.target.value)}
    onSelect={event=>setKnowledgeCaret({id:note.id,offset:event.currentTarget.selectionStart})}/>
 </Layout>
  {note.kind!=="Rule"&&<ContentBlockEditor parent={note} body={note.body} caret={knowledgeCaret?.id===note.id?knowledgeCaret.offset:undefined} edits={note.blockEdits} onEditingChange={onBlockEditingChange}
    onChange={(value,body,offset)=>{if(body!==undefined)field("body",body);if(offset!==undefined)setKnowledgeCaret({id:note.id,offset});field("blockEdits",value.length?value:undefined);}}/>}</FieldGroup>
 {linkedArchitecture}
 {decisions?.noteId===note.id&&<Layout className="arch-block"><Layout className="context-tools"><Text as="h2">{decisions.superseded?"Superseded decision":"Current decision"}</Text><Button icon="refresh" disabled={busy} onClick={()=>loadDecisionLinks()}>Refresh decisions</Button>{!decisions.superseded&&!note.archived&&<Button icon="check" disabled={busy||dirty} onClick={()=>beginDecisionEdit(null)}>Choose successor</Button>}</Layout>
 {decisions.items.map(link=><Layout className="arch-edge" key={link.id}><Layout><Text as="strong">{link.predecessorId===note.id?"Superseded by: ":"Supersedes: "}{link.other.title}</Text><Text as="small">{date(link.createdAt)}{link.correctedAt?" · corrected":""}{link.other.archived?" · archived decision":""}</Text><Text as="p">{link.rationale}</Text>{link.correction&&<Text as="p">{link.correction}</Text>}</Layout><Layout className="arch-edge-actions"><Button icon="next" disabled={busy} onClick={()=>{if(!discard())return;setArchive(link.other.archived);void selectNote(link.other.id,true);}}>Open decision</Button>{!link.correctedAt&&<Button icon="edit" disabled={busy||dirty} onClick={()=>beginDecisionEdit(link.id)}>Correct link</Button>}</Layout></Layout>)}
 {correctionTarget&&<FieldGroup disabled={busy||dirty}><FieldLabel className="edit-label">Correction reason<FieldTextArea aria-label="Correction reason" value={correctionReason} maxLength={2048} onChange={e=>{draftVersion.current++;setCorrectionReason(e.target.value);}}/></FieldLabel><FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={shareReason} onChange={e=>setShareReason(e.target.checked)}/> Share correction when both decisions are AI-visible</FieldLabel><Layout className="context-tools"><Button icon="close" onClick={resetDecisionDraft}>Cancel correction</Button><Button icon="save" disabled={!correctionReason.trim()} onClick={()=>void changeDecision("decision.correct",{linkId:correctionTarget,correction:correctionReason,shareReason})}>Save correction</Button></Layout></FieldGroup>}
 {decisions.nextOffset!==null&&<Button icon="down" onClick={()=>loadDecisionLinks(decisions.nextOffset!)}>More decision links</Button>}
 {linkId&&<FieldGroup disabled={busy||dirty}><FieldLabel className="edit-label">Find successor<FieldInput aria-label="Find successor" value={candidateQuery} onChange={e=>{candidateTicket.current++;setCandidateQuery(e.target.value);setCandidates(null);setSuccessor(null);}}/></FieldLabel><Button icon="search" onClick={()=>findSuccessors()}>Search decisions</Button>
 {candidates?.items.map(c=><ListRow key={c.id} selected={successor?.id===c.id} onClick={()=>{draftVersion.current++;setSuccessor(c);}}><Text as="strong">{c.title}</Text><Text as="small">r{c.revision}</Text></ListRow>)}{candidates&&candidates.nextOffset!==null&&<Button icon="down" onClick={()=>findSuccessors(candidates.nextOffset!)}>More candidates</Button>}
 <FieldLabel className="edit-label">Supersession rationale<FieldTextArea aria-label="Supersession rationale" value={reason} maxLength={2048} onChange={e=>{draftVersion.current++;setReason(e.target.value);}}/></FieldLabel><FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={shareReason} onChange={e=>setShareReason(e.target.checked)}/> Share rationale when both decisions are AI-visible</FieldLabel><Layout className="context-tools"><Button icon="close" onClick={resetDecisionDraft}>Cancel supersession</Button><Button icon="save" variant="primary" disabled={!successor||!reason.trim()||decisionBusy} onClick={()=>{if(successor)void changeDecision("decision.supersede",{id:note.id,revision:note.revision,successorId:successor.id,successorRevision:successor.revision,linkId,rationale:reason,shareReason});}}>Save supersession</Button></Layout></FieldGroup>}</Layout>}
 <Layout className="record-footer"><Text>{date(note.updatedAt)}</Text><Text>{new TextEncoder().encode(note.body).length.toLocaleString()} bytes · {dirty?"Unsaved changes":"Local record"}</Text></Layout></Layout>
 </MarkdownEditorLayout>
 {history&&<Layout as="section" aria-label="Revision history" className="history"><Layout className="section-heading">REVISION HISTORY<Button presentation="icon" aria-label="Close history" title="Close history" onClick={()=>{setHistory(null);setOld(null);}}><Icon name="close"/></Button></Layout>{history.map(h=><ListRow key={h.revision}  onClick={()=>showRevision(h.revision)}><Text as="strong">Revision {h.revision}</Text><Text>{date(h.updatedAt)}{h.archived?" · archived":""}</Text></ListRow>)}{historyMore!==null&&<Button icon="down" variant="link" onClick={()=>loadHistory(historyMore)}>More</Button>}</Layout>}
 {old&&<ModalWindow open title={"Revision "+old.revision} closeLabel="Close revision" size="large" critical movable={false} onClose={()=>setOld(null)}><DocumentReader pageId={old.id} title={old.title} description={old.summary} source={old.body} label="Historical record content"
    renderContentBlock={pin=><ContentBlockCard key={pin.revision} parent={old} pin={pin}/>}/><Layout className="actions"><Button icon="close" onClick={()=>setOld(null)}>Close</Button>{!note.archived&&<Button icon="edit" variant="primary" onClick={copyRevision}>Use as draft</Button>}</Layout></ModalWindow>}</>}</Layout>):null;
 return <ShellSurface fullLayout appearance={{theme:theme==="dark"?"dark":"light",density:"comfortable",accent:"blue",scale:{heading:1,description:1,detail:1}}}><SpatialContractProvider projectId={project?.id??null}><WorkspaceExperienceProvider key={project?.id??"workspace"} projectId={project?.id??null} ready={ready} activePage={activePage} error={error} connections={connections} onNavigate={navigateDrawer}>{!project&&activePage==="overview"?renderComposition({frame:workspaceSource.frames![0],nodes:workspaceSource.nodes,onAction:shellAction,shellRuntime:{chrome:shellChrome,expanded:sidebarExpanded,onExpanded:setSidebarExpanded,onAction:shellAction}}):<ArchitectShell projectName={project?.name||"Workspace"} expanded={sidebarExpanded} onExpanded={setSidebarExpanded} hasProject={!!project}
    chrome={shellChrome} onChromeAction={shellAction}
    routes={routes}>
 {activePage==="overview"&&<Overview key={project?.id??"workspace"} projectId={project?.id??null} ready={ready} error={error} connections={connections} lastRequest={project?lastRequest[project.id]:undefined} tabs={project?overviewTabs("overview"):undefined} onWork={dashboardWork} onChat={dashboardChat} onHistory={routes.timeline.run}/>}
 {!project?renderComposition({frame:workspaceContent.frames![0],nodes:workspaceContent.nodes,hidden:activePage!=="knowledge"}):<WorkspacePage title={archive?"Archive":"Knowledge"} managed={false} hidden={activePage!=="knowledge"} className="knowledge-page" tabs={!archive?knowledgeTabs("records"):undefined}>
 <DocumentationWorkspace label="Record index" navigation={knowledgeContents}>{knowledgeReader}</DocumentationWorkspace>
 {collectionDialog===project.id&&activeCollections&&<KnowledgeCollectionsDialog projectId={project.id} items={activeCollections}
  onClose={()=>setCollectionDialog(null)} onChange={items=>setCollections(current=>
   current?.projectId===project.id?{projectId:project.id,items}:current
  )}/>}
 </WorkspacePage>}
 {timelineOpen&&project&&<ChronologyPanel key={project.id} projectId={project.id} ready={ready} tabs={overviewTabs("timeline")} onDesign={designChronology} onOpenRecord={openChronologyRecord} onOpenWork={id=>dashboardWork(id)} onClose={()=>setTimelineOpen(false)}/>}
 {githubOpen&&project&&<GithubPanel key={project.id} projectId={project.id} initialRecord={githubTarget||undefined} initialWorkId={githubWork||undefined} onOpenWork={openWorkFromGithub} onClose={()=>{setGithubOpen(false);setGithubTarget(null);setGithubWork(null);}}/>}
 {documentsOpen&&project&&<DocumentsPanel key={project.id} projectId={project.id} tabs={knowledgeTabs("documents")} initialDocumentId={documentTarget?.id} initialSectionId={documentTarget?.sectionId} onOpenArchitecture={openArchitecture} onClose={()=>{setDocumentsOpen(false);setDocumentTarget(null);}}/>}
 {architectureOpen&&project&&<ArchitecturePanel key={project.id+":"+architectureDomain} projectId={project.id} projectName={project.name} chrome={shellChrome} shellExpanded={sidebarExpanded} onOpenRepository={routes.repository.run} onOpenGithub={routes.github.run} domain={architectureDomain} onOpenDomain={(domain,id,archived)=>{setArchitectureTarget({id,archived});setArchitectureDomain(domain);}} initialSource={acquiredSource?.projectId===project.id&&architectureDomain==="ui"?acquiredSource.document:undefined} initialEntityId={architectureTarget?.id} initialArchived={architectureTarget?.archived} onOpenExternal={openExternal} onClose={()=>{setArchitectureOpen(false);setArchitectureTarget(null);setAcquiredSource(null);}} onOpenNote={(id,archived)=>{if(!discard())return;setArchitectureOpen(false);setBasePage("knowledge");setArchive(archived);void selectNote(id,true);}}/>}
 {repositoryOpen&&project&&<RepositoryPanel projectId={project.id} onClose={()=>setRepositoryOpen(false)}/>}
 {registersOpen&&project&&<RegisterPanel projectId={project.id} tabs={knowledgeTabs("registers")} onClose={()=>setRegistersOpen(false)} onOpenReference={openRegisterReference}/>}
 {planTarget!==null&&project&&<PlanPanel key={project.id} projectId={project.id} ready={ready} initialWork={planTarget} tabs={overviewTabs("plan")} onOpenWork={id=>dashboardWork(id)} onOpenNote={id=>dashboardNote(id)} onOpenArchitecture={id=>go("architecture",()=>openArchitecture(id,false))} onClose={()=>setPlanTarget(null)}/>}
 {collaborationOpen&&project&&<CollaborationPanel onOpenPlan={id=>go("plan",()=>setPlanTarget(id))} key={project.id+":"+(chatPage?"chat":"work")+":"+overviewRouteEpoch} projectId={project.id} ready={ready} onOpenChat={id=>dashboardChat(id)} onOpenWork={id=>dashboardWork(id)} initialTab={chatPage?"chat":"work"} tabs={overviewTabs(chatPage?"chat":"collaboration")} initialWorkId={workTarget||undefined} initialSlotId={chatTarget||undefined} initialWorkStatus={workFilter} initialChatAvailability={chatFilter} initialNewWork={newWork} onOpenGithub={openGithub} onOpenArchitecture={openArchitecture} onClose={()=>{setCollaborationOpen(false);setWorkTarget(null);setChatTarget(null);setWorkFilter(undefined);setChatFilter(undefined);setNewWork(false);}}/>}
 {contextOpen&&project&&<ContextPanel key={project.id+":"+overviewRouteEpoch} projectId={project.id} initialView={contextSection} initialNote={contextSection==="explorer"&&note?.visibility==="AI"&&note.projectId===project.id?note.id:undefined} onClose={()=>setContextOpen(false)}/>}
 {modal==="settings"&&<WorkspacePage title="Settings" closeDisabled={busy||backupBusy} onClose={()=>setModal(null)}>
  <Layout className="workspace-content settings-columns">
   <Layout className="panel-stack">
    <Panel variant="workspace" icon="folder" title="Project">
     {project?<ButtonGroup label="Project actions"><Button variant="primary" icon="settings" onClick={()=>{if(requestLeave())openProjectDialog(true);}}>Project settings</Button><Button icon="download" disabled={busy||dirty} onClick={exportProject}>Export project JSON</Button><Button icon="download" disabled={busy||dirty} onClick={()=>void exportPortableProject()}>Export portable project</Button></ButtonGroup>:<Text as="p" className="muted">Select a project to configure it.</Text>}
    </Panel>
    <Panel variant="workspace" icon="folder" title="Project review ZIP">
     <Layout className="panel-list">
      <Button disabled={!ready||busy||dirty} onClick={()=>void reviewProject("import")} onDragOver={e=>{if(e.dataTransfer.types.includes("Files")){e.preventDefault();e.dataTransfer.dropEffect="copy";}}} onDrop={e=>{
      e.preventDefault();e.stopPropagation();
      if(e.dataTransfer.files.length!==1||!e.dataTransfer.files[0].name.toLowerCase().endsWith(".zip")){setError("Drop one project ZIP.");return;}
      void reviewProject("import",e.dataTransfer.files[0]);
     }}>Import review ZIP · Choose or drop a file</Button>
      <Text as="small">Preview a full project or edited JSON files. Missing files are kept.</Text>
      <Text as="small" className="muted">Exports include private records, history, assets and saved source. Share only with trusted reviewers.</Text>
      <ButtonGroup label="Project review"><Button icon="download" disabled={!project||busy||dirty} onClick={()=>void reviewProject("export")}>Export review ZIP</Button></ButtonGroup>
     </Layout>
    </Panel>
    <Panel variant="workspace" icon="ai" title="AI connections" footer={<Button icon="settings" disabled={!project||!ready||busy} onClick={routes.context.run}>Permissions and transport</Button>}>
     <Layout className="panel-list">
      <Layout className="status-line"><Text as="strong">Local MCP</Text><StatusBadge label={mcpActive?"Grant enabled":"Grant disabled"} tone={mcpActive?"success":"neutral"}/></Layout>
      <Layout className="status-line"><Text as="strong">Remote grant</Text><StatusBadge label={remoteActive?"Enabled":"Disabled"} tone={remoteActive?"success":"neutral"}/></Layout>
     </Layout>
    </Panel>
    {project&&<RuntimeSettings key={project.id} projectId={project.id}/>}
    <Panel variant="workspace" icon="settings" title="Keyboard shortcuts"><PickerShortcutSetting/></Panel>
    <Panel variant="workspace" icon="view" title="Appearance">
     <Layout className="panel-list"><Layout className="status-line"><Switch label="Use dark appearance" checked={theme==="dark"} onChange={v=>setTheme(v?"dark":"light")}/></Layout><Layout className="status-line"><Switch label="Expand sidebar labels" checked={sidebarExpanded} onChange={setSidebarExpanded}/></Layout></Layout>
    </Panel>

   </Layout>
   <Layout className="panel-stack">
    <Panel variant="workspace" icon="archive" title="Storage">
     {storageInfo?<><FieldLabel className="edit-label">Storage configuration<Text as="code" className="path">{storageInfo.locator}</Text></FieldLabel>
      {[["root","Storage root",storageInfo.root],["data","Data",storageInfo.paths.data]].map(([category,label,value])=><FieldLabel className="edit-label" key={category}>{label}<Layout className="path-control"><FieldInput readOnly value={value} aria-label={label+" directory"}/><Button icon="settings" disabled={backupBusy||busy||dirty||!ready} onClick={()=>void changeStorage(category)}>Change {label}</Button></Layout></FieldLabel>)}
      <AccordionSection label="Advanced storage locations">{Object.entries(storageInfo.paths).filter(([k])=>k!=="data").map(([category,value])=>{const label=category==="mcp"?"MCP":category.charAt(0).toUpperCase()+category.slice(1);return <FieldLabel className="edit-label" key={category}>{label}<Layout className="path-control"><FieldInput readOnly value={value} aria-label={label+" directory"}/><Button icon="settings" disabled={backupBusy||busy||dirty||!ready} onClick={()=>void changeStorage(category)}>Change {label}</Button></Layout></FieldLabel>;})}</AccordionSection>
     </>:<FieldLabel className="edit-label">Data directory<Text as="code" className="path">{dataPath}</Text></FieldLabel>}
    </Panel>
    <Panel variant="workspace" icon="copy" title="Backup &amp; recovery">
     <Button icon="archive" disabled={backupBusy||!ready} onClick={async()=>{setBackupBusy(true);setBackupResult("");try{const r=await api.backup();if(r.saved)setBackupResult("Backup saved · "+r.projects+" projects · "+r.bytes?.toLocaleString()+" bytes");}catch(e){setBackupResult(transferError(e,"backup"));}finally{setBackupBusy(false);}}}>{backupBusy?"Backing up…":"Back up database"}</Button>
     {backupResult&&<Text as="p" role="status">{backupResult}</Text>}
     <Layout className="panel-stack"><Text as="h3">Restore workspace</Text><Text as="p" className="muted">Restore to an empty directory without replacing your database. Opening a workspace restarts Architect and revokes MCP grants.</Text>
      <ButtonGroup label="Restore actions"><Button icon="restore" disabled={backupBusy||busy||dirty} onClick={async()=>{setBackupBusy(true);setBackupResult("");try{const r=await api.restoreCopy();if(r?.restored){setRestored(r);setBackupResult("Restored copy created · "+r.projects+" projects");}}catch(e){setBackupResult(transferError(e,"restore"));}finally{setBackupBusy(false);}}}>Restore backup to new directory</Button><Button icon="external" disabled={backupBusy||busy||dirty} onClick={async()=>{setBackupBusy(true);try{await api.openWorkspace();}catch(e){setBackupResult(transferError(e,"open"));}finally{setBackupBusy(false);}}}>Open existing workspace</Button></ButtonGroup>
     </Layout>
     {restored&&<Layout className="arch-block"><Text as="code" className="path">{restored.directory}</Text><Button icon="external" disabled={backupBusy||busy||dirty} onClick={async()=>{setBackupBusy(true);try{await api.openRestored();}catch(e){setBackupResult(transferError(e,"open"));}finally{setBackupBusy(false);}}}>Open restored copy</Button></Layout>}
     {dirty&&<Text as="p" className="muted">Save the current draft before switching workspaces.</Text>}
    </Panel>
    <JanitorPanel/>
   </Layout>
  </Layout>
 </WorkspacePage>}</ArchitectShell>}
 {modal&&modal!=="settings"&&<ModalWindow open title={modal==="new"?"New project":"Project settings"} closeLabel="Close dialog" size="medium" critical movable={false} closeDisabled={busy||backupBusy} onClose={()=>setModal(null)}><Form onSubmit={e=>{e.preventDefault();void submitProject();}}><FieldLabel className="edit-label">Project name<FieldInput autoFocus aria-label="Project name" disabled={busy} value={name} onChange={e=>setName(e.target.value)} required maxLength={512}/></FieldLabel><FieldLabel className="edit-label">Local source root (optional)<Layout className="path-control"><FieldInput readOnly value={root||""} placeholder="Not attached"/><Button icon="search" type="button" disabled={busy} onClick={async()=>{try{const r=await api.chooseRoot();if(r)setRoot(r);}catch(e){fail(e);}}}>Browse</Button>{root&&<Button icon="close" type="button" disabled={busy} onClick={()=>setRoot(null)}>Clear</Button>}</Layout></FieldLabel><Layout className="actions">{modal==="edit"&&<Button icon="download" type="button" disabled={busy||dirty||projectDirty} onClick={exportPortableProject}>Export portable project</Button>}<Button icon="close" type="button" disabled={busy} onClick={()=>setModal(null)}>Cancel</Button><Button icon="save" type="submit" variant="primary" disabled={busy||!name.trim()}>{modal==="new"?"Create project":"Save project"}</Button></Layout></Form></ModalWindow>}</WorkspaceExperienceProvider></SpatialContractProvider></ShellSurface>
}
createRoot(document.getElementById("root")!).render(<WorkspaceNavigation><App/></WorkspaceNavigation>);
