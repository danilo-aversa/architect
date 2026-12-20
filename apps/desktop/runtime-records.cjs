"use strict";
const {randomUUID}=require("node:crypto");
const grant={transport:"desktop",architecture:true,collaboration:true,plan:true,write:true};
function normalized(raw){
 let value=String(raw).toLowerCase().replace(/["'\s]/g,"");
 if(/^#[\da-f]{3}$/.test(value))value="#"+[...value.slice(1)].map(c=>c+c).join("");
 const rgb=/^rgb\((\d+),(\d+),(\d+)\)$/.exec(value);
 return rgb?"#"+rgb.slice(1).map(s=>Number(s).toString(16).padStart(2,"0")).join(""):value;
}
class RuntimeRecords{
 constructor(options){Object.assign(this,options);}
 async rows(projectId,query){
  const rows=[];let offset=0;
  do{
   const page=await this.core.call("project.query",{projectId,limit:100,offset,budgetBytes:32768,_grant:grant,...query});
   rows.push(...page.items);
   if(page.nextOffset!=null&&page.nextOffset<=offset)throw Error("Unable to read additional project items");
   offset=page.nextOffset;
  }while(offset!=null);
  return rows;
 }
 async links(p,auth){
  const result={tasks:[],criteria:[]};
  const domains=[];
  if(!auth||auth.plan)domains.push("criterion");
  if(!auth||auth.collaboration)domains.push("work");
  if(!domains.length)return result;
  const items=await this.rows(p,{view:"search",domains,_grant:{...grant,plan:domains.includes("criterion"),collaboration:domains.includes("work")}});
  for(const item of items){
   if(item.domain==="work")result.tasks.push({id:item.id,name:item.title});
   if(item.domain==="criterion")result.criteria.push({id:item.id,name:item.title});
  }
  return result;
 }
 async designs(p){
  const items=await this.rows(p,{view:"lab",profile:"designs"});
  return items.filter(v=>!v.folder).map(({id,name,revision})=>({id,name,revision}));
 }
 async reference(projectId,a,guard){
  const id=a.designId,theme=a.theme==="dark"?"dark":"light";
  const record=await this.core.call("architecture.get",{projectId,id});guard();
  const ui=record.model?.ui,revision=record.revision;
  if(record.archived||!ui||!["Study","Prototype"].includes(ui.subtype)||ui.source?.component)throw Error("Select an active Design");
  if(a.designRevision&&a.designRevision!==revision)throw Error("Design revision changed");
  const metadata={designId:id,designRevision:revision};
  const asset=ui.assets?.at(-1);
  if(asset){
   const image=await this.core.call("architecture.ui.asset.get",{projectId,hash:asset.hash});
   return {...metadata,hex:image.hex,mime:image.mime};
  }
  if(ui.source){
   const image=await this.thumbnails.get({projectId,id,revision,theme});
   if(!image.hex||image.status==="stale")throw Error("No current preview available");
   return {...metadata,hex:image.hex,mime:image.mime};
  }
  if(ui.externalComposition||ui.subtype!=="Prototype")throw Error("Save a reference image for this design first");
  const {VisualLab}=require("./ux-lab.cjs");
  const lab=new VisualLab({core:this.core,projectId,temp:this.temp,architectureShared:true,architectureWrite:false,mutated:()=>{},isActive:()=>this.selected()===projectId});
  try{
   const screen=a.screen||ui.initialScreen||ui.frames?.[0]?.name||ui.nodes?.[0]?.screen||"Main";
   const capture=await lab.capturePrototype({id,revision,screen,theme,viewport:a.viewport||"1320x850"});guard();
   return {...metadata,screen,hex:lab.get(capture.id).bytes.toString("hex"),mime:"image/png"};
  }finally{lab.dispose();}
 }
 async compare(p,b,a,guard){
  const {hex,designId,designRevision,screen}=await this.reference(p,a,guard);guard();
  let png=hex;
  if(!hex.startsWith("89504e47")){
   const image=require("electron").nativeImage.createFromBuffer(Buffer.from(hex,"hex"));
   if(image.isEmpty())throw Error("Design reference could not be decoded");
   png=image.toPNG().toString("hex");
  }
  return {...await b.call("compare",{...a,hex:png}),designId,designRevision,screen};
 }
 async component(p,inspection){
  const key=inspection.componentKey;
  if(!key)return null;
  const items=await this.rows(p,{view:"lab",profile:"library",query:key});
  const found=items.find(v=>v.uiKey===key||v.uiKey==="component."+key);
  return found?{id:found.id,key:found.uiKey,name:found.name,revision:found.revision}:{key,unmatched:true};
 }
 async location(projectId,component){
  if(!component?.id)return;
  const record=await this.core.call("architecture.get",{projectId,id:component.id});
  const ref=record.model?.ui?.sourceReference;
  const match=typeof ref==="string"&&/^([^:\r\n]+)(?::(\d+))?$/.exec(ref);
  if(match&&!/^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(match[1]))return {path:match[1],line:Number(match[2])||1};
 }
 async excerpt(projectId,source,guard){
  if(!source?.path)throw Error("No indexed source reference");
  const {path,line=1}=source;
  let offset=0,hash,generation;
  for(let page=0;page<64;page++){
   const part=await this.core.call("repository.preview",{projectId,path,offset,hash,generation});guard();
   const lines=part.text.split(/\r?\n/),index=line-part.firstLine;
   if(index>=0&&index<lines.length-(part.nextOffset==null?0:1)){
    const start=Math.max(0,index-5);
    return {path,line,startLine:part.firstLine+start,excerpt:lines.slice(start,index+6).map(v=>v.slice(0,600)).join("\n")};
   }
   if(part.nextOffset==null)break;
   ({hash,generation}=part);offset=part.nextOffset;
  }
  throw Error("Line unavailable. Check the source reference and repository scan");
 }
 async foundations(p,b,a){
  const theme=a.theme==="dark"?"Dark":a.theme==="light"||!a.theme?"Light":a.theme;
  const inspection=await b.call("inspect",{selector:a.selector||"body"});
  const {styles,tag,rect}=inspection;
  const component=await this.component(p,inspection);
  const tokens=await this.rows(p,{view:"foundations",profile:"tokens",foundation:{theme,target:a.designId||""}});
  const values=new Map(tokens.map(t=>[t.name,t.resolved]));
  const checks=[],mismatches=[];
  for(const [property,token] of Object.entries(a.expected||{})){
   if(!values.has(token)||!Object.hasOwn(styles,property))throw Error("Unknown token or style "+token+" / "+property);
   const item={property,token,expected:values.get(token),actual:styles[property]};
   checks.push(item);
   if(normalized(item.actual)!==normalized(item.expected))mismatches.push(item);
  }
  const matches={};
  for(const key of ["fontFamily","fontSize","fontWeight","borderRadius","backgroundColor","color","borderColor","padding","gap"]){
   matches[key]={value:styles[key],tokens:tokens.filter(t=>normalized(t.resolved)===normalized(styles[key])).map(t=>t.name)};
  }
  if(a.componentId&&component?.id!==a.componentId)mismatches.push({expected:a.componentId,actual:component?.id||null,property:"componentId"});
  return {tag,rect,theme,component,matches,checks,mismatches};
 }
 async evidence(projectId,report,a){
  const id=randomUUID(),title="Runtime · "+report.name;
  const summary=(report.success?"Passed":"Failed")+" · "+report.time+" · "+report.profileId;
  // Only publish the observations, never input data, snapshots or diagnostic payloads.
  const body=[summary,"","Revision "+(report.revision||"unavailable"),"Local report "+report.id,"",
   ...report.results.map((step,i)=>[
    (i+1)+". "+step.type,step.id,step.error?"Failed":"Completed",
    step.result?.percent!=null?"Changed pixels "+step.result.percent+"%":null,
    step.result?.designRevision?"Design "+step.result.designId+" r"+step.result.designRevision:null,
    step.result?.mismatches?"Token mismatches "+step.result.mismatches.length:null,
    step.result?.status?"HTTP "+step.result.status:null
   ].filter(Boolean).join(" · "))].join("\n");
  const operations=[{op:"note.create",id,title,kind:"Note",summary,body,provenance:"Declared"}];
  for(const [targetKind,targetId] of [["work",a.workId],["criterion",a.criterionId]]){
   if(targetId)operations.push({op:"link.create",id:randomUUID(),fromKind:"note",fromId:id,targetKind,targetId,relation:"documents",rationale:summary});
  }
  await this.core.call("project.edit",{projectId,requestId:randomUUID(),operations,_grant:grant});
  this.mutate({type:"knowledge",projectId,id,revision:"1"});
  return {id,title,linked:operations.length-1};
 }
}
module.exports={RuntimeRecords};
