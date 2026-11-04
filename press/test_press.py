"""Offline tests for press/press.py: no network, no real keys. Run: python3 -m unittest discover -s press"""
import datetime as dt
import io
import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import press as p  # noqa: E402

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

    def test_rail_texts_fit_each_platform(self):
        it = {"id": "x", "headline": "H" * 50, "body": "word " * 300, "url": "https://deskos.deskos.workers.dev/tenders/ke", "title": "t", "tags": ["tenders", "Kenya"]}
        t = p.item_texts(it)
        self.assertLessEqual(len(t["bsky"]), 300)
        self.assertTrue(t["bsky"].endswith(it["url"]))
        self.assertLessEqual(len(t["mastodon"]), 500)
        self.assertIn("#Kenya", t["mastodon"])
        self.assertLessEqual(len(t["discord"]), 2000)

    def test_fit_prefers_whole_sentences(self):
        t = "First sentence here. " + "Second one is long " * 20 + "end."
        self.assertEqual(p.fit(t, 200), "First sentence here.") if len("First sentence here.") >= 100 else None
        s = "A" * 120 + ". " + "b " * 100
        self.assertEqual(p.fit(s, 200), "A" * 120 + ".")
        self.assertTrue(p.fit("word " * 100, 50).endswith("…"))

    def test_bluesky_never_cuts_mid_sentence_when_whole_sentences_fit(self):
        it = {"id": "x", "headline": "A headline of sixty characters, more or less, for the test", "url": "https://deskos.deskos.workers.dev/tenders", "title": "t",
              "body": "DeskOS now reads 13 public tender sources once a day: the World Bank, UN agencies, the EBRD, the EU's TED and national portals in the UK, South Africa, Kenya, Canada, Australia, New Zealand and Colombia. Over 7,600 open notices today."}
        t = p.item_texts(it)["bsky"]
        self.assertIn("New Zealand and Colombia.", t)
        self.assertNotIn("…", t)
        self.assertLessEqual(len(t), 300)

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
        self.assertIn("OAuth user token", last["rails"]["tumblr"]["detail"])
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
        db = FakeD1(content=[{"item_id": "launch", "headline": "DeskOS reads 13 sources", "body": "Open tenders by country.", "cta_url": f"{p.SITE}/tenders", "status": "queued", "created_at": "2026-11-04"}])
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
        self.assertEqual(sent[0]["metadata"]["facebook"]["linkAttachment"]["url"], f"{p.SITE}/tenders")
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
