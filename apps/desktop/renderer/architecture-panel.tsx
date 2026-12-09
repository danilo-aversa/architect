import React,{useEffect,useRef,useState} from "react";

type Entity={id:string;projectId:string;name:string;kind:string;status:string;description:string;revision:string|null;archived:boolean;updatedAt?:string};
type Source={path:string;hash:string;startByte:number;endByte:number;firstLine:number;symbol?:string|null;symbolKind?:string|null;rootRevision:string};
type Edge={id:string;projectId:string;fromId:string;relation:string;targetKind:"entity"|"note"|"source";targetId:string|null;source:Source|null;rationale:string;revision:string;archived:boolean;attachmentChanged?:boolean;from:{id:string;name:string;archived:boolean};target?:{id:string;name:string;kind:string;archived:boolean}};
type Page<T>={items:T[];nextOffset:number|null};
type Candidate={id:string;name:string;detail:string;source?:{path:string;hash:string;generation:string;startByte?:number;endByte?:number}};
type Inspection={state:string;source:Source;text?:string;firstLine?:number;nextOffset?:number|null};
const api=window.architect;
const types=["Component","Interface","Contract"],states=["Planned","Implemented","Retired"];
const relations={entity:["contains","depends-on","implements","exposes","uses","relates-to"],note:["documents","justified-by","requires","relates-to"],source:["evidence"]};
const err=(e:unknown)=>e instanceof Error?e.message:String(e);
const fresh=(p:string):Entity=>({id:crypto.randomUUID(),projectId:p,name:"",kind:"Component",status:"Planned",description:"",revision:null,archived:false});

function RelationshipForm({projectId,entity,onSaved,onCancel,onBusy}:{projectId:string;entity:Entity;onSaved:()=>void;onCancel:()=>void;onBusy:(busy:boolean)=>void}){
 const [kind,setKind]=useState<"entity"|"note"|"source">("entity"),[sourceMode,setSourceMode]=useState<"files"|"symbols">("symbols"),[relation,setRelation]=useState("depends-on");
 const [query,setQuery]=useState(""),[items,setItems]=useState<Candidate[]>([]),[more,setMore]=useState<number|null>(null),[chosen,setChosen]=useState<Candidate|null>(null),[rationale,setRationale]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const ticket=useRef(0),edgeId=useRef(crypto.randomUUID()),generationRef=useRef<string|null>(null);
 async function search(offset=0){
   const t=++ticket.current;setError("");
   try{
    let next:Candidate[]=[],nextOffset:number|null=null;
    if(kind==="entity"){
      const r=await api.call<Page<Entity>>("architecture.list",{projectId,query,limit:20,offset});
      next=r.items.filter(v=>v.id!==entity.id).map(v=>({id:v.id,name:v.name,detail:v.kind+" · "+v.status}));nextOffset=r.nextOffset;
    }else if(kind==="note"){
      const r=await api.call<Page<{id:string;title:string;kind:string;revision:string}>>("note.list",{projectId,query,limit:20,offset});
      next=r.items.map(v=>({id:v.id,name:v.title,detail:v.kind+" · r"+v.revision}));nextOffset=r.nextOffset;
    }else{
      const status=await api.call<{generation:string|null;hasSnapshot:boolean}>("repository.status",{projectId});
      if(!status.hasSnapshot||!status.generation)throw Error("Scan the repository first.");
      const generation=status.generation;
      if(offset&&generationRef.current!==generation)throw Error("Repository snapshot changed; search again.");generationRef.current=generation;
      if(sourceMode==="files"){
        const r=await api.call<Page<{path:string;hash:string|null;kind:string}>>("repository.list",{projectId,query,limit:20,offset,generation});
        next=r.items.filter(v=>v.kind==="text"&&v.hash!==null).map(v=>({id:v.path,name:v.path,detail:"Indexed text file",source:{path:v.path,hash:v.hash!,generation}}));nextOffset=r.nextOffset;
      }else{
        const r=await api.call<Page<{path:string;hash:string;name:string;kind:string;range:{line:number};declarationRange:{startByte:number;endByte:number}}>>("repository.semantic.search",{projectId,query,kind:"symbols",limit:20,offset,generation});
        next=r.items.map(v=>({id:v.path+":"+v.declarationRange.startByte,name:v.name,detail:v.kind+" · "+v.path+":"+v.range.line,source:{path:v.path,hash:v.hash,generation,startByte:v.declarationRange.startByte,endByte:v.declarationRange.endByte}}));nextOffset=r.nextOffset;
      }
    }
    if(t===ticket.current){setItems(v=>offset?[...v,...next]:next);setMore(nextOffset);}
   }catch(e){if(t===ticket.current)setError(err(e));}
 }
 useEffect(()=>{setItems([]);setMore(null);setChosen(null);generationRef.current=null;const timer=setTimeout(()=>void search(),180);return()=>{clearTimeout(timer);ticket.current++;};},[kind,sourceMode,query]);
 async function save(){
   if(!chosen||busy)return;setBusy(true);onBusy(true);setError("");
   try{await api.call("architecture.edge.create",{projectId,id:edgeId.current,fromId:entity.id,targetKind:kind,relation,rationale,...(kind==="source"?{source:chosen.source}:{targetId:chosen.id})});onSaved();}
   catch(e){setError(err(e));}finally{setBusy(false);onBusy(false);}
 }
 return <div className="arch-block"><h3>New relationship</h3><fieldset disabled={busy}>
 <div className="arch-fields"><label className="edit-label">Target<select aria-label="Relationship target type" value={kind} onChange={e=>{const k=e.target.value as typeof kind;setKind(k);setRelation(relations[k][0]);}}><option value="entity">Architecture</option><option value="note">Knowledge</option><option value="source">Indexed source</option></select></label>
 <label className="edit-label">Relationship<select aria-label="Relationship type" value={relation} onChange={e=>setRelation(e.target.value)}>{relations[kind].map(r=><option key={r}>{r}</option>)}</select></label></div>
 {kind==="source"&&<label className="edit-label">Source type<select aria-label="Source type" value={sourceMode} onChange={e=>setSourceMode(e.target.value as typeof sourceMode)}><option value="symbols">Symbols</option><option value="files">Files</option></select></label>}
 <label className="edit-label">Find target<input aria-label="Find relationship target" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 <div className="arch-picker">{items.map(v=><button key={v.id} className={"note-row "+(chosen?.id===v.id?"selected":"")} onClick={()=>setChosen(v)}><strong>{v.name}</strong><small>{v.detail}</small></button>)}{more!==null&&<button onClick={()=>search(more)}>More targets</button>}{!items.length&&<p className="muted">No matching targets.</p>}</div>
 <label className="edit-label">Rationale<textarea aria-label="Relationship rationale" value={rationale} onChange={e=>setRationale(e.target.value)} maxLength={2048}/></label>
 <div className="context-tools"><button onClick={()=>{if((!chosen&&!rationale)||confirm("Discard unsaved relationship?"))onCancel();}}>Cancel relationship</button><button className="primary" disabled={!chosen||busy} onClick={save}>Save relationship</button></div></fieldset>
 {error&&<p role="alert">{error}</p>}</div>
}
export function ArchitecturePanel({projectId,onClose,onOpenNote}:{projectId:string;onClose:()=>void;onOpenNote:(id:string,archived:boolean)=>void}){
 const [items,setItems]=useState<Entity[]>([]),[query,setQuery]=useState(""),[archived,setArchived]=useState(false),[more,setMore]=useState<number|null>(null);
 const [draft,setDraft]=useState<Entity|null>(null),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const [edges,setEdges]=useState<Edge[]>([]),[edgeMore,setEdgeMore]=useState<number|null>(null),[oldEdges,setOldEdges]=useState(false),[adding,setAdding]=useState(false);
 const [graph,setGraph]=useState(false);
 const [history,setHistory]=useState<{items:Entity[];nextOffset:number|null}|null>(null),[inspection,setInspection]=useState<{edge:Edge;result:Inspection}|null>(null),[note,setNote]=useState<{id:string;title:string;body:string;summary:string;archived:boolean}|null>(null);
 const listTicket=useRef(0),detailTicket=useRef(0),edgeTicket=useRef(0),inspectTicket=useRef(0),action=useRef(false);
 const blocked=busy||adding;
 function canLeave(){return !action.current&&(!dirty||confirm("Discard unsaved architecture changes?"))&&(!adding||confirm("Discard unsaved relationship?"));}
 function clean(){detailTicket.current++;edgeTicket.current++;inspectTicket.current++;setDraft(null);setDirty(false);setEdges([]);setEdgeMore(null);setAdding(false);setHistory(null);setInspection(null);setNote(null);}
 async function load(offset=0){
   const t=++listTicket.current;try{const p=await api.call<Page<Entity>>("architecture.list",{projectId,query,archived,limit:30,offset});if(t===listTicket.current){setItems(v=>offset?[...v,...p.items]:p.items);setMore(p.nextOffset);}}catch(e){if(t===listTicket.current)setError(err(e));}
 }
 useEffect(()=>{const timer=setTimeout(()=>void load(),180);return()=>{clearTimeout(timer);listTicket.current++;};},[projectId,query,archived]);
 useEffect(()=>{const handler=(event:BeforeUnloadEvent)=>{if(dirty||adding||busy){event.preventDefault();event.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[dirty,adding,busy]);
 async function loadEdges(id:string,offset=0,includeOld=oldEdges){
   const t=++edgeTicket.current;try{const p=await api.call<Page<Edge>>("architecture.edges",{projectId,entityId:id,archived:includeOld,limit:20,offset});if(t===edgeTicket.current){setEdges(v=>offset?[...v,...p.items]:p.items);setEdgeMore(p.nextOffset);}}catch(e){if(t===edgeTicket.current)setError(err(e));}
 }
 async function select(id:string){
   if(!canLeave())return;clean();setError("");setMessage("");const t=++detailTicket.current;setOldEdges(false);
   try{const r=await api.call<Entity>("architecture.get",{projectId,id});if(t===detailTicket.current){setDraft(r);await loadEdges(id,0,false);}}catch(e){if(t===detailTicket.current)setError(err(e));}
 }
 function create(){if(!canLeave())return;clean();setArchived(false);setDraft(fresh(projectId));setMessage("");setError("");}
 function field<K extends keyof Entity>(k:K,v:Entity[K]){setDraft(d=>d?{...d,[k]:v}:d);setDirty(true);setMessage("");}
 async function mutate(method:string,args:Record<string,unknown>,apply:(v:any)=>Promise<void>|void){
   if(action.current)return;action.current=true;setBusy(true);setError("");setMessage("");
   try{const v=await api.call(method,{projectId,...args});await apply(v);}catch(e){setError(err(e));}finally{action.current=false;setBusy(false);}
 }
 function save(){if(!draft||!draft.name.trim())return;void mutate("architecture.save",draft,async v=>{setDraft(v);setDirty(false);setHistory(null);setMessage("Architecture saved");await load();await loadEdges(v.id);});}
 function archiveEntity(){if(!draft?.revision||!canLeave())return;if(!draft.archived&&!confirm("Archive this entity? Relationships and history are retained."))return;
   void mutate(draft.archived?"architecture.restore":"architecture.archive",{id:draft.id,revision:draft.revision},async v=>{setDraft(v);setDirty(false);setHistory(null);setMessage(v.archived?"Entity archived":"Entity restored");await load();await loadEdges(v.id);});}
 function archiveEdge(e:Edge){if(!draft||blocked)return;if(!e.archived&&!confirm("Archive this relationship?"))return;void mutate(e.archived?"architecture.edge.restore":"architecture.edge.archive",{id:e.id,revision:e.revision},async()=>{setInspection(null);await loadEdges(draft.id);setMessage("Relationship saved");});}
 async function showHistory(offset=0){if(!draft?.revision)return;const t=detailTicket.current;try{const r=await api.call<Page<Entity>>("architecture.history",{projectId,id:draft.id,entityType:"entity",limit:5,offset});if(t===detailTicket.current)setHistory(v=>({items:offset?[...(v?.items||[]),...r.items]:r.items,nextOffset:r.nextOffset}));}catch(e){setError(err(e));}}
 async function inspect(e:Edge,offset?:number){const t=++inspectTicket.current;setNote(null);setError("");try{const result=await api.call<Inspection>("architecture.source.inspect",{projectId,id:e.id,...(offset!==undefined?{offset}:{})});if(t===inspectTicket.current)setInspection({edge:e,result});}catch(e){if(t===inspectTicket.current)setError(err(e));}}
 async function inspectNote(e:Edge){const t=++inspectTicket.current;setInspection(null);setError("");try{const n=await api.call<typeof note>("note.get",{projectId,id:e.targetId});if(t===inspectTicket.current)setNote(n);}catch(e){if(t===inspectTicket.current)setError(err(e));}}
 return <div className="overlay"><div className="dialog architecture-dialog" role="dialog" aria-modal="true" aria-label="Architecture">
 <div className="dialog-head"><h2>Architecture</h2><button aria-label="Close architecture" disabled={busy} onClick={()=>{if(canLeave())onClose();}}>Close</button></div>
 <div className="arch-layout"><aside className="arch-list">
 <button className="primary" disabled={blocked} onClick={create}>New entity</button>
 <label className="search"><input aria-label="Search architecture" placeholder="Search architecture" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 <label className="arch-check"><input type="checkbox" checked={archived} onChange={e=>setArchived(e.target.checked)}/> Archived entities</label>
 {items.map(e=><button key={e.id} className={"note-row "+(draft?.id===e.id?"selected":"")} disabled={busy} onClick={()=>select(e.id)}><strong>{e.name}</strong><small>{e.kind} · {e.status}</small></button>)}
 {more!==null&&<button onClick={()=>load(more)}>More entities</button>}{!items.length&&<p className="muted">No matching entities.</p>}</aside>
 <section className="arch-detail">{draft?<><div className="context-tools"><span>{draft.archived?"Archived":draft.revision?"Declared architecture · r"+draft.revision:"New entity"}</span>
 {draft.revision&&<><button disabled={blocked} onClick={()=>history?setHistory(null):showHistory()}>Entity history</button><button disabled={blocked} onClick={archiveEntity}>{draft.archived?"Restore entity":"Archive entity"}</button></>}
 {!draft.archived&&<button className="primary" disabled={blocked||!draft.name.trim()||(!dirty&&!!draft.revision)} onClick={save}>Save entity</button>}</div>
 <fieldset disabled={blocked||draft.archived}><label className="edit-label">Name<input aria-label="Architecture name" value={draft.name} onChange={e=>field("name",e.target.value)} maxLength={256}/></label>
 <div className="arch-fields"><label className="edit-label">Type<select aria-label="Architecture type" value={draft.kind} onChange={e=>field("kind",e.target.value)}>{types.map(k=><option key={k}>{k}</option>)}</select></label><label className="edit-label">Lifecycle<select aria-label="Architecture lifecycle" value={draft.status} onChange={e=>field("status",e.target.value)}>{states.map(k=><option key={k}>{k}</option>)}</select></label></div>
 <label className="edit-label">Description<textarea aria-label="Architecture description" value={draft.description} onChange={e=>field("description",e.target.value)} maxLength={16384}/></label></fieldset>
 {history&&<div className="arch-block"><h3>Entity revisions</h3>{history.items.map(v=><details key={v.revision}><summary>r{v.revision} · {v.name} · {v.status}</summary><p>{v.description}</p></details>)}{history.nextOffset!==null&&<button onClick={()=>showHistory(history.nextOffset!)}>More revisions</button>}</div>}
 {draft.revision&&<div className="arch-block"><div className="context-tools"><h3>Relationships</h3><button onClick={()=>setGraph(v=>!v)}>{graph?"Hide map":"Show map"}</button><label className="arch-check"><input type="checkbox" checked={oldEdges} onChange={e=>{setOldEdges(e.target.checked);setEdges([]);void loadEdges(draft.id,0,e.target.checked);}}/> Archived</label>{!draft.archived&&!oldEdges&&<button disabled={blocked||dirty} onClick={()=>setAdding(true)}>Add relationship</button>}</div>
 {graph&&<div className="arch-map" aria-label="Current relationship neighborhood"><div className="arch-map-column"><span className="eyebrow">Incoming</span>{edges.filter(e=>e.fromId!==draft.id).map(e=><button key={e.id} onClick={()=>select(e.from.id)} disabled={busy}><strong>{e.from.name}</strong><small>{e.relation} →</small></button>)}</div><div className="arch-map-center"><strong>{draft.name}</strong><small>{draft.kind}</small></div><div className="arch-map-column"><span className="eyebrow">Outgoing</span>{edges.filter(e=>e.fromId===draft.id).map(e=><button key={e.id} disabled={busy||e.archived&&e.targetKind==="source"} onClick={()=>e.targetKind==="entity"&&e.target?select(e.target.id):e.targetKind==="note"?inspectNote(e):inspect(e)}><strong>{e.target?.name||e.source?.symbol||e.source?.path}</strong><small>→ {e.relation}</small></button>)}</div><small className="muted arch-map-caption">Current page only · declared relationships</small></div>}
 {edges.map(e=>{const incoming=e.fromId!==draft.id;const target=incoming?e.from:e.target;const label=e.targetKind==="source"?(e.source?.symbol?e.source.symbol+" · "+e.source.path:e.source?.path):target?.name;
 return <div key={e.id} className="arch-edge"><div><strong>{label}</strong><small>{incoming?"Incoming":"Outgoing"} · {e.relation} · {e.targetKind}{target?.archived||e.from.archived?" · archived endpoint":""}{e.attachmentChanged?" · attachment changed":""}</small>{e.rationale&&<p>{e.rationale}</p>}</div>
 <div className="arch-edge-actions">{e.targetKind==="entity"&&target&&<button disabled={busy} onClick={()=>select(target.id)}>Open entity</button>}{e.targetKind==="note"&&<button disabled={busy} onClick={()=>inspectNote(e)}>Inspect note</button>}{e.targetKind==="source"&&!e.archived&&<button disabled={busy} onClick={()=>inspect(e)}>Verify source</button>}<button disabled={blocked} onClick={()=>archiveEdge(e)}>{e.archived?"Restore link":"Archive link"}</button></div></div>})}
 {!edges.length&&<p className="muted">No relationships in this view.</p>}{edgeMore!==null&&<button onClick={()=>loadEdges(draft.id,edgeMore)}>More relationships</button>}
 </div>}
 {adding&&<RelationshipForm projectId={projectId} entity={draft} onSaved={()=>{setAdding(false);setMessage("Relationship saved");void loadEdges(draft.id);}} onCancel={()=>setAdding(false)} onBusy={v=>{action.current=v;setBusy(v);}}/>}
 {inspection&&<div className="arch-block"><div className="context-tools"><strong>{inspection.result.source.path}</strong><button onClick={()=>setInspection(null)}>Close source</button></div><p>{inspection.result.state==="verified"?"Fingerprint verified · exact source range":inspection.result.state==="attachment-changed"?"Attachment changed. Relink against the intended source.":inspection.result.state==="changed"?"Source changed. The historical reference is retained; relink after reviewing the new code.":"Source unavailable."}</p>{inspection.result.text!==undefined&&<pre className="arch-source">{inspection.result.text}</pre>}{inspection.result.nextOffset!=null&&<button onClick={()=>inspect(inspection.edge,inspection.result.nextOffset!)}>Next source window</button>}</div>}
 {note&&<div className="arch-block"><div className="context-tools"><strong>{note.title}</strong><button onClick={()=>{if(canLeave())onOpenNote(note.id,note.archived);}}>Open Knowledge record</button><button onClick={()=>setNote(null)}>Close note</button></div><p>{note.summary}</p><pre className="arch-source">{note.body}</pre></div>}
 </>:<p className="muted">Create a component, interface or contract, then connect it to existing knowledge or indexed source evidence.</p>}
 {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}</section></div></div></div>
}
