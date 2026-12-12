//! A disposable, bounded cache beside the desktop's connection files. The
//! transport token changes across launches. It is never a cache key or value.
use super::{Index, RevisionPins, CAPACITY};
use anyhow::{anyhow, Context, Result};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};

#[derive(Clone)]
pub(crate) struct History {
    db: Arc<Mutex<Connection>>,
    channel: [u8; 32],
    domain: i64,
}

impl History {
    pub(crate) fn open(config: &Path) -> Result<Self> {
        let name = config.file_name().context("Missing connection name")?;
        let channel = Sha256::digest(name.as_encoded_bytes()).into();
        let db = Connection::open(config.with_file_name("mcp-revision-cache.sqlite"))?;
        db.busy_timeout(Duration::from_millis(750))?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS observed_v1(
                domain INTEGER NOT NULL, channel BLOB NOT NULL,
                exact BLOB NOT NULL, folded BLOB NOT NULL, pin TEXT NOT NULL,
                UNIQUE(domain,channel,exact)
             );
             CREATE INDEX IF NOT EXISTS observed_age ON observed_v1(domain);",
        )?;
        Ok(Self {
            db: Arc::new(Mutex::new(db)),
            channel,
            domain: 0,
        })
    }

    pub(crate) fn resume(&self, domain: i64) -> Result<RevisionPins> {
        let db = self
            .db
            .lock()
            .map_err(|_| anyhow!("Revision cache unavailable"))?;
        let mut statement = db.prepare_cached(
            "SELECT exact,folded,pin FROM observed_v1
             WHERE domain=? AND channel=? ORDER BY rowid DESC LIMIT ?",
        )?;
        let rows = statement.query_map(params![domain, self.channel, CAPACITY], |row| {
            Ok((
                Index {
                    exact: row.get(0)?,
                    folded: row.get(1)?,
                },
                row.get::<_, String>(2)?,
            ))
        })?;
        let mut pins = RevisionPins::default();
        for row in rows {
            let (key, pin) = row?;
            pins.order.push_front(key);
            pins.pins.insert(key, pin);
        }
        pins.history = Some(Self {
            domain,
            ..self.clone()
        });
        Ok(pins)
    }

    pub(super) fn save(&self, pending: &[(Index, String, bool)]) -> Result<()> {
        let mut db = self
            .db
            .lock()
            .map_err(|_| anyhow!("Revision cache unavailable"))?;
        let tx = db.transaction()?;
        {
            // Concurrent readers may have started before another bridge
            // recorded the revision. Only a fresh direct read may replace it.
            let mut upsert = tx.prepare_cached(
                "INSERT INTO observed_v1(domain,channel,exact,folded,pin) VALUES(?,?,?,?,?)
                 ON CONFLICT(domain,channel,exact) DO UPDATE SET pin=excluded.pin
                 WHERE ? AND observed_v1.pin != excluded.pin",
            )?;
            for (key, pin, refresh) in pending {
                upsert.execute(params![
                    self.domain,
                    self.channel,
                    key.exact,
                    key.folded,
                    pin,
                    refresh
                ])?;
            }
        }
        // Bound the file even when worker connection names rotate.
        tx.execute(
            "DELETE FROM observed_v1 WHERE domain=?1 AND rowid <=
             (SELECT rowid FROM observed_v1 WHERE domain=?1 ORDER BY rowid DESC LIMIT 1 OFFSET ?2)",
            params![self.domain, CAPACITY],
        )?;
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::{fs, path::PathBuf, time::SystemTime};

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Result<Self> {
            let now = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)?
                .as_nanos();
            let dir = std::env::temp_dir()
                .join(format!("architect-revisions-{}-{now}", std::process::id()));
            fs::create_dir(&dir)?;
            Ok(Self(dir))
        }

        fn open(&self, name: &str, domain: i64) -> Result<RevisionPins> {
            History::open(&self.0.join(name))?.resume(domain)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn lookup(pins: &RevisionPins, project: &str, id: &str) -> Value {
        let mut query = json!({"id":id,"revision":"2"});
        pins.prepare(project, &mut query);
        pins.match_work_case(project, &mut query);
        query["revisionPin"].clone()
    }

    #[test]
    fn restart_preserves_aliases_and_isolates_grants_projects_and_domains() -> Result<()> {
        let fixture = Fixture::new()?;
        let local = "mcp-local.json";
        let project = "project-never-written";
        let key = "54aa9044-efc6-40b7-a67a-82fb3cf2676c";
        let mut item = json!({"id":key,"title":"Private dispatch","revision":"2",
            "revisionAlias":"W-0002","revisionPin":"observed"});
        fixture.open(local, 3)?.observe(project, &mut item, false);
        assert!(item.get("revisionPin").is_none());
        let resumed = fixture.open(local, 3)?;
        for id in [key, "w-00002", &key.to_ascii_uppercase()] {
            assert_eq!(lookup(&resumed, project, id), "observed");
        }
        assert_eq!(lookup(&resumed, "other", key), Value::Null);
        assert_eq!(lookup(&fixture.open(local, 1)?, project, key), Value::Null);
        assert_eq!(
            lookup(&fixture.open("mcp-remote.json", 3)?, project, key),
            Value::Null
        );
        let raw = fs::read(fixture.0.join("mcp-revision-cache.sqlite"))?;
        for text in [project, key, "W-0002", "Private dispatch", local] {
            assert!(!raw.windows(text.len()).any(|w| w == text.as_bytes()));
        }
        Ok(())
    }

    #[test]
    fn late_list_cannot_replace_an_observation_but_explicit_review_survives_restart() -> Result<()>
    {
        let fixture = Fixture::new()?;
        let open = || fixture.open("mcp-local.json", 1);
        let mut late = open()?;
        let mut first = open()?;
        let item = |pin: &str| json!({"id":"n","revision":"2","revisionPin":pin});
        first.observe("p", &mut item("north"), true);
        late.observe("p", &mut item("south"), false);
        assert_eq!(lookup(&open()?, "p", "n"), "north");
        late.observe("p", &mut item("south"), true);
        assert_eq!(lookup(&open()?, "p", "n"), "south");
        assert_eq!(lookup(&first, "p", "n"), "north");
        Ok(())
    }

    #[test]
    fn receipts_stay_bounded_across_restarts() -> Result<()> {
        let fixture = Fixture::new()?;
        let open = || fixture.open("mcp-local.json", 2);
        let mut view = json!({"items":(0..=CAPACITY).map(|id|
            json!({"id":id.to_string(),"revision":"2","revisionPin":"seen"})).collect::<Vec<_>>()});
        open()?.observe("p", &mut view, false);
        let restored = open()?;
        assert_eq!(restored.pins.len(), CAPACITY);
        assert_eq!(lookup(&restored, "p", "0"), Value::Null);
        assert_eq!(lookup(&restored, "p", &CAPACITY.to_string()), "seen");
        Ok(())
    }
}
