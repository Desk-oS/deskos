#!/usr/bin/env python3
"""Pin cards for the press (1000x1500, Pinterest's 2:3). Static on purpose: no counts, so a card never goes stale.
Output: worker/assets/press/pin-<n>.png, served by the Worker at /press/pin-<n>.png. Rebuild: python3 press/make_cards.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "worker" / "assets" / "press"
BG, BG2, ACC, INK, MUT = "#0e2a47", "#173d63", "#60a5fa", "#f1f6fc", "#a9bdd3"
B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
R = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
OPENERS = ["The tender you never saw is the one somebody else won.",
           "Find it while there is still time to write a good proposal.",
           "One calm page instead of ten portals."]


def wrap(d, text, font, width):
    lines, cur = [], ""
    for w in text.split(" "):
        t = (cur + " " + w).strip()
        if d.textlength(t, font=font) <= width:
            cur = t
        else:
            lines.append(cur)
            cur = w
    return lines + [cur]


def card(n, opener):
    im = Image.new("RGB", (1000, 1500), BG)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 1180, 1000, 1500], fill=BG2)
    d.rectangle([80, 110, 200, 122], fill=ACC)
    d.text((80, 150), "DeskOS", font=ImageFont.truetype(B, 54), fill=INK)
    d.text((80, 222), "Tender intelligence", font=ImageFont.truetype(R, 34), fill=MUT)
    y = 360
    f = ImageFont.truetype(B, 74)
    for line in wrap(d, opener, f, 840):
        d.text((80, y), line, font=f, fill=INK)
        y += 92
    y += 50
    f2 = ImageFont.truetype(R, 40)
    for para in ["Open public tenders, by country, from 13 public sources read every morning:",
                 "World Bank · UN agencies · EBRD · EU\u00a0TED · national portals.",
                 "Soonest deadline first, each linked to the original notice."]:
        for line in wrap(d, para, f2, 840):
            d.text((80, y), line, font=f2, fill=MUT if para.startswith("World") else INK)
            y += 54
        y += 22
    d.text((80, 1240), "Free to read, no sign-up", font=ImageFont.truetype(B, 46), fill=ACC)
    d.text((80, 1318), "deskos.deskos.workers.dev/tenders", font=ImageFont.truetype(R, 40), fill=INK)
    assert y < 1180, f"card {n} text overflows ({y})"
    im.save(OUT / f"pin-{n}.png", optimize=True)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for i, o in enumerate(OPENERS):
        card(i + 1, o)
    print("ok", sorted(p.name for p in OUT.glob("pin-*.png")))
