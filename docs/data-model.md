# Kids Tracker data model (reference)

Moved out of `CLAUDE.md` on 2026-12-07 with no wording changes. Full structure is in `supabase/schema.sql`.

| Table | Columns | Notes |
|---|---|---|
| `app_users` | `email` (pk, lowercase), `role` ('admin' or 'parent'), `user_id` (the Supabase account the row is pinned to) | Who can edit. Two admin emails, both Heather's, and one parent email (Brett's, added 2026-11-22), listed only in the database. A row with no `user_id` grants nothing |
| `settings` | single row `id=1`: `my_name` ('Heather'), `co_name` ('Brett'), `anchor`, `track_from`, `changed_at` | `changed_at` is bumped by triggers on any change to swaps, swap_details or breaks |
| `breaks` | `year` (pk), `data` jsonb | School calendar and holiday break dates per calendar year (shape below) |
| `swaps` | `day` (pk), `had` ('me','co','grandma','other'), `caregiver`, `updated_at` | Days that differ from the schedule |
| `swap_details` | `day` (pk, fk to swaps, cascade), `reason`, `note`, `pnote` | `reason`: 'work','travel','coverage','other'. `note` is the **shared** note (family sees it). `pnote` is the **private** note (Heather only, never sent to the family page) |
| `share_links` | `token` (pk), `label`, `active`, `created_at` | The secret family link. Making a new link deactivates the old one |
| `feed_tokens` | `id`, `owner`, `label`, `token_hash` (SHA-256 hex, never the link), `created_at`, `last_used_at`, `revoked_at`, rate limit counters | Migration 10, run 2026-12-07. RLS on, no policy, no grant to anon or signed-in users. Read only by the feed Edge Function (service role) and `feed_create`, `feed_list`, `feed_revoke` (admin for all links, parent for the links he made) |
| `kids`, `homes`, `places`, `teams`, `events`, `event_comments`, `contacts`, `event_log` | See `supabase/schema.sql` | Activities tables, added by migrations 06 to 08 on 2026-11-20. Empty until the Activities pages ship. Editable by `admin` and `parent`; `event_log` is written only by triggers |

## Migration history

History (already run in her project; do not rerun 03): 01 tables and security, 02 initial data load, 03 private note column and data sync, 04 what's new (`changed_at`, triggers), 05 Grandma as a holder, 06 activities tables and the `parent` role, 07 editor schedule function, 08 family link returns activities (06 to 08 run on 2026-11-20 after a rolled-back dry run passed 214 of 214 checks), 09 hardened sign-in check: `app_users.user_id` pin, strict `my_role()`, `maintain` revoked (run on 2026-11-21 after a rolled-back dry run passed 109 of 109 checks), 10 calendar feed: `feed_tokens`, `feed_create`, `feed_list`, `feed_revoke`, service-role-only `feed_open` and `kt_feed_payload` (run on 2026-12-07 after a rolled-back dry run), 11 row level security (no policy) on `kt_backup.app_users_20261121` and `kt_backup.functions_20261121` (run on 2026-12-07), 12 EXECUTE on `rls_auto_enable()` revoked from public, anon and authenticated (run on 2026-12-07 after a rolled-back dry run).
