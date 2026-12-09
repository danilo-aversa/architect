/** Pure interaction rules shared by the browser preview and reusable controls. */
export function nextOptionIndex(length:number,current:number,key:string):number {
  if(!Number.isSafeInteger(length)||length<=0)return -1;
  const index=Number.isInteger(current)&&current>=0&&current<length?current:-1;
  if(key==="Home")return 0;
  if(key==="End")return length-1;
  if(key==="ArrowDown")return (index+1)%length;
  if(key==="ArrowUp")return index<0?length-1:(index-1+length)%length;
  return index;
}

export function stepActiveIndex(length:number,current:number,delta:number):number {
  if(!Number.isSafeInteger(length)||length<=0)return -1;
  if(!Number.isInteger(current)||current<0||current>=length)return delta<0?length-1:0;
  return Math.min(length-1,Math.max(0,current+(delta<0?-1:1)));
}

export function normalizeNumberStep(step:number):number {
  return Number.isFinite(step)&&step>0?step:1;
}

export function isNumberValueInvalid(value:string,min:number,max:number,step:number):boolean {
  if(value==="")return false;
  const n=Number(value);
  if(!value.trim()||!Number.isFinite(n)||n<min||n>max)return true;
  const quotient=(n-min)/normalizeNumberStep(step);
  return !Number.isFinite(quotient)||Math.abs(quotient-Math.round(quotient))>1e-7;
}

export function tabAfterClose(ids:readonly string[],active:string,closing:string):string|undefined {
  const index=ids.indexOf(closing);
  const remaining=ids.filter(id=>id!==closing);
  if(active!==closing&&remaining.includes(active))return active;
  return remaining[Math.max(0,Math.min(index,remaining.length-1))];
}

export function advanceActivityProgress(progress:number):{progress:number;state:"running"|"completed"} {
  const next=Math.min(100,Math.max(0,Number.isFinite(progress)?progress:0)+10);
  return {progress:next,state:next===100?"completed":"running"};
}

type PaletteKey={key:string;ctrlKey:boolean;metaKey:boolean;shiftKey:boolean;altKey:boolean;defaultPrevented:boolean;repeat:boolean;isComposing:boolean};
export function isPaletteShortcut(e:PaletteKey):boolean {
  return !e.defaultPrevented&&!e.repeat&&!e.isComposing&&!e.altKey&&(e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==="p";
}
