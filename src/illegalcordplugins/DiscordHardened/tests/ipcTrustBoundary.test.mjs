/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { compileFunction } from "node:vm";

import { transform } from "esbuild";

async function loadSecurity() {
    const source = await readFile(new URL("../../../../src/main/security.ts", import.meta.url), "utf8");
    const { code } = await transform(source, { loader: "ts", format: "cjs" });
    const module = { exports: {} };

    const isTrustedSender = event => {
        const url = event?.senderFrame?.url ?? "";
        return event?.senderFrame === event?.sender?.mainFrame
            && /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\//.test(url);
    };

    const requireShim = name => {
        if (name === "@illegalcordplugins/DiscordHardened/nativeSecurity") return { isTrustedSender };
        if (name === "path" || name === "node:path") return path;
        throw new Error(`Unexpected import: ${name}`);
    };

    compileFunction(code, ["require", "module", "exports"])(requireShim, module, module.exports);
    return module.exports;
}

function makeSender(url, { destroyed = false } = {}) {
    const mainFrame = { url };
    const sender = {
        id: 1,
        isDestroyed: () => destroyed,
        mainFrame,
        once: () => { }
    };
    return { sender, senderFrame: mainFrame };
}

test("trusts the Discord main frame", async () => {
    const { isTrustedEvent } = await loadSecurity();
    assert.equal(isTrustedEvent(makeSender("https://discord.com/channels/@me")), true);
    assert.equal(isTrustedEvent(makeSender("https://canary.discord.com/app")), true);
});

test("rejects a child frame on a Discord origin", async () => {
    const { isTrustedEvent } = await loadSecurity();
    const evt = makeSender("https://discord.com/channels/@me");
    evt.senderFrame = { url: "https://discord.com/embed" }; // not the main frame
    assert.equal(isTrustedEvent(evt), false);
});

test("rejects look-alike and non-Discord origins", async () => {
    const { isTrustedEvent } = await loadSecurity();
    for (const url of [
        "https://discord.com.evil.test/",
        "https://evil.test/",
        "http://discord.com/", // wrong scheme
        "https://user:pass@discord.com/", // userinfo
        "file:///etc/passwd"
    ]) assert.equal(isTrustedEvent(makeSender(url)), false, url);
});

test("rejects a destroyed sender and a missing frame", async () => {
    const { isTrustedEvent } = await loadSecurity();
    assert.equal(isTrustedEvent(makeSender("https://discord.com/", { destroyed: true })), false);
    assert.equal(isTrustedEvent({ sender: { id: 2, isDestroyed: () => false, mainFrame: null }, senderFrame: null }), false);
    assert.equal(isTrustedEvent(null), false);
});

test("allowInitial only accepts the pre-navigation main frame", async () => {
    const { isTrustedEvent } = await loadSecurity();
    // Initial blank frame of a window we made: accepted only with allowInitial.
    const blank = makeSender("about:blank");
    assert.equal(isTrustedEvent(blank), false);
    assert.equal(isTrustedEvent(blank, true), true);

    // But a real https origin that is not Discord is never accepted, even initial.
    assert.equal(isTrustedEvent(makeSender("https://evil.test/"), true), false);

    // A child frame is never accepted, even initial.
    const child = makeSender("about:blank");
    child.senderFrame = { url: "about:blank" };
    assert.equal(isTrustedEvent(child, true), false);
});

test("path containment rejects traversal and escapes", async () => {
    const { isInsideRoot } = await loadSecurity();
    assert.equal(isInsideRoot("/data/themes", "/data/themes/a.css"), true);
    assert.equal(isInsideRoot("/data/themes", "/data/themes/../secret"), false);
    assert.equal(isInsideRoot("/data/themes", "/etc/passwd"), false);
    assert.equal(isInsideRoot("/data/themes", "/data/themes-evil/x"), false);
});

test("primitive validators reject hostile shapes", async () => {
    const { isString, isSafeInt, isCleanString, oneOf } = await loadSecurity();
    assert.equal(isString("ok", 10), true);
    assert.equal(isString("x".repeat(11), 10), false);
    assert.equal(isString(5), false);
    assert.equal(isSafeInt(3, 0, 5), true);
    assert.equal(isSafeInt(6, 0, 5), false);
    assert.equal(isSafeInt(3.5), false);
    assert.equal(isCleanString("a\nb"), false);
    assert.equal(isCleanString("abc"), true);
    assert.equal(oneOf("a", ["a", "b"]), true);
    assert.equal(oneOf("c", ["a", "b"]), false);
});
