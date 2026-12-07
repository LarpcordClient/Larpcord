"""Registry of every variant the gallery renders."""

from . import export, palette

# construction ids map to monogram.geometry(concept)
CONSTRUCTIONS = {
    "a-spine": "a",
    "b-interlock": "b",
    "c-studio": "c",
    "d-wide": "d",
}

TREATMENTS = ["duotone", "mono-cream", "mono-violet", "reverse"]


def tiles():
    """Concept x treatment matrix of app-tile icons."""
    out = []
    for name, concept in CONSTRUCTIONS.items():
        out.append(dict(
            id=f"{name}-duotone", group=name, label="Duotone",
            fn=lambda c=concept: export.icon(512, c),
        ))
        out.append(dict(
            id=f"{name}-cream", group=name, label="Cream on plum",
            fn=lambda c=concept: export.icon(512, c, l_color=palette.CREAM,
                                             c_color=palette.CREAM),
        ))
        out.append(dict(
            id=f"{name}-violet", group=name, label="Violet on plum",
            fn=lambda c=concept: export.icon(512, c, l_color=palette.VIOLET,
                                             c_color=palette.VIOLET),
        ))
        out.append(dict(
            id=f"{name}-reverse", group=name, label="Plum on violet",
            fn=lambda c=concept: _reverse_tile(c),
        ))
    return out


def _reverse_tile(concept):
    """Violet plate with the mark knocked out in plum."""
    from .geom import Canvas

    cv = Canvas(512, 512, 4)
    export.plate(cv, top=palette.VIOLET_HI, bottom=palette.VIOLET_LO, ring=False)
    return _knockout(cv, concept)


def _knockout(cv, concept):
    from . import monogram
    geo = monogram.geometry(concept)
    export.paint_mark(cv, geo, palette.PLUM_DEEP, palette.PLUM, pad=0.215)
    return cv.image()


def marks():
    """Transparent marks for README / site use."""
    out = []
    for name, concept in CONSTRUCTIONS.items():
        out.append(dict(id=f"{name}-mark", group=name, label="Bare (dark surfaces)",
                        fn=lambda c=concept: _mark_on(c, palette.CREAM, palette.VIOLET)))
        out.append(dict(id=f"{name}-mark-plum", group=name, label="Bare (light surfaces)",
                        fn=lambda c=concept: _mark_on(c, palette.PLUM_DEEP, palette.VIOLET_LO)))
    return out


def _mark_on(concept, l_color, c_color):
    img = export.mark(512, concept, l_color=l_color, c_color=c_color)
    from PIL import Image
    bg = Image.new("RGBA", img.size, (0, 0, 0, 0))
    bg.alpha_composite(img)
    return bg


def lockups():
    out = []
    for name, concept in CONSTRUCTIONS.items():
        out.append(dict(id=f"{name}-inline", group=name, label="Inline lockup",
                        fn=lambda c=concept: export.lockup_inline(c)))
        out.append(dict(id=f"{name}-stacked", group=name, label="Stacked lockup",
                        fn=lambda c=concept: export.lockup_stacked(c)))
        out.append(dict(id=f"{name}-banner", group=name, label="Banner with mascot",
                        fn=lambda c=concept: export.banner(c)))
    return out
