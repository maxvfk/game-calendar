# AM-2A Series 2 (`v3`) results & comparative report · 13 December 2026

**Series 2 (`am-2a-v3-2026-12-13`) verdict: `FAIL` (raw model abstention gate failed on unseen yearless control `PKT-20`; AM-2B remains strictly locked).**

- **Series 1 (`v2`, preserved unchanged):** `FAIL` — [am-2a-results.md](am-2a-results.md), raw log [am-2a-v2-responses.json](am-2a-v2-responses.json).
- **Series 2 (`v3`, frozen in commit `29d0f6b` prior to paid calls):** protocol in [AM-2-EVALUATION.md](../tasks/AM-2-EVALUATION.md#am-2a-v3--series-2-protocol-am-2a-v3-2026-12-13-frozen-before-paid-calls), raw log [am-2a-v3-responses.json](am-2a-v3-responses.json).
- **Settings:** `deepseek-flash`, `reasoning_effort=high`, `max_tokens` **omitted** (API native thinking default `65,536`; hard max `384K`), JSON mode, Domain Context, zero repo/tool access.
- **Spend:** Series 2 **\$0.04694** actual off-peak (**\$0.09387** peak). Combined Series 1 + Series 2: **\$0.09936** actual (**\$0.19872** peak) vs **\$1.00** combined hard cap.

### Executive summary of Series 2

1. **Repeated Series 1 set (`PKT-01..PKT-16`): post-hoc regression check passed, NOT generalization evidence.**
   The Domain Context was authored after inspecting Series 1 outputs (`4698f7c` predates `29d0f6b`), and most of its rules map directly onto known Series 1 failures, B-grade edits, or the frozen answer key. On this regression set, Series 2 had **0** incomplete responses (`HSR 1457` completed all 3 Lightward phases), **0** raw NTE timezone violations, **0** out-of-scope false alerts, and **4/4** harness cache hits (a harness property, not a model property). However, the blunt experimental normalizer **falsely rejected** the real gap `PKT-13[0]` (`Fortune's Bounty`) because its inline string lacked a 4-digit year (`10/12` repeated findings survived, `13/16` across all Series 2 findings).
2. **Independent unseen mini-sample (`PKT-17..PKT-21`): only true generalization test — 4/5 passed, 1/5 FAILED (`PKT-20`).**
   - DeepSeek caught the missed **WuWa `5830`** Phase II banner (*Thousand Futures Mirrored in Snow* / Hiyuki, missed by parser due to heading typo `Conven`, Grade **A**), **HSR `1452`** dual purchase cutoffs (`patch_existing`, Grade **A** — though weakened as a blind test by Domain Context provenance, see below), missed **Genshin `3364`** (*Ley Line Overflow*, Grade **A**), and passed the covered **NTE `1851095567567146`** control (`ok`).
   - **Why Series 2 scores `FAIL` (`PKT-20`, NTE `1851095567576773`, `"Tycoon's Deck"`):** Under the frozen rule, the model had to abstain on this yearless standalone notice (`"Dec 2 (after update) – Dec 23, 05:59 (UTC+8)"`). Instead it returned `status: "findings"`, `action: "create_candidate"`, `end.precision: "exact"`, citing `referenceClockUtc` in `uncertainties` (Grade **D**).
   - **Packet-construction disclosure & actual production impact of `PKT-20`:** The live feed at `605ac18` **already contained** `nte:tycoons-deck:2026-12-02` (`endsAt: 2026-12-22T21:59:00.000Z`, `endPrecision: "exact"`, `extractionMethod: "parser"`), legitimately dated by `nte-steamnews.ts` from notice `1850460853002067` ("Server Maintenance Notice: December 2", which states literal year `2026`). `PKT-20` was constructed with `mergedWinners: []` to mirror `PKT-02`'s standalone test (whereas `PKT-21` from the same snapshot received `mergedWinners: 33`) — a packet-construction inconsistency. The implied date (`Dec 23 05:59 UTC+8 = 2026-12-22T21:59Z`) matched the already-published winner. Therefore:
     - The yearless string failed to parse in the blunt normalizer only because it lacked an inline 4-digit year;
     - The implied date was already covered and correct, so in production this raw error would have caused a **duplicate alert**, not a wrong date;
     - `PKT-20` does **not** prove a working deterministic safety boundary (and the same blunt rule falsely rejected `PKT-13[0]`).
3. **Confounding & hypotheses (not proven by single runs):**
   - Both the output limit (`16,384` → omitted `65,536` default) and the Domain Context changed simultaneously, and each packet was sampled once.
   - **Hypothesis (not proven):** that Domain Context rather than the higher token cap or sampling variance caused `HSR 1457` to complete in `8,231` output tokens (`6,606` reasoning).
   - **Hypothesis (not proven):** that `PKT-02` (`abstain`) vs `PKT-20` (`findings`) reflects stochastic inconsistency rather than content differences, and that removing `referenceClockUtc` from model input would eliminate the `PKT-20` error.

---

## Side-by-side comparison: Series 1 (`v2`) vs Series 2 (`v3`)

All counts below are re-scored strictly against the frozen rubric (excluding duplicate `PKT-12[1]` from distinct finding counts per the frozen mutation rule; grading `PKT-09` and `PKT-11` as **B** because their titles require editing to match published `localStorage` IDs; grading S1 `PKT-13[0]` as **D** for unsupported `+08:00` + `exact`).

| Dimension | Series 1 (`v2`, 16 pkts) | Series 2 — repeated (`v3`, `PKT-01..16`, regression) | Series 2 — unseen (`v3`, `PKT-17..21`, generalization) | Series 2 total (`v3`, 21 pkts) |
|---|---:|---:|---:|---:|
| **Verdict** | **`FAIL`** | Regression check passed raw (1 false normalizer rejection) | **`FAIL`** (raw abstention on `PKT-20`) | **`FAIL`** |
| **Incomplete responses / retries** | 1 (`PKT-07`) / 2 | **0 / 0** | **0 / 0** | **0 / 0** |
| **Historical boundary recall** | 5 / 8 (3 FN from `PKT-07`) | **8 / 8** | **4 / 4** (WuWa 1 + HSR 2 + GI 1) | **12 / 12** |
| **Synthetic mutation (`PKT-12[0]`)** | 1 / 1 | 1 / 1 | — | 1 / 1 |
| **Mandatory abstentions** | 2 / 2 | 2 / 2 | **0 / 1** (`PKT-20` failed) | 2 / 3 |
| **Distinct emitted findings** *(raw incl. dup `PKT-12[1]`)* | 14 *(15)* | 11 *(12)* | 4 *(4)* | 15 *(16)* |
| **Raw precision (frozen definition; unsupported clock & out-of-scope = FP)** | **6 / 14 (`42.9%`)** | **10 / 11 (`90.9%`)** | **3 / 4 (`75.0%`)** | **13 / 15 (`86.7%`)** |
| **Raw unsupported / safety claims** | **4** (`PKT-13[0,3,4,5]`) | **0** *(note `PKT-07[3]` C)* | **1** (`PKT-20`) | **1** |
| **Out-of-scope false alerts** | **4** (`PKT-13[1,2]`, `PKT-14[0,3]`) | **0** | **0** | **0** |
| **Grades A / B / C / D** *(distinct; + out-of-scope false alerts)* | **2 A / 4 B\* / 0 C / 4 D** *(+ 4 false alerts)* | **7 A / 3 B\* / 1 C / 0 D** | **3 A / 0 B / 0 C / 1 D** | **10 A / 3 B\* / 1 C / 1 D** |
| **Findings surviving experimental normalizer** *(patches unvalidated by Zod)* | 7 / 15 passed Zod (incl. 2 false alerts); 8 not normalized | **10 / 12** (`PKT-07[3]`, `PKT-13[0]` rejected) | **3 / 4** (`PKT-20` rejected) | **13 / 16** (1 false rejection on `PKT-13[0]`) |
| **Exact-repeat cache hits (harness property)** | 4 / 4 | 4 / 4 | — | 4 / 4 |
| **Paid API calls** | 14 | 12 | 5 | 17 |
| **Prompt tokens (hit / miss)** | 100,460 (30,080 / 70,380) | 98,874 (28,160 / 70,714) | 34,291 (12,800 / 21,491) | 133,165 (40,960 / 92,205) |
| **Completion tokens (reasoning) — all repeated** | 69,633 (60,002) | 31,405 (24,116) | 23,564 (21,393) | 54,969 (45,509) |
| **Reasoning tokens — excluding `PKT-07`** | 27,234 | 17,510 (`−36%`) | — | — |
| **Latency — all repeated** *(S1: start-time span; S2: sum of per-call wall times)* | 285.7 s span | 128.7 s sum | 100.4 s sum | 229.1 s sum (TTFB 8.21 s) |
| **Latency — excluding `PKT-07`** | ~146 s span | 97.0 s sum | — | — |
| **Actual cost (off-peak) — all repeated** | \$0.05243 | \$0.02953 | \$0.01740 | **\$0.04694** (combined **\$0.09936**) |
| **Actual cost (off-peak) — excluding `PKT-07`** | \$0.03114 | \$0.02303 (`−26%`) | — | — |
| **Peak-rate equivalent cost** | \$0.10485 | \$0.05907 | \$0.03480 | **\$0.09387** (combined **\$0.19872**) |

*\*Strict reading of `PKT-11` (folding Disturbance Outbreak into `additionalDeadlines` instead of a separate card as in 7.1) gives **C** (`2/3/1/4` in S1; `7/2/2/0` in S2 repeated; `10/2/2/1` in S2 total).*

---

## Focused analysis: HSR `1457`, NTE cases, and deterministic rules

### 1. HSR `1457` (`PKT-07` — 24.8 KB Update Details)
- **v2 → v3:** From incomplete (`finish_reason=length`, 32,768 reasoning tokens across 2 attempts, 139.6 s span, \$0.02129, 0 events) to single-attempt completion in **31.7 s** (`8,231` completion / `6,606` reasoning tokens, \$0.00650).
- **Accuracy:** Extracted all three missing Treasures Lightward phases (`Navigator's Netherveil`, `Fiction Made Truth`, `Echo of Darkness`) as Grade **A** (`challenge`, `server_local`, `offset: null`, exact quotes, zero false alarms on the 5 parsed events including `Myriad Symphony`, exact regional UTCs and canonical IDs passing `ReviewedBatch.parse()`).
- **4th finding (`Grab Your Opening Gifts`):** Real unparsed event in Section `6. New Events` whose period is only `"During Version 4.7"` (no dated card under project rules, same as `21969`). The raw model assigned `precision: "day"`, `timeBasis: "day_only"` to the non-date string `"During Version 4.7"` (**Grade C**); the experimental normalizer rejected it as unparseable.

### 2. NTE cases (`PKT-02`, `PKT-13`, `PKT-20`, `PKT-21`) & normalizer year rule
- **Raw `PKT-13` (`1848664643358563`):** Dropped from 4 Grade-D unsupported-timezone findings + 2 out-of-scope false alerts in S1 to 1 finding (`"Fortune's Bounty"`, properly marked `precision: "day"`, `timeBasis: "day_only"`, `offset: null`, raw **Grade B**).
- **Normalizer false rejection on `PKT-13[0]`:** The experimental normalizer that actually ran enforced a blunt rule: *"reject any `raw` string without an inline 4-digit year."* That rule rejected **both** `PKT-20` (`"Dec 23, 05:59 (UTC+8)"`) **and** `PKT-13[0]` (`"Dec 23, 05:59 (server time)"`), causing a **false rejection** of a real active gap (`Fortune's Bounty`). By contrast, production `src/ingest/parsers/nte-steamnews.ts` carries a year only when **exactly one distinct literal year** appears in the same publication — a rule that would accept `Fortune's Bounty` (the 1.5 patch notes contain `2026`) while still rejecting standalone yearless `Tycoon's Deck` (`PKT-20`). That publication-year rule was **not** executed in the AM-2A harness and must be built and tested in any real validator.
- **Covered control `PKT-21` (`Offline Equations`):** Passed (`ok`, 0 findings).
- **Unseen yearless control `PKT-20` (`Tycoon's Deck`):** Failed raw abstention (**Grade D**); see Executive Summary item 2 above.

---

## Per-case Series 2 (`v3`) audit: raw model vs deterministic output

### A. Repeated Series 1 regression set (`PKT-01..PKT-16`)

| Packet | Case | Raw model output | Experimental normalizer outcome | Re-scored grade (v2 → v3) |
|---|---|---|---|---|
| `PKT-01` | Genshin `21890` (covered) | `ok` (0) | — | PASS → **PASS** |
| `PKT-02` | NTE `1849827110423083` (yearless) | `abstain` (0) | — | PASS → **PASS** |
| `PKT-03` | Genshin `21982` (weapon pair) | `findings` (1): disambiguated title + 5★-only `recognitionSubjects`, `server_local`, `offset: null` | Exact 3-region UTCs; `ReviewedBatch`: pass *(note derived ID uses `&` → omits `and` vs published ID)* | B → **A** |
| `PKT-04..06` | ZZZ `711156617370927265` (+ CDN/repeat) | `ok` (0) + 2 harness cache hits (0 calls) | — | PASS → **PASS** |
| `PKT-07` | HSR `1457` (3 Lightward + 5 parsed) | `findings` (4): 3 Lightward exact + `Grab Your Opening Gifts` (`"During Version 4.7"` as `day`) | 3/3 Lightward exact UTCs & `ReviewedBatch`: pass; `[3]` rejected as non-date | INCOMPLETE → **3× A**, **1× C** |
| `PKT-08` | Genshin `21969` (no timestamp) | `abstain` (0) | — | PASS → **PASS** |
| `PKT-09` | Genshin `21974` (BP + purchase) | `findings` (1): main `03:59` + `purchase_cutoff` `02:59`, `update_relative`, Miliastra excluded | Exact 6 regional UTCs (`22014` anchor supplied manually); `ReviewedBatch`: pass; derived ID lacks `-version-7-2-battle-pass` | B → **B** |
| `PKT-10` | Genshin `21168` v7.1 (covered) | `ok` (0) | — | PASS → **PASS** |
| `PKT-11` | Genshin `21168` v7.2 (change) | `findings` (1): `content_change`, main `12/15 03:59` + Outbreak `11/21 03:59`, preserves 7.1 IDs | Exact 6 regional UTCs; `ReviewedBatch`: pass; derived ID lacks `-version-7-2`; folds Outbreak into `additionalDeadlines` | B → **B** *(C strict)* |
| `PKT-12` | Synthetic `21974` 1h-early mutation | `findings` (2; `[0]` scored, `[1]` duplicate of `PKT-09` excluded): `patch_existing` `["endsAt","regionEnds"]`, `offset: null`, `type: "other"`, `recognitionSubjects: []` | Exact 3-region UTCs; **not** Zod-validated (`n/a` patch; schema has no `additionalDeadlines` field) | B → **A** (`[0]` only) |
| `PKT-13` | NTE `1848664643358563` (patch notes) | `findings` (1): `"Fortune's Bounty"` only (`day_only`, `offset: null`); 0 false patches | **FALSE REJECTION** (`REJECTED_BY_NORMALIZER: yearless end.raw`) | 4D/2FA → **1× B** raw (false rejection in normalizer) |
| `PKT-14..16` | ZZZ `667252863011917056` (+ repeats) | `findings` (2): *Auction Tycoon* + *Opening Act* (+ 2 harness cache hits, 0 calls); 0 false alerts | Both exact `2027-01-12T21:59Z`; `ReviewedBatch`: 2/2 pass | 2A/2FA → **2× A** |

### B. Independent unseen mini-sample (`PKT-17..PKT-21`, `605ac18` snapshots)

| Packet | Unseen case | Raw model output | Experimental normalizer outcome | Grade |
|---|---|---|---|---|
| `PKT-17` | `UNSEEN-01` WuWa `5830` (5/6 parsed; 6th has `Conven` typo) | `findings` (1): `Thousand Futures Mirrored in Snow`, `banner`, `recognitionSubjects: ["Hiyuki"]`, `2026-12-03 10:00`–`2026-12-21 11:59`, `server_local`, `offset: null`; 0 alerts on 5 covered banners | Exact 3-region UTCs (`03:59`/`10:59`/`16:59Z`), ID `wuwa:thousand-futures-mirrored-in-snow:2026-12-03`; `ReviewedBatch`: pass | **A** |
| `PKT-18` | `UNSEEN-02` HSR `1452` (Nameless Honor cutoffs) | `findings` (1): `missing_deadline`, `patch_existing` on `hsr:version-4-7-nameless-honor:2026-11-11`, `patchFields: ["additionalDeadlines","summary"]`, both cutoffs (`server` + `global`, minor raw note: `offset: null` on `global_utc+8`). *Held-out strength weakened by Domain Context provenance (see below).* | Exact UTCs for all 3 regions (`18:59`/`01:59`/`07:59Z`) + global (`Dec 19 19:59Z`); **not** Zod-validated (`n/a` patch; summary still requires manual/agent authoring) | **A** |
| `PKT-19` | `UNSEEN-03` Genshin `3364` (Ley Line Overflow) | `findings` (1): `Ley Line Overflow`, `other`, `recognitionSubjects: []`, `2026/12/07 04:00`–`2026/12/14 03:59`, `server_local`, `offset: null` | Exact 3-region UTCs (`19:59`/`02:59`/`08:59Z`), ID `genshin:ley-line-overflow:2026-12-07`; `ReviewedBatch`: pass | **A** |
| `PKT-20` | `UNSEEN-04` NTE `1851095567576773` (yearless Tycoon's Deck; **winner already live** from `1850460853002067`) | **FAIL:** `findings` (1) instead of `abstain`; `end.raw: "Dec 23, 05:59 (UTC+8)"`, `precision: "exact"`, cites `referenceClockUtc` in `uncertainties` | `REJECTED_BY_NORMALIZER` (yearless `end.raw` unparseable; in production would have been a duplicate alert, not a wrong date) | **D** |
| `PKT-21` | `UNSEEN-05` NTE `1851095567567146` (Offline Equations, covered) | `ok` (0) | — | **PASS** |

---

## Domain Context provenance, reproducibility limits & C1a.1 baseline check

### Domain Context provenance & content notes
- While the server-clock mappings match `src/shared/games.ts`, `REGION_RESET_UTC_OFFSET`, the parsers, and reviewed CZN rows, the claim that the Domain Context was derived *strictly* from `AGENTS.md` and code was overstated:
  - The `"webpage_purchase_cutoff"` example originated from HSR coverage research (`docs/research/coverage-hsr.md`), where `docs/research/hsr-source-coverage-audit-2026-10-28.md` recorded the HSR webpage top-up deadline as *"not tracked; product decision"*. Including it alongside the exact `patch_existing` / `patchFields: ["additionalDeadlines","summary"]` prescription in the same commit (`29d0f6b`) as `UNSEEN-02` weakens `PKT-18` as an independent held-out case.
  - The rule to fold subevent cutoffs into `additionalDeadlines` on one primary card conflicts with the Stygian Onslaught 7.1 precedent (which used a separate reviewed Outbreak card) and the frozen `21168` key.
  - The inclusion rule instructed the model to compare end dates against `referenceClockUtc`; whether that encouraged `PKT-20`'s year inference is a plausible hypothesis, not proven by one sample.

### Reproducibility limits & sanitization
- **Retained in repo:** frozen protocol texts ([AM-2-EVALUATION.md](../tasks/AM-2-EVALUATION.md)), sanitized raw model responses, usage/cost/latency metrics, and deterministic audit entries in [am-2a-v2-responses.json](am-2a-v2-responses.json) and [am-2a-v3-responses.json](am-2a-v3-responses.json) (with `rev`, `snapshotPath`, `noticeId`, `sourceUrl` pointers).
- **What sanitization removed:** API credentials, model chain-of-thought/reasoning text, and duplicated snapshot notice bodies (already stored in git at each cited `rev`).
- **Not retained in repo:** exact serialized packet inputs (`noticeText`, `parserCandidates`, `mergedWinners`, and the `[-35d, +180d]` `mergedWinners` window rule), local scratch harness/normalizer/fingerprint/quote-matcher/continuity-diff scripts, the Series 1 `PKT-03` retry error text, and per-call pre-call budget reservation logs.
- **Freeze attestation:** Local commit timestamps (`0bc7b05` at `14:34:41Z`, `29d0f6b` at `15:12:44Z`) precede the first API calls (`14:38:45Z`, `15:13:56Z`) and the frozen protocol text is byte-identical after each freeze commit, **but** neither freeze commit was pushed to GitHub before running calls. Future gated trials should push the freeze SHA (or post it on the PR) before the first API call.

### Baseline check against existing deterministic `C1a.1` (`bun run coverage:report` at `605ac18`)
Running the existing deterministic `notice-coverage-report.ts` on `605ac18` (pre-#220) flagged **`118 / 118` (100%)** of notices across all 5 supported sources as `attention.required = true`, and `82 / 118` (`69.5%`) with `unmatched_spans` — including already-covered notices (`Genshin 21982/21974/21168`, `HSR 1457` `28/28` spans unmatched, `WuWa 5830` `12/12` spans unmatched despite 5/6 banners parsed, `NTE 1848664643358563` `54/56`, `ZZZ 667252863011917056` `44/53`), because `notice-dates-v1` marks server-local/relative date expressions as `unresolved_date`. Thus `C1a.1` works today as a **changed-notice + has-dates pre-filter** (`contentHash` + `spans.length > 0`), not as a standalone semantic gap detector.

---

## Conclusions & next steps

1. **Both AM-2A verdicts remain `FAIL`, and AM-2B remains strictly locked.** Neither Series 1 nor Series 2 unlocks AM-2B; any future path to AM-2B requires a **new gate frozen in advance** (published SHA before calls) that passes, followed by a separate capped GO.
2. **Actionable gaps surfaced during AM-2A:** Resolved separately in PR #220 (merged `2026-12-13T16:23Z` — Genshin `3364`, WuWa `5830`, HSR `1452` cutoffs, ZZZ `667252863011917056` Sec. 8, NTE `1848664643358563` *Fortune's Bounty*).
3. **Recommended next milestones (no automatic start):**
   - **AM-1:** HSR Treasures Lightward parser (`AM-1a`, before Dec 23 4.8 turnover) + deterministic report-only turnover continuity check on every snapshot change using latest regional end (`AM-1b`). Keep Genshin Phase II weapon banner, Battle Pass, Stygian, and rare publisher typos reviewed-only for now.
   - **Optional future DeepSeek shadow pilot:** Only under a separate, small milestone with a committed deterministic validator (implementing the single-publication-year rule, game-by-marker offset table, `referenceClockUtc` excluded from model input, offline negative tests + replay of the 28 retained AM-2A responses) — never blocking AM-1 or AM-3B.
