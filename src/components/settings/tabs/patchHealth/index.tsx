/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { Flex } from "@components/Flex";
import { Heading } from "@components/Heading";
import { Paragraph } from "@components/Paragraph";
import { SettingsTab, wrapTab } from "@components/settings/tabs/BaseTab";
import { getPatchFailures, PatchFailure, subscribePatchFailures } from "@debug/patchDiagnostics";
import { moment, React } from "@webpack/common";

const KIND_LABELS: Record<PatchFailure["kind"], string> = {
    foundNoModule: "Target module not found",
    hadNoEffect: "Patch had no effect",
    errored: "Patch threw an error",
    undoingPatchGroup: "Patch group rolled back"
};

function usePatchFailures(): readonly PatchFailure[] {
    const [failures, setFailures] = React.useState(() => getPatchFailures());
    React.useEffect(() => subscribePatchFailures(setFailures), []);
    return failures;
}

function FailureRow({ failure }: { failure: PatchFailure; }) {
    const when = moment(failure.at).format("HH:mm:ss");
    return (
        <div className="vc-patch-health-row">
            <Flex flexDirection="column" gap={2}>
                <span className="vc-patch-health-plugin">{failure.plugin}</span>
                <span className="vc-patch-health-kind">{KIND_LABELS[failure.kind]} · {when}</span>
                <code className="vc-patch-health-anchor">{failure.find || "(regex anchor)"}</code>
            </Flex>
        </div>
    );
}

function PatchHealth() {
    const failures = usePatchFailures();
    const [filter, setFilter] = React.useState("");

    const filtered = React.useMemo(() => {
        const query = filter.trim().toLowerCase();
        if (!query) return failures;
        return failures.filter(f =>
            f.plugin.toLowerCase().includes(query) || f.find.toLowerCase().includes(query)
        );
    }, [failures, filter]);

    const byPlugin = React.useMemo(() => {
        const map = new Map<string, PatchFailure[]>();
        for (const failure of filtered) {
            const list = map.get(failure.plugin);
            if (list) list.push(failure);
            else map.set(failure.plugin, [failure]);
        }
        return map;
    }, [filtered]);

    return (
        <SettingsTab>
            <Flex flexDirection="column" gap={16}>
                <Flex flexDirection="column" gap={4}>
                    <Heading tag="h4">Patch Health</Heading>
                    <Paragraph>
                        Patches modify Discord's own JavaScript at runtime. When Discord ships an update
                        that changes the code a patch targets, the patch silently stops applying and that
                        feature stops working. Anything listed here is currently not working.
                    </Paragraph>
                </Flex>

                {failures.length === 0
                    ? (
                        <div className="vc-patch-health-ok">
                            No patch failures recorded. Patches are applied on startup, so restart the
                            client after a Discord update to refresh this list.
                        </div>
                    )
                    : (
                        <>
                            <div className="vc-patch-health-summary">
                                {failures.length} failed {failures.length === 1 ? "patch" : "patches"} across {byPlugin.size} {byPlugin.size === 1 ? "plugin" : "plugins"}.
                            </div>
                            <input
                                className="vc-patch-health-filter"
                                placeholder="Filter by plugin or anchor…"
                                value={filter}
                                aria-label="Filter patch failures"
                                onChange={e => setFilter(e.currentTarget.value)}
                            />
                            {[...byPlugin.entries()].map(([plugin, pluginFailures]) => (
                                <div key={plugin} className="vc-patch-health-group">
                                    <div className="vc-patch-health-group-title">
                                        {plugin} <span className="vc-patch-health-count">({pluginFailures.length})</span>
                                    </div>
                                    {pluginFailures.map((failure, i) => (
                                        <FailureRow key={`${plugin}-${failure.kind}-${failure.find}-${i}`} failure={failure} />
                                    ))}
                                </div>
                            ))}
                        </>
                    )}
            </Flex>
        </SettingsTab>
    );
}

export default wrapTab(PatchHealth, "Patch Health");
