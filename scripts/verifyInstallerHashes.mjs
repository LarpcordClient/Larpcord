/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HASHES_FILE = join(ROOT, "scripts", "installer-hashes.json");
const BUNDLED_DIR = join(ROOT, "installer");

const sha256 = buffer => createHash("sha256").update(buffer).digest("hex");

const manifest = JSON.parse(readFileSync(HASHES_FILE, "utf-8"));
if (!manifest || typeof manifest.assets !== "object" || manifest.assets === null) {
    console.error("FAIL: installer-hashes.json has no assets object.");
    process.exit(1);
}

let failed = false;
for (const [name, hash] of Object.entries(manifest.assets)) {
    if (typeof hash !== "string" || !/^[a-f0-9]{64}$/i.test(hash)) {
        console.error(`FAIL: ${name} has a malformed digest.`);
        failed = true;
    }
}

if (existsSync(BUNDLED_DIR)) {
    for (const [name, hash] of Object.entries(manifest.assets)) {
        const file = join(BUNDLED_DIR, name);
        if (!existsSync(file)) continue;
        const actual = sha256(readFileSync(file));
        if (actual !== hash.toLowerCase()) {
            console.error(`FAIL: bundled ${name} does not match the pinned digest.\n  expected ${hash}\n  actual   ${actual}`);
            failed = true;
        } else {
            console.log(`OK: bundled ${name} matches.`);
        }
    }
}

if (failed) process.exit(1);
console.log(`Manifest OK (${Object.keys(manifest.assets).length} entries, release ${manifest.release}).`);
