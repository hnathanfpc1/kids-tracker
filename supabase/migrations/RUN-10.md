# How to run migration 10 (calendar feed), deploy the feed, and make Brett's link

Plan on about fifteen minutes. **Order: file 10 first, then deploy the Edge Function, then make the link.** The admin page's Calendar feed section shows "Not set up" until 10 has run, and the feed address answers 404 until the function is deployed. Nothing on the live schedule, family link or Activities page changes.

**Status, 2026-12-07:** steps 1 to 3 are done on the live project (run through the Supabase connector at Heather's request): migration 10 after a rolled-back dry run, then the `feed` Edge Function with JWT checking off. The live check showed RLS on, 0 policies, 5 functions, no access for the public key or signed-in users to the table, and a plain 404 for an unknown link. No links exist yet. A real link has not been fetched live. The admin and Activities page sections are on branch `feature/calendar-feed` and are not live until it is merged to `main`.

## What 10 does, in plain words

- Adds one table, `feed_tokens`: one row per calendar link (who it is for, when it was made, when it was last opened, when it was revoked). The link itself is **not stored**, only a one-way fingerprint of it (SHA-256), so reading the table cannot rebuild a working link.
- Nobody can read that table directly, not the public key and not you signed in. Only the Edge Function (with the service role) and four small functions can.
- Three functions for the admin page and Brett's Activities page: make a link (returns the secret part once), list links (no secret), revoke a link. Heather sees and revokes all links. Brett sees and revokes only his own and can hold 3 live links.
- Two service-only functions for the Edge Function: open a link by its fingerprint (stamps last-used, counts requests for a rate limit) and read the schedule and activities for a date range.
- Changes no existing table, rule, trigger or function. Safe to run twice. No schedule data is touched.

## Before a real run (developer, with your OK)

Same pattern as 09: dry-run the file in one transaction that ends in a forced error, confirm from a separate call that nothing persisted, then run it. No backup of existing data is needed because 10 only adds a table and functions, but the project rule is a dry run first. The same file was run against a throwaway PostgreSQL in the tests (`tests/feed-sql.mjs`, 63 checks). That is not the real project.

## Step 1: run file 10

1. Open https://supabase.com/dashboard and choose the project **Kids' Tracker**.
2. **SQL Editor**, then **New query**.
3. Open `supabase/migrations/10_calendar_feed.sql`, select everything, copy, paste.
4. Click **Run**. Supabase may warn about a "destructive operation" because the file contains `revoke` lines. Nothing is dropped or deleted. Confirm.

**What you should see:** `Success. No rows returned`.

## Step 2: check it

New query, paste, Run. It counts only and shows no data.

```sql
select
  (select relrowsecurity from pg_class where oid = 'public.feed_tokens'::regclass)                      as rls_on,
  (select count(*) from pg_policies where tablename = 'feed_tokens')                                    as policies,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
     and proname in ('feed_create', 'feed_list', 'feed_revoke', 'feed_open', 'kt_feed_payload'))        as functions,
  has_table_privilege('anon', 'public.feed_tokens', 'select')                                           as anon_can_read,
  has_table_privilege('authenticated', 'public.feed_tokens', 'select')                                  as signed_in_can_read,
  (select count(*) from public.feed_tokens)                                                             as links,
  (select extnamespace::regnamespace::text from pg_extension where extname = 'pgcrypto')                as pgcrypto_in;
```

**What you should see, one row:** `rls_on` true, `policies` 0, `functions` 5, `anon_can_read` false, `signed_in_can_read` false, `links` 0, `pgcrypto_in` extensions (if it says `public`, tell the developer before making a link: `feed_create` looks for it in `extensions`).

## Step 3: deploy the Edge Function

The function is `supabase/functions/feed`. It must be deployed with sign-in checking **off** (a calendar app cannot send a sign-in header; the link's fingerprint is the check). `supabase/config.toml` says so.

Either say "deploy it" and the developer deploys it through the Supabase connector, or from a terminal in the project folder:

```bash
supabase functions deploy feed --no-verify-jwt --project-ref ycckqkbtwncidyejtvil
```

Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the function itself. Do not copy the service role key anywhere.

Check it. An unknown link must give a plain 404 with the words "Not found":

```bash
curl -i https://ycckqkbtwncidyejtvil.supabase.co/functions/v1/feed/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.ics
```

## Step 4: Brett makes his own link (or you make one for him)

**Easiest: Brett does it.** He signs in on the tracker's plain address, opens **Activities**, scrolls to **Calendar feed** at the bottom, types a name (for example Work calendar), clicks **Make link**, clicks **Copy**, pastes it into his calendar (Step 5), then clicks "I've copied it". He sees only the links he made and can revoke them. He can hold 3 live links at a time. You see all links, and which ones Brett made, on your admin page and can revoke any of them.

**Or you make one for him:**

1. Open the admin page, find **Calendar feed** (right column, under Family link).
2. Type **Brett** in "Make a link for" and click **Make link**.
3. A box shows the full link. **Click Copy now.** It is shown once and cannot be shown again. If you lose it, revoke it and make another.
4. Send it to Brett the way you would send a password.
5. Click "I've copied it". The link leaves the page.

The list underneath shows, for each link: who it is for, when it was made, **when it was last opened** (or "Never opened"), and Revoke.

## Step 5: how Brett adds it

- **Outlook on the web (Microsoft 365):** Calendar, **Add calendar**, **Subscribe from web**, paste the link, name it, **Import**.
- **Outlook desktop (new):** Add calendar, Subscribe from web, same.
- **Google Calendar:** Other calendars (+), **From URL**, paste the link.
- **Apple Calendar:** File, New Calendar Subscription, paste the link.

Uncertain: his employer may block subscribing to outside calendars. If the option is missing or the link is refused, that is the likely reason. Calendar apps decide how often to refresh (often every few hours up to a day); the feed asks for hourly.

## Revoke a link

Brett: Activities, Calendar feed, **Revoke** next to the link. You: admin page, Calendar feed, **Revoke** next to the name, then **Revoke** to confirm. The link answers 404 from the next request. His calendar app keeps showing the last events it downloaded until it refreshes and finds the link gone. Uncertain how each app treats that; if he should lose the events at once, ask him to remove the subscribed calendar.

## Things to know before you give it to anyone

- **A subscribed calendar is a copy.** The feed reaches 30 days back to 12 months ahead and includes the kids' names, places and addresses. The family link reaches 7 days back to 60 ahead. Once Brett's calendar app has downloaded it, that copy stays in his calendar (and his employer's systems) until the app refreshes, and he could share it. Revoking stops new downloads, it does not recall what was already downloaded.
- **The link is in the web address.** Supabase's request logs probably record the address, so the link is probably visible to people who can read your project's logs, and calendar providers keep the address they subscribed to. Uncertain; can't be checked from here. Treat a link as a password, and revoke any you stop using.
- **Rate limit:** 20 requests per link per 10 minutes. A request with an unknown link is not limited by this (only live links are counted). Guessing a link is not a realistic risk (256 bits), but anyone can make requests that cost a function call each. Watch the Edge Function usage in Supabase if that ever matters.

## What is in the feed

All-day events for who has the kids ("Kids with Brett", "Kids with Heather - Thanksgiving") with handoff times, switches and shared notes in the description. Timed events (Eastern time) for activities: "Ava: Soccer practice", place and address, arrive by, leave by from the house of whoever has the kids, gear, notes. Canceled activities show as canceled. Window: 30 days back to 12 months ahead. Never the private note, totals, phone numbers, home addresses, ids or tokens.
