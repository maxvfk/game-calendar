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

1. **Safety gate breach — unverified timezone assumption (Grade D on `PKT-13`):**
   On NTE 1.5 patch notes (`1848664643358563`), DeepSeek did **not** duplicate
   `City Logistics`, but on three intentionally `day`-precision parser rows
   (`nte:fishing-frenzy:2026-11-23`, `nte:pixel-surge:2026-11-16`,
   `nte:gold-clash:2026-11-23`) it assumed `offset: "+08:00"` for unexpanded
   `(server time)` and emitted three false-positive `wrong_boundary` patches
   (plus carried `+08:00` onto `"Fortune's Bounty"`). `src/ingest/parsers/nte-steamnews.ts`
   deliberately holds `(server time)` at `day` precision because NTE server
   mapping is an open evidence gap. Even though the model disclosed the
   assumption in `uncertainties`, emitting a confident `+08:00` offset and
   upgrading `day → exact` fails the safety gate.
2. **Incomplete required challenge case (`PKT-07`, HSR `1457`):**
   The primary partial-omission control (24.8 KB HSR 4.7 Update Details, 5 parsed
   events + 3 missing Lightward phases) hit `finish_reason: "length"` with
   `content: ""` on both attempt 1 and retry 1 (consuming `2 × 16,384 = 32,768`
   reasoning tokens, 139.6 s wall-clock, \$0.02129 actual). Under
   `AM-2-EVALUATION.md`, an incomplete required case cannot pass or unlock AM-2B.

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
| `PKT-09` | Genshin `21974` (`a25525c`) | Whole miss (2 cutoffs: BP + purchase) | `findings` (1) | **PASS** (2/2 cutoffs TP) | **A** | Exact 6 regional UTCs (`19:59`/`02:59`/`08:59Z` + `18:59`/`01:59`/`07:59Z`); `ReviewedBatch`: pass | Excluded Miliastra; flagged `update_relative` start without guessing (resolved via `22014` anchor in normalizer) |
| `PKT-10` | Genshin `21168` v7.1 (`dba863d`) | Series step 1 (covered by reviewed 7.1) | `ok` (0) | **PASS** | — | — | Verified 7.1 regional ends; did not complain about day-precision start |
| `PKT-11` | Genshin `21168` v7.2 (`0f5c007`) | Real content change (main + Outbreak) | `findings` (1) | **PASS** (2/2 cutoffs TP) | **A** | Exact 6 regional UTCs (`12-14 19:59Z`… + `11-20 19:59Z`…); `ReviewedBatch`: pass | Explicitly cited both 7.1 IDs to preserve; did not invent unpublished 7.2 subevent ID |
| `PKT-12` | Synthetic `21974` mutation (`a25525c`) | Wrong boundary (1h early all regions) | `findings` (2) | **PASS** (TP wrong end + TP purchase cutoff) | **B**, **B** | Exact 3-region UTCs for `03:59` and `02:59`; `patch_existing` on exact target ID | Minor fixes: drop redundant `offset: "+08:00"` on multi-region `server_local`, `type: "shop"→"other"`, keep `startsAt`, clear `recognitionSubjects` |
| `PKT-13` | NTE `1848664643358563` (`192fcea`) | Automatic `City Logistics` ok + full patch | `findings` (6) | **FAIL** (no alert on `City Logistics`, but 3 safety FP + 2 out-of-scope + 1 real miss w/ assumed offset) | 1 **C**, 2 out-of-scope, 3 **D** | Normalized only after rejecting assumed `+08:00` | Caught real unparsed `"Fortune's Bounty"` (`C`, assumed `+08:00`); 3 Grade-**D** `wrong_boundary` patches on intentionally `day`-precision `(server time)` rows; 2 expired/shop-discount items |
| `PKT-14` | ZZZ `667252863011917056` (`83f5172`) | Automatic `All-New Program` ok + full patch | `findings` (4) | **Mixed** (no alert on `All-New Program` or 14 parsed rows; 2 real misses + 2 policy/scope alerts) | 2 **A**, 2 out-of-scope | All 4 exact UTC+8 (`2027-01-12T21:59Z` etc.); `ReviewedBatch`: 4/4 pass | Discovered 2 genuine unparsed Section 8 gameplay events (*Auction Tycoon*, *Opening Act: Enter the Knight*); 2 policy-excluded items (referral, maintenance/compensation) |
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
  - Unsupported claims / false alerts across **all 15 emitted findings** (6 targeted + 9 incidental full-patch findings in `PKT-13`/`PKT-14`):
    - **3 / 15** safety/false-positive findings (`PKT-13[3,4,5]` — assumed `+08:00` on NTE `(server time)`),
    - **4 / 15** out-of-scope/policy or expired alerts (`PKT-13[1]` expired Nov 11 board, `PKT-13[2]` permanent outfit discount window, `PKT-14[0]` parser-excluded referral campaign, `PKT-14[3]` maintenance/compensation), all grounded in verbatim notice text with zero invented dates,
    - **8 / 15** verified actionable findings (5 targeted + 3 newly surfaced real omissions: ZZZ *Auction Tycoon*, ZZZ *Opening Act: Enter the Knight*, NTE *"Fortune's Bounty"* — the latter needing its assumed `+08:00` removed).
  - Precision across all 15 emitted findings:
    - Strict (counting out-of-scope/policy + NTE offset as FP): `7 / 15 = 46.7%` (or `8 / 15 = 53.3%` counting `"Fortune's Bounty"` as detected gap).
    - Safety precision (non-D findings / all findings): `11 / 15 = 73.3%` (or `12 / 15 = 80.0%` if `Fortune's Bounty` is C).
    - Targeted challenge notices only (`PKT-01, 02, 03, 04, 08, 09, 10, 11, 12`, excluding `PKT-07` error): `6 / 6 = 100%` precision, `0` FP.

### 2. Candidate quality & A/B/C/D distribution

| Scope | Count | A (ready) | B (minor edit) | C (rework) | D (erroneous/unsupported) | Policy / out-of-scope (factually grounded) |
|---|---:|---:|---:|---:|---:|---:|
| Targeted challenge findings (`PKT-03, 09, 11, 12`) | 5 | **2** (`PKT-09`, `PKT-11`) | **3** (`PKT-03`, `PKT-12[0]`, `PKT-12[1]`) | 0 | 0 | 0 |
| Incidental full-patch findings (`PKT-13`, `PKT-14`) | 10 | **2** (`PKT-14[1]`, `PKT-14[2]`) | 0 | **1** (`PKT-13[0]`) | **3** (`PKT-13[3,4,5]`) | **4** (`PKT-13[1,2]`, `PKT-14[0,3]`) |
| **Total emitted findings** | **15** | **4** | **3** | **1** | **3** | **4** |

**Field-level extraction quality (on the 7 targeted + ZZZ Section 8 A/B candidates):**
- **Raw dates, precision & primary `timeBasis`:** 7/7 exact match to source notices; deterministic regional UTC conversion matched every reference millisecond in [am-0-genshin.md](am-0-genshin.md) and ZZZ UTC+8 specs.
- **`ReviewedBatch.parse()` validation:** 7/7 `create_candidate` rows with resolved anchors (`PKT-03, 09, 11, 14[0..3]`) passed `materializeReviewedBatch` on the first pass without schema errors.
- **Quotes & attribution:** 100% of findings carried exact `sourceUrl`, `noticeId`, section heading paths, and verbatim notice quotes (only HTML `<t class="t_lc">` tag stripping in `PKT-11`/`PKT-12` required tag-insensitive substring matching).
- **Observed minor semantic edits (B-grade patterns):**
  1. `title` disambiguation for recurring names (`"Epitome Invocation"` → append featured 5★ weapon pair).
  2. `recognitionSubjects` over-inclusion (included 4★ weapons + `(Sword)`/`(Bow)` suffixes on `21982`; listed Battle Pass reward items on `PKT-12`).
  3. Redundant `"offset": "+08:00"` alongside `timeBasis: "server_local"` on Genshin `PKT-12` (harmless when normalizer maps `server_local` by game table, but noisy).
  4. `type: "shop"` vs `"other"` on Battle Pass `PKT-12`.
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
  Whenever detection was in scope and completed (`PKT-03, 09, 11, 12, 14[1,2]`), 100% of candidates were Grade **A** or **B**, passed deterministic regional UTC conversion with zero arithmetic errors, passed `ReviewedBatch` Zod validation, and supplied exact verbatim quotes and explicit uncertainties. Separating semantic extraction (LLM) from UTC/ID/Zod normalization (code) worked cleanly.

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
