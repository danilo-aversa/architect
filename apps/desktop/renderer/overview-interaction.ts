/** Shared Overview interaction conventions. Copying is local and never
 * changes a task, assignment, or record. Identity and content are sourced. */
import type {KeyboardEvent as ReactKeyboardEvent} from "react";
export const utf8Bytes=(s:string)=>new TextEncoder().encode(s).length;
export function queryText(value:string){if(utf8Bytes(value)<=512)return value;let size=0,out="";for(const ch of value){const n=utf8Bytes(ch);if(size+n>512)break;out+=ch;size+=n;}return out;}
export function listKeyboard(e:ReactKeyboardEvent<HTMLDivElement>){
 const target=e.target as HTMLElement,row=target.closest<HTMLButtonElement>("button.task-row");
 if(row&&!row.disabled&&(e.key==="Enter"||e.key===" ")&&!e.altKey&&!e.ctrlKey&&!e.metaKey){e.preventDefault();e.stopPropagation();if(!e.repeat)row.click();return;}
 if(!["ArrowUp","ArrowDown","Home","End"].includes(e.key)||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
 if(target!==e.currentTarget&&!row)return;
 const rows=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button.task-row:not(:disabled)")).filter(r=>r.getClientRects().length);
 if(!rows.length)return;
 const current=row?rows.indexOf(row):-1,selected=rows.findIndex(r=>r.getAttribute("aria-pressed")==="true");
 const start=current>=0?current:selected>=0?selected:0;
 const index=e.key==="Home"?0:e.key==="End"?rows.length-1:current<0?start:Math.max(0,Math.min(rows.length-1,start+(e.key==="ArrowUp"?-1:1)));
 e.preventDefault();e.stopPropagation();rows[index].focus({preventScroll:true});rows[index].scrollIntoView({block:"nearest",inline:"nearest"});
}
export function searchEscape(e:ReactKeyboardEvent<HTMLInputElement>,value:string,clear:()=>void){if(e.key==="Escape"&&value){e.preventDefault();e.stopPropagation();clear();}}
export function focusOverviewSearch(e:KeyboardEvent,root:HTMLElement|null,anchor:string,reveal:()=>void){
 if(!root?.getClientRects().length||document.querySelector("dialog[open]")||!(e.ctrlKey||e.metaKey)||e.altKey||e.key.toLowerCase()!=="f")return false;
 e.preventDefault();reveal();requestAnimationFrame(()=>root.querySelector<HTMLElement>('[data-architect-id="'+anchor+'"]')?.focus({preventScroll:true}));return true;
}
type Fields=Array<[string,unknown]>;
function line(value:unknown){return String(value??"").replace(/[\r\n]+/g," ").trim();}
function packet(heading:string,fields:Fields,sections:Fields){
 return ["# "+line(heading),fields.filter(([,v])=>v!==undefined&&v!==null&&String(v).trim()).map(([k,v])=>"- "+k+": "+line(v)).join("\n"),...sections.filter(([,v])=>typeof v==="string"&&v.trim()).map(([k,v])=>"## "+k+"\n"+v)].filter(Boolean).join("\n\n");
}
export function taskContext(w:{id:string;projectId:string;workId?:string;title:string;status:string;priority:string;owner:string;area:string;revision:string|null;objective:string;nextAction:string;links:string}){
 return packet("Task — "+w.title,[["Task",w.workId||w.id],["Record ID",w.id],["Project ID",w.projectId],["Revision",w.revision],["Status",w.status],["Priority",w.priority],["Owner",w.owner||"Unassigned"],["Area",w.area]],[["Objective",w.objective],["Next action",w.nextAction],["References",w.links]]);
}
export function chatContext(projectId:string,s:{id:string;label:string;availability:string;role:string;area:string;conversationId:string;revision:string;conversation?:{provider?:string};currentAssignment?:{payload?:Record<string,any>}|null;latestDelivery?:{payload?:Record<string,any>}|null;linkedWorkItems?:Array<{id:string;workId?:string;title:string;status:string}>}){
 const assignment=s.currentAssignment?.payload,delivery=s.latestDelivery?.payload;
 const assigned=s.linkedWorkItems?.length?s.linkedWorkItems.map(w=>"- "+line(w.workId||w.id)+" — "+line(w.title)+" ("+line(w.status)+")").join("\n"):Array.isArray(assignment?.workIds)?assignment.workIds.map((id:unknown)=>"- "+line(id)).join("\n"):"";
 return packet("Chat — "+s.label,[["Project ID",projectId],["Slot ID",s.id],["Conversation ID",s.conversationId],["Revision",s.revision],["Availability",s.availability],["Provider",s.conversation?.provider],["Role",s.role],["Area",s.area],["Delivery outcome",delivery?.outcome]],[["Current assignment",assignment?.brief],["Assigned tasks",assigned],["Latest delivery",delivery?.result],["Next action",delivery?.nextAction],["References",delivery?.links]]);
}
export function chronologyContext(projectId:string,e:{id:string;kind:string;date:string|null;superseded:boolean;sourceUrl?:string|null},n:{title:string;revision:string|null;provenance:string;visibility:string;archived:boolean;summary:string;body:string}){
 return packet(e.kind+" — "+n.title,[["Project ID",projectId],["Record ID",e.id],["Revision",n.revision],["Date",e.date],["Provenance",n.provenance],["Visibility",n.visibility],["Archived",n.archived?"Yes":"No"],["Superseded",e.superseded?"Yes":undefined]],[["Summary",n.summary],["Content",n.body],["Source",e.sourceUrl]]);
}
export function assignmentBrief(works:Array<{id:string;workId?:string;title:string}>){
 const intro="Read the linked task records for their current objectives, next actions and references.\n\nTasks:\n";
 const full=intro+works.map(w=>"- "+line(w.workId||w.id)+" — "+line(w.title)).join("\n");
 if(utf8Bytes(full)<=4096)return full;
 return intro+works.map(w=>"- "+line(w.workId||w.id)).join("\n");
}
