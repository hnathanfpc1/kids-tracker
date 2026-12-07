/* Kids Tracker test harness: the "Calendar feed" section of the admin page. Test tooling only, never shipped with the site.
   Run through run.mjs ("npm test"). Uses the fake Supabase (lib/fake-supabase.js), which answers feed_list, feed_create and feed_revoke
   the way migration 10 does: the secret part of a link comes back from feed_create once and is in no list. Everything here is made up. */
const SEED = [
  { id: "f0000000-0000-4000-8000-0000000000a1", label: "Brett", created_at: "2026-12-01T15:00:00+00:00", last_used_at: "2026-12-06T13:05:00+00:00", revoked_at: null },
  { id: "f0000000-0000-4000-8000-0000000000a2", label: "Work laptop", created_at: "2026-12-03T15:00:00+00:00", last_used_at: null, revoked_at: null },
  { id: "f0000000-0000-4000-8000-0000000000a3", label: "Old phone", created_at: "2026-11-20T15:00:00+00:00", last_used_at: "2026-11-25T10:00:00+00:00", revoked_at: "2026-11-30T15:00:00+00:00" },
];
const SECRET43 = /^[A-Za-z0-9_-]{43}$/;

export async function feedUiChecks(h) {
  const { open, check, expectAll, settle, takeCalls } = h;
  const G = "feed ui";
  const panel = s => s.page.evaluate(() => {
    const vis = e => !!e && !e.hidden && !!(e.offsetWidth || e.offsetHeight);
    const rows = [...document.querySelectorAll("#feedList .feed-row")].map(r => ({ label: r.querySelector(".fl").textContent, meta: r.querySelector(".fm").textContent, off: r.classList.contains("off"),
      revoke: !!r.querySelector("[data-feed-ask]"), ask: r.querySelector(".ask") ? r.querySelector(".ask").textContent.replace(/\s+/g, " ").trim() : "" }));
    return { shown: vis(document.getElementById("feedT")), heading: (document.getElementById("feedT") || {}).textContent, status: (document.getElementById("feedStatus") || {}).textContent,
      rows, note: (document.querySelector("#feedList > li.hint") || {}).textContent || "", box: vis(document.getElementById("feedNew")), url: document.getElementById("feedUrl").textContent, boxFor: document.getElementById("feedNewFor").textContent,
      makeOff: document.getElementById("feedMake").disabled, nameOff: document.getElementById("feedName").disabled, bodyText: document.body.innerText, scrollW: document.documentElement.scrollWidth, winW: window.innerWidth };
  });

  // ---- 1. Empty, then make a link ----
  {
    const s = await open("admin", "calendar feed: make a link", { at: h.T19 }), p = s.page;
    await takeCalls(s);
    const a = await panel(s);
    expectAll(G, "no links yet: the section shows, status Off, an empty list and a name box", [["heading", a.heading, "Calendar feed"], ["shown", a.shown, true], ["status", a.status, "Off"], ["rows", a.rows, []], ["inputs on", [a.makeOff, a.nameOff], [false, false]], ["no secret box", a.box, false]]);

    await p.click("#feedMake"); await settle(s);
    check(G, "Make link with no name asks for one and calls nothing", (await takeCalls(s)).filter(c => c.rpc === "feed_create").length === 0 && (await panel(s)).box === false);

    await p.fill("#feedName", "  Brett  "); await p.click("#feedMake"); await settle(s);
    const calls = await takeCalls(s), b = await panel(s);
    expectAll(G, "making a link calls feed_create with the name, then reloads the list", [["calls", calls.map(c => c.rpc), ["feed_create", "feed_list"]], ["args", calls[0].args, { p_label: "  Brett  ".trim() }]]);
    const m = /^https:\/\/kt-mock\.invalid\/functions\/v1\/feed\/(.{43})\.ics$/.exec(b.url);
    check(G, "the full link is shown once: the Edge Function address, then the 43 character secret, then .ics", !!m && SECRET43.test(m[1]), b.url);
    expectAll(G, "the box names who it is for, the list shows the new link, and the name box is cleared", [["box", [b.box, b.boxFor], [true, "Link for Brett"]], ["status", b.status, "1 link on"], ["row", b.rows.map(r => [r.label, r.meta.replace(/Made [A-Za-z]+ \d+\. /, "Made X. ")]), [["Brett", "Made X. Never opened."]]], ["name", await p.inputValue("#feedName"), ""]]);
    const listCall = (await p.evaluate(() => window.__KT_FAKE__.feeds));
    check(G, "the secret appears in the page only in the one box (not in the list, not elsewhere)", !!m && b.bodyText.split(m[1]).length === 2 && !JSON.stringify(listCall).includes(m[1]));

    await p.click("#feedDone"); await settle(s);
    const c = await panel(s);
    check(G, "I've copied it clears the link from the page and hides the box", c.box === false && c.url === "" && !!m && !c.bodyText.includes(m[1]));
    await p.reload(); await h.ready(s); await settle(s);
    const d = await panel(s);
    check(G, "after a reload the link is nowhere on the page and the box is closed (the fake forgets its list on reload, the real table does not)", !!m && !d.bodyText.includes(m[1]) && d.box === false && d.url === "", d.url);
    check(G, "no console errors in the whole flow", s.errors.filter(e => !/integrity/.test(e)).length === 0, s.errors.join(" | "));
  }

  // ---- 2. Seeded list: last used, never used, revoked; revoke with a confirm ----
  {
    const s = await open("admin", "calendar feed: list and revoke", { at: h.T19, fake: { feeds: SEED } }), p = s.page;
    await takeCalls(s);
    const a = await panel(s);
    expectAll(G, "the list shows newest first with last opened, never opened and revoked; only live links offer Revoke", [
      ["status", a.status, "2 links on"],
      ["labels", a.rows.map(r => r.label), ["Work laptop", "Brett", "Old phone"]],
      ["Brett", /^Made Dec 1\. Last opened Dec 6, \d{1,2}:\d{2} [ap]\.m\.\.$/.test(a.rows[1].meta), true],
      ["Work laptop", a.rows[0].meta, "Made Dec 3. Never opened."],
      ["Old phone", [a.rows[2].meta, a.rows[2].off, a.rows[2].revoke], ["Made Nov 20. Revoked Nov 30.", true, false]],
      ["revoke offered", a.rows.map(r => r.revoke), [true, true, false]]]);
    check(G, "the list holds no secret and no hash", !/[A-Za-z0-9_-]{43}/.test(a.rows.map(r => r.label + r.meta).join(" ")));

    await p.click('[data-feed-ask="f0000000-0000-4000-8000-0000000000a1"]');
    const q = await panel(s);
    expectAll(G, "Revoke asks first and says what happens", [["ask", q.rows[1].ask, "Stop Brett's link? Their calendar stops updating.RevokeCancel"], ["no call yet", (await takeCalls(s)).filter(c => c.rpc === "feed_revoke").length, 0]]);
    await p.click("[data-feed-no]");
    check(G, "Cancel closes the question and revokes nothing", (await panel(s)).rows[1].ask === "" && (await takeCalls(s)).filter(c => c.rpc === "feed_revoke").length === 0);
    await p.click('[data-feed-ask="f0000000-0000-4000-8000-0000000000a1"]'); await p.click('[data-feed-yes="f0000000-0000-4000-8000-0000000000a1"]'); await settle(s);
    const calls = await takeCalls(s), r = await panel(s);
    expectAll(G, "confirming calls feed_revoke with that link's id, reloads the list and shows it revoked", [["calls", calls.map(c => c.rpc), ["feed_revoke", "feed_list"]], ["args", calls[0].args, { p_id: "f0000000-0000-4000-8000-0000000000a1" }],
      ["status", r.status, "1 link on"], ["Brett", [r.rows[1].off, r.rows[1].revoke, /Revoked Dec 7\.$/.test(r.rows[1].meta)], [true, false, true]]]);
    check(G, "no console errors", s.errors.filter(e => !/integrity/.test(e)).length === 0, s.errors.join(" | "));
  }

  // ---- 3. Database step not run yet: the page still works ----
  {
    const s = await open("admin", "calendar feed: not set up", { at: h.T19, fake: { feed: "missing" } });
    const a = await panel(s);
    expectAll(G, "before migration 10 the section says so, the inputs are off, and the rest of the page loads", [["status", a.status, "Not set up"], ["inputs off", [a.makeOff, a.nameOff], [true, true]],
      ["note", /migration 10/.test(a.note), true], ["page", await s.page.evaluate(() => !document.getElementById("vApp").hidden), true]]);
    check(G, "no console errors", s.errors.filter(e => !/integrity/.test(e)).length === 0, s.errors.join(" | "));
  }

  // ---- 4. Phone width, light and dark ----
  for (const dark of [false, true]) {
    const s = await open("admin", `calendar feed: phone ${dark ? "dark" : "light"}`, { at: h.T19, mobile: true, dark, fake: { feeds: SEED } });
    const a = await panel(s);
    check(G, `375px ${dark ? "dark" : "light"}: no horizontal scroll with the list showing`, a.scrollW <= a.winW && a.rows.length === 3, `${a.scrollW} > ${a.winW}`);
  }
}
