//! Ownership of managed, revision-pinned library imports.
use super::*;

pub(super) fn pins(m: &Value) -> impl Iterator<Item = &Value> {
    m["libraryPins"].as_array().into_iter().flatten()
}

pub(super) fn follows(pin: &Value) -> bool {
    pin["updatePolicy"] != "pinned"
}

fn within(path: &str, directory: &str) -> bool {
    path == directory || path.strip_prefix(directory).is_some_and(|s| s.starts_with('/'))
}

fn overlaps(a: &str, b: &str) -> bool {
    let a = a.to_lowercase();
    let b = b.to_lowercase();
    within(&a, &b) || within(&b, &a)
}

pub(super) fn validate_policy(policy: &str) -> Result<()> {
    ensure!(matches!(policy, "follow" | "pinned"), "Unknown library update policy");
    Ok(())
}

pub(super) fn validate(m: &Value) -> Result<()> {
    let all: Vec<_> = pins(m).collect();
    for (index, pin) in all.iter().enumerate() {
        if let Some(locked) = pin.get("locked") {
            ensure!(locked.is_boolean(), "Invalid library ownership flag");
        }
        if let Some(policy) = pin.get("updatePolicy") {
            validate_policy(policy.as_str().context("Expected library update policy")?)?;
            ensure!(pin["locked"] == true, "Update policy requires a managed library import");
        }
        if pin["locked"] != true { continue; }
        let dest = s(pin, "into")?;
        valid_path(dest)?;
        ensure!(pin["updatePolicy"].is_string(), "Managed library requires an update policy");
        ensure!(ui_assets::valid_hash(s(pin, "rootHash")?), "Invalid managed library root");
        for (other_index, other) in all.iter().enumerate() {
            if index != other_index {
                if let Some(other_dest) = other["into"].as_str() {
                    ensure!(!overlaps(dest, other_dest), "Overlapping managed library imports");
                }
            }
        }
    }
    Ok(())
}

pub(super) fn preserve(prior: Option<&Value>, next: &Value) -> Result<()> {
    if let Some(previous)=prior {
        for old in pins(previous).filter(|p| p["locked"] == true) {
            ensure!(pins(next).any(|p| p == old),
                "Locked library metadata cannot be replaced; use setLibraryPolicy or restoreRevision");
        }
    }
    for pin in pins(next).filter(|p| p["locked"] == true) {
        ensure!(prior.is_some_and(|m| pins(m).any(|p| p == pin)),
            "Create managed imports with import, not a manifest-only pin");
    }
    Ok(())
}

pub(super) fn guard(m: &Value, path: &str) -> Result<()> {
    for pin in pins(m).filter(|p| p["locked"] == true) {
        let dest = s(pin, "into")?;
        ensure!(!overlaps(path, dest),
            "Locked library path {path} belongs to {} at r{}; edit the owner or use a local override outside {dest}",
            s(pin, "id")?, s(pin, "revision")?);
    }
    Ok(())
}

pub(super) fn owner(m: &Value, path: &str, id: &str, revision: &str) -> Value {
    for pin in pins(m).filter(|p| p["locked"] == true) {
        if let Some(dest) = pin["into"].as_str() {
            if let Some(relative) = path.strip_prefix(dest).and_then(|v| v.strip_prefix('/')) {
                return json!({"id":pin["id"],"revision":pin["revision"],"rootHash":pin["rootHash"],
                    "path":relative,"locked":true,"into":dest,"updatePolicy":pin["updatePolicy"]});
            }
        }
    }
    json!({"id":id,"revision":revision,"path":path,"locked":false})
}
