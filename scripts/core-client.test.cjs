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
