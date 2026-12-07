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

import { restrictWebPreferences } from "@larpcordplugins/DiscordHardened/nativeSecurity";
import { onceDefined } from "@shared/onceDefined";
import electron, { app, BrowserWindowConstructorOptions, Menu, nativeImage } from "electron";
import larpcordPng from "file://../../browser/larpcord.png?base64";
import { dirname, join } from "path";

import { initMemoryTrim } from "./memoryTrim";
import { RendererSettings } from "./settings";
import { patchTrayMenu } from "./trayMenu";
import { IS_VANILLA } from "./utils/constants";

console.log("[Larpcord] Starting up...");

/**
 * Chromium process flags that keep memory bounded without turning any feature off.
 *
 * Every value here is deliberately conservative:
 *  - the V8 ceiling is a cap on growth, not a smaller working set, and is set well
 *    above what the client actually uses so it never OOMs under normal load;
 *  - `disable-features` is merged into Discord's own list rather than replacing it;
 *  - nothing here touches the sandbox, the GPU, or media/codec behaviour.
 *
 * Must run before the app's first window exists, which is why it is called from
 * the top of the patcher rather than at renderer startup.
 */
function applyPerformanceFlags() {
    // Merge into any list Discord already set, instead of overwriting it.
    const originalAppendSwitch = app.commandLine.appendSwitch.bind(app.commandLine);
    app.commandLine.appendSwitch = function (name: string, value?: string) {
        if (name === "disable-features") {
            const merged = new Set((value ?? "").split(",").filter(Boolean));
            const existing = app.commandLine.getSwitchValue("disable-features");
            for (const feature of existing.split(",").filter(Boolean)) merged.add(feature);
            value = [...merged].join(",");
        }
        return originalAppendSwitch(name, value);
    };

    // A V8 heap ceiling. Discord does not set one, so the heap is free to grow to
    // a multi-gigabyte default before collecting. This only bounds that growth;
    // it does not shrink the working set or slow the JIT.
    app.commandLine.appendSwitch("js-flags", "--max-old-space-size=1024 --max-semi-space-size=16");

    // Keep the on-disk caches small. Both regrow on demand; this only stops them
    // from occupying hundreds of megabytes on disk and the pages backing them.
    app.commandLine.appendSwitch("disk-cache-size", String(64 * 1024 * 1024));
    app.commandLine.appendSwitch("media-cache-size", String(32 * 1024 * 1024));

    // Chromium keeps a hidden window's timers at full rate unless told otherwise.
    // Without these, a backgrounded Discord can drop its gateway and reload.
    app.commandLine.appendSwitch("disable-renderer-backgrounding");
    app.commandLine.appendSwitch("disable-background-timer-throttling");

    // Drop the back/forward cache and translation feature, which this client never
    // uses and which hold a full page snapshot each.
    app.commandLine.appendSwitch("disable-features", "BackForwardCache,Translate");
}

// Our injector file at app/index.js
const injectorPath = require.main!.filename;

// The original app.asar
const asarPath = join(dirname(injectorPath), "..", "_app.asar");

const discordPkg = require(join(asarPath, "package.json"));
require.main!.filename = join(asarPath, discordPkg.main);
if (IS_VESKTOP || IS_EQUIBOP) require.main!.filename = join(dirname(injectorPath), "..", "..", "package.json");

// @ts-expect-error Untyped method? Dies from cringe
app.setAppPath(asarPath);

if (!IS_VANILLA) {
    const settings = RendererSettings.store;

    patchTrayMenu();

    /*
     * re-apply the patch when discord ships a new host version. skipped
     * on vesktop and equibop because they manage their own updates.
     */
    if (!IS_VESKTOP && !IS_EQUIBOP) {
        try {
            require("./hostUpdateHook").installHostUpdateHook();
        } catch (err) {
            console.error("[Larpcord] Failed to install host update hook", err);
        }
    }

    // Repatch after host updates on Windows and Linux
    if (process.platform === "win32" || process.platform === "linux") {
        require("./persistAfterDiscordUpdates");
    }

    if (process.platform === "win32" && settings.winCtrlQ) {
        const originalBuild = Menu.buildFromTemplate;
        Menu.buildFromTemplate = function (template) {
            if (template[0]?.label === "&File") {
                const { submenu } = template[0];
                if (Array.isArray(submenu)) {
                    submenu.push({
                        label: "Quit (Hidden)",
                        visible: false,
                        acceleratorWorksWhenHidden: true,
                        accelerator: "Control+Q",
                        click: () => app.quit()
                    });
                }
            }
            return originalBuild.call(this, template);
        };
    }

    class BrowserWindow extends electron.BrowserWindow {
        constructor(options: BrowserWindowConstructorOptions) {
            if (!options?.webPreferences?.preload || !options.title) {
                super(options);
                return;
            }

            const { frameless, mainWindowFrameless, nativeTitleBar, disableMinSize, noRoundCorners, transparent, macosVibrancyStyle, windowsMaterial } = settings;

            const original = options.webPreferences.preload;
            const isMainWindow = options.title === "Discord";
            options.webPreferences.preload = join(__dirname, "preload.js");
            options.webPreferences.sandbox = false;
            // Enforce the minimum-privilege webPreferences unconditionally so a
            // window can never accidentally run with node integration, disabled
            // web security, insecure content, or webview tags. This does not
            // touch `sandbox` (Vencord's preload requires it disabled).
            restrictWebPreferences(options.webPreferences);

            if (mainWindowFrameless && isMainWindow) {
                options.frame = false;
            } else if (frameless) {
                options.frame = false;
            } else if (process.platform === "win32" && nativeTitleBar) {
                delete options.frame;
            }

            if (disableMinSize) {
                options.minWidth = 0;
                options.minHeight = 0;
            }

            if (noRoundCorners) {
                options.roundedCorners = false;
            }

            if (transparent) {
                options.transparent = true;
                options.backgroundColor = "#00000000";
            }
            if (process.platform === "darwin" && macosVibrancyStyle) {
                options.vibrancy = macosVibrancyStyle;
                options.backgroundColor = "#00000000";
            }
            if (process.platform === "win32" && windowsMaterial && windowsMaterial !== "none") {
                options.backgroundMaterial = windowsMaterial;
                options.backgroundColor = "#00000000";
            }

            process.env.DISCORD_PRELOAD = original;

            super(options);

            // Only the main window: trimming popouts would fight the user, and
            // the main window is the one that sits hidden in the tray for hours.
            if (isMainWindow) {
                try {
                    initMemoryTrim(this);
                    console.log("[Larpcord] Idle memory trimming enabled for the main window");
                } catch (err) {
                    // Trimming is an optimisation; never let it stop a window.
                    console.error("[Larpcord] Failed to start idle memory trimming", err);
                }
            }

            // Show the Larpcord icon on the main window (taskbar/dock) by default.
            if (isMainWindow && process.platform !== "darwin") {
                try {
                    this.setIcon(nativeImage.createFromBuffer(Buffer.from(larpcordPng, "base64")));
                } catch { /* ignore: the window keeps Discord's default icon */ }
            }

            if (disableMinSize) {
                // Disable the Electron call entirely so that Discord can't dynamically change the size
                this.setMinimumSize = (_width: number, _height: number) => { };
            }
        }
    }
    Object.assign(BrowserWindow, electron.BrowserWindow);
    // esbuild may rename our BrowserWindow, which leads to it being excluded
    // from getFocusedWindow(), so this is necessary
    // https://github.com/discord/electron/blob/13-x-y/lib/browser/api/browser-window.ts#L60-L62
    Object.defineProperty(BrowserWindow, "name", { value: "BrowserWindow", configurable: true });

    // Replace electrons exports with our custom BrowserWindow
    const electronPath = require.resolve("electron");
    delete require.cache[electronPath]!.exports;
    require.cache[electronPath]!.exports = {
        ...electron,
        BrowserWindow
    };

    // Patch appSettings to force enable devtools
    onceDefined(global, "appSettings", s => {
        s.set("DANGEROUS_ENABLE_DEVTOOLS_ONLY_ENABLE_IF_YOU_KNOW_WHAT_YOURE_DOING", true);
    });

    process.env.DATA_DIR = join(app.getPath("userData"), "..", "Larpcord");
    if (settings.plugins?.NoTrack?.disableStackDumping !== false) process.env.ELECTRON_ENABLE_STACK_DUMPING = "true";

    applyPerformanceFlags();

    if (settings.disableBackgroundOptimization !== false) {
        app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
    }
} else {
    console.log("[Larpcord] Running in vanilla mode. Not loading Equicord");
}

console.log("[Larpcord] Loading original Discord app.asar");
require(require.main!.filename);
