//! Read-only layout validation for an explicitly authorized linked Git worktree.
use super::*;

#[derive(Clone, Debug)]
pub(super) struct Location {
    pub source: PathBuf,
    pub anchor: PathBuf,
    pub admin: PathBuf,
    pub linked_worktree: bool,
}

impl Location {
    pub(super) fn ordinary(source: &Path) -> Self {
        Self {
            source: source.to_owned(),
            anchor: source.to_owned(),
            admin: PathBuf::from(".git"),
            linked_worktree: false,
        }
    }

    pub(super) fn linked(source: &Path, anchor: &Path) -> Result<Self> {
        let marker = git_metadata_file(source, Path::new(".git"), 4096)?
            .ok_or_else(|| anyhow!("Linked worktree marker is missing"))?;
        let target = marker.trim_end_matches(['\r', '\n']).strip_prefix("gitdir: ")
            .ok_or_else(|| anyhow!("Unsupported Git worktree marker"))?;
        let name = Path::new(target).file_name().and_then(|name| name.to_str())
            .ok_or_else(|| anyhow!("Missing Git worktree identity"))?;
        ensure!(name.len() <= 255 && !name.chars().any(char::is_control),
            "Unsupported Git worktree identity");
        let admin = Path::new(".git").join("worktrees").join(name);
        let location = Self {
            source: source.to_owned(), anchor: anchor.to_owned(), admin, linked_worktree: true,
        };
        location.check_links()?;
        Ok(location)
    }

    pub(super) fn common_path(&self) -> PathBuf {
        self.anchor.join(".git")
    }

    pub(super) fn admin_path(&self) -> PathBuf {
        self.anchor.join(&self.admin)
    }

    pub(super) fn read_head(&self) -> Result<Option<String>> {
        self.check_links()?;
        git_metadata_file(&self.anchor, &self.admin.join("HEAD"), 4096)
    }

    pub(super) fn check_links(&self) -> Result<()> {
        if !self.linked_worktree { return Ok(()); }
        let marker = git_metadata_file(&self.source, Path::new(".git"), 4096)?
            .ok_or_else(|| anyhow!("Linked worktree marker is missing"))?;
        let pointer = marker.trim_end_matches(['\r', '\n']).strip_prefix("gitdir: ")
            .ok_or_else(|| anyhow!("Unsupported Git worktree marker"))?;
        let admin_path = self.admin_path();
        ensure!(
            same_path(&self.source, pointer, &admin_path),
            "The worktree does not belong to the approved main repository"
        );
        let common = git_metadata_file(&self.anchor, &self.admin.join("commondir"), 4096)?
            .ok_or_else(|| anyhow!("Worktree common metadata pointer is missing"))?;
        ensure!(
            same_path(&admin_path, common.trim_end_matches(['\r','\n']), &self.common_path()),
            "Worktree common metadata differs from the approved repository"
        );
        let back = git_metadata_file(&self.anchor, &self.admin.join("gitdir"), 4096)?
            .ok_or_else(|| anyhow!("Worktree back-reference is missing"))?;
        ensure!(
            same_path(&admin_path, back.trim_end_matches(['\r','\n']), &self.source.join(".git")),
            "Worktree back-reference differs from the attached root"
        );
        Ok(())
    }
}

fn normalized(path: &Path) -> Option<String> {
    let mut result = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => { if !result.pop() { return None; } }
            other => result.push(other.as_os_str()),
        }
    }
    let text = result.to_str()?.to_owned();
    #[cfg(windows)]
    {
        let text = text.replace('\\', "/");
        if let Some(unc) = text.strip_prefix("//?/UNC/") { return Some(format!("//{unc}")); }
        return Some(text.strip_prefix("//?/").unwrap_or(&text).to_owned());
    }
    #[cfg(not(windows))]
    Some(text)
}

fn same_path(base: &Path, pointer: &str, expected: &Path) -> bool {
    if pointer.is_empty() || pointer.chars().any(char::is_control) { return false; }
    let target = Path::new(pointer);
    // Drive-relative and rooted-without-drive syntax can depend on ambient process state.
    if !target.is_absolute() && (target.has_root() || matches!(target.components().next(), Some(Component::Prefix(_)))) {
        return false;
    }
    let joined = base.join(target);
    let Some(actual) = normalized(&joined) else { return false; };
    let Some(expected) = normalized(expected) else { return false; };
    #[cfg(windows)]
    { actual == expected }
    #[cfg(not(windows))]
    { actual == expected }
}
