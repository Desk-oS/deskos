// Outreach v2 (owner 2026-11-04): an honest sequence per business found on OpenStreetMap, plus buyer emails.
//   T1   plain text, NO links, no attachments; ends "reply and I will send the link".
//   link a real reply gets the links at once, in the same thread, from the same box (checkReplies, hourly).
//   T2   day 7 with no reply: the links, threaded.   T3  day 14: one last short nudge.   Then never again.
// Daily cap (T1+T2+T3) ramps 10 -> 25 -> 50 from 5 Nov 2026; the brake pauses new T1s on bounces > 5% or stops > 3%.
import { DESKS, SOURCE_COUNT, countryName, sourceShort } from "./catalog.js";
import { countryNotices } from "./feeds.js";
import { awardStats } from "./awards.js";
import { buildPdf } from "./pdf.js";
import { FREE_PAGES } from "./free.js";
import { clip, hmacHex, isEmail, nowIso, publicUrl } from "./lib.js";
import * as mail from "./mail.js";
import { ImapSession, imapDate, quote } from "./imap.js";
import { classifyInbound, isStop as _sharedIsStop } from "./inbound.js";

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

export const mailOpts = (env) => ({ isBlocked: (to) => isBlocked(env.DB, to), unsubscribeUrl: (to) => unsubscribeUrl(env, to), attachmentsFor: (row) => followAttachments(env, row) });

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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDay = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : "");
const fmt = (n) => Number(n || 0).toLocaleString("en-US");

// Award leads (harvest/awards.py): the firm is named in a public World Bank award notice. The first touch names that
// tender, its country and date, and the number of firms that bid. It never says the firm was rejected or scored low,
// even when the notice does: that is theirs to share, not ours to tell. stats = the award_stats numbers.
export function awardTouch(env, lead, stats) {
  let n = {};
  try { n = JSON.parse(lead.note || "{}"); } catch { n = {}; }
  const name = clip(lead.name, 80);
  const country = n.c || countryName(lead.country_code);
  const sender = clip(env.SENDER_NAME || "The Bidfold team", 60);
  const title = clip(n.t || "the contract", 150);
  const when = longDay(n.d);
  const bidders = Number(n.n) || 0;
  const s = stats || {};
  const named = bidders > 1 ? `Your firm is named in it, one of ${bidders} firms that bid.` : "Your firm is named in it.";
  const intro = `I was reading the World Bank's award notice for "${title}" in ${country}${when ? `, published on ${when}` : ""}. ${named}`;
  const field = s.firms ? `In the last twelve months, ${fmt(s.firms)} local firms were named as bidders in World Bank award notices across Southern and East Africa, and ${fmt(s.no_win)} of them did not win a single contract. Of the bids that were set aside, ${s.admin_pct}% fell on paperwork, such as eligibility, missing documents or a late or unsigned bid, and ${s.tech_pct}% on the technical score.` : "";
  let subject, middle;
  if (n.r === "won") {
    subject = `${name}: after the ${clip(title, 60)} award`;
    middle = [intro, "", "Congratulations: the notice names you as the winner. You will know better than anyone what that bid cost: the CVs chased, the methodology rewritten at night, the security found somewhere.",
      "", "The firms you beat will be back with sharper prices next time. " + (field ? field + " " : "") + "The firms that keep winning are usually the ones who know what the last contract went for.",
      "", `I built Bidfold so that small firms bid with what the big ones know: who won each contract in ${country}, at what price, against how many bidders, and the published reasons the other bids fell. I have the last 90 days of awards in ${country} in one table, free, and I would be glad to send it, with a free desk that brings the new tenders every morning.`];
  } else {
    subject = `${name}: the ${clip(title, 60)} tender`;
    middle = [intro, "", "A bid like that takes weeks: the CVs chased, the methodology rewritten at night, the bid security found somewhere. Then the notice goes up with another name on the first line, and the weeks go with it.",
      "", (field ? `You are far from alone. ${field}` : "You are far from alone: most firms named in these notices win nothing in a year.") + " None of that is about how good a firm is at the work. It is about the parts of the bid nobody has time to check.",
      "", `I built Bidfold so that small firms bid with what the big ones know: who won each contract in ${country}, at what price, against how many bidders, and the published reasons the other bids fell. I have the last 90 days of awards in ${country} in one table, free, and I would be glad to send it, with a free desk that brings the new tenders every morning.`];
  }
  const body = [`Hello ${name} team,`, "", ...middle, "", "If you would like it, just reply to this email and I will send it. No card, nothing to sign.", "", sender, "Bidfold"].join("\n");
  return { subject: clip(subject, 180), body };
}

// One personal first touch. Every fact in it is checkable: where we found the firm (OpenStreetMap)
// and, for tender firms, a real open tender in their own country that morning, named with its source.
export function firstTouch(env, lead, notices = [], stats = null) {
  if (lead.source === "wb_award") return awardTouch(env, lead, stats);
  const desk = DESKS[lead.desk];
  const country = countryName(lead.country_code);
  const where = [lead.city, country].filter(Boolean).join(", ");
  const what = CATEGORY_WORDS[lead.category] || "business";
  const name = clip(lead.name, 80);
  const sender = clip(env.SENDER_NAME || "The Bidfold team", 60);
  const found = `I came across ${name} on OpenStreetMap, listed as ${/^[aeiou]/i.test(what) ? "an" : "a"} ${what}${where ? ` in ${where}` : ""}.`;
  let subject, middle;
  if (desk.feed) {
    const open = openForCountry(notices, lead.country_code);
    if (open.length) {
      const n = open[0];
      const many = open.length >= 30 ? "30 or more" : String(open.length);
      subject = `${name}: ${many} open tender${open.length === 1 ? "" : "s"} in ${country} today`;
      middle = [
        `This morning ${open.length === 1 ? "there is one open public tender" : `there are ${many} open public tenders`} for ${country} across the sources Bidfold reads. ${open.length === 1 ? "It" : "The next one to close"} (${sourceShort(n.source || "worldbank")}):`,
        `"${clip(n.title, 160)}"${n.org ? ` (${clip(n.org, 80)})` : ""}${n.deadline ? `, deadline ${n.deadline}` : ""}`,
        "",
        `Finding a notice like that with four days to go usually costs a firm its weekend, and its best people their patience. I built Bidfold so it does not have to go that way: a free desk that gathers open tenders from ${SOURCE_COUNT} public sources (World Bank, UN agencies, the EU's TED and national portals) into one place every morning, beside ten calculators for the sums otherwise done at midnight (` + desk.examples.join(", ") + ").",
      ];
    } else {
      subject = `A quieter way to watch tenders in ${country}`;
      middle = [
        `Tenders for ${country} come in waves, and the one that fits your firm tends to appear in the week nobody is looking. I built Bidfold to do the looking: a free desk that reads ${SOURCE_COUNT} public tender sources every morning (World Bank, UN agencies, the EU's TED and national portals) and keeps what is open beside ten calculators for tender sums (${desk.examples.join(", ")}).`,
        "",
        "If you only want to decide faster, there is also a free bid / no-bid scorecard (an Excel sheet) that I can send along with the link.",
      ];
    }
  } else if (lead.desk === "customs_ip") {
    subject = `${name}: so the demurrage never eats the margin again`;
    middle = [
      "You may know the moment: the quote went out clean, then the container sat two days longer than planned, or the duty and VAT came out different from what the client was told, and the margin quietly disappeared.",
      "",
      `I built Bidfold for ${desk.audience}: a free web desk with ten working calculators (${desk.examples.join(", ")}), each showing its formula, and the same calculators as an Excel workbook.`,
      "There is also a free one-page cheat sheet on the order of landed-cost sums, which I can send along with the link.",
    ];
  } else {
    subject = `${name}: price the trip so the profit survives it`;
    middle = [
      "A safari quote can look healthy on paper and still lose money once operator commission, park fees, levies and the exchange rate have each had their turn.",
      "",
      `I built Bidfold for ${desk.audience}: a free web desk with ten working calculators (${desk.examples.join(", ")}), each showing its formula, and the same calculators as an Excel workbook.`,
      "There is also a free cheat sheet on safari quote margins, which I can send along with the link.",
    ];
  }
  const body = [
    `Hello ${name} team,`, "", found, "", ...middle, "",
    "It is free and needs no card. If you would like to try it, just reply to this email and I will send you the link, with a sample desk to look at first.", "",
    sender, "Bidfold",
  ].join("\n");
  return { subject: clip(subject, 180), body };
}

// ---------------------------------------------------------------- the sequence after T1
export const RAMP_START = "2026-11-05";
const DAY = 864e5;
export function outreachRamp(now = Date.now(), start = RAMP_START) {
  const days = Math.floor((now - Date.parse(`${start}T00:00:00Z`)) / DAY);
  return days < 0 ? 0 : days < 7 ? 10 : days < 14 ? 25 : 50;
}
export function brakeReason(sent, bounced, stops) {
  if (sent < 20) return "";
  // owner 2026-11-04: a wrong address or missing domain is not a failure; it never brakes or pauses outreach
  if (stops / sent > 0.03) return `brake: ${stops} stop replies in ${sent} sends this week (over 3%)`;
  return "";
}
export const footer = (postal) => `\n\n--\nNot interested? Reply "stop" and I will not write again.\nBidfold · ${postal}`;
const reSubject = (s) => (/^re:/i.test(s || "") ? s : `Re: ${s || "Bidfold"}`);

// The links a lead gets once they reply (or on day 7): their free desk, a sample, and the free sheet for their trade.
export function leadLinks(env, lead) {
  const base = publicUrl(env);
  const desk = DESKS[lead.desk] || {};
  const freebie = desk.feed ? ["The bid / no-bid scorecard (Excel)", `${base}/files/Bidfold-bid-no-bid-scorecard.xlsx`]
    : lead.desk === "customs_ip" ? ["The landed-cost cheat sheet", `${base}/free/landed-cost`] : ["The safari margin cheat sheet", `${base}/free/safari-margin`];
  const award = lead.source === "wb_award" ? [`Who won in ${countryName(lead.country_code)} in the last 90 days, with prices and bidder counts: ${base}/awards/${String(lead.country_code || "").toLowerCase()}`] : [];
  return [
    ...award,
    `Your free desk (a minute, no card): ${base}/start?desk=${lead.desk}&country=${lead.country_code}`,
    `A sample desk to look at first: ${base}/sample/${lead.desk}`,
    `${freebie[0]}: ${freebie[1]}`,
  ];
}
const pain = (lead) => (DESKS[lead.desk] && DESKS[lead.desk].feed ? "watching tenders ever turns into the weekend job again"
  : lead.desk === "customs_ip" ? "the landed-cost sums ever start eating the margin again" : "a quote ever starts eating the trip's profit again");

export function linkReply(env, lead, subject) {
  const sender = clip(env.SENDER_NAME || "The Bidfold team", 60);
  return { subject: reSubject(subject), body: ["Thank you for writing back. Here is everything:", "", ...leadLinks(env, lead), "",
    "If anything is unclear, just reply here and I will help.", "", sender, "Bidfold"].join("\n") };
}
// T2 (day 7): a gift first. Tender desks get their country's open tenders (real rows from the morning harvest,
// soonest deadline first, each with its source) plus the readiness checklist; the others get their cheat sheet.
const freeFor = (lead) => (DESKS[lead.desk] && DESKS[lead.desk].feed ? "tender-checklist" : lead.desk === "customs_ip" ? "landed-cost" : "safari-margin");
export function followUp(env, lead, subject, openCount = 0) {
  const sender = clip(env.SENDER_NAME || "The Bidfold team", 60);
  const name = clip(lead.name, 80);
  const country = countryName(lead.country_code);
  const feed = DESKS[lead.desk] && DESKS[lead.desk].feed;
  const fp = FREE_PAGES[freeFor(lead)];
  const gift = feed && openCount > 0
    ? [`I would rather give than ask twice, so I made you something. Attached is a short PDF: the ${openCount >= 15 ? "15 soonest-closing" : openCount === 1 ? "one" : String(openCount)} public tender${openCount === 1 ? "" : "s"} open for ${country} this week across the sources Bidfold reads, soonest deadline first, each with its source, followed by the readiness checklist we keep for the week the right one appears.`,
      "", "If even one line on it is work your firm could win, that is a weekend given back. The desk keeps a list like this fresh for you every morning, beside the calculators for the sums that otherwise get done at midnight:"]
    : feed
      ? ["I would rather give than ask twice, so I made you something. Attached is the tender readiness checklist: what to have in one folder before the right notice appears, so the first hour goes on deciding, not searching for a tax certificate.",
        "", "And when that notice does appear, the desk is where you would see it first:"]
      : [`I would rather give than ask twice, so attached is the ${fp.title.toLowerCase()}. ${fp.lead}`,
        "", "If it helps, the desk does those sums for you, with the formula shown each time:"];
  return { subject: reSubject(subject), body: [`Hello again ${name} team,`, "", ...gift, "", ...leadLinks(env, lead), "",
    "It is free and needs no card.", "", sender, "Bidfold"].join("\n") };
}

/** processOutbox hook: the PDF for a queued T2 (built at send time, so the tender list is that morning's). */
export async function followAttachments(env, row) {
  if (row.kind !== "follow" || !row.ref) return [];
  const lead = await env.DB.prepare("SELECT * FROM leads WHERE lead_id = ?").bind(row.ref).first();
  if (!lead) return [];
  const day = new Date().toISOString().slice(0, 10);
  const fp = FREE_PAGES[freeFor(lead)];
  const sheet = [{ p: fp.lead }, ...fp.blocks];
  if (DESKS[lead.desk] && DESKS[lead.desk].feed) {
    const country = countryName(lead.country_code);
    const open = (await countryNotices(env, lead.country_code, { limit: 15, fallback: false })).filter((n) => n.title);
    const list = open.length
      ? open.map((n) => ({ li: `${clip(n.title, 200)}${n.org ? ` (${clip(n.org, 90)})` : ""}. ${n.deadline ? `Deadline ${n.deadline}` : "Deadline in the notice"}. Source: ${sourceShort(n.source || "worldbank")}.` }))
      : [{ p: `No open notices for ${country} were listed in the sources Bidfold reads this morning. Tenders come in waves; the checklist below is what to have ready for the next one.` }];
    const blocks = [
      { p: `Made for ${clip(lead.name, 80)}, ${day}. Public notices from the sources Bidfold reads (World Bank, UN agencies, the EU's TED and national portals), soonest deadline first. Always confirm the details in the notice itself.` },
      { h: `Open tenders for ${country}` }, ...list,
      { h: fp.title }, ...sheet,
    ];
    return [{ filename: `Bidfold-${country.replace(/[^A-Za-z]+/g, "-")}-open-tenders-${day}.pdf`, content: buildPdf(`Open tenders for ${country}`, blocks) }];
  }
  return [{ filename: `Bidfold-${freeFor(lead)}.pdf`, content: buildPdf(fp.title, sheet) }];
}

export function nudge(env, lead, subject) {
  const sender = clip(env.SENDER_NAME || "The Bidfold team", 60);
  return { subject: reSubject(subject), body: [`Last note from me, and thank you for reading. If ${pain(lead)}, your desk is here:`,
    leadLinks(env, lead)[0].replace(/^[^:]+: /, ""), "", "I will not write again.", "", sender, "Bidfold"].join("\n") };
}

async function weekBrake(env, now) {
  const since = new Date(now - 7 * DAY).toISOString();
  const one = async (sql, ...b) => Number(((await env.DB.prepare(sql).bind(...b).first()) || {}).n) || 0;
  const sent = await one("SELECT COUNT(*) AS n FROM outbox WHERE kind IN ('first','follow','nudge') AND status IN ('sent','failed') AND sent_at >= ?", since);
  const bounced = await one("SELECT COUNT(*) AS n FROM mail_suppress WHERE reason = 'bounced' AND at >= ?", since);
  const stops = await one("SELECT COUNT(*) AS n FROM dnc WHERE reason IN ('reply_stop', 'unsubscribe_link') AND created_at >= ?", since);
  return brakeReason(sent, bounced, stops);
}

// Daily: T2/T3 first (owed to people already written to), then new T1s with what is left of the day's ramp.
// Caps: the ramp, COLD_DAILY (ceiling, default 50), never more than once per address.
export async function queueFirstTouches(env, opts = {}) {
  const out = { queued: 0, follows: 0, nudges: 0, skipped: [], reason: "" };
  if (String(env.AUTO_OUTREACH || "off") !== "on" && !opts.manual) { out.reason = "AUTO_OUTREACH is off"; return out; }
  if (!mail.mailArmed(env)) { out.reason = "no mail lane armed"; return out; }
  const postal = String(env.POSTAL_ADDRESS || "").trim();
  if (postal.length < 10) { out.reason = "POSTAL_ADDRESS not set (cold email must carry a postal address)"; return out; }
  const now = opts.now || Date.now();
  const cap = Math.max(0, Math.min(60, Number(env.COLD_DAILY ?? 50), outreachRamp(now, env.OUTREACH_START || RAMP_START)));
  const already = Number(((await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE kind IN ('first','follow','nudge') AND created_at >= ? AND COALESCE(error, '') NOT IN ('suppressed', 'replied', 'dnc', 'unsubscribed')").bind(`${new Date(now).toISOString().slice(0, 10)}T00:00:00`).first()) || {}).n) || 0;
  let room = Math.min(cap - already, opts.max || 99);
  out.cap = cap;
  if (room <= 0) { out.reason = "daily cold cap reached"; return out; }
  // T2 (day 7, the links) and T3 (day 14, last nudge)
  const due = new Date(now - 7 * DAY).toISOString();
  for (const [from, kind, to, make] of [["contacted", "first", "followed", followUp], ["followed", "follow", "done", nudge]]) {
    if (room <= 0) break;
    const rows = (await env.DB.prepare(`SELECT l.*, (SELECT subject FROM outbox f WHERE f.ref = l.lead_id AND f.kind = 'first' AND f.status = 'sent' ORDER BY f.id DESC LIMIT 1) AS first_subject
      FROM leads l JOIN outbox o ON o.ref = l.lead_id AND o.kind = ? AND o.status = 'sent'
      WHERE l.status = ? AND o.sent_at < ? ORDER BY o.sent_at LIMIT ?`).bind(kind, from, due, room).all()).results || [];
    for (const l of rows) {
      if (room <= 0) break;
      const to_ = l.email.toLowerCase();
      const openCount = make === followUp && DESKS[l.desk] && DESKS[l.desk].feed ? (await countryNotices(env, l.country_code, { limit: 15, fallback: false })).length : 0;
      const t = make(env, l, l.first_subject || l.name, openCount);
      const id = (await isBlocked(env.DB, to_)) ? null
        : await mail.enqueue(env, { to: to_, subject: t.subject, body: make === nudge ? `${t.body}\nBidfold · ${postal}` : `${t.body}${footer(postal)}`, kind: make === nudge ? "nudge" : "follow", ref: l.lead_id });
      await env.DB.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE lead_id = ?").bind(id ? to : "done", nowIso(), l.lead_id).run();
      if (id) { room--; if (make === nudge) out.nudges++; else out.follows++; }
    }
  }
  if (room <= 0) return out;
  const brake = await weekBrake(env, now);
  if (brake) { out.reason = brake; out.brake = brake; return out; }
  const leads = (await env.DB.prepare("SELECT * FROM leads WHERE status = 'new' AND email != '' ORDER BY source = 'wb_award' DESC, created_at LIMIT ?").bind(Math.min(room * 2, 120)).all()).results || [];
  const fetcher = opts.fetch || fetch;
  const byCountry = new Map();
  let stats = null;
  for (const l of leads) {
    if (room <= 0) break;
    const to = l.email.toLowerCase();
    let why = "";
    if (await isBlocked(env.DB, to)) why = "dnc";
    else if (await env.DB.prepare("SELECT 1 AS x FROM outbox WHERE to_email = ? AND kind = 'first' LIMIT 1").bind(to).first()) why = "already contacted";
    else if (await env.DB.prepare("SELECT 1 AS x FROM units WHERE email = ? LIMIT 1").bind(to).first()) why = "already has a desk";
    else if (!(await domainHasMx(to.split("@")[1], fetcher))) why = "domain receives no mail";
    if (why) {
      await env.DB.prepare("UPDATE leads SET status = 'skip', note = CASE WHEN source = 'wb_award' AND json_valid(note) THEN json_set(note, '$.why', ?) ELSE ? END, updated_at = ? WHERE lead_id = ?").bind(why, why, nowIso(), l.lead_id).run();
      out.skipped.push({ lead_id: l.lead_id, why });
      continue;
    }
    let notices = [];
    if (DESKS[l.desk] && DESKS[l.desk].feed) {
      if (!byCountry.has(l.country_code)) byCountry.set(l.country_code, await countryNotices(env, l.country_code, { limit: 30, fetch: opts.fetch }));
      notices = byCountry.get(l.country_code);
    }
    if (l.source === "wb_award" && !stats) stats = await awardStats(env);
    const t = firstTouch(env, l, notices, stats);
    const id = await mail.enqueue(env, { to, subject: t.subject, body: `${t.body}${footer(postal)}`, kind: "first", ref: l.lead_id });
    if (id) {
      await env.DB.prepare("UPDATE leads SET status = 'contacted', updated_at = ? WHERE lead_id = ?").bind(nowIso(), l.lead_id).run();
      out.queued++;
      room--;
    }
  }
  return out;
}

// ---------------------------------------------------------------- replies + bounces (read-only IMAP, hourly)
const qp = (s) => s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
const b64 = (s) => { const t = s.replace(/[^A-Za-z0-9+/]/g, ""); try { return new TextDecoder().decode(Uint8Array.from(atob(t.slice(0, t.length - (t.length % 4))), (c) => c.charCodeAt(0))); } catch { return ""; } };
const unhtml = (s) => s.replace(/<blockquote[\s\S]*$/i, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
// The readable text of a fetched BODY[TEXT]: the text/plain part (else HTML), decoded.
export function decodeBody(raw) {
  const s = String(raw || "");
  let chosen = null;
  for (const part of s.split(/\r?\n--[^\r\n]{6,}\r?\n/)) {
    const m = part.match(/^([\s\S]*?)\r?\n\r?\n([\s\S]*)$/);
    if (!m || !/content-type:/i.test(m[1])) continue;
    if (/text\/plain/i.test(m[1])) { chosen = { h: m[1], b: m[2] }; break; }
    if (!chosen && /text\/html/i.test(m[1])) chosen = { h: m[1], b: m[2] };
  }
  if (!chosen) {
    const t = s.trim();
    const lines = t.split(/\r?\n/);
    if (t.length >= 24 && lines.every((l, i) => /^[A-Za-z0-9+/]*={0,2}$/.test(l) && (i === lines.length - 1 || l.length >= 40))) {
      const d = b64(t);
      if (d && !/[\u0000-\u0008\uFFFD]/.test(d)) return d; // only when it really was base64
    }
    return /=\r?\n|=[0-9A-F]{2}/.test(s) ? qp(s) : s;
  }
  let b = chosen.b.split(/\r?\n--[^\r\n]{6,}--/)[0];
  if (/content-transfer-encoding:\s*base64/i.test(chosen.h)) b = b64(b);
  else if (/quoted-printable/i.test(chosen.h)) b = qp(b);
  return /text\/html/i.test(chosen.h) ? unhtml(b) : b;
}
// Only the sender's own words: everything above the quoted email (our footer, with its "stop", is quoted below).
export function ownWords(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    if (/^\s*>/.test(line) || /^\s*On .{4,200}(wrote|\d{4}.*<[^>]+@)/i.test(line) || /^\s*-{2,}\s*Original Message/i.test(line)
      || /^\s*(From|Sent|De|Von):\s/i.test(line) || /^\s*-- ?$/.test(line) || /^\s*Sent from my /i.test(line)) break;
    out.push(line);
  }
  return out.join("\n").trim().slice(0, 800);
}
// shared rules (inbound.js); names kept for callers
// { isStop as _isStop } from "./inbound.js";
export const isStop = (w) => _sharedIsStop(w);
export const isAutoReply = (w) => classifyInbound({ text: w }).kind === "auto";

export async function checkReplies(env, opts = {}) {
  const open = opts.open || ((o) => ImapSession.open(o));
  const now = opts.now || Date.now();
  const out = { checked: 0, replies: 0, linked: 0, stops: 0, bounced: 0, undeliverable: 0, errors: [] };
  const since = new Date(now - 30 * DAY).toISOString();
  for (const lane of mail.lanes(env)) {
    const rows = (await env.DB.prepare(`SELECT l.lead_id, l.email, l.status, l.name, l.desk, l.country_code, MIN(o.sent_at) AS first_at,
        (SELECT subject FROM outbox f WHERE f.ref = l.lead_id AND f.kind = 'first' AND f.status = 'sent' ORDER BY f.id DESC LIMIT 1) AS first_subject
      FROM leads l JOIN outbox o ON o.ref = l.lead_id AND o.kind IN ('first','follow','nudge') AND o.status = 'sent' AND o.lane = ?
      WHERE l.status IN ('contacted','followed','done') AND o.sent_at >= ? GROUP BY l.lead_id ORDER BY first_at DESC LIMIT 40`).bind(lane.id, since).all()).results || [];
    if (!rows.length) continue;
    let imap = null;
    try {
      imap = await open({ host: lane.imapHost, user: lane.user, pass: lane.pass });
      await imap.examine("INBOX");
      const oldest = rows.reduce((m, r) => Math.min(m, Date.parse(r.first_at) || now), now);
      const sinceD = imapDate(new Date(oldest - DAY));
      const replied = new Set();
      for (const r of rows) {
        out.checked++;
        const uids = await imap.uidSearch(`SINCE ${sinceD} FROM ${quote(r.email)}`);
        if (!uids.length) continue;
        const msg = (await imap.fetchText(uids.slice(-1), 6000))[0];
        const text = decodeBody(msg ? msg.text : "");
        const words = ownWords(text);
        // Owner 2026-11-04: full / unavailable / unmonitored / left is a delivery problem, never a stop.
        const kind = classifyInbound({ from: r.email, text }).kind;
        if (kind === "auto") continue; // out-of-office: the sequence carries on
        replied.add(r.email.toLowerCase());
        const at = nowIso();
        if (kind === "soft" || kind === "gone") {
          out.undeliverable++;
          await env.DB.batch([
            env.DB.prepare("INSERT OR IGNORE INTO mail_suppress (email, reason, at) VALUES (?, 'undeliverable', ?)").bind(r.email.toLowerCase(), at),
            env.DB.prepare("UPDATE leads SET status = 'undeliverable', note = ?, updated_at = ? WHERE lead_id = ?").bind(clip(words || kind, 200), at, r.lead_id),
            env.DB.prepare("UPDATE outbox SET status = 'failed', error = 'undeliverable' WHERE ref = ? AND status = 'queued'").bind(r.lead_id),
          ]);
          continue;
        }
        await env.DB.prepare("UPDATE outbox SET status = 'failed', error = 'replied' WHERE ref = ? AND status = 'queued' AND kind IN ('first','follow','nudge')").bind(r.lead_id).run();
        if (kind === "stop") {
          out.stops++;
          await env.DB.batch([
            env.DB.prepare("INSERT OR IGNORE INTO dnc (entry, reason, created_at) VALUES (?, 'reply_stop', ?)").bind(r.email.toLowerCase(), at),
            env.DB.prepare("INSERT OR IGNORE INTO mail_suppress (email, reason, at) VALUES (?, 'reply_stop', ?)").bind(r.email.toLowerCase(), at),
            env.DB.prepare("UPDATE leads SET status = 'dnc', note = 'replied stop', updated_at = ? WHERE lead_id = ?").bind(at, r.lead_id),
          ]);
          await audit(env, "REPLY_STOP", r.email);
          continue;
        }
        out.replies++;
        // T1 carried no link: a real reply gets the links once, in-thread (T2 already carried them)
        let linked = false;
        if (r.status === "contacted" && words) {
          const t = linkReply(env, r, r.first_subject || r.name);
          linked = Boolean(await mail.enqueue(env, { to: r.email, subject: t.subject, body: t.body, kind: "link", ref: r.lead_id }));
          if (linked) out.linked++;
        }
        await env.DB.prepare("UPDATE leads SET status = 'replied', note = ?, updated_at = ? WHERE lead_id = ?").bind(clip(words || "(reply could not be read: answer it from Gmail)", 200), at, r.lead_id).run();
        await audit(env, "REPLY", `${r.email} via ${lane.user}${linked ? " (links sent automatically)" : ""}: ${clip(words, 160)}`);
      }
      const bUids = (await imap.uidSearch(`SINCE ${sinceD} OR FROM "mailer-daemon" FROM "postmaster"`)).slice(-15);
      if (bUids.length) {
        const reports = (await imap.fetchText(bUids, 3000)).map((m) => { const t = decodeBody(m.text); return { t: t.toLowerCase(), kind: classifyInbound({ from: "mailer-daemon@report", text: t }).kind }; });
        for (const r of rows) {
          const em = r.email.toLowerCase();
          const hit = replied.has(em) ? null : reports.find((x) => x.t.includes(em));
          if (!hit) continue;
          // only a rejected address is a bounce; a full / temporarily refusing / closed inbox ends quietly and counts as nothing
          const hard = hit.kind === "bounce";
          if (hard) out.bounced++; else out.undeliverable++;
          await env.DB.batch([
            env.DB.prepare("INSERT OR IGNORE INTO mail_suppress (email, reason, at) VALUES (?, ?, ?)").bind(em, hard ? "bounced" : "undeliverable", nowIso()),
            env.DB.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE lead_id = ?").bind(hard ? "bounced" : "undeliverable", nowIso(), r.lead_id),
            env.DB.prepare("UPDATE outbox SET status = 'failed', error = ? WHERE ref = ? AND status = 'queued'").bind(hard ? "bounced" : "undeliverable", r.lead_id),
          ]);
        }
      }
    } catch (er) { out.errors.push(`${lane.id}: ${clip(er && er.message || String(er), 160)}`); }
    finally { if (imap) await imap.logout().catch(() => {}); }
  }
  return out;
}
const audit = (env, event, detail) => env.DB.prepare("INSERT INTO audit (at, event, unit_id, detail) VALUES (?, ?, '', ?)").bind(nowIso(), event, clip(String(detail || ""), 400)).run();

export function supportLine(env) {
  const parts = [];
  if (env.SUPPORT_EMAIL) parts.push(`email ${env.SUPPORT_EMAIL}`);
  if (env.SUPPORT_WHATSAPP) parts.push(`WhatsApp ${env.SUPPORT_WHATSAPP}`);
  return parts.length ? `Questions: ${parts.join(" or ")}, or just reply to this email.` : "Questions: just reply to this email.";
}

// Owner-configured, one-time Cc for a desk email. The public signup form cannot set this:
// an operator inserts settings['desk_cc_once:<primary>'] = '<cc>'. Claiming the row atomically
// prevents two concurrent links from consuming the same permission. Failed enqueues restore it.
async function claimDeskCc(env, email) {
  const primary = String(email || "").trim().toLowerCase();
  const key = `desk_cc_once:${primary}`;
  const row = await env.DB.prepare("DELETE FROM settings WHERE k = ? RETURNING v").bind(key).first();
  if (!row) return { cc: "", restore: null };
  const cc = String(row.v || "").trim().toLowerCase();
  const restore = () => env.DB.prepare("INSERT OR IGNORE INTO settings (k, v, updated_at) VALUES (?, ?, ?)").bind(key, String(row.v || ""), nowIso()).run();
  if (!isEmail(cc) || cc === primary) { await restore(); return { cc: "", invalid: true, restore: null }; }
  const domain = cc.split("@")[1] || "";
  const blocked = await env.DB.prepare("SELECT 1 AS x FROM mail_suppress WHERE email = ? UNION SELECT 1 AS x FROM dnc WHERE entry = ? OR entry = ? LIMIT 1").bind(cc, cc, domain).first();
  if (blocked) { await restore(); return { cc: "", blocked: true, restore: null }; }
  return { cc, restore };
}

export async function sendDeskLink(env, ctx, unit, link, reason = "new") {
  const ccClaim = await claimDeskCc(env, unit.email);
  // Never silently drop an owner-requested Cc or send to an invalid/suppressed copy.
  if (ccClaim.invalid || ccClaim.blocked) return null;
  const desk = DESKS[unit.desk];
  const subject = reason === "new" ? `Your Bidfold desk is ready: ${desk.name}` : "Your Bidfold desk link";
  const firstStep = desk.feed
    ? "A good first five minutes: open the Signals tab and look at what is open in your region today (your own country comes first), then put three words that describe your work under Assets and keywords."
    : "A good first five minutes: open the Calculators tab and run the one you did by hand most recently, with real numbers. If the answer surprises you, that is the point.";
  const body = [
    `Hello ${unit.firm_name} team,`,
    "",
    reason === "new" ? `Welcome to Bidfold. Your ${desk.name} is ready. Open it here (keep this link private, it is your login):` : "Here is the private link to your Bidfold desk (it is your login, keep it private):",
    "",
    link,
    "",
    reason === "new" ? firstStep : "What is inside: ten calculators for your trade, a signals list, your assets and keywords, and AI scoring with your own key.",
    desk.feed_note,
    "",
    supportLine(env),
    "",
    clip(env.SENDER_NAME || "The Bidfold team", 60),
    "Bidfold",
  ].join("\n");
  try {
    const id = await mail.sendNow(env, ctx, { to: unit.email, cc: ccClaim.cc, subject, body, kind: "welcome", ref: unit.unit_id }, mailOpts(env));
    if (!id && ccClaim.restore) await ccClaim.restore();
    return id;
  } catch (error) {
    if (ccClaim.restore) await ccClaim.restore().catch(() => {});
    throw error;
  }
}

