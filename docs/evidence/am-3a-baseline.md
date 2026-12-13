# AM-3A baseline · 13 December 2026

**Decision for the next cycle.** Give actionable misses an owner and a next check
as soon as they are found. Three Genshin gaps were documented three weeks before
publication. A faster detector alone would have left that wait intact. Keep the
[checklist](../tasks/AM-3A-RUNBOOK.md) usable without a model.

## Scope and workload

[Main 5a5e388](https://github.com/maxvfk/game-calendar/tree/5a5e388a88966aa862fb59ba83426129f2ee293c),
UTC throughout. Window from the [Nov 11 turnover](https://github.com/maxvfk/game-calendar/actions/runs/43023628126)
12:49:08 through [Dec 12 Pages](https://github.com/maxvfk/game-calendar/actions/runs/49037819079)
23:04:40 inclusive. Earlier snapshots establish evidence dates. This is a targeted
historical sample selected from [Astra](https://github.com/maxvfk/game-calendar/pull/214#issuecomment-7659444927)
and the [controls](../tasks/AM-2-EVALUATION.md), biased towards failures.

Count a merged PR touching factual reviewed rows as one intervention. Compare
`data/reviewed/*.json` against each first parent by event ID (derive missing IDs
as in the builder), excluding translation-only #198. Additions include confirmations,
estimates and new coverage. Edits count existing rows with corrected ends.
Stock is reviewed winners at the final clock, then the subset with any end ahead
or unknown (includes future starts), then the null subset across **all** versions.
Deadline sample columns give expected / correct / missing / wrong / unresolved
at `a25525c` before AM-0 and correct after. A dash means unsampled.

| Game and observed cycle | Data PRs | Added / edited | Stock / open or ahead / null | Sample before → correct after | Lost at rotation |
|---|---|---:|---:|---|---:|
| HSR 4.6 carry | #215 shared | 1 / 0 | with 4.7 | 1 / 0 / 1 / 0 / 0 → 1 | 3 |
| HSR 4.7 | #215 | 3 / 0 | 21 / 6 / 2 | 4 / 1 / 3 / 0 / 0 → 4 | — |
| Genshin 7.2 | #216 | 3 / 0 | 26 / 4 / 1 | 4 / 0 / 4 / 0 / 0 → 4 | 2 |
| NTE 1.5 | #208 | 1 / 0 | 16 / 1 / 0 | 1 / 1 / 0 / 0 / 0 → 1 | — |
| ZZZ 3.3 and pre-registration | #173, #200 | 7 / 0 | with 3.4 | — | — |
| ZZZ 3.4 | #206 | 8 / 0 | 47 / 8 / 0 | 1 / 1 / 0 / 0 / 0 → 1 | — |
| Endfield Nov 25 update and older closures | #193–195 | 11 / 6 | 30 / 9 / 4 | — | — |
| CZN Season 5 | none | 0 / 0 | 37 / 3 / 1 | — | — |
| WuWa, window only | none | 0 / 0 | 12 / 0 / 0 | — | — |
| **Total** | **9 distinct** | **34 / 6** | **189 / 31 / 8** | **11 / 3 / 8 / 0 / 0 → 11** | **5 in two games** |

Each end counts once across regions. Count the purchase note as a separate
deadline, never a second card. Eight missing cutoffs on seven cards
([HSR](am-0-hsr.md), [Genshin](am-0-genshin.md), including the purchase
summary) plus Myriad Symphony, City Logistics and All-New Program as positives.
Expired losses, absent-input controls and synthetic errors are separate. No
population recall estimate. The two AM-0 PRs had two independent ready verdicts
and one documented operator confirmation of seven cards in [#217](https://github.com/maxvfk/game-calendar/pull/217).
Neither merges nor comments measure hands-on work. #203, #207, #211 and CI repairs
are additional engineering work outside the data count.

**Unknown per game/version** — total interventions outside Git, operator approvals,
sessions, active minutes (including quiet checks), notification receipt, duplicate
and false alerts, model and operating cost. No historic timesheets. No paid probe
in AM-3A. Time the next real check using the runbook. No budget or acceptable
residual loss agreed yet.

## Evidence to publication

Times below are first observed relevant **snapshot commits** and documented
recognition checkpoints. Publisher lead time and first human awareness are unknown.
Use the earlier [#185 record](https://github.com/maxvfk/game-calendar/blob/0b48cfa/docs/tasks/PRACTICAL-PARSER-LABELS-PLAN.md)
at Nov 21 12:23:30 for Genshin and the Dec 12 20:39:18 Astra comment for HSR.
These lags to the record bound time to recognition from above.

| Evidence | To record, rounded | Record to [Pages step](https://github.com/maxvfk/game-calendar/actions/runs/49031944483) Dec 12 22:50:30 |
|---|---:|---:|
| 21974 Nov 2 13:39 `dba863d` (update anchor 22014 Nov 4 `9488ecb`, 16d 23h 17m to record) | 18d 22h 44m | 21d 10h 27m |
| 21168 changed dates Nov 9 14:03 `0f5c007` | 11d 22h 20m | same |
| 21982 Nov 19 14:31 `db68aa2` | 1d 21h 52m | same |
| 1437 dropped and 1457 available Nov 11 12:49 `3661dab` | 31d 7h 50m | 2h 11m |

Astra to deploy also took 2h 11m for Genshin. Remaining at publication was
**20h 08m 30s** to the first purchase cutoff and **21h 08m 30s** to the first
HSR expiry. Outbreak had ended even in America by the #185 main record.
Known failure paths include a proposal left in planning, incomplete recognition
with green CI and an outdated log reminder. The reason for every day of delay
cannot be reconstructed.

**Turnover replay.** Enumerate `git log --first-parent --reverse --format="%h %cI" --grep="refresh source snapshots" 94bf198^..5a5e388`.
Read each snapshot and reviewed batch with `git show SHA:path`. At each commit
clock use the corresponding KQM adapter (before/after #186), `materializeReviewedBatch`
and `mergeEvents([reviewed, automatic])`. Compare winning IDs for these two
sources, excluding unrelated rule projections and label decoration. Check
the outgoing day precision against the original notice before interpreting
regional expiry. This reconstructs winners, not historical browser caches.

- [94bf198 → 3661dab](https://github.com/maxvfk/game-calendar/compare/94bf198...3661dab)
  gave HSR 9 → 6 automatic and 26 → 23 merged. [CI and Pages](https://github.com/maxvfk/game-calendar/actions/runs/43023678656)
  passed. **All three** still-open [1437 phases](hsr-46-lightward-feed-replay-2026-10-28.json)
  vanished. Dominance of Oblivion and Imagined Words expired Nov 16 and 30
  in America before rescue. Only Survival remained actionable at AM-0.
  Five other 1457 rows parsed while all three new Lightward windows were absent.
- Over the 56 following refresh commits, counting `3661dab` through `a25525c`,
  none of the seven rescue IDs won. 1457 was present on 56/56, 21982 on 40/56.
  The final quiet KQM confirmation had 7 HSR and 4 Genshin automatic rows.
  Repeats of one gap cost no additional incident count.
- Genshin [21978](https://github.com/maxvfk/game-calendar/compare/9515204...102a367)
  and [21979](https://github.com/maxvfk/game-calendar/compare/612f40e...f14e2b4)
  disappeared at Nov 29 23:12 and Dec 6 23:28. Both outgoing cards had day
  precision. The actual `t_lc` ends were Nov 30 and Dec 7 at 03:59 server
  time, already past in Asia but still ahead in Europe and America. Both
  deployments passed ([first](https://github.com/maxvfk/game-calendar/actions/runs/46322064706),
  [second](https://github.com/maxvfk/game-calendar/actions/runs/47716406603)).
  All four additional historical losses have expired. Keep these regression
  cases, skip backfill. The replay found no replacement in either merge.

**Live verification.** Read [events](https://maxvfk.github.io/game-calendar/data/events.v1.json)
and [review](https://maxvfk.github.io/game-calendar/data/review.v1.json) directly
on Dec 13. Both generated `2026-12-12T23:04:15.625Z`. Schema passed, 343 unique
IDs, all seven matched materialized reviewed rows including sources, precision,
21 regional ends, summaries and timestamps. All nine scheduled sources confirmed
20:53:22–28, NTEBuild explicitly empty. Two `endsAt` Asia conflicts, kept vs
rejected UTC, Circle Bounty Aug 19 (Sep 29 vs 30 at 15:59) and Season of
Scattering (Dec 16 03:59 vs Dec 14 22:00). The known correct winner can coexist
with a bad candidate. Compare values on every material change.

## Delivery and recovery

Reproduce via paginated `GET /repos/maxvfk/game-calendar/actions/runs?branch=main&created=2026-11-11..2026-12-12`,
filter `created_at` to window, one final conclusion per run ID. Of 195 runs,
refresh succeeded 50/55 scheduled and 1/1 manual, labels 21/23, CI 109/116
(5 failures, 2 cancellations, three CI run IDs with a second attempt).
54 scheduled refresh start gaps had median 14h 02m, maximum [30h 42m](https://github.com/maxvfk/game-calendar/actions/runs/46903269529)
from [Dec 1](https://github.com/maxvfk/game-calendar/actions/runs/46601299855), four over 24h.
These measure starts, not notification latency.

- Three stale-source issues. [#192](https://github.com/maxvfk/game-calendar/issues/192)
  recorded Echoes 11d 3h stale after 22 failures. Open Nov 25 15:49:03 to
  Nov 26 01:02:16 (9h 13m). One closure comment confirmed removal from
  monitoring after [#193](https://github.com/maxvfk/game-calendar/pull/193)
  retired the source. Reviewed cycle coverage replaced it. No successful
  refetch implied.
- [#205](https://github.com/maxvfk/game-calendar/issues/205)
  NTEBuild and [#209](https://github.com/maxvfk/game-calendar/issues/209) ZZZ
  closed after confirmed fetch, open 7h 26m and 52h 24m respectively, one
  recovery comment each. Receipt, silence detection and end-user recovery time
  unknown. No induced outage or independent handoff drill.
- [Nov 25 dispatch 502](https://github.com/maxvfk/game-calendar/actions/runs/45648842038)
  left `49096e7` without direct CI. [Descendant 3862c7f](https://github.com/maxvfk/game-calendar/actions/runs/45692466743)
  deployed at 20:13:07 with unchanged snapshots, **4h 24m 40s** after commit.
  [Dec 11 db10d07](https://github.com/maxvfk/game-calendar/actions/runs/48886146629)
  took **17h 26m 02s** to deploy. Its first attempt and AM-0's first combined
  attempt failed installing age. Both passed on retry. Inspect the failed step
  before retrying and keep mandatory recovery checks.

### Private v3 gate remains open

Read-only metadata check Dec 13. Latest daily nonempty encrypted file and
matching manifest were committed Dec 12 during the successful scheduled run.
26/26 retained daily names paired in Git. Across 25 commit gaps the largest was
31h 32m, so a strict 24h alarm would have fired. Scheduled workflow still
references the [documented v3 revision](../ACCOUNT-BACKUP.md#production-handoff--v3).
No explicit external heartbeat after push or independent missed-start check
identified in the two workflows. External configuration and delivery unknown.

The [Nov 16 isolated PG17 restore](../IMPLEMENTATION-STATUS.md#pass-1a--in-production-v3-backups-active-2026-11-16)
is historical. No private payload, manifest content or key inspected. Current
integrity, key availability and recovery unverified. Operator to confirm
recipient, acceptable loss and any existing external monitor privately. Before
transition verify a success signal **after remote commit**, a missed-success
test independent of workflow start and receipt/recovery. If absent, request
separate GO for a private post-push signal and external silence check. Choose
grace against observed delays and loss tolerance. If incompatible, escalate.
Arrange private key-holder validation of a recent pair, compare recovery path
with the drill and repeat in isolation if changed. No production restore.

## Preliminary AM-1 ranking

Estimates are potential avoided row work per comparable release, **not measured
savings**. Use optional AM-2A failure examples and observed review time
where available. Include fixture, review and ongoing costs. [HSR 4.7 ends
Dec 23 at 06:00 global](https://github.com/maxvfk/game-calendar/blob/5a5e388/snapshots/hsr-kqm-hsrnews.md#L59).
Prioritize Lightward before 4.8 turnover if authorized. Phase ends remain independent.

| Rank | Recurrence and deadline risk | Effort and potential saving | Residual owner |
|---|---|---|---|
| 1 HSR full Lightward | #119 needed 4.6 MoC work, 4.7 missed 3/3 including rollover | medium-high, up to three new rows per similar update | agent still compares outgoing phases |
| 2 Genshin weapon pair | 21890 works, 21982 misses, one shared cutoff | medium, one card if template recurs | agent checks pair, clock and channel |
| 3 Battle Pass | Moontrace works as precedent, one confirmed new miss, payment vs claim risk | medium-high, one card and two checks | reviewed until repeated |
| 4 Stygian | one reused ID, two windows, earlier one already lost | high attribution risk and fixture load, at most two windows | reviewed, inspect edits promptly |

Turnover is a cross-game checklist priority independent of parser rank. Keep
Endfield seasonal pairs and banners, CZN non-banners and ZZZ channel checks
with the agent. Article parsing cannot supply absent evidence. #203 already
covers City Logistics. No demonstrated gain from its yearless duplicate.
Reviewed-only remains a valid AM-1 decision.
