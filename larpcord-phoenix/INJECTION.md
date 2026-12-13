# Injection verification

Tested on Linux x86-64, Phoenix `2.0.101586`.

## Result

Injection works. `liblarpcord.so` is mapped into the live Phoenix process and the
loader bootstraps inside it:

```
larpcord loader initialized (os=linux, arch=x86_64, safe_mode=false, sha=...)
plugins: lazy boot complete (180 native plugins registered, 11 active, 169 skipped with 0 hooks)
```

The client runs normally; no crash. Hook subsystems that cannot locate their
targets fail one at a time and are skipped, and a toast reports which ones.

## Signature scan of the same binary

`larpcord check` on the file:

| Subsystem | File scan |
|---|---|
| gateway | OK |
| settings | OK (partial: section/click/heading nulls) |
| mana_theme | OK (partial: semantic get/get_mut null) |
| fake_nitro | OK |
| plugin_hooks | OK |
| access_gate | ERR: no code references resolved |
| gpui | ERR: set-devmode reference not found |

At runtime the loader reported `access_gate`, `settings`, `mana_theme`, and
`fake_nitro` failed to install. File-scan and runtime disagree for `settings`,
`mana_theme`, and `fake_nitro`: the file scan found partial matches, the runtime
did not install. The runtime path loaded cached signatures (schema v24) keyed by
the binary hash, so a stale or partially-valid cache is a likely cause and is
worth checking before assuming the locators are wrong.

## What this means

- The loader is stable and safe to inject: it degrades, it does not crash.
- Full feature coverage on a given Phoenix build depends on the locators
  matching that build. `2.0.101586` moved the access-gate and gpui anchors and
  changed enough of the settings/theme code that the runtime install skipped them.
- The access gate is separately patchable by `phoenix-probe --unlock`, but its
  stub/read shape also changed on `2.0.101586` and needs a locator update.

## Next

1. Explain the cache/scan discrepancy, then update the locators for `2.0.101586`:
   access gate, User Settings anchors, ManaTheme `SemanticColors`, FakeNitro.
2. Re-run `check` and a live launch to confirm all subsystems report Active.
