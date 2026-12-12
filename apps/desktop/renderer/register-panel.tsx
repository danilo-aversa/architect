import { type WorkspaceTabOptions, ActionMenu, ModalWindow, Checkbox, ScrollableContent, Icon, Layout, Text, ButtonGroup, Form, FieldGroup, FieldLabel, FieldInput, FieldSelect, FieldOption, FieldTextArea, EditableGrid, GridHead, GridBody, GridRow, GridHeader, GridCell, Button, ListRow, WorkspacePage, AccordionSection, CollectionHeader, WorkspaceEmpty, RecordToolbar } from "./ui/index.js";
import {useEffect,useRef,useState} from "react";
type Scalar=string|number|boolean|null;
export type RegisterTarget={id:string;name:string;targetKind:"note"|"work"|"document"|"section"|"entity"|"chat";archived:boolean;documentId?:string;kind?:string};
type Cell={value:Scalar;revision:string;reference?:RegisterTarget;sourceLink?:string};
type Column={id:string;name:string;kind:string;options:string[];defaultValue?:Scalar;sourceLink?:string};
type Register={id:string;name:string;revision:string;columns:Column[]};
type Row={id:string;position:number;cells:Record<string,Cell>};
type Result={register:Register;items:Row[];totalRows:number;nextOffset:number|null};
const api=window.architect;
const kinds=["Text","Long text","Number","Date","Boolean","Select","Link","Record reference"];
const blank:Cell={value:null,revision:"0"};
const display=(v:Scalar)=>v===null?"":String(v);
const multilineText=(kind:string,value:string)=>kind==="Long text"||(kind==="Text"&&/[\r\n]/.test(value));
// Textareas expose LF even when an imported value contains CRLF. Retain the
// stored separators in order, and use the first one for additional lines.
function keepLineEndings(original:string,edited:string){
 if(!original.includes("\r"))return edited;
 const endings=original.match(/\r\n?|\n/g)??[];
 let index=0;
 return edited.replace(/\r\n?|\n/g,()=>endings[index++]??endings[0]??"\n");
}
function useRegisterDraftProtection(dirty:boolean){
 useEffect(()=>{
  if(!dirty)return;
  function protectDraft(event:BeforeUnloadEvent){
   event.preventDefault();
   event.returnValue="";
  }
  window.addEventListener("beforeunload",protectDraft);
  return ()=>window.removeEventListener("beforeunload",protectDraft);
 },[dirty]);
}

function CellEditor({row,col,cell,onSave}:{row:Row;col:Column;cell:Cell;onSave:(v:Scalar,revision:string)=>Promise<void>}){
 const [draft,setDraft]=useState(display(cell.value)),[base,setBase]=useState(cell),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{if(!dirty&&!busy){setDraft(display(cell.value));setBase(cell);setError("");}},[cell.revision,cell.value,dirty,busy]);
 const changed=cell.revision!==base.revision;
 const multiline=multilineText(col.kind,display(base.value));
 async function save(clear=false){if(busy)return;let v:Scalar=clear?null:draft;
  if(!clear){if(col.kind==="Number"){if(draft.trim()===""){setError("Use Clear for null");return;}v=Number(draft);if(!Number.isFinite(v)){setError("Invalid number");return;}}
   if(col.kind==="Boolean"){if(draft!=="true"&&draft!=="false"){setError("Choose true or false");return;}v=draft==="true";}
   if(multiline)v=keepLineEndings(display(base.value),draft);
  }
  setBusy(true);setError("");try{await onSave(v,base.revision);setDirty(false);}catch(e){setError(String(e));}finally{setBusy(false);}
 }
 function change(v:string){setDraft(v);setDirty(true);setError("");}
 const label=col.name+" row "+row.position;
 return <Layout className="register-cell" data-dirty={dirty?"true":"false"} data-saving={busy?"true":"false"}>
  {col.kind==="Boolean"||col.kind==="Select"?<FieldSelect aria-label={label} value={draft} disabled={busy} onChange={e=>change(e.target.value)}><FieldOption value="" disabled>{base.value===null?"— null —":"Choose"}</FieldOption>{(col.kind==="Boolean"?["true","false"]:col.options).map(v=><FieldOption key={v}>{v}</FieldOption>)}</FieldSelect>:multiline?<FieldTextArea aria-label={label} value={draft} disabled={busy} onChange={e=>change(e.target.value)}/>:<FieldInput aria-label={label} type={col.kind==="Date"?"date":"text"} inputMode={col.kind==="Number"?"decimal":undefined} value={draft} disabled={busy} placeholder={base.value===null?"—":""} onChange={e=>change(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&dirty){e.preventDefault();void save();}}}/>}
  <Layout className="cell-actions">{dirty&&<Button presentation="icon" size="small" title="Save cell" disabled={busy||changed} aria-label={"Save "+label} onClick={()=>save()}><Icon name="check"/></Button>}{(base.value!==null||dirty)&&<Button presentation="icon" size="small" title="Clear cell" disabled={busy||changed} aria-label={"Clear "+label} onClick={()=>save(true)}><Icon name="remove"/></Button>}{(dirty||changed)&&<Button presentation="icon" size="small" title="Reset cell" aria-label={"Reset "+label} disabled={busy} onClick={()=>{setDraft(display(cell.value));setBase(cell);setDirty(false);setError("");}}><Icon name="clock"/></Button>}</Layout>
  {changed&&dirty&&<Text as="small" className="cell-error">Changed elsewhere; reset to latest.</Text>}{error&&<Text as="small" className="cell-error" role="alert">{error}</Text>}
 </Layout>
}
const targetKinds=[["note","Knowledge"],["work","Work items"],["document","Documents"],["section","Document sections"],["entity","Architecture"],["chat","Chat Coordinator"]];
type ReferenceChoice={id:string;name:string;detail:string};
function RegisterReferencePicker({projectId,initialKind,onChoose,onClose}:{
 projectId:string;initialKind?:string;onChoose:(value:string)=>Promise<void>;onClose:()=>void;
}){
 const [kind,setKind]=useState(initialKind??"note"),[query,setQuery]=useState("");
 const [items,setItems]=useState<ReferenceChoice[]>([]),[next,setNext]=useState<number|null>(null);
 const [selected,setSelected]=useState<ReferenceChoice|null>(null),[error,setError]=useState("");
 const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 const ticket=useRef(0);
 async function load(offset=0){
  const n=++ticket.current;setLoading(true);setError("");
  try{
   const result=await api.call<{items:ReferenceChoice[];nextOffset:number|null}>("register.reference.search",{projectId,targetKind:kind,query,offset,limit:12});
   if(n===ticket.current){setItems(old=>offset?[...old,...result.items]:result.items);setNext(result.nextOffset);}
  }catch(e){if(n===ticket.current)setError(String(e));}
  finally{if(n===ticket.current)setLoading(false);}
 }
 useEffect(()=>{
  setSelected(null);setItems([]);setNext(null);setLoading(true);
  const timer=setTimeout(()=>void load(),110);return()=>{clearTimeout(timer);ticket.current++;};
 },[projectId,kind,query]);
 async function choose(){
  if(!selected||busy||loading)return;
  setBusy(true);setError("");
  try{await onChoose(kind+":"+selected.id);onClose();}catch(e){setError(String(e));}finally{setBusy(false);}
 }
 return <ModalWindow open title="Choose record reference" onClose={()=>{if(!busy)onClose();}} footer={<>
  <Button icon="close" disabled={busy} onClick={onClose}>Cancel</Button>
  <Button icon="link" variant="primary" disabled={!selected||busy||loading} onClick={()=>void choose()}>Set reference</Button>
 </>}>
  <FieldGroup disabled={busy}>
   <FieldLabel>Record type<FieldSelect aria-label="Reference type" value={kind} onChange={e=>{setSelected(null);setLoading(true);setKind(e.target.value);}}>
    {targetKinds.map(([id,label])=><FieldOption key={id} value={id}>{label}</FieldOption>)}
   </FieldSelect></FieldLabel>
   <FieldLabel>Find a record<FieldInput aria-label="Find a reference" value={query} onChange={e=>{setSelected(null);setLoading(true);setQuery(e.target.value);}}/></FieldLabel>
  </FieldGroup>
  <ScrollableContent label="Matching records">
   {items.map(item=><ListRow key={item.id} disabled={busy||loading} selected={selected?.id===item.id} onClick={()=>setSelected(item)}><Text as="strong">{item.name}</Text>{item.detail&&<Text as="small">{item.detail}</Text>}</ListRow>)}
   {!loading&&!items.length&&<Text as="p">No matching records.</Text>}
   {next!==null&&<Button icon="down" disabled={busy||loading} onClick={()=>void load(next)}>More records</Button>}
  </ScrollableContent>
  {error&&<Text role="alert">{error}</Text>}
 </ModalWindow>;
}

function RegisterReferenceCell({projectId,row,col,cell,onSave,onOpen}:{
 projectId:string;row:Row;col:Column;cell:Cell;
 onSave:(value:Scalar,revision:string)=>Promise<void>;onOpen:(target:RegisterTarget)=>void;
}){
 const [pick,setPick]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const label=col.name+" row "+row.position;
 const target=cell.reference;
 async function save(value:Scalar){
  setBusy(true);setError("");
  try{await onSave(value,cell.revision);}finally{setBusy(false);}
 }
 return <Layout className="register-cell" data-saving={busy?"true":"false"}>
  {target&&<Button size="small" disabled={busy} onClick={()=>onOpen(target)}>{target.name}{target.archived?" (archived)":""}</Button>}
  <Layout className="cell-actions">
   <Button presentation="icon" size="small" disabled={busy} aria-label={"Choose reference for "+label} onClick={()=>setPick(true)}><Icon name="search"/></Button>
   {typeof cell.value==="string"&&<Button presentation="icon" size="small" disabled={busy} aria-label={"Copy reference for "+label} onClick={()=>void api.copyText(cell.value as string).catch(e=>setError(String(e)))}><Icon name="copy"/></Button>}
   {cell.value!==null&&<Button presentation="icon" size="small" disabled={busy} aria-label={"Clear "+label} onClick={()=>void save(null).catch(e=>setError(String(e)))}><Icon name="remove"/></Button>}
  </Layout>
  {pick&&<RegisterReferencePicker projectId={projectId} initialKind={target?.targetKind} onChoose={save} onClose={()=>setPick(false)}/>}
  {error&&<Text role="alert">{error}</Text>}
 </Layout>;
}
type CellEdit={rowId:string;columnId:string;revision:string;value:Scalar};

function pastedValue(text: string, column: Column): Scalar {
 if (text === "") return null;
 if (column.kind === "Number") {
  const number = Number(text);
  if (!text.trim() || !Number.isFinite(number)) throw Error("Expected a number");
  return number;
 }
 if (column.kind === "Boolean") {
  const value = text.trim().toLowerCase();
  if (value !== "true" && value !== "false") throw Error("Expected true or false");
  return value === "true";
 }
 return text;
}

function RegisterPasteDialog({projectId,result,onApply,onClose}: {
 projectId:string;result:Result;onApply:(edits:CellEdit[])=>Promise<void>;onClose:()=>void;
}) {
 const [target] = useState(result);
 const [row,setRow] = useState(0), [column,setColumn] = useState(0);
 const [text,setText] = useState("");
 const [preview,setPreview] = useState<{rows:number;columns:number;edits:CellEdit[]} | null>(null);
 const [busy,setBusy] = useState(false), [error,setError] = useState("");
 useRegisterDraftProtection(text!=="");
 function clearPreview(){setPreview(null);setError("");}
 async function prepare(){
  setBusy(true);setError("");setPreview(null);
  try {
   const {rows} = await api.call<{rows:string[][]}>("register.tsv.parse", {projectId,registerId:target.register.id,text});
   const width=rows[0].length;
   if(row+rows.length>target.items.length||column+width>target.register.columns.length)
    throw Error("The pasted range must fit within the displayed rows and columns.");
   const edits=rows.flatMap((values,i)=>{
    const dest=target.items[row+i];
    return values.map((value,j)=>{
     const col=target.register.columns[column+j];
     try{return {rowId:dest.id,columnId:col.id,revision:(dest.cells[col.id]||blank).revision,value:pastedValue(value,col)};}
     catch(e){throw Error("Row "+dest.position+", "+col.name+" · "+(e instanceof Error?e.message:String(e)));}
    });
   });
   setPreview({rows:rows.length,columns:width,edits});
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 async function apply(){
  if(!preview)return;
  setBusy(true);setError("");
  try{await onApply(preview.edits);onClose();}
  catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 return <ModalWindow open title="Paste TSV" onClose={()=>{if(!busy)onClose();}} footer={<>
  <Button icon="close" disabled={busy} onClick={onClose}>Cancel</Button>
  <Button icon="view" disabled={busy||!text} onClick={()=>void prepare()}>Preview paste</Button>
  <Button icon="check" variant="primary" disabled={busy||!preview} onClick={()=>void apply()}>Apply paste</Button>
 </>}>
  <FieldGroup disabled={busy}>
   <FieldLabel>Starting row<FieldSelect aria-label="Starting row" value={row} onChange={e=>{setRow(Number(e.target.value));clearPreview();}}>
    {target.items.map((item,i)=><FieldOption key={item.id} value={i}>{item.position}</FieldOption>)}
   </FieldSelect></FieldLabel>
   <FieldLabel>Starting column<FieldSelect aria-label="Starting column" value={column} onChange={e=>{setColumn(Number(e.target.value));clearPreview();}}>
    {target.register.columns.map((item,i)=><FieldOption key={item.id} value={i}>{item.name}</FieldOption>)}
   </FieldSelect></FieldLabel>
   <FieldLabel>Tab-separated cells<FieldTextArea aria-label="Tab-separated cells" rows={6} value={text} onChange={e=>{setText(e.target.value);clearPreview();}}/></FieldLabel>
  </FieldGroup>
  <Text as="small" className="muted">Uses the displayed row order. Empty fields clear cells.</Text>
  {preview&&<Text role="status">{preview.edits.length} cells · {preview.rows} rows · {preview.columns} columns</Text>}
  {error&&<Text role="alert">{error}</Text>}
 </ModalWindow>;
}

type ViewColumn={id:string;width:number|null};
type Filter={columnId:string;operator:string;value:Scalar};
type ViewSettings={filters?:Filter[];query:string;direction:string;sortColumnId:string;columns:ViewColumn[]};
type RegisterView={id:string;name:string;revision:string;settings:ViewSettings};
type ViewDraftColumn={column:Column;visible:boolean;width:string};

function RegisterViewDialog({target,columns,onSave,onClose}: {
 target:RegisterView|null;columns:Column[];onSave:(name:string,columns:ViewColumn[])=>Promise<void>;onClose:()=>void;
}) {
 const [name,setName]=useState(target?.name??"");
 const [initialOrder]=useState<ViewDraftColumn[]>(()=>{
  const visible=target?.settings.columns??columns.map(column=>({id:column.id,width:null}));
  const indices=new Map(visible.map((column,index)=>[column.id,index]));
  return [...columns].sort((a,b)=>(indices.get(a.id)??columns.length)-(indices.get(b.id)??columns.length))
   .map(column=>({column,visible:indices.has(column.id),width:String(visible.find(item=>item.id===column.id)?.width??"")}));
 });
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const [order,setOrder]=useState(initialOrder);
 const changed=order.some((item,index)=>{
  const original=initialOrder[index];
  return item.column.id!==original.column.id||item.visible!==original.visible||item.width!==original.width;
 });
 useRegisterDraftProtection(name!==(target?.name??"")||changed);
 function patch(index:number,value:Partial<Pick<ViewDraftColumn,"visible"|"width">>){
  setOrder(previous=>previous.map((column,i)=>i===index?{...column,...value}:column));
 }
 function move(index:number,offset:number){
  setOrder(previous=>{
   const next=previous.slice();
   [next[index],next[index+offset]]=[next[index+offset],next[index]];
   return next;
  });
 }
 async function save(){
  setBusy(true);setError("");
  try{
   const visible=order.filter(item=>item.visible).map(item=>{
    const width=item.width===""?null:Number(item.width);
    if(width!==null&&(!Number.isInteger(width)||width<80||width>1000))throw Error("Column widths must be between 80 and 1000 pixels.");
    return {id:item.column.id,width};
   });
   await onSave(name,visible);onClose();
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 return <ModalWindow open title="Save register view" onClose={()=>{if(!busy)onClose();}} footer={<>
  <Button icon="close" disabled={busy} onClick={onClose}>Cancel</Button>
  <Button icon="save" variant="primary" disabled={busy||!name.trim()||!order.some(item=>item.visible)} onClick={()=>void save()}>Save view</Button>
 </>}>
  <FieldGroup disabled={busy}>
   <FieldLabel>View name<FieldInput aria-label="View name" value={name} onChange={e=>setName(e.target.value)} maxLength={128}/></FieldLabel>
   <ScrollableContent label="View columns">
    {order.map((item,index)=><Layout className="context-tools" key={item.column.id}>
     <Checkbox label={"Show "+item.column.name} checked={item.visible} onChange={visible=>patch(index,{visible})}/>
     <FieldLabel>Width<FieldInput type="number" aria-label={item.column.name+" width"} min={80} max={1000} value={item.width}
      disabled={!item.visible} onChange={e=>patch(index,{width:e.target.value})}/></FieldLabel>
     <Button presentation="icon" aria-label={"Move "+item.column.name+" up"} disabled={index===0} onClick={()=>move(index,-1)}><Icon name="up"/></Button>
     <Button presentation="icon" aria-label={"Move "+item.column.name+" down"} disabled={index===order.length-1} onClick={()=>move(index,1)}><Icon name="down"/></Button>
    </Layout>)}
   </ScrollableContent>
  </FieldGroup>
  {error&&<Text role="alert">{error}</Text>}
 </ModalWindow>;
}

function optionLines(options:string){return options.split("\n").map(v=>v.trim()).filter(Boolean);}
function configuredValue(kind:string,options:string[],input:string):Scalar{
 if(kind==="Number"){
  const value=Number(input);
  if(!input.trim()||!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER)throw Error("Enter a supported number.");
  return value;
 }
 if(kind==="Boolean"){
  if(input!=="true"&&input!=="false")throw Error("Choose true or false.");
  return input==="true";
 }
 if(kind==="Select"&&!options.includes(input))throw Error("Choose a column option.");
 if(kind==="Date"&&!input)throw Error("Choose a date.");
 if(input.includes("\0")||new TextEncoder().encode(input).length>4096)throw Error("Enter valid text up to 4096 bytes.");
 if(kind==="Link"&&input&&!/^https?:\/\/[^\s]*$/.test(input))throw Error("Enter an HTTP(S) URL.");
 return input;
}
function RegisterValueField({label,kind,options,value,onChange}:{
 label:string;kind:string;options:string[];value:string;onChange:(value:string)=>void;
}){
 const [editingLines,setEditingLines]=useState(false);
 const multiline=multilineText(kind,value)||(kind==="Text"&&editingLines);
 return kind==="Boolean"||kind==="Select"?<FieldSelect aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>
  <FieldOption value="" disabled>Choose</FieldOption>
  {(kind==="Boolean"?["true","false"]:options).map(v=><FieldOption key={v}>{v}</FieldOption>)}
 </FieldSelect>:multiline?<FieldTextArea aria-label={label} value={value.replace(/\r\n?/g,"\n")}
  onFocus={()=>setEditingLines(true)} onBlur={()=>setEditingLines(false)}
  onChange={e=>onChange(keepLineEndings(value,e.target.value))}/>:
 <FieldInput aria-label={label} value={value} onChange={e=>onChange(e.target.value)} type={kind==="Date"?"date":"text"} inputMode={kind==="Number"?"decimal":undefined}/>;
}
function ColumnDefaultFields({kind,options,enabled,input,onChange}:{
 kind:string;options:string[];enabled:boolean;input:string;onChange:(enabled:boolean,input:string)=>void;
}){
 return <Layout className="arch-block"><Checkbox label="Use a default for new rows" checked={enabled} onChange={next=>onChange(next,input)}/>
  {enabled&&<FieldLabel>Default value<RegisterValueField label="Default value" kind={kind} options={options} value={input} onChange={value=>onChange(true,value)}/></FieldLabel>}
 </Layout>;
}
type ColumnPreview={
 blockedViews:string[];token:string;converted:number;incompatible:number;
 examples:{row:number;before:Scalar;after:Scalar}[];
 conflicts:{row:number;before:Scalar;reason:string}[];
};
function ColumnEditDialog({projectId,register,onBusy,onSaved,onClose}:{
 projectId:string;register:Register;onBusy:(busy:boolean)=>void;onSaved:(register:Register,columnId:string)=>Promise<void>;onClose:()=>void;
}){
 const initial=register.columns[0];
 const [draft,setDraft]=useState(initial);
 const [options,setOptions]=useState(initial.options.join("\n"));
 const [defaultOn,setDefaultOn]=useState(initial.defaultValue!=null),[defaultInput,setDefaultInput]=useState(display(initial.defaultValue??null));
 const [preview,setPreview]=useState<ColumnPreview|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const lock=useRef(false);
 const source=register.columns.find(c=>c.id===draft.id)??initial;
 const explicitDefault=defaultOn!==(source.defaultValue!=null)||defaultOn&&defaultInput!==display(source.defaultValue??null);
 const dirty=draft.name!==source.name||draft.kind!==source.kind||options!==source.options.join("\n")||explicitDefault;
 useRegisterDraftProtection(dirty);
 function revise(next:Column){
  setDraft(next);setPreview(null);setError("");
 }
 async function submit(apply:boolean){
  if(lock.current||!draft.name.trim()||(apply&&(!preview||preview.incompatible||preview.blockedViews.length)))return;
  lock.current=true;setBusy(true);onBusy(true);setError("");
  try{
   const selectedOptions=draft.kind==="Select"?optionLines(options):[];
   const input={projectId,registerId:register.id,columnId:draft.id,revision:register.revision,
    name:draft.name,kind:draft.kind,options:selectedOptions,...(explicitDefault?{defaultValue:defaultOn?configuredValue(draft.kind,selectedOptions,defaultInput):null}:{})};
   if(apply&&preview){
    const updated=await api.call<Register>("register.column.update",{...input,token:preview.token});
    await onSaved(updated,draft.id);onClose();
   }else setPreview(await api.call<ColumnPreview>("register.column.preview",input));
  }catch(e){setPreview(null);setError(String(e));}
  finally{lock.current=false;setBusy(false);onBusy(false);}
 }
 return <ModalWindow open title="Edit register column" onClose={()=>{if(!busy)onClose();}} footer={<>
  <Button icon="close" disabled={busy} onClick={onClose}>Cancel</Button>
  <Button icon="view" disabled={busy||!draft.name.trim()} onClick={()=>void submit(false)}>Preview changes</Button>
  <Button icon="check" variant="primary" disabled={busy||!preview||preview.incompatible>0||preview.blockedViews.length>0} onClick={()=>void submit(true)}>Apply column change</Button>
 </>}>
  <FieldGroup disabled={busy}>
   <FieldLabel>Column<FieldSelect aria-label="Column to edit" value={draft.id} onChange={e=>{
    const col=register.columns.find(c=>c.id===e.target.value);
    if(dirty&&!confirm("Discard unsaved column changes?"))return;
    if(col){revise(col);setOptions(col.options.join("\n"));setDefaultOn(col.defaultValue!=null);setDefaultInput(display(col.defaultValue??null));}
   }}>{register.columns.map(col=><FieldOption key={col.id} value={col.id}>{col.name}</FieldOption>)}</FieldSelect></FieldLabel>
   <FieldLabel>Name<FieldInput aria-label="Column name" value={draft.name} onChange={e=>revise({...draft,name:e.target.value})} maxLength={128}/></FieldLabel>
   <FieldLabel>Type<FieldSelect aria-label="New column type" value={draft.kind} onChange={e=>revise({...draft,kind:e.target.value})}>
    {kinds.map(k=><FieldOption key={k}>{k}</FieldOption>)}
   </FieldSelect></FieldLabel>
   {draft.kind==="Select"&&<FieldLabel>Options (one per line)<FieldTextArea aria-label="Column options" value={options} onChange={e=>{
    setOptions(e.target.value);setPreview(null);setError("");
   }}/></FieldLabel>}
   <ColumnDefaultFields kind={draft.kind} options={optionLines(options)} enabled={defaultOn} input={defaultInput} onChange={(enabled,value)=>{
    setDefaultOn(enabled);setDefaultInput(value);setPreview(null);setError("");
   }}/>
  </FieldGroup>
  {preview&&<ScrollableContent label="Column conversion preview">
   <Text as="p" role="status">{preview.converted} cells to convert · {preview.incompatible} incompatible</Text>
   {preview.conflicts.map(row=><Text as="p" key={row.row}>Row {row.row} · {JSON.stringify(row.before)} · {row.reason}</Text>)}
   {preview.examples.map(row=><Text as="p" key={row.row}>Row {row.row} · {JSON.stringify(row.before)} → {JSON.stringify(row.after)}</Text>)}
   {preview.incompatible>0&&<Text as="p">Edit incompatible cells before applying the change.</Text>}
   {preview.blockedViews.length>0&&<Text as="p">Edit incompatible filters in these saved views: {preview.blockedViews.join(", ")}.</Text>}
  </ScrollableContent>}
  {error&&<Text role="alert">{error}</Text>}
 </ModalWindow>;
}

const filterOperators=[
 ["eq","Equals"],["ne","Does not equal"],["lt","Less than"],["lte","At most"],["gt","Greater than"],["gte","At least"],
 ["null","Is null"],["notNull","Is set"],
];
type FilterDraft={id:string;columnId:string;operator:string;input:string};
function RegisterFilterDialog({columns,filters,onApply,onClose}:{
 columns:Column[];filters:Filter[];onApply:(filters:Filter[])=>void;onClose:()=>void;
}){
 const [drafts,setDrafts]=useState<FilterDraft[]>(()=>filters.map(f=>({...f,id:crypto.randomUUID(),input:display(f.value)})));
 const [error,setError]=useState("");
 function revise(id:string,patch:Partial<FilterDraft>){
  setDrafts(previous=>previous.map(f=>f.id===id?{...f,...patch}:f));setError("");
 }
 function submit(){
  try{
   onApply(drafts.map(f=>{
    const col=columns.find(c=>c.id===f.columnId);
    if(!col)throw Error("Choose a column.");
    const value=f.operator==="null"||f.operator==="notNull"?null:configuredValue(col.kind,col.options,f.input);
    return {columnId:f.columnId,operator:f.operator,value};
   }));
  }catch(e){setError(e instanceof Error?e.message:String(e));}
 }
 return <ModalWindow open title="Filter register rows" onClose={onClose} footer={<>
  <Button icon="close" onClick={onClose}>Cancel</Button>
  <Button icon="check" variant="primary" onClick={submit}>Apply filters</Button>
 </>}>
  {!drafts.length&&<Text as="p">No column filters.</Text>}
  <ScrollableContent label="Filter conditions">
   {drafts.map((f,i)=>{
    const col=columns.find(c=>c.id===f.columnId);
    const label="Condition "+(i+1);
    const ordered=col?.kind==="Number"||col?.kind==="Date";
    const choices=ordered?filterOperators:filterOperators.filter(([op])=>["eq","ne","null","notNull"].includes(op));
    const takesValue=f.operator!=="null"&&f.operator!=="notNull";
    return <Layout key={f.id} className="arch-block">
     <FieldLabel>Column<FieldSelect aria-label={label+" column"} value={f.columnId} onChange={e=>revise(f.id,{columnId:e.target.value,operator:"eq",input:""})}>
      {columns.map(column=><FieldOption key={column.id} value={column.id}>{column.name}</FieldOption>)}
     </FieldSelect></FieldLabel>
     <FieldLabel>Condition<FieldSelect aria-label={label+" operation"} value={f.operator} onChange={e=>revise(f.id,{operator:e.target.value})}>
      {choices.map(([op,text])=><FieldOption key={op} value={op}>{text}</FieldOption>)}
     </FieldSelect></FieldLabel>
     {takesValue&&col&&<FieldLabel>Value<RegisterValueField label={label+" value"} kind={col.kind} options={col.options}
      value={f.input} onChange={input=>revise(f.id,{input})}/></FieldLabel>}
     <Button presentation="icon" aria-label={"Remove "+label.toLowerCase()} onClick={()=>{setDrafts(p=>p.filter(d=>d.id!==f.id));setError("");}}><Icon name="remove"/></Button>
    </Layout>;
   })}
  </ScrollableContent>
  <Button icon="add" disabled={drafts.length>=8||!columns.length} onClick={()=>{setDrafts(p=>[...p,{id:crypto.randomUUID(),columnId:columns[0].id,operator:"eq",input:""}]);setError("");}}>Add condition</Button>
  {error&&<Text role="alert">{error}</Text>}
 </ModalWindow>;
}

type LinkedRegisterKind="work"|"chat"|"architecture"|"chronology"|"catalogue";
type WorkQueueItem={id:string;workId:string;title:string;status:string;priority:string;owner:string;area:string};
type ChatSlotItem={id:string;label:string;availability:string;role:string;area:string};
type ArchitectureInventoryItem={id:string;name:string;kind:string;status:string;description:string;archived:boolean};
type CatalogueRegisterItem=ArchitectureInventoryItem & {uiKey:string|null;uiSubtype:string};
type ChronologyRegisterItem={id:string;title:string;kind:"Decision"|"Event";summary:string;provenance:string;archived:boolean;date:string|null;superseded:boolean};
type LinkedRegisterRow={target:RegisterTarget;values:string[]};
type LinkedRegisterPage<T>={items:T[];nextOffset:number|null};
const linkedPageSize=20;
const linkedRegisters={
 work:{name:"Work queue",filter:"status",all:"All statuses",archiveLabel:"",options:["Open","In progress","Done","Archived"],
  columns:["Work ID","Title","Status","Priority","Owner","Area"],titleColumn:1,empty:"No matching work items"},
 chat:{name:"Chat slots",filter:"availability",all:"All availability states",archiveLabel:"",options:["Free","Reserved","Busy","Suspended"],
  columns:["Slot","Availability","Role","Area"],titleColumn:0,empty:"No matching chat slots"},
 architecture:{name:"Architecture inventory",filter:"type",all:"All types",archiveLabel:"Archived architecture records",
  options:["Component","Interface","Contract","Data entity","State machine","Event","Technology"],
  columns:["Record","Type","Status","Description"],titleColumn:0,empty:"No matching architecture records"},
 chronology:{name:"Project chronology",filter:"type",all:"All types",archiveLabel:"Archived chronology records",
  options:["Decision","Event"],columns:["Date","Record","Type","Provenance","Decision status","Summary"],
  titleColumn:1,empty:"No matching chronology records"},
 catalogue:{name:"Lab catalogue",filter:"type",all:"All types",archiveLabel:"Archived catalogue records",
  options:["Design system","Foundation token","Primitive","Component","Pattern","Layout","Screen/flow","Guideline"],
  columns:["Record","Type","Key","Status"],titleColumn:0,empty:"No matching catalogue records"}
};

async function loadLinkedRegister(kind:LinkedRegisterKind,projectId:string,query:string,filter:string,offset:number,archived:boolean):Promise<LinkedRegisterPage<LinkedRegisterRow>>{
 const input={projectId,query,offset,limit:linkedPageSize};
 if(kind==="work"){
  const page=await api.call<LinkedRegisterPage<WorkQueueItem>>("work.list",{...input,status:filter});
  return {nextOffset:page.nextOffset,items:page.items.map(item=>({
   target:{id:item.id,name:item.title,targetKind:"work",archived:item.status==="Archived"},
   values:[item.workId,item.title,item.status,item.priority,item.owner,item.area]
  }))};
 }
 if(kind==="chat"){
  const page=await api.call<LinkedRegisterPage<ChatSlotItem>>("chat.list",{...input,availability:filter});
  return {nextOffset:page.nextOffset,items:page.items.map(item=>({
   target:{id:item.id,name:item.label,targetKind:"chat",archived:false},
   values:[item.label,item.availability,item.role,item.area]
  }))};
 }
 if(kind==="architecture"){
  const page=await api.call<LinkedRegisterPage<ArchitectureInventoryItem>>("architecture.list",{...input,entityKind:filter,domain:"model",archived});
  return {nextOffset:page.nextOffset,items:page.items.map(item=>({
   target:{id:item.id,name:item.name,targetKind:"entity",archived:item.archived,kind:item.kind},
   values:[item.name,item.kind,item.status,item.description]
  }))};
 }
 if(kind==="catalogue"){
  const page=await api.call<LinkedRegisterPage<CatalogueRegisterItem>>("architecture.list",{
   ...input,domain:"ui",subtype:filter,uiReferencesOnly:true,archived
  });
  return {nextOffset:page.nextOffset,items:page.items.map(item=>({
   target:{id:item.id,name:item.name,targetKind:"entity",archived:item.archived,kind:item.kind},
   values:[item.name,item.uiSubtype,item.uiKey??"",item.status]
  }))};
 }
 const page=await api.call<LinkedRegisterPage<ChronologyRegisterItem>>("chronology.list",{...input,recordKind:filter,archived});
 return {nextOffset:page.nextOffset,items:page.items.map(item=>({
  target:{id:item.id,name:item.title,targetKind:"note",archived:item.archived},
  values:[item.date??"",item.title,item.kind,item.provenance,item.kind==="Decision"?(item.superseded?"Superseded":item.archived?"Archived":"Current"):"",item.summary]
 }))};
}

function LinkedRegister({kind,projectId,onOpen}:{kind:LinkedRegisterKind;projectId:string;onOpen:(target:RegisterTarget)=>void}){
 const definition=linkedRegisters[kind];
 const title=definition.name.toLowerCase();
 const [query,setQuery]=useState(""),[filter,setFilter]=useState("");
 const [archived,setArchived]=useState(false);
 const [offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0);
 const [page,setPage]=useState<LinkedRegisterPage<LinkedRegisterRow>|null>(null),[error,setError]=useState("");
 useEffect(()=>{
  let current=true;
  setPage(null);setError("");
  const timer=setTimeout(()=>{
   void loadLinkedRegister(kind,projectId,query,filter,offset,archived)
    .then(result=>{if(current)setPage(result);})
    .catch(reason=>{if(current)setError(String(reason));});
  },120);
  return()=>{current=false;clearTimeout(timer);};
 },[kind,projectId,query,filter,offset,archived,refresh]);
 useEffect(()=>{
  const reload=({projectId:changedProject}:{projectId:string})=>{
   if(changedProject===projectId){setOffset(0);setRefresh(value=>value+1);}
  };
  if(kind==="architecture"||kind==="catalogue")return api.onArchitectureChanged(reload);
  if(kind==="chronology")return api.onKnowledgeChanged(reload);
  return api.onCollaborationChanged(change=>{if(change.kind===kind)reload(change);});
 },[kind,projectId]);
 const next=page?.nextOffset;
 return <>
  <RecordToolbar label={definition.name}>
   <Button presentation="icon" aria-label={"Refresh "+title} title={"Refresh "+title} onClick={()=>setRefresh(value=>value+1)}><Icon name="clock"/></Button>
  </RecordToolbar>
  <Layout className="context-tools register-filters">
   <FieldInput aria-label={"Search "+title} placeholder={"Search "+title} value={query} onChange={event=>{setQuery(event.target.value);setOffset(0);}}/>
   <FieldSelect aria-label={"Filter "+title+" by "+definition.filter} value={filter} onChange={event=>{setFilter(event.target.value);setOffset(0);}}>
    <FieldOption value="">{definition.all}</FieldOption>
    {definition.options.map(value=><FieldOption key={value} value={value}>{value}</FieldOption>)}
   </FieldSelect>
   {definition.archiveLabel&&<Checkbox label={definition.archiveLabel} checked={archived}
    onChange={value=>{setArchived(value);setOffset(0);}}/>}
  </Layout>
  {error?<Text as="p" role="alert">{error}</Text>:!page?<Text as="p" role="status">{"Loading "+title+"…"}</Text>:page.items.length===0?
    <WorkspaceEmpty icon="office" message={definition.empty}/>:
    <Layout className="register-scroll">
     <EditableGrid className="register-table" aria-label={definition.name}>
      <GridHead><GridRow>
       {definition.columns.map(heading=><GridHeader key={heading}>{heading}</GridHeader>)}
      </GridRow></GridHead>
      <GridBody>{page.items.map(row=><GridRow key={row.target.id}>
       {definition.columns.map((heading,index)=><GridCell key={heading}>
        {index===definition.titleColumn?<Button onClick={()=>onOpen(row.target)}>{row.values[index]}</Button>:row.values[index]}
       </GridCell>)}
      </GridRow>)}</GridBody>
     </EditableGrid>
    </Layout>}
  {(offset>0||next!=null)&&<Layout className="context-tools">
   <Button icon="previous" disabled={!page||offset===0} onClick={()=>setOffset(Math.max(0,offset-linkedPageSize))}>Previous</Button>
   <Button icon="next" disabled={next==null} onClick={()=>{if(next!=null)setOffset(next);}}>Next</Button>
  </Layout>}
 </>;
}

export function RegisterPanel({projectId,onClose,onOpenReference,tabs}:{projectId:string;onClose:()=>void;tabs:WorkspaceTabOptions;onOpenReference:(target:RegisterTarget)=>void}){
 const [editing,setEditing]=useState(false);
 const [tables,setTables]=useState<Register[]>([]),[tableMore,setTableMore]=useState<number|null>(null),[active,setActive]=useState<string|null>(null),[result,setResult]=useState<Result|null>(null);
 const [query,setQuery]=useState(""),[sort,setSort]=useState(""),[direction,setDirection]=useState("asc"),[offset,setOffset]=useState(0),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const [mode,setMode]=useState(""),[name,setName]=useState(""),[kind,setKind]=useState("Text"),[options,setOptions]=useState("");
 const [linked,setLinked]=useState<LinkedRegisterKind|null>(null);
 const [defaultOn,setDefaultOn]=useState(false),[defaultInput,setDefaultInput]=useState("");
 const [views,setViews]=useState<RegisterView[]>([]),[viewId,setViewId]=useState("");
 const [viewEdit,setViewEdit]=useState<{target:RegisterView|null}|null>(null);
 const activeView=views.find(view=>view.id===viewId);
 const [paste,setPaste]=useState<Result|null>(null);
 const [columnEdit,setColumnEdit]=useState<Register|null>(null);
 const [filters,setFilters]=useState<Filter[]>([]),[filterEdit,setFilterEdit]=useState(false);
 const [delimiter,setDelimiter]=useState("comma");
 const ticket=useRef(0);const writeLock=useRef(false);
 const [loading,setLoading]=useState(false),[previous,setPrevious]=useState<number[]>([]),[editorEpoch,setEditorEpoch]=useState(0);
 async function list(o=0){const r=await api.call<{items:Register[];nextOffset:number|null}>("register.list",{projectId,limit:40,offset:o});setTables(v=>o?[...v,...r.items]:r.items);setTableMore(r.nextOffset);}
 async function load(id=active,o=offset,conditions=filters){if(!id){setLoading(false);return;}const n=++ticket.current;setLoading(true);try{const r=await api.call<Result>("register.query",{projectId,registerId:id,query,sortColumnId:sort,direction,filters:conditions,limit:10,offset:o,...(activeView?{columnIds:activeView.settings.columns.map(column=>column.id)}:{})});if(n===ticket.current)setResult(r);}catch(e){if(n===ticket.current)setMessage(String(e));}finally{if(n===ticket.current)setLoading(false);}}
 useEffect(()=>{void list().catch(e=>setMessage(String(e)));},[projectId]);
 useEffect(()=>{setLoading(!!active);const timer=setTimeout(()=>void load(),120);return()=>{clearTimeout(timer);ticket.current++;};},[active,query,sort,direction,filters,offset,activeView?.id,activeView?.revision]);
 useEffect(()=>{
  setViews([]);setViewId("");setViewEdit(null);
  if(!active)return;
  let current=true;
  void api.call<{items:RegisterView[]}>("register.views.list",{projectId,registerId:active})
   .then(result=>{if(current)setViews(result.items);})
   .catch(error=>{if(current)setMessage(String(error));});
  return()=>{current=false;};
 },[projectId,active]);
 useEffect(()=>api.onRegisterChanged(change=>{if(change.projectId===projectId&&change.registerId===active){if(hasDraft()||hasPending()){setMessage("Register updated by AI. Draft preserved; refresh after saving or resetting.");}else{void load();setMessage("Register updated by AI");}}}),[projectId,active,query,sort,direction,filters,offset,activeView?.id,activeView?.revision]);
 function hasDraft(){return !!document.querySelector('.register-dialog [data-dirty="true"]');}
 function hasPending(){return !!document.querySelector('.register-dialog [data-saving="true"]');}
 const initialName=mode==="rename"?result?.register.name:"";
 const formDirty=!!mode&&(name!==initialName||kind!=="Text"||options!==""||defaultOn);
 useRegisterDraftProtection(formDirty);
 function canLeave(scope:"cells"|"register"="cells"){
  if(hasPending()||writeLock.current){setMessage("A save is in progress.");return false;}
  const cells=hasDraft();
  if(scope==="register"&&formDirty){
   if(!confirm("Discard unsaved register changes?"))return false;
  }else if(cells&&!confirm("Discard unsaved cell edits?"))return false;
  if(cells)setEditorEpoch(v=>v+1);
  return true;
 }
 function resetPaging(){setOffset(0);setPrevious([]);}
 useEffect(()=>{const handler=(e:BeforeUnloadEvent)=>{if(hasDraft()||hasPending()||writeLock.current){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[]);
 function choose(id:string){if(id===active||writeLock.current||!canLeave("register"))return;setLinked(null);setResult(null);setMode("");setQuery("");setSort("");setDirection("asc");setFilters([]);resetPaging();setActive(id);}
 function chooseLinkedRegister(kind:LinkedRegisterKind){
  if(linked===kind||!canLeave("register"))return;
  setLinked(kind);setActive(null);setResult(null);setMode("");setMessage("");
 }
 function form(m:string){if(!canLeave("register"))return;setLinked(null);setMode(m);setName(m==="rename"?result?.register.name||"":"");setKind("Text");setOptions("");setDefaultOn(false);setDefaultInput("");setMessage("");}
 async function mutate(){if(writeLock.current||!name.trim())return;writeLock.current=true;setBusy(true);setMessage("");try{
    let id=active;if(mode==="new"){id=crypto.randomUUID();await api.call("register.create",{projectId,registerId:id,name});}
    else if(result&&id){
     const choices=kind==="Select"?optionLines(options):[];
     await api.call(mode==="rename"?"register.rename":"register.column.add",{projectId,registerId:id,revision:result.register.revision,name,...(mode==="column"?{
      columnId:crypto.randomUUID(),kind,options:choices,defaultValue:defaultOn?configuredValue(kind,choices,defaultInput):null
     }:{})});
    }
    setMode("");await list();if(id!==active&&id){setResult(null);setQuery("");setSort("");setFilters([]);resetPaging();setActive(id);}else await load();setMessage("Register saved");
 }catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}}
 async function addRow(){if(!active||writeLock.current||!canLeave())return;writeLock.current=true;setBusy(true);try{const r=await api.call<Row>("register.row.add",{projectId,registerId:active,rowId:crypto.randomUUID()});setQuery("");setSort("");setDirection("asc");setFilters([]);const target=r.position-1;setPrevious(target>0?[0]:[]);setOffset(target);if(!query&&!sort&&!filters.length&&direction==="asc"&&target===offset)await load(active,target);setMessage("Row added");}catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}}
 async function save(row:Row,col:Column,v:Scalar,revision:string){if(!active)throw Error("Register not selected");const id=active;
    try{const updated=await api.call<Cell&{rowId:string;columnId:string}>("register.cell.set",{projectId,registerId:id,rowId:row.id,columnId:col.id,value:v,revision});
    setResult(prev=>prev?.register.id===id?{...prev,items:prev.items.map(r=>r.id===row.id?{...r,cells:{...r.cells,[col.id]:updated}}:r)}:prev);
    if(query||sort||filters.length)setMessage("Cell saved. Refresh to reapply the query.");
    }catch(e){try{const current=await api.call<Cell>("register.cell.get",{projectId,registerId:id,rowId:row.id,columnId:col.id});setResult(prev=>prev?.register.id===id?{...prev,items:prev.items.map(r=>r.id===row.id?{...r,cells:{...r.cells,[col.id]:current}}:r)}:prev);}catch{}throw e;}
 }
 async function importCsv(format=delimiter){
    if(!canLeave("register"))return;writeLock.current=true;setBusy(true);setMessage("");
    try{const r=await api.importRegister(projectId,format);if(r?.imported){setLinked(null);setResult(null);setMode("");setQuery("");setSort("");setDirection("asc");setFilters([]);resetPaging();setActive(r.register.id);await list();setMessage("Imported "+r.rows+" rows as text"+(r.registers?" across "+r.registers.length+" registers":""));}}
    catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}
 }
 async function applyPaste(edits:CellEdit[]){
   if(!paste||paste.register.id!==active||writeLock.current||hasDraft()||hasPending())throw Error("Refresh the register and retry the paste.");
   writeLock.current=true;setBusy(true);
   try{await api.call("register.cells.set",{projectId,registerId:paste.register.id,edits});await load();setMessage("Pasted "+edits.length+" cells");}
   finally{writeLock.current=false;setBusy(false);}
 }
 async function exportCsv(){if(!active||writeLock.current||hasPending())return;if(hasDraft()){setMessage("Save or reset cell drafts before exporting.");return;}writeLock.current=true;setBusy(true);setMessage("");
    try{const r=await api.exportRegister(projectId,active);if(r.exported)setMessage("Exported "+r.rows+" rows");}catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}
 }
 function copySourceLink(target:string|undefined){if(!target)return;void api.copyText(target).then(()=>setMessage("Source link copied"),e=>setMessage(String(e)));}
 function applyView(next:RegisterView|null){
  setViewId(next?.id??"");
  setQuery(next?.settings.query??"");
  setSort(next?.settings.sortColumnId??"");
  setDirection(next?.settings.direction??"asc");
  setFilters(next?.settings.filters??[]);
  resetPaging();
 }
 async function saveView(name:string,columns:ViewColumn[]){
  if(!active||!viewEdit||writeLock.current)throw Error("Select the register and retry.");
  writeLock.current=true;setBusy(true);
  try{
   const target=viewEdit.target;
   const saved=await api.call<RegisterView>("register.view.save",{
    projectId,registerId:active,viewId:target?.id??crypto.randomUUID(),revision:target?.revision,name,
    settings:{query,sortColumnId:sort,direction,columns,filters}
   });
   setViews(items=>[...items.filter(item=>item.id!==saved.id),saved].sort((a,b)=>a.name.localeCompare(b.name)));
   applyView(saved);setMessage("Register view saved");
  }finally{writeLock.current=false;setBusy(false);}
 }
 async function removeView(){
  if(!active||!activeView||!canLeave())return;
  writeLock.current=true;setBusy(true);
  try{
   await api.call("register.view.delete",{projectId,registerId:active,viewId:activeView.id,revision:activeView.revision});
   setViews(items=>items.filter(item=>item.id!==activeView.id));
   applyView(null);setMessage("Register view removed");
  }catch(e){setMessage(String(e));}
  finally{writeLock.current=false;setBusy(false);}
 }
 const allColumns=result?.register.columns??[];
 const visibleColumns=activeView?activeView.settings.columns.flatMap(item=>{
  const column=allColumns.find(column=>column.id===item.id);
  return column?[{...column,width:item.width??undefined}]:[];
 }):allColumns.map(column=>({...column,width:undefined}));
 function csv(v:Scalar){let s=display(v);if(typeof v==="string"&&/^[\s]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
 async function copyPage(){if(!result)return;if(hasDraft()||hasPending()){setMessage("Save or reset cell drafts before copying.");return;}const c=visibleColumns;const output=[c.map(x=>csv(x.name)).join(","),...result.items.map(r=>c.map(x=>csv((r.cells[x.id]||blank).value)).join(","))].join("\r\n");try{if(new TextEncoder().encode(output).length>65536)throw Error("Page exceeds clipboard limit; use the project JSON export or filter rows");await api.copyText(output);setMessage("Current page CSV copied");}catch(e){setMessage(String(e));}}
 return <WorkspacePage title="Knowledge" tabs={tabs} className="register-dialog" onClose={onClose} canLeave={()=>canLeave("register")} closeDisabled={busy} headerActions={<Button icon="settings" size="small" disabled={busy} aria-pressed={editing} onClick={()=>{if(canLeave("register")){setMode("");setEditing(v=>!v);}}}>{editing?"Read registers":"Manage registers"}</Button>}>
 <Layout className="register-layout"><Layout as="section" aria-label="Register collection" className="register-list"><CollectionHeader label="Registers" addLabel="New register" onAdd={editing?()=>form("new"):undefined} disabled={busy}/>{editing&&<AccordionSection label="Import data"><FieldLabel className="edit-label">Import delimiter<FieldSelect aria-label="Import delimiter" value={delimiter} disabled={busy} onChange={e=>setDelimiter(e.target.value)}><FieldOption value="comma">Comma (CSV)</FieldOption><FieldOption value="semicolon">Semicolon (CSV)</FieldOption><FieldOption value="tab">Tab (TSV)</FieldOption></FieldSelect></FieldLabel><Button icon="upload" disabled={busy} onClick={()=>importCsv()}>Import CSV / TSV</Button><Button icon="upload" disabled={busy} onClick={()=>importCsv("xlsx")}>Import Excel workbook</Button></AccordionSection>}{(["work","chat","architecture","chronology","catalogue"] as const).map(kind=><ListRow key={kind} selected={linked===kind} disabled={busy} onClick={()=>chooseLinkedRegister(kind)}>{linkedRegisters[kind].name}</ListRow>)}{tables.map(t=><ListRow key={t.id} selected={t.id===active} onClick={()=>choose(t.id)} disabled={busy}>{t.name}</ListRow>)}{tableMore!==null&&<Button icon="down" onClick={()=>list(tableMore)}>More registers</Button>}</Layout>
 <Layout as="section" className="register-main">
 {linked&&<LinkedRegister key={projectId+linked} kind={linked} projectId={projectId} onOpen={onOpenReference}/>}
 {!linked&&result&&<><RecordToolbar label={result.register.name}>{editing&&<><Button presentation="icon" aria-label="Rename" title="Rename" onClick={()=>form("rename")} disabled={busy}><Icon name="edit"/></Button><Button icon="add" onClick={()=>form("column")} disabled={busy}>Add column</Button><Button icon="edit" disabled={busy||loading||!allColumns.length} onClick={()=>{if(canLeave())setColumnEdit(result.register);}}>Edit column</Button><Button icon="add" variant="primary" onClick={addRow} disabled={busy||!result.register.columns.length}>Add row</Button><Button icon="edit" disabled={busy||loading||!result.items.length||!result.register.columns.length} onClick={()=>{if(hasDraft()||hasPending()){setMessage("Save or reset cell drafts before pasting.");return;}setPaste({...result,register:{...result.register,columns:visibleColumns}});}}>Paste TSV</Button></>}<Button presentation="icon" aria-label="Refresh" title="Refresh" onClick={()=>{if(canLeave())void load();}}><Icon name="clock"/></Button></RecordToolbar>
 <Layout className="context-tools register-filters"><FieldInput aria-label="Search rows" placeholder="Search rows" value={query} onChange={e=>{if(canLeave()){setQuery(e.target.value);resetPaging();}}}/><ButtonGroup label="Register sorting"><FieldSelect aria-label="Sort column" value={sort} onChange={e=>{if(canLeave()){setSort(e.target.value);resetPaging();}}}><FieldOption value="">Row order</FieldOption>{result.register.columns.map(c=><FieldOption key={c.id} value={c.id}>{c.name}</FieldOption>)}</FieldSelect><FieldSelect aria-label="Sort direction" value={direction} onChange={e=>{if(canLeave()){setDirection(e.target.value);resetPaging();}}}><FieldOption value="asc">Ascending</FieldOption><FieldOption value="desc">Descending</FieldOption></FieldSelect></ButtonGroup><ButtonGroup label="Register view actions"><Button icon="filter" disabled={busy||!allColumns.length} onClick={()=>{if(canLeave())setFilterEdit(true);}}>{filters.length?"Filters ("+filters.length+")":"Filters"}</Button><ActionMenu label={activeView?.name??"Saved views"} context disabled={busy||!allColumns.length} actions={[
  ...(activeView?[{id:"default",label:"Default view",icon:"filter" as const,run:()=>{if(canLeave())applyView(null);}}]:[]),
  ...views.map(view=>({id:view.id,label:view.name,icon:view.id===viewId?"check" as const:"filter" as const,run:()=>{if(canLeave())applyView(view);}})),
  ...(editing?[{id:"new",label:"Save as new view",icon:"add" as const,run:()=>{if(canLeave())setViewEdit({target:null});}}]:[]),
  ...(activeView&&editing?[{id:"edit",label:"Edit saved view",icon:"edit" as const,run:()=>{if(canLeave())setViewEdit({target:activeView});}},
   {id:"remove",label:"Remove saved view",icon:"remove" as const,run:()=>void removeView()}]:[]),
 ]}/><ActionMenu label="Export register" disabled={busy} actions={[{id:"copy",label:"Copy page CSV",icon:"copy",run:()=>{void copyPage();}},{id:"export",label:"Export entire CSV",icon:"save",run:()=>{void exportCsv();}}]}/></ButtonGroup></Layout>
 <FieldGroup disabled={busy||loading} className="register-fieldset"><ScrollableContent label="Register rows" className="register-scroll"><EditableGrid className="register-table"><GridHead><GridRow><GridHeader>#</GridHeader>{visibleColumns.map(c=><GridHeader key={c.id} columnWidth={c.width}>{c.name}{editing&&<Text as="small">{c.kind}</Text>}{c.sourceLink&&<Button presentation="icon" size="small" title={c.sourceLink} aria-label={"Copy source link for "+c.name+" header"} onClick={()=>copySourceLink(c.sourceLink)}><Icon name="copy"/></Button>}</GridHeader>)}</GridRow></GridHead><GridBody>{result.items.map(r=><GridRow key={r.id}><GridHeader>{r.position}</GridHeader>{visibleColumns.map(c=><GridCell key={c.id}>{r.cells[c.id]?.sourceLink&&<Button presentation="icon" size="small" title={r.cells[c.id].sourceLink} aria-label={"Copy source link for "+c.name+" row "+r.position} onClick={()=>copySourceLink(r.cells[c.id]?.sourceLink)}><Icon name="copy"/></Button>}{!editing?(r.cells[c.id]?.reference?<Button variant="link" onClick={()=>onOpenReference(r.cells[c.id]!.reference!)}>{r.cells[c.id]!.reference!.name}</Button>:<Text>{r.cells[c.id]?.value==null?"":String(r.cells[c.id].value)}</Text>):c.kind==="Record reference"?<RegisterReferenceCell projectId={projectId} row={r} col={c} cell={r.cells[c.id]||blank} onSave={(v,rev)=>save(r,c,v,rev)} onOpen={target=>{if(canLeave("register"))onOpenReference(target);}}/>:<CellEditor key={editorEpoch} row={r} col={c} cell={r.cells[c.id]||blank} onSave={(v,rev)=>save(r,c,v,rev)}/>}</GridCell>)}</GridRow>)}</GridBody></EditableGrid></ScrollableContent></FieldGroup>
 <Layout className="context-tools"><Text>{result.totalRows} total rows · {result.items.length?offset+1:0}–{offset+result.items.length} in query</Text><Button icon="previous" disabled={loading||offset===0} onClick={()=>{if(canLeave()){setOffset(previous.at(-1)??Math.max(0,offset-10));setPrevious(v=>v.slice(0,-1));}}}>Previous</Button><Button icon="next" disabled={loading||result.nextOffset===null} onClick={()=>{if(canLeave()){setPrevious(v=>[...v,offset]);setOffset(result.nextOffset!);}}}>Next</Button></Layout></>}
 {!linked&&!active&&!mode&&<WorkspaceEmpty icon="office" message="Select a register"/>}
 {mode&&<Form className="register-form" onSubmit={e=>{e.preventDefault();void mutate();}}><Text as="h2">{mode==="new"?"New register":mode==="rename"?"Rename register":"Add column"}</Text><FieldLabel className="edit-label">Name<FieldInput aria-label="Register or column name" value={name} onChange={e=>setName(e.target.value)} required/></FieldLabel>{mode==="column"&&<><FieldLabel className="edit-label">Type<FieldSelect aria-label="Column type" value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(k=><FieldOption key={k}>{k}</FieldOption>)}</FieldSelect></FieldLabel>{kind==="Select"&&<FieldLabel className="edit-label">Options (one per line)<FieldTextArea value={options} onChange={e=>setOptions(e.target.value)}/></FieldLabel>}<ColumnDefaultFields kind={kind} options={optionLines(options)} enabled={defaultOn} input={defaultInput} onChange={(enabled,value)=>{setDefaultOn(enabled);setDefaultInput(value);}}/></>}<Layout className="context-tools"><Button icon="close" type="button" onClick={()=>setMode("")}>Cancel</Button><Button icon="save" type="submit" variant="primary" disabled={busy||!name.trim()}>Save register</Button></Layout></Form>}
 {columnEdit&&<ColumnEditDialog projectId={projectId} register={columnEdit} onClose={()=>setColumnEdit(null)}
  onBusy={value=>{writeLock.current=value;setBusy(value);}} onSaved={async(updated,columnId)=>{
   const previous=columnEdit.columns.find(c=>c.id===columnId),next=updated.columns.find(c=>c.id===columnId);
   if(previous?.kind!==next?.kind||JSON.stringify(previous?.options)!==JSON.stringify(next?.options)){
    const found=await api.call<{items:RegisterView[]}>("register.views.list",{projectId,registerId:updated.id});
    setViews(found.items);
    const currentSaved=found.items.find(v=>v.id===viewId);
    const fromSaved=activeView&&JSON.stringify(filters)===JSON.stringify(activeView.settings.filters??[]);
    const remaining=fromSaved?currentSaved?.settings.filters??[]:filters.filter(f=>f.columnId!==columnId);
    setFilters(remaining);resetPaging();
    if(!fromSaved&&remaining.length!==filters.length){setMessage("Column updated. Its unsaved filters were cleared.");return;}
   }else await load();
   setMessage("Column updated");
  }}/>}
 {filterEdit&&<RegisterFilterDialog columns={allColumns} filters={filters} onClose={()=>setFilterEdit(false)} onApply={next=>{
  setFilters(next);resetPaging();setFilterEdit(false);
 }}/> }
 {viewEdit&&<RegisterViewDialog target={viewEdit.target} columns={allColumns} onSave={saveView} onClose={()=>setViewEdit(null)}/>}
 {paste&&<RegisterPasteDialog key={projectId+paste.register.id} projectId={projectId} result={paste} onApply={applyPaste} onClose={()=>setPaste(null)}/>}
 <Text as="p" role="status">{message}</Text></Layout></Layout></WorkspacePage>
}
