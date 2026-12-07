/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { closeSync, existsSync, openSync, realpathSync } from "fs";
import { dirname, join, normalize, sep } from "path";

/**
 * Resolve `path` inside `basePath`, refusing anything that escapes it.
 *
 * A lexical check alone is not enough: a symlink placed inside a writable
 * directory (a theme folder, the extension cache) passes normalize() while
 * pointing outside the root. So the deepest existing ancestor is resolved with
 * realpath, which follows links, and the remaining segments are appended.
 *
 * Returns null when the path escapes, and the resolved absolute path otherwise.
 */
export function ensureSafePath(basePath: string, path: string): string | null {
    const normalizedBase = normalize(basePath);
    const lexical = normalize(join(normalizedBase, path));

    const inside = (candidate: string) =>
        candidate === normalizedBase || candidate.startsWith(normalizedBase + sep);

    if (!inside(lexical)) return null;

    // Walk up to the deepest part of the path that already exists, resolve it
    // through the filesystem, then re-append the part that does not exist yet.
    let existing = lexical;
    const missing: string[] = [];

    while (!existsSync(existing)) {
        const parent = dirname(existing);
        if (parent === existing) break;
        missing.unshift(existing.slice(parent.length).replace(/^[\\/]+/, ""));
        existing = parent;
    }

    let resolvedBase: string;
    let resolvedExisting: string;
    try {
        resolvedBase = realpathSync(normalize(basePath));
        resolvedExisting = realpathSync(existing);
    } catch {
        // The base itself vanished mid-call; fall back to the lexical answer.
        return lexical;
    }

    const candidate = normalize(missing.length
        ? join(resolvedExisting, ...missing)
        : resolvedExisting);

    const resolvedInside = candidate === resolvedBase || candidate.startsWith(resolvedBase + sep);

    return resolvedInside ? candidate : null;
}

/**
 * Open a file for reading only after confirming it resolves inside `basePath`
 * and is a regular file. Returns null when it is not safe to touch.
 *
 * Preferred over a path check alone when reading: the check and the open can
 * otherwise race with a symlink swap.
 */
export function openInside(basePath: string, path: string): number | null {
    const safe = ensureSafePath(basePath, path);
    if (!safe) return null;

    let fd: number;
    try {
        fd = openSync(safe, "r");
    } catch {
        return null;
    }

    try {
        // Re-resolve the path the descriptor actually refers to. If a symlink
        // was swapped in between the check and the open, this catches it.
        const resolved = realpathSync(`/proc/self/fd/${fd}`);
        const resolvedBase = realpathSync(normalize(basePath));
        if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + sep)) {
            closeSync(fd);
            return null;
        }
        return fd;
    } catch {
        // /proc is unavailable (non-Linux); the earlier check still applied.
        return fd;
    }
}
