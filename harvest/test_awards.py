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
        c = A.find_contact("Aaki Consultants Kenya", "KE", getter=lambda u: "", poster=poster, searcher=lambda q: [])
        self.assertEqual((c["email"], c["how"]), ("office@aaki.co.ke", "osm"))
        none = A.find_contact("Aaki Consultants Kenya", "KE", getter=lambda u: "", poster=lambda q: [{"name": "Aaki Consultants Kenya Branch", "extratags": {"email": "wrong@other.co.ke"}}], searcher=lambda q: ["https://www.linkedin.com/company/aaki"])
        self.assertEqual(none["email"], "")

    def test_write_and_discover_sql(self):
        db = FakeDB()
        parsed = [A.parse_notice(NOTICE), A.parse_notice(WORKS)]
        new, nb, nl = A.write(db, parsed, "2026-11-05T05:00:00Z")
        self.assertEqual(nb, sum(len(b) for _, b in parsed))
        self.assertTrue(any("INSERT OR IGNORE INTO awards" in s for s, _ in db.sql))
        self.assertTrue(all(len(s) < 100_000 for s, _ in db.sql))
        tried, found = A.discover(db, 5, finder=lambda n, cc: {"email": "info@aaki.co.ke", "website": "https://aaki.co.ke", "how": "site", "page": "https://aaki.co.ke/contact"})
        self.assertEqual((tried, found), (1, 1))
        upd = [p for s, p in db.sql if s.startswith("UPDATE leads")][0]
        self.assertEqual(upd[0], "info@aaki.co.ke")
        self.assertEqual(upd[3], "new")


if __name__ == "__main__":
    unittest.main()
