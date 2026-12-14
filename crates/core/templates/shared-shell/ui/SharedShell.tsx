// Published executable composition. Consumers own their tab data, routes,
// content, appearance state and explicit overrides, not this implementation.
import {useEffect,useId,useRef,useState,type CSSProperties,type ReactNode} from "react";
import {ArchitectShell} from "./ArchitectShell.js";
import {ShellSurface,type ShellAppearance} from "./ShellSurface.js";
import {BrowserTabs,type WorkspaceTabOptions} from "./Navigation.js";
import {Button} from "./Buttons.js";
import {Icon} from "./Icon.js";
import {Layout,Text,ConnectionDot} from "./Structure.js";

export type ShellNotice={id:string;title:string;detail?:string};
export type ShellOverrides={tabHeight?:number;hideNotifications?:boolean};
export type SharedShellProps=Omit<Parameters<typeof ArchitectShell>[0],"children"|"status"|"overlay">&{
 title:string;appearance:ShellAppearance;tabs?:WorkspaceTabOptions;tabActions?:ReactNode;
 statusActions?:ReactNode;notices?:readonly ShellNotice[];overrides?:ShellOverrides;children:ReactNode;
};
export function SharedShell({title,appearance,tabs,tabActions,statusActions,notices=[],overrides,children,...shell}:SharedShellProps){
 const panel=useId(),dialog=useRef<HTMLDialogElement>(null),[noticeOpen,setNoticeOpen]=useState(false);
 const hidden=overrides?.hideNotifications===true;
 useEffect(()=>{if(hidden&&dialog.current?.open)dialog.current.close()},[hidden]);
 const height=overrides?.tabHeight;
 const geometry=typeof height==="number"&&Number.isFinite(height)&&height>=28&&height<=64
  ?{"--shell-local-tab-height":height+"px"} as CSSProperties:undefined;
 const chrome=shell.chrome;
 const status=<>
  <Text role="status">{chrome?.error||chrome?.message||"Ready"}</Text>
  <Layout className="footer-controls">{chrome?.mcpActive&&<Text className="connection online"><ConnectionDot/>Local MCP</Text>}
   {chrome?.remoteActive&&<Text className="connection"><ConnectionDot className="grant-dot"/>Remote grant</Text>}
   <Text className={"connection "+(chrome?.ready===false?"":"online")}><ConnectionDot/>{chrome?.ready===false?"Disconnected":"Online"}</Text>
   {statusActions}
   {!hidden&&<Button data-architect-id="shell-notifications" presentation="icon" aria-label="Notifications" title={notices.length?notices.length+" notifications":"Notifications"} aria-expanded={noticeOpen} onClick={()=>{dialog.current?.showModal();setNoticeOpen(true)}}><Icon name="bell"/>{notices.length>0&&<span className="shared-shell-notice-count">{notices.length}</span>}</Button>}
  </Layout>
 </>;
 const overlay=<dialog ref={dialog} className="shared-shell-notifications" aria-label="Notifications" onClose={()=>setNoticeOpen(false)} onClick={e=>{if(e.target===e.currentTarget)e.currentTarget.close()}}>
  <header><h2>Notifications</h2><Button presentation="icon" aria-label="Close notifications" onClick={()=>dialog.current?.close()}><Icon name="close"/></Button></header>
  <div className="shared-shell-notice-body">{notices.length?notices.map(n=><article key={n.id}><strong>{n.title}</strong>{n.detail&&<p>{n.detail}</p>}</article>):<p>No notifications</p>}</div>
 </dialog>;
 return <ShellSurface fullLayout appearance={appearance}>
  <ArchitectShell {...shell} status={status} overlay={overlay}>
   <section className="ar-workspace-page shared-shell-workspace" aria-label={title} style={geometry}>
    <h1 className="shared-shell-sr-title">{title}</h1>
    {tabs&&<div className="shared-shell-tabs" data-architect-id="shell-tabs"><BrowserTabs {...tabs} panelId={panel}/>{tabActions&&<div className="shared-shell-tab-actions">{tabActions}</div>}</div>}
    <div className="ar-page-body shared-shell-content" id={tabs?panel:undefined} role={tabs?"tabpanel":undefined} aria-labelledby={tabs?panel+"-tab-"+tabs.active:undefined} tabIndex={tabs?0:undefined}>{children}</div>
   </section>
  </ArchitectShell>
 </ShellSurface>;
}
