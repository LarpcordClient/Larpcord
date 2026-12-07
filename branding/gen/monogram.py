"""The Larpcord mark: an LC ligature.

The L is a spine and a foot. The C is an open ring whose *opening faces right*
(a C opens to the right), and whose lower-left arc grows out of the L's foot, so
the two letters are one continuous form.

Coordinates are in a 24 x 24 design box, y down. Angles are degrees, y-down,
so positive angles rotate clockwise on screen.
"""

from . import geom
from .geom import arc, stroke

UNIT = 24.0

W_DISPLAY = 3.5
W_BOLD = 4.3
W_MICRO = 5.4


def geometry(concept="a", weight=W_DISPLAY):
    """Build a construction.

    C is given as: centre, radius, and the gap (the opening) as a direction
    `face` plus a `gap` width in degrees. The arc is everything except the gap.
    """
    w = weight

    def C(c, r, face, gap):
        a0 = face + gap / 2.0
        return dict(c=c, r=r, a0=a0, a1=a0 + 360.0 - gap)

    if concept == "a":
        # C grows out of the foot; gap opens up-right
        L = [(6.6, 4.0), (6.6, 17.5), (11.4, 17.5)]
        c = C((14.5, 13.3), 5.8, face=-6.0, gap=84.0)

    elif concept == "b":
        # deeper interlock: the foot runs further into the C's lower arc
        L = [(6.4, 3.8), (6.4, 17.2), (13.0, 17.2)]
        c = C((13.6, 12.9), 6.2, face=6.0, gap=74.0)

    elif concept == "c":
        # studio C: tall, mostly closed, foot just kisses it
        L = [(6.3, 3.8), (6.3, 17.0), (10.6, 17.0)]
        c = C((13.9, 12.4), 6.6, face=10.0, gap=68.0)

    elif concept == "d":
        # wide and open, more air
        L = [(6.6, 4.2), (6.6, 17.8), (10.8, 17.8)]
        c = C((15.0, 13.4), 5.4, face=-14.0, gap=100.0)

    else:
        raise ValueError(f"unknown concept {concept!r}")

    return dict(concept=concept, L=L, C=c, w=w)


# --------------------------------------------------------------------------
# bounds
# --------------------------------------------------------------------------

def bbox(geo):
    import math

    pts = list(geo["L"])
    c = geo["C"]
    lo, hi = c["a0"], c["a1"]
    for k in range(4):
        a = 90.0 * k
        if (a - lo) % 360.0 <= (hi - lo):
            pts.append((c["c"][0] + c["r"] * math.cos(math.radians(a)),
                        c["c"][1] + c["r"] * math.sin(math.radians(a))))
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    h = geo["w"] / 2.0
    return min(xs) - h, min(ys) - h, max(xs) + h, max(ys) + h


def masks(canvas, geo, pad=0.08, scale=1.0, box=None, anchor=None):
    bb = bbox(geo)
    if anchor is not None:
        field = canvas.fit_units(bb, canvas.n[0] / UNIT * scale, anchor)
    else:
        field = canvas.fit(bb, pad=pad, box=box)
    c = geo["C"]
    c_mask = arc(field, c["c"], c["r"], c["a0"], c["a1"], geo["w"])
    l_mask = stroke(field, geo["L"], geo["w"])
    return field, l_mask, c_mask


def render(canvas, geo, l_color, c_color, pad=0.08, box=None):
    _, l_mask, c_mask = masks(canvas, geo, pad=pad, box=box)
    canvas.paint(c_mask, c_color)
    canvas.paint(l_mask, l_color)
    return l_mask, c_mask


# --------------------------------------------------------------------------
# svg
# --------------------------------------------------------------------------

def _fmt(v):
    s = f"{v:.3f}".rstrip("0").rstrip(".")
    return s or "0"


def _hex(c):
    return "#%02X%02X%02X" % tuple(int(round(x)) for x in c[:3])


def svg(geo, l_color, c_color, size=512):
    import math

    x0, y0, x1, y1 = bbox(geo)
    bw, bh = x1 - x0, y1 - y0
    side = max(bw, bh)
    ox = (side - bw) / 2.0 - x0
    oy = (side - bh) / 2.0 - y0

    c = geo["C"]
    w = geo["w"]
    p0 = (c["c"][0] + c["r"] * math.cos(math.radians(c["a0"])),
          c["c"][1] + c["r"] * math.sin(math.radians(c["a0"])))
    p1 = (c["c"][0] + c["r"] * math.cos(math.radians(c["a1"])),
          c["c"][1] + c["r"] * math.sin(math.radians(c["a1"])))
    large = 1 if (c["a1"] - c["a0"]) > 180.0 else 0

    ld = "M " + " L ".join(f"{_fmt(p[0])} {_fmt(p[1])}" for p in geo["L"])
    cd = (f"M {_fmt(p0[0])} {_fmt(p0[1])} A {_fmt(c['r'])} {_fmt(c['r'])} 0 "
          f"{large} 1 {_fmt(p1[0])} {_fmt(p1[1])}")

    return "\n".join([
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {_fmt(side)} {_fmt(side)}" '
        f'width="{size}" height="{size}" role="img" aria-label="Larpcord">',
        f'<g transform="translate({_fmt(ox)} {_fmt(oy)})" fill="none" stroke-width="{_fmt(w)}" '
        f'stroke-linecap="round" stroke-linejoin="round">',
        f'<path d="{cd}" stroke="{_hex(c_color)}"/>',
        f'<path d="{ld}" stroke="{_hex(l_color)}"/>',
        "</g></svg>",
    ])
