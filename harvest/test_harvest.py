"""Offline tests for harvest.py: one fixture per parser, the country resolver, the filters and the D1 writer.
Run: python3 -m unittest discover -s harvest   (stdlib only, no network)."""
import datetime as dt
import io
import json
import os
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import harvest as h  # noqa: E402

TODAY = h.today()
FUT = (dt.date.fromisoformat(TODAY) + dt.timedelta(days=20)).isoformat()
PAST = (dt.date.fromisoformat(TODAY) - dt.timedelta(days=5)).isoformat()


def fake_http(routes):
    """routes: list of (substring, payload); payload is bytes/str (http) or a dict/list (http_json)."""
    def pick(url):
        for sub, payload in routes:
            if sub in url:
                return payload
        raise AssertionError(f"unexpected URL {url}")

    def http(url, **kw):
        p = pick(url)
        return p if isinstance(p, bytes) else str(p).encode()

    def http_json(url, **kw):
        p = pick(url)
        return p(url, kw) if callable(p) else p
    return http, http_json


class Resolver(unittest.TestCase):
    def test_names_codes_and_regions(self):
        cases = {
            "United States": "US", "United Kingdom": "GB", "United Arab Emirates": "AE", "Russian Federation": "RU",
            "Palestinian Territories": "PS", "Egypt, Arab Rep.": "EG", "Congo, Dem. Rep.": "CD", "Congo": "CG", "Gambia, The": "GM",
            "Iran (Islamic Republic of)": "IR", "Lao People's Democratic Republic": "LA", "T&#252;rkiye": "TR", "Côte d'Ivoire": "CI",
            "UNDP-MNE/MONTENEGRO": "ME", "Niger": "NE", "Nigeria": "NG", "Guinea-Bissau": "GW", "South Sudan": "SS", "Dominica": "DM",
            "Saint Kitts and Nevis": "KN", "St. Kitts and Nevis": "KN", "Hong Kong SAR, China": "HK", "Kyrgyz Republic": "KG",
        }
        for name, cc in cases.items():
            self.assertEqual(h.resolve_country(name)[0], cc, name)

    def test_empty_never_becomes_a_country(self):
        self.assertEqual(h.resolve_country("")[0], "")
        self.assertEqual(h.resolve_country(None)[0], "")
        self.assertNotIn("", h.NAME_INDEX)
        self.assertEqual(h.resolve_country("")[2], "GLOBAL")

    def test_region_words_and_codes(self):
        self.assertEqual(h.resolve_country("Western and Central Africa")[:3:2], ("", "AFRICA"))
        self.assertEqual(h.resolve_country("Caribbean")[2], "LATAM")
        self.assertEqual(h.resolve_country("OECS Countries")[2], "LATAM")
        self.assertEqual(h.resolve_country("Multiple destinations")[2], "GLOBAL")
        self.assertEqual(h.resolve_country(cc="ke")[0], "KE")
        self.assertEqual(h.resolve_country(iso3="FRA")[0], "FR")
        self.assertEqual(h.resolve_country(iso3="FRA")[2], "EUROPE")

    def test_dates(self):
        for raw, want in [("2026-11-08T23:59:00Z", "2026-11-08"), ("08-Nov-2026", "2026-11-08"), ("10-Nov-26", "2026-11-10"),
                          ("30/10/2026", "2026-10-30"), ("Monday, 31 December 2029 5:00 PM", "2029-12-31"),
                          ("Mon, 02 Nov 2026 10:00:00 +1100", "2026-11-02"), ("", ""), ("soon", "")]:
            self.assertEqual(h.iso_day(raw), want, raw)


class Parsers(unittest.TestCase):
    def test_worldbank_skips_awards_and_uses_contact_country(self):
        payload = {"procnotices": [
            {"id": "OP1", "notice_type": "Invitation for Bids", "noticedate": "28-Oct-2026", "submission_deadline_date": FUT + "T00:00:00Z",
             "project_ctry_code": "KE", "project_ctry_name": "Kenya", "bid_description": "Water works", "contact_organization": "Ministry"},
            {"id": "OP2", "notice_type": "Contract Award", "project_ctry_code": "KE", "bid_description": "Awarded"},
            {"id": "OP3", "notice_type": "Request for Expression of Interest", "noticedate": "27-Oct-2026", "project_ctry_code": None,
             "project_ctry_name": None, "contact_ctry_name": "Tajikistan", "bid_description": "Consultant"},
            {"id": "OP4", "notice_type": "General Procurement Notice", "noticedate": "27-Oct-2026", "project_ctry_code": "3E",
             "project_ctry_name": "Eastern and Southern Africa", "bid_description": "Regional programme"},
        ]}
        http, hj = fake_http([("procnotices", lambda u, k: payload if "os=0" in u else {"procnotices": []})])
        with mock.patch.object(h, "http_json", hj):
            rows = h.src_worldbank("2026-10-01")
        self.assertEqual([r["ext_id"] for r in rows], ["OP1", "OP3", "OP4"])
        self.assertEqual((rows[0]["cc"], rows[0]["region"], rows[0]["deadline"], rows[0]["published"]), ("KE", "AFRICA", FUT, "2026-10-28"))
        self.assertEqual(rows[1]["cc"], "TJ")
        self.assertEqual((rows[2]["cc"], rows[2]["region"]), ("", "AFRICA"))
        self.assertIn("procurement-detail/OP1", rows[0]["url"])

    def test_ungm(self):
        page = ('<div role="row" tabindex="0" data-noticeid="281234"><div role="cell" class="tableCell resultTitle">Supply of lab equipment</div>'
                '<div role="cell" class="tableCell deadline">Deadline 15-Nov-2026 12:00 (GMT 0.00)</div><div role="cell" class="tableCell">30-Oct-2026</div>'
                '<div role="cell" class="tableCell resultAgency">UNICEF</div><div role="cell" class="tableCell">Request for proposal</div>'
                '<div role="cell" class="tableCell" data-description="Reference">RFP-KEN-2026-01</div><div role="cell" class="tableCell">Kenya</div></div>')
        r = h.parse_ungm(page)[0]
        self.assertEqual((r["ext_id"], r["title"], r["org"], r["cc"], r["kind"], r["method"], r["deadline"], r["published"]),
                         ("281234", "Supply of lab equipment", "UNICEF", "KE", "Request for proposal", "Ref RFP-KEN-2026-01", "2026-11-15", "2026-10-30"))

    def test_undp(self):
        page = ('<a href="view_negotiation.cfm?nego_id=99001" class="vacanciesTableLink">'
                '<div class="vacanciesTable__cell__label">Title</div><span>Solar PV for clinics</span>'
                '<div class="vacanciesTable__cell__label">Ref No</div><span>UNDP-ZWE-00123</span>'
                '<div class="vacanciesTable__cell__label">UNDP Office/Country</div><span>UNDP-ZWE/ZIMBABWE</span>'
                '<div class="vacanciesTable__cell__label">Process</div><span>RFP - Request for proposal</span>'
                '<div class="vacanciesTable__cell__label">Deadline</div><span>20-Nov-26<br>16:00</span>'
                '<div class="vacanciesTable__cell__label">Posted</div><span>01-Nov-26</span></a>')
        r = h.parse_undp(page)[0]
        self.assertEqual((r["ext_id"], r["title"], r["cc"], r["org"], r["deadline"], r["published"], r["method"]),
                         ("99001", "Solar PV for clinics", "ZW", "UNDP ZWE", "2026-11-20", "2026-11-01", "Ref UNDP-ZWE-00123"))

    def test_ebrd_keeps_open_only(self):
        row = ('<tr><td><a href="viewNotice.html?displayNoticeId=555">Serbia: Water supply rehabilitation</a></td><td>Invitation for Tenders</td><td>x</td>'
               '<td>30/10/2026</td><td>{dl}</td><td>{st}</td><td>[123, Open Tendering, Serbia, Public Utility Company Vodovod]</td></tr>')
        page = row.format(dl="01/12/2026", st="Open") + row.replace("555", "556").format(dl="01/10/2026", st="Closed")
        rows = h.parse_ebrd(page)
        self.assertEqual(len(rows), 1)
        r = rows[0]
        self.assertEqual((r["ext_id"], r["cc"], r["deadline"], r["published"], r["method"], r["org"]),
                         ("555", "RS", "2026-12-01", "2026-10-30", "Open Tendering", "Public Utility Company Vodovod"))

    def test_ted(self):
        payload = {"notices": [{"publication-number": "712345-2026", "notice-title": {"eng": "France – Environmental impact assessment services"},
                                "buyer-name": {"fra": ["Ville de Lyon"]}, "buyer-country": ["FRA"], "deadline-receipt-tender-date-lot": [FUT + "+01:00"],
                                "contract-nature-main-proc": "services", "publication-date": TODAY + "+01:00", "estimated-value-proc": 250000,
                                "estimated-value-cur-proc": "EUR"}]}
        seen = []
        http, hj = fake_http([("api.ted.europa.eu", lambda u, k: (seen.append(k["data"]), payload)[1])])
        with mock.patch.object(h, "http_json", hj):
            r = h.src_ted("2026-01-01")[0]
        self.assertIn("deadline-receipt-tender-date-lot>=", seen[0]["query"])  # open notices only
        floor = (dt.date.fromisoformat(TODAY) - dt.timedelta(days=4)).isoformat().replace("-", "")
        self.assertIn(f"publication-date>={floor}", seen[0]["query"])  # never more than 4 days back
        self.assertEqual((r["title"], r["org"], r["cc"], r["region"], r["deadline"], r["kind"]),
                         ("Environmental impact assessment services", "Ville de Lyon", "FR", "EUROPE", FUT, "Services"))
        self.assertTrue(r["value"])

    def test_ocds_contracts_finder(self):
        payload = {"releases": [{"ocid": "ocds-b5fd17-abc123-def", "date": TODAY, "buyer": {"name": "Environment Agency"},
                                 "tender": {"title": "Flood defence design", "tenderPeriod": {"endDate": FUT + "T12:00:00Z"}, "mainProcurementCategory": "services",
                                            "value": {"amount": 90000, "currency": "GBP"}}}], "links": {}}
        http, hj = fake_http([("contractsfinder", payload)])
        with mock.patch.object(h, "http_json", hj):
            r = h.src_uk_cf(TODAY)[0]
        self.assertEqual((r["cc"], r["org"], r["deadline"], r["kind"]), ("GB", "Environment Agency", FUT, "Services"))
        self.assertTrue(r["url"].startswith("https://www.contractsfinder.service.gov.uk/Notice/"))

    def test_za_skips_bad_days_and_closed(self):
        calls = []

        def resp(u, k):
            calls.append(u)
            if len(calls) == 1:
                raise h.urllib.error.HTTPError(u, 500, "err", {}, None)
            return {"releases": [{"ocid": f"ocds-za-{len(calls)}", "buyer": {"name": "SANRAL"},
                                  "tender": {"id": f"T{len(calls)}", "status": "active", "title": "Road", "description": "Road maintenance",
                                             "tenderPeriod": {"endDate": FUT}}},
                                 {"ocid": "x", "tender": {"status": "cancelled", "title": "Gone"}}]}
        http, hj = fake_http([("etenders.gov.za", resp)])
        since = (dt.date.fromisoformat(TODAY) - dt.timedelta(days=2)).isoformat()
        with mock.patch.object(h, "http_json", hj):
            rows = h.src_za_etenders(since)
        self.assertEqual(len(calls), 3)  # 3 day windows, the first failed and was skipped
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["cc"], "ZA")

    def test_za_timeouts_skip_the_day_and_newest_day_comes_first(self):
        calls = []

        def resp(u, k):
            calls.append(u)
            if len(calls) == 2:
                raise TimeoutError("timed out")
            return {"releases": [{"ocid": f"ocds-za-{len(calls)}", "tender": {"id": "T", "status": "active", "title": "Road",
                                                                             "tenderPeriod": {"endDate": FUT}}}]}
        http, hj = fake_http([("etenders.gov.za", resp)])
        since = (dt.date.fromisoformat(TODAY) - dt.timedelta(days=2)).isoformat()
        with mock.patch.object(h, "http_json", hj):
            rows = h.src_za_etenders(since)
        self.assertIn(f"dateFrom={TODAY}", calls[0])
        self.assertEqual((len(calls), len(rows)), (3, 2))

    def test_kenya_keeps_what_arrived_within_the_time_budget(self):
        page = {"data": [{"id": 1, "title": "Borehole", "close_at": FUT, "pe": {"name": "KWA"}}], "next_page_url": "more"}
        http, hj = fake_http([("tenders.go.ke", page)])
        with mock.patch.object(h, "http_json", hj), mock.patch.object(h, "SLOW_BUDGET", -1), mock.patch.object(h.time, "sleep", lambda s: None):
            self.assertEqual(len(h.src_ke_ppip(TODAY)), 1)  # first page read, budget spent, stop

    def test_kenya_keeps_read_pages_when_rate_limited(self):
        def resp(u, k):
            if "page=2" in u:
                raise h.urllib.error.HTTPError(u, 429, "Too Many Requests", {}, None)
            return {"data": [{"id": 1, "title": "Borehole", "close_at": FUT}], "next_page_url": "more"}
        http, hj = fake_http([("tenders.go.ke", resp)])
        with mock.patch.object(h, "http_json", hj), mock.patch.object(h.time, "sleep", lambda s: None):
            self.assertEqual(len(h.src_ke_ppip(TODAY)), 1)

        def first_429(u, k):
            raise h.urllib.error.HTTPError(u, 429, "Too Many Requests", {}, None)
        http, hj = fake_http([("tenders.go.ke", first_429)])
        with mock.patch.object(h, "http_json", hj):
            with self.assertRaises(h.urllib.error.HTTPError):
                h.src_ke_ppip(TODAY)  # nothing read at all: that is a real failure

    def test_kenya_never_stores_officer_details(self):
        payload = {"data": [{"id": 77, "title": "Borehole drilling", "pe": {"name": "Kenya Water Agency"}, "procurement_category_id": 2,
                             "tender_ref": "KWA/2026/1", "close_at": FUT + " 10:00:00", "published_at": TODAY,
                             "created_by": {"name": "Jane Officer", "email": "jane@kwa.go.ke", "phone": "0700000000"}}], "next_page_url": None}
        http, hj = fake_http([("tenders.go.ke", payload)])
        with mock.patch.object(h, "http_json", hj):
            r = h.src_ke_ppip(TODAY)[0]
        self.assertEqual((r["cc"], r["kind"], r["org"], r["deadline"]), ("KE", "Works", "Kenya Water Agency", FUT))
        blob = json.dumps(r)
        for pii in ("Jane", "jane@", "0700000000"):
            self.assertNotIn(pii, blob)

    def test_canadabuys_csv(self):
        raw = ("\ufeffreferenceNumber-numeroReference,title-titre-eng,contractingEntityName-nomEntitContractante-eng,tenderStatus-appelOffresStatut-eng,"
               "tenderClosingDate-appelOffresDateCloture,publicationDate-datePublication,noticeType-avisType-eng,procurementMethod-methodeApprovisionnement-eng\n"
               f"PW-26-001,Bridge inspection,Public Services and Procurement Canada,Open,{FUT}T14:00:00,{TODAY},RFP,Competitive\n"
               f"PW-26-002,Old one,PSPC,Cancelled,{FUT},{TODAY},RFP,Competitive\n")
        http, hj = fake_http([("canadabuys", raw.encode("utf-8"))])
        with mock.patch.object(h, "http", http):
            rows = h.src_canadabuys(TODAY)
        self.assertEqual([r["ext_id"] for r in rows], ["PW-26-001"])
        self.assertEqual((rows[0]["cc"], rows[0]["region"], rows[0]["deadline"]), ("CA", "NORTH_AMERICA", FUT))

    def test_rss_austender_and_gets(self):
        au = (b"<rss><channel><item><title>ATM-2026-0042: Cyber security services</title><link>https://www.tenders.gov.au/Atm/Show/abc</link>"
              b"<description>x</description><pubDate>Mon, 02 Nov 2026 10:00:00 +1100</pubDate><guid>abc</guid></item></channel></rss>")
        nz = ("<rss><channel><item><title>Stormwater upgrade</title><link>https://www.gets.govt.nz//ExternalTenderDetails.htm?id=31000</link>"
              "<description><![CDATA[<table><tr><td><b>RFx ID:</b></td><td>31000</td></tr><tr><td><b>Organisation:</b></td><td>Wellington City Council</td></tr>"
              f"<tr><td><b>Close date:</b></td><td>Monday, {int(FUT[8:])} {dt.date.fromisoformat(FUT).strftime('%B %Y')} 4:00 PM</td></tr></table>]]></description>"
              "<pubDate>Mon, 02 Nov 2026 10:00:00 +1300</pubDate><guid>31000</guid></item></channel></rss>").encode()
        http, hj = fake_http([("tenders.gov.au", au), ("gets.govt.nz", nz)])
        with mock.patch.object(h, "http", http):
            a = h.src_austender(TODAY)[0]
            n = h.src_nz_gets(TODAY)[0]
        self.assertEqual((a["title"], a["method"], a["cc"], a["published"]), ("Cyber security services", "Ref ATM-2026-0042", "AU", "2026-11-02"))
        self.assertEqual((n["ext_id"], n["org"], n["cc"], n["deadline"]), ("31000", "Wellington City Council", "NZ", FUT))
        self.assertNotIn("govt.nz//", n["url"])

    def test_html_austender_deadlines_and_nz_gets_table(self):
        fut_au = dt.date.fromisoformat(FUT).strftime("%-d-%b-%Y")
        fut_nz = dt.date.fromisoformat(FUT).strftime("%-d %b %Y")
        au_list = (f'<main><div class="boxEQH"><div class="row"><div class="col-sm-4"><p class="lead">ISO 9001 Certification Services</p></div>'
                   f'<div class="col-sm-8"><div class="list-desc"><span>ATM ID:</span><div><a href="/Atm/Show/bf863ce2">6300-2026-27</a></div></div>'
                   f'<div class="list-desc"><span>Close Date &amp; Time:</span><div>{fut_au} 2:00 pm <span>(ACT Local Time)</span></div></div>'
                   f'<div class="list-desc"><span>Agency:</span><div>Bureau of Meteorology</div></div>'
                   f'<div class="list-desc"><span>Category:</span><div>Management support services</div></div></div></div></div></main>').encode()
        nz_html = (f'<table><tr><td><a href="TASDC/ExternalTenderDetails.htm?id=35355209">35355209</a></td>'
                   f'<td><a href="TASDC/ExternalTenderDetails.htm?id=35355209">C1692</a></td>'
                   f'<td><a href="TASDC/ExternalTenderDetails.htm?id=35355209">Richmond South Stormwater Programme</a></td>'
                   f'<td><a href="TASDC/ExternalTenderDetails.htm?id=35355209"><abbr title="Request for Tenders">RFT</abbr></a></td>'
                   f'<td>12:00 PM {fut_nz} (Pacific/Auckland UTC+13:00)</td>'
                   f'<td>Tasman District Council</td></tr></table>').encode()
        http, _ = fake_http([("rss.xml", b"<rss><channel></channel></rss>"), ("tenders.gov.au/Atm/List", au_list), ("gets.govt.nz/ExternalIndex.htm", nz_html)])
        with mock.patch.object(h, "http", http):
            a = h.src_austender(TODAY)[0]
            n = h.src_nz_gets(TODAY)[0]
        self.assertEqual((a["title"], a["org"], a["deadline"], a["method"], a["kind"]),
                         ("ISO 9001 Certification Services", "Bureau of Meteorology", FUT, "Ref 6300-2026-27", "Management support services"))
        self.assertEqual((n["ext_id"], n["org"], n["deadline"], n["kind"], n["method"]),
                         ("35355209", "Tasman District Council", FUT, "Request for Tenders", "Ref C1692"))

    def test_secop(self):
        payload = [{"id_del_proceso": "CO1.REQ.1", "nombre_del_procedimiento": "Interventoría de obra", "entidad": "Alcaldía de Cali",
                    "tipo_de_contrato": "Interventoría", "modalidad_de_contratacion": "Concurso de méritos abierto", "fecha_de_recepcion_de": FUT + "T00:00:00.000",
                    "fecha_de_publicacion_del": TODAY + "T00:00:00.000", "urlproceso": {"url": "https://community.secop.gov.co/x"}, "precio_base": "1000000"}]
        http, hj = fake_http([("datos.gov.co", payload)])
        with mock.patch.object(h, "http_json", hj):
            r = h.src_co_secop(TODAY)[0]
        self.assertEqual((r["cc"], r["region"], r["deadline"], r["url"]), ("CO", "LATAM", FUT, "https://community.secop.gov.co/x"))

    def test_sam_waits_for_key(self):
        with mock.patch.dict(h.os.environ, {"SAM_API_KEY": ""}):
            with self.assertRaises(h.KeyMissing):
                h.src_sam(TODAY)


class Writer(unittest.TestCase):
    def test_keep(self):
        ok = h.notice("x", "1", "T", url="https://a", deadline=FUT)
        self.assertTrue(h.keep(ok, TODAY))
        self.assertFalse(h.keep({**ok, "deadline": PAST}, TODAY))
        self.assertFalse(h.keep({**ok, "url": ""}, TODAY))
        self.assertTrue(h.keep({**ok, "deadline": ""}, TODAY))

    def test_insert_sql_escapes_and_has_no_lang_column(self):
        sql = h.insert_sql([h.notice("x", "1", "O'Brien's tender", url="https://a")], "2026-11-02T04:20:00Z")
        self.assertIn("O''Brien''s tender", sql)
        self.assertTrue(sql.startswith("INSERT OR IGNORE INTO notices (cc, deadline, source, ext_id,"))
        self.assertNotIn("lang", sql)

    def test_insert_sql_matches_worker_schema(self):
        schema = (Path(__file__).parent.parent / "worker" / "schema.sql").read_text()
        block = schema[schema.index("CREATE TABLE IF NOT EXISTS notices"):]
        block = block[:block.index(") WITHOUT ROWID")]
        for c in h.COLS:
            self.assertRegex(block, rf"\n  {c} TEXT", c)

    def test_one_failing_source_never_stops_the_others(self):
        good = lambda since: [h.notice("worldbank", "A", "T", url="https://a", deadline=FUT)]

        def bad(since):
            raise RuntimeError("boom")
        fake = {k: (lambda since: []) for k in h.ADAPTERS}
        fake.update({"worldbank": good, "ungm": bad})
        with mock.patch.dict(h.ADAPTERS, fake), redirect_stdout(io.StringIO()) as out:
            code = h.main(["--dry-run"])
        self.assertEqual(code, 0)
        self.assertIn("ungm         error", out.getvalue())
        with mock.patch.dict(h.ADAPTERS, {k: bad for k in h.ADAPTERS}), redirect_stdout(io.StringIO()):
            self.assertEqual(h.main(["--dry-run"]), 1)  # only when nothing at all succeeds


class PartialRun(unittest.TestCase):
    def test_only_run_keeps_other_sources_in_the_summary(self):
        written = {}

        class FakeD1:
            def __init__(self, *a):
                pass

            def q(self, sql, params=None):
                if sql.startswith("SELECT v FROM settings WHERE k = 'harvest_last'"):
                    prev = {"sources": [{"source": "worldbank", "status": "ok"}, {"source": "ke_ppip", "status": "error"}]}
                    return [{"results": [{"v": json.dumps(prev)}]}]
                if sql.startswith("SELECT COUNT(*)"):
                    return [{"results": [{"n": 1}]}]
                if "harvest_last" in sql and params:
                    written["last"] = json.loads(params[0])
                return [{"results": [], "meta": {"changes": 1}}]

            def changes(self, res):
                return sum(int((r.get("meta") or {}).get("changes") or 0) for r in res)

        row = h.notice("ke_ppip", "1", "Borehole", cc="KE", url="https://tenders.go.ke/tenders/1", deadline=FUT)
        env = {"CLOUDFLARE_ACCOUNT_ID": "a", "CLOUDFLARE_API_TOKEN": "t"}
        with mock.patch.object(h, "D1", FakeD1), mock.patch.dict(h.ADAPTERS, {"ke_ppip": lambda since: [row]}), \
                mock.patch.dict(os.environ, env), mock.patch("sys.stdout", io.StringIO()):
            self.assertEqual(h.main(["--only", "ke_ppip"]), 0)
        got = {r["source"]: r["status"] for r in written["last"]["sources"]}
        self.assertEqual(got, {"worldbank": "ok", "ke_ppip": "ok"})
        self.assertEqual([r["source"] for r in written["last"]["sources"]], ["worldbank", "ke_ppip"])


if __name__ == "__main__":
    unittest.main()
