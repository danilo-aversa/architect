import mermaid from "mermaid";

mermaid.initialize({
  startOnLoad:false,securityLevel:"strict",htmlLabels:false,theme:"neutral",
  suppressErrorRendering:true,maxTextSize:12000,maxEdges:200,
});

window.addEventListener("message",async event=>{
  const [reply]=event.ports;
  if(event.source!==window.parent||!reply)return;
  try{
    const {id,source}=event.data??{};
    // Only the diagram grammar comes from the author.
    if(typeof id!=="string"||!/^content-diagram-[a-zA-Z0-9_-]+$/.test(id)||
      typeof source!=="string"||source.length>12000||/^\s*---\s*[\r\n]|%%\s*\{/i.test(source)){
      throw Error("Unsupported diagram source");
    }
    const {svg}=await mermaid.render(id,source);
    reply.postMessage({svg});
  }catch{
    reply.postMessage({svg:null});
  }finally{
    reply.close();
  }
});
