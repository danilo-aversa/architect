import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {MasterDetail,workspaceIndexRailScope} from "./MasterDetail.js";
import {Button} from "./Buttons.js";
import {AccordionSection,ListRow} from "./Collections.js";
import {ModalWindow} from "./Feedback.js";
import {FieldLabel,FieldInput,FieldTextArea,FieldSelect,FieldOption} from "./Structure.js";
import {PrototypeImage,WorkspaceEmpty} from "./Workspace.js";
import {Icon,type IconName} from "./Icon.js";

type Choice={id:string;name:string};
type Service={program:string;args:string[];id?:string;cwd?:string;port?:number;dependsOn?:string[];env?:Record<string,string>;image?:string;once?:boolean};
type Profile=Choice&{url?:string;services:Service[];instances?:string[];seed?:string;timeoutSeconds?:number;readyTimeoutSeconds?:number;cpuPercent?:number;memoryMB?:number;allowMcp?:boolean;payloads?:boolean;isolation?:string};
type Scenario=Choice&{steps:unknown[]};
type Report=Choice&{time:string;success:boolean;revision?:string;results?:unknown[]};
type ImageData={hex:string;mime:string;percent?:number;reference?:{mime:string;hex:string}};
type State={running:boolean;sessionId?:string;recording?:string;starting?:boolean;rootAvailable:boolean;profileId?:string;profiles:Profile[];proposals:Profile[];instances:string[];scenarios:Scenario[];reports:Report[];logs:{time:string;type:string;message:string;id?:string}[]};
type Links={tasks:Choice[];criteria:(Choice&{planId:string})[]};
type Api=<T=unknown>(op:string,args?:unknown)=>Promise<T>;
type Dialog={kind:"profile";profile:Profile;proposal?:boolean}|{kind:"remove";item:Choice;scenario:boolean}|{kind:"instance"}|{kind:"scenario";scenario:Scenario}|{kind:"report";report:Report;links:Links}|{kind:"capture";data:ImageData};
function reviewed(input:Profile):Profile{
 const {id,name,url,instances,seed,timeoutSeconds,readyTimeoutSeconds,cpuPercent,memoryMB,isolation}=input;
 return {id,name,url,instances,seed,timeoutSeconds,readyTimeoutSeconds,cpuPercent,memoryMB,isolation:isolation==="container"?"container":undefined,allowMcp:false,payloads:false,services:input.services.map(({program,args,id,cwd,port,dependsOn,env,image,once})=>({program,args,id,cwd,port,dependsOn,env,image,once}))};
}
type Run=(job:()=>Promise<void>)=>void;
const uid=()=>crypto.randomUUID();
const pretty=(value:unknown)=>JSON.stringify(value,(_,v)=>typeof v==="string"&&v.length>16384?v.substring(0,16384)+"…":v,2)?.slice(0,80000);
const csv=(text:string)=>text.split(",").map(x=>x.trim()).filter(Boolean);
const date=(value:string)=>new Date(value).toLocaleString();
function Tool({label,icon,onClick,pressed,disabled,primary}:{label:string;icon:IconName;onClick:()=>void;pressed?:boolean;disabled?:boolean;primary?:boolean}){
 return <Button aria-label={label} aria-pressed={pressed} presentation="icon" icon={icon} title={label} onClick={onClick} disabled={disabled} variant={primary?"primary":"secondary"}/>;
}
function Check({label,value,set}:{label:string;value?:boolean;set:(v:boolean)=>void}){
 return <FieldLabel className="arch-check"><FieldInput type="checkbox" checked={!!value} onChange={e=>set(e.target.checked)}/>{label}</FieldLabel>;
}
function Field({label,value,set,hint,numeric,lines}:{label:string;value?:string|number;set:(s:string)=>void;hint?:string;numeric?:boolean;lines?:number}){
 return <FieldLabel className="edit-label">{label}{lines?<FieldTextArea rows={lines} value={value??""} onChange={e=>set(e.target.value)} placeholder={hint} spellCheck={false}/>:<FieldInput type={numeric?"number":"text"} step={numeric?"any":undefined} value={value??""} onChange={e=>set(e.target.value)} placeholder={hint} spellCheck={false}/>}</FieldLabel>;
}
function Select({label,value,items,set,empty}:{label:string;value:string;items:Choice[];set:(s:string)=>void;empty?:string}){
 return <FieldSelect aria-label={label} value={value} onChange={e=>set(e.target.value)}>{empty&&<FieldOption value="">{empty}</FieldOption>}{items.map(i=><FieldOption key={i.id} value={i.id}>{i.name}</FieldOption>)}</FieldSelect>;
}
function LaunchSummary({profile:p}:{profile:Profile}){
 const limits=[p.timeoutSeconds&&p.timeoutSeconds+" s duration",p.readyTimeoutSeconds&&p.readyTimeoutSeconds+" s startup",p.memoryMB&&p.memoryMB+" MB memory",p.cpuPercent&&p.cpuPercent+"% CPU"].filter(Boolean);
 return <div className="rt-review rt-form">
  <strong>{p.name}</strong>
  <span>{[p.isolation==="container"?"Offline container":"Local project",p.url,...p.instances||[]].filter(Boolean).join(" · ")}</span>
  {p.services.map((s,i)=><div className="rt-service" key={i}>
   <strong>{[s.id||"Service "+(i+1),s.once?"Run once":s.port===0?"Automatic port":s.port?"Port "+s.port:"",s.dependsOn?.length?"After "+s.dependsOn.join(", "):"",s.image,s.cwd].filter(Boolean).join(" · ")}</strong>
   <code>{[s.program,...s.args||[]].map(arg=>JSON.stringify(arg)).join(" ")}</code>
   {Object.entries(s.env||{}).map(([key,value])=><code key={key}>{key}={JSON.stringify(value)}</code>)}
  </div>)}
  {p.seed&&<span>Seed directory · {p.seed}</span>}
  {!!limits.length&&<span>{limits.join(" · ")}</span>}
 </div>;
}
function ProfileForm({initial,save,disabled,proposal}:{initial:Profile;proposal?:boolean;save:(p:Profile)=>void;disabled:boolean}){
 const [p,update]=useState(initial),[instances,names]=useState(initial.instances?.join(", ")||""),[approved,approve]=useState(false);
 const [services,setServices]=useState(()=>initial.services.map(s=>({...s,arguments:s.args?.join("\n")||"",dependencies:s.dependsOn?.join(", ")||"",variables:Object.entries(s.env||{}).map(([k,v])=>k+"="+v).join("\n")})));
 const [issue,warn]=useState("");
 const patch=(fields:Partial<Profile>)=>{update({...p,...fields});approve(false)};
 function submit(){
  if(proposal){save(p);return}
  try{
   if(p.isolation==="container"&&(p.url||p.seed||services.some(s=>s.port!=null||!s.image)))throw Error("Offline containers require a local image per service. Clear the preview URL, host seed and ready ports.");
   const next=services.map(({arguments:args,dependencies,variables,...s})=>{
    const env=Object.fromEntries(variables.split("\n").filter(x=>x.trim()).map(x=>{
     const sep=x.indexOf("=");if(sep<1)throw Error("Enter environment values as NAME=value");return [x.slice(0,sep).trim(),x.slice(sep+1)];
    }));
    return {...s,port:s.port,cwd:s.cwd||undefined,image:s.image||undefined,args:args?args.split("\n"):[],env,dependsOn:csv(dependencies)};
   });
   save({...p,name:p.name.trim(),url:p.url||undefined,seed:p.seed||undefined,instances:csv(instances).length?csv(instances):undefined,services:next});
  }catch(e){warn(String(e))}
 }
 return <div className="rt-form">
  {proposal?<LaunchSummary profile={p}/>:<>
  <Field label="Profile name" value={p.name} set={name=>patch({name})}/>
  <div className="rt-fields">
   <Field label="Preview URL" hint="http://127.0.0.1:5173" value={p.url} set={url=>patch({url})}/>
   <Field label="Instances" hint="Host, Player" value={instances} set={v=>{names(v);approve(false)}}/>
  </div>
  <Check label="Offline container" value={p.isolation==="container"} set={v=>patch({isolation:v?"container":undefined})}/>
  {services.map((s,i)=>{
   const change=(v:Partial<typeof s>)=>{approve(false);setServices(services.map((item,k)=>k===i?{...item,...v}:item))};
   return <section className="rt-service" key={i}>
    <div className="rt-row"><strong>Service {i+1}</strong><Tool label={"Remove service "+(i+1)} icon="remove" disabled={services.length<=1} onClick={()=>{approve(false);setServices(services.filter((_,k)=>k!==i))}}/></div>
    <div className="rt-fields">
     <Field label="Service ID" value={s.id} set={id=>change({id})}/>
     <Field label="Program" value={s.program} set={program=>change({program})}/>
     <Field label="Working directory" value={s.cwd} hint="Project root" set={cwd=>change({cwd})}/>
     <Field label="Ready port (0 = automatic)" numeric value={s.port} set={v=>change({port:v?Number(v):undefined})}/>
     {p.isolation==="container"&&<Field label="Local image" value={s.image} hint="node:22" set={image=>change({image})}/>}
     <Field label="Depends on" hint="api, db" value={s.dependencies} set={dependencies=>change({dependencies})}/>
     <Check label="Run once" value={s.once} set={once=>change({once})}/>
    </div>
    <div className="rt-fields">
     <Field label="Arguments · one per line" lines={3} value={s.arguments} set={args=>change({arguments:args})}/>
     <Field label="Environment · no secrets" lines={3} value={s.variables} hint="MODE=test" set={variables=>change({variables})}/>
    </div>
   </section>
  })}
  <Button size="small" icon="add" disabled={services.length>=12} onClick={()=>{approve(false);setServices([...services,{id:"service"+(services.length+1),program:"node",args:[],arguments:"",dependencies:"",variables:""}])}}>Add service</Button>
  <AccordionSection label="Limits and data" icon="settings" defaultOpen={!!(p.seed||p.memoryMB||p.cpuPercent||p.timeoutSeconds||p.readyTimeoutSeconds)}>
   <div className="rt-fields">
    {([["timeoutSeconds","Duration (s)"],["readyTimeoutSeconds","Startup (s)"],["memoryMB","Memory (MB)"],["cpuPercent","CPU (%)"]] as const).map(([key,label])=><Field key={key} label={label} numeric value={p[key]} set={v=>patch({[key]:v?Number(v):undefined})}/>)}
    <Field label="Seed directory" value={p.seed} set={seed=>patch({seed})}/>
   </div>
  </AccordionSection>
  </>}
  <Check label="Include payload previews in diagnostics" value={p.payloads} set={payloads=>patch({payloads})}/>
  <Check label="Allow launch via authorized MCP connections" value={p.allowMcp} set={allowMcp=>patch({allowMcp})}/>
  <p className="rt-warning">{p.isolation==="container"?"Only run trusted local container images. Containers mount the repository read-only and have no network access.":"Host processes run project code with your account’s permissions. Review all commands and trust the repository before saving."}</p>
  <Check label="Approve this profile" value={approved} set={approve}/>
  {issue&&<p role="alert">{issue}</p>}
  <Button variant="primary" icon="save" disabled={disabled||!approved||!p.name.trim()||services.length<1||services.length>12} onClick={submit}>Save profile</Button>
 </div>;
}

// The native guest lives above the renderer. Detach it while an Architect
// dialog or menu is open and whenever this workspace becomes invisible.
function Guests({api,ids,selected,select,blocked,error}:{api:Api;ids:string[];selected:string;select:(id:string)=>void;blocked:boolean;error:(s:string)=>void}){
 const host=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  let frame=0,last="",lastTick=0;
  const hide=()=>{last="";void api("bounds",{rect:null}).catch(()=>{})};
  if(blocked){hide();return}
  const tick=(time=0)=>{
   if(time&&time-lastTick<40){frame=requestAnimationFrame(tick);return}
   lastTick=time;
   const hidden=document.hidden||Array.from(document.querySelectorAll("dialog[open],[aria-modal=true],[popover]:popover-open:not(.wb-icon-tooltip),[role=menu]")).some(el=>el.getClientRects().length);
   const tiles=hidden?[]:Array.from(host.current?.querySelectorAll<HTMLElement>("[data-guest]")||[]).flatMap(el=>{
    const r=el.getBoundingClientRect();
    const x=Math.ceil(r.x),y=Math.ceil(r.y),width=Math.floor(r.right)-x,height=Math.floor(r.bottom)-y;
    if(width<16||height<16||x<0||y<0||r.right>innerWidth+1||r.bottom>innerHeight+1||document.elementFromPoint(x+width/2,y+height/2)!==el)return [];
    return [{id:el.dataset.guest,rect:{x,y,width,height}}];
   });
   const stamp=JSON.stringify(tiles);
   if(last!==stamp){
    last=stamp;
    void api("bounds",tiles.length?{tiles}:{rect:null}).catch(e=>{if(last===stamp)error(String(e))});
   }
   frame=requestAnimationFrame(tick);
  };
  tick();
  document.addEventListener("visibilitychange",hide);
  return ()=>{last="";cancelAnimationFrame(frame);document.removeEventListener("visibilitychange",hide);hide()};
 },[blocked,ids.join("\n")]);
 return <div ref={host} className="rt-grid" data-count={ids.length}>{ids.map(id=><div key={id} className="rt-instance">
  {ids.length>1&&<Button size="small" variant="link" aria-pressed={selected===id} onClick={()=>select(id)}>{id}</Button>}
  <div data-guest={id} aria-label={id} role="region"/>
 </div>)}</div>;
}

type Step={type:string;id?:string;selector?:string;mocks?:{path:string;status?:number;body?:string}[];seed?:{local?:Record<string,string>;session?:Record<string,string>};[field:string]:unknown};
const diagnostics:Record<string,string>={metrics:"Performance",telemetry:"Telemetry",timeline:"Timeline",processes:"Processes",inspect:"Inspector",capture:"Screenshot",network:"Network",request:"API request",state:"State",storage:"Storage",accessibility:"Accessibility",profile:"CPU profiler",simulate:"Simulation",compare:"Compare design",foundations:"Foundations",navigate:"Navigate",reset:"Reset session",clearAuth:"Sign out"};
const stepNames:Record<string,string>={click:"Click",fill:"Fill",press:"Press key",scroll:"Scroll",wait:"Wait",assert:"Assert",reload:"Reload",...diagnostics};
const actions=Object.entries(stepNames).filter(([id])=>!["timeline","clearAuth"].includes(id)).map(([id,name])=>({id,name}));
const choices=(...items:string[])=>items.map(id=>({id,name:id}));
const scopes=[{id:"auto",name:"Auto"},{id:"viewport",name:"Full viewport"},{id:"component",name:"Component"}];
const methods=choices("GET","HEAD","POST","PUT","PATCH","DELETE");
const sizes=[["width","Width"],["height","Height"],["dpi","DPI scale"],["cpu","CPU slowdown"],["latency","Latency (ms)"],["loss","Loss (%)"],["downloadKbps","Down (kbps)"],["uploadKbps","Up (kbps)"]];

// Structured request bodies can contain nested objects or arrays. Keys are
// edited by index so typing a new key does not remount its input.
function ValueFields({label,value,set,stringsOnly=false}:{label:string;value:unknown;set:(v:unknown)=>void;stringsOnly?:boolean}){
 const kind=Array.isArray(value)?"List":value===null?"Null":({string:"Text",boolean:"Boolean",number:"Number"} as Record<string,string>)[typeof value]||"Object";
 const entries=Object.entries(value&&typeof value==="object"?value:{});
 const write=(pairs:[string,unknown][])=>set(kind==="List"?pairs.map(([,v])=>v):Object.fromEntries(pairs));
 let next="",i=0;while(entries.some(([key])=>key===next))next="field"+(++i);
 return <div className="rt-form">
  <div className="rt-row"><strong>{label}</strong>
   {!stringsOnly&&<Select label={label+" type"} value={value===undefined?"":kind} items={choices("Object","List","Text","Boolean","Number","Null")} empty="None" set={v=>set(({Object:{},List:[],Text:"",Boolean:false,Number:0,Null:null} as Record<string,unknown>)[v])}/>}
   {(stringsOnly||value!==undefined)&&(kind==="List"||kind==="Object")&&<Tool icon="add" label={"Add "+label+" field"} onClick={()=>write([...entries,[next,""]])}/>}
  </div>
  {kind==="Text"&&<Field label={label+" value"} value={String(value)} set={set}/>}
  {kind==="Boolean"&&<Check label="True" value={!!value} set={set}/>}
  {kind==="Number"&&<Field numeric label={label+" value"} value={Number(value)} set={v=>set(Number(v))}/>}
  {entries.map(([key,item],i)=>{
   const replace=(k:string,v:unknown)=>write(entries.map((pair,j)=>i===j?[k,v]:pair));
   return <div className="rt-service" key={i}>
    <div className="rt-row">
     {kind==="List"?<strong>Item {i+1}</strong>:<Field label="Key" value={key} set={k=>{if(!entries.some(([a])=>a===k))replace(k,item)}}/>}
     {stringsOnly&&<Field label="Value" value={String(item)} set={v=>replace(key,v)}/>}
     <Tool icon="remove" label={"Remove "+label+" field "+(i+1)} onClick={()=>write(entries.filter((_,j)=>j!==i))}/>
    </div>
    {!stringsOnly&&<ValueFields label="Value" value={item} set={v=>replace(key,v)}/>}
   </div>
  })}
 </div>;
}
function StepFields({step,change,designs=[]}:{step:Step;change:(fields:Partial<Step>)=>void;designs?:Choice[]}){
 const {type,mocks,seed,selector}=step;
 const field=(key:string,label:string,numeric=false,hint?:string)=><Field key={key} label={label} numeric={numeric} hint={hint} value={String(step[key]??"")} set={v=>change({[key]:numeric?(v===""?undefined:Number(v)):v|| (key==="value"?"":undefined)})}/>;
 const list=(key:string,label:string,items:Choice[],fallback="",empty?:string)=><FieldLabel className="edit-label">{label}<Select label={label} items={items} value={String(step[key]??fallback)} empty={empty} set={v=>change({[key]:v||undefined,...(key==="method"&&["GET","HEAD"].includes(v)?{body:undefined}:{})})}/></FieldLabel>;
 const interacts=["click","fill","press","assert","wait"].includes(type);
 return <>
  <div className="rt-fields">
   {(interacts||["capture","inspect","compare","foundations"].includes(type))&&field("selector","CSS selector",false,type==="capture"||type==="compare"?"Full viewport":"body")}
   {type==="fill"&&field("value","Value")}
   {type==="press"&&field("key","Key",false,"Enter")}
   {["assert","wait","request"].includes(type)&&field("text","Expected text")}
   {(interacts||type==="profile")&&field("ms",type==="profile"?"Duration (ms)":"Timeout (ms)",true)}
   {(type==="scroll"||(!selector&&(interacts||type==="inspect")))&&<>{field("x","X (px)",true)}{field("y","Y (px)",true)}</>}
   {(type==="request"||type==="navigate")&&field("url","Project URL")}
   {type==="request"&&<>{list("method","HTTP method",methods,"GET")}{field("status","Expected status",true)}</>}
   {type==="accessibility"&&field("maxIssues","Maximum issues",true)}
   {type==="metrics"&&field("minFps","Minimum FPS",true)}
   {type==="network"&&field("limit","Request limit",true)}
   {type==="simulate"&&<>
    {list("theme","Theme",choices("system","dark","light"),"","Unchanged")}
    {field("locale","Locale",false,"en-US")}
    {sizes.slice(0,4).map(([key,label])=>field(key,label,true))}
    <FieldLabel className="edit-label">Connection<Select label="Connection" items={[{id:"true",name:"Offline"},{id:"false",name:"Online"}]} value={String(step.offline??"")} empty="Unchanged" set={v=>change({offline:v?v==="true":undefined})}/></FieldLabel>
    {sizes.slice(4).map(([key,label])=>field(key,label,true))}
   </>}
   {(type==="compare"||type==="foundations")&&<>
    {list("designId","Reference design",step.designId&&!designs.some(d=>d.id===step.designId)?[{id:String(step.designId),name:String(step.designId)},...designs]:designs,"",type==="compare"?"Choose design":"Project")}
    {type==="foundations"?field("theme","Theme",false,"Light"):list("theme","Theme",choices("light","dark"),"light")}
   </>}
   {type==="foundations"&&field("componentId","Library component ID")}
   {type==="compare"&&<>
    {list("mode","Mode",choices("diff","overlay"),"diff")}
    {selector&&list("referenceScope","Reference size",scopes,"auto")}
    {field("screen","Screen")}{field("viewport","Viewport",false,"1320x850")}
    {field("threshold","Pixel threshold",true)}{field("maxPercent","Maximum change (%)",true)}
    {step.mode==="overlay"&&field("opacity","Opacity (0–1)",true)}
   </>}
  </div>
  {type==="simulate"&&<>
   <div className="rt-row"><strong>API responses</strong>
    <Select label="API responses" items={choices("Unchanged","Clear","Replace")} value={mocks?.length?"Replace":mocks?"Clear":"Unchanged"} set={v=>change({mocks:v==="Replace"?[{path:"/",status:503}]:v==="Clear"?[]:undefined})}/>
    <Tool icon="add" label="Add response" disabled={(mocks?.length||0)>=30} onClick={()=>change({mocks:[...mocks||[],{path:"/",status:503}]})}/>
   </div>
   {mocks?.map((rule,i)=>{
    const edit=(patch:Partial<typeof rule>)=>change({mocks:mocks.map((m,j)=>i===j?{...m,...patch}:m)});
    return <div key={i} className="rt-service">
     <div className="rt-row">
      <Field label="Path" value={rule.path} set={path=>edit({path})}/>
      <Field label="Status" numeric value={rule.status} set={v=>edit({status:v?Number(v):undefined})}/>
      <Tool label={"Remove response "+(i+1)} icon="remove" onClick={()=>change({mocks:mocks.filter((_,j)=>i!==j)})}/>
     </div>
     <Field label="Response body" lines={2} value={rule.body} set={body=>edit({body})}/>
    </div>;
   })}
  </>}
  {type==="request"&&!["GET","HEAD"].includes(String(step.method||"GET"))&&<ValueFields label="Request body" value={step.body} set={body=>change({body})}/>}
  {type==="foundations"&&<ValueFields stringsOnly label="Expected tokens" value={step.expected} set={expected=>change({expected})}/>}
  {type==="reset"&&(["local","session"] as const).map(key=><ValueFields key={key} stringsOnly label={key+" storage"} value={seed?.[key]} set={v=>change({seed:{...seed,[key]:v}})}/>)}
 </>;
}
function Simulation({apply,disabled}:{apply:(options:Record<string,unknown>)=>void;disabled:boolean}){
 const [step,set]=useState<Step>({type:"simulate"});
 return <div className="rt-form">
  <StepFields step={step} change={fields=>set({...step,...fields})}/>
  <div className="rt-row"><Button size="small" disabled={disabled} onClick={()=>{set({type:"simulate"});apply({offline:false,theme:"system",cpu:1,loss:0,latency:0,downloadKbps:0,uploadKbps:0,width:1280,height:720,dpi:1,locale:navigator.language,mocks:[]})}}>Reset</Button><Button size="small" variant="primary" disabled={disabled} onClick={()=>apply(step)}>Apply</Button></div>
 </div>;
}
function Inspector({api,id,disabled,error,onClose,show,onOpenLibrary}:{onOpenLibrary?:(id:string)=>void;api:Api;id:string;disabled:boolean;error:(s:string)=>void;onClose:()=>void;show:(data:ImageData)=>void}){
 const [tool,choose]=useState(id?"metrics":"processes"),[selector,point]=useState(""),[url,setUrl]=useState(""),[designs,list]=useState<Choice[]>([]),[designId,design]=useState(""),[opacity,setOpacity]=useState("0.5"),[mode,view]=useState("diff"),[threshold,setThreshold]=useState("16");
 const [data,read]=useState<unknown>(),[loading,wait]=useState(false);
 const [theme,setTheme]=useState("light"),[scope,setScope]=useState("auto");
 const [request,setRequest]=useState<Step>({type:"request"}),[reset,setReset]=useState<Step>({type:"reset"}),[expected,setExpected]=useState<unknown>();
 const [source,setSource]=useState<{path:string;line?:number;excerpt:string;startLine:number}>();
 const inspection=tool==="inspect"?data as {component?:{id?:string;name?:string};source?:{path:string;line?:number}}|undefined:undefined;
 const componentId=inspection?.component?.id;
 async function openSource(){
  const n=++ticket.current;
  wait(true);error("");
  try{
   const next=await api<typeof source>("source",{id,selector:selector||"body"});
   if(n===ticket.current)setSource(next);
  }catch(e){if(n===ticket.current)error(String(e))}
  finally{if(n===ticket.current)wait(false)}
 }
 const ticket=useRef(0);
 async function execute(options:Record<string,unknown>={}){
  const n=++ticket.current;
  wait(true);error("");
  try{
   const values:Record<string,unknown>={id,...options};
   if(tool==="request")Object.assign(values,request);
   if(tool==="compare")Object.assign(values,{designId,theme,mode,opacity:Number(opacity),threshold:Number(threshold),referenceScope:scope});
   if(["inspect","foundations","compare","capture"].includes(tool))values.selector=selector||undefined;
   if(tool==="foundations")Object.assign(values,{theme,expected});
   if(tool==="network")values.payloads=true;
   if(tool==="navigate")values.url=url;
   if(tool==="reset")values.seed=reset.seed;
   setSource(undefined);
   const res=tool==="compare"&&mode==="pair"?{...await api<ImageData>("capture",{id,selector:values.selector}),reference:await api<ImageData>("reference",values)}:await api(tool,values);
   if(ticket.current!==n)return;
   if(tool==="capture"||tool==="compare")show(res as ImageData);
   else read(res);
  }catch(e){if(ticket.current===n)error(String(e))}
  finally{if(ticket.current===n)wait(false)}
 }
 useEffect(()=>{
  read(undefined);setSource(undefined);wait(false);
  if(tool==="compare")void api<Choice[]>("designs").then(items=>{list(items);design(items[0]?.id||"")}).catch(e=>error(String(e)));
  else if(!["simulate","navigate","reset","profile","request","capture","clearAuth"].includes(tool))void execute();
  return ()=>{ticket.current++};
 },[tool,id]);
 const items=Object.entries(diagnostics).filter(([k])=>id||k==="timeline"||k==="processes"||k==="request").map(([id,name])=>({id,name}));
 return <aside className="rt-inspector" aria-label="Runtime inspector">
  <div className="rt-row"><Select label="Diagnostic tool" value={tool} items={items} set={choose}/><Tool label="Close inspector" icon="close" onClick={onClose}/></div>
  {["compare","foundations"].includes(tool)&&<Select label="Reference theme" value={theme} items={[{id:"light",name:"Light"},{id:"dark",name:"Dark"}]} set={setTheme}/>}
  {tool==="compare"&&<>
   <Select label="Reference design" items={designs} value={designId} set={design} empty={designs.length?undefined:"No designs"}/>
   <Select label="Comparison mode" items={[{id:"diff",name:"Pixel difference"},{id:"overlay",name:"Overlay"},{id:"pair",name:"Side by side"}]} set={view} value={mode}/>
   {mode==="overlay"&&<Field label="Opacity (0–1)" value={opacity} set={setOpacity} numeric/>}
   {mode==="diff"&&<Field label="Pixel threshold" value={threshold} set={setThreshold} numeric/>}
  </>}
  {tool==="request"&&<StepFields step={request} change={patch=>setRequest({...request,...patch})}/>}
  {tool==="reset"&&<StepFields step={reset} change={patch=>setReset({...reset,...patch})}/>}
  {tool==="foundations"&&<ValueFields stringsOnly label="Expected tokens" value={expected} set={setExpected}/>}
  {tool==="navigate"&&<Field label="Project URL" value={url} set={setUrl}/>}
  {["inspect","foundations","compare","capture"].includes(tool)&&<Field label="CSS selector" value={selector} set={v=>{point(v);read(undefined);setSource(undefined);ticket.current++;wait(false)}} hint={tool==="compare"||tool==="capture"?"Full viewport":"body"}/>}
  {tool==="compare"&&selector&&<FieldLabel className="edit-label">Reference size<Select label="Reference size" items={scopes} set={setScope} value={scope}/></FieldLabel>}
  <div hidden={tool!=="simulate"}><Simulation disabled={loading||disabled} apply={execute}/></div>
  {tool!=="simulate"&&<Button size="small" icon={tool==="compare"?"view":"refresh"} loading={loading} disabled={disabled||tool==="compare"&&!designId} onClick={()=>void execute()}>
   {({clearAuth:"Sign out",capture:"Capture screenshot",compare:"Compare design",profile:"Start profiling",reset:"Reset session",navigate:"Navigate",request:"Send request"} as Record<string,string>)[tool]||"Refresh"}
  </Button>}
  {inspection&&<>
   {componentId&&onOpenLibrary&&<Button size="small" icon="studio" onClick={()=>onOpenLibrary(componentId)}>Open in Library</Button>}
   {inspection.source?.path&&<Button size="small" icon="view" disabled={loading||disabled} onClick={()=>void openSource()}>View source</Button>}
   {source&&<section><strong>{source.path}{source.line?":"+source.line:""}</strong><pre className="rt-result" tabIndex={0}>{source.excerpt.split("\n").map((line,i)=><div key={i} data-active={source.startLine+i===source.line}>{source.startLine+i}  {line}</div>)}</pre></section>}
   <Button size="small" onClick={()=>choose("compare")}>Compare design</Button>
  </>}
  {!!data&&<pre className="rt-result" tabIndex={0}>{pretty(data)}</pre>}
 </aside>;
}
function ScenarioForm({api,initial,disabled,save}:{api:Api;initial:Scenario;disabled:boolean;save:(scenario:Scenario)=>void}){
 const [name,setName]=useState(initial.name),[steps,write]=useState(initial.steps as Step[]),[index,select]=useState(0),[type,choose]=useState("click");
 const [designs,list]=useState<Choice[]>([]),rail=useRef<HTMLDivElement>(null),editor=useRef<HTMLDivElement>(null);
 const step=steps[index],full=steps.length>=150;
 useEffect(()=>{void api<Choice[]>("designs").then(list).catch(()=>{})},[]);
 useLayoutEffect(()=>{
  rail.current?.children[index]?.scrollIntoView({block:"nearest"});
  editor.current?.scrollTo(0,0);
 },[index]);
 function insert(item:Step){
  const next=steps.slice(),at=Math.min(index+1,steps.length);
  next.splice(at,0,item);write(next);select(at);
 }
 function move(offset:number){
  const next=steps.slice(),at=index+offset;
  next.splice(index,1);next.splice(at,0,step);write(next);select(at);
 }
 function change(patch:Partial<Step>){write(steps.map((s,i)=>i===index?{...s,...patch}:s))}
 return <div className="rt-form rt-scenario">
  <Field label="Scenario name" value={name} set={setName}/>
  <div className="rt-row">
   <Select label="New step" items={actions} set={choose} value={type}/>
   <Button icon="add" disabled={full} onClick={()=>insert({type,...(type==="wait"?{ms:500}:type==="fill"?{value:""}:{})})}>Add step</Button>
  </div>
  {step&&<div className="rt-steps">
   <div ref={rail} className="rt-step-list" role="group" aria-label="Scenario steps">
    {steps.map((s,i)=>{
     const summary=s.selector||s.url||s.key||s.text||s.mocks?.[0]?.path||(s.ms!=null?s.ms+" ms":"");
     return <div className="rt-item" key={i}><ListRow label={(i+1)+". "+(stepNames[s.type]||s.type)} detail={summary?String(summary):undefined} selected={i===index} onClick={()=>select(i)}/></div>;
    })}
   </div>
   <div className="rt-form rt-step-editor" ref={editor}>
    <div className="rt-row">
     <strong>Step {index+1} of {steps.length}</strong>
     <Tool icon="up" label="Move step up" disabled={!index} onClick={()=>move(-1)}/>
     <Tool icon="down" label="Move step down" disabled={index===steps.length-1} onClick={()=>move(1)}/>
     <Tool icon="copy" label="Duplicate step" disabled={full} onClick={()=>insert(structuredClone(step))}/>
     <Tool icon="remove" label="Remove step" onClick={()=>{write(steps.filter((_,i)=>i!==index));select(Math.max(0,Math.min(index,steps.length-2)))}}/>
    </div>
    <div className="rt-fields">
     <FieldLabel className="edit-label">Action<Select label="Action" items={actions} value={step.type} set={type=>write(steps.map((s,i)=>i===index?{id:s.id,type}:s))}/></FieldLabel>
     <Field label="Instance" value={step.id} hint="Active instance" set={id=>change({id:id||undefined})}/>
    </div>
    <StepFields step={step} change={change} designs={designs}/>
   </div>
  </div>}
  <Button disabled={disabled||!name.trim()||!steps.length||steps.length>150} icon="save" variant="primary" onClick={()=>save({...initial,name:name.trim(),steps})}>Save scenario</Button>
 </div>;
}
function Evidence({report,links,disabled,submit,preview}:{report:Report;links:Links;disabled:boolean;submit:(v:unknown)=>void;preview:(id:string)=>void}){
 const [workId,work]=useState(""),[criterionId,criterion]=useState("");
 const shots=new Set<string>();
 JSON.stringify(report.results,(k,v)=>{if(k==="screenshotId"&&typeof v==="string")shots.add(v);return v});
 return <div className="rt-form">
  <strong>{report.success?"Passed":"Failed"} · {date(report.time)}</strong>
  {report.revision&&<code>{report.revision}</code>}
  {[...shots].map((id,i)=><Button key={id} size="small" icon="view" onClick={()=>preview(id)}>Screenshot {i+1}</Button>)}
  <AccordionSection label="Step results" defaultOpen><pre className="rt-result">{pretty(report.results)}</pre></AccordionSection>
  <div className="rt-fields"><Select label="Linked task" value={workId} items={links.tasks} set={work} empty="No task"/>
  <Select label="Plan criterion" value={criterionId} items={links.criteria} set={criterion} empty="No criterion"/></div>
  <p className="rt-warning">Saving publishes the report summary and results to shared Knowledge.</p>
  <Button variant="primary" icon="save" disabled={disabled} onClick={()=>submit({reportId:report.id,workId:workId||undefined,criterionId:criterionId||undefined,planId:links.criteria.find(x=>x.id===criterionId)?.planId})}>Save evidence</Button>
 </div>;
}
function RuntimeDialog({dialog,close,run,api,disabled,error,setProfile,setInstance,notify}:{dialog:Dialog;close:()=>void;run:Run;api:Api;disabled:boolean;error:string;setProfile:(v:string)=>void;setInstance:(id:string)=>void;notify:(s:string)=>void}){
 const [instance,label]=useState(""),[url,setUrl]=useState("");
 const [image,show]=useState<ImageData>();
 let title:string,body:ReactNode;
 function submit(action:string,args:unknown,done?:()=>void){run(async()=>{await api(action,args);done?.();close()})}
 switch(dialog.kind){
  case "profile":
   title=dialog.proposal?"Review launch profile":"Edit launch profile";
   body=<ProfileForm proposal={dialog.proposal} initial={dialog.profile} disabled={disabled} save={profile=>submit("save",{profile},()=>setProfile(profile.id))}/>;break;
  case "instance":
   title="Add instance";
   body=<div className="rt-form"><Field label="Instance ID" value={instance} set={label}/><Field label="Preview URL" hint="Use profile URL" value={url} set={setUrl}/>
    <Button variant="primary" disabled={disabled||!instance.trim()} onClick={()=>submit("add",{id:instance.trim(),url:url||undefined},()=>setInstance(instance.trim()))}>Add instance</Button>
   </div>;break;
  case "remove":
   title=dialog.scenario?"Remove scenario":"Remove profile";
   body=<div className="rt-form"><p>Remove {dialog.item.name} from this project?</p><Button variant="danger" disabled={disabled} onClick={()=>submit(dialog.scenario?"removeScenario":"remove",dialog.scenario?{scenarioId:dialog.item.id}:{id:dialog.item.id})}>Remove</Button></div>;break;
  case "scenario":
   title="Scenario";
   body=<ScenarioForm api={api} initial={dialog.scenario} disabled={disabled} save={scenario=>submit("saveScenario",{scenario})}/>;break;
  case "report":
   title=dialog.report.name;
   body=image?<><Button icon="previous" onClick={()=>show(undefined)}>Back to report</Button><PrototypeImage alt="Recorded screenshot" hex={image.hex} mime={image.mime}/></>:<Evidence report={dialog.report} links={dialog.links} disabled={disabled} preview={screenshotId=>run(async()=>show(await api<ImageData>("screenshot",{screenshotId})))} submit={args=>submit("evidence",args,()=>notify("Evidence saved in Knowledge"))}/>;break;
  case "capture":
   title=dialog.data.percent!=null?"Comparison · "+Number(dialog.data.percent).toFixed(2)+"% changed":"Screenshot";
   body=dialog.data.reference?<div className="rt-pair"><PrototypeImage alt="Design" hex={dialog.data.reference.hex} mime={dialog.data.reference.mime}/><PrototypeImage alt="Runtime" hex={dialog.data.hex} mime={dialog.data.mime}/></div>:<PrototypeImage alt={title} hex={dialog.data.hex} mime={dialog.data.mime}/>;break;
 }
 return <ModalWindow open title={title} size={["capture","report","profile","scenario"].includes(dialog.kind)?"large":"medium"} className="rt-dialog" closeDisabled={disabled} onClose={close}>
  {body}{error&&<p role="alert" className="rt-error">{error}</p>}
 </ModalWindow>;
}

function Console({logs,close}:{logs:State["logs"];close:()=>void}){
 const [filter,search]=useState("");
 const visible=logs.filter(l=>(l.type+" "+l.id+" "+l.message).toLowerCase().includes(filter.toLowerCase())).slice(-200);
 const scroller=useRef<HTMLDivElement>(null),pinned=useRef(true);
 useLayoutEffect(()=>{const el=scroller.current;if(el&&pinned.current)el.scrollTop=el.scrollHeight},[logs,filter]);
 return <section className="rt-console" aria-label="Runtime console">
  <div className="rt-row"><strong>Console</strong><FieldInput aria-label="Filter logs" value={filter} onChange={e=>search(e.target.value)} placeholder="Filter events"/><Tool label="Hide console" icon="close" onClick={close}/></div>
  <div className="rt-events" role="log" aria-live="off" tabIndex={0} ref={scroller} onScroll={e=>{const el=e.currentTarget;pinned.current=el.scrollTop+el.clientHeight>el.scrollHeight-16}}>
   {visible.map((row,i)=><div key={i} data-type={row.type}><time>{new Date(row.time).toLocaleTimeString()}</time><b>{row.id||row.type}</b><span>{row.message}</span></div>)}
  </div>
 </section>;
}
export function LabRuntime({projectId,onDirty,onOpenLibrary}:{onOpenLibrary?:(id:string)=>void;projectId:string;onDirty:(value:boolean)=>void}){
 const api:Api=(op,args={})=>window.architect.runtime(projectId,op,args);
 const [state,save]=useState<State>(),[error,fail]=useState(""),[notice,notify]=useState(""),[pending,setPending]=useState(false);
 const [dialog,open]=useState<Dialog>(),[profileId,setProfile]=useState(""),[instance,select]=useState("");
 const [tiled,tile]=useState(false),[consoleOpen,logs]=useState(false),[inspecting,inspect]=useState(false),[recording,record]=useState("");
 const [page,show]=useState("profiles"),stamp=useRef(0),working=useRef(false);
 const running=state?.running,profiles=state?.profiles||[],active=profiles.find(p=>p.id===state?.profileId);
 const selected=profiles.find(p=>p.id===profileId)||active||profiles[0],instances=state?.instances||[],id=instances.includes(instance)?instance:instances[0]||"";
 async function refresh(){
  const n=++stamp.current;
  const next=await api<State>("status");
  if(n!==stamp.current)return;
  save(next);
  if(!working.current||!next.running)record(next.recording||"");
 }
 useEffect(()=>{
  let alive=true,timer:number;
  async function poll(){
   try{await refresh()}catch(e){if(alive)fail(String(e))}
   if(alive)timer=window.setTimeout(poll,1600);
  }
  void poll();
  return ()=>{alive=false;stamp.current++;clearTimeout(timer)};
 },[projectId]);
 useEffect(()=>{
  onDirty(dialog?.kind==="profile"||dialog?.kind==="scenario");
  return ()=>onDirty(false);
 },[dialog?.kind]);
 const run:Run=job=>{
  if(working.current)return;
  working.current=true;setPending(true);fail("");notify("");
  void job().then(refresh).catch(e=>fail(String(e))).finally(()=>{working.current=false;setPending(false)});
 };
 function close(){open(undefined);fail("")}
 function edit(profile:Profile){open({kind:"profile",profile})}
 function control(action:string,args:unknown={}){run(async()=>{await api(action,args)})}
 async function results(report:Report){
  const links=await api<Links>("links").catch(()=>({tasks:[],criteria:[]}));
  open({kind:"report",report,links});
 }
 function start(){
  if(!selected)return;
  if(!selected.url)logs(true);
  control("start",{profileId:selected.id});
 }
 function stop(){
  void api("stop").then(refresh).catch(e=>fail(String(e)));
 }
 function toggleRecord(){run(async()=>{
  const result=await api<{steps:unknown[]}>("record",{id:recording||id,enabled:!recording});
  if(recording){open({kind:"scenario",scenario:{id:uid(),name:"Recording · "+recording,steps:result.steps}});show("scenarios");record("")}
  else record(id);
 })}
 const menu=[{id:"profiles",name:"Profiles"},{id:"scenarios",name:"Scenarios"},{id:"reports",name:"Reports"}];
 const approve=(state?.proposals||[]).length;
 return <>
  <MasterDetail label="Runtime" className="lab-runtime" railScope={workspaceIndexRailScope} indexLabel="Runtime index" detailLabel="Runtime session"
   indexHeader={ctx=><><strong>Runtime</strong>
    {page==="scenarios"&&<Tool label="New scenario" icon="add" disabled={pending} onClick={()=>open({kind:"scenario",scenario:{id:uid(),name:"",steps:[]}})}/>}
    <Tool label="Hide runtime index" icon="panelClose" onClick={ctx.toggleIndex}/>
   </>}
   index={ctx=><div className="rt-rail">
    <Select label="Runtime section" items={menu} value={page} set={show}/>
    {page==="profiles"&&<>
     {!!approve&&<AccordionSection label={"Proposals · "+approve} icon="ai" defaultOpen>{state?.proposals.map(p=><div className="rt-item" key={p.id}><ListRow icon="view" label={p.name} onClick={()=>open({kind:"profile",proposal:true,profile:reviewed(p)})}/><Tool label="Reject proposal" icon="close" disabled={pending} onClick={()=>control("remove",{id:p.id})}/></div>)}</AccordionSection>}
     {profiles.map(p=><div key={p.id} className="rt-item">
      <ListRow icon={active?.id===p.id?"success":"studio"} selected={selected?.id===p.id} label={p.name} detail={p.allowMcp?"Desktop + MCP":"Desktop"} onClick={()=>{setProfile(p.id);ctx.showDetail()}}/>
      {p.id===selected?.id&&<><Tool label="Edit profile" icon="edit" disabled={pending||active?.id===p.id} onClick={()=>edit(p)}/><Tool label="Remove profile" icon="remove" disabled={pending||active?.id===p.id} onClick={()=>open({kind:"remove",item:p,scenario:false})}/></>}
     </div>)}
    </>}
    {page==="scenarios"&&<>
     {state?.scenarios.map(s=><div key={s.id} className="rt-item">
      <ListRow label={s.name} detail={s.steps.length+" steps"} onClick={()=>open({kind:"scenario",scenario:s})}/>
      <Tool label="Run scenario" icon="play" disabled={pending||!running||!!recording} onClick={()=>run(async()=>{ctx.showDetail();await results(await api<Report>("replay",{scenarioId:s.id,id:id||undefined}))})}/>
      <Tool label="Remove scenario" icon="remove" disabled={pending} onClick={()=>open({kind:"remove",item:s,scenario:true})}/>
     </div>)}
     {!state?.scenarios.length&&<p>No saved scenarios</p>}
    </>}
    {page==="reports"&&<>
     {state?.reports.map(r=><ListRow key={r.id} icon={r.success?"success":"error"} label={r.name} detail={date(r.time)} onClick={()=>run(async()=>results(await api<Report>("report",{reportId:r.id})))}/>)}
     {!state?.reports.length&&<p>No reports yet</p>}
    </>}
   </div>}
   detailHeader={ctx=><>
    {!ctx.indexVisible&&<Tool label="Show runtime index" icon="panelOpen" onClick={ctx.showIndex}/>}
    <strong>{state?.starting?"Starting…":active?.name||"Session"}</strong>
    {running?<><Tool label="Restart runtime" icon="refresh" disabled={pending||state?.starting} onClick={()=>control("restart",{profileId:state?.profileId})}/><Tool label="Stop runtime" icon="stop" onClick={stop}/></>:
     <Tool label="Start runtime" icon="play" disabled={!selected||pending||!state?.rootAvailable} primary onClick={start}/>}
    <Tool label={consoleOpen?"Close console":"Show console"} icon="studio" pressed={consoleOpen} onClick={()=>logs(!consoleOpen)}/>
    <Tool label={inspecting?"Hide inspector":"Open inspector"} icon={inspecting?"outlineClose":"outlineOpen"} pressed={inspecting} disabled={!running||state?.starting} onClick={()=>inspect(!inspecting)}/>
   </>}>
    <div className="rt-body">
     {(error||notice||pending)&&!dialog&&<div className="rt-row rt-notice" role={error?"alert":"status"}>
      {pending&&<Icon name="busy" busy/>}<span>{error||notice||"Working…"}</span>
      {!pending&&<Tool label="Dismiss" icon="close" onClick={()=>{fail("");notify("")}}/>}
     </div>}
     {running&&!state?.starting&&<div className="rt-row rt-tools">
      {id&&<Select label="Active instance" items={instances.map(id=>({id,name:id}))} set={select} value={id}/>}
      {instances.length>1&&<Tool label="Tile instances" icon="office" pressed={tiled} onClick={()=>tile(!tiled)}/>}
      <Tool label="Add instance" icon="add" disabled={pending||instances.length>=8||state?.starting} onClick={()=>open({kind:"instance"})}/>
      {!!id&&<>
       <Tool label="Close instance" icon="close" disabled={pending||recording===id} onClick={()=>control("close",{id})}/>
       <Tool label="Reload instance" icon="refresh" disabled={pending} onClick={()=>control("reload",{id})}/>
       <Tool label="Capture screenshot" icon="view" disabled={pending} onClick={()=>run(async()=>open({kind:"capture",data:await api<ImageData>("capture",{id})}))}/>
       <Tool label={recording?"Stop recording":"Record scenario"} icon={recording?"stop":"clock"} pressed={!!recording} disabled={pending} onClick={toggleRecord}/>
       {!!recording&&<strong>Recording · {recording}</strong>}
      </>}
     </div>}
     <div className="rt-main">
      {state?.starting?<WorkspaceEmpty icon="busy" message="Starting services" loading/>:running&&id?<Guests key={state?.sessionId} api={api} ids={tiled?instances:[id]} selected={id} select={select} blocked={!!dialog} error={fail}/>:
       <div className="rt-idle">{running?<WorkspaceEmpty icon="success" message="Services running" description="Inspect processes and console events."/>:
        !state?<WorkspaceEmpty icon="lab" message={error?"Runtime unavailable":"Loading profiles"} loading={!error}/>:
        !state.rootAvailable?<WorkspaceEmpty icon="folder" message="Connect a project repository to run software"/>:
        !selected?<WorkspaceEmpty icon="studio" message={approve?"Review a launch proposal":"No launch profile"} description={approve?"Check the commands before approving a profile.":"Ask your AI assistant to propose a profile or import one in Settings."}/>:
        <section className="rt-summary">
         <h2>{selected.name}</h2><p>{selected.isolation==="container"?"Offline container":"Local project"}{selected.url?" · "+selected.url:""}</p>
         <AccordionSection label="Launch commands" icon="studio">{selected.services.map((s,i)=><div className="rt-command" key={i}><strong>{s.id||"Service "+(i+1)}</strong><code>{[s.program,...(s.args||[])].join(" ")}</code></div>)}</AccordionSection>
         {!!selected.instances?.length&&<p>{selected.instances.join(" · ")}</p>}
        </section>}</div>}
      {inspecting&&running&&!state?.starting&&<Inspector onOpenLibrary={onOpenLibrary} key={state?.sessionId+":"+id} api={api} id={id} disabled={pending} error={fail} onClose={()=>inspect(false)} show={data=>open({kind:"capture",data})}/>}
     </div>
     {consoleOpen&&<Console logs={state?.logs||[]} close={()=>logs(false)}/>}
    </div>
  </MasterDetail>
  {dialog&&<RuntimeDialog key={dialog.kind} dialog={dialog} close={close} api={api} run={run} disabled={pending} error={error} setProfile={setProfile} setInstance={select} notify={notify}/>}
 </>;
}
