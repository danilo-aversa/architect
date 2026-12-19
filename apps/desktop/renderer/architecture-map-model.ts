
import type {MapNode,MapEdge,MapPosition} from "./ui/index.js";
export type GraphProjection={nodes:MapNode[];edges:MapEdge[];children:Set<string>;hidden:number;ownerByHidden:Map<string,string>};
/** Collapse only containment-owned descendants that have no open path from
 * another parent. Shared descendants remain visible when another path is open.
 * Aggregate boundary links are presentation only, never persisted/editable. */
export function projectGraph(nodes:readonly MapNode[],edges:readonly MapEdge[],ignoreCollapse=false):GraphProjection{
 const byId=new Map(nodes.map(n=>[n.id,n])),children=new Map<string,string[]>(),indegree=new Map(nodes.map(n=>[n.id,0]));
 for(const e of edges)if(e.relation==="contains"&&byId.has(e.fromId)&&byId.has(e.targetId)){
  const list=children.get(e.fromId);if(list)list.push(e.targetId);else children.set(e.fromId,[e.targetId]);
  indegree.set(e.targetId,(indegree.get(e.targetId)||0)+1);
 }
 const parents=new Set(children.keys());
 if(ignoreCollapse||!nodes.some(n=>n.collapsed))return{nodes:[...nodes],edges:[...edges],children:parents,hidden:0,ownerByHidden:new Map()};
 const visible=new Set<string>(),queue=nodes.filter(n=>!indegree.get(n.id)).map(n=>n.id);
 for(let i=0;i<queue.length;i++){const id=queue[i];if(visible.has(id))continue;visible.add(id);if(!byId.get(id)?.collapsed)for(const child of children.get(id)||[])queue.push(child);}
 // Defensive handling of impossible containment cycles: retain orphaned
 // nodes rather than silently deleting a subgraph from the presentation.
 const representative=new Map<string,string>(),hiddenCounts=new Map<string,number>(),frontier:{id:string;owner:string}[]=[];
 for(const n of nodes)if(visible.has(n.id)&&n.collapsed)for(const child of children.get(n.id)||[])frontier.push({id:child,owner:n.id});
 for(let i=0;i<frontier.length;i++){const {id,owner}=frontier[i];if(visible.has(id)||representative.has(id))continue;representative.set(id,owner);hiddenCounts.set(owner,(hiddenCounts.get(owner)||0)+1);for(const child of children.get(id)||[])frontier.push({id:child,owner});}
 for(const n of nodes)if(!visible.has(n.id)&&!representative.has(n.id))visible.add(n.id);
 const output:MapEdge[]=[],aggregated=new Map<string,MapEdge>();
 for(const e of edges){const from=representative.get(e.fromId)||e.fromId,to=representative.get(e.targetId)||e.targetId;if(from===to)continue;
  if(from===e.fromId&&to===e.targetId){output.push(e);continue;}
  const key=from+":"+to+":"+e.relation,existing=aggregated.get(key);
  if(existing)existing.count=(existing.count||1)+1;else aggregated.set(key,{id:"group:"+key,fromId:from,targetId:to,relation:e.relation,revision:"",synthetic:true,count:1});
 }
 return{nodes:nodes.filter(n=>visible.has(n.id)).map(n=>({...n,hiddenCount:hiddenCounts.get(n.id)||0})),edges:[...output,...aggregated.values()],children:parents,hidden:representative.size,ownerByHidden:representative};
}

/** Moving a collapsed representative translates its exclusively hidden
 * descendants as a unit. Shared visible nodes are never moved implicitly. */
export function expandGroupMove(positions:MapPosition[],nodes:readonly MapNode[],ownerByHidden:Map<string,string>):MapPosition[]{
 const byId=new Map(nodes.map(n=>[n.id,n])),moves=new Map(positions.map(p=>[p.id,p]));
 for(const [id,owner] of ownerByHidden){const p=moves.get(owner),original=byId.get(owner),node=byId.get(id);
  if(p&&original&&node&&!moves.has(id))moves.set(id,{id,x:node.x+p.x-original.x,y:node.y+p.y-original.y});
 }
 return [...moves.values()];
}

// Preserve containment ranks, manual coordinates and the Core's collision-free slots.
// Sweep both ways to place a node near the rows of its neighbours.
export function orderMap(nodes:MapNode[],edges:MapEdge[]){
 const result=nodes.map(n=>({...n}));
 const byId=new Map(result.map(n=>[n.id,n]));
 const links=new Map(result.map(n=>[n,[] as {node:MapNode;weight:number}[]]));
 for(const e of edges){
  const a=byId.get(e.fromId),b=byId.get(e.targetId);
  if(!a||!b)continue;
  const weight=e.relation==="contains"?4:1;
  links.get(a)!.push({node:b,weight});links.get(b)!.push({node:a,weight});
 }
 const columns=new Map<number,MapNode[]>();
 for(const n of result)if(!n.manual){
  if(!columns.has(n.x))columns.set(n.x,[]);
  columns.get(n.x)!.push(n);
 }
 const xs=[...columns.keys()].sort((a,b)=>a-b);
 for(const direction of [1,-1,1,-1]){
  for(const x of direction===1?xs:[...xs].reverse()){
   const col=columns.get(x)!;
   const slots=col.map(n=>n.y).sort((a,b)=>a-b);
   const scores=new Map(col.map(n=>{
    let total=n.y,count=1;
    for(const {node,weight} of links.get(n)!){
     const w=weight*((x-node.x)*direction>0?3:1);
     total+=node.y*w;count+=w;
    }
    return [n,total/count];
   }));
   col.sort((a,b)=>scores.get(a)!-scores.get(b)!);
   col.forEach((n,i)=>n.y=slots[i]);
  }
 }
 return result;
}
