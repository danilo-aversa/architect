const {ipcRenderer}=require("electron");
const request=(cmd,arg)=>ipcRenderer.invoke("architect-dialog",cmd,arg);
window.addEventListener("DOMContentLoaded",async()=>{
 const {options,mode,night,directory,folder,places,name}=await request("init");
 const save=mode==="save",body=document.body;
 function el(tag,parent,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  parent.append(node);return node;
 }
 function button(parent,text,run,cls){
  const b=el("button",parent,text,cls);
  b.type="button";b.onclick=run;return b;
 }
 body.className=night?"dark":"light";
 el("style",document.head,`
 *{box-sizing:border-box}
 body{--bg:#fff;--alt:#f3f5f9;--fg:#1a2030;--dim:#586172;--line:#d8deea;--hover:#e5eafa;--accent:#3756cb;--error:#ac2638;margin:0;height:100vh;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);font:14px/1.45 'Segoe UI',sans-serif;user-select:none;border:1px solid var(--line);overflow:hidden}
 body.dark{color-scheme:dark;--bg:#1a1d23;--alt:#21252d;--fg:#f0f3fc;--dim:#b3baca;--line:#383e49;--hover:#303b59;--accent:#a7b9ff;--error:#ff9a9a}
 header,footer,.row{display:flex;align-items:center;gap:8px}
 header{background:var(--alt);padding:10px 14px;border-bottom:1px solid var(--line);-webkit-app-region:drag;font-weight:600}
 header span{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 header b{color:var(--accent);font-size:12px;padding-right:10px;border-right:1px solid var(--line)}
 input,button{font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:6px;min-height:32px;padding:5px 10px;min-width:0;-webkit-app-region:no-drag}
 button{cursor:pointer}button:hover,button[aria-pressed=true]{background:var(--hover)}:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
 button.primary{background:var(--accent);color:var(--bg);font-weight:600}button.primary:hover{filter:brightness(.93)}button:disabled{opacity:.5;cursor:default}
 input{flex:1;user-select:text}
 footer{padding:12px 16px;justify-content:flex-end;border-top:1px solid var(--line);background:var(--alt);flex-wrap:wrap}
 main{flex:1;min-height:0;overflow:auto;padding:20px;user-select:text;overflow-wrap:anywhere;white-space:pre-wrap}
 h2{font-size:17px;margin:0 0 12px}p{margin:0;color:var(--dim)}.row{padding:10px 14px}
 .browser{flex:1;display:grid;grid-template-columns:144px minmax(0,1fr);min-height:0;border-block:1px solid var(--line)}
 nav,section{padding:8px;overflow:auto}nav{background:var(--alt);border-right:1px solid var(--line)}
 nav button,section button,header button{background:transparent;border:0;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 nav button,section button{width:100%;display:block}
 section button::before{content:'◇';margin-right:9px;color:var(--dim)}section button.folder::before{content:'▸';color:var(--accent)}
 .error{padding:6px 16px;color:var(--error);overflow-wrap:anywhere;max-height:80px;overflow:auto}.error:empty{display:none}
 .muted{color:var(--dim);font-size:12px;margin-right:auto;overflow-wrap:anywhere;max-width:60%}
 .sub{background:var(--alt);padding:10px 16px;display:flex;gap:8px;align-items:center}.sub span{flex:1;overflow-wrap:anywhere}[hidden]{display:none!important}
 `);
 const cancel=()=>request("cancel");
 const header=el("header",body);
 el("b",header,"ARCHITECT");el("span",header,options.title||"Confirm");
 button(header,"×",cancel).setAttribute("aria-label","Close");
 let escape=cancel;
 window.addEventListener("keydown",event=>{if(event.key==="Escape"){event.preventDefault();escape();}});
 if(mode==="message"){
  const main=el("main",body);
  el("h2",main,options.message,options.type==="error"?"error":"");
  if(options.detail)el("p",main,options.detail);
  const footer=el("footer",body);
  const buttons=options.buttons.map((label,i)=>button(footer,label,()=>request("answer",i),i!==options.cancelId&&i===options.buttons.length-1?"primary":""));
  buttons[options.defaultId??0]?.focus();
 }else{
  const row=el("div",body,undefined,"row");
  button(row,"↑",()=>list("..")).setAttribute("aria-label","Parent folder");
  const location=el("input",row);location.setAttribute("aria-label","Path");
  location.onkeydown=e=>{if(e.key==="Enter")list(location.value);};
  button(row,"Go",()=>list(location.value));
  button(row,"New folder",()=>promptFolder());
  const browser=el("div",body,undefined,"browser");
  const nav=el("nav",browser),files=el("section",browser);
  for(const [label,path] of places)button(nav,label,()=>list(path)).title=path;
  request("drives").then(drives=>{for(const path of drives)button(nav,path,()=>list(path));});
  const fields=el("div",body,undefined,"row");
  const filename=el("input",fields);
  filename.placeholder=directory?"Current folder":"File name";filename.value=name;
  filename.setAttribute("aria-label",directory?"Folder":"File name");
  filename.onkeydown=e=>{if(e.key==="Enter")select();};
  const error=el("div",body,"","error");error.setAttribute("role","alert");
  const sub=el("div",body,undefined,"sub");sub.hidden=true;
  const footer=el("footer",body);
  el("span",footer,(options.filters||[]).flatMap(f=>f.extensions.map(e=>"."+e)).join(", "),"muted");
  button(footer,"Cancel",cancel);
  const accept=button(footer,save?"Save":directory?"Select folder":"Open",()=>select(),"primary");
  location.oninput=()=>{accept.disabled=true;};
  function reset(){
   sub.hidden=true;sub.replaceChildren();escape=cancel;
   for(const node of [row,browser,fields,footer])node.inert=false;
   filename.focus();
  }
  function question(text){
   error.textContent="";sub.replaceChildren();sub.hidden=false;escape=reset;
   for(const node of [row,browser,fields,footer])node.inert=true;
   el("span",sub,text);
  }
  function promptFolder(){
   question("New folder");
   const input=el("input",sub);input.setAttribute("aria-label","New folder name");
   button(sub,"Cancel",reset);
   const create=button(sub,"Create",async()=>{
    const result=await request("mkdir",input.value);
    if(result.error){error.textContent=result.error;return;}
    const name=input.value;reset();await list(name);
   },"primary");
   input.onkeydown=e=>{if(e.key==="Enter")create.click();};input.focus();
  }
  async function select(replace=false){
   if(loading||accept.disabled)return;
   const result=await request("select",{name:filename.value,replace});
   if(!result)return;
   if(result.error){error.textContent=result.error;return;}
   if(result.navigate){await list(result.navigate);return;}
   if(result.overwrite){
    question("Replace “"+result.overwrite+"”?");
    button(sub,"Cancel",reset).focus();button(sub,"Replace",()=>select(true),"primary");
   }
  }
  let loading=false;
  async function list(path){
   if(loading)return;
   loading=true;accept.disabled=true;error.textContent="";
   const result=await request("list",path);
   loading=false;
   if(result.error){location.value=path;error.textContent=result.error;return;}
   accept.disabled=false;location.value=result.folder;if(!save)filename.value="";
   files.replaceChildren();files.scrollTop=0;
   if(!result.items.length)el("p",files,directory?"No subfolders":"No matching files");
   for(const item of result.items){
    const open=()=>item.dir?list(item.name):select();
    const choose=()=>{
     files.querySelector("[aria-pressed=true]")?.removeAttribute("aria-pressed");
     b.setAttribute("aria-pressed","true");
     if(!save||!item.dir)filename.value=item.name;
    };
    const b=button(files,item.name,choose,item.dir?"folder":"file");
    b.title=item.name;b.ondblclick=open;
    b.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();choose();open();}};
   }
  }
  await request("ready");
  await list(folder);
  if(save){filename.focus();filename.select();}
  return;
 }
 await request("ready");
});
