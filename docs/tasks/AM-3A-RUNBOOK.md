# Minimum maintenance routine · historical pilot draft (superseded)

> **Superseded (AM-5, 2026-12-27):** Use **[`docs/MAINTENANCE.md`](../MAINTENANCE.md)** for all active maintenance operations, expected-family checks, incident replay, and Sync/Daily Passes/v3 backup handoff. This file is preserved as the historical AM-3A/AM-3B pilot draft.

Use the [baseline](../evidence/am-3a-baseline.md) for comparison. No standing
agent session or new job. These are proposed checks for the assigned agent,
pending operator agreement on time, coverage and who picks up triggers.

## When to look

| Trigger | Owner and action |
|---|---|
| Ordinary cycle | Actions refresh at 05:27 and 17:27 UTC nominally, validate, keep last good on failure, dispatch CI and publish to Pages. Daily English labels have their own run. Leave accepted RU fallback and prior decisions alone. No manual acknowledgment. |
| Release, phase, changed notice, conflict or freeze | Assigned agent checks at release and phase change and books one follow-up 48–72h before the last covered end, even without a banner. Combine overlapping checks. Bring forward on new evidence. |
| Between phases | Use permitted publisher notifications and fold a brief scan of uncovered official indexes into the next booked check. Resume at the cursor and revisit edits to open notices. |
| Red run, stale issue, silence or reported discrepancy | Operator triages GitHub notifications, Cronitor mail or reports on receipt and invokes the assigned agent for actionable exceptions. Escalate credible wrong dates, live losses, blocked publication, sync loss or missing backups immediately. |

**Invocation today.** Actions and alerts do not launch an agent. At an
authorized session the agent checks overdue entries first, then records
the next owner and UTC due time. Until scheduling is approved the operator
starts a session at a booked horizon or on an exception. No daily prompts.
Publisher notifications depend on available subscriptions. Short gifts,
silent edits and image-only news can slip through. Adjust frequency only
from observed lead, misses and cost in AM-3B.

**Optional after separate approval.** Prefer a single reschedulable Codex
task at the next due time to read the handoff, batch due checks and surface
exceptions. Confirm the runtime can access the tracker and resume unattended.
Otherwise use a calendar reminder to the operator. Neither is configured.
Direct alert-to-agent routing would need separate implementation.

## One pass on a trigger

1. **Locate the change.** Record UTC, previous/current main and snapshot SHA,
   last publisher notice and live [events](https://maxvfk.github.io/game-calendar/data/events.v1.json)
   `generatedAt`. Check open fixes first. Use allowed publisher indexes,
   schedules and corrections independently of the parser. Respect access terms.
   Revisit gifts, HSR Warps, ZZZ channels, CZN non-banners and Great Rift parent
   phases, Endfield banners, two internal Echoes ends and update-relative ends.
   Recheck open rows on maintenance dates or third-banner announcements.
2. **Check content even on green.** Compare changed notice sections and each
   actionable cutoff with adapter rows and merged winners. Use offline
   `bun run build:feed` first. It writes `tmp/editorial/event-evidence.v1.json`
   for `bun run coverage:report`. Check the sidecar exists before running
   the report. Match version, scope, source, clock, precision and every region.
   Check missing siblings, e.g. [1457](AM-2-EVALUATION.md), and early purchase
   vs reward ends. Compare [review](https://maxvfk.github.io/game-calendar/data/review.v1.json)
   kept and rejected values against the [baseline](../evidence/am-3a-baseline.md).
   Track the current gap even if the log warns only about an older phase.
3. **Check what left.** At turnover diff prior winning IDs against new winners
   even if totals grow. Automated report-only continuity checks run inside
   `refresh.yml` (`src/ingest/turnover-continuity.ts`) on every accepted
   snapshot change: `unexplained` and `replaced` merged-winner losses and
   baseline read/parse skips (`previous_unreadable`, `previous_unparseable`)
   appear in `::warning::` annotations, the job step summary and one
   bot-authored GitHub issue labelled `turnover-continuity` on `main` (while
   source-level drops still covered by a reviewed/sibling winner appear only as
   diagnostic `covered` rows in the step summary, and planned `url_changed`
   skips appear as explicit skip markers without paging the issue). The
   automated check uses `latestBoundaryMs` for `day`-precision rows (matching
   `clockFor`; late-day inclusive ends remain an accepted residual check) and
   does not cover rule projections, Echoes gating, parser/reviewed edits or
   rows dropped before parsing. Include future starts, unknown ends and any
   region still open. Check day-only rows against evidence, never turn midnight
   storage into a cutoff. Trace replacements, revisions, withdrawals and final
   regional expiry. For unexplained loss, validate the archive and latest
   corrections immediately. Preserve ID, progress and verified first-seen
   history. No blind carry or expired rescue. For a new freeze keep the sourced
   correction, check off-grid evidence and NTE BtR UTC+8 ID continuity. Require
   evidence before resuming. Link the `turnover-continuity` issue from the
   Maintenance handoff and close it manually only after verifying a correction,
   expiry in all regions, or sourced withdrawal (it is never auto-closed).
4. **Decide once.** Update one handoff line per game + family/ID
   + boundary. Compare region, field, both sources, values, evidence and urgency.
   Suppress identical repeats including CDN changes. Update or reopen on material
   change, approaching last chance or failed recovery. Batch low-risk unknowns
   with an owner and date. Agent proposes a focused [reviewed PR](../../data/reviewed/README.md)
   for verified facts under [project gates](../../AGENTS.md). Operator decides
   ambiguity, accepted risk, spend, sensitive actions and merge.

## Recover and close

- **Stale or silent.** Check [Actions](https://github.com/maxvfk/game-calendar/actions),
  per-source scheduled confirmations, last-good hash, explicit empty vs parser zero
  and live diagnostics. The [heartbeat](../INGESTION.md) can reuse the newest
  accepted confirmation within 30h. Another 30h of silence may pass before an
  alert. The >48h stale issue needs a completed refresh. Check for missing starts
  independently on triggers. For a retirement like #192 verify removal from
  the schedule and replacement coverage separately from fetch recovery.
  Manual batch age in the footer is a separate signal.
- **Dispatch or deploy failure.** Find the pushed commit and any pending,
  superseding or successful descendant CI first. For [Nov 25](../evidence/am-3a-baseline.md)
  the descendant already published. If still blocked, inspect logs, preserve
  guards, and with authorization retry the failed job or dispatch CI on current
  main once. For labels check the ledger and dispatched CI first to avoid paid
  repeats. Keep research cases out of the critical path. For a bad release
  propose a reviewed revert of the specific change after checking newer fixes.
- **Verify.** Match main ancestry, successful deploy and fresh uncached Pages
  JSON timestamps, affected unique IDs, regional ends, provenance, conflicts
  and visible card or label. Confirm recovered source and signal receipt separately.
  If mismatched, keep open and escalate. Close on live proof or documented
  disposition such as all regions expired. Record misses even after expiry.
- **Sync or backup.** Preserve local outbox and exports. Avoid clearing storage,
  signing out or overwriting unsent work. Keep diagnostics private. Follow the
  [v3 handoff and exclusions](../ACCOUNT-BACKUP.md#production-handoff--v3).
  Stop before credentials, decryption, writes or restore and involve the operator.

## Handoff

For the pilot use one GitHub issue titled **Maintenance handoff** in this
repo. At pilot GO the coordinator finds or opens it once, pins it and names
the assigned agent. No tracker created here. Keep the latest cursor and
next due in the body. Link existing incident issues without duplicating
them or editing the workflow-managed `liveness-stale-sources` /
`turnover-continuity` issues (close `turnover-continuity` manually once every
listed item is verified resolved, expired across all regions, or withdrawn).
Never put private data here.

For a quiet session append just `UTC · trigger · cursor/SHA · no change ·
active minutes · next due` in the same update. No daily entries or empty PRs.
For exceptions add affected game/version, evidence, impact, decision, owner
and closure proof. During AM-3B batch the [readiness measures](AUTONOMOUS-MAINTENANCE.md#readiness-criteria)
per transition, including quiet time and separate agent/operator effort.

**Proposed dates as of Dec 13 UTC, unbooked.** Assigned agent at next authorized check to
establish independent publisher cursors (current ones unknown), starting with
HSR/Genshin rollover and any newer notices. Check Endfield Scattering and NTE
BtR successors by Dec 14, CZN by Dec 21 and ZZZ Deadly Assault by Jan 10, 2027
(estimated through Jan 12 19:59 UTC). Earlier announcements take precedence.
Operator owns the [open private checks](../evidence/am-3a-baseline.md#private-v3-gate-remains-open)
before transition. No reminders have been scheduled.
