// Shop: what happens after somebody pays (orders, intake, delivery, pack downloads) and the free
// Monday tender email (double opt-in). Services are delivered by a person; the code only carries
// the order from payment to delivery and keeps the promise dates visible.
import { PRODUCTS, REGIONS, SOURCE_COUNT, countryName, regionOf, sourceShort } from "./catalog.js";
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

// Which Bidfold product a Whop event is about. Order of evidence: product metadata set by
// scripts/whop/provision (deskos_product), then plan ids from WHOP_PLAN_<ENV>. With no plan ids
// configured at all, any paid event means Pro (the original single-product behaviour).
export function resolveProduct(env, d = {}) {
  const metas = [d.metadata, d.product && d.product.metadata, d.plan && d.plan.metadata, d.membership && d.membership.metadata, d.access_pass && d.access_pass.metadata];
  for (const m of metas) if (m && m.deskos_product) return m.deskos_product !== "free" && PRODUCTS[m.deskos_product] ? m.deskos_product : ""; // "free" or unknown: never a paid product (legacy one-offs still resolve and deliver)
  const planId = String(d.plan_id || (d.plan && d.plan.id) || (d.membership && d.membership.plan_id) || "");
  let anyConfigured = false;
  for (const id of Object.keys(PRODUCTS)) {
    const ids = planIds(env, id);
    if (ids.length) anyConfigured = true;
    if (planId && ids.includes(planId)) return id;
  }
  if (!anyConfigured) return "pro";
  return planId ? "" : "pro"; // plan ids configured but the event names no plan: the original behaviour (Pro)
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
    subject = `${p.name}: one short form and we start`;
    lines = [
      "Hello,", "",
      `Thank you for choosing ${p.name}. From here, a person at Bidfold takes it on.`, "",
      "Please fill in the short intake form so we work on exactly what matters to your firm:", "",
      link, "",
      `What happens next: ${p.when}`,
      `Our promise: ${p.promise}`,
    ];
    if (opts.deskLink) lines.push("", "Your desk (now on Pro while Bid Desk runs):", opts.deskLink);
    if (opts.noDesk) lines.push("", `Bid Desk includes Bidfold Pro. Create your free desk with this same email and it starts on Pro by itself: ${publicUrl(env)}/start?desk=tender_esg`);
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
  // An earlier stop or bounce is never erased by a form submission. Suppression covers cold
  // outreach and desk mail, so removing the row here could restart cold contact with someone
  // who opted out. The request is recorded, but no email is sent while suppression stands and
  // the reply says so instead of promising an email that the queue will refuse.
  const suppressed = await env.DB.prepare("SELECT 1 AS x FROM mail_suppress WHERE lower(email) = ?").bind(email).first();
  if (suppressed) return { ok: true, message: "We have your request for this country. This address previously asked us to stop emailing, so nothing has been sent and our team reviews that first. Reply to any Bidfold email if you want the block lifted." };
  await mail.sendNow(env, ctx, { to: email, kind: "welcome", ref: "subscribe", subject: `Confirm: open tenders in ${countryName(cc)}, every Monday`, body: [
    "Hello,", "",
    `Someone (we hope you) asked for a short Monday email with the open tenders in ${countryName(cc)}, gathered from ${SOURCE_COUNT} public sources (World Bank, UN agencies, the EU's TED and national portals).`, "",
    "One click confirms it:", await subLink(env, email, "confirm"), "",
    "If it was not you, ignore this message and nothing more will arrive.", "", "Bidfold"].join("\n") });
  return { ok: true, message: "Almost there: we sent you one email. Click the link inside to confirm." };
}

export async function confirmSub(env, email) {
  // Only a sign-up that is waiting for its double opt-in may become active. The confirm
  // link is deterministic and never expires, so a looser condition would let an old link
  // revive a subscriber who left. Returns the resulting state so the page can be truthful.
  const r = await env.DB.prepare("UPDATE subscribers SET status = 'active', confirmed_at = ? WHERE email = ? AND status = 'pending'").bind(nowIso(), email).run();
  if (Number(r.meta && r.meta.changes) > 0) return "active";
  const row = await env.DB.prepare("SELECT status FROM subscribers WHERE email = ?").bind(email).first();
  return row ? String(row.status || "unknown") : "absent";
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
