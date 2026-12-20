// Server-rendered pages. No inline scripts or handlers (CSP script-src 'self'); page data for the
// scripts travels in <script type="application/json"> blocks, which browsers never execute.
import { AI_PROVIDERS, ALL_IN_ONE, ALLOWANCE, BRAND, COUNTRY_COUNT, DESKS, FREEBIES, PLANS, PRODUCTS, REGIONS, SELLABLE, SOURCES, SOURCES_NOT_YET, SOURCE_COUNT, VERSION, regionLabel, sourceShort } from "./catalog.js";
import CALCS from "./calculators.json" with { type: "json" };
import { FREE_PAGES } from "./free.js";
import { ALL_COUNTRIES, INTAKE, checkoutUrl } from "./shop.js";
import { HELP_VIDEOS, faqEntries, generalHelpBlocks, guideBlocks, guideTitle } from "./guides.js";
import { esc } from "./lib.js";
import { compareTable } from "./awards.js";
import { CSS, icon } from "./design.js";
export { FAVICON_SVG } from "./design.js";

export function layout(title, body, opts = {}) {
  const nav = opts.nav === false ? "" : `<nav aria-label="Main navigation"><a href="/tenders">Open tenders</a><a href="/awards">Award Radar</a><a href="/calculators">Calculators</a><a href="/free">Free tools</a><a href="/plans">Packages</a><a href="/guides">Help Centre</a><a href="/start">Get a free desk ${icon("arrow")}</a></nav>`;
  const scripts = (opts.scripts || []).map((s) => `<script src="${esc(s)}" defer></script>`).join("");
  const data = opts.data ? `<script type="application/json" id="page-data">${JSON.stringify(opts.data).replace(/</g, "\\u003c")}</script>` : "";
  const app = Boolean(opts.app);
  const header = opts.chrome === false || app ? "" : `<header class="top"><div class="wrap"><a class="brand" href="/" aria-label="Bidfold home"><img src="/favicon.svg" alt=""><span class="brand-text">Bidfold<small>CLARITY FOR EVERY BID</small></span></a>${nav}</div></header>`;
  const footer = opts.footer === false || app ? "" : `<footer class="footer"><div class="wrap footer-grid"><div><a class="brand" href="/"><img src="/favicon.svg" alt=""><span class="brand-text">Bidfold<small>CLARITY FOR EVERY BID</small></span></a><p>Working desks for tender, customs and safari firms. Real public notices, visible formulas and a clear next step.</p></div><div><h3>Product</h3><a href="/tenders">Open tenders</a><a href="/awards">Award Radar</a><a href="/calculators">30 calculators</a><a href="/plans">Packages</a></div><div><h3>Resources</h3><a href="/guides">Help Centre</a><a href="/free">Free tools</a><a href="/sources">Source coverage</a><a href="/files/Bidfold-bid-no-bid-scorecard.xlsx">Bid scorecard</a></div><div><h3>Your account</h3><a href="/start">Get a free desk</a><a href="/lost">Recover a desk link</a><a href="/terms">Terms and privacy</a><a href="https://coldcode-si-labs.pages.dev/" rel="noopener">Coldcode SI Labs</a></div><div class="footer-bottom"><span>© ${new Date().getFullYear()} Bidfold · A Coldcode SI Labs venture · Harare, Zimbabwe</span><span>Bidfold ${esc(VERSION)} · Built for careful decisions.</span></div></div></footer>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0d1426">
<title>${esc(title)}</title><meta name="description" content="${esc(opts.description || "Free working desks for customs and freight, safari and DMC, and tender and donor ESG firms.")}">
${opts.noindex ? '<meta name="robots" content="noindex">' : ""}<link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${CSS}</style></head>
<body class="${app ? "app-body" : ""}">${header}<main class="${app ? "app-main" : "wrap"}">${body}</main>${footer}${data}${scripts}</body></html>`;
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
  const featured = p.id === "complete" && !opts.nobuy;
  const cls = `card plan-card${featured ? " featured" : ""}`;
  const flag = featured ? `<span class="plan-flag">Everything included</span>` : "";
  if (p.id === "free") {
    return `<div class="${cls}">${flag}<h3>${esc(p.name)}</h3><p class="price">${esc(p.price || "$0")}</p><p class="feel">${esc(p.feeling)}</p>
<p class="small"><b>For:</b> ${esc(p.who)}</p><ul class="small">${p.gets.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>
<div class="btn-row"><a class="btn small" href="/start">Get a free desk</a><a class="btn small alt" href="/calculators">Try the calculators</a></div></div>`;
  }
  const url = checkoutUrl(env, p.id);
  const sameEmail = p.id === "pro" || p.id === "bid_desk";
  const buy = url
    ? `<div class="btn-row"><a class="btn small" href="${esc(url)}" rel="noopener" target="_blank">${p.kind === "plan" ? "Upgrade on Whop" : "Buy on Whop"} ↗</a></div>${sameEmail ? `<p class="small muted">Use the same email as your desk so it switches on by itself.</p>` : ""}`
    : `<p class="small muted">Checkout opens soon. Write to us or reply to any Bidfold email and we will hold your place.</p>`;
  const founding = url && p.founding && String(env[p.founding.env] || "").toLowerCase() !== "off" && !opts.nobuy ? `<p class="note small">${esc(p.founding.text)}</p>` : "";
  return `<div class="${cls}">${flag}<h3>${esc(p.name)}</h3><p class="price">${esc(p.price)}</p><p class="feel">${esc(p.feeling)}</p>${founding}
<p class="small"><b>For:</b> ${esc(p.who)}</p><ul class="small">${p.gets.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>
<p class="small"><b>When:</b> ${esc(p.when)}</p><p class="small"><b>Our promise:</b> ${esc(p.promise)}</p>${opts.nobuy ? "" : buy}</div>`;
}

export function landingPage(env) {
  const deskMeta = {
    tender_esg: { icon: "signal", cls: "", number: "01" },
    customs_ip: { icon: "globe", cls: "teal", number: "02" },
    dmc_b2b: { icon: "award", cls: "amber", number: "03" },
  };
  const pains = PAINS.map((x) => `<article class="card"><span class="pill neutral">${esc(x.who)}</span><p class="before small">${esc(x.before)}</p><p class="after small"><b>With Bidfold:</b> ${esc(x.after)}</p><div class="btn-row"><a class="text-link small" href="/sample/${x.desk}">See a sample ${icon("arrow")}</a></div></article>`).join("");
  const free = FREEBIES.map((f) => `<a class="card free" href="${esc(f.path)}"><span class="desk-icon">${icon(f.path.includes("tender") ? "signal" : f.path.includes("calc") ? "calc" : "file")}</span><h3>${esc(f.title)}</h3><p class="small muted">${esc(f.what)}</p><span class="text-link small">Open tool ${icon("arrow")}</span></a>`).join("");
  const desks = Object.values(DESKS).map((d) => {
    const m = deskMeta[d.id] || { icon: "grid", cls: "", number: "" };
    return `<article class="card desk-card ${m.cls}"><div class="desk-icon">${icon(m.icon)}</div><span class="pill ${d.feed ? "ok" : "no"}">${d.feed ? `Daily feed · ${SOURCE_COUNT} public sources` : "Manual signals · no automatic feed yet"}</span><h3 style="margin-top:14px">${esc(d.name)}</h3><p class="muted small">For ${esc(d.audience)}.</p><p class="small">${esc(d.examples.slice(0, 3).join(" · "))}</p><div class="btn-row card-link"><a class="btn small" href="/start?desk=${d.id}">Get this desk free</a><a class="btn small alt" href="/sample/${d.id}">Sample</a><a class="btn small ghost" href="/guides/${d.id}">Guide</a></div></article>`;
  }).join("");
  const freePlan = `<div class="card plan-card"><h3>${esc(PLANS.free.name)}</h3><p class="price">${esc(PLANS.free.price)}</p><p class="feel">Start here. Most firms should.</p><ul class="small">${PLANS.free.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul><div class="btn-row"><a class="btn small" href="/start">Get a free desk</a></div></div>`;
  const plans = freePlan + ["pro", "bid_desk", "complete"].filter((id) => SELLABLE.includes(id)).map((id) => productCard(env, PRODUCTS[id])).join("");
  return layout("Bidfold: never find a tender the week it closes again", `
<section class="hero-grid"><div class="hero-copy"><span class="eyebrow">The modern working desk for ambitious firms</span><h1>Every opportunity.<br><span class="gradient-text">One clear next move.</span></h1><p class="lead">Bidfold brings open public tenders, award intelligence and ${Object.values(DESKS).reduce((n, d) => n + d.calculators.length, 0)} working calculators into one calm workspace—so your team can spend less time searching and more time making the right decision.</p><div class="hero-actions"><a class="btn lg" href="/start">Get your free desk ${icon("arrow")}</a><a class="btn lg alt" href="/sample/tender_esg">Explore the live sample</a></div><div class="hero-proof"><span>${icon("check")} No card required</span><span>${icon("check")} Real public sources</span><span>${icon("check")} Formulas always visible</span></div></div>
<div class="product-window" aria-label="Bidfold product illustration"><div class="window-bar"><i></i><i></i><i></i><span>BIDFOLD WORKSPACE</span></div><div class="window-body"><div class="window-head"><div><small>Your workspace</small><h3>A calmer way to decide.</h3></div><span class="pill ok"><span class="dot"></span> Ready</span></div><div class="window-nav"><span class="on">Overview</span><span>Opportunities</span><span>Calculators</span><span>Awards</span></div><div class="flow-stack"><div class="flow-row"><span class="flow-icon">${icon("signal")}</span><div><b>Discover open tenders</b><small>${SOURCE_COUNT} public sources, read every morning</small></div><span class="pill ok">Live</span></div><div class="flow-row"><span class="flow-icon teal">${icon("calc")}</span><div><b>Evaluate the numbers</b><small>30 working calculators with visible formulas</small></div><span class="pill">Clear</span></div><div class="flow-row"><span class="flow-icon amber">${icon("award")}</span><div><b>Learn from contract awards</b><small>Winners, bidder counts and signed prices</small></div><span class="pill no">Radar</span></div></div><div class="window-foot"><span><b>Three focused desks.</b> One honest workspace.</span><span>Free to start →</span></div></div></div></section>
<div class="trust-strip"><span>${icon("globe")} ${SOURCE_COUNT} public tender sources</span><span>${icon("calc")} 30 browser &amp; Excel calculators</span><span>${icon("shield")} Your AI key stays yours</span><span>${icon("user")} A person answers every reply</span></div>
<section class="section" id="desks"><div class="section-head"><span class="eyebrow">Three desks. Built for different decisions.</span><h2>Your trade, not a generic dashboard.</h2><p>Each desk combines the signals and instruments that matter to your work. Start free, then add depth only when you need it.</p></div><div class="grid">${desks}</div></section>
<section class="section"><div class="section-head"><span class="eyebrow">Less friction. More control.</span><h2>From first notice to final decision.</h2><p>Bidfold keeps the evidence beside the work, so every next step is easier to inspect and explain.</p></div><div class="feature-bento"><article class="card wide"><div class="feature-number">${SOURCE_COUNT}</div><h3>Public notices, not mysterious alerts.</h3><p class="muted small">Open tenders come from named public sources and link back to the original notice. Closed notices and contract awards stay out of the tender feed. <a href="/sources">See exactly what is covered</a>.</p><a class="text-link small" href="/tenders">Browse open tenders ${icon("arrow")}</a></article><article class="card"><div class="feature-number">30</div><h3>Calculators that show their work.</h3><p class="muted small">Browser and Excel instruments for tender, customs, freight, IP and safari pricing. Estimates, never hidden advice.</p><a class="text-link small" href="/calculators">Open the calculators ${icon("arrow")}</a></article><article class="card"><span class="desk-icon">${icon("spark")}</span><h3>AI only when you choose it.</h3><p class="muted small">Bidfold has no model of its own. Connect your own Gemini, Groq or OpenRouter key; without one, nothing is scored.</p><a class="text-link small" href="/guides/tender_esg#ai">How AI scoring works ${icon("arrow")}</a></article><article class="card wide"><span class="desk-icon" style="background:#ecfdf5;color:#0f766e">${icon("award")}</span><h3>Award Radar turns outcomes into evidence.</h3><p class="muted small">See who won World Bank-financed contracts, at what signed price and against how many bidders. Paid desks open deeper history, sector search, evaluated price ranges and the subcontract radar.</p><div class="btn-row"><a class="btn small alt" href="/awards">Explore Award Radar</a><a class="btn small ghost" href="/compare">Compare Bidfold</a></div></article></div></section>
<section class="section"><div class="section-head"><span class="eyebrow">Sound familiar?</span><h2>We built Bidfold around the expensive problems.</h2></div><div class="grid">${pains}</div></section>
<section class="section" id="compare"><div class="section-head"><span class="eyebrow">An honest comparison</span><h2>Tender alerts find the work. Bidfold helps you win it.</h2><p>Most small firms do not lose only because they missed the notice. They lose on paperwork, technical score, or a price set without knowing what wins.</p></div><div class="compare-shell">${compareTable()}</div><div class="btn-row" style="margin-top:18px"><a class="btn small" href="/awards">See who won in your country</a><a class="btn small alt" href="/compare">Read the full comparison</a></div></section>
<section class="section" id="free"><div class="section-head"><span class="eyebrow">Free for anyone, no sign-up</span><h2>Useful before you ever create an account.</h2><p>Take what helps. Every tool is real, and every formula stays visible.</p></div><div class="grid">${free}</div></section>
<section class="section" id="plans"><div class="section-head"><span class="eyebrow">Simple packages. Clear promises.</span><h2>When you want more than a tool.</h2><p>Pro is self-serve. Bid Desk and Complete add memos, checks and calls done by a person, inside the time we state.</p></div><div class="plan-grid">${plans}</div></section>
<section class="section"><div class="help-hero" style="margin:0"><span class="eyebrow">Help Centre · Guides · Videos · Support</span><h2 style="color:#fff">Never left guessing.</h2><p>Step-by-step desk guides, annotated screenshots, captioned walkthrough videos, troubleshooting and a direct line to a person.</p><div class="btn-row"><a class="btn lg" href="/guides" style="background:#fff;color:#3730a3">Open the Help Centre ${icon("arrow")}</a><a class="btn lg alt" href="/start" style="background:rgba(255,255,255,.08);color:#fff;border-color:rgba(255,255,255,.2)">Create your free desk</a></div></div></section>`, { description: "Open tenders from the World Bank, UN agencies, the EU's TED and national portals for the regions you choose, each morning, plus 30 working calculators for tender, customs and safari firms. Free desk, free Monday tender email, done-for-you bid / no-bid memos." });
}

export function startPage(env, q = {}) {
  const desk = DESKS[q.desk] ? q.desk : "tender_esg";
  return layout("Get a free Bidfold desk", `<div class="auth-grid"><aside class="auth-aside"><span class="eyebrow">Free desk · no card required</span><h1>Your next opportunity starts <span class="gradient-text">here.</span></h1><p class="lead">Choose your desk and we will email you a private link. That link is your login—simple, portable and easy to rotate.</p><ol class="auth-steps"><li><b>1</b><span><strong>Choose your workflow.</strong><br>Tender, customs/freight/IP, or DMC/safari.</span></li><li><b>2</b><span><strong>Check your inbox.</strong><br>Open the private link we send to your work email.</span></li><li><b>3</b><span><strong>Make the desk yours.</strong><br>Add your assets, regions and first signal.</span></li></ol><div class="auth-points"><span>${icon("check")} Real tools before you pay</span><span>${icon("check")} No automatic feed claims on manual desks</span><span>${icon("check")} Step-by-step Help Centre included</span></div></aside><div class="card auth-card"><span class="eyebrow">Create your workspace</span><h2>Get a free desk</h2><p class="small muted">Already have one? <a href="/lost">Email me my desk link</a>.</p><form id="start-form"><label for="f-desk">Desk</label><select id="f-desk" name="desk">${deskOptions(desk)}</select><label for="f-firm">Firm name</label><input id="f-firm" name="firm_name" maxlength="120" required autocomplete="organization"><label for="f-email">Work email</label><input id="f-email" name="email" type="email" maxlength="160" required autocomplete="email"><div class="form-grid"><div><label for="f-country">Country</label><select id="f-country" name="country_code">${countryOptions(q.country || "")}</select></div><div><label for="f-city">City (optional)</label><input id="f-city" name="city" maxlength="80" autocomplete="address-level2"></div></div><div class="hide"><label for="f-web">Leave empty</label><input id="f-web" name="website" tabindex="-1" autocomplete="off"></div><p class="small muted" style="margin-top:16px">By creating a desk you agree to the <a href="/terms">terms</a>. We use your email for your desk link and desk emails only.</p><button class="btn lg" type="submit" style="width:100%;margin-top:8px">Email me my desk ${icon("arrow")}</button><div id="start-msg" style="margin-top:12px" aria-live="polite"></div></form></div></div>`, { scripts: ["/static/site.js"], description: "Create a free Bidfold desk for tender, customs, freight, IP, DMC or safari work. We email your private login link; no card required." });
}

export function lostPage() {
  return layout("Email me my desk link", `<div class="auth-grid"><aside class="auth-aside"><span class="eyebrow">Account recovery</span><h1>Get back to your <span class="gradient-text">desk.</span></h1><p class="lead">Enter the email you used. If it has a desk, we email the private link again.</p><div class="info-box small" style="margin-top:24px">${icon("shield")} <b>Keep the link private.</b><br>It works like a password. If you asked for a fresh link from inside Plan, older links no longer work.</div></aside><div class="card auth-card"><span class="eyebrow">Private link recovery</span><h2>Email me my link</h2><p class="small muted">We will only send a link if the address matches a desk.</p><form id="lost-form"><label for="l-email">Work email</label><input id="l-email" name="email" type="email" required autocomplete="email" placeholder="you@firm.com"><button class="btn lg" type="submit" style="width:100%;margin-top:16px">Email me my link ${icon("arrow")}</button><div id="lost-msg" style="margin-top:12px" aria-live="polite"></div></form><p class="small muted" style="margin-top:20px">Still stuck? <a href="/guides#general-start">Read the private-link guide</a> or use the Help Centre support form.</p></div></div>`, { scripts: ["/static/site.js"], noindex: true });
}

export function linkProblemPage() {
  return layout("Desk link needed", `<section class="hero"><span class="eyebrow">Private desk access</span><h1>This desk needs its latest private link.</h1><p class="lead">Open the link from your Bidfold email. If it stopped working—for example after you asked for a fresh one—request a new link.</p><div class="btn-row"><a class="btn" href="/lost">Email me my desk link ${icon("arrow")}</a><a class="btn alt" href="/guides#general-start">Read the access guide</a></div></section>`, { noindex: true });
}

// The desk itself (buyer view) and the read-only sample share one page; desk.js does the rendering.
export function deskPage(data, opts = {}) {
  const d = DESKS[data.unit.desk];
  const env = opts.env || {};
  const sample = Boolean(opts.sample);
  const plan = (PLANS[data.unit.plan] || PLANS.free).name;
  const initials = String(data.unit.firm_name || "B").split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase();
  const head = sample ? `<div class="note small app-section"><b>Sample desk · fictional firm.</b> ${d.feed ? "Notices are real open tenders for the region shown, taken in turn from each source Bidfold reads." : "This desk has no automatic feed yet, so the signals list starts empty."} The calculators work. <a href="/start?desk=${d.id}">Get your own free desk</a>.</div>` : "";
  const items = [
    ["signals", "Signals", "signal"], ...(d.feed ? [["awards", "Award Radar", "award"]] : []),
    ["calcs", "Calculators", "calc"], ["profile", "Assets & keywords", "user"],
    ["sources", "Sources & keys", "key"], ["ai", "AI key", "spark"], ["plan", "Plan", "card"],
    ["files", "Downloads", "download"], ["help", "Help Centre", "help"],
  ];
  const nav = items.map(([id, label, ico]) => `<button type="button" data-tab="${id}" class="${id === "signals" ? "on" : ""}${id === "help" ? " help-nav" : ""}"${id === "signals" ? ' aria-current="page"' : ""}>${icon(ico)}<span>${esc(label)}</span></button>`).join("");
  const paneHead = (title, copy) => `<div class="app-page-head"><div><h2>${esc(title)}</h2><p>${esc(copy)}</p></div></div>`;
  const body = `<div class="app-layout"><aside class="app-sidebar"><a class="brand" href="/" aria-label="Bidfold home"><img src="/favicon.svg" alt=""><span class="brand-text">Bidfold<small>WORKSPACE</small></span></a><div class="workspace-card"><span class="workspace-avatar">${esc(initials)}</span><div><b>${esc(data.unit.firm_name)}</b><span>${esc(d.name)}</span></div></div><nav class="app-nav" id="tabs" aria-label="Desk sections">${nav}</nav><div class="sidebar-foot"><span class="pill dark">${esc(plan)}</span><a href="/guides/${d.id}" target="_blank" rel="noopener">Open full desk guide ↗</a><a href="/lost" target="_blank" rel="noopener">Recover a desk link ↗</a><a href="/terms" target="_blank" rel="noopener">Terms &amp; privacy ↗</a></div></aside><div class="app-content"><header class="app-topbar"><div><span class="eyebrow">${esc(d.name)}</span><h1>${esc(data.unit.firm_name)}</h1><p>${esc(data.unit.country_name)}${data.unit.city ? ` · ${esc(data.unit.city)}` : ""} · ${sample ? "Read-only sample" : "Private workspace"}</p></div><div class="app-topbar-actions"><span class="pill ${data.unit.plan && data.unit.plan !== "free" ? "ok" : "neutral"}">${esc(plan)}</span><a class="btn small alt" href="/guides/${d.id}" target="_blank" rel="noopener" aria-label="Open Help Centre">${icon("help")}<span class="desktop-only">Help Centre</span></a></div></header>${head}
<section class="app-page" data-pane="signals">${paneHead("Opportunity pipeline", d.feed ? "Review open public notices, set your workflow status and keep the original source beside every decision." : "Log and track your own work items. This desk does not claim an automatic feed.")}<div class="note small app-section">${esc(d.feed_note)}</div>${d.feed ? `<div class="card app-section" id="feed-prefs"></div>` : ""}<div id="signals-tools" class="btn-row app-section"></div><div id="signals" class="table-card"></div></section>
${d.feed ? `<section class="app-page hide" data-pane="awards">${paneHead("Award Radar", "Contract outcomes, signed prices and bidder counts—separate from the open-tender feed.")}<div class="info-box small app-section">Free desks see their own country for the last 30 days; Pro and above open 18 countries, a full year, sector search, evaluated bid ranges and the subcontract radar.</div><div id="awards"></div></section>` : ""}
<section class="app-page hide" data-pane="calcs">${paneHead("Working calculators", "Enter your own rates and units. Results update live, with the formula beside every output. Estimates, not advice.")}<div id="calcs" class="grid"></div></section>
<section class="app-page hide" data-pane="profile">${paneHead("Assets & keywords", "Describe your firm so scoring and matching use your actual work, not generic labels.")}<div class="card" id="profile"></div></section>
<section class="app-page hide" data-pane="sources">${paneHead("Sources & keys", "Review feed preferences and any customer-supplied source credentials. Public sources continue without your key.")}<div class="card" id="sources"></div></section>
<section class="app-page hide" data-pane="ai">${paneHead("Your AI key", "Optional scoring through your own provider. Bidfold supplies no model and scores nothing without your key.")}<div class="card" id="ai"></div></section>
<section class="app-page hide" data-pane="plan">${paneHead("Plan & desk access", "Review your package, upgrade options and private-link rotation.")}<div class="card" id="plan"></div></section>
<section class="app-page hide" data-pane="files">${paneHead("Downloads", "Take your calculators, guides and included readiness files with you.")}<div class="card"><h3>Your desk resources</h3><ul><li><a href="/files/Bidfold-${d.id}-workbook.xlsx">Excel workbook</a> — the same ten calculators, a signals log and an assets sheet.</li><li><a href="/guides/${d.id}">Interactive guide</a> · <a href="/guides/${d.id}.pdf">PDF</a> · <a href="/guides/${d.id}.md">Markdown</a> · <a href="/videos/Bidfold-${d.id}-Guide.mp4" download>Captioned video (MP4)</a></li>${(data.pack || []).length ? `<li><b>Tender Readiness Pack</b> (included in Pro and above): ${data.pack.map((f) => `<a href="/os/${esc(data.unit.unit_id)}/pack/${esc(f)}">${esc(f)}</a>`).join(" · ")}</li>` : ""}</ul><div class="info-box small">Need a walkthrough instead? <button type="button" class="btn small alt" data-help-goto="help">${icon("help")} Open the in-desk Help Centre</button></div></div></section>
<section class="app-page hide" data-pane="help"><div id="helpbody">${helpPanel(d.id, env)}</div></section>
<div class="app-footer-note">Bidfold ${esc(VERSION)} · Your private desk link is your login. Never share its token or API keys.</div></div></div>`;
  return layout(`${sample ? "Sample: " : ""}${d.name} · Bidfold`, body, { app: true, scripts: ["/static/desk.js", "/static/help.js"], data: { ...data, sample, providers: AI_PROVIDERS, plans: PLANS,
    regions: Object.entries(REGIONS).map(([id, r]) => [id, r.label]), sources: SOURCES.map((x) => [x.id, x.short, x.covers, Boolean(x.needs_key)]) }, noindex: true });
}

function slugId(s) { return String(s || "section").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
function groupedBlocks(blocks) {
  const groups = [];
  let current = { id: "introduction", title: "", blocks: [] };
  for (const b of blocks) {
    if (b.h) {
      if (current.blocks.length || current.title) groups.push(current);
      current = { id: b.id || slugId(b.h), title: b.h, blocks: b.p || b.li ? [{ p: b.p, li: b.li }] : [] };
    } else current.blocks.push(b);
  }
  if (current.blocks.length || current.title) groups.push(current);
  return groups.map((g) => g.id === "introduction" && g.blocks.length ? { ...g, title: "Overview" } : g);
}
function renderBlockList(blocks) {
  let html = "", inList = false;
  for (const b of blocks) {
    if (b.li && !inList) { html += "<ul>"; inList = true; }
    if (!b.li && inList) { html += "</ul>"; inList = false; }
    if (b.li) html += `<li>${esc(b.li)}</li>`;
    else if (b.p) html += `<p>${esc(b.p)}</p>`;
  }
  if (inList) html += "</ul>";
  return html;
}
function helpSearchHero(title, copy, compact = false) {
  return `<section class="help-hero"${compact ? ' style="padding:30px;margin:0 0 20px;border-radius:22px"' : ""}><span class="eyebrow">Bidfold Help Centre</span><h1${compact ? ' style="font-size:30px"' : ""}>${esc(title)}</h1><p>${esc(copy)}</p><div class="help-search">${icon("search")}<input type="search" data-help-search placeholder="Search guides, videos and answers…" aria-label="Search Help Centre"><div class="help-count" data-help-count aria-live="polite"></div></div></section>`;
}
function supportForm(env, context = "Help Centre") {
  const uid = slugId(context);
  const email = String(env.SUPPORT_EMAIL || "");
  const whatsapp = String(env.SUPPORT_WHATSAPP || "").replace(/\D/g, "");
  return `<form class="card support-card" data-support-form data-support-email="${esc(email)}" data-context="${esc(context)}"><span class="eyebrow">Direct support</span><h2>Contact a person.</h2><p class="muted small">This form opens a pre-filled message in your email app for you to review and send. <b>Nothing is sent automatically.</b> Include the screen, action, approximate time and expected result; never include passwords, private-link tokens or API keys.</p><div class="form-grid"><div class="field"><label for="support-subject-${uid}">Subject</label><input id="support-subject-${uid}" data-support-subject maxlength="120" minlength="3" required placeholder="A short summary"></div><div class="field"><label for="support-urgency-${uid}">Urgency</label><select id="support-urgency-${uid}" data-support-urgency><option value="normal">Normal · general question</option><option value="high">High · work is blocked</option><option value="low">Low · feedback or suggestion</option></select></div><div class="field full"><label for="support-message-${uid}">What happened? What did you expect?</label><textarea id="support-message-${uid}" data-support-message maxlength="4000" minlength="10" required placeholder="Describe the screen, action, approximate time and result."></textarea></div></div><div class="btn-row" style="margin-top:14px"><button class="btn" type="submit">${icon("mail")} Review &amp; open email</button>${email ? `<a class="btn alt" href="mailto:${esc(email)}">${esc(email)}</a>` : ""}${whatsapp ? `<a class="btn alt" href="https://wa.me/${esc(whatsapp)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}</div><div class="support-status" data-support-status aria-live="polite"></div></form>`;
}
function videoCard(v) {
  return `<article class="video-card" data-help-entry><video controls preload="metadata" poster="${esc(v.posterUrl)}" playsinline><source src="${esc(v.url)}" type="video/mp4"><track kind="captions" src="${esc(v.captions)}" srclang="en" label="English" default>Your browser does not support embedded video. <a href="${esc(v.url)}">Download the MP4</a>.</video><div class="video-meta"><span class="video-badge">${icon("play")} Captioned walkthrough</span><h3>${esc(v.title)}</h3><p>${esc(v.description)}</p><a href="${esc(v.url)}" download>Download MP4</a> · <a href="${esc(v.captions)}" download>Captions (.vtt)</a></div></article>`;
}
function videoHub(deskId = "") {
  const specific = deskId ? HELP_VIDEOS.find((v) => v.desk === deskId) : null;
  const onboarding = HELP_VIDEOS.find((v) => v.id === "onboarding");
  const videos = deskId ? [specific, onboarding].filter(Boolean) : HELP_VIDEOS;
  return `<div class="video-grid">${videos.map(videoCard).join("")}</div>`;
}
function shotCard(file, title, copy) {
  const src = `/guides/shots/${file}`;
  return `<figure class="shot-card" data-help-entry><a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="${esc(title)}" loading="lazy"></a><figcaption><b>${esc(title)}</b>${esc(copy)}</figcaption></figure>`;
}
function annotatedShots(deskId = "tender_esg") {
  return `<div class="shot-grid">${shotCard("annotated-start.png", "1 · Create your desk", "Your firm, email, country and desk—then watch for the private link.")}${shotCard(`annotated-${deskId}.png`, "2 · Understand your workspace", "The sidebar, current plan and working area stay oriented around your desk.")}${shotCard("annotated-calculators.png", "3 · Check the arithmetic", "Inputs, live results and the visible formula sit together.")}${shotCard("annotated-help.png", "4 · Find help in context", "Search, videos and portable guides remain inside the desk.")}${shotCard("annotated-support.png", "5 · Contact a person", "Prepare a clear support email without sharing private links or API keys.")}</div>`;
}
function faqHtml() {
  return `<div class="faq">${faqEntries().map(([q, a]) => `<details data-help-entry><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}</div>`;
}
function guideDownloads(deskId) {
  return `<div class="btn-row"><a class="btn small" href="/guides/${deskId}">${icon("book")} HTML guide</a><a class="btn small alt" href="/guides/${deskId}.pdf">${icon("download")} PDF</a><a class="btn small alt" href="/guides/${deskId}.md">${icon("file")} Markdown</a><a class="btn small alt" href="/videos/Bidfold-${deskId}-Guide.mp4" download>${icon("play")} Video</a><a class="btn small alt" href="/files/Bidfold-${deskId}-workbook.xlsx">${icon("download")} Excel workbook</a></div>`;
}

export function helpPanel(deskId, env = {}) {
  const d = DESKS[deskId];
  const groups = groupedBlocks(guideBlocks(deskId, env)).filter((g) => g.title);
  return `<div data-help-root class="help-panel">${helpSearchHero("How can we help?", `Search the ${esc(d.name)} guide, watch a walkthrough or prepare a support request.`, true)}
<section class="card app-section" data-help-entry><span class="eyebrow">Quick start</span><h2>Jump back into your work.</h2><p class="muted small">These buttons switch sections without leaving your desk.</p><div class="btn-row"><button class="btn small" data-help-goto="signals">${icon("signal")} Open Signals</button><button class="btn small alt" data-help-goto="calcs">${icon("calc")} Open Calculators</button><button class="btn small alt" data-help-goto="profile">${icon("user")} Assets &amp; keywords</button>${d.feed ? `<button class="btn small alt" data-help-goto="awards">${icon("award")} Award Radar</button>` : ""}<button class="btn small alt" data-help-goto="plan">${icon("card")} Plan &amp; desk link</button></div></section>
<section class="app-section" data-help-entry><div class="app-page-head"><div><span class="eyebrow">Watch &amp; follow</span><h2>Captioned video walkthroughs</h2><p>Real product screens with narration and downloadable captions. Demonstration data is labelled.</p></div></div>${videoHub(deskId)}</section>
<section class="card app-section" data-help-entry><span class="eyebrow">Portable formats</span><h2>Take the guide with you.</h2><p class="muted small">Use the interactive page, printable PDF, Markdown source, narrated MP4 or Excel workbook.</p>${guideDownloads(deskId)}</section>
<section class="app-section" data-help-entry><div class="app-page-head"><div><span class="eyebrow">Annotated product tour</span><h2>See exactly where to click.</h2></div></div>${annotatedShots(deskId)}</section>
${groups.map((g) => `<article class="card help-entry" id="help-${esc(g.id)}" data-help-entry><h2>${esc(g.title)}</h2>${renderBlockList(g.blocks)}${["signals", "calculators", "profile", "ai", "sources", "plan", "downloads"].includes(g.id) ? `<button class="btn small alt" data-help-goto="${g.id === "calculators" ? "calcs" : g.id === "downloads" ? "files" : g.id}">Open this section ${icon("arrow")}</button>` : ""}</article>`).join("")}
<article class="card help-entry" data-help-entry><span class="eyebrow">Quick answers</span><h2>Frequently asked questions</h2>${faqHtml()}</article>
${supportForm(env, `${d.name} desk`)}</div>`;
}

export function guidesIndex(env = {}) {
  const general = groupedBlocks(generalHelpBlocks(env)).filter((g) => g.title);
  const deskCards = Object.values(DESKS).map((d, i) => `<article class="card desk-card ${["", "teal", "amber"][i] || ""}" data-help-entry><div class="desk-icon">${icon(["signal", "globe", "award"][i] || "book")}</div><span class="pill">${d.calculators.length} calculators · ${d.feed ? "daily public feed" : "manual signals"}</span><h3 style="margin-top:14px">${esc(d.name)}</h3><p class="small muted">Setup, every control, formulas, feeds, AI, plans, data and troubleshooting for ${esc(d.audience)}.</p><div class="btn-row card-link"><a class="btn small" href="/guides/${d.id}">Open guide ${icon("arrow")}</a><a class="btn small alt" href="/guides/${d.id}.pdf">PDF</a><a class="btn small ghost" href="/sample/${d.id}">Sample desk</a></div></article>`).join("");
  return layout("Help Centre · Bidfold", `<div data-help-root>${helpSearchHero("How can we help?", "Step-by-step guides, annotated product screens, captioned videos and direct support—for every Bidfold desk.")}<div class="help-toc"><a href="#desk-guides">Desk guides</a><a href="#video-library">Video library</a><a href="#general-help">Everyday answers</a><a href="#screens">Product tour</a><a href="#faq">FAQ</a><a href="#support">Contact support</a></div>
<section class="section" id="desk-guides" style="padding-top:22px"><div class="section-head"><span class="eyebrow">Choose your desk</span><h2>Instructions for the work you actually do.</h2><p>Each guide covers setup, every tab, what is automatic, what is manual, portable downloads and troubleshooting.</p></div><div class="grid">${deskCards}</div></section>
<section class="section" id="video-library"><div class="section-head"><span class="eyebrow">Video library</span><h2>Watch the workflow, not just read about it.</h2><p>Four captioned MP4 walkthroughs with real product screens. Demonstration data is labelled; no production customer data is used.</p></div>${videoHub()}</section>
<section class="section" id="general-help"><div class="section-head"><span class="eyebrow">Everyday answers</span><h2>The essentials, without the fine-print chase.</h2></div><div class="help-layout"><aside class="help-sidebar"><b>On this page</b>${general.map((g) => `<a href="#${esc(g.id)}">${esc(g.title.split(" · ")[0])}</a>`).join("")}</aside><div class="help-content">${general.map((g) => `<article class="card help-entry" id="${esc(g.id)}" data-help-entry><h2>${esc(g.title)}</h2>${renderBlockList(g.blocks)}</article>`).join("")}</div></div></section>
<section class="section" id="screens"><div class="section-head"><span class="eyebrow">Annotated product tour</span><h2>See where to click.</h2><p>Numbered callouts identify the important controls. Open any image for a closer look.</p></div>${annotatedShots("tender_esg")}</section>
<section class="section" id="faq"><div class="section-head"><span class="eyebrow">Quick answers</span><h2>Frequently asked questions</h2></div>${faqHtml()}</section>
<section class="section" id="support">${supportForm(env, "Public Help Centre")}</section></div>`, { scripts: ["/static/help.js"], description: "Bidfold Help Centre: step-by-step HTML, PDF and Markdown guides, captioned videos, annotated screenshots, FAQs, troubleshooting and direct support for every desk." });
}

export function guidePage(deskId, env) {
  const d = DESKS[deskId];
  const groups = groupedBlocks(guideBlocks(deskId, env)).filter((g) => g.title);
  const video = HELP_VIDEOS.find((v) => v.desk === deskId);
  const toc = groups.map((g) => `<a href="#${esc(g.id)}">${esc(g.title.replace(/^\d+\.\s*/, ""))}</a>`).join("");
  return layout(guideTitle(deskId), `<div data-help-root>${helpSearchHero(guideTitle(deskId), `Everything you need to run the ${d.name}: setup, daily workflow, calculators, sources, AI, plans, data and troubleshooting.`)}<div class="card" style="margin-bottom:24px"><b class="small">Choose your format</b><p class="small muted">Interactive HTML, printable PDF, portable Markdown, captioned MP4 and the matching Excel workbook.</p>${guideDownloads(deskId)}</div>
<div class="help-layout"><aside class="help-sidebar"><b>In this guide</b>${toc}<a href="#walkthrough">${icon("play")} Video walkthrough</a><a href="#screens">${icon("search")} Annotated screens</a><a href="#faq">${icon("help")} FAQs</a><a href="#support">${icon("mail")} Contact support</a><a href="/guides">${icon("arrow")} All Help Centre</a></aside><div class="help-content">
<section class="app-section" id="walkthrough"><div class="section-head"><span class="eyebrow">Narrated &amp; captioned</span><h2>Video walkthrough</h2><p>Follow the real workspace with demonstration data. Download the MP4 or captions for offline use.</p></div>${video ? videoCard(video) : ""}</section>
<section class="app-section" id="screens"><div class="section-head"><span class="eyebrow">Visual reference</span><h2>Annotated product screens</h2></div>${annotatedShots(deskId)}</section>
${groups.map((g) => `<article class="card help-entry" id="${esc(g.id)}" data-help-entry><h2>${esc(g.title)}</h2>${renderBlockList(g.blocks)}</article>`).join("")}
<article class="card help-entry" id="faq"><span class="eyebrow">Quick answers</span><h2>Frequently asked questions</h2>${faqHtml()}</article>
<div id="support">${supportForm(env, `${d.name} guide`)}</div>
</div></div></div>`, { scripts: ["/static/help.js"], description: `${guideTitle(deskId)}: setup, signals, ${d.calculators.length} calculators, optional AI scoring, plans, downloads, privacy and troubleshooting in HTML, PDF, Markdown and video.` });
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
  const items = [["replies", "Warm replies", "mail"], ["overview", "Overview", "grid"], ["desks", "Desks", "user"], ["orders", "Orders", "card"], ["leads", "Leads", "search"], ["mail", "Mail", "mail"], ["posting", "Posting", "globe"], ["setup", "Setup", "settings"]];
  const nav = items.map(([id, label, ico]) => `<button type="button" data-tab="${id}" class="${id === "replies" ? "on" : ""}"${id === "replies" ? ' aria-current="page"' : ""}>${icon(ico)}<span>${esc(label)}</span></button>`).join("");
  return layout("Bidfold owner console", `<div class="app-layout"><aside class="app-sidebar"><a class="brand" href="/" aria-label="Bidfold home"><img src="/favicon.svg" alt=""><span class="brand-text">Bidfold<small>OWNER CONSOLE</small></span></a><div class="workspace-card"><span class="workspace-avatar">BO</span><div><b>Bidfold Operations</b><span>Authenticated owner session</span></div></div><nav class="app-nav" id="tabs" aria-label="Owner console sections">${nav}</nav><div class="sidebar-foot"><span class="pill dark">Owner access</span><a href="/" target="_blank" rel="noopener">View public site ↗</a><a href="/guides" target="_blank" rel="noopener">Customer Help Centre ↗</a></div></aside><div class="app-content"><header class="app-topbar"><div><span class="eyebrow">Owner operations</span><h1>Command centre</h1><p>Desks, delivery, mail, leads and publishing in one focused workspace.</p></div><div class="app-topbar-actions"><span class="owner-badge"><span class="dot"></span> Authenticated</span><form class="logout-form" method="post" action="/admin/logout"><button class="btn small alt" type="submit">${icon("logout")}<span class="desktop-only">Log out</span></button></form></div></header><div id="pane" class="console-pane"></div><div class="app-footer-note">Owner actions are authenticated and audited. Handle private desk and order links carefully.</div></div></div>`, { app: true, scripts: ["/static/console.js"], noindex: true });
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
  ["Customer-owned SAM.gov API key", [0, 1, 1, 1]],
  ["Bid / No-Bid Memos a month", [0, 0, 1, 6]],
  ["Bid Checks a month", [0, 0, 1, 6]],
  ["Monthly win/loss report", [0, 0, 1, 1]],
  ["Onboarding call and priority answers", [0, 0, 1, 1]],
  ["Compatible customer-supplied OCDS/JSON feed", [0, 0, 0, 1]],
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
<div class="plan-grid">${cards}</div>
<h2>Side by side</h2><div class="card" style="overflow-x:auto"><table class="compare">${head}${rows}</table></div>
<h2>How payment works</h2><div class="card small">
<p>Checkout is Whop, in US dollars, monthly. Use the same email as your desk: paid access follows verified Whop payment and membership events. Cancelling at period end keeps access until the paid period ends; cancelling a past-due membership ends access immediately. Other cancellations and expiry follow Whop’s authoritative membership state.</p>
<p>No card is needed for the free desk, the calculators, the tender pages or the Monday email. Every price here is the price: no setup fee, no per-seat maths, no annual lock-in.</p>
<p>Questions before you pay? Reply to any Bidfold email and a person answers. ${esc(BRAND.address)}.</p></div>`, { description: "Bidfold packages: free desk, Pro at $49, Bid Desk at $190 and Complete at $399 a month, with Complete covering every software feature and human services arranged by email.", nav: true });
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
