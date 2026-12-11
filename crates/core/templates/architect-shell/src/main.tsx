import {useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {ArchitectShell,prototypeRoutes} from "../ui/ArchitectShell";
import {ShellSurface} from "../ui/ShellSurface";
import projects from "./projects.json";

function Shell(){
 const [project,setProject]=useState(localStorage.getItem("project")||projects[0].id);
 const [expanded,setExpanded]=useState(localStorage.getItem("expanded")==="true");
 const [route,setRoute]=useState(location.hash.slice(1)||"overview");
 const [message,setMessage]=useState("Ready");
 const [theme,setTheme]=useState<"light"|"dark">(localStorage.getItem("theme")==="light"?"light":"dark");
 useEffect(()=>{const update=()=>setRoute(location.hash.slice(1)||"overview");window.addEventListener("hashchange",update);return()=>window.removeEventListener("hashchange",update);},[]);
 const name=projects.find(p=>p.id===project)?.name??projects[0].name;
 const navigate=(id:string)=>{location.hash=id;};
 const chrome={projects,selectedProjectId:project,moreProjects:false,busy:false,ready:true,backupBusy:false,error:"",message,mcpActive:false,remoteActive:false,darkTheme:theme==="dark"};
 function act(id:string,value?:string|boolean){
  if(id==="select-project"&&typeof value==="string"){setProject(value);localStorage.setItem("project",value);return;}
  setMessage(id==="maximize"?"Window maximized":id==="minimize"?"Window minimized":id==="close"?"Close requested":id.replaceAll("-"," "));
 }
 return <ShellSurface fullLayout appearance={{theme,density:"comfortable",accent:"blue",scale:{heading:1,description:1,detail:1}}}>
  <ArchitectShell projectName={name} expanded={expanded} onExpanded={v=>{setExpanded(v);localStorage.setItem("expanded",String(v));}} hasProject chrome={chrome} routes={prototypeRoutes(route,navigate)} onChromeAction={act}>
   <section data-architect-id="workspace" className="ar-workspace-page" aria-label="Workspace"><header className="ar-page-header"><h1>{route==="ui-ux"?"Lab":route[0].toUpperCase()+route.slice(1)}</h1></header>
   <div className="ar-page-body">{route==="settings"&&<label>Light appearance <input type="checkbox" checked={theme==="light"} onChange={e=>{const next=e.target.checked?"light":"dark";setTheme(next);localStorage.setItem("theme",next);}}/></label>}</div></section>
  </ArchitectShell></ShellSurface>;
}
createRoot(document.getElementById("root")!).render(<Shell/>);
