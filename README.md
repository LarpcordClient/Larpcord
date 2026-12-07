# <img src="./browser/larpcord.png" width="40" align="left" alt="Larpcord"> Larpcord

**A privacy-first, performance-focused Discord client mod for desktop, web and the browser.**

Larpcord is built for daily use on a real account. Every feature that can affect your account is
opt-in and gated behind a warning, the native and IPC boundary is hardened by default, and the
client is tuned to stay light while it sits open all day.

- **~590 plugins**, loaded from three plugin trees and starting lazily after the first frame
- **Hardened by default**: trusted-sender checks on every privileged channel, atomic settings
  writes, symlink-safe path confinement, capped downloads and rate-limited plugin natives
- **Light on memory**: bounded Chromium caches and a V8 heap ceiling, plus idle trimming that
  never runs while audio is playing or the window is in use
- **Visible health**: a Patch Health tab shows which patches stopped applying, so a Discord
  update can't silently break a feature without telling you

## Requirements

- Discord **Stable**, **PTB** or **Canary** on Windows, Linux or macOS
- For building: **Node.js 22+** and **pnpm 12+**
- For the browser build: a Chromium-based browser, or Firefox Developer Edition

## Installing

> Close Discord completely before installing, then start it again when the build finishes.

### From source (recommended)

```shell
git clone https://github.com/LarpcordClient/Larpcord
cd Larpcord
pnpm install --frozen-lockfile
pnpm build
pnpm inject
```

`pnpm inject` writes the loader into every detected Discord install. Run `pnpm uninject` to
remove it.

### Installing a prebuilt build

Larpcord does not publish prebuilt releases yet, so there is nothing to download. Build from
source as above, or use `pnpm buildStandalone` and distribute the contents of `dist/`.

### Browser / userscript

```shell
pnpm buildWeb
```

The unpacked Chromium extension and the userscript land in `dist/`. Firefox requires a signed
build or Developer Edition.

## Development

```shell
pnpm watch      # rebuild on save
pnpm dev        # alias for watch
pnpm build      # one-off desktop build
pnpm test       # full verification: build, typecheck, lint, formatting, intl, patches
```

`pnpm test` is the same gate CI runs. Run it before opening a pull request.

After a Discord update, rebuild with `pnpm build` and restart Discord. If a feature stops working,
open **Settings → Larpcord → Patch Health** to see exactly which patch no longer applies.

## Staying safe on your main account

Client modifications are against Discord's Terms of Service. In practice Discord is indifferent
to them, but the risk is not zero and it is yours to decide.

Larpcord's approach:

- **Ban-risky features are off until you enable them**, each behind a warning that explains what
  it does. They are never enabled by default.
- **Nothing is automated on your behalf.** Features that would act without your input stay
  disabled unless you turn them on knowingly.
- **No telemetry is sent by Larpcord itself.** The only outbound requests are the ones a feature
  needs to work, and the user agent identifies Larpcord, not an upstream project.
- **Settings are written atomically** and backed up, so a crash cannot leave you with a corrupt
  config.

If your account is essential to you, weigh that before using any client mod, Larpcord included.

## Security

Larpcord treats the Electron boundary as the security boundary:

- Every privileged IPC channel requires a trusted sender, and plugin natives are additionally
  restricted to Discord's own origin.
- Paths derived from renderer input are resolved through symlinks and confined to a root.
- Downloads are redirected away from your Downloads folder and filenames are sanitised.
- Plugin native calls are rate limited per plugin, so a misbehaving plugin cannot busy-loop the
  main process unnoticed.
- Response sizes and settings payloads are capped.

The full change record lives in [`SECURITY_HARDENING.md`](./SECURITY_HARDENING.md), which lists
every hardening change made on top of the imported plugin sets, line by line. To report a
vulnerability, open an issue or contact the maintainer privately rather than posting it publicly.

**What this does not do:** plugins run in the same renderer as Discord and share its privileges.
An installed plugin can do anything you could do yourself. Do not install plugins you do not
trust, and read the source of anything you add.

## Credits

Larpcord stands on the work of the projects before it. Their licenses and copyright notices are
preserved throughout this repository.

- [Vencord](https://github.com/Vendicated/Vencord) by [Vendicated](https://github.com/Vendicated) —
  the original project, webpack patcher, plugin API and settings architecture
- [Equicord](https://github.com/Equicord/Equicord) — the plugin-heavy Vencord fork whose plugins
  and conventions this repository inherited
- [Endcord](https://github.com/Endcord/Endcord) — plugin set, desktop shell interop and design
- [Illegalcord](https://github.com/ImHisako/Illegalcord) — plugin set and hardening work

See [`CREDITS.md`](./CREDITS.md) for the full attribution list.

## License

GPL-3.0-or-later. See [`LICENSE`](./LICENSE).

## Disclaimer

Discord is a trademark of Discord Inc. and is mentioned solely for descriptive purposes. Mention
of Discord does not imply any affiliation with or endorsement by Discord Inc.

Larpcord is an independent project. It is not affiliated with, endorsed by, or supported by
Discord Inc., Vencord, Equicord, Endcord or Illegalcord.
