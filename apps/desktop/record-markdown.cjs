const {open,writeFile}=require("node:fs/promises");
const {join,extname}=require("node:path");
const limit=256*1024;
const filters=[{name:"Markdown",extensions:["md","markdown"]}];
function validate(text){
 if(typeof text!=="string"||text.includes("\0")||Buffer.byteLength(text)>limit)
  throw Error("Choose a UTF-8 Markdown file up to 256 KiB.");
}
function filename(title){
 const stem=String(title).replace(/[<>:"/\\|?*\x00-\x1f]/g,"-").slice(0,100).trim().replace(/[. ]+$/,"");
 return (!stem||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)?"record":stem)+".md";
}
async function recordMarkdown({dialog,win,exportsDir,check},action,title,body){
 if(action==="export"){
  validate(body);
  const result=await dialog.showSaveDialog(win,{title:"Export Markdown",defaultPath:join(exportsDir,filename(title)),filters});
  if(result.canceled||!result.filePath)return null;
  check();
  if(!filters[0].extensions.includes(extname(result.filePath).slice(1).toLowerCase()))throw Error("Choose a .md or .markdown file.");
  await writeFile(result.filePath,body,"utf8");
  return true;
 }
 if(action!=="import")throw Error("Unknown Markdown action.");
 const result=await dialog.showOpenDialog(win,{title:"Import Markdown",properties:["openFile"],filters});
 if(result.canceled||!result.filePaths.length)return null;
 check();
 const file=result.filePaths[0];
 if(!filters[0].extensions.includes(extname(file).slice(1).toLowerCase()))throw Error("Choose a .md or .markdown file.");
 const handle=await open(file,"r");
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.size>limit+3)throw Error("Choose a Markdown file up to 256 KiB.");
  const text=new TextDecoder("utf-8",{fatal:true}).decode(await handle.readFile());
  validate(text);
  check();
  return text;
 }finally{await handle.close();}
}
module.exports={recordMarkdown,limit};
