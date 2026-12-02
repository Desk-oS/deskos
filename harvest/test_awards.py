import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import awards as A  # noqa: E402
A.time.sleep = lambda s: None  # no Nominatim pause in tests

NOTICE = {
    "id": "OP00477834", "project_ctry_name": "Kenya", "project_name": "Kenya Development Response to Displacement Impacts Project",
    "bid_description": "Design & Supervise the Implementation of 5 Huduma Centres in Borderland Areas",
    "procurement_method_name": "Consultant Qualification  Selection", "procurement_group": "CS", "noticedate": "28-Oct-2026",
    "notice_text": "<p>Contract Award</p> Awarded Firm(s): DAMA SERVICES LIMITED (345909) Plot Number 2092276 Cross Road Country: Kenya "
                   "Beneficial Ownership Details Scores Technical: 97.64 Final Evaluation Price KES 29900000.00 Signed Contract Price KES 29900000.00 "
                   "Rejected Firm(s): AAKI CONSULTANTS KENYA (824500) Country: Kenya Final Evaluation Price Reason for Rejection Non Responsive Price: Currency: Amount: "
                   "WANJOHI MUTONYI CONSULT LTD IN JV WITH KAMI CONSULTANTS LTD (938381) Country: Kenya Final Evaluation Price Reason for Rejection Failure to meet minimum technical score Price: "
                   "RENARDET SA & PARTNERS CONSULTING ENGINEERS LLC (689406) Country: Oman Final Evaluation Price Reason for Rejection Non Responsive Price:",
}
WORKS = {
    "id": "OP00470001", "project_ctry_name": "Kenya", "bid_description": "Rehabilitation of Naivasha roads", "procurement_method_name": "Request for Bids",
    "submission_date": "2026-10-20T00:00:00Z",
    "notice_text": "Awarded Firm(s): SINOHYDRO CORPORATION LIMITED (111111) Country: China Signed Contract Price KES 900000000.00 "
                   "Evaluated Bidder(s): RADIUS LOOP CONSTRUCTION LIMITED (1137490) P.O BOX 1799 NAIVASHA Country: Kenya Bid Price at Opening KES 2533500.00 "
                   "Evaluated Bid Price KES 2533500.00 INFINITY MILE ENTERPRISES LIMITED (1137492) P.O BOX 227 NYAHURURU Country: Kenya Bid Price at Opening KES 2587500.00",
}


class FakeDB:
    def __init__(self):
        self.sql = []

    def q(self, sql, params=None):
        self.sql.append((sql, params))
        if sql.startswith("SELECT lead_id"):
            return [{"results": [{"lead_id": "wb:1", "name": "Aaki Consultants Kenya", "country_code": "KE", "note": "{}"}]}]
        return [{"results": [], "meta": {"changes": 1}}]

    def changes(self, res):
        return 1


class AwardTests(unittest.TestCase):
    def test_parse_roles_prices_reasons(self):
        a, bids = A.parse_notice(NOTICE)
        self.assertEqual(a["day"], "2026-10-28")
        self.assertEqual(a["cc"], "KE")
        self.assertEqual(a["winner"], "DAMA SERVICES LIMITED")
        self.assertEqual((a["currency"], a["amount"]), ("KES", 29900000.0))
        self.assertEqual(a["bidders"], 4)
        self.assertEqual(a["rejected"], 3)
        self.assertEqual(a["admin_rejected"], 2)  # the technical-score rejection is not a paperwork one
        self.assertTrue(a["url"].endswith("OP00477834"))
        reasons = {b["firm"]: b["reason"] for b in bids if b["role"] == "rejected"}
        self.assertEqual(reasons["AAKI CONSULTANTS KENYA"], "Non Responsive")

    def test_evaluated_names_do_not_swallow_prices(self):
        a, bids = A.parse_notice(WORKS)
        names = [b["firm"] for b in bids]
        self.assertIn("INFINITY MILE ENTERPRISES LIMITED", names)
        self.assertFalse(any("Price" in n for n in names))
        ev = [b for b in bids if b["firm"] == "RADIUS LOOP CONSTRUCTION LIMITED"][0]
        self.assertEqual(ev["amount"], 2533500.0)
        self.assertEqual(a["day"], "2026-10-20")
        self.assertEqual(a["foreign_win"], 1)

    def test_leads_local_small_firms_only(self):
        a, bids = A.parse_notice(NOTICE)
        leads = [A.lead_for(a, b) for b in bids]
        names = [l["name"] for l in leads if l]
        self.assertIn("Aaki Consultants Kenya", names)
        self.assertIn("Wanjohi Mutonyi Consult Ltd", names)  # first firm of the JV
        self.assertFalse(any("Renardet" in n for n in names))  # Oman: not a local firm
        a2, bids2 = A.parse_notice(WORKS)
        self.assertFalse(any(l and "Sinohydro" in l["name"] for l in (A.lead_for(a2, b) for b in bids2)))
        note = json.loads([l for l in leads if l and l["name"].startswith("Aaki")][0]["note"])
        self.assertEqual((note["r"], note["n"], note["c"], note["k"]), ("rejected", 4, "Kenya", 1))

    def test_nice_name(self):
        self.assertEqual(A.nice_name("CGP CONSULTING ENGINEERING LTD"), "CGP Consulting Engineering Ltd")
        self.assertEqual(A.nice_name("AAKI CONSULTANTS KENYA"), "Aaki Consultants Kenya")

    def test_site_must_carry_name_and_country(self):
        pages = {"https://www.telos.com/": "<a href='/contact-us/'>Contact</a> Telos Corporation, Virginia", "https://www.telos.com/contact-us/": "info@telos.com"}
        get = lambda u: pages[u]
        self.assertEqual(A.verify_site("Telos Consult", "ZM", "https://www.telos.com/", get), ("", ""))  # no Zambia: not theirs
        pages2 = {"https://aakiconsultants.co.ke/": '<a href="/contact">Contact</a> Nairobi', "https://aakiconsultants.co.ke/contact": "Write to jane.doe@aakiconsultants.co.ke or info@aakiconsultants.co.ke"}
        em, page = A.verify_site("Aaki Consultants Kenya", "KE", "https://aakiconsultants.co.ke/", lambda u: pages2[u])
        self.assertEqual(em, "info@aakiconsultants.co.ke")  # the generic box first
        self.assertEqual(A.verify_site("Aaki Consultants Kenya", "KE", "https://example-directory.com/aaki", lambda u: ""), ("", ""))

    def test_find_contact_prefers_osm_and_never_guesses(self):
        poster = lambda q: [{"osm_type": "node", "osm_id": 5, "name": "Aaki Consultants Kenya", "extratags": {"email": "office@aaki.co.ke"}}, {"name": "Other Firm", "extratags": {"email": "x@y.co.ke"}}]
        c = A.find_contact("Aaki Consultants Kenya", "KE", getter=lambda u: "", poster=poster, searcher=lambda q: [], guesser=lambda *a: ("", "", ""))
        self.assertEqual((c["email"], c["how"]), ("office@aaki.co.ke", "osm"))
        none = A.find_contact("Aaki Consultants Kenya", "KE", getter=lambda u: "", poster=lambda q: [{"name": "Aaki Consultants Kenya Branch", "extratags": {"email": "wrong@other.co.ke"}}], searcher=lambda q: ["https://www.linkedin.com/company/aaki"], guesser=lambda *a: ("", "", ""))
        self.assertEqual(none["email"], "")

    def test_write_and_discover_sql(self):
        db = FakeDB()
        parsed = [A.parse_notice(NOTICE), A.parse_notice(WORKS)]
        new, nb, nl = A.write(db, parsed, "2026-11-05T05:00:00Z")
        self.assertEqual(nb, sum(len(b) for _, b in parsed))
        self.assertTrue(any(s.startswith("INSERT INTO awards") and "ON CONFLICT(notice_id)" in s for s, _ in db.sql))
        self.assertTrue(all(len(s) < 100_000 for s, _ in db.sql))
        tried, found = A.discover(db, 5, finder=lambda n, cc: {"email": "info@aaki.co.ke", "website": "https://aaki.co.ke", "how": "site", "page": "https://aaki.co.ke/contact"})
        self.assertEqual((tried, found), (1, 1))
        upd = [p for s, p in db.sql if s.startswith("UPDATE leads")][0]
        self.assertEqual(upd[0], "info@aaki.co.ke")
        self.assertEqual(upd[3], "new")

    def test_tidy_email_cuts_run_together_fields(self):
        cases = {"a.privitera@almaviva.itwww.almaviva.it": "a.privitera@almaviva.it", "Nairobiwinston.infokenya@yahoo.com": "winston.infokenya@yahoo.com",
                 "office@geodev.co.kegeodevkenya": "office@geodev.co.ke", "x@gmail.commap": "x@gmail.com", "0712151779info@firm.co.ke": "info@firm.co.ke",
                 "jane@firm.co.ugTel": "jane@firm.co.ug", "procurement@kenha.go.ke": "", "pe@worldbank.org": "", "nonsense@": ""}
        for raw, want in cases.items():
            self.assertEqual(A.tidy_email(raw), want, raw)

    def test_notice_email_belongs_to_its_own_firm(self):
        n = dict(NOTICE, notice_text="Awarded Firm(s): GEODEV (K) LTD (858795) P. 0. Box 14066-00100 Nairobi KenyaTel: 0712151779Email: office@geodev.co.kegeodevkenya@yahoo.com Country: Kenya "
                 "Beneficial Ownership Details Signed Contract Price KES 100.00 Rejected Firm(s): AAKI CONSULTANTS KENYA (824500) P.O Box 1 Nairobi Country: Kenya Final Evaluation Price "
                 "Reason for Rejection Non Responsive Price: Procuring entity: procurement@kenha.go.ke")
        a, bids = A.parse_notice(n)
        by = {b["firm"]: b["email"] for b in bids}
        self.assertEqual(by["GEODEV (K) LTD"], "office@geodev.co.ke")
        self.assertEqual(by["AAKI CONSULTANTS KENYA"], "")  # the entity's address after it is not the firm's
        leads = {l["name"]: l for l in (A.lead_for(a, b) for b in bids) if l}
        g = leads["Geodev (K) Ltd"]
        self.assertEqual(g["email"], "office@geodev.co.ke")
        self.assertEqual({k: json.loads(g["note"])[k] for k in ("h", "x")}, {"h": "notice", "x": 1})

    def test_write_marks_notice_emails_new_and_fills_only_empty(self):
        db = FakeDB()
        n = dict(NOTICE, notice_text=NOTICE["notice_text"].replace("(345909) Plot", "(345909) info@damaservices.co.ke Plot"))
        A.write(db, [A.parse_notice(n)], "2026-11-05T05:00:00Z")
        ins = [s for s, _ in db.sql if s.startswith("INSERT INTO leads")][0]
        self.assertIn("'info@damaservices.co.ke','{", ins.replace(", ", ","))
        self.assertIn("'new'", ins)
        self.assertIn("'no_email'", ins)
        self.assertIn("leads.status = 'no_email' THEN 'new' ELSE leads.status", ins)  # contacted/stopped leads keep their status
        self.assertIn("leads.email = '' AND excluded.email != ''", ins)

    def test_guess_site_needs_name_on_page_and_country(self):
        pages = {"https://datateam.co.ug/": "<title>Data Team Uganda Ltd</title> Kampala <a href=\"/contact\">x</a>", "https://datateam.co.ug/contact": "info@datateam.co.ug"}
        def get(u):
            if u not in pages:
                raise OSError("no")
            return pages[u]
        self.assertEqual(A.guess_site("DATA TEAM UGANDA LIMITED", "UG", get, resolve=lambda d: True)[0], "info@datateam.co.ug")
        brand = {"https://scotiagroup.com/": "Scotiabank, Toronto. contact@scotiagroup.com", "https://scotia.com/": "Scotia group of banks, Canada. info@scotia.com"}
        self.assertEqual(A.guess_site("SCOTIA GROUP LIMITED", "ZM", lambda u: brand[u] if u in brand else (_ for _ in ()).throw(OSError()), resolve=lambda d: True)[0], "")
        form = {"https://infinityconcepts.com/": "<title>Infinity Concepts | Marketing Agency</title> <select><option>Uganda</option></select> info@infinityconcepts.com"}
        self.assertEqual(A.guess_site("INFINITY CONCEPTS LTD", "UG", lambda u: form[u] if u in form else (_ for _ in ()).throw(OSError()), resolve=lambda d: True)[0], "")
        self.assertEqual(A.guess_domains("TENA COMPANY", "ET"), [])  # one short word: too ambiguous
        self.assertEqual(A.guess_domains("DATA TEAM UGANDA LIMITED", "UG")[:2], ["datateamuganda.co.ug", "datateamuganda.com"])
        dead = A.guess_site("DATA TEAM UGANDA LIMITED", "UG", get, resolve=lambda d: (_ for _ in ()).throw(OSError()))
        self.assertEqual(dead, ("", "", ""))

    def test_names_keep_accents_and_drop_rejection_text(self):
        n = dict(NOTICE, project_ctry_name="Mozambique", notice_text="Awarded Firm(s): SISTEMAS DE INFORMÁTICOS MOÇAMBIQUE, SARL (1038576) Avenida 24 de Julho Maputo Country: Mozambique "
                 "Signed Contract Price MZN 100.00 Rejected Firm(s): ACME LDA (100001) Country: Mozambique Final Evaluation Price Reason for Rejection Non Responsive "
                 "UNCLE SAMMY CONSTRUCTION (100002) Country: Mozambique Final Evaluation Price Reason for Rejection Does not meet Eligibility Requirements Mixed Case Firm Lda (100003) Country: Mozambique Final Evaluation Price")
        a, bids = A.parse_notice(n)
        names = [b["firm"] for b in bids]
        self.assertEqual(a["winner"], "SISTEMAS DE INFORMÁTICOS MOÇAMBIQUE, SARL")
        self.assertIn("UNCLE SAMMY CONSTRUCTION", names)
        self.assertFalse(any("Reason" in x or "Mixed" in x for x in names))  # no clean name: skipped, never mis-named
        self.assertEqual(A.nice_name("SISTEMAS DE INFORMÁTICOS MOÇAMBIQUE, SARL"), "Sistemas de Informáticos Moçambique, Sarl")
        self.assertEqual(A.nice_name(A.close_brackets("CABINET DE CONSEIL S.A (CECOS S.A")), "Cabinet de Conseil S.A (Cecos S.A)")
        self.assertEqual(A.strip_leak("24-DEC-25 MILESTONE BUSINESS ADVISORS, LDA."), "MILESTONE BUSINESS ADVISORS, LDA.")
        self.assertEqual(A.strip_leak("Grands Lacs avec une gestion collégiale sans actionnaires AVEDEC"), "AVEDEC")
        self.assertEqual(A.strip_leak("Reason ODAG CARITAS GITEGA est une ASBL à vocation"), "")
        self.assertEqual(A.strip_leak("CCCC Second Harbor Consultants Co., Ltd."), "CCCC Second Harbor Consultants Co., Ltd.")


class TestLeadSupply(unittest.TestCase):
    def test_countries_for_run_rotates_extra_pool_daily(self):
        import datetime as dt
        d1, d2 = dt.date(2026, 12, 2), dt.date(2026, 12, 3)
        a, b = A.countries_for_run(d1, extra=5), A.countries_for_run(d2, extra=5)
        self.assertEqual(len(a), len(A.COUNTRIES) + 5)
        self.assertLessEqual(set(A.COUNTRIES), set(a), "core markets must always be fetched")
        self.assertNotEqual(set(a), set(b), "extra slice must rotate so coverage keeps widening")
        self.assertEqual(set(A.countries_for_run(d1, extra=0)), set(A.COUNTRIES))

    def test_lead_for_accepts_wider_lead_pool(self):
        award = {"title": "T", "country": "Kenya", "day": "2026-12-01", "bidders": 2, "method": "Request for Bids", "url": "https://x/y"}
        bid = {"firm": "LAGOS BRIDGE ENGINEERS LIMITED", "firm_id": "nig-1", "firm_cc": "NG", "org": 1, "role": "rejected",
               "email": "", "reason": ""}
        lead = A.lead_for(award, bid)
        self.assertIsNotNone(lead)
        self.assertEqual(lead["country_code"], "NG")
        self.assertEqual(lead["desk"], "tender_esg")

    def test_discover_skips_slow_nominatim_by_default(self):
        import inspect
        self.assertIs(inspect.signature(A.discover).parameters["finder"].default, A.discover_contact)


if __name__ == "__main__":
    unittest.main()

