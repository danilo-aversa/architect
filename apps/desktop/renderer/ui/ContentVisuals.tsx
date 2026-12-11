import {useEffect,useId,useState} from "react";

type Series={id:string;label:string;values:(number|null)[]};
export type ChartPayload={
  data:{categories:string[];series:Series[]};
  configuration:{type:"pie"|"donut"|"bar"|"line"|"area"|"scatter";unit:string};
};

const SVG="http://www.w3.org/2000/svg";
const shapes=new Set(["svg","g","defs","title","desc","path","rect","circle","ellipse","line","polyline","polygon",
  "text","tspan","linearGradient","radialGradient","stop","clipPath","mask","marker","pattern","symbol","use"]);
const linkAttr=new Set(["href","xlink:href","fill","stroke","filter","clip-path","mask","marker-start","marker-mid","marker-end"]);
function secureSvg(source:string,generated:boolean){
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

export function VectorImage({source,label,generated=false}:{source:string;label:string;generated?:boolean}){
  let uri:string;
  try{uri=secureSvg(source,generated);}
  catch{return <p role="status">Drawing unavailable. Check the SVG source.</p>;}
  return <img className="ar-content-visual" src={uri} alt={label} loading="lazy" decoding="async" draggable={false}/>;
}

let diagramFrame:Promise<Window>|undefined;
function diagramRenderer(){
  return diagramFrame??=new Promise<Window>((resolve,reject)=>{
    const frame=document.createElement("iframe");
    frame.src="./mermaid-frame.html";
    frame.title="Diagram renderer";
    frame.tabIndex=-1;
    frame.setAttribute("aria-hidden","true");
    frame.width="800";
    frame.height="600";
    frame.style.cssText="position:fixed;left:-10000px;top:0;border:0;pointer-events:none";
    frame.onload=()=>frame.contentWindow?resolve(frame.contentWindow):reject(Error("Diagram renderer unavailable"));
    frame.onerror=()=>{
      frame.remove();
      diagramFrame=undefined;
      reject(Error("Diagram renderer unavailable"));
    };
    document.body.append(frame);
  });
}

async function renderDiagram(id:string,source:string){
  const renderer=await diagramRenderer();
  return new Promise<string>((resolve,reject)=>{
    const {port1,port2}=new MessageChannel();
    const timer=window.setTimeout(()=>{
      port1.close();
      reject(Error("Diagram rendering timed out"));
    },30000);
    port1.onmessage=({data})=>{
      window.clearTimeout(timer);
      port1.close();
      if(typeof data?.svg==="string")resolve(data.svg);
      else reject(Error("Diagram source unavailable"));
    };
    const origin=window.location.protocol==="file:"?"*":window.location.origin;
    renderer.postMessage({id,source},origin,[port2]);
  });
}

export function MermaidImage({source,label}:{source:string;label:string}){
  const id=useId().replace(/[^a-zA-Z0-9_-]/g,"");
  const [svg,setSvg]=useState(""),[failed,setFailed]=useState(false);
  useEffect(()=>{
    let active=true;
    setSvg("");setFailed(false);
    const timer=setTimeout(()=>void (async()=>{
      try{
        const diagram=await renderDiagram("content-diagram-"+id,source);
        if(active)setSvg(diagram);
      }catch{if(active)setFailed(true);}
    })(),120);
    return()=>{active=false;clearTimeout(timer);};
  },[source,id]);
  if(failed)return <p role="status">Diagram unavailable. Check the Mermaid source.</p>;
  return svg?<VectorImage source={svg} label={label} generated/>:<p role="status">Rendering diagram…</p>;
}

const colors=["#2278bc","#bd5487","#278865","#c47e2d","#7961b5","#228495","#9b513b","#6d7965"];
const color=(index:number)=>colors[index%colors.length];
const TAU=Math.PI*2;
const point=(x:number,y:number,r:number,a:number)=>[x+r*Math.cos(a),y+r*Math.sin(a)].join(",");
function sector(start:number,end:number,donut:boolean){
  const span=Math.min(end-start,TAU-.00001);
  const a=start+span,large=span>Math.PI?1:0;
  const outerStart=point(120,120,105,start),outerEnd=point(120,120,105,a);
  const innerStart=point(120,120,58,start),innerEnd=point(120,120,58,a);
  const outerArc="M "+outerStart+" A 105 105 0 "+large+" 1 "+outerEnd;
  return donut?outerArc+" L "+innerEnd+" A 58 58 0 "+large+" 0 "+innerStart+" Z":outerArc+" L 120,120 Z";
}

export function PlottedChart({data,configuration,label}:{data:ChartPayload["data"];configuration:ChartPayload["configuration"];label:string}){
  const title=useId();
  const {categories,series}=data;
  const {type,unit}=configuration;
  const circular=type==="pie"||type==="donut";
  const values=series.flatMap(item=>item.values.filter((value):value is number=>value!==null));
  if(!values.length)return <p role="status">No chart values</p>;
  if(circular){
    const slices=series[0]?.values??[];
    const total=slices.reduce<number>((sum,value)=>sum+(value??0),0);
    if(!(total>0))return <p role="status">No positive chart values</p>;
    let angle=-Math.PI/2;
    return <figure className="ar-content-chart">
      <svg viewBox="0 0 240 240" className="ar-content-pie" role="img" aria-labelledby={title}>
        <title id={title}>{label}</title>
        {slices.map((value,i)=>{
          if(value===null||value<=0)return null;
          const start=angle;angle+=TAU*value/total;
          return <path key={i} d={sector(start,angle,type==="donut")} fill={color(i)}><title>{categories[i]} {value} {unit}</title></path>;
        })}
      </svg>
      <figcaption>{categories.map((category,i)=><span key={i}><svg viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2" fill={color(i)}/></svg>{category} {slices[i]??"—"} {unit}</span>)}</figcaption>
    </figure>;
  }
  const max=Math.max(0,...values)||1,min=Math.min(0,...values);
  const scaledMax=Math.max(Math.abs(min),Math.abs(max));
  const top=max/scaledMax,bottom=min/scaledMax;
  const y=(value:number)=>185-(value/scaledMax-bottom)/(top-bottom)*155;
  const stride=540/Math.max(1,categories.length);
  const x=(index:number)=>55+(index+.5)*stride;
  const groups=(values:Series["values"])=>{
    const segments:{x:number;y:number}[][]=[];
    let segment:{x:number;y:number}[]=[];
    for(const [index,value] of values.entries()){
      if(value===null){if(segment.length)segments.push(segment);segment=[];}
      else segment.push({x:x(index),y:y(value)});
    }
    if(segment.length)segments.push(segment);
    return segments;
  };
  return <figure className="ar-content-chart">
    <svg viewBox="0 0 620 230" role="img" aria-labelledby={title}>
      <title id={title}>{label}</title>
      {[min,0,max].filter((value,i,all)=>all.indexOf(value)===i).map(value=><g key={value}>
        <path d={"M 50 "+y(value)+" H 600"} stroke="currentColor" opacity=".3"/>
        <text x="46" y={y(value)+4} textAnchor="end" fill="currentColor" fontSize="10">{Number(value.toPrecision(3))}</text>
      </g>)}
      {categories.map((label,i)=>i%Math.ceil(categories.length/8)===0&&<text key={i} x={x(i)} y="212" fill="currentColor" fontSize="10" textAnchor="middle">{label.length>12?label.slice(0,11)+"…":label}<title>{label}</title></text>)}
      {series.map((item,k)=><g key={item.id}>
        {type==="bar"?item.values.map((value,i)=>{
          if(value===null)return null;
          const width=stride*.8/series.length;
          return <rect key={i} x={x(i)-stride*.4+k*width} y={Math.min(y(0),y(value))}
            width={width*.86} height={Math.abs(y(value)-y(0))} fill={color(k)}><title>{categories[i]} · {item.label} · {value} {unit}</title></rect>;
        }):groups(item.values).map((segment,i)=><g key={i}>
          {(type==="line"||type==="area")&&<polyline points={segment.map(p=>[p.x,p.y].join(",")).join(" ")} fill="none" stroke={color(k)} strokeWidth="2"/>}
          {type==="area"&&<polygon points={[[segment[0]!.x,y(0)],...segment.map(p=>[p.x,p.y]),[segment.at(-1)!.x,y(0)]].map(p=>p.join(",")).join(" ")}
            fill={color(k)} opacity=".22"/>}
          {segment.map(p=><circle key={p.x} cx={p.x} cy={p.y} r={type==="scatter"?3.5:2.5} fill={color(k)}/>)}
        </g>)}
      </g>)}
    </svg>
    <figcaption>{series.map((item,i)=><span key={item.id}><svg viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2" fill={color(i)}/></svg>{item.label} {unit}</span>)}</figcaption>
  </figure>;
}
