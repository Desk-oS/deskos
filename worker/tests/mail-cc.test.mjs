import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";
import * as mail from "../src/mail.js";
import { ensureOutboxCc } from "../migrate-schema.mjs";
import { armMail, ctx, makeEnv, mimeText, req } from "./helpers.mjs";

async function call(env, path, init = {}, c = ctx()) {
  const response = await worker.fetch(req(path, init), env, c);
  await c.done();
  return response;
}

const signup = (email) => ({
  method: "POST",
  headers: { "X-Requested-With": "deskos-site", "Content-Type": "application/json" },
  body: JSON.stringify({ firm_name: "Example Firm", email, desk: "customs_ip", country_code: "CO" }),
});

const allowCc = (env, primary, cc) => env.DB.prepare("INSERT INTO settings (k, v, updated_at) VALUES (?, ?, ?)")
  .bind(`desk_cc_once:${primary}`, cc, new Date().toISOString()).run();

test("migration adds cc_email once to a real old SQLite outbox and preserves existing rows", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, to_email TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '', ref TEXT, status TEXT NOT NULL DEFAULT 'queued', lane TEXT, attempts INTEGER NOT NULL DEFAULT 0, error TEXT, message_id TEXT, created_at TEXT NOT NULL DEFAULT '', sent_at TEXT)");
  db.prepare("INSERT INTO outbox (to_email) VALUES (?)").run("old@example.com");
  const commands = [];
  const run = (args) => {
    const command = args[args.indexOf("--command") + 1];
    commands.push(command);
    if (command.startsWith("PRAGMA")) return JSON.stringify([{ results: db.prepare(command).all().map((r) => ({ ...r })) }]);
    if (command.startsWith("ALTER TABLE")) { db.exec(command); return JSON.stringify([{ results: [], success: true }]); }
    throw new Error("unexpected command");
  };
  assert.equal(ensureOutboxCc(run).changed, true);
  assert.equal(ensureOutboxCc(run).changed, false);
  assert.equal(commands.filter((c) => c.startsWith("ALTER TABLE")).length, 1);
  const old = db.prepare("SELECT to_email, cc_email FROM outbox").get();
  assert.equal(old.to_email, "old@example.com");
  assert.equal(old.cc_email, "");
  assert.deepEqual(ensureOutboxCc(() => JSON.stringify([{ results: [] }])), { changed: false, reason: "outbox missing; schema.sql will create it" });
});

test("MIME carries one validated Cc header and rejects header injection", () => {
  const base = { from: "box@gmail.test", fromName: "Bidfold", to: "info@example.com", subject: "Your desk", text: "Private link" };
  const mime = mail.buildMime({ ...base, cc: "francis@example.com" });
  assert.match(mime, /\r\nTo: info@example\.com\r\nCc: francis@example\.com\r\n/);
  assert.equal((mime.match(/^Cc:/gm) || []).length, 1);
  assert.doesNotMatch(mail.buildMime(base), /^Cc:/m);
  assert.throws(() => mail.buildMime({ ...base, cc: "francis@example.com\r\nBcc: attacker@example.com" }), /Invalid email/);
});

function smtpHarness(replies) {
  const writes = [];
  const connection = {
    write: async (data) => { writes.push(String(data)); },
    readText: async () => { if (!replies.length) throw new Error("no scripted SMTP reply"); return replies.shift(); },
  };
  return { connection, writes };
}

test("SMTP envelope issues RCPT TO for both To and Cc before DATA", async () => {
  const { connection, writes } = smtpHarness(["250 mail", "250 to", "250 cc", "354 data", "250 queued"]);
  const session = new mail.SmtpSession(connection, []);
  await session.send("box@gmail.test", "info@example.com", "Subject: desk\r\n\r\nbody", "francis@example.com");
  assert.deepEqual(writes.filter((w) => w.startsWith("RCPT TO:")), ["RCPT TO:<info@example.com>\r\n", "RCPT TO:<francis@example.com>\r\n"]);
  assert.ok(writes.some((w) => w.startsWith("DATA")));
});

test("SMTP identifies a rejected Cc recipient and never sends DATA", async () => {
  const { connection, writes } = smtpHarness(["250 mail", "250 to", "550 no such user", "250 rset"]);
  const session = new mail.SmtpSession(connection, []);
  await assert.rejects(
    session.send("box@gmail.test", "info@example.com", "Subject: desk\r\n\r\nbody", "francis@example.com"),
    (error) => { assert.equal(error.failure, "recipient"); assert.equal(error.recipient, "francis@example.com"); return true; },
  );
  assert.equal(writes.some((w) => w.startsWith("DATA")), false);
});

test("enqueue stores Cc and fails closed for suppression, duplicates, and cold outreach", async () => {
  const env = makeEnv();
  const id = await mail.enqueue(env, { to: "info@example.com", cc: "francis@example.com", subject: "s", body: "b", kind: "welcome", ref: "u" });
  assert.ok(id);
  assert.equal(env.DB.one("SELECT cc_email FROM outbox WHERE id = ?", id).cc_email, "francis@example.com");
  await env.DB.prepare("INSERT INTO mail_suppress (email, reason, at) VALUES (?, 'bounced', ?)").bind("francis@example.com", new Date().toISOString()).run();
  assert.equal(await mail.enqueue(env, { to: "other@example.com", cc: "francis@example.com", subject: "s", body: "b", kind: "welcome" }), null);
  assert.equal(await mail.enqueue(env, { to: "info@example.com", cc: "info@example.com", subject: "s", body: "b", kind: "welcome" }), null);
  assert.equal(await mail.enqueue(env, { to: "cold@example.com", cc: "copy@example.com", subject: "s", body: "b", kind: "first" }), null);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM outbox").n, 1);
});

test("owner-allowlisted signup sends a real Cc once, consumes the mapping, and never exposes the link in JSON", async () => {
  const env = makeEnv();
  const sent = armMail(env);
  await allowCc(env, "info@example.com", "francis@example.com");
  const first = await call(env, "/start", signup("info@example.com"));
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.ok, true);
  assert.doesNotMatch(JSON.stringify(body), /\/os\/|francis@example\.com/);
  const unit = env.DB.one("SELECT * FROM units WHERE email = 'info@example.com'");
  const row = env.DB.one("SELECT * FROM outbox WHERE to_email = 'info@example.com'");
  assert.equal(row.cc_email, "francis@example.com");
  assert.equal(row.status, "sent");
  assert.equal(env.DB.one("SELECT * FROM settings WHERE k = 'desk_cc_once:info@example.com'"), null);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "info@example.com");
  assert.equal(sent[0].cc, "francis@example.com");
  assert.match(sent[0].mime, /\r\nCc: francis@example\.com\r\n/);
  assert.match(mimeText(sent[0].mime), new RegExp(unit.unit_id));

  const second = await call(env, "/start", signup("info@example.com"));
  assert.equal(second.status, 200);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].cc, "");
  assert.doesNotMatch(sent[1].mime, /^Cc:/m);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM outbox WHERE cc_email != ''").n, 1);
});

test("suppressed Cc blocks the whole send, returns a retryable error, and restores the mapping for retry", async () => {
  const env = makeEnv();
  const sent = armMail(env);
  await allowCc(env, "info@example.com", "francis@example.com");
  await env.DB.prepare("INSERT INTO mail_suppress (email, reason, at) VALUES ('francis@example.com', 'bounced', ?)").bind(new Date().toISOString()).run();
  const first = await call(env, "/start", signup("info@example.com"));
  assert.equal(first.status, 503);
  assert.equal((await first.json()).ok, false);
  assert.ok(env.DB.one("SELECT * FROM units WHERE email = 'info@example.com'"));
  assert.equal(sent.length, 0);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM outbox").n, 0);
  assert.ok(env.DB.one("SELECT * FROM settings WHERE k = 'desk_cc_once:info@example.com'"));

  await env.DB.prepare("DELETE FROM mail_suppress WHERE email = 'francis@example.com'").run();
  const retry = await call(env, "/start", signup("info@example.com"));
  assert.equal(retry.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].cc, "francis@example.com");
  assert.equal(env.DB.one("SELECT * FROM settings WHERE k = 'desk_cc_once:info@example.com'"), null);
});

test("invalid owner mapping blocks the send and remains available for correction", async () => {
  const env = makeEnv();
  const sent = armMail(env);
  await allowCc(env, "info@example.com", "not-an-email");
  const first = await call(env, "/start", signup("info@example.com"));
  assert.equal(first.status, 503);
  assert.equal(sent.length, 0);
  assert.equal(env.DB.one("SELECT COUNT(*) AS n FROM outbox").n, 0);
  assert.equal(env.DB.one("SELECT v FROM settings WHERE k = 'desk_cc_once:info@example.com'").v, "not-an-email");
  await env.DB.prepare("UPDATE settings SET v = 'francis@example.com' WHERE k = 'desk_cc_once:info@example.com'").run();
  const retry = await call(env, "/start", signup("info@example.com"));
  assert.equal(retry.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].cc, "francis@example.com");
  assert.equal(env.DB.one("SELECT * FROM settings WHERE k = 'desk_cc_once:info@example.com'"), null);
});

test("lane caps count both recipients and never exceed a one-recipient remaining slot", async () => {
  const env = makeEnv();
  const sent = armMail(env);
  env.MAILBOXES = '[{"id":"gm1","host":"smtp.gmail.com","fromName":"Bidfold","cold":0,"transactional":1,"hourly":1}]';
  const id = await mail.enqueue(env, { to: "info@example.com", cc: "francis@example.com", subject: "s", body: "b", kind: "welcome" });
  assert.ok(id);
  assert.equal((await mail.processOutbox(env, { isBlocked: async () => false })).sent, 0);
  assert.equal(env.DB.one("SELECT status FROM outbox WHERE id = ?", id).status, "queued");
  assert.equal(sent.length, 0);

  env.MAILBOXES = '[{"id":"gm1","host":"smtp.gmail.com","fromName":"Bidfold","cold":0,"transactional":2,"hourly":2}]';
  assert.equal((await mail.processOutbox(env, { isBlocked: async () => false })).sent, 1);
  assert.equal(env.DB.one("SELECT status FROM outbox WHERE id = ?", id).status, "sent");
  const status = await mail.mailStatus(env);
  assert.equal(status.lanes[0].counts.tx, 2);
  assert.equal(status.lanes[0].counts.hour, 2);
});

test("a recipient failure suppresses the rejected Cc rather than the primary address", async () => {
  const env = makeEnv();
  armMail(env);
  env.MAIL_TEST_OPEN = async () => ({
    send: async () => { const error = new mail.SmtpError("recipient", 550, "no such user"); error.recipient = "francis@example.com"; throw error; },
    quit: async () => {},
  });
  const id = await mail.enqueue(env, { to: "info@example.com", cc: "francis@example.com", subject: "s", body: "b", kind: "welcome" });
  await mail.processOutbox(env, { isBlocked: async () => false });
  assert.equal(env.DB.one("SELECT status FROM outbox WHERE id = ?", id).status, "failed");
  assert.ok(env.DB.one("SELECT * FROM mail_suppress WHERE email = 'francis@example.com'"));
  assert.equal(env.DB.one("SELECT * FROM mail_suppress WHERE email = 'info@example.com'"), null);
});
