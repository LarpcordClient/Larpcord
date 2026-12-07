/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2023 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { IpcEvents } from "@shared/IpcEvents";
import { ipcMain } from "electron";

import PluginNatives from "~pluginNatives";

import { isTrustedDiscordSender, isTrustedEvent } from "./security";

const PluginIpcMappings = {} as Record<string, Record<string, string>>;
export type PluginIpcMappings = typeof PluginIpcMappings;

/**
 * Per-plugin call budget.
 *
 * Plugin natives reach the filesystem, the network and child processes. A
 * compromised or malicious plugin shares this gate with the renderer, so the
 * gate cannot tell it apart from Discord itself. What it *can* do is bound how
 * much damage can happen in a burst and make bulk abuse visible: a plugin
 * hammering a native thousands of times per minute is either broken or hostile.
 *
 * This is a speed limit, not a permission system. It never blocks normal use
 * (which is a few calls per second at most) and it does not add a timer, so it
 * costs nothing while idle.
 */
const RATE_WINDOW_MS = 10_000;
const RATE_MAX_CALLS = 400;

interface Budget {
    windowStart: number;
    calls: number;
    warned: boolean;
}
const budgets = new Map<string, Budget>();

function takeBudget(plugin: string): boolean {
    const now = Date.now();
    let budget = budgets.get(plugin);

    if (!budget || now - budget.windowStart >= RATE_WINDOW_MS) {
        budget = { windowStart: now, calls: 0, warned: false };
        budgets.set(plugin, budget);
    }

    if (budget.calls >= RATE_MAX_CALLS) {
        if (!budget.warned) {
            budget.warned = true;
            console.error(`[Larpcord] Plugin "${plugin}" exceeded ${RATE_MAX_CALLS} native calls in ${RATE_WINDOW_MS / 1000}s; throttling.`);
        }
        return false;
    }

    budget.calls++;
    return true;
}

for (const [plugin, methods] of Object.entries(PluginNatives)) {
    const entries = Object.entries(methods);
    if (!entries.length) continue;

    const mappings = PluginIpcMappings[plugin] = {};

    for (const [methodName, method] of entries) {
        const key = `VencordPluginNative_${plugin}_${methodName}`;
        ipcMain.handle(key, (event, ...args: unknown[]) => {
            // Plugin native functions expose filesystem, process and network
            // primitives. They must never be reachable from an untrusted frame,
            // and they are reserved for Discord's own origin (not internal
            // helper windows), regardless of any plugin setting.
            if (!isTrustedDiscordSender(event))
                return Promise.reject("This page cannot access plugin functions.");

            if (!takeBudget(plugin))
                return Promise.reject("Too many calls to this plugin function. Slow down.");

            return Reflect.apply(method, undefined, [event, ...args]);
        });
        mappings[methodName] = key;
    }
}

ipcMain.on(IpcEvents.GET_PLUGIN_IPC_METHOD_MAP, e => {
    if (!isTrustedEvent(e, true)) {
        e.returnValue = {};
        return;
    }
    e.returnValue = PluginIpcMappings;
});
