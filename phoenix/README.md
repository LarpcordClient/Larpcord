# Larpcord for Discord Phoenix

A from-scratch, native Rust rebuild of Larpcord, targeting Discord's Phoenix
client. This directory is a separate Cargo workspace; the TypeScript client in
the repository root is unaffected and still the one that runs today.

## Status: foundation only — it cannot attach yet

Read this before assuming anything works.

The Rust foundation is real and tested. The **Phoenix integration is blocked**,
and not by a lack of effort. Four facts, each verified against a shipped client
(`phoenix-2.0.101209`):

| # | Finding | Evidence |
|---|---|---|
| 1 | **No plugin API exists** | No extension entry points in the binary (`addMessageAccessory`, `addProfileSection`, `hook` — all absent) |
| 2 | **The UI is not web content** | Rust/GPUI. CEF is bundled for embedded web surfaces only; there is no UI bundle to patch |
| 3 | **Tampering is detected** | Compiled blocklist naming `frida`, `gum-js-loop`, `frida-redink`, `redink-sunbird`, `libphoenix.so`, `sunbird.app` |
| 4 | **The ABI moves daily** | `2.0.101012` → `2.0.101209` in under a day; address-level hooking needs a fresh symbol map per build |

The only known third-party mod hooks native function addresses. Given (3) and
(4), that approach means rebuilding against a new binary every release while
being fingerprinted by name. That is not a stable, long-term foundation, so this
workspace does not implement it.

## What is built and works

```
crates/
  larpcord-host/     Host contract, capability model
  larpcord-core/     Settings persistence, event vocabulary
  larpcord-phoenix/  Phoenix adapter: install detection + settings host
```

**`larpcord-host`** — the contract every adapter implements. The capability model
is the security-relevant part: plugins declare what they need, the host refuses
anything not granted. No adapter can quietly hand out gateway or process access.

**`larpcord-core`** — everything that does not depend on a Discord client:

* `SettingsStore` — atomic writes, a `.bak` of the last good file, and a corrupt
  file is *quarantined* rather than reset (a reset would discard user config).
* `EventBus` — typed gateway events, synchronous fan-out. A panicking handler is
  caught and dropped so one broken plugin cannot take the client down.

**`larpcord-phoenix`** — install discovery and a settings-only `Host`. It can find
a Phoenix install and read its version; it cannot run a plugin, and it reports
that honestly (`can_attach() == false`, no gateway capability claimed).

## Verify

```shell
cargo test --workspace     # 21 tests
cargo run -q --example detect -p larpcord-phoenix
```

The example scans `~/.config/discordcanary` (override with `DISCORD_DATA_DIR`)
and prints every install it finds.

## The design decision that matters

Plugin *logic* must not depend on the host. The split is:

```
plugin logic  ──►  Host trait  ──►  Electron adapter   (works today)
                                └─►  Phoenix adapter    (blocked)
```

`EventBus` and `SettingsStore` are the same code either way. Only the adapter
changes. That is what makes a future port cheap instead of a rewrite — and it is
worth doing whether or not Phoenix ever gains a surface.

## When this becomes unblocked

1. Discord publishes an extension point, **or**
2. A stable, sanctioned injection surface appears that is not fingerprinted, **or**
3. You accept a hooking approach and its update cadence.

Until one of those is true, the honest work here is the host-agnostic core and
the adapter boundary — which is what this workspace contains.

## License

GPL-3.0-or-later, same as the client it belongs to.
