import { type WorkspaceTabOptions, type TreeNode, ActionMenu, DocumentReader, DocumentationWorkspace, TreeView, RecordTitleInput, Icon, Layout, Text, FieldGroup, FieldLabel, FieldInput, FieldSelect, FieldOption, FieldTextArea, Button, ListRow, WorkspacePage, AccordionSection, CollectionHeader, WorkspaceEmpty, RecordToolbar, RecordBody } from "./ui/index.js";
import {useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import {ArchitectureBacklinks} from "./architecture-backlinks";
import {ContentBlockCard,ContentBlockEditor,type ContentBlockEdit} from "./content-blocks.js";

type Doc={id:string;projectId:string;title:string;summary:string;revision:string|null;archived:boolean;updatedAt?:string;origin?:string|null};
type Section={blockEdits?:ContentBlockEdit[];id:string;documentId:string;parentId:string|null;position?:number;title:string;body:string;revision:string|null;archived:boolean;updatedAt?:string};
type SectionMeta={id:string;parentId:string|null;title:string;revision:string;archived:boolean;depth:number;bodyBytes:number};
type Page<T>={items:T[];nextOffset:number|null};
type Historical=Doc|Section;
const api=window.architect;
const sharedSectionDraftNotice="AI updated this section. Your draft is preserved; reload before saving.";
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const freshDoc=(projectId:string):Doc=>({id:crypto.randomUUID(),projectId,title:"",summary:"",revision:null,archived:false});
const freshSection=(documentId:string,parentId:string|null):Section=>({id:crypto.randomUUID(),documentId,parentId,title:"",body:"",revision:null,archived:false});

export function DocumentsPanel({projectId,onClose,tabs,initialDocumentId,initialSectionId,onOpenArchitecture}:{projectId:string;onClose:()=>void;tabs:WorkspaceTabOptions;initialDocumentId?:string;initialSectionId?:string;onOpenArchitecture:(id:string,archived:boolean)=>void}){
 const [authoring,setAuthoring]=useState(false),[sectionSearchOpen,setSectionSearchOpen]=useState(false),[listPending,setListPending]=useState(true),[listError,setListError]=useState("");
 const [docs,setDocs]=useState<Doc[]>([]),[query,setQuery]=useState(""),[archive,setArchive]=useState(false),[docMore,setDocMore]=useState<number|null>(null);
 const [doc,setDoc]=useState<Doc|null>(null),[docDirty,setDocDirty]=useState(false);
 const [sections,setSections]=useState<SectionMeta[]>([]),[sectionMore,setSectionMore]=useState<number|null>(null),[sectionQuery,setSectionQuery]=useState(""),[includeArchived,setIncludeArchived]=useState(false);
 const [sectionCaret,setSectionCaret]=useState<{id:string;offset:number}>();
 const [section,setSection]=useState<Section|null>(null),[sectionDirty,setSectionDirty]=useState(false),[parent,setParent]=useState("");
 const [history,setHistory]=useState<{kind:"document"|"section";id:string;items:Historical[];nextOffset:number|null}|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const action=useRef(false),listTicket=useRef(0),treeTicket=useRef(0),docTicket=useRef(0),sectionTicket=useRef(0);
 const draftVersion=useRef(0),blockEditorOpen=useRef(false);
 const onBlockEditingChange=useCallback((editing:boolean)=>{
   blockEditorOpen.current=editing;
   if(editing)draftVersion.current++;
 },[]);
 function confirmDoc(){return !action.current&&(!(docDirty||sectionDirty||blockEditorOpen.current)||confirm("Discard unsaved document or section changes?"));}
 function confirmSection(){return !action.current&&(!(sectionDirty||blockEditorOpen.current)||confirm("Discard unsaved section changes?"));}
 function clearSection(){sectionTicket.current++;setSection(null);setSectionDirty(false);setParent("");setHistory(null);}
 function clearDoc(){docTicket.current++;treeTicket.current++;clearSection();setDoc(null);setDocDirty(false);setSections([]);setSectionMore(null);setSectionQuery("");setIncludeArchived(false);}
 async function loadDocs(offset=0,archived=archive){
   const t=++listTicket.current;setListPending(true);setListError("");
   try{const r=await api.call<Page<Doc>>("document.list",{projectId,query,archived,limit:30,offset});if(t===listTicket.current){setDocs(v=>offset?[...v,...r.items]:r.items);setDocMore(r.nextOffset);}}
   catch(e){if(t===listTicket.current)setListError(errorText(e));}
   finally{if(t===listTicket.current)setListPending(false);}
 }
 async function loadTree(id:string,offset=0,q=sectionQuery,old=includeArchived){
   const t=++treeTicket.current;
   try{const r=await api.call<Page<SectionMeta>>("document.sections",{projectId,documentId:id,query:q,includeArchived:old,limit:60,offset});if(t===treeTicket.current){setSections(v=>offset?[...v,...r.items]:r.items);setSectionMore(r.nextOffset);}}
   catch(e){if(t===treeTicket.current)setError(errorText(e));}
 }
 useEffect(()=>{const timer=setTimeout(()=>void loadDocs(),180);return()=>{clearTimeout(timer);listTicket.current++;};},[projectId,query,archive]);
 useEffect(()=>{if(!doc?.revision)return;setSections([]);setSectionMore(null);const timer=setTimeout(()=>void loadTree(doc.id),160);return()=>{clearTimeout(timer);treeTicket.current++;};},[doc?.id,doc?.revision===null,sectionQuery,includeArchived]);
 useEffect(()=>{const handler=(event:BeforeUnloadEvent)=>{if(docDirty||sectionDirty||blockEditorOpen.current||busy){event.preventDefault();event.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[docDirty,sectionDirty,busy]);
 async function selectDoc(id:string){
   if(!confirmDoc())return;if(doc?.id===id){clearSection();return;}clearDoc();setError("");setMessage("");const t=++docTicket.current;
   try{const d=await api.call<Doc>("document.get",{projectId,id});if(t===docTicket.current){setDoc(d);}}
   catch(e){if(t===docTicket.current)setError(errorText(e));}
 }
 useEffect(()=>{
   if(!initialDocumentId)return;const t=++docTicket.current;
   void (async()=>{try{const d=await api.call<Doc>("document.get",{projectId,id:initialDocumentId});
      if(t!==docTicket.current)return;setDoc(d);setArchive(d.archived);
      if(initialSectionId){const st=++sectionTicket.current;const s=await api.call<Section>("document.section.get",{projectId,documentId:d.id,id:initialSectionId});
        if(t===docTicket.current&&st===sectionTicket.current){setSection(s);setParent(s.parentId||"");setIncludeArchived(s.archived);}}
    }catch(e){if(t===docTicket.current)setError(errorText(e));}})();
   return()=>{docTicket.current++;sectionTicket.current++;};
 },[projectId,initialDocumentId,initialSectionId]);
 function newDoc(){if(!confirmDoc())return;clearDoc();setArchive(false);setDoc(freshDoc(projectId));setError("");setMessage("");}
 async function selectSection(id:string,refresh=false){
   if(!doc?.revision||!confirmSection())return;
   if(!refresh)clearSection();
   setError("");setMessage("");
   const t=++sectionTicket.current, version=draftVersion.current;
   try{
    const s=await api.call<Section>("document.section.get",{projectId,documentId:doc.id,id});
    if(t!==sectionTicket.current)return;
    if(refresh&&version!==draftVersion.current){setMessage(sharedSectionDraftNotice);return;}
    setSection(s);setParent(s.parentId||"");
   }catch(e){if(t===sectionTicket.current)setError(errorText(e));}
 }
 useEffect(()=>api.onDocumentChanged(change=>{
   if(change.projectId!==projectId||change.documentId!==doc?.id)return;
   void loadTree(doc.id);
   if(section?.id!==change.id)return;
   if(sectionDirty||docDirty||blockEditorOpen.current||action.current){setMessage(sharedSectionDraftNotice);return;}
   void selectSection(change.id,true);
 }),[projectId,doc?.id,docDirty,section?.id,sectionDirty,sectionQuery,includeArchived,busy]);
 function newSection(parentId:string|null){if(!doc?.revision||doc.archived||!confirmSection())return;clearSection();setSection(freshSection(doc.id,parentId));setParent(parentId||"");setError("");setMessage("");}
 function docField<K extends keyof Doc>(k:K,v:Doc[K]){draftVersion.current++;setDoc(d=>d?{...d,[k]:v}:d);setDocDirty(true);setMessage("");}
 function sectionField<K extends keyof Section>(k:K,v:Section[K]){draftVersion.current++;setSection(s=>s?{...s,[k]:v}:s);setSectionDirty(true);setMessage("");}
 async function run<T>(operation:()=>Promise<T>,apply:(v:T)=>Promise<void>|void){
   if(action.current)return;action.current=true;setBusy(true);setError("");setMessage("");
   try{await apply(await operation());}catch(e){setError(errorText(e));}finally{action.current=false;setBusy(false);}
 }
 function saveDoc(){if(!doc||!doc.title.trim())return;void run(()=>api.call<Doc>("document.save",doc),async d=>{setDoc(d);setDocDirty(false);setHistory(null);setMessage("Document saved");await loadDocs();});}
 function saveSection(){if(!doc||!section||!section.title.trim())return;void run(()=>api.call<Section>("document.section.save",{projectId,...section}),async s=>{setSection(s);setSectionDirty(false);setParent(s.parentId||"");setHistory(null);setMessage("Section saved");await loadTree(doc.id);});}
 function toggleDoc(){if(!doc?.revision||!confirmDoc())return;if(!doc.archived&&!confirm("Archive this document? All sections and history are retained."))return;
   void run(()=>api.call<Doc>(doc.archived?"document.restore":"document.archive",{projectId,id:doc.id,revision:doc.revision}),async d=>{setDoc(d);setDocDirty(false);clearSection();setMessage(d.archived?"Document archived":"Document restored");await loadDocs();});}
 function toggleSection(){if(!doc||!section?.revision||!confirmSection())return;
   void run(()=>api.call<Section>(section.archived?"document.section.restore":"document.section.archive",{projectId,documentId:doc.id,id:section.id,revision:section.revision}),async s=>{setSection(s);setSectionDirty(false);setHistory(null);setMessage(s.archived?"Section archived":"Section restored");await loadTree(doc.id);});}
 function move(mode:"up"|"down"|"parent"){if(!doc||!section?.revision||sectionDirty)return;
   void run(()=>api.call<Section>("document.section.move",{projectId,documentId:doc.id,id:section.id,revision:section.revision,mode,...(mode==="parent"?{parentId:parent||null}:{})}),async s=>{setSection(s);setParent(s.parentId||"");setHistory(null);setMessage("Section position saved");await loadTree(doc.id);});}
 function importDocument(){if(!confirmDoc())return;void run(()=>api.importDocument(projectId),async r=>{if(!r)return;clearDoc();setArchive(r.document.archived);setDoc(r.document);setMessage(r.alreadyImported? "Identical document already imported":"Document imported · "+r.sections+" sections");await loadDocs(0,r.document.archived);});}
 function exportMarkdown(){if(!doc?.revision||docDirty||sectionDirty)return;void run(()=>api.exportDocument(projectId,doc.id),r=>{if(r.exported)setMessage("Markdown exported");});}
 async function showHistory(kind:"document"|"section",offset=0){
   if(!doc?.revision)return;const record=kind==="document"?doc:section;if(!record?.revision)return;
   const dt=docTicket.current,st=sectionTicket.current;
   try{const r=await api.call<Page<Historical>>("document.history",{projectId,documentId:doc.id,id:record.id,recordKind:kind,limit:3,offset});
     if(dt===docTicket.current&&st===sectionTicket.current)setHistory(v=>({kind,id:record.id,items:offset&&v?.id===record.id?[...v.items,...r.items]:r.items,nextOffset:r.nextOffset}));
   }catch(e){setError(errorText(e));}
 }
 const knownSections=new Set(sections.map(item=>item.id));
 const sectionGroups=new Map<string|null,SectionMeta[]>();
 for(const item of sections){
  const parent=item.parentId&&knownSections.has(item.parentId)?item.parentId:null;
  const group=sectionGroups.get(parent)??[];group.push(item);sectionGroups.set(parent,group);
 }
 function branch(parentId:string|null):TreeNode[]{
  return (sectionGroups.get(parentId)??[]).map(item=>{
   const children=branch(item.id);
   return {id:"section:"+item.id,label:item.title,icon:"file",disabled:busy,selectable:true,children:children.length?children:undefined};
  });
 }
 const documentNodes:TreeNode[]=docs.map(item=>({
  id:"document:"+item.id,label:item.title,icon:"document",disabled:busy,selectable:true,
  children:item.id===doc?.id&&sections.length?branch(null):undefined
 }));
 function choosePage(key:string){
  const separator=key.indexOf(":");
  const kind=key.slice(0,separator),id=key.slice(separator+1);
  if(kind==="document")void selectDoc(id);else if(kind==="section")void selectSection(id);
 }
 const breadcrumbs:{label:string;onSelect:()=>void}[]=[];
 if(doc&&section){
  const id=doc.id;
  breadcrumbs.push({label:doc.title,onSelect:()=>void selectDoc(id)});
  const parents=[];let current=section.parentId;
  while(current&&parents.length<16){
   const ancestor=sections.find(s=>s.id===current);if(!ancestor)break;
   parents.unshift({label:ancestor.title,onSelect:()=>void selectSection(ancestor.id)});
   current=ancestor.parentId;
  }
  breadcrumbs.push(...parents);
 }
 const sectionIndex=section?sections.findIndex(item=>item.id===section.id):-1;
 function neighbour(offset:number){
  const item=sections[sectionIndex+offset];
  return !sectionQuery&&!includeArchived&&item&&sectionIndex>=0?{label:item.title,onSelect:()=>void selectSection(item.id)}:undefined;
 }
 const index=<Layout as="section" aria-label="Documents and contents" className="docs-list">
  <CollectionHeader label={archive?"Archived documents":"Documents"}>{doc?.revision&&<Button presentation="icon" icon="search" aria-label="Search sections" aria-expanded={sectionSearchOpen} onClick={()=>{setSectionSearchOpen(v=>!v);if(sectionSearchOpen)setSectionQuery("");}}>{null}</Button>}<ActionMenu label="Document actions" disabled={busy} actions={[
   {id:"create",label:"New document",icon:"add",run:()=>{setAuthoring(true);newDoc();}},
   {id:"import",label:"Import document",icon:"document",run:importDocument},
   {id:"archive",label:archive?"Show active documents":"Show archived documents",icon:"archive",run:()=>{if(confirmDoc()){clearDoc();setArchive(v=>!v);}}}
  ]}/></CollectionHeader>
  <FieldLabel className="search"><Icon name="search"/><FieldInput aria-label="Search documents" placeholder="Search documents" value={query} onChange={e=>setQuery(e.target.value)}/></FieldLabel>
  {doc?.revision&&<Layout className="docs-contents">
   {sectionSearchOpen&&<FieldLabel className="search"><Icon name="search"/><FieldInput autoFocus aria-label="Search document sections" value={sectionQuery} onChange={e=>setSectionQuery(e.target.value)} placeholder="Search sections"/></FieldLabel>}
   {authoring&&<><Layout className="context-tools"><Button icon="add" disabled={busy||doc.archived} onClick={()=>newSection(null)}>Add root section</Button><Button icon="add" disabled={busy||doc.archived||!section?.revision||section.archived} onClick={()=>newSection(section!.id)}>Add child section</Button></Layout>
    <FieldLabel className="arch-check"><FieldInput type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/> Include archived sections</FieldLabel></>}
  </Layout>}
  <TreeView nodes={documentNodes} label="Document index" storageKey={"architect-document-tree:"+projectId}
   selected={section?.revision?"section:"+section.id:doc?.revision?"document:"+doc.id:""} onSelect={choosePage}/>
  {docMore!==null&&<Button icon="down" variant="link" onClick={()=>loadDocs(docMore)}>More documents</Button>}
  {sectionMore!==null&&doc&&<Button icon="down" variant="link" onClick={()=>loadTree(doc.id,sectionMore)}>More sections</Button>}
  {listError&&(doc||docs.length>0)&&<Text as="p" role="alert">{listError}</Text>}
  {sectionQuery&&!sections.length&&<Text as="p" className="muted">No matching sections.</Text>}
 </Layout>;
 return <WorkspacePage title="Knowledge" tabs={tabs} className="documents-dialog" onClose={onClose} canLeave={confirmDoc} closeDisabled={busy}>
 <DocumentationWorkspace label="Document index" navigation={index}><Layout as="section" className="docs-detail">
 {doc&&!authoring&&doc.revision?<><RecordToolbar label={doc.archived?"Archived document":"Document"}><Button icon="view" size="small" disabled={busy} onClick={()=>setAuthoring(true)}>Document details</Button></RecordToolbar><DocumentReader pageId={section?.id??doc.id} title={section?.title??doc.title} description={section?undefined:doc.summary}
  source={section?.body} label={section?"Section content":"Document content"} breadcrumbs={breadcrumbs}
   renderContentBlock={section?pin=><ContentBlockCard key={pin.revision} parent={{...section,projectId}} pin={pin}/>:undefined}
  previous={neighbour(-1)} next={section?neighbour(1):!sectionQuery&&sections[0]?{label:sections[0].title,onSelect:()=>void selectSection(sections[0]!.id)}:undefined}>
  <ArchitectureBacklinks projectId={projectId} targetKind={section?"section":"document"} targetId={section?.id??doc.id} onOpen={onOpenArchitecture}/>
 </DocumentReader></>:doc?<><RecordToolbar label={(doc.archived?"Archived":doc.revision?"Revision "+doc.revision:"New document")+(docDirty?" · Unsaved":"")}>
 {doc.revision&&<Button icon="view" size="small" disabled={busy||docDirty||sectionDirty} onClick={()=>setAuthoring(false)}>Read</Button>}
 {doc.revision&&<><Button presentation="icon" aria-label="Document history" title="Document history" disabled={busy} onClick={()=>showHistory("document")}><Icon name="clock"/></Button><Button presentation="icon" title={doc.archived?"Restore document":"Archive document"} aria-label={doc.archived?"Restore document":"Archive document"} disabled={busy} onClick={toggleDoc}><Icon name="folder"/></Button><Button presentation="icon" aria-label="Export Markdown" title="Export Markdown" disabled={busy||docDirty||sectionDirty} onClick={exportMarkdown}><Icon name="copy"/></Button></>}
 {!doc.archived&&<Button variant="primary" disabled={busy||!doc.title.trim()||(!docDirty&&!!doc.revision)} onClick={saveDoc}><Icon name="save"/>Save document</Button>}</RecordToolbar><RecordBody>
 <FieldGroup className="record-editor" disabled={busy||doc.archived}><RecordTitleInput label="Document title" value={doc.title} onChange={v=>docField("title",v)} maxLength={256}/><FieldLabel className="edit-label">Summary<FieldTextArea aria-label="Document summary" value={doc.summary} onChange={e=>docField("summary",e.target.value)} maxLength={4096}/></FieldLabel></FieldGroup>
 {section&&<Layout className="arch-block"><Layout className="context-tools"><Text as="h2">{section.revision?"Section · r"+section.revision:"New section"}</Text>
 {section.revision&&<><Button icon="clock" disabled={busy} onClick={()=>showHistory("section")}>Section history</Button><Button icon="archive" disabled={busy||doc.archived} onClick={toggleSection}>{section.archived?"Restore section":"Archive section"}</Button></>}
 {!doc.archived&&!section.archived&&<Button icon="save" variant="primary" disabled={busy||!section.title.trim()||(!sectionDirty&&!!section.revision)} onClick={saveSection}>Save section</Button>}</Layout>
 <FieldGroup disabled={busy||doc.archived||section.archived}><FieldLabel className="edit-label">Section title<FieldInput aria-label="Section title" value={section.title} onChange={e=>sectionField("title",e.target.value)} maxLength={256}/></FieldLabel><FieldLabel className="edit-label">Markdown body<FieldTextArea className="docs-body" aria-label="Section Markdown" value={section.body} onChange={e=>sectionField("body",e.target.value)}
    onSelect={event=>setSectionCaret({id:section.id,offset:event.currentTarget.selectionStart})}/></FieldLabel>
  <ContentBlockEditor parent={{...section,projectId}} body={section.body} caret={sectionCaret?.id===section.id?sectionCaret.offset:undefined} edits={section.blockEdits} onEditingChange={onBlockEditingChange}
    onChange={(value,body,offset)=>{if(body!==undefined)sectionField("body",body);if(offset!==undefined)setSectionCaret({id:section.id,offset});sectionField("blockEdits",value.length?value:undefined);}}/>
  </FieldGroup>
 {section.revision&&!section.archived&&!doc.archived&&<Layout className="context-tools"><Button icon="up" disabled={busy||sectionDirty} onClick={()=>move("up")}>Move up</Button><Button icon="down" disabled={busy||sectionDirty} onClick={()=>move("down")}>Move down</Button><FieldLabel className="edit-label docs-parent">Parent<FieldSelect aria-label="Section parent" value={parent} onChange={e=>setParent(e.target.value)}><FieldOption value="">Root</FieldOption>{parent&&!sections.some(s=>s.id===parent)&&<FieldOption value={parent}>Current parent</FieldOption>}{sections.filter(s=>!s.archived&&s.id!==section.id).map(s=><FieldOption key={s.id} value={s.id}>{"—".repeat(s.depth-1)} {s.title}</FieldOption>)}</FieldSelect></FieldLabel><Button icon="up" disabled={busy||sectionDirty||parent===(section.parentId||"")} onClick={()=>move("parent")}>Move to parent</Button></Layout>}
 </Layout>}
 {history&&<Layout className="arch-block"><Layout className="context-tools"><Text as="h2">{history.kind==="section"?"Section":"Document"} history</Text><Button icon="close" onClick={()=>setHistory(null)}>Close history</Button></Layout>{history.items.map(v=><AccordionSection key={v.revision} label={`r${v.revision} · ${v.title}`}>{"body" in v?<><DocumentReader pageId={v.id} title={v.title} source={v.body} label="Historical section content"
   renderContentBlock={pin=><ContentBlockCard key={pin.revision} parent={{...v,projectId}} pin={pin}/>}/>
   {section?.id===v.id&&!section.archived&&!doc.archived&&<Button icon="edit" disabled={busy} onClick={()=>{
     if(!confirmSection())return;
     draftVersion.current++;
     setSection({...section,title:v.title,body:v.body,blockEdits:undefined});setSectionDirty(true);setHistory(null);
   }}>Use as draft</Button>}</>:<Text as="p">{v.summary}</Text>}</AccordionSection>)}{history.nextOffset!==null&&<Button icon="down" onClick={()=>showHistory(history.kind,history.nextOffset!)}>More revisions</Button>}</Layout>}
 {!section&&doc.revision&&<WorkspaceEmpty icon="file" message="Select a section"/>}
 {doc?.revision&&<ArchitectureBacklinks key={doc.id} projectId={projectId} targetKind="document" targetId={doc.id} onOpen={(id,archived)=>{if(confirmDoc())onOpenArchitecture(id,archived);}}/>}
 {section?.revision&&<ArchitectureBacklinks key={section.id} projectId={projectId} targetKind="section" targetId={section.id} onOpen={(id,archived)=>{if(confirmDoc())onOpenArchitecture(id,archived);}}/>}
 </RecordBody></>:<WorkspaceEmpty icon={listError?"error":"file"} loading={listPending&&!docs.length} error={!!listError&&!docs.length}
  message={listPending&&!docs.length?"Loading documents…":listError&&!docs.length?"Documents unavailable":docs.length?"Select a document":query?"No matching documents":"No documents"}
  description={!docs.length?listError:undefined} action={listError&&!docs.length&&<Button icon="refresh" onClick={()=>void loadDocs()}>Retry</Button>}/>}
 {message&&<Text as="p" role="status">{message}</Text>}{error&&<Text as="p" role="alert">{error}</Text>}</Layout></DocumentationWorkspace></WorkspacePage>
}
