"""Offline tests for press/press.py: no network, no real keys. Run: python3 -m unittest discover -s press"""
import datetime as dt
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import press as p  # noqa: E402
import whop_blog as wb  # noqa: E402

TODAY = p.hv.today()
FUT = (dt.date.fromisoformat(TODAY) + dt.timedelta(days=9)).isoformat()
KEYS = {"CLOUDFLARE_ACCOUNT_ID": "a", "CLOUDFLARE_API_TOKEN": "t", "DESKOS_BSKY_ID": "deskos.bsky.social", "DESKOS_BSKY_PASS": "x",
        "DESKOS_MASTODON_TOKEN": "m", "DESKOS_DISCORD_WEBHOOK": "https://discord.com/api/webhooks/1/abc", "DESKOS_NOSTR_NSEC": "11" * 32,
        "DESKOS_BUFFER_KEY": "", "DESKOS_PRESS": ""}


class FakeD1:
    def __init__(self, content=None, ledger=None, rails=None):
        self.settings = {"harvest_counts": json.dumps({"cc": {"KE": 709, "ZA": 640, "FR": 3}})}
        if ledger is not None:
            self.settings["press_ledger"] = json.dumps(ledger)
        self.content = content or []
        self.rails = rails or {}
        self.sql = []
        self.outbox = []

    def q(self, sql, params=None):
        self.sql.append((sql, params))
        if sql.startswith("SELECT v FROM settings WHERE k = 'harvest_counts'"):
            return [{"results": [{"v": self.settings["harvest_counts"]}]}]
        if sql.startswith("SELECT v FROM settings WHERE k = ?"):
            v = self.settings.get(params[0])
            return [{"results": [{"v": v}] if v else []}]
        if sql.startswith("INSERT INTO settings"):
            self.settings[params[0]] = params[1]
            return [{"results": []}]
        if sql.startswith("SELECT source, COUNT(*)"):
            return [{"results": [{"source": "ke_ppip", "n": 690}, {"source": "undp", "n": 12}, {"source": "worldbank", "n": 7}]}]
        if sql.startswith("SELECT item_id"):
            return [{"results": [c for c in self.content if c["status"] == "queued"][:1]}]
        if sql.startswith("UPDATE content SET status = 'posted'"):
            for c in self.content:
                if c["item_id"] == params[1]:
                    c["status"] = "posted"
            return [{"results": []}]
        if sql.startswith("INSERT INTO outbox"):
            self.outbox.append({"id": len(self.outbox) + 1, "to": params[0], "subject": params[1], "body": params[2], "ref": params[3], "status": "queued", "error": None})
            return [{"results": [{"id": len(self.outbox)}]}]
        if sql.startswith("SELECT status, error FROM outbox"):
            return [{"results": [{"status": o["status"], "error": o["error"]} for o in self.outbox if o["id"] == params[0]]}]
        if sql.startswith("SELECT title, org, deadline, url, source"):
            return [{"results": [{"title": "Rural water <supervision> & design", "org": "Ministry of Water", "deadline": FUT, "url": "https://x/a?b=1&c=2", "source": "ke_ppip", "kind": "Request for Expression of Interest", "method": ""},
                                 {"title": "Road works lot 2", "org": "KeNHA", "deadline": FUT, "url": "https://x/b", "source": "ke_ppip", "kind": "Works", "method": ""}]}]
        if sql.startswith("SELECT rail"):
            return [{"results": list(self.rails.values())}]
        return [{"results": []}]


def run(db, argv, publish=None):
    out = io.StringIO()
    pubs = publish or {r: (lambda item, text, r=r: f"https://example/{r}") for r in p.LIVE_RAILS}
    with mock.patch.object(p.hv, "D1", lambda *a: db), mock.patch.dict(os.environ, KEYS), mock.patch.dict(p.PUBLISH, pubs), mock.patch("sys.stdout", out):
        rc = p.main(argv)
    return rc, out.getvalue()


class Compose(unittest.TestCase):
    def test_spotlight_is_real_counts_and_sources_with_the_country_page(self):
        it = p.spotlight(FakeD1(), TODAY)
        self.assertIn(it["url"], (f"{p.SITE}/tenders/ke", f"{p.SITE}/tenders/za"))
        self.assertEqual(it["id"], f"daily-{TODAY}")
        if it["url"].endswith("/ke"):
            self.assertIn("709 open public tenders in Kenya today, from PPIP (Kenya), UNDP and World Bank.", it["body"])

    def test_spotlight_rotates_daily_over_countries_with_ten_or_more(self):
        seen = {p.spotlight(FakeD1(), (dt.date(2026, 11, 1) + dt.timedelta(days=i)).isoformat())["url"][-2:] for i in range(4)}
        self.assertEqual(seen, {"ke", "za"})  # FR (3 notices) never comes up

    def test_v3_each_platform_gets_its_own_native_post_that_passes_the_findability_gate(self):
        it = p.spotlight(FakeD1(), TODAY)
        t, st = p.item_texts(it), p.story(it)
        for rail in p.LIVE_RAILS:
            self.assertEqual(p.native.gate(rail, t[rail], st), [], rail)
        c = it["facts"]["country"]
        first = it["facts"]["soonest"][0]["title"][:40]
        self.assertIn(first, t["bsky"]["replies"][0])           # the value is in the thread: real notices
        self.assertIn(it["url"], t["bsky"]["replies"][-1])
        self.assertNotIn(it["url"], t["bsky"]["text"])           # the link card carries the link
        self.assertIn(first, t["mastodon"]["text"])
        self.assertTrue(t["pinterest"]["title"].startswith(f"Open tenders in {c}"))
        self.assertNotIn("#", t["pinterest"]["description"])     # Pinterest search ignores hashtags
        self.assertEqual(t["tumblr"]["tags"][:2], ["tenders", f"{c.lower()} tenders"])
        self.assertEqual(t["tumblr"]["slug"], p.native.slug(f"open tenders in {c}"))
        self.assertNotEqual(t["tumblr"]["html"], t["blogger"]["html"])  # no duplicate article for search engines
        self.assertIn("?", t["facebook"]["text"])
        self.assertTrue(t["linkedin"]["text"].startswith(p.LI_HOOKS[p._day_n(it) % len(p.LI_HOOKS)]))
        self.assertGreaterEqual(len(t["bsky"]["alt"]), 30)

    def test_v3_gate_holds_a_weak_post_and_counts_it(self):
        db = FakeD1()
        with mock.patch.object(p.native, "gate", lambda rail, post, st: ["keyphrase missing"] if rail == "mastodon" else []):
            rc, out = run(db, ["--live", "--force", "--only", "mastodon,bsky"])
        self.assertEqual(rc, 1)
        self.assertRegex(out, r"mastodon\s+held\s+findability gate: keyphrase missing")
        self.assertRegex(out, r"bsky\s+ok")

    def test_spotlight_carries_real_facts_seo_title_and_hashtags(self):
        it = p.spotlight(FakeD1(), TODAY)
        f = it["facts"]
        self.assertEqual(f["total"], 709 if it["cc"] == "KE" else 709)  # the fake returns the same per-source counts for any country
        self.assertEqual(f["within7"], 0)  # the fake notice closes in 9 days
        self.assertEqual(f["within30"], 2)
        self.assertEqual(dict(f["kinds"]), {"consulting": 1, "works": 1})
        self.assertTrue(it["seo_title"].startswith(f"Open public tenders in {f['country']} today ("))
        self.assertIn("Tenders", it["hashtags"])
        self.assertIn(f"{f['country'].replace(' ', '')}Tenders", it["hashtags"])

    def test_kind_buckets(self):
        self.assertEqual(p.kind_bucket("Obra", ""), "works")
        self.assertEqual(p.kind_bucket("Request for Expression of Interest", ""), "consulting")
        self.assertEqual(p.kind_bucket("Goods", ""), "goods")
        self.assertEqual(p.kind_bucket("RFQ - Request for quotation", "", "Supply of laptops"), "goods")
        self.assertEqual(p.kind_bucket("Tender", "", "Annual report"), "other")

    def test_fit_prefers_whole_sentences(self):
        t = "First sentence here. " + "Second one is long " * 20 + "end."
        self.assertEqual(p.fit(t, 200), "First sentence here.") if len("First sentence here.") >= 100 else None
        s = "A" * 120 + ". " + "b " * 100
        self.assertEqual(p.fit(s, 200), "A" * 120 + ".")
        self.assertTrue(p.fit("word " * 100, 50).endswith("…"))

    def test_bluesky_never_cuts_mid_sentence_when_whole_sentences_fit(self):
        it = {"id": "x", "headline": "A headline of sixty characters, more or less, for the test", "url": "https://deskos.bidfold.workers.dev/tenders", "title": "t",
              "body": "Bidfold now reads 13 public tender sources once a day: the World Bank, UN agencies, the EBRD, the EU's TED and national portals in the UK, South Africa, Kenya, Canada, Australia, New Zealand and Colombia. Over 7,600 open notices today."}
        t = p.item_texts(it)["bsky"]["text"]
        self.assertIn("New Zealand and Colombia.", t)
        self.assertNotIn("…", t)
        self.assertLessEqual(len(t), 300)

    def test_bluesky_posts_the_card_with_hidden_tags_then_chains_the_replies(self):
        recs = []

        def fake_http(method, url, data=None, headers=None, raw=None, **kw):
            if url.endswith("createSession"):
                return 200, {"accessJwt": "j", "did": "did:plc:x", "handle": "deskos.bsky.social"}
            if url.endswith("uploadBlob"):
                return 200, {"blob": {"ref": "b"}}
            recs.append(data["record"])
            return 200, {"uri": f"at://did:plc:x/app.bsky.feed.post/r{len(recs)}", "cid": f"c{len(recs)}"}
        it = p.spotlight(FakeD1(), TODAY)
        with mock.patch.object(p, "http", fake_http), mock.patch.object(p, "media", lambda i, sh: {"png": b"x", "url": "u", "alt": "a" * 40, "w": 1, "h": 1}), \
                mock.patch.dict(os.environ, {"DESKOS_BSKY_ID": "deskos.bsky.social", "DESKOS_BSKY_PASS": "pw"}):
            url = p.pub_bsky(it, p.item_texts(it)["bsky"])
        self.assertTrue(url.endswith("/post/r1"))
        self.assertEqual(recs[0]["embed"]["external"]["uri"], it["url"])
        self.assertTrue(recs[0]["tags"] and len(recs[0]["tags"]) <= 8)
        self.assertEqual(recs[1]["reply"]["root"], {"uri": "at://did:plc:x/app.bsky.feed.post/r1", "cid": "c1"})
        self.assertEqual(recs[2]["reply"]["parent"]["cid"], "c2")
        link = [f for f in recs[2]["facets"] if f["features"][0]["$type"].endswith("#link")][0]
        self.assertEqual(recs[2]["text"].encode()[link["index"]["byteStart"]:link["index"]["byteEnd"]].decode(), it["url"])

    def test_linkedin_waits_until_a_channel_is_connected_in_buffer(self):
        def fake_http(method, url, data=None, headers=None, **kw):
            q = data["query"]
            if "organizations" in q:
                return 200, {"data": {"account": {"organizations": [{"id": "o1"}]}}}
            return 200, {"data": {"channels": [{"id": "fb1", "service": "facebook", "name": "DeskoS", "isDisconnected": False}]}}
        it = {"id": "x", "headline": "H", "body": "B.", "url": f"{p.SITE}/tenders", "title": "T"}
        p._BUF.clear()
        with mock.patch.object(p, "http", fake_http), mock.patch.dict(os.environ, {"DESKOS_BUFFER_KEY": "k"}):
            with self.assertRaises(p.WaitingError):
                p.pub_linkedin(it, "text")
        p._BUF.clear()

    def test_bluesky_link_facet_uses_utf8_byte_offsets(self):
        text = "Côte d'Ivoire – tenders\nhttps://x.example/ci"
        b0, b1 = p._utf8_span(text, "https://x.example/ci")
        self.assertEqual(text.encode()[b0:b1].decode(), "https://x.example/ci")

    def test_cadence(self):
        now = dt.datetime(2026, 11, 4, 5, 20, tzinfo=dt.timezone.utc).timestamp()
        self.assertTrue(p.due({"per_week": 7}, {}, now))
        self.assertTrue(p.due({"per_week": 7}, {"last_at": "2026-11-03T06:10:00Z"}, now))  # late runner yesterday still counts as a day
        self.assertFalse(p.due({"per_week": 3}, {"last_at": "2026-11-03T05:20:00Z"}, now))
        self.assertFalse(p.due({"per_week": 0}, {}, now))


class Run(unittest.TestCase):
    def test_dry_run_publishes_nothing_and_writes_nothing(self):
        db = FakeD1()
        rc, out = run(db, [], publish={r: (lambda *a: self.fail("published in a dry run")) for r in p.LIVE_RAILS})
        self.assertEqual(rc, 0)
        self.assertIn("bsky       dry", out)
        self.assertNotIn("press_last", db.settings)

    def test_live_posts_to_rails_with_keys_waits_on_the_rest_and_records_state(self):
        db = FakeD1()
        rc, out = run(db, ["--live"])
        self.assertEqual(rc, 0)
        last = json.loads(db.settings["press_last"])
        st = {k: v["status"] for k, v in last["rails"].items()}
        for r in ("bsky", "mastodon", "nostr", "discord"):
            self.assertEqual(st[r], "ok", r)
        self.assertEqual(st["facebook"], "waiting")  # no Buffer key in this test
        self.assertEqual(st["tumblr"], "waiting")
        self.assertEqual(last["rails"]["tumblr"]["detail"], "no key yet")
        self.assertEqual(st["blogger"], "waiting")
        self.assertEqual(last["posted"], 4)
        # the same item never goes to a rail twice, even when forced
        rc, out = run(db, ["--live", "--force"])
        self.assertIn("bsky       done", out)
        self.assertEqual(json.loads(db.settings["press_last"])["posted"], 0)

    def test_one_failing_rail_never_stops_the_others_and_the_run_reports_it(self):
        def boom(item, text):
            raise p.RailError("post: HTTP 401 bad token")
        pubs = {r: (lambda item, text, r=r: f"https://example/{r}") for r in p.LIVE_RAILS}
        pubs["mastodon"] = boom
        db = FakeD1()
        rc, out = run(db, ["--live"], publish=pubs)
        self.assertEqual(rc, 1)
        rails = json.loads(db.settings["press_last"])["rails"]
        self.assertEqual(rails["mastodon"]["status"], "error")
        self.assertEqual(rails["bsky"]["status"], "ok")
        led = json.loads(db.settings["press_ledger"])
        self.assertNotIn("items", led.get("mastodon", {}))  # it will try again next run

    def test_queued_owner_post_goes_first_and_is_marked_posted(self):
        db = FakeD1(content=[{"item_id": "launch", "headline": "Bidfold reads 13 sources", "body": "Open tenders by country.", "cta_url": f"{p.SITE}/tenders", "status": "queued", "created_at": "2026-11-04"}])
        rc, out = run(db, ["--live", "--only", "bsky"])
        self.assertIn("item launch (queued)", out)
        self.assertEqual(db.content[0]["status"], "posted")

    def test_parked_rail_and_press_switch(self):
        db = FakeD1(rails={"bsky": {"rail": "bsky", "label": "Bluesky", "handle": "", "per_week": 7, "parked": 1}})
        rc, out = run(db, ["--live", "--only", "bsky"])
        self.assertIn("bsky       parked", out)
        out2 = io.StringIO()
        with mock.patch.object(p.hv, "D1", lambda *a: FakeD1()), mock.patch.dict(os.environ, {**KEYS, "DESKOS_PRESS": "off"}), mock.patch("sys.stdout", out2):
            self.assertEqual(p.main(["--live"]), 0)
        self.assertIn("press off", out2.getvalue())


class Buffer(unittest.TestCase):
    def test_facebook_post_carries_the_type_buffer_requires_and_a_link_card(self):
        sent = []

        def fake_http(method, url, data=None, headers=None, **kw):
            q = data["query"]
            if "organizations" in q:
                return 200, {"data": {"account": {"organizations": [{"id": "o1"}]}}}
            if "channels(" in q:
                return 200, {"data": {"channels": [{"id": "fb1", "service": "facebook", "name": "DeskoS", "isDisconnected": False}]}}
            sent.append(data["variables"]["i"])
            return 200, {"data": {"createPost": {"__typename": "PostActionSuccess", "post": {"id": "p1", "status": "sent"}}}}
        it = {"id": "x", "headline": "H", "body": "B.", "url": f"{p.SITE}/tenders", "title": "T"}
        p._BUF.clear()
        with mock.patch.object(p, "http", fake_http), mock.patch.dict(os.environ, {"DESKOS_BUFFER_KEY": "k"}):
            self.assertIn("buffer post p1", p.pub_facebook(it, "text"))
        self.assertEqual(sent[0]["metadata"]["facebook"]["type"], "post")
        self.assertTrue(sent[0]["assets"][0]["image"]["url"].startswith(f"{p.SITE}/"))  # every post carries an image
        self.assertTrue(sent[0]["assets"][0]["image"]["metadata"]["altText"])
        self.assertEqual((sent[0]["channelId"], sent[0]["mode"]), ("fb1", "shareNow"))


class Nostr(unittest.TestCase):
    def test_bech32_round_trip(self):
        raw = bytes(range(32))
        self.assertEqual(p.bech32_decode(p.bech32_encode("nsec", raw)), raw)

    def test_event_is_signed_and_verifiable(self):
        try:
            from coincurve import PublicKeyXOnly
        except ImportError:
            self.skipTest("coincurve not installed")
        ev = p.nostr_event("hello", [["t", "tenders"]], bytes.fromhex("11" * 32), created=1700000000)
        ser = json.dumps([0, ev["pubkey"], ev["created_at"], 1, ev["tags"], ev["content"]], separators=(",", ":"))
        self.assertEqual(ev["id"], p.hashlib.sha256(ser.encode()).hexdigest())
        self.assertTrue(PublicKeyXOnly(bytes.fromhex(ev["pubkey"])).verify(bytes.fromhex(ev["sig"]), bytes.fromhex(ev["id"])))


if __name__ == "__main__":
    unittest.main()


class NewRails(unittest.TestCase):
    def test_pinterest_pins_to_the_tender_intelligence_board_with_a_deskos_card(self):
        sent = []

        def fake_http(method, url, data=None, headers=None, **kw):
            q = data["query"]
            if "organizations" in q:
                return 200, {"data": {"account": {"organizations": [{"id": "o1"}]}}}
            if "channels(" in q:
                return 200, {"data": {"channels": [{"id": "pin1", "service": "pinterest", "name": "deskos0871", "isDisconnected": False}]}}
            sent.append(data["variables"]["i"])
            return 200, {"data": {"createPost": {"__typename": "PostActionSuccess", "post": {"id": "p2", "status": "sent"}}}}
        it = {"id": "daily-x", "headline": "H", "body": "B.", "url": f"{p.SITE}/tenders/ke", "title": "Open tenders in Kenya", "card": 2}
        p._BUF.clear()
        with mock.patch.object(p, "http", fake_http), mock.patch.dict(os.environ, {"DESKOS_BUFFER_KEY": "k", "DESKOS_PINBOARD": "", "DESKOS_PIN_IMAGE": ""}):
            p.pub_pinterest(it, "text")
        pin = sent[0]["metadata"]["pinterest"]
        self.assertEqual(pin["boardServiceId"], "1121959394610546924")
        self.assertEqual((pin["title"], pin["url"]), ("Open tenders in Kenya", f"{p.SITE}/tenders/ke"))
        self.assertRegex(sent[0]["assets"][0]["image"]["url"], r"^https://deskos\.bidfold\.workers\.dev/(m/daily-x-pin-[0-9a-f]{8}|press/card-pin)\.png$")
        for n in (1, 2, 3):  # the cards the pins point at ship with the Worker
            self.assertTrue((Path(__file__).resolve().parent.parent / "worker" / "assets" / "press" / f"pin-{n}.png").is_file())

    def test_pinterest_board_unknown_to_buffer_waits_with_the_fix_instead_of_failing_every_day(self):
        def fake_http(method, url, data=None, headers=None, **kw):
            q = data["query"]
            if "organizations" in q:
                return 200, {"data": {"account": {"organizations": [{"id": "o1"}]}}}
            if "channels(" in q:
                return 200, {"data": {"channels": [{"id": "pin1", "service": "pinterest", "name": "deskos0871", "isDisconnected": False}]}}
            return 200, {"data": {"createPost": {"__typename": "InvalidInputError", "message": "Failed to create post: Board not found"}}}
        it = {"id": "x", "headline": "H", "body": "B.", "url": f"{p.SITE}/tenders", "title": "T", "card": 1}
        p._BUF.clear()
        with mock.patch.object(p, "http", fake_http), mock.patch.dict(os.environ, {"DESKOS_BUFFER_KEY": "k"}):
            with self.assertRaisesRegex(p.WaitingError, "refresh"):
                p.pub_pinterest(it, "text")

    def test_blogger_queues_an_escaped_html_post_in_the_outbox_and_reports_a_failed_send_next_run(self):
        db = FakeD1()
        keys = {"DESKOS_BLOGGER_EMAIL": "me.secret@blogger.com"}
        with mock.patch.dict(os.environ, keys):
            rc, out = run(db, ["--live", "--only", "blogger"], publish={"blogger": p.pub_blogger})
        self.assertEqual(rc, 0, out)
        ob = db.outbox[0]
        self.assertEqual(ob["to"], "me.secret@blogger.com")
        self.assertRegex(ob["subject"], r"^Open public tenders in (Kenya|South Africa) today \(\d+ \w+ 20\d\d\): 709 tenders from ")
        self.assertIn('<img src="https://deskos.bidfold.workers.dev/m/daily-', ob["body"])
        for h in ("Key facts", "closing soonest", "What is being bought", "within 30 days", "Who is buying", "How to use this list", "Frequently asked questions"):
            self.assertIn(h, ob["body"])
        words = len(__import__("re").sub(r"<[^>]+>", " ", ob["body"]).split())
        self.assertGreater(words, 380, words)
        self.assertIn('<a href="https://x/a?b=1&amp;c=2">Rural water &lt;supervision&gt; &amp; design</a>', ob["body"])
        self.assertIn(f"{p.SITE}/tenders/", ob["body"])
        self.assertTrue(ob["body"].endswith("#end"))
        self.assertNotIn("unsubscribe", ob["body"].lower())
        led = json.loads(db.settings["press_ledger"])["blogger"]
        self.assertEqual(led["outbox"], 1)
        self.assertIn("outbox #1", json.loads(db.settings["press_last"])["rails"]["blogger"]["detail"])
        # the Worker failed to mail it: the next run says so (and does not repost the same item)
        ob["status"], ob["error"] = "failed", "535 auth"
        with mock.patch.dict(os.environ, keys):
            rc, out = run(db, ["--live", "--only", "blogger"], publish={"blogger": p.pub_blogger})
        self.assertEqual(rc, 1)
        self.assertIn("failed: 535 auth", out)
        self.assertEqual(len(db.outbox), 1)

    def test_oauth1_signature_matches_the_published_reference_vector(self):
        import oauth1
        prm = {"include_entities": "true", "status": "Hello Ladies + Gentlemen, a signed OAuth request!", "oauth_consumer_key": "xvz1evFS4wEEPTGEFPHBog",
               "oauth_nonce": "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", "oauth_signature_method": "HMAC-SHA1", "oauth_timestamp": "1318622958",
               "oauth_token": "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", "oauth_version": "1.0"}
        self.assertEqual(oauth1.signature("POST", "https://api.twitter.com/1.1/statuses/update.json", prm,
                                          "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw", "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE"), "hCtSmYh+iHYCEqBWrE7C7hYmtUk=")

    def test_tumblr_posts_a_signed_titled_text_post_with_tags_and_slug(self):
        got = {}

        def fake_http(method, url, form=None, headers=None, **kw):
            got.update(url=url, form=form, auth=headers["Authorization"])
            return 201, {"meta": {"status": 201}, "response": {"id": 7, "id_string": "7"}}
        it = {"id": "x", "headline": "H", "body": "B.", "url": f"{p.SITE}/tenders", "title": "T", "tags": ["tenders", "procurement"]}
        env = {"DESKOS_TUMBLR_CONSUMER_KEY": "ck", "DESKOS_TUMBLR_CONSUMER_SECRET": "cs", "DESKOS_TUMBLR_TOKEN": "tk", "DESKOS_TUMBLR_TOKEN_SECRET": "ts"}
        with mock.patch.object(p, "http", fake_http), mock.patch.dict(os.environ, env):
            self.assertEqual(p.pub_tumblr(it, ""), "https://desk-os.tumblr.com/post/7")
        self.assertEqual(got["url"], "https://api.tumblr.com/v2/blog/desk-os.tumblr.com/post")
        self.assertEqual((got["form"]["type"], got["form"]["title"]), ("text", "T"))
        self.assertIn(f'href="{p.SITE}/tenders"', got["form"]["body"])
        self.assertIn(f'<img src="{p.SITE}/', got["form"]["body"])      # the card, with alt text
        self.assertIn('alt="', got["form"]["body"])
        self.assertTrue(got["form"]["tags"].startswith("tenders,procurement"))
        self.assertEqual(got["form"]["slug"], "t")
        for k in ("oauth_consumer_key=\"ck\"", "oauth_token=\"tk\"", "oauth_signature=", "HMAC-SHA1"):
            self.assertIn(k, got["auth"])


class Media(unittest.TestCase):
    def test_every_layout_and_shape_renders_a_png_of_the_right_size(self):
        import io as _io
        import mediakit
        from PIL import Image
        for lay, dat in (("stat", mediakit.SAMPLE_STAT), ("headline", mediakit.SAMPLE_HEAD)):
            for sh, size in mediakit.SHAPES.items():
                png = mediakit.render(lay, sh, dat)
                self.assertEqual(Image.open(_io.BytesIO(png)).size, size, (lay, sh))
                self.assertLess(len(png), 900_000)  # Bluesky's blob limit is 1 MB
        self.assertIn("32 open public tenders in India today", mediakit.alt_text("stat", mediakit.SAMPLE_STAT))

    def test_cards_are_hosted_in_parts_and_every_rail_gets_one(self):
        db = FakeD1()
        p._RUN["db"] = db
        it = p.spotlight(db, TODAY)
        for rail, shape in p.SHAPE_OF.items():
            m = p.media(it, shape)
            self.assertEqual(m["src"], "card", rail)
            self.assertRegex(m["url"], r"/m/daily-[0-9-]+-(square|wide|pin)-[0-9a-f]{8}\.png$")
        ins = [q for q in db.sql if q[0].startswith("INSERT OR REPLACE INTO media")]
        self.assertEqual(len({q[1][0] for q in ins}), 3)  # three shapes, each rendered once per run
        self.assertTrue(all(len(q[1][2]) <= 60000 for q in ins))
        p._RUN.clear()

    def test_a_hosting_failure_still_ships_the_brand_card(self):
        p._RUN.clear()
        out = io.StringIO()
        with mock.patch("sys.stdout", out):
            m = p.media({"id": "x", "headline": "H", "body": "B", "title": "T"}, "square")
        self.assertEqual((m["src"], m["url"]), ("fallback", f"{p.SITE}/press/card-square.png"))
        self.assertTrue(m["png"].startswith(b"\x89PNG"))


class WhopBlogContent(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.items = json.loads((Path(__file__).resolve().parent / "whop-blog.json").read_text())

    def test_current_links_are_unique_and_legacy_copy_is_not_resurrected(self):
        urls = [item["url"] for item in self.items]
        self.assertEqual(len(urls), len(set(urls)), "URL is the rotation key")
        self.assertTrue(all(url.startswith("https://deskos.bidfold.workers.dev/") for url in urls))
        text = json.dumps(self.items)
        for stale in ("Pro is $19", "Bid Desk is $69", "$1,000/mo", "produces a written bid/no-bid decision", "direct WhatsApp line"):
            self.assertNotIn(stale, text)

    def test_post_body_uses_the_reviewed_excerpt_without_fetching_the_legacy_page(self):
        item = self.items[0]
        with mock.patch.object(wb, "fetch_article", side_effect=AssertionError("unexpected network fetch")):
            body = wb.body_for(item)
        self.assertIn(item["excerpt"], body)
        self.assertIn(item["url"], body)
        self.assertNotIn(item["legacy_url"], body)

    def test_existing_legacy_post_history_is_recognized_after_link_correction(self):
        item = self.items[0]
        self.assertTrue(wb.was_posted(item, [item["legacy_url"]]))
        self.assertTrue(wb.was_posted(item, [item["legacy_url"].rstrip("/")]))
        self.assertTrue(wb.was_posted(item, [item["url"]]))
        variant = item["url"].replace("/plans?", "/plans/?") + "#read"
        self.assertTrue(wb.was_posted(item, [variant]))
        self.assertFalse(wb.was_posted(item, [item["url"].replace("whop-blog-write", "another-ref")]),
                         "different campaign queries are different destinations")
        self.assertFalse(wb.was_posted(item, ["https://example.test/another-article"]))

    def test_the_real_legacy_state_marks_every_configured_article_as_posted(self):
        state = json.loads((Path(__file__).resolve().parent / "whop-blog-state.json").read_text())
        self.assertTrue(all(wb.was_posted(item, state["posted"]) for item in self.items))

    def test_an_exhausted_rotation_skips_instead_of_replaying_the_first_article(self):
        with tempfile.TemporaryDirectory() as tmp:
            blog = Path(tmp) / "blog.json"
            state = Path(tmp) / "state.json"
            blog.write_text(json.dumps(self.items))
            original = (Path(__file__).resolve().parent / "whop-blog-state.json").read_text()
            state.write_text(original)
            env = {"WHOP_API_KEY": "offline-test", "WHOP_COMPANY_ID": "biz_offline",
                   "WHOP_PUBLIC_EXP_ID": "exp_offline", "WHOP_BLOG_FILE": str(blog),
                   "WHOP_BLOG_STATE": str(state)}
            with mock.patch.dict(os.environ, env, clear=True), \
                 mock.patch.object(wb, "body_for", side_effect=AssertionError("must not build a replay")), \
                 mock.patch.object(wb, "post", side_effect=AssertionError("must not post a replay")), \
                 mock.patch("sys.stdout", new=io.StringIO()):
                self.assertEqual(wb.main(), 0)
            self.assertEqual(state.read_text(), original, "a skip does not rewrite history")

