import assert from "node:assert/strict";

/** Navigation through actual visible entry points in both browser and Electron checks. */
const overviewViews=new Set(["Work items","Chat Coordinator","Chronology"]);
export async function openReaderIndex(page,name){
 const trigger=page.getByRole("button",{name,exact:true});
 if(await trigger.first().isVisible()&&await trigger.first().getAttribute("aria-expanded")!=="true")await trigger.first().click();
}
export async function openWorkspace(page,name){
 const button=label=>page.getByRole("button",{name:label,exact:true}).first();
 const tab=label=>page.locator(".ar-workspace-page:visible").getByRole("tab",{name:label,exact:true});
 if(name==="Archive"){
  await button("Knowledge").click();await openReaderIndex(page,"Record index");
  await button("Knowledge actions").click();
  await page.getByRole("menuitem",{name:"Archive",exact:true}).click();
 }else if(name==="Documents"||name==="Registers"){
  if(!await tab(name).isVisible())await button("Knowledge").click();
  await tab(name).click();
 }else if(overviewViews.has(name)){
  name=name==="Work items"?"Tasks":name==="Chat Coordinator"?"Coordinator":name;
  if(!await tab(name).isVisible())await button("Overview").click();
  await tab(name).click();
 }else if(name==="Repository"||name==="GitHub"){
  if(!await button(name).isVisible())await button("Architecture").click();
  await button(name).click();
 }else if(name==="AI context"){
  await button("Settings").click();await button("Permissions and transport").click();
 }else{
  await button(name).click();
  if(name==="Lab")await tab("Design library").click();
 }
}
export async function changeAppearance(page,theme){
 const current=await page.locator(".wb-shell").getAttribute("data-wb-theme");
 if(current!==theme){
  await openWorkspace(page,"Settings");
  const appearance=page.getByRole("switch",{name:"Use dark appearance",exact:true});
  await appearance.click();
  await page.locator('.wb-shell[data-wb-theme="'+theme+'"]').waitFor();
 }
 assert.equal(await page.locator(".status").getByRole("switch").count(),0);
}
export async function updateFixtureAppearance(page,theme){
 await page.evaluate(value=>window.dispatchEvent(new StorageEvent("storage",{key:"architect-theme",newValue:value})),theme);
 await page.locator('.wb-shell[data-wb-theme="'+theme+'"]').waitFor();
}
