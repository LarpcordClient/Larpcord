# Plugin port status

Ported to native Rust against the `NativePlugin` API in `plugins/`.

## Numbers

| | |
|---|---|
| Larpcord plugins (unique, excluding `_api`/`_core`) | 574 |
| With a Rust implementation | 158 |
| Remaining | 416 |

Data: `tools/larpcord-plugins.inventory.json` (all 574 with description/tags) and
`tools/larpcord-plugins.coverage.json` (`covered` / `missing`).

Coverage is computed by matching each Larpcord plugin name against the `id`/`name`
of every `PluginSpec` in `plugins/`. Two different plugins can share a name; those
are matched once and should be rechecked individually when ported.

## How a plugin is ported

1. Read the original TypeScript in `src/plugins`, `src/equicordplugins`, or
   `src/larpcordplugins`.
2. Create `plugins/<group>/<plugin>.rs` implementing `NativePlugin`:
   - `spec()` returns a `&'static PluginSpec` with the same id, name,
     description, authors, and tags as the original.
   - Settings become `SettingDef`s with the same keys and defaults.
   - Declare only the `HookCaps` the plugin actually uses, so a disabled plugin
     installs zero hooks.
   - Map behavior: `on_outgoing_message`, `on_edit_message`, `on_incoming_message`,
     `on_gateway_event`, `dynamic_css`, `semantic_overrides`.
3. Register it in that group's `plugins()`.
4. Add unit tests for the pure logic.
5. Update the two count-guard tests (`message_pipeline/tests_a.rs`,
   `plugins/tests_inventory.rs`) when the total changes.

## Done so far

- `zeroWidthSanitizer` — strips invisible zero-width/bidi/soft-hyphen characters
  from outgoing and edited messages. `on_outgoing_message` + `on_edit_message`,
  4 settings, 4 tests.

## Licensing

Larpcord's plugins are GPL-3.0-or-later. The fork is MIT (from Phencord). MIT is
compatible with GPL, so the combined work can be distributed under
GPL-3.0-or-later with the MIT notice retained. Relicensing the combined
`larpcord-phoenix` to GPL-3.0-or-later is the clean way to include ports of the
GPL plugins; this needs an explicit decision before more ports land.
