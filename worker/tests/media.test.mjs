import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { parseByteRange, serveVideoAsset } from "../src/media.js";

const DATA = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);
const URL = "https://deskos.test/videos/demo.mp4";

function assetEnv() {
  const calls = [];
  const headers = () => ({
    "Content-Type": "video/mp4",
    "Content-Length": String(DATA.byteLength),
    "Cache-Control": "public, max-age=60",
    ETag: '"video-v1"',
    "Last-Modified": "Wed, 18 Dec 2026 10:00:00 GMT",
  });
  const env = { ASSETS: { fetch: async (input) => {
    const request = input instanceof Request ? input : new Request(input);
    calls.push(request);
    if (request.headers.get("if-none-match") === '"video-v1"') return new Response(null, { status: 304, headers: headers() });
    return new Response(request.method === "HEAD" ? null : DATA.slice(), { status: 200, headers: headers() });
  } } };
  return { env, calls };
}

const get = (headers = {}) => new Request(URL, { headers });
const body = async (response) => new Uint8Array(await response.arrayBuffer());

test("video asset: a full GET keeps its bytes and headers and advertises ranges", async () => {
  const { env, calls } = assetEnv();
  const response = await serveVideoAsset(get(), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("etag"), '"video-v1"');
  assert.deepEqual(await body(response), DATA);
  assert.equal(calls[0].headers.get("range"), null);
});

test("video asset: closed, open-ended, clamped and suffix ranges return exact 206 slices", async () => {
  for (const [header, start, end] of [["bytes=100-199", 100, 199], ["bytes=900-", 900, 999], ["bytes=900-9999", 900, 999], ["bytes=-100", 900, 999], ["bytes=-5000", 0, 999]]) {
    const { env, calls } = assetEnv();
    const response = await serveVideoAsset(get({ Range: header }), env);
    assert.equal(response.status, 206, header);
    assert.equal(response.headers.get("content-range"), `bytes ${start}-${end}/1000`, header);
    assert.equal(response.headers.get("content-length"), String(end - start + 1), header);
    assert.equal(response.headers.get("accept-ranges"), "bytes", header);
    assert.deepEqual(await body(response), DATA.slice(start, end + 1), header);
    assert.equal(calls[0].headers.get("range"), null, header);
    assert.equal(calls[0].headers.get("if-range"), null, header);
  }
});

test("video asset: unsatisfiable and rejected ranges return 416 with the representation size", async () => {
  for (const header of ["bytes=1000-", "bytes=-0", "bytes=10-5", "bytes=0-1,4-5", "bytes=abc", "bytes=999999999999999999999-"]) {
    const { env } = assetEnv();
    const response = await serveVideoAsset(get({ Range: header }), env);
    assert.equal(response.status, 416, header);
    assert.equal(response.headers.get("content-range"), "bytes */1000", header);
    assert.equal(response.headers.get("accept-ranges"), "bytes", header);
    assert.equal((await response.arrayBuffer()).byteLength, 0, header);
  }
  assert.deepEqual(parseByteRange("bytes=0-", 0), { unsatisfiable: true });
});

test("video asset: HEAD ignores Range and returns no body", async () => {
  const { env, calls } = assetEnv();
  const response = await serveVideoAsset(new Request(URL, { method: "HEAD", headers: { Range: "bytes=0-99" } }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-range"), null);
  assert.equal((await response.arrayBuffer()).byteLength, 0);
  assert.equal(calls[0].method, "HEAD");
  assert.equal(calls[0].headers.get("range"), null);
});

test("video asset: If-Range and conditional GET semantics are preserved", async () => {
  {
    const { env } = assetEnv();
    const response = await serveVideoAsset(get({ Range: "bytes=0-99", "If-Range": '"video-v1"' }), env);
    assert.equal(response.status, 206);
    assert.equal((await response.arrayBuffer()).byteLength, 100);
  }
  {
    const { env } = assetEnv();
    const response = await serveVideoAsset(get({ Range: "bytes=0-99", "If-Range": '"stale"' }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-range"), null);
    assert.deepEqual(await body(response), DATA);
  }
  {
    const { env } = assetEnv();
    const response = await serveVideoAsset(get({ "If-None-Match": '"video-v1"' }), env);
    assert.equal(response.status, 304);
    assert.equal(response.headers.get("accept-ranges"), "bytes");
  }
});

test("video asset: missing files and unsupported methods do not fall into the app router", async () => {
  const missing = await serveVideoAsset(get(), { ASSETS: { fetch: async () => new Response("not found", { status: 404 }) } });
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), "not found");
  const { env, calls } = assetEnv();
  const post = await serveVideoAsset(new Request(URL, { method: "POST" }), env);
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET, HEAD");
  assert.equal(calls.length, 0);
});

test("Worker MP4 route serves ranges before the configuration guard", async () => {
  const { env } = assetEnv();
  const response = await worker.fetch(get({ Range: "bytes=20-29" }), env, { waitUntil() {} });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 20-29/1000");
  assert.deepEqual(await body(response), DATA.slice(20, 30));
});
