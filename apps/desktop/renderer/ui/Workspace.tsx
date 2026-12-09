import {createContext,useContext,useLayoutEffect,useMemo,useRef,type ReactNode} from "react";
import {Icon,type IconName} from "./Icon.js";
import {Button} from "./Buttons.js";
import {EmptyState} from "./Surfaces.js";
type Leave=()=>boolean;
type Navigation={register:(leave:Leave)=>()=>void;request:()=>boolean};
const WorkspaceContext=createContext<Navigation|null>(null);
/** A single active full-height page. Navigation observes the same dirty/busy
 * guard as the page close action; no bypass of feature-specific save logic. */
export function WorkspaceNavigation({children}:{children:ReactNode}){
 const current=useRef<Leave|null>(null);
 const value=useMemo<Navigation>(()=>({
  register(leave){current.current=leave;return()=>{if(current.current===leave)current.current=null;}},
  request(){return current.current?.()??true;}
 }),[]);
 return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}
export function useWorkspaceNavigation(){const value=useContext(WorkspaceContext);if(!value)throw Error("Missing workspace navigation");return value.request;}
export function WorkspacePage({title,onClose,canLeave,closeDisabled=false,children,headerActions,className="",hidden=false,managed=true}:{title:string;headerActions?:ReactNode;onClose?:()=>void;canLeave?:()=>boolean;closeDisabled?:boolean;children:ReactNode;className?:string;hidden?:boolean;managed?:boolean}){
 const navigation=useContext(WorkspaceContext);
 const leave=useRef<Leave>(()=>true);
 leave.current=()=>{if(closeDisabled||canLeave&&!canLeave())return false;onClose?.();return true;};
 const heading=useRef<HTMLHeadingElement>(null);
 useLayoutEffect(()=>{if(!managed||hidden)return;const release=navigation?.register(()=>leave.current());heading.current?.focus({preventScroll:true});return release;},[navigation,managed,hidden]);
 return <section className={"ar-workspace-page "+className} aria-label={title} hidden={hidden}>
  <header className="ar-page-header"><h1 ref={heading} tabIndex={-1}>{title}</h1>{headerActions}</header>
  <div className="ar-page-body">{children}</div>
 </section>;
}

export function CollectionHeader({label,addLabel,onAdd,disabled=false,children}:{label:string;addLabel?:string;onAdd?:()=>void;disabled?:boolean;children?:ReactNode}){
 return <div className="ar-collection-header"><span className="ar-collection-label">{label}</span><div className="ar-collection-actions">{children}{onAdd&&<Button variant="primary" presentation="icon" aria-label={addLabel} title={addLabel} disabled={disabled} onClick={onAdd}><Icon name="add"/></Button>}</div></div>;
}
export function WorkspaceEmpty({icon,message}:{icon:IconName;message:string}){
 return <div className="ar-workspace-empty"><EmptyState icon={icon} message={message}/></div>;
}
export function Metrics({label,items}:{label:string;items:readonly {label:string;value:string|number}[]}){
 return <div className="ar-metrics" role="group" aria-label={label}>{items.map(item=><div className="ar-metric" key={item.label}><span>{item.label}</span><strong>{item.value}</strong></div>)}</div>;
}

/** Revision/status occupies the start, record actions the end, in every editor. */
export function RecordToolbar({label,children}:{label:ReactNode;children?:ReactNode}){
 return <div className="editor-toolbar ar-record-toolbar"><span className="eyebrow">{label}</span><div className="actions">{children}</div></div>;
}

/** Keep record actions outside the scrolling content, as in Knowledge. */
export function RecordBody({children}:{children:ReactNode}){return <div className="ar-record-body">{children}</div>;}
