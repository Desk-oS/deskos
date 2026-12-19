// Real-browser check of the *bundled* Worker (what wrangler actually uploads).
// Usage: wrangler deploy --dry-run --outdir .bundle && node tests/browser-check.mjs .bundle/index.js
// Needs Playwright (PLAYWRIGHT_BROWSERS_PATH, NODE_PATH or a local install). Exits 1 on any failure.
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { armMail, makeEnv, mimeText, mockFetch, signWhop, wbPayload } from "./helpers.mjs";

const bundle = path.resolve(process.argv[2] || ".bundle/index.js");
const mod = await import(pathToFileURL(bundle).href);
const worker = mod.default;
const require = createRequire(process.env.PW_FROM ? path.join(process.env.PW_FROM, "x.js") : import.meta.url);
const { chromium } = require("playwright");

const env = makeEnv({ PUBLIC_URL: "http://127.0.0.1:8789" });
const sent = armMail(env);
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

const server = http.createServer(async (req, res) => {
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
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + ".png"), fullPage: true }); };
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
const page = await browser.newPage();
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
if (process.env.DEBUG_NET) page.on("response", async (r) => { if (r.url().includes("/api/")) console.log("NET", r.status(), r.url(), (await r.text().catch(() => "")).slice(0, 200)); });
const B = "http://127.0.0.1:8789";

try {
  // landing and sign-up
  await page.goto(B + "/");
  check((await page.title()).includes("Bidfold"), "landing renders");
  await shot("1-landing");
  await page.goto(B + "/start?desk=tender_esg");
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

  // AI key + scoring (provider mocked server-side; the Worker makes the call, not the browser)
  await page.click("button[data-tab=ai]");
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
  await page.click("button[data-tab=calcs]");
  check((await page.locator("#calcs .calc").count()) === 10, "sample calculators render");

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
} catch (er) {
  problems.push("exception: " + er.message);
} finally {
  await browser.close();
  server.close();
}
if (problems.length) { console.error("\nPROBLEMS:\n" + problems.join("\n")); process.exit(1); }
console.log("\nbrowser check passed");
