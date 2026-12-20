// Idempotent, fail-closed D1 column migration for deployments that apply schema.sql repeatedly.
// SQLite has no ADD COLUMN IF NOT EXISTS, so inspect PRAGMA before altering an existing table.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function d1Rows(output) {
  const parsed = JSON.parse(output);
  const payload = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!payload || !Array.isArray(payload.results)) throw new Error("Unexpected Wrangler D1 JSON response");
  return payload.results;
}

function runWrangler(args) {
  const script = process.env.WRANGLER_BINARY || "";
  const command = script ? (process.env.NODE_BINARY || process.execPath) : "npx";
  const prefix = script ? [script] : ["-y", "wrangler@4"];
  const r = spawnSync(command, [...prefix, ...args], { encoding: "utf8", env: process.env, maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`Wrangler D1 migration failed (${r.status}): ${String(r.stderr || "").slice(-1200)}`);
  return r.stdout;
}

export function ensureOutboxCc(run = runWrangler) {
  const columns = () => d1Rows(run(["d1", "execute", "deskos", "--remote", "--command", "PRAGMA table_info(outbox)", "--json"]));
  const before = columns();
  // A fresh database has no outbox table yet; schema.sql creates it with cc_email included.
  if (!before.length) return { changed: false, reason: "outbox missing; schema.sql will create it" };
  if (before.some((r) => r && r.name === "cc_email")) return { changed: false, reason: "cc_email already present" };
  run(["d1", "execute", "deskos", "--remote", "--command", "ALTER TABLE outbox ADD COLUMN cc_email TEXT NOT NULL DEFAULT ''", "--yes"]);
  const after = columns();
  if (!after.some((r) => r && r.name === "cc_email")) throw new Error("cc_email migration did not read back");
  return { changed: true, reason: "cc_email added and read back" };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invoked) {
  try { console.log(JSON.stringify(ensureOutboxCc())); }
  catch (error) { console.error(error && error.message || String(error)); process.exitCode = 1; }
}
