// All storage locations are decided before Electron ready.
const fs=require("node:fs"),path=require("node:path");
const {randomUUID}=require("node:crypto"),{spawnSync}=require("node:child_process");
const NAMES={data:"Data",configuration:"Configuration",cache:"Cache",mcp:"MCP",plugins:"Plugins",backups:"Backups",exports:"Exports",logs:"Logs",temp:"Temp",crashes:"CrashDumps"};
const KEYS=Object.keys(NAMES);
function absolute(p){if(typeof p!=="string"||!p.trim()||p.includes("\0")||!path.isAbsolute(p))throw Error("Select an absolute directory path.");return path.normalize(p);}
function contained(parent,child){const r=path.relative(parent,child);return r===""||(r!==".."&&!r.startsWith(".."+path.sep)&&!path.isAbsolute(r));}
function actual(p){
 let dir=absolute(p),tail=[];
 while(!fs.existsSync(dir)){const parent=path.dirname(dir);if(parent===dir)throw Error("Drive or directory unavailable: "+p);tail.unshift(path.basename(dir));dir=parent;}
 return path.join(fs.realpathSync(dir),...tail);
}
function outside(p,forbidden=[]){
 const resolved=actual(p);
 for(const dir of forbidden){if(dir&&contained(actual(dir),resolved))throw Error("Architect storage cannot be placed in "+dir+": "+p);}
 return resolved;
}
function defaults(root){root=absolute(root);return {version:1,root,paths:Object.fromEntries(KEYS.map(k=>[k,path.join(root,NAMES[k])]))};}
function validate(config,forbidden=[]){
 if(!config||config.version!==1||!config.paths||typeof config.paths!=="object")throw Error("Invalid Architect storage configuration.");
 const root=outside(config.root,forbidden),paths={};
 for(const k of KEYS)paths[k]=outside(config.paths[k],forbidden);
 for(let i=0;i<KEYS.length;i++)for(let j=i+1;j<KEYS.length;j++){
  const a=paths[KEYS[i]],b=paths[KEYS[j]];
  if(contained(a,b)||contained(b,a))throw Error("Choose separate non-overlapping storage directories: "+KEYS[i]+" and "+KEYS[j]);
 }
 return {version:1,root,paths};
}
function writable(dir){
 const probe=path.join(dir,".architect-write-"+randomUUID());
 try{fs.writeFileSync(probe,"",{flag:"wx",mode:0o600});}finally{fs.rmSync(probe,{force:true});}
}
function ensureDirs(config,forbidden=[]){
 const checked=validate(config,forbidden);
 for(const dir of [checked.root,...Object.values(checked.paths)]){fs.mkdirSync(dir,{recursive:true});if(!fs.statSync(dir).isDirectory())throw Error("Storage is not a directory: "+dir);writable(dir);}
 return validate(checked,forbidden);
}
function readConfig(file,forbidden){
 const stat=fs.statSync(file);if(!stat.isFile()||stat.size>65536)throw Error("Invalid storage locator: "+file);
 return validate(JSON.parse(fs.readFileSync(file,"utf8")),forbidden);
}
function saveConfig(file,config,{create=false,forbidden=[]}={}){
 file=outside(file,forbidden);const dir=path.dirname(file);
 if(!fs.statSync(dir).isDirectory())throw Error("Storage locator parent unavailable.");
 const checked=validate(config,forbidden),raw=JSON.stringify(checked,null,2)+"\n";
 if(create){fs.writeFileSync(file,raw,{flag:"wx",mode:0o600});return checked;}
 const tmp=path.join(dir,".architect-storage-"+randomUUID()+".tmp");
 try{fs.writeFileSync(tmp,raw,{flag:"wx",mode:0o600});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}return checked;
}
function chooseWindowsRoot(){
 if(process.platform!=="win32")throw Error("Select a storage configuration using --architect-storage-config or ARCHITECT_STORAGE_CONFIG.");
 const exe=path.join(process.env.SystemRoot||"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe");
 const script="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description='Architect - choose the root for all application data, outside AppData and the program directory. Cancel exits without creating application data.'; $d.ShowNewFolderButton=$true; if($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath)))}; $d.Dispose()";
 const result=spawnSync(exe,["-NoLogo","-NoProfile","-NonInteractive","-STA","-Command",script],{encoding:"utf8",windowsHide:true,maxBuffer:16384});
 if(result.error||result.status!==0)throw Error("Cannot open the first-run directory picker. Set an explicit storage configuration instead.");
 const value=result.stdout.trim();return value?Buffer.from(value,"base64").toString("utf8"):null;
}
function boot({argv,env,executable,packaged,choose=chooseWindowsRoot}){
 const installDir=packaged?path.dirname(executable):null;
 const forbidden=[env.APPDATA,env.LOCALAPPDATA,env.USERPROFILE&&path.join(env.USERPROFILE,"AppData"),installDir].filter(Boolean);
 const arg=key=>argv.find(v=>v.startsWith(key+"="))?.slice(key.length+1);
 const configured=arg("--architect-storage-config")??env.ARCHITECT_STORAGE_CONFIG;
 const override=arg("--architect-data-dir")??env.ARCHITECT_DATA_DIR;
 // Compatibility for explicitly selected legacy workspaces. No implicit default.
 if(override!==undefined&&!configured){throw Error("Legacy --architect-data-dir is no longer accepted. Use an explicit storage configuration; existing workspaces can be opened or restored from Settings without overwriting them.");}
 const locator=configured!==undefined?absolute(configured):packaged?path.join(path.dirname(installDir),path.basename(installDir)+".storage.json"):path.resolve("Architect.storage.json");
 const file=outside(locator,forbidden);
 if(fs.existsSync(file)){
  const config=readConfig(file,forbidden);
  if(!fs.existsSync(config.root)||!fs.existsSync(config.paths.data))throw Error("Configured storage is unavailable. Reconnect its drive; no default directory will be created.");
  return {config:ensureDirs(config,forbidden),file,forbidden};
 }
 const parent=path.dirname(file);
 if(!fs.existsSync(parent))throw Error("Storage locator parent does not exist: "+parent);
 writable(parent);
 const root=choose();if(!root)return null;
 const config=ensureDirs(defaults(root),forbidden);
 saveConfig(file,config,{create:true,forbidden});
 return {config,file,forbidden};
}
function apply(app,config){
 const p=config.paths;
 app.setPath("appData",p.configuration);app.setPath("userData",p.configuration);app.setPath("sessionData",p.cache);
 app.setPath("temp",p.temp);app.setPath("crashDumps",p.crashes);app.setAppLogsPath(p.logs);
 app.commandLine.appendSwitch("disk-cache-dir",p.cache);
 process.env.TEMP=p.temp;process.env.TMP=p.temp;process.env.TMPDIR=p.temp;
}
module.exports={KEYS,NAMES,defaults,validate,ensureDirs,saveConfig,readConfig,boot,apply,contained,outside};
