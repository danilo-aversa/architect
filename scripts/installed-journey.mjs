import assert from "node:assert/strict";
import {randomUUID, createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {writeFile} from "node:fs/promises";
import {mkdir, mkdtemp, readFile} from "node:fs/promises";
import {join} from "node:path";
import {_electron} from "playwright";
import storage from "../apps/desktop/storage.cjs";
import desktop from "./desktop-test.cjs";

const expected = JSON.parse(await readFile(".github/installed-journey.json", "utf8"));
assert.equal(process.env.RUNNER_ENVIRONMENT,"github-hosted");
assert.equal(process.env.GITHUB_REF,"refs/heads/ci/installed-windows");
assert.equal(process.env.GITHUB_EVENT_NAME,"workflow_dispatch");
assert.equal(process.platform,"win32");
process.env.ARCHITECT_TEST_WINDOW_MODE="background";
const root = await mkdtemp(join(process.env.RUNNER_TEMP,"journey-"));
const tag = "v"+expected.version+"-build."+expected.build;
async function download(asset) {
  const response=await fetch("https://github.com/danilo-aversa/architect/releases/download/"+tag+"/"+asset,
    {signal:AbortSignal.timeout(60000)});
  assert.equal(response.status,200,asset);
  return Buffer.from(await response.arrayBuffer());
}
const exe="Architect-Windows-x64.exe";
assert.equal((await download("source-commit.txt")).toString().trim(),expected.commit);
assert.equal((await download("SHA256SUMS.txt")).toString().trim(),expected.sha256+"  "+exe);
const bytes=await download(exe);
assert.equal(createHash("sha256").update(bytes).digest("hex"),expected.sha256);
console.log("Verified Windows installer",tag,expected.commit,expected.sha256);
const setup=join(root,exe);
await writeFile(setup,bytes,{flag:"wx"});
const dest=join(root,"Installed");
execFileSync(setup,["/S","/D="+dest],{windowsHide:true,timeout:60000});
const executablePath = join(dest, "Architect.exe");
const file = join(root,"Beacon.sqlite");
const projectName = "Beacon dispatch service";
let app, page;
async function start(name, create=true) {
  const locator = join(root, name + ".json");
  const config = storage.defaults(join(root,name));
  if (create) storage.saveConfig(locator,storage.ensureDirs(config),{create:true});
  app = await _electron.launch({executablePath,env:desktop.desktopTestEnvironment({locator})});
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByText("Online",{exact:true}).waitFor();
  const identity = await app.evaluate(({app}) => {
    const fs = process.getBuiltinModule("fs");
    const build = JSON.parse(fs.readFileSync(app.getAppPath()+"/build/lab-build.json","utf8"));
    return {path:process.execPath, packaged:app.isPackaged, version:app.getVersion(), ...build};
  });
  console.log("Running",JSON.stringify(identity));
  assert.deepEqual(identity,{path:executablePath,packaged:true,version:expected.version,build:expected.build,commit:expected.commit});
  assert.equal(await page.evaluate(()=>window.architect.dataPath()),config.paths.data);
}
const call = (method,params={})=>page.evaluate(([m,p])=>window.architect.call(m,p),[method,params]);
const importFile = async () => {
  await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]});},file);
  return page.evaluate(()=>window.architect.importPortableProject());
};
try {
  await start("source");
  const button = name=>page.getByRole("button",{name,exact:true}).first();
  await button("Select project").click();
  await page.getByRole("menuitem",{name:"New project",exact:true}).click();
  await page.getByRole("textbox",{name:"Project name",exact:true}).fill(projectName);
  await button("Create project").click();
  await button("Select project").filter({hasText:projectName}).waitFor();
  const {id:projectId} = (await call("project.list")).items.find(p=>p.name===projectName);
  const localRoot=join(root,"repo");
  await mkdir(localRoot);
  await call("project.update",{projectId,name:projectName,root:localRoot});
  const other = await call("project.create",{name:"Separate payroll project",root:null});
  const key={projectId,id:randomUUID()};
  const record={...key,title:"Delivery retry policy",kind:"Decision",visibility:"Local",
    provenance:"Declared",summary:"Retry only transient errors",body:"Initial policy 🛰️",revision:null};
  await call("note.save",{...record,projectId:other.id,id:randomUUID(),title:"Payroll calendar"});
  const first=await call("note.save",record);
  const writes=await Promise.allSettled(["72h","48h"].map(duration=>call("note.save",{
    ...record,revision:first.revision,body:"Caffè 🚚 retrywindow "+duration
  })));
  assert.equal(writes.filter(w=>w.status==="fulfilled").length,1);
  assert.match(String(writes.find(w=>w.status==="rejected").reason),/changed|reload/i);
  const winner=writes.find(w=>w.status==="fulfilled").value;
  assert.equal(winner.revision,"2");
  assert.equal((await call("note.get",key)).body,winner.body);
  console.log("Concurrent edits accepted one writer and reported the stale revision");
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},file);
  const receipt=await page.evaluate(id=>window.architect.exportPortableProject(id),projectId);
  assert.equal(receipt.exported,true);
  assert.equal(receipt.counts.notes,1);
  assert.equal(receipt.counts.note_history,2);
  console.log("Portable package bytes",receipt.bytes);
  await app.close();
  await start("destination");
  const keep=await call("project.create",{name:"Existing fleet project",root:null});
  const imported=await importFile();
  assert.equal(imported.project.id,projectId);
  assert.equal(imported.project.root,null);
  await assert.rejects(importFile(),/already exists/i);
  console.log("Imported once, duplicate rejected");
  await app.close();
  await start("destination",false);
  const projects=(await call("project.list")).items;
  assert.deepEqual(projects.map(p=>p.id).sort(),[projectId,keep.id].sort());
  assert.equal(projects.find(p=>p.id===projectId).root,null);
  assert.equal((await call("note.get",key)).body,winner.body);
  assert.equal((await call("note.revision",{...key,revision:"1"})).body,record.body);
  assert.deepEqual((await call("note.history",key)).items.map(n=>n.revision),["2","1"]);
  assert.deepEqual((await call("note.list",{projectId,query:"retrywindow"})).items.map(n=>n.id),[key.id]);
  assert.equal((await call("note.list",{projectId:keep.id,query:"retrywindow"})).items.length,0);
  console.log("PASS restart, retained destination, project scope, root removal, Unicode, history and search");
} finally {
  await app?.close();
}
