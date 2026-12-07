#!/usr/bin/env python3
"""Larpcord brand asset generator.

    python3 larpcord-logo.py              # export the chosen set
    python3 larpcord-logo.py --concepts   # render the option gallery
    python3 larpcord-logo.py --all        # both

The mark is an LC ligature: one L-spine carrying an open C, with the counter
left clear so the two letters stay legible. Everything is drawn as analytic
vector geometry and supersampled, so shapes are clean at every size instead of
being pixel art scaled around.

Requires Pillow and numpy.
"""

import argparse
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from gen import concepts, export, palette, showroom  # noqa: E402

# Which construction becomes the shipped identity.
CHOSEN = "a-spine"

SIZES = (16, 32, 48, 64, 128, 256, 512)
AVATAR_SIZES = (64, 128, 256, 512)


# --------------------------------------------------------------------------
# chosen set
# --------------------------------------------------------------------------

def build_chosen(out=HERE):
    concept = concepts.CONSTRUCTIONS[CHOSEN]

    export.icon(192, concept).save(os.path.join(out, "larpcord-icon.png"))
    for s in SIZES:
        export.icon(s, concept).save(os.path.join(out, f"larpcord-icon-{s}.png"))

    export.avatar(512, ss=3).save(os.path.join(out, "larpcord-avatar.png"))
    for s in AVATAR_SIZES:
        export.avatar(s, ss=max(3, export._ss_for(s))).save(
            os.path.join(out, f"larpcord-avatar-{s}.png"))

    banner = export.banner(concept)
    banner.save(os.path.join(out, "larpcord-banner.png"))
    for m, name in ((2, "@2x"), (4, "@4x")):
        big = export.banner(concept, ss=max(2, 4 // m))
        big = big.resize((banner.width * m, banner.height * m), _lanczos())
        big.save(os.path.join(out, f"larpcord-banner{name}.png"))

    for name, bg in (("dark", (22, 16, 30, 255)), ("light", (246, 245, 250, 255))):
        export.banner(concept, ss=3).save_on = None
        img = export.banner(concept, ss=3)
        on = _on_bg(img, bg)
        on.save(os.path.join(out, f"larpcord-banner-{name}.png"))

    _write_svgs(out, concept)
    _write_favicon(out, concept)
    _write_ico(out, concept)
    print(f"exported the chosen set ({CHOSEN}) -> {out}")


def _lanczos():
    from PIL import Image
    return Image.LANCZOS


def _on_bg(img, bg):
    from PIL import Image
    base = Image.new("RGBA", img.size, bg)
    base.alpha_composite(img)
    return base


def _write_svgs(out, concept):
    from gen import monogram, wordmark

    geo = monogram.geometry(concept)
    with open(os.path.join(out, "larpcord-mark.svg"), "w", encoding="utf-8") as fh:
        fh.write(monogram.svg(geo, palette.CREAM, palette.VIOLET, size=512))
    with open(os.path.join(out, "larpcord-wordmark.svg"), "w", encoding="utf-8") as fh:
        fh.write(wordmark.svg("LARPCORD", palette.CREAM, size=760))
    with open(os.path.join(out, "larpcord-mark-plum.svg"), "w", encoding="utf-8") as fh:
        fh.write(monogram.svg(geo, palette.PLUM_DEEP, palette.VIOLET_LO, size=512))


def _write_favicon(out, concept):
    export.icon(32, concept).save(os.path.join(out, "favicon-32.png"))


def _write_ico(out, concept):
    from PIL import Image
    frames = [export.icon(s, concept) for s in (16, 32, 48)]
    frames[0].save(os.path.join(out, "favicon.ico"), format="ICO",
                   sizes=[(16, 16), (32, 32), (48, 48)])


# --------------------------------------------------------------------------
# gallery
# --------------------------------------------------------------------------

GALLERY_ORDER = [
    ("tiles", "App tile, four constructions x four treatments",
     "The mark on the real app tile. Judge silhouette first, colour second."),
    ("marks", "Bare marks",
     "No plate. Left column sits on dark surfaces, right column on light."),
    ("lockups", "Wordmark lockups",
     "Mark and hand-set wordmark together. The banner adds the raccoon."),
]


def build_gallery(out=os.path.join(HERE, "options")):
    os.makedirs(out, exist_ok=True)
    items = {"tiles": [], "marks": [], "lockups": []}

    for kind, entries in (("tiles", concepts.tiles()),
                          ("marks", concepts.marks()),
                          ("lockups", concepts.lockups())):
        for e in entries:
            d = os.path.join(out, e["id"])
            os.makedirs(d, exist_ok=True)
            img = e["fn"]()
            img.save(os.path.join(d, "512.png"))

            rec = dict(id=e["id"], label=e["label"],
                       img=f"options/{e['id']}/512.png",
                       light=(kind == "marks" and e["id"].endswith("-mark-plum")),
                       icon=(kind == "tiles"),
                       wide=(kind == "lockups"))

            if kind == "tiles":
                concept = concepts.CONSTRUCTIONS[e["group"]]
                for s in (16, 32, 48, 64):
                    export.icon(s, concept).save(os.path.join(d, f"s-{s}.png"))
                rec["sizes"] = [16, 32, 48, 64]
                rec["sizes_base"] = f"options/{e['id']}/s"
            items[kind].append(rec)

    groups = [(title, note, items[key]) for key, title, note in GALLERY_ORDER]
    rows = [
        ("violet", palette.hexof(palette.VIOLET)),
        ("violet hi", palette.hexof(palette.VIOLET_HI)),
        ("violet lo", palette.hexof(palette.VIOLET_LO)),
        ("cream", palette.hexof(palette.CREAM)),
        ("plum", palette.hexof(palette.PLUM)),
        ("plum deep", palette.hexof(palette.PLUM_DEEP)),
    ]
    path = showroom.write(os.path.join(HERE, "showroom.html"), groups, rows)
    print(f"rendered {sum(len(v) for v in items.values())} concepts -> {path}")
    return path


def main(argv=None):
    ap = argparse.ArgumentParser(description="Generate Larpcord brand assets.")
    ap.add_argument("--concepts", action="store_true", help="render the option gallery")
    ap.add_argument("--all", action="store_true", help="gallery and chosen set")
    args = ap.parse_args(argv)

    if args.all:
        build_gallery()
        build_chosen()
    elif args.concepts:
        build_gallery()
    else:
        build_chosen()


if __name__ == "__main__":
    main()
