//! Publish a completed file without replacing an existing destination.
use super::*;

pub(super) fn publish<T>(
    path: &Path,
    kind: &str,
    collision_message: &str,
    write: impl FnOnce(&Path) -> Result<T>,
) -> Result<T> {
    let name = path.file_name().context("Missing output filename")?;
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let directory = fs::canonicalize(parent).context("Output directory unavailable")?;
    let destination = directory.join(name);
    ensure!(!destination.try_exists()?, "{collision_message}");

    // Keeping the temporary file beside the destination avoids a cross-volume copy.
    let prefix = format!(".architect-{kind}-");
    let mut builder = tempfile::Builder::new();
    builder.prefix(&prefix).suffix(".partial");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o666));
    }
    let staged = builder
        .tempfile_in(directory)
        .context("Could not stage output in the selected directory")?
        .into_temp_path();
    let result = write(&staged)?;
    OpenOptions::new().write(true).open(&staged)?.sync_all()?;

    if let Err(error) = staged.persist_noclobber(&destination) {
        let message = if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            collision_message
        } else {
            "Could not publish output at the selected path"
        };
        return Err(anyhow::Error::new(error).context(message.to_owned()));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publication_preserves_a_file_created_while_writing() -> Result<()> {
        let directory = tempfile::tempdir()?;
        let destination = directory.path().join("export.md");
        let collision = "The destination already exists";
        let result = publish(&destination, "export", collision, |staged| {
            fs::write(staged, b"Written export")?;
            assert!(!destination.exists());
            fs::write(&destination, b"Competing writer")?;
            Ok(())
        });

        assert_eq!(result.unwrap_err().to_string(), collision);
        assert_eq!(fs::read(&destination)?, b"Competing writer");
        assert_eq!(fs::read_dir(directory.path())?.count(), 1);
        Ok(())
    }
}
