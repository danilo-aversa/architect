import { AccordionSection, Button, CollectionHeader, FieldGroup, FieldInput, FieldLabel, FieldOption, FieldSelect, FieldTextArea, Icon, Layout, Text, ListRow, PrototypeCanvas, PrototypeImage, PrototypeComparison } from "./ui/index.js";
import {useEffect,useRef,useState} from "react";

export const uiTypes=["Design system","Foundation token","Primitive","Component","Pattern","Layout","Screen/flow","Study","Prototype","Guideline"];
const directives=["Preferred","Allowed","Avoid","Not applicable"];
const nodeKinds=["Heading","Text","Button","Input","Checkbox","Accordion"];
const variants=["primary","secondary","outline","danger","link"] as const;
const states=["Default","Disabled","Loading"];
type Scenario={id:string;directive:string;context:string;surface:string;task:string;state:string;viewport:string;modality:string;rationale:string;exception:string};
type Node={id:string;kind:string;label:string;value:string;variant:typeof variants[number];state:string;screen?:string;targetScreen?:string};
type Alternative={id:string;entityId:string;revision:string;evaluation:string};
type PrototypeRecord={id:string;name:string;revision:string;model?:{ui?:UiDesign}};
type Marker={id:string;x:number;y:number;label:string;componentKey:string};
type Asset={hash:string;caption:string;markers:Marker[]};
export type UiDesign={subtype:string;key:string;provenance:string;framework?:string;libraryVersion?:string;tags?:string;intent?:string;contract?:string;accessibility?:string;responsive?:string;sourceReference?:string;observations?:string;question?:string;criteria?:string;decision?:string;reference?:string;theme?:string;viewport?:string;scenarios:Scenario[];nodes:Node[];assets?:Asset[];initialScreen?:string;alternatives?:Alternative[];chosenAlternative?:string};
export function newUiDesign(subtype="Component"):UiDesign{return {subtype,key:"",provenance:"Declared",scenarios:[],nodes:[]};}
const scenario=():Scenario=>({id:crypto.randomUUID(),directive:"Preferred",context:"",surface:"",task:"",state:"",viewport:"",modality:"",rationale:"",exception:""});
const node=():Node=>({id:crypto.randomUUID(),kind:"Button",label:"Action",value:"",variant:"primary",state:"Default",screen:"Main",targetScreen:""});
function SelectField({label,value,options,onChange}:{label:string;value:string;options:readonly string[];onChange:(v:string)=>void}){
 return <FieldLabel className="edit-label">{label}<FieldSelect aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>{options.map(x=><FieldOption key={x}>{x}</FieldOption>)}</FieldSelect></FieldLabel>;
}
function ShortField({label,value,onChange,max=512}:{label:string;value:string;onChange:(v:string)=>void;max?:number}){
 return <FieldLabel className="edit-label">{label}<FieldInput aria-label={label} value={value} maxLength={max} onChange={e=>onChange(e.target.value)}/></FieldLabel>;
}
function LongField({label,value,onChange,max=2048}:{label:string;value:string;onChange:(v:string)=>void;max?:number}){
 return <FieldLabel className="edit-label">{label}<FieldTextArea aria-label={label} value={value} maxLength={max} onChange={e=>onChange(e.target.value)}/></FieldLabel>;
}
function PreviewControl({node:n,onAction}:{node:Node;onAction:(v:string,target?:string)=>void}){
 const [value,setValue]=useState(n.value),[checked,setChecked]=useState(n.value==="true");
 if(n.kind==="Heading")return <Text as="h2">{n.label}</Text>;
 if(n.kind==="Text")return <Text as="p">{n.label}</Text>;
 if(n.kind==="Button")return <Button variant={n.variant} disabled={n.state==="Disabled"} loading={n.state==="Loading"} onClick={()=>onAction(n.label,n.targetScreen)}>{n.label}</Button>;
 if(n.kind==="Input")return <FieldLabel>{n.label}<FieldInput disabled={n.state==="Disabled"} value={value} onChange={e=>setValue(e.target.value)}/></FieldLabel>;
 if(n.kind==="Checkbox")return <FieldLabel><FieldInput type="checkbox" disabled={n.state==="Disabled"} checked={checked} onChange={e=>setChecked(e.target.checked)}/>{n.label}</FieldLabel>;
 if(n.kind==="Accordion")return <AccordionSection label={n.label}><Text as="p">{n.value}</Text></AccordionSection>;
 return null;
}
function AssetPreview({projectId,asset}:{projectId:string;asset:Asset}){
 const [image,setImage]=useState<{mime:string;hex:string;width:number;height:number}|null>(null),[error,setError]=useState(""),[visible,setVisible]=useState(false);
 useEffect(()=>{setImage(null);setError("");if(!visible)return;let active=true;void window.architect.call<{mime:string;hex:string;width:number;height:number}>("architecture.ui.asset.get",{projectId,hash:asset.hash}).then(r=>{if(active)setImage(r);}).catch(e=>{if(active)setError(String(e));});return()=>{active=false;};},[projectId,asset.hash,visible]);
 return <Layout className="arch-block"><Button onClick={()=>setVisible(v=>!v)}>{visible?"Hide image":"Show reference image"}</Button>{visible&&image&&<PrototypeImage mime={image.mime} hex={image.hex} alt={asset.caption||"UI reference"} markers={asset.markers||[]}/>} {visible&&error&&<Text role="alert">{error}</Text>}{asset.caption&&<Text as="small">{asset.caption}</Text>}</Layout>;
}
function PrototypePlayback({value,theme,viewport}:{value:UiDesign;theme:string;viewport:string}){
 const screens=[...new Set(value.nodes.map(n=>n.screen||"Main"))],initial=value.initialScreen&&screens.includes(value.initialScreen)?value.initialScreen:screens[0]||"Main";
 const [screen,setScreen]=useState(initial),[last,setLast]=useState("");
 const current=screens.includes(screen)?screen:initial;
 return <PrototypeCanvas theme={theme==="Light"?"light":theme==="Dark"?"dark":"current"} viewport={viewport==="Compact"?"compact":viewport==="Tablet"?"tablet":"full"}>
 {screens.length>1&&<SelectField label="Preview screen" value={current} options={screens} onChange={setScreen}/>}
 <FieldGroup>{value.nodes.filter(n=>(n.screen||"Main")===current).map(n=><PreviewControl key={n.id+JSON.stringify(n)} node={n} onAction={(label,target)=>{setLast(label);if(target&&screens.includes(target))setScreen(target);}}/>)}</FieldGroup>
 {last&&<Text role="status">Action: {last}</Text>}{screens.length>1&&<Button size="small" onClick={()=>{setScreen(initial);setLast("");}}>Reset flow</Button>}</PrototypeCanvas>;
}
export function UiPrototypePreview({projectId,value,showAssets=true}:{projectId:string;value:UiDesign;showAssets?:boolean}){
 const [theme,setTheme]=useState(value.theme==="Light"?"Light":value.theme==="Dark"?"Dark":"Current"),[viewport,setViewport]=useState(value.viewport==="Compact"?"Compact":value.viewport==="Tablet"?"Tablet":"Full");
 return <Layout className="arch-block"><Text as="h2">Interactive prototype</Text><Layout className="arch-fields"><SelectField label="Preview theme" value={theme} options={["Current","Light","Dark"]} onChange={setTheme}/><SelectField label="Preview width" value={viewport} options={["Compact","Tablet","Full"]} onChange={setViewport}/></Layout><PrototypePlayback value={value} theme={theme} viewport={viewport}/>{showAssets&&(value.assets||[]).map(asset=><AssetPreview key={asset.hash} projectId={projectId} asset={asset}/>)}</Layout>;
}
function StudyAlternatives({projectId,value,onChange}:{projectId:string;value:UiDesign;onChange:(p:Partial<UiDesign>)=>void}){
 const alternatives=value.alternatives||[];
 const [query,setQuery]=useState(""),[results,setResults]=useState<PrototypeRecord[]>([]),[more,setMore]=useState<number|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(false);
 const [selected,setSelected]=useState<string[]>([]),[snapshots,setSnapshots]=useState<PrototypeRecord[]>([]),[theme,setTheme]=useState("Current"),[viewport,setViewport]=useState("Full");
 const ticket=useRef(0);
 async function load(offset=0){const t=++ticket.current;setLoading(true);setError("");try{const r=await window.architect.call<{items:PrototypeRecord[];nextOffset:number|null}>("architecture.list",{projectId,domain:"ui",subtype:"Prototype",query,offset,limit:20});if(t===ticket.current){setResults(v=>offset?[...v,...r.items]:r.items);setMore(r.nextOffset);}}catch(e){if(t===ticket.current)setError(String(e));}finally{if(t===ticket.current)setLoading(false);}}
 useEffect(()=>{const timer=setTimeout(()=>void load(),180);return()=>{clearTimeout(timer);ticket.current++;};},[projectId,query]);
 const selectedRefs=alternatives.filter(a=>selected.includes(a.id));
 const signature=JSON.stringify(selectedRefs.map(a=>[a.entityId,a.revision]));
 useEffect(()=>{let alive=true;setSnapshots([]);if(!selectedRefs.length)return;void Promise.all(selectedRefs.map(a=>window.architect.call<PrototypeRecord>("architecture.revision",{projectId,id:a.entityId,revision:a.revision}))).then(v=>{if(alive)setSnapshots(v);}).catch(e=>{if(alive)setError(String(e));});return()=>{alive=false;};},[projectId,signature]);
 function add(r:PrototypeRecord){if(alternatives.length>=12||alternatives.some(a=>a.entityId===r.id&&a.revision===r.revision))return;onChange({alternatives:[...alternatives,{id:crypto.randomUUID(),entityId:r.id,revision:r.revision,evaluation:""}]});}
 return <Layout className="arch-block"><Text as="h2">Alternatives and comparison</Text><ShortField label="Find saved prototype" value={query} onChange={setQuery}/>
 <Layout className="arch-picker">{results.map(r=><ListRow key={r.id} disabled={alternatives.length>=12||alternatives.some(a=>a.entityId===r.id&&a.revision===r.revision)} onClick={()=>add(r)}><Text as="strong">{r.name}</Text><Text as="small">Add revision {r.revision}</Text></ListRow>)}{more!==null&&<Button disabled={loading} onClick={()=>void load(more)}>More prototypes</Button>}</Layout>
 {alternatives.map((a,i)=><AccordionSection key={a.id} label={"Alternative "+(i+1)+" · r"+a.revision+(value.chosenAlternative===a.id?" · Chosen":"")}><Text as="small">{results.find(r=>r.id===a.entityId)?.name||a.entityId}</Text><LongField label="Evaluation against study criteria" value={a.evaluation} onChange={evaluation=>onChange({alternatives:alternatives.map(x=>x.id===a.id?{...x,evaluation}:x)})}/><Layout className="context-tools"><Button aria-pressed={selected.includes(a.id)} onClick={()=>setSelected(v=>v.includes(a.id)?v.filter(x=>x!==a.id):[...v.slice(-1),a.id])}>{selected.includes(a.id)?"Remove from comparison":"Compare"}</Button><Button aria-pressed={value.chosenAlternative===a.id} onClick={()=>onChange({chosenAlternative:value.chosenAlternative===a.id?"":a.id})}>{value.chosenAlternative===a.id?"Clear choice":"Choose alternative"}</Button><Button onClick={()=>{setSelected(v=>v.filter(x=>x!==a.id));onChange({alternatives:alternatives.filter(x=>x.id!==a.id),chosenAlternative:value.chosenAlternative===a.id?"":value.chosenAlternative});}}>Remove alternative</Button></Layout></AccordionSection>)}
 {snapshots.length>0&&<><Layout className="arch-fields"><SelectField label="Comparison theme" value={theme} options={["Current","Light","Dark"]} onChange={setTheme}/><SelectField label="Comparison width" value={viewport} options={["Compact","Tablet","Full"]} onChange={setViewport}/></Layout><PrototypeComparison>{snapshots.map((r,i)=><Layout key={r.id+":"+r.revision} aria-label={r.name+" revision "+r.revision}><Text as="h2">{r.name} · r{r.revision}</Text>{r.model?.ui&&<><PrototypePlayback value={r.model.ui} theme={theme} viewport={viewport}/>{(r.model.ui.assets||[]).map(a=><AssetPreview key={a.hash} projectId={projectId} asset={a}/>)}</>}<Text as="p">{selectedRefs[i]?.evaluation||"No evaluation recorded"}</Text></Layout>)}</PrototypeComparison></>}{error&&<Text role="alert">{error}</Text>}</Layout>;
}
export function UiDesignEditor({projectId,value,onChange}:{projectId:string;value?:UiDesign;onChange:(v:UiDesign)=>void}){
 const ui=value||newUiDesign("Pattern");
 const [importing,setImporting]=useState(false),[assetError,setAssetError]=useState("");
 const refs=ui.assets||[];
 const live=useRef({ui,onChange});live.current={ui,onChange};const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const set=(p:Partial<UiDesign>)=>live.current.onChange({...live.current.ui,...p});
 const short=(k:"key"|"framework"|"libraryVersion"|"tags"|"sourceReference"|"reference"|"theme"|"viewport",label:string,max=128)=><ShortField label={label} value={ui[k]||""} max={max} onChange={v=>set({[k]:v})}/>;
 const long=(k:"intent"|"contract"|"accessibility"|"responsive"|"observations"|"question"|"criteria"|"decision",label:string)=><LongField label={label} value={ui[k]||""} onChange={v=>set({[k]:v})}/>;
 function editScenario(id:string,p:Partial<Scenario>){set({scenarios:ui.scenarios.map(s=>s.id===id?{...s,...p}:s)});}
 function editNode(id:string,p:Partial<Node>){set({nodes:ui.nodes.map(n=>n.id===id?{...n,...p}:n)});}
 async function importAsset(){if(importing||refs.length>=12)return;setImporting(true);setAssetError("");try{const r=await window.architect.importUiImage(projectId);if(!mounted.current)return;const latest=live.current.ui.assets||[];if(r&&!latest.some(x=>x.hash===r.hash)&&latest.length<12)set({assets:[...latest,{hash:r.hash,caption:"",markers:[]}]});}catch(e){if(mounted.current)setAssetError(String(e));}finally{if(mounted.current)setImporting(false);}}
 function editAsset(hash:string,p:Partial<Asset>){set({assets:refs.map(a=>a.hash===hash?{...a,...p}:a)});}
 if(!value)return <Button onClick={()=>onChange(newUiDesign("Pattern"))}>Add structured UI/UX metadata</Button>;
 return <>
 <Layout className="arch-fields"><SelectField label="UI/UX subtype" value={ui.subtype} options={uiTypes} onChange={v=>{if((ui.nodes.length&&v!=="Prototype"||(ui.alternatives||[]).length&&v!=="Study")&&!confirm("Remove the subtype-specific content?"))return;set({subtype:v,nodes:v==="Prototype"?ui.nodes:[],initialScreen:v==="Prototype"?ui.initialScreen:"",alternatives:v==="Study"?ui.alternatives:[],chosenAlternative:v==="Study"?ui.chosenAlternative:""});}}/>{short("key","Canonical key")}<SelectField label="UI provenance" value={ui.provenance} options={["Declared","Observed","Inferred"]} onChange={v=>set({provenance:v})}/>{short("framework","Framework")}{short("libraryVersion","Library version")}{short("tags","Tags",512)}</Layout>
 {long("intent","Intent")}
 <AccordionSection label="Contract and references">{long("contract","Props, variants, slots and states")}{long("accessibility","Accessibility")}{long("responsive","Responsive behavior")}{short("sourceReference","Source reference (declared)",1024)}{short("reference","External reference (not executed)",1024)}{long("observations","Observations")}</AccordionSection>
 <Layout className="arch-block"><CollectionHeader label="Usage scenarios" addLabel="Add usage scenario" onAdd={()=>set({scenarios:[...ui.scenarios,scenario()]})} disabled={ui.scenarios.length>=24}/>
 {ui.scenarios.map((s,i)=><AccordionSection key={s.id} label={(s.context||"Scenario "+(i+1))+" · "+s.directive}><SelectField label="Usage directive" value={s.directive} options={directives} onChange={v=>editScenario(s.id,{directive:v})}/><ShortField label="Usage context" value={s.context} onChange={v=>editScenario(s.id,{context:v})}/><Layout className="arch-fields">{(["surface","task","state","viewport","modality"] as const).map(k=><ShortField key={k} label={"Scenario "+k} value={s[k]} onChange={v=>editScenario(s.id,{[k]:v})}/>)}</Layout><LongField label="Usage rationale" value={s.rationale} max={512} onChange={v=>editScenario(s.id,{rationale:v})}/><LongField label="Usage exception" value={s.exception} max={512} onChange={v=>editScenario(s.id,{exception:v})}/><Button onClick={()=>set({scenarios:ui.scenarios.filter(x=>x.id!==s.id)})}>Remove scenario</Button></AccordionSection>)}</Layout>
 <Layout className="arch-block"><CollectionHeader label="Reference images" addLabel="Import reference image" onAdd={()=>void importAsset()} disabled={importing||refs.length>=12}/>{assetError&&<Text role="alert">{assetError}</Text>}
 {refs.map(a=><AccordionSection key={a.hash} label={a.caption||"Reference "+a.hash.slice(0,10)}><AssetPreview projectId={projectId} asset={a}/><ShortField label="Reference caption" value={a.caption} onChange={caption=>editAsset(a.hash,{caption})}/><Button disabled={(a.markers||[]).length>=24} onClick={()=>editAsset(a.hash,{markers:[...(a.markers||[]),{id:crypto.randomUUID(),x:50,y:50,label:"Annotation",componentKey:""}]})}>Add annotation</Button>{(a.markers||[]).map(m=><Layout className="arch-block" key={m.id}><Layout className="arch-fields">{(["x","y"] as const).map(k=><FieldLabel key={k}>{k.toUpperCase()} (%)<FieldInput type="number" min={0} max={100} value={m[k]} onChange={e=>editAsset(a.hash,{markers:a.markers.map(x=>x.id===m.id?{...x,[k]:Math.max(0,Math.min(100,Number(e.target.value)||0))}:x)})}/></FieldLabel>)}</Layout><ShortField label="Annotation" value={m.label} onChange={label=>editAsset(a.hash,{markers:a.markers.map(x=>x.id===m.id?{...x,label}:x)})}/><ShortField label="Related component key" value={m.componentKey} onChange={componentKey=>editAsset(a.hash,{markers:a.markers.map(x=>x.id===m.id?{...x,componentKey}:x)})}/><Button onClick={()=>editAsset(a.hash,{markers:a.markers.filter(x=>x.id!==m.id)})}>Remove annotation</Button></Layout>)}<Button onClick={()=>set({assets:refs.filter(x=>x.hash!==a.hash)})}>Detach reference</Button></AccordionSection>)}</Layout>
 {ui.subtype==="Study"&&<Layout className="arch-block"><Text as="h2">Design study</Text>{long("question","Design question")}{long("criteria","Comparison criteria")}{long("decision","Decision and rationale")}<StudyAlternatives projectId={projectId} value={ui} onChange={set}/></Layout>}
 {ui.subtype==="Prototype"&&<Layout className="arch-block"><Layout className="arch-fields">{short("theme","Reference theme")}{short("viewport","Reference viewport")}</Layout><ShortField label="Initial screen (empty = first)" value={ui.initialScreen||""} max={64} onChange={initialScreen=>set({initialScreen})}/><CollectionHeader label="Composition" addLabel="Add prototype element" onAdd={()=>set({nodes:[...ui.nodes,node()]})} disabled={ui.nodes.length>=24}/>
 {ui.nodes.map((n,i)=><AccordionSection key={n.id} label={n.kind+" · "+n.label}><SelectField label="Prototype element type" value={n.kind} options={nodeKinds} onChange={v=>editNode(n.id,{kind:v,targetScreen:v==="Button"?n.targetScreen:""})}/><ShortField label="Prototype element label" value={n.label} onChange={v=>editNode(n.id,{label:v})}/><ShortField label="Screen" value={n.screen||"Main"} max={64} onChange={screen=>editNode(n.id,{screen})}/>{n.kind==="Button"&&<ShortField label="Target screen" value={n.targetScreen||""} max={64} onChange={targetScreen=>editNode(n.id,{targetScreen})}/>}<ShortField label="Prototype element value" value={n.value} onChange={v=>editNode(n.id,{value:v})}/><SelectField label="Prototype variant" value={n.variant} options={variants} onChange={v=>editNode(n.id,{variant:v as Node["variant"]})}/><SelectField label="Prototype state" value={n.state} options={states} onChange={v=>editNode(n.id,{state:v})}/><Layout className="context-tools"><Button presentation="icon" aria-label="Move prototype element up" disabled={i===0} onClick={()=>{const nodes=[...ui.nodes];[nodes[i-1],nodes[i]]=[nodes[i],nodes[i-1]];set({nodes});}}><Icon name="up"/></Button><Button presentation="icon" aria-label="Move prototype element down" disabled={i===ui.nodes.length-1} onClick={()=>{const nodes=[...ui.nodes];[nodes[i+1],nodes[i]]=[nodes[i],nodes[i+1]];set({nodes});}}><Icon name="down"/></Button><Button onClick={()=>set({nodes:ui.nodes.filter(x=>x.id!==n.id)})}>Remove element</Button></Layout></AccordionSection>)}
 <UiPrototypePreview projectId={projectId} value={ui} showAssets={false}/></Layout>}
 </>;
}
