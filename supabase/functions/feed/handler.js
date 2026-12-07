/* Kids Tracker calendar feed: the request handler. Pure of Deno and of the network: everything it needs comes in as `deps`,
   so the tests run the same code the Edge Function runs.
     deps.rpc(name, args)  calls a database function with the service role and returns its JSON answer (throws on failure)
     deps.now()            the clock in ms
     deps.log(obj)         the log line. Only { label, at } is ever passed for a request. The link itself never is.
   Auth is one thing only: the SHA-256 hash of the link's secret part must match a live row. An unknown link and a revoked
   link get the same plain 404, so nothing says which it was. */
import { buildFeed, feedWindow, sha256Hex } from "./build.js";

export const LIMIT = 20;            // requests per link per window. Calendar apps ask a few times a day.
export const WINDOW_SECS = 600;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;   // 32 bytes, URL-safe base64, no padding
const SAFE = { "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };
const plain = (status, body, extra = {}) => new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...SAFE, ...extra } });

export async function handle(req, deps) {
  if (req.method !== "GET" && req.method !== "HEAD") return plain(405, "Method not allowed", { Allow: "GET, HEAD" });
  const seg = new URL(req.url).pathname.split("/").filter(Boolean).pop() || "";
  const token = seg.replace(/\.ics$/i, "");
  if (!TOKEN.test(token)) return plain(404, "Not found");

  let opened;
  try { opened = await deps.rpc("feed_open", { p_hash_hex: await sha256Hex(token), p_limit: LIMIT, p_window_secs: WINDOW_SECS }); }
  catch { deps.log({ at: new Date(deps.now()).toISOString(), error: "upstream" }); return plain(500, "Something went wrong"); }
  if (!opened) return plain(404, "Not found");
  deps.log({ label: opened.label, at: new Date(deps.now()).toISOString() });
  if (opened.limited) return plain(429, "Too many requests", { "Retry-After": String(WINDOW_SECS) });

  const nowMs = deps.now(), w = feedWindow(nowMs);
  let body;
  try {
    const payload = await deps.rpc("kt_feed_payload", { p_from: w.from, p_to: w.to });
    if (!payload || !payload.settings) return plain(503, "The schedule is not set up yet");
    body = await buildFeed({ payload, nowMs, from: w.from, to: w.to });
  } catch { deps.log({ at: new Date(nowMs).toISOString(), error: "build" }); return plain(500, "Something went wrong"); }

  const etag = `"${(await sha256Hex(body)).slice(0, 32)}"`;
  const headers = { "Cache-Control": "private, max-age=3600", ETag: etag, ...SAFE };
  if (req.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
  return new Response(req.method === "HEAD" ? null : body, { status: 200, headers: { ...headers, "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="kids-tracker.ics"' } });
}
