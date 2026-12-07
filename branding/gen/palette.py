"""Single source of truth for Larpcord brand colours.

Values mirror the design tokens in site/index.html so the site, the app icon and
the README banner stay in sync. Vencord's mark is bubblegum pink (#EB7396);
Larpcord deliberately sits in a different hue family.
"""

VIOLET = (141, 110, 245)
VIOLET_HI = (185, 162, 255)
VIOLET_LO = (99, 72, 200)
VIOLET_DEEP = (106, 79, 208)

CREAM = (243, 238, 254)
CREAM_HI = (255, 255, 255)
CREAM_LO = (199, 189, 231)

PLUM = (36, 26, 62)
PLUM_DEEP = (22, 16, 36)
PLUM_EDGE = (58, 45, 94)
INK = (20, 16, 31)

LIGHT_SURFACE = (246, 245, 250)
LIGHT_EDGE = (211, 205, 228)

ROSE = (239, 138, 180)
AMBER = (230, 181, 102)

# raccoon
FUR = (253, 250, 244)
FUR_SHADE = (219, 210, 240)
MASK_BAND = (56, 44, 92)
MASK_DEEP = (34, 26, 57)
EAR_INNER = (128, 106, 190)
PUPIL = (26, 20, 42)
NOSE = (30, 23, 50)


def rgb(c, alpha=1.0):
    """(r, g, b) 0-255 -> unit floats."""
    return (c[0] / 255.0, c[1] / 255.0, c[2] / 255.0), alpha


def hexof(c):
    return "#%02X%02X%02X" % c[:3]


def lerp(a, b, f):
    return tuple(a[i] + (b[i] - a[i]) * f for i in range(3))


def lerp_hex(a, b, f):
    return hexof(lerp(a, b, f))


def shade(c, f):
    """f < 1 darkens toward black, f > 1 lightens toward white."""
    if f <= 1.0:
        return lerp(c, (0, 0, 0), 1 - f)
    return lerp(c, (255, 255, 255), f - 1.0)
