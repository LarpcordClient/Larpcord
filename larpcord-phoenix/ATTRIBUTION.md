# Attribution

This client is a fork of **Phencord**, a native Rust mod for Discord Phoenix.

- Original project: https://github.com/aerosstube/phencord
- Original author: aerosstube
- Original license: MIT (see `LICENSE`)

The upstream code is used and modified under the MIT License. The original
copyright notice is preserved in `LICENSE`, as MIT requires. Larpcord's own
changes are additionally copyrighted by Empester and Larpcord contributors.

Architectural reference (studied, not copied): **Sunbird**
(https://github.com/sunbird-tools/sunbird), licensed under EUPL-1.2. Sunbird is
copyleft; no Sunbird source is included here. Its published design — an
`LD_PRELOAD` loader, a QuickJS plugin runtime, and string/shape-based locators —
informed decisions only.

## What was changed in this fork

- All `phencord` crate, package, library, and symbol names renamed to `larpcord`.
- Repository, updater, and release URLs repointed to `LarpcordClient/Larpcord`.
- User-facing branding changed from Phencord to Larpcord.
- License updated to record the Larpcord modifications alongside the original.

## Licensing note

"Owned by you" means you own your modifications and may license the combined
work as you choose. You may not claim authorship of, or remove, the original
Phencord copyright — MIT requires that notice to be kept.
