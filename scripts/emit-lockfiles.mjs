// Temporary read-only transport for the initial public lockfiles. No credentials,
// repository contents, environment variables or arbitrary files are emitted.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
const tracked=execFileSync("git",["ls-files","--","Cargo.lock","package-lock.json"],{encoding:"utf8"}).trim().split(/\r?\n/);
if(tracked.includes("Cargo.lock")&&tracked.includes("package-lock.json"))process.exit(0);
const cargo=readFileSync("Cargo.lock");
for(const line of cargo.toString("utf8").split(/\r?\n/)){
 if(line.startsWith("source = ")&&line!=='source = "registry+https://github.com/rust-lang/crates.io-index"')throw Error("Unexpected Cargo source; no payload emitted");
}
const npm=readFileSync("package-lock.json");const manifest=JSON.parse(npm.toString("utf8"));
for(const p of Object.values(manifest.packages)){
 if(!p.resolved)continue;
 const url=new URL(p.resolved);
 if(url.protocol!=="https:"||url.hostname!=="registry.npmjs.org"||url.username||url.password||url.search||url.hash)throw Error("Unexpected npm source; no payload emitted");
}
for(const [kind,bytes] of [["cargo",cargo],["npm",npm]]){
 if(bytes.length>1024*1024)throw Error("Lockfile too large");
 const encoded=bytes.toString("base64"),count=Math.ceil(encoded.length/3000);
 console.log("ARCHITECT_LOCK_META|"+kind+"|"+count+"|"+bytes.length+"|"+createHash("sha256").update(bytes).digest("hex"));
 for(let i=0;i<count;i++)console.log("ARCHITECT_LOCK|"+kind+"|"+i+"|"+encoded.slice(i*3000,(i+1)*3000));
}
