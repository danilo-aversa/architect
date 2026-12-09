import React,{useEffect,useRef,useState} from "react";

type Doc={id:string;projectId:string;title:string;summary:string;revision:string|null;archived:boolean;updatedAt?:string;origin?:string|null};
type Section={id:string;documentId:string;parentId:string|null;position?:number;title:string;body:string;revision:string|null;archived:boolean;updatedAt?:string};
type SectionMeta={id:string;parentId:string|null;title:string;revision:string;archived:boolean;depth:number;bodyBytes:number};
type Page<T>={items:T[];nextOffset:number|null};
type Historical=Doc|Section;
const api=window.architect;
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const freshDoc=(projectId:string):Doc=>({id:crypto.randomUUID(),projectId,title:"",summary:"",revision:null,archived:false});
const freshSection=(documentId:string,parentId:string|null):Section=>({id:crypto.randomUUID(),documentId,parentId,title:"",body:"",revision:null,archived:false});

export function DocumentsPanel({projectId,onClose}:{projectId:string;onClose:()=>void}){
 const [docs,setDocs]=useState<Doc[]>([]),[query,setQuery]=useState(""),[archive,setArchive]=useState(false),[docMore,setDocMore]=useState<number|null>(null);
 const [doc,setDoc]=useState<Doc|null>(null),[docDirty,setDocDirty]=useState(false);
 const [sections,setSections]=useState<SectionMeta[]>([]),[sectionMore,setSectionMore]=useState<number|null>(null),[sectionQuery,setSectionQuery]=useState(""),[includeArchived,setIncludeArchived]=useState(false);
 const [section,setSection]=useState<Section|null>(null),[sectionDirty,setSectionDirty]=useState(false),[parent,setParent]=useState("");
 const [history,setHistory]=useState<{kind:"document"|"section";id:string;items:Historical[];nextOffset:number|null}|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const action=useRef(false),listTicket=useRef(0),treeTicket=useRef(0),docTicket=useRef(0),sectionTicket=useRef(0);
 function confirmDoc(){return !action.current&&(!(docDirty||sectionDirty)||confirm("Discard unsaved document or section changes?"));}
 function confirmSection(){return !action.current&&(!sectionDirty||confirm("Discard unsaved section changes?"));}
 function clearSection(){sectionTicket.current++;setSection(null);setSectionDirty(false);setParent("");setHistory(null);}
 function clearDoc(){docTicket.current++;treeTicket.current++;clearSection();setDoc(null);setDocDirty(false);setSections([]);setSectionMore(null);setSectionQuery("");setIncludeArchived(false);}
 async function loadDocs(offset=0,archived=archive){
   const t=++listTicket.current;
   try{const r=await api.call<Page<Doc>>("document.list",{projectId,query,archived,limit:30,offset});if(t===listTicket.current){setDocs(v=>offset?[...v,...r.items]:r.items);setDocMore(r.nextOffset);}}
   catch(e){if(t===listTicket.current)setError(errorText(e));}
 }
 async function loadTree(id:string,offset=0,q=sectionQuery,old=includeArchived){
   const t=++treeTicket.current;
   try{const r=await api.call<Page<SectionMeta>>("document.sections",{projectId,documentId:id,query:q,includeArchived:old,limit:60,offset});if(t===treeTicket.current){setSections(v=>offset?[...v,...r.items]:r.items);setSectionMore(r.nextOffset);}}
   catch(e){if(t===treeTicket.current)setError(errorText(e));}
 }
 useEffect(()=>{const timer=setTimeout(()=>void loadDocs(),180);return()=>{clearTimeout(timer);listTicket.current++;};},[projectId,query,archive]);
 useEffect(()=>{if(!doc?.revision)return;setSections([]);setSectionMore(null);const timer=setTimeout(()=>void loadTree(doc.id),160);return()=>{clearTimeout(timer);treeTicket.current++;};},[doc?.id,doc?.revision===null,sectionQuery,includeArchived]);
 useEffect(()=>{const handler=(event:BeforeUnloadEvent)=>{if(docDirty||sectionDirty||busy){event.preventDefault();event.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[docDirty,sectionDirty,busy]);
 async function selectDoc(id:string){
   if(!confirmDoc())return;clearDoc();setError("");setMessage("");const t=++docTicket.current;
   try{const d=await api.call<Doc>("document.get",{projectId,id});if(t===docTicket.current){setDoc(d);}}
   catch(e){if(t===docTicket.current)setError(errorText(e));}
 }
 function newDoc(){if(!confirmDoc())return;clearDoc();setArchive(false);setDoc(freshDoc(projectId));setError("");setMessage("");}
 async function selectSection(id:string){
   if(!doc?.revision||!confirmSection())return;clearSection();setError("");setMessage("");const t=++sectionTicket.current;
   try{const s=await api.call<Section>("document.section.get",{projectId,documentId:doc.id,id});if(t===sectionTicket.current){setSection(s);setParent(s.parentId||"");}}
   catch(e){if(t===sectionTicket.current)setError(errorText(e));}
 }
 function newSection(parentId:string|null){if(!doc?.revision||doc.archived||!confirmSection())return;clearSection();setSection(freshSection(doc.id,parentId));setParent(parentId||"");setError("");setMessage("");}
 function docField<K extends keyof Doc>(k:K,v:Doc[K]){setDoc(d=>d?{...d,[k]:v}:d);setDocDirty(true);setMessage("");}
 function sectionField<K extends keyof Section>(k:K,v:Section[K]){setSection(s=>s?{...s,[k]:v}:s);setSectionDirty(true);setMessage("");}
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
 function importMarkdown(){if(!confirmDoc())return;void run(()=>api.importDocument(projectId),async r=>{if(!r)return;clearDoc();setArchive(r.document.archived);setDoc(r.document);setMessage(r.alreadyImported?"Identical Markdown already imported":"Markdown imported · "+r.sections+" sections");await loadDocs(0,r.document.archived);});}
 function exportMarkdown(){if(!doc?.revision||docDirty||sectionDirty)return;void run(()=>api.exportDocument(projectId,doc.id),r=>{if(r.exported)setMessage("Markdown exported");});}
 async function showHistory(kind:"document"|"section",offset=0){
   if(!doc?.revision)return;const record=kind==="document"?doc:section;if(!record?.revision)return;
   const dt=docTicket.current,st=sectionTicket.current;
   try{const r=await api.call<Page<Historical>>("document.history",{projectId,documentId:doc.id,id:record.id,recordKind:kind,limit:3,offset});
     if(dt===docTicket.current&&st===sectionTicket.current)setHistory(v=>({kind,id:record.id,items:offset&&v?.id===record.id?[...v.items,...r.items]:r.items,nextOffset:r.nextOffset}));
   }catch(e){setError(errorText(e));}
 }
 return <div className="overlay"><div className="dialog documents-dialog" role="dialog" aria-modal="true" aria-label="Documents">
 <div className="dialog-head"><h2>Documents</h2><button aria-label="Close documents" disabled={busy} onClick={()=>{if(confirmDoc())onClose();}}>Close</button></div>
 <div className="docs-layout"><aside className="docs-list">
 <div className="context-tools"><button className="primary" disabled={busy} onClick={newDoc}>New document</button><button disabled={busy} onClick={importMarkdown}>Import Markdown</button></div>
 <label className="search"><input aria-label="Search documents" placeholder="Search documents" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 <label className="arch-check"><input type="checkbox" checked={archive} onChange={e=>setArchive(e.target.checked)}/> Archived documents</label>
 {docs.map(d=><button key={d.id} className={"note-row "+(doc?.id===d.id?"selected":"")} disabled={busy} onClick={()=>selectDoc(d.id)}><strong>{d.title}</strong><small>r{d.revision}{d.origin?" · imported":""}</small></button>)}
 {docMore!==null&&<button onClick={()=>loadDocs(docMore)}>More documents</button>}{!docs.length&&<p className="muted">No matching documents.</p>}
 {doc?.revision&&<div className="docs-contents"><h3>Contents</h3><div className="context-tools"><button disabled={busy||doc.archived} onClick={()=>newSection(null)}>Add root section</button><button disabled={busy||doc.archived||!section?.revision||section.archived} onClick={()=>newSection(section!.id)}>Add child section</button></div>
 <label className="search"><input aria-label="Search document sections" value={sectionQuery} onChange={e=>setSectionQuery(e.target.value)} placeholder="Search sections"/></label>
 <label className="arch-check"><input type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/> Include archived sections</label>
 {sections.map(s=><button key={s.id} className={"note-row docs-section "+(section?.id===s.id?"selected":"")} style={{paddingLeft:8+Math.min(s.depth-1,5)*14}} disabled={busy} onClick={()=>selectSection(s.id)}><strong>{s.title}</strong><small>{s.archived?"Archived · ":""}r{s.revision}</small></button>)}
 {sectionMore!==null&&<button onClick={()=>loadTree(doc.id,sectionMore)}>More sections</button>}{!sections.length&&<p className="muted">No matching sections.</p>}</div>}
 </aside><section className="docs-detail">
 {doc?<><div className="context-tools"><span>{doc.archived?"Archived document":doc.revision?"Document · r"+doc.revision:"New document"}</span>
 {doc.revision&&<><button disabled={busy} onClick={()=>showHistory("document")}>Document history</button><button disabled={busy} onClick={toggleDoc}>{doc.archived?"Restore document":"Archive document"}</button><button disabled={busy||docDirty||sectionDirty} onClick={exportMarkdown}>Export Markdown</button></>}
 {!doc.archived&&<button className="primary" disabled={busy||!doc.title.trim()||(!docDirty&&!!doc.revision)} onClick={saveDoc}>Save document</button>}</div>
 <fieldset disabled={busy||doc.archived}><label className="edit-label">Document title<input aria-label="Document title" value={doc.title} onChange={e=>docField("title",e.target.value)} maxLength={256}/></label><label className="edit-label">Summary<textarea aria-label="Document summary" value={doc.summary} onChange={e=>docField("summary",e.target.value)} maxLength={4096}/></label></fieldset>
 {section&&<div className="arch-block"><div className="context-tools"><h3>{section.revision?"Section · r"+section.revision:"New section"}</h3>
 {section.revision&&<><button disabled={busy} onClick={()=>showHistory("section")}>Section history</button><button disabled={busy||doc.archived} onClick={toggleSection}>{section.archived?"Restore section":"Archive section"}</button></>}
 {!doc.archived&&!section.archived&&<button className="primary" disabled={busy||!section.title.trim()||(!sectionDirty&&!!section.revision)} onClick={saveSection}>Save section</button>}</div>
 <fieldset disabled={busy||doc.archived||section.archived}><label className="edit-label">Section title<input aria-label="Section title" value={section.title} onChange={e=>sectionField("title",e.target.value)} maxLength={256}/></label><label className="edit-label">Markdown body<textarea className="docs-body" aria-label="Section Markdown" value={section.body} onChange={e=>sectionField("body",e.target.value)}/></label></fieldset>
 {section.revision&&!section.archived&&!doc.archived&&<div className="context-tools"><button disabled={busy||sectionDirty} onClick={()=>move("up")}>Move up</button><button disabled={busy||sectionDirty} onClick={()=>move("down")}>Move down</button><label className="edit-label docs-parent">Parent<select aria-label="Section parent" value={parent} onChange={e=>setParent(e.target.value)}><option value="">Root</option>{parent&&!sections.some(s=>s.id===parent)&&<option value={parent}>Current parent</option>}{sections.filter(s=>!s.archived&&s.id!==section.id).map(s=><option key={s.id} value={s.id}>{"—".repeat(s.depth-1)} {s.title}</option>)}</select></label><button disabled={busy||sectionDirty||parent===(section.parentId||"")} onClick={()=>move("parent")}>Move to parent</button></div>}
 </div>}
 {history&&<div className="arch-block"><div className="context-tools"><h3>{history.kind==="section"?"Section":"Document"} history</h3><button onClick={()=>setHistory(null)}>Close history</button></div>{history.items.map(v=><details key={v.revision}><summary>r{v.revision} · {v.title}</summary><pre className="arch-source">{"body" in v?v.body:v.summary}</pre></details>)}{history.nextOffset!==null&&<button onClick={()=>showHistory(history.kind,history.nextOffset!)}>More revisions</button>}</div>}
 {!section&&doc.revision&&<p className="muted">Select a section in Contents or add a new one. Only the selected section body is loaded.</p>}
 </>:<p className="muted">Create a document or import a Markdown file.</p>}
 {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}</section></div></div></div>
}
