# Game Calendar — Routine Maintenance Manual

**Status:** Final candidate (AM-5, prepared 2026-12-27 at `main` `823d30b`; supersedes draft [AM-3A-RUNBOOK.md](tasks/AM-3A-RUNBOOK.md)).  
**Governing rules:** [AGENTS.md](../AGENTS.md) · [DEVELOPMENT-WORKFLOW.md](DEVELOPMENT-WORKFLOW.md) · [AUTONOMOUS-MAINTENANCE.md](tasks/AUTONOMOUS-MAINTENANCE.md) · [AM-3B evidence](evidence/am-3b-results.md).

Goal: keep `maxvfk/game-calendar` answering *"what ends first and what must I finish?"* accurately across all 7 games with minimal recurring effort. Routine refresh and Pages publication are automatic; agent and operator time go to transitions, uncovered families, exceptions, and verified corrections. **The routine must work without any AI model.**

---

## 1. Roles, Handoff & Escalation

- **Operational tracker:** Single pinned GitHub Issue **[#225 — Maintenance handoff](https://github.com/maxvfk/game-calendar/issues/225)**. Never put credentials, UUIDs, account data, screenshots with private UI, or private backup contents in `#225`, PRs, or logs.
- **Assigned maintenance agent:** Runs checks on booked triggers or alerts, verifies official primary sources independently of parsers, prepares focused PRs with tests and exact-head CI, updates `#225`, and verifies live Pages after approved merges.
- **Operator:** Triages GitHub/Cronitor notifications, invokes the assigned agent on due checks or exceptions, resolves ambiguity/scope/product exclusions, owns all privileged Sync/DB/backup actions, and grants explicit merge and spend GO.
- **Invocation model:** Normal twice-daily refreshes require no agent session. No standing unattended agent cron is enabled unless separately authorized.
- **Escalate to operator immediately for:**
  - credible wrong dates or active winner disappearances;
  - blocked publication or persistent red runs;
  - Account Sync, Daily Passes, or backup/recovery faults;
  - ambiguous source evidence, scope/exclusion choices, paid runs beyond standing caps, or PR merge approval.
- **Routine time/cost budget:** `[PENDING OPERATOR CONFIRMATION — proposed from AM-3B observed workload: ≤ 60 min/week active agent time, ≤ 15 min/week operator time, ≤ $0.10/week optional AM-2P advisory spend; separate from daily Timeline labels]`.

---

## 2. When to Look & Mandatory Expected-Family Registry

| Trigger | Owner & action |
|---|---|
| **Ordinary cycle** (`05:27` & `17:27` UTC nominal) | `.github/workflows/refresh.yml` fetches, validates, keeps last-known-good (LKG) on failure, commits changed snapshots, and dispatches `.github/workflows/ci.yml` → Pages. `.github/workflows/timeline-labels.yml` runs daily for EN labels. No manual acknowledgment. |
| **Booked release, phase, or 48–72h pre-expiry check** | Assigned agent inspects **overdue rows first**, then due transitions, updates cursors, and books the next UTC due time in `#225` even if no banner appears in the feed. Combine overlapping checks. |
| **Between phases** | Fold a brief scan of uncovered official publisher indexes (CZN STOVE, Endfield news, ZZZ channels, HSR Warps) into the next booked check, resuming from the recorded cursor. |
| **Red run, `Stale sources`, `turnover-continuity`, Cronitor mail, or player report** | Operator alerts/invokes the assigned agent for actionable exceptions. Never delay urgent fixes for broader refactoring. |

### Mandatory Expected-Family Registry (prevents silent green-parser gaps)

Healthy automatic parsers **do not** prove calendar completeness (e.g., incident [#235](https://github.com/maxvfk/game-calendar/issues/235): `czn-prydwen-banners` stayed 100% green on 8 banners while *Dimensional Twilight* and all Season 6 non-banner events were absent).

Every manual or partially covered event family MUST keep an active tracking row in `#225` with these exact fields:

```text
game / family | publisher cursor / source URL | last checked UTC | covered through / unknown | next check UTC | owner | status | evidence / closure
```

**Minimum mandatory rows to maintain in `#225`:**

1. **CZN — non-banners & endgame (`Dimensional Twilight`, `Full-Scale Offensive`, `Special Tactical Training`, Season main content, `Great Rift`):** `czn-prydwen-banners` extracts banners only and CZN has no notice inventory for AM-2P. Check `czn.gg/news/updates/` as an index pointer and verify dates/UTC times directly on primary `page.onstove.com/chaoszeronightmare/en/view/<id>` notices on every 3-week patch day **and** 48–72h before the earliest active endgame cutoff. Do not synthesize Great Rift weekly resets without an active sourced phase; do not extrapolate across cadence changes.
2. **ZZZ — `Deadly Assault` & non-Steam channels:** Check in-game/official notices (`zenless.hoyoverse.com`) before the last estimated/unknown phase end; preserve `#211`'s projection freeze until sourced evidence confirms a stable grid.
3. **Endfield — `Echoes of War` cycles & open-ended banners:** `endfield-wikigg-echoes` is retired (`scheduled: false`); check official Gryphline update notes (`endfield.gryphline.com`) before the last covered cycle or version maintenance.
4. **HSR — Warps & Battle Pass purchase cutoffs:** `hsr-kqm-hsrnews` parses Lightward & events from full Update Details (AM-1a), but Warps and early Nameless Honor purchase cutoffs require independent notice verification.
5. **Genshin — non-parser notices (`Stygian Onslaught`, Battle Pass purchase cutoffs, weapon pairs, web events):** Check KQM/HoYoLAB notices for distinct early sub-deadlines (e.g. `Disturbance Outbreak`).

**Overdue rule:** At the start of every maintenance session, check overdue registry rows (`now > next check UTC`) **first**. An overdue row is a visible exception even when every scheduled source is green and no card appears in the feed. Never defer a due row as "optional" without an explicit operator disposition and a recorded new `next check UTC`.

---

## 3. One Maintenance Pass & Reviewed Updates

1. **Locate & anchor the state:** Record current UTC clock, `main` SHA, latest snapshot commit SHA, and fresh uncached `https://maxvfk.github.io/game-calendar/data/events.v1.json` + `review.v1.json` `generatedAt`. Check open PRs, `#225` overdue rows, and linked incident issues first.
2. **Check content even on green:**
   - Run offline `bun run build:feed` (writes `tmp/editorial/event-evidence.v1.json`).
   - Confirm `tmp/editorial/event-evidence.v1.json` exists, then run `bun run coverage:report`.
   - Compare changed notice sections, sibling deadlines, early purchase vs claim cutoffs, and `review.v1.json` kept vs rejected conflict values against the baseline (note: the long-standing 24h `Circle Bounty` conflict is `nte:circle-bounty:2026-08-19`, **Version 1.3**, `data/reviewed/nte.json:123–125`).
3. **Check what left at rotation:**
   - Inspect any open `turnover-continuity` issue and `refresh.yml` step summary/annotations (see Section 5).
   - Verify replacements, revisions, withdrawals, and final regional expiries across Asia, Europe, and America. Never blindly carry old rows or backfill already-expired events.
4. **Author focused reviewed PRs (`data/reviewed/<game>.json`):**
   - Follow [AGENTS.md](../AGENTS.md) and [data/reviewed/README.md](../data/reviewed/README.md): never guess missing years, times, or ends (`endsAt: null` / `endPrecision: "unknown"` for genuinely unknown ends; `day` precision for unconfirmed maintenance boundaries); keep `official`, `estimated`, `datamined`, and `leak` strictly distinct (`leak` excluded by default).
   - Always supply primary `sourceUrl`, `firstSeenAt`, and per-row `reviewedAt` (`src/ingest/reviewed.ts:127–128` uses per-row timestamps; top-level batch `reviewedAt` in the footer is a separate historical signal).
   - **ID & progress stability (strict invariant):** Event IDs are `localStorage` completion/note keys. Never delete or rename active/published IDs without an explicit migration plan or operator sign-off (`[PENDING OPERATOR CONFIRMATION — F02: confirm no migration needed for speculative future ZZZ IDs dec-16/dec-30 replaced in PR #227, or authorize client key-compat PR]`).
   - Add pinned offline tests (never read rolling `snapshots/*` inside blocking `test(...)`; use `liveSnapshotTest` for rolling checks; upper-bound date window filters so future officially announced seasons do not break historical assertions).
5. **Required verification before merge:**
   ```bash
   bun install --frozen-lockfile
   bun run typecheck
   bun test
   bun run build
   bun run test:live
   ```
   Verify exact-head Linux CI on the PR (Windows `bun test` has known symlink/CRLF limitations; Linux CI is authoritative). For high-risk parser, workflow, or schema PRs, follow [DEVELOPMENT-WORKFLOW.md](DEVELOPMENT-WORKFLOW.md) (independent review + focused re-review of fixes). **CI is not merge approval** — wait for explicit operator GO.
6. **Post-merge live verification:** Match `main` ancestry, green `Deploy to Pages` job, and fresh uncached `events.v1.json` + `review.v1.json` (`generatedAt`, unique IDs, regional ends, provenance, conflicts). Close linked incident issues only after live proof or documented disposition (e.g., expired in all regions). Update `#225`.

---

## 4. Refresh, LKG, Source Health & Monitoring Limits

- **LKG & guards:** `scripts/refresh-sources.ts` rejects parser zeros and schema/parse errors without overwriting the last-known-good snapshot. Steep-drop rejection (`scripts/refresh-sources.ts:824–853`) runs two distinct rules: for ordinary sources, a drop below 50% (`DROP_WARNING_RATIO = 0.5`) triggers a live-identity check and rejects only when `live.length >= 3` and more than half (`missing > live.length * 0.5`) of still-live identities disappeared; for `zzz-zenlessgg-banners`, every fetch checks still-live regional banners and rejects if **any** (`missing > 0`) disappeared. Explicitly empty pages (`statesNoEvents: true`) are distinguished from failures.
- **`BROKEN_AFTER_FAILURES = 3` & `newlyBroken`:** A source turns `broken` on its 3rd consecutive failure (~24–36h). `.github/workflows/refresh.yml` turns red on `newlyBroken > 0` transitions *after* committing healthy snapshots and dispatching `ci.yml`; ongoing outages remain annotated while subsequent runs may stay green. Always check per-source `lastConfirmedAt`.
- **Stale-source issue (`liveness-stale-sources`):** `scripts/stale-source-issue.ts` opens/updates one bot issue on `main` when any scheduled source has gone >48h without a confirmed fetch, and auto-closes only on a confirmed fetch within 48h (or retirement removal from the schedule, e.g. `#192`). **Limit:** requires a completed `refresh.yml` run (`attempted != ''`).
- **Cronitor heartbeat (`DEADMAN_PING_URL`):** Expects a ping every 12h with an 18h grace (~30h). Fired by `Deploy to Pages` in `.github/workflows/ci.yml` when `scripts/publication-liveness.ts` finds at least one scheduled confirmation within 30h (manual `reviewed-*` rows do not count).
  - **Accepted residual limits:** (1) One healthy scheduled source keeps Cronitor green even if the other eight fail (single-source blind spot); (2) a green `Dead-man ping` step with `continue-on-error: true` / missing secret does not prove receipt — check `Heartbeat sent.` in step logs and Cronitor externally; (3) combined 30h freshness window + 30h silence can delay a full-outage alert up to ~60h.

---

## 5. Turnover Continuity (AM-1b) & Diagnostic Failure Replay

- **Mechanism:** `src/ingest/turnover-continuity.ts`, `src/ingest/turnover-issue.ts`, `scripts/refresh-sources.ts`, and `scripts/turnover-continuity-issue.ts` run on every accepted snapshot change in `refresh.yml` (report-only; never rejects rotations or weakens LKG).
- **Classifications:**
  - Actionable (paged to the `turnover-continuity` issue on `main`): merged-winner `unexplained` losses, `replaced` identity changes, and baseline read/parse skips (`previous_unreadable`, `previous_unparseable`).
  - Non-paging diagnostics (step summary only): `covered` source losses (ID survived via reviewed/sibling winner), `first_capture`, and planned `url_changed`.
- **Manual closure:** The `turnover-continuity` issue is **never auto-closed**. Link it from `#225` and close manually only after verifying a live correction, full-region expiry, or sourced withdrawal.
- **Accepted limits:** `day`-precision rows use `latestBoundaryMs` (matching `clockFor`; late-day inclusive ends stay a residual runbook check); does not cover rule projections, retired Echoes, parser/reviewed edits, or events never extracted by any adapter.
- **Diagnostic failure & replay (hardened in PR #237 / F05):**
  - If `persistTurnoverReport()` fails (`turnoverReportFailed=true`), or `scripts/turnover-continuity-issue.ts` sees a missing/invalid report (strictly validated by `TurnoverRunReportSchema`) or a GitHub Issues API outage, `Turnover continuity issue` exits `1`, `.github/workflows/refresh.yml` attempts to upload artifact `turnover-continuity-undelivered-<run_id>` (14-day retention, `if-no-files-found: ignore`), and `Report source health` fails visibly *after* commit/dispatch.
  - **Recovery when artifact exists (e.g. GitHub Issues API outage):** Download `turnover-continuity-undelivered-<run_id>` and inspect it first with `--dry-run`:
    ```bash
    bun scripts/turnover-continuity-issue.ts <path-to-report.json> --dry-run
    ```
    **Deduplication boundary:** `scripts/turnover-continuity-issue.ts` only matches issues and comments authored by `github-actions[bot]` (checking `<!-- turnover-continuity-comment-keys: ... -->` on bot comments to avoid duplicate bot notifications after a partial `comment → edit` failure). Running the script locally with a personal `gh` token creates human-authored issues/comments that a later bot run will not treat as bot-owned — therefore inspect existing open `turnover-continuity` issues manually before posting via personal `gh`, or record the finding directly in `#225` / an existing issue instead of re-posting blindly.
  - **Recovery when artifact is absent (e.g. `persistTurnoverReport` failed before write):** Inspect `GITHUB_STEP_SUMMARY` and workflow annotations from the failed run, and compare `git show <prev>:<snapshot>` against `<curr>:<snapshot>` for changed sources. Always inspect advisory workflow steps after any incident.

---

## 6. CI, Pages, Timeline Labels & Rollback

### Ordered checks before retrying a failed dispatch or deploy
1. **Locate pushed commit & descendant CI:** Find the pushed `main` SHA and check [Actions](https://github.com/maxvfk/game-calendar/actions) for any pending, superseding, or already-successful descendant CI run (e.g., Nov 25 dispatch 502 `45648842038` was superseded by descendant `3862c7f` / `45692466743` without needing a manual retry).
2. **Inspect the failed step logs:** Distinguish transient runner/platform errors (e.g., Dec 11 `apt-get update` HTTP 403 installing `age` in `48886146629`, or Pages artifact indexing lag already retried once in `ci.yml:267–277`) from genuine guard failures (`brokenSources`, PG17 tests, schema/feed sanity). **Never weaken or bypass guards.**
3. **For Timeline labels — check ledger FIRST:** Before retrying `.github/workflows/timeline-labels.yml`, inspect **`data/presentation/timeline-labels.v1.json`** (and RU ledger `data/presentation/timeline-labels.ru.v1.json`) plus any already-dispatched CI runs so you do not trigger duplicate paid DeepSeek label calls. Keep `needsResearch` rows out of the critical path.
4. **Authorized single retry:** Only if publication is still blocked with no superseding run, dispatch CI on `main` once with operator authorization (`gh workflow run ci.yml --ref main`).
5. **Verify recovery:** Confirm `main` ancestry, green `Deploy to Pages`, `Heartbeat sent.`, and fresh uncached `events.v1.json` + `review.v1.json` timestamps, affected IDs, regional ends, and conflicts separately from source fetch recovery.

### Rollback of a bad release
- Check whether newer commits landed on top of the bad change.
- Propose a focused reviewed `git revert <bad-sha>` PR (never force-push `main`), verify all 4 Bun checks + CI, obtain operator merge GO, and confirm reverted state on live Pages.

---

## 7. Account Sync, Daily Passes & Private v3 Backup

### Incident handling — preserve TWO distinct local stores
When a user reports an Account Sync or Daily Passes fault, **preserve unsent local work first**:
1. **Standard Account Sync outbox:** `gacha-tracker:v2:profile:<id>:outbox` (progress, daily marks, ignored, preferences, custom games/events — see [DATA-MODEL.md](DATA-MODEL.md)).
2. **Separate Daily Passes local journal:** `...:passes:` prefix storing immutable per-fact keys (`op:<opId>`, `ack:<opId>`, `hold:<hash>`, `intent:<hash>` — pending ops, persistent collision/corruption holds, and verbatim `passes.recovery` export entries, stored *outside* the generic outbox so compaction cannot merge concurrent extensions — see [DAILY-PASSES.md](tasks/DAILY-PASSES.md#pass-1b-implementation-notes-2026-11-17)).

**Strictly forbidden actions before operator guidance:**
- Do **NOT** clear browser storage / `localStorage`.
- Do **NOT** sign out or close unsaved sessions carrying unsent edits without saving a full export first.
- Do **NOT** overwrite unsent local work (remember: pending local edits will also overwrite an older cloud restore on reconnect).
- Do **NOT** post user diagnostics, Auth UUIDs, emails, or account payloads in public issues, PRs, or `#225`.

### Private v3 backup handoff & privileged stop point
- **Authorized public v3 revision:** `8adad6d` (`8adad6d9d6a2fddc61ecec16f2f2881c1f8bb408`, PR #171, PASS-1A rolled out 2026-11-16; contract `supabase/backup-contract.passes-v3.json`, schema hash `9d7fdfd1…`).
- **v3 tools:** `scripts/czn-cutover/production.ts` (validate/backup/restore) and `scripts/czn-cutover/local-drill.ts` (isolated PG17 drill). See [ACCOUNT-BACKUP.md](ACCOUNT-BACKUP.md#production-handoff--v3).
  - Read-only operator validation of a downloaded encrypted v3 pair:
    ```bash
    bun scripts/czn-cutover/production.ts validate --project-ref vzzudezdigjwbwfejlsg --snapshot <pair.snapshot.age> --identity <AGE-IDENTITY-PATH>
    ```
  - **Path caveat (`F13`):** `production.ts` invokes `git -C <URL pathname>`; run it only from a checkout path without spaces or `%`.
  - **Immutable SQL header:** Never edit `supabase/daily-passes/20261112120000_daily_pass_ops.sql` (including line 1 `"Not installed in production"`), because the v3 contract hashes exact file bytes.
- **Forbidden rollback pin:** **NEVER revert `CZN_BACKUP_GO_REVISION` to v2 pin `b5d46b5`** on a v3 database — it fails closed (`Uncovered child table`).
- **Emergency operator-only write stop (preserves backups & recovery):**
  ```sql
  revoke execute on function public.daily_pass_apply(uuid, jsonb) from authenticated;
  ```
- **Exclusions (never in backups):** Supabase Auth (`auth.users`, OAuth tokens, emails, providers, sessions), unsent local outboxes and Daily Passes journals, browser caches, project settings, and private `age` keys.
- **PRIVILEGED STOP POINT:** The maintenance agent **MUST STOP and hand off to the operator** before touching any credentials (`BACKUP_DATABASE_URL`, `RESTORE_DATABASE_URL`, `postgres` admin password), decryption (`age-identity.txt` / `AGE-SECRET-KEY-...`), database writes/DDL, `--write` restore, or private repository secrets/workflows.
- **Accepted household backup policy (`F06` / `F15`):** Private repository `maxvfk/game-calendar-backups` runs daily scheduled v3 encrypted backups (operator-reported 2026-12-27: 9 consecutive green runs `#90–#98`, Dec 19–27, ~1 min each, and private `age` key confirmed on hand; Nov 16 isolated PG17 restore drill remains valid because v3 SQL/contracts/recovery scripts are unchanged). Operator explicitly accepted the absence of a separate external dead-man heartbeat on private backups (2026-12-27).  
  `[PENDING OPERATOR CONFIRMATION — F06: per AUTONOMOUS-MAINTENANCE.md readiness criteria, privately confirm a recent encrypted v3 pair validation (or explicitly record a household exception), target RPO (e.g., 3–7 days), and periodic manual freshness check cadence]`.

---

## 8. AI Models & Spend Boundaries

- **Routine independence:** The maintenance workflow above runs completely without AI models.
- **AM-2P shadow validator (`bun run am2p:shadow`):** Manual, **report-only**, defaults to `--dry-run`. Standing operator GO for live shadow runs under `--max-spend-usd 1.20 --max-cumulative-usd 2.00` on new/changed notices only (`--init-baseline` unpaid). Every model finding (`passed_deterministic_checks` / `needs_agent_verification`) is **unverified** and must be confirmed against primary official sources before any `data/reviewed/` edit. Blind to CZN and Endfield (no notice inventory). Durable pre-call budget ledger (`tmp/am2p/ledger.jsonl`) reserves full `2× worstCaseUsd` when retry is permitted (PR #237 / F09).
- **AM-2B remains strictly locked:** Both AM-2A feasibility series failed (`FAIL`); no autonomous model publication, production parser replacement, or recurring paid AM-2 job is authorized without a new pre-frozen passing gate and separate operator GO.
- **Timeline labels (`.github/workflows/timeline-labels.yml`):** Separate pre-existing DeepSeek integration strictly for UI presentation labels (`data/presentation/timeline-labels.v1.json`); never writes factual event dates or IDs.

---

## 9. Metrics to Record in `#225`

- **Quiet session:** append one line `UTC · trigger · cursor/SHA · no change · active min (agent/operator) · next due`.
- **Exception / PR session:** record game/version, primary evidence URL, `evidence → detection → merge → Pages → earliest expiry` timing, PR SHA, live Pages `generatedAt`, active minutes (agent & operator separately), model/API spend (distinguishing actual usage vs conservative fallback), false/duplicate alerts, and closure proof.
