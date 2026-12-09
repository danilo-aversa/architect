import React,{useEffect,useRef,useState} from "react";
import {LocalMcp} from "./local-mcp";
type Result={projectId:string;items?:Array<{id:string;title:string;kind:string;revision:string;summary?:string;excerpt?:string}>;nextCursor?:string|null;nextOffset?:number|null;changeCursor?:string;nextSince?:string;until?:string;hasMore?:boolean;id?:string;revision?:string;bodyAvailable?:boolean};
export function ContextPanel({projectId,onClose}:{projectId:string;onClose:()=>void}){
 const [query,setQuery]=useState(""),[budget,setBudget]=useState(6144),[result,setResult]=useState<Result|null>(null),[mode,setMode]=useState("Search"),[status,setStatus]=useState(""),[since,setSince]=useState("0"),[active,setActive]=useState<{id:string;revision:string}|null>(null),[lastQuery,setLastQuery]=useState("");
 const [connectionMode,setConnectionMode]=useState<"local"|"remote">("local");
 const ticket=useRef(0);const api=window.architect;
 async function call(m:string,p:Record<string,unknown>,newMode:string){
  const n=++ticket.current;setStatus("Working…");try{const r=await api.call<Result>(m,{projectId,budgetBytes:budget,...p});if(n===ticket.current){setResult(r);setMode(newMode);setStatus("Ready");}}catch(e){if(n===ticket.current)setStatus(e instanceof Error?e.message:String(e));}
 }
 async function search(cursor?:string){if(!cursor)setLastQuery(query);await call("context.search",{query:cursor?lastQuery:query,limit:5,...(cursor?{cursor}:{})},"Search");}
 async function detail(item:{id:string;revision:string}){setActive(item);await call("context.get",item,"Detail");}
 async function expand(offset=0){if(active)await call("context.get",{...active,bodyOffset:offset},"Body");}
 async function changes(continuation=false){await call("context.changes",{since:continuation?result?.nextSince:since,...(continuation?{until:result?.until}:{})},"Changes");}
 useEffect(()=>{void call("context.overview",{},"Overview");return()=>{ticket.current++;};},[projectId]);
 const output=result?JSON.stringify(result,null,2):"";
 return <div className="overlay"><div className="dialog wide context-dialog" role="dialog" aria-modal="true" aria-label="AI context"><div className="dialog-head"><h2>AI context</h2><button aria-label="Close AI context" onClick={onClose}>Close</button></div>
 <p className="muted">Only active records marked AI-visible are included. Results are compact; full content is available in bounded windows.</p>
 <div className="context-controls"><label>Budget<select value={budget} onChange={e=>setBudget(Number(e.target.value))}><option value={1024}>1 KiB</option><option value={3072}>3 KiB</option><option value={6144}>6 KiB</option><option value={16384}>16 KiB</option></select></label><button onClick={()=>call("context.overview",{},"Overview")}>Overview</button><button onClick={()=>changes()}>Changes</button><label>Since<input aria-label="Change cursor" value={since} onChange={e=>setSince(e.target.value)}/></label></div>
 <form className="context-search" onSubmit={e=>{e.preventDefault();void search();}}><input aria-label="Context query" placeholder="Find relevant knowledge" value={query} onChange={e=>setQuery(e.target.value)}/><button className="primary" type="submit">Search</button></form>
 {mode==="Search"&&result?.items?.map(item=><div key={item.id} className="context-hit"><div><strong>{item.title}</strong><p>{item.summary||item.excerpt||item.kind}</p></div><button onClick={()=>detail(item)}>Details</button></div>)}
 <div className="context-tools"><span>{mode} · {result?new TextEncoder().encode(JSON.stringify({content:[{type:"text",text:JSON.stringify(result)}]})).length.toLocaleString()+" bytes":"—"}</span>{mode==="Search"&&result?.nextCursor&&<button onClick={()=>search(result.nextCursor!)}>Next results</button>}{mode==="Detail"&&result?.bodyAvailable&&<button onClick={()=>expand(0)}>Read content</button>}{mode==="Body"&&result?.nextOffset!=null&&<button onClick={()=>expand(result.nextOffset!)}>Next content</button>}{mode==="Changes"&&result?.hasMore&&<button onClick={()=>changes(true)}>Next changes</button>}<button disabled={!result} onClick={async()=>{try{await api.copyText(JSON.stringify(result));setStatus("Copied compact context");}catch(e){setStatus(String(e));}}}>Copy JSON</button></div>
 <pre className="context-output">{output}</pre><p className="muted" role="status">{status}</p><div className="context-tools"><button className={connectionMode==="local"?"primary":""} onClick={()=>setConnectionMode("local")}>Local connection</button><button className={connectionMode==="remote"?"primary":""} onClick={()=>setConnectionMode("remote")}>Remote connection</button></div><LocalMcp key={connectionMode} projectId={projectId} mode={connectionMode}/></div></div>
}
