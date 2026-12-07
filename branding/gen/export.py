"""Asset assembly: plates, size ladders, lockups, contact sheet, SVG files."""

from PIL import Image

from . import geom, mascot, monogram, palette, wordmark
from .geom import Canvas, arc, stroke

WORDS = "LARPCORD"


# --------------------------------------------------------------------------
# plates
# --------------------------------------------------------------------------

def plate(cv, radius_frac=0.235, top=None, bottom=None, ring=True):
    """Rounded app-tile background: plum gradient with a hairline inner rim."""
    top = palette.PLUM_EDGE if top is None else top
    bottom = palette.PLUM_DEEP if bottom is None else bottom
    w, h = cv.n
    r = min(w, h) * radius_frac
    field = Canvas._unit_field(cv)
    cv.paint(geom.rrect(field, 0, 0, w, h, r), _grad_rgb(cv, top, bottom))

    if ring and r > 2:
        inset = max(1.0, min(w, h) * 0.006)
        rim = geom.subtract(
            geom.rrect(field, inset, inset, w - inset, h - inset, r - inset),
            geom.rrect(field, inset * 2.4, inset * 2.4, w - inset * 2.4, h - inset * 2.4,
                       max(0.0, r - inset * 2.4)))
        cv.paint(rim * 0.5, (255, 255, 255))


def circle_plate(cv, top=None, bottom=None):
    top = palette.PLUM_EDGE if top is None else top
    bottom = palette.PLUM_DEEP if bottom is None else bottom
    w, h = cv.n
    field = Canvas._unit_field(cv)
    m = geom.ellipse(field, (w / 2.0, h / 2.0), w / 2.0, h / 2.0)
    cv.paint(m, _grad_rgb(cv, top, bottom))


def _grad_rgb(cv, top, bottom):
    import numpy as np
    h = cv.n[1]
    f = (np.arange(h, dtype=np.float32) / max(1, h - 1))[:, None]
    top = np.asarray(top, np.float32)
    bottom = np.asarray(bottom, np.float32)
    ramp = top[None, :] * (1 - f) + bottom[None, :] * f
    return np.broadcast_to(ramp[:, None, :], (h, cv.n[0], 3))


# --------------------------------------------------------------------------
# the mark on a canvas
# --------------------------------------------------------------------------

def paint_mark(cv, geo, l_color, c_color, pad=0.05, box=None, scale=None, anchor=None):
    bb = monogram.bbox(geo)
    if scale is not None:
        field = cv.fit_units(bb, scale, anchor)
    else:
        field = cv.fit(bb, pad=pad, box=box)
    cv.paint(arc(field, geo["C"]["c"], geo["C"]["r"], geo["C"]["a0"], geo["C"]["a1"],
                 geo["w"]), c_color)
    cv.paint(stroke(field, geo["L"], geo["w"]), l_color)
    return field


def weight_for(size):
    if size <= 32:
        return monogram.W_MICRO
    if size <= 64:
        return monogram.W_BOLD
    return monogram.W_DISPLAY


# --------------------------------------------------------------------------
# primitives
# --------------------------------------------------------------------------

def icon(size, concept="a", weight=None, ss=None, pad=None, radius=0.235,
         l_color=None, c_color=None):
    """App icon: monogram on a rounded tile.

    Small sizes get a tighter pad and a heavier stroke so the mark still fills
    the tile and reads at 16px instead of floating in the middle.
    """
    ss = ss or _ss_for(size)
    if pad is None:
        pad = 0.215 if size >= 64 else (0.14 if size >= 32 else 0.10)
    cv = Canvas(size, size, ss)
    plate(cv, radius_frac=radius)
    geo = monogram.geometry(concept, weight or weight_for(size))
    paint_mark(cv, geo, l_color or palette.CREAM, c_color or palette.VIOLET, pad=pad)
    return cv.image()


def mark(size, concept="a", weight=None, ss=None, pad=0.03,
         l_color=None, c_color=None):
    """Transparent monogram, no plate."""
    ss = ss or _ss_for(size)
    cv = Canvas(size, size, ss)
    geo = monogram.geometry(concept, weight or weight_for(size))
    paint_mark(cv, geo, l_color or palette.CREAM, c_color or palette.VIOLET, pad=pad)
    return cv.image()


def avatar(size, ss=None):
    """Discord server icon: circular plum badge with the raccoon."""
    ss = ss or _ss_for(size)
    cv = Canvas(size, size, ss)
    circle_plate(cv)
    mascot.draw(cv, pad=0.12)
    return cv.image()


def _ss_for(size):
    if size <= 24:
        return 16
    if size <= 64:
        return 10
    if size <= 192:
        return 6
    return 4


# --------------------------------------------------------------------------
# lockups
# --------------------------------------------------------------------------

def lockup_inline(concept="a", word=WORDS, px_per_unit=22.0, ss=4,
                  mark_frac=1.0, gap_frac=0.28, pad_frac=0.06):
    """Mark and wordmark side by side, sharing one optical baseline."""
    geo = monogram.geometry(concept)
    mb = monogram.bbox(geo)
    mh, mw = mb[3] - mb[1], mb[2] - mb[0]

    wb = wordmark.bbox(word)
    wh, ww = wb[3] - wb[1], wb[2] - wb[0]

    word_h = mh * 0.56
    word_w = ww * (word_h / wh)
    gap = mh * gap_frac
    group_w = mw + gap + word_w

    cv = Canvas(int(round(group_w * px_per_unit)) + 80,
                int(round(mh * px_per_unit)) + 80, ss)

    u = px_per_unit * cv.ss
    ox = (cv.n[0] - group_w * u) / 2.0 - mb[0] * u
    oy = (cv.n[1] - mh * u) / 2.0 - mb[1] * u

    paint_mark(cv, geo, palette.CREAM, palette.VIOLET, scale=u,
               anchor=(ox + (mb[0] + mw / 2.0) * u, oy + (mb[1] + mh / 2.0) * u))

    wx0 = ox + (mb[0] + mw + gap) * u
    wy = oy + (mb[1] + mh / 2.0) * u
    wordmark.render_text(cv, word, palette.CREAM,
                         box=(wx0, wy - word_h * u / 2.0,
                              wx0 + word_w * u, wy + word_h * u / 2.0))

    img = geom.trim(cv.image(), 0)
    return geom.canvas_fit(img, ratio=None, pad=int(round(min(img.size) * pad_frac)))


def lockup_stacked(concept="a", word=WORDS, px_per_unit=20.0, ss=4, pad_frac=0.08):
    """Mark above, wordmark below, both centred."""
    geo = monogram.geometry(concept)
    mb = monogram.bbox(geo)
    mh, mw = mb[3] - mb[1], mb[2] - mb[0]

    wb = wordmark.bbox(word)
    wh, ww = wb[3] - wb[1], wb[2] - wb[0]

    word_h = mh * 0.52
    word_w = ww * (word_h / wh)
    gap_y = mh * 0.30
    width = max(mw, word_w)
    total_h = mh + gap_y + word_h

    cv = Canvas(int(round(width * px_per_unit)) + 100,
                int(round(total_h * px_per_unit)) + 100, ss)

    u = px_per_unit * cv.ss
    ox = (cv.n[0] - width * u) / 2.0
    oy = (cv.n[1] - total_h * u) / 2.0

    paint_mark(cv, geo, palette.CREAM, palette.VIOLET, scale=u,
               anchor=(ox + width * u / 2.0, oy + mh * u / 2.0))

    wy0 = oy + (mh + gap_y) * u
    wordmark.render_text(cv, word, palette.CREAM,
                         box=(ox + (width - word_w) * u / 2.0, wy0,
                              ox + (width + word_w) * u / 2.0, wy0 + word_h * u))

    img = geom.trim(cv.image(), 0)
    return geom.canvas_fit(img, ratio=None, pad=int(round(min(img.size) * pad_frac)))


def banner(concept="a", word=WORDS, ratio=2.0, ss=4, mascot_on=True, pad_frac=0.055):
    """README banner: mark, wordmark, and the raccoon perched on the C.

    Everything is laid out in the monogram's 24-unit design space, so the two
    coordinate systems cannot drift apart. The canvas is trimmed to the artwork
    afterwards and re-padded to the target aspect.
    """
    geo = monogram.geometry(concept)
    mb = monogram.bbox(geo)
    mh, mw = mb[3] - mb[1], mb[2] - mb[0]

    wb = wordmark.bbox(word)
    wh, ww = wb[3] - wb[1], wb[2] - wb[0]

    # wordmark height in *mark units*, then the equivalent design-unit scale
    word_h = mh * 0.56
    word_scale = word_h / wh
    word_w = ww * word_scale
    gap = mh * 0.22

    group_w = mw + gap + word_w
    group_h = mh

    # the raccoon sits above the mark, so the canvas needs headroom for it
    headroom = mh * 0.62 if mascot_on else 0.0

    px_per_unit = 26.0
    margin = 60
    cv = Canvas(int(round(group_w * px_per_unit)) + margin * 2,
                int(round((group_h + headroom) * px_per_unit)) + margin * 2, ss)

    # every drawing call works in supersampled device pixels
    u = px_per_unit * cv.ss
    ox = (cv.n[0] - group_w * u) / 2.0 - mb[0] * u
    oy = (cv.n[1] - (group_h + headroom) * u) / 2.0 - mb[1] * u + headroom * u

    paint_mark(cv, geo, palette.CREAM, palette.VIOLET, scale=u,
               anchor=(ox + (mb[0] + mw / 2.0) * u, oy + (mb[1] + mh / 2.0) * u))

    wx0 = ox + (mb[0] + mw + gap) * u
    wy = oy + (mb[1] + mh / 2.0) * u
    wordmark.render_text(cv, word, palette.CREAM,
                         box=(wx0, wy - word_h * u / 2.0,
                              wx0 + word_w * u, wy + word_h * u / 2.0))

    if mascot_on:
        c = geo["C"]
        top_y = c["c"][1] - c["r"] - geo["w"] / 2.0
        px = ox + c["c"][0] * u
        py = oy + top_y * u
        size = mh * u * 0.60
        # chin rests on the C: centre the raccoon half a size above the edge
        mascot.draw(cv, box=(px - size / 2.0, py - size, px + size / 2.0, py),
                    pad=0.0, fit_height=size,
                    anchor=(px, py - size / 2.0))

    img = geom.trim(cv.image(), 0)
    img = geom.canvas_fit(img, ratio=ratio, pad=int(round(min(img.size) * pad_frac)))
    return img


# --------------------------------------------------------------------------
# contact sheet
# --------------------------------------------------------------------------

def strip(img, sizes, bg=(20, 16, 31, 255)):
    """One image at several sizes in a row, for judging small-size legibility."""
    tiles = [img.resize((s, s), Image.LANCZOS) for s in sizes]
    w = sum(t.width for t in tiles) + 8 * (len(tiles) + 1)
    h = max(t.height for t in tiles) + 16
    sheet = Image.new("RGBA", (w, h), bg)
    x = 8
    for t in tiles:
        sheet.alpha_composite(t, (x, (h - t.height) // 2))
        x += t.width + 8
    return sheet
