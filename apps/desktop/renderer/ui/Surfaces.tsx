import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent } from "react";
import { Icon, type IconName } from "./Icon.js";

type PanelProps = { instanceId?:string; title: string; children: ReactNode; collapsible?: boolean; defaultOpen?: boolean; actions?: ReactNode; moreActions?: ReactNode };
export function Panel({ title, children, collapsible = false, defaultOpen = true, actions, moreActions, instanceId }: PanelProps) {
  const [open, setOpen] = useState(defaultOpen),[menuOpen,setMenuOpen]=useState(false);
  const menuRef=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{if(!menuOpen)return;const outside=(e:globalThis.PointerEvent)=>{const menu=menuRef.current;if(menu&&e.target instanceof Node&&!menu.contains(e.target))menu.open=false;};document.addEventListener("pointerdown",outside);return()=>document.removeEventListener("pointerdown",outside);},[menuOpen]);
  const id = useId();
  const expanded = !collapsible || open;
  return <section data-composition-id={instanceId} className="wb-panel wb-panel-framed" aria-labelledby={id + "-title"}>
    <header className="wb-panel-header">
      <h3 className="wb-panel-title wb-section-heading" id={id + "-title"}>
        {collapsible ? <button type="button" className="wb-panel-toggle" aria-expanded={expanded} aria-controls={id + "-body"} onClick={() => setOpen(v => !v)}>
          <Icon name="expand" /><span className="wb-panel-title-text">{title}</span>
        </button> : <span className="wb-panel-title-static"><span className="wb-panel-title-text">{title}</span></span>}
      </h3>
      {(actions || moreActions) && <div className="wb-panel-actions">
        {actions}
        {moreActions && <details ref={menuRef} className="wb-panel-overflow" onToggle={e=>setMenuOpen(e.currentTarget.open)} onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;}} onKeyDown={event => {
          if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); }
        }}>
          <summary className="wb-button wb-button-with-icon" aria-label={"More actions for " + title}><Icon name="expand" />More</summary>
          <div className="wb-panel-overflow-content wb-floating-surface" onClick={event => {
            if (event.target instanceof Element && event.target.closest('button:not(:disabled):not([aria-disabled="true"])')) {
              const menu = event.currentTarget.closest("details");
              if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
            }
          }}>{moreActions}</div>
        </details>}
      </div>}
    </header>
    <div id={id + "-body"} className="wb-panel-body" hidden={!expanded}>{children}</div>
  </section>;
}

export function SelectableCard({ selected, onSelect, title, children, instanceId, onVisible }: { instanceId?:string; selected: boolean; onSelect: () => void; title: string; children?: ReactNode; onVisible?:()=>void }) {
  const button=useRef<HTMLButtonElement>(null),notify=useRef(onVisible);
  notify.current=onVisible;
  const observe=!!onVisible;
  useEffect(()=>{
    if(!observe||!button.current)return;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      notify.current?.();
    });
    observer.observe(button.current);
    return()=>observer.disconnect();
  },[observe]);
  return <button ref={button} data-composition-id={instanceId} type="button" className="wb-card wb-card-selectable" aria-pressed={selected} onClick={onSelect}>
    <span className="wb-h3" style={{ display: "block" }}>{title}</span>
    {children && <span className="wb-detail">{children}</span>}
  </button>;
}

export function EmptyState({ icon = "folder", message, description, action, instanceId }: { instanceId?:string; icon?: IconName; message: string; description?: string; action?: ReactNode }) {
  return <div className="wb-empty-state" data-composition-id={instanceId}><Icon name={icon} size="navigation" /><strong>{message}</strong>
    {description && <p className="wb-description">{description}</p>}{action}
  </div>;
}

const clamp = (value: number) => Math.min(75, Math.max(25, value));
export function SplitPane({ first, second, resizable = false, label = "Resize panels", initialPercent = 50, firstSide, secondSide, instanceId }: { instanceId?:string; first: ReactNode; second: ReactNode; resizable?: boolean; label?: string; initialPercent?: number; firstSide?: "left"|"right"; secondSide?: "left"|"right" }) {
  const [percent, setPercent] = useState(()=>clamp(Number.isFinite(initialPercent)?initialPercent:50));
  const [dragging, setDragging] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const firstId = useId();
  function move(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== event.pointerId || !container.current) return;
    const rect = container.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const offset = getComputedStyle(container.current).direction === "rtl" ? rect.right - event.clientX : event.clientX - rect.left;
    setPercent(clamp(Math.round(offset / rect.width * 100)));
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    if (pointer.current !== event.pointerId) return;
    pointer.current = null; setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  return <div data-composition-id={instanceId} className="wb-split" ref={container} data-resizable={resizable} style={{ "--wb-split-ratio": percent / 100 } as CSSProperties}>
    <div id={firstId} data-panel-side={firstSide}>{first}</div>
    {resizable && <div role="separator" className="wb-split-separator" tabIndex={0} aria-label={label} aria-orientation="vertical" aria-controls={firstId} aria-valuemin={25} aria-valuemax={75} aria-valuenow={percent} data-dragging={dragging}
      onPointerDown={event => { if (event.button !== 0 || pointer.current !== null) return; pointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.focus(); setDragging(true); move(event); }}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onKeyDown={event => {
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); const delta = (event.key === "ArrowRight" ? 5 : -5) * (rtl ? -1 : 1); setPercent(v => clamp(v + delta)); }
        if (event.key === "Home" || event.key === "End") { event.preventDefault(); setPercent(event.key === "Home" ? 25 : 75); }
      }} />}
    <div data-panel-side={secondSide}>{second}</div>
  </div>;
}

export function ScrollRegion({ label, children, maxHeight = "12rem", instanceId }: { instanceId?:string; label: string; children: ReactNode; maxHeight?: string }) {
  const [scrolling, setScrolling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <div data-composition-id={instanceId} className="wb-scroll-region" role="region" aria-label={label} tabIndex={0} style={{ maxBlockSize: maxHeight }} data-scrolling={scrolling}
    onScroll={() => { setScrolling(true); clearTimeout(timer.current); timer.current = setTimeout(() => setScrolling(false), 600); }}>{children}</div>;
}
