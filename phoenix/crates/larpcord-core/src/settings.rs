//! Settings that survive restarts without losing the user's config.
//!
//! Three properties matter, and each is covered by construction:
//!  - a write is atomic, so a crash mid-save cannot truncate the file
//!  - the previous good file is kept, so a bad write is recoverable
//!  - a corrupt file is quarantined, not silently reset to defaults — a reset
//!    would quietly discard every plugin toggle the user set

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use larpcord_host::Result;

/// A JSON-backed settings file.
#[derive(Debug, Clone)]
pub struct SettingsStore {
    path: PathBuf,
    values: serde_json::Map<String, serde_json::Value>,
    /// Set when the file existed but could not be parsed.
    was_corrupt: bool,
}

impl SettingsStore {
    /// Open a settings file, creating an empty store if it does not exist.
    ///
    /// A file that exists but cannot be parsed is moved aside and left for the
    /// user to inspect, rather than being overwritten.
    pub fn open(path: impl Into<PathBuf>) -> Result<Self> {
        let path = path.into();

        let raw = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Self { path, values: serde_json::Map::new(), was_corrupt: false });
            }
            Err(err) => return Err(Box::new(err)),
        };

        match serde_json::from_str::<serde_json::Value>(&raw) {
            Ok(serde_json::Value::Object(map)) => Ok(Self { path, values: map, was_corrupt: false }),
            _ => {
                let _ = quarantine(&path);
                Ok(Self { path, values: serde_json::Map::new(), was_corrupt: true })
            }
        }
    }

    /// Path this store reads and writes.
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// True when the file existed but could not be parsed on open.
    pub fn was_corrupt(&self) -> bool {
        self.was_corrupt
    }

    pub fn get(&self, key: &str) -> Option<&serde_json::Value> {
        self.values.get(key)
    }

    /// Typed read; `None` when missing or of the wrong shape.
    pub fn get_as<T: serde::de::DeserializeOwned>(&self, key: &str) -> Option<T> {
        let value = self.values.get(key)?;
        serde_json::from_value(value.clone()).ok()
    }

    /// Set a value in memory. Call [`save`](Self::save) to persist it.
    pub fn set<T: serde::Serialize>(&mut self, key: impl Into<String>, value: T) -> Result<()> {
        let value = serde_json::to_value(value)?;
        self.values.insert(key.into(), value);
        Ok(())
    }

    pub fn remove(&mut self, key: &str) -> Option<serde_json::Value> {
        self.values.remove(key)
    }

    pub fn keys(&self) -> impl Iterator<Item = &String> {
        self.values.keys()
    }

    /// Write to disk atomically, keeping the previous file as `.bak`.
    pub fn save(&mut self) -> Result<()> {
        let serialized = serde_json::to_string_pretty(&serde_json::Value::Object(self.values.clone()))?;
        write_atomic(&self.path, serialized.as_bytes())?;
        self.was_corrupt = false;
        Ok(())
    }
}

/// Write a file so that a crash leaves either the old contents or the new ones,
/// never a half-written file. The previous version is copied to `.bak` first.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    // Keep the last known-good copy before replacing it.
    if path.exists() {
        let backup = with_suffix(path, ".bak");
        let _ = fs::copy(path, backup);
    }

    let temp = with_suffix(path, &format!(".tmp-{}", std::process::id()));

    {
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        // Flush to the device: a rename of an unflushed file can leave zeros.
        file.sync_all()?;
    }

    match fs::rename(&temp, path) {
        Ok(()) => Ok(()),
        Err(err) => {
            let _ = fs::remove_file(&temp);
            Err(Box::new(err))
        }
    }
}

/// Move an unreadable file aside so the next write cannot destroy it.
pub fn quarantine(path: &Path) -> Result<PathBuf> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let moved = with_suffix(path, &format!(".corrupt-{stamp}"));
    fs::rename(path, &moved)?;
    Ok(moved)
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(suffix);
    path.with_file_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("larpcord-settings-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn round_trips_values() {
        let dir = temp_dir("roundtrip");
        let path = dir.join("settings.json");

        let mut store = SettingsStore::open(&path).unwrap();
        store.set("enabled", true).unwrap();
        store.set("count", 3).unwrap();
        store.set("name", "larpcord").unwrap();
        store.save().unwrap();

        let reopened = SettingsStore::open(&path).unwrap();
        assert_eq!(reopened.get_as::<bool>("enabled"), Some(true));
        assert_eq!(reopened.get_as::<u32>("count"), Some(3));
        assert_eq!(reopened.get_as::<String>("name").as_deref(), Some("larpcord"));
    }

    #[test]
    fn missing_file_starts_empty() {
        let dir = temp_dir("missing");
        let store = SettingsStore::open(dir.join("nope.json")).unwrap();
        assert!(!store.was_corrupt());
        assert_eq!(store.keys().count(), 0);
    }

    #[test]
    fn corrupt_file_is_quarantined_not_reset() {
        let dir = temp_dir("corrupt");
        let path = dir.join("settings.json");
        fs::write(&path, b"{ this is not json").unwrap();

        let store = SettingsStore::open(&path).unwrap();
        assert!(store.was_corrupt(), "should report corruption");
        assert!(!path.exists(), "corrupt file should be moved aside");

        let quarantined: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".corrupt-"))
            .collect();
        assert_eq!(quarantined.len(), 1, "the damaged file should be preserved");
    }

    #[test]
    fn save_keeps_a_backup_of_the_previous_file() {
        let dir = temp_dir("backup");
        let path = dir.join("settings.json");

        let mut store = SettingsStore::open(&path).unwrap();
        store.set("v", 1).unwrap();
        store.save().unwrap();
        store.set("v", 2).unwrap();
        store.save().unwrap();

        let backup = path.with_file_name("settings.json.bak");
        assert!(backup.exists(), "previous version should be backed up");
        let text = fs::read_to_string(&backup).unwrap();
        assert!(text.contains('1'), "backup should hold the earlier value");
    }

    #[test]
    fn no_temporary_files_are_left_behind() {
        let dir = temp_dir("temps");
        let path = dir.join("settings.json");
        let mut store = SettingsStore::open(&path).unwrap();
        store.set("a", 1).unwrap();
        store.save().unwrap();

        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "temp files should be renamed away");
    }

    #[test]
    fn typed_read_of_wrong_shape_is_none() {
        let dir = temp_dir("typing");
        let path = dir.join("settings.json");
        let mut store = SettingsStore::open(&path).unwrap();
        store.set("count", "not a number").unwrap();
        assert_eq!(store.get_as::<u32>("count"), None);
    }
}
