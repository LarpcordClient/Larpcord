/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { IpcEvents } from "@shared/IpcEvents";
import { ipcMain } from "electron";

import gitRemote from "~git-remote";

import { isTrustedEvent } from "../security";
import { serializeErrors } from "./common";

export type UpdateData = Record<"hash" | "message" | "author", string>;

export interface Updater {
    getRepo(): Promise<string>;
    listUpdates(): Promise<UpdateData[]>;
    fetchUpdate(): Promise<boolean>;
    applyUpdate(): Promise<boolean>;
}

const updater: Updater = IS_UPDATER_DISABLED
    ? {
        getRepo: async () => `https://github.com/${gitRemote}`,
        listUpdates: async () => [],
        fetchUpdate: async () => false,
        applyUpdate: async () => false,
    }
    : require(IS_STANDALONE ? "./http" : "./git").default;

/**
 * The updater downloads and overwrites the running app on disk, so it must only
 * ever be driven by the real Discord renderer.
 */
const guarded = (event: Electron.IpcMainInvokeEvent): void => {
    if (!isTrustedEvent(event)) throw new Error("Untrusted IPC sender.");
};

ipcMain.handle(IpcEvents.UPDATER_GET_REPO, event => {
    guarded(event);
    return serializeErrors(updater.getRepo)();
});
ipcMain.handle(IpcEvents.UPDATER_LIST_UPDATES, event => {
    guarded(event);
    return serializeErrors(updater.listUpdates)();
});
ipcMain.handle(IpcEvents.UPDATER_FETCH_UPDATE, event => {
    guarded(event);
    return serializeErrors(updater.fetchUpdate)();
});
ipcMain.handle(IpcEvents.UPDATER_APPLY_UPDATE, event => {
    guarded(event);
    return serializeErrors(updater.applyUpdate)();
});

export default updater;
