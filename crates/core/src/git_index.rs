//! Read-only comparison of HEAD and Git's on-disk staging index.
use super::*;
use std::collections::{BTreeMap, BTreeSet};

const MAX_INDEX_BYTES: usize = 16 * 1024 * 1024;
const MAX_ENTRIES: usize = 100_000;
const MAX_CHANGES: usize = 500;

type Entries = BTreeMap<String, Item>;

fn read_index(location: &GitLocation) -> Result<Option<Vec<u8>>> {
    location.check_links()?;
    let path = location.admin_path().join("index");
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    ensure!(
        metadata.is_file() && !linked(&metadata) && metadata.len() <= MAX_INDEX_BYTES as u64,
        "Git index is linked, invalid or above the local inspection limit"
    );
    let file = fs::File::open(path)?;
    let opened = file.metadata()?;
    ensure!(
        opened.is_file() && !linked(&opened) && opened.len() == metadata.len()
            && opened.modified()? == metadata.modified()?,
        "Git index changed while opening; refresh changes"
    );
    let mut bytes = Vec::with_capacity(opened.len() as usize);
    file.take(MAX_INDEX_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() as u64 == opened.len(),
        "Git index changed while reading; refresh changes"
    );
    Ok(Some(bytes))
}

fn decode_index(bytes: &[u8], kind: gix::hash::Kind) -> Result<gix::index::State> {
    let checksum_len = kind.len_in_bytes();
    ensure!(bytes.len() >= 12 + checksum_len, "Truncated Git index");
    let (body, checksum) = bytes.split_at(bytes.len() - checksum_len);
    let count = u32::from_be_bytes(body[8..12].try_into().expect("fixed index header"));
    ensure!(count as usize <= MAX_ENTRIES, "Git index has too many entries");
    if checksum.iter().any(|byte| *byte != 0) {
        let mut digest = gix::hash::hasher(kind);
        digest.update(body);
        let id = digest.try_finalize().map_err(|_| anyhow!("Invalid Git index checksum"))?;
        ensure!(id.as_slice() == checksum, "Git index checksum mismatch");
    }
    let timestamp = filetime::FileTime::from_unix_time(0, 0);
    let options = gix::index::decode::Options {
        thread_limit: Some(1),
        alloc_limit_bytes: Some(MAX_INDEX_BYTES),
        ..Default::default()
    };
    let (state, _) = gix::index::State::from_bytes(bytes, timestamp, kind, options)
        .map_err(|_| anyhow!("Invalid or unsupported Git index format"))?;
    ensure!(state.link().is_none(), "Split Git indexes are unsupported");
    ensure!(!state.is_sparse(), "Sparse Git indexes are unsupported");
    Ok(state)
}

fn index_entries(
    state: &gix::index::State,
    deadline: Instant,
    working: bool,
) -> Result<(Entries, BTreeSet<String>, usize)> {
    use gix::index::entry::{Flags, Mode};

    let mut entries = Entries::new();
    let mut conflicts = BTreeSet::new();
    let mut excluded = 0;
    for entry in state.entries() {
        ensure!(Instant::now() < deadline, "Git index comparison exceeded its time limit");
        let bytes: &[u8] = entry.path(state).as_ref();
        let Ok(path) = std::str::from_utf8(bytes) else {
            excluded += 1;
            continue;
        };
        if path.len() > 4096 || path.split('/').count() > 64 || !path.split('/').all(safe_component) {
            excluded += 1;
            continue;
        }
        if entry.stage_raw() != 0 {
            conflicts.insert(path.to_owned());
            continue;
        }
        let intent = entry.flags.contains(Flags::INTENT_TO_ADD);
        if (intent && !working) || (working && entry.flags.contains(Flags::SKIP_WORKTREE)) {
            continue;
        }
        let (mode, blob) = match entry.mode {
            Mode::FILE => ("Blob", true),
            Mode::FILE_EXECUTABLE => ("BlobExecutable", true),
            Mode::SYMLINK => ("Link", false),
            Mode::COMMIT => ("Commit", false),
            _ => bail!("Unsupported Git index entry mode"),
        };
        let id = if intent { gix::hash::ObjectId::null(entry.id.kind()) } else { entry.id };
        let item = Item { id, kind: mode.to_owned(), tree: false, blob };
        ensure!(entries.insert(path.to_owned(), item).is_none(), "Duplicate index path");
    }
    Ok((entries, conflicts, excluded))
}

fn head_entries(
    walker: &mut TreeDiff<'_>,
    tree: gix::ObjectId,
    prefix: &str,
    depth: usize,
    entries: &mut Entries,
) -> Result<()> {
    ensure!(depth < 64, "Git HEAD tree exceeds the directory depth limit");
    let items = walker.entries(Some(tree))?;
    ensure!(!walker.partial, "Git HEAD tree exceeds local inspection limits");
    for (name, entry) in items {
        let path = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
        if path.len() > 4096 {
            walker.excluded += 1;
        } else if entry.tree {
            head_entries(walker, entry.id, &path, depth + 1, entries)?;
        } else {
            entries.insert(path, entry);
        }
    }
    Ok(())
}

pub(super) fn staged(location: &GitLocation, args: &Value) -> Result<Value> {
    let head = field(args, "head", 64, true)?;
    ensure!(observe_git_head(location)["commit"] == head, "Git HEAD changed; refresh changes");
    let repo = open_local(location)?;
    let bytes = read_index(location)?;
    let deadline = Instant::now() + Duration::from_secs(4);
    let (mut indexed, mut conflicts, excluded_index) = match &bytes {
        Some(bytes) => index_entries(&decode_index(bytes, repo.object_hash())?, deadline, false)?,
        None => (Entries::new(), BTreeSet::new(), 0),
    };

    let commit = repo.find_commit(commit_id(head)?).map_err(|_| anyhow!("Git HEAD commit unavailable"))?;
    let tree = commit.tree_id().map_err(|_| anyhow!("Git HEAD tree unavailable"))?.detach();
    let mut walker = TreeDiff {
        repo: &repo, deadline, visited: 0, excluded: 0, items: Vec::new(), partial: false,
    };
    let mut before = Entries::new();
    head_entries(&mut walker, tree, "", 0, &mut before)?;

    let mut paths = BTreeSet::new();
    paths.extend(before.keys().cloned());
    paths.extend(indexed.keys().cloned());
    paths.extend(conflicts.iter().cloned());
    let mut items = Vec::new();
    let mut partial = false;
    for path in paths {
        if Instant::now() >= deadline {
            partial = true;
            break;
        }
        let old = before.remove(&path);
        let new = indexed.remove(&path);
        let conflict = conflicts.remove(&path);
        if !conflict && old == new {
            continue;
        }
        if items.len() == MAX_CHANGES {
            partial = true;
            break;
        }
        let status = match (conflict, &old, &new) {
            (true, _, _) => "unmerged",
            (false, None, Some(_)) => "added",
            (false, Some(_), None) => "deleted",
            _ => "modified",
        };
        items.push(json!({
            "path":path,"status":status,
            "textEligible":!conflict && old.as_ref().map_or(true, |item| item.blob)
                && new.as_ref().map_or(true, |item| item.blob)
                && old.as_ref().map(|item| item.id) != new.as_ref().map(|item| item.id),
            "before":old.as_ref().map(|item|item.id.to_string()),
            "after":new.as_ref().map(|item|item.id.to_string()),
            "beforeMode":old.as_ref().map(|item|&item.kind),
            "afterMode":new.as_ref().map(|item|&item.kind)
        }));
    }
    ensure!(observe_git_head(location)["commit"] == head && read_index(location)? == bytes,
        "Git HEAD or index changed; refresh changes");
    Ok(json!({
        "head": head, "index": index_revision(&bytes), "items": items, "partial": partial,
        "excluded": excluded_index + walker.excluded
    }))
}

fn index_revision(bytes: &Option<Vec<u8>>) -> String {
    hash(bytes.as_deref().unwrap_or_default())
}

pub(super) fn staged_patch(location: &GitLocation, args: &Value) -> Result<Value> {
    let head = field(args, "head", 64, true)?;
    let revision = field(args, "index", 64, true)?;
    let path = field(args, "path", 4096, true)?;
    ensure!(
        path.split('/').count() <= 64 && path.split('/').all(safe_component),
        "Excluded or unsupported Git path"
    );
    ensure!(observe_git_head(location)["commit"] == head, "Git HEAD changed; refresh changes");
    let repo = open_local(location)?;
    let bytes = read_index(location)?;
    ensure!(index_revision(&bytes) == revision, "Git index changed; refresh changes");

    let commit = repo.find_commit(commit_id(head)?).map_err(|_| anyhow!("Git HEAD commit unavailable"))?;
    let tree = commit.tree_id().map_err(|_| anyhow!("Git HEAD tree unavailable"))?.detach();
    let before = text_at(&repo, Some(tree), path)?;
    let after = if let Some(data) = &bytes {
        let deadline = Instant::now() + Duration::from_secs(4);
        let (mut entries, conflicts, _) = index_entries(&decode_index(data, repo.object_hash())?, deadline, false)?;
        ensure!(!conflicts.contains(path), "Unmerged path; text comparison unavailable");
        entries.remove(path).map(|entry| {
            ensure!(entry.blob, "Symbolic link or submodule; text comparison unavailable");
            Ok::<_, anyhow::Error>((blob_text(&repo, entry.id)?, entry.id))
        }).transpose()?
    } else {
        None
    };
    ensure!(before.as_ref().map(|item| item.1) != after.as_ref().map(|item| item.1),
        "No staged text content change for this path");
    let patch = line_diff(
        before.as_ref().map(|item| item.0.as_str()).unwrap_or(""),
        after.as_ref().map(|item| item.0.as_str()).unwrap_or(""),
    )?;
    ensure!(observe_git_head(location)["commit"] == head && read_index(location)? == bytes,
        "Git HEAD or index changed; refresh changes");
    Ok(json!({"head": head, "index": revision, "path": path, "patch": patch}))
}

const MAX_WORKTREE_BYTES: usize = 64 * 1024 * 1024;

fn worktree_content(root: &Path, path: &str) -> Result<Option<Vec<u8>>> {
    match read_source(root, path) {
        Ok((bytes, _)) => Ok(Some(bytes)),
        Err(error) if error.downcast_ref::<std::io::Error>()
            .is_some_and(|io| io.kind() == std::io::ErrorKind::NotFound) => Ok(None),
        Err(error) => Err(error),
    }
}

fn blob_id(kind: gix::hash::Kind, bytes: &[u8]) -> Result<gix::ObjectId> {
    let mut digest = gix::hash::hasher(kind);
    digest.update(format!("blob {}\0", bytes.len()).as_bytes());
    digest.update(bytes);
    digest.try_finalize().map_err(|_| anyhow!("Could not hash working file"))
}

pub(super) fn unstaged(location: &GitLocation, args: &Value) -> Result<Value> {
    let head = field(args, "head", 64, true)?;
    ensure!(observe_git_head(location)["commit"] == head, "Git HEAD changed; refresh changes");
    let repo = open_local(location)?;
    let bytes = read_index(location)?;
    let deadline = Instant::now() + Duration::from_secs(4);
    let mut items = Vec::new();
    let mut partial = false;
    let mut unavailable = 0;
    let mut read_bytes = 0;
    let mut excluded = 0;
    if let Some(data) = &bytes {
        let state = decode_index(data, repo.object_hash())?;
        let (entries, _, excluded_count) = index_entries(&state, deadline, true)?;
        excluded = excluded_count;
        for (path, entry) in entries {
            if Instant::now() >= deadline || read_bytes >= MAX_WORKTREE_BYTES {
                partial = true;
                break;
            }
            if !entry.blob {
                unavailable += 1;
                continue;
            }
            let content = match worktree_content(&location.source, &path) {
                Ok(content) => content,
                Err(_) => {
                    unavailable += 1;
                    continue;
                }
            };
            let old = (!entry.id.is_null()).then_some(entry.id);
            let new = if let Some(data) = &content {
                read_bytes += data.len();
                Some(blob_id(repo.object_hash(), data)?)
            } else {
                None
            };
            if old == new {
                continue;
            }
            if items.len() == MAX_CHANGES {
                partial = true;
                break;
            }
            let status = match (old, new) {
                (None, Some(_)) => "added",
                (Some(_), None) => "deleted",
                _ => "modified",
            };
            let text_eligible = content.as_ref().map_or(true, |data|
                data.len() <= MAX_DIFF_BYTES && !data.contains(&0) && std::str::from_utf8(data).is_ok()
            );
            items.push(json!({
                "path":path, "status":status, "textEligible":text_eligible,
                "before":old.map(|id|id.to_string()), "after":new.map(|id|id.to_string())
            }));
        }
    }
    ensure!(observe_git_head(location)["commit"] == head && read_index(location)? == bytes,
        "Git HEAD or index changed; refresh changes");
    Ok(json!({
        "head":head, "index":index_revision(&bytes), "items":items, "partial":partial,
        "excluded":excluded, "unavailable":unavailable
    }))
}

pub(super) fn unstaged_patch(location: &GitLocation, args: &Value) -> Result<Value> {
    let head = field(args, "head", 64, true)?;
    let revision = field(args, "index", 64, true)?;
    let path = field(args, "path", 4096, true)?;
    let expected_worktree = match args.get("after") {
        Some(Value::Null) => None,
        Some(Value::String(id)) => Some(commit_id(id)?),
        _ => bail!("Working file revision is required"),
    };
    ensure!(path.split('/').count() <= 64 && path.split('/').all(safe_component),
        "Excluded or unsupported Git path");
    ensure!(observe_git_head(location)["commit"] == head, "Git HEAD changed; refresh changes");
    let repo = open_local(location)?;
    let bytes = read_index(location)?;
    ensure!(index_revision(&bytes) == revision, "Git index changed; refresh changes");
    let data = bytes.as_deref().ok_or_else(|| anyhow!("Git index is unavailable"))?;
    let state = decode_index(data, repo.object_hash())?;
    let deadline = Instant::now() + Duration::from_secs(4);
    let (mut entries, conflicts, _) = index_entries(&state, deadline, true)?;
    ensure!(!conflicts.contains(path), "Unmerged path; text comparison unavailable");
    let entry = entries.remove(path).ok_or_else(|| anyhow!("Path is unavailable from the Git index"))?;
    ensure!(entry.blob, "Symbolic link or submodule; text comparison unavailable");
    let current = worktree_content(&location.source, path)?;
    let actual = current.as_deref().map(|bytes| blob_id(repo.object_hash(), bytes)).transpose()?;
    ensure!(actual == expected_worktree, "Working file changed; refresh changes");
    ensure!((!entry.id.is_null()).then_some(entry.id) != actual, "No unstaged text content change for this path");
    let before = if entry.id.is_null() { String::new() } else { blob_text(&repo, entry.id)? };
    let after = if let Some(bytes) = &current {
        ensure!(bytes.len() <= MAX_DIFF_BYTES && !bytes.contains(&0), "Binary or large file; text comparison unavailable");
        std::str::from_utf8(bytes).context("Non-UTF-8 file; text comparison unavailable")?
    } else {
        ""
    };
    let patch = line_diff(&before, after)?;
    ensure!(observe_git_head(location)["commit"] == head && read_index(location)? == bytes,
        "Git HEAD or index changed; refresh changes");
    Ok(json!({"head":head, "index":revision, "path":path, "patch":patch}))
}
