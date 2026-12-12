// This is an offline browser module for acquired React trees only. Use the
// key already evaluated by React's JSX transform, including dynamic keys,
// without evaluating a caller's expression twice or editing their source.
import {jsx as renderOne,jsxs as renderMany} from "./react__jsx-runtime.mjs";
export * from "./react__jsx-runtime.mjs";
export {default} from "./react__jsx-runtime.mjs";

function keyed(render){
 return function(type,props,key,...rest){
  if(typeof type==="string"&&props?.["data-architect-id"]&&
     !Object.hasOwn(props,"data-architect-instance")&&!props.id&&!props["data-key"]&&
     !props["aria-label"]&&!props.title&&(typeof key==="string"||Number.isFinite(key))){
   const instance=String(key);
   if(instance.trim()&&instance.length<=120&&!/[\x00-\x1f\x7f]/.test(instance)){
    props={...props,"data-architect-instance":instance};
   }
  }
  return render(type,props,key,...rest);
 };
}

export const jsx=keyed(renderOne);
export const jsxs=keyed(renderMany);
