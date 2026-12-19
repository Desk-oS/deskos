import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker, { CAPS, createUnit, dailyCycle } from "../src/index.js";
import { makeCalc } from "../src/calc.js";
import { DESKS } from "../src/catalog.js";
import { hunt, buildQuery } from "../src/hunt.js";
import { queueFirstTouches, followAttachments, firstTouch, checkReplies, decodeBody, ownWords, isStop, outreachRamp, brakeReason } from "../src/outreach.js";
import { openSecret, verifyLicence } from "../src/lib.js";
import * as mail from "../src/mail.js";
import { adminHeaders, armMail, ctx, makeEnv, mimeText, mimeAttachments, mockFetch, req, signWhop, wbPayload } from "./helpers.mjs";

const CALCS = JSON.parse(fs.readFileSync(new URL("../src/calculators.json", import.meta.url), "utf8"));
let env, fetchMock;
const realFetch = globalThis.fetch;

function defaultRoutes(extra = []) {
  return [
    ...extra,
    ["https://search.worldbank.org/", () => wbPayload()],
    ["https://cloudflare-dns.com/dns-query", () => ({ Answer: [{ type: 15, data: "10 mx.example." }] })],
  ];
}
beforeEach(() => {
  env = makeEnv();
  fetchMock = mockFetch(defaultRoutes());
  globalThis.fetch = fetchMock;
});
process.on("exit", () => { globalThis.fetch = realFetch; });

async function call(path, init = {}, c = ctx()) {
  const r = await worker.fetch(req(path, init), env, c);
  await c.done();
  return r;
}
async function adminPost(path, body) {
  return call(path, { method: "POST", headers: adminHeaders(env), body: JSON.stringify(body) });
}
async function openDesk(unit) {
  const link = (await (await adminPost("/api/units/link", { unit_id: unit.unit_id })).json()).link;
  const r = await call(new URL(link).pathname + new URL(link).search, { redirect: "manual" });
  assert.equal(r.status, 303);
  const cookie = r.headers.get("Set-Cookie").split(";")[0];
  return { cookie, link };
}
async function deskPost(unit, cookie, action, body = {}) {
  return call(`/os/${unit.unit_id}/api/${action}`, { method: "POST", headers: { Cookie: cookie, "X-Requested-With": "deskos-desk", "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

// ------------------------------------------------------------------ calculators
test("all 30 calculators compute with defaults and agree with hand-checked values", () => {
  const C = makeCalc();
  let n = 0;
  for (const desk of Object.keys(DESKS)) for (const c of CALCS[desk]) { for (const r of C.run(c, {})) assert.ok(!r.error, `${c.id} ${r.label}: ${r.error}`); n++; }
  assert.equal(n, 30);
  const by = (id) => Object.values(CALCS).flat().find((c) => c.id === id);
  assert.equal(C.run(by("C02"), {})[1].value, 2250); // 7d x 75 + 4d x 150, x2 containers
  assert.equal(C.run(by("T04"), {})[0].value, 83.6);
  assert.equal(C.run(by("T10"), {})[0].value, 100000);
  assert.equal(C.run(by("C01"), { cif: 1000, duty: 0, excise: 0, vat: 15 })[0].value, 150);
  assert.equal(C.run(by("T02"), { lead: 30 })[0].value, "Shortfall");
  assert.match(C.run(by("D02"), { charter: 100, pax: 0 })[0].error, /division by zero/);
});
test("calculator engine rejects anything that is not arithmetic", () => {
  const C = makeCalc();
  assert.throws(() => C.parse("constructor.constructor('x')()"));
  assert.throws(() => C.parse("a; b"));
  assert.throws(() => C.evaluate(C.parse("foo(1)"), {}), /unknown function/);
});

// ------------------------------------------------------------------ health, config, static
test("health needs no D1 and reports configuration", async () => {
  const before = env.DB.queries;
  const r = await call("/health");
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.equal(j.mail_armed, false);
  assert.equal(env.DB.queries, before);
  env.DESKOS_LICENSE_SECRET = "short";
  assert.equal((await call("/health")).status, 503);
  assert.equal((await call("/")).status, 503);
});
test("pages carry a strict CSP and no inline script", async () => {
  for (const p of ["/", "/start", "/guides", "/guides/tender_esg", "/terms", "/sample/customs_ip", "/admin", "/lost"]) {
    const r = await call(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get("Content-Security-Policy"), /script-src 'self'/);
    const body = await r.text();
    for (const m of body.matchAll(/<script([^>]*)>/g)) assert.ok(/src=|type="application\/json"/.test(m[1]), `${p} has an inline script`);
    assert.doesNotMatch(body, /\son[a-z]+="/, `${p} has an inline handler`);
  }
});
test("HEAD is answered like GET without a body", async () => {
  const r = await call("/", { method: "HEAD" });
  assert.equal(r.status, 200);
  assert.equal((await r.text()).length, 0);
  assert.match(r.headers.get("Content-Security-Policy"), /default-src/);
  assert.equal((await call("/health", { method: "HEAD" })).status, 200);
});
test("scheduled handler routes crons", async () => {
  const c = ctx();
  await worker.scheduled({ cron: "*/20 * * * *" }, env, c);
  await c.done();
  assert.equal(typeof worker.scheduled, "function");
});
test("served browser scripts parse", async () => {
  for (const p of ["/static/site.js", "/static/desk.js", "/static/console.js"]) {
    const src = await (await call(p)).text();
    assert.doesNotThrow(() => new Function(src), p); // syntax check only (Node test env, not the Worker)
  }
});
test("every desk has a working guide, guide PDF, sample and workbook link", async () => {
  for (const desk of Object.keys(DESKS)) {
    for (const p of [`/guides/${desk}`, `/guides/${desk}.pdf`, `/sample/${desk}`]) assert.equal((await call(p)).status, 200, p);
    const guide = await (await call(`/guides/${desk}`)).text();
    assert.match(guide, new RegExp(`/files/Bidfold-${desk}-workbook\\.xlsx`));
    assert.doesNotMatch(guide, /\$19 a month|\$69 a month|\$29 once|\$39 once|\$9 once/, "guides do not resurrect legacy prices");
    assert.ok(fs.existsSync(new URL(`../assets/files/Bidfold-${desk}-workbook.xlsx`, import.meta.url)), desk + " workbook file");
  }
  assert.equal((await call("/guides/nope")).status, 404);
});
test("guide PDF is a real multi-page PDF", async () => {
  const r = await call("/guides/tender_esg.pdf");
  const b = Buffer.from(await r.arrayBuffer()).toString("latin1");
  assert.ok(b.startsWith("%PDF-1.4"));
  assert.match(b, /\/Count [2-9]/);
  assert.match(b, /%%EOF\n$/);
});
test("no STPI leftovers or invented claims in customer-facing copy", async () => {
  const pages = await Promise.all(["/", "/guides/customs_ip", "/guides/dmc_b2b", "/guides/tender_esg", "/terms", "/sample/dmc_b2b"].map(async (p) => { const r = await call(p); assert.equal(r.status, 200, p); return r.text(); }));
  const all = pages.join("\n");
  for (const bad of [/stpi/i, /getstpi/i, /pre-?loaded/i, /pre-?mounted/i, /2 days of live/i, /wet-ink/i, /sovereign/i, /dead-sheet/i, /google sheet/i, /apps script/i]) assert.doesNotMatch(all, bad, String(bad));
  assert.match(all, /no automatic feed/i);
});

// ------------------------------------------------------------------ owner auth
test("owner API refuses without auth and accepts the admin token", async () => {
  assert.equal((await call("/api/overview")).status, 401);
  assert.equal((await call("/api/overview", { headers: { "X-Bidfold-Admin-Token": "wrong-token-wrong-token-wrong" } })).status, 401);
  const r = await call("/api/overview", { headers: adminHeaders(env) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ok, true);
});
test("owner login: wrong password counted, right password gives a session; POST needs the console header", async () => {
  const bad = await call("/admin/login", { method: "POST", body: new URLSearchParams({ password: "nope" }) });
  assert.equal(bad.status, 401);
  assert.equal(env.DB.one("SELECT n FROM meter WHERE k LIKE 'login_fail:%'").n, 1);
  const ok = await call("/admin/login", { method: "POST", body: new URLSearchParams({ password: env.DESKOS_OWNER_PASSWORD }), redirect: "manual" });
  assert.equal(ok.status, 303);
  const sc = ok.headers.get("Set-Cookie");
  assert.match(sc, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = sc.split(";")[0];
  assert.equal((await call("/api/overview", { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await call("/api/cycle", { method: "POST", headers: { Cookie: cookie } })).status, 401);
  assert.equal((await call("/api/mail/resume", { method: "POST", headers: { Cookie: cookie, "X-Requested-With": "deskos-console" } })).status, 200);
  assert.equal((await call("/api/overview", { headers: { Cookie: "dk_admin=9999999999.deadbeef" } })).status, 401);
});
test("login locks out after the daily failure cap", async () => {
  for (let i = 0; i < CAPS.login_fail_ip_day; i++) await call("/admin/login", { method: "POST", body: new URLSearchParams({ password: "x" }) });
  const r = await call("/admin/login", { method: "POST", body: new URLSearchParams({ password: env.DESKOS_OWNER_PASSWORD }) });
  assert.equal(r.status, 429);
});

// ------------------------------------------------------------------ desks and the real feed
test("before any harvest, a tender desk falls back to real World Bank notices: own region, own country first, open, no awards", async () => {
  const r = await adminPost("/api/units/create", { firm_name: "Acme Water Consult", email: "ops@acme.test", desk: "tender_esg", country_code: "KE" });
  const j = await r.json();
  assert.equal(j.ok, true);
  const sig = env.DB.rows("SELECT * FROM signals WHERE unit_id = ? ORDER BY id", j.unit_id);
  assert.deepEqual(sig.map((s) => s.ext_id), ["OP001", "OP004"]); // Kenya first, then Uganda (same region); OP002 award, OP003 closed
  assert.match(sig[0].url, /projects\.worldbank\.org\/.*OP001$/);
  assert.equal(sig[0].source, "worldbank");
  assert.equal(sig[0].contact, ""); // no personal contact details are stored; the notice link has them
  assert.equal(fetchMock.calls.filter((c) => c.url.includes("worldbank")).length, 1);
  // a second desk in the same region today reuses the cache
  await adminPost("/api/units/create", { firm_name: "Beta Eng", email: "b@beta.test", desk: "tender_esg", country_code: "UG" });
  assert.equal(fetchMock.calls.filter((c) => c.url.includes("worldbank")).length, 1);
  assert.deepEqual(env.DB.rows("SELECT ext_id FROM signals WHERE unit_id LIKE 'tender-%' AND unit_id != ? ORDER BY id", j.unit_id).map((x) => x.ext_id), ["OP004", "OP001"]);
});
test("customs and DMC desks start empty: nothing invented", async () => {
  for (const desk of ["customs_ip", "dmc_b2b"]) {
    const j = await (await adminPost("/api/units/create", { firm_name: "Firm " + desk, email: `${desk}@f.test`, desk, country_code: "BW" })).json();
    assert.equal(env.DB.rows("SELECT * FROM signals WHERE unit_id = ?", j.unit_id).length, 0);
  }
  assert.equal(env.DB.rows("SELECT * FROM leads").length, 0);
});
test("desk link: key sets a cookie and strips itself; wrong key, other desk and no cookie are refused without leaking data", async () => {
  const a = await createUnit(env, { firm_name: "Alpha", email: "alpha@a.test", desk: "customs_ip", country_code: "CO" });
  const b = await createUnit(env, { firm_name: "Bravo", email: "bravo@b.test", desk: "customs_ip", country_code: "CO" });
  const { cookie } = await openDesk(a);
  const page = await (await call(`/os/${a.unit_id}`, { headers: { Cookie: cookie } })).text();
  assert.match(page, /Alpha/);
  assert.doesNotMatch(page, /bravo@b\.test/);
  const other = await call(`/os/${b.unit_id}`, { headers: { Cookie: cookie } });
  assert.equal(other.status, 403);
  assert.doesNotMatch(await other.text(), /bravo@b\.test|Bravo/);
  assert.equal((await call(`/os/${a.unit_id}?k=00000000000000000000000000000000`, { redirect: "manual" })).status, 403);
  assert.equal((await call(`/os/${a.unit_id}`)).status, 403);
  assert.equal((await call(`/os/${a.unit_id}/api/profile`, { method: "POST", headers: { Cookie: cookie }, body: "{}" })).status, 400); // no desk header
});
test("fresh link rotates access: the old cookie stops working", async () => {
  const sent = armMail(env);
  const a = await createUnit(env, { firm_name: "Alpha", email: "alpha@a.test", desk: "dmc_b2b", country_code: "BW" });
  const { cookie } = await openDesk(a);
  const r = await deskPost(a, cookie, "relink");
  assert.equal(r.status, 200);
  assert.equal((await call(`/os/${a.unit_id}`, { headers: { Cookie: cookie } })).status, 403);
  assert.equal(sent.length, 1);
  assert.match(sent[0].mime, /Your Bidfold desk link/);
});
test("signals: add, status, delete; manual limit enforced; feed items cannot be deleted", async () => {
  const a = await createUnit(env, { firm_name: "Acme", email: "a@acme.test", desk: "tender_esg", country_code: "KE" });
  const { cookie } = await openDesk(a);
  const add = await (await deskPost(a, cookie, "signal_add", { title: "Port tariff notice", deadline: "2026-12-01", url: "javascript:alert(1)" })).json();
  assert.equal(add.ok, true);
  assert.equal(add.signal.url, ""); // only http(s) links kept
  assert.equal((await (await deskPost(a, cookie, "signal_status", { id: add.signal.id, status: "pursuing" })).json()).ok, true);
  const feedId = env.DB.one("SELECT id FROM signals WHERE unit_id = ? AND source = 'worldbank'", a.unit_id).id;
  await deskPost(a, cookie, "signal_delete", { id: feedId });
  assert.ok(env.DB.one("SELECT id FROM signals WHERE id = ?", feedId));
  await deskPost(a, cookie, "signal_delete", { id: add.signal.id });
  assert.equal(env.DB.one("SELECT id FROM signals WHERE id = ?", add.signal.id), null);
  for (let i = 0; i < 25; i++) await deskPost(a, cookie, "signal_add", { title: "s" + i });
  const over = await deskPost(a, cookie, "signal_add", { title: "one too many" });
  assert.equal(over.status, 409);
});

// ------------------------------------------------------------------ BYOK
test("AI key is stored encrypted and scoring really calls the buyer's provider with their key", async () => {
  const a = await createUnit(env, { firm_name: "Acme Water", email: "a@acme.test", desk: "tender_esg", country_code: "KE" });
  const { cookie } = await openDesk(a);
  const KEY = "AIzaSyTEST-key-1234567890abcdef";
  const saved = await (await deskPost(a, cookie, "ai_save", { provider: "gemini", key: KEY })).json();
  assert.equal(saved.ok, true);
  assert.equal(saved.unit.ai_key_hint, "AIza…cdef");
  const row = env.DB.one("SELECT ai_key_sealed FROM units WHERE unit_id = ?", a.unit_id);
  assert.ok(row.ai_key_sealed.startsWith("v1:"));
  assert.ok(!row.ai_key_sealed.includes(KEY));
  assert.equal(await openSecret(env.DESKOS_LICENSE_SECRET, row.ai_key_sealed), KEY);
  const sigId = env.DB.one("SELECT id FROM signals WHERE unit_id = ?", a.unit_id).id;
  globalThis.fetch = mockFetch(defaultRoutes([["https://generativelanguage.googleapis.com/", (url, init) => {
    assert.equal(init.headers["x-goog-api-key"], KEY);
    assert.match(JSON.parse(init.body).contents[0].parts[0].text, /ESIA consultant/);
    return { candidates: [{ content: { parts: [{ text: "```json\n[{\"id\": " + sigId + ", \"score\": 88, \"why\": \"Water ESIA matches the firm\", \"next_step\": \"Send an expression of interest\"}, {\"id\": 99999, \"score\": 5}]\n```" }] } }] };
  }]]));
  const sc = await (await deskPost(a, cookie, "score")).json();
  assert.equal(sc.ok, true);
  assert.equal(sc.scored, 1);
  const s = env.DB.one("SELECT * FROM signals WHERE id = ?", sigId);
  assert.equal(s.score, 88);
  assert.equal(s.scored_by, "gemini:gemini-flash-latest");
});
test("a rejected AI key surfaces the provider's answer and invents nothing", async () => {
  const a = await createUnit(env, { firm_name: "Acme", email: "a@acme.test", desk: "tender_esg", country_code: "KE" });
  const { cookie } = await openDesk(a);
  await deskPost(a, cookie, "ai_save", { provider: "groq", key: "gsk_bad_key_1234567890abcdefgh" });
  globalThis.fetch = mockFetch(defaultRoutes([["https://api.groq.com/", () => new Response("{\"error\":\"invalid\"}", { status: 401 })]]));
  const r = await deskPost(a, cookie, "score");
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /Groq: the key was rejected/);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM signals WHERE unit_id = ? AND score IS NOT NULL", a.unit_id).n, 0);
});
test("scoring without a key is refused", async () => {
  const a = await createUnit(env, { firm_name: "Acme", email: "a@acme.test", desk: "customs_ip", country_code: "CO" });
  const { cookie } = await openDesk(a);
  assert.equal((await deskPost(a, cookie, "score")).status, 409);
});

// ------------------------------------------------------------------ licences and Whop
test("licence keys are bound to one desk", async () => {
  const a = await createUnit(env, { firm_name: "Alpha Co", email: "a@a.test", desk: "customs_ip", country_code: "CO" });
  const b = await createUnit(env, { firm_name: "Bravo Co", email: "b@b.test", desk: "customs_ip", country_code: "CO" });
  await adminPost("/api/units/update", { unit_id: a.unit_id, plan: "pro" });
  const key = env.DB.one("SELECT licence_key FROM units WHERE unit_id = ?", a.unit_id).licence_key;
  assert.equal((await verifyLicence(env.DESKOS_LICENSE_SECRET, key, a.unit_id)).valid, true);
  const { cookie } = await openDesk(b);
  const r = await deskPost(b, cookie, "licence", { key });
  assert.equal(r.status, 403);
  assert.match((await r.json()).error, /different desk/);
});
test("Whop webhook fails closed without a secret and with a bad signature", async () => {
  assert.equal((await call("/hook/whop", { method: "POST", body: "{}" })).status, 503);
  env.WHOP_WEBHOOK_SECRET = "whop-secret-123";
  const r = await call("/hook/whop", { method: "POST", headers: { "webhook-id": "m1", "webhook-timestamp": String(Math.floor(Date.now() / 1000)), "webhook-signature": "v1,AAAA" }, body: "{}" });
  assert.equal(r.status, 401);
});
async function whop(body, id) {
  const raw = JSON.stringify(body), ts = String(Math.floor(Date.now() / 1000));
  return call("/hook/whop", { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": await signWhop(env.WHOP_WEBHOOK_SECRET, id, ts, raw) }, body: raw });
}
test("Whop: payment upgrades the matching desk once, replays are ignored, refunds downgrade, other events do nothing", async () => {
  env.WHOP_WEBHOOK_SECRET = "whop-secret-123";
  env.WHOP_PLAN_PRO = "plan_pro";
  const sent = armMail(env);
  const a = await createUnit(env, { firm_name: "Acme", email: "buyer@acme.test", desk: "tender_esg", country_code: "KE" });
  assert.equal((await (await whop({ type: "membership.went_valid", data: { plan_id: "plan_other", user: { email: "buyer@acme.test" } } }, "e0")).json()).ignored, "plan");
  assert.equal((await (await whop({ type: "app.installed", data: {} }, "e1")).json()).ignored, "app.installed");
  const j = await (await whop({ type: "payment.succeeded", data: { plan_id: "plan_pro", user: { email: "buyer@acme.test" } } }, "e2")).json();
  assert.equal(j.plan, "pro");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", a.unit_id).plan, "pro");
  assert.equal((await (await whop({ type: "payment.succeeded", data: { plan_id: "plan_pro", user: { email: "buyer@acme.test" } } }, "e2")).json()).replay, true);
  const dup = await (await whop({ type: "membership.went_valid", data: { plan_id: "plan_pro", user: { email: "buyer@acme.test" } } }, "e3")).json();
  assert.equal(dup.already, true);
  assert.equal(sent.filter((s) => /Pro is active/.test(s.mime)).length, 1);
  await whop({ type: "membership.went_invalid", data: { plan_id: "plan_pro", user: { email: "buyer@acme.test" } } }, "e4");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", a.unit_id).plan, "free");
});
test("Whop: a buyer without a desk is held as pending and becomes Pro when they sign up", async () => {
  env.WHOP_WEBHOOK_SECRET = "whop-secret-123";
  const sent = armMail(env);
  const j = await (await whop({ type: "payment.succeeded", data: { user: { email: "new@buyer.test" } } }, "p1")).json();
  assert.equal(j.pending, true);
  assert.match(sent[0].mime, /one step left/);
  const r = await call("/start", { method: "POST", headers: { "X-Requested-With": "deskos-site", "Content-Type": "application/json" }, body: JSON.stringify({ firm_name: "New Buyer Ltd", email: "new@buyer.test", desk: "dmc_b2b", country_code: "BW" }) });
  assert.equal((await r.json()).ok, true);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE email = 'new@buyer.test'").plan, "pro");
});

// ------------------------------------------------------------------ sign-up
test("sign-up emails the link (never shows it), needs the site header, and is capped per network", async () => {
  const body = (email) => JSON.stringify({ firm_name: "Firm", email, desk: "customs_ip", country_code: "CO" });
  const h = { "X-Requested-With": "deskos-site", "Content-Type": "application/json" };
  assert.equal((await call("/start", { method: "POST", body: body("x@x.test") })).status, 400);
  assert.equal((await call("/start", { method: "POST", headers: h, body: body("x@x.test") })).status, 503); // no mail lane
  const sent = armMail(env);
  const r = await call("/start", { method: "POST", headers: h, body: body("first@firm.test") });
  const j = await r.json();
  assert.equal(j.ok, true);
  assert.doesNotMatch(JSON.stringify(j), /\/os\//);
  assert.match(mimeText(sent[0].mime), /\/os\/customs-[a-z0-9]{10}\?k=[0-9a-f]{32}/);
  const again = await (await call("/start", { method: "POST", headers: h, body: body("first@firm.test") })).json();
  assert.match(again.message, /already have this desk/);
  for (let i = 0; i < CAPS.signups_ip_day; i++) await call("/start", { method: "POST", headers: h, body: body(`n${i}@firm.test`) });
  assert.equal((await call("/start", { method: "POST", headers: h, body: body("late@firm.test") })).status, 429);
});
test("honeypot sign-ups create nothing", async () => {
  armMail(env);
  await call("/start", { method: "POST", headers: { "X-Requested-With": "deskos-site" }, body: JSON.stringify({ firm_name: "Bot", email: "bot@bot.test", desk: "customs_ip", country_code: "CO", website: "http://spam" }) });
  assert.equal(env.DB.rows("SELECT * FROM units").length, 0);
});

// ------------------------------------------------------------------ leads and outreach
const overpass = { elements: [
  { type: "node", id: 1, tags: { name: "Galaxy Travel", email: "sales@galaxy.test", office: "travel_agent", "addr:city": "Gaborone" } },
  { type: "way", id: 2, tags: { name: "No Mail Safaris", website: "https://nomail.test", shop: "travel_agency" } },
  { type: "node", id: 3, tags: { office: "travel_agent" } },
  { type: "node", id: 4, tags: { name: "Bad Mail", email: "not-an-email", office: "travel_agent" } },
] };
test("OpenStreetMap hunt stores only listed facts and falls back across mirrors", async () => {
  const f = mockFetch([["https://overpass-api.de/", () => new Response("busy", { status: 504 })], ["https://maps.mail.ru/", () => overpass]]);
  const r = await hunt(env, "dmc_b2b", "BW", { fetch: f });
  assert.equal(r.ok, true);
  assert.match(r.endpoint, /mail\.ru/);
  assert.equal(r.found, 3);
  assert.equal(r.with_email, 1);
  const leads = env.DB.rows("SELECT lead_id, email, status FROM leads ORDER BY lead_id");
  assert.deepEqual(leads.map((l) => [l.lead_id, l.email, l.status]), [["osm:node/1", "sales@galaxy.test", "new"], ["osm:node/4", "", "no_email"], ["osm:way/2", "", "no_email"]]);
  const again = await hunt(env, "dmc_b2b", "BW", { fetch: f });
  assert.equal(again.added, 0);
  assert.match(buildQuery("tender_esg", "KE"), /ISO3166-1"="KE"/);
});
test("first touches need a lane and a postal address, carry NO links (reply stop + postal), and never repeat", async () => {
  await hunt(env, "dmc_b2b", "BW", { fetch: mockFetch([["https://overpass-api.de/", () => overpass]]) });
  env.AUTO_OUTREACH = "on";
  assert.match((await queueFirstTouches(env)).reason, /no mail lane/);
  const sent = armMail(env);
  assert.match((await queueFirstTouches(env)).reason, /POSTAL_ADDRESS/);
  env.POSTAL_ADDRESS = "PO Box 1, Harare, Zimbabwe";
  const q = await queueFirstTouches(env);
  assert.equal(q.queued, 1);
  const ob = env.DB.one("SELECT * FROM outbox WHERE kind = 'first'");
  assert.match(ob.body, /came across Galaxy Travel on OpenStreetMap/);
  assert.doesNotMatch(ob.body, /World Bank/); // the safari desk has no feed: none is claimed
  assert.doesNotMatch(ob.body, /https?:\/\/|www\.|\.xlsx|\/free\/|unsubscribe\?/); // v2: no links at all in T1
  assert.match(ob.body, /reply to this email and I will send you the link/);
  assert.match(ob.body, /cheat sheet on safari quote margins/);
  assert.match(ob.body, /Reply "stop"/);
  assert.match(ob.body, /PO Box 1, Harare/);
  assert.doesNotMatch(ob.body, /pre-?loaded|live intelligence|guarantee/i);
  await mail.processOutbox(env, { isBlocked: async () => false, unsubscribeUrl: async () => "https://deskos.test/unsubscribe?x" });
  assert.match(sent[0].mime, /List-Unsubscribe: .*https:\/\/deskos\.test\/unsubscribe/);
  env.DB.db.exec("UPDATE leads SET status = 'new'");
  assert.equal((await queueFirstTouches(env)).queued, 0);
});
test("a press row (our own blog's post-by-email) goes out as HTML, untouched, with no unsubscribe header", async () => {
  const sent = armMail(env);
  env.DB.db.exec("INSERT INTO outbox (to_email, subject, body, kind, ref, created_at) VALUES ('me.secret@blogger.com', 'Open tenders in Kenya', '<p>Hello <a href=\"https://x/a\">x</a></p>', 'press', 'daily-x', '2026-11-04T00:00:00Z')");
  await mail.processOutbox(env, { isBlocked: async () => true, unsubscribeUrl: async () => "https://deskos.test/unsubscribe?x" });
  assert.equal(sent.length, 1);
  assert.match(sent[0].mime, /Content-Type: text\/html; charset="UTF-8"/);
  assert.doesNotMatch(sent[0].mime, /List-Unsubscribe/);
  const b64 = sent[0].mime.split("\r\n\r\n")[1].replace(/\s/g, "");
  assert.equal(Buffer.from(b64, "base64").toString("utf8"), '<p>Hello <a href="https://x/a">x</a></p>');
  assert.equal(env.DB.one("SELECT status FROM outbox WHERE kind = 'press'").status, "sent");
});
test("first touch respects DNC and the daily cap", async () => {
  await hunt(env, "dmc_b2b", "BW", { fetch: mockFetch([["https://overpass-api.de/", () => overpass]]) });
  armMail(env);
  env.AUTO_OUTREACH = "on"; env.POSTAL_ADDRESS = "PO Box 1, Harare, Zimbabwe";
  env.DB.db.exec("INSERT INTO dnc (entry, reason, created_at) VALUES ('galaxy.test', 'x', 'x')");
  const q = await queueFirstTouches(env);
  assert.equal(q.queued, 0);
  assert.equal(q.skipped[0].why, "dnc");
  env.COLD_DAILY = "0";
  assert.match((await queueFirstTouches(env)).reason, /cap/);
});
test("tender first touch names a real open notice in the firm's own country; customs claims no feed", () => {
  const lead = { name: "Eng Co", desk: "tender_esg", country_code: "KE", city: "Nairobi", category: "engineer" };
  const notices = [
    { ext_id: "A", title: "Later notice", org: "Org", cc: "KE", deadline: "2099-12-31", url: "https://x/a" },
    { ext_id: "B", title: "Rural water supervision", org: "Ministry of Water", cc: "KE", deadline: "2099-01-15", url: "https://x/b" },
    { ext_id: "C", title: "Ugandan notice", org: "Org", cc: "UG", deadline: "2099-01-01", url: "https://x/c" },
    { ext_id: "D", title: "Closed notice", org: "Org", cc: "KE", deadline: "2000-01-01", url: "https://x/d" },
  ];
  const t = firstTouch(env, lead, notices);
  assert.match(t.subject, /Eng Co: 2 open tenders in Kenya today/);
  assert.match(t.body, /there are 2 open public tenders for Kenya across the sources Bidfold reads\. The next one to close \(World Bank\):/);
  assert.match(t.body, /"Rural water supervision" \(Ministry of Water\), deadline 2099-01-15\n/); // soonest open deadline, own country only
  assert.doesNotMatch(t.body, /https?:\/\//); // v2: the notice is named, not linked
  assert.doesNotMatch(t.body, /Ugandan notice|Closed notice/);
  const quiet = firstTouch(env, lead, []);
  assert.doesNotMatch(quiet.body, /there (is|are) \d+ open/); // no count is claimed without data
  assert.match(quiet.body, /bid \/ no-bid scorecard \(an Excel sheet\)/);
  assert.doesNotMatch(quiet.body, /https?:\/\//);
  const c = firstTouch(env, { name: "Freight Co", desk: "customs_ip", country_code: "CO", city: "", category: "logistics" });
  assert.doesNotMatch(c.body, /World Bank/);
  assert.match(c.body, /landed-cost sums, which I can send/);
  assert.doesNotMatch(c.body, /https?:\/\//);
});
const iso = () => new Date().toISOString();
test("v2 sequence: T2 on day 7 with the links, T3 on day 14, same box, threaded; then never again", async () => {
  await hunt(env, "dmc_b2b", "BW", { fetch: mockFetch([["https://overpass-api.de/", () => overpass]]) });
  const sent = armMail(env);
  env.MAILBOXES = '[{"id":"gm1","cold":30,"transactional":40,"hourly":60},{"id":"gm2","cold":30,"transactional":40,"hourly":60}]';
  env.MAILBOX_GM2_USER = "two@gmail.test"; env.MAILBOX_GM2_PASS = "efghefghefghefgh";
  env.AUTO_OUTREACH = "on"; env.POSTAL_ADDRESS = "PO Box 1, Harare, Zimbabwe";
  assert.equal((await queueFirstTouches(env)).queued, 1);
  env.DB.db.exec("UPDATE outbox SET lane = 'gm2' WHERE kind = 'first'"); // pretend box 2 took it
  env.DB.db.exec("UPDATE outbox SET status = 'sent', message_id = '<t1@gmail.test>', sent_at = '" + new Date(Date.now() - 3 * 864e5).toISOString() + "' WHERE kind = 'first'");
  let q = await queueFirstTouches(env);
  assert.equal(q.follows, 0); // day 3: nothing
  env.DB.db.exec("UPDATE outbox SET sent_at = '" + new Date(Date.now() - 8 * 864e5).toISOString() + "' WHERE kind = 'first'");
  q = await queueFirstTouches(env);
  assert.equal(q.follows, 1);
  await mail.processOutbox(env, { isBlocked: async () => false, unsubscribeUrl: async () => "https://deskos.test/unsubscribe?x", attachmentsFor: (row) => followAttachments(env, row) });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].from, "two@gmail.test"); // same box as T1
  assert.match(sent[0].mime, /Content-Type: multipart\/mixed/);
  const att = mimeAttachments(sent[0].mime);
  assert.equal(att.length, 1);
  assert.equal(att[0].filename, "Bidfold-safari-margin.pdf");
  assert.equal(att[0].bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.match(mimeText(sent[0].mime), /attached is the safari quote margin cheat sheet/);
  assert.match(sent[0].mime, /In-Reply-To: <t1@gmail\.test>/);
  assert.match(sent[0].mime, /Subject: Re: /);
  const t2 = mimeText(sent[0].mime);
  assert.match(t2, /https:\/\/deskos\.test\/start\?desk=dmc_b2b&country=BW/);
  assert.match(t2, /\/free\/safari-margin/);
  assert.match(t2, /Reply "stop"/);
  assert.equal(env.DB.one("SELECT status FROM leads WHERE email = 'sales@galaxy.test'").status, "followed");
  assert.equal((await queueFirstTouches(env)).nudges, 0); // T3 waits 7 more days
  env.DB.db.exec("UPDATE outbox SET sent_at = '" + new Date(Date.now() - 8 * 864e5).toISOString() + "' WHERE kind = 'follow'");
  assert.equal((await queueFirstTouches(env)).nudges, 1);
  await mail.processOutbox(env, { isBlocked: async () => false });
  assert.equal(sent[1].from, "two@gmail.test");
  assert.match(mimeText(sent[1].mime), /I will not write again/);
  assert.equal(env.DB.one("SELECT status FROM leads WHERE email = 'sales@galaxy.test'").status, "done");
  env.DB.db.exec("UPDATE outbox SET sent_at = '2020-01-01T00:00:00Z'");
  const last = await queueFirstTouches(env);
  assert.equal(last.follows + last.nudges + last.queued, 0); // three emails, ever
});
test("v2 ramp 10/25/50 from 5 Nov 2026 caps the day; brake on bounces and stops", async () => {
  assert.equal(outreachRamp(Date.parse("2026-11-04T23:00:00Z")), 0);
  assert.equal(outreachRamp(Date.parse("2026-11-05T00:00:00Z")), 10);
  assert.equal(outreachRamp(Date.parse("2026-11-12T00:00:00Z")), 25);
  assert.equal(outreachRamp(Date.parse("2026-11-19T00:00:00Z")), 50);
  assert.equal(brakeReason(19, 9, 9), "");
  assert.equal(brakeReason(40, 2, 1), "");
  assert.equal(brakeReason(40, 20, 0), ""); // owner 2026-11-04: a wrong address is not a failure
  assert.match(brakeReason(40, 0, 2), /stop/);
  armMail(env);
  env.AUTO_OUTREACH = "on"; env.POSTAL_ADDRESS = "PO Box 1, Harare, Zimbabwe";
  env.OUTREACH_START = "2099-01-01";
  assert.match((await queueFirstTouches(env)).reason, /cap/); // before the start: nothing
  env.OUTREACH_START = "2020-01-01";
  const old = new Date(Date.now() - 2 * 864e5).toISOString(); // sent earlier this week: not today's ramp
  for (let i = 0; i < 20; i++) env.DB.db.exec(`INSERT INTO outbox (to_email, subject, body, kind, status, created_at, sent_at) VALUES ('p${i}@x.test', 's', 'b', 'first', 'sent', '${old}', '${old}')`);
  for (let i = 0; i < 20; i++) env.DB.db.exec(`INSERT INTO mail_suppress (email, reason, at) VALUES ('p${i}@x.test', 'bounced', '${iso()}')`);
  assert.equal((await queueFirstTouches(env)).brake || "", "", "owner 2026-11-04: wrong addresses never brake");
  for (let i = 0; i < 2; i++) env.DB.db.exec(`INSERT INTO dnc (entry, reason, created_at) VALUES ('s${i}@x.test', 'reply_stop', '${iso()}')`);
  assert.match((await queueFirstTouches(env)).brake || "", /stop/, "human stops still brake");
});
test("v2 replies: stop is honoured, a real reply gets the links in-thread, out-of-office is ignored, bounces suppress", async () => {
  armMail(env);
  env.AUTO_OUTREACH = "on"; env.POSTAL_ADDRESS = "PO Box 1, Harare, Zimbabwe";
  const now = iso();
  const lead = (id, email) => {
    env.DB.db.exec(`INSERT INTO leads (lead_id, name, email, desk, country_code, source, status, created_at, updated_at) VALUES ('${id}', 'Firm ${id}', '${email}', 'customs_ip', 'KE', 'osm', 'contacted', '${now}', '${now}')`);
    env.DB.db.exec(`INSERT INTO outbox (to_email, subject, body, kind, ref, status, lane, message_id, created_at, sent_at) VALUES ('${email}', 'Firm ${id}: hello', 'b', 'first', '${id}', 'sent', 'gm1', '<${id}@gmail.test>', '${now}', '${now}')`);
  };
  lead("a", "yes@a.test"); lead("b", "stop@b.test"); lead("c", "ooo@c.test"); lead("d", "gone@d.test"); lead("e", "quiet@e.test");
  const inbox = {
    "yes@a.test": "Content-Type: multipart/alternative; boundary=\"XyZ123456\"\r\n\r\n--XyZ123456\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
      + Buffer.from("Sounds useful, please send it.\r\n\r\nOn Tue, 4 Nov 2026 at 10:00, DeskOS <box@gmail.test> wrote:\r\n> Not interested? Reply \"stop\"").toString("base64") + "\r\n--XyZ123456--",
    "stop@b.test": "Stop please.\r\n\r\n> Hello",
    "ooo@c.test": "I am out of the office until Monday with limited access to email.\r\n> Not interested? Reply \"stop\" and I will not write again.",
    "mailer-daemon": "Delivery to the following recipient failed permanently:\r\n\r\n     gone@d.test\r\n",
  };
  const keys = Object.keys(inbox);
  const fake = {
    examine: async () => ({}), logout: async () => {},
    uidSearch: async (c) => { const m = c.match(/FROM "([^"]+)"/); const i = keys.indexOf(m && m[1]); return i >= 0 ? [i + 1] : []; },
    fetchText: async (uids) => uids.map((u) => ({ uid: u, text: inbox[keys[u - 1]] })),
  };
  const r = await checkReplies(env, { open: async () => fake });
  assert.deepEqual([r.replies, r.linked, r.stops, r.bounced, r.errors.length], [1, 1, 1, 1, 0]);
  const st = Object.fromEntries(env.DB.rows("SELECT lead_id, status FROM leads").map((x) => [x.lead_id, x.status]));
  assert.deepEqual([st.a, st.b, st.c, st.d, st.e], ["replied", "dnc", "contacted", "bounced", "contacted"]);
  assert.ok(env.DB.one("SELECT 1 AS x FROM dnc WHERE entry = 'stop@b.test'"));
  const link = env.DB.one("SELECT * FROM outbox WHERE kind = 'link'");
  assert.equal(link.to_email, "yes@a.test");
  assert.equal(link.subject, "Re: Firm a: hello");
  assert.match(link.body, /\/free\/landed-cost/);
  const sent = armMail(env);
  await mail.processOutbox(env, { isBlocked: async () => false });
  assert.equal(sent.length, 1);
  assert.match(sent[0].mime, /In-Reply-To: <a@gmail\.test>/);
  assert.doesNotMatch(sent[0].mime, /List-Unsubscribe/); // an answer, not cold mail
});
test("v2 cron slots: :20 queues (max 3), :40 sends, :00 reads replies then sends", async () => {
  for (let i = 0; i < 5; i++) env.DB.db.exec(`INSERT INTO leads (lead_id, name, email, desk, country_code, source, status, created_at, updated_at) VALUES ('s${i}', 'Firm ${i}', 'a@f${i}.test', 'customs_ip', 'KE', 'osm', 'new', '${iso()}', '${iso()}')`);
  const sent = armMail(env);
  env.AUTO_OUTREACH = "on"; env.POSTAL_ADDRESS = "PO Box 1, Harare, Zimbabwe";
  const run = async (min) => { const c = ctx(); await worker.scheduled({ cron: "*/20 * * * *", scheduledTime: Date.parse(`2026-11-20T10:${min}:00Z`) }, env, c); await c.done(); };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ Answer: [{ type: 15 }] }), { headers: { "content-type": "application/json" } });
  try {
    await run("20");
    assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM outbox WHERE kind = 'first'").n, 3);
    assert.equal(sent.length, 0); // the queue slot sends nothing
    await run("40");
    assert.equal(sent.length, 3);
    env.DB.db.exec("UPDATE outbox SET lane = NULL"); // no rows to check: the :00 slot still drains the outbox
    await run("00");
  } finally { globalThis.fetch = realFetch; }
});
test("v2 reply parsing: own words only, never the quoted footer", () => {
  assert.equal(ownWords("Yes please\n\nOn Tue, 4 Nov 2026, DeskOS <a@b.c> wrote:\n> Reply \"stop\""), "Yes please");
  assert.equal(isStop(ownWords("Great, send it\n> Not interested? Reply \"stop\" and I will not write again.")), false);
  assert.equal(isStop("No thanks"), true);
  assert.equal(isStop("Please remove me from your list"), true);
  assert.equal(isStop("Sure, why not"), false);
  assert.equal(decodeBody("Hello=20there=\r\nfriend"), "Hello therefriend");
  assert.match(decodeBody("Content-Type: multipart/alternative; boundary=\"abcdef12\"\r\n\r\n--abcdef12\r\nContent-Type: text/html\r\n\r\n<div>Yes <b>please</b></div><blockquote>stop</blockquote>\r\n--abcdef12--"), /^Yes please/);
});
test("unsubscribe link adds to DNC and suppression; a forged link does nothing", async () => {
  const { unsubscribeUrl } = await import("../src/outreach.js");
  const u = new URL(await unsubscribeUrl(env, "Someone@Firm.test"));
  assert.equal((await call(u.pathname + u.search)).status, 200);
  assert.ok(env.DB.one("SELECT * FROM dnc WHERE entry = 'someone@firm.test'"));
  assert.ok(env.DB.one("SELECT * FROM mail_suppress WHERE email = 'someone@firm.test'"));
  assert.equal((await call("/unsubscribe?e=other@firm.test&t=00000000000000000000000000000000")).status, 400);
  assert.equal(env.DB.one("SELECT * FROM dnc WHERE entry = 'other@firm.test'"), null);
});

// ------------------------------------------------------------------ daily cycle and quota
test("daily cycle: one feed request per region, Pro scoring on the buyer's key, expiry, and continuous lead replenishment", async () => {
  const a = await createUnit(env, { firm_name: "Alpha Co", email: "a@a.test", desk: "tender_esg", country_code: "KE" });
  await createUnit(env, { firm_name: "Bravo Co", email: "b@b.test", desk: "tender_esg", country_code: "CO" });
  env.DB.db.exec("DELETE FROM feed_cache");
  env.DB.db.exec(`UPDATE units SET plan = 'pro', licence_expires = '${new Date(Date.now() - 1000).toISOString()}' WHERE email = 'b@b.test'`);
  env.DB.db.exec(`INSERT INTO webhooks (webhook_id, unit_id, event, processed_at) VALUES ('msg-old-retention', '', 'payment.succeeded', '2020-01-01T00:00:00.000Z');
    INSERT INTO settings (k, v, updated_at) VALUES ('webhook_payment:pay-old-retention', '{"status":"done"}', '2020-01-01T00:00:00.000Z');
    INSERT INTO settings (k, v, updated_at) VALUES ('webhook_claim:msg-abandoned-claim', '{"token":"abandoned"}', '2020-01-01T00:00:00.000Z');`);
  const f = mockFetch(defaultRoutes([["https://overpass-api.de/", () => overpass]]));
  const out = await dailyCycle(env, { fetch: f });
  assert.equal(f.calls.filter((c) => c.url.includes("worldbank")).length, 2); // AFRICA + LATAM
  // the queue is empty, so the cycle tops it up: tender-desk hunts in rotation (never the other desks), capped by the cycle
  const hunts = f.calls.filter((c) => c.url.includes("overpass"));
  assert.ok(hunts.length >= 1 && hunts.length <= 8, hunts.length + " hunts");
  assert.equal(env.DB.one("SELECT v FROM settings WHERE k = 'hunt_cursor'").v, String(hunts.length));
  assert.equal(out.expired, 1);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE email = 'b@b.test'").plan, "free");
  assert.ok(f.calls.length < 50, "stays inside the 50-subrequest limit");
  assert.equal(out.outreach.reason, "AUTO_OUTREACH is off");
  assert.ok(env.DB.one("SELECT v FROM settings WHERE k = 'last_cycle'"));
  assert.deepEqual(Object.keys(out.pruned).sort(), ["audit", "feed_cache", "meter", "outbox", "outbox_bodies", "webhook_claims"]);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM webhooks WHERE webhook_id = 'msg-old-retention'").n, 1, "daily cleanup retains replay IDs");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM settings WHERE k = 'webhook_payment:pay-old-retention'").n, 1, "daily cleanup retains completed payment idempotency markers");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM settings WHERE k = 'webhook_claim:msg-abandoned-claim'").n, 0, "only abandoned incomplete claims are pruned");
  assert.equal(out.feed.mode, "worldbank_fallback");
  assert.equal(env.DB.rows("SELECT * FROM signals WHERE unit_id = ?", a.unit_id).length, 2); // Kenya + Uganda, both Africa
});
test("signal limit prunes feed items, never manual ones", async () => {
  const a = await createUnit(env, { firm_name: "Alpha Co", email: "a@a.test", desk: "tender_esg", country_code: "KE" });
  const ins = env.DB.db.prepare("INSERT INTO signals (unit_id, source, ext_id, title, created_at) VALUES (?, ?, ?, 't', 'x')");
  for (let i = 0; i < 40; i++) ins.run(a.unit_id, "worldbank", "X" + i);
  for (let i = 0; i < 5; i++) ins.run(a.unit_id, "manual", "M" + i);
  await dailyCycle(env, { fetch: mockFetch(defaultRoutes([["https://overpass-api.de/", () => ({ elements: [] })]])) });
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM signals WHERE unit_id = ?", a.unit_id).n, 25);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM signals WHERE unit_id = ? AND source = 'manual'", a.unit_id).n, 5);
});
test("manual hunts are capped per day", async () => {
  globalThis.fetch = mockFetch([["https://overpass-api.de/", () => ({ elements: [] })]]);
  for (let i = 0; i < CAPS.hunts_manual_day; i++) assert.equal((await adminPost("/api/leads/hunt", { desk: "dmc_b2b", country_code: "BW" })).status, 200);
  assert.equal((await adminPost("/api/leads/hunt", { desk: "dmc_b2b", country_code: "BW" })).status, 429);
});

// ------------------------------------------------------------------ sample, export, CSV
test("sample desk is labelled fictional and shows only public notices", async () => {
  await createUnit(env, { firm_name: "Real Client Ltd", email: "secret@client.test", desk: "tender_esg", country_code: "KE" });
  const body = await (await call("/sample/tender_esg")).text();
  assert.match(body, /fictional/);
  assert.match(body, /ESIA consultant/);
  assert.doesNotMatch(body, /Real Client|secret@client/);
});
test("CSV export is Pro-only and neutralises spreadsheet formulas", async () => {
  const a = await createUnit(env, { firm_name: "Alpha Co", email: "a@a.test", desk: "customs_ip", country_code: "CO" });
  const { cookie } = await openDesk(a);
  await deskPost(a, cookie, "signal_add", { title: "=HYPERLINK(\"http://evil\")" });
  assert.equal((await call(`/os/${a.unit_id}/export.csv`, { headers: { Cookie: cookie } })).status, 402);
  await adminPost("/api/units/update", { unit_id: a.unit_id, plan: "pro" });
  const csv = await (await call(`/os/${a.unit_id}/export.csv`, { headers: { Cookie: cookie } })).text();
  assert.match(csv, /"'=HYPERLINK/);
});
test("backup export keeps AI keys sealed", async () => {
  const a = await createUnit(env, { firm_name: "Alpha Co", email: "a@a.test", desk: "customs_ip", country_code: "CO" });
  const { cookie } = await openDesk(a);
  await deskPost(a, cookie, "ai_save", { provider: "groq", key: "gsk_secret_key_1234567890abcdef" });
  const body = await (await call("/api/export", { headers: adminHeaders(env) })).text();
  assert.doesNotMatch(body, /gsk_secret_key/);
  assert.match(body, /"ai_key_sealed":"v1:/);
});
test("press images: parts are joined and served as an immutable PNG; unknown ids 404", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 250, 251, 252]);
  const b64 = png.toString("base64");
  env.DB.db.exec(`INSERT INTO media (id, part, mime, data, created_at) VALUES ('daily-x-square-ab12', 0, 'image/png', '${b64.slice(0, 8)}', 'x'), ('daily-x-square-ab12', 1, 'image/png', '${b64.slice(8)}', 'x')`);
  const r = await call("/m/daily-x-square-ab12.png");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Content-Type"), "image/png");
  assert.match(r.headers.get("Cache-Control"), /immutable/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
  assert.equal((await call("/m/nope-nope.png")).status, 404);
  assert.equal((await call("/m/../x.png")).status, 404);
});
test("tumblr callback keeps the one-time verifier for the owner's setup and rejects junk", async () => {
  const r = await call("/tumblr/callback?oauth_token=abcDEF123456&oauth_verifier=Ver1fier99");
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Tumblr is connected/);
  assert.deepEqual(JSON.parse(env.DB.one("SELECT v FROM settings WHERE k = 'tumblr_oauth_return'").v).verifier, "Ver1fier99");
  assert.equal((await call("/tumblr/callback?oauth_token=<x>&oauth_verifier=1")).status, 400);
});
test("T2 for a tender firm: the PDF lists that country's real open notices, soonest first, with sources", async () => {
  const e = makeEnv();
  const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  const later = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
  e.DB.db.exec(`INSERT INTO leads (lead_id, desk, country_code, name, email, source, status, created_at, updated_at) VALUES ('L9', 'tender_esg', 'KE', 'Acacia Engineers', 'info@acacia.test', 'osm', 'followed', '${iso()}', '${iso()}')`);
  const cols = e.DB.db.prepare("PRAGMA table_info(notices)").all().map((c) => c.name);
  const ins = (id, title, deadline) => { const row = { id, uid: id, ext_id: id, cc: "KE", title, org: "Kenya Rural Roads Authority", deadline, source: "worldbank", added: iso(), url: "https://x.test/" + id }; const k = cols.filter((c) => c in row); e.DB.db.prepare(`INSERT INTO notices (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).run(...k.map((c) => row[c])); };
  ins("n2", "Design review of feeder roads", later); ins("n1", "Environmental and social impact assessment, rural roads", day);
  const [a] = await followAttachments(e, { kind: "follow", ref: "L9" });
  assert.match(a.filename, /^Bidfold-Kenya-open-tenders-\d{4}-\d{2}-\d{2}\.pdf$/);
  const txt = Buffer.from(a.content).toString("latin1");
  assert.ok(txt.indexOf("Environmental and social impact") < txt.indexOf("Design review of feeder roads"), "soonest deadline first");
  assert.match(txt, /Tender readiness checklist/);
  assert.deepEqual(await followAttachments(e, { kind: "first", ref: "L9" }), [], "only T2 carries the attachment");
});
