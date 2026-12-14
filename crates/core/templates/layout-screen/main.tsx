import {useState} from "react";
import {createRoot} from "react-dom/client";
import {MasterDetail} from "./shared/layout/ui/MasterDetail.js";
import "./styles/specimen.css";
const entries=["First record","Second record","Third record","Fourth record"];
function App(){
 const [selected,setSelected]=useState(entries[0]),[guides,setGuides]=useState(false);
 return <MasterDetail label="Section study" guides={guides}
 indexHeader={c=><><span className="demo-title">Index</span><div className="demo-actions"><button data-architect-id="demo.hide-index" onClick={c.showDetail} aria-label="Hide index">‹</button></div></>}
 index={c=><div className="demo-index">{entries.map(e=><button key={e} data-architect-id="demo.record" data-architect-instance={e} aria-pressed={e===selected} onClick={()=>{setSelected(e);if(c.compact)c.showDetail()}}>{e}</button>)}</div>}
 detailHeader={c=><>{!c.indexVisible&&<button data-architect-id="demo.show-index" onClick={c.showIndex} aria-label="Show index">›</button>}<span className="demo-title">{selected}</span><div className="demo-actions"><button data-architect-id="demo.guides" aria-pressed={guides} onClick={()=>setGuides(v=>!v)}>Guides</button></div></>}
 ><section data-architect-id="demo.content" className="demo-panel"><h2>{selected}</h2><p>Local content</p></section><section className="demo-panel"><h2>Details</h2></section></MasterDetail>;
}
createRoot(document.getElementById("root")!).render(<App/>);
