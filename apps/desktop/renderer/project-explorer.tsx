import {EngineeringReport,ProfileEditor,ViewSelect,useTemplates,type View} from "./engineering.js";
import {useEffect,useRef,useState} from "react";
import {AccordionSection,Button,CollectionHeader,FieldInput,FieldLabel,FieldOption,FieldSelect,Form,Layout,ListRow,Text,WorkspaceEmpty} from "./ui/index.js";

type Node={profiles?:string[];domain:string;id:string;kind:string;title:string;revision:string;summary?:string;status?:string;superseded?:boolean;tags?:string[];aliases?:string[];classificationRevision:string;metadata?:Record<string,string|boolean|number>;distance?:number;paths?:{relation:string;incoming:boolean}[]};
type Link={id:string;revision:string;origin:string;from:string;to:string;relation:string;detail?:{scope?:string;rationale?:string}};
type Finding={id:string;node:string;title:string;severity:string;type:string;reason:string;suggestion:string};
type Tag={id:string;name:string;revision:string;uses:number};
type Page<T>={items:T[];nextOffset:number|null;total:number;revision?:string};
type Args=Record<string,unknown>;
const key=(n:Node)=>n.domain+":"+n.id;
const uid=()=>crypto.randomUUID();
const parts=(s:string)=>s.split(",").map(x=>x.trim()).filter(Boolean);
const label=(s:string)=>s.replaceAll("-"," ");

export function ProjectExplorer({projectId,initialNote}:{projectId:string;initialNote?:string}){
 const [query,setQuery]=useState(""),[domain,setDomain]=useState(""),[tag,setTag]=useState("");
 const [newName,setNewName]=useState(""),[merge,setMerge]=useState("");
 const [nodes,setNodes]=useState<Node[]>([]),[next,setNext]=useState<number|null>(null),[active,setActive]=useState<Node>();
 const [issues,setIssues]=useState<Finding[]>([]),[audit,setAudit]=useState(false);
 const [related,setRelated]=useState<Node[]>([]),[links,setLinks]=useState<Link[]>([]),[impact,setImpact]=useState(false);
 const [tags,setTags]=useState<Tag[]>([]),[domains,setDomains]=useState<string[]>([]),[relations,setRelations]=useState<string[]>([]);
 const [error,setError]=useState(""),[busy,setBusy]=useState(false),[version,reload]=useState(0);
 const [native,setNative]=useState<Record<string,string[]>>({});
 const [target,setTarget]=useState(""),[targets,setTargets]=useState<Node[]>([]),[relation,setRelation]=useState("references"),[rationale,setRationale]=useState("");
 const [view,setView]=useState<View>("detail");
 const templates=useTemplates(projectId,setError);
 const [selectedProfile,setSelectedProfile]=useState<string>();
 const selectedTag=tags.find(t=>t.id===tag);
 const request=useRef(0);
 const call=<T,>(view:string,params:Args={})=>window.architect.call<T>("project.query",{projectId,view,budgetBytes:32768,...params});
 async function pages<T>(view:string,params:Args={}){
  const values:T[]=[];let offset:number|null=0,snapshot:string|undefined;
  do{
   const page:Page<T>=await call(view,{...params,limit:100,offset,snapshot});
   values.push(...page.items);offset=page.nextOffset;snapshot=page.revision;
  }while(offset!==null);
  return values;
 }
 useEffect(()=>{
  let live=true;
  void Promise.all([call<{domains:string[];semanticRelations:string[];architectureRelations:Record<string,string[]>}>("capabilities"),pages<Tag>("tags")]).then(([spec,vocab])=>{
   if(live){setNative(spec.architectureRelations);setTags(vocab);setDomains(spec.domains);setRelations(spec.semanticRelations);}
  }).catch(e=>{if(live)setError(String(e));});
  return()=>{live=false;};
 },[version]);
 async function search(offset=0){
  const seq=++request.current;
  const filters={query,domain:domain||undefined,tags:tag?[tag]:undefined,limit:25,offset};
  try{
   if(audit){
    const res=await call<Page<Finding>>("audit",filters);
    if(seq===request.current){setIssues(prev=>offset?[...prev,...res.items]:res.items);setNext(res.nextOffset);}
   }else{
    const res=await call<Page<Node>>("search",filters);
    if(seq===request.current){setNodes(prev=>offset?[...prev,...res.items]:res.items);setNext(res.nextOffset);}
   }
  }catch(e){if(seq===request.current)setError(String(e));}
 }
 useEffect(()=>{
  request.current++;setNext(null);
  const timer=setTimeout(()=>void search(),180);
  return()=>clearTimeout(timer);
 },[query,domain,tag,audit,version]);
 useEffect(()=>{if(initialNote)void openNode("note:"+initialNote);},[initialNote]);
 const focus=active&&key(active);
 useEffect(()=>{
  if(!focus)return;
  let live=true;const [domain,id]=focus.split(":");
  setRelated([]);setLinks([]);
  void Promise.all([pages<Node>("impact",{domain,id,depth:impact?3:1,detail:true}),pages<Link>("links",{domain,id,detail:true})]).then(([rows,edges])=>{
   if(live){setActive(rows[0]);setRelated(rows.slice(1));setLinks(edges);}
  }).catch(e=>{if(live)setError(String(e));});
  return()=>{live=false;};
 },[focus,impact,version]);
 useEffect(()=>{
  let live=true;setTargets([]);
  const timer=setTimeout(()=>{if(target.trim())void call<Page<Node>>("search",{query:target,limit:6}).then(res=>{if(live)setTargets(res.items);}).catch(e=>{if(live)setError(String(e));});},200);
  return()=>{live=false;clearTimeout(timer);};
 },[target,version]);
 async function edit(operations:Args[]){
  setBusy(true);setError("");
  try{
   await window.architect.call("project.edit",{projectId,requestId:uid(),operations,budgetBytes:32768});
   setTarget("");setRationale("");setNewName("");setMerge("");if(operations.some(v=>v.op==="tag.merge"))setTag("");reload(n=>n+1);return true;
  }catch(e){setError(String(e));return false;}finally{setBusy(false);}
 }
 function choose(node:Node,profile?:string){
  setSelectedProfile(profile);
  setView("detail");
  if(key(node)!==focus){setRelated([]);setLinks([]);}
  setError("");setTarget("");setRationale("");setActive(node);setRelation(node.domain==="entity"?"relates-to":"references");setImpact(false);
 }
 async function openNode(k:string,profile?:string){
  const [domain,id]=k.split(":");
  try{
   const page=await call<Page<Node>>("search",{domain,ids:[id]});
   if(page.items[0])choose(page.items[0],profile);
  }catch(e){setError(String(e));}
 }
 function classification(n:Node,data:FormData){
  const names=parts(String(data.get("tags")));
  const create:Args[]=[];
  const selected=names.map(name=>{
   const existing=tags.find(t=>t.name.toLowerCase()===name.toLowerCase());
   if(existing)return existing.id;
   const id=uid();create.push({op:"tag.save",id,name});return id;
  });
  const metadata=Object.fromEntries(["logicalId","domain","role","validation","version","severity"].map(k=>[k,String(data.get(k)).trim()||null]));
  void edit([...create,{op:"classify",domain:n.domain,id:n.id,revision:n.classificationRevision,aliases:parts(String(data.get("aliases"))),tags:selected,metadata}]);
 }
 function permitted(n:Node,t:Node){
  if(n.domain!=="entity")return true;
  const list=native[["document","section"].includes(t.domain)?"documentOrSection":t.domain];
  if(!list)return true;
  if(["produces","consumes"].includes(relation)&&t.kind!=="Event")return false;
  if(["applies-to","alternative-to","derived-from","illustrates","supersedes","conforms-to"].includes(relation)&&(n.kind!=="UI pattern"||t.kind!=="UI pattern"))return false;
  return list.includes(relation);
 }
 function connect(n:Node,t:Node){
  const native=n.domain==="entity"&&["note","entity","section","document","work"].includes(t.domain);
  void edit([{op:native?"edge.create":"link.create",id:uid(),fromKind:n.domain,fromId:n.id,targetKind:t.domain,targetId:t.id,relation,rationale}]);
 }
 const row=(n:Node,detail?:string)=><ListRow key={key(n)} onClick={()=>choose(n)} disabled={busy} selected={focus===key(n)} label={n.title} detail={detail||[n.kind,n.superseded?"Superseded":n.status].filter(Boolean).join(" · ")}/>;
 return <Layout className="project-explorer">
  <Layout className="explorer-index">
   <CollectionHeader label={audit?"Review":"Browse"}><Button size="small" onClick={()=>setAudit(!audit)}>{audit?"Browse":"Check model"}</Button></CollectionHeader>
   {!audit&&<FieldInput type="search" aria-label="Search project model" placeholder="Title, ID or alias" value={query} onChange={e=>setQuery(e.target.value)}/>}
   <Layout className="explorer-fields">
    <FieldSelect aria-label="Domain" value={domain} onChange={e=>setDomain(e.target.value)}><FieldOption value="">All domains</FieldOption>{domains.map(d=><FieldOption key={d} value={d}>{d}</FieldOption>)}</FieldSelect>
    <FieldSelect aria-label="Tag filter" value={tag} onChange={e=>{setTag(e.target.value);setNewName("");setMerge("");}}><FieldOption value="">All tags</FieldOption>{tags.map(t=><FieldOption key={t.id} value={t.id}>{t.name} · {t.uses}</FieldOption>)}</FieldSelect>
   </Layout>
   {selectedTag&&<AccordionSection label="Manage tag" key={tag}>
    <FieldLabel className="edit-label">New tag name<FieldInput value={newName} onChange={e=>setNewName(e.target.value)}/></FieldLabel>
    <Button size="small" disabled={busy||!newName.trim()} onClick={()=>void edit([{op:"tag.save",id:tag,revision:selectedTag.revision,name:newName.trim()}])}>Rename tag</Button>
    <FieldLabel className="edit-label">Merge into<FieldSelect value={merge} onChange={e=>setMerge(e.target.value)}><FieldOption value="">Choose destination</FieldOption>{tags.filter(t=>t.id!==tag).map(t=><FieldOption key={t.id} value={t.id}>{t.name}</FieldOption>)}</FieldSelect></FieldLabel>
    <Button size="small" disabled={busy||!merge} onClick={()=>void edit([{op:"tag.merge",id:tag,revision:selectedTag.revision,targetId:merge}])}>Merge tags</Button>
   </AccordionSection>}
   {audit?issues.map(v=><ListRow key={v.id} label={v.title} detail={label(v.type)+" · "+v.severity} onClick={()=>void openNode(v.node)}/>):nodes.map(n=>row(n))}
   {next!==null&&<Button onClick={()=>void search(next)}>Load more</Button>}
   {!(audit?issues:nodes).length&&<Text className="muted">{audit?"No findings in this scope":"No matching items"}</Text>}
  </Layout>
  <Layout className="explorer-detail">
   {error&&<Text as="p" role="alert" className="task-warning">{error}</Text>}
   <ViewSelect view={view} change={setView}/>
   {view!=="detail"?<EngineeringReport key={view} view={view} projectId={projectId} active={active} version={version} busy={busy} edit={edit} templates={templates} openNode={openNode}/>:!active?<WorkspaceEmpty icon="library" message="Select an item" description="Explore shared records, related work and coverage."/>:<>
    <Text as="small" className="muted">{[active.kind,active.superseded?"Superseded":active.status,active.metadata?.logicalId].filter(Boolean).join(" · ")}</Text>
    <Text as="h2">{active.title}</Text>
    {active.summary&&<Text as="p">{active.summary}</Text>}
    {audit&&issues.filter(v=>v.node===focus).map(v=><Layout key={v.id}><Text as="strong">{v.reason}</Text><Text as="p">{v.suggestion}</Text></Layout>)}
    <ProfileEditor initial={selectedProfile} key={focus} projectId={projectId} active={active} version={version} busy={busy} edit={edit} templates={templates}/>
    <AccordionSection label="Classification" key={focus+":"+active.classificationRevision+":"+version}>
     <Form onSubmit={e=>{e.preventDefault();classification(active,new FormData(e.currentTarget));}}>
      <Layout className="explorer-fields">
       {["logicalId","domain","role","validation","version","severity"].map((k,i)=><FieldLabel className="edit-label" key={k}>{["Logical ID","Domain","Role","Validation","Version","Severity"][i]}<FieldInput name={k} defaultValue={String(active.metadata?.[k]??"")}/></FieldLabel>)}
      </Layout>
      <FieldLabel className="edit-label">Tags (comma separated)<FieldInput name="tags" defaultValue={tags.filter(t=>active.tags?.includes(t.id)).map(t=>t.name).join(", ")}/></FieldLabel>
      <FieldLabel className="edit-label">Aliases<FieldInput name="aliases" defaultValue={active.aliases?.join(", ")}/></FieldLabel>
      <Button type="submit" disabled={busy}>Save classification</Button>
     </Form>
    </AccordionSection>
    <AccordionSection label="Add relationship" key={"links:"+focus}>
     <FieldLabel className="edit-label">Relationship<FieldSelect value={relation} onChange={e=>setRelation(e.target.value)}>{(active.domain==="entity"?Array.from(new Set([...relations,...(native.entity??[]),...(native.documentOrSection??[])])):relations).map(r=><FieldOption key={r} value={r}>{label(r)}</FieldOption>)}</FieldSelect></FieldLabel>
     <FieldLabel className="edit-label">Rationale<FieldInput value={rationale} onChange={e=>setRationale(e.target.value)}/></FieldLabel>
     <FieldLabel className="edit-label">Find target<FieldInput value={target} onChange={e=>setTarget(e.target.value)}/></FieldLabel>
     {targets.filter(n=>key(n)!==focus).map(t=><ListRow key={key(t)} disabled={busy||!permitted(active,t)} label={"Link "+t.title} detail={permitted(active,t)?t.kind:"Choose a compatible relationship"} onClick={()=>connect(active,t)}/>)}
    </AccordionSection>
    <CollectionHeader label={impact?"Potential impact":"Related items"}><Button size="small" onClick={()=>setImpact(!impact)}>{impact?"Direct links":"Explore impact"}</Button></CollectionHeader>
    {related.map(n=><Layout key={key(n)}>{row(n,n.paths?.map(p=>(p.incoming?"→ ":"← ")+label(p.relation)).join(" · ")+(n.distance!>1?" · indirect":""))}
     {links.filter(l=>l.to===key(n)||l.from===key(n)).map(l=><Layout className="context-tools" key={l.origin+l.id}>
      <Text>{[l.detail?.scope,l.detail?.rationale].filter(Boolean).join(" · ")}</Text>
      {l.origin==="semantic"&&<Button size="small" disabled={busy} onClick={()=>void edit([{op:"link.archive",id:l.id,revision:l.revision}])}>Archive {label(l.relation)}</Button>}
     </Layout>)}</Layout>)}
   </>}
  </Layout>
 </Layout>;
}
