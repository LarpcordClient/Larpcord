/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2022 Vendicated and contributors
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

import { VENCORD_USER_AGENT } from "@shared/vencordUserAgent";
import { lookup } from "dns";
import { IncomingMessage, request as httpRequest } from "http";
import { request as httpsRequest } from "https";
import { BlockList, isIP, LookupFunction } from "net";
import { createWriteStream } from "original-fs";
import { Readable } from "stream";
import { finished } from "stream/promises";

type Url = string | URL;

const MAX_REDIRECTS = 5;
const IDLE_TIMEOUT_MS = 30_000;

// Native fetches run outside the renderer's CSP, so they must not become a way
// into this PC or the local network (SSRF protection).
const PRIVATE_ADDRESSES = new BlockList();
for (const [network, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) {
    PRIVATE_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [["::", 96], ["::ffff:0:0:0", 96], ["64:ff9b:1::", 48], ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001::", 32], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const) {
    PRIVATE_ADDRESSES.addSubnet(network, prefix, "ipv6");
}

export const DISCORD_CDN_HOSTS = ["cdn.discordapp.com", "media.discordapp.net"];

/** For natives that only ever read a few known hosts. */
export function parseAllowedUrl(url: string, hosts: readonly string[]) {
    const parsed = URL.parse(url);
    if (parsed?.protocol !== "https:" || !hosts.includes(parsed.hostname)) throw new Error("Disallowed URL");
    return parsed;
}

const isPrivateAddress = (address: string) => PRIVATE_ADDRESSES.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

const publicLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return callback(err, "");
        if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) return callback(new Error("Disallowed URL"), "");

        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
    });
};

interface PublicRequest {
    signal?: AbortSignal;
    method?: string;
    headers?: Record<string, string>;
    body?: Uint8Array;
}

function requestPublicUrl(url: URL, { method = "GET", signal, headers, body }: PublicRequest) {
    return new Promise<IncomingMessage>((resolve, reject) => {
        const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
            method,
            lookup: publicLookup,
            signal,
            timeout: IDLE_TIMEOUT_MS,
            headers: { "User-Agent": VENCORD_USER_AGENT, "Accept-Encoding": "identity", ...headers }
        }, resolve);

        request.on("timeout", () => request.destroy(new Error(`${url.hostname} timed out`)));
        request.on("error", reject);
        request.end(body);
    });
}

/** For URLs that came from the renderer. Redirects are followed by hand so each hop gets the same check. */
export async function fetchPublicUrl(url: string, options: PublicRequest = {}) {
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
        const parsed = new URL(url);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Disallowed URL");

        const host = parsed.hostname.replace(/^\[|\]$/g, "");
        if (isIP(host) && isPrivateAddress(host)) throw new Error("Disallowed URL");

        const response = await requestPublicUrl(parsed, options);
        const status = response.statusCode!;
        const { location } = response.headers;

        if (status < 300 || status >= 400 || !location) {
            const headers = new Headers();
            for (let i = 0; i < response.rawHeaders.length; i += 2) headers.append(response.rawHeaders[i], response.rawHeaders[i + 1]);

            const hasBody = ![204, 205, 304].includes(status);
            const result = new Response(hasBody ? Readable.toWeb(response) as unknown as BodyInit : null, { status, headers });
            return Object.defineProperty(result, "url", { value: url });
        }

        response.resume();

        const next = new URL(location, url);
        if (parsed.protocol === "https:" && next.protocol !== "https:") throw new Error("Disallowed URL");
        if (next.hostname !== parsed.hostname) {
            const { method = "GET", signal } = options;
            if (options.body || (method !== "GET" && method !== "HEAD")) throw new Error("Disallowed URL");
            options = { method, signal };
        }
        url = next.href;
    }

    throw new Error("Too many redirects");
}

/** Reads a response without trusting Content-Length. Null when it's over the limit. */
export async function readBody(response: Response, maxBytes: number) {
    if (!response.body) return new Uint8Array(0);

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel();
            return null;
        }
        chunks.push(value);
    }

    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
    }

    return body;
}

export async function checkedFetch(url: Url, options?: RequestInit) {
    try {
        var res = await fetch(url, options);
    } catch (err) {
        if (err instanceof Error && err.cause) {
            err = err.cause;
        }

        throw new Error(`${options?.method ?? "GET"} ${url} failed: ${err}`);
    }

    if (res.ok) {
        return res;
    }

    let message = `${options?.method ?? "GET"} ${url}: ${res.status} ${res.statusText}`;
    try {
        const reason = await res.text();
        message += `\n${reason}`;
    } catch { }

    throw new Error(message);
}

export async function fetchJson<T = any>(url: Url, options?: RequestInit) {
    const res = await checkedFetch(url, options);
    return res.json() as Promise<T>;
}

/** Refuse a download larger than this unless the caller asks for another cap. */
const DEFAULT_MAX_BYTES = 100 * 1024 * 1024;

/**
 * Read a response body into memory, refusing anything over `maxBytes`.
 *
 * Without a cap a hostile or misconfigured endpoint can make the main process
 * allocate until it is killed. Streaming the body lets us stop as soon as the
 * limit is crossed rather than after the whole thing is already in memory.
 */
export async function fetchBuffer(url: Url, options?: RequestInit, maxBytes = DEFAULT_MAX_BYTES) {
    const res = await checkedFetch(url, options);

    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) {
        throw new Error(`Download ${url}: declared size ${declared} exceeds limit ${maxBytes}`);
    }
    if (!res.body) {
        return Buffer.alloc(0);
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                throw new Error(`Download ${url}: exceeded limit ${maxBytes} bytes`);
            }
            chunks.push(value);
        }
    } finally {
        reader.cancel().catch(() => { });
    }

    const out = Buffer.allocUnsafe(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return out;
}

export async function downloadToFile(url: Url, path: string, options?: RequestInit) {
    const res = await checkedFetch(url, options);
    if (!res.body) {
        throw new Error(`Download ${url}: response body is empty`);
    }

    // @ts-expect-error weird type conflict
    const body = Readable.fromWeb(res.body);
    await finished(body.pipe(createWriteStream(path)));
}
