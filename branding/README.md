# Larpcord branding

The mark is a pixel-art `LC` monogram with a raccoon perched on the top edge.
Everything is generated from `larpcord-logo.py`, so colours, sizes and the
mascot can all be changed and re-exported.

```sh
python3 larpcord-logo.py
```

Requires Pillow. Shapes are rasterised at native resolution with a fixed
palette and no anti-aliasing, so every size stays crisp.

## Files

| File | Use |
| --- | --- |
| `larpcord-banner.png` / `@2x` / `@4x` | README header, about screen (transparent) |
| `larpcord-banner-dark.png` / `-light.png` | pre-composited for dark / light surfaces |
| `larpcord-icon.png` (192px) + `larpcord-icon-{16,32,48,64,128,256,512}.png` | app / taskbar / favicon |
| `larpcord-avatar.png` + `larpcord-avatar-{64,128,256,512}.png` | Discord server icon |

The icon is the monogram alone so it survives small sizes; the raccoon lives in
the banner and avatar.

## Palette

| Colour | Hex | Role |
| --- | --- | --- |
| Violet | `#8D6EF5` | front letter |
| Paper | `#F3EEFE` | back letter |
| Inner shadow | `#2A1C44` | keylines, extrusion |
| Tail bands | `#261D3E` / `#B09EE0` | raccoon tail |
