type Note={id:string;title:string;area:string};
export function FieldCard({note,saved}:{note:Note;saved:boolean}){
 return <a className="field-card" data-architect-id="field-card" data-architect-instance={note.id} href={"#"+note.id}><small>{note.area}</small><strong>{note.title}</strong>{saved&&<span>Saved</span>}</a>;
}