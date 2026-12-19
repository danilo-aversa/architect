import {useEffect,useState} from "react";
import {EditableGrid,GridHead,GridBody,GridRow,GridHeader,GridCell,AccordionSection,Button,Checkbox,CollectionHeader,FieldInput,FieldLabel,FieldOption,FieldSelect,FieldTextArea,Layout,ListRow,Text} from "./ui/index.js";

type Args=Record<string,unknown>;
type Target={domain:string;id:string;title:string;classificationRevision:string;profiles?:string[]};
type Template={key:string;title:string;help:string;fields:string[];columns:string[]};
type Values=Record<string,string|number>;
type Profile={data:Values&{rows?:Values[]};revision:string};
type Version={id:string;revision:string;kind:string;name:string;bytes?:number;editable:boolean};
type Change={fragment?:string;last?:boolean;index:number;op:string;id:string;title?:string;operation?:Args};
type Shared={projectId:string;version:number;busy:boolean;edit:(ops:Args[])=>Promise<boolean>};
const uid=()=>crypto.randomUUID();
const title=(s:string)=>s.replace(/[-_]/g," ").replace(/[A-Z]/g,c=>" "+c.toLowerCase()).replace(/^./,c=>c.toUpperCase());
const views={detail:"Item details",health:"Project health",trace:"Traceability",specs:"Engineering profiles",drift:"Repository drift",inventory:"Dependencies",pack:"Context pack",handoff:"Agent handoff",usage:"Context usage",versions:"Baselines & proposals"};
export type View=keyof typeof views;
export function ViewSelect({view,change}:{view:View;change:(v:View)=>void}){
 return <FieldSelect aria-label="Project view" value={view} onChange={e=>change(e.target.value as View)}>{Object.entries(views).map(([v,label])=><FieldOption key={v} value={v}>{label}</FieldOption>)}</FieldSelect>;
}
type Page<T>={items:T[];nextOffset:number|null;total:number;revision?:string};
function query<T>(projectId:string,view:string,args:Args={}){
 return window.architect.call<Page<T>&Args>("project.query",{projectId,view,budgetBytes:32768,...args});
}
async function all<T>(projectId:string,view:string,args:Args={}){
 let offset:number|null=0,revision:string|undefined;
 const items:T[]=[];
 do{
  const result:Page<T>=await query(projectId,view,{...args,offset,limit:100});
  if(offset&&revision!==result.revision)throw Error("Data changed. Refresh this view.");
  revision=result.revision;items.push(...result.items);offset=result.nextOffset;
 }while(offset!=null);
 return items;
}
export function ProfileEditor({projectId,active,version,busy,edit,templates,initial}:{active:Target;initial?:string;templates:Template[]}&Shared){
 const [profile,select]=useState(initial??active.profiles?.[0]??"requirement");
 const [saved,setSaved]=useState<Profile>(),[loaded,setLoaded]=useState(false),[error,setError]=useState("");
 const [fields,setFields]=useState<Values>({}),[rows,setRows]=useState<Values[]>([]);
 const [propose,setPropose]=useState(false),[name,setName]=useState(""),[remove,setRemove]=useState(false);
 const schema=templates.find(t=>t.key===profile);
 const {id,domain}=active;
 useEffect(()=>{
  let live=true;setLoaded(false);setError("");setRemove(false);setPropose(false);setName("");
  void query<Profile>(projectId,"specs",{profile,id,domain,detail:true}).then(res=>{
   if(!live)return;
   const current=res.items[0];
   const {rows=[],...values}=current?.data??{};
   setSaved(current);setFields(values);setRows(rows);setLoaded(true);
  }).catch(e=>{if(live)setError(String(e));});
  return()=>{live=false;};
 },[projectId,profile,id,domain,version]);
 function input(key:string,values:Values,update:(value:Values)=>void){
  const change=(value:string)=>{const copy={...values};if(value.trim())copy[key]=value;else delete copy[key];update(copy);};
  const value=String(values[key]??"");
  return <FieldLabel className="edit-label" key={key}>{title(key)}
   {profile==="test"&&key==="result"?<FieldSelect value={value} onChange={e=>change(e.target.value)}><FieldOption value="">Choose result</FieldOption>{["Pass","Fail","Inconclusive"].map(s=><FieldOption key={s}>{s}</FieldOption>)}</FieldSelect>:
   ["steps","rationale","acceptance","mitigation","definition","rollback","constraints","expected","actual","migration"].includes(key)?<FieldTextArea rows={2} value={value} onChange={e=>change(e.target.value)}/>:<FieldInput value={value} onChange={e=>change(e.target.value)}/>}
  </FieldLabel>;
 }
 const op=(data:unknown)=>({op:"classify",id,domain,revision:saved?.revision??active.classificationRevision,specs:{[profile]:data}});
 const save=()=>{
  const change=op({...fields,...(rows.length?{rows}:{})});
  void edit(propose?[{op:"proposal.save",id:uid(),name,operations:[change]}]:[change]);
 };
 function move(i:number,by:number){const copy=[...rows];copy.splice(i+by,0,...copy.splice(i,1));setRows(copy);}
 return <AccordionSection defaultOpen={!!initial} label={"Engineering"+(active.profiles?.length?" · "+active.profiles.length:"")}>
  <Layout className="engineering-stack">
   <FieldSelect aria-label="Engineering profile" value={profile} onChange={e=>select(e.target.value)}>
    {templates.map(t=><FieldOption key={t.key} value={t.key}>{t.title}{active.profiles?.includes(t.key)?" · saved":""}</FieldOption>)}
   </FieldSelect>
   {error&&<Text role="alert" className="task-warning">{error}</Text>}
   {schema&&loaded&&<>
    <Text className="muted">{schema.help}</Text>
    <Layout className="explorer-fields">{schema.fields.map(k=>input(k,fields,setFields))}</Layout>
    {rows.map((row,i)=><Layout className="engineering-step" key={i}>
     <CollectionHeader label={String(i+1)+(row.from||row.to?" · "+(row.from||"…")+" → "+(row.to||"…"):"")}>
      <Button size="small" disabled={!i} onClick={()=>move(i,-1)}>Up</Button>
      <Button size="small" disabled={i===rows.length-1} onClick={()=>move(i,1)}>Down</Button>
      <Button size="small" onClick={()=>setRows(rows.filter((_,idx)=>idx!==i))}>Remove row</Button>
     </CollectionHeader>
     <Layout className="explorer-fields">{schema.columns.map(k=>input(k,row,v=>setRows(rows.map((old,j)=>j===i?v:old))))}</Layout>
    </Layout>)}
    {schema.columns.length>0&&<Button size="small" disabled={rows.length>=100} onClick={()=>setRows([...rows,{}])}>Add row</Button>}
    <Checkbox label="Save as proposal" checked={propose} onChange={setPropose}/>
    {propose&&<FieldInput aria-label="Proposal name" placeholder="Proposal name" value={name} onChange={e=>setName(e.target.value)}/>}
    <Layout className="context-tools">
     <Button disabled={busy||(!rows.length&&!Object.keys(fields).length)||(propose&&!name.trim())} onClick={save}>{propose?"Create proposal":"Save profile"}</Button>
     {saved&&<Button disabled={busy} onClick={()=>remove?void edit([op(null)]):setRemove(true)}>{remove?"Confirm removal":"Remove profile"}</Button>}
     {remove&&<Button onClick={()=>setRemove(false)}>Cancel</Button>}
    </Layout>
   </>}
  </Layout>
 </AccordionSection>;
}
export function useTemplates(projectId:string,onError:(v:string)=>void){
 const [templates,set]=useState<Template[]>([]);
 useEffect(()=>{let live=true;void all<Template>(projectId,"templates").then(t=>{if(live)set(t);}).catch(e=>{if(live)onError(String(e));});return()=>{live=false;};},[projectId]);
 return templates;
}

type ReportData=Page<Args>&Args;
const format=(v:unknown):string=>v==null?"":typeof v==="object"?Object.entries(v).map(([k,x])=>title(k)+" "+format(x)).join(" · "):String(v);
const summary=(data:Args,keys:string[])=>keys.filter(k=>data[k]!=null&&data[k]!=="").map(k=>title(k)+" "+format(data[k])).join(" · ");
export function EngineeringReport({projectId,view,active,version,openNode,templates,...shared}:Shared&{view:View;active?:Target;openNode:(k:string,profile?:string)=>void;templates:Template[]}){
 const [find,setFind]=useState(""),[profile,setProfile]=useState(""),[budget,setBudget]=useState("1536");
 const [data,setData]=useState<ReportData>(),[error,setError]=useState(""),[offset,setOffset]=useState(0),[history,setHistory]=useState<number[]>([]);
 const handoff=view==="handoff",pack=view==="pack",searchable=["specs","inventory","drift"].includes(view);
 const reset=()=>{setHistory([]);setOffset(0);};
 useEffect(()=>{
  if(view==="versions")return;
  let live=true;setError("");setData(undefined);
  const timer=setTimeout(()=>{
   const args:Args={offset,limit:30,query:find||undefined,profile:profile||undefined};
   if(pack||handoff){
    if((pack&&!find)||handoff&&active?.domain==="work"){args.domain=active?.domain;args.id=active?.id;}
    args.tokenBudget=Number(budget);
   }
   if(view==="trace")args.detail=true;
   void query<Args>(projectId,view,args).then(page=>{if(live)setData(page);}).catch(e=>{if(live)setError(String(e));});
  },find?220:0);
  return()=>{live=false;clearTimeout(timer);};
 },[view,projectId,find,profile,version,offset,budget,active?.id]);
 if(view==="versions")return <VersionPanel busy={shared.busy} edit={shared.edit} projectId={projectId} version={version}/>;
 return <Layout className="engineering-stack">
  {(searchable||pack)&&<FieldInput type="search" aria-label="Filter report" placeholder={pack?active?.title||"Search for a starting item":"Filter results"} value={find} onChange={e=>{reset();setFind(e.target.value);}}/>}
  {view==="specs"&&<FieldSelect aria-label="Profile filter" value={profile} onChange={e=>{reset();setProfile(e.target.value);}}><FieldOption value="">All profiles</FieldOption>{templates.map(t=><FieldOption key={t.key} value={t.key}>{t.title}</FieldOption>)}</FieldSelect>}
  {(pack||handoff)&&<FieldSelect aria-label="Estimated context budget" value={budget} onChange={e=>{reset();setBudget(e.target.value);}}>{["768","1536","4096","8192"].map(n=><FieldOption key={n} value={n}>{n} tokens · estimate</FieldOption>)}</FieldSelect>}
  {handoff&&<Text className="muted">{active?.domain==="work"?active.title:"Next available task"}</Text>}
  {error&&<Text role="alert" className="task-warning">{error}</Text>}
  {data&&<>
   <Text className="muted">{summary(data,["requirements","verified","findings","generation","total","removedOrUnavailable"])}</Text>
   {data.partial===true&&<Text className="task-warning">Partial index. Some files could not be inspected.</Text>}
   {typeof data.scope==="string"&&<Text className="muted">{data.scope}</Text>}
   {view==="health"&&<Text>Use Check model to inspect individual findings.</Text>}
   {handoff&&<Text>{summary((data.plan||data) as Args,["goal","scopeState","completion","next","kind"])}</Text>}
   {view==="trace"&&!!data.items?.length&&<Layout className="engineering-matrix">
    <EditableGrid aria-label="Requirements traceability">
     <GridHead><GridRow>{["Requirement","Design","Tasks","Tests","Evidence","Verified"].map(h=><GridHeader key={h}>{h}</GridHeader>)}</GridRow></GridHead>
     <GridBody>{data.items.map((row,i)=>{
      const counts=(row.counts||{}) as Record<string,number>;
      const node=row.domain+":"+row.id;
      const links=Object.entries(row.links||{});
      return <GridRow key={i}>
       <GridCell>
        <ListRow label={String(row.title)} onClick={()=>openNode(node)}/>
        {links.length>0&&<AccordionSection label="Links">
         {links.map(([kind,keys])=>(keys as string[]).map(k=><ListRow key={kind+k} label={String((row.titles as Record<string,string>)?.[k]||k)} detail={title(kind)} onClick={()=>openNode(k)}/>))}
         {!!row.moreLinks&&<Text className="muted">First 12 items in each group</Text>}
        </AccordionSection>}
       </GridCell>
       <GridCell>{(counts.entity||0)+(counts.contract||0)+(counts.decision||0)}</GridCell>
       <GridCell>{counts.work||0}</GridCell>
       <GridCell>{format(row.tests)||"0"}</GridCell>
       <GridCell>{counts.evidence||0}</GridCell>
       <GridCell>{row.truncated?"Partial":row.criteria?String(row.covered)+" / "+row.criteria:"No criteria"}</GridCell>
      </GridRow>;
     })}</GridBody>
    </EditableGrid>
   </Layout>}
   {view!=="trace"&&data.items?.map((row,i)=>{
    const node=typeof row.node==="string"?row.node:row.domain&&row.id?row.domain+":"+row.id:undefined;
    const name=String(row.title||row.view||title(String(row.type)));
    const detail=summary(row,["profile","score","lastResult","overLimit","type","reason","path","version","license","declaredVersion","declaredLicense","different","licenseMismatch","requests","estimatedTokens","elapsedMs","paged","reused","count","criteria","covered","verified","counts","tests","truncated","moreLinks","kind","status","summary","lastResultId","blocker","engineering"]);
    return <Layout key={i} className="engineering-result">
     <ListRow label={name} onClick={node?()=>openNode(node,typeof row.profile==="string"?row.profile:undefined):undefined} detail={detail}/>
    </Layout>;
   })}
   {data.total===0&&<Text className="muted">No results in the current scope.</Text>}
   <Layout className="context-tools">
    {!!history.length&&<Button size="small" onClick={()=>{setOffset(history[history.length-1]);setHistory(history.slice(0,-1));}}>Previous</Button>}
    {data.nextOffset!=null&&<Button size="small" onClick={()=>{setHistory([...history,offset]);setOffset(data.nextOffset!);}}>Next</Button>}
   </Layout>
  </>}
 </Layout>;
}

function VersionPanel({projectId,version,busy,edit}:Shared){
 const [entries,setEntries]=useState<Version[]>([]),[selected,select]=useState(""),[against,setAgainst]=useState("");
 const [name,setName]=useState(""),[draft,setDraft]=useState(""),[error,setError]=useState(""),[status,setStatus]=useState("");
 const [changes,setChanges]=useState<Change[]>([]),[indices,check]=useState<number[]>([]);
 const [diff,setDiff]=useState<ReportData>(),[health,setHealth]=useState<ReportData>(),[offset,setOffset]=useState(0);
 const [confirm,setConfirm]=useState(""),[working,setWorking]=useState(false);
 const current=entries.find(x=>x.id===selected),proposal=current?.kind==="proposal";
 useEffect(()=>{
  let live=true;
  void all<Version>(projectId,"versions").then(v=>{if(live)setEntries(v);}).catch(e=>{if(live)setError(String(e));});
  return()=>{live=false;};
 },[projectId,version]);
 useEffect(()=>{
  let live=true;
  setDiff(undefined);setError("");setHealth(undefined);setConfirm("");
  if(current){
   const params=proposal?{branchId:selected}:{versionId:selected,against:against||undefined};
   void query<Args>(projectId,"compare",{...params,offset,limit:30}).then(v=>{if(live)setDiff(v);}).catch(e=>{if(live)setError(String(e));});
   if(proposal)void query<Args>(projectId,"health",{branchId:selected}).then(v=>{if(live)setHealth(v);}).catch(e=>{if(live)setError(String(e));});
  }
  return()=>{live=false;};
 },[current,against,offset,projectId]);
 useEffect(()=>{
  let live=true;check([]);setChanges([]);
  if(proposal)void all<Change>(projectId,"proposal",{versionId:selected,detail:true}).then(v=>{if(!live)return;
   let buffer="";
   const decoded:Change[]=[];
   for(const item of v){
    if(item.fragment===undefined){decoded.push(item);continue;}
    buffer+=item.fragment;
    if(item.last){decoded.push({...item,operation:JSON.parse(buffer)});buffer="";}
   }
   setChanges(decoded);}).catch(e=>{if(live)setError(String(e));});
  return()=>{live=false;};
 },[current,projectId]);
 const choose=(id:string)=>{select(id);setOffset(0);setAgainst("");setStatus("");setConfirm("");};
 async function save(kind:"baseline"|"proposal",replace=false){
  try{
   const id=replace?selected:uid();
   const operations=kind==="proposal"?JSON.parse(draft):undefined;
   if(await edit([{op:kind==="baseline"?"baseline.create":"proposal.save",id,name,operations,revision:replace?current?.revision:undefined}])){
    choose(id);setName("");setDraft("");setStatus("Saved");
   }
  }catch(e){setError(String(e));}
 }
 async function apply(merge:boolean){
  if(!current)return;
  const op=merge?"proposal.merge":proposal?"proposal.discard":"baseline.remove";
  if(confirm!==op){setConfirm(op);return;}
  if(await edit([{op,id:selected,revision:current.revision,indices:merge?indices:undefined}])){
   choose(merge&&indices.length<changes.length?selected:"");setStatus(merge?"Selected changes applied":"Removed");
  }
 }
 async function download(){
  setWorking(true);
  try{const r=await window.architect.exportPortableProject(projectId,selected);if(r.exported)setStatus("Portable project exported");}
  catch(e){setError(String(e));}finally{setWorking(false);}
 }
 return <Layout className="engineering-stack">
  <AccordionSection label="New baseline or proposal">
   <Layout className="engineering-stack">
    <FieldInput aria-label="Version name" placeholder="Version name" value={name} onChange={e=>setName(e.target.value)}/>
    <Text className="muted">A baseline includes private project content and Lab images. Keep the portable file private.</Text>
    <Button size="small" disabled={busy||!name.trim()} onClick={()=>void save("baseline")}>Capture baseline</Button>
    <AccordionSection label="Proposed changes">
     <Layout className="engineering-stack">
      <Text className="muted">Use a JSON array of project_edit operations. Review the simulation before applying changes.</Text>
      <FieldTextArea aria-label="Proposed operations" placeholder="[]" rows={6} value={draft} onChange={e=>setDraft(e.target.value)}/>
      <Layout className="context-tools">
       <Button size="small" disabled={busy||!name.trim()||!draft.trim()} onClick={()=>void save("proposal")}>Save proposal</Button>
       {proposal&&changes.length>0&&<Button size="small" onClick={()=>{setName(current.name);setDraft(JSON.stringify(changes.map(c=>c.operation),null,2));}}>Load selected</Button>}
       {proposal&&current.editable&&<Button size="small" disabled={busy||!name.trim()||!draft.trim()} onClick={()=>void save("proposal",true)}>Update selected</Button>}
      </Layout>
     </Layout>
    </AccordionSection>
   </Layout>
  </AccordionSection>
  {status&&<Text role="status">{status}</Text>}
  <FieldSelect aria-label="Saved version" value={selected} onChange={e=>choose(e.target.value)}>
   <FieldOption value="">Choose a version</FieldOption>
   {entries.map(v=><FieldOption key={v.id} value={v.id}>{v.name} · {v.kind} · r{v.revision}</FieldOption>)}
  </FieldSelect>
  {error&&<Text role="alert" className="task-warning">{error}</Text>}
  {current&&<>
   {!proposal&&<>
    <FieldLabel className="edit-label">Compare with<FieldSelect value={against} onChange={e=>{setOffset(0);setAgainst(e.target.value);}}>
     <FieldOption value="">Current project</FieldOption>
     {entries.filter(x=>x.kind==="baseline"&&x.id!==selected).map(x=><FieldOption key={x.id} value={x.id}>{x.name}</FieldOption>)}
    </FieldSelect></FieldLabel>
    {current.bytes&&<Button size="small" disabled={working||busy} onClick={()=>void download()}>Export portable snapshot · includes private content</Button>}
   </>}
   {health&&<Text>Projected health · {summary(health,["requirements","verified","findings"])}</Text>}
   {diff&&<AccordionSection key={selected+against} label={"Changed items · "+diff.total} defaultOpen={!!diff.total}>
    {diff.items.map((row,i)=><ListRow key={i} label={String(row.title||row.key)} detail={String(row.action)+" · "+row.key}/>)}
    {offset>0&&<Button onClick={()=>setOffset(0)}>First page</Button>}
    {diff.nextOffset!=null&&<Button onClick={()=>setOffset(diff.nextOffset!)}>Next page</Button>}
   </AccordionSection>}
   {proposal&&changes.map(c=><Layout key={c.index} className="engineering-step">
    <Checkbox label={c.op+" · "+(c.title||c.id||"Plan")} checked={indices.includes(c.index)} onChange={v=>{check(v?[...indices,c.index]:indices.filter(i=>i!==c.index));setConfirm("");}}/>
    <AccordionSection label="Review operation"><FieldTextArea aria-label="Proposal details" readOnly rows={5} value={JSON.stringify(c.operation,null,2)}/></AccordionSection>
   </Layout>)}
   <Layout className="context-tools">
    {proposal&&<Button disabled={busy||!indices.length||!diff} onClick={()=>void apply(true)}>{confirm==="proposal.merge"?"Confirm changes":"Apply selected · "+indices.length}</Button>}
    <Button disabled={busy||working} onClick={()=>void apply(false)}>{confirm&&confirm!=="proposal.merge"?"Confirm removal":proposal?"Discard proposal":"Delete baseline"}</Button>
    {confirm&&<Button onClick={()=>setConfirm("")}>Cancel</Button>}
   </Layout>
  </>}
 </Layout>;
}
