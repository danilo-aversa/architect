import { Icon, Disclosure, DisclosureTitle, Layout, Text, ScrollableContent, FieldGroup, FieldLabel, FieldInput, Button, ListRow, WorkspacePage } from "./ui/index.js";
import {useEffect,useRef,useState} from "react";
type Kind="issues"|"commits";
type Status={link:{providerId:string;fullName:string;defaultBranch:string;private:boolean;revision:string;checkedAt:string}|null;pages:Array<{kind:Kind;page:number;etag:string|null;hasMore:boolean;checkedAt:string}>;counts:Record<Kind,number>};
type Target={kind:Kind;key:string;repositoryId:string;externalId:string};
type Work={id:string;workId:string;title:string;status:string};
type WorkLink={id:string;work:Work;archivedAt:string|null};
type Page<T>={items:T[];nextOffset:number|null};
type RecordItem={repositoryId?:string;key:string;externalId:string;kind:string;title:string;state:string;updatedAt:string;excerpt:string;author:string;url:string};
const api=window.architect;
export function GithubPanel({projectId,onClose,initialRecord,initialWorkId,onOpenWork}:{projectId:string;onClose:()=>void;initialRecord?:Target;initialWorkId?:string;onOpenWork:(id:string)=>void}){
 const [status,setStatus]=useState<Status|null>(null),[name,setName]=useState(""),[token,setToken]=useState(""),[kind,setKind]=useState<Kind>(initialRecord?.kind||"issues");
 const [query,setQuery]=useState(""),[items,setItems]=useState<RecordItem[]>([]),[more,setMore]=useState<number|null>(null),[selected,setSelected]=useState<RecordItem|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const ticket=useRef(0),action=useRef(false),linkTicket=useRef(0),initial=useRef(initialRecord),workTicket=useRef(0);
 const [links,setLinks]=useState<Page<WorkLink>|null>(null),[workQuery,setWorkQuery]=useState(""),[workChoices,setWorkChoices]=useState<Page<Work>|null>(null),[pickWork,setPickWork]=useState<Work|null>(null),[linkBusy,setLinkBusy]=useState(false),[targetWork,setTargetWork]=useState<Work|null>(null);
 useEffect(()=>{if(!initialWorkId)return;let active=true;void api.call<Work>("work.get",{projectId,id:initialWorkId}).then(w=>{if(active)setTargetWork(w);}).catch(e=>{if(active)setMessage(String(e));});return()=>{active=false;};},[projectId,initialWorkId]);
 const target=(record:RecordItem)=>({kind,key:record.key,externalId:record.externalId,repositoryId:status?.link?.providerId||record.repositoryId});
 async function loadLinks(record:RecordItem,offset=0){const t=++linkTicket.current;try{const p=await api.call<Page<WorkLink>>("github.record.links",{projectId,...target(record),offset,includeArchived:true});if(t===linkTicket.current)setLinks(v=>({items:offset?[...(v?.items||[]),...p.items]:p.items,nextOffset:p.nextOffset}));}catch(e){if(t===linkTicket.current)setMessage(String(e));}}
 useEffect(()=>{linkTicket.current++;workTicket.current++;setLinks(null);setPickWork(null);setWorkChoices(null);if(selected)void loadLinks(selected);return()=>{linkTicket.current++;workTicket.current++;};},[projectId,selected?.key,selected?.externalId,status?.link?.providerId,kind]);
 async function searchWorks(offset=0){const t=++workTicket.current;try{const p=await api.call<Page<Work>>("work.list",{projectId,query:workQuery,offset,limit:20});if(t===workTicket.current)setWorkChoices(v=>({items:offset?[...(v?.items||[]),...p.items.filter(w=>w.status!=="Archived")]:p.items.filter(w=>w.status!=="Archived"),nextOffset:p.nextOffset}));}catch(e){if(t===workTicket.current)setMessage(String(e));}}
 async function linkWork(w:Work){if(!selected||!status?.link||linkBusy||busy)return;setLinkBusy(true);try{await api.call("github.work.link",{projectId,id:crypto.randomUUID(),workId:w.id,...target(selected)});setMessage("Work Item linked");await loadLinks(selected);setPickWork(null);}catch(e){setMessage(String(e));}finally{setLinkBusy(false);}}
 async function unlinkWork(id:string){if(!selected||linkBusy||busy||!confirm("Archive this link?"))return;setLinkBusy(true);try{await api.call("github.work.unlink",{projectId,id});await loadLinks(selected);setMessage("Link archived");}catch(e){setMessage(String(e));}finally{setLinkBusy(false);}}

 async function loadStatus(){try{const r=await api.call<Status>("github.status",{projectId});setStatus(r);setName(r.link?.fullName||"");}catch(e){setMessage(String(e));}}
 useEffect(()=>{void loadStatus();return()=>{ticket.current++;};},[projectId]);
 async function load(offset=0){
  if(!status?.link)return;const t=++ticket.current;
  try{const r=await api.call<{items:RecordItem[];nextOffset:number|null}>("github.list",{projectId,kind,query,offset,limit:30});if(t===ticket.current){setItems(v=>offset?[...v,...r.items]:r.items);setMore(r.nextOffset);if(initial.current){const wanted=initial.current;initial.current=undefined;try{const v=await api.call<RecordItem>("github.record.get",{projectId,...wanted});if(t===ticket.current)setSelected(v);}catch(e){if(t===ticket.current)setMessage(String(e));}}}}
  catch(e){if(t===ticket.current)setMessage(String(e));}
 }
 useEffect(()=>{setItems([]);setMore(null);setSelected(null);const timer=setTimeout(()=>void load(),150);return()=>{clearTimeout(timer);ticket.current++;};},[status?.link?.providerId,status?.link?.revision,kind,query]);
 const pages=status?.pages.filter(p=>p.kind===kind)||[];
 let nextPage:number|null=1;
 for(let page=1;page<=20;page++){const found=pages.find(p=>p.page===page);if(!found){nextPage=page;break;}if(!found.hasMore||page===20){nextPage=null;break;}}
 const latest=pages.find(p=>p.page===1);
 async function sync(page:number,attach=false){
  if(action.current)return;const requested=attach?name.trim():status?.link?.fullName;if(!requested)return;
  if(attach&&status?.link&&!confirm("Connect this repository? If its GitHub identity differs, the old external cache will be replaced. Local Knowledge is not changed."))return;
  action.current=true;setBusy(true);setMessage("");
  try{const r=await api.githubSync(projectId,{name:requested,token,kind,page,replace:attach}) as Status;setStatus(r);setName(r.link?.fullName||requested);setMessage("GitHub cache updated");}
  catch(e){setMessage(String(e));}finally{setToken("");action.current=false;setBusy(false);}
 }
 async function detach(){if(!status?.link||action.current||!confirm("Disconnect GitHub and remove only its cached external records?"))return;
  action.current=true;setBusy(true);try{await api.githubDetach(projectId,status.link.revision);setStatus({link:null,pages:[],counts:{issues:0,commits:0}});setName("");setToken("");setMessage("GitHub disconnected");}
  catch(e){setMessage(String(e));}finally{action.current=false;setBusy(false);}
 }
 return <WorkspacePage title="GitHub" closeLabel="Close GitHub" className="github-dialog" onClose={onClose} closeDisabled={busy||linkBusy}>
 <Disclosure open={!status?.link}><DisclosureTitle>{status?.link?"Connection settings":"Connect a repository"}</DisclosureTitle><FieldGroup disabled={busy} className="github-connect"><FieldLabel className="edit-label">Repository<FieldInput aria-label="GitHub repository" placeholder="owner/repository" value={name} onChange={e=>setName(e.target.value)}/></FieldLabel>
 <FieldLabel className="edit-label">Read-only token (optional)<FieldInput aria-label="GitHub token" type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></FieldLabel>
 <Button variant="primary" disabled={!name.trim()||!status} onClick={()=>sync(1,true)}>Connect repository</Button><Button onClick={async()=>{try{await api.githubForgetToken(projectId);setToken("");setMessage("Session token forgotten");}catch(e){setMessage(String(e));}}}>Forget session token</Button></FieldGroup>
 <Text as="p" className="muted">Public repositories need no token. For private repositories, use a fine-grained read-only token; it stays in this session. Cache is local and may contain private data.</Text></Disclosure>
 {status?.link&&<><Layout className="context-tools"><Text as="strong">{status.link.fullName}</Text><Text>{status.link.private?"Private":"Public"} · {status.link.defaultBranch}</Text><Button disabled={busy} onClick={detach}>Disconnect GitHub</Button></Layout>
 <Text as="p" className="muted">Repository checked {new Date(status.link.checkedAt).toLocaleString()}. Cached observations can be stale and are not a complete inventory.</Text>
 <Layout className="context-tools"><Button disabled={busy} variant={kind==="issues"?"primary":"secondary"} onClick={()=>setKind("issues")}>Issues / PRs ({status.counts.issues})</Button><Button disabled={busy} variant={kind==="commits"?"primary":"secondary"} onClick={()=>setKind("commits")}>Commits ({status.counts.commits})</Button>
 <Button disabled={busy} onClick={()=>sync(1)}>Refresh latest</Button>{nextPage!==null&&nextPage>1&&<Button disabled={busy} onClick={()=>sync(nextPage)}>Fetch next GitHub page</Button>}</Layout>
 <Text as="p" className="muted">{latest?"Latest page checked "+new Date(latest.checkedAt).toLocaleString():"No page fetched for this type."}</Text>
 <Layout className="repository-grid"><Layout as="section" aria-label="GitHub observations" className="repository-list"><FieldLabel className="search"><FieldInput aria-label="Search cached GitHub records" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search cached records"/></FieldLabel>
 {items.map(item=><ListRow key={item.key} selected={selected?.key===item.key} onClick={()=>setSelected(item)}><Text as="strong">{item.kind==="Commit"?item.key.slice(0,8):"#"+item.key} · {item.title}</Text><Text as="small">{item.kind}{item.state?" · "+item.state:""} · {item.author}</Text></ListRow>)}
 {more!==null&&<Button onClick={()=>load(more)}>More cached records</Button>}{!items.length&&<Text as="p" className="muted">No matching cached records.</Text>}</Layout>
 <Layout as="section" className="repository-preview">{selected?<><Text as="h2">{selected.title}</Text><Text as="p" className="muted">{selected.kind} · {selected.author} · {selected.updatedAt}</Text><ScrollableContent format="pre" className="arch-source" label="Cached GitHub excerpt">{selected.excerpt}</ScrollableContent><Text as="p" className="muted">Cached excerpt only; full comments, diffs and history are not loaded.</Text><Button onClick={async()=>{try{await api.copyText(selected.url);setMessage("GitHub link copied");}catch(e){setMessage(String(e));}}}>Copy GitHub link</Button><Layout className="arch-block"><Text as="h3">Linked Work Items</Text>{links?.items.map(link=><Layout className="arch-edge" key={link.id}><Layout><Text as="strong">{link.work.workId} · {link.work.title}</Text><Text as="small">{link.work.status}{link.archivedAt?" · archived link":""}</Text></Layout><Layout className="arch-edge-actions"><Button disabled={linkBusy||busy} onClick={()=>onOpenWork(link.work.id)}>Open work item</Button>{!link.archivedAt&&<Button disabled={linkBusy||busy} onClick={()=>unlinkWork(link.id)}>Unlink</Button>}</Layout></Layout>)}{links&&!links.items.length&&<Text as="p">No linked Work Items.</Text>}{links&&links.nextOffset!==null&&<Button onClick={()=>loadLinks(selected,links.nextOffset!)}>More links</Button>}
 {targetWork&&<Button variant="primary" disabled={linkBusy||busy||targetWork.status==="Archived"||links?.items.some(l=>l.work.id===targetWork.id&&!l.archivedAt)} onClick={()=>linkWork(targetWork)}>Link to {targetWork.workId} · {targetWork.title}</Button>}
 <FieldLabel className="edit-label">Find Work Item<FieldInput aria-label="Find GitHub work item" value={workQuery} onChange={e=>{workTicket.current++;setWorkQuery(e.target.value);setWorkChoices(null);setPickWork(null);}}/></FieldLabel><Button disabled={linkBusy||busy} onClick={()=>searchWorks()}>Find work items</Button>{workChoices?.items.map(w=><ListRow key={w.id} selected={pickWork?.id===w.id} onClick={()=>setPickWork(w)}><Text as="strong">{w.workId} · {w.title}</Text><Text as="small">{w.status}</Text></ListRow>)}{workChoices&&workChoices.nextOffset!==null&&<Button onClick={()=>searchWorks(workChoices.nextOffset!)}>More work items</Button>}{pickWork&&<Button variant="primary" disabled={linkBusy||busy||links?.items.some(l=>l.work.id===pickWork.id&&!l.archivedAt)} onClick={()=>linkWork(pickWork)}>Link selected work item</Button>}</Layout></>:<Text as="p" className="muted">Select an observed issue, pull request or commit.</Text>}</Layout></Layout></>}
 <Text as="p" role="status">{busy?"Reading GitHub…":message}</Text></WorkspacePage>
}
