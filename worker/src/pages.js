// Server-rendered pages. No inline scripts or handlers (CSP script-src 'self'); page data for the
// scripts travels in <script type="application/json"> blocks, which browsers never execute.
import { AI_PROVIDERS, DESKS, PLANS, REGIONS, VERSION } from "./catalog.js";
import { guideBlocks, guideTitle } from "./guides.js";
import { esc } from "./lib.js";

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
.muted{color:var(--mut)}.small{font-size:13px}.note{background:#fff8e6;border:1px solid #f1d9a6;border-radius:10px;padding:12px 14px}
.ok-box{background:#e9f6ee;border:1px solid #b9e0c6;border-radius:10px;padding:12px 14px}.err-box{background:#fdecea;border:1px solid #f5c2bd;border-radius:10px;padding:12px 14px}
table{width:100%;border-collapse:collapse;background:#fff}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}th{font-size:12px;text-transform:uppercase;color:var(--mut)}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin:18px 0}.tabs button{background:#fff;border:1px solid var(--line);border-radius:8px;padding:8px 12px;font:inherit;cursor:pointer}
.tabs button.on{background:var(--pri);color:#fff;border-color:var(--pri)}
.calc{margin-bottom:14px}.calc .outs{background:#eef7f1;border-radius:8px;padding:10px;margin-top:10px}.calc .outs div{display:flex;justify-content:space-between;gap:10px}
.calc .f{font-size:12px;color:var(--mut);font-family:ui-monospace,Menlo,monospace}
footer{padding:40px 0 24px;color:var(--mut);font-size:13px}footer a{margin-right:14px}
.hide{display:none!important}.score{font-weight:800}.score.hi{color:var(--acc)}.score.lo{color:var(--mut)}
.toast{position:fixed;bottom:18px;right:18px;background:var(--ink);color:#fff;padding:10px 14px;border-radius:8px;max-width:360px;z-index:9}
`;

export function layout(title, body, opts = {}) {
  const nav = opts.nav === false ? "" : `<nav><a href="/#desks">Desks</a><a href="/#plans">Plans</a><a href="/guides">Guides</a><a href="/start">Get a free desk</a></nav>`;
  const scripts = (opts.scripts || []).map((s) => `<script src="${esc(s)}" defer></script>`).join("");
  const data = opts.data ? `<script type="application/json" id="page-data">${JSON.stringify(opts.data).replace(/</g, "\\u003c")}</script>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(opts.description || "Free working desks for customs and freight, safari and DMC, and tender and donor ESG firms.")}">
${opts.noindex ? '<meta name="robots" content="noindex">' : ""}<link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>${CSS}</style></head>
<body><header class="top"><div class="wrap"><a class="brand" href="/"><img src="/favicon.svg" alt="">DeskOS</a>${nav}</div></header>
<main class="wrap">${body}</main>
<footer class="wrap"><a href="/">Home</a><a href="/guides">Guides</a><a href="/terms">Terms and privacy</a><a href="/lost">Lost your desk link?</a><a href="https://jacarandalabs.pages.dev/">A Jacaranda Labs venture</a><span>DeskOS ${VERSION}</span></footer>
${data}${scripts}</body></html>`;
}

function countryOptions(selected) {
  return Object.entries(REGIONS).map(([, r]) => `<optgroup label="${esc(r.label)}">${Object.entries(r.countries).map(([cc, n]) => `<option value="${cc}"${cc === selected ? " selected" : ""}>${esc(n)}</option>`).join("")}</optgroup>`).join("");
}
function deskOptions(selected) {
  return Object.values(DESKS).map((d) => `<option value="${d.id}"${d.id === selected ? " selected" : ""}>${esc(d.name)}</option>`).join("");
}

export function landingPage(env) {
  const desks = Object.values(DESKS).map((d) => `<div class="card"><h3>${esc(d.name)}</h3><p class="muted small">For ${esc(d.audience)}.</p>
<p><span class="pill ${d.feed ? "ok" : "no"}">${d.feed ? "Daily World Bank feed" : "No automatic feed yet"}</span></p>
<p class="small">Calculators include ${esc(d.examples.join(", "))}.</p><p class="small muted">${esc(d.feed_note)}</p>
<p><a class="btn small" href="/start?desk=${d.id}">Get this desk free</a> <a class="btn small alt" href="/sample/${d.id}">See a sample</a></p></div>`).join("");
  const plans = Object.values(PLANS).map((p) => `<div class="card"><h3>${esc(p.name)} <span class="pill">${esc(p.price)}</span></h3><ul>${p.features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
${p.id === "pro" ? (env.WHOP_URL_PRO ? `<p class="small muted">Buy Pro from inside your desk (Plan tab) so it upgrades automatically.</p>` : `<p class="small muted">Pro checkout is not open yet. Free desks work fully in the meantime.</p>`) : `<p><a class="btn small" href="/start">Get a free desk</a></p>`}</div>`).join("");
  return layout("DeskOS: free working desks for customs, safari and tender firms", `
<section class="hero"><h1>Working desks for customs, safari and tender firms</h1>
<p class="lead">Ten calculators for your trade in the browser and in Excel, a signals list, and AI scoring that runs on your own free key. The tender desk also gets open World Bank procurement notices every day. Free, no card.</p>
<p><a class="btn" href="/start">Get a free desk</a> <a class="btn alt" href="/sample/tender_esg">See a sample desk</a></p></section>
<h2 id="desks">Three desks</h2><div class="grid">${desks}</div>
<h2 id="plans">Plans</h2><div class="grid">${plans}</div>
<h2>What is real here</h2><div class="card small">
<p><b>Calculators:</b> real formulas, shown next to each result. They are estimates; check your own rates and rules.</p>
<p><b>Feeds:</b> only the tender desk has one, from the World Bank's public procurement notices. The customs and safari desks have no automatic feed yet; you log your own items.</p>
<p><b>AI:</b> DeskOS has no model of its own. Scoring only happens if you add your own Gemini, Groq or OpenRouter key, and it uses that key.</p></div>`, { description: "Free web desks with working calculators for customs and freight, safari and DMC, and tender and donor ESG firms. Daily World Bank notices for tender firms." });
}

export function startPage(env, q = {}) {
  const desk = DESKS[q.desk] ? q.desk : "tender_esg";
  return layout("Get a free DeskOS desk", `<section class="hero"><h1>Get a free desk</h1><p class="lead">We email you a private link to your desk. That link is your login.</p></section>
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
  return layout("Desk link needed", `<section class="hero"><h1>This desk needs its private link</h1><p class="lead">Open the link from your DeskOS email. If it stopped working (for example after you asked for a fresh one), request a new link.</p>
<p><a class="btn" href="/lost">Email me my desk link</a></p></section>`, { noindex: true });
}

// The desk itself (buyer view) and the read-only sample share one page; desk.js does the rendering.
export function deskPage(data, opts = {}) {
  const d = DESKS[data.unit.desk];
  const sample = Boolean(opts.sample);
  const head = sample
    ? `<div class="note" style="margin-top:20px"><b>Sample desk.</b> The firm is fictional. ${d.feed ? "The notices below are real, live World Bank notices for the region shown." : "This desk has no automatic feed yet, so the signals list starts empty."} The calculators work. <a href="/start?desk=${d.id}">Get your own free desk</a>.</div>`
    : "";
  return layout(`${sample ? "Sample: " : ""}${d.name} · DeskOS`, `${head}
<section style="padding-top:22px"><h1 style="font-size:26px">${esc(data.unit.firm_name)}</h1>
<p class="muted">${esc(d.name)} · ${esc(data.unit.country_name)} · <span class="pill ${data.unit.plan === "pro" ? "ok" : ""}">${data.unit.plan === "pro" ? "Pro" : "Free"}</span></p></section>
<div class="tabs" id="tabs"><button data-tab="signals" class="on">Signals</button><button data-tab="calcs">Calculators</button><button data-tab="profile">Assets and keywords</button><button data-tab="ai">AI key</button><button data-tab="plan">Plan</button><button data-tab="files">Downloads</button></div>
<section data-pane="signals"><div class="note small">${esc(d.feed_note)}</div><div id="signals-tools" class="row" style="margin:12px 0"></div><div id="signals"></div></section>
<section data-pane="calcs" class="hide"><p class="muted small">Yellow fields are inputs. Percentages as percentages (15 = 15%). Results are estimates.</p><div id="calcs" class="grid"></div></section>
<section data-pane="profile" class="hide"><div class="card" id="profile"></div></section>
<section data-pane="ai" class="hide"><div class="card" id="ai"></div></section>
<section data-pane="plan" class="hide"><div class="card" id="plan"></div></section>
<section data-pane="files" class="hide"><div class="card"><h3>Downloads</h3><ul>
<li><a href="/files/DeskOS-${d.id}-workbook.xlsx">Excel workbook</a> (the same ten calculators, a signals log and an assets sheet)</li>
<li><a href="/guides/${d.id}">Guide (web page)</a> · <a href="/guides/${d.id}.pdf">Guide (PDF)</a></li></ul></div></section>`,
  { scripts: ["/static/desk.js"], data: { ...data, sample, providers: AI_PROVIDERS, plans: PLANS }, noindex: true, nav: sample ? undefined : false });
}

export function guidesIndex() {
  return layout("DeskOS guides", `<section class="hero"><h1>Guides</h1><p class="lead">How each desk works, what is automatic and what is not.</p></section>
<div class="grid">${Object.values(DESKS).map((d) => `<div class="card"><h3>${esc(d.name)}</h3><p><a href="/guides/${d.id}">Read the guide</a> · <a href="/guides/${d.id}.pdf">PDF</a> · <a href="/files/DeskOS-${d.id}-workbook.xlsx">Workbook</a></p></div>`).join("")}</div>`);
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
  return layout(guideTitle(deskId), `<section class="hero"><h1>${esc(guideTitle(deskId))}</h1><p><a href="/guides/${deskId}.pdf">Download as PDF</a> · <a href="/files/DeskOS-${deskId}-workbook.xlsx">Excel workbook</a> · <a href="/sample/${deskId}">Sample desk</a></p></section><div class="card">${body}</div>`);
}

export function termsPage(env) {
  const contact = env.SUPPORT_EMAIL ? `<a href="mailto:${esc(env.SUPPORT_EMAIL)}">${esc(env.SUPPORT_EMAIL)}</a>` : "a reply to any DeskOS email";
  return layout("Terms and privacy · DeskOS", `<section class="hero"><h1>Terms and privacy</h1></section><div class="card">
<h3>What DeskOS is</h3><p>A web desk with calculators, a signals list and optional AI scoring using your own key. Free desks cost nothing. Pro is a monthly subscription sold through Whop.</p>
<h3>What it is not</h3><p>The calculators give estimates and are not legal, tax, customs or financial advice. Feed items come from the World Bank's public notices; check the original notice before acting. AI scores come from the model you choose and can be wrong.</p>
<h3>Payments</h3><p>Payments, renewals, cancellations and refunds go through Whop. If something is wrong, contact us first and we will sort it out.</p>
<h3>Your data</h3><p>We store your firm name, email, country, the signals in your desk, your assets and keywords, and your AI key if you add one (encrypted). We use your email for your desk link and desk emails. We do not sell data. Ask for deletion and we delete your desk and everything in it.</p>
<h3>Outreach</h3><p>DeskOS sends at most one introduction email to businesses listed publicly on OpenStreetMap, with a one-click unsubscribe. Unsubscribed addresses are never emailed again.</p>
<h3>Contact</h3><p>${contact}${env.POSTAL_ADDRESS ? ` · ${esc(env.POSTAL_ADDRESS)}` : ""}</p></div>`);
}

export function messagePage(title, msg, ok = true) {
  return layout(title, `<section class="hero"><h1>${esc(title)}</h1><div class="${ok ? "ok-box" : "err-box"}">${esc(msg)}</div><p><a href="/">DeskOS home</a></p></section>`, { noindex: true });
}

export function adminLoginPage(msg = "") {
  return layout("DeskOS owner login", `<section class="hero"><h1>Owner login</h1></section>
<form class="card" method="post" action="/admin/login" style="max-width:420px"><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required>
<button class="btn" type="submit" style="margin-top:12px">Log in</button>${msg ? `<div class="err-box" style="margin-top:12px">${esc(msg)}</div>` : ""}</form>`, { noindex: true, nav: false });
}

export function adminShell() {
  return layout("DeskOS console", `<div class="tabs" id="tabs" style="margin-top:20px"><button data-tab="overview" class="on">Overview</button><button data-tab="desks">Desks</button><button data-tab="leads">Leads</button><button data-tab="mail">Mail</button><button data-tab="posting">Posting</button><button data-tab="setup">Setup</button>
<form method="post" action="/admin/logout" style="margin-left:auto"><button class="btn small alt" type="submit">Log out</button></form></div>
<div id="pane"></div>`, { scripts: ["/static/console.js"], noindex: true, nav: false });
}
