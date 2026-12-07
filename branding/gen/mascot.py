"""The Larpcord raccoon.

Every silhouette is a hand-authored bezier path in a 100 x 100 design box, so the
character has deliberate curves instead of stacked primitives. The head is an
egg with a soft cheek, the mask is a single band that dips at the bridge and
tapers to points at the temples, and the tail is one tapered S-curve behind the
head with stripe bands cut across it.
"""

import math

import numpy as np

from . import geom, palette
from .geom import bezier_path, disc, ellipse, stroke

# --------------------------------------------------------------------------
# silhouettes (100 x 100 box)
# --------------------------------------------------------------------------

HEAD_PATH = [
    ("M", (50.0, 21.0)),
    ("C", (69.0, 21.0), (79.5, 32.5), (79.5, 50.5)),
    ("C", (79.5, 64.0), (73.0, 74.0), (63.0, 79.5)),
    ("C", (57.5, 82.5), (42.5, 82.5), (37.0, 79.5)),
    ("C", (27.0, 74.0), (20.5, 64.0), (20.5, 50.5)),
    ("C", (20.5, 32.5), (31.0, 21.0), (50.0, 21.0)),
    ("Z",),
]

EAR_L = [
    ("M", (33.4, 27.0)),
    ("C", (25.0, 17.0), (16.5, 15.5), (14.2, 22.5)),
    ("C", (12.0, 29.5), (16.8, 38.0), (24.6, 41.2)),
    ("Z",),
]

EAR_R = [
    ("M", (66.6, 27.0)),
    ("C", (75.0, 17.0), (83.5, 15.5), (85.8, 22.5)),
    ("C", (88.0, 29.5), (83.2, 38.0), (75.4, 41.2)),
    ("Z",),
]

EAR_IN_L = [
    ("M", (30.0, 25.6)),
    ("C", (24.4, 19.6), (19.6, 19.4), (18.2, 23.6)),
    ("C", (17.0, 27.8), (20.0, 33.2), (24.8, 35.4)),
    ("Z",),
]

EAR_IN_R = [
    ("M", (70.0, 25.6)),
    ("C", (75.6, 19.6), (80.4, 19.4), (81.8, 23.6)),
    ("C", (83.0, 27.8), (80.0, 33.2), (75.2, 35.4)),
    ("Z",),
]

MASK_PATH = [
    ("M", (22.0, 45.0)),
    ("C", (23.4, 37.4), (30.4, 33.4), (38.2, 34.4)),
    ("C", (43.8, 35.1), (47.4, 38.2), (50.0, 40.6)),
    ("C", (52.6, 38.2), (56.2, 35.1), (61.8, 34.4)),
    ("C", (69.6, 33.4), (76.6, 37.4), (78.0, 45.0)),
    ("C", (79.2, 50.8), (76.8, 54.4), (72.2, 53.6)),
    ("C", (66.4, 52.6), (62.4, 49.6), (57.8, 48.6)),
    ("C", (55.2, 48.0), (52.4, 49.2), (50.0, 51.0)),
    ("C", (47.6, 49.2), (44.8, 48.0), (42.2, 48.6)),
    ("C", (37.6, 49.6), (33.6, 52.6), (27.8, 53.6)),
    ("C", (23.2, 54.4), (20.8, 50.8), (22.0, 45.0)),
    ("Z",),
]

TAIL_SPINE = [
    (60.0, 72.0),
    (70.0, 77.0),
    (80.0, 77.5),
    (88.0, 71.0),
    (92.0, 61.0),
    (90.5, 50.0),
    (84.5, 42.0),
]
TAIL_WIDTHS = [11.0, 10.2, 9.2, 7.9, 6.4, 4.8, 3.0]

BOUNDS = (10.0, 12.0, 96.0, 86.0)


# --------------------------------------------------------------------------
# tail construction
# --------------------------------------------------------------------------

def _resample(spine, widths, n=60):
    """Arc-length resample so stripes land evenly along the tail."""
    pts = np.asarray(spine, np.float64)
    w = np.asarray(widths, np.float64)
    seg = np.hypot(*(np.diff(pts, axis=0).T))
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    total = cum[-1]
    out_s, out_w = [], []
    for i in range(n):
        d = total * i / (n - 1)
        j = int(np.searchsorted(cum, d, side="right") - 1)
        j = min(max(j, 0), len(seg) - 1)
        f = 0.0 if seg[j] == 0 else (d - cum[j]) / seg[j]
        out_s.append(tuple(pts[j] * (1 - f) + pts[j + 1] * f))
        out_w.append(w[j] * (1 - f) + w[j + 1] * f)
    return out_s, out_w


def _ribbon_polygon(spine, widths):
    """Closed polygon outlining a tapered ribbon with round ends."""
    n = len(spine)
    left, right = [], []
    for i, (x, y) in enumerate(spine):
        if i == 0:
            dx, dy = spine[1][0] - x, spine[1][1] - y
        elif i == n - 1:
            dx, dy = x - spine[-2][0], y - spine[-2][1]
        else:
            dx, dy = spine[i + 1][0] - spine[i - 1][0], spine[i + 1][1] - spine[i - 1][1]
        ln = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / ln, dx / ln
        left.append((x + nx * widths[i], y + ny * widths[i]))
        right.append((x - nx * widths[i], y - ny * widths[i]))

    # round the tip with an arc of points
    tip_x, tip_y = spine[-1]
    ax, ay = spine[-1][0] - spine[-2][0], spine[-1][1] - spine[-2][1]
    base = math.atan2(ay, ax)
    r = widths[-1]
    cap = [(tip_x + r * math.cos(base + math.pi / 2 - math.pi * k / 8),
            tip_y + r * math.sin(base + math.pi / 2 - math.pi * k / 8))
           for k in range(1, 8)]
    return left + cap + right[::-1]


def _poly_mask(field, poly):
    return bezier_path(field, [("M", poly[0])] + [("L", p) for p in poly[1:]] + [("Z",)])


def _tail(field):
    spine, widths = _resample(TAIL_SPINE, TAIL_WIDTHS)
    body = _poly_mask(field, _ribbon_polygon(spine, widths))

    bands = []
    n = len(spine)
    for start in (8, 22, 36, 48):
        end = min(start + 4, n - 1)
        seg_poly = _ribbon_polygon(spine[start:end + 1], widths[start:end + 1])
        bands.append(_poly_mask(field, seg_poly))
    return body, bands


# --------------------------------------------------------------------------
# public
# --------------------------------------------------------------------------

def draw(canvas, box=None, pad=0.03, fit_height=None, anchor=None):
    if fit_height is not None:
        bb = BOUNDS
        bh = bb[3] - bb[1]
        k = fit_height / bh
        if anchor is None:
            anchor = ((box[0] + box[2]) / 2.0, (box[1] + box[3]) / 2.0)
        field = canvas.fit_units(bb, k, anchor)
    else:
        field = canvas.fit(BOUNDS, pad=pad, box=box)

    tail, bands = _tail(field)
    canvas.paint(tail, palette.MASK_DEEP)
    for b in bands:
        canvas.paint(geom.intersect(b, tail), palette.EAR_INNER)

    for path, col in ((EAR_L, palette.MASK_BAND), (EAR_R, palette.MASK_BAND)):
        canvas.paint(bezier_path(field, path), col)
    for path in (EAR_IN_L, EAR_IN_R):
        canvas.paint(bezier_path(field, path), palette.EAR_INNER)

    head = bezier_path(field, HEAD_PATH)
    canvas.paint(head, palette.FUR)

    canvas.paint(geom.intersect(bezier_path(field, MASK_PATH), head), palette.MASK_BAND)

    muzzle = geom.intersect(
        ellipse(field, (50.0, 64.4), 8.0, 5.4), head)
    canvas.paint(muzzle, palette.FUR_SHADE)

    for sx in (-12.2, 12.2):
        eye_c = (50.0 + sx, 42.6)
        eye = geom.intersect(ellipse(field, eye_c, 4.6, 5.6), head)
        canvas.paint(eye, palette.CREAM_HI)
        pupil = geom.intersect(ellipse(field, (eye_c[0] + sx * 0.06, eye_c[1] + 0.7),
                                       2.5, 3.1), eye)
        canvas.paint(pupil, palette.PUPIL)
        glint = geom.intersect(disc(field, (eye_c[0] - 1.3, eye_c[1] - 1.8), 1.15), eye)
        canvas.paint(glint, (255, 255, 255))

    nose = geom.intersect(ellipse(field, (50.0, 55.4), 3.5, 2.6), head)
    canvas.paint(nose, palette.NOSE)

    for sx in (-1, 1):
        pts = [(50.0, 58.2),
               (50.0 + sx * 2.9, 60.6),
               (50.0 + sx * 5.2, 59.0)]
        canvas.paint(geom.intersect(stroke(field, pts, 1.25), head), palette.MASK_DEEP)

    return field
