"""Award feed and leads engine (stdlib only; runs after harvest.py in GitHub Actions).

1. Reads World Bank Contract Award notices for Southern and East Africa (public API, no key).
2. Parses every named bidder: the awarded firm, evaluated bidders and rejected firms, with country,
   prices and the published reason for rejection.
3. Writes them to D1 (`awards`, `award_bids`): the Award Radar and the price benchmarks read them.
4. Turns local firms that bid into leads (source `wb_award`). Contact details are only what the firm
   published itself: an OpenStreetMap listing with the same name in the same country, or the firm's
   own website (the domain must carry the firm's name and the site must name its country or use its
   country domain). No guessed addresses, no employee addresses. Firms without one stay `no_email`
   and show in the console with a LinkedIn search link for the owner.
"""
import argparse
import base64
import concurrent.futures
import datetime as dt
import html
import json
import os
import re
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import harvest as H  # noqa: E402

COUNTRIES = {
    "KE": "Kenya", "UG": "Uganda", "TZ": "Tanzania", "RW": "Rwanda", "ET": "Ethiopia", "ZM": "Zambia", "ZW": "Zimbabwe",
    "MW": "Malawi", "MZ": "Mozambique", "ZA": "South Africa", "BW": "Botswana", "NA": "Namibia", "LS": "Lesotho",
    "SZ": "Eswatini", "BI": "Burundi", "MG": "Madagascar", "SO": "Somalia", "SS": "South Sudan",
}
EXTRA_LEAD_COUNTRIES = {
    "NG": "Nigeria", "GH": "Ghana", "SN": "Senegal", "CI": "Cote d'Ivoire", "CM": "Cameroon",
    "BJ": "Benin", "BF": "Burkina Faso", "ML": "Mali", "NE": "Niger", "TG": "Togo",
    "SL": "Sierra Leone", "LR": "Liberia", "GM": "Gambia", "MR": "Mauritania", "GN": "Guinea",
    "CD": "Congo, Dem. Rep.", "CG": "Congo", "AO": "Angola", "TD": "Chad", "CF": "Central African Republic",
    "EG": "Egypt", "MA": "Morocco", "TN": "Tunisia", "JO": "Jordan",
    "IN": "India", "BD": "Bangladesh", "PK": "Pakistan", "NP": "Nepal", "LK": "Sri Lanka",
    "VN": "Vietnam", "PH": "Philippines", "ID": "Indonesia", "KH": "Cambodia", "LA": "Laos", "MN": "Mongolia",
    "CO": "Colombia", "PE": "Peru", "EC": "Ecuador", "BO": "Bolivia", "GT": "Guatemala", "HN": "Honduras", "DO": "Dominican Republic", "JM": "Jamaica",
    "GE": "Georgia", "AM": "Armenia", "AZ": "Azerbaijan", "UZ": "Uzbekistan", "KZ": "Kazakhstan", "KG": "Kyrgyz Republic", "TJ": "Tajikistan",
    "RS": "Serbia", "BA": "Bosnia and Herzegovina", "AL": "Albania", "MK": "North Macedonia", "MD": "Moldova", "ME": "Montenegro", "UA": "Ukraine",
}
LEAD_COUNTRIES = {**COUNTRIES, **EXTRA_LEAD_COUNTRIES}
CCTLD = {cc: "." + cc.lower() for cc in LEAD_COUNTRIES}
NOTICE_URL = "https://projects.worldbank.org/en/projects-operations/procurement-detail/"
API = "https://search.worldbank.org/api/v2/procnotices"
UA = "Bidfold/2.0 (award radar; low volume; simalidudu@gmail.com)"
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
_NOM_LOCK = threading.Lock()
_NOM_LAST = 0.0

SECTION = re.compile(r"(Awarded Firm\(s\)|Evaluated Bidder\(s\)|Rejected Firm\(s\)|Evaluated Firm\(s\))\s*:")
FIRM = re.compile(r"([A-Z0-9À-ÖØ-Þ][A-Za-z0-9À-ÖØ-öø-ÿ&.,'’/()\-+ ]{2,140}?) \((\d{4,9})\)(.*?)Country:\s*([A-Za-z'’ .,\-]+?)"
                  r"(?=\s+(?:Final|Beneficial|Price|Scores|Bid Price|Evaluated|Reason|Signed|Rejected|Awarded)\b|\s*$)")
LEFTOVER = re.compile(r"(?:[\d,]+\.\d{2}|Amount:|Price:|Currency:|Rank: \d+|Combined: [\d.]+|Financial: [\d.]+|\)\))\s*")
ORG = re.compile(r"\b(LTD|LIMITED|CONSULT\w*|ASSOCIATES|COMPANY|CO\.|SERVICES|ENGINEER\w*|GROUP|PLC|INC|LLC|SARL|S\.?A\.?|PTY|"
                 r"ENTERPRISES?|TRADING|INTERNATIONAL|AGENCY|FOUNDATION|PARTNERS|HOLDINGS|SOLUTIONS|TECHNOLOG\w*|CONSTRUCTION|"
                 r"CONTRACTORS?|SUPPLIES|SYSTEMS|INSTITUTE|UNIVERSITY|JV|JOINT VENTURE|CORPORATION|GMBH|BV|SRL|LLP|NETWORK|"
                 r"CENTRE|CENTER|INVESTMENTS?|AFRICA)\b", re.I)
# Multinationals are not the small firms Bidfold is for.
BIG = re.compile(r"KPMG|DELOITTE|PWC|PRICEWATERHOUSE|ERNST|\bEY\b|MOTT MACDONALD|AECOM|\bWSP\b|\bARUP\b|JACOBS|\bGHD\b|SMEC|\bEGIS\b|"
                 r"SYSTRA|ATKINS|STANTEC|TETRA TECH|\bGIZ\b|KNIGHT PIESOLD|ZUTARI|AURECON|NIRAS|\bCOWI\b|RAMBOLL|CHEMONICS|"
                 r"BAKER TILLY|GRANT THORNTON|\bBDO\b|MAZARS|FORVIS|EPTISA|NIPPON|HUAWEI|SINOHYDRO|CHINA \w+ (ENGINEERING|CONSTRUCTION)", re.I)
ADMIN_REASON = re.compile(r"non.?responsive|eligib|non.?complian|late submission|not signed|unsigned|bid security|bid securing", re.I)
TECH_REASON = re.compile(r"technical score", re.I)
MONEY = re.compile(r"(Signed Contract Price|Final Evaluation Price|Evaluated Bid Price|Bid Price at Opening)\s+([A-Z]{3})\s+([\d,]+(?:\.\d+)?)")
CONSULTING = ("Quality And Cost-Based Selection", "Consultant Qualification  Selection", "Consultant Qualification Selection",
              "Least Cost Selection", "Quality Based Selection", "Fixed Budget Selection")
SMALL_WORDS = {"AND": "and", "OF": "of", "THE": "the", "FOR": "for", "IN": "in", "DE": "de", "ET": "et"}


def notice_day(n):
    """noticedate is '28-Oct-2026'; submission_date is ISO. Returns YYYY-MM-DD or ''."""
    raw = str(n.get("noticedate") or "").strip()
    for fmt in ("%d-%b-%Y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return dt.datetime.strptime(raw[:11], fmt).date().isoformat()
        except ValueError:
            pass
    sub = str(n.get("submission_date") or "")[:10]
    return sub if re.fullmatch(r"\d{4}-\d{2}-\d{2}", sub) else ""


JV = re.compile(r"\s+(?:IN\s+(?:JV|JOINT\s+VENTURE|ASSOCIATION|CONSORTIUM)\s+WITH|JOINT\s+VENTURE\s+WITH|JV\s+WITH|IN\s+JV)\s+", re.I)


LEAK = re.compile(r"Reason for Rejection|Summary of Reason|\bRejection\b|\bReason\b|Final Evaluation Price|Technical Score|Minimum Qualifying Score|"
                  r"Beneficial Ownership\w*(?: Details)?", re.I)
DATE_PREFIX = re.compile(r"^\d{1,2}-[A-Za-z]{3}-\d{2,4}\s+")
CONNECTORS = {"and", "of", "the", "for", "in", "de", "du", "des", "la", "le", "les", "et", "da", "do", "dos", "das", "e", "y", "para", "en", "und", "von"}


def strip_leak(name):
    """Text from the notice can run into the next firm's name: a rejection reason, an ownership note, a date
    ("Reason for Rejection Non Responsive UNCLE SAMMY CONSTRUCTION", "24-DEC-25 MILESTONE ..."). Notices print firm
    names in capitals, so keep the trailing capitalised run; if there is none, return '' (the bid is skipped, never mis-named)."""
    name = DATE_PREFIX.sub("", name)
    hits = list(LEAK.finditer(name))
    prose = sum(1 for w in name.split() if w.islower() and w.strip(".,;:'’()") not in CONNECTORS) >= 2
    if not hits and not prose:
        return name
    keep = []
    for w in reversed(name[hits[-1].end() if hits else 0:].split()):
        if re.search(r"[a-zß-öø-ÿ]", w):
            break
        keep.append(w)
    out = " ".join(reversed(keep)).strip(" ,;:-.")
    return out if re.search(r"[A-ZÀ-Þ]{2}", out) else ""


def close_brackets(name):
    """'DANNY DESIGN GROUP (DDG' -> 'DANNY DESIGN GROUP (DDG)' (the trailing bracket is trimmed with the price debris)."""
    return name + ")" * max(0, name.count("(") - name.count(")"))


def clean_text(raw):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", raw or ""))).strip()


def nice_name(name):
    """'AAKI CONSULTANTS KENYA LTD' -> 'Aaki Consultants Kenya Ltd'; short all-caps tokens (CGP, JV) stay."""
    out = []
    for w in name.split():
        core = re.sub(r"[^A-Za-z]", "", w)
        if w.upper() in SMALL_WORDS and out:
            out.append(SMALL_WORDS[w.upper()])
        elif core.isupper() and (len(core) <= 3 or not re.search(r"[AEIOUY]", core)) and core not in ("LTD", "INC", "PTY", "PLC", "LLC"):
            out.append(w)
        elif w.isupper():
            out.append("-".join(re.sub(r"^([^A-Za-zÀ-ÿ]*)(.)(.*)$", lambda m: m.group(1) + m.group(2) + m.group(3).lower(), p) for p in w.split("-")))
        else:
            out.append(w)
    return " ".join(out)


def parse_notice(n):
    """One notice -> (award row, [bid rows]). Only what the notice publishes."""
    text = clean_text(n.get("notice_text"))
    ncc = H.resolve_country(n.get("project_ctry_name", ""), "", "")[0]
    day = notice_day(n)
    bids = []
    parts = SECTION.split(text)
    for i in range(1, len(parts), 2):
        role = {"Awarded Firm(s)": "won", "Rejected Firm(s)": "rejected"}.get(parts[i], "evaluated")
        body = parts[i + 1]
        ms = list(FIRM.finditer(body))
        names = [close_brackets(strip_leak(LEFTOVER.split(re.sub(r"\s+", " ", m.group(1)).strip(" ,;:"))[-1].strip(" ,;:)"))) for m in ms]
        for j, m in enumerate(ms):
            name = names[j]
            if not name or re.search(r"\b(Price|Bid|Amount|Currency|Voting|Directly)\b", name):
                continue
            end = len(body)
            if j + 1 < len(ms):
                k = body.find(names[j + 1], m.end()) if names[j + 1] else -1
                end = k if k >= 0 else ms[j + 1].start()
            rest = body[m.end(): end]
            country = m.group(4).strip(" ,")
            fcc = H.resolve_country(country, "", "")[0]
            reason = ""
            if role == "rejected":
                r = re.search(r"Reason for Rejection\s*(.*?)\s*(?:Price:|$)", rest)
                reason = (r.group(1) if r else "").strip()[:160]
            cur, amt = "", None
            mm = MONEY.search(rest)
            if mm:
                cur, amt = mm.group(2), float(mm.group(3).replace(",", ""))
            bids.append({"firm_id": "wb:" + m.group(2), "firm": H.clip(name, 160), "firm_cc": fcc, "firm_country": H.clip(country, 80),
                         "role": role, "reason": reason, "currency": cur, "amount": amt, "org": 1 if ORG.search(name) else 0,
                         "email": notice_email(m.group(3))})
    won = [b for b in bids if b["role"] == "won"]
    w = won[0] if won else {}
    award = {
        "notice_id": H.clip(n.get("id"), 40), "cc": ncc, "country": H.clip(n.get("project_ctry_name", ""), 80),
        "title": H.clip(n.get("bid_description") or n.get("project_name") or "Contract award", 300),
        "project": H.clip(n.get("project_name", ""), 200), "method": H.clip(n.get("procurement_method_name", ""), 80),
        "grp": H.clip(n.get("procurement_group", ""), 40), "day": day, "bidders": len({b["firm_id"] for b in bids}),
        "winner": w.get("firm", ""), "winner_cc": w.get("firm_cc", ""), "currency": w.get("currency", ""), "amount": w.get("amount"),
        "rejected": sum(1 for b in bids if b["role"] == "rejected"),
        "admin_rejected": sum(1 for b in bids if b["role"] == "rejected" and ADMIN_REASON.search(b["reason"])),
        "foreign_win": 1 if any(b["firm_cc"] and b["firm_cc"] != ncc and b["firm_cc"] not in LEAD_COUNTRIES for b in won) else 0,
        "url": NOTICE_URL + urllib.parse.quote(str(n.get("id", ""))),
    }
    return award, bids


def fetch_notices(since, countries=COUNTRIES, getter=None, pause=1.0):
    getter = getter or (lambda u: H.http_json(u, tries=2, timeout=90))
    out = []
    for cc, name in countries.items():
        start = 0
        while True:
            q = {"format": "json", "rows": 200, "os": start, "notice_type": "Contract Award", "project_ctry_name": name,
                 "srt": "submission_date", "order": "desc",
                 "fl": "id,project_ctry_name,project_name,bid_description,procurement_method_name,procurement_group,submission_date,noticedate,notice_text"}
            d = getter(API + "?" + urllib.parse.urlencode(q))
            ns = d.get("procnotices") or []
            keep = [n for n in ns if notice_day(n) >= since]
            out += keep
            if len(keep) < len(ns) or len(ns) < 200:
                break
            start += 200
            time.sleep(pause)
    return out


def countries_for_run(day=None, extra=12):
    """Core 13 markets every run, plus a rotating slice of the wider lead pool so coverage keeps growing without long runtimes."""
    day = day or dt.date.today()
    pool = [cc for cc in EXTRA_LEAD_COUNTRIES if cc not in COUNTRIES]
    if extra <= 0 or not pool:
        return dict(COUNTRIES)
    start = day.toordinal() % len(pool)
    picked = [pool[(start + i) % len(pool)] for i in range(min(extra, len(pool)))]
    return {**COUNTRIES, **{cc: EXTRA_LEAD_COUNTRIES[cc] for cc in picked}}


# ------------------------------------------------------------------ leads
def lead_for(award, bid):
    """A local firm that bid -> a lead row (or None)."""
    if bid["firm_cc"] not in LEAD_COUNTRIES or not bid["org"] or BIG.search(bid["firm"]):
        return None
    note = {"t": H.clip(award["title"], 160), "c": award["country"], "d": award["day"], "n": award["bidders"], "r": bid["role"],
            "m": award["method"], "u": award["url"], "k": 1 if award["method"] in CONSULTING else 0, "j": 1 if JV.search(bid["firm"]) else 0, "x": 0}
    email = bid.get("email", "")
    if email:  # the address the firm itself gave in its bid, printed in the notice next to its name
        note.update(x=1, h="notice", p=award["url"])
    lead_name = H.clip(JV.split(bid["firm"])[0].strip(" ,.;"), 90)
    return {"lead_id": bid["firm_id"], "name": nice_name(lead_name), "desk": "tender_esg", "country_code": bid["firm_cc"],
            "category": "consulting" if note["k"] else "engineer", "source": "wb_award", "source_url": award["url"],
            "email": email, "note": json.dumps(note, separators=(",", ":"))}


EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
GENERIC_BOX = re.compile(r"^(info|contact|office|admin|enquir\w*|inquir\w*|hello|mail|consult\w*|business|bd|tenders?|bids?|procurement|projects?|sales|general|reception)@")
NAME_NOISE = {"limited", "company", "consult", "consults", "consultants", "consultancy", "consulting", "services", "engineers", "engineering",
              "international", "group", "africa", "associates", "partners", "kenya", "uganda", "tanzania", "zambia", "malawi", "rwanda",
              "ethiopia", "south", "holdings", "solutions", "enterprises", "construction", "contractors", "technologies", "systems"}
SKIP_DOMAINS = re.compile(r"linkedin|facebook|twitter|x\.com|instagram|youtube|wikipedia|worldbank|bizapedia|opencorporates|dnb\.com|kompass|"
                          r"zoominfo|yellow|businesslist|cybo|ungm|devex|developmentaid|tender|\.gov|gov\.|glassdoor|crunchbase|bloomberg|"
                          r"google|bing|duckduckgo|yelp|indeed|africa-business|kenyaplex|zambiayp|ugandayp|tanzaniayp", re.I)


# Bidders' own addresses as printed in award notices. The notice text often runs fields together
# ("...@gmail.comTel", "...@firm.itwww.firm.it", "Nairobiwinston@..."), so each address is trimmed back to a real one.
RAW_EMAIL = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+")
TLDS = set("com net org info biz pro edu int co io africa ke ug tz rw et zm zw mw mz za bw na ls sz bi mg so ss cd cg cm ci sn gh ng ma eg tn dz "
           "fr it uk de be nl pt es ch at ie lu se dk no fi pl gr tr us ca au nz cn in pk ae sa qa il jp kr br ru".split())
FREE_MAIL = ("gmail.com", "yahoo.com", "yahoo.fr", "yahoo.co.uk", "hotmail.com", "hotmail.fr", "outlook.com", "outlook.fr", "live.com",
             "icloud.com", "ymail.com", "aol.com")
OFFICIAL = re.compile(r"worldbank|ifc\.org|\.go\.|\.gov|\.gouv|^gov\.|un\.org|undp|unops|unicef", re.I)
GLUED_PREFIX = re.compile(r"^(?:E-?mail|Mail|Email:|Nairobi|Mombasa|Kisumu|Nakuru|Eldoret|Kampala|Entebbe|Kigali|Dar|Salaam|Dodoma|Arusha|Mwanza|"
                          r"Lusaka|Ndola|Kitwe|Lilongwe|Blantyre|Mzuzu|Maputo|Beira|Maseru|Addis|Ababa|Bujumbura|Antananarivo|Harare|Bulawayo|"
                          r"Gaborone|Windhoek|Mbabane|Juba|Mogadishu|Hargeisa|Kenya|Uganda|Tanzania|Rwanda|Zambia|Malawi|Mozambique|Lesotho|"
                          r"Burundi|Ethiopia|Madagascar|Botswana|Namibia|Eswatini|Somalia|Zimbabwe)(?=[a-z])")


def tidy_email(raw):
    """One address as printed -> a clean address, or ''."""
    e = GLUED_PREFIX.sub("", raw.strip(".-"))
    e = re.sub(r"^[+\d\s\-()]{6,}", "", e).lower()  # a phone number run into the address
    e = re.split(r"www\.|https?:", e)[0].strip(".-")
    local, _, dom = e.partition("@")
    if not local or not dom:
        return ""
    for f in FREE_MAIL:
        if dom.startswith(f):
            dom = f
            break
    else:
        labels = [x for x in dom.split(".") if x]
        if len(labels) < 2:
            return ""
        last = labels[-1]
        if last not in TLDS:  # "commap" -> "com", "kegeodevkenya" -> "ke"
            cut = next((last[:k] for k in range(min(len(last), 6), 1, -1) if last[:k] in TLDS), "")
            if not cut:
                return ""
            labels[-1] = cut
        dom = ".".join(labels)
    e = f"{local}@{dom}"
    if not EMAIL.fullmatch(e) or OFFICIAL.search(dom) or len(e) > 80:
        return ""
    return e


def notice_email(block):
    """The first usable address in one firm's own block of a notice (its address lines), or ''."""
    for raw in RAW_EMAIL.findall(block or ""):
        e = tidy_email(raw)
        if e:
            return e
    return ""


def name_tokens(name):
    return [w for w in re.findall(r"[a-z]{4,}", name.lower()) if w not in NAME_NOISE]


def domain_of(u):
    return urllib.parse.urlparse(u if "//" in u else "https://" + u).netloc.lower().removeprefix("www.")


def site_matches(name, domain):
    toks = name_tokens(name)
    flat = domain.replace("-", "")
    return bool(toks) and any(t[:5] in flat for t in toks)


def own_emails(text, domain):
    """Emails printed on the firm's own pages: same domain first (generic boxes first), then a free-mail box the firm prints."""
    t = html.unescape(text).replace("[at]", "@").replace("(at)", "@").replace(" at ", "@") if text else ""
    found = []
    for e in EMAIL.findall(t):
        e = e.lower().strip(".")
        if re.search(r"\.(png|jpe?g|gif|webp|svg|css|js)$", e) or any(x in e for x in ("example", "sentry", "wixpress", "domain.com")):
            continue
        if e not in found:
            found.append(e)
    base = domain.split(".", 1)[-1] if domain.count(".") >= 2 else domain
    own = sorted([e for e in found if e.split("@")[1].endswith(domain) or e.split("@")[1].endswith(base)], key=lambda e: (not GENERIC_BOX.search(e), len(e)))
    free = [e for e in found if re.search(r"@(gmail|yahoo|outlook|hotmail)\.", e)]
    return own or free


def visible_text(page):
    """What a reader sees: no scripts, styles or drop-down lists (a contact form's country list names every country)."""
    t = re.sub(r"(?is)<(script|style|select|noscript|svg)\b.*?</\1>", " ", page or "")
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t)))


def verify_site(name, cc, site, getter):
    """Fetch the homepage and up to two contact/about pages; return (email, page) or ('', '')."""
    dom = domain_of(site)
    if not site_matches(name, dom) or SKIP_DOMAINS.search(dom):
        return "", ""
    root = "https://" + urllib.parse.urlparse(site if "//" in site else "https://" + site).netloc + "/"
    try:
        home = getter(root)
    except Exception:
        return "", ""
    country_ok = dom.endswith(CCTLD.get(cc, "#")) or LEAD_COUNTRIES.get(cc, "#").lower() in visible_text(home).lower()
    if not country_ok:
        return "", ""
    pages = [(root, home)]
    for href in re.findall(r'href="([^"]*(?:contact|about)[^"]*)"', home, re.I):
        p = urllib.parse.urljoin(root, href)
        if domain_of(p) == dom and urllib.parse.urlparse(p).path.strip("/").count("/") <= 1 and p not in [x[0] for x in pages]:
            try:
                pages.append((p, getter(p)))
            except Exception:
                pass
        if len(pages) >= 3:
            break
    for p, body in pages:
        es = own_emails(body, dom)
        if es:
            return es[0], p
    return "", ""


def http_text(u, timeout=8):
    req = urllib.request.Request(u, headers={"User-Agent": BROWSER_UA, "Accept-Language": "en"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(600_000).decode("utf8", "replace")


def search_urls(query, getter=http_text):
    try:
        b = getter("https://html.duckduckgo.com/html/?" + urllib.parse.urlencode({"q": query}))
        urls = [urllib.parse.unquote(m) for m in re.findall(r'uddg=([^&"]+)', b)]
        if urls:
            return urls
    except Exception:
        pass
    try:
        b = getter("https://www.bing.com/search?" + urllib.parse.urlencode({"q": query, "setlang": "en"}))
    except Exception:
        return []
    out = []
    for h in re.findall(r'<h2[^>]*><a[^>]+href="(https?://[^"]+)"', b):
        h = html.unescape(h)
        m = re.search(r"[?&]u=a1([^&]+)", h)
        if m:
            try:
                h = base64.urlsafe_b64decode(m.group(1) + "=" * (-len(m.group(1)) % 4)).decode()
            except Exception:
                continue
        out.append(h)
    return out


def osm_lookup(name, cc, poster=None):
    """An OpenStreetMap listing with this exact name (with or without Ltd/Limited) in this country, via Nominatim
    (about 0.5 s a query; the usage policy asks for at most 1 a second and a real User-Agent)."""
    global _NOM_LAST
    base = re.sub(r"\s+(ltd|limited|pty ltd|\(pty\) ltd|plc|llc)\.?$", "", name, flags=re.I).strip()
    want = {name.lower(), base.lower()}
    real_nominatim = poster is None
    poster = poster or (lambda q: H.http_json("https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
        {"q": q, "countrycodes": cc.lower(), "format": "jsonv2", "extratags": 1, "limit": 5}),
        headers={"User-Agent": "Bidfold award-radar (simalidudu@gmail.com)"}, tries=1, timeout=12))
    try:
        if real_nominatim:
            with _NOM_LOCK:
                wait = 1.05 - (time.monotonic() - _NOM_LAST)
                if wait > 0:
                    time.sleep(wait)
                _NOM_LAST = time.monotonic()
        res = poster(base or name)
    except Exception:
        return "", "", ""
    for el in res or []:
        nm = str(el.get("name") or "").strip().lower()
        if nm not in want and re.sub(r"\s+(ltd|limited|plc)\.?$", "", nm) not in want:
            continue
        t = el.get("extratags") or {}
        em = str(t.get("email") or t.get("contact:email") or "").split(";")[0].strip().lower().replace("mailto:", "")
        web = t.get("website") or t.get("contact:website") or ""
        if EMAIL.fullmatch(em or "-"):
            return em, web, f"https://www.openstreetmap.org/{el.get('osm_type', 'node')}/{el.get('osm_id', '')}"
        if web:
            return "", web, ""
    return "", "", ""


LEGAL_WORDS = {"ltd", "limited", "plc", "co", "company", "the", "and", "sarl", "lda", "sa", "pty", "llc", "inc", "s", "a", "k", "t", "u", "z"}
SLD = {"KE": ["co.ke"], "UG": ["co.ug"], "TZ": ["co.tz"], "RW": ["rw", "co.rw"], "ET": ["com.et"], "ZM": ["co.zm"], "ZW": ["co.zw"],
       "MW": ["mw", "co.mw"], "MZ": ["co.mz"], "ZA": ["co.za"], "BW": ["co.bw"], "NA": ["com.na"], "LS": ["co.ls"], "SZ": ["co.sz"],
       "BI": ["bi"], "MG": ["mg"], "SO": ["so"], "SS": ["ss"]}


def name_words(name):
    return [w for w in re.findall(r"[a-z0-9]+", JV.split(name)[0].lower()) if w not in LEGAL_WORDS]


def guess_domains(name, cc):
    """The firm's name as a web address: national domain first, then .com. Single short words are too ambiguous to try."""
    w = name_words(name)
    if not w or (len(w) == 1 and len(w[0]) < 7):
        return []
    slugs = []
    for s in ("".join(w), "".join(w[:2]), "-".join(w[:2])):
        if 5 <= len(s) <= 30 and s not in slugs:
            slugs.append(s)
    return [f"{s}.{t}" for s in slugs for t in SLD.get(cc, []) + ["com"]][:6]


def guess_site(name, cc, getter=http_text, resolve=None):
    """Try the guessed addresses. A site counts only if its homepage prints the firm's name (first words, in order)
    and its country (or is on the national domain); then the email must be printed on its own pages."""
    resolve = resolve or (lambda d: socket.getaddrinfo(d, 443))
    w = name_words(name)
    phrase = " ".join(w[:3])
    cache = {}

    def get(u):
        if u not in cache:
            cache[u] = getter(u)
        return cache[u]
    for d in guess_domains(name, cc):
        try:
            resolve(d)
        except Exception:
            continue
        try:
            home = get(f"https://{d}/")
        except Exception:
            continue
        flat = re.sub(r"[^a-z0-9]+", " ", visible_text(home).lower())
        if f" {phrase} " not in f" {flat} ":
            continue
        em, page = verify_site(name, cc, f"https://{d}/", get)
        if em:
            return em, f"https://{d}", page
    return "", "", ""


def find_contact(name, cc, getter=http_text, poster=None, searcher=None, guesser=None):
    tried_guess = False
    if poster is None and guesser is None:
        tried_guess = True
        try:
            em, site, page = guess_site(name, cc, getter)
            if em:
                return {"email": em, "website": site, "how": "guess", "page": page}
        except Exception:
            pass
    em, web, src = osm_lookup(name, cc, poster)
    if em:
        return {"email": em, "website": web, "how": "osm", "page": src}
    if web:
        em, page = verify_site(name, cc, web, getter)
        if em:
            return {"email": em, "website": web, "how": "osm-site", "page": page}
    if not tried_guess:
        try:
            em, site, page = (guesser or guess_site)(name, cc, getter)
        except Exception:
            em = ""
        if em:
            return {"email": em, "website": site, "how": "guess", "page": page}
    for u in (searcher or search_urls)(f'"{name}" {LEAD_COUNTRIES.get(cc, "")}')[:4]:
        if not u.startswith("http") or SKIP_DOMAINS.search(domain_of(u)):
            continue
        if not site_matches(name, domain_of(u)):
            continue
        em, page = verify_site(name, cc, u, getter)
        return {"email": em, "website": "https://" + domain_of(u) if em else "", "how": "site" if em else "", "page": page}
    return {"email": "", "website": web, "how": "", "page": ""}


# ------------------------------------------------------------------ D1
def lit(v):
    return "NULL" if v is None else H.sql_lit(v)


AWARD_COLS = ["notice_id", "cc", "country", "title", "project", "method", "grp", "day", "bidders", "winner", "winner_cc", "currency", "amount",
              "rejected", "admin_rejected", "foreign_win", "url"]
BID_COLS = ["notice_id", "firm_id", "firm", "firm_cc", "firm_country", "role", "reason", "currency", "amount", "org"]


def write(db, parsed, added):
    awards = [a for a, _ in parsed]
    bids = [dict(b, notice_id=a["notice_id"]) for a, bs in parsed for b in bs]
    n = 0
    for i in range(0, len(awards), 30):
        vals = ",".join("(" + ",".join(lit(r[c]) for c in AWARD_COLS) + "," + lit(added) + ")" for r in awards[i:i + 30])
        # a re-read corrects what an older parser got wrong (names, counts); `added` keeps the first sighting
        n += db.changes(db.q(f"INSERT INTO awards ({', '.join(AWARD_COLS)}, added) VALUES {vals} ON CONFLICT(notice_id) DO UPDATE SET "
                             "winner = excluded.winner, winner_cc = excluded.winner_cc, bidders = excluded.bidders, rejected = excluded.rejected, "
                             "admin_rejected = excluded.admin_rejected, foreign_win = excluded.foreign_win, currency = excluded.currency, amount = excluded.amount "
                             "WHERE awards.winner IS NOT excluded.winner OR awards.bidders IS NOT excluded.bidders OR awards.rejected IS NOT excluded.rejected;"))
    for i in range(0, len(bids), 60):
        vals = ",".join("(" + ",".join(lit(r[c]) for c in BID_COLS) + ")" for r in bids[i:i + 60])
        db.q(f"INSERT INTO award_bids ({', '.join(BID_COLS)}) VALUES {vals} ON CONFLICT(notice_id, firm_id) DO UPDATE SET "
             "firm = excluded.firm, firm_cc = excluded.firm_cc, firm_country = excluded.firm_country, role = excluded.role, reason = excluded.reason, "
             "currency = excluded.currency, amount = excluded.amount, org = excluded.org WHERE award_bids.firm IS NOT excluded.firm OR award_bids.role IS NOT excluded.role;")
    leads = {}
    for a, bs in sorted(parsed, key=lambda x: x[0]["day"]):  # newest bid last, so it wins
        for b in bs:
            row = lead_for(a, b)
            if row:
                old = leads.get(row["lead_id"])
                if old and old["email"] and not row["email"]:  # keep an address an older notice printed
                    note = json.loads(row["note"])
                    note.update({k: v for k, v in json.loads(old["note"]).items() if k in ("x", "h", "p")})
                    row.update(email=old["email"], note=json.dumps(note, separators=(",", ":")))
                leads[row["lead_id"]] = row
    cols = ["lead_id", "name", "desk", "country_code", "category", "source", "source_url", "email", "note"]
    rows = list(leads.values())
    newer = "COALESCE(json_extract(leads.note, '$.d'), '') < json_extract(excluded.note, '$.d')"
    fill = "(leads.email = '' AND excluded.email != '')"
    for i in range(0, len(rows), 40):
        vals = ",".join("(" + ",".join(lit(r[c]) for c in cols) + "," + lit("new" if r["email"] else "no_email") + "," + lit(added) + "," + lit(added) + ")"
                        for r in rows[i:i + 40])
        # A newer bid refreshes the story the email tells; an address from a notice fills an empty one (and only then
        # moves the lead from no_email to new). Contacted, skipped or stopped leads keep their status.
        db.q(f"INSERT INTO leads ({', '.join(cols)}, status, created_at, updated_at) VALUES {vals} "
             f"ON CONFLICT(lead_id) DO UPDATE SET "
             f"note = CASE WHEN {newer} THEN json_set(excluded.note, '$.x', MAX(COALESCE(json_extract(leads.note, '$.x'), 0), COALESCE(json_extract(excluded.note, '$.x'), 0)), "
             f"'$.h', COALESCE(NULLIF(json_extract(leads.note, '$.h'), ''), json_extract(excluded.note, '$.h'), ''), "
             f"'$.p', COALESCE(NULLIF(json_extract(leads.note, '$.p'), ''), json_extract(excluded.note, '$.p'), '')) "
             f"WHEN {fill} THEN json_set(leads.note, '$.x', 1, '$.h', 'notice', '$.p', excluded.source_url) ELSE leads.note END, "
             f"source_url = CASE WHEN {newer} THEN excluded.source_url ELSE leads.source_url END, "
             f"email = CASE WHEN {fill} THEN excluded.email ELSE leads.email END, "
             f"status = CASE WHEN {fill} AND leads.status = 'no_email' THEN 'new' ELSE leads.status END, "
             f"name = CASE WHEN leads.status IN ('new', 'no_email') THEN excluded.name ELSE leads.name END, "
             f"updated_at = excluded.updated_at "
             f"WHERE leads.source = 'wb_award' AND json_valid(leads.note) AND ({newer} OR {fill} OR (leads.name != excluded.name AND leads.status IN ('new', 'no_email')));")
    return n, len(bids), len(rows)


def stats(db):
    """The headline numbers the pages and first touches quote (last 365 days, local firms only)."""
    since = (dt.date.today() - dt.timedelta(days=365)).isoformat()
    ccs = ",".join(H.sql_lit(c) for c in LEAD_COUNTRIES)
    r = db.q(f"SELECT COUNT(DISTINCT b.firm_id) AS firms, COUNT(DISTINCT CASE WHEN w.firm_id IS NULL THEN b.firm_id END) AS no_win "
             f"FROM award_bids b JOIN awards a ON a.notice_id = b.notice_id "
             f"LEFT JOIN (SELECT DISTINCT b2.firm_id FROM award_bids b2 JOIN awards a2 ON a2.notice_id = b2.notice_id WHERE b2.role = 'won' AND a2.day >= '{since}') w ON w.firm_id = b.firm_id "
             f"WHERE a.day >= '{since}' AND b.org = 1 AND b.firm_cc IN ({ccs})")[0]["results"][0]
    s = db.q(f"SELECT COUNT(*) AS notices, SUM(rejected) AS rejected, SUM(admin_rejected) AS admin, SUM(foreign_win) AS foreign_wins, "
             f"ROUND(AVG(CASE WHEN bidders > 1 THEN bidders END), 1) AS avg_bidders FROM awards WHERE day >= '{since}' AND cc IN ({ccs})")[0]["results"][0]
    t = db.q(f"SELECT COUNT(*) AS n FROM award_bids b JOIN awards a ON a.notice_id = b.notice_id WHERE a.day >= '{since}' AND a.cc IN ({ccs}) "
             f"AND b.role = 'rejected' AND (lower(b.reason) LIKE '%technical%' OR lower(b.reason) LIKE '%minimum score%' OR lower(b.reason) LIKE '%qualifying score%')")[0]["results"][0]
    by_cc = {x["cc"]: int(x["n"]) for x in db.q(f"SELECT cc, COUNT(*) AS n FROM awards WHERE day >= '{since}' AND cc IN ({ccs}) GROUP BY cc")[0]["results"]}
    rej = int(s.get("rejected") or 0)
    out = {"day": dt.date.today().isoformat(), "since": since, "firms": int(r.get("firms") or 0), "no_win": int(r.get("no_win") or 0),
           "notices": int(s.get("notices") or 0), "rejected": rej, "admin_pct": round(100 * int(s.get("admin") or 0) / rej) if rej else 0,
           "tech_pct": round(100 * int(t.get("n") or 0) / rej) if rej else 0, "foreign_wins": int(s.get("foreign_wins") or 0),
           "avg_bidders": s.get("avg_bidders") or 0, "countries": len(LEAD_COUNTRIES), "by_cc": by_cc}
    db.q("INSERT INTO settings (k, v, updated_at) VALUES ('award_stats', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at",
         [json.dumps(out), dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")])
    return out


def discover_contact(name, cc):
    """Fast published-site contact lookup for bulk discovery (skips 1 req/s Nominatim, which had 0% hit rate on WB bidders)."""
    return find_contact(name, cc, poster=lambda _q: [])


def discover(db, limit, finder=discover_contact, now=None, budget=420, workers=10):
    """Look up published contacts for up to `limit` award leads not tried yet (consultancies and newest bids first)."""
    rows = db.q("SELECT lead_id, name, country_code, note FROM leads WHERE source = 'wb_award' AND status = 'no_email' AND json_valid(note) "
                "AND COALESCE(json_extract(note, '$.x'), 0) = 0 ORDER BY json_extract(note, '$.k') DESC, json_extract(note, '$.d') DESC LIMIT ?", [limit])[0]["results"]
    now = now or dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    found = 0
    start = time.monotonic()
    tried = 0

    def save(r, c):
        nonlocal tried, found
        tried += 1
        email = c.get("email", "") if EMAIL.fullmatch(c.get("email", "") or "-") else ""
        found += bool(email)
        db.q("UPDATE leads SET email = ?, website = CASE WHEN ? != '' THEN ? ELSE website END, status = ?, "
             "note = json_set(note, '$.x', 1, '$.h', ?, '$.p', ?), updated_at = ? WHERE lead_id = ?",
             [email, c.get("website", ""), c.get("website", ""), "new" if email else "no_email", c.get("how", ""), H.clip(c.get("page", ""), 200), now, r["lead_id"]])

    def lookup_one(r):
        if time.monotonic() - start > budget:
            return None
        try:
            return r, finder(r["name"], r["country_code"])
        except Exception:
            return r, {"email": "", "website": "", "how": "", "page": ""}

    if len(rows) <= 1 or workers <= 1:
        for r in rows:
            item = lookup_one(r)
            if item is None:
                break
            save(*item)
        return tried, found

    pool = concurrent.futures.ThreadPoolExecutor(max_workers=workers)
    try:
        futs = [pool.submit(lookup_one, r) for r in rows]
        for f in concurrent.futures.as_completed(futs, timeout=budget + 10):
            item = f.result()
            if item is not None:
                save(*item)
            if time.monotonic() - start > budget:
                break
    except concurrent.futures.TimeoutError:
        pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return tried, found


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--since-days", type=int, default=4)
    ap.add_argument("--lookups", type=int, default=15, help="contact lookups per run (each is 1 to 4 small requests)")
    ap.add_argument("--extra-countries", type=int, default=12, help="rotating slice of the wider lead pool fetched on top of the core 13 markets")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    since = (dt.date.today() - dt.timedelta(days=a.since_days)).isoformat()
    notices = fetch_notices(since, countries=countries_for_run(dt.date.today(), extra=a.extra_countries))
    parsed = [parse_notice(n) for n in notices]
    print(f"awards: {len(notices)} notices since {since}, {sum(len(b) for _, b in parsed)} named bids", flush=True)
    if a.dry_run:
        return 0
    acc, tok = os.getenv("CLOUDFLARE_ACCOUNT_ID", ""), os.getenv("CLOUDFLARE_API_TOKEN", "")
    if not (acc and tok):
        print("CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN missing")
        return 2
    db = H.D1(acc, tok)
    added = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    new, nb, nl = write(db, parsed, added)
    print(f"awards: {new} new notices, {nb} bids written, {nl} firm leads upserted", flush=True)
    print("awards: stats", json.dumps(stats(db)), flush=True)
    if a.lookups > 0:
        tried, found = discover(db, a.lookups)
        print(f"awards: contact lookups {tried}, published email found {found}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
