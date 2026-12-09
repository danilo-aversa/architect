import {createContext,useContext,useLayoutEffect,useMemo,useRef,type ReactNode} from "react";
import {IconButton} from "./Icon.js";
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
export function WorkspacePage({title,onClose,canLeave,closeDisabled=false,closeLabel,children,className=""}:{title:string;onClose:()=>void;canLeave?:()=>boolean;closeDisabled?:boolean;closeLabel?:string;children:ReactNode;className?:string}){
 const navigation=useContext(WorkspaceContext);
 const leave=useRef<Leave>(()=>true);
 leave.current=()=>{if(closeDisabled||canLeave&&!canLeave())return false;onClose();return true;};
 const heading=useRef<HTMLHeadingElement>(null);
 useLayoutEffect(()=>{const release=navigation?.register(()=>leave.current());heading.current?.focus({preventScroll:true});return release;},[navigation]);
 return <section className={"ar-workspace-page "+className} aria-label={title}>
  <header className="ar-page-header"><h1 ref={heading} tabIndex={-1}>{title}</h1><IconButton name="close" label={closeLabel||"Close "+title} onClick={()=>leave.current()} disabled={closeDisabled}/></header>
  <div className="ar-page-body">{children}</div>
 </section>;
}
