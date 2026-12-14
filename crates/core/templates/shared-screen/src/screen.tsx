import type {ShellOverrides} from "../shared/shell/ui/SharedShell.js";
export const screenTitle="Section study";
export const screenTabs=[{id:"main",label:"Main",icon:"map" as const},{id:"details",label:"Details",icon:"library" as const}];
// Add a local override here, e.g. {tabHeight:48}. Delete the property to
// restore inheritance; the imported source remains untouched.
export const overrides:ShellOverrides={};
export function Screen({active}:{active:string}){
 return <section data-architect-id="screen-content" aria-label={screenTitle}><h2>{active==="details"?"Details":"Screen content"}</h2></section>;
}
