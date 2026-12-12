//! Authored register views, scoped to their register and independent of cell revisions.
use super::*;

pub(crate) fn migrate(c: &mut Connection) -> Result<()> {
    let tx = c.transaction()?;
    tx.execute_batch(
        "CREATE TABLE register_views(
            id TEXT PRIMARY KEY,
            register_id TEXT NOT NULL REFERENCES registers(id),
            name TEXT NOT NULL COLLATE NOCASE,
            settings TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL,
            UNIQUE(register_id,name)
        );
        PRAGMA user_version=16;"
    )?;
    tx.commit()?;
    Ok(())
}

fn row(row: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id":row.get::<_, String>(0)?, "name":row.get::<_, String>(1)?,
        "settings":parse_json(2, &row.get::<_, String>(2)?)?,
        "revision":row.get::<_, i64>(3)?.to_string(), "updatedAt":row.get::<_, String>(4)?
    }))
}

pub(super) fn list(c: &Connection, register: &str) -> Result<Vec<Value>> {
    let mut statement = c.prepare(
        "SELECT id,name,settings,revision,updated_at FROM register_views WHERE register_id=? ORDER BY name,id"
    )?;
    let rows = statement.query_map([register], row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn normalize(c: &Connection, register: &str, data: &Value) -> Result<Value> {
    let query = field(data, "query", 512, false)?;
    let direction = s(data, "direction")?;
    ensure!(matches!(direction, "asc" | "desc"), "Invalid view sort direction");
    let sort = field(data, "sortColumnId", 64, false)?;
    // The filter contract also applies to portable packages made before defaults.
    let mut statement=c.prepare("SELECT id,kind,options FROM register_columns WHERE register_id=?")?;
    let allowed=statement.query_map([register],|row|Ok(json!({
        "id":row.get::<_,String>(0)?,"kind":row.get::<_,String>(1)?,"options":parse_json(2,&row.get::<_,String>(2)?)?,
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let known: HashSet<_> = allowed.iter().filter_map(|column| column["id"].as_str()).collect();
    ensure!(sort.is_empty() || known.contains(sort), "View sort column is outside this register");

    let selected = data["columns"].as_array().ok_or_else(|| anyhow!("View columns are required"))?;
    ensure!(!selected.is_empty() && selected.len() <= MAX_COLS as usize, "Choose at least one visible column");
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for column in selected {
        let key = id(column, "id")?;
        ensure!(known.contains(key) && seen.insert(key), "Invalid or duplicate view column");
        let width = match column.get("width") {
            None | Some(Value::Null) => None,
            Some(width) => Some(width.as_u64().filter(|n| (80..=1000).contains(n))
                .ok_or_else(|| anyhow!("Column width must be between 80 and 1000 pixels"))?),
        };
        result.push(json!({"id":key,"width":width}));
    }
    let filters=normalize_filters(&allowed,data.get("filters"),None)?;
    let mut settings=json!({"query":query,"direction":direction,"sortColumnId":sort,"columns":result});
    if !filters.is_empty() { settings["filters"]=json!(filters); }
    Ok(settings)
}

/// Look up view names without loading their settings or rows.
pub(crate) fn shared_view_names(c: &Connection, a: &Value, limit: i64, offset: i64) -> Result<Value> {
    let register=id(a,"registerId")?;
    table(c,id(a,"projectId")?,register)?;
    let query=super::fold_search_text(field(a,"viewQuery",128,false)?);
    let mut statement=c.prepare("SELECT id,name,revision FROM register_views
        WHERE register_id=?1 AND (?2='' OR search_text_contains(name,?2))
        ORDER BY name,id LIMIT ?3 OFFSET ?4")?;
    let mut items=statement.query_map(params![register,query,limit+1,offset],|r|Ok(json!({
        "viewId":r.get::<_,String>(0)?,"viewName":r.get::<_,String>(1)?,
        "viewRevision":r.get::<_,i64>(2)?.to_string()
    })))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let more=items.len()>limit as usize;
    items.truncate(limit as usize);
    context::shared_page(a,items,more,offset,json!({"registerId":register}))
}

/// Resolve a saved view inside the selected project/register before querying any rows.
pub(crate) fn apply_shared_view(c: &Connection, a: &Value, args: &mut Value) -> Result<Value> {
    let (predicate, selector) = match (a["viewId"].is_null(), a["viewName"].is_null()) {
        (false, true) => ("v.id=?3", id(a,"viewId")?),
        (true, false) => ("v.name=?3", field(a,"viewName",128,true)?.trim()),
        _ => bail!("Choose one saved view by name or ID"),
    };
    let sql = format!("SELECT v.id,v.name,v.settings,v.revision,v.updated_at FROM register_views v
        JOIN registers r ON r.id=v.register_id WHERE r.project_id=?1 AND r.id=?2 AND {predicate}");
    let view = c.query_row(&sql, params![id(a,"projectId")?,id(a,"registerId")?,selector], row)
        .optional()?.ok_or_else(||anyhow!("Saved view not found in the shared register"))?;
    let column_offset = a["columnOffset"].as_u64().unwrap_or(0);
    if a["offset"].as_u64().unwrap_or(0)>0 || column_offset>0 || !a["viewRevision"].is_null() {
        ensure!(a["viewId"]==view["id"] && a["viewRevision"]==view["revision"],
            "Continue with the original viewId and viewRevision, or restart the saved view query");
    }
    let settings = &view["settings"];
    for field in ["query","sortColumnId","direction","filters"] {
        ensure!(a[field].is_null(),"A saved view supplies its own search, filters and sorting");
        if let Some(value) = settings.get(field) { args[field] = value.clone(); }
    }
    let visible = settings["columns"].as_array().context("Invalid saved column layout")?;
    let mut meta = json!({"viewId":view["id"],"viewName":view["name"],"viewRevision":view["revision"]});
    if let Some(selected) = a["columnIds"].as_array() {
        ensure!(a["columnOffset"].is_null(),"Choose explicit columns or a saved column offset");
        ensure!(selected.iter().all(|id| visible.iter().any(|column| column["id"]==*id)),
            "Choose columns visible in the saved view");
    } else {
        ensure!(column_offset < visible.len() as u64,"Column offset outside the saved view");
        let start = column_offset as usize;
        let end = (start+8).min(visible.len());
        args["columnIds"] = Value::Array(visible[start..end].iter().map(|column|column["id"].clone()).collect());
        if visible.len()>8 { meta["nextColumnOffset"] = json!((end<visible.len()).then_some(end)); }
    }
    Ok(meta)
}

pub(super) fn convert_column_filters(
    c:&Connection, register:&str, column:&str, target:&Value, digest:&mut Sha256,
)->Result<(Vec<(String,Value)>,Vec<String>)> {
    let mut updates=Vec::new();
    let mut blocked=Vec::new();
    for view in list(c,register)? {
        let Some(filters)=view["settings"]["filters"].as_array() else { continue; };
        if !filters.iter().any(|f| f["columnId"]==column) { continue; }
        digest.update(serde_json::to_vec(&view)?);
        let mut settings=view["settings"].clone();
        let mut failed=false;
        for filter in settings["filters"].as_array_mut().unwrap().iter_mut().filter(|f|f["columnId"]==column) {
            let op=s(filter,"operator")?;
            match convert_column_value(target,&filter["value"]).and_then(|value|{
                validate_filter(target,op,&value)?;
                Ok(value)
            }) {
                Ok(value)=>filter["value"]=value,
                Err(_)=>{failed=true;break;}
            }
        }
        if failed {
            blocked.push(s(&view,"name")?.to_owned());
        } else if settings!=view["settings"] {
            ensure!(rev(&view)?<i64::MAX,"Saved view revision is exhausted");
            updates.push((s(&view,"id")?.to_owned(),settings));
        }
    }
    Ok((updates,blocked))
}

pub(crate) fn validate(c: &Connection, register: &str) -> Result<()> {
    for view in list(c, register)? { normalize(c, register, &view["settings"])?; }
    Ok(())
}

pub(super) fn dispatch(c: &mut Connection, project: &str, register: &str, method: &str, a: &Value) -> Result<Value> {
    if method == "register.views.list" {
        table(c, project, register)?;
        return Ok(json!({"items":list(c, register)?}));
    }
    let view = id(a, "viewId")?;
    let tx = c.transaction()?;
    table(&tx, project, register)?;
    if method == "register.view.delete" {
        let changed = tx.execute(
            "DELETE FROM register_views WHERE register_id=? AND id=? AND revision=?",
            params![register, view, rev(a)?],
        )?;
        ensure!(changed == 1, "Saved view changed; reload it");
        log(&tx, project, register, "register.view.deleted", "")?;
        tx.commit()?;
        return Ok(json!({"deleted":true}));
    }
    ensure!(method == "register.view.save", "Unknown register view operation");
    let name = field(a, "name", 128, true)?.trim();
    ensure!(!name.is_empty() && !name.contains(['\r','\n']), "Enter a one-line view name");
    let duplicate: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM register_views WHERE register_id=?1 AND name=?2 AND id<>?3)",
        params![register,name,view], |row| row.get(0),
    )?;
    ensure!(!duplicate, "A view with this name already exists");
    let settings = normalize(&tx, register, &a["settings"])?.to_string();
    if a.get("revision").map_or(true,Value::is_null) {
        tx.execute(&format!("INSERT INTO register_views(id,register_id,name,settings,updated_at)
            VALUES(?,?,?,?,{NOW})"), params![view,register,name,settings])?;
    } else {
        let changed = tx.execute(&format!("UPDATE register_views SET name=?,settings=?,revision=revision+1,updated_at={NOW}
            WHERE register_id=? AND id=? AND revision=?"),
            params![name,settings,register,view,rev(a)?])?;
        ensure!(changed == 1, "Saved view changed; reload it");
    }
    let saved = tx.query_row("SELECT id,name,settings,revision,updated_at FROM register_views WHERE register_id=? AND id=?",
        params![register,view], row)?;
    log(&tx, project, register, "register.view.saved", s(&saved,"revision")?)?;
    tx.commit()?;
    Ok(saved)
}
