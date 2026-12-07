"""Analytic 2D rasteriser.

Shapes are described as signed distance fields in *design units* and converted to
antialiased coverage with a one-pixel smoothstep. Everything is rendered at a
supersampling factor and downsampled with Lanczos, so a 16 px icon is never a
downscale of the 512 px master: it is its own render.

A stroke is the union of capsules along a polyline. That gives round caps and
round joins for free, which is exactly the monoline look the wordmark and the
monogram are built from.
"""

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None


# --------------------------------------------------------------------------
# fields
# --------------------------------------------------------------------------

class Field:
    """Maps supersampled pixel indices to design coordinates.

    `k` is supersampled pixels per design unit. Design point (u, v) lands on
    supersampled pixel p = (u - u0) * k.
    """

    def __init__(self, width, height, u0, v0, k):
        self.k = float(k)
        self.w, self.h = width, height
        self.x0, self.y0 = float(u0), float(v0)
        i = np.arange(width, dtype=np.float32) + 0.5
        j = np.arange(height, dtype=np.float32) + 0.5
        self.X, self.Y = np.meshgrid(u0 + i / self.k, v0 + j / self.k)

    def u0(self):
        return self.x0

    def v0(self):
        return self.y0

    def sub(self, u0, v0, k):
        """A field describing the same canvas under a different mapping."""
        return Field(self.w, self.h, u0, v0, k)

    def aa(self, d):
        """Signed distance (design units) -> coverage, one device pixel wide."""
        return np.clip(0.5 - d * self.k, 0.0, 1.0)


# --------------------------------------------------------------------------
# primitives
# --------------------------------------------------------------------------

def _capsule(f, a, b, r):
    ax, ay = a
    bx, by = b
    pax, pay = f.X - ax, f.Y - ay
    bax, bay = bx - ax, by - ay
    l2 = bax * bax + bay * bay
    t = np.clip((pax * bax + pay * bay) / (l2 if l2 > 0.0 else 1.0), 0.0, 1.0)
    qx, qy = pax - t * bax, pay - t * bay
    return np.sqrt(qx * qx + qy * qy) - r


def stroke(f, pts, w):
    """Round-capped, round-joined polyline of the given width."""
    pts = [tuple(p) for p in pts]
    if len(pts) == 1:
        pts = [pts[0], pts[0]]
    r = w / 2.0
    d = None
    for a, b in zip(pts, pts[1:]):
        di = _capsule(f, a, b, r)
        d = di if d is None else np.minimum(d, di)
    return f.aa(d)


def arc(f, c, r, a0, a1, w):
    """Round-capped circular arc stroke, computed analytically.

    Points inside the angular span measure to the ring; points outside it
    measure to whichever endpoint cap is nearer. Far cheaper and smoother than
    unioning hundreds of capsules along a sampled polyline.
    """
    cx, cy = c
    px, py = f.X - cx, f.Y - cy
    dist = np.sqrt(px * px + py * py)
    # angle in the same convention as arc_pts (y-down, degrees)
    ang = np.degrees(np.arctan2(py, px))

    lo, hi = (a0, a1)
    span = hi - lo
    rel = np.mod(ang - lo, 360.0)
    inside = (rel <= span) | (rel >= span + 360.0)

    band = np.abs(dist - r) - w / 2.0
    d = np.where(inside, band, np.inf)

    for t in (a0, a1):
        tx = cx + r * np.cos(np.radians(t))
        ty = cy + r * np.sin(np.radians(t))
        qx, qy = f.X - tx, f.Y - ty
        d = np.minimum(d, np.sqrt(qx * qx + qy * qy) - w / 2.0)

    return f.aa(d)


def bezier_path(field, segments, steps=16):
    """Fill a closed bezier path.

    `segments` is a list of ('M', p) | ('L', p) | ('C', c1, c2, p) | ('Z',).
    Curves are flattened and the polygon is scanline-filled through PIL, which
    is exact for convex and concave shapes alike. Use this when a shape needs a
    deliberate silhouette rather than a boolean of primitives.
    """
    from PIL import Image, ImageDraw

    pts = []
    cur = (0.0, 0.0)
    for seg in segments:
        op = seg[0]
        if op == "M":
            cur = tuple(seg[1])
            pts.append(cur)
        elif op == "L":
            cur = tuple(seg[1])
            pts.append(cur)
        elif op == "C":
            c1, c2, p = (tuple(v) for v in seg[1:])
            a = cur
            for i in range(1, steps + 1):
                t = i / steps
                u = 1 - t
                pts.append((
                    u**3 * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t**3 * p[0],
                    u**3 * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t**3 * p[1]))
            cur = p
        elif op == "Z":
            break

    im = Image.new("1", (field.w, field.h), 0)
    dev = [((p[0] - field.u0()) * field.k, (p[1] - field.v0()) * field.k) for p in pts]
    ImageDraw.Draw(im).polygon(dev, fill=1)
    return np.asarray(im, np.float32)


def disc(f, c, r):
    dx, dy = f.X - c[0], f.Y - c[1]
    return f.aa(np.sqrt(dx * dx + dy * dy) - r)


def ellipse(f, c, rx, ry):
    dx = (f.X - c[0]) / rx
    dy = (f.Y - c[1]) / ry
    return f.aa((np.sqrt(dx * dx + dy * dy) - 1.0) * min(rx, ry))


def ring(f, c, rx, ry, w):
    dx = (f.X - c[0]) / rx
    dy = (f.Y - c[1]) / ry
    return f.aa((np.sqrt(dx * dx + dy * dy) - 1.0) * min(rx, ry) - w / 2.0) * \
        (1.0 - f.aa((np.sqrt(dx * dx + dy * dy) - 1.0) * min(rx, ry) + w / 2.0))


def rrect(f, x0, y0, x1, y1, r):
    cx, cy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
    hw, hh = (x1 - x0) / 2.0 - r, (y1 - y0) / 2.0 - r
    qx = np.abs(f.X - cx) - max(hw, 0.0)
    qy = np.abs(f.Y - cy) - max(hh, 0.0)
    outside = np.sqrt(np.maximum(qx, 0.0) ** 2 + np.maximum(qy, 0.0) ** 2)
    inside = np.minimum(np.maximum(qx, qy), 0.0)
    return f.aa(outside + inside - r)


# --------------------------------------------------------------------------
# geometry helpers
# --------------------------------------------------------------------------

def arc_pts(c, rx, ry, a0, a1, step=1.5):
    """Sample an ellipse arc. Angles in degrees, y-down, 0 = east."""
    n = max(2, int(abs(a1 - a0) / step) + 1)
    out = []
    for i in range(n):
        t = np.radians(a0 + (a1 - a0) * i / (n - 1))
        out.append((c[0] + rx * np.cos(t), c[1] + ry * np.sin(t)))
    return out


def bbox_of(polys):
    xs = [p[0] for poly in polys for p in poly]
    ys = [p[1] for poly in polys for p in poly]
    return min(xs), min(ys), max(xs), max(ys)


def xform(polys, scale=1.0, dx=0.0, dy=0.0):
    return [[(p[0] * scale + dx, p[1] * scale + dy) for p in poly] for poly in polys]


# --------------------------------------------------------------------------
# coverage algebra
# --------------------------------------------------------------------------

def union(*masks):
    out = masks[0]
    for m in masks[1:]:
        out = np.maximum(out, m)
    return out


def intersect(*masks):
    out = masks[0]
    for m in masks[1:]:
        out = np.minimum(out, m)
    return out


def subtract(base, *masks):
    out = base
    for m in masks:
        out = out * (1.0 - m)
    return out


# --------------------------------------------------------------------------
# canvas
# --------------------------------------------------------------------------

PIXEL_BUDGET = 3_500_000


class Canvas:
    """Float RGBA target rendered at `ss` times the final pixel size.

    `ss` is clamped so the supersampled buffer stays inside PIXEL_BUDGET. The
    mask primitives already antialias analytically, so shedding supersampling on
    very large canvases costs nothing visible.
    """

    def __init__(self, width, height=None, ss=4):
        height = width if height is None else height
        self.size = (int(round(width)), int(round(height)))
        want = self.size[0] * self.size[1] * ss * ss
        if want > PIXEL_BUDGET:
            ss = max(1, int((PIXEL_BUDGET / (self.size[0] * self.size[1])) ** 0.5))
        self.ss = ss
        self.size = (int(round(width)), int(round(height)))
        self.n = (self.size[0] * ss, self.size[1] * ss)
        self.rgb = np.zeros((self.n[1], self.n[0], 3), np.float32)
        self.a = np.zeros((self.n[1], self.n[0]), np.float32)

    # -- painting -----------------------------------------------------------
    def paint(self, mask, color):
        """Composite a coverage mask in a flat colour or an (h, w, 3) field."""
        color = np.asarray(color, np.float32)
        if color.ndim == 1:
            color = color / 255.0
        elif color.max() > 1.5:
            color = color / 255.0
        src_a = np.clip(mask, 0.0, 1.0).astype(np.float32)
        da = self.a
        out_a = src_a + da * (1.0 - src_a)
        safe = np.maximum(out_a, 1e-6)
        src_rgb = color * src_a[..., None]
        self.rgb = (src_rgb + self.rgb * da[..., None] * (1.0 - src_a[..., None])) / safe[..., None]
        self.a = out_a

    def vgrad(self, top, bottom, mask=None):
        """Vertical gradient, optionally clipped to a mask."""
        h = self.n[1]
        f = (np.arange(h, dtype=np.float32) / max(1, h - 1))[:, None, None]
        top = np.asarray(top, np.float32) / 255.0
        bottom = np.asarray(bottom, np.float32) / 255.0
        ramp = top * (1.0 - f) + bottom * f
        ramp = np.broadcast_to(ramp, (h, self.n[0], 3))
        self.paint(np.ones(self.a.shape) if mask is None else mask, ramp)

    def clear(self):
        self.rgb[:] = 0.0
        self.a[:] = 0.0

    # -- placement ----------------------------------------------------------
    def fit(self, bbox, pad=0.06, box=None):
        """Field that centres `bbox` inside the canvas with fractional padding."""
        x0, y0, x1, y1 = bbox
        cw, ch = self.n
        bx, by = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        bw, bh = max(x1 - x0, 1e-6), max(y1 - y0, 1e-6)

        if box is None:
            avail_w = cw * (1.0 - 2 * pad)
            avail_h = ch * (1.0 - 2 * pad)
            anchor = (cw / 2.0, ch / 2.0)
        else:
            bx0, by0, bx1, by1 = box
            avail_w = (bx1 - bx0) * (1.0 - 2 * pad)
            avail_h = (by1 - by0) * (1.0 - 2 * pad)
            anchor = ((bx0 + bx1) / 2.0, (by0 + by1) / 2.0)

        k = min(avail_w / bw, avail_h / bh)
        u0 = bx - anchor[0] / k
        v0 = by - anchor[1] / k
        return Field(cw, ch, u0, v0, k)

    def fit_units(self, bbox, k, anchor=None):
        """Field at an explicit scale.

        `anchor` is the device-pixel point where the *centre* of `bbox` lands.
        """
        x0, y0, x1, y1 = bbox
        cw, ch = self.n
        anchor = (cw / 2.0, ch / 2.0) if anchor is None else anchor
        u0 = (x0 + x1) / 2.0 - anchor[0] / k
        v0 = (y0 + y1) / 2.0 - anchor[1] / k
        return Field(cw, ch, u0, v0, k)

    # -- output -------------------------------------------------------------
    def image(self, background=None):
        w, h = self.size
        pm = self.rgb * self.a[..., None]
        rgb = _resize(pm, w, h)
        a = _resize(self.a, w, h)
        safe = np.maximum(a, 1e-6)
        rgb = rgb / safe[..., None]
        rgba = np.concatenate([np.clip(rgb, 0, 1), np.clip(a, 0, 1)[..., None]], axis=2)
        img = Image.fromarray((rgba * 255.0 + 0.5).astype(np.uint8), "RGBA")
        if background is not None:
            base = Image.new("RGBA", img.size, tuple(background) + (255,)
                             if len(background) == 3 else background)
            base.alpha_composite(img)
            img = base
        return img

    @staticmethod
    def _unit_field(canvas):
        """A field in raw supersampled pixel coordinates (1 unit = 1 subpixel)."""
        return Field(canvas.n[0], canvas.n[1], 0.0, 0.0, 1.0)

    def coverage_crop(self):
        """Bounding box of anything with alpha, in supersampled coords."""
        ys, xs = np.where(self.a > 0.002)
        if len(xs) == 0:
            return None
        return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def _resize(arr, w, h):
    chans = [arr] if arr.ndim == 2 else [arr[..., i] for i in range(arr.shape[2])]
    out = []
    for c in chans:
        im = Image.fromarray(np.ascontiguousarray(c, dtype=np.float32), "F")
        out.append(np.asarray(im.resize((w, h), Image.LANCZOS), dtype=np.float32))
    return out[0] if arr.ndim == 2 else np.stack(out, axis=2)


def trim(img, pad=0, ratios=None):
    """Trim transparent margins then re-pad evenly."""
    box = img.getbbox()
    if box:
        img = img.crop(box)
    w, h = img.size
    out = Image.new("RGBA", (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    out.alpha_composite(img, (pad, pad))
    return out


def canvas_fit(img, ratio=None, pad=0):
    """Centre a trimmed image on a canvas of the given aspect ratio."""
    w, h = img.size
    if ratio is None:
        ow, oh = w + pad * 2, h + pad * 2
    else:
        ow = max(w + pad * 2, int(round((h + pad * 2) * ratio)))
        oh = max(h + pad * 2, int(round(ow / ratio)))
    out = Image.new("RGBA", (ow, oh), (0, 0, 0, 0))
    out.alpha_composite(img, ((ow - w) // 2, (oh - h) // 2))
    return out
