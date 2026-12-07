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

import "./checkNodeVersion.js";

import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { Readable } from "stream";
import { fileURLToPath } from "url";

const BASE_URL = "https://github.com/Equicord/Equilotl/releases/latest/download/";

const BASE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILE_DIR = join(BASE_DIR, "dist", "Installer");
// A maintainer may drop pre-built, already-verified installers here to avoid any
// network fetch. Contents are still hash-checked before execution.
const BUNDLED_DIR = join(BASE_DIR, "installer");
const HASHES_FILE = join(BASE_DIR, "scripts", "installer-hashes.json");

function byArch(files) {
    return files[process.arch] ?? files.default;
}

function getFilename() {
    switch (process.platform) {
        case "win32":
            return byArch({
                arm64: "EquilotlCli-arm64.exe",
                default: "EquilotlCli.exe"
            });
        case "darwin":
            return byArch({
                x64: "EquilotlCli-x64",
                arm64: "EquilotlCli-arm64",
                default: "EquilotlCli-universal"
            });
        case "linux":
            return byArch({
                arm64: "EquilotlCli-linux-arm64",
                default: "EquilotlCli-linux"
            });
        default:
            throw new Error("Unsupported platform: " + process.platform);
    }
}

function sha256(buffer) {
    return createHash("sha256").update(buffer).digest("hex");
}

let manifestCache;
function loadManifest() {
    if (manifestCache) return manifestCache;
    const parsed = JSON.parse(readFileSync(HASHES_FILE, "utf-8"));
    if (!parsed || typeof parsed.assets !== "object" || parsed.assets === null)
        throw new Error("Installer hash manifest is malformed.");
    manifestCache = parsed.assets;
    return manifestCache;
}

function expectedHash(filename) {
    const assets = loadManifest();
    const hash = assets[filename];
    if (typeof hash !== "string" || !/^[a-f0-9]{64}$/i.test(hash)) {
        throw new Error(
            `No pinned SHA-256 for "${filename}". Refusing to run an unverified installer.\n` +
            "If a new upstream release is intended, review it and run: node scripts/updateInstallerHashes.mjs"
        );
    }
    return hash.toLowerCase();
}

function verifyFile(filePath, filename) {
    const expected = expectedHash(filename);
    const actual = sha256(readFileSync(filePath));
    if (actual !== expected) {
        throw new Error(
            `Installer integrity check failed for ${filename}.\n  expected ${expected}\n  actual   ${actual}\n` +
            "The file was not run. Delete it and retry, or investigate a possible tamper/CDN change."
        );
    }
}

async function downloadVerified(filename) {
    mkdirSync(FILE_DIR, { recursive: true });
    const outputFile = join(FILE_DIR, filename);
    const tmpFile = `${outputFile}.part-${process.pid}`;
    rmSync(tmpFile, { force: true });

    console.log("Downloading " + filename);

    const res = await fetch(BASE_URL + filename, {
        headers: { "User-Agent": "Larpcord (https://github.com/LarpcordClient/Larpcord)" }
    });
    if (!res.ok)
        throw new Error(`Failed to download installer: ${res.status} ${res.statusText}`);

    const chunks = [];
    let size = 0;
    const MAX_BYTES = 256 * 1024 * 1024;
    for await (const chunk of Readable.fromWeb(res.body)) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new Error("Installer download is unexpectedly large.");
        chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks, size);

    const expected = expectedHash(filename);
    const actual = sha256(buffer);
    if (actual !== expected) {
        throw new Error(
            `Downloaded installer failed integrity check for ${filename}.\n  expected ${expected}\n  actual   ${actual}\n` +
            "The download was discarded and not executed."
        );
    }

    writeFileSync(tmpFile, buffer, { mode: 0o755 });
    renameSync(tmpFile, outputFile);
    chmodSync(outputFile, 0o755);
    console.log("Download verified (" + actual.slice(0, 16) + "...).");
    return outputFile;
}

async function ensureBinary() {
    const filename = getFilename();

    const candidates = [
        join(BUNDLED_DIR, filename),
        join(FILE_DIR, filename)
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate)) {
            verifyFile(candidate, filename);
            console.log("Using verified installer " + resolve(candidate));
            return candidate;
        }
    }

    return downloadVerified(filename);
}

const installerBin = await ensureBinary();

console.log("Now running Installer...");

const argStart = process.argv.indexOf("--");
const args = argStart === -1 ? [] : process.argv.slice(argStart + 1);

try {
    execFileSync(installerBin, args, {
        stdio: "inherit",
        env: {
            ...process.env,
            EQUICORD_USER_DATA_DIR: BASE_DIR,
            EQUICORD_DIRECTORY: join(BASE_DIR, "dist/desktop"),
            EQUICORD_DEV_INSTALL: "1"
        }
    });
} catch {
    console.error("Something went wrong. Please check the logs above.");
}
