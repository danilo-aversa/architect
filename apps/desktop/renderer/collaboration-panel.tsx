import {type WorkspaceTabOptions,WorkspacePage} from "./ui/index.js";
import {useState} from "react";
import {TaskPanel} from "./task-panel.js";
import {CoordinatorPanel} from "./coordinator-panel.js";
type GithubTarget={kind:"issues"|"commits";key:string;repositoryId:string;externalId:string};
export function CollaborationPanel({onOpenPlan,projectId,ready,onClose,initialWorkId,initialSlotId,initialWorkStatus,initialChatAvailability,initialNewWork=false,initialTab="work",tabs,onOpenArchitecture,onOpenGithub,onOpenChat,onOpenWork}:{onOpenPlan:(id:string)=>void;projectId:string;ready:boolean;onClose:()=>void;initialWorkId?:string;initialSlotId?:string;initialWorkStatus?:string;initialChatAvailability?:string;initialNewWork?:boolean;initialTab?:"work"|"chat";tabs:WorkspaceTabOptions;onOpenArchitecture:(id:string,archived:boolean)=>void;onOpenGithub:(target?:GithubTarget,workId?:string)=>void;onOpenChat:(id:string)=>void;onOpenWork:(id:string)=>void}){
 const[dirty,setDirty]=useState(false),[saving,setSaving]=useState(false);
 const allow=()=>!saving&&(!dirty||confirm("Discard unsaved changes?"));
 return <WorkspacePage data-architect-id="collaboration-panel.workspacepage.90" title={initialTab==="work"?"Tasks":"Coordinator"} className={"collaboration-dialog tasks-dialog"+(initialTab==="chat"?" coordinator-dialog":"")} tabs={tabs} onClose={onClose} canLeave={allow}>
 {initialTab==="work"?<TaskPanel onOpenPlan={onOpenPlan} projectId={projectId} ready={ready} onDirty={setDirty} onBusy={setSaving} initialWorkId={initialWorkId} initialStatus={initialWorkStatus} initialNewWork={initialNewWork} onOpenArchitecture={onOpenArchitecture} onOpenGithub={onOpenGithub} onOpenChat={onOpenChat}/>:<CoordinatorPanel projectId={projectId} ready={ready} onDirty={setDirty} onBusy={setSaving} initialSlotId={initialSlotId} initialAvailability={initialChatAvailability} onOpenWork={onOpenWork}/>}
 </WorkspacePage>
}
