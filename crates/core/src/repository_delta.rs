//! File-level observations between consecutive in-memory repository snapshots.
use super::{checked_path, Entry, Snapshot};
use std::io::{Error, ErrorKind};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

const MAX_ITEMS: usize = 1_024;
const MAX_PATH_BYTES: usize = 256 * 1024;
const MAX_REMOVAL_CHECKS: usize = 1_024;

pub(super) struct Change {
    pub path: String,
    pub kind: &'static str,
    pub hash: Option<String>,
    pub can_preview: bool,
}

pub(super) struct Delta {
    pub since_generation: String,
    pub added: usize,
    pub modified: usize,
    pub removed: usize,
    pub partial: bool,
    pub detail_truncated: bool,
    pub items: Vec<Change>,
}

fn confirms_removal(root: &Path, previous: &str, files: &[Entry]) -> bool {
    match checked_path(root, previous) {
        Err(err) => err.downcast_ref::<Error>().is_some_and(|err| err.kind() == ErrorKind::NotFound),
        Ok((path,_)) => {
            // A case-insensitive filesystem can still resolve the old spelling.
            // Treat it as removed only when the canonical spelling is indexed.
            let Some(actual) = path.strip_prefix(root).ok().and_then(Path::to_str) else {
                return false;
            };
            let actual = actual.replace('\\', "/");
            actual != previous && files.binary_search_by(|entry| entry.path.cmp(&actual)).is_ok()
        }
    }
}

impl Delta {
    pub fn between(root: &Path, old: &Snapshot, files: &[Entry], partial: bool, cancel: &AtomicBool, deadline: Instant) -> Self {
        let mut delta = Self {
            since_generation: old.generation.clone(),
            added: 0,
            modified: 0,
            removed: 0,
            partial: partial || old.partial,
            detail_truncated: false,
            items: Vec::new(),
        };
        let mut detail_bytes = 0;
        let mut old_files = old.files.iter().peekable();
        let mut current = files.iter().peekable();
        let mut removals_checked = 0;
        while old_files.peek().is_some() || current.peek().is_some() {
            if cancel.load(Ordering::Relaxed) || Instant::now() >= deadline {
                delta.partial = true;
                break;
            }
            let comparison = match (old_files.peek(), current.peek()) {
                (Some(before), Some(after)) => before.path.cmp(&after.path),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, _) => std::cmp::Ordering::Greater,
            };
            let (entry, kind, hash) = match comparison {
                std::cmp::Ordering::Less => {
                    let before = old_files.next().expect("old file");
                    if partial || removals_checked >= MAX_REMOVAL_CHECKS {
                        delta.partial = true;
                        continue;
                    }
                    removals_checked += 1;
                    // A change in ignore rules or a replacement with a link must
                    // not disclose a path that currently exists outside the index.
                    if !confirms_removal(root, &before.path, files) {
                        delta.partial = true;
                        continue;
                    }
                    delta.removed += 1;
                    (before, "removed", None)
                }
                std::cmp::Ordering::Greater => {
                    let after = current.next().expect("current file");
                    if old.partial {
                        continue;
                    }
                    delta.added += 1;
                    (after, "added", after.hash.as_ref())
                }
                std::cmp::Ordering::Equal => {
                    let before = old_files.next().expect("old file");
                    let after = current.next().expect("current file");
                    match (&before.hash, &after.hash) {
                        (Some(before), Some(after_hash)) if before != after_hash => {
                            delta.modified += 1;
                            (after, "modified", Some(after_hash))
                        }
                        (None, _) | (_, None) if before.hash != after.hash || before.kind != after.kind
                            || before.size != after.size || before.modified != after.modified => {
                            delta.partial = true;
                            continue;
                        }
                        _ => continue,
                    }
                }
            };
            if delta.items.len() >= MAX_ITEMS || detail_bytes + entry.path.len() > MAX_PATH_BYTES {
                delta.detail_truncated = true;
            } else {
                detail_bytes += entry.path.len();
                delta.items.push(Change {
                    path: entry.path.clone(), kind, hash: hash.cloned(),
                    can_preview: hash.is_some() && entry.kind == "text",
                });
            }
        }
        delta
    }
}
