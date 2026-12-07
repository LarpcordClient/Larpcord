/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * Always-on record of patches that failed to apply or had no effect.
 *
 * The dev reporter (src/debug/reporterData.ts) is compiled in only for the
 * companion test build. This store records the same information in every build
 * so the settings UI can tell the user when a Discord update silently broke
 * part of the client.
 */

export type PatchFailureKind = "foundNoModule" | "hadNoEffect" | "errored" | "undoingPatchGroup";

export interface PatchFailure {
    plugin: string;
    kind: PatchFailureKind;
    /** The patch's `find` anchor, useful to reproduce the break. */
    find: string;
    /** Module id the patch was applied against, when known. */
    moduleId?: string;
    at: number;
}

function describeFind(find: string | RegExp): string {
    return typeof find === "string" ? find : String(find);
}

const failures: PatchFailure[] = [];
const listeners = new Set<(failures: readonly PatchFailure[]) => void>();

const MAX_RECORDS = 200;

export function recordPatchFailure(failure: { plugin: string; kind: PatchFailureKind; find: string | RegExp; moduleId?: string; }): void {
    const find = describeFind(failure.find);
    // Deduplicate: the same patch can be attempted against several modules.
    if (failures.some(f => f.plugin === failure.plugin && f.kind === failure.kind && f.find === find)) return;

    failures.push({ ...failure, find, at: Date.now() });
    if (failures.length > MAX_RECORDS) failures.shift();

    listeners.forEach(cb => {
        try { cb(failures); } catch { /* a broken listener must not break patching */ }
    });
}

export function getPatchFailures(): readonly PatchFailure[] {
    return failures;
}

/** Failures grouped by plugin name, most recent first. */
export function getPatchFailuresByPlugin(): Map<string, PatchFailure[]> {
    const byPlugin = new Map<string, PatchFailure[]>();
    for (const failure of failures) {
        const list = byPlugin.get(failure.plugin);
        if (list) list.push(failure);
        else byPlugin.set(failure.plugin, [failure]);
    }
    return byPlugin;
}

export function subscribePatchFailures(cb: (failures: readonly PatchFailure[]) => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
}
