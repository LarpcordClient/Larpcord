//! Survey a Phoenix binary: what is actually reachable, and what is worth
//! hooking.
//!
//! Before writing a hook framework it is worth knowing what exists. This reads
//! the binary's strings and groups them by area, which answers three questions
//! concretely:
//!
//! 1. Does any extension point exist at all?
//! 2. Are gateway events and UI slots separable enough to hook?
//! 3. Is tamper detection present that a mod should expect to trip?
//!
//! It works on the file, so it never needs a running client, and it can be
//! re-run against every new Phoenix build to see what moved.

use std::fs;
use std::io;
use std::path::Path;

/// Shortest printable run treated as a string.
const MIN_STRING: usize = 6;

/// Areas the report groups symbol names into.
#[derive(Debug, Default, Clone)]
pub struct Survey {
    /// Rust module roots, e.g. `discord_desktop_chat`, with occurrence counts.
    pub namespaces: Vec<(String, usize)>,
    /// Gateway event names, e.g. `MESSAGE_CREATE`.
    pub gateway_events: Vec<String>,
    /// Names that look like a UI insertion point.
    pub ui_slots: Vec<String>,
    /// Anti-tamper markers found by name.
    pub tamper_markers: Vec<String>,
    /// Any name that looks like an extension API.
    pub extension_points: Vec<String>,
}

/// Extract printable ASCII runs from a byte slice.
pub fn strings(bytes: &[u8], min: usize) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut run = 0usize;

    for (index, &byte) in bytes.iter().enumerate() {
        let printable = (0x20..0x7f).contains(&byte);
        if printable {
            if run == 0 {
                start = index;
            }
            run += 1;
        } else {
            if run >= min {
                if let Ok(text) = std::str::from_utf8(&bytes[start..start + run]) {
                    out.push(text);
                }
            }
            run = 0;
        }
    }

    if run >= min {
        if let Ok(text) = std::str::from_utf8(&bytes[start..start + run]) {
            out.push(text);
        }
    }

    out
}

/// Words that suggest a UI insertion point rather than an internal detail.
const UI_HINTS: [&str; 10] = [
    "accessory",
    "decorator",
    "profile_section",
    "toolbar",
    "badge",
    "popover",
    "context_menu",
    "message_action",
    "user_area",
    "nickname_icon",
];

/// Words that suggest a plugin/extension mechanism.
const EXTENSION_HINTS: [&str; 9] = [
    "plugin_api",
    "extension_api",
    "mod_api",
    "hook_registry",
    "register_extension",
    "load_plugin",
    "script_host",
    "inject_script",
    "add_script",
];

/// Markers a mod should expect the binary to look for.
const TAMPER_HINTS: [&str; 6] = ["frida", "sunbird", "redink", "libphoenix.so", "gum-js-loop", "cycript"];

/// Gateway event prefixes, taken from Discord's own event vocabulary.
const GATEWAY_PREFIXES: [&str; 8] = [
    "MESSAGE_CREATE",
    "MESSAGE_UPDATE",
    "MESSAGE_DELETE",
    "GUILD_CREATE",
    "GUILD_UPDATE",
    "PRESENCE_UPDATE",
    "TYPING_START",
    "CHANNEL_CREATE",
];

fn is_namespace(text: &str) -> Option<&str> {
    // `discord_desktop_chat::` style, or a bare `discord_desktop_chat` segment.
    let head = text.split("::").next()?;

    // A real module root is a short, plain identifier. Without these bounds a
    // long printable run that merely starts with `discord_` is accepted, which
    // is how the first version of this reported concatenated binary garbage as
    // a namespace.
    if head.len() > 48 || head.len() < 8 {
        return None;
    }
    if !head.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') {
        return None;
    }
    if head.ends_with('_') {
        return None;
    }

    if head.starts_with("discord_") || head.starts_with("libdiscord") {
        Some(head)
    } else {
        None
    }
}

/// Find installed Phoenix binaries under a Discord data directory, newest last.
pub fn find_installs(data_dir: &Path) -> Vec<std::path::PathBuf> {
    let Ok(entries) = fs::read_dir(data_dir) else {
        return Vec::new();
    };

    let mut found: Vec<std::path::PathBuf> = entries
        .flatten()
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("phoenix-")
        })
        .map(|entry| entry.path().join("bin").join("discord-phoenix"))
        .filter(|path| path.is_file())
        .collect();

    // Directory names sort correctly for the dotted version scheme.
    found.sort();
    found
}

/// Survey a binary on disk.
pub fn survey_binary(path: &Path) -> io::Result<Survey> {
    let bytes = fs::read(path)?;
    Ok(survey_bytes(&bytes))
}

/// Survey an in-memory image.
pub fn survey_bytes(bytes: &[u8]) -> Survey {
    use std::collections::BTreeMap;

    let mut namespace_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut gateway = std::collections::BTreeSet::new();
    let mut ui = std::collections::BTreeSet::new();
    let mut tamper = std::collections::BTreeSet::new();
    let mut extension = std::collections::BTreeSet::new();

    for text in strings(bytes, MIN_STRING) {
        let lower = text.to_ascii_lowercase();

        if let Some(namespace) = is_namespace(text) {
            *namespace_counts.entry(namespace.to_string()).or_default() += 1;
        }

        for prefix in GATEWAY_PREFIXES {
            if text.contains(prefix) {
                gateway.insert(prefix.to_string());
            }
        }

        for hint in UI_HINTS {
            if lower.contains(hint) {
                ui.insert(hint.to_string());
            }
        }

        for hint in TAMPER_HINTS {
            if lower.contains(hint) {
                tamper.insert(hint.to_string());
            }
        }

        for hint in EXTENSION_HINTS {
            if lower.contains(hint) {
                extension.insert(hint.to_string());
            }
        }
    }

    let mut namespaces: Vec<(String, usize)> = namespace_counts.into_iter().collect();
    namespaces.sort_by(|a, b| b.1.cmp(&a.1));

    Survey {
        namespaces,
        gateway_events: gateway.into_iter().collect(),
        ui_slots: ui.into_iter().collect(),
        tamper_markers: tamper.into_iter().collect(),
        extension_points: extension.into_iter().collect(),
    }
}

impl Survey {
    /// A short verdict, so the report is not just raw counts.
    pub fn verdict(&self) -> &'static str {
        if self.extension_points.is_empty() && self.ui_slots.is_empty() {
            "no extension surface found: a mod would have to hook native functions"
        } else if self.extension_points.is_empty() {
            "UI names present but no extension API: hooking required, insertion points exist"
        } else {
            "extension-like names present: inspect before assuming they are usable"
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_printable_runs() {
        let input = b"\x00\x01hello world\x00abc\x00";
        let found = strings(input, 6);
        assert_eq!(found, vec!["hello world"]);
    }

    #[test]
    fn respects_minimum_length() {
        let input = b"abc\x00abcdef\x00";
        assert_eq!(strings(input, 6), vec!["abcdef"]);
    }

    #[test]
    fn detects_namespaces_and_gateway_events() {
        let input = b"discord_desktop_chat::foo\x00MESSAGE_CREATE\x00discord_desktop_chat::bar\x00";
        let survey = survey_bytes(input);

        let chat = survey
            .namespaces
            .iter()
            .find(|(name, _)| name == "discord_desktop_chat");
        assert!(chat.is_some(), "namespace should be counted");

        assert!(survey.gateway_events.contains(&"MESSAGE_CREATE".to_string()));
    }

    #[test]
    fn detects_tamper_markers() {
        let survey = survey_bytes(b"something frida-redink something\0libphoenix.so\0");
        assert!(survey.tamper_markers.contains(&"frida".to_string()));
    }

    #[test]
    fn detects_extension_hints() {
        let survey = survey_bytes(b"load_plugin_from_path\0");
        assert!(survey.extension_points.contains(&"load_plugin".to_string()));
    }

    #[test]
    fn rejects_garbage_namespaces() {
        // A long printable run that merely starts with `discord_` is not a module.
        let junk = format!("discord_{}", "abc".repeat(40));
        let mut input = junk.into_bytes();
        input.push(0);
        let survey = survey_bytes(&input);
        assert!(
            survey.namespaces.is_empty(),
            "overlong run should not be counted: {:?}",
            survey.namespaces
        );
    }

    #[test]
    fn verdict_without_surface_says_hooking_required() {
        let survey = survey_bytes(b"nothing interesting here\0");
        assert!(survey.extension_points.is_empty());
        assert!(survey.verdict().contains("no extension surface"));
    }
}
