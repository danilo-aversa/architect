import {_electron as electron} from "playwright";
import assert from "node:assert/strict";
import {resolve} from "node:path";
const app=await electron.launch({args:[resolve("scripts/window-chrome-fixture.cjs")]});
try{
 const page=await app.firstWindow();await page.getByText("Native window probe").waitFor();
 const state=()=>app.evaluate(()=>globalThis.windowProbe.state());
 const action=a=>app.evaluate((_electron,a)=>globalThis.windowProbe.action(a),a);
 async function until(fn,label){for(let i=0;i<100;i++){if(fn(await state()))return;await new Promise(r=>setTimeout(r,50));}assert.fail(label+" "+JSON.stringify(await state()));}
 await until(s=>s.fullscreen&&!s.menu,"Default fullscreen and no menu");
 await app.evaluate(()=>globalThis.windowProbe.key());await until(s=>!s.fullscreen,"F11 exits fullscreen");
 await app.evaluate(()=>globalThis.windowProbe.key());await until(s=>s.fullscreen,"F11 reenters fullscreen");
 await action("maximize");await until(s=>!s.fullscreen&&s.maximized,"Maximize from fullscreen");
 await action("maximize");await until(s=>!s.maximized,"Restore window");
 await action("minimize");await until(s=>s.minimized,"Minimize");
 await app.evaluate(()=>globalThis.windowProbe.restore());await until(s=>!s.minimized,"Restore minimized window");
 await assert.rejects(action("arbitrary"),/Unknown window action/);
 console.log("NATIVE_CHROME PASS actual Electron fullscreen, F11, maximize, restore, minimize, invalid action rejected; no Rust or installer");
}finally{await app.close();}
