import type {ShellOverrides} from "../ui/SharedShell.js";
export const screenTitle="Shell study";
export const screenTabs=[{id:"main",label:"Dashboard",icon:"map" as const},{id:"details",label:"Details",icon:"library" as const}];
// Add a local override here, e.g. {tabHeight:48}. Delete the property to
// restore inheritance; the imported source remains untouched.
export const overrides:ShellOverrides={};
export function Screen({active}:{active:string}){
 return <section data-architect-id="shell-demo-content" aria-label={screenTitle}><h2>{active==="details"?"Details":"Shell preview"}</h2></section>;
}
