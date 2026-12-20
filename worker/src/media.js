// Cloudflare static assets currently answer Range requests with the full file (200).
// Safari needs byte ranges for reliable video playback and seeking, so MP4 routes run
// through this small handler while every other asset keeps the default direct serving.

function withAcceptRanges(response) {
  const headers = new Headers(response.headers);
  headers.set("Accept-Ranges", "bytes");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function parseByteRange(value, size) {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(size) || size < 0) return { invalid: true };
  const total = BigInt(size);
  let start, end;
  if (!match[1]) {
    const suffix = BigInt(match[2]);
    if (!suffix || !total) return { unsatisfiable: true };
    start = suffix >= total ? 0n : total - suffix;
    end = total - 1n;
  } else {
    start = BigInt(match[1]);
    if (start >= total) return { unsatisfiable: true };
    end = match[2] ? BigInt(match[2]) : total - 1n;
    if (end < start) return { invalid: true };
    if (end >= total) end = total - 1n;
  }
  return { start: Number(start), end: Number(end) };
}

function ifRangeMatches(value, response) {
  if (!value) return true;
  const etag = response.headers.get("etag");
  if (etag && value === etag && !value.startsWith("W/") && !etag.startsWith("W/")) return true;
  const modified = response.headers.get("last-modified");
  return Boolean(modified && value === modified);
}

function rangeNotSatisfiable(size, asset) {
  const headers = new Headers();
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Range", `bytes */${size}`);
  const cache = asset.headers.get("cache-control");
  if (cache) headers.set("Cache-Control", cache);
  return new Response(null, { status: 416, headers });
}

export async function serveVideoAsset(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const rangeHeader = request.headers.get("range");
  const headers = new Headers(request.headers);
  // Fetch the complete representation from the asset binding. Forwarding Range would
  // trigger the static-asset limitation this handler exists to work around.
  headers.delete("range");
  headers.delete("if-range");
  const asset = await env.ASSETS.fetch(new Request(request.url, { method: request.method, headers }));
  if (request.method === "HEAD" || !rangeHeader || asset.status !== 200 || !ifRangeMatches(request.headers.get("if-range"), asset)) {
    return withAcceptRanges(asset);
  }

  const body = await asset.arrayBuffer();
  const range = parseByteRange(rangeHeader, body.byteLength);
  if (!range) return withAcceptRanges(asset);
  if (range.invalid || range.unsatisfiable) return rangeNotSatisfiable(body.byteLength, asset);
  const headersOut = new Headers(asset.headers);
  headersOut.set("Accept-Ranges", "bytes");
  headersOut.set("Content-Range", `bytes ${range.start}-${range.end}/${body.byteLength}`);
  headersOut.set("Content-Length", String(range.end - range.start + 1));
  return new Response(body.slice(range.start, range.end + 1), { status: 206, headers: headersOut });
}
