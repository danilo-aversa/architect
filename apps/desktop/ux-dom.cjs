const RULES={
 "spatial-contract":["error","Align the rendered slots with the pinned layout contract."],
 "spatial-contract-unavailable":["review","Resolve the layout contract or its ownership before claiming conformance."],
 "invalid-geometry":["error","Give interactive controls finite positive layout geometry."],
 "keyboard-reachability":["warning","Provide a keyboard path or an explicit composite keyboard interaction."],
 "control-name":["error","Give the control an accessible name; a tooltip alone is insufficient."],
 "title-only":["warning","Provide an explicit accessible name, not only a title."],
 "target-size":["warning","Use a usable target of at least 24 × 24 CSS px, or document a justified compact exception."],
 "control-overlap":["error","Separate overlapping hit targets; verify the topmost target is the intended control."],
 "covered-control":["error","Remove the overlay or clipping that prevents this visible control from receiving pointer input."],
 "sticky-occlusion":["review","A sticky table header intentionally covers scrolled rows. Verify scrolling and keyboard navigation can reveal the target."],
 "horizontal-clipping":["error","Allow wrapping, shrink the item, or make the horizontal scrolling region explicit."],
 "text-overlap":["warning","Separate intersecting text lines; review actual painted text and intentional overlay exceptions."],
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
function analyzeDom({deep=false,maxNodes=5000,maxFindings=250,canonicalPrototype=false,presentationOnly=false,qualityTargets=[],spatial=null,semantic=false}={},observeQuality,observeSpatial){
 const outerDocument=globalThis.document;
 const viewportFrame=canonicalPrototype?outerDocument.querySelector('.design-viewer iframe[title="Composition viewport"]'):null;
 if(canonicalPrototype&&(!viewportFrame?.contentDocument?.querySelector(".composition-preview-root")||!viewportFrame.contentWindow))throw Error("Canonical prototype is not mounted");
 const document=viewportFrame?.contentDocument||outerDocument;
 const view=document.defaultView;
 const {Element,HTMLElement,NodeFilter,CSS,innerWidth,innerHeight}=view;
 const getComputedStyle=view.getComputedStyle.bind(view);
 const documentRoot=document.querySelector(".wb-shell")||document.body;
 const root=presentationOnly?documentRoot.querySelector(".design-viewer:popover-open .studio-frame"):documentRoot;
 if(!root)throw Error("Saved presentation is not mounted");
 const findings=[],keys=new Set(),counts={},unknownContrast={count:0};
 const styleCache=new WeakMap(),rectCache=new WeakMap();
 const css=e=>{let s=styleCache.get(e);if(!s){s=getComputedStyle(e);styleCache.set(e,s);}return s;};
 const rect=e=>{let r=rectCache.get(e);if(!r){const b=e.getBoundingClientRect();r={x:b.x,y:b.y,width:b.width,height:b.height};rectCache.set(e,r);}return r;};
 const area=r=>Math.max(0,r.width)*Math.max(0,r.height);
 const intersect=(a,b)=>{const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y);return{x,y,width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-x),height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-y)};};
 const windowBounds={x:0,y:0,width:innerWidth,height:innerHeight};
 const vp=presentationOnly?intersect(windowBounds,rect(root)):windowBounds;
 const inView=r=>area(intersect(r,vp))>1;
 const round=r=>({x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)});
 const exclusions={overlay:0,scroll:0,truncation:0};
 // An open, positioned semantic popup intentionally covers the background.
 // Still check the controls within that same popup against each other.
 const overlay=e=>{
  const layer=e?.closest('[role=menu],[role=listbox],[role=tooltip],dialog[open],[popover]:popover-open');
  return layer&&(["fixed","absolute"].includes(css(layer).position)||layer.matches(":popover-open,:modal"))?layer:null;
 };
 const separateLayers=(a,b)=>{if(overlay(a)===overlay(b))return false;exclusions.overlay++;return true;};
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
 function clipped(e,r=rect(e),includeViewport=true,includeSelf=false){
  let b=includeViewport?intersect(r,vp):{...r};
  // Range rectangles can extend beyond the element that clips its own text.
  for(let p=includeSelf?e:e.parentElement;p&&p!==root.parentElement;p=p.parentElement){
   const s=css(p);if(p===e&&s.display==="inline")continue;
   const q=rect(p);const x=!["visible","unset"].includes(s.overflowX),y=!["visible","unset"].includes(s.overflowY);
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
  const source=e.closest("[data-architect-id]"),instance=e.closest("[data-architect-instance]")?.getAttribute("data-architect-instance");
  const target=source?{anchor:clean(source.getAttribute("data-architect-id")),instance:instance?clean(instance):undefined,relation:source===e?"self":"ancestor"}:undefined;
  findings.push({rule:id,target,selector:where,element:clean(name(e).value||e.innerText||e.textContent||e.localName),message,rect:round(box),evidence,...(severity?{severity}:{})});
 }
 const list=[...root.querySelectorAll("*")],elements=list.slice(0,maxNodes).filter(e=>e instanceof HTMLElement&&visible(e)),controls=elements.filter(e=>e.matches("button,input:not([type=hidden]),select,textarea,a[href],summary,[role=button],[role=tab],[role=checkbox],[role=switch]")&&!e.disabled&&e.getAttribute("aria-disabled")!=="true");
 let geometryChecked=0,targetSizeChecked=0,hitTested=0;
 for(const e of list.slice(0,maxNodes)){
  if(!e.matches("button,input:not([type=hidden]),select,textarea,a[href],[role=button]")||ignored(e)||!e.checkVisibility({opacityProperty:true,visibilityProperty:true})||e.disabled||e.closest("details:not([open])")||activeDialog&&!activeDialog.contains(e))continue;
  const r=rect(e);geometryChecked++;
  if(!Object.values(r).every(Number.isFinite)||r.width<=0||r.height<=0)finding("invalid-geometry",e,"Control has an empty or non-finite layout box.",r,{width:r.width,height:r.height});
 }
 const actionable=controls.filter(e=>area(clipped(e))>4);
 const displayed=elements.filter(e=>area(clipped(e))>4);
 const ids=new Map();
 for(const e of elements){if(e.id){if(ids.has(e.id))finding("duplicate-id",e,"Duplicate DOM ID: "+e.id);else ids.set(e.id,e);}}
 for(const e of controls){
  const n=name(e),r=rect(e),s=css(e),v=clipped(e);
  if(!n.value)finding("control-name",e,"Interactive element has no accessible name.",r,{placeholder:e.getAttribute("placeholder")||null});
  else if(n.source==="title")finding("title-only",e,"Control is named only by a title tooltip.");
  if(e.tabIndex<0&&!e.closest('[role=menu],[role=listbox],[role=tablist],[role=grid],[role=tree],[role=toolbar],[role=radiogroup]')&&!e.matches('[role=menuitem],[role=tab],[role=option]'))finding("keyboard-reachability",e,"Control is outside the sequential Tab order. Check for an alternative keyboard path.",r,{tabIndex:e.tabIndex});
  if(!inView(v)){
   if(inView(r)&&!area(clipped(e,r,false))){
    for(let n=e.parentElement;n&&n!==root.parentElement;n=n.parentElement){
     if(["auto","scroll"].includes(css(n).overflowY)||["auto","scroll"].includes(css(n).overflowX)){exclusions.scroll++;break;}
     if(["hidden","clip"].includes(css(n).overflowY)||["hidden","clip"].includes(css(n).overflowX)){
      if(!area(intersect(r,rect(n)))){finding("unreachable-content",e,"Control is wholly clipped by a non-scrollable ancestor.",r,{ancestor:selector(n)});break;}
     }
    }
   }
   continue;
  }
  // A native checkbox/radio label is itself a pointer target, unlike a bare icon.
  const labels=e.matches("input[type=checkbox],input[type=radio]")?[...(e.labels||[])].filter(l=>visible(l)&&l.control===e&&l.querySelectorAll("input,button,select,textarea,a[href]").length<=1):[];
  const target=labels.map(l=>l.getBoundingClientRect()).find(b=>b.width>=24&&b.height>=24)||r;
  targetSizeChecked++;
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
   hitTested++;
   const points=[[.5,.5],[.2,.25],[.8,.75]];
   const hits=points.map(([x,y])=>document.elementFromPoint(v.x+v.width*x,v.y+v.height*y));
   if(hits.every(hit=>hit&&!e.contains(hit)&&!hit.contains(e)&&!hit.closest("label")?.contains(e))){
    if(hits.every(hit=>overlay(hit)&&separateLayers(e,hit)))continue;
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
  if(over.width>3&&over.height>3&&area(over)/Math.min(area(a.r),area(b.r))>.14&&!separateLayers(a.e,b.e))finding("control-overlap",b.e,"Hit targets overlap: "+(name(a.e).value||a.e.localName)+" / "+(name(b.e).value||b.e.localName),over,{other:selector(a.e),overlapFraction:area(over)/Math.min(area(a.r),area(b.r))});
 }
 // querySelectorAll excludes its root. A document, or a clipped app shell,
 // may overflow even when every descendant has room for its own content.
 const page=document.scrollingElement||document.documentElement;
 if(!presentationOnly&&page.scrollWidth>innerWidth+4){
  finding("horizontal-overflow",root,"Document exceeds viewport width.",rect(root),{client:innerWidth,scroll:page.scrollWidth});
 }else if(root.matches(".wb-shell")&&root.clientWidth>0&&root.scrollWidth>root.clientWidth+4&&!["auto","scroll"].includes(css(root).overflowX)){
  finding("horizontal-overflow",root,"Working surface exceeds its allocated width.",rect(root),{client:root.clientWidth,scroll:root.scrollWidth});
 }
 for(const e of displayed){
  const s=css(e),r=rect(e);
  if(e.matches(".wb-shell,.workspace,.ar-page-body,.knowledge-workspace,.editor,.collection,.settings-grid")&&e.scrollWidth>e.clientWidth+4)finding("horizontal-overflow",e,"Working surface exceeds its allocated width.",r,{client:e.clientWidth,scroll:e.scrollWidth});
  if(deep&&e.matches("pre,.source-code,.context-output,.arch-source")&&(e.scrollHeight>e.clientHeight+4||e.scrollWidth>e.clientWidth+4)&&e.tabIndex<0&&!e.querySelector("button,a[href],input,select,textarea,[tabindex='0']"))finding("scrollable-region-focus",e,"Overflowing read-only region has no keyboard focus target.",r,{scrollHeight:e.scrollHeight,scrollWidth:e.scrollWidth});
  if(s.textOverflow==="ellipsis"&&e.scrollWidth>e.clientWidth+5&&e.closest("[title],[aria-label]"))exclusions.truncation++;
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
 const fonts={},colors={},borders={},textBoxes=[];let textBoxesTruncated=false;
 for(const e of displayed){const s=css(e);if(s.borderTopWidth!=="0px")borders[s.borderTopColor]=(borders[s.borderTopColor]||0)+1;}
 while((node=walker.nextNode())&&seenText<maxNodes){
  const e=node.parentElement;if(!e||!visible(e)||!clean(node.textContent)||e.closest("textarea,select,option,pre,code,[aria-hidden=true]")||e.closest(":disabled"))continue;
  const s=css(e),font=parseFloat(s.fontSize);if(font<1)continue;
  const range=document.createRange();range.selectNodeContents(node);const boxes=[...range.getClientRects()].filter(r=>r.width>1&&r.height>1).map(r=>({x:r.x,y:r.y,width:r.width,height:r.height}));
  // DOM Range also returns the unpainted lines beyond a line clamp. Text
  // starts inside its own overflow box, unlike the control's border box.
  const visibleBoxes=boxes.map(box=>({box,painted:clipped(e,box,true,true)}))
   .filter(({box,painted})=>area(painted)>area(box)*.6).map(v=>v.painted);
  if(!visibleBoxes.length)continue;
  seenText++;const b=visibleBoxes[0];
  // Retain visible line fragments rather than enclosing element boxes.
  for(const box of visibleBoxes){if(textBoxes.length>=4000){textBoxesTruncated=true;break;}if(area(box)>4)textBoxes.push({e,node,r:box,font,text:clean(node.textContent)});}
  fonts[s.fontSize]=(fonts[s.fontSize]||0)+1;colors[s.color]=(colors[s.color]||0)+1;
  const large=font>=24||(font>=18.66&&parseInt(s.fontWeight)>=700),threshold=large?3:4.5;
  const background=bg(e),foreground=color(s.color);
  if(background&&foreground){
   checkedContrast++;const fg=over(foreground,background),l1=lum(fg),l2=lum(background),ratio=(Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05);
   if(ratio<threshold-.05)finding("text-contrast",e,"Text contrast "+ratio.toFixed(2)+":1; expected "+threshold+":1.",b,{ratio:Number(ratio.toFixed(2)),threshold,foreground:s.color,background:background.slice(0,3).map(Math.round)});
  }else unknownContrast.count++;
  if(font<11)finding("small-text",e,"Text size "+font+" px.",b,{fontSize:font});
  if(deep&&e.matches("p")&&visibleBoxes.some(r=>r.width>font*65)&&clean(node.textContent).length>85)finding("long-line",e,"Long prose line; review reading measure.",b,{fontSize:font,lineWidth:Math.round(b.width)});
 }
 // Range rectangles are font boxes, not exact glyph coverage. Use a
 // conservative intersection threshold and ignore intentionally obscured runs.
 // A warning prompts visual review; it is not a glyph-level proof of failure.
 const runs=textBoxes.sort((a,b)=>a.r.y-b.r.y),pairs=new Set();
 function exposed(run){const r=run.r;return [[.15,.5],[.5,.5],[.85,.5]].some(([x,y])=>{const hit=document.elementFromPoint(r.x+r.width*x,r.y+r.height*y);return hit&&(hit===run.e||run.e.contains(hit)||hit.contains(run.e));});}
 let comparisons=0,overlapTruncated=false;
 for(let i=0;i<runs.length&&!overlapTruncated;i++)for(let j=i+1;j<runs.length&&runs[j].r.y<runs[i].r.y+runs[i].r.height;j++){
  if(++comparisons>100000){overlapTruncated=true;break;}
  const a=runs[i],b=runs[j];
  if(a.node===b.node&&Math.abs(a.r.y-b.r.y)<1)continue;
  const over=intersect(a.r,b.r),fraction=area(over)/Math.min(area(a.r),area(b.r));
  if(over.width<Math.max(4,Math.min(a.font,b.font)*.4)||over.height<Math.max(3,Math.min(a.r.height,b.r.height)*.3)||fraction<.20)continue;
  // Transparent normal-flow siblings can paint over one another even when hit-testing
  // returns only the later box. Filter occlusion only for separately positioned layers.
  const layer=e=>{for(let n=e;n&&n!==root.parentElement;n=n.parentElement)if(["absolute","fixed","sticky"].includes(css(n).position))return n;return null;};
  if(separateLayers(a.e,b.e))continue;
  if(layer(a.e)!==layer(b.e)&&(!exposed(a)||!exposed(b)))continue;
  const pair=[selector(a.e),selector(b.e)].sort().join("|");if(pairs.has(pair))continue;pairs.add(pair);
  finding("text-overlap",b.e,"Visible text fragments intersect: "+a.text.slice(0,70)+" / "+b.text.slice(0,70),over,{other:selector(a.e),first:a.text,second:b.text,overlapFraction:Number(fraction.toFixed(3)),firstRect:round(a.r),secondRect:round(b.r)});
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
 const sparse=new Map();
 if(deep)for(const e of displayed.filter(e=>e.matches(".editor-scroll,.ar-page-body,.arch-detail,.docs-detail,.collab-detail,.repository-preview,.register-main,.context-connection,.settings-section,.notes-list,.arch-list,.docs-list,.collab-list,.register-scroll"))){
  const r=clipped(e),s=css(e);if(r.width<90||r.height<40)continue;
  const populated=[...e.querySelectorAll("button,input,textarea,select,p,h1,h2,h3,pre,table,.source-code")].filter(visible).map(v=>clipped(v)).filter(box=>area(box)>4);
  // A design preview or graph can occupy the working area with very few text controls.
  const media=[...e.querySelectorAll("img,video,canvas,iframe,webview,.studio-frame")].filter(visible).map(v=>clipped(v));
  const candidates=[...populated,...media].map(box=>intersect(box,r)).filter(v=>area(v)>0);
  let covered=0,total=0;
  // Coarse union occupancy, not sum of nested rectangles. Transparent text
  // boxes are only a rough proxy, not a measure of actual painted pixels.
  for(let y=r.y+8;y<r.y+r.height;y+=16)for(let x=r.x+8;x<r.x+r.width;x+=16){total++;if(candidates.some(c=>x>=c.x&&x<=c.x+c.width&&y>=c.y&&y<=c.y+c.height))covered++;}
  const occupancy=total?covered/total:0;
  regions.push({selector:selector(e),type:"surface",rect:round(r),controls:populated.length,occupancy:Number(occupancy.toFixed(3)),scrollDepth:e.clientHeight?Number((e.scrollHeight/e.clientHeight).toFixed(2)):null});
  if(["auto","scroll"].includes(s.overflowY)&&e.scrollHeight>e.clientHeight+20&&r.height<100&&populated.length>=3)finding("tiny-scroll-region",e,"Populated scroll area is only "+Math.round(r.height)+" px tall.",r,{scrollHeight:e.scrollHeight,clientHeight:e.clientHeight});
  if(populated.length>=5&&r.width>400&&r.height>220&&occupancy<.22&&!e.matches(".notes-list,.arch-list,.docs-list,.collab-list,.register-scroll")){
   // Nested regions containing exactly the same controls need one review, at the more specific location.
   for(let p=e.parentElement;p&&p!==root.parentElement;p=p.parentElement){
    if(sparse.get(p)?.count===populated.length)sparse.delete(p);
   }
   sparse.set(e,{count:populated.length,r,occupancy,total});
  }
 }
 for(const [e,{r,occupancy,total}] of sparse)finding("unused-surface",e,"Only "+Math.round(occupancy*100)+"% coarse occupancy in a populated working region.",r,{occupancy:Number(occupancy.toFixed(3)),sampled:total});
 // A small explicit adapter maps stable shell/legacy workspace landmarks.
 // Native labels are a lower-confidence fallback; text values and record
 // contents are never used as semantic keys. Dynamic rows require anchors.
 let semanticObservation;
 if(semantic){
  const landmarks=[
   [".app>.top","topbar"],[".top>.brand","brand"],[".app>.status","status"],
   [".workspace>.sidebar","sidebar"],[".sidebar>.nav-toggle","sidebar.toggle"],
   ['nav[aria-label="Primary navigation"]',"primary-navigation"],
   ['button[aria-label="Select project"]',"project-selector"],
   [".ar-workspace-page","workspace.page"],[".ar-page-body","workspace.body"],
   [".wb-browser-tabstrip","workspace.tabs"],
   [".collab-grid","legacy.master-detail"],[".collab-grid>.collab-list","legacy.master-detail.index"],
   [".arch-layout","legacy.architecture.layout"],[".arch-layout>.arch-list","legacy.architecture.index"],
   [".arch-layout>.arch-detail","legacy.architecture.detail"]
  ];
  const entries=new Map(),fixed=e=>landmarks.find(([selector])=>e.matches(selector))?.[1];
  for(const e of list.slice(0,maxNodes)){
   if(!(e instanceof HTMLElement))continue;
   const explicit=e.getAttribute("data-architect-id"),landmark=visible(e)?fixed(e):null,component=e.getAttribute("data-native-component");
   const label=e.getAttribute("aria-label"),fallbackRole=e.getAttribute("role")||(e.matches("button")?"button":e.matches("select")?"combobox":e.matches("textarea,input:not([type=hidden])")?"input":null);
   const usableLabel=visible(e)&&fallbackRole&&label&&label.length<=100&&/^[\p{L}\p{N} _.,/()&+-]+$/u.test(label);
   const anchor=explicit||landmark||(usableLabel?"semantic:"+fallbackRole+":"+label:null);
   if(!anchor)continue;
   entries.set(e,{anchor:String(anchor).slice(0,160),instance:String(e.getAttribute("data-architect-instance")||"").slice(0,160),keyKind:explicit?"anchor":landmark?"landmark":"semantic",component});
  }
  const chosen=[...entries].slice(0,600),key=n=>JSON.stringify([n.anchor,n.instance]);
  const properties=["backgroundColor","color","borderTopWidth","borderRightWidth","borderBottomWidth","borderLeftWidth","borderTopColor","borderRightColor","borderBottomColor","borderLeftColor","borderRadius","boxShadow","fontFamily","fontSize","fontWeight","lineHeight","letterSpacing","paddingTop","paddingRight","paddingBottom","paddingLeft","rowGap","columnGap","display","flexDirection","alignItems","justifyContent"];
  const order=new Map();
  semanticObservation={version:2,truncated:list.length>maxNodes||entries.size>chosen.length,nodes:chosen.map(([e,n])=>{
   let parent=e.parentElement;while(parent&&!entries.has(parent)&&parent!==root)parent=parent.parentElement;
   const p=parent&&entries.has(parent)?key(entries.get(parent)):null,index=order.get(p)||0;order.set(p,index+1);
   const shown=visible(e),s=shown?css(e):null,style={};if(s)for(const prop of properties)style[prop]=String(s[prop]||"").slice(0,180);
   const state=k=>e.hasAttribute(k)?e.getAttribute(k):null;
   const icon=e.matches("button,[role=button],[role=tab]")?e.querySelector("[data-icon-name],[data-icon]"):null;
   return {...n,parent:p,order:index,tag:e.localName,role:state("role")||(e.matches("button")?"button":e.matches("select")?"combobox":null),visible:shown,rect:shown?rect(e):null,style,
    disabled:!!e.disabled||state("aria-disabled")==="true",expanded:state("aria-expanded"),selected:state("aria-selected")??state("aria-pressed")??state("aria-current"),
    checked:state("aria-checked")??(e.matches('input[type="checkbox"],input[type="radio"]')?String(e.checked):null),
    icon:icon?.getAttribute("data-icon-name")??icon?.getAttribute("data-icon")??null};
  })};
 }
 const spatialCoverage=observeSpatial?observeSpatial({root,css,rect,visible,finding,view,spatial}):undefined;
 const quality=observeQuality?observeQuality({targets:qualityTargets,elements,css,rect,selector,name,view,document,truncated:list.length>maxNodes}):undefined;
 return {...(quality?{quality}:{}),...(semanticObservation?{semantic:semanticObservation}:{}),viewport:{width:innerWidth,height:innerHeight},theme:documentRoot.getAttribute("data-wb-theme")||"unknown",activePage:[...documentRoot.querySelectorAll(".ar-workspace-page:not([hidden])")].find(e=>e.getClientRects().length>0)?.getAttribute("aria-label")||"Workspace / startup",coverage:{...(spatialCoverage?{spatialLayouts:spatialCoverage}:{}),deep,geometryChecked,targetSizeChecked,hitTested,exclusions,domNodes:list.length,inspectedNodes:elements.length,nodeLimit:maxNodes,truncated:list.length>maxNodes,controls:controls.length,visibleControls:actionable.length,textRuns:seenText,textLineBoxes:textBoxes.length,textOverlapTruncated:textBoxesTruncated||overlapTruncated,contrastChecked:checkedContrast,contrastUnknown:unknownContrast.count,findingsTruncated:Object.values(counts).reduce((a,b)=>a+b,0)>findings.length},metrics:{fonts,colors,borders,regions},counts,findings};
}
function normalizeFinding(f){const [severity,remediation]=RULES[f.rule]||["warning","Inspect this finding manually."];return{...f,severity:f.severity||severity,remediation:f.remediation||remediation};}

module.exports={RULES,analyzeDom,normalizeFinding};
