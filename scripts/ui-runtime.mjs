import desktopTest from "./desktop-test.cjs";
// Check the actual packaged renderer, not merely imports or screenshots.
import assert from "node:assert/strict";
import {updateFixtureAppearance} from "./ui-navigation.mjs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {AuditReport} from "./ux-audit.mjs";
const ux=process.env.ARCHITECT_UX_AUDIT==="1"?new AuditReport("artifacts/ux/desktop",{profile:"deep",source:"real-desktop-smoke"}):null;
async function uxCapture(page,label,app){if(ux){try{await ux.capture(page,label,{deep:true,screenshot:options=>desktopTest.captureDesktopPage(app,page,options)});}catch(e){ux.errors.push({state:label,stage:"desktop inspection",message:String(e)});await ux.write();throw e;}}}
const directory=join("artifacts","ui");
const seen=new Set();
// Observe the geometry of the actual rendered application at its normal and
// minimum supported window widths. These checks complement visual review;
// they do not measure taste or claim subjective approval.
export async function assertWorkspaceLayout(page,label){
 const result=await page.evaluate(()=>{
  const rect=e=>e?.getBoundingClientRect();
  const shown=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=="hidden";
  const shell=document.querySelector(".wb-shell"),workspace=document.querySelector(".workspace");
  const sidebar=document.querySelector(".sidebar"),top=document.querySelector(".top"),footer=document.querySelector(".status");
  const panes=[...workspace.children].filter(e=>e.matches(".ar-workspace-page")&&shown(e));
  const pane=panes[0],r=rect(pane),s=rect(sidebar),w=rect(workspace),t=rect(top),f=rect(footer),b=rect(shell);
  const pageHeader=pane?.querySelector(".ar-page-header"),body=pane?.querySelector(".ar-page-body");
  const headerStyle=pageHeader&&getComputedStyle(pageHeader);
  const headerPadding=headerStyle?["paddingTop","paddingBottom","borderTopWidth","borderBottomWidth"].reduce((total,prop)=>total+parseFloat(headerStyle[prop]),0):0;
  const headerHeight=pageHeader?Math.max(parseFloat(headerStyle.minHeight),...Array.from(pageHeader.children,child=>rect(child).height+headerPadding)):0;
  const checks={
   "shell bounded":!!b&&b.left>=-1&&b.top>=-1&&b.right<=innerWidth+2&&b.bottom<=innerHeight+2,
   "permanent navigation":shown(sidebar)&&s.width>=46&&s.width<=240,
   "single active page":panes.length===1,
   "adjacent panes":!!r&&r.left>=s.right-2&&Math.abs(r.top-w.top)<=2,
   "full remaining workspace":!!r&&Math.abs(r.right-w.right)<=2&&Math.abs(r.bottom-w.bottom)<=2,
   "compact application chrome":shown(top)&&t.height<=56&&shown(footer)&&f.height<=42&&t.bottom<=w.top+2&&w.bottom<=f.top+2,
   "no horizontal shell overflow":workspace.scrollWidth<=workspace.clientWidth+2&&shell.scrollWidth<=shell.clientWidth+2,
   "bounded page content":!body||body.scrollWidth<=body.clientWidth+3,
   "canonical section header":!!pageHeader&&Math.abs(rect(pageHeader).height-headerHeight)<2&&!pageHeader.querySelector('button[aria-label^="Close"],button[title^="Close"]'),
   "native window controls in titlebar":["Minimize window","Maximize or restore window","Close application"].every(label=>!!top.querySelector('[aria-label="'+label+'"]'))&&!footer.querySelector("button[aria-label$='window'],button[aria-label='Close application'],[role=switch]"),
   "compact project selector":[...top.querySelectorAll("button")].filter(e=>shown(e)&&!e.closest(".window-controls")).length===1&&!!top.querySelector('[aria-label="Select project"]'),
   "named navigation":[...sidebar.querySelectorAll("button")].filter(shown).every(e=>e.getAttribute("aria-label")||e.textContent?.trim()||e.title),
   "compact project heading":!sidebar.classList.contains("sidebar-compact")||([...sidebar.querySelectorAll(".project-section>.section-heading")].every(e=>parseFloat(getComputedStyle(e).fontSize)===0&&e.getBoundingClientRect().height<=36)),
   "no module modal":!document.querySelector("dialog[open]")
  };
  return {checks,viewport:[innerWidth,innerHeight],page:pane?.getAttribute("aria-label")||"Knowledge",widths:{workspace:workspace.clientWidth,workspaceScroll:workspace.scrollWidth,body:body?.clientWidth,bodyScroll:body?.scrollWidth},theme:shell?.getAttribute("data-wb-theme")};
 });
 assert.deepEqual(Object.entries(result.checks).filter(([,v])=>!v),[],label+" geometry "+JSON.stringify(result));
 console.log("UI_LAYOUT PASS "+label+" "+JSON.stringify(result));
 return result;
}
async function captureResponsive(page,app,label){
 const old=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());
 const initial=await page.evaluate(()=>({w:innerWidth,h:innerHeight,theme:document.querySelector(".wb-shell").getAttribute("data-wb-theme")}));
 try{
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(850,580));
  await page.waitForFunction(()=>innerWidth<=880&&innerHeight<=610);
  await assertWorkspaceLayout(page,label+"-compact");await uxCapture(page,label+"-compact",app);
  await desktopTest.captureDesktopPage(app,page,{animations:"disabled",path:join(directory,label+"-compact.png")});
  if(!label.startsWith("knowledge-")){
   await updateFixtureAppearance(page,initial.theme==="dark"?"light":"dark");
   await page.waitForFunction(theme=>document.querySelector(".wb-shell").getAttribute("data-wb-theme")!==theme,initial.theme);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   await assertWorkspaceLayout(page,label+"-compact-other-theme");await uxCapture(page,label+"-compact-other-theme",app);
   await desktopTest.captureDesktopPage(app,page,{animations:"disabled",path:join(directory,label+"-compact-other-theme.png")});
   await updateFixtureAppearance(page,initial.theme);
   await page.waitForFunction(theme=>document.querySelector(".wb-shell").getAttribute("data-wb-theme")===theme,initial.theme);
  }
 }finally{
  await app.evaluate(({BrowserWindow},bounds)=>BrowserWindow.getAllWindows()[0].setBounds(bounds),old);
  await page.waitForFunction(size=>Math.abs(innerWidth-size.w)<12&&Math.abs(innerHeight-size.h)<12,initial);
 }
}
export async function assertSharedUi(page,label,{snapshot=false,app}={}){
 const result=await page.evaluate(()=>{
  const root=document.querySelector(".wb-shell");
  if(!root)return {violations:["Missing canonical ShellSurface"],controls:0};
  const selectors=[
    ["button",".wb-button,.wb-graph-node,.wb-dropdown-trigger,.wb-nav-item,.wb-tab,.wb-tab-add,.wb-card-selectable"],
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
 await assertWorkspaceLayout(page,label);
 await uxCapture(page,label,app);
 if(snapshot&&!seen.has(label)){
  seen.add(label);await mkdir(directory,{recursive:true});
  await desktopTest.captureDesktopPage(app,page,{animations:"disabled",path:join(directory,label.replace(/[^a-z0-9-]/gi,"-")+".png")});
  if(app)await captureResponsive(page,app,label);
 }
 console.log("UI_RUNTIME PASS "+label+" · "+result.controls+" controls · "+result.theme);
 return result;
}
export async function assertTokenPropagation(page){
 const result=await page.evaluate(async()=>{
  const shell=document.querySelector(".wb-shell");
  const visible=e=>e.getClientRects().length>0;
  // Compact navigation deliberately has its own spacing token; it is not
  // a standard action button despite sharing the Button primitive.
  const buttons=[...shell.querySelectorAll("button.wb-button[data-size=medium]:not(.wb-icon-button):not(.wb-graph-node):not(.sidebar.sidebar-compact .ar-nav-button)")].filter(visible);
  const nav=[...shell.querySelectorAll(".sidebar.sidebar-compact .ar-nav-button")].filter(visible);
  const buttonToken="--wb-button-padding",navToken="--ar-compact-nav-padding";
  const oldButton=shell.style.getPropertyValue(buttonToken),oldNav=shell.style.getPropertyValue(navToken);
  const values=nodes=>nodes.map(e=>Number.parseFloat(getComputedStyle(e).paddingInlineStart));
  const baseline=values(buttons),navBaseline=values(nav);
  const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  try{
   shell.style.setProperty(buttonToken,"19px");
   await settle();
   const changed=values(buttons),navAfterButton=values(nav);
   shell.style.setProperty(navToken,"11px");
   await settle();
   return {count:buttons.length,baseline,changed,navBaseline,navAfterButton,navChanged:values(nav),buttonAfterNav:values(buttons)};
  }finally{
   for(const [key,old] of [[buttonToken,oldButton],[navToken,oldNav]]){if(old)shell.style.setProperty(key,old);else shell.style.removeProperty(key);}
  }
 });
 assert.ok(result.count>=2,"No representative standard buttons");
 assert.ok(result.navBaseline.length>0,"No representative compact navigation");
 assert.ok(result.baseline.some(v=>Math.abs(v-19)>0.1),"Probe must change original padding");
 assert.ok(result.changed.every(v=>Math.abs(v-19)<0.2),"Central padding did not propagate: "+JSON.stringify(result));
 assert.deepEqual(result.navAfterButton,result.navBaseline,"Standard action spacing must not resize compact navigation");
 assert.ok(result.navBaseline.some(v=>Math.abs(v-11)>0.1)&&result.navChanged.every(v=>Math.abs(v-11)<0.2),"Compact navigation padding did not propagate: "+JSON.stringify(result));
 assert.deepEqual(result.buttonAfterNav,result.changed,"Compact navigation spacing must not change standard actions");
 console.log("UI_TOKEN PASS independent standard action and compact navigation padding, "+result.count+" + "+result.navBaseline.length+" consumers");
}
