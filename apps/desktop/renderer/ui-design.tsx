import {useDesignSystem,DesignSurface,LabInspector} from "./ui/index.js";
import { ExecutableSurface, PresentationTools, type PresentedSource, type SpatialLayoutEvidence, AccordionSection, RecordBody, Button, ButtonGroup, CollectionHeader, FieldGroup, FieldInput, FieldLabel, FieldOption, FieldSelect, FieldTextArea, Icon, Layout, Text, ListRow, PrototypeCanvas, PrototypeImage, PrototypeComparison, StudioEditor, StudioPlayer, StudioWindow, ExternalStudio, ExternalPlayer, NativeComponentPreview, hasNativeSpecimen, normalizeStudio, studioFrames, studioNativeKind, reusableComponentSource, importCompositionSource, type StudioDocument, type StudioNode, type StudioCatalogueItem, type StudioComponentDefinition } from "./ui/index.js";
import {useEffect,useRef,useState,useMemo} from "react";
import {ImplementationDiffPanel} from "./implementation-diff.js";

export const uiTypes=["Design system","Foundation token","Primitive","Component","Pattern","Layout","Screen/flow","Study","Prototype","Guideline"];
const directives=["Preferred","Allowed","Avoid","Not applicable"];
const nodeKinds=["Heading","Text","Button","Input","Checkbox","Accordion"];
const variants=["primary","secondary","outline","danger","link"] as const;
const states=["Default","Disabled","Loading"];
type Scenario={id:string;directive:string;context:string;surface:string;task:string;state:string;viewport:string;modality:string;rationale:string;exception:string};
type Node=StudioNode;
type ContractField={id:string;name:string;kind:string;valueType:string;defaultValue:string;required:boolean;description:string};
type FoundationToken={category:string;name:string;light:string;dark:string;unit:string;alias:string};
type Alternative={id:string;entityId:string;revision:string;evaluation:string};
type PrototypeRecord={id:string;name:string;revision:string;model?:{ui?:UiDesign}};
type Marker={id:string;x:number;y:number;label:string;componentKey:string};
type Asset={hash:string;caption:string;markers:Marker[]};
export type UiDesign=StudioDocument&{source?:{format:"architect-source-v1";entry:string;kind:"web-static"|"web-module";rootHash:string;component?:boolean;autoUpdateConsumers?:boolean;viewport?:"responsive"|"fixed";width?:number;height?:number};externalLibrary?:NonNullable<StudioDocument["externalComposition"]>["manifest"];subtype:string;key:string;provenance:string;framework?:string;libraryVersion?:string;tags?:string;intent?:string;contract?:string;accessibility?:string;responsive?:string;sourceReference?:string;observations?:string;question?:string;criteria?:string;decision?:string;reference?:string;theme?:string;viewport?:string;scenarios:Scenario[];nodes:Node[];assets?:Asset[];initialScreen?:string;alternatives?:Alternative[];chosenAlternative?:string;contractFields?:ContractField[];token?:FoundationToken;origin?:{projectId:string;id:string;revision:string;status:string}};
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
function AssetPreview({projectId,asset,initiallyVisible=false,presentation=false}:{projectId:string;asset:Asset;initiallyVisible?:boolean;presentation?:boolean}){
 const [image,setImage]=useState<{mime:string;hex:string;width:number;height:number}|null>(null),[error,setError]=useState(""),[visible,setVisible]=useState(initiallyVisible);
 useEffect(()=>{setImage(null);setError("");if(!visible)return;let active=true;void window.architect.call<{mime:string;hex:string;width:number;height:number}>("architecture.ui.asset.get",{projectId,hash:asset.hash}).then(r=>{if(active)setImage(r);}).catch(e=>{if(active)setError(String(e));});return()=>{active=false;};},[projectId,asset.hash,visible]);
 if(presentation)return error?<Text role="alert">{error}</Text>:image?<PrototypeImage variant="presentation" mime={image.mime} hex={image.hex} alt="Saved reference"/>:<Text role="status">Loading reference…</Text>;
 return <Layout className="arch-block"><Button icon="view" onClick={()=>setVisible(v=>!v)}>{visible?"Hide image":"Show reference image"}</Button>{visible&&image&&<PrototypeImage mime={image.mime} hex={image.hex} alt={asset.caption||"UI reference"} markers={asset.markers||[]}/>} {visible&&error&&<Text role="alert">{error}</Text>}{asset.caption&&<Text as="small">{asset.caption}</Text>}</Layout>;
}
function PrototypePlayback({value,theme,viewport}:{value:UiDesign;theme:string;viewport:string}){
 if(value.frames?.length)return <StudioPlayer value={value} theme={theme}/>;
 return <LegacyPrototypePlayback value={value} theme={theme} viewport={viewport}/>;
}
function LegacyPrototypePlayback({value,theme,viewport}:{value:UiDesign;theme:string;viewport:string}){
 const screens=[...new Set(value.nodes.map(n=>n.screen||"Main"))],initial=value.initialScreen&&screens.includes(value.initialScreen)?value.initialScreen:screens[0]||"Main";
 const [screen,setScreen]=useState(initial),[last,setLast]=useState("");
 const current=screens.includes(screen)?screen:initial;
 return <PrototypeCanvas theme={theme==="Light"?"light":theme==="Dark"?"dark":"current"} viewport={viewport==="Compact"?"compact":viewport==="Tablet"?"tablet":"full"}>
 {screens.length>1&&<SelectField label="Preview screen" value={current} options={screens} onChange={setScreen}/>}
 <FieldGroup>{value.nodes.filter(n=>(n.screen||"Main")===current).map(n=><PreviewControl key={n.id+JSON.stringify(n)} node={n} onAction={(label,target)=>{setLast(label);if(target&&screens.includes(target))setScreen(target);}}/>)}</FieldGroup>
 {last&&<Text role="status">Action: {last}</Text>}{screens.length>1&&<Button icon="refresh" size="small" onClick={()=>{setScreen(initial);setLast("");}}>Reset flow</Button>}</PrototypeCanvas>;
}
export function UiPrototypePreview({projectId,value,showAssets=true,passive=false}:{projectId:string;value:UiDesign;showAssets?:boolean;passive?:boolean}){
 const [theme,setTheme]=useState(value.theme==="Light"?"Light":value.theme==="Dark"?"Dark":"Current"),[viewport,setViewport]=useState(value.viewport==="Compact"?"Compact":value.viewport==="Tablet"?"Tablet":"Full"),[fullscreen,setFullscreen]=useState(false),[screen,setScreen]=useState(value.initialScreen||studioFrames(value)[0].name);
 if(value.externalComposition)return <Layout className="arch-block"><Layout className="context-tools"><Text as="h2">Project renderer preview</Text><Button icon="fullscreen" onClick={()=>setFullscreen(true)}>Full screen preview</Button></Layout><ExternalPlayer projectId={projectId} value={value.externalComposition} passive={passive}/>{fullscreen&&<ExternalPlayer projectId={projectId} value={value.externalComposition} passive={passive} fullscreen onClose={()=>setFullscreen(false)}/>}</Layout>;
 return <Layout className="arch-block"><Layout className="context-tools"><Text as="h2">Concept simulation</Text><Button onClick={()=>setFullscreen(true)}><Icon name="maximize"/>Full screen preview</Button></Layout><Layout className="arch-fields"><SelectField label="Preview theme" value={theme} options={["Current","Light","Dark"]} onChange={setTheme}/><SelectField label="Preview width" value={viewport} options={["Compact","Tablet","Full"]} onChange={setViewport}/></Layout><SelectField label="Full screen start screen" value={studioFrames(value).some(f=>f.name===screen)?screen:studioFrames(value)[0].name} options={studioFrames(value).map(f=>f.name)} onChange={setScreen}/><PrototypePlayback value={value} theme={theme} viewport={viewport}/>{fullscreen&&<StudioPlayer value={normalizeStudio(value)} theme={theme} initialScreen={screen} fullscreen onClose={()=>setFullscreen(false)}/>} {showAssets&&(value.assets||[]).map(asset=><AssetPreview key={asset.hash} projectId={projectId} asset={asset}/>)}</Layout>;
}
function StudioLaunch({projectId,value,onChange,sourceDocuments=[]}:{projectId:string;value:UiDesign;onChange:(v:StudioDocument)=>void;sourceDocuments?:StudioDocument[]}){
 const [open,setOpen]=useState<false|"native"|"external">(()=>value.sourceReference==="auto:discover"&&!value.externalComposition?"external":false),[catalogue,setCatalogue]=useState<StudioCatalogueItem[]>([]),[error,setError]=useState("");
 useEffect(()=>{
  if(open!=="native")return;let active=true;
  void (async()=>{
   try{
    const all:StudioCatalogueItem[]=[];let offset:number|null=0;
    while(offset!==null){
     const page:{items:Array<{id:string;uiKey?:string;uiSubtype?:string;name:string;revision:string;status:string}>;nextOffset:number|null}=await window.architect.call("architecture.list",{projectId,domain:"ui",query:"",limit:30,offset});
     for(const v of page.items){
      if(!v.uiKey||v.status==="Retired")continue;
      if(v.uiSubtype==="Prototype"&&v.uiKey.startsWith("component.composed.")){const record=await window.architect.call<PrototypeRecord>("architecture.get",{projectId,id:v.id}),ui=record.model?.ui;try{if(!ui||ui.frames?.length!==1)continue;const root=ui.nodes.find(n=>!n.parentId);if(!root)continue;const source=reusableComponentSource(ui.frames[0],ui.nodes,root.id,ui.frames[0].name);all.push({key:v.uiKey,name:v.name,revision:v.revision,kind:"Frame",available:true,definition:{key:v.uiKey,revision:v.revision,source}});}catch{/* an invalid definition is not offered as a native component */}continue;}
      if(!["Primitive","Component","Pattern","Layout"].includes(v.uiSubtype||""))continue;
      const kind=studioNativeKind(v.uiKey);
      all.push({key:v.uiKey,name:v.name,revision:v.revision,kind:kind||"Frame",available:!!kind});
     }
     if(page.nextOffset!==null&&page.nextOffset<=offset)throw Error("Invalid catalogue pagination");offset=page.nextOffset;if(!active)return;
    }
    if(active)setCatalogue(all);
   }catch(e){if(active)setError(String(e));}
  })();return()=>{active=false;};
 },[projectId,open]);
 async function resolveDefinition(definition:StudioComponentDefinition){
  // Search by exact project-local library key (not by the UUID encoded in it:
  // catalogue transfer intentionally assigns new local entity IDs).
  for(const archived of [false,true]){
   let offset:number|null=0;
   while(offset!==null){
    const page:{items:Array<{id:string;uiKey?:string}>;nextOffset:number|null}=await window.architect.call("architecture.list",{projectId,domain:"ui",query:definition.key,archived,limit:30,offset});
    const item=page.items.find(v=>v.uiKey===definition.key);
    if(item){const record=await window.architect.call<PrototypeRecord>("architecture.revision",{projectId,id:item.id,revision:definition.revision}),ui=record.model?.ui;if(!ui||ui.key!==definition.key||ui.frames?.length!==1)return false;const root=ui.nodes.find(n=>!n.parentId);if(!root)return false;const expected=reusableComponentSource(ui.frames[0],ui.nodes,root.id,ui.frames[0].name),actual=importCompositionSource(definition.source);const actualRoot=actual.nodes.find(n=>!n.parentId);return !!actualRoot&&expected===reusableComponentSource(actual.frame,actual.nodes,actualRoot.id,actual.frame.name);}
    if(page.nextOffset!==null&&page.nextOffset<=offset)throw Error("Invalid catalogue pagination");offset=page.nextOffset;
   }
  }
  return false;
 }
 async function publishComponent(name:string,source:string){const parsed=importCompositionSource(source),id=crypto.randomUUID(),key="component.composed."+id;const saved=await window.architect.call<PrototypeRecord>("architecture.save",{projectId,id,name,kind:"UI pattern",status:"Planned",description:"Reusable canonical component",revision:null,model:{ui:{...newUiDesign("Prototype"),key,frames:[parsed.frame],nodes:parsed.nodes,initialScreen:parsed.frame.name}}});setCatalogue(v=>[...v,{key,name,revision:saved.revision,kind:"Frame",available:true,definition:{key,revision:saved.revision,source}}]);}
 return <Layout className="context-tools"><Button variant="primary" onClick={()=>{if(value.externalComposition){setOpen("external");return;}if(!value.frames?.length)onChange(normalizeStudio(value));setOpen("native");}}><Icon name="lab"/>Open Prototype Studio</Button>{!value.externalComposition&&!value.nodes.length&&<Button icon="library" onClick={()=>setOpen("external")}>Use project library</Button>}{error&&<Text role="alert">{error}</Text>}{open==="external"&&<ExternalStudio projectId={projectId} value={value.externalComposition} autoDiscover={value.sourceReference==="auto:discover"&&!value.externalComposition} onClose={()=>setOpen(false)} onChange={externalComposition=>onChange({nodes:[],frames:undefined,initialScreen:undefined,externalComposition})}/>}{open==="native"&&<StudioEditor value={value} onChange={onChange} onClose={()=>setOpen(false)} catalogue={catalogue} theme={value.theme||"Current"} sourceDocuments={sourceDocuments} onPublishComponent={publishComponent} onResolveDefinition={resolveDefinition}/>}</Layout>;
}
// Known built-in records only. A source path, record title, or arbitrary
// project-provided string is never evaluated as an implementation.
const nativeScreens:Record<string,string>={"Knowledge":"knowledge","Documents":"documents","Architecture":"architecture","Lab":"ui-ux","UI/UX":"ui-ux","Registers":"registers","Repository":"repository","Work items":"work-items","Chat Coordinator":"chat-coordinator","GitHub":"github","Chronology":"chronology","Local connection":"ai-local","Remote connection":"ai-remote","Context inspector":"ai-inspector","Settings":"settings","Archive":"archive"};
const nativeScreenTitles=Object.keys(nativeScreens).filter(name=>name!=="UI/UX");
function installedBinding(value:UiDesign):{kind:"screen"|"library";names:string[]}|null{
 const key=value.key;
 if(["layout.knowledge","layout.collection-detail","pattern.compact-navigation","pattern.record-actions","pattern.draft-guard"].includes(key))return {kind:"screen",names:["Knowledge"]};
 if(key==="pattern.progressive-disclosure")return {kind:"screen",names:["Settings"]};
 if(key==="screen.architecture-ui")return {kind:"screen",names:["Lab"]};
 const match=/^prototype\.architect\.\d+\.\d+\.\d+\.(dark|light)\.([a-z-]+)$/.exec(key);
 if(match){const suffix=match[2];if(suffix==="full-flow")return {kind:"screen",names:nativeScreenTitles};const name=nativeScreenTitles.find(n=>nativeScreens[n]===suffix);if(name)return {kind:"screen",names:[name]};}
 if(/^prototype\.architect\.\d+\.\d+\.\d+\.component-library$/.test(key)){
  return {kind:"library",names:studioFrames(value).map(f=>f.name).filter(hasNativeSpecimen)};
 }
 return null;
}
export function defaultUiView(value:UiDesign|undefined):"preview"|"concept"{return value?.subtype==="Prototype"&&!installedBinding(value)&&!(value.assets||[]).length?"concept":"preview";}
type ScreenCapture={scenario:string;version:string;mime:string;hex:string;imageSize:{width:number;height:number};theme?:string;source?:string};
function NativeScreenPreview({screen,theme,viewport}:{screen:string;theme:"dark"|"light";viewport:string}){
 const [capture,setCapture]=useState<ScreenCapture|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(false),[full,setFull]=useState(false),[attempt,setAttempt]=useState(0),[opening,setOpening]=useState(false);
 const ticket=useRef(0);const api=window.architect.captureUiScreen;
 useEffect(()=>{
  let alive=true;const t=++ticket.current;setCapture(null);setError("");setLoading(false);setFull(false);
  if(!api)return;
  // A stale request can finish but never replaces the selected screen.
  const timer=setTimeout(()=>{if(!alive)return;setLoading(true);void api({scenario:nativeScreens[screen],theme,viewport}).then(v=>{
   if(!alive||t!==ticket.current)return;
   if(v.source!=="electron-renderer-fixture"||v.scenario!==nativeScreens[screen]||v.theme!==theme||!v.hex||!v.mime||!v.imageSize)throw Error("Unexpected native screen receipt");
   setCapture(v as ScreenCapture);
  }).catch(e=>{if(alive&&t===ticket.current)setError(String(e));}).finally(()=>{if(alive&&t===ticket.current)setLoading(false);});},180);
  return()=>{alive=false;clearTimeout(timer);ticket.current++;};
 },[screen,theme,viewport,attempt]);
 async function openReference(){if(!api||opening)return;setOpening(true);setError("");try{const v=await api({scenario:nativeScreens[screen],theme,viewport,interactive:true});if(!v.opened)throw Error("Live reference did not open");}catch(e){setError(String(e));}finally{setOpening(false);}}
 const caption=capture?"Installed renderer · Architect "+capture.version+" · "+capture.imageSize.width+" × "+capture.imageSize.height+" · "+theme+" · synthetic data":"";
 return <Layout className="arch-visual-surface">
  <Layout className="arch-visual-controls"><Text as="small" className="arch-visual-identity">Current implementation · isolated fixture</Text><Button disabled={!api||loading||opening} onClick={()=>void openReference()}><Icon name="view"/>Open live reference</Button><Button disabled={!capture} onClick={()=>setFull(true)}><Icon name="maximize"/>Full screen reference</Button><Button presentation="icon" aria-label="Refresh native screen" title="Refresh native screen" disabled={!api||loading} onClick={()=>setAttempt(v=>v+1)}><Icon name="clock"/></Button></Layout>
  {loading&&<Text role="status">Rendering installed screen…</Text>}{error&&<Text role="alert">{error}</Text>}
  {!api&&<Text as="p">Native screen capture is unavailable inside an isolated reference or browser test.</Text>}
  {capture&&<Layout className="arch-visual-image"><PrototypeImage mime={capture.mime} hex={capture.hex} alt={caption}/></Layout>}
  {capture&&full&&<StudioWindow title="Full screen native reference" presentation onClose={()=>setFull(false)}><Layout className="arch-visual-image arch-visual-full"><PrototypeImage mime={capture.mime} hex={capture.hex} alt={caption}/></Layout></StudioWindow>}
 </Layout>;
}
function ProjectLibraryVisual({projectId,manifest}:{projectId:string;manifest:NonNullable<UiDesign["externalLibrary"]>}){
 const visible=manifest.components.filter(c=>!c.key.startsWith("auto.project.source-")).sort((a,b)=>Number(b.key.startsWith("auto.project.component-"))-Number(a.key.startsWith("auto.project.component-")));const [chosen,setChosen]=useState(visible[0]?.key||"");const component=visible.find(c=>c.key===chosen)||visible[0];
 const [scenario,setScenario]=useState<"light"|"dark">("light"),[values,setValues]=useState<Record<string,string|number|boolean>>({});
 const defaults=useMemo(()=>Object.fromEntries((component?.props||[]).filter(p=>p.default!==undefined||p.required).map(p=>[p.name,p.default??(p.type==="number"?0:p.type==="boolean"?false:p.type==="enum"?p.options?.[0]||"":"")])),[component]);
 useEffect(()=>setValues({}),[component?.key,component?.revision]);
 const props={...defaults,...values};
 const design=useMemo(()=>{if(!component)return null;const rootId=crypto.randomUUID(),id=crypto.randomUUID();return {format:"architect-project-design-v1" as const,manifest,initialScreen:id,screens:[{id,name:component.label,scenario:{width:800,height:500,theme:scenario},composition:{format:"architect-project-composition-v1" as const,projectId,libraryId:manifest.libraryId,libraryRevision:manifest.revision,rootId,nodes:[{id:rootId,componentKey:component.key,componentRevision:component.revision,props,slots:Object.fromEntries(component.slots.map(s=>[s.name,[]]))}]}}]};},[component,manifest,projectId,scenario,defaults,values]);
 return <Layout className="arch-visual-surface"><Layout className="arch-visual-controls"><FieldLabel>Component<FieldSelect aria-label="Project library component" value={chosen} onChange={e=>setChosen(e.target.value)}>{visible.map(c=><FieldOption key={c.key} value={c.key}>{c.label}</FieldOption>)}</FieldSelect></FieldLabel><FieldLabel>Theme<FieldSelect value={scenario} onChange={e=>setScenario(e.target.value as "light"|"dark")}><FieldOption value="light">Light</FieldOption><FieldOption value="dark">Dark</FieldOption></FieldSelect></FieldLabel></Layout>{design&&<ExternalPlayer projectId={projectId} value={design} presentationScreen={design.initialScreen} passive/>}<FieldGroup>{component?.props.map(p=><FieldLabel key={p.name}>{p.name}{p.type==="enum"||p.type==="boolean"?<FieldSelect aria-label={"Preview "+p.name} value={String(props[p.name]??"")} onChange={e=>setValues(v=>{const next={...v};if(!e.target.value)delete next[p.name];else next[p.name]=p.type==="boolean"?e.target.value==="true":e.target.value;return next;})}><FieldOption value="">Default</FieldOption>{(p.type==="boolean"?["true","false"]:p.options||[]).map(o=><FieldOption key={o}>{o}</FieldOption>)}</FieldSelect>:<FieldInput aria-label={"Preview "+p.name} type={p.type==="number"?"number":"text"} value={String(props[p.name]??"")} onChange={e=>setValues(v=>({...v,[p.name]:p.type==="number"?Number(e.target.value):e.target.value}))}/>}</FieldLabel>)}</FieldGroup></Layout>;
}
export function UiVisualView({projectId,name,value,onChange,disabled=false,concept=false,readOnly=false,sourceDocuments=[]}:{projectId:string;readOnly?:boolean;sourceDocuments?:StudioDocument[];name:string;value:UiDesign;onChange:(v:UiDesign)=>void;disabled?:boolean;concept?:boolean}){
 const [theme,setTheme]=useState(value.theme?.toLowerCase()==="light"?"Light":value.theme?.toLowerCase()==="dark"?"Dark":"Current");
 const [viewport,setViewport]=useState("1320x850"),[selected,setSelected]=useState(value.initialScreen||""),[full,setFull]=useState(false);
 const binding=installedBinding(value),nativeKey=hasNativeSpecimen(value.key)?value.key:"";
 const names=binding?.names||[],nameSelected=names.includes(selected)?selected:names[0]||"";
 const componentKey=binding?.kind==="library"?nameSelected:nativeKey;
 const actualTheme=theme==="Light"?"light":theme==="Dark"?"dark":"current";
 // Use the owning shell's actual theme for the native Electron fixture.
 const [shellTheme,setShellTheme]=useState<"light"|"dark">(()=>document.querySelector(".wb-shell")?.getAttribute("data-wb-theme")==="light"?"light":"dark");
 useEffect(()=>{const shell=document.querySelector(".wb-shell");if(!shell)return;const sync=()=>setShellTheme(shell.getAttribute("data-wb-theme")==="light"?"light":"dark");sync();const observer=new MutationObserver(sync);observer.observe(shell,{attributes:true,attributeFilter:["data-wb-theme"]});return()=>observer.disconnect();},[]);
 const rendererTheme=actualTheme==="current"?shellTheme:actualTheme;
 return <Layout className="arch-visual-body" aria-label={concept?"Concept workspace":"Visual workspace"}>
  <Layout className="arch-visual-heading"><Text as="h2">{name||"Untitled UI element"}</Text>{!concept&&(componentKey||binding?.kind==="screen")&&<Layout className="arch-visual-controls"><SelectField label="Visual theme" value={theme} options={["Current","Light","Dark"]} onChange={setTheme}/>{binding?.kind==="screen"&&<SelectField label="Native viewport" value={viewport} options={["850x580","1024x640","1320x850","1920x1080"]} onChange={setViewport}/>}</Layout>}</Layout>
  {value.externalLibrary?<ProjectLibraryVisual projectId={projectId} manifest={value.externalLibrary}/>:concept?<Layout className="arch-visual-surface"><Text as="small" className="arch-visual-identity">{value.externalComposition?"Project renderer · actual component library":"Concept simulation · not the implemented application"}</Text>{!disabled&&<StudioLaunch projectId={projectId} value={value} onChange={v=>onChange({...value,...v})} sourceDocuments={sourceDocuments}/>}<UiPrototypePreview key={value.key} projectId={projectId} value={value} showAssets={false} passive={readOnly}/></Layout>:
   componentKey?<Layout className="arch-visual-surface"><Layout className="arch-visual-controls"><Text as="small" className="arch-visual-identity">Native component · compiled Architect UI</Text>{binding?.kind==="library"&&names.length>0&&<SelectField label="Native component" value={nameSelected} options={names} onChange={setSelected}/>}<Button onClick={()=>setFull(true)}><Icon name="maximize"/>Full screen component</Button></Layout><NativeComponentPreview componentKey={componentKey} theme={actualTheme}/>{full&&<StudioWindow title="Full screen native component" presentation onClose={()=>setFull(false)}><NativeComponentPreview componentKey={componentKey} theme={actualTheme}/></StudioWindow>}</Layout>:
   binding?.kind==="screen"?<>{names.length>1&&<Layout className="arch-visual-controls"><SelectField label="Native screen" value={nameSelected} options={names} onChange={setSelected}/></Layout>}<NativeScreenPreview key={nameSelected+":"+rendererTheme+":"+viewport} screen={nameSelected} theme={rendererTheme} viewport={viewport}/></>:
   value.subtype==="Study"?<RecordBody><Text as="p">{value.question||value.intent}</Text>{value.decision&&<Text as="p">{value.decision}</Text>}<StudyAlternatives projectId={projectId} value={value} onChange={()=>{}} readOnly/></RecordBody>:
   (value.assets||[]).length?<Layout className="arch-visual-surface"><Text as="small" className="arch-visual-identity">Saved reference · historical evidence, not current implementation</Text>{value.assets!.map(asset=><AssetPreview key={asset.hash} projectId={projectId} asset={asset} initiallyVisible/>)}</Layout>:
   <Layout className="arch-visual-surface"><Text as="p">{value.subtype==="Prototype"?"No implementation reference linked. Open Concept to inspect the editable simulation.":"No native specimen or reference image linked to this record."}</Text></Layout>}
 </Layout>;
}

declare const __ARCHITECT_VERSION__:string;
type DesignRaster={mime:string;hex:string;width:number;height:number};
type DisplayRaster={image:DesignRaster;revision:string;screen:string;source:string;theme?:string;version?:string;capturedAt?:string;hash?:string};

type ManagedSourcePin={id:string;revision:string;into:string;locked?:boolean;updatePolicy?:"follow"|"pinned"};
type PickedSourceOwner={id:string;revision:string;path:string;locked:boolean;into?:string;updatePolicy?:"follow"|"pinned"};
export function DesignViewer({projectId,id,name,revision,value,onBack,onDeleted,onOpenSource}:{projectId:string;id:string;name:string;revision:string;value:UiDesign;onBack?:()=>void;onDeleted?:()=>void;onOpenSource?:(id:string)=>void}){
 const system=useDesignSystem(projectId);
 const [chosen,setChosen]=useState(value.initialScreen||""),[theme,setTheme]=useState("Current");
 const [info,setInfo]=useState(false),[full,setFull]=useState(false),[error,setError]=useState("");
 const preference="architect-lab-scenario:"+projectId+":"+id;
 const [diagnostics,setDiagnostics]=useState(false),[savedScenario,rememberScenario]=useState(()=>({key:preference,id:localStorage.getItem(preference)||""}));
 const scenarioId=savedScenario.key===preference?savedScenario.id:localStorage.getItem(preference)||"";
 function setScenarioId(next:string){
  rememberScenario({key:preference,id:next});
  if(next)localStorage.setItem(preference,next);else localStorage.removeItem(preference);
 }
 const [compareOpen,setCompareOpen]=useState(false),[revisionOptions,setRevisionOptions]=useState<string[]>([]),[priorRevision,setPriorRevision]=useState(""),[compareBusy,setCompareBusy]=useState(false),[compareResult,setCompareResult]=useState<Awaited<ReturnType<typeof window.architect.prototypeCompareRevisions>>|null>(null),[compareView,setCompareView]=useState<"split"|"diff">("split");
 const [compareViewport,setCompareViewport]=useState("1320x850");
 const compareTicket=useRef(0);
 const [implementationOpen,setImplementationOpen]=useState(false);
 const [recording,setRecording]=useState<{guestId:number;revision:string}|null>(null),[recordBusy,setRecordBusy]=useState(false);
 const recordRef=useRef(recording);recordRef.current=recording;
 const [shareModes,setShareModes]=useState<Array<"local"|"remote">>([]),[sharing,setSharing]=useState(false),[captureNotice,setCaptureNotice]=useState("");
 const [syncBusy,setSyncBusy]=useState(false),[syncNotice,setSyncNotice]=useState("");
 const [managedPins,setManagedPins]=useState<ManagedSourcePin[]>([]),[pickedOwner,setPickedOwner]=useState<PickedSourceOwner|null>(null);
 const [layoutGuides,setLayoutGuides]=useState(false),[layoutAvailable,setLayoutAvailable]=useState(false),[spatialLayouts,setSpatialLayouts]=useState<SpatialLayoutEvidence[]>([]);
 const ownerTicket=useRef(0);
 const [raster,setRaster]=useState<DisplayRaster|null>(null);
 const [externalFrame,setExternalFrame]=useState<{screen:string;revision:string;theme:string;width:number;height:number}|null>(null);
 const source=value.source?.format==="architect-source-v1"?value.source:undefined;
 const [selecting,setSelecting]=useState(false),[activity,setActivity]=useState(0),[shown,setShown]=useState<PresentedSource|null>(null);
 useEffect(()=>{setPickedOwner(null);++ownerTicket.current;return()=>{++ownerTicket.current};},[projectId,id,revision]);
 useEffect(()=>{
  let active=true;setManagedPins([]);setLayoutAvailable(false);setSpatialLayouts([]);setLayoutGuides(false);
  if(source)void window.architect.call<{manifest?:{component?:{role?:string};libraryPins?:ManagedSourcePin[]}}>("architecture.prototype.source.read",{projectId,id,revision,limit:1})
   .then(r=>{if(active){const pins=(r.manifest?.libraryPins||[]).filter(pin=>pin.locked&&pin.into);setManagedPins(pins);setLayoutAvailable(r.manifest?.component?.role==="spatial-layout"||pins.some(pin=>pin.into==="shared/layout"||pin.into.startsWith("shared/layout/")));}})
   .catch(e=>{if(active)setError(String(e));});
  return()=>{active=false;};
 },[projectId,id,revision,!!source]);
 async function picked(reference:string){
  const ticket=++ownerTicket.current;setPickedOwner(null);
  try{
   const r=await window.architect.call<{sourceOwner?:PickedSourceOwner}>("architecture.prototype.source.resolve",{projectId,reference});
   if(ticket!==ownerTicket.current)return;
   if(r.sourceOwner?.locked){setPickedOwner(r.sourceOwner);setInfo(true);}
  }catch(e){if(ticket===ownerTicket.current)setError(String(e));}
 }
 async function setImportPolicy(pin:ManagedSourcePin){
  if(syncBusy)return;
  setSyncBusy(true);setError("");setSyncNotice("");
  const policy=pin.updatePolicy==="pinned"?"follow":"pinned";
  try{
   await window.architect.call("architecture.prototype.source.edit",{projectId,id,revision,requestId:crypto.randomUUID(),operations:[{op:"setLibraryPolicy",into:pin.into,updatePolicy:policy}]});
   setSyncNotice(policy==="follow"?"Following shared source":"Revision pinned");
  }catch(e){setError(String(e));}finally{setSyncBusy(false);}
 }
 const viewerId="design-viewer-"+id,external=value.externalComposition;
 const native=hasNativeSpecimen(value.key),binding=installedBinding(value);
 const composition=!source&&!native&&!external&&!!value.nodes?.length;
 const frames=composition?studioFrames(value):[];
 const images=value.assets||[];
 const saved=!external&&!composition&&!native&&images.length>0;
 const options=source?[]:external?external.screens.map(s=>({id:s.id,label:s.name})):composition?frames.map(f=>({id:f.name,label:f.name})):saved?images.map((a,i)=>({id:a.hash,label:"Reference "+(i+1)})):(binding?.names||[]).map(n=>({id:n,label:n}));
 const selected=options.find(o=>o.id===chosen)||options.find(o=>o.id===(external?.initialScreen||value.initialScreen))||options[0];
 const frame=frames.find(f=>f.name===selected?.id),asset=saved?images.find(a=>a.hash===selected?.id):undefined;
 const fixture=!composition&&!native&&!saved&&!external&&binding?.kind==="screen"?selected?.id:undefined;
 const specimen=native?value.key:!saved&&!composition&&binding?.kind==="library"?selected?.id:undefined;
 const [shellTheme,setShellTheme]=useState<"light"|"dark">("dark");
 useEffect(()=>{const shell=document.querySelector(".wb-shell");if(!shell)return;const sync=()=>setShellTheme(shell.getAttribute("data-wb-theme")==="light"?"light":"dark");sync();const observer=new MutationObserver(sync);observer.observe(shell,{attributes:true,attributeFilter:["data-wb-theme"]});return()=>observer.disconnect();},[]);
 const actualTheme=theme==="Current"?shellTheme:theme==="Light"?"light":"dark";
 const rasterTheme=fixture?actualTheme:undefined;
 useEffect(()=>{
  let active=true;setError("");
  if(!asset&&!fixture){setRaster(null);return;}
  async function load(){
   if(asset){
    const image=await window.architect.call<DesignRaster>("architecture.ui.asset.get",{projectId,hash:asset.hash});
    const capture=/^(?:Rendered prototype r(\d+) \(simulation\): prototype:[a-f0-9-]+:|Observed Electron fixture: )([^|]+) \| (dark|light) \| (\d+)×(\d+) \| Architect ([\w.+-]+)$/.exec(asset.caption);
    const observation=(value.observations||"").split(/\r?\n/);
    const line=observation.findIndex((text,index)=>text===asset.caption&&observation[index+2]==="SHA-256 "+asset.hash);
    const date=line>=0?observation[line+1]:undefined;
    const capturedAt=date&&/^\d{4}-\d{2}-\d{2}T/.test(date)&&Number.isFinite(Date.parse(date))?date:undefined;
    if(active)setRaster({image,capturedAt,revision:capture?.[1]||revision,screen:capture?.[2].trim()||"",source:"Saved reference",theme:capture?.[3],version:capture?.[6],hash:asset.hash});
   }else if(fixture&&rasterTheme){
    const capture=await window.architect.captureUiScreen?.({scenario:nativeScreens[fixture],theme:rasterTheme,viewport:"1320x850"});
    if(!capture?.hex||!capture.mime||!capture.imageSize||capture.source!=="electron-renderer-fixture"||capture.scenario!==nativeScreens[fixture]||capture.theme!==rasterTheme)throw Error("Native screen preview unavailable");
    if(active)setRaster({image:{mime:capture.mime,hex:capture.hex,...capture.imageSize},revision,screen:fixture,source:"Current implementation",theme:capture.theme,version:capture.version,capturedAt:capture.createdAt});
   }
  }
  void load().catch(e=>{if(active)setError(String(e));});return()=>{active=false;};
 },[projectId,asset?.hash,asset?.caption,value.observations,revision,fixture,rasterTheme]);
 useEffect(()=>{const sync=()=>setFull(document.fullscreenElement?.id===viewerId);document.addEventListener("fullscreenchange",sync);return()=>document.removeEventListener("fullscreenchange",sync);},[viewerId]);
 async function toggleFullscreen(){try{if(document.fullscreenElement?.id===viewerId)await document.exitFullscreen();else await document.getElementById(viewerId)?.requestFullscreen();}catch(e){setError(String(e));}}
 useEffect(()=>{
  if(!info||!source){setShareModes([]);return;}
  let active=true;
  const modes=["local","remote"] as const;
  void Promise.all(modes.map(async mode=>{try{const status=await window.architect.mcpStatus(mode);return status.active&&status.projectId===projectId&&status.uiLab&&status.architectureShared?mode:null;}catch{return null;}})).then(values=>{if(active)setShareModes(values.filter((v):v is "local"|"remote"=>v!==null));});
  return()=>{active=false;};
 },[info,projectId,!!source]);
 useEffect(()=>{
  return()=>{const r=recordRef.current;if(r)void window.architect.prototypeRecord({projectId,id,...r,action:"cancel"}).catch(()=>{});};
 },[projectId,id]);
 useEffect(()=>{
  if(recording&&recording.revision!==shown?.revision){void window.architect.prototypeRecord({projectId,id,...recording,action:"cancel"}).catch(()=>{});setRecording(null);}
 },[shown?.revision,projectId,id,recording]);
 async function toggleRecording(){
  if(!source||!shown||recordBusy)return;
  setRecordBusy(true);setError("");setCaptureNotice("");
  try{
   if(recording){
    const result=await window.architect.prototypeRecord({projectId,id,...recording,action:"stop"});
    setRecording(null);
    const recipe=JSON.stringify({id,revision:recording.revision,operation:"capture",theme:actualTheme,parameters:shown.scenarios?.find(s=>s.id===shown.scenarioId)?.parameters,steps:result.steps||[]});
    if(!await window.architect.copyText(recipe))throw Error("Could not copy interaction recipe");
    setCaptureNotice("Recipe copied ("+(result.steps?.length||0)+" steps"+(result.unsupported?", "+result.unsupported+" unsupported":"")+(result.truncated?", limited":"")+")");
    setInfo(true);
   }else{
    if(!window.confirm("Record clicks and text typed in this prototype for up to 60 seconds? Use synthetic data only. The recipe is copied locally when you stop."))return;
    const guest=document.getElementById(viewerId)?.querySelector("webview") as (HTMLElement&{getWebContentsId():number})|null;
    if(!guest)throw Error("Presentation is not ready");
    const request={guestId:guest.getWebContentsId(),revision:shown.revision};
    await window.architect.prototypeRecord({projectId,id,...request,action:"start"});setRecording(request);setInfo(false);
   }
  }catch(e){setError(String(e));}finally{setRecordBusy(false);}
 }
 async function shareCapture(mode:"local"|"remote"){
  if(!source||!shown||sharing)return;
  setSharing(true);setCaptureNotice("");setError("");
  try{
   const guest=document.getElementById(viewerId)?.querySelector("webview") as (HTMLElement&{getWebContentsId():number})|null;
   if(!guest)throw Error("Presentation is not ready");
   const result=await window.architect.prototypeShareCapture({projectId,id,guestId:guest.getWebContentsId(),revision:shown.revision,mode});
   if(!await window.architect.copyText(result.id))throw Error("Capture saved; copying failed: "+result.id);
   setCaptureNotice("Capture ID copied");
  }catch(e){setError(String(e));}finally{setSharing(false);}
 }
 useEffect(()=>{
  if(!compareOpen||!source)return;
  let live=true;setRevisionOptions([]);setPriorRevision("");setCompareResult(null);
  void (async()=>{
   let offset:number|null=0;const revisions:string[]=[];
   while(live&&offset!==null){
    const page:{items:PrototypeRecord[];nextOffset:number|null}=await window.architect.call("architecture.history",{projectId,id,entityType:"entity",limit:10,offset});
    revisions.push(...page.items.filter(item=>item.revision!==shown?.revision&&item.model?.ui?.source?.format==="architect-source-v1").map(item=>item.revision));
    offset=page.nextOffset;
   }
   if(live){setRevisionOptions(revisions);setPriorRevision(revisions[0]||"");}
  })().catch(e=>{if(live)setError(String(e));});
  return()=>{live=false;++compareTicket.current;setCompareBusy(false);};
 },[compareOpen,projectId,id,shown?.revision,shown?.scenarioId,actualTheme,compareViewport,!!source]);
 async function compareRevisions(){
  if(!shown||!priorRevision||compareBusy)return;
  const ticket=++compareTicket.current;setCompareBusy(true);setError("");setCompareResult(null);
  try{
   const result=await window.architect.prototypeCompareRevisions({projectId,id,revision:shown.revision,baselineRevision:priorRevision,theme:actualTheme,viewport:compareViewport,parameters:shown.scenarios?.find(s=>s.id===shown.scenarioId)?.parameters});
   if(ticket===compareTicket.current){setCompareResult(result);setCompareView("split");}
  }catch(e){if(ticket===compareTicket.current)setError(String(e));}finally{if(ticket===compareTicket.current)setCompareBusy(false);}
 }
 async function syncDependents(){
  if(!source?.component||syncBusy||!window.confirm("Update all dependent designs to this saved library revision? Local modifications to imported files or dependency conflicts will abort the entire update."))return;
  setSyncBusy(true);setError("");setSyncNotice("");
  try{
   const result=await window.architect.call<{updatedConsumerCount:number}>("architecture.prototype.source.edit",{projectId,id,revision,requestId:crypto.randomUUID(),syncConsumers:true});
   setSyncNotice(result.updatedConsumerCount+" dependent designs updated");
  }catch(e){setError(String(e));}finally{setSyncBusy(false);}
 }
 async function toggleAutoUpdate(){
  if(!source?.component||syncBusy)return;
  const enabled=!source.autoUpdateConsumers;
  if(enabled&&!window.confirm("Automatically update dependent designs whenever this library is saved? Conflicts will cancel the complete save."))return;
  setSyncBusy(true);setError("");setSyncNotice("");
  try{
   const current=await window.architect.call<{manifest:Record<string,unknown>&{component?:Record<string,unknown>}}>("architecture.prototype.source.read",{projectId,id,revision,limit:1});
   if(!current.manifest?.component)throw Error("Library manifest unavailable");
   const manifest={...current.manifest,component:{...current.manifest.component,autoUpdateConsumers:enabled}};
   await window.architect.call("architecture.prototype.source.edit",{projectId,id,revision,requestId:crypto.randomUUID(),manifest,syncConsumers:false});
   setSyncNotice(enabled?"Automatic updates enabled":"Automatic updates disabled");
  }catch(e){setError(String(e));}finally{setSyncBusy(false);}
 }
 async function removeSource(){
  if(!source||!onDeleted||!window.confirm("Permanently delete this prototype, its source history and simulation data?"))return;
  try{await window.architect.call("architecture.prototype.source.purge",{projectId,id,revision,confirm:true,requestId:crypto.randomUUID()});onDeleted();}catch(e){setError(String(e));}
 }
 const displayed=saved&&raster?.hash&&images.some(a=>a.hash===raster.hash)||fixture&&raster?.source==="Current implementation"?raster:null;
 const extScreen=external?.screens.find(s=>s.id===selected?.id);
 const shownExternal=externalFrame?.screen===extScreen?.name?externalFrame:null;
 const size=displayed?.image||frame||shownExternal;
 const fields=[["Design",name],["Revision",source?shown?.revision:external?shownExternal?.revision:displayed?.revision||revision],["Screen",displayed?displayed.screen:selected?.label],["Saved revision",source&&shown?.revision!==revision?revision:undefined],["Source",source?"Executable source":displayed?.source||(external?"Project renderer":composition?"Prototype":specimen||fixture?"Current implementation":saved?"Saved reference":undefined)],["Theme",displayed?.theme||shownExternal?.theme||((composition||specimen)?actualTheme:undefined)],["Scenario",source?shown?.scenarios?.find(s=>s.id===shown?.scenarioId)?.label:undefined],["Entry point",source?.entry],["Viewport",source&&shown?shown.width+" × "+shown.height+" CSS px":undefined],["CSS scale",source&&shown?(Math.abs(shown.cssScale-1)<.001?"1:1":Math.round(shown.cssScale*100)+"%"):undefined],["Device pixel ratio",source&&shown?String(shown.scale):undefined],["Toolchain",source&&shown?.toolchain],["Resolution",size&&size.width+" × "+size.height],["Application version",displayed?.version||(!saved&&!fixture?__ARCHITECT_VERSION__:undefined)],["Capture date",displayed?.capturedAt],["Reference hash",displayed?.hash]];
 return <Layout id={viewerId} className="design-viewer" aria-label="Design presentation">
  <PresentationTools canPick={!!source&&!!shown} selecting={selecting} toggle={()=>setSelecting(v=>!v)} stop={()=>setSelecting(false)} sticky={info||!!error||!!recording||compareOpen||implementationOpen} activity={activity}>
   {onBack&&!full&&<Button presentation="icon" aria-label="Back to design gallery" onClick={onBack}><Icon name="previous"/></Button>}
   {options.length>1&&<FieldSelect aria-label="Design screen" value={selected.id} onChange={e=>setChosen(e.target.value)}>{options.map(o=><FieldOption key={o.id} value={o.id}>{o.label}</FieldOption>)}</FieldSelect>}
   {source&&!!shown?.scenarios?.length&&<FieldSelect aria-label="Design scenario" value={shown.scenarios.some(s=>s.id===scenarioId)?scenarioId:""} disabled={!!recording} onChange={e=>{setScenarioId(e.target.value);setDiagnostics(false);setSelecting(false);}}><FieldOption value="">Default</FieldOption>{shown.scenarios.map(s=><FieldOption key={s.id} value={s.id}>{s.label}</FieldOption>)}</FieldSelect>}
   {(source||composition||specimen||fixture)&&<FieldSelect aria-label="Design theme" value={theme} onChange={e=>setTheme(e.target.value as typeof theme)}>{["Current",...(fixture?["Light","Dark"]:system?.themes||["Light","Dark"])].map(t=><FieldOption key={t}>{t}</FieldOption>)}</FieldSelect>}
   <Button presentation="icon" aria-label={full?"Exit fullscreen":"Fullscreen"} onClick={()=>void toggleFullscreen()}><Icon name={full?"restore":"maximize"}/></Button>
   {source&&shown&&<Button presentation="icon" aria-label={recording?"Stop recording and copy recipe":"Record interactions"} aria-pressed={!!recording} disabled={recordBusy} onClick={()=>void toggleRecording()}><Icon name={recording?"stop":"play"}/></Button>}
   {source&&shown&&(layoutAvailable||spatialLayouts.length>0)&&<Button presentation="icon" aria-label="Layout guides" aria-pressed={layoutGuides} onClick={()=>setLayoutGuides(v=>!v)}><Icon name="office"/></Button>}
   {source&&shown&&<Button presentation="icon" aria-label="Visual diagnostics" aria-pressed={diagnostics} onClick={()=>setDiagnostics(v=>!v)}><Icon name="warning"/></Button>}
   {source&&shown&&<Button presentation="icon" aria-label="Compare revisions" aria-pressed={compareOpen} onClick={()=>{setCompareOpen(v=>!v);setImplementationOpen(false);setInfo(false);}}><Icon name="clock"/></Button>}
   {source&&shown&&typeof window.architect.implementationDiff==="function"&&<Button presentation="icon" aria-label="Implementation differences" aria-pressed={implementationOpen} onClick={()=>{setImplementationOpen(v=>!v);setCompareOpen(false);setInfo(false);}}><Icon name="view"/></Button>}
   <Button presentation="icon" aria-label="Information" aria-expanded={info} onClick={()=>setInfo(v=>!v)}><Icon name="info"/></Button>
  </PresentationTools>
  {info&&<LabInspector onClose={()=>setInfo(false)}>{fields.filter(([,v])=>v).map(([k,v])=><Layout key={k}><Text as="strong">{k}</Text><Text>{v}</Text></Layout>)}{source&&shown&&shareModes.map(mode=><Button key={mode} icon="copy" disabled={sharing} onClick={()=>void shareCapture(mode)}>Copy {mode==="local"?"local":"remote"} live capture</Button>)}{captureNotice&&<Text role="status">{captureNotice}</Text>}
   {pickedOwner&&<Layout className="arch-block"><Text as="strong">Locked element</Text><Text>{pickedOwner.path}</Text><Text as="small">Owner revision {pickedOwner.revision}</Text>{onOpenSource&&<Button icon="next" onClick={()=>onOpenSource(pickedOwner.id)}>Open source design</Button>}</Layout>}
   {spatialLayouts.length>0&&<AccordionSection label="Spatial layouts" defaultOpen>{spatialLayouts.map((layout,i)=><Layout key={layout.key+":"+i} className="arch-block"><Text as="strong">{layout.key}</Text><Text as="small">{layout.mode} · {layout.violations.length?"Differences found":"Conforms to contract"}{layout.owner.revision?" · r"+layout.owner.revision:""}</Text>{layout.overrideReason&&<Text as="small">Override · {layout.overrideReason}</Text>}{layout.owner.id&&onOpenSource&&layout.owner.id!==id&&<Button icon="next" onClick={()=>onOpenSource(layout.owner.id!)}>Open layout</Button>}{layout.violations.map((v,j)=><Layout key={j}><Text as="small">{v.slot} · {v.property}</Text><Text>{JSON.stringify(v.observed)} → {JSON.stringify(v.expected)}</Text></Layout>)}</Layout>)}</AccordionSection>}
   {managedPins.length>0&&<AccordionSection label="Shared source" defaultOpen>{managedPins.map(pin=><Layout key={pin.into} className="arch-block"><Text as="strong">{pin.into}</Text><Text as="small">Locked · r{pin.revision} · {pin.updatePolicy==="pinned"?"Pinned":"Following"}</Text><ButtonGroup label="Shared source actions">{onOpenSource&&<Button icon="next" onClick={()=>onOpenSource(pin.id)}>Open source design</Button>}<Button icon={pin.updatePolicy==="pinned"?"refresh":"pin"} disabled={syncBusy} onClick={()=>void setImportPolicy(pin)}>{pin.updatePolicy==="pinned"?"Follow updates":"Pin revision"}</Button></ButtonGroup></Layout>)}</AccordionSection>}
   {source?.component&&<><Button icon="refresh" disabled={syncBusy} onClick={()=>void syncDependents()}>Update dependent designs</Button><Button aria-pressed={!!source.autoUpdateConsumers} disabled={syncBusy} onClick={()=>void toggleAutoUpdate()}>Automatic updates: {source.autoUpdateConsumers?"On":"Off"}</Button></>}{syncNotice&&<Text role="status">{syncNotice}</Text>}{source&&onDeleted&&<Button variant="danger" icon="remove" onClick={()=>void removeSource()}>Delete prototype</Button>}</LabInspector>}
  {implementationOpen&&source&&shown&&<ImplementationDiffPanel key={projectId+":"+id+":"+shown.revision+":"+shown.scenarioId+":"+actualTheme} projectId={projectId} id={id} revision={shown.revision} name={name} theme={actualTheme} parameters={shown.scenarios?.find(s=>s.id===shown.scenarioId)?.parameters} onClose={()=>setImplementationOpen(false)} onOpenSource={onOpenSource}/>}
  {compareOpen&&source&&shown&&<Layout className="design-viewer-comparison" aria-label="Revision comparison">
   <Layout className="context-tools"><Text as="strong">Revision comparison</Text><FieldSelect aria-label="Earlier source revision" value={priorRevision} onChange={e=>{setPriorRevision(e.target.value);setCompareResult(null);}}>{revisionOptions.length?revisionOptions.map(r=><FieldOption key={r} value={r}>r{r}</FieldOption>):<FieldOption value="">No earlier source revision</FieldOption>}</FieldSelect>
    <Button icon="view" disabled={!priorRevision||compareBusy} onClick={()=>void compareRevisions()}>Compare with r{shown.revision}</Button>
    <Button presentation="icon" aria-label="Close revision comparison" onClick={()=>setCompareOpen(false)}><Icon name="close"/></Button>
   </Layout>
   <Layout className="context-tools"><FieldSelect aria-label="Comparison viewport" disabled={compareBusy} value={compareViewport} onChange={e=>setCompareViewport(e.target.value)}>{["850x580","1024x640","1320x850","1920x1080"].map(v=><FieldOption key={v} value={v}>{v.replace("x"," × ")}</FieldOption>)}</FieldSelect><Text as="small" className="muted">{actualTheme} · {shown.scenarios?.find(s=>s.id===shown.scenarioId)?.label||"Default"} · isolated</Text></Layout>
   {compareBusy&&<Text role="status">Rendering both revisions…</Text>}
   {compareResult&&<><Layout className="context-tools"><Button aria-pressed={compareView==="split"} onClick={()=>setCompareView("split")}>Before / after</Button>{compareResult.diff&&<Button aria-pressed={compareView==="diff"} onClick={()=>setCompareView("diff")}>Differences</Button>}<Text as="small">{compareResult.comparison.status==="compared"?String(Math.round((compareResult.comparison.ratio||0)*10000)/100)+"% changed pixels":compareResult.comparison.reason}</Text></Layout>
   {compareView==="diff"&&compareResult.diff?<PrototypeImage key="diff" mime="image/png" hex={compareResult.diff} alt="Visual differences"/>:<PrototypeComparison><PrototypeImage key={"before:"+compareResult.before.revision} mime="image/png" hex={compareResult.before.hex} alt={"Revision "+compareResult.before.revision}/><PrototypeImage key={"after:"+compareResult.after.revision} mime="image/png" hex={compareResult.after.hex} alt={"Revision "+compareResult.after.revision}/></PrototypeComparison>}</>}
  </Layout>}
  {error&&<Text role="alert">{error}</Text>}
  <DesignSurface data={system} projectId={projectId} target={id} theme={theme!=="Current"?theme:actualTheme==="dark"?"Dark":"Light"}>
  {source?<ExecutableSurface projectId={projectId} id={id} revision={revision} scenarioId={scenarioId} diagnostics={diagnostics} guides={layoutGuides} onSpatialLayouts={setSpatialLayouts} viewport={source.viewport} width={source.width} height={source.height} selecting={selecting} toggle={()=>setSelecting(v=>!v)} stop={()=>setSelecting(false)} reveal={()=>setActivity(v=>v+1)} onPresented={setShown} onError={setError} onPicked={reference=>void picked(reference)}/>:external?<ExternalPlayer projectId={projectId} value={external} presentationScreen={selected?.id} onPresented={size=>setExternalFrame(size&&extScreen?{...size,screen:extScreen.name,theme:extScreen.scenario.theme,revision}:null)} passive/>:value.externalLibrary?<ProjectLibraryVisual projectId={projectId} manifest={value.externalLibrary}/>:specimen?<NativeComponentPreview componentKey={specimen} theme={actualTheme}/>:frame?<StudioPlayer value={value} presentationScreen={frame.name} theme={actualTheme==="dark"?"Dark":"Light"}/>:saved||fixture?displayed?<PrototypeImage variant="presentation" mime={displayed.image.mime} hex={displayed.image.hex} alt={name}/>:!error&&<Text role="status">Loading preview…</Text>:value.subtype==="Study"?<StudyAlternatives projectId={projectId} value={value} onChange={()=>{}} readOnly/>:<Text role="status">No visual reference available.</Text>}
  </DesignSurface>
 </Layout>;
}

function StudyAlternatives({projectId,value,onChange,readOnly=false}:{projectId:string;value:UiDesign;onChange:(p:Partial<UiDesign>)=>void;readOnly?:boolean}){
 const alternatives=value.alternatives||[];
 const [query,setQuery]=useState(""),[results,setResults]=useState<PrototypeRecord[]>([]),[more,setMore]=useState<number|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(false);
 const [selected,setSelected]=useState<string[]>(()=>readOnly&&alternatives.length?[alternatives.find(a=>a.id===value.chosenAlternative)?.id||alternatives[0].id]:[]),[snapshots,setSnapshots]=useState<PrototypeRecord[]>([]),[theme,setTheme]=useState("Current"),[viewport,setViewport]=useState("Full");
 const ticket=useRef(0);
 async function load(offset=0){const t=++ticket.current;setLoading(true);setError("");try{const r=await window.architect.call<{items:PrototypeRecord[];nextOffset:number|null}>("architecture.list",{projectId,domain:"ui",subtype:"Prototype",query,offset,limit:20});if(t===ticket.current){setResults(v=>offset?[...v,...r.items]:r.items);setMore(r.nextOffset);}}catch(e){if(t===ticket.current)setError(String(e));}finally{if(t===ticket.current)setLoading(false);}}
 useEffect(()=>{if(readOnly)return;const timer=setTimeout(()=>void load(),180);return()=>{clearTimeout(timer);ticket.current++;};},[projectId,query,readOnly]);
 const selectedRefs=alternatives.filter(a=>selected.includes(a.id));
 const nativeSettingsAvailable=snapshots.some(record=>record.model?.ui&&!record.model.ui.externalComposition);
 const signature=JSON.stringify(selectedRefs.map(a=>[a.entityId,a.revision]));
 useEffect(()=>{let alive=true;setSnapshots([]);if(!selectedRefs.length)return;void Promise.all(selectedRefs.map(a=>window.architect.call<PrototypeRecord>("architecture.revision",{projectId,id:a.entityId,revision:a.revision}))).then(v=>{if(alive)setSnapshots(v);}).catch(e=>{if(alive)setError(String(e));});return()=>{alive=false;};},[projectId,signature]);
 function add(r:PrototypeRecord){if(alternatives.length>=12||alternatives.some(a=>a.entityId===r.id&&a.revision===r.revision))return;onChange({alternatives:[...alternatives,{id:crypto.randomUUID(),entityId:r.id,revision:r.revision,evaluation:""}]});}
 return <Layout className="arch-block">{!readOnly&&<Text as="h2">Concept alternatives and comparison</Text>}{alternatives.length===0&&readOnly&&<Text as="p">No preview linked to this study.</Text>}{!readOnly&&<><ShortField label="Find saved prototype" value={query} onChange={setQuery}/>
 <Layout className="arch-picker">{results.map(r=><ListRow key={r.id} disabled={alternatives.length>=12||alternatives.some(a=>a.entityId===r.id&&a.revision===r.revision)} onClick={()=>add(r)}><Text as="strong">{r.name}</Text><Text as="small">Add revision {r.revision}</Text></ListRow>)}{more!==null&&<Button icon="down" disabled={loading} onClick={()=>void load(more)}>More prototypes</Button>}</Layout></>}
 {alternatives.map((a,i)=><AccordionSection key={a.id} label={"Alternative "+(i+1)+" · r"+a.revision+(value.chosenAlternative===a.id?" · Chosen":"")}><Text as="small">{snapshots.find(r=>r.id===a.entityId&&r.revision===a.revision)?.name??results.find(r=>r.id===a.entityId)?.name??(readOnly?"":a.entityId)}</Text>{readOnly?<Text as="p">{a.evaluation}</Text>:<LongField label="Evaluation against study criteria" value={a.evaluation} onChange={evaluation=>onChange({alternatives:alternatives.map(x=>x.id===a.id?{...x,evaluation}:x)})}/>}<Layout className="context-tools"><Button icon="view" aria-pressed={selected.includes(a.id)} onClick={()=>setSelected(v=>v.includes(a.id)?v.filter(x=>x!==a.id):[...v.slice(-1),a.id])}>{selected.includes(a.id)?"Remove from comparison":"Compare"}</Button>{!readOnly&&<><Button icon="check" aria-pressed={value.chosenAlternative===a.id} onClick={()=>onChange({chosenAlternative:value.chosenAlternative===a.id?"":a.id})}>{value.chosenAlternative===a.id?"Clear choice":"Choose alternative"}</Button><Button icon="remove" onClick={()=>{setSelected(v=>v.filter(x=>x!==a.id));onChange({alternatives:alternatives.filter(x=>x.id!==a.id),chosenAlternative:value.chosenAlternative===a.id?"":value.chosenAlternative});}}>Remove alternative</Button></>}</Layout></AccordionSection>)}
 {snapshots.length>0&&<>{nativeSettingsAvailable&&<Layout className="arch-fields"><SelectField label="Native comparison theme" value={theme} options={["Current","Light","Dark"]} onChange={setTheme}/><SelectField label="Native comparison width" value={viewport} options={["Compact","Tablet","Full"]} onChange={setViewport}/></Layout>}<PrototypeComparison>{snapshots.map((r,i)=><Layout key={r.id+":"+r.revision} aria-label={r.name+" revision "+r.revision}><Text as="h2">{r.name} · r{r.revision}</Text>{r.model?.ui&&<>{r.model.ui.externalComposition?<><ExternalPlayer projectId={projectId} value={r.model.ui.externalComposition} passive/></>:r.model.ui.nodes.length?<PrototypePlayback value={r.model.ui} theme={theme} viewport={viewport}/>:r.model.ui.assets?.[0]?<AssetPreview projectId={projectId} asset={r.model.ui.assets[0]} initiallyVisible presentation/>:<Text role="status">No visual reference available.</Text>}</>}{selectedRefs[i]?.evaluation&&<Text as="p">{selectedRefs[i].evaluation}</Text>}</Layout>)}</PrototypeComparison></>}{error&&<Text role="alert">{error}</Text>}</Layout>;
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
 async function importEvidence(){
  if(importing||refs.length>=12)return;
  setImporting(true);setAssetError("");
  try{
   const r=await window.architect.importUiEvidence(projectId);
   if(!mounted.current||!r)return;
   const current=live.current.ui,latest=current.assets||[];
   if(latest.some(x=>x.hash===r.hash)||latest.length>=12)return;
   const observations=[current.observations,r.observations].filter(Boolean).join("\n\n");
   if(new TextEncoder().encode(observations).length>2048)throw Error("Observations are full. Use a separate prototype for this capture.");
   set({assets:[...latest,{hash:r.hash,caption:r.caption,markers:[]}],observations,theme:current.theme||r.theme,viewport:current.viewport||r.viewport});
  }catch(e){if(mounted.current)setAssetError(String(e));}finally{if(mounted.current)setImporting(false);}
 }
 function editAsset(hash:string,p:Partial<Asset>){set({assets:refs.map(a=>a.hash===hash?{...a,...p}:a)});}
 if(!value)return <Button icon="add" onClick={()=>onChange(newUiDesign("Pattern"))}>Add structured Lab metadata</Button>;
 return <>
 <Layout className="arch-fields"><SelectField label="Lab subtype" value={ui.subtype} options={uiTypes} onChange={v=>{if(((ui.nodes.length||ui.frames?.length||ui.externalComposition)&&v!=="Prototype"||(ui.alternatives||[]).length&&v!=="Study")&&!confirm("Remove the subtype-specific content?"))return;set({subtype:v,nodes:v==="Prototype"?ui.nodes:[],frames:v==="Prototype"?ui.frames:undefined,externalComposition:v==="Prototype"?ui.externalComposition:undefined,initialScreen:v==="Prototype"?ui.initialScreen:"",alternatives:v==="Study"?ui.alternatives:[],chosenAlternative:v==="Study"?ui.chosenAlternative:"",token:v==="Foundation token"?ui.token:undefined});}}/>{short("key","Canonical key")}<SelectField label="UI provenance" value={ui.provenance} options={["Declared","Observed","Inferred"]} onChange={v=>set({provenance:v})}/>{short("framework","Framework")}{short("libraryVersion","Library version")}{short("tags","Design keywords",512)}</Layout>
 {ui.origin&&<Text as="small">Imported from {ui.origin.projectId} · {ui.origin.id} · r{ui.origin.revision} · source lifecycle {ui.origin.status}</Text>}{long("intent","Intent")}
 {ui.subtype==="Foundation token"&&<Layout className="arch-block"><Text as="h2">Foundation token</Text><SelectField label="Token category" value={ui.token?.category||"Other"} options={["Color","Typography","Spacing","Radius","Elevation","Motion","Density","Breakpoint","Other"]} onChange={category=>set({token:{name:"",light:"",dark:"",unit:"",alias:"",...ui.token,category}})}/>{(["name","light","dark","unit","alias"] as const).map(k=><ShortField key={k} label={"Token "+k} value={ui.token?.[k]||""} onChange={value=>set({token:{category:"Other",name:"",light:"",dark:"",unit:"",alias:"",...ui.token,[k]:value}})}/>)}</Layout>}<AccordionSection label="Contract and references">{long("contract","Props, variants, slots and states")}<CollectionHeader label="Contract fields" addLabel="Add contract field" disabled={(ui.contractFields||[]).length>=24} onAdd={()=>set({contractFields:[...(ui.contractFields||[]),{id:crypto.randomUUID(),name:"",kind:"Prop",valueType:"",defaultValue:"",required:false,description:""}]})}/>{(ui.contractFields||[]).map(f=><AccordionSection key={f.id} label={f.name||"New contract field"}><SelectField label="Contract field kind" value={f.kind} options={["Prop","Event","Slot","Variant","State"]} onChange={kind=>set({contractFields:ui.contractFields?.map(x=>x.id===f.id?{...x,kind}:x)})}/>{(["name","valueType","defaultValue","description"] as const).map(k=><ShortField key={k} label={"Contract "+k} value={f[k]} onChange={value=>set({contractFields:ui.contractFields?.map(x=>x.id===f.id?{...x,[k]:value}:x)})}/>)}<FieldLabel><FieldInput type="checkbox" checked={f.required} onChange={e=>set({contractFields:ui.contractFields?.map(x=>x.id===f.id?{...x,required:e.target.checked}:x)})}/> Required</FieldLabel><Button icon="remove" onClick={()=>set({contractFields:ui.contractFields?.filter(x=>x.id!==f.id)})}>Remove contract field</Button></AccordionSection>)}{long("accessibility","Accessibility")}{long("responsive","Responsive behavior")}{short("sourceReference","Source reference (declared)",1024)}{short("reference","External reference (not executed)",1024)}{long("observations","Observations")}</AccordionSection>
 <Layout className="arch-block"><CollectionHeader label="Usage scenarios" addLabel="Add usage scenario" onAdd={()=>set({scenarios:[...ui.scenarios,scenario()]})} disabled={ui.scenarios.length>=24}/>
 {ui.scenarios.map((s,i)=><AccordionSection key={s.id} label={(s.context||"Scenario "+(i+1))+" · "+s.directive}><SelectField label="Usage directive" value={s.directive} options={directives} onChange={v=>editScenario(s.id,{directive:v})}/><ShortField label="Usage context" value={s.context} onChange={v=>editScenario(s.id,{context:v})}/><Layout className="arch-fields">{(["surface","task","state","viewport","modality"] as const).map(k=><ShortField key={k} label={"Scenario "+k} value={s[k]} onChange={v=>editScenario(s.id,{[k]:v})}/>)}</Layout><LongField label="Usage rationale" value={s.rationale} max={512} onChange={v=>editScenario(s.id,{rationale:v})}/><LongField label="Usage exception" value={s.exception} max={512} onChange={v=>editScenario(s.id,{exception:v})}/><Button icon="remove" onClick={()=>set({scenarios:ui.scenarios.filter(x=>x.id!==s.id)})}>Remove scenario</Button></AccordionSection>)}</Layout>
 <Layout className="arch-block"><CollectionHeader label="Reference images" addLabel="Import reference image" onAdd={()=>void importAsset()} disabled={importing||refs.length>=12}/>{ui.subtype==="Prototype"&&<Button icon="upload" disabled={importing||refs.length>=12} onClick={()=>void importEvidence()}>Import implementation capture</Button>}{assetError&&<Text role="alert">{assetError}</Text>}
 {refs.map(a=><AccordionSection key={a.hash} label={a.caption||"Reference "+a.hash.slice(0,10)}><AssetPreview projectId={projectId} asset={a}/><ShortField label="Reference caption" value={a.caption} onChange={caption=>editAsset(a.hash,{caption})}/><Button icon="add" disabled={(a.markers||[]).length>=24} onClick={()=>editAsset(a.hash,{markers:[...(a.markers||[]),{id:crypto.randomUUID(),x:50,y:50,label:"Annotation",componentKey:""}]})}>Add annotation</Button>{(a.markers||[]).map(m=><Layout className="arch-block" key={m.id}><Layout className="arch-fields">{(["x","y"] as const).map(k=><FieldLabel key={k}>{k.toUpperCase()} (%)<FieldInput type="number" min={0} max={100} value={m[k]} onChange={e=>editAsset(a.hash,{markers:a.markers.map(x=>x.id===m.id?{...x,[k]:Math.max(0,Math.min(100,Number(e.target.value)||0))}:x)})}/></FieldLabel>)}</Layout><ShortField label="Annotation" value={m.label} onChange={label=>editAsset(a.hash,{markers:a.markers.map(x=>x.id===m.id?{...x,label}:x)})}/><ShortField label="Related component key" value={m.componentKey} onChange={componentKey=>editAsset(a.hash,{markers:a.markers.map(x=>x.id===m.id?{...x,componentKey}:x)})}/><Button icon="remove" onClick={()=>editAsset(a.hash,{markers:a.markers.filter(x=>x.id!==m.id)})}>Remove annotation</Button></Layout>)}<Button icon="unlink" onClick={()=>set({assets:refs.filter(x=>x.hash!==a.hash)})}>Detach reference</Button></AccordionSection>)}</Layout>
 {ui.subtype==="Study"&&<Layout className="arch-block"><Text as="h2">Design study</Text>{long("question","Design question")}{long("criteria","Comparison criteria")}{long("decision","Decision and rationale")}<StudyAlternatives projectId={projectId} value={ui} onChange={set}/></Layout>}
 {ui.subtype==="Prototype"&&<Layout className="arch-block"><Layout className="arch-fields">{short("theme","Reference theme")}{short("viewport","Reference viewport")}</Layout>{!ui.frames?.length&&!ui.externalComposition&&<><ShortField label="Initial screen (empty = first)" value={ui.initialScreen||""} max={64} onChange={initialScreen=>set({initialScreen})}/><CollectionHeader label="Composition" addLabel="Add prototype element" onAdd={()=>set({nodes:[...ui.nodes,node()]})}/>
 {ui.nodes.map((n,i)=><AccordionSection key={n.id} label={n.kind+" · "+n.label}><SelectField label="Prototype element type" value={n.kind} options={nodeKinds} onChange={v=>editNode(n.id,{kind:v,targetScreen:v==="Button"?n.targetScreen:""})}/><ShortField label="Prototype element label" value={n.label} onChange={v=>editNode(n.id,{label:v})}/><ShortField label="Screen" value={n.screen||"Main"} max={64} onChange={screen=>editNode(n.id,{screen})}/>{n.kind==="Button"&&<ShortField label="Target screen" value={n.targetScreen||""} max={64} onChange={targetScreen=>editNode(n.id,{targetScreen})}/>}<ShortField label="Prototype element value" value={n.value} onChange={v=>editNode(n.id,{value:v})}/><SelectField label="Prototype variant" value={n.variant} options={variants} onChange={v=>editNode(n.id,{variant:v as Node["variant"]})}/><SelectField label="Prototype state" value={n.state} options={states} onChange={v=>editNode(n.id,{state:v})}/><Layout className="context-tools"><Button presentation="icon" aria-label="Move prototype element up" disabled={i===0} onClick={()=>{const nodes=[...ui.nodes];[nodes[i-1],nodes[i]]=[nodes[i],nodes[i-1]];set({nodes});}}><Icon name="up"/></Button><Button presentation="icon" aria-label="Move prototype element down" disabled={i===ui.nodes.length-1} onClick={()=>{const nodes=[...ui.nodes];[nodes[i+1],nodes[i]]=[nodes[i],nodes[i+1]];set({nodes});}}><Icon name="down"/></Button><Button icon="remove" onClick={()=>set({nodes:ui.nodes.filter(x=>x.id!==n.id)})}>Remove element</Button></Layout></AccordionSection>)}</>}
 </Layout>}
 </>;
}
