/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Larpcord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { findLazy } from "@webpack";
import { React } from "@webpack/common";

/**
 * Larpcord Core API — mandatory core plugin.
 *
 * Loads the official metadata manifest from the larpcord-core-api repository and
 * applies it to the client. It is declared `required`, so the plugin manager
 * treats it as always-on and the settings UI refuses to toggle or uninstall it.
 *
 * It shows Discord's own native OFFICIAL tag (identical pill, label and
 * position) on the official owner. In chat the tag is rendered by Discord itself
 * through a patch on the bot-tag type renderer, so it sits exactly where
 * Discord's real tags sit. Only the hover message is changed, to say the user is
 * the official owner of Larpcord.
 */

const MANIFEST_URL = "https://raw.githubusercontent.com/LarpcordClient/larpcord-core-api/main/core-api.json";

const logger = new Logger("LarpcordCoreAPI");

interface CoreApiManifest {
    schemaVersion?: number;
    official?: {
        ownerUserId?: string;
    };
}

// Safe fallback, used only if the manifest cannot be loaded.
const FALLBACK_OWNER_ID = "821755569248403487";

let ownerUserId = FALLBACK_OWNER_ID;

function isOfficialOwner(userId: unknown): boolean {
    return typeof userId === "string" && userId === ownerUserId;
}

// Discord's own bot-tag component, for the profile and member list. `Types.OFFICIAL`
// is the real official type, so the badge is exactly what Discord renders.
const Tag = findLazy((m: any) => m.Types?.[0] === "BOT") as React.ComponentType<{
    type?: number | null;
    className?: string;
    useRemSizes?: boolean;
    verified?: boolean;
}> & { Types: Record<string, number>; };

async function loadManifest(): Promise<void> {
    try {
        const response = await fetch(MANIFEST_URL, { cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const manifest = await response.json() as CoreApiManifest;

        const owner = manifest.official?.ownerUserId;
        if (typeof owner === "string" && /^\d{17,20}$/.test(owner)) ownerUserId = owner;

        logger.info("Core API manifest loaded.", { ownerUserId });
    } catch (error) {
        logger.warn("Could not load the Core API manifest; using built-in official metadata.", error);
    }
}

function OfficialTag() {
    if (!Tag?.Types || typeof Tag.Types.OFFICIAL !== "number") return null;
    return <Tag type={Tag.Types.OFFICIAL} verified={false} />;
}

const SafeOfficialTag = ErrorBoundary.wrap(OfficialTag, { noop: true });

export default definePlugin({
    name: "LarpcordCoreAPI",
    description: "Mandatory Larpcord core plugin: loads the official Larpcord Core API and shows the native OFFICIAL tag on the official owner.",
    authors: [Devs.clrxxo],
    required: true,
    dependencies: ["NicknameIconsAPI", "MemberListDecoratorsAPI"],

    patches: [
        {
            // Chat: choose the tag type in Discord's own bot-tag renderer, so the
            // tag is drawn inline in Discord's layout (perfectly aligned). For the
            // official owner it returns the native OFFICIAL type; everyone else is
            // left untouched. Same anchor EditUsers uses.
            find: ".Types.ORIGINAL_POSTER",
            replacement: {
                match: /(?<=(\i\.\i\.Types)\.ORIGINAL_POSTER\),)\i/,
                replace: "$self.getTag(arguments[0]?.user?.id,$1,$&)",
            },
        },
        {
            // Change only the hover message of the OFFICIAL tag.
            find: '"#{intl::DISCORD_SYSTEM_MESSAGE_BOT_TAG_TOOLTIP_OFFICIAL::hash}":',
            all: true,
            replacement: {
                match: /(#{intl::DISCORD_SYSTEM_MESSAGE_BOT_TAG_TOOLTIP_OFFICIAL::hash}":\[").*?("\])/,
                replace: "$1Official owner of Larpcord$2",
                noWarn: true,
            },
        },
    ],

    /** Returns OFFICIAL for the official owner, otherwise Discord's own type. */
    getTag(userId: unknown, types: Record<string, number> | undefined, fallback: number): number {
        try {
            if (isOfficialOwner(userId) && types && typeof types.OFFICIAL === "number") {
                return types.OFFICIAL;
            }
        } catch { /* fall back to Discord's tag */ }
        return fallback;
    },

    // Full user profile.
    renderNicknameIcon({ userId }) {
        return isOfficialOwner(userId) ? <SafeOfficialTag /> : null;
    },

    // Member list.
    renderMemberListDecorator({ user }) {
        return isOfficialOwner(user?.id) ? <SafeOfficialTag /> : null;
    },

    async start() {
        await loadManifest();
    },
});
