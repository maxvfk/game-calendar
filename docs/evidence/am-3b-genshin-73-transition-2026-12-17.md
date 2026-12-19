# AM-3B exception · Genshin 7.3 · 2026-12-17 UTC

## Observed production and turnover

- Main `2426129e2f37e66339752ed264f2a25968b45dd8`; the Genshin body changed at
  `231f716` (2026-12-16 16:08:41Z), not at the last confirmation-only refresh.
- Direct Pages `data/events.v1.json`, checked Dec 17: generated
  `2026-12-16T23:29:35.508Z`, 345 events, 2 existing conflicts,
  `genshin-kqm-ginews` parsedCount/eventCount 1; only A Study in Divergence
  (22044, future Dec 18) is from this source. No 7.3 Phase I banners,
  limited Archon Quest rewards, BP or two continuing 7.2 reward windows.
- Compared current KQM Contents API readme once at Dec 17 ~09:36Z:
  SHA-256 `ad8b22f8736c1cd2e2ccad5677d261313b36bb4c7000e864f00b4ec621e96535`.
  Same 28 notice headings; only known-issue notice 22095 changed, no relevant
  schedule corrections. Existing source snapshot remains untouched.
- Replay unchanged main parser at the 16:08:41Z turnover: 4ab61ae = 4 rows,
  231f716/2426129 = 1 row. All four prior rows (Harmonious Abundance,
  Ya-hoho! Compendium, Names Forged Beneath Blazing Skies, Hour of Ruin)
  ended Dec 15 (day precision), with no active old parser IDs at turnover.
  `findLostActiveEvents`: previousCount 4, nextCount 1, previousActiveCount 0,
  lost []. The steep-drop guard did not reject (fewer than three still-live
  rows). Reviewed AM-0 7.2 BP, Stygian Onslaught and weapon banner had also
  expired by then: do not resurrect them.
- [Changed refresh](https://github.com/maxvfk/game-calendar/actions/runs/49841978815)
  logged `1 events — down from 4, check the page shape` and
  `0 winner loss(es), 0 covered (diagnostic), 0 escalated skip(s)`; the
  [next refresh](https://github.com/maxvfk/game-calendar/actions/runs/49931766983)
  returned 304, same counts, no new findings. Both succeeded. AM-1B behaved as
  designed: it checks previously parsed/merged winners, **not omitted new
  records** or pre-existing unparsed ones. The count drop was a log signal,
  not an incident issue. This is a coverage miss, not an AM-1B malfunction.

## Recovery contract and evidence

`updateDays()` required `Version X.Y Update Details`. The 7.3 headline is
`Version 7.3 "The World She Loves" Update Details` (22090), with explicit
Dec 16 maintenance. Accept the optional quoted version title between the
number and `Update Details` while preserving the previous pattern, same-body
schedule requirement, existing conflicting-date rejection and day precision.
No reliance on the preview or another version's maintenance. Isolated
regression, not a broader date parser redesign. On the full current snapshot
and current upstream readme, patched parser yields the same five IDs.

| Notice | Record | End as stated (server clock except web) | Treatment |
|---|---|---|---|
| 22037 | Darkest Night Turns to Dawn (Anastasya) | Jan 5 17:59 | parser + same-ID reviewed exact |
| 22038 | In the Pale Star's Service (Danica) | Jan 5 17:59 | parser + same-ID reviewed exact |
| 22043 | Epitome Invocation — Version 7.3 Phase I (Silverdawn / Torrents of Spring) | Jan 5 17:59 | parser + same-ID reviewed exact; one weapon channel |
| 22039 | The World She Loves — Limited-Time Archon Quest Rewards | Jan 26 14:59 | parser + same-ID reviewed exact; not permanent quest |
| 22042 | Bequeathed Bounty — Version 7.3 Battle Pass | Jan 25 03:59; purchase Jan 25 02:59 | reviewed; no generic BP recognition change |
| 21971 | Where Kristall Roots Run Deep | Jan 26 14:59 | reviewed carry from 7.2; Nov 4 start anchored by 22014 at 4ab61ae |
| 21892 | To Temper Thyself and Journey Far | Jan 25 03:59 | reviewed distinct cycle, starts Nov 2; 7.1 cycle unaffected |
| 22076 | Winter Nears Its End | Dec 29 23:59 (`t_gl`) | reviewed day precision; UTC offset not asserted |

Dates are Dec 2026 / Jan 2027. Source URLs are each KQM archived in-game
notice. Four parser candidates keep day precision, exact reviewed ends use
already accepted Genshin fixed server offsets (Asia +8, Europe +1, America
−5). Reviewed winners are retained after index turnover, with same parser IDs
for the four matched candidates. No generalized `t_lc`/`t_gl` upgrade. BP
purchase is a summary cutoff, not a duplicate card, as in AM-0. Web event
included narrowly because this notice explicitly offers time-limited Primogems;
no blanket policy for web/shops. Eight unique additions, none expired.

## Disposition / residuals

- 22044 already covered; unchanged day precision. January Theater and Spiral
  Abyss already present via recurring rules. No current 7.3 Stygian notice in
  this index; recheck when announced (do not extrapolate dates).
- 22040 and permanent / indefinite notices are not expiring 7.3 events.
  TCG 20661 is version-long with no independent absolute cutoff; scope and
  date remain unresolved. 22041 paid shop bundles and Miliastra 22055, 22053,
  22051, 22050, 22061 remain operator scope decisions, not claimed covered.
  The 22055 preparation/play/showcase windows must not be collapsed.
- 22090 also specifies a log-in/issue-fix compensation cutoff Dec 19 06:00
  (`t_gl` unconverted), with maintenance compensation before version end;
  routine compensation is flagged for operator attention, not a new automatic
  event family. Do not equate the mail's 30-day lifetime with the login cutoff.
- AM-2P not run or redesigned. No new alert or scheduled workflow, no other
  games changed. AM-1B continues to catch actual previous-winner disappearance,
  not this new-notice recognition gap. Record the miss for AM-3B readiness.
- Snapshot meta `eventCount: 1` is historical capture evidence; do not edit it
  by hand. Feed source health re-parses actual bytes and reports 5; a subsequent
  accepted content refresh will update the snapshot's count.

## Validation and release

Offline build before/after: 345 → 353 winners; parsed Genshin 1 → 5.
No lost or changed existing winner facts/IDs (build-clock metadata excluded),
2 → 2 known conflicts. Regression tests pin actual heading/duration excerpts,
exercise legacy and new heading forms, missing/preview/wrong version,
malformed quotes and conflicting maintenance dates, exact regional reviewed
ends and BP purchase versus reward end, both merge orders. Keep PR unmerged
pending independent focused review, exact-head CI and operator approval.
After merge, confirm fresh Pages 5 parsed rows (or later source count), all
8 winners, regional ends, unchanged prior IDs and no new conflicts; then
update handoff #225 and return to Window 2.

Validation completed locally on Bun 1.3.14: frozen install, typecheck,
full test suite (2,040 pass / 19 skip / 0 fail), production build, live snapshot
checks (15 pass), focused tests (31 pass), and `coverage:report`.
Fixed-clock actual feed replays (2026-12-17T09:34:24.089Z) on separate detached
checkouts of `2426129` and proposed changes confirmed **all 345 existing event
objects byte-identical** plus 8 Genshin winners, identical two conflict objects,
only Genshin source health changed. Base feed SHA-256
`70e42ee23fa7736727fdad0af566cc68659b116e6dbb47b1efae03f69e007fa7`, head
`13193d278bd10fbd7ad68f6413d6a82ad14ca40edc897e0db45643722c7c25c3`.
Coverage report remains conservative/uncertain: four matched notices are
unprocessed because their day-precision C0 attribution cannot certify the
exact reviewed winner; the other four are partially processed with reviewed
URL associations. All eight final-feed winners were checked directly. No
C0/C1a/AM-2P changes or relaxed evidence gates.
