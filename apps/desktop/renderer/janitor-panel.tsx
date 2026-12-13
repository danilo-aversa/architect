import {Layout,Text,FieldLabel,FieldInput,Button,AccordionSection,Panel} from "./ui/index.js";
import {useEffect,useState} from "react";
export type JanitorPolicy={cacheMB:number;logDays:number;crashDays:number};
export type JanitorStatus={policy:JanitorPolicy;activeTemp:string;busy:boolean;warning:string;last:null|{reason:string;at:string;removedBytes:number;removedFiles:number;skipped:number;cacheBefore:number|null;cacheAfter:number|null;prunedSourceRevisions?:number};categories?:Record<string,{bytes:number;files:number;partial:boolean;skipped:number}>};
const format=(n:number)=>n<1024?n+" B":n<1048576?(n/1024).toFixed(1)+" KB":(n/1048576).toFixed(1)+" MB";
export function JanitorPanel(){
 const [s,setS]=useState<JanitorStatus|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [draft,setDraft]=useState<Record<keyof JanitorPolicy,string|number>|null>(null);
 const policy=draft??s?.policy;
 const api=window.architect;
 async function load(){setBusy(true);setError("");try{setS(await api.janitorStatus());}catch(e){setError(String(e));}finally{setBusy(false);}}
 useEffect(()=>{void load();},[]);
 async function act(run:boolean){
  if(!policy)return;
  setBusy(true);setError("");
  try{
   if(run)setS(await api.janitorRun());
   else{
    const saved=await api.janitorPolicy({cacheMB:Number(policy.cacheMB),logDays:Number(policy.logDays),crashDays:Number(policy.crashDays)});
    setS(previous=>({...previous,...saved}));
    // Keep edits made after this save started.
    setDraft(current=>current===draft?null:current);
   }
  }catch(e){setError(String(e));}finally{setBusy(false);}
 }
 return <Panel variant="workspace" icon="clock" title="Maintenance"><Text as="p" className="muted">Janitor runs at startup and every 30 minutes.</Text>
 {s&&policy&&<><Text as="p" className="muted">{s.last?"Last run: "+new Date(s.last.at).toLocaleString()+" · "+format(s.last.removedBytes)+" reclaimed · "+s.last.removedFiles+" files · "+s.last.skipped+" skipped · "+(s.last.prunedSourceRevisions??0)+" source revisions removed":"No completed cleanup yet"}</Text>{s.warning&&<Text as="p" role="status">{s.warning}</Text>}
 <Layout className="context-tools"><Button icon="remove" disabled={busy} onClick={()=>void act(true)}>Clean now</Button><Button icon="refresh" disabled={busy} onClick={()=>void load()}>Refresh usage</Button></Layout>
 <AccordionSection label="Maintenance policy"><Text as="small" className="muted">Source history: 20 recent revisions plus the initial baseline and referenced revisions.</Text><FieldLabel>HTTP cache limit (MB)<FieldInput type="number" min={64} max={8192} value={policy.cacheMB} onChange={e=>setDraft({...policy,cacheMB:e.target.value})}/></FieldLabel><FieldLabel>Log retention (days)<FieldInput type="number" min={1} max={365} value={policy.logDays} onChange={e=>setDraft({...policy,logDays:e.target.value})}/></FieldLabel><FieldLabel>Crash dump retention (days)<FieldInput type="number" min={1} max={365} value={policy.crashDays} onChange={e=>setDraft({...policy,crashDays:e.target.value})}/></FieldLabel><Button icon="save" disabled={busy} onClick={()=>void act(false)}>Save maintenance policy</Button></AccordionSection>
 <AccordionSection label="Storage usage">{Object.entries(s.categories||{}).map(([k,v])=><Layout className="context-tools" key={k}><Text>{k}</Text><Text as="small">{format(v.bytes)}{v.partial?" · partial":""}</Text></Layout>)}</AccordionSection></>}
 {error&&<Text role="alert">{error}</Text>}</Panel>;
}
