import React,{useState} from "react";
import {createRoot} from "react-dom/client";
// This is the external project's own library. No Architect UI imports.
export function ProjectPanel({title,children,id}){return <main data-external-node={id} className="project-panel"><h1>{title}</h1><div className="project-body">{children}</div></main>;}
export function ProjectCounter({label,initial,id}){const [count,setCount]=useState(initial);return <button data-external-node={id} onClick={()=>setCount(v=>v+1)} className="project-counter">{label}: {count}</button>;}
export function ProjectText({text,id}){return <p data-external-node={id} className="project-text">{text}</p>;}
export function ProjectComposition({composition}){
 const nodes=new Map(composition.nodes.map(n=>[n.id,n]));
 function render(id){const n=nodes.get(id),p=n.props;switch(n.componentKey){
  case "sample.project.panel":return <ProjectPanel key={id} id={id} title={p.title}>{n.slots.body.map(render)}</ProjectPanel>;
  case "sample.project.counter":return <ProjectCounter key={id} id={id} label={p.label} initial={p.initial}/>;
  case "sample.project.text":return <ProjectText key={id} id={id} text={p.text}/>;
  default:throw Error("Unregistered project component");
 }}
 return render(composition.rootId);
}
let root;
export function mount(composition,scenario){document.documentElement.dataset.theme=scenario.theme;root??=createRoot(document.getElementById("root"));root.render(<ProjectComposition composition={composition}/>);}
window.externalProject={mount};
