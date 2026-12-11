// Run existing functional integration journeys against the real unpacked
// executable with extra read-only UX captures. No installer is needed.
import {access} from "node:fs/promises";
import {resolve} from "node:path";
import desktopTest from "./desktop-test.cjs";
await access(resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked","Architect.exe"));
process.exitCode=await desktopTest.runBoundedDesktopTest(["scripts/smoke-desktop.mjs"],{
 timeoutMs:24*60*1000,
 env:{...process.env,ARCHITECT_UX_AUDIT:"1"}
});
