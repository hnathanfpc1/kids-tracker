#!/usr/bin/env node
/* Kids Tracker calendar feed: database tests. Runs supabase/schema.sql (which includes migration 10) in a throwaway in-memory
   PostgreSQL (PGlite, real PostgreSQL compiled to WebAssembly) with stand-ins for Supabase's roles and auth schema, then proves:
     - the anon key and signed-in users cannot read or write feed_tokens, and cannot run the service-only functions
     - only an admin can create, list and revoke links; a parent cannot
     - feed_create stores only the SHA-256 hash; the link appears nowhere in the database
     - an unknown link and a revoked link get the same answer (null); a live one stamps last_used_at and counts toward the limit
     - kt_feed_payload returns the editor view with no private notes, calendar links, coordinates or home addresses
     - the whole chain (create, fetch through the real handler, revoke, fetch again) works end to end
   PGlite is a dev dependency in tests/package.json (npm install in the tests folder). KT_PGLITE_DIR can point at another copy.
   Nothing here touches the real Supabase project. Test data is the made-up fixtures in tests/fixtures. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, "..");
const dir = process.env.KT_PGLITE_DIR;
let PGlite, pgcrypto;
try {
  ({ PGlite } = await import(dir ? pathToFileURL(path.join(dir, "dist/index.js")).href : "@electric-sql/pglite"));
  ({ pgcrypto } = await import(dir ? pathToFileURL(path.join(dir, "dist/contrib/pgcrypto.js")).href : "@electric-sql/pglite/contrib/pgcrypto"));
} catch (e) { console.error("PGlite is not installed. Set KT_PGLITE_DIR to a copy of node_modules/@electric-sql/pglite (see the top of this file)."); process.exit(2); }

await import(path.join(ROOT, "supabase/functions/feed/shim.js"));
await import("./lib/payload.js");
const { handle } = await import(path.join(ROOT, "supabase/functions/feed/handler.js"));
const { sha256Hex } = await import(path.join(ROOT, "supabase/functions/feed/build.js"));
const { validate } = await import("./lib/ics.mjs");
const P = globalThis.KTTestPayload;
delete globalThis.window;   // the shim added it for the shared page code; PGlite would mistake this for a browser

const results = [];
const rec = (name, ok, detail) => results.push({ name, ok, detail });
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); rec(name, ok, ok ? "" : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
const truthy = (name, v, detail = "") => rec(name, !!v, v ? "" : detail);

// ---------- a Supabase-shaped database ----------
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(`
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema extensions;
create extension pgcrypto schema extensions;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, deleted_at timestamptz, banned_until timestamptz,
  is_anonymous boolean default false, is_sso_user boolean default false);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
-- Supabase's defaults: every new table and function in public is open to all three roles until a migration closes it.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`);
await db.exec(fs.readFileSync(path.join(ROOT, "supabase/schema.sql"), "utf8"));
rec("schema.sql (with migration 10) loads", true);
// Running the migration file on its own, a second time, must be safe.
await db.exec(fs.readFileSync(path.join(ROOT, "supabase/migrations/10_calendar_feed.sql"), "utf8"));
rec("migration 10 is safe to run again", true);

const ADMIN = "11111111-1111-4111-8111-111111111111", PARENT = "22222222-2222-4222-8222-222222222222", NOBODY = "33333333-3333-4333-8333-333333333333";
await db.exec(`
insert into auth.users (id, email, email_confirmed_at) values ('${ADMIN}', 'admin@example.invalid', now()), ('${PARENT}', 'parent@example.invalid', now()), ('${NOBODY}', 'nobody@example.invalid', now());
insert into public.app_users (email, role, user_id) values ('admin@example.invalid', 'admin', '${ADMIN}'), ('parent@example.invalid', 'parent', '${PARENT}');`);

// Seed the made-up fixtures into the real tables (triggers off so rows land exactly as the fixtures say).
const J = f => JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", f), "utf8"));
const fx = { ...J("db.json"), ...J("acts.json") };
await db.exec("set session_replication_role = replica");
for (const t of ["settings", "breaks", "swaps", "swap_details", "kids", "homes", "places", "teams", "events", "event_comments", "event_log"]) {
  if (!Array.isArray(fx[t]) || !fx[t].length) continue;
  const have = new Set((await db.query("select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [t])).rows.map(r => r.column_name));
  for (const row of fx[t]) {   // one row at a time, only the columns the fixture row names, so column defaults still apply
    const cols = Object.keys(row).filter(k => have.has(k) && row[k] !== undefined);
    await db.query(`insert into public.${t} (${cols.map(c => `"${c}"`).join(", ")}) select ${cols.map(c => `"${c}"`).join(", ")} from jsonb_populate_record(null::public.${t}, $1::jsonb)`, [JSON.stringify(Object.fromEntries(cols.map(c => [c, row[c]])))]);
  }
}
await db.exec("set session_replication_role = origin");

// Run one statement as a Supabase role. Returns { rows } or { error }.
async function as(role, sub, sql, params = []) {
  try {
    await db.exec(`set role ${role}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub || ""]);
    const r = await db.query(sql, params);
    return { rows: r.rows };
  } catch (e) { return { error: String(e.message || e) }; }
  finally { await db.exec("reset role"); }
}
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const denied = r => !!r.error && /permission denied|not allowed/i.test(r.error);

// ---------- structure ----------
{
  const t = (await db.query(`select relrowsecurity as rls, (select count(*) from pg_policies where tablename = 'feed_tokens') as policies from pg_class where oid = 'public.feed_tokens'::regclass`)).rows[0];
  eq("feed_tokens has row level security on and no policy", [t.rls, Number(t.policies)], [true, 0]);
  const privs = (await db.query(`select r, p, has_table_privilege(r, 'public.feed_tokens', p) as h from unnest(array['anon','authenticated','public']) r, unnest(array['select','insert','update','delete','truncate','references','trigger']) p`)).rows;
  eq("the public key and signed-in users hold no right at all on feed_tokens", privs.filter(x => x.h), []);
  const cols = (await db.query(`select column_name from information_schema.columns where table_name = 'feed_tokens' order by ordinal_position`)).rows.map(x => x.column_name);
  eq("columns: owner, label, created_at, last_used_at, revoked_at, plus the hash, id and rate limit counters", cols, ["id", "owner", "label", "token_hash", "created_at", "last_used_at", "revoked_at", "hit_window_start", "hit_count"]);
}

{
  const sp = (await db.query("select proname, proconfig::text as c from pg_proc where pronamespace = 'public'::regnamespace and proname in ('feed_create','feed_list','feed_revoke','feed_open','kt_feed_payload') order by 1")).rows;
  truthy("every feed function pins its search_path, and feed_create's starts with pg_catalog so nothing in public can shadow gen_random_bytes", sp.length === 5 && sp.every(r => /search_path/.test(r.c)) && /search_path=pg_catalog, extensions/.test(sp.find(r => r.proname === "feed_create").c), JSON.stringify(sp));
}

// ---------- anon: denied everywhere ----------
for (const [what, sql, params] of [
  ["select from feed_tokens", "select * from public.feed_tokens", []],
  ["insert into feed_tokens", `insert into public.feed_tokens (owner, label, token_hash) values ('${ADMIN}', 'x', repeat('a', 64))`, []],
  ["update feed_tokens", "update public.feed_tokens set revoked_at = null", []],
  ["delete from feed_tokens", "delete from public.feed_tokens", []],
  ["feed_create", "select public.feed_create('x')", []],
  ["feed_list", "select public.feed_list()", []],
  ["feed_revoke", `select public.feed_revoke('${ADMIN}')`, []],
  ["feed_open", "select public.feed_open(repeat('a', 64), 5, 60)", []],
  ["kt_feed_payload", "select public.kt_feed_payload(null, null)", []],
]) { const r = await as("anon", "", sql, params); truthy(`anon: ${what} is denied`, denied(r), JSON.stringify(r)); }

// ---------- signed in with no role: denied. A parent is allowed the three link functions (below) but never the table or the service functions ----------
for (const [what, sql] of [["feed_create", "select public.feed_create('x')"], ["feed_list", "select public.feed_list()"], ["feed_revoke", `select public.feed_revoke('${ADMIN}')`]])
  truthy(`an account with no role: ${what} is denied`, denied(await as("authenticated", NOBODY, sql)), "");
for (const [who, sub] of [["parent", PARENT], ["an account with no role", NOBODY]]) {
  truthy(`${who}: reading feed_tokens directly is denied`, denied(await as("authenticated", sub, "select * from public.feed_tokens")), "");
  truthy(`${who}: writing feed_tokens directly is denied`, denied(await as("authenticated", sub, `update public.feed_tokens set revoked_at = null`)) && denied(await as("authenticated", sub, `insert into public.feed_tokens (owner, label, token_hash) values ('${sub}', 'x', repeat('a', 64))`)), "");
  truthy(`${who}: feed_open and kt_feed_payload are denied`, denied(await as("authenticated", sub, "select public.feed_open(repeat('a', 64), 5, 60)")) && denied(await as("authenticated", sub, "select public.kt_feed_payload(null, null)")), "");
}
truthy("even an admin cannot read feed_tokens directly (only the functions and the service role can)", denied(await as("authenticated", ADMIN, "select * from public.feed_tokens")), "");
truthy("an admin cannot call feed_open or kt_feed_payload (service role only)", denied(await as("authenticated", ADMIN, "select public.feed_open(repeat('a', 64), 5, 60)")) && denied(await as("authenticated", ADMIN, "select public.kt_feed_payload(null, null)")), "");

// ---------- admin: create, hash, list ----------
const made = (await as("authenticated", ADMIN, "select public.feed_create('  Brett  ') as r")).rows?.[0]?.r;
truthy("admin: feed_create returns the link's secret part once, 43 URL-safe characters", made && /^[A-Za-z0-9_-]{43}$/.test(made.token), JSON.stringify(made));
eq("the label is trimmed", made.label, "Brett");
{
  const row = (await db.query("select * from public.feed_tokens where id = $1", [made.id])).rows[0];
  eq("the stored hash is the SHA-256 of the link (computed here, in Node, independently)", row.token_hash, crypto.createHash("sha256").update(made.token).digest("hex"));
  eq("and the same value the Edge Function computes", row.token_hash, await sha256Hex(made.token));
  eq("the owner is the admin's account", row.owner, ADMIN);
  const all = JSON.stringify((await db.query("select to_jsonb(f) as j from public.feed_tokens f")).rows);
  truthy("the link itself is stored nowhere in the table", !all.includes(made.token));
  const dump = (await db.query(`select string_agg(prosrc, ' ') as s from pg_proc where proname like 'feed_%'`)).rows[0].s;
  truthy("and the functions do not write it anywhere else", !dump.includes("insert into public.feed_tokens (owner, label, token_hash, token"));
}
const second = (await as("authenticated", ADMIN, "select public.feed_create('Backup') as r")).rows[0].r;
truthy("two links are different", second.token !== made.token && second.id !== made.id);
{
  const l = (await as("authenticated", ADMIN, "select public.feed_list() as l")).rows[0].l;
  eq("feed_list shows id, label, created_at, last_used_at, revoked_at and who made it, nothing else", Object.keys(l[0]).sort(), ["by", "created_at", "id", "label", "last_used_at", "revoked_at"]);
  truthy("feed_list holds neither a link nor a hash", !JSON.stringify(l).includes(made.token) && !JSON.stringify(l).includes(crypto.createHash("sha256").update(made.token).digest("hex")));
  eq("newest first, both live, never used", [l.map(x => x.label), l.map(x => x.last_used_at), l.map(x => x.revoked_at)], [["Backup", "Brett"], [null, null], [null, null]]);
}
for (const bad of ["", "   ", "x".repeat(61)]) truthy(`a label of ${JSON.stringify(bad.length > 10 ? bad.length + " characters" : bad)} is refused`, !!(await as("authenticated", ADMIN, "select public.feed_create($1)", [bad])).error, "");
{
  for (let i = 0; i < 8; i++) await as("authenticated", ADMIN, "select public.feed_create($1)", ["L" + i]);
  truthy("an eleventh live link is refused", /Too many/.test((await as("authenticated", ADMIN, "select public.feed_create('one more')")).error || ""), "");
}

// ---------- service role: open, last_used, rate limit, revoke ----------
const open = async (token, limit = 5, secs = 600) => (await as("service_role", "", "select public.feed_open($1, $2, $3) as r", [await sha256Hex(token), limit, secs])).rows[0].r;
const unknown = await open("Unknown_Unknown_Unknown_Unknown_Unknown_123");
eq("an unknown link opens to null", unknown, null);
const first = await open(made.token);
eq("a live link opens to its label and not limited", first, { label: "Brett", limited: false });
truthy("opening stamps last_used_at", (await db.query("select last_used_at from public.feed_tokens where id = $1", [made.id])).rows[0].last_used_at != null);
{
  const flags = []; for (let i = 0; i < 5; i++) flags.push((await open(made.token, 5, 600)).limited);
  eq("with a limit of 5 per window: requests 2 to 5 pass and the 6th is limited", flags, [false, false, false, false, true]);
  await db.query("update public.feed_tokens set hit_window_start = now() - interval '11 minutes' where id = $1", [made.id]);
  eq("when the window has passed the count starts over", (await open(made.token, 5, 600)).limited, false);
}
{
  const rv = (await as("authenticated", ADMIN, "select public.feed_revoke($1) as r", [second.id])).rows[0].r;
  eq("admin: feed_revoke returns true for a live link, false the second time", [rv, (await as("authenticated", ADMIN, "select public.feed_revoke($1) as r", [second.id])).rows[0].r], [true, false]);
  eq("a revoked link opens to null, exactly like an unknown one", [await open(second.token), await open("Unknown_Unknown_Unknown_Unknown_Unknown_123")], [null, null]);
  truthy("revoking stamps revoked_at and keeps the row", (await db.query("select revoked_at from public.feed_tokens where id = $1", [second.id])).rows[0].revoked_at != null);
  const l = (await as("authenticated", ADMIN, "select public.feed_list() as l")).rows[0].l;
  truthy("feed_list shows the revoked link with its revoked_at", l.find(x => x.id === second.id).revoked_at != null);
  eq("revoking frees a slot under the ten-link limit", /Too many/.test((await as("authenticated", ADMIN, "select public.feed_create('after revoke')")).error || ""), false);
}

// ---------- parent (Brett) makes, sees and revokes his own links ----------
{
  await db.query("update public.feed_tokens set revoked_at = now() where revoked_at is null");
  const adminLink = (await as("authenticated", ADMIN, "select public.feed_create('Heather phone') as r")).rows[0].r;
  const mine = (await as("authenticated", PARENT, "select public.feed_create(' Work calendar ') as r")).rows?.[0]?.r;
  truthy("parent: feed_create works and returns a 43 character secret once", mine && SECRET.test(mine.token) && mine.label === "Work calendar", JSON.stringify(mine));
  const row = (await db.query("select owner, token_hash from public.feed_tokens where id = $1", [mine.id])).rows[0];
  eq("the owner is the parent's account and only the hash is stored", [row.owner, row.token_hash], [PARENT, crypto.createHash("sha256").update(mine.token).digest("hex")]);
  const pl = (await as("authenticated", PARENT, "select public.feed_list() as l")).rows[0].l;
  eq("parent: feed_list shows only the parent's own links, with no secret, hash or other person's link", [pl.map(x => x.label), Object.keys(pl[0]).sort(), JSON.stringify(pl).includes(mine.token), JSON.stringify(pl).includes(adminLink.id)], [["Work calendar"], ["by", "created_at", "id", "label", "last_used_at", "revoked_at"], false, false]);
  await db.query("update public.feed_tokens set created_at = created_at - interval '1 hour' where id = $1", [adminLink.id]);   // the test runs inside one transaction, so now() ties; space them so "newest first" is testable
  truthy("feed_create takes a transaction advisory lock before counting, so parallel creates cannot pass the caps together",
    /pg_advisory_xact_lock/.test((await db.query("select prosrc from pg_proc where proname = 'feed_create' and pronamespace = 'public'::regnamespace")).rows[0].prosrc));
  const al = (await as("authenticated", ADMIN, "select public.feed_list() as l")).rows[0].l;
  eq("admin: feed_list shows both, newest first, with who made each", al.filter(x => x.revoked_at == null).map(x => [x.label, x.by]), [["Work calendar", "parent"], ["Heather phone", "admin"]]);
  eq("parent: revoking the admin's link does nothing (false, the same as no such link)", (await as("authenticated", PARENT, "select public.feed_revoke($1) as r", [adminLink.id])).rows[0].r, false);
  eq("and the admin's link still opens", (await open(adminLink.token)).label, "Heather phone");
  eq("parent: revoking a made-up id is false too", (await as("authenticated", PARENT, "select public.feed_revoke('99999999-9999-4999-8999-999999999999') as r")).rows[0].r, false);
  eq("admin can revoke the parent's link", (await as("authenticated", ADMIN, "select public.feed_revoke($1) as r", [mine.id])).rows[0].r, true);
  eq("and it then opens to null", await open(mine.token), null);
  const own = []; for (let i = 0; i < 4; i++) own.push((await as("authenticated", PARENT, "select public.feed_create($1) as r", ["P" + i])).error || "ok");
  eq("a parent can have 3 live links of their own: the 4th is refused", own.map(x => /Too many/.test(x) ? "refused" : x), ["ok", "ok", "ok", "refused"]);
  truthy("and that does not stop the admin making one", !(await as("authenticated", ADMIN, "select public.feed_create('Heather again') as r")).error, "");
  const p2 = (await as("authenticated", PARENT, "select public.feed_list() as l")).rows[0].l.find(x => x.label === "P0");
  eq("parent: revoking their own link works", (await as("authenticated", PARENT, "select public.feed_revoke($1) as r", [p2.id])).rows[0].r, true);
  truthy("parent: a label of 61 characters or none is refused", !!(await as("authenticated", PARENT, "select public.feed_create($1)", ["x".repeat(61)])).error && !!(await as("authenticated", PARENT, "select public.feed_create('')")).error, "");
}

// ---------- the real payload ----------
const now = Date.parse("2026-12-07T15:00:00Z");
const pay = (await as("service_role", "", "select public.kt_feed_payload('2026-11-07', '2027-12-07') as p")).rows[0].p;
{
  const s = JSON.stringify(pay);
  eq("kt_feed_payload has the schedule and activity keys and nothing else: no comments, no change log", Object.keys(pay).sort(), ["breaks", "changed_at", "events", "kids", "places", "settings", "swaps", "teams", "window"]);
  const marks = ["ICAL-SECRET-MARK", "UID-SECRET-MARK", "PRIVATE-ALPHA", "HOME-ADDR-MARK", "UNSHARED-", "pnote", "track_from", "ical_url", "\"lat\"", "\"lng\"", "555-555"];
  eq("it holds no private note, calendar link, coordinates, home address, phone number or totals date", marks.filter(m => s.includes(m)), []);
  const js = P.activities(fx, "2026-11-07", "2027-12-07", false, now);
  eq("the events in the real SQL answer are the events the test mirror (and so the page tests) expect", pay.events.map(e => e.id).sort(), js.events.map(e => e.id).sort());
  eq("same for kids, teams and places", [pay.kids.map(x => x.id).sort(), pay.teams.map(x => x.id).sort(), pay.places.map(x => x.id).sort()], [js.kids.map(x => x.id).sort(), js.teams.map(x => x.id).sort(), js.places.map(x => x.id).sort()]);
  eq("settings carry the names and anchor only", Object.keys(pay.settings).sort(), ["anchor", "co_name", "my_name"]);
}

// ---------- end to end through the real handler and the real SQL ----------
{
  const logs = [];
  const deps = { now: () => now, log: o => logs.push(o),
    rpc: async (name, args) => {
      const sql = name === "feed_open" ? "select public.feed_open($1, $2, $3) as r" : "select public.kt_feed_payload($1, $2) as r";
      const r = await as("service_role", "", sql, name === "feed_open" ? [args.p_hash_hex, args.p_limit, args.p_window_secs] : [args.p_from, args.p_to]);
      if (r.error) throw new Error("rpc");
      return r.rows[0].r;
    } };
  const url = t => new Request(`https://x.supabase.co/functions/v1/feed/${t}.ics`);
  await db.query("update public.feed_tokens set revoked_at = now() where revoked_at is null and label <> 'Brett'");   // clear the links the checks above made, under the ten-link limit
  const fresh = (await as("authenticated", ADMIN, "select public.feed_create('Brett') as r")).rows;
  const tok = fresh[0].r.token, id = fresh[0].r.id;
  const ok = await handle(url(tok), deps), body = await ok.text();
  eq("a link made by feed_create fetches a calendar", [ok.status, ok.headers.get("Content-Type")], [200, "text/calendar; charset=utf-8"]);
  eq("and that calendar passes the structure check", validate(body).errs, []);
  truthy("it has the Dec 1 soccer practice and the Christmas holiday", /SUMMARY:Ava: Soccer practice/.test(body) && /Christmas\\, first part/.test(body));
  truthy("last_used_at on the admin list is now set", (await as("authenticated", ADMIN, "select public.feed_list() as l")).rows[0].l.find(x => x.id === id).last_used_at != null);
  await as("authenticated", ADMIN, "select public.feed_revoke($1)", [id]);
  const gone = await handle(url(tok), deps), never = await handle(url("Never_Made_".repeat(4).slice(0, 43)), deps);
  eq("after revoke the same link gets the same plain 404 as a link that never existed", [gone.status, await gone.text(), never.status, await never.text()], [404, "Not found", 404, "Not found"]);
  eq("every log line holds only the label and a timestamp", logs.map(o => Object.keys(o).sort().join(",")).filter(k => k !== "at,label"), []);
  truthy("no log line or response holds the link", !JSON.stringify(logs).includes(tok) && !body.includes(tok));
}

// ---------- migration 12: rls_auto_enable() is not callable by the public key or signed-in users ----------
// The live function is Supabase-managed and not in schema.sql, so the test makes a stand-in with the same body and the same
// default grants a Supabase project gives new functions (anon, authenticated, service_role), plus the ensure_rls event trigger.
{
  await db.exec(`
create function public.rls_auto_enable() returns event_trigger language plpgsql security definer set search_path to 'pg_catalog' as $f$
declare cmd record; tbl name;
begin
  for cmd in select * from pg_event_trigger_ddl_commands() where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') and object_type in ('table', 'partitioned table') loop
    if cmd.schema_name is not null and cmd.schema_name in ('public') then
      select c.relname into tbl from pg_catalog.pg_class c where c.oid = cmd.objid;
      execute format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
    end if;
  end loop;
end $f$;
create event trigger ensure_rls on ddl_command_end when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') execute function public.rls_auto_enable();`);
  const can = async r => (await db.query("select has_function_privilege($1, 'public.rls_auto_enable()', 'execute') as h", [r])).rows[0].h;
  eq("control: before migration 12 the stand-in is callable by anon and signed-in users, as on the live project", [await can("anon"), await can("authenticated")], [true, true]);
  const m12 = fs.readFileSync(path.join(ROOT, "supabase/migrations/12_rls_auto_enable_lockdown.sql"), "utf8");
  await db.exec(m12);
  await db.exec(m12);
  rec("migration 12 runs, and is safe to run again", true);
  eq("anon and signed-in users cannot execute rls_auto_enable(); service_role and the owner still can", [await can("anon"), await can("authenticated"), await can("service_role"), await can("postgres")], [false, false, true, true]);
  eq("the PUBLIC pseudo-role holds no EXECUTE either", (await db.query("select count(*)::int as n from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.proname = 'rls_auto_enable' and a.grantee = 0")).rows[0].n, 0);
  truthy("anon calling it through the API is denied", denied(await as("anon", "", "select public.rls_auto_enable()")), "");
  truthy("a signed-in admin calling it is denied", denied(await as("authenticated", ADMIN, "select public.rls_auto_enable()")), "");
  truthy("a signed-in parent calling it is denied", denied(await as("authenticated", PARENT, "select public.rls_auto_enable()")), "");
  await db.exec("create table public.kt_probe_new_table (id int)");
  eq("the ensure_rls event trigger still turns on RLS for a new public table after the revoke", (await db.query("select relrowsecurity as r from pg_class where oid = 'public.kt_probe_new_table'::regclass")).rows[0].r, true);
  await db.exec("drop table public.kt_probe_new_table");
}

let bad = 0;
results.forEach(r => { if (!r.ok) bad++; console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok || !r.detail ? "" : "\n      " + r.detail}`); });
console.log(`\n${results.length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
