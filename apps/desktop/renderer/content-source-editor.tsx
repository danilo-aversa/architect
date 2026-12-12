import {useEffect,useRef,useState} from "react";
import {Button,FieldGroup,FieldInput,FieldLabel,FieldOption,FieldSelect,Layout,SourceEditor,Text} from "./ui/index.js";

type RuntimeKind="web-static"|"web-module";
export type BundleManifest={
  kind:RuntimeKind;entry:string;viewport?:"responsive"|"fixed";width?:number;height?:number;
  toolchain?:string;dependencies?:Record<string,string>;
};
type FilePin={path:string;hash:string;size:number;mime:string};
type DraftFile=Pick<FilePin,"path">&Partial<FilePin>&{text?:string;hex?:string};
type Operation={op:"put";path:string;text?:string;hex?:string;expectedHash?:string}|{op:"remove";path:string;expectedHash:string};
export type BundleDraft={manifest:BundleManifest;operations:Operation[]};
export type BundleRef=BundleManifest&{format:"architect-source-v1";rootHash:string};
export type SourcePage={manifest?:BundleManifest;items?:FilePin[];text?:string;nextOffset:number|null;hash?:string;size?:number};

const html=String.raw`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Calculator</title></head>
<body>
  <label>Units <input id="units" type="number" value="2"></label>
  <output id="result">20</output>
  <script type="module" src="./calculator.js"></script>
</body>
</html>`;
const js=String.raw`const units = document.querySelector("#units");
const result = document.querySelector("#result");
units.addEventListener("input", () => { result.value = String(Number(units.value) * 10); });`;
const react=String.raw`import React, { useState } from "react";
import { createRoot } from "react-dom/client";

function App() {
  const [count, setCount] = useState<number>(0);
  return <button onClick={() => setCount(count + 1)}>Count {count}</button>;
}
createRoot(document.getElementById("root")!).render(<App />);`;

export function createBundleDraft(kind:RuntimeKind="web-static"):BundleDraft{
  if(kind==="web-module")return {
    manifest:{kind,entry:"main.tsx",viewport:"responsive",dependencies:{react:"19.1.1","react-dom":"19.1.1"}},
    operations:[{op:"put",path:"main.tsx",text:react}],
  };
  return {manifest:{kind,entry:"index.html",viewport:"responsive"},operations:[
    {op:"put",path:"index.html",text:html},{op:"put",path:"calculator.js",text:js},
  ]};
}

function assembled(files:DraftFile[],edits:Operation[]):DraftFile[]{
  const map=new Map(files.map(file=>[file.path,file]));
  for(const operation of edits){
    if(operation.op==="remove")map.delete(operation.path);
    else map.set(operation.path,{...map.get(operation.path),path:operation.path,text:operation.text,hex:operation.hex});
  }
  return [...map.values()];
}

export function ContentSourceEditor({initial,read,onChange,onReady}:{initial:BundleRef|BundleDraft;
  read?:(input:Record<string,unknown>)=>Promise<SourcePage>;
  onChange:(value:BundleDraft)=>void;onReady:(ready:boolean)=>void}){
  const [manifest,setManifest]=useState<BundleManifest>("manifest" in initial?initial.manifest:initial);
  const [base,setBase]=useState<FilePin[]>([]),[files,setFiles]=useState<DraftFile[]>([]);
  const [selected,setSelected]=useState(""),[path,setPath]=useState("");
  const [content,setContent]=useState<{path:string;text:string}|null>(null);
  const [message,setMessage]=useState(""),[busy,setBusy]=useState(true);
  const [readError,setReadError]=useState("");
  const templates=useRef(new Map<RuntimeKind,{manifest:BundleManifest;files:DraftFile[];selected:string}>());
  useEffect(()=>{
    let active=true;
    async function initialize(){
      const original:FilePin[]=[];
      let observed:BundleManifest|undefined;
      if(read){
        let offset:number|null=0;
        while(active&&offset!==null){
          const page:SourcePage=await read({sourceOffset:offset,sourceLimit:80});
          original.push(...page.items??[]);observed??=page.manifest;offset=page.nextOffset;
        }
      }
      if(!active)return;
      const edits="operations" in initial?initial.operations:[];
      const assembledFiles=assembled(original,edits);
      const effective="manifest" in initial?initial.manifest:observed??initial;
      setManifest(effective);setBase(original);setFiles(assembledFiles);
      setSelected(effective.entry);setBusy(false);
    }
    void initialize().catch(error=>{if(active){setMessage(String(error));setBusy(false);}});
    return()=>{active=false;};
  },[]);
  useEffect(()=>{
    onReady(!busy&&files.some(file=>file.path===manifest.entry));
  },[busy,files,manifest.entry,onReady]);
  const file=files.find(file=>file.path===selected);
  const binary=!!file&&file.text===undefined&&(file.hex!==undefined||(file.mime&&!file.mime.startsWith("text/")&&
    file.mime!=="image/svg+xml"&&file.mime!=="application/json"));
  useEffect(()=>{
    let active=true;
    setContent(null);setReadError("");
    if(!read||!file?.hash||file.text!==undefined||binary)return;
    async function fetch(){
      let offset:number|null=0,text="";
      while(active&&offset!==null){
        const part:SourcePage=await read!({path:selected,sourceOffset:offset,encoding:"utf8",sourceLimit:65536});
        if(part.hash!==file?.hash||typeof part.text!=="string")throw Error("Source changed during read");
        if((part.size??0)>512*1024)throw Error("Select an app file of at most 512 KiB for the editor.");
        text+=part.text;offset=part.nextOffset;
      }
      if(active)setContent({path:selected,text});
    }
    void fetch().catch(error=>{if(active)setReadError(error instanceof Error?error.message:String(error));});
    return()=>{active=false;};
  },[selected,file?.hash,file?.text!==undefined,binary]);

  function update(nextManifest:BundleManifest,nextFiles:DraftFile[]){
    setManifest(nextManifest);setFiles(nextFiles);
    const operations:Operation[]=base.filter(original=>!nextFiles.some(file=>file.path===original.path))
      .map(original=>({op:"remove",path:original.path,expectedHash:original.hash}));
    for(const file of nextFiles){
      if(file.text===undefined&&file.hex===undefined)continue;
      operations.push({op:"put",path:file.path,expectedHash:file.hash,text:file.text,hex:file.hex});
    }
    onChange({manifest:nextManifest,operations});
  }
  function add(data:DraftFile){
    const value=data.path.trim();
    if(!value||value.split("/").some(part=>!part||part.endsWith(".")||part.endsWith(" "))||/[\\:*?"<>|#%]/.test(value)
      ||files.some(file=>file.path.toLowerCase()===value.toLowerCase())){setMessage("Enter a unique relative file path.");return;}
    setMessage("");setPath("");setSelected(value);
    update(manifest,[...files,{...data,path:value,hash:base.find(file=>file.path===value)?.hash}]);
  }
  async function importAsset(file:File|undefined){
    if(!file)return;
    if(file.size>384*1024){setMessage("Choose an asset of at most 384 KiB.");return;}
    setBusy(true);
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());
      const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,"0")).join("");
      add({path:path||file.name,hex});
    }finally{setBusy(false);}
  }
  function switchTemplate(kind:RuntimeKind){
    if(kind===manifest.kind)return;
    templates.current.set(manifest.kind,{manifest,files,selected});
    setPath("");setMessage("");
    const saved=templates.current.get(kind);
    if(saved){setSelected(saved.selected);update(saved.manifest,saved.files);return;}
    const template=createBundleDraft(kind);
    setSelected(template.manifest.entry);update(template.manifest,assembled([],template.operations));
  }
  function setText(text:string){
    update(manifest,files.map(file=>file.path===selected?{...file,text,hex:undefined}:file));
  }
  const visible=file?.text??(content?.path===selected?content.text:undefined);
  return <FieldGroup disabled={busy} className="record-editor">
    <Layout className="metadata record-properties">
    {!read&&<FieldLabel>Runtime template<FieldSelect value={manifest.kind} onChange={event=>switchTemplate(event.target.value as RuntimeKind)}>
      <FieldOption value="web-static">HTML / CSS / JavaScript</FieldOption><FieldOption value="web-module">React / TypeScript</FieldOption></FieldSelect></FieldLabel>}
    <FieldLabel>Entry file<FieldSelect value={manifest.entry} onChange={event=>update({...manifest,entry:event.target.value},files)}>
      <FieldOption value="">Select the entry file</FieldOption>{files.map(file=><FieldOption key={file.path} value={file.path}>{file.path}</FieldOption>)}
    </FieldSelect></FieldLabel>
    <FieldLabel>Source file<FieldSelect value={selected} onChange={event=>setSelected(event.target.value)}>
      <FieldOption value="">Select a file</FieldOption>{files.map(file=><FieldOption key={file.path} value={file.path}>{file.path}</FieldOption>)}
    </FieldSelect></FieldLabel>
    </Layout>
    {file&&<>{binary?<Text as="p">Binary asset</Text>:visible!==undefined
      ?<SourceEditor label={"Source for "+selected} language={selected.split(".").at(-1)??"text"} value={visible} onChange={setText}/>
      :readError?<Text as="p" role="alert">{readError}</Text>:<Text as="p" role="status">Loading source…</Text>}</>}
    <Layout className="context-tools">
      <FieldLabel>New relative file path<FieldInput value={path} onChange={event=>setPath(event.target.value)}/></FieldLabel>
      <Button icon="add" size="small" disabled={!path.trim()} onClick={()=>add({path,text:""})}>Add file</Button>
      <FieldLabel>Import asset<FieldInput type="file" onChange={event=>void importAsset(event.currentTarget.files?.[0]).catch(error=>setMessage(String(error)))}/></FieldLabel>
      {file&&<Button icon="close" size="small" onClick={()=>{setSelected("");update(manifest,files.filter(file=>file.path!==selected));}}>Remove file</Button>}
    </Layout>
    {message&&<Text as="p" role="alert">{message}</Text>}
  </FieldGroup>;
}
