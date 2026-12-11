import {useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import {FieldCard} from "./FieldCard";
import notes from "./notes.json";
function Notebook(){
 const [route,setRoute]=useState(location.hash.slice(1));
 const [saved,setSaved]=useState<string[]>(JSON.parse(localStorage.getItem("saved")||"[]"));
 useEffect(()=>{const navigate=()=>setRoute(location.hash.slice(1));addEventListener("hashchange",navigate);return()=>removeEventListener("hashchange",navigate);},[]);
 const note=notes.find(n=>n.id===route);
 return <main><header><img src="./compass.svg" alt=""/><a href="#">Field Notes</a></header>
 {note?<article key={note.id}><small>{note.area}</small><h1>{note.title}</h1><p>{note.body}</p><button data-architect-id="save-note" onClick={()=>{const next=saved.includes(note.id)?saved.filter(id=>id!==note.id):[...saved,note.id];setSaved(next);localStorage.setItem("saved",JSON.stringify(next));}}>{saved.includes(note.id)?"Remove bookmark":"Bookmark"}</button></article>:<section><h1>Survey notebook</h1>{notes.map(n=><FieldCard key={n.id} note={n} saved={saved.includes(n.id)}/>)}</section>}
 </main>;
}
createRoot(document.getElementById("root")!).render(<Notebook/>);