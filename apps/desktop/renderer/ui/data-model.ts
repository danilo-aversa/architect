export type Scalar = string | number;
export type SortKey = { id: string; direction: "asc" | "desc" };
export type DataRow = { id: string; name: string; status: string; category: string; progress: number; updated: number; reference: string };
export type DataColumn = { id: keyof DataRow; label: string; numeric?: boolean; display?: (row: DataRow) => string };
export type ViewConfig = { sort:SortKey[]; order:string[]; hidden:string[]; widths:Record<string,number>; query:string; filters:Record<string,string> };

export function copyViewConfig(config:ViewConfig):ViewConfig {
  return {sort:config.sort.map(key=>({...key})),order:[...config.order],hidden:[...config.hidden],widths:{...config.widths},query:config.query,filters:{...config.filters}};
}

export function selectRows(ids: readonly string[], selected: readonly string[], anchor: string | null, id: string, toggle: boolean, range: boolean): string[] {
  if (range && anchor && ids.includes(anchor) && ids.includes(id)) {
    const a = ids.indexOf(anchor), b = ids.indexOf(id);
    const block = ids.slice(Math.min(a,b),Math.max(a,b)+1);
    return toggle ? [...new Set([...selected,...block])] : block;
  }
  return toggle ? selected.includes(id) ? selected.filter(x=>x!==id) : [...selected,id] : [id];
}

export function filterSort(rows: readonly DataRow[], columns: readonly DataColumn[], query: string, filters: Readonly<Record<string,string>>, sorting: readonly SortKey[]): DataRow[] {
  const q=query.trim().toLocaleLowerCase();
  const value=(row:DataRow,col:DataColumn)=>String(col.display?.(row)??row[col.id]).toLocaleLowerCase();
  return rows.filter(row=>(!q||columns.some(c=>value(row,c).includes(q))) && columns.every(c=>!filters[c.id]?.trim()||value(row,c).includes(filters[c.id]!.trim().toLocaleLowerCase())))
    .sort((a,b)=>{for(const key of sorting){const col=columns.find(c=>c.id===key.id);if(!col)continue;const x=a[col.id],y=b[col.id];const order=typeof x==="number"&&typeof y==="number"?x-y:String(x).localeCompare(String(y),undefined,{numeric:true});if(order)return key.direction==="asc"?order:-order;}return 0;});
}
export function nextSort(sorting: readonly SortKey[], id: string, multi: boolean): SortKey[] {
  const old=sorting.find(s=>s.id===id);
  const result=multi?sorting.filter(s=>s.id!==id):[];
  if(old?.direction==="desc")return result;
  const item:SortKey={id,direction:old?"desc":"asc"};
  if(multi&&old){const i=sorting.findIndex(s=>s.id===id);result.splice(i,0,item);}else result.push(item);
  return result;
}
export function moveColumn(ids: readonly string[], from: string, to: string): string[] {
  const a=ids.indexOf(from),b=ids.indexOf(to);if(a<0||b<0||a===b)return [...ids];
  const next=[...ids];next.splice(a,1);next.splice(b,0,from);return next;
}
export function virtualWindow(total:number, scrollTop:number, rowHeight:number, viewportHeight:number, overscan=5) {
  const count=Number.isFinite(total)?Math.max(0,Math.floor(total)):0;
  const height=Number.isFinite(rowHeight)&&rowHeight>0?rowHeight:1;
  const viewport=Number.isFinite(viewportHeight)?Math.max(0,viewportHeight):0;
  const pad=Number.isFinite(overscan)?Math.max(0,Math.floor(overscan)):0;
  const offset=Math.min(Math.max(0,count*height-Math.max(height,viewport)),Math.max(0,Number.isFinite(scrollTop)?scrollTop:0));
  const start=Math.min(count,Math.max(0,Math.floor(offset/height)-pad));
  const end=Math.min(count,Math.max(start,Math.ceil((offset+Math.max(height,viewport))/height)+pad));
  return {start,end,before:start*height,after:(count-end)*height};
}
