import React,{useEffect,useState} from "react";
import type {McpStatus} from "./local-mcp";
type Slot={id:string;label:string;role:string;availability:string;conversationId:string};
type Props={projectId:string;mode:"local"|"remote";documents:Array<{id:string;title:string}>;registers:Array<{id:string;name:string}>;repo:{root:string|null;scopeId:string|null;ready:boolean}|null;moreDocuments:()=>void;moreRegisters:()=>void;refreshRepository:()=>void;hasMoreDocuments:boolean;hasMoreRegisters:boolean};
const api=window.architect;
export function WorkerGrants({projectId,mode,documents,registers,repo,moreDocuments,moreRegisters,refreshRepository,hasMoreDocuments,hasMoreRegisters}:Props){
 const [grants,setGrants]=useState<McpStatus[]>([]),[slots,setSlots]=useState<Slot[]>([]),[more,setMore]=useState<number|null>(null);
 const [open,setOpen]=useState(false),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [write,setWrite]=useState(false),[collab,setCollab]=useState(false),[architecture,setArchitecture]=useState(false),[source,setSource]=useState(false);
 const [doc,setDoc]=useState(""),[reg,setReg]=useState(""),[regWrite,setRegWrite]=useState(false),[ack,setAck]=useState(false);
 const chosen=slots.find(v=>v.id===selected),remote=mode==="remote";
 async function refresh(offset=0){
  try{const [current,page]=await Promise.all([api.workerList(projectId,mode),api.call<{items:Slot[];nextOffset:number|null}>("chat.list",{projectId,offset,limit:40})]);
   setGrants(current);setSlots(v=>offset?[...v,...page.items]:page.items);setMore(page.nextOffset);
  }catch(e){setMessage(String(e));}
 }
 useEffect(()=>{void refresh();},[projectId,mode]);
 useEffect(()=>{setSource(false);},[repo?.scopeId]);
 async function create(){
  if(!chosen||busy||remote&&!ack)return;setBusy(true);setMessage("");
  try{await api.workerEnable(projectId,{workerSlotId:chosen.id,workerConversationId:chosen.conversationId,allowWrite:write,collaboration:collab,architectureShared:architecture,repositoryScope:source?repo?.scopeId:null,documentId:doc||null,registerId:reg||null,registerWrite:regWrite,remoteAcknowledged:ack},mode);
   setOpen(false);setSelected("");setAck(false);setWrite(false);setCollab(false);setArchitecture(false);setSource(false);setDoc("");setReg("");setRegWrite(false);await refresh();setMessage("Worker grant created");
  }catch(e){setMessage(String(e));}finally{setBusy(false);}
 }
 async function revoke(id:string){
  setBusy(true);try{await api.workerDisable(id);await refresh();setMessage("Worker grant revoked");}catch(e){setMessage(String(e));}finally{setBusy(false);}
 }
 async function copy(s:McpStatus){
  try{const command={command:s.bridge,args:["--config",s.configPath]};await api.copyText(JSON.stringify(remote?command:{mcpServers:{["architect-worker-"+s.grantId!.slice(0,8)]:command}},null,2));setMessage("Worker configuration copied (no token)");}catch(e){setMessage(String(e));}
 }
 return <section className="mcp-section worker-grants">
 <div className="context-tools"><strong>Conversation grants ({grants.length})</strong><button disabled={busy} onClick={()=>refresh()}>Refresh worker grants</button><button disabled={busy} onClick={()=>setOpen(v=>!v)}>{open?"Cancel worker grant":"New worker grant"}</button></div>
 <p className="muted">AI-visible Knowledge is included read-only unless writes are enabled. Each grant belongs to one current conversation. Connect only that chat's client to its configuration. Handoff invalidates the old conversation's calls; this is a configured capability, not automatic detection of ChatGPT tabs.</p>
 {grants.map(s=><div className="worker-grant" key={s.grantId}><div><strong>{s.workerLabel}</strong><small>{s.workerConversationId}</small><small>{s.lastSuccess?"Last request "+new Date(s.lastSuccess).toLocaleString():"No successful request yet"}</small></div><div className="context-tools"><button onClick={()=>copy(s)}>Copy worker configuration</button><button disabled={busy} onClick={()=>revoke(s.grantId!)}>Revoke worker grant</button></div></div>)}
 {open&&<fieldset disabled={busy} className="worker-form">
 <label className="edit-label">Conversation<select aria-label="Worker chat slot" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Select a chat slot</option>{slots.map(s=><option key={s.id} value={s.id}>{s.label} · {s.role} · {s.availability}</option>)}</select></label>
 {more!==null&&<button onClick={()=>refresh(more)}>More chat slots</button>}
 {chosen&&<p className="muted">Bound to {chosen.conversationId}. Current assignment, assigned work, start and delivery are included.</p>}
 <label className="mcp-checkbox"><input type="checkbox" checked={write} onChange={e=>setWrite(e.target.checked)}/> Worker can update AI-visible Knowledge</label>
 <label className="mcp-checkbox"><input type="checkbox" checked={collab} onChange={e=>setCollab(e.target.checked)}/> Worker can read other chat slots and Work Items</label>
 <label className="mcp-checkbox"><input type="checkbox" checked={architecture} onChange={e=>setArchitecture(e.target.checked)}/> Worker can read authored architecture</label>
 <label className="mcp-checkbox"><input type="checkbox" checked={source} disabled={!repo?.ready} onChange={e=>setSource(e.target.checked)}/> Worker can read indexed repository source</label>
 {repo?.ready?<small className="muted">{repo.root}</small>:<button onClick={refreshRepository}>Refresh worker repository scope</button>}
 <label className="edit-label">Worker document<select aria-label="Worker shared document" value={doc} onChange={e=>setDoc(e.target.value)}><option value="">None</option>{documents.map(d=><option value={d.id} key={d.id}>{d.title}</option>)}</select></label>{hasMoreDocuments&&<button onClick={moreDocuments}>More worker documents</button>}
 <label className="edit-label">Worker register<select aria-label="Worker shared register" value={reg} onChange={e=>{setReg(e.target.value);setRegWrite(false);}}><option value="">None</option>{registers.map(r=><option value={r.id} key={r.id}>{r.name}</option>)}</select></label>{hasMoreRegisters&&<button onClick={moreRegisters}>More worker registers</button>}
 {reg&&<label className="mcp-checkbox"><input type="checkbox" checked={regWrite} onChange={e=>setRegWrite(e.target.checked)}/> Worker can update cells of selected register</label>}
 {remote&&<label className="mcp-checkbox"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/> Authorize this worker's data for private remote access</label>}
 <button className="primary" disabled={!chosen||busy||remote&&!ack} onClick={create}>Create worker grant</button></fieldset>}
 {message&&<p role="status">{message}</p>}
 </section>
}
