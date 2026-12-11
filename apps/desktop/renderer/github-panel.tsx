import { Icon, Layout, Text, ScrollableContent, FieldGroup, FieldLabel, FieldInput, FieldSelect, FieldOption, Button, ListRow, WorkspacePage, AccordionSection, CollectionHeader, WorkspaceEmpty, RecordToolbar, Metrics } from "./ui/index.js";
import {useEffect,useRef,useState} from "react";
type Kind="issues"|"commits";
type DetailView="body"|"comments"|"changes"|"evidence";
type EvidenceFacet<T>={state:"observed"|"unavailable";identity:string;checkedAt?:string;reason?:string;data?:T};
type Evidence={
 pull?:EvidenceFacet<{head:{ref:string;sha:string};base:{ref:string};state:string;merged:boolean;mergeSha:string|null}>;
 actions:EvidenceFacet<{more:boolean;runs:Array<{id:string;name:string;status:string;conclusion:string|null}>}>;
 release:EvidenceFacet<{tag?:string;sourceSha?:string;match?:boolean}>;
};

type BoundedText={text:string;truncated:boolean};
type GithubDetail={view:DetailView;evidence?:Evidence;page:number;hasMore:boolean;pageLimit:boolean;checkedAt:string;body?:BoundedText;state?:string;updatedAt?:string;comments?:Array<{id:string;author:string;createdAt:string;updatedAt:string;body:BoundedText}>;files?:Array<{path:string;previousPath:string;status:string;additions:number;deletions:number;patch:string|null;truncated:boolean}>};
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
 const [recordKind,setRecordKind]=useState(""),[state,setState]=useState(""),[listReady,setListReady]=useState(false);
 const [detail,setDetail]=useState<GithubDetail|null>(null),[detailBusy,setDetailBusy]=useState(false),[detailError,setDetailError]=useState("");
 const detailTicket=useRef(0),chronologyAction=useRef(false);
 const [chronologyBusy,setChronologyBusy]=useState(false);
 useEffect(()=>{detailTicket.current++;setDetail(null);setDetailBusy(false);setDetailError("");return()=>{detailTicket.current++;};},[projectId,selected?.key,selected?.externalId,status?.link?.providerId,status?.link?.revision,kind]);
 async function loadDetail(view:DetailView,page=1){
  if(!selected||!status?.link||detailBusy||busy)return;
  const t=++detailTicket.current;setDetailBusy(true);setDetailError("");
  try{const r=await api.githubDetail(projectId,{kind,key:selected.key,externalId:selected.externalId,repositoryId:status.link.providerId,view,page}) as GithubDetail;if(t===detailTicket.current)setDetail(r);}
  catch(e){if(t===detailTicket.current)setDetailError(String(e));}finally{if(t===detailTicket.current)setDetailBusy(false);}
 }
 const ticket=useRef(0),action=useRef(false),linkTicket=useRef(0),initial=useRef(initialRecord),workTicket=useRef(0);
 const [links,setLinks]=useState<Page<WorkLink>|null>(null),[workQuery,setWorkQuery]=useState(""),[workChoices,setWorkChoices]=useState<Page<Work>|null>(null),[pickWork,setPickWork]=useState<Work|null>(null),[linkBusy,setLinkBusy]=useState(false),[targetWork,setTargetWork]=useState<Work|null>(null);
 useEffect(()=>{if(!initialWorkId)return;let active=true;void api.call<Work>("work.get",{projectId,id:initialWorkId}).then(w=>{if(active)setTargetWork(w);}).catch(e=>{if(active)setMessage(String(e));});return()=>{active=false;};},[projectId,initialWorkId]);
 const target=(record:RecordItem)=>({kind,key:record.key,externalId:record.externalId,repositoryId:status?.link?.providerId||record.repositoryId});
 async function loadLinks(record:RecordItem,offset=0){const t=++linkTicket.current;try{const p=await api.call<Page<WorkLink>>("github.record.links",{projectId,...target(record),offset,includeArchived:true});if(t===linkTicket.current)setLinks(v=>({items:offset?[...(v?.items||[]),...p.items]:p.items,nextOffset:p.nextOffset}));}catch(e){if(t===linkTicket.current)setMessage(String(e));}}
 useEffect(()=>{linkTicket.current++;workTicket.current++;setLinks(null);setPickWork(null);setWorkChoices(null);if(selected)void loadLinks(selected);return()=>{linkTicket.current++;workTicket.current++;};},[projectId,selected?.key,selected?.externalId,status?.link?.providerId,kind]);
 async function searchWorks(offset=0){const t=++workTicket.current;try{const p=await api.call<Page<Work>>("work.list",{projectId,query:workQuery,offset,limit:20});if(t===workTicket.current)setWorkChoices(v=>({items:offset?[...(v?.items||[]),...p.items.filter(w=>w.status!=="Archived")]:p.items.filter(w=>w.status!=="Archived"),nextOffset:p.nextOffset}));}catch(e){if(t===workTicket.current)setMessage(String(e));}}
 async function linkWork(w:Work){if(!selected||!status?.link||linkBusy||busy)return;setLinkBusy(true);try{await api.call("github.work.link",{projectId,id:crypto.randomUUID(),workId:w.id,...target(selected)});setMessage("Work Item linked");await loadLinks(selected);setPickWork(null);}catch(e){setMessage(String(e));}finally{setLinkBusy(false);}}
 async function addChronologyEvent(){
  if(!selected||!status?.link||busy||chronologyAction.current)return;
  chronologyAction.current=true;setChronologyBusy(true);setMessage("");
  try{
   const result=await api.call<{created:boolean;event:{archived:boolean}}>("chronology.github.import",{projectId,...target(selected)});
   setMessage(result.created?"Event added to chronology":result.event.archived?"Event already exists in archived chronology":"Event already in chronology");
  }catch(e){setMessage(String(e));}finally{chronologyAction.current=false;setChronologyBusy(false);}
 }
 async function unlinkWork(id:string){if(!selected||linkBusy||busy||!confirm("Archive this link?"))return;setLinkBusy(true);try{await api.call("github.work.unlink",{projectId,id});await loadLinks(selected);setMessage("Link archived");}catch(e){setMessage(String(e));}finally{setLinkBusy(false);}}

 async function loadStatus(){try{const r=await api.call<Status>("github.status",{projectId});setStatus(r);setName(r.link?.fullName||"");}catch(e){setMessage(String(e));}}
 useEffect(()=>{void loadStatus();return()=>{ticket.current++;};},[projectId]);
 async function load(offset=0){
  if(!status?.link)return;const t=++ticket.current;
  try{const r=await api.call<{items:RecordItem[];nextOffset:number|null}>("github.list",{projectId,kind,query,offset,limit:30,...(kind==="issues"?{recordKind:recordKind||undefined,state:state||undefined}:{})});if(t===ticket.current){setItems(v=>offset?[...v,...r.items]:r.items);setMore(r.nextOffset);setListReady(true);if(initial.current){const wanted=initial.current;initial.current=undefined;try{const v=await api.call<RecordItem>("github.record.get",{projectId,...wanted});if(t===ticket.current)setSelected(v);}catch(e){if(t===ticket.current)setMessage(String(e));}}}}
  catch(e){if(t===ticket.current)setMessage(String(e));}
 }
 useEffect(()=>{setListReady(false);setItems([]);setMore(null);setSelected(null);const timer=setTimeout(()=>void load(),150);return()=>{clearTimeout(timer);ticket.current++;};},[projectId,status?.link?.providerId,status?.link?.revision,kind,query,recordKind,state]);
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
 const pr=detail?.evidence?.pull?.data, actions=detail?.evidence?.actions, release=detail?.evidence?.release;
 return <WorkspacePage title="GitHub" className="github-dialog" onClose={onClose} closeDisabled={busy||linkBusy||detailBusy} tabs={status?.link?{
  label:"GitHub views",active:kind,
  tabs:[{id:"issues",label:"Issues / PRs ("+status.counts.issues+")",icon:"tasks",disabled:busy},{id:"commits",label:"Commits ("+status.counts.commits+")",icon:"github",disabled:busy}],
  onSelect(id){if(id==="issues"||id==="commits")setKind(id);}
 }:undefined}>
 <Layout className="repository-grid"><Layout as="section" aria-label="GitHub observations" className="repository-list"><CollectionHeader label="Observations"/><FieldLabel className="search"><Icon name="search"/><FieldInput aria-label="Search cached GitHub records" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search cached records" disabled={!status?.link}/></FieldLabel>
 {kind==="issues"&&status?.link&&<Layout className="context-tools">
  <FieldSelect aria-label="GitHub observation type" value={recordKind} onChange={e=>setRecordKind(e.target.value)}>
   <FieldOption value="">All types</FieldOption><FieldOption value="Issue">Issues</FieldOption><FieldOption value="Pull request">Pull requests</FieldOption>
  </FieldSelect>
  <FieldSelect aria-label="GitHub observation state" value={state} onChange={e=>setState(e.target.value)}>
   <FieldOption value="">All states</FieldOption><FieldOption value="open">Open</FieldOption><FieldOption value="closed">Closed</FieldOption>
  </FieldSelect>
 </Layout>}
 {items.map(item=><ListRow key={item.key} selected={selected?.key===item.key} onClick={()=>setSelected(item)}><Text as="strong">{item.kind==="Commit"?item.key.slice(0,8):"#"+item.key} · {item.title}</Text><Text as="small">{item.kind}{item.state?" · "+item.state:""} · {item.author}</Text></ListRow>)}
 {more!==null&&<Button icon="down" onClick={()=>load(more)}>More cached records</Button>}{listReady&&(query||(kind==="issues"&&(recordKind||state)))&&!items.length&&<Text as="p" className="muted">No matching cached records</Text>}</Layout>
 <Layout as="section" className="repository-preview"> <AccordionSection key={status?.link?"connected":"disconnected"} defaultOpen={!status?.link} label={status?.link?"Connection settings":"Connect a repository"}><FieldGroup disabled={busy} className="github-connect"><FieldLabel className="edit-label">Repository<FieldInput aria-label="GitHub repository" placeholder="owner/repository" value={name} onChange={e=>setName(e.target.value)}/></FieldLabel>
 <FieldLabel className="edit-label">Read-only token (session only)<FieldInput aria-label="GitHub token" type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></FieldLabel>
 <Button icon="link" variant="primary" disabled={!name.trim()||!status} onClick={()=>sync(1,true)}>Connect repository</Button><Button icon="unlink" onClick={async()=>{try{await api.githubForgetToken(projectId);setToken("");setMessage("Session token forgotten");}catch(e){setMessage(String(e));}}}>Forget session token</Button></FieldGroup>
 </AccordionSection>{status?.link&&<><RecordToolbar label={status.link.fullName}> <Button icon="refresh" disabled={busy||detailBusy} onClick={()=>sync(1)}>Refresh latest</Button>{nextPage!==null&&nextPage>1&&<Button icon="down" disabled={busy||detailBusy} onClick={()=>sync(nextPage)}>Fetch next GitHub page</Button>}<Button icon="unlink" disabled={busy||detailBusy} onClick={detach}>Disconnect GitHub</Button></RecordToolbar><Metrics label="Repository cache" items={[{label:"Visibility",value:status.link.private?"Private":"Public"},{label:"Branch",value:status.link.defaultBranch},{label:"Issues / PRs",value:status.counts.issues},{label:"Commits",value:status.counts.commits}]}/><Text as="small" className="muted">{latest?"Checked "+new Date(latest.checkedAt).toLocaleString():"No page fetched"}</Text>{selected?<><Text as="h2">{selected.title}</Text><Text as="p" className="muted">{selected.kind} · {selected.author} · {selected.updatedAt}</Text><ScrollableContent format="pre" className="arch-source" label="Cached GitHub excerpt">{selected.excerpt}</ScrollableContent><Text as="small" className="muted">Cached excerpt</Text><Button icon="copy" onClick={async()=>{try{await api.copyText(selected.url);setMessage("GitHub link copied");}catch(e){setMessage(String(e));}}}>Copy GitHub link</Button><Button icon="add" disabled={busy||chronologyBusy} onClick={addChronologyEvent}>Add to chronology</Button><Layout className="context-tools">{selected.kind!=="Commit"&&<><Button icon="view" disabled={busy||detailBusy} onClick={()=>loadDetail("body")}>Read full description</Button><Button icon="view" disabled={busy||detailBusy} onClick={()=>loadDetail("comments")}>Read comments</Button></>}{selected.kind!=="Issue"&&<Button icon="view" disabled={busy||detailBusy} onClick={()=>loadDetail("changes")}>Read changed files</Button>}{selected.kind!=="Issue"&&<Button disabled={busy||detailBusy} onClick={()=>loadDetail("evidence")}>Refresh cached evidence</Button>}</Layout>
 {detailBusy&&<Text role="status">Reading live GitHub details…</Text>}{detailError&&<Text role="alert">{detailError}</Text>}
 {detail&&<Layout className="arch-block"><Text as="h3">{detail.view==="body"?"Description":detail.view==="comments"?"Comments":detail.view==="evidence"?"GitHub evidence":"Changed files"}</Text><Text as="small" className="muted">{detail.view==="evidence"?"Cached at":"Live GitHub ·"} {new Date(detail.checkedAt).toLocaleString()}</Text>
 {actions&&release&&<Layout className="arch-block">
  {pr&&<Text>{pr.head.ref} → {pr.base.ref} · {pr.merged?"merged":pr.state} · {pr.head.sha}</Text>}
  <Text as="strong">Actions for {actions.identity}</Text>
  {actions.state==="unavailable"&&<Text>{actions.reason}{actions.checkedAt?" · Last observed "+actions.checkedAt:""}</Text>}
  {actions.data?.runs.map(run=><Text key={run.id}>{run.name} · {run.conclusion??run.status}</Text>)}
  {actions.data?.runs.length===0&&<Text>No workflow runs returned for this commit.</Text>}
  {actions.data?.more&&<Text as="small">Showing the first three runs.</Text>}
  {release.state==="unavailable"&&<Text>Release lookup unavailable · {release.reason}{release.checkedAt?" · Last observed "+release.checkedAt:""}</Text>}
  {release.data?.tag&&<Text>Published tag {release.data.tag} · {release.data.sourceSha}</Text>}
  {release.state==="observed"&&release.data?.match===false&&<Text>The latest published release points to another commit.</Text>}
 </Layout>}
 {detail.body&&<><Text as="small">{detail.state} · {detail.updatedAt}</Text><ScrollableContent format="pre" className="arch-source" label="Live GitHub description">{detail.body.text||"No description."}</ScrollableContent>{detail.body.truncated&&<Text as="small">Description truncated.</Text>}</>}
 {detail.comments?.map(c=><Layout className="arch-edge" key={c.id}><Layout><Text as="strong">{c.author||"Unknown author"}</Text><Text as="small">{c.updatedAt||c.createdAt}</Text><ScrollableContent format="pre" className="arch-source" label="GitHub comment">{c.body.text||"Empty comment"}</ScrollableContent>{c.body.truncated&&<Text as="small">Comment truncated.</Text>}</Layout></Layout>)}
 {detail.comments?.length===0&&<Text>No comments.</Text>}{detail.files?.map(f=><Layout className="arch-edge" key={f.path}><Layout><Text as="strong">{f.path}</Text><Text as="small">{f.status} · +{f.additions} / −{f.deletions}{f.previousPath?" · from "+f.previousPath:""}</Text>{f.patch===null?<Text as="small">Patch unavailable from GitHub.</Text>:<ScrollableContent format="pre" className="arch-source" label="GitHub file patch">{f.patch}</ScrollableContent>}{f.truncated&&<Text as="small">Patch truncated.</Text>}</Layout></Layout>)}
 {detail.files?.length===0&&<Text>No changed files.</Text>}{detail.view!=="body"&&detail.view!=="evidence"&&<Layout className="context-tools"><Button icon="previous" disabled={detailBusy||detail.page<=1} onClick={()=>loadDetail(detail.view,detail.page-1)}>Previous detail page</Button><Text as="small">Page {detail.page}</Text><Button icon="next" disabled={detailBusy||!detail.hasMore} onClick={()=>loadDetail(detail.view,detail.page+1)}>Next detail page</Button></Layout>}{detail.pageLimit&&<Text as="small">Detail page limit reached; use GitHub for remaining results.</Text>}</Layout>}
 <Layout className="arch-block"><Text as="h3">Linked Work Items</Text>{links?.items.map(link=><Layout className="arch-edge" key={link.id}><Layout><Text as="strong">{link.work.workId} · {link.work.title}</Text><Text as="small">{link.work.status}{link.archivedAt?" · archived link":""}</Text></Layout><Layout className="arch-edge-actions"><Button icon="next" disabled={linkBusy||busy} onClick={()=>onOpenWork(link.work.id)}>Open work item</Button>{!link.archivedAt&&<Button icon="unlink" disabled={linkBusy||busy} onClick={()=>unlinkWork(link.id)}>Unlink</Button>}</Layout></Layout>)}{links&&!links.items.length&&<Text as="p">No linked Work Items.</Text>}{links&&links.nextOffset!==null&&<Button icon="down" onClick={()=>loadLinks(selected,links.nextOffset!)}>More links</Button>}
 {targetWork&&<Button icon="link" variant="primary" disabled={linkBusy||busy||targetWork.status==="Archived"||links?.items.some(l=>l.work.id===targetWork.id&&!l.archivedAt)} onClick={()=>linkWork(targetWork)}>Link to {targetWork.workId} · {targetWork.title}</Button>}
 <FieldLabel className="edit-label">Find Work Item<FieldInput aria-label="Find GitHub work item" value={workQuery} onChange={e=>{workTicket.current++;setWorkQuery(e.target.value);setWorkChoices(null);setPickWork(null);}}/></FieldLabel><Button icon="search" disabled={linkBusy||busy} onClick={()=>searchWorks()}>Find work items</Button>{workChoices?.items.map(w=><ListRow key={w.id} selected={pickWork?.id===w.id} onClick={()=>setPickWork(w)}><Text as="strong">{w.workId} · {w.title}</Text><Text as="small">{w.status}</Text></ListRow>)}{workChoices&&workChoices.nextOffset!==null&&<Button icon="down" onClick={()=>searchWorks(workChoices.nextOffset!)}>More work items</Button>}{pickWork&&<Button icon="link" variant="primary" disabled={linkBusy||busy||links?.items.some(l=>l.work.id===pickWork.id&&!l.archivedAt)} onClick={()=>linkWork(pickWork)}>Link selected work item</Button>}</Layout></>:<WorkspaceEmpty icon="folder" message={items.length?"Select an observation":"No observations"}/>}</>}</Layout></Layout>
 <Text as="p" role="status">{busy?"Reading GitHub…":message}</Text></WorkspacePage>
}
