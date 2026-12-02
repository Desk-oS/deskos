#!/usr/bin/env python3
"""Bidfold press: one honest post a day on the company's own accounts.

Runs after the daily tender harvest (.github/workflows/harvest.yml), so every number in a post is the real count
that was just written to D1. What it posts, in order:

  1. a post the owner queued in the console (Posting tab -> "Queue for auto-post"), oldest first; otherwise
  2. today's country spotlight: open notices in one country (rotating daily), the sources they came from, and the
     public /tenders/<cc> page. No sign-up wall, nothing invented, every notice links to the original.

Rails (each switches itself on when its secret exists and stays silent until then):
  bsky       DESKOS_BSKY_ID + DESKOS_BSKY_PASS (app password)
  mastodon   DESKOS_MASTODON_TOKEN (+ DESKOS_MASTODON_INSTANCE, default https://mastodon.social)
  nostr      DESKOS_NOSTR_NSEC (nsec1... or hex)
  discord    DESKOS_DISCORD_WEBHOOK (the Bidfold server's channel webhook)
  facebook   DESKOS_BUFFER_KEY (Buffer API key; the Facebook Page connected in that Buffer account)
  pinterest  DESKOS_BUFFER_KEY; board DESKOS_PINBOARD (default: the "Tender Intelligence" board), image: the Bidfold
             pin cards served at /press/pin-<n>.png (press/make_cards.py), or DESKOS_PIN_IMAGE
  blogger    DESKOS_BLOGGER_EMAIL (the blog's post-by-email address; it is the secret): the press queues an HTML post in
             the D1 outbox and the Worker's Gmail lane mails it within 20 minutes. Subject = title, body = post. Our own blog.
  tumblr     DESKOS_TUMBLR_CONSUMER_KEY/_SECRET + DESKOS_TUMBLR_TOKEN/_TOKEN_SECRET (OAuth 1.0a; press/oauth1.py)
  linkedin   DESKOS_BUFFER_KEY and a LinkedIn channel connected in Buffer (waits, never fails, until then)

Press v3 (playbook/PRESS-V3.md): the day's material becomes one story (story()); native.py writes each platform's post
in that platform's own shape and the findability gate (native.gate) holds any post that would not be found or read.

Cadence and parking come from the console (D1 `rails`: per_week, parked). A rail never gets the same item twice.
State lives in D1 settings: press_ledger (per rail: last post, recent item ids) and press_last (the last run,
shown in the console). Public posts on our own accounts only: no DMs, no mentions, no mass sends.

  python3 press/press.py               dry run: compose and show what each rail would post
  python3 press/press.py --live        publish what is due
  python3 press/press.py --live --force --only bsky,mastodon   ignore cadence (a test post), limited rails
"""
from __future__ import annotations

import argparse
import asyncio
import datetime as dt
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "harvest"))
import harvest as hv  # noqa: E402  (D1 client, sources, countries)
import oauth1  # noqa: E402
import html as _html  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import native  # noqa: E402  press v3: one story, written natively per platform (playbook/PRESS-V3.md)

SITE = os.getenv("DESKOS_SITE_URL", "https://deskos.bidfold.workers.dev").rstrip("/")
UA = "Bidfold-press/1.0 (+https://deskos.bidfold.workers.dev)"
NOSTR_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://nostr.mom", "wss://relay.snort.social"]
SHORT = {s["id"]: s["short"] for s in hv.SOURCES}
CNAME = {c["cc"]: c["name"] for c in hv.COUNTRIES} if isinstance(hv.COUNTRIES, list) else {k: (v.get("name") if isinstance(v, dict) else v) for k, v in hv.COUNTRIES.items()}

# Rails Bidfold can publish to by API, and why the others wait (shown in the console).
LIVE_RAILS = ["bsky", "mastodon", "nostr", "discord", "facebook", "pinterest", "blogger", "tumblr", "linkedin"]
WAITING = {
    "devto": "needs a DEV API key (Settings, Extensions, DEV Community API Keys)",
    "reddit": "Reddit needs an approved API app; promotional posts would also break most subreddits' rules",
    "medium": "Medium no longer issues API tokens to new accounts",
    "quora": "Quora has no posting API",
    "itch": "itch.io's API is read-only (no devlog posting)",
    "x": "off by owner rule (no X rail)",
    "instagram": "not connected in Buffer yet (needs an image per post)",
    "threads": "not connected in Buffer yet",
    "youtube": "video only; not connected",
    "tiktok": "video only; not connected",
    "gbp": "not connected",
}
LABELS = {"bsky": "Bluesky", "mastodon": "Mastodon", "nostr": "Nostr", "discord": "Discord (Bidfold server)", "facebook": "Facebook page",
          "pinterest": "Pinterest", "tumblr": "Tumblr", "devto": "DEV Community", "reddit": "Reddit", "medium": "Medium", "quora": "Quora",
          "itch": "itch.io", "blogger": "Blogger (desk-os.blogspot.com)", "linkedin": "LinkedIn (via Buffer)"}
DEFAULT_PER_WEEK = {"bsky": 7, "mastodon": 7, "nostr": 7, "discord": 7, "facebook": 5, "pinterest": 3, "blogger": 3, "tumblr": 5, "linkedin": 3}
PINBOARD = "1121959394610546924"  # deskos0871 / "Tender Intelligence" (Buffer's channel metadata lists no boards, so it is pinned here)
TUMBLR_BLOG = "desk-os"
OPENERS = [
    "The tender you never saw is the one somebody else won.",
    "Find it while there is still time to write a good proposal.",
    "One calm page instead of ten portals.",
]


def env(k: str, default: str = "") -> str:
    return (os.environ.get(k) or default).strip()


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---------------------------------------------------------------- http (patched in tests)
def http(method: str, url: str, *, data=None, headers=None, form=None, raw=None, timeout=30):
    h = {"User-Agent": UA, "Accept": "application/json"}
    h.update(headers or {})
    body = None
    if raw is not None:
        body = raw
    elif form is not None:
        body = urllib.parse.urlencode(form).encode()
        h["Content-Type"] = "application/x-www-form-urlencoded"
    elif data is not None:
        body = json.dumps(data).encode()
        h["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw[:1] in (b"{", b"[") else raw.decode("utf-8", "replace"))
    except urllib.error.HTTPError as e:
        raw = e.read()
        e.close()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw.decode("utf-8", "replace")[:300]


class RailError(Exception):
    pass


def ok_or_raise(status, body, what):
    if not (200 <= status < 300):
        msg = body.get("message") or body.get("error") if isinstance(body, dict) else str(body)
        raise RailError(f"{what}: HTTP {status} {str(msg)[:160]}")
    return body


def multipart(fields: dict, file_field: str, filename: str, data: bytes, mime: str) -> tuple[bytes, str]:
    b = "----deskos" + hashlib.sha1(data[:64] + str(time.time()).encode()).hexdigest()[:16]
    out = b"".join(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items())
    out += f'--{b}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\nContent-Type: {mime}\r\n\r\n'.encode() + data + f"\r\n--{b}--\r\n".encode()
    return out, f"multipart/form-data; boundary={b}"


# ---------------------------------------------------------------- composing
def fit(text: str, limit: int) -> str:
    """Cut at a word boundary with an ellipsis so it fits `limit` characters."""
    text = re.sub(r"[ \t]+", " ", text).strip()
    if len(text) <= limit:
        return text
    # prefer whole sentences when that keeps at least half the room
    ends = [m.end() for m in re.finditer(r"[.!?](?=\s)", text[: limit + 1])]
    if ends and ends[-1] >= limit // 2:
        return text[: ends[-1]].strip()
    cut = text[: limit - 1]
    cut = cut[: cut.rfind(" ")] if " " in cut[limit // 2:] else cut
    return cut.rstrip(" ,.;:") + "…"


def hashtags(item: dict, n: int) -> str:
    return " ".join("#" + t for t in item.get("hashtags", [])[:n])


HOOKS7 = [
    "{n7} public tenders in {country} close within 7 days. The one you never saw is the one somebody else wins.",
    "{n7} tenders in {country} stop taking bids this week. Here are the first three.",
    "This week {n7} public contracts in {country} close. Still time for a good proposal, if you start today.",
]
HOOKS0 = [
    "Find the tender while there is still time to write a good proposal.",
    "Ten procurement portals, or one calm page. Here is {country} today.",
]
LI_HOOKS = [
    "A proposal written in three weeks usually beats one written in three days. Seeing the notice early is half the work.",
    "Deadlines are rarely the hard part of public procurement. Seeing the notice in time is.",
    "The tender you never saw is the one somebody else won.",
]
TIPS = [
    "Register on the buyer's portal today: new suppliers can wait days for approval.",
    "Read the eligibility rules before the scope. Many notices are limited to locally registered firms.",
    "Put the clarification deadline in your calendar, not just the closing date. Answers go to every bidder.",
    "Check the time zone on the closing date. Portals close to the minute.",
    "Keep a ready folder of the documents every bid asks for: registration, tax clearance, CVs, references.",
    "Before you write, list the evaluation criteria and their weights. Write to those, in that order.",
    "Ask one sharp clarification question. Buyers notice bidders who have read the documents.",
    "Price last. Settle the method, the team and the plan first, then cost them.",
]
QUESTIONS = ["Which sector are you bidding in this month?", "What slows your team down most: finding tenders or writing the bid?",
             "Do you bid alone or with partners on bigger tenders?"]


def _day_n(item: dict) -> int:
    try:
        return (dt.date.fromisoformat((item.get("day") or "2026-01-01")[:10]) - dt.date(2026, 1, 1)).days
    except ValueError:
        return 0


def story(item: dict) -> dict:
    """The day's material as a press v3 story: real counts and notices, no invented claims."""
    if "_story" in item:
        return item["_story"]
    n = _day_n(item)
    f = item.get("facts")
    tags_ = item.get("hashtags") or ["Tenders", "Procurement", "PublicProcurement", "GovernmentContracts", "RFP", "Bids"]
    alt = ""
    try:
        import mediakit
        alt = mediakit.alt_text(*card_data(item))
    except Exception:  # noqa: BLE001  the gate reports a missing alt; the post is held, not broken
        alt = ""
    if f:
        c, total, n7 = f["country"], f["total"], f["within7"]
        hook = (HOOKS7[n % len(HOOKS7)] if n7 else HOOKS0[n % len(HOOKS0)]).format(n7=f"{n7:,}", total=f"{total:,}", country=c)
        word = "tender" if total == 1 else "tenders"
        summary = (f"{total:,} open public {word} in {c} today, from {f['srcs']}." + (f" {n7:,} close within 7 days." if n7 else "")
                   + " Soonest deadline first, each linked to the original notice. No sign-up needed to read it.")
        pts = [f"Closes {human_date(r['deadline'], short=True)}: {fit(r['title'], 90)}" + (f" ({fit(r['org'], 45)})" if (r.get('org') or '').strip() else "")
               for r in f["soonest"][:3]]
        lede_ = f"{total:,} open public {word} in {c} today, from {f['srcs']}, soonest deadline first." if not n7 else \
            f"{total:,} open in all, from {f['srcs']}. Each one links to the original notice."
        st = {"keyphrase": f"open tenders in {c}", "title": item.get("short_title") or item["title"],
              "blog_title": item.get("seo_title") or item["title"],
              "pin_title": f"Open tenders in {c}: {total:,} public notices" + (f", {n7:,} closing within 7 days" if n7 else ""),
              "hook": hook, "lede": lede_, "hooks": {"linkedin": LI_HOOKS[n % len(LI_HOOKS)]}, "summary": summary, "points": pts,
              "points_title": f"Tenders in {c} closing soonest", "takeaway": TIPS[n % len(TIPS)], "question": QUESTIONS[n % len(QUESTIONS)],
              "topics": ["tenders", f"{c.lower()} tenders", "public procurement", "government contracts", "procurement", "tender opportunities",
                         "bidding", "rfp", c.lower()],
              "link_text": f"All open tenders in {c}, soonest deadline first"}
    else:
        head = (item.get("headline") or "").strip()
        body = (item.get("body") or "").strip()
        st = {"keyphrase": "", "title": item.get("seo_title") or item["title"], "hook": head or fit(body, 140),
              "summary": fit(body, 280) if head else fit(body, 280), "points": [], "takeaway": TIPS[n % len(TIPS)],
              "question": QUESTIONS[n % len(QUESTIONS)], "topics": [t.lower() for t in item.get("tags") or ["tenders", "procurement"]] + ["public procurement", "government contracts", "bidding"],
              "link_text": "The full, dated comparison" if "/compare" in (item.get("url") or "") else
              "Award Radar: who won in your country, at what price" if "/awards" in (item.get("url") or "") else "Open tenders by country"}
        if "/awards" in (item.get("url") or "") or "/compare" in (item.get("url") or ""):
            st["topics"] += ["contract awards", "world bank", "tender intelligence", "africa"]
    st.update(id=item["id"], url=item["url"], hashtags=tags_, alt=alt, long_html=long_html(item))
    item["_story"] = st
    return st


def item_texts(item: dict) -> dict:
    """Per-rail posts, each written natively for its platform (press v3, native.py); see playbook/PRESS-V3.md."""
    return native.compose_all(story(item), LIVE_RAILS)


def _post(item: dict, rail: str, post) -> dict:
    return post if isinstance(post, dict) else native.COMPOSE[rail](story(item))


def spotlight(db, day: str) -> dict | None:
    """Today's country: rotate daily through countries with at least 10 open notices."""
    rows = db.q("SELECT v FROM settings WHERE k = 'harvest_counts'")[0]["results"]
    counts = json.loads(rows[0]["v"]).get("cc", {}) if rows else {}
    eligible = sorted(cc for cc, n in counts.items() if n >= 10 and cc in CNAME)
    if not eligible:
        return None
    n_day = (dt.date.fromisoformat(day) - dt.date(2026, 1, 1)).days
    cc = eligible[n_day % len(eligible)]
    by_src = db.q("SELECT source, COUNT(*) AS n FROM notices WHERE cc = ? AND (deadline = '' OR deadline >= ?) GROUP BY source ORDER BY n DESC", [cc, day])[0]["results"]
    total = sum(r["n"] for r in by_src)
    if total < 1:
        return None
    names = [SHORT.get(r["source"], r["source"]) for r in by_src]
    srcs = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
    country = CNAME[cc]
    opener = OPENERS[n_day % len(OPENERS)]
    word = "tender" if total == 1 else "tenders"
    body = (f"{total:,} open public {word} in {country} today, from {srcs}. Soonest deadline first, each linked to the "
            f"original notice. Free to read, no sign-up.")
    tag_country = re.sub(r"[^A-Za-z0-9]", "", country)
    facts = country_facts(db, cc, day)
    facts.update(total=total, by_src=[(SHORT.get(r["source"], r["source"]), r["n"]) for r in by_src], srcs=srcs, country=country)
    kind_tags = [{"works": "Construction", "consulting": "Consulting", "goods": "Supply", "services": "Services"}[k] for k, _ in facts["kinds"][:2] if k != "other"]
    date_h = human_date(day)
    seo_title = f"Open public tenders in {country} today ({date_h}): {total:,} {word} from {srcs}"
    seo_desc = (f"{total:,} open public {word} in {country} on {date_h}, from {srcs}. "
                + (f"{facts['within7']} close within 7 days. " if facts["within7"] else "")
                + "Soonest deadline first, each linked to the original notice. Free to read, no sign-up.")
    return {"id": f"daily-{day}", "kind": "spotlight", "headline": opener, "body": body, "url": f"{SITE}/tenders/{cc.lower()}",
            "title": f"Open tenders in {country}", "tags": ["tenders", "procurement", tag_country],
            "hashtags": ["Tenders", f"{tag_country}Tenders", "Procurement", "PublicProcurement", tag_country] + kind_tags + ["GovernmentContracts", "RFP"],
            "seo_title": seo_title, "seo_desc": seo_desc, "facts": facts, "short_title": f"Open public tenders in {country} today ({date_h})",
            "cc": cc, "day": day, "card": n_day % len(OPENERS) + 1}


KIND_RULES = [("works", r"work|obra|construct|civil|infrastruct"), ("goods", r"good|suppl|suministro|compraventa|equipment|purchase"),
              ("consulting", r"consult|expression of interest|\beoi\b|méritos|meritos|advis|study|assessment|rfp"), ("services", r"servic|prestación|prestacion")]


def kind_bucket(kind: str, method: str = "", title: str = "") -> str:
    t = f"{kind} {method}".lower()
    for b, rx in KIND_RULES:
        if re.search(rx, t):
            return b
    for b, rx in KIND_RULES[:3]:  # the notice type says nothing (RFQ, Tender): look at the title
        if re.search(rx, title.lower()):
            return b
    return "other"


def human_date(day: str, short: bool = False) -> str:
    d = dt.date.fromisoformat(day[:10])
    return d.strftime("%-d %b") if short else d.strftime("%-d %B %Y")


def country_facts(db, cc: str, day: str) -> dict:
    """Real facts for one country's open notices, for the cards and the long post. One query, at most 400 rows."""
    rows = db.q("SELECT title, org, deadline, url, source, kind, method FROM notices WHERE cc = ? AND deadline >= ? ORDER BY deadline, title LIMIT 400",
                [cc, day])[0]["results"]
    d0 = dt.date.fromisoformat(day)
    within = lambda n: sum(1 for r in rows if r["deadline"] and dt.date.fromisoformat(r["deadline"][:10]) <= d0 + dt.timedelta(days=n))  # noqa: E731
    kinds, orgs = {}, {}
    for r in rows:
        b = kind_bucket(r.get("kind", ""), r.get("method", ""), r.get("title", ""))
        kinds[b] = kinds.get(b, 0) + 1
        o = (r.get("org") or "").strip()
        if o:
            orgs[o] = orgs.get(o, 0) + 1
    return {"soonest": [r for r in rows if r["url"]][:10], "within7": within(7), "within30": within(30), "sampled": len(rows),
            "kinds": sorted(kinds.items(), key=lambda x: -x[1]), "orgs": sorted(orgs.items(), key=lambda x: -x[1])[:5],
            "last": rows[-1]["deadline"] if rows else ""}


def queued(db) -> dict | None:
    r = db.q("SELECT item_id, headline, body, cta_url FROM content WHERE status = 'queued' ORDER BY created_at LIMIT 1")[0]["results"]
    if not r:
        return None
    c = r[0]
    return {"id": c["item_id"], "kind": "queued", "headline": c["headline"], "body": c["body"], "url": c["cta_url"] or f"{SITE}/tenders",
            "title": c["headline"], "tags": ["tenders", "procurement"], "card": 1, "seo_title": c["headline"],
            "hashtags": ["Tenders", "Procurement", "PublicProcurement", "GovernmentContracts", "RFP", "Bids"]}


# ---------------------------------------------------------------- rails
def creds(rail: str) -> bool:
    need = {"bsky": ["DESKOS_BSKY_ID", "DESKOS_BSKY_PASS"], "mastodon": ["DESKOS_MASTODON_TOKEN"], "nostr": ["DESKOS_NOSTR_NSEC"],
            "discord": ["DESKOS_DISCORD_WEBHOOK"], "facebook": ["DESKOS_BUFFER_KEY"], "pinterest": ["DESKOS_BUFFER_KEY"],
            "blogger": ["DESKOS_BLOGGER_EMAIL"], "linkedin": ["DESKOS_BUFFER_KEY"],
            "tumblr": ["DESKOS_TUMBLR_CONSUMER_KEY", "DESKOS_TUMBLR_CONSUMER_SECRET", "DESKOS_TUMBLR_TOKEN", "DESKOS_TUMBLR_TOKEN_SECRET"]}[rail]
    return all(env(k) for k in need)


def _utf8_span(text: str, part: str) -> tuple[int, int]:
    i = text.rfind(part)
    start = len(text[:i].encode("utf-8"))
    return start, start + len(part.encode("utf-8"))


def bsky_facets(text: str) -> list:
    """Link and hashtag facets with UTF-8 byte offsets."""
    out = []
    for m in re.finditer(r"https?://\S+", text):
        b0 = len(text[:m.start()].encode())
        out.append({"index": {"byteStart": b0, "byteEnd": b0 + len(m.group(0).encode())}, "features": [{"$type": "app.bsky.richtext.facet#link", "uri": m.group(0)}]})
    for m in re.finditer(r"(?<!\S)#([A-Za-z][A-Za-z0-9]{1,63})", text):
        t0 = len(text[:m.start()].encode())
        out.append({"index": {"byteStart": t0, "byteEnd": t0 + len(m.group(0).encode())}, "features": [{"$type": "app.bsky.richtext.facet#tag", "tag": m.group(1)}]})
    return out


def pub_bsky(item, text):
    p = _post(item, "bsky", text)
    s, d = http("POST", "https://bsky.social/xrpc/com.atproto.server.createSession", data={"identifier": env("DESKOS_BSKY_ID"), "password": env("DESKOS_BSKY_PASS")})
    sess = ok_or_raise(s, d, "login")
    auth = {"Authorization": f"Bearer {sess['accessJwt']}"}
    external = {"uri": item["url"], "title": p["card"]["title"], "description": p["card"]["description"]}
    img = media(item, "wide")
    if img["png"]:
        s2, up = http("POST", "https://bsky.social/xrpc/com.atproto.repo.uploadBlob", raw=img["png"], headers={**auth, "Content-Type": "image/png"})
        external["thumb"] = ok_or_raise(s2, up, "image upload")["blob"]
    rec = {"$type": "app.bsky.feed.post", "text": p["text"], "createdAt": now_iso(), "langs": ["en"], "facets": bsky_facets(p["text"]),
           "embed": {"$type": "app.bsky.embed.external", "external": external}}
    if p.get("tags"):
        rec["tags"] = p["tags"][:8]  # searchable, not shown: keeps the post itself clean
    s, d = http("POST", "https://bsky.social/xrpc/com.atproto.repo.createRecord", headers=auth,
                data={"repo": sess["did"], "collection": "app.bsky.feed.post", "record": rec})
    d = ok_or_raise(s, d, "post")
    root = parent = {"uri": d["uri"], "cid": d.get("cid", "")}
    for i, t in enumerate(p.get("replies") or []):  # the value lives in the thread: the notices themselves, then the tip and the link
        try:
            r = {"$type": "app.bsky.feed.post", "text": t, "createdAt": now_iso(), "langs": ["en"], "facets": bsky_facets(t),
                 "reply": {"root": root, "parent": parent}}
            s3, d3 = http("POST", "https://bsky.social/xrpc/com.atproto.repo.createRecord", headers=auth,
                          data={"repo": sess["did"], "collection": "app.bsky.feed.post", "record": r})
            d3 = ok_or_raise(s3, d3, f"reply {i + 1}")
            parent = {"uri": d3["uri"], "cid": d3.get("cid", "")}
        except Exception as e:  # noqa: BLE001  the main post is up; a lost reply is reported, never retried as a new post
            print(f"  bsky       reply {i + 1} failed: {type(e).__name__}: {str(e)[:120]}", flush=True)
            break
    return f"https://bsky.app/profile/{sess.get('handle') or env('DESKOS_BSKY_ID')}/post/{d['uri'].rsplit('/', 1)[-1]}"


def pub_mastodon(item, text):
    p = _post(item, "mastodon", text)
    text = p["text"]
    inst = env("DESKOS_MASTODON_INSTANCE", "https://mastodon.social").rstrip("/")
    auth = {"Authorization": f"Bearer {env('DESKOS_MASTODON_TOKEN')}"}
    img, form = media(item, "square"), [("status", text), ("visibility", "public"), ("language", "en")]
    if img["png"]:
        body, ctype = multipart({"description": (p.get("alt") or img["alt"])[:1500]}, "file", "card.png", img["png"], "image/png")
        s0, up = http("POST", f"{inst}/api/v2/media", raw=body, headers={**auth, "Content-Type": ctype}, timeout=60)
        mid = ok_or_raise(s0, up, "image upload")["id"]
        for _ in range(6):  # 202 = still processing; a status with an unready image is refused
            if s0 == 200 or (isinstance(up, dict) and up.get("url")):
                break
            time.sleep(2)
            s0, up = http("GET", f"{inst}/api/v1/media/{mid}", headers=auth)
        form.append(("media_ids[]", mid))
    s, d = http("POST", f"{inst}/api/v1/statuses", form=form,
                headers={"Authorization": f"Bearer {env('DESKOS_MASTODON_TOKEN')}", "Idempotency-Key": hashlib.sha256(f"deskos|{item['id']}".encode()).hexdigest()})
    return ok_or_raise(s, d, "post").get("url", "")


def pub_discord(item, text):
    text = _post(item, "discord", text)["text"]
    url = env("DESKOS_DISCORD_WEBHOOK")
    img = media(item, "wide")
    embed = {"title": (item.get("seo_title") or item["title"])[:256], "url": item["url"], "description": fit(item.get("seo_desc") or item["body"], 400), "color": 0x60A5FA}
    if img["url"]:
        embed["image"] = {"url": img["url"]}
    s, d = http("POST", url + ("&" if "?" in url else "?") + "wait=true", data={"username": "Bidfold", "content": text, "embeds": [embed], "allowed_mentions": {"parse": []}})
    d = ok_or_raise(s, d, "webhook")
    return f"discord message {d.get('id', '')}"


# Nostr: NIP-01 kind 1 note, BIP-340 Schnorr signature (coincurve), sent to several relays.
_CH = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def _polymod(values):
    gen, chk = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3], 1
    for v in values:
        b = chk >> 25
        chk = (chk & 0x1FFFFFF) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if (b >> i) & 1 else 0
    return chk


def _conv(data, f, t, pad=True):
    acc = bits = 0
    out, maxv = [], (1 << t) - 1
    for v in data:
        acc = (acc << f) | v
        bits += f
        while bits >= t:
            bits -= t
            out.append((acc >> bits) & maxv)
    if pad and bits:
        out.append((acc << (t - bits)) & maxv)
    return out


def bech32_encode(hrp: str, data: bytes) -> str:
    d = _conv(data, 8, 5)
    hx = [ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp]
    pm = _polymod(hx + d + [0] * 6) ^ 1
    return hrp + "1" + "".join(_CH[x] for x in d + [(pm >> 5 * (5 - i)) & 31 for i in range(6)])


def bech32_decode(s: str) -> bytes:
    s = s.lower()
    pos = s.rfind("1")
    data = [_CH.index(c) for c in s[pos + 1:]][:-6]
    return bytes(_conv(data, 5, 8, pad=False))


def nostr_secret() -> bytes:
    v = env("DESKOS_NOSTR_NSEC")
    b = bech32_decode(v) if v.startswith("nsec1") else bytes.fromhex(v)
    if len(b) != 32:
        raise RailError("DESKOS_NOSTR_NSEC is not a 32-byte key")
    return b


def nostr_event(content: str, tags: list, sec: bytes, created: int | None = None) -> dict:
    from coincurve import PrivateKey
    pk = PrivateKey(sec)
    pub = pk.public_key.format(compressed=True)[1:].hex()
    created = created or int(time.time())
    ser = json.dumps([0, pub, created, 1, tags, content], separators=(",", ":"), ensure_ascii=False)
    eid = hashlib.sha256(ser.encode("utf-8")).digest()
    sig = pk.sign_schnorr(eid, os.urandom(32))
    return {"id": eid.hex(), "pubkey": pub, "created_at": created, "kind": 1, "tags": tags, "content": content, "sig": sig.hex()}


async def _relay_send(url: str, ev: dict, timeout: float = 12.0) -> bool:
    import websockets
    try:
        async with websockets.connect(url, open_timeout=timeout, close_timeout=3, user_agent_header=UA) as ws:
            await ws.send(json.dumps(["EVENT", ev]))
            end = time.time() + timeout
            while time.time() < end:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=max(0.5, end - time.time())))
                if msg and msg[0] == "OK" and msg[1] == ev["id"]:
                    return bool(msg[2])
    except Exception:  # noqa: BLE001  one slow relay never fails the note
        return False
    return False


def pub_nostr(item, text):
    text = _post(item, "nostr", text)["text"]
    img = media(item, "square")
    tags = [["t", t] for t in dict.fromkeys(x.lower() for x in item.get("tags", []) + item.get("hashtags", []))] + [["r", item["url"]]]
    if img["url"]:
        text = f"{text}\n\n{img['url']}"
        tags.append(["imeta", f"url {img['url']}", "m image/png", f"dim {img['w']}x{img['h']}", f"alt {img['alt'][:400]}"])
    ev = nostr_event(text, tags, nostr_secret())

    async def all_relays():
        return await asyncio.gather(*[_relay_send(r, ev) for r in NOSTR_RELAYS])
    oks = asyncio.run(all_relays())
    n = sum(oks)
    if not n:
        raise RailError("no relay accepted the note")
    return f"https://njump.me/{bech32_encode('note', bytes.fromhex(ev['id']))} ({n}/{len(NOSTR_RELAYS)} relays)"


BUFFER_MUTATION = ("mutation($i: CreatePostInput!) { createPost(input: $i) { __typename ... on PostActionSuccess { post { id status } } "
                   "... on InvalidInputError { message } ... on UnexpectedError { message } ... on LimitReachedError { message } } }")


def buffer_gql(query, variables=None):
    s, d = http("POST", "https://api.buffer.com", data={"query": query, "variables": variables or {}}, headers={"Authorization": f"Bearer {env('DESKOS_BUFFER_KEY')}"})
    d = ok_or_raise(s, d, "buffer")
    if d.get("errors"):
        raise RailError("buffer: " + str(d["errors"][0].get("message"))[:160])
    return d["data"]


_BUF: dict = {}


def buffer_channel(service: str) -> dict:
    if "channels" not in _BUF:
        chans = []
        for o in (buffer_gql("query { account { organizations { id } } }")["account"]["organizations"] or [])[:3]:
            q = "query($i: ChannelsInput!) { channels(input: $i) { id service name isDisconnected } }"
            chans += [c for c in buffer_gql(q, {"i": {"organizationId": o["id"]}})["channels"] if not c.get("isDisconnected")]
        _BUF["channels"] = chans
    for c in _BUF["channels"]:
        if c["service"] == service:
            return c
    raise RailError(f"no {service} channel connected in Buffer")


def buffer_post(inp: dict) -> str:
    res = buffer_gql(BUFFER_MUTATION, {"i": inp})["createPost"]
    if res.get("__typename") != "PostActionSuccess":
        raise RailError("buffer: " + str(res.get("message") or res.get("__typename"))[:160])
    return f"buffer post {res['post']['id']} ({res['post'].get('status', '')})"


def pub_facebook(item, text):
    p = _post(item, "facebook", text)
    ch = buffer_channel("facebook")
    img = media(item, "square")
    return buffer_post({"channelId": ch["id"], "text": p["text"], "mode": "shareNow", "schedulingType": "automatic",
                        "assets": [{"image": {"url": img["url"], "metadata": {"altText": (p.get("alt") or img["alt"])[:1000]}}}], "metadata": {"facebook": {"type": "post"}}})


def pub_linkedin(item, text):
    """LinkedIn through Buffer: a first-person professional post with the card. Waits until a LinkedIn channel is connected."""
    p = _post(item, "linkedin", text)
    try:
        ch = buffer_channel("linkedin")
    except RailError as e:
        raise WaitingError("LinkedIn is not connected in Buffer yet: connect the Bidfold LinkedIn page in Buffer; it posts on the next run") from e
    img = media(item, "wide")
    return buffer_post({"channelId": ch["id"], "text": p["text"], "mode": "shareNow", "schedulingType": "automatic",
                        "assets": [{"image": {"url": img["url"], "metadata": {"altText": (p.get("alt") or img["alt"])[:1000]}}}]})


def pub_pinterest(item, text):
    text = _post(item, "pinterest", text)
    ch = buffer_channel("pinterest")
    board = env("DESKOS_PINBOARD", PINBOARD)
    if not board:
        q = 'query($i: ChannelInput!) { channel(input: $i) { metadata { ... on PinterestMetadata { boards { serviceId name } } } } }'
        boards = ((buffer_gql(q, {"i": {"id": ch["id"]}})["channel"] or {}).get("metadata") or {}).get("boards") or []
        board = boards[0]["serviceId"] if boards else ""
    if not board:
        raise WaitingError("the Pinterest account has no board yet: create one board on Pinterest, then refresh the channel in Buffer")
    img = media(item, "pin")
    try:
        return _pin(ch, board, img, item, text)
    except RailError as e:
        if "board not found" in str(e).lower():  # Buffer only knows the boards it saw when the channel was last connected
            raise WaitingError("Buffer cannot see the Tender Intelligence board yet: in Buffer, refresh (or reconnect) the Pinterest channel; it posts on the next run") from e
        raise


def _pin(ch, board, img, item, p):
    """Pinterest is a search engine: keyword-first title, a natural description with no hashtags, real alt text."""
    return buffer_post({"channelId": ch["id"], "text": p["description"], "mode": "shareNow", "schedulingType": "automatic",
                        "assets": [{"image": {"url": env("DESKOS_PIN_IMAGE") or img["url"], "metadata": {"altText": (p.get("alt") or img["alt"])[:500]}}}],
                        "metadata": {"pinterest": {"boardServiceId": board, "title": p["title"], "url": p.get("link") or item["url"]}}})


class WaitingError(Exception):
    pass


_RUN: dict = {}  # the D1 client for rails that write to it (blogger, images)
E = _html.escape
ASSETS = Path(__file__).resolve().parent.parent / "worker" / "assets" / "press"
SHAPE_OF = {"bsky": "wide", "discord": "wide", "blogger": "wide", "mastodon": "square", "nostr": "square", "facebook": "square",
            "tumblr": "square", "pinterest": "pin"}


def card_data(item: dict) -> tuple[str, dict]:
    """What the card shows: only the post's own numbers, notices and words."""
    f = item.get("facts")
    if f:
        rows = [{"chip": human_date(r["deadline"], short=True), "title": r["title"]} for r in f["soonest"][:6]]
        return "stat", {"kicker": human_date(item["day"], short=True).upper() + " " + item["day"][:4], "number": f"{f['total']:,}",
                        "label": f"open public tenders in {f['country']} today", "sub": f"from {f['srcs']}", "rows": rows,
                        "rows_title": "Closing soonest", "seed": item.get("cc", item["id"])}
    return "headline", {"kicker": "DESKOS", "headline": item["headline"] or item["title"], "body": fit(item["body"], 230), "seed": item["id"]}


def media(item: dict, shape: str) -> dict:
    """Render this item's card for a shape and host it on the Worker (/m/<id>.png). Cached per run. Never raises: a
    render or hosting failure falls back to the static brand card for that shape, so the post still carries an image."""
    cache = item.setdefault("_media", {})
    if shape in cache:
        return cache[shape]
    import mediakit
    w, h = mediakit.SHAPES[shape]
    out = {"w": w, "h": h, "png": b"", "url": "", "alt": "", "src": ""}
    try:
        layout, data = card_data(item)
        out["png"] = mediakit.render(layout, shape, data)
        out["alt"] = mediakit.alt_text(layout, data)
        mid = re.sub(r"[^a-z0-9-]+", "-", f"{item['id']}-{shape}".lower()).strip("-")[:100] + "-" + hashlib.sha1(out["png"]).hexdigest()[:8]
        db = _RUN.get("db")
        if db is None:
            raise RailError("no database client for hosting")
        b64 = __import__("base64").b64encode(out["png"]).decode()
        parts = [b64[i:i + 60000] for i in range(0, len(b64), 60000)]
        for i, part in enumerate(parts):
            db.q("INSERT OR REPLACE INTO media (id, part, mime, data, created_at) VALUES (?, ?, 'image/png', ?, ?)", [mid, i, part, now_iso()])
        out.update(url=f"{SITE}/m/{mid}.png", src="card")
    except Exception as e:  # noqa: BLE001
        print(f"  media      {shape} fell back to the brand card: {type(e).__name__}: {str(e)[:120]}", flush=True)
        fb = ASSETS / f"card-{shape}.png"
        out.update(png=fb.read_bytes() if fb.is_file() else out["png"], url=f"{SITE}/press/card-{shape}.png",
                   alt=out["alt"] or f"Bidfold: {item['title']}", src="fallback")
    cache[shape] = out
    return out


def long_html(item, img: dict | None = None) -> str:
    """The long form for blogs (Blogger, Tumblr): answer first, then facts, the soonest notices, who is buying, how to
    use the list, and an FAQ. Written for people and for search and AI answer engines: dates, numbers, sources, links."""
    f, out = item.get("facts"), []
    if img and img.get("url"):
        out.append(f'<p><img src="{E(img["url"], quote=True)}" alt="{E(img["alt"], quote=True)}" width="{img["w"]}" height="{img["h"]}" style="max-width:100%;height:auto"></p>')
    if f:
        c, date_h = f["country"], human_date(item["day"])
        out.append(f"<p><b>As of {date_h}, Bidfold lists {f['total']:,} open public tender{'s' if f['total'] != 1 else ''} in {E(c)}</b>, "
                   f"from {E(f['srcs'])}. " + (f"The earliest closes on {human_date(f['soonest'][0]['deadline'])}; " if f["soonest"] else "")
                   + (f"{f['within7']} close within the next 7 days and {f['within30']} within 30 days. " if f["within30"] else "")
                   + "Every notice links to the original publication, and the full list is free to read with no sign-up.</p>")
        out.append(f"<p>{E(item['headline'])} {E(item['body'])}</p>")
        out.append(f"<h2>Key facts: public procurement in {E(c)} today</h2><ul>")
        out.append(f"<li><b>Open notices:</b> {f['total']:,} (read on {date_h})</li>")
        out.append("<li><b>Sources:</b> " + E(", ".join(f"{n} ({k:,})" for n, k in f["by_src"])) + "</li>")
        if f["within30"]:
            out.append(f"<li><b>Closing soon:</b> {f['within7']} within 7 days, {f['within30']} within 30 days</li>")
        names = {"works": "works and construction", "goods": "goods and supply", "consulting": "consulting and advisory", "services": "services", "other": "other or unstated"}
        if f["kinds"]:
            out.append("<li><b>What is being bought:</b> " + E(", ".join(f"{names[k]} ({n})" for k, n in f["kinds"])) + "</li>")
        if f["last"]:
            out.append(f"<li><b>Latest deadline in the list:</b> {human_date(f['last'])}</li>")
        out.append("</ul>")
        if f["soonest"]:
            out.append(f"<h2>Tenders in {E(c)} closing soonest</h2><ol>")
            for r in f["soonest"]:
                bits = " · ".join(x for x in (E(r["org"][:90]), E(SHORT.get(r["source"], r["source"])), f"closes {human_date(r['deadline'])}") if x)
                out.append(f'<li><a href="{E(r["url"], quote=True)}">{E(r["title"][:200])}</a><br><small>{bits}</small></li>')
            out.append("</ol>")
        if f["orgs"]:
            out.append(f"<h2>Who is buying in {E(c)}</h2><p>The buyers with the most open notices right now:</p><ul>")
            out += [f"<li>{E(o[:120])}: {n} open notice{'s' if n != 1 else ''}</li>" for o, n in f["orgs"]]
            out.append("</ul>")
        out.append(f"<h2>How to use this list</h2><ol>"
                   f"<li>Open the notice on its original site and read the eligibility rules before anything else; some are restricted to firms registered in {E(c)} or to specific funding rules.</li>"
                   "<li>Check the deadline and time zone on the original notice. Deadlines here are the dates the source publishes.</li>"
                   "<li>Register on the buyer's portal early. Some portals take days to approve a new supplier.</li>"
                   "<li>Ask clarification questions before the question deadline; answers are usually shared with every bidder.</li></ol>")
        faq = [(f"How many public tenders are open in {c} today?", f"{f['total']:,} on {date_h}, from {f['srcs']}. The list updates every morning (UTC)."),
               ("Where do these tenders come from?", "From public sources only: the World Bank, UN agencies (UNGM and UNDP), the EBRD, the EU's TED, and national portals in the UK, South Africa, Kenya, Canada, Australia, New Zealand and Colombia. Bidfold links each notice to the original."),
               ("Is the list free?", "Yes. The country pages are free to read with no sign-up."),
               ("Can I bid through Bidfold?", "No. Bids go to the buyer, through the original notice or portal. Bidfold finds and organises the notices.")]
    else:
        out += [f"<h2>{E(item['headline'])}</h2>"] if item.get("headline") else []
        out += [f"<p>{E(p)}</p>" for p in re.split(r"\n\s*\n", item["body"].strip()) if p.strip()]
        faq = [("Where do the tenders come from?", "From public sources only: the World Bank, UN agencies (UNGM and UNDP), the EBRD, the EU's TED, and national portals in the UK, South Africa, Kenya, Canada, Australia, New Zealand and Colombia."),
               ("How often is it updated?", "Every morning (UTC). Closed notices drop off on their deadline."),
               ("Is it free?", "Yes. The tender pages are free to read with no sign-up."),
               ("Can I bid through Bidfold?", "No. Bids go to the buyer, through the original notice. Bidfold finds and organises the notices.")]
    out.append(f'<p><b>The full list, soonest deadline first:</b> <a href="{E(item["url"], quote=True)}">{E(item["url"])}</a></p>')
    out.append("<h2>Frequently asked questions</h2>")
    for q_, a_ in faq:
        out.append(f"<h3>{E(q_)}</h3><p>{E(a_)}</p>")
    out.append('<p><i>About Bidfold: tender intelligence for firms that bid on public work. Bidfold reads 13 public procurement sources every '
               f'morning and keeps one calm list per country. <a href="{SITE}/tenders">Browse open tenders by country</a>.</i></p>')
    return "\n".join(out)


def pub_blogger(item, text):
    """Our own blog (Blogger post-by-email). Queued in the D1 outbox as kind 'press'; the Worker mails it as HTML."""
    db, to = _RUN.get("db"), env("DESKOS_BLOGGER_EMAIL")
    if not db:
        raise RailError("no database client")
    title = _post(item, "blogger", text)["title"]
    r = db.q("INSERT INTO outbox (to_email, subject, body, kind, ref, created_at) VALUES (?, ?, ?, 'press', ?, ?) RETURNING id",
             [to, title[:200], long_html(item, media(item, "wide")) + "\n#end", item["id"][:80], now_iso()])[0]["results"]
    _RUN["blogger_outbox"] = r[0]["id"] if r else None
    return "https://desk-os.blogspot.com/"  # the Worker mails it within 20 minutes; the next run checks it was sent


def blogger_check(db, led) -> str:
    """The previous blogger post is mailed after the press finishes; report how it went."""
    oid = led.get("outbox")
    if not oid:
        return ""
    r = db.q("SELECT status, error FROM outbox WHERE id = ?", [oid])[0]["results"]
    if not r or r[0]["status"] in ("queued", "sending"):
        return ""
    led.pop("outbox", None)
    return "" if r[0]["status"] == "sent" else f"the last blog post (outbox #{oid}) failed: {(r[0]['error'] or r[0]['status'])[:150]}"


def pub_tumblr(item, text):
    """A titled text post: Tumblr search reads the title, the text and up to 30 tags (the first five carry the tag pages).
    Shorter and more conversational than the blog post, so search engines do not see the same article twice."""
    p = _post(item, "tumblr", text)
    blog = env("DESKOS_TUMBLR_BLOG", TUMBLR_BLOG)
    url = f"https://api.tumblr.com/v2/blog/{blog}.tumblr.com/post"
    img = media(item, "square")
    pic = f'<p><img src="{E(img["url"], quote=True)}" alt="{E(p.get("alt") or img["alt"], quote=True)}"></p>' if img.get("url") else ""
    form = {"type": "text", "format": "html", "title": p["title"], "body": pic + p["html"], "tags": ",".join(p["tags"]), "slug": p["slug"]}
    h = oauth1.auth_header("POST", url, form, env("DESKOS_TUMBLR_CONSUMER_KEY"), env("DESKOS_TUMBLR_CONSUMER_SECRET"),
                           env("DESKOS_TUMBLR_TOKEN"), env("DESKOS_TUMBLR_TOKEN_SECRET"))
    st, body = http("POST", url, form=form, headers={"Authorization": h})
    if st == 401:
        raise RailError("tumblr: 401, the user token was revoked or is wrong (re-run press/oauth1.py tumblr-start)")
    pid = ((ok_or_raise(st, body, "tumblr") or {}).get("response") or {}).get("id_string") or ((body.get("response") or {}).get("id"))
    return f"https://{blog}.tumblr.com/post/{pid}"


PUBLISH = {"bsky": pub_bsky, "mastodon": pub_mastodon, "nostr": pub_nostr, "discord": pub_discord, "facebook": pub_facebook, "pinterest": pub_pinterest,
           "blogger": pub_blogger, "tumblr": pub_tumblr, "linkedin": pub_linkedin}
HANDLES = {"bsky": lambda: "@" + env("DESKOS_BSKY_ID"), "mastodon": lambda: "@deskos@" + urllib.parse.urlparse(env("DESKOS_MASTODON_INSTANCE", "https://mastodon.social")).netloc,
           "nostr": lambda: "npub (DESKOS_NOSTR_NSEC)", "discord": lambda: "Bidfold server webhook", "facebook": lambda: "via Buffer", "pinterest": lambda: "deskos0871 via Buffer",
           "blogger": lambda: "desk-os.blogspot.com (post-by-email)", "tumblr": lambda: "desk-os.tumblr.com", "linkedin": lambda: "via Buffer"}


# ---------------------------------------------------------------- run
def load_settings(db, k):
    r = db.q("SELECT v FROM settings WHERE k = ?", [k])[0]["results"]
    try:
        return json.loads(r[0]["v"]) if r else {}
    except ValueError:
        return {}


def save_settings(db, k, v, at):
    db.q("INSERT INTO settings (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at",
         [k, json.dumps(v, separators=(",", ":"), ensure_ascii=False), at])


def ensure_rails(db, at):
    rows = [(r, LABELS.get(r, r), DEFAULT_PER_WEEK.get(r, 3)) for r in LIVE_RAILS + list(WAITING)]
    vals = ", ".join("(?, ?, '', ?, 0, ?)" for _ in rows)
    db.q(f"INSERT OR IGNORE INTO rails (rail, label, handle, per_week, parked, updated_at) VALUES {vals}", [x for r in rows for x in (*r, at)])
    return {r["rail"]: r for r in db.q("SELECT rail, label, handle, per_week, parked FROM rails")[0]["results"]}


def due(rail_row: dict, led: dict, now_ts: float) -> bool:
    per_week = int(rail_row.get("per_week") or 0)
    if per_week <= 0:
        return False
    last = led.get("last_at")
    if not last:
        return True
    gap_days = (now_ts - dt.datetime.strptime(last, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc).timestamp()) / 86400
    return gap_days >= 7 / per_week - 0.25  # a quarter-day slack so a daily rail never skips a day on a late runner


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--live", action="store_true", help="publish (default: dry run)")
    ap.add_argument("--force", action="store_true", help="ignore cadence (still never repeats an item on a rail)")
    ap.add_argument("--only", default="", help="comma-separated rails")
    a = ap.parse_args(argv)
    acc, tok = env("CLOUDFLARE_ACCOUNT_ID"), env("CLOUDFLARE_API_TOKEN")
    if not (acc and tok):
        print("CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN missing")
        return 2
    db = hv.D1(acc, tok)
    _RUN["db"] = db
    at, day, now_ts = now_iso(), hv.today(), time.time()
    if env("DESKOS_PRESS") in ("off", "0"):
        print("press off (DESKOS_PRESS)")
        return 0
    rails = ensure_rails(db, at) if a.live else {r["rail"]: r for r in db.q("SELECT rail, label, handle, per_week, parked FROM rails")[0]["results"]}
    ledger = load_settings(db, "press_ledger")
    item = queued(db) or spotlight(db, day)
    if not item:
        print("nothing to post (no queued item and no harvest counts yet)")
        return 0
    texts = item_texts(item)
    st_ = story(item)
    only = {x.strip() for x in a.only.split(",") if x.strip()}
    report, posted, errors = {}, 0, 0
    print(f"item {item['id']} ({item['kind']}): {item['headline']} | {item['url']}")
    for rail in LIVE_RAILS:
        if only and rail not in only:
            continue
        row = rails.get(rail) or {"per_week": DEFAULT_PER_WEEK.get(rail, 3), "parked": 0}
        led = ledger.setdefault(rail, {})
        if rail == "blogger" and a.live and (note := blogger_check(db, led)):
            print(f"  blogger    previous {note}")
            errors += 1
        if not creds(rail):
            report[rail] = {"status": "waiting", "detail": "no key yet"}
        elif row.get("parked"):
            report[rail] = {"status": "parked", "detail": "parked in the console"}
        elif item["id"] in led.get("items", []):
            report[rail] = {"status": "done", "detail": f"already posted {item['id']}", "url": led.get("url", "")}
        elif not a.force and not due(row, led, now_ts):
            report[rail] = {"status": "not_due", "detail": f"{row.get('per_week')} a week; last {led.get('last_at', '')}"}
        elif probs := native.gate(rail, texts[rail], st_):
            report[rail] = {"status": "held", "detail": "findability gate: " + "; ".join(probs)[:180]}  # never post a weak or broken post
            errors += 1
        elif not a.live:
            pv = texts[rail]
            report[rail] = {"status": "dry", "detail": (pv.get("text") or pv.get("title") or "").replace("\n", " ")[:120]}
        else:
            try:
                url = PUBLISH[rail](item, texts[rail])
                led.update({"last_item": item["id"], "url": url, "items": ([item["id"]] + led.get("items", []))[:40]})
                if not a.force:  # a forced test post never pushes the next scheduled post back
                    led["last_at"] = now_iso()
                report[rail] = {"status": "ok", "detail": item["id"], "url": url}
                if rail == "blogger":
                    led["outbox"] = _RUN.pop("blogger_outbox", None)
                    report[rail]["detail"] = f"{item['id']} queued as outbox #{led['outbox']}; mailed to the blog within 20 minutes"
                posted += 1
                if not (row.get("handle") or "").strip():
                    db.q("UPDATE rails SET handle = ?, updated_at = ? WHERE rail = ?", [HANDLES[rail](), at, rail])
            except WaitingError as e:
                report[rail] = {"status": "waiting", "detail": str(e)[:200]}
            except Exception as e:  # noqa: BLE001  one broken rail never stops the others
                report[rail] = {"status": "error", "detail": f"{type(e).__name__}: {str(e)[:180]}"}
                errors += 1
        r = report[rail]
        print(f"  {rail:10} {r['status']:8} {r.get('url') or r['detail']}", flush=True)
    for rail, why in WAITING.items():
        report.setdefault(rail, {"status": "waiting", "detail": why})
    if a.live:
        if posted and item["kind"] == "queued":
            db.q("UPDATE content SET status = 'posted', posted_at = ? WHERE item_id = ?", [at, item["id"]])
        save_settings(db, "press_ledger", ledger, at)
        prev = load_settings(db, "press_last").get("rails", {}) if only else {}
        save_settings(db, "press_last", {"at": at, "item": {k: item[k] for k in ("id", "kind", "headline", "url")}, "posted": posted,
                                         "rails": {**prev, **report}}, at)
    print(f"posted={posted} errors={errors}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
