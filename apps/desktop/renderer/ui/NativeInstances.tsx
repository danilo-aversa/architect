// One trusted native instance registry for the catalogue and prototype player.
// The registry never evaluates project-supplied source or CSS.
import {useState,type ReactNode} from "react";
import {Button,ButtonGroup,ToggleButton,type ButtonVariant,type ButtonSize} from "./Buttons.js";
import {Icon,IconButton,icons,type IconName} from "./Icon.js";
import {FieldInput,FieldLabel,FieldSelect,FieldOption,FieldTextArea,FieldGroup,NavButton,RecordTitleInput,Text,Layout,ConnectionDot,EditableGrid,GridHead,GridBody,GridRow,GridHeader,GridCell,ScrollableContent,Form} from "./Structure.js";
import {Accordion,AccordionSection,ListRow,Divider,FilterChip,Pagination} from "./Collections.js";
import {Checkbox,Switch,TextField,TextArea,Dropdown,NumberField,ReadOnlyValue,RadioGroup,Slider,SearchField,SettingRow} from "./Controls.js";
import {PasswordField,FieldCounter} from "./FieldExtras.js";
import {StatusBadge,Tag,ProgressBar,DataTable,RelativeDate,TreeView} from "./DataDisplay.js";
import type {DataRow,DataColumn} from "./data-model.js";
import {LoadingBadge,LoadingState,ModalWindow,Banner,InteractivePopover,ArmedAction,type FeedbackTone} from "./Feedback.js";
import {Panel,SelectableCard,EmptyState,SplitPane,ScrollRegion} from "./Surfaces.js";
import {RecordToolbar,CollectionHeader,WorkspaceEmpty,Metrics,RecordBody} from "./Workspace.js";
import {ActionMenu,OverflowToolbar,Breadcrumb,SecondaryNavigation,BrowserTabs,type NavItem,type NavAction,type TabItem} from "./Navigation.js";
import {ApplicationTitlebar} from "./ApplicationFrame.js";
import {Autocomplete,TokenInput} from "./AdvancedInputs.js";
import {Tooltip} from "./Tooltip.js";
import {MarkdownView} from "./MarkdownView.js";
import type {StudioNode} from "./PrototypeStudio.js";

const kinds:Readonly<Record<string,string>>={"component.button":"Button","component.nav-button":"Button","component.toggle-button":"Button","component.icon-button":"Button","component.list-row":"Button","component.field-input":"Input","component.field-label":"Input","component.field-select":"Input","component.field-option":"Input","component.field-text-area":"Input","component.text-field":"Input","component.text-area":"Input","component.dropdown":"Input","component.number-field":"Input","component.password-field":"Input","component.record-title-input":"Input","component.checkbox":"Checkbox","component.switch":"Checkbox","component.radio-group":"Checkbox","component.accordion":"Accordion","component.text":"Text","component.tag":"Text","component.status-badge":"Text","component.progress-bar":"Text","component.read-only-value":"Text","component.field-counter":"Text","component.loading-badge":"Text","component.loading-state":"Text","component.divider":"Text","component.panel":"Card","component.selectable-card":"Card","component.record-toolbar":"Frame","component.collection-header":"Frame","component.data-table":"Table","component.modal":"Modal","component.button-group":"Frame","component.slider":"Input","component.search-field":"Input","component.filter-chip":"Button","component.pagination":"Frame","component.banner":"Card","component.connection-dot":"Text","component.metrics":"Frame","component.workspace-empty":"Card","component.empty-state":"Card","component.breadcrumb":"Navigation","component.secondary-navigation":"Navigation","component.tree-view":"Navigation","component.editable-grid":"Table","component.application-titlebar":"Frame","component.split-pane":"Frame","component.scroll-region":"Frame","component.scrollable-content":"Frame","component.layout":"Frame","component.record-body":"Frame","component.icon":"Text","component.action-menu":"Button","component.overflow-toolbar":"Frame","component.token-input":"Input","component.autocomplete":"Input","component.interactive-popover":"Button","component.armed-action":"Button","component.tooltip":"Button","component.setting-row":"Frame","component.markdown-view":"Frame","component.accordion-group":"Accordion","component.relative-date":"Text","component.form":"Frame","component.field-group":"Frame","component.browser-tabs":"Frame"};
export function nativeInstanceKind(key:string):string|null{return Object.hasOwn(kinds,key)?kinds[key]:null;}
export function NativeButton({label,variant,size,icon,presentation,state,onAction}:{label:string;variant:ButtonVariant;size?:ButtonSize;icon?:string;presentation?:"standard"|"icon";state:string;onAction:()=>void}){
 const glyph=icon&&Object.hasOwn(icons,icon)?icon as IconName:undefined;
 return <Button variant={variant} size={size} icon={glyph} presentation={presentation} aria-label={presentation==="icon"?label:undefined} disabled={state==="Disabled"} loading={state==="Loading"} onClick={onAction}>{presentation==="icon"?null:label}</Button>;
}
export function NativeInstance({node:n,onAction=()=>{}}:{node:StudioNode;onAction?:(label:string,target?:string)=>void}){
 const key=n.componentKey||"",action=()=>onAction(n.label,n.targetScreen);
 const icon=n.icon&&Object.hasOwn(icons,n.icon)?n.icon as IconName:undefined;
 const items=n.value.split("\n").filter(Boolean),labels=items.length?items:["Option A","Option B","Option C"];
 const disabled=n.state==="Disabled";
 const choices=labels.map((label,i)=>({label,value:String(i)}));
 const navItems:NavItem[]=labels.map((label,i)=>({id:String(i),label,icon:icon||"file"}));
 const actions:NavAction[]=navItems.map(i=>({...i,run:()=>onAction(i.label,n.targetScreen)}));
 const [value,setValue]=useState(n.value),[checked,setChecked]=useState(n.selected??n.value==="true"),[open,setOpen]=useState(false),[choice,setChoice]=useState(choices[0].value);
 const [number,setNumber]=useState(Math.max(0,Math.min(100,Number(n.value)||0))),[visible,setVisible]=useState(true),[page,setPage]=useState(1);
 const [tokens,setTokens]=useState(items),[opened,setOpened]=useState<string[]>(n.expanded?["0"]:[]);
 const [tabs,setTabs]=useState<TabItem[]>(navItems.map(i=>({id:i.id,label:i.label,content:i.label,closable:true})));
 let control:ReactNode;
  switch(key){
  case "component.button":control=<NativeButton label={n.label} variant={n.variant} size={n.size} icon={n.icon} presentation={n.presentation} state={n.state} onAction={action}/>;break;
  case "component.nav-button":control=<NavButton active={checked} disabled={disabled} onClick={()=>{setChecked(true);action();}}>{icon&&<Icon name={icon}/>}<span>{n.label}</span></NavButton>;break;
  case "component.toggle-button":control=<ToggleButton pressed={checked} onToggle={v=>{setChecked(v);action();}} disabled={disabled} variant={n.variant}>{n.label}</ToggleButton>;break;
  case "component.icon-button":control=<IconButton name={icon||"add"} label={n.label} disabled={disabled} onClick={action}/>;break;
  case "component.list-row":control=<ListRow label={n.label} detail={n.value} icon={icon} selected={checked} disabled={disabled} onClick={()=>{setChecked(true);action();}}/>;break;
  case "component.field-input":case "component.field-label":control=<FieldLabel>{n.label}<FieldInput value={value} disabled={disabled} onChange={e=>setValue(e.target.value)}/></FieldLabel>;break;
  case "component.field-select":case "component.field-option":control=<FieldLabel>{n.label}<FieldSelect aria-label={n.label} disabled={disabled} value={choice} onChange={e=>setChoice(e.target.value)}>{choices.map(o=><FieldOption key={o.value} value={o.value}>{o.label}</FieldOption>)}</FieldSelect></FieldLabel>;break;
  case "component.field-text-area":control=<FieldLabel>{n.label}<FieldTextArea value={value} disabled={disabled} onChange={e=>setValue(e.target.value)} rows={3}/></FieldLabel>;break;
  case "component.text-field":control=<TextField label={n.label} value={value} onChange={setValue} disabled={disabled}/>;break;
  case "component.text-area":control=<TextArea label={n.label} value={value} onChange={setValue} disabled={disabled}/>;break;
  case "component.dropdown":control=<Dropdown label={n.label} value={choice} options={choices} onChange={setChoice} disabled={disabled}/>;break;
  case "component.number-field":control=<NumberField label={n.label} value={value||"0"} onChange={setValue} min={-1000000} max={1000000}/>;break;
  case "component.password-field":control=<PasswordField label={n.label} value={value} onChange={setValue} disabled={disabled} autoComplete="off"/>;break;
  case "component.record-title-input":control=<RecordTitleInput label={n.label} value={value} onChange={setValue} maxLength={512}/>;break;
  case "component.checkbox":control=<Checkbox label={n.label} checked={checked} onChange={setChecked} disabled={disabled}/>;break;
  case "component.switch":control=<Switch label={n.label} checked={checked} onChange={setChecked}/>;break;
  case "component.radio-group":control=<RadioGroup label={n.label} options={choices.map(o=>o.label)} value={choices.find(o=>o.value===choice)?.label||choices[0].label} onChange={v=>setChoice(choices.find(o=>o.label===v)?.value||"0")}/>;break;
  case "component.accordion":control=<AccordionSection label={n.label} defaultOpen={n.expanded}><Text as="p">{n.value}</Text></AccordionSection>;break;
  case "component.text":control=<Text as={n.textRole||"p"}>{n.label}</Text>;break;
  case "component.tag":control=<Tag>{n.label}</Tag>;break;
  case "component.status-badge":control=<StatusBadge label={n.label} tone={n.tone||(n.state==="Loading"?"running":disabled?"neutral":"info")}/>;break;
  case "component.progress-bar":control=<ProgressBar label={n.label} value={Math.max(0,Math.min(100,Number(n.value)||0))}/>;break;
  case "component.read-only-value":control=<ReadOnlyValue label={n.label} value={n.value}/>;break;
  case "component.field-counter":control=<FieldCounter count={n.value.length} label={n.label}/>;break;
  case "component.loading-badge":control=<LoadingBadge label={n.label}/>;break;
  case "component.loading-state":control=<LoadingState label={n.label}/>;break;
  case "component.divider":control=<Divider/>;break;
  case "component.panel":control=<Panel title={n.label} collapsible={n.collapsible} defaultOpen={n.expanded??true}>{n.value}</Panel>;break;
  case "component.selectable-card":control=<SelectableCard title={n.label} selected={checked} onSelect={()=>{setChecked(v=>!v);action();}}>{n.value}</SelectableCard>;break;
  case "component.record-toolbar":control=<RecordToolbar label={n.label}><Button variant={n.variant} onClick={action}>Save</Button></RecordToolbar>;break;
  case "component.collection-header":control=<CollectionHeader label={n.label} addLabel="Add" onAdd={action} disabled={disabled}/>;break;
  case "component.data-table":{const data=items.map(line=>line.split("|").map(v=>v.trim()));const headings=data.shift()||["Name","Status"];const used=new Set<DataColumn["id"]>();const textKeys:DataColumn["id"][]=["name","status","category","reference"];const columns:DataColumn[]=[];for(const label of headings){const preferred=label.toLowerCase();const id=preferred==="progress"&&!used.has("progress")?"progress":preferred==="updated"&&!used.has("updated")?"updated":textKeys.find(key=>!used.has(key));if(!id)break;used.add(id);columns.push({id,label,numeric:id==="progress"});}if(columns.length!==headings.length){control=<Text role="status">DataTable requires at most four text columns plus Progress and Updated.</Text>;break;}const rows:DataRow[]=data.map((cells,i)=>{const row:DataRow={id:"r"+i,name:"",status:"",category:"",reference:"",progress:0,updated:0};columns.forEach((column,j)=>{if(column.id==="progress"||column.id==="updated")row[column.id]=Number(cells[j])||0;else if(column.id!=="id")row[column.id]=cells[j]||"";});return row;});control=<DataTable columns={columns} rows={rows}/>;break;}
  case "component.modal":control=<><Button variant={n.variant} disabled={disabled} onClick={()=>setOpen(true)}>{n.label}</Button><ModalWindow open={open} title={n.nativeTitle||n.label} onClose={()=>setOpen(false)} footer={<Button variant="primary" onClick={()=>{setOpen(false);action();}}>{n.actionLabel||"Apply"}</Button>}><Text as="p">{n.value}</Text></ModalWindow></>;break;
  case "component.button-group":control=<ButtonGroup label={n.label}>{labels.map((label,i)=><Button key={i} variant={i===0?n.variant:"secondary"} disabled={disabled} onClick={()=>onAction(label,n.targetScreen)}>{label}</Button>)}</ButtonGroup>;break;
  case "component.slider":control=<Slider label={n.label} value={number} onChange={setNumber}/>;break;
  case "component.search-field":control=<SearchField label={n.label} value={value} onChange={setValue} filter={choice} filters={choices} onFilter={setChoice}/>;break;
  case "component.filter-chip":control=visible?<FilterChip label={n.label} disabled={disabled} onRemove={()=>{setVisible(false);action();}}/>:<Button onClick={()=>setVisible(true)}>Restore {n.label}</Button>;break;
  case "component.pagination":control=<Pagination label={n.label} page={page} pageCount={Math.max(1,Math.min(1000,Math.floor(Number(n.value)||10)))} onPage={setPage} disabled={disabled}/>;break;
  case "component.banner":control=<Banner title={n.label} message={n.value} tone={n.tone&&["info","success","warning","danger"].includes(n.tone)?n.tone as FeedbackTone:"info"}/>;break;
  case "component.connection-dot":control=<ConnectionDot className={checked?"online":""}/>;break;
  case "component.metrics":control=<Metrics label={n.label} items={labels.map(label=>{const [key,...rest]=label.split("|");return{label:key.trim(),value:rest.join("|").trim()||"—"};})}/>;break;
  case "component.workspace-empty":control=<WorkspaceEmpty icon={icon||"folder"} message={n.label}/>;break;
  case "component.empty-state":control=<EmptyState icon={icon||"folder"} message={n.label} description={n.value}/>;break;
  case "component.breadcrumb":control=<Breadcrumb label={n.label} items={labels.map((label,i)=>({id:String(i),label,run:i<labels.length-1?()=>onAction(label,n.targetScreen):undefined}))}/>;break;
  case "component.secondary-navigation":control=<SecondaryNavigation label={n.label} items={navItems} active={choice} onSelect={setChoice}/>;break;
  case "component.tree-view":control=<TreeView nodes={navItems.map(i=>({id:i.id,label:i.label,icon:i.icon}))} selected={choice} onSelect={setChoice}/>;break;
  case "component.editable-grid":{const data=items.map(line=>line.split("|").map(v=>v.trim()));const headings=data.shift()||["Name","Status"];control=<EditableGrid aria-label={n.label}><GridHead><GridRow>{headings.map((label,i)=><GridHeader key={i}>{label}</GridHeader>)}</GridRow></GridHead><GridBody>{data.map((row,i)=><GridRow key={i}>{headings.map((_,j)=><GridCell key={j}><FieldInput aria-label={headings[j]+" "+(i+1)} defaultValue={row[j]||""}/></GridCell>)}</GridRow>)}</GridBody></EditableGrid>;break;}
  case "component.application-titlebar":control=<ApplicationTitlebar title={n.label} preview windowControls={{minimize:()=>onAction("Minimize"),maximize:()=>onAction("Maximize"),close:()=>onAction("Close"),maximized:false,minimized:false}}/>;break;
  case "component.split-pane":control=<SplitPane first={<Text>{labels[0]}</Text>} second={<Text>{labels[1]||"Content"}</Text>} resizable/>;break;
  case "component.scroll-region":control=<ScrollRegion label={n.label}>{labels.map((label,i)=><Text as="p" key={i}>{label}</Text>)}</ScrollRegion>;break;
  case "component.scrollable-content":control=<ScrollableContent label={n.label} format="pre">{n.value}</ScrollableContent>;break;
  case "component.layout":control=<Layout>{labels.map((label,i)=><Text key={i}>{label}</Text>)}</Layout>;break;
  case "component.record-body":control=<RecordBody><Text>{n.value||n.label}</Text></RecordBody>;break;
  case "component.icon":control=<Icon name={icon||"help"}/>;break;
  case "component.action-menu":control=<ActionMenu label={n.label} actions={actions} disabled={disabled}/>;break;
  case "component.overflow-toolbar":control=<OverflowToolbar label={n.label} actions={actions}/>;break;
  case "component.token-input":control=<TokenInput label={n.label} values={tokens} onChange={setTokens} disabled={disabled}/>;break;
  case "component.autocomplete":control=<Autocomplete label={n.label} query={value} options={labels.map((label,i)=>({id:String(i),label}))} onQuery={setValue} onSelect={option=>{setValue(option.label);setOpen(false);}} disabled={disabled} open={open} onOpenChange={setOpen}/>;break;
  case "component.interactive-popover":control=<InteractivePopover label={n.label}><Text as="p">{n.value}</Text><Button onClick={action}>Apply</Button></InteractivePopover>;break;
  case "component.armed-action":control=<ArmedAction label={n.label} disabled={disabled} onConfirm={action}/>;break;
  case "component.tooltip":control=<Tooltip text={n.value||n.label}><Button variant={n.variant} disabled={disabled} onClick={action}>{n.label}</Button></Tooltip>;break;
  case "component.setting-row":control=<SettingRow label={n.label}><Switch label={n.actionLabel||"Enabled"} checked={checked} onChange={setChecked}/></SettingRow>;break;
  case "component.markdown-view":control=<MarkdownView source={n.value} label={n.label}/>;break;
  case "component.accordion-group":control=<Accordion label={n.label} items={labels.map((label,i)=>({id:String(i),label,content:<Text>{label}</Text>}))} opened={opened} onChange={setOpened} multiple/>;break;
  case "component.relative-date":control=<RelativeDate value={Number(n.value)||1768478400000}/>;break;
  case "component.form":control=<Form onSubmit={event=>{event.preventDefault();action();}}><TextField label={n.label} value={value} onChange={setValue}/><Button variant={n.variant} type="submit">{n.actionLabel||"Save"}</Button></Form>;break;
  case "component.field-group":control=<FieldGroup disabled={disabled}><TextField label={n.label} value={value} onChange={setValue}/></FieldGroup>;break;
  case "component.browser-tabs":control=<BrowserTabs tabs={tabs} active={choice} onSelect={setChoice} onMove={(from,to)=>setTabs(current=>{const a=[...current],i=a.findIndex(v=>v.id===from),j=a.findIndex(v=>v.id===to);if(i>=0&&j>=0)a.splice(j,0,a.splice(i,1)[0]);return a;})} onClose={id=>setTabs(current=>current.filter(v=>v.id!==id))}/>;break;
  default:control=<Text role="status">Unavailable native instance: {key}</Text>;
  }
 return <>{control}</>;
}
