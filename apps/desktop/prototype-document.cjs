// These functions execute in Chromium's isolated inspection world. Their only
// inputs are bounded presentation state and paths from verified Core revisions.
function presentation(){
 // Electron composites a transparent page directly over the Lab theme.
 // Supply the browser canvas only behind default dark text on a clear page.
 const clear=style=>style.backgroundColor==="rgba(0, 0, 0, 0)"&&style.backgroundImage==="none";
 const body=document.body&&getComputedStyle(document.body);
 const lightCanvas=!!body&&body.color==="rgb(0, 0, 0)"&&clear(body)&&clear(getComputedStyle(document.documentElement));
 return {width:innerWidth,height:innerHeight,scale:devicePixelRatio,pathname:location.pathname,search:location.search,hash:location.hash,scrollX,scrollY,lightCanvas};
}
function restorePresentation(state){
 const old=location.href;
 const pathname=state.pathname.replace(/^\/\.architect\/r\/\d+\//,"/.architect/r/"+state.revision+"/");
 const target=new URL(location.href);
 if(pathname.startsWith("/")&&!pathname.startsWith("//"))target.pathname=pathname;
 target.search=state.search;target.hash=state.hash;
 if(target.href!==old){
  history.replaceState(history.state,"",target.href);dispatchEvent(new PopStateEvent("popstate",{state:history.state}));
  if(new URL(old).hash!==target.hash)dispatchEvent(new HashChangeEvent("hashchange",{oldURL:old,newURL:target.href}));
 }
 scrollTo(state.scrollX,state.scrollY);
}
async function replaceStyles({paths,revision}){
 const id=Symbol();globalThis.__architectStyleSwap=id;
 const pathOf=value=>{try{const u=new URL(value);return u.protocol===location.protocol&&u.host===location.host?decodeURIComponent(u.pathname.replace(/^\/(?:\.architect\/r\/\d+\/)?/,"")):null;}catch{return null;}};
 const remaining=new Set(paths),links=[];
 for(const link of document.querySelectorAll('link[rel~="stylesheet"][href]')){
  if(link.disabled||!link.sheet||link.integrity)continue;
  const visited=new Set(),hits=[];
  function inspect(sheet){
   if(!sheet||visited.has(sheet))return;visited.add(sheet);
   const asset=pathOf(sheet.href);if(asset&&paths.includes(asset))hits.push(asset);
   try{for(const r of sheet.cssRules)if(r.type===CSSRule.IMPORT_RULE)inspect(r.styleSheet);}catch{}
  }
  inspect(link.sheet);if(!hits.length)continue;
  const source=pathOf(link.href);if(!source)continue;
  hits.forEach(hit=>remaining.delete(hit));links.push({link,source});
 }
 // Inline @imports and styles constructed by application code need a clean
 // reload if the browser cannot tie them to a replaceable owner stylesheet.
 if(remaining.size)return false;
 const copies=[];
 try{
  const loaded=await Promise.all(links.map(({link,source})=>new Promise(resolve=>{
   const copy=link.cloneNode(false),u=new URL(link.href);u.pathname="/.architect/r/"+revision+"/"+source.split("/").map(encodeURIComponent).join("/");
   const media=link.media;copy.media="not all";copy.href=u.href;copies.push({copy,link,media});
   const timer=setTimeout(()=>resolve(false),1800);
   copy.onload=()=>{clearTimeout(timer);resolve(true);};copy.onerror=()=>{clearTimeout(timer);resolve(false);};
   link.after(copy);
  })));
  if(globalThis.__architectStyleSwap!==id||loaded.includes(false))return false;
  for(const item of copies){item.copy.media=item.media;item.link.remove();}
  const u=new URL(location.href);u.pathname=u.pathname.replace(/^\/\.architect\/r\/\d+\//,"/.architect/r/"+revision+"/");
  if(u.href!==location.href)history.replaceState(history.state,"",u.href);
  copies.length=0;return true;
 }finally{for(const {copy} of copies)copy.remove();}
}
module.exports={presentation,restorePresentation,replaceStyles};
