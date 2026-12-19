// The 2026-12-02 product work: four cohesive packages, the public /free hub and the 30 calculators, customer-owned
// source keys (BYOK), continuous lead replenishment and the warm-replies inbox.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker, { createUnit } from "../src/index.js";
import { ALL_IN_ONE, DESKS, PLANS, PRODUCTS, SELLABLE, atLeast, can } from "../src/catalog.js";
import { domainGuesses, enrichOne, enrichAwardLeads, replenish, tenderPairs, HUNT_COUNTRIES } from "../src/hunt.js";
import { BYOK_SOURCES, samNotices, ocdsNotices } from "../src/feeds.js";
import { makeCalc } from "../src/calc.js";
import { adminHeaders, ctx, makeEnv, mockFetch, req } from "./helpers.mjs";

const CALCS = JSON.parse(fs.readFileSync(new URL("../src/calculators.json", import.meta.url), "utf8"));
let env, fetchMock;
const realFetch = globalThis.fetch;

beforeEach(() => {
  env = makeEnv();
  fetchMock = mockFetch([
    ["https://api.sam.gov/", () => ({ opportunitiesData: [
      { noticeId: "N1", title: "Water consultancy", fullParentPathName: "Agency.Office", postedDate: "2026-11-28", responseDeadLine: "2026-12-20", type: "Solicitation", uiLink: "https://sam.gov/opp/N1/view" },
    ] })],
    ["https://portal.example.gov/", () => ({ releases: [
      { ocid: "ocds-1", tender: { title: "Road design", buyer: { name: "Ministry of Works" }, tenderPeriod: { endDate: "2026-12-30T00:00:00Z" } } },
    ] })],
    ["https://overpass-api.de/", () => ({ elements: [
      { type: "node", id: 1, tags: { name: "Delta Engineers", office: "engineer", email: "info@delta.test" } },
    ] })],
  ]);
  globalThis.fetch = fetchMock;
});
process.on("exit", () => { globalThis.fetch = realFetch; });

async function call(path, init = {}, c = ctx()) {
  const r = await worker.fetch(req(path, init), env, c);
  await c.done();
  return r;
}
const adminPost = (path, body) => call(path, { method: "POST", headers: adminHeaders(env), body: JSON.stringify(body) });

async function openDesk(unit) {
  const link = (await (await adminPost("/api/units/link", { unit_id: unit.unit_id })).json()).link;
  const u = new URL(link);
  const r = await call(u.pathname + u.search, { redirect: "manual" });
  return { cookie: (r.headers.get("set-cookie") || "").split(";")[0], link };
}
const deskPost = (unit, cookie, action, body) => call(`/os/${unit.unit_id}/api/${action}`, {
  method: "POST", headers: { Cookie: cookie, "X-Requested-With": "deskos-desk", "Content-Type": "application/json" }, body: JSON.stringify(body || {}),
});

// ------------------------------------------------------------------ packages
test("four packages, priced to match the live Whop catalog, with one all-in-one", () => {
  assert.deepEqual(Object.keys(PLANS), ["free", "pro", "bid_desk", "complete"]);
  assert.deepEqual([PLANS.free.price, PLANS.pro.price, PLANS.bid_desk.price, PLANS.complete.price], ["$0", "$49 a month", "$190 a month", "$399 a month"]);
  assert.deepEqual([PRODUCTS.pro.usd, PRODUCTS.bid_desk.usd, PRODUCTS.complete.usd], [49, 190, 399]);
  assert.equal(ALL_IN_ONE, "Bidfold Complete");
  assert.deepEqual(SELLABLE, ["pro", "bid_desk", "complete"], "the free desk is a sign-up, not a checkout");
  // Every feature opens at its own package or above, never below it. Human services are
  // operator-fulfilled entitlements, not claims of an automated monthly report quota.
  for (const [need, plan] of [["readiness_pack", "pro"], ["human_bid_desk_service", "bid_desk"], ["human_complete_service", "complete"], ["byok_sources", "pro"]]) {
    assert.ok(can(plan, need), need);
    assert.ok(!can("free", need), need + " is not free");
  }
  assert.ok(!can("free", "readiness_pack"));
  assert.ok(can("complete", "readiness_pack") && can("complete", "human_bid_desk_service") && can("complete", "human_complete_service"));
  assert.ok(atLeast("complete", "bid_desk") && !atLeast("pro", "bid_desk"));
  assert.equal(can("pro", "not_a_real_entitlement"), false, "unknown features fail closed");
  assert.equal(can("not_a_real_plan", "readiness_pack"), false, "unknown plans fail closed");
  assert.equal(atLeast("pro", "not_a_real_plan"), false, "unknown required ranks fail closed");
});

test("/calculators shows all 30 working calculators, grouped by desk, with no login", async () => {
  const total = Object.values(CALCS).filter(Array.isArray).reduce((n, l) => n + l.length, 0);
  assert.equal(total, 30);
  const index = await call("/calculators");
  assert.equal(index.status, 200);
  const body = await index.text();
  assert.match(body, /30 working calculators/);
  for (const d of Object.values(DESKS)) for (const c of d.calculators) assert.ok(body.includes(c.title), c.title);
  // each desk page carries its own ten and a real, parseable engine
  for (const d of Object.values(DESKS)) {
    const r = await call(`/calculators/${d.id}`);
    assert.equal(r.status, 200, d.id);
    const page = await r.text();
    assert.equal(d.calculators.length, 10, d.id);
    for (const c of d.calculators) assert.ok(page.includes(c.title), `${d.id} ${c.id}`);
    assert.match(page, /\/static\/calc\.js/);
    assert.doesNotMatch(page, /\son[a-z]+="/, "no inline handlers (CSP)");
  }
  assert.equal((await call("/calculators/nope")).status, 404);
  const engine = await (await call("/static/calc.js")).text();
  assert.doesNotThrow(() => new Function(engine));
});

test("every calculator produces a number for its own defaults", () => {
  const C = makeCalc();
  for (const [pillar, list] of Object.entries(CALCS)) {
    if (!Array.isArray(list)) continue;
    for (const c of list) {
      const out = C.run(c, {});
      assert.ok(out.length >= 1, `${pillar}/${c.id} has an output`);
      for (const r of out) assert.ok(!r.error, `${pillar}/${c.id} ${r.label}: ${r.error}`);
    }
  }
});

test("/free is a real hub, not a 404, and links the calculators, sheets and workbooks", async () => {
  const r = await call("/free");
  assert.equal(r.status, 200);
  const body = await r.text();
  assert.match(body, /Everything free, in one place/);
  for (const d of Object.values(DESKS)) assert.ok(body.includes(`/calculators/${d.id}`), d.id);
  for (const f of ["/free/tender-checklist", "/free/landed-cost", "/free/safari-margin", "/tenders", "/files/Bidfold-tender_esg-workbook.xlsx"]) assert.ok(body.includes(f), f);
  assert.equal((await call("/free/tender-checklist")).status, 200, "the cheat sheets still work under /free");
});

test("sitemap and nav point at the packages, the hub and the calculators", async () => {
  const sm = await (await call("/sitemap.xml")).text();
  for (const p of ["/plans", "/free", "/calculators", "/calculators/tender_esg", "/calculators/customs_ip", "/calculators/dmc_b2b"]) assert.ok(sm.includes(p), p);
  const home = await (await call("/")).text();
  assert.match(home, /href="\/plans"/);
  assert.match(home, /href="\/free"/);
});

// ------------------------------------------------------------------ BYOK source keys
test("a customer's own SAM.gov key is sealed, used, and never returned to a page", async () => {
  const unit = await createUnit(env, { firm_name: "Keyed Co", email: "k@keyed.test", desk: "tender_esg", country_code: "KE" });
  env.DB.db.exec(`UPDATE units SET plan = 'pro' WHERE unit_id = '${unit.unit_id}'`);
  const { cookie } = await openDesk(unit);
  const before = await deskPost(unit, cookie, "source_key_save", { source: "sam", key: "SAM-abcdefghijklmnopqrstuvwxyz-123456" });
  assert.equal(before.status, 200);
  const j = await before.json();
  assert.equal(j.ok, true);
  assert.ok(j.byok.some((k) => k.source === "sam" && k.saved));
  const row = env.DB.one("SELECT * FROM unit_source_keys WHERE unit_id = ? AND source = 'sam'", unit.unit_id);
  assert.ok(row && row.key_sealed && !row.key_sealed.includes("SAM-abc"), "stored sealed, never in clear");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM signals WHERE unit_id = ? AND source = 'sam'", unit.unit_id).n, 1, "the notice lands on the desk");
  const page = await (await call(`/os/${unit.unit_id}`, { headers: { Cookie: cookie } })).text();
  assert.doesNotMatch(page, /SAM-abcdefghijklmnopqrstuvwxyz-123456/, "the key never appears in the page");
  const removed = await deskPost(unit, cookie, "source_key_remove", { source: "sam" });
  assert.equal((await removed.json()).byok.length, 0);
});

test("BYOK is gated by package: the free desk is told, not silently refused", async () => {
  const unit = await createUnit(env, { firm_name: "Free Co", email: "f@free.test", desk: "tender_esg", country_code: "KE" });
  const { cookie } = await openDesk(unit);
  const r = await deskPost(unit, cookie, "source_key_save", { source: "sam", key: "SAM-abcdefghijklmnopqrstuvwxyz-123456" });
  assert.equal(r.status, 402);
  assert.match((await r.json()).error, /Bidfold Pro/);
});

test("the custom OCDS route requires Complete and supports a keyless compatible feed", async () => {
  const pro = await createUnit(env, { firm_name: "Pro Feed", email: "pro-feed@example.test", desk: "tender_esg", country_code: "KE" });
  await env.DB.prepare("UPDATE units SET plan = 'pro' WHERE unit_id = ?").bind(pro.unit_id).run();
  const proDesk = await openDesk(pro);
  const denied = await deskPost(pro, proDesk.cookie, "source_key_save", { source: "ocds", key: "", extra: "https://portal.example.gov/api/releases" });
  assert.equal(denied.status, 402);
  assert.match((await denied.json()).error, /Bidfold Complete/);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM unit_source_keys WHERE unit_id = ?", pro.unit_id).n, 0);

  const complete = await createUnit(env, { firm_name: "Complete Feed", email: "complete-feed@example.test", desk: "tender_esg", country_code: "KE" });
  await env.DB.prepare("UPDATE units SET plan = 'complete' WHERE unit_id = ?").bind(complete.unit_id).run();
  const desk = await openDesk(complete);
  const saved = await deskPost(complete, desk.cookie, "source_key_save", { source: "ocds", key: "", extra: "https://portal.example.gov/api/releases" });
  assert.equal(saved.status, 200);
  const savedBody = await saved.json();
  assert.equal(savedBody.added.ocds.added, 1);
  assert.equal(savedBody.byok[0].saved, false, "a keyless public feed is still a saved feed");
  assert.equal(env.DB.one("SELECT n FROM meter WHERE k = ?", `byok:${complete.unit_id}`).n, 1, "save records the feed fetch in the real meter schema");
  const tested = await deskPost(complete, desk.cookie, "source_key_test", { source: "ocds" });
  assert.equal(tested.status, 200);
  assert.equal((await tested.json()).test.found, 1);
  const fetched = await deskPost(complete, desk.cookie, "source_key_fetch", {});
  assert.equal(fetched.status, 200);
  assert.equal((await fetched.json()).ocds.added, 0, "the same notice is idempotent");
  assert.equal(env.DB.one("SELECT n FROM meter WHERE k = ?", `byok:${complete.unit_id}`).n, 2, "explicit fetch increments the same daily meter");
  const removed = await deskPost(complete, desk.cookie, "source_key_remove", { source: "ocds" });
  assert.equal(removed.status, 200);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM unit_source_keys WHERE unit_id = ?", complete.unit_id).n, 0);
});

test("SAM.gov and an OCDS portal map to notices honestly", async () => {
  const unit = { unit_id: "u1", keywords: "water, sanitation", country_code: "KE", plan: "complete" };
  const sam = await samNotices(env, unit, "k");
  assert.equal(sam.length, 1);
  assert.equal(sam[0].source, "sam");
  assert.equal(sam[0].cc, "US");
  assert.equal(sam[0].deadline, "2026-12-20");
  const ocds = await ocdsNotices(env, JSON.stringify({ url: "https://portal.example.gov/api/releases" }), "");
  assert.equal(ocds.length, 1);
  assert.equal(ocds[0].org, "Ministry of Works");
  assert.equal(ocds[0].deadline, "2026-12-30");
  assert.ok(Object.keys(BYOK_SOURCES).includes("sam") && BYOK_SOURCES.ocds.plan === "complete");
});

// ------------------------------------------------------------------ lead supply
test("domain guesses are honest: the firm's own name and country, never a directory", () => {
  const g = domainGuesses("Bulmak Associates Limited", "UG");
  assert.ok(g.includes("https://bulmak.co.ug"));
  assert.ok(g.every((u) => u.startsWith("https://") && !/linkedin|facebook|wikipedia/.test(u)));
  assert.deepEqual(domainGuesses("", "KE"), []);
});

test("enrichment marks every lead it tries, so nothing is looked at twice", async () => {
  const now = new Date().toISOString();
  env.DB.db.exec(`INSERT INTO leads (lead_id, name, email, desk, country_code, source, status, note, created_at, updated_at)
    VALUES ('wb1', 'Bulmak Associates Limited', '', 'tender_esg', 'UG', 'wb_award', 'no_email', '{"t":"Water","k":1,"d":"2026-11-30","x":0}', '${now}', '${now}')`);
  const f = mockFetch([["https://bulmak.co.ug/", () => "Contact us: tenders@bulmak.co.ug"]]);
  const r = await enrichAwardLeads(env, 5, { fetch: f });
  assert.equal(r.tried, 1);
  assert.equal(r.found, 1);
  const lead = env.DB.one("SELECT * FROM leads WHERE lead_id = 'wb1'");
  assert.equal(lead.email, "tenders@bulmak.co.ug");
  assert.equal(lead.status, "new");
  const r2 = await enrichAwardLeads(env, 5, { fetch: f });
  assert.equal(r2.tried, 0, "an attempted lead is never attempted again");
});

test("enrichOne gives up quietly on a domain that does not answer", async () => {
  const f = mockFetch([["https://nowhere.co.ke/", () => { throw new Error("dns"); }]]);
  const r = await enrichOne(env, { name: "Nowhere Consulting Ltd", country_code: "KE" }, f);
  assert.deepEqual(r, { email: "", website: "", page: "" });
});

test("replenish fills the queue, stops when it is full, and only hunts the tender desk", async () => {
  const f = mockFetch([["https://overpass-api.de/", () => ({ elements: [
    { type: "node", id: 1, tags: { name: "Delta Engineers", office: "engineer", email: "info@delta.test" } },
  ] })]]);
  const r = await replenish(env, { want: 200, hunts: 3, enrich: 0, fetch: f });
  assert.ok(r.hunts.length >= 1);
  assert.ok(r.hunts.every((h) => h.desk === "tender_esg"), "no customs or safari hunting");
  assert.equal(r.waiting, 1);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM leads WHERE status = 'new'").n, 1);
  assert.equal(tenderPairs().length, HUNT_COUNTRIES.length);
  // a full queue costs nothing at all
  const full = await replenish(env, { want: 1, hunts: 3, enrich: 0, fetch: f });
  assert.equal(full.full, true);
  assert.equal(full.hunts.length, 0);
});

// ------------------------------------------------------------------ warm replies
test("the warm replies inbox shows the words, the firm and a way into Gmail; answering closes it", async () => {
  const now = new Date().toISOString();
  env.DB.db.exec(`INSERT INTO leads (lead_id, name, email, desk, country_code, source, status, note, created_at, updated_at)
    VALUES ('r1', 'Wanjohi Consultants', 'wm@wanjohi.test', 'tender_esg', 'KE', 'wb_award', 'replied', 'Please send the award table', '${now}', '${now}')`);
  const j = await (await adminPost("/api/replies", {})).json();
  assert.equal(j.ok, true);
  assert.equal(j.replies.length, 1);
  assert.equal(j.replies[0].words, "Please send the award table");
  assert.match(j.replies[0].gmail, /mail\.google\.com\/mail\/.*wm%40wanjohi\.test/);
  const done = await (await adminPost("/api/replies/done", { lead_id: "r1" })).json();
  assert.equal(done.ok, true);
  assert.equal(env.DB.one("SELECT status FROM leads WHERE lead_id = 'r1'").status, "done");
  assert.equal((await (await adminPost("/api/replies", {})).json()).replies.length, 0);
});

test("the console opens on the warm replies tab", async () => {
  const login = await call("/admin/login", { method: "POST", body: new URLSearchParams({ password: env.DESKOS_OWNER_PASSWORD }), redirect: "manual" });
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  const body = await (await call("/admin", { headers: { Cookie: cookie } })).text();
  assert.match(body, /data-tab="replies" class="on"/);
  assert.match(body, /Warm replies/);
});
