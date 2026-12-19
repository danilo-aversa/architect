import {useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {Button} from "./Buttons.js";
import {Icon} from "./Icon.js";
import {TreeView,type TreeNode} from "./DataDisplay.js";
import {ModalWindow} from "./Feedback.js";
import {ContextMenu,type ContextMenuItem} from "./ContextMenu.js";

type Area="library"|"designs";
type Entry={id:string;folder?:string;parentId?:string|null;name:string;revision:string;classificationRevision:string;tags?:string[];favorite?:boolean;uiKey?:string;uiSourceComponent?:boolean;uiSubtype?:string;updatedAt?:string;duplicateName?:boolean};
type Page={indexRevision:string;items:Entry[];nextOffset:number|null};
type Snapshot={scope:string;revision:string;rows:Entry[]};
type Action="New folder"|"New component"|"New screen"|"Rename"|"Duplicate"|"Remove folder"|"Archive"|"Move to"|"Edit tags";
type Dialog={action:Action;row?:Entry;parent?:string;revision:string};
type Pane={compact:boolean;showDetail:()=>void};
const uid=()=>crypto.randomUUID();

export function useLabIndex(projectId:string,profile:Area,enabled:boolean,search:string,onSelect:(id:string)=>void,onChange:(id:string,action:string)=>void){
 const scope=projectId+":"+profile;
 const [snapshot,save]=useState<Snapshot>(),[epoch,reload]=useState(0),[error,fail]=useState("");
 const [folder,choose]=useState(""),[favorites,star]=useState(false),[tag,filter]=useState(""),[local,restrict]=useState(false);
 const [dialog,open]=useState<Dialog>(),[value,input]=useState(""),[busy,setBusy]=useState(false);
 const pending=useRef(false);
 useEffect(()=>{choose("");star(false);filter("");restrict(false);open(undefined);fail("");},[scope]);
 useEffect(()=>{
  if(!enabled)return;
  let live=true;
  const refresh=async()=>{
   let offset:number|null=0,revision:string|undefined;
   const rows:Entry[]=[];
   do{
    const page:Page=await window.architect.call("project.query",{projectId,view:"lab",profile,limit:100,offset,budgetBytes:32768});
    if(!live||!page?.items)return;
    if(page.nextOffset!=null&&page.nextOffset<=offset)throw Error("Unable to load additional Lab items");
    if(revision!==undefined&&revision!==page.indexRevision){reload(n=>n+1);return;}
    revision=page.indexRevision;rows.push(...page.items);offset=page.nextOffset;
   }while(offset!=null);
   if(live)save({scope,revision,rows});
  };
  void refresh().catch(e=>{if(live)fail(String(e));});
  const off=window.architect.onArchitectureChanged(v=>{if(v.projectId===projectId)reload(n=>n+1);});
  return()=>{live=false;off();};
 },[scope,enabled,epoch]);
 const current=enabled&&snapshot?.scope===scope?snapshot:undefined;
 const rows=useMemo(()=>current?.rows||[],[current]);
 const lookup=useMemo(()=>new Map(rows.map(v=>[v.id,v])),[rows]);
 const folders=rows.filter(v=>v.folder);
 const tags=[...new Set(rows.flatMap(r=>r.tags||[]))].sort();
 const active=lookup.get(folder)?.folder?folder:"";
 const q=search.trim().toLowerCase();
 const root=q&&!local?"":active;
 function path(id:string){
  const chain:string[]=[];
  let row=lookup.get(id);
  while(row&&chain.length<65){chain.unshift(row.name);row=lookup.get(row.parentId||"");}
  return chain.join(" / ");
 }
 const matches=(r:Entry,inFavorite:boolean)=>(!favorites||inFavorite||r.favorite)&&(!tag||r.tags?.includes(tag))&&(!q||[r.name,r.uiKey,...(r.tags||[])].some(v=>v?.toLowerCase().includes(q)));
 const children=new Map<string,Entry[]>();
 for(const row of rows){
  const key=row.parentId||"";
  if(!children.has(key))children.set(key,[]);
  children.get(key)!.push(row);
 }
 const visible:Entry[]=[];
 function tree(parent:string,inScope:boolean,inFavorite=false):TreeNode[]{
  const result:TreeNode[]=[];
  for(const r of children.get(parent)||[]){
   const inside=inScope||r.id===root;
   if(r.folder){
    const kids=tree(r.id,inside,inFavorite||!!r.favorite);
    if(kids.length||(!q&&!tag&&!favorites)||inside&&matches(r,inFavorite))result.push({id:r.id,label:r.name,group:true,children:kids,defaultExpanded:false});
   }else if(matches(r,inFavorite)&&(!q||inside)){
    result.push({id:r.id,label:r.name,icon:r.favorite?"star":"file"});
    if(inside)visible.push(r);
   }
  }
  return result;
 }
 const nodes=tree("",!root);
 function begin(action:Action,row?:Entry,parent?:string){
  fail("");open({action,row,parent,revision:current?.revision||"0"});
  input(action==="Rename"?row!.name:action==="Duplicate"?row!.name+" copy":action==="Edit tags"?row?.tags?.join(", ")||"":action==="Move to"?row?.parentId||"":"");
 }
 async function run(op:string,id:string,fields:Record<string,unknown>,create?:string){
  if(pending.current||!current)return;
  pending.current=true;setBusy(true);fail("");
  const operations:Record<string,unknown>[]=[];
  if(create)operations.push({op:"entity.create",id,name:create,kind:"UI pattern",status:"Planned",description:"",model:{ui:{subtype:profile==="library"?"Component":"Prototype",key:(profile==="library"?"component.":"prototype.")+id,provenance:"Declared",nodes:[]}}});
  operations.push({op:"lab."+op,id,profile,indexRevision:dialog?.revision??current.revision,...fields});
  try{
   await window.architect.call("project.edit",{projectId,requestId:uid(),operations});
   open(undefined);onChange(id,create?"new":op);
   if(op==="folder"){choose(id);star(false);filter("");}
   if(op==="remove"&&id===folder)choose(lookup.get(id)?.parentId||"");
  }catch(e){fail(String(e));}
  finally{pending.current=false;setBusy(false);reload(n=>n+1);}
 }
 function submit(){
  if(!dialog)return;
  const {action,row:r,parent}=dialog,name=value.trim(),id=r?.id||uid(),revision=r?.revision;
  switch(action){
   case "New folder":return run("folder",id,{name,parentId:parent||null});
   case "New screen":case "New component":return run("move",id,{parentId:parent||null},name);
   case "Move to":return run("move",id,{parentId:value||null});
   case "Edit tags":return run("tags",id,{classificationRevision:r!.classificationRevision,tags:name.split(",").map(t=>t.trim()).filter(Boolean)});
   case "Rename":return run("rename",id,{name,revision});
   case "Duplicate":return run("duplicate",id,{name,revision,newId:uid()});
   default:return run("remove",id,{revision});
  }
 }
 const createLabel=profile==="library"?"New component":"New screen";
 function menu(id:string):ContextMenuItem[]{
  const r=lookup.get(id)!;
  const action=(a:Action,icon:"add"|"folder"|"edit"|"copy"|"archive"|"remove"|"next",danger=false):ContextMenuItem=>({kind:"action",id:a,label:a,icon,danger,run:()=>begin(a,r,r.id)});
  const actions:ContextMenuItem[]=[];
  if(r.folder){
   actions.push({kind:"action",id:"child",icon:"folder",label:"New subfolder",run:()=>begin("New folder",undefined,id)},{kind:"action",id:"create",icon:"add",label:createLabel,run:()=>begin(createLabel,undefined,id)});
  }else actions.push({kind:"action",id:"edit",icon:"edit",label:"Edit",run:()=>onChange(id,"edit")},action("Edit tags","edit"));
  actions.push({kind:"action",id:"favorite",icon:"star",label:r.favorite?"Remove from favorites":"Add to favorites",run:()=>void run("favorite",id,{favorite:!r.favorite})},action("Rename","edit"),action("Move to","next"),action("Duplicate","copy"),{kind:"separator",id:"divider"},action(r.folder?"Remove folder":"Archive",r.folder?"remove":"archive",true));
  return actions;
 }
 function move(id:string,dest:string,after:boolean,inside?:boolean){
  if(!lookup.has(id))return;
  const parentId=dest==="unfiled"?null:inside?dest:lookup.get(dest)?.parentId||null;
  void run("move",id,{parentId,...(!inside&&dest!=="unfiled"?{[after?"afterId":"beforeId"]:dest}:{})});
 }
 const tools=current&&<>
  <Button presentation="icon" aria-label="New folder" onClick={()=>begin("New folder",undefined,active)}><Icon name="folder"/></Button>
  <Button presentation="icon" aria-label={createLabel} onClick={()=>begin(createLabel,undefined,active)}><Icon name="add"/></Button>
 </>;
 function validDestination(candidate:Entry){
  let row:Entry|undefined=candidate;
  while(row){
   if(row.id===dialog?.row?.id)return false;
   row=lookup.get(row.parentId||"");
  }
  return true;
 }
 const destructive=dialog?.action==="Archive"||dialog?.action==="Remove folder";
 const inspector=dialog&&<ModalWindow open title={dialog.action} closeDisabled={busy} onClose={()=>open(undefined)} footer={<>
  <Button disabled={busy} onClick={()=>open(undefined)}>Cancel</Button>
  <Button variant={destructive?"danger":"primary"} disabled={busy||!destructive&&dialog.action!=="Edit tags"&&dialog.action!=="Move to"&&!value.trim()} onClick={()=>void submit()}>{destructive?dialog.action:"Save"}</Button>
 </>}>
  {destructive?<p>{dialog.action==="Archive"?"Archive "+dialog.row?.name+"?":"Remove "+dialog.row?.name+" and move its contents to the parent folder?"}</p>:dialog.action==="Move to"?
   <select className="lab-select" aria-label="Destination folder" value={value} onChange={e=>input(e.target.value)}><option value="">Root</option>{folders.filter(validDestination).map(v=><option value={v.id} key={v.id}>{path(v.id)}</option>)}</select>:
   <label className="edit-label">{dialog.action==="Edit tags"?"Tags, separated by commas":"Name"}<input autoFocus className="wb-input" value={value} onChange={e=>input(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing&&(!destructive&&(value.trim()||dialog.action==="Edit tags")))void submit();}}/></label>}
  {dialog.action==="Edit tags"&&<div className="lab-tag-list">{tags.map(t=><Button size="small" key={t} aria-pressed={value.split(",").map(s=>s.trim()).includes(t)} onClick={()=>{
   const list=value.split(",").map(s=>s.trim()).filter(Boolean);input((list.includes(t)?list.filter(s=>s!==t):[...list,t]).join(", "));
  }}>{t}</Button>)}</div>}
  {error&&<p role="alert">{error}</p>}
 </ModalWindow>;
 function index(ctx:Pane,selected?:string){
  return <div className="lab-library-groups lab-index">
   <div className="lab-index-tools">
    <Button size="small" aria-pressed={!active&&!favorites&&!tag} onClick={()=>{choose("");star(false);filter("");restrict(false);if(ctx.compact&&profile==="designs")ctx.showDetail();}}>All</Button>
    <select aria-label="Filter by tag" className="lab-select" value={tag} onChange={e=>filter(e.target.value)}><option value="">All tags</option>{tags.map(t=><option key={t}>{t}</option>)}</select>
    <Button presentation="icon" aria-label="Favorites" aria-pressed={favorites} onClick={()=>star(!favorites)}><Icon name="star"/></Button>
   </div>
   {active&&<Button size="small" variant="link" aria-label="Search current folder" aria-pressed={local} onClick={()=>restrict(!local)} title={path(active)}>{local?"Search here":"Search all"} · {lookup.get(active)?.name}</Button>}
   {error&&!dialog&&<p role="alert">{error}</p>}
   <TreeView key={scope} storageKey={"lab.tree:"+scope} nodes={nodes} selected={selected||active} label={profile+" tree"} fileTree organizeFolders searching={!!q||favorites||!!tag}
    onMove={busy?undefined:move} recordMenu={menu} onSelect={id=>{
     const row=lookup.get(id)!;
     choose(row.folder?id:row.parentId||"");
     if(!row.folder)onSelect(id);
     if(ctx.compact&&(profile==="designs"||!row.folder))ctx.showDetail();
    }}/>
   {profile==="library"&&inspector}
  </div>;
 }
 function card(id:string,element:ReactNode){
  const entry=lookup.get(id);
  return entry?<ContextMenu key={id} label={entry.name} items={menu(id)} focusable={false} className="lab-card-menu"><div draggable onDragStart={event=>{event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("application/x-architect-lab",id);}}>{element}</div></ContextMenu>:element;
 }
 return {ready:!!current,rows,visible,tools,index,card,active:active?path(active):"",refresh:()=>reload(n=>n+1),error,inspector};
}
