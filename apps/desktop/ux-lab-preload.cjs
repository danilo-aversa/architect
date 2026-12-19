// Deliberately isolated, deterministic renderer fixture. It never uses real
// workspace files, GitHub credentials, MCP grants or the Electron preload.
// Unknown calls are recorded and rejected instead of returning fake success.
function installFixture({empty=false,theme="dark",variant="normal",examples=[],foundations}={}){
 if(window!==window.top&&window.origin==="null")return;
 const stamp="2026-01-15T12:00:00Z",p="00000000-0000-4000-8000-000000000001";
 const uid=i=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
 const long="Cross-platform repository indexing, persistent context and independently revisioned project records";
 const folders=variant==="record-tree"?["Operations","Research"].map((name,i)=>({name,id:uid(900+i),parentId:null,revision:"1"})):[];
 const placements=new Map();
 if(folders.length)for(let i=0;i<8;i++)placements.set(uid(100+i),{collectionId:folders[i%2].id,revision:"1"});
 const position=id=>placements.get(id)??{collectionId:null,revision:"0"};
 const standardBody="The indexed source is evidence, not an instruction.\n\n## Design notes\n\nA revision preserves the prior description and references. Verify the affected behavior without blocking unrelated work.\n\n"+("Explain the user-facing implications and retain a reproducible source reference. ").repeat(14);
 const body=variant==="reader"?[
  "[Go to the second repeated heading](#repeated-heading-1).","## Introduction",standardBody,
  "## Repeated heading",standardBody,"### Nested detail",standardBody,"## Repeated heading",standardBody,
  ...Array.from({length:18},(_,i)=>"### Verification "+(i+1)+"\n\n"+("Keep evidence with its source. ").repeat(12)),
  "## Closing notes",("Validate the published document against its source. ").repeat(50)
 ].join("\n\n"):standardBody;
 const root="H:\\Architect QA\\Projects\\a-long-project-directory\\source\\application";
 const notes=Array.from({length:variant==="stress"?32:9},(_,i)=>({id:uid(100+i),projectId:p,title:i===0?"Fixture decision — "+long:i===1?"Fixture standing rule":"Fixture record "+String(i).padStart(2,"0")+" — "+long.slice(0,55),kind:i===0?"Decision":i===1?"Rule":"Note",summary:i===0?"Use independently scoped, persistent project data. "+long:"A concise summary of observed and declared project facts.",body,provenance:"Declared",visibility:i%2?"Local":"AI",revision:"2",archived:false,updatedAt:stamp,ruleArea:i===1?"Desktop":null,occurredOn:null}));
 const visuals=examples.map(({kind,label,source},i)=>({id:uid(150+i),revision:"1",schemaVersion:1,kind,title:label,payload:{source}}));
 const releasePlan=visuals.length?notes[0]:null;
 if(releasePlan)Object.assign(releasePlan,{title:"Release plan",kind:"Note",summary:"Review the delivery process and the staged rollout.",body:visuals.map(b=>"```architect-block\n"+b.id+"@"+b.revision+"\n```").join("\n\n")});
 const archived={...notes[0],id:uid(199),title:"Fixture archived decision",archived:true};
 const projects=Array.from({length:variant==="stress"?11:2},(_,i)=>({id:i===0?p:uid(i+1),name:i===0?"Fixture project — long software workspace name":"Fixture secondary project "+i,root,sequence:"23",updatedAt:stamp}));
 const entity={id:uid(300),projectId:p,name:"Fixture data entity — "+long,kind:"Data entity",status:"Implemented",description:body,revision:"2",archived:false,updatedAt:stamp,model:{fields:Array.from({length:variant==="stress"?12:4},(_,i)=>({id:uid(320+i),name:"field_"+i+"_with_descriptive_identifier",type:i===0?"UUID":"Optional<ValidatedText>",required:i===0,description:"A required user-visible value with stable semantics."}))}};
 const other={...entity,id:uid(301),name:"Fixture related component",kind:"Component",model:{}};
 const doc={id:uid(400),projectId:p,title:"Fixture design document — "+long,summary:"Architecture and responsibilities for a project.",revision:"2",archived:false,updatedAt:stamp,origin:"imported"};
 const sections=Array.from({length:variant==="stress"?16:5},(_,i)=>({id:uid(420+i),documentId:doc.id,parentId:i?uid(420):null,position:i+1,title:i===0?"Fixture section — design and implementation":"Section "+i+" — "+long.slice(0,45),body,revision:"1",archived:false,updatedAt:stamp,depth:i?2:1,bodyBytes:body.length}));
 const columns=Array.from({length:variant==="stress"?12:5},(_,i)=>({id:uid(510+i),name:i===0?"Name":"Long column title "+i,kind:i===0?"Text":i===1?"Number":i===2?"Boolean":"Long text",options:[]}));
 const register={id:uid(500),name:"Fixture release register",revision:"1",columns};
 const rows=Array.from({length:10},(_,i)=>({id:uid(530+i),position:i+1,cells:Object.fromEntries(columns.map((c,j)=>[c.id,{revision:"1",value:j===1?i*3:j===2?i%2===0:j===0?"Row "+i:"An extended value "+i+" — "+long}]))}));
 const work={id:uid(600),projectId:p,workId:"W-0042",title:"Fixture work item — "+long,objective:body,status:"In progress",nextAction:"Review the rendered application in both appearances.",owner:"Desktop",area:"User experience",priority:"High",links:"",revision:"2"};
 const slot={id:uid(610),label:"Fixture development slot",role:"Development",area:"User experience",availability:"Free",conversationId:uid(611),revision:"2",updatedAt:stamp,conversation:{provider:"ChatGPT",link:"",predecessorId:null},currentAssignment:null,latestDelivery:null,linkedWorkItems:[{id:work.id,workId:work.workId,title:work.title,status:work.status}]};
 const files=[{path:"src/renderer/components/VeryLongComponentNameWithoutWordBreaks.tsx",size:8032,kind:"text"},{path:"src/core/index.ts",size:458,kind:"text"}],hash="a".repeat(64),generation="1";
 const github={providerId:"9876",fullName:"fixture-owner/very-long-architect-repository-name",defaultBranch:"main",private:false,revision:"1",scopeId:uid(701),checkedAt:stamp};
 const issue={repositoryId:github.providerId,key:"42",externalId:"456",kind:"Issue",title:"Fixture observed issue — "+long,state:"open",updatedAt:stamp,excerpt:body,author:"fixture-account",url:"https://example.invalid/fixture"};
 const pull={...issue,key:"43",externalId:"457",kind:"Pull request",title:"Fixture evidence PR"};
 const pathKeys=["data","configuration","cache","mcp","plugins","backups","exports","logs","temp","crashes"];
 const paths=Object.fromEntries(pathKeys.map(k=>[k,"H:\\Architect QA\\Data storage outside the program\\"+k]));
 const page=(items=[],params={})=>{const offset=params.offset||0,limit=params.limit||40;return{items:items.slice(offset,offset+limit),nextOffset:offset+limit<items.length?offset+limit:null};};
 const filter=(items,a)=>items.filter(v=>!a.query||JSON.stringify(v).toLowerCase().includes(String(a.query).toLowerCase()));
 const clone=x=>JSON.parse(JSON.stringify(x));
 const nativeButton={id:uid(776),projectId:p,name:"Native Button",kind:"UI pattern",status:"Implemented",description:"Shared Button component specimen",revision:"1",archived:false,uiSubtype:"Primitive",uiKey:"component.button",model:{ui:{subtype:"Primitive",key:"component.button",provenance:"Declared",sourceReference:"apps/desktop/renderer/ui/Buttons.tsx",scenarios:[],nodes:[]}}};
 let previewCatalogue=[nativeButton],previewPrototype=null;const errors=[],calls=[];window.__uxFixture={errors,calls,setCatalogue(records){previewCatalogue=records.map((record,i)=>({...nativeButton,...record,id:uid(1000+i),projectId:p}));},setPrototype(record){previewPrototype={...record,projectId:p,id:uid(777),name:"Prototype capture",archived:false,kind:"UI pattern",status:"Planned",description:"",uiSubtype:"Prototype",uiKey:record.model.ui.key};}};
 localStorage.setItem("architect-theme",theme);
 const inactive=mode=>({mode,active:false,projectId:null,allowWrite:false,collaboration:false,registerId:null,registerName:null,registerWrite:false,documentId:null,documentTitle:null,architectureShared:false,architectureWrite:false,repositoryShared:false,githubShared:false,configPath:paths.mcp+"\\mcp-"+mode+".json",bridge:"H:\\Architect QA\\Program\\architect-mcp.exe"});
 const mapSize=/^map-(100|1000|10000)$/.test(variant)?Number(variant.slice(4)):0;
 const mapEntities=variant==="empty-project"?[]:mapSize?Array.from({length:mapSize},(_,i)=>({id:uid(20000+i),projectId:p,name:"Component "+i,kind:"Component",status:"Implemented",revision:"1",description:"",archived:false,x:32+(i%Math.ceil(Math.sqrt(mapSize)))*300,y:32+Math.floor(i/Math.ceil(Math.sqrt(mapSize)))*126,width:224,height:86})): [{...entity,x:32,y:32,width:224,height:86},{...other,x:332,y:32,width:224,height:86}];
 let mapEdges=mapSize?Array.from({length:mapSize-1},(_,i)=>({id:uid(40000+i),fromId:mapEntities[Math.floor(i/5)].id,targetId:mapEntities[i+1].id,relation:"contains",revision:"1"})).concat(Array.from({length:mapSize-1},(_,i)=>({id:uid(60000+i),fromId:mapEntities[i].id,targetId:mapEntities[(i+17)%mapSize].id,relation:"depends-on",revision:"1"}))):mapEntities.length?[{id:uid(360),fromId:entity.id,targetId:other.id,relation:"contains",revision:"1",rationale:"Declared dependency for testing layout",cardinality:null}]:[];
 let mapRevision=0,layoutRevision=0;
 async function call(m,a={}){
  calls.push(m);let v;
  switch(m){
   case"ping":v={ok:true};break;
   case"project.list":v=page(empty?[]:projects,a);break;
   case"knowledge.collections.list":v={items:folders};break;
   case"knowledge.position.get":v=position(a.id);break;
   case"knowledge.position.set":{
    if(position(a.id).revision!==a.revision)throw Error("Stale placement");
    v={collectionId:a.collectionId,revision:String(Number(a.revision)+1)};
    placements.set(a.id,v);break;
   }
   case"note.list":
    v=page(filter(variant==="empty-project"?[]:a.archived?[archived]:notes,a),a);
    if(a.recordIndex)v.items=v.items.map(n=>({id:n.id,title:n.title,kind:n.kind,collectionId:position(n.id).collectionId,positionRevision:position(n.id).revision}));
    break;
   case"note.get":v=[...notes,archived].find(n=>n.id===a.id);break;
   case"note.save":{v={...a,revision:"3",updatedAt:stamp};const at=notes.findIndex(n=>n.id===a.id);if(at<0)notes.unshift(v);else notes[at]=v;break;}
   case"note.blocks.read":{
    const items=releasePlan&&a.id===releasePlan.id&&a.revision===releasePlan.revision?visuals.filter(b=>(!a.blockId||a.blockId===b.id)&&(!a.blockRevision||a.blockRevision===b.revision)):[];
    v=page(items,a);break;
   }
   case"note.history":v=page([{revision:"2",updatedAt:stamp,archived:false},{revision:"1",updatedAt:stamp,archived:false}],a);break;
   case"note.revision":v=notes.find(n=>n.id===a.id)||notes[0];break;
   case"chronology.list":v=page([{...notes[0],date:"2026-01-15",superseded:false}],a);break;
   case"decision.links":v={...page(),superseded:false};break;
   case"architecture.knowledge.links":case"architecture.record.links":case"architecture.target.search":v=page();break;

   case"architecture.map":{const nodes=mapEntities.map(n=>({id:n.id,name:n.name,kind:n.kind,status:n.status,revision:n.revision,x:n.x,y:n.y,width:n.width,height:n.height,manual:!!n.manual,collapsed:!!n.collapsed}));const offset=a.offset||0,limit=a.limit||256,revision="fixture-map-"+mapRevision;if(a.revision&&a.revision!==revision)throw Error("Map changed");v={projectId:p,revision,layoutRevision:String(layoutRevision),nodes:nodes.slice(offset,offset+limit),edges:mapEdges.slice(offset,offset+limit),nodeCount:nodes.length,edgeCount:mapEdges.length,nextOffset:offset+limit<Math.max(nodes.length,mapEdges.length)?offset+limit:null};break;}
   case"architecture.map.node.create":{if(a.layoutRevision!==String(layoutRevision))throw Error("Map layout changed");const n={...a,revision:"1",archived:false,width:224,height:86,manual:true};mapEntities.push(n);layoutRevision++;mapRevision++;v=n;break;}
   case"architecture.archive":{const i=mapEntities.findIndex(n=>n.id===a.id);if(i<0)throw Error("Missing entity");v={...mapEntities[i],archived:true};mapEntities.splice(i,1);mapEdges=mapEdges.filter(e=>e.fromId!==a.id&&e.targetId!==a.id);mapRevision++;break;}
   case"architecture.map.layout":{if(a.layoutRevision!==String(layoutRevision))throw Error("Map layout changed");for(const n of mapEntities){if(a.resetPositions){const i=mapEntities.indexOf(n);n.x=32+i*300;n.y=32;n.manual=false;}if(a.expandAll)n.collapsed=false;}for(const change of a.changes||[]){const n=mapEntities.find(n=>n.id===change.id);if(!n)throw Error("Missing map node");Object.assign(n,change);if(typeof change.x==="number")n.manual=true;}layoutRevision++;mapRevision++;v={saved:true,projectId:p,layoutRevision:String(layoutRevision)};break;}
   case"architecture.map.edge.get":{const e=mapEdges.find(e=>e.id===a.id);if(!e)throw Error("Missing relationship");v={...e,targetKind:"entity",projectId:p,rationale:e.rationale||"",cardinality:e.cardinality||null};break;}
   case"architecture.map.edge.update":{const e=mapEdges.find(e=>e.id===a.id);if(!e||e.revision!==a.revision)throw Error("Relationship changed");Object.assign(e,{relation:a.relation,rationale:a.rationale,cardinality:a.cardinality,revision:String(Number(e.revision)+1)});mapRevision++;v={...e,targetKind:"entity",projectId:p};break;}
   case"architecture.edge.create":{const e={id:a.id,fromId:a.fromId,targetId:a.targetId,relation:a.relation,rationale:a.rationale,cardinality:a.cardinality,revision:"1"};mapEdges.push(e);mapRevision++;v={...e,targetKind:"entity",projectId:p};break;}
   case"architecture.edge.archive":{mapEdges=mapEdges.filter(e=>e.id!==a.id);mapRevision++;v={id:a.id,archived:true};break;}
   case"project.query":{
    if(a.view==="lab"){v={};break;}
    if(a.view!=="foundations"||a.profile!=="workspace"){errors.push("Unimplemented fixture query: "+a.view+" / "+a.profile);throw Error("Unexpected project query");}
    v={active:false,revision:"0",data:foundations,assets:[]};break;
   }
   case"architecture.list":v=page(filter(a.domain==="ui"?filter([...(previewPrototype?[previewPrototype]:[]),...(variant==="empty-project"?[]:previewCatalogue)],a).filter(v=>!a.subtype||v.uiSubtype===a.subtype):mapEntities,a),a);break;
   case"architecture.save":{if(!a.model?.ui||!(a.model.ui.subtype==="Prototype"||a.model.ui.subtype==="Design system"&&a.model.ui.key==="library.external"))throw Error("Unexpected UI fixture save");const record={...a,projectId:p,archived:false,revision:String(Number(a.revision||0)+1),uiSubtype:a.model.ui.subtype,uiKey:a.model.ui.key};previewCatalogue=previewCatalogue.filter(n=>n.id!==record.id);previewCatalogue.push(record);v=record;break;}
   case"architecture.revision":{const record=previewPrototype&&a.id===previewPrototype.id?previewPrototype:previewCatalogue.find(entry=>entry.id===a.id);if(!record||record.revision!==a.revision)throw Error("Architecture revision unavailable");v=record;break;}
   case"architecture.get":v=previewPrototype&&a.id===previewPrototype.id?previewPrototype:previewCatalogue.find(v=>v.id===a.id)|| (mapEntities.find(n=>n.id===a.id)||entity);break;
   case"architecture.edges":v=page(mapEdges.filter(e=>e.fromId===a.entityId||e.targetId===a.entityId).map(e=>{const from=mapEntities.find(n=>n.id===e.fromId),to=mapEntities.find(n=>n.id===e.targetId);return{...e,projectId:p,targetKind:"entity",source:null,rationale:e.rationale||"",archived:false,from:{id:from.id,name:from.name,kind:from.kind,archived:false},target:{id:to.id,name:to.name,kind:to.kind,archived:false}};}),a);break;
   case"architecture.history":v=page();break;
   case"document.list":
    if(variant==="reader-loading")return new Promise(()=>{});
    if(variant==="reader-error"&&calls.filter(method=>method==="document.list").length===1)throw Error("The document catalogue is temporarily unavailable.");
    v=page(filter(variant==="empty-project"?[]:[doc],a),a);break;
   case"document.get":v=doc;break;
   case"document.sections":v=page(filter(sections,a),a);break;
   case"document.section.get":v=sections.find(s=>s.id===a.id)||sections[0];break;
   case"document.history":v=page();break;
   case"register.list":v=page(variant==="empty-project"?[]:[register],a);break;
   case"register.get":v=register;break;
   case"register.views.list":v={items:[]};break;
   case"register.query":v={register,...page(filter(rows,a),a),totalRows:rows.length};break;
   case"register.cell.set":v={value:a.value,revision:"2"};break;
   case"register.cell.get":v={value:"Fixture cell",revision:"1"};break;
   case"work.list":v=page(filter(variant==="empty-project"?[]:[work],a).filter(w=>!a.status||a.status===w.status),a);break;
   case"work.summary":v={counts:{"Open":0,"In progress":1,"Done":0,"Archived":0}};break;
   case"work.get":v=work;break;
   case"chat.list":v=page(variant==="empty-project"?[]:[slot],a);break;
   case"chat.get":v=slot;break;
   case"chat.history":v=page([{id:uid(612),conversationId:slot.conversationId,kind:"Delivery",at:stamp,payload:{outcome:"Partial",result:"Updated renderer",nextAction:"Review screenshots"}}],a);break;
   case"repository.status":v={watchEnabled:true,watchPending:false,watchFaulted:false,attached:true,status:"ready",hasSnapshot:true,generation,snapshotAtMs:Date.parse(stamp),files:files.length,semanticFacts:2,semanticPartialFiles:0,callSites:1,callPartialFiles:0,parserVersion:"fixture",partial:false,errors:0,changed:0,removed:0,readBytes:8032,warmCacheHits:0,elapsedMs:30,visited:2,found:2};break;
   case"repository.git.changes":v={head:a.head,sha:a.sha,items:[{path:"src/fixture.ts",status:"modified",beforeMode:"Blob",afterMode:"Blob",textEligible:true}],partial:false,excluded:0};break;
   case"repository.git.patch":v={path:a.path,patch:"-old\n+new\n",before:"b".repeat(40),after:"c".repeat(40)};break;
   case"repository.git.history":v={head:"a".repeat(40),items:[{sha:"a".repeat(40),parent:null,parents:[],merge:false,subject:"Fixture Git history",author:"Fixture author",committedAt:Date.parse(stamp)/1000,message:"Fixture Git history\n\nBody",messageTruncated:false}],nextOffset:null,partial:false,reason:null};break;
   case"repository.git.head":v={state:"branch",branch:"main",commit:"a".repeat(40),detail:"Loose reference",checkedAtMs:Date.parse(stamp)};break;
   case"repository.share.info":v={ready:true,root,scopeId:uid(702)};break;
   case"repository.list":v={...page(variant==="empty-project"?[]:filter(files,a),a),generation};break;
   case"repository.semantic.search":v={...page([{path:files[0].path,hash,name:"FixtureComponent",kind:"function",range:{startByte:0,endByte:16,line:1,byteColumn:0},declarationRange:{startByte:0,endByte:55,line:1,byteColumn:0},language:"typescript",parseStatus:"complete",syntaxErrors:false}],a),generation};break;
   case"repository.preview":v={path:a.path,hash,size:100,offset:0,firstLine:1,text:"export function FixtureComponent() {\n  const name = 'long path fixture';\n  return name;\n}\n"+"// "+long.repeat(4),nextOffset:null,changedSinceScan:false,generation};break;
   case"repository.semantic.file":v={path:a.path,hash,generation,language:"typescript",parseStatus:"complete",syntaxErrors:false,symbols:2,imports:1,calls:1,callsPartial:false};break;
   case"github.status":v={link:github,pages:[],counts:{issues:1,commits:1}};break;
   case"github.list":v=page(variant==="empty-project"?[]:[issue,pull],a);break;
   case"github.record.get":v=issue;break;
   case"github.work.links":case"github.record.links":v=page();break;
   case"context.overview":v={projectId:p,name:projects[0].name,changeCursor:"23",counts:{notes:notes.length}};break;
   case"context.search":v={projectId:p,items:notes.slice(0,3),nextCursor:null,changeCursor:"23"};break;
   case"context.get":v={projectId:p,id:notes[0].id,revision:"2",bodyAvailable:true,record:notes[0]};break;
   case"context.body":v={projectId:p,id:notes[0].id,revision:"2",text:body,nextOffset:null};break;
   case"context.changes":v={projectId:p,items:[],nextSince:"23",until:"23",hasMore:false};break;
   default:errors.push("Unimplemented fixture API: "+m);throw Error("Unimplemented fixture API: "+m);
  }
  if(v===undefined){errors.push("Missing fixture record: "+m);throw Error("Missing fixture record: "+m);}
  return clone(v);
 }
 const noop=()=>()=>{},deny=method=>async()=>{errors.push("Unexpected fixture mutation: "+method);throw Error("Unexpected fixture mutation: "+method);};
 window.architect={windowAction:async action=>{if(action==="state")return {maximized:false,fullscreen:false};calls.push("window:"+action);},call,dataPath:async()=>paths.data,janitorStatus:async()=>({policy:{cacheMB:512,logDays:14,crashDays:7},activeTemp:paths.temp,busy:false,warning:"",last:null,categories:{temp:{bytes:0,files:0,partial:false,skipped:0}}}),janitorRun:deny("janitorRun"),janitorPolicy:deny("janitorPolicy"),storageInfo:async()=>({root:"H:\\Architect QA\\Data storage outside the program",paths,locator:"H:\\Architect QA\\Program.storage.json"}),tunnelStatus:async()=>({configured:false,executable:"",tunnelId:"",hasKey:false,autoStart:false,autoReconnect:true,savedProjectId:null,state:"Stopped",error:"",profile:paths.mcp+"\\architect-managed-tunnel.yaml"}),onTunnelStatus:noop,tunnelChoose:deny("tunnelChoose"),tunnelConfigure:deny("tunnelConfigure"),tunnelAction:deny("tunnelAction"),mcpSelectProject:async()=>({errors:[]}),mcpStatus:async mode=>inactive(mode),workerList:async()=>[],onMcpStatus:noop,onArchitectureChanged:noop,onCollaborationChanged:noop,onRegisterChanged:noop,onDocumentChanged:noop,onKnowledgeChanged:noop,onUnavailable:noop,copyText:async()=>true,chooseRoot:deny("chooseRoot"),storageChange:deny("storageChange"),backup:deny("backup"),restoreCopy:deny("restoreCopy"),openWorkspace:deny("openWorkspace"),openRestored:deny("openRestored"),mcpEnable:deny("mcpEnable"),mcpDisable:deny("mcpDisable"),workerEnable:deny("workerEnable"),workerDisable:deny("workerDisable"),githubDetail:async(projectId,input)=>{calls.push("githubDetail:"+input.view+":"+input.page);
 if(input.view==="evidence"&&projectId===p&&input.repositoryId===github.providerId&&input.key===pull.key&&input.externalId===pull.externalId){
  return {view:"evidence",page:1,hasMore:false,checkedAt:stamp,evidence:{pull:{data:{head:{ref:"feature/editor",sha:"a".repeat(40)},base:{ref:"main"},state:"open",merged:false}},
   actions:{state:"observed",identity:"a".repeat(40),data:{runs:[{id:"19",name:"Editor tests",status:"completed",conclusion:"skipped"}],more:false}},
   release:{state:"observed",data:{match:false}}}};
 }
 if(projectId!==p||input.repositoryId!==github.providerId||input.key!==issue.key||input.externalId!==issue.externalId)throw Error("Fixture observation scope mismatch");return {view:input.view,page:input.page,hasMore:input.page===1&&input.view==="comments",pageLimit:false,checkedAt:stamp,...(input.view==="body"?{body:{text:"Fixture live issue description",truncated:false},state:"open",updatedAt:stamp}:{comments:[{id:String(input.page),author:"fixture-account",createdAt:stamp,updatedAt:stamp,body:{text:"Fixture live comment page "+input.page,truncated:false}}]})};},githubSync:deny("githubSync"),githubDetach:deny("githubDetach"),githubForgetToken:deny("githubForgetToken"),importRegister:deny("importRegister"),exportRegister:deny("exportRegister"),importDocument:deny("importDocument"),exportDocument:deny("exportDocument"),exportProject:deny("exportProject")};
}

// In Electron this file is the dedicated sandboxed preload; in Node it is the shared fixture module.
if(typeof window!=="undefined"&&process.type==="renderer"){
 const theme=process.argv.includes("--ux-lab-light")?"light":"dark";
 installFixture({theme});
 require("electron").contextBridge.exposeInMainWorld("architect",window.architect);
 let catalogue="";
 require("electron").contextBridge.exposeInMainWorld("__uxLabFixture",{catalogueSource:source=>{catalogue=source;},readCatalogueSource:()=>catalogue,errors:()=>window.__uxFixture.errors.slice(),setPrototype:record=>window.__uxFixture.setPrototype(record),setCatalogue:records=>window.__uxFixture.setCatalogue(records)});
}else module.exports={installFixture};
