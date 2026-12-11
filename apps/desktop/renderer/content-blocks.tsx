import {useEffect,useLayoutEffect,useState} from "react";
import {AccordionSection,ActionMenu,ArchitectureGraph,Button,ExecutableSurface,EditableGrid,FieldGroup,FieldInput,FieldLabel,FieldOption,FieldSelect,FieldTextArea,GridBody,
  GridCell,GridHead,GridHeader,GridRow,Icon,Layout,MermaidImage,ModalWindow,PlottedChart,PrototypeImage,ScrollRegion,StudioPlayer,Text,VectorImage,type ChartPayload,type ContentSourceTarget,type MapEdge,type StudioDocument} from "./ui/index.js";
import {ContentSourceEditor,createBundleDraft,type BundleDraft,type BundleRef,type SourcePage} from "./content-source-editor.js";

type Parent={projectId:string;documentId?:string;id:string;revision:string|null};
type Pin={id:string;revision:string};
type Cell=string|number|boolean|null;
type Column={id:string;title:string;type:"text"|"number"|"boolean"|"date"};
type Table={columns:Column[];rows:{id:string;cells:Cell[]}[]};
type Source={source:string};
type Raster={assetHash:string;alt:string};
type RuntimeLink={id:string;revision:string;target?:ContentSourceTarget};
type Payloads={table:Table;diagram:Source;drawing:Source;image:Raster;chart:ChartPayload;reference:ReferencePayload;interactive:BundleDraft|BundleRef};
type Kind=keyof Payloads;
type Visual<K extends Kind=Kind>={[P in K]:{kind:P;payload:Payloads[P]}}[K];
type Block=Pin&{title?:string;summary?:string;schemaVersion?:number;status?:string;reference?:ResolvedReference;runtime?:RuntimeLink}&Partial<Visual>;
type Put<K extends Kind=Kind>={op:"put";id:string;blockRevision?:string;draftAnchor?:boolean;title:string;summary:string}&Visual<K>;
const labels:Record<Kind,string>={table:"Table",diagram:"Diagram",chart:"Chart",drawing:"Drawing",image:"Image",reference:"Project reference",interactive:"Interactive app"};
type Remove={op:"remove";id:string;blockRevision:string};
type Move={op:"move";id:string;blockRevision:string;bodyOffset?:number};
export type ContentBlockEdit=Put|Remove|Move;
type Page={items:Block[];nextOffset:number|null};

const api=window.architect;
const uid=()=>crypto.randomUUID();
const emptyTable=():Table=>({columns:[{id:uid(),title:"Column 1",type:"text"}],rows:[{id:uid(),cells:[null]}]});
const asText=(cell:Cell)=>cell===null?"":String(cell);

const waitingReads:Array<()=>void>=[];
let activeReads=0;
function readBlocks(parent:Parent,options:Record<string,unknown>={}){
  return new Promise<Page>((resolve,reject)=>{
    const start=()=>{
      activeReads++;
      void api.call<Page>(parent.documentId?"document.section.blocks.read":"note.blocks.read",{
        projectId:parent.projectId,documentId:parent.documentId,id:parent.id,revision:parent.revision,...options
      }).then(resolve,reject).finally(()=>{activeReads--;waitingReads.shift()?.();});
    };
    if(activeReads<8)start();
    else waitingReads.push(start);
  });
}

function readBlockSource(parent:Parent,blockId:string,blockRevision:string,options:Record<string,unknown>){
  return api.call<{source:SourcePage}>(parent.documentId?"document.section.blocks.read":"note.blocks.read",{
    projectId:parent.projectId,documentId:parent.documentId,id:parent.id,revision:parent.revision,view:"source",blockId,blockRevision,...options
  }).then(response=>response.source);
}

export function ContentBlockCard({parent,pin}:{parent:Parent;pin:Pin}){
  const [block,setBlock]=useState<Block|null>(null);
  const [failed,setFailed]=useState(false),[expanded,setExpanded]=useState(false),[refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let active=true;
    setFailed(false);
    void readBlocks(parent,{view:"data",blockId:pin.id,blockRevision:pin.revision}).then(page=>{
      if(!active)return;
      const item=page.items[0];
      if(item?.kind&&item.schemaVersion===1&&item.payload)setBlock(item);
      else setFailed(true);
    },()=>{if(active)setFailed(true);});
    return()=>{active=false;};
  },[parent.projectId,parent.documentId,parent.id,parent.revision,pin.id,pin.revision,refresh]);
  if(failed)return <Text as="p" role="status">Content block unavailable</Text>;
  if(!block?.payload)return <Text as="p" role="status">Loading content block…</Text>;
  return <Layout as="section" className="arch-block" aria-label={block.title} data-block-revision={block.revision}>
    <Layout className="context-tools">
      <Text as="h3">{block.title}</Text>
      <Button presentation="icon" size="small" title={"Expand "+block.kind} aria-label={"Expand "+block.kind} onClick={()=>setExpanded(true)}><Icon name="fit"/></Button>
    </Layout>
    {block.summary&&<Text as="p">{block.summary}</Text>}
    {block.kind==="reference"?<ProjectReferenceView reference={block.reference} projectId={parent.projectId} title={block.title??"Project source"}
      onRefresh={()=>setRefresh(value=>value+1)}/>:<NativeBlockView projectId={parent.projectId} title={block.title??"Content block"} visual={block as Visual} runtime={block.runtime}/>}
    {expanded&&<ModalWindow open title={block.title??"Content block"} closeLabel={"Close expanded "+block.kind} size="fullscreen" movable={false} onClose={()=>setExpanded(false)}>
      {block.kind==="reference"?<ProjectReferenceView reference={block.reference} projectId={parent.projectId} title={block.title??"Project source"}
        onRefresh={()=>setRefresh(value=>value+1)}/>:<NativeBlockView projectId={parent.projectId} title={block.title??"Content block"} visual={block as Visual} runtime={block.runtime}/>}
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

function draftMarker(id:string){return ["\x60\x60\x60architect-block",id+"@1","\x60\x60\x60"].join("\n");}

export function ContentBlockEditor({parent,body,caret,edits,onChange,onEditingChange}:{parent:Parent;body:string;caret?:number;edits?:ContentBlockEdit[];
  onChange:(edits:ContentBlockEdit[],body?:string,nextCaret?:number)=>void;onEditingChange:(editing:boolean)=>void}){
  const [blocks,setBlocks]=useState<Block[]>([]),[draft,setDraft]=useState<Put|null>(null);
  const [message,setMessage]=useState("");
  const editing=draft!==null;
  useLayoutEffect(()=>{
    if(!editing)return;
    onEditingChange(true);
    return()=>onEditingChange(false);
  },[editing,onEditingChange]);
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
    const keep=pending.filter(item=>item.id!==change.id);
    if(change.op==="put"&&!change.blockRevision&&!change.draftAnchor&&caret!==undefined){
      const nextLine=body.indexOf("\n",Math.min(caret,body.length));
      const position=nextLine===-1?body.length:nextLine+1;
      const before=body.slice(0,position),after=body.slice(position);
      const anchored=before+(before?"\n\n":"")+draftMarker(change.id);
      const markdown=anchored+(after?"\n\n":"")+after;
      onChange([...keep,{...change,draftAnchor:true}],markdown,anchored.length);
    }else{
      onChange([...keep,change]);
    }
  }
  async function editBlock(block:Block){
    const queued=pending.find(item=>item.id===block.id);
    if(queued?.op==="put"){setDraft(queued);return;}
    setMessage("");
    try{
      const current=(await readBlocks(parent,{view:"data",blockId:block.id,blockRevision:block.revision})).items[0];
      if(!current?.kind||!current.payload)throw Error("Content block unavailable.");
      setDraft({op:"put",id:block.id,blockRevision:block.revision,kind:current.kind,title:block.title??"",summary:block.summary??"",payload:current.payload} as Put);
    }catch(error){setMessage(String(error));}
  }
  return <Layout className="arch-block">
    <Layout className="context-tools">
      <ActionMenu label="Insert content block" triggerIcon="add" align="start" actions={(Object.keys(labels) as Kind[]).map(kind=>({
        id:kind,label:labels[kind],icon:"document",run:()=>setDraft(newDraft(kind))
      }))}/>
    </Layout>
    {message&&<Text as="p" role="alert">{message}</Text>}
    {blocks.filter(block=>block.kind&&block.schemaVersion===1).map(block=>{
      const queued=pending.find(item=>item.id===block.id);
      const label=queued?.op==="put"?queued.title:block.title;
      return <Layout key={block.id} className="context-tools">
        <Text>{label}{queued&&" · Pending"}</Text>
        <ActionMenu label={"Actions for "+label} align="start" actions={queued?[{id:"undo",label:"Discard block change",icon:"close",run:()=>onChange(pending.filter(item=>item.id!==block.id))}]:[
          {id:"edit",label:"Edit block",icon:"edit",run:()=>void editBlock(block)},
          {id:"start",label:"Move to start",icon:"up",run:()=>stage({op:"move",id:block.id,blockRevision:block.revision,bodyOffset:0})},
          {id:"end",label:"Move to end",icon:"down",run:()=>stage({op:"move",id:block.id,blockRevision:block.revision})},
          {id:"remove",label:"Remove block",icon:"close",run:()=>stage({op:"remove",id:block.id,blockRevision:block.revision})}
        ]}/>
      </Layout>;
    })}
    {pending.map(item=>item.op==="put"&&!item.blockRevision&&<Layout key={item.id} className="context-tools">
      <Text>{item.title} · Pending</Text><Button icon="edit" size="small" onClick={()=>setDraft(item)}>Edit block</Button>
      <Button icon="close" size="small" onClick={()=>onChange(pending.filter(edit=>edit.id!==item.id),item.draftAnchor?body.replace(draftMarker(item.id),""):undefined)}>Discard block</Button>
    </Layout>)}
    {draft&&(draft.kind==="table"
      ?<ContentTableEditor key={draft.id} initial={draft} onClose={()=>setDraft(null)} onSave={value=>{stage(value);setDraft(null);}}/>
      :<NativeBlockEditor key={draft.id} initial={draft} projectId={parent.projectId}
        readSource={draft.blockRevision?options=>readBlockSource(parent,draft.id,draft.blockRevision!,options):undefined} onClose={()=>setDraft(null)} onSave={value=>{stage(value);setDraft(null);}}/> )}
  </Layout>;
}

function ContentTableEditor({initial,onSave,onClose}:{initial:Put<"table">;onSave:(value:Put<"table">)=>void;onClose:()=>void}){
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
            <FieldOption value="text">Text</FieldOption><FieldOption value="number">Number</FieldOption><FieldOption value="boolean">Boolean</FieldOption><FieldOption value="date">Date</FieldOption>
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
              :<FieldInput aria-label={label} type={type==="number"||type==="date"?type:"text"} step={type==="number"?"any":undefined}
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

function newDraft(kind:Kind):Put{
  const header={op:"put" as const,id:uid(),title:labels[kind],summary:""};
  switch(kind){
    case "table":return {...header,kind,payload:emptyTable()};
    case "diagram":return {...header,kind,payload:{source:"flowchart LR\n  A[Start] --> B[Finish]"}};
    case "drawing":return {...header,kind,payload:{source:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120">\n  <rect x="20" y="20" width="200" height="80" rx="8" fill="#2278bc"/>\n</svg>'}};
    case "image":return {...header,kind,payload:{assetHash:"",alt:""}};
    case "reference":return {...header,kind,payload:{mode:"live",target:{kind:"component"}}};
    case "interactive":return {...header,kind,payload:createBundleDraft()};
    case "chart":return {...header,kind,payload:{configuration:{type:"bar",unit:""},
      data:{categories:["A","B"],series:[{id:uid(),label:"Value",values:[2,4]}]}}};
  }
}

function NativeBlockView({projectId,title,visual,runtime}:{projectId:string;title:string;visual:Visual;runtime?:RuntimeLink}){
  switch(visual.kind){
    case "table":return <ContentTable title={title} data={visual.payload}/>;
    case "diagram":return <MermaidImage source={visual.payload.source} label={title}/>;
    case "drawing":return <VectorImage source={visual.payload.source} label={title}/>;
    case "image":return <ManagedBlockImage projectId={projectId} hash={visual.payload.assetHash} alt={visual.payload.alt}/>;
    case "interactive":return runtime?<KnowledgeRuntimePreview projectId={projectId} id={runtime.id} revision={runtime.revision} contentTarget={runtime.target}/>
      :<Text as="p" role="status">Executable content unavailable</Text>;
    case "chart":{
      const {data,configuration}=visual.payload;
      const table:Table={
        columns:[{id:"category",title:"Category",type:"text"},...data.series.map((series):Column=>({id:series.id,title:series.label,type:"number"}))],
        rows:data.categories.map((category,index)=>({id:String(index),cells:[category,...data.series.map(series=>series.values[index]??null)]})),
      };
      return <>
        <PlottedChart data={data} configuration={configuration} label={title}/>
        <AccordionSection label="Chart data"><ContentTable title={title+" data"} data={table}/></AccordionSection>
      </>;
    }
  }
}

function ManagedBlockImage({projectId,hash,alt}:{projectId:string;hash:string;alt:string}){
  const [image,setImage]=useState<{mime:string;hex:string}|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    setImage(null);setFailed(false);
    if(hash)void api.call<{mime:string;hex:string}>("architecture.ui.asset.get",{projectId,hash}).then(value=>{
      if(active)setImage(value);
    },()=>{if(active)setFailed(true);});
    return()=>{active=false;};
  },[projectId,hash]);
  return image?<PrototypeImage mime={image.mime} hex={image.hex} alt={alt} variant="presentation"/>
    :failed?<Text as="p" role="status">Managed image unavailable</Text>
    :hash?<Text as="p" role="status">Loading image…</Text>:null;
}

function chartText(data:ChartPayload["data"]){
  const header=["Category",...data.series.map(series=>series.label)].join("\t");
  return [header,...data.categories.map((category,index)=>
    [category,...data.series.map(series=>series.values[index]??"")].join("\t"))].join("\n");
}

function chartData(source:string,previous:ChartPayload):ChartPayload["data"]{
  const [header,...rows]=source.replace(/\r\n?/g,"\n").replace(/\n+$/,"").split("\n").map(line=>line.split("\t"));
  const names=header?.slice(1)??[];
  if(!names.length||names.length>8||names.some(name=>!name.trim())||!rows.length||rows.length>240){
    throw Error("Enter 1–8 named series and 1–240 categories as tab-separated values.");
  }
  if(rows.some(row=>row.length>names.length+1||!row[0]?.trim()))throw Error("Each row needs a category and the advertised columns.");
  const series=names.map((label,j)=>({id:previous.data.series[j]?.id??uid(),label,values:rows.map(row=>{
    const value=row[j+1];
    if(!value?.trim())return null;
    const number=Number(value);
    if(!Number.isFinite(number))throw Error("Chart values must be finite numbers or empty.");
    return number;
  })}));
  const kind=previous.configuration.type;
  if((kind==="pie"||kind==="donut")&&(series.length!==1||series[0]!.values.some(value=>value!==null&&value<0))){
    throw Error("Pie and donut charts need one series with nonnegative values.");
  }
  return {categories:rows.map(row=>row[0]!),series};
}

function NativeBlockEditor({initial,projectId,readSource,onSave,onClose}:{initial:Put<Exclude<Kind,"table">>;projectId:string;
  readSource?:(options:Record<string,unknown>)=>Promise<SourcePage>;onSave:(value:Put)=>void;onClose:()=>void}){
  const [draft,setDraft]=useState(initial),[preview,setPreview]=useState(false),[busy,setBusy]=useState(false);
  const [dataset,setDataset]=useState(initial.kind==="chart"?chartText(initial.payload.data):"");
  const [message,setMessage]=useState(""),[sourceReady,setSourceReady]=useState(false);
  let chart:ChartPayload|undefined;
  let chartError="";
  if(draft.kind==="chart"){
    try{chart={...draft.payload,data:chartData(dataset,draft.payload)};}
    catch(error){chartError=error instanceof Error?error.message:String(error);}
  }
  async function importImage(){
    if(draft.kind!=="image"||busy)return;
    setBusy(true);setMessage("");
    try{
      const asset=await api.importUiImage(projectId);
      if(asset)setDraft({...draft,payload:{...draft.payload,assetHash:asset.hash}});
    }catch(error){setMessage(String(error));}finally{setBusy(false);}
  }
  const canSave=draft.title.trim()&&(draft.kind==="chart"?!!chart
    :draft.kind==="image"?draft.payload.assetHash&&draft.payload.alt.trim()
    :draft.kind==="interactive"?sourceReady
    :draft.kind==="reference"?(draft.payload.target.kind==="chronology"||!!draft.payload.target.id)
      &&(draft.payload.mode!=="pinned"||!!draft.payload.target.revision)
      &&(draft.payload.target.kind!=="register"||!!draft.payload.target.columnIds?.length)
    :draft.payload.source.trim());
  const resolved=draft.kind==="chart"&&chart?{...draft,payload:chart}:draft;
  return <ModalWindow open title={"Edit "+labels[draft.kind].toLowerCase()} closeLabel="Close block editor" size="large" onClose={onClose}>
    <FieldGroup disabled={busy}>
      <FieldLabel>Title<FieldInput value={draft.title} maxLength={256} onChange={event=>setDraft({...draft,title:event.target.value})}/></FieldLabel>
      <FieldLabel>Description<FieldInput value={draft.summary} maxLength={512} onChange={event=>setDraft({...draft,summary:event.target.value})}/></FieldLabel>
      {(draft.kind==="diagram"||draft.kind==="drawing")&&<FieldLabel>{draft.kind==="diagram"?"Mermaid source":"SVG source"}
        <FieldTextArea className="body-input" spellCheck={false} value={draft.payload.source} onChange={event=>setDraft({...draft,payload:{source:event.target.value}})}/>
      </FieldLabel>}
      {draft.kind==="image"&&<>
        <Button icon="folder" size="small" onClick={()=>void importImage()}>{draft.payload.assetHash?"Replace image":"Choose image"}</Button>
        <FieldLabel>Alternative text<FieldInput value={draft.payload.alt} maxLength={512} onChange={event=>setDraft({...draft,payload:{...draft.payload,alt:event.target.value}})}/></FieldLabel>
      </>}
      {draft.kind==="interactive"&&<ContentSourceEditor initial={draft.payload} read={readSource}
        onChange={payload=>setDraft(value=>value.kind==="interactive"?{...value,payload}:value)} onReady={setSourceReady}/>}
      {draft.kind==="reference"&&<ReferenceEditor projectId={projectId} value={draft.payload}
        changed={payload=>setDraft({...draft,payload})}/>}
      {draft.kind==="chart"&&<>
        <FieldLabel>Chart type<FieldSelect value={draft.payload.configuration.type} onChange={event=>setDraft({...draft,payload:{
          ...draft.payload,configuration:{...draft.payload.configuration,type:event.target.value as ChartPayload["configuration"]["type"]}
        }})}>
          {(["bar","line","pie","donut","area","scatter"] as const).map(type=><FieldOption key={type} value={type}>{type[0]?.toUpperCase()+type.slice(1)}</FieldOption>)}
        </FieldSelect></FieldLabel>
        <FieldLabel>Unit<FieldInput value={draft.payload.configuration.unit} maxLength={64} onChange={event=>setDraft({...draft,payload:{
          ...draft.payload,configuration:{...draft.payload.configuration,unit:event.target.value}
        }})}/></FieldLabel>
        <FieldLabel>Chart data (tab separated)<FieldTextArea className="body-input" value={dataset} onChange={event=>setDataset(event.target.value)}/></FieldLabel>
      </>}
    </FieldGroup>
    {(message||chartError)&&<Text as="p" role="status">{message||chartError}</Text>}
    {preview&&canSave&&<NativeBlockView projectId={projectId} title={draft.title} visual={resolved}/>}
    <Layout className="context-tools">
      {draft.kind!=="reference"&&draft.kind!=="interactive"&&<Button icon="view" size="small" disabled={!canSave||busy} onClick={()=>setPreview(value=>!value)}>{preview?"Hide preview":"Preview"}</Button>}
      <Button icon="save" variant="primary" disabled={!canSave||busy} onClick={()=>onSave(resolved)}>Use block</Button>
    </Layout>
  </ModalWindow>;
}

type ReferenceTarget="component"|"graph"|"prototype"|"work"|"register"|"chronology"|"event";
type ReferencePayload={
  mode:"live"|"pinned"|"snapshot";
  target:{kind:ReferenceTarget;id?:string;revision?:string;columnIds?:string[]};
  view?:"table"|ChartPayload["configuration"]["type"];
};
type ReferenceProjection={
  kind:string;title?:string;status?:string;revision?:string;occurredOn?:string;workId?:string;
  sourceTitle?:string;nextRowOffset?:number|null;partial?:boolean;
  data?:Table|ChartPayload["data"];configuration?:ChartPayload["configuration"];
  nodes?:{id:string;title:string;kind:string;status:string;revision:string}[];
  edges?:MapEdge[];
  events?:{id:string;title:string;occurredOn:string}[];
  native?:StudioDocument;runtime?:{id:string;revision:string};
};
type ResolvedReference={status:"available"|"unavailable";mode?:ReferencePayload["mode"];observedAt?:string;
  source?:ReferencePayload["target"];projection?:ReferenceProjection};
const targets:Record<ReferenceTarget,string>={component:"Component",graph:"Dependency graph",prototype:"Prototype",
  work:"Work Item",register:"Register",chronology:"Chronology",event:"Event"};

function ProjectReferenceView({reference,title,projectId,onRefresh}:{reference?:ResolvedReference;title:string;projectId:string;
  onRefresh:()=>void}){
  const value=reference?.projection;
  return <Layout as="section" aria-label={title+" reference"}>
    <Layout className="context-tools">
      {reference?.mode&&<Text as="small">{reference.mode==="snapshot"?"Snapshot "+(reference.observedAt??""):reference.mode==="pinned"?"Pinned revision "+(value?.revision??""):"Live reference"}</Text>}
      <Button size="small" variant="link" icon="refresh" onClick={onRefresh}>Refresh reference</Button>
    </Layout>
    {!value?<Text as="p" role="status">Project reference unavailable</Text>
      :value.kind==="table"&&value.data?<ContentTable title={title} data={value.data as Table}/>
      :value.kind==="chart"&&value.data&&value.configuration?<PlottedChart label={title} data={value.data as ChartPayload["data"]} configuration={value.configuration}/>
      :value.kind==="graph"&&value.nodes?<Layout className="ar-content-graph">
        <ArchitectureGraph nodes={value.nodes.map((node,index)=>({
          ...node,name:node.title,x:36+(index%3)*240,y:32+Math.floor(index/3)*130,width:200,height:84
        }))} edges={value.edges??[]} selectedIds={[]} selectedEdgeId={null} onSelection={()=>{}} onEdgeSelect={()=>{}} onOpen={()=>{}}/>
      </Layout>
      :value.kind==="chronology"?<Layout>{value.events?.map(event=><Layout key={event.id} className="context-tools">
        <Text as="small">{event.occurredOn}</Text><Text>{event.title}</Text>
      </Layout>)}</Layout>
      :value.kind==="prototype"&&value.native?.nodes?<StudioPlayer value={value.native} theme={localStorage.getItem("architect-theme")??"dark"}/>
      :value.kind==="prototype"&&value.runtime?<KnowledgeRuntimePreview projectId={projectId} id={value.runtime.id} revision={value.runtime.revision}/>
      :<Layout><Text as="p">{value.workId&&value.workId+" · "}{value.title}</Text>
        {(value.status||value.occurredOn)&&<Text as="small">{value.status??value.occurredOn}</Text>}</Layout>}
    {(value?.partial||value?.nextRowOffset!=null)&&<Text as="small">Showing a bounded source view</Text>}
  </Layout>;
}

type PickedTarget={id:string;title?:string;name?:string;revision?:string;kind?:string;status?:string;uiSubtype?:string};
function ReferenceEditor({projectId,value,changed}:{projectId:string;value:ReferencePayload;changed:(value:ReferencePayload)=>void}){
  const [results,setResults]=useState<PickedTarget[]>([]),[query,setQuery]=useState("");
  const [columns,setColumns]=useState<{id:string;name:string;kind:string}[]>([]);
  const [failed,setFailed]=useState(false);
  const target=value.target,kind=target.kind;
  useEffect(()=>{
    let active=true;
    setResults([]);setFailed(false);
    if(kind==="chronology")return;
    const method=kind==="register"?"register.list":kind==="work"?"work.list":kind==="event"?"chronology.list":"architecture.list";
    void api.call<{items:PickedTarget[]}>(method,{projectId,query,limit:30,domain:kind==="prototype"?"ui":"model"}).then(page=>{
      if(active)setResults((page.items??[]).filter(item=>kind!=="prototype"||item.uiSubtype==="Prototype"));
    },()=>{if(active)setFailed(true);});
    return()=>{active=false;};
  },[projectId,kind,query]);
  useEffect(()=>{
    let active=true;
    setColumns([]);
    if(kind==="register"&&target.id){
      void api.call<{columns:{id:string;name:string;kind:string}[]}>("register.get",{projectId,registerId:target.id,includeReferences:false}).then(record=>{
        if(active)setColumns(record.columns.filter(column=>["Text","Long text","Select","Number","Date","Boolean","Link"].includes(column.kind)));
      },()=>{if(active)setFailed(true);});
    }
    return()=>{active=false;};
  },[projectId,kind,target.id]);
  function updateTarget(id:string){
    const selected=results.find(item=>item.id===id);
    changed({...value,target:{kind,id,revision:selected?.revision,columnIds:kind==="register"?[]:undefined}});
  }
  const picked=target.columnIds??[];
  return <FieldGroup>
    <FieldLabel>Project source<FieldSelect value={kind} onChange={event=>{
      const kind=event.target.value as ReferenceTarget;
      setQuery("");changed({mode:kind==="prototype"?"pinned":"live",target:{kind},view:kind==="register"?"table":undefined});
    }}>{(Object.keys(targets) as ReferenceTarget[]).map(key=><FieldOption key={key} value={key}>{targets[key]}</FieldOption>)}</FieldSelect></FieldLabel>
    <FieldLabel>Reference mode<FieldSelect value={value.mode} onChange={event=>changed({...value,mode:event.target.value as ReferencePayload["mode"]})}>
      <FieldOption value="live">Live</FieldOption>
      {["component","prototype","event"].includes(kind)&&<FieldOption value="pinned">Pinned revision</FieldOption>}
      {["component","graph","register"].includes(kind)&&<FieldOption value="snapshot">Snapshot at save</FieldOption>}
    </FieldSelect></FieldLabel>
    {kind!=="chronology"&&<>
      <FieldLabel>Find source<FieldInput value={query} onChange={event=>setQuery(event.target.value)}/></FieldLabel>
      <FieldLabel>Source record<FieldSelect value={target.id??""} onChange={event=>updateTarget(event.target.value)}>
        <FieldOption value="">Select a record</FieldOption>
        {target.id&&!results.some(item=>item.id===target.id)&&<FieldOption value={target.id}>{target.id}</FieldOption>}
        {results.map(item=><FieldOption key={item.id} value={item.id}>{item.name??item.title??item.id}</FieldOption>)}
      </FieldSelect></FieldLabel>
    </>}
    {value.mode==="pinned"&&<FieldLabel>Source revision<FieldInput value={target.revision??""} onChange={event=>changed({...value,target:{...target,revision:event.target.value}})}/></FieldLabel>}
    {kind==="register"&&target.id&&<>
      <FieldLabel>Register view<FieldSelect value={value.view??"table"} onChange={event=>changed({...value,view:event.target.value as ReferencePayload["view"]})}>
        {(["table","bar","line","pie","donut","area","scatter"] as const).map(item=><FieldOption key={item}>{item}</FieldOption>)}
      </FieldSelect></FieldLabel>
      <FieldLabel>Register column<FieldSelect value="" onChange={event=>{
        const column=event.target.value;
        if(column&&picked.length<8)changed({...value,target:{...target,columnIds:[...picked,column]}});
      }}>
        <FieldOption value="">Add a column in display order</FieldOption>
        {columns.filter(column=>!picked.includes(column.id)).map(column=><FieldOption key={column.id} value={column.id}>{column.name}</FieldOption>)}
      </FieldSelect></FieldLabel>
      {picked.map(id=><Layout key={id} className="context-tools">
        <Text>{columns.find(column=>column.id===id)?.name??id}</Text>
        <Button size="small" icon="close" onClick={()=>changed({...value,target:{...target,columnIds:picked.filter(column=>column!==id)}})}>Remove column</Button>
      </Layout>)}
    </>}
    {failed&&<Text as="p" role="status">Source list unavailable</Text>}
  </FieldGroup>;
}

function KnowledgeRuntimePreview({projectId,id,revision,contentTarget}:{projectId:string;id:string;revision:string;contentTarget?:ContentSourceTarget}){
  const [open,setOpen]=useState(false),[error,setError]=useState("");
  return <>
    <Button size="small" icon="play" onClick={()=>{setError("");setOpen(true);}}>Run preview</Button>
    {open&&<ModalWindow open title="Executable preview" closeLabel="Close executable preview" size="fullscreen" movable={false} onClose={()=>setOpen(false)}>
      {error&&<Text as="p" role="alert">{error}</Text>}
      <Layout className="ar-content-executable">
        <ExecutableSurface projectId={projectId} id={id} revision={revision} contentTarget={contentTarget} selecting={false}
          stop={()=>setOpen(false)} toggle={()=>{}} reveal={()=>{}} onPresented={()=>{}} onError={setError}/>
      </Layout>
    </ModalWindow>}
  </>;
}
