const SVG="http://www.w3.org/2000/svg";
const shapes=new Set(["svg","g","defs","title","desc","path","rect","circle","ellipse","line","polyline","polygon",
  "text","tspan","linearGradient","radialGradient","stop","clipPath","mask","marker","pattern","symbol","use"]);
const linkAttr=new Set(["href","xlink:href","fill","stroke","filter","clip-path","mask","marker-start","marker-mid","marker-end"]);
export function svgImageUrl(source:string,generated=false){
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
