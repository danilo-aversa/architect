// Named checks run in the current isolated fixture before the final screenshot.
const JOURNEYS={
 "shell-keyboard":{scenario:"overview",steps:async({sample,input,waitFor,record})=>{
  const active=()=>({name:document.activeElement?.getAttribute("aria-label")||document.activeElement?.textContent?.trim().slice(0,120),tag:document.activeElement?.tagName,focusVisible:document.activeElement?.matches(":focus-visible")});
  const initial=await sample(active);
  await input("keyDown",{key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
  await input("keyUp",{key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
  const first=await sample(active);
  record("tab-focus",first,initial.name!==first.name&&first.tag!=="BODY"&&first.focusVisible===true,"Tab moves to a keyboard-visible control");
  await input("keyDown",{key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
  await input("keyUp",{key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
  const second=await sample(active);
  record("tab-advance",second,second.name!==first.name&&second.tag!=="BODY"&&second.focusVisible===true,"Tab advances to a distinct keyboard-visible control");
 }},
 "settings-disclosure":{scenario:"settings",steps:async({sample,input,waitFor,record})=>{
  const point=await sample(() => {
   const b=[...document.querySelectorAll("button")].find(b=>(b.getAttribute("aria-label")||b.innerText).trim()==="Advanced storage locations");
   if(!b)return null; b.scrollIntoView({block:"center"});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
  });
  if(!point)throw Error("Advanced storage disclosure unavailable");
  const visible=()=>{
   const field=document.querySelector('[aria-label="MCP directory"]');
   return !!field?.getClientRects().length&&!field.closest('[inert],[aria-hidden="true"]');
  };
  async function click(point){
   await input("mousePressed",{...point,button:"left",clickCount:1});
   await input("mouseReleased",{...point,button:"left",clickCount:1});
  }
  await click(point);
  const closed=await waitFor(visible,false);
  record("close",closed,!closed,"Storage fields hidden after a pointer click");
  const reopen=await sample(()=>{
   const b=[...document.querySelectorAll("button")].find(b=>(b.getAttribute("aria-label")||b.innerText).trim()==="Advanced storage locations");
   const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};
  });
  await click(reopen);
  const opened=await waitFor(visible,true);
  record("reopen",opened,opened,"Storage fields visible after the second pointer click");
 }},
};
async function runJourney(name,scenario,w,sample){
 const journey=Object.hasOwn(JOURNEYS,name)?JOURNEYS[name]:null;
 if(!journey||journey.scenario!==scenario)throw Error("Choose a named journey for this fixture scenario");
 const channel=w.webContents.debugger,attach=!channel.isAttached(),results=[];
 function record(step,observed,ok,expected){
  results.push({journey:name,step,outcome:ok?"pass":"fail",observed,expected});
 }
 if(attach)channel.attach("1.3");
 try{
  await journey.steps({
   sample,
   input:(type,args)=>channel.sendCommand(type.startsWith("key")?"Input.dispatchKeyEvent":"Input.dispatchMouseEvent",{type,...args}),
   async waitFor(read,wanted){
    const until=Date.now()+1000;let current;
    do{
     current=await sample(read);if(current===wanted)return current;
     await new Promise(resolve=>setTimeout(resolve,30));
    }while(Date.now()<until);
    return current;
   },
   record,
  });
 }catch(error){
  results.push({journey:name,step:"execution",outcome:"error",reason:String(error.message||error).slice(0,250)});
 }finally{
  if(attach&&!w.isDestroyed()&&channel.isAttached())channel.detach();
 }
 return results;
}
module.exports={JOURNEYS,runJourney};
