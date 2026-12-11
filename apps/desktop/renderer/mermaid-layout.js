/* The embedding iframe grants scripts an opaque origin with no network access. */
mermaid.initialize({
  startOnLoad:false, securityLevel:"strict", htmlLabels:false, theme:"neutral",
  suppressErrorRendering:true, maxTextSize:12000, maxEdges:200,
});
addEventListener("message",async event=>{
  const [port]=event.ports;
  if(event.source!==parent||!port)return;
  try{
    const {id,source}=event.data??{};
    if(typeof id!=="string"||!/^content-diagram-[a-zA-Z0-9_-]+$/.test(id)||
      typeof source!=="string"||source.length>12000||/^\s*---\s*[\r\n]|%%\s*\{/i.test(source)){
      throw Error("Unsupported diagram source");
    }
    const {svg}=await mermaid.render(id,source);
    port.postMessage({imageUrl:svgImageUrl(svg,true)});
  }catch{
    port.postMessage({imageUrl:null});
  }finally{
    port.close();
  }
});
parent.postMessage("architect-diagram-ready","*");
