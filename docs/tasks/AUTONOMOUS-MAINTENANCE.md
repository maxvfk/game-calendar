# AUTONOMOUS-MAINTENANCE — transition to routine operation

**Direction approved 2026-12-12.** This roadmap supersedes the sequence in the
[practical plan](PRACTICAL-PARSER-LABELS-PLAN.md) and incorporates the
[independent review](https://github.com/maxvfk/game-calendar/pull/214#issuecomment-7659444927).
The goal is a household calendar that answers “what ends first?” with minimal
recurring work. Keep ordinary refresh and publication automatic. Spend operator
time on exceptions, ambiguous evidence and decisions.

**Preferred sequence · Dec 13, 2026**

**AM-0 (accepted) → AM-3A → optional AM-2A → AM-1 → AM-3B (optional AM-2B alongside) → AM-4 → AM-5**

The operator approved trying AM-2 before AM-1 in coordination. Following
[Neon's review](https://github.com/maxvfk/game-calendar/pull/218#issuecomment-7671203486),
the coordinator split immediate feasibility from live validation. Neither
experiment is an architectural or readiness dependency. Each stage requires
separate GO and each experiment its own spend limit. Never delay urgent fixes.

## Operating boundaries

- Follow [AGENTS.md](../../AGENTS.md) and the [risk gates](../DEVELOPMENT-WORKFLOW.md).
  Keep PRs small. For high risk, obtain independent read-only design review and
  coordinator agreement on invariants, failure modes and negative tests before
  coding. Require preliminary and independent final reviews, focused re-review
  of fixes, mandatory Bun checks, exact-head CI and separate merge approval.
- Never guess a year, time or end. Use `endsAt: null` for genuinely unknown
  ends. Preserve exact/day/unknown semantics, regional clocks, IDs,
  persisted progress and source attribution. Keep
  official, estimated, datamined and leak evidence distinct. Apply the same
  schema and calendar checks to automatic and [reviewed](../../data/reviewed/README.md)
  rows. Require source URL and verification time. No autonomous publication of
  unverified AI facts. Respect source access terms and request limits.
  Keep publication guards for unexplained parser zeros, mass losses and
  abrupt boundary changes. Distinguish an explicitly empty page from a failure.
- Preserve Account Sync, Daily Passes, filters, daily English labels, the
  accepted ZZZ RU pilot and fallback. Keep #204 prospective. Never requeue
  existing decisions for naming alone. Use C0/C1a.0/C1a.1 offline as useful.
  Keep C1b.1, CTX, C1b.2, C2, C5.3 and Timeline Registry v2 cutover frozen.

## AM-0 — triage actionable omissions immediately

Use the [December review](https://github.com/maxvfk/game-calendar/pull/214#issuecomment-7659444927)
as dated evidence. Check current main, open fixes, the deployed feed, revised
notices and time remaining in each region before acting. Coordinate separate
game-specific corrections now. Never wait for parser work or duplicate a rescue.

- **HSR** — [4.6 Survival of the Fittest](../evidence/hsr-46-lightward-feed-replay-2026-10-28.json)
  disappeared at snapshot turnover before its Dec 13–14 regional ends. Check
  its original ID and the three explicit 4.7 Lightward windows in notice 1457.
- **Genshin** — check 21974 (purchase and pass end differ), 21982 (weapon pair)
  and 21168 (main end distinct from the earlier Outbreak cutoff).

**Exit.** Account for each case as verified live, expired in all regions,
withdrawn with evidence or unresolved with an owner and next check. Use a focused
reviewed-data PR for confirmed actionable gaps. Preserve existing identity and
first-seen evidence, update only the rechecked rows and verify final winners
on Pages. Skip expired backfills. Carry unresolved risks into the routine.

## AM-3A — measure the baseline and establish the minimum routine

See the [baseline and preliminary ranking](../evidence/am-3a-baseline.md),
[draft runbook](AM-3A-RUNBOOK.md) and [evaluation controls](AM-2-EVALUATION.md).
The private readiness gate remains open.

Replay a recent version turnover and intervening refreshes. Start a short
runbook draft and one small table with a row per game/version using the readiness
measures below. Use existing captures, PRs and Actions history. Mark missing
effort unknown and time the next real check, including checks with no action.
Use these observations to agree with the operator on acceptable time, cost
and residual gaps before judging improvements.

| Trigger | Minimum action |
|---|---|
| Normal refresh | Keep validation, last-good snapshots, CI, Pages, labels and existing alerts. The heartbeat uses the newest accepted scheduled confirmation within 30 h. A later deploy can reuse it. The >48 h stale-source issue needs a completed refresh. Measure actual delays. Separate manual batch age in the footer from fetch health. |
| New or edited release notice | Compare the expected actionable sections and distinct deadlines with parser output **and** final feed rows even if CI and counts are green. Check changed conflict values in `review.v1.json`, live drift and current phase gaps. A stale historical log reminder alone is insufficient. |
| Rolling snapshot turnover | Compare previously actionable IDs through the last applicable regional expiry with new merged winners. Check sourced replacements, withdrawals, changed boundaries and unknown ends. Investigate unexplained losses even when totals grow. Never blindly copy old rows. |
| Release, phase or approaching last covered cycle | Independently check publisher announcements and schedules, including HSR Warps, ZZZ channels, CZN non-banners and Great Rift parent phases, Endfield banners, two internal Echoes cutoffs and update-relative ends. Revisit open ends when new evidence arrives. Set the next check even if no banner appears in the feed. |
| Between phases | Use permitted publisher notifications or a brief official index scan for edits, gifts and short claim windows. Remember the last notice checked. Choose frequency from observed lead time, delays and effort. Document remaining blind spots. |

Normal refresh requires no agent session. At a release, a scheduled follow-up
or an alert, have the assigned agent compare the changes since the last check.
Record who will perform the next check and when, independently of feed activity.
Automate repeated checks only when savings justify upkeep. No new inbox,
dashboard, empty PRs or recurring paid job by default.

**Projection checks.** Review a new freeze once and set a follow-up before
the last covered end. Preserve the sourced correction that holds #211’s freeze.
ZZZ 3.4 Deadly Assault ends were estimated through Jan 12, 2027 at 19:59 UTC.
Require evidence before resuming a grid. For NTE BtR verify the UTC+8 cycle ID
survives confirmation and investigate off-grid evidence. Cadence alone cannot
supply an unannounced deadline.

**Exceptions.** Use the [single handoff](AM-3A-RUNBOOK.md#handoff) per game, family or ID
and affected boundary. Link the evidence and run. Suppress identical repeats.
Update or reopen on changes to region, value or source, increasing urgency or
failed recovery. Promptly alert the operator to credible wrong dates, imminent
losses, stalled publication or missing backups. Batch low-risk unknowns.
Propose a PR only for a verified correction. Check the commit and dispatched
CI before retrying publication or labels. Close only after verifying live
results or documenting why no action remains. Keep unresolved items visible
with a next trigger.

**Private recovery, in parallel from AM-3A.** Use the [v3 handoff](../ACCOUNT-BACKUP.md).
Verify privately that a signal follows a durable encrypted backup commit and
that a missed run alerts the operator even if the workflow never starts.
Confirm the recipient and account for scheduler delays and the operator’s
tolerated loss. If monitoring is missing, seek separate approval for the
smallest private fix. This check is required for transition. Broader S6b stays
deferred. Keep credentials, account data and private artifacts out of reports.

**Exit.** Record baseline counts, known gaps, owners, triggers, private checks
still due and a ranked shortlist by impact, recurrence and effort saved. The
routine must work without AM-2.

## AM-2A — optional offline feasibility

Use only the [frozen controls and stop rules](AM-2-EVALUATION.md) in one
time-boxed session. Public notice text and parser output only, no tools or
writes. Test safe attribution, abstention and reuse. Findings can inform
AM-1 priorities. Never wait for new traffic or infer savings from these cases.

**Completed 2026-12-13 (Series 1 `v2` `FAIL`, Series 2 `v3` `FAIL`; AM-2B remains strictly locked):**
see [Series 1 results](../evidence/am-2a-results.md) and [Series 2 comparative report](../evidence/am-2a-v3-results.md).
Any future path to AM-2B requires a new gate frozen in advance that passes.
Optional offline/report-only deterministic validation tooling (**AM-2P**, High-risk, no production writes) is tracked in [AM-2P-SHADOW-VALIDATOR.md](AM-2P-SHADOW-VALIDATOR.md).
Proceed to **AM-1** (HSR Lightward + turnover continuity check) and **AM-3B** without delaying for AM-2.

## AM-1 — target recurring gaps that justify parser work

Choose from AM-3A evidence and AM-2A findings if available.
Compare avoided corrections and deadline risk
with implementation, review and ongoing fixture costs. A reviewed-only
resolution is a valid exit, including when no parser change pays off.

1. **HSR Lightward** is the first candidate. Limit it to full notices. Pin the [4.6 cases](../../test/hsr-46-lightward.test.ts)
   and 4.7 notice 1457. Check numbered Others, scoped Gameplay and quoted or
   unquoted Lightward headings. Preserve the legacy excerpt path. Verify four
   and three windows respectively, without assuming a fixed count. Reject
   decoy sections, wrong versions, missing zones, duplicate, reversed or
   borrowed periods. A valid unrelated event must not hide a missing phase.
   Cover year rollover, server/global boundaries and regional expiry. Replay
   [the Nov 11 turnover](https://github.com/maxvfk/game-calendar/commit/3661dab314f2b8ff095faec2e1f2f7bff896a50c)
   separately. Parsing 4.7 cannot recover a vanished 4.6 row.
   Accepted design contract (2026-12-14; implementation follows it):
   [AM-1A-HSR-LIGHTWARD-DESIGN.md](AM-1A-HSR-LIGHTWARD-DESIGN.md).
2. **Genshin 21890/21982** comes next if warranted. Require agreement between heading
   and the five-star table pair, one channel and one valid local-clock range.
   Preserve Phase I and the published ID. Consider Battle Pass and Stygian
   separately only with repeated evidence and distinct cutoff tests.
3. **One-off prose and uncertain headings** generally need human review. #203
   already yields [one City Logistics row](../../test/nte-steamnews.test.ts)
   from dated patch notes. A yearless standalone adds no actionable gap.
   Consider a permitted alternative source only for repeated costly omissions.
4. **AM-1b turnover continuity (report-only, implemented in `src/ingest/turnover-continuity.ts`
   and `scripts/turnover-continuity-issue.ts`).** Runs on every accepted snapshot
   change in `refresh.yml` (preserving existing hard-reject guards), compares
   merged winners (`mergeEvents` + `data/reviewed`) before and after rotation,
   classifies `unexplained`, `replaced`, and diagnostic `covered` losses,
   records explicit `checked` / `skipped:<reason>` statuses, and maintains one
   manually-closed bot issue labelled `turnover-continuity` on `main`. Uses
   `latestBoundaryMs` for `day`-precision cutoffs (matching `clockFor`; late-day
   inclusive ends are an accepted residual risk); rule projections, Echoes
   gating, parser/reviewed edits, and adapter pre-parse filtering remain with
   the runbook agent checks.

**Exit.** For each selected family record the chosen response and residual
check. For parser changes use one family per PR, pinned positive and negative
fixtures and a fixed-clock adapter → merge → feed comparison. Preserve prior
correct winners, reviewed precedence, provenance, IDs and progress. Inspect
evidence, conflict and label queue changes. Apply the risk gates above.

## AM-3B — validate on real transitions

Use the draft routine on a real release turnover, a phase change and quiet
refreshes. Include the independent announcement check. Compare actual workload
and detection times with AM-3A. Replay rare failures safely where live examples
are unavailable. Remove noisy checks and record residual risks.

**Exit.** Show the results against the criteria below, including failures and
unknowns. Document what needs an operator, what an agent resolved and how
closure was verified. No need to wait for simultaneous releases of all games.

### Optional AM-2B during AM-3B

Only after AM-2A passes and separate capped GO, use the same release, phase
and quiet refreshes for [held-out comparison](AM-2-EVALUATION.md) against
the post-AM-1 parsers and timed checklist. Measure residual value separately.
Skipping, stopping or insufficient evidence never extends AM-3B. No automatic
adoption, production writes or recurring model job.

## AM-4 — independent readiness audit

After AM-3B, agree the reviewer and obtain explicit GO. Record the main SHA,
snapshot revision, deployed feed timestamp, clock and sample window. Keep
normal refresh running. Review the evidence and draft procedures read-only,
including coverage, publication, test reliability, personal-data isolation,
sync and recovery. Avoid a repeat seven-game audit without a specific defect.

**Exit.** Record evidence, severity, owner and proposed disposition for each
finding. Identify blockers and untested assumptions explicitly.

## AM-5 — close findings and transition

Resolve blockers in focused PRs with proportionate checks and re-review.
Agree the disposition of other findings. Finalize `docs/MAINTENANCE.md` from
the tested routine, including alert response, reviewed updates, source drift,
CI/Pages and label recovery, sync, private handoff and approval boundaries.

**Exit.** Verify the final procedures, update status and backlog, and obtain
operator GO against the evidence below. Only then declare routine maintenance.

## Readiness criteria

Use one short comparison of AM-3A and AM-3B. Record denominators and unknowns.
An uneventful week alone cannot establish readiness.

| Question | Evidence required for transition |
|---|---|
| Is work sustainable? | Per game/version count interventions, corrections, approvals, agent runs, operator minutes including triage, false and duplicate alerts, model and operating cost. Routine work fits the agreed budget without repeated manual searches. |
| Are deadlines useful? | For the independent sample count expected, present, missed, wrong and unknown deadlines, plus active rows lost at turnover. Measure evidence → detection → deployed correction and time left before earliest affected expiry. Explain late detections. No unexplained actionable loss, unsupported confident date or regression in provenance or saved progress. Show tested responses or explicit acceptance of residual gaps. |
| Can failures be detected and closed? | Show receipt, deduplication, escalation and recovery for a stale source, stopped refresh or blocked publication, and partial extraction despite a green run. Confirm live Pages timestamps and affected rows after recovery. Distinguish drills from real incidents. |
| Is recovery credible? | Privately confirm a recent encrypted v3 pair, key access, missed-run notification and recovery. Cite sanitized isolated restore evidence. Repeat the isolated drill if the contract or recovery path changed. Synthetic CI alone is insufficient. No production restore required. |
| Can another agent take over? | Using repository docs alone, have a fresh agent diagnose a past HSR loss and failed publication, propose a safe fix and explain verification, rollback and escalation. For sync faults preserve unsent local work and identify the v3 handoff and privileged stop point. |

## Deferred product work

Keep further RU localization, paired-notice glossary automation, daily RU
processing, artwork, Event Detail redesign, optional Timeline/Checklist UI
and broader S6b hardening deferred. Google OAuth publishing remains a gate
for open public sign-in. Resume deferred work only on explicit prioritization.
