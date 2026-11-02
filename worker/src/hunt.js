// Real leads: businesses listed on OpenStreetMap in the trades each desk serves.
// Only what the listing says is stored (no guessed emails). Listings without an email are kept as
// "website only" so the owner can reach them by hand. One query per call; mirrors tried in turn.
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
  tender_esg: ['nwr["office"~"^(engineer|consulting|environmental|surveyor|architect)$"]'],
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
      const r = await fetcher(ep, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "DeskOS/1.0 (deskos lead finder; low volume)" }, body: `data=${encodeURIComponent(q)}` });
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

// The lead hunt stays on the 65 markets DeskOS has always worked (tender data now covers every country;
// cold leads do not need to). Rotation: every (desk, country) pair in turn.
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
