/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Larpcord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { OnBeforeRequestListenerDetails, UploadData } from "electron";

/**
 * Outbound credential-leak detection.
 *
 * The request firewall inspects URLs, which means a token can leave in a POST
 * body and never match any rule. Discord's session token is the thing worth
 * stealing, so it gets its own check: if a request body going to a non-Discord
 * host contains something that looks like a Discord token, the request is
 * refused before it leaves the machine.
 *
 * Scope and honest limits:
 *  - Only bodies already in memory are inspected (`uploadData[].bytes`). A body
 *    uploaded as a Blob or file is not read here, because fetching it is async
 *    and the decision must be synchronous.
 *  - WebSocket frames are not inspected at all: this hook only sees the
 *    handshake. A socket-based exfiltration path is not covered by this.
 *  - Bodies above `MAX_BODY_BYTES` are skipped rather than truncated, so a
 *    token split across a huge body is not detected.
 *
 * The check is deliberately narrow: a Discord-shaped string, in a request body,
 * leaving for a host that is not Discord's. That should never legitimately
 * happen, so a match is treated as hostile rather than as a heuristic.
 */

/** Discord user/bot tokens: base64-ish id, base62 timestamp, base64-ish hmac. */
const DISCORD_TOKEN_RE = /[A-Za-z\d_-]{23,28}\.[A-Za-z\d_-]{6,7}\.[A-Za-z\d_-]{27,40}/g;

/** Discord's own API hosts, where a token in a body is expected and legitimate. */
const DISCORD_HOSTS = new Set([
    "discord.com",
    "discordapp.com",
    "discordapp.net",
    "discord.gg",
    "discord.media",
    "discordstatus.com"
]);

/** Do not scan bodies larger than this; a legitimate body carrying a token is tiny. */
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
    // Reset lastIndex: the regex is global and shared.
    DISCORD_TOKEN_RE.lastIndex = 0;
    const found = DISCORD_TOKEN_RE.test(text);
    DISCORD_TOKEN_RE.lastIndex = 0;
    return found;
}

/**
 * Inspect one request. Returns "token" when the body looks like it is carrying
 * a Discord credential to a third party.
 */
export function inspectOutboundBody(details: Pick<OnBeforeRequestListenerDetails, "url" | "method" | "uploadData">): LeakVerdict {
    const method = (details.method ?? "GET").toUpperCase();
    if (!BODY_METHODS.has(method)) return "clean";

    let url: URL;
    try {
        url = new URL(details.url);
    } catch {
        return "clean";
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") return "clean";
    if (isDiscordHost(url.hostname)) return "clean";

    const body = readableBody(details.uploadData);
    if (body === null) return "skipped";

    return containsDiscordToken(body) ? "token" : "clean";
}
