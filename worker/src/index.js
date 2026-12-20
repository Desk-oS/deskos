// Bidfold Worker: public site, buyer desks, owner console, Whop webhook, daily cycle and mail drain.
// Honest by construction: the only automatic signals are real open tenders from public sources (harvest/harvest.py); AI scoring only runs on
// the buyer's own key; leads come from public OpenStreetMap listings.
import { AI_PROVIDERS, ALL_IN_ONE, BRAND, DESKS, ENTITLEMENTS, FEED, PLAN_RANK, PLANS, PRODUCTS, REGIONS, SELLABLE, SIGNAL_LIMIT, SOURCES, VERSION, atLeast, can, countryName, regionOf, sourceShort } from "./catalog.js";
import { makeCalc } from "./calc.js";
import { serveVideoAsset } from "./media.js";
import { calcApp, consoleApp, deskApp, helpApp, siteApp } from "./client.js";
import { AiError, scoreSignals, testKey } from "./ai.js";
import { BYOK_SOURCES, cleanRegions, cleanSources, countryNotices, deliverAll, deliverByok, deliverOne, harvestCounts, harvestState, regionNotices, removeUnitSourceKey, saveUnitSourceKey, testByokKey, unitRegions, unitSourceKeys, unitSources } from "./feeds.js";
import { guideBlocks, guideMarkdown, guideTitle } from "./guides.js";
import { hunt, huntPairs, replenish } from "./hunt.js";
import {
  audit, clientIp, clip, deskKey, getCookie, hmacHex, html, isEmail, json, maskKey, meterAdd, meterGet, meterTake,
  nowIso, openSecret, publicUrl, safeEqual, sealSecret, setCookie, signLicence, text, today, verifyLicence,
} from "./lib.js";
import * as mail from "./mail.js";
import { checkReplies, firstTouch, mailOpts, queueFirstTouches, sendDeskLink, unsubscribeUrl } from "./outreach.js";
import {
  FAVICON_SVG, adminLoginPage, adminShell, calculatorsIndex, calculatorsPage, deskPage, freeHub, freePage, guidePage, guidesIndex, landingPage, linkProblemPage, lostPage, messagePage, orderPage, plansPage, startPage, sourcesPage, tendersCountry, tendersIndex, termsPage,
} from "./pages.js";
import { FREE_PAGES } from "./free.js";
import { AWARD_COUNTRIES, awardStats, awardsCountry, awardsFor, awardsIndex, comparePage, countrySummary, noticeBids } from "./awards.js";
import { buildPdf } from "./pdf.js";
import {
  checkSubToken, checkoutUrl, confirmSub, createOrder, deliver, findWhopIdentity, hasFinalReversal, leaveSub, orderFromRequest, orderLink, packFile, packList, packType,
  rememberWhopIdentities, resolveProduct, saveIntake, savePaymentReversal, sendOrderEmail, subscribe, webhookEmail, webhookMetas, webhookPeriodEnd, webhookPlanId, weeklyDigests,
} from "./shop.js";

// ---------------------------------------------------------------- limits (quota budget, see docs/QUOTA.md)
export const CAPS = {
  signups_day: 60, signups_ip_day: 5, lost_ip_day: 5, login_fail_ip_day: 10,
  hunts_manual_day: 3, ai_calls_day: 300, ai_calls_unit_day: 20, digests_day: 40,
  cron_ai_units: 15, signal_adds_unit_day: 50, relinks_unit_day: 3, subscribes_ip_day: 5, intakes_order_day: 10,
};

const PAID_PLANS = Object.keys(PLANS).filter((id) => id !== "free");
const AUTO_SCORE_PLANS = Object.keys(PLANS).filter((id) => can(id, "auto_score"));
const DIGEST_PLANS = Object.keys(PLANS).filter((id) => can(id, "digest"));
const planMarks = (plans) => plans.map(() => "?").join(",");
const POST_ONLY_ADMIN_ROUTES = new Set([
  "cycle", "units/create", "units/link", "units/update", "units/delete", "replies/done",
  "hunt/replenish", "leads/hunt", "leads/add", "leads/status", "outreach/queue", "outreach/preview",
  "mail/drain", "mail/resume", "dnc", "orders/deliver", "orders/status", "orders/resend",
  "rails/save", "content/save", "content/status", "content/delete",
]);

// Browser scripts are served from function source. If a bundler ever wraps functions in esbuild's
// __name() helper (wrangler's keep_names), that call would not exist in the browser; this shim keeps it harmless.
const NAME_SHIM = "var __name = function (f) { return f; };\n";
const STATIC_JS = {
  "/static/site.js": () => `${NAME_SHIM}(${siteApp.toString()})();`,
  "/static/desk.js": () => `${NAME_SHIM}(${deskApp.toString()})((${makeCalc.toString()})());`,
  "/static/console.js": () => `${NAME_SHIM}(${consoleApp.toString()})();`,
  "/static/calc.js": () => `${NAME_SHIM}(${calcApp.toString()})((${makeCalc.toString()})());`,
  "/static/help.js": () => `${NAME_SHIM}(${helpApp.toString()})();`,
};

// ---------------------------------------------------------------- helpers
function configured(env) {
  return Boolean(
    env.DESKOS_LICENSE_SECRET && String(env.DESKOS_LICENSE_SECRET).length >= 24 &&
    env.DESKOS_ADMIN_TOKEN && String(env.DESKOS_ADMIN_TOKEN).length >= 24 &&
    env.DESKOS_OWNER_PASSWORD && String(env.DESKOS_OWNER_PASSWORD).length >= 16
  );
}
async function readJson(request) {
  const t = await request.text();
  if (t.length > 64 * 1024) throw new Error("too large");
  if (!t) return {};
  try { return JSON.parse(t); } catch { return {}; }
}
function newId(prefix) {
  const a = "abcdefghjkmnpqrstuvwxyz23456789";
  const b = crypto.getRandomValues(new Uint8Array(10));
  return `${prefix}-${[...b].map((x) => a[x % a.length]).join("")}`;
}
async function deskLink(env, unit) {
  return `${publicUrl(env)}/os/${unit.unit_id}?k=${await deskKey(env.DESKOS_LICENSE_SECRET, unit.unit_id, unit.access_ver)}`;
}
export function unitView(u, opts = {}) {
  return {
    unit_id: u.unit_id, firm_name: u.firm_name, email: u.email, desk: u.desk, country_code: u.country_code, country_name: countryName(u.country_code),
    region: regionOf(u.country_code), regions: unitRegions(u), sources: opts.sources || [], max_regions: (FEED[u.plan] || FEED.free).regions, per_day: (FEED[u.plan] || FEED.free).per_day, city: u.city, plan: u.plan,
    licence_expires: u.plan !== "free" ? u.licence_expires : "", assets: u.assets, keywords: u.keywords,
    digest_on: Boolean(u.digest_on), ai_provider: u.ai_provider, ai_configured: Boolean(u.ai_key_sealed), ai_key_hint: opts.hint || (u.ai_key_sealed ? "saved" : ""),
    feed: Boolean(DESKS[u.desk] && DESKS[u.desk].feed), suspended: Boolean(u.suspended), last_seen: u.last_seen, created_at: u.created_at,
    paid: u.plan !== "free", plan_rank: PLAN_RANK[u.plan] || 0,
    caps: Object.fromEntries(Object.keys(ENTITLEMENTS).map((name) => [name, can(u.plan, name)])),
  };
}
async function signalsOf(env, unitId, limit = 200) {
  return (await env.DB.prepare("SELECT id, source, title, org, country, kind, deadline, url, contact, notes, score, score_why, next_step, scored_by, status, created_at FROM signals WHERE unit_id = ? ORDER BY (deadline = '') ASC, deadline ASC, id DESC LIMIT ?").bind(unitId, limit).all()).results || [];
}

function paidPlan(plan) {
  return plan !== "free" && Boolean(PLANS[plan] && FEED[plan]);
}
function isDuplicateDeskError(error) {
  return /UNIQUE constraint failed: units\.email, units\.desk/i.test(String(error && error.message || error));
}
async function readPending(env, email) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(`pending_pro:${email}`).first();
  if (!row) return null;
  try {
    const value = JSON.parse(row.v);
    return { plan: String(value.plan || "pro"), expires: String(value.expires || "") };
  } catch { return null; }
}
async function savePending(env, email, plan, expires) {
  if (!paidPlan(plan) || !Number.isFinite(Date.parse(expires))) throw new Error("Invalid pending plan");
  const current = await readPending(env, email);
  if (current && paidPlan(current.plan) && Date.parse(current.expires) > Date.now() && PLAN_RANK[current.plan] > PLAN_RANK[plan]) return;
  await env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at")
    .bind(`pending_pro:${email}`, JSON.stringify({ plan, expires }), nowIso()).run();
}
async function clearPending(env, email, plan) {
  const row = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(`pending_pro:${email}`).first();
  if (!row) return;
  let current = "pro";
  try { current = String(JSON.parse(row.v).plan || "pro"); } catch { /* legacy/invalid rows are Pro */ }
  if (current === plan) await env.DB.prepare("DELETE FROM settings WHERE k = ?").bind(`pending_pro:${email}`).run();
}

// Creates a desk (owner, sign-up or purchase). Tender desks get today's real notices at once.
export async function createUnit(env, p) {
  const desk = DESKS[p.desk] ? p.desk : "";
  const cc = String(p.country_code || "").toUpperCase();
  const region = regionOf(cc);
  const firm = clip(p.firm_name, 120);
  const email = String(p.email || "").trim().toLowerCase();
  if (!desk) throw new Error("Choose a desk.");
  if (!region) throw new Error("Choose a country from the list.");
  if (firm.length < 2) throw new Error("Enter your firm name.");
  if (!isEmail(email)) throw new Error("Enter a valid email address.");
  const at = nowIso();
  const unit = { unit_id: newId(desk.split("_")[0]), firm_name: firm, email, desk, country_code: cc, region, city: clip(p.city, 80), assets: clip(p.assets, 3000), keywords: clip(p.keywords, 500), plan: "free", licence_key: "", licence_expires: "", access_ver: 1, source: p.source || "owner", created_at: at };
  try {
    await env.DB.prepare("INSERT INTO units (unit_id, firm_name, email, desk, country_code, region, city, assets, keywords, plan, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'free', ?, ?, ?)")
      .bind(unit.unit_id, unit.firm_name, unit.email, unit.desk, unit.country_code, unit.region, unit.city, unit.assets, unit.keywords, unit.source, at, at).run();
  } catch (error) {
    if (!isDuplicateDeskError(error)) throw error;
    const duplicate = new Error("A desk with this email already exists for that desk type.");
    duplicate.code = "DUPLICATE_DESK";
    throw duplicate;
  }
  // A purchase that arrived before the desk existed. Complete remains pending so every
  // current and future desk for this customer receives the all-in-one package.
  const pendingRow = await env.DB.prepare("SELECT v FROM settings WHERE k = ?").bind(`pending_pro:${email}`).first();
  if (pendingRow) {
    let pending = null;
    try { pending = JSON.parse(pendingRow.v); } catch { /* invalid rows are removed below */ }
    const plan = String(pending && pending.plan || "pro");
    const expires = String(pending && pending.expires || "");
    const active = paidPlan(plan) && Date.parse(expires) > Date.now();
    if (active) await grantPlan(env, unit, plan, expires, "pending purchase");
    if (!(active && plan === "complete")) await env.DB.prepare("DELETE FROM settings WHERE k = ?").bind(`pending_pro:${email}`).run();
  }
  if (DESKS[desk].feed) {
    const fresh = await env.DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(unit.unit_id).first();
    await deliverOne(env, fresh, { fetch: p.fetch, days: 7 }).catch(() => 0);
  }
  await audit(env.DB, "DESK_CREATED", unit.unit_id, `${desk} ${cc} via ${unit.source}`);
  return env.DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(unit.unit_id).first();
}

async function grantPlan(env, unit, plan, expires, why) {
  if (!paidPlan(plan)) throw new Error("Unknown paid plan");
  if (!Number.isFinite(Date.parse(expires))) throw new Error("Invalid licence expiry");
  const key = await signLicence(env.DESKOS_LICENSE_SECRET, unit.unit_id, plan, expires);
  await env.DB.prepare("UPDATE units SET plan = ?, licence_key = ?, licence_expires = ?, updated_at = ? WHERE unit_id = ?").bind(plan, key, expires, nowIso(), unit.unit_id).run();
  await audit(env.DB, plan === "pro" ? "PRO_GRANTED" : "PLAN_GRANTED", unit.unit_id, `${why}: ${plan} until ${expires.slice(0, 10)}`);
  return key;
}
async function grantPro(env, unit, expires, why) {
  return grantPlan(env, unit, "pro", expires, why);
}

// ---------------------------------------------------------------- owner auth
async function adminSession(env, request) {
  const c = getCookie(request, "dk_admin");
  const m = /^(\d{10})\.([0-9a-f]{64})$/.exec(c);
  if (!m || Number(m[1]) * 1000 < Date.now()) return false;
  return safeEqual(m[2], await hmacHex(env.DESKOS_LICENSE_SECRET, `admin|${m[1]}`));
}
async function isAdmin(env, request) {
  const given = request.headers.get("X-Bidfold-Admin-Token") || request.headers.get("X-DeskOS-Admin-Token") || (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (given) return safeEqual(given, env.DESKOS_ADMIN_TOKEN);
  if (!(await adminSession(env, request))) return false;
  return request.method === "GET" || request.headers.get("X-Requested-With") === "deskos-console";
}

// ---------------------------------------------------------------- desk auth
async function deskUnit(env, request, unitId) {
  const c = getCookie(request, "dk_desk");
  const i = c.lastIndexOf(".");
  if (i < 0 || c.slice(0, i) !== unitId) return null;
  const u = await env.DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(unitId).first();
  if (!u || u.suspended) return null;
  if (!(await safeEqual(c.slice(i + 1), await deskKey(env.DESKOS_LICENSE_SECRET, u.unit_id, u.access_ver)))) return null;
  return u;
}

// ---------------------------------------------------------------- Whop
async function verifyWhop(request, raw, env) {
  try {
    const secret = String(env.WHOP_WEBHOOK_SECRET || "");
    const id = request.headers.get("webhook-id"), ts = request.headers.get("webhook-timestamp"), sig = request.headers.get("webhook-signature") || "";
    if (!secret || !id || id.length > 200 || !ts || !sig || !Number.isFinite(Number(ts))) return false;
    if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
    // Current Whop ws_ secrets are UTF-8 exactly as supplied; standard whsec_ secrets are base64.
    const keyBytes = secret.startsWith("whsec_") ? Uint8Array.from(atob(secret.slice(6)), (c) => c.charCodeAt(0)) : new TextEncoder().encode(secret);
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${raw}`)));
    const expected = btoa(String.fromCharCode(...mac));
    for (const part of sig.split(" ")) { const v = part.split(",")[1]; if (v && (await safeEqual(v, expected))) return true; }
  } catch { return false; }
  return false;
}

const WEBHOOK_CLAIM_PREFIX = "webhook_claim:";
const WEBHOOK_CLAIM_STALE_MS = 15 * 60 * 1000;
async function releaseClaim(env, claim) {
  if (claim && claim.key) await env.DB.prepare("DELETE FROM settings WHERE k = ? AND v = ?").bind(claim.key, claim.value).run();
}
async function claimWebhook(env, hookId) {
  const key = WEBHOOK_CLAIM_PREFIX + hookId;
  for (let attempt = 0; attempt < 2; attempt++) {
    const value = JSON.stringify({ token: newId("claim"), at: Date.now() });
    const inserted = await env.DB.prepare("INSERT OR IGNORE INTO settings (k, v, updated_at) VALUES (?, ?, ?)").bind(key, value, nowIso()).run();
    if (Number(inserted.meta && inserted.meta.changes)) return { key, value };
    if (await env.DB.prepare("SELECT 1 AS x FROM webhooks WHERE webhook_id = ?").bind(hookId).first()) return { replay: true };
    const row = await env.DB.prepare("SELECT v, updated_at FROM settings WHERE k = ?").bind(key).first();
    const stale = row && Date.parse(row.updated_at || 0) < Date.now() - WEBHOOK_CLAIM_STALE_MS;
    if (stale && attempt === 0) {
      const removed = await env.DB.prepare("DELETE FROM settings WHERE k = ? AND v = ?").bind(key, row.v).run();
      if (Number(removed.meta && removed.meta.changes)) continue;
    }
    return { busy: true };
  }
  return { busy: true };
}

const WEBHOOK_PAYMENT_PREFIX = "webhook_payment:";
async function claimPayment(env, paymentId, details) {
  const key = WEBHOOK_PAYMENT_PREFIX + paymentId;
  for (let attempt = 0; attempt < 2; attempt++) {
    const value = JSON.stringify({ status: "processing", token: newId("payment"), at: Date.now(), ...details });
    const inserted = await env.DB.prepare("INSERT OR IGNORE INTO settings (k, v, updated_at) VALUES (?, ?, ?)").bind(key, value, nowIso()).run();
    if (Number(inserted.meta && inserted.meta.changes)) return { claimed: { key, value } };
    const row = await env.DB.prepare("SELECT v, updated_at FROM settings WHERE k = ?").bind(key).first();
    if (!row) continue;
    let state = {};
    try { state = JSON.parse(row.v); } catch { /* treated as an old, incomplete claim */ }
    if (state.status === "done") return { done: true };
    const stale = Date.parse(row.updated_at || 0) < Date.now() - WEBHOOK_CLAIM_STALE_MS;
    if (stale && attempt === 0) {
      const removed = await env.DB.prepare("DELETE FROM settings WHERE k = ? AND v = ?").bind(key, row.v).run();
      if (Number(removed.meta && removed.meta.changes)) continue;
    }
    return { busy: true };
  }
  return { busy: true };
}

export async function handleWhop(env, ctx, request, raw) {
  if (!env.WHOP_WEBHOOK_SECRET) return json({ ok: false, error: "webhook not configured" }, 503);
  if (raw.length > 64 * 1024) return json({ ok: false, error: "webhook too large" }, 413);
  if (!(await verifyWhop(request, raw, env))) return json({ ok: false, error: "bad signature" }, 401);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "bad json" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, error: "bad json" }, 400);
  const hookId = request.headers.get("webhook-id");
  if (await env.DB.prepare("SELECT 1 AS x FROM webhooks WHERE webhook_id = ?").bind(hookId).first()) return json({ ok: true, replay: true });
  const claim = await claimWebhook(env, hookId);
  if (claim.replay) return json({ ok: true, replay: true });
  if (claim.busy) return json({ ok: false, error: "webhook is already being processed; retry" }, 409, { "Retry-After": "30" });
  // The previous worker may have committed between the first read and our claim.
  if (await env.DB.prepare("SELECT 1 AS x FROM webhooks WHERE webhook_id = ?").bind(hookId).first()) {
    await releaseClaim(env, claim);
    return json({ ok: true, replay: true });
  }
  try {
    return await processWhop(env, ctx, request, raw, body, hookId, claim);
  } catch (error) {
    await Promise.allSettled([releaseClaim(env, claim.payment), releaseClaim(env, claim)]);
    console.error("bidfold webhook failed; claims released for retry", error && error.stack);
    return json({ ok: false, error: "webhook processing failed; retry" }, 500);
  }
}

const MEMBERSHIP_STATE_PREFIX = "whop_membership_state:";
async function staleMembershipUpdate(env, d, event) {
  if (!/^membership[._](?:updated|cancel_at_period_end_changed|went_valid|went_invalid|activated|deactivated|cancelled|canceled)$/.test(event)) return false;
  const id = String(d.id || d.membership_id || "").trim();
  const source = Date.parse(d.updated_at || "");
  if (!id || id.length > 200 || !Number.isFinite(source)) return false;
  const at = new Date(source).toISOString();
  // updated_at is the source timestamp for this prefix. The conditional upsert accepts retries of
  // the same event but rejects an older delivery after a newer state has already been recorded.
  const result = await env.DB.prepare(`INSERT INTO settings (k, v, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at
    WHERE settings.updated_at <= excluded.updated_at`)
    .bind(MEMBERSHIP_STATE_PREFIX + id, JSON.stringify({ status: String(d.status || "").toLowerCase(), source_updated_at: at }), at).run();
  return Number(result.meta && result.meta.changes) === 0;
}

function accessExpiry(d, event, currentExpiry = 0) {
  const periodEnd = webhookPeriodEnd(d);
  if (periodEnd && Date.parse(periodEnd) > Date.now()) return periodEnd;
  const now = Date.now();
  // A membership update without a period end must not shorten an existing paid period. A successful
  // renewal payment without one extends the current paid-through date rather than restarting at now.
  if (event === "membership.updated" && currentExpiry > now) return new Date(currentExpiry).toISOString();
  const base = event === "payment.succeeded" ? Math.max(now, Number.isFinite(currentExpiry) ? currentExpiry : 0) : now;
  return new Date(base + 35 * 864e5).toISOString();
}

async function processWhop(env, ctx, request, raw, body, hookId, claim) {
  const event = String(body.type || body.action || body.event || "").toLowerCase();
  const d = body.data && typeof body.data === "object" ? body.data : {};
  let email = webhookEmail(d);
  const planId = webhookPlanId(d);
  const meta = Object.assign({}, ...webhookMetas(d).reverse()); // first metadata source wins, as in resolveProduct
  const membershipStatus = String(d.status || "").toLowerCase();
  const membershipEvent = /^membership[._](?:updated|cancel_at_period_end_changed|went_valid|went_invalid|activated|deactivated|cancelled|canceled)$/.test(event);
  const membershipUpdate = event === "membership.updated" || event === "membership.cancel_at_period_end_changed";
  const hasMembershipTimestamp = membershipEvent && Number.isFinite(Date.parse(d.updated_at || ""));
  const eventPeriodEnd = webhookPeriodEnd(d);
  const hasFuturePeriodEnd = Boolean(membershipEvent && eventPeriodEnd && Date.parse(eventPeriodEnd) > Date.now());
  const cancelAtPeriodEnd = d.cancel_at_period_end === true || String(d.cancel_at_period_end || "").toLowerCase() === "true";
  const nestedMembershipStatus = String((d.membership && d.membership.status) || (d.payment && d.payment.membership && d.payment.membership.status) || "").toLowerCase();
  const financialEvent = /^(?:refund[._](?:created|updated)|dispute[._](?:created|updated)|chargeback[._](?:created|updated)|payment[._]refunded)$/.test(event);
  const financialStatus = String(d.substatus || d.status || "").toLowerCase();
  const financialFinal = financialEvent && (event === "payment.refunded"
    ? !["pending", "requires_action", "failed", "canceled", "cancelled", "open"].includes(financialStatus)
    : /^refund[._]/.test(event) ? financialStatus === "succeeded" : ["lost", "prevented"].includes(financialStatus));
  const membershipGrants = ["active", "trialing", "completed"].includes(membershipStatus);
  const membershipEnds = ["canceled", "cancelled", "expired"].includes(membershipStatus);
  // Whop documents past_due as a grace state. Setting cancel_at_period_end on a past-due
  // membership is the exception: Whop ends that access immediately. Active/trialing memberships
  // with the flag keep access until the authoritative current_period_end.
  const pastDueEnds = membershipUpdate && membershipStatus === "past_due" && cancelAtPeriodEnd;
  const activate = /^(?:payment[._]succeeded|membership[._](?:went_valid|activated))$/.test(event)
    || (membershipUpdate && membershipGrants && !pastDueEnds);
  // Financial events are accounting evidence, not proof that access ended. Membership state is
  // authoritative; a nested canceled/expired state in a final reversal is also explicit evidence.
  const deactivate = /^(?:membership[._](?:went_invalid|deactivated|cancelled|canceled))$/.test(event)
    || (membershipUpdate && (membershipEnds || pastDueEnds))
    || (financialFinal && ["canceled", "cancelled", "expired"].includes(nestedMembershipStatus));
  const record = (unitId, note) => {
    const at = nowIso();
    const ops = [
      env.DB.prepare("INSERT OR IGNORE INTO webhooks (webhook_id, unit_id, event, processed_at) VALUES (?, ?, ?, ?)").bind(hookId, unitId || "", event.slice(0, 60), at),
      env.DB.prepare("INSERT INTO audit (at, event, unit_id, detail) VALUES (?, 'WHOP', ?, ?)").bind(at, unitId || "", clip(`${event} ${email} plan=${planId} ${note}`, 300)),
      env.DB.prepare("DELETE FROM settings WHERE k = ? AND v = ?").bind(claim.key, claim.value),
    ];
    if (claim.payment) {
      let done = claim.payment.value;
      try { done = JSON.stringify({ ...JSON.parse(claim.payment.value), status: "done", processed_at: at }); } catch { /* retain the original value */ }
      ops.push(env.DB.prepare("UPDATE settings SET v = ?, updated_at = ? WHERE k = ? AND v = ?").bind(done, at, claim.payment.key, claim.payment.value));
    }
    return env.DB.batch(ops);
  };
  if (!activate && !deactivate && !financialEvent && !membershipUpdate) { await record("", "ignored event"); return json({ ok: true, ignored: event || "unknown event" }); }
  // Refunds/disputes carry their own ID and may omit plan and customer fields. Match both the
  // original one-time reference and the prefixed subscription reference before resolving a product.
  const payRef = String((d.payment && d.payment.id) || d.payment_id || (event === "payment.refunded" ? d.id : "") || "");
  const refundOrder = financialEvent && payRef ? await env.DB.prepare("SELECT * FROM orders WHERE whop_ref = ? OR substr(whop_ref, instr(whop_ref, ':') + 1) = ? ORDER BY created_at DESC LIMIT 1").bind(payRef, payRef).first() : null;
  const payloadEmail = email;
  if (!email && refundOrder) email = String(refundOrder.email || "").trim().toLowerCase();
  // An order matched by payment ID is strong evidence, but it must not let a payload for another
  // customer close that order. This also protects orders created before identity learning existed.
  if (refundOrder && payloadEmail && refundOrder.email && payloadEmail !== String(refundOrder.email).trim().toLowerCase()) {
    await savePaymentReversal(env, d, event, { reversalId: d.id || hookId, paymentId: payRef, product: refundOrder.product, email: payloadEmail, final: financialFinal });
    await record(refundOrder.unit_id, "ignored: reversal customer and order email do not match");
    return json({ ok: true, ignored: "customer mismatch" });
  }
  const product = (refundOrder && refundOrder.product) || resolveProduct(env, d, !financialEvent);
  const identity = product ? await findWhopIdentity(env, d, event, product) : null;
  if (identity && email && identity.email && identity.email !== email) {
    await record(identity.unit_id, "ignored: webhook identity and customer email do not match");
    return json({ ok: true, ignored: "customer mismatch" });
  }
  if (!email && identity) email = String(identity.email || "").trim().toLowerCase();
  if (!product) {
    if (financialEvent) await savePaymentReversal(env, d, event, { reversalId: d.id || hookId, paymentId: payRef, orderId: refundOrder && refundOrder.order_id, email, final: financialFinal });
    await record("", "not a Bidfold plan or matched payment");
    return json({ ok: true, ignored: "plan" });
  }
  let unit = null;
  const linkedUnitId = meta.unit_id || (identity && identity.unit_id) || "";
  if (linkedUnitId) unit = await env.DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(String(linkedUnitId)).first();
  if (!email && unit) email = unit.email;
  if (unit && email && unit.email !== email) {
    await record(unit.unit_id, "ignored: linked desk and customer email do not match");
    return json({ ok: true, ignored: "customer mismatch" });
  }
  if (await staleMembershipUpdate(env, d, event)) {
    await record(unit && unit.unit_id, "ignored: stale membership.updated");
    return json({ ok: true, ignored: "stale membership.updated" });
  }
  if (!activate && !deactivate && !financialEvent) {
    await record(unit && unit.unit_id, `ignored: membership.updated status=${membershipStatus || "unknown"}`);
    return json({ ok: true, ignored: event, status: membershipStatus });
  }
  let purchaseUnits = [];
  if (email && product === "complete") {
    // Complete covers every desk for the verified customer, even when metadata names one desk.
    purchaseUnits = (await env.DB.prepare("SELECT * FROM units WHERE email = ? ORDER BY created_at").bind(email).all()).results || [];
    if (!unit) unit = purchaseUnits[0] || null;
  } else {
    if (!unit && email) unit = await env.DB.prepare("SELECT * FROM units WHERE email = ? ORDER BY created_at DESC LIMIT 1").bind(email).first();
    purchaseUnits = unit ? [unit] : [];
  }
  await rememberWhopIdentities(env, d, event, { email, product, unitId: unit ? unit.unit_id : "" });
  let reversalOrder = refundOrder && refundOrder.product === product ? refundOrder : null;
  if (financialEvent && !reversalOrder && email && (product === "bid_desk" || product === "complete")) {
    reversalOrder = await env.DB.prepare("SELECT * FROM orders WHERE product = ? AND email = ? AND status != 'cancelled' ORDER BY created_at DESC LIMIT 1").bind(product, email).first();
  }
  if (financialEvent) {
    await savePaymentReversal(env, d, event, { reversalId: d.id || hookId, paymentId: payRef, orderId: reversalOrder && reversalOrder.order_id, product, email, final: financialFinal });
    // Pending/failed refunds and open/won disputes are recorded but cannot close an order or desk.
    // A final reversal of a recurring plan likewise leaves access alone unless membership says it ended.
    if (!financialFinal || (PRODUCTS[product].billing !== "one_time" && !deactivate)) {
      const note = `${product} reversal ${String(d.id || hookId).slice(0, 80)} status=${financialStatus || "unknown"} final=${financialFinal ? 1 : 0}; access unchanged`;
      await record((reversalOrder && reversalOrder.unit_id) || (unit && unit.unit_id), note);
      return json({ ok: true, product, reversal: true, final: financialFinal, status: financialStatus, access_unchanged: true, order_id: reversalOrder && reversalOrder.order_id });
    }
  }

  // A payment can arrive under several webhook IDs. Claim the payment itself before any grant,
  // order or email; the marker remains done after success and is released if processing fails.
  const paymentId = /^payment[._]succeeded$/.test(event) && (email || unit) ? String(d.id || "").trim() : "";
  if (paymentId) {
    if (paymentId.length > 200) {
      await record(unit && unit.unit_id, "ignored: payment id too long");
      return json({ ok: false, error: "invalid payment id" }, 400);
    }
    const paymentClaim = await claimPayment(env, paymentId, { product, unit_id: unit ? unit.unit_id : "" });
    if (paymentClaim.busy) {
      await releaseClaim(env, claim);
      return json({ ok: false, error: "payment is already being processed; retry" }, 409, { "Retry-After": "30" });
    }
    if (paymentClaim.done) {
      await record(unit && unit.unit_id, `duplicate payment ${paymentId}`);
      return json({ ok: true, replay: true, payment: true, created: false });
    }
    claim.payment = paymentClaim.claimed;
  }

  // ---- one-time services and the pack: an order per payment
  if (PRODUCTS[product].billing === "one_time") {
    const ref = String((d.payment && d.payment.id) || d.payment_id || (/^payment[._]/.test(event) ? d.id : "") || d.id || "");
    if (deactivate || financialFinal) {
      let target = reversalOrder;
      if (!target && ref) target = await env.DB.prepare("SELECT * FROM orders WHERE whop_ref = ? OR substr(whop_ref, instr(whop_ref, ':') + 1) = ? ORDER BY created_at DESC LIMIT 1").bind(ref, ref).first();
      if (!target && deactivate && email) target = await env.DB.prepare("SELECT * FROM orders WHERE product = ? AND email = ? AND status != 'cancelled' ORDER BY created_at DESC LIMIT 1").bind(product, email).first();
      const status = financialFinal ? "refunded" : "cancelled";
      const r = target ? await env.DB.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE order_id = ?").bind(status, nowIso(), target.order_id).run() : { meta: { changes: 0 } };
      const changed = Number(r.meta.changes) > 0;
      await record((target && target.unit_id) || (unit && unit.unit_id), `${product} ${status} (${changed ? "order closed" : "no matching order"})`);
      return json({ ok: true, product, refunded: financialFinal && changed, cancelled: !financialFinal && changed });
    }
    if (!/payment/.test(event)) { await record("", `${product}: membership event, the payment event carries the order`); return json({ ok: true, ignored: "membership event for a one-time product" }); }
    if (!email) { await record("", `${product}: no email`); return json({ ok: true, ignored: "no email" }); }
    const { order, created } = await createOrder(env, { product, email, unit_id: unit ? unit.unit_id : "", whop_ref: ref || `hook:${hookId}` });
    if (created) await sendOrderEmail(env, ctx, order);
    await record(unit && unit.unit_id, `${product} order ${order.order_id}${created ? "" : " (already recorded)"}`);
    return json({ ok: true, product, order_id: order.order_id, created });
  }

  // ---- Bid Desk and Complete: the purchased tier plus one running service order.
  if (product === "bid_desk" || product === "complete") {
    const open = email ? await env.DB.prepare("SELECT * FROM orders WHERE product = ? AND email = ? AND status NOT IN ('cancelled', 'refunded') ORDER BY created_at DESC LIMIT 1").bind(product, email).first() : null;
    if (deactivate) {
      let targetOrder = (refundOrder && refundOrder.product === product ? refundOrder : null) || reversalOrder || open;
      if (!targetOrder && email) targetOrder = await env.DB.prepare("SELECT * FROM orders WHERE product = ? AND email = ? AND status != 'cancelled' ORDER BY created_at DESC LIMIT 1").bind(product, email).first();
      const refunded = Boolean(targetOrder && (targetOrder.status === "refunded" || financialFinal || await hasFinalReversal(env, targetOrder.order_id)));
      const status = refunded ? "refunded" : "cancelled";
      if (targetOrder) await env.DB.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE order_id = ?").bind(status, nowIso(), targetOrder.order_id).run();
      let downgraded = 0;
      for (const target of purchaseUnits) {
        if (target.plan !== product) continue;
        const r = await env.DB.prepare("UPDATE units SET plan = 'free', licence_key = '', licence_expires = '', updated_at = ? WHERE unit_id = ? AND plan = ?").bind(nowIso(), target.unit_id, product).run();
        downgraded += Number(r.meta.changes || 0);
      }
      if (email) await clearPending(env, email, product);
      await record((targetOrder && targetOrder.unit_id) || (unit && unit.unit_id), `${product} ended: order ${status}, matching desks returned to free`);
      return json({ ok: true, cancelled: Boolean(targetOrder) && !refunded, refunded: Boolean(targetOrder) && refunded, downgraded });
    }
    if (!email) { await record(unit && unit.unit_id, `${product}: no email`); return json({ ok: true, ignored: "no email" }); }
    if (unit && PLAN_RANK[unit.plan] > PLAN_RANK[product]) {
      await record(unit.unit_id, `${product} ignored: ${unit.plan} already includes it`);
      return json({ ok: true, product, plan: unit.plan, already: true });
    }
    const currentPaidThrough = purchaseUnits.reduce((max, target) => Math.max(max, Date.parse(target.licence_expires || "") || 0), 0);
    const expires = accessExpiry(d, event, currentPaidThrough);
    let granted = 0;
    for (const target of purchaseUnits) {
      if (PLAN_RANK[target.plan] > PLAN_RANK[product]) continue;
      const currentExpiry = Date.parse(target.licence_expires || 0);
      if (target.plan === product) {
        if (currentExpiry === Date.parse(expires)) continue;
        if (!hasMembershipTimestamp && !hasFuturePeriodEnd) {
          if (event === "payment.succeeded" ? currentExpiry >= Date.parse(expires) : (currentExpiry > Date.now() + 30 * 864e5 || currentExpiry >= Date.parse(expires))) continue;
        }
      }
      await grantPlan(env, target, product, expires, `whop ${product} ${event}`);
      granted++;
    }
    if (!purchaseUnits.length) await savePending(env, email, product, expires);
    if (open) {
      await env.DB.prepare("UPDATE orders SET paid_until = ?, updated_at = ? WHERE order_id = ?").bind(expires, nowIso(), open.order_id).run();
      await record(unit && unit.unit_id, `${product} renewed ${open.order_id}`);
      return json({ ok: true, product, order_id: open.order_id, created: false, plan: product, granted });
    }
    const paymentRef = String(d.id || (d.payment && d.payment.id) || "");
    const { order, created } = await createOrder(env, { product, email, unit_id: unit ? unit.unit_id : "", whop_ref: paymentRef ? `${product}:${paymentRef}` : `${product}:${email}:${hookId}`, paid_until: expires });
    if (created) await sendOrderEmail(env, ctx, order, unit ? { deskLink: await deskLink(env, unit) } : { noDesk: true });
    await record(unit && unit.unit_id, `${product} started ${order.order_id}${created ? "" : " (already recorded)"}`);
    return json({ ok: true, product, order_id: order.order_id, created, plan: product, granted });
  }

  // ---- Pro: never let a lower-tier event downgrade Bid Desk or Complete.
  if (deactivate) {
    let downgraded = false;
    if (unit && unit.plan === "pro") {
      await env.DB.prepare("UPDATE units SET plan = 'free', licence_key = '', licence_expires = '', updated_at = ? WHERE unit_id = ? AND plan = 'pro'").bind(nowIso(), unit.unit_id).run();
      downgraded = true;
    }
    if (email) await clearPending(env, email, "pro");
    await record(unit && unit.unit_id, downgraded ? "Pro ended: desk returned to free" : "Pro event ignored: no matching Pro desk");
    return json({ ok: true, downgraded });
  }
  const currentExpiry = unit ? Date.parse(unit.licence_expires || 0) : 0;
  const expires = accessExpiry(d, event, currentExpiry);
  if (!unit) {
    if (!email) { await record("", "no email: nothing to upgrade"); return json({ ok: true, ignored: "no email" }); }
    await savePending(env, email, "pro", expires);
    await record("", "pending: no desk yet");
    if (mail.mailArmed(env)) {
      await mail.sendNow(env, ctx, { to: email, kind: "licence", ref: "pending", subject: "Thank you for buying Bidfold Pro: one step left", body: [
        "Hello,", "", "Thank you for buying Bidfold Pro. You are one step away from mornings without the tab-hunting.", "",
        `There is no desk for ${email} yet. Create one here with this same email address and it starts on Pro by itself:`, `${publicUrl(env)}/start`, "",
        "Questions: just reply to this email.", "", "Bidfold"].join("\n") }, mailOpts(env));
    }
    return json({ ok: true, pending: true });
  }
  if (PLAN_RANK[unit.plan] > PLAN_RANK.pro) {
    await record(unit.unit_id, `Pro ignored: ${unit.plan} is already higher`);
    return json({ ok: true, unit_id: unit.unit_id, plan: unit.plan, already: true });
  }
  if (unit.plan === "pro" && (currentExpiry === Date.parse(expires) || (!hasMembershipTimestamp && !hasFuturePeriodEnd && (event === "payment.succeeded" ? currentExpiry >= Date.parse(expires) : (currentExpiry > Date.now() + 30 * 864e5 || currentExpiry >= Date.parse(expires)))))) {
    await record(unit.unit_id, "already pro (duplicate event or unchanged period)");
    return json({ ok: true, unit_id: unit.unit_id, plan: "pro", already: true });
  }
  const key = await grantPro(env, unit, expires, `whop ${event}`);
  await record(unit.unit_id, "pro until " + expires.slice(0, 10));
  if (mail.mailArmed(env)) {
    await mail.sendNow(env, ctx, { to: unit.email, kind: "licence", ref: unit.unit_id, subject: "Your Bidfold Pro is active", body: [
      `Hello ${unit.firm_name} team,`, "", `Thank you for choosing Bidfold Pro. From tomorrow morning, the notices that match your work come to you. Your desk is on Pro until ${expires.slice(0, 10)}; each renewal extends it.`, "",
      `Open your desk: ${await deskLink(env, unit)}`, "", `Licence key (you only need it if the desk did not upgrade by itself; paste it in the Plan tab):`, key, "",
      "Questions: just reply to this email.", "", "Bidfold"].join("\n") }, mailOpts(env));
  }
  return json({ ok: true, unit_id: unit.unit_id, plan: "pro", expires });
}

// ---------------------------------------------------------------- daily cycle
export async function dailyCycle(env, opts = {}) {
  const out = { feed: {}, scored: 0, digests: 0, weekly: null, hunt: null, outreach: null, expired: 0, pruned: {} };
  const fetcher = opts.fetch;
  // 1. open tenders for tender desks, from the harvested notice table (World Bank fallback if the harvest is stale)
  out.feed = await deliverAll(env, { fetch: fetcher });
  // 2. keep each desk within its signal limit (feed items first; manual items are never auto-removed)
  for (const [plan, lim] of Object.entries(SIGNAL_LIMIT)) {
    const over = (await env.DB.prepare("SELECT s.unit_id, COUNT(*) AS n FROM signals s JOIN units u ON u.unit_id = s.unit_id WHERE u.plan = ? GROUP BY s.unit_id HAVING n > ?").bind(plan, lim).all()).results || [];
    for (const o of over) {
      await env.DB.prepare("DELETE FROM signals WHERE id IN (SELECT id FROM signals WHERE unit_id = ? AND source != 'manual' ORDER BY id ASC LIMIT ?)").bind(o.unit_id, Number(o.n) - lim).run();
    }
  }
  // 3. Paid tiers with automatic scoring: use the buyer's own key.
  const autoUnits = (await env.DB.prepare(`SELECT u.* FROM units u WHERE u.plan IN (${planMarks(AUTO_SCORE_PLANS)}) AND u.suspended = 0 AND u.ai_key_sealed != '' AND EXISTS (SELECT 1 FROM signals s WHERE s.unit_id = u.unit_id AND s.score IS NULL) LIMIT ?`).bind(...AUTO_SCORE_PLANS, CAPS.cron_ai_units).all()).results || [];
  for (const u of autoUnits) {
    if (!(await meterTake(env.DB, "ai_calls", CAPS.ai_calls_day))) break;
    try {
      const key = await openSecret(env.DESKOS_LICENSE_SECRET, u.ai_key_sealed);
      if (!key) continue;
      const r = await scoreSignals(env, u, key, { fetch: fetcher });
      out.scored += r.scored;
    } catch (er) { await audit(env.DB, "AUTO_SCORE_FAILED", u.unit_id, er.message); }
  }
  // 4. Paid tiers with digests: today's new notices.
  if (mail.mailArmed(env)) {
    const since = `${today()}T00:00:00`;
    const dig = (await env.DB.prepare(`SELECT u.*, COUNT(s.id) AS n FROM units u JOIN signals s ON s.unit_id = u.unit_id WHERE u.plan IN (${planMarks(DIGEST_PLANS)}) AND u.digest_on = 1 AND u.suspended = 0 AND s.source != 'manual' AND s.created_at >= ? GROUP BY u.unit_id LIMIT ?`).bind(...DIGEST_PLANS, since, CAPS.digests_day).all()).results || [];
    for (const u of dig) {
      if (!(await meterTake(env.DB, "digest", CAPS.digests_day))) break;
      const items = (await env.DB.prepare("SELECT source, title, org, country, deadline, url, score FROM signals WHERE unit_id = ? AND source != 'manual' AND created_at >= ? ORDER BY (deadline = '') ASC, deadline ASC LIMIT 15").bind(u.unit_id, since).all()).results || [];
      const lines = items.map((s) => `- ${s.title}\n  ${[sourceShort(s.source), s.org, s.country, s.deadline && `deadline ${s.deadline}`, s.score !== null && s.score !== undefined && `score ${s.score}`].filter(Boolean).join(" · ")}\n  ${s.url}`);
      await mail.enqueue(env, { to: u.email, kind: "digest", ref: u.unit_id, subject: `${u.n} new open tender${u.n > 1 ? "s" : ""} for ${u.firm_name}`, body: [
        `Hello ${u.firm_name} team,`, "", `New open tenders in your Bidfold desk today${u.n > items.length ? ` (the ${items.length} closing soonest of ${u.n})` : ""}:`, "", ...lines, "", `Open your desk: ${await deskLink(env, u)}`, "",
        "To stop these emails, untick the digest box under Assets and keywords.", "", "Bidfold"].join("\n") });
      out.digests++;
    }
  }
  // 4b. the free Monday tender email: a small daily batch of subscribers whose week is up (drip, never a blast)
  out.weekly = await weeklyDigests(env, { fetch: fetcher }).catch((er) => ({ error: er.message }));
  // 5. keep the lead queue full (tender desks only): OpenStreetMap hunts in rotation, then award-lead enrichment.
  if (String(env.AUTO_HUNT || "on") === "on") {
    out.hunt = await replenish(env, { want: 250, hunts: 8, enrich: 12, fetch: fetcher }).catch((er) => ({ error: er.message }));
    const h = out.hunt || {};
    await audit(env.DB, "AUTO_HUNT", "", h.error ? `failed: ${h.error}` : `waiting ${h.waiting}/${h.want}; ${(h.hunts || []).length} hunts added ${h.added}; enrichment tried ${(h.enriched || {}).tried || 0} found ${(h.enriched || {}).found || 0}`);
  }
  // 6. outreach (v2) is queued in small batches on the 20-minute tick (D1 calls per invocation stay small)
  out.outreach = { reason: String(env.AUTO_OUTREACH || "off") === "on" ? "queued 3 at a time on the 20-minute tick (ramp 10/25/50 a day)" : "AUTO_OUTREACH is off" };
  // 7. Every lapsed paid tier returns to free and drops its stale licence material.
  const exp = await env.DB.prepare(`UPDATE units SET plan = 'free', licence_key = '', licence_expires = '', updated_at = ? WHERE plan IN (${planMarks(PAID_PLANS)}) AND licence_expires != '' AND licence_expires < ?`).bind(nowIso(), ...PAID_PLANS, nowIso()).run();
  out.expired = Number((exp.meta && exp.meta.changes) || 0);
  // 8. clean-up
  const old = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const r1 = await env.DB.prepare("DELETE FROM feed_cache WHERE fetched_at < ?").bind(old(3)).run();
  const r2 = await env.DB.prepare("DELETE FROM audit WHERE at < ?").bind(old(120)).run();
  const r3 = await env.DB.prepare("DELETE FROM meter WHERE day < ?").bind(old(40).slice(0, 10)).run();
  const r4 = await env.DB.prepare("UPDATE outbox SET body = '' WHERE status IN ('sent', 'failed') AND created_at < ? AND body != ''").bind(old(60)).run();
  const r5 = await env.DB.prepare("DELETE FROM outbox WHERE status IN ('sent', 'failed') AND created_at < ?").bind(old(365)).run();
  // Incomplete webhook claims are disposable. Completed webhook IDs and payment markers are not:
  // they are replay/idempotency and accounting-security records, so daily cleanup must not erase them.
  const r6 = await env.DB.prepare("DELETE FROM settings WHERE k LIKE ? AND updated_at < ?").bind(`${WEBHOOK_CLAIM_PREFIX}%`, old(1)).run();
  out.pruned = { feed_cache: r1.meta.changes, audit: r2.meta.changes, meter: r3.meta.changes, outbox_bodies: r4.meta.changes, outbox: r5.meta.changes, webhook_claims: r6.meta.changes };
  await env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES ('last_cycle', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at").bind(nowIso(), nowIso()).run();
  return out;
}

// ---------------------------------------------------------------- owner API
async function adminApi(env, ctx, request, url, path) {
  const route = path.slice("/api/".length);
  if (POST_ONLY_ADMIN_ROUTES.has(route) && request.method !== "POST") return json({ ok: false, error: "method not allowed" }, 405, { Allow: "POST" });
  if (!["GET", "POST"].includes(request.method)) return json({ ok: false, error: "method not allowed" }, 405, { Allow: "GET, POST" });
  const body = request.method === "POST" ? await readJson(request) : {};
  const DB = env.DB;
  switch (route) {
    case "meta":
      return json({ ok: true, desks: Object.values(DESKS).map((d) => [d.id, d.name]), countries: Object.values(REGIONS).flatMap((r) => Object.entries(r.countries)).map(([cc, n]) => [cc, n]).sort((a, b) => a[1].localeCompare(b[1])), plans: Object.values(PLANS).map((p) => [p.id, `${p.name} · ${p.price}`]) });
    case "overview": {
      const [u, l, m, a, lc, sig, sr] = await DB.batch([
        DB.prepare("SELECT plan, desk, COUNT(*) AS n FROM units GROUP BY plan, desk"),
        DB.prepare("SELECT status, COUNT(*) AS n FROM leads GROUP BY status"),
        DB.prepare("SELECT kind, status, COUNT(*) AS n FROM outbox WHERE created_at >= ? GROUP BY kind, status").bind(`${today()}T00:00:00`),
        DB.prepare("SELECT at, event, unit_id, detail FROM audit ORDER BY id DESC LIMIT 25"),
        DB.prepare("SELECT v FROM settings WHERE k = 'last_cycle'"),
        DB.prepare("SELECT COUNT(*) AS n FROM signals WHERE created_at >= ?").bind(`${today()}T00:00:00`),
        DB.prepare("SELECT source, last_run, last_ok, status, fetched, added, error FROM source_runs ORDER BY source"),
      ]);
      const hs = await harvestState(env);
      const hc = await harvestCounts(env);
      const desks = { total: 0, pro: 0, paid: 0 };
      for (const r of u.results) { desks.total += r.n; if (r.plan === "pro") desks.pro += r.n; if (r.plan !== "free") desks.paid += r.n; desks[r.desk] = (desks[r.desk] || 0) + r.n; }
      const leads = {};
      for (const r of l.results) leads[r.status] = r.n;
      const mt = {};
      for (const r of m.results) mt[`${r.kind} ${r.status}`] = r.n;
      const meters = (await DB.prepare("SELECT k, n FROM meter WHERE day = ?").bind(today()).all()).results.reduce((o, r) => ((o[r.k] = r.n), o), {});
      meters.signals_added = sig.results[0].n;
      return json({ ok: true, desks, leads: Object.keys(leads).length ? leads : { none: 0 }, mail_today: Object.keys(mt).length ? mt : { none: 0 }, meters, audit: a.results, last_cycle: lc.results[0] ? lc.results[0].v : "",
        harvest: { fresh: hs.fresh, age_hours: hs.age_hours, at: hs.last ? hs.last.at : "", total: hs.last ? hs.last.total : 0, pruned: hs.last ? hs.last.pruned : 0,
          sources: SOURCES.map((x) => { const r = sr.results.find((y) => y.source === x.id) || {}; return { id: x.id, name: x.short, status: r.status || (x.needs_key ? "needs_key" : "not run"), last_ok: r.last_ok || "", fetched: r.fetched || 0, added: r.added || 0, open: hc.source[x.id] || 0, error: r.error || "" }; }) } });
    }
    case "cycle":
      return json({ ok: true, result: await dailyCycle(env) });
    case "units": {
      const rows = (await DB.prepare("SELECT u.*, (SELECT COUNT(*) FROM signals s WHERE s.unit_id = u.unit_id) AS signals FROM units u ORDER BY created_at DESC LIMIT 300").all()).results || [];
      return json({ ok: true, units: rows.map((r) => ({ ...unitView(r), signals: r.signals })) });
    }
    case "units/create": {
      const email = String(body.email || "").trim().toLowerCase();
      const desk = String(body.desk || "");
      const reply = async (u, existing) => {
        const link = await deskLink(env, u);
        let emailed = false;
        if (!existing && body.send_email && mail.mailArmed(env)) emailed = Boolean(await sendDeskLink(env, ctx, u, link, "new"));
        return json({ ok: true, unit_id: u.unit_id, link, emailed, existing });
      };
      const existing = isEmail(email) && DESKS[desk] ? await DB.prepare("SELECT * FROM units WHERE email = ? AND desk = ?").bind(email, desk).first() : null;
      if (existing) return reply(existing, true);
      try {
        const u = await createUnit(env, { ...body, source: "owner" });
        return reply(u, false);
      } catch (error) {
        if (error.code !== "DUPLICATE_DESK") throw error;
        const u = await DB.prepare("SELECT * FROM units WHERE email = ? AND desk = ?").bind(email, desk).first();
        if (u) return reply(u, true);
        throw error;
      }
    }
    case "units/link": {
      const u = await DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(String(body.unit_id || "")).first();
      if (!u) return json({ ok: false, error: "desk not found" }, 404);
      return json({ ok: true, link: await deskLink(env, u) });
    }
    case "units/update": {
      const u = await DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(String(body.unit_id || "")).first();
      if (!u) return json({ ok: false, error: "desk not found" }, 404);
      if (body.plan !== undefined && !PLANS[body.plan]) return json({ ok: false, error: "unknown plan" }, 400);
      let changed = false;
      if (paidPlan(body.plan)) { await grantPlan(env, u, body.plan, new Date(Date.now() + 35 * 864e5).toISOString(), "owner"); changed = true; }
      if (body.plan === "free") { await DB.prepare("UPDATE units SET plan = 'free', licence_key = '', licence_expires = '', updated_at = ? WHERE unit_id = ?").bind(nowIso(), u.unit_id).run(); changed = true; }
      if (typeof body.suspended === "boolean") { await DB.prepare("UPDATE units SET suspended = ?, updated_at = ? WHERE unit_id = ?").bind(body.suspended ? 1 : 0, nowIso(), u.unit_id).run(); changed = true; }
      const fields = [], values = [];
      for (const [key, limit] of [["city", 80], ["assets", 3000], ["keywords", 500]]) {
        if (typeof body[key] === "string") { fields.push(`${key} = ?`); values.push(clip(body[key], limit)); }
      }
      if (fields.length) {
        values.push(nowIso(), u.unit_id);
        await DB.prepare(`UPDATE units SET ${fields.join(", ")}, updated_at = ? WHERE unit_id = ?`).bind(...values).run();
        changed = true;
      }
      if (!changed) return json({ ok: false, error: "no supported changes supplied" }, 400);
      await audit(DB, "DESK_UPDATED", u.unit_id, JSON.stringify({ plan: body.plan, suspended: body.suspended, profile: fields.length > 0 }));
      return json({ ok: true });
    }
    case "units/delete": {
      const id = String(body.unit_id || "");
      const u = await DB.prepare("SELECT unit_id FROM units WHERE unit_id = ?").bind(id).first();
      if (!u) return json({ ok: false, error: "desk not found" }, 404);
      await DB.batch([
        DB.prepare("DELETE FROM signals WHERE unit_id = ?").bind(id),
        DB.prepare("DELETE FROM unit_sources WHERE unit_id = ?").bind(id),
        DB.prepare("DELETE FROM unit_source_keys WHERE unit_id = ?").bind(id),
        // Customer-level pending_pro settings are shared by the customer's desks and are not pruned here.
        // Membership ordering state belongs to the desk. Identity and financial rows deliberately
        // remain, and provide the verified membership IDs whose access state can be pruned here.
        DB.prepare("DELETE FROM settings WHERE k IN (SELECT ? || identity_id FROM whop_identities WHERE unit_id = ?)").bind(MEMBERSHIP_STATE_PREFIX, id),
        // Keep webhook IDs, orders, deliverables, Whop identities and reversals for replay protection,
        // accounting, dispute handling and payment security.
        DB.prepare("DELETE FROM units WHERE unit_id = ?").bind(id),
      ]);
      await audit(DB, "DESK_DELETED", id, "");
      return json({ ok: true });
    }
    case "leads": {
      const st = String(url.searchParams.get("status") || "new");
      const rows = st === "all"
        ? (await DB.prepare("SELECT * FROM leads ORDER BY source = 'wb_award' DESC, updated_at DESC LIMIT 200").all()).results
        : (await DB.prepare("SELECT * FROM leads WHERE status = ? ORDER BY source = 'wb_award' DESC, updated_at DESC LIMIT 200").bind(st).all()).results;
      const counts = (await DB.prepare("SELECT status, COUNT(*) AS n FROM leads GROUP BY status").all()).results.reduce((o, r) => ((o[r.status] = r.n), o), {});
      return json({ ok: true, leads: rows || [], counts });
    }
    case "awards": {
      // price benchmarks and rejection reasons for memos and Bid Checks
      const cc = String(url.searchParams.get("cc") || "").toUpperCase();
      const nid = String(url.searchParams.get("notice") || "");
      if (nid) return json({ ok: true, bids: await noticeBids(env, nid) });
      if (!AWARD_COUNTRIES[cc]) return json({ ok: false, error: "pick one of the award countries" }, 400);
      return json({ ok: true, awards: await awardsFor(env, { cc, q: url.searchParams.get("q") || "", pro: true, limit: 100 }), summary: await countrySummary(env, cc) });
    }
    case "replies": {
      // Warm replies, in one place (owner 2026-12-02): the person who answers cold email needs the words, the firm,
      // the tender they asked about and one click to the mailbox. Nothing here is automatic; a human answers.
      const rows = (await DB.prepare("SELECT lead_id, name, email, website, desk, country_code, city, source, source_url, status, note, updated_at FROM leads WHERE status = 'replied' ORDER BY updated_at DESC LIMIT 200").all()).results || [];
      const events = (await DB.prepare("SELECT at, event, detail FROM audit WHERE event IN ('REPLY','REPLY_STOP') ORDER BY id DESC LIMIT 200").all()).results || [];
      const seen = new Set(rows.flatMap((r) => r.note ? [r.note.slice(0, 60)] : []));
      const counts = (await DB.prepare("SELECT status, COUNT(*) AS n FROM leads WHERE status IN ('replied','done','contacted','followed','new','no_email') GROUP BY status").all()).results.reduce((o, r) => ((o[r.status] = r.n), o), {});
      return json({ ok: true, replies: rows.map((r) => {
        let tender = null;
        try { const n = JSON.parse(r.note); if (n && n.t) tender = n; } catch { tender = null; }
        return { ...r, tender: tender && tender.t ? { title: tender.t, country: tender.c || "", day: tender.d || "", url: tender.u || "" } : null,
          words: tender ? "" : String(r.note || ""),
          gmail: r.email ? `https://mail.google.com/mail/u/0/#search/from%3A${encodeURIComponent(r.email)}` : "" };
      }), events, counts });
    }
    case "replies/done": {
      const r = await DB.prepare("UPDATE leads SET status = 'done', updated_at = ? WHERE lead_id = ? AND status = 'replied'").bind(nowIso(), String(body.lead_id || "")).run();
      await audit(DB, "REPLY_DONE", String(body.lead_id || ""), clip(body.note, 300));
      return json({ ok: true, changed: Number((r.meta && r.meta.changes) || 0) });
    }
    case "hunt/replenish": {
      const r = await replenish(env, { want: Number(body.want) || 200, hunts: Number(body.hunts) || 3, enrich: Number(body.enrich) || 4 });
      await audit(DB, "REPLENISH", "", JSON.stringify({ waiting: r.waiting, want: r.want, added: r.added }));
      return json({ ok: true, ...r });
    }
    case "leads/hunt": {
      if (!(await meterTake(DB, "hunt_manual", CAPS.hunts_manual_day))) return json({ ok: false, error: `manual hunt limit (${CAPS.hunts_manual_day} a day) reached` }, 429);
      const r = await hunt(env, String(body.desk || ""), String(body.country_code || "").toUpperCase());
      await audit(DB, "HUNT", "", `${body.desk} ${body.country_code}: ${r.ok ? `found ${r.found}, new ${r.added}` : r.error}`);
      return r.ok ? json({ ok: true, ...r }) : json({ ok: false, error: r.error }, 502);
    }
    case "leads/add": {
      const email = String(body.email || "").trim().toLowerCase();
      if (email && !isEmail(email)) return json({ ok: false, error: "invalid email" }, 400);
      if (!DESKS[body.desk] || !regionOf(String(body.country_code || "").toUpperCase())) return json({ ok: false, error: "choose a desk and country" }, 400);
      const name = clip(body.name, 160);
      if (!name) return json({ ok: false, error: "name required" }, 400);
      const at = nowIso();
      await DB.prepare("INSERT OR IGNORE INTO leads (lead_id, name, email, website, desk, country_code, category, source, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'manual', 'manual', ?, ?, ?)")
        .bind(newId("man"), name, email, clip(body.website, 200), body.desk, String(body.country_code).toUpperCase(), email ? "new" : "no_email", at, at).run();
      return json({ ok: true });
    }
    case "leads/status": {
      const st = String(body.status || "");
      if (!["new", "replied", "dnc", "skip", "contacted"].includes(st)) return json({ ok: false, error: "bad status" }, 400);
      const l = await DB.prepare("SELECT * FROM leads WHERE lead_id = ?").bind(String(body.lead_id || "")).first();
      if (!l) return json({ ok: false, error: "lead not found" }, 404);
      await DB.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE lead_id = ?").bind(st, nowIso(), l.lead_id).run();
      if (st === "dnc" && l.email) await DB.prepare("INSERT OR IGNORE INTO dnc (entry, reason, created_at) VALUES (?, 'owner', ?)").bind(l.email, nowIso()).run();
      return json({ ok: true });
    }
    case "outreach/queue":
      return json({ ok: true, ...(await queueFirstTouches(env, { manual: true })) });
    case "outreach/preview": {
      const l = await DB.prepare("SELECT * FROM leads WHERE lead_id = ?").bind(String(body.lead_id || "")).first();
      if (!l) return json({ ok: false, error: "lead not found" }, 404);
      const t = firstTouch(env, l, DESKS[l.desk] && DESKS[l.desk].feed ? await countryNotices(env, l.country_code, { limit: 30 }) : []);
      return json({ ok: true, subject: t.subject, body: `${t.body}\n\n--\nNot interested? Unsubscribe in one click: ${await unsubscribeUrl(env, l.email || "x@example.com")} (or reply "stop").\nBidfold · ${env.POSTAL_ADDRESS || "[POSTAL_ADDRESS not set: nothing will be sent]"}` });
    }
    case "mail": {
      const st = await mail.mailStatus(env);
      const outbox = (await DB.prepare("SELECT id, to_email, cc_email, subject, kind, status, error, created_at, sent_at FROM outbox ORDER BY id DESC LIMIT 60").all()).results;
      const dnc = (await DB.prepare("SELECT entry, reason, created_at FROM dnc ORDER BY created_at DESC LIMIT 200").all()).results;
      return json({ ok: true, ...st, outbox, dnc });
    }
    case "mail/drain":
      return json({ ok: true, ...(await mail.processOutbox(env, mailOpts(env))) });
    case "mail/resume":
      await mail.resumeLanes(env);
      return json({ ok: true });
    case "dnc": {
      const e = String(body.entry || "").trim().toLowerCase().replace(/^@/, "");
      if (!e || e.length > 200 || !/^[^\s@]*@?[^\s@]+\.[^\s@]+$/.test(e)) return json({ ok: false, error: "enter an email or domain" }, 400);
      await DB.batch([
        DB.prepare("INSERT OR IGNORE INTO dnc (entry, reason, created_at) VALUES (?, 'owner', ?)").bind(e, nowIso()),
        DB.prepare("UPDATE leads SET status = 'dnc', updated_at = ? WHERE email = ? OR email LIKE ?").bind(nowIso(), e, `%@${e}`),
        DB.prepare("UPDATE outbox SET status = 'failed', error = 'dnc' WHERE status = 'queued' AND kind IN ('first','follow','nudge') AND (to_email = ? OR to_email LIKE ?)").bind(e, `%@${e}`),
      ]);
      return json({ ok: true });
    }
    case "orders": {
      const rows = (await DB.prepare("SELECT * FROM orders ORDER BY CASE status WHEN 'intake' THEN 0 WHEN 'paid' THEN 1 WHEN 'active' THEN 2 ELSE 3 END, created_at DESC LIMIT 200").all()).results || [];
      const out = [];
      for (const o of rows) out.push({ ...o, name: PRODUCTS[o.product] ? PRODUCTS[o.product].name : o.product, when: PRODUCTS[o.product] ? PRODUCTS[o.product].when : "", link: await orderLink(env, o),
        delivered: Number(((await DB.prepare("SELECT COUNT(*) AS n FROM deliverables WHERE order_id = ?").bind(o.order_id).first()) || {}).n) || 0 });
      const subs = (await DB.prepare("SELECT status, COUNT(*) AS n FROM subscribers GROUP BY status").all()).results.reduce((m, r) => ((m[r.status] = r.n), m), {});
      return json({ ok: true, orders: out, subscribers: subs });
    }
    case "orders/deliver": {
      const o = await DB.prepare("SELECT * FROM orders WHERE order_id = ?").bind(String(body.order_id || "")).first();
      if (!o) return json({ ok: false, error: "order not found" }, 404);
      const r = await deliver(env, ctx, o, body.title, body.body);
      return json(r, r.ok ? 200 : 400);
    }
    case "orders/status": {
      const st = String(body.status || "");
      if (!["paid", "intake", "active", "delivered", "refunded", "cancelled"].includes(st)) return json({ ok: false, error: "bad status" }, 400);
      const r = await DB.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE order_id = ?").bind(st, nowIso(), String(body.order_id || "")).run();
      if (!Number(r.meta.changes)) return json({ ok: false, error: "order not found" }, 404);
      await audit(DB, "ORDER_STATUS", "", `${body.order_id} ${st}`);
      return json({ ok: true });
    }
    case "orders/resend": {
      const o = await DB.prepare("SELECT * FROM orders WHERE order_id = ?").bind(String(body.order_id || "")).first();
      if (!o) return json({ ok: false, error: "order not found" }, 404);
      return json({ ok: true, emailed: Boolean(await sendOrderEmail(env, ctx, o)) });
    }
    case "posting": {
      const rails = (await DB.prepare("SELECT * FROM rails ORDER BY rail").all()).results;
      const content = (await DB.prepare("SELECT * FROM content ORDER BY created_at DESC LIMIT 100").all()).results;
      const pr = await DB.prepare("SELECT v FROM settings WHERE k = 'press_last'").first();
      let press = null;
      try { press = pr ? JSON.parse(pr.v) : null; } catch { press = null; }
      return json({ ok: true, rails, content, press });
    }
    case "rails/save": {
      const r = await DB.prepare("UPDATE rails SET handle = ?, per_week = ?, parked = ?, updated_at = ? WHERE rail = ?")
        .bind(clip(body.handle, 120), Math.max(0, Math.min(50, Number(body.per_week) || 0)), body.parked ? 1 : 0, nowIso(), String(body.rail || "")).run();
      return r.meta.changes ? json({ ok: true }) : json({ ok: false, error: "rail not found" }, 404);
    }
    case "content/save": {
      const head = clip(body.headline, 200), b = clip(body.body, 3000);
      if (!head || !b) return json({ ok: false, error: "headline and text required" }, 400);
      const id = clip(body.item_id, 40) || newId("cnt");
      await DB.prepare("INSERT INTO content (item_id, desk, channels, headline, body, cta_url, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?) ON CONFLICT(item_id) DO UPDATE SET desk = excluded.desk, channels = excluded.channels, headline = excluded.headline, body = excluded.body, cta_url = excluded.cta_url")
        .bind(id, DESKS[body.desk] ? body.desk : "", clip(body.channels, 200), head, b, clip(body.cta_url, 300), nowIso()).run();
      return json({ ok: true, item_id: id });
    }
    case "content/status":
      // queued = the press posts it on its next run (oldest first), then marks it posted
      await DB.prepare("UPDATE content SET status = ?, posted_at = ? WHERE item_id = ?").bind(["posted", "queued"].includes(body.status) ? body.status : "draft", body.status === "posted" ? nowIso() : "", String(body.item_id || "")).run();
      return json({ ok: true });
    case "content/delete":
      await DB.prepare("DELETE FROM content WHERE item_id = ?").bind(String(body.item_id || "")).run();
      return json({ ok: true });
    case "setup": {
      const lanes = mail.lanes(env);
      const checks = [
        { name: "DESKOS_ADMIN_TOKEN", ok: String(env.DESKOS_ADMIN_TOKEN || "").length >= 24, note: "API token for scripts and CI (header X-Bidfold-Admin-Token)." },
        { name: "DESKOS_OWNER_PASSWORD", ok: String(env.DESKOS_OWNER_PASSWORD || "").length >= 16, note: "Console login password." },
        { name: "DESKOS_LICENSE_SECRET", ok: String(env.DESKOS_LICENSE_SECRET || "").length >= 24, note: "Signs desk links, licence keys and unsubscribe links; encrypts AI keys. Never change it once desks exist." },
        { name: "Mail lane (MAILBOXES + MAILBOX_GM1_USER/PASS)", ok: lanes.length > 0, note: lanes.length ? lanes.map((l) => `Lane ${l.id}: ${l.user}`).join(" · ") : "Gmail app password lane for desk links, licences, digests and first touches." },
        { name: "POSTAL_ADDRESS", ok: String(env.POSTAL_ADDRESS || "").trim().length >= 10, note: "Required in every first-touch email. Without it no cold email is sent." },
        { name: "AUTO_OUTREACH", ok: env.AUTO_OUTREACH === "on", note: "on = the daily cycle queues the outreach sequence (link-free first touch, links on reply or day 7, last nudge day 14) within the ramp 10/25/50 a day and COLD_DAILY (now " + (env.COLD_DAILY || 50) + ")." },
        ...Object.values(PRODUCTS).map((p) => ({ name: `WHOP_URL_${p.env}`, ok: Boolean(checkoutUrl(env, p.id)), note: `${p.name} (${p.price}) checkout link. Without it the page says checkout opens soon. Plan id(s): WHOP_PLAN_${p.env}.` })),
        { name: "OWNER_EMAIL", ok: Boolean(env.OWNER_EMAIL || env.SUPPORT_EMAIL), note: "Where intake forms for paid services are sent (falls back to SUPPORT_EMAIL)." },
        { name: "WHOP_WEBHOOK_SECRET", ok: Boolean(env.WHOP_WEBHOOK_SECRET), note: "Verifies Whop webhooks at /hook/whop. Without it the webhook refuses everything." },
        { name: "Whop plan ids", ok: Object.values(PRODUCTS).some((p) => env[`WHOP_PLAN_${p.env}`]), note: "WHOP_PLAN_PRO, _BID_DESK, _COMPLETE, _MEMO, _SETUP, _PACK (or product metadata deskos_product). With none set, legacy events default to Pro; with IDs set, unidentified events are ignored." },
        { name: "SUPPORT_EMAIL", ok: Boolean(env.SUPPORT_EMAIL), note: "Shown in guides, terms and emails." },
      ];
      const meters = (await DB.prepare("SELECT k, n FROM meter WHERE day = ?").bind(today()).all()).results.reduce((o, r) => ((o[r.k] = r.n), o), {});
      const quota = [
        ["Worker requests", "100,000", "~20,000 (site + desks; cron uses ~75)", "see Cloudflare dashboard"],
        ["D1 rows written", "100,000", "~20,000", "see Cloudflare dashboard"],
        ["D1 rows read", "5,000,000", "~1,000,000", "see Cloudflare dashboard"],
        ["Subrequests per cron run", "50", "≤ 40 (0 feed, or ≤ 7 World Bank if the harvest is stale; 15 AI + 3 hunt + 12 MX)", "-"],
        ["Tender harvest (GitHub Actions)", "D1 writes", "~1,500 new notices a day ≈ 6,000 row writes with the prune", "see Overview"],
        ["Desk sign-ups", "-", `${CAPS.signups_day} a day`, String(meters.signup || 0)],
        ["AI scoring calls (buyers' keys)", "-", `${CAPS.ai_calls_day} a day`, String(meters.ai_calls || 0)],
        ["OpenStreetMap hunts", "-", `1 automatic + ${CAPS.hunts_manual_day} manual a day`, String(meters.hunt_manual || 0)],
        ["Paid-tier digests", "-", `${CAPS.digests_day} a day`, String(meters.digest || 0)],
        ["Cold first touches", "Gmail ~500 recipients/day (shared box)", `COLD_DAILY = ${env.COLD_DAILY || 12}`, "see Mail tab"],
      ];
      return json({ ok: true, checks, quota });
    }
    case "export": {
      const tables = ["units", "signals", "leads", "dnc", "webhooks", "settings", "rails", "content", "mail_suppress"];
      const data = {};
      for (const t of tables) data[t] = (await DB.prepare(`SELECT * FROM ${t}`).all()).results;
      return new Response(JSON.stringify({ exported_at: nowIso(), version: VERSION, tables: data }), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="bidfold-backup-${today()}.json"`, "Cache-Control": "no-store" } });
    }
  }
  return json({ ok: false, error: "not found" }, 404);
}

// ---------------------------------------------------------------- desk API
async function deskApi(env, ctx, request, unit, action) {
  const body = await readJson(request);
  const DB = env.DB;
  const id = unit.unit_id;
  switch (action) {
    case "awards": {
      // Free: own country, last 30 days. Pro: any award country, a year back, sector search, evaluated price range, subcontract radar.
      const pro = can(unit.plan, "awards_year");
      const own = AWARD_COUNTRIES[unit.country_code] ? unit.country_code : "";
      const want = String(body.cc || "").toUpperCase();
      const cc = pro && AWARD_COUNTRIES[want] ? want : own || (pro ? "KE" : "");
      if (!cc) return json({ ok: true, cc: "", awards: [], pro, countries: AWARD_COUNTRIES, note: "Award Radar covers 18 Southern and East African countries. Pro desks can open any of them." });
      const rows = await awardsFor(env, { cc, q: pro ? body.q : "", pro });
      const sum = pro ? await countrySummary(env, cc) : null;
      return json({ ok: true, cc, pro, awards: rows, foreign: sum ? sum.foreign : [], summary: sum && { notices: sum.notices, avg_bidders: sum.avg_bidders, rejected: sum.rejected, admin: sum.admin }, stats: await awardStats(env), countries: AWARD_COUNTRIES });
    }
    case "signal_add": {
      const title = clip(body.title, 300);
      if (!title) return json({ ok: false, error: "Give the signal a title." }, 400);
      if (!(await meterTake(DB, `adds:${id}`, CAPS.signal_adds_unit_day))) return json({ ok: false, error: "Daily limit for new signals reached." }, 429);
      const count = Number(((await DB.prepare("SELECT COUNT(*) AS n FROM signals WHERE unit_id = ? AND source = 'manual'").bind(id).first()) || {}).n) || 0;
      const lim = SIGNAL_LIMIT[unit.plan] || SIGNAL_LIMIT.free;
      if (count >= lim) return json({ ok: false, error: `Your plan keeps up to ${lim} signals you add yourself. Delete some first.` }, 409);
      const url = /^https?:\/\//i.test(String(body.url || "")) ? clip(body.url, 300) : "";
      const deadline = /^\d{4}-\d{2}-\d{2}$/.test(String(body.deadline || "")) ? body.deadline : "";
      const r = await DB.prepare("INSERT INTO signals (unit_id, source, ext_id, title, org, country, deadline, url, notes, created_at) VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *")
        .bind(id, newId("m"), title, clip(body.org, 200), clip(body.country, 80), deadline, url, clip(body.notes, 1000), nowIso()).first();
      return json({ ok: true, signal: r });
    }
    case "signal_status": {
      const st = ["new", "reviewing", "pursuing", "submitted", "won", "lost", "skipped"].includes(body.status) ? body.status : "";
      if (!st) return json({ ok: false, error: "bad status" }, 400);
      await DB.prepare("UPDATE signals SET status = ? WHERE id = ? AND unit_id = ?").bind(st, Number(body.id), id).run();
      return json({ ok: true });
    }
    case "signal_delete":
      await DB.prepare("DELETE FROM signals WHERE id = ? AND unit_id = ? AND source = 'manual'").bind(Number(body.id), id).run();
      return json({ ok: true });
    case "profile": {
      if (body.digest_on && !can(unit.plan, "digest")) return json({ ok: false, error: "Daily digests are included in paid packages." }, 402);
      await DB.prepare("UPDATE units SET assets = ?, keywords = ?, digest_on = ?, updated_at = ? WHERE unit_id = ?").bind(clip(body.assets, 3000), clip(body.keywords, 500), body.digest_on ? 1 : 0, nowIso(), id).run();
      return json({ ok: true });
    }
    case "feed": {
      // regions (free: one; Pro: any) and sources (Pro; none ticked or all ticked = every source)
      const regions = cleanRegions(body.regions, unit.plan);
      if (!regions.length) return json({ ok: false, error: "Choose at least one region." }, 400);
      if (Array.isArray(body.regions) && body.regions.length > regions.length && !can(unit.plan, "regions_all")) return json({ ok: false, error: "The free desk follows one region. Paid packages follow as many as you like." }, 402);
      const at = nowIso();
      const ops = [DB.prepare("UPDATE units SET region = ?, updated_at = ? WHERE unit_id = ?").bind(regions.join(","), at, id)];
      if (can(unit.plan, "sources_choose") && body.sources !== undefined) {
        ops.push(DB.prepare("INSERT INTO unit_sources (unit_id, sources, updated_at) VALUES (?, ?, ?) ON CONFLICT(unit_id) DO UPDATE SET sources = excluded.sources, updated_at = excluded.updated_at").bind(id, cleanSources(body.sources).join(","), at));
      }
      await DB.batch(ops);
      const u = await DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(id).first();
      let added = 0;
      if (DESKS[u.desk].feed && (await meterTake(DB, `feedfill:${id}`, 3))) added = await deliverOne(env, u, { days: 7 }).catch(() => 0);
      await audit(DB, "FEED_CHOICE", id, `${regions.join(",")} | ${can(unit.plan, "sources_choose") ? cleanSources(body.sources).join(",") || "all" : "all"}`);
      return json({ ok: true, added, unit: unitView(u, { sources: await unitSources(env, u) }), signals: await signalsOf(env, id) });
    }
    case "ai_save": {
      const prov = String(body.provider || "");
      const key = String(body.key || "").trim();
      if (!AI_PROVIDERS[prov]) return json({ ok: false, error: "Choose a provider." }, 400);
      if (key.length < 20 || key.length > 200 || /\s/.test(key)) return json({ ok: false, error: "That does not look like an API key." }, 400);
      await DB.prepare("UPDATE units SET ai_provider = ?, ai_key_sealed = ?, updated_at = ? WHERE unit_id = ?").bind(prov, await sealSecret(env.DESKOS_LICENSE_SECRET, key), nowIso(), id).run();
      await audit(DB, "AI_KEY_SAVED", id, prov);
      const u = await DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(id).first();
      return json({ ok: true, unit: unitView(u, { hint: maskKey(key) }) });
    }
    case "ai_test":
    case "score": {
      if (!unit.ai_key_sealed) return json({ ok: false, error: "Add your AI key first (AI key tab)." }, 409);
      const key = await openSecret(env.DESKOS_LICENSE_SECRET, unit.ai_key_sealed);
      if (!key) return json({ ok: false, error: "Your saved key could not be read. Save it again." }, 409);
      if (!(await meterTake(DB, `ai:${id}`, CAPS.ai_calls_unit_day))) return json({ ok: false, error: `Daily limit of ${CAPS.ai_calls_unit_day} AI requests for this desk reached.` }, 429);
      if (!(await meterTake(DB, "ai_calls", CAPS.ai_calls_day))) return json({ ok: false, error: "Bidfold is at its daily AI request limit. Try again tomorrow." }, 429);
      try {
        if (action === "ai_test") return json({ ok: true, ...(await testKey(unit.ai_provider, key)) });
        const r = await scoreSignals(env, unit, key);
        return json({ ok: true, ...r, signals: await signalsOf(env, id) });
      } catch (er) {
        if (er instanceof AiError) return json({ ok: false, error: er.message }, 502);
        throw er;
      }
    }
    case "ai_remove": {
      await DB.prepare("UPDATE units SET ai_provider = '', ai_key_sealed = '', updated_at = ? WHERE unit_id = ?").bind(nowIso(), id).run();
      await audit(DB, "AI_KEY_REMOVED", id, "");
      const u = await DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(id).first();
      return json({ ok: true, unit: unitView(u) });
    }
    case "source_key_save": {
      const source = String(body.source || "");
      const spec = BYOK_SOURCES[source];
      if (!spec) return json({ ok: false, error: "Choose a source." }, 400);
      if (!can(unit.plan, "byok_sources") || !atLeast(unit.plan, spec.plan)) return json({ ok: false, error: `${spec.label} is included in ${PLANS[spec.plan].name} and above.` }, 402);
      const key = String(body.key || "").trim();
      const extra = source === "ocds" ? String(body.extra || "").trim() : "";
      if (source === "sam" && (key.length < 20 || key.length > 200 || /\s/.test(key))) return json({ ok: false, error: "That does not look like a SAM.gov API key." }, 400);
      if (source === "ocds" && !/^https:\/\//.test(extra)) return json({ ok: false, error: "Paste the https URL of your feed." }, 400);
      if (body.test) {
        try { return json({ ok: true, test: await testByokKey(env, unit, source, key, extra) }); }
        catch (er) { return json({ ok: false, error: String(er && er.message || er) }, 502); }
      }
      await saveUnitSourceKey(env, unit, source, key, extra, env.DESKOS_LICENSE_SECRET);
      await audit(DB, "SOURCE_KEY_SAVED", id, source);
      const added = await deliverByok(env, unit).catch(() => ({}));
      return json({ ok: true, byok: await unitSourceKeys(env, unit), added, signals: await signalsOf(env, id) });
    }
    case "source_key_remove": {
      await removeUnitSourceKey(env, unit, String(body.source || ""));
      await audit(DB, "SOURCE_KEY_REMOVED", id, String(body.source || ""));
      return json({ ok: true, byok: await unitSourceKeys(env, unit) });
    }
    case "source_key_test": {
      const source = String(body.source || "");
      const spec = BYOK_SOURCES[source];
      if (!spec) return json({ ok: false, error: "Choose a source." }, 400);
      if (!can(unit.plan, "byok_sources") || !atLeast(unit.plan, spec.plan)) return json({ ok: false, error: `${spec.label} is included in ${PLANS[spec.plan].name} and above.` }, 402);
      const row = (await DB.prepare("SELECT * FROM unit_source_keys WHERE unit_id = ? AND source = ?").bind(id, source).first()) || {};
      const key = body.key ? String(body.key).trim() : (row.key_sealed ? await openSecret(env.DESKOS_LICENSE_SECRET, row.key_sealed) : "");
      if (!key && source !== "ocds") return json({ ok: false, error: "Save a key first." }, 409);
      try { return json({ ok: true, test: await testByokKey(env, unit, source, key, row.extra || body.extra || "") }); }
      catch (er) { return json({ ok: false, error: String(er && er.message || er) }, 502); }
    }
    case "source_key_fetch": {
      if (!can(unit.plan, "byok_sources")) return json({ ok: false, error: "Customer source keys are included in paid packages." }, 402);
      const r = await deliverByok(env, unit).catch((er) => ({ error: String(er && er.message || er) }));
      return json({ ok: !r.error, ...r, signals: await signalsOf(env, id) });
    }
    case "licence": {
      const v = await verifyLicence(env.DESKOS_LICENSE_SECRET, body.key, id);
      if (!v.valid) return json({ ok: false, error: v.error }, 403);
      if (!paidPlan(v.tier)) return json({ ok: false, error: "That licence tier is not supported." }, 403);
      const currentRank = PLAN_RANK[unit.plan] || 0, newRank = PLAN_RANK[v.tier] || 0;
      const newer = newRank > currentRank || (newRank === currentRank && Date.parse(v.expires) > Date.parse(unit.licence_expires || 0));
      if (newer) {
        await DB.prepare("UPDATE units SET plan = ?, licence_key = ?, licence_expires = ?, updated_at = ? WHERE unit_id = ?").bind(v.tier, String(body.key).trim(), v.expires, nowIso(), id).run();
        await audit(DB, "LICENCE_APPLIED", id, `${v.tier} ${v.expires}`);
        return json({ ok: true, plan: v.tier, expires: v.expires, applied: true });
      }
      return json({ ok: true, plan: unit.plan, expires: unit.licence_expires, applied: false });
    }
    case "relink": {
      if (!mail.mailArmed(env)) return json({ ok: false, error: "Email is not available right now, so a fresh link cannot be sent. Try again later." }, 503);
      if (!(await meterTake(DB, `relink:${id}`, CAPS.relinks_unit_day))) return json({ ok: false, error: "You can request up to 3 fresh links a day." }, 429);
      await DB.prepare("UPDATE units SET access_ver = access_ver + 1, updated_at = ? WHERE unit_id = ?").bind(nowIso(), id).run();
      const u = await DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(id).first();
      await sendDeskLink(env, ctx, u, await deskLink(env, u), "relink");
      await audit(DB, "DESK_RELINKED", id, "");
      return json({ ok: true, message: `A fresh link is on its way to ${u.email}. This page now needs the new link.` }, 200, { "Set-Cookie": setCookie("dk_desk", "", 0) });
    }
  }
  return json({ ok: false, error: "not found" }, 404);
}

function csvCell(v) {
  const s = String(v == null ? "" : v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // no formula injection when opened in a spreadsheet
  return `"${safe.replace(/"/g, '""')}"`;
}

function deskServices(env) {
  // Legacy one-offs remain resolvable for existing orders, but are not new-sales UI.
  return Object.values(PRODUCTS).filter((p) => p.sell !== false && p.kind === "service").map((p) => ({ id: p.id, name: p.name, price: p.price, feeling: p.feeling, url: checkoutUrl(env, p.id) }));
}

// ---------------------------------------------------------------- sample desk
const SAMPLE_REGION = { tender_esg: "AFRICA", customs_ip: "LATAM", dmc_b2b: "AFRICA" };
const SAMPLE_COUNTRY = { tender_esg: "KE", customs_ip: "CO", dmc_b2b: "BW" };
async function sampleData(env, desk) {
  const cc = SAMPLE_COUNTRY[desk];
  let signals = [];
  if (DESKS[desk].feed) {
    // a fair sample: newest notices for the region, taken in turn from each source so every source shows
    const notices = await regionNotices(env, SAMPLE_REGION[desk], { limit: 60, perSource: 3 });
    const bySource = new Map();
    for (const n of notices) { if (!bySource.has(n.source)) bySource.set(n.source, []); bySource.get(n.source).push(n); }
    const mixed = [];
    for (let i = 0; mixed.length < 15 && i < 15; i++) for (const list of bySource.values()) if (list[i] && mixed.length < 15) mixed.push(list[i]);
    signals = mixed.map((n, i) => ({ id: i + 1, source: n.source, title: n.title, org: n.org, country: n.country, kind: [n.kind, n.method].filter(Boolean).join(" · "), deadline: n.deadline, url: n.url, contact: n.contact, notes: "", score: null, score_why: "", next_step: "", status: "new" }));
  }
  return {
    unit: { unit_id: "sample", firm_name: "Sample firm (fictional)", email: "you@yourfirm.example", desk, country_code: cc, country_name: `${REGIONS[SAMPLE_REGION[desk]].label} (sample)`, regions: [SAMPLE_REGION[desk]], sources: [], max_regions: 1, per_day: FEED.free.per_day, plan: "free", assets: "", keywords: "", digest_on: false, ai_provider: "", ai_configured: false, feed: Boolean(DESKS[desk].feed) },
    signals, calculators: DESKS[desk].calculators, whop_url: "", services: deskServices(env),
  };
}

// ---------------------------------------------------------------- router
export default {
  async fetch(request, env, ctx) {
    // Only MP4s need the Worker-first asset route configured in wrangler.toml.
    if (/^\/videos\/[^/]+\.mp4$/.test(new URL(request.url).pathname)) return serveVideoAsset(request, env);
    // HEAD (uptime monitors, link checkers) is answered like GET, without a body.
    if (request.method === "HEAD") {
      const r = await route(new Request(request.url, { method: "GET", headers: request.headers }), env, ctx);
      return new Response(null, { status: r.status, headers: r.headers });
    }
    return route(request, env, ctx);
  },
  scheduled,
};

async function route(request, env, ctx) {
  {
    const url = new URL(request.url);
    let path = url.pathname;
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    const method = request.method;

    // zero-D1 routes
    if (path === "/favicon.svg" || path === "/favicon.ico") return new Response(FAVICON_SVG, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
    if (path === "/robots.txt") return text(`User-agent: *\nDisallow: /admin\nDisallow: /api/\nDisallow: /os/\nAllow: /\nSitemap: ${publicUrl(env)}/sitemap.xml\n`, 200, { "Cache-Control": "public, max-age=86400" });
    if (path === "/sitemap.xml") {
      const locs = ["/", "/start", "/plans", "/free", "/calculators", "/guides", "/terms", "/tenders", "/sources", "/awards", "/compare", ...Object.keys(AWARD_COUNTRIES).map((cc) => `/awards/${cc.toLowerCase()}`), ...Object.keys(DESKS).flatMap((d) => [`/guides/${d}`, `/sample/${d}`, `/calculators/${d}`]),
        ...Object.keys(FREE_PAGES).map((s) => `/free/${s}`), ...Object.values(REGIONS).flatMap((r) => Object.keys(r.countries)).map((cc) => `/tenders/${cc.toLowerCase()}`)];
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map((l) => `<url><loc>${publicUrl(env)}${l}</loc></url>`).join("")}</urlset>`, { headers: { "Content-Type": "application/xml", "Cache-Control": "public, max-age=86400" } });
    }
    if (STATIC_JS[path]) return new Response(STATIC_JS[path](), { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=600", "X-Content-Type-Options": "nosniff" } });
    if (path === "/health" || path === "/deskos/health") {
      return json({ ok: configured(env), service: "bidfold", version: VERSION, mail_armed: mail.mailArmed(env), outreach: env.AUTO_OUTREACH === "on" && String(env.POSTAL_ADDRESS || "").trim().length >= 10, whop: Boolean(env.WHOP_WEBHOOK_SECRET && Object.keys(PRODUCTS).some((id) => checkoutUrl(env, id))) }, configured(env) ? 200 : 503, { "Cache-Control": "public, max-age=60" });
    }
    if (!configured(env)) return json({ ok: false, error: "Bidfold is not configured yet (DESKOS_ADMIN_TOKEN and DESKOS_LICENSE_SECRET need 24+ characters; DESKOS_OWNER_PASSWORD needs 16+)." }, 503);

    try {
      // ---------------- public pages
      if (method === "GET") {
        if (path === "/" || path === "") return html(landingPage(env), 200, { "Cache-Control": "public, max-age=300" });
        if (path === "/start") return html(startPage(env, { desk: url.searchParams.get("desk"), country: String(url.searchParams.get("country") || "").toUpperCase() }));
        if (path === "/lost") return html(lostPage());
        if (path === "/terms") return html(termsPage(env), 200, { "Cache-Control": "public, max-age=300" });
        if (path === "/plans" || path === "/pricing") return html(plansPage(env), 200, { "Cache-Control": "public, max-age=600" });
        if (path === "/calculators") return html(calculatorsIndex(), 200, { "Cache-Control": "public, max-age=3600" });
        const cp = /^\/calculators\/([a-z0-9_]+)$/.exec(path);
        if (cp && DESKS[cp[1]]) return html(calculatorsPage(cp[1]), 200, { "Cache-Control": "public, max-age=3600" });
        // Old workbook links (already in inboxes) keep working, under the new names.
        const legacyFile = /^\/files\/DeskOS-(.+)$/.exec(path);
        if (legacyFile) return new Response(null, { status: 301, headers: { Location: `/files/Bidfold-${legacyFile[1]}`, "Cache-Control": "public, max-age=86400" } });
        if (path === "/help") return new Response(null, { status: 308, headers: { Location: "/guides", "Cache-Control": "public, max-age=86400" } });
        const helpDesk = /^\/help\/([a-z0-9_]+)$/.exec(path);
        if (helpDesk && DESKS[helpDesk[1]]) return new Response(null, { status: 308, headers: { Location: `/guides/${helpDesk[1]}`, "Cache-Control": "public, max-age=86400" } });
        if (path === "/guides") return html(guidesIndex(env), 200, { "Cache-Control": "public, max-age=300" });
        const g = /^\/guides\/([a-z0-9_]+)(\.pdf|\.md)?$/.exec(path);
        if (g && DESKS[g[1]]) {
          if (g[2] === ".pdf") return new Response(buildPdf(guideTitle(g[1]), guideBlocks(g[1], env)), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Bidfold-guide-${g[1]}.pdf"`, "Cache-Control": "public, max-age=3600" } });
          if (g[2] === ".md") return text(guideMarkdown(g[1], env), 200, { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `inline; filename="Bidfold-guide-${g[1]}.md"`, "Cache-Control": "public, max-age=3600" });
          return html(guidePage(g[1], env), 200, { "Cache-Control": "public, max-age=300" });
        }
        const s = /^\/sample\/([a-z0-9_]+)$/.exec(path);
        if (s && DESKS[s[1]]) return html(deskPage(await sampleData(env, s[1]), { sample: true, env }), 200, { "Cache-Control": "public, max-age=600" });
        if (path === "/unsubscribe") return unsubscribe(env, url);
        if (path === "/free") return html(freeHub(env), 200, { "Cache-Control": "public, max-age=600" });
        const fp = /^\/free\/([a-z-]+)(\.pdf)?$/.exec(path);
        if (fp && FREE_PAGES[fp[1]]) {
          if (fp[2]) return new Response(buildPdf(FREE_PAGES[fp[1]].title, [{ p: FREE_PAGES[fp[1]].lead }, ...FREE_PAGES[fp[1]].blocks]), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Bidfold-${fp[1]}.pdf"`, "Cache-Control": "public, max-age=3600" } });
          return html(freePage(fp[1]), 200, { "Cache-Control": "public, max-age=600" });
        }
        const mm = /^\/m\/([a-z0-9-]{3,120})\.png$/.exec(path);
        if (mm) {
          const parts = (await env.DB.prepare("SELECT data FROM media WHERE id = ? ORDER BY part").bind(mm[1]).all()).results || [];
          if (!parts.length) return new Response("not found", { status: 404, headers: { "Cache-Control": "public, max-age=300" } });
          const bin = atob(parts.map((r) => r.data).join(""));
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          return new Response(out, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" } });
        }
        if (path === "/tumblr/callback") {
          // Tumblr sends the owner back here after "Allow" (the app's default callback URL). Keep the one-time verifier for
          // press/oauth1.py tumblr-finish; it is useless without the consumer secret and the request-token secret.
          const tok = String(url.searchParams.get("oauth_token") || "").slice(0, 200), ver = String(url.searchParams.get("oauth_verifier") || "").slice(0, 200);
          if (!/^[A-Za-z0-9_-]{8,200}$/.test(tok) || !/^[A-Za-z0-9_-]{4,200}$/.test(ver)) return html(messagePage("Nothing to connect", "This address only works straight after allowing Bidfold on Tumblr.", false), 400, { "Cache-Control": "no-store" });
          await env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES ('tumblr_oauth_return', ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at")
            .bind(JSON.stringify({ token: tok, verifier: ver, at: new Date().toISOString() }), new Date().toISOString()).run();
          return html(messagePage("Tumblr is connected", "Bidfold received the authorisation. You can close this tab."), 200, { "Cache-Control": "no-store" });
        }
        if (path === "/tenders") return html(tendersIndex(await harvestCounts(env), await harvestState(env)), 200, { "Cache-Control": "public, max-age=600" });
        if (path === "/awards") return html(awardsIndex(await awardStats(env)), 200, { "Cache-Control": "public, max-age=1800" });
        if (path === "/compare") return html(comparePage(await awardStats(env)), 200, { "Cache-Control": "public, max-age=3600" });
        const ac = /^\/awards\/([a-z]{2})$/.exec(path);
        if (ac && AWARD_COUNTRIES[ac[1].toUpperCase()]) {
          const cc = ac[1].toUpperCase();
          return html(awardsCountry(cc, await countrySummary(env, cc), await awardsFor(env, { cc, days: 90, limit: 40 }), await awardStats(env)), 200, { "Cache-Control": "public, max-age=1800" });
        }
        if (path === "/sources") return html(sourcesPage(await harvestCounts(env), await harvestState(env)), 200, { "Cache-Control": "public, max-age=600" });
        const tc = /^\/tenders\/([a-z]{2})$/.exec(path);
        if (tc && regionOf(tc[1].toUpperCase())) {
          const cc = tc[1].toUpperCase();
          return html(tendersCountry(cc, await countryNotices(env, cc, { limit: 60 }), await harvestState(env)), 200, { "Cache-Control": "public, max-age=1800" });
        }
        if (path === "/tenders/confirm" || path === "/tenders/leave") {
          const em = String(url.searchParams.get("e") || "").trim().toLowerCase().slice(0, 200);
          const purpose = path.endsWith("confirm") ? "confirm" : "leave";
          if (!(await checkSubToken(env, em, purpose, url.searchParams.get("t")))) return html(messagePage("Link incomplete", "That link is incomplete. Reply to the email instead and we will sort it out.", false), 400);
          if (purpose === "confirm") { await confirmSub(env, em); return html(messagePage("You are on the Monday email", "Thank you. Your first email arrives on the next run with open notices for your country. Every email has a one-click way out.", true)); }
          await leaveSub(env, em);
          return html(messagePage("You have left the Monday email", "No more Monday emails will be sent to this address. You are welcome back any time.", true));
        }
        const om = /^\/order\/(ord-[a-z0-9]{10})(?:\/file\/([A-Za-z0-9._-]+))?$/.exec(path);
        if (om) {
          const order = await orderFromRequest(env, om[1], url.searchParams.get("t"));
          if (!order) return html(messagePage("Order link needed", "Open the link from your Bidfold purchase email. If it is lost, reply to that email and we will send it again.", false), 403);
          if (om[2]) {
            if (PRODUCTS[order.product].kind !== "download" || ["refunded", "cancelled"].includes(order.status)) return html(messagePage("Not available", "These files are not part of this order.", false), 403);
            const bytes = packFile(om[2]);
            if (!bytes) return html(messagePage("Not found", "That file is not in the pack.", false), 404);
            return new Response(bytes, { headers: { "Content-Type": packType(om[2]), "Content-Disposition": `attachment; filename="${om[2]}"`, "Cache-Control": "private, no-store" } });
          }
          const dl = (await env.DB.prepare("SELECT title, body, created_at FROM deliverables WHERE order_id = ? ORDER BY id DESC").bind(order.order_id).all()).results || [];
          return html(orderPage(order, url.searchParams.get("t"), dl, packList()), 200, { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
        }
        if (path === "/admin") return (await adminSession(env, request)) ? html(adminShell()) : html(adminLoginPage());
      }
      if (method === "POST" && path === "/unsubscribe") return unsubscribe(env, url);
      if (method === "POST" && path === "/tenders/leave") {
        const em = String(url.searchParams.get("e") || "").trim().toLowerCase().slice(0, 200);
        if (await checkSubToken(env, em, "leave", url.searchParams.get("t"))) await leaveSub(env, em);
        return json({ ok: true });
      }
      if (method === "POST" && (path === "/tenders/subscribe" || /^\/order\/ord-[a-z0-9]{10}\/intake$/.test(path))) {
        if (request.headers.get("X-Requested-With") !== "deskos-site") return json({ ok: false, error: "bad request" }, 400);
        const body = await readJson(request);
        if (path === "/tenders/subscribe") {
          if (body.website) return json({ ok: true, message: "Check your inbox." }); // honeypot
          if (!(await meterTake(env.DB, `subscribe_ip:${clientIp(request)}`, CAPS.subscribes_ip_day))) return json({ ok: false, error: "Too many requests from your network today. Try again tomorrow." }, 429);
          const r = await subscribe(env, ctx, body);
          return json(r, r.ok ? 200 : 400);
        }
        const orderId = path.split("/")[2];
        const order = await orderFromRequest(env, orderId, body.t);
        if (!order) return json({ ok: false, error: "Open the link from your purchase email." }, 403);
        if (!(await meterTake(env.DB, `intake:${orderId}`, CAPS.intakes_order_day))) return json({ ok: false, error: "Too many updates today. Reply to the purchase email instead." }, 429);
        const r = await saveIntake(env, ctx, order, body);
        return json(r, r.ok ? 200 : 400);
      }
      if (method === "POST" && (path === "/hook/whop" || path === "/deskos/whop-webhook")) return handleWhop(env, ctx, request, await request.text());

      // ---------------- sign-up and lost link (JSON from site.js)
      if (method === "POST" && (path === "/start" || path === "/lost")) {
        if (request.headers.get("X-Requested-With") !== "deskos-site") return json({ ok: false, error: "bad request" }, 400);
        const body = await readJson(request);
        const ip = clientIp(request);
        if (path === "/start") {
          if (body.website) return json({ ok: true, message: "Check your inbox." }); // honeypot
          if (!mail.mailArmed(env)) return json({ ok: false, error: "Sign-ups open soon: email is not set up yet." }, 503);
          if (!(await meterTake(env.DB, `signup_ip:${ip}`, CAPS.signups_ip_day))) return json({ ok: false, error: "Too many sign-ups from your network today. Try again tomorrow." }, 429);
          const email = String(body.email || "").trim().toLowerCase();
          const existing = isEmail(email) ? await env.DB.prepare("SELECT * FROM units WHERE email = ? AND desk = ? LIMIT 1").bind(email, String(body.desk || "")).first() : null;
          if (existing) {
            const emailed = await sendDeskLink(env, ctx, existing, await deskLink(env, existing), "relink");
            if (!emailed) return json({ ok: false, error: "The desk email could not be queued. Check the address or its suppression state and try again." }, 503);
            return json({ ok: true, message: `You already have this desk. We emailed the link to ${email} again.` });
          }
          if (!(await meterTake(env.DB, "signup", CAPS.signups_day))) return json({ ok: false, error: "Bidfold has reached today's sign-up limit. Try again tomorrow." }, 429);
          let u;
          try { u = await createUnit(env, { ...body, source: "signup" }); } catch (er) {
            if (er.code === "DUPLICATE_DESK") return json({ ok: true, message: `You already have this desk. Use the latest link emailed to ${email}.` });
            return json({ ok: false, error: er.message }, 400);
          }
          // signing up is consent: lift an earlier cold-email unsubscribe for desk mail (bounces stay suppressed)
          await env.DB.prepare("DELETE FROM mail_suppress WHERE email = ? AND reason = 'unsubscribed'").bind(u.email).run();
          const emailed = await sendDeskLink(env, ctx, u, await deskLink(env, u), "new");
          if (!emailed) return json({ ok: false, error: "The desk was created, but its email could not be queued. Check the address or its suppression state and try again." }, 503);
          return json({ ok: true, message: `Done. Your desk link is on its way to ${u.email}. Check spam if it is not there in a few minutes.` });
        }
        if (!(await meterTake(env.DB, `lost_ip:${ip}`, CAPS.lost_ip_day))) return json({ ok: false, error: "Too many requests today. Try again tomorrow." }, 429);
        const email = String(body.email || "").trim().toLowerCase();
        if (isEmail(email) && mail.mailArmed(env)) {
          const units = (await env.DB.prepare("SELECT * FROM units WHERE email = ? AND suspended = 0 LIMIT 3").bind(email).all()).results || [];
          for (const u of units) await sendDeskLink(env, ctx, u, await deskLink(env, u), "relink");
        }
        return json({ ok: true, message: "If that email has a desk, the link is on its way." });
      }

      // ---------------- owner login / console API
      if (path === "/admin/login" && method === "POST") {
        const ip = clientIp(request);
        if ((await meterGet(env.DB, `login_fail:${ip}`)) >= CAPS.login_fail_ip_day) return html(adminLoginPage("Too many failed attempts today."), 429);
        const form = await request.formData().catch(() => null);
        const pw = form ? String(form.get("password") || "") : "";
        if (!env.DESKOS_OWNER_PASSWORD || String(env.DESKOS_OWNER_PASSWORD).length < 16 || !(await safeEqual(pw, env.DESKOS_OWNER_PASSWORD))) {
          await meterAdd(env.DB, `login_fail:${ip}`);
          await audit(env.DB, "LOGIN_FAILED", "", ip);
          return html(adminLoginPage("Wrong password."), 401);
        }
        const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
        const cookie = `${exp}.${await hmacHex(env.DESKOS_LICENSE_SECRET, `admin|${exp}`)}`;
        await audit(env.DB, "LOGIN", "", ip);
        return new Response(null, { status: 303, headers: { Location: "/admin", "Set-Cookie": setCookie("dk_admin", cookie, 12 * 3600) } });
      }
      if (path === "/admin/logout" && method === "POST") return new Response(null, { status: 303, headers: { Location: "/admin", "Set-Cookie": setCookie("dk_admin", "", 0) } });
      if (path.startsWith("/api/")) {
        if (!(await isAdmin(env, request))) return json({ ok: false, error: "unauthorized" }, 401);
        return await adminApi(env, ctx, request, url, path);
      }

      // ---------------- buyer desk
      const dm = /^\/os\/([a-z]+-[a-z0-9]{10})(?:\/(api\/[a-z_]+|export\.csv|pack\/[A-Za-z0-9._-]+))?$/.exec(path);
      if (dm) {
        const unitId = dm[1];
        if (method === "GET" && !dm[2] && url.searchParams.get("k")) {
          const u = await env.DB.prepare("SELECT * FROM units WHERE unit_id = ?").bind(unitId).first();
          if (!u || u.suspended || !(await safeEqual(url.searchParams.get("k"), await deskKey(env.DESKOS_LICENSE_SECRET, u.unit_id, u.access_ver)))) return html(linkProblemPage(), 403);
          return new Response(null, { status: 303, headers: { Location: `/os/${unitId}`, "Set-Cookie": setCookie("dk_desk", `${unitId}.${url.searchParams.get("k")}`, 180 * 86400), "Referrer-Policy": "no-referrer" } });
        }
        const unit = await deskUnit(env, request, unitId);
        if (!unit) return dm[2] && dm[2].startsWith("api/") ? json({ ok: false, error: "Your desk link has changed or expired. Open the latest link from your email." }, 401) : html(linkProblemPage(), 403);
        if (method === "GET" && !dm[2]) {
          if (unit.last_seen.slice(0, 10) !== today()) await env.DB.prepare("UPDATE units SET last_seen = ? WHERE unit_id = ?").bind(nowIso(), unitId).run();
          const key = unit.ai_key_sealed ? await openSecret(env.DESKOS_LICENSE_SECRET, unit.ai_key_sealed) : "";
          return html(deskPage({ unit: unitView(unit, { hint: maskKey(key), sources: await unitSources(env, unit) }), signals: await signalsOf(env, unitId), calculators: DESKS[unit.desk].calculators,
            whop_url: checkoutUrl(env, can(unit.plan, "readiness_pack") ? "complete" : "pro"), upgrade: Object.keys(PLANS).filter((id) => id !== "free" && (PLAN_RANK[id] || 0) > (PLAN_RANK[unit.plan] || 0)).map((id) => ({ id, name: PLANS[id].name, price: PLANS[id].price, url: checkoutUrl(env, id) })),
            services: deskServices(env), pack: can(unit.plan, "readiness_pack") ? packList() : [],
            byok: await unitSourceKeys(env, unit), byok_specs: Object.values(BYOK_SOURCES) }, { env }));
        }
        if (method === "GET" && dm[2] && dm[2].startsWith("pack/")) {
          // The Tender Readiness Pack is included in Pro and every higher tier.
          if (!can(unit.plan, "readiness_pack")) return html(messagePage("Paid feature", "The Tender Readiness Pack is included in Bidfold Pro and above.", false), 402);
          const f = dm[2].slice(5);
          const bytes = packFile(f);
          if (!bytes) return html(messagePage("Not found", "That file is not in the pack.", false), 404);
          return new Response(bytes, { headers: { "Content-Type": packType(f), "Content-Disposition": `attachment; filename="${f}"`, "Cache-Control": "private, no-store" } });
        }
        if (method === "GET" && dm[2] === "export.csv") {
          if (!can(unit.plan, "csv_export")) return json({ ok: false, error: "CSV export is included in Bidfold Pro and above." }, 402);
          const rows = await signalsOf(env, unitId, 1000);
          const head = ["title", "organisation", "country", "type", "deadline", "link", "contact", "notes", "score", "why", "next_step", "status", "source", "added"];
          const csv = [head.join(","), ...rows.map((r) => [r.title, r.org, r.country, r.kind, r.deadline, r.url, r.contact, r.notes, r.score, r.score_why, r.next_step, r.status, r.source, r.created_at].map(csvCell).join(","))].join("\r\n");
          return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="bidfold-signals-${today()}.csv"`, "Cache-Control": "no-store" } });
        }
        if (method === "POST" && dm[2] && dm[2].startsWith("api/")) {
          if (request.headers.get("X-Requested-With") !== "deskos-desk") return json({ ok: false, error: "bad request" }, 400);
          return await deskApi(env, ctx, request, unit, dm[2].slice(4));
        }
      }
      return method === "GET" ? html(messagePage("Not found", "That page does not exist.", false), 404) : json({ ok: false, error: "not found" }, 404);
    } catch (er) {
      console.error("deskos", er && er.stack);
      return json({ ok: false, error: "Something went wrong on our side." }, 500);
    }
  }
}

async function scheduled(event, env, ctx) {
    if (!configured(env)) { console.error("bidfold cron: not configured"); return; }
    if (event.cron === "0 5 * * *") {
      ctx.waitUntil(dailyCycle(env).then((r) => console.log("daily", JSON.stringify(r).slice(0, 1500))).catch((er) => console.error("daily", er && er.stack)));
      return;
    }
    if (event.cron === "0 * * * *") {
      // Hourly top-up: keeps at least 200 leads waiting, so the 20-minute outreach ticks never run dry.
      if (String(env.AUTO_HUNT || "on") !== "on") return;
      ctx.waitUntil(replenish(env, { want: 200, hunts: 3, enrich: 6 })
        .then((r) => console.log("topup", JSON.stringify({ waiting: r.waiting, want: r.want, added: r.added, enriched: r.enriched })))
        .catch((er) => console.error("topup", er && er.stack)));
      return;
    }
    // 20-minute tick, one kind of work per slot so every invocation stays small (free plan):
    //   :00 read replies + bounces (read-only IMAP; a real reply gets the links in-thread), then send up to 4
    //   :20 queue up to 3 outreach emails (T2/T3 owed first, then T1s, within the day's ramp)
    //   :40 send up to 10
    const slot = Math.floor(new Date(event.scheduledTime || Date.now()).getUTCMinutes() / 20);
    const on = String(env.AUTO_OUTREACH || "off") === "on";
    ctx.waitUntil((async () => {
      if (slot === 0 && on) {
        const r = await checkReplies(env).catch((er) => ({ errors: [er && er.message] }));
        if (r.replies || r.stops || r.bounced || (r.errors && r.errors.length)) console.log("replies", JSON.stringify(r));
      }
      if (slot === 1) {
        if (on) console.log("outreach", JSON.stringify(await queueFirstTouches(env, { max: 3 })).slice(0, 600));
        return;
      }
      await mail.processOutbox(env, { ...mailOpts(env), max: slot === 0 ? 4 : 10 });
    })().catch((er) => console.error("tick", er && er.message)));
}

async function unsubscribe(env, url) {
  const em = String(url.searchParams.get("e") || "").trim().toLowerCase().slice(0, 200);
  const t = String(url.searchParams.get("t") || "");
  const ok = isEmail(em) && (await safeEqual(t, (await hmacHex(env.DESKOS_LICENSE_SECRET, `unsub|${em}`)).slice(0, 32)));
  if (ok) {
    const at = nowIso();
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO dnc (entry, reason, created_at) VALUES (?, 'unsubscribe_link', ?)").bind(em, at),
      env.DB.prepare("INSERT OR IGNORE INTO mail_suppress (email, reason, at) VALUES (?, 'unsubscribed', ?)").bind(em, at),
      env.DB.prepare("UPDATE outbox SET status = 'failed', error = 'unsubscribed' WHERE to_email = ? AND status = 'queued' AND kind IN ('first','follow','nudge')").bind(em),
      env.DB.prepare("UPDATE leads SET status = 'dnc', updated_at = ? WHERE email = ?").bind(at, em),
    ]);
  }
  return html(messagePage(ok ? "Unsubscribed" : "Link incomplete", ok ? "Bidfold will not email this address again." : "That unsubscribe link is incomplete. Reply \"stop\" to the email instead and we will remove you.", ok), ok ? 200 : 400);
}
