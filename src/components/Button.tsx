/*
 * Vencord, a Discord client mod
 * Copyright (c) 2025 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./Button.css";

import { classNameFactory } from "@utils/css";
import { classes } from "@utils/misc";
import type { ComponentPropsWithRef } from "react";

import { OpenExternalIcon } from "./Icons";
import { Link } from "./Link";

const btnCls = classNameFactory("vc-btn-");
const textBtnCls = classNameFactory("vc-text-btn-");

export type ButtonVariant =
    "primary" | "secondary" | "dangerPrimary" | "dangerSecondary" | "overlayPrimary" | "positive" | "link" | "none";
export type ButtonSize = "min" | "xs" | "small" | "medium" | "iconOnly";

export type ButtonProps = ComponentPropsWithRef<"button"> & {
    variant?: ButtonVariant;
    size?: ButtonSize;
};

export type LinkButtonProps = ComponentPropsWithRef<"a"> & {
    size?: ButtonSize;
    variant?: ButtonVariant;
};

export function Button({ variant = "primary", size = "medium", children, className, ...restProps }: ButtonProps) {
    return (
        <button data-mana-component="button" className={classes(btnCls("base", variant, size), className)} {...restProps}>
            {children}
            {variant === "link" && <OpenExternalIcon className={btnCls("link-icon")} />}
        </button>
    );
}

export function LinkButton({ variant = "link", size = "medium", className, children, ...restProps }: LinkButtonProps) {
    return (
        <Link data-mana-component="button" className={classes(btnCls("base", variant, size), className)} {...restProps}>
            {children}
            <OpenExternalIcon className={btnCls("link-icon")} />
        </Link>
    );
}

export type TextButtonVariant = "primary" | "secondary" | "danger" | "link";

export type TextButtonProps = ComponentPropsWithRef<"button"> & {
    variant?: TextButtonVariant;
};

export function TextButton({ variant = "primary", className, ...restProps }: TextButtonProps) {
    return (
        <button className={classes(textBtnCls("base", variant), className)} {...restProps} />
    );
}

// #region Endcord compatibility

/** Compatibility wrapper for plugins written against Endcord's Discord Button. */
export type EndcordButtonColor = "BRAND" | "PRIMARY" | "RED" | "TRANSPARENT" | "CUSTOM" | "GREEN" | "LINK" | "WHITE";

const ButtonColorMapping: Record<EndcordButtonColor, ButtonVariant> = {
    BRAND: "primary",
    PRIMARY: "secondary",
    RED: "dangerPrimary",
    TRANSPARENT: "secondary",
    CUSTOM: "none",
    GREEN: "positive",
    LINK: "link",
    WHITE: "overlayPrimary",
};

const TextButtonColorMapping: Record<EndcordButtonColor, TextButtonVariant> = {
    BRAND: "primary",
    PRIMARY: "primary",
    RED: "danger",
    TRANSPARENT: "secondary",
    CUSTOM: "secondary",
    GREEN: "primary",
    LINK: "link",
    WHITE: "secondary",
};

export const ButtonCompat = function ButtonCompat({ look, color = "BRAND", size = "medium", ...restProps }: any) {
    return look === "LINK"
        ? <TextButton variant={TextButtonColorMapping[color as EndcordButtonColor] ?? "primary"} {...restProps} />
        : <Button variant={ButtonColorMapping[color as EndcordButtonColor] ?? "primary"} size={size as ButtonSize} {...restProps} />;
} as ((props: any) => any) & {
    Looks: { FILLED: ""; LINK: "LINK"; };
    Colors: Record<EndcordButtonColor, EndcordButtonColor>;
    Sizes: { SMALL: "small"; MEDIUM: "medium"; LARGE: "medium"; XLARGE: "medium"; NONE: "min"; MIN: "min"; };
};

ButtonCompat.Looks = { FILLED: "", LINK: "LINK" } as const;
ButtonCompat.Colors = {
    BRAND: "BRAND", PRIMARY: "PRIMARY", RED: "RED", TRANSPARENT: "TRANSPARENT",
    CUSTOM: "CUSTOM", GREEN: "GREEN", LINK: "LINK", WHITE: "WHITE",
} as const;
ButtonCompat.Sizes = { SMALL: "small", MEDIUM: "medium", LARGE: "medium", XLARGE: "medium", NONE: "min", MIN: "min" } as const;

// #endregion
