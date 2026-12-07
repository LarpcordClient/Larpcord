/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Larpcord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * English-only shim for Endcord plugins that call `t(...)`. The plugin strings
 * are authored in English, so returning the key with `{var}` substitution is
 * correct and avoids shipping Endcord's translation bundles and native loader.
 */

export type EndcordLang = "en";

export function t(key: string, vars?: Record<string, string | number>): string {
    let res = key;
    if (vars) {
        for (const [k, v] of Object.entries(vars)) {
            // Function replacement so `$` in the value isn't treated as a pattern.
            res = res.replace(new RegExp(`\\{${k}\\}`, "g"), () => String(v));
        }
    }
    return res;
}

export function getCurrentLang(): EndcordLang {
    return "en";
}

export function normalizeLang(): EndcordLang {
    return "en";
}

/** React hook form used by some Endcord plugins. English-only, so it is constant. */
export function useI18n() {
    return {
        lang: "en" as EndcordLang,
        t,
        setLanguage: (_lang: string) => { },
    };
}
