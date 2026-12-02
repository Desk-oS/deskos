// Leads: tender-desk firms only, and replenished continuously (owner 2026-12-02: the queue must never run dry).
// Two sources, both public:
//   1. OpenStreetMap listings for the trades the tender desk serves (no guessed emails: only what the listing says).
//   2. World Bank award leads the harvester already found (`wb_award`, no email yet): the Worker tries the firm's
//      own domain (https://<slug>.<cctld>/contact and /about) and keeps a published address when it finds one.
// Everything that is tried is marked (`note.x = 1`) so no lead is looked at twice, and every write says how it was found.
import { regionOf } from "./catalog.js";
import { clip, isEmail, nowIso } from "./lib.js";

export const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

const SELECTORS = {
  dmc_b2b: ['nwr["office"~"^(travel_agent|tour_operator|guide)$"]', 'nwr["shop"="travel_agency"]'],
  customs_ip: ['nwr["office"~"^(logistics|customs_broker|freight_forwarder|forwarder)$"]', 'nwr["office"="lawyer"]["name"~"(patent|trademark|marca|propiedad|intellectual|brevet|IP )",i]'],
  tender_esg: ['nwr["office"~"^(engineer|consulting|environmental|surveyor|architect)$"]', 'nwr["office"="company"]["name"~"(engineering|consult|environmental|partners|associates)",i]'],
};

export function buildQuery(desk, cc) {
  const parts = (SELECTORS[desk] || []).map((s) => `${s}(area.a);`).join("");
  return `[out:json][timeout:25];area["ISO3166-1"="${cc}"][admin_level=2]->.a;(${parts});out tags 80;`;
}

function firstEmail(t) {
  const raw = String(t.email || t["contact:email"] || "").split(/[;,\s]+/)[0].trim().toLowerCase().replace(/^mailto:/, "");
  return isEmail(raw) ? raw : "";
}

export function mapElement(el, desk, cc) {
  const t = el.tags || {};
  const name = clip(t.name || t["name:en"] || "", 160);
  if (!name) return null;
  const email = firstEmail(t);
  return {
    lead_id: `osm:${el.type}/${el.id}`,
    name,
    email,
    phone: clip(t.phone || t["contact:phone"] || "", 60),
    website: clip(t.website || t["contact:website"] || t.url || "", 200),
    desk,
    country_code: cc,
    city: clip(t["addr:city"] || t["addr:town"] || "", 80),
    category: clip(t.office || t.shop || "", 40),
    source: "osm",
    source_url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    status: email ? "new" : "no_email",
  };
}

export async function hunt(env, desk, cc, opts = {}) {
  if (!SELECTORS[desk]) throw new Error("unknown desk");
  if (!regionOf(cc)) throw new Error("unsupported country");
  const fetcher = opts.fetch || fetch;
  const q = buildQuery(desk, cc);
  let data = null, used = "", lastErr = "";
  for (const ep of opts.endpoints || OVERPASS) {
    try {
      const r = await fetcher(ep, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Bidfold/2.0 (bidfold lead finder; low volume)" }, body: `data=${encodeURIComponent(q)}` });
      if (!r.ok) { lastErr = `${ep} HTTP ${r.status}`; continue; }
      data = await r.json();
      used = ep;
      break;
    } catch (er) { lastErr = `${ep} ${er && er.message}`; }
  }
  if (!data) return { ok: false, error: `OpenStreetMap lookup failed (${lastErr || "no mirror answered"})`, found: 0, added: 0, with_email: 0 };
  const rows = (data.elements || []).map((el) => mapElement(el, desk, cc)).filter(Boolean);
  const at = nowIso();
  let added = 0, withEmail = 0;
  if (rows.length) {
    const res = await env.DB.batch(rows.map((l) => env.DB.prepare(
      "INSERT OR IGNORE INTO leads (lead_id, name, email, phone, website, desk, country_code, city, category, source, source_url, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(l.lead_id, l.name, l.email, l.phone, l.website, l.desk, l.country_code, l.city, l.category, l.source, l.source_url, l.status, at, at)));
    res.forEach((r, i) => { const ch = Number((r.meta && r.meta.changes) || 0); added += ch; if (ch && rows[i].email) withEmail++; });
  }
  return { ok: true, endpoint: used, found: rows.length, added, with_email: withEmail };
}

// The lead hunt stays on the 65 markets Bidfold has always worked (tender data covers every country).
export const HUNT_COUNTRIES = [
  "CO", "CL", "MX", "PE", "BR", "CR", "PA", "UY", "EC", "AR", "JO", "MA", "EG", "OM", "AE", "TN", "QA", "BH", "LB", "IQ",
  "VN", "PH", "MY", "ID", "TH", "LK", "PK", "BD", "NP", "KH", "RO", "PL", "GR", "PT", "BG", "RS", "HR", "HU", "UA", "MD",
  "JM", "TT", "DO", "BB", "BS", "FJ", "PG", "MU", "HT", "WS", "ZA", "BW", "NA", "KE", "NG", "GH", "TZ", "RW", "ZM", "ZW",
  "UG", "SN", "ET", "MZ", "MW",
];
export function huntPairs() {
  const out = [];
  for (const cc of HUNT_COUNTRIES) for (const d of Object.keys(SELECTORS)) out.push([d, cc]);
  return out;
}
// Tender-only rotation: the tender desk is the one with a live feed and the one that pays, so every automatic
// hunt goes there first (owner 2026-12-02).
export function tenderPairs() {
  return HUNT_COUNTRIES.map((cc) => ["tender_esg", cc]);
}

// ---------------------------------------------------------------- award-lead enrichment (Worker side)
const TLD = { KE: "co.ke", UG: "co.ug", TZ: "co.tz", RW: "rw", ET: "com.et", ZM: "co.zm", ZW: "co.zw", MW: "mw", MZ: "co.mz",
  ZA: "co.za", BW: "co.bw", NA: "com.na", LS: "co.ls", SZ: "co.sz", BI: "bi", MG: "mg", NG: "com.ng", GH: "com.gh",
  SN: "sn", CI: "ci", CM: "cm", IN: "co.in", BD: "com.bd", PK: "com.pk", NP: "com.np", LK: "lk", VN: "vn", PH: "ph",
  ID: "co.id", KH: "com.kh", CO: "com.co", PE: "com.pe", EC: "com.ec", BO: "com.bo", GT: "com.gt", GE: "ge", AM: "am",
  RS: "rs", BA: "ba", AL: "al", MD: "md", UA: "com.ua", JO: "com.jo", EG: "com.eg", MA: "ma", TN: "tn", AZ: "az", UZ: "uz" };

const SUFFIX = /\b(limited|ltd|plc|inc|llp|jv|joint venture|and partners|& partners|associates|associates ltd|company|co|group|holdings|international|services|consult|consultants|consulting|engineers|engineering)\b/gi;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const BAD_BOX = /^(example|test|noreply|no-reply|donotreply)@/i;

/** Domain guesses for a firm name, most likely first: one or two words, no legal suffix. */
export function domainGuesses(name, cc) {
  const tld = TLD[cc] || "com";
  const words = String(name || "").toLowerCase().replace(/[^a-z0-9&\s]/g, " ").replace(SUFFIX, " ").split(/\s+/).filter((w) => w.length > 2 && w !== "and");
  if (!words.length) return [];
  const stems = new Set([words.slice(0, 2).join(""), words[0], words.slice(0, 2).join("-"), words.slice(0, 3).join("")]);
  const out = [];
  for (const s of stems) if (s.length >= 4 && s.length <= 30) out.push(`https://${s}.${tld}`, `https://www.${s}.${tld}`);
  return out.slice(0, 4);
}

function firstEmailOn(html) {
  for (const m of String(html || "").matchAll(new RegExp(EMAIL_RE, "g"))) {
    const e = m[0].toLowerCase();
    if (!BAD_BOX.test(e) && !/\.(png|jpg|jpeg|gif|webp|svg)$/.test(e)) return e;
  }
  return "";
}

/** Try a firm's own domain for a published contact address. 1 subrequest per candidate page, at most 3 pages. */
export async function enrichOne(env, lead, fetcher = fetch) {
  const guesses = domainGuesses(lead.name, lead.country_code);
  for (const base of guesses.slice(0, 2)) {
    for (const path of ["/", "/contact", "/contact-us"]) {
      try {
        const r = await fetcher(base + path, { headers: { "User-Agent": "Bidfold/2.0 (published contact lookup; low volume)" }, redirect: "follow", signal: AbortSignal.timeout(6000) });
        if (!r.ok) break; // the domain does not answer: try the next guess
        const html = (await r.text()).slice(0, 200000);
        const em = firstEmailOn(html);
        if (em) return { email: em, website: base, page: base + path };
      } catch { break; }
    }
  }
  return { email: "", website: "", page: "" };
}

/** Enrich up to `limit` untouched award leads, newest and consulting bids first. Marks every attempt. */
export async function enrichAwardLeads(env, limit = 4, opts = {}) {
  const rows = (await env.DB.prepare(
    "SELECT lead_id, name, country_code, note FROM leads WHERE source = 'wb_award' AND status = 'no_email' AND json_valid(note) "
    + "AND COALESCE(json_extract(note, '$.x'), 0) = 0 ORDER BY json_extract(note, '$.k') DESC, json_extract(note, '$.d') DESC LIMIT ?"
  ).bind(Math.max(1, Math.min(20, limit))).all()).results || [];
  const at = nowIso();
  let tried = 0, found = 0;
  for (const l of rows) {
    const r = await enrichOne(env, l, opts.fetch).catch(() => ({ email: "", website: "", page: "" }));
    tried++;
    if (r.email) found++;
    await env.DB.prepare("UPDATE leads SET email = ?, website = CASE WHEN ? != '' THEN ? ELSE website END, status = ?, note = json_set(note, '$.x', 1, '$.h', ?, '$.p', ?), updated_at = ? WHERE lead_id = ?")
      .bind(r.email, r.website, r.website, r.email ? "new" : "no_email", r.email ? "worker-site" : "", clip(r.page, 200), at, l.lead_id).run();
  }
  return { tried, found };
}

/**
 * Continuous replenishment (owner 2026-12-02: never run out of leads).
 * Keeps at least `want` leads in `new`, using only tender-desk supply: OpenStreetMap hunts in a rotation, then
 * award-lead enrichment. Stops as soon as the queue is full, so a full queue costs nothing.
 */
export async function replenish(env, opts = {}) {
  const want = Math.max(0, Number(opts.want === undefined ? 200 : opts.want));
  const fetcher = opts.fetch || fetch;
  const out = { want, waiting: 0, hunts: [], enriched: { tried: 0, found: 0 }, added: 0, full: false };
  const waiting = async () => Number(((await env.DB.prepare("SELECT COUNT(*) AS n FROM leads WHERE status = 'new'").first()) || {}).n) || 0;
  out.waiting = await waiting();
  if (out.waiting >= want) { out.full = true; return out; }
  const pairs = tenderPairs();
  const cur = Number(((await env.DB.prepare("SELECT v FROM settings WHERE k = 'hunt_cursor'").first()) || {}).v) || 0;
  let cursor = cur;
  const maxHunts = Math.max(0, Math.min(10, Number(opts.hunts === undefined ? 3 : opts.hunts)));
  for (let i = 0; i < maxHunts; i++) {
    if ((await waiting()) >= want) break;
    const [desk, cc] = pairs[cursor % pairs.length];
    cursor++;
    const r = await hunt(env, desk, cc, { fetch: fetcher }).catch((er) => ({ ok: false, error: er.message, found: 0, added: 0, with_email: 0 }));
    out.hunts.push({ desk, cc, ...r });
    out.added += Number(r.added || 0);
  }
  await env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES ('hunt_cursor', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at").bind(String(cursor), nowIso()).run();
  if ((await waiting()) < want) {
    out.enriched = await enrichAwardLeads(env, opts.enrich === undefined ? 4 : opts.enrich, { fetch: fetcher }).catch(() => ({ tried: 0, found: 0 }));
    out.added += out.enriched.found;
  }
  out.waiting = await waiting();
  return out;
}
