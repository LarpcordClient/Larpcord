# Linux x86-64 GPUI integration — research notes

Goal: make `larpcord-phoenix` render its User Settings section (the Larpcord
page with plugin toggles) inside Discord Phoenix on Linux. This is the part of
the fork that is Windows/macOS-shaped and does not yet work on Linux.

Status: **research, not implemented.** Everything below was measured on
Phoenix `2.0.101586`, Linux x86-64. Do not encode guessed offsets; a wrong hook
writes into the wrong field of a live struct and crashes the client.

## What the current locator needs (`locate_gpui/div_switch.rs`)

From a `set-devmode` rodata reference it tries to produce:

- `caller_loc_va` — a `Location` load before `div_new`
- `div_new_va`, `div_flex_va`, `div_flex_col_va` — GPUI div constructors
- `switch_new_va` — `Switch::new`
- `switch_into_div_va` — `Switch::into_div`
- `switch_label_off`, `switch_desc_off` — `Option<SharedString>` field offsets
- `switch_on_change_off` — handler field offset

It assumes `Switch::label` / `description` / `on_change` exist as **separate
setter functions** and decodes the offsets from their bodies.

## What actually exists on 101586

- `set-devmode` rodata string: file offset `68917695`.
- Devmode builder: `0x10ea8ab4 .. 0x10ea9f85` (5329 bytes).
- `set-devmode` reference: `0x10ea94ca`.
- `Switch::new`: `0x10e3b07c` (493 bytes). It heap-allocates the Switch
  (allocator call at `0x10e3b124`) and returns a handle in `rax`.
- After `Switch::new`, the builder builds label/description as
  `Option<SharedString>` blobs on the stack and sets them on the handle **inline**.
  There are no separate setter functions.

The callees the old heuristic collects as "setters" are all destructors/drop
glue — verified by disassembly:

| address | size | what it is |
|---|---|---|
| `0x10d4cadf` | 81 | refcount dec, jmp to drop |
| `0x10d346ae` | 90 | refcount `lock xadd`, `_Unwind_Resume` |
| `0x10d4a408` | 432 | drop helper |
| `0x10d52456` | 141 | array-drop loop (`0x28` stride) |
| `0x10d37b71` | 55 | refcount + free |
| `0x10d36ab7` | 82 | drop + free |
| `0x10d4a5b8` | 275 | drop helper |

Observed Switch field stores in the builder (`rdx` = switch handle at that
point) are small scalar fields, not the strings:

```
[rdx+0x60] byte, [rdx+0x61] dword, [rdx+0x64] dword,
[rdx+0x6c] dword, [rdx+0x6f] dword, [rdx+0x73] byte,
[rdx+0x74] dword, [rdx+0x78] byte   ← checked/disabled/etc.
```

The label and description are wider `Option<SharedString>` writes (movups/mov)
into other offsets, and `on_change` is a handler/vtable pair.

## The Switch constructor changed shape (decompiler-confirmed)

Decompiling the builder range (RetDec, raw mode at `0x10ea8ab4`) shows the Switch
is built by **one monolithic call**, not a chain of setters:

```
Switch::new(ctx, label_ptr, label_len, v29, v32, &v21, 0, v29)   @ 0x10ea953f
Switch::new(ctx, label_ptr, label_len, v40, v38, v40, v40, &g1)  @ 0x10ea96e3
```

Eight arguments, with the label passed directly and the description / change
handler packed into the remaining ones. There is no `Switch::label(...)`,
`.description(...)`, `.on_change(...)` chain to find — the fields are supplied at
construction. That is why the locator finds no setter functions and why the
handle is never written through field offsets in the builder.

Implication for the port: the loader's Switch builder must be changed to call
this monolithic constructor with the right argument layout, instead of calling
`Switch::new` and then setting fields. The field offsets (`label_off`,
`desc_off`, `on_change_off`) become **argument slots** of `Switch::new`, and the
values are derived from its parameter order, not from stores.



1. The setters are inlined, so there is no function to decode.
2. The offsets live in a 5 KB function with the handle moved through several
   registers and stack slots.
3. Recovering them requires data-flow over the whole builder, which is what a
   decompiler does, not a pattern match.

## To finish (for the stable rewrite)

Options, in order of reliability:

1. **Decompiler-assisted layout recovery.** Load the build in Ghidra or rizin,
   find `Switch::new`, read the recovered struct type for the Switch, and record
   the label/description/on_change offsets per build. Encode them as a small
   table keyed by binary hash or build number.
2. **Self-test-verified constants.** For each targeted build, derive the offsets
   once, then assert them at load with a self-test (read a known switch the
   builder constructs, confirm the label string pointer decodes at that offset).
   Refuse to install if the self-test fails — same posture as `mana_theme`.
3. **Hook at the render layer instead of the builder.** Find the Switch render
   function (it reads the label to draw it) and express the locator in terms of
   that read, which is more stable than the constructor's inline stores.

Given Phoenix is early access and moves every few days, option 1 with a
per-build table plus option 2's self-test is the durable design. It is why this
documents addresses rather than hardcoding them.

## What already works on Linux (independent of GPUI)

- Loader injects into the Phoenix host process and the plugin engine registers
  plugins (`ld_preload`, `.init_array`).
- `access_gate`/`gateway`/`plugin_hooks` hook points resolve.
- The separate gate unlock (`phoenix-probe --unlock`) resolves and patches
  `client.access.read` across both the 101278 stub shape and the 101586
  double-call shape.
