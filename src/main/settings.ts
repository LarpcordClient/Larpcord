/*
 * Vencord, a Discord client mod
 * Copyright (c) 2024 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Settings } from "@api/Settings";
import { IpcEvents } from "@shared/IpcEvents";
import { SettingsStore } from "@shared/SettingsStore";
import { mergeDefaults } from "@utils/mergeDefaults";
import { app, ipcMain } from "electron";
import { chmodSync, mkdirSync, readFileSync } from "fs";

import { isTrustedEvent } from "./security";
import { backupFile, quarantineFile, writeFileAtomic } from "./utils/atomicWrite";
import { NATIVE_SETTINGS_FILE, SETTINGS_DIR, SETTINGS_FILE } from "./utils/constants";

mkdirSync(SETTINGS_DIR, { recursive: true });

/**
 * Tighten permissions on settings files created by older builds (or by hand).
 * These hold plugin state and, for native settings, an encrypted credential
 * blob; they should never be world-readable. New writes already use 0600 via
 * the atomic writer, so this only matters for files that predate that.
 */
function hardenFilePermissions(...paths: string[]): void {
    for (const file of paths) {
        try {
            chmodSync(file, 0o600);
        } catch {
            // Missing file, or a filesystem without POSIX modes: nothing to do.
        }
    }
}

interface ReadResult<T> {
    data: Partial<T>;
    /** True when the file existed but could not be parsed. */
    corrupted: boolean;
}

function readSettings<T = object>(name: string, file: string): ReadResult<T> {
    try {
        return { data: JSON.parse(readFileSync(file, "utf-8")), corrupted: false };
    } catch (err: any) {
        if (err?.code === "ENOENT") return { data: {}, corrupted: false };

        // The file exists but is not valid JSON. Never silently fall back to
        // defaults: doing so would reset every plugin's enabled flag, including
        // the required-plugin guards. Quarantine it so it can be inspected and
        // the next write cannot destroy it.
        console.error(`Failed to read ${name} settings. Preserving the damaged file.`, err);
        const moved = quarantineFile(file);
        if (moved) console.error(`Damaged ${name} settings moved to ${moved}`);
        return { data: {}, corrupted: true };
    }
}

/**
 * Persist a SettingsStore to disk, debounced so a burst of changes (e.g. dragging
 * a slider) produces one write instead of hundreds. Writes are atomic and keep a
 * single .bak of the previous good file.
 */
function makePersister(file: string) {
    let timeout: NodeJS.Timeout | undefined;
    let pendingData: (() => unknown) | undefined;

    const flush = () => {
        if (timeout !== undefined) {
            clearTimeout(timeout);
            timeout = undefined;
        }
        // Nothing was scheduled: this fires from the quit/exit hooks even when
        // no change happened, so do not write.
        if (pendingData === undefined) return;

        const getData = pendingData;
        pendingData = undefined;
        try {
            const serialized = JSON.stringify(getData(), null, 4);
            backupFile(file);
            writeFileAtomic(file, serialized);
        } catch (e) {
            console.error(`Failed to write ${file}`, e);
        }
    };

    const schedule = (getData: () => unknown) => {
        pendingData = getData;
        if (timeout !== undefined) clearTimeout(timeout);
        timeout = setTimeout(flush, 250);
    };

    return { schedule, flush };
}

const rendererRead = readSettings<Settings>("renderer", SETTINGS_FILE);
export const RendererSettings = new SettingsStore(rendererRead.data);

const rendererPersister = makePersister(SETTINGS_FILE);
RendererSettings.addGlobalChangeListener(() => rendererPersister.schedule(() => RendererSettings.plain));

ipcMain.handle(IpcEvents.GET_SETTINGS_DIR, event => {
    // The settings path is not something a random frame needs; only the trusted
    // client may learn where user settings live on disk.
    if (!isTrustedEvent(event)) throw new Error("Untrusted IPC sender.");
    return SETTINGS_DIR;
});
ipcMain.on(IpcEvents.GET_SETTINGS, e => {
    if (!isTrustedEvent(e, true)) {
        e.returnValue = {};
        return;
    }
    e.returnValue = RendererSettings.plain;
});

/** Settings are small; anything past this is a bug or an attempt to bloat the file. */
const MAX_SETTINGS_BYTES = 8 * 1024 * 1024;

ipcMain.handle(IpcEvents.SET_SETTINGS, (event, data: Settings, pathToNotify?: string) => {
    if (!isTrustedEvent(event)) throw new Error("Untrusted IPC sender.");
    // Settings are persisted to disk and drive native plugin behaviour (proxy,
    // download hosts, etc.). Only accept a plain object from the real client.
    if (data === null || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid settings payload.");
    if (pathToNotify !== undefined && typeof pathToNotify !== "string") throw new Error("Invalid settings path.");

    // The whole tree is written to disk on change, so an oversized payload would
    // be re-serialized on every mutation. Refuse it before it reaches the store.
    try {
        if (JSON.stringify(data).length > MAX_SETTINGS_BYTES) {
            throw new Error("Settings payload is too large.");
        }
    } catch (err) {
        if (err instanceof Error && err.message === "Settings payload is too large.") throw err;
        // Circular or otherwise unserializable: the store could not persist it anyway.
        throw new Error("Invalid settings payload.");
    }

    RendererSettings.setData(data, pathToNotify);
});

// Flush any pending write before the process goes away, otherwise a change made
// in the last 250ms before quit would be lost.
app.on("before-quit", () => rendererPersister.flush());
app.on("will-quit", () => rendererPersister.flush());
process.on("exit", () => rendererPersister.flush());

export interface NativeSettings {
    plugins: {
        [plugin: string]: {
            [setting: string]: any;
        };
    };
    customCspRules: Record<string, string[]>;
    migratedThemeLinkCsp: boolean;
}

const DefaultNativeSettings: NativeSettings = {
    plugins: {},
    customCspRules: {},
    migratedThemeLinkCsp: false
};

const nativeRead = readSettings<NativeSettings>("native", NATIVE_SETTINGS_FILE);
mergeDefaults(nativeRead.data, DefaultNativeSettings);

export const NativeSettings = new SettingsStore(nativeRead.data as NativeSettings);

// Tighten any settings files left over from an older build.
hardenFilePermissions(SETTINGS_FILE, NATIVE_SETTINGS_FILE);

const nativePersister = makePersister(NATIVE_SETTINGS_FILE);
NativeSettings.addGlobalChangeListener(() => nativePersister.schedule(() => NativeSettings.plain));

process.on("exit", () => nativePersister.flush());
