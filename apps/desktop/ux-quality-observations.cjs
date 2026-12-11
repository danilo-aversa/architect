// Runs inside the existing DOM analyzer. Selectors are renderer adapter code,
// never rule parameters. Authored targets match only literal DOM observations.
function observeQuality({targets, elements, css, rect, selector, name, view, document, truncated}) {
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
 const roleOf=e=>e.getAttribute("role")?.split(" ")[0]||({
  BUTTON:"button",A:e.hasAttribute("href")?"link":null,SELECT:e.multiple?"listbox":"combobox",
  TEXTAREA:"textbox",SUMMARY:"button",H1:"heading",H2:"heading",H3:"heading",H4:"heading",
  NAV:"navigation",MAIN:"main",HEADER:"banner",FOOTER:"contentinfo",IMG:"img",
  INPUT:({checkbox:"checkbox",radio:"radio",button:"button",submit:"button",range:"slider",search:"searchbox"})[e.type]||
    (["text","email","password","tel","url"].includes(e.type)?"textbox":null),
 })[e.tagName]||null;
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
 function describe(e) {
  if(facts.has(e))return facts.get(e);
  const label=name(e),style=css(e),bounds=rect(e);
  const icon=e.querySelector("svg,[data-wb-icon],[data-icon]");
  const iconBounds=icon?.getBoundingClientRect();
  const fact={
   role:roleOf(e),name:label.value,component:e.getAttribute("data-native-component"),selector:selector(e).slice(0,320),
   rect:Object.fromEntries(Object.entries(bounds).map(([k,v])=>[k,Math.round(v*100)/100])),
   properties:{width:bounds.width,height:bounds.height,color:style.color,backgroundColor:style.backgroundColor,
    gap:numeric(style.gap),fontSize:numeric(style.fontSize),borderRadius:numeric(style.borderRadius),display:style.display,
    hasIcon:!!(iconBounds?.width&&iconBounds?.height&&view.getComputedStyle(icon).visibility==="visible"),
    hasAccessibleName:label.value.length>0&&label.source!=="title",selectionAccent:selectionAccent(e,style)},
  };
  facts.set(e,fact);return fact;
 }
 const visibleMatches=selector=>elements.some(e=>e.matches(selector));
 const native=!!document.querySelector(".wb-shell,.composition-preview-root");
 const hasComponentIdentity=elements.some(e=>e.hasAttribute("data-native-component"));
 return targets.map(target=>{
  if(target.key&&!Object.hasOwn(targetSelectors,target.key))return {supported:false,reason:"Unknown adapter target"};
  if(target.key&&!native)return {supported:false,reason:"Architect-specific semantic target unavailable"};
  if(target.componentKey&&!hasComponentIdentity)return {supported:false,reason:"This renderer does not expose component identities"};
  const container=containers[target.key];
  if(container&&!visibleMatches(targetSelectors[container]||container))return {supported:false,reason:"Target surface has not been observed"};
  let count=0;const matches=[];
  for(const e of elements){
   if(target.key&&!e.matches(targetSelectors[target.key]))continue;
   if(target.role&&roleOf(e)!==target.role)continue;
   if(target.name&&name(e).value!==target.name)continue;
   if(aliases[target.key]&&!aliases[target.key].test(name(e).value))continue;
   if(target.componentKey&&e.getAttribute("data-native-component")!==target.componentKey)continue;
   count++;if(matches.length<64&&factBudget>0){matches.push(describe(e));factBudget--;}
  }
  return {supported:true,count,matches,truncated:truncated||count>matches.length,searchTruncated:truncated};
 });
}
const {analyzeDom}=require("./ux-dom.cjs");
function inspectionExpression(options){
 return "("+analyzeDom.toString()+")("+JSON.stringify(options)+",("+observeQuality.toString()+"))";
}
module.exports={inspectionExpression};
