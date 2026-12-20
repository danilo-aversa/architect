"use strict";
const {Runner,revision,discover,validateServices}=require("../apps/desktop/runtime-runner.cjs");
const {strict:assert}=require("node:assert");
const fs=require("node:fs/promises"),path=require("node:path"),net=require("node:net");
const {setTimeout:delay}=require("node:timers/promises");
async function freePort(){
 const server=net.createServer();
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const {port}=server.address();await new Promise(resolve=>server.close(resolve));return port;
}
async function test(){
 const temp=await fs.mkdtemp(path.join(process.cwd(),"runtime-tests-"));
 const root=path.join(temp,"project space"),logs=[],pool=[];
 const fresh=()=>{const r=new Runner({root,work:path.join(temp,"session-"+pool.length),log:(type,msg)=>logs.push({type,msg})});pool.push(r);return r;};
 try{
  await fs.mkdir(root);
  const write=(name,body="")=>fs.writeFile(path.join(root,name),body);
  await fs.mkdir(path.join(root,"fixtures"));
  await fs.mkdir(path.join(root,".git"));
  await write(".git/HEAD","a".repeat(40)+"\n");
  assert.equal(await revision(root),"a".repeat(40));
  await write("fixtures/record","seed");
  await write("package.json",JSON.stringify({scripts:{dev:"vite",start:"node server.js"}}));
  await write("index.html","<strong>test</strong>");
  for(const name of ["main.py","main.cpp","app.csproj","Cargo.toml","compose.yml","CMakeLists.txt"])await write(name);
  await write("prepare.js",'require("node:fs").writeFileSync(process.env.ARCHITECT_RUNTIME_DATA+"/prepared",process.argv[2])');
  await write("server.js",`
   const fs=require("node:fs");
   const dir=process.env.ARCHITECT_RUNTIME_DATA;
   if(process.env.ARCHITECT_TEST_SECRET||fs.readFileSync(dir+"/record","utf8")!=="seed"||fs.readFileSync(dir+"/prepared","utf8")!=="sample data")process.exit(3);
   console.log("password=do_not_log");
   const child=require("node:child_process").spawn(process.execPath,["child.js"]);
   require("node:http").createServer((req,res)=>res.end(String(child.pid))).listen(Number(process.env.PORT),"127.0.0.1");
  `);
  await write("child.js",'setInterval(()=>{},1000)');
  const profiles=await discover(root);
  assert.deepEqual(profiles.map(v=>v.id).sort(),["npm-start","npm-dev","static","node","python","cpp","cmake","dotnet","rust","compose"].sort());
  process.env.ARCHITECT_TEST_SECRET="must-not-copy";
  const staticPort=await freePort(),base="http://127.0.0.1:"+staticPort;
  const site=fresh(),staticService={program:"static",args:["index.html"],port:staticPort};
  await site.start({services:[staticService]});
  assert.equal(await (await fetch(base)).text(),"<strong>test</strong>");
  assert.equal((await fetch(base+"/.git/HEAD")).status,404);
  await assert.rejects(fresh().start({services:[staticService]}),/Port already/);
  const generated=fresh();
  await generated.start(profiles.find(v=>v.id==="static"));
  const [web]=await generated.endpoints();
  assert.ok(web.port>0);
  assert.equal(await (await fetch(web.origin)).text(),"<strong>test</strong>");
  await generated.stop();
  assert.deepEqual(await generated.endpoints(),[]);
  assert.equal(profiles.find(v=>v.id==="npm-dev").services[0].port,0);
  if(["win32","linux"].includes(process.platform)){
   await write("silent.js",[
    'if(!(Number(process.env.PORT)>0))process.exit(8);',
    'require("node:http").createServer((req,res)=>res.end("owned")).listen(0,"127.0.0.1");'
   ].join("\n"));
   const silent=fresh();
   await silent.start({services:[{program:"node",args:["silent.js"],port:0}],readyTimeoutSeconds:12});
   const [owned]=await silent.endpoints();
   assert.ok(owned.port>0);
   assert.equal((await silent.stats())[0].port,owned.port);
   assert.equal(await (await fetch(owned.origin)).text(),"owned");
   await silent.stop();
   await write("logged.js",[
    'const server=require("node:http").createServer((req,res)=>res.end("npm"));',
    'server.listen(0,"127.0.0.1",()=>{',
    ' console.log("\\x1b[32mLocal:\\x1b[0m http://localhost:"+server.address().port+"/?code=do_not_log");',
    ' console.log("'+base+'/#ticket=do_not_log");',
    '});'
   ].join("\n"));
   await write("package.json",JSON.stringify({scripts:{dev:"node logged.js",start:"node server.js"}}));
   const implicit=fresh();
   await implicit.start({services:[{program:"npm",args:["run","dev"]}]});
   let [app]=await implicit.endpoints();
   for(let n=0;!app&&n<40;n++){await delay(200);[app]=await implicit.endpoints();}
   assert.ok(app&&app.port!==staticPort);
   assert.equal(await (await fetch(app.origin)).text(),"npm");
   assert.ok(logs.every(l=>!l.msg.includes("do_not_log")));
   await implicit.stop();
  }
  await site.stop();
  const api=fresh(),port=await freePort();
  await api.start({seed:"fixtures",...(process.platform==="win32"?{memoryMB:768,cpuPercent:75}:{}),services:[
   {id:"api",program:"npm",args:["run","start"],port,dependsOn:["prepare"]},
   {id:"prepare",program:"node",args:["prepare.js","sample data"],once:true}
  ]});
  const pid=Number(await (await fetch("http://127.0.0.1:"+port)).text());
  assert.ok(pid>0);process.kill(pid,0);
  const stats=await api.stats();
  assert.equal(stats[0].status,"exited");assert.equal(stats[1].status,"running");
  if(process.platform==="win32")assert.ok(stats[1].processes>0);
  assert.ok(logs.some(l=>l.msg.includes("[redacted]")));
  assert.ok(logs.every(l=>!l.msg.includes("do_not_log")));
  await api.stop();await delay(400);
  assert.throws(()=>process.kill(pid,0));
  await write("crash.js",'setTimeout(()=>process.exit(7),400)');
  const crash=fresh();
  let notify;
  const exited=new Promise(ok=>{notify=ok;});crash.onExit=notify;
  await crash.start({services:[{program:"node",args:["crash.js"]}]});
  const result=await Promise.race([exited,delay(8000,false,{ref:false})]);
  assert.equal(result.status,"failed");assert.equal(result.exitCode,7);
  assert.equal((await crash.stats())[0].status,"failed");
  await crash.stop();
  const pending=fresh(),attempt=pending.start({services:[{program:"node",args:["child.js"],port}]});
  const rejected=assert.rejects(attempt);
  await delay(50);await pending.stop();await rejected;
  let timedOut=false;
  const temporary=fresh();temporary.onTimeout=()=>{timedOut=true;};
  await temporary.start({services:[{program:"static",port:await freePort()}],timeoutSeconds:1});
  await delay(1200);assert.ok(timedOut);
  assert.equal((await temporary.stats())[0].status,"stopped");
  for(const extra of [{image:[]},{cwd:1},{args:"run"},{args:[16]},{dependsOn:3},{once:1},{env:[]}])
   assert.throws(()=>validateServices([{program:"node",...extra}]));
  const bad=[
   {services:[{program:"node",once:true,port:0}]},
   {services:[{program:"node",port:-1}]},
   {services:[{program:"node",args:["-e","throw 1"]}]},
   {services:[{program:"node",args:["server.js"],env:{API_KEY:"secret"}}]},
   {services:[{program:"node",args:["../server.js"]}]},
   {services:[{id:"x",program:"node",dependsOn:["x"]}]},
   {isolation:"container",services:[{...staticService,image:"test"}]},
   {isolation:"container",services:[{program:"node",image:"--mount"}]},
   {isolation:"sandbox",services:[{program:"node"}]}
  ];
  for(const profile of bad)await assert.rejects(fresh().start(profile));
  if(process.argv.includes("--window")){
   assert.equal(process.platform,"win32");
   assert.equal(process.env.ARCHITECT_TEST_WINDOW_MODE,"background");
   await write("main.cpp",String.raw`
    #include <windows.h>
    #include <stdio.h>
    int main(){
     char desk[256]={0}; DWORD length;
     if(!GetUserObjectInformationA(GetThreadDesktop(GetCurrentThreadId()),UOI_NAME,desk,sizeof(desk),&length))return 1;
     if(strncmp(desk,"CodexTest-",10)!=0||strlen(desk)!=42)return 2;
     HWND w=CreateWindowExA(WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,"STATIC","Runtime fixture",WS_POPUP | WS_BORDER,0,0,120,80,0,0,GetModuleHandleA(NULL),0);
     if(!w)return 3;
     ShowWindow(w,SW_SHOWNOACTIVATE);
     UpdateWindow(w);
     bool ok=IsWindowVisible(w)&&GetForegroundWindow()!=w;
     DestroyWindow(w);
     if(!ok)return 4;
     puts("native-window-pass");
     return 0;
    }
   `);
   const native=fresh(),cpp=profiles.find(p=>p.id==="cpp");
   cpp.services[0].args.push(cpp.services[0].program==="cl"?"user32.lib":"-luser32");
   cpp.services[1].once=true;
   await native.start(cpp);
   assert.ok(logs.some(v=>v.msg.includes("native-window-pass")));
   await native.stop();
   console.log("PASS isolated native C++ window");
  }
  if(process.argv.includes("--toolchains")){
   await write("main.py",'print("fixture-python")');
   await write("app.csproj",'<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net6.0</TargetFramework><OutputType>Exe</OutputType><UseSharedCompilation>false</UseSharedCompilation></PropertyGroup></Project>');
   await write("NuGet.Config",'<configuration><packageSources><clear/></packageSources></configuration>');
   await write("Program.cs",'System.Console.WriteLine("fixture-dotnet");');
   await write("Cargo.toml",'[package]\nname="example"\nversion="0.1.0"\nedition="2021"\n[workspace]\n');
   await fs.mkdir(path.join(root,"src"));
   await write("src/main.rs",'fn main(){println!("fixture-rust");}');
   for(const id of ["python","dotnet","rust"]){
    const runner=fresh(),profile=profiles.find(p=>p.id===id);
    profile.services[0].once=true;
    if(id==="rust")profile.services[0].args.push("--offline");
    await runner.start(profile);
    assert.ok(logs.some(v=>v.msg.includes("fixture-"+id)));
    await runner.stop();console.log("PASS",id);
   }
  }
  console.log("PASS discovery, static HTTP, seeded npm + Node steps, telemetry, child tree cleanup, startup cancellation, isolation checks");
 }catch(error){console.error(logs.slice(-12));throw error;}
 finally{
  for(const item of pool)await item.stop();
  await fs.rm(temp,{recursive:true,force:true,maxRetries:3});
 }
}
void test();
