// Read expectations from exact saved/imported source bytes, not CSS variables
// reported by the consumer. The browser only supplies measured facts.
function validContract(c){
 const integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
 const padding=v=>Array.isArray(v)&&v.length===3&&v.every(n=>integer(n,0,128));
 const variant=v=>v&&integer(v.at,1,4096)&&padding(v.padding)&&integer(v.gap,0,128);
 const a=c?.article,r=c?.rail;
 const validRail=()=>!!r&&integer(r.min,100,1000)&&integer(r.max,r.min,1600)&&integer(r.default,r.min,r.max)&&integer(r.step,1,100);
 const base=c?.version===1&&typeof c.key==="string"&&/^layout\.[a-z0-9.-]{1,100}$/.test(c.key)&&integer(c.tolerance,0,2);
 if(!base)return false;
 if(c.kind!=="master-detail"){
  if(!["dashboard","contextual-workspace","gallery","canvas"].includes(c.kind)||!["inset","compactInset","gap"].every(k=>integer(c[k],0,128))||!integer(c.headerHeight,24,128)||!integer(c.compactAt,200,4096))return false;
  if(c.kind==="dashboard")return integer(c.primaryWeight,20,80);
  if(c.kind==="gallery")return integer(c.cardMin,80,1024);
  return validRail()&&integer(c.compactAt,r.max+160,4096)&&integer(c.splitter,4,32);
 }
 return
 !!r&&integer(r.min,100,1000)&&integer(r.max,r.min,1600)&&integer(r.default,r.min,r.max)&&integer(r.step,1,100)&&
 integer(c.header?.height,24,128)&&integer(c.header?.bottomBorder,0,4)&&integer(c.splitter,4,32)&&integer(c.compactAt,r.max+160,4096)&&
 !!a&&integer(a.maxWidth,200,4096)&&padding(a.padding)&&integer(a.gap,0,128)&&variant(a.medium)&&variant(a.narrow)&&a.narrow.at<a.medium.at&&
 integer(a.short?.at,1,4096)&&integer(a.short?.top,0,128)&&integer(a.short?.bottom,0,128)&&integer(a.short?.gap,0,128)&&integer(c.tolerance,0,2);
}
function spatialContracts(source,identity){
 const found=[],problems=[],seen=new Set();
 const read=(path,owner)=>{
  if(seen.has(path))return;seen.add(path);
  const bytes=source.raw.get(path)?.bytes;
  try{
   if(!bytes||bytes.length>16384)throw Error("Layout contract missing or too large");
   const contract=JSON.parse(bytes.toString("utf8"));
   if(!validContract(contract))throw Error("Unsupported or invalid layout contract");
   found.push({contract,owner:{...owner,path}});
  }catch(e){problems.push({owner:{...owner,path},reason:String(e.message||e)});}
 };
 if(source.manifest.component?.role==="spatial-layout"){
  read("spatial-layout.json",identity);
 }
 for(const pin of source.manifest.libraryPins||[]){
  if(pin.locked!==true||typeof pin.into!=="string")continue;
  const path=pin.into+"/spatial-layout.json";
  if(source.raw.has(path))read(path,{id:pin.id,revision:pin.revision,rootHash:pin.rootHash});
 }
 return {contracts:found.slice(0,32),problems:problems.slice(0,32)};
}
// Serialized into the existing isolated-world DOM inspection. No access to
// Core, arbitrary rule scripts, the network, or the live project.
function observeSpatial({root,css,rect,visible,finding,view,spatial}){
 const coverage={declared:spatial?.contracts?.length||0,observed:0,passed:0,failed:0,unknown:0,layouts:[]};
 if(!spatial)return coverage;
 const candidates=[...root.querySelectorAll("[data-spatial-layout]")].filter(visible),roots=candidates.slice(0,32);
 if(candidates.length>roots.length)coverage.unknown+=candidates.length-roots.length;
 for(const problem of spatial.problems||[]){
  coverage.unknown++;
  finding("spatial-contract-unavailable",root,"Layout contract cannot be checked",rect(root),problem,"review");
 }
 for(const el of roots){
  const key=el.getAttribute("data-spatial-layout"),matches=(spatial.contracts||[]).filter(v=>v.contract.key===key);
  if(matches.length!==1){
   coverage.unknown++;finding("spatial-contract-unavailable",el,"No unique pinned layout contract",rect(el),{key,matchingContracts:matches.length},"review");continue;
  }
  const {contract:c,owner}=matches[0],issues=[],box=rect(el),mode=el.getAttribute("data-spatial-mode"),compact=el.clientWidth<c.compactAt;
  const compare=(slot,property,actual,expected)=>{
   if(typeof expected==="number"?typeof actual!=="number"||!Number.isFinite(actual)||Math.abs(actual-expected)>c.tolerance:actual!==expected)issues.push({slot,property,observed:actual??null,expected});
  };
  const slot=name=>{
   const nodes=[...el.querySelectorAll('[data-spatial-slot="'+name+'"]')].filter(e=>e.closest("[data-spatial-layout]")===el&&visible(e));
   if(nodes.length!==1){issues.push({slot:name,property:"visible instances",observed:nodes.length,expected:1});return null}return nodes[0];
  };
  const hidden=name=>{
   const count=[...el.querySelectorAll('[data-spatial-slot="'+name+'"]')].filter(e=>e.closest("[data-spatial-layout]")===el&&visible(e)).length;
   compare(name,"visible instances",count,0);
  };
  const record=()=>{
   coverage.observed++;
   if(coverage.layouts.length<8){
    const slots=[...el.querySelectorAll("[data-spatial-slot]")].filter(e=>e.closest("[data-spatial-layout]")===el&&visible(e)).slice(0,18)
     .map(e=>({slot:e.getAttribute("data-spatial-slot"),rect:rect(e)}));
    coverage.layouts.push({key,owner,mode,rect:box,slots,railMode:el.getAttribute("data-spatial-rail-mode"),overrideReason:el.getAttribute("data-spatial-override-reason"),violations:issues.slice(0,24)});
   }
   if(issues.length){coverage.failed++;finding("spatial-contract",el,"Rendered layout differs from its pinned spatial contract",box,{key,owner,mode,violations:issues.slice(0,24)},"error");}else coverage.passed++;
  };
  if(c.kind!=="master-detail"){
   const header=slot("header"),body=slot("body");
   if(header&&body){
    const h=rect(header),b=rect(body),bs=css(body),inset=compact?c.compactInset:c.inset,contentWidth=body.clientWidth-2*inset;
    compare("header","height",h.height,c.headerHeight);
    compare("header","width",h.width,box.width);compare("header","top",h.y,box.y);
    compare("body","top",b.y,h.y+h.height);compare("body","width",b.width,box.width);
    for(const edge of ["Top","Right","Bottom","Left"])compare("body","padding "+edge,parseFloat(bs["padding"+edge]),inset);
    compare("body","row gap",parseFloat(bs.rowGap),c.gap);
    compare("body","column gap",parseFloat(bs.columnGap),c.gap);
    if(c.kind==="gallery"){
     compare("workspace","mode",mode,"gallery");
     const grid=slot("grid");
     if(grid){
      const gr=rect(grid),g=css(grid),cols=Math.max(1,Math.floor((contentWidth+c.gap)/(c.cardMin+c.gap)));
      compare("grid","width",gr.width,contentWidth);
      compare("grid","column gap",parseFloat(g.columnGap),c.gap);compare("grid","row gap",parseFloat(g.rowGap),c.gap);
      const cards=[...grid.querySelectorAll('[data-spatial-slot="card"]')].filter(e=>e.closest("[data-spatial-layout]")===el&&visible(e));
      const width=(contentWidth-(cols-1)*c.gap)/cols;
      let rowTop=gr.y,rowBottom=gr.y;
      for(const [i,card] of cards.slice(0,64).entries()){
       const v=rect(card);if(i%cols===0&&i>0){rowTop=rowBottom+c.gap;rowBottom=rowTop;}
       compare("card "+(i+1),"width",v.width,width);
       compare("card "+(i+1),"column start",v.x,gr.x+(i%cols)*(width+c.gap));
       compare("card "+(i+1),"row start",v.y,rowTop);rowBottom=Math.max(rowBottom,v.y+v.height);
      }
      if(cards.length>64)coverage.unknown++;
     }
    }else if(c.kind==="dashboard"){
     const primary=slot("primary");
     const secondaryNodes=[...el.querySelectorAll('[data-spatial-slot="secondary"]')].filter(e=>e.closest("[data-spatial-layout]")===el&&visible(e));
     const secondary=secondaryNodes[0];if(secondaryNodes.length>1)issues.push({slot:"secondary",property:"visible instances",observed:secondaryNodes.length,expected:1});
     const expectedMode=compact||!secondary?"stack":"columns";compare("workspace","mode",mode,expectedMode);
     if(primary){
      const p=rect(primary),w=expectedMode==="columns"?(contentWidth-c.gap)*c.primaryWeight/100:contentWidth;
      compare("primary","width",p.width,w);compare("primary","start",p.x,b.x+inset);
      if(secondary){const a=rect(secondary);compare("secondary","width",a.width,expectedMode==="columns"?contentWidth-c.gap-w:contentWidth);
       if(expectedMode==="columns"){compare("secondary","gap",a.x-(p.x+p.width),c.gap);compare("secondary","top",a.y,p.y);}
       else{compare("secondary","start",a.x,p.x);compare("secondary","gap",a.y-(p.y+p.height),c.gap);}
      }
     }
    }else{
     compare("workspace","mode",compact?["primary","secondary"].includes(mode):["primary","secondary","split"].includes(mode),true);
     const primary=mode!=="secondary"?slot("primary"):null,secondary=mode!=="primary"?slot("secondary"):null;
     if(!primary)hidden("primary");if(!secondary)hidden("secondary");
     if(mode==="split"&&primary&&secondary){
      const p=rect(primary),a=rect(secondary),railMode=el.getAttribute("data-spatial-rail-mode"),adjusted=railMode==="resized"||railMode==="override";
      const preferred=adjusted?Number(el.getAttribute("data-spatial-rail-width")):c.rail.default;
      if(adjusted&&(!Number.isFinite(preferred)||preferred<c.rail.min||preferred>c.rail.max))issues.push({slot:"secondary",property:"allowed resize range",observed:preferred,expected:[c.rail.min,c.rail.max]});
      if(railMode==="override"&&!el.getAttribute("data-spatial-override-reason")?.trim())issues.push({slot:"secondary",property:"override reason",observed:null,expected:"Documented reason"});
      compare("secondary","width",a.width,preferred);compare("primary","width",p.width,contentWidth-preferred);
      const left=c.kind==="canvas"?a:p,right=c.kind==="canvas"?p:a;
      compare("workspace","start",left.x,b.x+inset);compare("workspace","seam",right.x-left.x-left.width,0);
      const splitter=slot("splitter");if(splitter){compare("splitter","width",rect(splitter).width,c.splitter);compare("splitter","center",rect(splitter).x+rect(splitter).width/2,right.x)}
     }else{
      hidden("splitter");const pane=primary||secondary;if(pane){compare("pane","width",rect(pane).width,contentWidth);compare("pane","start",rect(pane).x,b.x+inset)}
     }
    }
   }
   record();continue;
  }
  compare("workspace","responsive mode",compact?["index","detail"].includes(mode):["split","detail"].includes(mode),true);
  const left=mode==="split"||mode==="index"?slot("index"):null,right=mode==="split"||mode==="detail"?slot("detail"):null;
  if(mode==="detail")hidden("index");if(mode==="index")hidden("detail");
  if(mode!=="split")hidden("splitter");
  if(left){compare("index","x",rect(left).x-box.x,0);compare("index","y",rect(left).y-box.y,0);compare("index","height",rect(left).height,box.height)}
  if(right){compare("detail","y",rect(right).y-box.y,0);compare("detail","height",rect(right).height,box.height)}
  if(mode==="split"&&left&&right){
   const railMode=el.getAttribute("data-spatial-rail-mode"),adjusted=railMode==="resized"||railMode==="override",preferred=Number(el.getAttribute("data-spatial-rail-width"));
   if(railMode==="override"&&!el.getAttribute("data-spatial-override-reason")?.trim())issues.push({slot:"index",property:"override reason",observed:null,expected:"Documented reason"});
   const expected=adjusted?preferred:c.rail.default;
   if(adjusted&&(!Number.isFinite(preferred)||preferred<c.rail.min||preferred>c.rail.max))issues.push({slot:"index",property:"allowed resize range",observed:preferred,expected:[c.rail.min,c.rail.max]});
   compare("index","width",rect(left).width,expected);
   compare("detail","gap",rect(right).x-(rect(left).x+rect(left).width),0);
   compare("detail","right",rect(right).x+rect(right).width,box.x+box.width);
   const splitter=slot("splitter");if(splitter){compare("splitter","width",rect(splitter).width,c.splitter);compare("splitter","center",rect(splitter).x+rect(splitter).width/2,rect(right).x);compare("splitter","top",rect(splitter).y,box.y+c.header.height)}
  }else if(left)compare("index","width",rect(left).width,box.width);else if(right){compare("detail","x",rect(right).x-box.x,0);compare("detail","width",rect(right).width,box.width)}
  const lh=left?slot("indexHeader"):null,rh=right?slot("detailHeader"):null;
  for(const [name,header,pane] of [["indexHeader",lh,left],["detailHeader",rh,right]])if(header&&pane){
   const h=rect(header),p=rect(pane),s=css(header);compare(name,"height",h.height,c.header.height);compare(name,"top",h.y,p.y);compare(name,"width",h.width,pane.clientWidth);compare(name,"top border",parseFloat(s.borderTopWidth),0);compare(name,"bottom border",parseFloat(s.borderBottomWidth),c.header.bottomBorder);
  }
  if(lh&&rh){compare("detailHeader","alignment",rect(rh).y+rect(rh).height,rect(lh).y+rect(lh).height);compare("detailHeader","surface",css(rh).backgroundColor,css(lh).backgroundColor)}
  if(right){
   const scroll=slot("detailScroll"),article=slot("article");
   if(scroll&&article){
    const w=scroll.clientWidth,a=c.article,variant=w<=a.narrow.at?a.narrow:w<=a.medium.at?a.medium:a,short=view.innerHeight<=a.short.at;
    const expected=Math.min(w,a.maxWidth),bounds=rect(article),s=css(article),sr=rect(scroll);
    compare("article","width",bounds.width,expected);
    compare("article","center",bounds.x+bounds.width/2,sr.x+scroll.clientLeft+w/2);
    compare("article","padding top",parseFloat(s.paddingTop),short?a.short.top:variant.padding[0]);
    compare("article","padding inline start",parseFloat(s.paddingLeft),variant.padding[1]);
    compare("article","padding inline end",parseFloat(s.paddingRight),variant.padding[1]);
    compare("article","padding bottom",parseFloat(s.paddingBottom),short?a.short.bottom:variant.padding[2]);
    compare("article","gap",parseFloat(s.rowGap),short?a.short.gap:variant.gap);
   }
  }
  record();
 }
 return coverage;
}
module.exports={validContract,spatialContracts,observeSpatial};
