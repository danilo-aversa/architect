import { type ComponentPropsWithoutRef } from "react";
import { Icon, type IconName } from "./Icon.js";
import { StatusBadge, type StatusTone } from "./DataDisplay.js";

export type GraphNodeState={label:string;tone:StatusTone};
export type GraphNodePorts={input?:boolean;output?:boolean};
/** Selectable graph record. Port booleans indicate connection presence, not execution.
 * The caller owns coordinates, gestures, keyboard movement, topology and actual states. */
export function GraphNodeCard({label,kind,icon,state,ports,selected,uncertain=false,className="",...props}:Omit<ComponentPropsWithoutRef<"button">,"children"|"type"|"aria-pressed"|"title">&{
 label:string;kind:string;icon?:IconName;state?:GraphNodeState;ports?:GraphNodePorts;selected:boolean;uncertain?:boolean;
}){
 return <button {...props} type="button" className={"wb-graph-node "+className} aria-pressed={selected} data-uncertain={uncertain||undefined} data-has-state={!!state}>
   {ports?.input!==undefined&&<span className="wb-graph-port" data-side="in" data-connected={ports.input} aria-hidden="true"/>}
   <span className="wb-graph-node-header">{icon&&<span className="wb-graph-node-icon"><Icon name={icon}/></span>}<span className="wb-graph-node-kind" title={kind}>{kind}</span></span>
   <strong className="wb-graph-node-title" title={label}>{label}</strong>
   {state&&<span className="wb-graph-node-footer"><StatusBadge label={state.label} tone={state.tone}/></span>}
   {ports?.output!==undefined&&<span className="wb-graph-port" data-side="out" data-connected={ports.output} aria-hidden="true"/>}
 </button>;
}

/** Compact vector equivalent for fixed-coordinate relation maps, 48 units tall.
 * The caller owns geometry; full metadata remains in the accessible name and title. */
export function GraphNodeGlyph({x,y,width=144,label,detail,selected,onSelect,muted=false,uncertain=false,accessibleLabel}:{
 x:number;y:number;width?:number;label:string;detail:string;selected:boolean;onSelect:()=>void;muted?:boolean;uncertain?:boolean;accessibleLabel?:string;
}){
 const max=Math.max(4,Math.floor((width-26)/7));
 const short=(value:string)=>value.length>max?value.slice(0,max-1)+"…":value;
 return <g className="wb-graph-glyph" role="button" tabIndex={0} aria-label={accessibleLabel??label} aria-pressed={selected} data-muted={muted||undefined} data-uncertain={uncertain||undefined}
   transform={"translate("+x+" "+y+")"} onClick={onSelect} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();onSelect();}}}>
   <title>{label+" · "+detail}</title>
   <rect className="wb-graph-glyph-body" width={width} height={48} rx={8}/>
   <rect className="wb-graph-glyph-rail" x={0} y={7} width={3} height={34} rx={1.5}/>
   <circle className="wb-graph-glyph-mark" cx={width-10} cy={12} r={2.5}/>
   <text className="wb-graph-glyph-detail" x={12} y={16}>{short(detail)}</text>
   <text className="wb-graph-glyph-label" x={12} y={35}>{short(label)}</text>
 </g>;
}
