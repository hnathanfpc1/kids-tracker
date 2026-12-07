#!/usr/bin/env node
/* Kids Tracker calendar feed tests (pure Node, no browser, no network, nothing to install).
   Run from the tests folder:  node feed.mjs     (also part of npm test)

   Covers: token hashing, the plain 404 for unknown / revoked / malformed links, per-link rate limit, headers and ETag, logging,
   the feed matching the app's own schedule for a sample range (holiday overrides, switches, school days, activities),
   stable ids, no leaks, and an RFC 5545 structure check of the output.
   The database side (RLS on feed_tokens, hashing in feed_create, revoke, the real SQL payload) is in feed-sql.mjs.
   Test data is the made-up fixtures in tests/fixtures. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, "..");
const FN = path.join(ROOT, "supabase/functions/feed/");
await import(FN + "shim.js");
await import("./lib/payload.js");
const { buildFeed, feedWindow, sha256Hex, easternDay } = await import(FN + "build.js");
const { handle, LIMIT } = await import(FN + "handler.js");
const { prop, unesc, validate } = await import("./lib/ics.mjs");
const KTCore = globalThis.KTCore, P = globalThis.KTTestPayload;

// ---------- tiny harness ----------
const results = [];
export const rec = (name, ok, detail) => { results.push({ name, ok, detail }); };
const eq = (name, got, want) => rec(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) === JSON.stringify(want) ? "" : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const truthy = (name, v, detail = "") => rec(name, !!v, v ? "" : detail);

// ---------- fixtures: the same made-up data the page tests use ----------
const J = f => JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", f), "utf8"));
const db = { ...J("db.json"), ...J("acts.json") };
const NOW = Date.parse("2026-12-07T15:00:00Z");     // Mon Dec 7, 2026, 10 a.m. Eastern
const W = feedWindow(NOW);
// What kt_feed_payload(from, to) returns: the schedule core plus every activity in the range, editor view.
const payloadOf = (d, now = NOW, w = feedWindow(now)) => { const { comments, log, ...a } = P.activities(d, w.from, w.to, false, now); return { ...P.core(d), ...a }; };   // kt_feed_payload takes the comments and the change log out
const feedOf = (d = db, now = NOW) => { const w = feedWindow(now); return buildFeed({ payload: payloadOf(d, now, w), nowMs: now, from: w.from, to: w.to }); };
const ics = await feedOf();

// ---------- 1. Shared code is the app's code ----------
for (const f of ["core.js", "acts.js"]) truthy(`the feed's copy of ${f} is byte-identical to the page's (run npm run sync:feed after editing it)`,
  fs.readFileSync(path.join(ROOT, f)).equals(fs.readFileSync(path.join(ROOT, "supabase/functions/_shared", f))));

// ---------- 2. Token hashing ----------
eq("sha256Hex matches the standard test vector for 'abc'", await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
eq("sha256Hex of an empty string", await sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

// ---------- 3. Handler: auth, 404s, rate limit, headers, logs ----------
const fake = seed => seed.repeat(43).slice(0, 43);   // 43 URL-safe characters, plainly made up
const TOKEN = fake("Ab1_"), REVOKED = fake("Cd2-"), OTHER = fake("Ef3_");
truthy("the made-up test links are well formed (43 URL-safe characters), so the 404 checks below reach the lookup", [TOKEN, REVOKED, OTHER].every(t => /^[A-Za-z0-9_-]{43}$/.test(t)));
const sample = payloadOf(db);
// A stand-in for the database functions, with the same answers: null for an unknown or revoked hash, a label for a live one, a count per window.
async function fakeWorld() {
  const hashes = new Map([[await sha256Hex(TOKEN), { label: "Brett", revoked: false, hits: 0 }], [await sha256Hex(REVOKED), { label: "Old", revoked: true, hits: 0 }]]);
  const calls = [], logs = [];
  const deps = {
    now: () => NOW, log: o => logs.push(o),
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "feed_open") { const t = hashes.get(args.p_hash_hex); if (!t || t.revoked) return null; t.hits++; return { label: t.label, limited: t.hits > args.p_limit }; }
      if (name === "kt_feed_payload") return sample;
      throw new Error("unexpected " + name);
    },
  };
  return { deps, calls, logs, hashes };
}
const get = (tok, init = {}) => new Request(`https://x.supabase.co/functions/v1/feed/${tok}.ics`, init);
const snap = async r => JSON.stringify({ s: r.status, b: await r.text(), h: [...r.headers].sort() });
{
  const w = await fakeWorld();
  const ok = await handle(get(TOKEN), w.deps);
  eq("a live link gets 200", ok.status, 200);
  eq("the content type is text/calendar", ok.headers.get("Content-Type"), "text/calendar; charset=utf-8");
  eq("Cache-Control is private with a one hour max-age", ok.headers.get("Cache-Control"), "private, max-age=3600");
  truthy("the response carries an ETag and noindex", ok.headers.get("ETag") && /noindex/.test(ok.headers.get("X-Robots-Tag")));
  const body = await ok.text();
  truthy("the body is a calendar", body.startsWith("BEGIN:VCALENDAR\r\n"));
  const feedCall = w.calls.find(c => c.name === "feed_open");
  eq("the database is asked about the SHA-256 hash of the link, not the link", feedCall.args.p_hash_hex, await sha256Hex(TOKEN));
  truthy("the link itself is never sent to the database", !JSON.stringify(w.calls).includes(TOKEN));
  eq("the window asked for is 30 days back to 365 days ahead", w.calls.find(c => c.name === "kt_feed_payload").args, { p_from: "2026-11-07", p_to: "2027-12-07" });
  eq("log lines hold only the label and a timestamp", w.logs.map(o => Object.keys(o).sort().join(",")), ["at,label"]);
  truthy("the logs and the response never contain the link", !JSON.stringify(w.logs).includes(TOKEN) && !body.includes(TOKEN));

  const etag = ok.headers.get("ETag"), again = await handle(get(TOKEN, { headers: { "If-None-Match": etag } }), w.deps);
  eq("a repeat request with the ETag gets 304 and no body", [again.status, await again.text()], [304, ""]);
  const head = await handle(get(TOKEN, { method: "HEAD" }), w.deps);
  eq("HEAD gets 200 with no body", [head.status, (await head.text()).length], [200, 0]);
  const post = await handle(get(TOKEN, { method: "POST" }), w.deps);
  eq("POST gets 405", post.status, 405);
}
{
  const w = await fakeWorld(), unknown = await handle(get(OTHER), w.deps), revoked = await handle(get(REVOKED), w.deps);
  eq("an unknown link gets a plain 404", [unknown.status, unknown.headers.get("Content-Type")], [404, "text/plain; charset=utf-8"]);
  eq("a revoked link gets the same response as an unknown one, byte for byte (no hint about why)", await snap(revoked), await snap(await handle(get(OTHER), (await fakeWorld()).deps)));
  eq("the 404 body says nothing about links, tokens or revocation", await (await handle(get(OTHER), w.deps)).text(), "Not found");
  const bad = [`${TOKEN}x`, TOKEN.slice(1), "short", "", "../../etc/passwd", `${TOKEN.slice(0, 42)}%`, TOKEN.slice(0, 42) + "+"];
  const badRes = []; for (const b of bad) { const x = await handle(get(b), w.deps); badRes.push(x.status); }
  eq("malformed links get 404 without touching the database", [badRes, w.calls.filter(c => c.name === "feed_open").length], [bad.map(() => 404), 3]);   // 3 = the unknown, the revoked and the repeat unknown above; the malformed ones add none
  truthy("404s write no log line", w.logs.length === 0, JSON.stringify(w.logs));
}
{
  const w = await fakeWorld(); let last;
  for (let i = 0; i < LIMIT; i++) last = await handle(get(TOKEN), w.deps);
  eq(`${LIMIT} requests in a window are served`, last.status, 200);
  const over = await handle(get(TOKEN), w.deps);
  eq("the next one gets 429 with Retry-After", [over.status, over.headers.get("Retry-After")], [429, "600"]);
  eq("a 429 does not build the feed", w.calls.filter(c => c.name === "kt_feed_payload").length, LIMIT);
}
{
  const w = await fakeWorld(); w.deps.rpc = async () => { throw new Error("db down: secret detail"); };
  const r = await handle(get(TOKEN), w.deps), body = await r.text();
  eq("a database failure gives a generic 500 that says nothing about why", [r.status, body.includes("secret"), JSON.stringify(w.logs).includes("secret")], [500, false, false]);
}

// ---------- 4. The feed matches the app's schedule ----------
const v = validate(ics);
eq("the feed passes the RFC 5545 structure check", v.errs, []);
const custody = v.evs.filter(e => prop(e, "UID").startsWith("custody-")), acts = v.evs.filter(e => prop(e, "UID").startsWith("act-"));
const st = KTCore.fromPayload(sample), sched = KTCore.schedule(st); sched.rebuild();
const dnum = s => KTCore.toNum(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`);
const holderOfDay = new Map(), summaryOfDay = new Map();
custody.forEach(e => { const a = dnum(prop(e, "DTSTART")), b = dnum(prop(e, "DTEND")); for (let n = a; n < b; n++) { holderOfDay.set(n, (holderOfDay.get(n) || []).concat(prop(e, "SUMMARY"))); } });
const from = KTCore.toNum(W.from), to = KTCore.toNum(W.to);
let gaps = 0, overlaps = 0, mism = [];
for (let n = from; n <= to; n++) {
  const s = holderOfDay.get(n) || []; if (s.length === 0) gaps++; if (s.length > 1) overlaps++;
  const want = sched.nameOf(sched.actual(n), sched.recOf(n));
  if (s[0] && !s[0].startsWith(`Kids with ${want}`)) mism.push(`${KTCore.toStr(n)}: feed "${s[0]}" app ${want}`);
}
eq("every day in the window has exactly one custody event", [gaps, overlaps], [0, 0]);
eq("each day's holder in the feed equals the app's holder for that day (the app's own schedule code, all 396 days)", mism, []);
const dayName = d => unesc((holderOfDay.get(KTCore.toNum(d)) || [""])[0]);
// Known truths from the custody agreement (CLAUDE.md): checked by hand, independent of the code above.
eq("2026-11-09 is Brett's", dayName("2026-11-09"), "Kids with Brett");
eq("Thanksgiving 2026 is Heather's, Nov 20 to 29 (Nov 25 is a logged switch to Brett)", ["2026-11-20", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-29"].map(dayName),
  ["Kids with Heather - Thanksgiving", "Kids with Heather - Thanksgiving", "Kids with Brett", "Kids with Heather - Thanksgiving", "Kids with Heather - Thanksgiving"]);
eq("Christmas 2026 first part is Brett's, Dec 18 to 25 (Dec 22 and 23 are switches to Grandma)", ["2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"].map(dayName),
  ["Kids with Brett - Christmas, first part", "Kids with Brett - Christmas, first part", "Kids with Grandma", "Kids with Grandma", "Kids with Brett - Christmas, first part", "Kids with Brett - Christmas, first part"]);
eq("Christmas second part is Heather's from Dec 26", ["2026-12-26", "2027-01-04"].map(dayName), ["Kids with Heather - Christmas, second part", "Kids with Heather - Christmas, second part"]);
eq("spring break 2027 (odd year) is Heather's, Apr 2 to Apr 10; Apr 11 is back on the rotation", ["2027-04-02", "2027-04-10", "2027-04-11"].map(dayName).map(s => s.replace(/ - .*/, "")), ["Kids with Heather", "Kids with Heather", sched.nameOf(sched.actual(KTCore.toNum("2027-04-11")), null) ? `Kids with ${sched.nameOf(sched.actual(KTCore.toNum("2027-04-11")), null)}` : ""]);
truthy("spring break is labelled as a holiday", /Spring break/.test(dayName("2027-04-05")), dayName("2027-04-05"));
truthy("a summer week is labelled and given to the parent who picked it (Heather starts 2027-06-18; Father's Day weekend, a Brett holiday, overrides its first three nights)", dayName("2027-06-22") === "Kids with Heather - Summer week" && dayName("2027-06-20") === "Kids with Brett - Father's Day weekend", dayName("2027-06-22") + " / " + dayName("2027-06-20"));

// The December 2026 stretch, event by event (holiday overrides plus switches), checked by hand against the fixture notes.
const stretch = custody.filter(e => prop(e, "DTSTART") >= "20261118" && prop(e, "DTSTART") <= "20261231").map(e => `${prop(e, "DTSTART")}-${prop(e, "DTEND")} ${unesc(prop(e, "SUMMARY"))}`);
eq("custody events from Nov 18 to Dec 31, 2026", stretch, [
  "20261118-20261120 Kids with Heather",
  "20261120-20261125 Kids with Heather - Thanksgiving",
  "20261125-20261126 Kids with Brett",
  "20261126-20261130 Kids with Heather - Thanksgiving",
  "20261130-20261204 Kids with Heather",
  "20261204-20261205 Kids with Brett",
  "20261205-20261206 Kids with Heather",
  "20261206-20261211 Kids with Brett",
  "20261211-20261218 Kids with Heather",
  "20261218-20261222 Kids with Brett - Christmas, first part",
  "20261222-20261224 Kids with Grandma",
  "20261224-20261226 Kids with Brett - Christmas, first part",
  "20261226-20270105 Kids with Heather - Christmas, second part",
]);
const xm2 = custody.find(e => prop(e, "DTSTART") === "20261226");
truthy("the Christmas second part event says the handoff is at 2 p.m. and notes the holiday", /Holiday schedule: Christmas\\, second part\./.test(prop(xm2, "DESCRIPTION")) && /Starts at 2 p\.m\./.test(prop(xm2, "DESCRIPTION")), prop(xm2, "DESCRIPTION"));
const sw = custody.find(e => prop(e, "DTSTART") === "20261125");
truthy("a switch carries its reason and shared note and never the private note", /Switched from the schedule\. Trade or other\. Traded for Dec 5\./.test(unesc(prop(sw, "DESCRIPTION"))), prop(sw, "DESCRIPTION"));
const fri = custody.find(e => prop(e, "DTSTART") === "20261211");
truthy("a regular Friday handoff reads after school, or 5:30 p.m. with no school", /Handoff to Brett after school\./.test(prop(fri, "DESCRIPTION")), prop(fri, "DESCRIPTION"));
truthy("custody events are all-day, transparent, and use whole dates", custody.every(e => e.props.find(p => p.name === "DTSTART").params.includes("VALUE=DATE") && prop(e, "TRANSP") === "TRANSPARENT"));

// Activities.
const inWin = db.events.filter(e => e.day >= W.from && e.day <= W.to);
eq("one timed event per activity in the window, canceled ones included as CANCELLED", [acts.length, acts.filter(e => prop(e, "STATUS") === "CANCELLED").length], [inWin.length, inWin.filter(e => e.status === "canceled").length]);
const soccer = acts.find(e => prop(e, "DTSTART") === "20261201T173000");
const sd = unesc(prop(soccer, "DESCRIPTION"));
eq("Dec 1 soccer practice: title with the kid's name, Eastern time, place and address", [unesc(prop(soccer, "SUMMARY")), soccer.props.find(p => p.name === "DTSTART").params, prop(soccer, "DTEND"), unesc(prop(soccer, "LOCATION"))],
  ["Ava: Soccer practice", ["TZID=America/New_York"], "20261201T183000", "Rec Center Field 3, 100 Example Park Rd, Faketown"]);
eq("Dec 1 soccer practice: who has the kids, arrive by, leave by from Heather's house, gear, place note",
  sd, "Heather has the kids.\nArrive by 5:20 p.m.\nLeave by 5:05 p.m. from Heather's house.\nBring: cleats, shin guards, water bottle.\nPlace note: Park by the north lot.");
const twoKids = acts.find(e => prop(e, "DTSTART") === "20261202T180000");
eq("an activity with two kids lists both names in the title", unesc(prop(twoKids, "SUMMARY")), "Ava, Max: Basketball practice");
const canceled = acts.find(e => prop(e, "DTSTART") === "20261207T173000");
truthy("a canceled activity is marked in both STATUS and the title, with no arrive-by or gear lines", prop(canceled, "STATUS") === "CANCELLED" && /^CANCELED: /.test(prop(canceled, "SUMMARY")) && !/Arrive by|Bring/.test(prop(canceled, "DESCRIPTION")), prop(canceled, "DESCRIPTION"));
truthy("every activity's start and end are local times in America/New_York (no Z)", acts.every(e => e.props.filter(p => /^DT(START|END)$/.test(p.name)).every(p => p.params.includes("TZID=America/New_York") && !p.value.endsWith("Z"))));
truthy("the time zone block has the US rules (second Sunday of March, first Sunday of November)", /RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU/.test(ics) && /RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU/.test(ics) && /TZID:America\/New_York/.test(ics));

// ---------- 5. Nothing private, no ids ----------
const marks = ["ICAL-SECRET-MARK", "UID-SECRET-MARK", "PRIVATE-ALPHA", "UNSHARED-", "HOME-ADDR-MARK", "calendar.example.invalid", "sb_publishable", "a0000000-0000-4000", "b0000000-0000-4000", "c0000000-0000-4000", "e0000000-0000-4000", "pnote", "track_from", "555-555"];
eq("no private note, calendar link, home address, phone number, id or key anywhere in the feed", marks.filter(m => ics.includes(m)), []);
const shareTokens = (db.share_links || []).map(l => l.token).filter(Boolean);
eq("the family link token is not in the feed", shareTokens.filter(t => ics.includes(t)), []);
truthy("ids are hashes, not database ids", acts.every(e => /^act-[0-9a-f]{32}@kidstracker\.invalid$/.test(prop(e, "UID"))) && custody.every(e => /^custody-\d{8}@kidstracker\.invalid$/.test(prop(e, "UID"))));

// ---------- 6. Stable ids and in-place updates ----------
const byUid = text => new Map(validate(text).evs.map(e => [prop(e, "UID"), e]));
{
  const later = await feedOf(db, NOW + 86400000), a = byUid(ics), b = byUid(later);
  const common = [...a.keys()].filter(k => b.has(k));
  const changed = common.filter(k => JSON.stringify(a.get(k).props) !== JSON.stringify(b.get(k).props));
  truthy("a day later the same events keep the same ids (only edge events come and go)", common.length >= a.size - 6, `common ${common.length} of ${a.size}`);
  eq("a day later no common event has changed its content", changed, []);
  const sameRun = [...a.keys()].filter(k => k.startsWith("custody-")).slice(0, 3).every(k => b.has(k));
  truthy("the first custody events keep their ids as the window slides", sameRun);
}
{
  const d2 = JSON.parse(JSON.stringify(db)), ev = d2.events.find(e => e.day === "2026-12-01" && e.start_time === "17:30:00");
  const before = byUid(ics), id = [...before.entries()].find(([, e]) => prop(e, "DTSTART") === "20261201T173000")[0];
  ev.note = "New note"; ev.start_time = "18:00:00"; ev.updated_at = "2026-12-07T14:00:00+00:00";
  const after = byUid(await feedOf(d2)), moved = after.get(id);
  truthy("editing an activity keeps its id and raises SEQUENCE, so the calendar updates it in place", moved && prop(moved, "DTSTART") === "20261201T180000" && Number(prop(moved, "SEQUENCE")) > Number(prop(before.get(id), "SEQUENCE")) && /Note: New note/.test(prop(moved, "DESCRIPTION")));
}

// ---------- 7. Window, escaping, folding ----------
{
  const inside = v.evs.every(e => { const s = prop(e, "DTEND").slice(0, 8); return s >= W.from.replace(/-/g, "") && prop(e, "DTSTART").slice(0, 8) <= W.to.replace(/-/g, ""); });
  truthy("every event overlaps the 30 days back to 12 months ahead window", inside);
  const d2 = JSON.parse(JSON.stringify(db)), nasty = "Bring \\ the, red; hat \u{1F9E2} and cleats\nsecond line " + "long ".repeat(40);
  d2.events.find(e => e.day === "2026-12-01").note = nasty;
  const text = await feedOf(d2), vv = validate(text), e = vv.evs.find(x => prop(x, "DTSTART") === "20261201T173000");
  eq("commas, semicolons, backslashes, newlines and emoji survive escaping and folding, lines stay under 75 octets", [vv.errs, unesc(prop(e, "DESCRIPTION")).includes(nasty.trimEnd().replace(/\s+$/, ""))], [[], true]);
  // Hostile text in every free-text field: nothing may start a new line or property, in any reader.
  const d3 = JSON.parse(JSON.stringify(db)), evil = "A\u2028BEGIN:VEVENT\u2029X\u0085Y\u0080Z\r\nDESCRIPTION:injected\rSTATUS:CANCELLED";
  const e3 = d3.events.find(e => e.day === "2026-12-01"); e3.note = evil; e3.title = evil; e3.place_text = evil; d3.places[0].name = evil; d3.teams[0].note = evil; d3.kids[0].name = evil; d3.swaps[0].caregiver = evil;
  const t3 = await feedOf(d3), v3 = validate(t3);
  eq("hostile text cannot add lines, properties or events (CRLF, CR, U+2028, U+2029, U+0085, C1 controls)", [v3.errs, /[\u0080-\u009F\u2028\u2029]/.test(t3), t3.split("\r\n").filter(l => l === "BEGIN:VEVENT").length, v3.evs.length], [[], false, v3.evs.length, v3.evs.length]);   // (more events than before is fine: a caregiver name splits a stretch)
  eq("the same text read the way Python's splitlines and JavaScript's split on every Unicode line break would: no extra lines", t3.split(/\r\n|[\n\r\u0085\u2028\u2029\u000B\u000C]/).length, t3.split("\r\n").length);
  truthy("no description or summary has a doubled period", v.evs.every(e => !/\.\./.test(unesc(prop(e, "DESCRIPTION") || "") + unesc(prop(e, "SUMMARY")))), v.evs.map(e => unesc(prop(e, "DESCRIPTION") || "")).find(x => /\.\./.test(x)));
  eq("Eastern 'today' does not flip at 8 p.m. UTC-4 evening: 2026-12-08 00:30 UTC is still Dec 7 in New York", easternDay(Date.parse("2026-12-08T00:30:00Z")), "2026-12-07");
}

// ---------- report ----------
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let bad = 0;
  results.forEach(r => { if (!r.ok) bad++; console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok || !r.detail ? "" : "\n      " + r.detail}`); });
  console.log(`\n${results.length - bad} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
}
