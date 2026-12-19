// Award Radar: who won public contracts in Southern and East Africa, at what price, against how many bidders,
// and the published reasons other bids were set aside. Source: World Bank Contract Award notices, read daily by
// harvest/awards.py into `awards` and `award_bids`. Public pages name winners only (as the notices do on their
// first line); firms that lost are never named on Bidfold pages.
import { layout } from "./pages.js";
import { clip, esc } from "./lib.js";
import { PLANS, SOURCE_COUNT } from "./catalog.js";

export const AWARD_COUNTRIES = {
  KE: "Kenya", UG: "Uganda", TZ: "Tanzania", RW: "Rwanda", ET: "Ethiopia", ZM: "Zambia", ZW: "Zimbabwe", MW: "Malawi", MZ: "Mozambique",
  ZA: "South Africa", BW: "Botswana", NA: "Namibia", LS: "Lesotho", SZ: "Eswatini", BI: "Burundi", MG: "Madagascar", SO: "Somalia", SS: "South Sudan",
};
// Measured on the full 12 months to 4 Nov 2026 (6,778 notices); the live numbers replace these after each harvest.
export const STATS_FALLBACK = { day: "2026-11-05", firms: 4839, no_win: 4513, notices: 6778, rejected: 698, admin_pct: 44, tech_pct: 54, foreign_wins: 201, avg_bidders: 4.5, countries: 18 };

export async function awardStats(env) {
  try {
    const r = await env.DB.prepare("SELECT v FROM settings WHERE k = 'award_stats'").first();
    const s = r && JSON.parse(r.v);
    if (s && s.notices > 0) return { ...STATS_FALLBACK, ...s };
  } catch { /* fall through */ }
  return STATS_FALLBACK;
}

const DAY = 864e5;
const isoDaysAgo = (n) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const likeEsc = (s) => `%${String(s).toLowerCase().replace(/[\\%_]/g, (c) => "\\" + c)}%`;

// One country's awards, newest first. pro: a year back, price range of the evaluated bids, more rows.
export async function awardsFor(env, { cc, q = "", pro = false, days, limit } = {}) {
  if (!AWARD_COUNTRIES[cc]) return [];
  const since = isoDaysAgo(days || (pro ? 365 : 30));
  const args = [cc, since];
  let where = "a.cc = ? AND a.day >= ?";
  const words = String(q || "").toLowerCase().split(/[,\s]+/).filter((w) => w.length >= 3).slice(0, 5);
  if (words.length) {
    where += ` AND (${words.map(() => "lower(a.title || ' ' || a.project || ' ' || a.method) LIKE ? ESCAPE '\\'").join(" OR ")})`;
    args.push(...words.map(likeEsc));
  }
  const range = pro ? ", (SELECT MIN(b.amount) FROM award_bids b WHERE b.notice_id = a.notice_id AND b.amount > 0) AS low, (SELECT MAX(b.amount) FROM award_bids b WHERE b.notice_id = a.notice_id AND b.amount > 0) AS high" : "";
  const sql = `SELECT a.notice_id, a.day, a.title, a.method, a.bidders, a.winner, a.winner_cc, a.currency, a.amount, a.rejected, a.admin_rejected, a.foreign_win, a.url${range}
    FROM awards a WHERE ${where} ORDER BY a.day DESC LIMIT ?`;
  args.push(Math.min(limit || (pro ? 200 : 10), 300));
  return (await env.DB.prepare(sql).bind(...args).all()).results || [];
}

export async function countrySummary(env, cc, days = 365) {
  const since = isoDaysAgo(days);
  const s = await env.DB.prepare(`SELECT COUNT(*) AS notices, ROUND(AVG(CASE WHEN bidders > 1 THEN bidders END), 1) AS avg_bidders,
    SUM(rejected) AS rejected, SUM(admin_rejected) AS admin, SUM(foreign_win) AS foreign_wins FROM awards WHERE cc = ? AND day >= ?`).bind(cc, since).first();
  const foreign = (await env.DB.prepare(`SELECT day, title, winner, winner_cc, currency, amount, url FROM awards WHERE cc = ? AND day >= ? AND foreign_win = 1
    ORDER BY day DESC LIMIT 12`).bind(cc, since).all()).results || [];
  return { notices: Number(s && s.notices) || 0, avg_bidders: Number(s && s.avg_bidders) || 0, rejected: Number(s && s.rejected) || 0, admin: Number(s && s.admin) || 0, foreign_wins: Number(s && s.foreign_wins) || 0, foreign };
}

// The rejected and evaluated bids of one notice (owner console, for memos and Bid Checks).
export async function noticeBids(env, noticeId) {
  return (await env.DB.prepare("SELECT firm, firm_country, role, reason, currency, amount FROM award_bids WHERE notice_id = ? ORDER BY role = 'won' DESC, amount").bind(clip(noticeId, 40)).all()).results || [];
}

export const money = (cur, amt) => (amt > 0 ? `${cur || ""} ${Math.round(amt).toLocaleString("en-US")}`.trim() : "");

// ---------------------------------------------------------------- the comparison (public, dated, sourced)
export const COMPARE_DATE = "5 November 2026";
export const COMPARE_SOURCES = [["Jorpex pricing", "https://jorpex.com/pricing/"], ["Devex Pro Funding pricing", "https://pgs.devex.com/devex-pro-funding/"]];
export const COMPARE = [
  ["Price", `Free desk ${PLANS.free.price} · Pro ${PLANS.pro.price} · Bid Desk ${PLANS.bid_desk.price} · Complete ${PLANS.complete.price}`, "$49 or $149 a month (35% less paid yearly)", "$99 a month billed yearly, or $189 monthly"],
  ["Open tenders every morning", `Yes: ${SOURCE_COUNT} public sources, free for one region`, "Yes: realtime alerts and AI summaries", "Yes: funding and tenders from 850+ sources, with news and analysis"],
  ["Who won, at what price, against how many bidders", "Yes: Award Radar, every World Bank award notice in 18 countries", "Not listed", "A contract award and shortlist database is listed"],
  ["Why other bids were set aside (published reasons)", "Yes, by country and sector", "Not listed", "Not listed"],
  ["Price range of the evaluated bids", "Yes, on Pro and above", "Not listed", "Not listed"],
  ["Cost to bid on the notice (bid security, fee)", "Yes where the portal publishes it (Kenya PPIP today)", "Not listed", "Not listed"],
  ["Reserved tenders (Kenya AGPO)", "Yes: type AGPO in your keywords", "Not listed", "Not listed"],
  ["Subcontract radar: foreign firms that just won in your country", "Yes", "Not listed", "Not listed"],
  ["A person checks your bid pack before you submit", "One a month inside Bid Desk; six inside Complete", "Not listed", "Not listed"],
  ["A person writes your bid / no-bid memo", "One a month inside Bid Desk; six inside Complete", "Not listed", "Not listed"],
  ["Free to start", "Yes, no card, no time limit", "14-day trial", "5-day trial"],
];

export function compareTable(opts = {}) {
  const rows = COMPARE.map((r, i) => `<tr><th scope="row">${esc(r[0])}</th><td${i ? ' class="win"' : ""}>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join("");
  return `<div class="card" style="overflow-x:auto"><table class="compare"><thead><tr><th></th><th>Bidfold</th><th>Jorpex</th><th>Devex Pro Funding</th></tr></thead><tbody>${rows}</tbody></table>
<p class="small muted">Their prices and features as listed on their own pricing pages on ${COMPARE_DATE} (${COMPARE_SOURCES.map(([n, u]) => `<a href="${u}" rel="noopener nofollow">${esc(n)}</a>`).join(", ")}). "Not listed" means their public plan pages do not list it. If that changes, tell us and we correct this table the same day.${opts.more === false ? "" : ' <a href="/compare">Full comparison</a>.'}</p></div>`;
}

// ---------------------------------------------------------------- public pages
const statCards = (s) => `<div class="grid">
<div class="card"><h3>${s.notices.toLocaleString("en-US")}</h3><p class="small muted">World Bank contract awards in ${s.countries} Southern and East African countries in the last 12 months</p></div>
<div class="card"><h3>${s.firms.toLocaleString("en-US")}</h3><p class="small muted">local firms named as bidders. ${s.no_win.toLocaleString("en-US")} of them won nothing in that year.</p></div>
<div class="card"><h3>${s.admin_pct}%</h3><p class="small muted">of the bids set aside fell on paperwork: non-responsive, ineligible, non-compliant, late or unsigned.</p></div>
<div class="card"><h3>${s.tech_pct}%</h3><p class="small muted">missed the minimum technical score: key experts and methodology.</p></div></div>`;

export function awardsIndex(s) {
  const list = Object.entries(AWARD_COUNTRIES).map(([cc, n]) => `<a class="card free" href="/awards/${cc.toLowerCase()}"><h3>${esc(n)}</h3><p class="small muted">${(s.by_cc && s.by_cc[cc]) ? `${s.by_cc[cc]} awards in 12 months` : "Awards, winners and prices"}</p></a>`).join("");
  return layout("Award Radar: who wins public contracts in Southern and East Africa, and why the others lose", `
<section class="hero"><h1>Somebody always knows what the winning price was. Now it can be you.</h1>
<p class="lead">Every contract the World Bank finances ends with a public award notice: who won, at what price, how many firms bid, and why the others were set aside. Award Radar reads every one of them for ${s.countries} countries each morning and puts them in plain tables, so a small firm can bid with the same knowledge as the big ones.</p>
<p><a class="btn" href="/start?desk=tender_esg">Get a free desk</a> <a class="btn alt" href="/compare">How Bidfold compares</a></p></section>
${statCards(s)}
<h2>Pick a country</h2><div class="grid">${list}</div>
<h2>What these numbers mean for your next bid</h2><div class="card small">
<p><b>Many bids never reach the price comparison.</b> ${s.admin_pct}% of the bids set aside in the last year fell on paperwork: eligibility, missing or unsigned documents, late submission, bid security. Bid Check reviews your pack against the tender's own requirements before you submit.</p>
<p><b>The rest is the technical score.</b> ${s.tech_pct}% missed the minimum technical score. Key experts' CVs in the funder's format and a methodology that answers the terms of reference carry most of those points.</p>
<p><b>Foreign winners need local partners.</b> ${s.foreign_wins} awards in the year went to firms from outside the region. Those are your teaming and subcontracting conversations.</p>
<p class="muted">Source: World Bank Contract Award notices (public), counted by Bidfold on ${esc(s.day)}. Losing firms are never named on Bidfold pages.</p></div>`,
  { description: `Who won World Bank-financed contracts in Kenya, Uganda, Tanzania, Zambia and ${s.countries - 4} more countries, at what price, against how many bidders, and why other bids were rejected. Updated every morning.` });
}

export function awardsCountry(cc, sum, rows, s) {
  const n = AWARD_COUNTRIES[cc];
  const table = rows.length ? `<div class="card" style="overflow-x:auto"><table><thead><tr><th>Date</th><th>Contract</th><th>Bidders</th><th>Winner</th><th>Signed price</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="small">${esc(r.day)}</td><td><a href="${esc(r.url)}" rel="noopener nofollow">${esc(clip(r.title, 140))}</a><div class="small muted">${esc(r.method)}</div></td><td>${r.bidders || ""}</td><td>${esc(r.winner)}${r.winner_cc && r.winner_cc !== cc ? ` <span class="pill">${esc(r.winner_cc)}</span>` : ""}</td><td class="small">${esc(money(r.currency, r.amount))}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No award notices for ${esc(n)} in the last 90 days yet.</p>`;
  const foreign = sum.foreign.length ? `<h2>Subcontract radar: foreign firms that won in ${esc(n)}</h2><p class="muted small">Firms from outside the region that signed contracts here in the last year. Local partners and subcontractors usually do part of this work.</p><div class="card"><ul class="small">${sum.foreign.map((f) => `<li><b>${esc(f.winner)}</b> (${esc(f.winner_cc)}), ${esc(f.day)}: <a href="${esc(f.url)}" rel="noopener nofollow">${esc(clip(f.title, 110))}</a> ${f.amount ? `· ${esc(money(f.currency, f.amount))}` : ""}</li>`).join("")}</ul></div>` : "";
  const adminShare = sum.rejected ? Math.round((100 * sum.admin) / sum.rejected) : 0;
  return layout(`Who wins World Bank contracts in ${n}: winners, prices and bidders`, `
<section class="hero"><h1>Who wins in ${esc(n)}, and at what price</h1>
<p class="lead">${sum.notices} World Bank contract awards in ${esc(n)} in the last 12 months, with ${sum.avg_bidders || "a few"} bidders on average where more than one firm bid. ${sum.rejected ? `${sum.rejected} bids were set aside${adminShare ? `, ${adminShare}% of them on paperwork` : ""}.` : ""}</p>
<p><a class="btn" href="/start?desk=tender_esg&amp;cc=${cc}">Get a free desk for ${esc(n)}</a> <a class="btn alt" href="/tenders/${cc.toLowerCase()}">Open tenders in ${esc(n)}</a></p></section>
<h2>Latest awards</h2>${table}
<p class="small muted">Pro desks see a full year, search by sector, and get the price range of every evaluated bid. <a href="/#plans">Plans</a></p>
${foreign}
<p class="small muted">Source: World Bank Contract Award notices, each linked to the original. Losing firms are never named on Bidfold pages. Counted ${esc(s.day)}.</p>`,
  { description: `World Bank-financed contract awards in ${n}: who won, signed prices, number of bidders and foreign winners for subcontracting, updated every morning.` });
}

export function comparePage(s) {
  return layout("Bidfold vs Jorpex vs Devex: tender intelligence for small African firms", `
<section class="hero"><h1>Most tender services sell you the tender. Bidfold helps you win it.</h1>
<p class="lead">Jorpex and Devex are good at finding opportunities, and Devex adds news and award data. But for small firms, finding is rarely where the bid is lost. In the last 12 months, ${s.no_win.toLocaleString("en-US")} of the ${s.firms.toLocaleString("en-US")} local firms named in World Bank award notices across Southern and East Africa won nothing, and ${s.admin_pct}% of the bids set aside fell on paperwork. Bidfold is built for that part of the job, at a price a small firm does not have to think twice about.</p>
<p><a class="btn" href="/start?desk=tender_esg">Start free, no card</a> <a class="btn alt" href="/awards">See Award Radar</a></p></section>
${compareTable({ more: false })}
<h2>Five things small firms need that tender alerts do not give them</h2><div class="grid">
<div class="card"><h3>1. Who won, and at what price</h3><p class="small">Award notices name every bidder, the scores and the prices. Award Radar puts them in one table for your country and sector, so you stop pricing blind.</p></div>
<div class="card"><h3>2. A second pair of eyes before you submit</h3><p class="small">${s.admin_pct}% of the bids set aside fell on paperwork. Bid Check reviews your pack against the tender's own requirements before the deadline.</p></div>
<div class="card"><h3>3. What it costs to bid</h3><p class="small">Bid security, tender fee and reserved status on the notice itself where the portal publishes them, so you know before you start whether you can carry it.</p></div>
<div class="card"><h3>4. Reserved tenders and teaming</h3><p class="small">Kenya's AGPO tenders on one keyword, and the foreign firms that just won in your country, who need local partners.</p></div>
<div class="card"><h3>5. A better technical score</h3><p class="small">${s.tech_pct}% missed the minimum technical score. Bid Check also reviews key-expert CVs against the funder's format and your methodology against the terms of reference.</p></div></div>`,
  { description: "Bidfold compared with Jorpex and Devex Pro Funding: price, award intelligence, rejection reasons, cost to bid, reserved tenders, and hands-on bid checks." });
}
