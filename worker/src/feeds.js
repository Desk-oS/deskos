// Real signals: open tenders from public sources.
// harvest/harvest.py (GitHub Actions, once a day) reads 13 public sources and writes them to the D1 `notices` table.
// The Worker only reads that table: desks, the public /tenders pages, the Monday email and the first touches.
// If the harvest has not run for 36 hours, the Worker falls back to the World Bank's public API (the original
// single source), one request per region per day, cached in feed_cache, so a broken harvest never empties a desk.
import { FEED, REGIONS, REGION_IDS, SOURCE_IDS, regionOf } from "./catalog.js";
import { clip, nowIso, today } from "./lib.js";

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
  if (unit.plan !== "pro") return [];
  const r = await env.DB.prepare("SELECT sources FROM unit_sources WHERE unit_id = ?").bind(unit.unit_id).first();
  return r ? cleanSources(r.sources) : [];
}

export function keywordList(s) {
  return String(s || "").toLowerCase().split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x.length >= 3).slice(0, 30);
}
const likeEsc = (k) => `%${k.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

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
  const pro = unit.plan === "pro";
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
export function noticesForUnit(unit, notices, sources = []) {
  const pro = unit.plan === "pro";
  const regions = unitRegions(unit);
  const kws = pro ? keywordList(unit.keywords) : [];
  return notices
    .filter((n) => regions.includes(n.region || regionOf(n.cc) || "GLOBAL"))
    .filter((n) => !sources.length || sources.includes(n.source || "worldbank"))
    .filter((n) => !kws.length || kws.some((k) => hay(n).includes(k)))
    .sort((a, b) => Number(b.cc === unit.country_code) - Number(a.cc === unit.country_code));
}
export async function deliverNotices(env, unit, notices, max = 10) {
  const pick = noticesForUnit(unit, notices, await unitSources(env, unit)).slice(0, max);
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
  if (st.fresh) return deliverToUnit(env, unit, opts);
  const cache = opts.cache || new Map();
  const list = [];
  for (const reg of unitRegions(unit)) {
    if (!cache.has(reg)) cache.set(reg, await worldBankRegion(env, reg, opts));
    list.push(...cache.get(reg));
  }
  return deliverNotices(env, unit, list, opts.max || (FEED[unit.plan] || FEED.free).per_day);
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
    const r = await (opts.fetch || fetch)(url, { headers: { "User-Agent": "DeskOS/1.2 (+https://deskos.bidfold.workers.dev)" }, cf: { cacheTtl: 3600 } });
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
