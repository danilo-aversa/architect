// Keep the full real Windows journey, but fail rather than hang on a leaked
// transport, Electron process or silent cleanup. The log is uploaded with evidence.
import {mkdir} from "node:fs/promises";
import desktop from "./desktop-test.cjs";
await mkdir("artifacts/ui/executable-prototypes",{recursive:true});
process.exitCode=await desktop.runBoundedDesktopTest(
 ["scripts/executable-prototype-installed.mjs",...process.argv.slice(2)],
 {timeoutMs:360000,idleTimeoutMs:75000,logPath:"artifacts/ui/executable-prototypes/journey.log"}
);
