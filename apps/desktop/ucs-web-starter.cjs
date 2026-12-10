"use strict";
// Fixed, framework-independent web starter. The same HTML is used for preview
// and exported production code. No user-authored code or HTML is executed.
const {randomUUID,createHash}=require("node:crypto");
const {validateManifest,validateComposition,validateScenario,validateInteraction,validateFrame}=require("./external-preview.cjs");
const libraryId="web.starter",key=k=>libraryId+"."+k;
const prop=(name,type,value,options)=>({name,type,required:true,default:value,...(options?{options}:{})});
const str=(n,v)=>prop(n,"string",v),num=(n,v)=>prop(n,"number",v),bool=(n,v)=>prop(n,"boolean",v),choice=(n,v,options)=>prop(n,"enum",v,options);
const body=[{name:"body",min:0,max:200,accepts:[]}],activate=[{name:"activate",payload:"none"}];
const definitions=[
 ["stack","Stack",[choice("direction","column",["column","row"]),choice("align","stretch",["stretch","start","center","end"]),choice("justify","start",["start","center","end","space-between"]),num("gap",16),num("padding",24),bool("fill",true),choice("surface","plain",["plain","raised","muted"])],body,[]],
 ["card","Card",[str("title","Section"),num("padding",20),num("gap",12),choice("surface","raised",["plain","raised","muted"])],body,[]],
 ["heading","Heading",[str("text","New screen"),choice("level","h1",["h1","h2","h3"])],[],[]],
 ["text","Text",[str("text","Content"),choice("tone","normal",["normal","muted","accent"])],[],[]],
 ["button","Button",[str("label","Continue"),choice("variant","primary",["primary","secondary","outline","danger"]),bool("disabled",false),bool("toggle",false),bool("pressed",false)],[],activate],
 ["input","Text input",[str("label","Name"),str("value",""),str("placeholder","Enter text"),bool("disabled",false)],[],[{name:"change",payload:"string"}]],
 ["counter","Counter",[str("label","Count"),num("initial",0),bool("disabled",false)],[],activate],
 ["badge","Badge",[str("text","Active"),choice("tone","neutral",["neutral","success","warning","danger"])],[],[]],
 ["divider","Divider",[],[],[]],
 ["spacer","Spacer",[num("size",16)],[],[]]
];
const css=":root{color-scheme:light;--bg:#f4f6f9;--surface:#fff;--muted:#e7edf4;--text:#20293b;--sub:#607189;--line:#cbd5e1;--accent:#245ac4;--on:#fff;--danger:#b52f45;--success:#176b4d;--warning:#8b5a11;font:15px/1.5 system-ui,sans-serif}:root[data-theme=dark]{color-scheme:dark;--bg:#141923;--surface:#202838;--muted:#293548;--text:#edf2fa;--sub:#a7b6c8;--line:#42536a;--accent:#8caeff;--on:#111c38;--danger:#ff8f9e;--success:#8de1b8;--warning:#ffd180}*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:var(--bg);color:var(--text)}#root{min-height:100vh;display:flex;flex-direction:column}.ucs-stack,.ucs-card{display:flex;min-width:0;flex-direction:column}.ucs-fill{flex:1;align-self:stretch}.ucs-card{border:1px solid var(--line);border-radius:14px}.ucs-card-title{font-size:17px;font-weight:650;margin:0}.ucs-stack[data-surface=raised],.ucs-card[data-surface=raised]{background:var(--surface)}.ucs-stack[data-surface=muted],.ucs-card[data-surface=muted]{background:var(--muted)}h1,h2,h3,p{margin:0;overflow-wrap:anywhere}h1{font-size:32px;line-height:1.2}h2{font-size:22px;line-height:1.3}h3{font-size:17px}p[data-tone=muted]{color:var(--sub)}p[data-tone=accent]{color:var(--accent)}button,input{font:inherit;border:1px solid var(--line);border-radius:8px;min-height:40px;padding:8px 14px}button{cursor:pointer;background:var(--surface);color:var(--text);font-weight:600;align-self:flex-start}button[data-variant=primary]{background:var(--accent);border-color:var(--accent);color:var(--on)}button[data-variant=outline]{background:transparent}button[data-variant=danger]{background:var(--danger);color:var(--on);border-color:var(--danger)}button[aria-pressed=true]{outline:3px solid var(--accent);outline-offset:2px}button:disabled,input:disabled{opacity:.5;cursor:default}input{width:100%;min-width:0;color:var(--text);background:var(--surface)}label{display:flex;flex-direction:column;gap:6px;min-width:0;font-weight:600}.ucs-badge{align-self:flex-start;border-radius:20px;padding:3px 12px;background:var(--muted);font-size:13px;font-weight:600}.ucs-badge[data-tone=success]{color:var(--success)}.ucs-badge[data-tone=warning]{color:var(--warning)}.ucs-badge[data-tone=danger]{color:var(--danger)}hr{border:0;border-top:1px solid var(--line);width:100%;margin:0}.ucs-spacer{flex-shrink:0}";
function mountWeb(composition,scenario){
 document.documentElement.dataset.theme=scenario.theme;
 const byId=new Map(composition.nodes.map(n=>[n.id,n])),elements=new Map();
 function size(n){return Math.max(0,Math.min(256,Number(n)||0))+"px";}
 function create(tag,text){const el=document.createElement(tag);if(text!==undefined)el.textContent=String(text);return el;}
 function emit(el,event,value){el.dispatchEvent(new CustomEvent("ucs:"+event,{bubbles:true,detail:{nodeId:el.dataset.externalNode,value}}));}
 function render(id){
  const n=byId.get(id),p=n.props,k=n.componentKey.slice("web.starter.".length);let el;
  switch(k){
   case "stack":case "card":{
    el=create(k==="card"?"section":"div");el.className="ucs-"+k;el.dataset.surface=p.surface;el.style.gap=size(p.gap);el.style.padding=size(p.padding);
    if(k==="stack"){el.style.flexDirection=p.direction;el.style.alignItems=p.align==="start"?"flex-start":p.align==="end"?"flex-end":p.align;el.style.justifyContent=p.justify==="start"?"flex-start":p.justify==="end"?"flex-end":p.justify;if(p.fill)el.classList.add("ucs-fill");}
    else if(p.title) {const title=create("h2",p.title);title.className="ucs-card-title";el.append(title);}
    for(const child of n.slots.body)el.append(render(child));break;
   }
   case "heading":el=create(p.level,p.text);break;
   case "text":el=create("p",p.text);el.dataset.tone=p.tone;break;
   case "button":el=create("button",p.label);el.type="button";el.disabled=p.disabled;el.dataset.variant=p.variant;if(p.toggle)el.setAttribute("aria-pressed",String(p.pressed));el.addEventListener("click",()=>{if(p.toggle)el.setAttribute("aria-pressed",String(el.getAttribute("aria-pressed")!=="true"));emit(el,"activate");});break;
   case "input":{el=create("label",p.label);const field=create("input");field.type="text";field.value=p.value;field.placeholder=p.placeholder;field.disabled=p.disabled;field.addEventListener("change",()=>emit(el,"change",field.value));el.append(field);break;}
   case "counter":{let count=p.initial;el=create("button",p.label+": "+count);el.type="button";el.dataset.variant="primary";el.disabled=p.disabled;el.addEventListener("click",()=>{count++;el.textContent=p.label+": "+count;emit(el,"activate",count);});break;}
   case "badge":el=create("span",p.text);el.className="ucs-badge";el.dataset.tone=p.tone;break;
   case "divider":el=create("hr");break;
   case "spacer":el=create("div");el.className="ucs-spacer";el.style.minHeight=size(p.size);el.style.minWidth=size(p.size);break;
   default:throw Error("Unknown web starter component");
  }
  el.dataset.externalNode=id;elements.set(id,el);return el;
 }
 document.getElementById("root").replaceChildren(render(composition.rootId));
 window.ucsProject={interact(action){const el=elements.get(action.nodeId);if(!el)throw Error("Unknown node");if(action.event==="activate"){el.click();return;}if(action.event==="change"){const input=el.querySelector("input");if(input&&!input.disabled){input.value=action.value;input.dispatchEvent(new Event("change",{bubbles:true}));}return;}throw Error("Unsupported event");}};
}
const digest=source=>createHash("sha256").update(source).digest("hex");
const revision=digest(JSON.stringify(definitions)+css+mountWeb.toString().replace(/\r\n?/g,"\n"));
function manifest(projectId){return validateManifest({format:"architect-project-library-v1",projectId,libraryId,revision,components:definitions.map(([name,label,props,slots,events])=>({key:key(name),revision,label,props,slots,events}))},projectId);}
function literal(value){return JSON.stringify(value).replace(/</g,"\\u003c").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029");}
function standaloneHtml(projectId,raw,rawScenario){
 const m=manifest(projectId),composition=validateComposition(m,raw),scenario=validateScenario(rawScenario);
 const script=("("+mountWeb.toString()+")("+literal(composition)+","+literal(scenario)+");").replace(/\r\n?/g,"\n");
 const hash=createHash("sha256").update(script).digest("base64");
 const source=Buffer.from(JSON.stringify({composition,scenario}),"utf8").toString("base64");
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'sha256-'+hash+'\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>Project screen</title><style>'+css+'</style></head><body><main id="root"></main><script>'+script+'</script><!-- UCS-SOURCE-V1:'+source+' --></body></html>';
}
function importStandaloneHtml(projectId,html){
 if(typeof html!=="string"||Buffer.byteLength(html,"utf8")>4*1024*1024)throw Error("Invalid or oversized web source");
 const matches=[...html.matchAll(/<!-- UCS-SOURCE-V1:([A-Za-z0-9+/]+={0,2}) -->/g)];
 if(matches.length!==1)throw Error("This HTML page does not contain a supported canonical web source");
 const source=Buffer.from(matches[0][1],"base64");if(source.toString("base64")!==matches[0][1])throw Error("Invalid embedded source");
 const raw=JSON.parse(source.toString("utf8")),m=manifest(projectId),composition=validateComposition(m,raw.composition),scenario=validateScenario(raw.scenario);
 if(standaloneHtml(projectId,composition,scenario)!==html.replace(/\r\n?/g,"\n"))throw Error("HTML implementation differs from its canonical source; manual code changes require a project adapter");
 return {composition,scenario};
}
const settle=async w=>w.webContents.executeJavaScript("document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))");
class StarterPreviewClient{
 constructor(){this.current=null;this.epoch=0;this.windows=new Set();this.states=new Map();this.queue=Promise.resolve();}
 connect(projectId){this.disconnect();this.current=manifest(projectId);return structuredClone(this.current);}
 status(projectId){return this.current?.projectId===projectId?structuredClone(this.current):null;}
 disconnect(){this.epoch++;this.current=null;for(const w of this.windows)if(!w.isDestroyed())w.destroy();this.windows.clear();this.states.clear();}
 require(projectId){if(this.current?.projectId!==projectId)throw Error("Web starter not connected");return this.current;}
 async enqueue(fn){const next=this.queue.then(fn,fn);this.queue=next.catch(()=>{});return next;}
 async render(projectId,raw,rawScenario){
  const m=this.require(projectId),composition=validateComposition(m,raw),scenario=validateScenario(rawScenario),epoch=this.epoch;
  return this.enqueue(async()=>{
   if(epoch!==this.epoch)throw Error("Project changed");
   const {BrowserWindow,session}=require("electron"),partition=session.fromPartition("architect-ucs-web-starter",{cache:false});partition.setPermissionRequestHandler((_w,_p,cb)=>cb(false));partition.setPermissionCheckHandler(()=>false);
   const html=standaloneHtml(projectId,composition,scenario),url="data:text/html;charset=utf-8,"+encodeURIComponent(html);if(url.length>1900000)throw Error("Web starter preview is too large");
   const w=new BrowserWindow({show:false,frame:false,useContentSize:true,width:scenario.width,height:scenario.height,paintWhenInitiallyHidden:true,webPreferences:{session:partition,nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false,offscreen:{deviceScaleFactor:1}}});
   this.windows.add(w);w.webContents.on("console-message",(_event,details)=>{if(details?.level==="error")console.error("UCS_WEB_STARTER_RENDERER",details.message);});w.webContents.setWindowOpenHandler(()=>({action:"deny"}));w.webContents.on("will-navigate",e=>e.preventDefault());w.webContents.on("will-attach-webview",e=>e.preventDefault());
   try{
    await w.loadURL(url);if(epoch!==this.epoch)throw Error("Project changed");if(!await w.webContents.executeJavaScript("!!window.ucsProject && !!document.querySelector(\'[data-external-node]\')"))throw Error("Web starter failed to mount the component tree");
    const dbg=w.webContents.debugger;dbg.attach("1.3");await dbg.sendCommand("Emulation.setDeviceMetricsOverride",{width:scenario.width,height:scenario.height,deviceScaleFactor:1,mobile:false,screenWidth:scenario.width,screenHeight:scenario.height});
    const id=randomUUID(),state={window:w,composition,scenario};
    const frame=await this.capture(m,state,id);if(epoch!==this.epoch)throw Error("Project changed");
    this.states.set(id,state);while(this.states.size>6){const first=this.states.keys().next().value,old=this.states.get(first);this.states.delete(first);this.windows.delete(old.window);if(!old.window.isDestroyed())old.window.destroy();}
    return frame;
   }catch(e){this.windows.delete(w);if(!w.isDestroyed())w.destroy();throw e;}
  });
 }
 async capture(m,state,id){
  const w=state.window;await settle(w);
  const geometry=await w.webContents.executeJavaScript("Array.from(document.querySelectorAll('[data-external-node]')).map(el=>{const r=el.getBoundingClientRect(),x=Math.max(0,r.left),y=Math.max(0,r.top);return {id:el.dataset.externalNode,x,y,width:Math.min(innerWidth,r.right)-x,height:Math.min(innerHeight,r.bottom)-y}}).filter(g=>g.width>0&&g.height>0)");
  const shot=await w.webContents.debugger.sendCommand("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip:{x:0,y:0,width:state.scenario.width,height:state.scenario.height,scale:1}});
  return validateFrame({format:"architect-project-preview-v1",projectId:m.projectId,libraryId:m.libraryId,libraryRevision:m.revision,sessionId:id,width:state.scenario.width,height:state.scenario.height,pngBase64:shot.data,geometry},m,state.composition,state.scenario,id);
 }
 async interact(projectId,id,raw){
  const m=this.require(projectId),epoch=this.epoch;return this.enqueue(async()=>{if(epoch!==this.epoch)throw Error("Project changed");const state=this.states.get(id);if(!state)throw Error("Preview session unavailable");const action=validateInteraction(m,state.composition,raw);await state.window.webContents.executeJavaScript("window.ucsProject.interact("+literal(action)+")");const frame=await this.capture(m,state,id);if(epoch!==this.epoch)throw Error("Project changed");return frame;});
 }
}
module.exports={StarterPreviewClient,manifest,standaloneHtml,importStandaloneHtml};
