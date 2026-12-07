/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { closeSync, copyFileSync, existsSync, fsyncSync, openSync, renameSync, unlinkSync, writeSync } from "fs";

/**
 * Write a file atomically: write to a sibling temp file, flush it to disk, then
 * rename it over the target. A crash or power loss mid-write leaves either the
 * old file or the new one intact, never a truncated file.
 *
 * Files are created with mode 0600 because these hold settings and, in the case
 * of native settings, an encrypted credential blob.
 */
export function writeFileAtomic(filePath: string, data: string | Buffer): void {
    const tmp = `${filePath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    const fd = openSync(tmp, "w", 0o600);
    try {
        writeSync(fd, data as any);
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }

    try {
        renameSync(tmp, filePath);
    } catch (e) {
        try { unlinkSync(tmp); } catch { /* already gone */ }
        throw e;
    }
}

/**
 * Keep a single .bak copy of the last known-good file next to it. Called before
 * overwriting so a corrupt write can never destroy the only copy on disk.
 */
export function backupFile(filePath: string, backupPath = `${filePath}.bak`): void {
    try {
        if (!existsSync(filePath)) return;
        copyFileSync(filePath, backupPath);
    } catch {
        // A failed backup must never block the actual write.
    }
}

/**
 * Move an unreadable file aside instead of leaving it in place, so the next
 * write does not silently overwrite the only evidence of what went wrong.
 */
export function quarantineFile(filePath: string): string | null {
    if (!existsSync(filePath)) return null;
    const moved = `${filePath}.corrupt-${Date.now()}`;
    try {
        renameSync(filePath, moved);
        return moved;
    } catch {
        return null;
    }
}
