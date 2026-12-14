import {useEffect,useState} from "react";
import type {IconName} from "./Icon.js";
const scope=(projectId:string|null)=>String(projectId??"workspace");
export const prefKey=(p:string|null)=>"architect-lab-ops-v1:"+scope(p);
export const reviewKey=(p:string|null)=>prefKey(p)+":reviews";
type Pref={workFilter:string;chatFilter:string;lastWork:string|null;time:number};
const emptyPref=():Pref=>({workFilter:"",chatFilter:"",lastWork:null,time:Date.now()});
export function readPreferences(p:string|null):Pref{try{const v=JSON.parse(localStorage.getItem(prefKey(p))||"null");if(!v||Date.now()-v.time>30*86400000)return emptyPref();return {workFilter:["Open","In progress","Done"].includes(v.workFilter)?v.workFilter:"",chatFilter:["Free","Reserved","Busy","Suspended"].includes(v.chatFilter)?v.chatFilter:"",lastWork:typeof v.lastWork==="string"?v.lastWork:null,time:v.time};}catch{return emptyPref();}}
export function useOverviewPreferences(p:string|null){const [prefs,setPrefs]=useState(()=>readPreferences(p));useEffect(()=>{const changed=()=>setPrefs(readPreferences(p));window.addEventListener("architect-lab-preferences",changed);return()=>window.removeEventListener("architect-lab-preferences",changed);},[p]);useEffect(()=>{try{localStorage.setItem(prefKey(p),JSON.stringify({...prefs,time:Date.now()}));}catch{}},[p,prefs]);return [prefs,setPrefs] as const;}
export type Review={deliveryId:string;slotId:string;conversationId:string;outcome:"Accepted"|"Changes requested";note:string;reviewedAt:string;revision:number};
export function readReviews(p:string|null):Record<string,Review>{try{const v=JSON.parse(localStorage.getItem(reviewKey(p))||"{}");return Object.fromEntries(Object.entries<Review>(v||{}).filter(([id,r]:[string,any])=>r?.deliveryId===id&&["Accepted","Changes requested"].includes(r.outcome)&&typeof r.revision==="number").slice(0,100));}catch{return {};}}
export function saveReview(p:string|null,entry:Omit<Review,"revision"|"reviewedAt">,expected:number){if(!p)throw Error("Select a project to review a delivery");if(entry.outcome==="Changes requested"&&!entry.note.trim())throw Error("Explain the requested changes");const all=readReviews(p);if((all[entry.deliveryId]?.revision??0)!==expected)throw Error("Review changed; reopen the delivery");const value={...entry,revision:expected+1,reviewedAt:new Date().toISOString()};localStorage.setItem(reviewKey(p),JSON.stringify(Object.fromEntries([[entry.deliveryId,value],...Object.entries(all).filter(([id])=>id!==entry.deliveryId)].slice(0,100))));window.dispatchEvent(new Event("architect-lab-reviews"));return value;}
export const deliveryStatus=(outcome?:string)=>outcome==="Complete"?"Completed":outcome||"Recorded";
export const activityIcon=(kind:string):IconName=>({Release:"external",Delivery:"check",Verification:"success",Decision:"check",Warning:"warning",Change:"refresh"} as Record<string,IconName>)[kind]||"clock";
export function workBrief(work:any,rules:any[]=[]){return ["Work item: "+work.title+(work.workId?" ("+work.workId+")":""),work.objective?"Objective:\n"+String(work.objective).replace(/^\s*#{1,6}\s+Objective\s*(?:\r?\n|$)/i,""):"",work.nextAction?"Next action:\n"+work.nextAction:"",work.links?"References:\n"+work.links:"",rules.length?"Applicable standing rules:\n"+rules.map(r=>r.title+"\n"+(r.body||r.summary||"")).join("\n\n"):""].filter(Boolean).join("\n\n");}

let operationGuard:(()=>boolean)|null=null;
export function registerOperationalGuard(guard:()=>boolean){operationGuard=guard;return()=>{if(operationGuard===guard)operationGuard=null;};}
export function requestOperationalLeave(){return operationGuard?.()??true;}
