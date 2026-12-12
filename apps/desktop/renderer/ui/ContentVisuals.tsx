import {useEffect,useId,useState} from "react";

type Series={id:string;label:string;values:(number|null)[]};
export type ChartPayload={
  data:{categories:string[];series:Series[]};
  configuration:{type:"pie"|"donut"|"bar"|"line"|"area"|"scatter";unit:string};
};

export function VectorImage({source,label}:{source:string;label:string}){
  return <LayoutImage source={source} label={label} diagram={false}/>;
}

export function MermaidImage({source,label}:{source:string;label:string}){
  return <LayoutImage source={source} label={label} diagram/>;
}

function LayoutImage({source,label,diagram}:{source:string;label:string;diagram:boolean}){
  const [result,setResult]=useState<ImageResult|null>(null);
  if(result?.source===source){
    return result.image?<img className="ar-content-visual" src={result.image} alt={label} decoding="async" draggable={false}/>:
      <p role="status">{diagram?"Diagram unavailable. Check the Mermaid source.":"Drawing unavailable. Check the SVG source."}</p>;
  }
  // Drop the layout frame and its engine as soon as the static image is ready.
  return <>
    <ImageRequest source={source} diagram={diagram} complete={setResult}/>
    <p role="status">{diagram?"Rendering diagram…":"Rendering drawing…"}</p>
  </>;
}

type ImageResult={source:string;image:string|null};
function ImageRequest({source,diagram,complete}:{source:string;diagram:boolean;complete:(result:ImageResult)=>void}){
  const [frame,setFrame]=useState<Window|null>(null);
  useEffect(()=>{
    const timeout=setTimeout(()=>complete({source,image:null}),10000);
    if(!frame)return()=>clearTimeout(timeout);
    const channel=new MessageChannel();
    channel.port1.onmessage=({data})=>{
      clearTimeout(timeout);
      channel.port1.close();
      const image=typeof data?.image==="string"&&data.image.startsWith("data:image/svg+xml;charset=utf-8,")?data.image:null;
      complete({source,image});
    };
    // A sandboxed frame has an opaque origin. The transferred port confines the reply.
    const request=setTimeout(()=>frame.postMessage(source,"*",[channel.port2]),diagram?120:0);
    return()=>{
      clearTimeout(request);
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
    };
  },[source,frame,diagram,complete]);
  return <iframe src={diagram?"./mermaid-layout.html":"./drawing-layout.html"} sandbox="allow-scripts" title={diagram?"Diagram layout":"Drawing layout"} aria-hidden="true" tabIndex={-1}
    className="ar-mermaid-layout" onLoad={event=>setFrame(event.currentTarget.contentWindow)}/>;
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
    if(!Number.isFinite(total))return <p role="status">Chart total is too large</p>;
    let angle=-Math.PI/2;
    return <figure className="ar-content-chart">
      <svg viewBox="0 0 240 240" className="ar-content-pie" role="img" aria-labelledby={title}>
        <title id={title}>{label}</title>
        {slices.map((value,i)=>{
          if(value===null||value<=0)return null;
          const start=angle;angle+=TAU*(value/total);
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
