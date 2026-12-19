// Real signals: open tenders from public sources.
// harvest/harvest.py (GitHub Actions, once a day) reads 13 public sources and writes them to the D1 `notices` table.
// The Worker only reads that table: desks, the public /tenders pages, the Monday email and the first touches.
// If the harvest has not run for 36 hours, the Worker falls back to the World Bank's public API (the original
// single source), one request per region per day, cached in feed_cache, so a broken harvest never empties a desk.
import { FEED, REGIONS, REGION_IDS, SOURCE_IDS, atLeast, can, regionOf } from "./catalog.js";
import { clip, meterAdd, nowIso, openSecret, sealSecret, today } from "./lib.js";

export const STALE_HOURS = 36;
const NOTICE_COLS = "source, ext_id, title, org, country, cc, region, kind, method, deadline, published, url, contact, value";

// ---------------------------------------------------------------- harvest state
export async function harvestState(env) {
  const r = await env.DB.prepare("SELECT v FROM settings WHERE k = 'harvest_last'").first();
  let last = null;
  try { last = r ? JSON.parse(r.v) : null; } catch { last = null; }
  const at = last && last.at ? Date.parse(last.at) : NaN;
  const age = Number.isFinite(at) ? (Date.now() - at) / 36e5 : Infinity;
  return { last, fresh: age <= STALE_HOURS, age_hours: Number.isFinite(age) ? Math.round(age * 10) / 10 : null };
}

export async function harvestCounts(env) {
  const r = await env.DB.prepare("SELECT v FROM settings WHERE k = 'harvest_counts'").first();
  try { return r ? JSON.parse(r.v) : { cc: {}, region: {}, source: {} }; } catch { return { cc: {}, region: {}, source: {} }; }
}

// ---------------------------------------------------------------- the desk's choices
export function unitRegions(unit) {
  const home = regionOf(unit.country_code);
  const list = String(unit.region || "").split(",").map((x) => x.trim()).filter((x) => REGION_IDS.includes(x));
  const uniq = [...new Set(list.length ? list : [home].filter(Boolean))];
  const lim = (FEED[unit.plan] || FEED.free).regions;
  return uniq.slice(0, lim);
}
export function cleanRegions(list, plan) {
  const uniq = [...new Set((Array.isArray(list) ? list : String(list || "").split(",")).map((x) => String(x).trim()).filter((x) => REGION_IDS.includes(x)))];
  return uniq.slice(0, (FEED[plan] || FEED.free).regions);
}
export function cleanSources(list) {
  const uniq = [...new Set((Array.isArray(list) ? list : String(list || "").split(",")).map((x) => String(x).trim()).filter((x) => SOURCE_IDS.includes(x)))];
  return uniq.length === SOURCE_IDS.length ? [] : uniq; // all ticked = no filter
}
export async function unitSources(env, unit) {
  if (!can(unit.plan, "sources_choose")) return [];
  const r = await env.DB.prepare("SELECT sources FROM unit_sources WHERE unit_id = ?").bind(unit.unit_id).first();
  return r ? cleanSources(r.sources) : [];
}

export function keywordList(s) {
  return String(s || "").toLowerCase().split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x.length >= 3).slice(0, 30);
}
const likeEsc = (k) => `%${k.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// ---------------------------------------------------------------- customer-owned keys (BYOK, owner 2026-12-02)
// The operator has no global SAM.gov key, and never will for every portal a customer may already pay for. So a desk
// can carry its own keys: sealed with the same AES-GCM secret as the AI key, never readable from a page, used only
// by the cron and by an explicit "fetch now". `sam` is the US federal feed; `ocds` supports compatible OCDS release
// feeds or JSON notice lists, not an arbitrary portal integration or a login/session workflow.
export const BYOK_SOURCES = {
  sam: {
    id: "sam", label: "SAM.gov (US federal)", needs: "A free SAM.gov API key", plan: "pro",
    signup: "https://sam.gov/content/entity-information", about: "US federal solicitations and pre-solicitations, searched by your keywords and read as a source on your tender desk.",
    steps: ["Create a free account at sam.gov and request a public API key (it arrives by email, usually the same day).", "Paste the key here. It is sealed with your desk secret and never shown again.", "Tick SAM.gov under Sources, then Save and fetch."],
  },
  ocds: {
    id: "ocds", label: "Your own portal (OCDS or JSON)", needs: "The feed URL, plus a key if the portal needs one", plan: "complete",
    signup: "", about: "Point Bidfold at a compatible Open Contracting (OCDS) release feed or a JSON notice list you already have credentials for. Bidfold reads supported fields daily and treats it as your own source; it does not automate a portal login or support every JSON schema.",
    steps: ["Paste the bare https URL of an OCDS releases endpoint or compatible JSON notice list (a bare array, or releases, results, or notices).", "If the endpoint needs a key, paste it here. The desk sends it as Authorization: Bearer <key>; other header schemes are not configurable in this UI. Bidfold does not store a portal password or perform interactive login.", "Save, Test, then Fetch now. Normal daily desk delivery also reads a saved compatible feed; review any per-source error before relying on it."],
  },
};
export const BYOK_IDS = Object.keys(BYOK_SOURCES);

export async function unitSourceKeys(env, unit) {
  const rows = (await env.DB.prepare("SELECT source, key_sealed, extra, updated_at FROM unit_source_keys WHERE unit_id = ?").bind(unit.unit_id).all()).results || [];
  return rows.map((r) => ({ source: r.source, saved: Boolean(r.key_sealed), extra: String(r.extra || ""), updated_at: r.updated_at || "" }));
}
export async function saveUnitSourceKey(env, unit, source, key, extra, secret) {
  if (!BYOK_SOURCES[source]) throw new Error("unknown source");
  const at = nowIso();
  const sealed = key ? await sealSecret(secret, key) : "";
  await env.DB.prepare("INSERT INTO unit_source_keys (unit_id, source, key_sealed, extra, updated_at) VALUES (?, ?, ?, ?, ?) "
    + "ON CONFLICT(unit_id, source) DO UPDATE SET key_sealed = CASE WHEN excluded.key_sealed != '' THEN excluded.key_sealed ELSE unit_source_keys.key_sealed END, extra = excluded.extra, updated_at = excluded.updated_at")
    .bind(unit.unit_id, source, sealed, clip(extra, 500), at).run();
  return at;
}
export async function removeUnitSourceKey(env, unit, source) {
  await env.DB.prepare("DELETE FROM unit_source_keys WHERE unit_id = ? AND source = ?").bind(unit.unit_id, source).run();
}

function samRow(o) {
  const cc = "US";
  return {
    source: "sam", ext_id: clip(o.noticeId || o.solicitationNumber || "", 60),
    title: clip(o.title || "SAM.gov opportunity", 300), org: clip(o.fullParentPathName || o.organizationHierarchy && o.organizationHierarchy[0] && o.organizationHierarchy[0].name || "", 200),
    country: "United States", cc, region: regionOf(cc) || "NORTH_AMERICA", kind: clip(o.type || "", 80), method: clip(o.typeOfSetAsideDescription || "", 80),
    deadline: String(o.responseDeadLine || "").slice(0, 10), published: String(o.postedDate || "").slice(0, 10),
    url: o.uiLink || `https://sam.gov/opp/${encodeURIComponent(o.noticeId || "")}/view`, contact: "", value: "",
  };
}
/** Customer-keyed SAM.gov search, by the desk's keywords (or a general query when it has none). */
export async function samNotices(env, unit, key, opts = {}) {
  const d = new Date();
  const fmt = (x) => `${String(x.getMonth() + 1).padStart(2, "0")}/${String(x.getDate()).padStart(2, "0")}/${x.getFullYear()}`;
  const from = new Date(d.getTime() - (opts.days || 7) * 864e5);
  const q = keywordList(unit.keywords).slice(0, 3).join(" ") || "consulting services";
  const url = `https://api.sam.gov/prod/opportunities/v2/search?api_key=${encodeURIComponent(key)}&limit=50&postedFrom=${fmt(from)}&postedTo=${fmt(d)}&q=${encodeURIComponent(q)}`;
  const r = await (opts.fetch || fetch)(url, { headers: { "User-Agent": "Bidfold/2.0 (customer key, own desk)", Accept: "application/json" } });
  if (r.status === 401 || r.status === 403) throw new Error("SAM.gov refused that key (401/403). Check it on sam.gov and save it again.");
  if (!r.ok) throw new Error(`SAM.gov HTTP ${r.status}`);
  const data = await r.json();
  return (data.opportunitiesData || []).map(samRow).filter((n) => n.ext_id && (!n.deadline || n.deadline >= today()));
}
/** Any OCDS/JSON endpoint the customer has credentials for. Accepts a bare array, {releases:[…]} or {results:[…]}. */
export async function ocdsNotices(env, extra, key, opts = {}) {
  const unit = opts.unit || { country_code: "", keywords: "" };
  let cfg = {};
  try { cfg = typeof extra === "string" ? JSON.parse(extra) : extra || {}; } catch { cfg = { url: String(extra || "") }; }
  const url = String(cfg.url || "").trim();
  if (!/^https:\/\//.test(url)) throw new Error("Save an https feed URL first.");
  const headers = { "User-Agent": "Bidfold/2.0 (customer feed, own desk)", Accept: "application/json" };
  if (key) headers[String(cfg.header || "Authorization")] = String(cfg.prefix || "Bearer ") + key;
  const r = await (opts.fetch || fetch)(url, { headers });
  if (!r.ok) throw new Error(`Your portal answered HTTP ${r.status}`);
  const data = await r.json();
  const list = Array.isArray(data) ? data : data.releases || data.results || data.notices || [];
  return list.slice(0, 100).map((x) => {
    const tender = x.tender || x;
    const buyer = tender.buyer && (tender.buyer.name || tender.buyer.id) || x.buyer || x.organisation || "";
    const cc = clip(x.country || (buyer && buyer.country) || unit.country_code, 4).toUpperCase();
    return {
      source: "ocds", ext_id: clip(String(x.ocid || x.id || tender.id || ""), 60), title: clip(tender.title || x.title || "Notice", 300),
      org: clip(typeof buyer === "string" ? buyer : "", 200), country: clip(x.country || "", 80), cc: regionOf(cc) ? cc : "",
      region: regionOf(cc) || "GLOBAL", kind: clip(tender.status || "", 80), method: clip(tender.procurementMethod || "", 80),
      deadline: String((tender.tenderPeriod && tender.tenderPeriod.endDate) || x.deadline || "").slice(0, 10),
      published: String((tender.tenderPeriod && tender.tenderPeriod.startDate) || x.date || "").slice(0, 10),
      url: clip(x.url || tender.url || url, 300), contact: "", value: "",
    };
  }).filter((n) => n.ext_id);
}
/** Read every saved customer source eligible for this desk's plan. Returns per-source results. */
export async function deliverByok(env, unit, opts = {}) {
  if (!can(unit.plan, "byok_sources")) return { skipped: "plan" };
  const rows = (await env.DB.prepare("SELECT * FROM unit_source_keys WHERE unit_id = ?").bind(unit.unit_id).all()).results || [];
  const out = {};
  for (const row of rows) {
    const spec = BYOK_SOURCES[row.source];
    if (!spec || !atLeast(unit.plan, spec.plan)) continue;
    try {
      const key = row.key_sealed ? await openSecret(opts.secret || env.DESKOS_LICENSE_SECRET, row.key_sealed) : "";
      const list = row.source === "sam" ? await samNotices(env, unit, key, opts) : await ocdsNotices(env, row.extra, key, { ...opts, unit });
      out[row.source] = { found: list.length, added: await deliverNotices(env, unit, list, spec.id === "sam" ? 20 : 30, { trusted: [spec.id] }) };
      await meterAdd(env.DB, `byok:${unit.unit_id}`).catch(() => null);
    } catch (er) {
      out[row.source] = { error: String(er && er.message || er) };
    }
  }
  return out;
}
export async function testByokKey(env, unit, source, keyOverride, extra) {
  const spec = BYOK_SOURCES[source];
  if (!spec) throw new Error("unknown source");
  if (source === "sam") {
    const list = await samNotices(env, unit, keyOverride, { days: 3 });
    return { ok: true, found: list.length, sample: list.slice(0, 3).map((n) => n.title) };
  }
  const list = await ocdsNotices(env, extra, keyOverride, { unit });
  return { ok: true, found: list.length, sample: list.slice(0, 3).map((n) => n.title) };
}

// ---------------------------------------------------------------- reads from the notice table
export async function countryNotices(env, cc, opts = {}) {
  const code = String(cc || "").toUpperCase();
  const lim = Math.max(1, Math.min(200, opts.limit || 60));
  const kws = keywordList(opts.keywords);
  const take = kws.length ? 400 : lim; // keyword filters look through more rows before the limit
  const day = today();
  const [dated, undated] = await env.DB.batch([
    env.DB.prepare(`SELECT ${NOTICE_COLS} FROM notices WHERE cc = ? AND deadline >= ? ORDER BY deadline LIMIT ?`).bind(code, day, take),
    env.DB.prepare(`SELECT ${NOTICE_COLS} FROM notices WHERE cc = ? AND deadline = '' ORDER BY added DESC LIMIT ?`).bind(code, Math.ceil(take / 3)),
  ]);
  let list = [...(dated.results || []), ...(undated.results || [])];
  if (!list.length && opts.fallback !== false && !(await harvestState(env)).fresh) {
    list = (await worldBankRegion(env, regionOf(code), opts)).filter((n) => n.cc === code);
  }
  if (kws.length) list = list.filter((n) => kws.some((k) => hay(n).includes(k)));
  return list.slice(0, lim);
}

export async function regionNotices(env, region, opts = {}) {
  if (!REGIONS[region]) return [];
  const lim = Math.max(1, Math.min(200, opts.limit || 60));
  // perSource: the newest few from each source (the sample desk shows every source, not just the last one harvested)
  const sql = opts.perSource
    ? `SELECT ${NOTICE_COLS} FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY source ORDER BY added DESC, deadline) AS rn FROM notices WHERE region = ? AND (deadline = '' OR deadline >= ?)) WHERE rn <= ${Math.max(1, Math.min(10, opts.perSource | 0))} ORDER BY rn, source LIMIT ?`
    : `SELECT ${NOTICE_COLS} FROM notices WHERE region = ? AND (deadline = '' OR deadline >= ?) ORDER BY added DESC, deadline LIMIT ?`;
  const rows = (await env.DB.prepare(sql).bind(region, today(), lim).all()).results || [];
  if (rows.length || opts.fallback === false || (await harvestState(env)).fresh) return rows;
  return (await worldBankRegion(env, region, opts)).slice(0, lim);
}

function hay(n) {
  return `${n.title} ${n.org} ${n.kind} ${n.method}`.toLowerCase();
}

// ---------------------------------------------------------------- delivery into desks
// One INSERT … SELECT per desk: newest notices first (own country first on the free desk), only the desk's regions,
// sources and keywords, never one the desk already has. Returns how many arrived.
export async function deliverToUnit(env, unit, opts = {}) {
  const regions = unitRegions(unit);
  if (!regions.length) return 0;
  const pro = can(unit.plan, "keyword_sources");
  const max = opts.max || (FEED[unit.plan] || FEED.free).per_day;
  const sources = await unitSources(env, unit);
  const kws = pro ? keywordList(unit.keywords) : [];
  // daily: ~29 h back (a late harvest still lands); a new desk or a changed choice looks back 7 days
  const since = new Date(Date.now() - (opts.days || 1.2) * 864e5).toISOString().slice(0, 19) + "Z";
  const where = [`n.region IN (${regions.map(() => "?").join(", ")})`, "n.added >= ?", "(n.deadline = '' OR n.deadline >= ?)"];
  const args = [...regions, since, today()];
  if (sources.length) { where.push(`n.source IN (${sources.map(() => "?").join(", ")})`); args.push(...sources); }
  if (kws.length) {
    where.push(`(${kws.map(() => "lower(n.title || ' ' || n.org || ' ' || n.kind || ' ' || n.method || ' ' || n.value) LIKE ? ESCAPE '\\'").join(" OR ")})`);
    args.push(...kws.map(likeEsc));
  }
  // Where the portal publishes it (Kenya PPIP today), the cost to bid rides along as the signal's note.
  const sql = `INSERT OR IGNORE INTO signals (unit_id, source, ext_id, title, org, country, kind, deadline, url, contact, notes, created_at)
    SELECT ?, n.source, n.ext_id, n.title, n.org, n.country,
      n.kind || CASE WHEN n.kind != '' AND n.method != '' THEN ' · ' ELSE '' END || n.method, n.deadline, n.url, n.contact,
      CASE WHEN n.source = 'ke_ppip' AND n.value != '' THEN 'Cost to bid: ' || n.value ELSE '' END, ?
    FROM notices n WHERE ${where.join(" AND ")}
      AND NOT EXISTS (SELECT 1 FROM signals s WHERE s.unit_id = ? AND s.source = n.source AND s.ext_id = n.ext_id)
    ORDER BY (n.cc = ?) DESC, n.added DESC, n.deadline LIMIT ?`;
  const r = await env.DB.prepare(sql).bind(unit.unit_id, nowIso(), ...args, unit.unit_id, unit.country_code, max).run();
  return Number((r.meta && r.meta.changes) || 0);
}

// Fallback path (harvest stale): the same rules applied to an in-memory list.
export function noticesForUnit(unit, notices, sources = [], opts = {}) {
  const pro = can(unit.plan, "keyword_sources");
  const regions = unitRegions(unit);
  const kws = pro ? keywordList(unit.keywords) : [];
  const trusted = Array.isArray(opts.trusted) ? opts.trusted : [];
  return notices
    .filter((n) => trusted.includes(n.source) || regions.includes(n.region || regionOf(n.cc) || "GLOBAL"))
    .filter((n) => !sources.length || sources.includes(n.source || "worldbank"))
    .filter((n) => trusted.includes(n.source) || !kws.length || kws.some((k) => hay(n).includes(k)))
    .sort((a, b) => Number(b.cc === unit.country_code) - Number(a.cc === unit.country_code));
}
export async function deliverNotices(env, unit, notices, max = 10, opts = {}) {
  const pick = noticesForUnit(unit, notices, await unitSources(env, unit), opts).slice(0, max);
  if (!pick.length) return 0;
  const at = nowIso();
  const res = await env.DB.batch(pick.map((n) => env.DB.prepare(
    "INSERT OR IGNORE INTO signals (unit_id, source, ext_id, title, org, country, kind, deadline, url, contact, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(unit.unit_id, n.source || "worldbank", n.ext_id, n.title, n.org, n.country, [n.kind, n.method].filter(Boolean).join(" · "), n.deadline, n.url, n.contact, at)));
  return res.reduce((s, r) => s + Number((r.meta && r.meta.changes) || 0), 0);
}

// One desk's share. Harvest fresh → SQL path; stale → World Bank fallback (opts.cache shares fetched regions).
export async function deliverOne(env, unit, opts = {}) {
  const st = opts.state || (await harvestState(env));
  let byok = 0;
  if (!opts.skipByok && can(unit.plan, "byok_sources")) {
    // A desk with its own keys gets those notices too, once a day (never inside a public page render).
    const r = await deliverByok(env, unit, opts).catch(() => ({}));
    for (const v of Object.values(r)) byok += Number(v && v.added || 0);
  }
  if (st.fresh) return byok + await deliverToUnit(env, unit, opts);
  const cache = opts.cache || new Map();
  const list = [];
  for (const reg of unitRegions(unit)) {
    if (!cache.has(reg)) cache.set(reg, await worldBankRegion(env, reg, opts));
    list.push(...cache.get(reg));
  }
  return byok + await deliverNotices(env, unit, list, opts.max || (FEED[unit.plan] || FEED.free).per_day);
}

// Daily: every active tender desk gets its share.
export async function deliverAll(env, opts = {}) {
  const state = await harvestState(env);
  const units = (await env.DB.prepare("SELECT * FROM units WHERE desk = 'tender_esg' AND suspended = 0 ORDER BY plan DESC, last_seen DESC LIMIT 500").all()).results || [];
  const out = { mode: state.fresh ? "harvest" : "worldbank_fallback", harvest_age_hours: state.age_hours, desks: units.length, added: 0, failed: 0 };
  const cache = new Map();
  for (const u of units) {
    try { out.added += await deliverOne(env, u, { ...opts, state, cache }); } catch (er) { out.failed++; console.error("deliver", u.unit_id, er && er.message); }
  }
  return out;
}

// ---------------------------------------------------------------- World Bank fallback (live API)
const WB = "https://search.worldbank.org/api/v2/procnotices";
const FIELDS = "id,notice_type,noticedate,submission_deadline_date,project_ctry_code,project_ctry_name,contact_ctry_name,project_name,bid_description,procurement_method_name,contact_organization";
const SKIP_TYPES = /contract award/i;

export function noticeUrl(id) {
  return `https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(id)}`;
}
function parseNoticeDate(s) {
  const t = Date.parse(String(s || "").replace(/-/g, " "));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : "";
}
export function mapNotice(n) {
  const cc = clip(n.project_ctry_code || "", 4).toUpperCase();
  return {
    source: "worldbank",
    ext_id: clip(n.id, 40),
    title: clip(n.bid_description || n.project_name || "World Bank procurement notice", 300),
    org: clip(n.contact_organization || n.project_name || "", 200),
    country: clip(n.project_ctry_name || n.contact_ctry_name || "", 80),
    cc: regionOf(cc) ? cc : "",
    region: regionOf(cc) || "GLOBAL",
    kind: clip(n.notice_type || "", 80),
    method: clip(n.procurement_method_name || "", 80),
    deadline: String(n.submission_deadline_date || "").slice(0, 10),
    published: parseNoticeDate(n.noticedate),
    url: noticeUrl(n.id),
    contact: "",
    value: "",
  };
}
export async function worldBankRegion(env, region, opts = {}) {
  const reg = REGIONS[region];
  if (!reg || !Object.keys(reg.countries).length) return [];
  const key = `wb:${region}:${today()}`;
  const cached = await env.DB.prepare("SELECT v FROM feed_cache WHERE k = ?").bind(key).first();
  if (cached) { try { return JSON.parse(cached.v); } catch { /* refetch */ } }
  if (opts.cacheOnly) return [];
  const codes = Object.keys(reg.countries).join("^");
  const url = `${WB}?format=json&rows=100&srt=noticedate&order=desc&fl=${FIELDS}&project_ctry_code=${codes}`;
  let list = [];
  try {
    const r = await (opts.fetch || fetch)(url, { headers: { "User-Agent": "Bidfold/1.2 (+https://deskos.bidfold.workers.dev)" }, cf: { cacheTtl: 3600 } });
    if (!r.ok) throw new Error(`World Bank API HTTP ${r.status}`);
    const d = await r.json();
    const day = today();
    list = (d.procnotices || []).filter((n) => n && n.id && !SKIP_TYPES.test(n.notice_type || "")).map(mapNotice).filter((n) => !n.deadline || n.deadline >= day);
  } catch (er) {
    console.error("worldbank", er && er.message);
    return [];
  }
  await env.DB.prepare("INSERT INTO feed_cache (k, v, fetched_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, fetched_at = excluded.fetched_at")
    .bind(key, JSON.stringify(list), nowIso()).run();
  return list;
}
