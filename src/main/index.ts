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

import "./ipcMain";

import { app, crashReporter, net, protocol, session } from "electron";
import { join } from "path";
import { pathToFileURL } from "url";

import { initCsp } from "./csp";
import { installDownloadGuard } from "./downloadGuard";
import { RendererSettings } from "./settings";
import { IS_VANILLA, THEMES_DIR } from "./utils/constants";
import { ensureSafePath } from "./utils/ensureSafePath";
import { installExt } from "./utils/extensions";

/** decodeURI throws on malformed percent-escapes; a bad URL must not reject the whole handler. */
function safeDecodeUri(value: string): string | null {
    try {
        return decodeURI(value);
    } catch {
        return null;
    }
}

if (!IS_VANILLA && !IS_EXTENSION) {
    crashReporter.start({ uploadToServer: false });

    /**
     * Global safety net for every WebContents the app creates, including ones
     * this codebase never sees directly.
     *
     * Two things are always refused: navigation away from the app's own
     * origins (a page that navigates itself to a remote document would then run
     * with whatever bridge that window exposes), and attaching a webview.
     * Windows that need their own rules still set them; this only adds a floor.
     */
    app.on("web-contents-created", (_event, contents) => {
        contents.on("will-navigate", (event, url) => {
            try {
                const { protocol, hostname } = new URL(url);
                // `about:` covers the about:blank shells Discord opens for its own
                // popouts; they carry no origin of their own.
                const isOwnOrigin =
                    protocol === "vencord:" ||
                    protocol === "equicord:" ||
                    protocol === "larpcord:" ||
                    protocol === "about:" ||
                    protocol === "file:" ||
                    hostname === "discord.com" ||
                    hostname.endsWith(".discord.com");
                if (!isOwnOrigin) event.preventDefault();
            } catch {
                event.preventDefault();
            }
        });

        contents.on("will-attach-webview", event => {
            // No part of this client needs a <webview>; refusing them removes a
            // whole class of guest-page privilege confusion.
            event.preventDefault();
        });
    });

    app.whenReady().then(() => {
        protocol.handle("vencord", ({ url: unsafeUrl }) => {
            const decoded = safeDecodeUri(unsafeUrl);
            if (decoded === null) return new Response(null, { status: 400 });
            let url = decoded.slice("vencord://".length).replace(/\?v=\d+$/, "");

            if (url.endsWith("/")) url = url.slice(0, -1);

            if (url.startsWith("/themes/")) {
                const theme = url.slice("/themes/".length);

                const safeUrl = ensureSafePath(THEMES_DIR, theme);
                if (!safeUrl) {
                    return new Response(null, {
                        status: 404
                    });
                }

                return net.fetch(pathToFileURL(safeUrl).toString());
            }

            // Source Maps! Maybe there's a better way but since the renderer is executed
            // from a string I don't think any other form of sourcemaps would work

            switch (url) {
                case "renderer.js.map":
                case "preload.js.map":
                case "patcher.js.map":
                case "main.js.map":
                    return net.fetch(pathToFileURL(join(__dirname, url)).toString());
                default:
                    return new Response(null, {
                        status: 404
                    });
            }
        });

        protocol.handle("equicord", ({ url: unsafeUrl }) => {
            const decoded = safeDecodeUri(unsafeUrl);
            if (decoded === null) return new Response(null, { status: 400 });
            let url = decoded.slice("equicord://".length).replace(/\?v=\d+$/, "");

            if (url.endsWith("/")) url = url.slice(0, -1);

            if (url.startsWith("/themes/")) {
                const theme = url.slice("/themes/".length);

                const safeUrl = ensureSafePath(THEMES_DIR, theme);
                if (!safeUrl) {
                    return new Response(null, {
                        status: 404
                    });
                }

                return net.fetch(pathToFileURL(safeUrl).toString());
            }

            // Source Maps! Maybe there's a better way but since the renderer is executed
            // from a string I don't think any other form of sourcemaps would work

            switch (url) {
                case "renderer.js.map":
                case "preload.js.map":
                case "patcher.js.map":
                case "main.js.map":
                    return net.fetch(pathToFileURL(join(__dirname, url)).toString());
                default:
                    return new Response(null, {
                        status: 404
                    });
            }
        });

        try {
            if (RendererSettings.store.enableReactDevtools)
                installExt("fmkadmapgofadopljbjfkapdkoienihi")
                    .then(() => console.info("[Larpcord] Installed React Developer Tools"))
                    .catch(err => console.error("[Larpcord] Failed to install React Developer Tools", err));
        } catch { }

        initCsp();

        try {
            installDownloadGuard(session.defaultSession);
        } catch (err) {
            console.error("[Larpcord] Failed to install the download guard", err);
        }
    });
}

if (IS_DISCORD_DESKTOP) {
    require("./patcher");
}
