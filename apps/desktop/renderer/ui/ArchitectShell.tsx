// Shared production shell. The same layout, route definitions and controls are
// used by the running application and by a declarative Studio instance.
import type {ReactNode} from "react";
import {Button} from "./Buttons.js";
import {Icon,type IconName} from "./Icon.js";
import {NavButton,Text,Layout,ConnectionDot} from "./Structure.js";
import {Switch} from "./Controls.js";
const groups=[{label:"Workspace",routes:[["knowledge","Knowledge","library"],["architecture","Architecture","architecture"],["ui-ux","UI/UX","lab"],["timeline","Chronology","clock"],["registers","Registers","office"],["archive","Archive","archive"]]},{label:"Development",routes:[["repository","Repository","studio"],["github","GitHub","github"],["collaboration","Work items","tasks"],["chat","Chat Coordinator","chat"],["context","AI context","ai"]]}] as const;
const footerRoutes=[["project-settings","Project settings","settings"],["export-project","Export project","copy"]] as const;
export type ArchitectRoute={active?:boolean;disabled?:boolean;run:()=>void};
export type ArchitectRoutes=Record<string,ArchitectRoute>;
export type ArchitectShellChrome={projects:readonly {id:string;name:string}[];selectedProjectId:string|null;moreProjects:boolean;busy:boolean;ready:boolean;backupBusy:boolean;error:string;message:string;mcpActive:boolean;remoteActive:boolean;darkTheme:boolean};
export type ArchitectShellAction=(id:string,value?:string|boolean)=>void;
export function ArchitectShell({instanceId,projectName,expanded,onExpanded,hasProject,projectActions,projects,routes,children,status,overlay,chrome,onChromeAction=()=>{}}:{instanceId?:string;projectName:string;expanded:boolean;onExpanded:(v:boolean)=>void;hasProject:boolean;projectActions?:ReactNode;projects?:ReactNode;routes:ArchitectRoutes;children:ReactNode;status?:ReactNode;overlay?:ReactNode;chrome?:ArchitectShellChrome;onChromeAction?:ArchitectShellAction}){
 // All production chrome is owned here, including controls previously passed as JSX.
 if(chrome){
  const c=chrome,a=onChromeAction;
  projectActions=<Button presentation="icon" aria-label="New project" title="New project" disabled={c.busy||!c.ready} onClick={()=>a("new-project")}><Icon name="add"/></Button>;
  projects=<><NavButton aria-label="Import portable project" title="Import portable project" disabled={c.busy||!c.ready} onClick={()=>a("import-project")}><Icon name="folder"/><Text className="nav-project-label">Import project</Text></NavButton>{c.projects.map(p=><NavButton key={p.id} active={p.id===c.selectedProjectId} aria-label={p.name} title={p.name} onClick={()=>a("select-project",p.id)} disabled={c.busy}><Icon name="folder"/><Text className="nav-project-label">{p.name}</Text></NavButton>)}{c.moreProjects&&<Button variant="link" onClick={()=>a("more-projects")}>More projects</Button>}</>;
  status=status??<><Text>{c.error?<Text className="error">{c.error}</Text>:c.message||"Ready"}</Text>{c.error&&<Button variant="link" onClick={()=>a("dismiss")}>Dismiss</Button>}{!c.ready&&<Button onClick={()=>a("retry")}>Retry</Button>}<Layout className="footer-controls">{c.mcpActive&&<Text className="connection online"><ConnectionDot/>Local MCP</Text>}{c.remoteActive&&<Text className="connection"><ConnectionDot className="grant-dot"/>Remote grant</Text>}<Text className={"connection "+(c.ready?"online":"")}><ConnectionDot/>{c.ready?"Online":"Disconnected"}</Text><Switch label="Dark theme" checked={c.darkTheme} onChange={v=>a("theme",v)}/><Button presentation="icon" title="Settings" aria-label="Settings" onClick={()=>a("settings")}><Icon name="settings"/></Button><Layout className="window-controls"><Button presentation="icon" aria-label="Minimize window" title="Minimize" onClick={()=>a("minimize")}><Icon name="minus"/></Button><Button presentation="icon" aria-label="Maximize or restore window" title="Maximize / restore" onClick={()=>a("maximize")}><Icon name="maximize"/></Button><Button presentation="icon" aria-label="Close application" title="Close application" disabled={c.busy||c.backupBusy} onClick={()=>a("close")}><Icon name="close"/></Button></Layout></Layout></>;
 }
 function route([id,label,icon]:readonly [string,string,IconName]){const r=routes[id];return <NavButton key={id} aria-label={label} title={label} active={r?.active} disabled={!r||r.disabled} onClick={r?.run}><Icon name={icon}/><Text className="nav-item-label">{label}</Text></NavButton>;}
 return <div className="app" data-composition-id={instanceId}>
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
