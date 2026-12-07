# Larpcord Security Hardening

Larpcord adopts the Illegalcord plugin set but does **not** ship it unchanged. This file
records every security or privacy change made on top of the imported plugins, so the
adaptation can be reviewed line by line.

The threat model: a normal user running Larpcord on their primary Discord account. The
goal is that no bundled plugin can silently exfiltrate credentials, run unverified remote
code, weaken transport security, or turn the client into a launchpad for account-banning
automation without an explicit, informed opt-in.

## Transport security

| Location | Before | After |
| --- | --- | --- |
| `yMusicSync.desktop/native/station/index.ts` | Connected to the Yandex station WebSocket with `{ rejectUnauthorized: false }`, disabling TLS certificate validation on a socket that carries the OAuth token. | TLS verification enforced (default `rejectUnauthorized: true`). |

## Remote code and download integrity

| Location | Before | After |
| --- | --- | --- |
| `FloeP2PService.desktop/native.ts` | `verifyChecksum` failed **open** — a missing checksum line skipped verification and the downloaded binary was still `chmod 0o755` and executed. No host allowlist, no size cap. | Checksum is now mandatory; missing/malformed entries throw. Downloads are restricted to GitHub hosts, re-checked across redirects, and size-capped at 200 MB. |
| `FloeP2PService.desktop/native.ts` | PowerShell fallback ran `irm https://floe.one/install.ps1 \| iex` (remote code execution). | Fallback removed. Installation uses only the verified GitHub release or winget. |
| `statusCycler/native.ts` | Spicetify installer piped a live URL into `iex` (Windows) and `curl … \| sh` (macOS/Linux). | The installer script is downloaded from an allowlisted host with a size cap, written to a private temp file (`0o700`), its SHA-256 logged, then executed as a file — never piped into a shell. |
| `stereoInstaller.desktop/native.ts` | Forwarded any ambient `DISCORD_STEREO_GITHUB_TOKEN`/`GITHUB_TOKEN` in the environment to GitHub requests. | Ambient token forwarding removed. Host allowlist extended to GitHub asset hosts, HTTPS-only. |
| `GhostSelfbot/native.ts` | Downloaded Ghost with no integrity check before executing `Ghost.exe`. | Download host allowlist, 250 MB cap, redirect cap, zip-slip guard (pre-existing) retained. (A pinned upstream hash should be added once Ghost publishes stable release digests.) |

## Credential handling

| Location | Before | After |
| --- | --- | --- |
| `GhostSelfbot/native.ts` | Discord token written to `%APPDATA%/Ghost/...` with default file permissions, and `pythonPath` from the renderer was spawned directly. | Token writes now `0o600`; token argument type/length validated; `pythonPath` validated through `getSafePythonPath`; webhook URLs validated against a Discord-webhook allowlist; credential/launch handlers gated behind `isTrustedSender`. |
| `GhostSelfbot/native.ts` | Config path fell back to a relative path when `%APPDATA%` was unset (Linux/macOS). | Throws instead of writing to the working directory. |

## IPC trust boundary

Plugins whose `native.ts` is reachable from any renderer now reject untrusted senders
(`isTrustedSender`, defined in `DiscordHardened/nativeSecurity.ts`) or validate every
argument at runtime. Priority handlers hardened: `GhostSelfbot`, `NitroSniper` and
`NightyNitroSniper` webhook sends (destination allowlisted to Discord), plus the existing
`ClientIcon`, `MultiInstance`, `DiscordHardened`, and `SecureZipper` validators.

## Path safety

| Location | Before | After |
| --- | --- | --- |
| `PrivateSearchEngine.desktop/native.ts` | Zip extraction wrote entry paths without a containment check (zip-slip). | Entry names are normalized and rejected if any segment is `..`, absolute, or resolves outside the target directory. |
| `PrivateSearchEngine.desktop/native.ts` | Preload script written to a predictable temp path with default permissions. | Directory created `0o700`, file written `0o600`. |
| `MultiInstance/native.ts` | Stripped `Content-Security-Policy` from every response, including the main Discord document. | The main Discord frame keeps its CSP (rebuilt via `addContentPolicy`); only non-frame responses are relaxed. |

## Privacy defaults and retention

| Plugin | Before | After |
| --- | --- | --- |
| `VoiceServerInfo` | `notifyOnConnect` default `true` — sent your voice relay IP to freeipapi.com on every connect. | Default `false`, with an explicit warning in the setting description. |
| `Stalker` | `logMessagePreview` default `true`; logs kept forever. | Preview default `false`; logs older than 30 days are pruned automatically. |
| `IllegalMessageLogger` | `retentionDays` default `0` (keep forever). | Default `30`. |
| `SendTrail` | Enabled by default. | Disabled by default; enabled intentionally only. |
| `MutualScanner` | Enabled by default. | Disabled by default. |
| `NightcordPort` | Loaded third-party images from `nightcord.st` and GitHub on every render. | Remote image beacons replaced with local vector fills. |

## Account-risk plugins

All automation / moderation-evasion / spoofing plugins remain available because they are
part of the intended feature set. They are:

- Disabled by default where they were not already.
- Gated behind the consent modal in `legalWarnings`, which now treats ToS-violating
  plugins as **non-suppressible**: the "do not show again" option is hidden for those
  entries, so the risk is shown every time the plugin is re-enabled.

Covered plugins include: GhostSelfbot, NitroSniper, NitroSniper Nighty Ver, MassMention,
AutoModBypass, FollowUser, PlatformSpoofer, FakeMuteAndDeafen, SilentDelete, SilentEdit,
ServerCloner, BoostCounts, DontLimitMe, ClanSwitcher, StatusCycler.

## Not audited / residual risk

- Third-party binaries (`Ghost.exe`, `floe`, patched `discord_voice.node`) are executed by
  design. Larpcord verifies provenance and transport but cannot vouch for their code.
- `OSINTToolkit` and `VoiceServerInfo` still contact third-party services when used with a
  key or explicit action; they are user-initiated and disclosed.
- `webRtcLeakPrevent` was not exhaustively verified against its STUN/TURN list.
