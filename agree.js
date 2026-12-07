/* Kids Tracker: the Agreement view, exposed as window.KTAgree. Read-only drawing shared by the family link, the signed-in home and the admin page.
   The rules are fixed text from the custody agreement ("me" = Mother/Wife, "co" = Father/Husband). The dates come from the page's own schedule
   (core.js) and school calendar, so this file reads nothing and saves nothing. Money and other non-schedule terms are left out on purpose. */
window.KTAgree = (() => {
  "use strict";
  const K = window.KTCore;
  const { DAY, ymd, fmt } = K;
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const D = n => fmt(n, { weekday: "short", month: "short", day: "numeric" });
  const schoolYearOf = today => { const x = new Date(today * DAY); return x.getUTCMonth() >= 6 ? x.getUTCFullYear() : x.getUTCFullYear() - 1; };

  let pick = null;   // the fall year of the school year shown; null = the current one

  // One school year (fall year F): Thanksgiving and Christmas of F, then spring, Mother's Day, Father's Day and summer of F + 1.
  function yearRows(sched, S, F, today) {
    const nm = w => w === "me" ? S().myName : S().coName;
    const chip = (w, txt) => `<span class="chip ${w === "co" ? "co" : "me"}">${esc(txt || nm(w))}</span>`;
    const isSchool = n => { const t = sched.schoolOn(n).t; return t === "school" || t === "half"; };
    const half = n => sched.schoolOn(n).t === "half";
    const per = (y, key) => sched.holidayPeriods(y).find(p => p.key === key);
    const calNote = y => `Dates show once the ${y}-${String(y + 1).slice(2)} school calendar is entered.`;
    const rows = [];
    const add = (what, who, when, end, opts) => rows.push(Object.assign({ what, who, when, end }, opts || {}));

    const tg = per(F, "tg");
    if (tg.missing) add("Thanksgiving", chip(tg.who), "School dismissal until school resumes. " + calNote(F), null);
    else add("Thanksgiving", chip(tg.who), `${D(tg.start)}${isSchool(tg.start) ? " after school" : ""} to ${D(tg.end + 1)} school drop-off`, tg.end);

    const b = sched.holidayPeriods(F), x1 = b.find(p => p.key === "xm1"), x2 = b.find(p => p.key === "xm2"), d26 = ymd(F, 11, 26);
    if (x1.missing) add("Christmas, first part", chip(x1.who), "School lets out until 2 p.m. Dec 26. " + calNote(F), null);
    else add("Christmas, first part", chip(x1.who), `${D(x1.start)}${isSchool(x1.start) ? " after school" + (half(x1.start) ? " (half day)" : "") : ""} to 2 p.m. ${D(d26)}`, x1.end);
    if (!x2 || x2.missing) add("Christmas, second part", chip(x1.who === "me" ? "co" : "me"), `2 p.m. ${D(d26)} until school resumes`, null);
    else add("Christmas, second part", chip(x2.who), `2 p.m. ${D(d26)} to ${D(x2.end + 1)} school drop-off`, x2.end);

    const r = sched.restartOf(F);
    if (r == null) add("Weekly schedule restarts", chip("me"), `First Friday after Christmas break, with ${esc(S().myName)}'s week. ` + calNote(F), null);
    else add("Weekly schedule restarts", chip("me"), `${D(r)} ${isSchool(r) ? "after school" : "at 5:30 p.m."} (first Friday after Christmas break)`, r);

    const Y = F + 1, first = Y % 2 === 1 ? "me" : "co", second = first === "me" ? "co" : "me", m1 = ymd(Y, 2, 1), m15 = ymd(Y, 2, 15);
    add("Summer week picks due", chip(first, nm(first) + " first"), `${esc(nm(first))} tells ${esc(nm(second))} by ${D(m1)}. ${esc(nm(second))} tells ${esc(nm(first))} by ${D(m15)}.`, m15);

    const sp = per(Y, "spring");
    // Agreement: Husband's years start at pickup after school on the last school day; Wife's years start at 6 p.m. that day. Both end 6 p.m. the evening before school.
    const spStart = n => sp.who === "co" ? `${D(n)} after school` : `6 p.m. ${D(n)}`;
    if (sp.missing) add("Spring break (Easter)", chip(sp.who), (sp.who === "co" ? "Pickup after school on the last school day" : "6 p.m. on the last school day") + " to 6 p.m. the evening before school resumes. " + calNote(F), null);
    else add("Spring break (Easter)", chip(sp.who), `${spStart(sp.start)} to 6 p.m. ${D(sp.end + 1)}`, sp.end);

    [["md", "Mother's Day weekend"], ["fd", "Father's Day weekend"]].forEach(([k, label]) => {
      const p = per(Y, k), fri = p.start, mon = p.end + 1;
      add(label, chip(p.who), isSchool(fri) ? `${D(fri)} after school to ${D(mon)} school drop-off` : `${D(fri)} to ${D(mon)}`, p.end);
    });

    const weeks = sched.holidayPeriods(Y).filter(p => p.key === "sum" && !p.missing).sort((a, c) => a.start - c.start);
    if (!weeks.length) add("Summer weeks", `<span class="chip plain">Not picked yet</span>`, "Two one-week periods each. The rest of summer follows the weekly schedule.", null, { open: true });
    else weeks.forEach(p => add("Summer week", chip(p.who), `${D(p.start)} to ${D(p.end + 1)} (7 nights)`, p.end));

    // Done = its last night is past. Next = the first one not done. Rows with no dates stay where they are.
    let nextSet = false;
    return rows.map(x => {
      const done = x.end != null && x.end < today;
      const next = !done && !nextSet && x.end != null && !x.open; if (next) nextSet = true;
      return `<li class="${done ? "done" : next ? "now" : ""}"><span class="ag-what">${esc(x.what)}${done ? ' <span class="ag-tag">Done</span>' : next ? ' <span class="ag-tag">Next</span>' : ""}</span>${x.who}
        <span class="ag-when">${x.when}</span></li>`;
    }).join("");
  }

  function rulesHtml(S) {
    const me = esc(S().myName), co = esc(S().coName);
    const c = (w, n) => `<span class="chip ${w}">${n}</span>`;
    const row = (name, odd, even, time, same) => `<div class="ag-r"><span class="ag-name">${name}</span>
      <span class="ag-who"><span class="ag-k">${same ? "Every year:" : "Odd years:"}</span>${odd}</span>
      <span class="ag-who${same ? " ag-same" : ""}"><span class="ag-k">Even years:</span>${even}</span>
      <span class="ag-time">${time}</span></div>`;
    return `<div class="ag-rules">
      <div class="ag-r ag-hdr"><span>Holiday</span><span>Odd years</span><span>Even years</span><span>From - to</span></div>
      ${row("Spring break (Easter weekend)", c("me", me), c("co", co), `Starts: ${co}'s years, pickup after school on the last school day. ${me}'s years, 6 p.m. on the last school day. Ends 6 p.m. the evening before school resumes.`)}
      ${row("Thanksgiving", c("co", co), c("me", me), "School dismissal until school resumes")}
      ${row("Christmas, first part", c("me", me), c("co", co), "School lets out until 2 p.m. Dec 26")}
      ${row("Christmas, second part", c("co", co), c("me", me), "2 p.m. Dec 26 until school resumes")}
      ${row("Mother's Day weekend", c("me", me), c("me", me), "Friday school release to Monday school drop-off", true)}
      ${row("Father's Day weekend", c("co", co), c("co", co), "Friday school release to Monday school drop-off", true)}
      ${row("Summer weeks: who picks first", c("me", me), c("co", co), "Two one-week periods each. First pick due by Mar 1, second by Mar 15. Miss the deadline: you still get your weeks but lose first choice.")}
    </div>`;
  }

  // The whole view. sched: the page's KTCore schedule (already rebuilt). S: returns { myName, coName }.
  function render(sched, S, today) {
    const now = schoolYearOf(today), F = pick == null ? now : pick;
    const yb = y => `<button type="button" data-agyear="${y}" aria-pressed="${y === F}">${y}-${String(y + 1).slice(2)}</button>`;
    const me = esc(S().myName);
    return `<p class="ag-intro">The custody agreement in one place. The calendar already follows these rules. A switch you both agree to always wins.</p>
    <div class="ag-cols">
      <div class="ag-col">
        <section class="panel" aria-labelledby="agYearT">
          <div class="panel-head"><h2 id="agYearT">Holidays this school year</h2>
            <div class="seg" role="group" aria-label="School year">${yb(now)}${yb(now + 1)}</div></div>
          <ul class="ag-list">${yearRows(sched, S, F, today)}</ul>
          <p class="hint">Dates come from the school calendar on the tracker. Odd and even years go by the calendar year the holiday falls in.</p>
        </section>
        <section class="panel" aria-labelledby="agWeekT">
          <div class="panel-head"><h2 id="agWeekT">Regular weeks</h2></div>
          <ul class="ag-plain">
            <li><strong>Week on, week off.</strong> Each week runs Friday to Friday.</li>
            <li><strong>Friday handoff:</strong> the parent starting their week picks up from school. No school that Friday: 5:30 p.m. pickup at the other parent's home.</li>
            <li><strong>Holidays win.</strong> Every holiday on this page replaces the regular week it lands in.</li>
            <li><strong>After Christmas:</strong> the weekly schedule restarts the first Friday after Christmas break, with ${me}'s week.</li>
            <li><strong>School calendar:</strong> the county school calendar sets every date, whether or not the kids are in class that day.</li>
          </ul>
        </section>
      </div>
      <div class="ag-col">
        <section class="panel" aria-labelledby="agRuleT">
          <div class="panel-head"><h2 id="agRuleT">Holiday rules</h2></div>
          ${rulesHtml(S)}
          <p class="hint">Source: custody agreement, Visitation and Holiday Visitation sections.</p>
        </section>
      </div>
    </div>`;
  }
  // The school year buttons. Returns true when the click was one of them (the page then draws the view again).
  function click(e) {
    const b = e.target.closest("[data-agyear]"); if (!b) return false;
    pick = Number(b.dataset.agyear); return true;
  }

  return { render, click, schoolYearOf };
})();
