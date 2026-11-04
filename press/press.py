#!/usr/bin/env python3
"""DeskOS press: one honest post a day on the company's own accounts.

Runs after the daily tender harvest (.github/workflows/harvest.yml), so every number in a post is the real count
that was just written to D1. What it posts, in order:

  1. a post the owner queued in the console (Posting tab -> "Queue for auto-post"), oldest first; otherwise
  2. today's country spotlight: open notices in one country (rotating daily), the sources they came from, and the
     public /tenders/<cc> page. No sign-up wall, nothing invented, every notice links to the original.

Rails (each switches itself on when its secret exists and stays silent until then):
  bsky       DESKOS_BSKY_ID + DESKOS_BSKY_PASS (app password)
  mastodon   DESKOS_MASTODON_TOKEN (+ DESKOS_MASTODON_INSTANCE, default https://mastodon.social)
  nostr      DESKOS_NOSTR_NSEC (nsec1... or hex)
  discord    DESKOS_DISCORD_WEBHOOK (the DeskOS server's channel webhook)
  facebook   DESKOS_BUFFER_KEY (Buffer API key; the Facebook Page connected in that Buffer account)
  pinterest  DESKOS_BUFFER_KEY; board DESKOS_PINBOARD (default: the "Tender Intelligence" board), image: the DeskOS
             pin cards served at /press/pin-<n>.png (press/make_cards.py), or DESKOS_PIN_IMAGE
  blogger    DESKOS_BLOGGER_EMAIL (the blog's post-by-email address; it is the secret): the press queues an HTML post in
             the D1 outbox and the Worker's Gmail lane mails it within 20 minutes. Subject = title, body = post. Our own blog.
  tumblr     DESKOS_TUMBLR_CONSUMER_KEY/_SECRET + DESKOS_TUMBLR_TOKEN/_TOKEN_SECRET (OAuth 1.0a; press/oauth1.py)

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

SITE = os.getenv("DESKOS_SITE_URL", "https://deskos.deskos.workers.dev").rstrip("/")
UA = "DeskOS-press/1.0 (+https://deskos.deskos.workers.dev)"
NOSTR_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://nostr.mom", "wss://relay.snort.social"]
SHORT = {s["id"]: s["short"] for s in hv.SOURCES}
CNAME = {c["cc"]: c["name"] for c in hv.COUNTRIES} if isinstance(hv.COUNTRIES, list) else {k: (v.get("name") if isinstance(v, dict) else v) for k, v in hv.COUNTRIES.items()}

# Rails DeskOS can publish to by API, and why the others wait (shown in the console).
LIVE_RAILS = ["bsky", "mastodon", "nostr", "discord", "facebook", "pinterest", "blogger", "tumblr"]
WAITING = {
    "devto": "needs a DEV API key (Settings, Extensions, DEV Community API Keys)",
    "reddit": "Reddit needs an approved API app; promotional posts would also break most subreddits' rules",
    "medium": "Medium no longer issues API tokens to new accounts",
    "quora": "Quora has no posting API",
    "itch": "itch.io's API is read-only (no devlog posting)",
    "x": "off by owner rule (no X rail)",
    "linkedin": "not connected in Buffer yet",
    "instagram": "not connected in Buffer yet (needs an image per post)",
    "threads": "not connected in Buffer yet",
    "youtube": "video only; not connected",
    "tiktok": "video only; not connected",
    "gbp": "not connected",
}
LABELS = {"bsky": "Bluesky", "mastodon": "Mastodon", "nostr": "Nostr", "discord": "Discord (DeskOS server)", "facebook": "Facebook page",
          "pinterest": "Pinterest", "tumblr": "Tumblr", "devto": "DEV Community", "reddit": "Reddit", "medium": "Medium", "quora": "Quora",
          "itch": "itch.io", "blogger": "Blogger (desk-os.blogspot.com)"}
DEFAULT_PER_WEEK = {"bsky": 7, "mastodon": 7, "nostr": 7, "discord": 7, "facebook": 5, "pinterest": 3, "blogger": 3, "tumblr": 5}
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
def http(method: str, url: str, *, data=None, headers=None, form=None, timeout=30):
    h = {"User-Agent": UA, "Accept": "application/json"}
    h.update(headers or {})
    body = None
    if form is not None:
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


def item_texts(item: dict) -> dict:
    """Per-rail text: Bluesky 300 graphemes incl. the link, Mastodon 500, Nostr/Discord/Facebook longer."""
    url, head, body = item["url"], item["headline"], item["body"]
    tags = " ".join("#" + t for t in item.get("tags", []))
    full = f"{head}\n\n{body}" if head else body
    room = 300 - len(url) - 1
    bsky = fit(full, room)
    if bsky.endswith("…") and len(body) > 0:  # mid-sentence cut: whole sentences of the body read better (the link card shows the headline)
        alt = fit(body, room)
        bsky = alt if not alt.endswith("…") else bsky
    return {
        "bsky": bsky + "\n" + url,
        "mastodon": fit(full, 500 - len(url) - len(tags) - 3) + "\n" + url + ("\n" + tags if tags else ""),
        "nostr": f"{full}\n\n{url}" + ("\n\n" + tags if tags else ""),
        "discord": fit(full, 1800) + "\n" + url,
        "facebook": f"{full}\n\n{url}",
        "pinterest": fit(full, 480),
        "blogger": "",  # composed as HTML in pub_blogger
        "tumblr": "",   # composed as HTML in pub_tumblr
    }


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
    return {"id": f"daily-{day}", "kind": "spotlight", "headline": opener, "body": body, "url": f"{SITE}/tenders/{cc.lower()}",
            "title": f"Open tenders in {country}", "tags": ["tenders", "procurement", tag_country],
            "cc": cc, "day": day, "card": n_day % len(OPENERS) + 1}


def queued(db) -> dict | None:
    r = db.q("SELECT item_id, headline, body, cta_url FROM content WHERE status = 'queued' ORDER BY created_at LIMIT 1")[0]["results"]
    if not r:
        return None
    c = r[0]
    return {"id": c["item_id"], "kind": "queued", "headline": c["headline"], "body": c["body"], "url": c["cta_url"] or f"{SITE}/tenders",
            "title": c["headline"], "tags": ["tenders", "procurement"], "card": 1}


# ---------------------------------------------------------------- rails
def creds(rail: str) -> bool:
    need = {"bsky": ["DESKOS_BSKY_ID", "DESKOS_BSKY_PASS"], "mastodon": ["DESKOS_MASTODON_TOKEN"], "nostr": ["DESKOS_NOSTR_NSEC"],
            "discord": ["DESKOS_DISCORD_WEBHOOK"], "facebook": ["DESKOS_BUFFER_KEY"], "pinterest": ["DESKOS_BUFFER_KEY"],
            "blogger": ["DESKOS_BLOGGER_EMAIL"],
            "tumblr": ["DESKOS_TUMBLR_CONSUMER_KEY", "DESKOS_TUMBLR_CONSUMER_SECRET", "DESKOS_TUMBLR_TOKEN", "DESKOS_TUMBLR_TOKEN_SECRET"]}[rail]
    return all(env(k) for k in need)


def _utf8_span(text: str, part: str) -> tuple[int, int]:
    i = text.rfind(part)
    start = len(text[:i].encode("utf-8"))
    return start, start + len(part.encode("utf-8"))


def pub_bsky(item, text):
    s, d = http("POST", "https://bsky.social/xrpc/com.atproto.server.createSession", data={"identifier": env("DESKOS_BSKY_ID"), "password": env("DESKOS_BSKY_PASS")})
    sess = ok_or_raise(s, d, "login")
    b0, b1 = _utf8_span(text, item["url"])
    rec = {"$type": "app.bsky.feed.post", "text": text, "createdAt": now_iso(), "langs": ["en"],
           "facets": [{"index": {"byteStart": b0, "byteEnd": b1}, "features": [{"$type": "app.bsky.richtext.facet#link", "uri": item["url"]}]}],
           "embed": {"$type": "app.bsky.embed.external", "external": {"uri": item["url"], "title": item["title"][:300], "description": fit(item["body"], 280)}}}
    s, d = http("POST", "https://bsky.social/xrpc/com.atproto.repo.createRecord", headers={"Authorization": f"Bearer {sess['accessJwt']}"},
                data={"repo": sess["did"], "collection": "app.bsky.feed.post", "record": rec})
    d = ok_or_raise(s, d, "post")
    return f"https://bsky.app/profile/{sess.get('handle') or env('DESKOS_BSKY_ID')}/post/{d['uri'].rsplit('/', 1)[-1]}"


def pub_mastodon(item, text):
    inst = env("DESKOS_MASTODON_INSTANCE", "https://mastodon.social").rstrip("/")
    s, d = http("POST", f"{inst}/api/v1/statuses", form={"status": text, "visibility": "public", "language": "en"},
                headers={"Authorization": f"Bearer {env('DESKOS_MASTODON_TOKEN')}", "Idempotency-Key": hashlib.sha256(f"deskos|{item['id']}".encode()).hexdigest()})
    return ok_or_raise(s, d, "post").get("url", "")


def pub_discord(item, text):
    url = env("DESKOS_DISCORD_WEBHOOK")
    s, d = http("POST", url + ("&" if "?" in url else "?") + "wait=true", data={"username": "DeskOS", "content": text, "allowed_mentions": {"parse": []}})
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
    ev = nostr_event(text, [["t", t.lower()] for t in item.get("tags", [])] + [["r", item["url"]]], nostr_secret())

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
    ch = buffer_channel("facebook")
    return buffer_post({"channelId": ch["id"], "text": text, "mode": "shareNow", "schedulingType": "automatic", "assets": [],
                        "metadata": {"facebook": {"type": "post", "linkAttachment": {"url": item["url"], "title": item["title"][:200], "description": fit(item["body"], 300)}}}})


def pub_pinterest(item, text):
    ch = buffer_channel("pinterest")
    board = env("DESKOS_PINBOARD", PINBOARD)
    if not board:
        q = 'query($i: ChannelInput!) { channel(input: $i) { metadata { ... on PinterestMetadata { boards { serviceId name } } } } }'
        boards = ((buffer_gql(q, {"i": {"id": ch["id"]}})["channel"] or {}).get("metadata") or {}).get("boards") or []
        board = boards[0]["serviceId"] if boards else ""
    if not board:
        raise WaitingError("the Pinterest account has no board yet: create one board on Pinterest, then refresh the channel in Buffer")
    img = env("DESKOS_PIN_IMAGE") or f"{SITE}/press/pin-{item.get('card', 1)}.png"
    try:
        return _pin(ch, board, img, item, text)
    except RailError as e:
        if "board not found" in str(e).lower():  # Buffer only knows the boards it saw when the channel was last connected
            raise WaitingError("Buffer cannot see the Tender Intelligence board yet: in Buffer, refresh (or reconnect) the Pinterest channel; it posts on the next run") from e
        raise


def _pin(ch, board, img, item, text):
    return buffer_post({"channelId": ch["id"], "text": text, "mode": "shareNow", "schedulingType": "automatic",
                        "assets": [{"image": {"url": img}}], "metadata": {"pinterest": {"boardServiceId": board, "title": item["title"][:100], "url": item["url"]}}})


class WaitingError(Exception):
    pass


_RUN: dict = {}  # the D1 client for rails that write to it (blogger)
E = _html.escape


def long_html(item) -> str:
    """The long form for blogs: the post, then (for a country spotlight) the soonest open notices, each linked."""
    out = [f"<p><b>{E(item['headline'])}</b></p>"] if item.get("headline") else []
    out += [f"<p>{E(p)}</p>" for p in re.split(r"\n\s*\n", item["body"].strip()) if p.strip()]
    if item.get("cc") and _RUN.get("db"):
        rows = _RUN["db"].q("SELECT title, org, deadline, url, source FROM notices WHERE cc = ? AND deadline >= ? AND url != '' ORDER BY deadline, title LIMIT 8",
                            [item["cc"], item["day"]])[0]["results"]
        if rows:
            out.append("<p><b>Closing soonest</b></p><ul>")
            for r in rows:
                bits = " · ".join(x for x in (E(r["org"][:90]), E(SHORT.get(r["source"], r["source"])), f"closes {E(r['deadline'])}") if x)
                out.append(f'<li><a href="{E(r["url"], quote=True)}">{E(r["title"][:160])}</a><br>{bits}</li>')
            out.append("</ul>")
    out.append(f'<p>The full list, soonest deadline first: <a href="{E(item["url"], quote=True)}">{E(item["url"])}</a></p>')
    out.append("<p><i>DeskOS reads 13 public procurement sources every morning (World Bank, UN agencies, EBRD, EU TED and national "
               "portals) and links every notice to the original. Free to read, no sign-up.</i></p>")
    return "\n".join(out)


def pub_blogger(item, text):
    """Our own blog (Blogger post-by-email). Queued in the D1 outbox as kind 'press'; the Worker mails it as HTML."""
    db, to = _RUN.get("db"), env("DESKOS_BLOGGER_EMAIL")
    if not db:
        raise RailError("no database client")
    title = item["title"] + (f", {dt.date.fromisoformat(item['day']).strftime('%-d %B %Y')}" if item.get("day") else "")
    r = db.q("INSERT INTO outbox (to_email, subject, body, kind, ref, created_at) VALUES (?, ?, ?, 'press', ?, ?) RETURNING id",
             [to, title[:200], long_html(item) + "\n#end", item["id"][:80], now_iso()])[0]["results"]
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
    blog = env("DESKOS_TUMBLR_BLOG", TUMBLR_BLOG)
    url = f"https://api.tumblr.com/v2/blog/{blog}.tumblr.com/post"
    form = {"type": "text", "title": item["title"][:200], "body": long_html(item), "tags": ",".join(item.get("tags", [])), "native_inline_images": "false"}
    h = oauth1.auth_header("POST", url, form, env("DESKOS_TUMBLR_CONSUMER_KEY"), env("DESKOS_TUMBLR_CONSUMER_SECRET"),
                           env("DESKOS_TUMBLR_TOKEN"), env("DESKOS_TUMBLR_TOKEN_SECRET"))
    st, body = http("POST", url, form=form, headers={"Authorization": h})
    if st == 401:
        raise RailError("tumblr: 401, the user token was revoked or is wrong (re-run press/oauth1.py tumblr-start)")
    pid = ((ok_or_raise(st, body, "tumblr") or {}).get("response") or {}).get("id_string") or ((body.get("response") or {}).get("id"))
    return f"https://{blog}.tumblr.com/post/{pid}"


PUBLISH = {"bsky": pub_bsky, "mastodon": pub_mastodon, "nostr": pub_nostr, "discord": pub_discord, "facebook": pub_facebook, "pinterest": pub_pinterest,
           "blogger": pub_blogger, "tumblr": pub_tumblr}
HANDLES = {"bsky": lambda: "@" + env("DESKOS_BSKY_ID"), "mastodon": lambda: "@deskos@" + urllib.parse.urlparse(env("DESKOS_MASTODON_INSTANCE", "https://mastodon.social")).netloc,
           "nostr": lambda: "npub (DESKOS_NOSTR_NSEC)", "discord": lambda: "DeskOS server webhook", "facebook": lambda: "via Buffer", "pinterest": lambda: "deskos0871 via Buffer",
           "blogger": lambda: "desk-os.blogspot.com (post-by-email)", "tumblr": lambda: "desk-os.tumblr.com"}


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
        elif not a.live:
            report[rail] = {"status": "dry", "detail": texts[rail][:120]}
        else:
            try:
                url = PUBLISH[rail](item, texts[rail])
                led.update({"last_at": now_iso(), "last_item": item["id"], "url": url, "items": ([item["id"]] + led.get("items", []))[:40]})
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
