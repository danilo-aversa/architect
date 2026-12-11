import { Layout, Text, Button, ListRow } from "./ui/index.js";
import {useEffect,useRef,useState} from "react";
type Link={id:string;relation:string;rationale:string;archived:boolean;entityId:string;name:string;kind:string;status:string;entityArchived:boolean};
type Page={items:Link[];nextOffset:number|null};
export function ArchitectureBacklinks({projectId,targetKind,targetId,onOpen}:{projectId:string;targetKind:"document"|"section"|"work";targetId:string;onOpen:(id:string,archived:boolean)=>void}){
 const [page,setPage]=useState<Page|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const ticket=useRef(0);
 useEffect(()=>{ticket.current++;setPage(null);setBusy(false);setError("");return()=>{ticket.current++;};},[projectId,targetKind,targetId]);
 async function load(offset=0){const t=++ticket.current;setBusy(true);setError("");try{const p=await window.architect.call<Page>("architecture.record.links",{projectId,targetKind,id:targetId,offset,limit:20});if(t===ticket.current)setPage(v=>({items:offset?[...(v?.items||[]),...p.items]:p.items,nextOffset:p.nextOffset}));}catch(e){if(t===ticket.current)setError(String(e));}finally{if(t===ticket.current)setBusy(false);}}
 return <Layout className="arch-block"><Layout className="context-tools"><Text as="h2">{targetKind==="section"?"Section architecture links":targetKind==="document"?"Document architecture links":"Work architecture links"}</Text><Button icon="link" disabled={busy} onClick={()=>{if(page){ticket.current++;setPage(null);}else void load();}}>{page?"Hide links":"Show architecture links"}</Button>{page&&<Button icon="refresh" disabled={busy} onClick={()=>load()}>Refresh architecture links</Button>}</Layout>
 {page?.items.map(link=><ListRow key={link.id} disabled={busy} onClick={()=>onOpen(link.entityId,link.entityArchived)}><Text as="strong">{link.name}</Text><Text as="small">{link.kind} · {link.relation}{link.archived?" · archived link":""}{link.entityArchived?" · archived entity":""}</Text>{link.rationale&&<Text as="p">{link.rationale}</Text>}</ListRow>)}
 {page&&!page.items.length&&<Text as="p" className="muted">No linked architecture.</Text>}{page&&page.nextOffset!==null&&<Button icon="down" disabled={busy} onClick={()=>load(page.nextOffset!)}>More links</Button>}{error&&<Text as="p" role="alert">{error}</Text>}</Layout>
}
