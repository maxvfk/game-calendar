# Minimum maintenance routine · draft

Use the [baseline](../evidence/am-3a-baseline.md) for comparison. No standing
agent session or new job. These are proposed checks for the assigned agent,
pending operator agreement on time, coverage and who picks up triggers.

## When to look

| Trigger | Owner and action |
|---|---|
| Ordinary cycle | Actions refresh at 05:27 and 17:27 UTC nominally, validate, keep last good on failure, dispatch CI and publish to Pages. Daily English labels have their own run. Leave accepted RU fallback and prior decisions alone. No manual acknowledgment. |
| Release, phase, new or edited schedule, changed conflict or freeze | Agent checks the delta below the same day. Book the next check from the publisher schedule even when no card exists. Recheck before the last covered end, provisionally 48h ahead and at first new evidence. If already closer, check now. |
| Between phases | Use permitted publisher notifications first. For uncovered channels try one brief batched official index scan per 24h, from the last checked notice and revisiting edits to open notices. Stop at known unchanged material. Record quiet time too. |
| Red run, stale issue, silence alert, reported discrepancy or unsent changes | Agent triages on receipt. Escalate immediately for credible wrong dates, live losses, blocked publication, imminent expiry, data loss or missing backups. |

The proposed scan interval is shorter than the [longest observed gap](../evidence/am-3a-baseline.md)
between refresh starts (30h 42m).
It can miss shorter gifts, edits under old IDs and image-only or in-game news.
Measure shortest observed lead and cost before changing frequency. If checks
exceed budget, agree residual gaps or narrower notifications with the operator.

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
   `bun run build:feed` and existing evidence or `bun run coverage:report` as
   needed. Match version, scope, source, clock, precision and every region.
   Check missing siblings, e.g. [1457](AM-2-EVALUATION.md), and early purchase
   vs reward ends. Compare [review](https://maxvfk.github.io/game-calendar/data/review.v1.json)
   kept and rejected values against the [baseline](../evidence/am-3a-baseline.md).
   Track the current gap even if the log warns only about an older phase.
3. **Check what left.** At turnover diff prior winning IDs against new winners
   even if totals grow. Include future starts, unknown ends and any region still
   open. Check day-only rows against evidence, never turn midnight storage into
   a cutoff. Trace replacements, revisions, withdrawals and final regional expiry.
   For unexplained loss, validate the archive and latest corrections immediately.
   Preserve ID, progress and verified first-seen history. No blind carry or
   expired rescue. For a new freeze keep the sourced correction, check off-grid
   evidence and NTE BtR UTC+8 ID continuity. Require evidence before resuming.
4. **Decide once.** Update one existing issue or handoff line per game + family/ID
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
  independently on triggers. Manual batch age in the footer is a separate signal.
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

**One line per check in the existing handoff**, including zero-action checks.
Record game/version, UTC, last notice and SHA, expected/present/missed/wrong/
unknown/lost, evidence → detection → publication and margin, exception/run link,
alerts received/false/repeated, actions/approvals, sessions, agent and operator
active minutes, spend, outcome, next owner and time. Mark unknowns explicitly.
No empty PRs.

**Initial handoff, Dec 13 UTC.** Assigned agent at next authorized check to
establish independent publisher cursors (current ones unknown), starting with
HSR/Genshin rollover and any newer notices. Check Endfield Scattering and NTE
BtR successors by Dec 14, CZN by Dec 21 and ZZZ Deadly Assault by Jan 10, 2027
(estimated through Jan 12 19:59 UTC). Earlier announcements take precedence.
Operator owns the [open private checks](../evidence/am-3a-baseline.md#private-v3-gate-remains-open)
before transition. No reminders have been scheduled.
