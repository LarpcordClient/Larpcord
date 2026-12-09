//! Phoenix adapter — **not yet able to attach**.
//!
//! This crate exists so the boundary is explicit, and so that when Phoenix gains
//! a surface this is the only file that needs real work.
//!
//! ## Why it cannot attach today
//!
//! Verified against the shipped client (`phoenix-2.0.101209`):
//!
//! 1. **There is no plugin API.** The binary contains no extension entry points
//!    (`addMessageAccessory`, `addProfileSection`, `hook`, … all absent). Its
//!    embedded JavaScript engine (Hermes) is internal to Discord's own
//!    `mana_html` component system and is not exposed to third-party code.
//! 2. **The UI is not web content.** The interface is Rust/GPUI. CEF is bundled
//!    only for embedded web surfaces, so patching a web bundle is not possible —
//!    there is no web bundle to patch for the main UI.
//! 3. **Tampering is detected.** The binary ships a blocklist naming
//!    `frida`, `gum-js-loop`, `frida-redink`, `redink-sunbird`,
//!    `libphoenix.so` and `sunbird.app`. The only known working mod hooks
//!    native function addresses, and Discord looks for it by name.
//! 4. **The ABI moves daily.** Phoenix updated `2.0.101012` → `2.0.101209`
//!    within a day. Address-level hooking needs a fresh symbol map per build.
//!
//! So this crate deliberately does *not* implement a loader. Doing so would mean
//! shipping something that breaks on every point release and is actively
//! fingerprinted.
//!
//! ## What it does provide
//!
//! * [`PhoenixInstall`] — locate an installed Phoenix and read its version, so
//!   the core can at least report which client the user has.
//! * [`PhoenixHost`] — a `Host` implementation for the parts that need no
//!   injection (settings on disk).
//!
//! When an official extension point exists, implement `Host` over it here.

use std::fs;
use std::path::{Path, PathBuf};

use larpcord_host::{Capabilities, Capability, Host, HostInfo, Result};

/// A Phoenix install found on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoenixInstall {
    /// Version directory, e.g. `2.0.101209`.
    pub version: String,
    /// Path to the version directory itself.
    pub root: PathBuf,
}

impl PhoenixInstall {
    /// Path to the executable inside this install.
    pub fn executable(&self) -> PathBuf {
        self.root.join("bin").join("discord-phoenix")
    }

    /// True when the executable is present.
    pub fn is_runnable(&self) -> bool {
        self.executable().is_file()
    }
}

/// Find every Phoenix install under a Discord data directory.
///
/// Layout is `<canary-data>/phoenix-<version>/`, with the packaging manifest at
/// `<root>/discord-packaging.json`. Directories that do not match are ignored.
pub fn find_installs(data_dir: &Path) -> Vec<PhoenixInstall> {
    let entries = match fs::read_dir(data_dir) {
        Ok(entries) => entries,
        Err(_) => return Vec::new(),
    };

    let mut found: Vec<PhoenixInstall> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let version = name.strip_prefix("phoenix-")?.to_string();
            if version.is_empty() {
                return None;
            }
            let root = entry.path();
            // A real install ships the packaging manifest next to the binary.
            if !root.join("discord-packaging.json").is_file() {
                return None;
            }
            Some(PhoenixInstall { version, root })
        })
        .collect();

    // Newest last, so `last()` is the one Discord would launch.
    found.sort_by(|a, b| compare_versions(&a.version, &b.version));
    found
}

/// Compare dotted numeric versions. Non-numeric segments compare as strings.
pub fn compare_versions(a: &str, b: &str) -> std::cmp::Ordering {
    let mut left = a.split('.');
    let mut right = b.split('.');

    loop {
        match (left.next(), right.next()) {
            (None, None) => return std::cmp::Ordering::Equal,
            (None, Some(_)) => return std::cmp::Ordering::Less,
            (Some(_), None) => return std::cmp::Ordering::Greater,
            (Some(x), Some(y)) => {
                let ordering = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(x), Ok(y)) => x.cmp(&y),
                    _ => x.cmp(y),
                };
                if ordering != std::cmp::Ordering::Equal {
                    return ordering;
                }
            }
        }
    }
}

/// A host backed by a Phoenix install, for the parts that need no injection.
///
/// Settings live in Larpcord's own directory: this crate must never write into
/// Discord's data directory, because Discord owns those files.
#[derive(Debug)]
pub struct PhoenixHost {
    info: HostInfo,
    install: PhoenixInstall,
    data_dir: PathBuf,
    settings: std::collections::BTreeMap<String, serde_json::Value>,
}

impl PhoenixHost {
    /// Build a host for an install, storing Larpcord settings under `data_dir`.
    ///
    /// The granted capabilities are deliberately conservative: attaching is not
    /// possible, so no gateway or UI capability is claimed. Claiming one would
    /// let a plugin believe it can act when it cannot.
    pub fn new(install: PhoenixInstall, data_dir: impl Into<PathBuf>) -> Self {
        let mut info = HostInfo::new(
            "phoenix",
            Capabilities::none()
                .grant(Capability::Storage),
        );
        info.version = Some(install.version.clone());

        Self {
            info,
            install,
            data_dir: data_dir.into(),
            settings: Default::default(),
        }
    }

    pub fn install(&self) -> &PhoenixInstall {
        &self.install
    }

    /// True when the host can actually run plugins. Always false until Phoenix
    /// exposes an extension point.
    pub fn can_attach(&self) -> bool {
        false
    }

    fn settings_path(&self) -> PathBuf {
        self.data_dir.join("phoenix-settings.json")
    }
}

impl Host for PhoenixHost {
    fn info(&self) -> &HostInfo {
        &self.info
    }

    fn save_setting(&mut self, key: &str, value: serde_json::Value) -> Result<()> {
        self.settings.insert(key.to_string(), value);
        let serialized = serde_json::to_string_pretty(&self.settings)?;
        larpcord_core_settings::write_atomic(&self.settings_path(), serialized.as_bytes())
    }

    fn load_setting(&self, key: &str) -> Result<Option<serde_json::Value>> {
        Ok(self.settings.get(key).cloned())
    }
}

// The settings writer lives in larpcord-core. Re-exported under a stable path
// here so this crate does not depend on core's module layout.
mod larpcord_core_settings {
    pub use larpcord_core::write_atomic;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("larpcord-phoenix-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn fake_install(data_dir: &Path, version: &str) -> PathBuf {
        let root = data_dir.join(format!("phoenix-{version}"));
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("discord-packaging.json"), b"{}").unwrap();
        fs::write(root.join("bin").join("discord-phoenix"), b"#!/bin/sh\n").unwrap();
        root
    }

    #[test]
    fn finds_installs_and_ignores_noise() {
        let data = temp_dir("find");
        fake_install(&data, "2.0.101012");
        fake_install(&data, "2.0.101209");
        fs::create_dir_all(data.join("phoenix")).unwrap();
        fs::create_dir_all(data.join("Cache")).unwrap();

        let found = find_installs(&data);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].version, "2.0.101012");
        assert_eq!(found[1].version, "2.0.101209");
    }

    #[test]
    fn ignores_directory_without_manifest() {
        let data = temp_dir("nomanifest");
        fs::create_dir_all(data.join("phoenix-9.9.9")).unwrap();
        assert!(find_installs(&data).is_empty());
    }

    #[test]
    fn versions_order_numerically() {
        assert_eq!(compare_versions("2.0.101012", "2.0.101209"), std::cmp::Ordering::Less);
        assert_eq!(compare_versions("2.0.101209", "2.0.101012"), std::cmp::Ordering::Greater);
        assert_eq!(compare_versions("1.0.2567", "2.0.1"), std::cmp::Ordering::Less);
        assert_eq!(compare_versions("2.0.1", "2.0.1"), std::cmp::Ordering::Equal);
    }

    #[test]
    fn host_reports_version_and_claims_no_gateway() {
        let data = temp_dir("host");
        let root = fake_install(&data, "2.0.101209");
        let install = PhoenixInstall { version: "2.0.101209".into(), root };

        let host = PhoenixHost::new(install, data.join("larpcord"));
        assert_eq!(host.info().name, "phoenix");
        assert_eq!(host.info().version.as_deref(), Some("2.0.101209"));
        assert!(host.info().capabilities.allows(Capability::Storage));
        assert!(!host.info().capabilities.allows(Capability::GatewayRead));
        assert!(!host.can_attach());
    }

    #[test]
    fn settings_persist_outside_discords_directory() {
        let data = temp_dir("persist");
        let root = fake_install(&data, "2.0.101209");
        let larpcord_dir = data.join("larpcord");

        let mut host = PhoenixHost::new(
            PhoenixInstall { version: "2.0.101209".into(), root: root.clone() },
            larpcord_dir.clone(),
        );
        host.save_setting("theme", serde_json::json!("dark")).unwrap();

        let written = larpcord_dir.join("phoenix-settings.json");
        assert!(written.is_file(), "settings should be written");
        // Must not have touched Discord's own files.
        assert!(!root.join("phoenix-settings.json").exists());
    }
}
