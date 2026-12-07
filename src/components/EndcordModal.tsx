/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Larpcord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { ENDCORD_THEME } from "@utils/css";
import { Modal, useLayoutEffect, useRef } from "@webpack/common";
import type { ComponentProps } from "react";

/**
 * Compatibility wrapper: Endcord's Modal. Larpcord has no separate theme layer,
 * so this renders Discord's Modal and applies the compatibility theme classes to
 * the dialog element for plugins that style themselves against it.
 */
export function EndcordModal({ children, ...props }: ComponentProps<typeof Modal>) {
    const marker = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        marker.current?.closest('[role="dialog"]')?.classList.add(...ENDCORD_THEME.split(" "));
    }, []);

    return (
        <Modal {...props}>
            <div ref={marker} className="vc-ec-modal-marker" hidden />
            {children}
        </Modal>
    );
}
