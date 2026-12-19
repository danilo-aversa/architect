//! Authored architecture. Source observations are linked, never promoted to
//! authoritative design. Every record and relationship has its own revision.
use super::*;
use super::context::shared_page;
mod ui_transfer;
mod external_ucs;
mod graph_map;
mod quality_rules;
mod reconnect;
pub(crate) mod source;
pub(super) fn migrate_map(c:&mut Connection)->Result<()>{graph_map::migrate(c)}

const ENTITY:&str="id,project_id,name,kind,status,description,revision,archived,updated_at,model_json";
pub(super) const KINDS:[&str;8]=["Component","Interface","Contract","Data entity","State machine","Event","Technology","UI pattern"];
const EDGE:&str="id,project_id,from_id,relation,target_kind,target_id,source_json,rationale,revision,archived,updated_at,cardinality_json";

pub(super) fn migrate(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
ALTER TABLE projects ADD COLUMN root_revision INTEGER NOT NULL DEFAULT 1;
CREATE TABLE architecture_entities(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('Component','Interface','Contract')),
 status TEXT NOT NULL CHECK(status IN ('Planned','Implemented','Retired')),
 description TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,archived INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL,UNIQUE(project_id,id)
);
CREATE INDEX architecture_entity_project ON architecture_entities(project_id,archived,name,id);
CREATE TABLE architecture_edges(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL,from_id TEXT NOT NULL,
 relation TEXT NOT NULL,target_kind TEXT NOT NULL CHECK(target_kind IN ('entity','note','source')),
 target_id TEXT,source_json TEXT,rationale TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,
 archived INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,
 FOREIGN KEY(project_id,from_id) REFERENCES architecture_entities(project_id,id),
 CHECK((target_kind='source' AND target_id IS NULL AND source_json IS NOT NULL)
 OR (target_kind<>'source' AND target_id IS NOT NULL AND source_json IS NULL))
);
CREATE INDEX architecture_edges_from ON architecture_edges(project_id,from_id,archived,id);
CREATE INDEX architecture_edges_to ON architecture_edges(project_id,target_kind,target_id,archived,id);
CREATE UNIQUE INDEX architecture_edge_unique ON architecture_edges(project_id,from_id,relation,target_kind,target_id) WHERE archived=0 AND target_id IS NOT NULL;
CREATE UNIQUE INDEX architecture_source_unique ON architecture_edges(project_id,from_id,source_json) WHERE archived=0 AND target_kind='source';
CREATE TABLE architecture_history(
 project_id TEXT NOT NULL REFERENCES projects(id),entity_type TEXT NOT NULL,id TEXT NOT NULL,
 revision INTEGER NOT NULL,snapshot TEXT NOT NULL,PRIMARY KEY(project_id,entity_type,id,revision)
);
PRAGMA user_version=5;
"#)?;
    tx.commit()?;Ok(())
}
// Expand the existing authoritative edge table, preserving IDs, revisions,
// historical snapshots and all source anchors. No new duplicate graph.
pub(super) fn migrate_external_targets(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE architecture_edges_new(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL,from_id TEXT NOT NULL,
 relation TEXT NOT NULL,target_kind TEXT NOT NULL CHECK(target_kind IN ('entity','note','source','document','section','work')),
 target_id TEXT,source_json TEXT,rationale TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,
 archived INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,
 FOREIGN KEY(project_id,from_id) REFERENCES architecture_entities(project_id,id),
 CHECK((target_kind='source' AND target_id IS NULL AND source_json IS NOT NULL)
 OR (target_kind<>'source' AND target_id IS NOT NULL AND source_json IS NULL))
);
INSERT INTO architecture_edges_new SELECT * FROM architecture_edges;
DROP TABLE architecture_edges;
ALTER TABLE architecture_edges_new RENAME TO architecture_edges;
CREATE INDEX architecture_edges_from ON architecture_edges(project_id,from_id,archived,id);
CREATE INDEX architecture_edges_to ON architecture_edges(project_id,target_kind,target_id,archived,id);
CREATE UNIQUE INDEX architecture_edge_unique ON architecture_edges(project_id,from_id,relation,target_kind,target_id) WHERE archived=0 AND target_id IS NOT NULL;
CREATE UNIQUE INDEX architecture_source_unique ON architecture_edges(project_id,from_id,source_json) WHERE archived=0 AND target_kind='source';
PRAGMA user_version=9;
"#)?;
    tx.commit()?;Ok(())
}
// Preserve the authoritative graph and stable IDs while extending its typed
// model. The history table references the project, not the rebuilt tables.
pub(super) fn migrate_models(c:&mut Connection)->Result<()> {
    let tx=c.transaction()?;
    tx.execute_batch(r#"
CREATE TABLE architecture_entities_v12(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('Component','Interface','Contract','Data entity','State machine','Event','Technology','UI pattern')),
 status TEXT NOT NULL CHECK(status IN ('Planned','Implemented','Retired')),
 description TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,archived INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL,model_json TEXT NOT NULL DEFAULT '{}',UNIQUE(project_id,id)
);
CREATE TABLE architecture_edges_v12(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL,from_id TEXT NOT NULL,
 relation TEXT NOT NULL,target_kind TEXT NOT NULL CHECK(target_kind IN ('entity','note','source','document','section','work')),
 target_id TEXT,source_json TEXT,rationale TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,
 archived INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL,cardinality_json TEXT,
 FOREIGN KEY(project_id,from_id) REFERENCES architecture_entities_v12(project_id,id),
 CHECK((target_kind='source' AND target_id IS NULL AND source_json IS NOT NULL)
 OR (target_kind<>'source' AND target_id IS NOT NULL AND source_json IS NULL))
);
INSERT INTO architecture_entities_v12(id,project_id,name,kind,status,description,revision,archived,updated_at)
 SELECT id,project_id,name,kind,status,description,revision,archived,updated_at FROM architecture_entities;
INSERT INTO architecture_edges_v12(id,project_id,from_id,relation,target_kind,target_id,source_json,rationale,revision,archived,updated_at)
 SELECT id,project_id,from_id,relation,target_kind,target_id,source_json,rationale,revision,archived,updated_at FROM architecture_edges;
DROP TABLE architecture_edges;
DROP TABLE architecture_entities;
ALTER TABLE architecture_entities_v12 RENAME TO architecture_entities;
ALTER TABLE architecture_edges_v12 RENAME TO architecture_edges;
CREATE INDEX architecture_entity_project ON architecture_entities(project_id,archived,name,id);
CREATE INDEX architecture_edges_from ON architecture_edges(project_id,from_id,archived,id);
CREATE INDEX architecture_edges_to ON architecture_edges(project_id,target_kind,target_id,archived,id);
CREATE UNIQUE INDEX architecture_edge_unique ON architecture_edges(project_id,from_id,relation,target_kind,target_id) WHERE archived=0 AND target_id IS NOT NULL;
CREATE UNIQUE INDEX architecture_source_unique ON architecture_edges(project_id,from_id,source_json) WHERE archived=0 AND target_kind='source';
PRAGMA user_version=12;
"#)?;
    tx.commit()?;Ok(())
}
fn parsed_column(r:&Row<'_>,column:usize)->rusqlite::Result<Value>{
    let s:Option<String>=r.get(column)?;
    match s{None=>Ok(Value::Null),Some(s)=>serde_json::from_str(&s).map_err(|e|rusqlite::Error::FromSqlConversionFailure(column,rusqlite::types::Type::Text,Box::new(e)))}
}
fn model_list<'a>(model:&'a Value,key:&str,max:usize)->Result<&'a [Value]>{
    match model.get(key){None=>Ok(&[]),Some(v)=>{let a=v.as_array().ok_or_else(||anyhow!("{key} must be an array"))?;ensure!(a.len()<=max,"Too many {key}");Ok(a)}}
}
fn model_items(model:&Value,key:&str,max:usize,required:&[&str],optional:&[&str],boolean:Option<&str>)->Result<Vec<Value>>{
    let mut ids=std::collections::HashSet::new();let mut names=std::collections::HashSet::new();let mut result=Vec::new();
    for row in model_list(model,key,max)?{
        let i=id(row,"id")?;let name=field(row,"name",128,true)?.trim();
        ensure!(ids.insert(i)&&names.insert(name.to_ascii_lowercase()),"Duplicate {key} ID or name");
        let mut v=json!({"id":i,"name":name});
        for k in required{v[*k]=json!(field(row,k,256,true)?.trim());}
        for k in optional{v[*k]=json!(match row.get(*k){None=>"",Some(_)=>field(row,k,1024,false)?});}
        if let Some(k)=boolean{v[k]=json!(row.get(k).and_then(Value::as_bool).ok_or_else(||anyhow!("{k} must be boolean"))?);}
        result.push(v);
    }
    Ok(result)
}
const UI_TYPES:[&str;10]=["Design system","Foundation token","Primitive","Component","Pattern","Layout","Screen/flow","Study","Prototype","Guideline"];
fn ui_text(v:&Value,k:&str,max:usize)->Result<Value>{
    Ok(json!(match v.get(k){None=>"",Some(_)=>field(v,k,max,false)?}))
}
fn ui_choice<'a>(v:&'a Value,k:&str,choices:&[&str])->Result<&'a str>{
    let value=s(v,k)?;ensure!(choices.contains(&value),"Invalid UI/UX {k}");Ok(value)
}
fn studio_int(v:&Value,key:&str,min:i64,max:i64)->Result<i64>{
    let n=v[key].as_i64().ok_or_else(||anyhow!("Invalid prototype {key}"))?;
    ensure!((min..=max).contains(&n),"Prototype {key} outside limits");Ok(n)
}
fn studio_color(v:&Value,key:&str)->Result<Value>{
    let value=ui_text(v,key,7)?;
    let color=value.as_str().unwrap_or("");
    ensure!(color.is_empty()||color.len()==7&&color.starts_with('#')&&color.as_bytes()[1..].iter().all(|b|b.is_ascii_hexdigit()),"Invalid prototype color");
    Ok(value)
}
fn studio_layout(v:&Value)->Result<Value>{
    ensure!(v.is_object(),"Invalid auto layout");
    Ok(json!({"direction":ui_choice(v,"direction",&["row","column","grid"])?,"gap":studio_int(v,"gap",0,5)?,"padding":studio_int(v,"padding",0,5)?,"align":ui_choice(v,"align",&["start","center","end","stretch"])?,"columns":studio_int(v,"columns",1,6)?}))
}
fn studio_slots(node:&Value)->&'static [&'static str]{
    match node["componentKey"].as_str().unwrap_or(""){
        "component.panel"|"layout.workspace-page"|"component.modal"=>&["body","actions"],
        "component.banner"|"component.empty-state"=>&["actions"],
        "component.architect-shell"=>&["body","status"],
        "component.application-frame"=>&["body","header","inspector","bottom","status"],
        "component.split-pane"=>&["first","second"],
        "component.tooltip"|"component.rich-tooltip"|"component.interactive-popover"|"component.split-button"|"component.overflow-toolbar"|"component.breadcrumb"|"component.secondary-navigation"|"component.context-menu"|"component.form"|"component.field-group"|"component.scrollable-content"|"component.setting-row"|"component.selectable-card"|"component.field-label"|"component.field-select"|"component.accordion"|"component.list-row"|"component.action-menu"|"component.layout"|"component.button-group"|"component.scroll-region"|"component.record-body"|"component.record-toolbar"|"component.collection-header"|"component.navigation-frame"|"component.prototype-canvas"|"component.workspace-navigation"=>&["body"],
        "" if node["kind"]=="Frame"&&node.get("layout").is_some()=>&["body"],
        _=>&[]
    }
}
fn validate_studio_tree(nodes:&[Value])->Result<()>{
    let by_id:std::collections::HashMap<&str,&Value>=nodes.iter().map(|n|(n["id"].as_str().unwrap(),n)).collect();
    for node in nodes{
        if node.get("layout").is_some(){ensure!(!studio_slots(node).is_empty()&&node.get("visual").is_none(),"Auto layout requires a composable container");}
        let mut current=node;let mut depth=0;
        while let Some(parent_id)=current["parentId"].as_str().filter(|v|!v.is_empty()){
            let parent=by_id.get(parent_id).ok_or_else(||anyhow!("Unknown prototype parent"))?;
            ensure!(parent["screen"]==current["screen"]&&parent["id"]!=current["id"],"Invalid prototype parent");
            let slot=current["slot"].as_str().unwrap_or("body");
            ensure!(parent.get("visual").is_none()&&studio_slots(parent).contains(&slot),"Unsupported container slot");
            depth+=1;ensure!(depth<=64,"Prototype hierarchy is cyclic or too deeply nested");current=parent;
        }
    }
    Ok(())
}
// The same descriptor manifest is consumed by the compiled Studio renderer.
fn validate_ucs_frames(frames:&[Value],nodes:&[Value])->Result<()>{
    let registry:Value=serde_json::from_str(include_str!("../../../apps/desktop/renderer/ui/ucs-registry.json"))?;
    let descriptors=registry["components"].as_object().ok_or_else(||anyhow!("Invalid UCS registry"))?;
    let index:std::collections::HashMap<&str,&Value>=nodes.iter().filter_map(|n|Some((n["id"].as_str()?,n))).collect();
    let contains=|array:&Value,value:&Value|array.as_array().is_some_and(|a|a.contains(value));
    for frame in frames.iter().filter(|f|f["compositionVersion"]==1){
        ensure!(frame["background"]==""&&frame.get("layout").is_none(),"Canonical composition cannot override screen styling");
        let local:Vec<&Value>=nodes.iter().filter(|n|n["screen"]==frame["name"]).collect();
        // An empty frame is a valid unfinished authoring draft.
        let roots=local.iter().filter(|n|n["parentId"].as_str().unwrap_or("").is_empty()).count();
        ensure!(local.is_empty()||roots==1,"Canonical composition requires one root");
        for node in local{
            let key=node["componentKey"].as_str().unwrap_or("");
            let d=descriptors.get(key).ok_or_else(||anyhow!("Unsupported UCS component {key}"))?;
            ensure!(node["kind"]==d["kind"]&&node["componentRevision"].as_str().is_some_and(|r|r.parse::<u64>().is_ok_and(|v|v>0)),"Invalid UCS component identity");
            ensure!(node["group"]==""&&(node["targetScreen"]==""||["component.button","component.nav-button"].contains(&key))&&["visual","appearance","widthMode","heightMode"].iter().all(|k|node.get(*k).is_none()),"Unsupported UCS spatial override");
            ensure!(contains(&d["states"],&node["state"])&&(d["variants"]==true||node["variant"]=="secondary"),"Unsupported UCS state or variant");
            for prop in ["icon","size","presentation","textRole","expanded","collapsible","selected","nativeTitle","actionLabel","layout","shellChrome","tone","tableData","definition","choices","range","filterValue"]{
                if let Some(value)=node.get(prop){if value!=""{ensure!(contains(&d["props"],&json!(prop)),"Unsupported UCS property {prop}");}}
            }
            if key=="component.password-field"{ensure!(node["value"]=="","Password specimens cannot store credentials");}
            if ["component.dropdown","component.radio-group"].contains(&key)&&node["value"]!=""{ensure!(node["choices"].as_array().map_or_else(||["one","two"].contains(&node["value"].as_str().unwrap_or("")),|v|v.iter().any(|c|c["value"]==node["value"])),"Unknown selected choice");}
            if key=="component.search-field"&&!node["filterValue"].is_null()&&node["filterValue"]!=""{ensure!(node["choices"].as_array().map_or_else(||["one","two"].contains(&node["filterValue"].as_str().unwrap_or("")),|v|v.iter().any(|c|c["value"]==node["filterValue"])),"Unknown search filter");}
            if ["component.field-counter","component.pagination"].contains(&key)&&node["value"]!=""{ensure!(node["value"].as_str().and_then(|v|v.parse::<u64>().ok()).is_some_and(|v|v<=1000000),"Invalid count");}
            if ["component.field-counter","component.pagination"].contains(&key)&&!node["range"].is_null(){ensure!(node["range"]["max"].as_f64().is_some_and(|v|v>=0.0&&v.fract()==0.0),"Count limit must be a nonnegative integer");}
            if key=="component.composed"{ensure!(node["definition"]["revision"]==node["componentRevision"],"Reusable component revision mismatch");}
            if !d["valueOptions"].is_null(){ensure!(contains(&d["valueOptions"],&node["value"]),"Invalid registered component value");}
            if node["nativeTitle"].as_str().is_some_and(|v|!v.is_empty()){
                ensure!(d["freeRole"]==true||contains(&d["roles"],&node["nativeTitle"]),"Unsupported UCS layout role");
            }
            if key=="component.banner"{ensure!(node["tone"].is_null()||["info","success","warning","danger"].contains(&node["tone"].as_str().unwrap_or("")),"Invalid banner tone");}
            if ["component.slider","component.progress-bar","component.loading-badge"].contains(&key){let value=node["value"].as_str().unwrap_or("");ensure!(value.is_empty()||value.bytes().all(|b|b.is_ascii_digit()||b==b'.')&&value.parse::<f64>().is_ok_and(|v|v.is_finite()&&(0.0..=100.0).contains(&v)),"Invalid percentage");}
            if key=="component.loading-state"{ensure!(["","spinner","skeleton"].contains(&node["value"].as_str().unwrap_or("")),"Invalid loading state");}
            if key=="component.layout"&&node.get("layout").is_some(){ensure!(node["nativeTitle"].as_str().unwrap_or("").is_empty(),"Registered role cannot override layout");}
            if key=="component.architect-shell"{ensure!(node["value"]==""||node["value"]=="project","Invalid UCS shell state");}
            if let Some(parent_id)=node["parentId"].as_str().filter(|v|!v.is_empty()){
                ensure!(d["rootOnly"]!=true,"UCS component must be root");
                let parent=index.get(parent_id).ok_or_else(||anyhow!("Unknown UCS parent"))?;
                let parent_key=parent["componentKey"].as_str().unwrap_or("");
                let container=descriptors.get(parent_key).ok_or_else(||anyhow!("Unsupported UCS parent"))?;
                let slot=node["slot"].as_str().unwrap_or("body");
                ensure!(contains(&container["slots"],&json!(slot)),"Unsupported UCS slot");
                ensure!(d["onlyParent"].is_null()||d["onlyParent"]==parent["componentKey"],"Invalid UCS child parent");
                ensure!(container["onlyChildren"].is_null()||contains(&container["onlyChildren"],&node["componentKey"]),"Invalid UCS typed child");
            }else{ensure!(d["onlyParent"].is_null(),"UCS component requires a parent");}
        }
    }
    Ok(())
}
fn validate_ui(model:&Value)->Result<Value>{validate_ui_at(model,&[])}
fn validate_ui_at(model:&Value,ancestors:&[String])->Result<Value>{
    let mut result=json!({"tokens":ui_text(model,"tokens",2048)?,"usage":ui_text(model,"usage",2048)?});
    let Some(ui)=model.get("ui")else{return Ok(result)};
    ensure!(ui.is_object(),"UI/UX metadata must be an object");
    let subtype=ui_choice(ui,"subtype",&UI_TYPES)?;
    let key=field(ui,"key",128,true)?;
    ensure!(!key.is_empty()&&key.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'.'||b==b'-'||b==b'_'),"Use a lowercase canonical key");
    let mut record=json!({"subtype":subtype,"key":key,"provenance":ui_choice(ui,"provenance",&["Declared","Observed","Inferred"])?});
    for k in ["framework","libraryVersion","tags","intent","contract","accessibility","responsive","sourceReference","observations","question","criteria","decision","reference","theme","viewport"]{
        record[k]=ui_text(ui,k,if ["framework","libraryVersion","theme","viewport"].contains(&k){128}else{2048})?;
    }
    let mut ids=std::collections::HashSet::new();
    let mut scenarios=Vec::new();
    for row in model_list(ui,"scenarios",24)?{
        let i=id(row,"id")?;ensure!(ids.insert(i),"Duplicate scenario ID");
        let mut v=json!({"id":i,"directive":ui_choice(row,"directive",&["Preferred","Allowed","Avoid","Not applicable"])?,"context":field(row,"context",512,true)?});
        for k in ["surface","task","state","viewport","modality","rationale","exception"]{v[k]=ui_text(row,k,512)?;}
        scenarios.push(v);
    }
    record["scenarios"]=json!(scenarios);
    let mut contract_fields=Vec::new();let mut field_ids=std::collections::HashSet::new();
    for row in model_list(ui,"contractFields",24)?{let i=id(row,"id")?;ensure!(field_ids.insert(i),"Duplicate UI contract field");contract_fields.push(json!({"id":i,"name":field(row,"name",128,true)?,"kind":ui_choice(row,"kind",&["Prop","Event","Slot","Variant","State"])?,"valueType":ui_text(row,"valueType",256)?,"defaultValue":ui_text(row,"defaultValue",256)?,"required":row["required"].as_bool().ok_or_else(||anyhow!("Invalid required flag"))?,"description":ui_text(row,"description",512)?}));}
    record["contractFields"]=json!(contract_fields);
    if let Some(token)=ui.get("token"){ensure!(subtype=="Foundation token"&&token.is_object(),"Token metadata requires Foundation token subtype");record["token"]=json!({"category":ui_choice(token,"category",&["Color","Typography","Spacing","Radius","Elevation","Motion","Density","Breakpoint","Other"])?,"name":ui_text(token,"name",128)?,"light":ui_text(token,"light",256)?,"dark":ui_text(token,"dark",256)?,"unit":ui_text(token,"unit",64)?,"alias":ui_text(token,"alias",128)?});}
    let mut frames=Vec::new();let mut frame_names=std::collections::HashSet::new();
    for frame in model_list(ui,"frames",usize::MAX)?{
        ensure!(subtype=="Prototype","Frames require a Prototype");
        let name=field(frame,"name",64,true)?;ensure!(frame_names.insert(name),"Duplicate screen name");
        let width=studio_int(frame,"width",320,i64::from(i32::MAX))?;let height=studio_int(frame,"height",240,i64::from(i32::MAX))?;
        let mut normalized=json!({"name":name,"width":width,"height":height,"background":studio_color(frame,"background")?});
        if let Some(layout)=frame.get("layout"){normalized["layout"]=studio_layout(layout)?;}
        if let Some(version)=frame.get("compositionVersion"){ensure!(version.as_u64()==Some(1),"Unsupported composition version");normalized["compositionVersion"]=json!(1);}
        if let Some(link)=frame.get("sourceLink"){
            ensure!(normalized["compositionVersion"]==1&&link.is_object(),"Source link requires canonical frame");
            let name=field(link,"sourceName",64,true)?;
            let baseline=link["baseline"].as_str().ok_or_else(||anyhow!("Missing source baseline"))?;
            ensure!(baseline.len()<=2_000_000,"Source baseline exceeds supported size");
            let source:Value=serde_json::from_str(baseline)?;
            ensure!(source["format"]=="architect-composition-v1"&&source["library"]=="architect.native.v1"&&source["frame"]["compositionVersion"]==1&&source["frame"].get("sourceLink").is_none(),"Invalid canonical source baseline");
            ensure!(source["nodes"].is_array()&&source["nodes"].as_array().is_some_and(|v|!v.is_empty()&&v.len()<=4000),"Invalid source baseline nodes");
            let mut baseline_frames=vec![source["frame"].clone()];let mut names=std::collections::HashSet::new();names.insert(source["frame"]["name"].as_str().unwrap_or("").to_string());for node in source["nodes"].as_array().unwrap(){if let Some(target)=node["targetScreen"].as_str().filter(|v|!v.is_empty()){if names.insert(target.to_string()){baseline_frames.push(json!({"name":target,"width":320,"height":240,"background":"","compositionVersion":1}));}}}
            let candidate=json!({"ui":{"subtype":"Prototype","key":"prototype.ucs.baseline","provenance":"Declared","frames":baseline_frames,"nodes":source["nodes"].clone(),"initialScreen":source["frame"]["name"].clone()}});
            let checked=validate_ui_at(&candidate,ancestors)?;
            let mut origins=Vec::new();let mut original=std::collections::HashSet::new();let mut local=std::collections::HashSet::new();
            for entry in model_list(link,"origins",4000)?{
                let from=id(entry,"source")?;let to=id(entry,"local")?;
                ensure!(original.insert(from)&&local.insert(to),"Duplicate source identity");
                origins.push(json!({"source":from,"local":to}));
            }
            ensure!(checked["ui"]["nodes"].as_array().is_some_and(|nodes|nodes.iter().all(|n|n["id"].as_str().is_some_and(|id|local.contains(id)))),"Source baseline identity missing");
            normalized["sourceLink"]=json!({"sourceName":name,"baseline":baseline,"origins":origins});
        }
        frames.push(normalized);
    }
    let spatial=!frames.is_empty();
    let frame_index:std::collections::HashMap<&str,&Value>=frames.iter().map(|f|(f["name"].as_str().unwrap(),f)).collect();
    let mut nodes=Vec::new();ids.clear();
    for row in model_list(ui,"nodes",usize::MAX)?{
        ensure!(subtype=="Prototype","Composition nodes require a Prototype");
        let i=id(row,"id")?;ensure!(ids.insert(i),"Duplicate prototype node ID");
        let k=ui_choice(row,"kind",&["Heading","Text","Button","Input","Checkbox","Accordion","Frame","Card","Sidebar","Navigation","Table","Modal"])?;
        ensure!(spatial||["Heading","Text","Button","Input","Checkbox","Accordion"].contains(&k),"Spatial component requires explicit screens");
        let screen=row.get("screen").and_then(Value::as_str).unwrap_or("Main").trim();ensure!(!screen.is_empty()&&screen.len()<=64,"Invalid prototype screen");
        let target=ui_text(row,"targetScreen",64)?;ensure!(["Button","Sidebar","Navigation","Modal"].contains(&k)||target=="","This element cannot navigate a simulated flow");
        let mut node=json!({"id":i,"kind":k,"label":field(row,"label",if spatial&&frame_index.get(screen).is_some_and(|f|f["compositionVersion"]==1)&&row["componentKey"]=="component.text"{4096}else{512},true)?,"value":ui_text(row,"value",512)?,"variant":ui_choice(row,"variant",&["primary","secondary","outline","danger","link"])?, "state":ui_choice(row,"state",&["Default","Disabled","Loading"])?, "screen":screen,"targetScreen":target});
        if spatial {
            let frame=frame_index.get(screen).ok_or_else(||anyhow!("Unknown prototype screen"))?;
            if frame["compositionVersion"]==1{ensure!(row.get("appearance").is_none()&&row.get("visual").is_none(),"Canonical composition cannot contain visual overrides");}
            let w=frame["width"].as_i64().unwrap();let h=frame["height"].as_i64().unwrap();
            let rect=row.get("rect").ok_or_else(||anyhow!("Spatial element requires bounds"))?;
            let width=studio_int(rect,"width",1,w)?;let height=studio_int(rect,"height",1,h)?;
            node["rect"]=json!({"x":studio_int(rect,"x",0,w-width)?,"y":studio_int(rect,"y",0,h-height)?,"width":width,"height":height});
            if let Some(appearance)=row.get("appearance"){
                ensure!(appearance.is_object(),"Invalid element appearance");
                let mut style=json!({"background":studio_color(appearance,"background")?,"color":studio_color(appearance,"color")?});
                if appearance.get("fontSize").is_some(){style["fontSize"]=json!(studio_int(appearance,"fontSize",1,512)?);}
                if appearance.get("radius").is_some(){style["radius"]=json!(studio_int(appearance,"radius",0,1024)?);}
                for key in ["borderColor"]{if appearance.get(key).is_some(){style[key]=studio_color(appearance,key)?;}}
                for (key,min,max) in [("borderWidth",0,64),("fontWeight",100,900)]{if appearance.get(key).is_some(){style[key]=json!(studio_int(appearance,key,min,max)?);}}
                if appearance.get("align").is_some(){style["align"]=json!(ui_choice(appearance,"align",&["left","center","right"])?);}
                node["appearance"]=style;
            }
            if row.get("visual").is_some(){node["visual"]=json!(ui_choice(row,"visual",&["text","box","button","input","checkbox","select","icon"])?);}
            if row.get("icon").is_some(){let icon=ui_text(row,"icon",64)?;ensure!(icon.as_str().unwrap_or("").bytes().all(|b|b.is_ascii_alphabetic()||b==b'-'),"Invalid visual icon name");node["icon"]=icon;}
            node["group"]=ui_text(row,"group",128)?;
            let component=ui_text(row,"componentKey",128)?;let revision=ui_text(row,"componentRevision",32)?;
            ensure!(component==""&&revision==""||component.as_str().is_some_and(|k|!k.is_empty()&&k.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'.'||b==b'-'||b==b'_'))&&revision.as_str().is_some_and(|r|r.parse::<u64>().is_ok_and(|n|n>0)),"Invalid catalogue component reference");
            // A native reference uses the compiled component's shared design tokens.
            // Legacy appearance is validated above but is not carried into a new native revision.
            if component!=""&&node.get("visual").is_none(){node.as_object_mut().unwrap().remove("appearance");}
            node["componentKey"]=component;node["componentRevision"]=revision;
            if row.get("size").is_some(){node["size"]=json!(ui_choice(row,"size",&["small","medium","large"])?);}
            if row.get("presentation").is_some(){node["presentation"]=json!(ui_choice(row,"presentation",&["standard","icon"])?);}
            if row.get("textRole").is_some(){node["textRole"]=json!(ui_choice(row,"textRole",&["span","p","h1","h2","h3","small","code","strong"])?);}
            for key in ["selected","expanded","collapsible"]{if let Some(value)=row.get(key){node[key]=json!(value.as_bool().ok_or_else(||anyhow!("Invalid native instance boolean"))?);}}
            if row.get("tone").is_some(){node["tone"]=json!(ui_choice(row,"tone",&["info","success","warning","danger","neutral","running"])?);}
            for key in ["nativeTitle","actionLabel"]{if row.get(key).is_some(){node[key]=ui_text(row,key,512)?;}}
            if let Some(choices)=row.get("choices"){
                let mut values=std::collections::HashSet::new();let mut labels=std::collections::HashSet::new();let mut options=Vec::new();
                for choice in choices.as_array().ok_or_else(||anyhow!("Invalid choice options"))?{
                    ensure!(choice.as_object().is_some_and(|v|v.len()==2),"Invalid choice option");let value=field(choice,"value",128,true)?;let label=field(choice,"label",128,true)?;ensure!(values.insert(value)&&labels.insert(label),"Duplicate choice option");options.push(json!({"value":value,"label":label}));
                }
                ensure!(!options.is_empty()&&options.len()<=100,"Invalid choice count");node["choices"]=json!(options);
            }
            if let Some(range)=row.get("range"){
                ensure!(range.as_object().is_some_and(|v|v.len()==3),"Invalid numeric range");
                let min=range["min"].as_f64().filter(|v|v.is_finite()&&*v>=-1000000.0).ok_or_else(||anyhow!("Invalid range minimum"))?;
                let max=range["max"].as_f64().filter(|v|v.is_finite()&&*v<=1000000.0).ok_or_else(||anyhow!("Invalid range maximum"))?;
                let step=range["step"].as_f64().filter(|v|v.is_finite()&&*v>0.0&&*v<=1000000.0).ok_or_else(||anyhow!("Invalid range step"))?;
                ensure!(min<=max,"Reversed numeric range");node["range"]=json!({"min":min,"max":max,"step":step});
            }
            if row.get("filterValue").is_some(){node["filterValue"]=ui_text(row,"filterValue",128)?;}
            if let Some(definition)=row.get("definition"){
                ensure!(node["componentKey"]=="component.composed"&&definition.is_object(),"Unexpected reusable definition");
                let key=field(definition,"key",128,true)?;let suffix=key.strip_prefix("component.composed.").ok_or_else(||anyhow!("Invalid reusable key"))?;ensure!(suffix.len()==36&&suffix.bytes().all(|b|b.is_ascii_hexdigit()||b==b'-'),"Invalid reusable key");
                let revision=field(definition,"revision",32,true)?;ensure!(revision.parse::<u64>().is_ok_and(|n|n>0),"Invalid reusable revision");
                let source=definition["source"].as_str().ok_or_else(||anyhow!("Missing reusable source"))?;ensure!(source.len()<=250000,"Reusable source too large");
                let v:Value=serde_json::from_str(source)?;ensure!(v["format"]=="architect-composition-v1"&&v["library"]=="architect.native.v1"&&v["frame"]["compositionVersion"]==1&&v["frame"].get("sourceLink").is_none(),"Invalid reusable source");
                ensure!(ancestors.len()<8&&!ancestors.iter().any(|k|k==key),"Cyclic or too deeply nested reusable component");
                ensure!(v["nodes"].as_array().is_some_and(|nodes|!nodes.is_empty()&&nodes.len()<=250&&nodes.iter().all(|n|n.is_object()&&n["componentKey"]!="component.architect-shell"&&n["componentKey"]!="layout.workspace-page"&&n["targetScreen"].as_str().unwrap_or("").is_empty())),"Reusable source must be standalone");
                let mut chain=ancestors.to_vec();chain.push(key.to_owned());
                validate_ui_at(&json!({"ui":{"subtype":"Prototype","key":"prototype.reusable.validation","provenance":"Declared","frames":[v["frame"].clone()],"nodes":v["nodes"].clone(),"initialScreen":v["frame"]["name"].clone()}}),&chain)?;
                node["definition"]=json!({"key":key,"revision":revision,"source":source});
            }
            if let Some(table)=row.get("tableData"){
                ensure!(node["componentKey"]=="component.data-table"&&table.is_object(),"Invalid native table");
                let keys=["id","name","status","category","reference","progress","updated"];
                let mut columns=Vec::new();let mut column_ids=std::collections::HashSet::new();
                for col in model_list(table,"columns",7)?{
                    let id=field(col,"id",32,true)?;ensure!(keys.contains(&id)&&column_ids.insert(id),"Invalid native table column");
                    let mut v=json!({"id":id,"label":field(col,"label",128,true)?});
                    if let Some(numeric)=col.get("numeric"){v["numeric"]=json!(numeric.as_bool().ok_or_else(||anyhow!("Invalid numeric flag"))?);}
                    ensure!(col.as_object().is_some_and(|o|o.keys().all(|k|["id","label","numeric"].contains(&k.as_str()))),"Unexpected table column property");columns.push(v);
                }
                ensure!(!columns.is_empty(),"Table needs a column");
                let mut rows=Vec::new();let mut row_ids=std::collections::HashSet::new();
                for record in model_list(table,"rows",1000)?{
                    ensure!(record.as_object().is_some_and(|o|o.len()==7),"Invalid table row");
                    let id=field(record,"id",512,true)?;ensure!(row_ids.insert(id),"Duplicate native table row");
                    let progress=record["progress"].as_f64().filter(|v|v.is_finite()&&(0.0..=100.0).contains(v)).ok_or_else(||anyhow!("Invalid progress"))?;
                    let updated=record["updated"].as_f64().filter(|v|v.is_finite()&&v.abs()<=8640000000000000.0).ok_or_else(||anyhow!("Invalid timestamp"))?;
                    let mut v=json!({"id":id,"progress":progress,"updated":updated});
                    for key in ["name","status","category","reference"]{ensure!(record[key].is_string(),"Invalid table text");v[key]=ui_text(record,key,512)?;}
                    rows.push(v);
                }
                node["tableData"]=json!({"columns":columns,"rows":rows});
            }
            if let Some(chrome)=row.get("shellChrome"){
                ensure!(node["componentKey"]=="component.architect-shell"&&chrome.is_object(),"Invalid shell data");
                let mut normalized=json!({});let mut project_ids=std::collections::HashSet::new();let mut projects=Vec::new();
                for project in model_list(chrome,"projects",1000)?{
                    let project_id=field(project,"id",128,true)?;ensure!(project_ids.insert(project_id),"Duplicate shell project");
                    projects.push(json!({"id":project_id,"name":field(project,"name",512,true)?}));
                }
                normalized["projects"]=json!(projects);let selected=chrome.get("selectedProjectId").ok_or_else(||anyhow!("Missing selected project"))?;
                ensure!(selected.is_null()||selected.as_str().is_some_and(|id|project_ids.contains(id)),"Unknown selected shell project");normalized["selectedProjectId"]=selected.clone();
                for key in ["moreProjects","busy","ready","backupBusy","mcpActive","remoteActive","darkTheme"]{normalized[key]=json!(chrome[key].as_bool().ok_or_else(||anyhow!("Invalid shell state"))?);}
                for key in ["error","message"]{normalized[key]=ui_text(chrome,key,4096)?;}node["shellChrome"]=normalized;
            }
            if row.get("parentId").is_some(){node["parentId"]=ui_text(row,"parentId",64)?;}
            if row.get("slot").is_some(){node["slot"]=json!(ui_choice(row,"slot",&["body","actions","header","inspector","bottom","status","first","second"])?);}
            for key in ["widthMode","heightMode"]{if row.get(key).is_some(){node[key]=json!(ui_choice(row,key,&["fixed","fill","hug"])?);}}
            if let Some(layout)=row.get("layout"){node["layout"]=studio_layout(layout)?;}
        }
        nodes.push(node);
    }
    if spatial{validate_studio_tree(&nodes)?;validate_ucs_frames(&frames,&nodes)?;}
    let screens:std::collections::HashSet<&str>=if spatial{frames.iter().filter_map(|f|f["name"].as_str()).collect()}else{nodes.iter().filter_map(|n|n["screen"].as_str()).collect()};
    for node in &nodes{let target=node["targetScreen"].as_str().unwrap_or("");ensure!(target.is_empty()||screens.contains(target),"Prototype transition references an unknown screen");}
    let initial=ui.get("initialScreen").and_then(Value::as_str).filter(|s|!s.is_empty()).or_else(||if spatial{frames.first().and_then(|f|f["name"].as_str())}else{nodes.first().and_then(|n|n["screen"].as_str())}).unwrap_or("");
    ensure!(initial.is_empty()||screens.contains(initial),"Invalid initial prototype screen");record["initialScreen"]=json!(initial);
    record["nodes"]=json!(nodes);
    if let Some(src)=ui.get("source"){
        ensure!(subtype=="Prototype"&&record["nodes"].as_array().is_some_and(Vec::is_empty)&&!spatial&&ui.get("externalComposition").is_none()&&src["format"]=="architect-source-v1"&&ui_assets::valid_hash(s(src,"rootHash")?),"Invalid executable source reference");
        record["source"]=src.clone();
    }
    if let Some(library)=ui.get("externalLibrary"){ensure!(subtype=="Design system"&&key=="library.external"&&!spatial&&record["nodes"].as_array().is_some_and(|n|n.is_empty())&&ui.get("externalComposition").is_none(),"Project library requires an exclusive Design system record");record["externalLibrary"]=external_ucs::validate_library(library)?;}
    if let Some(external)=ui.get("externalComposition"){ensure!(subtype=="Prototype"&&!spatial&&record["nodes"].as_array().is_some_and(|n|n.is_empty()),"External UCS requires an exclusive canonical prototype");record["externalComposition"]=external_ucs::validate(external)?;}
    if spatial{record["frames"]=json!(frames);}
    let mut assets=Vec::new();let mut hashes=std::collections::HashSet::new();
    for row in model_list(ui,"assets",usize::MAX)?{
        let hash=s(row,"hash")?;ensure!(ui_assets::valid_hash(hash)&&hashes.insert(hash),"Invalid or duplicate image reference");
        let mut markers=Vec::new();let mut marker_ids=std::collections::HashSet::new();
        for mark in model_list(row,"markers",24)?{
            let i=id(mark,"id")?;ensure!(marker_ids.insert(i),"Duplicate annotation");
            let x=mark["x"].as_f64().ok_or_else(||anyhow!("Invalid annotation x"))?;let y=mark["y"].as_f64().ok_or_else(||anyhow!("Invalid annotation y"))?;
            ensure!((0.0..=100.0).contains(&x)&&(0.0..=100.0).contains(&y),"Annotation outside image");
            markers.push(json!({"id":i,"x":x,"y":y,"label":field(mark,"label",512,true)?,"componentKey":ui_text(mark,"componentKey",128)?}));
        }
        let mut asset=json!({"hash":hash,"caption":ui_text(row,"caption",512)?,"markers":markers});
        if let Some(capture)=row.get("capture"){asset["capture"]=quality_rules::capture_conditions(capture)?;}
        assets.push(asset);
    }
    record["assets"]=json!(assets);
    let mut alternatives=Vec::new();let mut alternative_ids=std::collections::HashSet::new();let mut refs=std::collections::HashSet::new();
    for row in model_list(ui,"alternatives",12)?{
        ensure!(subtype=="Study","Alternatives require a Study");let i=id(row,"id")?;let entity_id=id(row,"entityId")?;let revision=s(row,"revision")?;
        ensure!(revision.parse::<i64>().is_ok_and(|r|r>0)&&alternative_ids.insert(i)&&refs.insert((entity_id,revision)),"Invalid or duplicate alternative revision");
        alternatives.push(json!({"id":i,"entityId":entity_id,"revision":revision,"evaluation":ui_text(row,"evaluation",2048)?}));
    }
    let chosen=ui.get("chosenAlternative").and_then(Value::as_str).unwrap_or("");
    ensure!(chosen.is_empty()||alternative_ids.contains(chosen),"Chosen alternative is not in this study");
    record["alternatives"]=json!(alternatives);record["chosenAlternative"]=json!(chosen);
    if let Some(origin)=ui.get("origin"){
        let source_project=id(origin,"projectId")?;let source_id=id(origin,"id")?;let revision=s(origin,"revision")?;
        ensure!(revision.parse::<i64>().is_ok_and(|r|r>0),"Invalid catalogue origin revision");
        record["origin"]=json!({"projectId":source_project,"id":source_id,"revision":revision,"status":ui_choice(origin,"status",&["Planned","Implemented","Retired"])?});
    }
    if let Some(rule)=ui.get("qualityRule"){
        ensure!(subtype=="Guideline","Quality rules require a UI Guideline");
        record["qualityRule"]=quality_rules::validate(rule)?;
    }
    ensure!(key!="system.foundations"||ui.get("foundations").is_some(),"The project design system requires a Foundations definition");
    if let Some(data)=ui.get("foundations"){
        ensure!(subtype=="Design system"&&key=="system.foundations","Foundations require the project design system");
        crate::intelligence::foundations::validate(data)?;
        record["foundations"]=data.clone();
    }
    result["ui"]=record;
    Ok(result)
}
fn validate_model(kind:&str,a:&Value)->Result<Value>{
    let empty=json!({});let model=a.get("model").filter(|v|!v.is_null()).unwrap_or(&empty);
    let prototype=kind=="UI pattern"&&model["ui"]["subtype"]=="Prototype";
    let project_library=kind=="UI pattern"&&model["ui"]["subtype"]=="Design system"&&(model["ui"].get("externalLibrary").is_some()||model["ui"].get("foundations").is_some()&&model.to_string().len()<=256*1024);
    ensure!(model.is_object()&&(prototype||project_library||serde_json::to_vec(model)?.len()<=16*1024),"Invalid or oversized architecture model");
    let result=match kind{
        "Data entity"|"Event"=>json!({"fields":model_items(model,"fields",64,&["type"],&["description"],Some("required"))?}),
        "Interface"|"Contract"=>json!({"operations":model_items(model,"operations",32,&[],&["protocol","input","output","errors"],None)?}),
        "State machine"=>{
            let states=model_items(model,"states",32,&[],&["description"],None)?;
            let ids=states.iter().map(|v|v["id"].as_str().unwrap()).collect::<std::collections::HashSet<_>>();
            let initial=model.get("initialState").and_then(Value::as_str);
            ensure!(if states.is_empty(){initial.is_none()}else{initial.is_some_and(|s|ids.contains(s))},"Choose a valid initial state");
            let mut transition_ids=std::collections::HashSet::new();let mut triples=std::collections::HashSet::new();let mut transitions=Vec::new();
            for t in model_list(model,"transitions",64)?{
                let i=id(t,"id")?;let from=id(t,"from")?;let to=id(t,"to")?;let trigger=field(t,"trigger",128,true)?.trim();
                ensure!(ids.contains(from)&&ids.contains(to),"Transition references an unknown state");
                ensure!(transition_ids.insert(i)&&triples.insert((from,to,trigger)),"Duplicate transition");
                transitions.push(json!({"id":i,"from":from,"to":to,"trigger":trigger,"guard":match t.get("guard"){None=>"",Some(_)=>field(t,"guard",1024,false)?}}));
            }
            json!({"states":states,"initialState":initial,"transitions":transitions})
        },
        "Technology"=>json!({"version":match model.get("version"){None=>"",Some(_)=>field(model,"version",128,false)?},"role":match model.get("role"){None=>"",Some(_)=>field(model,"role",1024,false)?}}),
        "UI pattern"=>validate_ui(model)?,
        "Component"=>json!({}),
        _=>bail!("Invalid architecture kind")
    };
    ensure!(prototype||project_library||serde_json::to_vec(&result)?.len()<=16*1024,"Architecture model exceeds its byte limit");Ok(result)
}
fn entity_row(r:&Row<'_>)->rusqlite::Result<Value>{
    Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"name":r.get::<_,String>(2)?,
        "kind":r.get::<_,String>(3)?,"status":r.get::<_,String>(4)?,"description":r.get::<_,String>(5)?,
        "revision":r.get::<_,i64>(6)?.to_string(),"archived":r.get::<_,bool>(7)?,"updatedAt":r.get::<_,String>(8)?,"model":parsed_column(r,9)?,"provenance":"Declared"}))
}
fn edge_row(r:&Row<'_>)->rusqlite::Result<Value>{
    let source:Option<String>=r.get(6)?;
    let source=source.map(|s|serde_json::from_str::<Value>(&s).map_err(|e|rusqlite::Error::FromSqlConversionFailure(6,rusqlite::types::Type::Text,Box::new(e)))).transpose()?;
    Ok(json!({"id":r.get::<_,String>(0)?,"projectId":r.get::<_,String>(1)?,"fromId":r.get::<_,String>(2)?,
        "relation":r.get::<_,String>(3)?,"targetKind":r.get::<_,String>(4)?,"targetId":r.get::<_,Option<String>>(5)?,
        "source":source,"rationale":r.get::<_,String>(7)?,"revision":r.get::<_,i64>(8)?.to_string(),
        "archived":r.get::<_,bool>(9)?,"updatedAt":r.get::<_,String>(10)?,"cardinality":parsed_column(r,11)?,"provenance":"Declared"}))
}
pub(super) fn entity(c:&Connection,p:&str,i:&str)->Result<Value>{
    c.query_row(&format!("SELECT {ENTITY} FROM architecture_entities WHERE project_id=? AND id=?"),params![p,i],entity_row)
        .optional()?.ok_or_else(||anyhow!("Architecture entity not found in this project"))
}
pub(super) fn historical_entity(c:&Connection,p:&str,i:&str,revision:&str)->Result<Value>{
    entity(c,p,i)?;let r=revision.parse::<i64>().context("Invalid architecture revision")?;ensure!(r>0,"Invalid architecture revision");
    let snapshot:String=c.query_row("SELECT snapshot FROM architecture_history WHERE project_id=? AND entity_type='entity' AND id=? AND revision=?",params![p,i,r],|row|row.get(0)).optional()?.ok_or_else(||anyhow!("Architecture revision not found"))?;
    Ok(serde_json::from_str(&snapshot)?)
}
pub(super) fn edge(c:&Connection,p:&str,i:&str)->Result<Value>{
    c.query_row(&format!("SELECT {EDGE} FROM architecture_edges WHERE project_id=? AND id=?"),params![p,i],edge_row)
        .optional()?.ok_or_else(||anyhow!("Relationship not found in this project"))
}
fn active(v:&Value)->Result<()>{
    ensure!(v["archived"]==false,"Record is archived; restore it first");Ok(())
}
pub(super) fn root_revision(c:&Connection,p:&str)->Result<String>{
    Ok(c.query_row("SELECT root_revision FROM projects WHERE id=?",[p],|r|r.get::<_,i64>(0))?.to_string())
}
// Copy the existing project-owned immutable model, including its source tree.
pub(crate) fn copy_lab(tx:&Transaction<'_>,p:&str,original:&str,copy:&str,name:&str)->Result<()> {
    let v=entity(tx,p,original)?;
    ensure!(v["kind"]=="UI pattern"&&v["archived"]!=true,"Expected active Lab item");
    let mut model=v["model"].clone();
    let ui=&mut model["ui"];
    let key=ui["key"].as_str().unwrap_or("");
    ensure!(!matches!(key,"library.external"|"system.foundations"),"Reserved system identity");
    let prefix=if key.starts_with("component."){"component"}else if key.starts_with("layout."){"layout"}else{"design"};
    let mut new_key=format!("{prefix}.copy.{copy}");
    if key.starts_with("component.composed.") {
        new_key=format!("component.composed.{copy}");
    } else if let Some(component)=key.strip_prefix("component.") {
        let base=component.strip_prefix("copy.").and_then(|v|v.split_once('.')).filter(|(id,_)|id.len()==36).map_or(component,|(_,k)|k);
        if base.len()+new_key.len()<128 {new_key.push('.');new_key.push_str(base);}
    }
    ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=? AND json_extract(model_json,'$.ui.key')=?)",params![p,new_key],|r|r.get::<_,bool>(0))?,"Lab key already exists");
    ui["key"]=json!(new_key);
    tx.execute(&format!("INSERT INTO architecture_entities(id,project_id,name,kind,status,description,updated_at,model_json) VALUES(?,?,?,'UI pattern','Planned',?,{NOW},?)"),params![copy,p,name,s(&v,"description")?,model.to_string()])?;
    snapshot_record(tx,p,copy,"entity","architecture.entity.created")?;
    Ok(())
}
fn snapshot_record(tx:&Transaction<'_>,p:&str,i:&str,typ:&str,action:&str)->Result<Value>{
    let v=if typ=="entity"{entity(tx,p,i)?}else{edge(tx,p,i)?};
    let revision=s(&v,"revision")?;
    tx.execute("INSERT INTO architecture_history VALUES(?,?,?,?,?)",params![p,typ,i,revision.parse::<i64>()?,v.to_string()])?;
    log(tx,p,i,action,revision)?;Ok(v)
}
// A portable snapshot is evidence of a particular local library revision,
// not permission to invent a component or to resolve another project's data.
fn validate_reusable_references(c:&Connection,p:&str,ui:&Value)->Result<()>{
    let mut verified=std::collections::HashMap::<(String,String),Value>::new();
    let mut pending=model_list(ui,"nodes",usize::MAX)?.iter().filter_map(|node|node.get("definition").cloned()).collect::<Vec<_>>();
    let mut inspected=std::collections::HashSet::<(String,String,String)>::new();
    while let Some(def)=pending.pop(){
        let def=&def;
        let fingerprint=(s(def,"key")?.to_owned(),s(def,"revision")?.to_owned(),s(def,"source")?.to_owned());
        if !inspected.insert(fingerprint){continue;}
        ensure!(inspected.len()<=4096,"Too many distinct reusable definitions");
        let key=s(def,"key")?;let revision=s(def,"revision")?;
        let cache_key=(key.to_owned(),revision.to_owned());
        if !verified.contains_key(&cache_key){
            let target:String=c.query_row("SELECT id FROM architecture_entities WHERE project_id=?1 AND json_extract(model_json,'$.ui.key')=?2",params![p,key],|r|r.get(0)).optional()?.ok_or_else(||anyhow!("Reusable component is not registered in this project: {key}"))?;
            let historical=historical_entity(c,p,&target,revision)?;
            let expected=&historical["model"]["ui"];
            ensure!(expected["key"]==key&&expected["subtype"]=="Prototype"&&expected["frames"].as_array().is_some_and(|v|v.len()==1),"Invalid reusable component revision");
            let mut frame=expected["frames"][0].clone();
            frame.as_object_mut().ok_or_else(||anyhow!("Invalid reusable frame"))?.remove("sourceLink");
            verified.insert(cache_key.clone(),json!({"frames":[frame],"nodes":expected["nodes"].clone()}));
        }
        let source:Value=serde_json::from_str(s(def,"source")?)?;
        let normalized=validate_ui(&json!({"ui":{"subtype":"Prototype","key":"prototype.reusable.verify","provenance":"Declared","frames":[source["frame"].clone()],"nodes":source["nodes"].clone(),"initialScreen":source["frame"]["name"].clone()}}))?;
        let normalized=&normalized["ui"];
        pending.extend(model_list(normalized,"nodes",usize::MAX)?.iter().filter_map(|node|node.get("definition").cloned()));
        ensure!(verified[&cache_key]["frames"]==normalized["frames"]&&verified[&cache_key]["nodes"]==normalized["nodes"],"Reusable component snapshot differs from its registered revision: {key} r{revision}");
    }
    Ok(())
}
fn save_entity(c:&mut Connection,p:&str,a:&Value)->Result<Value>{save_entity_at(c,p,a,false)}
fn save_entity_at(c:&mut Connection,p:&str,a:&Value,map_position:bool)->Result<Value>{
    let tx=c.transaction()?;
    let value=save_entity_at_in(&tx,p,a,map_position)?;
    tx.commit()?;
    Ok(value)
}
pub(crate) fn save_entity_at_in(tx:&Transaction<'_>,p:&str,a:&Value,map_position:bool)->Result<Value>{
    let i=id(a,"id")?;let name=field(a,"name",256,true)?.trim();
    let kind=s(a,"kind")?;ensure!(KINDS.contains(&kind),"Invalid architecture kind");
    let model=validate_model(kind,a)?.to_string();
    let status=s(a,"status")?;ensure!(["Planned","Implemented","Retired"].contains(&status),"Invalid lifecycle status");
    let description=field(a,"description",16*1024,false)?;
    get_project(tx,p)?;
    let validated:Value=serde_json::from_str(&model)?;
    // Only the source transaction may attach or replace the immutable tree.
    let previous:Option<String>=tx.query_row("SELECT json_extract(model_json,'$.ui.source') FROM architecture_entities WHERE project_id=? AND id=?",params![p,i],|r|r.get(0)).optional()?.flatten();
    let previous=previous.map(|s|serde_json::from_str::<Value>(&s)).transpose()?;
    ensure!(previous.as_ref()==validated["ui"].get("source"),"Use a source edit to create or change an executable prototype");
    external_ucs::scope(&validated["ui"],p)?;
    external_ucs::registered_library(tx,p,i,&validated["ui"])?;
    validate_reusable_references(tx,p,&validated["ui"])?;
    for item in model_list(&validated["ui"], "assets", usize::MAX)? {
        let hash = s(item, "hash")?;
        if ui_assets::exists(tx, p, hash)? { continue; }
        // Metadata-only transfers preserve references on the imported entity.
        let retained: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM architecture_entities e, json_each(e.model_json,'$.ui.assets') a
              WHERE e.project_id=?1 AND e.id=?2 AND json_extract(a.value,'$.hash')=?3)",
            params![p, i, hash], |row| row.get(0),
        )?;
        ensure!(retained, "Reference image not found in this project");
    }
    for item in model_list(&validated["ui"],"alternatives",12)?{
        let target=id(item,"entityId")?;ensure!(target!=i,"A study cannot reference itself as an alternative");
        let ref_entity=historical_entity(tx,p,target,s(item,"revision")?)?;
        ensure!(ref_entity["model"]["ui"]["subtype"]=="Prototype","A study alternative must reference a saved prototype revision");
    }
    if let Some(key)=validated["ui"]["key"].as_str(){
        let duplicate:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=?1 AND id<>?2 AND json_extract(model_json,'$.ui.key')=?3)",params![p,i,key],|r|r.get(0))?;
        ensure!(!duplicate,"Canonical UI/UX key already exists in this project");
    }
    let action=if a.get("revision").map_or(true,Value::is_null){
        tx.execute(&format!("INSERT INTO architecture_entities(id,project_id,name,kind,status,description,updated_at,model_json) VALUES(?,?,?,?,?,?,{NOW},?)"),params![i,p,name,kind,status,description,model])?;
        "architecture.entity.created"
    }else{
        let old=entity(tx,p,i)?;
        if old["model"]["ui"]["key"].as_str().is_some_and(|k|k.starts_with("component.composed.")||k.starts_with("component.external-composed.")||k=="library.external"||k=="system.foundations"){ensure!(old["model"]["ui"]["key"]==validated["ui"]["key"],"Reusable component identity cannot change");}
        if old["kind"]!=kind{
            let incompatible:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_edges WHERE project_id=?1 AND archived=0 AND ((cardinality_json IS NOT NULL AND (from_id=?2 OR (target_kind='entity' AND target_id=?2)) AND ?3<>'Data entity') OR (target_kind='entity' AND target_id=?2 AND relation IN ('produces','consumes') AND ?3<>'Event')))",params![p,i,kind],|r|r.get(0))?;
            ensure!(!incompatible,"Archive incompatible relationships before changing entity type");
        }
        ensure!(tx.execute(&format!("UPDATE architecture_entities SET name=?,kind=?,status=?,description=?,model_json=?,revision=revision+1,updated_at={NOW} WHERE id=? AND project_id=? AND revision=? AND archived=0"),params![name,kind,status,description,model,i,p,rev(a)?])?==1,"Entity changed or archived; reload");
        "architecture.entity.updated"
    };
    if map_position{ensure!(kind!="UI pattern"&&action=="architecture.entity.created","Map creation requires a new structural entity");graph_map::insert_position(tx,p,i,a)?;}
    let v=snapshot_record(tx,p,i,"entity",action)?;Ok(v)
}
fn cycle(c:&Connection,p:&str,from:&str,to:&str,excluding:&str)->Result<bool>{
    if c.query_row("PRAGMA user_version",[],|row|row.get::<_,i64>(0))? >= 27 {
        return intelligence::containment_cycle(c,p,"entity",from,"entity",to,excluding);
    }
    // UNION, not UNION ALL: terminate even if an old database contains a cycle.
    Ok(c.query_row("WITH RECURSIVE descendants(id) AS (
        SELECT ?1 UNION SELECT e.target_id FROM architecture_edges e JOIN descendants d ON e.from_id=d.id
        WHERE e.project_id=?2 AND e.target_kind='entity' AND e.relation='contains' AND e.archived=0 AND e.id<>?3
      ) SELECT EXISTS(SELECT 1 FROM descendants WHERE id=?4)",params![to,p,excluding,from],|r|r.get(0))?)
}
pub(super) fn external_target(c:&Connection,p:&str,kind:&str,i:&str)->Result<Value>{
    let value=match kind{
        "document"=>c.query_row("SELECT id,title,archived FROM documents WHERE project_id=? AND id=?",params![p,i],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"archived":r.get::<_,bool>(2)?,"kind":"Document"}))).optional()?,
        "section"=>c.query_row("SELECT s.id,s.title,s.archived OR d.archived,d.id,d.title FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=? AND s.id=?",params![p,i],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"archived":r.get::<_,bool>(2)?,"documentId":r.get::<_,String>(3)?,"documentTitle":r.get::<_,String>(4)?,"kind":"Section"}))).optional()?,
        "work"=>c.query_row("SELECT id,title,status,number FROM work_items WHERE project_id=? AND id=?",params![p,i],|r|{let status:String=r.get(2)?;Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"archived":status=="Archived","kind":"Work item","status":status,"workId":format!("W-{:04}",r.get::<_,i64>(3)?)}))}).optional()?,
        _=>bail!("Invalid external target kind")
    };value.ok_or_else(||anyhow!("Target not found in this project"))
}
pub(super) fn external_candidates(c:&Connection,p:&str,a:&Value)->Result<Value>{
    get_project(c,p)?;let kind=s(a,"targetKind")?;let q=crate::fold_search_text(field(a,"query",512,false)?.trim());let(l,o)=page(a);let l=l.min(30);
    let work_sql;
    let sql=match kind{
        "document"=>"SELECT id,title,'' FROM documents WHERE project_id=?1 AND archived=0 AND (?2='' OR search_text_contains(title||' '||summary,?2)) ORDER BY title,id LIMIT ?3 OFFSET ?4",
        "section"=>"SELECT s.id,s.title,d.title FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=?1 AND d.archived=0 AND s.archived=0 AND (?2='' OR search_text_contains(s.title||' '||d.title,?2)) ORDER BY d.title,s.title,s.id LIMIT ?3 OFFSET ?4",
        "work"=>{
            work_sql=format!("SELECT id,title,status FROM work_items WHERE project_id=?1 AND status<>'Archived' {} LIMIT ?3 OFFSET ?4",collaboration::work_search(&q));
            &work_sql
        },
        _=>bail!("Invalid external target kind")
    };
    let mut st=c.prepare(sql)?;
    let items=st.query_map(params![p,q,l+1,o],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"detail":r.get::<_,String>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(paged(items,l,o))
}
fn validate_target(c:&Connection,p:&str,from:&str,relation:&str,kind:&str,target:Option<&str>,excluding:&str)->Result<()>{
    active(&entity(c,p,from)?)?;
    match kind{
        "entity"=>{
            ensure!(["contains","depends-on","implements","exposes","uses","relates-to","produces","consumes","applies-to","alternative-to","derived-from","illustrates","supersedes","conforms-to"].contains(&relation),"Invalid entity relationship");
            let to=target.ok_or_else(||anyhow!("Target required"))?;
            ensure!(from!=to,"Self relationships are not supported");
            let target=entity(c,p,to)?;active(&target)?;
            if ["applies-to","alternative-to","derived-from","illustrates","supersedes","conforms-to"].contains(&relation){ensure!(entity(c,p,from)?["kind"]=="UI pattern"&&target["kind"]=="UI pattern","UI/UX relationship requires UI pattern endpoints");}
            if ["produces","consumes"].contains(&relation){ensure!(target["kind"]=="Event","Producer/consumer target must be an Event");}
            if relation=="contains"{ensure!(!cycle(c,p,from,to,excluding)?,"Containment would create a cycle");}
        },
        "note"=>{
            ensure!(["documents","justified-by","requires","relates-to"].contains(&relation),"Invalid Knowledge relationship");
            active(&get_note(c,p,target.ok_or_else(||anyhow!("Target required"))?)?)?;
        },
        "document"|"section"|"work"=>{
            ensure!(match kind{"work"=>["implements","requires","relates-to"].contains(&relation),_=>["documents","specifies","relates-to"].contains(&relation)},"Invalid external relationship");
            active(&external_target(c,p,kind,target.ok_or_else(||anyhow!("Target required"))?)?)?;
        },
        "source"=>ensure!(relation=="evidence"&&target.is_none(),"Invalid source relationship"),
        _=>bail!("Invalid target kind")
    }
    Ok(())
}
fn cardinality(c:&Connection,p:&str,from:&str,kind:&str,target:Option<&str>,relation:&str,value:Option<&Value>)->Result<Option<String>>{
    let Some(value)=value.filter(|v|!v.is_null())else{return Ok(None)};
    ensure!(kind=="entity"&&relation=="relates-to","Cardinality requires an entity association");
    let to=target.ok_or_else(||anyhow!("Target required"))?;
    ensure!(entity(c,p,from)?["kind"]=="Data entity"&&entity(c,p,to)?["kind"]=="Data entity","Cardinality applies to two data entities");
    let left=s(value,"from")?;let right=s(value,"to")?;
    let allowed=["0..1","1","0..*","1..*"];
    ensure!(allowed.contains(&left)&&allowed.contains(&right),"Invalid cardinality");
    Ok(Some(json!({"from":left,"to":right}).to_string()))
}
fn reference_exists(c:&Connection,p:&str,from:&str,src:&str)->Result<bool> {
    Ok(c.query_row("SELECT EXISTS(SELECT 1 FROM architecture_edges WHERE project_id=? AND from_id=? AND target_kind='source' AND source_json=? AND archived=0)",params![p,from,src],|r|r.get(0))?)
}
// The active relationship indexes apply both to new links and to restored links.
// Keep primary-key conflicts and other database failures distinct.
fn relationship_error(error: rusqlite::Error) -> anyhow::Error {
    match error {
        rusqlite::Error::SqliteFailure(code, _) if code.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE => {
            anyhow!("Relationship already exists")
        }
        other => other.into(),
    }
}
fn create_edge(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let tx=c.transaction()?;
    let value=create_edge_in(&tx,p,a)?;
    tx.commit()?;
    Ok(value)
}
pub(crate) fn create_edge_in(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"id")?;let from=id(a,"fromId")?;let relation=s(a,"relation")?;
    let kind=s(a,"targetKind")?;let rationale=field(a,"rationale",2048,false)?;
    let target=if kind=="source"{None}else{Some(id(a,"targetId")?)};
    // Source capture reads only the explicitly selected indexed file and checks
    // its fingerprint. No source body or absolute root is saved in authored data.
    let mut source=if kind=="source"{Some(repository::capture_reference(tx,p,a.get("source").ok_or_else(||anyhow!("Source required"))?)?)}else{None};
    validate_target(tx,p,from,relation,kind,target,i)?;
    let multiplicity=cardinality(tx,p,from,kind,target,relation,a.get("cardinality"))?;
    if let Some(v)=source.as_mut(){v["rootRevision"]=json!(root_revision(tx,p)?);}
    let encoded=source.map(|v|v.to_string());
    if let Some(src)=&encoded{
        ensure!(!reference_exists(tx,p,from,src)?,"This source reference already exists");
    }
    tx.execute(&format!("INSERT INTO architecture_edges(id,project_id,from_id,relation,target_kind,target_id,source_json,rationale,updated_at,cardinality_json) VALUES(?,?,?,?,?,?,?,?,{NOW},?)"),
        params![i,p,from,relation,kind,target,encoded,rationale,multiplicity]).map_err(relationship_error)?;
    let v=snapshot_record(tx,p,i,"edge","architecture.edge.created")?;Ok(v)
}
fn archive(c:&mut Connection,p:&str,a:&Value,typ:&str,archived:bool)->Result<Value>{
    let tx=c.transaction()?;
    let value=archive_in(&tx,p,a,typ,archived)?;
    tx.commit()?;
    Ok(value)
}
pub(crate) fn archive_in(tx:&Transaction<'_>,p:&str,a:&Value,typ:&str,archived:bool)->Result<Value>{
    let i=id(a,"id")?;let expected=rev(a)?;
    if typ=="edge"&&!archived{
        let e=edge(tx,p,i)?;
        validate_target(tx,p,s(&e,"fromId")?,s(&e,"relation")?,s(&e,"targetKind")?,e["targetId"].as_str(),i)?;
        cardinality(tx,p,s(&e,"fromId")?,s(&e,"targetKind")?,e["targetId"].as_str(),s(&e,"relation")?,e.get("cardinality"))?;
    }
    // Archive never cascades. Related rows retain IDs and history; callers see
    // inactive endpoints explicitly. A contains edge remains cycle-relevant.
    let table=if typ=="entity"{"architecture_entities"}else{"architecture_edges"};
    let updated = tx.execute(&format!("UPDATE {table} SET archived=?,revision=revision+1,updated_at={NOW} WHERE project_id=? AND id=? AND revision=? AND archived<>?"),params![archived,p,i,expected,archived]);
    let count = if typ == "edge" && !archived { updated.map_err(relationship_error)? } else { updated? };
    ensure!(count==1,"Record changed or is already in that state; reload");
    let action=format!("architecture.{typ}.{}",if archived{"archived"}else{"restored"});
    let v=snapshot_record(tx,p,i,typ,&action)?;Ok(v)
}
fn edit_edge(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    let tx=c.transaction()?;
    let value=edit_edge_in(&tx,p,a)?;
    tx.commit()?;
    Ok(value)
}
pub(crate) fn edit_edge_in(tx:&Transaction<'_>,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"id")?;let expected=rev(a)?;let rationale=field(a,"rationale",2048,false)?;

    let old=edge(tx,p,i)?;
    let value=a.get("cardinality").or_else(||old.get("cardinality"));
    let multiplicity=cardinality(tx,p,s(&old,"fromId")?,s(&old,"targetKind")?,old["targetId"].as_str(),s(&old,"relation")?,value)?;
    ensure!(tx.execute(&format!("UPDATE architecture_edges SET rationale=?,cardinality_json=?,revision=revision+1,updated_at={NOW} WHERE id=? AND project_id=? AND revision=? AND archived=0"),params![rationale,multiplicity,i,p,expected])?==1,"Relationship changed or archived; reload");
    let v=snapshot_record(tx,p,i,"edge","architecture.edge.updated")?;Ok(v)
}
fn model_collection(kind: &str) -> Option<&'static str> {
    match kind {
        "Data entity" | "Event" => Some("fields"),
        "Interface" | "Contract" => Some("operations"),
        "State machine" => Some("states"),
        _ => None,
    }
}

// The search predicate sees the whole serialized model. Point to one addressable
// item, never to a JSON key or a match in an unrelated part of the record.
fn model_match(entity: &Value, query: &str) -> Option<Value> {
    let field = model_collection(entity["kind"].as_str()?)?;
    if query.is_empty() || entity["name"].as_str()?.eq_ignore_ascii_case(query) { return None; }
    let query = query.to_ascii_lowercase();
    let contains = |s: &str| s.to_ascii_lowercase().contains(&query);
    let mut best = None;
    let mut count = 0;
    for row in entity["model"][field].as_array()? {
        let name = row["name"].as_str()?;
        let (rank, property) = if row["id"].as_str()?.eq_ignore_ascii_case(&query) {
            (0, "id")
        } else if name.eq_ignore_ascii_case(&query) {
            (0, "name")
        } else if contains(name) {
            (1, "name")
        } else if let Some((key, _)) = row.as_object()?.iter().find(|(k, v)|
            k.as_str() != "id" && k.as_str() != "name" && v.as_str().is_some_and(contains)) {
            (2, key.as_str())
        } else {
            continue;
        };
        count += 1;
        if best.is_none_or(|(priority, _, _)| rank < priority) {
            best = Some((rank, name, property));
        }
    }
    let (_, name, property) = best?;
    let mut hint = json!({"field":field,"itemName":name,"property":property});
    if count > 1 { hint["more"] = json!(true); }
    Some(hint)
}

fn list(c:&Connection,p:&str,a:&Value)->Result<Value>{
    list_entities(c,p,a,false)
}
fn list_entities(c:&Connection,p:&str,a:&Value,include_model_matches:bool)->Result<Value>{
    get_project(c,p)?;let(l,o)=page(a);let l=l.min(30);
    let query=a.get("query").and_then(Value::as_str).unwrap_or("").trim();ensure!(query.len()<=512,"Search too long");
    let archived=a.get("archived").and_then(Value::as_bool).unwrap_or(false);
    let domain=a.get("domain").and_then(Value::as_str).unwrap_or("all");ensure!(["all","model","ui"].contains(&domain),"Invalid architecture domain");
    let kind=a.get("entityKind").and_then(Value::as_str).unwrap_or("");
    ensure!(kind.is_empty()||KINDS.contains(&kind),"Invalid architecture kind");
    let ui_references_only=a.get("uiReferencesOnly").and_then(Value::as_bool).unwrap_or(false);
    let subtype=a.get("subtype").and_then(Value::as_str).unwrap_or("");ensure!(subtype.is_empty()||UI_TYPES.contains(&subtype),"Invalid UI/UX subtype");
    let facet=|key:&str|a.get(key).and_then(Value::as_str).unwrap_or("");
    let (surface,task,state,viewport,modality)=(facet("surface"),facet("task"),facet("state"),facet("viewport"),facet("modality"));
    ensure!([surface,task,state,viewport,modality].iter().all(|s|s.len()<=512),"Facet too long");
    // Match the model's JSON encoding first. Only escaped queries need a
    // decoded check, since a trailing backslash plus a JSON delimiter can
    // otherwise look like a literal quote. Filter before LIMIT and OFFSET.
    let encoded = serde_json::to_string(query)?;
    let model_query = &encoded[1..encoded.len()-1];
    let mut st=c.prepare(&format!("SELECT {ENTITY} FROM architecture_entities WHERE project_id=?1 AND archived=?2 AND (?3='' OR id=?3 COLLATE NOCASE OR instr(lower(name||' '||description),lower(?3))>0
          OR (instr(lower(model_json),lower(?16))>0 AND (?3=?16 OR EXISTS (
              SELECT 1 FROM json_tree(model_json) v WHERE v.type='text' AND instr(lower(v.atom),lower(?3))>0)))
          OR (?15<>'[]' AND EXISTS (SELECT 1 FROM json_each(?15) f WHERE instr(lower(name||' '||description),f.value)>0)))
      AND (?4='all' OR (?4='ui' AND kind='UI pattern') OR (?4='model' AND kind<>'UI pattern'))
      AND (?5='' OR (kind='UI pattern' AND COALESCE(json_extract(model_json,'$.ui.subtype'),'Pattern')=?5))
      AND ((?6='' AND ?7='' AND ?8='' AND ?9='' AND ?10='') OR (kind='UI pattern' AND EXISTS(SELECT 1 FROM json_each(model_json,'$.ui.scenarios') s WHERE
      (?6='' OR COALESCE(json_extract(s.value,'$.surface'),'')='' OR lower(json_extract(s.value,'$.surface'))=lower(?6))
      AND (?7='' OR COALESCE(json_extract(s.value,'$.task'),'')='' OR lower(json_extract(s.value,'$.task'))=lower(?7))
      AND (?8='' OR COALESCE(json_extract(s.value,'$.state'),'')='' OR lower(json_extract(s.value,'$.state'))=lower(?8))
      AND (?9='' OR COALESCE(json_extract(s.value,'$.viewport'),'')='' OR lower(json_extract(s.value,'$.viewport'))=lower(?9))
      AND (?10='' OR COALESCE(json_extract(s.value,'$.modality'),'')='' OR lower(json_extract(s.value,'$.modality'))=lower(?10)))))
      AND (?11='' OR kind=?11)
      AND (NOT ?12 OR (kind='UI pattern' AND (COALESCE(json_extract(model_json,'$.ui.subtype'),'Pattern') NOT IN ('Study','Prototype') OR json_extract(model_json,'$.ui.source.component')=1)))
      ORDER BY CASE WHEN ?3<>'' AND json_extract(model_json,'$.ui.key')=?3 THEN 0 WHEN id=?3 COLLATE NOCASE OR name=?3 COLLATE NOCASE THEN 0 ELSE 1 END,CASE WHEN status='Retired' THEN 1 ELSE 0 END,name COLLATE NOCASE,id LIMIT ?13 OFFSET ?14"))?;
    let mut rows=st.query_map(params![p,archived,query,domain,subtype,surface,task,state,viewport,modality,kind,ui_references_only,l+1,o,serde_json::to_string(&context::query::concept_forms(query))?,model_query],entity_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    for v in &mut rows{
        let description=v["description"].as_str().unwrap_or("");let short=context::clip(description,320).to_owned();v["description"]=json!(short);
        if v["kind"]=="UI pattern"{
            v["uiSubtype"]=json!(v["model"]["ui"]["subtype"].as_str().unwrap_or("Pattern"));v["uiKey"]=v["model"]["ui"]["key"].clone();
            if v["model"]["ui"]["source"]["component"]==true {v["uiSourceComponent"]=json!(true); }
            let supplied=[("surface",surface),("task",task),("state",state),("viewport",viewport),("modality",modality)];
            let matching=model_list(&v["model"]["ui"],"scenarios",24)?.iter().filter(|r|supplied.iter().all(|(k,f)|{let r=r[*k].as_str().unwrap_or("");f.is_empty()||r.is_empty()||r.eq_ignore_ascii_case(f)})).map(|r|json!({"directive":r["directive"],"context":context::clip(r["context"].as_str().unwrap_or(""),128)})).take(4).collect::<Vec<_>>();
            v["usageMatches"]=json!(matching);
        }
        if include_model_matches {
            if let Some(hint) = model_match(v,query) { v["modelMatch"] = hint; }
        }
        v.as_object_mut().unwrap().remove("model");
    }
    Ok(paged(rows,l,o))
}
fn decorate(c:&Connection,p:&str,mut e:Value)->Result<Value>{
    let from=entity(c,p,s(&e,"fromId")?)?;e["from"]=json!({"id":from["id"],"name":from["name"],"kind":from["kind"],"archived":from["archived"]});
    match s(&e,"targetKind")?{
        "entity"=>{let v=entity(c,p,s(&e,"targetId")?)?;e["target"]=json!({"id":v["id"],"name":v["name"],"kind":v["kind"],"archived":v["archived"]});},
        "note"=>{let v=c.query_row("SELECT id,title,kind,archived FROM notes WHERE project_id=? AND id=?",params![p,s(&e,"targetId")?],|r|Ok(json!({"id":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"archived":r.get::<_,bool>(3)?})))?;e["target"]=v;},
        "document"|"section"|"work"=>{let v=external_target(c,p,s(&e,"targetKind")?,s(&e,"targetId")?)?;e["target"]=v;},
        "source"=>{e["attachmentChanged"]=json!(e["source"]["rootRevision"]!=root_revision(c,p)?);},
        _=>bail!("Invalid stored relationship")
    }
    Ok(e)
}
fn edges(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"entityId")?;entity(c,p,i)?;
    let(l,o)=page(a);let l=l.min(20);let archived=a.get("archived").and_then(Value::as_bool).unwrap_or(false);
    let mut st=c.prepare(&format!("SELECT {EDGE} FROM architecture_edges WHERE project_id=? AND archived=? AND (from_id=? OR (target_kind='entity' AND target_id=?)) ORDER BY relation,id LIMIT ? OFFSET ?"))?;
    let rows=st.query_map(params![p,archived,i,i,l+1,o],edge_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    let items=rows.into_iter().map(|e|decorate(c,p,e)).collect::<Result<Vec<_>>>()?;
    Ok(paged(items,l,o))
}
fn inspect_source(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let e=edge(c,p,id(a,"id")?)?;active(&e)?;
    ensure!(e["targetKind"]=="source","Relationship is not a source reference");
    if e["source"]["rootRevision"]!=root_revision(c,p)?{return Ok(json!({"state":"attachment-changed","source":e["source"]}));}
    repository::inspect_reference(c,p,&e["source"],a.get("offset").and_then(Value::as_u64))
}

// Model-facing views deliberately filter before paging. Authored architecture
// sharing does not implicitly grant access to private Knowledge or source paths.
fn compact_entity(v:&Value)->Value{
    json!({"id":v["id"],"name":v["name"],"kind":v["kind"],"status":v["status"],"revision":v["revision"],
      "descriptionExcerpt":context::clip(v["description"].as_str().unwrap_or(""),240),"uiSubtype":v.get("uiSubtype").or_else(||v.pointer("/model/ui/subtype")),"uiKey":v.get("uiKey").or_else(||v.pointer("/model/ui/key")),"usageMatches":v.get("usageMatches"),"provenance":"Declared"})
}
// Choose the page before adding hints so a tight budget cannot displace a hit
// or change its continuation. Used by both dedicated and project search.
pub(super) fn with_model_matches<'a>(mut page: Value, budget: usize,
    hints: impl IntoIterator<Item=(&'a str, usize, Value)>) -> Result<Value> {
    let mut hints = hints.into_iter().peekable();
    if hints.peek().is_none() { return Ok(page); }
    // Measure the full envelope once. Only the escaped bytes of this item change.
    let mut spare = budget.saturating_sub(context::wire_size(&page)?);
    for (section, i, hint) in hints {
        if spare == 0 { break; }
        let Some(item) = page[section].get_mut(i) else { continue; };
        let before = context::wire_size(item)?;
        item["modelMatch"] = hint;
        let cost = context::wire_size(item)?.saturating_sub(before);
        if cost <= spare {
            spare -= cost;
        } else {
            item.as_object_mut().unwrap().remove("modelMatch");
        }
    }
    Ok(page)
}
fn shared_search(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let q=field(a,"query",512,false)?;ensure!(!q.trim().is_empty()||["subtype","surface","task","state","viewport","modality"].iter().any(|k|a.get(*k).and_then(Value::as_str).is_some_and(|v|!v.is_empty())),"Use a targeted architecture query or UI/UX facet");
    let mut req=a.clone();let archived=a["archived"].as_bool().unwrap_or(false);ensure!(!archived||a["architectureWrite"]==true,"Archived records require architecture write sharing");req["archived"]=json!(archived);req["limit"]=json!(a.get("limit").and_then(Value::as_i64).unwrap_or(5).clamp(1,20));
    let r=list_entities(c,p,&req,true)?;let(_,offset)=page(&req);
    let rows = r["items"].as_array().unwrap();
    let items = rows.iter().map(|row| {
        let mut item = compact_entity(row);
        if item["kind"] != "UI pattern" {
            item.as_object_mut().unwrap().retain(|_, value| !value.is_null());
        }
        item
    }).collect();
    let result=shared_page(a,items,r["nextOffset"].is_number(),offset,json!({"projectId":p,"provenance":"Declared"}))?;
    let hints=rows.iter().enumerate().filter_map(|(i,row)| Some(("items",i,row.get("modelMatch")?.clone())));
    with_model_matches(result,context::budget(a),hints)
}
// Page through screens or elements without sending the entire prototype.
fn prototype_read(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let i=id(a,"id")?;let current=entity(c,p,i)?;active(&current)?;
    let v=if a["historical"]==true{historical_entity(c,p,i,s(a,"revision")?)?}else{current};
    if let Some(revision)=a["revision"].as_str(){ensure!(v["revision"]==revision,"Prototype changed; reload");}
    let ui=&v["model"]["ui"];
    if let Some(src)=ui.get("source"){return context::bounded(json!({"id":i,"revision":v["revision"],"source":src,"readTool":"read_prototype_source"}),context::budget(a));}
    if ui.get("externalLibrary").is_some()||ui.get("externalComposition").is_some(){return external_ucs::read_mcp(a,&v);}
    ensure!(ui["subtype"]=="Prototype","Choose a Prototype");
    let section=a["section"].as_str().unwrap_or("frames");let (_,offset)=page(a);
    ensure!(offset==0||a["revision"]==v["revision"],"Supply exact revision for continuation");
    let nodes=ui["nodes"].as_array().ok_or_else(||anyhow!("Invalid prototype nodes"))?;
    let frames=ui["frames"].as_array();
    let mut legacy_names=Vec::new();let mut seen=std::collections::HashSet::new();
    if frames.is_none(){for n in nodes{let name=n["screen"].as_str().unwrap_or("Main");if seen.insert(name){legacy_names.push(name);}}if legacy_names.is_empty(){legacy_names.push("Main");}}
    let items:Vec<Value>=match section{
        "frames"=>if let Some(frames)=frames{frames.clone()}else{legacy_names.iter().map(|name|json!({"name":name,"legacy":true})).collect()},
        "nodes"=>{let screen=s(a,"screen")?;ensure!(frames.is_some_and(|f|f.iter().any(|f|f["name"]==screen))||legacy_names.contains(&screen),"Unknown screen");nodes.iter().filter(|n|n["screen"].as_str().unwrap_or("Main")==screen).cloned().collect()},
        _=>bail!("Choose frames or nodes")
    };
    let limit=a["limit"].as_u64().unwrap_or(20).clamp(1,100) as usize;
    let total=items.len();let start=(offset as usize).min(total);let end=(start+limit).min(total);
    shared_page(a,items[start..end].to_vec(),end<total,offset,json!({"id":i,"revision":v["revision"],"section":section,"initialScreen":ui["initialScreen"],"total":total,"spatial":frames.is_some()}))
}
// Atomic, exact-revision changes; the regular validator still checks geometry and links.
fn prototype_edit(c:&mut Connection,p:&str,a:&Value)->Result<Value>{
    ensure!(a["architectureWrite"]==true,"Architecture write sharing not enabled");
    let i=id(a,"id")?;let mut v=entity(c,p,i)?;active(&v)?;ensure!(v["revision"]==s(a,"revision")?,"Prototype changed; reload");
    let ui=&mut v["model"]["ui"];ensure!(ui["subtype"]=="Prototype","Choose a Prototype");
    ensure!(ui.get("source").is_none(),"Use edit_prototype_source for an executable prototype");
    let ops=a["operations"].as_array().ok_or_else(||anyhow!("Operations must be an array"))?;ensure!(!ops.is_empty(),"No operations");
    if ui.get("externalComposition").is_some()||ops.first().is_some_and(|op|op["op"]=="useProjectLibrary"){
        external_ucs::edit_mcp(c,p,ui,ops)?;
        let saved=save_entity(c,p,&v)?;
        return Ok(json!({"saved":true,"id":saved["id"],"revision":saved["revision"],"projectId":p,"kind":"UI pattern"}));
    }
    if ui["frames"].as_array().is_none(){
        ensure!(ui["nodes"].as_array().is_some_and(|n|n.is_empty()),"Convert legacy prototype in Studio before incremental editing");
        ui["frames"]=json!([]);ui["initialScreen"]=json!("");
    }
    for op in ops{
        match s(op,"op")?{
            "putFrame"=>{
                let frame=op.get("frame").ok_or_else(||anyhow!("Frame required"))?;let name=s(frame,"name")?;
                let frames=ui["frames"].as_array_mut().unwrap();
                if let Some(slot)=frames.iter_mut().find(|f|f["name"]==name){*slot=frame.clone();}else{frames.push(frame.clone());}
                if ui["initialScreen"].as_str().unwrap_or("").is_empty(){ui["initialScreen"]=json!(name);}
            },
            "renameFrame"=>{
                let from=s(op,"name")?;let to=s(op,"newName")?;let frames=ui["frames"].as_array_mut().unwrap();
                ensure!(!frames.iter().any(|f|f["name"]==to),"Screen already exists");
                let f=frames.iter_mut().find(|f|f["name"]==from).ok_or_else(||anyhow!("Unknown screen"))?;f["name"]=json!(to);
                for n in ui["nodes"].as_array_mut().unwrap(){if n["screen"]==from{n["screen"]=json!(to);}if n["targetScreen"]==from{n["targetScreen"]=json!(to);}}
                if ui["initialScreen"]==from{ui["initialScreen"]=json!(to);}
            },
            "removeFrame"=>{
                let name=s(op,"name")?;let frames=ui["frames"].as_array_mut().unwrap();
                ensure!(frames.iter().any(|f|f["name"]==name),"Unknown screen");
                frames.retain(|f|f["name"]!=name);
                let next=frames.first().map(|f|f["name"].clone()).unwrap_or(json!(""));
                let nodes=ui["nodes"].as_array_mut().unwrap();nodes.retain(|n|n["screen"]!=name);
                for n in nodes{if n["targetScreen"]==name{n["targetScreen"]=json!("");}}
                if ui["initialScreen"]==name{ui["initialScreen"]=next;}
            },
            "putNode"=>{
                let node=op.get("node").ok_or_else(||anyhow!("Node required"))?;let node_id=id(node,"id")?;
                let nodes=ui["nodes"].as_array_mut().unwrap();if let Some(slot)=nodes.iter_mut().find(|n|n["id"]==node_id){*slot=node.clone();}else{nodes.push(node.clone());}
            },
            "removeNode"=>{let node_id=id(op,"nodeId")?;let nodes=ui["nodes"].as_array_mut().unwrap();let len=nodes.len();let mut remove=std::collections::HashSet::from([node_id.to_string()]);loop{let before=remove.len();for n in nodes.iter(){if n["parentId"].as_str().is_some_and(|p|remove.contains(p)){remove.insert(n["id"].as_str().unwrap().to_string());}}if remove.len()==before{break;}}nodes.retain(|n|!remove.contains(n["id"].as_str().unwrap()));ensure!(nodes.len()<len,"Unknown element");},
            "setInitial"=>{ui["initialScreen"]=json!(s(op,"name")?);},
            _=>bail!("Unknown prototype edit operation")
        }
    }
    ensure!(ui["frames"].as_array().is_some_and(|f|!f.is_empty()),"A spatial prototype needs at least one screen");
    let saved=save_entity(c,p,&v)?;
    Ok(json!({"saved":true,"id":saved["id"],"revision":saved["revision"],"projectId":p,"kind":"UI pattern"}))
}
fn shared_get(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let current=entity(c,p,id(a,"id")?)?;if current["archived"]==true{ensure!(a["architectureWrite"]==true&&a["archived"]==true,"Record is archived; restore it first");}
    let e=if a["historical"].as_bool().unwrap_or(false){historical_entity(c,p,id(a,"id")?,s(a,"revision")?)?}else{current};
    if let Some(rev)=a.get("revision").and_then(Value::as_str){ensure!(e["revision"]==rev,"Architecture entity changed; reload");}
    if !a["itemId"].is_null() || !a["itemName"].is_null() {
        ensure!(a["itemId"].is_null() || a["itemName"].is_null(), "Choose itemId or itemName");
        let field=model_collection(s(&e,"kind")?).context("This entity has no operations, fields or states")?;
        ensure!(a["field"].is_null() || a["field"]==field, "Use {field} for this entity or omit field");
        let items = e["model"][field].as_array().ok_or_else(|| anyhow!("This entity has no {field}"))?;
        let item = if !a["itemId"].is_null() {
            let key=id(a,"itemId")?;
            items.iter().find(|row|row["id"]==key)
                .ok_or_else(||anyhow!("No matching item ID in {field} at this revision"))?
        } else {
            let name=s(a,"itemName")?.trim();
            items.iter().find(|row| row["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name)))
                .ok_or_else(|| anyhow!("No matching name in {field} at this revision"))?
        };
        let metadata = json!({"id":e["id"], "revision":e["revision"], "itemName":item["name"], "encoding":"JSON"});
        return shared::field_window(a, field, &json!(item.to_string()), metadata);
    }
    if a.get("field").and_then(Value::as_str)==Some("model"){
        let encoded=e["model"].to_string();
        return shared::field_window(a,"model",&json!(encoded),json!({"id":e["id"],"revision":e["revision"],"encoding":"JSON"}));
    }
    ensure!(!matches!(a["field"].as_str(),Some("operations"|"fields"|"states")),
        "Supply itemId or itemName for one item, or field=model for the full model");
    ensure!(a.get("field").and_then(Value::as_str).is_none_or(|f|f=="description"),"Unknown architecture detail field");
    if a.get("bodyOffset").is_none(){return context::bounded(json!({"record":compact_entity(&e),"descriptionBytes":e["description"].as_str().unwrap_or("").len(),"modelBytes":e["model"].to_string().len()}),context::budget(a));}
    ensure!(a["bodyOffset"].is_u64(), "Invalid bodyOffset");
    shared::field_window(a,"description",&e["description"],json!({"id":e["id"],"revision":e["revision"]}))
}
// Architecture write access never expands the independently authorized target scopes.
fn shared_record_target(c:&Connection,p:&str,a:&Value,kind:&str,target:&str)->Result<()> {
    let visible:bool = match kind {
        "note" => c.query_row("SELECT EXISTS(SELECT 1 FROM notes WHERE project_id=? AND id=? AND visibility='AI' AND archived=0)", params![p,target], |r|r.get(0))?,
        "document" | "section" => {
            let doc = a["sharedDocumentId"].as_str().ok_or_else(||anyhow!("Document sharing not enabled"))?;
            let sql = if kind == "document" {
                "SELECT EXISTS(SELECT 1 FROM documents WHERE project_id=?1 AND id=?2 AND id=?3 AND archived=0)"
            } else {
                "SELECT EXISTS(SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id
                    WHERE d.project_id=?1 AND s.id=?2 AND d.id=?3 AND d.archived=0 AND s.archived=0)"
            };
            c.query_row(sql, params![p,target,doc], |r|r.get(0))?
        }
        _ => bail!("Unknown shared record kind")
    };
    ensure!(visible,"Relationship target outside shared scope");
    Ok(())
}
pub(super) fn shared_edge_scope(c:&Connection,p:&str,a:&Value,e:&Value)->Result<()>{
    let kind=s(e,"targetKind")?;
    match kind{
        "entity"=>{entity(c,p,id(e,"targetId")?)?;},
        "note"|"document"|"section"=>shared_record_target(c,p,a,kind,id(e,"targetId")?)?,
        "work"=>{ensure!(a["collaborationShared"]==true,"Work sharing not enabled");active(&external_target(c,p,kind,id(e,"targetId")?)?)?;},
        "source"=>{
            let source=e.get("source").ok_or_else(||anyhow!("Source required"))?;
            let mut req=a.clone();if let Some(g)=source.get("generation"){req["generation"]=g.clone();}
            let index=repository::shared_reference_index(c,p,&req)?;
            ensure!(index.contains(s(source,"path")?,s(source,"hash")?),"Source outside shared scope or fingerprint changed");
            if let Some(root)=source.get("rootRevision"){ensure!(root.as_str()==Some(root_revision(c,p)?.as_str()),"Source attachment changed");}
        },
        _=>bail!("Invalid relationship target kind")
    }
    Ok(())
}
// Select by the stable ID returned from a named read. The usual save path still
// validates the entire model, including unique names and state transitions.
fn edit_model_item(entity: &mut Value, changes: &Value) -> Result<()> {
    let collection = model_collection(s(entity, "kind")?)
        .context("This entity has no editable fields, operations or states")?;
    let key = id(changes, "id")?;
    let patch = changes.as_object().context("Expected a model item object")?;
    ensure!(patch.len() > 1, "Supply the item ID and at least one changed property");
    let item = entity["model"][collection].as_array_mut()
        .and_then(|items| items.iter_mut().find(|row| row["id"] == key))
        .ok_or_else(|| anyhow!("No matching item ID in {collection} at this revision"))?;
    for (name, value) in patch {
        if name == "id" { continue; }
        let current = item.get_mut(name)
            .ok_or_else(|| anyhow!("Unknown property for {collection}"))?;
        *current = value.clone();
    }
    Ok(())
}
pub(super) fn shared_patch(c:&Connection,p:&str,i:&str,a:&Value)->Result<Value>{
            let old=entity(c,p,i)?;active(&old)?;
            ensure!(old["revision"]==s(a,"revision")?,"Entity changed; reload");
            let patch=a.get("patch").and_then(Value::as_object).ok_or_else(||anyhow!("Patch required"))?;
            ensure!(!patch.is_empty(),"Patch required");
            let mut merged=old;
            for (key,value) in patch {
                if key == "modelItem" {
                    ensure!(!patch.contains_key("model") && !patch.contains_key("kind"),
                        "Use modelItem without changing kind or replacing model");
                    edit_model_item(&mut merged, value)?;
                } else {
                    ensure!(["name","kind","status","description","model"].contains(&key.as_str())&&!value.is_null(),"Invalid architecture patch field");
                    merged[key]=value.clone();
                }
            }
    Ok(merged)
}
fn shared_write(c:&mut Connection,p:&str,m:&str,a:&Value)->Result<Value>{
    ensure!(a["architectureWrite"]==true,"Architecture write sharing not enabled");
    let i=id(a,"id")?;
    let v=match m{
        "architecture.shared.create"=>{ensure!(a.get("revision").is_none(),"Create does not accept a revision");save_entity(c,p,a)?},
        "architecture.shared.update"=>{
            let merged=shared_patch(c,p,i,a)?;
            save_entity(c,p,&merged)?
        },
        "architecture.shared.archive"|"architecture.shared.restore"=>archive(c,p,a,"entity",m.ends_with(".archive"))?,
        "architecture.shared.edge.create"=>{shared_edge_scope(c,p,a,a)?;create_edge(c,p,a)?},
        "architecture.shared.edge.update"|"architecture.shared.edge.archive"|"architecture.shared.edge.restore"=>{
            let e=edge(c,p,i)?;shared_edge_scope(c,p,a,&e)?;
            if m.ends_with(".update"){edit_edge(c,p,a)?}else{archive(c,p,a,"edge",m.ends_with(".archive"))?}
        },
        _=>bail!("Invalid architecture write operation")
    };
    Ok(json!({"saved":true,"id":v["id"],"projectId":v["projectId"],"revision":v["revision"],"archived":v["archived"],"name":v.get("name"),"kind":v.get("kind"),"fromId":v.get("fromId"),"relation":v.get("relation"),"targetKind":v.get("targetKind")}))
}
fn shared_archived_relations(c:&Connection,p:&str,i:&str,a:&Value,kind:&str,limit:i64,offset:i64)->Result<Value>{
    ensure!(a["architectureWrite"]==true,"Archived relationships require architecture write sharing");
    let mut st=c.prepare(&format!("SELECT {EDGE} FROM architecture_edges WHERE project_id=?1 AND archived=1 AND (from_id=?2 OR (target_kind='entity' AND target_id=?2)) AND (?3='all' OR target_kind=?3) ORDER BY relation,id"))?;
    let mut rows=st.query(params![p,i,kind])?;let mut skipped=0;let mut items=Vec::new();let mut more=false;
    while let Some(row)=rows.next()?{
        let e=edge_row(row)?;
        if shared_edge_scope(c,p,a,&e).is_err(){continue;}
        if skipped<offset{skipped+=1;continue;}
        if items.len()>=limit as usize{more=true;break;}
        items.push(json!({"id":e["id"],"revision":e["revision"],"archived":true,"fromId":e["fromId"],"relation":e["relation"],"targetKind":e["targetKind"],"targetId":e["targetId"]}));
    }
    shared_page(a,items,more,offset,json!({"entityId":i,"targetKind":kind,"archived":true}))
}
// Incoming declared links for an AI-visible Knowledge record. Apply the
// endpoint filters before paging so every returned row is usable.
fn shared_record_relations(c: &Connection, p: &str, a: &Value, kind: &str) -> Result<Value> {
    let record = id(a,"id")?;
    ensure!(a["archived"]!=true,"Record backlinks show active links only");
    shared_record_target(c,p,a,kind,record)?;
    let (limit,offset)=page(a);
    let limit=a["limit"].as_i64().unwrap_or(limit.min(5)).clamp(1,20);
    if a["targetKind"] == "source" {
        return shared_sources(c,p,record,a,limit,offset);
    }
    ensure!(matches!(a["targetKind"].as_str(), None | Some("all" | "entity")),
        "Choose entity for record backlinks, or source for their current evidence");
    let mut statement=c.prepare("SELECT e.id,e.revision,e.relation,n.id,n.name,n.kind,n.status,n.revision
        FROM architecture_edges e JOIN architecture_entities n ON n.project_id=e.project_id AND n.id=e.from_id
        WHERE e.project_id=? AND e.target_kind=? AND e.target_id=? AND e.archived=0 AND n.archived=0
        ORDER BY e.relation,e.id LIMIT ? OFFSET ?")?;
    let mut items=statement.query_map(params![p,kind,record,limit+1,offset], |r| {
        let title: String=r.get(4)?;
        Ok(json!({"id":r.get::<_,String>(0)?,"revision":r.get::<_,i64>(1)?.to_string(),
            "relation":r.get::<_,String>(2)?,"direction":"incoming","targetKind":"entity","provenance":"Declared",
            "target":{"id":r.get::<_,String>(3)?,"name":context::clip(&title,128),"kind":r.get::<_,String>(5)?,
                "status":r.get::<_,String>(6)?,"revision":r.get::<_,i64>(7)?.to_string()}}))
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    let more=items.len()>limit as usize;
    items.truncate(limit as usize);
    let mut meta=json!({"targetKind":"entity"});
    meta[format!("{kind}Id")]=json!(record);
    shared_page(a,items,more,offset,meta)
}
fn shared_file_relations(c:&Connection,p:&str,a:&Value)->Result<Value>{
    ensure!(a["id"].is_null() && matches!(a["subjectKind"].as_str(),None|Some("source")),
        "Supply a source path or an entity/Knowledge UUID");
    ensure!(a["archived"]!=true && matches!(a["targetKind"].as_str(),None|Some("entity"|"all")),
        "A source path returns active component links");
    ensure!(a["repositoryScope"].is_string(),"Repository sharing not enabled");
    let path=field(a,"path",4096,true)?;
    let snapshot=repository::shared_reference_index(c,p,a)?;
    let directory = path.ends_with('/');
    let mut meta = json!({"path":path,"generation":snapshot.generation(),"targetKind":"entity"});
    let predicate = if directory {
        meta["partialInventory"] = json!(snapshot.partial());
        "instr(json_extract(e.source_json,'$.path'), ?2) = 1"
    } else {
        meta["hash"] = json!(snapshot.hash(path).ok_or_else(||anyhow!("Path is not a text file in the shared snapshot"))?);
        "json_extract(e.source_json,'$.path') = ?2"
    };
    let attachment = root_revision(c,p)?;
    let (_,offset) = page(a);
    let limit = a["limit"].as_i64().unwrap_or(5).clamp(1,20) as usize;
    let mut statement = c.prepare(&format!("SELECT e.id,e.revision,n.id,n.name,n.kind,n.status,n.revision,
        json_extract(e.source_json,'$.startByte'),json_extract(e.source_json,'$.endByte'),
        json_extract(e.source_json,'$.path'),json_extract(e.source_json,'$.hash')
        FROM architecture_edges e JOIN architecture_entities n ON n.project_id=e.project_id AND n.id=e.from_id
        WHERE e.project_id=?1 AND e.target_kind='source' AND e.archived=0 AND n.archived=0
        AND {predicate} AND json_extract(e.source_json,'$.rootRevision')=?3
        AND (?4 IS NULL OR json_extract(e.source_json,'$.hash')=?4) ORDER BY e.id LIMIT ?5 OFFSET ?6"))?;
    // SQL can page an exact known fingerprint. Directory matches have to be checked
    // against the current inventory before any offset or limit is applied.
    let (sql_limit, sql_offset, mut remaining) = if directory { (-1, 0, offset) } else { (limit as i64 + 1, offset, 0) };
    let mut rows = statement.query(params![p,path,attachment,meta["hash"].as_str(),sql_limit,sql_offset])?;
    let mut items = Vec::new();
    let mut more = false;
    while let Some(row) = rows.next()? {
        let file: String = row.get(9)?;
        let hash: String = row.get(10)?;
        if directory && !snapshot.contains(&file, &hash) { continue; }
        if remaining > 0 { remaining -= 1; continue; }
        if items.len() == limit { more = true; break; }
        let name: String = row.get(3)?;
        let mut item = json!({"id":row.get::<_,String>(0)?,"revision":row.get::<_,i64>(1)?.to_string(),
            "direction":"incoming","relation":"evidence","targetKind":"entity",
            "target":{"id":row.get::<_,String>(2)?,"name":context::clip(&name,128),"kind":row.get::<_,String>(4)?,
                "status":row.get::<_,String>(5)?,"revision":row.get::<_,i64>(6)?.to_string()},
            "startByte":row.get::<_,i64>(7)?,"endByte":row.get::<_,i64>(8)?,
            "provenance":"Declared relation to observed source"});
        if directory {
            item["path"] = json!(file);
            item["hash"] = json!(hash);
        }
        items.push(item);
    }
    shared_page(a,items,more,offset,meta)
}

fn shared_relations(c:&Connection,p:&str,a:&Value)->Result<Value>{
    if !a["path"].is_null() || a["subjectKind"]=="source" { return shared_file_relations(c,p,a); }
    match a["subjectKind"].as_str() {
        Some(kind @ ("note" | "document" | "section")) => return shared_record_relations(c,p,a,kind),
        None | Some("entity") => (),
        _ => bail!("Unknown relationship subject kind"),
    }
    let i=id(a,"id")?;let v=entity(c,p,i)?;if a["archived"]!=true{active(&v)?;}
    let limit=a.get("limit").and_then(Value::as_i64).unwrap_or(5).clamp(1,20);let(_,offset)=page(a);
    let kind=a.get("targetKind").and_then(Value::as_str).unwrap_or("all");
    ensure!(["all","entity","note","source","document","section","work"].contains(&kind),"Invalid target kind");
    if a["archived"]==true{return shared_archived_relations(c,p,i,a,kind,limit,offset);}
    if ["document","section","work"].contains(&kind){return shared_external_relations(c,p,i,a,kind,limit,offset);}
    if kind=="source"{
        // Source links are a distinct query, requiring both architecture and
        // repository sharing. The current snapshot is authoritative for allowed paths.
        return shared_sources(c,p,i,a,limit,offset);
    }
    let sql=format!("SELECT {EDGE} FROM architecture_edges e WHERE e.project_id=?1 AND e.archived=0
        AND ((e.target_kind='entity' AND (e.from_id=?2 OR e.target_id=?2)
            AND EXISTS(SELECT 1 FROM architecture_entities n WHERE n.project_id=e.project_id AND n.id=e.from_id AND n.archived=0)
            AND EXISTS(SELECT 1 FROM architecture_entities n WHERE n.project_id=e.project_id AND n.id=e.target_id AND n.archived=0))
         OR (e.target_kind='note' AND e.from_id=?2 AND EXISTS(SELECT 1 FROM notes n WHERE n.project_id=e.project_id AND n.id=e.target_id AND n.archived=0 AND n.visibility='AI'))
         OR (?6 AND e.target_kind='work' AND e.from_id=?2 AND EXISTS(
             SELECT 1 FROM work_items w WHERE w.project_id=e.project_id AND w.id=e.target_id AND w.status<>'Archived')))
        AND (?3='all' OR e.target_kind=?3) ORDER BY e.relation,e.id LIMIT ?4 OFFSET ?5");
    let mut st=c.prepare(&sql)?;
    let rows=st.query_map(params![p,i,kind,limit+1,offset,a["collaborationShared"]==true],edge_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    let more=rows.len()>limit as usize;let mut items=Vec::new();
    for row in rows.into_iter().take(limit as usize){
        let e=decorate(c,p,row)?;let incoming=e["fromId"]!=i;
        let mut endpoint=if incoming{e["from"].clone()}else{e["target"].clone()};
        if e["targetKind"]=="work" {
            if let Some(name)=endpoint["name"].as_str(){endpoint["name"]=json!(context::clip(name,160).to_owned());}
        }
        items.push(json!({"id":e["id"],"relation":e["relation"],"direction":if incoming{"incoming"}else{"outgoing"},
           "targetKind":e["targetKind"],"target":endpoint,"revision":e["revision"],"cardinality":e["cardinality"],"provenance":"Declared"}));
    }
    shared_page(a,items,more,offset,json!({"entityId":i,"targetKind":kind}))
}
fn shared_external_relations(c:&Connection,p:&str,i:&str,a:&Value,kind:&str,limit:i64,offset:i64)->Result<Value>{
    let doc=a.get("sharedDocumentId").and_then(Value::as_str).unwrap_or("");
    if kind=="work"{ensure!(a["collaborationShared"]==true,"Work sharing not enabled");}
    else{ensure!(!doc.is_empty(),"Document sharing not enabled");}
    // Restrict targets before pagination. Grant values are injected by Electron.
    let filter=match kind{
        "document"=>"EXISTS(SELECT 1 FROM documents d WHERE d.project_id=e.project_id AND d.id=e.target_id AND d.id=?4 AND d.archived=0)",
        "section"=>"EXISTS(SELECT 1 FROM document_sections s JOIN documents d ON d.id=s.document_id WHERE d.project_id=e.project_id AND s.id=e.target_id AND d.id=?4 AND d.archived=0 AND s.archived=0)",
        "work"=>"(?4 IS NOT NULL AND EXISTS(SELECT 1 FROM work_items w WHERE w.project_id=e.project_id AND w.id=e.target_id AND w.status<>'Archived'))",
        _=>bail!("Invalid external relationship")
    };
    let mut st=c.prepare(&format!("SELECT {EDGE} FROM architecture_edges e WHERE e.project_id=?1 AND e.from_id=?2 AND e.target_kind=?3 AND e.archived=0 AND {filter} ORDER BY e.relation,e.id LIMIT ?5 OFFSET ?6"))?;
    let rows=st.query_map(params![p,i,kind,doc,limit+1,offset],edge_row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    let more=rows.len()>limit as usize;let mut items=Vec::new();
    for row in rows.into_iter().take(limit as usize){
        let e=decorate(c,p,row)?;let mut target=e["target"].clone();
        if let Some(name)=target["name"].as_str(){target["name"]=json!(context::clip(name,160).to_owned());}
        target.as_object_mut().unwrap().remove("documentTitle");
        items.push(json!({"id":e["id"],"relation":e["relation"],"direction":"outgoing","targetKind":kind,"target":target,"revision":e["revision"],"provenance":"Declared"}));
    }
    shared_page(a,items,more,offset,json!({"entityId":i,"targetKind":kind}))
}
pub(super) fn shared_sources(c:&Connection,p:&str,i:&str,a:&Value,limit:i64,offset:i64)->Result<Value>{
    // Snapshot scope is injected by the bridge.
    ensure!(a["repositoryScope"].is_string(),"Repository sharing not enabled");
    let allowed=repository::shared_reference_index(c,p,a)?;
    let attachment=root_revision(c,p)?;
    // Query only matching attachment. A reference to a file removed from the
    // current allowed inventory is not exposed, even as a historical filename.
    let kind = a["subjectKind"].as_str().unwrap_or("entity");
    let from_record = matches!(kind, "note" | "document" | "section");
    // A component may have several authored links to the same record. Membership
    // selects each source edge once before paging the current, permitted anchors.
    let (owners,via_name)=if from_record {
        ("from_id IN (SELECT e.from_id FROM architecture_edges e JOIN architecture_entities n
          ON n.project_id=e.project_id AND n.id=e.from_id WHERE e.project_id=?1 AND e.target_kind=?4
          AND e.target_id=?2 AND e.archived=0 AND n.archived=0)",
         "(SELECT n.name FROM architecture_entities n WHERE n.project_id=?1 AND n.id=from_id)")
    } else { ("from_id=?2","NULL") };
    let mut st=c.prepare(&format!("SELECT {EDGE},{via_name} AS via_name FROM architecture_edges WHERE project_id=?1
        AND {owners} AND archived=0 AND target_kind='source' AND json_extract(source_json,'$.rootRevision')=?3 ORDER BY id"))?;
    let mut rows = if from_record { st.query(params![p,i,attachment,kind])? }
        else { st.query(params![p,i,attachment])? };
    let mut skipped=0i64;let mut items=Vec::new();let mut more=false;
    while let Some(row)=rows.next()?{
        let e=edge_row(row)?;let source=&e["source"];
        let path=source["path"].as_str().unwrap_or("");let hash=source["hash"].as_str().unwrap_or("");
        if !allowed.contains(path,hash){continue;}
        if skipped<offset{skipped+=1;continue;}
        if items.len()>=limit as usize{more=true;break;}
        let mut item=json!({"id":e["id"],"relation":"evidence","direction":"outgoing","targetKind":"source","revision":e["revision"],
          "source":{"path":path,"hash":hash,"startByte":source["startByte"],"endByte":source["endByte"],"firstLine":source["firstLine"],"symbol":source["symbol"],"symbolKind":source["symbolKind"],"generation":allowed.generation()},
          "provenance":"Declared relation to observed source"});
        if from_record {
            let name:String=row.get("via_name")?;
            item["viaEntityId"]=e["fromId"].clone();
            item["viaEntityName"]=json!(context::clip(&name,128));
        }
        items.push(item);
    }
    let mut meta=json!({"targetKind":"source","generation":allowed.generation()});
    meta[format!("{kind}Id")]=json!(i);
    shared_page(a,items,more,offset,meta)
}

// Reverse navigation is a projection of existing authored relationships, not
// a duplicated record. This local-only API includes archived endpoints.
fn knowledge_links(c:&Connection,p:&str,a:&Value)->Result<Value>{
    let n=id(a,"id")?;
    let kind=a.get("targetKind").and_then(Value::as_str).unwrap_or("note");
    if kind=="note"{get_note(c,p,n)?;}else{external_target(c,p,kind,n)?;}
    let (limit,offset)=page(a);let limit=limit.min(30);
    let mut st=c.prepare("SELECT e.id,e.relation,e.rationale,e.archived,a.id,a.name,a.kind,a.status,a.archived
        FROM architecture_edges e JOIN architecture_entities a ON a.project_id=e.project_id AND a.id=e.from_id
        WHERE e.project_id=? AND e.target_kind=? AND e.target_id=?
        ORDER BY e.archived,a.archived,a.name,a.id,e.id LIMIT ? OFFSET ?")?;
    let items=st.query_map(params![p,kind,n,limit+1,offset],|r|Ok(json!({
        "id":r.get::<_,String>(0)?,"relation":r.get::<_,String>(1)?,"rationale":r.get::<_,String>(2)?,
        "archived":r.get::<_,bool>(3)?,"entityId":r.get::<_,String>(4)?,"name":r.get::<_,String>(5)?,
        "kind":r.get::<_,String>(6)?,"status":r.get::<_,String>(7)?,"entityArchived":r.get::<_,bool>(8)?
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(paged(items,limit,offset))
}
fn seed_ui(c:&mut Connection,p:&str)->Result<Value>{
    // Deliberately opt-in; never overwrite existing authored keys or history.
    let tx=c.transaction()?;get_project(&tx,p)?;
    let rows=[
      ("system.architect","Architect UI library","Design system","Shared React/Foundation primitives and semantic tokens.","workspace","design","apps/desktop/renderer/ui/index.ts"),
      ("component.executable-surface","ExecutableSurface","Component","Display an isolated interactive source prototype in the available viewport.","workspace","inspect","apps/desktop/renderer/ui/PrototypePresentation.tsx"),
      ("component.presentation-tools","PresentationTools","Component","Float presentation, picking and information controls over the design.","workspace","inspect","apps/desktop/renderer/ui/PrototypePresentation.tsx"),
      ("component.picker-shortcut-setting","PickerShortcutSetting","Component","Choose the key that identifies an element in the design presentation.","settings","configure","apps/desktop/renderer/ui/PrototypePresentation.tsx"),
      ("component.native-component-preview","NativeComponentPreview","Component","Render trusted compiled shared UI specimens and their variants; distinguish from concept simulation.","workspace","inspect","apps/desktop/renderer/ui/NativeSpecimens.tsx"),
      ("component.button","Button","Primitive","Use for discrete user actions; avoid substituting for navigation or list selection.","editor","action","apps/desktop/renderer/ui/Buttons.tsx"),
      ("component.nav-button","NavButton","Component","Persistent route navigation with current-state semantics.","sidebar","navigate","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.list-row","ListRow","Component","Select a record from a collection; preserve selection semantics.","collection","select","apps/desktop/renderer/ui/Collections.tsx"),
      ("layout.workspace-page","WorkspacePage","Layout","Permanent full-height workspace, one title, contextual header actions; no page close.","workspace","navigate","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.markdown-editor-layout","MarkdownEditorLayout","Layout","Write Markdown with a live heading outline tied to the source caret.","editor","edit","apps/desktop/renderer/ui/MarkdownView.tsx"),
      ("component.record-index-region","RecordIndexRegion","Layout","Group the Knowledge tree and handle file drops on the record index.","collection","navigate","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.documentation-workspace","DocumentationWorkspace","Layout","Pair a hierarchical index with a reader and keep the compact index within the window.","collection","navigate","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.collection-scroll-region","CollectionScrollRegion","Component","Scrollable index with accessible collection semantics.","workspace","view","apps/desktop/renderer/ui/CollectionRegions.tsx"),
      ("component.collection-heading","CollectionHeading","Component","Heading for a collection group.","workspace","view","apps/desktop/renderer/ui/CollectionRegions.tsx"),
      ("component.collection-article","CollectionArticle","Component","Article inside a collection detail.","workspace","view","apps/desktop/renderer/ui/CollectionRegions.tsx"),
      ("component.date-label","DateLabel","Component","Date and time with a machine readable timestamp.","workspace","view","apps/desktop/renderer/ui/CollectionRegions.tsx"),
      ("component.chrome-button","ChromeButton","Component","Compact workspace action with an accessible label.","workspace","view","apps/desktop/renderer/ui/WorkspaceExperience.tsx"),
      ("component.master-detail","MasterDetail","Component","Resizable shared index and article with compact navigation.","workspace","view","apps/desktop/renderer/ui/MasterDetail.tsx"),
      ("pattern.spatial-contract-provider","SpatialContractProvider","Component","Project layout preferences and revisioned geometry.","workspace","view","apps/desktop/renderer/ui/MasterDetail.tsx"),
      ("pattern.workspace-experience-provider","WorkspaceExperienceProvider","Component","Workspace notices and operational navigation.","workspace","view","apps/desktop/renderer/ui/WorkspaceExperience.tsx"),
      ("pattern.overview-dashboard","OverviewDashboard","Component","Current work, availability, deliveries and recent activity.","workspace","view","apps/desktop/renderer/ui/OverviewDashboard.tsx"),
      ("component.outline-icon","OutlineIcon","Component","Outline rendering for workspace icons.","workspace","view","apps/desktop/renderer/ui/OutlineIcon.tsx"),
      ("component.design-surface","DesignSurface","Component","Scope project variables, theme and exceptions to an interactive specimen.","workspace","view","apps/desktop/renderer/ui/DesignSurface.tsx"),
      ("component.design-color","DesignColor","Component","Edit a design color with an inline swatch.","workspace","configure","apps/desktop/renderer/ui/DesignSurface.tsx"),
      ("component.design-file","DesignFile","Component","Read a local design token or font file for preview.","workspace","configure","apps/desktop/renderer/ui/DesignSurface.tsx"),
      ("component.design-download","DesignDownload","Component","Download generated design tokens or documentation.","workspace","configure","apps/desktop/renderer/ui/DesignSurface.tsx"),
      ("pattern.lab-inspector","LabInspector","Component","Docked and compact design information with dependency and layout tools.","workspace","inspect","apps/desktop/renderer/ui/LabLibrary.tsx"),
      ("pattern.lab-library","LabLibrary","Component","Project components and interactive specimens.","workspace","view","apps/desktop/renderer/ui/LabLibrary.tsx"),
      ("component.collection-header","CollectionHeader","Component","Collection label and icon-only creation action.","collection","create","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.record-toolbar","RecordToolbar","Component","Revision/status and record actions outside scrolling body.","editor","edit","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.workspace-empty","WorkspaceEmpty","Component","Consistent empty collection or unselected editor.","workspace","empty","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.accordion","AccordionSection","Component","Progressive disclosure of optional detail.","editor","expand","apps/desktop/renderer/ui/Collections.tsx"),
      ("component.modal","ModalWindow","Component","Short contextual interaction, not persistent module navigation.","dialog","confirm","apps/desktop/renderer/ui/Feedback.tsx"),
      ("token.action-padding","Action spacing","Foundation token","Standard action padding uses --wb-button-padding; compact navigation is independent.","editor","action","apps/desktop/renderer/styles/architect-layout.css"),
      ("pattern.compact-navigation","Compact navigation","Pattern","Icon-only default, explicit expansion, independent spacing and current route.","sidebar","navigate","apps/desktop/renderer/styles/architect-layout.css"),
      ("layout.knowledge","Knowledge workspace","Layout","Collection and detail editor; Records and Documents are views of one destination.","workspace","edit","apps/desktop/renderer/main.tsx"),
      ("guideline.shared-ui","Shared UI contract","Guideline","Reuse public components and semantic tokens; avoid one-off styling.","workspace","design","docs/UI-LIBRARY.md"),
      ("component.accordion-group","Accordion","Component","Compose related expandable sections with consistent disclosure behavior.","detail","expand","apps/desktop/renderer/ui/Collections.tsx"),
      ("component.action-menu","ActionMenu","Component","Place less frequent related commands in an accessible compact menu.","toolbar","action","apps/desktop/renderer/ui/Navigation.tsx"),
      ("component.activity-panel","ActivityPanel","Component","Summarize ongoing operations and their actual states.","detail","progress","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.activity-status","ActivityStatus","Component","Present an individual operation's current status.","detail","indicate","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.application-frame","ApplicationFrame","Layout","Compose application-level navigation, content and supporting regions.","app-shell","compose","apps/desktop/renderer/ui/ApplicationFrame.tsx"),
      ("component.application-titlebar","ApplicationTitlebar","Layout","Use for native application chrome and window controls.","app-shell","window","apps/desktop/renderer/ui/ApplicationFrame.tsx"),
      ("component.armed-action","ArmedAction","Component","Use deliberate confirmation for consequential actions; not routine reversible edits.","toolbar","confirm","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.autocomplete","Autocomplete","Component","Find or choose a value from keyboard-accessible suggestions.","form","search","apps/desktop/renderer/ui/AdvancedInputs.tsx"),
      ("component.banner","Banner","Component","Show persistent context or warning relevant to the task.","workspace","warn","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.breadcrumb","Breadcrumb","Component","Show genuine hierarchical ancestry and navigable parents.","workspace","navigate","apps/desktop/renderer/ui/Navigation.tsx"),
      ("component.browser-tabs","BrowserTabs","Component","Switch parallel open views or tabs without treating them as unrelated commands.","workspace","navigate","apps/desktop/renderer/ui/Navigation.tsx"),
      ("component.button-group","ButtonGroup","Component","Group related actions; joined treatment only for genuinely related controls.","toolbar","group","apps/desktop/renderer/ui/Buttons.tsx"),
      ("component.checkbox","Checkbox","Primitive","Represent an independent boolean choice, not mutually exclusive options.","form","select","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.command-palette","CommandPalette","Component","Provide keyboard-first discovery of known application commands.","workspace","search","apps/desktop/renderer/ui/Navigation.tsx"),
      ("component.connection-dot","ConnectionDot","Primitive","Show compact connectivity state alongside a text label.","app-shell","indicate","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.context-menu","ContextMenu","Component","Expose actions relevant to a specific target and input context.","canvas","action","apps/desktop/renderer/ui/ContextMenu.tsx"),
      ("component.data-table","DataTable","Component","Display structured rows and columns, sorting and selection as supported.","collection","inspect","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.disclosure","Disclosure","Component","Legacy disclosure; use Accordion or AccordionSection in production.","detail","expand","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.disclosure-title","DisclosureTitle","Component","Legacy disclosure summary; use AccordionSection header instead.","detail","expand","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.divider","Divider","Primitive","Separate meaningful regions, not decorative boundaries everywhere.","","separate","apps/desktop/renderer/ui/Collections.tsx"),
      ("component.dropdown","Dropdown","Component","Choose from finite options using shared keyboard-aware controls.","form","select","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.editable-grid","EditableGrid","Component","Edit typed tabular cells with explicit revision behavior.","collection","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.empty-state","EmptyState","Component","Show concise useful empty or unselected state; WorkspaceEmpty for whole workspace detail.","detail","empty","apps/desktop/renderer/ui/Surfaces.tsx"),
      ("component.field-counter","FieldCounter","Component","Show relevant length or limit feedback beside constrained input.","form","inspect","apps/desktop/renderer/ui/FieldExtras.tsx"),
      ("component.field-group","FieldGroup","Layout","Group related fields and disabled semantics without redundant decoration.","form","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.field-input","FieldInput","Primitive","Use the styled native input when semantic type or exact label contract requires it.","form","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.field-label","FieldLabel","Primitive","Associate visible text with the relevant field.","form","label","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.field-option","FieldOption","Primitive","Compose valid option children of FieldSelect; not a standalone control.","form","select","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.field-select","FieldSelect","Primitive","Use a styled native select for appropriate finite choices.","form","select","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.field-text-area","FieldTextArea","Primitive","Use the styled native multiline input for forms and content editors.","form","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.filter-chip","FilterChip","Component","Represent a compact filter and its selected or removable state.","collection","filter","apps/desktop/renderer/ui/Collections.tsx"),
      ("component.form","Form","Layout","Group an actual form with its submit behavior.","form","submit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.architecture-graph","ArchitectureGraph","Component","Navigate a project graph with viewport-cropped cards, Canvas connections and semantic zoom. Keep camera local and the record list available.","architecture","navigate","apps/desktop/renderer/ui/GraphPresentation.tsx"),
      ("component.graph-node-card","GraphNodeCard","Component","Show a named graph node with status and a navigable target.","architecture","navigate","apps/desktop/renderer/ui/GraphPresentation.tsx"),
      ("component.graph-node-glyph","GraphNodeGlyph","Component","Use a graph-oriented node glyph within the shared SVG graph presentation.","architecture","navigate","apps/desktop/renderer/ui/GraphPresentation.tsx"),
      ("component.grid-body","GridBody","Primitive","Compose the semantic body of EditableGrid.","collection","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.grid-cell","GridCell","Primitive","Use for a typed editable-grid cell.","collection","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.grid-head","GridHead","Primitive","Compose the semantic header of EditableGrid.","collection","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.grid-header","GridHeader","Primitive","Use for an editable-grid column header.","collection","label","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.grid-row","GridRow","Primitive","Compose a semantic row inside EditableGrid.","collection","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.icon","Icon","Primitive","Use canonical icon names for recognizable meaning, not as the only accessible label.","","indicate","apps/desktop/renderer/ui/Icon.tsx"),
      ("component.icon-button","IconButton","Component","Use for compact familiar commands; require an accessible action label.","toolbar","action","apps/desktop/renderer/ui/Icon.tsx"),
      ("component.interactive-popover","InteractivePopover","Component","Show compact contextual interactive content anchored to a control.","detail","inspect","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.layout","Layout","Layout","Use registered semantic structural layouts instead of raw DOM or local CSS.","workspace","compose","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.loading-badge","LoadingBadge","Component","Indicate a specific ongoing small operation.","detail","progress","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.loading-state","LoadingState","Component","Replace an unavailable content region while loading, not the entire app unnecessarily.","workspace","progress","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.markdown-blocks","MarkdownBlocks","Component","Render parsed Markdown blocks in a larger composed view.","detail","read","apps/desktop/renderer/ui/MarkdownView.tsx"),
      ("component.document-reader","DocumentReader","Component","Read Markdown with breadcrumbs, ordered navigation and a keyboard-accessible heading outline.","detail","read","apps/desktop/renderer/ui/MarkdownView.tsx"),
      ("component.markdown-view","MarkdownView","Component","Render safe Markdown using the shared parser; do not execute markup.","detail","read","apps/desktop/renderer/ui/MarkdownView.tsx"),
      ("component.metrics","Metrics","Component","Show a compact set of actual labelled numeric or status metrics.","detail","inspect","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.navigation-frame","NavigationFrame","Layout","Compose persistent navigation around content.","workspace","navigate","apps/desktop/renderer/ui/Navigation.tsx"),
      ("component.notification-center","NotificationCenter","Component","Collect notifications requiring later inspection.","app-shell","notify","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.number-field","NumberField","Primitive","Enter a bounded numeric value with validation.","form","edit","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.overflow-toolbar","OverflowToolbar","Component","Preserve priority commands as space changes; place remainder in overflow.","toolbar","action","apps/desktop/renderer/ui/Navigation.tsx"),
      ("component.pagination","Pagination","Component","Navigate a bounded result set when incremental load or page navigation is needed.","collection","navigate","apps/desktop/renderer/ui/Collections.tsx"),
      ("component.panel","Panel","Layout","Group a distinct functional section with optional title and actions.","detail","group","apps/desktop/renderer/ui/Surfaces.tsx"),
      ("component.password-field","PasswordField","Primitive","Collect secret input using obscured text and controlled reveal; never preserve secrets in design metadata.","form","authenticate","apps/desktop/renderer/ui/FieldExtras.tsx"),
      ("component.progress-bar","ProgressBar","Component","Show a measured bounded progress value, not invented certainty.","detail","progress","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.studio-editor","StudioEditor","Component","Edit bounded screen layouts, positions, appearance and interactive transitions.","studio","design","apps/desktop/renderer/ui/PrototypeStudio.tsx"),
      ("component.studio-player","StudioPlayer","Component","Play a revisioned declarative prototype without executing project code.","studio","prototype","apps/desktop/renderer/ui/PrototypeStudio.tsx"),
      ("component.external-studio","ExternalStudio","Component","Author project-scoped canonical compositions with a registered external library.","studio","design","apps/desktop/renderer/ui/ExternalStudio.tsx"),
      ("component.external-player","ExternalPlayer","Component","Preview actual project components through an approved isolated runner.","studio","prototype","apps/desktop/renderer/ui/ExternalStudio.tsx"),
      ("component.studio-window","StudioWindow","Layout","Dedicated full-window visual editor or uncluttered presentation, with keyboard exit.","studio","prototype","apps/desktop/renderer/ui/PrototypeStudio.tsx"),
      ("component.prototype-canvas","PrototypeCanvas","Layout","Preview bounded declarative UI with explicit theme and width.","studio","prototype","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.prototype-comparison","PrototypeComparison","Layout","Compare saved prototype references under matching preview settings.","studio","compare","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.prototype-image","PrototypeImage","Component","Render validated local raster bytes with optional annotations.","studio","inspect","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.radio-group","RadioGroup","Component","Choose exactly one option from a small explicit group.","form","select","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.read-only-value","ReadOnlyValue","Component","Display a field value that is not editable.","detail","inspect","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.record-body","RecordBody","Layout","Keep record body scrolling independent from RecordToolbar.","editor","scroll","apps/desktop/renderer/ui/Workspace.tsx"),
      ("component.record-title-input","RecordTitleInput","Component","Use the canonical wrapping title field for editable records.","editor","edit","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.relative-date","RelativeDate","Component","Show relative timestamps where useful, preserving exact timestamp context.","detail","inspect","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.rich-tooltip","RichTooltip","Component","Expose compact structured contextual detail without opening a permanent page.","detail","inspect","apps/desktop/renderer/ui/Tooltip.tsx"),
      ("component.scroll-region","ScrollRegion","Layout","Bound long content while keeping surrounding actions stable.","detail","scroll","apps/desktop/renderer/ui/Surfaces.tsx"),
      ("component.scrollable-content","ScrollableContent","Layout","Show bounded long text or preformatted content with scroll access.","detail","scroll","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.search-field","SearchField","Component","Filter or find items with a labelled search input.","collection","search","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.secondary-navigation","SecondaryNavigation","Component","Switch views within an existing navigation destination.","workspace","navigate","apps/desktop/renderer/ui/Navigation.tsx"),
      ("component.selectable-card","SelectableCard","Component","Select richer items that need card-scale content, not simple rows.","collection","select","apps/desktop/renderer/ui/Surfaces.tsx"),
      ("component.mermaid-image","MermaidImage","Component","Render local Mermaid notation as an accessible document image.","reader","inspect","apps/desktop/renderer/ui/ContentVisuals.tsx"),
      ("component.vector-image","VectorImage","Component","Render an inert vector drawing from authored SVG source.","reader","inspect","apps/desktop/renderer/ui/ContentVisuals.tsx"),
      ("component.plotted-chart","PlottedChart","Component","Plot typed categories and values with a legend and a text alternative.","reader","compare","apps/desktop/renderer/ui/ContentVisuals.tsx"),
      ("component.series-bars","SeriesBars","Component","Compare small numeric series with consistent scales and labels.","detail","compare","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.setting-row","SettingRow","Layout","Align a setting label and its actual control in a consistent row.","settings","configure","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.shell-surface","ShellSurface","Layout","Root appearance boundary; keep one app shell and semantic theme tokens.","app-shell","theme","apps/desktop/renderer/ui/ShellSurface.tsx"),
      ("component.slider","Slider","Primitive","Adjust a bounded numeric value with step and visible meaning.","form","adjust","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.source-editor","SourceEditor","Component","Use for source-oriented interactions; Architect remains read-only for source.","repository","inspect","apps/desktop/renderer/ui/SourceEditor.tsx"),
      ("component.split-button","SplitButton","Component","Expose a frequent default action and nearby alternatives without duplicating actions.","toolbar","action","apps/desktop/renderer/ui/Buttons.tsx"),
      ("component.split-pane","SplitPane","Layout","Use independently sized adjacent regions when a user needs to adjust their allocation.","workspace","resize","apps/desktop/renderer/ui/Surfaces.tsx"),
      ("component.status-badge","StatusBadge","Component","Indicate a meaningful lifecycle or status; keep the label readable without relying on color.","detail","indicate","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.switch","Switch","Primitive","Immediate reversible binary setting; not a command requiring confirmation.","settings","toggle","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.tag","Tag","Component","Represent neutral classification metadata, not success or failure.","collection","classify","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.text","Text","Primitive","Use semantic text roles with shared typography, not arbitrary font overrides.","","read","apps/desktop/renderer/ui/Structure.tsx"),
      ("component.text-area","TextArea","Primitive","Edit multi-line free text rather than forcing long content into one line.","form","edit","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.text-field","TextField","Primitive","Short single-line text input with an accessible label.","form","edit","apps/desktop/renderer/ui/Controls.tsx"),
      ("component.toast-stack","ToastStack","Component","Present transient non-blocking outcomes without obscuring task content.","app-shell","notify","apps/desktop/renderer/ui/Feedback.tsx"),
      ("component.toggle-button","ToggleButton","Component","Reversible two-state action with accessible pressed state.","toolbar","toggle","apps/desktop/renderer/ui/Buttons.tsx"),
      ("component.token-input","TokenInput","Component","Enter a collection of discrete tokens or tags.","form","classify","apps/desktop/renderer/ui/AdvancedInputs.tsx"),
      ("component.tooltip","Tooltip","Component","Clarify a short label or icon on hover/focus; never hide essential instructions exclusively here.","","inspect","apps/desktop/renderer/ui/Tooltip.tsx"),
      ("component.tree-view","TreeView","Component","Browse hierarchical parent/child data with expansion and selection.","collection","navigate","apps/desktop/renderer/ui/DataDisplay.tsx"),
      ("component.workspace-navigation","WorkspaceNavigation","Pattern","Use one provider to route departure through the active dirty/busy guard.","workspace","navigate","apps/desktop/renderer/ui/Workspace.tsx"),
      ("token.compact-nav-padding","Compact navigation padding","Foundation token","--ar-compact-nav-padding controls icon-rail spacing independently of standard action padding.","sidebar","space","apps/desktop/renderer/styles/architect-layout.css"),
      ("token.canvas","Canvas color","Foundation token","Use --wb-canvas for workspace background and --wb-surface for secondary surfaces.","","theme","apps/desktop/renderer/styles/architect-layout.css"),
      ("token.accent","Semantic accent","Foundation token","Use --wb-accent and --wb-selection for meaningful active/selected states.","","theme","apps/desktop/renderer/styles/architect-layout.css"),
      ("token.typography","Semantic typography","Foundation token","Use --wb-control, --wb-detail and heading tokens for a consistent information hierarchy.","","read","apps/desktop/renderer/styles/foundation.css"),
      ("token.spacing","Spacing scale","Foundation token","Use the shared --wb-space-* scale for consistent layout gaps and padding.","","compose","apps/desktop/renderer/styles/architect-layout.css"),
      ("token.radius","Corner radius","Foundation token","Use semantic --wb-radius-sm and --wb-radius-md for consistent control and surface geometry.","","compose","apps/desktop/renderer/styles/architect-layout.css"),
      ("pattern.draft-guard","Unsaved draft guard","Pattern","Keep current content until user accepts destructive navigation; busy mutations cannot be bypassed.","editor","navigate","apps/desktop/renderer/ui/Workspace.tsx"),
      ("pattern.record-actions","Record actions","Pattern","Place revision and actions in RecordToolbar outside the editor body scroll region.","editor","edit","apps/desktop/renderer/ui/Workspace.tsx"),
      ("pattern.progressive-disclosure","Progressive disclosure","Pattern","Use AccordionSection for optional detail while leaving primary task controls accessible.","detail","expand","apps/desktop/renderer/ui/Collections.tsx"),
      ("layout.collection-detail","Collection and detail","Layout","Use a consistent collection rail, detail editor, shared title and action toolbar.","workspace","edit","apps/desktop/renderer/styles/architect-layout.css"),
      ("screen.architecture-ui","Architecture UI/UX","Screen/flow","Inspect native components and current implementation in the independent UI/UX workspace; edit concepts and metadata separately.","workspace","design","apps/desktop/renderer/architecture-panel.tsx"),
      ("component.architect-shell","ArchitectShell","Layout","Reuse the actual Architect production shell, navigation and status regions with composed page content.","app-shell","compose","apps/desktop/renderer/ui/ArchitectShell.tsx"),
    ];
    let mut created=0;let mut entities=std::collections::HashMap::new();
    for (key,name,subtype,usage,surface,task,source) in rows{
      let existing:Option<String>=tx.query_row("SELECT id FROM architecture_entities WHERE project_id=?1 AND json_extract(model_json,'$.ui.key')=?2",params![p,key],|r|r.get(0)).optional()?;
      if let Some(i)=existing{entities.insert(key,(i,false));continue;}
      let i=Uuid::new_v4().to_string();
      let legacy=matches!(name,"Disclosure"|"DisclosureTitle");
      let mut scenarios=vec![json!({"id":Uuid::new_v4().to_string(),"directive":if legacy{"Avoid"}else{"Preferred"},"context":usage,"surface":surface,"task":task})];
      let avoid=match name{
        "Button"=>Some(("sidebar","navigate","Use NavButton for persistent navigation, not a generic action button.")),
        "WorkspacePage"=>Some(("dialog","confirm","Use ModalWindow for short contextual decisions rather than a full workspace page.")),
        "ModalWindow"=>Some(("workspace","navigate","Do not use a modal for persistent top-level navigation.")),
        "Checkbox"=>Some(("form","choose-one","Use RadioGroup for mutually exclusive choices.")),
        "Tooltip"=>Some(("form","validate","Do not hide essential validation in a tooltip.")),
        "ProgressBar"=>Some(("detail","unknown-progress","Use an indeterminate activity state when progress cannot be measured.")),
        "ListRow"=>Some(("toolbar","action","Use Button for a discrete command rather than a record-selection row.")),
        _=>None};
      if let Some((surface,task,context))=avoid{scenarios.push(json!({"id":Uuid::new_v4().to_string(),"directive":"Avoid","context":context,"surface":surface,"task":task}));}
      let mut ui=json!({"subtype":subtype,"key":key,"provenance":"Declared","framework":"React","intent":usage,"sourceReference":source,"scenarios":scenarios});
      if name=="Button"{ui["contract"]=json!("variant: primary | secondary | danger | outline | link; size: small | medium | large; presentation: standard | icon; disabled, loading; onClick. Accessible name for icon-only buttons.");}
      let model=validate_model("UI pattern",&json!({"model":{"usage":usage,"ui":ui}}))?.to_string();
      tx.execute(&format!("INSERT INTO architecture_entities(id,project_id,name,kind,status,description,updated_at,model_json) VALUES(?,?,?,'UI pattern',?,?,{NOW},?)"),params![i,p,name,if legacy{"Retired"}else{"Implemented"},usage,model])?;
      snapshot_record(&tx,p,&i,"entity","architecture.entity.created")?;created+=1;entities.insert(key,(i,true));
    }
    let (root,_)=&entities["system.architect"];
    if entity(&tx,p,root)?["archived"]==false{
      for (key,(target,new)) in &entities{
        if *key=="system.architect"||!*new{continue;}
        let i=Uuid::new_v4().to_string();
        tx.execute(&format!("INSERT INTO architecture_edges(id,project_id,from_id,relation,target_kind,target_id,rationale,updated_at) VALUES(?,?,?,'contains','entity',?,'Initial declared library catalogue',{NOW})"),params![i,p,root,target])?;
        snapshot_record(&tx,p,&i,"edge","architecture.edge.created")?;
      }
    }
    for (from,to,relation) in [
      ("component.architecture-graph","component.graph-node-card","uses"),
      ("layout.knowledge","layout.collection-detail","conforms-to"),
      ("layout.knowledge","layout.workspace-page","uses"),
      ("layout.collection-detail","component.collection-header","uses"),
      ("layout.collection-detail","component.list-row","uses"),
      ("layout.collection-detail","component.record-toolbar","uses"),
      ("layout.collection-detail","component.record-body","uses"),
      ("layout.collection-detail","component.workspace-empty","uses"),
      ("pattern.compact-navigation","component.nav-button","uses"),
      ("pattern.compact-navigation","token.compact-nav-padding","depends-on"),
      ("component.button","token.action-padding","depends-on"),
      ("pattern.record-actions","component.record-toolbar","uses"),
      ("pattern.record-actions","component.record-body","uses"),
      ("pattern.progressive-disclosure","component.accordion","uses"),
      ("pattern.draft-guard","component.workspace-navigation","uses"),
      ("screen.architecture-ui","layout.workspace-page","uses"),
      ("screen.architecture-ui","component.prototype-canvas","uses"),
      ("screen.architecture-ui","component.prototype-image","uses"),
      ("screen.architecture-ui","component.prototype-comparison","uses")
    ]{
        let (from,fnw)=&entities[from];let(to,tnw)=&entities[to];
        if !(*fnw||*tnw)||entity(&tx,p,from)?["archived"]==true||entity(&tx,p,to)?["archived"]==true{continue;}
        let existing:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM architecture_edges WHERE project_id=?1 AND from_id=?2 AND target_id=?3 AND relation=?4 AND target_kind='entity')",params![p,from,to,relation],|r|r.get(0))?;
        if existing{continue;}
        let i=Uuid::new_v4().to_string();validate_target(&tx,p,from,relation,"entity",Some(to),&i)?;
        tx.execute(&format!("INSERT INTO architecture_edges(id,project_id,from_id,relation,target_kind,target_id,rationale,updated_at) VALUES(?,?,?,?,'entity',?,'Declared library composition',{NOW})"),params![i,p,from,relation,to])?;
        snapshot_record(&tx,p,&i,"edge","architecture.edge.created")?;
    }
    tx.commit()?;Ok(json!({"created":created,"total":rows.len()}))
}
pub(super) fn dispatch(c:&mut Connection,m:&str,a:&Value)->Result<Value>{
    let p=id(a,"projectId")?;
    match m{
        m if m.starts_with("architecture.prototype.source.")||m.starts_with("architecture.shared.prototype.source.")=>source::dispatch(c,p,m,a),
        "architecture.list"=>list(c,p,a),
        "architecture.map"=>graph_map::read(c,p,a),
        "architecture.map.node.create"=>save_entity_at(c,p,a,true),
        "architecture.map.layout"=>graph_map::write(c,p,a),
        "architecture.map.edge.get"=>{let v=edge(c,p,id(a,"id")?)?;ensure!(v["targetKind"]=="entity","Not a structural relationship");Ok(v)},
        "architecture.map.edge.update"=>graph_map::edit_relationship(c,p,a),
        "architecture.ui.quality_rules"=>quality_rules::active(c,p),
        "architecture.ui.seed"=>seed_ui(c,p),
        "architecture.ui.bundle.export"=>ui_transfer::export_bundle(c,p,a),
        "architecture.ui.bundle.import"=>ui_transfer::import_bundle(c,p,a),
        "architecture.ui.asset.import"=>ui_assets::import(c,p,a),
        "architecture.ui.asset.get"=>ui_assets::get(c,p,s(a,"hash")?),
        "architecture.ui.asset.count"=>Ok(json!({"count":ui_assets::count(c,p)?})),
        "architecture.knowledge.links"=>{let mut req=a.clone();req["targetKind"]=json!("note");knowledge_links(c,p,&req)},
        "architecture.record.links"=>knowledge_links(c,p,a),
        "architecture.target.search"=>external_candidates(c,p,a),
        "architecture.shared.search"=>shared_search(c,p,a),
        "architecture.shared.get"=>shared_get(c,p,a),
        "architecture.shared.prototype.read"=>prototype_read(c,p,a),
        "architecture.shared.prototype.edit"=>prototype_edit(c,p,a),
        "architecture.shared.relations"=>shared_relations(c,p,a),
        "architecture.shared.create"|"architecture.shared.update"|"architecture.shared.archive"|"architecture.shared.restore"|"architecture.shared.edge.create"|"architecture.shared.edge.update"|"architecture.shared.edge.archive"|"architecture.shared.edge.restore"=>shared_write(c,p,m,a),
        "architecture.get"=>entity(c,p,id(a,"id")?),
        "architecture.revision"=>historical_entity(c,p,id(a,"id")?,s(a,"revision")?),
        "architecture.save"=>save_entity(c,p,a),
        "architecture.archive"=>archive(c,p,a,"entity",true),
        "architecture.restore"=>archive(c,p,a,"entity",false),
        "architecture.edges"=>edges(c,p,a),
        "architecture.edge.create"=>create_edge(c,p,a),
        "architecture.edge.update"=>edit_edge(c,p,a),
        "architecture.edge.archive"=>archive(c,p,a,"edge",true),
        "architecture.edge.restore"=>archive(c,p,a,"edge",false),
        "architecture.source.inspect"=>inspect_source(c,p,a),
        "architecture.source.review"=>reconnect::review(c,p,a),
        "architecture.source.reconnect"=>reconnect::apply(c,p,a),
        "architecture.history"=>{
            let i=id(a,"id")?;let typ=s(a,"entityType")?;
            ensure!(["entity","edge"].contains(&typ),"Invalid history kind");
            if typ=="entity"{entity(c,p,i)?;}else{edge(c,p,i)?;}
            let(l,o)=page(a);let l=l.min(10);
            let mut st=c.prepare("SELECT snapshot FROM architecture_history WHERE project_id=? AND entity_type=? AND id=? ORDER BY revision DESC LIMIT ? OFFSET ?")?;
            let items=st.query_map(params![p,typ,i,l+1,o],|r|r.get::<_,String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?.into_iter().map(|s|serde_json::from_str::<Value>(&s).map_err(Into::into)).collect::<Result<Vec<_>>>()?;
            Ok(paged(items,l,o))
        },
        _=>bail!("Unknown architecture operation")
    }
}
pub(super) fn export(c:&Connection,p:&str,out:&mut impl Write)->Result<()>{
    write!(out,",\"architecture\":{{")?;
    for (idx,(key,sql)) in [
        ("entities",format!("SELECT {ENTITY} FROM architecture_entities WHERE project_id=? ORDER BY id")),
        ("relationships",format!("SELECT {EDGE} FROM architecture_edges WHERE project_id=? ORDER BY id")),
        ("history","SELECT snapshot FROM architecture_history WHERE project_id=? ORDER BY entity_type,id,revision".into())
    ].into_iter().enumerate(){
        if idx>0{write!(out,",")?;}write!(out,"\"{key}\":[")?;
        let mut st=c.prepare(&sql)?;let mut rows=st.query([p])?;let mut first=true;
        while let Some(r)=rows.next()?{if !first{write!(out,",")?;}first=false;
            let value=match idx{0=>entity_row(r)?,1=>edge_row(r)?,_=>serde_json::from_str(&r.get::<_,String>(0)?)?};
            serde_json::to_writer(&mut *out,&value)?;
        }write!(out,"]")?;
    }graph_map::export(c,p,out)?;write!(out,"}}")?;Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    fn uid()->String{Uuid::new_v4().to_string()}
    #[test]fn shared_write_is_revisioned_and_scope_bound(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);
        let x=uid();let y=uid();let edge_id=uid();
        let mut create=json!({"projectId":p,"id":x,"name":"Prototype","kind":"UI pattern","status":"Planned","description":"First","model":{"ui":{"subtype":"Prototype","key":"prototype.cloud","provenance":"Declared","nodes":[]}}});
        assert!(dispatch(&mut c,"architecture.shared.create",&create).is_err());
        create["architectureWrite"]=json!(true);assert_eq!(dispatch(&mut c,"architecture.shared.create",&create).unwrap()["revision"],"1");
        assert!(dispatch(&mut c,"architecture.shared.create",&create).is_err());
        let update=json!({"projectId":p,"architectureWrite":true,"id":x,"revision":"1","patch":{"description":"Second"}});
        assert_eq!(dispatch(&mut c,"architecture.shared.update",&update).unwrap()["revision"],"2");
        assert!(dispatch(&mut c,"architecture.shared.update",&update).is_err());
        assert_eq!(entity(&c,&p,&x).unwrap()["model"]["ui"]["key"],"prototype.cloud");
        let mut foreign=update.clone();foreign["projectId"]=json!(q);assert!(dispatch(&mut c,"architecture.shared.update",&foreign).is_err());
        dispatch(&mut c,"architecture.shared.create",&json!({"projectId":p,"architectureWrite":true,"id":y,"name":"Screen","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Screen/flow","key":"screen.cloud","provenance":"Declared"}}})).unwrap();
        let mut relation=json!({"projectId":p,"architectureWrite":true,"id":edge_id,"fromId":x,"targetKind":"entity","targetId":y,"relation":"illustrates","rationale":"Reference"});
        dispatch(&mut c,"architecture.shared.edge.create",&relation).unwrap();
        relation["revision"]=json!("1");relation["rationale"]=json!("Revised");
        assert_eq!(dispatch(&mut c,"architecture.shared.edge.update",&relation).unwrap()["revision"],"2");
        relation["revision"]=json!("2");assert_eq!(dispatch(&mut c,"architecture.shared.edge.archive",&relation).unwrap()["archived"],true);
        assert_eq!(dispatch(&mut c,"architecture.shared.relations",&json!({"projectId":p,"architectureWrite":true,"id":x,"archived":true})).unwrap()["items"][0]["id"],edge_id);
        relation["revision"]=json!("3");assert_eq!(dispatch(&mut c,"architecture.shared.edge.restore",&relation).unwrap()["archived"],false);
        let n=uid();save_note(&mut c,&json!({"projectId":p,"id":n,"title":"Private","kind":"Decision","summary":"","body":"","provenance":"Declared","visibility":"Local"})).unwrap();
        assert!(dispatch(&mut c,"architecture.shared.edge.create",&json!({"projectId":p,"architectureWrite":true,"id":uid(),"fromId":x,"targetKind":"note","targetId":n,"relation":"justified-by","rationale":""})).is_err());
        assert_eq!(dispatch(&mut c,"architecture.shared.archive",&json!({"projectId":p,"architectureWrite":true,"id":x,"revision":"2"})).unwrap()["revision"],"3");
        assert!(dispatch(&mut c,"architecture.shared.search",&json!({"projectId":p,"query":"prototype.cloud","archived":true})).is_err());
        assert_eq!(dispatch(&mut c,"architecture.shared.search",&json!({"projectId":p,"architectureWrite":true,"query":"prototype.cloud","archived":true})).unwrap()["items"][0]["id"],x);
        assert_eq!(dispatch(&mut c,"architecture.shared.restore",&json!({"projectId":p,"architectureWrite":true,"id":x,"revision":"3"})).unwrap()["revision"],"4");
    }
    #[test]fn ucs_frame_version_survives_revisioned_save(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let entity=uid();let node=uid();
        let mut req=json!({"projectId":p,"id":entity,"name":"Canonical","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.ucs","provenance":"Declared","frames":[{"name":"Main","width":900,"height":600,"background":"","compositionVersion":1}],"nodes":[{"id":node,"kind":"Text","label":"Example","value":"","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.text","componentRevision":"1"}],"initialScreen":"Main"}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(saved["model"]["ui"]["frames"][0]["compositionVersion"],1);
        req["revision"]=json!("1");req["model"]["ui"]["frames"][0]["compositionVersion"]=json!(2);assert!(dispatch(&mut c,"architecture.save",&req).is_err());
    }
    #[test]fn ucs_source_link_persists_validated_baseline_and_rejects_recursive_source(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let entity=uid();let node=uid();
        let frame=json!({"name":"Main","width":900,"height":600,"background":"","compositionVersion":1});
        let nodes=json!([{"id":node,"kind":"Text","label":"Original","value":"","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.text","componentRevision":"1"}]);
        let source=json!({"format":"architect-composition-v1","library":"architect.native.v1","frame":frame,"nodes":nodes});
        let mut linked=frame.clone();linked["sourceLink"]=json!({"sourceName":"Main","baseline":source.to_string(),"origins":[{"source":node,"local":node}]});
        let mut req=json!({"projectId":p,"id":entity,"name":"Source-linked","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.ucs.link","provenance":"Declared","frames":[linked],"nodes":nodes,"initialScreen":"Main"}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(saved["model"]["ui"]["frames"][0]["sourceLink"],linked["sourceLink"]);
        req["revision"]=json!("1");
        let mut bad=req.clone();bad["model"]["ui"]["frames"][0]["sourceLink"]["origins"]=json!([]);assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
        let mut recursive=source.clone();recursive["frame"]["sourceLink"]=linked["sourceLink"].clone();let mut bad=req.clone();bad["model"]["ui"]["frames"][0]["sourceLink"]["baseline"]=json!(recursive.to_string());assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
    }
    #[test]fn ucs_native_table_data_and_modal_persist(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let entity=uid();let root=uid();let child=uid();let modal=uid();let button=uid();
        let data=json!({"columns":[{"id":"name","label":"Name"},{"id":"progress","label":"Progress","numeric":true}],"rows":[{"id":"a","name":"First","status":"Ready","category":"","reference":"","progress":42,"updated":0}]});
        let mut req=json!({"projectId":p,"id":entity,"name":"Native table and modal","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.ucs.native.table","provenance":"Declared","frames":[{"name":"Main","width":900,"height":600,"background":"","compositionVersion":1}],"nodes":[
            {"id":root,"kind":"Frame","label":"Layout","value":"","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.layout","componentRevision":"1"},
            {"id":child,"kind":"Table","label":"Table","value":"","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.data-table","componentRevision":"1","parentId":root,"slot":"body","tableData":data},
            {"id":modal,"kind":"Modal","label":"Dialog","value":"","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.modal","componentRevision":"1","parentId":root,"slot":"body","expanded":true},
            {"id":button,"kind":"Button","label":"OK","value":"","variant":"primary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.button","componentRevision":"1","parentId":modal,"slot":"actions"}
        ],"initialScreen":"Main"}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();
        assert_eq!(saved["model"]["ui"]["nodes"][1]["tableData"]["rows"][0]["name"],"First");
        assert_eq!(saved["model"]["ui"]["nodes"][1]["tableData"]["rows"][0]["progress"].as_f64(),Some(42.0));
        assert_eq!(saved["model"]["ui"]["nodes"][3]["slot"],"actions");
        req["revision"]=json!("1");
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][1]["tableData"]["rows"][0]["progress"]=json!(101);assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][1]["tableData"]["columns"][0]["display"]=json!("function");assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][1]["tone"]=json!("success");assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][3]["parentId"]=json!(child);assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
    }
    #[test]fn ucs_registry_rejects_unrenderable_drafts_at_save_boundary(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let entity=uid();let root=uid();let child=uid();
        let mut req=json!({"projectId":p,"id":entity,"name":"Registry contract","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.ucs.registry","provenance":"Declared","frames":[{"name":"Main","width":900,"height":600,"background":"","compositionVersion":1}],"nodes":[
            {"id":root,"kind":"Input","label":"Select","value":"a","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.field-select","componentRevision":"1"},
            {"id":child,"kind":"Input","label":"A","value":"a","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.field-option","componentRevision":"1","parentId":root,"slot":"body"}
        ],"initialScreen":"Main"}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(saved["revision"],"1");req["revision"]=json!("1");
        let mut invalid=req.clone();invalid["model"]["ui"]["nodes"][1]["componentKey"]=json!("component.not-installed");assert!(dispatch(&mut c,"architecture.save",&invalid).is_err());
        let mut invalid=req.clone();invalid["model"]["ui"]["nodes"][1]["componentKey"]=json!("component.field-input");assert!(dispatch(&mut c,"architecture.save",&invalid).is_err());
        let mut invalid=req.clone();invalid["model"]["ui"]["nodes"][1]["presentation"]=json!("icon");assert!(dispatch(&mut c,"architecture.save",&invalid).is_err());
        let mut invalid=req.clone();invalid["model"]["ui"]["nodes"][0]["appearance"]=json!({"background":"#ff0000"});assert!(dispatch(&mut c,"architecture.save",&invalid).is_err());
        let mut invalid=req.clone();invalid["model"]["ui"]["nodes"][0]["state"]=json!("Loading");assert!(dispatch(&mut c,"architecture.save",&invalid).is_err());
        let mut invalid=req.clone();invalid["model"]["ui"]["frames"][0]["background"]=json!("#ffffff");assert!(dispatch(&mut c,"architecture.save",&invalid).is_err());
        req["model"]["ui"]["nodes"]=json!([]);assert_eq!(dispatch(&mut c,"architecture.save",&req).unwrap()["revision"],"2");
    }
    #[test]fn ucs_catalogue_shell_and_native_slots_roundtrip(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let entity=uid();let shell=uid();let select=uid();let option=uid();
        let chrome=json!({"projects":[{"id":p,"name":"Fixture project"}],"selectedProjectId":p,"moreProjects":false,"busy":false,"ready":true,"backupBusy":false,"error":"","message":"Ready","mcpActive":false,"remoteActive":false,"darkTheme":true});
        let mut req=json!({"projectId":p,"id":entity,"name":"Catalogue composition","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.ucs.catalogue","provenance":"Declared","frames":[{"name":"Main","width":900,"height":600,"background":"","compositionVersion":1}],"nodes":[
            {"id":shell,"kind":"Frame","label":"Fixture project","value":"project","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.architect-shell","componentRevision":"1","shellChrome":chrome},
            {"id":select,"kind":"Input","label":"Catalogue filter","value":"active","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.field-select","componentRevision":"1","parentId":shell,"slot":"body","actionLabel":"filter"},
            {"id":option,"kind":"Input","label":"Active","value":"active","variant":"secondary","state":"Default","screen":"Main","rect":{"x":0,"y":0,"width":1,"height":1},"componentKey":"component.field-option","componentRevision":"1","parentId":select,"slot":"body"}
        ],"initialScreen":"Main"}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();
        assert_eq!(saved["model"]["ui"]["nodes"][0]["shellChrome"],chrome);
        assert_eq!(saved["model"]["ui"]["nodes"][2]["parentId"],select);
        req["revision"]=json!("1");req["model"]["ui"]["nodes"][0]["shellChrome"]["selectedProjectId"]=json!("unknown");assert!(dispatch(&mut c,"architecture.save",&req).is_err());
    }
    #[test]fn ucs_study01_captured_source_persists_without_losing_native_properties(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let record=uid();
        let source:Value=serde_json::from_str(include_str!("architecture/study01-acquired-fixture.json")).unwrap();
        let mut ui=source.clone();ui["subtype"]=json!("Prototype");ui["key"]=json!("prototype.architect.visual-catalogue.study-01");ui["provenance"]=json!("Declared");
        let mut request=json!({"projectId":p,"id":record,"name":"Study 01","kind":"UI pattern","status":"Planned","description":"Synthetic capture fixture","model":{"ui":ui}});
        let initial=dispatch(&mut c,"architecture.save",&request).unwrap();assert_eq!(initial["revision"],"1");
        let restored=dispatch(&mut c,"architecture.get",&json!({"projectId":p,"id":record})).unwrap();
        let actual=&restored["model"]["ui"];assert_eq!(actual["frames"],source["frames"]);
        let original=source["nodes"].as_array().unwrap();let persisted=actual["nodes"].as_array().unwrap();assert_eq!(original.len(),177);assert_eq!(persisted.len(),original.len());
        for (expected,got) in original.iter().zip(persisted){for (key,value) in expected.as_object().unwrap(){assert_eq!(got.get(key),Some(value),"Native property lost: {} {}",expected["id"],key);}}
        request=restored.clone();request["name"]=json!("Study 01 revised");let revised=dispatch(&mut c,"architecture.save",&request).unwrap();assert_eq!(revised["revision"],"2");
        let old=dispatch(&mut c,"architecture.revision",&json!({"projectId":p,"id":record,"revision":"1"})).unwrap();assert_eq!(old["model"]["ui"],actual.clone());
    }
    #[test]fn ui_catalogue_revision_scope_and_validation(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=project(&mut c);let q=project(&mut c);
        let seed=json!({"projectId":p});
        let seeded=dispatch(&mut c,"architecture.ui.seed",&seed).unwrap();assert_eq!(seeded["created"],148);
        let contract:Value=serde_json::from_str(include_str!("../../../apps/desktop/renderer/ui/contract.json")).unwrap();
        for name in contract["components"].as_array().unwrap(){let found:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM architecture_entities WHERE project_id=?1 AND kind='UI pattern' AND name=?2)",params![p,name.as_str().unwrap()],|r|r.get(0)).unwrap();assert!(found,"Missing UI catalogue component {}",name);}
        assert_eq!(dispatch(&mut c,"architecture.ui.seed",&seed).unwrap()["created"],0);
        let result=dispatch(&mut c,"architecture.list",&json!({"projectId":p,"domain":"ui","query":"component.button"})).unwrap();
        assert_eq!(result["items"][0]["uiKey"],"component.button");
        assert_eq!(dispatch(&mut c,"architecture.list",&json!({"projectId":q,"domain":"ui"})).unwrap()["items"],json!([]));
        let matched=dispatch(&mut c,"architecture.list",&json!({"projectId":p,"domain":"ui","surface":"sidebar","task":"navigate"})).unwrap();assert!(matched["items"].as_array().unwrap().iter().any(|e|e["uiKey"]=="component.nav-button"));assert!(matched["items"].as_array().unwrap().iter().any(|e|e["uiKey"]=="component.button"));
        let i=uid();
        let mut req=json!({"projectId":p,"id":i,"name":"Prototype","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.test","provenance":"Declared","nodes":[{"id":uid(),"kind":"Button","label":"Save","variant":"primary","state":"Default"}]}}});
        let v=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(v["model"]["ui"]["nodes"][0]["label"],"Save");
        req["revision"]=json!("1");req["model"]["ui"]["nodes"][0]["kind"]=json!("Script");assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req["model"]["ui"]["nodes"][0]["kind"]=json!("Text");assert_eq!(dispatch(&mut c,"architecture.save",&req).unwrap()["revision"],"2");
        req["id"]=json!(uid());req["revision"]=Value::Null;assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        let hist=dispatch(&mut c,"architecture.history",&json!({"projectId":p,"id":i,"entityType":"entity"})).unwrap();assert_eq!(hist["items"][1]["model"]["ui"]["nodes"][0]["kind"],"Button");
    }
    #[test]fn large_prototype_has_no_content_quota_and_supports_incremental_mcp(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let other=project(&mut c);let proto=uid();
        let frames=(0..128).map(|i|json!({"name":format!("Screen {i}"),"width":3840,"height":2160,"background":""})).collect::<Vec<_>>();
        let nodes=(0..4096).map(|i|json!({"id":uid(),"kind":"Text","label":format!("Element {i}"),"value":"x".repeat(480),"variant":"primary","state":"Default","screen":format!("Screen {}",i%128),"rect":{"x":16,"y":16,"width":200,"height":48}})).collect::<Vec<_>>();
        let mut req=json!({"projectId":p,"id":proto,"name":"Large","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.large","provenance":"Declared","frames":frames,"nodes":nodes,"initialScreen":"Screen 0"}}});
        assert!(req.to_string().len()>2*1024*1024);
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(saved["model"]["ui"]["frames"].as_array().unwrap().len(),128);assert_eq!(saved["model"]["ui"]["nodes"].as_array().unwrap().len(),4096);
        let read=json!({"projectId":p,"id":proto,"section":"frames","revision":"1","limit":10,"budgetBytes":4096});
        let first=dispatch(&mut c,"architecture.shared.prototype.read",&read).unwrap();assert_eq!(first["total"],128);assert_eq!(first["nextOffset"],10);
        let mut edit=json!({"projectId":p,"id":proto,"revision":"1","architectureWrite":true,"operations":[{"op":"putFrame","frame":{"name":"Extra","width":5120,"height":2880,"background":""}},{"op":"putNode","node":{"id":uid(),"kind":"Heading","label":"Extra heading","variant":"primary","state":"Default","screen":"Extra","rect":{"x":0,"y":0,"width":400,"height":64}}}]});
        let receipt=dispatch(&mut c,"architecture.shared.prototype.edit",&edit).unwrap();assert_eq!(receipt["revision"],"2");
        assert!(dispatch(&mut c,"architecture.shared.prototype.edit",&edit).is_err());
        edit["revision"]=json!("2");edit["architectureWrite"]=json!(false);assert!(dispatch(&mut c,"architecture.shared.prototype.edit",&edit).is_err());
        req["projectId"]=json!(other);let mut denied=read.clone();denied["projectId"]=req["projectId"].clone();assert!(dispatch(&mut c,"architecture.shared.prototype.read",&denied).is_err());
        let again=dispatch(&mut c,"architecture.get",&json!({"projectId":p,"id":proto})).unwrap();assert_eq!(again["model"]["ui"]["nodes"].as_array().unwrap().len(),4097);
        let prior=dispatch(&mut c,"architecture.revision",&json!({"projectId":p,"id":proto,"revision":"1"})).unwrap();assert_eq!(prior["model"]["ui"]["nodes"].as_array().unwrap().len(),4096);
    }
    #[test]fn ucs_form_choices_ranges_and_secrets_are_validated(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let entity=uid();let dropdown=uid();let number=uid();let root=uid();let secret=uid();
        let rect=json!({"x":0,"y":0,"width":1,"height":1});
        let mut req=json!({"projectId":p,"id":entity,"name":"Native form","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.form.native","provenance":"Declared","frames":[{"name":"Main","width":900,"height":600,"background":"","compositionVersion":1}],"nodes":[
            {"id":root,"kind":"Frame","label":"Form","value":"","variant":"secondary","state":"Default","screen":"Main","rect":rect,"componentKey":"component.form","componentRevision":"1"},
            {"id":dropdown,"kind":"Input","label":"Choice","value":"b","variant":"secondary","state":"Default","screen":"Main","rect":rect,"componentKey":"component.dropdown","componentRevision":"1","parentId":root,"slot":"body","choices":[{"value":"a","label":"Alpha"},{"value":"b","label":"Beta"}]},
            {"id":number,"kind":"Input","label":"Quantity","value":"2.5","variant":"secondary","state":"Default","screen":"Main","rect":rect,"componentKey":"component.number-field","componentRevision":"1","parentId":root,"slot":"body","range":{"min":0,"max":10,"step":0.5}},
            {"id":secret,"kind":"Input","label":"Password","value":"","variant":"secondary","state":"Default","screen":"Main","rect":rect,"componentKey":"component.password-field","componentRevision":"1","parentId":root,"slot":"body"}
        ],"initialScreen":"Main"}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();
        assert_eq!(saved["model"]["ui"]["nodes"][1]["choices"][1]["label"],"Beta");
        assert_eq!(saved["model"]["ui"]["nodes"][2]["range"]["step"].as_f64(),Some(0.5));
        req["revision"]=json!("1");
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][1]["value"]=json!("unknown");assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][1]["choices"][1]["value"]=json!("a");assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][2]["range"]["step"]=json!(0);assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
        let mut bad=req.clone();bad["model"]["ui"]["nodes"][3]["value"]=json!("not a real credential");assert!(dispatch(&mut c,"architecture.save",&bad).is_err());
    }
    #[test]fn reusable_ucs_definition_is_validated_and_persisted(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let entity=uid();let child=uid();let instance=uid();let definition_id=uid();let definition_key=format!("component.composed.{}",definition_id);
        let rect=json!({"x":0,"y":0,"width":1,"height":1});
        let source=json!({"format":"architect-composition-v1","library":"architect.native.v1","frame":{"name":"Shared","width":900,"height":600,"background":"","compositionVersion":1},"nodes":[{"id":child,"kind":"Text","label":"Reusable text","value":"","variant":"secondary","state":"Default","screen":"Shared","rect":rect,"componentKey":"component.text","componentRevision":"1"}]}).to_string();
        let mut req=json!({"projectId":p,"id":entity,"name":"Reusable instances","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.reuse","provenance":"Declared","frames":[{"name":"Main","width":900,"height":600,"background":"","compositionVersion":1}],"nodes":[{"id":instance,"kind":"Frame","label":"Shared","value":"","variant":"secondary","state":"Default","screen":"Main","rect":rect,"componentKey":"component.composed","componentRevision":"1","definition":{"key":definition_key,"revision":"1","source":source}}]}}});
        assert!(dispatch(&mut c,"architecture.save",&req).is_err(),"Unregistered definition must fail");
        let decoded:Value=serde_json::from_str(&source).unwrap();
        let mut definition=json!({"projectId":p,"id":definition_id,"name":"Reusable text","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":definition_key,"provenance":"Declared","frames":[decoded["frame"].clone()],"nodes":decoded["nodes"].clone(),"initialScreen":"Shared"}}});
        dispatch(&mut c,"architecture.save",&definition).unwrap();
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(saved["model"]["ui"]["nodes"][0]["definition"]["source"],source);
        definition["revision"]=json!("1");definition["model"]["ui"]["nodes"][0]["label"]=json!("New revision");
        dispatch(&mut c,"architecture.save",&definition).unwrap();
        let mut historical=req.clone();historical["revision"]=json!("1");assert!(dispatch(&mut c,"architecture.save",&historical).is_ok(),"Pinned r1 remains valid after r2");
        req["revision"]=json!("2");
        let mut forged=req.clone();let mut changed=decoded.clone();changed["nodes"][0]["label"]=json!("Forged");forged["model"]["ui"]["nodes"][0]["definition"]["source"]=json!(changed.to_string());assert!(dispatch(&mut c,"architecture.save",&forged).is_err());
        let q=project(&mut c);let mut foreign=req.clone();foreign["projectId"]=json!(q);foreign["id"]=json!(uid());foreign["revision"]=Value::Null;assert!(dispatch(&mut c,"architecture.save",&foreign).is_err());
        req["revision"]=json!("2");req["model"]["ui"]["nodes"][0]["componentRevision"]=json!("2");assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req["model"]["ui"]["nodes"][0]["componentRevision"]=json!("1");
        // A registered second-level component may contain the pinned first-level component.
        let nested_id=uid();let nested_key=format!("component.composed.{}",nested_id);
        let nested_node=req["model"]["ui"]["nodes"][0].clone();
        let nested_frame=req["model"]["ui"]["frames"][0].clone();
        let nested_source=json!({"format":"architect-composition-v1","library":"architect.native.v1","frame":nested_frame,"nodes":[nested_node]}).to_string();
        let nested=json!({"projectId":p,"id":nested_id,"name":"Nested definition","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":nested_key,"provenance":"Declared","frames":[nested_frame],"nodes":[nested_node],"initialScreen":"Main"}}});
        dispatch(&mut c,"architecture.save",&nested).unwrap();
        let mut outer=req.clone();outer["model"]["ui"]["nodes"][0]["definition"]=json!({"key":nested_key,"revision":"1","source":nested_source});assert!(dispatch(&mut c,"architecture.save",&outer).is_ok(),"Registered nested definition must persist");
        req["revision"]=json!("3");
        let mut recursive:Value=serde_json::from_str(&source).unwrap();recursive["nodes"][0]["definition"]=json!({"key":definition_key,"revision":"1","source":source});
        req["model"]["ui"]["nodes"][0]["definition"]["source"]=json!(recursive.to_string());assert!(dispatch(&mut c,"architecture.save",&req).is_err());
    }
    #[test]fn composed_prototype_parent_slots_and_layout_are_validated(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let id=uid();let parent=uid();let child=uid();
        let layout=json!({"direction":"grid","gap":3,"padding":4,"align":"stretch","columns":3});
        let rect=json!({"x":0,"y":0,"width":200,"height":100});
        let mut req=json!({"projectId":p,"id":id,"name":"Composed prototype","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.composed","provenance":"Declared","frames":[{"name":"Main","width":900,"height":600,"background":"","layout":layout},{"name":"Other","width":900,"height":600,"background":""}],"nodes":[{"id":parent,"kind":"Card","label":"Panel","value":"","variant":"secondary","state":"Default","screen":"Main","rect":rect,"componentKey":"component.panel","componentRevision":"1","layout":layout,"widthMode":"fill","heightMode":"hug"},{"id":child,"kind":"Button","label":"Save","value":"","variant":"primary","state":"Default","screen":"Main","rect":rect,"componentKey":"component.button","componentRevision":"1","parentId":parent,"slot":"actions","widthMode":"hug","heightMode":"fixed"}]}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(saved["model"]["ui"]["frames"][0]["layout"],layout);assert_eq!(saved["model"]["ui"]["nodes"][1]["parentId"],parent);assert_eq!(saved["model"]["ui"]["nodes"][1]["slot"],"actions");
        req["revision"]=json!("1");let original=req.clone();
        req["model"]["ui"]["nodes"][1]["slot"]=json!("inspector");assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req=original.clone();req["model"]["ui"]["nodes"][1]["screen"]=json!("Other");assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req=original.clone();req["model"]["ui"]["nodes"][0]["parentId"]=json!(child);assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req=original.clone();req["model"]["ui"]["nodes"][0]["parentId"]=json!(parent);assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req=original.clone();req["model"]["ui"]["nodes"][0]["layout"]["padding"]=json!(99);assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req=original;req["model"]["ui"]["nodes"][1]["parentId"]=json!(uid());assert!(dispatch(&mut c,"architecture.save",&req).is_err());
    }
    #[test]fn spatial_prototype_bounds_roundtrip_and_revision(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);
        let id=uid();let node=uid();
        let mut req=json!({"projectId":p,"id":id,"name":"Spatial Studio","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.spatial","provenance":"Declared","initialScreen":"Main","frames":[{"name":"Main","width":1440,"height":900,"background":"#202020"},{"name":"Next","width":390,"height":844,"background":""}],"nodes":[{"id":node,"kind":"Button","label":"Open","variant":"primary","state":"Default","screen":"Main","targetScreen":"Next","rect":{"x":120,"y":96,"width":200,"height":48},"appearance":{"background":"#003399","fontSize":18,"radius":6},"componentKey":"component.button","componentRevision":"1"}]}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();
        assert_eq!(saved["model"]["ui"]["frames"][1]["name"],"Next");assert_eq!(saved["model"]["ui"]["nodes"][0]["rect"]["x"],120);
        assert_eq!(saved["model"]["ui"]["nodes"][0]["componentRevision"],"1");assert!(saved["model"]["ui"]["nodes"][0].get("appearance").is_none());
        // Native semantic props persist through the same save/readback path.
        let mut props=req.clone();props["revision"]=json!("1");let n=&mut props["model"]["ui"]["nodes"][0];
        n["size"]=json!("huge");assert!(dispatch(&mut c,"architecture.save",&props).is_err());
        let n=&mut props["model"]["ui"]["nodes"][0];n["size"]=json!("large");n["icon"]=json!("save");n["presentation"]=json!("icon");n["selected"]=json!(true);n["expanded"]=json!(false);n["tone"]=json!("success");n["nativeTitle"]=json!("Edit record");n["actionLabel"]=json!("Apply");
        props["model"]["ui"]["nodes"][0]["selected"]=json!("true");assert!(dispatch(&mut c,"architecture.save",&props).is_err());
        props["model"]["ui"]["nodes"][0]["selected"]=json!(true);
        let validated=validate_model("UI pattern",&props).unwrap();let v=&validated["ui"]["nodes"][0];
        assert_eq!(v["size"],"large");assert_eq!(v["icon"],"save");assert_eq!(v["presentation"],"icon");assert_eq!(v["selected"],true);assert_eq!(v["tone"],"success");assert_eq!(v["nativeTitle"],"Edit record");
        req["revision"]=json!("1");req["model"]["ui"]["nodes"][0]["rect"]["x"]=json!(1300);assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req["model"]["ui"]["nodes"][0]["rect"]["x"]=json!(150);req["model"]["ui"]["nodes"][0]["appearance"]["background"]=json!("url(example.com)");assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req["model"]["ui"]["nodes"][0]["appearance"]["background"]=json!("#004499");let updated=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(updated["revision"],"2");
        let prior=dispatch(&mut c,"architecture.revision",&json!({"projectId":p,"id":id,"revision":"1"})).unwrap();assert_eq!(prior["model"]["ui"]["nodes"][0]["rect"]["x"],120);
    }
    #[test]fn prototype_flow_and_study_pin_exact_revision(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);
        let proto=uid();let mut req=json!({"projectId":p,"id":proto,"name":"Flow","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Prototype","key":"prototype.flow","provenance":"Declared","nodes":[{"id":uid(),"kind":"Button","label":"Next","variant":"primary","state":"Default","screen":"Main","targetScreen":"Next"},{"id":uid(),"kind":"Heading","label":"Second page","variant":"secondary","state":"Default","screen":"Next"}]}}});
        let saved=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(saved["model"]["ui"]["initialScreen"],"Main");
        req["revision"]=json!("1");req["model"]["ui"]["nodes"][0]["targetScreen"]=json!("Missing");assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        req["model"]["ui"]["nodes"][0]["targetScreen"]=json!("Next");req["model"]["ui"]["nodes"][1]["label"]=json!("Second revision");dispatch(&mut c,"architecture.save",&req).unwrap();
        let alternative=uid();let study=uid();
        let mut study_req=json!({"projectId":p,"id":study,"name":"Study","kind":"UI pattern","status":"Planned","description":"","model":{"ui":{"subtype":"Study","key":"study.flow","provenance":"Declared","alternatives":[{"id":alternative,"entityId":proto,"revision":"1","evaluation":"Test navigation"}],"chosenAlternative":alternative}}});
        let s=dispatch(&mut c,"architecture.save",&study_req).unwrap();assert_eq!(s["model"]["ui"]["chosenAlternative"],alternative);
        let prior=dispatch(&mut c,"architecture.revision",&json!({"projectId":p,"id":proto,"revision":"1"})).unwrap();assert_eq!(prior["model"]["ui"]["nodes"][1]["label"],"Second page");
        study_req["projectId"]=json!(q);study_req["id"]=json!(uid());assert!(dispatch(&mut c,"architecture.save",&study_req).is_err());
        let shared=dispatch(&mut c,"architecture.shared.get",&json!({"projectId":p,"id":proto,"revision":"1","historical":true,"field":"model","budgetBytes":4096})).unwrap();
        assert_eq!(shared["revision"],"1");
    }
    #[test]
    fn one_model_item_update_preserves_siblings_and_checks_scope_before_mutation() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let id = uid();
        let key = uid();
        let request = json!({"projectId":p,"id":id,"name":"Station","kind":"Data entity","status":"Planned",
            "description":"Transfers","model":{"fields":[
                {"id":key,"name":"Stop","type":"string","required":true,"description":"Stop name"},
                {"id":uid(),"name":"Order","type":"number","required":true}
            ]}});
        dispatch(&mut c, "architecture.save", &request).unwrap();
        let before = entity(&c,&p,&id).unwrap();
        let mut edit = json!({"projectId":p,"architectureWrite":true,"id":id,"revision":"1",
            "patch":{"description":"Accessible transfers","modelItem":{"id":key,"required":false}}});
        let method = "architecture.shared.update";
        for bad in [
            json!({"id":key}),json!({"id":uid(),"name":"Missing"}),json!({"name":"No ID"}),
            json!({"id":key,"protocol":"POST"}),json!({"id":key,"required":"false"}),
            json!({"id":key,"name":"order"}),json!({"id":key,"description":null})
        ] {
            let mut denied = edit.clone();
            denied["patch"]["modelItem"] = bad;
            assert!(dispatch(&mut c, method, &denied).is_err());
        }
        for (k,v) in [("model", json!({})), ("kind",json!("Event"))] {
            let mut mixed = edit.clone();
            mixed["patch"][k] = v;
            assert!(dispatch(&mut c, method, &mixed).is_err());
        }
        edit["architectureWrite"] = json!(false);
        assert!(dispatch(&mut c, method, &edit).is_err());
        assert_eq!(entity(&c,&p,&id).unwrap(), before);
        edit["architectureWrite"] = json!(true);
        assert_eq!(dispatch(&mut c, method, &edit).unwrap()["revision"], "2");
        assert!(dispatch(&mut c, method, &edit).is_err());
        let after = entity(&c,&p,&id).unwrap();
        let mut expected = before["model"].clone();
        expected["fields"][0]["required"] = json!(false);
        assert_eq!(after["model"],expected);
        assert_eq!(after["description"],"Accessible transfers");
        assert_eq!(historical_entity(&c,&p,&id,"1").unwrap()["model"],before["model"]);
    }
    #[test]
    fn contract_operation_windows_follow_the_selected_revision() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = super::super::dispatch(&mut c, "project.create", &json!({"name":"Freight"})).unwrap()["id"].clone();
        let contract = uid();
        let op = json!({"id":uid(),"name":"ApplyHandoff","input":"é".repeat(480),"output":"領".repeat(300),"protocol":"POST","errors":"Busy"});
        let mut entity = json!({"projectId":p,"id":contract,"name":"Freight API","kind":"Contract","status":"Planned","description":"",
            "model":{"operations":[{"id":uid(),"name":"CloseManifest"},op]}});
        dispatch(&mut c, "architecture.save", &entity).unwrap();
        let mut query = json!({"projectId":p,"id":contract,"field":"operations","itemName":"applyhandoff","budgetBytes":1024});
        let first = dispatch(&mut c, "architecture.shared.get", &query).unwrap();
        assert_eq!(first["itemName"], "ApplyHandoff");
        assert!(first["nextOffset"].is_number());
        query["bodyOffset"] = first["nextOffset"].clone();
        assert!(dispatch(&mut c, "architecture.shared.get", &query).is_err());
        query["revision"] = first["revision"].clone();
        let mut encoded = first["value"].as_str().unwrap().to_owned();
        loop {
            let page = dispatch(&mut c, "architecture.shared.get", &query).unwrap();
            encoded.push_str(page["value"].as_str().unwrap());
            if page["nextOffset"].is_null() { break; }
            query["bodyOffset"] = page["nextOffset"].clone();
        }
        assert_eq!(serde_json::from_str::<Value>(&encoded).unwrap(), op);
        entity["revision"] = json!("1");
        entity["model"]["operations"][0]["name"] = json!("ApplyHandoff");
        entity["model"]["operations"][1]["name"] = json!("AcceptHandoff");
        dispatch(&mut c, "architecture.save", &entity).unwrap();
        let by_id=json!({"projectId":p,"id":contract,"itemId":op["id"]});
        let current=dispatch(&mut c,"architecture.shared.get",&by_id).unwrap();
        assert_eq!(current["itemName"],"AcceptHandoff");
        assert_eq!(current["field"],"operations");
        assert_eq!(current["revision"],"2");
        let selected:Value=serde_json::from_str(current["value"].as_str().unwrap()).unwrap();
        assert_eq!(selected["id"],op["id"]);
        let by_name=json!({"projectId":p,"id":contract,"itemName":"applyhandoff"});
        let replacement=dispatch(&mut c,"architecture.shared.get",&by_name).unwrap();
        assert_ne!(serde_json::from_str::<Value>(replacement["value"].as_str().unwrap()).unwrap()["id"],op["id"]);
        for (key,value) in [("itemId",json!(uid())),("itemId",json!("")),("itemName",op["name"].clone()),
            ("field",json!("fields")),("revision",json!("1")),("bodyOffset",json!(5))] {
            let mut invalid=by_id.clone();
            invalid[key]=value;
            assert!(dispatch(&mut c,"architecture.shared.get",&invalid).is_err());
        }
        let mut prior=by_id;
        prior["historical"]=json!(true);
        prior["revision"]=json!("1");
        assert_eq!(dispatch(&mut c,"architecture.shared.get",&prior).unwrap()["itemName"],"ApplyHandoff");
        query["bodyOffset"] = json!(0);
        assert!(dispatch(&mut c, "architecture.shared.get", &query).is_err());
        query["historical"] = json!(true);
        assert_eq!(dispatch(&mut c, "architecture.shared.get", &query).unwrap()["itemName"], "ApplyHandoff");
        query["itemName"] = json!("handoff");
        assert!(dispatch(&mut c, "architecture.shared.get", &query).is_err());
    }
    #[test]fn typed_models_and_cardinality_are_revisioned_and_validated(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Models"})).unwrap()["id"].as_str().unwrap().to_string();
        let one=uid();let two=uid();let field_id=uid();
        let mut req=json!({"projectId":p,"id":one,"name":"Customer","kind":"Data entity","status":"Planned","description":"","model":{"fields":[{"id":field_id,"name":"identifier","type":"UUID","required":true,"description":"Stable ID"}]}});
        let v=dispatch(&mut c,"architecture.save",&req).unwrap();assert_eq!(v["model"]["fields"][0]["id"],field_id);
        let x=dispatch(&mut c,"architecture.shared.get",&json!({"projectId":p,"id":one,"field":"model","budgetBytes":2048})).unwrap();
        assert_eq!(serde_json::from_str::<Value>(x["value"].as_str().unwrap()).unwrap(),v["model"]);
        dispatch(&mut c,"architecture.save",&json!({"projectId":p,"id":two,"name":"Order","kind":"Data entity","status":"Planned","description":""})).unwrap();
        let edge=uid();let rel=json!({"projectId":p,"id":edge,"fromId":one,"targetKind":"entity","targetId":two,"relation":"relates-to","rationale":"","cardinality":{"from":"1","to":"0..*"}});
        assert_eq!(dispatch(&mut c,"architecture.edge.create",&rel).unwrap()["cardinality"]["to"],"0..*");
        req["revision"]=json!("1");req["kind"]=json!("Component");req["model"]=json!({});assert!(dispatch(&mut c,"architecture.save",&req).is_err());
        let states=[uid(),uid()];let machine=uid();
        let mut model=json!({"projectId":p,"id":machine,"name":"Lifecycle","kind":"State machine","status":"Planned","description":"","model":{"states":[{"id":states[0],"name":"Open"},{"id":states[1],"name":"Closed"}],"initialState":states[0],"transitions":[{"id":uid(),"from":states[0],"to":uid(),"trigger":"close"}]}});
        assert!(dispatch(&mut c,"architecture.save",&model).is_err());model["model"]["transitions"][0]["to"]=json!(states[1]);
        assert_eq!(dispatch(&mut c,"architecture.save",&model).unwrap()["model"]["initialState"],states[0]);
        for (entity, field, name, id) in [(&one, "fields", "identifier", &field_id), (&machine, "states", "Closed", &states[1])] {
            let read = json!({"projectId":p,"id":entity,"field":field,"itemName":name});
            let page = dispatch(&mut c, "architecture.shared.get", &read).unwrap();
            assert_eq!(serde_json::from_str::<Value>(page["value"].as_str().unwrap()).unwrap()["id"], *id);
        }
    }
    #[test]fn external_edges_are_project_scoped_and_grant_filtered(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_string();
        let q=super::super::dispatch(&mut c,"project.create",&json!({"name":"Other"})).unwrap()["id"].as_str().unwrap().to_string();
        let e=uid();dispatch(&mut c,"architecture.save",&json!({"projectId":p,"id":e,"name":"Core","kind":"Component","status":"Planned","description":""})).unwrap();
        let doc=uid();let private=uid();let foreign=uid();
        for (pr,i) in [(&p,&doc),(&p,&private),(&q,&foreign)]{
            super::super::dispatch(&mut c,"document.save",&json!({"projectId":pr,"id":i,"title":"Manual","summary":""})).unwrap();
        }
        let mut request=json!({"projectId":p,"id":uid(),"fromId":e,"targetKind":"document","targetId":foreign,"relation":"documents","rationale":"PRIVATE_RATIONALE"});
        assert!(dispatch(&mut c,"architecture.edge.create",&request).is_err());
        for i in [&doc,&private]{request["id"]=json!(uid());request["targetId"]=json!(i);dispatch(&mut c,"architecture.edge.create",&request).unwrap();}
        let result=dispatch(&mut c,"architecture.record.links",&json!({"projectId":p,"id":doc,"targetKind":"document"})).unwrap();
        assert_eq!(result["items"][0]["entityId"],e);
        let mut query=json!({"projectId":p,"id":e,"targetKind":"document","budgetBytes":1024});
        assert!(dispatch(&mut c,"architecture.shared.relations",&query).is_err());query["sharedDocumentId"]=json!(doc);
        let result=dispatch(&mut c,"architecture.shared.relations",&query).unwrap();assert_eq!(result["items"].as_array().unwrap().len(),1);assert_eq!(result["items"][0]["target"]["id"],doc);assert!(!result.to_string().contains("PRIVATE_RATIONALE"));assert!(!result.to_string().contains(&private));
        assert!(dispatch(&mut c,"architecture.record.links",&json!({"projectId":q,"id":doc,"targetKind":"document"})).is_err());
        let section = uid();
        super::super::dispatch(&mut c, "document.section.save", &json!({
            "projectId":p,"documentId":doc,"id":section,"title":"Cutoff rule","body":"Procedure"
        })).unwrap();
        request["id"]=json!(uid());
        request["targetKind"]=json!("section");
        request["targetId"]=json!(section);
        dispatch(&mut c,"architecture.edge.create",&request).unwrap();
        for (kind,record) in [("document",&doc),("section",&section)] {
            let reverse = json!({"projectId":p,"subjectKind":kind,"id":record,"sharedDocumentId":doc});
            let links = dispatch(&mut c,"architecture.shared.relations",&reverse).unwrap();
            assert_eq!(links["items"][0]["target"]["id"],e);
            assert_eq!(links["items"][0]["direction"],"incoming");
            assert!(!links.to_string().contains("PRIVATE_RATIONALE"));
            for grant in [Value::Null,json!(private),json!(foreign)] {
                let mut denied=reverse.clone();denied["sharedDocumentId"]=grant;
                assert!(dispatch(&mut c,"architecture.shared.relations",&denied).is_err());
            }
        }
        let reverse=json!({"projectId":p,"id":section,"subjectKind":"section","sharedDocumentId":doc});
        dispatch(&mut c,"architecture.archive",&json!({"projectId":p,"id":e,"revision":"1"})).unwrap();
        assert_eq!(dispatch(&mut c,"architecture.shared.relations",&reverse).unwrap()["items"],json!([]));
        super::super::dispatch(&mut c,"document.section.archive",&json!({"projectId":p,"documentId":doc,"id":section,"revision":"1"})).unwrap();
        assert!(dispatch(&mut c,"architecture.shared.relations",&reverse).is_err());
    }
    #[test]fn knowledge_backlinks_are_scoped_paginated_and_preserve_archive(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"One"})).unwrap()["id"].as_str().unwrap().to_string();
        let other=super::super::dispatch(&mut c,"project.create",&json!({"name":"Other"})).unwrap()["id"].as_str().unwrap().to_string();
        let n=uid();
        save_note(&mut c,&json!({"projectId":p,"id":n,"title":"Decision","kind":"Decision","summary":"","body":"Private","provenance":"Declared","visibility":"Local"})).unwrap();
        let e=uid();
        dispatch(&mut c,"architecture.save",&json!({"projectId":p,"id":e,"name":"Core","kind":"Component","status":"Planned","description":""})).unwrap();
        let first=uid();let second=uid();
        for (i,relation) in [(&first,"justified-by"),(&second,"documents")]{
            dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":i,"fromId":e,"targetKind":"note","targetId":n,"relation":relation,"rationale":"reason"})).unwrap();
        }
        let result=dispatch(&mut c,"architecture.knowledge.links",&json!({"projectId":p,"id":n,"limit":1})).unwrap();
        assert_eq!(result["items"].as_array().unwrap().len(),1);assert_eq!(result["nextOffset"],1);
        assert!(result["items"][0].get("body").is_none());
        let next=dispatch(&mut c,"architecture.knowledge.links",&json!({"projectId":p,"id":n,"limit":1,"offset":1})).unwrap();
        assert_ne!(result["items"][0]["id"],next["items"][0]["id"]);
        assert!(dispatch(&mut c,"architecture.knowledge.links",&json!({"projectId":other,"id":n})).is_err());
        dispatch(&mut c,"architecture.edge.archive",&json!({"projectId":p,"id":first,"revision":"1"})).unwrap();
        dispatch(&mut c,"architecture.archive",&json!({"projectId":p,"id":e,"revision":"1"})).unwrap();
        let result=dispatch(&mut c,"architecture.knowledge.links",&json!({"projectId":p,"id":n})).unwrap();
        assert_eq!(result["items"][0]["id"],second);assert_eq!(result["items"][1]["archived"],true);
        assert_eq!(result["items"][0]["entityArchived"],true);
    }
    fn project(c:&mut Connection)->String{super::super::dispatch(c,"project.create",&json!({"name":"Architecture fixture"})).unwrap()["id"].as_str().unwrap().to_owned()}
    fn create(c:&mut Connection,p:&str,n:&str)->Value{
        dispatch(c,"architecture.save",&json!({"projectId":p,"id":uid(),"name":n,"kind":"Component","status":"Planned","description":"Declared design"})).unwrap()
    }
    fn link(c:&mut Connection,p:&str,from:&Value,to:&Value,relation:&str)->Result<Value>{
        dispatch(c,"architecture.edge.create",&json!({"projectId":p,"id":uid(),"fromId":from["id"],"targetId":to["id"],"targetKind":"entity","relation":relation,"rationale":""}))
    }
    #[test]
    fn catalogue_projection_excludes_studies_and_prototypes_before_paging() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let other = project(&mut c);
        let record = |c: &mut Connection, project: &str, name: &str, subtype: &str, key: &str| {
            dispatch(c, "architecture.save", &json!({
                "projectId":project,"id":uid(),"name":name,"kind":"UI pattern","status":"Planned",
                "description":"Catalogue fixture","model":{"ui":{"subtype":subtype,"key":key,"provenance":"Declared"}}
            })).unwrap()
        };
        let study = record(&mut c, &p, "A study", "Study", "study.inventory-fixture");
        record(&mut c, &p, "B prototype", "Prototype", "prototype.inventory-fixture");
        let component = record(&mut c, &p, "C component", "Component", "component.inventory-fixture");
        let pattern = record(&mut c, &p, "D pattern", "Pattern", "pattern.inventory-fixture");
        let old = record(&mut c, &p, "E archived", "Component", "component.inventory-archived");
        record(&mut c, &other, "Foreign pattern", "Pattern", "pattern.inventory-foreign");
        dispatch(&mut c, "architecture.archive", &json!({
            "projectId":p,"id":old["id"],"revision":old["revision"]
        })).unwrap();

        let mut input = json!({"projectId":p,"domain":"ui","uiReferencesOnly":true,"query":"catalogue","limit":1});
        let first = dispatch(&mut c, "architecture.list", &input).unwrap();
        assert_eq!(first["items"][0]["id"], component["id"]);
        assert_eq!(first["items"][0]["uiKey"], "component.inventory-fixture");
        assert_eq!(first["nextOffset"], 1);
        input["offset"] = first["nextOffset"].clone();
        let second = dispatch(&mut c, "architecture.list", &input).unwrap();
        assert_eq!(second["items"][0]["id"], pattern["id"]);
        assert!(second["nextOffset"].is_null());
        input["offset"] = json!(0);
        input["subtype"] = json!("Study");
        assert_eq!(dispatch(&mut c, "architecture.list", &input).unwrap()["items"], json!([]));
        input.as_object_mut().unwrap().remove("uiReferencesOnly");
        assert_eq!(dispatch(&mut c, "architecture.list", &input).unwrap()["items"][0]["id"], study["id"]);
        input["uiReferencesOnly"] = json!(true);
        input["archived"] = json!(true);
        input["subtype"] = json!("Component");
        assert_eq!(dispatch(&mut c, "architecture.list", &input).unwrap()["items"][0]["id"], old["id"]);
    }
    #[test]
    fn model_inventory_filters_project_kind_and_archive_before_paging() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let other = project(&mut c);
        create(&mut c, &p, "A database client");
        let technology = |c: &mut Connection, project: &str, name: &str| {
            dispatch(c, "architecture.save", &json!({
                "projectId":project,"id":uid(),"name":name,"kind":"Technology",
                "status":"Implemented","description":"Database runtime"
            })).unwrap()
        };
        let first = technology(&mut c, &p, "B engine");
        let second = technology(&mut c, &p, "C engine");
        let archived = technology(&mut c, &p, "D engine");
        technology(&mut c, &other, "Foreign engine");
        dispatch(&mut c, "architecture.archive", &json!({
            "projectId":p,"id":archived["id"],"revision":archived["revision"]
        })).unwrap();

        let mut input = json!({"projectId":p,"domain":"model","entityKind":"Technology","query":"database","limit":1});
        let page = dispatch(&mut c, "architecture.list", &input).unwrap();
        assert_eq!(page["items"][0]["id"], first["id"]);
        assert_eq!(page["nextOffset"], 1);
        input["offset"] = page["nextOffset"].clone();
        let page = dispatch(&mut c, "architecture.list", &input).unwrap();
        assert_eq!(page["items"][0]["id"], second["id"]);
        assert!(page["nextOffset"].is_null());
        input["offset"] = json!(0);
        input["archived"] = json!(true);
        let page = dispatch(&mut c, "architecture.list", &input).unwrap();
        assert_eq!(page["items"][0]["id"], archived["id"]);
        assert!(page["nextOffset"].is_null());
        input["entityKind"] = json!("Unknown");
        assert!(dispatch(&mut c, "architecture.list", &input).is_err());
    }
    #[test]
    fn duplicate_relationships_report_the_conflict_on_create_and_restore() {
        let mut c = init(Connection::open_in_memory().unwrap()).unwrap();
        let p = project(&mut c);
        let from = create(&mut c, &p, "Rail freight");
        let to = create(&mut c, &p, "Router");
        let first = link(&mut c, &p, &from, &to, "depends-on").unwrap();
        let duplicate = link(&mut c, &p, &from, &to, "depends-on").unwrap_err();
        let original = json!({"projectId":p,"id":first["id"],"revision":"1"});
        dispatch(&mut c, "architecture.edge.archive", &original).unwrap();
        let replacement = link(&mut c, &p, &from, &to, "depends-on").unwrap();
        let restore = json!({"projectId":p,"id":first["id"],"revision":"2"});
        let conflict = dispatch(&mut c, "architecture.edge.restore", &restore).unwrap_err();
        for error in [duplicate, conflict] {
            assert_eq!(error.to_string(), "Relationship already exists");
        }
        let reused_id = json!({"projectId":p,"id":first["id"],"fromId":to["id"],"targetId":from["id"],
            "targetKind":"entity","relation":"uses","rationale":""});
        let collision = dispatch(&mut c, "architecture.edge.create", &reused_id).unwrap_err();
        assert_ne!(collision.to_string(), "Relationship already exists");
        let retiring = json!({"projectId":p,"id":replacement["id"],"revision":"1"});
        dispatch(&mut c, "architecture.edge.archive", &retiring).unwrap();
        assert_eq!(dispatch(&mut c, "architecture.edge.restore", &restore).unwrap()["revision"], "3");
        link(&mut c, &p, &to, &from, "depends-on").unwrap();
        link(&mut c, &p, &from, &to, "uses").unwrap();
    }
    #[test]fn relationships_scope_cycles_revision_and_archive(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);
        let a=create(&mut c,&p,"Core");let b=create(&mut c,&p,"Store");let d=create(&mut c,&p,"Index");let foreign=create(&mut c,&q,"Private");
        let ab=link(&mut c,&p,&a,&b,"contains").unwrap();link(&mut c,&p,&b,&d,"contains").unwrap();
        assert!(link(&mut c,&p,&d,&a,"contains").is_err());assert!(link(&mut c,&p,&a,&b,"contains").is_err());
        assert!(link(&mut c,&p,&a,&foreign,"depends-on").is_err());assert!(link(&mut c,&p,&a,&a,"uses").is_err());
        link(&mut c,&p,&d,&a,"depends-on").unwrap(); // dependency cycles are observations of design, not containment
        let mut edit=a.clone();edit["name"]=json!("Core revised");assert_eq!(dispatch(&mut c,"architecture.save",&edit).unwrap()["revision"],"2");
        assert!(dispatch(&mut c,"architecture.save",&edit).is_err());
        dispatch(&mut c,"architecture.archive",&json!({"projectId":p,"id":b["id"],"revision":"1"})).unwrap();
        let es=dispatch(&mut c,"architecture.edges",&json!({"projectId":p,"entityId":a["id"]})).unwrap();
        assert!(es["items"].as_array().unwrap().iter().any(|e|e["id"]==ab["id"]&&e["target"]["archived"]==true));
        dispatch(&mut c,"architecture.edge.archive",&json!({"projectId":p,"id":ab["id"],"revision":"1"})).unwrap();
        assert!(dispatch(&mut c,"architecture.edge.restore",&json!({"projectId":p,"id":ab["id"],"revision":"2"})).is_err());
        dispatch(&mut c,"architecture.restore",&json!({"projectId":p,"id":b["id"],"revision":"2"})).unwrap();
        dispatch(&mut c,"architecture.edge.restore",&json!({"projectId":p,"id":ab["id"],"revision":"2"})).unwrap();
        let history=dispatch(&mut c,"architecture.history",&json!({"projectId":p,"id":a["id"],"entityType":"entity"})).unwrap();
        assert_eq!(history["items"][1]["name"],"Core");
        let mut out=Vec::new();export(&c,&p,&mut out).unwrap();let value:Value=serde_json::from_str(&format!("{{\"test\":0{}}}",String::from_utf8(out).unwrap())).unwrap();assert_eq!(value["architecture"]["entities"].as_array().unwrap().len(),3);
    }
    fn scan_fixture(c:&mut Connection,p:&str)->Value{
        let query=json!({"projectId":p});
        crate::dispatch(c,"repository.scan",&query).unwrap();
        let start=std::time::Instant::now();
        loop {
            let st=crate::dispatch(c,"repository.status",&query).unwrap();
            if st["status"]=="ready" {return st["generation"].clone();}
            assert!(start.elapsed()<Duration::from_secs(10),"Scan timed out: {st}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    #[test]
    fn general_relationships_include_only_authorized_work_before_paging() -> Result<()> {
        let mut c = init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(&mut c,"project.create",&json!({"name":"Links"}))?["id"].clone();
        let component = create(&mut c,p.as_str().unwrap(),"Component");
        for title in ["First","Second"] {
            let work = uid();
            crate::dispatch(&mut c,"work.save",&json!({"projectId":p,"id":work,"requestId":uid(),"title":title,
                "priority":"Normal","status":"Open","objective":"Verify","owner":"","area":"","links":"","nextAction":""}))?;
            dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":uid(),"fromId":component["id"],
                "targetKind":"work","targetId":work,"relation":"implements","rationale":""}))?;
        }
        let mut q=json!({"projectId":p,"id":component["id"],"limit":1});
        assert_eq!(dispatch(&mut c,"architecture.shared.relations",&q)?["items"],json!([]));
        q["collaborationShared"]=json!(true);
        let first=dispatch(&mut c,"architecture.shared.relations",&q)?;
        assert_eq!(first["items"][0]["targetKind"],"work");
        assert_eq!(first["nextOffset"],1);
        q["offset"]=json!(1);
        let second=dispatch(&mut c,"architecture.shared.relations",&q)?;
        assert_ne!(first["items"][0]["id"],second["items"][0]["id"]);
        q["targetKind"]=json!("work");
        assert_eq!(dispatch(&mut c,"architecture.shared.relations",&q)?["items"][0]["id"],second["items"][0]["id"]);
        Ok(())
    }

    #[test]
    fn task_source_previews_continue_without_replaying_or_skipping_anchors() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("architect-task-src-{}", uid()));
        fs::create_dir(&dir)?;
        fs::write(dir.join("api.rs"), "fn api() {}\n")?;
        let mut c = init(Connection::open_in_memory()?)?;
        let p = crate::dispatch(&mut c,"project.create",&json!({"name":"Calls","root":dir}))?["id"].as_str().unwrap().to_owned();
        let generation = scan_fixture(&mut c,&p);
        let scope = crate::dispatch(&mut c,"repository.share.info",&json!({"projectId":p}))?["scopeId"].clone();
        let file = crate::dispatch(&mut c,"repository.semantic.search",&json!({"projectId":p,"query":"api","kind":"symbols","generation":generation}))?;
        let work = uid();
        crate::dispatch(&mut c,"work.save",&json!({"projectId":p,"id":work,"requestId":uid(),"title":"Trace",
            "priority":"Normal","status":"Open","objective":"Verify","owner":"","area":"","links":"","nextAction":""}))?;
        for (name,count) in [("A",3),("B",4),("C",3)] {
            let component = create(&mut c,&p,name);
            let mut edge = json!({"projectId":p,"id":uid(),"fromId":component["id"],"targetKind":"work",
                "targetId":work,"relation":"implements","rationale":""});
            dispatch(&mut c,"architecture.edge.create",&edge)?;
            for start in 0..count {
                edge = json!({"projectId":p,"id":uid(),"fromId":component["id"],"targetKind":"source","relation":"evidence",
                    "rationale":"PRIVATE","source":{"generation":generation,"path":"api.rs","hash":file["items"][0]["hash"],
                    "startByte":start,"endByte":start+1}});
                dispatch(&mut c,"architecture.edge.create",&edge)?;
            }
        }
        let mut query = json!({"projectId":p,"id":work,"grant":{"collaboration":true,"architecture":true}});
        let private = discovery::task(&mut c,&query)?;
        assert!(!private.to_string().contains("api.rs"));
        assert!(!private.to_string().contains("sourcesOmitted"));
        query["grant"]["repositoryScope"] = scope.clone();
        let packet = discovery::task(&mut c,&query)?;
        for (index,expected) in [3,2,3].into_iter().enumerate() {
            let component = &packet["linkedArchitecture"][index];
            assert_eq!(component["sources"].as_array().unwrap().len(),expected);
            assert_eq!(component["sourcesOmitted"] == true,index == 1);
            assert_eq!(component.get("nextSourceOffset").is_some(),index == 1);
        }
        query["budgetBytes"] = json!(2400);
        let small = discovery::task(&mut c,&query)?;
        assert!(context::fits(&small,2400)?);
        assert_eq!(small["linkedArchitecture"].as_array().unwrap().len(),3);
        assert!(!small.to_string().contains("PRIVATE"));
        for component in small["linkedArchitecture"].as_array().unwrap() {
            let shown = component["sources"].as_array().unwrap();
            assert!(!shown.is_empty());
            assert_eq!(component["nextSourceOffset"],shown.len());
            assert_eq!(component["sourcesOmitted"],true);
            let mut args = json!({"projectId":p,"id":component["id"],"targetKind":"source","repositoryScope":scope});
            let all = dispatch(&mut c,"architecture.shared.relations",&args)?;
            args["offset"] = component["nextSourceOffset"].clone();
            assert!(dispatch(&mut c,"architecture.shared.relations",&args).is_err());
            args["generation"] = shown[0]["generation"].clone();
            let rest = dispatch(&mut c,"architecture.shared.relations",&args)?;
            let joined = shown.iter().chain(rest["items"].as_array().unwrap().iter().map(|e| &e["source"]));
            assert!(joined.eq(all["items"].as_array().unwrap().iter().map(|e| &e["source"])));
        }
        fs::remove_dir_all(dir)?;
        Ok(())
    }
    #[test]
    fn source_review_keeps_attachment_choices_explicit_across_pages() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("architect-reconnect-{}", uid()));
        fs::create_dir(&dir)?;
        let mut c = init(Connection::open_in_memory()?)?;
        let p = project(&mut c);
        let owner = create(&mut c, &p, "Ledger");
        let other = create(&mut c, &p, "Audit");
        let attach = |c: &mut Connection, name: &str| -> Result<Value> {
            let path = dir.join(name);
            fs::create_dir(&path)?;
            fs::write(path.join("ledger.rs"), format!("fn balance() {{}}\n// {}\n", "x".repeat(40)))?;
            crate::dispatch(c, "project.update", &json!({"projectId":p,"name":"Ledger","root":path}))?;
            let generation = scan_fixture(c, &p);
            let symbols = crate::dispatch(c, "repository.semantic.search",
                &json!({"projectId":p,"query":"balance","kind":"symbols","generation":generation}))?;
            Ok(json!({"path":"ledger.rs","hash":symbols["items"][0]["hash"],"generation":generation}))
        };
        let add = |c: &mut Connection, mut source: Value, entity: &Value, n: usize, start: usize, rationale: &str| {
            source["startByte"] = json!(start);
            source["endByte"] = json!(start + 1);
            dispatch(c, "architecture.edge.create", &json!({"projectId":p,
                "id":format!("00000000-0000-4000-8000-{n:012}"),"fromId":entity["id"],
                "relation":"evidence","targetKind":"source","source":source,"rationale":rationale}))
        };
        let first = attach(&mut c, "first")?;
        let original = add(&mut c, first.clone(), &owner, 1, 3, "Original")?;
        let independent = add(&mut c, first.clone(), &other, 2, 3, "Other owner")?;
        for n in 3..=40 {
            add(&mut c, first.clone(), &owner, n, 16 + n, "Other range")?;
        }
        let second = attach(&mut c, "second")?;
        let replacement = add(&mut c, second, &owner, 41, 3, "Updated rationale")?;
        let current = attach(&mut c, "current")?;
        let mut request = json!({"projectId":p,"generation":current["generation"]});
        let page = dispatch(&mut c, "architecture.source.review", &request)?;
        assert_eq!(page["items"].as_array().unwrap().len(), 40);
        let choice = &page["items"][0];
        assert_eq!(choice["id"], original["id"]);
        assert!(choice["choiceGroup"].is_string());
        assert_eq!(choice["rationale"], "Original");
        assert!(page["items"].as_array().unwrap()[1..].iter().all(|i|
            i["state"] == "Verified" && i.get("choiceGroup").is_none()));
        request["after"] = page["next"].clone();
        let last = dispatch(&mut c, "architecture.source.review", &request)?;
        let updated = &last["items"][0];
        assert_eq!(updated["id"], replacement["id"]);
        assert_eq!(updated["choiceGroup"], choice["choiceGroup"]);
        assert_eq!(updated["rationale"], "Updated rationale");
        assert_ne!(updated["attachment"], choice["attachment"]);
        assert!(last["next"].is_null());

        let mut batch = json!({"projectId":p,"generation":current["generation"],
            "links":[independent,original,replacement]});
        assert!(dispatch(&mut c, "architecture.source.reconnect", &batch).is_err());
        assert_eq!(dispatch(&mut c, "architecture.source.review", &request)?, last);
        batch["links"] = json!([independent,replacement]);
        assert_eq!(dispatch(&mut c, "architecture.source.reconnect", &batch)?["reconnected"], 2);
        request["after"] = Value::Null;
        let remaining = dispatch(&mut c, "architecture.source.review", &request)?;
        assert_eq!(remaining["items"][0]["state"], "Already linked");
        assert_eq!(remaining["items"][0]["revision"], "1");
        assert!(remaining["items"][0].get("choiceGroup").is_none());
        let history = dispatch(&mut c, "architecture.history", &json!({"projectId":p,
            "id":replacement["id"],"entityType":"edge"}))?;
        assert_eq!(history["items"][1], replacement);
        assert_eq!(history["items"][0]["rationale"], "Updated rationale");
        repository::invalidate(&p);
        fs::remove_dir_all(dir)?;
        Ok(())
    }
    #[test]fn source_reference_persists_without_source_bytes_and_detects_changes(){
        let dir=std::env::temp_dir().join(format!("architect-arch-src-{}",Uuid::new_v4()));fs::create_dir(&dir).unwrap();
        fs::create_dir(dir.join("routes[%]")).unwrap();
        fs::write(dir.join("routes[%]/api.rs"),"fn api() {}\n").unwrap();
        let db=dir.join("project.sqlite");let mut c=open(&db).unwrap();
        let p=super::super::dispatch(&mut c,"project.create",&json!({"name":"Source fixture","root":dir.to_str().unwrap()})).unwrap()["id"].as_str().unwrap().to_owned();
        let e=create(&mut c,&p,"API");
        let generation=scan_fixture(&mut c,&p);
        let hits=crate::dispatch(&mut c,"repository.semantic.search",&json!({"projectId":p,"query":"api","kind":"symbols","generation":generation})).unwrap();
        let fact=&hits["items"][0];
        let a=json!({"projectId":p,"id":uid(),"fromId":e["id"],"targetKind":"source","relation":"evidence","rationale":"Implements declared component","source":{"path":fact["path"],"hash":fact["hash"],"generation":hits["generation"],"startByte":fact["declarationRange"]["startByte"],"endByte":fact["declarationRange"]["endByte"]}});
        let edge=dispatch(&mut c,"architecture.edge.create",&a).unwrap();assert_eq!(edge["source"]["symbol"],"api");assert!(edge["source"].get("text").is_none());
        let mut duplicate=a.clone();duplicate["id"]=json!(uid());assert!(dispatch(&mut c,"architecture.edge.create",&duplicate).is_err());
        // Two separate declarations on the same component yield one source anchor.
        let note=uid();
        super::super::dispatch(&mut c,"note.save",&json!({"projectId":p,"id":note,"title":"API requirement","kind":"Requirement","summary":"","body":"Contract","provenance":"Declared","visibility":"AI"})).unwrap();
        for relation in ["requires","justified-by"] {
            dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":uid(),"fromId":e["id"],"targetId":note,"targetKind":"note","relation":relation,"rationale":""})).unwrap();
        }
        let grant=super::super::dispatch(&mut c,"repository.share.info",&json!({"projectId":p})).unwrap();
        let args=json!({"projectId":p,"id":note,"subjectKind":"note","targetKind":"source","repositoryScope":grant["scopeId"],"limit":1});
        let linked=dispatch(&mut c,"architecture.shared.relations",&args).unwrap();
        assert_eq!(linked["items"][0]["id"],edge["id"]);
        assert_eq!(linked["items"][0]["viaEntityId"],e["id"]);
        assert_eq!(linked["items"][0]["viaEntityName"],"API");
        assert!(linked["nextOffset"].is_null());
        let doc = uid();
        let section = uid();
        super::super::dispatch(&mut c,"document.save",&json!({"projectId":p,"id":doc,"title":"API manual","summary":""})).unwrap();
        super::super::dispatch(&mut c,"document.section.save",&json!({"projectId":p,"documentId":doc,"id":section,"title":"Entry point","body":""})).unwrap();
        for (kind, record) in [("document",&doc),("section",&section)] {
            let mut query = json!({"projectId":p,"subjectKind":kind,"id":record,"targetKind":"source",
                "sharedDocumentId":doc,"repositoryScope":grant["scopeId"]});
            let unlinked = dispatch(&mut c,"architecture.shared.relations",&query).unwrap();
            assert_eq!(unlinked["items"],json!([]));
            dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":uid(),"fromId":e["id"],
                "relation":"documents","targetKind":kind,"targetId":record,"rationale":""})).unwrap();
            let page = dispatch(&mut c,"architecture.shared.relations",&query).unwrap();
            assert_eq!(page[format!("{kind}Id")], *record);
            assert_eq!(page["items"][0]["id"],edge["id"]);
            assert_eq!(page["items"][0]["viaEntityId"],e["id"]);
            assert_eq!(page["items"][0]["source"]["hash"],fact["hash"]);
            let mut no_repo = query.clone();
            no_repo.as_object_mut().unwrap().remove("repositoryScope");
            assert!(dispatch(&mut c,"architecture.shared.relations",&no_repo).is_err());
            query["sharedDocumentId"] = json!(uid());
            assert!(dispatch(&mut c,"architecture.shared.relations",&query).is_err());
        }
        let file=json!({"projectId":p,"path":"routes[%]/api.rs","repositoryScope":grant["scopeId"],"generation":hits["generation"]});
        let incoming=dispatch(&mut c,"architecture.shared.relations",&file).unwrap();
        assert_eq!(incoming["items"][0]["id"],edge["id"]);
        assert_eq!(incoming["items"][0]["target"]["id"],e["id"]);
        assert_eq!(incoming["hash"],fact["hash"]);
        let mut directory = file.clone();
        directory["path"] = json!("routes[%]/");
        let page = dispatch(&mut c,"architecture.shared.relations",&directory).unwrap();
        assert_eq!(page["items"][0]["path"], fact["path"]);
        assert_eq!(page["items"][0]["hash"], fact["hash"]);
        assert_eq!(page["items"][0]["target"]["id"], e["id"]);
        assert_eq!(page["partialInventory"], false);
        directory["path"] = json!("routes%/");
        assert_eq!(dispatch(&mut c,"architecture.shared.relations",&directory).unwrap()["items"],json!([]));
        directory.as_object_mut().unwrap().remove("repositoryScope");
        assert!(dispatch(&mut c,"architecture.shared.relations",&directory).is_err());
        let mut ambiguous=file.clone();ambiguous["id"]=e["id"].clone();
        assert!(dispatch(&mut c,"architecture.shared.relations",&ambiguous).is_err());
        let inspect=json!({"projectId":p,"id":edge["id"]});
        assert_eq!(dispatch(&mut c,"architecture.source.inspect",&inspect).unwrap()["text"],"fn api() {}");
        repository::invalidate(&p);drop(c);let mut c=open(&db).unwrap();
        assert_eq!(dispatch(&mut c,"architecture.source.inspect",&inspect).unwrap()["state"],"verified");
        fs::write(dir.join("routes[%]/api.rs"),"fn changed() {}").unwrap();
        assert_eq!(dispatch(&mut c,"architecture.source.inspect",&inspect).unwrap()["state"],"changed");
        super::super::dispatch(&mut c,"project.update",&json!({"projectId":p,"name":"Source fixture","root":null})).unwrap();
        assert_eq!(dispatch(&mut c,"architecture.source.inspect",&inspect).unwrap()["state"],"attachment-changed");
        // Reattaching an identical checkout cannot implicitly revive a shared link.
        fs::write(dir.join("routes[%]/api.rs"),"fn api() {}\n").unwrap();
        crate::dispatch(&mut c,"project.update",&json!({"projectId":p,"name":"Source fixture","root":dir})).unwrap();
        let generation=scan_fixture(&mut c,&p);
        let grant=crate::dispatch(&mut c,"repository.share.info",&json!({"projectId":p})).unwrap();
        let shared=json!({"projectId":p,"id":e["id"],"targetKind":"source","repositoryScope":grant["scopeId"],"generation":generation});
        let request=json!({"projectId":p,"generation":generation});
        let proposal=dispatch(&mut c,"architecture.source.review",&request).unwrap();
        assert_eq!(proposal["items"][0]["state"],"Verified");
        let link=json!({"id":edge["id"],"revision":"1"});
        let mut batch=json!({"projectId":p,"generation":generation,"links":[link,link]});
        assert!(dispatch(&mut c,"architecture.source.reconnect",&batch).is_err());
        batch["links"]=json!([link]);
        fs::write(dir.join("routes[%]/api.rs"),"fn changed_after_review() {}").unwrap();
        assert!(dispatch(&mut c,"architecture.source.reconnect",&batch).is_err());
        assert_eq!(dispatch(&mut c,"architecture.shared.relations",&shared).unwrap()["items"],json!([]));
        fs::write(dir.join("routes[%]/api.rs"),"fn api() {}\n").unwrap();
        assert_eq!(dispatch(&mut c,"architecture.source.reconnect",&batch).unwrap()["reconnected"],1);
        assert!(dispatch(&mut c,"architecture.source.reconnect",&batch).is_err());
        assert_eq!(dispatch(&mut c,"architecture.source.review",&request).unwrap()["items"],json!([]));
        let restored=dispatch(&mut c,"architecture.shared.relations",&shared).unwrap();
        assert_eq!(restored["items"][0]["id"],edge["id"]);
        assert_eq!(restored["items"][0]["revision"],"2");
        let history=dispatch(&mut c,"architecture.history",&json!({"projectId":p,"id":edge["id"],"entityType":"edge"})).unwrap();
        assert_eq!(history["items"][1],edge);
        assert_eq!(history["items"][0]["rationale"],edge["rationale"]);
        assert_ne!(history["items"][0]["source"]["rootRevision"],edge["source"]["rootRevision"]);
        drop(c);fs::remove_dir_all(dir).unwrap();
    }
    #[test]fn shared_relations_filter_private_before_paging_and_bound_description(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);
        let e=create(&mut c,&p,"Core");let other=create(&mut c,&p,"Store");link(&mut c,&p,&e,&other,"depends-on").unwrap();
        let private=uid();let public=uid();
        for (n,title,visibility) in [(&private,"PRIVATE_NOTE","Local"),(&public,"AI_VISIBLE_NOTE","AI")]{
            super::super::dispatch(&mut c,"note.save",&json!({"projectId":p,"id":n,"title":title,"kind":"Decision","summary":"","body":"PRIVATE_BODY","provenance":"Declared","visibility":visibility})).unwrap();
            dispatch(&mut c,"architecture.edge.create",&json!({"projectId":p,"id":uid(),"fromId":e["id"],"targetKind":"note","targetId":n,"relation":"justified-by","rationale":"PRIVATE_RATIONALE"})).unwrap();
        }
        let a=json!({"projectId":p,"id":e["id"],"targetKind":"note","budgetBytes":1024,"limit":1});
        let r=dispatch(&mut c,"architecture.shared.relations",&a).unwrap();
        assert_eq!(r["items"][0]["target"]["name"],"AI_VISIBLE_NOTE");assert!(r["nextOffset"].is_null());assert!(!r.to_string().contains("PRIVATE_"));
        let mut back=json!({"projectId":p,"id":public,"subjectKind":"note","limit":1,"budgetBytes":1024});
        let incoming=dispatch(&mut c,"architecture.shared.relations",&back).unwrap();
        assert_eq!(incoming["items"][0]["target"]["id"],e["id"]);
        assert_eq!(incoming["items"][0]["direction"],"incoming");
        assert!(!incoming.to_string().contains("PRIVATE_"));
        back["id"]=json!(private);
        assert!(dispatch(&mut c,"architecture.shared.relations",&back).is_err());
        let mut hidden=a.clone();hidden["targetKind"]=json!("source");
        assert_eq!(dispatch(&mut c,"architecture.shared.relations",&hidden).unwrap_err().to_string(),"Repository sharing not enabled");
        let mut e=e;e["description"]=json!("🌊 \"\\\n".repeat(900));let expected=e["description"].as_str().unwrap().to_owned();dispatch(&mut c,"architecture.save",&e).unwrap();
        let mut req=json!({"projectId":p,"id":e["id"],"revision":"2","bodyOffset":0,"budgetBytes":1024});let mut all=String::new();
        loop{let r=dispatch(&mut c,"architecture.shared.get",&req).unwrap();assert!(context::fits(&r,1024).unwrap());all.push_str(r["value"].as_str().unwrap());if let Some(next)=r["nextOffset"].as_u64(){req["bodyOffset"]=json!(next);}else{break;}}
        assert_eq!(all,expected);
    }
    #[test]fn knowledge_target_scoped_and_archived(){
        let mut c=init(Connection::open_in_memory().unwrap()).unwrap();let p=project(&mut c);let q=project(&mut c);let e=create(&mut c,&p,"API");let n=uid();
        super::super::dispatch(&mut c,"note.save",&json!({"projectId":q,"id":n,"title":"Decision","kind":"Decision","summary":"","body":"","provenance":"Declared","visibility":"Local"})).unwrap();
        let a=json!({"projectId":p,"id":uid(),"fromId":e["id"],"targetKind":"note","targetId":n,"relation":"justified-by","rationale":""});
        assert!(dispatch(&mut c,"architecture.edge.create",&a).is_err());
        let n=uid();super::super::dispatch(&mut c,"note.save",&json!({"projectId":p,"id":n,"title":"Decision","kind":"Decision","summary":"","body":"","provenance":"Declared","visibility":"Local"})).unwrap();
        let mut a=a;a["targetId"]=json!(n);dispatch(&mut c,"architecture.edge.create",&a).unwrap();
        super::super::dispatch(&mut c,"note.archive",&json!({"projectId":p,"id":n,"revision":"1"})).unwrap();
        let v=dispatch(&mut c,"architecture.edges",&json!({"projectId":p,"entityId":e["id"]})).unwrap();assert_eq!(v["items"][0]["target"]["archived"],true);
    }
}
