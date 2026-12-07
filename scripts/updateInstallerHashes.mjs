/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const REPO = process.argv[2] || "Equicord/Equilotl";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Larpcord-hash-updater" }
});
if (!res.ok) {
    console.error(`Failed to query GitHub: ${res.status} ${res.statusText}`);
    process.exit(1);
}

const release = await res.json();
const assets = {};
for (const asset of release.assets ?? []) {
    const { digest, name } = asset;
    if (typeof digest === "string" && digest.startsWith("sha256:")) {
        if (/^EquilotlCli/.test(name)) assets[name] = digest.slice("sha256:".length);
    }
}

if (!Object.keys(assets).length) {
    console.error("No CLI assets with published digests were found. Nothing written.");
    process.exit(1);
}

const manifest = {
    _comment: "Pinned SHA-256 digests of the Equilotl CLI injector binaries. A downloaded or bundled installer must match one of these before it is executed. Regenerate with scripts/updateInstallerHashes.mjs after reviewing a new upstream release.",
    source: `https://github.com/${REPO}/releases`,
    release: release.tag_name,
    assets
};

console.log(`Release: ${release.tag_name}`);
for (const [name, hash] of Object.entries(assets)) console.log(`  ${name}  ${hash}`);

writeFileSync(join(ROOT, "scripts", "installer-hashes.json"), JSON.stringify(manifest, null, 4) + "\n");
console.log("\nWrote scripts/installer-hashes.json. Review the diff before committing.");
