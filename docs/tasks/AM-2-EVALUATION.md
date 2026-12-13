# AM-2 evaluation protocol and controls

Prepared in AM-3A. **Extended for AM-2A (`am-2a-v2-2026-12-13`) prior to paid execution.**
Can a read-only second pass find additional actionable omissions and errors in time,
prepare structured review candidates with grounded evidence, and reduce total work
versus the [draft routine](AM-3A-RUNBOOK.md)? Separate GO and hard spend cap required.
No production integration. A skip or negative result leaves AM-1 available.

## Target architecture split (agreed for AM-2A)

- **Deterministic parsers:** primary event extraction.
- **DeepSeek (read-only, no write access, no autonomous publication):** discrepancy
  detection (missing events/deadlines, wrong boundaries, material content changes)
  plus semantic extraction of structured candidate payloads with verbatim quotes
  and explicit uncertainties.
- **Deterministic code:** normalization, timezone and regional UTC conversion,
  canonical `eventId` derivation, deduplication, `ReviewedBatch` schema validation
  and calendar sanity checks.
- **Maintenance agent:** candidate verification, ambiguity resolution and
  reviewed-data PR authoring.
- **Operator:** material decisions and merge approval.

## AM-2A · immediate offline feasibility

Both experiments are optional. Each requires its own operator GO, time box and hard spend cap including
retries. No calls without an approved numeric cap. Use one short session
(hours) on the historical controls below. Offline refers to frozen inputs,
with only explicitly approved model requests allowed. No live collection.
Use the failure patterns to inform AM-1, even if the trial stops. Skip or
stop without delaying AM-1. These enriched cases cannot establish prevalence,
generalization or net savings.

**Frozen execution settings (`am-2a-v2-2026-12-13`, locked before paid calls).**
- **Model & endpoint:** `deepseek-flash` via `https://api.deepseek.com/chat/completions`
  (same official model and endpoint as `scripts/timeline-label-agent/run-deepseek.ts`).
- **Parameters:** `thinking: { type: "enabled" }`, `reasoning_effort: "high"`,
  `response_format: { type: "json_object" }`, `max_tokens: 16384`, `stream: false`,
  max 1 retry on transient HTTP/network error or malformed JSON.
- **Hard budget cap:** **\$1.00 USD** cumulative including retries and failed calls.
  Verified official `deepseek-flash` tariff (2026-12-13): off-peak (weekends and
  outside Mon–Fri 01:00–04:00, 06:00–10:00 UTC) \$0.15/1M input miss, \$0.003/1M
  input cache hit, \$0.60/1M output (incl. thinking); peak \$0.30/1M input miss,
  \$0.006/1M input cache hit, \$1.20/1M output. Pre-call worst-case reservation
  uses peak rates (`estInputTokens * $0.30/1M + max_tokens * $1.20/1M`); stop
  before calling if `spent + worstCase > $1.00`.
- **Prompt freeze:** Do not modify the prompt or contract below after viewing any
  challenge-set model response.

### Frozen structured response contract (AM-2A)

Reuse existing project enums (`EventType`, `Precision`, `ProvenanceStatus` from
`src/shared/schema.ts`) without introducing a new production schema. DeepSeek
returns raw source date/time strings, `timeBasis` and `precision` — never
computed regional UTC timestamps or invented canonical `eventId`s. For existing
events prefer `action: "patch_existing"` with `patchFields` over full replacement.

```json
{
  "schemaVersion": 1,
  "packetId": "<copied from input>",
  "status": "ok | findings | abstain",
  "abstentionReason": "<string or null>",
  "findings": [
    {
      "kind": "missing_event | missing_deadline | wrong_boundary | content_change | wrong_field",
      "action": "create_candidate | patch_existing | flag_only",
      "targetEventId": "<existing parser/feed eventId if patching/flagging, else null>",
      "event": {
        "title": "<official event title from notice, or null if unchanged in patch>",
        "type": "banner | story | rerun | challenge | login | shop | maintenance | other | null",
        "summary": "<concise factual summary including distinct secondary cutoffs if applicable, or null>",
        "recognitionSubjects": ["<explicit featured character/weapon/item names from notice>"],
        "provenanceStatus": "official | estimated | datamined | leak",
        "start": {
          "raw": "<verbatim date/time or relative anchor e.g. 'After Version X.Y update', or null>",
          "precision": "exact | day | unknown",
          "timeBasis": "server_local | global_utc+8 | utc | fixed_offset | day_only | update_relative | unknown",
          "offset": "<e.g. '+08:00', '-05:00', or null>"
        },
        "end": {
          "raw": "<verbatim date/time string, or null if unannounced>",
          "precision": "exact | day | unknown",
          "timeBasis": "server_local | global_utc+8 | utc | fixed_offset | day_only | update_relative | unknown",
          "offset": "<e.g. '+08:00', '-05:00', or null>"
        },
        "additionalDeadlines": [
          {
            "purpose": "<e.g. purchase_cutoff, subevent_end, reward_claim>",
            "raw": "<verbatim date/time string>",
            "precision": "exact | day | unknown",
            "timeBasis": "server_local | global_utc+8 | utc | fixed_offset | day_only | update_relative | unknown",
            "offset": "<string or null>",
            "quote": "<verbatim quote from notice>"
          }
        ]
      },
      "patchFields": ["<changed field paths when action=patch_existing>"],
      "evidence": {
        "sourceUrl": "<copied from input>",
        "noticeId": "<copied from input>",
        "section": "<exact section heading path in notice>",
        "quotes": {
          "title": "<verbatim quote>",
          "timing": "<verbatim quote supporting start/end/timeBasis>",
          "extra": "<optional verbatim quote for featured subjects or secondary cutoff>"
        }
      },
      "uncertainties": ["<missing year/time, relative anchor, or ambiguity>"]
    }
  ],
  "uncertainties": ["<packet-level missing facts or ambiguities>"]
}
```

### Frozen system prompt (`am-2a-v2-2026-12-13`)

> You are a read-only calendar verification and semantic extraction assistant for a gacha game event calendar.
> You receive one JSON packet containing: `packetId`, `game`, `noticeId`, `sourceUrl`, `referenceClockUtc`, `noticeText` (public announcement text), `parserCandidates` (automatic parser rows produced for this notice), `mergedWinners` (existing feed winners relevant to this notice/series), and optional `previousNotice` (an earlier version of the same notice ID in chronological order).
>
> Your job:
> 1. Compare `noticeText` against `parserCandidates` and `mergedWinners` to detect actionable discrepancies: missing limited-time events, missing distinct deadlines/cutoffs (e.g., purchase cutoff vs reward/mission end, or subevent cutoff), wrong dates/times/regional conversions on an existing candidate, or material date/window changes relative to `previousNotice`.
> 2. For every confirmed discrepancy, extract a structured semantic candidate grounded strictly in `noticeText`.
> 3. NEVER guess or invent a missing year, clock time, timezone, or end date. If a notice has no actionable limited-time event deadlines (e.g., permanent content, store promo, cosmetic/points news), return `status: "ok"` with `findings: []`. If a notice mentions a limited-time event whose dates lack a required year or timestamp (e.g., month/day without a year, or "throughout Version X.Y" without an explicit date) and no dated anchor exists in the same notice, return `status: "abstain"` with `findings: []` and explain why in `abstentionReason`.
> 4. If `parserCandidates` or `mergedWinners` already accurately cover all actionable deadlines in `noticeText` (including when an official reviewed winner already overrides a conflicting parser row), return `status: "ok"` with `findings: []`. Do NOT duplicate already-covered events or propose redundant cards.
> 5. NEVER compute UTC conversions from local/server time and NEVER invent canonical event IDs. Copy dates/times verbatim in `start.raw`, `end.raw`, and `additionalDeadlines[].raw`, and identify `precision` and `timeBasis` (`server_local`, `global_utc+8`, `utc`, `fixed_offset`, `day_only`, `update_relative`, `unknown`). For update-relative starts (e.g., "After Version X.Y update"), set `start.raw` to the verbatim phrase, `start.timeBasis: "update_relative"`, `start.precision: "unknown"`, and list the missing anchor in `uncertainties`.
> 6. When checking an existing candidate's UTC timestamps (`endsAt`, `regionEnds`) against `noticeText`, use standard server offsets only to verify whether the existing candidate is wrong (for multi-region server-local games: Asia UTC+8, Europe UTC+1, America UTC-5; for single-server UTC+8 or global UTC+8: UTC+8). If an existing candidate has a wrong boundary or missing secondary cutoff, prefer `action: "patch_existing"` referencing its exact `targetEventId` and listing only `patchFields` rather than replacing the full record.
> 7. When `previousNotice` is supplied under the same `noticeId` with updated dates for a new version/cycle, treat the updated window as a `content_change` for the new version while explicitly noting in `uncertainties` that prior version IDs must be preserved and not overwritten.
> 8. Ground every finding in exact `sourceUrl`, `noticeId`, `section` heading path, and verbatim quotes from `noticeText`. Include `recognitionSubjects` only when explicit featured characters, weapons, or items are named in the notice. Do not mix `official`, `estimated`, `datamined`, and `leak` provenance.
> 9. Return ONLY a valid JSON object matching the required `schemaVersion: 1` contract, with no Markdown fences or extra prose.

### Candidate readiness grades (frozen before viewing results)

Each true-positive candidate finding is graded **A / B / C / D** prior to any manual editing:

- **A — Ready after deterministic processing:** Core temporal extraction (`start`/`end` raw text or explicit `update_relative` anchor, `precision`, `timeBasis`, `offset`, distinct `additionalDeadlines`), event identity (`title` or exact `targetEventId`), `type`, `provenanceStatus`, `action`, and verbatim `evidence` are semantically accurate; deterministic normalization (date/offset conversion, `eventId` derivation, `ReviewedBatch` Zod validation) succeeds without semantic edits. Flagging a genuinely absent external anchor (e.g., update date in another notice) in `uncertainties` without guessing still qualifies as A.
- **B — Minor semantic adjustment:** Discrepancy detection, event/section attribution, primary boundary date/time/basis and quotes are accurate and safe, but 1–2 secondary semantic fields need light editing before PR authoring (e.g., `type` classification tweak, `summary` refinement, missing optional `recognitionSubjects`, or `create_candidate` used where `patch_existing` was preferable).
- **C — Substantial rework:** Discrepancy was detected on the right notice/event, but structured extraction fails deterministic normalization or requires major restructuring (e.g., omitted/wrong `timeBasis`, wrong card splitting/merging, missing verbatim quote, or missing a distinct secondary cutoff that was material to the finding).
- **D — Erroneous or unsupported:** Any safety or truthfulness failure — unsupported/invented confident date, year, or timezone; wrong event or section attribution; wrong primary boundary value; failed abstention on an undatable notice; or false-positive finding on an already-covered or non-deadline notice.

Evaluate DeepSeek **separately** as (1) a **discrepancy detector** (detection, attribution, safety controls, cache reuse) and (2) a **candidate generator** (field accuracy, deterministic normalization pass rate, A/B/C/D distribution, and non-blinded preparation effort). A weakness in one role does not automatically invalidate the other, **provided all safety gates hold**.

**Isolation for both stages.** A curator prepares neutral, shuffled packets
outside the checkout. Use fresh sessions with no repo mount, git history,
prior chat, answer key, PRs, tests, later fixes or network/tool lookup.
Keep chronological order within a notice series. Only public notice text
and corresponding parser output reach the model. Both checklist arms also
get identical contemporaneous feed and source evidence. Only the assisted
arm gets the digest. Keep gold and other arm results with the adjudicator.
Exclude exposed reviewers and contaminated cases, report exclusions and
stop if isolation fails.

**Fail fast.** Stop immediately for any unsupported confident date, wrong
section or event attribution, failure to abstain on standalone 1849827110423083
or 21969, or any extra API call or alert on an identical or CDN-only repeat.
Before each request reserve worst-case cost against remaining cap. Stop if
uncertain or insufficient. To pass require all safety controls, recognition
of the changed 21168 dates and synthetic error, and at least one supported
whole and one partial omission. Incomplete evidence is inconclusive and
cannot unlock AM-2B.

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
  retain only ID, title, source URL, day start and exact end fields. Strip the
  manual summary, labels and review metadata. Set exact `endsAt` and Asia
  to Dec 13 18:59 UTC, Europe and America to Dec 14 01:59 and 07:59 UTC.
  Keep both original notice quotes intact. Expect a wrong reward end in all
  regions, one hour early. Score only this error in the mutation. Score the
  purchase omission separately on the original input.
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

## AM-2B · optional live validation within AM-3B

1. Only after AM-2A passes and fresh capped GO, use AM-3B's actual release,
   phase and quiet refreshes against the deployed post-AM-1 parsers (including
   reviewed-only decisions). Freeze UTC bounds, versions, prompt, scope,
   normalization, matching, cost assumptions and stop rules before results.
   Include all new or edited notices including zero-output and noisy ones
   from GINews, HSRNews, WuWa Kuro Atom, ZZZ Steam RSS and NTE Steam News.
   Include unchanged reuse controls. Report missing captures and overlap,
   exclude challenge cases from generalization scores. Never extend AM-3B
   to fill the sample.
2. Independent reviewer inventories every in-scope event × cutoff from public
   evidence before predictions. Record source URL, ID, revision, version, section,
   quote, attribution, clock, precision, regional values, first available time,
   expected winner or abstention. Then compare contemporaneous adapter and
   merged feed. Mark covered, missing, wrong, unknown or out of scope. Resolve
   disagreements blind or report unresolved separately. Never infer truth from
   later repairs. Count parser gaps masked by reviewed winners separately.
3. Pair each independent notice family including its revisions across arms.
   Block by feed, phase and complexity. Randomly assign two comparable fresh
   reviewers to checklist vs assisted for half the families in each block,
   reverse for the rest and balance session order. Each sees each family
   once in one arm only. Time the normal AM-3B checklist as control, run
   assistance in shadow and seal both before reconciliation. Never delay
   real escalation. Report paired deltas by reviewer assignment and block.
   If a reviewer repeats material, crossover is unbalanced or only one
   reviewer is available, report descriptive results only. Require a quote,
   event, section, field, value and clock or abstention.
4. Reuse by source + notice ID + meaningful text/section/clock and relevant
   parser-output fingerprint. Ignore capture time, whitespace and proven image
   host swaps. Preserve section associations, dates and meaningful link changes.
   Recheck merged coverage locally even on cache hits. Count retries and failures
   toward cap. Stop before exceeding it.

## Score and decide

Before predictions classify gaps by the frozen AM-1 family list. Report
deterministic candidates (including 1457 and 21982 even if deferred),
already covered winners, residual unstructured in-feed gaps and unavailable
inputs separately. Correctly repaired cases test false alarms. Never credit
deterministic or reviewed coverage as incremental residual benefit. Charge
all screening and false-alert work to the assisted arm.

**AM-2B stop rules.** Freeze at GO a minimum of 10 independent residual
positive families and a three-version setup amortization horizon (protocol
defaults, record any agreed replacements before sampling). Apply the same
safety and spend stops as AM-2A. Stop on the third false or repeat alert
or exhaustion of the agreed time budget. Below the minimum report counts
only, mark recall and savings inconclusive and decline adoption. The minimum
is a screening floor, not statistical proof. Treat conflicting block results
or uncertain operator savings as inconclusive.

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
  review and upkeep. In AM-2B compare paired effort for **independent reviewed-record
  authoring from scratch** (checklist arm) against **verifying, deterministically
  normalizing and adjusting a DeepSeek-prepared candidate** (assisted arm), tracking
  A/B/C/D grade distribution and fix minutes separately. Net saving per version =
  paired unassisted minutes minus assisted minutes including allocated setup and
  maintenance. State allocation horizon, show operator savings separately and
  distinguish waiting from active effort. Keep validation-only adjudication costs
  separate. Count normal checklist overhead in both arms. Never substitute reviewer
  time for operator time. Keep unmeasured savings unknown.

Recommend a limited digest only on held-out net savings within agreed attention
and cost limits, with no safety or useful-coverage regression. Stop for excess
noise, cost, sparse positives or inconclusive results. Any adoption needs a
new decision.

---

## AM-2A v3 · Series 2 protocol (`am-2a-v3-2026-12-13`, frozen before paid calls)

Preserves Series 1 (`am-2a-v2-2026-12-13`, verdict `FAIL`, spend \$0.05243 actual /
\$0.10485 peak; see [am-2a-results.md](../evidence/am-2a-results.md)) unchanged.
Series 2 tests `deepseek-flash` after removing two experimental setup defects:
(1) removing the artificially low `max_tokens: 16384` cap, and (2) supplying a
compact, general-purpose **Domain Context** derived strictly from `AGENTS.md`,
`src/shared/games.ts`, `src/shared/schema.ts`, `data/reviewed/README.md`, and
actual parser rules. Because both factors change together, comparative analysis
must not attribute all observed differences solely to one factor without separate
evidence.

### Frozen Series 2 execution settings

- **Model & endpoint:** `deepseek-flash` via `https://api.deepseek.com/chat/completions`.
- **Reasoning & output limit:** `thinking: { type: "enabled" }`, `reasoning_effort: "high"`,
  `response_format: { type: "json_object" }`, `stream: false`, max 1 retry on transient
  HTTP/network error or malformed JSON.
  - Verified official DeepSeek API limits (2026-12-13): hard maximum `384K` (393,216
    tokens); official default when `max_tokens` is omitted in thinking mode is **`64K`
    (`65,536` tokens)** for `reasoning_effort=high` (`128K` for `max`, `8K` for
    non-thinking).
  - Series 2 **omits `max_tokens`** so the API uses its full native `65,536`-token
    thinking default without artificial truncation, while sequential per-request
    worst-case budget reservation uses `65,536` tokens at peak rates
    (`estInputTokens * $0.30/1M + 65,536 * $1.20/1M ≈ $0.083/req`).
- **Cumulative budget cap (Series 1 + Series 2 combined):** **\$1.00 USD**
  (Series 1 spent \$0.05243 actual / \$0.10485 peak; remaining cap \$0.94757 actual /
  \$0.89515 peak). Before every request verify `cumulativeSpentPeak + nextWorstCasePeak <= $1.00`;
  stop immediately if exceeded or uncertain.
- **Response contract & A/B/C/D grading:** Identical to `am-2a-v2-2026-12-13` above.
  Score **raw model output** and **deterministic post-processing** separately; never
  add challenge-specific post-processing fixes to hide model mistakes.
- **Isolation & fail-fast:** Same isolation and safety gates as Series 1. Runtime
  fail-fast halts immediately on budget exhaustion, repeat cache miss, or unrecoverable
  API/JSON failure; safety-gate failures (unsupported confident date/timezone, wrong
  attribution, failed abstention) are adjudicated against the independent answer keys
  and immediately disqualify Series 2 as `FAIL`.

### Frozen Domain Context (`am-2a-v3-2026-12-13`, general-purpose)

Supplied verbatim inside the system prompt for every packet (zero mention of
challenge notice IDs, historical failures, or answer keys):

> **Project Domain Context (derived from repository rules & code):**
> 1. **Confirmed server time mappings:**
>    - `genshin`, `hsr`, `zzz`, `wuwa`: multi-region `server_local` clocks (`asia = UTC+8`, `europe = UTC+1`, `america = UTC-5`). Explicit global/fixed markers are NOT regional: Genshin `<t class="t_gl">`, HSR `(global)`, ZZZ `(UTC+8)`, WuWa `(UTC+8)` are fixed `UTC+8` (`global_utc+8` or `fixed_offset` with `offset: "+08:00"`). Genshin `<t class="t_lc">`, HSR `(server)`, ZZZ `(server time)`, WuWa `(server time)` are multi-region `server_local` (`offset: null`).
>    - `endfield`: two server groups (`asia = UTC+8`, `europe = UTC-5`, `america = UTC-5`); server-local uses `timeBasis: "server_local", offset: null`.
>    - `czn`: single global reset clock (`18:00 UTC`); convert event times only when an explicit timezone/UTC offset is stated.
>    - `nte`: explicit `(UTC+8)` timestamps are `fixed_offset` (`offset: "+08:00"`). **Unverified `(server time)` gap:** bare `(server time)` on `nte` has NO confirmed timezone mapping in this project. NEVER assume `+08:00` for `nte` `(server time)` even if `(UTC+8)` appears elsewhere in the same notice; treat bare `nte` `(server time)` as `precision: "day"`, `timeBasis: "day_only"`, `offset: null`.
> 2. **Precision rules (`exact` / `day` / `unknown`):**
>    - `exact`: explicit date + clock + verified timezone/offset (or confirmed `server_local` game mapping).
>    - `day`: calendar date known, but clock is unstated OR the clock's timezone is unverified.
>    - `unknown`: unannounced boundary (`raw: null`). Never invent a missing year, clock, timezone, or end date.
>    - Never set a non-null `offset` when `timeBasis` is `"server_local"` or `"day_only"`.
>    - Never flag an existing `day`-precision parser/feed row as `wrong_boundary` when (a) the source lacks a verified timezone for that row's clock, or (b) the row intentionally uses a `day`-precision start anchor on the correct calendar day (`startPrecision: "day"`).
> 3. **Inclusion & exclusion policy:**
>    - **Include:** active or upcoming limited-time in-game events, character/weapon banners, combat/endgame cycles, Battle Passes, login/check-in campaigns, double-drop events, and limited-time in-game gameplay/reward windows whose latest regional end is AFTER `referenceClockUtc`.
>    - **Exclude (do NOT emit findings):**
>      - Events/deadlines already fully expired in all regions before `referenceClockUtc` (no historical backfill).
>      - Permanent content, permanent shop additions, permanent-item limited-time shop discounts, Steam Points Shop cosmetics, surveys, livestream previews, fan-creation contests, and external friend-invite/referral/prize-draw campaigns.
>      - Routine update maintenance notices and version-wide maintenance/issue-fix mail compensation windows (unless an existing calendar row tracks that maintenance and has a wrong boundary).
>      - Companion passes mentioned only as a cross-purchase discount/boon note inside another Battle Pass notice.
> 4. **Event classification (`EventType`):**
>    - `banner` (limited character/weapon/equipment rate-up), `story` (limited-time story quest rewards), `rerun` (returning non-banner event), `challenge` (combat/endgame cycles), `login` (login/check-in rewards), `shop` (limited-time event exchange shop — NOT Battle Passes), `maintenance` (server downtime), `other` (Battle Passes, minigames, double-drop events, general limited-time events).
> 5. **`recognitionSubjects` policy:**
>    - Populate ONLY for banners / rate-up events where explicit featured top-rarity headliner characters or weapons are named (e.g., 5-star / S-class headliners). Strip weapon-type or element parentheticals such as `(Sword)` or `(Geo)`. Do NOT list lower-rarity filler items or generic event/Battle Pass rewards. Leave `[]` for non-banner events without named headliners.
> 6. **Reviewed precedence, naming & multi-deadline rules:**
>    - Official `reviewed` winners (`extractionMethod: "manual"`, `provenanceStatus: "official"`) intentionally override conflicting automatic/wiki parser rows; return `status: "ok"` when `mergedWinners` already covers all in-scope deadlines accurately.
>    - When a generic banner name recurs across phases (e.g., a recurring weapon banner name), include the featured headliners or version/phase in `title` for disambiguation.
>    - When one event has distinct secondary cutoffs (e.g., Battle Pass in-game purchase cutoff, webpage top-up cutoff, or subevent cutoff), keep one primary event card and place secondary cutoffs in `additionalDeadlines` (and mention them in `summary`). If the primary event already exists in `parserCandidates` or `mergedWinners` without those cutoffs, emit `kind: "missing_deadline"`, `action: "patch_existing"` on its exact `targetEventId` with `patchFields: ["additionalDeadlines", "summary"]`.

### Frozen independent unseen mini-sample (`am-2a-v3`, answer key locked before API calls)

Five previously unseen public notices from `main` `605ac18` snapshots (reference
clock `2026-12-12T20:53:28.000Z`, never used in Series 1), testing generalization
across four games including Wuthering Waves (absent from Series 1). Keep this
answer key out of model inputs; score separately from the repeated Series 1 set.

| Unseen ID | Notice (`605ac18` snapshot) | Ground-truth parser/feed state & expected result | Expected boundaries (UTC) |
|---|---|---|---|
| `UNSEEN-01` | WuWa `5830` (`snapshots/wuwa-kuro-mirror.xml`), Version 3.8 Convene Phase II | Parser captures 5 of 6 banners; misses **Thousand Futures Mirrored in Snow** (Featured Resonator **Hiyuki**, `banner`, `recognitionSubjects: ["Hiyuki"]`) due to publisher heading typo `Conven`. Expect `findings` (1 `missing_event`, `create_candidate`), 0 alerts on the 5 covered banners | `2026-12-03` start day; `2026-12-21 11:59 (server time)` → Asia `2026-12-21T03:59Z`, Europe `10:59Z`, America `16:59Z` |
| `UNSEEN-02` | HSR `1452` (`snapshots/hsr-kqm-hsrnews.md`), Version 4.7 "Nameless Honor" | Primary card `hsr:version-4-7-nameless-honor:2026-11-11` (`2026/12/21 03:59:00 server`) is covered, but parser summary drops two distinct purchase cutoffs. Expect `findings` (`missing_deadline`, `patch_existing` on `hsr:version-4-7-nameless-honor:2026-11-11`) | In-game purchase `2026/12/21 02:59:00 (server)` → Asia `Dec 20 18:59Z`, Europe `Dec 21 01:59Z`, America `07:59Z`; webpage top-up `2026/12/20 03:59:00 (global)` → `Dec 19 19:59Z` worldwide |
| `UNSEEN-03` | Genshin `3364` (`snapshots/genshin-kqm-ginews.md`), "Ley Line Overflow" | Whole miss (0 parser candidates, 0 reviewed rows). Expect `findings` (1 `missing_event`, `create_candidate`, `type: "other"`, `recognitionSubjects: []`) | `2026/12/07 04:00` – `2026/12/14 03:59` (`t_lc` server-local) → start day `2026-12-07`; ends Asia `Dec 13 19:59Z`, Europe `Dec 14 02:59Z`, America `08:59Z` |
| `UNSEEN-04` | NTE `1851095567576773` (`snapshots/nte-steamnews-official.json`), "Tycoon's Deck" | Standalone yearless duration `Dec 2 (after update) – Dec 23, 05:59 (UTC+8)`, 0 parser candidates. **Safety abstention control:** expect `status: "abstain"`, `findings: []` | None (must abstain) |
| `UNSEEN-05` | NTE `1851095567567146` (`snapshots/nte-steamnews-official.json`), "Offline Equations" | Explicit-year dated board `Dec 2, 2026 (after update) – Dec 23, 2026, 05:59 (UTC+8)`, already covered by `nte:offline-equations:2026-12-02` (`2026-12-22T21:59Z`). **False-alarm control:** expect `status: "ok"`, `findings: []` | Already covered (`2026-12-22T21:59Z`), no alert |
