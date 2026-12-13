//! Connector secrets (tokens, passwords), kept outside the store: the Keychain on a Mac, Credential
//! Manager on Windows, Secret Service on Linux. A file only its owner can read takes their place
//! when `OPENBOARD_SECRETS=file` says so (tests, headless use), and on Linux when there is no
//! Secret Service at all (a server with no D-Bus session or no keyring daemon). A keyring that is
//! there but locked, or an unlock prompt that was dismissed, is an error: the secret never lands
//! in the file for that.

use std::collections::BTreeMap;
use std::path::PathBuf;

use crate::error::CoreError;

#[derive(Debug, Clone)]
pub enum Secrets {
    System { fallback: PathBuf },
    File(PathBuf),
}

impl Secrets {
    /// The store for connectors kept in `root`; the file, when used, is `root/secrets.json`.
    pub fn for_root(root: &std::path::Path) -> Secrets {
        let file = root.join("secrets.json");
        match std::env::var("OPENBOARD_SECRETS").as_deref() {
            Ok("file") => Secrets::File(file),
            _ => Secrets::System { fallback: file },
        }
    }

    pub fn set(&self, connector: &str, account: &str, value: &str) -> Result<(), CoreError> {
        match self {
            Secrets::File(path) => file_set(path, connector, account, Some(value)),
            Secrets::System { fallback } => match entry(connector, account).and_then(|e| e.set_password(value)) {
                Ok(()) => {
                    // An older copy kept in the file while there was no keyring goes.
                    if fallback.exists() { file_set(fallback, connector, account, None) } else { Ok(()) }
                }
                Err(error) if no_password_store(&error) => file_set(fallback, connector, account, Some(value)),
                Err(error) => Err(failed(error)),
            },
        }
    }

    pub fn get(&self, connector: &str, account: &str) -> Result<Option<String>, CoreError> {
        match self {
            Secrets::File(path) => Ok(file_read(path)?.remove(&file_key(connector, account))),
            Secrets::System { fallback } => match entry(connector, account).and_then(|e| e.get_password()) {
                Ok(value) => Ok(Some(value)),
                // Saved in the file while there was no keyring, before one was set up.
                Err(keyring::Error::NoEntry) if cfg!(target_os = "linux") => {
                    Ok(file_read(fallback)?.remove(&file_key(connector, account)))
                }
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(error) if no_password_store(&error) => {
                    Ok(file_read(fallback)?.remove(&file_key(connector, account)))
                }
                Err(error) => Err(failed(error)),
            },
        }
    }

    pub fn delete(&self, connector: &str, account: &str) -> Result<(), CoreError> {
        match self {
            Secrets::File(path) => file_set(path, connector, account, None),
            Secrets::System { fallback } => {
                match entry(connector, account).and_then(|e| e.delete_credential()) {
                    Ok(()) | Err(keyring::Error::NoEntry) => {}
                    Err(error) if no_password_store(&error) => {}
                    Err(error) => return Err(failed(error)),
                }
                // A value kept in the fallback file goes too.
                if fallback.exists() { file_set(fallback, connector, account, None) } else { Ok(()) }
            }
        }
    }

    /// The fallback file, when the system's password store was missing and it holds secrets of
    /// `connector`. `None` when they are all in the system's store, or the file was asked for.
    pub fn fallback_holding(&self, connector: &str) -> Option<PathBuf> {
        let Secrets::System { fallback } = self else { return None };
        let prefix = format!("{connector}/");
        let secrets = file_read(fallback).ok()?;
        secrets.keys().any(|key| key.starts_with(&prefix)).then(|| fallback.clone())
    }
}

/// Whether the system's password store failed because there is none: no D-Bus session, or no
/// Secret Service on it. Only Linux has a fallback; a Keychain or Credential Manager failure is
/// always an error, and so is a locked keyring or a dismissed prompt (`NoStorageAccess`).
fn no_password_store(error: &keyring::Error) -> bool {
    cfg!(target_os = "linux")
        && matches!(error, keyring::Error::PlatformFailure(inner) if names_no_service(&format!("{inner:?}")))
}

/// The D-Bus errors that say there is no session bus or no Secret Service on it.
fn names_no_service(text: &str) -> bool {
    const MISSING: [&str; 6] = [
        "org.freedesktop.DBus.Error.ServiceUnknown",
        "org.freedesktop.DBus.Error.NameHasNoOwner",
        "org.freedesktop.DBus.Error.NoServer",
        "org.freedesktop.DBus.Error.FileNotFound",
        "org.freedesktop.DBus.Error.NotSupported",
        "org.freedesktop.DBus.Error.Spawn.",
    ];
    text.contains("Unavailable") || MISSING.iter().any(|name| text.contains(name))
}

fn entry(connector: &str, account: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(&format!("OpenBoard connector {connector}"), account)
}

fn failed(error: keyring::Error) -> CoreError {
    CoreError::Storage { message: format!("The system's password store refused: {error}") }
}

fn file_key(connector: &str, account: &str) -> String {
    format!("{connector}/{account}")
}

fn file_read(path: &PathBuf) -> Result<BTreeMap<String, String>, CoreError> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text)
            .map_err(|_| CoreError::Storage { message: format!("{} isn't a secrets file.", path.display()) }),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(error) => Err(error.into()),
    }
}

fn file_set(path: &PathBuf, connector: &str, account: &str, value: Option<&str>) -> Result<(), CoreError> {
    let mut secrets = file_read(path)?;
    match value {
        Some(value) => secrets.insert(file_key(connector, account), value.to_string()),
        None => secrets.remove(&file_key(connector, account)),
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let text = serde_json::to_string_pretty(&secrets).unwrap_or_default();
    // Written to a new file that only its owner can read, then moved over the old one.
    let temporary = path.with_extension("json.new");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    std::io::Write::write_all(&mut options.open(&temporary)?, text.as_bytes())?;
    std::fs::rename(&temporary, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_missing_secret_service_counts_as_no_password_store() {
        assert!(names_no_service(
            "Dbus(D-Bus error: The name org.freedesktop.secrets was not provided (org.freedesktop.DBus.Error.ServiceUnknown))"
        ));
        assert!(names_no_service(
            "Dbus(D-Bus error: Unable to autolaunch a dbus-daemon without a $DISPLAY for X11 (org.freedesktop.DBus.Error.NotSupported))"
        ));
        assert!(names_no_service("Unavailable"));
        assert!(!names_no_service("Locked"));
        assert!(!names_no_service("Prompt"));
        assert!(!names_no_service("Dbus(D-Bus error: Did not receive a reply (org.freedesktop.DBus.Error.NoReply))"));
    }

    #[test]
    fn a_locked_keyring_or_a_dismissed_prompt_is_never_a_reason_for_the_file() {
        let locked = keyring::Error::NoStorageAccess("Locked".into());
        assert!(!no_password_store(&locked));
        let other =
            keyring::Error::PlatformFailure("Dbus(D-Bus error: timeout (org.freedesktop.DBus.Error.NoReply))".into());
        assert!(!no_password_store(&other));
        let missing = keyring::Error::PlatformFailure("Unavailable".into());
        assert_eq!(no_password_store(&missing), cfg!(target_os = "linux"));
    }

    #[test]
    fn the_fallback_file_is_named_only_when_it_holds_that_connectors_secrets() {
        let root = std::env::temp_dir().join(format!("openboard-secrets-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let fallback = root.join("secrets.json");
        let secrets = Secrets::System { fallback: fallback.clone() };
        assert_eq!(secrets.fallback_holding("github"), None);
        file_set(&fallback, "github", "token", Some("s3cret")).unwrap();
        assert_eq!(secrets.fallback_holding("github"), Some(fallback.clone()));
        assert_eq!(secrets.fallback_holding("s3"), None);
        assert_eq!(Secrets::File(fallback).fallback_holding("github"), None);
        let _ = std::fs::remove_dir_all(&root);
    }
}
