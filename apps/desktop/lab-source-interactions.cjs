// Bounded, anchor-based interaction recipes for isolated executable Lab guests.
// No caller-provided selector, script, path, host command or network request.
const {createHash}=require("node:crypto");
const actions=new Set(["click","fill","press","assertVisible","assertText"]);
const keys=new Set(["Tab","Enter","Escape","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"," "]);
const bounded=(v,max)=>typeof v==="string"&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v);
function target(value){
 if(!value||!bounded(value.anchor,160)||value.instance!=null&&!bounded(value.instance,160))throw Error("Choose a stable prototype element anchor");
 return {anchor:value.anchor,...(value.instance!=null?{instance:value.instance}:{})};
}
function previewOptions(a){
 const parameters=a.parameters??{};
 if(typeof parameters!=="object"||Array.isArray(parameters)||Object.keys(parameters).length>12)throw Error("Invalid preview parameters");
 const entries=Object.entries(parameters).sort(([a],[b])=>a.localeCompare(b));
 if(entries.some(([k,v])=>!(/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(k))||!bounded(v,160)))throw Error("Invalid preview parameter");
 const supplied=a.steps??[];
 if(!Array.isArray(supplied)||supplied.length>24)throw Error("At most 24 interaction steps are supported");
 const steps=supplied.map(s=>{
  if(!s||!actions.has(s.action))throw Error("Unknown prototype interaction");
  if(s.action==="press"){if(!keys.has(s.key))throw Error("Unsupported prototype key");return {action:s.action,key:s.key};}
  const t=target(s);
  if(["fill","assertText"].includes(s.action)&&(typeof s.text!=="string"||s.text.length>512||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s.text)))throw Error("Invalid prototype text");
  return {action:s.action,...t,...(["fill","assertText"].includes(s.action)?{text:s.text}:{})};
 });
 const inspect=a.element==null?null:target(a.element);
 const state=entries.length||steps.length?createHash("sha256").update(JSON.stringify({parameters:entries,steps})).digest("hex").slice(0,20):null;
 return {parameters:entries,steps,inspect,state};
}
function inspectTarget({anchor,instance,scroll=false}){
 const candidates=[...document.querySelectorAll("[data-architect-id]")].filter(e=>e.getAttribute("data-architect-id")===anchor&&(instance===undefined||e.closest("[data-architect-instance]")?.getAttribute("data-architect-instance")===instance));
 if(candidates.length!==1)return {status:candidates.length?"ambiguous":"missing",matches:candidates.length};
 const e=candidates[0];
 if(scroll)e.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
 const r=e.getBoundingClientRect(),s=getComputedStyle(e);
 const visible=r.width>0&&r.height>0&&s.visibility==="visible"&&s.display!=="none"&&!e.closest("[hidden],[inert]")&&Number(s.opacity)>0&&r.right>0&&r.bottom>0&&r.x<innerWidth&&r.y<innerHeight;
 const x=Math.max(0,Math.min(innerWidth-1,r.x+r.width/2)),y=Math.max(0,Math.min(innerHeight-1,r.y+r.height/2));
 const hit=visible?document.elementFromPoint(x,y):null;
 const editable=e.matches('textarea,input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],input[type=tel]')&&!e.disabled&&!e.readOnly||e.isContentEditable;
 const fields=["display","position","color","backgroundColor","fontFamily","fontSize","fontWeight","lineHeight","padding","margin","borderWidth","borderRadius","gap","width","height","overflow","boxShadow","transform"];
 return {status:"found",anchor,instance,tag:e.localName,role:e.getAttribute("role"),label:(e.getAttribute("aria-label")||e.getAttribute("title")||"").slice(0,160),text:(e.innerText||"").trim().slice(0,512),visible,hit:!!hit&&(hit===e||e.contains(hit)),editable:!!editable,disabled:!!e.disabled||e.getAttribute("aria-disabled")==="true",point:{x,y},rect:{x:r.x,y:r.y,width:r.width,height:r.height},styles:Object.fromEntries(fields.map(k=>[k,String(s[k]).slice(0,240)])),ancestors:Array.from((function*(){let n=e.parentElement;while(n){yield n;n=n.parentElement;}})()).slice(0,5).map(n=>({tag:n.localName,anchor:n.getAttribute("data-architect-id"),className:typeof n.className==="string"?n.className.slice(0,160):""}))};
}
async function runSteps(steps,sample,send,check){
 const results=[];
 const key=async(k,modifiers=0)=>{await send("Input.dispatchKeyEvent",{type:"keyDown",key:k,modifiers,...(k==="Tab"?{code:"Tab",windowsVirtualKeyCode:9}:k==="Enter"?{code:"Enter",windowsVirtualKeyCode:13}:k==="Escape"?{code:"Escape",windowsVirtualKeyCode:27}:k==="a"?{code:"KeyA",windowsVirtualKeyCode:65}:k==="Backspace"?{code:"Backspace",windowsVirtualKeyCode:8}:{})});await send("Input.dispatchKeyEvent",{type:"keyUp",key:k,modifiers});};
 for(const [i,s] of steps.entries()){
  check();const receipt={journey:"source-recipe",step:String(i+1)+":"+s.action,...(s.anchor?{anchor:s.anchor}: {})};
  try{
   if(s.action==="press")await key(s.key);
   else{
    const assertion=s.action.startsWith("assert"),until=Date.now()+1500;
    let found;
    do{
     check();found=await sample(inspectTarget,{anchor:s.anchor,instance:s.instance,scroll:!assertion});
     if(found.status==="ambiguous")throw Error("Ambiguous anchor; supply an instance");
     if(found.status==="found"&&found.visible&&(assertion?(s.action==="assertVisible"||found.text.includes(s.text)):found.hit&&!found.disabled))break;
     await new Promise(r=>setTimeout(r,40));
    }while(Date.now()<until);
    if(found.status!=="found"||!found.visible)throw Error("Target is not visible");
    if(assertion){if(s.action==="assertText"&&!found.text.includes(s.text))throw Error("Expected text was not rendered");}
    else{
     if(!found.hit||found.disabled)throw Error("Target cannot receive input");
     if(s.action==="fill"&&!found.editable)throw Error("Target is not an editable text control");
     await send("Input.dispatchMouseEvent",{type:"mousePressed",...found.point,button:"left",clickCount:1});
     await send("Input.dispatchMouseEvent",{type:"mouseReleased",...found.point,button:"left",clickCount:1});
     if(s.action==="fill"){await key("a",2);await key("Backspace");if(s.text)await send("Input.insertText",{text:s.text});}
    }
   }
   results.push({...receipt,outcome:"pass",expected:"Requested interaction completed"});
  }catch(e){results.push({...receipt,outcome:s.action.startsWith("assert")?"fail":"error",reason:String(e.message||e).slice(0,200)});break;}
 }
 return results;
}
module.exports={previewOptions,inspectTarget,runSteps};
