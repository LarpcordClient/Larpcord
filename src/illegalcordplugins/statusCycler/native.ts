/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { get as httpsGet } from "node:https";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";

import type { IpcMainInvokeEvent } from "electron";

export type InstallSpicetifyResult = { success: true; } | { success: false; error: string; };

const SPICETIFY_SCRIPT_BASE = "https://raw.githubusercontent.com/spicetify/cli/main/";
const MAX_SCRIPT_BYTES = 512 * 1024;
const ALLOWED_SCRIPT_HOST = "raw.githubusercontent.com";

function downloadScript(fileName: string): Promise<Buffer> {
    return new Promise((resolvePromise, reject) => {
        const url = new URL(SPICETIFY_SCRIPT_BASE + fileName);
        if (url.protocol !== "https:" || url.hostname !== ALLOWED_SCRIPT_HOST) {
            reject(new Error("Refusing to download the installer script from an untrusted host."));
            return;
        }

        httpsGet(url, { headers: { "User-Agent": "Larpcord-StatusCycler" } }, res => {
            if (res.statusCode !== 200) {
                res.resume();
                reject(new Error(`Installer script download failed with HTTP ${res.statusCode ?? "unknown"}.`));
                return;
            }

            const chunks: Buffer[] = [];
            let size = 0;
            res.on("data", (chunk: Buffer) => {
                size += chunk.byteLength;
                if (size > MAX_SCRIPT_BYTES) {
                    res.destroy(new Error("Installer script is unexpectedly large."));
                    return;
                }
                chunks.push(chunk);
            });
            res.on("end", () => resolvePromise(Buffer.concat(chunks, size)));
            res.on("error", reject);
        }).on("error", reject);
    });
}

async function stageScript(fileName: string): Promise<string> {
    const dir = join(tmpdir(), "larpcord-spicetify-install");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const scriptPath = join(dir, fileName);
    const data = await downloadScript(fileName);
    writeFileSync(scriptPath, data, { mode: 0o700 });
    chmodSync(scriptPath, 0o700);
    const digest = createHash("sha256").update(data).digest("hex");
    console.info(`[StatusCycler] Downloaded Spicetify installer (sha256 ${digest}) to ${scriptPath}`);
    return scriptPath;
}

function launchTerminal(command: string, args: string[]) {
    return new Promise<boolean>(resolve => {
        let settled = false;

        const finish = (success: boolean) => {
            if (settled) return;
            settled = true;
            resolve(success);
        };

        try {
            const child = spawn(command, args, {
                detached: true,
                stdio: "ignore",
                windowsHide: false
            });

            child.once("error", () => finish(false));
            child.once("spawn", () => {
                child.unref();
                finish(true);
            });
        } catch {
            finish(false);
        }
    });
}

export async function installSpicetify(_event: IpcMainInvokeEvent): Promise<InstallSpicetifyResult> {
    const operatingSystem = platform();
    if (operatingSystem === "win32") {
        let scriptPath: string;
        try {
            scriptPath = await stageScript("install.ps1");
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : "Could not download the Spicetify installer." };
        }

        const success = await launchTerminal("powershell.exe", [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            scriptPath
        ]);
        return success
            ? { success: true }
            : { success: false, error: "Could not open the Spicetify installer in PowerShell." };
    }

    if (operatingSystem === "darwin") {
        let scriptPath: string;
        try {
            scriptPath = await stageScript("install.sh");
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : "Could not download the Spicetify installer." };
        }

        const success = await launchTerminal("osascript", [
            "-e",
            "tell application \"Terminal\" to activate",
            "-e",
            `tell application "Terminal" to do script "${scriptPath.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`
        ]);
        return success
            ? { success: true }
            : { success: false, error: "Could not open the Spicetify installer in Terminal." };
    }

    if (operatingSystem === "linux") {
        let scriptPath: string;
        try {
            scriptPath = await stageScript("install.sh");
        } catch (error) {
            return { success: false, error: error instanceof Error ? error.message : "Could not download the Spicetify installer." };
        }

        const terminals: Array<{ command: string; args: string[]; }> = [
            { command: "x-terminal-emulator", args: ["-e", "sh", scriptPath] },
            { command: "gnome-terminal", args: ["--", "sh", scriptPath] },
            { command: "konsole", args: ["-e", "sh", scriptPath] },
            { command: "xterm", args: ["-e", "sh", scriptPath] }
        ];

        for (const terminal of terminals) {
            if (await launchTerminal(terminal.command, terminal.args)) return { success: true };
        }

        return { success: false, error: "Could not find a supported terminal to run the Spicetify installer." };
    }

    return { success: false, error: "Spicetify installation is not supported on this operating system." };
}
