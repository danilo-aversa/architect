// Shared production shell. The same layout, route definitions and controls are
// used by the running application and by a declarative Studio instance.
import type {ReactNode} from "react";
import {Button} from "./Buttons.js";
import {Icon,type IconName} from "./Icon.js";
import {NavButton,Text} from "./Structure.js";
const groups=[{label:"Workspace",routes:[["knowledge","Knowledge","library"],["architecture","Architecture","architecture"],["ui-ux","UI/UX","lab"],["timeline","Chronology","clock"],["registers","Registers","office"],["archive","Archive","archive"]]},{label:"Development",routes:[["repository","Repository","studio"],["github","GitHub","github"],["collaboration","Work items","tasks"],["chat","Chat Coordinator","chat"],["context","AI context","ai"]]}] as const;
const footerRoutes=[["project-settings","Project settings","settings"],["export-project","Export project","copy"]] as const;
export type ArchitectRoute={active?:boolean;disabled?:boolean;run:()=>void};
export type ArchitectRoutes=Record<string,ArchitectRoute>;
export function ArchitectShell({projectName,expanded,onExpanded,hasProject,projectActions,projects,routes,children,status,overlay}:{projectName:string;expanded:boolean;onExpanded:(v:boolean)=>void;hasProject:boolean;projectActions?:ReactNode;projects?:ReactNode;routes:ArchitectRoutes;children:ReactNode;status?:ReactNode;overlay?:ReactNode}){
 function route([id,label,icon]:readonly [string,string,IconName]){const r=routes[id];return <NavButton key={id} aria-label={label} title={label} active={r?.active} disabled={!r||r.disabled} onClick={r?.run}><Icon name={icon}/><Text className="nav-item-label">{label}</Text></NavButton>;}
 return <div className="app">
 <header className="top"><div className="brand"><Icon name="workbench"/><Text as="b">Architect</Text></div><div className="top-title" title={projectName}>{projectName}</div></header>
 <div className="workspace"><aside className={"sidebar "+(expanded?"sidebar-expanded":"sidebar-compact")}><div className="nav-toggle"><Button presentation="icon" title={expanded?"Collapse sidebar":"Expand sidebar"} aria-label={expanded?"Collapse sidebar":"Expand sidebar"} aria-expanded={expanded} onClick={()=>onExpanded(!expanded)}><Icon name="menu"/></Button></div>
 <div className="project-section"><div className="section-heading">Projects{projectActions}</div><div className="project-list">{projects}</div></div>
 {hasProject&&<>{groups.map(group=><div className="nav-group" key={group.label}><div className="section-heading">{group.label}</div>{group.routes.map(route)}</div>)}<div className="nav-footer">{footerRoutes.map(route)}</div></>}
 </aside>{children}</div>
 <footer className="status">{status}</footer>{overlay}</div>;
}
export function architectRouteOptions(){return [...groups.flatMap(g=>[...g.routes]),...footerRoutes].map(([id,label])=>({id,label}));}
export function prototypeRoutes(active:string,onSelect:(id:string)=>void):ArchitectRoutes{
 return Object.fromEntries([...groups.flatMap(g=>[...g.routes]),...footerRoutes].map(([id])=>[id,{active:id===active,run:()=>onSelect(id)}]));
}
