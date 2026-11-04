#!/usr/bin/env python3
"""Static brand cards, rendered by press/mediakit.py. They are the fallback when a per-post card can't be rendered or
hosted (so a post still carries an image), and the original pin cards. No counts on them, so they never go stale.
Output: worker/assets/press/card-<shape>.png and pin-<n>.png, served by the Worker. Rebuild: python3 press/make_cards.py"""
from pathlib import Path

import mediakit

OUT = Path(__file__).resolve().parent.parent / "worker" / "assets" / "press"
OPENERS = ["The tender you never saw is the one somebody else won.",
           "Find it while there is still time to write a good proposal.",
           "One calm page instead of ten portals."]
BODY = ("Open public tenders by country, from 13 public sources read every morning: the World Bank, UN agencies, the EBRD, "
        "EU TED and national portals. Soonest deadline first, each linked to the original notice.")

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for shape in mediakit.SHAPES:
        (OUT / f"card-{shape}.png").write_bytes(mediakit.render("headline", shape, {"kicker": "TENDER INTELLIGENCE", "headline": OPENERS[0], "body": BODY, "seed": "brand-0"}))
    for i, o in enumerate(OPENERS):
        (OUT / f"pin-{i + 1}.png").write_bytes(mediakit.render("headline", "pin", {"kicker": "TENDER INTELLIGENCE", "headline": o, "body": BODY, "seed": "brand-0"}))
    print("ok", sorted(p.name for p in OUT.glob("*.png")))
