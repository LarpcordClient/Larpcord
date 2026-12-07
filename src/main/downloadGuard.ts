/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Larpcord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { app, type Session } from "electron";
import { join } from "path";

/**
 * Keep downloads out of the user's Downloads folder.
 *
 * By default Electron saves a download to ~/Downloads under the name the server
 * suggests. A malicious attachment, or any page that can trigger a download,
 * therefore gets to drop a file into the one directory the user is most likely
 * to execute things from. Redirecting to the app's own data directory removes
 * that: the file still downloads and still opens from the download bar, but it
 * no longer lands somewhere it will be run by habit.
 *
 * The filename is sanitised because a server-supplied name may contain path
 * separators, which would otherwise let it climb out of the target directory.
 */
export function installDownloadGuard(ses: Session): void {
    ses.on("will-download", (_event, item) => {
        try {
            const dir = join(app.getPath("userData"), "downloads");
            const raw = item.getFilename();
            // Strip separators and control characters, and bound the length so a
            // hostile name cannot exhaust the path limit.
            const safe = raw
                .replace(/[/\\]/g, "_")
                .replace(/[\u0000-\u001f]/g, "")
                .slice(0, 180)
                .trim();
            if (!safe || safe === "." || safe === "..") {
                item.cancel();
                return;
            }
            item.setSavePath(join(dir, safe));
        } catch {
            // If the guard fails, leave Electron's behaviour alone rather than
            // cancelling a download the user asked for.
        }
    });
}
