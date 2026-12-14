// Shared production shell. The same layout, route definitions and controls are
// used by the running application and by a declarative Studio instance.
import type {ReactNode} from "react";
import {Button} from "./Buttons.js";
import {Icon,type IconName} from "./OutlineIcon.js";
import {NavButton,Text,Layout,ConnectionDot} from "./Structure.js";
import {ActionMenu,type NavAction} from "./Navigation.js";
import {OperationalPalette} from "./OperationalPalette.js";
import {WorkspaceDrawer,WorkspaceStatusControls,useWorkspaceExperience} from "./WorkspaceExperience.js";
const primaryRoutes=[["overview","Overview","map"],["knowledge","Knowledge","library"],["architecture","Architecture","architecture"],["ui-ux","Lab","lab"]] as const;
const groups=[{label:"Workspace",routes:[["knowledge","Knowledge","library"],["architecture","Architecture","architecture"],["ui-ux","Lab","lab"],["timeline","Chronology","clock"],["registers","Registers","office"],["archive","Archive","archive"]]},{label:"Development",routes:[["repository","Repository","studio"],["github","GitHub","github"],["collaboration","Tasks","tasks"],["chat","Coordinator","chat"],["context","AI context","ai"]]}] as const;
const primaryChildren:Readonly<Record<string,readonly string[]>>={
 overview:["timeline","collaboration","chat","context"],
 knowledge:["registers"],
 architecture:["repository","github"],
};
const footerRoutes=[["settings","Settings","settings"],["project-settings","Project settings","settings"],["export-project","Export project","copy"]] as const;
export type ArchitectRoute={active?:boolean;disabled?:boolean;run:()=>void};
export type ArchitectRoutes=Record<string,ArchitectRoute>;
export type ArchitectShellChrome={projects:readonly {id:string;name:string}[];selectedProjectId:string|null;moreProjects:boolean;busy:boolean;ready:boolean;backupBusy:boolean;error:string;message:string;mcpActive:boolean;remoteActive:boolean;darkTheme:boolean;windowExpanded?:boolean};
export type ArchitectShellAction=(id:string,value?:string|boolean)=>void;
export function ArchitectShell({instanceId,projectName,expanded,onExpanded,hasProject,projectActions,projects,routes,children,status,overlay,chrome,onChromeAction=()=>{}}:{instanceId?:string;projectName:string;expanded:boolean;onExpanded:(v:boolean)=>void;hasProject:boolean;projectActions?:ReactNode;projects?:ReactNode;routes:ArchitectRoutes;children:ReactNode;status?:ReactNode;overlay?:ReactNode;chrome?:ArchitectShellChrome;onChromeAction?:ArchitectShellAction}){
 const workspace=useWorkspaceExperience();
 // Imported shells are isolated from the host project's commands and connection state.
 const experience=instanceId&&!hasProject?null:workspace;
 let selector:ReactNode,windowControls:ReactNode;
 // All production chrome is owned here, including controls previously passed as JSX.
 if(chrome){
  const c=chrome,a=onChromeAction;
  const choices:NavAction[]=c.projects.map(p=>({id:p.id,label:p.name,icon:p.id===c.selectedProjectId?"check":"folder",run:()=>a("select-project",p.id)}));
  if(c.moreProjects)choices.push({id:"more-projects",label:"More projects",icon:"more",run:()=>a("more-projects")});
  if(c.ready)choices.push({id:"new-project",label:"New project",icon:"add",run:()=>a("new-project")},{id:"import-project",label:"Import portable project",icon:"folder",run:()=>a("import-project")});
  selector=<ActionMenu data-architect-id="project-selector" label="Select project" triggerLabel={c.selectedProjectId?projectName:"Select project"} actions={choices} disabled={c.busy||!choices.length}/>;
  windowControls=<Layout data-architect-id="window-controls" className="window-controls"><Button data-architect-id="window-minimize" presentation="icon" aria-label="Minimize window" title="Minimize" onClick={()=>a("minimize")}><Icon name="minus"/></Button>
   <Button data-architect-id="window-maximize" presentation="icon" aria-label="Maximize or restore window" title={c.windowExpanded?"Restore":"Maximize"} onClick={()=>a("maximize")}><Icon name={c.windowExpanded?"restore":"maximize"}/></Button>
   <Button data-architect-id="window-close" presentation="icon" aria-label="Close application" title="Close application" disabled={c.busy||c.backupBusy} onClick={()=>a("close")}><Icon name="close"/></Button>
  </Layout>;
  status=status??<><Text role="status">{c.error?<Text className="error">{c.error}</Text>:c.message||"Ready"}</Text>{c.error&&<Button variant="link" icon="close" onClick={()=>a("dismiss")}>Dismiss</Button>}{!c.ready&&<Button icon="refresh" onClick={()=>a("retry")}>Retry</Button>}
   <Layout className="footer-controls">{experience?<WorkspaceStatusControls/>:<>{c.mcpActive&&<Text className="connection online"><ConnectionDot/>Local MCP</Text>}{c.remoteActive&&<Text className="connection"><ConnectionDot className="grant-dot"/>Remote grant</Text>}<Text className={"connection "+(c.ready?"online":"")}><ConnectionDot/>{c.ready?"Online":"Disconnected"}</Text></>}</Layout>
  </>;
 }
 function route([id,label,icon]:readonly [string,string,IconName]){
  const r=routes[id];
  const active=r?.active||primaryChildren[id]?.some(child=>routes[child]?.active);
  return <NavButton data-architect-id="primary-navigation-item" data-architect-instance={id} key={id} aria-label={label} title={label} active={active} disabled={!r||r.disabled} onClick={r?.run}><Icon name={icon}/><Text className="nav-item-label">{label}</Text></NavButton>;}
 return <div className={"app"+(experience?" workspace-experience":"")} data-composition-id={instanceId}>
 <header data-architect-id="topbar" className="top"><div data-architect-id="brand" className="brand"><Icon name="workbench"/><Text as="b">Architect</Text></div>{selector??<div className="top-title" title={projectName}>{projectName}</div>}{experience&&<OperationalPalette projectId={instanceId?null:experience.projectId} ready={experience.ready&&!!chrome&&!chrome.busy} routes={routes} open={experience.open} navigate={experience.navigate}/>}{windowControls}</header>
 <div className="workspace"><aside data-architect-id="sidebar" className={"sidebar "+(expanded?"sidebar-expanded":"sidebar-compact")}><div className="nav-toggle"><Button data-architect-id="sidebar-toggle" presentation="icon" title={expanded?"Collapse sidebar":"Expand sidebar"} aria-label={expanded?"Collapse sidebar":"Expand sidebar"} aria-expanded={expanded} onClick={()=>onExpanded(!expanded)}><Icon name="menu"/></Button></div>
 {!chrome&&(projects||projectActions)&&<div className="project-section"><div className="section-heading">Projects{projectActions}</div><div className="project-list">{projects}</div></div>}
 <nav className="nav-group" aria-label="Primary navigation">{primaryRoutes.filter(([id])=>id==="overview"||hasProject).map(route)}</nav>
 {hasProject&&!chrome&&<div className="nav-footer"><ActionMenu label="Workspace tools" actions={[...groups.flatMap(g=>[...g.routes]),...footerRoutes].flatMap(([id,label,icon])=>primaryRoutes.some(([primary])=>primary===id)||!routes[id]||routes[id].disabled?[]:[{id,label,icon,run:routes[id].run}])}/></div>}
 {chrome&&<nav className="nav-footer" aria-label="Preferences">{route(["settings","Settings","settings"])}</nav>}
 </aside>{children}{experience&&<WorkspaceDrawer/>}</div>
 <footer data-architect-id="status-bar" className="status">{status}</footer>{overlay}</div>;
}
export function architectRouteOptions(){return [primaryRoutes[0],...groups.flatMap(g=>[...g.routes]),...footerRoutes].map(([id,label])=>({id,label}));}
export function prototypeRoutes(active:string,onSelect:(id:string)=>void):ArchitectRoutes{
 return Object.fromEntries([primaryRoutes[0],...groups.flatMap(g=>[...g.routes]),...footerRoutes].map(([id])=>[id,{active:id===active,run:()=>onSelect(id)}]));
}
