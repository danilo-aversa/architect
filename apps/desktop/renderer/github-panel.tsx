import React,{useEffect,useRef,useState} from "react";
type Kind="issues"|"commits";
type Status={link:{providerId:string;fullName:string;defaultBranch:string;private:boolean;revision:string;checkedAt:string}|null;pages:Array<{kind:Kind;page:number;etag:string|null;hasMore:boolean;checkedAt:string}>;counts:Record<Kind,number>};
type RecordItem={key:string;externalId:string;kind:string;title:string;state:string;updatedAt:string;excerpt:string;author:string;url:string};
const api=window.architect;
export function GithubPanel({projectId,onClose}:{projectId:string;onClose:()=>void}){
 const [status,setStatus]=useState<Status|null>(null),[name,setName]=useState(""),[token,setToken]=useState(""),[kind,setKind]=useState<Kind>("issues");
 const [query,setQuery]=useState(""),[items,setItems]=useState<RecordItem[]>([]),[more,setMore]=useState<number|null>(null),[selected,setSelected]=useState<RecordItem|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const ticket=useRef(0),action=useRef(false);
 async function loadStatus(){try{const r=await api.call<Status>("github.status",{projectId});setStatus(r);setName(r.link?.fullName||"");}catch(e){setMessage(String(e));}}
 useEffect(()=>{void loadStatus();return()=>{ticket.current++;};},[projectId]);
 async function load(offset=0){
  if(!status?.link)return;const t=++ticket.current;
  try{const r=await api.call<{items:RecordItem[];nextOffset:number|null}>("github.list",{projectId,kind,query,offset,limit:30});if(t===ticket.current){setItems(v=>offset?[...v,...r.items]:r.items);setMore(r.nextOffset);}}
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
 return <div className="overlay"><div className="dialog github-dialog" role="dialog" aria-modal="true" aria-label="GitHub">
 <div className="dialog-head"><h2>GitHub</h2><button aria-label="Close GitHub" disabled={busy} onClick={onClose}>Close</button></div>
 <fieldset disabled={busy} className="github-connect"><label className="edit-label">Repository<input aria-label="GitHub repository" placeholder="owner/repository" value={name} onChange={e=>setName(e.target.value)}/></label>
 <label className="edit-label">Read-only token (optional)<input aria-label="GitHub token" type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></label>
 <button className="primary" disabled={!name.trim()||!status} onClick={()=>sync(1,true)}>Connect repository</button><button onClick={async()=>{try{await api.githubForgetToken(projectId);setToken("");setMessage("Session token forgotten");}catch(e){setMessage(String(e));}}}>Forget session token</button></fieldset>
 <p className="muted">Public repositories need no token. For private repositories use a fine-grained read-only token for the selected repository. Tokens stay in this app session only. Cached observations are local, including private data; no writes to GitHub.</p>
 {status?.link&&<><div className="context-tools"><strong>{status.link.fullName}</strong><span>{status.link.private?"Private":"Public"} · {status.link.defaultBranch}</span><button disabled={busy} onClick={detach}>Disconnect GitHub</button></div>
 <p className="muted">Repository checked {new Date(status.link.checkedAt).toLocaleString()}. Cached observations can be stale and are not a complete inventory.</p>
 <div className="context-tools"><button disabled={busy} className={kind==="issues"?"primary":""} onClick={()=>setKind("issues")}>Issues / PRs ({status.counts.issues})</button><button disabled={busy} className={kind==="commits"?"primary":""} onClick={()=>setKind("commits")}>Commits ({status.counts.commits})</button>
 <button disabled={busy} onClick={()=>sync(1)}>Refresh latest</button>{nextPage!==null&&nextPage>1&&<button disabled={busy} onClick={()=>sync(nextPage)}>Fetch next GitHub page</button>}</div>
 <p className="muted">{latest?"Latest page checked "+new Date(latest.checkedAt).toLocaleString():"No page fetched for this type."}</p>
 <div className="repository-grid"><aside className="repository-list"><label className="search"><input aria-label="Search cached GitHub records" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search cached records"/></label>
 {items.map(item=><button key={item.key} className={"note-row "+(selected?.key===item.key?"selected":"")} onClick={()=>setSelected(item)}><strong>{item.kind==="Commit"?item.key.slice(0,8):"#"+item.key} · {item.title}</strong><small>{item.kind}{item.state?" · "+item.state:""} · {item.author}</small></button>)}
 {more!==null&&<button onClick={()=>load(more)}>More cached records</button>}{!items.length&&<p className="muted">No matching cached records.</p>}</aside>
 <section className="repository-preview">{selected?<><h3>{selected.title}</h3><p className="muted">{selected.kind} · {selected.author} · {selected.updatedAt}</p><pre className="arch-source">{selected.excerpt}</pre><p className="muted">Cached excerpt only; full comments, diffs and history are not loaded.</p><button onClick={async()=>{try{await api.copyText(selected.url);setMessage("GitHub link copied");}catch(e){setMessage(String(e));}}}>Copy GitHub link</button></>:<p className="muted">Select an observed issue, pull request or commit.</p>}</section></div></>}
 <p role="status">{busy?"Reading GitHub…":message}</p></div></div>
}
