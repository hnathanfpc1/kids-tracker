/* Kids Tracker: the parts the two signed-in pages share (admin.html and activities.html).
     1. The email and password sign-in card.
     2. The "Text an update?" sheet: opens Messages with a prefilled note. Nothing is sent automatically.
   Both pages use the same element ids for these (vSignin, email, password, txtScrim, txtBody, txtTo, txtGo and so on). */
window.KTEditor = (() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- Sign-in ----------
  const client = cfg => window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  // show(id) switches between the page's cards. enter() runs once someone is signed in.
  async function signin(sb, { show, enter }) {
    sb.auth.onAuthStateChange((ev, session) => {
      if (session && (ev === "SIGNED_IN" || ev === "INITIAL_SESSION") && $("vApp").hidden) setTimeout(enter, 0);
      if (ev === "SIGNED_OUT") show("vSignin");
    });
    const { data } = await sb.auth.getSession();
    if (data && data.session) enter(); else show("vSignin");

    $("sendCode").onclick = async () => {
      const email = $("email").value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $("signinMsg").textContent = "Enter your email address."; return; }
      $("sendCode").disabled = true;
      const dl = location.hash.match(/[#&]e=([0-9A-Za-z-]{8,64})/);   // the emailed link comes back without the #e= part, so remember the activity (good for an hour)
      try { if (dl) localStorage.setItem("kt-open", dl[1] + "|" + Date.now()); } catch (e) {}
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split("#")[0] } });
      $("sendCode").disabled = false;
      if (error) { $("signinMsg").textContent = "Couldn't send the email: " + error.message; return; }
      $("signinMsg").textContent = "Check your email and tap the Sign in link on this same device. It brings you right back here, signed in.";
    };
    $("pwSignIn").onclick = async () => {
      const email = $("email").value.trim().toLowerCase(), password = $("password").value;
      if (!email || !password) { $("signinMsg").textContent = "Enter your email and password."; return; }
      $("pwSignIn").disabled = true;
      const { error } = await sb.auth.signInWithPassword({ email, password });
      $("pwSignIn").disabled = false;
      if (error) $("signinMsg").textContent = "That email and password didn't match. Check them and try again.";
    };
    $("email").addEventListener("keydown", e => { if (e.key === "Enter") $("password").focus(); });
    $("password").addEventListener("keydown", e => { if (e.key === "Enter") $("pwSignIn").click(); });
    // Reload after signing out so nothing from the session (contacts, phone numbers, the last text) stays in the page.
    const out = async () => { try { await sb.auth.signOut(); } finally { show("vSignin"); location.replace(location.pathname); } };
    $("signOut").onclick = out; $("signOut2").onclick = out;
  }

  // ---------- Who a text can go to ----------
  // Always in this order: Brett, Heather, Angie (Grandma). Numbers come from the contacts table.
  // Until any number is entered there, the two numbers in config.js are used so nothing breaks.
  const ORDER = ["co", "me", "grandma"];
  const GRANDMA_LABEL = "Angie (Grandma)";
  const phoneOk = p => String(p || "").replace(/[^\d+]/g, "");     // what goes into the Messages link
  function whoFromName(name, names) {
    const n = String(name || "").trim().toLowerCase();
    if (/^(mom|grandma|angie)\b/.test(n)) return "grandma";
    if (n && n === String(names.co || "").toLowerCase()) return "co";
    if (n && n === String(names.me || "").toLowerCase()) return "me";
    return null;
  }
  // rows: the contacts table (or nothing). cfg: config.js. names: { me, co } from the schedule settings.
  function recipients(rows, cfg, names) {
    const by = {};
    (Array.isArray(rows) ? rows : []).forEach(r => { if (r && ORDER.includes(r.who)) by[r.who] = { label: r.label, phone: r.phone }; });
    if (!ORDER.some(w => by[w] && phoneOk(by[w].phone))) {
      (cfg && Array.isArray(cfg.contacts) ? cfg.contacts : []).forEach(c => { const w = c && whoFromName(c.name, names); if (w && !(by[w] && phoneOk(by[w].phone))) by[w] = { label: (by[w] && by[w].label) || "", phone: c.phone }; });
    }
    const fallback = { me: names.me || "Heather", co: names.co || "Brett", grandma: GRANDMA_LABEL };
    return ORDER.map(w => ({ who: w, label: String((by[w] && by[w].label) || "").trim() || fallback[w], phone: phoneOk(by[w] && by[w].phone) }));
  }

  // ---------- The text sheet ----------
  const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
  let cur = { people: [], link: null, linkText: "" };
  function smsHref() {
    const phones = cur.people.filter(p => { const el = $("to-" + p.who); return el && el.checked && !el.disabled; }).map(p => p.phone);
    const body = encodeURIComponent($("txtBody").value);
    if (!phones.length) return `sms:${isApple ? "&" : "?"}body=${body}`;
    return isApple ? `sms://open?addresses=${phones.join(",")}&body=${body}` : `sms:${phones.join(",")}?body=${body}`;
  }
  const checkedWho = () => cur.people.filter(p => { const el = $("to-" + p.who); return el && el.checked && !el.disabled; }).map(p => p.who);
  // The link line can depend on who is checked (the family link only works for Angie). Keep it in step if the box still holds it.
  function relink() {
    if (!cur.link) return;
    const next = cur.link(checkedWho()) || "", body = $("txtBody").value;
    if (next !== cur.linkText && cur.linkText && body.includes(cur.linkText)) $("txtBody").value = body.split(cur.linkText).join(next);
    cur.linkText = next;
  }
  let wired = false;
  function wire() {
    if (wired) return; wired = true;
    $("txtBody").addEventListener("input", () => { $("txtGo").href = smsHref(); });
    $("txtTo").addEventListener("change", () => { relink(); $("txtGo").href = smsHref(); });
    $("txtGo").addEventListener("click", () => { setTimeout(() => { $("txtScrim").hidden = true; }, 300); });
  }
  // body: the message. people: from recipients(). me: who is signed in ("me" or "co"); shown, but unchecked and off.
  // checked: who to tick (default: everyone else with a number). link(whoList): optional; its result is added as the last line.
  function openText({ body, people, me, checked, link }) {
    wire();
    cur = { people: people || [], link: link || null, linkText: "" };
    const want = p => p.who !== me && !!p.phone && (checked ? checked.includes(p.who) : true);
    const any = cur.people.some(p => p.who !== me && p.phone);
    $("txtTo").innerHTML = any ? cur.people.map(p => {
      const off = p.who === me || !p.phone;
      return `<label${off ? ` class="off"` : ""}><input type="checkbox" id="to-${p.who}"${want(p) ? " checked" : ""}${off ? " disabled" : ""}> ${esc(p.label)}${p.who === me ? " (you)" : !p.phone ? " (no number yet)" : ""}</label>`;
    }).join("") : `<p class="sub">No contacts set up. Messages will open and you can pick who to send to.</p>`;
    let text = body;
    if (cur.link) { cur.linkText = cur.link(checkedWho()) || ""; if (cur.linkText) text += "\n" + cur.linkText; }
    $("txtBody").value = text;
    $("txtGo").href = smsHref();
    $("txtScrim").hidden = false;
  }

  // ---------- Calendar feed panel (admin.html and activities.html use the same element ids: feedT, feedStatus, feedList, feedNew, ...) ----------
  // Read-only .ics links for named people. The page only ever holds a link's secret part for the moment it is made: it is shown in one
  // box, cleared by "I've copied it", and never written to the list, to storage or to a log. opts: toast, fail, coName() for "made by" on the admin list.
  function feedPanel(sb, cfg, opts) {
    const { toast, fail } = opts;
    let feeds = null, asking = null;
    const K = () => window.KTActs;
    const stamp = iso => `${K().stampDay(iso)}, ${K().stampTime(iso)}`;
    function render() {
      const live = Array.isArray(feeds) ? feeds.filter(x => !x.revoked_at) : [];
      $("feedStatus").textContent = feeds === false ? "Not set up" : live.length ? live.length + (live.length === 1 ? " link on" : " links on") : "Off";
      $("feedMake").disabled = feeds === false; $("feedName").disabled = feeds === false;
      $("feedList").innerHTML = feeds === false ? `<li class="hint" style="margin:0">The calendar feed needs one database step first (migration 10). Until it is run, links can't be made here.</li>`
        : (feeds || []).map(x => {
          const by = x.by === "parent" && opts.coName ? ` by ${opts.coName()}` : "";
          const when = x.revoked_at ? `Made ${K().stampDay(x.created_at)}${by}. Revoked ${K().stampDay(x.revoked_at)}.` : `Made ${K().stampDay(x.created_at)}${by}. ${x.last_used_at ? "Last opened " + stamp(x.last_used_at) + "." : "Never opened."}`;
          const ask = asking === x.id ? `<div class="ask"><span>Stop ${esc(x.label)}'s link? Their calendar stops updating.</span><button class="btn danger" type="button" data-feed-yes="${esc(x.id)}">Revoke</button><button class="link-btn" type="button" data-feed-no="1">Cancel</button></div>` : "";
          return `<li class="feed-row${x.revoked_at ? " off" : ""}"><span class="fl">${esc(x.label)}</span><span class="fm">${esc(when)}</span>${x.revoked_at || ask ? "" : `<span class="fa"><button class="link-btn" type="button" data-feed-ask="${esc(x.id)}">Revoke</button></span>`}${ask}</li>`;
        }).join("");
    }
    // A database where migration 10 has not run says so (false). Any other failure keeps what the page already had.
    async function load() {
      try { const r = await sb.rpc("feed_list"); feeds = r.error ? (/PGRST202|42883/.test(r.error.code || "") ? false : (feeds || [])) : r.data; } catch (e) { feeds = feeds || []; }
      render();
    }
    async function make() {
      const name = $("feedName").value.trim();
      if (!name) { toast("Type a name for the link."); $("feedName").focus(); return; }
      try {
        const { data, error } = await sb.rpc("feed_create", { p_label: name }); if (error) throw error;
        $("feedNewFor").textContent = `Link for ${data.label}`;
        $("feedUrl").textContent = `${String(cfg.url).replace(/\/+$/, "")}/functions/v1/feed/${data.token}.ics`;
        $("feedNew").hidden = false; $("feedName").value = "";
        await load(); toast("Link ready. Copy it now.");
      } catch (e) { fail("make the calendar link", e); }
    }
    function done() { $("feedUrl").textContent = ""; $("feedNew").hidden = true; }
    async function copy() {
      const text = $("feedUrl").textContent; if (!text) return;
      try { await navigator.clipboard.writeText(text); toast("Link copied. Paste it into the calendar now."); }
      catch (e) { const r = document.createRange(); r.selectNodeContents($("feedUrl")); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast("Link selected. Copy it from here."); }
    }
    async function revoke(id) {
      try { const { error } = await sb.rpc("feed_revoke", { p_id: id }); if (error) throw error; asking = null; await load(); toast("Link revoked. It stops working on the next refresh."); }
      catch (e) { fail("revoke the link", e); }
    }
    $("feedMake").onclick = make; $("feedCopy").onclick = copy; $("feedDone").onclick = done;
    $("feedName").addEventListener("keydown", e => { if (e.key === "Enter") make(); });
    $("feedList").addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.feedAsk) { asking = b.dataset.feedAsk; render(); }
      else if (b.dataset.feedNo) { asking = null; render(); }
      else if (b.dataset.feedYes) revoke(b.dataset.feedYes);
    });
    return { load, render };
  }

  return { client, signin, recipients, openText, feedPanel, GRANDMA_LABEL, ORDER };
})();
