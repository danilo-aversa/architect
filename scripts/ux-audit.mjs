// Read-only browser inspection. No production hooks, real user data, AI calls,
// screenshot approval or automatic baseline updates. Browser context is isolated.
import {mkdir,writeFile,readFile,readdir} from "node:fs/promises";
import {join,resolve,basename} from "node:path";
import {performance} from "node:perf_hooks";
import {createHash} from "node:crypto";

export const VERSION=1;
export const RULES={
 "control-name":["error","Give the control an accessible name; a tooltip alone is insufficient."],
 "title-only":["warning","Provide an explicit accessible name, not only a title."],
 "target-size":["warning","Use a usable target of at least 24 × 24 CSS px, or document a justified compact exception."],
 "control-overlap":["error","Separate overlapping hit targets; verify the topmost target is the intended control."],
 "covered-control":["error","Remove the overlay or clipping that prevents this visible control from receiving pointer input."],
 "sticky-occlusion":["review","A sticky table header intentionally covers scrolled rows. Verify scrolling and keyboard navigation can reveal the target."],
 "horizontal-clipping":["error","Allow wrapping, shrink the item, or make the horizontal scrolling region explicit."],
 "text-clipping":["warning","Make the complete text available; use a purposeful ellipsis only with an accessible full label."],
 "text-contrast":["error","Increase text/background contrast to 4.5:1 (3:1 for large text)."],
 "small-text":["warning","Review text below 11 CSS px; important information must not be reduced to captions."],
 "horizontal-overflow":["error","Contain overflow in an intended local scroll region rather than the application/page shell."],
 "unreachable-content":["error","A non-scrollable ancestor clips content that cannot be reached."],
 "toolbar-density":["review","Group secondary actions into an overflow menu or disclosure; leave a clear primary action."],
 "primary-competition":["review","Avoid competing primary actions within the same local toolbar."],
 "toolbar-wrap":["review","Review wrapped toolbar rows at this width; retain stable groups and avoid orphan controls."],
 "toolbar-gap":["review","Review the gap between adjacent controls; align their group unless the separation is intentional."],
 "field-alignment":["review","Align neighboring field starts and sizes; verify the difference is intentional."],
 "tiny-scroll-region":["warning","Give a populated scrollable region enough height to inspect its contents."],
 "unused-surface":["review","Review whether the populated region uses space efficiently; intentional reading/empty space is valid."],
 "long-line":["review","Review long prose lines; constrain the reading measure where appropriate."],
 "heading-order":["warning","Use a meaningful heading hierarchy; verify headings describe actual sections."],
 "duplicate-id":["error","Give DOM IDs unique values, especially label/description references."],
 "focus-obscured":["error","Ensure keyboard focus is visible and not clipped or covered."],
 "focus-indicator":["warning","Review the visual focus indicator; keyboard focus must be distinguishable."],
 "keyboard-cycle":["warning","Review repeated focus traversal; a modal focus loop may be intentional."],
 "runtime-error":["error","Investigate the actual renderer exception or failed resource."],
 "layout-shift":["review","Review unexpected movement after a stable screen is loaded."],
 "scrollable-region-focus":["warning","Make the overflowing read-only region reachable by keyboard, with a meaningful label."],
 "clipped-label":["warning","Review clipped or truncated control text; retain a complete accessible label and an accessible way to inspect it."],
 "focus-order":["review","Review the measured keyboard sequence against the visual and task order."] ,
 "navigation-latency":["review","Review this measured interaction latency; fixture timing is not production IPC performance."],
 "axe":["warning","Review the specific accessibility rule and its failing nodes."],
 "visual-change":["review","Inspect the visual diff against the explicitly selected approved reference; differences are not inherently defects."]
};
export function analyzeDom({deep=false,maxNodes=5000,maxFindings=250}={}){
 const root=document.querySelector(".wb-shell")||document.body;
 const vp={x:0,y:0,width:innerWidth,height:innerHeight};
 const findings=[],keys=new Set(),counts={},unknownContrast={count:0};
 const styleCache=new WeakMap(),rectCache=new WeakMap();
 const css=e=>{let s=styleCache.get(e);if(!s){s=getComputedStyle(e);styleCache.set(e,s);}return s;};
 const rect=e=>{let r=rectCache.get(e);if(!r){const b=e.getBoundingClientRect();r={x:b.x,y:b.y,width:b.width,height:b.height};rectCache.set(e,r);}return r;};
 const area=r=>Math.max(0,r.width)*Math.max(0,r.height);
 const intersect=(a,b)=>{const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y);return{x,y,width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-x),height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-y)};};
 const inView=r=>area(intersect(r,vp))>1;
 const round=r=>({x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)});
 const activeDialog=[...root.querySelectorAll("dialog[open]")].at(-1);
 const ignored=e=>!!e.closest("[hidden],[inert],script,style,svg")||!!e.closest("[aria-hidden=true]")&&!e.matches("button,input,select,textarea");
 function visible(e){
  if(!(e instanceof Element)||!e.isConnected||ignored(e)||activeDialog&&!activeDialog.contains(e))return false;
  // Closed native details have layout boxes for hidden descendants in Chromium. Only the first summary is exposed.
  for(let n=e.parentElement;n&&n!==root.parentElement;n=n.parentElement)if(n.matches("details:not([open])")){const summary=[...n.children].find(c=>c.localName==="summary");if(!summary?.contains(e))return false;}
  const r=rect(e),s=css(e);if(r.width<1||r.height<1||s.visibility==="hidden"||s.visibility==="collapse"||s.display==="none")return false;
  for(let n=e;n&&n!==root.parentElement;n=n.parentElement)if(Number(css(n).opacity)===0||n.hidden)return false;
  return true;
 }
 function clipped(e,r=rect(e),includeViewport=true){
  let b=includeViewport?intersect(r,vp):{...r};
  for(let p=e.parentElement;p&&p!==root.parentElement;p=p.parentElement){
   const s=css(p),q=rect(p);const x=!["visible","unset"].includes(s.overflowX),y=!["visible","unset"].includes(s.overflowY);
   if(x||y){const cr={x:x?q.x+p.clientLeft:b.x,y:y?q.y+p.clientTop:b.y,width:x?p.clientWidth:b.width,height:y?p.clientHeight:b.height};b=intersect(b,cr);}
   if(!area(b))break;
  }
  return b;
 }
 function selector(e){
  const chain=[];for(let n=e;n&&n!==root.parentElement&&chain.length<7;n=n.parentElement){
   let part=n.localName;if(n.id&&document.getElementById(n.id)===n){chain.unshift("#"+CSS.escape(n.id));break;}
   const name=n.getAttribute("aria-label");if(name&&name.length<120)part+="[aria-label="+JSON.stringify(name)+"]";
   else{const cl=[...n.classList].filter(x=>/^(wb-|ar-|[a-z][a-z-]+$)/.test(x)).slice(0,2);if(cl.length)part+="."+cl.map(CSS.escape).join(".");}
   const same=n.parentElement?[...n.parentElement.children].filter(v=>v.localName===n.localName):[];
   if(same.length>1)part+=":nth-of-type("+(same.indexOf(n)+1)+")";
   chain.unshift(part);
  }return chain.join(" > ");
 }
 const clean=v=>String(v||"").replace(/\s+/g," ").trim().slice(0,180);
 function name(e){
  const a=e.getAttribute("aria-label");if(a?.trim())return{value:clean(a),source:"aria-label"};
  const refs=e.getAttribute("aria-labelledby");if(refs){const t=refs.split(/\s+/).map(id=>document.getElementById(id)?.textContent||"").join(" ");if(t.trim())return{value:clean(t),source:"aria-labelledby"};}
  if(e.labels?.length){const t=[...e.labels].map(l=>l.innerText||l.textContent).join(" ");if(t.trim())return{value:clean(t),source:"label"};}
  if(e.matches("button,a,summary,[role=button],[role=tab]")){const t=e.innerText||e.textContent;if(t?.trim())return{value:clean(t),source:"text"};}
  if(e.matches("input[type=button],input[type=submit],input[type=reset]")&&e.value)return{value:clean(e.value),source:"value"};
  if(e.title?.trim())return{value:clean(e.title),source:"title"};
  return{value:"",source:"none"};
 }
 function finding(id,e,message,box=rect(e),evidence={},severity){
  const where=selector(e),key=id+"|"+where;if(keys.has(key))return;keys.add(key);
  counts[id]=(counts[id]||0)+1;
  if(findings.length>=maxFindings)return;
  findings.push({rule:id,selector:where,element:clean(name(e).value||e.innerText||e.textContent||e.localName),message,rect:round(box),evidence,...(severity?{severity}:{})});
 }
 const list=[...root.querySelectorAll("*")],elements=list.slice(0,maxNodes).filter(e=>e instanceof HTMLElement&&visible(e)),controls=elements.filter(e=>e.matches("button,input:not([type=hidden]),select,textarea,a[href],summary,[role=button],[role=tab],[role=checkbox],[role=switch]")&&!e.disabled&&e.getAttribute("aria-disabled")!=="true");
 const actionable=controls.filter(e=>area(clipped(e))>4);
 const displayed=elements.filter(e=>area(clipped(e))>4);
 const ids=new Map();
 for(const e of elements){if(e.id){if(ids.has(e.id))finding("duplicate-id",e,"Duplicate DOM ID: "+e.id);else ids.set(e.id,e);}}
 for(const e of controls){
  const n=name(e),r=rect(e),s=css(e),v=clipped(e);
  if(!n.value)finding("control-name",e,"Interactive element has no accessible name.",r,{placeholder:e.getAttribute("placeholder")||null});
  else if(n.source==="title")finding("title-only",e,"Control is named only by a title tooltip.");
  if(!inView(v))continue;
  // A native checkbox/radio label is itself a pointer target, unlike a bare icon.
  const labels=e.matches("input[type=checkbox],input[type=radio]")?[...(e.labels||[])].filter(l=>visible(l)&&l.control===e&&l.querySelectorAll("input,button,select,textarea,a[href]").length<=1):[];
  const target=labels.map(l=>l.getBoundingClientRect()).find(b=>b.width>=24&&b.height>=24)||r;
  if(target.width<23.5||target.height<23.5)finding("target-size",e,"Hit target "+Math.round(target.width)+" × "+Math.round(target.height)+" px.",target,{width:target.width,height:target.height,labelTarget:labels.length>0});
  // Intentional scrolling is not clipping: only non-scrollable ancestors are diagnosed.
  for(let p=e.parentElement;p&&p!==root.parentElement;p=p.parentElement){
   const ps=css(p),pr=rect(p);
   const cx=["hidden","clip"].includes(ps.overflowX),cy=["hidden","clip"].includes(ps.overflowY);
   if((cx&&(r.x<pr.x-3||r.x+r.width>pr.x+pr.width+3)&&p.scrollWidth>p.clientWidth+3)||(cy&&(r.y<pr.y-3||r.y+r.height>pr.y+pr.height+3)&&p.scrollHeight>p.clientHeight+3)){
    // Ignore root viewport and ordinary collapsible/scroll-managed intermediate panes.
    if(!p.matches(".wb-shell,.app,.workspace,.knowledge-workspace,.ar-workspace-page")&&!p.querySelector(".ar-page-body,.editor-scroll,.register-scroll"))finding("unreachable-content",e,"Control extends beyond a non-scrollable clipping ancestor.",r,{ancestor:selector(p)});
    break;
   }
  }
  if(v.width>=8&&v.height>=8&&s.pointerEvents!=="none"){
   const points=[[.5,.5],[.2,.25],[.8,.75]];
   const hits=points.map(([x,y])=>document.elementFromPoint(v.x+v.width*x,v.y+v.height*y));
   if(hits.every(hit=>hit&&!e.contains(hit)&&!hit.contains(e)&&!hit.closest("label")?.contains(e))){
    const table=e.closest("table"),scroll=e.closest(".register-scroll");
    const sameStickyHeader=table&&scroll&&scroll.scrollTop>0&&hits.every(hit=>{const th=hit?.closest("thead th");return th&&th.closest("table")===table&&css(th).position==="sticky";});
    finding(sameStickyHeader?"sticky-occlusion":"covered-control",e,sameStickyHeader?"A sticky header occupies all sampled points at this intentional scroll position. Keyboard reachability is checked separately.":"None of three visible hit-test points reaches the control.",v,{top:hits.map(h=>h?selector(h):null)});
   }
  }
  if((e.matches("button,summary")||e.matches("[role=button],[role=tab]"))&&e.scrollWidth>e.clientWidth+4&&!e.querySelector(".excerpt"))finding("horizontal-clipping",e,"Action content exceeds its horizontal box.",r,{client:e.clientWidth,scroll:e.scrollWidth});
 }
 // Pairwise overlap only among simultaneously visible controls; never compare
 // descendants/ancestors or overlays that are already hidden by a modal.
 const sorted=actionable.map(e=>({e,r:clipped(e)})).sort((a,b)=>a.r.x-b.r.x);
 for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length&&sorted[j].r.x<sorted[i].r.x+sorted[i].r.width-2;j++){
  const a=sorted[i],b=sorted[j];if(a.e.contains(b.e)||b.e.contains(a.e))continue;
  const over=intersect(a.r,b.r);
  if(over.width>3&&over.height>3&&area(over)/Math.min(area(a.r),area(b.r))>.14)finding("control-overlap",b.e,"Hit targets overlap: "+(name(a.e).value||a.e.localName)+" / "+(name(b.e).value||b.e.localName),over,{other:selector(a.e),overlapFraction:area(over)/Math.min(area(a.r),area(b.r))});
 }
 for(const e of displayed){
  const s=css(e),r=rect(e);
  if(e.matches(".wb-shell,.workspace,.ar-page-body,.knowledge-workspace,.editor,.collection,.settings-grid")&&e.scrollWidth>e.clientWidth+4)finding("horizontal-overflow",e,"Working surface exceeds its allocated width.",r,{client:e.clientWidth,scroll:e.scrollWidth});
  if(deep&&e.matches("pre,.source-code,.context-output,.arch-source")&&(e.scrollHeight>e.clientHeight+4||e.scrollWidth>e.clientWidth+4)&&e.tabIndex<0&&!e.querySelector("button,a[href],input,select,textarea,[tabindex='0']"))finding("scrollable-region-focus",e,"Overflowing read-only region has no keyboard focus target.",r,{scrollHeight:e.scrollHeight,scrollWidth:e.scrollWidth});
  if(deep&&s.textOverflow==="ellipsis"&&e.scrollWidth>e.clientWidth+5&&!e.title&&!e.closest("[title],[aria-label]"))finding("clipped-label",e,"Truncated label has no explicit full-text title or accessible name.",r,{scrollWidth:e.scrollWidth,clientWidth:e.clientWidth});
  if(e.matches("input,textarea,select,button")||e.children.length>0||!clean(e.textContent))continue;
  if(e.scrollWidth>e.clientWidth+4&&["hidden","clip"].includes(s.overflowX)&&s.textOverflow!=="ellipsis"&&s.webkitLineClamp==="none")finding("text-clipping",e,"Text exceeds a clipped horizontal box.",r,{client:e.clientWidth,scroll:e.scrollWidth});
 }
 // Contrast for plain, solid backgrounds. Report unknown gradients/images
 // separately rather than inventing a contrast ratio.
 function color(v){const m=v.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);return m?[+m[1],+m[2],+m[3],m[4]===undefined?1:+m[4]]:null;}
 function over(a,b){const alpha=a[3]+b[3]*(1-a[3]);return alpha?[(a[0]*a[3]+b[0]*b[3]*(1-a[3]))/alpha,(a[1]*a[3]+b[1]*b[3]*(1-a[3]))/alpha,(a[2]*a[3]+b[2]*b[3]*(1-a[3]))/alpha,alpha]:[0,0,0,0];}
 function bg(e){let result=[0,0,0,0];for(let n=e;n;n=n.parentElement){const s=css(n);if(s.backgroundImage!=="none"||Number(s.opacity)<.999||s.mixBlendMode!=="normal")return null;const c=color(s.backgroundColor);if(!c)return null;result=over(result,c);if(result[3]>.999)return result;}return over(result,[255,255,255,1]);}
 const lum=c=>c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
 const walker=document.createTreeWalker(activeDialog||root,NodeFilter.SHOW_TEXT);let node,seenText=0,checkedContrast=0;
 const fonts={},colors={},borders={};
 for(const e of displayed){const s=css(e);if(s.borderTopWidth!=="0px")borders[s.borderTopColor]=(borders[s.borderTopColor]||0)+1;}
 while((node=walker.nextNode())&&seenText<maxNodes){
  const e=node.parentElement;if(!e||!visible(e)||!clean(node.textContent)||e.closest("textarea,select,option,pre,code,[aria-hidden=true]")||e.closest(":disabled"))continue;
  const s=css(e),font=parseFloat(s.fontSize);if(font<1)continue;
  const range=document.createRange();range.selectNodeContents(node);const boxes=[...range.getClientRects()].filter(r=>r.width>1&&r.height>1).map(r=>({x:r.x,y:r.y,width:r.width,height:r.height}));
  const visibleBoxes=boxes.filter(b=>area(clipped(e,b))>area(b)*.6);if(!visibleBoxes.length)continue;
  seenText++;const b=visibleBoxes[0];fonts[s.fontSize]=(fonts[s.fontSize]||0)+1;colors[s.color]=(colors[s.color]||0)+1;
  const large=font>=24||(font>=18.66&&parseInt(s.fontWeight)>=700),threshold=large?3:4.5;
  const background=bg(e),foreground=color(s.color);
  if(background&&foreground){
   checkedContrast++;const fg=over(foreground,background),l1=lum(fg),l2=lum(background),ratio=(Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05);
   if(ratio<threshold-.05)finding("text-contrast",e,"Text contrast "+ratio.toFixed(2)+":1; expected "+threshold+":1.",b,{ratio:Number(ratio.toFixed(2)),threshold,foreground:s.color,background:background.slice(0,3).map(Math.round)});
  }else unknownContrast.count++;
  if(font<11)finding("small-text",e,"Text size "+font+" px.",b,{fontSize:font});
  if(deep&&e.matches("p")&&visibleBoxes.some(r=>r.width>font*65)&&clean(node.textContent).length>85)finding("long-line",e,"Long prose line; review reading measure.",b,{fontSize:font,lineWidth:Math.round(b.width)});
 }
 const heading=[...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(e=>visible(e));let previous=0;
 for(const e of heading){const level=+e.localName[1];if(previous&&level>previous+1)finding("heading-order",e,"Heading level jumps from "+previous+" to "+level+".");previous=level;}
 const toolbars=[...root.querySelectorAll(".actions,.editor-toolbar,.context-tools,.context-controls,.page-tabs,.top-actions,.github-connect,.cell-actions")].filter(e=>visible(e)&&inView(clipped(e)));
 const regions=[];
 for(const e of toolbars){
  const r=rect(e),items=[...e.querySelectorAll("button,input,select")].filter(v=>visible(v)&&area(clipped(v))>4&&!v.disabled);
  if(!items.length)continue;const primary=items.filter(v=>v.matches("[data-variant=primary]")),rows=[];
  for(const item of items){const b=rect(item);let row=rows.find(y=>Math.abs(y.y-b.y)<8);if(!row){row={y:b.y,items:[]};rows.push(row);}row.items.push(b);}
  const density=items.length*10000/Math.max(1,area(r));
  regions.push({selector:selector(e),type:"toolbar",rect:round(r),controls:items.length,primary:primary.length,rows:rows.length,controlsPer10000px:Number(density.toFixed(2))});
  if(items.length>=8||items.length>=5&&density>2.8)finding("toolbar-density",e,items.length+" active controls in a single toolbar.",r,{controls:items.length,density:Number(density.toFixed(2))});
  if(primary.length>1)finding("primary-competition",e,primary.length+" primary actions compete in the same toolbar.",r,{primary:primary.length});
  if(rows.length>1&&items.length>=4)finding("toolbar-wrap",e,"Toolbar wraps into "+rows.length+" rows.",r,{rows:rows.length,controls:items.length});
  if(deep)for(const row of rows){const a=row.items.sort((a,b)=>a.x-b.x);for(let i=1;i<a.length;i++){const gap=a[i].x-a[i-1].x-a[i-1].width;if(gap>96&&gap>r.width*.23&&a.length>=3)finding("toolbar-gap",e,"Large internal toolbar gap ("+Math.round(gap)+" px).",r,{gap:Math.round(gap)});}}
 }
 for(const e of displayed.filter(e=>e.matches(".metadata,.arch-fields,.settings-grid,.grant-form,.record-properties"))){
  const children=[...e.children].filter(visible).map(v=>({e:v,r:rect(v)}));
  for(let i=0;i<children.length;i++)for(let j=i+1;j<children.length;j++){
   const a=children[i],b=children[j];if(Math.abs(a.r.y-b.r.y)>3&&Math.abs(a.r.y-b.r.y)<22&&Math.abs(a.r.x-b.r.x)>a.r.width*.65)finding("field-alignment",b.e,"Adjacent field starts differ by "+Math.round(Math.abs(a.r.y-b.r.y))+" px.",b.r,{other:selector(a.e)});
  }
 }
 if(deep)for(const e of displayed.filter(e=>e.matches(".editor-scroll,.ar-page-body,.arch-detail,.docs-detail,.collab-detail,.repository-preview,.register-main,.context-connection,.settings-section,.notes-list,.arch-list,.docs-list,.collab-list,.register-scroll"))){
  const r=clipped(e),s=css(e);if(r.width<90||r.height<40)continue;
  const populated=[...e.querySelectorAll("button,input,textarea,select,p,h1,h2,h3,pre,table,.source-code")].filter(v=>visible(v)&&area(clipped(v))>4);
  const candidates=populated.map(v=>intersect(rect(v),r)).filter(v=>area(v)>0);
  let covered=0,total=0;
  // Coarse union occupancy, not sum of nested rectangles. Transparent text
  // boxes are only a rough proxy, not a measure of actual painted pixels.
  for(let y=r.y+8;y<r.y+r.height;y+=16)for(let x=r.x+8;x<r.x+r.width;x+=16){total++;if(candidates.some(c=>x>=c.x&&x<=c.x+c.width&&y>=c.y&&y<=c.y+c.height))covered++;}
  const occupancy=total?covered/total:0;
  regions.push({selector:selector(e),type:"surface",rect:round(r),controls:populated.length,occupancy:Number(occupancy.toFixed(3)),scrollDepth:e.clientHeight?Number((e.scrollHeight/e.clientHeight).toFixed(2)):null});
  if(["auto","scroll"].includes(s.overflowY)&&e.scrollHeight>e.clientHeight+20&&r.height<100&&populated.length>=3)finding("tiny-scroll-region",e,"Populated scroll area is only "+Math.round(r.height)+" px tall.",r,{scrollHeight:e.scrollHeight,clientHeight:e.clientHeight});
  if(populated.length>=5&&r.width>400&&r.height>220&&occupancy<.22&&!e.matches(".notes-list,.arch-list,.docs-list,.collab-list,.register-scroll"))finding("unused-surface",e,"Only "+Math.round(occupancy*100)+"% coarse occupancy in a populated working region.",r,{occupancy:Number(occupancy.toFixed(3)),sampled:total});
 }
 return {viewport:{width:innerWidth,height:innerHeight},theme:root.getAttribute("data-wb-theme")||"unknown",activePage:root.querySelector(".ar-workspace-page")?.getAttribute("aria-label")||"Knowledge / startup",coverage:{domNodes:list.length,inspectedNodes:elements.length,nodeLimit:maxNodes,truncated:list.length>maxNodes,controls:controls.length,visibleControls:actionable.length,textRuns:seenText,contrastChecked:checkedContrast,contrastUnknown:unknownContrast.count,findingsTruncated:Object.values(counts).reduce((a,b)=>a+b,0)>findings.length},metrics:{fonts,colors,borders,regions},counts,findings};
}
export function normalizeFinding(f){const [severity,remediation]=RULES[f.rule]||["warning","Inspect this finding manually."];return{...f,severity:f.severity||severity,remediation:f.remediation||remediation};}
export async function inspect(page,options={}){
 const t=performance.now();
 const data=await page.evaluate(analyzeDom,{deep:!!options.deep,maxNodes:options.deep?9000:3500,maxFindings:options.deep?400:160});
 data.findings=data.findings.map(normalizeFinding);data.durationMs=Math.round(performance.now()-t);return data;
}
export async function keyboardAudit(page,{max=45}={}){
 const findings=[],steps=[],seen=new Set();
 // Do not alter focus programmatically; observe real Tab navigation. Caller
 // runs this after capturing stable UI and may restore focus/scroll by reload.
 for(let i=0;i<max;i++){
  await page.keyboard.press("Tab");
  const x=await page.evaluate(()=>{
   const e=document.activeElement;if(!e||e===document.body)return null;
   const r=e.getBoundingClientRect(),s=getComputedStyle(e),cx=Math.max(0,Math.min(innerWidth-1,r.x+r.width/2)),cy=Math.max(0,Math.min(innerHeight-1,r.y+r.height/2)),top=document.elementFromPoint(cx,cy);
   const id=e.id?"#"+CSS.escape(e.id):e.localName+"["+Array.from(e.classList).join(".")+"]";
   const label=(e.getAttribute("aria-label")||e.labels?.[0]?.innerText||e.innerText||e.title||e.localName).slice(0,120);
   const identity=[id,label,Math.round(r.x),Math.round(r.y)].join("|");
   return{selector:id,element:label,identity,rect:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)},obscured:r.bottom<1||r.right<1||r.y>=innerHeight||r.x>=innerWidth||!top||(!e.contains(top)&&!top.contains(e)),indicator:s.outlineStyle!=="none"&&parseFloat(s.outlineWidth)>0||s.boxShadow!=="none"||!!e.closest(".wb-search-control:focus-within")&&getComputedStyle(e.closest(".wb-search-control")).boxShadow!=="none",focusVisible:e.matches(":focus-visible")};
  });
  if(!x)continue;steps.push(x);
  if(x.obscured)findings.push(normalizeFinding({rule:"focus-obscured",selector:x.selector,element:x.element,rect:x.rect,message:"Tab focus is obscured or outside viewport."}));
  if(!x.indicator&&x.focusVisible)findings.push(normalizeFinding({rule:"focus-indicator",selector:x.selector,element:x.element,rect:x.rect,message:"No obvious outline or shadow detected; verify focus style manually."}));
  if(seen.has(x.identity)){if(i<4)findings.push(normalizeFinding({rule:"keyboard-cycle",selector:x.selector,element:x.element,rect:x.rect,message:"Focus returned to the same target early; inspect keyboard order."}));break;}
  seen.add(x.identity);
 }
 return{steps,findings};
}
const escape=s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const safe=s=>String(s).replace(/[^a-zA-Z0-9._-]/g,"-").slice(0,150);
const rank={error:0,warning:1,review:2};
export class AuditReport{
 constructor(directory,{profile="deep",source="fixture",commit=process.env.GITHUB_SHA||"local"}={}){
  this.directory=resolve(directory);this.meta={version:VERSION,profile,source,commit,createdAt:new Date().toISOString(),note:"Observed defects and heuristic review prompts, not aesthetic certification. No automatic baseline acceptance."};this.states=[];this.errors=[];this.journeys=[];
 }
 async capture(page,label,{deep=this.meta.profile==="deep",keyboard=false,extra=[],latencyMs=null,axeSource=null}={}){
  await mkdir(this.directory,{recursive:true});
  // Stable layout frame, no injected styles or UI mutation.
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const s=await inspect(page,{deep});s.id=safe(String(this.states.length+1).padStart(3,"0")+"-"+label);s.label=label;s.source=this.meta.source;s.latencyMs=latencyMs;
  const png=s.id+".png";await page.screenshot({path:join(this.directory,png),animations:"disabled",scale:"css"});s.screenshot=png;
  if(axeSource){
   try{
    if(!await page.evaluate(()=>!!window.axe))await page.addScriptTag({content:axeSource});
    const result=await page.evaluate(async()=>{const v=await window.axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","best-practice"]}});return{version:v.testEngine.version,passes:v.passes.length,incomplete:v.incomplete.map(x=>({id:x.id,nodes:x.nodes.length})),violations:v.violations.map(x=>({id:x.id,impact:x.impact,description:x.description,help:x.help,helpUrl:x.helpUrl,nodes:x.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))};});
    s.axe=result;
    for(const a of result.violations)for(const n of a.nodes.slice(0,20))s.findings.push(normalizeFinding({rule:"axe",severity:a.impact==="critical"||a.impact==="serious"?"error":"warning",selector:n.target.join(" > "),element:a.id,message:a.help+": "+n.summary,rect:null,evidence:{impact:a.impact,helpUrl:a.helpUrl},remediation:a.help}));
   }catch(e){this.errors.push({state:label,stage:"axe",message:String(e)});}
  }
  if(keyboard){s.keyboard=await keyboardAudit(page);s.findings.push(...s.keyboard.findings);}
  s.findings.push(...extra.map(normalizeFinding));
  if(latencyMs!==null&&latencyMs>900)s.findings.push(normalizeFinding({rule:"navigation-latency",selector:"",element:label,message:"Navigation/action to expected DOM state took "+Math.round(latencyMs)+" ms.",rect:null,evidence:{latencyMs}}));
  s.findings.sort((a,b)=>rank[a.severity]-rank[b.severity]);this.states.push(s);
  // One portable, passive evidence manifest per capture. The PNG remains a sibling.
  const bytes=await readFile(join(this.directory,png));
  const evidence={format:"architect.ux.capture.v1",commit:this.meta.commit,source:this.meta.source,createdAt:this.meta.createdAt,label:s.label,theme:s.theme,viewport:s.viewport,screenshot:png,sha256:createHash("sha256").update(bytes).digest("hex"),findings:s.findings.slice(0,20).map(f=>({severity:f.severity,rule:f.rule,message:String(f.message).slice(0,300)}))};
  await writeFile(join(this.directory,png.replace(/\.png$/,".evidence.json")),JSON.stringify(evidence,null,2));
  await this.write();return s;
 }
 async write(){
  await mkdir(this.directory,{recursive:true});
  const summary={states:this.states.length,errors:this.errors.length,findings:{error:0,warning:0,review:0},rules:{},truncatedStates:0};
  for(const s of this.states){if(s.coverage.truncated||s.coverage.findingsTruncated)summary.truncatedStates++;for(const f of s.findings){summary.findings[f.severity]=(summary.findings[f.severity]||0)+1;summary.rules[f.rule]=(summary.rules[f.rule]||0)+1;}}
  // Group by exact rule and element location (with text as a disambiguator).
  // Occurrences remain available: grouping is a triage aid, not a bug count.
  const groups=new Map();
  for(const s of this.states)for(const f of s.findings){
   const key=[f.rule,f.selector,f.element,f.rule==="axe"?f.message.split(":")[0]:""].join("|");
   let g=groups.get(key);if(!g){g={rule:f.rule,severity:f.severity,element:f.element,selector:f.selector,remediation:f.remediation,occurrences:0,states:[]};groups.set(key,g);}
   if(rank[f.severity]<rank[g.severity])g.severity=f.severity;
   g.occurrences++;if(!g.states.includes(s.id))g.states.push(s.id);
  }
  const triage=[...groups.values()].sort((a,b)=>rank[a.severity]-rank[b.severity]||b.occurrences-a.occurrences);
  const payload={...this.meta,summary,triage,journeys:this.journeys,executionErrors:this.errors,states:this.states};
  await writeFile(join(this.directory,"report.json"),JSON.stringify(payload,null,2));
  const html=this.states.map(s=>{
   const boxes=s.findings.map((f,i)=>f.rect&&f.rect.width>0&&f.rect.height>0?'<a href="#'+s.id+'-'+i+'" aria-label="Finding '+(i+1)+'"><rect x="'+Math.max(0,f.rect.x)+'" y="'+Math.max(0,f.rect.y)+'" width="'+Math.min(s.viewport.width,Math.max(3,f.rect.width))+'" height="'+Math.min(s.viewport.height,Math.max(3,f.rect.height))+'" class="'+f.severity+'"/><text x="'+Math.max(3,Math.min(s.viewport.width-25,f.rect.x))+'" y="'+Math.max(13,Math.min(s.viewport.height-3,f.rect.y+12))+'">'+(i+1)+'</text></a>':"").join("");
   const rows=s.findings.map((f,i)=>'<tr id="'+s.id+'-'+i+'"><td>'+ (i+1)+'</td><td class="'+f.severity+'">'+escape(f.severity)+'</td><td><b>'+escape(f.rule)+'</b><br>'+escape(f.message)+'<br><small>'+escape(f.element)+'</small></td><td><code>'+escape(f.selector)+'</code><br>'+escape(f.remediation)+'<details><summary>Evidence</summary><pre>'+escape(JSON.stringify(f.evidence||{},null,2))+'</pre></details></td></tr>').join("");
   return '<section id="'+s.id+'"><h2>'+escape(s.label)+'</h2><p>'+escape(s.source)+' · '+escape(s.theme)+' · '+s.viewport.width+' × '+s.viewport.height+' · '+s.findings.length+' findings · '+s.durationMs+' ms inspection</p><div class="capture"><img src="'+escape(s.screenshot)+'" alt="Captured renderer"><svg viewBox="0 0 '+s.viewport.width+' '+s.viewport.height+'" aria-label="Numbered diagnostic positions">'+boxes+'</svg></div><p><a href="'+escape(s.screenshot)+'">Original screenshot</a>'+ (s.diff?' · <a href="'+escape(s.diff.image)+'">Pixel diff</a>':"")+'</p><details><summary>Coverage and metrics</summary><pre>'+escape(JSON.stringify({coverage:s.coverage,metrics:s.metrics,latencyMs:s.latencyMs,keyboard:s.keyboard?.steps,axe:s.axe?.incomplete,diff:s.diff},null,2))+'</pre></details><table><thead><tr><th>#</th><th>Severity</th><th>Finding</th><th>Location and remediation</th></tr></thead><tbody>'+rows+'</tbody></table></section>';
  }).join("");
  const triageHtml=triage.map(g=>"<tr><td class=\""+g.severity+"\">"+escape(g.severity)+"</td><td>"+escape(g.rule)+"<br>"+escape(g.element)+"</td><td><code>"+escape(g.selector)+"</code><br>"+escape(g.remediation)+"</td><td>"+g.occurrences+" · "+g.states.map(id=>"<a href=\"#"+id+"\">"+escape(id)+"</a>").join(", ")+"</td></tr>").join("");
  const index=this.states.map(s=>'<li><a href="#'+s.id+'">'+escape(s.label)+'</a> ('+s.findings.length+')</li>').join("");
  await writeFile(join(this.directory,"index.html"),'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src \'self\'; style-src \'unsafe-inline\'"><title>Architect UX diagnostics</title><style>*{box-sizing:border-box}body{font:14px/1.5 system-ui,sans-serif;background:#f7f8fa;color:#202630;margin:0;padding:24px}main{max-width:1450px;margin:auto}h1,h2{letter-spacing:-.03em}section{margin:40px 0;border-top:1px solid #ccd3de;padding-top:20px}a{color:#254da9}.capture{position:relative;max-width:1200px;background:#fff}.capture img{width:100%;display:block}.capture svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.capture svg a{pointer-events:auto}.capture rect{fill:none;stroke-width:2;vector-effect:non-scaling-stroke}.capture text{font:bold 12px system-ui;paint-order:stroke;stroke:white;stroke-width:3px;fill:#18181b}.capture rect.error{stroke:#d92d20}.capture rect.warning{stroke:#c57600}.capture rect.review{stroke:#2563eb;stroke-dasharray:6 4}.error{color:#b42318}.warning{color:#8f5200}.review{color:#2451a6}table{width:100%;border-collapse:collapse;background:white}td,th{text-align:left;vertical-align:top;padding:9px;border-bottom:1px solid #dde2ea}code,pre{white-space:pre-wrap;overflow-wrap:anywhere}pre{background:#e8ecf1;padding:10px}small{color:#535d6b}tr:target{background:#fff0d9}nav ul{columns:2}details{margin:7px 0}summary{cursor:pointer}</style><main><h1>Architect UX diagnostics</h1><p>'+escape(this.meta.commit)+' · '+escape(this.meta.profile)+' · '+escape(this.meta.source)+'</p><p>'+summary.states+' states · '+summary.findings.error+' errors · '+summary.findings.warning+' warnings · '+summary.findings.review+' review prompts · '+summary.errors+' execution errors</p><p>These are observed findings, not an aesthetic score. Review prompts depend on context. Repeated findings across sizes/themes are not unique defects. Screenshots contain synthetic test data only.</p><details open><summary>Rule totals / execution status / journeys</summary><pre>'+escape(JSON.stringify({summary,executionErrors:this.errors,journeys:this.journeys},null,2))+'</pre></details><details><summary>Grouped triage ('+triage.length+' location groups)</summary><table><thead><tr><th>Severity</th><th>Rule</th><th>Location and remediation</th><th>Occurrences</th></tr></thead><tbody>'+triageHtml+'</tbody></table></details><nav><ul>'+index+'</ul></nav>'+html+'</main></html>');
  return summary;
 }
}
// Explicitly supplied baseline only. Pixel difference is evidence, not a defect.
// Decode in a separate blank browser page so the application is never modified.
export async function compareBaseline(report,browser,baselineDirectory){
 const prior=JSON.parse(await readFile(join(baselineDirectory,"report.json"),"utf8"));
 if(prior.version!==VERSION||prior.source!==report.meta.source)throw Error("Incompatible baseline report source/version");
 const page=await browser.newPage();
 try{for(const s of report.states){
  const before=prior.states.find(v=>v.label===s.label&&v.theme===s.theme&&v.viewport.width===s.viewport.width&&v.viewport.height===s.viewport.height);
  if(!before){s.diff={status:"no matching reference"};continue;}
  if(basename(before.screenshot)!==before.screenshot||!before.screenshot.endsWith(".png"))throw Error("Invalid baseline screenshot path");
  const b64=async p=>"data:image/png;base64,"+(await readFile(p)).toString("base64");
  const result=await page.evaluate(async({a,b})=>{
   const load=async src=>{const img=new Image();img.src=src;await img.decode();return img;},[x,y]=await Promise.all([load(a),load(b)]);
   if(x.width!==y.width||x.height!==y.height)return{status:"different pixel dimensions"};
   const canvas=document.createElement("canvas");canvas.width=x.width;canvas.height=x.height;const c=canvas.getContext("2d",{willReadFrequently:true});
   c.drawImage(x,0,0);const one=c.getImageData(0,0,x.width,x.height);c.drawImage(y,0,0);const two=c.getImageData(0,0,y.width,y.height);let changed=0;
   for(let i=0;i<one.data.length;i+=4){const d=Math.max(Math.abs(one.data[i]-two.data[i]),Math.abs(one.data[i+1]-two.data[i+1]),Math.abs(one.data[i+2]-two.data[i+2]));if(d>16){changed++;two.data[i]=230;two.data[i+1]=35;two.data[i+2]=35;}else{const v=Math.round((two.data[i]+two.data[i+1]+two.data[i+2])/3*.45+140);two.data[i]=two.data[i+1]=two.data[i+2]=v;}}
   c.putImageData(two,0,0);return{status:"compared",changedPixels:changed,ratio:changed/(x.width*x.height),png:canvas.toDataURL("image/png").split(",")[1]};
  },{a:await b64(join(baselineDirectory,before.screenshot)),b:await b64(join(report.directory,s.screenshot))});
  if(result.png){const file=s.id+"-diff.png";await writeFile(join(report.directory,file),Buffer.from(result.png,"base64"));delete result.png;s.diff={...result,image:file};if(result.ratio>.01)s.findings.push(normalizeFinding({rule:"visual-change",selector:"",element:s.label,message:(result.ratio*100).toFixed(2)+"% pixels differ from the selected reference (channel tolerance 16).",rect:null,evidence:{baselineCommit:prior.commit,ratio:result.ratio}}));}else s.diff=result;
 }}finally{await page.close();}
 await report.write();
}
