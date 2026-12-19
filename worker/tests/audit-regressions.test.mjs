import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker, { createUnit, dailyCycle, unitView } from "../src/index.js";
import { meterGet, meterTake, signLicence } from "../src/lib.js";
import { orderLink } from "../src/shop.js";
import { adminHeaders, armMail, ctx, makeEnv, mockFetch, req, signWhop, wbPayload } from "./helpers.mjs";

let env, sent;
const realFetch = globalThis.fetch;
beforeEach(() => {
  env = makeEnv({ WHOP_WEBHOOK_SECRET: "audit-hook-secret", AUTO_HUNT: "off", AUTO_OUTREACH: "off" });
  sent = armMail(env);
  globalThis.fetch = mockFetch([["https://search.worldbank.org/", () => wbPayload()]]);
});
process.on("exit", () => { globalThis.fetch = realFetch; });

async function call(path, init = {}, c = ctx()) {
  const response = await worker.fetch(req(path, init), env, c);
  await c.done();
  return response;
}
async function admin(path, body, method = "POST") {
  return call(path, { method, headers: adminHeaders(env), body: method === "POST" ? JSON.stringify(body || {}) : undefined });
}
async function whopEvent(body, id) {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const response = await call("/hook/whop", { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": await signWhop(env.WHOP_WEBHOOK_SECRET, id, ts, raw) }, body: raw });
  return { status: response.status, body: await response.json() };
}
async function whop(product, email, id, type = "payment.succeeded", extra = {}) {
  return whopEvent({ type, data: { id: `pay-${id}`, product: { metadata: { deskos_product: product } }, user: { email }, ...extra } }, id);
}
async function openDesk(unit) {
  const response = await admin("/api/units/link", { unit_id: unit.unit_id });
  const link = new URL((await response.json()).link);
  const entered = await call(link.pathname + link.search, { redirect: "manual" });
  assert.equal(entered.status, 303);
  return entered.headers.get("Set-Cookie").split(";")[0];
}
async function deskPost(unit, cookie, action, body) {
  return call(`/os/${unit.unit_id}/api/${action}`, { method: "POST", headers: { Cookie: cookie, "X-Requested-With": "deskos-desk", "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

test("health and pages fail closed when the owner password is missing", async () => {
  delete env.DESKOS_OWNER_PASSWORD;
  assert.equal((await call("/health")).status, 503);
  assert.equal((await call("/")).status, 503);
});

test("owner creation stores the supplied profile and is idempotent per email and desk", async () => {
  const payload = { firm_name: "Bidready", email: "BIDREADY@example.test", desk: "tender_esg", country_code: "za", city: "Johannesburg", assets: "General-use cleaning and building for MSMEs", keywords: "cleaning, building", send_email: false };
  const first = await (await admin("/api/units/create", payload)).json();
  assert.equal(first.ok, true);
  const row = env.DB.one("SELECT * FROM units WHERE unit_id = ?", first.unit_id);
  assert.equal(row.email, "bidready@example.test");
  assert.equal(row.country_code, "ZA");
  assert.equal(row.assets, payload.assets);
  assert.equal(row.keywords, payload.keywords);
  const second = await (await admin("/api/units/create", payload)).json();
  assert.equal(second.ok, true);
  assert.equal(second.existing, true);
  assert.equal(second.unit_id, first.unit_id);
  assert.equal(second.emailed, false);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM units").n, 1);
  const otherDesk = await (await admin("/api/units/create", { ...payload, desk: "customs_ip" })).json();
  assert.notEqual(otherDesk.unit_id, first.unit_id, "the same customer may use a different desk type");
});

test("owner mutations require POST and unknown owner routes remain JSON 404s", async () => {
  const get = await admin("/api/mail/resume", {}, "GET");
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("Allow"), "POST");
  assert.equal((await admin("/api/dnc", {}, "GET")).status, 405);
  const missing = await admin("/api/not-a-route", {}, "GET");
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).ok, false);
});

test("desk deletion removes desk data and access state but retains financial and identity records", async () => {
  const unit = await createUnit(env, { firm_name: "Delete Me", email: "delete@example.test", desk: "customs_ip", country_code: "ZA" });
  const at = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO unit_source_keys (unit_id, source, key_sealed, extra, updated_at) VALUES (?, 'sam', 'sealed', '', ?)").bind(unit.unit_id, at),
    env.DB.prepare("INSERT INTO unit_sources (unit_id, sources, updated_at) VALUES (?, 'sam', ?)").bind(unit.unit_id, at),
    env.DB.prepare("INSERT INTO signals (unit_id, source, ext_id, title, created_at) VALUES (?, 'manual', 'delete-signal', 'Delete signal', ?)").bind(unit.unit_id, at),
    env.DB.prepare("INSERT INTO webhooks (webhook_id, unit_id, event, processed_at) VALUES ('msg-delete-replay', ?, 'payment.succeeded', ?)").bind(unit.unit_id, at),
    env.DB.prepare("INSERT INTO orders (order_id, product, email, unit_id, status, whop_ref, created_at, updated_at) VALUES ('ord-delete01', 'pro', ?, ?, 'active', 'delete-payment', ?, ?)").bind(unit.email, unit.unit_id, at, at),
    env.DB.prepare("INSERT INTO deliverables (order_id, title, body, created_at) VALUES ('ord-delete01', 'Delivery', 'Retained body', ?)").bind(at),
    env.DB.prepare("INSERT INTO whop_identities (identity_id, kind, email, product, unit_id, created_at, updated_at) VALUES ('mem-delete', 'membership', ?, 'pro', ?, ?, ?)").bind(unit.email, unit.unit_id, at, at),
    env.DB.prepare("INSERT INTO payment_reversals (reversal_id, payment_id, order_id, product, email, kind, status, final, created_at, updated_at) VALUES ('rf-delete', 'delete-payment', 'ord-delete01', 'pro', ?, 'refund', 'succeeded', 1, ?, ?)").bind(unit.email, at, at),
    env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES ('whop_membership_state:mem-delete', '{\"status\":\"active\"}', ?)").bind(at),
    env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES ('pending_pro:delete@example.test', '{\"plan\":\"complete\",\"expires\":\"2099-01-01T00:00:00.000Z\"}', ?)").bind(at),
  ]);
  const removed = await admin("/api/units/delete", { unit_id: unit.unit_id });
  assert.equal(removed.status, 200);
  for (const table of ["units", "signals", "unit_sources", "unit_source_keys"]) {
    assert.equal(env.DB.one(`SELECT COUNT(*) AS n FROM ${table} WHERE unit_id = ?`, unit.unit_id).n, 0, `${table} is desk-owned`);
  }
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM settings WHERE k = 'whop_membership_state:mem-delete'").n, 0, "desk membership ordering state is pruned");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM settings WHERE k = 'pending_pro:delete@example.test'").n, 1, "customer-level pending purchase is shared, not desk-owned");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM webhooks WHERE webhook_id = 'msg-delete-replay'").n, 1, "replay protection survives desk deletion");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM orders WHERE order_id = 'ord-delete01'").n, 1, "purchase history survives desk deletion");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM deliverables WHERE order_id = 'ord-delete01'").n, 1, "delivery history survives desk deletion");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM whop_identities WHERE identity_id = 'mem-delete'").n, 1, "verified identity link survives desk deletion");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM payment_reversals WHERE reversal_id = 'rf-delete'").n, 1, "financial reversal history survives desk deletion");
  assert.equal((await admin("/api/units/delete", { unit_id: unit.unit_id })).status, 404);
});

test("concurrent deliveries of one webhook ID fulfill it only once", async () => {
  env.WHOP_PLAN_PRO = "plan_webhook_race";
  const unit = await createUnit(env, { firm_name: "Webhook Race", email: "webhook-race@example.test", desk: "customs_ip", country_code: "ZA" });
  const raw = JSON.stringify({ type: "payment.succeeded", data: { id: "pay_webhook_race", plan_id: "plan_webhook_race", user: { email: unit.email } } });
  const id = "msg_webhook_race", ts = String(Math.floor(Date.now() / 1000));
  const signature = await signWhop(env.WHOP_WEBHOOK_SECRET, id, ts, raw);
  const responses = await Promise.all(Array.from({ length: 8 }, () => call("/hook/whop", { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature }, body: raw })));
  assert.ok(responses.every((response) => response.status === 200 || response.status === 409), "losers retry, never fail permanently");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM audit WHERE event = 'PRO_GRANTED'").n, 1);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM webhooks WHERE webhook_id = ?", id).n, 1);
  assert.equal(sent.filter((message) => message.to === unit.email).length, 1);
  const replay = await call("/hook/whop", { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature }, body: raw });
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).replay, true);
});

test("different webhook IDs for one payment still fulfill it only once", async () => {
  env.WHOP_PLAN_PRO = "plan_payment_race";
  const unit = await createUnit(env, { firm_name: "Payment Race", email: "payment-race@example.test", desk: "customs_ip", country_code: "ZA" });
  const raw = JSON.stringify({ type: "payment.succeeded", data: { id: "pay_payment_race", plan_id: "plan_payment_race", user: { email: unit.email } } });
  const ts = String(Math.floor(Date.now() / 1000));
  const responses = await Promise.all(Array.from({ length: 8 }, async (_, index) => {
    const id = `msg_payment_race_${index}`;
    const signature = await signWhop(env.WHOP_WEBHOOK_SECRET, id, ts, raw);
    return call("/hook/whop", { method: "POST", headers: { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": signature }, body: raw });
  }));
  assert.ok(responses.every((response) => response.status === 200 || response.status === 409));
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM audit WHERE event = 'PRO_GRANTED'").n, 1);
  assert.equal(sent.filter((message) => message.to === unit.email).length, 1);
  const marker = env.DB.one("SELECT v FROM settings WHERE k = 'webhook_payment:pay_payment_race'");
  assert.equal(JSON.parse(marker.v).status, "done");
  const replay = await whopEvent(JSON.parse(raw), "msg_payment_race_replay");
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replay, true);
  assert.equal(replay.body.payment, true);
  assert.equal(replay.body.created, false);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM audit WHERE event = 'PRO_GRANTED'").n, 1);
});

test("a failed webhook releases its claim so the same delivery can retry", async () => {
  env.WHOP_PLAN_PRO = "plan_webhook_retry";
  const unit = await createUnit(env, { firm_name: "Webhook Retry", email: "webhook-retry@example.test", desk: "customs_ip", country_code: "ZA" });
  const originalPrepare = env.DB.prepare.bind(env.DB);
  let fail = true;
  env.DB.prepare = (sql) => {
    const statement = originalPrepare(sql);
    if (fail && sql.startsWith("UPDATE units SET plan = ?, licence_key")) return { bind: () => ({ run: async () => { throw new Error("simulated D1 failure"); } }) };
    return statement;
  };
  const event = { type: "payment.succeeded", data: { id: "pay_webhook_retry", plan_id: "plan_webhook_retry", user: { email: unit.email } } };
  const failed = await whopEvent(event, "msg_webhook_retry");
  assert.equal(failed.status, 500);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM settings WHERE k LIKE 'webhook_claim:%'").n, 0);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM settings WHERE k LIKE 'webhook_payment:%'").n, 0);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM webhooks").n, 0);
  fail = false;
  const retried = await whopEvent(event, "msg_webhook_retry");
  assert.equal(retried.status, 200);
  assert.equal(retried.body.plan, "pro");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "pro");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM audit WHERE event = 'PRO_GRANTED'").n, 1);
  env.DB.prepare = originalPrepare;
});

test("daily quota consumption is atomic under concurrency", async () => {
  const results = await Promise.all(Array.from({ length: 20 }, () => meterTake(env.DB, "race", 5)));
  assert.equal(results.filter(Boolean).length, 5);
  assert.equal(await meterGet(env.DB, "race"), 5);
});

test("subscription webhooks store the purchased tier, not always Pro", async () => {
  for (const product of ["pro", "bid_desk", "complete"]) {
    const email = `${product}@example.test`;
    const unit = await createUnit(env, { firm_name: product, email, desk: "customs_ip", country_code: "ZA" });
    const result = await whop(product, email, `hook-${product}`);
    assert.equal(result.status, 200, product);
    assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, product, product);
    if (product !== "pro") assert.equal(env.DB.one("SELECT product FROM orders WHERE email = ?", email).product, product);
  }
});

test("an unidentified webhook cannot default to Pro after plan IDs are configured", async () => {
  env.WHOP_PLAN_PRO = "plan-pro";
  env.WHOP_PLAN_COMPLETE = "plan-complete";
  const unit = await createUnit(env, { firm_name: "Unknown Product", email: "unknown-product@example.test", desk: "customs_ip", country_code: "ZA" });
  for (const [id, data] of [["unknown-product", { id: "pay-unknown-product", plan_id: "plan-not-configured", user: { email: unit.email } }], ["missing-product", { id: "pay-missing-product", user: { email: unit.email } }]]) {
    const result = await whopEvent({ type: "payment.succeeded", data }, id);
    assert.equal(result.status, 200);
    assert.equal(result.body.ignored, "plan");
    assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
  }
});

test("current v1 payment variant_id and customer_email activate the configured product", async () => {
  env.WHOP_PLAN_PRO = "plan_current_pro";
  env.WHOP_PLAN_COMPLETE = "plan_current_complete";
  const unit = await createUnit(env, { firm_name: "Current Payload", email: "current-payment@example.test", desk: "customs_ip", country_code: "ZA" });
  const result = await whopEvent({ type: "payment.succeeded", data: { id: "pay_current_v1", variant_id: "plan_current_pro", customer_email: unit.email, line_items: [{ variant_id: "plan_current_pro" }], metadata: {}, user: { id: "user_without_email" } } }, "current-v1-payment");
  assert.equal(result.status, 200);
  assert.equal(result.body.plan, "pro");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "pro");
});

test("membership.updated maps access status and uses the real current_period_end", async () => {
  env.WHOP_PLAN_COMPLETE = "plan_current_complete";
  const unit = await createUnit(env, { firm_name: "Membership Update", email: "membership-update@example.test", desk: "customs_ip", country_code: "ZA" });
  const periodEnd = new Date(Date.now() + 12 * 864e5).toISOString();
  const base = { variant_id: "plan_current_complete", metadata: { unit_id: unit.unit_id }, current_period_end: periodEnd };
  const pending = await whopEvent({ type: "membership.updated", data: { id: "mem_current", status: "past_due", ...base } }, "membership-past-due");
  assert.equal(pending.body.ignored, "membership.updated");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
  const active = await whopEvent({ type: "membership.updated", data: { id: "mem_current", status: "active", ...base } }, "membership-active");
  assert.equal(active.body.plan, "complete");
  const row = env.DB.one("SELECT plan, licence_expires FROM units WHERE unit_id = ?", unit.unit_id);
  assert.equal(row.plan, "complete");
  assert.equal(row.licence_expires, periodEnd);
  const cancelled = await whopEvent({ type: "membership.updated", data: { id: "mem_current", status: "canceled", ...base } }, "membership-cancelled");
  assert.equal(cancelled.body.downgraded, 1);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
});

test("current membership IDs renew and cancel the original purchase without an email in the update", async () => {
  env.WHOP_PLAN_PRO = "plan_identity_pro";
  const unit = await createUnit(env, { firm_name: "Identity Mapping", email: "identity@example.test", desk: "customs_ip", country_code: "ZA" });
  const paid = await whopEvent({ type: "payment.succeeded", data: {
    id: "pay_identity", variant_id: "plan_identity_pro", customer_email: unit.email,
    membership_id: "mem_identity", member_id: "mber_identity", user: { id: "user_identity" },
  } }, "identity-payment");
  assert.equal(paid.body.plan, "pro");
  const periodEnd = new Date(Date.now() + 12 * 864e5).toISOString();
  const active = await whopEvent({ type: "membership.updated", data: {
    id: "mem_identity", variant_id: "plan_identity_pro", member_id: "mber_identity", user_id: "user_identity",
    status: "active", current_period_end: periodEnd, updated_at: new Date().toISOString(),
  } }, "identity-active");
  assert.equal(active.body.plan, "pro");
  assert.equal(env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires, periodEnd);
  const cancelled = await whopEvent({ type: "membership.updated", data: {
    id: "mem_identity", variant_id: "plan_identity_pro", member_id: "mber_identity", user_id: "user_identity", status: "canceled",
  } }, "identity-cancelled");
  assert.equal(cancelled.body.downgraded, true);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
});

test("a renewal payment extends a fallback expiry instead of being mistaken for a replay", async () => {
  env.WHOP_PLAN_PRO = "plan_renewal_pro";
  const unit = await createUnit(env, { firm_name: "Renewal", email: "renewal@example.test", desk: "customs_ip", country_code: "ZA" });
  const payment = (id) => whopEvent({ type: "payment.succeeded", data: {
    id, variant_id: "plan_renewal_pro", customer_email: unit.email, membership_id: "mem_renewal",
  } }, `webhook-${id}`);
  const first = await payment("pay_renewal_1");
  assert.equal(first.body.plan, "pro");
  const firstExpiry = Date.parse(env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires);
  const second = await payment("pay_renewal_2");
  assert.equal(second.body.plan, "pro");
  assert.notEqual(second.body.already, true);
  const secondExpiry = Date.parse(env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires);
  assert.ok(secondExpiry >= firstExpiry + 34 * 864e5, `renewal should extend the paid period: ${firstExpiry} -> ${secondExpiry}`);
});

test("a newer neutral membership state blocks an older active delivery", async () => {
  env.WHOP_PLAN_PRO = "plan_ordered_pro";
  const unit = await createUnit(env, { firm_name: "Ordered Membership", email: "ordered@example.test", desk: "customs_ip", country_code: "ZA" });
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_ordered", variant_id: "plan_ordered_pro", customer_email: unit.email, membership_id: "mem_ordered" } }, "ordered-payment");
  const before = env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires;
  const newer = new Date(Date.now() + 2000).toISOString();
  const older = new Date(Date.now() + 1000).toISOString();
  const neutral = await whopEvent({ type: "membership.updated", data: {
    id: "mem_ordered", variant_id: "plan_ordered_pro", status: "past_due", updated_at: newer,
  } }, "ordered-newer-neutral");
  assert.equal(neutral.body.ignored, "membership.updated");
  const stale = await whopEvent({ type: "membership.updated", data: {
    id: "mem_ordered", variant_id: "plan_ordered_pro", status: "active", updated_at: older,
    current_period_end: new Date(Date.now() + 10 * 864e5).toISOString(),
  } }, "ordered-older-active");
  assert.equal(stale.body.ignored, "stale membership.updated");
  assert.equal(env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires, before);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "pro");
});

test("membership grace, metadata-only updates and period-end cancellation preserve the correct access", async () => {
  env.WHOP_PLAN_PRO = "plan_lifecycle_pro";
  const unit = await createUnit(env, { firm_name: "Lifecycle", email: "lifecycle@example.test", desk: "customs_ip", country_code: "ZA" });
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_lifecycle", variant_id: "plan_lifecycle_pro", customer_email: unit.email, membership_id: "mem_lifecycle" } }, "lifecycle-payment");
  const paid = env.DB.one("SELECT plan, licence_expires FROM units WHERE unit_id = ?", unit.unit_id);
  const later = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
  const pastDue = await whopEvent({ type: "membership.updated", data: {
    id: "mem_lifecycle", variant_id: "plan_lifecycle_pro", status: "past_due", updated_at: later(1),
  } }, "lifecycle-past-due");
  assert.equal(pastDue.body.ignored, "membership.updated");
  assert.deepEqual(env.DB.one("SELECT plan, licence_expires FROM units WHERE unit_id = ?", unit.unit_id), paid, "past_due is a grace state, not an immediate cancellation");
  const metadata = await whopEvent({ type: "membership.updated", data: {
    id: "mem_lifecycle", variant_id: "plan_lifecycle_pro", status: "active", metadata: { note: "metadata only" }, updated_at: later(2),
  } }, "lifecycle-metadata");
  assert.equal(metadata.body.already, true);
  assert.deepEqual(env.DB.one("SELECT plan, licence_expires FROM units WHERE unit_id = ?", unit.unit_id), paid, "metadata alone cannot shorten a paid expiry");
  const periodEnd = new Date(Date.now() + 12 * 864e5).toISOString();
  const scheduled = await whopEvent({ type: "membership.updated", data: {
    id: "mem_lifecycle", variant_id: "plan_lifecycle_pro", status: "active", cancel_at_period_end: true,
    current_period_end: periodEnd, updated_at: later(3),
  } }, "lifecycle-scheduled");
  assert.equal(scheduled.body.plan, "pro");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "pro");
  assert.equal(env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires, periodEnd);
  const immediate = await whopEvent({ type: "membership.updated", data: {
    id: "mem_lifecycle", variant_id: "plan_lifecycle_pro", status: "canceled", cancel_at_period_end: false, updated_at: later(4),
  } }, "lifecycle-immediate");
  assert.equal(immediate.body.downgraded, true);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
});

test("cancel_at_period_end_changed uses authoritative period end and expired ends access", async () => {
  env.WHOP_PLAN_PRO = "plan_cancel_event_pro";
  const unit = await createUnit(env, { firm_name: "Cancel Event", email: "cancel-event@example.test", desk: "customs_ip", country_code: "ZA" });
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_cancel_event", variant_id: "plan_cancel_event_pro", customer_email: unit.email, membership_id: "mem_cancel_event" } }, "cancel-event-payment");
  const periodEnd = new Date(Date.now() + 10 * 864e5).toISOString();
  const scheduled = await whopEvent({ type: "membership.cancel_at_period_end_changed", data: {
    id: "mem_cancel_event", variant_id: "plan_cancel_event_pro", status: "active", cancel_at_period_end: true, current_period_end: periodEnd,
  } }, "cancel-event-scheduled");
  assert.equal(scheduled.body.plan, "pro");
  assert.equal(env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires, periodEnd, "an explicit period end must replace the fallback even without updated_at");
  const paused = await whopEvent({ type: "membership.updated", data: {
    id: "mem_cancel_event", variant_id: "plan_cancel_event_pro", status: "paused", updated_at: new Date(Date.now() + 1000).toISOString(),
  } }, "cancel-event-paused");
  assert.equal(paused.body.ignored, "membership.updated");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "pro");
  assert.equal(env.DB.one("SELECT licence_expires FROM units WHERE unit_id = ?", unit.unit_id).licence_expires, periodEnd);
  const expired = await whopEvent({ type: "membership.updated", data: {
    id: "mem_cancel_event", variant_id: "plan_cancel_event_pro", status: "expired", updated_at: new Date(Date.now() + 2000).toISOString(),
  } }, "cancel-event-expired");
  assert.equal(expired.body.downgraded, true);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
});

test("past-due cancellation at period end ends access immediately", async () => {
  env.WHOP_PLAN_PRO = "plan_past_due_cancel";
  const unit = await createUnit(env, { firm_name: "Past Due Cancel", email: "past-due-cancel@example.test", desk: "customs_ip", country_code: "ZA" });
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_past_due_cancel", variant_id: "plan_past_due_cancel", customer_email: unit.email, membership_id: "mem_past_due_cancel" } }, "past-due-cancel-payment");
  const result = await whopEvent({ type: "membership.updated", data: {
    id: "mem_past_due_cancel", variant_id: "plan_past_due_cancel", status: "past_due", cancel_at_period_end: true,
    current_period_end: new Date(Date.now() + 12 * 864e5).toISOString(), updated_at: new Date(Date.now() + 1000).toISOString(),
  } }, "past-due-cancel-update");
  assert.equal(result.body.downgraded, true);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
});

test("a newer invalid membership event blocks an older active delivery", async () => {
  env.WHOP_PLAN_PRO = "plan_invalid_order";
  const unit = await createUnit(env, { firm_name: "Invalid Order", email: "invalid-order@example.test", desk: "customs_ip", country_code: "ZA" });
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_invalid_order", variant_id: "plan_invalid_order", customer_email: unit.email, membership_id: "mem_invalid_order" } }, "invalid-order-payment");
  const newer = new Date(Date.now() + 2000).toISOString();
  const older = new Date(Date.now() + 1000).toISOString();
  const invalid = await whopEvent({ type: "membership.went_invalid", data: {
    id: "mem_invalid_order", variant_id: "plan_invalid_order", status: "canceled", updated_at: newer,
  } }, "invalid-order-newer");
  assert.equal(invalid.body.downgraded, true);
  const stale = await whopEvent({ type: "membership.updated", data: {
    id: "mem_invalid_order", variant_id: "plan_invalid_order", status: "active", updated_at: older,
    current_period_end: new Date(Date.now() + 10 * 864e5).toISOString(),
  } }, "invalid-order-older");
  assert.equal(stale.body.ignored, "stale membership.updated");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
});

test("official dispute statuses stay open until a final lost or prevented reversal", async () => {
  env.WHOP_PLAN_MEMO = "plan_dispute_memo";
  const makeOrder = async (name) => {
    const email = `${name}@example.test`;
    const paid = await whopEvent({ type: "payment.succeeded", data: { id: `pay_${name}`, variant_id: "plan_dispute_memo", customer_email: email } }, `${name}-payment`);
    assert.equal(paid.body.created, true);
    return email;
  };
  const dispute = (name, id, status, email) => whopEvent({ type: id.endsWith("created") ? "dispute.created" : "dispute.updated", data: {
    id: `dspt_${name}`, status, buyer: { email }, line_items: [{ variant_id: "plan_dispute_memo" }], payment: { id: `pay_${name}` },
  } }, id);
  const openEmail = await makeOrder("open");
  assert.equal((await dispute("open", "open-created", "needs_response", openEmail)).body.final, false);
  assert.equal((await dispute("open", "open-review", "under_review", openEmail)).body.final, false);
  assert.equal((await dispute("open", "open-won", "won", openEmail)).body.final, false);
  assert.notEqual(env.DB.one("SELECT status FROM orders WHERE email = ?", openEmail).status, "refunded");
  assert.equal((await dispute("open", "open-lost", "lost", openEmail)).body.refunded, true);
  assert.equal(env.DB.one("SELECT status FROM orders WHERE email = ?", openEmail).status, "refunded");
  const preventedEmail = await makeOrder("prevented");
  assert.equal((await dispute("prevented", "prevented-created", "needs_response", preventedEmail)).body.final, false);
  assert.equal((await dispute("prevented", "prevented-final", "prevented", preventedEmail)).body.refunded, true);
  assert.equal(env.DB.one("SELECT status FROM orders WHERE email = ?", preventedEmail).status, "refunded");
});

test("a reversal cannot close an order for a different customer email", async () => {
  env.WHOP_PLAN_MEMO = "plan_mismatch_memo";
  const email = "rightful@example.test";
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_mismatch_memo", variant_id: "plan_mismatch_memo", customer_email: email } }, "mismatch-payment");
  const before = env.DB.one("SELECT status FROM orders WHERE email = ?", email).status;
  await env.DB.prepare("DELETE FROM whop_identities").run(); // orders created before identity learning still need the same guard
  const result = await whopEvent({ type: "refund.created", data: { id: "rf_mismatch", status: "succeeded", payment: { id: "pay_mismatch_memo" }, user: { email: "other@example.test" } } }, "mismatch-refund");
  assert.equal(result.body.ignored, "customer mismatch");
  assert.equal(env.DB.one("SELECT status FROM orders WHERE email = ?", email).status, before);
  assert.equal(env.DB.one("SELECT order_id FROM payment_reversals WHERE reversal_id = 'rf_mismatch'").order_id, "");
});

test("pending refunds and open disputes never revoke a subscription", async () => {
  env.WHOP_PLAN_PRO = "plan_pending_pro";
  env.WHOP_PLAN_BID_DESK = "plan_pending_bid";
  const pro = await createUnit(env, { firm_name: "Pending Refund", email: "pending-refund@example.test", desk: "customs_ip", country_code: "ZA" });
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_pending_refund", variant_id: "plan_pending_pro", customer_email: pro.email, membership_id: "mem_pending_refund" } }, "pending-refund-payment");
  const pending = await whopEvent({ type: "refund.created", data: { id: "rf_pending", status: "pending", amount: 49, payment: {
    id: "pay_pending_refund", variant_id: "plan_pending_pro", customer_email: pro.email, membership: { id: "mem_pending_refund", status: "active" },
  } } }, "pending-refund");
  assert.equal(pending.status, 200);
  assert.equal(pending.body.final, false);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", pro.unit_id).plan, "pro");
  assert.equal(env.DB.one("SELECT status FROM payment_reversals WHERE reversal_id = 'rf_pending'").status, "pending");

  const bid = await createUnit(env, { firm_name: "Open Dispute", email: "open-dispute@example.test", desk: "customs_ip", country_code: "ZA" });
  await whopEvent({ type: "payment.succeeded", data: { id: "pay_open_dispute", variant_id: "plan_pending_bid", customer_email: bid.email, membership_id: "mem_open_dispute" } }, "open-dispute-payment");
  const dispute = await whopEvent({ type: "dispute.created", data: {
    id: "dspt_open", status: "needs_response", variant_id: "plan_pending_bid", buyer: { email: bid.email, member_id: "mber_open_dispute" },
    payment: { id: "pay_open_dispute" },
  } }, "open-dispute");
  assert.equal(dispute.status, 200);
  assert.equal(dispute.body.final, false);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", bid.unit_id).plan, "bid_desk");
  assert.notEqual(env.DB.one("SELECT status FROM orders WHERE email = ?", bid.email).status, "refunded");
  assert.equal(env.DB.one("SELECT status FROM payment_reversals WHERE reversal_id = 'dspt_open'").status, "needs_response");
});

test("a final refund is durable while an active membership keeps access until membership cancellation", async () => {
  env.WHOP_PLAN_BID_DESK = "plan_current_bid_desk";
  const unit = await createUnit(env, { firm_name: "Refund Payload", email: "refund-payload@example.test", desk: "customs_ip", country_code: "ZA" });
  const paid = await whopEvent({ type: "payment.succeeded", data: {
    id: "pay_subscription_refund", variant_id: "plan_current_bid_desk", customer_email: unit.email,
    membership_id: "mem_subscription_refund", member_id: "mber_subscription_refund", user: { id: "user_subscription_refund" },
  } }, "subscription-refund-payment");
  assert.equal(paid.body.plan, "bid_desk");
  const refunded = await whopEvent({ type: "refund.created", data: { id: "rf_subscription_refund", status: "succeeded", amount: 190, currency: "usd", payment: {
    id: "pay_subscription_refund", variant_id: "plan_current_bid_desk", customer_email: unit.email,
    membership: { id: "mem_subscription_refund", status: "active" }, user: { id: "user_subscription_refund" },
  } } }, "subscription-refund");
  assert.equal(refunded.body.final, true);
  assert.equal(refunded.body.access_unchanged, true);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "bid_desk");
  assert.notEqual(env.DB.one("SELECT status FROM orders WHERE email = ?", unit.email).status, "refunded");
  assert.equal(env.DB.one("SELECT status FROM payment_reversals WHERE reversal_id = 'rf_subscription_refund'").status, "succeeded");

  const cancelled = await whopEvent({ type: "membership.updated", data: {
    id: "mem_subscription_refund", variant_id: "plan_current_bid_desk", member_id: "mber_subscription_refund", user_id: "user_subscription_refund", status: "canceled",
  } }, "subscription-refund-membership-cancelled");
  assert.equal(cancelled.body.downgraded, 1);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "free");
  assert.equal(env.DB.one("SELECT status FROM orders WHERE email = ?", unit.email).status, "refunded");
});

test("an unmatched reversal never falls through to the legacy Pro path", async () => {
  const unit = await createUnit(env, { firm_name: "Unmatched Reversal", email: "unmatched-reversal@example.test", desk: "customs_ip", country_code: "ZA" });
  await env.DB.prepare("UPDATE units SET plan = 'pro' WHERE unit_id = ?").bind(unit.unit_id).run();
  const result = await whopEvent({ type: "refund.created", data: { id: "rf_unmatched", payment: { id: "pay_not_stored" } } }, "unmatched-reversal");
  assert.equal(result.body.ignored, "plan");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "pro");
});

test("Complete covers every existing desk for the customer", async () => {
  const email = "complete-all@example.test";
  const first = await createUnit(env, { firm_name: "First", email, desk: "customs_ip", country_code: "ZA" });
  const second = await createUnit(env, { firm_name: "Second", email, desk: "dmc_b2b", country_code: "ZA" });
  await whop("complete", email, "complete-all", "payment.succeeded", { metadata: { deskos_product: "complete", unit_id: first.unit_id } });
  assert.deepEqual(env.DB.rows("SELECT unit_id, plan FROM units WHERE email = ? ORDER BY unit_id", email).map((r) => [r.unit_id, r.plan]), [[first.unit_id, "complete"], [second.unit_id, "complete"]].sort((a, b) => a[0].localeCompare(b[0])));
});

test("a pending Complete purchase applies to current and future desks until cancelled", async () => {
  const email = "pending-complete@example.test";
  await whop("complete", email, "pending-complete");
  const first = await createUnit(env, { firm_name: "First", email, desk: "customs_ip", country_code: "ZA" });
  const second = await createUnit(env, { firm_name: "Second", email, desk: "dmc_b2b", country_code: "ZA" });
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", first.unit_id).plan, "complete");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", second.unit_id).plan, "complete");
  await whop("complete", email, "pending-complete-off", "membership.went_invalid");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", first.unit_id).plan, "free");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", second.unit_id).plan, "free");
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM settings WHERE k = ?", `pending_pro:${email}`).n, 0);
});

test("webhook metadata cannot attach one customer's purchase to another customer's desk", async () => {
  const first = await createUnit(env, { firm_name: "First Customer", email: "first-customer@example.test", desk: "customs_ip", country_code: "ZA" });
  const second = await createUnit(env, { firm_name: "Second Customer", email: "second-customer@example.test", desk: "customs_ip", country_code: "ZA" });
  const result = await whop("pro", second.email, "customer-mismatch", "payment.succeeded", { metadata: { deskos_product: "pro", unit_id: first.unit_id } });
  assert.equal(result.body.ignored, "customer mismatch");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", first.unit_id).plan, "free");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", second.unit_id).plan, "free");
});

test("a lower-tier cancellation or licence key cannot downgrade Complete", async () => {
  const unit = await createUnit(env, { firm_name: "Higher Tier", email: "higher@example.test", desk: "customs_ip", country_code: "ZA" });
  const expires = new Date(Date.now() + 60 * 864e5).toISOString();
  await env.DB.prepare("UPDATE units SET plan = 'complete', licence_expires = ? WHERE unit_id = ?").bind(expires, unit.unit_id).run();
  await whop("pro", unit.email, "lower-cancel", "membership.went_invalid");
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "complete");
  const cookie = await openDesk(unit);
  const key = await signLicence(env.DESKOS_LICENSE_SECRET, unit.unit_id, "pro", expires);
  const applied = await deskPost(unit, cookie, "licence", { key });
  assert.equal(applied.status, 200);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "complete");
});

test("a Complete licence key activates Complete and paid expiry covers every tier", async () => {
  const unit = await createUnit(env, { firm_name: "Licence Tier", email: "licence-tier@example.test", desk: "customs_ip", country_code: "ZA" });
  const cookie = await openDesk(unit);
  const future = new Date(Date.now() + 60 * 864e5).toISOString();
  const key = await signLicence(env.DESKOS_LICENSE_SECRET, unit.unit_id, "complete", future);
  assert.equal((await deskPost(unit, cookie, "licence", { key })).status, 200);
  assert.equal(env.DB.one("SELECT plan FROM units WHERE unit_id = ?", unit.unit_id).plan, "complete");
  await env.DB.prepare("UPDATE units SET licence_expires = ? WHERE unit_id = ?").bind(new Date(Date.now() - 1000).toISOString(), unit.unit_id).run();
  await dailyCycle(env);
  const expired = env.DB.one("SELECT plan, licence_key, licence_expires FROM units WHERE unit_id = ?", unit.unit_id);
  assert.equal(expired.plan, "free");
  assert.equal(expired.licence_key, "");
  assert.equal(expired.licence_expires, "");
});

test("unit views expose expiry and entitlements for every paid tier", async () => {
  const unit = await createUnit(env, { firm_name: "Caps", email: "caps@example.test", desk: "customs_ip", country_code: "ZA" });
  const expires = new Date(Date.now() + 60 * 864e5).toISOString();
  for (const plan of ["pro", "bid_desk", "complete"]) {
    const view = unitView({ ...unit, plan, licence_expires: expires });
    assert.equal(view.licence_expires, expires, plan);
    assert.equal(view.paid, true, plan);
    for (const cap of ["awards_year", "csv_export", "digest", "keyword_sources", "regions_all", "sources_choose"]) assert.equal(view.caps[cap], true, `${plan} ${cap}`);
  }
  const free = unitView({ ...unit, plan: "free", licence_expires: "" });
  assert.equal(free.licence_expires, "");
  assert.equal(free.caps.csv_export, false);
  assert.equal(free.caps.digest, false);
});

test("desk checkout links only offer strictly higher tiers", async () => {
  env.WHOP_URL_PRO = "https://whop.test/pro";
  env.WHOP_URL_BID_DESK = "https://whop.test/bid-desk";
  env.WHOP_URL_COMPLETE = "https://whop.test/complete";
  const expected = { free: ["pro", "bid_desk", "complete"], pro: ["bid_desk", "complete"], bid_desk: ["complete"], complete: [] };
  for (const [plan, upgrades] of Object.entries(expected)) {
    const unit = await createUnit(env, { firm_name: `Upgrade ${plan}`, email: `upgrade-${plan}@example.test`, desk: "customs_ip", country_code: "ZA" });
    await env.DB.prepare("UPDATE units SET plan = ?, licence_expires = ? WHERE unit_id = ?").bind(plan, new Date(Date.now() + 60 * 864e5).toISOString(), unit.unit_id).run();
    const cookie = await openDesk(unit);
    const response = await call(`/os/${unit.unit_id}`, { headers: { Cookie: cookie } });
    assert.equal(response.status, 200, plan);
    const html = await response.text();
    const raw = html.match(/<script type="application\/json" id="page-data">([\s\S]*?)<\/script>/);
    assert.ok(raw, `${plan} page data`);
    const data = JSON.parse(raw[1]);
    assert.deepEqual(data.upgrade.map((item) => item.id), upgrades, plan);
  }
});

test("Complete creates a working order page and intake instead of crashing", async () => {
  const email = "complete-intake@example.test";
  await createUnit(env, { firm_name: "Complete Intake", email, desk: "customs_ip", country_code: "ZA" });
  await whop("complete", email, "complete-intake");
  const order = env.DB.one("SELECT * FROM orders WHERE email = ?", email);
  assert.ok(order, "Complete creates its service order");
  assert.equal(order.product, "complete");
  const link = new URL(await orderLink(env, order));
  const page = await call(link.pathname + link.search);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /name="countries"/);
  assert.match(html, /name="times"/);
  const intake = await call(link.pathname + "/intake", { method: "POST", headers: { "X-Requested-With": "deskos-site", "Content-Type": "application/json" }, body: JSON.stringify({ t: link.searchParams.get("t"), firm: "Complete Intake", countries: "South Africa", sectors: "Consulting and training", size: "Micro", proof: "Two similar projects", avoid: "None", contact: "email", times: "Tuesday 10:00 SAST", channel: "Video", goal: "Configure all desks" }) });
  assert.equal(intake.status, 200, await intake.text());
  assert.equal(env.DB.one("SELECT status FROM orders WHERE order_id = ?", order.order_id).status, "intake");
});
