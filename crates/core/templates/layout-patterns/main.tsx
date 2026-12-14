import {useState} from "react";
import {createRoot} from "react-dom/client";
import {SpatialLayout,spatialContract as c} from "./ui/SpatialLayout.js";
import "./styles/specimen.css";
export function LayoutDemo(){
 const [guides,setGuides]=useState(false),[selection,setSelection]=useState(0);
 const panel=(name:string,index:number)=><section className="demo-panel" key={index}><h2>{name}</h2><button aria-pressed={selection===index} onClick={()=>setSelection(index)}>Select</button></section>;
 const pane=c.kind==="contextual-workspace"||c.kind==="canvas";
 return <SpatialLayout label={c.key} guides={guides} header={ctx=><><span className="demo-title">{c.key.slice(7).replaceAll("-"," ")}</span><div className="demo-actions">{pane&&<><button aria-pressed={ctx.secondaryVisible} onClick={ctx.toggleSecondary}>{c.kind==="canvas"?"Tools":"Inspector"}</button>{ctx.secondaryVisible&&<button onClick={ctx.expanded?ctx.showPrimary:ctx.toggleExpand}>{ctx.expanded?"Restore":"Expand"}</button>}</>}<button aria-pressed={guides} onClick={()=>setGuides(v=>!v)}>Guides</button></div></>} secondary={c.kind==="gallery"?undefined:<div className="demo-index">{panel(c.kind==="contextual-workspace"?"Inspector":c.kind==="canvas"?"Tools":"Secondary",99)}</div>}>
 {c.kind==="gallery"?Array.from({length:9},(_,i)=>panel("Design "+(i+1),i)):pane?<div className="demo-index">{panel("Main area",0)}</div>:<>{panel("Overview",0)}{panel("Current work",1)}</>}
 </SpatialLayout>;
}
createRoot(document.getElementById("root")!).render(<LayoutDemo/>);
