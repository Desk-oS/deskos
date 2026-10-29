// Measures D1 statements/rows and subrequests for a heavy day. Run: node tests/quota-measure.mjs
import worker, { createUnit, dailyCycle } from "../src/index.js";
import * as mail from "../src/mail.js";
import { armMail, makeEnv, mockFetch, wbPayload, req, ctx } from "./helpers.mjs";
const env = makeEnv(); armMail(env); env.AUTO_OUTREACH = "on"; env.POSTAL_ADDRESS = "PO Box 1, Harare"; env.COLD_DAILY = "12";
const els = Array.from({ length: 60 }, (_, i) => ({ type: "node", id: i + 1, tags: { name: "Firm " + i, email: `f${i}@firm${i}.test`, office: "travel_agent" } }));
const f = mockFetch([["https://search.worldbank.org/", () => wbPayload()], ["https://overpass-api.de/", () => ({ elements: els })], ["https://cloudflare-dns.com/", () => ({ Answer: [{ type: 15, data: "10 mx." }] })],
  ["https://generativelanguage.googleapis.com/", () => ({ candidates: [{ content: { parts: [{ text: "[]" }] } }] })]]);
globalThis.fetch = f;
const desks = ["tender_esg", "customs_ip", "dmc_b2b"], cc = ["KE", "BW", "ZA", "NG", "CO", "VN", "AE", "RO", "JM", "ZW"];
for (let i = 0; i < 100; i++) await createUnit(env, { firm_name: "Firm Number " + i, email: `u${i}@x${i}.test`, desk: desks[i % 3], country_code: cc[i % 10] });
env.DB.db.exec("UPDATE units SET plan='pro', ai_provider='gemini', ai_key_sealed='x', keywords='' WHERE rowid % 5 = 0");
const D = env.DB; const wrap = D.db.prepare.bind(D.db); let writes = 0, stm = 0;
D.db.prepare = (sql) => { const s = wrap(sql); stm++; const run = s.run.bind(s), all = s.all.bind(s);
  s.run = (...a) => { const r = run(...a); writes += Number(r.changes); return r; };
  s.all = (...a) => { const r = all(...a); if (/^\s*(insert|update|delete)/i.test(sql)) writes += r.length; return r; }; return s; };
const snap = (label, fn) => async () => { const s0 = stm, w0 = writes, c0 = f.calls.length; await fn(); console.log(label.padEnd(44), "stmts", String(stm - s0).padStart(5), " rows written", String(writes - w0).padStart(5), " subrequests", f.calls.length - c0); };
D.db.exec("DELETE FROM feed_cache");
await snap("daily cycle (100 desks, 20 Pro)", () => dailyCycle(env, { fetch: f }))();
await snap("outbox tick with mail queued", () => mail.processOutbox(env, { isBlocked: async () => false, unsubscribeUrl: async () => "u" }))();
D.db.exec("DELETE FROM outbox");
await snap("outbox tick, empty (x71 per day)", () => mail.processOutbox(env, {}))();
const u = D.one("SELECT unit_id FROM units LIMIT 1");
await snap("signup (/start POST)", async () => { const c = ctx(); await worker.fetch(req("/start", { method: "POST", headers: { "X-Requested-With": "deskos-site" }, body: JSON.stringify({ firm_name: "Signup Firm", email: "s@sx.test", desk: "dmc_b2b", country_code: "BW" }) }), env, c); await c.done(); })();
await snap("desk page view (GET /os/<id>, no cookie)", async () => { await worker.fetch(req("/os/" + u.unit_id), env, ctx()); })();
await snap("landing view", async () => { await worker.fetch(req("/"), env, ctx()); })();
