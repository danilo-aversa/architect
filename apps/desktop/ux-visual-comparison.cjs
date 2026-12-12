function inside(rect,x,y){return x>=rect.x&&x<rect.x+rect.width&&y>=rect.y&&y<rect.y+rect.height;}

function comparePixels(before,after,width,height,{region,masks,includeDiff=false}={}){
 masks??=[];
 function valid(rect){
  return rect&&[rect.x,rect.y,rect.width,rect.height].every(Number.isInteger)&&rect.x>=0&&rect.y>=0&&
   rect.width>0&&rect.height>0&&rect.x+rect.width<=width&&rect.y+rect.height<=height;
 }
 if(before.length!==after.length||before.length!==width*height*4)throw Error("Incompatible pixel buffers");
 const area=region??{x:0,y:0,width,height};
 if(!valid(area)||!Array.isArray(masks)||masks.length>8||masks.some(m=>!valid(m.rect)||typeof m.reason!=="string"||!m.reason.trim()||m.reason.length>256))
  throw Error("Choose pixel regions within the image and a reason for each mask");
 const overlay=includeDiff?Buffer.from(after):null;
 let exact=0,changed=0,maxDelta=0,compared=0,masked=0,minX=width,minY=height,maxX=-1,maxY=-1;
 for(let y=area.y;y<area.y+area.height;y++)for(let x=area.x;x<area.x+area.width;x++){
  if(masks.some(({rect})=>inside(rect,x,y))){masked++;continue;}
  compared++;
  const i=(y*width+x)*4;
  const delta=Math.max(Math.abs(before[i]-after[i]),Math.abs(before[i+1]-after[i+1]),Math.abs(before[i+2]-after[i+2]),Math.abs(before[i+3]-after[i+3]));
  if(delta)exact++;
  if(delta>16){
   changed++;minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
   if(overlay){overlay[i]=32;overlay[i+1]=39;overlay[i+2]=240;overlay[i+3]=255;}
  }
  maxDelta=Math.max(maxDelta,delta);
 }
 if(!compared)return {status:"incomparable",reason:"The masks exclude the entire selected region"};
 return {status:"compared",comparedPixels:compared,maskedPixels:masked,region:area,masks,
  changedPixels:changed,ratio:changed/compared,exactChangedPixels:exact,exactRatio:exact/compared,maxDelta,
  changedBounds:changed?{x:minX,y:minY,width:maxX-minX+1,height:maxY-minY+1}:null,overlay};
}

function conditions(v){
 return {scenario:v.scenario,theme:v.theme,viewport:v.viewport,source:v.source,version:v.version,
  ...(v.source==="electron-executable-prototype"?{prototypeId:v.prototypeId,sourceRevision:v.revision}:{}),
  ...(v.conditions?{comparisonKey:v.conditions.comparisonKey,rootHash:v.conditions.rootHash,readiness:v.conditions.readiness.status}:{}),
  ...(v.screen?{screen:v.screen}:{}),runtime:v.runtime,deviceScaleFactor:v.deviceScaleFactor};
}
function incompatibility(v,prior,selection){
 if(!prior?.runtime)return "The selected reference has no recorded renderer conditions";
 if(v.source==="electron-executable-prototype"&&prior.source===v.source){
  if(v.conditions?.readiness.status!=="settled"||prior.readiness!=="settled")return "Executable capture is live, animated, unstable or lacks readiness evidence";
  if(v.conditions.comparisonKey!==prior.comparisonKey)return "Executable screen, fixture, recipe, analyzer or build differs";
  if(v.prototypeId!==prior.prototypeId){
   const base=v.conditions.base;
   if(base?.id!==prior.prototypeId||base?.revision!==prior.sourceRevision||base?.rootHash!==prior.rootHash)return "Choose the pinned original as the candidate baseline";
  }
 }
 if(v.runtime!==prior.runtime||v.deviceScaleFactor!==prior.deviceScaleFactor)return "Renderer runtime or device scale differs";
 if(selection?.screen&&selection.screen!==prior.screen)return "The selected screen differs from the saved reference screen";
 if(selection?.implementationScenario&&selection.implementationScenario!==v.scenario)return "The selected scenario differs from the implementation capture";
 if(v.theme!==prior.theme||v.viewport.width!==prior.viewport.width||v.viewport.height!==prior.viewport.height)return "Theme or viewport differs";
 if(v.source===prior.source){
  if(v.source==="electron-executable-prototype"&&v.prototypeId===prior.prototypeId&&v.scenario!==prior.scenario)return "Executable preview state differs";
  if(v.scenario!==prior.scenario&&(v.screen!==prior.screen||!v.screen))return "Screen or scenario differs";
 }else if(!selection?.screen||selection.screen!==prior.screen||selection.implementationScenario!==v.scenario||v.source!=="electron-renderer-fixture"){
  return "Select the exact reference screen and matching implementation scenario";
 }
 return null;
}
module.exports={comparePixels,conditions,incompatibility};
