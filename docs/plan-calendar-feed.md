# Plan: read-only calendar feed (.ics)

Heather's request, 2026-12-07: Brett subscribes from his work calendar. A static site cannot serve a calendar, so a Supabase Edge Function does.

## Decisions

- **Auth is the link.** At least 32 random bytes, URL-safe (43 characters), made inside the database by `feed_create` (pgcrypto), returned once, stored only as a SHA-256 hash in `feed_tokens`. The Edge Function hashes the path and looks the hash up with the service role. Unknown and revoked links get the same plain 404.
- **Admin page** makes, lists and revokes links through three functions open to admin and parent. Heather sees every link and who made it. Brett (parent) has the same section at the bottom of the Activities page and sees and revokes only the links he made (3 live at most, 10 in all). A shared `KTEditor.feedPanel` draws it on both pages. `feed_tokens` itself has RLS on, no policy and no grant to anyone but the service role.
- **Rules are not re-implemented.** The function loads the same `core.js` and `acts.js` the pages use (copied to `supabase/functions/_shared`, a test fails on drift) and asks them who has the kids, which holiday applies, label, arrive-by and leave-by. New in core.js: `KTCore.fromPayload`, which the family page now also uses to read its payload.
- **Window:** 30 days back to 365 days ahead, Eastern time.
- **Custody events:** one all-day event for each stretch with the same holder, holiday and switch. Id is the stretch's first day, so it stays put as the window slides. Activities: timed events in America/New_York with a VTIMEZONE; id is a hash of the activity id so no database id leaves the server. DTSTAMP, LAST-MODIFIED and SEQUENCE come from when the thing last changed, so calendars update in place.
- **Everything is marked transparent** (free, not busy) so it never blocks his work calendar.
- **Left out on purpose:** activity comments (a conversation, changes too often for a calendar), the change log, totals, private notes. `kt_feed_payload` removes the comments and the log before they leave the database, so one future edit cannot print them.
- **Escaping:** commas, semicolons, backslashes and newlines are escaped; C1 controls and U+2028, U+2029 become spaces, so no reader can split a line inside user text.
- **Security review (2026-12-07):** first pass said hold on four items, all fixed here (payload without comments and log, Unicode line separators, `feed_create` search_path, double period). Not fixed: no limit on requests with an unknown link (documented in RUN-10); link visible in the web address (documented).
- **Rate limit:** 20 requests per link per 10 minutes, counted in the database (so it holds across function instances). Over the limit gets 429.
- **Logging:** one line per request with the link's label and a timestamp. Never the link.

## Open items for Heather

- Run migration 10 and deploy the function (see `supabase/migrations/RUN-10.md`).
- Test-only dependency: the database tests use PGlite (PostgreSQL in WebAssembly), added to `tests/package.json` as a dev dependency on Heather's OK (2026-12-07).
- Whether Brett's employer allows subscribing to outside calendars is not known.
