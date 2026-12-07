"""Generate branding/gen/glyphs.py from Quicksand-Bold.

Run once; the committed module means the build never needs the font installed.
"""

import pprint
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import RecordingPen

FONT = "/usr/share/fonts/truetype/quicksand/Quicksand-Bold.ttf"
OUT = "/home/deutchhd/Desktop/LarpcordClient/Larpcord/branding/gen/glyphs.py"
CHARS = "LARPCORD"

f = TTFont(FONT)
gs = f.getGlyphSet()
cmap = f.getBestCmap()

glyphs = {}
for ch in CHARS:
    name = cmap[ord(ch)]
    pen = RecordingPen()
    gs[name].draw(pen)

    # FontTools' pen already reports runs of off-curve points. Expand each run
    # into explicit single-control quads with the implied midpoints made real,
    # so the baked data is unambiguous and needs no special casing later.
    contours, cur = [], None
    pending = []  # on-curve point before this run

    def mid(p, q):
        return [(p[0] + q[0]) / 2.0, (p[1] + q[1]) / 2.0]

    for op, args in pen.value:
        if op == "moveTo":
            cur = [["M", list(args[0])]]
            contours.append(cur)
            pending = [list(args[0])]
        elif op == "lineTo":
            cur.append(["L", list(args[0])])
            pending = [list(args[0])]
        elif op == "qCurveTo":
            pts = [list(p) if p is not None else None for p in args]
            offs = pts[:-1]
            end = pts[-1]  # None means "close onto start"
            start = pending[0]
            segment_start = start
            for i, off in enumerate(offs):
                last = i == len(offs) - 1
                if last:
                    target = end if end is not None else contours[-1][0][1]
                else:
                    target = mid(off, offs[i + 1])
                cur.append(["Q", [off, target]])
                segment_start = target
            pending = [segment_start]
        elif op == "curveTo":
            pts = [list(p) for p in args]
            cur.append(["C", pts[:-1] + [pts[-1]]] if len(pts) == 4 else ["C", pts])
            pending = [pts[-1]]
        elif op == "closePath":
            cur.append(["Z"])
            pending = []
    glyphs[ch] = dict(adv=gs[name].width, contours=contours)

body = pprint.pformat(glyphs, width=96, sort_dicts=False)

header = '''"""Quicksand-Bold glyph outlines, baked as data.

Quicksand is by Andrew Paglinawan, released under the SIL Open Font License 1.1.
The licence text ships alongside this generator in ../fonts/OFL.txt, which
permits embedding and redistribution of these outlines.

Only the eight glyphs the wordmark needs are kept. Contours are pen commands in
font units with y up and the baseline at 0; UPM is 1000 and cap height 700.
Regenerate with scripts/extract-glyphs.py if the typeface ever changes.
"""

UPM = 1000
CAP_HEIGHT = 700

'''

with open(OUT, "w") as fh:
    fh.write(header)
    fh.write("GLYPHS = ")
    fh.write(body)
    fh.write("\n")

print("wrote", OUT, len(glyphs), "glyphs")
