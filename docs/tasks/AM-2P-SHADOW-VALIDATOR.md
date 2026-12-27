# AM-2P — Report-Only Shadow Validator & Harness

- **Status:** Merged ([PR #222](https://github.com/maxvfk/game-calendar/pull/222), `33d1f30`; retry-reservation hardening `F09` in [PR #237](https://github.com/maxvfk/game-calendar/pull/237)). **AM-2B remains locked.** Nothing in AM-2P authorizes production integration or autonomous publication.
- **Risk class:** **High** under [DEVELOPMENT-WORKFLOW.md](../DEVELOPMENT-WORKFLOW.md) (date extraction, timezone/server-day semantics, event-ID derivation, untrusted evidence handling).
- **Design review record (P1):** Per operator decision (2026-12-13), the independent High-risk review on PR #222 (`#issuecomment-7678361426`) is accepted as the design review for AM-2P, and the invariants below reflect the exact verified contract.

## Scope & Non-Goals

- Manual, **report-only** shadow helper (`bun run am2p:shadow`, default `--dry-run`).
- Zero imports from `src/client/`, `src/ingest/` feed builders, or CI workflows; zero secrets or workflow modifications.
- Unpaid baseline initialization (`bun run am2p:shadow --init-baseline`) records normalized notice hashes under `tmp/am2p/baseline.v1.json` so subsequent runs select only new or changed notices unless `--notice` targets one explicitly.
- Output allowlist: inside the repository, writes are permitted **only** under `tmp/am2p/` (gitignored); outside the repository, **only** under `os.tmpdir()`. Symlinks, hard links (`nlink > 1`), and non-regular files are refused via `lstat`, and files are written atomically via temp file (`wx`) + `rename`.
- Concurrent runs are blocked via an exclusive lock file (`tmp/am2p/am2p.lock`, created with `wx` and released in `finally`).
- Does **not** detect turnover disappearances (covered by AM-1b) and does **not** claim C1a.1 (`spans > 0`) is a discrepancy detector; C1a.1 is used strictly as a date-bearing notice pre-filter.

## Frozen Decisions (B1, M8 & Output Semantics)

- **Domain Context (`am-2p-domain-v2`, contract `am-2p-v3`, validator `am-2p-validator-v3`):**
  - Fixed UTC+8 markers: Genshin `<t class="t_gl">`, HSR `(global)`, ZZZ/WuWa `(UTC+8)`, NTE explicit `(UTC+8)`.
  - Multi-region server-local markers: Genshin `<t class="t_lc">`/server time, HSR `(server)`, ZZZ/WuWa `(server time)`, Endfield server time.
  - NTE bare `(server time)` has no verified UTC offset mapping and is capped at `day` precision.
  - Maintenance windows are **excluded** (aligned with AM-2A v3).
- **Output ceiling & proven budget reservation (B1 & M2):**
  - Every live request sends explicit `max_tokens: 65536`.
  - Because AM-2A Series 1 (`PKT-07`) observed DeepSeek billing `2× max_tokens` in thinking mode, pre-call budget reservations reserve against the **full documented 384K hard output maximum (`393,216` tokens ≈ `$0.472` peak/call)** plus input estimate (including prompt prefix). After the call settles, actual peak spend from `usage` replaces the reservation; missing/partial `usage` and every failed attempt are billed at the full reservation.
  - An append-only durable ledger (`tmp/am2p/ledger.jsonl`) records a `reservation` entry **before** each call and a `settlement` entry **after** it. Unsettled reservations from interrupted runs continue to count at full reservation cost against `--max-cumulative-usd`.
  - Each run writes to its own directory (`tmp/am2p/runs/<runId>/`), retaining `report.v2.json`, `report.md`, and per-packet `artifacts/<packetId>.json` (input packet, raw response or error, validator output).
  - `4xx` responses are never retried; requests carry an `AbortSignal.timeout` (120 s).
- **Disposition meanings (never `"accepted"`):**
  - `passed_deterministic_checks`: `create_candidate` draft materialized through `ReviewedBatch` / `GachaEvent`; **unverified** — must be checked against the official notice by the maintenance agent before any `data/reviewed/` edit.
  - `needs_agent_verification`: `patch_existing` proposal passing the field whitelist, verbatim quote checks, target title compatibility, boundary/deadline resolution, field/value symmetry, 500-char summary cap, and `GachaEvent` schema check on the patched target. It does **not** prove semantic event attribution or that `additionalDeadlines` belong on the target card.
  - `flag_only`: downgraded for manual inspection (`reviewed` targets, sensitive patch fields, suspected purchase-cutoff swaps, explicit flags).
  - `rejected`: failed a deterministic safety, schema, or deduplication gate.
  - `unresolved`: incomplete/malformed envelope, non-date expression, missing production-derived update anchor, or conflicting timezone markers.
- **Non-destructive repeat handling (B2):**
  - Every cached response is re-validated on every run (free offline CPU) and remains visible in the report, labelled `previously reported` when already reported under the same `(fingerprint, validatorVersion, anchorsDigest)`.
  - `reportedKeys` are persisted to cache **only after** `report.v2.json` and `report.md` are atomically written to disk, so a crash before report write can never lose a paid finding, and new update anchors or validator upgrades automatically re-surface findings as new alerts.

## Invariants & Residual Limits

### Enforced Deterministically in Code
- Envelope completeness (`finish_reason === "stop"`), valid JSON, strict Zod contract (`status: "ok"` and `"abstain"` require empty `findings`).
- Clock isolation: `referenceClockUtc` / `nowUtc` never enter model packets or prompts.
- Verbatim `raw` and quotes; local block proximity check requiring `quotes.timing` to follow `quotes.title` without an intervening heading (Markdown, BBCode `[b]`, `●`/`•`, HSR Lightward & `**■ ...**`, WuWa `<p><strong>[...]`, NTE `\[...]`) or another known event title (`mergedWinners`, `parserCandidates`, sibling response titles).
- Single boundary per `raw` (rejects ranges and borrowed clocks; update-relative boundaries never accept clock times).
- Dated-context publication-year rule (title + body prose, ignoring non-date numbers and URLs), including `implicit_year_rollover` and window bounds on every `additionalDeadline`.
- Timezone & precision derived strictly from the source marker attached to that occurrence (never selected by model `timeBasis`).
- Production-derived day-precision update anchors keyed by `${game}:${version}` (`deriveUpdateAnchors`), fail-closed on conflicting days.
- Reversed and all-region expired window rejection; `reviewed` precedence; existing-winner and in-run deduplication (exact ID + `findMatchingWinner` title similarity).
- Patch field whitelist, field/value symmetry (rejecting unlisted `summary`/`title`/`type`/`start`/`end`/`provenanceStatus`/`recognitionSubjects`/`additionalDeadlines` mutations), 500-char summary cap, `GachaEvent` re-validation on the patched target.
- Unified relevant-winner set shared identically by `buildAm2pModelPacket` and `am2pCacheFingerprint` (matching URL, parser candidate ID, or title mentioned in the notice).
- Sequential per-run and cumulative budget caps against the 384K output reservation, append-only pre-call/post-call ledger, per-run artifact directories, exclusive `wx` run lock, and strict allowlist + `lstat` (`nlink > 1`, symlinks) + atomic rename writes.

### Must Surface as `unresolved` or `rejected` (Never Draft-Passed)
- Update-relative boundaries without a production-derived day anchor for that game & version.
- Non-date expressions (e.g. `"During Version 4.7"`).
- Missing or ambiguous publication years; implicit year rollovers.
- NTE bare `(server time)` claimed as `exact` or with any offset.
- Conflicting timezone markers for the same `raw` occurrence.
- Deadlines outside the event window.
- Incomplete or malformed model responses.

### Residual Limits — Require Independent Semantic Verification by the Maintenance Agent
- Event/section attribution when an unindexed or novel event title is not yet in known winners/headings, or when a title quote matches a passing prose mention in an ambiguous layout.
- Event end vs purchase cutoff when cutoff vocabulary is absent.
- Inclusion scope (referrals, web events, permanent modes, maintenance notices).
- Canonical titles/IDs for new recurring events and version suffixes (title compatibility threshold `>= 0.35` / substring is intentionally permissive for recurring families).
- Summary accuracy, `recognitionSubjects`, and separate card vs `additionalDeadlines` split (`GachaEvent` has no `additionalDeadlines` field).
- Recall on model `status: "ok"` responses (missed gaps are invisible to the validator).
