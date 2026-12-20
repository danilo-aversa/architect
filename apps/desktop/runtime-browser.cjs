// One locally launched app client. No preload, persistent partition, arbitrary
// expression evaluation, or debugger passthrough is exposed to the caller.
const {app,session,WebContentsView,nativeImage,BrowserWindow}=require("electron");
const {randomUUID}=require("node:crypto");
const {setTimeout:delay}=require("node:timers/promises");
const {safePrefs,timed,inspectWorld}=require("./prototype-runtime.cjs");
const {analyzeDom,normalizeFinding}=require("./ux-dom.cjs");

function check(ok,message){if(!ok)throw Error(message);}
function number(v,min,max){
 check(Number.isFinite(v)&&v>=min&&v<=max,"Invalid runtime number");return v;
}
function string(v,max=512){
 check(typeof v==="string"&&v.length<=max,"Invalid runtime text");return v;
}
function ring(list,item,limit=200){list.push(item);if(list.length>limit)list.shift();}
const secret=/password|passphrase|access.?key|api.?key|token|secret|authorization|cookie|credential|private.?key|session.?id|bearer|credit.?card|\b(otp|cvv|pin)\b/i;
function clean(value,limit=512){
 const text=String(value??"").slice(0,limit);
 if(secret.test(text))return "[redacted]";
 return text.replace(/[\w+/=-]{36,}/g,"[redacted]").replace(/([?#])\S+/g,"$1…");
}
function safeJson(body){
 if(typeof body!=="string"||body.length>8192)return;
 try{
  const json=JSON.parse(body);
  if(!json||typeof json!=="object")return;
  return JSON.stringify(json,(k,v)=>secret.test(k)?"[redacted]":typeof v==="string"?clean(v,128):v).slice(0,512);
 }catch{return;}
}
function address(raw,ws=false){
 const u=new URL(string(raw,4096));
 if(ws&&["ws:","wss:"].includes(u.protocol))u.protocol=u.protocol==="ws:"?"http:":"https:";
 check(["http:","https:"].includes(u.protocol)&&["127.0.0.1","localhost","[::1]"].includes(u.hostname)&&!u.username&&!u.password,"Runtime requires a loopback URL");
 return u;
}
function publicURL(raw){try{const u=address(raw,true);return u.origin+clean(u.pathname,220);}catch{return "local";}}
function imageResult(image){
 const {width,height}=image.getSize();
 check(width>0&&height>0,"Empty runtime image");
 const png=image.toPNG();
 check(png.length<=12*1024*1024,"Reduce viewport size before capturing");
 return {width,height,hex:png.toString("hex"),mime:"image/png"};
}
function crop(image,region){
 if(!region)return image;
 const {width,height}=image.getSize(),sx=width/region.viewportWidth,sy=height/region.viewportHeight;
 const x=Math.floor(region.x*sx),y=Math.floor(region.y*sy);
 const right=Math.min(width,Math.ceil(region.right*sx)),bottom=Math.min(height,Math.ceil(region.bottom*sy));
 check(right>x&&bottom>y,"Target outside image");
 return image.crop({x,y,width:right-x,height:bottom-y});
}
function referenceImage({hex,referenceScope="auto"},region){
 check(["auto","component","viewport"].includes(referenceScope),"Invalid reference scope");
 string(hex,24*1024*1024);
 const data=Buffer.from(hex,"hex");
 check(data.length>=33&&data.length*2===hex.length,"Image reference required");
 if(data.subarray(0,8).toString("hex")==="89504e470d0a1a0a"){
  const w=data.readUInt32BE(16),h=data.readUInt32BE(20);
  check(w>0&&h>0&&w*h<=12000000,"Invalid reference dimensions");
 }
 const image=nativeImage.createFromBuffer(data);
 const {width,height}=image.getSize();
 check(!image.isEmpty()&&width*height<=12000000,"Unreadable or oversized reference");
 if(!region)return image;
 const full=width===region.viewportWidth&&height===region.viewportHeight||width===region.deviceWidth&&height===region.deviceHeight;
 const component=width===region.pixelWidth&&height===region.pixelHeight;
 if(referenceScope==="viewport"||referenceScope==="auto"&&full&&!component)return crop(image,region);
 return image;
}
function compare(image,input,region){
 const {mode="diff",threshold=12,opacity=.5}=input;
 check(mode==="diff"||mode==="overlay","Invalid comparison mode");
 number(threshold,0,255);number(opacity,0,1);
 const reference=referenceImage(input,region);
 const {width:rw,height:rh}=reference.getSize();
 const size=image.getSize(),total=size.width*size.height;
 const scaled=rw!==size.width||rh!==size.height;
 const a=image.toBitmap(),b=(scaled?reference.resize(size):reference).toBitmap();
 check(a.length===b.length&&a.length===total*4,"Mismatched bitmap scales");
 let changed=0;
 for(let i=0;i<a.length;i+=4){
  const diff=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]),Math.abs(a[i+3]-b[i+3]))>threshold;
  if(diff)changed++;
  if(mode==="overlay"){
   for(let c=0;c<4;c++)a[i+c]=Math.round(a[i+c]*(1-opacity)+b[i+c]*opacity);
  }else if(diff){a[i]=90;a[i+1]=35;a[i+2]=240;a[i+3]=255;}
  else{for(let c=0;c<3;c++)a[i+c]=Math.round(a[i+c]*.32);}
 }
 return {...imageResult(nativeImage.createFromBitmap(a,size)),mode,threshold,changed,total,percent:+(100*changed/total).toFixed(3),scaled,referenceWidth:rw,referenceHeight:rh};
}

// This function is serialized into an isolated Chromium world. Only event
// descriptions are sent back. Never record files, credentials or pasted text.
function installRecorder(){
 const sensitive=el=>/password|file|hidden|secret|login|token|key|auth|card|pin|otp|one-time|credit|email|address|phone|tel/i.test([el.type,el.id,el.name,el.autocomplete,el.getAttribute("aria-label")].join(" "));
 function selector(el){
  const path=[];
  while(el&&el.nodeType===1&&path.length<14){
   if(el.id&&document.getElementById(el.id)===el){path.unshift("#"+CSS.escape(el.id));break;}
   const test=el.getAttribute("data-testid");
   if(test){path.unshift("[data-testid="+CSS.escape(test)+"]");break;}
   let n=1;
   for(let prev=el.previousElementSibling;prev;prev=prev.previousElementSibling)n++;
   path.unshift(el.localName+":nth-child("+n+")");
   el=el.parentElement;
  }
  return path.join(" > ");
 }
 function send(step){globalThis.__architectStep(JSON.stringify(step));}
 addEventListener("click",event=>{
  const el=event.target;
  if(!(el instanceof Element))return;
  if(el.closest('input[type="file"],input[type="color"]')){event.preventDefault();return;}
  if(event.isTrusted&&!sensitive(el))send({type:"click",selector:selector(el)});
 },true);
 addEventListener("change",event=>{
  const el=event.target;
  if(!event.isTrusted||!(el instanceof Element)||sensitive(el)||!el.matches("input,textarea,select")||["checkbox","radio"].includes(el.type))return;
  send({type:"fill",selector:selector(el),value:el.value.slice(0,512)});
 },true);
 addEventListener("keydown",event=>{
  const el=event.target;
  if(event.isTrusted&&el instanceof Element&&!sensitive(el)&&["Enter","Escape","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key))send({type:"press",selector:selector(el),key:event.key});
 },true);
 let timer;
 addEventListener("scroll",()=>{clearTimeout(timer);timer=setTimeout(()=>send({type:"scroll",x:Math.round(scrollX),y:Math.round(scrollY)}),200);});
}

// DOM actions run in the guest only. A selector or typed text never becomes
// JavaScript source. No OS keyboard, mouse, clipboard or desktop automation.
function guest(action,a){
 const sensitive=el=>/password|file|hidden|secret|token|key|auth|card|pin|otp|one-time|credit/i.test([el.type,el.id,el.name,el.autocomplete,el.getAttribute("aria-label")].join(" "));
 const brief=v=>String(v||"").replace(/\s+/g," ").trim().slice(0,200);
 if(action==="storage"){
  const names=s=>Object.keys(s).slice(0,80).map(k=>k.slice(0,80));
  return Promise.all([indexedDB.databases().catch(()=>[]),caches.keys().catch(()=>[])]).then(([db,cache])=>({
   local:names(localStorage),session:names(sessionStorage),
   databases:db.slice(0,40).map(d=>({name:brief(d.name),version:d.version})),caches:cache.slice(0,40).map(brief)
  }));
 }
 if(action==="removeTicket"){
  if(/^#ticket=/.test(location.hash))history.replaceState(null,"",location.pathname+location.search);
  return true;
 }
 if(action==="screenText"){
  const text=document.body?.innerText||"";
  const values=Array.from(document.querySelectorAll("input,textarea"),e=>e.value).join("\n");
  return (text+"\n"+values).slice(0,262145);
 }
 if(action==="clear"){sessionStorage.clear();localStorage.clear();return true;}
 if(action==="seed"){
  for(const [k,v] of Object.entries(a.local))localStorage.setItem(k,v);
  for(const [k,v] of Object.entries(a.session))sessionStorage.setItem(k,v);
  return true;
 }
 if(action==="telemetry"){
  // Buffered observers include early page-load activity. The isolated world
  // is per document, so polling never attaches duplicate observers.
  if(!globalThis.__runtimeVitals){
   const watchers=[],interactions=new Map(),longTasks={count:0,totalMs:0,maxMs:0,blockingMs:0,recent:[]};
   let lcpMs=null,cls=null,windowStart=0,last=0,score=0;
   function watch(type,receive){
    if(!PerformanceObserver.supportedEntryTypes.includes(type))return;
    const observer=new PerformanceObserver(entries=>entries.getEntries().forEach(receive));
    observer.observe(type==="event"?{type,buffered:true,durationThreshold:16}:{type,buffered:true});
    watchers.push(()=>observer.takeRecords().forEach(receive));
   }
   watch("largest-contentful-paint",e=>lcpMs=Math.round(e.startTime));
   if(PerformanceObserver.supportedEntryTypes.includes("layout-shift"))cls=0;
   watch("layout-shift",e=>{
    if(e.hadRecentInput)return;
    if(e.startTime-last>=1000||e.startTime-windowStart>=5000){score=0;windowStart=e.startTime;}
    last=e.startTime;score+=e.value;cls=Math.max(score,cls);
   });
   watch("event",e=>{
    if(!e.interactionId)return;
    interactions.set(e.interactionId,Math.max(e.duration,interactions.get(e.interactionId)||0));
    if(interactions.size>500)interactions.delete(interactions.keys().next().value);
   });
   watch("longtask",e=>{
    const duration=Math.round(e.duration);
    longTasks.count++;longTasks.totalMs+=duration;longTasks.maxMs=Math.max(longTasks.maxMs,duration);
    longTasks.blockingMs+=Math.max(0,duration-50);
    longTasks.recent.push({startMs:Math.round(e.startTime),durationMs:duration});
    if(longTasks.recent.length>15)longTasks.recent.shift();
   });
   globalThis.__runtimeVitals=()=>{
    watchers.forEach(flush=>flush());
    const nav=performance.getEntriesByType("navigation")[0],fcp=performance.getEntriesByName("first-contentful-paint","paint")[0];
    const samples=[...interactions.values()].sort((a,b)=>b-a);
    return {vitals:{lcpMs,cls:cls==null?null:+cls.toFixed(4),inpCandidateMs:samples[Math.floor(samples.length/50)]??null,
     interactions:samples.length,ttfbMs:nav?.responseStart?Math.round(nav.responseStart):null,fcpMs:fcp?Math.round(fcp.startTime):null},longTasks};
   };
  }
  return globalThis.__runtimeVitals();
 }
 if(action==="metrics"){
  return new Promise(resolve=>{
   let count=0,start=performance.now(),frame=requestAnimationFrame(tick);
   function tick(){count++;frame=requestAnimationFrame(tick);}
   setTimeout(()=>{
    cancelAnimationFrame(frame);
    const nav=performance.getEntriesByType("navigation")[0];
    resolve({fps:Math.round(1000*count/(performance.now()-start)),loadMs:Math.round(nav?.loadEventEnd||0),domReadyMs:Math.round(nav?.domContentLoadedEventEnd||0),paint:performance.getEntriesByType("paint").map(e=>[e.name,Math.round(e.startTime)])});
   },500);
  });
 }
 if(action==="state"){
  const state=history.state;
  return {online:navigator.onLine,ready:document.readyState,locale:navigator.language,theme:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light",width:innerWidth,height:innerHeight,dpi:devicePixelRatio,scrollX,scrollY,historyKeys:state&&typeof state==="object"?Object.keys(state).slice(0,30):[],controls:Array.from(document.querySelectorAll("input,select,textarea,button,[aria-pressed]")).slice(0,50).filter(e=>!sensitive(e)).map(e=>({tag:e.localName,id:e.id.slice(0,60),disabled:e.disabled,checked:e.checked,pressed:e.getAttribute("aria-pressed"),invalid:e.matches(":invalid")}))};
 }
 if(action==="accessibility"){
  const issues=[];
  const issue=(el,rule)=>{if(issues.length<80)issues.push({tag:el.localName,id:brief(el.id),rule});};
  if(!document.documentElement.lang)issue(document.documentElement,"Missing page language");
  const controls=document.querySelectorAll("input:not([type=hidden]),textarea,select,button,img,a[href],[role=button]");
  let scanned=0;
  for(const el of controls){
   if(scanned>=1500)break;
   if(!el.getClientRects().length||el.closest("[inert],[aria-hidden=true]"))continue;
   scanned++;
   const named=el.getAttribute("aria-label")||el.getAttribute("aria-labelledby")||el.title||el.labels?.length;
   if(el.localName==="img"){if(!el.hasAttribute("alt")&&!named)issue(el,"Missing alt text");continue;}
   if(!named&&!el.textContent.trim()&&!el.querySelector("img[alt]"))issue(el,"Check accessible name");
   if(el.tabIndex>0)issue(el,"Positive tab index");
   if(el.getAttribute("role")==="button"&&el.tabIndex<0&&!el.disabled)issue(el,"Check keyboard access");
  }
  return {scanned,issues,truncated:issues.length===80||scanned>=1500};
 }
 if(action==="position")return {x:scrollX,y:scrollY};
 if(a.type==="scroll"){scrollTo({left:a.x,top:a.y,behavior:"instant"});return {ok:true};}
 let el;
 try{el=a.selector?document.querySelector(a.selector):a.x!=null?document.elementFromPoint(a.x,a.y):document.body;}
 catch{return {error:"Invalid selector"};}
 if(!el)return {pending:true};
 if(action==="region"){
  const r=el.getBoundingClientRect();
  if(!el.getClientRects().length||getComputedStyle(el).visibility!=="visible")return {error:"Hidden component"};
  let x=Math.max(0,r.left),y=Math.max(0,r.top),right=Math.min(innerWidth,r.right),bottom=Math.min(innerHeight,r.bottom);
  for(let parent=el.parentElement;parent&&parent!==document.documentElement;parent=parent.parentElement){
   const style=getComputedStyle(parent),bounds=parent.getBoundingClientRect();
   const left=bounds.x+parent.clientLeft,top=bounds.y+parent.clientTop;
   if(style.overflowX!=="visible"){x=Math.max(x,left);right=Math.min(right,left+parent.clientWidth);}
   if(style.overflowY!=="visible"){y=Math.max(y,top);bottom=Math.min(bottom,top+parent.clientHeight);}
  }
  if(x>=right||y>=bottom)return {error:"Scroll the target into view"};
  return {x,y,right,bottom,scrollX,scrollY,viewportWidth:innerWidth,viewportHeight:innerHeight,
   deviceWidth:Math.round(innerWidth*devicePixelRatio),deviceHeight:Math.round(innerHeight*devicePixelRatio),
   pixelWidth:Math.ceil(right*devicePixelRatio)-Math.floor(x*devicePixelRatio),
   pixelHeight:Math.ceil(bottom*devicePixelRatio)-Math.floor(y*devicePixelRatio)};
 }
 if(action==="inspect"){
  const style=getComputedStyle(el),r=el.getBoundingClientRect();
  const keys=["fontFamily","fontWeight","fontSize","lineHeight","letterSpacing","color","backgroundColor","borderRadius","borderColor","borderWidth","boxShadow","opacity","padding","margin","gap","display","position","overflow","textAlign","transitionDuration"];
  const source=el.closest("[data-architect-component],[data-architect-id]");
  const componentKey=brief(source?.getAttribute("data-architect-component")||source?.getAttribute("data-architect-id"));
  const file=el.closest("[data-architect-source]");
  const locationHint=file?{file:file.dataset.architectSource.slice(0,550),line:file.dataset.architectLine,column:file.dataset.architectColumn}:null;
  return {componentKey,locationHint,tag:el.localName,id:brief(el.id),role:brief(el.getAttribute("role")),text:sensitive(el)||el.isContentEditable?"":brief(el.innerText),styles:Object.fromEntries(keys.map(k=>[k,brief(style[k])])),rect:{x:r.x,y:r.y,width:r.width,height:r.height},children:Array.from(el.children).slice(0,20).map(c=>({tag:c.localName,id:brief(c.id),role:brief(c.getAttribute("role"))}))};
 }
 if(a.type==="wait"||a.type==="assert"){
  if(!el.getClientRects().length||getComputedStyle(el).visibility==="hidden"||a.text&&!el.innerText?.includes(a.text))return {pending:true};
  return {ok:true};
 }
 if(sensitive(el)||el.closest('input[type="file"],input[type="color"],[contenteditable]'))return {error:"Sensitive or unsupported target"};
 if(el.matches(":disabled")||!el.getClientRects().length)return {pending:true};
 if(a.type==="click"){
  el.scrollIntoView({block:"nearest",inline:"nearest",behavior:"instant"});
  if(typeof el.click==="function")el.click();
  else el.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true}));
 }else if(a.type==="fill"){
  if(!el.matches("input,textarea,select")||el.readOnly)return {error:"Expected an editable field"};
  const proto=el instanceof HTMLInputElement?HTMLInputElement.prototype:el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(proto,"value").set.call(el,a.value);
  el.dispatchEvent(new Event("input",{bubbles:true}));
  el.dispatchEvent(new Event("change",{bubbles:true}));
 }else if(a.type==="press"){
  const opts={key:a.key,code:a.key,bubbles:true,cancelable:true};
  if(el.dispatchEvent(new KeyboardEvent("keydown",opts))&&a.key==="Enter"&&el.form&&el.localName==="input")el.form.requestSubmit();
  el.dispatchEvent(new KeyboardEvent("keyup",opts));
 }
 return {ok:true};
}


// Source hints belong to the inspected app. Return repository-local coordinates only.
function sourceHint({file,line,column}){
 const match=/^([^:]+?)(?::(\d{1,8})(?::(\d{1,6}))?)?$/.exec(file);
 if(!match)return;
 const path=match[1].replaceAll("\\","/");
 if(path.length>512||/[\0-\x1f#?%<>"]/u.test(path)||path.split("/").some(part=>!part||part==="."||part===".."))return;
 const result={path};
 if(/^[1-9]\d{0,7}$/.test(line||match[2]))result.line=Number(line||match[2]);
 if(result.line&&/^[1-9]\d{0,5}$/.test(column||match[3]))result.column=Number(column||match[3]);
 return result;
}
function seedData(input={}){
 const seed={local:{},session:{}};
 for(const k of Object.keys(seed)){
  const fields=Object.entries(input?.[k]||{});
  check(fields.length<=64,"Too many fixture keys");
  seed[k]=Object.fromEntries(fields.map(([key,v])=>{
   check(!secret.test(key)&&key!=="__proto__","Use synthetic fixture keys");
   return [string(key,128),string(v,4096)];
  }));
 }
 return seed;
}
function options(p,previous={}){
 const config={...previous};
 for(const [key,min,max] of [["latency",0,30000],["downloadKbps",0,1000000],["uploadKbps",0,1000000],["loss",0,100],["cpu",1,20],["width",200,3840],["height",160,2560],["dpi",.5,3]]){
  if(p[key]!=null)config[key]=number(p[key],min,max);
 }
 if(p.theme!=null){check(["dark","light","system"].includes(p.theme),"Invalid theme");config.theme=p.theme;}
 if(p.locale!=null){check(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/.test(string(p.locale,32)),"Invalid locale");config.locale=Intl.getCanonicalLocales(p.locale)[0];}
 if(p.offline!=null)config.offline=p.offline===true;
 if(p.mocks!=null){
  check(Array.isArray(p.mocks)&&p.mocks.length<=30,"Invalid API mock list");
  config.mocks=p.mocks.map(m=>{
   check(string(m.path).startsWith("/")&&Number.isInteger(m.status),"Invalid mock");
   return {path:m.path,status:number(m.status,200,599),body:string(m.body??"",8192)};
  });
 }
 check(config.width*config.height*config.dpi**2<=12000000,"Reduce viewport or DPI");
 return config;
}
function redact(v){
 if(typeof v==="string")return clean(v);
 if(Array.isArray(v))return v.map(redact);
 if(v&&typeof v==="object")return Object.fromEntries(Object.entries(v).map(([k,val])=>[k,redact(val)]));
 return v;
}

class RuntimeBrowser{
 constructor({win,urls,id,log}){
  this.win=win;this.id=id;
  this.origins=new Set(urls.map(url=>address(url).origin));
  this.errors=[];this.secrets=new Set();
  this.log=(kind,msg)=>{
   if(this.closed)return;
   const safe=clean(this.scrub(String(msg)));
   if(kind==="error"||kind==="network")ring(this.errors,{at:Date.now(),kind,message:safe},20);
   log(kind,safe);
  };
  this.world="client-"+randomUUID();
  this.net=[];this.requests=new Map();this.sockets=new Map();this.steps=[];this.recording=false;
  this.config={width:1280,height:720,dpi:1,cpu:1,offline:false,latency:0,loss:0,downloadKbps:0,uploadKbps:0,theme:"system",mocks:[]};
 }
 assertLive(){check(!this.closed&&this.wc&&!this.wc.isDestroyed(),"Runtime client closed");}
 allowed(raw,ws=false){
  try{return this.origins.has(address(raw,ws).origin);}catch{return false;}
 }
 async cdp(method,params={}){
  this.assertLive();
  return timed(this.wc.debugger.sendCommand(method,params),6000,"Renderer timeout: "+method);
 }
 async dom(action,args={}){
  this.assertLive();
  const code="("+guest.toString()+")("+JSON.stringify(action)+","+JSON.stringify(args)+")";
  const result=await timed(this.wc.executeJavaScriptInIsolatedWorld(992,[{code}]),5000,"Runtime inspection timed out");
  this.assertLive();return result;
 }
 remember(value){
  if(!value||this.secrets.size>=128)return;
  this.secrets.add(value);this.secrets.add(encodeURIComponent(value));
 }
 scrub(value){
  if(!this.secrets.size)return value;
  if(typeof value==="string"){
   for(const secret of this.secrets)value=value.replaceAll(secret,"[redacted]");
   return value;
  }
  if(Array.isArray(value))return value.map(v=>this.scrub(v));
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,k==="hex"?v:this.scrub(v)]));
  return value;
 }
 authStatus(){
  return this.expiresAt?{active:true,expiresAt:new Date(this.expiresAt).toISOString()}:{active:false};
 }
 async clearAuth(){
  this.assertLive();
  clearTimeout(this.authTimer);this.expiresAt=undefined;
  this.recording=false;this.steps=[];
  if(this.allowed(this.wc.getURL()))await this.dom("clear").catch(()=>{});
  await this.wc.loadURL("about:blank");
  this.wc.navigationHistory.clear();
  await Promise.all([this.session.clearStorageData(),this.session.clearCache(),this.session.clearAuthCache(),this.session.closeAllConnections()]);
  this.net=[];this.errors=[];this.requests.clear();this.sockets.clear();this.secrets.clear();
  return this.authStatus();
 }
 async setAuth(auth){
  await this.reset(this.seed,false,auth);
  return this.authStatus();
 }
 async bootstrap(auth){
  const ttl=number(auth.ttlSeconds??900,30,3600);
  const {cookies=[],ticket}=auth;
  check(Array.isArray(cookies)&&cookies.length<=16&&!(ticket&&cookies.length),"Use either cookies or a ticket");
  const url=address(this.url);
  this.expiresAt=Date.now()+ttl*1000;
  this.authTimer=setTimeout(()=>this.clearAuth().catch(()=>this.close()),ttl*1000);
  this.authTimer.unref();
  for(const item of cookies){
   const {name,value,path="/"}=item;
   check(/^[A-Za-z0-9._-]+$/.test(string(name,128))&&/^[\x21-\x7e]+$/.test(string(value,4096))&&!/[;",\\]/.test(value),"Invalid temporary cookie");
   check(/^\/[^\s;]*$/.test(string(path,512)),"Invalid cookie path");
   this.remember(value);
   await this.session.cookies.set({url:url.origin+"/",name,value,path,httpOnly:true,secure:url.protocol==="https:",sameSite:"strict"});
  }
  if(ticket){
   this.remember(string(ticket,4096));
   url.hash="ticket="+encodeURIComponent(ticket);
  }
  return url.href;
 }
 guard(s){
  // Chromium cookies are host-wide, even when two services use different
  // ports. Temporary login belongs only to the approved preview origin.
  s.webRequest.onBeforeSendHeaders((d,cb)=>{
   const headers=d.requestHeaders;
   if(this.expiresAt&&this.allowed(d.url,true)&&address(d.url,true).origin!==address(this.url).origin){
    for(const key of Object.keys(headers))if(/^cookie$/i.test(key))delete headers[key];
   }
   cb({requestHeaders:headers});
  });
  s.setPermissionRequestHandler((_wc,_perm,callback)=>callback(false));
  s.setPermissionCheckHandler(()=>false);
  s.setDevicePermissionHandler(()=>false);
  s.setDisplayMediaRequestHandler((_req,callback)=>callback({}));
  s.on("will-download",e=>e.preventDefault());
  s.webRequest.onBeforeRequest((d,cb)=>{
   const main=["mainFrame","subFrame"].includes(d.resourceType);
   const asset=!main&&/^(data:|blob:)/.test(d.url);
   const allowed=!this.closed&&d.resourceType!=="subFrame"&&(asset||this.allowed(d.url,!main));
   const drop=allowed&&!main&&!asset&&Math.random()*100<this.config.loss;
   if(drop)this.log("network","Simulated request loss "+publicURL(d.url));
   cb({cancel:!allowed||drop});
  });
  const targets=Array.from(this.origins).flatMap(u=>[u,u.replace(/^http/,"ws")]).join(" ");
  s.webRequest.onHeadersReceived((d,cb)=>{
   const headers={...d.responseHeaders};
   for(const name of Object.keys(headers))if(/^(www-authenticate|proxy-authenticate|alt-svc|report-to|reporting-endpoints|nel|refresh)$/i.test(name))delete headers[name];
   if(this.expiresAt||d.resourceType==="mainFrame"){
    for(const [key,values] of Object.entries(headers)){
     for(const value of values){
      if(this.expiresAt&&/^set-cookie$/i.test(key))this.remember(/^[^=]+=([^;]+)/.exec(value)?.[1]);
      if(/^location$/i.test(key)){
       const ticket=/#ticket=([^&]+)/.exec(value)?.[1];
       if(ticket){try{this.remember(decodeURIComponent(ticket));}catch{this.remember(ticket);}}
      }
     }
    }
   }
   if(d.resourceType==="mainFrame"){
    const key=Object.keys(headers).find(k=>k.toLowerCase()==="content-security-policy")||"Content-Security-Policy";
    headers[key]=[...(headers[key]||[]),"connect-src 'self' "+targets+"; object-src 'none'; frame-src 'none'; form-action 'self'; base-uri 'self'; sandbox allow-same-origin allow-scripts allow-forms"];
    headers["Permissions-Policy"]=["clipboard-read=(), clipboard-write=(), camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), hid=(), payment=()"];
    headers["X-DNS-Prefetch-Control"]=["off"];
   }
   cb({responseHeaders:headers});
  });
 }
 async start(p){
  check(!this.closed&&!this.wc&&this.allowed(p.url),"URL not in approved loopback profile");
  check(!/^#ticket=/.test(address(p.url).hash),"Use temporary login for a ticket");
  this.url=p.url;this.payloads=p.payloads===true;this.seed=seedData(p.seed);
  this.config=options(p,this.config);
  const initialOffline=this.config.offline;this.config.offline=false;
  const s=this.session=session.fromPartition("client-"+randomUUID(),{cache:false});
  this.guard(s);
  const prefs={...safePrefs,session:s,disableDialogs:true,spellcheck:false,backgroundThrottling:false};
  // A non-interactive host has no compositor for native children. Give it
  // a paintable offscreen guest. A minimized desktop keeps its native guest.
  if(!this.win||(!this.win.isVisible()&&!this.win.isFocusable())){
   this.parking=new BrowserWindow({show:false,skipTaskbar:true,focusable:false,paintWhenInitiallyHidden:true,useContentSize:true,width:this.config.width,height:this.config.height,webPreferences:{...prefs,offscreen:{deviceScaleFactor:1}}});
  }else this.view=new WebContentsView({webPreferences:prefs});
  const w=this.wc=(this.parking||this.view).webContents;
  w.setWindowOpenHandler(()=>({action:"deny"}));
  w.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  w.setAudioMuted(true);
  for(const event of ["will-navigate","will-redirect","will-frame-navigate"])w.on(event,(e,url)=>{
   if(!this.allowed(e.url||url))e.preventDefault();
  });
  w.on("login",(e,_d,_a,cb)=>{e.preventDefault();cb?.();});
  w.on("will-attach-webview",e=>e.preventDefault());
  w.on("will-prevent-unload",e=>e.preventDefault());
  w.on("render-process-gone",(_,details)=>this.log("error","Renderer stopped: "+details.reason));
  w.on("console-message",e=>this.log([2,3,"error","warning"].includes(e.level)?"error":"console",e.message));
  try{
   await s.setProxy({mode:"direct"});
   this.assertLive();
   await w.loadURL("about:blank");
   w.debugger.attach("1.3");
   w.debugger.on("message",(_,method,params)=>this.message(method,params));
   await this.cdp("Page.enable");
   await this.cdp("Runtime.enable");
   await this.cdp("Performance.enable");
   await this.cdp("Network.enable",{maxTotalBufferSize:204800,maxResourceBufferSize:16384,maxPostDataSize:this.payloads?8192:0});
   await this.cdp("Runtime.addBinding",{name:"__architectStep",executionContextName:this.world});
   await this.cdp("Page.addScriptToEvaluateOnNewDocument",{source:"("+installRecorder.toString()+")()",worldName:this.world});
   await this.simulate({});
   await this.reset(this.seed,true,p.auth);
   if(initialOffline)await this.simulate({offline:true});
   return {url:publicURL(p.url),id:this.id};
  }catch(e){await this.close();throw e;}
 }
 async reset(seed,initial=false,auth){
  this.seed=seedData(seed??this.seed);
  if(!initial)await this.clearAuth();
  const source="if(location.origin==="+JSON.stringify(address(this.url).origin)+"){("+guest.toString()+")('seed',JSON.parse("+JSON.stringify(JSON.stringify(this.seed))+"));}";
  const {identifier}=await this.cdp("Page.addScriptToEvaluateOnNewDocument",{source,worldName:this.world});
  try{
   const target=auth?await this.bootstrap(auth):this.url;
   await timed(this.wc.loadURL(target),20000,"Runtime navigation timed out",()=>this.wc.stop());
   if(auth||this.secrets.size){
    // Lazy-loaded apps read the fragment after the load event. Give them a
    // bounded opportunity to consume it before clearing history.
    for(let i=0;i<40&&/^#ticket=/.test(address(this.wc.getURL()).hash);i++)await new Promise(resolve=>setTimeout(resolve,50));
    await this.dom("removeTicket");
    this.wc.navigationHistory.clear();
   }
  }catch(e){
   if(!auth&&!this.secrets.size)throw e;
   await this.clearAuth().catch(()=>this.close());
   throw Error("Temporary login failed");
  }
  finally{if(!this.closed)await this.cdp("Page.removeScriptToEvaluateOnNewDocument",{identifier});}
  return {ok:true};
 }
 bounds(rect){
  if(this.closed||!this.view||this.win.isDestroyed())return;
  if(!rect||rect.width<=0||rect.height<=0){
   if(this.attached)this.win.contentView.removeChildView(this.view);
   this.attached=false;this.rect=null;return;
  }
  const [ww,wh]=this.win.getContentSize();
  const x=Math.max(0,Math.round(number(rect.x,-10000,10000))),y=Math.max(0,Math.round(number(rect.y,-10000,10000)));
  const width=Math.min(ww-x,Math.round(number(rect.width,1,10000))),height=Math.min(wh-y,Math.round(number(rect.height,1,10000)));
  if(width<1||height<1)return this.bounds(null);
  this.rect={x,y,width,height};
  if(!this.attached){this.win.contentView.addChildView(this.view);this.attached=true;}
  this.viewport().catch(e=>this.log("error",e.message));
 }
 async viewport(){
  const width=Math.round(this.config.width),height=Math.round(this.config.height);
  const r=this.rect||{x:0,y:0,width,height};
  const scale=Math.min(r.width/width,r.height/height,1);
  const w=Math.round(scale*width),h=Math.round(scale*height);
  this.parking?.setContentSize(width,height);
  this.view?.setBounds({x:r.x+Math.floor((r.width-w)/2),y:r.y+Math.floor((r.height-h)/2),width:w,height:h});
  await this.cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:this.config.dpi,mobile:false,scale});
 }
 async simulate(p){
  const next=options(p,this.config);
  this.config=next;
  await this.viewport();
  await this.cdp("Emulation.setCPUThrottlingRate",{rate:next.cpu});
  await this.cdp("Emulation.setEmulatedMedia",{features:next.theme==="system"?[]:[{name:"prefers-color-scheme",value:next.theme}]});
  if(next.locale){
   await this.cdp("Emulation.setLocaleOverride",{locale:next.locale.replace(/-/g,"_")});
   await this.cdp("Emulation.setUserAgentOverride",{userAgent:this.session.getUserAgent(),acceptLanguage:next.locale});
  }
  if(next.mocks.length&&!this.fetch){
   await this.cdp("Fetch.enable",{patterns:[{resourceType:"XHR"},{resourceType:"Fetch"}]});this.fetch=true;
  }else if(!next.mocks.length&&this.fetch){await this.cdp("Fetch.disable");this.fetch=false;}
  await this.cdp("Network.emulateNetworkConditions",{offline:next.offline,latency:next.latency,downloadThroughput:next.downloadKbps*125||-1,uploadThroughput:next.uploadKbps*125||-1});
  return {...next,mocks:next.mocks.map(({path,status})=>({path,status}))};
 }


 message(method,p){
  if(this.closed)return;
  if(method==="Runtime.bindingCalled"&&p.name==="__architectStep"){
   if(this.recording&&!this.replaying&&p.payload.length<3072){
    try{
     const step=JSON.parse(p.payload);
     if(step.type==="fill"&&secret.test(step.value)||this.scrub(p.payload)!==p.payload)return;
     if(this.steps.length>=150){this.recording=false;this.log("warning","Recording limit reached");}
     else this.steps.push(step);
    }catch{}
   }
   return;
  }
  if(method==="Runtime.exceptionThrown"){
   this.log("error",p.exceptionDetails?.exception?.description||p.exceptionDetails?.text);return;
  }
  const id=p.requestId;
  if(method==="Fetch.requestPaused"){
   const mock=this.allowed(p.request.url)&&!this.config.offline&&this.config.mocks.find(m=>m.path===new URL(p.request.url).pathname);
   const requestId=p.requestId;
   const pending=mock?this.cdp("Fetch.fulfillRequest",{requestId,responseCode:mock.status,responseHeaders:[{name:"Content-Type",value:"application/json"}],body:Buffer.from(mock.body).toString("base64")}):this.cdp("Fetch.continueRequest",{requestId});
   pending.catch(()=>{if(!this.closed)this.cdp("Fetch.failRequest",{requestId,errorReason:"Failed"}).catch(()=>{});});
   return;
  }
  if(method==="Network.requestWillBeSent"||method==="Network.webSocketCreated"){
   const ws=method==="Network.webSocketCreated",url=ws?p.url:p.request.url;
   if(!this.allowed(url,true))return;
   const row={method:ws?"WS":p.request.method,url:publicURL(url),type:ws?"WebSocket":p.type,at:Date.now(),status:"pending",bytes:0,ms:0};
   if(this.payloads&&!this.expiresAt&&!ws)row.payload=safeJson(p.request.postData);
   ring(this.net,row);
   const target=ws?this.sockets:this.requests;
   if(target.size>=300)target.delete(target.keys().next().value);
   target.set(id,row);
   return;
  }
  const socket=this.sockets.get(id);
  if(socket){
   if(method==="Network.webSocketHandshakeResponseReceived")socket.status=p.response.status;
   if(method==="Network.webSocketClosed"){socket.status="closed";this.sockets.delete(id);}
   if(method==="Network.webSocketFrameSent"||method==="Network.webSocketFrameReceived"){
    const value=p.response.payloadData,bytes=Buffer.byteLength(value);
    socket.bytes+=bytes;
    const frame={at:Date.now(),url:socket.url,method:method.endsWith("Sent")?"SEND":"RECV",status:socket.status,type:"WebSocket",ms:Date.now()-socket.at,bytes};
    if(this.payloads&&!this.expiresAt&&p.response.opcode===1)frame.payload=safeJson(value);
    ring(this.net,frame);
   }
   return;
  }
  const row=this.requests.get(id);if(!row)return;
  if(method==="Network.responseReceived"){
   row.status=p.response.status;
   row.ttfbMs=Date.now()-row.at;
  }
  if(method==="Network.loadingFinished"||method==="Network.loadingFailed"){
   row.ms=Date.now()-row.at;row.bytes=p.encodedDataLength||0;
   if(method.endsWith("Failed"))row.status=clean(p.errorText);
   if(row.status>=400||method.endsWith("Failed"))this.log("network",row.method+" "+row.url+" "+row.status);
   if(this.payloads&&!this.expiresAt&&row.bytes<=8192&&["XHR","Fetch"].includes(row.type)&&method.endsWith("Finished")){
    this.cdp("Network.getResponseBody",{requestId:id}).then(v=>{if(!v.base64Encoded)row.response=safeJson(v.body);}).catch(()=>{});
   }
   this.requests.delete(id);
  }
 }
 async telemetry(){
  const {vitals,longTasks}=await this.dom("telemetry");
  const requests=this.net.filter(row=>row.type!=="WebSocket"&&row.status!=="pending");
  const latency=requests.map(row=>row.ms).sort((a,b)=>a-b);
  const network={requests:requests.length,p95Ms:latency[Math.ceil(latency.length*.95)-1]??null,
   failed:requests.filter(row=>typeof row.status!=="number"||row.status>=400).length,
   bytes:requests.reduce((n,row)=>n+row.bytes,0)};
  const warnings=[];
  for(const [key,limit] of Object.entries({lcpMs:2500,cls:.1,inpCandidateMs:200,ttfbMs:800,fcpMs:1800})){
   if(vitals[key]>limit)warnings.push(key+" "+vitals[key]+" exceeds "+limit);
  }
  if(longTasks.maxMs>100)warnings.push("Main thread blocked for "+longTasks.maxMs+" ms");
  if(network.failed)warnings.push(network.failed+" failed HTTP requests");
  return {vitals,longTasks,network,errors:this.errors.slice(),warnings};
 }
 async metrics(){
  const stats=await this.dom("metrics");
  const {metrics}=await this.cdp("Performance.getMetrics");
  const v=Object.fromEntries(metrics.map(m=>[m.name,m.value]));
  const pid=this.wc.getOSProcessId(),proc=app.getAppMetrics().find(p=>p.pid===pid);
  return {...stats,pid,cpuPercent:proc?.cpu.percentCPUUsage,memoryKB:proc?.memory.workingSetSize,heapBytes:v.JSHeapUsedSize,nodes:v.Nodes,listeners:v.JSEventListeners,layoutMs:Math.round(v.LayoutDuration*1000),scriptMs:Math.round(v.ScriptDuration*1000),pending:this.requests.size,connections:this.sockets.size};
 }
 async profile(ms=1000){
  number(ms,100,10000);
  await this.cdp("Profiler.enable");
  try{
   await this.cdp("Profiler.start");
   await delay(ms);
   const {profile:p}=await this.cdp("Profiler.stop");
   return {durationMs:(p.endTime-p.startTime)/1000,samples:p.samples?.length||0,hot:p.nodes.filter(n=>n.hitCount).sort((a,b)=>b.hitCount-a.hitCount).slice(0,20).map(n=>({name:clean(n.callFrame.functionName||"anonymous",100),url:publicURL(n.callFrame.url),line:n.callFrame.lineNumber+1,samples:n.hitCount}))};
  }finally{if(!this.closed)await this.cdp("Profiler.disable").catch(()=>{});}
 }
 async interact(a,inspect=false){
  const type=inspect?"inspect":string(a.type,32),ms=number(a.ms??3000,0,30000);
  if(type==="navigate"){
   check(this.allowed(a.url),"Unapproved navigation");await this.wc.loadURL(a.url);return {ok:true};
  }
  if(type==="wait"&&!a.selector&&!a.text){await delay(ms);this.assertLive();return {ok:true};}
  check(["click","fill","press","wait","assert","scroll","inspect"].includes(type),"Unsupported interaction");
  const step={type,selector:string(a.selector??"",1024),text:string(a.text??"")};
  if(type==="fill")step.value=string(a.value,2048);
  if(type==="press")step.key=string(a.key,30);
  if(a.x!=null||type==="scroll"){
   step.x=number(a.x??0,0,100000);step.y=number(a.y??0,0,100000);
  }
  const end=Date.now()+ms;
  do{
   const status=await this.dom(inspect?"inspect":"interact",step);
   check(!status?.error,status?.error);
   if(!status.pending){
    const {locationHint,...result}=status;
    const source=locationHint&&sourceHint(locationHint);
    return source?{...redact(result),source}:redact(result);
   }
   if(Date.now()>=end)break;
   await delay(80);
  }while(!this.closed);
  throw Error("Runtime target or assertion not matched");
 }
 async region(selector){
  if(!selector)return;
  const rect=await this.dom("region",{selector:string(selector,1024)});
  check(!rect.error&&!rect.pending,rect.error||"Component not found");
  return rect;
 }
 async image(region){
  if(this.secrets.size){
   const text=await this.dom("screenText");
   check(text.length<=262144&&text===this.scrub(text),"Capture blocked while login information may be visible");
  }
  // CDP returns a lossless bitmap for the guest alone, even if its native
  // view has been temporarily detached from Architect.
  const {width,height}=this.config;
  const temporary=this.view&&!this.attached;
  if(temporary){
   // A detached WebContentsView does not produce frames. Mount it outside
   // the window for this capture without moving any of the displayed tiles.
   this.view.setBounds({x:-width-1,y:-height-1,width,height});
   this.win.contentView.addChildView(this.view);
  }
  try{
   if(temporary){
    await this.cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:this.config.dpi,mobile:false,scale:1});
    return await timed(this.wc.capturePage(undefined,{stayHidden:true}),5000,"Temporary capture timeout");
   }
   const position=region?{x:region.scrollX,y:region.scrollY}:await this.dom("position");
   this.wc.invalidate();
   const data=await this.cdp("Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:true,clip:{...position,width,height,scale:1}});
   return nativeImage.createFromBuffer(Buffer.from(data.data,"base64"));
  }finally{
   if(temporary&&!this.attached&&!this.win.isDestroyed())this.win.contentView.removeChildView(this.view);
  }
 }
 async call(action,a={}){
  this.assertLive();
  try{return this.scrub(await this.runAction(action,a));}
  catch(e){if(!this.secrets.size)throw e;throw Error(this.scrub(e.message));}
 }
 async runAction(action,a){
  switch(action){
   case "reference":return imageResult(referenceImage(a,await this.region(a.selector)));
   case "capture":case "compare":{
    const region=a.selector?await this.region(a.selector):undefined;
    const image=crop(await this.image(region),region);
    const result=action==="capture"?imageResult(image):compare(image,a,region);
    return region?{...result,region}:result;
   }
   case "simulate":return this.simulate(a);
   case "telemetry":return this.telemetry();
   case "metrics":return this.metrics();
   case "state":return {...redact(await this.dom("state")),url:publicURL(this.wc.getURL())};
   case "storage":return redact(await this.dom(action));
   case "accessibility":{
    const basic=await this.dom(action);
    const {coverage,findings}=await inspectWorld(this.wc,analyzeDom,{maxNodes:1800,maxFindings:64});
    const checks=findings.map(normalizeFinding).map(({rule,message,severity,rect})=>({rule,message,severity,rect}));
    return redact({...basic,contrastChecked:coverage.contrastChecked,contrastUnknown:coverage.contrastUnknown,
     truncated:basic.truncated||coverage.truncated||coverage.findingsTruncated,issues:[...basic.issues,...checks]});
   }
   case "inspect":return this.interact(a,true);
   case "interact":return this.interact(a);
   case "navigate":return this.interact({type:"navigate",url:a.url});
   case "reload":{
    const url=address(this.wc.getURL());
    if(/^#ticket=/.test(url.hash))url.hash="";
    await this.wc.loadURL(url.href);return {ok:true};
   }
   case "network":{
    const items=this.net.slice(-Math.floor(number(a.limit??60,1,200))).map(({payload,response,...entry})=>a.payloads===true&&this.payloads?{...entry,payload,response}:entry);
    return {items,connections:this.sockets.size,pending:this.requests.size};
   }
   case "reset":return this.reset(a.seed);
   case "profile":return this.profile(a.ms);
   case "record":
    this.recording=a.enabled!==false;
    if(this.recording)this.steps=[];
    return {recording:this.recording,steps:this.steps.slice()};
   case "recording":return {recording:this.recording,steps:this.steps.slice()};
   case "replay":{
    const steps=a.steps??this.steps;
    check(Array.isArray(steps)&&steps.length>0&&steps.length<=200,"Expected 1 to 200 steps");
    this.replaying=true;
    const start=Date.now();let i=0;
    try{
     for(const step of steps){
      this.assertLive();
      check(Date.now()-start<90000,"Scenario timeout");
      await this.interact(step);i++;
     }
     return {ok:true,count:i,ms:Date.now()-start};
    }catch(e){throw Error("Step "+(i+1)+": "+e.message);}
    finally{this.replaying=false;}
   }
   default:throw Error("Unknown runtime client operation");
  }
 }
 async close(){
  if(this.closed)return;
  this.bounds(null);
  this.closed=true;
  clearTimeout(this.authTimer);this.expiresAt=undefined;this.secrets.clear();this.errors=[];
  this.recording=false;this.steps=[];this.net=[];this.requests.clear();this.sockets.clear();
  if(this.wc&&!this.wc.isDestroyed()){
   if(this.wc.debugger.isAttached())this.wc.debugger.detach();
   this.wc.close({waitForBeforeUnload:false});
  }
  if(this.parking&&!this.parking.isDestroyed())this.parking.destroy();
  if(this.session){
   await Promise.allSettled([this.session.closeAllConnections(),this.session.clearStorageData(),this.session.clearCache()]);
   this.session.webRequest.onBeforeSendHeaders(null);
   this.session.webRequest.onBeforeRequest(null);
   this.session.webRequest.onHeadersReceived(null);
  }
 }
}
module.exports={RuntimeBrowser};
