import { useId } from "react";

/** Masked controlled input. Consumer owns secret lifetime, validation and secure submission.
 * No storage, copy, reveal, logging or implicit network call. Never pass an existing stored secret. */
export function PasswordField({label,value,onChange,help,error,disabled=false,autoComplete="current-password",instanceId}:{instanceId?:string;
  label:string;value:string;onChange:(value:string)=>void;help?:string;error?:string;disabled?:boolean;autoComplete?:"current-password"|"new-password"|"off";
}){
  const id=useId(),message=error||help;
  return <div data-composition-id={instanceId} className="wb-field wb-secret-field"><label htmlFor={id}>{label}</label>
    <input id={id} className="wb-input" type="password" autoComplete={autoComplete} spellCheck={false} value={value} disabled={disabled} aria-invalid={!!error} aria-describedby={message?id+"-description":undefined} onChange={event=>onChange(event.target.value)}/>
    {message&&<span id={id+"-description"} className={error?"wb-field-error":"wb-caption"} role={error?"status":undefined}>{message}</span>}
  </div>;
}

/** Informational count only. Caller enforces any actual text limit and counting policy. */
export function FieldCounter({count,max,label="Characters",instanceId}:{instanceId?:string;count:number;max?:number;label?:string}){
  const valid=Number.isInteger(count)&&count>=0&&(max===undefined||Number.isInteger(max)&&max>=0);
  const exceeded=valid&&max!==undefined&&count>max;
  return <span data-composition-id={instanceId} className={exceeded?"wb-field-error":"wb-caption"}>{label}: {!valid?"Unavailable":max===undefined?count:count+" / "+max}{exceeded?" — limit exceeded":""}</span>;
}
