// Owns only the explicitly configured OpenAI tunnel child. No shell, no
// untrusted YAML execution, no API key or grant in plaintext preferences.
const fs=require("node:fs"),path=require("node:path"),{randomUUID}=require("node:crypto");
const {spawn,spawnSync}=require("node:child_process");
const bool=v=>v===true;
function scopeOf(s){
 if(!s)return null;
 return {projectId:s.projectId,allowWrite:bool(s.allowWrite),scope:{remoteAcknowledged:true,collaboration:bool(s.collaboration),direction:bool(s.direction),architectureShared:bool(s.architectureShared),architectureWrite:bool(s.architectureWrite),uiLab:!!s.lab,registerId:s.registerId??null,registerWrite:bool(s.registerWrite),documentId:s.documentId??null,repositoryScope:s.repositoryScope??null,githubScope:s.githubScope??null}};
}
function executable(p){
 if(typeof p!=="string"||!path.isAbsolute(p)||/[\r\n"\0]/.test(p)||path.basename(p).toLowerCase()!=="tunnel-client.exe"||!fs.statSync(p).isFile())throw Error("Select the installed tunnel-client.exe");
 return fs.realpathSync(p);
}
function profileText(id,bridge,config){
 if(!/^tunnel_[a-zA-Z0-9]{16,128}$/.test(id))throw Error("Invalid tunnel ID");
 for(const p of [bridge,config])if(!path.isAbsolute(p)||/[\r\n"\0]/.test(p))throw Error("Invalid Architect bridge path");
 const command='"'+bridge.replace(/\\/g,"/")+'" --config "'+config.replace(/\\/g,"/")+'"';
 return ["config_version: 1","control_plane:","  base_url: https://api.openai.com","  tunnel_id: "+id,"  api_key: env:CONTROL_PLANE_API_KEY","mcp:","  commands:","    - channel: main","      command: "+JSON.stringify(command),"health:","  listen_addr: 127.0.0.1:0","log:","  level: info","  format: struct-text",""].join("\n");
}
function atomic(file,bytes){
 const temp=file+"."+randomUUID()+".tmp";
 try{fs.writeFileSync(temp,bytes,{mode:0o600,flag:"wx"});fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}
}
function terminate(child){
 if(!child||child.exitCode!==null||!child.pid)return;
 if(process.platform==="win32"){
   const taskkill=path.join(process.env.SystemRoot||"C:\\Windows","System32","taskkill.exe");
   try{spawnSync(taskkill,["/PID",String(child.pid),"/T","/F"],{windowsHide:true,stdio:"ignore",timeout:4000});}catch{}
 }
 try{child.kill();}catch{}
}
class TunnelManager{
 constructor({directory,workspace,remote,crypto,notify=()=>{},launch=spawn,kill=terminate,schedule=setTimeout,cancel=clearTimeout}){
  this.file=path.join(directory,"managed-tunnel.enc");this.profile=path.join(directory,"architect-managed-tunnel.yaml");this.workspace=workspace;this.remote=remote;this.crypto=crypto;this.notify=notify;this.launch=launch;this.kill=kill;this.schedule=schedule;this.cancel=cancel;
  this.settings=null;this.child=null;this.timer=null;this.wanted=false;this.closed=false;this.retry=0;this.state="Stopped";this.error="";
  try{if(fs.existsSync(this.file)){
    if(!crypto.isEncryptionAvailable()||fs.statSync(this.file).size>65536)throw Error("Secure tunnel settings unavailable");
    const s=JSON.parse(crypto.decryptString(fs.readFileSync(this.file)));
    if(s.version!==1||s.workspace!==workspace||typeof s.key!=="string"||!s.key||!/^tunnel_[a-zA-Z0-9]{16,128}$/.test(s.tunnelId))throw Error("Tunnel settings do not belong to this workspace");
    this.settings=s;
  }}catch{this.error="Saved tunnel settings cannot be restored; configure again.";this.state="Error";}
 }
 status(){const s=this.settings;return {configured:!!s,executable:s?.executable??"",tunnelId:s?.tunnelId??"",hasKey:!!s?.key,autoStart:bool(s?.autoStart),autoReconnect:bool(s?.autoReconnect),savedProjectId:s?.grant?.projectId??null,state:this.state,error:this.error,profile:this.profile};}
 publish(){this.notify(this.status());return this.status();}
 persist(s){
  if(!this.crypto.isEncryptionAvailable())throw Error("Windows secure credential storage unavailable");
  atomic(this.file,this.crypto.encryptString(JSON.stringify(s)));this.settings=s;
 }
 configure(input){
  if(this.closed)throw Error("Tunnel manager unavailable");
  if(!input||typeof input!=="object")throw Error("Invalid tunnel settings");
  const exe=executable(input.executable),id=String(input.tunnelId||"").trim();
  const key=typeof input.apiKey==="string"&&input.apiKey.trim()?input.apiKey.trim():this.settings?.tunnelId===id?this.settings.key:"";
  if(!key||key.length>4096||/[\r\n\0]/.test(key))throw Error("Enter the OpenAI tunnel API key");
  const text=profileText(id,this.remote.bridge,this.remote.path);
  // Only persist the actual live, authorized session, never renderer-supplied scope.
  const next={version:1,workspace:this.workspace,executable:exe,tunnelId:id,key,autoStart:bool(input.autoStart),autoReconnect:bool(input.autoReconnect),grant:bool(input.autoStart)?scopeOf(this.remote.session):null};
  this.stopProcess();atomic(this.profile,text);this.persist(next);this.error="";
  if(next.autoStart&&this.remote.session)this.start();else this.publish();
  return this.status();
 }
 grantEnabled(){
  if(!this.settings)return;
  this.stopProcess();
  const s=this.settings;
  if(s.autoStart){try{this.persist({...s,grant:scopeOf(this.remote.session)});this.start();}catch{this.failClosed("Cannot save or start authorized tunnel");}}
  else this.publish();
 }
 revoke(){
  this.stopProcess();
  if(this.settings){try{this.persist({...this.settings,grant:null});}catch{this.failClosed("Could not clear saved authorization");}}
  return this.publish();
 }
 failClosed(message){
  this.stopProcess();this.settings=null;try{fs.rmSync(this.file,{force:true});}catch{}
  this.error=message;this.state="Error";this.publish();
 }
 async restore(){
  const s=this.settings;
  if(this.closed||!s?.autoStart||!s.grant)return this.status();
  try{
   executable(s.executable);profileText(s.tunnelId,this.remote.bridge,this.remote.path);
   await this.remote.enable(s.grant.projectId,s.grant.allowWrite,s.grant.scope);
   if(this.closed||this.settings!==s){this.remote.disable();return this.status();}
   this.start();
  }catch{this.remote.disable();this.revoke();this.error="Saved grant could not be restored; authorize it again.";this.state="Error";this.publish();}
  return this.status();
 }
 start(){
  if(this.closed||!this.settings||!this.remote.session)throw Error("Configure the tunnel and enable the remote grant first");
  if(this.child||this.timer)return this.status();
  this.wanted=true;this.retry=0;this.error="";return this.spawnChild();
 }
 spawnChild(){
  if(!this.wanted||this.closed||!this.remote.session||!this.settings)return this.status();
  const s=this.settings;
  try{
   const exe=executable(s.executable);atomic(this.profile,profileText(s.tunnelId,this.remote.bridge,this.remote.path));
   this.state="Starting";this.error="";this.publish();
   const child=this.launch(exe,["run","--profile-file",this.profile],{shell:false,windowsHide:true,stdio:["ignore","ignore","ignore"],env:{...process.env,CONTROL_PLANE_API_KEY:s.key}});
   this.child=child;
   child.once("spawn",()=>{if(this.child===child){this.state="Running";this.publish();}});
   child.once("error",()=>this.exited(child,"Tunnel process could not start."));
   child.once("exit",(code)=>this.exited(child,"Tunnel process exited ("+String(code??"signal")+")."));
  }catch{this.wanted=false;this.state="Error";this.error="Tunnel could not start. Check its executable and configuration.";this.publish();}
  return this.status();
 }
 exited(child,message){
  if(this.child!==child)return;
  this.child=null;this.error=message;
  if(this.wanted&&!this.closed&&this.remote.session&&this.settings?.autoReconnect){
   this.state="Reconnecting";const delay=Math.min(60000,1000*2**Math.min(this.retry++,6));
   this.timer=this.schedule(()=>{this.timer=null;this.spawnChild();},delay);this.timer?.unref?.();
  }else{this.wanted=false;this.state="Stopped";}
  this.publish();
 }
 stopProcess(){
  this.wanted=false;if(this.timer!==null){this.cancel(this.timer);this.timer=null;}
  const child=this.child;this.child=null;if(child)this.kill(child);
  this.state="Stopped";this.error="";
 }
 stop(){
  this.stopProcess();
  if(this.settings){try{this.persist({...this.settings,autoStart:false,grant:null});}catch{this.failClosed("Cannot clear automatic start settings");}}
  return this.publish();
 }
 restart(){this.stopProcess();return this.start();}
 // Closing preserves the explicitly authorized saved grant. Workspace changes
 // and explicit revocation clear it instead.
 close(){this.closed=true;this.stopProcess();}
}
module.exports={TunnelManager,scopeOf,profileText};
