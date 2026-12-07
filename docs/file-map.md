# Kids Tracker file map

Moved out of `CLAUDE.md` on 2026-12-07 with no wording changes.

| File | Purpose |
|---|---|
| `index.html` | Family page markup (`<body data-page="family">`). Opened with no `k=` in the link it is the signed-in home (Brett's one address): it then loads supabase-js and `editor.js` on demand. With a `k=` link it loads neither |
| `admin.html` | Admin page markup (`<body data-page="admin">`), loads supabase-js 2.117.3 UMD from jsDelivr |
| `core.js` | Shared schedule logic with no page code: whole-day dates, rotation, holidays, school calendar, who has the kids, handoff times. Exposed as `window.KTCore`; each page calls `KTCore.schedule(st)` with its own state. Loaded before `app.js` |
| `app.js` | Page logic for both pages: rendering, loading, saving, events. One IIFE; `PAGE` switches family vs admin. Uses `core.js` for the schedule |
| `acts.js` | Shared read-only activities drawing, exposed as `window.KTActs`: reads the activities part of the payload (kids, places, teams, events, comments, log), arrive-by and leave-by times, calendar markers, the Activities panel, pack lists, Recent changes and "what's new" lines. Loaded after `core.js` on all three pages. Saves nothing |
| `agree.js` | The Agreement view, exposed as `window.KTAgree` (tab and button labeled "Holidays"): the holidays for one school year with dates (2026-27 / 2027-28 switch), regular-week rules and the odd/even holiday rules table. Fixed rule text plus dates from the page's own schedule and school calendar. Reads and saves nothing. Loaded on `index.html` and `admin.html`, after `acts.js` |
| `editor.js` | Shared by the two signed-in pages, exposed as `window.KTEditor`: the email and password sign-in card and the "Text an update?" sheet (send-to list from the `contacts` table, falling back to `config.js`). Loaded on `admin.html` and `activities.html`, and on demand by the signed-in home on `index.html` |
| `activities.html` | Activities page markup (`<body data-page="activities">`), signed in as `admin` or `parent`. Loads the same pinned supabase-js script tag as `admin.html` |
| `import.js` | Pure reading code for "Paste a list" and "Calendar file" on the Activities page, exposed as `window.KTImport`: list and .ics parsing, duplicate and moved matching, headline wording, the photo helper request. No page access, no database, takes today as an argument. Loaded on `activities.html` only, before `activities.js` |
| `activities.js` | Activities page logic: add by hand (with "Repeat weekly until"), Paste a list, Calendar file and the Photo or PDF helper with their review screen (reading done by `import.js`), upcoming list, edit sheet with comments, teams and gear, places, kids, contacts, change log. Reads through `get_editor_schedule()` plus `contacts`; never reads the custody tables |
| `style.css` | Shared styles. Color tokens on `:root` with dark mode blocks |
| `config.js` | Public config: Supabase URL and publishable key only. The phone numbers for the "Text an update" button moved to the `contacts` table and were removed from this file on 2026-11-20 (they remain in the repo's git history) |
| `supabase/schema.sql` | Full database structure, no personal data. Reference and disaster recovery |
| `supabase/migrations/` | Put every future database change here as a new numbered file (see Database changes) |
| `_config.yml` | Tells GitHub Pages which project files to leave off the public site. Nothing else goes in it |
| `tests/` | QA's headless browser checks and golden snapshots (`cd tests && npm test`). Test tooling only, never part of the site |
| `docs/` | Plans and mockups. Not part of the site |
