import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {closeOwnedMcpProcess} from "./prototype-mcp-client.mjs";

async function childReady(source){
 const child=spawn(process.execPath,["-e",source],{stdio:["pipe","pipe","inherit"],windowsHide:true});
 const [message]=await once(child.stdout,"data",{signal:AbortSignal.timeout(3000)});
 assert.match(String(message),/ready/);
 return child;
}
test("MCP shutdown lets a cooperative owned bridge exit on stdin EOF",{timeout:8000},async()=>{
 const child=await childReady('process.stdin.resume();process.stdin.on("end",()=>process.exit(0));console.log("ready")');
 try{
  assert.deepEqual(await closeOwnedMcpProcess(child,{graceMs:2000,killMs:2000}),{forced:false});
  assert.equal(child.exitCode,0);
 }finally{if(child.exitCode===null&&child.signalCode===null)child.kill();}
});
test("MCP shutdown terminates an owned bridge that ignores EOF and confirms exit",{timeout:8000},async()=>{
 const child=await childReady('process.stdin.resume();process.stdin.on("end",()=>{});setInterval(()=>{},1000);console.log("ready")');
 try{
  assert.deepEqual(await closeOwnedMcpProcess(child,{graceMs:250,killMs:3000}),{forced:true});
  assert.ok(child.exitCode!==null||child.signalCode!==null);
  assert.equal(child.stdin.destroyed,true);
  assert.equal(child.stdout.destroyed,true);
 }finally{if(child.exitCode===null&&child.signalCode===null)child.kill();}
});
