//! `ZeroWidthSanitizer` — strips invisible zero-width characters from messages.
//!
//! Native Rust reimplementation of Larpcord's `ZeroWidthSanitizer` plugin. The
//! character ranges and the setting defaults match the original; the JS
//! pre-send/pre-edit listeners become the `on_outgoing_message` and
//! `on_edit_message` hooks. Detection only touches text when a character in one
//! of these ranges is present, so clean messages are returned untouched.

use serde_json::Value;

use crate::plugins::api::{
    HookCaps, NativePlugin, PluginContext, PluginSpec, SettingDef, SettingKind,
};

/// Characters that render as nothing but are used to fingerprint or watermark text.
fn is_invisible(c: char) -> bool {
    matches!(
        c as u32,
        0x200B..=0x200D   // zero width space, non-joiner, joiner
        | 0x200E..=0x200F // left/right-to-left mark
        | 0x202A..=0x202E // bidi embedding and override controls
        | 0x2060..=0x2064 // word joiner and invisible operators
        | 0x206A..=0x206F // deprecated format controls
        | 0xFEFF          // zero width no-break space / BOM
        | 0x00AD          // soft hyphen
    )
}

/// Returns the cleaned text and whether anything was removed.
pub fn sanitize(text: &str) -> (String, bool) {
    if !text.chars().any(is_invisible) {
        return (text.to_string(), false);
    }
    (text.chars().filter(|c| !is_invisible(*c)).collect(), true)
}

static ZERO_WIDTH_SANITIZER_SETTINGS: &[SettingDef] = &[
    SettingDef {
        key: "sanitizeOutgoing",
        label: "Sanitize Outgoing",
        description: "Sanitize outgoing messages (before sending)",
        kind: SettingKind::Bool { default: true },
        requires_restart: false,
    },
    SettingDef {
        key: "sanitizeEdits",
        label: "Sanitize Edits",
        description: "Sanitize edited messages too",
        kind: SettingKind::Bool { default: true },
        requires_restart: false,
    },
    SettingDef {
        key: "showToastOnDetection",
        label: "Show Toast On Detection",
        description: "Show a notification when invisible characters are detected",
        kind: SettingKind::Bool { default: true },
        requires_restart: false,
    },
    SettingDef {
        key: "verboseLogs",
        label: "Verbose Logs",
        description: "Show detailed logs in console",
        kind: SettingKind::Bool { default: false },
        requires_restart: false,
    },
];

pub static ZERO_WIDTH_SANITIZER_SPEC: PluginSpec = PluginSpec {
    id: "zeroWidthSanitizer",
    name: "ZeroWidthSanitizer",
    description:
        "Removes invisible zero-width characters from messages to prevent fingerprinting and tracking",
    authors: &["irritably"],
    tags: &["Privacy", "Chat"],
    required: false,
    hidden: false,
    requires_restart: false,
    default_enabled: false,
    dependencies: &[],
    capabilities: HookCaps::OUTGOING_MESSAGE
        .union(HookCaps::EDIT_MESSAGE)
        .union(HookCaps::NOTIFICATIONS),
    settings: ZERO_WIDTH_SANITIZER_SETTINGS,
};

pub struct ZeroWidthSanitizerPlugin;

impl NativePlugin for ZeroWidthSanitizerPlugin {
    fn spec(&self) -> &'static PluginSpec {
        &ZERO_WIDTH_SANITIZER_SPEC
    }

    fn on_outgoing_message(&self, msg: &mut Value, ctx: &PluginContext<'_>) -> bool {
        if !ctx.bool("sanitizeOutgoing") {
            return false;
        }
        let Some(content) = msg.get("content").and_then(Value::as_str) else {
            return false;
        };
        let (clean, found) = sanitize(content);
        if !found {
            return false;
        }
        msg["content"] = Value::String(clean);
        if ctx.bool("showToastOnDetection") {
            ctx.notify(
                "ZeroWidthSanitizer",
                "Removed invisible characters from your message",
            );
        }
        true
    }

    fn on_edit_message(&self, content: &mut String, ctx: &PluginContext<'_>) -> bool {
        if !ctx.bool("sanitizeEdits") {
            return false;
        }
        let (clean, found) = sanitize(content);
        if !found {
            return false;
        }
        *content = clean;
        if ctx.bool("showToastOnDetection") {
            ctx.notify(
                "ZeroWidthSanitizer",
                "Removed invisible characters from your edit",
            );
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_zero_width_and_keeps_visible() {
        let (out, found) = sanitize("he\u{200b}llo\u{feff}");
        assert!(found);
        assert_eq!(out, "hello");
    }

    #[test]
    fn leaves_clean_text_untouched() {
        let (out, found) = sanitize("hello world");
        assert!(!found);
        assert_eq!(out, "hello world");
    }

    #[test]
    fn removes_bidi_and_soft_hyphen() {
        let (out, found) = sanitize("a\u{202e}b\u{00ad}c");
        assert!(found);
        assert_eq!(out, "abc");
    }

    #[test]
    fn keeps_emoji_and_combining_marks() {
        let (out, found) = sanitize("ok \u{1f44d}\u{1f3fd} e\u{0301}");
        assert!(!found);
        assert_eq!(out, "ok \u{1f44d}\u{1f3fd} e\u{0301}");
    }
}
