# Credits & Attribution

Larpcord is built on the shoulders of several open-source Discord client mods. This
document records every upstream project and individual whose code or ideas ship in this
repository, and notes where code was changed for safety.

## Upstream bases

| Project | Author / Organisation | License | What Larpcord uses |
| --- | --- | --- | --- |
| [Vencord](https://github.com/Vendicated/Vencord) | Vendicated and contributors | GPL-3.0-or-later | The original client-mod framework (`src/plugins`, `src/api`, `src/webpack`, `src/components`, `src/main`), patching engine, and the majority of base plugins. |
| [Equicord](https://github.com/Equicord/Equicord) | thororen1234 and contributors | GPL-3.0-or-later | The direct upstream fork Larpcord tracks: the `src/equicordplugins` tree, the Equicord settings UI, plugin metadata tooling, and build scripts. |
| [Illegalcord](https://github.com/ImHisako/Illegalcord) | ImHisako and contributors | GPL-3.0-or-later | The entire `src/illegalcordplugins` tree (83 plugins), the `@illegalcordplugins` path alias, the Illegalcord badge sources, and the plugin-warning consent gate. **Every plugin carries its original author's copyright header.** |

Larpcord is not affiliated with Discord Inc., Vencord, Equicord, or Illegalcord. Discord
is a trademark of Discord Inc.

## Illegalcord plugin authors

The following people authored plugins that now live under `src/illegalcordplugins`.
Individual `index.ts(x)` files retain their own copyright/author metadata; names below are
taken from the plugin `authors` fields and the Illegalcord `constantine` registry.

- ImHisako (Illegalcord maintainer)
- irritably
- clrxxo
- thororen1234
- davri, Solace, appleflyer, Aurick, Block, Dadian1, Death, diram1x, gandhistyle,
  onewhobridges, tomfront, unclide, vejcowski, zFrxncesck1, q1, Jelly, Raf, Sami, TopQ,
  dxrx99, luxed, omawAlt, zastix, sadie, feelslove, Nerdwave, Xylen, nightwielder23
- The Vencord and Equicord contributor lists (see `src/utils/constants.ts`)

Where an Illegalcord plugin was itself derived from a third-party project, the original
author is credited inside that plugin's source (for example NitroSniper from neoarz,
BadgeSelector from 002-sans, StereoScreenshareAudio from nerdwave-nick, SilentEdit from
aurickk, ServerBadges from TomFront, PluginStars from Nightwielder23, BoostCounts from
Reathe, and others noted in the file headers).

## Third-party services referenced by plugins

Some plugins are *optional* integrations with external services. Enabling them sends the
documented data to those providers, which operate under their own terms. This list is
informational, not an endorsement:

- anon.li, CordCat, GeoSeeer, NoneCap, BruxSolver, Nightcord, lrclib.net, freeipapi.com,
  Yandex Music, Spicetify, Floe, uBlock Origin, and the public PGP keyservers.

## What Larpcord changed

Larpcord adopts the Illegalcord feature set but applies a security- and privacy-hardening
pass. Tracked in [SECURITY_HARDENING.md](./SECURITY_HARDENING.md). In short:

- TLS certificate verification is enforced everywhere (no `rejectUnauthorized: false` on
  token-bearing sockets).
- Downloaded native payloads and installers are host-allowlisted, size-capped, and
  checksum- or allowlist-gated before execution; live `curl | sh` / `irm | iex` script
  execution was replaced with download-then-run.
- Credentials written to disk use owner-only permissions; ambient environment tokens are
  no longer forwarded.
- IPC handlers that were reachable from any renderer are now type-validated and, where
  appropriate, gated behind `isTrustedSender`.
- The account-risk plugins remain available but are disabled by default and gated behind
  non-suppressible consent warnings.
- Local loggers gained retention limits and privacy-safe defaults.
