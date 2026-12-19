import {useEffect,useMemo,useRef,useState} from "react";
import {Icon,MasterDetail,workspaceIndexRailScope,AccordionSection,Button,Checkbox,CollectionHeader,DesignColor,DesignDownload,DesignFile,DesignSurface,designValues,ExecutableSurface,FieldInput,FieldLabel,FieldOption,FieldSelect,FieldTextArea,hasNativeSpecimen,Layout,ListRow,NativeComponentPreview,PrototypeImage,SplitPane,StudioPlayer,studioFrames,Text,type DesignSystem,type DesignToken} from "./ui/index.js";
import type {UiDesign} from "./ui-design.js";

type Asset=NonNullable<UiDesign["assets"]>[number];
type Workspace={id?:string;revision:string;data:DesignSystem;assets:Asset[];active:boolean};
type RecordSummary={id:string;name:string;revision:string;uiSubtype?:string;uiKey?:string};
type Report={name:string;before?:string;after?:string;uses?:number;reference?:string;type?:string;path?:string;line?:number;reason?:string;ratio?:number;passes?:boolean;background?:string;id?:string;value?:string;text?:string;revision?:string;updatedAt?:string;principles?:string;token?:DesignToken};
type Props={projectId:string;onDirty:(value:boolean)=>void;onBusy:(value:boolean)=>void;dark:boolean};
type Options=Record<string,unknown>;
const sections=["Direction","Typography","Colors","Spacing","Shapes","Surfaces","Elevation","Iconography","Motion","Layout","Themes","Variables","Usage","Audit","Versions","Import & export"];
const categories=["Color","Typography","Spacing","Shapes","Surface","Elevation","Iconography","Motion","Layout","Other"];
const directions:Record<string,string[]>={Direction:["principles","personality","hierarchy","composition","do","avoid","references","ai"],Typography:["fontPolicy"],Colors:["colorPolicy"],Spacing:["spacingPolicy"],Shapes:["nestedCorners","borders"],Surfaces:["surfacePolicy"],Elevation:["stacking"],Iconography:["iconRules","actionIcons"],Motion:["transitions","microinteractions","reducedMotion"],Layout:["responsive","windowBehavior"],Themes:["themeStrategy"]};
const labels:Record<string,string>={ai:"AI instructions",do:"Preferred patterns",avoid:"Avoid",principles:"Design principles",references:"Visual references",actionIcons:"Actions and icon names",fontPolicy:"Available weights and fallbacks",hierarchy:"Visual hierarchy",iconRules:"Icon usage",spacingPolicy:"Padding, margins and rhythm"};
const title=(k:string)=>labels[k]||k.replace(/([A-Z])/g," $1").replace(/^./,x=>x.toUpperCase());
const cat=(s:string)=>s==="Colors"?"Color":s==="Surfaces"?"Surface":s;
const valid=(s:string)=>/^[a-zA-Z0-9._-]{1,96}$/.test(s)&&!["__proto__","prototype","constructor"].includes(s);
const uid=()=>crypto.randomUUID();
function ask<T>(projectId:string,profile:string,foundation:Options={}){
 return window.architect.call<T>("project.query",{projectId,view:"foundations",profile,foundation:{...foundation,all:true}});
}
function Choice({label,value,options,change}:{label:string;value:string;options:readonly string[];change:(s:string)=>void}){
 return <FieldSelect aria-label={label} value={value} onChange={e=>change(e.target.value)}>{options.map(v=><FieldOption key={v} value={v}>{v}</FieldOption>)}</FieldSelect>;
}
function MoodImage({projectId,item}:{projectId:string;item:Asset}){
 const [img,set]=useState<{mime:string;hex:string}>();
 useEffect(()=>{let live=true;void window.architect.call<{mime:string;hex:string}>("architecture.ui.asset.get",{projectId,hash:item.hash}).then(v=>{if(live)set(v);}).catch(()=>{});return()=>{live=false;};},[projectId,item.hash]);
 return img?<PrototypeImage mime={img.mime} hex={img.hex} alt={item.caption||"Reference"}/>:<Text className="muted">Reference unavailable</Text>;
}
function StyleSample({sample,section}:{sample:string;section:string}){
 const [checked,check]=useState(true);
 if(section==="Typography")return <Layout className="fd-sample">
  <Layout className="fd-card">{["display","h1","h2","body","caption","code"].map(style=><Layout className="fd-stack" key={style}>
   <Text className="fd-scale-caption">{title(style)}</Text>
   <Text className="fd-type" data-style={style}>{sample||(style==="code"?"const color = theme.accent":"The quick brown fox")}</Text>
  </Layout>)}</Layout>
 </Layout>;
 return <Layout className="fd-sample">
  <Layout className="fd-card">
   <Text className="fd-caption">Project overview</Text>
   <Text as="h1" className="fd-title">{sample||"A clear starting point"}</Text>
   <Text as="p" className="fd-body">Review your latest changes and share a new version with the team.</Text>
   <FieldLabel className="fd-caption">Project name<FieldInput aria-label="Example project" defaultValue="Studio"/></FieldLabel>
   <Checkbox label="Include references" checked={checked} onChange={check}/>
   <Layout className="fd-actions"><Button variant="primary" icon="check">Save changes</Button><Button>Cancel</Button></Layout>
  </Layout>
 </Layout>;
}
function DesignExample({projectId,target,theme,ui,sample,section,onError}:{section:string;projectId:string;target?:RecordSummary;theme:string;ui?:UiDesign;sample:string;onError:(v:string)=>void}){
 const dark=theme==="Dark"||theme==="Contrast";
 if(!target)return <StyleSample sample={sample} section={section}/>;
 if(!ui)return <Text className="muted">Loading preview…</Text>;
 if(ui.source)return <ExecutableSurface projectId={projectId} id={target.id} revision={target.revision} viewport={ui.source.viewport} width={ui.source.width} height={ui.source.height} selecting={false} toggle={()=>{}} stop={()=>{}} reveal={()=>{}} onPresented={()=>{}} onError={onError}/>;
 if(hasNativeSpecimen(ui.key))return <NativeComponentPreview componentKey={ui.key} theme={dark?"dark":"light"}/>;
 if(ui.nodes?.length)return <StudioPlayer value={ui} presentationScreen={studioFrames(ui)[0]?.name} theme={dark?"Dark":"Light"}/>;
 return <Text className="muted">No editable preview for this record.</Text>;
}
function PreviewPanel({projectId,draft,base,theme,targets,target,choose,fail,section}:{section:string;projectId:string;draft:DesignSystem;base:DesignSystem;theme:string;targets:RecordSummary[];target:string;choose:(id:string)=>void;fail:(s:string)=>void}){
 const [mode,setMode]=useState("Preview"),[sample,setSample]=useState(""),[ui,setUi]=useState<UiDesign>();
 const entry=targets.find(t=>t.id===target);
 useEffect(()=>{
  let live=true;setUi(undefined);
  if(entry)void window.architect.call<{model:{ui:UiDesign}}>("architecture.get",{projectId,id:entry.id}).then(r=>{if(live)setUi(r.model.ui);}).catch(e=>{if(live)fail(String(e));});
  return()=>{live=false;};
 },[projectId,entry]);
 const scenes=mode==="Light / Dark"?["Light","Dark"]:mode==="Before / After"?["Before","After"]:[theme];
 return <Layout className="fd-preview">
  <Layout className="fd-stack">
   <CollectionHeader label="Live preview"/>
   <Layout className="fd-grid"><FieldSelect aria-label="Preview target" value={target} onChange={e=>choose(e.target.value)}>
    <FieldOption value="">Sample controls</FieldOption>
    {targets.map(t=><FieldOption key={t.id} value={t.id}>{t.uiSubtype} · {t.name}</FieldOption>)}
   </FieldSelect>
   <Choice label="Compare styles" value={mode} options={["Preview","Light / Dark","Before / After"]} change={setMode}/></Layout>
   {!target&&<FieldInput placeholder="Type a sample" aria-label="Sample heading" value={sample} onChange={e=>setSample(e.target.value)}/>}
  </Layout>
  <Layout className="fd-scenes">
   {scenes.map(scene=>{
    const current=mode==="Light / Dark"?scene:theme;
    return <Layout className="fd-stack" key={scene}>
     <Text as="small" className="muted">{scene}</Text>
     <Layout className="fd-stage" data-record={!!target}>
      <DesignSurface data={scene==="Before"?base:draft} target={target} projectId={projectId} theme={current}>
       <DesignExample section={section} projectId={projectId} target={entry} ui={ui} theme={current} sample={sample} onError={fail}/>
      </DesignSurface>
     </Layout>
    </Layout>;
   })}
  </Layout>
 </Layout>;
}
function TokenEditor({name,token,theme,values,target,draft,set,rename,remove,except,expanded,uses}:{uses:number;name:string;token:DesignToken;theme:string;values:Record<string,string>;target:string;draft:DesignSystem;set:(v:DesignToken)=>void;rename:(v:string)=>void;remove:()=>void;except:(v:string)=>void;expanded:boolean}){
 const [next,setNext]=useState(name),[open,toggle]=useState(false);
 const colored=["Color","Surface"].includes(token.category)||name==="icon.color";
 const value=token.values?.[theme]??"",fallback=token.values?.Light||"",alias=token.alias;
 const change=(v:string)=>{
  const values={...token.values,[theme]:v};
  if(!v&&theme!=="Light")delete values[theme];
  set({...token,values});
 };
 const override=draft.overrides[target]?.[name];
 return <Layout className="fd-token">
  <Layout className="fd-token-line">
   <Button size="small" variant="link" aria-label={"Configure "+name} aria-expanded={open} onClick={()=>toggle(!open)} title={name}>{expanded?name:({"font.body":"Body font","font.secondary":"Secondary font","font.code":"Code font"} as Record<string,string>)[name]||title(name.replace(/^type\.[^.]+\./,"").replaceAll("."," "))}</Button>
   <Layout className="fd-value">
    {colored&&<DesignColor label={"Color "+name} value={values[name]||""} onChange={alias?undefined:change}/>}
    {alias?<Text as="small" className="muted">→ {alias} · {values[name]}</Text>:name==="density"?<Choice label={name} options={["Compact","Normal","Comfortable"]} value={value||fallback} change={change}/>:<FieldInput aria-label={name} value={value} placeholder={fallback} onChange={e=>change(e.target.value)}/>}
    {token.unit&&<Text as="small" className="muted">{token.unit}</Text>}
   </Layout>
  </Layout>
  {expanded&&<Text as="small" className="muted">{token.layer} · {token.category} · --{name.replaceAll(".","-")} · {uses} explicit {uses===1?"use":"uses"}</Text>}
  {override&&<Text as="small">Exception · {override}</Text>}
  {open&&<Layout className="fd-stack">
   <Layout className="fd-actions">
    <FieldInput aria-label={"Rename "+name} value={next} onChange={e=>setNext(e.target.value)}/>
    <Button size="small" disabled={!valid(next)||Object.hasOwn(values,next)} onClick={()=>rename(next)}>Rename</Button>
   </Layout>
   <Layout className="fd-grid">
    <Choice label="Variable category" options={categories} value={token.category} change={category=>set({...token,category})}/>
    <Choice label="Variable layer" options={["Primitive","Semantic","Component"]} value={token.layer} change={layer=>set({...token,layer})}/>
    {!alias&&<Choice label="Unit" options={["","px","%","rem","em","ms","s","deg","vw","vh","pt"]} value={token.unit||""} change={unit=>set({...token,unit})}/>}
   </Layout>
   <FieldLabel className="edit-label">Reference<FieldSelect aria-label={"Reference "+name} value={alias||""} onChange={e=>set(e.target.value?{...token,values:undefined,unit:undefined,alias:e.target.value}:{...token,alias:undefined,values:{Light:values[name]}})}>
    <FieldOption value="">Literal value</FieldOption>{Object.keys(draft.tokens).filter(n=>n!==name).map(n=><FieldOption key={n}>{n}</FieldOption>)}
   </FieldSelect></FieldLabel>
   <FieldInput placeholder="Usage guidance" aria-label="Variable guidance" value={token.description||""} onChange={e=>set({...token,description:e.target.value})}/>
   {target&&<FieldLabel className="edit-label">Exception for selected preview<FieldInput aria-label="Local exception" placeholder={values[name]} value={override||""} onChange={e=>except(e.target.value)}/></FieldLabel>}
   <Button size="small" onClick={remove}>Remove variable</Button>
  </Layout>}
 </Layout>;
}

const same=(v:unknown,w:unknown)=>JSON.stringify(v)===JSON.stringify(w);
export function Foundations({projectId,onDirty,onBusy,dark}:Props){
 const [saved,setSaved]=useState<Workspace>(),[draft,setDraft]=useState<Workspace>();
 const [section,go]=useState("Direction"),[theme,setTheme]=useState(dark?"Dark":"Light");
 const [targets,setTargets]=useState<RecordSummary[]>([]),[target,setTarget]=useState("");
 const [error,fail]=useState(""),[status,notify]=useState(""),[busy,setBusy]=useState(false);
 const [inspection,setInspection]=useState("All checks");
 const [search,find]=useState(""),[layer,filter]=useState("All layers"),[newName,setNewName]=useState(""),[newTheme,setNewTheme]=useState("");
 const [scale,setScale]=useState("indigo"),[seed,setSeed]=useState("#505dcc"),[base,setBase]=useState("15"),[ratio,setRatio]=useState("1.25");
 const [family,setFamily]=useState(""),[weight,setWeight]=useState("400"),[role,setRole]=useState("font.body");
 const [impact,setImpact]=useState<Report[]>(),[uses,setUses]=useState<Record<string,number>>({});
 const [list,setList]=useState<Report[]>([]),[partial,setPartial]=useState(false),[take,more]=useState(40);
 const [format,setFormat]=useState("json"),[source,setSource]=useState(""),[output,setOutput]=useState("");
 const [proposal,setProposal]=useState(""),[confirm,setConfirm]=useState(false),[epoch,reload]=useState(0);
 const dirty=!!saved&&!!draft&&(!same(draft.data,saved.data)||!same(draft.assets,saved.assets));
 const dirtyRef=useRef(false);dirtyRef.current=dirty;
 useEffect(()=>onDirty(dirty),[dirty,onDirty]);
 useEffect(()=>onBusy(busy),[busy,onBusy]);
 useEffect(()=>{
  let live=true;
  const refresh=async()=>{
   try{
    const w=await ask<Workspace>(projectId,"workspace");
    if(!live)return;
    if(!w?.data)throw Error("Foundations unavailable for this project.");
    if(dirtyRef.current){notify("Project changed. Your draft is preserved.");return;}
    setDraft(w);setSaved(w);
   }catch(e){if(live)fail(String(e));}
  };
  void refresh();
  const off=window.architect.onArchitectureChanged(v=>{if(v.projectId===projectId&&(!saved?.id||v.id===saved.id))void refresh();});
  return()=>{live=false;off();};
 },[projectId,epoch,saved?.id]);
 useEffect(()=>{
  let live=true;
  void (async()=>{
   const all:RecordSummary[]=[];let offset:number|null=0;
   do{
    const page:{items:RecordSummary[];nextOffset:number|null}=await window.architect.call("architecture.list",{projectId,domain:"ui",limit:100,offset,archived:false});
    if(!live)return;
    all.push(...page.items.filter(v=>v.uiSubtype==="Prototype"||hasNativeSpecimen(v.uiKey||"")));offset=page.nextOffset;
   }while(offset!=null);
   setTargets(all);
  })().catch(e=>{if(live)fail(String(e));});
  return()=>{live=false;};
 },[projectId,epoch]);
 const data=draft?.data;
 const values=useMemo(()=>data?designValues(data,theme,target):{},[data,theme,target]);
 useEffect(()=>{
  setList([]);setPartial(false);more(40);
  if(!data)return;
  const profile=section==="Usage"?"usage":section==="Audit"?"audit":section==="Versions"?"history":section==="Variables"?"legacy":section==="Extract"?"extract":"";
  if(!profile)return;
  let live=true;
  const timer=setTimeout(()=>void ask<{items:Report[];partial?:boolean}>(projectId,profile,{theme,target,data}).then(r=>{if(live){setList(r.items);setPartial(!!r.partial);}}).catch(e=>{if(live)fail(String(e));}),120);
  return()=>{live=false;clearTimeout(timer);};
 },[section,projectId,data,target,theme,epoch]);
 useEffect(()=>{setOutput("");setImpact(undefined);},[data,format,theme,target]);
 useEffect(()=>{
  if(section!=="Variables"||!data)return;
  let live=true;
  const timer=setTimeout(()=>void ask<{items:Report[]}>(projectId,"usage",{data,target}).then(r=>{
   if(!live)return;
   const counts:Record<string,number>=Object.create(null);
   for(const v of r.items)if(["variable","alias","exception"].includes(v.type||""))counts[v.name]=(counts[v.name]||0)+1;
   setUses(counts);
  }).catch(e=>{if(live)fail(String(e));}),240);
  return()=>{live=false;clearTimeout(timer);};
 },[projectId,section,data,target]);
 const run=async(fn:()=>Promise<void>)=>{
  if(busy)return;
  setBusy(true);fail("");notify("");setConfirm(false);
  try{await fn();}catch(e){fail(String(e));}finally{setBusy(false);}
 };
 if(!draft||!data||!saved)return <Layout className="fd-wait"><Text role="status">{error||"Loading design system…"}</Text>{error&&<Button onClick={()=>reload(v=>v+1)}>Retry</Button>}</Layout>;
 const active=draft,original=saved,doc=data;
 const changes=Array.from(new Set([...Object.keys(original.data.tokens),...Object.keys(doc.tokens)])).filter(n=>!same(original.data.tokens[n],doc.tokens[n]));
 const notice=dirty?"Draft":saved.active?"Revision "+saved.revision:"";
 function update(next:DesignSystem,assets=active.assets){
  setDraft({...active,data:next,assets});setConfirm(false);fail("");notify("");
  if(!next.themes.includes(theme))setTheme("Light");
 }
 function navigate(next:string){go(next);setInspection("All checks");find("");filter("All layers");setConfirm(false);fail("");notify("");}
 function preview(fields:Options){
  void run(async()=>{
   const w=await ask<Workspace>(projectId,"preview",fields.restore?fields:{data:doc,...fields});
   update(w.data,fields.restore?w.assets:active.assets);notify("Preview updated. Save to apply.");
  });
 }
 function save(asProposal=false){
  void run(async()=>{
   const operation={op:"foundation.update",id:original.id||uid(),revision:original.revision,data:doc,assets:active.assets};
   const operations=asProposal?[{op:"proposal.save",id:uid(),name:proposal,operations:[operation]}]:[operation];
   await window.architect.call("project.edit",{projectId,requestId:uid(),operations});
   if(asProposal){setProposal("");notify("Proposal saved in Project intelligence. Live styles unchanged.");return;}
   const next=await ask<Workspace>(projectId,"workspace");
   setSaved(next);setDraft(next);notify("Saved · revision "+next.revision);
  });
 }
 function changeToken(name:string,value?:DesignToken){
  const tokens={...doc.tokens},redirects={...doc.redirects},overrides={...doc.overrides};
  if(value)tokens[name]=value;else{
   if(Object.values(tokens).some(t=>t.alias===name)){fail("Reassign references before removing "+name);return;}
   delete tokens[name];
   for(const [k,v] of Object.entries(redirects))if(v===name)delete redirects[k];
   for(const id of Object.keys(overrides)){overrides[id]={...overrides[id]};delete overrides[id][name];}
  }
  update({...doc,tokens,redirects,overrides});
 }
 function token(name:string){
  const t=doc.tokens[name];if(!t)return null;
  return <TokenEditor uses={uses[name]||0} key={name} name={name} token={t} theme={theme} target={target} draft={doc} values={values} expanded={section==="Variables"} set={v=>changeToken(name,v)} rename={to=>preview({rename:{from:name,to}})} remove={()=>changeToken(name)} except={v=>{
   const map={...doc.overrides[target]};if(v)map[name]=v;else delete map[name];
   const overrides={...doc.overrides};if(Object.keys(map).length)overrides[target]=map;else delete overrides[target];
   update({...doc,overrides});
  }}/>;
 }
 function notes(k:string){
  return <FieldLabel className="edit-label" key={k}>{title(k)}<FieldTextArea aria-label={title(k)} rows={k==="ai"?4:2} value={doc.direction[k]||""} onChange={e=>update({...doc,direction:{...doc.direction,[k]:e.target.value}})}/></FieldLabel>;
 }
 const variableNames=Object.keys(doc.tokens).filter(k=>section==="Variables"||doc.tokens[k].category===cat(section));
 const matches=(s:string)=>s.toLowerCase().includes(search.trim().toLowerCase());
 const shown=variableNames.filter(k=>matches([k,values[k],doc.tokens[k].category,doc.tokens[k].alias].join(" "))&&(layer==="All layers"||layer===doc.tokens[k].layer));
 const report=list.filter(row=>{
  if(!matches(JSON.stringify(row)))return false;
  if(section!=="Audit")return true;
  switch(inspection){
   case "Accessibility":return ["contrast","small-text","line-height","target-size"].includes(row.type||"");
   case "Duplicates":return row.type==="duplicate";
   case "Unreferenced":return row.type==="unreferenced";
   case "Hardcoded & unknown":return row.type==="hardcoded"||row.type==="unknown-variable";
   default:return true;
  }
 });
 const addCategory=section==="Variables"?"Other":cat(section);
 const add=<AccordionSection label="New variable"><Layout className="fd-actions">
  <FieldInput aria-label="Variable name" value={newName} placeholder="color.brand.primary" onChange={e=>setNewName(e.target.value)}/>
  <Button size="small" disabled={!valid(newName)||Object.hasOwn(values,newName)} onClick={()=>{
   changeToken(newName,{category:addCategory,layer:"Primitive",values:{Light:addCategory==="Color"?seed:"0"}});setNewName("");find(section==="Typography"?"":newName);filter("All layers");
  }}>Add</Button>
 </Layout></AccordionSection>;
 const searchBox=<FieldInput type="search" aria-label="Filter foundations" value={search} placeholder="Filter by name or value" onChange={e=>{find(e.target.value);more(40);}}/>;
 const editor=<Layout className="fd-editor task-relations" key={section}>
  <CollectionHeader label={section}/>
  {section==="Direction"&&<>
   <Layout className="fd-actions">{["Studio","Editorial","Compact"].map(preset=><Button size="small" key={preset} onClick={()=>preview({preset})}>{preset}</Button>)}</Layout>
   <Layout className="fd-fields">{directions.Direction.map(notes)}</Layout>
   <CollectionHeader label="Moodboard" addLabel="Add reference image" disabled={busy||draft.assets.length>=12} onAdd={()=>void run(async()=>{
    const r=await window.architect.importUiImage(projectId);
    if(r&&!active.assets.some(a=>a.hash===r.hash))update(doc,[...active.assets,{hash:r.hash,caption:"",markers:[]}]);
   })}/>
   {draft.assets.map((item,i)=><Layout className="fd-stack" key={item.hash}>
    <MoodImage projectId={projectId} item={item}/>
    <FieldInput aria-label={"Reference caption "+(i+1)} value={item.caption} onChange={e=>update(doc,active.assets.map(a=>a===item?{...a,caption:e.target.value}:a))}/>
    <Button size="small" onClick={()=>update(doc,active.assets.filter(a=>a!==item))}>Remove image</Button>
   </Layout>)}
  </>}
  {section==="Typography"&&<>
   {["font.body","font.secondary","font.code"].map(token)}
   <AccordionSection label="Local font files">
    <Layout className="fd-fields">
     <FieldLabel className="edit-label">Role<Choice label="Font role" options={["font.body","font.secondary","font.code"]} value={role} change={setRole}/></FieldLabel>
     <FieldLabel className="edit-label">Family<FieldInput aria-label="Local font family" placeholder="Family name" value={family} onChange={e=>setFamily(e.target.value)}/></FieldLabel>
     <FieldLabel className="edit-label">Weight<Choice label="Font weight" options={["100","200","300","400","500","600","700","800","900","100 900"]} value={weight} change={setWeight}/></FieldLabel>
     <DesignFile label="Import font" projectId={projectId} fontName={family} fontWeight={weight} accept=".woff2,.woff,.ttf,.otf" onFile={(_,name)=>{changeToken(role,{category:"Typography",layer:"Primitive",values:{Light:name}});setFamily(name);}} onError={fail}/>
    </Layout>
   </AccordionSection>
   <AccordionSection label="Generate type scale"><Layout className="fd-fields">
    <FieldLabel className="edit-label">Base size (px)<FieldInput type="number" value={base} onChange={e=>setBase(e.target.value)}/></FieldLabel>
    <FieldLabel className="edit-label">Ratio<FieldInput type="number" step=".05" value={ratio} onChange={e=>setRatio(e.target.value)}/></FieldLabel>
    <Button onClick={()=>preview({scale:{name:"type",kind:"type",base:Number(base),ratio:Number(ratio)}})}>Generate scale</Button>
   </Layout></AccordionSection>
   {["display","h1","h2","body","caption","code"].map(style=><AccordionSection key={style} label={title(style)+" · "+(values["type."+style+".size"]||"—")+" · "+(values["type."+style+".weight"]||"—")}>
    {["font","size","weight","line","tracking"].map(k=>token("type."+style+"."+k))}
   </AccordionSection>)}
  </>}
  {section==="Colors"&&<AccordionSection label="Generate palette · 50 – 950">
   <Layout className="fd-fields">
    <FieldInput aria-label="Palette name" value={scale} onChange={e=>setScale(e.target.value)}/>
    <Layout className="fd-actions"><DesignColor value={seed} label="Pick seed color" onChange={setSeed}/><FieldInput aria-label="Seed color" value={seed} onChange={e=>setSeed(e.target.value)}/></Layout>
    <Text as="small" className="muted">HEX, RGB, HSL or OKLCH</Text>
    <Button disabled={!valid(scale)} onClick={()=>preview({scale:{name:scale,color:seed}})}>Generate palette</Button>
   </Layout>
  </AccordionSection>}
  {categories.includes(cat(section))||section==="Variables"?<>
   {section!=="Typography"&&<Layout className="fd-actions">{searchBox}
    <Choice label="Variable layer filter" options={["All layers","Primitive","Semantic","Component"]} value={layer} change={filter}/>
   </Layout>}
   {add}
   {section==="Variables"&&list.length>0&&<AccordionSection label={"Existing Foundation records · "+list.length}>
    {list.map(v=><ListRow key={v.id} label={v.name||v.reference} detail={Object.hasOwn(values,v.name)?"Already defined":"Copy to draft"} disabled={!valid(v.name)||Object.hasOwn(values,v.name)} onClick={()=>changeToken(v.name,v.token)}/>)}
   </AccordionSection>}
   {(section==="Typography"?shown.filter(k=>!/^font\.(body|secondary|code)$|^type\.(display|h1|h2|body|caption|code)\./.test(k)):shown).map(token)}
  </>:null}
  {section!=="Direction"&&directions[section]?.map(notes)}

  {section==="Themes"&&<>
   <Text className="muted">New themes start from the selected theme. Edit their values in any section.</Text>
   <Layout className="fd-actions">
    <FieldInput aria-label="Theme name" placeholder="Theme name" value={newTheme} onChange={e=>setNewTheme(e.target.value)}/>
    <Button disabled={!valid(newTheme)||doc.themes.includes(newTheme)||doc.themes.length>=16} onClick={()=>{
     const tokens=Object.fromEntries(Object.entries(doc.tokens).map(([k,t])=>[k,t.values?{...t,values:{...t.values,[newTheme]:t.values[theme]??t.values.Light}}:t]));
     update({...doc,tokens,themes:[...doc.themes,newTheme]});setTheme(newTheme);setNewTheme("");
    }}>Create theme</Button>
   </Layout>
   {doc.themes.map(t=><ListRow label={t} selected={t===theme} key={t} onClick={()=>setTheme(t)}/>)}
   {!["Light","Dark"].includes(theme)&&<Button onClick={()=>{
    const tokens=structuredClone(doc.tokens);for(const t of Object.values(tokens))if(t.values)delete t.values[theme];
    update({...doc,tokens,themes:doc.themes.filter(n=>n!==theme)});
   }}>Remove {theme}</Button>}
  </>}
  {["Audit","Usage","Extract"].includes(section)&&<>
   <Layout className="fd-actions">{searchBox}
    {section==="Audit"&&<Choice label="Audit category" value={inspection} options={["All checks","Accessibility","Duplicates","Unreferenced","Hardcoded & unknown"]} change={s=>{setInspection(s);more(40);}}/>}
   </Layout>
   {partial&&<Text className="task-warning">Partial results. Some sources exceeded inspection limits.</Text>}
   <Text as="small" className="muted">{report.length} results · {section==="Extract"?"Indexed CSS custom properties":target?"Selected design":"Visible project records"}</Text>
   {section==="Extract"&&report.length>0&&<Button onClick={()=>preview({import:{format:"css",text:report.map(r=>"--"+r.name+":"+r.value+";").join("\n")}})}>Preview filtered variables</Button>}
   {report.slice(0,take).map((v,i)=><ListRow key={i} label={v.name+(v.background?" / "+v.background:"")}
    onClick={section!=="Extract"&&Object.hasOwn(doc.tokens,v.name)?()=>{navigate("Variables");find(v.name);}:undefined}
    detail={[v.type,v.ratio!=null?v.ratio+":1":"",v.passes==null?"":v.passes?"Pass":"Review",v.reason,v.reference,v.path,v.line?"Line "+v.line:"",v.value].filter(Boolean).join(" · ")}/>)}
   {report.length>take&&<Button onClick={()=>more(take+40)}>Load more</Button>}
  </>}
  {section==="Versions"&&<>
   <FieldInput aria-label="Proposal name" placeholder="Name this alternative" value={proposal} onChange={e=>setProposal(e.target.value)}/>
   <Button disabled={!dirty||!proposal.trim()} onClick={()=>save(true)}>Save as proposal</Button>
   {list.map(r=><ListRow key={r.revision} label={"Revision "+r.revision+" · "+r.updatedAt} detail={r.principles||"Load into draft"} onClick={()=>preview({restore:r.revision})}/>)}
   {!list.length&&<Text className="muted">Saved revisions appear here.</Text>}
  </>}
  {section==="Import & export"&&<>
   <CollectionHeader label="Import styles"/>
   <Button onClick={()=>navigate("Extract")}>Extract from repository</Button>
   <Choice label="File format" value={format} options={["json","css","dtcg","markdown"]} change={setFormat}/>
   {format!=="markdown"&&<>
    <DesignFile label="Choose file" accept=".json,.css,.tokens" onFile={(text,name)=>{setSource(text);setFormat(name.endsWith(".css")?"css":name.endsWith(".tokens")||text.includes('"$value"')?"dtcg":"json");}} onError={fail}/>
    <FieldTextArea aria-label="Style input" rows={6} placeholder="Paste variables here" value={source} onChange={e=>setSource(e.target.value)}/>
    <Button disabled={!source.trim()} onClick={()=>preview({import:{format,text:source}})}>Preview import</Button>
   </>}
   <CollectionHeader label="Export styles"/>
   <Text as="small" className="muted">{format==="json"?"All themes and design rules. Project packages include reference images.":"Selected theme and component exceptions."}</Text>
   <Button onClick={()=>void run(async()=>{
    const r=await ask<{items:Report[]}>(projectId,"export",{format,data:doc,theme,target});
    setOutput(r.items.map(v=>v.text).join(""));
   })}>{format==="markdown"?"Generate documentation":"Generate "+format.toUpperCase()}</Button>
   {output&&<>
    <FieldTextArea aria-label="Export preview" readOnly rows={8} value={output}/>
    <DesignDownload filename={"foundations."+(format==="markdown"?"md":format==="dtcg"?"tokens.json":format)} label="Download" text={output}/>
   </>}
  </>}
 </Layout>;
 return <MasterDetail label="Foundations" className="fd-page" railScope={workspaceIndexRailScope} indexLabel="Foundations index" detailLabel="Design settings"
  indexHeader={ctx=><><Text as="strong">Foundations</Text><Button presentation="icon" aria-label="Hide foundations index" onClick={ctx.toggleIndex}><Icon name="previous"/></Button></>}
  index={ctx=><Layout className="fd-nav">
   {sections.map(s=><ListRow key={s} label={s} selected={s===section||section==="Extract"&&s==="Import & export"} onClick={()=>{navigate(s);if(ctx.compact)ctx.showDetail();}}/>)}
  </Layout>}
  detailHeader={ctx=><>
   {!ctx.indexVisible&&<Button presentation="icon" aria-label="Show foundations index" onClick={ctx.showIndex}><Icon name="next"/></Button>}
   <Layout className="fd-bar">
    <Choice label="Active theme" value={theme} options={doc.themes} change={setTheme}/>
    {notice&&<Text as="small" className="muted">{notice}</Text>}
    <Layout className="fd-actions">
     {dirty&&<Button size="small" disabled={busy} onClick={()=>{if(!confirm){setConfirm(true);return;}update(original.data,original.assets);setTarget("");reload(n=>n+1);}}>{confirm?"Confirm discard":"Discard"}</Button>}
     {confirm&&<Button size="small" onClick={()=>setConfirm(false)}>Cancel</Button>}
     <Button variant="primary" size="small" disabled={busy||!dirty&&saved.active} onClick={()=>save()}>{saved.active?"Save":"Create system"}</Button>
    </Layout>
   </Layout>
  </>}>
  <Layout className="fd-main">
   {error&&<Text role="alert" className="task-warning">{error}</Text>}
   {status&&<Text role="status" className="muted">{status}</Text>}
   {dirty&&<Layout className="task-relations"><AccordionSection label={"Review changes"+(changes.length?" · "+changes.length+(changes.length===1?" variable":" variables"):"")}>
    <Layout className="fd-changes">
     {!same(data.direction,saved.data.direction)&&<Text>Style direction changed</Text>}
     {!same(data.themes,saved.data.themes)&&<Text>Themes changed</Text>}
     {!same(data.overrides,saved.data.overrides)&&<Text>Component exceptions changed</Text>}
     {!same(draft.assets,saved.assets)&&<Text>Reference images changed</Text>}
     <Button size="small" disabled={busy} onClick={()=>void run(async()=>{
      const v=await ask<{items:Report[];partial?:boolean}>(projectId,"impact",{data:doc,theme,target});
      setImpact(v.items.filter(i=>i.type!=="redirect"));if(v.partial)notify("Partial usage counts.");
     })}>Compare resolved values</Button>
     {impact&&<Text as="small">{impact.length} effective changes · {theme}</Text>}
     {impact?.map(i=><ListRow key={i.name} label={i.name} detail={(i.before||"—")+" → "+(i.after||"—")+" · "+i.type+" · "+i.uses+" references"}/>)}
     {!impact&&changes.map(k=><ListRow key={k} label={k} detail={doc.tokens[k]?original.data.tokens[k]?"Modified":"New":"Removed"}/>)}
    </Layout>
   </AccordionSection></Layout>}
   <SplitPane resizable initialPercent={52} label="Resize foundations preview" first={editor} second={<PreviewPanel section={section} projectId={projectId} draft={data} base={saved.data} theme={theme} targets={targets} target={target} choose={setTarget} fail={fail}/>}/>
  </Layout>
 </MasterDetail>;
}
