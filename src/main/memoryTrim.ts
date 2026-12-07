/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { app, type BrowserWindow } from "electron";

/**
 * Idle memory trimming.
 *
 * Discord is usually left running in the background for hours. Chromium keeps
 * decoded images, Blink caches and unreachable JS objects alive until something
 * asks it not to. When the window has been out of sight for a while, we ask
 * Chromium to treat memory as scarce: it drops those caches and runs a full V8
 * garbage collection. Nothing visible changes, and the memory returns to the OS
 * until the window is shown again.
 *
 * Two rules keep this from ever being felt:
 *  - never trim while the page is making sound (voice calls, streams), because a
 *    collection pause there would drop audio frames
 *  - never trim while the window is focused or recently interacted with, so a
 *    click never waits on a garbage collection
 */

/** Prune Chromium's HTTP cache past this size; it regrows on its own. */
const CACHE_LIMIT_BYTES = 50 * 1024 * 1024;
/** How long the window must be out of sight before the first trim. */
const FIRST_TRIM_DELAY = 60_000;
/** Re-check interval once trimmed. */
const REPEAT_TRIM_DELAY = 5 * 60_000;
/** Unfocused but still visible: light pass only, after this long. */
const UNFOCUSED_TRIM_DELAY = 60_000;
/** Recent input means the person is still there. */
const INPUT_QUIET_MS = 15_000;
/** Let the collections settle before measuring what was freed. */
const SETTLE_MS = 2_000;

export interface MemoryStats {
    usedMb: number;
    freedMb: number;
    trims: number;
}

let freedKilobytes = 0;
let trims = 0;

function usedKilobytes(): number {
    try {
        return app.getAppMetrics().reduce((total, { memory }) => total + memory.workingSetSize, 0);
    } catch {
        return 0;
    }
}

const toMegabytes = (kb: number) => Math.round(kb / 1024);

/**
 * Attach to the renderer's DevTools protocol and ask Chromium to release memory.
 *
 * `light` skips the full V8 collection. It is used when the window is merely
 * unfocused, so a stream or call playing elsewhere does not take a GC pause.
 *
 * Everything here is best effort: if DevTools is already owned by something
 * else (the user has the inspector open), we quietly do nothing rather than
 * fight over the session.
 */
async function trim(win: BrowserWindow, light: boolean): Promise<void> {
    if (win.isDestroyed()) return;

    const dbg = win.webContents.debugger;
    const wasAttached = dbg.isAttached();

    try {
        if (!wasAttached) dbg.attach("1.3");
        await dbg.sendCommand(
            "Memory.simulatePressureNotification",
            { level: light ? "moderate" : "critical" }
        );
        if (!light) await dbg.sendCommand("HeapProfiler.collectGarbage");
    } catch {
        // Someone else owns the debugger, or the target went away mid-call.
    } finally {
        if (!wasAttached && dbg.isAttached()) {
            try { dbg.detach(); } catch { /* already gone */ }
        }
    }
}

/** The HTTP cache regrows by itself, so only prune when it has actually grown. */
async function pruneCache(win: BrowserWindow): Promise<void> {
    if (win.isDestroyed()) return;
    try {
        const { session } = win.webContents;
        if (await session.getCacheSize() > CACHE_LIMIT_BYTES) await session.clearCache();
    } catch {
        // Best effort, like the trim itself.
    }
}

/**
 * Run one trim and report how much memory it gave back.
 * `light` does not run a full heap collection.
 */
export async function trimAndMeasure(win: BrowserWindow, light = false): Promise<number> {
    if (win.isDestroyed() || win.webContents.isCurrentlyAudible()) return 0;

    const before = usedKilobytes();

    try {
        await trim(win, light);
        await pruneCache(win);
        await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
    } catch {
        return 0;
    }

    if (win.isDestroyed()) return 0;

    const freed = Math.max(0, before - usedKilobytes());
    freedKilobytes += freed;
    trims++;

    return toMegabytes(freed);
}

export function getMemoryStats(): MemoryStats {
    let used = 0;
    try {
        used = usedKilobytes();
    } catch {
        // The app may be shutting down while a settings page still polls.
    }
    return { usedMb: toMegabytes(used), freedMb: toMegabytes(freedKilobytes), trims };
}

/**
 * Start trimming `win` whenever it is out of sight or long unfocused.
 * Returns a disposer that removes every timer and listener it added.
 */
export function initMemoryTrim(win: BrowserWindow): () => void {
    let lastInput = Date.now();
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
    let unfocusedTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;

    const canTrim = () => !disposed && !win.isDestroyed() && !win.webContents.isCurrentlyAudible();
    const isOutOfSight = () => !win.isDestroyed() && (!win.isVisible() || win.isMinimized());
    const recentlyUsed = () => Date.now() - lastInput < INPUT_QUIET_MS;

    const clearHidden = () => {
        if (hiddenTimer !== undefined) {
            clearTimeout(hiddenTimer);
            hiddenTimer = undefined;
        }
    };

    const clearUnfocused = () => {
        if (unfocusedTimer !== undefined) {
            clearTimeout(unfocusedTimer);
            unfocusedTimer = undefined;
        }
    };

    /** Repeated full trims while the window stays hidden. */
    const scheduleHiddenTrim = (delay: number) => {
        clearHidden();
        hiddenTimer = setTimeout(async () => {
            if (!canTrim() || !isOutOfSight()) return;

            try { await trimAndMeasure(win); } catch { /* best effort */ }

            // Keep going while it stays hidden, but stop the moment it comes back.
            if (isOutOfSight()) scheduleHiddenTrim(REPEAT_TRIM_DELAY);
        }, delay);
    };

    /** One light pass for a visible but unfocused window. */
    const scheduleUnfocusedTrim = () => {
        clearUnfocused();
        if (!canTrim() || win.isFocused()) return;

        unfocusedTimer = setTimeout(async () => {
            if (!canTrim() || win.isFocused()) return;
            // Recent input means they are still there even if focus went elsewhere.
            if (recentlyUsed()) return scheduleUnfocusedTrim();

            try { await trimAndMeasure(win, true); } catch { /* best effort */ }
        }, UNFOCUSED_TRIM_DELAY);
    };

    const onHidden = () => {
        clearUnfocused();
        scheduleHiddenTrim(FIRST_TRIM_DELAY);
    };

    const onShown = () => {
        clearHidden();
        clearUnfocused();
    };

    const onBlur = () => scheduleUnfocusedTrim();
    const onFocus = () => clearUnfocused();

    const onInput = () => {
        lastInput = Date.now();
        // An input cancels any pending unfocused trim and restarts the quiet period.
        if (unfocusedTimer !== undefined) scheduleUnfocusedTrim();
    };

    if (!win.isDestroyed()) {
        win.webContents.on("input-event", onInput);
        win.on("hide", onHidden);
        win.on("minimize", onHidden);
        win.on("show", onShown);
        win.on("restore", onShown);
        win.on("blur", onBlur);
        win.on("focus", onFocus);
    }

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        clearHidden();
        clearUnfocused();

        if (!win.isDestroyed()) {
            win.webContents.off("input-event", onInput);
            win.off("hide", onHidden);
            win.off("minimize", onHidden);
            win.off("show", onShown);
            win.off("restore", onShown);
            win.off("blur", onBlur);
            win.off("focus", onFocus);
        }
    };

    win.on("closed", dispose);
    return dispose;
}
