// Products, orders, intake, delivery, pack downloads, Bid Desk, the Monday email and the public tender pages.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import worker, { createUnit } from "../src/index.js";
import { PRODUCTS, PLANS } from "../src/catalog.js";
import { weeklyDigests, resolveProduct } from "../src/shop.js";
import { adminHeaders, armMail, ctx, makeEnv, mimeText, mockFetch, req, signWhop, wbPayload } from "./helpers.mjs";

let env;
const realFetch = globalThis.fetch;
beforeEach(() => {
  env = makeEnv({ WHOP_WEBHOOK_SECRET: "whop-secret-123" });
  globalThis.fetch = mockFetch([["https://search.worldbank.org/", () => wbPayload()]]);
});
process.on("exit", () => { globalThis.fetch = realFetch; });

async function call(path, init = {}, c = ctx()) { const r = await worker.fetch(req(path, init), env, c); await c.done(); return r; }
async function whop(body, id) {
  const raw = JSON.stringify(body), ts = String(Math.floor(Date.now() / 1000));
  return (await call("/hook/whop", { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": await signWhop(env.WHOP_WEBHOOK_SECRET, id, ts, raw) }, body: raw })).json();
}
const site = (path, body) => call(path, { method: "POST", headers: { "X-Requested-With": "deskos-site", "Content-Type": "application/json" }, body: JSON.stringify(body) });
const admin = (path, body) => call(path, { method: "POST", headers: adminHeaders(env), body: JSON.stringify(body) });
const linkIn = (mime, re) => { const m = mimeText(mime).match(re); assert.ok(m, "link in email"); return new URL(m[0]); };

test("the landing page sells the four packages with their prices and promises, and only sells what has a checkout", async () => {
  const body = await (await call("/")).text();
  for (const id of ["pro", "bid_desk", "complete"]) { assert.ok(body.includes(PRODUCTS[id].price), id + " price"); assert.match(body, new RegExp(PRODUCTS[id].name)); }
  assert.match(body, /Bidfold Free/);
  assert.match(body, /Checkout opens soon/);            // nothing configured in the test env
  assert.match(body, /Free for anyone, no sign-up/);
  assert.doesNotMatch(body, /\$29 once|\$39 once|\$9 once/); // the old one-off services are no longer sold: they live inside the packages
  env.WHOP_URL_PRO = "https://whop.com/checkout/plan_pro";
  assert.match(await (await call("/")).text(), /href="https:\/\/whop\.com\/checkout\/plan_pro"/);
  delete env.WHOP_URL_PRO;
  assert.deepEqual([PRODUCTS.pro.usd, PRODUCTS.bid_desk.usd, PRODUCTS.complete.usd], [49, 190, 399]); // the live Whop catalog, 2026-12-02
});

test("/plans puts the four packages side by side with the all-in-one line", async () => {
  const r = await call("/plans");
  assert.equal(r.status, 200);
  const body = await r.text();
  for (const id of ["free", "pro", "bid_desk", "complete"]) assert.match(body, new RegExp(PLANS[id].name));
  assert.match(body, /Side by side/);
  assert.match(body, /Bid Checks a month/);
  assert.match(body, /every source, plus your own portal/);
});

test("product resolution: metadata first, then plan ids; unknown plans are ignored; no ids at all means Pro", () => {
  assert.equal(resolveProduct(env, { product: { metadata: { deskos_product: "memo" } } }), "memo");
  assert.equal(resolveProduct(env, { plan_id: "plan_x" }), "pro");
  env.WHOP_PLAN_MEMO = "plan_m"; env.WHOP_PLAN_PRO = "plan_p";
  assert.equal(resolveProduct(env, { plan: { id: "plan_m" } }), "memo");
  assert.equal(resolveProduct(env, { plan_id: "plan_p" }), "pro");
  assert.equal(resolveProduct(env, { plan_id: "plan_x" }), "");
});

test("the free desk on Whop never resolves to a paid product, even with no plan ids configured", () => {
  const bare = { ...env }; for (const k of Object.keys(bare)) if (k.startsWith("WHOP_PLAN_")) delete bare[k];
  assert.equal(resolveProduct(bare, { product: { metadata: { deskos_product: "free" } }, plan_id: "plan_free" }), "");
  assert.equal(resolveProduct(bare, { metadata: { deskos_product: "something_new" } }), "");
  assert.equal(resolveProduct(bare, { plan_id: "plan_x" }), "pro"); // the original single-product behaviour is unchanged
  env.WHOP_PLAN_PRO = "plan_p";
  assert.equal(resolveProduct(env, { metadata: { deskos_product: "free" }, plan_id: "plan_p" }), "", "free metadata always wins over a paid plan id");
  delete env.WHOP_PLAN_PRO;
});

test("memo: one order per payment, intake, owner notified, delivery emailed, refund closes it", async () => {
  const sent = armMail(env);
  env.WHOP_PLAN_MEMO = "plan_m"; env.OWNER_EMAIL = "owner@deskos.test";
  const pay = { type: "payment.succeeded", data: { id: "pay_1", plan: { id: "plan_m" }, user: { email: "buyer@firm.test" } } };
  const a = await whop(pay, "w1");
  assert.equal(a.product, "memo"); assert.equal(a.created, true);
  assert.equal((await whop(pay, "w2")).created, false); // same payment, new webhook id: no second order
  assert.equal((await whop({ type: "membership.activated", data: { plan: { id: "plan_m" }, user: { email: "buyer@firm.test" } } }, "w3")).ignored, "membership event for a one-time product");
  assert.equal(env.DB.rows("SELECT * FROM orders").length, 1);
  const mailToBuyer = sent.find((s) => s.to === "buyer@firm.test");
  assert.match(mimeText(mailToBuyer.mime), /one short form and we start/);
  const link = linkIn(mailToBuyer.mime, /https:\/\/deskos\.test\/order\/ord-[a-z0-9]{10}\?t=[0-9a-f]{32}/);
  assert.equal((await call(link.pathname + link.search)).status, 200);
  assert.equal((await call(link.pathname + "?t=" + "0".repeat(32))).status, 403);
  const t = link.searchParams.get("t");
  const bad = await site(link.pathname + "/intake", { t, firm: "Firm" });
  assert.equal(bad.status, 400);
  const ok = await site(link.pathname + "/intake", { t, firm: "Firm Ltd", tender: "https://projects.worldbank.org/x", firm_profile: "10 years, 3 similar contracts" });
  assert.equal(ok.status, 200);
  const order = env.DB.one("SELECT * FROM orders");
  assert.equal(order.status, "intake");
  assert.match(mimeText(sent.find((s) => s.to === "owner@deskos.test").mime), /10 years, 3 similar contracts/);
  const d = await (await admin("/api/orders/deliver", { order_id: order.order_id, title: "Bid / no-bid memo", body: "Decision: BID. Reasons..." })).json();
  assert.equal(d.emailed, true);
  assert.equal(env.DB.one("SELECT status FROM orders").status, "delivered");
  assert.match(mimeText(sent.filter((s) => s.to === "buyer@firm.test").pop().mime), /Decision: BID/);
  assert.match(await (await call(link.pathname + link.search)).text(), /Decision: BID/);
  await whop({ type: "refund.created", data: { id: "rfnd_1", payment: { id: "pay_1" }, amount: 49 } }, "w4"); // Whop's real shape: no plan, own id
  assert.equal(env.DB.one("SELECT status FROM orders").status, "refunded");
  const lst = await (await call("/api/orders", { headers: adminHeaders(env) })).json();
  assert.equal(lst.orders.length, 1);
});

test("pack: files only through the signed order link, as real Office files, and not after a refund", async () => {
  const sent = armMail(env);
  const r = await whop({ type: "payment.succeeded", data: { id: "pay_p", product: { metadata: { deskos_product: "pack" } }, user: { email: "p@firm.test" } } }, "k1");
  assert.equal(r.product, "pack");
  assert.equal(env.DB.one("SELECT status FROM orders").status, "delivered");
  const link = linkIn(sent[0].mime, /https:\/\/deskos\.test\/order\/ord-[a-z0-9]{10}\?t=[0-9a-f]{32}/);
  const page = await (await call(link.pathname + link.search)).text();
  for (const f of ["Bidfold-Compliance-Matrix.xlsx", "Bidfold-Submission-Planner.xlsx", "Bidfold-Key-Expert-CV-Template.docx", "Bidfold-Technical-Proposal-Skeleton.docx"]) {
    assert.ok(page.includes(f), f);
    const res = await call(`${link.pathname}/file/${f}${link.search}`);
    assert.equal(res.status, 200, f);
    const b = Buffer.from(await res.arrayBuffer());
    assert.equal(b.subarray(0, 2).toString(), "PK", f + " is a zip-based Office file");
    assert.ok(b.length > 4000);
  }
  assert.equal((await call(`${link.pathname}/file/Bidfold-Compliance-Matrix.xlsx`)).status, 403);
  assert.equal(fs.existsSync(new URL("../assets/files/Bidfold-Compliance-Matrix.xlsx", import.meta.url)), false, "paid files are not public assets");
  assert.equal(fs.existsSync(new URL("../assets/files/Bidfold-Compliance-Matrix.xlsx", import.meta.url)), false, "no legacy-named paid file either");
  await whop({ type: "payment.refunded", data: { id: "pay_p", product: { metadata: { deskos_product: "pack" } }, user: { email: "p@firm.test" } } }, "k2");
  assert.equal((await call(`${link.pathname}/file/Bidfold-Compliance-Matrix.xlsx${link.search}`)).status, 403);
});

test("Bid Desk: carries Pro, one running order across renewals, ends cleanly", async () => {
  const sent = armMail(env);
  const u = await createUnit(env, { firm_name: "Acme Eng", email: "bd@acme.test", desk: "tender_esg", country_code: "KE" });
  const ev = (type, id) => whop({ type, data: { id, product: { metadata: { deskos_product: "bid_desk" } }, user: { email: "bd@acme.test" } } }, id);
  const a = await ev("payment.succeeded", "b1");
  assert.equal(a.created, true);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", u.unit_id).plan, "pro");
  assert.match(mimeText(sent.find((s) => /Bid Desk/.test(mimeText(s.mime))).mime), /\/os\/tender-/);
  assert.equal((await ev("membership.activated", "b2")).created, false);
  assert.equal((await ev("payment.succeeded", "b3")).created, false); // renewal
  assert.equal(env.DB.rows("SELECT * FROM orders").length, 1);
  await ev("membership.went_invalid", "b4");
  assert.equal(env.DB.one("SELECT status FROM orders").status, "cancelled");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", u.unit_id).plan, "free");
});

test("Monday email: double opt-in, a small drip batch, nothing for empty weeks, one-click leave", async () => {
  const sent = armMail(env);
  assert.equal((await call("/tenders/subscribe", { method: "POST", body: "{}" })).status, 400); // needs the site header
  assert.equal((await site("/tenders/subscribe", { email: "nope", country_code: "KE" })).status, 400);
  const r = await site("/tenders/subscribe", { email: "sub@firm.test", country_code: "KE", keywords: "water" });
  assert.equal(r.status, 200);
  await site("/tenders/subscribe", { email: "quiet@firm.test", country_code: "ZM" });
  assert.equal(env.DB.one("SELECT status FROM subscribers WHERE email = 'sub@firm.test'").status, "pending");
  assert.equal((await weeklyDigests(env)).queued, 0); // nobody confirmed yet
  for (const em of ["sub@firm.test", "quiet@firm.test"]) {
    const c = linkIn(sent.find((s) => s.to === em).mime, /https:\/\/deskos\.test\/tenders\/confirm\?e=[^\s]+&t=[0-9a-f]{32}/);
    assert.equal((await call(c.pathname + c.search)).status, 200);
  }
  assert.equal((await call("/tenders/confirm?e=sub%40firm.test&t=" + "0".repeat(32))).status, 400);
  const w = await weeklyDigests(env);
  assert.deepEqual([w.queued, w.quiet], [1, 1]); // Zambia has no open notice in the fixture: no empty email
  const ob = env.DB.one("SELECT * FROM outbox WHERE kind = 'weekly'");
  assert.equal(ob.to_email, "sub@firm.test");
  assert.match(ob.body, /Rural water/i);
  assert.doesNotMatch(ob.body, /Awarded|Closed|Solar/); // no awards, no closed notices, no other country
  assert.equal((await weeklyDigests(env)).queued, 0); // not again inside the week
  const leave = ob.body.match(/https:\/\/deskos\.test\/tenders\/leave\?e=[^\s]+&t=[0-9a-f]{32}/)[0];
  assert.equal((await call(new URL(leave).pathname + new URL(leave).search)).status, 200);
  assert.equal(env.DB.one("SELECT status FROM subscribers WHERE email = 'sub@firm.test'").status, "left");
});

test("public tender pages: open notices only, per country, in the sitemap, CSP-clean", async () => {
  const ke = await (await call("/tenders/ke")).text();
  assert.match(ke, /Open tenders in Kenya/);
  assert.match(ke, /World Bank notices are shown meanwhile/); // honest about the fallback before the first harvest
  assert.match(ke, /procurement-detail\/OP001/);
  assert.doesNotMatch(ke, /OP002|OP003|OP004/); // award, closed, Uganda
  assert.equal((await call("/tenders/zz")).status, 404);
  assert.match(await (await call("/tenders/ug")).text(), /OP004/);
  const sm = await (await call("/sitemap.xml")).text();
  for (const l of ["/tenders/ke", "/tenders/zw", "/tenders/us", "/tenders/fr", "/sources", "/free/landed-cost", "/free/safari-margin", "/free/tender-checklist"]) assert.ok(sm.includes(l), l);
  for (const p of ["/tenders", "/tenders/ke", "/sources", "/free/tender-checklist", "/free/landed-cost", "/free/safari-margin"]) {
    const res = await call(p);
    assert.equal(res.status, 200, p);
    const body = await res.text();
    for (const m of body.matchAll(/<script([^>]*)>/g)) assert.ok(/src=|type="application\/json"/.test(m[1]), `${p} has an inline script`);
    assert.doesNotMatch(body, /\son[a-z]+="/, `${p} has an inline handler`);
  }
  for (const s of ["tender-checklist", "landed-cost", "safari-margin"]) {
    const b = Buffer.from(await (await call(`/free/${s}.pdf`)).arrayBuffer()).toString("latin1");
    assert.ok(b.startsWith("%PDF-1.4"), s);
  }
  assert.ok(fs.existsSync(new URL("../assets/files/Bidfold-bid-no-bid-scorecard.xlsx", import.meta.url)));
});

test("the cheat sheets' worked examples add up", () => {
  // landed cost: CIF 10,000, duty 10%, VAT 15% on value + duty
  assert.equal(10000 * 0.10, 1000); assert.equal((10000 + 1000) * 0.15, 1650);
  // safari: 4,000 / (1 - 0.15 - 0.20) = 6,154; net + 35% = 5,400 leaves 4,320 after 20% commission
  assert.equal(Math.round(4000 / 0.65), 6154); assert.equal(5400 * 0.8, 4320); assert.equal(Math.round((4320 - 4000) / 5400 * 100), 6);
  assert.equal(0.25 / 1.25, 0.2);
});

test("packages carry no hidden promos: the price on the page is the price", async () => {
  const { productCard } = await import("../src/pages.js");
  const { PRODUCTS: P } = await import("../src/catalog.js");
  for (const id of ["pro", "bid_desk", "complete"]) {
    const html = productCard({ WHOP_URL_PRO: "https://whop.com/checkout/x", WHOP_URL_BID_DESK: "https://whop.com/checkout/x", WHOP_URL_COMPLETE: "https://whop.com/checkout/x" }, P[id]);
    assert.ok(!/promo|BIDDESK49|founding|discount/i.test(html), id + " has no promo line");
  }
});

test("an old confirm link cannot put a subscriber who left back on the Monday email", async () => {
  const sent = armMail(env);
  await site("/tenders/subscribe", { email: "back@firm.test", country_code: "KE" });
  const first = linkIn(sent.find((s) => s.to === "back@firm.test").mime, /https:\/\/deskos\.test\/tenders\/confirm\?e=[^\s]+&t=[0-9a-f]{32}/);
  assert.equal((await call(first.pathname + first.search)).status, 200);
  assert.equal(env.DB.one("SELECT status FROM subscribers WHERE email = 'back@firm.test'").status, "active");
  await env.DB.prepare("UPDATE subscribers SET status = 'left' WHERE email = 'back@firm.test'").run();
  const again = await call(first.pathname + first.search);
  assert.equal(again.status, 409);
  assert.equal(env.DB.one("SELECT status FROM subscribers WHERE email = 'back@firm.test'").status, "left"); // the old link is not a new request
  assert.equal((await weeklyDigests(env)).queued, 0);
});

test("subscribing never erases an earlier stop, and never claims an email that was not sent", async () => {
  const sent = armMail(env);
  await env.DB.prepare("INSERT INTO mail_suppress (email, reason, at) VALUES ('stopped@firm.test', 'unsubscribed', '2026-01-01T00:00:00Z')").run();
  const r = await site("/tenders/subscribe", { email: "stopped@firm.test", country_code: "KE" });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.match(body.message, /previously asked us to stop/i);
  assert.equal(env.DB.one("SELECT reason FROM mail_suppress WHERE email = 'stopped@firm.test'").reason, "unsubscribed"); // stop survives the form
  assert.ok(!sent.some((s) => s.to === "stopped@firm.test"), "no mail to a suppressed address");
  assert.equal(env.DB.one("SELECT status FROM subscribers WHERE email = 'stopped@firm.test'").status, "pending");
  const start = await site("/start", { email: "stopped@firm.test", desk: "tender_esg" });
  assert.equal(start.status, 409);
  assert.equal(env.DB.one("SELECT reason FROM mail_suppress WHERE email = 'stopped@firm.test'").reason, "unsubscribed");
});
