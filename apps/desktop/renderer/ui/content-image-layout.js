// The drawing frame uses this same sanitizer without loading the Mermaid engine.
const diagram=typeof mermaid!=="undefined";
const SVG="http://www.w3.org/2000/svg";
const shapes=new Set(["svg","g","defs","title","desc","path","rect","circle","ellipse","line","polyline","polygon",
  "text","tspan","linearGradient","radialGradient","stop","clipPath","mask","marker","pattern","symbol","use"]);
const linkAttr=new Set(["href","xlink:href","fill","stroke","filter","clip-path","mask","marker-start","marker-mid","marker-end"]);
function secureSvg(source,generated){
  if(/<!DOCTYPE|<!ENTITY/i.test(source))throw Error("SVG document declarations are unsupported.");
  const document=new DOMParser().parseFromString(source,"image/svg+xml");
  const root=document.documentElement;
  if(root.namespaceURI!==SVG||root.localName!=="svg"||document.querySelector("parsererror"))throw Error("Invalid SVG.");
  for(const node of [root,...Array.from(root.querySelectorAll("*"))]){
    const style=generated&&node.localName==="style";
    if(node.namespaceURI!==SVG||(!style&&!shapes.has(node.localName))){node.remove();continue;}
    if(style) node.textContent=(node.textContent??"").replace(/@import[^;]*;?/gi,"").replace(/url\((?!\s*['"]?#)[^)]*\)/gi,"none");
    for(const attr of Array.from(node.attributes)){
      const name=attr.name.toLowerCase(),value=attr.value.trim();
      const destination=name==="href"||name==="xlink:href";
      const safeFragment=/^#[\w:.-]+$/.test(value);
      const safeUrl=/^url\(\s*#[\w:.-]+\s*\)$/.test(value);
      if(name.startsWith("on")||name==="xml:base"||(name==="style"&&!generated)||
        (destination&&!safeFragment)||(linkAttr.has(name)&&/url\s*\(/i.test(value)&&!safeUrl)){
        node.removeAttributeNode(attr);
      }
    }
  }
  return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(root));
}

/* The embedding iframe grants scripts an opaque origin with no network access. */
if(diagram)mermaid.initialize({
  startOnLoad:false, securityLevel:"strict", htmlLabels:false, theme:"neutral",
  suppressErrorRendering:true, maxTextSize:12000, maxEdges:200,
});
addEventListener("message",async event=>{
  const [port]=event.ports;
  if(event.source!==parent||!port)return;
  try{
    let source=event.data;
    if(typeof source!=="string"||source.length>256*1024)throw Error("Unsupported image source");
    if(diagram){
      if(source.length>12000||/^\s*---\s*[\r\n]|%%\s*\{/i.test(source))throw Error("Unsupported diagram source");
      source=(await mermaid.render("content-diagram",source)).svg;
    }
    // Parse generated styles only inside the opaque layout frame. The parent
    // has a stricter style policy and receives an image, never an SVG document.
    port.postMessage({image:secureSvg(source,diagram)});
  }catch{
    port.postMessage({error:true});
  }finally{
    port.close();
  }
});
