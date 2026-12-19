import { useEffect, useId, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon.js";
import { Tooltip } from "./Tooltip.js";
import { nextOptionIndex } from "./interaction-model.js";

export type ButtonVariant = "primary" | "secondary" | "danger" | "outline" | "link";
export type ButtonSize = "small" | "medium" | "large";
type ButtonProps = Omit<ComponentPropsWithoutRef<"button">, "children" | "size"> & {
  children?: ReactNode; variant?: ButtonVariant; size?: ButtonSize; icon?: IconName;
  loading?: boolean; disabledReason?: string; presentation?: "standard"|"icon";
};

export function Button({ children, variant = "secondary", size = "medium", icon, presentation = "standard", loading = false, disabled = false, disabledReason, className = "", type = "button", title, onClick, ...props }: ButtonProps) {
  const id = useId();
  const reason = disabled && !loading && disabledReason;
  const unavailable = loading || props["aria-disabled"] === true || props["aria-disabled"] === "true";
  const caption=icon&&typeof children==="string"&&presentation==="standard"?children:undefined;
  const button = <button {...props} aria-label={props["aria-label"]??caption} type={type} title={title??caption??(presentation==="icon"?props["aria-label"]:undefined)} disabled={disabled} aria-disabled={unavailable || undefined}
    aria-busy={loading || undefined} data-variant={variant} data-size={size}
    className={`wb-button wb-button-with-icon ${presentation==="icon"?"wb-icon-button":""} ${className}`}
    onClick={event => { if (unavailable) { event.preventDefault(); event.stopPropagation(); return; } onClick?.(event); }}>
    {loading ? <Icon name="busy" busy /> : icon ? <Icon name={icon} /> : null}{caption?<span className="wb-button-caption">{caption}</span>:children}
  </button>;
  if (!reason) return button;
  return <Tooltip text={reason} className="wb-button-disabled-wrap" focusable descriptionId={id}>{button}</Tooltip>;
}

export function ButtonGroup({ children, label, joined = false, uniform = false, instanceId }: { children: ReactNode; label: string; joined?: boolean; uniform?: boolean; instanceId?:string }) {
  return <div data-composition-id={instanceId} className="wb-button-row" role="group" aria-label={label} data-joined={joined} data-uniform={uniform}>{children}</div>;
}

export function ToggleButton({ pressed, onToggle, ...props }: Omit<ButtonProps,"aria-pressed"|"onClick"|"onToggle"> & { pressed: boolean; onToggle: (pressed: boolean) => void }) {
  return <Button {...props} aria-pressed={pressed} onClick={() => onToggle(!pressed)} />;
}

type SplitOption = { id: string; label: string; icon: IconName; onSelect: () => void; disabled?: boolean };
export function SplitButton({ label, icon, onAction, options, disabled = false, variant = "primary", size = "medium", instanceId }: { instanceId?:string;
  label: string; icon?: IconName; onAction: () => void; options: readonly SplitOption[]; disabled?: boolean; variant?: ButtonVariant; size?: ButtonSize;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null),pendingFocus=useRef<"first"|"last"|null>(null);
  const id = useId();
  const expanded = open && !disabled && options.length > 0;
  function focusOptions(){return Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([aria-disabled="true"])')??[]);}
  useEffect(()=>{if(!expanded){pendingFocus.current=null;return;}const edge=pendingFocus.current;pendingFocus.current=null;if(edge){const nodes=focusOptions();(edge==="last"?nodes[nodes.length-1]:nodes[0])?.focus({preventScroll:true});}},[expanded]);
  useEffect(() => {
    if (!expanded) return;
    const outside = (event: PointerEvent) => { if (event.target && !root.current?.contains(event.target as Node)) setOpen(false); };
    const doc=root.current?.ownerDocument;doc?.addEventListener("pointerdown", outside);
    return () => doc?.removeEventListener("pointerdown", outside);
  }, [expanded]);
  return <div data-composition-id={instanceId} className="wb-split-button" ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if(event.nativeEvent.isComposing)return;
      if (event.key === "Escape" && expanded) { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();return; }
      if(!expanded&&event.target===trigger.current&&(event.key==="ArrowDown"||event.key==="ArrowUp")&&!disabled&&options.length){event.preventDefault();pendingFocus.current=event.key==="ArrowUp"?"last":"first";setOpen(true);return;}
      if(expanded&&["ArrowDown","ArrowUp","Home","End"].includes(event.key)){const nodes=focusOptions();if(!nodes.length)return;event.preventDefault();nodes[nextOptionIndex(nodes.length,nodes.indexOf(root.current?.ownerDocument.activeElement as HTMLButtonElement),event.key)]?.focus({preventScroll:true});}
    }}>
    <ButtonGroup label={label + " actions"} joined>
      <Button variant={variant} size={size} {...(icon ? {icon} : {})} disabled={disabled} onClick={() => { setOpen(false); onAction(); }}>{label}</Button>
      <button ref={trigger} type="button" className="wb-button wb-button-with-icon wb-split-options" data-variant={variant} data-size={size}
        aria-label={label + " options"} aria-expanded={expanded} aria-controls={id} disabled={disabled || options.length === 0} onClick={e => {if(!expanded&&e.detail===0)pendingFocus.current="first";setOpen(v => !v);}}>
        <Icon name="expand" />
      </button>
    </ButtonGroup>
    <div ref={menu} id={id} className={expanded ? "wb-panel-overflow-content wb-floating-surface wb-split-button-options" : undefined} hidden={!expanded} role="group" aria-label={label + " options"}>
      {options.map(option => <Button key={option.id} variant="secondary" icon={option.icon} disabled={option.disabled ?? false}
        onClick={() => { setOpen(false); trigger.current?.focus(); option.onSelect(); }}>{option.label}</Button>)}
    </div>
  </div>;
}
