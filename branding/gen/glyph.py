"""Hand-drawn wordmark letterforms.

Each glyph is a set of monoline strokes on a shared 20-unit cap height, drawn
with the same round-cap rasteriser the monogram uses. Nothing here depends on a
system font, so the wordmark is original artwork that renders identically on
every machine.
"""

import numpy as np

from . import geom
from .geom import arc, stroke

CAP = 20.0
XH = 20.0
W_STROKE = 3.4
TRACK = 3.2


def _L():
    return [dict(kind="poly", pts=[(0, 0), (0, CAP), (9.4, CAP)])], 9.4


def _A():
    return [
        dict(kind="poly", pts=[(0.9, CAP), (5.8, 0), (10.7, CAP)]),
        dict(kind="poly", pts=[(2.5, 13.2), (9.1, 13.2)]),
    ], 11.6


def _R():
    return [
        dict(kind="poly", pts=[(0, 0), (0, CAP)]),
        dict(kind="arc", c=(0, 5.6), r=(5.0, 5.6), a0=270.0, a1=450.0),
        dict(kind="poly", pts=[(4.3, 11.2), (9.3, CAP)]),
    ], 10.2


def _P():
    return [
        dict(kind="poly", pts=[(0, 0), (0, CAP)]),
        dict(kind="arc", c=(0, 5.7), r=(5.1, 5.7), a0=270.0, a1=450.0),
    ], 10.0


def _C():
    return [dict(kind="arc", c=(5.7, 10.0), r=(5.7, 10.0), a0=31.0, a1=329.0)], 11.4


def _O():
    return [dict(kind="arc", c=(5.8, 10.0), r=(5.8, 10.0), a0=0.0, a1=360.0)], 11.6


def _D():
    return [
        dict(kind="poly", pts=[(0, 0), (0, CAP)]),
        dict(kind="arc", c=(0, 10.0), r=(6.0, 10.0), a0=270.0, a1=450.0),
    ], 10.0


def _I():
    return [dict(kind="poly", pts=[(0.6, 0), (0.6, CAP)])], 1.2


GLYPHS = {
    "L": _L, "A": _A, "R": _R, "P": _P, "C": _C, "O": _O, "D": _D,
}

_cache = {}


def layout(text, track=TRACK):
    """Return (strokes, width) with every glyph positioned along the baseline."""
    strokes = []
    x = 0.0
    for ch in text:
        entry = _cache.get(ch)
        if entry is None:
            entry = _cache[ch] = GLYPHS[ch]()
        glyph, gw = entry
        for s in glyph:
            if s["kind"] == "poly":
                strokes.append(dict(kind="poly",
                                    pts=[(p[0] + x, p[1]) for p in s["pts"]]))
            else:
                strokes.append(dict(kind="arc",
                                    c=(s["c"][0] + x, s["c"][1]),
                                    r=s["r"], a0=s["a0"], a1=s["a1"]))
        x += gw + track
    return strokes, (x - track if text else 0.0)


def mask(field, strokes, w=W_STROKE):
    out = None
    for s in strokes:
        if s["kind"] == "poly":
            m = stroke(field, s["pts"], w)
        else:
            m = arc(field, s["c"], s["r"][0], s["a0"], s["a1"], w)
        out = m if out is None else np.maximum(out, m)
    return out


def bbox(strokes, w=W_STROKE):
    h = w / 2.0
    xs, ys = [], []
    import math
    for s in strokes:
        if s["kind"] == "poly":
            xs += [p[0] for p in s["pts"]]
            ys += [p[1] for p in s["pts"]]
        else:
            cx, cy = s["c"]
            rx, ry = s["r"]
            lo, hi = s["a0"], s["a1"]
            for k in range(4):
                a = 90.0 * k
                if (a - lo) % 360.0 <= (hi - lo):
                    xs.append(cx + rx * math.cos(math.radians(a)))
                    ys.append(cy + ry * math.sin(math.radians(a)))
    return min(xs) - h, min(ys) - h, max(xs) + h, max(ys) + h


def svg_paths(strokes, w=W_STROKE):
    """Path data per stroke, for the vector export."""
    out = []
    for s in strokes:
        if s["kind"] == "poly":
            d = "M " + " L ".join(f"{p[0]:.2f} {p[1]:.2f}" for p in s["pts"])
            out.append(d)
        else:
            import math
            cx, cy = s["c"]
            rx, ry = s["r"]
            a0, a1 = s["a0"], s["a1"]
            p0 = (cx + rx * math.cos(math.radians(a0)), cy + ry * math.sin(math.radians(a0)))
            p1 = (cx + rx * math.cos(math.radians(a1)), cy + ry * math.sin(math.radians(a1)))
            sweep = 1 if (a1 - a0) > 0 else 0
            large = 1 if abs(a1 - a0) > 180.0 else 0
            if abs(a1 - a0) >= 359.999:
                # full circle: two half arcs, SVG cannot do it in one
                q0 = (cx + rx * math.cos(math.radians(a0 + 180)),
                      cy + ry * math.sin(math.radians(a0 + 180)))
                out.append(
                    f"M {p0[0]:.2f} {p0[1]:.2f} A {rx:.2f} {ry:.2f} 0 1 1 "
                    f"{q0[0]:.2f} {q0[1]:.2f} A {rx:.2f} {ry:.2f} 0 1 1 "
                    f"{p0[0]:.2f} {p0[1]:.2f}")
            else:
                out.append(
                    f"M {p0[0]:.2f} {p0[1]:.2f} A {rx:.2f} {ry:.2f} 0 {large} {sweep} "
                    f"{p1[0]:.2f} {p1[1]:.2f}")
    return out
