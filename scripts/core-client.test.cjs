const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");

test("invalid Core replies reject pending calls and allow a fresh connection", async (t) => {
 const spawn = childProcess.spawn;
 let sessions = 0;
 t.mock.method(childProcess, "spawn", () => {
  const script = sessions++ === 0
   ? 'process.stdin.once("data", () => process.stdout.write("null\\n"));'
   : `require("node:readline").createInterface({input:process.stdin}).on("line", line => {
       const {id,method} = JSON.parse(line);
       const reply = method === "fail" ? {id,ok:false,error:"fixture error"}
        : method === "denied" ? {id,ok:false,error:"Not shared",errorCode:"ACCESS_DENIED"}
        : {id,ok:true,result:"città"};
       process.stdout.write(JSON.stringify(reply) + "\\n");
      });`;
  return spawn(process.execPath, ["-e", script], {stdio:["pipe","pipe","pipe"],windowsHide:true});
 });
 const {CoreClient} = require("../apps/desktop/core-client.cjs");
 const core = new CoreClient("fixture", "fixture");
 t.after(() => core.stop());
 await Promise.all([
  assert.rejects(core.call("first"), /Invalid core reply/),
  assert.rejects(core.call("second"), /Invalid core reply/),
 ]);
 assert.equal(await core.call("ping"), "città");
 await assert.rejects(core.call("fail"), /fixture error/);
 await assert.rejects(core.call("denied"), {message:"Not shared",code:"ACCESS_DENIED"});
 assert.equal(await core.call("ping"), "città");
 assert.equal(sessions, 2);
});

test("delivers a complete reply buffered after the child exits", async (t) => {
 const {EventEmitter}=require("node:events");
 const {PassThrough}=require("node:stream");
 const child=Object.assign(new EventEmitter(),{
  stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),killed:false,exitCode:null,
  kill(){this.killed=true;},
 });
 t.mock.method(childProcess,"spawn",()=>child);
 const modulePath=require.resolve("../apps/desktop/core-client.cjs");
 delete require.cache[modulePath];
 t.after(()=>delete require.cache[modulePath]);
 const {CoreClient}=require(modulePath);
 const core=new CoreClient("fixture","fixture");
 t.after(()=>core.stop());
 child.stdin.once("data",line=>{
  const {id}=JSON.parse(line);
  setImmediate(()=>{
   child.exitCode=0;
   child.emit("exit",0,null);
   child.stdout.end(JSON.stringify({id,ok:true,result:"saved"})+"\n");
   child.emit("close",0,null);
  });
 });
 const saved=core.call("fixture.save");
 const unanswered=assert.rejects(core.call("fixture.pending"),/Architect core stopped/);
 assert.equal(await saved,"saved");
 await unanswered;
 assert.equal(core.child,null);
});
