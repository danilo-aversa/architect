// Check the actual packaged renderer, not merely imports or screenshots.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
const directory=join("artifacts","ui");
const seen=new Set();
export async function assertSharedUi(page,label,{snapshot=false}={}){
 const result=await page.evaluate(()=>{
  const root=document.querySelector(".wb-shell");
  if(!root)return {violations:["Missing canonical ShellSurface"],controls:0};
  const selectors=[
    ["button",".wb-button,.wb-graph-node,.wb-dropdown-trigger,.wb-nav-item"],
    ["input",".wb-input,.wb-choice-mark > input,.wb-switch,.wb-slider"],
    ["select,textarea",".wb-input"],
    ["summary",".wb-summary"],
    ["dialog",".wb-modal-window"],
    ["svg",".wb-icon,svg.wb-graph-map"],
    ["table",".ar-editable-grid,.wb-data-table"],
    ["[role=button]:not(button)","g.wb-graph-glyph"]
  ];
  const violations=[];let controls=0;
  for(const [selector,allowed] of selectors)for(const e of root.querySelectorAll(selector)){
   controls++;if(!e.matches(allowed))violations.push(e.tagName+" "+(e.getAttribute("aria-label")||e.getAttribute("class")||"unmarked").slice(0,120));
  }
  for(const e of root.querySelectorAll("button,input,select,textarea,[role=button]")){
   if(e.closest("[hidden]")||e.getClientRects().length===0)continue;
   if(e.tagName==="BUTTON"&&!e.textContent?.trim()&&!e.getAttribute("aria-label")&&!e.getAttribute("title"))violations.push("Unnamed button");
  }
  return {violations,controls,theme:root.getAttribute("data-wb-theme"),dialog:root.querySelector("dialog[open]")?.getAttribute("class")};
 });
 assert.deepEqual(result.violations,[],label+" contains non-library UI");
 assert.ok(result.controls>0,label+" has no rendered controls");
 if(snapshot&&!seen.has(label)){
  seen.add(label);await mkdir(directory,{recursive:true});
  await page.screenshot({path:join(directory,label.replace(/[^a-z0-9-]/gi,"-")+".png")});
 }
 console.log("UI_RUNTIME PASS "+label+" · "+result.controls+" controls · "+result.theme);
 return result;
}
export async function assertTokenPropagation(page){
 const result=await page.evaluate(async()=>{
  const shell=document.querySelector(".wb-shell");
  const buttons=[...shell.querySelectorAll("button.wb-button[data-size=medium]:not(.wb-icon-button):not(.wb-graph-node)")].filter(e=>e.getClientRects().length>0);
  const old=shell.style.getPropertyValue("--wb-button-padding");
  const values=()=>buttons.map(e=>Number.parseFloat(getComputedStyle(e).paddingInlineStart));
  const baseline=values();
  try{
   shell.style.setProperty("--wb-button-padding","19px");
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   return {count:buttons.length,baseline,changed:values()};
  }finally{if(old)shell.style.setProperty("--wb-button-padding",old);else shell.style.removeProperty("--wb-button-padding");}
 });
 assert.ok(result.count>=3,"No representative standard buttons");
 assert.ok(result.baseline.some(v=>Math.abs(v-19)>0.1),"Probe must change original padding");
 assert.ok(result.changed.every(v=>Math.abs(v-19)<0.2),"Central padding did not propagate: "+JSON.stringify(result));
 console.log("UI_TOKEN PASS central standard-button padding propagated to "+result.count+" consumers");
}
