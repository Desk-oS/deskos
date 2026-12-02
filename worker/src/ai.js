// Bring-your-own-key AI scoring. Calls the buyer's own provider with their own key; Bidfold never
// pays for or substitutes a model. One request scores up to 10 signals.
import { AI_PROVIDERS, DESKS } from "./catalog.js";
import { clip } from "./lib.js";

export class AiError extends Error {
  constructor(msg, status = 0) { super(msg); this.status = status; }
}

async function call(provider, key, prompt, opts = {}) {
  const p = AI_PROVIDERS[provider];
  if (!p) throw new AiError("Unknown AI provider.");
  const fetcher = opts.fetch || fetch;
  let r;
  if (provider === "gemini") {
    r = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${p.model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: opts.maxTokens || 1500 } }),
    });
  } else {
    const url = provider === "groq" ? "https://api.groq.com/openai/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions";
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
    if (provider === "openrouter") { headers["HTTP-Referer"] = "https://deskos.bidfold.workers.dev"; headers["X-Title"] = "Bidfold"; }
    r = await fetcher(url, { method: "POST", headers, body: JSON.stringify({ model: p.model, temperature: 0.2, max_tokens: opts.maxTokens || 1500, messages: [{ role: "user", content: prompt }] }) });
  }
  const raw = await r.text();
  if (!r.ok) {
    const hint = r.status === 401 || r.status === 403 ? "the key was rejected (check it, or create a new one)" : r.status === 429 ? "the provider's free limit was reached; try again later" : `HTTP ${r.status}`;
    throw new AiError(`${p.label}: ${hint}.`, r.status);
  }
  let d;
  try { d = JSON.parse(raw); } catch { throw new AiError(`${p.label} returned something that is not JSON.`); }
  const out = provider === "gemini"
    ? (((d.candidates || [])[0] || {}).content || { parts: [] }).parts.map((x) => x.text || "").join("")
    : (((d.choices || [])[0] || {}).message || {}).content || "";
  if (!out) throw new AiError(`${p.label} returned an empty answer.`);
  return { text: out, model: p.model };
}

export async function testKey(provider, key, opts = {}) {
  const r = await call(provider, key, "Reply with the single word OK.", { ...opts, maxTokens: 10 });
  return { ok: true, model: r.model, reply: clip(r.text, 40) };
}

export function buildPrompt(unit, signals) {
  const desk = DESKS[unit.desk];
  const list = signals.map((s) => ({ id: s.id, title: s.title, organisation: s.org, country: s.country, type: s.kind, deadline: s.deadline || "none given", notes: s.notes || "" }));
  return [
    `You help a ${desk ? desk.audience.split(",")[0] : "professional services"} firm decide which opportunities are worth pursuing.`,
    `Firm: ${unit.firm_name} (${unit.country_code}).`,
    `What the firm offers, in its own words: ${clip(unit.assets, 1500) || "not stated"}.`,
    `Keywords it cares about: ${clip(unit.keywords, 400) || "none"}.`,
    "Score each item from 0 (irrelevant) to 100 (strong fit, act now) for THIS firm, based only on the text given.",
    "If the text is too thin to judge, give a low score and say so. Do not invent facts about the item or the firm.",
    'Return only a JSON array, one object per item: [{"id": <number>, "score": <0-100>, "why": "<max 25 words>", "next_step": "<max 20 words>"}].',
    `Items: ${JSON.stringify(list)}`,
  ].join("\n");
}

export function parseScores(textOut, ids) {
  const m = String(textOut).match(/\[[\s\S]*\]/);
  if (!m) throw new AiError("The AI answer did not contain a JSON list.");
  let arr;
  try { arr = JSON.parse(m[0]); } catch { throw new AiError("The AI answer was not valid JSON."); }
  const allowed = new Set(ids.map(Number));
  const out = [];
  for (const x of Array.isArray(arr) ? arr : []) {
    const id = Number(x && x.id);
    const score = Math.round(Number(x && x.score));
    if (!allowed.has(id) || !Number.isFinite(score)) continue;
    out.push({ id, score: Math.max(0, Math.min(100, score)), why: clip(x.why, 240), next_step: clip(x.next_step, 200) });
  }
  return out;
}

// Scores up to 10 unscored signals of a unit. Returns { scored, model } or throws AiError.
export async function scoreSignals(env, unit, key, opts = {}) {
  const rows = (await env.DB.prepare("SELECT id, title, org, country, kind, deadline, notes FROM signals WHERE unit_id = ? AND score IS NULL ORDER BY id DESC LIMIT 10").bind(unit.unit_id).all()).results || [];
  if (!rows.length) return { scored: 0, model: "" };
  const r = await call(unit.ai_provider, key, buildPrompt(unit, rows), opts);
  const scores = parseScores(r.text, rows.map((x) => x.id));
  if (!scores.length) throw new AiError("The AI answer had no usable scores.");
  const by = `${unit.ai_provider}:${r.model}`;
  await env.DB.batch(scores.map((s) => env.DB.prepare("UPDATE signals SET score = ?, score_why = ?, next_step = ?, scored_by = ? WHERE id = ? AND unit_id = ?").bind(s.score, s.why, s.next_step, by, s.id, unit.unit_id)));
  return { scored: scores.length, model: by };
}
