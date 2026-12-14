// Bounded, anchor-based interaction recipes for isolated executable Lab guests.
// No caller-provided selector, script, path, host command or network request.
const {createHash}=require("node:crypto");
const actions=new Set(["click","fill","press","assertVisible","assertText","hover","doubleClick","scroll","waitFor"]);
const keys=new Set(["Tab","Shift+Tab","Enter","Escape","ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Home","End","PageUp","PageDown"," "]);
const limits=Object.freeze({steps:24,text:512,parameters:12,timeoutMs:45000});
function previewContract(scope){
 const enabled=!!scope.lab&&scope.architectureShared;
 let build={commit:null,build:null};
 try{build=require("../../build/lab-build.json");}catch{}
 const {analyzeDom}=require("./ux-dom.cjs");
 return {version:2,status:enabled?"enabled":!scope.lab?"lab-disabled":"architecture-disabled",
  application:{version:require("../../package.json").version,...build},
  analyzer:createHash("sha256").update(analyzeDom.toString()).digest("hex"),
  operations:["status","capture","inspect","journey"],steps:[...actions],keys:[...keys],limits,
  features:["parameters","steps","element","scenarios","scenario","discover","routeDiscovery","checkpoints","animated","recorder","userSharedCapture","implementationDiff"]};
}
const bounded=(v,max)=>typeof v==="string"&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
function target(value){
 if(!value||!bounded(value.anchor,160)||value.instance!=null&&!bounded(value.instance,160))throw Error("Choose a stable prototype element anchor");
 return {anchor:value.anchor,...(value.instance!=null?{instance:value.instance}:{})};
}
function previewOptions(a){
 const parameters=a.parameters??{};
 if(typeof parameters!=="object"||Array.isArray(parameters)||Object.keys(parameters).length>limits.parameters)throw Error("Invalid preview parameters");
 const entries=Object.entries(parameters).sort(([a],[b])=>a.localeCompare(b));
 if(entries.some(([k,v])=>!(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(k))||!bounded(v,160)))throw Error("Invalid preview parameter");
 const supplied=a.steps??[];
 if(!Array.isArray(supplied)||supplied.length>limits.steps)throw Error("At most 24 interaction steps are supported");
 const steps=supplied.map(s=>{
  if(!s||!actions.has(s.action))throw Error("Unknown prototype interaction");
  if(s.action==="press"){if(!keys.has(s.key))throw Error("Unsupported prototype key");return {action:s.action,key:s.key};}
  const t=target(s),step={action:s.action,...t};
  if(s.action==="waitFor"){
   if(!["visible","hidden","enabled","expanded","selected","focused","text"].includes(s.condition))throw Error("Unknown wait condition");
   step.condition=s.condition;
   step.timeoutMs=s.timeoutMs??1500;
   if(!Number.isInteger(step.timeoutMs)||step.timeoutMs<50||step.timeoutMs>5000)throw Error("Invalid wait timeout");
  }
  if(s.action==="scroll"&&s.deltaY!=null){
   if(!Number.isInteger(s.deltaY)||!s.deltaY||Math.abs(s.deltaY)>4000)throw Error("Invalid scroll distance");
   step.deltaY=s.deltaY;
  }
  if(["fill","assertText"].includes(s.action)||step.condition==="text"){
   if(typeof s.text!=="string"||s.text.length>limits.text||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s.text)||s.action!=="fill"&&!s.text)throw Error("Invalid prototype text");
   step.text=s.text;
  }
  return step;
 });
 const inspect=a.element==null?null:target(a.element);
 const state=entries.length||steps.length?createHash("sha256").update(JSON.stringify({parameters:entries,steps})).digest("hex").slice(0,20):null;
 const checkpoints=a.checkpoints??[];
 if(!Array.isArray(checkpoints)||checkpoints.length>3||checkpoints.some(n=>!Number.isInteger(n)||n<1||n>steps.length))throw Error("Choose up to three valid step checkpoints");
 const discover=a.discover==null?null:{offset:a.discover.offset??0,limit:a.discover.limit??12};
 if(a.discover?.routes!=null&&typeof a.discover.routes!=="boolean")throw Error("Invalid route discovery flag");
 if(a.discover?.routes)discover.routes=true;
 if(discover&&(!Number.isInteger(discover.offset)||discover.offset<0||!Number.isInteger(discover.limit)||discover.limit<1||discover.limit>40))throw Error("Invalid element page");
 return {parameters:entries,steps,inspect,state,discover,checkpoints};
}
// Observe the mounted screen, never infer it from the launch profile alone.
// Only bounded source-owned markers, visible workspace labels and safe local
// route fields leave the guest. Arbitrary state, query values and URLs do not.
function observeScreen({entry="document"}={}){
 const safe=value=>typeof value==="string"&&value.length>0&&value.length<=160&&/^[A-Za-z0-9._/~-]+$/.test(value)&&!/\b(?:token|secret|password|api[-_]?key)\b/i.test(value);
 const visible=e=>{
  if(e.closest("[hidden],[inert],[aria-hidden=true],[data-architect-sensitive]")||!e.checkVisibility({opacityProperty:true,visibilityProperty:true}))return false;
  const r=e.getBoundingClientRect();
  return Math.min(innerWidth,r.right)>Math.max(0,r.left)&&Math.min(innerHeight,r.bottom)>Math.max(0,r.top);
 };
 const select=(selector,key)=>{
  const candidates=[...document.querySelectorAll(selector)].slice(0,128).filter(visible).map(key).filter(safe);
  const keys=[...new Set(candidates)];return keys.length===1?keys[0]:null;
 };
 const marker=select("[data-architect-screen]",e=>e.getAttribute("data-architect-screen"));
 const workspace=select(".ar-workspace-page[aria-label]",e=>(e.getAttribute("aria-label")||"").trim().toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""));
 const relative=location.pathname.replace(/^\/.architect\/r\/[^/]+\//,"").replace(/^\//,"");
 const path=safe(relative)?relative:safe(entry)?entry:"document";
 const routeFields=[];
 for(const [k,v] of new URLSearchParams(location.search)){
  if(["page","tab","section","view","lang","topic"].includes(k)&&safe(v)&&v.length<=80)routeFields.push([k,v]);
 }
 routeFields.sort(([a],[b])=>a.localeCompare(b));
 const query=routeFields.length?"?"+new URLSearchParams(routeFields).toString():"";
 const hash=location.hash.length<=121&&/^#\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(location.hash)&&safe(location.hash.slice(1))?location.hash:"";
 const route=path+query+hash;
 if(marker)return {screen:marker,source:"marker",route};
 if(workspace)return {screen:workspace,source:"workspace",route};
 return {screen:route,source:query||hash||path!==entry?"route":"document"};
}

// Serialized into the isolated world. No DOM handles, form values or caller selectors escape.
function inspectTarget({anchor,instance,scroll=false,page,brief=false,focusCheck=false}){
 const clean=(value,n=160)=>String(value??"").replace(/\s+/g," ").trim().slice(0,n);
 const secret=e=>!!e&&!!(e.matches('input[type=password],input[type=file],[data-architect-sensitive]')||e.closest("[data-architect-sensitive]")||
  /password|one-time-code|credit-card|cc-|secret|token|api[-_ ]?key/i.test([e.autocomplete,e.name,e.id,e.getAttribute("aria-label")].join(" ")));
 if(focusCheck){
  const active=document.activeElement;
  return {safe:!secret(active),editable:!!active?.matches('textarea,input,[contenteditable=true]'),
   focused:!!active&&active!==document.body&&(!anchor||active.getAttribute("data-architect-id")===anchor&&
    (instance==null||active.closest("[data-architect-instance]")?.getAttribute("data-architect-instance")===instance))};
 }
 const rect=r=>({x:r.x,y:r.y,width:r.width,height:r.height});
 const id=e=>e.getAttribute("data-architect-id"),key=e=>e.closest("[data-architect-instance]")?.getAttribute("data-architect-instance")??undefined;
 const role=e=>clean(e.getAttribute("role")||({button:"button",a:e.hasAttribute("href")?"link":null,textarea:"textbox",select:"combobox",summary:"button",img:"img",input:({checkbox:"checkbox",radio:"radio",search:"searchbox",button:"button",submit:"button",range:"slider"})[e.type]||"textbox"})[e.localName]||(/^h[1-6]$/.test(e.localName)?"heading":null),48)||null;
 const safeText=e=>!e||secret(e)||e.matches("textarea,input,select")||e.querySelector("[data-architect-sensitive],textarea,input[type=password]")?"":e.innerText;
 const label=e=>secret(e)?"":clean(e.getAttribute("aria-label")||e.getAttribute("aria-labelledby")?.split(/\s+/).slice(0,6).map(k=>safeText(document.getElementById(k))).join(" ")||safeText(e.labels?.[0])||e.getAttribute("alt")||e.getAttribute("title")||safeText(e));
 const summary=e=>({tag:e.localName,role:role(e),anchor:clean(id(e))||null,instance:key(e)?clean(key(e)):undefined});
 const candidates=document.querySelectorAll("[data-architect-id]");
 const describe=(e,compact=false)=>{
  const sensitive=secret(e);
  if(scroll&&!compact&&!sensitive)e.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
  const r=e.getBoundingClientRect(),s=getComputedStyle(e);
  let left=Math.max(0,r.left),right=Math.min(innerWidth,r.right),top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
  let rendered=e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&r.width>0&&r.height>0;
  const ancestors=[];
  for(let n=e.parentElement;n;n=n.parentElement){
   const cs=getComputedStyle(n),box=n.getBoundingClientRect();
   if(cs.overflowX!=="visible"){left=Math.max(left,box.left+n.clientLeft);right=Math.min(right,box.left+n.clientLeft+n.clientWidth);}
   if(cs.overflowY!=="visible"){top=Math.max(top,box.top+n.clientTop);bottom=Math.min(bottom,box.top+n.clientTop+n.clientHeight);}
   if(!compact&&!brief&&ancestors.length<5)ancestors.push({...summary(n),className:clean(n.getAttribute("class"),100),rect:rect(box)});
  }
  const visible=rendered&&right>left&&bottom>top;
  let x=(left+right)/2,y=(top+bottom)/2;
  const hit=visible?document.elementFromPoint(x,y):null;
  const receives=!!hit&&e.contains(hit);
  const disabled=e.matches(":disabled")||!!e.closest('[inert],[aria-disabled="true"]');
  const editable=!sensitive&&!disabled&&!e.readOnly&&(e.matches('textarea,input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],input[type=tel]')||e.isContentEditable);
  const common={...summary(e),name:label(e),visible,disabled,actions:sensitive?[]:["assertVisible","assertText","waitFor","scroll",...(!disabled?["click","doubleClick","hover",...(editable?["fill"]:[])]:[])]};
  if(compact)return common;
  const data={...common,status:"found",label:common.name,rendered,sensitive,hit:receives&&!secret(hit),editable,point:{x,y},rect:rect(r),
   text:clean(safeText(e),512),
   focused:document.activeElement===e,focusable:e.tabIndex>=0&&!disabled&&rendered,expanded:e.getAttribute("aria-expanded")==="true"||e.open===true,
   selected:e.getAttribute("aria-selected")==="true"||e.selected===true||e.checked===true};
  if(brief)return data;
  const fields="display position flexDirection alignItems justifyContent gridTemplateColumns boxSizing color backgroundColor fontFamily fontSize fontWeight lineHeight letterSpacing padding margin border borderWidth borderRadius gap width height overflow overflowX overflowY boxShadow transform opacity zIndex".split(" ");
  const styles=Object.fromEntries(fields.map(k=>[k,clean(s[k],200)]));
  const pseudo={};
  for(const name of ["::before","::after"]){
   const p=getComputedStyle(e,name);
   if(!["none","normal"].includes(p.content))pseudo[name]={display:p.display,color:p.color,backgroundColor:p.backgroundColor,width:p.width,height:p.height};
  }
  const tokens={};
  for(const k of ["--wb-accent","--wb-text","--wb-surface","--wb-border","--wb-muted","--ar-motion","--wb-radius","--wb-font-size"]){
   const v=clean(s.getPropertyValue(k),96);if(v&&!/url\(/i.test(v))tokens[k]=v;
  }
  return {...data,hovered:e.matches(":hover"),documentRect:{...rect(r),x:r.x+scrollX,y:r.y+scrollY},
   clipped:rendered&&(right-left<r.width-.5||bottom-top<r.height-.5),occluded:visible&&!receives,occluder:hit&&!receives?summary(hit):undefined,
   bounds:{clientWidth:e.clientWidth,clientHeight:e.clientHeight,scrollWidth:e.scrollWidth,scrollHeight:e.scrollHeight,scrollLeft:e.scrollLeft,scrollTop:e.scrollTop},
   styles,tokens,pseudo,styleOrigin:{values:"computed",declaration:"unknown",inheritance:"unknown"},ancestors,children:Array.from(e.children).slice(0,5).map(summary)};
 };
 if(page){
  const items=[];
  for(let i=page.offset;i<Math.min(candidates.length,page.offset+page.limit);i++){
   const e=candidates[i],item=describe(e,true);
   const targetable=id(e).length<=160&&(key(e)?.length??0)<=160&&!!item.anchor&&!item.disabled;
   items.push({...item,actions:targetable?item.actions:["assertVisible","waitFor"]});
  }
  return {items,total:candidates.length,offset:page.offset,nextOffset:page.offset+items.length<candidates.length?page.offset+items.length:null};
 }
 const matches=[...candidates].filter(e=>id(e)===anchor&&(instance==null||key(e)===instance));
 if(matches.length===1)return describe(matches[0]);
 // Same semantic instance may exist in an intentionally hidden page.
 // Only prefer a uniquely rendered copy; distinct instances remain ambiguous.
 const rendered=e=>!e.closest("[hidden],[inert],[aria-hidden=true]")&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&e.getClientRects().length>0;
 if(matches.length>1&&new Set(matches.map(key)).size===1){
  const active=matches.filter(rendered);if(active.length===1)return describe(active[0]);
 }
 const alternatives=[];
 const same=[...candidates].filter(e=>id(e)===anchor);
 const pool=same.length?same:[...candidates].slice(0,1024).filter(e=>e.matches('button,[role="tab"],[role="menuitem"],a[href]'));
 for(const e of pool){
  if(alternatives.length===6)break;
  if(!rendered(e)||secret(e))continue;
  const item=describe(e,true);
  if(item.visible&&item.anchor)alternatives.push({anchor:item.anchor,instance:item.instance,name:item.name,role:item.role});
 }
 return {status:matches.length?"ambiguous":"missing",matches:matches.length,anchor,instance,alternatives};
}

async function runSteps(steps,sample,send,check,checkpoint=async()=>{}){
 const results=[];
 const key=async(k,modifiers=0)=>{
  const codes={Tab:9,Enter:13,Escape:27,a:65,Backspace:8,ArrowLeft:37,ArrowRight:39,ArrowUp:38,ArrowDown:40,Home:36,End:35,PageUp:33,PageDown:34," ":32};
  const data={key:k,code:k==="a"?"KeyA":k===" "?"Space":k,modifiers,windowsVirtualKeyCode:codes[k]};
  await send("Input.dispatchKeyEvent",{type:"keyDown",...data});
  await send("Input.dispatchKeyEvent",{type:"keyUp",...data});
 };
 const safeFocus=async(target)=>{
  const f=await sample(inspectTarget,{focusCheck:true,anchor:target?.anchor,instance:target?.instance});
  if(!f.safe||target&&(!f.editable||!f.focused))throw Error("Text or keyboard input is not allowed on this target");
 };
 for(const [i,s] of steps.entries()){
  check();
  const receipt={journey:"source-recipe",index:i+1,step:String(i+1)+":"+s.action,...(s.anchor?{anchor:s.anchor,instance:s.instance}: {})};
  const assertion=s.action.startsWith("assert")||s.action==="waitFor";
  let found;
  try{
   if(s.action==="press"){
    if(s.key!=="Tab"&&s.key!=="Shift+Tab"&&s.key!=="Escape")await safeFocus();
    await key(s.key==="Shift+Tab"?"Tab":s.key,s.key==="Shift+Tab"?8:0);
   }else{
    const until=Date.now()+(s.timeoutMs??1500);
    const condition=s.condition??(s.action==="assertText"?"text":"visible");
    const ready=()=>{
     if(condition==="hidden")return found.status==="missing"||found.status==="found"&&!found.visible;
     if(found.status!=="found"||!found.visible)return false;
     if(!assertion)return s.action==="scroll"&&!s.deltaY||found.hit&&!found.disabled;
     if(condition==="text")return found.text.includes(s.text);
     if(condition==="enabled")return !found.disabled;
     return found[condition];
    };
    do{
     check();found=await sample(inspectTarget,{anchor:s.anchor,instance:s.instance,scroll:!assertion&&!s.deltaY,brief:true});
     if(found.status==="ambiguous")throw Error("Ambiguous anchor; supply an instance");
     if(found.sensitive&&!assertion)throw Error("Sensitive fields are excluded");
     if(ready())break;
     await new Promise(r=>setTimeout(r,40));
    }while(Date.now()<until);
    if(!ready())throw Error(s.action==="waitFor"?"Timed out waiting for "+condition:found.status==="missing"?"Target is missing in the current screen; rediscover anchors":found.status!=="found"||!found.visible?"Target is not visible":assertion?"Expected text was not rendered":"Target cannot receive input");
    if(!assertion){
     check();
     const mouse=(type,data={})=>send("Input.dispatchMouseEvent",{type,...found.point,...data});
     if(s.action==="hover")await mouse("mouseMoved");
     else if(s.action==="scroll"){
      if(s.deltaY)await mouse("mouseWheel",{deltaX:0,deltaY:s.deltaY});
      await sample(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true;},null);
     }else{
      if(s.action==="fill"&&!found.editable)throw Error("Target is not an editable text control");
      for(let count=1;count<=(s.action==="doubleClick"?2:1);count++){
       if(count===2){
        const next=await sample(inspectTarget,{anchor:s.anchor,instance:s.instance,brief:true});
        if(!next.hit||next.disabled||next.sensitive||Math.abs(next.point.x-found.point.x)>1||Math.abs(next.point.y-found.point.y)>1)throw Error("Target changed during double click");
       }
       await mouse("mousePressed",{button:"left",clickCount:count});
       await mouse("mouseReleased",{button:"left",clickCount:count});
      }
      if(s.action==="fill"){
       await safeFocus(s);await key("a",2);await safeFocus(s);await key("Backspace");
       if(s.text){await safeFocus(s);await send("Input.insertText",{text:s.text});}
      }
     }
    }
   }
   check();
   results.push({...receipt,outcome:"pass",expected:assertion?"Condition observed":"Input dispatched"});
  }catch(e){
   check();
   const observed=found&&{status:found.status,matches:found.matches,visible:found.visible,disabled:found.disabled,hit:found.hit,rect:found.rect,focused:found.focused,expanded:found.expanded,selected:found.selected,...(found.alternatives?.length?{alternatives:found.alternatives}:{})};
   results.push({...receipt,outcome:assertion?"fail":"error",reason:String(e.message||e).slice(0,200),observed});break;
  }
  await checkpoint(i+1,results);
 }
 return results;
}

// Local recorder in the isolated guest world. No IPC, external listeners,
// automatic sharing or page-wide keyboard interception. Bounded and explicit.
function recordInGuest({action}){
 const key="__architectLabRecipe";
 let current=globalThis[key];
 if(action==="stop"||action==="cancel"){
  if(!current)return {steps:[],unsupported:0,truncated:false};
  current.stop();delete globalThis[key];
  return action==="cancel"?{steps:[],unsupported:0,truncated:false}:{steps:current.steps,unsupported:current.unsupported,truncated:current.truncated};
 }
 if(action!=="start")throw Error("Unknown recording action");
 if(current){current.stop();delete globalThis[key];}
 const state={steps:[],unsupported:0,truncated:false};
 const allowed=new Set(["Tab","Enter","Escape","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"," "]);
 const getTarget=e=>{
  const chain=e.composedPath().filter(n=>n instanceof Element);
  const control=chain.find(n=>n.matches('button,input,textarea,select,a[href],summary,[role="button"],[role="menuitem"],[role="tab"],[role="option"]'));
  const anchor=control?.closest("[data-architect-id]")||chain.find(n=>n.hasAttribute("data-architect-id"));
  if(!anchor)return null;
  const id=anchor.getAttribute("data-architect-id"),instance=chain.find(n=>n.hasAttribute("data-architect-instance"))?.getAttribute("data-architect-instance");
  if(!id||id.length>160||instance?.length>160)return null;
  return {anchor:id,...(instance?{instance}:{})};
 };
 const append=step=>{
  if(state.steps.length>=24){state.truncated=true;state.stop();return;}
  state.steps.push(step);
 };
 const click=e=>{if(!e.isTrusted||e.detail===0)return;const t=getTarget(e);if(!t){state.unsupported++;return;}
  const last=state.steps.at(-1);
  if(e.detail===2&&last?.action==="click"&&last.anchor===t.anchor&&last.instance===t.instance)last.action="doubleClick";else append({action:"click",...t});};
 const input=e=>{
  if(!e.isTrusted)return;
  const n=e.composedPath()[0];
  if(!(n instanceof HTMLElement)||!n.matches("textarea,input:not([type]),input[type=text],input[type=search]")||/password|one-time-code|credit-card|cc-|token/i.test([n.autocomplete,n.name,n.id,n.getAttribute("aria-label")].join(" "))){state.unsupported++;return;}
  const t=getTarget(e);if(!t||typeof n.value!=="string"||n.value.length>512){state.unsupported++;return;}
  const last=state.steps.at(-1),step={action:"fill",...t,text:n.value};
  if(last?.action==="fill"&&last.anchor===t.anchor&&last.instance===t.instance)state.steps[state.steps.length-1]=step;else append(step);
 };
 const keydown=e=>{if(!e.isTrusted||e.repeat||e.ctrlKey||e.altKey||e.metaKey||!allowed.has(e.key))return;
  if(e.key===" "&&e.target?.matches?.("input,textarea,[contenteditable=true]"))return;
  append({action:"press",key:e.shiftKey&&e.key==="Tab"?"Shift+Tab":e.key});
 };
 const stop=()=>{clearTimeout(timer);document.removeEventListener("click",click,true);document.removeEventListener("input",input,true);document.removeEventListener("keydown",keydown,true);};
 const timer=setTimeout(()=>{state.truncated=true;stop();},60000);
 state.stop=stop;globalThis[key]=state;
 document.addEventListener("click",click,true);document.addEventListener("input",input,true);document.addEventListener("keydown",keydown,true);
 return {recording:true};
}


// Optional source-owned named scenarios; loading this metadata never executes code.
// Missing file is normal. Malformed files are rejected, not silently interpreted.
function readCatalogue(file){
 if(!file)return {scenarios:[],defaults:{},fingerprint:null};
 if(file.length>65536)throw Error("Preview scenario catalogue exceeds 64 KiB");
 const parsed=JSON.parse(file.toString("utf8"));
 if(!parsed||![undefined,1].includes(parsed.version)||!Array.isArray(parsed.scenarios)||parsed.scenarios.length>64)throw Error("Invalid preview scenario catalogue");
 const {dimensions,combinations}=parsed,defaults={};
 if(dimensions!==undefined){
  if(!dimensions||Array.isArray(dimensions)||typeof dimensions!=="object"||Object.keys(dimensions).length>12)throw Error("Invalid scenario dimensions");
  for(const [key,d] of Object.entries(dimensions)){
   if(!/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(key)||!Array.isArray(d?.values)||d.values.length>64||d.values.some(v=>!bounded(v,160))||!d.values.includes(d.default))throw Error("Invalid scenario dimension: "+key);
   defaults[key]=d.default;
  }
 }
 if(combinations!==undefined&&(!dimensions||!Array.isArray(combinations)||!combinations.length||combinations.length>128||combinations.some(c=>
  !c||typeof c!=="object"||Array.isArray(c)||!Object.keys(c).length||Object.entries(c).some(([k,values])=>!Object.hasOwn(dimensions,k)||!Array.isArray(values)||!values.length||values.some(v=>!dimensions[k].values.includes(v)))
 )))throw Error("Invalid scenario combinations");
 const catalog={scenarios:[],version:parsed.version??1,defaults,dimensions,combinations,fingerprint:createHash("sha256").update(file).digest("hex")};
 resolveScenario(catalog,{});
 const ids=new Set();
 catalog.scenarios=parsed.scenarios.map(item=>{
  if(!item||!bounded(item.id,80)||!bounded(item.label,120)||ids.has(item.id)||!item.parameters||typeof item.parameters!=="object"||item.description!==undefined&&!bounded(item.description,320))throw Error("Invalid or duplicate preview scenario");
  ids.add(item.id);
  const parameters=resolveScenario(catalog,{parameters:item.parameters}).resolved;
  return {id:item.id,label:item.label,...(item.description?{description:item.description}:{}),parameters};
 });
 return catalog;
}

function resolveScenario(catalog,{scenario,parameters}){
 const requested=Object.fromEntries(previewOptions({parameters}).parameters);
 const preset=scenario==null?null:catalog.scenarios.find(s=>s.id===scenario);
 if(scenario!=null&&!preset)throw Error("Unsupported preview scenario");
 const resolved={...catalog.defaults,...preset?.parameters,...requested};
 if(catalog.dimensions){
  for(const [key,value] of Object.entries(resolved)){
   if(!Object.hasOwn(catalog.dimensions,key)||!catalog.dimensions[key].values.includes(value))throw Error("Unsupported preview parameter: "+key);
  }
  if(catalog.combinations&&!catalog.combinations.some(c=>Object.entries(c).every(([k,values])=>values.includes(resolved[k]))))throw Error("Unsupported preview screen, data or state combination");
 }
 return {scenario:preset?.id??null,requested,resolved:Object.fromEntries(previewOptions({parameters:resolved}).parameters),catalogueHash:catalog.fingerprint};
}

function readScenarios(file){return readCatalogue(file).scenarios;}

module.exports={readCatalogue,resolveScenario,previewContract,limits,previewOptions,inspectTarget,observeScreen,runSteps,recordInGuest,readScenarios};
