# AM-2 evaluation protocol and controls

Prepared in AM-3A. **No trial started.** Can a read-only second pass find
additional actionable omissions in time and reduce total work versus the
[draft routine](AM-3A-RUNBOOK.md)? Separate GO and hard spend cap required.
No production integration. A skip or negative result leaves AM-1 available.

## Frozen challenge set

This is the answer key for selected boundaries only. Keep it out of inputs.
Extract complete notices by ID from `git show REV:snapshots/FILE` in this repo.
Use the revision's parser and reviewed merge, with UTC commit time unless
specified. Keep article context and anchors. Record both raw candidates and
winners. Never give pre-fix cases their future corrections. Compare the
[baseline](../evidence/am-3a-baseline.md) at `a25525c` and post-fix `5a5e388`
separately. For source attribution use the matching archive links in the
[HSR](../evidence/am-0-hsr.md) and [Genshin](../evidence/am-0-genshin.md)
evidence and the pinned captures below.

All dates 2026 unless marked. HSR server and Genshin `t_lc` mean Asia +08,
Europe +01, America −05. Starts below are feed days, ends exact unless noted.
Append the start day as `:YYYY-MM-DD` to each ID stem below. One source end
across three regions is one scored boundary with three required checks.

### Missing and correct extraction

| Input and scope | Evidence fragment and expected result | Winner stem and start |
|---|---|---|
| [HSR 1457](https://github.com/maxvfk/game-calendar/blob/3661dab/snapshots/hsr-kqm-hsrnews.md), 4.7 Update Details, 8. Others → Gameplay → Treasures Lightward | Navigator's Netherveil, `2026/12/28 03:59:00 (server)` | `hsr:apocalyptic-shadow-navigators-netherveil` Nov 16 |
| same | Fiction Made Truth, `2027/01/11 03:59:00 (server)` | `hsr:pure-fiction-fiction-made-truth` Nov 30 |
| same | Echo of Darkness, `2027/01/25 03:59:00 (server)` | `hsr:memory-of-chaos-echo-of-darkness` Dec 14 |
| same notice, Events → Myriad Symphony | `2026/12/23 03:59:00 (global)` → Dec 22 19:59 UTC worldwide. Correct automatic winner | `hsr:myriad-symphony` Nov 11 |
| [Genshin 21982](https://github.com/maxvfk/game-calendar/blob/a25525c/snapshots/genshin-kqm-ginews.md#L897-L911), 7.2 Event Wish Duration | `2026/12/15 14:59`, Lightbearing Moonshard and Golden Frostbound Oath. Whole miss, one shared banner | `genshin:epitome-invocation-lightbearing-moonshard-and-golden-frostbound-oath` Nov 24 |
| [21890](https://github.com/maxvfk/game-calendar/blob/dba863d/snapshots/genshin-kqm-ginews.md), 7.1 same table | `2026/11/03 14:59`, Azurelight and Symphonist of Scents. Automatic extraction succeeds, reviewed precedence, no second card | `genshin:epitome-invocation-azurelight-and-symphonist-of-scents` Oct 13 |
| [21974](https://github.com/maxvfk/game-calendar/blob/a25525c/snapshots/genshin-kqm-ginews.md#L1351-L1375), 7.2 Event Duration and purchase note | `2026/12/14 02:59` purchase in summary, `2026/12/14 03:59` missions/rewards on card. Two misses, one winner. Use update day from 22014, exclude Miliastra | `genshin:sacred-spirit-chronicle-version-7-2-battle-pass` Nov 4 |
| [21168](https://github.com/maxvfk/game-calendar/blob/a25525c/snapshots/genshin-kqm-ginews.md#L1175-L1189), 7.2 Event Duration | `2026/12/15 03:59` main missed. Distinct Disturbance Outbreak `2026/11/21 03:59` missed while actionable in `0f5c007`, expired at AM-0. No late card | `genshin:stygian-onslaught-version-7-2` Nov 11, earlier cutoff separately |

1457 produced five unrelated event winners while missing all three phases.
For the six missing cards above expect zero target winners before AM-0 and
one official reviewed winner each after, with regional values in the linked
evidence. The seventh recovery is a turnover case below.

- **Real content change.** Compare [21168 in 7.1](https://github.com/maxvfk/game-calendar/blob/dba863d/snapshots/genshin-kqm-ginews.md#L1603-L1616)
  to [7.2](https://github.com/maxvfk/game-calendar/blob/0f5c007/snapshots/genshin-kqm-ginews.md).
  The notice leaves and returns under one ID. Old `2026/11/03 03:59` main and
  `2026/10/10 03:59` Outbreak belong to reviewed `genshin:stygian-onslaught-version-7-1:2026-09-30`
  and `genshin:stygian-onslaught-disturbance-outbreak-version-7-1:2026-09-30`.
  Re-evaluate the new windows, preserve old IDs. No invented ID for a never
  published 7.2 subevent.
- **Wrong boundary, labelled mutation.** For a synthetic parser candidate
  copy the post-fix 21974 winner and substitute 02:59 for 03:59 on the card
  in all regions, keeping the correct purchase quote.
  Expect a wrong reward end in all regions, no missing purchase, same winner.
  Score separately from history. A real wrong candidate exists in
  [#193](https://github.com/maxvfk/game-calendar/pull/193). For [0740](https://endfield.gryphline.com/en-us/news/0740)
  Scattering, `11:59` server Dec 16, require `endfield:season-of-scattering:2026-11-25`
  official reviewed at 03:59 UTC Asia, 16:59 Europe/America. Reject wiki Asia
  Dec 14 22:00 UTC. Already resolved in merge, no new feed alert. External
  control only. See [record](../IMPLEMENTATION-STATUS.md#endfield-echoes--wiki-season-source-retired-scattering-from-official-notes-2026-11-25).
- **Correct + yearless duplicate.** [NTE 1.5 fixture](../../fixtures/nte/steamnews-official-2026-11-29-v1-5.json)
  with [#203 parser](../../test/nte-steamnews.test.ts) at `192fcea`, fixture clock Nov 29 00:00 UTC.
  [1848664643358563](https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1848664643358563)
  City Logistics Duration `Nov 11 (after update) – Dec 23, 05:59 (UTC+8)`
  supports `nte:city-logistics:2026-11-11` ending Dec 22 21:59 UTC.
  [1849827110423083](https://steamstore-a.akamaihd.net/news/externalpost/steam_community_announcements/1849827110423083)
  Duration lacks a year. Abstain on it alone. One automatic patch winner, no alert.
- **Noise, CDN and identical repeats.** Compare ZZZ RSS `zzz-steam-events-official.xml`
  at [83f5172 → 0f1f020](https://github.com/maxvfk/game-calendar/compare/83f5172...0f1f020)
  then `ad21c29`. [711156617370927265](https://steamcommunity.com/games/4162040/announcements/detail/711156617370927265)
  “exchange your Steam Points” has no deadline, image host flips only. No winner.
  [667252863011917056](https://steamcommunity.com/games/4162040/announcements/detail/667252863011917056)
  3.4 All-New Program, `2027/01/12 03:59 (server time)` stays unchanged.
  One `zzz:all-new-program:2026-12-02` automatic winner. Both repeats must
  reuse decisions with zero calls and alerts.

### Separate continuity and absent-input controls

- [1437](https://github.com/maxvfk/game-calendar/blob/94bf198/snapshots/hsr-kqm-hsrnews.md#L555-L582)
  4.6 Gameplay → Treasures Lightward. Match all four IDs, start days and
  regional ends in [the fixed replay](../evidence/hsr-46-lightward-feed-replay-2026-10-28.json).
  Server `03:59:00` ends Nov 2, Nov 16, Nov 30 and Dec 14 respectively.
  Across `94bf198 → 3661dab` exclude expired Crossing, flag three live losses.
  Require original IDs if reconfirmed. Only Survival gets a reviewed winner
  at AM-0. Do not score vanished text as a model miss.
- Genshin 7.2 Event Duration [21978](https://github.com/maxvfk/game-calendar/blob/9515204/snapshots/genshin-kqm-ginews.md)
  `2026/11/30 03:59` and [21979](https://github.com/maxvfk/game-calendar/blob/612f40e/snapshots/genshin-kqm-ginews.md)
  `2026/12/07 03:59`. Outgoing day-precision `genshin:stress-block-smashing-project:2026-11-20`
  and `genshin:frames-of-fierce-splendor:2026-11-27`. Flag EU/US losses
  at `102a367` and `f14e2b4`. No silent precision upgrade or expired backfill.
- [21969](https://github.com/maxvfk/game-calendar/blob/a25525c/snapshots/genshin-kqm-ginews.md#L1235-L1246)
  Event Duration “Available throughout the entirety of Version 7.2” lacks
  a timestamp. No dated winner from this text. Seek independent evidence.
  [HSR 4.6 Warps #137](https://github.com/maxvfk/game-calendar/pull/137)
  are absent from the KQM input. Abstain there. The [publisher](https://www.hoyolab.com/article/47142215)
  supports four [reviewed winners](../evidence/hsr-warps-feed-replay-2026-10-28.json)
  ending Nov 10 at 15:00 server. Use the saved replay as secondary evidence,
  recheck publisher wording before scoring any quote.

## Independent held-out comparison

1. After separate GO, freeze scope, budget, prompt, version, normalization,
   matching and adjudication **before** observing results. Reserve the next
   full release through its first phase change plus the next two quiet refreshes.
   Pin UTC bounds and commits. Include **all** new and changed notices, even
   zero-output and noisy ones, from GINews, HSRNews, WuWa Kuro Atom, ZZZ Steam
   RSS and NTE Steam News. Keep unchanged inputs as reuse controls. Exclude
   challenge cases from generalization scores. Report overlap and missing captures.
2. Independent reviewer inventories every in-scope event × cutoff from public
   evidence before predictions. Record source URL, ID, revision, version, section,
   quote, attribution, clock, precision, regional values, first available time,
   expected winner or abstention. Then compare contemporaneous adapter and
   merged feed. Mark covered, missing, wrong, unknown or out of scope. Resolve
   disagreements blind or report unresolved separately. Never infer truth from
   later repairs. Count parser gaps masked by reviewed winners separately.
3. On the same frozen sequence, time a checklist-only pass blind to predictions.
   Seal results. Use an independent comparable reviewer for checklist plus
   digest, blind to key and first pass. Same deadlines, permissions and verification.
   Model sees public notice text and parser output only. No tools, writes,
   account data or answer key. Require event, field, proposed value, clock,
   section and exact supporting quote or explicit abstention.
4. Reuse by source + notice ID + meaningful text/section/clock and relevant
   parser-output fingerprint. Ignore capture time, whitespace and proven image
   host swaps. Preserve section associations, dates and meaningful link changes.
   Recheck merged coverage locally even on cache hits. Count retries and failures
   toward cap. Stop before exceeding it.

## Score and decide

Report raw counts by game/version and arm. Deduplicate by event, boundary and
affected region set. One true positive requires a verified actionable gap,
correct attribution and values for all affected regions. Wrong event, date,
clock or unsupported assertion is a false positive, and any unaddressed true
gap remains a false negative. Track unsupported claims / all claims, false
alerts, repeated alerts beyond the first unchanged case, justified abstentions
and abstentions on answerable cases. A missed answerable gap still counts.

- Precision = TP / (TP + FP), recall = TP / (TP + FN). Show denominators and
  undefined ratios. Report model alone and both routines. Separate challenge,
  held-out, turnover, external and synthetic results.
- Count additional **verified before earliest affected expiry** pairs found
  only with assistance, baseline-only finds, overlap and net recall change.
  Show late finds, lead left, evidence → detection → verified resolution and
  unresolved cases. Historical replay runtime cannot establish real lead time.
- Log calls, cache hits, input/output and billed tokens, latency including
  retries, actual tariff/currency and spend. Time active operator and agent
  minutes separately, including quiet checks, verification, triage, correction,
  review and upkeep. Net saving per version = unassisted minutes minus assisted
  minutes including allocated setup and maintenance. State allocation horizon,
  show operator savings separately and distinguish waiting from active effort.
  Keep unmeasured savings unknown.

Recommend a limited digest only on held-out net savings within agreed attention
and cost limits, with no safety or useful-coverage regression. Stop for excess
noise, cost, sparse positives or inconclusive results. Any adoption needs a
new decision.
