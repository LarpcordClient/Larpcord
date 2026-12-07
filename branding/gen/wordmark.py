"""Wordmark renderer.

Takes the baked Quicksand outlines, flattens the quadratic curves, and fills the
polygons with an 8x supersampled scanline coverage test. Rendering from baked
data means the result is identical on every machine regardless of installed
fonts, and it is still true vector data at heart (the SVG export strokes/fills
the same contours).
"""

import numpy as np

from . import geom, palette
from .glyphs import CAP_HEIGHT, GLYPHS, UPM

TRACK = 32.0  # font units of extra spacing between letters


# --------------------------------------------------------------------------
# outline -> polygons
# --------------------------------------------------------------------------

def _flatten(contour, steps=12):
    """Turn a pen contour into a closed polygon in font units (y up).

    The baked data is already normalised: every 'Q' carries exactly one control
    point and one on-curve endpoint, so no implied-midpoint handling is needed.
    """
    pts, prev = [], None
    for cmd in contour:
        op = cmd[0]
        if op == "M":
            prev = tuple(cmd[1])
            pts.append(prev)
        elif op == "L":
            prev = tuple(cmd[1])
            pts.append(prev)
        elif op == "Q":
            b, c = tuple(cmd[1][0]), tuple(cmd[1][1])
            a = prev
            for i in range(1, steps + 1):
                t = i / steps
                u = 1 - t
                pts.append((u * u * a[0] + 2 * u * t * b[0] + t * t * c[0],
                            u * u * a[1] + 2 * u * t * b[1] + t * t * c[1]))
            prev = c
        elif op == "C":
            p0, p1, p2 = (tuple(a) for a in cmd[1])
            a = prev
            for i in range(1, steps + 1):
                t = i / steps
                u = 1 - t
                pts.append((
                    u**3 * a[0] + 3 * u * u * t * p0[0] + 3 * u * t * t * p1[0] + t**3 * p2[0],
                    u**3 * a[1] + 3 * u * u * t * p0[1] + 3 * u * t * t * p1[1] + t**3 * p2[1]))
            prev = p2
    return pts


def _advance(ch):
    return GLYPHS[ch]["adv"]


def polygons(text, track=TRACK):
    """All glyph contours as polygons, laid out left to right, y down.

    Font outlines are y-up with the baseline at 0; the renderer works y-down, so
    the vertical axis is negated here once and every consumer sees screen space.
    """
    polys = []
    x = 0.0
    for ch in text:
        g = GLYPHS[ch]
        for c in g["contours"]:
            poly = _flatten(c)
            polys.append([(p[0] + x, -p[1]) for p in poly])
        x += g["adv"] + track
    return polys, x - track if text else 0.0


# --------------------------------------------------------------------------
# scanline fill
# --------------------------------------------------------------------------

def fill(field, polys, sub=1):
    """Even-odd polygon fill onto the supersampled grid.

    Each contour is rasterised inside its own bounding box and then XOR-ed into
    the accumulator, which is exactly the even-odd rule: outer contours fill,
    counters punch holes. Bounding the work per contour keeps large wordmark
    canvases cheap.
    """
    from PIL import Image, ImageDraw

    h, w = field.h, field.w
    acc = None

    for poly in polys:
        if len(poly) < 3:
            continue
        dev = [((p[0] - field.u0()) * field.k, (p[1] - field.v0()) * field.k) for p in poly]
        xs = [p[0] for p in dev]
        ys = [p[1] for p in dev]
        x0 = max(0, int(np.floor(min(xs))) - 1)
        y0 = max(0, int(np.floor(min(ys))) - 1)
        x1 = min(w, int(np.ceil(max(xs))) + 2)
        y1 = min(h, int(np.ceil(max(ys))) + 2)
        if x1 <= x0 or y1 <= y0:
            continue

        im = Image.new("1", (x1 - x0, y1 - y0), 0)
        ImageDraw.Draw(im).polygon([(p[0] - x0, p[1] - y0) for p in dev], fill=1)
        tile = np.asarray(im, bool)

        if acc is None:
            acc = np.zeros((h, w), bool)
        acc[y0:y1, x0:x1] ^= tile

    if acc is None:
        return np.zeros((h, w), np.float32)
    return acc.astype(np.float32)


# --------------------------------------------------------------------------
# public
# --------------------------------------------------------------------------

def bbox(text, track=TRACK, pad_units=0.0):
    polys, width = polygons(text, track)
    xs = [p[0] for poly in polys for p in poly]
    ys = [p[1] for poly in polys for p in poly]
    return min(xs) - pad_units, min(ys) - pad_units, max(xs) + pad_units, max(ys) + pad_units


def render_text(canvas, text, color, pad=0.06, box=None, track=TRACK):
    """Draw `text` fitted into the canvas; returns the coverage mask."""
    polys, _ = polygons(text, track)
    bb = bbox(text, track)
    field = canvas.fit(bb, pad=pad, box=box)
    cov = fill(field, polys)
    canvas.paint(cov, color)
    return cov


def svg(text, color, size=None, pad=0.06, track=TRACK):
    """Vector wordmark: the real contours as filled paths, y down."""
    polys, width = polygons(text, track)
    x0, y0, x1, y1 = bbox(text, track)
    w, h = x1 - x0, y1 - y0
    moved = [[(p[0] - x0, p[1] - y0) for p in poly] for poly in polys]
    d = []
    for poly in moved:
        seg = [f"M {poly[0][0]:.2f} {poly[0][1]:.2f}"]
        for p in poly[1:]:
            seg.append(f"L {p[0]:.2f} {p[1]:.2f}")
        seg.append("Z")
        d.append(" ".join(seg))

    return "\n".join([
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.2f} {h:.2f}" '
        f'width="{size or int(w)}" height="{size or int(h)}" role="img" aria-label="{text}">',
        f'<path fill="{palette.hexof(color)}" fill-rule="evenodd" d="{" ".join(d)}"/>',
        "</svg>",
    ])
