import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";

// The bridge is a test-owned child, not the desktop's Core. EOF is preferred,
// but a revoked/stuck stdio transport must never keep the acceptance runner alive.
export async function closeOwnedMcpProcess(child,{graceMs=2000,killMs=3000}={}){
 let exited=child.exitCode!==null||child.signalCode!==null;
 let notify;
 const exit=new Promise(resolve=>{notify=resolve;});
 const onExit=()=>{exited=true;notify(true);};
 child.once("exit",onExit);
 const wait=async ms=>{
  if(exited||child.exitCode!==null||child.signalCode!==null)return true;
  let timer;
  try{return await Promise.race([exit,new Promise(resolve=>{timer=setTimeout(()=>resolve(false),ms);})]);}
  finally{clearTimeout(timer);}
 };
 try{
  if(!child.pid)return {forced:false};
  child.stdin?.end();
  if(await wait(graceMs))return {forced:false};
  child.kill();
  if(!await wait(killMs))throw Error("Owned MCP process did not exit after termination");
  return {forced:true};
 }finally{
  child.removeListener("exit",onExit);
  child.stdin?.destroy();child.stdout?.destroy();
 }
}

export function openPrototypeMcp(executable,config){
 const child=spawn(executable,["--config",config],{windowsHide:true,stdio:["pipe","pipe","inherit"]});
 const pending=new Map();
 let seq=0,closing=null;
 const fail=error=>{for(const call of pending.values()){clearTimeout(call.timer);call.reject(error);}pending.clear();};
 child.once("error",fail);child.stdin.on("error",fail);child.once("exit",()=>fail(Error("Bridge closed")));
 const lines=createInterface({input:child.stdout});
 lines.on("line",line=>{
  const message=JSON.parse(line),call=pending.get(message.id);
  if(!call)return;
  pending.delete(message.id);clearTimeout(call.timer);
  if(message.error)call.reject(Error(JSON.stringify(message.error)));else call.resolve(message.result);
 });
 const rpc=(method,params)=>new Promise((resolve,reject)=>{
  if(closing){reject(Error("Bridge is closing"));return;}
  const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error("Timed out: "+method));},method==="tools/call"&&params.name==="ui_implementation_diff"?90000:method==="tools/call"&&params.name==="ui_source_preview"?60000:25000);
  pending.set(id,{resolve,reject,timer});
  child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");
 });
 const client={
  async start(){
   await rpc("initialize",{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"architect-source-contract",version:"1"}});
   child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
   return (await rpc("tools/list",{})).tools;
  },
  raw:(name,args)=>rpc("tools/call",{name,arguments:args}),
  async call(name,args){
   const result=await this.raw(name,args);assert.notEqual(result.isError,true,JSON.stringify(result.content));return JSON.parse(result.content[0].text);
  },
  async denied(name,args){const result=await this.raw(name,args);assert.equal(result.isError,true);assert.equal(result.structuredContent?.error_code,"ACCESS_DENIED");},
  close(){
   if(!closing){fail(Error("Bridge is closing"));closing=closeOwnedMcpProcess(child).finally(()=>lines.close());}
   return closing;
  }
 };
 return client;
}
