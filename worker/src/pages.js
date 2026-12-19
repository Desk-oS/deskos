// Server-rendered pages. No inline scripts or handlers (CSP script-src 'self'); page data for the
// scripts travels in <script type="application/json"> blocks, which browsers never execute.
import { AI_PROVIDERS, ALL_IN_ONE, ALLOWANCE, BRAND, COUNTRY_COUNT, DESKS, FREEBIES, PLANS, PRODUCTS, REGIONS, SELLABLE, SOURCES, SOURCES_NOT_YET, SOURCE_COUNT, VERSION, regionLabel, sourceShort } from "./catalog.js";
import CALCS from "./calculators.json" with { type: "json" };
import { FREE_PAGES } from "./free.js";
import { ALL_COUNTRIES, INTAKE, checkoutUrl } from "./shop.js";
import { guideBlocks, guideTitle } from "./guides.js";
import { esc } from "./lib.js";
import { compareTable } from "./awards.js";

export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#12355b"/><rect x="12" y="14" width="40" height="26" rx="4" fill="#e8f1fb"/><rect x="17" y="19" width="12" height="4" rx="1.5" fill="#2e7d5b"/><rect x="17" y="26" width="22" height="3" rx="1.5" fill="#9bb3cc"/><rect x="17" y="32" width="16" height="3" rx="1.5" fill="#9bb3cc"/><rect x="26" y="40" width="12" height="6" fill="#e8f1fb"/><rect x="18" y="46" width="28" height="4" rx="2" fill="#f2b84b"/></svg>`;

const CSS = `
:root{--ink:#10243b;--mut:#5b6b7d;--line:#d9e2ec;--bg:#f5f8fb;--card:#fff;--pri:#12355b;--acc:#2e7d5b;--warn:#a15c00;--bad:#b42318}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--pri)}.wrap{max-width:1080px;margin:0 auto;padding:0 20px}
header.top{background:var(--pri);color:#fff}header.top .wrap{display:flex;align-items:center;gap:14px;min-height:58px;flex-wrap:wrap}
header.top a{color:#fff;text-decoration:none}.brand{font-weight:800;font-size:18px;display:flex;align-items:center;gap:8px}.brand img{width:26px;height:26px}
header.top nav{margin-left:auto;display:flex;gap:16px;font-size:14px;flex-wrap:wrap}
h1{font-size:34px;line-height:1.2;margin:0 0 12px}h2{font-size:22px;margin:28px 0 10px}h3{margin:0 0 6px;font-size:17px}
.hero{padding:44px 0 22px}.lead{font-size:18px;color:var(--mut);max-width:760px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px}
.pill{display:inline-block;font-size:12px;font-weight:700;border-radius:99px;padding:2px 10px;background:#e7eef6;color:var(--pri)}
.pill.ok{background:#e3f2e8;color:var(--acc)}.pill.no{background:#fff1dc;color:var(--warn)}
.btn{display:inline-block;border:0;border-radius:8px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer;text-decoration:none;background:var(--pri);color:#fff}
.btn.alt{background:#fff;color:var(--pri);border:1px solid var(--pri)}.btn.small{padding:6px 10px;font-size:13px}.btn.danger{background:var(--bad)}
.btn[disabled]{opacity:.5;cursor:not-allowed}
label{display:block;font-size:13px;font-weight:600;margin:10px 0 4px}
input,select,textarea{width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;font:inherit;background:#fff}
textarea{min-height:90px}.row{display:flex;gap:10px;flex-wrap:wrap;align-items:end}.row>*{flex:1 1 180px}
.muted{color:var(--mut)}.bad{color:var(--bad);font-weight:600}.small{font-size:13px}.note{background:#fff8e6;border:1px solid #f1d9a6;border-radius:10px;padding:12px 14px}
.ok-box{background:#e9f6ee;border:1px solid #b9e0c6;border-radius:10px;padding:12px 14px}.err-box{background:#fdecea;border:1px solid #f5c2bd;border-radius:10px;padding:12px 14px}
table{width:100%;border-collapse:collapse;background:#fff}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}th{font-size:12px;text-transform:uppercase;color:var(--mut)}
table.compare th[scope=row]{text-transform:none;font-size:14px;color:inherit;font-weight:600}table.compare td.win{background:#eef7ee}table.compare thead th:nth-child(2){color:#12355b}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:18px 0}.tabs button{background:#fff;border:1px solid var(--line);border-radius:8px;padding:8px 12px;font:inherit;cursor:pointer}
.tabs button.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.calc{margin-bottom:14px}.calc .outs{background:#eef7f1;border-radius:8px;padding:10px;margin-top:10px}.calc .outs div{display:flex;justify-content:space-between;gap:10px}
.calc .f{font-size:12px;color:var(--mut);font-family:ui-monospace,Menlo,monospace}
footer{margin-top:40px;padding-bottom:24px;color:var(--mut);font-size:13px}footer a{margin-right:14px}
.hide{display:none!important}.score{font-weight:800}.score.hi{color:var(--acc)}.score.lo{color:var(--mut)}
.feel{font-style:italic;color:var(--pri);margin:6px 0 10px}.before{color:var(--bad)}.after{color:var(--acc)}
a.card.free{text-decoration:none;color:var(--ink);display:block}a.card.free:hover{border-color:var(--pri)}
.toast{position:fixed;bottom:18px;right:18px;background:var(--ink);color:#fff;padding:10px 14px;border-radius:8px;max-width:360px;z-index:9}
`;

export function layout(title, body, opts = {}) {
  const nav = opts.nav === false ? "" : `<nav><a href="/tenders">Open tenders</a><a href="/awards">Award Radar</a><a href="/calculators">30 calculators</a><a href="/free">Free tools</a><a href="/plans">Packages</a><a href="/guides">Guides</a><a href="/start">Get a free desk</a></nav>`;
  const scripts = (opts.scripts || []).map((s) => `<script src="${esc(s)}" defer></script>`).join("");
  const data = opts.data ? `<script type="application/json" id="page-data">${JSON.stringify(opts.data).replace(/</g, "\\u003c")}</script>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(opts.description || "Free working desks for customs and freight, safari and DMC, and tender and donor ESG firms.")}">
${opts.noindex ? '<meta name="robots" content="noindex">' : ""}<link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${CSS}</style></head>
<body><header class="top"><div class="wrap"><a class="brand" href="/"><img src="/favicon.svg" alt="">Bidfold</a>${nav}</div></header>
<main class="wrap">${body}</main>
<footer class="wrap"><a href="/">Home</a><a href="/tenders">Open tenders</a><a href="/awards">Award Radar</a><a href="/compare">Compare</a><a href="/plans">Packages</a><a href="/calculators">Calculators</a><a href="/free">Free</a><a href="/sources">Sources</a><a href="/guides">Guides</a><a href="/terms">Terms and privacy</a><a href="/lost">Lost your desk link?</a><a href="https://coldcode-si-labs.pages.dev/">A Coldcode SI Labs venture</a><span>Bidfold ${VERSION}</span></footer>
${data}${scripts}</body></html>`;
}

const COUNTRY_REGIONS = () => Object.entries(REGIONS).filter(([, r]) => Object.keys(r.countries).length);
function countryOptions(selected) {
  return COUNTRY_REGIONS().map(([, r]) => `<optgroup label="${esc(r.label)}">${Object.entries(r.countries).map(([cc, n]) => `<option value="${cc}"${cc === selected ? " selected" : ""}>${esc(n)}</option>`).join("")}</optgroup>`).join("");
}
function deskOptions(selected) {
  return Object.values(DESKS).map((d) => `<option value="${d.id}"${d.id === selected ? " selected" : ""}>${esc(d.name)}</option>`).join("");
}

const PAINS = [
  { desk: "tender_esg", who: "Tender and donor ESG firms", before: "You find the notice four days before it closes. The weekend goes, the team is tired, and the proposal shows it.", after: "The notice is on your desk the morning it is published, and ten minutes with the scorecard tells you whether it deserves your best people." },
  { desk: "customs_ip", who: "Clearing agents, forwarders and IP practices", before: "The quote was right. Then the container sat two days longer, the duty came out different, and the margin was gone.", after: "Landed cost and demurrage worked out in the right order, with the formula on screen, before the quote leaves." },
  { desk: "dmc_b2b", who: "DMCs and safari operators", before: "Full vehicles, happy guests, and somehow no profit once commission, park fees and the exchange rate took their share.", after: "Margin grossed up for commission, fees and a currency buffer counted, priced for 2, 4 and 6 travellers." },
];

export function productCard(env, p, opts = {}) {
  if (p.id === "free") {
    return `<div class="card"><h3>${esc(p.name)} <span class="pill">$0</span></h3><p class="feel">${esc(p.feeling)}</p>
<p class="small"><b>For:</b> ${esc(p.who)}</p><ul class="small">${p.gets.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>
<p><a class="btn small" href="/start">Get a free desk</a> <a class="btn small alt" href="/calculators">Try the calculators</a></p></div>`;
  }
  const url = checkoutUrl(env, p.id);
  const sameEmail = p.id === "pro" || p.id === "bid_desk";
  const buy = url
    ? `<p><a class="btn small" href="${esc(url)}" rel="noopener" target="_blank">${p.kind === "plan" ? "Upgrade on Whop" : "Buy on Whop"} ↗</a></p>${sameEmail ? `<p class="small muted">Use the same email as your desk so it switches on by itself.</p>` : ""}`
    : `<p class="small muted">Checkout opens soon. Write to us or reply to any Bidfold email and we will hold your place.</p>`;
  const founding = url && p.founding && String(env[p.founding.env] || "").toLowerCase() !== "off" && !opts.nobuy ? `<p class="note small">${esc(p.founding.text)}</p>` : "";
  return `<div class="card"><h3>${esc(p.name)} <span class="pill">${esc(p.price)}</span></h3><p class="feel">${esc(p.feeling)}</p>${founding}
<p class="small"><b>For:</b> ${esc(p.who)}</p><ul class="small">${p.gets.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>
<p class="small"><b>When:</b> ${esc(p.when)}</p><p class="small"><b>Our promise:</b> ${esc(p.promise)}</p>${opts.nobuy ? "" : buy}</div>`;
}

export function landingPage(env) {
  const pains = PAINS.map((x) => `<div class="card"><h3>${esc(x.who)}</h3><p class="before">${esc(x.before)}</p><p class="after"><b>With Bidfold:</b> ${esc(x.after)}</p>
<p><a class="btn small" href="/start?desk=${x.desk}">Get this desk free</a> <a class="btn small alt" href="/sample/${x.desk}">See a sample</a></p></div>`).join("");
  const free = FREEBIES.map((f) => `<a class="card free" href="${esc(f.path)}"><h3>${esc(f.title)}</h3><p class="small muted">${esc(f.what)}</p></a>`).join("");
  const desks = Object.values(DESKS).map((d) => `<div class="card"><h3>${esc(d.name)}</h3><p class="muted small">For ${esc(d.audience)}.</p>
<p><span class="pill ${d.feed ? "ok" : "no"}">${d.feed ? `Daily feed from ${SOURCE_COUNT} sources` : "No automatic feed yet"}</span></p>
<p class="small">Calculators include ${esc(d.examples.join(", "))}.</p><p class="small muted">${esc(d.feed_note)}</p></div>`).join("");
  const freePlan = `<div class="card"><h3>${esc(PLANS.free.name)} <span class="pill">$0</span></h3><p class="feel">Start here. Most firms should.</p><ul class="small">${PLANS.free.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul><p><a class="btn small" href="/start">Get a free desk</a></p></div>`;
  const plans = freePlan + SELLABLE.filter((id) => id !== "free").map((id) => productCard(env, PRODUCTS[id])).join("");
  return layout("Bidfold: never find a tender the week it closes again", `
<section class="hero"><h1>The tender you never saw is the one somebody else won.</h1>
<p class="lead">Bidfold reads ${SOURCE_COUNT} public tender sources every morning (the World Bank, UN agencies, UNDP, EBRD, the EU's TED and national portals on four continents) and puts what is open in the regions you choose on one calm desk, beside the ten calculators your trade otherwise does by hand at midnight. For tender firms, clearing agents and safari operators. Free, no card.</p>
<p><a class="btn" href="/start">Get your free desk</a> <a class="btn alt" href="/tenders">See open tenders in your country</a></p></section>
<h2>Sound familiar?</h2><div class="grid">${pains}</div>
<h2 id="compare">Tender alerts find the work. Bidfold helps you win it.</h2><p class="muted">Most small firms do not lose because they missed the notice. They lose on paperwork, on the technical score, or on a price they set without knowing what wins. Here is how Bidfold compares with the two services our customers mention most.</p>${compareTable()}
<p><a class="btn small" href="/awards">See who won in your country</a> <a class="btn small alt" href="/compare">The full comparison</a></p>
<h2 id="free">Free for anyone, no sign-up</h2><p class="muted">Take what helps. If Bidfold earns a place in your week, you will come back for the rest.</p><div class="grid">${free}</div>
<h2 id="desks">Three desks</h2><div class="grid">${desks}</div>
<h2 id="plans">When you want more than a tool</h2><p class="muted">Pro is self-serve. Bid Desk and Complete add memos, checks and calls done by a person, inside the time we state.</p><div class="grid">${plans}</div>
<h2>What is real here</h2><div class="card small">
<p><b>Calculators:</b> real formulas, shown next to each result. They are estimates; check your own rates and rules.</p>
<p><b>Feeds:</b> only the tender desk has one: open notices from ${SOURCE_COUNT} public sources, each linked to its original page (<a href="/sources">the full list, and what is not covered yet</a>). The customs and safari desks have no automatic feed yet; you log your own items.</p>
<p><b>AI:</b> Bidfold has no model of its own. Scoring only happens if you add your own Gemini, Groq or OpenRouter key, and it uses that key.</p>
<p><b>People:</b> Bidfold is made by Courage Garikai at Coldcode SI Labs in Harare. Every reply to a Bidfold email is read and answered by a person.</p></div>`, { description: "Open tenders from the World Bank, UN agencies, the EU's TED and national portals for the regions you choose, each morning, plus 30 working calculators for tender, customs and safari firms. Free desk, free Monday tender email, done-for-you bid / no-bid memos." });
}

export function startPage(env, q = {}) {
  const desk = DESKS[q.desk] ? q.desk : "tender_esg";
  return layout("Get a free Bidfold desk", `<section class="hero"><h1>Get a free desk</h1><p class="lead">We email you a private link to your desk. That link is your login.</p></section>
<form class="card" id="start-form" style="max-width:620px">
<label for="f-desk">Desk</label><select id="f-desk" name="desk">${deskOptions(desk)}</select>
<label for="f-firm">Firm name</label><input id="f-firm" name="firm_name" maxlength="120" required>
<label for="f-email">Work email</label><input id="f-email" name="email" type="email" maxlength="160" required>
<div class="row"><div><label for="f-country">Country</label><select id="f-country" name="country_code">${countryOptions(q.country || "")}</select></div>
<div><label for="f-city">City (optional)</label><input id="f-city" name="city" maxlength="80"></div></div>
<div class="hide"><label for="f-web">Leave empty</label><input id="f-web" name="website" tabindex="-1" autocomplete="off"></div>
<p class="small muted">By creating a desk you agree to the <a href="/terms">terms</a>. We use your email for your desk link and desk emails only.</p>
<button class="btn" type="submit">Email me my desk</button><div id="start-msg" style="margin-top:12px"></div></form>`, { scripts: ["/static/site.js"] });
}

export function lostPage() {
  return layout("Email me my desk link", `<section class="hero"><h1>Lost your desk link?</h1><p class="lead">Enter the email you used. If it has a desk, we email the link again.</p></section>
<form class="card" id="lost-form" style="max-width:520px"><label for="l-email">Email</label><input id="l-email" name="email" type="email" required>
<button class="btn" type="submit" style="margin-top:12px">Email me my link</button><div id="lost-msg" style="margin-top:12px"></div></form>`, { scripts: ["/static/site.js"], noindex: true });
}

export function linkProblemPage() {
  return layout("Desk link needed", `<section class="hero"><h1>This desk needs its private link</h1><p class="lead">Open the link from your Bidfold email. If it stopped working (for example after you asked for a fresh one), request a new link.</p>
<p><a class="btn" href="/lost">Email me my desk link</a></p></section>`, { noindex: true });
}

// The desk itself (buyer view) and the read-only sample share one page; desk.js does the rendering.
export function deskPage(data, opts = {}) {
  const d = DESKS[data.unit.desk];
  const sample = Boolean(opts.sample);
  const head = sample
    ? `<div class="note" style="margin-top:20px"><b>Sample desk.</b> The firm is fictional. ${d.feed ? "The notices below are real, open tenders for the region shown, taken in turn from each source Bidfold reads." : "This desk has no automatic feed yet, so the signals list starts empty."} The calculators work. <a href="/start?desk=${d.id}">Get your own free desk</a>.</div>`
    : "";
  return layout(`${sample ? "Sample: " : ""}${d.name} · Bidfold`, `${head}
<section style="padding-top:22px"><h1 style="font-size:26px">${esc(data.unit.firm_name)}</h1>
<p class="muted">${esc(d.name)} · ${esc(data.unit.country_name)} · <span class="pill ${data.unit.plan && data.unit.plan !== "free" ? "ok" : ""}">${esc((PLANS[data.unit.plan] || PLANS.free).name)}</span></p></section>
<div class="tabs" id="tabs"><button data-tab="signals" class="on">Signals</button>${d.feed ? `<button data-tab="awards">Awards</button>` : ""}<button data-tab="calcs">Calculators</button><button data-tab="profile">Assets and keywords</button><button data-tab="sources">Your sources and keys</button><button data-tab="ai">AI key</button><button data-tab="plan">Plan</button><button data-tab="files">Downloads</button></div>
<section data-pane="signals"><div class="note small">${esc(d.feed_note)}</div>${d.feed ? `<div class="card" id="feed-prefs" style="margin-top:12px"></div>` : ""}<div id="signals-tools" class="row" style="margin:12px 0"></div><div id="signals"></div></section>
${d.feed ? `<section data-pane="awards" class="hide"><div class="note small">Award Radar: who won World Bank-financed contracts, at what price, against how many bidders. Free desks see their own country for the last 30 days; Pro and above open 18 countries, a full year, sector search, the price range of the evaluated bids and the subcontract radar.</div><div id="awards" style="margin-top:12px"></div></section>` : ""}
<section data-pane="calcs" class="hide"><p class="muted small">Yellow fields are inputs. Percentages as percentages (15 = 15%). Results are estimates.</p><div id="calcs" class="grid"></div></section>
<section data-pane="profile" class="hide"><div class="card" id="profile"></div></section>
<section data-pane="sources" class="hide"><div class="card" id="sources"></div></section>
<section data-pane="ai" class="hide"><div class="card" id="ai"></div></section>
<section data-pane="plan" class="hide"><div class="card" id="plan"></div></section>
<section data-pane="files" class="hide"><div class="card"><h3>Downloads</h3><ul>
<li><a href="/files/Bidfold-${d.id}-workbook.xlsx">Excel workbook</a> (the same ten calculators, a signals log and an assets sheet)</li>
<li><a href="/guides/${d.id}">Guide (web page)</a> · <a href="/guides/${d.id}.pdf">Guide (PDF)</a></li>
${(data.pack || []).length ? `<li><b>Tender Readiness Pack</b> (included in Pro and above): ${data.pack.map((f) => `<a href="/os/${esc(data.unit.unit_id)}/pack/${esc(f)}">${esc(f)}</a>`).join(" · ")}</li>` : ""}</ul></div></section>`,
  { scripts: ["/static/desk.js"], data: { ...data, sample, providers: AI_PROVIDERS, plans: PLANS,
    regions: Object.entries(REGIONS).map(([id, r]) => [id, r.label]), sources: SOURCES.map((x) => [x.id, x.short, x.covers, Boolean(x.needs_key)]) }, noindex: true, nav: sample ? undefined : false });
}

export function guidesIndex() {
  return layout("Bidfold guides", `<section class="hero"><h1>Guides</h1><p class="lead">How each desk works, what is automatic and what is not.</p></section>
<div class="grid">${Object.values(DESKS).map((d) => `<div class="card"><h3>${esc(d.name)}</h3><p><a href="/guides/${d.id}">Read the guide</a> · <a href="/guides/${d.id}.pdf">PDF</a> · <a href="/files/Bidfold-${d.id}-workbook.xlsx">Workbook</a></p></div>`).join("")}</div>`);
}

export function guidePage(deskId, env) {
  const blocks = guideBlocks(deskId, env);
  let body = "", inList = false;
  for (const b of blocks) {
    if (b.li && !inList) { body += "<ul>"; inList = true; }
    if (!b.li && inList) { body += "</ul>"; inList = false; }
    body += b.h ? `<h2>${esc(b.h)}</h2>` : b.li ? `<li>${esc(b.li)}</li>` : `<p>${esc(b.p)}</p>`;
  }
  if (inList) body += "</ul>";
  return layout(guideTitle(deskId), `<section class="hero"><h1>${esc(guideTitle(deskId))}</h1><p><a href="/guides/${deskId}.pdf">Download as PDF</a> · <a href="/files/Bidfold-${deskId}-workbook.xlsx">Excel workbook</a> · <a href="/sample/${deskId}">Sample desk</a></p></section><div class="card">${body}</div>`);
}

export function termsPage(env) {
  const contact = env.SUPPORT_EMAIL ? `<a href="mailto:${esc(env.SUPPORT_EMAIL)}">${esc(env.SUPPORT_EMAIL)}</a>` : "a reply to any Bidfold email";
  return layout("Terms and privacy · Bidfold", `<section class="hero"><h1>Terms and privacy</h1></section><div class="card">
<h3>What Bidfold is</h3><p>A web desk with calculators, a signals list and optional AI scoring using your own key. Free desks cost nothing. Pro, Bid Desk and Complete are monthly subscriptions sold through Whop. Bid Desk and Complete include services delivered by a person within the times stated on the package page; the Tender Readiness Pack is a set of files delivered through your authenticated desk.</p>
<h3>Services</h3><p>Memos, Bid Checks and reports are written opinions to help you decide. They are not legal, procurement or financial advice, and the decision to bid stays yours. Each service states its promise (for example, a refund if a memo is late); we keep it.</p>
<h3>What it is not</h3><p>The calculators give estimates and are not legal, tax, customs or financial advice. Feed items come from public tender sources (listed at /sources); check the original notice before acting. AI scores come from the model you choose and can be wrong.</p>
<h3>Payments</h3><p>Payments, renewals, cancellations and refunds go through Whop. If something is wrong, contact us first and we will sort it out.</p>
<h3>The Monday tender email</h3><p>Sent only after you confirm by clicking the link we email you. One email a week at most, only when your country has open notices, each with a one-click way to leave.</p>
<h3>Your data</h3><p>We store your firm name, email, country, the signals in your desk, your assets and keywords, and your AI key if you add one (encrypted). We use your email for your desk link and desk emails. We do not sell data. Ask for deletion and we delete your desk, its signals, feed/source choices and saved source keys. Purchase, delivery, webhook-replay, Whop-identity and payment-reversal records are retained for accounting, dispute handling and payment security; membership-access settings tied to the deleted desk are removed.</p>
<h3>Outreach</h3><p>Bidfold sends at most one introduction email to businesses listed publicly on OpenStreetMap, with a one-click unsubscribe. Unsubscribed addresses are never emailed again.</p>
<h3>Contact</h3><p>${contact}${env.POSTAL_ADDRESS ? ` · ${esc(env.POSTAL_ADDRESS)}` : ""}</p></div>`);
}

export function messagePage(title, msg, ok = true) {
  return layout(title, `<section class="hero"><h1>${esc(title)}</h1><div class="${ok ? "ok-box" : "err-box"}">${esc(msg)}</div><p><a href="/">Bidfold home</a></p></section>`, { noindex: true });
}

export function adminLoginPage(msg = "") {
  return layout("Bidfold owner login", `<section class="hero"><h1>Owner login</h1></section>
<form class="card" method="post" action="/admin/login" style="max-width:420px"><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required>
<button class="btn" type="submit" style="margin-top:12px">Log in</button>${msg ? `<div class="err-box" style="margin-top:12px">${esc(msg)}</div>` : ""}</form>`, { noindex: true, nav: false });
}

export function adminShell() {
  return layout("Bidfold console", `<div class="tabs" id="tabs" style="margin-top:20px"><button data-tab="replies" class="on">Warm replies</button><button data-tab="overview">Overview</button><button data-tab="desks">Desks</button><button data-tab="orders">Orders</button><button data-tab="leads">Leads</button><button data-tab="mail">Mail</button><button data-tab="posting">Posting</button><button data-tab="setup">Setup</button>
<form method="post" action="/admin/logout" style="margin-left:auto"><button class="btn small alt" type="submit">Log out</button></form></div>
<div id="pane"></div>`, { scripts: ["/static/console.js"], noindex: true, nav: false });
}

// ---------------------------------------------------------------- free cheat sheets
export function freePage(slug) {
  const f = FREE_PAGES[slug];
  let body = "", inList = false;
  for (const b of f.blocks) {
    if (b.li && !inList) { body += "<ul>"; inList = true; }
    if (!b.li && inList) { body += "</ul>"; inList = false; }
    body += b.h ? `<h2>${esc(b.h)}</h2>` : b.li ? `<li>${esc(b.li)}</li>` : `<p class="small muted">${esc(b.p)}</p>`;
  }
  if (inList) body += "</ul>";
  return layout(`${f.title} · Bidfold`, `<section class="hero"><h1>${esc(f.title)}</h1><p class="lead">${esc(f.lead)}</p>
<p><a class="btn small alt" href="/free/${slug}.pdf">Download as PDF</a> <a class="btn small" href="/start?desk=${f.desk}">Get the free desk with the calculators</a></p></section><div class="card">${body}</div>
<h2>More free tools</h2><div class="grid">${FREEBIES.filter((x) => x.path !== `/free/${slug}`).slice(0, 3).map((x) => `<a class="card free" href="${esc(x.path)}"><h3>${esc(x.title)}</h3><p class="small muted">${esc(x.what)}</p></a>`).join("")}</div>`,
  { description: `${f.title}: ${f.lead}`.slice(0, 300) });
}

// ---------------------------------------------------------------- open tenders (public, SEO) and the Monday email
function countrySelect(id, selected) {
  return `<select id="${id}" name="country_code" required><option value="">Choose your country</option>${COUNTRY_REGIONS().map(([, r]) => `<optgroup label="${esc(r.label)}">${Object.entries(r.countries).map(([cc, n]) => `<option value="${cc}"${cc === selected ? " selected" : ""}>${esc(n)}</option>`).join("")}</optgroup>`).join("")}</select>`;
}
export function subscribeForm(cc = "") {
  return `<form class="card" data-post="/tenders/subscribe" id="weekly" style="max-width:640px">
<h3>The Monday tender email</h3><p class="small muted">One short email a week with the open tenders in your country, from every source Bidfold reads. You confirm once; every email has a one-click way out. Weeks with nothing open send nothing.</p>
<div class="row"><div><label for="w-email">Email</label><input id="w-email" name="email" type="email" maxlength="160" required></div>
<div><label for="w-cc">Country</label>${countrySelect("w-cc", cc)}</div></div>
<label for="w-kw">Only notices mentioning (optional)</label><input id="w-kw" name="keywords" maxlength="300" placeholder="for example: water, ESIA, supervision">
<div class="hide"><label for="w-web">Leave empty</label><input id="w-web" name="website" tabindex="-1" autocomplete="off"></div>
<button class="btn" type="submit" style="margin-top:12px">Send me the Monday email</button><div data-msg style="margin-top:12px"></div></form>`;
}
function freshLine(state) {
  if (!state) return "Read once a day.";
  if (state.fresh && state.last) return `Last read ${esc(String(state.last.at).slice(0, 16).replace("T", " "))} UTC.`;
  return state.last ? "The daily read is late; World Bank notices are shown meanwhile." : "The first daily read has not run yet; World Bank notices are shown meanwhile.";
}
export function tendersIndex(counts = { cc: {}, region: {} }, state = null) {
  const n = (k) => (counts.cc && counts.cc[k]) || 0;
  const groups = COUNTRY_REGIONS().map(([id, r]) => `<div class="card"><h3>${esc(r.label)}${counts.region && counts.region[id] ? ` <span class="pill">${counts.region[id].toLocaleString("en")} open</span>` : ""}</h3><p class="small">${Object.entries(r.countries)
    .map(([cc, nm]) => `<a href="/tenders/${cc.toLowerCase()}">${esc(nm)}</a>${n(cc) ? ` <span class="muted">(${n(cc)})</span>` : ""}`).join(" · ")}</p></div>`).join("");
  const glob = counts.region && counts.region.GLOBAL ? `<p class="small muted">Plus ${counts.region.GLOBAL} multi-country notices (regional programmes), delivered to desks that follow "Multi-country and global".</p>` : "";
  return layout(`Open tenders by country, from ${SOURCE_COUNT} public sources · Bidfold`, `<section class="hero"><h1>Open tenders, by country</h1>
<p class="lead">Open tenders for ${COUNTRY_COUNT} countries and territories from ${SOURCE_COUNT} public sources: the World Bank, UN agencies, UNDP, EBRD, the EU's TED and national portals. ${freshLine(state)} No sign-up, no card. Pick your country.</p>
<p class="small"><a href="/sources">Which sources, and what each covers</a></p></section>
<div class="grid">${groups}</div>${glob}<h2>Rather have them come to you?</h2>${subscribeForm()}`,
  { scripts: ["/static/site.js"], description: `Open public tenders for ${COUNTRY_COUNT} countries from the World Bank, UN agencies, UNDP, EBRD, TED and national portals, read daily. Free Monday email per country.` });
}
export function tendersCountry(cc, notices, state = null) {
  const name = ALL_COUNTRIES.find((c) => c[0] === cc)[1];
  const used = [...new Set(notices.map((x) => x.source))];
  const rows = notices.map((x) => `<tr><td><a href="${esc(x.url)}" rel="noopener" target="_blank">${esc(x.title)}</a><div class="small muted">${esc(x.org)}</div></td><td class="small"><span class="pill">${esc(sourceShort(x.source || "worldbank"))}</span><div class="muted">${esc([x.kind, x.method].filter(Boolean).join(" · "))}</div></td><td class="small">${esc(x.deadline || "see notice")}</td></tr>`).join("");
  const list = notices.length
    ? `<table><thead><tr><th>Notice</th><th>Source and type</th><th>Deadline</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<div class="note">No open notices for ${esc(name)} in today's read. They come in waves; the Monday email tells you when the next one opens.</div>`;
  return layout(`Open tenders in ${name} (read daily) · Bidfold`, `<section class="hero"><h1>Open tenders in ${esc(name)}</h1>
<p class="lead">${notices.length ? `${notices.length >= 60 ? "The 60 closing soonest" : `${notices.length} open now`}, soonest deadline first${used.length ? `, from ${used.map((x) => esc(sourceShort(x))).join(", ")}` : ""}.` : "Nothing open today."} ${freshLine(state)} Contract awards and closed notices are left out. Always read the original notice before acting.</p>
<p><a class="btn" href="/start?desk=tender_esg&country=${cc}">Track these in a free desk</a> <a class="btn alt" href="/files/Bidfold-bid-no-bid-scorecard.xlsx">Free bid / no-bid scorecard</a></p></section>
<div class="card">${list}</div><h2>Get ${esc(name)}'s open tenders every Monday</h2>${subscribeForm(cc)}
<p class="small"><a href="/tenders">All countries</a> · <a href="/sources">Sources</a></p>`,
  { scripts: ["/static/site.js"], description: `Open public tenders in ${name} from the World Bank, UN agencies and other public sources, read daily, soonest deadline first. Free Monday email with ${name}'s open tenders.` });
}
export function sourcesPage(counts = { source: {} }, state = null) {
  const rows = SOURCES.map((x) => {
    const open = (counts.source && counts.source[x.id]) || 0;
    const status = x.needs_key ? `<span class="pill no">waiting for an API key</span>` : open ? `<span class="pill ok">${open.toLocaleString("en")} open</span>` : `<span class="pill">read daily</span>`;
    return `<tr><td><a href="${esc(x.home)}" rel="noopener" target="_blank">${esc(x.name)}</a><div class="small muted">${esc(x.what)}</div></td><td class="small">${esc(x.covers)}<div class="muted">${x.regions.map((r) => esc(regionLabel(r))).join(", ")}</div></td><td class="small">${esc(x.how)}</td><td class="small">${status}</td></tr>`;
  }).join("");
  const notYet = SOURCES_NOT_YET.map(([nm, why]) => `<li><b>${esc(nm)}</b>: ${esc(why)}.</li>`).join("");
  return layout("Where Bidfold tenders come from · Bidfold", `<section class="hero"><h1>Where the tenders come from</h1>
<p class="lead">Bidfold reads ${SOURCE_COUNT} public tender sources once a day, keeps the notices that are still open, and links every one to its original page. Nothing is rewritten or guessed: if a source fails, its notices are simply missing that day. ${freshLine(state)}</p></section>
<div class="card"><table><thead><tr><th>Source</th><th>Covers</th><th>How it is read</th><th>Today</th></tr></thead><tbody>${rows}</tbody></table></div>
<h2>Not covered yet</h2><div class="card small"><p>We checked these and could not read them reliably without a browser or a login. If that changes, they join the list.</p><ul>${notYet}</ul>
<p class="muted">Many national portals are not listed. If yours matters to you, reply to any Bidfold email and tell us which one.</p></div>
<p><a class="btn" href="/tenders">Open tenders by country</a> <a class="btn alt" href="/start?desk=tender_esg">Get a free desk</a></p>`,
  { description: `The ${SOURCE_COUNT} public tender sources Bidfold reads daily (World Bank, UN agencies, UNDP, EBRD, TED, UK, South Africa, Kenya, Canada, Australia, New Zealand, Colombia) and the ones not covered yet.` });
}

// ---------------------------------------------------------------- order page (private link from the purchase email)
export function orderPage(order, token, deliverables, packNames) {
  const p = PRODUCTS[order.product];
  const closed = ["refunded", "cancelled"].includes(order.status);
  let intake = "";
  if (p.intake && !closed) {
    const saved = (() => { try { return JSON.parse(order.intake || "{}"); } catch { return {}; } })();
    const fields = INTAKE[p.intake] || [];
    if (!fields.length) {
      intake = `<div class="card"><h3>Intake unavailable</h3><p>This form is not configured yet. Please reply to your purchase email so the Bidfold team can help.</p></div>`;
    } else {
      intake = `<form class="card" data-post="/order/${esc(order.order_id)}/intake" style="max-width:720px"><h3>${order.intake ? "Your intake (you can update it)" : "One short form and we start"}</h3>
<input type="hidden" name="t" value="${esc(token)}">
${fields.map((f) => `<label for="i-${f.k}">${esc(f.label)}${f.req ? " *" : ""}</label>${f.area ? `<textarea id="i-${f.k}" name="${f.k}" maxlength="2000" placeholder="${esc(f.hint || "")}">${esc(saved[f.k] || "")}</textarea>` : `<input id="i-${f.k}" name="${f.k}" maxlength="300" value="${esc(saved[f.k] || "")}" placeholder="${esc(f.hint || "")}">`}`).join("")}
<button class="btn" type="submit" style="margin-top:12px">${order.intake ? "Update" : "Send"}</button><div data-msg style="margin-top:12px"></div></form>`;
    }
  }
  const files = p.kind === "download" && !closed
    ? `<div class="card"><h3>Your files</h3><ul>${packNames.map((n) => `<li><a href="/order/${esc(order.order_id)}/file/${encodeURIComponent(n)}?t=${esc(token)}">${esc(n)}</a></li>`).join("")}</ul><p class="small muted">Keep this page's link: it is yours. Start with the compliance matrix the day you open a tender.</p></div>`
    : "";
  const del = deliverables.length
    ? `<h2>Delivered to you</h2>${deliverables.map((d) => `<div class="card" style="margin-bottom:12px"><h3>${esc(d.title)}</h3><p class="small muted">${esc(d.created_at.slice(0, 10))}</p><div style="white-space:pre-wrap">${esc(d.body)}</div></div>`).join("")}`
    : "";
  const status = { paid: "Paid: waiting for your intake form", intake: "Intake received: we are on it", active: "Running", delivered: "Delivered", refunded: "Refunded", cancelled: "Ended" }[order.status] || order.status;
  return layout(`${p.name} · your order`, `<section class="hero"><h1>${esc(p.name)}</h1><p class="lead">${esc(p.feeling)}</p>
<p><span class="pill ${closed ? "no" : "ok"}">${esc(status)}</span> <span class="small muted">Order ${esc(order.order_id)} · ${esc(order.email)}</span></p>
<p class="small"><b>When:</b> ${esc(p.when)}<br><b>Our promise:</b> ${esc(p.promise)}</p></section>${files}${intake}${del}`, { scripts: ["/static/site.js"], noindex: true });
}

// ---------------------------------------------------------------- the four packages
const PACKAGE_ORDER = ["free", "pro", "bid_desk", "complete"];
const COMPARE_ROWS = [
  ["All 30 working calculators (browser and Excel)", [1, 1, 1, 1]],
  ["Open tenders from the 13 public sources", [1, 1, 1, 1]],
  ["Regions your feed follows", [1, "all", "all", "all"]],
  ["New notices a day", [10, 40, 80, 120]],
  ["Signals kept in the desk", [25, 200, 1000, 5000]],
  ["Award Radar: countries and history", ["Your country, 30 days", "18 countries, 1 year", "18 countries, 1 year", "18 countries, 1 year"]],
  ["Subcontract radar and dossier", [0, "radar", "radar + monthly dossier", "radar + monthly dossier"]],
  ["Tender Readiness Pack (4 documents)", [0, 1, 1, 1]],
  ["Daily digest email, auto-scoring, CSV export", [0, 1, 1, 1]],
  ["Your own API keys for key-gated sources", [0, "SAM.gov", "SAM.gov", "every source, plus your own portal"]],
  ["Bid / No-Bid Memos a month", [0, 0, 1, 6]],
  ["Bid Checks a month", [0, 0, 1, 6]],
  ["Monthly win/loss report", [0, 0, 1, 1]],
  ["Onboarding call and priority answers", [0, 0, 1, 1]],
  ["We wire one extra tender portal for you", [0, 0, 0, 1]],
  ["Quarterly strategy call arranged by email", [0, 0, 0, 1]],
];
function cell(v) {
  if (v === 1) return `<span class="pill ok">included</span>`;
  if (v === 0) return `<span class="muted">—</span>`;
  return esc(String(v));
}
export function plansPage(env) {
  const cards = PACKAGE_ORDER.map((id) => productCard(env, { ...PRODUCTS[id], sell: true }, { free: id === "free" })).join("");
  const head = `<tr><th scope="col">What you get</th>${PACKAGE_ORDER.map((id) => `<th scope="col">${esc(PLANS[id].name.replace("Bidfold ", ""))}<div class="small muted">${esc(PLANS[id].price)}</div></th>`).join("")}</tr>`;
  const rows = COMPARE_ROWS.map(([label, vals]) => `<tr><th scope="row">${esc(label)}</th>${vals.map((v) => `<td>${cell(v)}</td>`).join("")}</tr>`).join("");
  return layout("Bidfold packages and prices", `<section class="hero"><h1>Four packages. One honest price each.</h1>
<p class="lead">Free is a real desk, not a demo. Pro adds the depth that wins bids. Bid Desk puts a person on your bids every month. ${esc(ALL_IN_ONE)} is every feature Bidfold has, with nothing held back: ${esc(PLANS.complete.price)}.</p>
<p><a class="btn" href="/start">Start free</a> <a class="btn alt" href="/calculators">Try the 30 calculators</a></p></section>
<div class="grid">${cards}</div>
<h2>Side by side</h2><div class="card" style="overflow-x:auto"><table class="compare">${head}${rows}</table></div>
<h2>How payment works</h2><div class="card small">
<p>Checkout is Whop, in US dollars, monthly. Use the same email as your desk: paid access follows verified Whop payment and membership events. Cancelling at period end keeps access until the paid period ends; cancelling a past-due membership ends access immediately. Other cancellations and expiry follow Whop’s authoritative membership state.</p>
<p>No card is needed for the free desk, the calculators, the tender pages or the Monday email. Every price here is the price: no setup fee, no per-seat maths, no annual lock-in.</p>
<p>Questions before you pay? Reply to any Bidfold email and a person answers. ${esc(BRAND.company)}, ${esc(BRAND.address)}.</p></div>`, { description: "Bidfold packages: free desk, Pro at $49, Bid Desk at $190 and Complete at $399 a month, with Complete covering every software feature and human services arranged by email.", nav: true });
}

// ---------------------------------------------------------------- /free: every free thing in one place
export function freeHub(env) {
  const deskCards = Object.values(DESKS).map((d) => `<a class="card free" href="/calculators/${d.id}"><h3>${esc(d.name)}</h3>
<p class="small muted">Ten working calculators${d.feed ? `, and open tenders from ${SOURCE_COUNT} public sources` : ""}. Formula beside every result.</p>
<p class="small"><b>${d.calculators.length} calculators</b> · <a href="/sample/${d.id}">sample desk</a> · <a href="/guides/${d.id}">guide</a></p></a>`).join("");
  const sheets = FREEBIES.map((f) => `<a class="card free" href="${esc(f.path)}"><h3>${esc(f.title)}</h3><p class="small muted">${esc(f.what)}</p></a>`).join("");
  const workbooks = Object.values(DESKS).map((d) => `<li><a href="/files/Bidfold-${d.id}-workbook.xlsx">${esc(d.name)} workbook (Excel)</a></li>`).join("");
  return layout("Everything free at Bidfold", `<section class="hero"><h1>Everything free, in one place</h1>
<p class="lead">${Object.values(DESKS).reduce((n, d) => n + d.calculators.length, 0)} working calculators, three cheat sheets, the bid / no-bid scorecard, open tenders for ${COUNTRY_COUNT} countries, the award prices, and the Monday email. No sign-up, no card, nothing held back.</p>
<p><a class="btn" href="/calculators">Open the calculators</a> <a class="btn alt" href="/tenders">Open tenders by country</a></p></section>
<h2>The calculators, by trade</h2><div class="grid">${deskCards}</div>
<h2>Cheat sheets and scorecards</h2><div class="grid">${sheets}</div>
<h2>Workbooks</h2><div class="card"><p class="small">Every calculator as an Excel workbook, with a signals log and an assets sheet: <ul>${workbooks}</ul></p>
<p class="small muted">The workbooks are the same formulas as the browser calculators. Use your own rates.</p></div>`, { description: "All 30 Bidfold calculators, the cheat sheets, the scorecard, open tenders, award prices and the Monday tender email, free with no sign-up." });
}

// ---------------------------------------------------------------- /calculators: the 30, in the browser
export function calculatorsIndex() {
  const total = Object.values(DESKS).reduce((n, d) => n + d.calculators.length, 0);
  const cards = Object.values(DESKS).map((d) => `<div class="card"><h3>${esc(d.name)}</h3><p class="small muted">For ${esc(d.audience)}.</p>
<ul class="small">${d.calculators.map((c) => `<li><b>${esc(c.id)}</b> ${esc(c.title)}</li>`).join("")}</ul>
<p><a class="btn small" href="/calculators/${d.id}">Open these ${d.calculators.length}</a> <a class="btn small alt" href="/files/Bidfold-${d.id}-workbook.xlsx">Excel</a></p></div>`).join("");
  return layout("30 working calculators · Bidfold", `<section class="hero"><h1>${total} working calculators, nothing hidden</h1>
<p class="lead">Customs, freight and IP; safari and DMC; tender and donor ESG. Every one works in the browser, shows the formula beside the result, and comes as an Excel workbook. No sign-up, no trial.</p>
<p><a class="btn" href="/free">Everything free</a> <a class="btn alt" href="/start">Get a desk to keep the results</a></p></section><div class="grid">${cards}</div>
<div class="card small" style="margin-top:18px"><b>Estimates, not advice.</b> Each calculator does the arithmetic you would otherwise do by hand at midnight. Your own rates, your bank's terms and the tender documents decide the real numbers.</div>`, { description: "All 30 Bidfold calculators: landed cost, demurrage, tariff codes, safari margins, charter payload, QCBS scoring, liquidated damages and more, free in the browser." });
}

export function calculatorsPage(desk) {
  const d = DESKS[desk];
  const links = Object.values(DESKS).filter((x) => x.id !== desk).map((x) => `<a class="btn small alt" href="/calculators/${x.id}">${esc(x.name)}</a>`).join(" ");
  return layout(`${d.name}: ${d.calculators.length} calculators · Bidfold`, `<section class="hero"><h1>${esc(d.name)}</h1>
<p class="lead">${d.calculators.length} working calculators for ${esc(d.audience)}. Yellow fields are inputs; percentages as percentages (15 = 15%). The formula is printed under every card.</p>
<p>${links} <a class="btn small" href="/files/Bidfold-${desk}-workbook.xlsx">Download the Excel workbook</a></p></section>
<div id="calcs" class="grid"></div>
<div class="card small" style="margin-top:18px">Estimates only: your rates and the tender documents decide the real numbers. <a href="/start?desk=${desk}">Keep these results in a free desk</a>.</div>`,
  { scripts: ["/static/calc.js"], data: { calculators: d.calculators }, description: `${d.calculators.length} working calculators for ${d.audience}: ${d.calculators.slice(0, 4).map((c) => c.title).join(", ")}.` });
}
