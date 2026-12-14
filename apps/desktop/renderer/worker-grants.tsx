import { Layout, Text, FieldGroup, FieldLabel, FieldInput, FieldSelect, FieldOption, Button, Icon } from "./ui/index.js";
import {useEffect,useRef,useState} from "react";
import type {McpStatus} from "./local-mcp";
type Slot={id:string;label:string;role:string;availability:string;conversationId:string};
type Props={projectId:string;mode:"local"|"remote";documents:Array<{id:string;title:string}>;registers:Array<{id:string;name:string}>;repo:{root:string|null;scopeId:string|null;ready:boolean}|null;moreDocuments:()=>void;moreRegisters:()=>void;refreshRepository:()=>void;hasMoreDocuments:boolean;hasMoreRegisters:boolean;github:{scopeId:string;fullName:string;private:boolean}|null};
const api=window.architect;
export function WorkerGrants({projectId,mode,documents,registers,repo,github,moreDocuments,moreRegisters,refreshRepository,hasMoreDocuments,hasMoreRegisters}:Props){
 const [grants,setGrants]=useState<McpStatus[]>([]),[slots,setSlots]=useState<Slot[]>([]),[more,setMore]=useState<number|null>(null);
 const [open,setOpen]=useState(false),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [write,setWrite]=useState(false),[planShared,setPlanShared]=useState(false),[collab,setCollab]=useState(false),[architecture,setArchitecture]=useState(false),[architectureWrite,setArchitectureWrite]=useState(false),[source,setSource]=useState(false);
 const [shareGithub,setShareGithub]=useState(false),[shareEvidence,setShareEvidence]=useState(false);
 useEffect(()=>{setShareGithub(false);setShareEvidence(false);},[github?.scopeId]);
 const [doc,setDoc]=useState(""),[docWrite,setDocWrite]=useState(false),[reg,setReg]=useState(""),[regWrite,setRegWrite]=useState(false),[ack,setAck]=useState(false);
 const chosen=slots.find(v=>v.conversationId===selected),remote=mode==="remote";
 const refreshRequest=useRef(0);
 async function refresh(offset=0){
  const request=++refreshRequest.current;
  try{const [current,page]=await Promise.all([api.workerList(projectId,mode),api.call<{items:Slot[];nextOffset:number|null}>("chat.list",{projectId,offset,limit:40})]);
   if(request!==refreshRequest.current)return;
   setGrants(current);setSlots(v=>offset?[...v,...page.items]:page.items);setMore(page.nextOffset);
  }catch(e){if(request===refreshRequest.current)setMessage(String(e));}
 }
 useEffect(()=>{
  void refresh();
  const unsubscribe=api.onCollaborationChanged(change=>{
   if(change.projectId===projectId&&change.retiredConversationId)void refresh();
  });
  return()=>{refreshRequest.current++;unsubscribe();};
 },[projectId,mode]);
 useEffect(()=>{setSource(false);},[repo?.scopeId]);
 async function create(){
  if(!chosen||busy||remote&&!ack)return;setBusy(true);setMessage("");
  try{await api.workerEnable(projectId,{workerSlotId:chosen.id,workerConversationId:chosen.conversationId,allowWrite:write,collaboration:collab,planShared,architectureShared:architecture,architectureWrite:architecture&&architectureWrite,repositoryScope:source?repo?.scopeId:null,documentId:doc||null,documentWrite:!!doc&&docWrite,registerId:reg||null,registerWrite:regWrite,remoteAcknowledged:ack,githubScope:shareGithub?github?.scopeId:null,githubEvidence:shareGithub&&shareEvidence},mode);
   setOpen(false);setSelected("");setAck(false);setWrite(false);setCollab(false);setPlanShared(false);setArchitecture(false);setArchitectureWrite(false);setSource(false);setShareGithub(false);setShareEvidence(false);setDoc("");setDocWrite(false);setReg("");setRegWrite(false);await refresh();setMessage("Worker grant created");
  }catch(e){setMessage(String(e));}finally{setBusy(false);}
 }
 async function revoke(id:string){
  setBusy(true);try{await api.workerDisable(id);await refresh();setMessage("Worker grant revoked");}catch(e){setMessage(String(e));}finally{setBusy(false);}
 }
 async function copy(s:McpStatus){
  try{const command={command:s.bridge,args:["--config",s.configPath]};await api.copyText(JSON.stringify(remote?command:{mcpServers:{["architect-worker-"+s.grantId!.slice(0,8)]:command}},null,2));setMessage("Worker configuration copied (no token)");}catch(e){setMessage(String(e));}
 }
 return <Layout as="section" className="mcp-section worker-grants">
 <Layout className="context-tools"><Text as="strong">Conversation grants ({grants.length})</Text><Button icon="refresh" disabled={busy} onClick={()=>refresh()}>Refresh worker grants</Button><Button variant={open?"secondary":"primary"} presentation="icon" aria-label={open?"Cancel worker grant":"New worker grant"} title={open?"Cancel worker grant":"New worker grant"} disabled={busy} onClick={()=>setOpen(v=>!v)}><Icon name={open?"close":"add"}/></Button></Layout>
 
 {grants.map(s=><Layout className="worker-grant" key={s.grantId}><Layout><Text as="strong">{s.workerLabel}</Text><Text as="small">{s.workerConversationId}</Text><Text as="small">Project plan: {s.planShared?"Assigned work":"Private"}</Text><Text as="small">Architecture: {s.architectureShared?(s.architectureWrite?"Read / write":"Read only"):"Private"}</Text><Text as="small">Document: {s.documentId?(s.documentTitle||"Selected")+(s.documentWrite?" · R/W":" · R/O"):"Private"}</Text><Text as="small">{s.lastSuccess?"Last request "+new Date(s.lastSuccess).toLocaleString():"No successful request yet"}</Text></Layout><Layout className="context-tools"><Button icon="copy" onClick={()=>copy(s)}>Copy worker configuration</Button><Button icon="unlink" disabled={busy} onClick={()=>revoke(s.grantId!)}>Revoke worker grant</Button></Layout></Layout>)}
 {open&&<FieldGroup disabled={busy} className="worker-form">
 <FieldLabel className="edit-label">Conversation<FieldSelect aria-label="Worker chat slot" value={chosen?.conversationId||""} onChange={e=>setSelected(e.target.value)}><FieldOption value="">Select a chat slot</FieldOption>{slots.map(s=><FieldOption key={s.id} value={s.conversationId}>{s.label} · {s.role} · {s.availability}</FieldOption>)}</FieldSelect></FieldLabel>
 {chosen&&<Text as="small" className="muted">{chosen.conversationId}</Text>}
 {more!==null&&<Button icon="down" onClick={()=>refresh(more)}>More chat slots</Button>}
 {chosen&&<Text as="p" className="muted">Bound to {chosen.conversationId}. Current assignment, assigned work, start and delivery are included.</Text>}
 <FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={write} onChange={e=>setWrite(e.target.checked)}/> Worker can update AI-visible Knowledge</FieldLabel>
 <FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={collab} onChange={e=>setCollab(e.target.checked)}/> Worker can read other chat slots and Work Items</FieldLabel>
 <FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={planShared} onChange={e=>setPlanShared(e.target.checked)}/> Worker can read assigned plan details and report results</FieldLabel>
 <FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={architecture} onChange={e=>{setArchitecture(e.target.checked);if(!e.target.checked)setArchitectureWrite(false);}}/> Worker can read authored architecture</FieldLabel>
 {architecture&&<FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={architectureWrite} onChange={e=>setArchitectureWrite(e.target.checked)}/> Worker can update architecture entities and relationships</FieldLabel>}
 <FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={source} disabled={!repo?.ready} onChange={e=>setSource(e.target.checked)}/> Worker can read indexed repository source</FieldLabel>
 {repo?.ready?<Text as="small" className="muted">{repo.root}</Text>:<Button icon="refresh" onClick={refreshRepository}>Refresh worker repository scope</Button>}
 <FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={shareGithub} disabled={!github} onChange={e=>setShareGithub(e.target.checked)}/> Worker can read cached GitHub observations</FieldLabel>{shareGithub&&<FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={shareEvidence} onChange={e=>setShareEvidence(e.target.checked)}/> Include cached CI and release evidence</FieldLabel>}{github&&<Text as="small" className="muted">{github.fullName}{github.private?" · private":""}</Text>}
 <FieldLabel className="edit-label">Worker document<FieldSelect aria-label="Worker shared document" value={doc} onChange={e=>{setDoc(e.target.value);setDocWrite(false);}}><FieldOption value="">None</FieldOption>{documents.map(d=><FieldOption value={d.id} key={d.id}>{d.title}</FieldOption>)}</FieldSelect></FieldLabel>{hasMoreDocuments&&<Button icon="down" onClick={moreDocuments}>More worker documents</Button>}
 {doc&&<FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={docWrite} onChange={e=>setDocWrite(e.target.checked)}/> Worker can create and update sections in this document</FieldLabel>}
 <FieldLabel className="edit-label">Worker register<FieldSelect aria-label="Worker shared register" value={reg} onChange={e=>{setReg(e.target.value);setRegWrite(false);}}><FieldOption value="">None</FieldOption>{registers.map(r=><FieldOption value={r.id} key={r.id}>{r.name}</FieldOption>)}</FieldSelect></FieldLabel>{hasMoreRegisters&&<Button icon="down" onClick={moreRegisters}>More worker registers</Button>}
 {reg&&<FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={regWrite} onChange={e=>setRegWrite(e.target.checked)}/> Worker can update cells of selected register</FieldLabel>}
 {remote&&<FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)}/> Authorize this worker's data for private remote access</FieldLabel>}
 <Button icon="add" variant="primary" disabled={!chosen||busy||remote&&!ack} onClick={create}>Create worker grant</Button></FieldGroup>}
 {message&&<Text as="p" role="status">{message}</Text>}
 </Layout>
}
