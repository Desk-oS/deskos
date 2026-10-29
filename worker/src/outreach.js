// Outreach: one honest first touch per business found on OpenStreetMap, plus buyer emails.
import { DESKS, countryName } from "./catalog.js";
import { clip, hmacHex, nowIso, publicUrl, today } from "./lib.js";
import * as mail from "./mail.js";

export async function isBlocked(db, email) {
  const em = String(email || "").trim().toLowerCase();
  const dom = em.split("@")[1] || "";
  const r = await db.prepare("SELECT 1 AS x FROM dnc WHERE entry = ? OR entry = ? LIMIT 1").bind(em, dom).first();
  return Boolean(r);
}

export async function unsubscribeUrl(env, email) {
  const em = String(email).trim().toLowerCase();
  const t = (await hmacHex(env.DESKOS_LICENSE_SECRET, `unsub|${em}`)).slice(0, 32);
  return `${publicUrl(env)}/unsubscribe?e=${encodeURIComponent(em)}&t=${t}`;
}

export const mailOpts = (env) => ({ isBlocked: (to) => isBlocked(env.DB, to), unsubscribeUrl: (to) => unsubscribeUrl(env, to) });

export async function domainHasMx(domain, fetcher = fetch) {
  try {
    const r = await fetcher(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, { headers: { Accept: "application/dns-json" } });
    if (!r.ok) return true; // do not drop a lead because DNS-over-HTTPS hiccuped
    const d = await r.json();
    return Array.isArray(d.Answer) && d.Answer.some((a) => a.type === 15);
  } catch { return true; }
}

const CATEGORY_WORDS = {
  travel_agent: "travel agency", tour_operator: "tour operator", guide: "guiding business", travel_agency: "travel agency",
  logistics: "logistics company", customs_broker: "customs broker", freight_forwarder: "freight forwarder", forwarder: "freight forwarder", lawyer: "law practice",
  engineer: "engineering firm", consulting: "consultancy", environmental: "environmental consultancy", surveyor: "surveying firm", architect: "architecture practice",
};

export function firstTouch(env, lead) {
  const desk = DESKS[lead.desk];
  const base = publicUrl(env);
  const start = `${base}/start?desk=${lead.desk}&country=${lead.country_code}`;
  const where = [lead.city, countryName(lead.country_code)].filter(Boolean).join(", ");
  const what = CATEGORY_WORDS[lead.category] || "business";
  const feedLine = desk.feed === "worldbank"
    ? `It also lists open World Bank procurement notices for ${countryName(lead.country_code)}, refreshed daily from the World Bank's public notices.`
    : "It does not come with a news feed for your trade yet: you log the items you care about, and if you add your own free AI key it scores them for you.";
  const sender = clip(env.SENDER_NAME || "The DeskOS team", 60);
  const subject = `A free ${desk.name} for ${clip(lead.name, 60)}`;
  const body = [
    `Hello ${clip(lead.name, 80)} team,`,
    "",
    `I found ${clip(lead.name, 80)} on OpenStreetMap, listed as a ${what}${where ? ` in ${where}` : ""}.`,
    "",
    `I make DeskOS, a free web desk for ${desk.audience}. It has ten working calculators, for example ${desk.examples.join(", ")}, and the same calculators as an Excel workbook.`,
    feedLine,
    "",
    `The free desk costs nothing and needs no card. Set one up here: ${start}`,
    `Or look first at a sample desk: ${base}/sample/${lead.desk}`,
    "",
    "If this is not useful, no reply is needed and I will not follow up.",
    "",
    sender,
    "DeskOS",
  ].join("\n");
  return { subject, body };
}

// Queues today's first touches. Caps: COLD_DAILY (default 12) per UTC day, never more than once per address.
export async function queueFirstTouches(env, opts = {}) {
  const out = { queued: 0, skipped: [], reason: "" };
  if (String(env.AUTO_OUTREACH || "off") !== "on" && !opts.manual) { out.reason = "AUTO_OUTREACH is off"; return out; }
  if (!mail.mailArmed(env)) { out.reason = "no mail lane armed"; return out; }
  const postal = String(env.POSTAL_ADDRESS || "").trim();
  if (postal.length < 10) { out.reason = "POSTAL_ADDRESS not set (cold email must carry a postal address)"; return out; }
  const cap = Math.max(0, Math.min(40, Number(env.COLD_DAILY || 12)));
  const already = Number(((await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'first' AND created_at >= ?").bind(`${today()}T00:00:00`).first()) || {}).n) || 0;
  let room = Math.min(cap - already, opts.max || 99);
  if (room <= 0) { out.reason = "daily cold cap reached"; return out; }
  const leads = (await env.DB.prepare("SELECT * FROM leads WHERE status = 'new' AND email != '' ORDER BY created_at LIMIT ?").bind(Math.min(room * 2, 30)).all()).results || [];
  const fetcher = opts.fetch || fetch;
  for (const l of leads) {
    if (room <= 0) break;
    const to = l.email.toLowerCase();
    let why = "";
    if (await isBlocked(env.DB, to)) why = "dnc";
    else if (await env.DB.prepare("SELECT 1 AS x FROM outbox WHERE to_email = ? AND kind = 'first' LIMIT 1").bind(to).first()) why = "already contacted";
    else if (await env.DB.prepare("SELECT 1 AS x FROM units WHERE email = ? LIMIT 1").bind(to).first()) why = "already has a desk";
    else if (!(await domainHasMx(to.split("@")[1], fetcher))) why = "domain receives no mail";
    if (why) {
      await env.DB.prepare("UPDATE leads SET status = 'skip', note = ?, updated_at = ? WHERE lead_id = ?").bind(why, nowIso(), l.lead_id).run();
      out.skipped.push({ lead_id: l.lead_id, why });
      continue;
    }
    const t = firstTouch(env, l);
    const body = `${t.body}\n\n--\nNot interested? Unsubscribe in one click: ${await unsubscribeUrl(env, to)} (or reply "stop").\nDeskOS · ${postal}`;
    const id = await mail.enqueue(env, { to, subject: t.subject, body, kind: "first", ref: l.lead_id });
    if (id) {
      await env.DB.prepare("UPDATE leads SET status = 'contacted', updated_at = ? WHERE lead_id = ?").bind(nowIso(), l.lead_id).run();
      out.queued++;
      room--;
    }
  }
  return out;
}

export function supportLine(env) {
  const parts = [];
  if (env.SUPPORT_EMAIL) parts.push(`email ${env.SUPPORT_EMAIL}`);
  if (env.SUPPORT_WHATSAPP) parts.push(`WhatsApp ${env.SUPPORT_WHATSAPP}`);
  return parts.length ? `Questions: ${parts.join(" or ")}, or just reply to this email.` : "Questions: just reply to this email.";
}

export async function sendDeskLink(env, ctx, unit, link, reason = "new") {
  const desk = DESKS[unit.desk];
  const subject = reason === "new" ? `Your DeskOS desk is ready: ${desk.name}` : "Your DeskOS desk link";
  const body = [
    `Hello ${unit.firm_name} team,`,
    "",
    reason === "new" ? `Your free DeskOS desk (${desk.name}) is ready. Open it here (keep this link private, it is your login):` : "Here is the private link to your DeskOS desk (it is your login, keep it private):",
    "",
    link,
    "",
    "What is inside: ten calculators for your trade, a signals list, your assets and keywords, and AI scoring with your own key.",
    desk.feed_note,
    "",
    supportLine(env),
    "",
    "DeskOS",
  ].join("\n");
  return mail.sendNow(env, ctx, { to: unit.email, subject, body, kind: "welcome", ref: unit.unit_id }, mailOpts(env));
}

