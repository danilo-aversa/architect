// Run existing functional integration journeys against the real unpacked
// executable with extra read-only UX captures. No installer is needed.
import {access,mkdir} from "node:fs/promises";
import {join,resolve} from "node:path";
import desktopTest from "./desktop-test.cjs";

await access(resolve(process.env.ARCHITECT_SMOKE_APP_DIR||"dist/win-unpacked","Architect.exe"));
const evidence=resolve("artifacts/ux/desktop");
await mkdir(evidence,{recursive:true});
process.exitCode=await desktopTest.runBoundedDesktopTest(["scripts/smoke-desktop.mjs"],{
 timeoutMs:(process.env.CI==="true"?12:24)*60_000,
 idleTimeoutMs:180_000,
 logPath:join(evidence,"smoke.log"),
 env:{...process.env,ARCHITECT_UX_AUDIT:"1"}
});
