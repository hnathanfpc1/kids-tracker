/* Kids Tracker calendar feed: builds the .ics text (RFC 5545) from the schedule payload.
   The rules (rotation, holidays, switches, school days, handoff times, activity labels, arrive-by and leave-by) are not
   written here. They come from core.js and acts.js, the same files the pages load, copied to ../_shared (a test fails
   if the copies drift). This file only lays the answers out as calendar events.
   Pure: no network, no database. buildFeed() takes the payload and the clock and returns text. */
import "./shim.js";
import "../_shared/core.js";
import "../_shared/acts.js";

const { KTCore, KTActs } = globalThis;
const { toNum, toStr, DAY, HOL, famWhy, isDate } = KTCore;

const TZID = "America/New_York";
const PRODID = "-//Kids Tracker//Calendar feed//EN";
const UID_DOMAIN = "kidstracker.invalid";
const BACK_DAYS = 30, AHEAD_DAYS = 365;     // the rolling window
const MARGIN = 45;                          // runs are worked out this far past each edge so a run's id and end do not move as the window slides

// ---------- Dates ----------
const pad = n => String(n).padStart(2, "0");
// Calendar day in US Eastern time for an instant, "YYYY-MM-DD".
export function easternDay(ms) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZID, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const g = t => p.find(x => x.type === t).value;
  return `${g("year")}-${g("month")}-${g("day")}`;
}
export function feedWindow(nowMs) {
  const t = toNum(easternDay(nowMs));
  return { from: toStr(t - BACK_DAYS), to: toStr(t + AHEAD_DAYS) };
}
const dateVal = n => toStr(n).replace(/-/g, "");
const utcVal = ms => { const d = new Date(ms); return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`; };
// Local (Eastern) date-time from a day number and minutes after midnight (minutes may run past 1440).
const localVal = (n, m) => `${dateVal(n + Math.floor(m / 1440))}T${pad(Math.floor((m % 1440) / 60))}${pad(m % 60)}00`;

export async function sha256Hex(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

// ---------- Text rules (RFC 5545 sections 3.1 and 3.3.11) ----------
// Control characters are dropped and C1 controls and the Unicode line and paragraph separators (8232, 8233) become spaces, because some readers split
// lines on them. Written with character codes, not escapes: a backslash-u sequence can be altered when this file is sent through a deploy tool.
const clean = s => {
  let o = "";
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c <= 8 || c === 11 || c === 12 || (c >= 14 && c <= 31) || c === 127) continue;
    o += (c >= 128 && c <= 159) || c === 8232 || c === 8233 ? " " : ch;
  }
  return o;
};
const text = v => clean(String(v == null ? "" : v).replace(/\r\n|\r/g, "\n"))
  .replace(/\\/g, "\\\\").replace(/[;,]/g, c => "\\" + c).replace(/\n/g, "\\n");
// Lines are folded at 75 octets (UTF-8), never inside a character. A continuation line starts with one space.
function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = []; let cur = "", bytes = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) { out.push(cur); cur = " "; bytes = 1; limit = 75; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join("\r\n");
}
const line = (name, value) => fold(`${name}:${value}`);

const TIMEZONE = [
  "BEGIN:VTIMEZONE", `TZID:${TZID}`, `X-LIC-LOCATION:${TZID}`,
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

// One event. `stamp` is when it last changed (ms): it sets DTSTAMP, LAST-MODIFIED and SEQUENCE, so a calendar updates the event in place.
function vevent({ uid, stamp, summary, description, location, status, start, end }) {
  const seq = Math.max(0, Math.floor(stamp / 1000)) % 2147483647;
  const rows = ["BEGIN:VEVENT", line("UID", uid), line("DTSTAMP", utcVal(stamp)), line("LAST-MODIFIED", utcVal(stamp)), `SEQUENCE:${seq}`, ...start, ...end,
    line("SUMMARY", text(summary))];
  if (location) rows.push(line("LOCATION", text(location)));
  if (description.length) rows.push(line("DESCRIPTION", text(description.join("\n"))));
  rows.push(`STATUS:${status || "CONFIRMED"}`, "TRANSP:TRANSPARENT", "END:VEVENT");   // transparent: informational, never marks his work calendar busy
  return rows;
}

// ---------- The feed ----------
// payload: kt_feed_payload(from, to). nowMs: the clock. from, to: "YYYY-MM-DD" (feedWindow gives them).
export async function buildFeed({ payload, nowMs, from, to }) {
  const a = toNum(from), b = toNum(to);
  const st = KTCore.fromPayload(payload);
  const sched = KTCore.schedule(st); sched.rebuild();
  const acts = KTActs.create(sched, () => st.settings); acts.load(payload);
  const { nameOf, actual, recOf, holderKey, handoffTime, holOn } = sched;
  const changedMs = Date.parse(payload.changed_at);
  const base = Number.isFinite(changedMs) ? changedMs : nowMs;
  const out = [];

  // Custody: one all-day event for each stretch with the same holder, holiday and switch. The id is the stretch's first day.
  const key = n => { const r = recOf(n), h = holOn(n); return [holderKey(n), r ? "sw" : h ? h.key : "", r ? [r.had, r.with, r.reason, r.note].join("|") : ""].join("#"); };
  const runs = []; let cur = null;
  for (let n = a - MARGIN; n <= b + MARGIN; n++) {
    const k = key(n);
    if (cur && cur.k === k) cur.end = n; else { cur = { k, start: n, end: n }; runs.push(cur); }
  }
  const first = a - MARGIN, last = b + MARGIN;
  runs.filter(r => r.end >= a && r.start <= b).forEach(r => {
    const who = nameOf(actual(r.start), recOf(r.start)), rec = recOf(r.start), hol = rec ? null : holOn(r.start);
    const desc = [];
    if (hol && HOL[hol.key]) desc.push(`Holiday schedule: ${HOL[hol.key].n}.`);
    if (rec) { const why = famWhy(rec); desc.push(`Switched from the schedule.${why ? " " + (/[.!?]$/.test(why) ? why : why + ".") : ""}`); }
    if (r.start > first) { const t = handoffTime(r.start); if (t) desc.push(`Starts ${t.replace(/\.?$/, ".")}`); }   // a handoff time can already end in a period ("5:30 p.m.")
    if (r.end < last && holderKey(r.end + 1) !== holderKey(r.end)) {
      const t = handoffTime(r.end + 1), nx = nameOf(actual(r.end + 1), recOf(r.end + 1));
      desc.push(`Handoff to ${nx}${t ? " " + t : ""}`.replace(/\.?$/, "."));
    }
    out.push({ sort: [r.start, 0, ""], rows: vevent({
      uid: `custody-${dateVal(r.start)}@${UID_DOMAIN}`, stamp: base,
      summary: `Kids with ${who}${hol && HOL[hol.key] ? " - " + HOL[hol.key].n : ""}`, description: desc,
      start: [`DTSTART;VALUE=DATE:${dateVal(r.start)}`], end: [`DTEND;VALUE=DATE:${dateVal(r.end + 1)}`] }) });
  });

  // Activities: a timed event each, in Eastern time. The id is a hash of the activity id, so the database id never leaves the server.
  for (const e of acts.data.events) {
    if (e.n < a || e.n > b) continue;
    const ks = acts.kidsOf(e.kid_ids), h = actual(e.n), p = acts.placeOf(e), ar = acts.arriveBy(e), lv = acts.leaveBy(e, h), gear = acts.gearOf(e);
    const t = e.team_id ? acts.data.team.get(e.team_id) : null;
    const desc = [];
    if (e.canceled) desc.push("Canceled.");
    desc.push(`${nameOf(h, recOf(e.n))} has the kids.`);
    if (!e.canceled && ar) desc.push(`Arrive by ${KTActs.timeText(ar.m)}`);   // timeText ends in "a.m." or "p.m.", so no extra period
    if (!e.canceled && ar && lv != null) desc.push(`Leave by ${KTActs.timeText(lv)} from ${acts.house(h)} house.`);
    if (!e.canceled && gear.length) desc.push(`Bring: ${gear.join(", ")}.`);
    if (e.note) desc.push(`Note: ${e.note}`);
    if (p && p.note) desc.push(`Place note: ${p.note}`);
    if (t && t.note) desc.push(`Team note: ${t.note}`);
    const loc = p ? [p.name, p.address].filter(Boolean).join(", ") : (e.place_text || "");
    const endM = e.end == null ? e.start + 60 : e.end > e.start ? e.end : e.end + 1440;
    const upd = Date.parse(e.updated_at) || Date.parse(e.created_at);
    const names = ks.map(k => k.name).join(", ");
    const title = `${names ? names + ": " : ""}${acts.label(e)}`;
    out.push({ sort: [e.n, e.start, e.id], rows: vevent({
      uid: `act-${(await sha256Hex("activity:" + e.id)).slice(0, 32)}@${UID_DOMAIN}`, stamp: Number.isFinite(upd) ? upd : base,
      summary: e.canceled ? "CANCELED: " + title : title, description: desc, location: loc, status: e.canceled ? "CANCELLED" : "CONFIRMED",
      start: [`DTSTART;TZID=${TZID}:${localVal(e.n, e.start)}`], end: [`DTEND;TZID=${TZID}:${localVal(e.n, endM)}`] }) });
  }

  out.sort((x, y) => x.sort[0] - y.sort[0] || x.sort[1] - y.sort[1] || (x.sort[2] < y.sort[2] ? -1 : x.sort[2] > y.sort[2] ? 1 : 0));
  const head = ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:${PRODID}`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Kids Tracker", `X-WR-TIMEZONE:${TZID}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H", ...TIMEZONE];
  return [...head, ...out.flatMap(o => o.rows), "END:VCALENDAR"].join("\r\n") + "\r\n";
}
