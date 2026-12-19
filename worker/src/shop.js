// Shop: what happens after somebody pays (orders, intake, delivery, pack downloads) and the free
// Monday tender email (double opt-in). Services are delivered by a person; the code only carries
// the order from payment to delivery and keeps the promise dates visible.
import { PLANS, PRODUCTS, REGIONS, SOURCE_COUNT, countryName, regionOf, sourceShort } from "./catalog.js";
import { countryNotices, keywordList } from "./feeds.js";
import { audit, clip, hmacHex, isEmail, nowIso, publicUrl, safeEqual } from "./lib.js";
import * as mail from "./mail.js";
import { PACK_FILES } from "./packfiles.js";

export const WEEKLY_BATCH = 25; // Monday emails queued per daily cycle (drip, never a blast)

// ---------------------------------------------------------------- checkout
export function checkoutUrl(env, id) {
  const p = PRODUCTS[id];
  return p ? String(env[`WHOP_URL_${p.env}`] || "").trim() : "";
}
function planIds(env, id) {
  return String(env[`WHOP_PLAN_${PRODUCTS[id].env}`] || "").split(",").map((x) => x.trim()).filter(Boolean);
}

const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
// Whop has legacy and dated-v1 payload shapes. Read both, including a refund's nested payment,
// without assuming that every account has permission to expand every user/product object.
function eventSources(d) {
  return [d, d && d.payment, d && d.membership].filter((value) => value && typeof value === "object" && !Array.isArray(value));
}
export function webhookMetas(d = {}) {
  return eventSources(d).flatMap((source) => [source.metadata, object(source.product).metadata, object(source.plan).metadata, object(source.membership).metadata, object(source.access_pass).metadata]).filter((value) => value && typeof value === "object" && !Array.isArray(value));
}
export function webhookPlanId(d = {}) {
  for (const source of eventSources(d)) {
    const membership = object(source.membership);
    const candidates = [source.plan_id, source.variant_id, object(source.plan).id, membership.plan_id, membership.variant_id];
    if (Array.isArray(source.line_items)) for (const item of source.line_items) candidates.push(object(item).variant_id);
    const found = candidates.find((value) => String(value || "").trim());
    if (found) return String(found).trim();
  }
  return "";
}
export function webhookEmail(d = {}) {
  for (const source of eventSources(d)) {
    const membership = object(source.membership);
    const found = [source.customer_email, object(source.user).email, object(source.member).email, object(source.buyer).email, membership.customer_email, object(membership.user).email, object(membership.member).email, source.email].find((value) => String(value || "").trim());
    if (found) return String(found).trim().toLowerCase();
  }
  return "";
}
export function webhookPeriodEnd(d = {}) {
  for (const source of eventSources(d)) {
    for (const value of [source.current_period_end, source.expires_at, object(source.membership).current_period_end, object(source.membership).expires_at]) {
      const at = Date.parse(value || "");
      if (Number.isFinite(at)) return new Date(at).toISOString();
    }
  }
  return "";
}

// Current membership updates may carry only mem_/mber_/user_ IDs. Remember the links from the
// signed payment that supplied the email; never treat an ID alone as proof of a product or desk.
export function webhookIdentityIds(d = {}, event = "") {
  const out = new Map();
  const add = (value, kind) => {
    const id = String(value || "").trim();
    if (id && id.length <= 200 && !out.has(id)) out.set(id, { id, kind });
  };
  for (const source of eventSources(d)) {
    add(source.membership_id, "membership");
    add(object(source.membership).id, "membership");
    add(source.member_id, "member");
    add(object(source.member).id, "member");
    add(source.user_id, "user");
    add(object(source.user).id, "user");
    add(object(source.buyer).member_id, "member");
    add(object(source.buyer).user_id, "user");
    add(source.payment_id, "payment");
    add(object(source.payment).id, "payment");
  }
  if (/^payment[._]/.test(event)) add(d.id, "payment");
  if (/^membership[._]/.test(event)) add(d.id, "membership");
  return [...out.values()];
}

export async function rememberWhopIdentities(env, d, event, { email, product, unitId = "" }) {
  const ids = webhookIdentityIds(d, event);
  if (!ids.length || !isEmail(email) || !PRODUCTS[product]) return;
  const at = nowIso();
  await env.DB.batch(ids.map(({ id, kind }) => env.DB.prepare(
    `INSERT INTO whop_identities (identity_id, kind, email, product, unit_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(identity_id) DO UPDATE SET email = excluded.email, product = excluded.product,
       unit_id = CASE WHEN excluded.unit_id != '' THEN excluded.unit_id ELSE whop_identities.unit_id END,
       updated_at = excluded.updated_at`
  ).bind(id, kind, String(email).toLowerCase(), product, clip(unitId, 100), at, at)));
}

export async function findWhopIdentity(env, d, event, product) {
  const ids = webhookIdentityIds(d, event);
  if (!ids.length || !PRODUCTS[product]) return null;
  const marks = ids.map(() => "?").join(",");
  const rows = (await env.DB.prepare(`SELECT * FROM whop_identities WHERE identity_id IN (${marks}) ORDER BY updated_at DESC LIMIT 20`).bind(...ids.map((x) => x.id)).all()).results || [];
  return rows.find((row) => row.product === product) || null;
}

export async function savePaymentReversal(env, d, event, { reversalId, paymentId = "", orderId = "", product = "", email = "", final = false }) {
  const id = clip(reversalId, 200);
  if (!id) return;
  const status = clip(d.substatus || d.status || (event === "payment.refunded" ? "refunded" : ""), 60).toLowerCase();
  const kind = /dispute|chargeback/.test(event) ? "dispute" : "refund";
  const amount = d.amount === null || d.amount === undefined || d.amount === "" || !Number.isFinite(Number(d.amount)) ? null : Number(d.amount);
  const at = nowIso();
  await env.DB.prepare(`INSERT INTO payment_reversals
      (reversal_id, payment_id, order_id, product, email, kind, status, final, amount, currency, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(reversal_id) DO UPDATE SET
      payment_id = CASE WHEN excluded.payment_id != '' THEN excluded.payment_id ELSE payment_reversals.payment_id END,
      order_id = CASE WHEN excluded.order_id != '' THEN excluded.order_id ELSE payment_reversals.order_id END,
      product = CASE WHEN excluded.product != '' THEN excluded.product ELSE payment_reversals.product END,
      email = CASE WHEN excluded.email != '' THEN excluded.email ELSE payment_reversals.email END,
      status = CASE WHEN excluded.final = 1 OR payment_reversals.final = 0 THEN excluded.status ELSE payment_reversals.status END,
      final = MAX(payment_reversals.final, excluded.final),
      amount = COALESCE(excluded.amount, payment_reversals.amount),
      currency = CASE WHEN excluded.currency != '' THEN excluded.currency ELSE payment_reversals.currency END,
      updated_at = excluded.updated_at`)
    .bind(id, clip(paymentId, 200), clip(orderId, 100), clip(product, 40), String(email || "").toLowerCase(), kind, status, final ? 1 : 0, amount, clip(d.currency || object(d.payment).currency, 12), at, at).run();
}

export async function hasFinalReversal(env, orderId) {
  if (!orderId) return false;
  return Boolean(await env.DB.prepare("SELECT 1 AS x FROM payment_reversals WHERE order_id = ? AND final = 1 LIMIT 1").bind(orderId).first());
}

// Which Bidfold product a Whop event is about. Order of evidence: product metadata set by
// scripts/whop/provision (deskos_product), then plan/variant ids from WHOP_PLAN_<ENV>. With no plan ids
// configured at all, any paid event means Pro (legacy single-product behaviour). With plan IDs
// configured, an event that cannot be identified is ignored instead of being guessed as Pro.
export function resolveProduct(env, d = {}, allowLegacyPro = true) {
  for (const m of webhookMetas(d)) if (m.deskos_product) return m.deskos_product !== "free" && PRODUCTS[m.deskos_product] ? m.deskos_product : ""; // "free" or unknown: never a paid product (legacy one-offs still resolve and deliver)
  const planId = webhookPlanId(d);
  let anyConfigured = false;
  for (const id of Object.keys(PRODUCTS)) {
    const ids = planIds(env, id);
    if (ids.length) anyConfigured = true;
    if (planId && ids.includes(planId)) return id;
  }
  if (!anyConfigured) return allowLegacyPro ? "pro" : ""; // legacy single-product installation only
  // Once multiple products are configured, an unidentified event must never become a Pro grant.
  return "";
}

// ---------------------------------------------------------------- orders
function newOrderId() {
  const a = "abcdefghjkmnpqrstuvwxyz23456789";
  return "ord-" + [...crypto.getRandomValues(new Uint8Array(10))].map((x) => a[x % a.length]).join("");
}
export async function orderToken(env, orderId) {
  return (await hmacHex(env.DESKOS_LICENSE_SECRET, `order|${orderId}`)).slice(0, 32);
}
export async function orderLink(env, order) {
  return `${publicUrl(env)}/order/${order.order_id}?t=${await orderToken(env, order.order_id)}`;
}
export async function orderFromRequest(env, orderId, token) {
  if (!/^ord-[a-z0-9]{10}$/.test(orderId)) return null;
  if (!(await safeEqual(String(token || ""), await orderToken(env, orderId)))) return null;
  return env.DB.prepare("SELECT * FROM orders WHERE order_id = ?").bind(orderId).first();
}

export async function createOrder(env, o) {
  const at = nowIso();
  const id = newOrderId();
  const status = PRODUCTS[o.product].kind === "download" ? "delivered" : "paid";
  const r = await env.DB.prepare("INSERT OR IGNORE INTO orders (order_id, product, email, unit_id, status, whop_ref, paid_until, created_at, updated_at, delivered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, o.product, o.email, o.unit_id || "", status, o.whop_ref || null, o.paid_until || "", at, at, status === "delivered" ? at : "").run();
  if (!Number(r.meta && r.meta.changes)) return { order: await env.DB.prepare("SELECT * FROM orders WHERE whop_ref = ?").bind(o.whop_ref).first(), created: false };
  await audit(env.DB, "ORDER", o.unit_id || "", `${o.product} ${o.email} ${id}`);
  return { order: await env.DB.prepare("SELECT * FROM orders WHERE order_id = ?").bind(id).first(), created: true };
}

export function packList() {
  return Object.keys(PACK_FILES);
}
export function packFile(name) {
  const b = PACK_FILES[name];
  if (!b) return null;
  const bin = atob(b);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function packType(name) {
  return name.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
}

function supportLine(env) {
  const parts = [];
  if (env.SUPPORT_EMAIL) parts.push(`email ${env.SUPPORT_EMAIL}`);
  if (env.SUPPORT_WHATSAPP) parts.push(`WhatsApp ${env.SUPPORT_WHATSAPP}`);
  return parts.length ? `If anything is unclear: ${parts.join(" or ")}, or simply reply to this email.` : "If anything is unclear, simply reply to this email.";
}
const signer = (env) => clip(env.SENDER_NAME || "The Bidfold team", 60);

// The email a buyer gets right after paying for a service or the pack.
export async function sendOrderEmail(env, ctx, order, opts = {}) {
  if (!mail.mailArmed(env)) return null;
  const p = PRODUCTS[order.product];
  const link = await orderLink(env, order);
  let subject, lines;
  if (p.kind === "download") {
    subject = "Your Tender Readiness Pack is ready";
    lines = [
      "Hello,", "",
      "Thank you for buying the Bidfold Tender Readiness Pack. Your four files are here (keep the link; it is yours):", "",
      link, "",
      "Start with the compliance matrix the day you open a tender. It is the quiet difference between \"I think we covered everything\" and knowing it.",
    ];
  } else {
    const planName = PLANS[order.product] ? PLANS[order.product].name : p.name;
    subject = `${p.name}: one short form and we start`;
    lines = [
      "Hello,", "",
      `Thank you for choosing ${p.name}. From here, a person at Bidfold takes it on.`, "",
      "Please fill in the short intake form so we work on exactly what matters to your firm:", "",
      link, "",
      `What happens next: ${p.when}`,
      `Our promise: ${p.promise}`,
    ];
    if (opts.deskLink) lines.push("", `Your desk is now on ${planName}:`, opts.deskLink);
    if (opts.noDesk) lines.push("", `Create your free desk with this same email and it starts on ${planName} by itself: ${publicUrl(env)}/start?desk=tender_esg`);
  }
  lines.push("", supportLine(env), "", signer(env), "Bidfold");
  return mail.sendNow(env, ctx, { to: order.email, subject, body: lines.join("\n"), kind: "licence", ref: order.order_id });
}

// ---------------------------------------------------------------- intake
export const INTAKE = {
  bid: [
    { k: "firm", label: "Firm name", req: true },
    { k: "countries", label: "Countries you bid in", req: true, hint: "for example: Kenya, Uganda, Tanzania" },
    { k: "sectors", label: "Sectors and types of work", req: true, hint: "for example: water supply design and supervision, ESIA, resettlement" },
    { k: "size", label: "Contract sizes you can carry", hint: "for example: USD 50,000 to 2 million" },
    { k: "proof", label: "Your strongest past projects (2 or 3)", area: true, hint: "client, year, value, your role" },
    { k: "avoid", label: "Work you never want to see", area: true },
    { k: "contact", label: "Best way and time to reach you", hint: "email, WhatsApp number, time zone" },
  ],
  complete: [
    { k: "firm", label: "Firm name", req: true },
    { k: "countries", label: "Countries you bid in", req: true, hint: "for example: South Africa, Botswana, Namibia" },
    { k: "sectors", label: "Sectors and types of work", req: true, hint: "for example: cleaning, building, supply, delivery, consulting and training" },
    { k: "size", label: "Contract sizes you can carry", hint: "for example: USD 10,000 to 250,000" },
    { k: "proof", label: "Your strongest past projects (2 or 3)", area: true, hint: "client, year, value, your role" },
    { k: "avoid", label: "Work you never want to see", area: true },
    { k: "contact", label: "Best way and time to reach you", req: true, hint: "email, WhatsApp number, time zone" },
    { k: "times", label: "Three times that suit your onboarding call", hint: "include your time zone" },
    { k: "channel", label: "Video link or WhatsApp number" },
    { k: "goal", label: "What should Bidfold configure across your desks?", area: true, req: true },
  ],
  memo: [
    { k: "firm", label: "Firm name", req: true },
    { k: "tender", label: "The tender: link or reference", req: true, hint: "Notice link (World Bank, UN, TED, a national portal) or reference number" },
    { k: "deadline", label: "Submission deadline", hint: "as written in the notice" },
    { k: "firm_profile", label: "About your firm for this tender", area: true, req: true, hint: "turnover, years in business, similar contracts, key experts you would propose" },
    { k: "worry", label: "What worries you most about this one?", area: true },
    { k: "contact", label: "Where should the memo go?", hint: "email (default: the one you paid with) or WhatsApp" },
  ],
  check: [
    { k: "firm", label: "Firm name", req: true },
    { k: "tender", label: "The tender: link or reference", req: true, hint: "Notice link (World Bank, UN, TED, a national portal) or reference number" },
    { k: "deadline", label: "Submission deadline", req: true, hint: "as written in the notice" },
    { k: "pack", label: "Link to your bid pack", req: true, hint: "a Google Drive, Dropbox or OneDrive folder link that anyone with the link can view: the tender documents and your draft bid" },
    { k: "worry", label: "Anything you are unsure about?", area: true, hint: "for example: the bid security wording, a missing certificate, a key expert's CV" },
    { k: "contact", label: "Where should the list go?", hint: "email (default: the one you paid with) or WhatsApp" },
  ],
  setup: [
    { k: "firm", label: "Firm name", req: true },
    { k: "desk", label: "Which desk", req: true, hint: "tender, customs/freight/IP, or DMC/safari" },
    { k: "times", label: "Three times that suit you for a 45-minute call", req: true, hint: "with your time zone" },
    { k: "channel", label: "Video link or WhatsApp number" },
    { k: "goal", label: "What should Bidfold do for your firm?", area: true },
  ],
};

export async function saveIntake(env, ctx, order, body) {
  const p = PRODUCTS[order.product];
  if (!p || !p.intake) return { ok: false, error: "This order does not need a form." };
  if (["refunded", "cancelled"].includes(order.status)) return { ok: false, error: "This order is closed." };
  const fields = INTAKE[p.intake];
  if (!fields) return { ok: false, error: "This intake form is not configured. Please contact support." };
  const data = {};
  for (const f of fields) {
    const v = clip(body[f.k], f.area ? 2000 : 300);
    if (f.req && !v) return { ok: false, error: `Please fill in: ${f.label}.` };
    data[f.k] = v;
  }
  const at = nowIso();
  await env.DB.prepare("UPDATE orders SET intake = ?, status = CASE WHEN status = 'paid' THEN 'intake' ELSE status END, updated_at = ? WHERE order_id = ?").bind(JSON.stringify(data), at, order.order_id).run();
  await audit(env.DB, "INTAKE", order.unit_id || "", `${order.product} ${order.order_id}`);
  const owner = String(env.OWNER_EMAIL || env.SUPPORT_EMAIL || "").trim();
  if (owner && mail.mailArmed(env)) {
    const text = [`New ${p.name} intake from ${order.email} (order ${order.order_id}).`, `Promise: ${p.when}`, "",
      ...fields.map((f) => `${f.label}:\n${data[f.k] || "-"}\n`), `Deliver from the console: ${publicUrl(env)}/admin (Orders tab).`].join("\n");
    await mail.sendNow(env, ctx, { to: owner, subject: `[Bidfold] ${p.name} intake: ${clip(data.firm, 60)}`, body: text, kind: "notice", ref: order.order_id });
  }
  return { ok: true, message: "Thank you. We have everything we need and the clock on our promise has started. You will hear from us by email." };
}

// Owner delivers a memo / shortlist / call summary. One-time services close; Bid Desk stays active.
export async function deliver(env, ctx, order, title, body) {
  const t = clip(title, 160), b = clip(body, 20000);
  if (!t || !b) return { ok: false, error: "Title and text are required." };
  const at = nowIso();
  await env.DB.prepare("INSERT INTO deliverables (order_id, title, body, created_at) VALUES (?, ?, ?, ?)").bind(order.order_id, t, b, at).run();
  const closes = PRODUCTS[order.product].billing === "one_time";
  await env.DB.prepare("UPDATE orders SET status = ?, delivered_at = ?, updated_at = ? WHERE order_id = ?").bind(closes ? "delivered" : "active", at, at, order.order_id).run();
  await audit(env.DB, "DELIVERED", order.unit_id || "", `${order.product} ${order.order_id}: ${t}`);
  let emailed = false;
  if (mail.mailArmed(env)) {
    const link = await orderLink(env, order);
    emailed = Boolean(await mail.sendNow(env, ctx, { to: order.email, subject: `${PRODUCTS[order.product].name}: ${t}`, kind: "notice", ref: order.order_id,
      body: ["Hello,", "", b, "", "---", `This is also saved on your order page: ${link}`, "", supportLine(env), "", signer(env), "Bidfold"].join("\n") }));
  }
  return { ok: true, emailed };
}

// ---------------------------------------------------------------- Monday tender email (double opt-in)
async function subToken(env, email, purpose) {
  return (await hmacHex(env.DESKOS_LICENSE_SECRET, `sub|${purpose}|${email}`)).slice(0, 32);
}
export async function subLink(env, email, purpose) {
  return `${publicUrl(env)}/tenders/${purpose}?e=${encodeURIComponent(email)}&t=${await subToken(env, email, purpose)}`;
}
export async function checkSubToken(env, email, purpose, t) {
  if (!isEmail(email)) return false;
  return safeEqual(String(t || ""), await subToken(env, email, purpose));
}

export async function subscribe(env, ctx, body) {
  const email = String(body.email || "").trim().toLowerCase();
  const cc = String(body.country_code || "").toUpperCase();
  if (!isEmail(email)) return { ok: false, error: "Enter a valid email address." };
  if (!regionOf(cc)) return { ok: false, error: "Choose your country from the list." };
  if (!mail.mailArmed(env)) return { ok: false, error: "The Monday email opens soon: our mail is not set up yet." };
  const kws = keywordList(body.keywords).join(", ").slice(0, 300);
  const existing = await env.DB.prepare("SELECT * FROM subscribers WHERE email = ?").bind(email).first();
  const at = nowIso();
  if (existing && existing.status === "active") {
    await env.DB.prepare("UPDATE subscribers SET country_code = ?, keywords = ? WHERE email = ?").bind(cc, kws, email).run();
    return { ok: true, message: `You are already on the Monday email. We updated it to ${countryName(cc)}.` };
  }
  await env.DB.prepare("INSERT INTO subscribers (email, country_code, keywords, status, created_at) VALUES (?, ?, ?, 'pending', ?) ON CONFLICT(email) DO UPDATE SET country_code = excluded.country_code, keywords = excluded.keywords, status = 'pending'")
    .bind(email, cc, kws, at).run();
  // asking to subscribe is consent for this email only; an earlier unsubscribe from cold mail is lifted
  await env.DB.prepare("DELETE FROM mail_suppress WHERE email = ? AND reason = 'unsubscribed'").bind(email).run();
  await mail.sendNow(env, ctx, { to: email, kind: "welcome", ref: "subscribe", subject: `Confirm: open tenders in ${countryName(cc)}, every Monday`, body: [
    "Hello,", "",
    `Someone (we hope you) asked for a short Monday email with the open tenders in ${countryName(cc)}, gathered from ${SOURCE_COUNT} public sources (World Bank, UN agencies, the EU's TED and national portals).`, "",
    "One click confirms it:", await subLink(env, email, "confirm"), "",
    "If it was not you, ignore this message and nothing more will arrive.", "", "Bidfold"].join("\n") });
  return { ok: true, message: "Almost there: we sent you one email. Click the link inside to confirm." };
}

export async function confirmSub(env, email) {
  const r = await env.DB.prepare("UPDATE subscribers SET status = 'active', confirmed_at = ? WHERE email = ? AND status != 'active'").bind(nowIso(), email).run();
  return Number(r.meta && r.meta.changes) > 0;
}
export async function leaveSub(env, email) {
  await env.DB.prepare("UPDATE subscribers SET status = 'left' WHERE email = ?").bind(email).run();
}

export function weeklyBody(cc, notices, keywords, links) {
  const name = countryName(cc);
  const head = notices.length === 1 ? `One tender is open in ${name} this week.`
    : notices.length >= 20 ? `Here are the 20 open tenders in ${name} that close soonest this week.` : `${notices.length} tenders are open in ${name} this week.`;
  const lines = ["Good morning,", "", head];
  if (keywords) lines.push(`(Filtered by your words: ${keywords}.)`);
  lines.push("");
  for (const n of notices) lines.push(`- ${n.title}${n.deadline ? ` (closes ${n.deadline})` : ""}`, `  ${[sourceShort(n.source || "worldbank"), n.org].filter(Boolean).join(" · ")}. ${n.url}`, "");
  lines.push("Before you open one, ask the hard question first: does it deserve your best people? The free scorecard helps:", links.scorecard, "",
    "Want these every morning, filtered for your sectors, with calculators and a place to track them? Your free desk:", links.start, "",
    "---", `You get this because you confirmed the Bidfold Monday email for ${name}. Leave with one click: ${links.leave}`, "Bidfold");
  return lines.join("\n");
}

// Queues at most WEEKLY_BATCH Monday emails a run, to subscribers not emailed in the last 6.5 days.
// Countries with no open notice that week get nothing (no empty emails); they are checked again next week.
export async function weeklyDigests(env, opts = {}) {
  const out = { queued: 0, quiet: 0 };
  if (!mail.mailArmed(env)) return out;
  const since = new Date(Date.now() - 6.5 * 864e5).toISOString();
  const due = (await env.DB.prepare("SELECT * FROM subscribers WHERE status = 'active' AND (last_sent = '' OR last_sent < ?) ORDER BY last_sent, created_at LIMIT ?").bind(since, opts.max || WEEKLY_BATCH).all()).results || [];
  const base = publicUrl(env);
  for (const s of due) {
    const list = await countryNotices(env, s.country_code, { limit: 20, keywords: s.keywords, fetch: opts.fetch });
    await env.DB.prepare("UPDATE subscribers SET last_sent = ? WHERE email = ?").bind(nowIso(), s.email).run();
    if (!list.length) { out.quiet++; continue; }
    const body = weeklyBody(s.country_code, list, s.keywords, { scorecard: `${base}/files/Bidfold-bid-no-bid-scorecard.xlsx`, start: `${base}/start?desk=tender_esg&country=${s.country_code}`, leave: await subLink(env, s.email, "leave") });
    const id = await mail.enqueue(env, { to: s.email, subject: `${list.length >= 20 ? "20+" : list.length} open tender${list.length === 1 ? "" : "s"} in ${countryName(s.country_code)} this week`, body, kind: "weekly", ref: "weekly" });
    if (id) out.queued++;
  }
  return out;
}

export const ALL_COUNTRIES = Object.values(REGIONS).flatMap((r) => Object.entries(r.countries)).sort((a, b) => a[1].localeCompare(b[1]));
