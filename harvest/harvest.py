#!/usr/bin/env python3
"""Bidfold harvester: reads open public tender notices from every source in worker/src/sources.json,
maps them to one shape, and writes them to the D1 `notices` table. Runs once a day on GitHub Actions
(.github/workflows/harvest.yml) so the Worker never parses big feeds inside its 10 ms CPU budget.

Honest by construction: every row is a notice a public body published, with a link to the original.
Nothing is guessed. A source that fails is recorded as failed in `source_runs`; it never invents rows.

Standard library only (no pip install on the runner).

  python3 harvest/harvest.py --dry-run            # fetch everything, print counts, write nothing
  python3 harvest/harvest.py --only ted,ungm      # a subset
  CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... python3 harvest/harvest.py   # write to D1
"""
from __future__ import annotations

import argparse
import concurrent.futures
import csv
import datetime as dt
import html
import io
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "worker" / "src"
SOURCES = json.loads((SRC / "sources.json").read_text(encoding="utf-8"))
COUNTRIES = json.loads((SRC / "countries.json").read_text(encoding="utf-8"))
D1_DB = os.getenv("DESKOS_D1_ID", "7a5aa3d0-2dc3-43a3-bf51-aa030f187caf")
UA_BOT = "Bidfold/2.0 (+https://deskos.bidfold.workers.dev/sources)"
UA_WEB = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
TIMEOUT = 60
SLOW_BUDGET = 150  # seconds a slow national portal may take before we keep what arrived
WORKERS = 4  # sources fetched at the same time (each source still pages one request at a time)
# Most rows any one source may add in a run. TED publishes ~1,100 service and works notices a day;
# everything else is far below its cap. The caps keep D1 writes inside Bidfold's quota share.
CAPS = {"ted": 1400, "uk_cf": 400, "co_secop": 300, "ungm": 300, "undp": 600, "nz_gets": 500}
DEFAULT_CAP = 500

# ---------------------------------------------------------------- countries
BY_CC = {c["cc"]: c for c in COUNTRIES}
BY_ISO3 = {c["iso3"]: c for c in COUNTRIES}


def _norm(s: str) -> str:
    """Lower-case ASCII words; drops brackets, punctuation and only the filler words 'the', 'of', 'and'."""
    s = unicodedata.normalize("NFKD", html.unescape(str(s or ""))).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[^a-z ]+", " ", s)
    s = re.sub(r"\b(the|of|and)\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


# Official and agency spellings (UN, World Bank, EBRD) that differ from Bidfold's short names.
ALIASES = {
    "viet nam": "VN", "lao": "LA", "laos": "LA", "lao pdr": "LA", "lao people s democratic republic": "LA",
    "moldova": "MD", "republic moldova": "MD", "tanzania": "TZ", "united republic tanzania": "TZ",
    "congo": "CG", "congo rep": "CG", "republic congo": "CG", "congo brazzaville": "CG",
    "congo dem rep": "CD", "democratic republic congo": "CD", "congo democratic republic": "CD", "dr congo": "CD", "drc": "CD", "congo kinshasa": "CD",
    "syria": "SY", "syrian arab republic": "SY", "palestine": "PS", "state palestine": "PS", "west bank gaza": "PS", "palestinian territories": "PS",
    "occupied palestinian territory": "PS", "turkey": "TR", "turkiye": "TR", "russia": "RU", "russian federation": "RU",
    "korea": "KR", "korea rep": "KR", "republic korea": "KR", "korea republic": "KR", "south korea": "KR",
    "korea dem people s rep": "KP", "democratic people s republic korea": "KP", "north korea": "KP",
    "ivory coast": "CI", "cote d ivoire": "CI", "cote divoire": "CI", "kyrgyz republic": "KG", "kyrgyzstan": "KG",
    "slovak republic": "SK", "slovakia": "SK", "micronesia": "FM", "micronesia fed sts": "FM",
    "united kingdom great britain northern ireland": "GB", "uk": "GB", "great britain": "GB", "england": "GB", "scotland": "GB", "wales": "GB",
    "northern ireland": "GB", "united states america": "US", "usa": "US", "czech republic": "CZ", "czechia": "CZ", "swaziland": "SZ", "eswatini": "SZ",
    "macedonia": "MK", "north macedonia": "MK", "republic north macedonia": "MK", "gambia": "GM", "bahamas": "BS",
    "egypt": "EG", "egypt arab rep": "EG", "arab republic egypt": "EG", "yemen": "YE", "yemen rep": "YE", "iran": "IR", "iran islamic rep": "IR",
    "islamic republic iran": "IR", "cape verde": "CV", "cabo verde": "CV", "timor leste": "TL", "east timor": "TL", "burma": "MM", "myanmar": "MM",
    "brunei": "BN", "brunei darussalam": "BN", "sao tome principe": "ST", "kosovo": "XK", "hong kong": "HK", "hong kong sar china": "HK",
    "macao": "MO", "macau": "MO", "macao sar china": "MO", "venezuela": "VE", "venezuela rb": "VE", "bolivia": "BO",
    "uae": "AE", "saint lucia": "LC", "st lucia": "LC", "saint kitts nevis": "KN", "st kitts nevis": "KN",
    "saint vincent grenadines": "VC", "st vincent grenadines": "VC", "netherlands": "NL", "bosnia": "BA", "bosnia herzegovina": "BA",
    "trinidad": "TT", "antigua": "AG", "central african republic": "CF", "taiwan": "TW", "curacao": "CW", "somalia fed rep": "SO",
}


def _build_name_index():
    idx = {}
    for c in COUNTRIES:
        idx[_norm(c["name"])] = c["cc"]
    for k, v in ALIASES.items():
        idx[_norm(k)] = v
    idx.pop("", None)  # an empty name must never match a country
    return idx


NAME_INDEX = _build_name_index()
REGION_WORDS = [  # multi-country notices: map the region words to a Bidfold region, cc stays empty
    (r"middle east|north africa|mena\b|maghreb|gulf", "MENA"),
    (r"sub saharan|africa|sahel|great lakes|horn of", "AFRICA"),
    (r"latin america|caribbean|central america|south america|andean|oecs", "LATAM"),
    (r"south asia", "SOUTH_ASIA"),
    (r"east asia|pacific|asean|southeast asia|south east asia|mekong", "EAST_ASIA_PACIFIC"),
    (r"europe|central asia|balkan|caucasus|eastern partnership", "EUROPE"),
    (r"north america", "NORTH_AMERICA"),
]


def resolve_country(name: str = "", cc: str = "", iso3: str = ""):
    """(cc, country name, region). Unknown single countries fall back to region words, then GLOBAL."""
    cc = (cc or "").upper().strip()
    if cc in BY_CC:
        c = BY_CC[cc]
        return c["cc"], c["name"], c["region"]
    iso3 = (iso3 or "").upper().strip()
    if iso3 in BY_ISO3:
        c = BY_ISO3[iso3]
        return c["cc"], c["name"], c["region"]
    n = _norm(name)
    if n in NAME_INDEX:
        c = BY_CC[NAME_INDEX[n]]
        return c["cc"], c["name"], c["region"]
    # "UNDP-MNE/MONTENEGRO", "Kenya - Nairobi", "Serbia: works": try each part
    for part in re.split(r"[/:,;\-–()]+", str(name or "")):
        p = _norm(part)
        if p and p in NAME_INDEX:
            c = BY_CC[NAME_INDEX[p]]
            return c["cc"], c["name"], c["region"]
    for pat, reg in REGION_WORDS:
        if n and re.search(pat, n):
            return "", clip(name, 80), reg
    return "", clip(name, 80), "GLOBAL"


# ---------------------------------------------------------------- helpers
def clip(s, n):
    s = re.sub(r"\s+", " ", html.unescape(str(s or ""))).strip()
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


def strip_tags(s):
    return clip(re.sub(r"<[^>]+>", " ", html.unescape(str(s or ""))), 4000)


def iso_day(s) -> str:
    """Any of the date shapes the sources use -> YYYY-MM-DD ('' when unknown)."""
    s = str(s or "").strip()
    if not s:
        return ""
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return m.group(0)[:10]
    m = re.match(r"(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ,]+(\d{2,4})", s)  # 08-Nov-2026, 10-Nov-26
    if m:
        y = int(m.group(3)); y = y + 2000 if y < 100 else y
        try:
            return dt.datetime.strptime(f"{m.group(1)} {m.group(2).title()} {y}", "%d %b %Y").date().isoformat()
        except ValueError:
            return ""
    m = re.match(r"(\d{2})/(\d{2})/(\d{4})", s)  # 30/10/2026 (EBRD, day first)
    if m:
        return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    m = re.search(r"(\d{1,2}) ([A-Za-z]+) (\d{4})", s)  # Monday, 31 December 2029 5:00 PM
    if m:
        for fmt in ("%d %B %Y", "%d %b %Y"):
            try:
                return dt.datetime.strptime(f"{m.group(1)} {m.group(2)} {m.group(3)}", fmt).date().isoformat()
            except ValueError:
                pass
    try:  # RFC 822 (RSS pubDate)
        from email.utils import parsedate_to_datetime
        return parsedate_to_datetime(s).date().isoformat()
    except Exception:
        return ""


def today() -> str:
    return dt.datetime.now(dt.timezone.utc).date().isoformat()


def http(url, *, data=None, headers=None, ua=UA_BOT, opener=None, timeout=TIMEOUT, tries=2):
    h = {"User-Agent": ua, "Accept": "*/*"}
    h.update(headers or {})
    if isinstance(data, (dict, list)):
        data = json.dumps(data).encode()
        h.setdefault("Content-Type", "application/json")
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers=h, method="POST" if data is not None else "GET")
            with (opener.open(req, timeout=timeout) if opener else urllib.request.urlopen(req, timeout=timeout)) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = e
            e.close()  # .code stays readable; avoids an unclosed-response warning at exit
            if e.code < 500 and e.code != 429:
                raise
        except Exception as e:  # timeouts, resets
            last = e
        time.sleep((20 if getattr(last, "code", 0) == 429 else 3) * (i + 1))
    raise last


def http_json(url, **kw):
    return json.loads(http(url, **kw))


def notice(source, ext_id, title, *, org="", country="", cc="", iso3="", kind="", method="", deadline="", published="", url="", contact="", value=""):
    rcc, rname, region = resolve_country(country, cc, iso3)
    return {
        "source": source, "ext_id": clip(ext_id, 80), "title": clip(title, 300) or "Untitled notice", "org": clip(org, 200),
        "country": rname or clip(country, 80), "cc": rcc, "region": region, "kind": clip(kind, 80), "method": clip(method, 80),
        "deadline": iso_day(deadline), "published": iso_day(published), "url": clip(url, 500), "contact": clip(contact, 200), "value": clip(value, 60),
    }


def money(amount, cur):
    try:
        a = float(amount)
    except (TypeError, ValueError):
        return ""
    if a <= 0:
        return ""
    return f"{cur or ''} {a:,.0f}".strip()


# ---------------------------------------------------------------- sources
def src_worldbank(since):
    fl = "id,notice_type,noticedate,submission_deadline_date,project_ctry_code,project_ctry_name,contact_ctry_name,project_name,bid_description,procurement_method_name,contact_organization"
    out = []
    for start in range(0, 3000, 500):
        d = http_json(f"https://search.worldbank.org/api/v2/procnotices?format=json&rows=500&os={start}&srt=noticedate&order=desc&fl={fl}")
        rows = d.get("procnotices") or []
        for n in rows:
            if not n.get("id") or re.search(r"contract award", n.get("notice_type") or "", re.I):
                continue
            out.append(notice("worldbank", n["id"], n.get("bid_description") or n.get("project_name"), org=n.get("contact_organization") or n.get("project_name"),
                              country=n.get("project_ctry_name") or n.get("contact_ctry_name"), cc=n.get("project_ctry_code") if len(str(n.get("project_ctry_code") or "")) == 2 else "",
                              kind=n.get("notice_type"), method=n.get("procurement_method_name"), deadline=n.get("submission_deadline_date"),
                              published=str(n.get("noticedate") or "").replace("-", " "),
                              url=f"https://projects.worldbank.org/en/projects-operations/procurement-detail/{urllib.parse.quote(str(n['id']))}"))
        if not rows or (out and out[-1]["published"] and out[-1]["published"] < since):
            break
    return out


UNGM_ROW = re.compile(r'<div role="row" tabindex="0" data-noticeid="(\d+)"')
UNGM_CELL = re.compile(r'<div role="cell" class="tableCell([^"]*)"(?: data-description="([^"]*)")?>(.*?)</div>', re.S)


def parse_ungm(page_html):
    out = []
    parts = UNGM_ROW.split(page_html)
    for i in range(1, len(parts) - 1, 2):
        nid, body = parts[i], parts[i + 1]
        body = re.sub(r"<script.*?</script>|<svg.*?</svg>|<input[^>]*>", "", body, flags=re.S)
        cells = [(c[0].strip(), c[1], strip_tags(c[2])) for c in UNGM_CELL.findall(body)]
        title = next((t for c, _, t in cells if c.startswith("resultTitle")), "")
        deadline = next((t for c, _, t in cells if "deadline" in c), "")
        agency = next((t for c, _, t in cells if c.startswith("resultAgency")), "")
        ref = next((t for c, d, t in cells if d == "Reference"), "")
        plain = [t for c, d, t in cells if not c and t]  # published, notice type, country (in that order)
        published = next((t for t in plain if re.match(r"\d{1,2}-[A-Za-z]{3}-\d{4}$", t)), "")
        rest = [t for t in plain if t != published]
        kind = rest[0] if rest else ""
        country = rest[-1] if len(rest) > 1 else ""
        deadline = re.sub(r"^Deadline\s*", "", deadline)
        out.append(notice("ungm", nid, title, org=agency, country=country, kind=kind, method=ref and f"Ref {ref}", deadline=deadline,
                          published=published, url=f"https://www.ungm.org/Public/Notice/{nid}"))
    return out


def src_ungm(since, max_pages=24):
    jar = CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    page = http("https://www.ungm.org/Public/Notice", ua=UA_WEB, opener=op).decode("utf-8", "replace")
    m = re.search(r'name="__RequestVerificationToken" type="hidden" value="([^"]+)"', page)
    if not m:
        raise RuntimeError("UNGM: no request token on the notice page")
    out = []
    for pi in range(max_pages):
        body = {"PageIndex": pi, "PageSize": 15, "Title": "", "Description": "", "Reference": "", "PublishedFrom": "", "PublishedTo": "",
                "DeadlineFrom": "", "DeadlineTo": "", "Countries": [], "Agencies": [], "UNSPSCs": [], "NoticeTypes": [], "SortField": "DatePublished",
                "SortAscending": False, "isPicker": False, "IsSustainable": False, "IsActive": True, "NoticeDisplayType": None,
                "NoticeSearchTotalLabelId": "noticeSearchTotal", "TypeOfCompetitions": []}
        rows = parse_ungm(http("https://www.ungm.org/Public/Notice/Search", data=body, ua=UA_WEB, opener=op,
                               headers={"RequestVerificationToken": m.group(1), "X-Requested-With": "XMLHttpRequest"}).decode("utf-8", "replace"))
        out += rows
        if not rows or all(r["published"] and r["published"] < since for r in rows[-3:]):
            break
        time.sleep(1.0)  # polite
    return out


def parse_undp(page_html):
    out = []
    for m in re.finditer(r'<a href="view_negotiation\.cfm\?nego_id=(\d+)"[^>]*class="vacanciesTableLink[^"]*"[^>]*>(.*?)</a>', page_html, re.S):
        nid, body = m.group(1), m.group(2)
        vals = {}
        for lab, val in re.findall(r'vacanciesTable__cell__label">\s*(.*?)\s*</div>\s*<span>(.*?)</span>', body, re.S):
            vals[strip_tags(lab).lower()] = val
        office = strip_tags(vals.get("undp office/country", ""))
        country = office.split("/", 1)[1] if "/" in office else office
        deadline = strip_tags(re.sub(r"<br\s*/?>", " ", vals.get("deadline", "")))
        out.append(notice("undp", nid, strip_tags(vals.get("title", "")), org=f"UNDP {office.split('/')[0].replace('UNDP-', '')}".strip() if office else "UNDP",
                          country=country.title(), kind=strip_tags(vals.get("process", "")), method=(lambda r: r and f"Ref {r}")(strip_tags(vals.get("ref no", ""))),
                          deadline=deadline, published=strip_tags(vals.get("posted", "")),
                          url=f"https://procurement-notices.undp.org/view_negotiation.cfm?nego_id={nid}"))
    return out


def src_undp(since):
    return parse_undp(http("https://procurement-notices.undp.org/", ua=UA_WEB, timeout=120).decode("utf-8", "replace"))


def parse_ebrd(page_html):
    out = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page_html, re.S):
        link = re.search(r'viewNotice\.html\?displayNoticeId=(\d+)', row)
        if not link:
            continue
        cells = [strip_tags(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        if len(cells) < 6 or cells[5].strip().lower() != "open":
            continue
        title, ntype, _ex, published, closing = cells[0], cells[1], cells[2], cells[3], cells[4]
        meta = next((c for c in cells if c.startswith("[") and c.endswith("]")), "")
        bits = [b.strip() for b in meta.strip("[]").split(",")]
        country = bits[2] if len(bits) > 2 else title.split(":", 1)[0]
        org = next((b for b in bits[3:] if re.search(r"ministry|municipal|company|enterprise|agency|authority|jsc|llc|ltd|republic|city|council|utility|corporation|bank", b, re.I)), "")
        out.append(notice("ebrd", link.group(1), title, org=org, country=country, kind=ntype, method=bits[1] if len(bits) > 1 and not bits[1].isdigit() else "",
                          deadline=closing if closing != "N/A" else "", published=published,
                          url=f"https://ecepp.ebrd.com/delta/viewNotice.html?displayNoticeId={link.group(1)}"))
    return out


def src_ebrd(since):
    return parse_ebrd(http("https://ecepp.ebrd.com/delta/noticeSearchResults.html", ua=UA_WEB, timeout=150).decode("utf-8", "replace"))


def src_ted(since):
    # Open notices only, and never more than 4 days back: TED alone holds ~20,000 open service and works
    # notices (~1,500 open per publication day), more than Bidfold's write share should take in one day.
    # A daily run looks back 2 days; the one-time backfill takes 4 (~3,500 rows).
    floor = (dt.date.fromisoformat(today()) - dt.timedelta(days=4)).isoformat()
    day = max(since, floor).replace("-", "")
    open_from = today().replace("-", "")
    fields = ["publication-number", "notice-title", "buyer-name", "buyer-country", "deadline-receipt-tender-date-lot", "notice-type",
              "contract-nature-main-proc", "publication-date", "estimated-value-proc", "estimated-value-cur-proc"]
    q = (f"notice-type IN (cn-standard, cn-social, cn-desg) AND publication-date>={day} AND contract-nature-main-proc IN (services, works) "
         f"AND deadline-receipt-tender-date-lot>={open_from}")
    out, token = [], None
    for _ in range(24):
        body = {"query": q, "fields": fields, "limit": 250, "paginationMode": "ITERATION"}
        if token:
            body["iterationNextToken"] = token
        d = http_json("https://api.ted.europa.eu/v3/notices/search", data=body)
        for n in d.get("notices") or []:
            pn = n.get("publication-number")
            t = n.get("notice-title") or {}
            title = (t.get("eng") or next(iter(t.values()), "")) if isinstance(t, dict) else str(t)
            b = n.get("buyer-name") or {}
            org = next(iter(b.values()), [""]) if isinstance(b, dict) else b
            org = org[0] if isinstance(org, list) and org else org
            bc = n.get("buyer-country") or []
            dl = n.get("deadline-receipt-tender-date-lot") or []
            dl = min([str(x)[:10] for x in dl]) if isinstance(dl, list) and dl else str(dl or "")[:10]
            title = re.sub(r"^[^–]+–\s*", "", title, count=1) if " – " in title else title  # drop the "Country – " prefix; country has its own column
            out.append(notice("ted", pn, title, org=org, iso3=bc[0] if isinstance(bc, list) and bc else str(bc),
                              kind=str(n.get("contract-nature-main-proc") or "").title(), method="EU contract notice",
                              deadline=dl, published=str(n.get("publication-date") or "")[:10],
                              url=f"https://ted.europa.eu/en/notice/-/detail/{pn}",
                              value=money(n.get("estimated-value-proc"), n.get("estimated-value-cur-proc"))))
        token = d.get("iterationNextToken")
        if not token or not d.get("notices"):
            break
    return out


def _ocds_notice(source, rel, url, cc):
    t = rel.get("tender") or {}
    tp = t.get("tenderPeriod") or {}
    v = t.get("value") or {}
    title = t.get("title") or ""
    if source == "za_etenders" and t.get("description"):
        title = f"{t['description']} ({title})" if title and title not in t["description"] else t["description"]
    return notice(source, rel.get("id") or rel.get("ocid"), title, org=(rel.get("buyer") or {}).get("name") or (t.get("procuringEntity") or {}).get("name"),
                  cc=cc, kind=(t.get("mainProcurementCategory") or "").title(), method=t.get("procurementMethodDetails") or t.get("procurementMethod") or "",
                  deadline=tp.get("endDate"), published=t.get("datePublished") or rel.get("date"), url=url, value=money(v.get("amount"), v.get("currency")))


def src_uk_fts(since):
    out, url = [], f"https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages?stages=tender&limit=100&updatedFrom={since}T00:00:00"
    for _ in range(15):
        d = http_json(url)
        for rel in d.get("releases") or []:
            if "tender" not in (rel.get("tag") or []) and "tenderUpdate" not in (rel.get("tag") or []):
                continue
            nid = str(rel.get("id") or "")
            out.append(_ocds_notice("uk_fts", {**rel, "id": rel.get("ocid") or nid}, f"https://www.find-tender.service.gov.uk/Notice/{nid}", "GB"))
        url = (d.get("links") or {}).get("next")
        if not url:
            break
    return out


def src_uk_cf(since):
    out, url = [], f"https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search?stages=tender&publishedFrom={since}&limit=100"
    for _ in range(10):
        d = http_json(url)
        for rel in d.get("releases") or []:
            guid = str(rel.get("ocid") or "").split("-", 2)[-1]
            out.append(_ocds_notice("uk_cf", {**rel, "id": rel.get("ocid")}, f"https://www.contractsfinder.service.gov.uk/Notice/{guid}", "GB"))
        url = (d.get("links") or {}).get("next")
        if not url:
            break
    return out


def src_za_etenders(since):
    # One day per request: the API answers 500 on long ranges.
    out = []
    d0, d1 = dt.date.fromisoformat(since), dt.date.fromisoformat(today())
    days = [d1 - dt.timedelta(days=i) for i in range((d1 - d0).days + 1)]  # newest first: a cut-off run keeps the freshest
    bad = []
    t0 = time.time()
    for day in days:
        if time.time() - t0 > SLOW_BUDGET:  # slow from some networks: keep what arrived in time
            break
        nxt = day + dt.timedelta(days=1)
        for page in range(1, 10):
            try:
                d = http_json(f"https://ocds-api.etenders.gov.za/api/OCDSReleases?PageNumber={page}&PageSize=100&dateFrom={day.isoformat()}&dateTo={nxt.isoformat()}", tries=1, timeout=40)
            except Exception as e:  # some days answer 500 or time out; skip that day, keep the rest
                bad.append(f"{day.isoformat()}:{getattr(e, 'code', type(e).__name__)}")
                break
            rels = d.get("releases") or []
            for rel in rels:
                st = ((rel.get("tender") or {}).get("status") or "").lower()
                if st in ("cancelled", "complete", "unsuccessful", "withdrawn"):
                    continue
                tid = (rel.get("tender") or {}).get("id") or rel.get("ocid")
                out.append(_ocds_notice("za_etenders", {**rel, "id": rel.get("ocid")}, f"https://www.etenders.gov.za/Home/opportunities?id={urllib.parse.quote(str(tid))}", "ZA"))
            if len(rels) < 100:
                break
    if bad and not out:
        raise RuntimeError("eTenders API failed for " + ", ".join(bad[:5]))
    return out


def ppip_cost(n):
    """Kenya PPIP publishes what it costs to bid: the bid security, the tender fee and whether the tender is reserved
    under AGPO (youth, women, persons with disabilities). Kept in `value` (60 chars) as the desk's "cost to bid" line."""
    parts = []
    try:
        sec = float(n.get("bid_security_value") or 0)
    except (TypeError, ValueError):
        sec = 0
    try:
        pct = float(n.get("bid_security_percent") or 0)
    except (TypeError, ValueError):
        pct = 0
    if sec > 0:
        parts.append(f"Security KES {sec:,.0f}")
    elif pct > 0:
        parts.append(f"Security {pct:g}%")
    else:
        parts.append("No bid security")
    try:
        fee = float(n.get("tender_fee") or 0)
    except (TypeError, ValueError):
        fee = 0
    parts.append(f"fee KES {fee:,.0f}" if fee > 0 else "no fee")
    if str(n.get("is_agpo") or "0") in ("1", "True", "true") or n.get("is_agpo") is True:
        parts.append("AGPO reserved")
    return clip(" · ".join(parts), 60)


def src_ke_ppip(since):
    out = []
    cats = {1: "Goods", 2: "Works", 3: "Services", 4: "Consultancy"}
    t0 = time.time()
    for page in range(1, 12):
        if page > 1:
            if time.time() - t0 > SLOW_BUDGET:
                break
            time.sleep(2.0)  # the portal rate-limits quick paging
        try:
            d = http_json(f"https://tenders.go.ke/api/active-tenders?page={page}&perpage=100", tries=2, timeout=40)
        except urllib.error.HTTPError as e:
            if e.code == 429 and out:  # rate-limited part way: keep the pages already read
                break
            raise
        for n in d.get("data") or []:
            pe = (n.get("pe") or {}).get("name") or ((n.get("created_by") or {}).get("pe") or {}).get("name") or ""
            # Only public tender fields are kept. The API also returns officers' personal details; Bidfold never stores them.
            out.append(notice("ke_ppip", n.get("id"), n.get("title"), org=pe, cc="KE", kind=cats.get(n.get("procurement_category_id"), ""),
                              method=n.get("tender_ref") and f"Ref {n['tender_ref']}", deadline=n.get("close_at"), published=n.get("published_at"),
                              url=f"https://tenders.go.ke/tenders/{n.get('id')}", value=ppip_cost(n)))
        if not d.get("next_page_url"):
            break
    return out  # every active tender (the list is unordered); repeats are ignored by the insert


def src_canadabuys(since):
    raw = http("https://canadabuys.canada.ca/opendata/pub/newTenderNotice-nouvelAvisAppelOffres.csv").decode("utf-8-sig", "replace")
    out = []
    for r in csv.DictReader(io.StringIO(raw)):
        ref = r.get("referenceNumber-numeroReference") or ""
        if not ref or (r.get("tenderStatus-appelOffresStatut-eng") or "Open").lower() not in ("open", ""):
            continue
        out.append(notice("canadabuys", ref, r.get("title-titre-eng") or r.get("title-titre-fra"), org=r.get("contractingEntityName-nomEntitContractante-eng"),
                          cc="CA", kind=r.get("noticeType-avisType-eng"), method=r.get("procurementMethod-methodeApprovisionnement-eng"),
                          deadline=r.get("tenderClosingDate-appelOffresDateCloture"), published=r.get("publicationDate-datePublication"),
                          url=f"https://canadabuys.canada.ca/en/tender-opportunities/tender-notice/{urllib.parse.quote(ref)}"))
    return out


def src_sam(since):
    key = os.getenv("SAM_API_KEY", "").strip()
    if not key:
        raise KeyMissing("SAM_API_KEY")
    f = dt.date.fromisoformat(since).strftime("%m/%d/%Y")
    t = dt.date.fromisoformat(today()).strftime("%m/%d/%Y")
    d = http_json(f"https://api.sam.gov/opportunities/v2/search?api_key={urllib.parse.quote(key)}&postedFrom={f}&postedTo={t}&limit=1000&ptype=o,k,p")
    out = []
    for n in d.get("opportunitiesData") or []:
        out.append(notice("sam", n.get("noticeId"), n.get("title"), org=n.get("fullParentPathName") or n.get("department"), cc="US",
                          kind=n.get("type"), method=n.get("solicitationNumber") and f"Sol. {n['solicitationNumber']}",
                          deadline=n.get("responseDeadLine"), published=n.get("postedDate"), url=n.get("uiLink") or f"https://sam.gov/opp/{n.get('noticeId')}/view"))
    return out


def _rss_items(xml):
    for it in re.findall(r"<item>(.*?)</item>", xml, re.S):
        g = lambda tag: (re.search(rf"<{tag}>(.*?)</{tag}>", it, re.S) or [None, ""])[1]
        yield {k: html.unescape(re.sub(r"^<!\[CDATA\[|\]\]>$", "", g(k).strip())) for k in ("title", "link", "description", "pubDate", "guid")}


def parse_austender_list(page):
    out = []
    for card in re.split(r'(?=<p class="lead")', page or "")[1:]:
        link_m = re.search(r'href="(/(?:Atm|Advert)/Show/[^"]+)"[^>]*>(.*?)</a>', card, re.S | re.I)
        if not link_m:
            continue
        url = "https://www.tenders.gov.au" + html.unescape(link_m.group(1)).strip()
        ref = strip_tags(link_m.group(2))
        title = strip_tags((re.search(r'<p class="lead"[^>]*>(.*?)</p>', card, re.S | re.I) or [None, ""])[1])
        field = lambda lab: strip_tags((re.search(rf"<span>\s*{lab}\s*</span>\s*<div[^>]*>(.*?)</div>", card, re.S | re.I) or [None, ""])[1])
        close_raw = re.sub(r"\(.*?\)", " ", field(r"Close Date\s*(?:&amp;|&)\s*Time:"))
        org = field("Agency:") or "Australian Government"
        kind = field("Category:") or "Approach to market"
        out.append(notice("austender", url, title or ref, org=org, cc="AU", kind=kind,
                          method=ref and f"Ref {ref}", deadline=close_raw, url=url))
    return out


def src_austender(since):
    by_url = {}
    try:
        for it in _rss_items(http("https://www.tenders.gov.au/public_data/rss/rss.xml", ua=UA_WEB).decode("utf-8", "replace")):
            m = re.match(r"([A-Z0-9][\w./-]*):\s*(.*)", it["title"])
            ref, title = (m.group(1), m.group(2)) if m else ("", it["title"])
            u = it["link"] or it["guid"]
            by_url[u] = notice("austender", it["guid"] or u, title, org="Australian Government", cc="AU", kind="Approach to market",
                               method=ref and f"Ref {ref}", published=it["pubDate"], url=u)
    except Exception:
        pass
    for page_no in range(1, 12):
        u = "https://www.tenders.gov.au/Atm/List" + (f"?Page={page_no}" if page_no > 1 else "")
        try:
            raw = http(u, ua=UA_WEB, headers={"Accept": "text/html"}).decode("utf-8", "replace")
        except Exception:
            break
        cards = parse_austender_list(raw)
        if not cards:
            break
        for c in cards:
            prev = by_url.get(c["url"])
            if prev:
                prev["deadline"] = c["deadline"] or prev["deadline"]
                if c["org"] and c["org"] != "Australian Government":
                    prev["org"] = c["org"]
                if c["kind"] and c["kind"] != "Approach to market":
                    prev["kind"] = c["kind"]
            else:
                by_url[c["url"]] = c
        if f"Page={page_no + 1}" not in raw and f"page={page_no + 1}" not in raw:
            break
    if not by_url:
        raise RuntimeError("AusTender returned neither RSS nor ATM list")
    return list(by_url.values())


def parse_nz_gets_html(page):
    out = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page or "", re.S | re.I):
        if "ExternalTenderDetails.htm" not in row:
            continue
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S | re.I)
        if len(cells) < 6:
            continue
        href_m = re.search(r'href="([^"]*ExternalTenderDetails\.htm\?id=([^"&]+)[^"]*)"', cells[0], re.I)
        if not href_m:
            continue
        rel = html.unescape(href_m.group(1)).lstrip("/")
        rid = strip_tags(cells[0]) or href_m.group(2)
        ref = strip_tags(cells[1])
        if ref == "[None]":
            ref = ""
        title = strip_tags(cells[2])
        abbr_m = re.search(r'title="([^"]+)"', cells[3], re.I)
        kind = html.unescape(abbr_m.group(1)).strip() if abbr_m else (strip_tags(cells[3]) or "Tender")
        close_raw = re.sub(r"\(.*?\)", " ", strip_tags(cells[4]))
        org = strip_tags(cells[5])
        method = f"Ref {ref}" if ref else f"RFx {rid}"
        out.append(notice("nz_gets", rid, title, org=org, cc="NZ", kind=kind, method=method,
                          deadline=close_raw, url=f"https://www.gets.govt.nz/{rel}"))
    return out


def src_nz_gets(since):
    cj = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    out, seen = [], set()
    t0 = time.time()
    for page_no in range(1, 12):
        if time.time() - t0 > SLOW_BUDGET and out:
            break
        u = "https://www.gets.govt.nz/ExternalIndex.htm" + (f"?page={page_no}&orderBy=date" if page_no > 1 else "")
        raw = http(u, ua=UA_WEB, opener=opener, headers={"Accept": "text/html,application/xhtml+xml,*/*"}).decode("utf-8", "replace")
        if "<rss" in raw[:300].lower():
            for it in _rss_items(raw):
                desc = it["description"]
                field = lambda lab: strip_tags((re.search(rf"{lab}:\s*(?:</b>)?\s*</td>\s*<td[^>]*>(.*?)</td>", desc, re.S | re.I) or [None, ""])[1])
                rid = field("RFx ID") or it["link"].rsplit("=", 1)[-1]
                out.append(notice("nz_gets", rid, it["title"], org=field("Organisation"), cc="NZ", kind="Tender", method=f"RFx {rid}",
                                  deadline=field("Close date"), published=field("Open date") or it["pubDate"], url=it["link"].replace("govt.nz//", "govt.nz/")))
            return out
        rows = parse_nz_gets_html(raw)
        if not rows:
            break
        for r in rows:
            if r["ext_id"] not in seen:
                seen.add(r["ext_id"])
                out.append(r)
        if f"page={page_no + 1}" not in raw:
            break
    return out


def src_co_secop(since):
    w = (f"fecha_de_publicacion_del >= '{since}T00:00:00' AND estado_del_procedimiento = 'Publicado' AND modalidad_de_contratacion in "
         "('Concurso de méritos abierto', 'Licitación pública', 'Licitación pública Obra Publica')")
    q = urllib.parse.urlencode({"$where": w, "$limit": 1000, "$order": "fecha_de_publicacion_del DESC"})
    out = []
    for n in http_json("https://www.datos.gov.co/resource/p6dx-8zbt.json?" + q):
        u = n.get("urlproceso")
        u = u.get("url") if isinstance(u, dict) else (re.search(r"https?://[^'\"]+", str(u or "")) or [""])[0]
        out.append(notice("co_secop", n.get("id_del_proceso"), n.get("nombre_del_procedimiento"), org=n.get("entidad"), cc="CO",
                          kind=n.get("tipo_de_contrato"), method=n.get("modalidad_de_contratacion"), deadline=n.get("fecha_de_recepcion_de"),
                          published=n.get("fecha_de_publicacion_del"), url=u or "https://community.secop.gov.co/",
                          value=money(n.get("precio_base"), "COP")))
    return out


class KeyMissing(Exception):
    pass


ADAPTERS = {
    "worldbank": src_worldbank, "ungm": src_ungm, "undp": src_undp, "ebrd": src_ebrd, "ted": src_ted, "uk_fts": src_uk_fts, "uk_cf": src_uk_cf,
    "za_etenders": src_za_etenders, "ke_ppip": src_ke_ppip, "canadabuys": src_canadabuys, "sam": src_sam, "austender": src_austender,
    "nz_gets": src_nz_gets, "co_secop": src_co_secop,
}
assert set(ADAPTERS) == {s["id"] for s in SOURCES}, "every source in sources.json needs an adapter (and only those)"


def keep(n, day):
    """Open notices only: no deadline in the past, a title and a link."""
    if not n["ext_id"] or not n["url"] or not n["title"]:
        return False
    if n["deadline"] and n["deadline"] < day:
        return False
    return True


# ---------------------------------------------------------------- D1
def sql_lit(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


COLS = ["cc", "deadline", "source", "ext_id", "title", "org", "country", "region", "kind", "method", "published", "url", "contact", "value", "added"]


def insert_sql(rows, added):
    vals = ",".join("(" + ",".join(sql_lit(added if c == "added" else r.get(c, "")) for c in COLS) + ")" for r in rows)
    return f"INSERT OR IGNORE INTO notices ({', '.join(COLS)}) VALUES {vals};"


class D1:
    def __init__(self, account, token, db=D1_DB):
        self.url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{db}/query"
        self.token = token

    def q(self, sql, params=None):
        body = {"sql": sql}
        if params is not None:
            body["params"] = params
        d = http_json(self.url, data=body, headers={"Authorization": f"Bearer {self.token}"}, tries=3)
        if not d.get("success"):
            raise RuntimeError(f"D1: {d.get('errors')}")
        return d["result"]

    def changes(self, res):
        return sum(int((r.get("meta") or {}).get("changes") or 0) for r in res)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--only", default="")
    ap.add_argument("--since-days", type=int, default=2, help="look back this many days for new notices")
    ap.add_argument("--dump", default="", help="write the normalised notices to this JSON file")
    ap.add_argument("--backfill", action="store_true", help="first load: 45 days back, per-source caps lifted (TED stays at 4 days)")
    a = ap.parse_args(argv)
    day = today()
    if a.backfill:
        a.since_days = max(a.since_days, 45)
    since = (dt.date.fromisoformat(day) - dt.timedelta(days=a.since_days)).isoformat()
    only = {x.strip() for x in a.only.split(",") if x.strip()}
    db = None
    if not a.dry_run:
        acc, tok = os.getenv("CLOUDFLARE_ACCOUNT_ID", ""), os.getenv("CLOUDFLARE_API_TOKEN", "")
        if not (acc and tok):
            print("CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN missing (use --dry-run to test)")
            return 2
        db = D1(acc, tok)
    added_at = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    report, dump, failed = [], [], 0
    todo = [s["id"] for s in SOURCES if not only or s["id"] in only]

    def fetch(sid):
        t0 = time.time()
        try:
            return ADAPTERS[sid](since), None, time.time() - t0
        except Exception as e:  # handed to the writer below
            return None, e, time.time() - t0

    with concurrent.futures.ThreadPoolExecutor(max_workers=WORKERS) as pool:
        futures = {sid: pool.submit(fetch, sid) for sid in todo}
    for sid in todo:
        rows, exc, took = futures[sid].result()
        t0 = time.time() - took
        status, err, fetched, new = "ok", "", 0, 0
        try:
            if exc:
                raise exc
            fetched = len(rows)
            seen, uniq = set(), []
            for r in rows:
                if keep(r, day) and r["ext_id"] not in seen:
                    seen.add(r["ext_id"]); uniq.append(r)
            uniq = uniq[: (6000 if a.backfill else CAPS.get(sid, DEFAULT_CAP))]
            dump += uniq
            if db and uniq:
                for i in range(0, len(uniq), 40):
                    new += db.changes(db.q(insert_sql(uniq[i:i + 40], added_at)))
            else:
                new = len(uniq)
        except KeyMissing as e:
            status, err = "needs_key", f"waiting for {e.args[0]}"
        except Exception as e:  # one broken source never stops the others
            status, err = "error", f"{type(e).__name__}: {str(e)[:160]}"
            failed += 1
        secs = round(time.time() - t0, 1)
        report.append({"source": sid, "status": status, "fetched": fetched, "added": new, "secs": secs, "error": err})
        print(f"{sid:12} {status:9} fetched={fetched:5} {'new' if db else 'open'}={new:5} {secs:6}s {err}", flush=True)
        if db:
            db.q("INSERT INTO source_runs (source, last_run, last_ok, status, fetched, added, error) VALUES (?, ?, ?, ?, ?, ?, ?) "
                 "ON CONFLICT(source) DO UPDATE SET last_run = excluded.last_run, last_ok = CASE WHEN excluded.status = 'ok' THEN excluded.last_run ELSE source_runs.last_ok END, "
                 "status = excluded.status, fetched = excluded.fetched, added = excluded.added, error = excluded.error",
                 [sid, added_at, added_at if status == "ok" else "", status, fetched, new, err])
    if db:
        # Prune: closed notices (two days' grace for time zones) and undated ones older than 60 days.
        pr = db.changes(db.q("DELETE FROM notices WHERE (deadline != '' AND deadline < date('now', '-2 day')) OR (deadline = '' AND added < date('now', '-60 day'))"))
        total = db.q("SELECT COUNT(*) AS n FROM notices")[0]["results"][0]["n"]
        # Counts the public pages show (the Worker never runs GROUP BY over the whole table on a page view).
        counts = {"cc": {}, "region": {}, "source": {}}
        for r in db.q("SELECT cc, region, source, COUNT(*) AS n FROM notices WHERE deadline = '' OR deadline >= date('now') GROUP BY cc, region, source")[0]["results"]:
            for k in ("cc", "region", "source"):
                if r[k]:
                    counts[k][r[k]] = counts[k].get(r[k], 0) + r["n"]
        db.q("INSERT INTO settings (k, v, updated_at) VALUES ('harvest_counts', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at",
             [json.dumps(counts, separators=(",", ":")), added_at])
        full = report
        if only:  # a partial run keeps the last result of every source it did not touch
            try:
                prev = json.loads(db.q("SELECT v FROM settings WHERE k = 'harvest_last'")[0]["results"][0]["v"])
                ran = {r["source"] for r in report}
                full = [r for r in prev.get("sources", []) if r.get("source") not in ran] + report
                order = {x["id"]: i for i, x in enumerate(SOURCES)}
                full.sort(key=lambda r: order.get(r.get("source"), 99))
            except (IndexError, KeyError, TypeError, ValueError):
                pass
        db.q("INSERT INTO settings (k, v, updated_at) VALUES ('harvest_last', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at",
             [json.dumps({"at": added_at, "total": total, "pruned": pr, "sources": full}), added_at])
        print(f"pruned={pr} open notices stored={total}")
    if a.dump:
        Path(a.dump).write_text(json.dumps(dump, ensure_ascii=False, indent=0), encoding="utf-8")
    ok = sum(1 for r in report if r["status"] == "ok")
    print(f"sources ok={ok} failed={failed} needs_key={sum(1 for r in report if r['status'] == 'needs_key')}")
    return 1 if ok == 0 else 0


if __name__ == "__main__":
    sys.exit(main())
