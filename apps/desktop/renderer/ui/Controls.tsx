import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Icon, IconButton } from "./Icon.js";
import { Button } from "./Buttons.js";
import { Tooltip } from "./Tooltip.js";
import { nextOptionIndex,isNumberValueInvalid,normalizeNumberStep } from "./interaction-model.js";

export function TextField({ label, value, onChange, help, error, disabled = false, fieldSize = "compact", inlineError = false, instanceId }: { instanceId?:string; label: string; value: string; onChange: (v: string) => void; help?: string; error?: string; disabled?: boolean; fieldSize?: "compact"|"regular"; inlineError?: boolean }) {
  const id = useId();
  const message=error||help;
  return <div className="wb-floating-field" data-composition-id={instanceId}>
    <div className="wb-floating-input" data-field-size={fieldSize} data-affordance={!!message}>
      <input id={id} className="wb-input" placeholder=" " value={value} disabled={disabled} aria-invalid={!!error} aria-describedby={message?id+"-description":undefined} onChange={e => onChange(e.target.value)} />
      <label htmlFor={id} className="wb-floating-label">{label}</label>
      {message&&<span className="wb-field-affordance" data-error={!!error}>
        <Tooltip text={message} focusable><span className="wb-button wb-icon-button" aria-label={message}><Icon name={error?"error":"help"} {...(error?{tone:"danger" as const}:{})}/></span></Tooltip>
      </span>}
      {message&&!(error&&inlineError)&&<span id={id+"-description"} className="wb-sr-only" role={error?"status":undefined}>{message}</span>}
    </div>
    {error&&inlineError&&<span id={id+"-description"} className="wb-field-error wb-field-error-inline" role="status">{error}</span>}
  </div>;
}

export function Checkbox({ label, checked, onChange, disabled = false, instanceId }: { instanceId?:string; label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <label className="wb-choice" data-composition-id={instanceId}><span className="wb-choice-mark"><input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /><Icon name="check" /></span><span className="wb-control-label">{label}</span></label>;
}
export function RadioGroup({ label, options, value, onChange, instanceId }: { instanceId?:string; label: string; options: readonly string[]; value: string; onChange: (v: string) => void }) {
  const name = useId();
  return <div data-composition-id={instanceId} role="radiogroup" aria-label={label} className="wb-toolbar">{options.map(option => <label className="wb-choice" key={option}><span className="wb-choice-mark"><input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} /></span>{option}</label>)}</div>;
}
export function Switch({ label, checked, onChange, instanceId }: { instanceId?:string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="wb-choice" data-composition-id={instanceId}><input className="wb-switch" type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} /><span className="wb-control-label">{label}</span></label>;
}
export function Slider({ label, value, min = 0, max = 100, onChange, instanceId }: { instanceId?:string; label: string; value: number; min?: number; max?: number; onChange: (v: number) => void }) {
  return <label className="wb-field" data-composition-id={instanceId}><span className="wb-control-label">{label}</span><input className="wb-slider" type="range" min={min} max={max} value={value} onChange={e => onChange(Number(e.target.value))} /></label>;
}

export type SelectOption = { value: string; label: string };
export function Dropdown({ label, options, value, onChange, searchable = false, compact = false, filterIcon = false, fieldSize = "compact", disabled = false, instanceId }: { instanceId?:string; label: string; options: readonly SelectOption[]; value: string; onChange: (v: string) => void; searchable?: boolean; compact?: boolean; filterIcon?: boolean; fieldSize?: "compact"|"regular"; disabled?: boolean }) {
  const [open,setOpen] = useState(false);
  const [query,setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const visible = options.filter(o => !searchable || o.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  function close(restore = false) { setOpen(false); setQuery(""); if(restore) trigger.current?.focus(); }
  useEffect(() => {
    if(disabled){setOpen(false);setQuery("");return;}
    if(!open) return;
    if(searchable) search.current?.focus(); else (root.current?.querySelector<HTMLButtonElement>('.wb-dropdown-options button[aria-pressed="true"]') ?? root.current?.querySelector<HTMLButtonElement>(".wb-dropdown-options button"))?.focus();
    const outside = (e: PointerEvent) => { if(e.target && !root.current?.contains(e.target as Node)) {setOpen(false);setQuery("");} };
    const doc=root.current?.ownerDocument;doc?.addEventListener("pointerdown",outside);
    return () => doc?.removeEventListener("pointerdown",outside);
  },[open,searchable,disabled]);
  const selected = options.find(o => o.value === value)?.label ?? "Select";
  return <div data-composition-id={instanceId} ref={root} className="wb-dropdown" data-field-size={fieldSize} data-compact={compact} onBlur={e => {if(e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();}} onKeyDown={e => {
    if(disabled||e.nativeEvent.isComposing)return;
    if(e.key === "Escape" && open){e.preventDefault();e.stopPropagation();close(true);return;}
    if(!open&&(e.key==="ArrowDown"||e.key==="ArrowUp")&&e.target===trigger.current){e.preventDefault();setOpen(true);return;}
    if(open&&searchable&&e.target===search.current&&e.key==="Enter"&&!e.nativeEvent.isComposing&&visible.length===1){e.preventDefault();onChange(visible[0]!.value);close(true);return;}
    if(!open||!["ArrowDown","ArrowUp","Home","End"].includes(e.key)||e.nativeEvent.isComposing)return;
    if(e.target===search.current&&(e.key==="Home"||e.key==="End"))return;
    const nodes=Array.from(root.current?.querySelectorAll<HTMLButtonElement>(".wb-dropdown-options button")??[]);if(!nodes.length)return;
    e.preventDefault();const index=nodes.indexOf(root.current?.ownerDocument.activeElement as HTMLButtonElement);
    const next=nextOptionIndex(nodes.length,index,e.key);nodes[next]?.focus();
  }}>
    <button ref={trigger} type="button" className="wb-input wb-dropdown-trigger" aria-label={label+": "+selected} aria-expanded={open&&!disabled} aria-controls={id} disabled={disabled} onClick={() => {if(!disabled)open ? close() : setOpen(true);}}>
      {filterIcon && <Icon name="filter" />}<span title={selected}>{selected}</span><Icon name="expand" />
    </button>
    <div id={id} hidden={!open||disabled} role="group" aria-label={label+" options"} className={open&&!disabled ? "wb-dropdown-popup wb-floating-surface" : undefined}>
      {searchable && <input ref={search} className="wb-input" aria-label={"Search "+label} placeholder="Search…" value={query} disabled={disabled} onChange={e => setQuery(e.target.value)} />}
      <div className="wb-dropdown-options">{visible.map(o => <Button key={o.value} variant="secondary" aria-pressed={o.value === value} disabled={disabled} onClick={() => {if(!disabled){onChange(o.value);close(true);}}}>{o.label}</Button>)}
      {!visible.length && <span className="wb-detail" role="status">No matches</span>}</div>
    </div>
  </div>;
}

export function SearchField({ label, value, onChange, filter, filters, onFilter, shortcut = false, instanceId }: { instanceId?:string; label: string; value: string; onChange: (v: string) => void; filter: string; filters: readonly SelectOption[]; onFilter: (v: string) => void; shortcut?: boolean }) {
  const input=useRef<HTMLInputElement>(null);
  const mac=typeof navigator!=="undefined"&&/Mac|iPhone|iPad/.test(navigator.platform);
  useEffect(()=>{
    if(!shortcut)return;
    function key(event:KeyboardEvent){
      const el=input.current;
      if(!el||!el.getClientRects().length||document.querySelector("dialog[open]")||event.defaultPrevented||event.repeat||event.isComposing||event.altKey||event.shiftKey||event.key.toLowerCase()!=="k"||!(mac?event.metaKey:event.ctrlKey))return;
      event.preventDefault();el.focus();el.select();
    }
    document.addEventListener("keydown",key);
    return()=>document.removeEventListener("keydown",key);
  },[shortcut,mac]);
  return <div data-composition-id={instanceId} className="wb-search-control" data-filter-active={filter!==filters[0]?.value}><Icon name="search" /><input ref={input} className="wb-input" aria-label={label} aria-keyshortcuts={shortcut?(mac?"Meta+K":"Control+K"):undefined} placeholder={label} value={value} onChange={e => onChange(e.target.value)} />
    {value?<IconButton name="close" label="Clear search" onClick={() => {onChange("");input.current?.focus();}} />:shortcut&&<kbd className="wb-search-shortcut" aria-hidden="true">{mac?"⌘ K":"Ctrl+K"}</kbd>}
    <Dropdown label="Filter" options={filters} value={filter} onChange={onFilter} compact filterIcon />
  </div>;
}
export function NumberField({ label, value, onChange, min, max, step = 1, instanceId }: { instanceId?:string; label: string; value: string; onChange: (v: string) => void; min: number; max: number; step?: number }) {
  const ref = useRef<HTMLInputElement>(null);
  function adjust(direction: number) {
    const input = ref.current;
    if(!input) return;
    if(direction > 0) input.stepUp(); else input.stepDown();
    onChange(input.value);
  }
  const n = value === "" ? NaN : Number(value);
  const safeStep=normalizeNumberStep(step);
  const invalid=isNumberValueInvalid(value,min,max,safeStep);
  const id = useId();
  return <div data-composition-id={instanceId}><div className="wb-number-control" data-invalid={invalid}><IconButton name="minus" label={"Decrease "+label} disabled={Number.isFinite(n) && n <= min} onClick={() => adjust(-1)} />
    <input ref={ref} className="wb-input wb-numeric" type="number" aria-label={label} aria-invalid={invalid} aria-describedby={invalid ? id : undefined} min={min} max={max} step={safeStep} value={value} onChange={e => onChange(e.target.value)} />
    <IconButton name="add" label={"Increase "+label} disabled={Number.isFinite(n) && n >= max} onClick={() => adjust(1)} />
  </div>{invalid && <span className="wb-field-error" id={id}><Icon name="error" tone="danger" />Enter a value between {min} and {max}{` in steps of ${safeStep}`}.</span>}</div>;
}
export function TextArea({ label, value, onChange, auto = false, disabled = false, instanceId }: { instanceId?:string; label: string; value: string; onChange: (v: string) => void; auto?: boolean; disabled?: boolean }) {
  const id = useId();
  return <div className="wb-field" data-composition-id={instanceId}><label htmlFor={id}>{label}</label><textarea id={id} className="wb-input wb-textarea" data-auto={auto} disabled={disabled} value={value} onChange={e => onChange(e.target.value)} /></div>;
}
export function ReadOnlyValue({ label, value, instanceId }: { instanceId?:string; label: string; value: string }) {
  const [copyState,setCopyState] = useState<{value:string;status:string}|null>(null);
  async function copy() {try {await navigator.clipboard.writeText(value);setCopyState({value,status:"Copied."});} catch {setCopyState({value,status:"Copy unavailable; select and copy the text manually."});}}
  return <div data-composition-id={instanceId}><span className="wb-detail">{label}</span><div className="wb-readonly"><span>{value}</span><IconButton name="copy" label={"Copy "+label} onClick={() => {void copy();}} /></div><span className="wb-caption" role="status">{copyState?.value===value?copyState.status:""}</span></div>;
}
export function SettingRow({ label, children, instanceId }: { instanceId?:string; label: string; children: ReactNode }) {
  return <div className="wb-setting-row" data-composition-id={instanceId}><span>{label}</span><div>{children}</div></div>;
}
