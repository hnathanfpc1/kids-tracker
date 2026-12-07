-- Kids Tracker migration 10: calendar feed (read-only .ics link for a named person)
--
-- What this does
--   1. Adds the table feed_tokens. One row per calendar link: who made it (owner), a label (the person it is for),
--      when it was made, when it was last opened, and when it was revoked. The link itself is never stored.
--      Only its SHA-256 hash is, so a database read cannot rebuild a working link.
--   2. Row level security is on and there is no policy, no grant for the public key and no grant for signed-in users.
--      The only readers are the four functions below and the Edge Function (service role).
--   3. Three functions for the admin page and the parent's Activities page: feed_create(label), feed_list(), feed_revoke(id).
--      Admin can make, see and revoke every link. A parent (Brett) can make links for himself (3 live at most), sees only
--      his own and can revoke only his own. Nobody else can call them. A parent never reads the table itself.
--      The link is made here, in the database, from 32 random bytes (pgcrypto), and handed back once.
--      Nothing keeps it. feed_list() never returns a link or a hash.
--   4. Two functions that only the Edge Function (service role) can run:
--      feed_open(hash, limit, window): finds a live (not revoked) link by its hash, stamps last_used_at and counts the
--        request for a basic per-link rate limit. An unknown hash and a revoked one give the same answer: null.
--      kt_feed_payload(from, to): the schedule and every activity in the date range, the same data Brett's signed-in
--        view reads (get_editor_schedule), without the comments or the change log.
--
-- What the feed can show (it is Brett's view, nothing more)
--   Who has the kids, switches with their reason and shared note, holidays, kids' names, activities with places,
--   addresses, times, gear and notes. It never carries the private note (pnote), the totals start date, phone numbers,
--   home addresses, map coordinates, calendar links, or any id or token.
--
-- Safe to run twice. No personal data. No deletes. Ship this BEFORE deploying the Edge Function.
-- Run order: after 06 to 09.

-- pgcrypto supplies gen_random_bytes. On Supabase it already exists (in the extensions schema); this does nothing then.
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------
create table if not exists public.feed_tokens (
  id               uuid primary key default gen_random_uuid(),
  owner            uuid not null,                          -- the admin account that made the link (auth.uid())
  label            text not null,                          -- who the link is for, shown on the admin page and in the log
  token_hash       text not null,                          -- lowercase hex SHA-256 of the link's secret part. Never the secret itself
  created_at       timestamptz not null default now(),
  last_used_at     timestamptz,
  revoked_at       timestamptz,
  hit_window_start timestamptz,                            -- rate limit: start of the current window
  hit_count        integer not null default 0,             -- rate limit: requests in the current window
  constraint feed_tokens_label_check check (char_length(btrim(label)) between 1 and 60),
  constraint feed_tokens_hash_check  check (token_hash ~ '^[0-9a-f]{64}$')
);
create unique index if not exists feed_tokens_hash_key on public.feed_tokens (token_hash);

alter table public.feed_tokens enable row level security;
-- No policy on purpose: with row level security on, that is deny-all for anyone but the service role and the owner role.
-- Nothing is granted to the public key or to signed-in users either, so a direct request gets "permission denied".
revoke all on public.feed_tokens from public, anon, authenticated;

-- ---------------------------------------------------------------
-- Make a link. Returns the link's secret part ONCE. 43 URL-safe characters (32 random bytes).
-- Admin (Heather) or parent (Brett): each makes links for themselves. At most 10 live links in all, and a parent
-- at most 3 live links of their own, so a parent cannot use up the admin's room.
-- ---------------------------------------------------------------
create or replace function public.feed_create(p_label text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, extensions as $$
declare
  v_role  text := public.my_role();
  v_label text := btrim(coalesce(p_label, ''));
  v_token text;
  v_id    uuid;
  v_at    timestamptz;
begin
  if v_role is null or v_role not in ('admin', 'parent') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if char_length(v_label) not between 1 and 60 then
    raise exception 'Give the link a name of 1 to 60 characters' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('kt_feed_create'));   -- one create at a time, so parallel calls cannot slip past the caps below
  if (select count(*) from public.feed_tokens where revoked_at is null) >= 10
     or (v_role = 'parent' and (select count(*) from public.feed_tokens where revoked_at is null and owner = auth.uid()) >= 3) then
    raise exception 'Too many live calendar links. Revoke one first' using errcode = '54000';
  end if;
  v_token := translate(encode(gen_random_bytes(32), 'base64'), '+/=', '-_');   -- '=' is dropped: translate has no third replacement
  insert into public.feed_tokens (owner, label, token_hash)
    values (auth.uid(), v_label, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
    returning id, created_at into v_id, v_at;
  return jsonb_build_object('id', v_id, 'label', v_label, 'created_at', v_at, 'token', v_token);
end
$$;
revoke execute on function public.feed_create(text) from public, anon;
grant  execute on function public.feed_create(text) to authenticated;

-- ---------------------------------------------------------------
-- List links. No secret, no hash. Admin sees every link, with who made it ('admin' or 'parent', null if that person
-- is no longer on the sign-in list). A parent sees only the links they made.
-- ---------------------------------------------------------------
create or replace function public.feed_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := public.my_role();
begin
  if v_role is null or v_role not in ('admin', 'parent') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'id', f.id, 'label', f.label, 'created_at', f.created_at,
            'last_used_at', f.last_used_at, 'revoked_at', f.revoked_at,
            'by', (select a.role from public.app_users a where a.user_id = f.owner))
          order by f.created_at desc, f.id), '[]'::jsonb)
          from public.feed_tokens f
          where v_role = 'admin' or f.owner = auth.uid());
end
$$;
revoke execute on function public.feed_list() from public, anon;
grant  execute on function public.feed_list() to authenticated;

-- ---------------------------------------------------------------
-- Revoke a link. Takes effect on the next request (the feed's one-hour cache is in the calendar app).
-- Admin can revoke any link. A parent can revoke only a link they made (any other id gives false, the same as no such link).
-- Returns true when a live link was revoked.
-- ---------------------------------------------------------------
create or replace function public.feed_revoke(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.my_role();
  v_n    integer;
begin
  if v_role is null or v_role not in ('admin', 'parent') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.feed_tokens set revoked_at = now()
    where id = p_id and revoked_at is null and (v_role = 'admin' or owner = auth.uid());
  get diagnostics v_n = row_count;
  return v_n > 0;
end
$$;
revoke execute on function public.feed_revoke(uuid) from public, anon;
grant  execute on function public.feed_revoke(uuid) to authenticated;

-- ---------------------------------------------------------------
-- Edge Function only: open a link by its hash.
--   Returns null for an unknown hash and for a revoked link (the same answer, so nothing hints at why).
--   Otherwise stamps last_used_at, counts the request in the current window and returns the label and whether the
--   link is over its limit. p_hash_hex is the lowercase hex SHA-256 of the secret part of the link.
-- ---------------------------------------------------------------
create or replace function public.feed_open(p_hash_hex text, p_limit integer, p_window_secs integer)
returns jsonb language sql volatile security definer set search_path = public as $$
  with cur as (
    select f.id,
           (f.hit_window_start is null or f.hit_window_start <= now() - make_interval(secs => greatest(p_window_secs, 1))) as fresh
    from public.feed_tokens f
    where f.token_hash = p_hash_hex and f.revoked_at is null
    for update
  ), upd as (
    update public.feed_tokens f set
      hit_window_start = case when cur.fresh then now() else f.hit_window_start end,
      hit_count        = case when cur.fresh then 1 else f.hit_count + 1 end,
      last_used_at     = now()
    from cur where f.id = cur.id
    returning f.label, f.hit_count
  )
  select jsonb_build_object('label', upd.label, 'limited', upd.hit_count > p_limit) from upd
$$;
revoke execute on function public.feed_open(text, integer, integer) from public, anon, authenticated;
grant  execute on function public.feed_open(text, integer, integer) to service_role;

-- ---------------------------------------------------------------
-- Edge Function only: the schedule and all activities from p_from to p_to, built by the same two internal functions
-- the app reads (kt_schedule_core and kt_activities with the signed-in editor view), with the comments and the change log
-- taken out: the feed never shows them, so they never leave the database. Nothing is copied by whole row.
-- ---------------------------------------------------------------
create or replace function public.kt_feed_payload(p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.kt_schedule_core() || (public.kt_activities(p_from, p_to, false) - 'comments' - 'log')
$$;
revoke execute on function public.kt_feed_payload(date, date) from public, anon, authenticated;
grant  execute on function public.kt_feed_payload(date, date) to service_role;

-- The Edge Function never calls the two internal functions directly, but it must be able to run through the one above.
-- (security definer already covers that. This only makes sure nothing here is open to the public key.)
revoke execute on function public.kt_schedule_core() from public, anon, authenticated;
revoke execute on function public.kt_activities(date, date, boolean) from public, anon, authenticated;

-- PostgreSQL 17 "maintain" right, same guard as migration 09.
do $maintain$
begin
  if current_setting('server_version_num')::int >= 170000 then
    revoke maintain on public.feed_tokens from public, anon, authenticated;
  end if;
end
$maintain$;
