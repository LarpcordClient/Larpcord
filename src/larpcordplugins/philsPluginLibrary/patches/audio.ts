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

import { Logger } from "@utils/Logger";
import { lodash } from "@webpack/common";

import { MicrophoneProfile, MicrophoneStore } from "../../betterMicrophone.desktop/stores";
import { ProfilableStore, replaceObjectValuesIfExist, types } from "../../philsPluginLibrary";

export function getDefaultAudioTransportationOptions(connection: types.Connection) {
    return {
        audioEncoder: {
            ...(typeof connection.getCodecOptions === "function"
                ? connection.getCodecOptions("opus")?.audioEncoder
                : {}),
        },
        encodingVoiceBitRate: 64000
    };
}

export function getReplaceableAudioTransportationOptions(connection: types.Connection, get: ProfilableStore<MicrophoneStore, MicrophoneProfile>["get"]) {
    const { currentProfile } = get() ?? {};
    // The store can be empty on a fresh install or after a Discord update. Never
    // let a missing profile crash setTransportOptions, which would break all audio.
    if (!currentProfile) return {};

    const {
        channels,
        channelsEnabled,
        freq,
        freqEnabled,
        pacsize,
        pacsizeEnabled,
        rate,
        rateEnabled,
        voiceBitrate,
        voiceBitrateEnabled
    } = currentProfile;

    return {
        ...(voiceBitrateEnabled && voiceBitrate
            ? {
                encodingVoiceBitRate: voiceBitrate * 1000
            }
            : {}
        ),
        audioEncoder: {
            ...connection.getCodecOptions("opus").audioEncoder,
            ...(rateEnabled && rate ? { rate } : {}),
            ...(pacsizeEnabled && pacsize ? { pacsize } : {}),
            ...(freqEnabled && freq ? { freq } : {}),
            ...(channelsEnabled && channels ? { channels } : {})
        }
    };
}

function getVoiceBitRate(target: number, get: ProfilableStore<MicrophoneStore, MicrophoneProfile>["get"]) {
    const { currentProfile } = get() ?? {};
    if (!currentProfile) return target;
    const { voiceBitrate, voiceBitrateEnabled } = currentProfile;

    return voiceBitrateEnabled && voiceBitrate ? voiceBitrate * 1000 : target;
}

export function patchConnectionAudioTransportOptions(
    connection: types.Connection,
    get: ProfilableStore<MicrophoneStore, MicrophoneProfile>["get"],
    logger?: Logger
) {
    const oldSetTransportOptions = connection.conn.setTransportOptions;
    const oldSetVoiceBitRate = connection.setVoiceBitRate;

    connection.conn.setTransportOptions = function (this: any, options: Record<string, any>) {
        try {
            replaceObjectValuesIfExist(options, getReplaceableAudioTransportationOptions(connection, get));
        } catch (error) {
            logger?.error("Failed to apply microphone transport options; using Discord's defaults.", error);
        }

        return Reflect.apply(oldSetTransportOptions, this, [options]);
    };

    connection.setVoiceBitRate = function (target: number) {
        let voiceBitRate = target;
        try {
            voiceBitRate = getVoiceBitRate(target, get);
        } catch (error) {
            logger?.error("Failed to apply the microphone bitrate; using Discord's default.", error);
        }

        logger?.info("Overridden Voice Bitrate", voiceBitRate);

        return Reflect.apply(oldSetVoiceBitRate, this, [voiceBitRate]);
    };

    const forceUpdateTransportationOptions = () => {
        try {
            const transportOptions = lodash.merge({ ...getDefaultAudioTransportationOptions(connection) }, getReplaceableAudioTransportationOptions(connection, get));
            const voiceBitRate = getVoiceBitRate(transportOptions.encodingVoiceBitRate ?? 64000, get);

            logger?.info("Overridden Transport Options", transportOptions);

            Reflect.apply(oldSetTransportOptions, connection.conn, [transportOptions]);
            Reflect.apply(oldSetVoiceBitRate, connection, [voiceBitRate]);
        } catch (error) {
            logger?.error("Failed to force microphone transport options; leaving Discord's audio as-is.", error);
        }
    };

    return { oldSetTransportOptions, oldSetVoiceBitRate, forceUpdateTransportationOptions };
}
