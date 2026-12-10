// Semantic layout and native form variants of the recovered Workbench UI.
// No feature may render raw DOM or import private implementation modules.
import { type ReactNode, type ComponentPropsWithoutRef, type HTMLAttributes } from "react";
import { Button } from "./Buttons.js";
import { Icon } from "./Icon.js";

type RegionTag="div"|"section"|"aside"|"header"|"footer"|"main";
type TextTag="span"|"p"|"strong"|"small"|"b"|"code"|"pre"|"h1"|"h2"|"h3";
type StructuralProps=Omit<HTMLAttributes<HTMLElement>,"style"|"dangerouslySetInnerHTML">;
export function Layout({as:Tag="div",className="",children,...props}:StructuralProps&{as?:RegionTag;children?:ReactNode}){
 return <Tag {...props} className={"ar-layout "+className}>{children}</Tag>;
}
export function Text({as:Tag="span",className="",children,...props}:StructuralProps&{as?:TextTag;children?:ReactNode}){
 const semantic=Tag==="h1"?"wb-h1":Tag==="h2"?"wb-h2":Tag==="h3"?"wb-h3":Tag==="small"?"wb-caption":Tag==="pre"||Tag==="code"?"wb-code":"";
 return <Tag {...props} className={semantic+" "+className}>{children}</Tag>;
}
/** Read-only source/diagnostic viewport with a native keyboard scroll target.
 * Features choose a registered layout role, never inject focus/visual props. */
export function ScrollableContent({format="lines",label,className="",children,instanceId}:{instanceId?:string;format?:"lines"|"pre";label:string;className?:string;children:ReactNode}){
 const Tag=format==="pre"?"pre":"div";return <Tag data-composition-id={instanceId} role="region" aria-label={label} tabIndex={0} className={(Tag==="pre"?"wb-code":"ar-layout")+" ar-scrollable-content "+className}>{children}</Tag>;
}
export function Form(props:Omit<ComponentPropsWithoutRef<"form">,"style"|"dangerouslySetInnerHTML">){return <form {...props} className={"ar-form "+(props.className||"")}/>;}
export function FieldGroup(props:Omit<ComponentPropsWithoutRef<"fieldset">,"style"|"dangerouslySetInnerHTML">){return <fieldset {...props} className={"ar-field-group "+(props.className||"")}/>;}
export function FieldLabel({className="",children,...props}:Omit<ComponentPropsWithoutRef<"label">,"style"|"dangerouslySetInnerHTML">){
 const choice=/(?:^| )(arch-check|mcp-checkbox)(?: |$)/.test(className);
 const search=className==="search";
 return <label {...props} className={(choice?"wb-choice":search?"wb-search-control":"wb-field ar-field-label")+" "+className}>{children}</label>;
}
// Native controls are controlled by feature state. These variants retain browser
// form semantics, validation, date pickers and IME behavior and share wb-input.
export function FieldInput({className="",type="text",...props}:Omit<ComponentPropsWithoutRef<"input">,"style"|"dangerouslySetInnerHTML">){
 if(type==="checkbox"||type==="radio")return <span className="wb-choice-mark"><input {...props} type={type}/>{type==="checkbox"&&<Icon name="check"/>}</span>;
 return <input {...props} type={type} className={"wb-input ar-native-input "+className}/>;
}
export function FieldSelect({className="",children,...props}:Omit<ComponentPropsWithoutRef<"select">,"style"|"dangerouslySetInnerHTML">){return <select {...props} className={"wb-input ar-native-select "+className}>{children}</select>;}
export function FieldOption(props:ComponentPropsWithoutRef<"option">){return <option {...props}/>;}
export function RecordTitleInput({label,value,onChange,maxLength,placeholder,instanceId}:{instanceId?:string;label:string;value:string;onChange:(value:string)=>void;maxLength:number;placeholder?:string}){
 return <textarea data-composition-id={instanceId} className="wb-input ar-native-textarea record-title" aria-label={label} title={value} rows={1} value={value} maxLength={maxLength} placeholder={placeholder} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)e.preventDefault();}} onChange={e=>onChange(e.target.value.replace(/[\r\n]+/g," "))}/>;
}
export function FieldTextArea({className="",...props}:Omit<ComponentPropsWithoutRef<"textarea">,"style"|"dangerouslySetInnerHTML">){return <textarea {...props} className={"wb-input ar-native-textarea "+className}/>;}
export function Disclosure(props:Omit<ComponentPropsWithoutRef<"details">,"style"|"dangerouslySetInnerHTML">){return <details {...props} className="ar-disclosure"/>;}
export function DisclosureTitle(props:Omit<ComponentPropsWithoutRef<"summary">,"style"|"dangerouslySetInnerHTML">){return <summary {...props} className="wb-summary"/>;}
export function NavButton({active=false,children,...props}:Omit<ComponentPropsWithoutRef<"button">,"style"|"dangerouslySetInnerHTML">&{active?:boolean}){
 return <Button {...props} className="ar-nav-button wb-list-row" aria-current={active?"page":undefined} aria-pressed={active}>{children}</Button>;
}
export function ConnectionDot({className="",instanceId}:{instanceId?:string;className?:string}){return <span data-composition-id={instanceId} aria-hidden="true" className={"ar-connection-dot "+className}/>;}
// Editable grids differ from Workbench's read-only data table projection. Keep
// semantic table markup and cell editors in the shared library, not the feature.
export function EditableGrid(props:Omit<ComponentPropsWithoutRef<"table">,"style"|"dangerouslySetInnerHTML">){return <table {...props} className="ar-editable-grid register-table"/>;}
export function GridHead(props:ComponentPropsWithoutRef<"thead">){return <thead {...props}/>;}
export function GridBody(props:ComponentPropsWithoutRef<"tbody">){return <tbody {...props}/>;}
export function GridRow(props:ComponentPropsWithoutRef<"tr">){return <tr {...props}/>;}
export function GridHeader({columnWidth,...props}:ComponentPropsWithoutRef<"th">&{columnWidth?:number}){
 return <th {...props} style={columnWidth===undefined?props.style:{...props.style,width:columnWidth,minWidth:columnWidth}}/>;
}
export function GridCell(props:ComponentPropsWithoutRef<"td">){return <td {...props}/>;}
