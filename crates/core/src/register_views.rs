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
    let allowed = columns(c, register)?;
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
    Ok(json!({"query":query,"direction":direction,"sortColumnId":sort,"columns":result}))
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
