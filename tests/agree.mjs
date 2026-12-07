/* Kids Tracker harness: the Agreement view (agree.js) and the January rotation restart (core.js). Test tooling only, never shipped.
   Run through run.mjs. Uses the synthetic school calendar in fixtures/db.json and made-up dates only. */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const clone = x => JSON.parse(JSON.stringify(x));
const T_ACT = { day: "2026-12-01", instant: "2026-12-01T12:00:00-05:00" };
const text = html => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

// core.js and agree.js in a bare sandbox: no page, no network.
function loadLib(root) {
  const box = { window: {} }; vm.createContext(box);
  for (const f of ["core.js", "agree.js"]) vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), box, { filename: f });
  return box.window;
}
function schedFor(W, breaksRows, anchor = "2026-10-02") {
  const breaks = {}; breaksRows.forEach(b => { breaks[b.year] = clone(b.data); });
  const st = { settings: { myName: "Heather", coName: "Brett", anchor }, swaps: new Map(), breaks };
  const s = W.KTCore.schedule(st); s.rebuild(); return { s, st };
}
// The rows of the school-year list, as [what, who, when] in plain text.
function rows(html) {
  const ul = (html.match(/<ul class="ag-list">([\s\S]*?)<\/ul>/) || [])[1] || "";
  return [...ul.matchAll(/<li class="([^"]*)">([\s\S]*?)<\/li>/g)].map(m => {
    const what = text((m[2].match(/<span class="ag-what">([\s\S]*?)<\/span>(?=\s*<span class="chip)/) || [])[1] || "");
    const who = text((m[2].match(/<span class="chip[^"]*">([\s\S]*?)<\/span>/) || [])[1] || "");
    const when = text((m[2].match(/<span class="ag-when">([\s\S]*?)<\/span>/) || [])[1] || "");
    return [m[1] || "-", what, who, when];
  });
}

export function agreeUnitChecks(h, root) {
  const { expectAll, check, BASE_DB } = h;
  const G = "agreement";
  const W = loadLib(root), K = W.KTCore, T = K.toNum;

  // ---- January restart: zero change where the old continuous rotation already agreed, and a real restart when it did not ----
  {
    const { s } = schedFor(W, BASE_DB.breaks);
    const old = n => (((Math.floor((n - T("2026-10-02")) / 7)) % 2) + 2) % 2 === 0 ? "me" : "co";
    const diff = []; for (let n = T("2026-10-02"); n <= T("2027-12-31"); n++) if (s.rotation(n) !== old(n)) diff.push(K.toStr(n));
    check(G, "rotation restart changes no night from 2026-10-02 to 2027-12-31 on the fixture calendar (the Jan 8, 2027 restart is already Heather's week)", !diff.length, diff.slice(0, 10));
    const b2 = clone(BASE_DB.breaks); b2.find(b => b.year === 2027).data.xmL = "2027-12-17"; b2.find(b => b.year === 2027).data.xmR = "2028-01-11";
    const { s: s2 } = schedFor(W, b2);
    const who = d => s2.scheduled(T(d));
    expectAll(G, "rotation restarts with Heather's week on the first Friday after Christmas break (synthetic: school resumes Tue Jan 11, 2028, so Fri Jan 14); the nights before it are Brett's; continuous alternation would have given Brett", [
      ["restart day", K.toStr(s2.restartOf(2027)), "2028-01-14"], ["Jan 11-13 (between school resuming and the restart)", ["2028-01-11", "2028-01-12", "2028-01-13"].map(who), ["co", "co", "co"]],
      ["Jan 14-20 (restart week)", ["2028-01-14", "2028-01-17", "2028-01-20"].map(who), ["me", "me", "me"]], ["Jan 21 (next week)", who("2028-01-21"), "co"],
      ["old rule for Jan 14", old(T("2028-01-14")), "co"], ["no Christmas dates: restartOf is null", s2.restartOf(2030), null]]);
    expectAll(G, "a no-school Friday handoff reads \"at 5:30 p.m.\" (the agreement's time)", [["Fri 2026-10-16 teacher workday", s.handoffTime(T("2026-10-16")), "at 5:30 p.m."]]);
    // Spring break start: 6 p.m. in Heather's (odd) years, after school in Brett's (even) years. Synthetic 2028 spring, Fri Mar 24 to Mon Apr 3.
    const b3 = clone(BASE_DB.breaks); b3.find(b => b.year === 2027).data.firstDay = "2027-08-11"; b3.push({ year: 2028, data: { lastDay: "2028-05-26", spL: "2028-03-24", spR: "2028-04-03", school: [] } });
    const { s: s3 } = schedFor(W, b3);
    expectAll(G, "spring break start: \"at 6 p.m.\" in Heather's year (Fri Apr 2, 2027) and \"after school\" in Brett's year (Fri Mar 24, 2028, after Heather's Thursday); both end at 6 p.m.", [
      ["2027 start", s3.handoffTime(T("2027-04-02")), "at 6 p.m."], ["2028 holders Thu/Fri", [s3.scheduled(T("2028-03-23")), s3.scheduled(T("2028-03-24"))], ["me", "co"]],
      ["2028 start", s3.handoffTime(T("2028-03-24")), "after school"], ["2027 end", s3.handoffTime(T("2027-04-11")), "at 6 p.m."]]);
  }

  // ---- The school-year list, tied out to the agreement's rules ----
  {
    const { s, st } = schedFor(W, BASE_DB.breaks), S = () => st.settings, today = T(T_ACT.day);
    const html = W.KTAgree.render(s, S, today);
    expectAll(G, "2026-27 list on Tue Dec 1, 2026 (fixture calendar): even-year Thanksgiving and Christmas reverse, odd-year spring and summer picks, Mother's and Father's Day, picked summer weeks; Done and Next tags", [
      ["rows", rows(html), [
        ["done", "Thanksgiving Done", "Heather", "Fri, Nov 20 after school to Mon, Nov 30 school drop-off"],
        ["now", "Christmas, first part Next", "Brett", "Fri, Dec 18 after school (half day) to 2 p.m. Sat, Dec 26"],
        ["-", "Christmas, second part", "Heather", "2 p.m. Sat, Dec 26 to Tue, Jan 5 school drop-off"],
        ["-", "Weekly schedule restarts", "Heather", "Fri, Jan 8 after school (first Friday after Christmas break)"],
        ["-", "Summer week picks due", "Heather first", "Heather tells Brett by Mon, Mar 1. Brett tells Heather by Mon, Mar 15."],
        ["-", "Spring break (Easter)", "Heather", "6 p.m. Fri, Apr 2 to 6 p.m. Sun, Apr 11"],
        ["-", "Mother's Day weekend", "Heather", "Fri, May 7 after school to Mon, May 10 school drop-off"],
        ["-", "Father's Day weekend", "Brett", "Fri, Jun 18 to Mon, Jun 21"],
        ["-", "Summer week", "Heather", "Fri, Jun 18 to Fri, Jun 25 (7 nights)"],
        ["-", "Summer week", "Brett", "Mon, Jul 12 to Mon, Jul 19 (7 nights)"]]]]);
    W.KTAgree.click({ target: { closest: () => ({ dataset: { agyear: "2027" } }) } });
    const next = W.KTAgree.render(s, S, today);
    W.KTAgree.click({ target: { closest: () => ({ dataset: { agyear: "2026" } }) } });
    expectAll(G, "2027-28 list: odd-year Thanksgiving Brett, Christmas Heather then Brett, even-year spring Brett and Brett picks first; missing break dates say so instead of guessing", [
      ["rows", rows(next), [
        ["-", "Thanksgiving", "Brett", "School dismissal until school resumes. Dates show once the 2027-28 school calendar is entered."],
        ["-", "Christmas, first part", "Heather", "School lets out until 2 p.m. Dec 26. Dates show once the 2027-28 school calendar is entered."],
        ["-", "Christmas, second part", "Brett", "2 p.m. Sun, Dec 26 until school resumes"],
        ["-", "Weekly schedule restarts", "Heather", "First Friday after Christmas break, with Heather's week. Dates show once the 2027-28 school calendar is entered."],
        ["now", "Summer week picks due Next", "Brett first", "Brett tells Heather by Wed, Mar 1. Heather tells Brett by Wed, Mar 15."],
        ["-", "Spring break (Easter)", "Brett", "Pickup after school on the last school day to 6 p.m. the evening before school resumes. Dates show once the 2027-28 school calendar is entered."],
        ["-", "Mother's Day weekend", "Heather", "Fri, May 12 to Mon, May 15"],
        ["-", "Father's Day weekend", "Brett", "Fri, Jun 16 to Mon, Jun 19"],
        ["-", "Summer weeks", "Not picked yet", "Two one-week periods each. The rest of summer follows the weekly schedule."]]]]);

    // Rules table: odd and even year holder for every row, straight from the agreement
    const rules = [...html.matchAll(/<div class="ag-r"><span class="ag-name">([\s\S]*?)<\/span>([\s\S]*?)<span class="ag-time">([\s\S]*?)<\/span><\/div>/g)]
      .map(m => [text(m[1]), [...m[2].matchAll(/<span class="chip (me|co)">/g)].map(x => x[1]).join("/")]);
    expectAll(G, "Holiday rules table: odd/even holders match the agreement (spring Wife odd, Thanksgiving Father odd, Christmas Mother first part odd, Mother's and Father's Day every year, summer Mother picks first odd)", [
      ["rules", rules, [["Spring break (Easter weekend)", "me/co"], ["Thanksgiving", "co/me"], ["Christmas, first part", "me/co"], ["Christmas, second part", "co/me"],
        ["Mother's Day weekend", "me/me"], ["Father's Day weekend", "co/co"], ["Summer weeks: who picks first", "me/co"]]]]);
    const all = text(html);
    expectAll(G, "Agreement view has schedule terms only: no money terms, no decision-making, no \"who drives\" line, no em or en dashes, names escaped", [
      ["money", /\$|support|expense|income/i.test(all), false], ["decisions", /final call|legal custody|Who drives/i.test(all), false], ["dashes", /[\u2013\u2014]/.test(all), false],
      ["5:30 rule", /No school that Friday: 5:30 p\.m\./.test(all), true]]);
    const evil = { myName: "<img src=x onerror=alert(1)>", coName: "Brett" };
    const xss = W.KTAgree.render(s, () => evil, today);
    check(G, "names from settings are escaped everywhere in the Agreement view", !/<img/i.test(xss) && /&lt;img/.test(xss), (xss.match(/.{40}<img.{20}/i) || [""])[0]);
  }
}

export async function agreePageChecks(h) {
  const { open, close, check, expectAll, settle, familyResponse, BASE_DB } = h;
  const G = "agreement page";
  const pause = s => s.page.waitForTimeout(150);   // the family link has no fake supabase to settle on
  const fam = (db, at) => body => ({ json: body && body.p_token === "TESTTOKEN" ? familyResponse(db, { at }) : null });
  const st = s => s.page.evaluate(() => {
    const vis = id => { const e = document.getElementById(id); return !!e && !e.hidden && e.getClientRects().length > 0; };
    const cur = [...document.querySelectorAll("#homeBtns [aria-current]")].filter(a => a.getClientRects().length).map(a => a.textContent.trim());
    return { sched: vis("famContent"), agree: vis("famAgree"), hash: location.hash, cur, rows: document.querySelectorAll("#famAgree .ag-list li").length };
  });

  // ---- Family link: switch to Agreement and back, address keeps the token, a refresh keeps the view ----
  {
    const s = await open("family", "agreement: family link", { at: T_ACT, respond: fam(BASE_DB, T_ACT.instant) }), p = s.page;
    const a = await st(s);
    await p.locator('#homeBtns [data-view="agree"]').click(); await pause(s); const b = await st(s);
    await p.reload(); await p.waitForFunction(() => !document.getElementById("famAgree").hidden, null, { timeout: 8000 }); const c = await st(s);
    await p.locator('#homeBtns [data-view="sched"]').click(); await pause(s); const d = await st(s);
    const leaks = await p.evaluate(() => [...document.querySelectorAll("a[href]")].map(x => x.getAttribute("href")).filter(x => /k=/.test(x)));
    const sb = await p.evaluate(() => !!window.supabase || !!window.KTEditor);
    await close(s);
    expectAll(G, "family link: opens on Schedule; Agreement shows the view with the token kept (#k=TESTTOKEN&v=agree); a refresh stays on Agreement; Schedule returns and drops v=agree; no link carries the token; no sign-in code loads", [
      ["start", a, { sched: true, agree: false, hash: "#k=TESTTOKEN", cur: ["Schedule"], rows: 0 }],
      ["agreement", { ...b, rows: b.rows > 0 }, { sched: false, agree: true, hash: "#k=TESTTOKEN&v=agree", cur: ["Agreement"], rows: true }],
      ["after refresh", { agree: c.agree, hash: c.hash, cur: c.cur }, { agree: true, hash: "#k=TESTTOKEN&v=agree", cur: ["Agreement"] }],
      ["back", { sched: d.sched, agree: d.agree, hash: d.hash, cur: d.cur }, { sched: true, agree: false, hash: "#k=TESTTOKEN", cur: ["Schedule"] }],
      ["links with the token", leaks, []], ["supabase or editor loaded", sb, false]]);
  }

  // ---- Deep link to an activity forces the Schedule view ----
  {
    const s = await open("family", "agreement: deep link", { at: T_ACT, respond: fam(BASE_DB, T_ACT.instant), hash: "#k=TESTTOKEN&v=agree" }), p = s.page;
    const a = await st(s);
    await p.evaluate(() => { location.hash = "#k=TESTTOKEN"; }); await p.waitForFunction(() => !document.getElementById("famContent").hidden, null, { timeout: 8000 }); const b = await st(s);
    await close(s);
    expectAll(G, "opening #k=TESTTOKEN&v=agree lands on Agreement; changing the address back to #k=TESTTOKEN returns to Schedule", [["opened", { agree: a.agree, sched: a.sched }, { agree: true, sched: false }], ["after", { agree: b.agree, sched: b.sched }, { agree: false, sched: true }]]);
  }

  // ---- Signed-in home: ./#v=agree (from the Activities page switch) opens the Agreement view ----
  {
    const s = await open("home", "agreement: home", { at: T_ACT, hash: "#v=agree", fake: { db: clone(BASE_DB), role: "parent" } });
    await s.page.waitForFunction(() => !document.getElementById("famAgree").hidden, null, { timeout: 8000 }).catch(() => {});
    const a = await st(s); await close(s);
    expectAll(G, "signed-in home opened at ./#v=agree shows the Agreement view with Agreement current", [["view", { agree: a.agree, sched: a.sched, cur: a.cur, has: a.rows > 0 }, { agree: true, sched: false, cur: ["Agreement"], has: true }]]);
  }

  // ---- Admin: Agreement button swaps the workspace and back ----
  {
    const s = await open("admin", "agreement: admin", { at: T_ACT }), p = s.page;
    const v = () => p.evaluate(() => ({ app: !document.getElementById("vApp").hidden, agree: !document.getElementById("aAgree").hidden, btn: document.getElementById("agreeBtn").textContent.trim(), pressed: document.getElementById("agreeBtn").getAttribute("aria-pressed"), rows: document.querySelectorAll("#aAgree .ag-list li").length }));
    const a = await v(); await p.locator("#agreeBtn").click(); await settle(s); const b = await v();
    await p.locator('#aAgree [data-agyear]:not([aria-pressed="true"])').click(); await settle(s);
    const yr = await p.evaluate(() => document.querySelector('#aAgree [data-agyear][aria-pressed="true"]').textContent.trim());
    await p.locator("#agreeBtn").click(); await settle(s); const c = await v();
    await close(s);
    expectAll(G, "admin: Agreement swaps the workspace for the view (button reads Back to schedule), the school-year switch works, and Back to schedule restores the workspace", [
      ["start", a, { app: true, agree: false, btn: "Agreement", pressed: "false", rows: 0 }], ["open", { ...b, rows: b.rows > 0 }, { app: false, agree: true, btn: "Back to schedule", pressed: "true", rows: true }],
      ["year switch", yr, "2027-28"], ["back", { app: c.app, agree: c.agree, btn: c.btn }, { app: true, agree: false, btn: "Agreement" }]]);
  }

  // ---- No sideways scroll on the Agreement view, phone to wide, light and dark ----
  {
    const bad = [];
    for (const [kind, label, o] of [["family", "family link", { respond: fam(BASE_DB, T_ACT.instant), hash: "#k=TESTTOKEN&v=agree" }], ["home", "home", { hash: "#v=agree", fake: { db: clone(BASE_DB), role: "parent" } }]]) {
      for (const dark of [false, true]) {
        const s = await open(kind, `agreement: scroll ${label}`, { at: T_ACT, dark, ...o });
        await s.page.waitForFunction(() => !document.getElementById("famAgree").hidden, null, { timeout: 8000 }).catch(() => bad.push(`${label}: Agreement view never showed`));
        for (const w of [375, 768, 900, 1440]) {
          await s.page.setViewportSize({ width: w, height: 900 }); await s.page.waitForTimeout(120);
          const x = await s.page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, document.body.scrollWidth]);
          if (x[0] > x[1] || x[2] > x[1]) bad.push(`${label} ${w}px ${dark ? "dark" : "light"}: ${x.join("/")}`);
        }
        await close(s);
      }
    }
    check(G, "no sideways scroll on the Agreement view at 375, 768, 900 and 1440 on the family link and the home, light and dark", !bad.length, bad);
  }
}
