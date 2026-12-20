// Real-browser check of the *bundled* Worker (what wrangler actually uploads).
// Usage: wrangler deploy --dry-run --outdir .bundle && node tests/browser-check.mjs .bundle/index.js
// Needs Playwright (PLAYWRIGHT_BROWSERS_PATH, NODE_PATH or a local install). Exits 1 on any failure.
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { armMail, makeEnv, mimeText, mockFetch, signWhop, wbPayload } from "./helpers.mjs";

const bundle = path.resolve(process.argv[2] || ".bundle/index.js");
const mod = await import(pathToFileURL(bundle).href);
const worker = mod.default;
const require = createRequire(process.env.PW_FROM ? path.join(process.env.PW_FROM, "x.js") : import.meta.url);
const { chromium } = require("playwright");

// The public support address is safe in documentation captures; all mail transport stays mocked.
const env = makeEnv({ PUBLIC_URL: "http://127.0.0.1:8789", SUPPORT_EMAIL: "bidfold@atomicmail.io" });
const sent = armMail(env);
// Clearly labelled fictional rows make the local Award Radar walkthrough meaningful.
// This in-memory browser fixture never touches production D1.
const demoAwardDay = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);
await env.DB.prepare("INSERT INTO awards (notice_id, cc, country, title, project, method, day, bidders, winner, winner_cc, currency, amount, url, added) VALUES ('demo-award-water', 'KE', 'Kenya', 'Demonstration water supervision award (fictional)', 'Demo water programme', 'Request for Proposals', ?, 4, 'Example Engineering (fictional)', 'KE', 'USD', 125000, 'https://example.com/demo-award', ?)").bind(demoAwardDay, new Date().toISOString()).run();
globalThis.fetch = mockFetch([
  ["https://search.worldbank.org/", () => wbPayload()],
  ["https://portal.example.gov/", () => ({ releases: [
    { ocid: "browser-ocds-1", country: "KE", tender: { title: "Browser compatible feed notice", buyer: { name: "Browser Ministry" }, tenderPeriod: { endDate: new Date(Date.now() + 10 * 864e5).toISOString() } } },
  ] })],
  ["https://generativelanguage.googleapis.com/", (u, init) => {
    const ids = [...JSON.parse(init.body).contents[0].parts[0].text.matchAll(/"id":\s*(\d+)/g)].map((m) => Number(m[1]));
    return { candidates: [{ content: { parts: [{ text: JSON.stringify(ids.map((id) => ({ id, score: 72, why: "Matches water ESIA work", next_step: "Send an EOI" }))) }] } }] };
  }],
]);

const assetRoot = path.resolve(path.dirname(bundle), "../assets");
const assetTypes = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mp4": "video/mp4", ".vtt": "text/vtt; charset=utf-8", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".pdf": "application/pdf" };
function staticAsset(url) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(url, "http://127.0.0.1:8789").pathname); } catch { return null; }
  if (!/^\/(videos|guides\/shots|files|press)\//.test(pathname)) return null;
  const file = path.resolve(assetRoot, "." + pathname);
  if (!file.startsWith(assetRoot + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return file;
}
// Match the production asset binding closely enough to exercise the Worker's MP4
// range handler. Other assets keep the harness's direct static serving.
env.ASSETS = { fetch: async (input) => {
  const request = input instanceof Request ? input : new Request(input);
  const asset = staticAsset(request.url);
  if (!asset) return new Response("not found", { status: 404 });
  const body = fs.readFileSync(asset);
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers: {
    "Content-Type": assetTypes[path.extname(asset)] || "application/octet-stream",
    "Content-Length": String(body.length),
    "Cache-Control": "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
  } });
} };
const server = http.createServer(async (req, res) => {
  const isWorkerVideo = /^\/videos\/[^/]+\.mp4$/.test(new URL(req.url, "http://127.0.0.1:8789").pathname);
  const asset = !isWorkerVideo && (req.method === "GET" || req.method === "HEAD") ? staticAsset(req.url) : null;
  if (asset) {
    const body = fs.readFileSync(asset);
    res.writeHead(200, { "Content-Type": assetTypes[path.extname(asset)] || "application/octet-stream", "Content-Length": body.length, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" });
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const headers = { ...req.headers, "cf-connecting-ip": "203.0.113.9" };
  const r = await worker.fetch(new Request("http://127.0.0.1:8789" + req.url, { method: req.method, headers, body: req.method === "GET" || req.method === "HEAD" ? undefined : body, redirect: "manual" }), env, { waitUntil: () => {} });
  const h = {};
  r.headers.forEach((v, k) => { h[k] = v; });
  res.writeHead(r.status, h);
  res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise((ok) => server.listen(8789, "127.0.0.1", ok));

const problems = [];
const shotManifest = {};
const captureTargets = {
  "1-landing": [".hero-copy", ".product-window", ".trust-strip"],
  "01b-start": [".auth-card", "#f-desk", "#f-firm", "#f-email", "#f-country", "#start-form button[type=submit]"],
  "02-desk-signals-initial": [".app-sidebar", "#feed-prefs", "#signals-tools", "#signals"],
  "02b-awards": ["#awards", "#awards table"],
  "2-desk-signals": ["#signals-tools", "#signals"],
  "03-calculators": [".app-sidebar", "#calcs .calc", "#calcs .calc .outs", "#calcs .calc .f"],
  "04-profile": ["#profile", "#p-assets", "#p-kw", "#profile button"],
  "05-ai": ["#ai", "#a-prov", "#a-key", "#ai .btn-row"],
  "06-plan": ["#plan"],
  "07-downloads": ["[data-pane=files] .card"],
  "08-sample-dmc": [".app-sidebar", "[data-pane=signals]"],
  "08b-sample-dmc-calculators": ["#calcs .calc", "#calcs .calc .outs", "#calcs .calc .f"],
  "09-sample-customs": [".app-sidebar", "[data-pane=signals]"],
  "09b-sample-customs-calculators": ["#calcs .calc", "#calcs .calc .outs", "#calcs .calc .f"],
  "3-console-desks": ["#tabs", "#pane", "#u-firm", "#u-email"],
  "10-help": ["[data-help-search]", ".video-grid", ".shot-grid", "[data-support-form]", "[data-support-subject]", "[data-support-message]", "[data-support-form] button[type=submit]"],
  "11-public-guides": ["[data-help-search]", ".video-grid", ".shot-grid", "[data-support-form]", "[data-support-subject]", "[data-support-message]", "[data-support-form] button[type=submit]"],
  "12-mobile-landing": [".hero-copy", ".product-window"],
  "13-mobile-desk": [".app-sidebar", "#signals-tools", "#signals"],
  "14-mobile-help": ["[data-help-search]", ".video-grid"],
  "15-support": ["[data-support-form]"],
};
const shot = async (name) => {
  if (!process.env.SHOTS) return;
  // Use the video's own poster for documentation captures. Chromium may paint a native
  // buffering arc over a live player; the functional checks above still exercise the MP4.
  const captureToasts = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll(".toast")];
    for (const node of nodes) node.style.visibility = "hidden";
    return nodes.length;
  });
  const capturePosters = await page.evaluate(() => {
    const replacements = [];
    for (const video of document.querySelectorAll("video")) {
      if (!video.getClientRects().length) continue;
      const image = document.createElement("img");
      image.src = video.poster;
      image.alt = "Walkthrough poster frame";
      image.style.cssText = "display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:#020617";
      video.replaceWith(image);
      replacements.push([image, video]);
    }
    window.__bidfoldCapturePosters = replacements;
    return replacements.length;
  });
  if (capturePosters) await page.evaluate(() => Promise.all(window.__bidfoldCapturePosters.map(([image]) => image.decode ? image.decode().catch(() => {}) : Promise.resolve())));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(60);
  const targets = await page.evaluate((selectors) => (selectors || []).map((selector) => {
    const node = document.querySelector(selector);
    if (!node) return { selector, missing: true };
    const r = node.getBoundingClientRect();
    return { selector, x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
  }), captureTargets[name] || []);
  const file = path.join(process.env.SHOTS, name + ".png");
  await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
  shotManifest[name] = { file: path.basename(file), width: await page.evaluate(() => document.documentElement.scrollWidth), height: await page.evaluate(() => document.documentElement.scrollHeight), targets };
  fs.writeFileSync(path.join(process.env.SHOTS, "shot-manifest.json"), JSON.stringify(shotManifest, null, 2));
  if (capturePosters) await page.evaluate(() => {
    for (const [image, video] of window.__bidfoldCapturePosters || []) image.replaceWith(video);
    delete window.__bidfoldCapturePosters;
  });
  if (captureToasts) await page.evaluate(() => { for (const node of document.querySelectorAll(".toast")) node.style.visibility = ""; });
};
// page.waitForFunction polls with new Function(), which the strict CSP (script-src 'self') refuses; poll with evaluate instead.
async function until(fn, arg, opts = {}) {
  const end = Date.now() + (opts.timeout || 5000);
  for (;;) {
    if (await page.evaluate(fn, arg).catch(() => false)) return;
    if (Date.now() > end) throw new Error("timed out waiting for " + fn.toString().slice(0, 120));
    await new Promise((r) => setTimeout(r, 100));
  }
}
const check = (cond, msg) => { if (!cond) problems.push(msg); console.log((cond ? "  ok  " : "  FAIL ") + msg); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
// Measure callout targets in the same settled state that screenshot(animations:"disabled")
// captures. The site's reduced-motion rule removes pageIn/transition movement.
await page.emulateMedia({ reducedMotion: "reduce" });
let expectFeedDenial = false;
page.on("pageerror", (e) => problems.push("page error: " + e.message));
page.on("console", (m) => {
  if (m.type() !== "error") return;
  // Chromium logs the intentional Pro -> Complete 402 as a resource error; the response itself
  // is asserted below. No other console error is excused.
  if (expectFeedDenial && m.text().includes("status of 402")) return;
  problems.push("console error: " + m.text());
});
page.on("dialog", (d) => d.accept());
if (process.env.DEBUG_NET) page.on("response", async (r) => { if (r.url().includes("/api/")) console.log("NET", r.status(), r.url(), (await r.text().catch(() => "")).slice(0, 200)); if (r.status() >= 400) console.log("HTTP", r.status(), r.url()); });
const B = "http://127.0.0.1:8789";

try {
  // landing and sign-up
  await page.goto(B + "/");
  check((await page.title()).includes("Bidfold"), "landing renders");
  await shot("1-landing");
  await page.goto(B + "/start?desk=tender_esg");
  await shot("01b-start");
  await page.fill("#f-firm", "Browser Test Engineering");
  await page.fill("#f-email", "browser@test.example");
  await page.selectOption("#f-country", "KE");
  await page.click("#start-form button[type=submit]");
  await until(() => document.getElementById("start-msg").textContent.trim().length > 0, null, { timeout: 5000 });
  const msg = await page.textContent("#start-msg");
  check(/on its way|inbox/i.test(msg) && !/\/os\//.test(msg), "sign-up confirms by email without showing the link: " + msg.trim().slice(0, 80));
  check(sent.length === 1, "welcome email sent once");

  // open the desk from the emailed link
  const mime = sent[0].mime, i = mime.indexOf("\r\n\r\n");
  const text = Buffer.from(mime.slice(i + 4).replace(/\r\n/g, ""), "base64").toString("utf8");
  const link = text.match(/https?:\/\/\S+\/os\/\S+/)[0].replace("http://127.0.0.1:8789", B);
  await page.goto(link);
  check(!page.url().includes("?k="), "key stripped from the address bar");
  await page.waitForSelector("#signals table");
  check((await page.textContent("#signals")).includes("ESIA consultant"), "real World Bank notice shown");
  check((await page.textContent("#signals")).includes("Uganda"), "free desk follows its whole region (Uganda shown after Kenya)");
  check((await page.textContent("#feed-prefs")).includes("Regions and sources"), "region picker shown");
  await shot("02-desk-signals-initial");
  await page.click("button[data-tab=awards]");
  await until(() => document.getElementById("awards").textContent.includes("Demonstration water supervision award"), null, { timeout: 5000 });
  check((await page.textContent("#awards")).includes("Example Engineering (fictional)"), "Award Radar renders the labelled local demonstration award");
  await shot("02b-awards");
  await page.click("button[data-tab=signals]");

  // add a signal
  await page.click("button:text-is(\"Add a signal\")");
  await page.fill("#s-title", "Gazette: new ESIA regulations");
  await page.click("button:text-is(\"Add signal\")");
  await until(() => document.getElementById("signals").textContent.includes("Gazette: new ESIA"));
  check(true, "manual signal added");

  // calculators
  await page.click("button[data-tab=calcs]");
  const firstOut = page.locator("#calcs .calc").first().locator(".outs b").first();
  const before = await firstOut.textContent();
  const firstIn = page.locator("#calcs .calc").first().locator("input").first();
  await firstIn.fill("123456");
  const after = await firstOut.textContent();
  check(before !== after && !/error/i.test(after), `calculator recomputes live (${before} -> ${after})`);
  check((await page.locator("#calcs .calc").count()) === 10, "ten calculators on the desk");
  await shot("03-calculators");
  await page.click("button[data-tab=profile]");
  await page.waitForSelector("#p-assets");
  await shot("04-profile");

  // AI key + scoring (provider mocked server-side; the Worker makes the call, not the browser)
  await page.click("button[data-tab=ai]");
  await shot("05-ai");
  await page.selectOption("#a-prov", "gemini");
  await page.fill("#a-key", "AIzaSyBrowserTest-1234567890abcd");
  await page.click("#ai button:text-is(\"Save\")");
  await until(() => document.getElementById("ai").textContent.includes("is saved"), null, { timeout: 5000 })
    .catch(async (e) => { console.log("AI pane:", (await page.textContent("#ai")).slice(0, 300), "| body tail:", (await page.textContent("body")).slice(-300)); throw e; });
  check(true, "AI key saved and masked");
  await page.click("button[data-tab=signals]");
  await page.click("button:text-is(\"Score unscored with my AI key\")");
  await until(() => document.getElementById("signals").textContent.includes("Matches water ESIA work"), null, { timeout: 5000 });
  check(true, "scores from the provider shown");
  await shot("2-desk-signals");
  await page.click("button[data-tab=plan]");
  const planText = await page.textContent("#plan");
  check(planText.includes("Four packages") && planText.includes("Bid Desk") && planText.includes("Complete"), "desk plan tab lists the current packages");
  check(!/\$29 once|\$39 once|\$9 once/.test(planText), "legacy one-offs are not offered as new sales");
  await shot("06-plan");
  await page.click("button[data-tab=files]");
  await shot("07-downloads");
  await page.click("button[data-tab=help]");
  await page.waitForSelector("[data-pane=help]:not(.hide) [data-help-search]");
  check((await page.locator("[data-pane=help] .video-card").count()) === 2, "in-desk Help Centre shows the desk and onboarding videos");
  await until(() => { const videos = [...document.querySelectorAll("[data-pane=help] video")]; return videos.length === 2 && videos.every((v) => v.readyState >= 2 && v.duration > 20); }, null, { timeout: 10000 });
  check(true, "in-desk walkthroughs expose real audio/video durations");
  check((await page.locator("[data-pane=help] [data-support-form]").count()) === 1, "in-desk Help Centre includes direct support");
  check((await page.textContent("[data-pane=help]")).includes("Bidfold gives"), "in-desk Help Centre keeps the guide introduction");
  await shot("10-help");
  await page.fill("[data-pane=help] [data-help-search]", "no-such-result-12345");
  await until(() => { const e = document.querySelector("[data-pane=help] [data-help-root] > .empty"); return e && !e.hidden; });
  check(true, "Help Centre search shows an honest no-results state");
  await page.fill("[data-pane=help] [data-help-search]", "");
  await until(() => { const e = document.querySelector("[data-pane=help] [data-help-root] > .empty"); return e && e.hidden; });
  await page.locator("[data-pane=help] [data-help-goto=calcs]").first().click();
  check(await page.locator("[data-pane=calcs]").isVisible() && !(await page.locator("[data-pane=help]").isVisible()), "Help Centre contextual button returns to Calculators");

  // region choice on the free desk: one region (radio), saved through the desk API
  await page.click("button[data-tab=signals]");
  await page.check('#feed-prefs input[value="EUROPE"]');
  await page.click('#feed-prefs button:text-is("Save and fetch")');
  await until(() => document.querySelector(".toast") && /Saved/.test(document.querySelector(".toast").textContent), null, { timeout: 5000 });
  check(await page.isChecked('#feed-prefs input[value="EUROPE"]') && !(await page.isChecked('#feed-prefs input[value="AFRICA"]')), "free desk switches its one region");

  // Complete-only compatible feed: real browser controls, with the portal mocked server-side.
  {
    const unitId = new URL(link).pathname.split("/")[2];
    const deskPath = new URL(link).pathname;
    const feedUrl = "https://portal.example.gov/api/releases";
    const feedCard = () => page.locator("#sources > .card").filter({ hasText: "Your own portal (OCDS or JSON)" });
    const openSources = async () => {
      await page.goto(B + deskPath);
      await page.click("button[data-tab=sources]");
      await feedCard().locator('input[placeholder^="https://"]').fill(feedUrl);
    };
    await env.DB.prepare("UPDATE units SET plan = 'pro' WHERE unit_id = ?").bind(unitId).run();
    await openSources();
    const deniedResponse = page.waitForResponse((r) => r.url().includes("/api/source_key_save") && r.request().method() === "POST");
    expectFeedDenial = true;
    await feedCard().locator('button:text-is("Save")').click();
    check((await deniedResponse).status() === 402, "Pro browser save is denied for the Complete feed");
    await until(() => document.querySelector(".toast") && document.querySelector(".toast").textContent.includes("Complete"));
    expectFeedDenial = false;
    check(env.DB.one("SELECT COUNT(*) AS n FROM unit_source_keys WHERE unit_id = ?", unitId).n === 0, "denied browser save stores no feed");

    await env.DB.prepare("UPDATE units SET plan = 'complete' WHERE unit_id = ?").bind(unitId).run();
    await openSources();
    const saveResponse = page.waitForResponse((r) => r.url().includes("/api/source_key_save") && r.request().method() === "POST");
    await feedCard().locator('button:text-is("Save")').click();
    check((await saveResponse).status() === 200, "Complete browser saves a keyless compatible feed");
    await until(() => document.getElementById("signals").textContent.includes("Browser compatible feed notice"));
    check(env.DB.one("SELECT key_sealed FROM unit_source_keys WHERE unit_id = ? AND source = 'ocds'", unitId).key_sealed === "", "keyless browser feed has no sealed key");
    check(env.DB.one("SELECT n FROM meter WHERE k = ?", `byok:${unitId}`).n === 1, "browser save records the feed meter");
    check(await feedCard().locator('button:text-is("Test")').isVisible(), "keyless saved feed exposes Test in the browser");
    await feedCard().locator('button:text-is("Test")').click();
    await until(() => document.getElementById("sources").textContent.includes("Works: 1 notices"));
    check(true, "keyless browser feed test reports the mocked notice count");
    await feedCard().locator('button:text-is("Fetch now")').click();
    await until(() => document.getElementById("sources").textContent.includes("Fetched: 0 new notices."));
    check(true, "browser fetch shows the idempotent per-source result");
    await feedCard().locator('button:text-is("Remove")').click();
    await until(() => document.querySelector("#sources > .card button") && !document.getElementById("sources").textContent.includes("Works:"));
    check(env.DB.one("SELECT COUNT(*) AS n FROM unit_source_keys WHERE unit_id = ? AND source = 'ocds'", unitId).n === 0, "browser remove deletes the saved feed");
  }

  // public tender page + the Monday email form (real browser submit)
  await page.goto(B + "/tenders/ke");
  check((await page.textContent("body")).includes("Open tenders in Kenya"), "Kenya tender page renders");
  await page.fill("#w-email", "monday@test.example");
  await page.click("#weekly button[type=submit]");
  await until(() => document.querySelector("#weekly [data-msg]").textContent.trim().length > 0, null, { timeout: 5000 });
  check(/confirm/i.test(await page.textContent("#weekly [data-msg]")), "Monday email asks for confirmation: " + (await page.textContent("#weekly [data-msg]")).trim().slice(0, 60));
  await shot("2b-tenders-ke");

  // Public Help Centre: real search, media responses and a reviewed support handoff.
  await page.goto(B + "/guides");
  check((await page.locator(".video-card").count()) === 4, "public Help Centre lists all four captioned walkthroughs");
  check((await page.textContent("#general-start")).includes("Create a free desk with your firm name"), "general Help Centre renders explanatory paragraphs");
  const deskGuide = await page.request.get(B + "/guides/tender_esg");
  check(deskGuide.status() === 200 && (await deskGuide.text()).includes("Bidfold gives"), "public desk guide keeps its introduction");
  await until(() => { const videos = [...document.querySelectorAll(".video-card video")]; return videos.length === 4 && videos.every((v) => v.readyState >= 2 && v.duration > 20); }, null, { timeout: 10000 });
  check(true, "all public walkthroughs expose real audio/video durations");
  await shot("11-public-guides");
  const leafCount = () => page.evaluate(() => { const all = Array.from(document.querySelectorAll("[data-help-root] [data-help-entry]")).filter((e) => !e.querySelector("[data-help-entry]")); return { total: all.length, shown: all.filter((e) => !e.hidden).length }; });
  const beforeSearch = await leafCount();
  await page.fill("[data-help-search]", "customs");
  await until(() => { const all = Array.from(document.querySelectorAll("[data-help-root] [data-help-entry]")).filter((e) => !e.querySelector("[data-help-entry]")); return all.some((e) => !e.hidden) && all.some((e) => e.hidden); });
  const afterSearch = await leafCount();
  check(afterSearch.shown > 0 && afterSearch.shown < beforeSearch.total, "Help Centre multi-term search filters local resources");
  await page.fill("[data-help-search]", "");
  await page.evaluate(() => { window.__supportDraft = null; document.addEventListener("bidfold:support", (e) => { e.preventDefault(); window.__supportDraft = e.detail; }, { once: true }); });
  await page.fill("[data-support-subject]", "Demonstration support request");
  await page.selectOption("[data-support-urgency]", "high");
  await page.fill("[data-support-message]", "This is a local browser fixture. The calculators tab opened and I expected the help search to remain available.");
  await page.click("[data-support-form] button[type=submit]");
  await until(() => Boolean(window.__supportDraft));
  const draft = await page.evaluate(() => window.__supportDraft);
  check(draft.url.startsWith("mailto:") && draft.url.includes("Demonstration%20support%20request"), "support form prepares a reviewed mailto handoff");
  check(!draft.url.includes("/os/") && !draft.url.includes("?k=") && !draft.url.includes("API%20key%20value"), "support handoff excludes private desk links and tokens");
  check((await page.textContent("[data-support-status]")).includes("not sent anything automatically"), "support handoff does not claim automatic delivery");
  for (const media of [
    "/guides/shots/poster-onboarding.png", "/videos/Bidfold-Onboarding-Guide.vtt", "/videos/Bidfold-Onboarding-Guide.mp4",
    "/guides/shots/poster-tender_esg.png", "/videos/Bidfold-tender_esg-Guide.vtt", "/videos/Bidfold-tender_esg-Guide.mp4",
    "/guides/shots/poster-customs_ip.png", "/videos/Bidfold-customs_ip-Guide.vtt", "/videos/Bidfold-customs_ip-Guide.mp4",
    "/guides/shots/poster-dmc_b2b.png", "/videos/Bidfold-dmc_b2b-Guide.vtt", "/videos/Bidfold-dmc_b2b-Guide.mp4",
  ]) {
    const response = await page.request.head(B + media);
    check(response.status() === 200, "Help media resolves: " + media);
  }
  const rangeResponse = await page.request.get(B + "/videos/Bidfold-Onboarding-Guide.mp4", { headers: { Range: "bytes=100-199" } });
  check(rangeResponse.status() === 206 && (await rangeResponse.body()).length === 100, "Help MP4 serves an exact 100-byte range");
  check(/^bytes 100-199\/\d+$/.test(rangeResponse.headers()["content-range"] || ""), "Help MP4 range includes Content-Range");
  const badRange = await page.request.get(B + "/videos/Bidfold-Onboarding-Guide.mp4", { headers: { Range: "bytes=999999999-" } });
  check(badRange.status() === 416, "Help MP4 rejects an unsatisfiable range");

  // a paid memo order: intake from the emailed link, in a real browser
  {
    env.WHOP_WEBHOOK_SECRET = "browser-hook-secret";
    const raw = JSON.stringify({ type: "payment.succeeded", data: { id: "pay_b", product: { metadata: { deskos_product: "memo" } }, user: { email: "memo@test.example" } } });
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = await signWhop(env.WHOP_WEBHOOK_SECRET, "wh1", ts, raw);
    const hr = await worker.fetch(new Request(B + "/hook/whop", { method: "POST", headers: { "webhook-id": "wh1", "webhook-timestamp": ts, "webhook-signature": sig }, body: raw }), env, { waitUntil() {} });
    check(hr.status === 200, "memo payment accepted");
    const om = sent.filter((s) => s.to === "memo@test.example").pop();
    const otext = om ? mimeText(om.mime) : "";
    const olink = (otext.match(/https?:\/\/\S+\/order\/ord-\S+/) || [""])[0];
    check(!!olink, "order email carries the private order link");
    await page.goto(olink);
    await page.fill("#i-firm", "Browser Test Engineering");
    await page.fill("#i-tender", "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP001");
    await page.fill("#i-firm_profile", "Twelve years of ESIA work, four similar contracts.");
    await page.click("form[data-post] button[type=submit]");
    await until(() => document.querySelector("form[data-post] [data-msg]").textContent.trim().length > 0, null, { timeout: 5000 });
    check(/received|thank/i.test(await page.textContent("form[data-post] [data-msg]")), "intake form submits: " + (await page.textContent("form[data-post] [data-msg]")).trim().slice(0, 60));
    await shot("2c-order");
  }

  // sample desk: read-only
  await page.goto(B + "/sample/dmc_b2b");
  check((await page.textContent("body")).toLowerCase().includes("fictional"), "sample is labelled fictional");
  await shot("08-sample-dmc");
  await page.click("button[data-tab=calcs]");
  check((await page.locator("#calcs .calc").count()) === 10, "sample calculators render");
  await shot("08b-sample-dmc-calculators");
  await page.goto(B + "/sample/customs_ip");
  await shot("09-sample-customs");
  await page.click("button[data-tab=calcs]");
  check((await page.locator("#calcs .calc").count()) === 10, "customs sample calculators render");
  await shot("09b-sample-customs-calculators");

  // owner console
  await page.goto(B + "/admin");
  await page.fill("#pw", env.DESKOS_OWNER_PASSWORD);
  await page.click("button[type=submit]");
  await page.waitForSelector("#tabs");
  await until(() => document.getElementById("pane") && document.getElementById("pane").textContent.includes("Daily cycle"), null, { timeout: 5000 });
  check(true, "console overview renders");
  await page.click("button[data-tab=desks]");
  await until(() => document.getElementById("pane").textContent.includes("Browser Test Engineering"), null, { timeout: 5000 });
  check(true, "console lists the new desk");
  const mailBeforeOwnerCreate = sent.length;
  await page.fill("#u-firm", "Owner Browser Create");
  await page.fill("#u-email", "owner-browser@test.example");
  await page.selectOption("#u-desk", "customs_ip");
  await page.selectOption("#u-cc", "ZA");
  await page.fill("#u-city", "Johannesburg");
  await page.fill("#u-assets", "General-use supply and delivery");
  await page.fill("#u-keywords", "supply, delivery");
  await page.uncheck("#u-send");
  await page.click("button:text-is(\"Create\")");
  await until(() => document.getElementById("pane").textContent.includes("Created. Link:"), null, { timeout: 5000 });
  const createdLink = page.locator("#pane .ok-box a[href*='/os/']").first();
  check(await createdLink.isVisible(), "owner creation keeps the private link visible after refresh");
  const createdHref = await createdLink.getAttribute("href");
  const createdId = (createdHref.match(/\/os\/([a-z]+-[a-z0-9]{10})/) || [])[1];
  check(Boolean(createdId), "owner creation returns a desk link");
  const createdRow = env.DB.one("SELECT * FROM units WHERE unit_id = ?", createdId);
  check(createdRow && createdRow.city === "Johannesburg" && createdRow.assets === "General-use supply and delivery" && createdRow.keywords === "supply, delivery", "owner creation stores the supplied profile");
  check(sent.length === mailBeforeOwnerCreate, "owner creation respects the email opt-out");
  await page.selectOption(`#u-plan-${createdId}`, "bid_desk");
  const planSaved = page.waitForResponse((response) => response.url().includes("/api/units/update") && response.request().method() === "POST");
  await page.locator(`tr:has(#u-plan-${createdId}) button:text-is("Save plan")`).click();
  check((await planSaved).status() === 200, "owner plan update succeeds");
  await until((id) => document.querySelector(`#u-plan-${id}`) && document.querySelector(`#u-plan-${id}`).value === "bid_desk" && document.getElementById("pane").textContent.includes("Owner Browser Create"), createdId, { timeout: 5000 });
  check(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", createdId).plan === "bid_desk", "owner plan selector saves the selected tier");
  await shot("3-console-desks");
  for (const t of ["leads", "orders", "mail", "posting", "setup"]) {
    await page.click(`button[data-tab=${t}]`);
    await page.waitForTimeout(300);
    check((await page.textContent("#pane")).trim().length > 20, `console ${t} tab renders`);
  }

  // Small-screen layout: navigation and tables may scroll inside their own containers, never the page.
  await page.setViewportSize({ width: 390, height: 844 });
  const noPageOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  await page.goto(B + "/");
  check(await noPageOverflow(), "mobile landing has no horizontal page overflow");
  check(await page.evaluate(() => {
    const table = document.querySelector("table.compare");
    const scroller = table && table.parentElement;
    return scroller && scroller.scrollWidth > scroller.clientWidth && getComputedStyle(scroller).overflowX === "auto";
  }), "mobile comparison table keeps its own horizontal scroll");
  await shot("12-mobile-landing");
  await page.goto(B + "/sample/tender_esg");
  await page.waitForSelector("#signals-tools button");
  check(await noPageOverflow(), "mobile desk has no horizontal page overflow");
  await shot("13-mobile-desk");
  await page.click("button[data-tab=help]");
  await page.waitForSelector("[data-pane=help]:not(.hide) [data-help-search]");
  check(await noPageOverflow(), "mobile Help Centre has no horizontal page overflow");
  await shot("14-mobile-help");
  await page.setViewportSize({ width: 1440, height: 1000 });
} catch (er) {
  problems.push("exception: " + er.message);
} finally {
  await browser.close();
  server.close();
}
if (problems.length) { console.error("\nPROBLEMS:\n" + problems.join("\n")); process.exit(1); }
console.log("\nbrowser check passed");
