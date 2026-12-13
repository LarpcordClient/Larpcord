mod ops;
mod payload;
mod target;
#[cfg(test)]
mod tests;
mod update;

use serde::Serialize;

pub use ops::{
    download_official_phoenix, install_larpcord, launch_larpcord, scan_phoenix_binary,
    uninstall_larpcord,
};
pub use target::collect_snapshot;
pub use update::{
    check_updates_summary, cleanup_old_installer_backup, open_external_url, self_update_installer,
};

#[derive(Clone, Debug, Serialize)]
pub struct DetectedInstall {
    pub label: String,
    pub path: String,
    pub is_patched: bool,
    pub is_managed: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct EnvSnapshot {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub larpcord_home: String,
    pub installs: Vec<DetectedInstall>,
    pub has_loader: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct SigSummary {
    pub format: String,
    pub arch: String,
    pub function_count: usize,
    pub access_gate_ok: bool,
    pub access_gate_detail: String,
    pub mana_theme_ok: bool,
    pub mana_theme_detail: String,
    pub gateway_ok: bool,
    pub gateway_detail: String,
    pub settings_ok: bool,
    pub settings_detail: String,
}

pub(super) fn loader_name() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "liblarpcord.dylib"
    }
    #[cfg(target_os = "windows")]
    {
        "larpcord.dll"
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        "liblarpcord.so"
    }
}

pub(super) fn launcher_name() -> &'static str {
    if cfg!(windows) {
        "larpcord.exe"
    } else {
        "larpcord"
    }
}
