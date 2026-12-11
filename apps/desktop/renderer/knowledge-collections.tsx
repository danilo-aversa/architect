import {type TreeNode,Button,FieldInput,FieldLabel,FieldOption,FieldSelect,Layout,ModalWindow,Text} from "./ui/index.js";
import {useState} from "react";

export type KnowledgeCollection={id:string;name:string;parentId:string|null;revision:string};
type CollectionDraft=Omit<KnowledgeCollection,"revision"> & {revision?:string};
export type NoteCollectionPosition={collectionId:string|null;revision:string};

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


export function knowledgeCollectionTree(items:KnowledgeCollection[],active:string,pages:readonly TreeNode[]):TreeNode[]{
 const known=new Set(items.map(item=>item.id));
 const children=new Map<string|null,KnowledgeCollection[]>();
 for(const item of items){
  const parent=item.parentId&&known.has(item.parentId)?item.parentId:null;
  const siblings=children.get(parent)??[];
  siblings.push(item);
  children.set(parent,siblings);
 }
 function branch(parent:string|null):TreeNode[]{
  return (children.get(parent)??[]).sort((a,b)=>a.name.localeCompare(b.name)).map(item=>{
   const nested=branch(item.id);
   const content=[...nested,...(item.id===active?pages:[])];
   return {id:item.id,label:item.name,icon:"folder",group:true,selectable:true,defaultExpanded:item.id===active,children:content.length?content:undefined};
  });
 }
 return [...branch(null),{id:"unfiled",label:"Unfiled",icon:"folder",group:true,selectable:true,defaultExpanded:active==="unfiled",children:active==="unfiled"&&pages.length?pages:undefined},{id:"all",label:"All records",icon:"library",group:true,selectable:true,defaultExpanded:active==="all",children:active==="all"&&pages.length?pages:undefined}];
}

export function KnowledgeCollectionsDialog({projectId,items,onSaved,onClose}:{
 projectId:string;items:KnowledgeCollection[];onSaved:(value:KnowledgeCollection)=>void;onClose:()=>void;
}){
 const [draft,setDraft]=useState<CollectionDraft>(()=>({id:crypto.randomUUID(),name:"",parentId:null}));
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const choices=knowledgeCollectionOptions(items);
 function choose(id:string){
  const stored=items.find(item=>item.id===id);
  setDraft(stored??{id:crypto.randomUUID(),name:"",parentId:null});
  setError("");
 }
 async function save(){
  if(!draft.name.trim()||busy)return;
  setBusy(true);setError("");
  try{
   const saved=await window.architect.call<KnowledgeCollection>("knowledge.collection.save",{projectId,...draft});
   onSaved(saved);setDraft(saved);
  }catch(reason){setError(String(reason));}
  finally{setBusy(false);}
 }
 return <ModalWindow open title="Manage collections" onClose={()=>{if(!busy)onClose();}}
  footer={<>
   <Button icon="check" onClick={onClose} disabled={busy}>Done</Button>
   <Button icon="save" variant="primary" onClick={()=>void save()} disabled={busy||!draft.name.trim()}>Save collection</Button>
  </>}>
  <Layout className="arch-block">
   <FieldLabel>Collection
    <FieldSelect aria-label="Collection to edit" value={draft.revision?draft.id:""} disabled={busy}
     onChange={event=>choose(event.target.value)}>
     <FieldOption value="">New collection</FieldOption>
     {choices.map(item=><FieldOption key={item.id} value={item.id}>{item.path}</FieldOption>)}
    </FieldSelect>
   </FieldLabel>
   <FieldLabel>Name
    <FieldInput aria-label="Collection name" value={draft.name} disabled={busy} maxLength={128}
     onChange={event=>setDraft({...draft,name:event.target.value})}/>
   </FieldLabel>
   <FieldLabel>Parent collection
    <FieldSelect aria-label="Parent collection" value={draft.parentId??""} disabled={busy}
     onChange={event=>setDraft({...draft,parentId:event.target.value||null})}>
     <FieldOption value="">Project root</FieldOption>
     {choices.filter(item=>item.id!==draft.id).map(item=><FieldOption key={item.id} value={item.id}>{item.path}</FieldOption>)}
    </FieldSelect>
   </FieldLabel>
   {error&&<Text as="p" role="alert">{error}</Text>}
  </Layout>
 </ModalWindow>;
}
