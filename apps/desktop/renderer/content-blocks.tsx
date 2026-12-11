import {useEffect,useState} from "react";
import {ActionMenu,Button,EditableGrid,FieldGroup,FieldInput,FieldLabel,FieldOption,FieldSelect,GridBody,
  GridCell,GridHead,GridHeader,GridRow,Icon,Layout,ModalWindow,ScrollRegion,Text} from "./ui/index.js";

type Parent={projectId:string;documentId?:string;id:string;revision:string|null};
type Pin={id:string;revision:string};
type Cell=string|number|boolean|null;
type Column={id:string;title:string;type:"text"|"number"|"boolean"};
type Table={columns:Column[];rows:{id:string;cells:Cell[]}[]};
type Block=Pin&{kind?:"table";title?:string;summary?:string;payload?:Table;schemaVersion?:number;status?:string};
type Put={op:"put";id:string;blockRevision?:string;kind:"table";title:string;summary:string;payload:Table};
type Remove={op:"remove";id:string;blockRevision:string};
type Move={op:"move";id:string;blockRevision:string;bodyOffset?:number};
export type ContentBlockEdit=Put|Remove|Move;
type Page={items:Block[];nextOffset:number|null};

const api=window.architect;
const uid=()=>crypto.randomUUID();
const emptyTable=():Table=>({columns:[{id:uid(),title:"Column 1",type:"text"}],rows:[{id:uid(),cells:[null]}]});
const asText=(cell:Cell)=>cell===null?"":String(cell);

function readBlocks(parent:Parent,options:Record<string,unknown>={}){
  return api.call<Page>(parent.documentId?"document.section.blocks.read":"note.blocks.read",{
    projectId:parent.projectId,documentId:parent.documentId,id:parent.id,revision:parent.revision,...options
  });
}

export function ContentBlockCard({parent,pin}:{parent:Parent;pin:Pin}){
  const [block,setBlock]=useState<Block|null>(null);
  const [failed,setFailed]=useState(false),[expanded,setExpanded]=useState(false);
  useEffect(()=>{
    let active=true;
    setBlock(null);setFailed(false);setExpanded(false);
    void readBlocks(parent,{view:"data",blockId:pin.id,blockRevision:pin.revision}).then(page=>{
      if(!active)return;
      const item=page.items[0];
      if(item?.kind==="table"&&item.schemaVersion===1&&item.payload)setBlock(item);
      else setFailed(true);
    },()=>{if(active)setFailed(true);});
    return()=>{active=false;};
  },[parent.projectId,parent.documentId,parent.id,parent.revision,pin.id,pin.revision]);
  if(failed)return <Text as="p" role="status">Content block unavailable</Text>;
  if(!block?.payload)return <Text as="p" role="status">Loading content block…</Text>;
  return <Layout as="section" className="arch-block" aria-label={block.title}>
    <Layout className="context-tools">
      <Text as="h3">{block.title}</Text>
      <Button presentation="icon" size="small" title="Expand table" aria-label="Expand table" onClick={()=>setExpanded(true)}><Icon name="fit"/></Button>
    </Layout>
    {block.summary&&<Text as="p">{block.summary}</Text>}
    <ContentTable title={block.title??"Table"} data={block.payload}/>
    {expanded&&<ModalWindow open title={block.title??"Table"} closeLabel="Close expanded table" size="large" onClose={()=>setExpanded(false)}>
      <ContentTable title={block.title??"Table"} data={block.payload}/>
    </ModalWindow>}
  </Layout>;
}

function ContentTable({title,data}:{title:string;data:Table}){
  const [sort,setSort]=useState<{index:number;ascending:boolean}|null>(null);
  const [selected,setSelected]=useState<string[]>([]),[page,setPage]=useState(0);
  const items=sort?[...data.rows].sort((a,b)=>{
    const x=a.cells[sort.index]??null,y=b.cells[sort.index]??null;
    const order=typeof x==="number"&&typeof y==="number"?x-y:asText(x).localeCompare(asText(y));
    return sort.ascending?order:-order;
  }):data.rows;
  const start=Math.min(page*50,Math.max(0,Math.ceil(items.length/50)-1)*50);
  return <ScrollRegion label={title}>
    <EditableGrid aria-label={title}>
      <GridHead><GridRow>
        <GridHeader scope="col">Select</GridHeader>
        {data.columns.map((column,index)=><GridHeader key={column.id} scope="col" aria-sort={sort?.index===index?(sort.ascending?"ascending":"descending"):undefined}>
          <Button size="small" variant="link" onClick={()=>{setSort({index,ascending:sort?.index===index?!sort.ascending:true});setPage(0);}}>{column.title}</Button>
        </GridHeader>)}
      </GridRow></GridHead>
      <GridBody>{items.slice(start,start+50).map((row,index)=><GridRow key={row.id}>
        <GridCell><FieldInput type="checkbox" aria-label={"Select row "+(start+index+1)} checked={selected.includes(row.id)}
          onChange={event=>setSelected(current=>event.target.checked?[...current,row.id]:current.filter(id=>id!==row.id))}/></GridCell>
        {row.cells.map((cell,n)=><GridCell key={data.columns[n]?.id}>{asText(cell)}</GridCell>)}
      </GridRow>)}</GridBody>
    </EditableGrid>
    {items.length>50&&<Layout className="context-tools">
      <Button icon="previous" size="small" disabled={!start} onClick={()=>setPage(start/50-1)}>Previous rows</Button>
      <Button icon="next" size="small" disabled={start+50>=items.length} onClick={()=>setPage(start/50+1)}>Next rows</Button>
    </Layout>}
  </ScrollRegion>;
}

export function ContentBlockEditor({parent,body,edits,onChange}:{parent:Parent;body:string;edits?:ContentBlockEdit[];
  onChange:(edits:ContentBlockEdit[])=>void}){
  const [blocks,setBlocks]=useState<Block[]>([]),[draft,setDraft]=useState<Put|null>(null);
  const [message,setMessage]=useState("");
  useEffect(()=>{
    let active=true;
    setBlocks([]);setDraft(null);setMessage("");
    if(parent.revision&&body.includes("architect-block")){
      async function load(){
        const blocks:Block[]=[];
        let offset:number|null=0;
        while(active&&offset!==null){
          const page:Page=await readBlocks(parent,{offset});
          blocks.push(...page.items);offset=page.nextOffset;
        }
        if(active)setBlocks(blocks);
      }
      void load().catch(()=>{if(active)setMessage("Could not load content blocks.");});
    }
    return()=>{active=false;};
  },[parent.id,parent.documentId,parent.projectId,parent.revision,body.includes("architect-block")]);
  const pending=edits??[];
  function stage(change:ContentBlockEdit){
    onChange([...pending.filter(item=>item.id!==change.id),change]);
  }
  async function editBlock(block:Block){
    const queued=pending.find(item=>item.id===block.id);
    if(queued?.op==="put"){setDraft(queued);return;}
    setMessage("");
    try{
      const payload=(await readBlocks(parent,{view:"data",blockId:block.id,blockRevision:block.revision})).items[0]?.payload;
      if(!payload)throw Error("Content block unavailable.");
      setDraft({op:"put",id:block.id,blockRevision:block.revision,kind:"table",title:block.title??"",summary:block.summary??"",payload});
    }catch(error){setMessage(String(error));}
  }
  return <Layout className="arch-block">
    <Layout className="context-tools">
      <Button icon="add" size="small" onClick={()=>setDraft({op:"put",id:uid(),kind:"table",title:"Table",summary:"",payload:emptyTable()})}>Insert table</Button>
    </Layout>
    {message&&<Text as="p" role="alert">{message}</Text>}
    {blocks.filter(block=>block.kind==="table"&&block.schemaVersion===1).map(block=>{
      const queued=pending.find(item=>item.id===block.id);
      const label=queued?.op==="put"?queued.title:block.title;
      return <Layout key={block.id} className="context-tools">
        <Text>{label}{queued&&" · Pending"}</Text>
        <ActionMenu label={"Actions for "+label} actions={queued?[{id:"undo",label:"Discard block change",icon:"close",run:()=>onChange(pending.filter(item=>item.id!==block.id))}]:[
          {id:"edit",label:"Edit table",icon:"edit",run:()=>void editBlock(block)},
          {id:"start",label:"Move to start",icon:"up",run:()=>stage({op:"move",id:block.id,blockRevision:block.revision,bodyOffset:0})},
          {id:"end",label:"Move to end",icon:"down",run:()=>stage({op:"move",id:block.id,blockRevision:block.revision})},
          {id:"remove",label:"Remove table",icon:"close",run:()=>stage({op:"remove",id:block.id,blockRevision:block.revision})}
        ]}/>
      </Layout>;
    })}
    {pending.map(item=>item.op==="put"&&!item.blockRevision&&<Layout key={item.id} className="context-tools">
      <Text>{item.title} · Pending</Text><Button icon="edit" size="small" onClick={()=>setDraft(item)}>Edit table</Button>
      <Button icon="close" size="small" onClick={()=>onChange(pending.filter(edit=>edit.id!==item.id))}>Discard table</Button>
    </Layout>)}
    {draft&&<ContentTableEditor key={draft.id} initial={draft} onClose={()=>setDraft(null)}
      onSave={value=>{stage(value);setDraft(null);}}/>}
  </Layout>;
}

function ContentTableEditor({initial,onSave,onClose}:{initial:Put;onSave:(value:Put)=>void;onClose:()=>void}){
  const [draft,setDraft]=useState(initial),[page,setPage]=useState(0),[message,setMessage]=useState("");
  const {columns,rows}=draft.payload;
  const start=Math.min(page*25,Math.max(0,Math.ceil(rows.length/25)-1)*25);
  function update(payload:Table){setDraft(current=>({...current,payload}));}
  function setCell(rowId:string,index:number,value:Cell){
    update({columns,rows:rows.map(row=>row.id===rowId?{...row,cells:row.cells.map((cell,n)=>n===index?value:cell)}:row)});
  }
  function changeColumn(index:number,column:Column){
    update({columns:columns.map((item,n)=>n===index?column:item),rows:rows.map(row=>({...row,cells:row.cells.map((cell,n)=>{
      if(n!==index||column.type===columns[index]?.type||cell===null)return cell;
      if(column.type==="text")return String(cell);
      if(column.type==="boolean")return typeof cell==="boolean"?cell:null;
      return typeof cell==="number"?cell:null;
    })}))});
  }
  function paste(source:string){
    const lines=source.replace(/\r\n?/g,"\n").replace(/\n$/,"").split("\n").map(line=>line.split("\t"));
    const width=lines.reduce((largest,line)=>Math.max(largest,line.length),0);
    if(width>64){setMessage("Paste at most 64 columns.");return;}
    const added=Array.from({length:Math.max(0,width-columns.length)},(_,index):Column=>({id:uid(),title:"Column "+(columns.length+index+1),type:"text"}));
    const all=[...columns,...added];
    const imported=lines.map(line=>({id:uid(),cells:all.map(({type},n)=>{
      const value=line[n];if(value===undefined||value==="")return null;
      if(type==="number"){
        const number=Number(value);
        if(!value.trim()||!Number.isFinite(number))throw Error("Pasted value is not a number.");
        return number;
      }
      if(type==="boolean"){
        if(value==="true")return true;
        if(value==="false")return false;
        throw Error("Pasted boolean must be true or false.");
      }
      return value;
    })}));
    update({columns:all,rows:[...rows.map(row=>({...row,cells:[...row.cells,...added.map(()=>null)]})),...imported]});
    setPage(Math.floor(rows.length/25));setMessage("");
  }
  return <ModalWindow open title="Edit table" closeLabel="Close table editor" size="large" onClose={onClose}>
    <FieldGroup>
      <FieldLabel>Title<FieldInput value={draft.title} maxLength={256} onChange={e=>setDraft({...draft,title:e.target.value})}/></FieldLabel>
      <FieldLabel>Description<FieldInput value={draft.summary} maxLength={512} onChange={e=>setDraft({...draft,summary:e.target.value})}/></FieldLabel>
      <FieldLabel>Paste spreadsheet rows<FieldInput value="" onChange={()=>{}}
        onPaste={e=>{e.preventDefault();try{paste(e.clipboardData.getData("text/plain"));}catch(error){setMessage(String(error));}}}/></FieldLabel>
    </FieldGroup>
    {message&&<Text as="p" role="alert">{message}</Text>}
    <ScrollRegion label="Table editor">
      <EditableGrid aria-label="Editable table">
        <GridHead><GridRow><GridHeader scope="col">Row</GridHeader>{columns.map((column,index)=><GridHeader key={column.id} scope="col">
          <FieldInput aria-label={"Column "+(index+1)+" title"} maxLength={256} value={column.title} onChange={e=>changeColumn(index,{...column,title:e.target.value})}/>
          <FieldSelect aria-label={"Column "+(index+1)+" type"} value={column.type} onChange={e=>changeColumn(index,{...column,type:e.target.value as Column["type"]})}>
            <FieldOption value="text">Text</FieldOption><FieldOption value="number">Number</FieldOption><FieldOption value="boolean">Boolean</FieldOption>
          </FieldSelect>
        </GridHeader>)}</GridRow></GridHead>
        <GridBody>{rows.slice(start,start+25).map((row,position)=><GridRow key={row.id}>
          <GridCell><Button presentation="icon" size="small" aria-label={"Remove row "+(start+position+1)} onClick={()=>update({columns,rows:rows.filter(item=>item.id!==row.id)})}><Icon name="close"/></Button></GridCell>
          {columns.map(({id,title,type},index)=>{
            const cell=row.cells[index]??null,label=title+", row "+(start+position+1);
            return <GridCell key={id}>{type==="boolean"
              ?<FieldSelect aria-label={label} value={asText(cell)} onChange={e=>setCell(row.id,index,e.target.value===""?null:e.target.value==="true")}>
                <FieldOption value="">Empty</FieldOption><FieldOption value="true">True</FieldOption><FieldOption value="false">False</FieldOption>
              </FieldSelect>
              :<FieldInput aria-label={label} type={type==="number"?"number":"text"} step={type==="number"?"any":undefined}
                value={asText(cell)} onChange={e=>setCell(row.id,index,e.target.value===""?null:type==="number"?e.target.valueAsNumber:e.target.value)}/>}
            </GridCell>;
          })}
        </GridRow>)}</GridBody>
      </EditableGrid>
    </ScrollRegion>
    <Layout className="context-tools">
      {rows.length>25&&<><Button icon="previous" size="small" disabled={!start} onClick={()=>setPage(start/25-1)}>Previous rows</Button>
        <Button icon="next" size="small" disabled={start+25>=rows.length} onClick={()=>setPage(start/25+1)}>Next rows</Button></>}
      <Button icon="add" size="small" onClick={()=>{update({columns,rows:[...rows,{id:uid(),cells:columns.map(()=>null)}]});setPage(Math.floor(rows.length/25));}}>Add row</Button>
      <Button icon="add" size="small" disabled={columns.length>=64} onClick={()=>update({columns:[...columns,{id:uid(),title:"Column "+(columns.length+1),type:"text"}],rows:rows.map(row=>({...row,cells:[...row.cells,null]}))})}>Add column</Button>
      <Button icon="save" variant="primary" disabled={!draft.title.trim()||columns.some(column=>!column.title.trim())} onClick={()=>onSave(draft)}>Use table</Button>
    </Layout>
  </ModalWindow>;
}
