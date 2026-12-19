// Shared helpers: responses, crypto, licence keys, cookies, daily meters.
const enc = new TextEncoder();
const dec = new TextDecoder();

export const nowIso = () => new Date().toISOString();
export const today = () => new Date().toISOString().slice(0, 10);

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const SEC = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "DENY" };

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SEC, ...extra } });
}
export function html(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": CSP, "Cache-Control": "no-store", ...SEC, ...extra } });
}
export function text(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...SEC, ...extra } });
}
export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const clip = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
export const isEmail = (s) => /^[^@\s<>"(),;:]+@[^@\s<>"(),;:]+\.[a-z]{2,}$/i.test(String(s || ""));

export function b64u(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(s) {
  const t = String(s).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(t + "===".slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));
}

export async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(String(msg))));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function safeEqual(a, b) {
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(String(a || ""))), crypto.subtle.digest("SHA-256", enc.encode(String(b || "")))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0 && String(a || "").length > 0;
}

// ---- licence keys: DK1.<payload>.<sig>, payload = {u: unit_id, t: tier, e: expiry ISO}
export async function signLicence(secret, unitId, tier, expires) {
  const payload = b64u(enc.encode(JSON.stringify({ u: unitId, t: tier, e: expires })));
  return `DK1.${payload}.${(await hmacHex(secret, `lic|${payload}`)).slice(0, 32)}`;
}
export async function verifyLicence(secret, key, unitId) {
  const m = /^DK1\.([A-Za-z0-9_-]+)\.([0-9a-f]{32})$/.exec(String(key || "").trim());
  if (!m) return { valid: false, error: "That is not a Bidfold licence key." };
  if (!(await safeEqual(m[2], (await hmacHex(secret, `lic|${m[1]}`)).slice(0, 32)))) return { valid: false, error: "The licence key signature does not match." };
  let p;
  try { p = JSON.parse(dec.decode(unb64u(m[1]))); } catch { return { valid: false, error: "The licence key is damaged." }; }
  if (p.u !== unitId) return { valid: false, error: "This licence key belongs to a different desk." };
  if (!p.e || Date.parse(p.e) < Date.now()) return { valid: false, error: "This licence key has expired." };
  return { valid: true, tier: p.t, expires: p.e };
}

// ---- desk access keys (rotate by bumping units.access_ver)
export async function deskKey(secret, unitId, ver) {
  return (await hmacHex(secret, `desk|${unitId}|${ver || 1}`)).slice(0, 32);
}

// ---- AES-GCM for buyers' AI keys. Key = SHA-256("byok|" + DESKOS_LICENSE_SECRET).
async function aesKey(secret) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`byok|${secret}`));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}
export async function sealSecret(secret, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), enc.encode(String(plain))));
  return `v1:${b64u(iv)}:${b64u(ct)}`;
}
export async function openSecret(secret, sealed) {
  const m = /^v1:([A-Za-z0-9_-]+):([A-Za-z0-9_-]+)$/.exec(String(sealed || ""));
  if (!m) return "";
  try {
    return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64u(m[1]) }, await aesKey(secret), unb64u(m[2])));
  } catch { return ""; }
}
export const maskKey = (k) => (k && k.length > 8 ? `${k.slice(0, 4)}…${k.slice(-4)}` : k ? "set" : "");

// ---- cookies
export function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return "";
}
export const setCookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

// ---- daily meters (quota caps). One row per (day, key).
export async function meterGet(db, key) {
  const r = await db.prepare("SELECT n FROM meter WHERE day = ? AND k = ?").bind(today(), key).first();
  return Number(r && r.n) || 0;
}
export async function meterAdd(db, key, by = 1) {
  await db.prepare("INSERT INTO meter (day, k, n) VALUES (?, ?, ?) ON CONFLICT(day, k) DO UPDATE SET n = n + excluded.n").bind(today(), key, by).run();
}
// Atomically consume quota when under the cap. The INSERT and conflicting UPDATE
// both enforce the limit, so concurrent requests cannot all pass a separate SELECT.
export async function meterTake(db, key, cap, by = 1) {
  const limit = Number(cap), amount = Number(by);
  if (!Number.isFinite(limit) || limit < 0 || !Number.isInteger(amount) || amount < 1) throw new Error("Invalid meter limit");
  const row = await db.prepare(`INSERT INTO meter (day, k, n)
    SELECT ?, ?, ? WHERE ? <= ?
    ON CONFLICT(day, k) DO UPDATE SET n = meter.n + excluded.n
    WHERE meter.n + excluded.n <= ?
    RETURNING n`).bind(today(), key, amount, amount, limit, limit).first();
  return Boolean(row);
}

export async function audit(db, event, unitId = "", detail = "") {
  await db.prepare("INSERT INTO audit (at, event, unit_id, detail) VALUES (?, ?, ?, ?)").bind(nowIso(), event, String(unitId || ""), clip(detail, 500)).run();
}

export function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "0.0.0.0";
}

export function publicUrl(env) {
  return String(env.PUBLIC_URL || "https://deskos.bidfold.workers.dev").replace(/\/+$/, "");
}
