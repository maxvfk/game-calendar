# AUTONOMOUS-MAINTENANCE — transition to routine operation

**Status:** operator-approved direction, 2026-12-12. This is the current
priority and sequencing authority for the remaining active development,
superseding the order (not the technical findings) in the
[Practical Parser & Auto-Labels Plan](PRACTICAL-PARSER-LABELS-PLAN.md).
Each milestone requires its own implementation GO; no automatic start or merge.

## Goal

Move the seven-game calendar from feature development to predominantly
autonomous maintenance. Ordinary releases and phases should require little
manual data entry. Exceptions should be detected proactively, with evidence
and a bounded remediation path. Do not equate autonomous maintenance with
fully autonomous publication of AI-generated event facts.

## Baseline (2026-12-12)

- Daily Passes accepted in daily use; Account Sync and backups operational
  in their current scope. Do not reopen these milestones.
- Daily English Timeline labels and five-parser context enrichment:
  [#185](https://github.com/maxvfk/game-calendar/pull/185), [#186](https://github.com/maxvfk/game-calendar/pull/186). Equipment/partner naming policy [#204](https://github.com/maxvfk/game-calendar/pull/204)
  is prospective; no deliberate requeue of existing decisions.
- Public liveness monitoring, stale-source issue and pinned regressions:
  [#190](https://github.com/maxvfk/game-calendar/pull/190), [#191](https://github.com/maxvfk/game-calendar/pull/191). Endfield Echoes wiki source retired Nov 25.
- Russian-label pilot accepted Nov 26 ([#198](https://github.com/maxvfk/game-calendar/pull/198), [#200](https://github.com/maxvfk/game-calendar/pull/200)).
  ZZZ 3.4 data and manually paired glossary additions shipped in [#206](https://github.com/maxvfk/game-calendar/pull/206).
  Automated glossary extraction, more games and daily RU labels are deferred.
- NTE 1.5 parser recovery [#203](https://github.com/maxvfk/game-calendar/pull/203), BtR projection and sourced
  confirmation [#207](https://github.com/maxvfk/game-calendar/pull/207), [#208](https://github.com/maxvfk/game-calendar/pull/208), live drift checks [#210](https://github.com/maxvfk/game-calendar/pull/210),
  ZZZ Deadly Assault persistent freeze [#211](https://github.com/maxvfk/game-calendar/pull/211), Show finished
  preference in filters [#212](https://github.com/maxvfk/game-calendar/pull/212), apt-mirror CI recovery [#213](https://github.com/maxvfk/game-calendar/pull/213).
- Prior C0/C1a.0/C1a.1 remain useful offline diagnostics. Keep
  C1b.1, CTX, C1b.2, C2, C5.3 and Timeline Registry v2 cutover frozen.

## Remaining milestones (in order)

### AM-1 — recurring parser templates (NEXT)

Review the current code and recent captures before implementation; do not
assume the November list is still entirely open. Scope to demonstrably
repeating families from the practical plan: Genshin Phase II Epitome
Invocation, Battle Pass, Stygian Onslaught / Disturbance Outbreak, and
remaining NTE limited-event heading formats not already handled by #203.
Split into small PRs by parser or independent family where appropriate.

Because this changes source parsing and potentially deadlines, follow the
high-risk design/review gates in [DEVELOPMENT-WORKFLOW.md](../DEVELOPMENT-WORKFLOW.md).
Use pinned representative old/new format fixtures, positive and negative
cases, stable IDs, exact/day/unknown semantics, provenance and feed diff.
Never infer missing dates, broaden parsing to unrelated one-off prose,
or change existing correct boundaries. Existing label decisions are not
deliberately requeued by this program.

Exit: verified repeating gaps are covered by structural matchers, existing
correct rows are preserved, and all mandatory checks and exact-head CI pass.
Document residual gaps rather than promise completeness.

### AM-2 — C5.1-lite read-only feasibility probe

Evaluate DeepSeek on representative newly published or changed notices and
their parser output, including known missed events, partial extraction,
ordinary successful extraction and irrelevant notices. Use independently
reviewed ground truth. Report useful detections, missed cases, false positives,
unsupported claims/date attribution, cost and operator triage effort; distinguish
notices absent from tracked sources. Do not use the historical 3–5 misses/week
estimate as a measured rate. No autonomous event writes, paid runs without
separate GO, or new production pipeline in the probe.

Exit: evidence-backed recommendation to adopt a bounded review digest,
change the approach, or stop if it does not reduce maintenance burden.

### AM-3 — regular maintenance workflow

Use AM-2 results to define the smallest useful routine for version/phase
checks, especially ZZZ, CZN and Endfield. Cover gaps outside article feeds,
official schedules, endgame cycles and update-relative deadlines. Agents
should prepare a focused, evidence-backed PR only when a real correction
is needed. No routine empty PRs, noisy duplicate alerts, or autonomous
unverified event commits. Define triggers, deduplication, escalation,
ownership and cost before enabling any new scheduled/paid workflow.

Verify public refresh/CI/Pages alerts and the existing per-source signal.
Private backup success monitoring is a separate parallel infrastructure
item; verify it or implement it separately with explicit approval before
declaring readiness. Confirm backup/recovery evidence without exposing
credentials or personal data.

Exit: repeatable, documented maintenance flow tested on actual update(s);
known limitations and the operator's required decisions are explicit.
The review cadence and acceptable workload should follow observed results,
not an invented SLA.

### AM-4 — independent readiness audit

Freeze a concrete current-main baseline after AM-1–3. Independently review
data correctness and coverage, refresh/publication reliability, failure
recovery, personal-data isolation, sync/backup, test reliability and
maintenance operability. Prefer Astra 6.3 if available at execution time;
choose the reviewer explicitly. Read-only review first, evidence and
severity for each finding. Do not repeat completed source research without
a concrete reason. Do not confuse an audit pass with proof of perfect
coverage.

### AM-5 — close findings, maintenance runbook, transition

Resolve confirmed release-blocking findings and agree disposition of the
rest. Write final `docs/MAINTENANCE.md`: normal operations, alert response,
source-format drift, reviewed-data updates, CI/Pages recovery, label
recovery, backup/recovery, safe PR/review process and explicit escalation
conditions. Validate the procedures and record a final operator GO.
Only then declare transition to maintenance.

## Readiness criteria

- Ordinary new versions/phases are handled primarily automatically or by
  a bounded agent-assisted routine; residual manual work is measured.
- Potential gaps are surfaced proactively with useful evidence, not merely
  discovered during gameplay. No unsupported completeness claim.
- Wrong confident deadlines remain worse than missing dates; preserve
  IDs, source attribution and provenance under AGENTS.md.
- Publication, stale-source and backup failures have verified detection
  and a clear response; actual recovery procedures are documented.
- A new agent can diagnose and fix a typical problem using repository
  documentation without reconstructing chat history.
- Operator attention is primarily needed for ambiguous data, unusual
  failures, product decisions and approval of nontrivial changes.

## Deferred product work

Automated EN/RU glossary/titleRu extraction, expansion to other games
and daily RU label processing; artwork; Event Detail redesign; additional
Timeline/Checklist features; optional S6b hardening beyond required
maintenance checks. Keep the existing RU pilot and all accepted features
working. Google OAuth public-registration gate remains tied to actual
public launch, not household maintenance. Resume deferred product work
only on explicit prioritization.
