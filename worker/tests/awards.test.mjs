import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { createUnit } from "../src/index.js";
import { COMPARE, STATS_FALLBACK } from "../src/awards.js";
import { PLANS } from "../src/catalog.js";
import { firstTouch, linkReply } from "../src/outreach.js";
import { adminHeaders, ctx, makeEnv, mockFetch, req, wbPayload } from "./helpers.mjs";

let env;
const realFetch = globalThis.fetch;
beforeEach(async () => {
  env = makeEnv();
  globalThis.fetch = mockFetch([["https://search.worldbank.org/", () => wbPayload()], ["https://cloudflare-dns.com/dns-query", () => ({ Answer: [{ type: 15, data: "10 mx.example." }] })]]);
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const add = (id, cc, d, winner, wcc, foreign, amount) => env.DB.prepare(`INSERT INTO awards (notice_id, cc, country, title, project, method, grp, day, bidders, winner, winner_cc, currency, amount, rejected, admin_rejected, foreign_win, url, added)
    VALUES (?, ?, 'x', ?, 'Water project', 'Quality and Cost-Based Selection', 'CS', ?, 4, ?, ?, 'KES', ?, 2, 1, ?, ?, 'now')`).bind(id, cc, `Water supply design ${id}`, day(d), winner, wcc, amount, foreign, `https://projects.worldbank.org/en/projects-operations/procurement-detail/${id}`).run();
  await add("OP1", "KE", 5, "DAMA SERVICES LIMITED", "KE", 0, 29900000);
  await add("OP2", "KE", 200, "SINOHYDRO CORPORATION LIMITED", "CN", 1, 900000000);
  await add("OP3", "UG", 3, "KAMPALA WATER CONSULT LTD", "UG", 0, 5000000);
  const bid = (n, f, role, reason, amt) => env.DB.prepare("INSERT INTO award_bids (notice_id, firm_id, firm, firm_cc, firm_country, role, reason, currency, amount, org) VALUES (?, ?, ?, 'KE', 'Kenya', ?, ?, 'KES', ?, 1)").bind(n, `wb:${f}`, f, role, reason, amt).run();
  await bid("OP1", "DAMA SERVICES LIMITED", "won", "", 29900000);
  await bid("OP1", "SECRET LOSER CONSULTANTS", "rejected", "Non Responsive", 25000000);
  await bid("OP1", "THIRD PLACE LTD", "evaluated", "", 31000000);
});
process.on("exit", () => { globalThis.fetch = realFetch; });

async function call(path, init = {}) {
  const c = ctx();
  const r = await worker.fetch(req(path, init), env, c);
  await c.done();
  return r;
}
async function desk(unit) {
  const link = (await (await call("/api/units/link", { method: "POST", headers: adminHeaders(env), body: JSON.stringify({ unit_id: unit.unit_id }) })).json()).link;
  const r = await call(new URL(link).pathname + new URL(link).search, { redirect: "manual" });
  const cookie = r.headers.get("Set-Cookie").split(";")[0];
  return (action, body = {}) => call(`/os/${unit.unit_id}/api/${action}`, { method: "POST", headers: { Cookie: cookie, "X-Requested-With": "deskos-desk", "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

test("public Award Radar names winners, never the firms that lost", async () => {
  const idx = await (await call("/awards")).text();
  assert.match(idx, /Award Radar|Who wins|winning price/);
  assert.match(idx, new RegExp(STATS_FALLBACK.notices.toLocaleString("en-US")));
  const ke = await call("/awards/ke");
  assert.equal(ke.status, 200);
  const body = await ke.text();
  assert.match(body, /DAMA SERVICES LIMITED/);
  assert.match(body, /KES 29,900,000/);
  assert.match(body, /Subcontract radar/);
  assert.match(body, /SINOHYDRO/);
  assert.doesNotMatch(body, /SECRET LOSER|THIRD PLACE/);
  assert.equal((await call("/awards/us")).status, 404);
  const sm = await (await call("/sitemap.xml")).text();
  assert.match(sm, /\/awards\/ke</);
  assert.match(sm, /\/compare</);
});

test("live award stats replace the fallback numbers", async () => {
  await env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES ('award_stats', ?, 'now')").bind(JSON.stringify({ ...STATS_FALLBACK, notices: 7001, by_cc: { KE: 350 } })).run();
  const idx = await (await call("/awards")).text();
  assert.match(idx, /7,001/);
  assert.match(idx, /350 awards in 12 months/);
});

test("comparison is dated, sourced and on the landing page", async () => {
  const home = await (await call("/")).text();
  assert.match(home, /Jorpex/);
  assert.match(home, /Devex Pro Funding/);
  assert.match(home, /5 November 2026/);
  const cmp = await (await call("/compare")).text();
  assert.match(cmp, /jorpex\.com\/pricing/);
  assert.match(cmp, /pgs\.devex\.com\/devex-pro-funding/);
  assert.doesNotMatch(cmp, /nobody else|only one|the best\b/i);
  for (const r of COMPARE) assert.equal(r.length, 4);
  for (const plan of Object.values(PLANS)) assert.ok(cmp.includes(plan.price), `current ${plan.id} price`);
  assert.doesNotMatch(cmp, /Pro \$19 a month|Bid Desk \$69 a month|Bid Check \$39|\$29, one a month/);
});

test("desk Award Radar: free sees own country for 30 days, Pro gets a year, search, price range and subcontract radar", async () => {
  const u = await createUnit(env, { firm_name: "Nairobi Water Ltd", email: "w@nw.test", desk: "tender_esg", country_code: "KE" });
  const api = await desk(u);
  let j = await (await api("awards", { cc: "UG" })).json();
  assert.equal(j.ok, true);
  assert.equal(j.cc, "KE"); // free cannot switch country
  assert.deepEqual(j.awards.map((a) => a.notice_id), ["OP1"]); // 200-day-old award is outside 30 days
  assert.equal(j.awards[0].low, undefined);
  assert.deepEqual(j.foreign, []);
  await call("/api/units/update", { method: "POST", headers: adminHeaders(env), body: JSON.stringify({ unit_id: u.unit_id, plan: "pro" }) });
  j = await (await api("awards", { cc: "KE", q: "water" })).json();
  assert.deepEqual(j.awards.map((a) => a.notice_id), ["OP1", "OP2"]);
  assert.equal(j.awards[0].low, 25000000);
  assert.equal(j.awards[0].high, 31000000);
  assert.equal(j.foreign[0].winner, "SINOHYDRO CORPORATION LIMITED");
  j = await (await api("awards", { cc: "UG" })).json();
  assert.equal(j.cc, "UG");
  j = await (await api("awards", { cc: "KE", q: "roads" })).json();
  assert.equal(j.awards.length, 0);
});

test("a desk outside the award countries gets a clear note, not an error", async () => {
  const u = await createUnit(env, { firm_name: "Lima Consult", email: "l@lc.test", desk: "tender_esg", country_code: "PE" });
  const j = await (await (await desk(u))("awards", {})).json();
  assert.equal(j.ok, true);
  assert.equal(j.cc, "");
  assert.match(j.note, /18 Southern and East African countries/);
});

test("admin award lookup returns the rejected bids with reasons for memos", async () => {
  const j = await (await call("/api/awards?notice=OP1", { headers: adminHeaders(env) })).json();
  assert.equal(j.bids.length, 3);
  assert.equal(j.bids.find((b) => b.role === "rejected").reason, "Non Responsive");
  assert.equal((await call("/api/awards?cc=XX", { headers: adminHeaders(env) })).status, 400);
});

test("the Tender Readiness Pack is included in Pro", async () => {
  const u = await createUnit(env, { firm_name: "Pack Co", email: "p@pc.test", desk: "tender_esg", country_code: "KE" });
  const link = (await (await call("/api/units/link", { method: "POST", headers: adminHeaders(env), body: JSON.stringify({ unit_id: u.unit_id }) })).json()).link;
  const cookie = (await call(new URL(link).pathname + new URL(link).search, { redirect: "manual" })).headers.get("Set-Cookie").split(";")[0];
  const { packList } = await import("../src/shop.js");
  const f = packList()[0];
  assert.equal((await call(`/os/${u.unit_id}/pack/${f}`, { headers: { Cookie: cookie } })).status, 402);
  assert.doesNotMatch(await (await call(`/os/${u.unit_id}`, { headers: { Cookie: cookie } })).text(), /included in Pro\): /);
  await call("/api/units/update", { method: "POST", headers: adminHeaders(env), body: JSON.stringify({ unit_id: u.unit_id, plan: "pro" }) });
  const r = await call(`/os/${u.unit_id}/pack/${f}`, { headers: { Cookie: cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("Content-Disposition"), /attachment/);
  assert.match(await (await call(`/os/${u.unit_id}`, { headers: { Cookie: cookie } })).text(), /Tender Readiness Pack/);
});

const awardLead = (r) => ({ lead_id: "wb:824500", name: "Aaki Consultants Kenya", email: "info@aaki.co.ke", desk: "tender_esg", country_code: "KE", category: "consulting", source: "wb_award",
  note: JSON.stringify({ t: "Design & Supervise the Implementation of 5 Huduma Centres in Borderland Areas", c: "Kenya", d: "2026-10-28", n: 7, r, m: "Consultant Qualification Selection", u: "https://projects.worldbank.org/x", k: 1, x: 1 }) });

test("award first touch names the tender, country, date and bidders; never a rejection, never a link", () => {
  const e = { SENDER_NAME: "Courage" };
  for (const role of ["rejected", "evaluated"]) {
    const t = firstTouch(e, awardLead(role), [], STATS_FALLBACK);
    assert.match(t.subject, /Aaki Consultants Kenya: the Design & Supervise/);
    assert.match(t.body, /"Design & Supervise the Implementation of 5 Huduma Centres in Borderland Areas" in Kenya, published on 28 October 2026/);
    assert.match(t.body, /one of 7 firms that bid/);
    assert.match(t.body, /4,839 local firms/);
    assert.match(t.body, /44% fell on paperwork/);
    assert.doesNotMatch(t.body, /reject|non.?responsive|disqualif|scored low|failed/i);
    assert.doesNotMatch(t.body, /https?:|www\./);
    assert.doesNotMatch(t.body, /OpenStreetMap/);
    assert.match(t.body, /reply to this email/);
  }
  const won = firstTouch(e, awardLead("won"), [], STATS_FALLBACK);
  assert.match(won.body, /Congratulations: the notice names you as the winner/);
  assert.doesNotMatch(won.body, /https?:/);
  const r = linkReply({ PUBLIC_URL: "https://deskos.example" }, awardLead("rejected"), "x");
  assert.match(r.body, /\/awards\/ke/);
});

test("award leads go first in the queue and a skip keeps their bid note", async () => {
  const { queueFirstTouches } = await import("../src/outreach.js");
  const { armMail } = await import("./helpers.mjs");
  armMail(env);
  env.AUTO_OUTREACH = "on"; env.POSTAL_ADDRESS = "Coldcode SI Labs, Harare, Zimbabwe"; env.OUTREACH_START = "2026-01-01";
  const at = "2026-11-01T00:00:00Z";
  await env.DB.prepare("INSERT INTO leads (lead_id, name, email, desk, country_code, category, source, note, status, created_at, updated_at) VALUES ('osm:node/1', 'Old Osm Firm', 'a@osm.test', 'tender_esg', 'KE', 'consulting', 'osm', '', 'new', '2026-10-01', ?)").bind(at).run();
  const l = awardLead("rejected");
  await env.DB.prepare("INSERT INTO leads (lead_id, name, email, desk, country_code, category, source, note, status, created_at, updated_at) VALUES (?, ?, ?, 'tender_esg', 'KE', 'consulting', 'wb_award', ?, 'new', '2026-11-02', ?)").bind(l.lead_id, l.name, l.email, l.note, at).run();
  await env.DB.prepare("INSERT INTO leads (lead_id, name, email, desk, country_code, category, source, note, status, created_at, updated_at) VALUES ('wb:2', 'Blocked Award Firm', 'x@blocked.test', 'tender_esg', 'KE', 'consulting', 'wb_award', ?, 'new', '2026-11-03', ?)").bind(l.note, at).run();
  await env.DB.prepare("INSERT INTO dnc (entry, reason, created_at) VALUES ('blocked.test', 'reply_stop', ?)").bind(at).run();
  const out = await queueFirstTouches(env, { max: 2, manual: true });
  assert.equal(out.queued, 2);
  const first = await env.DB.prepare("SELECT to_email, subject FROM outbox WHERE kind = 'first' ORDER BY id LIMIT 1").first();
  assert.equal(first.to_email, "info@aaki.co.ke");
  const skipped = await env.DB.prepare("SELECT status, note FROM leads WHERE lead_id = 'wb:2'").first();
  assert.equal(skipped.status, "skip");
  assert.equal(JSON.parse(skipped.note).why, "dnc");
  assert.equal(JSON.parse(skipped.note).n, 7);
});
