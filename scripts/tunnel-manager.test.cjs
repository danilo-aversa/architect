const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{EventEmitter}=require("node:events");
const {TunnelManager,profileText}=require("../apps/desktop/tunnel-manager.cjs");
function setup(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),"architect-tunnel-"));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const exe=path.join(directory,"tunnel-client.exe");fs.writeFileSync(exe,"fixture");
 const key="test-secret-not-a-real-key",crypto={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s).map(b=>b^0x9a),decryptString:b=>Buffer.from(b).map(x=>x^0x9a).toString()};
 const remote={bridge:path.join(directory,"architect-mcp.exe"),path:path.join(directory,"mcp-remote.json"),session:null,async enable(projectId,allowWrite,scope){this.session={projectId,allowWrite,...scope};},disable(){this.session=null;}};
 let children=[],timers=[],killed=[];
 const options={directory,workspace:directory,remote,crypto,launch:(file,args,opts)=>{const child=new EventEmitter();child.exitCode=null;children.push({child,file,args,opts});return child;},kill:c=>killed.push(c),schedule:(fn,delay)=>{const timer={fn,delay};timers.push(timer);return timer;},cancel:timer=>{timer.cancelled=true;}};
 const settings={executable:exe,tunnelId:"tunnel_12345678901234567890123456789012",apiKey:key,autoStart:true,autoReconnect:true};
 return {directory,remote,options,settings,key,children,timers,killed};
}
test("explicit grant, encrypted persistence, generated profile and reconnect",async t=>{
 const x=setup(t),m=new TunnelManager(x.options);m.configure(x.settings);assert.equal(x.children.length,0);
 await x.remote.enable("project-one",false,{architectureShared:true,architectureWrite:true});m.grantEnabled();
 assert.equal(x.children.length,1);const c=x.children[0];assert.equal(c.opts.shell,false);assert.equal(c.opts.windowsHide,true);assert.equal(c.opts.env.CONTROL_PLANE_API_KEY,x.key);assert.equal(c.args[0],"run");
 assert.ok(!fs.readFileSync(m.file).includes(x.key));assert.ok(!fs.readFileSync(m.profile,"utf8").includes(x.key));assert.ok(!JSON.stringify(m.status()).includes(x.key));
 c.child.emit("spawn");assert.equal(m.status().state,"Running");c.child.emit("exit",1);assert.equal(m.status().state,"Reconnecting");assert.equal(x.timers[0].delay,1000);x.timers[0].fn();assert.equal(x.children.length,2);
 m.close();assert.equal(x.killed.length,1);
 x.remote.disable();const restored=new TunnelManager(x.options);await restored.restore();assert.equal(x.remote.session.projectId,"project-one");assert.equal(x.remote.session.architectureWrite,true);assert.equal(x.remote.session.allowWrite,false);assert.equal(x.children.length,3);
 restored.revoke();x.remote.disable();const revoked=new TunnelManager(x.options);await revoked.restore();assert.equal(x.children.length,3);assert.equal(x.remote.session,null);
});
test("manual stop cancels restart and disables persisted automatic grant",async t=>{
 const x=setup(t),m=new TunnelManager(x.options);await x.remote.enable("p",true,{});m.configure(x.settings);
 x.children[0].child.emit("exit",1);m.stop();assert.equal(x.timers[0].cancelled,true);assert.equal(m.status().autoStart,false);assert.equal(m.status().savedProjectId,null);assert.equal(m.status().state,"Stopped");
 m.start();assert.equal(x.children.length,2);m.close();
});
test("workspace mismatch and unavailable encryption fail closed",async t=>{
 const x=setup(t),m=new TunnelManager(x.options);await x.remote.enable("p",true,{});m.configure(x.settings);m.close();x.remote.disable();
 const other=new TunnelManager({...x.options,workspace:path.join(x.directory,"other")});await other.restore();assert.equal(other.status().configured,false);assert.equal(x.remote.session,null);
 const unavailable=new TunnelManager({...x.options,crypto:{isEncryptionAvailable:()=>false}});assert.throws(()=>unavailable.configure(x.settings),/credential storage/);
 assert.throws(()=>profileText("bad",x.remote.bridge,x.remote.path),/Invalid tunnel ID/);
});
