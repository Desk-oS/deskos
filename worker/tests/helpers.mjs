// Test helpers: a D1 stand-in on node:sqlite with the real schema.sql, an env builder, and a fetch mock.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA = fs.readFileSync(path.join(here, "..", "schema.sql"), "utf8");

class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Stmt(this.db, this.sql, args.map((a) => (typeof a === "boolean" ? (a ? 1 : 0) : a === undefined ? null : a))); }
  _s() { return this.db.prepare(this.sql); }
  async first(col) { const r = this._s().get(...this.args); const o = r ? { ...r } : null; return col && o ? o[col] : o; }
  async all() { return { results: this._s().all(...this.args).map((r) => ({ ...r })), meta: {} }; }
  async run() {
    if (/\breturning\b/i.test(this.sql)) { const rows = this._s().all(...this.args); return { results: rows.map((r) => ({ ...r })), meta: { changes: rows.length } }; }
    const r = this._s().run(...this.args);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  async exec() { return /^\s*(select|with)\b/i.test(this.sql) || /\breturning\b/i.test(this.sql) ? this.all() : this.run(); }
}

export class FakeD1 {
  constructor() { this.db = new DatabaseSync(":memory:"); this.db.exec(SCHEMA); this.db.exec(fs.readFileSync(path.join(here, "..", "migrations", "0001_coordination_suppression_outbox.sql"), "utf8")); this.queries = 0; }
  prepare(sql) { this.queries++; return new Stmt(this.db, sql); }
  async batch(stmts) {
    this.db.exec("BEGIN");
    try { const out = []; for (const s of stmts) out.push(await s.exec()); this.db.exec("COMMIT"); return out; }
    catch (er) { this.db.exec("ROLLBACK"); throw er; }
  }
  rows(sql, ...args) { return this.db.prepare(sql).all(...args).map((r) => ({ ...r })); }
  one(sql, ...args) { const r = this.db.prepare(sql).get(...args); return r ? { ...r } : null; }
}

export function makeEnv(over = {}) {
  return {
    DB: new FakeD1(),
    DESKOS_ADMIN_TOKEN: "admin-token-0123456789-abcdef",
    DESKOS_OWNER_PASSWORD: "owner-password-0123456789",
    DESKOS_LICENSE_SECRET: "licence-secret-0123456789-abcdef",
    PUBLIC_URL: "https://deskos.test",
    SUPPORT_EMAIL: "help@deskos.test",
    OUTREACH_START: "2020-01-01", // outreach v2 ramp at full (50/day) in tests unless a test sets it
    ...over,
  };
}

export function armMail(env, sent = []) {
  env.MAIL_COORDINATOR_TEST = async () => true; // synthetic coordination, never a Worker binding
  env.MAILBOXES = '[{"id":"gm1","host":"smtp.gmail.com","fromName":"DeskOS","cold":12,"transactional":40,"hourly":10}]';
  env.MAILBOX_GM1_USER = "box@gmail.test";
  env.MAILBOX_GM1_PASS = "abcdabcdabcdabcd";
  env.MAIL_TEST_OPEN = async () => ({ send: async (from, to, mime) => { sent.push({ from, to, mime }); }, quit: async () => {} });
  return sent;
}

export const ctx = () => { const p = []; return { waitUntil: (x) => p.push(x), done: () => Promise.all(p), p }; };

// fetch mock: routes = [[RegExp|string, (url, init) => Response | object]]
export function mockFetch(routes) {
  const calls = [];
  const fn = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push({ url, init });
    for (const [m, h] of routes) {
      if (typeof m === "string" ? url.startsWith(m) : m.test(url)) {
        const r = await h(url, init);
        return r instanceof Response ? r : new Response(JSON.stringify(r), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response("no mock for " + url, { status: 599 });
  };
  fn.calls = calls;
  return fn;
}

const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10) + "T00:00:00Z";
export function wbPayload() {
  return {
    total: 4,
    procnotices: [
      { id: "OP001", notice_type: "Request for Expression of Interest", noticedate: "28-Oct-2026", submission_deadline_date: inDays(12), project_ctry_code: "KE", project_ctry_name: "Kenya", bid_description: "ESIA consultant for rural water supply", contact_organization: "Ministry of Water", contact_email: "procurement@water.go.ke", contact_name: "Procurement Officer", procurement_method_name: "Quality And Cost-Based Selection" },
      { id: "OP002", notice_type: "Contract Award", noticedate: "27-Oct-2026", project_ctry_code: "KE", project_ctry_name: "Kenya", bid_description: "Awarded: road works" },
      { id: "OP003", notice_type: "Invitation for Bids", noticedate: "26-Oct-2026", submission_deadline_date: inDays(-3), project_ctry_code: "KE", project_ctry_name: "Kenya", bid_description: "Closed tender" },
      { id: "OP004", notice_type: "Invitation for Bids", noticedate: "26-Oct-2026", submission_deadline_date: inDays(20), project_ctry_code: "UG", project_ctry_name: "Uganda", bid_description: "Solar mini-grid supervision" },
    ],
  };
}

export function req(url, init = {}) {
  return new Request(url.startsWith("http") ? url : "https://deskos.test" + url, init);
}
export const adminHeaders = (env) => ({ "X-Bidfold-Admin-Token": env.DESKOS_ADMIN_TOKEN, "Content-Type": "application/json" });

export async function signWhop(secret, id, ts, body) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  return "v1," + btoa(String.fromCharCode(...mac));
}

// decoded text of a MIME message built by src/mail.js (headers + base64 body)
export function mimeText(m) {
  const head = m.slice(0, m.indexOf("\r\n\r\n"));
  const bd = /boundary="([^"]+)"/.exec(head);
  if (bd) { // multipart/mixed: headers + the text/plain part
    const part = m.split("--" + bd[1]).find((p) => /Content-Type: text\/plain/.test(p));
    const j = part.indexOf("\r\n\r\n");
    return head + "\n\n" + Buffer.from(part.slice(j + 4).replace(/\r\n/g, ""), "base64").toString("utf8");
  }
  const i = m.indexOf("\r\n\r\n");
  return m.slice(0, i) + "\n\n" + Buffer.from(m.slice(i + 4).replace(/\r\n/g, ""), "base64").toString("utf8");
}

// the attachments of a multipart message: [{ filename, bytes }]
export function mimeAttachments(m) {
  const bd = /boundary="([^"]+)"/.exec(m.slice(0, m.indexOf("\r\n\r\n")));
  if (!bd) return [];
  return m.split("--" + bd[1]).filter((p) => /Content-Disposition: attachment/.test(p)).map((p) => {
    const j = p.indexOf("\r\n\r\n");
    return { filename: (/filename="([^"]+)"/.exec(p) || [])[1], bytes: Buffer.from(p.slice(j + 4).replace(/\r\n|--$/g, ""), "base64") };
  });
}
