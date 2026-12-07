/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Larpcord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { isTrustedSender } from "@illegalcordplugins/DiscordHardened/nativeSecurity";
import type { IpcMainInvokeEvent, WebContents } from "electron";

/**
 * Internal BrowserWindows that are not served from Discord's origin. Trust is
 * pinned to the exact URL the window is expected to stay on, so a navigation or
 * injected frame elsewhere in that window is NOT trusted. Keyed by WebContents
 * object so a recycled numeric id can never inherit trust.
 */
const trustedWebContents = new WeakMap<WebContents, string>();

export function trustWebContents(contents: WebContents, expectedUrl: string): void {
    if (!contents || contents.isDestroyed()) return;
    trustedWebContents.set(contents, expectedUrl);
}

type IpcEventLike = Pick<IpcMainInvokeEvent, "sender" | "senderFrame">;

function frameIsInitial(contents: WebContents, frame: IpcEventLike["senderFrame"]): boolean {
    if (frame === null || frame !== contents.mainFrame) return false;
    const { url } = frame;
    return url === "" || url === "about:blank";
}

/** Discord's own renderer only (the strongest trust level). */
export function isTrustedDiscordSender(event: IpcEventLike | undefined | null): boolean {
    return !!event?.sender && !event.sender.isDestroyed() && isTrustedSender(event);
}

/**
 * True when an IPC message originates from a trusted renderer: the Discord main
 * frame on an official origin, or a registered internal window whose main frame
 * is still on its pinned URL.
 *
 * `allowInitial` additionally accepts the main frame while it is still on its
 * initial (pre-navigation) URL. Preload scripts issue a few synchronous calls
 * before Discord has navigated; those are only ever the main frame of a window
 * we created, so this cannot be reached by a cross-origin child frame.
 */
export function isTrustedEvent(event: IpcEventLike | undefined | null, allowInitial = false): boolean {
    if (!event?.sender || event.sender.isDestroyed()) return false;
    if (event.senderFrame === null) return false;
    if (event.senderFrame !== event.sender.mainFrame) return false;

    const expectedUrl = trustedWebContents.get(event.sender);
    if (expectedUrl !== undefined && event.senderFrame.url === expectedUrl) return true;

    if (isTrustedSender(event)) return true;

    return allowInitial && frameIsInitial(event.sender, event.senderFrame);
}

export function assertTrusted(event: IpcEventLike | undefined | null, allowInitial = false): void {
    if (!isTrustedEvent(event, allowInitial)) throw new Error("Untrusted IPC sender.");
}

/* -------------------------------------------------------------------------- */
/*  Primitive argument validation                                             */
/* -------------------------------------------------------------------------- */

export function isString(value: unknown, maxLength = 100_000): value is string {
    return typeof value === "string" && value.length <= maxLength;
}

export function isBoolean(value: unknown): value is boolean {
    return typeof value === "boolean";
}

export function isSafeInt(value: unknown, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
    return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

/** Rejects strings containing control characters; trims and length-caps. */
export function isCleanString(value: unknown, maxLength = 100_000): value is string {
    return typeof value === "string" && value.length <= maxLength && !/[\u0000-\u001f\u007f]/.test(value);
}

/* -------------------------------------------------------------------------- */
/*  Path and host validation                                                  */
/* -------------------------------------------------------------------------- */

import { isAbsolute, relative, resolve } from "path";

/**
 * True when `child` resolves to `root` itself or lives underneath it. Uses
 * `path.relative` so `..` traversal and absolute escapes are both rejected.
 */
export function isInsideRoot(root: string, child: string): boolean {
    if (!isAbsolute(root) || !isAbsolute(child)) return false;
    const rel = relative(resolve(root), resolve(child));
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

const DISCORD_HOST_RE = /^(?:ptb\.|canary\.)?discord(?:app)?\.com$/i;

export function isDiscordHost(hostname: string): boolean {
    return DISCORD_HOST_RE.test(hostname);
}
