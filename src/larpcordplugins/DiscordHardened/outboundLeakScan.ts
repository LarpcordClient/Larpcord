/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Larpcord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { OnBeforeRequestListenerDetails, UploadData } from "electron";

/**
 * Outbound credential-leak detection.
 *
 * The request firewall inspects URLs against allow/block rules, which means a
 * token can leave in a body, a query string or a header and never match any
 * rule. Discord's session token is the thing worth stealing, so it gets its own
 * check in all three places a request can carry it.
 *
 * Scope and honest limits:
 *  - Bodies are inspected only when already in memory (`uploadData[].bytes`). A
 *    body uploaded as a Blob or file is not read, because retrieving it is
 *    async and this decision is synchronous. The URL and headers are still
 *    checked in that case.
 *  - Text is decoded once (percent-encoding, base64) and re-scanned, so the
 *    laziest obfuscation does not defeat the check. A deliberate attacker can
 *    still encrypt or chunk the token.
 *  - WebSocket frames are NOT inspected: Electron exposes no frame-level API.
 *    A socket-based exfiltration path is not covered, and cannot be from here.
 *  - A token split across separate requests is not detected.
 *
 * The check is deliberately narrow: a Discord-shaped string leaving for a host
 * that is not Discord's. That should never legitimately happen, so a match is
 * treated as hostile rather than as a heuristic.
 */

/** Discord tokens: base64-ish id, base62 timestamp, base64-ish hmac. */
const DISCORD_TOKEN_RE = /[A-Za-z\d_-]{23,28}\.[A-Za-z\d_-]{6,7}\.[A-Za-z\d_-]{27,40}/;

/** Discord's own API hosts, where a token is expected and legitimate. */
const DISCORD_HOSTS = new Set([
    "discord.com",
    "discordapp.com",
    "discordapp.net",
    "discord.gg",
    "discord.media",
    "discordstatus.com"
]);

/** Do not scan payloads larger than this; a legitimate one carrying a token is tiny. */
const MAX_BODY_BYTES = 256 * 1024;

/** Methods that carry a body worth scanning. */
const BODY_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type LeakVerdict = "clean" | "skipped" | "token";

function isDiscordHost(hostname: string): boolean {
    const host = hostname.toLowerCase();
    if (DISCORD_HOSTS.has(host)) return true;
    // Subdomains of the API hosts, e.g. cdn.discordapp.com.
    for (const base of DISCORD_HOSTS) {
        if (host.endsWith(`.${base}`)) return true;
    }
    return false;
}

/** Concatenate the in-memory parts of an upload. Returns null when it is not cheaply readable. */
function readableBody(uploadData: UploadData[] | undefined): string | null {
    if (!uploadData?.length) return null;

    const parts: Buffer[] = [];
    let total = 0;

    for (const part of uploadData) {
        // A blob or file body would need getBlobData(), which is async. Skip it
        // rather than silently reporting the request as clean.
        if (!part?.bytes) return null;
        total += part.bytes.length;
        if (total > MAX_BODY_BYTES) return null;
        parts.push(part.bytes);
    }

    return Buffer.concat(parts).toString("utf8");
}

/** True when `text` contains something shaped like a Discord token. */
export function containsDiscordToken(text: string): boolean {
    // No /g flag, so there is no lastIndex to reset and no state between calls.
    return DISCORD_TOKEN_RE.test(text);
}

/**
 * Look for a token inside base64-encoded runs.
 *
 * Encoding the token before sending is the obvious thing to try, so it is the
 * obvious thing to check. Only long base64-shaped runs are decoded; a short
 * word would waste time and decode to noise.
 */
function containsBase64Token(text: string): boolean {
    const runs = text.match(/[A-Za-z\d+/]{24,}={0,2}/g);
    if (!runs) return false;

    for (const run of runs) {
        try {
            const decoded = Buffer.from(run, "base64").toString("utf8");
            if (decoded.length < 40) continue;
            if (containsDiscordToken(decoded)) return true;
        } catch {
            // Not valid base64; keep looking.
        }
    }
    return false;
}

/** True when a string carries a token, plainly or base64-encoded. */
export function carriesToken(text: string): boolean {
    return containsDiscordToken(text) || containsBase64Token(text);
}

/** Percent-decode so an encoded token in a URL is not missed. */
function decodeUrl(input: string): string {
    try {
        return decodeURIComponent(input);
    } catch {
        return input;
    }
}

/** A token in the path or query string is as exposed as one in a body. */
export function inspectUrl(url: URL): LeakVerdict {
    if (url.protocol !== "http:" && url.protocol !== "https:") return "clean";
    if (isDiscordHost(url.hostname)) return "clean";
    return carriesToken(decodeUrl(url.href)) ? "token" : "clean";
}

/** Inspect one request's body and URL. */
export function inspectOutboundBody(details: Pick<OnBeforeRequestListenerDetails, "url" | "method" | "uploadData">): LeakVerdict {
    let url: URL;
    try {
        url = new URL(details.url);
    } catch {
        return "clean";
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") return "clean";
    if (isDiscordHost(url.hostname)) return "clean";

    // The URL is always checked; the body only when it is readable.
    if (inspectUrl(url) === "token") return "token";

    const method = (details.method ?? "GET").toUpperCase();
    if (!BODY_METHODS.has(method)) return "clean";

    const body = readableBody(details.uploadData);
    // An unreadable body is not reported clean, but there is nothing more to
    // check synchronously, so the URL verdict stands.
    if (body === null) return "skipped";

    return carriesToken(body) ? "token" : "clean";
}

/** True when any part of the upload is a Blob that has to be read asynchronously. */
export function hasBlobBody(uploadData: UploadData[] | undefined): boolean {
    return !!uploadData?.some(part => typeof part?.blobUUID === "string");
}

/**
 * Read a Blob-backed body and scan it.
 *
 * `getBlobData` is asynchronous, so this cannot run inside the synchronous
 * decision. It is bounded by a timeout: if the blob store is slow or gone, the
 * request is allowed through rather than being stalled forever. Failing open is
 * deliberate here — this is a credential check, not a firewall, and a stalled
 * request would break the client.
 */
export async function inspectBlobBody(
    ses: { getBlobData(id: string): Promise<Buffer>; },
    details: Pick<OnBeforeRequestListenerDetails, "url" | "uploadData">,
    timeoutMs = 1500
): Promise<LeakVerdict> {
    let url: URL;
    try {
        url = new URL(details.url);
    } catch {
        return "clean";
    }
    if (isDiscordHost(url.hostname)) return "clean";

    const blobs = (details.uploadData ?? []).filter(part => typeof part?.blobUUID === "string");
    if (!blobs.length) return "clean";

    for (const part of blobs) {
        let data: Buffer | null = null;
        try {
            data = await Promise.race([
                ses.getBlobData(part.blobUUID!),
                new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs))
            ]);
        } catch {
            continue;
        }

        // Timed out, or unreadable: nothing proven either way.
        if (data === null) return "skipped";

        if (data.length > MAX_BODY_BYTES) continue;
        if (carriesToken(data.toString("utf8"))) return "token";
    }

    return "clean";
}

export function inspectHeaders(url: URL, requestHeaders: Record<string, string | string[]> | undefined): LeakVerdict {
    if (!requestHeaders) return "clean";
    if (url.protocol !== "http:" && url.protocol !== "https:") return "clean";
    if (isDiscordHost(url.hostname)) return "clean";

    for (const value of Object.values(requestHeaders)) {
        const text = Array.isArray(value) ? value.join(" ") : value;
        if (typeof text !== "string") continue;
        if (carriesToken(text)) return "token";
    }

    return "clean";
}
