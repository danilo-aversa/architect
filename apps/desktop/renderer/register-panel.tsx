import React,{useEffect,useRef,useState} from "react";
type Scalar=string|number|boolean|null;
type Cell={value:Scalar;revision:string};
type Column={id:string;name:string;kind:string;options:string[]};
type Register={id:string;name:string;revision:string;columns:Column[]};
type Row={id:string;position:number;cells:Record<string,Cell>};
type Result={register:Register;items:Row[];totalRows:number;nextOffset:number|null};
const api=window.architect;
const kinds=["Text","Long text","Number","Date","Boolean","Select","Link"];
const blank:Cell={value:null,revision:"0"};
const display=(v:Scalar)=>v===null?"":String(v);
function CellEditor({row,col,cell,onSave}:{row:Row;col:Column;cell:Cell;onSave:(v:Scalar,revision:string)=>Promise<void>}){
 const [draft,setDraft]=useState(display(cell.value)),[base,setBase]=useState(cell),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{if(!dirty&&!busy){setDraft(display(cell.value));setBase(cell);setError("");}},[cell.revision,cell.value,dirty,busy]);
 const changed=cell.revision!==base.revision;
 async function save(clear=false){if(busy)return;let v:Scalar=clear?null:draft;
  if(!clear){if(col.kind==="Number"){if(draft.trim()===""){setError("Use Clear for null");return;}v=Number(draft);if(!Number.isFinite(v)){setError("Invalid number");return;}}
   if(col.kind==="Boolean"){if(draft!=="true"&&draft!=="false"){setError("Choose true or false");return;}v=draft==="true";}
  }
  setBusy(true);setError("");try{await onSave(v,base.revision);setDirty(false);}catch(e){setError(String(e));}finally{setBusy(false);}
 }
 function change(v:string){setDraft(v);setDirty(true);setError("");}
 const label=col.name+" row "+row.position;
 return <div className="register-cell" data-dirty={dirty?"true":"false"} data-saving={busy?"true":"false"}>
  {col.kind==="Boolean"||col.kind==="Select"?<select aria-label={label} value={draft} disabled={busy} onChange={e=>change(e.target.value)}><option value="" disabled>{base.value===null?"— null —":"Choose"}</option>{(col.kind==="Boolean"?["true","false"]:col.options).map(v=><option key={v}>{v}</option>)}</select>:col.kind==="Long text"?<textarea aria-label={label} value={draft} disabled={busy} onChange={e=>change(e.target.value)}/>:<input aria-label={label} type={col.kind==="Date"?"date":"text"} inputMode={col.kind==="Number"?"decimal":undefined} value={draft} disabled={busy} placeholder={base.value===null?"—":""} onChange={e=>change(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&dirty){e.preventDefault();void save();}}}/>}
  <div className="cell-actions">{dirty&&<button disabled={busy||changed} aria-label={"Save "+label} onClick={()=>save()}>Save</button>}{(base.value!==null||dirty)&&<button disabled={busy||changed} aria-label={"Clear "+label} onClick={()=>save(true)}>Clear</button>}{(dirty||changed)&&<button disabled={busy} onClick={()=>{setDraft(display(cell.value));setBase(cell);setDirty(false);setError("");}}>Reset</button>}</div>
  {changed&&dirty&&<small className="cell-error">Changed elsewhere; reset to latest.</small>}{error&&<small className="cell-error" role="alert">{error}</small>}
 </div>
}
export function RegisterPanel({projectId,onClose}:{projectId:string;onClose:()=>void}){
 const [tables,setTables]=useState<Register[]>([]),[tableMore,setTableMore]=useState<number|null>(null),[active,setActive]=useState<string|null>(null),[result,setResult]=useState<Result|null>(null);
 const [query,setQuery]=useState(""),[sort,setSort]=useState(""),[direction,setDirection]=useState("asc"),[offset,setOffset]=useState(0),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const [mode,setMode]=useState(""),[name,setName]=useState(""),[kind,setKind]=useState("Text"),[options,setOptions]=useState("");
 const [delimiter,setDelimiter]=useState("comma");
 const ticket=useRef(0);const writeLock=useRef(false);
 const [loading,setLoading]=useState(false),[previous,setPrevious]=useState<number[]>([]),[editorEpoch,setEditorEpoch]=useState(0);
 async function list(o=0){const r=await api.call<{items:Register[];nextOffset:number|null}>("register.list",{projectId,limit:40,offset:o});setTables(v=>o?[...v,...r.items]:r.items);setTableMore(r.nextOffset);}
 async function load(id=active,o=offset){if(!id){setLoading(false);return;}const n=++ticket.current;setLoading(true);try{const r=await api.call<Result>("register.query",{projectId,registerId:id,query,sortColumnId:sort,direction,limit:10,offset:o});if(n===ticket.current)setResult(r);}catch(e){if(n===ticket.current)setMessage(String(e));}finally{if(n===ticket.current)setLoading(false);}}
 useEffect(()=>{void list().catch(e=>setMessage(String(e)));},[projectId]);
 useEffect(()=>{setLoading(!!active);const timer=setTimeout(()=>void load(),120);return()=>{clearTimeout(timer);ticket.current++;};},[active,query,sort,direction,offset]);
 useEffect(()=>api.onRegisterChanged(change=>{if(change.projectId===projectId&&change.registerId===active){if(hasDraft()||hasPending()){setMessage("Register updated by AI. Draft preserved; refresh after saving or resetting.");}else{void load();setMessage("Register updated by AI");}}}),[projectId,active,query,sort,direction,offset]);
 function hasDraft(){return !!document.querySelector('.register-dialog [data-dirty="true"]');}
 function hasPending(){return !!document.querySelector('.register-dialog [data-saving="true"]');}
 function canLeave(){if(hasPending()||writeLock.current){setMessage("A save is in progress.");return false;}if(!hasDraft())return true;if(!confirm("Discard unsaved cell edits?"))return false;setEditorEpoch(v=>v+1);return true;}
 function resetPaging(){setOffset(0);setPrevious([]);}
 useEffect(()=>{const handler=(e:BeforeUnloadEvent)=>{if(hasDraft()||hasPending()||writeLock.current){e.preventDefault();e.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[]);
 function choose(id:string){if(writeLock.current||!canLeave())return;setResult(null);setMode("");setQuery("");setSort("");setDirection("asc");resetPaging();setActive(id);}
 function form(m:string){if(!canLeave())return;setMode(m);setName(m==="rename"?result?.register.name||"":"");setKind("Text");setOptions("");setMessage("");}
 async function mutate(){if(writeLock.current||!name.trim())return;writeLock.current=true;setBusy(true);setMessage("");try{
    let id=active;if(mode==="new"){id=crypto.randomUUID();await api.call("register.create",{projectId,registerId:id,name});}
    else if(result&&id){await api.call(mode==="rename"?"register.rename":"register.column.add",{projectId,registerId:id,revision:result.register.revision,name,...(mode==="column"?{columnId:crypto.randomUUID(),kind,options:kind==="Select"?options.split("\n").map(v=>v.trim()).filter(Boolean):[]}: {})});}
    setMode("");await list();if(id!==active&&id){setResult(null);setQuery("");setSort("");resetPaging();setActive(id);}else await load();setMessage("Register saved");
 }catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}}
 async function addRow(){if(!active||writeLock.current||!canLeave())return;writeLock.current=true;setBusy(true);try{const r=await api.call<Row>("register.row.add",{projectId,registerId:active,rowId:crypto.randomUUID()});setQuery("");setSort("");setDirection("asc");const target=r.position-1;setPrevious(target>0?[0]:[]);setOffset(target);if(!query&&!sort&&direction==="asc"&&target===offset)await load(active,target);setMessage("Row added");}catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}}
 async function save(row:Row,col:Column,v:Scalar,revision:string){if(!active)throw Error("Register not selected");const id=active;
    try{const updated=await api.call<Cell&{rowId:string;columnId:string}>("register.cell.set",{projectId,registerId:id,rowId:row.id,columnId:col.id,value:v,revision});
    setResult(prev=>prev?.register.id===id?{...prev,items:prev.items.map(r=>r.id===row.id?{...r,cells:{...r.cells,[col.id]:updated}}:r)}:prev);
    if(query||sort)setMessage("Cell saved. Refresh to reapply search or sort.");
    }catch(e){try{const current=await api.call<Cell>("register.cell.get",{projectId,registerId:id,rowId:row.id,columnId:col.id});setResult(prev=>prev?.register.id===id?{...prev,items:prev.items.map(r=>r.id===row.id?{...r,cells:{...r.cells,[col.id]:current}}:r)}:prev);}catch{}throw e;}
 }
 async function importCsv(){
    if(!canLeave())return;writeLock.current=true;setBusy(true);setMessage("");
    try{const r=await api.importRegister(projectId,delimiter);if(r?.imported){setResult(null);setMode("");setQuery("");setSort("");setDirection("asc");resetPaging();setActive(r.register.id);await list();setMessage("Imported "+r.rows+" rows as text");}}
    catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}
 }
 async function exportCsv(){if(!active||writeLock.current||hasPending())return;if(hasDraft()){setMessage("Save or reset cell drafts before exporting.");return;}writeLock.current=true;setBusy(true);setMessage("");
    try{const r=await api.exportRegister(projectId,active);if(r.exported)setMessage("Exported "+r.rows+" rows");}catch(e){setMessage(String(e));}finally{writeLock.current=false;setBusy(false);}
 }
 function csv(v:Scalar){let s=display(v);if(typeof v==="string"&&/^[\s]*[=+\-@]|^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
 async function copyPage(){if(!result)return;if(hasDraft()||hasPending()){setMessage("Save or reset cell drafts before copying.");return;}const c=result.register.columns;const output=[c.map(x=>csv(x.name)).join(","),...result.items.map(r=>c.map(x=>csv((r.cells[x.id]||blank).value)).join(","))].join("\r\n");try{if(new TextEncoder().encode(output).length>65536)throw Error("Page exceeds clipboard limit; use the project JSON export or filter rows");await api.copyText(output);setMessage("Current page CSV copied");}catch(e){setMessage(String(e));}}
 return <div className="overlay"><div className="dialog register-dialog" role="dialog" aria-modal="true" aria-label="Registers"><div className="dialog-head"><h2>Registers</h2><button aria-label="Close registers" disabled={busy} onClick={()=>{if(canLeave())onClose();}}>Close</button></div>
 <div className="register-layout"><aside className="register-list"><button className="primary" onClick={()=>form("new")} disabled={busy}>New register</button><label className="edit-label">Import delimiter<select aria-label="Import delimiter" value={delimiter} disabled={busy} onChange={e=>setDelimiter(e.target.value)}><option value="comma">Comma (CSV)</option><option value="semicolon">Semicolon (CSV)</option><option value="tab">Tab (TSV)</option></select></label><button disabled={busy} onClick={importCsv}>Import CSV / TSV</button>{tables.map(t=><button key={t.id} className={"note-row "+(t.id===active?"selected":"")} onClick={()=>choose(t.id)} disabled={busy}>{t.name}</button>)}{tableMore!==null&&<button onClick={()=>list(tableMore)}>More registers</button>}</aside>
 <section className="register-main">{result&&<><div className="context-tools"><h3>{result.register.name}</h3><button onClick={()=>form("rename")} disabled={busy}>Rename</button><button onClick={()=>form("column")} disabled={busy}>Add column</button><button className="primary" onClick={addRow} disabled={busy||!result.register.columns.length}>Add row</button><button onClick={()=>{if(canLeave())void load();}}>Refresh</button></div>
 <div className="context-tools"><input aria-label="Search rows" placeholder="Search rows" value={query} onChange={e=>{if(canLeave()){setQuery(e.target.value);resetPaging();}}}/><select aria-label="Sort column" value={sort} onChange={e=>{if(canLeave()){setSort(e.target.value);resetPaging();}}}><option value="">Row order</option>{result.register.columns.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select><select aria-label="Sort direction" value={direction} onChange={e=>{if(canLeave()){setDirection(e.target.value);resetPaging();}}}><option value="asc">Ascending</option><option value="desc">Descending</option></select><button onClick={copyPage}>Copy page CSV</button><button disabled={busy} onClick={exportCsv}>Export entire CSV</button></div>
 <fieldset disabled={busy||loading} className="register-fieldset"><div className="register-scroll"><table className="register-table"><thead><tr><th>#</th>{result.register.columns.map(c=><th key={c.id}>{c.name}<small>{c.kind}</small></th>)}</tr></thead><tbody>{result.items.map(r=><tr key={r.id}><th>{r.position}</th>{result.register.columns.map(c=><td key={c.id}><CellEditor key={editorEpoch} row={r} col={c} cell={r.cells[c.id]||blank} onSave={(v,rev)=>save(r,c,v,rev)}/></td>)}</tr>)}</tbody></table></div></fieldset>
 <div className="context-tools"><span>{result.totalRows} total rows · {result.items.length?offset+1:0}–{offset+result.items.length} in query</span><button disabled={loading||offset===0} onClick={()=>{if(canLeave()){setOffset(previous.at(-1)??Math.max(0,offset-10));setPrevious(v=>v.slice(0,-1));}}}>Previous</button><button disabled={loading||result.nextOffset===null} onClick={()=>{if(canLeave()){setPrevious(v=>[...v,offset]);setOffset(result.nextOffset!);}}}>Next</button></div></>}
 {!active&&!mode&&<p className="muted">Create a register or open an existing one.</p>}
 {mode&&<form className="register-form" onSubmit={e=>{e.preventDefault();void mutate();}}><h3>{mode==="new"?"New register":mode==="rename"?"Rename register":"Add column"}</h3><label className="edit-label">Name<input aria-label="Register or column name" value={name} onChange={e=>setName(e.target.value)} required/></label>{mode==="column"&&<><label className="edit-label">Type<select aria-label="Column type" value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(k=><option key={k}>{k}</option>)}</select></label>{kind==="Select"&&<label className="edit-label">Options (one per line)<textarea value={options} onChange={e=>setOptions(e.target.value)}/></label>}</>}<div className="context-tools"><button type="button" onClick={()=>setMode("")}>Cancel</button><button type="submit" className="primary" disabled={busy||!name.trim()}>Save register</button></div></form>}
 <p role="status">{message}</p></section></div></div></div>
}
