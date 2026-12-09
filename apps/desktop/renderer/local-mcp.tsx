import React,{useEffect,useState} from "react";
export type McpStatus={active:boolean;projectId:string|null;allowWrite:boolean;configPath:string;bridge:string};
export function LocalMcp({projectId}:{projectId:string}){
 const [status,setStatus]=useState<McpStatus|null>(null),[write,setWrite]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const api=window.architect;
 useEffect(()=>{void api.mcpStatus().then(setStatus).catch(e=>setError(String(e)));return api.onMcpStatus(setStatus);},[]);
 async function act(enable:boolean){setBusy(true);setError("");try{setStatus(await(enable?api.mcpEnable(projectId,write):api.mcpDisable()));}catch(e){setError(String(e));}finally{setBusy(false);}}
 return <section className="mcp-section"><div className="section-heading">LOCAL MCP <span className="muted">{status?.active?"Connected":"Disabled"}</span></div>
 <p className="muted">The connection serves only active AI-visible records from one explicitly selected project. It closes when Architect quits.</p>
 {status?.active?<><p>{status.projectId===projectId?"Connected to this project":"Connected to a different project"} · {status.allowWrite?"Read/write":"Read only"}</p><div className="context-tools"><button onClick={()=>act(false)} disabled={busy}>Disable MCP</button><button onClick={async()=>{try{await api.copyText(JSON.stringify({mcpServers:{architect:{command:status.bridge,args:["--config",status.configPath]}}},null,2));setError("Client configuration copied (no token)");}catch(e){setError(String(e));}}}>Copy client configuration</button></div></>:<><label className="mcp-checkbox"><input type="checkbox" checked={write} onChange={e=>setWrite(e.target.checked)}/> Allow creating and updating AI-visible records</label><button className="primary" onClick={()=>act(true)} disabled={busy||!status}>Enable local MCP</button></>}
 {error&&<p role="status" className="muted">{error}</p>}</section>;
}
