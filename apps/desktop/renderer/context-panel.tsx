import { Layout, Text, ScrollableContent, Form, FieldLabel, FieldInput, FieldSelect, FieldOption, Button, WorkspacePage, Metrics } from "./ui/index.js";
import {useEffect,useRef,useState} from "react";
import {ProjectExplorer} from "./project-explorer";
import {LocalMcp} from "./local-mcp";
type Result={projectId:string;items?:Array<{id:string;title:string;kind:string;revision:string;summary?:string;excerpt?:string}>;nextCursor?:string|null;nextOffset?:number|null;changeCursor?:string;nextSince?:string;until?:string;hasMore?:boolean;id?:string;revision?:string;bodyAvailable?:boolean};
export function ContextPanel({projectId,onClose,initialNote,initialView="local"}:{projectId:string;onClose:()=>void;initialNote?:string;initialView?:"local"|"remote"|"inspector"|"explorer"}){
 const [query,setQuery]=useState(""),[budget,setBudget]=useState(6144),[result,setResult]=useState<Result|null>(null),[mode,setMode]=useState("Search"),[status,setStatus]=useState(""),[since,setSince]=useState("0"),[active,setActive]=useState<{id:string;revision:string}|null>(null),[lastQuery,setLastQuery]=useState("");
 const [connectionMode,setConnectionMode]=useState<"local"|"remote">(initialView==="remote"?"remote":"local"),[section,setSection]=useState<"connection"|"inspector"|"explorer">(initialView==="inspector"||initialView==="explorer"?initialView:"connection");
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
 return <WorkspacePage title="AI context" className="context-dialog" onClose={onClose} tabs={{
  label:"AI context views",active:section==="connection"?connectionMode:section,
  tabs:[{id:"local",label:"Local connection"},{id:"remote",label:"Remote connection"},{id:"inspector",label:"Context inspector"},{id:"explorer",label:"Project intelligence"}],
  onSelect(id){
   if(id==="local"||id==="remote"){setConnectionMode(id);setSection("connection");}
   else setSection(id==="explorer"?"explorer":"inspector");
  }
 }}>
 {section==="explorer"&&<ProjectExplorer key={projectId} initialNote={initialNote} projectId={projectId}/>}
 <Layout className="context-inspector" hidden={section!=="inspector"}>
 <Layout className="context-controls"><FieldLabel>Budget<FieldSelect value={budget} onChange={e=>setBudget(Number(e.target.value))}><FieldOption value={1024}>1 KiB</FieldOption><FieldOption value={3072}>3 KiB</FieldOption><FieldOption value={6144}>6 KiB</FieldOption><FieldOption value={16384}>16 KiB</FieldOption></FieldSelect></FieldLabel><Button icon="map" onClick={()=>call("context.overview",{},"Overview")}>Overview</Button><Button icon="github" onClick={()=>changes()}>Changes</Button><FieldLabel>Since<FieldInput aria-label="Change cursor" value={since} onChange={e=>setSince(e.target.value)}/></FieldLabel></Layout>
 <Form className="context-search" onSubmit={e=>{e.preventDefault();void search();}}><FieldInput aria-label="Context query" placeholder="Find relevant knowledge" value={query} onChange={e=>setQuery(e.target.value)}/><Button icon="search" variant="primary" type="submit">Search</Button></Form>
 {mode==="Search"&&result?.items?.map(item=><Layout key={item.id} className="context-hit"><Layout><Text as="strong">{item.title}</Text><Text as="p">{item.summary||item.excerpt||item.kind}</Text></Layout><Button icon="view" onClick={()=>detail(item)}>Details</Button></Layout>)}
 <Layout className="context-tools"><Text as="strong">{mode}</Text><Text as="small" className="muted">{result?new TextEncoder().encode(JSON.stringify({content:[{type:"text",text:JSON.stringify(result)}]})).length.toLocaleString()+" bytes":"—"}</Text>{mode==="Search"&&result?.nextCursor&&<Button icon="next" onClick={()=>search(result.nextCursor!)}>Next results</Button>}{mode==="Detail"&&result?.bodyAvailable&&<Button icon="view" onClick={()=>expand(0)}>Read content</Button>}{mode==="Body"&&result?.nextOffset!=null&&<Button icon="next" onClick={()=>expand(result.nextOffset!)}>Next content</Button>}{mode==="Changes"&&result?.hasMore&&<Button icon="next" onClick={()=>changes(true)}>Next changes</Button>}<Button icon="copy" disabled={!result} onClick={async()=>{try{await api.copyText(JSON.stringify(result));setStatus("Copied compact context");}catch(e){setStatus(String(e));}}}>Copy JSON</Button></Layout>
 <ScrollableContent format="pre" className="context-output" label="Context response">{output}</ScrollableContent><Text as="p" className="muted" role="status">{status}</Text></Layout><Layout className="context-connection" hidden={section!=="connection"}><LocalMcp key={projectId+":"+connectionMode} projectId={projectId} mode={connectionMode}/></Layout></WorkspacePage>
}
