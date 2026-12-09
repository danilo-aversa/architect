import React,{useEffect,useRef,useState} from "react";

type Status={watchEnabled:boolean;watchPending:boolean;watchFaulted:boolean;attached:boolean;status:string;hasSnapshot:boolean;generation:string|null;snapshotAtMs:number|null;files:number;semanticFacts:number;semanticPartialFiles:number;parserVersion:string;partial:boolean;errors:number;changed:number;removed:number;readBytes:number;elapsedMs:number;visited:number;found:number;error?:string};
type FileRef={path:string;size:number;kind:string};
type Range={startByte:number;endByte:number;line:number;byteColumn:number};
type Fact={path:string;hash:string;name:string;kind:string;range:Range;declarationRange:Range;language:string;parseStatus:string;syntaxErrors:boolean;resolution?:{status:string;candidates?:string[];reason?:string;partialInventory?:boolean}};
type Preview={path:string;hash:string;size:number;offset:number;firstLine:number;text:string;nextOffset:number|null;changedSinceScan:boolean;generation:string};
type FileInfo={path:string;hash:string|null;generation:string;language:string|null;parseStatus:string;syntaxErrors:boolean|null;symbols:number;imports:number};
type Mode="files"|"symbols"|"imports";
const api=window.architect;
const encoder=new TextEncoder();
const formatError=(e:unknown)=>e instanceof Error?e.message:String(e);
function SourceLines({preview,range}:{preview:Preview;range:Range|null}){
 let offset=preview.offset;
 return <div className="source-code">{preview.text.split("\n").map((line,i)=>{
   const start=offset;const length=encoder.encode(line).length;offset+=length+1;
   const hit=range!==null&&start<range.endByte&&start+length+1>range.startByte;
   return <div className={hit?"source-highlight":""} key={i}><span>{preview.firstLine+i}</span><code>{line||" "}</code></div>;
 })}</div>;
}

export function RepositoryPanel({projectId,onClose}:{projectId:string;onClose:()=>void}){
 const [status,setStatus]=useState<Status|null>(null),[files,setFiles]=useState<FileRef[]>([]),[facts,setFacts]=useState<Fact[]>([]);
 const [mode,setMode]=useState<Mode>("files"),[query,setQuery]=useState(""),[scope,setScope]=useState<string|null>(null),[more,setMore]=useState<number|null>(null);
 const [preview,setPreview]=useState<Preview|null>(null),[selected,setSelected]=useState<Fact|null>(null),[info,setInfo]=useState<FileInfo|null>(null);
 const [message,setMessage]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
 const mounted=useRef(false),listTicket=useRef(0),previewTicket=useRef(0),statusTicket=useRef(0);
 async function refresh(){
   const ticket=++statusTicket.current;
   try{const s=await api.call<Status>("repository.status",{projectId});if(mounted.current&&ticket===statusTicket.current)setStatus(s);return s;}
   catch(e){if(mounted.current&&ticket===statusTicket.current)setMessage(formatError(e));return null;}
 }
 useEffect(()=>{
   mounted.current=true;let stopped=false;let timer:ReturnType<typeof setTimeout>;
   async function tick(){await refresh();if(!stopped)timer=setTimeout(tick,1000);}
   void tick();return()=>{stopped=true;mounted.current=false;clearTimeout(timer);statusTicket.current++;listTicket.current++;previewTicket.current++;};
 },[projectId]);
 const generation=status?.generation??null;
 async function load(offset=0){
   if(!generation)return;
   const ticket=++listTicket.current;setLoading(true);
   try{
     if(mode==="files"){
       const r=await api.call<{items:FileRef[];nextOffset:number|null;generation:string}>("repository.list",{projectId,query,limit:60,offset,generation});
       if(ticket===listTicket.current){setFiles(v=>offset?[...v,...r.items]:r.items);setFacts([]);setMore(r.nextOffset);}
     }else{
       const r=await api.call<{items:Fact[];nextOffset:number|null;generation:string}>("repository.semantic.search",{projectId,query,kind:mode,limit:25,offset,generation,...(scope?{path:scope}:{})});
       if(ticket===listTicket.current){setFacts(v=>offset?[...v,...r.items]:r.items);setFiles([]);setMore(r.nextOffset);}
     }
   }catch(e){if(ticket===listTicket.current)setMessage(formatError(e));}
   finally{if(ticket===listTicket.current)setLoading(false);}
 }
 useEffect(()=>{
   listTicket.current++;setFiles([]);setFacts([]);setMore(null);setLoading(false);
   if(!generation)return;
   const timer=setTimeout(()=>void load(),180);return()=>{clearTimeout(timer);listTicket.current++;};
 },[generation,mode,query,scope]);
 useEffect(()=>{
   if(preview&&generation!==preview.generation){previewTicket.current++;setPreview(null);setInfo(null);setSelected(null);setMessage("Repository snapshot changed. Select a current result.");}
 },[generation]);
 async function scan(full=false){
   setBusy(true);setMessage("");statusTicket.current++;
   try{setStatus(await api.call<Status>("repository.scan",{projectId,full}));}catch(e){setMessage(formatError(e));}
   finally{setBusy(false);}
 }
 async function toggleWatch(){if(!status)return;setBusy(true);setMessage("");statusTicket.current++;try{setStatus(await api.call<Status>("repository.watch",{projectId,enabled:!status.watchEnabled}));}catch(e){setMessage(formatError(e));}finally{setBusy(false);}}
 async function cancel(){try{await api.call("repository.cancel",{projectId});await refresh();}catch(e){setMessage(formatError(e));}}
 async function open(path:string,offset=0,hash?:string,fact:Fact|null=null){
   if(!generation)return;
   const ticket=++previewTicket.current;setMessage("");setPreview(null);setInfo(null);setSelected(null);
   try{
     const r=await api.call<Preview>("repository.preview",{projectId,path,offset,generation,...(hash?{hash}:{}),...(fact?{focusByte:fact.range.startByte}:{})});
     if(ticket!==previewTicket.current)return;setPreview(r);setSelected(fact);
     const meta=await api.call<FileInfo>("repository.semantic.file",{projectId,path,generation});
     if(ticket===previewTicket.current)setInfo(meta);
   }catch(e){if(ticket===previewTicket.current)setMessage(formatError(e));}
 }
 function chooseMode(next:Mode){setMode(next);setScope(null);setQuery("");}
 function inFile(next:Mode){if(!preview)return;setMode(next);setScope(preview.path);setQuery("");}
 return <div className="overlay"><div className="dialog repository-dialog" role="dialog" aria-modal="true" aria-label="Repository"><div className="dialog-head"><h2>Repository</h2><button aria-label="Close repository" onClick={onClose}>Close</button></div>
 {!status?<p className="muted">Loading repository status…</p>:!status.attached?<p className="muted">Attach an existing local directory in Project settings. Architect never executes or modifies source files.</p>:<>
 <div className="context-tools"><button className="primary" disabled={busy||status.status==="scanning"} onClick={()=>scan()}>Scan repository</button><button disabled={busy||status.status==="scanning"} onClick={()=>scan(true)}>Full rescan</button><button disabled={busy||!status.hasSnapshot} onClick={toggleWatch}>{status.watchEnabled?"Disable auto refresh":"Enable auto refresh"}</button>{status.status==="scanning"&&<button onClick={cancel}>Cancel scan</button>}<span>{status.status} · {status.files.toLocaleString()} files{status.partial?" · partial":""} · {status.semanticFacts.toLocaleString()} syntax observations</span></div>
 <p className="muted">{status.status==="scanning"?"Visited "+status.visited.toLocaleString()+" entries; found "+status.found.toLocaleString()+" files. Previous snapshot remains readable.":status.hasSnapshot?status.changed+" changed · "+status.removed+" removed · "+status.errors+" read errors · "+(status.elapsedMs/1000).toFixed(2)+" s":"No repository snapshot yet."}</p>
 {status.snapshotAtMs!==null&&<p className="muted">Snapshot: {new Date(status.snapshotAtMs).toLocaleString()}. {status.watchEnabled?"":"Manual refresh; changes may not yet be indexed."}</p>}
 {status.watchEnabled&&<p className="muted">{status.watchFaulted?"Auto refresh degraded; disable and re-enable to restore notifications. Periodic reconciliation continues.":status.watchPending?"File changes pending; displayed snapshot may be stale.":"Auto refresh enabled while Architect is running."}</p>}
 {status.partial&&<p className="muted">Inventory is incomplete. Deletion counts are suppressed; missing paths are not proof of deletion.</p>}
 {status.semanticPartialFiles>0&&<p className="muted">{status.semanticPartialFiles} supported files have incomplete syntax evidence (size, parser limits or syntax errors).</p>}
 <div className="repository-grid"><aside className="repository-list">
 <div className="context-tools repository-tabs">{(["files","symbols","imports"] as Mode[]).map(m=><button key={m} className={mode===m?"primary":""} onClick={()=>chooseMode(m)}>{m==="files"?"Files":m==="symbols"?"Symbols":"Imports"}</button>)}</div>
 {scope&&<div className="context-tools"><small className="muted">{scope}</small><button onClick={()=>setScope(null)}>All files</button></div>}
 <label className="search"><input aria-label={mode==="files"?"Search repository files":"Search syntax observations"} value={query} onChange={e=>setQuery(e.target.value)} placeholder={mode==="files"?"Search file paths":"Search name or path"}/></label>
 {mode!=="files"&&<p className="muted">Syntax evidence, not compiler resolution.</p>}
 {files.map(f=><button key={f.path} className={"note-row "+(preview?.path===f.path?"selected":"")} onClick={()=>open(f.path)}><strong>{f.path}</strong><span className="muted">{f.kind} · {f.size.toLocaleString()} B</span></button>)}
 {facts.map(f=><button key={f.path+":"+f.range.startByte+":"+f.kind} className={"note-row "+(selected?.path===f.path&&selected.range.startByte===f.range.startByte?"selected":"")} onClick={()=>open(f.path,0,f.hash,f)}><strong>{f.name}</strong><span className="muted">{f.kind} · {f.path}:{f.range.line}</span>{f.resolution&&<span className="muted">{f.resolution.status}</span>}</button>)}
 {loading&&<small className="muted">Loading…</small>}{!loading&&generation&&!files.length&&!facts.length&&<p className="muted">No matching results.</p>}
 {more!==null&&<button disabled={loading} onClick={()=>load(more)}>More results</button>}</aside>
 <section className="repository-preview">{preview?<><div className="context-tools"><strong>{preview.path}</strong><button onClick={()=>open(preview.path)}>Reload file</button><button onClick={async()=>{try{await api.copyText(preview.text);setMessage("Preview copied");}catch(e){setMessage(formatError(e));}}}>Copy</button></div>
 {preview.changedSinceScan?<p className="muted">Current bytes differ from indexed snapshot. Rescan before using syntax references.</p>:info?.hash===preview.hash&&<div className="context-tools"><span>{info.language??"Unsupported language"} · {info.parseStatus}{info.syntaxErrors?" · syntax errors":""}</span><button onClick={()=>inFile("symbols")}>File symbols ({info.symbols})</button><button onClick={()=>inFile("imports")}>File imports ({info.imports})</button></div>}
 {selected&&<div className="syntax-evidence"><strong>{selected.kind} · {selected.name}</strong><p className="muted">Line {selected.range.line}, UTF-8 byte column {selected.range.byteColumn} · {selected.language} · {selected.parseStatus}{selected.syntaxErrors?" · recovered syntax":""}</p>
 {selected.resolution&&<><p>Module path: {selected.resolution.status}. {selected.resolution.reason||"Candidates from indexed paths only, not type resolution."}</p>{selected.resolution.partialInventory&&<p className="muted">Inventory incomplete.</p>}{selected.resolution.candidates?.map(path=><button className="note-row" key={path} onClick={()=>open(path)}>{path}</button>)}</>}
 </div>}
 <SourceLines preview={preview} range={selected?.range??null}/><div className="context-tools"><span>Byte {preview.offset.toLocaleString()} · {preview.size.toLocaleString()} bytes total</span>{preview.nextOffset!==null&&<button onClick={()=>open(preview.path,preview.nextOffset!,preview.hash)}>Next window</button>}</div></>:<p className="muted">Select a file, declaration or import. Source navigation verifies the indexed fingerprint before using a syntax range.</p>}</section></div></>}
 <p role="status">{message||status?.error}</p></div></div>
}
