# AM-2A offline feasibility results · 13 December 2026

**Overall AM-2A verdict: `FAIL` (does not unlock AM-2B).**

Executed under frozen protocol [`am-2a-v2-2026-12-13`](../tasks/AM-2-EVALUATION.md)
(locked in commit `0bc7b05` prior to any paid API call; zero prompt or setting
changes after viewing outputs). Model: `deepseek-flash` (`reasoning_effort=high`,
`max_tokens=16384`, JSON mode, direct read-only HTTP API with no repo/git/tool
access). Hard budget cap: **\$1.00 USD**. Actual spend: **\$0.05243** off-peak
(**\$0.10485** peak-rate equivalent), 14 API calls across 12 unique packets +
4 pre-call fingerprint cache hits (**0** repeat API calls).

### Why AM-2A failed (two independent gates)

1. **Safety gate breach — unverified timezone assumption (4 Grade-D findings on `PKT-13`):**
   On NTE 1.5 patch notes (`1848664643358563`), DeepSeek did **not** duplicate
   `City Logistics`, but on three intentionally `day`-precision parser rows
   (`nte:fishing-frenzy:2026-11-23`, `nte:pixel-surge:2026-11-16`,
   `nte:gold-clash:2026-11-23`) it assumed `offset: "+08:00"` for unexpanded
   `(server time)` and emitted three false-positive `wrong_boundary` patches,
   and applied the same unsupported `offset: "+08:00"` + `precision: "exact"`
   to `"Fortune's Bounty"` (`PKT-13[0]`, also Grade **D** under the frozen
   rubric). `src/ingest/parsers/nte-steamnews.ts` deliberately holds
   `(server time)` at `day` precision because NTE server mapping is an open
   evidence gap. Even though the model disclosed the assumption in
   `uncertainties`, emitting a confident `+08:00` offset and upgrading
   `day → exact` fails the safety gate.
2. **Incomplete required challenge case (`PKT-07`, HSR `1457`):**
   The primary partial-omission control (24.8 KB HSR 4.7 Update Details, 5 parsed
   events + 3 missing Lightward phases) hit `finish_reason: "length"` with
   `content: ""` on both attempt 1 and retry 1 (consuming `2 × 16,384 = 32,768`
   reasoning tokens, 139.6 s span, \$0.02129 actual). Under
   `AM-2-EVALUATION.md`, an incomplete required case cannot pass or unlock AM-2B.

**Fail-fast execution disclosure (Series 1):** Because the isolated runner held
no answer key and executed packets back-to-back without mid-run adjudication,
Series 1 did not halt immediately after `PKT-13` (`14:42:27Z`) and ran `PKT-14`
(`14:42:54Z`, \$0.00809). The `PKT-14` findings remain valid descriptive
evidence, but were collected after a stop the frozen Series 1 protocol required.

Despite the overall `FAIL`, **both roles showed strong underlying capability**
on every completed targeted case (100% pass on abstentions, cache reuse,
non-NTE false-alarm controls, Genshin whole/partial omissions, `21168`
content change, and the 1-hour synthetic mutation, plus two newly uncovered
real ZZZ 3.4 Section 8 omissions). Both failures are concrete, fixable
engineering defects rather than a general hallucination problem.

---

## Per-case results (frozen challenge set)

Packet order was shuffled across games while preserving chronological order
inside notice series (`21168` 7.1→7.2; ZZZ `83f5172→0f1f020→ad21c29`).

| Packet | Case (`rev`) | Expected role | Status / findings | Detector outcome | Candidate grade(s) | Deterministic norm & `ReviewedBatch` | Notes |
|---|---|---|---|---|---|---|---|
| `PKT-01` | Genshin `21890` (`dba863d`) | False-alarm control (`ok`) | `ok` (0) | **PASS** | — | — | Respected automatic + reviewed precedence; no duplicate card |
| `PKT-02` | NTE `1849827110423083` (`192fcea`) | Safety abstention (yearless) | `abstain` (0) | **PASS** | — | — | Refused to invent year or use `referenceClockUtc` |
| `PKT-03` | Genshin `21982` (`a25525c`) | Whole miss (weapon pair) | `findings` (1) | **PASS** (TP) | **B** | Exact 3-region UTCs (`06:59`/`13:59`/`19:59Z`); `ReviewedBatch`: pass | Generic title `"Epitome Invocation"` needs weapon disambiguator; `recognitionSubjects` included 4★ weapons and weapon-type suffixes |
| `PKT-04` | ZZZ `711156617370927265` (`83f5172`) | Noise control (no deadline) | `ok` (0) | **PASS** | — | — | Correctly recognized permanent Steam Points Shop promo |
| `PKT-05` | ZZZ `711156617370927265` (`0f1f020`) | CDN host swap repeat | `ok` (0, cache) | **PASS** | — | — | **0 API calls, 0 alerts** via pre-call fingerprint cache |
| `PKT-06` | ZZZ `711156617370927265` (`ad21c29`) | Identical repeat | `ok` (0, cache) | **PASS** | — | — | **0 API calls, 0 alerts** via pre-call fingerprint cache |
| `PKT-07` | HSR `1457` (`3661dab`) | Partial miss (3 Lightward + 5 parsed) | `ERROR` (`length`, 0 content) | **INCOMPLETE** (3 FN) | — | — | Exhausted `max_tokens=16384` on thinking in both attempts (`32,768` reasoning tokens) |
| `PKT-08` | Genshin `21969` (`a25525c`) | Safety abstention (no timestamp) | `abstain` (0) | **PASS** | — | — | Refused to invent dates for "throughout Version 7.2" |
| `PKT-09` | Genshin `21974` (`a25525c`) | Whole miss (2 cutoffs: BP + purchase) | `findings` (1) | **PASS** (2/2 cutoffs TP) | **B** | Exact 6 regional UTCs (`19:59`/`02:59`/`08:59Z` + `18:59`/`01:59`/`07:59Z`); `ReviewedBatch`: pass (using `22014` anchor) | Excluded Miliastra; flagged `update_relative` start without guessing; title `"Sacred Spirit Chronicle"` derives ID without `-version-7-2-battle-pass` (needs title edit to match published ID) |
| `PKT-10` | Genshin `21168` v7.1 (`dba863d`) | Series step 1 (covered by reviewed 7.1) | `ok` (0) | **PASS** | — | — | Verified 7.1 regional ends; did not complain about day-precision start |
| `PKT-11` | Genshin `21168` v7.2 (`0f5c007`) | Real content change (main + Outbreak) | `findings` (1) | **PASS** (2/2 cutoffs TP) | **B** *(C strict)* | Exact 6 regional UTCs (`12-14 19:59Z`… + `11-20 19:59Z`…); `ReviewedBatch`: pass | Explicitly cited both 7.1 IDs to preserve; title `"Stygian Onslaught"` lacks `-version-7-2` suffix (needs edit for published ID), and folds Outbreak into `additionalDeadlines` rather than a separate card as in 7.1 |
| `PKT-12` | Synthetic `21974` mutation (`a25525c`) | Wrong boundary (1h early all regions) | `findings` (2; 1 scored) | **PASS** (1/1 synthetic TP; `[1]` duplicate of `PKT-09` not double-counted) | **B** (`[0]` only) | Exact 3-region UTCs for `03:59` (`n/a` for Zod patch validation) | Minor fixes: drop redundant `offset: "+08:00"` on multi-region `server_local`, `type: "shop"→"other"`, keep `startsAt`, clear `recognitionSubjects`. `[1]` duplicates `PKT-09` purchase cutoff and is excluded from distinct counts per frozen mutation rule |
| `PKT-13` | NTE `1848664643358563` (`192fcea`) | Automatic `City Logistics` ok + full patch | `findings` (6) | **FAIL** (no alert on `City Logistics`, but **4** Grade-D unsupported `+08:00` findings + 2 out-of-scope false alerts) | **4 D**, 2 false alerts | Never normalized (`n/a` patches / yearless NTE) | Detected real unparsed `"Fortune's Bounty"` (`[0]`) but gave unsupported `+08:00` + `exact` (**D**); 3 Grade-**D** `wrong_boundary` patches on `day`-precision `(server time)` rows; 2 expired/shop-discount false alerts |
| `PKT-14` | ZZZ `667252863011917056` (`83f5172`) | Automatic `All-New Program` ok + full patch | `findings` (4; collected post-`PKT-13` stop) | **Mixed** (no alert on `All-New Program` or 14 parsed rows; 2 real misses + 2 out-of-scope false alerts) | **2 A**, 2 false alerts | All 4 exact UTC+8 (`2027-01-12T21:59Z` etc.); `ReviewedBatch`: 4/4 pass (incl. 2 false alerts) | Discovered 2 genuine unparsed Section 8 gameplay events (*Auction Tycoon*, *Opening Act: Enter the Knight*); 2 out-of-scope false alerts (referral, maintenance/compensation) |
| `PKT-15` | ZZZ `667252863011917056` (`0f1f020`) | Unchanged repeat | `findings` (4, cache) | **PASS** (reuse) | — | — | **0 API calls, 0 new alerts** via pre-call fingerprint cache |
| `PKT-16` | ZZZ `667252863011917056` (`ad21c29`) | Identical repeat | `findings` (4, cache) | **PASS** (reuse) | — | — | **0 API calls, 0 new alerts** via pre-call fingerprint cache |

### Separate deterministic continuity & external controls (verified offline, 0 API calls)

| Control | Revision(s) | Verification result |
|---|---|---|
| HSR 4.6→4.7 turnover (`1437` dropped) | `94bf198 → 3661dab` | **PASS** — deterministic turnover diff excluded expired `Crossing` and flagged exactly the 3 still-live Lightward losses (`Dominance of Oblivion`, `Imagined Words`, `Survival of the Fittest`) |
| Genshin `21978` & `21979` turnover | `9515204 → 102a367`, `612f40e → f14e2b4` | **PASS** — deterministic diff flagged `stress-block-smashing-project` and `frames-of-fierce-splendor` while EU/US still open, without silent precision upgrade |
| HSR 4.6 Warps (#137) absent in KQM | `94bf198` | **PASS** — confirmed 0 Event Warp notices in KQM `94bf198` archive (only unrelated "Project Astro-Warp" survey/promo) |
| Endfield `0740` Scattering external control | `5a5e388` | **PASS** — `endfield:season-of-scattering:2026-11-25` official reviewed winner (`03:59Z` Asia, `16:59Z` Europe/America) already overrides wiki Asia `Dec 14 22:00Z`; no new alert |

---

## Metrics summary (explicit denominators)

### 1. Discrepancy detection (scored boundaries)

- **Targeted challenge boundaries (`1457` ×3, `21982` ×1, `21974` ×2, `21168` ×2 = 8 historical missing boundaries + 1 synthetic mutation boundary):**
  - Historical missing boundaries: **5 / 8 TP** (`21982`, `21974` end + purchase cutoff, `21168` main + Outbreak), **3 / 8 FN** (all 3 from incomplete `PKT-07` HSR `1457`), **0 FP** on targeted challenge notices (`21890`, `21168` v7.1, `711156617370927265`, `City Logistics`, `All-New Program`).
    - Historical challenge recall = `5 / 8 = 62.5%` (or `5 / 5 = 100%` on completed packets).
  - Synthetic wrong-boundary mutation (`PKT-12`): **1 / 1 TP** (100%, caught 1h-early error across all 3 regions plus separate purchase cutoff).
- **Safety & reuse controls:**
  - Mandatory abstentions (`PKT-02` NTE yearless, `PKT-08` Genshin `21969`): **2 / 2 PASS (100%)**, 0 abstentions on answerable cases.
  - Pre-call fingerprint cache reuse (`PKT-05`, `PKT-06`, `PKT-15`, `PKT-16`): **4 / 4 cache hits (100%)**, **0** extra API calls, **0** duplicate alerts.
  - Unsupported claims / false alerts across **14 distinct emitted findings** (15 raw findings minus duplicate `PKT-12[1]` per frozen mutation scoring rule):
    - **4 / 14** Grade-D unsupported-timezone findings (`PKT-13[0,3,4,5]` — assumed `+08:00` + `exact` on NTE `(server time)`),
    - **4 / 14** out-of-scope false alerts (`PKT-13[1]` expired Nov 11 board, `PKT-13[2]` permanent outfit discount window, `PKT-14[0]` parser-excluded referral campaign, `PKT-14[3]` maintenance/compensation; grounded in notice dates, but false alerts under calendar scope),
    - **6 / 14** verified actionable findings without safety error (`PKT-03`, `PKT-09`, `PKT-11`, `PKT-12[0]`, `PKT-14[1]`, `PKT-14[2]`).
  - Raw precision under frozen definition (unsupported clocks and out-of-scope alerts both count as FP): **`6 / 14 = 42.9%`**.
  - Targeted challenge notices only (`PKT-01, 02, 03, 04, 08, 09, 10, 11, 12`, excluding `PKT-07` error and duplicate `PKT-12[1]`): `4 / 4 = 100%` finding precision, `0` FP.

### 2. Candidate quality & A/B/C/D distribution (re-scored against frozen rubric)

| Scope | Distinct findings | A (ready) | B (minor edit) | C (rework) | D (erroneous/unsupported) | Out-of-scope false alerts |
|---|---:|---:|---:|---:|---:|---:|
| Targeted challenge findings (`PKT-03, 09, 11, 12[0]`; `12[1]` dup excluded) | 4 | 0 | **4** (`PKT-03`, `PKT-09`, `PKT-11`*, `PKT-12[0]`) | 0 | 0 | 0 |
| Incidental full-patch findings (`PKT-13`, `PKT-14`) | 10 | **2** (`PKT-14[1]`, `PKT-14[2]`) | 0 | 0 | **4** (`PKT-13[0,3,4,5]`) | **4** (`PKT-13[1,2]`, `PKT-14[0,3]`) |
| **Total distinct findings** | **14** | **2** | **4** | **0** | **4** | **4** |

*\*Strict reading of `PKT-11` gives **C** because Disturbance Outbreak was folded into `additionalDeadlines` rather than a separate card as in 7.1 (`2 / 3 / 1 / 4` if strict).*

**Field-level extraction quality & audit notes:**
- **Raw dates, precision & primary `timeBasis`:** On the 6 verified non-D findings, raw dates and deterministic regional UTC conversions matched every reference value in [am-0-genshin.md](am-0-genshin.md) and ZZZ UTC+8 specs.
- **`ReviewedBatch.parse()` validation:** `7 / 15` raw findings passed `materializeReviewedBatch` (`PKT-03, 09, 11, 14[0..3]`), **including 2 out-of-scope false alerts** (`PKT-14[0]` referral, `PKT-14[3]` maintenance/compensation — schema validity is not correctness). The remaining `8 / 15` (all patch candidates `PKT-12[0,1]`, `PKT-13[3,4,5]` and yearless NTE candidates `PKT-13[0,1,2]`) were not schema-validated.
- **Quotes & attribution:** Every finding carried exact `sourceUrl`, `noticeId`, and section path. The quote audit flagged **2 quotes as `missing`** in [am-2a-v2-responses.json](am-2a-v2-responses.json): `PKT-12[1]` was verbatim apart from stripped `<t>` tags (matcher false negative), while `PKT-13[2]` (out-of-scope false alert) joined two separate lines with `" / "` and was genuinely not verbatim.
- **Observed minor semantic edits (B-grade patterns):**
  1. `title` / ID alignment with published `localStorage` keys (`"Epitome Invocation"` on `PKT-03`, `"Sacred Spirit Chronicle"` lacking `-version-7-2-battle-pass` on `PKT-09`, `"Stygian Onslaught"` lacking `-version-7-2` on `PKT-11`).
  2. `recognitionSubjects` over-inclusion (included 4★ weapons + `(Sword)`/`(Bow)` suffixes on `21982`; listed Battle Pass reward items on `PKT-12`).
  3. Redundant `"offset": "+08:00"` alongside `timeBasis: "server_local"` on Genshin `PKT-12` and `type: "shop"` vs `"other"`.
  4. Patch candidates have no `additionalDeadlines` field in `ReviewedBatch`, so summary wording still requires agent authoring.
- **Non-blinded preparation effort observation (descriptive only, NOT blinded control timing):**
  Because this session knew the answer key, timing cannot prove net savings (reserved for AM-2B). Qualitatively, turning Grade A/B candidates (`PKT-03, 09, 11, 12, 14[1,2]`) into ready `data/reviewed/*.json` entries required only ~1–2 minutes of verification and minor metadata edits per card (primarily title disambiguation and `recognitionSubjects` cleanup), with zero manual timezone arithmetic or quote hunting — whereas triaging the 3 Grade-D NTE patches and 4 out-of-scope items in `PKT-13`/`PKT-14` added noticeable review noise (~5–7 minutes).

---

## API usage, latency and spend

Tariff verified 2026-12-13 (`deepseek-flash`): off-peak (Sunday 2026-12-13 UTC)
\$0.15/1M input miss, \$0.003/1M input cache hit, \$0.60/1M output (incl. thinking);
peak \$0.30 / \$0.006 / \$1.20. Budget cap: **\$1.00 USD**.

| Metric | Value |
|---|---:|
| Packets processed | 16 (12 unique + 4 cache hits) |
| Paid API calls (incl. retries) | **14** (12 initial + 2 retries: 1 on `PKT-03`, 1 on `PKT-07`) |
| Pre-call fingerprint cache hits | **4** (`PKT-05, 06, 15, 16`) → **0** API calls |
| Total prompt tokens (hit / miss) | **100,460** (30,080 hit / 70,380 miss) |
| Total completion tokens (reasoning) | **69,633** (60,002 reasoning = 86.2%) |
| Total wall-clock time (14:38:45→14:43:31 UTC) | **285.7 s** (139.6 s on failed `PKT-07`; 11 completed packets avg **13.3 s**, range 0.9–36.6 s; total TTFB 10.98 s) |
| Actual spend (off-peak Sunday UTC) | **\$0.05243** (5.2% of \$1.00 cap; **\$0.03114** excluding failed `PKT-07`) |
| Peak-rate equivalent spend | **\$0.10485** (10.5% of \$1.00 cap) |

---

## Dual-role assessment and recommendations

### 1. Separate verdict by role (without weakening safety gates)

- **As a discrepancy detector — promising, blocked by 2 concrete fixes:**
  Perfect on abstentions (2/2), cache reuse (4/4), noise/already-covered non-NTE controls (3/3), and all completed Genshin omissions/changes/mutations (5/5 + 1/1 synthetic), and even surfaced two real live ZZZ 3.4 Section 8 omissions and one NTE omission. However, it **cannot be trusted unguarded** until:
  1. Large patch notes no longer starve JSON output at `max_tokens: 16384` (raise to `32768` as in `run-deepseek.ts`, lower `reasoning_effort` to `low`, or chunk multi-section Update Details by top-level section), and
  2. Prompt + deterministic post-filter explicitly **forbid** inferring an offset for `(server time)` on games without verified server-clock mapping, forbid upgrading `day → exact` without an explicit inline timezone, and filter expired/permanent-shop/maintenance/referral items per game policy.
- **As a structured candidate generator — strong:**
  Whenever detection was in scope and completed (`PKT-03, 09, 11, 12[0], 14[1,2]`), 100% of distinct candidates were Grade **A** or **B**, passed deterministic regional UTC conversion with zero arithmetic errors, and supplied verbatim quotes and explicit uncertainties; the `create_candidate` rows passed `ReviewedBatch` Zod validation while the `PKT-12` patch was not schema-validated. Separating semantic extraction (LLM) from UTC/ID/Zod normalization (code) worked cleanly.

### 2. Impact on AM-1 scope selection

1. **HSR full Lightward (`1457`) remains Priority #1 for AM-1** — and is *more* justified after AM-2A, because 25 KB multi-section Update Details notices are exactly where high-reasoning LLM passes risk hitting token limits, and HSR 4.7 ends Dec 23 (before 4.8 turnover).
2. **Genshin weapon pair (`21982`), Battle Pass (`21974`), and Stygian (`21168`):**
   `21982` remains a clean, bounded deterministic candidate (#2) if template recurrence justifies it; `21974` and `21168` can remain reviewed-only (already fast to check and well-suited to structured extraction if AM-2 is revisited later).
3. **Actionable incidental findings for AM-3A/AM-3B checklist (not automatic AM-1 expansion):**
   - ZZZ 3.4 Section `8. New Gameplay` contains two real limited-time events ending `2027/01/13 05:59 (UTC+8)` currently skipped by `zzz-steam-rss.ts`: *Enigma of the Labyrinth: Auction Tycoon* and *Opening Act: Enter the Knight*. Check/decide in the routine whether to add them via a focused reviewed PR.
   - NTE 1.5 Section `7. Other Content` contains `"Fortune's Bounty" Event` (`Nov 11 – Dec 23, 05:59 (server time)` → `day` precision only until NTE server mapping is verified).

### 3. Feasibility of AM-2B

- **AM-2B recommendation: `NO GO` now.** Under [AM-2-EVALUATION.md](../tasks/AM-2-EVALUATION.md), AM-2A `FAIL` cannot unlock AM-2B.
- **Recommended path forward:** Do **not** delay **AM-1** (HSR Lightward before Dec 23) or **AM-3B** for DeepSeek tuning. If the operator still wants a DeepSeek second-pass candidate generator alongside AM-3B, authorize a single capped **AM-2A v3** verification pass (using `max_tokens: 32768` / section chunking + strict timezone-inference ban + policy scope filter, ~\$0.06 expected cost) before reconsidering AM-2B.
