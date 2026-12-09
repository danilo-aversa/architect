export type PanelMode="dock"|"overlay";
export type SectionLayout={collapsed:boolean;width:number;inspector:boolean;inspectorWidth:number;bottom:boolean;inspectorMode:PanelMode;bottomMode:PanelMode};
export const defaultSectionLayout=():SectionLayout=>({collapsed:false,width:160,inspector:false,inspectorWidth:320,bottom:false,inspectorMode:"dock",bottomMode:"dock"});
export type LayoutPreset={name:string;layout:SectionLayout};
export const builtInLayouts:readonly LayoutPreset[]=[
  {name:"Default",layout:defaultSectionLayout()},
  {name:"Review",layout:{...defaultSectionLayout(),inspector:true}},
  {name:"Diagnostics",layout:{...defaultSectionLayout(),bottom:true}},
  {name:"Compact",layout:{...defaultSectionLayout(),collapsed:true,inspectorMode:"overlay",bottomMode:"overlay"}}
];
// Internal shared geometry normalization; the public layout contract remains unchanged.
export const normalizeSidebarWidth=(n:number)=>Math.min(320,Math.max(120,Number.isFinite(n)?Math.round(n):160));
export function resolveLayout(layout:SectionLayout,available:number,focus:boolean){
  const narrow=available>0&&available<800,small=available>0&&available<520;
  const sidebarCollapsed=focus||narrow||layout.collapsed;
  const sidebarWidth=sidebarCollapsed?64:normalizeSidebarWidth(layout.width);
  // Leave 320px for the work surface plus two 12px grips. Do not persist
  // a viewport-dependent clamp or replace the user's preferred dock width.
  const dockBudget=available>0?Math.floor(available-sidebarWidth-24-320):480;
  const inspectorOverlay=layout.inspectorMode==="overlay"||narrow||dockBudget<240;
  const inspectorMax=inspectorOverlay?480:Math.min(480,dockBudget);
  const inspectorWidth=clampInspector(layout.inspectorWidth,inspectorMax);
  return {sidebarCollapsed,inspectorVisible:!focus&&layout.inspector&&(!narrow||layout.inspectorMode==="overlay"),bottomVisible:!focus&&layout.bottom&&(!small||layout.bottomMode==="overlay"),inspectorOverlay,bottomOverlay:layout.bottomMode==="overlay"||small,inspectorWidth,inspectorMax};
}
export const clampInspector=(n:number,max=480)=>Math.min(Math.max(240,Math.min(480,Number.isFinite(max)?Math.floor(max):480)),Math.max(240,Number.isFinite(n)?Math.round(n):320));

// Presentation fallback only: do not infer owner settings, write preferences or change authority.
export function resolveShellAppearance(input:unknown){
  const value=input!==null&&typeof input==="object"?input as Record<string,unknown>:{};
  const scale=value.scale!==null&&typeof value.scale==="object"?value.scale as Record<string,unknown>:{};
  const clamp=(n:unknown)=>typeof n==="number"&&Number.isFinite(n)?Math.min(1.5,Math.max(.8,n)):1;
  const theme:"light"|"dark"=value.theme==="dark"?"dark":"light";
  const density:"comfortable"|"compact"=value.density==="compact"?"compact":"comfortable";
  const accent:"cyan"|"blue"|"violet"|"green"=value.accent==="blue"||value.accent==="violet"||value.accent==="green"?value.accent:"cyan";
  return {theme,density,accent,scale:{heading:clamp(scale.heading),description:clamp(scale.description),detail:clamp(scale.detail)}};
}
