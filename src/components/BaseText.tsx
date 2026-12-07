/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Text, TextProps, TextTag } from "./Text";
export * from "./Text";

// #region Old compatibility

/** @deprecated use `Text` from `@components/Text` instead */
export const BaseText = Text;
export type BaseTextProps<Tag extends TextTag = "div"> = TextProps<Tag>;

// #endregion

// #region Endcord compatibility

/** Compatibility wrapper for plugins written against Endcord's Discord Text. */
export const TextCompat = function TextCompat({ color, variant, ...restProps }: any) {
    const props = restProps as any;

    if (variant) {
        const [left, right] = String(variant).split("/");
        if (left && right) {
            props.size = left.split("-").pop();
            props.weight = right;
        }
    }

    if (color) {
        props.style ??= {};
        props.style.color = `var(--${color}, var(--text-default))`;
    }

    return <Text {...props} />;
} as ((props: any) => any);

// #endregion
