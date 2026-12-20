import {useEffect,useState} from "react";
import {Panel} from "./Surfaces.js";
import {Switch} from "./Controls.js";
import {Button} from "./Buttons.js";
import {AccordionSection} from "./Collections.js";
import {FieldInput,FieldLabel,FieldSelect,FieldOption} from "./Structure.js";

const modes=["local","remote"] as const;
type Mode=typeof modes[number];
type RuntimeState={
 permissions:Record<Mode,boolean>;
 running:boolean;
 profiles:{id:string;name:string}[];
 pendingAuth?:{profileId:string;expiresAt:string};
 sessions:{id:string;active:boolean;expiresAt?:string}[];
};
type Catalog={
 server:{count:number;runtime:boolean;fallback:boolean;fingerprint:string;error?:string};
 grants:Record<Mode,{active:boolean;architecture?:boolean;write?:boolean;last?:{via:string;at:string}}>;
};

export function RuntimeSettings({projectId}:{projectId:string}){
 const [state,setState]=useState<RuntimeState>(),[catalog,setCatalog]=useState<Catalog>();
 const [busy,lock]=useState(false),[error,fail]=useState(""),[notice,notify]=useState("");
 const [selected,select]=useState(""),[kind,method]=useState("session"),[name,cookie]=useState("sid"),[value,credential]=useState("");
 const profiles=state?.profiles||[],profileId=profiles.find(p=>p.id===selected)?.id||profiles[0]?.id;
 const api=<T,>(action:string,args?:unknown)=>window.architect.runtime<T>(projectId,action,args);
 async function refresh(){
  setState(await api<RuntimeState>("status"));
  setCatalog(await api<Catalog>("catalog"));
 }
 useEffect(()=>{void refresh().catch(e=>fail(String(e)));},[projectId]);
 useEffect(()=>{
  if(!state)return;
  const times=[state.pendingAuth?.expiresAt,...state.sessions.filter(s=>s.active).map(s=>s.expiresAt)].filter(Boolean);
  if(!times.length)return;
  const timer=setTimeout(()=>void refresh().catch(e=>fail(String(e))),Math.max(500,Math.min(...times.map(t=>Date.parse(t!)))-Date.now()+100));
  return ()=>clearTimeout(timer);
 },[state]);
 async function run(action:string,args?:unknown){
  if(busy)return;
  lock(true);fail("");notify("");
  try{
   if(action==="prepareAuth")credential("");
   const result=action==="refresh"?null:await api<{pendingReview?:boolean}>(action,args);
   if(result&&action==="importFile")notify(result.pendingReview?"Review the proposed profile in Lab / Runtime.":"Scenario added to Runtime.");
   if(result&&action==="exportFile")notify("Profile exported.");
   await refresh();
  }catch(e){fail(String(e instanceof Error?e.message:e));}
  finally{lock(false);}
 }
 const {server,grants}=catalog||{};
 return <Panel variant="workspace" icon="lab" title="Runtime access">
  <div className="panel-list runtime-settings">
   {state&&<fieldset disabled={busy}>
    {modes.map(mode=><Switch key={mode} label={mode==="local"?"Local MCP access":"Remote MCP access"} checked={state.permissions[mode]} onChange={v=>void run("permissions",{...state.permissions,[mode]:v})}/>)}
    <small>Access ends when you switch projects or quit Architect.</small>
   </fieldset>}
   <AccordionSection label="MCP diagnostics">
    {server?.error?<span role="alert">{server.error}</span>:server&&<>
     <strong>Server &middot; {server.count} tools &middot; {server.fingerprint}</strong>
     <span>lab_runtime {server.runtime?"available":"missing"} &middot; Compatibility route {server.fallback?"available":"missing"}</span>
    </>}
    {grants&&modes.map(mode=>{
     const g=grants[mode];
     return <div key={mode}><strong>{mode==="local"?"Local":"Remote"}</strong> &middot; {!g.active?"Disconnected":!g.architecture?"Architecture disabled":!state?.permissions[mode]?"Runtime disabled":g.write?"Control":"Read only"}
      {g.last&&<div>Last call &middot; {g.last.via} &middot; {new Date(g.last.at).toLocaleString()}</div>}</div>;
    })}
    <small>If your chat is missing lab_runtime, refresh its connector or use project_query with view=runtime and profile=guide.</small>
    <Button size="small" icon="refresh" disabled={busy} onClick={()=>void run("refresh")}>Refresh diagnostics</Button>
   </AccordionSection>
   <AccordionSection label="Profiles and sessions">
    <div className="runtime-transfer">
     <Button size="small" icon="upload" disabled={busy} onClick={()=>void run("importFile")}>Import profile or scenario</Button>
     <Button size="small" icon="download" disabled={busy||!profileId} onClick={()=>void run("exportFile",{profileId})}>Export profile</Button>
    </div>
    {profileId&&<FieldSelect aria-label="Launch profile" value={profileId} onChange={e=>{select(e.target.value);credential("");}}>{profiles.map(p=><FieldOption key={p.id} value={p.id}>{p.name}</FieldOption>)}</FieldSelect>}
    {state?.pendingAuth?<div>Next launch &middot; {profiles.find(p=>p.id===state.pendingAuth?.profileId)?.name} &middot; expires {new Date(state.pendingAuth.expiresAt).toLocaleTimeString()}
     <Button size="small" disabled={busy} onClick={()=>void run("forgetAuth")}>Forget sign-in</Button></div>:
     profileId&&!state?.running&&<fieldset disabled={busy}>
      <FieldLabel>Temporary sign-in<FieldSelect value={kind} onChange={e=>{method(e.target.value);credential("");}}>
       <FieldOption value="session">Sign in inside the preview</FieldOption><FieldOption value="cookie">Session cookie</FieldOption><FieldOption value="ticket">One-time ticket</FieldOption>
      </FieldSelect></FieldLabel>
      {kind==="cookie"&&<FieldInput aria-label="Cookie name" placeholder="Cookie name" value={name} onChange={e=>cookie(e.target.value)}/>}
      {kind!=="session"&&<FieldInput type="password" autoComplete="off" aria-label="Temporary credential" placeholder={kind==="cookie"?"Cookie value":"Ticket"} value={value} onChange={e=>credential(e.target.value)}/>}
      <small>Private desktop launch only. The first instance signs out after 15 minutes. MCP cannot inspect this run.</small>
      <Button size="small" disabled={kind!=="session"&&!value||kind==="cookie"&&!name} onClick={()=>void run("prepareAuth",{profileId,kind,name,value})}>Prepare next launch</Button>
     </fieldset>}
    {state?.sessions.filter(s=>s.active).map(s=><Button size="small" key={s.id} disabled={busy} onClick={()=>void run("clearAuth",{id:s.id})}>Sign out {s.id}</Button>)}
   </AccordionSection>
   {error&&<span role="alert">{error}</span>}
   {notice&&<span role="status">{notice}</span>}
  </div>
 </Panel>;
}
