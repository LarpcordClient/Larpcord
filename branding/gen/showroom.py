"""Static contact sheet: one self-contained HTML page of every concept."""

import html
import os

CSS = """
:root{
  --ink:#14101f; --ink2:#1c1631; --line:#2e2650;
  --cream:#f3eefe; --dim:#b3a9d4; --violet:#8d6ef5;
  --mono:ui-monospace,SFMono-Regular,Menlo,monospace;
}
*{box-sizing:border-box}
body{margin:0;background:var(--ink);color:var(--cream);
  font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  -webkit-font-smoothing:antialiased}
.wrap{max-width:1180px;margin:0 auto;padding:56px 28px 96px}
h1{font-size:clamp(1.9rem,4vw,2.8rem);letter-spacing:-.03em;margin:0 0 10px;font-weight:800}
.lede{color:var(--dim);max-width:66ch;margin:0 0 44px;font-size:1.03rem}
h2{font-family:var(--mono);font-size:.72rem;letter-spacing:.14em;text-transform:uppercase;
  color:var(--dim);margin:0 0 18px;font-weight:600}
.group{margin-bottom:64px}
.row{display:grid;grid-template-columns:repeat(auto-fill,minmax(258px,1fr));gap:20px}
.card{background:var(--ink2);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.stage{display:flex;align-items:center;justify-content:center;min-height:236px;padding:22px}
.stage.light{background:#f6f5fa}
.stage img{max-width:100%;max-height:210px;display:block}
.stage img.icon{width:180px;height:180px}
.meta{padding:12px 15px;border-top:1px solid var(--line);display:flex;
  justify-content:space-between;gap:10px;align-items:baseline}
.meta b{font-size:.88rem;font-weight:600}
.meta code{font-family:var(--mono);font-size:.7rem;color:var(--dim)}
.sizes{display:flex;align-items:center;gap:14px;padding:12px 15px;
  border-top:1px solid var(--line);background:#181231;min-height:56px}
.sizes span{font-family:var(--mono);font-size:.62rem;color:var(--dim);
  display:flex;flex-direction:column;align-items:center;gap:5px}
.sizes img{image-rendering:auto}
.wide{grid-template-columns:1fr}
.wide .stage{min-height:0;padding:26px}
.wide .stage img{width:100%;max-height:none}
.note{font-size:.83rem;color:var(--dim);margin:0 0 26px;padding-left:14px;
  border-left:2px solid var(--line)}
.swatches{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 44px}
.sw{display:flex;align-items:center;gap:8px;font-family:var(--mono);font-size:.72rem;
  color:var(--dim);border:1px solid var(--line);border-radius:7px;padding:7px 11px}
.sw i{width:15px;height:15px;border-radius:4px;display:block}
"""


def _card(title, sub, img, cls="", light=False, sizes=None, sizes_base=None):
    stage_cls = "stage light" if light else "stage"
    parts = [
        '<div class="card">',
        f'<div class="{stage_cls}"><img class="{cls}" src="{html.escape(img)}" alt="{html.escape(title)}"></div>',
        f'<div class="meta"><b>{html.escape(title)}</b><code>{html.escape(sub)}</code></div>',
    ]
    if sizes:
        cells = []
        for s in sizes:
            cells.append(f'<span>{s}<img src="{html.escape(sizes_base)}-{s}.png" width="{s}" height="{s}" alt=""></span>')
        parts.append('<div class="sizes">' + "".join(cells) + "</div>")
    parts.append("</div>")
    return "".join(parts)


def write(path, groups, palette_rows):
    sw = "".join(
        f'<div class="sw"><i style="background:{hexv}"></i>{name} {hexv}</div>'
        for name, hexv in palette_rows
    )

    body = [
        '<!doctype html><html lang="en"><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width,initial-scale=1">',
        '<title>Larpcord brand concepts</title>',
        f"<style>{CSS}</style></head><body><div class=\"wrap\">",
        "<h1>Larpcord brand concepts</h1>",
        '<p class="lede">Every construction, treatment and lockup, rendered by the same '
        "generator. Pick by eye: each tile is shown at 512px and again at real icon sizes, "
        "on both the plum surface and a light one, because a mark that only works large is "
        "not a mark.</p>",
        f'<div class="swatches">{sw}</div>',
    ]

    for title, note, items in groups:
        body.append('<section class="group">')
        body.append(f"<h2>{html.escape(title)}</h2>")
        if note:
            body.append(f'<p class="note">{html.escape(note)}</p>')
        if items and items[0].get("wide"):
            body.append('<div class="row wide">')
        else:
            body.append('<div class="row">')
        for it in items:
            body.append(_card(
                it["label"], it["id"], it["img"],
                cls="icon" if it.get("icon") else "",
                light=it.get("light", False),
                sizes=it.get("sizes"),
                sizes_base=it.get("sizes_base", ""),
            ))
        body.append("</div></section>")

    body.append("</div></body></html>")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(body))
    return path
