/* The embedding iframe grants scripts an opaque origin with no network access. */
mermaid.initialize({
  startOnLoad:false, securityLevel:"strict", htmlLabels:false, theme:"neutral",
  suppressErrorRendering:true, maxTextSize:12000, maxEdges:200,
});
addEventListener("message",async event=>{
  const [port]=event.ports;
  if(event.source!==parent||!port)return;
  try{
    const source=event.data;
    if(typeof source!=="string"||source.length>12000||/^\s*---\s*[\r\n]|%%\s*\{/i.test(source))throw Error("Unsupported diagram source");
    const result=await mermaid.render("content-diagram",source);
    port.postMessage({svg:result.svg});
  }catch{
    port.postMessage({error:true});
  }finally{
    port.close();
  }
});
