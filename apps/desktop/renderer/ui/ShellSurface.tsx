import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { resolveShellAppearance } from "./layout-model.js";
export type ShellTheme="light"|"dark";
export type ShellDensity="comfortable"|"compact";
export type ShellAccent="cyan"|"blue"|"violet"|"green";
export type ShellScale={heading:number;description:number;detail:number};
export type ShellAppearance={theme:ShellTheme;density:ShellDensity;accent:ShellAccent;scale:ShellScale};
/** Controlled appearance boundary. The Shell owner supplies actual settings and owns persistence. */
export function ShellSurface({appearance,fullLayout=false,children}:{appearance:ShellAppearance;fullLayout?:boolean;children:ReactNode}){
  const safe=resolveShellAppearance(appearance);
  const surface=useRef<HTMLElement>(null);
  const previousTheme=useRef(safe.theme);
  useLayoutEffect(()=>{
    const shell=surface.current;
    if(!shell||previousTheme.current===safe.theme)return;
    previousTheme.current=safe.theme;
    shell.dataset.wbThemeSwitching="true";
    const view=shell.ownerDocument.defaultView;
    if(!view){delete shell.dataset.wbThemeSwitching;return;}
    let settled=0;
    const frame=view.requestAnimationFrame(()=>{
      settled=view.requestAnimationFrame(()=>{delete shell.dataset.wbThemeSwitching;});
    });
    return()=>{view.cancelAnimationFrame(frame);view.cancelAnimationFrame(settled);delete shell.dataset.wbThemeSwitching;};
  },[safe.theme]);
  const style={"--wb-heading-scale":safe.scale.heading,"--wb-description-scale":safe.scale.description,"--wb-detail-scale":safe.scale.detail} as CSSProperties;
  return <main ref={surface} className="wb-shell" data-wb-theme={safe.theme} data-wb-density={safe.density} data-wb-accent={safe.accent} data-wb-full-layout={fullLayout} style={style}><div className="wb-page">{children}</div></main>;
}
