/* TEST ONLY. A small RFC 5545 reader and structure checker for the calendar feed tests (no dependency).
   validate(text) returns { errs, cal, evs }; errs is empty when the text is well formed. */
export const unfold = t => t.replace(/\r\n[ \t]/g, "");
export function parse(t) {
  const rows = unfold(t).split("\r\n"); rows.pop();     // the text ends with CRLF
  const root = { name: "ROOT", props: [], kids: [] }, stack = [root];
  for (const r of rows) {
    const i = r.indexOf(":"), head = r.slice(0, i), value = r.slice(i + 1), [name, ...params] = head.split(";");
    if (name === "BEGIN") { const n = { name: value, props: [], kids: [] }; stack[stack.length - 1].kids.push(n); stack.push(n); }
    else if (name === "END") stack.pop();
    else stack[stack.length - 1].props.push({ name, params, value });
  }
  return root.kids[0];
}
export const prop = (c, n) => (c.props.find(p => p.name === n) || {}).value;
export const unesc = v => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
export function validate(t) {
  const errs = [], add = m => errs.push(m);
  if (!t.endsWith("\r\n")) add("must end with CRLF");
  if (/(^|[^\r])\n/.test(t)) add("bare LF found");
  t.split("\r\n").forEach((l, i) => { if (new TextEncoder().encode(l).length > 75) add(`line ${i + 1} is over 75 octets`); if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(l)) add(`line ${i + 1} has a control character`); });
  const rows = unfold(t).split("\r\n"); rows.pop();
  if (rows[0] !== "BEGIN:VCALENDAR" || rows[rows.length - 1] !== "END:VCALENDAR") add("must start and end with VCALENDAR");
  const depth = []; rows.forEach(r => { if (r.startsWith("BEGIN:")) depth.push(r.slice(6)); else if (r.startsWith("END:")) { if (depth.pop() !== r.slice(4)) add("BEGIN/END do not match at " + r); } });
  if (depth.length) add("unclosed component");
  const cal = parse(t);
  if (prop(cal, "VERSION") !== "2.0") add("VERSION must be 2.0");
  if (!prop(cal, "PRODID")) add("PRODID missing");
  const tz = cal.kids.filter(k => k.name === "VTIMEZONE"), tzids = new Set(tz.map(z => prop(z, "TZID")));
  tz.forEach(z => { const sub = z.kids.map(k => k.name); if (!sub.includes("STANDARD") || !sub.includes("DAYLIGHT")) add("VTIMEZONE needs STANDARD and DAYLIGHT"); z.kids.forEach(k => ["TZOFFSETFROM", "TZOFFSETTO", "DTSTART"].forEach(n => { if (!prop(k, n)) add(`${k.name} missing ${n}`); })); });
  const uids = new Set(), evs = cal.kids.filter(k => k.name === "VEVENT");
  const DATE = /^\d{8}$/, LOCAL = /^\d{8}T\d{6}$/, UTC = /^\d{8}T\d{6}Z$/;
  evs.forEach((e, i) => {
    const who = `event ${i + 1}`;
    ["UID", "DTSTAMP", "DTSTART", "SUMMARY"].forEach(n => { if (!prop(e, n)) add(`${who} missing ${n}`); });
    const u = prop(e, "UID"); if (uids.has(u)) add(`${who} duplicate UID`); uids.add(u);
    if (!UTC.test(prop(e, "DTSTAMP") || "")) add(`${who} DTSTAMP must be UTC`);
    const s = e.props.find(p => p.name === "DTSTART"), en = e.props.find(p => p.name === "DTEND");
    if (!en) add(`${who} missing DTEND`);
    else if (s) {
      const allDay = s.params.includes("VALUE=DATE");
      if (allDay) { if (!DATE.test(s.value) || !DATE.test(en.value) || !en.params.includes("VALUE=DATE")) add(`${who} bad all-day dates`); else if (en.value <= s.value) add(`${who} DTEND must be after DTSTART`); }
      else {
        if (!LOCAL.test(s.value) || !LOCAL.test(en.value)) add(`${who} bad date-time`);
        else if (en.value <= s.value) add(`${who} DTEND must be after DTSTART`);
        [s, en].forEach(x => { const z = (x.params.find(p => p.startsWith("TZID=")) || "").slice(5); if (!z || !tzids.has(z)) add(`${who} uses a time zone with no VTIMEZONE`); });
      }
    }
    e.props.filter(p => ["SUMMARY", "DESCRIPTION", "LOCATION"].includes(p.name)).forEach(p => { if (/(?<!\\)[;,]/.test(p.value.replace(/\\\\/g, ""))) add(`${who} ${p.name} has an unescaped , or ;`); if (/(?<!\\)\\(?![nN,;\\])/.test(p.value.replace(/\\\\/g, "\u0001"))) add(`${who} ${p.name} has a bad escape`); });
    if (!["CONFIRMED", "CANCELLED", "TENTATIVE", undefined].includes(prop(e, "STATUS"))) add(`${who} bad STATUS`);
  });
  return { errs, cal, evs };
}

