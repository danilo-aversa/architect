import {useState,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {SharedShell} from "../shared/shell/ui/SharedShell.js";
import {prototypeRoutes} from "../shared/shell/ui/ArchitectShell.js";
import {screenTitle,screenTabs,overrides,Screen} from "./screen.js";

// Isolated fixture data. Screen modules, not the shared shell, own data/state.
const projects=[{id:"sample",name:"Example project"}];
function App(){
 const [active,setActive]=useState(screenTabs[0]?.id||"main"),[expanded,setExpanded]=useState(false),[route,setRoute]=useState("overview"),[message,setMessage]=useState("Ready");
 const media=matchMedia("(prefers-color-scheme: light)");
 const [theme,setTheme]=useState<"light"|"dark">(media.matches?"light":"dark");
 useEffect(()=>{const update=(e:MediaQueryListEvent)=>setTheme(e.matches?"light":"dark");media.addEventListener("change",update);return()=>media.removeEventListener("change",update)},[]);
 const chrome={projects,selectedProjectId:projects[0].id,moreProjects:false,busy:false,ready:true,backupBusy:false,error:"",message,mcpActive:false,remoteActive:false,darkTheme:theme==="dark"};
 return <SharedShell title={screenTitle} appearance={{theme,density:"comfortable",accent:"blue",scale:{heading:1,description:1,detail:1}}}
  projectName={projects[0].name} expanded={expanded} onExpanded={setExpanded} hasProject routes={prototypeRoutes(route,setRoute)}
  chrome={chrome} onChromeAction={id=>setMessage(id.replaceAll("-"," "))}
  tabs={{label:screenTitle,tabs:screenTabs,active,onSelect:setActive}} overrides={overrides}
  notices={[{id:"sample-notice",title:"Example notification"}]}><Screen active={active}/></SharedShell>;
}
createRoot(document.getElementById("root")!).render(<App/>);
