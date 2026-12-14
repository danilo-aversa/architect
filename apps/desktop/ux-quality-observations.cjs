// Runs inside the existing DOM analyzer. Selectors are renderer adapter code,
// never rule parameters. Authored targets match only literal DOM observations.
function observeQuality({targets, elements, css, rect, selector, name, view, document, truncated}) {
 if(!targets.length)return [];
 const targetSelectors={
  selection:'[aria-current]:not([aria-current="false"]),[aria-selected="true"],.wb-list-row[data-selected="true"]',
  titlebar:".wb-app-titlebar,.app > header.top",
  "window-controls":".wb-app-titlebar .wb-window-controls,.app > header.top .window-controls",
  "titlebar-action":".wb-app-titlebar .wb-window-controls button,.app > header.top .window-controls button",
  "sidebar-footer":".wb-nav-footer,.wb-sidebar-footer,.ar-sidebar-footer,.nav-footer",
  "footer-theme":".wb-nav-footer button,.wb-sidebar-footer button,.ar-sidebar-footer button,.nav-footer button",
  "footer-window-controls":".wb-nav-footer button,.wb-sidebar-footer button,.ar-sidebar-footer button,.nav-footer button",
  "settings-theme":".ar-workspace-page button,.ar-workspace-page select,.ar-workspace-page input",
  "gallery-view":".gallery-content,.ui-gallery,.ui-design-view,.design-gallery",
  "gallery-authoring":".ar-workspace-page button,.ar-workspace-page [role=tab]",
  "library-authoring":".ar-workspace-page button,.ar-workspace-page [role=tab]",
  "design-presentation":".composition-preview-root,.ui-design-display,.ui-visual-reference,.studio-frame,.design-viewer",
  fullscreen:".gallery-content button,.design-viewer button",
  "specimen":'[data-native-component],.external-player',
  "operations":".wb-button,.wb-icon-button",
  "active-tab":'.wb-browser-tab[data-active="true"]',
  "inactive-tab":'.wb-browser-tab[data-active="false"]',
  "tab-content":".wb-browser-tab-content,.wb-workspace-content",
 };
 const roles={BUTTON:"button",TEXTAREA:"textbox",SUMMARY:"button",H1:"heading",H2:"heading",H3:"heading",H4:"heading",H5:"heading",H6:"heading",
  NAV:"navigation",MAIN:"main",HEADER:"banner",FOOTER:"contentinfo",IMG:"img"};
 const inputRoles={checkbox:"checkbox",radio:"radio",button:"button",submit:"button",reset:"button",range:"slider",search:"searchbox",
  text:"textbox",email:"textbox",password:"textbox",tel:"textbox",url:"textbox"};
 function roleOf(e){
  const explicit=e.getAttribute("role")?.trim().split(/\s+/)[0];
  if(explicit)return explicit;
  if(e.tagName==="A")return e.hasAttribute("href")?"link":null;
  if(e.tagName==="SELECT")return e.multiple?"listbox":"combobox";
  if(e.tagName==="INPUT")return inputRoles[e.type]||null;
  return roles[e.tagName]||null;
 }
 const numeric=v=>/^\d+(?:\.\d+)?px$/.test(v)?Number.parseFloat(v):null;
 const isTransparent=v=>v==="transparent"||/^rgba\(.+,\s*0\)$/.test(v);
 function selectionAccent(e,style) {
  // A visibly drawn, distinct leading border is measurable. A pseudo-element
  // or inset shadow can carry semantic decoration, so ambiguous cases stay unknown.
  if(e.matches(":focus-visible,[aria-invalid=true],[data-severity],[role=alert]"))return null;
  if(e.closest('[data-variant="warning"],[data-variant="danger"]'))return null;
  const left=Number.parseFloat(style.borderLeftWidth);
  const border=left>0&&!isTransparent(style.borderLeftColor)&&style.borderLeftColor!==style.backgroundColor;
  if(border&&(left>Number.parseFloat(style.borderRightWidth)||style.borderLeftColor!==style.borderRightColor))return true;
  if(style.boxShadow.includes("inset"))return null;
  for(const pseudo of ["::before","::after"]){
   const s=view.getComputedStyle(e,pseudo);
   if(s.content==="none"||s.content==="normal"||s.display==="none"||s.visibility==="hidden")continue;
   if(s.position==="absolute"&&Number.parseFloat(s.left)===0&&numeric(s.width)>0&&numeric(s.width)<rect(e).width&&
      numeric(s.height)>numeric(s.width)&&!isTransparent(s.backgroundColor))return true;
   return null;
  }
  return false;
 }
 const aliases={
  "footer-theme":/^(toggle|switch|change) (the )?(color )?theme$|^(light|dark) (mode|theme)$/i,
  "footer-window-controls":/^(minimize|maximize|restore|close) window( size)?$|^maximize or restore window$|^close application$/i,
  "settings-theme":/^(toggle|switch|change) (the )?(color )?theme$|^(light|dark) (mode|theme)$|^appearance$|^theme$|^use dark appearance$/i,
  fullscreen:/^(full screen preview|enter fullscreen|full screen|fullscreen|present design)$/i,
  "gallery-authoring":/^(open design tools|visual|details|concept|save entity|open prototype studio)$/i,
  "library-authoring":/^(visual|details|concept|save entity|design from source|open design tools|open prototype studio)$/i,
 };
 // Absence is only meaningful when the adapter recognizes the enclosing surface.
 const containers={
  "footer-theme":"sidebar-footer","footer-window-controls":"sidebar-footer","settings-theme":".ar-workspace-page[aria-label=Settings]",
  "gallery-authoring":"gallery-view",fullscreen:"gallery-view","library-authoring":"specimen",
  "active-tab":".wb-browser-tabs","inactive-tab":".wb-browser-tabs",
 };
 const facts=new WeakMap();
 let factBudget=768;
 function describe(e,countOnly) {
  if(facts.has(e))return facts.get(e);
  const label=name(e),bounds=rect(e);
  const fact={
   role:roleOf(e),name:label.value,component:e.getAttribute("data-native-component"),selector:selector(e).slice(0,320),
   rect:Object.fromEntries(Object.entries(bounds).map(([k,v])=>[k,Math.round(v*100)/100])),
  };
  if(countOnly)return fact;
  const style=css(e),icon=e.querySelector("svg,[data-wb-icon],[data-icon]");
  const iconBounds=icon?.getBoundingClientRect();
  fact.properties={width:bounds.width,height:bounds.height,color:style.color,backgroundColor:style.backgroundColor,
    gap:numeric(style.gap),fontSize:numeric(style.fontSize),borderRadius:numeric(style.borderRadius),display:style.display,
    hasIcon:!!(iconBounds?.width&&iconBounds?.height&&view.getComputedStyle(icon).visibility==="visible"),
    hasAccessibleName:label.value.length>0&&label.source!=="title",selectionAccent:selectionAccent(e,style)};
  facts.set(e,fact);return fact;
 }
 const visibleMatches=selector=>elements.some(e=>e.matches(selector));
 const native=!!document.querySelector(".wb-shell,.composition-preview-root");
 // Index only the requested dimensions, once per capture and in DOM order.
 function indexBy(read){
  const index=new Map();
  for(const e of elements){
   const key=read(e);
   if(!key)continue;
   if(!index.has(key))index.set(key,[]);
   index.get(key).push(e);
  }
  return index;
 }
 const byName=targets.some(t=>t.name)&&indexBy(e=>name(e).value);
 const byRole=targets.some(t=>t.role&&!t.name&&!t.componentKey)&&indexBy(roleOf);
 const byComponent=targets.some(t=>t.componentKey)&&indexBy(e=>e.getAttribute("data-native-component"));
 return targets.map(target=>{
  if(target.key&&!Object.hasOwn(targetSelectors,target.key))return {supported:false,reason:"Unknown adapter target"};
  if(target.key&&!native)return {supported:false,reason:"Architect-specific semantic target unavailable"};
  if(target.componentKey&&!byComponent.size)return {supported:false,reason:"This renderer does not expose component identities"};
  const container=containers[target.key];
  if(container&&!visibleMatches(targetSelectors[container]||container))return {supported:false,reason:"Target surface has not been observed"};
  let count=0;const matches=[];
  const candidates=target.name?byName.get(target.name):target.componentKey?byComponent.get(target.componentKey):target.role?byRole.get(target.role):elements;
  for(const e of candidates??[]){
   if(target.key&&!e.matches(targetSelectors[target.key]))continue;
   if(target.role&&(target.name||target.componentKey)&&roleOf(e)!==target.role)continue;
   if(aliases[target.key]&&!aliases[target.key].test(name(e).value))continue;
   if(target.componentKey&&target.name&&e.getAttribute("data-native-component")!==target.componentKey)continue;
   count++;
   if(matches.length<(target.countOnly?1:64)&&factBudget>0){matches.push(describe(e,target.countOnly));factBudget--;}
  }
  return {supported:true,count,matches,truncated:truncated||(target.countOnly?count>0&&!matches.length:count>matches.length),searchTruncated:truncated};
 });
}
const {analyzeDom}=require("./ux-dom.cjs");
const {observeSpatial}=require("./spatial-layout.cjs");
function inspectionExpression(options){
 return "("+analyzeDom.toString()+")("+JSON.stringify(options)+",("+observeQuality.toString()+"),("+observeSpatial.toString()+"))";
}
module.exports={inspectionExpression};
