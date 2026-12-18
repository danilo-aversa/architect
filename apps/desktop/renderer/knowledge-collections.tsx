import {type TreeNode,Button,FieldInput,FieldLabel,FieldOption,FieldSelect,Layout,ModalWindow,Text} from "./ui/index.js";
import {useEffect,useState} from "react";

export type KnowledgeCollection={shared?:boolean;id:string;name:string;parentId:string|null;revision:string};
type CollectionDraft=Omit<KnowledgeCollection,"revision"> & {revision?:string};
export type NoteCollectionPosition={collectionId:string|null;revision:string};

export function listKnowledgeCollections(projectId:string){
 return window.architect.call<{items:KnowledgeCollection[]}>("knowledge.collections.list",{projectId});
}

export function knowledgeCollectionOptions(items:KnowledgeCollection[]){
 const byId=new Map(items.map(item=>[item.id,item]));
 return items.map(item=>{
  const names=[item.name];
  let parent=item.parentId;
  while(parent&&names.length<6){
   const ancestor=byId.get(parent);
   if(!ancestor)break;
   names.unshift(ancestor.name);parent=ancestor.parentId;
  }
  return {...item,path:names.join(" / ")};
 }).sort((a,b)=>a.path.localeCompare(b.path));
}


export type IndexRecord={id:string;title:string;kind:string;collectionId:string|null;positionRevision:string};

export function orderedRecords(projectId:string,records:IndexRecord[]){
 try{
  const ids:string[]=JSON.parse(localStorage.getItem("architect-record-order:"+projectId)??"[]");
  const order=new Map(ids.map((id,i)=>[id,i]));
  return records.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
 }catch{return records;}
}

export function knowledgeCollectionTree(items:KnowledgeCollection[],records:IndexRecord[],busy:boolean,searching:boolean):TreeNode[]{
 const known=new Set(items.map(item=>item.id));
 const children=new Map<string|null,KnowledgeCollection[]>();
 const pages=new Map<string|null,TreeNode[]>();
 for(const item of items){
  const parent=item.parentId&&known.has(item.parentId)?item.parentId:null;
  const siblings=children.get(parent)??[];
  siblings.push(item);
  children.set(parent,siblings);
 }
 for(const record of records){
  const parent=record.collectionId&&known.has(record.collectionId)?record.collectionId:null;
  const siblings=pages.get(parent)??[];
  siblings.push({id:"record:"+record.id,label:record.title,icon:record.kind==="Decision"?"check":record.kind==="Event"?"clock":"file",disabled:busy});
  pages.set(parent,siblings);
 }
 function branch(parent:string|null):TreeNode[]{
  const result:TreeNode[]=[];
  for(const item of (children.get(parent)??[]).sort((a,b)=>a.name.localeCompare(b.name))){
   const content=[...branch(item.id),...(pages.get(item.id)??[])];
   if(!searching||content.length)result.push({id:item.id,label:item.name,group:true,children:content});
  }
  return result;
 }
 const roots=branch(null),loose=pages.get(null)??[];
 if(!items.length)return loose;
 if(loose.length)roots.push({id:"unfiled",label:"Unfiled",group:true,defaultExpanded:true,children:loose});
 return roots;
}

export function KnowledgeCollectionsDialog({projectId,items,onChange,onClose}:{
 projectId:string;items:KnowledgeCollection[];onChange:(items:KnowledgeCollection[])=>void;onClose:()=>void;
}){
 const [draft,setDraft]=useState<CollectionDraft>(()=>({id:crypto.randomUUID(),name:"",parentId:null}));
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const choices=knowledgeCollectionOptions(items);
 const byId=new Map(items.map(item=>[item.id,item]));
 function validParent(item:KnowledgeCollection){
  const seen=new Set([draft.id]);
  let cursor:KnowledgeCollection|undefined=item;
  while(cursor){
   if(seen.has(cursor.id))return false;
   seen.add(cursor.id);
   cursor=cursor.parentId?byId.get(cursor.parentId):undefined;
  }
  return true;
 }
 const original=items.find(item=>item.id===draft.id);
 const dirty=!!draft.shared!==!!original?.shared||draft.name!==(original?.name??"")||draft.parentId!==(original?.parentId??null);
 useEffect(()=>{
  if(!dirty&&!busy)return;
  function protectDraft(event:BeforeUnloadEvent){
   event.preventDefault();
   event.returnValue="";
  }
  window.addEventListener("beforeunload",protectDraft);
  return ()=>window.removeEventListener("beforeunload",protectDraft);
 },[dirty,busy]);
 function canLeave(){
  return !busy&&(!dirty||window.confirm("Discard unsaved collection changes?"));
 }
 function close(){
  if(canLeave())onClose();
 }
 function choose(id:string){
  if(!canLeave())return;
  const stored=items.find(item=>item.id===id);
  setDraft(stored??{id:crypto.randomUUID(),name:"",parentId:null});
  setError("");
 }
 async function save(){
  if(!draft.name.trim()||busy)return;
  setBusy(true);setError("");
  try{
   const saved=await window.architect.call<KnowledgeCollection>("knowledge.collection.save",{projectId,...draft});
   onChange([...items.filter(item=>item.id!==saved.id),saved]);
   setDraft(saved);
  }catch(reason){
   setError(String(reason));
   // Refresh the choices for an explicit reload. Keep the draft pinned to
   // its original revision so retrying cannot overwrite a concurrent edit.
   if(draft.revision){
    try{onChange((await listKnowledgeCollections(projectId)).items);}
    catch(reloadError){setError(String(reason)+" "+String(reloadError));}
   }
  }
  finally{setBusy(false);}
 }
 return <ModalWindow open title="Manage collections" className="knowledge-collections" onClose={close} closeDisabled={busy}
  footer={<>
   <Button icon="check" onClick={close} disabled={busy}>Done</Button>
   <Button icon="save" variant="primary" onClick={()=>void save()} disabled={busy||!dirty||!draft.name.trim()}>Save collection</Button>
  </>}>
  <Layout className="knowledge-collection-picker">
   <FieldLabel>Collection
    <FieldSelect aria-label="Collection to edit" value={draft.revision?draft.id:""} disabled={busy}
     onChange={event=>choose(event.target.value)}>
     <FieldOption value="">New collection</FieldOption>
     {choices.map(item=><FieldOption key={item.id} value={item.id}>{item.path}</FieldOption>)}
    </FieldSelect>
   </FieldLabel>
   <Button icon="add" disabled={busy||(!draft.revision&&!dirty)} onClick={()=>choose("")}>New</Button>
  </Layout>
  <Layout className="knowledge-collection-form">
   <Text as="h3">{draft.revision?"Edit collection":"New collection"}</Text>
   <FieldLabel>Name
    <FieldInput placeholder="Collection name" aria-label="Collection name" value={draft.name} disabled={busy} maxLength={128}
     onChange={event=>setDraft({...draft,name:event.target.value})}/>
   </FieldLabel>
   <FieldLabel className="mcp-checkbox"><FieldInput type="checkbox" checked={!!draft.shared} disabled={busy}
     onChange={event=>setDraft({...draft,shared:event.target.checked})}/> Share folder with AI when its parents are shared</FieldLabel>
   <FieldLabel>Parent collection
    <FieldSelect aria-label="Parent collection" value={draft.parentId??""} disabled={busy}
     onChange={event=>setDraft({...draft,parentId:event.target.value||null})}>
     <FieldOption value="">Project root</FieldOption>
     {choices.filter(validParent).map(item=><FieldOption key={item.id} value={item.id}>{item.path}</FieldOption>)}
    </FieldSelect>
   </FieldLabel>
   {draft.name.trim()&&<Text className="knowledge-location" role="status">{choices.find(item=>item.id===draft.parentId)?.path??"Project root"} / {draft.name.trim()}</Text>}
   {error&&<Text as="p" role="alert">{error}</Text>}
  </Layout>
 </ModalWindow>;
}
