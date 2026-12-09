import { coordinationClient } from './coordination.js';
import { flushSuppressions, hasPendingSuppressions } from './suppression-sync.js';
import { mixedBody } from "./mixed.js";
// Bidfold mail over Gmail (2026-10-29): one personal Gmail with an app password, SMTPS 465.
// The AttestOS pattern (wire / SMTP / MIME / outbox / lanes), host-configurable.
//
// One box carries the first-touch outreach (kind "first": cold cap, List-Unsubscribe, postal footer)
// AND the buyer's own mail (desk link, licence key, daily digest).
//
// Lanes:   MAILBOXES = '[{"id":"gm1","host":"smtp.gmail.com","fromName":"Bidfold","cold":12,"transactional":40,"hourly":10}]'
//          secrets MAILBOX_<ID>_USER / MAILBOX_<ID>_PASS (a 16-character Google app password; needs 2-Step Verification)
// No lane armed = nothing is queued (every caller checks mailArmed()). Gmail allows ~500 recipients per
// rolling 24h on a personal account and the box may be shared with other businesses: keep caps low.
// A 535 (bad app password) pauses the lane until POST /api/mail/resume; a quota/policy refusal cools it 6h.
// Workers' connect() blocks port 25 only; SMTPS 465 works.

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };

// ---------------------------------------------------------------- wire
export class WireError extends Error {
  constructor(msg, kind = "closed") { super(msg); this.kind = kind; }
}

export function connFromStreams(readable, writable, timeoutMs = 15000, onClose) {
  const reader = readable.getReader();
  const writer = writable.getWriter();
  let buf = new Uint8Array(0);
  let done = false;
  const pull = async () => {
    if (done) throw new WireError("connection closed by server");
    let timer;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new WireError(`no response in ${timeoutMs / 1000}s`, "timeout")), timeoutMs); });
    try {
      const r = await Promise.race([reader.read(), timeout]);
      if (r.done) { done = true; throw new WireError("connection closed by server"); }
      const next = new Uint8Array(buf.length + r.value.length);
      next.set(buf); next.set(r.value, buf.length);
      buf = next;
    } finally { clearTimeout(timer); }
  };
  const conn = {
    async readLine() {
      for (;;) {
        for (let i = 0; i + 1 < buf.length; i++) {
          if (buf[i] === 13 && buf[i + 1] === 10) { const line = buf.slice(0, i); buf = buf.slice(i + 2); return line; }
        }
        if (buf.length > 1_000_000) throw new WireError("line too long");
        await pull();
      }
    },
    async readText() { return dec.decode(await conn.readLine()); },
    async readBytes(n) { // IMAP literals {n}
      while (buf.length < n) await pull();
      const out = buf.slice(0, n); buf = buf.slice(n); return out;
    },
    async write(data) { await writer.write(typeof data === "string" ? enc.encode(data) : data); },
    async close() {
      try { await writer.close(); } catch { /* already closed */ }
      try { reader.releaseLock(); } catch { /* ignore */ }
      if (onClose) await onClose().catch(() => {});
    },
  };
  return conn;
}

export async function openTls(hostname, port, timeoutMs = 15000) {
  const { connect } = await import("cloudflare:sockets");
  const sock = connect({ hostname, port }, { secureTransport: "on", allowHalfOpen: false });
  try {
    await Promise.race([sock.opened, new Promise((_, rej) => setTimeout(() => rej(new WireError(`connect to ${hostname}:${port} timed out`, "connect")), timeoutMs))]);
  } catch (er) {
    await sock.close().catch(() => {});
    throw er instanceof WireError ? er : new WireError(`connect to ${hostname}:${port} failed: ${er && er.message || er}`, "connect");
  }
  return connFromStreams(sock.readable, sock.writable, timeoutMs, () => sock.close());
}

// ---------------------------------------------------------------- smtp
// failure: auth (pause the box) | policy (cool down) | recipient (drop, suppress) | message | temporary | connection
export class SmtpError extends Error {
  constructor(failure, code, msg) { super(msg); this.failure = failure; this.code = code; }
  get permanent() { return this.failure === "recipient" || this.failure === "message"; }
}
const POLICY = /\b(limit|exceed|quota|too many|rate|lock|block|suspend|disabled|spam|abuse|reputation|policy|frozen|denied)\b/i;

export async function readReply(c) {
  const lines = [];
  for (;;) {
    const l = await c.readText();
    const m = l.match(/^(\d{3})([ -])(.*)$/);
    if (!m) { lines.push(l); continue; }
    lines.push(m[3]);
    if (m[2] === " ") return { code: Number(m[1]), lines };
  }
}

export function classify(stage, r) {
  const text = r.lines.join(" ").slice(0, 300);
  const msg = `SMTP ${stage} ${r.code}: ${text}`;
  if (stage === "auth" || r.code === 535 || r.code === 534 || r.code === 530) return new SmtpError(r.code === 454 ? "temporary" : "auth", r.code, msg);
  if (r.code >= 400 && r.code < 500) return new SmtpError(POLICY.test(text) ? "policy" : "temporary", r.code, msg);
  if (stage === "rcpt" && [550, 551, 553, 501, 511].includes(r.code) && !POLICY.test(text)) return new SmtpError("recipient", r.code, msg);
  if ((stage === "data" || stage === "body") && (r.code === 552 || r.code === 554) && !POLICY.test(text)) return new SmtpError("message", r.code, msg);
  return new SmtpError(POLICY.test(text) || stage === "mail" ? "policy" : "message", r.code, msg);
}

// RFC 5321 4.5.2 transparency; bare LF -> CRLF
export const dotStuff = (mime) => mime.replace(/\r?\n/g, "\r\n").split("\r\n").map((l) => (l.startsWith(".") ? `.${l}` : l)).join("\r\n");
const b64s = (s) => b64(enc.encode(s));

export class SmtpSession {
  constructor(c, caps) { this.c = c; this.caps = caps; }
  static async open(o) {
    let c;
    try { c = await openTls(o.host, o.port || 465, o.timeoutMs || 15000); }
    catch (er) { throw new SmtpError("connection", 0, er && er.message || String(er)); }
    try { return await SmtpSession.handshake(c, o); }
    catch (er) { await c.close(); throw er instanceof SmtpError ? er : new SmtpError("connection", 0, er && er.message || String(er)); }
  }
  static async handshake(c, o) {
    const g = await readReply(c);
    if (g.code !== 220) throw classify("greeting", g);
    await c.write(`EHLO ${o.helo || "deskos.local"}\r\n`);
    const e = await readReply(c);
    if (e.code !== 250) throw classify("ehlo", e);
    const caps = e.lines.slice(1).map((l) => l.toUpperCase());
    const auth = caps.find((l) => l.startsWith("AUTH")) || "AUTH PLAIN LOGIN";
    let r;
    if (/\bPLAIN\b/.test(auth)) {
      await c.write(`AUTH PLAIN ${b64s(`\0${o.user}\0${o.pass}`)}\r\n`);
      r = await readReply(c);
    } else {
      await c.write("AUTH LOGIN\r\n");
      r = await readReply(c);
      if (r.code === 334) { await c.write(`${b64s(o.user)}\r\n`); r = await readReply(c); }
      if (r.code === 334) { await c.write(`${b64s(o.pass)}\r\n`); r = await readReply(c); }
    }
    if (r.code !== 235) throw classify("auth", r);
    return new SmtpSession(c, caps);
  }
  async send(from, to, mime) {
    const step = async (cmd, stage, ok) => {
      await this.c.write(cmd);
      const r = await readReply(this.c);
      if (!ok.includes(r.code)) {
        // keep the session usable for the next message (no "503 bad sequence" after a refused one)
        if (["rcpt", "mail", "data", "body"].includes(stage)) { try { await this.c.write("RSET\r\n"); await readReply(this.c); } catch { /* dead; next send reconnects */ } }
        throw classify(stage, r);
      }
      return r;
    };
    await step(`MAIL FROM:<${from}>${this.caps.some((c) => c.startsWith("8BITMIME")) ? " BODY=8BITMIME" : ""}\r\n`, "mail", [250]);
    await step(`RCPT TO:<${to}>\r\n`, "rcpt", [250, 251]);
    await step("DATA\r\n", "data", [354]);
    const body = dotStuff(mime).replace(/(\r\n)*$/, "");
    const r = await step(`${body}\r\n.\r\n`, "body", [250]);
    return r.lines.join(" ").slice(0, 200);
  }
  async quit() {
    try { await this.c.write("QUIT\r\n"); await readReply(this.c); } catch { /* server may just hang up */ }
    await this.c.close();
  }
}

// ---------------------------------------------------------------- mime
const clean = (v) => String(v).replace(/[\r\n]+/g, " ").trim(); // header-injection guard
export function encodeHeaderWord(v) {
  const c = clean(v);
  if (/^[\x20-\x7e]*$/.test(c)) return c;
  const words = [];
  let chunk = [];
  for (const ch of c) {
    const bytes = enc.encode(ch);
    if (chunk.length + bytes.length > 45) { words.push(`=?UTF-8?B?${b64(new Uint8Array(chunk))}?=`); chunk = []; }
    chunk.push(...bytes);
  }
  if (chunk.length) words.push(`=?UTF-8?B?${b64(new Uint8Array(chunk))}?=`);
  return words.join("\r\n ");
}
export function formatAddress(email, name) {
  const e = clean(email);
  if (!/^[^@\s<>"]+@[^@\s<>"]+$/.test(e)) throw new Error(`Invalid email: ${e}`);
  if (!name) return e;
  const n = clean(name).replace(/["\\]/g, "").trim();
  if (!n) return e;
  const display = /^[\x20-\x7e]*$/.test(n) ? (/[()<>[\]:;@,.]/.test(n) ? `"${n}"` : n) : encodeHeaderWord(n);
  return `${display} <${e}>`;
}
const b64Body = (s) => b64(enc.encode(s)).replace(/.{1,76}/g, "$&\r\n").trimEnd();
export function buildMime(m) {
  // cold mail: RFC 8058 one-click + mailto unsubscribe

  const h = [
    `From: ${formatAddress(m.from, m.fromName)}`,
    `To: ${formatAddress(m.to)}`,
    `Subject: ${encodeHeaderWord(m.subject)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];
  if (m.messageId) h.push(`Message-ID: ${clean(m.messageId)}`);
  if (m.replyTo) h.push(`Reply-To: ${formatAddress(m.replyTo)}`);
  if (m.inReplyTo) h.push(`In-Reply-To: ${clean(m.inReplyTo)}`, `References: ${clean(m.inReplyTo)}`);
  if (m.listUnsubscribe || m.listUnsubscribeMailto) {
    const t = [m.listUnsubscribeMailto ? `<mailto:${clean(m.listUnsubscribeMailto)}?subject=unsubscribe>` : "", m.listUnsubscribe ? `<${clean(m.listUnsubscribe)}>` : ""].filter(Boolean);
    h.push(`List-Unsubscribe: ${t.join(", ")}`);
    if (m.listUnsubscribe) h.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  }
  if (m.attachments && m.attachments.length && !m.html) {
    // the day-7 follow-up carries its PDF (owner 2026-11-04): multipart/mixed, the plain text first
    const mb = mixedBody(m.text, m.attachments);
    h.push(`Content-Type: ${mb.contentType}`);
    return `${h.join("\r\n")}\r\n\r\n${mb.body}`;
  }
  h.push(`Content-Type: text/${m.html ? "html" : "plain"}; charset="UTF-8"`, "Content-Transfer-Encoding: base64");
  return `${h.join("\r\n")}\r\n\r\n${b64Body(m.text)}\r\n`;
}

// Discord markdown -> plain email text (** bold, ``` fences, `code`)
export const plainText = (s) => String(s || "").replace(/^```\w*$/gm, "").replace(/\*\*/g, "").replace(/`/g, "").replace(/\n{3,}/g, "\n\n").trim();

// ---------------------------------------------------------------- lanes
export function lanes(e) {
  let cfg = [];
  try { cfg = JSON.parse(String(e.MAILBOXES || "[]")); } catch { return []; }
  if (!Array.isArray(cfg)) return [];
  const out = [];
  for (const c of cfg) {
    const id = String(c && c.id || "").toLowerCase();
    if (!/^[a-z0-9]{1,12}$/.test(id)) continue;
    const user = String(e[`MAILBOX_${id.toUpperCase()}_USER`] || "").trim();
    const pass = String(e[`MAILBOX_${id.toUpperCase()}_PASS`] || "").trim();
    if (!user.includes("@") || !pass) continue;
    const host = String(c.host || "smtp.gmail.com");
    out.push({ id, user, pass, host, smtpPort: Number(c.smtpPort) || 465, imapHost: String(c.imapHost || host.replace(/^smtp\./, "imap.")),
      fromName: String(c.fromName || "Bidfold"), cold: Math.max(0, Number(c.cold ?? 12)), transactional: Math.max(0, Number(c.transactional ?? 40)), hourly: Math.max(0, Number(c.hourly ?? 10)) });
  }
  return out;
}
export const mailArmed = (e) => lanes(e).length > 0;
// Outreach v2 (owner 2026-11-04): first = T1 (no links), follow = T2 day 7, nudge = T3 day 14. "link" answers a reply.
export const COLD_KINDS = ["first", "follow", "nudge"];
const THREADED = ["follow", "nudge", "link"];

async function laneState(e, id) {
  const r = await e.DB.prepare("SELECT v FROM mail_kv WHERE k = ?").bind(`mail_lane:${id}`).first();
  try { return r ? JSON.parse(r.v) : { status: "active" }; } catch { return { status: "active" }; }
}
async function saveLaneState(e, id, st) {
  await e.DB.prepare("INSERT INTO mail_kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(`mail_lane:${id}`, JSON.stringify(st)).run();
}
const laneUsable = (st, now = Date.now()) => st.status !== "paused" && !(st.cooldownUntil && Date.parse(st.cooldownUntil) > now);
async function laneCounts(e, id, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10) + "T00:00:00.000Z";
  const hour = new Date(now - 3600e3).toISOString();
  const r = await e.DB.prepare("SELECT SUM(CASE WHEN sent_at >= ? AND kind NOT IN ('first','follow','nudge') THEN 1 ELSE 0 END) AS tx, SUM(CASE WHEN sent_at >= ? AND kind IN ('first','follow','nudge') THEN 1 ELSE 0 END) AS cold, SUM(CASE WHEN sent_at >= ? THEN 1 ELSE 0 END) AS hour FROM outbox WHERE lane = ? AND sent_at IS NOT NULL AND sent_at >= ?")
    .bind(day, day, hour, id, day < hour ? day : hour).first();
  return { tx: Number(r && r.tx) || 0, cold: Number(r && r.cold) || 0, hour: Number(r && r.hour) || 0 };
}

// ---------------------------------------------------------------- outbox
// kinds: first | follow | nudge (cold sequence) | link (answer to a reply) | welcome | licence | notice | press (HTML post to our own blog's post-by-email address, queued by press/press.py)
export async function enqueue(e, m) {
  const to = String(m.to || "").trim().toLowerCase();
  if (!/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]{2,}$/.test(to)) return null;
  const sup = await e.DB.prepare("SELECT 1 AS x FROM mail_suppress WHERE email = ?").bind(to).first();
  if (sup) return null;
  const r = await e.DB.prepare("INSERT INTO outbox (to_email, subject, body, kind, ref, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(to, String(m.subject).slice(0, 200), String(m.body).slice(0, 20000), m.kind, m.ref == null ? null : String(m.ref).slice(0, 80), new Date().toISOString()).first();
  return r ? Number(r.id) : null;
}

// Queue + send at once (falls back to the cron tick). Returns the outbox id or null (no lane / bad address).
export async function sendNow(e, ctx, m, opts = {}) {
  if (!mailArmed(e)) return null;
  const id = await enqueue(e, m);
  if (id && ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(processOutbox(e, { ...opts, onlyId: id }).catch((er) => console.error("mail", er && er.message)));
  return id;
}

// Rows are claimed with a conditional UPDATE, so the cron tick and an immediate send never double-send.
// opts.open = SMTP opener (tests); opts.notify = (text) => Promise (ops alert when a box is paused).
export async function processOutbox(e, opts = {}) {
  const ls = lanes(e);
  if (!ls.length) return { sent: 0, failed: 0, reason: "no mail lane armed" };
  const coordinator = coordinationClient(e);
  if (!coordinator) return { sent: 0, failed: 0, reason: "mail coordination unavailable" };
  if (!(await flushSuppressions(e.DB, coordinator))) return { sent: 0, failed: 0, reason: "suppression synchronization pending" };
  // e.MAIL_TEST_OPEN: test-only SMTP stand-in (a Worker binding can never be a function in production)
  const open = opts.open || (typeof e.MAIL_TEST_OPEN === "function" ? e.MAIL_TEST_OPEN : null) || ((l) => SmtpSession.open({ host: l.host, port: l.smtpPort, user: l.user, pass: l.pass }));
  const now = Date.now();
  const deadline = now + (opts.deadlineMs || 20000);
  // Do not requeue stale 'sending' rows: the SMTP outcome may be unknown. An owner
  // must reconcile them; an automatic retry could duplicate a successfully accepted email.
  const rows = opts.onlyId
    ? ((await e.DB.prepare("SELECT id, to_email, subject, body, kind, ref, attempts, lane FROM outbox WHERE id = ? AND status = 'queued'").bind(opts.onlyId).all()).results || [])
    : ((await e.DB.prepare("SELECT id, to_email, subject, body, kind, ref, attempts, lane FROM outbox WHERE status = 'queued' ORDER BY id LIMIT ?").bind(opts.max || 10).all()).results || []);
  if (!rows.length) return { sent: 0, failed: 0 };
  const ctx = new Map();
  for (const l of ls) { const st = await laneState(e, l.id); if (laneUsable(st, now)) ctx.set(l.id, { lane: l, st, c: await laneCounts(e, l.id, now) }); }
  let sent = 0, failed = 0;
  try {
    for (const row of rows) {
      if (Date.now() > deadline) break;
      const cold = COLD_KINDS.includes(row.kind);
      // T2/T3 and link replies go from the box that sent the first touch, threaded under it
      const parent = row.ref && THREADED.includes(row.kind)
        ? await e.DB.prepare("SELECT lane, message_id FROM outbox WHERE ref = ? AND kind = 'first' AND status = 'sent' ORDER BY id DESC LIMIT 1").bind(row.ref).first() : null;
      const fits = (x) => !x.dead && x.c.hour < x.lane.hourly && (cold ? x.c.cold < x.lane.cold : x.c.tx < x.lane.transactional);
      const pinned = parent && parent.lane && ls.some((l) => l.id === parent.lane);
      const lc = pinned ? [ctx.get(parent.lane)].filter((x) => x && fits(x))[0] : [...ctx.values()].find(fits);
      if (!lc) continue;
      // A denial or unknown outcome occurs before claiming the row: queued rows stay unchanged.
      // An unused reservation is conservatively charged against the shared quota.
      const attempt = crypto.randomUUID();
      const allowed = await coordinator('reserve', { request_id: attempt, mailbox: lc.lane.user,
        recipient: row.to_email, mail_class: cold ? 'cold' : 'transactional' });
      if (!allowed) continue;
      const claim = await e.DB.prepare("UPDATE outbox SET status = 'sending', attempts = attempts + 1, lane = ? WHERE id = ? AND status = 'queued'").bind(lc.lane.id, row.id).run();
      if (!Number(claim.meta && claim.meta.changes || 0)) continue;
      // A bounce or opt-out can arrive after enqueue; check the suppression ledger
      // again immediately before sending, for every mail kind.
      const suppression = await e.DB.prepare("SELECT 1 AS x FROM mail_suppress WHERE lower(email) = ? LIMIT 1").bind(row.to_email.toLowerCase()).first();
      if (suppression) { await e.DB.prepare("UPDATE outbox SET status = 'failed', error = 'suppressed' WHERE id = ?").bind(row.id).run(); continue; }
      const messageId = `<${crypto.randomUUID()}@${lc.lane.user.split("@")[1] || "deskos.local"}>`;
      if (cold && opts.isBlocked && (await opts.isBlocked(row.to_email))) { await e.DB.prepare("UPDATE outbox SET status = 'failed', error = 'suppressed' WHERE id = ?").bind(row.id).run(); continue; }
      const unsub = cold && opts.unsubscribeUrl ? await opts.unsubscribeUrl(row.to_email) : undefined;
      let attachments = [];
      if (opts.attachmentsFor) { try { attachments = (await opts.attachmentsFor(row)) || []; } catch { attachments = []; } }
      const mime = buildMime({ from: lc.lane.user, fromName: lc.lane.fromName, to: row.to_email, subject: row.subject, text: row.body, html: row.kind === "press", messageId, listUnsubscribe: unsub, listUnsubscribeMailto: cold ? lc.lane.user : undefined, inReplyTo: parent && parent.message_id || undefined, attachments });
      // Recheck global suppression and coordinator health at the last durable boundary.
      // On denial, hand the untouched row back; a failed restore remains quarantined in 'sending'.
      if (!(await coordinator('consume', { request_id: attempt }))) {
        await e.DB.prepare("UPDATE outbox SET status = 'queued', attempts = attempts - 1, lane = ? WHERE id = ? AND status = 'sending'").bind(row.lane ?? null, row.id).run();
        continue;
      }
      // Recheck local safety after the remote call; a later stop can still race SMTP.
      // A changed state is never overwritten; an unchanged claim returns to queue.
      const current = await e.DB.prepare("SELECT status FROM outbox WHERE id = ?").bind(row.id).first();
      const localStop = await e.DB.prepare("SELECT 1 AS x FROM mail_suppress WHERE lower(email) = ? LIMIT 1").bind(row.to_email.toLowerCase()).first();
      const blocked = cold && opts.isBlocked && await opts.isBlocked(row.to_email);
      if (!current || current.status !== 'sending' || localStop || blocked || await hasPendingSuppressions(e.DB)) {
        await e.DB.prepare("UPDATE outbox SET status = 'queued', attempts = attempts - 1, lane = ? WHERE id = ? AND status = 'sending'").bind(row.lane ?? null, row.id).run();
        continue;
      }
      try {
        if (!lc.s) lc.s = await open(lc.lane);
        await lc.s.send(lc.lane.user, row.to_email, mime);
        await e.DB.prepare("UPDATE outbox SET status = 'sent', sent_at = ?, message_id = ?, error = NULL WHERE id = ?").bind(new Date().toISOString(), messageId, row.id).run();
        lc.c.hour++; if (cold) lc.c.cold++; else lc.c.tx++; sent++;
      } catch (er) {
        const err = er instanceof SmtpError ? er : new SmtpError("connection", 0, er && er.message || String(er));
        // An unknown transport or bookkeeping outcome may follow SMTP acceptance. Never retry it
        // automatically; explicit SMTP refusals may be failed, all uncertain outcomes are quarantined.
        const definiteRefusal = Number(err.code) >= 400;
        await e.DB.prepare(`UPDATE outbox SET status = ?, error = ?${definiteRefusal ? ", sent_at = ?" : ""} WHERE id = ?`)
          .bind(...[definiteRefusal ? "failed" : "uncertain", err.message.slice(0, 300)].concat(definiteRefusal ? [new Date().toISOString()] : [], [row.id])).run();
        failed++;
        if (err.failure === "recipient") {
          // a full / temporarily refusing mailbox is not a bounce (owner 2026-11-04)
          const soft = /\b(5\.2\.2|4\.\d\.\d+)\b|mailbox (is )?full|over (the )?quota|quota exceeded|insufficient (storage|space)|temporar/i.test(String(err.message || ""));
          await e.DB.prepare("INSERT OR IGNORE INTO mail_suppress (email, reason, at) VALUES (?, ?, ?)").bind(row.to_email, soft ? "undeliverable" : "bounced", new Date().toISOString()).run();
        }
        if (err.failure === "auth" || err.failure === "policy") {
          lc.dead = true;
          const st = err.failure === "auth"
            ? { ...lc.st, status: "paused", reason: err.message.slice(0, 200), since: new Date().toISOString() }
            : { ...lc.st, cooldownUntil: new Date(Date.now() + 6 * 3600e3).toISOString() };
          await saveLaneState(e, lc.lane.id, st);
          if (opts.notify) await opts.notify(`📮 **Bidfold mail lane ${lc.lane.id} ${err.failure === "auth" ? "PAUSED (password rejected: update MAILBOX_" + lc.lane.id.toUpperCase() + "_PASS, then press Resume in the console)" : "cooling down 6h"}**: ${err.message.slice(0, 300)}`).catch(() => {});
        }
        if (err.failure === "connection" || err.failure === "temporary") { try { if (lc.s) await lc.s.quit(); } catch { /* ignore */ } lc.s = undefined; lc.dead = true; }
      }
    }
  } catch (er) { console.error("outbox", er && er.message); }
  finally { for (const x of ctx.values()) if (x.s) await x.s.quit().catch(() => {}); }
  return { sent, failed };
}

export async function resumeLanes(e) {
  for (const l of lanes(e)) await saveLaneState(e, l.id, { status: "active" });
}

export async function mailStatus(e) {
  const q = (await e.DB.prepare("SELECT kind, status, COUNT(*) AS n FROM outbox WHERE created_at >= ? GROUP BY kind, status").bind(new Date(Date.now() - 7 * 864e5).toISOString()).all()).results || [];
  const ls = [];
  for (const l of lanes(e)) ls.push({ id: l.id, user: l.user, hourly: l.hourly, cold: l.cold, transactional: l.transactional, state: await laneState(e, l.id), counts: await laneCounts(e, l.id) });
  return { armed: ls.length > 0, lanes: ls, last7d: q };
}
