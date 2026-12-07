"""
Larpcord mark generator.

Everything here is a hand-tuned pixel grid: shapes are rasterised with
pixel-centre tests at native resolution and drawn with a fixed palette, so
the output is true pixel art with no anti-aliasing and no resampling blur.

    python3 larpcord-logo.py

Writes larpcord-banner*, larpcord-icon-* and larpcord-avatar-* next to this
file. Requires Pillow.
"""

import math
import os
from PIL import Image

OUT = os.path.dirname(os.path.abspath(__file__))

FUR      = (253, 250, 244, 255)
FUR_S    = (233, 224, 246, 255)
MASK     = (45, 36, 75, 255)
EYE      = (255, 255, 255, 255)
PUPIL    = (26, 20, 42, 255)
EARIN    = (114, 94, 172, 255)
NOSE     = (28, 22, 48, 255)
TAILD    = (38, 29, 62, 255)
TAILL    = (176, 158, 224, 255)

PAPER    = (243, 238, 254, 255)
PAPER_HI = (255, 255, 255, 255)
PAPER_LO = (199, 189, 231, 255)
VIO      = (141, 110, 245, 255)
VIO_HI   = (196, 174, 255, 255)
VIO_LO   = (99, 72, 200, 255)
SHADOW   = (45, 35, 84, 255)
KEYLINE  = (26, 20, 44, 255)
CAST     = (104, 76, 186, 255)


def in_ellipse(px, py, cx, cy, rx, ry):
    if rx <= 0 or ry <= 0:
        return False
    return ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 1.0


def in_rot(px, py, cx, cy, rx, ry, deg):
    a = math.radians(deg)
    dx, dy = px - cx, py - cy
    u = dx * math.cos(a) + dy * math.sin(a)
    v = -dx * math.sin(a) + dy * math.cos(a)
    return (u / rx) ** 2 + (v / ry) ** 2 <= 1.0


def in_tri(px, py, a, b, c):
    def sg(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
    d1 = sg((px, py), a, b); d2 = sg((px, py), b, c); d3 = sg((px, py), c, a)
    neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (neg and pos)


def in_poly(px, py, poly):
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > py) != (y2 > py):
            xin = (x2 - x1) * (py - y1) / (y2 - y1) + x1
            if px < xin:
                inside = not inside
    return inside


def in_round_rect(px, py, x0, y0, x1, y1, r):
    if not (x0 <= px <= x1 and y0 <= py <= y1):
        return False
    cx = min(max(px, x0 + r), x1 - r)
    cy = min(max(py, y0 + r), y1 - r)
    return (px - cx) ** 2 + (py - cy) ** 2 <= r * r


def lerp(a, b, f):
    return tuple(int(round(a[i] + (b[i] - a[i]) * f)) for i in range(3))


class M:
    def __init__(s, w, h, f=None):
        s.w, s.h = w, h
        s.m = [[False] * w for _ in range(h)]
        if f:
            for y in range(h):
                for x in range(w):
                    s.m[y][x] = bool(f(x + .5, y + .5))

    def copy(s):
        o = M(s.w, s.h); o.m = [r[:] for r in s.m]; return o

    def or_(s, o):
        for y in range(s.h):
            for x in range(s.w):
                s.m[y][x] |= o.m[y][x]
        return s

    def and_(s, o):
        for y in range(s.h):
            for x in range(s.w):
                s.m[y][x] &= o.m[y][x]
        return s

    def sub(s, o):
        for y in range(s.h):
            for x in range(s.w):
                if o.m[y][x]:
                    s.m[y][x] = False
        return s

    def grow(s, n=1, diag=True):
        cur = s.copy()
        nb = [(-1, 0), (1, 0), (0, -1), (0, 1)]
        if diag:
            nb += [(-1, -1), (1, 1), (1, -1), (-1, 1)]
        for _ in range(n):
            nx = cur.copy()
            for y in range(cur.h):
                for x in range(cur.w):
                    if cur.m[y][x]:
                        for dx, dy in nb:
                            a, b = x + dx, y + dy
                            if 0 <= a < cur.w and 0 <= b < cur.h:
                                nx.m[b][a] = True
            cur = nx
        return cur

    def pts(s):
        return [(x, y) for y in range(s.h) for x in range(s.w) if s.m[y][x]]

    def at(s, x, y):
        return 0 <= x < s.w and 0 <= y < s.h and s.m[y][x]


def bez(p0, p1, p2, p3, t):
    u = 1 - t
    return (u**3*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t**3*p3[0],
            u**3*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t**3*p3[1])


def stamp(W, H, path, radius, nbands):
    lay = M(W, H)
    band_of = {}
    n = len(path)
    for i, (x, y) in enumerate(path):
        f = i / max(1, n - 1)
        r = radius(f)
        b = min(nbands - 1, int(f * nbands + 1e-9))
        for py in range(int(y - r) - 1, int(y + r) + 2):
            for px in range(int(x - r) - 1, int(x + r) + 2):
                if 0 <= px < W and 0 <= py < H:
                    if (px + .5 - x) ** 2 + (py + .5 - y) ** 2 <= r * r:
                        lay.m[py][px] = True
                        band_of[(px, py)] = b
    return lay, band_of


def glyph_L(W, H, t, c, x0, y0):
    return [(x0, y0 + c), (x0 + c, y0), (x0 + t - c, y0), (x0 + t, y0 + c),
            (x0 + t, y0 + H - t - c), (x0 + t + c, y0 + H - t), (x0 + W - c, y0 + H - t),
            (x0 + W, y0 + H - t + c), (x0 + W, y0 + H - c), (x0 + W - c, y0 + H),
            (x0 + c, y0 + H), (x0, y0 + H - c)]


def glyph_C(W, H, t, c, x0, y0):
    return [(x0, y0 + c), (x0 + c, y0), (x0 + W - c, y0), (x0 + W, y0 + c),
            (x0 + W, y0 + t - c), (x0 + W - c, y0 + t), (x0 + t + c, y0 + t),
            (x0 + t, y0 + t + c), (x0 + t, y0 + H - t - c), (x0 + t + c, y0 + H - t),
            (x0 + W - c, y0 + H - t), (x0 + W, y0 + H - t + c),
            (x0 + W, y0 + H - c), (x0 + W - c, y0 + H), (x0 + c, y0 + H), (x0, y0 + H - c)]


HCX, HCY = 17.0, 12.6


def mascot(W, H, s):
    cx, cy = HCX * s, HCY * s
    L = {}
    head = M(W, H, lambda x, y: in_ellipse(x, y, cx, cy, 9.4 * s, 7.8 * s))
    head.or_(M(W, H, lambda x, y: in_ellipse(x, y, cx, cy + 4.6*s, 6.8*s, 4.2*s)))
    head.or_(M(W, H, lambda x, y: in_ellipse(x, y, cx, cy + 7.4*s, 4.8*s, 2.4*s)))
    L["head"] = head

    L["ears"] = M(W, H, lambda x, y: in_ellipse(x, y, cx - 6.6*s, cy - 6.2*s, 2.5*s, 2.8*s)).or_(
        M(W, H, lambda x, y: in_ellipse(x, y, cx + 6.6*s, cy - 6.2*s, 2.5*s, 2.8*s)))
    L["earInL"] = M(W, H, lambda x, y: in_ellipse(x, y, cx - 6.6*s, cy - 6.1*s, 1.1*s, 1.3*s))
    L["earInR"] = M(W, H, lambda x, y: in_ellipse(x, y, cx + 6.6*s, cy - 6.1*s, 1.1*s, 1.3*s))

    # two eye patches, clear of each other: the pale blaze runs down the middle
    band = M(W, H, lambda x, y: in_rot(x, y, cx - 4.9*s, cy - 2.2*s, 3.4*s, 2.3*s, -24))
    band.or_(M(W, H, lambda x, y: in_rot(x, y, cx + 4.9*s, cy - 2.2*s, 3.4*s, 2.3*s, 24)))
    band.sub(L["ears"])
    L["band"] = band.and_(head)

    L["muzzle"] = M(W, H, lambda x, y: in_ellipse(x, y, cx, cy + 4.6*s, 3.6*s, 2.2*s)).and_(head)
    L["eyeL"] = M(W, H, lambda x, y: in_ellipse(x, y, cx - 4.9*s, cy - 2.2*s, 1.5*s, 1.55*s)).and_(head)
    L["eyeR"] = M(W, H, lambda x, y: in_ellipse(x, y, cx + 4.9*s, cy - 2.2*s, 1.5*s, 1.55*s)).and_(head)
    L["pupL"] = M(W, H, lambda x, y: in_ellipse(x, y, cx - 4.85*s, cy - 2.05*s, 0.8*s, 0.95*s)).and_(head)
    L["pupR"] = M(W, H, lambda x, y: in_ellipse(x, y, cx + 4.85*s, cy - 2.05*s, 0.8*s, 0.95*s)).and_(head)
    L["nose"] = M(W, H, lambda x, y: in_ellipse(x, y, cx, cy + 3.0*s, 1.05*s, 0.8*s))
    L["pawL"] = M(W, H, lambda x, y: in_ellipse(x, y, cx - 5.3*s, cy + 8.4*s, 2.1*s, 1.6*s))
    L["pawR"] = M(W, H, lambda x, y: in_ellipse(x, y, cx + 5.3*s, cy + 8.4*s, 2.1*s, 1.6*s))

    path = [bez((cx + 1.0*s, cy + 5.0*s), (cx + 12.4*s, cy + 9.6*s),
                (cx + 16.8*s, cy - 1.4*s), (cx + 12.2*s, cy - 9.0*s), i / 88)
            for i in range(0, 89)]
    tail, bands = stamp(W, H, path, lambda f: (3.1 - 1.8 * f) * s, 4)
    L["tail"] = tail
    L["bands"] = bands
    return L


class Sheet:
    def __init__(s, w, h):
        s.w, s.h = w, h
        s.col = [[None] * w for _ in range(h)]

    def put(s, x, y, c, overwrite=True):
        if 0 <= x < s.w and 0 <= y < s.h and (overwrite or s.col[y][x] is None):
            s.col[y][x] = c

    def img(s):
        img = Image.new("RGBA", (s.w, s.h), (0, 0, 0, 0))
        img.putdata([p if p else (0, 0, 0, 0) for r in s.col for p in r])
        return img


def draw_raccoon(sh, L, ox, oy, front):
    body = L["head"].copy().or_(L["ears"]).or_(L["tail"]).or_(L["pawL"]).or_(L["pawR"])

    for x, y in body.pts():
        sx, sy = x + ox + 3, y + oy + 4
        if front is not None and front.at(sx, sy):
            sh.put(sx, sy, CAST)

    for x, y in body.grow(1).sub(body.copy()).pts():
        sh.put(x + ox, y + oy, KEYLINE, False)

    for x, y in L["tail"].pts():
        sh.put(x + ox, y + oy, TAILD)
    for (x, y), b in L["bands"].items():
        sh.put(x + ox, y + oy, TAILD if b % 2 == 0 else TAILL)

    for x, y in L["head"].pts():
        if front is not None and front.at(x + ox, y + oy):
            continue
        sh.put(x + ox, y + oy, FUR)
    for layer, col in (("ears", MASK), ("earInL", EARIN), ("earInR", EARIN), ("band", MASK),
                       ("muzzle", FUR_S), ("eyeL", EYE), ("eyeR", EYE),
                       ("pupL", PUPIL), ("pupR", PUPIL), ("nose", NOSE),
                       ("pawL", FUR_S), ("pawR", FUR_S)):
        for x, y in L[layer].pts():
            sh.put(x + ox, y + oy, col)


def draw_letters(sh, W, H, t, c, lx, ly, shadow=(4, 5)):
    LW, LH = 30, 46
    CW, CH = 33, 48
    cx0, cy0 = lx + LW - 4, ly - 2

    Lp = M(W, H, lambda x, y: in_poly(x, y, glyph_L(LW, LH, t, c, lx, ly)))
    Cp = M(W, H, lambda x, y: in_poly(x, y, glyph_C(CW, CH, t, c, cx0, cy0)))

    whole = Lp.copy().or_(Cp)
    dx, dy = shadow
    for x, y in whole.pts():
        sh.put(x + dx, y + dy, SHADOW)
    for x, y in whole.grow(1).sub(whole.copy()).pts():
        sh.put(x, y, KEYLINE)

    for x, y in Lp.pts():
        sh.put(x, y, PAPER)
    for x, y in Cp.pts():
        sh.put(x, y, VIO)

    for layer, hi, lo in ((Lp, PAPER_HI, PAPER_LO), (Cp, VIO_HI, VIO_LO)):
        p = set(layer.pts())
        for x, y in p:
            if (x, y - 1) not in p:
                sh.put(x, y, hi)
            elif (x, y + 1) not in p:
                sh.put(x, y, lo)

    for x, y in Lp.grow(1).pts():
        if not Lp.m[y][x] and Cp.m[y][x]:
            sh.put(x, y, KEYLINE)

    return Lp, Cp, cx0, cy0


def make_banner(W=176, H=112, t=12, c=3, lx=52, ly=40, s=1.2):
    sh = Sheet(W, H)
    Lp, Cp, cx0, cy0 = draw_letters(sh, W, H, t, c, lx, ly)
    L = mascot(W, H, s)
    ox = int(cx0 + 17 - HCX * s)
    oy = int(cy0 + 2 - (HCY + 8.0) * s)
    draw_raccoon(sh, L, ox, oy, Cp)
    return sh.img()


def make_square(S=64, t=8, c=2, s=0.72):
    W = H = S
    sh = Sheet(W, H)
    bg = M(W, H, lambda x, y: in_round_rect(x, y, 0.5, 0.5, W - 0.5, H - 0.5, 11))
    for y in range(H):
        f = y / (H - 1)
        col = lerp((40, 31, 74), (24, 18, 42), f)
        for x in range(W):
            if bg.m[y][x]:
                sh.put(x, y, col + (255,))

    LW, LH = 18, 30
    lx, ly = 11, 22
    cx0, cy0 = lx + LW - 3, 20
    Lp = M(W, H, lambda x, y: in_poly(x, y, glyph_L(LW, LH, t, c, lx, ly)))
    Cp = M(W, H, lambda x, y: in_poly(x, y, glyph_C(LW + 2, LH + 1, t, c, cx0, cy0)))
    for x, y in Lp.pts():
        sh.put(x, y, PAPER)
    for x, y in Cp.pts():
        sh.put(x, y, VIO)
    for layer, hi, lo in ((Lp, PAPER_HI, PAPER_LO), (Cp, VIO_HI, VIO_LO)):
        p = set(layer.pts())
        for x, y in p:
            if (x, y - 1) not in p:
                sh.put(x, y, hi)
            elif (x, y + 1) not in p:
                sh.put(x, y, lo)
    for x, y in Lp.grow(1).pts():
        if not Lp.m[y][x] and Cp.m[y][x]:
            sh.put(x, y, KEYLINE)

    L = mascot(W, H, s)
    ox = int(cx0 + 9 - HCX * s)
    oy = int(cy0 + 1 - (HCY + 8.0) * s)
    draw_raccoon(sh, L, ox, oy, Cp)
    return sh.img()


def mascot_bounds(L):
    pts = []
    for k in ("head", "ears", "tail", "pawL", "pawR"):
        pts += L[k].pts()
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def place_mascot(L, d):
    """paws rest on the C's top edge; the bust rises above it"""
    s, surf = d["s"], d["surf"]
    x0, y0, x1, y1 = mascot_bounds(L)
    headx = (x0 + x1) / 2.0
    ox = int(round(d["cx0"] + d["t"] / 2.0 - headx))
    oy = int(round(surf - y1 + 1))
    return ox, oy


def draw(sh, L, ox, oy, front=None):
    body = L["head"].copy().or_(L["ears"]).or_(L["pawL"]).or_(L["pawR"])
    # the tail passes behind the bust
    for x, y in L["tail"].pts():
        sh.put(x + ox, y + oy, TAILD)
    for (x, y), b in L["bands"].items():
        sh.put(x + ox, y + oy, TAILD if b % 2 == 0 else TAILL)
    for x, y in body.grow(1).sub(body.copy()).pts():
        sh.put(x + ox, y + oy, KEYLINE, False)

    for x, y in L["head"].pts():
        sh.put(x + ox, y + oy, FUR)
    for layer, col in (("ears", MASK), ("earInL", EARIN), ("earInR", EARIN),
                       ("band", MASK), ("muzzle", FUR_S),
                       ("eyeL", EYE), ("eyeR", EYE),
                       ("pupL", PUPIL), ("pupR", PUPIL), ("nose", NOSE),
                       ("pawL", FUR_S), ("pawR", FUR_S)):
        for x, y in L[layer].pts():
            sh.put(x + ox, y + oy, col)



def compose_letters(sh, Lp, Cp, shade=(4, 5)):
    """L sits behind C; each letter carries its own dark keyline so the
    overlap reads as two separate solids."""
    whole = Lp.copy().or_(Cp)
    dx, dy = shade
    for x, y in whole.pts():
        sh.put(x + dx, y + dy, SHADOW)

    def outline(mask):
        return mask.grow(1).sub(mask.copy())

    for x, y in outline(whole).pts():
        sh.put(x, y, KEYLINE)

    for x, y in outline(Lp).pts():
        sh.put(x, y, KEYLINE)
    for x, y in Lp.pts():
        sh.put(x, y, PAPER)
    p = set(Lp.pts())
    for x, y in p:
        if (x, y - 1) not in p:
            sh.put(x, y, PAPER_HI)
        elif (x, y + 1) not in p:
            sh.put(x, y, PAPER_LO)

    for x, y in outline(Cp).pts():
        sh.put(x, y, KEYLINE)
    for x, y in Cp.pts():
        sh.put(x, y, VIO)
    p = set(Cp.pts())
    for x, y in p:
        if (x, y - 1) not in p:
            sh.put(x, y, VIO_HI)
        elif (x, y + 1) not in p:
            sh.put(x, y, VIO_LO)


def banner(t=12, c=3, s=1.1, ratio=2.0, pad=10):
    """the LC lockup on a wide canvas, mascot perched on the C"""
    big = 320
    W = H = big
    sh = Sheet(W, H)
    LW, LH = 30, 46
    CW, CH = 33, 48
    lx, ly = 40, 30
    cx0, cy0 = lx + LW - 4, ly - 2
    Lp = M(W, H, lambda x, y: in_poly(x, y, glyph_L(LW, LH, t, c, lx, ly)))
    Cp = M(W, H, lambda x, y: in_poly(x, y, glyph_C(CW, CH, t, c, cx0, cy0)))
    compose_letters(sh, Lp, Cp)
    L = mascot(W, H, s)
    ox, oy = place_mascot(L, dict(s=s, cx0=cx0, t=t, surf=cy0 - 1))
    draw(sh, L, ox, oy, Cp)

    img = sh.img()
    img = img.crop(img.getbbox())
    w, h = img.size
    out_w = max(w + pad * 2, int(round((h + pad * 2) * ratio)))
    out_h = max(h + pad * 2, int(round(out_w / ratio)))
    out = Image.new("RGBA", (out_w, out_h), (0, 0, 0, 0))
    out.alpha_composite(img, ((out_w - w) // 2, (out_h - h) // 2))
    return out


def square(S=96, t=16, c=4):
    """App icon: the LC monogram rendered at the target size itself, so small
    sizes stay pixel-crisp instead of being downscaled into mush."""
    W = H = S
    sh = Sheet(W, H)

    radius = max(2, round(S * 0.16))
    bg = M(W, H, lambda x, y: in_round_rect(x, y, 0.5, 0.5, W - 0.5, H - 0.5, radius))
    for y in range(H):
        f = y / max(1, H - 1)
        col = lerp((48, 37, 88), (26, 20, 46), f)
        for x in range(W):
            if bg.m[y][x]:
                sh.put(x, y, col + (255,))

    tiny = S <= 48
    pad = 1 if tiny else round(S * 0.12)
    scale = 0.44 if tiny else 0.34
    LW = round(S * scale)
    LH = round(S * (0.74 if tiny else 0.54))
    CW = round(S * (scale + 0.04))
    CH = round(S * (0.76 if tiny else 0.56))
    tt = max(2, round(S * (0.22 if tiny else 0.20)))
    cc = 1 if tiny else max(1, round(S * 0.04))
    overlap = max(1, round(S * (0.045 if tiny else 0.08)))

    total_w = LW + CW - overlap
    lx = round((W - total_w) / 2)
    ly = round((H - CH) / 2) + pad // 2
    cx0 = lx + LW - overlap

    Lp = M(W, H, lambda x, y: in_poly(x, y, glyph_L(LW, LH, tt, cc, lx, ly + (CH - LH) // 2)))
    Cp = M(W, H, lambda x, y: in_poly(x, y, glyph_C(CW, CH, tt, cc, cx0, ly)))
    compose_letters(sh, Lp, Cp, shade=(max(1, round(S * 0.02)), max(1, round(S * 0.03))))
    return sh.img()


def avatar(S=48, s=1.32, bg=True):
    """discord avatar: raccoon bust, centred on its own bounds"""
    W = H = S
    sh = Sheet(W, H)
    if bg:
        circ = M(W, H, lambda x, y: in_ellipse(x, y, W / 2, H / 2, W / 2 - 0.5, H / 2 - 0.5))
        for y in range(H):
            f = y / (H - 1)
            col = lerp((46, 36, 86), (26, 20, 46), f)
            for x in range(W):
                if circ.m[y][x]:
                    sh.put(x, y, col + (255,))
        for x, y in circ.grow(1).sub(circ.copy()).pts():
            sh.put(x, y, (16, 12, 28, 200))
    L = mascot(W, H, s)
    x0, y0, x1, y1 = mascot_bounds(L)
    ox = int(round((W - (x1 - x0 + 1)) / 2 - x0))
    oy = int(round((H - (y1 - y0 + 1)) / 2 - y0))
    draw(sh, L, ox, oy)
    return sh.img()


def crop_pad(img, pad_x, pad_y=None):
    """trim transparent margins, then re-pad evenly so the mark sits centred"""
    pad_y = pad_x if pad_y is None else pad_y
    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)
    w, h = img.size
    out = Image.new("RGBA", (w + pad_x * 2, h + pad_y * 2), (0, 0, 0, 0))
    out.alpha_composite(img, (pad_x, pad_y))
    return out


def save(img, path, scale=1):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    out = img if scale == 1 else img.resize((img.width * scale, img.height * scale), Image.Resampling.NEAREST)
    out.save(path)
    return out


def on_bg(img, bg):
    c = Image.new("RGBA", img.size, bg)
    c.alpha_composite(img)
    return c


def main():
    banner_img = banner()
    square_img = square(192)
    avatar_img = avatar()

    save(banner_img, os.path.join(OUT, "larpcord-banner.png"))
    save(banner_img, os.path.join(OUT, "larpcord-banner@2x.png"), 2)
    save(banner_img, os.path.join(OUT, "larpcord-banner@4x.png"), 4)
    save(on_bg(banner_img, (19, 16, 30, 255)),
         os.path.join(OUT, "larpcord-banner-dark.png"), 4)
    save(on_bg(banner_img, (246, 245, 250, 255)),
         os.path.join(OUT, "larpcord-banner-light.png"), 4)

    save(square_img, os.path.join(OUT, "larpcord-icon.png"))
    for size in (16, 32, 48, 64, 128, 256, 512):
        save(square(size), os.path.join(OUT, f"larpcord-icon-{size}.png"))

    save(avatar_img, os.path.join(OUT, "larpcord-avatar.png"))
    for size in (64, 128, 256, 512):
        save(avatar_img.resize((size, size), Image.Resampling.NEAREST),
             os.path.join(OUT, f"larpcord-avatar-{size}.png"))


if __name__ == "__main__":
    main()
