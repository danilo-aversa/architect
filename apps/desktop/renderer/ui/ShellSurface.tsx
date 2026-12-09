import { type CSSProperties, type ReactNode } from "react";
import { resolveShellAppearance } from "./layout-model.js";
export type ShellTheme="light"|"dark";
export type ShellDensity="comfortable"|"compact";
export type ShellAccent="cyan"|"blue"|"violet"|"green";
export type ShellScale={heading:number;description:number;detail:number};
export type ShellAppearance={theme:ShellTheme;density:ShellDensity;accent:ShellAccent;scale:ShellScale};
/** Controlled appearance boundary. The Shell owner supplies actual settings and owns persistence. */
export function ShellSurface({appearance,fullLayout=false,children}:{appearance:ShellAppearance;fullLayout?:boolean;children:ReactNode}){
  const safe=resolveShellAppearance(appearance);
  const style={"--wb-heading-scale":safe.scale.heading,"--wb-description-scale":safe.scale.description,"--wb-detail-scale":safe.scale.detail} as CSSProperties;
  return <main className="wb-shell" data-wb-theme={safe.theme} data-wb-density={safe.density} data-wb-accent={safe.accent} data-wb-full-layout={fullLayout} style={style}><div className="wb-page">{children}</div></main>;
}
