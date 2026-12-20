import {Foundations} from "./foundations.js";
import {LabRuntime,LabLibrary,useLabIndex,MasterDetail,workspaceIndexRailScope} from "./ui/index.js";
import { StudioPlayer,studioFrames,exportCompositionSource,catalogueComposition,renderComposition,linkCompositionSource,NativeComponentPreview,hasNativeSpecimen,StudioWindow,type CatalogueCompositionData,type StudioDocument,type ArchitectShellChrome, ArchitectureGraph, MarkdownView, PrototypeImage, SelectableCard, type GraphViewBookmark, type MapNode, type MapEdge, type MapPosition, ModalWindow, ButtonGroup, RecordTitleInput, Icon, Layout, Text, FieldGroup, FieldLabel, FieldInput, FieldSelect, FieldOption, FieldTextArea, Button, ListRow, WorkspacePage, GraphNodeCard, EmptyState, AccordionSection, CollectionHeader, WorkspaceEmpty, RecordToolbar, RecordBody, ActionMenu } from "./ui/index.js";
import {useEffect,useMemo,useRef,useState} from "react";
import {orderMap,projectGraph,expandGroupMove} from "./architecture-map-model";
import {DesignViewer,UiDesignEditor,UiPrototypePreview,UiVisualView,defaultUiView,type UiDesign,uiTypes,newUiDesign} from "./ui-design";

type ModelField={id:string;name:string;type:string;required:boolean;description:string};
type Operation={id:string;name:string;protocol:string;input:string;output:string;errors:string};
type ModelState={id:string;name:string;description:string};
type Transition={id:string;from:string;to:string;trigger:string;guard:string};
type Model={fields?:ModelField[];operations?:Operation[];states?:ModelState[];initialState?:string|null;transitions?:Transition[];version?:string;role?:string;tokens?:string;usage?:string;ui?:UiDesign};
type Cardinality={from:string;to:string};
type Entity={id:string;projectId:string;name:string;kind:string;status:string;description:string;model?:Model;uiSubtype?:string;uiKey?:string;uiSourceComponent?:boolean;usageMatches?:{directive:string;context:string}[];revision:string|null;archived:boolean;updatedAt?:string};
type Source={path:string;hash:string;startByte:number;endByte:number;firstLine:number;symbol?:string|null;symbolKind?:string|null;rootRevision:string};
type ExternalKind="document"|"section"|"work";
type TargetKind="entity"|"note"|"source"|ExternalKind;
type Edge={id:string;projectId:string;fromId:string;relation:string;targetKind:TargetKind;targetId:string|null;source:Source|null;rationale:string;revision:string;archived:boolean;cardinality?:Cardinality|null;attachmentChanged?:boolean;from:{id:string;name:string;kind?:string;archived:boolean};target?:{id:string;name:string;kind:string;archived:boolean;documentId?:string}};
type Page<T>={items:T[];nextOffset:number|null};
type Candidate={id:string;name:string;detail:string;source?:{path:string;hash:string;generation:string;startByte?:number;endByte?:number}};
type Inspection={state:string;source:Source;text?:string;firstLine?:number;nextOffset?:number|null};
const api=window.architect;
const types=["Component","Interface","Contract","Data entity","State machine","Event","Technology","UI pattern"],states=["Planned","Implemented","Retired"];
const relations={entity:["contains","depends-on","implements","exposes","uses","relates-to","produces","consumes","applies-to","alternative-to","derived-from","illustrates","supersedes","conforms-to"],note:["documents","justified-by","requires","relates-to"],source:["evidence"],document:["documents","specifies","relates-to"],section:["documents","specifies","relates-to"],work:["implements","requires","relates-to"]};
const err=(e:unknown)=>{
 const message=e instanceof Error?e.message:String(e);
 const prefix="Error invoking remote method 'architect:call': Error: ";
 return message.startsWith(prefix)?message.slice(prefix.length):message;
};
const fresh=(p:string):Entity=>({id:crypto.randomUUID(),projectId:p,name:"",kind:"Component",status:"Planned",description:"",revision:null,archived:false});

function ArchitectureModel({projectId,kind,model,onChange,disabled=false}:{projectId:string;kind:string;model:Model;onChange:(m:Model)=>void;disabled?:boolean}){
 const set=(patch:Partial<Model>)=>onChange({...model,...patch});
 const fields=model.fields||[],ops=model.operations||[],states=model.states||[],transitions=model.transitions||[];
 const replace=<T extends {id:string},>(items:T[],id:string,patch:Partial<T>)=>items.map(v=>v.id===id?{...v,...patch}:v);
 if(kind==="Component")return null;
 return <FieldGroup disabled={disabled} className="arch-block">
 {(kind==="Data entity"||kind==="Event")&&<><Layout className="context-tools"><Text as="h2">{kind==="Event"?"Payload fields":"Data fields"}</Text><Button icon="add" disabled={fields.length>=64} onClick={()=>set({fields:[...fields,{id:crypto.randomUUID(),name:"",type:"",required:false,description:""}]})}>Add field</Button></Layout>
 {fields.map(f=><Layout className="arch-edge" key={f.id}><Layout><Layout className="arch-fields"><FieldLabel className="edit-label">Name<FieldInput aria-label="Field name" value={f.name} maxLength={128} onChange={e=>set({fields:replace(fields,f.id,{name:e.target.value})})}/></FieldLabel><FieldLabel className="edit-label">Type<FieldInput aria-label="Field type" value={f.type} maxLength={256} onChange={e=>set({fields:replace(fields,f.id,{type:e.target.value})})}/></FieldLabel></Layout>
 <FieldLabel><FieldInput type="checkbox" checked={f.required} onChange={e=>set({fields:replace(fields,f.id,{required:e.target.checked})})}/> Required</FieldLabel><FieldLabel className="edit-label">Description<FieldTextArea value={f.description} maxLength={1024} onChange={e=>set({fields:replace(fields,f.id,{description:e.target.value})})}/></FieldLabel></Layout><Button icon="remove" onClick={()=>set({fields:fields.filter(x=>x.id!==f.id)})}>Remove field</Button></Layout>)}</>}
 {(kind==="Interface"||kind==="Contract")&&<><Layout className="context-tools"><Text as="h2">Operations</Text><Button icon="add" disabled={ops.length>=32} onClick={()=>set({operations:[...ops,{id:crypto.randomUUID(),name:"",protocol:"",input:"",output:"",errors:""}]})}>Add operation</Button></Layout>{ops.map(o=><Layout className="arch-edge" key={o.id}><Layout><Layout className="arch-fields"><FieldLabel className="edit-label">Operation<FieldInput aria-label="Operation name" maxLength={128} value={o.name} onChange={e=>set({operations:replace(ops,o.id,{name:e.target.value})})}/></FieldLabel><FieldLabel className="edit-label">Protocol / method<FieldInput maxLength={1024} value={o.protocol} onChange={e=>set({operations:replace(ops,o.id,{protocol:e.target.value})})}/></FieldLabel></Layout>{(["input","output","errors"] as const).map(k=><FieldLabel className="edit-label" key={k}>{k}<FieldTextArea value={o[k]} maxLength={1024} onChange={e=>set({operations:replace(ops,o.id,{[k]:e.target.value})})}/></FieldLabel>)}</Layout><Button icon="remove" onClick={()=>set({operations:ops.filter(x=>x.id!==o.id)})}>Remove operation</Button></Layout>)}</>}
 {kind==="State machine"&&<><Layout className="context-tools"><Text as="h2">States</Text><Button icon="add" disabled={states.length>=32} onClick={()=>{const s={id:crypto.randomUUID(),name:"",description:""};set({states:[...states,s],initialState:model.initialState||s.id});}}>Add state</Button></Layout>{states.map(s=><Layout key={s.id} className="arch-edge"><Layout><FieldLabel className="edit-label">State<FieldInput aria-label="State name" value={s.name} maxLength={128} onChange={e=>set({states:replace(states,s.id,{name:e.target.value})})}/></FieldLabel><FieldLabel className="edit-label">Description<FieldTextArea value={s.description} maxLength={1024} onChange={e=>set({states:replace(states,s.id,{description:e.target.value})})}/></FieldLabel></Layout><Button icon="remove" onClick={()=>{const remaining=states.filter(x=>x.id!==s.id);set({states:remaining,initialState:model.initialState===s.id?remaining[0]?.id||null:model.initialState,transitions:transitions.filter(t=>t.from!==s.id&&t.to!==s.id)});}}>Remove state</Button></Layout>)}
 {states.length>0&&<FieldLabel className="edit-label">Initial state<FieldSelect aria-label="Initial state" value={model.initialState||""} onChange={e=>set({initialState:e.target.value})}>{states.map((s,i)=><FieldOption key={s.id} value={s.id}>{s.name||"State "+(i+1)}</FieldOption>)}</FieldSelect></FieldLabel>}
 <Layout className="context-tools"><Text as="h2">Transitions</Text><Button icon="add" disabled={!states.length||transitions.length>=64} onClick={()=>set({transitions:[...transitions,{id:crypto.randomUUID(),from:states[0].id,to:states[states.length-1].id,trigger:"",guard:""}]})}>Add transition</Button></Layout>
 {transitions.map(t=><Layout className="arch-edge" key={t.id}><Layout><Layout className="arch-fields">{(["from","to"] as const).map(k=><FieldLabel key={k} className="edit-label">{k}<FieldSelect aria-label={"Transition "+k} value={t[k]} onChange={e=>set({transitions:replace(transitions,t.id,{[k]:e.target.value})})}>{states.map((s,i)=><FieldOption key={s.id} value={s.id}>{s.name||"State "+(i+1)}</FieldOption>)}</FieldSelect></FieldLabel>)}</Layout><FieldLabel className="edit-label">Trigger<FieldInput aria-label="Transition trigger" value={t.trigger} maxLength={128} onChange={e=>set({transitions:replace(transitions,t.id,{trigger:e.target.value})})}/></FieldLabel><FieldLabel className="edit-label">Guard<FieldTextArea value={t.guard} maxLength={1024} onChange={e=>set({transitions:replace(transitions,t.id,{guard:e.target.value})})}/></FieldLabel></Layout><Button icon="remove" onClick={()=>set({transitions:transitions.filter(x=>x.id!==t.id)})}>Remove transition</Button></Layout>)}</>}
 {kind==="Technology"&&<><Text as="h2">Technology details</Text><FieldLabel className="edit-label">Version<FieldInput value={model.version||""} maxLength={128} onChange={e=>set({version:e.target.value})}/></FieldLabel><FieldLabel className="edit-label">Role<FieldTextArea value={model.role||""} maxLength={1024} onChange={e=>set({role:e.target.value})}/></FieldLabel></>}
 {kind==="UI pattern"&&<><Text as="h2">Lab design</Text><UiDesignEditor projectId={projectId} value={model.ui} onChange={ui=>set({ui})}/><FieldLabel className="edit-label">Design tokens<FieldTextArea value={model.tokens||""} maxLength={2048} onChange={e=>set({tokens:e.target.value})}/></FieldLabel><FieldLabel className="edit-label">Usage<FieldTextArea value={model.usage||""} maxLength={2048} onChange={e=>set({usage:e.target.value})}/></FieldLabel></>}
 </FieldGroup>
}
function CardinalityFields({value,onChange}:{value:Cardinality|null;onChange:(v:Cardinality|null)=>void}){
 return <Layout className="arch-fields"><FieldLabel><FieldInput type="checkbox" checked={value!==null} onChange={e=>onChange(e.target.checked?{from:"1",to:"0..*"}:null)}/> Specify cardinality</FieldLabel>{value&&(["from","to"] as const).map(k=><FieldLabel key={k} className="edit-label">{k==="from"?"Source end":"Target end"}<FieldSelect aria-label={"Cardinality "+k} value={value[k]} onChange={e=>onChange({...value,[k]:e.target.value})}>{["0..1","1","0..*","1..*"].map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect></FieldLabel>)}</Layout>
}
function RelationshipForm({projectId,entity,onSaved,onCancel,onBusy}:{projectId:string;entity:Entity;onSaved:()=>void;onCancel:()=>void;onBusy:(busy:boolean)=>void}){
 const [kind,setKind]=useState<TargetKind>("entity"),[sourceMode,setSourceMode]=useState<"files"|"symbols">("symbols"),[relation,setRelation]=useState("depends-on");
 const [query,setQuery]=useState(""),[items,setItems]=useState<Candidate[]>([]),[more,setMore]=useState<number|null>(null),[chosen,setChosen]=useState<Candidate|null>(null),[rationale,setRationale]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [cardinality,setCardinality]=useState<Cardinality|null>(null);
 const ticket=useRef(0),edgeId=useRef(crypto.randomUUID()),generationRef=useRef<string|null>(null);
 async function search(offset=0){
   const t=++ticket.current;setError("");
   try{
    let next:Candidate[]=[],nextOffset:number|null=null;
    if(kind==="entity"){
      const r=await api.call<Page<Entity>>("architecture.list",{projectId,query,limit:20,offset});
      next=r.items.filter(v=>v.id!==entity.id).map(v=>({id:v.id,name:v.name,detail:v.kind+" · "+v.status}));nextOffset=r.nextOffset;
    }else if(kind==="note"){
      const r=await api.call<Page<{id:string;title:string;kind:string;revision:string}>>("note.list",{projectId,query,limit:20,offset});
      next=r.items.map(v=>({id:v.id,name:v.title,detail:v.kind+" · r"+v.revision}));nextOffset=r.nextOffset;
    }else if(kind==="document"||kind==="section"||kind==="work"){
      const r=await api.call<Page<Candidate>>("architecture.target.search",{projectId,query,targetKind:kind,limit:20,offset});next=r.items;nextOffset=r.nextOffset;
    }else{
      const status=await api.call<{generation:string|null;hasSnapshot:boolean}>("repository.status",{projectId});
      if(!status.hasSnapshot||!status.generation)throw Error("Scan the repository first.");
      const generation=status.generation;
      if(offset&&generationRef.current!==generation)throw Error("Repository snapshot changed; search again.");generationRef.current=generation;
      if(sourceMode==="files"){
        const r=await api.call<Page<{path:string;hash:string|null;kind:string}>>("repository.list",{projectId,query,limit:20,offset,generation});
        next=r.items.filter(v=>v.kind==="text"&&v.hash!==null).map(v=>({id:v.path,name:v.path,detail:"Indexed text file",source:{path:v.path,hash:v.hash!,generation}}));nextOffset=r.nextOffset;
      }else{
        const r=await api.call<Page<{path:string;hash:string;name:string;kind:string;range:{line:number};declarationRange:{startByte:number;endByte:number}}>>("repository.semantic.search",{projectId,query,kind:"symbols",limit:20,offset,generation});
        next=r.items.map(v=>({id:v.path+":"+v.declarationRange.startByte,name:v.name,detail:v.kind+" · "+v.path+":"+v.range.line,source:{path:v.path,hash:v.hash,generation,startByte:v.declarationRange.startByte,endByte:v.declarationRange.endByte}}));nextOffset=r.nextOffset;
      }
    }
    if(t===ticket.current){setItems(v=>offset?[...v,...next]:next);setMore(nextOffset);}
   }catch(e){if(t===ticket.current)setError(err(e));}
 }
 useEffect(()=>{setItems([]);setMore(null);setChosen(null);generationRef.current=null;const timer=setTimeout(()=>void search(),180);return()=>{clearTimeout(timer);ticket.current++;};},[kind,sourceMode,query]);
 async function save(){
   if(!chosen||busy)return;setBusy(true);onBusy(true);setError("");
   try{await api.call("architecture.edge.create",{projectId,id:edgeId.current,fromId:entity.id,targetKind:kind,relation,rationale,cardinality:kind==="entity"&&relation==="relates-to"&&entity.kind==="Data entity"&&chosen.detail.startsWith("Data entity ·")?cardinality:null,...(kind==="source"?{source:chosen.source}:{targetId:chosen.id})});onSaved();}
   catch(e){setError(err(e));}finally{setBusy(false);onBusy(false);}
 }
 return <Layout className="arch-block"><Text as="h2">New relationship</Text><FieldGroup disabled={busy}>
 <Layout className="arch-fields"><FieldLabel className="edit-label">Target<FieldSelect aria-label="Relationship target type" value={kind} onChange={e=>{const k=e.target.value as typeof kind;setKind(k);setRelation(relations[k][0]);setCardinality(null);}}><FieldOption value="entity">Architecture</FieldOption><FieldOption value="note">Knowledge</FieldOption><FieldOption value="document">Document</FieldOption><FieldOption value="section">Document section</FieldOption><FieldOption value="work">Work item</FieldOption><FieldOption value="source">Indexed source</FieldOption></FieldSelect></FieldLabel>
 <FieldLabel className="edit-label">Relationship<FieldSelect aria-label="Relationship type" value={relation} onChange={e=>{setRelation(e.target.value);setCardinality(null);}}>{relations[kind].map(r=><FieldOption key={r}>{r}</FieldOption>)}</FieldSelect></FieldLabel></Layout>
 {kind==="source"&&<FieldLabel className="edit-label">Source type<FieldSelect aria-label="Source type" value={sourceMode} onChange={e=>setSourceMode(e.target.value as typeof sourceMode)}><FieldOption value="symbols">Symbols</FieldOption><FieldOption value="files">Files</FieldOption></FieldSelect></FieldLabel>}
 <FieldLabel className="edit-label">Find target<FieldInput aria-label="Find relationship target" value={query} onChange={e=>setQuery(e.target.value)}/></FieldLabel>
 <Layout className="arch-picker">{items.map(v=><ListRow key={v.id} selected={chosen?.id===v.id} onClick={()=>{setChosen(v);setCardinality(null);}}><Text as="strong">{v.name}</Text><Text as="small">{v.detail}</Text></ListRow>)}{more!==null&&<Button icon="down" onClick={()=>search(more)}>More targets</Button>}{!items.length&&<Text as="p" className="muted">No matching targets.</Text>}</Layout>
 {kind==="entity"&&relation==="relates-to"&&entity.kind==="Data entity"&&chosen?.detail.startsWith("Data entity ·")&&<CardinalityFields value={cardinality} onChange={setCardinality}/>}
 <FieldLabel className="edit-label">Rationale<FieldTextArea aria-label="Relationship rationale" value={rationale} onChange={e=>setRationale(e.target.value)} maxLength={2048}/></FieldLabel>
 <Layout className="context-tools"><Button icon="close" onClick={()=>{if((!chosen&&!rationale)||confirm("Discard unsaved relationship?"))onCancel();}}>Cancel relationship</Button><Button icon="save" variant="primary" disabled={!chosen||busy} onClick={save}>Save relationship</Button></Layout></FieldGroup>
 {error&&<Text as="p" role="alert">{error}</Text>}</Layout>
}


type MapPage={projectId:string;revision:string;layoutRevision:string;nodes:MapNode[];edges:MapEdge[];nodeCount:number;edgeCount:number;nextOffset:number|null};
type MapData={nodes:MapNode[];edges:MapEdge[];layoutRevision:string};
type LayoutChange={id:string;x?:number|null;y?:number|null;collapsed?:boolean};
type MapNodeDraft={id:string;name:string;kind:string;status:string;x:number;y:number};
type MapLinkDraft={id:string;revision?:string;fromId:string;targetId:string;relation:string;rationale:string;cardinality:Cardinality|null};
type MapViewMemory={camera:{current:GraphViewBookmark|null};selection:string[];edge:string|null;focus:boolean;expanded:ReadonlySet<string>;showAll:boolean};
function ArchitectureMapView({memory,projectId,query,onQuery,railHidden,editing,onOpen,onBusy,onChanged}:{memory:MapViewMemory;projectId:string;query:string;onQuery:(q:string)=>void;railHidden:boolean;editing:boolean;onOpen:(id:string)=>void;onBusy:(busy:boolean)=>void;onChanged:()=>void}){
 const [data,setData]=useState<MapData|null>(null),[error,setError]=useState(""),[loadError,setLoadError]=useState(""),[loading,setLoading]=useState(true),[reload,setReload]=useState(0);
 const [selectedIds,setSelectedIds]=useState<string[]>(()=>memory.selection),[selectedEdge,setSelectedEdge]=useState<string|null>(()=>memory.edge),[kind,setKind]=useState(""),[relation,setRelation]=useState(""),[lifecycle,setLifecycle]=useState(""),[focus,setFocus]=useState(()=>memory.focus),[snap,setSnap]=useState(false);
 const [busy,setBusy]=useState(false),[draft,setDraft]=useState<MapLinkDraft|null>(null),[linkError,setLinkError]=useState(""),[nodeDraft,setNodeDraft]=useState<MapNodeDraft|null>(null);
 const [expandedGroups,setExpandedGroups]=useState<ReadonlySet<string>>(()=>memory.expanded);
 const [showAll,setShowAll]=useState(()=>memory.showAll);
 useEffect(()=>{memory.selection=selectedIds;memory.edge=selectedEdge;memory.focus=focus;memory.expanded=expandedGroups;memory.showAll=showAll;},[memory,selectedIds,selectedEdge,focus,expandedGroups,showAll]);
 const ticket=useRef(0),mutation=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;ticket.current++;};},[]);
 useEffect(()=>{const t=++ticket.current;setLoading(true);setLoadError("");(async()=>{
  try{
   const nodes:MapNode[]=[],edges:MapEdge[]=[];let offset:number|null=0,revision:string|undefined,layoutRevision:string|undefined,counts:{nodes:number;edges:number}|undefined;
   do{
    const p:MapPage=await api.call<MapPage>("architecture.map",{projectId,offset,limit:256,...(revision?{revision}:{})});
    if(t!==ticket.current)return;
    if(p.projectId!==projectId||revision&&revision!==p.revision||layoutRevision!==undefined&&layoutRevision!==p.layoutRevision||p.nextOffset!==null&&p.nextOffset<=offset)throw Error("Architecture map changed; reload");
    revision=p.revision;layoutRevision=p.layoutRevision;counts={nodes:p.nodeCount,edges:p.edgeCount};nodes.push(...p.nodes);edges.push(...p.edges);offset=p.nextOffset;
   }while(offset!==null);
   if(!counts||layoutRevision===undefined||nodes.length!==counts.nodes||edges.length!==counts.edges)throw Error("Incomplete architecture map; reload");
   setData({nodes:orderMap(nodes,edges),edges,layoutRevision});const ids=new Set(nodes.map(n=>n.id)),links=new Set(edges.map(e=>e.id));setSelectedIds(v=>v.filter(id=>ids.has(id)));setSelectedEdge(v=>v&&links.has(v)?v:null);
  }catch(e){if(t===ticket.current)setLoadError(err(e));}finally{if(t===ticket.current)setLoading(false);}
 })();return()=>{ticket.current++;};},[projectId,reload]);
 useEffect(()=>{let timer:ReturnType<typeof setTimeout>|undefined;const off=api.onArchitectureChanged(change=>{if(change.projectId===projectId&&!mutation.current){clearTimeout(timer);timer=setTimeout(()=>{if(!mutation.current)setReload(v=>v+1);},180);}});return()=>{clearTimeout(timer);off();};},[projectId]);
 const allNodes=useMemo(()=>new Map((data?.nodes||[]).map(n=>[n.id,n])),[data?.nodes]);
 const selected=useMemo(()=>new Set(selectedIds),[selectedIds]),chosen=selectedIds.length===1?allNodes.get(selectedIds[0]):undefined;
 const q=query.trim().toLocaleLowerCase();

 const projected=useMemo(()=>{
  const edges=data?.edges??[],nodes=data?.nodes??[];
  if(editing||showAll)return projectGraph(nodes,edges,!editing||Boolean(q)||focus);
  const groups=new Set(edges.filter(edge=>edge.relation==="contains").map(edge=>edge.fromId));
  return projectGraph(nodes.map(node=>({...node,collapsed:groups.has(node.id)&&!expandedGroups.has(node.id)})),edges,Boolean(q)||focus);
 },[data,editing,showAll,expandedGroups,q,focus]);
 const focusIds=focus?selectedIds:null;
 const filtered=useMemo(()=>{
  const connected=new Set(focusIds||[]);if(focusIds?.length)for(const e of data?.edges||[]){if(focusIds.includes(e.fromId))connected.add(e.targetId);if(focusIds.includes(e.targetId))connected.add(e.fromId);}

  const matching=(n:MapNode)=>(!kind||n.kind===kind)&&(!lifecycle||n.status===lifecycle)&&(!q||n.name.toLocaleLowerCase().includes(q)||n.kind.toLocaleLowerCase().includes(q))&&(!focusIds?.length||connected.has(n.id));
  const visible=new Set(projected.nodes.filter(matching).map(node=>node.id));
  if(q&&!editing){
   const parents=new Map<string,string[]>();
   for(const edge of data?.edges??[])if(edge.relation==="contains"){
    const values=parents.get(edge.targetId)??[];
    values.push(edge.fromId);
    parents.set(edge.targetId,values);
   }
   const queue=[...visible];
   for(let i=0;i<queue.length;i++)for(const id of parents.get(queue[i])??[])if(!visible.has(id)){visible.add(id);queue.push(id);}
  }
  const nodes=projected.nodes.filter(n=>visible.has(n.id));
  const ids=new Set(nodes.map(n=>n.id)),edges=projected.edges.filter(e=>ids.has(e.fromId)&&ids.has(e.targetId)&&(!relation||e.relation===relation));
  return{nodes,edges,ids};
 },[projected,kind,lifecycle,q,focusIds,data?.edges,relation,editing]);
 const incident=useMemo(()=>(data?.edges||[]).filter(e=>selected.has(e.fromId)||selected.has(e.targetId)),[data?.edges,selected]);
 const currentEdge=data?.edges.find(e=>e.id===selectedEdge);
 const visibleSelection=selectedIds.filter(id=>filtered.ids.has(id));
 function choose(ids:string[]){setSelectedIds(ids);if(!ids.length)setFocus(false);}
 function refresh(){setReload(v=>v+1);}
 async function mutate<T>(fn:()=>Promise<T>,after?:(v:T)=>void,dialog=false){
  if(!editing||mutation.current||loading||loadError)return false;mutation.current=true;ticket.current++;setBusy(true);onBusy(true);setError("");setLinkError("");
  try{const value=await fn();if(mounted.current)after?.(value);return true;}
  catch(e){if(mounted.current)(dialog?setLinkError:setError)(err(e));return false;}
  finally{mutation.current=false;onBusy(false);if(mounted.current){setBusy(false);refresh();}}
 }
 function changeLayout(changes:LayoutChange[]=[],extra:Record<string,unknown>={}){
  if(!data)return;
  void mutate(async()=>{const v=await api.call<{saved:boolean;layoutRevision:string}>("architecture.map.layout",{projectId,layoutRevision:data.layoutRevision,changes,...extra});if(!v.saved)throw Error("Map layout not saved");return v;},v=>{
   if(extra?.resetPositions){setReload(n=>n+1);return;}
   const byId=new Map(changes.map(c=>[c.id,c]));
   setData(old=>old?{...old,layoutRevision:v.layoutRevision,nodes:old.nodes.map(n=>{const c=byId.get(n.id);if(!c)return n;return{...n,...(typeof c.x==="number"&&typeof c.y==="number"?{x:c.x,y:c.y,manual:true}:{}),...(c.collapsed!==undefined?{collapsed:c.collapsed}:{})};})}:old);
  });
 }
 function newNode(point:{x:number;y:number}){
  if(!editing||blocked)return;setLinkError("");setNodeDraft({id:crypto.randomUUID(),name:"",kind:"Component",status:"Planned",x:snap?Math.round(point.x/16)*16:point.x,y:snap?Math.round(point.y/16)*16:point.y});
 }
 function saveNode(){
  if(!nodeDraft||!data||!nodeDraft.name.trim())return;
  void mutate(()=>api.call<Entity>("architecture.map.node.create",{projectId,layoutRevision:data.layoutRevision,...nodeDraft,description:"",model:{}}),e=>{
   setNodeDraft(null);setSelectedIds([e.id]);setSelectedEdge(null);setKind("");setLifecycle("");setFocus(false);onChanged();
  },true);
 }
 function archiveNode(){
  if(!chosen||!confirm("Archive this entity? Its relationships and history are retained."))return;
  void mutate(()=>api.call("architecture.archive",{projectId,id:chosen.id,revision:chosen.revision}),()=>{setSelectedIds([]);setSelectedEdge(null);onChanged();});
 }
 function createLink(){
  if(visibleSelection.length!==2)return;setLinkError("");setDraft({id:crypto.randomUUID(),fromId:visibleSelection[0],targetId:visibleSelection[1],relation:"depends-on",rationale:"",cardinality:null});
 }
 async function editLink(){
  if(!currentEdge)return;
  await mutate(()=>api.call<Edge>("architecture.map.edge.get",{projectId,id:currentEdge.id}),e=>{if(e.targetId)setDraft({id:e.id,revision:e.revision,fromId:e.fromId,targetId:e.targetId,relation:e.relation,rationale:e.rationale,cardinality:e.cardinality||null});});
 }
 function saveLink(){
  if(!draft)return;const d=draft;
  void mutate(()=>api.call<Edge>(d.revision?"architecture.map.edge.update":"architecture.edge.create",{projectId,...d,targetKind:"entity"}),e=>{setDraft(null);setSelectedEdge(e.id);},true);
 }
 function archiveLink(){
  if(!draft?.revision||!confirm("Archive this relationship? Its history is retained."))return;
  void mutate(()=>api.call("architecture.edge.archive",{projectId,id:draft.id,revision:draft.revision}),()=>{setDraft(null);setSelectedEdge(null);},true);
 }
 const blocked=busy||loading||!!loadError,canCollapse=!!chosen&&projected.children.has(chosen.id)&&!q&&!focus&&(editing||!showAll);
 const from=draft?allNodes.get(draft.fromId):undefined,to=draft?allNodes.get(draft.targetId):undefined;
 const linkTypes=relations.entity.filter(r=>!["applies-to","alternative-to","derived-from","illustrates","supersedes","conforms-to"].includes(r)&&(!["produces","consumes"].includes(r)||to?.kind==="Event"));
 if(loadError&&!data)return <Layout className="architecture-map-view"><Text role="alert">{loadError}</Text><Button icon="refresh" onClick={refresh}>Reload map</Button></Layout>;
 if(!data||!data.nodes.length)return <WorkspaceEmpty icon="map" message={loading?"Loading architecture map":"No entities"} loading={loading}/>;
 return <Layout className="architecture-map-view">
  <Layout className="architecture-map-toolbar">{railHidden&&<Layout className="architecture-map-search"><FieldLabel className="search"><Icon name="search"/><FieldInput aria-label="Search architecture" placeholder="Search architecture" value={query} onChange={e=>onQuery(e.target.value)}/></FieldLabel></Layout>}{editing&&<><FieldSelect aria-label="Map entity type" value={kind} onChange={e=>setKind(e.target.value)}><FieldOption value="">All entity types</FieldOption>{types.filter(t=>t!=="UI pattern").map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect>
   <FieldSelect aria-label="Map lifecycle" value={lifecycle} onChange={e=>setLifecycle(e.target.value)}><FieldOption value="">All lifecycles</FieldOption>{states.map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect>
   <FieldSelect aria-label="Map relationship type" value={relation} onChange={e=>setRelation(e.target.value)}><FieldOption value="">All relationships</FieldOption>{relations.entity.map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect></>}
   <ButtonGroup label="Graph visibility"><Button size="small" icon="view" aria-pressed={focus} disabled={!selectedIds.length} onClick={()=>setFocus(v=>!v)}>Focus</Button>
   {!editing&&projected.children.size>0&&<Button size="small" icon="architecture" aria-pressed={showAll} onClick={()=>setShowAll(v=>!v)}>{showAll?"Group graph":"Show full graph"}</Button>}</ButtonGroup>
   {editing&&<ActionMenu label="Map layout" disabled={blocked} actions={[
    {id:"snap",label:snap?"Disable grid snap":"Snap to grid",icon:"settings",run:()=>setSnap(v=>!v)},
    {id:"select",label:"Select all visible nodes",icon:"check",run:()=>{setSelectedIds(filtered.nodes.map(n=>n.id));setSelectedEdge(null);}},
    {id:"expand",label:"Expand all groups",icon:"view",run:()=>changeLayout([],{expandAll:true})},
    {id:"reset",label:"Reset automatic layout",icon:"view",run:()=>{if(confirm("Reset all manual node positions?"))changeLayout([],{resetPositions:true});}}
   ]}/>}
   <Text as="small" className="graph-summary">{filtered.nodes.length}/{data.nodes.length} entities · {data.edges.length} links{projected.hidden?" · "+projected.hidden+" hidden":""}{loading?" · Refreshing":busy?" · Saving":""}</Text>
  </Layout>
  {filtered.nodes.length?<ArchitectureGraph nodes={filtered.nodes} edges={filtered.edges} selectedIds={selectedIds} selectedEdgeId={selectedEdge} onSelection={choose} onEdgeSelect={setSelectedEdge} onOpen={onOpen} onMove={editing?(positions:MapPosition[])=>changeLayout(expandGroupMove(positions,data.nodes,projected.ownerByHidden)):undefined} onCreate={editing?newNode:undefined} busy={blocked} snap={snap} viewBookmark={memory.camera} viewKey={[projectId,kind,lifecycle,q,showAll?"all":"grouped",focus?selectedIds.join(","):""].join("|")}/>:<WorkspaceEmpty icon="map" message="No matching entities"/>}
  <Layout className="architecture-map-selection">
   <Text as="small">{chosen?chosen.name+" · "+chosen.kind:visibleSelection.length?visibleSelection.length+" selected":currentEdge?currentEdge.relation:"Select nodes or a relationship"}</Text>
   {chosen&&<Button icon="next" size="small" disabled={blocked} onClick={()=>onOpen(chosen.id)}>Open entity</Button>}
   {editing&&chosen&&<Button size="medium" disabled={blocked} aria-label="Archive map entity" presentation="icon" title="Archive map entity" onClick={archiveNode}><Icon name="folder"/></Button>}
   {canCollapse&&chosen&&<Button icon="next" size="small" disabled={blocked} onClick={()=>{if(editing)changeLayout([{id:chosen.id,collapsed:!chosen.collapsed}]);else setExpandedGroups(previous=>{const next=new Set(previous);if(!next.delete(chosen.id))next.add(chosen.id);return next;});}}>{(editing?!chosen.collapsed:expandedGroups.has(chosen.id))?"Collapse group":"Expand group"}</Button>}
   {editing&&visibleSelection.length===2&&<Button icon="link" size="small" disabled={blocked} onClick={createLink}>Connect nodes</Button>}
   {(incident.length>0||currentEdge)&&<FieldSelect aria-label="Selected map relationship" value={selectedEdge||""} onChange={e=>setSelectedEdge(e.target.value||null)}><FieldOption value="">Select relationship</FieldOption>{(currentEdge&&!incident.some(e=>e.id===currentEdge.id)?[currentEdge,...incident]:incident).map(e=><FieldOption key={e.id} value={e.id}>{(allNodes.get(e.fromId)?.name||"")+" → "+e.relation+" → "+(allNodes.get(e.targetId)?.name||"")}</FieldOption>)}</FieldSelect>}
   {editing&&currentEdge&&<Button icon="edit" size="small" disabled={blocked} onClick={()=>void editLink()}>Edit relationship</Button>}
   {(selectedIds.length>0||currentEdge)&&<Button icon="close" size="small" onClick={()=>{choose([]);setSelectedEdge(null);}}>Clear selection</Button>}
  </Layout>
  {(error||loadError)&&<Layout className="architecture-map-toolbar"><Text role="alert">{error||loadError}</Text>{loadError&&<Button icon="refresh" size="small" onClick={refresh}>Reload map</Button>}</Layout>}
  {nodeDraft&&<ModalWindow open title="New map entity" closeDisabled={busy} onClose={()=>{setNodeDraft(null);setLinkError("");}} footer={<ButtonGroup label="Map entity actions"><Button icon="close" disabled={busy} onClick={()=>setNodeDraft(null)}>Cancel</Button><Button icon="add" variant="primary" disabled={blocked||!nodeDraft.name.trim()} onClick={saveNode}>Create entity</Button></ButtonGroup>}>
   <FieldGroup disabled={busy}><FieldLabel>Name<FieldInput aria-label="Map entity name" maxLength={256} value={nodeDraft.name} onChange={e=>setNodeDraft(d=>d?{...d,name:e.target.value}:d)}/></FieldLabel>
    <FieldLabel>Type<FieldSelect aria-label="New map entity type" value={nodeDraft.kind} onChange={e=>setNodeDraft(d=>d?{...d,kind:e.target.value}:d)}>{types.filter(t=>t!=="UI pattern").map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect></FieldLabel>
    <FieldLabel>Lifecycle<FieldSelect aria-label="New map entity lifecycle" value={nodeDraft.status} onChange={e=>setNodeDraft(d=>d?{...d,status:e.target.value}:d)}>{states.map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect></FieldLabel>
    {linkError&&<Text role="alert">{linkError}</Text>}
   </FieldGroup>
  </ModalWindow>}
  {draft&&<ModalWindow open title={draft.revision?"Edit map relationship":"Connect map nodes"} closeDisabled={busy} onClose={()=>{setDraft(null);setLinkError("");}} footer={<ButtonGroup label="Relationship actions">{draft.revision&&<Button icon="archive" variant="danger" disabled={blocked} onClick={archiveLink}>Archive relationship</Button>}<Button icon="close" disabled={busy} onClick={()=>setDraft(null)}>Cancel</Button><Button icon="save" variant="primary" disabled={blocked||!from||!to} onClick={saveLink}>Save relationship</Button></ButtonGroup>}>
   <FieldGroup disabled={busy}><Text as="strong">{from?.name||"Unavailable source"} → {to?.name||"Unavailable target"}</Text>
    {!draft.revision&&<Button icon="link" size="small" onClick={()=>setDraft(d=>d?{...d,fromId:d.targetId,targetId:d.fromId,relation:"depends-on",cardinality:null}:d)}>Reverse direction</Button>}
    <FieldLabel>Relationship<FieldSelect aria-label="Map link type" value={draft.relation} onChange={e=>setDraft(d=>d?{...d,relation:e.target.value,cardinality:null}:d)}>{linkTypes.map(r=><FieldOption key={r}>{r}</FieldOption>)}</FieldSelect></FieldLabel>
    <FieldLabel>Rationale<FieldTextArea aria-label="Map link rationale" value={draft.rationale} maxLength={2048} onChange={e=>setDraft(d=>d?{...d,rationale:e.target.value}:d)}/></FieldLabel>
    {draft.relation==="relates-to"&&from?.kind==="Data entity"&&to?.kind==="Data entity"&&<CardinalityFields value={draft.cardinality} onChange={v=>setDraft(d=>d?{...d,cardinality:v}:d)}/>}
    {linkError&&<Text role="alert">{linkError}</Text>}
   </FieldGroup>
  </ModalWindow>}
 </Layout>;
}

export function ArchitecturePanel({projectId,projectName,chrome,shellExpanded,onOpenRepository,onOpenGithub,onClose,onOpenNote,onOpenExternal,initialEntityId,initialArchived=false,initialSource,domain,onOpenDomain}:{projectId:string;projectName:string;chrome:ArchitectShellChrome;shellExpanded:boolean;onOpenRepository:()=>void;onOpenGithub:()=>void;domain:"model"|"ui";onOpenDomain:(domain:"model"|"ui",id:string,archived:boolean)=>void;onClose:()=>void;onOpenNote:(id:string,archived:boolean)=>void;onOpenExternal:(kind:ExternalKind,id:string,documentId?:string)=>void;initialEntityId?:string;initialArchived?:boolean;initialSource?:StudioDocument}){
 const [runtime,setRuntime]=useState(false);
 const [foundations,setFoundations]=useState(false),initialLab=useRef(true);
 const [sourceCatalogue,setSourceCatalogue]=useState(false);
 const [gallery,setGallery]=useState(domain==="ui"&&!initialEntityId&&!initialArchived&&!initialSource);
 const [galleryQuery,setGalleryQuery]=useState(""),[designType,setDesignType]=useState("All"),[listDesigns,setListDesigns]=useState(false);
 const [galleryPages,setGalleryPages]=useState<{Study:Page<Entity>|null;Prototype:Page<Entity>|null}>({Study:null,Prototype:null});
 const [galleryEpoch,setGalleryEpoch]=useState(0),[galleryError,setGalleryError]=useState("");
 const [galleryPaging,setGalleryPaging]=useState(false),galleryLoad=useRef(0);
 type GalleryTheme="dark"|"light";
 type GalleryRequest={projectId:string;id:string;revision:string;theme:GalleryTheme};
 type GalleryReference=GalleryRequest&{design?:StudioDocument;image?:{mime:string;hex:string;alt:string};status?:"ready"|"stale"|"unavailable";generated?:boolean};
 const galleryTheme:GalleryTheme=chrome.darkTheme?"dark":"light";
 const [galleryQueue,setGalleryQueue]=useState<GalleryRequest[]>([]);
 const [galleryReferences,setGalleryReferences]=useState<Record<string,GalleryReference>>({});
 const [subtype,setSubtype]=useState(""),[surface,setSurface]=useState(""),[task,setTask]=useState(""),[scenarioState,setScenarioState]=useState(""),[viewport,setViewport]=useState(""),[modality,setModality]=useState("");
 const [items,setItems]=useState<Entity[]>([]),[query,setQuery]=useState(""),[archived,setArchived]=useState(initialArchived),[more,setMore]=useState<number|null>(null);
 const [draft,setDraft]=useState<Entity|null>(()=>{if(domain!=="ui"||!initialSource)return null;const next=fresh(projectId);return {...next,name:("Design — "+(initialSource.initialScreen||"Screen")).slice(0,256),kind:"UI pattern",description:"Editable source composition acquired from the native screen.",model:{ui:{...newUiDesign("Prototype"),...initialSource,key:"prototype.ucs."+next.id}}};}),[dirty,setDirty]=useState(domain==="ui"&&!!initialSource),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const [edges,setEdges]=useState<Edge[]>([]),[edgeMore,setEdgeMore]=useState<number|null>(null),[oldEdges,setOldEdges]=useState(false),[adding,setAdding]=useState(false);
 const [nativeTheme,setNativeTheme]=useState<"Current"|"Light"|"Dark">("Current"),[nativeFull,setNativeFull]=useState(false);
 useEffect(()=>{const theme=draft?.model?.ui?.theme?.toLowerCase();setNativeTheme(theme==="light"?"Light":theme==="dark"?"Dark":"Current");setNativeFull(false);},[draft?.id]);
 const [entityEditing,setEntityEditing]=useState(false);
 const [graph,setGraph]=useState(false),[visualMode,setVisualMode]=useState<"preview"|"details"|"concept">(domain==="ui"&&initialSource?"concept":"preview"),[mapMode,setMapMode]=useState(domain==="model"&&!initialEntityId&&!initialArchived),[mapRailHidden,setMapRailHidden]=useState(true),[mapEditing,setMapEditing]=useState(false);
 const mapMemory=useRef<MapViewMemory>({camera:{current:null},selection:[],edge:null,focus:false,expanded:new Set(),showAll:false});
 const [history,setHistory]=useState<{items:Entity[];nextOffset:number|null}|null>(null),[inspection,setInspection]=useState<{edge:Edge;result:Inspection}|null>(null),[note,setNote]=useState<{id:string;title:string;body:string;summary:string;archived:boolean}|null>(null);
 const listTicket=useRef(0),detailTicket=useRef(0),edgeTicket=useRef(0),inspectTicket=useRef(0),action=useRef(false);
 const blocked=busy||adding;
 function canLeave(){return !action.current&&(!dirty||confirm("Discard unsaved architecture changes?"))&&(!adding||confirm("Discard unsaved relationship?"));}
 function clean(){setEntityEditing(false);setVisualMode("preview");setGraph(false);detailTicket.current++;edgeTicket.current++;inspectTicket.current++;setDraft(null);setDirty(false);setEdges([]);setEdgeMore(null);setAdding(false);setHistory(null);setInspection(null);setNote(null);}

 useEffect(()=>{
  if(!gallery)return;
  let live=true;
  galleryLoad.current++;
  setGalleryPaging(true);
  const timer=setTimeout(()=>void (async()=>{
   try{
    const read=(subtype:"Study"|"Prototype")=>api.call<Page<Entity>>("architecture.list",{projectId,domain:"ui",subtype,query:galleryQuery,limit:16,offset:0});
    const [Study,Prototype]=await Promise.all([read("Study"),read("Prototype")]);
    if(live){
     setGalleryPages({Study,Prototype});setGalleryError("");
     if(initialLab.current&&!galleryQuery&&!Study.items.length&&!Prototype.items.length){setFoundations(true);setGallery(false);}
     initialLab.current=false;
    }
   }catch(e){if(live)setGalleryError(err(e));}
   finally{if(live)setGalleryPaging(false);}
  })(),galleryQuery?150:0);
  return()=>{live=false;clearTimeout(timer);};
 },[projectId,gallery,galleryQuery,galleryEpoch]);

 const designIndex=useLabIndex(projectId,"designs",gallery,galleryQuery,id=>void select(id),(id,op)=>{
  setGalleryEpoch(v=>v+1);
  if(op==="new"||op==="edit")void select(id,true);
 });
 const visibleGalleryRecords=useMemo(()=>designIndex.ready?designIndex.rows.filter(item=>!item.folder):[...(galleryPages.Study?.items??[]),...(galleryPages.Prototype?.items??[])]
  .sort((a,b)=>(b.updatedAt??"").localeCompare(a.updatedAt??"")||a.name.localeCompare(b.name)),[galleryPages,designIndex.ready,designIndex.rows]);

 const matchesGallery=(entry:GalleryRequest)=>entry.projectId===projectId&&entry.theme===galleryTheme&&visibleGalleryRecords.some(item=>item.id===entry.id&&item.revision===entry.revision);
 const nextReference=galleryQueue.find(matchesGallery);
 useEffect(()=>{setGalleryQueue(queue=>queue.filter(matchesGallery));},[projectId,galleryTheme,visibleGalleryRecords]);
 function queueGalleryReference(item:Pick<Entity,"id"|"revision">){
  const revision=item.revision,old=galleryReferences[item.id];
  if(!revision||old?.revision===revision&&old.projectId===projectId&&old.theme===galleryTheme)return;
  setGalleryQueue(queue=>queue.some(entry=>entry.projectId===projectId&&entry.id===item.id&&entry.revision===revision&&entry.theme===galleryTheme)?queue:[...queue,{projectId,id:item.id,revision,theme:galleryTheme}]);
 }
 useEffect(()=>{
  if(!gallery||draft||!nextReference)return;
  let live=true;
  const {id,revision,theme}=nextReference;
  void (async()=>{
   let reference:GalleryReference={...nextReference};
   try{
    const record=await api.call<Entity>("architecture.revision",{projectId,id,revision});
    if(!live||record.revision!==revision)return;
    const design=record.model?.ui;
    if(design?.source?.format==="architect-source-v1"&&api.prototypeThumbnail){
     reference.generated=true;
     const raster=await api.prototypeThumbnail({projectId,id,revision,theme});
     if(raster.revision!==revision||raster.theme!==theme||raster.rootHash!==design.source.rootHash)throw Error("Thumbnail revision changed");
     reference.status=raster.status;
     if(raster.hex&&raster.mime)reference.image={hex:raster.hex,mime:raster.mime,alt:record.name};
    }else{
     if(design?.nodes?.length&&!design.externalComposition)reference.design=design;
     const assets=design?.assets??[],asset=assets[assets.length-1];
     if(asset){
      const raster=await api.call<{mime:string;hex:string}>("architecture.ui.asset.get",{projectId,hash:asset.hash});
      if(raster.hex.length<=2_000_000)reference.image={...raster,alt:asset.caption||record.name};
     }
    }
   }catch{reference.status="unavailable";}
   finally{
    if(live){
     setGalleryReferences(previous=>{
      const old=previous[id];
      if(reference.status==="unavailable"&&old?.generated&&old.image&&old.projectId===projectId&&old.theme===theme){reference={...reference,generated:true,image:old.image,status:"stale"};}
      return {...previous,[id]:reference};
     });
     setGalleryQueue(queue=>queue.filter(entry=>entry!==nextReference));
    }
   }
  })();
  return()=>{live=false;};
 },[projectId,gallery,nextReference,draft?.id]);
 async function moreGallery(subtype:"Study"|"Prototype"){
  const offset=galleryPages[subtype]?.nextOffset;
  if(offset==null||galleryPaging)return;
  const serial=++galleryLoad.current;
  setGalleryPaging(true);
  try{
   const next=await api.call<Page<Entity>>("architecture.list",{projectId,domain:"ui",subtype,query:galleryQuery,limit:16,offset});
   if(serial===galleryLoad.current)setGalleryPages(old=>({...old,[subtype]:{...next,items:[...(old[subtype]?.items??[]),...next.items]}}));
  }catch(e){if(serial===galleryLoad.current)setGalleryError(err(e));}
  finally{if(serial===galleryLoad.current)setGalleryPaging(false);}
 }
 useEffect(()=>{
  if(!gallery)return;
  let timer:ReturnType<typeof setTimeout>;
  const off=api.onArchitectureChanged(change=>{
   if(change.projectId!==projectId)return;
   clearTimeout(timer);
   timer=setTimeout(()=>setGalleryEpoch(v=>v+1),100);
  });
  return()=>{clearTimeout(timer);off();};
 },[projectId,gallery]);
 async function load(offset=0){
   const t=++listTicket.current;try{const p=await api.call<Page<Entity>>("architecture.list",{projectId,query,archived,domain,subtype:domain==="ui"?subtype:"",surface:domain==="ui"?surface:"",task:domain==="ui"?task:"",state:domain==="ui"?scenarioState:"",viewport:domain==="ui"?viewport:"",modality:domain==="ui"?modality:"",limit:30,offset});if(t===listTicket.current){setItems(v=>offset?[...v,...p.items]:p.items);setMore(p.nextOffset);}}catch(e){if(t===listTicket.current)setError(err(e));}
 }
 useEffect(()=>{const timer=setTimeout(()=>void load(),180);return()=>{clearTimeout(timer);listTicket.current++;};},[projectId,query,archived,domain,subtype,surface,task,scenarioState,viewport,modality]);
 useEffect(()=>{const handler=(event:BeforeUnloadEvent)=>{if(dirty||adding||busy){event.preventDefault();event.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[dirty,adding,busy]);
 async function loadEdges(id:string,offset=0,includeOld=oldEdges){
   const t=++edgeTicket.current;try{const p=await api.call<Page<Edge>>("architecture.edges",{projectId,entityId:id,archived:includeOld,limit:20,offset});if(t===edgeTicket.current){setEdges(v=>offset?[...v,...p.items]:p.items);setEdgeMore(p.nextOffset);}}catch(e){if(t===edgeTicket.current)setError(err(e));}
 }
 async function select(id:string,edit=false){
   if(!canLeave())return;setMapMode(false);clean();setError("");setMessage("");const t=++detailTicket.current;setOldEdges(false);
   try{const r=await api.call<Entity>("architecture.get",{projectId,id});if(t===detailTicket.current){const nextDomain=r.kind==="UI pattern"?"ui":"model";if(nextDomain!==domain){onOpenDomain(nextDomain,r.id,r.archived);return;}setDraft(r);if(edit){setEntityEditing(true);setVisualMode("details");}else if(domain==="ui")setVisualMode(defaultUiView(r.model?.ui));await loadEdges(id,0,false);}}catch(e){if(t===detailTicket.current)setError(err(e));}
 }
 useEffect(()=>{if(initialEntityId)void select(initialEntityId);return()=>{detailTicket.current++;edgeTicket.current++;inspectTicket.current++;};},[projectId,initialEntityId]);
 useEffect(()=>{
   let active=true,timer:ReturnType<typeof setTimeout>;
   const unsubscribe=api.onArchitectureChanged(change=>{
     if(change.projectId!==projectId)return;
     if(!gallery)void load();
     if(!draft?.revision)return;
     if(change.id===draft.id&&change.kind==="prototype-source-purged"){clean();setGalleryEpoch(v=>v+1);return;}
     if(change.id!==draft.id){if(domain==="model")void loadEdges(draft.id);return;}
     if(dirty||busy||adding){setMessage("Architecture changed through MCP. Your draft is preserved; reload before saving if it conflicts.");return;}
     const ticket=++detailTicket.current;
     clearTimeout(timer);
     timer=setTimeout(async()=>{
      try{
       const record=await api.call<Entity>("architecture.get",{projectId,id:change.id});
       if(!active||ticket!==detailTicket.current)return;
       if(domain==="ui"&&record.archived){clean();setError("This design was archived.");return;}
       setDraft(record);setHistory(null);setError("");if(domain==="model")void loadEdges(record.id);
      }catch(e){if(active&&ticket===detailTicket.current)setError(err(e));}
     },60);
   });
   return()=>{active=false;clearTimeout(timer);unsubscribe();};
 },[projectId,query,archived,domain,subtype,surface,task,scenarioState,viewport,modality,draft?.id,dirty,busy,adding,oldEdges,gallery]);
 useEffect(()=>{
  if(domain!=="ui"||!draft?.revision||dirty||adding||busy)return;
  let live=true;
  const shared=new Map<string,boolean>(),seen=new Set<string>();
  const off=api.onMcpStatus(status=>{
   if(status.workerSlotId)return;
   seen.add(status.mode);
   const authorized=!!(status.active&&status.projectId===projectId&&status.architectureShared);
   if(shared.get(status.mode)&&!authorized){clean();setGalleryReferences({});setGalleryQueue([]);}
   shared.set(status.mode,authorized);
  });
  for(const mode of ["local","remote"] as const)void api.mcpStatus(mode).then(status=>{
   if(live&&!seen.has(mode))shared.set(mode,!!(status.active&&status.projectId===projectId&&status.architectureShared));
  }).catch(()=>{});
  return()=>{live=false;off();};
 },[projectId,domain,draft?.id,dirty,adding,busy]);
 function create(){if(!canLeave())return;setMapMode(false);clean();setEntityEditing(true);setVisualMode("details");setArchived(false);setDraft(domain==="ui"?{...fresh(projectId),kind:"UI pattern",model:{ui:newUiDesign(subtype||"Component")}}:fresh(projectId));setMessage("");setError("");}
 function field<K extends keyof Entity>(k:K,v:Entity[K]){setDraft(d=>d?{...d,[k]:v}:d);setDirty(true);setMessage("");}
 async function mutate(method:string,args:Record<string,unknown>,apply:(v:any)=>Promise<void>|void){
   if(action.current)return;action.current=true;setBusy(true);setError("");setMessage("");
   try{const v=await api.call(method,{projectId,...args});await apply(v);}catch(e){setError(err(e));}finally{action.current=false;setBusy(false);}
 }
 async function transferCatalogue(mode:"design-pack"|"import"|"export"){
   if(action.current||dirty||adding)return;action.current=true;setBusy(true);setError("");setMessage("");
   try{if(mode==="design-pack"){const r=await api.importUiDesignPack(projectId);setMessage("Imported "+r.created.length+" design records · existing "+r.skipped.length);await load();}
   else if(mode==="import"){const r=await api.importUiBundle(projectId);if(r){setMessage("Imported "+r.imported+" · existing "+r.skipped+" · links "+r.relationships+" · skipped links "+r.skippedRelationships);await load();}}
   else{const r=await api.exportUiBundle(projectId);if(r)setMessage("Exported "+r.entities+" catalogue entries · "+r.history+" revisions");}}
   catch(e){setError(err(e));}finally{action.current=false;setBusy(false);}
 }
 async function linkDeclaredSource(){
   const path=draft?.model?.ui?.sourceReference;if(!draft?.revision||!path||dirty||blocked||action.current)return;
   action.current=true;setBusy(true);setError("");setMessage("");
   try{
    const status=await api.call<{generation:string|null;hasSnapshot:boolean}>("repository.status",{projectId});
    if(!status.hasSnapshot||!status.generation)throw Error("Scan the intended source repository first.");
    const r=await api.call<Page<{path:string;hash:string|null;kind:string}>>("repository.list",{projectId,query:path,limit:30,offset:0,generation:status.generation});
    const exact=r.items.find(f=>f.path===path&&f.kind==="text"&&f.hash);
    if(!exact?.hash)throw Error("Declared relative source path not found in the indexed repository. Use a manual source relationship.");
    await api.call("architecture.edge.create",{projectId,id:crypto.randomUUID(),fromId:draft.id,targetKind:"source",relation:"evidence",rationale:"Explicitly linked declared UI source path",source:{path,hash:exact.hash,generation:status.generation}});
    await loadEdges(draft.id);setMessage("Source fingerprint linked");
   }catch(e){setError(err(e));}finally{action.current=false;setBusy(false);}
 }
 function save(){if(!draft||!draft.name.trim())return;void mutate("architecture.save",draft,async v=>{setDraft(v);setDirty(false);setHistory(null);if(domain==="ui")setVisualMode(defaultUiView(v.model?.ui));setMessage("Architecture saved");await load();await loadEdges(v.id);});}
 function archiveEntity(){if(!draft?.revision||!canLeave())return;if(!draft.archived&&!confirm("Archive this entity? Relationships and history are retained."))return;
   void mutate(draft.archived?"architecture.restore":"architecture.archive",{id:draft.id,revision:draft.revision},async v=>{setDraft(v);setDirty(false);setHistory(null);setMessage(v.archived?"Entity archived":"Entity restored");await load();await loadEdges(v.id);});}
 function archiveEdge(e:Edge){if(!draft||blocked)return;if(!e.archived&&!confirm("Archive this relationship?"))return;void mutate(e.archived?"architecture.edge.restore":"architecture.edge.archive",{id:e.id,revision:e.revision},async()=>{setInspection(null);await loadEdges(draft.id);setMessage("Relationship saved");});}
 async function showHistory(offset=0){if(!draft?.revision)return;const t=detailTicket.current;try{const r=await api.call<Page<Entity>>("architecture.history",{projectId,id:draft.id,entityType:"entity",limit:5,offset});if(t===detailTicket.current)setHistory(v=>({items:offset?[...(v?.items||[]),...r.items]:r.items,nextOffset:r.nextOffset}));}catch(e){setError(err(e));}}
 async function inspect(e:Edge,offset?:number){const t=++inspectTicket.current;setNote(null);setError("");try{const result=await api.call<Inspection>("architecture.source.inspect",{projectId,id:e.id,...(offset!==undefined?{offset}:{})});if(t===inspectTicket.current)setInspection({edge:e,result});}catch(e){if(t===inspectTicket.current)setError(err(e));}}
 function openExternal(e:Edge){if(!canLeave()||!e.target)return;const k=e.targetKind;if(k==="document"||k==="section"||k==="work")onOpenExternal(k,e.target.id,e.target.documentId);}
 async function inspectNote(e:Edge){const t=++inspectTicket.current;setInspection(null);setError("");try{const n=await api.call<typeof note>("note.get",{projectId,id:e.targetId});if(t===inspectTicket.current)setNote(n);}catch(e){if(t===inspectTicket.current)setError(err(e));}}
 // The catalogue's initial screen and rail are authored with the same
 // source factory used by Studio. The record editor retains its existing
 // controller and is not represented as a qualified editable source yet.
 const nativeDetail=domain==="ui"&&visualMode==="preview"&&draft?.model?.ui&&hasNativeSpecimen(draft.model.ui.key)?{name:draft.name,key:draft.model.ui.key,revision:draft.revision,archived:draft.archived,theme:nativeTheme,saveDisabled:blocked||!draft.name.trim()||(!dirty&&!!draft.revision),canDesign:!draft.archived&&!!draft.revision,hasConcept:draft.model.ui.subtype==="Prototype"}:undefined;
 const isLibraryItem=(item:Entity)=>item.uiKey!=="system.foundations"&&!["Study","Prototype"].includes(item.uiSubtype||"")||!!item.uiKey?.startsWith("component.")||item.uiSourceComponent===true;
 const libraryItems=initialSource?items:items.filter(isLibraryItem);
 const isSpatialOwner=(item:Entity)=>!!item.uiKey?.startsWith("layout.")&&item.uiSourceComponent===true;
 const catalogueData:CatalogueCompositionData={discoverAvailable:!!(window.architect as unknown as {externalPreviewDiscover?:unknown}).externalPreviewDiscover,detail:nativeDetail,projectName,chrome,expanded:shellExpanded,query,archived,subtype,types:uiTypes,filters:[{label:"Surface",value:surface},{label:"Task",value:task},{label:"State",value:scenarioState},{label:"Viewport",value:viewport},{label:"Modality",value:modality}],items:libraryItems.map(e=>({id:e.id,name:e.name,type:(isSpatialOwner(e)?"Layout":e.uiSubtype||e.kind)+(e.status==="Retired"?" · Retired":""),layout:isSpatialOwner(e),matches:(surface||task||scenarioState||viewport||modality)?(e.usageMatches||[]).map(m=>m.directive+": "+m.context):[]})),selectedId:draft?.id,more:more!==null,busy,blocked,dirty,message,error};
 const labTabs=[{id:"catalogue:foundations",label:"Foundations",disabled:busy||dirty&&!foundations},{id:"catalogue:library",label:"Library",disabled:busy},{id:"catalogue:gallery",label:"Designs",disabled:busy||dirty&&!foundations},{id:"catalogue:runtime",label:"Runtime",disabled:busy||dirty&&!foundations}];
 function catalogueAction(id:string,value?:string|boolean){
  const v=typeof value==="string"?value:"";
  switch(id){
   case "create":create();break;
   case "catalogue:discover":{if(blocked||!canLeave())break;const next=fresh(projectId);clean();setDraft({...next,name:"Discovered UI",kind:"UI pattern",description:"Source-backed project UI acquisition.",model:{ui:{...newUiDesign("Prototype"),key:"prototype.ucs."+next.id,sourceReference:"auto:discover"}}});setDirty(true);setVisualMode("concept");setMessage("");setError("");break;}
   case "seed":void mutate("architecture.ui.seed",{},async result=>{setMessage("Imported "+result.created+" catalogue entries");await load();});break;
   case "transfer:design-pack":void transferCatalogue("design-pack");break;
   case "transfer:import":void transferCatalogue("import");break;
   case "transfer:export":void transferCatalogue("export");break;
   case "query":setQuery(v);break;
   case "archived":setArchived(v==="archived");if(v==="archived")setMapMode(false);break;
   case "subtype":setSubtype(v);break;
   case "filter:Surface":setSurface(v);break;
   case "filter:Task":setTask(v);break;
   case "filter:State":setScenarioState(v);break;
   case "filter:Viewport":setViewport(v);break;
   case "filter:Modality":setModality(v);break;
   case "more":if(more!==null)void load(more);break;
   case "record:visual":setVisualMode("preview");break;
   case "record:concept":setVisualMode("concept");break;
   case "record:details":setVisualMode("details");break;
   case "record:map":setVisualMode("details");setGraph(true);break;
   case "record:history":setVisualMode("details");void showHistory();break;
   case "record:archive":archiveEntity();break;
   case "record:save":void save();break;
   case "record:theme":if(v==="Current"||v==="Light"||v==="Dark")setNativeTheme(v);break;
   case "record:full":setNativeFull(true);break;
   case "catalogue:runtime":if(!runtime&&canLeave()){initialLab.current=false;clean();setGallery(false);setSourceCatalogue(false);setFoundations(false);setRuntime(true);}break;
   case "catalogue:foundations":if(!foundations&&canLeave()){setRuntime(false);initialLab.current=false;clean();setGallery(false);setSourceCatalogue(false);setFoundations(true);}break;
   case "catalogue:gallery":if(canLeave()){setRuntime(false);initialLab.current=false;setFoundations(false);setSourceCatalogue(false);clean();setGallery(true);}break;
   case "catalogue:library":if(canLeave()){setRuntime(false);initialLab.current=false;setFoundations(false);setSourceCatalogue(false);clean();setGallery(false);}break;
   case "catalogue:design":case "record:design":{
    if((id==="record:design"?(!nativeDetail||!draft):!!draft)||blocked||!canLeave())break;
    try{const source=linkCompositionSource(catalogueComposition({...catalogueData,viewport:{width:Math.max(320,window.innerWidth),height:Math.max(240,window.innerHeight)}})),next=fresh(projectId);const name=("Design — "+(draft?.name||"Lab catalogue")).slice(0,256);clean();setDraft({...next,name,kind:"UI pattern",description:"Editable source composition acquired from the native Lab screen.",model:{ui:{...newUiDesign("Prototype"),...source,key:"prototype.ucs."+next.id}}});setDirty(true);setVisualMode("concept");setNativeFull(false);setMessage("");setError("");}catch(e){setError(err(e));}break;}

   default:if(id.startsWith("select:")&&items.some(e=>e.id===id.slice(7)))void select(id.slice(7));break;
  }
 }
 const catalogueSource=domain==="ui"?catalogueComposition({...catalogueData,items:catalogueData.items.filter(item=>items.some(entity=>entity.id===item.id&&isLibraryItem(entity))),detail:undefined,selectedId:undefined,dirty:false}):undefined;

 // Only the isolated Lab preload supplies this receiver. It exports the same
 // production composition used by the Library without opening an editor.
 useEffect(()=>{
  if(domain!=="ui"||runtime||foundations||gallery||dirty||(!nativeDetail&&draft))return;
  const fixture=(window as unknown as {__uxLabFixture?:{catalogueSource?:(source:string)=>void}}).__uxLabFixture;
  if(!fixture?.catalogueSource)return;
  const source=catalogueComposition({...catalogueData,viewport:{width:window.innerWidth,height:window.innerHeight}});
  fixture.catalogueSource(exportCompositionSource(source.frames![0],source.nodes));
 });
 if(runtime)return <WorkspacePage title="Lab" className="architecture-dialog" onClose={onClose} canLeave={canLeave}
  tabs={{label:"Lab views",active:"catalogue:runtime",tabs:labTabs,onSelect:id=>catalogueAction(id)}}>
  <LabRuntime key={projectId} projectId={projectId} onDirty={setDirty} onOpenLibrary={id=>{if(canLeave()){setRuntime(false);setGallery(false);setFoundations(false);void select(id);}}}/>
 </WorkspacePage>;
 if(foundations)return <WorkspacePage title="Lab" className="architecture-dialog" onClose={onClose} canLeave={canLeave} closeDisabled={busy}
  tabs={{label:"Lab views",active:"catalogue:foundations",tabs:labTabs,onSelect:id=>catalogueAction(id)}}>
  <Foundations key={projectId} projectId={projectId} dark={chrome.darkTheme} onDirty={setDirty} onBusy={setBusy}/>
 </WorkspacePage>;
 if(gallery&&!entityEditing){
  const cards=(designIndex.ready?designIndex.visible:visibleGalleryRecords).filter(item=>designType==="All"||(item.uiSubtype==="Study")===(designType==="Studies"));

  const tools=
   <Layout className="lab-gallery-tools">
     <Layout className="lab-search"><Icon name="search"/><FieldInput data-architect-id="lab.design-search" aria-label="Search designs" placeholder="Search designs" value={galleryQuery} onChange={e=>{galleryLoad.current++;setGalleryQuery(e.target.value)}}/></Layout>
     <Layout className="lab-filter">{["All","Screens","Studies"].map(t=><Button key={t} data-architect-id="lab.filter" data-architect-instance={t} aria-pressed={designType===t} onClick={()=>setDesignType(t)}>{t}</Button>)}</Layout>
     <Layout className="lab-gallery-end"><Button presentation="icon" aria-label="List view" aria-pressed={listDesigns} onClick={()=>setListDesigns(v=>!v)}><Icon name="menu"/></Button></Layout>
    </Layout>;
  const content=
   <Layout className="workspace-content gallery-content">
    {galleryError&&<Layout className="context-tools"><Text role="alert">{galleryError}</Text><Button icon="refresh" onClick={()=>setGalleryEpoch(v=>v+1)}>Retry</Button></Layout>}
    {draft?.model?.ui&&draft.revision?<DesignViewer key={projectId+":"+draft.id} id={draft.id} projectId={projectId} name={draft.name} revision={draft.revision} value={draft.model.ui} onDeleted={()=>{clean();setGalleryEpoch(v=>v+1);}} onOpenSource={id=>void select(id)} onBack={()=>{if(canLeave())clean();}}/>:cards.length?<Layout className="lab-gallery-content"><Layout className={listDesigns?"gallery-grid lab-grid-list":"gallery-grid"}>{cards.map(item=>{
     const reference=galleryReferences[item.id];
     const sameScope=reference?.projectId===projectId&&reference.theme===galleryTheme?reference:undefined;
     const current=sameScope?.revision===item.revision?sameScope:undefined;
     const pending=galleryQueue.some(entry=>entry.projectId===projectId&&entry.id===item.id&&entry.revision===item.revision&&entry.theme===galleryTheme);
     const preview=current?.image||(!current&&sameScope?.generated?sameScope.image:undefined),design=current?.design;
     const previewState=current?.status==="stale"||current?.status==="unavailable"?current.status:!current&&preview?"stale":pending?"loading":undefined;
     return designIndex.card(item.id,<SelectableCard key={projectId+":"+item.id+":"+item.revision+":"+galleryTheme} variant="gallery" title={item.name} icon="view" previewState={previewState}
      preview={preview?<PrototypeImage key={item.revision+":"+galleryTheme+":"+preview.hex.slice(-32)} variant="thumbnail" mime={preview.mime} hex={preview.hex} alt=""/>:design?<StudioPlayer value={design} theme="Current" presentationScreen={design.initialScreen||studioFrames(design)[0].name}/>:undefined}
      disabled={busy} onVisible={()=>queueGalleryReference(item)} onSelect={()=>void select(item.id)}>

     </SelectableCard>);
    })}</Layout></Layout>:!galleryError&&<WorkspaceEmpty icon="lab" message={!galleryPages.Study?"Loading designs":galleryQuery?"No matching designs":"No designs yet"} loading={!galleryPages.Study}/>}
    {!draft&&!designIndex.ready&&(["Study","Prototype"] as const).map(subtype=>galleryPages[subtype]?.nextOffset!=null&&<Button icon="down" key={subtype} disabled={galleryPaging} onClick={()=>void moreGallery(subtype)}>{subtype==="Study"?"More studies":"More designs"}</Button>)}
    {error&&<Text role="alert">{error}</Text>}
   </Layout>;
  return <WorkspacePage title="Lab" className="architecture-dialog" onClose={onClose} canLeave={canLeave} closeDisabled={busy}
   tabs={{label:"Lab views",active:"catalogue:gallery",tabs:labTabs,onSelect:id=>catalogueAction(id)}}
   >
   {designIndex.inspector}
   {draft?content:<MasterDetail label="Designs" className="lab-design-index" indexLabel="Designs index" detailLabel="Design gallery" railScope={workspaceIndexRailScope}
    indexHeader={ctx=><><Text as="strong">Designs</Text>{designIndex.tools}<Button presentation="icon" aria-label="Hide designs index" onClick={ctx.toggleIndex}><Icon name="previous"/></Button></>}
    index={ctx=>designIndex.index(ctx)}
    detailHeader={ctx=><>{!ctx.indexVisible&&<Button presentation="icon" aria-label="Show designs index" onClick={ctx.showIndex}><Icon name="next"/></Button>}{tools}</>}>
    {content}
   </MasterDetail>}
  </WorkspacePage>;
 }
 if(domain==="ui"&&!initialSource&&!dirty&&!entityEditing){
  // Keep the editable UCS projection available alongside the grouped library.
  if(sourceCatalogue&&(nativeDetail||!draft)){
   const page=catalogueComposition(catalogueData,"page");
   return renderComposition({frame:page.frames![0],nodes:page.nodes,controlled:true,onAction:catalogueAction,pageRuntime:{onClose,canLeave,closeDisabled:busy}});
  }
  const actions=[
   ["library:source","Source catalogue"],
   ...(!draft?[["create","New component"],["catalogue:design","Design catalogue from source"],["seed","Import native components"],["transfer:design-pack","Import Architect screen library"],["transfer:import","Import catalogue"],["transfer:export","Export catalogue"],...(catalogueData.discoverAvailable?[["catalogue:discover","Discover UI"]]:[])]:
   [...(nativeDetail?[["record:design","Design component from source"]]:[]),["library:edit","Edit component"],["library:history","History"],["record:archive","Archive"]]),
   ["archived",archived?"Show active":"Show archived"]
  ].map(([id,label])=>({id,label,icon:"menu" as const,run:()=>{
    if(id==="library:source"){clean();setSourceCatalogue(true);return}
    if(id==="archived"){clean();catalogueAction(id,archived?"active":"archived");return}
    if(id==="library:edit"||id==="library:history"){setVisualMode("details");setEntityEditing(true);if(id==="library:history")void showHistory();return}
    catalogueAction(id)
  }}));
  return <WorkspacePage title="Lab" className="architecture-dialog" onClose={onClose} canLeave={canLeave}
   tabs={{label:"Lab views",active:"catalogue:library",tabs:labTabs,onSelect:catalogueAction}}>
   <LabLibrary archived={archived} onReload={()=>void load()} projectId={projectId} dark={chrome.darkTheme} records={libraryItems} query={query} onQuery={setQuery}
    selected={draft?.model?.ui?{id:draft.id,name:draft.name,key:draft.model.ui.key}:undefined}
    onSelect={(id,edit)=>void select(id,edit)} onClear={clean} tools={<ActionMenu label="Library actions" disabled={blocked} actions={actions}/>}
    more={more!==null&&<Button icon="down" onClick={()=>void load(more)}>More components</Button>}>
    {error&&<Text role="alert">{error}</Text>}
    {draft?.model?.ui&&draft.revision?<DesignViewer key={projectId+":"+draft.id} id={draft.id} projectId={projectId} name={draft.name} revision={draft.revision} value={draft.model.ui} onDeleted={()=>{clean();void load();}} onOpenSource={id=>void select(id)}/>:<WorkspaceEmpty icon="library" message={items.length?"Select a component":"No matching components"}/>}
   </LabLibrary>
  </WorkspacePage>;
 }
 const labEditor=domain==="ui"&&entityEditing;
 const catalogueRail=domain==="ui"?catalogueComposition(catalogueData,"rail"):undefined;
 return <WorkspacePage title={domain==="ui"?"Lab":"Architecture"} className="architecture-dialog" onClose={onClose} canLeave={canLeave} closeDisabled={busy}
  tabs={domain==="model"?{
   label:"Architecture views",active:mapMode?"map":"records",
   tabs:[{id:"map",label:"Map",icon:"map",disabled:busy},{id:"records",label:"Records",icon:"library",disabled:busy}],
   onSelect(id){if(id==="records")setMapMode(false);else if(canLeave()){clean();setArchived(false);setMapEditing(false);setMapMode(true);}}
  }:{label:"Lab views",active:gallery?"catalogue:gallery":"catalogue:library",tabs:labTabs,onSelect:id=>catalogueAction(id)}}
  headerActions={domain==="model"&&<ButtonGroup label="Architecture actions">
   <Button presentation="icon" aria-label="Repository" icon="studio" onClick={onOpenRepository}/><Button presentation="icon" aria-label="GitHub" icon="github" onClick={onOpenGithub}/>
   {mapMode&&<>
   <Button presentation="icon" aria-label={mapRailHidden?"Show entity list":"Hide entity list"} title={mapRailHidden?"Show entity list":"Hide entity list"} aria-pressed={!mapRailHidden} onClick={()=>setMapRailHidden(v=>!v)}><Icon name="menu"/></Button>
   <Button presentation="icon" aria-label={mapEditing?"Explore map":"Edit map"} variant={mapEditing?"primary":"secondary"} icon={mapEditing?"view":"edit"} aria-pressed={mapEditing} disabled={busy} onClick={()=>setMapEditing(v=>!v)}/>
   </>}
  </ButtonGroup>}>
 <Layout className={labEditor||mapMode&&mapRailHidden?"arch-layout arch-map-wide":"arch-layout"}>{labEditor?null:catalogueRail?renderComposition({frame:catalogueRail.frames![0],nodes:catalogueRail.nodes,controlled:true,onAction:catalogueAction}):<Layout as="section" aria-label="Architecture records" className="arch-list" hidden={domain==="model"&&mapMode&&mapRailHidden}>
 <CollectionHeader label={domain==="ui"?"Lab catalogue":"Entities"} addLabel="New entity" onAdd={create} disabled={blocked}>{domain==="ui"&&<Button presentation="icon" title="Import Architect UI catalogue" aria-label="Import Architect UI catalogue" disabled={blocked||dirty} onClick={()=>void mutate("architecture.ui.seed",{},async v=>{setMessage("Imported "+v.created+" catalogue entries");await load();})}><Icon name="library"/></Button>}{domain==="ui"&&<ActionMenu label="Catalogue transfer" disabled={blocked||dirty} actions={[{id:"design-pack",label:"Import Architect screen library",icon:"library",run:()=>void transferCatalogue("design-pack")},{id:"import",label:"Import catalogue bundle",icon:"file",run:()=>void transferCatalogue("import")},{id:"export",label:"Export catalogue bundle",icon:"copy",run:()=>void transferCatalogue("export")}]}/>}</CollectionHeader>
 <FieldLabel className="search"><Icon name="search"/><FieldInput aria-label={domain==="ui"?"Search Lab":"Search architecture"} placeholder={domain==="ui"?"Search Lab":"Search architecture"} value={query} onChange={e=>setQuery(e.target.value)}/></FieldLabel>
 <FieldSelect className="collection-filter" aria-label="Archived entities" disabled={busy} value={archived?"archived":"active"} onChange={e=>{setArchived(e.target.value==="archived");if(e.target.value==="archived")setMapMode(false);}}><FieldOption value="active">Active entities</FieldOption><FieldOption value="archived">Archived entities</FieldOption></FieldSelect>
 {domain==="ui"&&<><FieldSelect aria-label="Lab subtype filter" value={subtype} onChange={e=>setSubtype(e.target.value)}><FieldOption value="">All Lab types</FieldOption>{uiTypes.map(k=><FieldOption key={k}>{k}</FieldOption>)}</FieldSelect><AccordionSection label="Usage filters"><FieldLabel>Surface<FieldInput aria-label="Usage surface filter" value={surface} onChange={e=>setSurface(e.target.value)}/></FieldLabel><FieldLabel>Task<FieldInput aria-label="Usage task filter" value={task} onChange={e=>setTask(e.target.value)}/></FieldLabel><FieldLabel>State<FieldInput aria-label="Usage state filter" value={scenarioState} onChange={e=>setScenarioState(e.target.value)}/></FieldLabel><FieldLabel>Viewport<FieldInput aria-label="Usage viewport filter" value={viewport} onChange={e=>setViewport(e.target.value)}/></FieldLabel><FieldLabel>Modality<FieldInput aria-label="Usage modality filter" value={modality} onChange={e=>setModality(e.target.value)}/></FieldLabel></AccordionSection></>}
 {items.map(e=><ListRow key={e.id} selected={draft?.id===e.id} disabled={busy} onClick={()=>select(e.id)}><Text as="strong">{e.name}</Text><Text as="small">{e.uiSubtype||e.kind}{domain!=="ui"?" · "+e.status:e.status==="Retired"?" · Retired":""}</Text>{domain==="ui"&&(surface||task||scenarioState||viewport||modality)&&e.usageMatches?.map((m,i)=><Text as="small" key={i}>{m.directive}: {m.context}</Text>)}</ListRow>)}
 {more!==null&&<Button icon="down" onClick={()=>load(more)}>More entities</Button>}{query&&!items.length&&<Text as="p" className="muted">No results</Text>}</Layout>}
 <Layout as="section" className="arch-detail">{domain==="model"&&mapMode?<ArchitectureMapView memory={mapMemory.current} projectId={projectId} query={query} onQuery={setQuery} railHidden={mapRailHidden} editing={mapEditing} onOpen={id=>void select(id)} onBusy={v=>{action.current=v;setBusy(v);}} onChanged={()=>void load()}/>:draft&&domain==="model"&&!entityEditing?<><RecordToolbar label={draft.archived?"Archived entity":"Entity"}><Button presentation="icon" icon="edit" aria-label={draft.archived?"Entity history and restore":"Edit entity"} onClick={()=>setEntityEditing(true)}/></RecordToolbar>
 <RecordBody reading><Layout className="task-article"><Text as="h2">{draft.name}</Text>
  <Layout className="task-metadata">{[["Type",draft.kind],["Status",draft.status],["Revision",draft.revision],["Visibility",draft.archived?"Archived":"Active"]].map(([label,value])=><Layout key={label}><Text as="small">{label}</Text><Text as="strong">{value}</Text></Layout>)}</Layout>
  {draft.description&&<Layout className="task-objective"><Text as="h3">Description</Text><MarkdownView source={draft.description} label="Entity description"/></Layout>}
  {edges.length>0&&<Layout className="task-relations"><AccordionSection label="Relationships" icon="link">
  {edges.map(edge=>{const target=edge.fromId!==draft.id?edge.from:edge.target;const name=target?.name??edge.source?.path??edge.relation;const navigate=()=>{if(edge.targetKind==="entity"&&target)void select(target.id);else if(edge.targetKind==="note")void inspectNote(edge);else if(edge.targetKind==="source")void inspect(edge);else openExternal(edge);};return <ListRow key={edge.id} onClick={navigate} disabled={busy}><Text as="strong">{name}</Text><Text as="small">{edge.fromId===draft.id?"Outgoing":"Incoming"} · {edge.relation}</Text></ListRow>;})}</AccordionSection></Layout>}</Layout>
  {edgeMore!==null&&<Button icon="down" variant="link" disabled={busy} onClick={()=>void loadEdges(draft.id,edgeMore)}>More relationships</Button>}
  {note&&<Layout className="arch-block"><Text as="h3">{note.title}</Text><MarkdownView source={note.body} label="Related Knowledge record"/><Button icon="next" onClick={()=>{if(canLeave())onOpenNote(note.id,note.archived);}}>Open Knowledge record</Button></Layout>}
  {inspection&&<Layout className="arch-block"><Text as="h3">{inspection.result.source.path}</Text><Text as="p">{inspection.result.state}</Text>{inspection.result.text&&<Text as="pre" className="arch-source">{inspection.result.text}</Text>}</Layout>}
 </RecordBody></>:draft?<><RecordToolbar label={(draft.archived?"Archived":draft.revision?"Revision "+draft.revision:"New entity")+(dirty?" · Unsaved":"")}>
 {labEditor&&<Button presentation="icon" aria-label={gallery?"Back to design gallery":"Back to Library"} disabled={busy} onClick={()=>{if(canLeave()){clean();setGalleryEpoch(v=>v+1);}}}><Icon name="previous"/></Button>}
 {domain==="ui"&&<><Button aria-pressed={visualMode==="preview"} onClick={()=>setVisualMode("preview")}><Icon name="view"/>Visual</Button>{draft.model?.ui?.subtype==="Prototype"&&<Button aria-pressed={visualMode==="concept"} onClick={()=>setVisualMode("concept")}><Icon name="lab"/>Concept</Button>}<Button aria-pressed={visualMode==="details"} onClick={()=>setVisualMode("details")}><Icon name="document"/>Details</Button></>}
 {draft.revision&&domain==="ui"&&visualMode!=="details"&&<ActionMenu label="Record actions" disabled={blocked} actions={[{id:"map",label:"Relationships map",icon:"map",run:()=>{setVisualMode("details");setGraph(true);}},{id:"history",label:"Entity history",icon:"clock",run:()=>{setVisualMode("details");void showHistory();}},{id:"archive",label:draft.archived?"Restore entity":"Archive entity",icon:"archive",run:archiveEntity}]}/>}
 {draft.revision&&(domain!=="ui"||visualMode==="details")&&<><Button icon="map" onClick={()=>{setVisualMode("details");setGraph(v=>!v);}}>{graph?"Hide map":"Show map"}</Button><Button presentation="icon" aria-label="Entity history" title="Entity history" disabled={blocked} onClick={()=>{setVisualMode("details");if(history)setHistory(null);else void showHistory();}}><Icon name="clock"/></Button><Button presentation="icon" title={draft.archived?"Restore entity":"Archive entity"} aria-label={draft.archived?"Restore entity":"Archive entity"} disabled={blocked} onClick={archiveEntity}><Icon name="folder"/></Button></>}
 {!draft.archived&&<Button variant="primary" disabled={blocked||!draft.name.trim()||(!dirty&&!!draft.revision)} onClick={save}><Icon name="save"/>Save entity</Button>}</RecordToolbar>{domain==="ui"&&visualMode!=="details"&&draft.model?.ui?<UiVisualView key={draft.id+":"+visualMode} projectId={projectId} sourceDocuments={catalogueSource?[catalogueSource]:[]} name={draft.name} value={draft.model.ui} concept={visualMode==="concept"&&draft.model.ui.subtype==="Prototype"} disabled={blocked||draft.archived} onChange={ui=>field("model",{...draft.model,ui})}/>:<RecordBody>

 <FieldGroup className="record-editor" disabled={blocked||draft.archived}><RecordTitleInput label="Architecture name" value={draft.name} onChange={v=>field("name",v)} maxLength={256}/>
 <Layout className="arch-fields"><FieldLabel className="edit-label">Type<FieldSelect aria-label="Architecture type" disabled={domain==="ui"} value={draft.kind} onChange={e=>{if(draft.model&&Object.keys(draft.model).length&&!confirm("Changing the entity type replaces its structured model. Continue?"))return;field("kind",e.target.value);field("model",{});}}>{types.filter(k=>domain==="ui"?k==="UI pattern":k!=="UI pattern").map(k=><FieldOption key={k}>{k}</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel className="edit-label">Lifecycle<FieldSelect aria-label="Architecture lifecycle" value={draft.status} onChange={e=>field("status",e.target.value)}>{states.map(k=><FieldOption key={k}>{k}</FieldOption>)}</FieldSelect></FieldLabel></Layout>
 <FieldLabel className="edit-label">Description<FieldTextArea aria-label="Architecture description" value={draft.description} onChange={e=>field("description",e.target.value)} maxLength={16384}/></FieldLabel> {draft.revision&&graph&&<Layout className="arch-map" aria-label="Current relationship neighborhood"><Layout className="arch-map-column"><Text className="eyebrow">Incoming</Text>{edges.filter(e=>e.fromId!==draft.id).map(e=><GraphNodeCard key={e.id} label={e.from.name} kind={e.relation+" →"} selected={false} onClick={()=>select(e.from.id)} disabled={busy}/>)}</Layout><GraphNodeCard label={draft.name} kind={draft.kind} selected disabled state={{label:draft.status,tone:draft.status==="Implemented"?"success":draft.status==="Retired"?"neutral":"info"}}/><Layout className="arch-map-column"><Text className="eyebrow">Outgoing</Text>{edges.filter(e=>e.fromId===draft.id).map(e=><GraphNodeCard key={e.id} label={e.target?.name||e.source?.symbol||e.source?.path||"Unresolved target"} kind={"→ "+e.relation} selected={false} disabled={busy||e.archived&&e.targetKind==="source"} uncertain={e.attachmentChanged===true} onClick={()=>e.targetKind==="entity"&&e.target?select(e.target.id):e.targetKind==="note"?inspectNote(e):e.targetKind==="source"?inspect(e):openExternal(e)}/>)}</Layout><Text as="small" className="muted arch-map-caption">Current page only · declared relationships</Text></Layout>}
 <ArchitectureModel key={draft.id} projectId={projectId} kind={draft.kind} model={draft.model||{}} onChange={m=>field("model",m)} disabled={blocked||draft.archived}/></FieldGroup>
 {history&&<Layout className="arch-block"><Text as="h2">Entity revisions</Text>{history.items.map(v=><AccordionSection key={v.revision} label={`r${v.revision} · ${v.name} · ${v.status}`}><Text as="p">{v.description}</Text>{v.model?.ui?.subtype==="Prototype"&&<UiPrototypePreview projectId={projectId} value={v.model.ui}/>} {v.model&&Object.keys(v.model).length>0&&<Text as="pre">{JSON.stringify(v.model,null,2)}</Text>}</AccordionSection>)}{history.nextOffset!==null&&<Button icon="down" onClick={()=>showHistory(history.nextOffset!)}>More revisions</Button>}</Layout>}
 {draft.revision&&<Layout className="arch-block"><Layout className="context-tools"><Text as="h2">Relationships</Text><FieldLabel className="arch-check"><FieldInput type="checkbox" checked={oldEdges} onChange={e=>{setOldEdges(e.target.checked);setEdges([]);void loadEdges(draft.id,0,e.target.checked);}}/> Archived</FieldLabel>{!draft.archived&&!oldEdges&&<>{draft.model?.ui?.sourceReference&&<Button icon="link" disabled={blocked||dirty} onClick={()=>void linkDeclaredSource()}>Link declared source</Button>}<Button icon="add" disabled={blocked||dirty} onClick={()=>setAdding(true)}>Add relationship</Button></>}</Layout>

 {edges.map(e=>{const incoming=e.fromId!==draft.id;const target=incoming?e.from:e.target;const label=e.targetKind==="source"?(e.source?.symbol?e.source.symbol+" · "+e.source.path:e.source?.path):target?.name;
 return <Layout key={e.id} className="arch-edge"><Layout><Text as="strong">{label}</Text><Text as="small">{incoming?"Incoming":"Outgoing"} · {e.relation} · {e.targetKind}{e.cardinality?" · "+e.cardinality.from+" ↔ "+e.cardinality.to:""}{target?.archived||e.from.archived?" · archived endpoint":""}{e.attachmentChanged?" · attachment changed":""}</Text>{e.rationale&&<Text as="p">{e.rationale}</Text>}</Layout>
 <Layout className="arch-edge-actions">{e.targetKind==="entity"&&target&&<Button icon="next" disabled={busy} onClick={()=>select(target.id)}>Open entity</Button>}{e.targetKind==="note"&&<Button icon="view" disabled={busy} onClick={()=>inspectNote(e)}>Inspect note</Button>}{e.targetKind==="source"&&!e.archived&&<Button icon="check" disabled={busy} onClick={()=>inspect(e)}>Verify source</Button>}{(e.targetKind==="document"||e.targetKind==="section"||e.targetKind==="work")&&<Button icon="next" disabled={busy} onClick={()=>openExternal(e)}>Open {e.targetKind==="section"?"section":e.targetKind==="document"?"document":"work item"}</Button>}<Button icon="archive" disabled={blocked} onClick={()=>archiveEdge(e)}>{e.archived?"Restore link":"Archive link"}</Button></Layout></Layout>})}
 {!edges.length&&<Text as="p" className="muted">No relationships in this view.</Text>}{edgeMore!==null&&<Button icon="down" onClick={()=>loadEdges(draft.id,edgeMore)}>More relationships</Button>}
 </Layout>}
 {adding&&<RelationshipForm projectId={projectId} entity={draft} onSaved={()=>{setAdding(false);setMessage("Relationship saved");void loadEdges(draft.id);}} onCancel={()=>setAdding(false)} onBusy={v=>{action.current=v;setBusy(v);}}/>}
 {inspection&&<Layout className="arch-block"><Layout className="context-tools"><Text as="strong">{inspection.result.source.path}</Text><Button icon="close" onClick={()=>setInspection(null)}>Close source</Button></Layout><Text as="p">{inspection.result.state==="verified"?"Fingerprint verified · exact source range":inspection.result.state==="attachment-changed"?"Attachment changed. Relink against the intended source.":inspection.result.state==="changed"?"Source changed. The historical reference is retained; relink after reviewing the new code.":"Source unavailable."}</Text>{inspection.result.text!==undefined&&<Text as="pre" className="arch-source">{inspection.result.text}</Text>}{inspection.result.nextOffset!=null&&<Button icon="next" onClick={()=>inspect(inspection.edge,inspection.result.nextOffset!)}>Next source window</Button>}</Layout>}
 {note&&<Layout className="arch-block"><Layout className="context-tools"><Text as="strong">{note.title}</Text><Button icon="next" onClick={()=>{if(canLeave())onOpenNote(note.id,note.archived);}}>Open Knowledge record</Button><Button icon="close" onClick={()=>setNote(null)}>Close note</Button></Layout><Text as="p">{note.summary}</Text><Text as="pre" className="arch-source">{note.body}</Text></Layout>}
 </RecordBody>}</>:<WorkspaceEmpty icon="map" message={items.length?"Select an entity":"No entities"}/>}
 {message&&<Text as="p" role="status">{message}</Text>}{error&&<Text as="p" role="alert">{error}</Text>}</Layout></Layout></WorkspacePage>
}
