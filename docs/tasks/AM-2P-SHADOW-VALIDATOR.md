# AM-2P — Report-Only Shadow Validator & Harness

- **Status:** In review (PR #222). **AM-2B remains locked.** Nothing in AM-2P authorizes production integration or autonomous publication.
- **Risk class:** **High** under [DEVELOPMENT-WORKFLOW.md](../DEVELOPMENT-WORKFLOW.md) (date extraction, timezone/server-day semantics, event-ID derivation, untrusted evidence handling).
- **Design review record (P1):** Per operator decision (2026-12-13), the independent High-risk review on PR #222 (`#issuecomment-7678361426`) is accepted as the design review for AM-2P, and its §5 invariants are pinned below.

## Scope & Non-Goals

- Manual, **report-only** shadow helper (`bun run am2p:shadow`, default `--dry-run`).
- Zero imports from `src/client/`, `src/ingest/` feed builders, or CI workflows; zero secrets or workflow modifications.
- Output allowlist: inside the repository, writes are permitted **only** under `tmp/am2p/` (gitignored), with symlink/non-regular file checks via `lstat`.
- Does **not** detect turnover disappearances (covered by AM-1b) and does **not** claim C1a.1 (`spans > 0`) is a discrepancy detector; C1a.1 is used strictly as a date-bearing notice pre-filter.

## Frozen Decisions (M8 & Output Semantics)

- **Domain Context (`am-2p-domain-v2`):**
  - Fixed UTC+8 markers: Genshin `<t class="t_gl">`, HSR `(global)`, ZZZ/WuWa `(UTC+8)`, NTE explicit `(UTC+8)`.
  - Multi-region server-local markers: Genshin `<t class="t_lc">`/server time, HSR `(server)`, ZZZ/WuWa `(server time)`, Endfield server time.
  - NTE bare `(server time)` has no verified UTC offset mapping and is capped at `day` precision.
  - Maintenance windows are **excluded** (aligned with AM-2A v3).
- **Output ceiling & budget:** Every live request sends explicit `max_tokens: 65536` matching the sequential worst-case reservation. Missing/partial `usage` and every failed attempt are billed at the full reservation. `4xx` responses are never retried; requests carry an `AbortSignal.timeout`.
- **Disposition meanings (never `"accepted"`):**
  - `passed_deterministic_checks`: `create_candidate` draft materialized through `ReviewedBatch` / `GachaEvent`; **unverified** — must be checked against the official notice by the maintenance agent before any `data/reviewed/` edit.
  - `needs_agent_verification`: `patch_existing` proposal passing the field whitelist, quote checks, date checks, and patched `GachaEvent` schema check.
  - `flag_only`: downgraded for manual inspection (`reviewed` targets, sensitive patch fields, suspected purchase-cutoff swaps, explicit flags).
  - `rejected`: failed a deterministic safety, schema, or deduplication gate.
  - `unresolved`: incomplete/malformed envelope, non-date expression, missing production-derived update anchor, or conflicting timezone markers.

## Invariants & Residual Limits

### Enforced Deterministically in Code
- Envelope completeness (`finish_reason === "stop"`), valid JSON, strict Zod contract (`status: "ok"` and `"abstain"` require empty `findings`).
- Clock isolation: `referenceClockUtc` / `nowUtc` never enter model packets or prompts.
- Verbatim `raw` and quotes bound to a single event block (`quotes.timing` follows `quotes.title` without an intervening heading; `event.title` resembles `quotes.title`).
- Single boundary per `raw` (rejects ranges and borrowed clocks; update-relative boundaries never accept clock times).
- Dated-context publication-year rule (title + body prose, ignoring non-date numbers and URLs), including `implicit_year_rollover` and window bounds on every `additionalDeadline`.
- Timezone & precision derived strictly from the source marker attached to that occurrence (never selected by model `timeBasis`).
- Production-derived day-precision update anchors keyed by `${game}:${version}` (`deriveUpdateAnchors`).
- Reversed and all-region expired window rejection; `reviewed` precedence; existing-winner and in-run deduplication.
- Patch field whitelist, 500-char summary cap, `GachaEvent` re-validation on patched target.
- Sequential budget cap, per-call ledger, relevant-winner cache fingerprinting, and repeat suppression.

### Must Surface as `unresolved` or `rejected` (Never Draft-Passed)
- Update-relative boundaries without a production-derived day anchor for that game & version.
- Non-date expressions (e.g. `"During Version 4.7"`).
- Missing or ambiguous publication years; implicit year rollovers.
- NTE bare `(server time)` claimed as `exact` or with any offset.
- Conflicting timezone markers for the same `raw` occurrence.
- Deadlines outside the event window.
- Incomplete or malformed model responses.

### Requires Independent Semantic Verification by the Maintenance Agent
- Event/section attribution beyond local block proximity.
- Event end vs purchase cutoff when cutoff vocabulary is absent.
- Inclusion scope (referrals, web events, permanent modes).
- Canonical titles/IDs for new recurring events and version suffixes.
- Summary accuracy, `recognitionSubjects`, and separate card vs `additionalDeadlines` split.
- Recall on model `status: "ok"` responses (missed gaps are invisible to the validator).
