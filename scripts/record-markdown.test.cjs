const test=require("node:test");
const assert=require("node:assert/strict");
const {mkdtemp,rm,writeFile,readFile}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {recordMarkdown,limit}=require("../apps/desktop/record-markdown.cjs");

test("Knowledge Markdown files round trip with picker cancellation and workspace checks",async t=>{
 const dir=await mkdtemp(join(tmpdir(),"architect-record-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=join(dir,"record.md");
 const dialog={
  showSaveDialog:async(_,opts)=>{assert.equal(opts.defaultPath,file);return {filePath:file};},
  showOpenDialog:async()=>({filePaths:[file]})
 };
 const host={exportsDir:dir,dialog,check(){}};
 const body="## È già pronto\r\n\n"+"x".repeat(90000)+"\n";
 await recordMarkdown(host,"export","CON",body);
 assert.equal(await readFile(file,"utf8"),body);
 assert.equal(await recordMarkdown(host,"import"),body);
 await writeFile(file,"\ufeff"+body);
 assert.equal(await recordMarkdown(host,"import"),body);
 for(const invalid of [Buffer.from([255]),"x\0y","x".repeat(limit+1)]){
  await writeFile(file,invalid);
  await assert.rejects(recordMarkdown(host,"import"));
 }
 await assert.rejects(recordMarkdown({...host,check(){throw Error("workspace");}},"export","CON",body),/workspace/);
 dialog.showOpenDialog=dialog.showSaveDialog=async()=>({canceled:true});
 assert.equal(await recordMarkdown(host,"import"),null);
 assert.equal(await recordMarkdown(host,"export","title",body),null);
});
