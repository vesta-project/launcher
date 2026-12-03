use anyhow::{bail, Context, Result};
use std::path::{Component, Path, PathBuf};

/// Validate and normalize a relative path (mods, overrides, staging, repair, etc.).
/// Rejects absolute paths, `..` components, NUL bytes, and empty paths.
pub fn validate_relative_path(path: &str) -> Result<PathBuf> {
    if path.is_empty() {
        bail!("Path must not be empty");
    }
    if path.contains('\0') {
        bail!("Path contains NUL byte");
    }

    let normalized = path.replace('\\', "/");
    if normalized.starts_with('/') {
        bail!("Absolute paths are not allowed: {}", path);
    }
    if normalized.chars().nth(1) == Some(':') {
        bail!("Absolute paths are not allowed: {}", path);
    }

    let mut out = PathBuf::new();
    for component in Path::new(&normalized).components() {
        match component {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            Component::ParentDir => bail!("Path traversal (..) is not allowed: {}", path),
            Component::RootDir | Component::Prefix(_) => {
                bail!("Absolute paths are not allowed: {}", path)
            }
        }
    }

    if out.as_os_str().is_empty() {
        bail!("Path must not be empty");
    }

    Ok(out)
}

/// Verify that `candidate` is equal to or nested under `root`.
pub fn path_is_within(root: &Path, candidate: &Path) -> Result<()> {
    let root = root.components().fold(PathBuf::new(), |mut acc, c| {
        acc.push(c);
        acc
    });
    let candidate = candidate.components().fold(PathBuf::new(), |mut acc, c| {
        acc.push(c);
        acc
    });

    if candidate == root {
        return Ok(());
    }

    let mut root_iter = root.components();
    for component in candidate.components() {
        match root_iter.next() {
            Some(expected) if expected == component => continue,
            Some(_) => bail!("Path escapes root: {:?} is not under {:?}", candidate, root),
            None => return Ok(()),
        }
    }

    bail!("Path escapes root: {:?} is not under {:?}", candidate, root)
}

/// Join `root` with a validated relative path and verify containment.
pub fn join_validated(root: &Path, relative_path: &str) -> Result<PathBuf> {
    let relative = validate_relative_path(relative_path)?;
    let joined = root.join(&relative);
    path_is_within(root, &joined)
        .with_context(|| format!("Validated path {:?} escapes root {:?}", relative_path, root))?;
    Ok(joined)
}

/// Resolve a pack-controlled destination without following links inside the instance.
pub(crate) fn join_pack_destination(root: &Path, relative_path: &str) -> Result<PathBuf> {
    let normalized = relative_path.replace('\\', "/");
    for part in normalized.split('/') {
        validate_pack_component(part)?;
    }

    let target = join_validated(root, &normalized)?;
    check_pack_destination(root, &target)?;
    Ok(target)
}

pub(crate) fn validate_pack_component(part: &str) -> Result<()> {
    if part == ".." {
        bail!("Path traversal (..) is not allowed");
    }
    let stem = part
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let numbered_device = ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(*prefix).is_some_and(|suffix| {
            matches!(
                suffix,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    });
    if part.is_empty()
        || part.ends_with(['.', ' '])
        || part.chars().any(|c| {
            c.is_control() || matches!(c, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*')
        })
        || matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        || numbered_device
    {
        bail!("Invalid pack path component: {part}");
    }
    Ok(())
}

/// A pack path must stay inside the instance without passing through a link. The instance folder
/// itself is the launcher's choice and may be a link (instances moved to another drive). Below it,
/// symlinks and junctions are refused. Other reparse points are ordinary files and folders (OneDrive,
/// Windows deduplication), so they are allowed.
pub(crate) fn check_pack_destination(root: &Path, target: &Path) -> Result<()> {
    let relative = target.strip_prefix(root)?;
    anyhow::ensure!(
        target != root,
        "A pack destination must be inside the instance"
    );
    let mut current = root.to_path_buf();
    for component in relative.components() {
        let Component::Normal(part) = component else {
            bail!("Invalid pack destination: {}", target.display());
        };
        current.push(part);
        match std::fs::symlink_metadata(&current) {
            Ok(metadata) => {
                // A symlink or junction reports neither a file nor a folder here.
                if metadata.file_type().is_symlink()
                    || (!metadata.is_dir() && !metadata.is_file())
                    || (current != target && !metadata.is_dir())
                {
                    bail!("Unsafe pack destination: {}", current.display());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => {
                return Err(error).with_context(|| format!("Inspecting {}", current.display()));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn pack_destination_allows_a_linked_instance_but_not_links_inside_it() {
        let workspace = tempfile::tempdir().unwrap();
        let real = workspace.path().join("real");
        std::fs::create_dir_all(real.join("mods")).unwrap();
        let linked = workspace.path().join("instance");
        std::os::unix::fs::symlink(&real, &linked).unwrap();
        check_pack_destination(&linked, &linked.join("mods/a.jar")).unwrap();

        let outside = workspace.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, real.join("config")).unwrap();
        assert!(check_pack_destination(&linked, &linked.join("config/a.toml")).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn pack_destination_allows_a_linked_instance_but_not_links_inside_it() {
        let workspace = tempfile::tempdir().unwrap();
        let real = workspace.path().join("real");
        std::fs::create_dir_all(real.join("mods")).unwrap();
        let linked = workspace.path().join("instance");
        let junction = |link: &Path, target: &Path| {
            let status = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link)
                .arg(target)
                .output()
                .unwrap()
                .status;
            assert!(status.success());
        };
        junction(&linked, &real);
        check_pack_destination(&linked, &linked.join("mods/a.jar")).unwrap();

        let outside = workspace.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        junction(&real.join("config"), &outside);
        assert!(check_pack_destination(&linked, &linked.join("config/a.toml")).is_err());
    }

    #[test]
    fn accepts_normal_nested_path() {
        let p = validate_relative_path("mods/foo.jar").unwrap();
        assert_eq!(p, PathBuf::from("mods/foo.jar"));
    }

    #[test]
    fn rejects_parent_dir() {
        assert!(validate_relative_path("../etc/passwd").is_err());
        assert!(validate_relative_path("foo/../../../etc/passwd").is_err());
    }

    #[test]
    fn rejects_absolute_unix() {
        assert!(validate_relative_path("/etc/passwd").is_err());
    }

    #[test]
    fn rejects_empty() {
        assert!(validate_relative_path("").is_err());
    }

    #[test]
    fn normalizes_backslashes() {
        let p = validate_relative_path("config\\test.properties").unwrap();
        assert_eq!(p, PathBuf::from("config/test.properties"));
    }

    #[test]
    fn path_is_within_accepts_nested() {
        let root = PathBuf::from("/game/.update_stage");
        let nested = PathBuf::from("/game/.update_stage/mods/a.jar");
        path_is_within(&root, &nested).unwrap();
    }

    #[test]
    fn path_is_within_rejects_escape() {
        let root = PathBuf::from("/game/.update_stage");
        let escaped = PathBuf::from("/game/mods/a.jar");
        assert!(path_is_within(&root, &escaped).is_err());
    }
}
