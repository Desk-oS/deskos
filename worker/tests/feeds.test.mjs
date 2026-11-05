// Multi-source tender intelligence: the harvested notice table, region and source choice, public pages, mail.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { createUnit, dailyCycle } from "../src/index.js";
import { COUNTRY_COUNT, REGIONS, REGION_IDS, SOURCES, SOURCE_COUNT, regionOf } from "../src/catalog.js";
import { cleanRegions, cleanSources, countryNotices, deliverToUnit, harvestState, unitRegions } from "../src/feeds.js";
import { firstTouch } from "../src/outreach.js";
import { weeklyDigests } from "../src/shop.js";
import { adminHeaders, armMail, ctx, makeEnv, mockFetch, req, wbPayload } from "./helpers.mjs";

let env, fetchMock;
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const iso = (h = 0) => new Date(Date.now() - h * 36e5).toISOString().slice(0, 19) + "Z";

// A small harvested table: several sources, regions and a closed notice.
const ROWS = [
  ["KE", day(10), "ke_ppip", "KE-1", "Supervision of borehole drilling", "Kenya Water Agency", "Kenya", "AFRICA", "Tender", "Open", iso(2)],
  ["KE", day(5), "ungm", "UN-7", "Water quality survey (UNICEF)", "UNICEF", "Kenya", "AFRICA", "RFP", "", iso(2)],
  ["ZA", day(20), "za_etenders", "ZA-3", "Road maintenance in Limpopo", "SANRAL", "South Africa", "AFRICA", "Tender", "", iso(3)],
  ["FR", day(30), "ted", "TED-9", "France – Environmental impact assessment services", "Ville de Lyon", "France", "EUROPE", "Services", "Open procedure", iso(1)],
  ["GB", day(15), "uk_cf", "CF-2", "Flood defence design consultancy", "Environment Agency", "United Kingdom", "EUROPE", "Services", "", iso(1)],
  ["CO", day(12), "co_secop", "CO-5", "Interventoría de obra hidráulica", "Alcaldía de Cali", "Colombia", "LATAM", "Concurso de méritos", "", iso(1)],
  ["", day(25), "undp", "UNDP-1", "Regional water governance study", "UNDP", "Multiple destinations", "GLOBAL", "RFP", "", iso(1)],
  ["KE", day(-3), "worldbank", "OLD-1", "Closed notice", "Org", "Kenya", "AFRICA", "IFB", "", iso(1)],
];
function seed(e, rows = ROWS, at = iso(1)) {
  const st = e.DB.db.prepare("INSERT INTO notices (cc, deadline, source, ext_id, title, org, country, region, kind, method, url, added) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of rows) st.run(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], `https://example.org/${r[3]}`, r[10]);
  e.DB.db.prepare("INSERT OR REPLACE INTO settings (k, v, updated_at) VALUES ('harvest_last', ?, ?)").run(JSON.stringify({ at, total: rows.length, pruned: 0, sources: [] }), at);
  e.DB.db.prepare("INSERT OR REPLACE INTO settings (k, v, updated_at) VALUES ('harvest_counts', ?, ?)").run(JSON.stringify({ cc: { KE: 2, ZA: 1, FR: 1, GB: 1, CO: 1 }, region: { AFRICA: 3, EUROPE: 2, LATAM: 1, GLOBAL: 1 }, source: { ke_ppip: 1, ungm: 1, ted: 1 } }), at);
}

beforeEach(() => {
  env = makeEnv();
  fetchMock = mockFetch([["https://search.worldbank.org/", () => wbPayload()], ["https://cloudflare-dns.com/dns-query", () => ({ Answer: [{ type: 15 }] })]]);
  globalThis.fetch = fetchMock;
});
async function call(path, init = {}, c = ctx()) {
  const r = await worker.fetch(req(path, init), env, c);
  await c.done();
  return r;
}
const adminPost = (path, body) => call(path, { method: "POST", headers: adminHeaders(env), body: JSON.stringify(body) });
async function openDesk(unit) {
  const link = (await (await adminPost("/api/units/link", { unit_id: unit.unit_id })).json()).link;
  const r = await call(new URL(link).pathname + new URL(link).search, { redirect: "manual" });
  return r.headers.get("Set-Cookie").split(";")[0];
}
const deskPost = (unit, cookie, action, body = {}) => call(`/os/${unit.unit_id}/api/${action}`, { method: "POST", headers: { Cookie: cookie, "X-Requested-With": "deskos-desk", "Content-Type": "application/json" }, body: JSON.stringify(body) });
const extIds = (unitId) => env.DB.rows("SELECT ext_id FROM signals WHERE unit_id = ? ORDER BY id", unitId).map((r) => r.ext_id);

test("catalog: every country has one region, regions and sources are consistent with harvest data files", () => {
  assert.equal(COUNTRY_COUNT, 217);
  const all = Object.values(REGIONS).flatMap((r) => Object.keys(r.countries));
  assert.equal(all.length, 217);
  assert.equal(new Set(all).size, 217);
  assert.deepEqual(Object.keys(REGIONS.GLOBAL.countries), []);
  for (const [cc, reg] of [["KE", "AFRICA"], ["ZW", "AFRICA"], ["FR", "EUROPE"], ["GB", "EUROPE"], ["MT", "EUROPE"], ["PK", "SOUTH_ASIA"], ["AF", "SOUTH_ASIA"], ["EG", "MENA"], ["US", "NORTH_AMERICA"], ["CA", "NORTH_AMERICA"], ["CO", "LATAM"], ["AU", "EAST_ASIA_PACIFIC"]]) assert.equal(regionOf(cc), reg, cc);
  assert.equal(SOURCES.length, 14);
  assert.equal(SOURCE_COUNT, 13); // SAM.gov waits for its key and is not counted
  for (const s of SOURCES) for (const r of s.regions) assert.ok(REGION_IDS.includes(r), `${s.id} ${r}`);
});

test("Kenya PPIP cost to bid rides into the signal note, and AGPO works as a keyword", async () => {
  seed(env);
  env.DB.db.prepare("UPDATE notices SET value = 'Security KES 200,000 · no fee · AGPO reserved' WHERE ext_id = 'KE-1'").run();
  env.DB.db.prepare("UPDATE notices SET value = 'USD 2,000,000' WHERE ext_id = 'ZA-3'").run();
  const u = await createUnit(env, { firm_name: "Youth Works", email: "y@yw.test", desk: "tender_esg", country_code: "KE" });
  assert.equal(env.DB.one("SELECT notes FROM signals WHERE unit_id = ? AND ext_id = 'KE-1'", u.unit_id).notes, "Cost to bid: Security KES 200,000 · no fee · AGPO reserved");
  assert.equal(env.DB.one("SELECT notes FROM signals WHERE unit_id = ? AND ext_id = 'ZA-3'", u.unit_id).notes, ""); // other sources' value is a contract size, not a cost to bid
  await env.DB.prepare("DELETE FROM signals WHERE unit_id = ?").bind(u.unit_id).run();
  await env.DB.prepare("UPDATE units SET keywords = 'agpo' WHERE unit_id = ?").bind(u.unit_id).run();
  await deliverToUnit(env, { ...u, keywords: "agpo", plan: "pro" });
  assert.deepEqual(extIds(u.unit_id), ["KE-1"]);
});

test("region and source choices are cleaned: free keeps one region, all sources ticked means no filter", () => {
  assert.deepEqual(cleanRegions(["AFRICA", "EUROPE", "NOPE"], "free"), ["AFRICA"]);
  assert.deepEqual(cleanRegions(["AFRICA", "EUROPE", "AFRICA", "GLOBAL"], "pro"), ["AFRICA", "EUROPE", "GLOBAL"]);
  assert.deepEqual(cleanSources(SOURCES.map((s) => s.id)), []);
  assert.deepEqual(cleanSources(["ted", "bogus", "ted"]), ["ted"]);
  assert.deepEqual(unitRegions({ country_code: "KE", region: "", plan: "free" }), ["AFRICA"]);
  assert.deepEqual(unitRegions({ country_code: "KE", region: "EUROPE,LATAM", plan: "free" }), ["EUROPE"]); // a lapsed Pro keeps its first region
  assert.deepEqual(unitRegions({ country_code: "KE", region: "EUROPE,LATAM", plan: "pro" }), ["EUROPE", "LATAM"]);
});

test("with a fresh harvest a new desk reads the notice table (no World Bank call): own region, own country first, open only", async () => {
  seed(env);
  assert.equal((await harvestState(env)).fresh, true);
  const u = await createUnit(env, { firm_name: "Acme", email: "a@acme.test", desk: "tender_esg", country_code: "KE" });
  const got = extIds(u.unit_id);
  assert.deepEqual(got.slice(0, 2).sort(), ["KE-1", "UN-7"]); // Kenya first
  assert.ok(got.includes("ZA-3"));
  assert.ok(!got.includes("OLD-1"), "closed notice never delivered");
  assert.ok(!got.includes("TED-9") && !got.includes("UNDP-1"), "other regions are not delivered to a free desk");
  assert.equal(fetchMock.calls.filter((c) => c.url.includes("worldbank")).length, 0);
  const s = env.DB.one("SELECT * FROM signals WHERE unit_id = ? AND ext_id = 'KE-1'", u.unit_id);
  assert.equal(s.source, "ke_ppip");
  assert.equal(s.kind, "Tender · Open");
  // delivering again adds nothing (never twice)
  assert.equal(await deliverToUnit(env, u), 0);
});

test("a stale harvest (over 36 h) falls back to the World Bank API", async () => {
  seed(env, ROWS, iso(40));
  assert.equal((await harvestState(env)).fresh, false);
  const u = await createUnit(env, { firm_name: "Acme", email: "a@acme.test", desk: "tender_esg", country_code: "KE" });
  assert.equal(fetchMock.calls.filter((c) => c.url.includes("worldbank")).length, 1);
  assert.deepEqual(extIds(u.unit_id), ["OP001", "OP004"]);
});

test("desk feed choice: free gets one region; Pro chooses regions and sources, keywords filter, and new notices arrive at once", async () => {
  seed(env);
  const u = await createUnit(env, { firm_name: "Acme", email: "a@acme.test", desk: "tender_esg", country_code: "KE" });
  const cookie = await openDesk(u);
  assert.equal((await deskPost(u, cookie, "feed", { regions: [] })).status, 400);
  assert.equal((await deskPost(u, cookie, "feed", { regions: ["AFRICA", "EUROPE"] })).status, 402);
  let j = await (await deskPost(u, cookie, "feed", { regions: ["EUROPE"] })).json();
  assert.equal(j.ok, true);
  assert.deepEqual(j.unit.regions, ["EUROPE"]);
  assert.ok(extIds(u.unit_id).includes("TED-9"));
  // Pro: several regions, a source filter and keywords
  env.DB.db.exec(`UPDATE units SET plan = 'pro', licence_expires = '2099-01-01T00:00:00Z', keywords = 'water, flood' WHERE unit_id = '${u.unit_id}'`);
  env.DB.db.exec(`DELETE FROM signals WHERE unit_id = '${u.unit_id}'`);
  j = await (await deskPost(u, cookie, "feed", { regions: ["AFRICA", "EUROPE", "LATAM", "GLOBAL"], sources: ["ungm", "uk_cf", "undp"] })).json();
  assert.equal(j.ok, true);
  assert.deepEqual(j.unit.regions, ["AFRICA", "EUROPE", "LATAM", "GLOBAL"]);
  assert.deepEqual(j.unit.sources, ["ungm", "uk_cf", "undp"]);
  assert.deepEqual(extIds(u.unit_id).sort(), ["CF-2", "UN-7", "UNDP-1"]); // ke_ppip, ted, co_secop filtered out by source; keywords keep water/flood
  assert.equal(env.DB.one("SELECT sources FROM unit_sources WHERE unit_id = ?", u.unit_id).sources, "ungm,uk_cf,undp");
  // the desk page shows the choices and source names
  const page = await (await call(`/os/${u.unit_id}`, { headers: { Cookie: cookie } })).text();
  assert.match(page, /id="feed-prefs"/);
  assert.match(page, /"regions":\["AFRICA","EUROPE","LATAM","GLOBAL"\]/);
});

test("daily cycle delivers from the table within each plan's daily share and reports harvest mode", async () => {
  const many = [];
  for (let i = 0; i < 30; i++) many.push(["KE", day(10 + (i % 5)), "ke_ppip", `K${i}`, `Notice ${i}`, "Org", "Kenya", "AFRICA", "Tender", "", iso(1)]);
  seed(env, many);
  const free = await createUnit(env, { firm_name: "Free Co", email: "f@f.test", desk: "tender_esg", country_code: "KE" });
  env.DB.db.exec(`DELETE FROM signals`);
  const out = await dailyCycle(env, { fetch: fetchMock });
  assert.equal(out.feed.mode, "harvest");
  assert.equal(extIds(free.unit_id).length, 10);
  assert.equal(fetchMock.calls.filter((c) => c.url.includes("worldbank")).length, 0);
});

test("public pages read the table: country page by source, index with counts, /sources lists every source and the gaps", async () => {
  seed(env);
  const ke = await (await call("/tenders/ke")).text();
  assert.match(ke, /Supervision of borehole drilling/);
  assert.match(ke, /PPIP \(Kenya\)/);
  assert.match(ke, /UN agencies/);
  assert.doesNotMatch(ke, /Closed notice/);
  assert.match(ke, /Last read/);
  const fr = await (await call("/tenders/fr")).text();
  assert.match(fr, /Environmental impact assessment/);
  assert.match(fr, /TED \(EU\)/);
  const idx = await (await call("/tenders")).text();
  assert.match(idx, new RegExp(`for ${COUNTRY_COUNT} countries and territories from ${SOURCE_COUNT} public sources`));
  assert.match(idx, /Kenya<\/a> <span class="muted">\(2\)<\/span>/);
  assert.match(idx, /1 multi-country notices/);
  const src = await (await call("/sources")).text();
  for (const s of SOURCES) assert.ok(src.includes(s.home.replace(/&/g, "&amp;")), s.id);
  assert.match(src, /waiting for an API key/);
  assert.match(src, /African Development Bank/);
  assert.equal((await call("/tenders/xx")).status, 404);
});

test("Monday email and first touch name sources honestly", async () => {
  seed(env);
  const list = await countryNotices(env, "KE", { limit: 20, keywords: "borehole" });
  assert.deepEqual(list.map((n) => n.ext_id), ["KE-1"]);
  const t = firstTouch(env, { name: "Eng Co", desk: "tender_esg", country_code: "KE", city: "", category: "engineer" }, await countryNotices(env, "KE", { limit: 30 }));
  assert.match(t.subject, /2 open tenders in Kenya today/);
  assert.match(t.body, /Water quality survey/); // soonest deadline first
  assert.match(t.body, /\(UN agencies\)/);
  armMail(env);
  env.DB.db.prepare("INSERT INTO subscribers (email, country_code, keywords, status, created_at) VALUES ('s@x.test', 'KE', '', 'active', ?)").run(iso());
  const w = await weeklyDigests(env);
  assert.equal(w.queued, 1);
  const ob = env.DB.one("SELECT * FROM outbox WHERE kind = 'weekly'");
  assert.match(ob.subject, /2 open tenders in Kenya this week/);
  assert.match(ob.body, /PPIP \(Kenya\) · Kenya Water Agency/);
  assert.doesNotMatch(ob.body, /World Bank tenders/);
});

test("owner overview shows harvest health per source", async () => {
  seed(env);
  env.DB.db.prepare("INSERT INTO source_runs (source, last_run, last_ok, status, fetched, added, error) VALUES ('ted', ?, ?, 'ok', 900, 400, ''), ('austender', ?, '', 'error', 0, 0, 'HTTPError 403')").run(iso(), iso(), iso());
  const j = await (await call("/api/overview", { headers: adminHeaders(env) })).json();
  assert.equal(j.harvest.fresh, true);
  assert.equal(j.harvest.sources.length, 14);
  const ted = j.harvest.sources.find((s) => s.id === "ted");
  assert.deepEqual([ted.status, ted.fetched, ted.added, ted.open], ["ok", 900, 400, 1]);
  assert.equal(j.harvest.sources.find((s) => s.id === "austender").error, "HTTPError 403");
  assert.equal(j.harvest.sources.find((s) => s.id === "sam").status, "needs_key");
});

test("sample desk shows every source in its region, even when one source was harvested last", async () => {
  seed(env);
  // 30 fresh South African rows harvested after everything else must not crowd out the other sources
  seed(env, Array.from({ length: 30 }, (_, i) => ["ZA", day(9), "za_etenders", `ZA-new-${i}`, `Fresh tender ${i}`, "Dept", "South Africa", "AFRICA", "Tender", "", iso(0)]), iso(0));
  const html = await (await call("/sample/tender_esg")).text();
  assert.match(html, /Supervision of borehole drilling/); // ke_ppip
  assert.match(html, /Water quality survey/); // ungm
  assert.match(html, /Fresh tender 0/); // za_etenders
  assert.doesNotMatch(html, /Fresh tender 5/); // at most 3 per source
  assert.doesNotMatch(html, /Closed notice/);
});

test("console posting: press state is shown, drafts can be queued for the press, press rails exist", async () => {
  env.DB.db.prepare("INSERT INTO content (item_id, headline, body, status, created_at) VALUES ('c1', 'Head', 'Body', 'draft', ?)").run(iso(0));
  const at = iso(0);
  env.DB.db.prepare("INSERT OR REPLACE INTO settings (k, v, updated_at) VALUES ('press_last', ?, ?)").run(JSON.stringify({ at, posted: 4, item: { id: "daily-x", headline: "Hi" }, rails: { bsky: { status: "ok", url: "https://bsky.app/x" }, tumblr: { status: "waiting", detail: "needs an OAuth user token" } } }), at);
  assert.equal((await (await adminPost("/api/content/status", { item_id: "c1", status: "queued" })).json()).ok, true);
  assert.equal(env.DB.rows("SELECT status FROM content WHERE item_id = 'c1'")[0].status, "queued");
  await adminPost("/api/content/status", { item_id: "c1", status: "nonsense" });
  assert.equal(env.DB.rows("SELECT status FROM content WHERE item_id = 'c1'")[0].status, "draft");
  const j = await (await adminPost("/api/posting", {})).json();
  assert.equal(j.press.posted, 4);
  assert.equal(j.press.rails.bsky.status, "ok");
  const rails = j.rails.map((r) => r.rail);
  for (const r of ["bsky", "mastodon", "nostr", "discord", "facebook", "tumblr"]) assert.ok(rails.includes(r), r);
});
