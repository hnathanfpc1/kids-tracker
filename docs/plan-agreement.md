# Plan: agreement audit fixes and the Agreement page

Status: built and live 2026-12-07 (`v=18`, no database change). Mockup: `docs/mockups/agreement-mockup.html` (screenshots alongside).

## Audit of the tracker against the custody agreement (2026-12-07)

Checked by running `core.js` over the school calendar dates in the database.

| Item | Agreement | Tracker | Result |
|---|---|---|---|
| Christmas 2026 first part | Even year: Brett, dismissal to 2 p.m. Dec 26 | Brett Dec 18 - 25, 2 p.m. Dec 26 handoff | Matches |
| Christmas 2026 second part | Heather, 2 p.m. Dec 26 until school resumes | Heather Dec 26 - Jan 4 | Matches |
| Spring break 2027 | Odd year: Heather, 6 p.m. last school day to 6 p.m. evening before school | Heather Mar 25 - Apr 3 nights | Matches (Heather has 21 nights in a row, Mar 19 - Apr 8) |
| Mother's Day 2027 | Heather, Fri school release to Mon school return | Heather May 7 - 9 | Matches |
| Father's Day 2027 | Brett, same | Brett Jun 18 - 20 | Matches |
| Summer 2027 | Odd year: Heather picks first by Mar 1, Brett by Mar 15 | Same rule, no weeks entered | Matches |
| 2027-28 holidays | Thanksgiving Brett, Christmas Heather first part, spring 2028 Brett | Rules right | No dates until the 2027-28 calendar is entered |
| No-school Friday handoff | 5:30 p.m. | 5 p.m. | **Fix** |
| Heather's spring break start (odd years) | 6 p.m. on the last school day | "after school" | **Fix** |
| Rotation after Christmas | Restarts the first Friday after Christmas break, as in 12(a) | Continuous from the 2026-10-02 anchor | **Fix** (decision below) |

Watch: Mar 26, 2027 is a weather make-up day. If school is held, `spL` moves to 2027-03-26.

## Decisions

- **2026-12-07, Heather:** the weekly rotation restarts every January with Heather's week, starting the first Friday after Christmas break (paragraph 12(a) starts with Wife).
  - Default (not yet confirmed by Heather): nights between school resuming and that Friday belong to the week before Heather's, so Brett's. This is what the tracker already does for Jan 5 - 7, 2027.
  - No change to 2026-27: Fri Jan 8, 2027 is already Heather's week.
  - Build: in `core.js`, the rotation for a day uses the latest January restart Friday on or before it (the first Friday on or after `xmR`), falling back to `settings.anchor`. If a year's Christmas dates are missing, it keeps alternating from the last known restart and the calendar should say the January restart is not set.
- **Cheat sheet page:** grouped by school year (2026-27 / 2027-28 switch). Money terms (child support, expense split) left out because the repo is public.

- **2026-12-07, Heather:** everyone sees the Agreement page: Heather (admin), Brett (signed in) and the family link. No database change needed: the rules are fixed text in the page code, and the dates come from `breaks`, which `get_schedule` and `get_editor_schedule` already return. The family link path still loads no supabase-js or `editor.js`.

- **2026-12-07, Heather:** drop the "Other parenting terms" block and the "Who drives" bullet. The page covers the schedule only.
- Summer weeks are already entered on the admin page (Holidays and school calendar, Edit dates, Summer weeks). Once entered they count as scheduled nights, so they never show as "covered". The Agreement page lists them once entered.

## Open questions

1. Spring break start in Heather's (odd) years. The agreement says 6 p.m. on the last school day. Heather decided on 2026-11-19 that it starts after school in both parents' years, and the calendar still does that. The Agreement page shows the agreement's wording. No effect in 2027 (Heather already has the kids that day). Ask Heather which to follow.

## Fix list (small, one combined review)

1. `core.js` `handoffTime`: no-school Friday "at 5:30 p.m." (done). Spring break start left as is pending the open question.
2. `core.js` `rotation`: January restart as above (done, tests in `tests/agree.mjs`).
3. CLAUDE.md: January restart, handoff 5:30 p.m., Agreement page (done).
