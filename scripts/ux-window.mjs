import {_electron as electron} from "playwright";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {join,resolve} from "node:path";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import desktopTest from "./desktop-test.cjs";
const env=desktopTest.desktopTestEnvironment({windowed:false});
const data=await mkdtemp(join(process.env.RUNNER_TEMP||tmpdir(),"architect-window-"));
let app,owner;
try{
 app=await electron.launch({args:["--user-data-dir="+data,resolve("scripts/window-chrome-fixture.cjs")],env});
 const page=await app.firstWindow();await page.getByText("Native window probe").waitFor();
 const state=()=>app.evaluate(()=>globalThis.windowProbe.state());
 const action=a=>app.evaluate((_electron,a)=>globalThis.windowProbe.action(a),a);
 async function until(fn,label){for(let i=0;i<100;i++){if(fn(await state()))return;await new Promise(r=>setTimeout(r,50));}assert.fail(label+" "+JSON.stringify(await state()));}
 if(env.ARCHITECT_TEST_WINDOW_MODE==="interactive"){
  await until(s=>s.fullscreen&&!s.menu,"Default fullscreen and no menu");
  await app.evaluate(()=>globalThis.windowProbe.key());await until(s=>!s.fullscreen,"F11 exits fullscreen");
  await app.evaluate(()=>globalThis.windowProbe.key());await until(s=>s.fullscreen,"F11 reenters fullscreen");
  await action("maximize");await until(s=>!s.fullscreen&&s.maximized,"Maximize from fullscreen");
  await action("maximize");await until(s=>!s.maximized,"Restore window");
  await action("minimize");await until(s=>s.minimized,"Minimize");
  await app.evaluate(()=>globalThis.windowProbe.restore());await until(s=>!s.minimized,"Restore minimized window");
  await assert.rejects(action("arbitrary"),/Unknown window action/);
  console.log("NATIVE_CHROME PASS actual Electron fullscreen, F11, maximize, restore, minimize, invalid action rejected; no Rust or installer");
 }else{
  const visible=env.ARCHITECT_TEST_WINDOW_MODE==="inactive";
  await until(s=>s.visible===visible&&!s.focused&&!s.fullscreen&&!s.minimized&&!s.menu,"Passive desktop state");
  await page.getByRole("textbox",{name:"Probe text"}).fill("real input");
  await page.keyboard.press("End");await page.keyboard.type(" works");
  assert.equal(await page.getByRole("textbox",{name:"Probe text"}).inputValue(),"real input works");
  await page.getByRole("button",{name:"Save",exact:true}).click();
  await page.getByRole("button",{name:"Saved",exact:true}).waitFor();
  const screenshot=await desktopTest.captureDesktopPage(app,page);
  const evidence=await app.evaluate(({nativeImage},png)=>{
   const image=nativeImage.createFromBuffer(Buffer.from(png,"base64"));
   const pixels=image.toBitmap(),size=image.getSize();
   const colors=new Set();
   for(let i=0;i<pixels.length;i+=4)colors.add(pixels.readUInt32LE(i));
   return {size,colors:colors.size};
  },screenshot.toString("base64"));
  assert.ok(evidence.size.width>=850&&evidence.size.height>=580&&evidence.colors>16,JSON.stringify(evidence));
  await until(s=>s.visible===visible&&!s.focused,"Passive state after input and screenshot");
  console.log("PASSIVE_CHROME PASS",env.ARCHITECT_TEST_WINDOW_MODE,JSON.stringify(evidence));
 }
 await app.close();app=undefined;
 owner=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore",windowsHide:true});
 await once(owner,"spawn");
 app=await electron.launch({
  args:["--user-data-dir="+join(data,"owner-exit"),resolve("scripts/window-chrome-fixture.cjs")],
  env:{...env,ARCHITECT_TEST_WINDOW_MODE:"background",ARCHITECT_TEST_OWNER_PID:String(owner.pid)}
 });
 const ownedPage=await app.firstWindow();
 await ownedPage.getByText("Native window probe").waitFor();
 await ownedPage.evaluate(()=>window.addEventListener("beforeunload",event=>event.preventDefault()));
 const exited=once(app.process(),"exit",{signal:AbortSignal.timeout(8000)});
 owner.kill();
 const [exitCode]=await exited;
 app=undefined;
 assert.equal(exitCode,0);
 console.log("TEST_OWNER_EXIT PASS Electron closed after its runner exited");
}finally{
 owner?.kill();
 try{await app?.close();}finally{await rm(data,{recursive:true,force:true,maxRetries:3,retryDelay:200});}
}
