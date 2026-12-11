"use strict";
// Acquire the actual Architect checkout through the ordinary source discovery
// adapter (not the internal native catalogue). Never write project source.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto"),{execFileSync}=require("node:child_process"),{tmpdir}=require("node:os");
if(!process.versions.electron){
 process.exitCode=require("./desktop-test.cjs").runElectronFixture(__filename,180000);
}else{
 const {app}=require("electron"),{AutomaticPreviewClient}=require("../apps/desktop/ucs-auto-preview.cjs"),{hash}=require("../apps/desktop/ucs-auto-analysis.cjs");
 const root=fs.realpathSync.native(path.resolve(__dirname,"..")),projectId=randomUUID(),cache=fs.mkdtempSync(path.join(tmpdir(),"architect-self-ucs-"));
 const files=execFileSync("git",["ls-files","-z"],{cwd:root,encoding:"utf8"}).split("\0").filter(Boolean).filter(rel=>fs.statSync(path.join(root,rel)).isFile()).map(rel=>({path:rel,hash:hash(fs.readFileSync(path.join(root,rel))),size:fs.statSync(path.join(root,rel)).size}));
 const core={async call(method,args){if(method==="project.list")return {items:[{id:projectId,root}],nextOffset:null};assert.equal(args.projectId,projectId);if(method==="repository.status")return {hasSnapshot:true,partial:false,generation:"architect-source"};if(method==="repository.list")return {items:files.slice(args.offset,args.offset+args.limit),nextOffset:args.offset+args.limit<files.length?args.offset+args.limit:null,generation:"architect-source",partial:false};throw Error("Unexpected core call "+method);}};
 app.on("window-all-closed",()=>{});
 app.whenReady().then(async()=>{
  const client=new AutomaticPreviewClient({core,cache,compilerPath:require.resolve("typescript"),approve:async approved=>path.normalize(approved)===path.normalize(root)});
  try{
   const m=await client.discover(projectId),source=client.current.analysis.components.find(c=>c.path==="apps/desktop/renderer/ui/Buttons.tsx"&&c.exportName==="Button");
   assert.ok(source,"Actual Architect Button source must be discovered");
   const def=m.components.find(c=>c.key===source.key);assert.ok(def?.props.some(p=>p.name==="variant"&&p.options?.includes("primary")&&p.options?.includes("secondary")));
   const id=randomUUID(),screen={width:800,height:500,theme:"light"},graph=variant=>({format:"architect-project-composition-v1",projectId,libraryId:m.libraryId,libraryRevision:m.revision,rootId:id,nodes:[{id,componentKey:def.key,componentRevision:def.revision,props:{variant,content:"Real Architect Button"},slots:{body:[]}}]});
   const first=await client.render(projectId,graph("primary"),screen),second=await client.render(projectId,graph("secondary"),screen);
   assert.notEqual(first.pngBase64,second.pngBase64);
   const actual=await client.states.get(second.sessionId).window.webContents.executeJavaScript("(()=>{const b=document.querySelector('button.wb-button');return b&&{text:b.textContent,variant:b.dataset.variant,display:getComputedStyle(b).display}})()");
   assert.equal(actual?.text,"Real Architect Button");assert.equal(actual.variant,"secondary");assert.equal(actual.display,"inline-flex");
   assert.equal(hash(fs.readFileSync(path.join(root,source.path))),files.find(f=>f.path===source.path).hash);
   assert.equal(client.current.analysis.sourceAppearance?.kind,"architect-shell");
   const defFor=label=>{const c=m.components.find(c=>c.label===label&&c.key.startsWith("auto.project.component-"));assert.ok(c,label);return c;};
   const node=(label,props,children)=>{const c=defFor(label);return {id:randomUUID(),componentKey:c.key,componentRevision:c.revision,props,slots:children?{body:children.map(n=>n.id)}:{}};};
   const heading=node("Text",{as:"h2",content:"Remote authoring"},[]),field=node("TextField",{label:"Study name",value:"UCS verification",fieldSize:"regular"}),save=node("Button",{variant:"primary",content:"Save study",icon:"save"},[]),cancel=node("Button",{variant:"secondary",content:"Cancel"},[]),group=node("ButtonGroup",{label:"Actions"},[save,cancel]),badge=node("StatusBadge",{label:"MCP authoring verified",tone:"success"}),panel=node("Panel",{title:"UCS — Real project components"},[heading,field,group,badge]);
   const form={format:"architect-project-composition-v1",projectId,libraryId:m.libraryId,libraryRevision:m.revision,rootId:panel.id,nodes:[panel,heading,field,group,save,cancel,badge]};
   // The current full-layout palette is declared in architect-layout.css.
   const palette={
    light:{background:"rgb(243, 245, 249)",panel:"rgb(249, 250, 253)",buttonBg:"rgb(63, 84, 184)"},
    dark:{background:"rgb(23, 27, 36)",panel:"rgb(28, 34, 48)",buttonBg:"rgb(165, 181, 255)"}
   };
   const evidence={};
   for(const theme of ["light","dark"]){
    const frame=await client.render(projectId,form,{...screen,theme}),window=client.states.get(frame.sessionId).window;
    const observed=await window.webContents.executeJavaScript("(()=>{const shell=document.querySelector('.wb-shell'),panel=document.querySelector('.wb-panel'),body=document.querySelector('.wb-panel-body'),heading=body?.querySelector('h2'),field=body?.querySelector('.wb-floating-field'),input=field?.querySelector('input'),button=body?.querySelector('button[data-variant=primary]');if(!shell||!panel||!body||!heading||!field||!input||!button)return null;const css=e=>getComputedStyle(e),rect=e=>e.getBoundingClientRect();return {theme:shell.dataset.wbTheme,full:shell.dataset.wbFullLayout,background:css(shell).backgroundColor,panel:css(panel).backgroundColor,font:css(shell).fontFamily,bodyPadding:parseFloat(css(body).paddingTop),inputHeight:rect(input).height,buttonHeight:rect(button).height,headingBottom:rect(heading).bottom,fieldTop:rect(field).top,fieldBottom:rect(field).bottom,buttonTop:rect(button).top,buttonBg:css(button).backgroundColor,scheme:css(shell).colorScheme};})()");
    console.log("UCS_ARCHITECT_APPEARANCE_OBSERVED",JSON.stringify(observed));assert.ok(observed,"The real composition must mount under the actual appearance boundary");assert.equal(observed.theme,theme);assert.equal(observed.full,"true");assert.equal(observed.scheme,theme);
    assert.deepEqual({background:observed.background,panel:observed.panel,buttonBg:observed.buttonBg},palette[theme]);
    assert.match(observed.font,/Inter|Segoe UI|system-ui/i);assert.ok(observed.bodyPadding>=8);assert.ok(observed.inputHeight>=28);assert.ok(observed.buttonHeight>=28);assert.ok(observed.headingBottom<=observed.fieldTop+.5);assert.ok(observed.fieldBottom<=observed.buttonTop+.5);
    evidence[theme]={...observed,sha:hash(Buffer.from(frame.pngBase64,"base64"))};
   }
   assert.notEqual(evidence.light.sha,evidence.dark.sha);console.log("UCS_ARCHITECT_APPEARANCE PASS",JSON.stringify(evidence));
   console.log("UCS_ARCHITECT_REAL_SOURCE PASS",JSON.stringify({components:m.components.length,library:m.libraryId,actualSource:source.path,actualButton:true,variantPixelsDiffer:true,noSourceWrite:true}));
  }finally{client.disconnect();await client.queue.catch(()=>{});try{fs.rmSync(cache,{recursive:true,force:true});}catch{}}
 }).then(()=>app.exit(0),e=>{console.error(e);app.exit(1);});setTimeout(()=>app.exit(1),175000).unref();
}
