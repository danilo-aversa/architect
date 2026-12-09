import { AccordionSection, Button, CollectionHeader, FieldGroup, FieldInput, FieldLabel, FieldOption, FieldSelect, FieldTextArea, Icon, Layout, Text } from "./ui/index.js";
import {useState} from "react";

export const uiTypes=["Design system","Foundation token","Primitive","Component","Pattern","Layout","Screen/flow","Study","Prototype","Guideline"];
const directives=["Preferred","Allowed","Avoid","Not applicable"];
const nodeKinds=["Heading","Text","Button","Input","Checkbox","Accordion"];
const variants=["primary","secondary","outline","danger","link"] as const;
const states=["Default","Disabled","Loading"];
type Scenario={id:string;directive:string;context:string;surface:string;task:string;state:string;viewport:string;modality:string;rationale:string;exception:string};
type Node={id:string;kind:string;label:string;value:string;variant:typeof variants[number];state:string};
export type UiDesign={subtype:string;key:string;provenance:string;framework?:string;libraryVersion?:string;tags?:string;intent?:string;contract?:string;accessibility?:string;responsive?:string;sourceReference?:string;observations?:string;question?:string;criteria?:string;decision?:string;reference?:string;theme?:string;viewport?:string;scenarios:Scenario[];nodes:Node[]};
export function newUiDesign(subtype="Component"):UiDesign{return {subtype,key:"",provenance:"Declared",scenarios:[],nodes:[]};}
const scenario=():Scenario=>({id:crypto.randomUUID(),directive:"Preferred",context:"",surface:"",task:"",state:"",viewport:"",modality:"",rationale:"",exception:""});
const node=():Node=>({id:crypto.randomUUID(),kind:"Button",label:"Action",value:"",variant:"primary",state:"Default"});
function SelectField({label,value,options,onChange}:{label:string;value:string;options:readonly string[];onChange:(v:string)=>void}){
 return <FieldLabel className="edit-label">{label}<FieldSelect aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>{options.map(x=><FieldOption key={x}>{x}</FieldOption>)}</FieldSelect></FieldLabel>;
}
function ShortField({label,value,onChange,max=512}:{label:string;value:string;onChange:(v:string)=>void;max?:number}){
 return <FieldLabel className="edit-label">{label}<FieldInput aria-label={label} value={value} maxLength={max} onChange={e=>onChange(e.target.value)}/></FieldLabel>;
}
function LongField({label,value,onChange,max=2048}:{label:string;value:string;onChange:(v:string)=>void;max?:number}){
 return <FieldLabel className="edit-label">{label}<FieldTextArea aria-label={label} value={value} maxLength={max} onChange={e=>onChange(e.target.value)}/></FieldLabel>;
}
function PreviewControl({node:n,onAction}:{node:Node;onAction:(v:string)=>void}){
 const [value,setValue]=useState(n.value),[checked,setChecked]=useState(n.value==="true");
 if(n.kind==="Heading")return <Text as="h2">{n.label}</Text>;
 if(n.kind==="Text")return <Text as="p">{n.label}</Text>;
 if(n.kind==="Button")return <Button variant={n.variant} disabled={n.state==="Disabled"} loading={n.state==="Loading"} onClick={()=>onAction(n.label)}>{n.label}</Button>;
 if(n.kind==="Input")return <FieldLabel>{n.label}<FieldInput disabled={n.state==="Disabled"} value={value} onChange={e=>setValue(e.target.value)}/></FieldLabel>;
 if(n.kind==="Checkbox")return <FieldLabel><FieldInput type="checkbox" disabled={n.state==="Disabled"} checked={checked} onChange={e=>setChecked(e.target.checked)}/>{n.label}</FieldLabel>;
 if(n.kind==="Accordion")return <AccordionSection label={n.label}><Text as="p">{n.value}</Text></AccordionSection>;
 return null;
}
export function UiPrototypePreview({value}:{value:UiDesign}){
 const [last,setLast]=useState("");
 return <Layout className="arch-block"><Text as="h2">Interactive prototype</Text><Text as="small">{value.theme||"Current theme"} · {value.viewport||"Current viewport"} · Local simulation</Text><FieldGroup>{value.nodes.map(n=><PreviewControl key={n.id+JSON.stringify(n)} node={n} onAction={setLast}/>)}</FieldGroup>{last&&<Text role="status">Action: {last}</Text>}</Layout>;
}
export function UiDesignEditor({value,onChange}:{value?:UiDesign;onChange:(v:UiDesign)=>void}){
 const ui=value||newUiDesign("Pattern");
 const set=(p:Partial<UiDesign>)=>onChange({...ui,...p});
 const short=(k:"key"|"framework"|"libraryVersion"|"tags"|"sourceReference"|"reference"|"theme"|"viewport",label:string,max=128)=><ShortField label={label} value={ui[k]||""} max={max} onChange={v=>set({[k]:v})}/>;
 const long=(k:"intent"|"contract"|"accessibility"|"responsive"|"observations"|"question"|"criteria"|"decision",label:string)=><LongField label={label} value={ui[k]||""} onChange={v=>set({[k]:v})}/>;
 function editScenario(id:string,p:Partial<Scenario>){set({scenarios:ui.scenarios.map(s=>s.id===id?{...s,...p}:s)});}
 function editNode(id:string,p:Partial<Node>){set({nodes:ui.nodes.map(n=>n.id===id?{...n,...p}:n)});}
 if(!value)return <Button onClick={()=>onChange(newUiDesign("Pattern"))}>Add structured UI/UX metadata</Button>;
 return <>
 <Layout className="arch-fields"><SelectField label="UI/UX subtype" value={ui.subtype} options={uiTypes} onChange={v=>{if(ui.nodes.length&&v!=="Prototype"&&!confirm("Remove prototype composition?"))return;set({subtype:v,nodes:v==="Prototype"?ui.nodes:[]});}}/>{short("key","Canonical key")}<SelectField label="UI provenance" value={ui.provenance} options={["Declared","Observed","Inferred"]} onChange={v=>set({provenance:v})}/>{short("framework","Framework")}{short("libraryVersion","Library version")}{short("tags","Tags",512)}</Layout>
 {long("intent","Intent")}
 <AccordionSection label="Contract and references">{long("contract","Props, variants, slots and states")}{long("accessibility","Accessibility")}{long("responsive","Responsive behavior")}{short("sourceReference","Source reference (declared)",1024)}{short("reference","External reference (not executed)",1024)}{long("observations","Observations")}</AccordionSection>
 <Layout className="arch-block"><CollectionHeader label="Usage scenarios" addLabel="Add usage scenario" onAdd={()=>set({scenarios:[...ui.scenarios,scenario()]})} disabled={ui.scenarios.length>=24}/>
 {ui.scenarios.map((s,i)=><AccordionSection key={s.id} label={(s.context||"Scenario "+(i+1))+" · "+s.directive}><SelectField label="Usage directive" value={s.directive} options={directives} onChange={v=>editScenario(s.id,{directive:v})}/><ShortField label="Usage context" value={s.context} onChange={v=>editScenario(s.id,{context:v})}/><Layout className="arch-fields">{(["surface","task","state","viewport","modality"] as const).map(k=><ShortField key={k} label={"Scenario "+k} value={s[k]} onChange={v=>editScenario(s.id,{[k]:v})}/>)}</Layout><LongField label="Usage rationale" value={s.rationale} max={512} onChange={v=>editScenario(s.id,{rationale:v})}/><LongField label="Usage exception" value={s.exception} max={512} onChange={v=>editScenario(s.id,{exception:v})}/><Button onClick={()=>set({scenarios:ui.scenarios.filter(x=>x.id!==s.id)})}>Remove scenario</Button></AccordionSection>)}</Layout>
 {ui.subtype==="Study"&&<Layout className="arch-block"><Text as="h2">Design study</Text>{long("question","Design question")}{long("criteria","Comparison criteria")}{long("decision","Decision and rationale")}<Text as="small">Connect alternatives and prototypes with Architecture relationships.</Text></Layout>}
 {ui.subtype==="Prototype"&&<Layout className="arch-block"><Layout className="arch-fields">{short("theme","Reference theme")}{short("viewport","Reference viewport")}</Layout><CollectionHeader label="Composition" addLabel="Add prototype element" onAdd={()=>set({nodes:[...ui.nodes,node()]})} disabled={ui.nodes.length>=24}/>
 {ui.nodes.map((n,i)=><AccordionSection key={n.id} label={n.kind+" · "+n.label}><SelectField label="Prototype element type" value={n.kind} options={nodeKinds} onChange={v=>editNode(n.id,{kind:v})}/><ShortField label="Prototype element label" value={n.label} onChange={v=>editNode(n.id,{label:v})}/><ShortField label="Prototype element value" value={n.value} onChange={v=>editNode(n.id,{value:v})}/><SelectField label="Prototype variant" value={n.variant} options={variants} onChange={v=>editNode(n.id,{variant:v as Node["variant"]})}/><SelectField label="Prototype state" value={n.state} options={states} onChange={v=>editNode(n.id,{state:v})}/><Layout className="context-tools"><Button presentation="icon" aria-label="Move prototype element up" disabled={i===0} onClick={()=>{const nodes=[...ui.nodes];[nodes[i-1],nodes[i]]=[nodes[i],nodes[i-1]];set({nodes});}}><Icon name="up"/></Button><Button presentation="icon" aria-label="Move prototype element down" disabled={i===ui.nodes.length-1} onClick={()=>{const nodes=[...ui.nodes];[nodes[i+1],nodes[i]]=[nodes[i],nodes[i+1]];set({nodes});}}><Icon name="down"/></Button><Button onClick={()=>set({nodes:ui.nodes.filter(x=>x.id!==n.id)})}>Remove element</Button></Layout></AccordionSection>)}
 <UiPrototypePreview value={ui}/></Layout>}
 </>;
}
