// Convert the visible DOM of Architect's isolated synthetic renderer into inert,
// editable spatial layers. Never serialize HTML, CSS source, scripts, or private data.
function captureLayout(){
 const width=innerWidth,height=innerHeight,root=document.querySelector(".wb-shell")||document.body;
 const nodes=[];
 const clip=(s,n)=>{let out="",bytes=0;for(const c of String(s||"")){const len=new TextEncoder().encode(c).length;if(bytes+len>n)break;out+=c;bytes+=len;}return out;};
 const hex=(v)=>{
  const m=String(v).match(/^rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\)$/);
  if(!m||m[4]!==undefined&&Number(m[4])<.15)return "";
  return "#"+m.slice(1,4).map(n=>Math.max(0,Math.min(255,Math.round(Number(n)))).toString(16).padStart(2,"0")).join("");
 };
 const keyFor=(e)=>{
  const classes=e.classList;
  for(const [cls,key] of [["wb-list-row","component.list-row"],["wb-accordion-trigger","component.accordion"],["wb-nav-button","component.nav-button"],["wb-icon-button","component.icon-button"],["wb-button","component.button"],["wb-tag","component.tag"],["wb-status-badge","component.status-badge"],["wb-panel","component.panel"],["ar-workspace-page","layout.workspace-page"],["wb-tooltip","component.tooltip"],["wb-metrics","component.metrics"]])if(classes.contains(cls))return key;
  if(e.matches("input[type=checkbox]"))return "component.checkbox";
  if(e.matches("input[type=radio]"))return "component.radio-group";
  if(e.matches("input"))return "component.field-input";
  if(e.matches("select"))return "component.field-select";
  if(e.matches("textarea"))return "component.field-text-area";
  if(e.matches("th"))return "component.grid-header";
  if(e.matches("td"))return "component.grid-cell";
  return "";
 };
 const bounds=(r,el)=>{
  let x=Math.max(0,r.left),y=Math.max(0,r.top),right=Math.min(width,r.right),bottom=Math.min(height,r.bottom);
  for(let p=el.parentElement;p&&p!==root.parentElement;p=p.parentElement){
   const s=getComputedStyle(p),b=p.getBoundingClientRect();
   if(/hidden|clip|auto|scroll/.test(s.overflowX)){x=Math.max(x,b.left);right=Math.min(right,b.right);}
   if(/hidden|clip|auto|scroll/.test(s.overflowY)){y=Math.max(y,b.top);bottom=Math.min(bottom,b.bottom);}
  }
  x=Math.max(0,Math.floor(x));y=Math.max(0,Math.floor(y));right=Math.min(width,Math.ceil(right));bottom=Math.min(height,Math.ceil(bottom));
  if(right-x<1||bottom-y<1)return null;
  // The spatial renderer supports tiny captured text/divider/icon layers.
  return {x,y,width:right-x,height:bottom-y};
 };
 const visible=e=>{const s=getComputedStyle(e);return e.getClientRects().length&&s.visibility==="visible"&&s.display!=="none"&&Number(s.opacity)>0&&!e.closest("[hidden]");};
 function add(el,rect,visual,text="",extra={}){
  if(!rect)return;const s=getComputedStyle(el),bg=hex(s.backgroundColor),fg=hex(s.color);
  const a={background:visual==="text"||visual==="icon"?"":bg,color:fg,fontSize:Math.max(1,Math.min(512,Math.round(parseFloat(s.fontSize)||12))),radius:Math.max(0,Math.min(1024,Math.round(parseFloat(s.borderTopLeftRadius)||0))),
   borderColor:visual==="text"||visual==="icon"?"":hex(s.borderTopColor),borderWidth:visual==="text"||visual==="icon"?0:Math.min(64,Math.round(parseFloat(s.borderTopWidth)||0)),fontWeight:Math.max(100,Math.min(900,Number(s.fontWeight)||400)),
   align:["center","right","end"].includes(s.textAlign)?s.textAlign==="center"?"center":"right":"left"};
  nodes.push({kind:visual==="button"?"Button":visual==="input"||visual==="select"?"Input":visual==="checkbox"?"Checkbox":visual==="box"?"Frame":"Text",
    label:clip(extra.label||text||el.getAttribute("aria-label")||el.title||el.tagName.toLowerCase(),128)||"Layer",
    value:clip(text,512),variant:"secondary",state:el.disabled?"Disabled":"Default",rect,appearance:a,visual,componentKey:keyFor(el),...extra,label:clip(extra.label||text||el.getAttribute("aria-label")||el.title||el.tagName.toLowerCase(),128)||"Layer"});
 }
 function walk(e){
  if(!visible(e)||e.matches("script,style,link,template,option,svg path,svg g"))return;
  const r=bounds(e.getBoundingClientRect(),e),s=getComputedStyle(e);if(!r)return;
  if(e.matches("svg")){
   const icon=e.getAttribute("data-icon-name");
   if(icon)add(e,r,"icon","",{icon,label:icon,componentKey:"component.icon"});
   return; // SVG graphs and other complex drawings are retained in the original PNG.
  }
  if(e.matches("input,textarea,select")){
   const v=e.matches("select")?e.selectedOptions[0]?.textContent||"":e.type==="password"?"":e.value||e.placeholder||"";
   if(e.type==="checkbox"||e.type==="radio")add(e,r,"checkbox",e.checked?"true":"false",{label:e.getAttribute("aria-label")||e.type});
   else add(e,r,e.matches("select")?"select":"input",v,{label:e.getAttribute("aria-label")||e.placeholder||"Field"});
   return;
  }
  // Draw background/border first; child text, icons and controls become independent layers.
  const button=e.matches("button,[role=button]"),bg=hex(s.backgroundColor),border=parseFloat(s.borderTopWidth)>0&&hex(s.borderTopColor);
  if(button){
   const label=e.getAttribute("aria-label")||e.textContent?.trim()||e.title||"Button";
   const icon=e.querySelector("svg[data-icon-name]")?.getAttribute("data-icon-name")||"";
   const text=e.textContent?.replace(/\s+/g," ").trim()||"";
   add(e,r,"button",text,{label:clip(label,128),icon,navLabel:e.getAttribute("aria-label")||"",componentKey:keyFor(e)||"component.button"});return;
  }
  if(bg||border)add(e,r,"box","",{label:e.getAttribute("aria-label")||e.classList[0]||e.tagName.toLowerCase()});
  for(const n of e.childNodes){
   if(n.nodeType===Node.ELEMENT_NODE)walk(n);
   else if(n.nodeType===Node.TEXT_NODE&&n.textContent?.trim()){
    const range=document.createRange();range.selectNodeContents(n);
    const text=n.textContent.replace(/\s+/g," ").trim();
    // Text may wrap. The bounding rectangle preserves its actual layout region.
    add(e,bounds(range.getBoundingClientRect(),e),"text",text);
   }
  }
 }
 walk(root);
 const background=hex(getComputedStyle(root).backgroundColor)||hex(getComputedStyle(document.body).backgroundColor)||"#181a1f";
 return {width,height,background,nodes};
}
module.exports={captureLayout};
