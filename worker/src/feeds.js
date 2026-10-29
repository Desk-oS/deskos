// Real signals: open World Bank procurement notices (public API, no key).
// One request per region per day, cached in D1 (feed_cache), so the daily cron stays far inside the
// 50-subrequest limit no matter how many desks exist.
import { REGIONS } from "./catalog.js";
import { clip, nowIso, today } from "./lib.js";

const WB = "https://search.worldbank.org/api/v2/procnotices";
const FIELDS = "id,notice_type,noticedate,submission_deadline_date,project_ctry_code,project_ctry_name,project_name,bid_description,procurement_method_name,contact_organization,contact_email,contact_name";
const SKIP_TYPES = /contract award/i;

export function noticeUrl(id) {
  return `https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(id)}`;
}

function parseNoticeDate(s) {
  const t = Date.parse(String(s || "").replace(/-/g, " "));
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : "";
}

export function mapNotice(n) {
  const deadline = String(n.submission_deadline_date || "").slice(0, 10);
  return {
    ext_id: clip(n.id, 40),
    title: clip(n.bid_description || n.project_name || "World Bank procurement notice", 300),
    org: clip(n.contact_organization || n.project_name || "", 200),
    country: clip(n.project_ctry_name || "", 80),
    cc: clip(n.project_ctry_code || "", 4).toUpperCase(),
    kind: clip(n.notice_type || "", 80),
    method: clip(n.procurement_method_name || "", 80),
    deadline,
    published: parseNoticeDate(n.noticedate),
    url: noticeUrl(n.id),
    contact: clip([n.contact_name, n.contact_email].filter(Boolean).join(" · "), 200),
  };
}

// Fetches (or reads from cache) the latest open notices for a region. Returns [] on any failure.
export async function regionNotices(env, region, opts = {}) {
  const reg = REGIONS[region];
  if (!reg) return [];
  const key = `wb:${region}:${today()}`;
  const cached = await env.DB.prepare("SELECT v FROM feed_cache WHERE k = ?").bind(key).first();
  if (cached) { try { return JSON.parse(cached.v); } catch { /* refetch */ } }
  if (opts.cacheOnly) return [];
  const codes = Object.keys(reg.countries).join("^");
  const url = `${WB}?format=json&rows=100&srt=noticedate&order=desc&fl=${FIELDS}&project_ctry_code=${codes}`;
  let list = [];
  try {
    const fetcher = opts.fetch || fetch;
    const r = await fetcher(url, { headers: { "User-Agent": "DeskOS/1.0 (+https://deskos.deskos.workers.dev)" }, cf: { cacheTtl: 3600 } });
    if (!r.ok) throw new Error(`World Bank API HTTP ${r.status}`);
    const d = await r.json();
    const day = today();
    list = (d.procnotices || [])
      .filter((n) => n && n.id && !SKIP_TYPES.test(n.notice_type || ""))
      .map(mapNotice)
      .filter((n) => !n.deadline || n.deadline >= day);
  } catch (er) {
    console.error("worldbank", er && er.message);
    return [];
  }
  await env.DB.prepare("INSERT INTO feed_cache (k, v, fetched_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, fetched_at = excluded.fetched_at")
    .bind(key, JSON.stringify(list), nowIso()).run();
  return list;
}

export function keywordList(s) {
  return String(s || "").toLowerCase().split(/[,;\n]+/).map((x) => x.trim()).filter((x) => x.length >= 3).slice(0, 30);
}

// Which notices a desk should get: own country on free, whole region on Pro; Pro keyword filter if set.
export function noticesForUnit(unit, notices) {
  const pro = unit.plan === "pro";
  const kws = pro ? keywordList(unit.keywords) : [];
  return notices.filter((n) => {
    if (!pro && n.cc !== unit.country_code) return false;
    if (!kws.length) return true;
    const hay = `${n.title} ${n.org} ${n.kind} ${n.method}`.toLowerCase();
    return kws.some((k) => hay.includes(k));
  });
}

// Inserts up to `max` new notices into a desk. Returns how many were new.
export async function deliverNotices(env, unit, notices, max = 15) {
  const pick = noticesForUnit(unit, notices).slice(0, max);
  if (!pick.length) return 0;
  const at = nowIso();
  const res = await env.DB.batch(pick.map((n) => env.DB.prepare(
    "INSERT OR IGNORE INTO signals (unit_id, source, ext_id, title, org, country, kind, deadline, url, contact, created_at) VALUES (?, 'worldbank', ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(unit.unit_id, n.ext_id, n.title, n.org, n.country, [n.kind, n.method].filter(Boolean).join(" · "), n.deadline, n.url, n.contact, at)));
  return res.reduce((s, r) => s + Number((r.meta && r.meta.changes) || 0), 0);
}
