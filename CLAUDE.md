# Kids Tracker

Heather's personal custody schedule site. Two pages that read from one Supabase database:

- **Admin page** (Heather only, signed in): log schedule changes, keep running totals of overnights, manage holidays, school dates and the family link.
- **Family page** (Heather's mom and Brett, the kids' dad): read-only schedule opened from a secret link. No sign-in.

Heather is the owner and the only editor. She is technical and lives in Excel. Explain database and deploy steps in plain words and say exactly where to click.

## How to work (the method)

- One strong agent per session, one task, a short current plan first. No coordinator, runner, team or worktree orchestration. Use a sub-agent only for a narrow side job (a large search, a long log, a mechanical edit). The only standing agent is `security`, and it runs only when Heather asks for a security review.
- Effort: medium by default. High effort for security, sign-in, row level security, data and migration changes, and deploys.
- One review pass per change, not a chain. A small fix: make it, run the tests, done. Anything that touches `supabase/`, sign-in, `get_schedule`, tokens or personal data gets one dedicated security pass (see Testing and review). At most 2 fix rounds, then ask Heather.
- This file wins over the parent `~/fine-point/CLAUDE.md` on any conflict (models, agents, review gates, token tracking). This project has no token ledger and no budget file.
- Read only what the task needs. `private/`, test output, `node_modules` and lockfiles are blocked for reading in `.claude/settings.json`. Start a fresh session for each new task; when a conversation gets long, write the open points into `docs/` and continue in a new session.
- End each task with a short status: files changed, tests, risks, next step, and questions with a recommended default.
- Stop and ask Heather before: any database run, a deploy or push to `main`, a new dependency or paid service, real personal data, a weakened security rule, turning off the family link, or rewriting history.

## Security baseline (public repo, children's data)

This repo is public and anything committed is visible forever. These rules never relax and apply on top of "Security model" below.

- Never print, log or commit a secret: the Supabase secret (`service_role`) key, a share token, a JWT, a database password, an API key, or a calendar (iCal) link. Never run `env` or `printenv`, and never `cat` an `.env` or settings file.
- No personal data in the repo, commits, PRs, tests, mockups, screenshots, logs or chat: kids' names, home addresses, schools, activity places, phone numbers, emails, real schedules, or SQL with real rows. Fixtures and mockups use made-up names.
- Do not read or open `private/`, real schedule exports or screenshots. Ask Heather instead.
- If a secret or personal data is exposed: stop, tell Heather, do not copy the value, and let her rotate or remove it. Report file names and counts only.
- Gitleaks runs in CI (pinned 8.30.1, `.github/workflows/gitleaks.yml`) and in a local pre-commit hook. Never bypass the hook with `--no-verify`, and never add to `.gitleaksignore` without Heather.
- Pin third-party scripts to an exact version with an integrity hash. Ask before adding any new external script, font or request.
- No force-push or history rewrite without Heather.
- Production changes (database runs, deploys, Supabase or sign-in settings) happen only on Heather's explicit go for that action, with a dry run first.

## Live addresses

| What | Where |
|---|---|
| Admin page | https://hnathanfpc1.github.io/kids-tracker/admin.html |
| Family page | https://hnathanfpc1.github.io/kids-tracker/#k=TOKEN (copy the real link from the admin page, never commit a token) |
| Brett's page | https://hnathanfpc1.github.io/kids-tracker/ (the same page with no `k=` in the link: he signs in and gets the schedule view plus an Activities button) |
| Repo (public) | https://github.com/hnathanfpc1/kids-tracker |
| Supabase project | ref `ycckqkbtwncidyejtvil`, URL https://ycckqkbtwncidyejtvil.supabase.co (both already public in `config.js`) |

Deploy = push to `main`. GitHub Pages serves the repo root (branch `main`, folder `/`) and updates in about a minute.

## Files

| File | Purpose |
|---|---|
| `index.html`, `admin.html`, `activities.html` | Family page (with no `k=` in the link it is Brett's signed-in home), admin page, Activities page. Each has a `<body data-page="...">` |
| `core.js` | Shared schedule logic, no page code (`window.KTCore`). Whole-day dates, rotation, holidays, who has the kids. Loaded before `app.js` |
| `app.js` | Page logic for family and admin (`PAGE` switches). Uses `core.js` |
| `acts.js` | Shared read-only activities drawing (`window.KTActs`), including `familyCut`. Saves nothing |
| `agree.js` | The Holidays view (`window.KTAgree`): holidays for one school year with dates, regular-week rules, odd/even rules table. Reads and saves nothing. Plan: `docs/plan-agreement.md` |
| `editor.js` | Signed-in pages: sign-in card and the "Text an update" sheet (`window.KTEditor`) |
| `import.js`, `activities.js` | Activities page: pure list, .ics and photo-helper reading; page logic |
| `style.css` | Shared styles. Color tokens on `:root` with dark mode blocks |
| `config.js` | Public config only: Supabase URL and publishable key. No phone numbers (removed 2026-11-20, still in git history) |
| `supabase/schema.sql`, `supabase/migrations/` | Full structure with no personal data; every future change is a new numbered file |
| `supabase/functions/feed/` | Calendar feed Edge Function (deployed 2026-12-07 with JWT checking off; source in this repo. Send files through a deploy tool without backslash-u escapes, which get altered): `index.ts` (Deno entry), `handler.js` (request handling), `build.js` (the .ics text). `supabase/functions/_shared/` holds byte copies of `core.js` and `acts.js` (run `npm run sync:feed` in `tests/` after editing either; a test fails on drift). Plan: `docs/plan-calendar-feed.md`. Steps: `supabase/migrations/RUN-10.md` |
| `_config.yml` | GitHub Pages exclude list. Nothing else goes in it |
| `tests/`, `docs/` | Test tooling and goldens; plans, mockups and reference docs. Neither is part of the site |

Per-file detail is in `docs/file-map.md`.

No build step, no framework, no npm. Plain HTML, CSS and JS.

**Cache busting is required.** Every HTML file loads its shared files with `?v=N`: `index.html` loads `style.css`, `config.js`, `core.js`, `acts.js`, `agree.js`, `app.js` (and, as the signed-in home only, `editor.js` at the same `?v=` taken from the `app.js` tag); `admin.html` loads `style.css`, `config.js`, `core.js`, `acts.js`, `agree.js`, `editor.js`, `app.js`; `activities.html` loads `style.css`, `config.js`, `core.js`, `acts.js`, `editor.js`, `import.js`, `activities.js`. GitHub Pages caches for 10 minutes, and a phone once got stuck on an old `app.js`. Whenever you change any of those files, bump `N` everywhere in all three HTML files. Current value: `v=23`.

## How the schedule works

All dates are handled as whole-day numbers (`toNum`, `toStr` in core.js) to avoid time zone drift. A "day" means the overnight that starts that evening.

### Who has the kids on a given night (in priority order)

1. **A logged switch** (row in `swaps`) wins.
2. **A holiday period** from the custody agreement.
3. **The week on, week off rotation.** Anchor `2026-10-02` (a Friday) starts one of Heather's weeks. Weeks run Friday through Thursday and alternate Heather, Brett. **The rotation restarts every January with Heather's week** on the first Friday on or after the day school resumes after Christmas (`xmR`), per the agreement's Recommencement clause (Heather's decision, 2026-12-07). The nights between school resuming and that Friday count as the week before it, so Brett's. A year with no Christmas dates keeps alternating from the last restart.

Holders: `me` (Heather), `co` (Brett), `grandma` (Grandma, Heather's mom), `other` (someone else, name stored in `caregiver`).

Holiday rules (spring break, Thanksgiving, Christmas, Mother's and Father's Day, summer weeks) and the admin totals rules are in `docs/schedule-rules.md`. Read it before changing `core.js`. Other holidays override summer weeks.

### Handoffs

- Regular Friday switch: after school, or 5:30 p.m. if there is no school that Friday (the agreement's time; the tracker said 5 p.m. until 2026-12-07).
- Holiday starts and ends use the agreement times above. One-off switches have no set time.
- **On a handoff day, the whole day is the receiving parent's responsibility** (Heather's rule). For "am I free that day" questions, a handoff day belongs entirely to the incoming parent.

## Database (Supabase)

Full structure is in `supabase/schema.sql`. Summary:

- `app_users`: `email` (pk), `role` ('admin' or 'parent'), `user_id` (the Supabase account the row is pinned to). Two admin emails (both Heather's) and one parent email (Brett's, added 2026-11-22), listed only in the database. A row with no `user_id` grants nothing.
- `swaps` (days that differ from the schedule; `had` is me, co, grandma or other) and `swap_details`: `note` is shared and the family sees it; `pnote` is private, Heather only, and is never sent to the family page.
- `settings` (single row; `changed_at` is bumped by triggers on any change), `breaks` (school and holiday dates per year) and `share_links` (the secret family token; a new link deactivates the old one).
- Activities tables (`kids`, `homes`, `places`, `teams`, `events`, `event_comments`, `contacts`, `event_log`), added by migrations 06 to 08. Editable by `admin` and `parent`; `event_log` is written only by triggers.

Column details and the migration history are in `docs/data-model.md`. Do not rerun migration 03.

The `breaks.data` JSON shape is in `docs/schedule-rules.md`. **The 2027-28 school calendar still needs entering when the district publishes it.**

### Security model (do not weaken)

- Row level security is on for every table. All direct table access is admin-only via `public.my_role()`. Since migration 09 it finds the signed-in person in Supabase's account list by user id and counts them only if their `app_users` row is pinned to that same account, the email matches, and the account is confirmed and not deleted, banned, anonymous or SSO. It never trusts the email written in the sign-in token.
- The family page never reads tables. It calls `public.get_schedule(p_token)`, a `security definer` function granted to `anon`, which returns data only if the token is active. It returns settings (names, anchor), `changed_at`, breaks, and swaps with `caregiver`, `reason`, shared `note` and `updated_at`, plus activities for a rolling window (7 days back, 60 ahead): `window`, `kids`, `places`, `teams`, `events`, shared `comments` and `log` summaries. **It must never return `pnote`, `track_from`, totals, `ical_url`, phone numbers, home addresses, `lat`/`lng`, unshared comments or the log's before and after detail.**
- A second role, `parent` (Brett's sign-in, added on 2026-11-22 and pinned to his account), may edit activities only. It must never be able to read or change `settings`, `breaks`, `swaps`, `swap_details`, `share_links` or `app_users`. Signed-in editors read the schedule through `public.get_editor_schedule()`, which returns the same family-safe custody data. `my_role()` was hardened by migration 09 on 2026-11-21. **The Supabase checklist in `supabase/migrations/RUN-09.md` stays in force (public sign-ups off, confirm email on, secure email change on, only the Email provider, expected account count, which is 3 as of 2026-11-22). Any further sign-in row follows the same file: Heather creates the account herself in the dashboard, and the row is added with the statement there, which pins it to that account.**
- The signed-in home on `index.html` (no `k=` in the link) reads only `my_role()` and `get_editor_schedule()`, never a table. The family link path must never load supabase-js or `editor.js`, start a sign-in session, or pass its token to the sign-in flow. The pinned supabase-js address and integrity value appear in all three HTML files and must stay identical (a test checks this).
- **Calendar feed (migration 10 and the `feed` Edge Function are live in the database project as of 2026-12-07, no links made yet):** `feed_tokens` stores only a SHA-256 hash of each link, has RLS on, no policy and no grant to `anon` or `authenticated`. Only the feed Edge Function (service role) and `feed_create`, `feed_list` and `feed_revoke` touch it. Those three allow `admin` and `parent` (Heather's decision, 2026-12-07: Brett makes his own link): a parent sees and revokes only links he made (`owner = auth.uid()`), may hold at most 3 live links, and still never reads `feed_tokens`, settings, breaks, swaps or `app_users`; admin sees and revokes all, 10 live in total. `feed_open` and `kt_feed_payload` are service-role only; the payload has no comments and no change log. The link is the only auth, so an unknown and a revoked link get the same plain 404. The feed shows Brett's view (kids' names, places, addresses, times, notes) from 30 days back to 12 months ahead, wider than the family link, and a subscribed copy lives in his calendar app and outlives a revoke. Never add `pnote`, totals, phone numbers, home addresses, ids or tokens to it.
- The publishable key in `config.js` is meant to be public. **Never commit the secret (service_role) key, a share token, or any SQL that contains Heather's data.** The repo is public.
- Verified: anon requests to tables get "permission denied"; a fake token gets `null`.

### Database changes

Heather connected the Supabase connector on 2026-11-19, so database changes can be run for her. The access is broad (it can read and change everything), so these rules apply:

- Every change is a numbered file first, given one security review pass, and Heather approves each run.
- Check structure, counts and checksums. Do not read schedule rows, private notes or emails unless a specific problem needs it and she agrees.
- Before a real run: back up to the private `kt_backup` schema (not exposed to the API), then dry-run the files in one transaction that ends in a forced error so it rolls back, then confirm from a separate call that nothing persisted. `supabase/migrations/DRYRUN-*.sql` is the pattern.
- Text sent through the connector can be altered in transit (a backslash-u sequence was). Load files into `kt_backup.staged_sql` in checksummed pieces and execute from there.
- Never create projects or anything that costs money.

For any change:

1. Write a new numbered file in `supabase/migrations/` (next is `13_...sql`; 10 is the calendar feed, 11 turns on row level security for two `kt_backup` tables and 12 locks down `rls_auto_enable()`, all run 2026-12-07). Make it safe to re-run (`if not exists`, `create or replace`, `drop ... if exists`). No personal data, no destructive deletes unless Heather explicitly asks.
2. Update `supabase/schema.sql` so it stays the full current picture.
3. Tell Heather in plain steps: Supabase, then SQL Editor, then New query, paste, Run, and what result she should see.
4. Ship database changes **before** the code that depends on them, and say so.

### Sign-in

- Email and password (`signInWithPassword`). Magic link (`signInWithOtp`) is a fallback only.
- Setup details (email limits, redirect settings, accounts) are kept out of this public file. On Heather's Mac they are in `private/sign-in-notes.md`, which is gitignored.

## Product decisions (keep these unless Heather changes them)

**Colors** (light mode values; dark mode values are in style.css):

| Who | Color | Tint |
|---|---|---|
| Heather | green `#3F6F14` | `#E2F0CB` |
| Brett | teal blue `#2A7383` | `#D3E8EC` |
| Grandma | purple `#6B3FA0` | `#ECE2F7` |
| Someone else | gold `#9A6210` | `#F7E6C6` |
| Danger buttons | red `#B3261E` | |

**Calendar markers:** background color = who has the kids that night. ⇄ badge plus outline = switched from the schedule. ★ = holiday schedule. Gray band at the bottom = no school ("No school" on wide screens; "NS" on phones, where the legend reads "No school (NS)"; Heather's decision, 2026-11-23, replacing "Off"). ½ = half day. On phones, names collapse to initials.

Screen-by-screen behavior (family page, Brett's page, "what's new", admin page, logging a change, "Text an update") is in `docs/product-decisions.md`, moved out of this file on 2026-12-07 with no wording changes. Read it before changing those screens. Two rules to keep in mind: nothing is ever sent automatically, and there is no shared calendar feed for the family (the one exception is Brett's own read-only subscribed feed, see the Calendar feed rule in the security model).

## Working with Heather

- **Show, don't describe.** She is visual. Before building any UI change, mock it up so she can see it (a screenshot or a preview page), and get her feedback in one round.
- **Plans go in a markdown doc** in the repo (for example `docs/plan-<feature>.md`) unless she asks otherwise.
- **Writing rule:** never use em dashes or en dashes in anything she will read, including UI copy. Use a hyphen with spaces or rewrite the sentence.
- Be direct and lead with the recommendation. Separate what is known from what is assumed.
- Ask before anything destructive (deleting data, turning off the family link, rewriting history).

## Testing and review

No build step. Preview: `python3 -m http.server 8765 --bind 127.0.0.1` from the repo root.

```
cd tests && npm ci && npm test      # headless Chrome, mocked Supabase, never touches the real database
npm run baseline                     # rewrites golden files; only after reviewing why one changed
npm run check:cdn                    # the one check that uses the real internet; run when supabase-js or its integrity value changes
gitleaks protect --staged --redact --no-banner                    # pre-commit
gitleaks detect --redact --no-banner --log-opts="--all"           # full history (also CI)
```

The pre-commit hook lives in `.git/hooks/pre-commit` and is not tracked. On a new clone run `brew install gitleaks` and recreate it so it runs the first command above.

Definition of done:

1. Tests pass, with new tests written alongside the code. A golden change is explained.
2. When a shared file changes, `?v=N` is bumped in all three HTML files.
3. Phone first (her mom and Brett use iPhones), light and dark mode, no horizontal scroll at 375px.
4. One review pass. For database, sign-in or personal-data changes, one security pass: no secret keys, tokens or personal data in the repo, RLS unchanged or tightened, `get_schedule` still never returns `pnote`, anon access to tables still denied.
5. For totals and night counts, one hand tie-out against the rules. Known truths: 2026-11-09 is Brett's; Thanksgiving 2026 is Heather's, Nov 20 to 29; Christmas 2026 first part is Brett's, Dec 18 to 25.
6. For UI changes, show a mockup first and get feedback in one round.

Test method: stub `window.supabase` for admin and route `rest/v1/rpc/get_schedule` for family.

## Backlog and open items

- **Activities feature:** plan and decisions in `docs/plan-activities.md`, mockup in `docs/mockups/`. Phase 0 (tests, shared `core.js`) and slices 1A (Activities page), 1B (Paste a list, Calendar file, Photo or PDF helper) and 1C (Brett's sign-in: migration 09, pinned `parent` row, created 2026-11-22) are live. The latest live version is `v=17` (2026-11-23, no database change). Not yet confirmed: Brett signing in on his own phone, and the dashboard settings "Secure email change" and "Allow manual linking", which only Heather can see. Slice 1D and Phases 2 to 4 are not built. A parent may add and edit kids, teams, places and activities; there is no forgot-password screen (the emailed link is the fallback). Work happens on a feature branch; merge to `main` only with Heather's approval. The history of each slice is in git.
- **Keep the tracker free.** Heather decided on 2026-11-19 not to add paid services. Check cost before proposing anything that needs a paid account.
- **Kids' names, home addresses, activity locations and calendar links live in the database only.** Never in the repo, mockups, tests or commit messages. Mockups use made-up names; a gitignored `docs/mockups/names.local.js` can show the real ones locally.
- Enter the 2027-28 school calendar (first and last day, Thanksgiving and Christmas 2027 break dates, no-school days) when published.
- Summer 2027 weeks: Heather picks first by March 1, 2027.
- Possible: optional handoff time on one-off switches.
- Possible: real push notifications for the family page (needs a service worker, VAPID keys and a Supabase Edge Function).
- Done 2026-11-20: the phone numbers moved out of public `config.js` into the `contacts` table. They are still visible in the repo's git history.
