// Outreach: one honest first touch per business found on OpenStreetMap, plus buyer emails.
import { DESKS, SOURCE_COUNT, countryName, sourceShort } from "./catalog.js";
import { countryNotices } from "./feeds.js";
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

// The open notices for one country, soonest deadline first (for a personal, checkable first line).
export function openForCountry(notices, cc) {
  const day = new Date().toISOString().slice(0, 10);
  return (notices || []).filter((n) => n.cc === cc && (!n.deadline || n.deadline >= day))
    .sort((x, y) => (x.deadline || "9999").localeCompare(y.deadline || "9999"));
}

// One personal first touch. Every fact in it is checkable: where we found the firm (OpenStreetMap)
// and, for tender firms, a real open tender in their own country that morning, named with its source.
export function firstTouch(env, lead, notices = []) {
  const desk = DESKS[lead.desk];
  const base = publicUrl(env);
  const start = `${base}/start?desk=${lead.desk}&country=${lead.country_code}`;
  const country = countryName(lead.country_code);
  const where = [lead.city, country].filter(Boolean).join(", ");
  const what = CATEGORY_WORDS[lead.category] || "business";
  const name = clip(lead.name, 80);
  const sender = clip(env.SENDER_NAME || "The DeskOS team", 60);
  const found = `I came across ${name} on OpenStreetMap, listed as ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what}${where ? ` in ${where}` : ""}.`;
  let subject, middle;
  if (desk.feed) {
    const open = openForCountry(notices, lead.country_code);
    if (open.length) {
      const n = open[0];
      const many = open.length >= 30 ? "30 or more" : String(open.length);
      subject = `${name}: ${many} open tender${open.length === 1 ? "" : "s"} in ${country} today`;
      middle = [
        `This morning ${open.length === 1 ? "there is one open public tender" : `there are ${many} open public tenders`} for ${country} across the sources DeskOS reads. ${open.length === 1 ? "It" : "The next one to close"} (${sourceShort(n.source || "worldbank")}):`,
        `"${clip(n.title, 160)}"${n.org ? ` (${clip(n.org, 80)})` : ""}${n.deadline ? `, deadline ${n.deadline}` : ""}`,
        n.url,
        "",
        `Finding a notice like that with four days to go usually costs a firm its weekend, and its best people their patience. I built DeskOS so it does not have to go that way: a free desk that gathers open tenders from ${SOURCE_COUNT} public sources (World Bank, UN agencies, the EU's TED and national portals) into one place every morning, beside ten calculators for the sums otherwise done at midnight (` + desk.examples.join(", ") + ").",
      ];
    } else {
      subject = `A quieter way to watch tenders in ${country}`;
      middle = [
        `Tenders for ${country} come in waves, and the one that fits your firm tends to appear in the week nobody is looking. I built DeskOS to do the looking: a free desk that reads ${SOURCE_COUNT} public tender sources every morning (World Bank, UN agencies, the EU's TED and national portals) and keeps what is open beside ten calculators for tender sums (${desk.examples.join(", ")}).`,
        "",
        `If you only want to decide faster, the free bid / no-bid scorecard may be the most useful thing in this email: ${base}/files/DeskOS-bid-no-bid-scorecard.xlsx`,
      ];
    }
  } else if (lead.desk === "customs_ip") {
    subject = `${name}: so the demurrage never eats the margin again`;
    middle = [
      "You may know the moment: the quote went out clean, then the container sat two days longer than planned, or the duty and VAT came out different from what the client was told, and the margin quietly disappeared.",
      "",
      `I built DeskOS for ${desk.audience}: a free web desk with ten working calculators (${desk.examples.join(", ")}), each showing its formula, and the same calculators as an Excel workbook.`,
      `There is also a free one-page cheat sheet on the order of landed-cost sums: ${base}/free/landed-cost`,
    ];
  } else {
    subject = `${name}: price the trip so the profit survives it`;
    middle = [
      "A safari quote can look healthy on paper and still lose money once operator commission, park fees, levies and the exchange rate have each had their turn.",
      "",
      `I built DeskOS for ${desk.audience}: a free web desk with ten working calculators (${desk.examples.join(", ")}), each showing its formula, and the same calculators as an Excel workbook.`,
      `There is also a free cheat sheet on safari quote margins: ${base}/free/safari-margin`,
    ];
  }
  const body = [
    `Hello ${name} team,`, "", found, "", ...middle, "",
    `It is free, needs no card, and takes a minute: ${start}`,
    `Or look at a sample desk first: ${base}/sample/${lead.desk}`, "",
    "If this is not for you, no reply is needed and I will not write again.", "",
    sender, "DeskOS",
  ].join("\n");
  return { subject: clip(subject, 180), body };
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
  const byCountry = new Map();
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
    let notices = [];
    if (DESKS[l.desk] && DESKS[l.desk].feed) {
      if (!byCountry.has(l.country_code)) byCountry.set(l.country_code, await countryNotices(env, l.country_code, { limit: 30, fetch: opts.fetch }));
      notices = byCountry.get(l.country_code);
    }
    const t = firstTouch(env, l, notices);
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
  const firstStep = desk.feed
    ? "A good first five minutes: open the Signals tab and look at what is open in your region today (your own country comes first), then put three words that describe your work under Assets and keywords."
    : "A good first five minutes: open the Calculators tab and run the one you did by hand most recently, with real numbers. If the answer surprises you, that is the point.";
  const body = [
    `Hello ${unit.firm_name} team,`,
    "",
    reason === "new" ? `Welcome to DeskOS. Your ${desk.name} is ready. Open it here (keep this link private, it is your login):` : "Here is the private link to your DeskOS desk (it is your login, keep it private):",
    "",
    link,
    "",
    reason === "new" ? firstStep : "What is inside: ten calculators for your trade, a signals list, your assets and keywords, and AI scoring with your own key.",
    desk.feed_note,
    "",
    supportLine(env),
    "",
    clip(env.SENDER_NAME || "The DeskOS team", 60),
    "DeskOS",
  ].join("\n");
  return mail.sendNow(env, ctx, { to: unit.email, subject, body, kind: "welcome", ref: unit.unit_id }, mailOpts(env));
}

