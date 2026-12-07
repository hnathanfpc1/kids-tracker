# Kids Tracker schedule rules (reference)

Moved out of `CLAUDE.md` on 2026-12-07 with no wording changes. The priority order, handoff rule and security model stay in `CLAUDE.md`.

### Holidays (from the custody agreement; "me" = Mother/Wife, "co" = Father/Husband)

| Holiday | Rule | Nights |
|---|---|---|
| Spring break | Brett in even years, Heather in odd years | Last school day through the night two days before school resumes (ends 6 p.m. the evening before school, so that night returns to the rotation). Starts after school on the last school day in Brett's years and at 6 p.m. that day in Heather's years, per the agreement (Heather's decision, 2026-12-07, replacing her 2026-11-19 "after school in both years") |
| Thanksgiving | Brett in odd years, Heather in even years | School dismissal through the night before school resumes |
| Christmas | Odd years: Heather first part, Brett second. Even years reverse | First part: dismissal through Dec 25 (handoff 2 p.m. Dec 26). Second part: Dec 26 through the night before school resumes |
| Mother's Day weekend | Heather | Fri, Sat, Sun nights of the 2nd Sunday in May |
| Father's Day weekend | Brett | Fri, Sat, Sun nights of the 3rd Sunday in June |
| Summer weeks | Each parent picks two one-week periods (7 nights from the start date) | Odd years Heather picks first and notifies by March 1, Brett by March 15. Even years reverse |

Other holidays override summer weeks. Holiday break dates come from the school calendar stored in `breaks`.

### Totals (admin only)

Counts actual overnights from `track_from` through today, for: month shown, this year, or since start. Grandma and "someone else" nights are their own buckets. "Covered" counts nights where Heather or Brett had the kids on the other parent's scheduled night.

## Break dates shape

`breaks.data` shape:

```jsonc
{
  "firstDay": "YYYY-MM-DD", "lastDay": "",
  "spL": "", "spR": "",          // spring: last school day, first day back
  "tgL": "2026-11-20", "tgR": "2026-11-30",   // Thanksgiving
  "xmL": "2026-12-18", "xmR": "2027-01-05",   // Christmas
  "summer": [{ "start": "2027-06-04", "who": "me" }],
  "school": [{ "s": "2026-11-23", "e": "2026-11-27", "t": "off", "l": "Thanksgiving break" }]
}
```

`school[].t` is `off` or `half`. A school year runs from `firstDay` (stored in the fall year's row) to `lastDay` (stored in the spring year's row). Weekdays inside it that are not listed are school days. 2026-27 school district dates are entered. **The 2027-28 calendar still needs entering when the district publishes it.**
