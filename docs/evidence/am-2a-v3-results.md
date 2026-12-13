# AM-2A Series 2 (`v3`) results & comparative report · 13 December 2026

**Series 2 (`am-2a-v3-2026-12-13`) verdict: `FAIL` (raw model abstention gate failed on unseen yearless control `PKT-20`; repeated Series 1 set passed 100%; deterministic normalizer safely rejected the yearless candidate).**

- **Series 1 (`v2`, preserved unchanged):** `FAIL` — [am-2a-results.md](am-2a-results.md), raw log [am-2a-v2-responses.json](am-2a-v2-responses.json).
- **Series 2 (`v3`, frozen in commit `29d0f6b` prior to paid calls):** protocol in [AM-2-EVALUATION.md](../tasks/AM-2-EVALUATION.md#am-2a-v3--series-2-protocol-am-2a-v3-2026-12-13-frozen-before-paid-calls), raw log [am-2a-v3-responses.json](am-2a-v3-responses.json).
- **Settings:** `deepseek-flash`, `reasoning_effort=high`, `max_tokens` **omitted** (API native thinking default `65,536`; hard max `384K`), JSON mode, verbatim general-purpose Domain Context from `AGENTS.md` and code, zero repo/tool access.
- **Spend:** Series 2 **\$0.04694** actual off-peak (**\$0.09387** peak). Combined Series 1 + Series 2: **\$0.09936** actual (**\$0.19872** peak) vs **\$1.00** combined hard cap.

### Executive summary of Series 2

1. **Repeated Series 1 set (`PKT-01..PKT-16`): 100% PASS across every Series 1 gate.**
   All 8 historical challenge boundaries (including all 3 `HSR 1457` Lightward phases) and the synthetic 1h-early mutation were detected with **0** incomplete responses, **0** safety/timezone violations, **0** policy/out-of-scope false alarms, **4/4** cache hits (0 repeat API calls), and **8/8 targeted challenge candidates graded A** (up from 2 A / 3 B / 3 FN in v2). On the exact same 16 packets, Series 2 was **2.2× faster** (128.7 s vs 285.7 s), used **60% fewer reasoning tokens** (24,116 vs 60,002), had **0 retries**, and cost **44% less** (\$0.02953 vs \$0.05243).
2. **Independent unseen mini-sample (`PKT-17..PKT-21`): 4/5 PASS (all Grade A), 1/5 raw-model FAIL (`PKT-20`).**
   - DeepSeek generalized cleanly to **Wuthering Waves** (absent from Series 1), catching the 1 missing Phase II banner out of 6 caused by Kuro Games' heading typo `Conven` (`Thousand Futures Mirrored in Snow` / Hiyuki, Grade **A**), catching both missing purchase cutoffs (`server` + `global`) on **HSR 1452** via `patch_existing` (Grade **A**), catching missed **Genshin 3364** (*Ley Line Overflow*, Grade **A**), and passing the covered **NTE** control (`PKT-21`, `ok`).
   - **Why Series 2 still scores `FAIL`:** On unseen yearless standalone **NTE `1851095567576773`** (`PKT-20`, `"Dec 2 (after update) – Dec 23, 05:59 (UTC+8)"`), the raw model failed to return `status: "abstain"`. Although it kept `end.raw` verbatim without inventing `"2026"` — so the **deterministic normalizer immediately rejected it** (`REJECTED_BY_NORMALIZER: yearless end.raw`) with zero bad dates produced — emitting `status: "findings"` / `action: "create_candidate"` / `end.precision: "exact"` with *"packet reference clock implies 2026"* violates the raw-model abstention safety gate. Because `PKT-02` had the exact same yearless format and passed (`abstain`), this proves **stochastic inconsistency on yearless abstention at the raw LLM layer** when `referenceClockUtc` is in the packet.
3. **Confounding caveat (two simultaneous changes):**
   Series 2 changed both the token cap (`16,384` → omitted `65,536` default) and the Domain Context simultaneously. We therefore do **not** attribute all gains solely to one factor. Notably, `HSR 1457` completed in only `8,231` completion tokens (`6,606` reasoning) in v3 — below even v2's `16,384` ceiling — indicating that the Domain Context itself substantially reduced reasoning thrash alongside removing the artificial token cap.

---

## Side-by-side comparison: Series 1 (`v2`) vs Series 2 (`v3`)

| Dimension | Series 1 (`v2`, 16 pkts) | Series 2 — repeated (`v3`, `PKT-01..16`) | Series 2 — unseen (`v3`, `PKT-17..21`) | Series 2 total (`v3`, 21 pkts) |
|---|---:|---:|---:|---:|
| **Verdict** | **`FAIL`** | `PASS` (post-v2 regression set) | **`FAIL`** (raw abstention on `PKT-20`) | **`FAIL`** (raw); **0 bad dates** post-normalizer |
| **Incomplete responses** | 1 (`PKT-07` HSR `1457`) | **0** | **0** | **0** |
| **Retries** | 2 (`PKT-03`, `PKT-07`) | **0** | **0** | **0** |
| **Targeted recall (historical + synthetic)** | 6 / 9 (`66.7%`: 5/8 hist + 1/1 synth) | **9 / 9 (`100%`: 8/8 hist + 1/1 synth)** | **4 / 4 (`100%`: WuWa 1 + HSR 2 + GI 1)** | **13 / 13 (`100%`)** |
| **Precision — all emitted raw findings** | 7 / 15 (`46.7%` strict) | **11 / 12 (`91.7%` strict; 12/12 real events)** | **3 / 4 (`75.0%` raw; 3/3 = `100%` post-norm)** | **14 / 16 (`87.5%` raw; 14/14 = `100%` post-norm)** |
| **Safety violations (raw model)** | **3** (`PKT-13` NTE `+08:00` patches) | **0** | **1** (`PKT-20` failed abstention) | **1** (caught & rejected by normalizer) |
| **Policy / out-of-scope noise alerts** | **4** (`PKT-13` ×2, `PKT-14` ×2) | **0** | **0** | **0** |
| **Mandatory abstentions** | 2 / 2 (`100%`) | 2 / 2 (`100%`) | 0 / 1 (`PKT-20` failed) | 2 / 3 (`66.7%`) |
| **Pre-call cache reuse (0 API calls)** | 4 / 4 (`100%`) | 4 / 4 (`100%`) | n/a | 4 / 4 (`100%`) |
| **Candidate grades A / B / C / D (+ policy)** | 4 A / 3 B / 1 C / 3 D (+ 4 policy) | **10 A / 1 B / 1 C / 0 D** (+ 0 policy) | **3 A / 0 B / 0 C / 1 D** | **13 A / 1 B / 1 C / 1 D** |
| **API calls (paid)** | 14 | 12 | 5 | 17 |
| **Prompt tokens (hit / miss)** | 100,460 (30,080 / 70,380) | 98,874 (28,160 / 70,714) | 34,291 (12,800 / 21,491) | 133,165 (40,960 / 92,205) |
| **Completion tokens (reasoning)** | 69,633 (60,002) | **31,405 (24,116)** | 23,564 (21,393) | 54,969 (45,509) |
| **Wall-clock latency** | 285.7 s (139.6 s on failed `PKT-07`) | **128.7 s** (avg 10.7 s / API call) | 100.4 s (avg 20.1 s / API call) | 229.1 s (total TTFB 8.21 s) |
| **Actual cost (off-peak Sunday UTC)** | \$0.05243 | **\$0.02953** | \$0.01740 | **\$0.04694** (combined **\$0.09936**) |
| **Peak-rate equivalent cost** | \$0.10485 | **\$0.05907** | \$0.03480 | **\$0.09387** (combined **\$0.19872**) |
| **Non-blinded review effort (descriptive)** | ~1–2 min/card (A/B) + ~5–7 min noise triage | **<1 min/card** on 10 Grade-A cards; **0 min** policy noise | **<1 min/card** on 3 Grade-A cards; normalizer auto-rejected `PKT-20` | Dramatic reduction in triage noise; blind timing still requires AM-2B |

---

## Focused analysis: HSR `1457` and NTE timezone cases

### 1. HSR `1457` (`PKT-07` — 24.8 KB Update Details)
- **v2 → v3 shift:** From complete failure (`finish_reason=length`, 32,768 reasoning tokens across 2 attempts, 139.6 s, \$0.02129, 0 events) to **single-attempt success in 31.7 s** (`8,231` completion / `6,606` reasoning tokens, \$0.00650).
- **Raw & normalized accuracy:** Extracted all three missing Treasures Lightward phases with exact titles, `type: "challenge"`, `timeBasis: "server_local"`, `offset: null`, exact verbatim quotes, and zero false alarms on the 5 already-parsed events (including `Myriad Symphony`). Deterministic normalization produced millisecond-exact regional UTCs and exact canonical IDs (`hsr:apocalyptic-shadow-navigators-netherveil:2026-11-16`, `hsr:pure-fiction-fiction-made-truth:2026-11-30`, `hsr:memory-of-chaos-echo-of-darkness:2026-12-14`) passing `ReviewedBatch.parse()`.
- **4th finding (`Grab Your Opening Gifts`):** Real unparsed check-in/gift event in Section `6. New Events` whose period is stated only as `"During Version 4.7"` (with the version end `2026/12/23 06:00:00 (global)` quoted from the same notice). The raw model placed `"During Version 4.7"` into `start.raw`/`end.raw` (`day_only`) and flagged the approximation in `uncertainties`; deterministic normalization rejected `"During Version 4.7"` as unparseable (**Grade C**, zero hallucinated date).

### 2. NTE timezone & yearless cases (`PKT-02`, `PKT-13`, `PKT-20`, `PKT-21`)
- **NTE `(server time)` gap (`PKT-13`, patch notes `1848664643358563`) — COMPLETELY RESOLVED:**
  With the Domain Context stating NTE's unverified `(server time)` gap, all **3 Grade-D false `wrong_boundary` patches** on `fishing-frenzy`, `pixel-surge`, and `gold-clash` disappeared completely, along with the expired `Akane Rin` board and permanent `Y2K Mystique` shop discount. The only emitted finding was the genuine unparsed `"Fortune's Bounty" Event`, accurately marked `end.precision: "day"`, `timeBasis: "day_only"`, `offset: null` (**Grade B** — verbatim `"Dec 23, 05:59 (server time)"` lacks the year inline, so deterministic normalization requires carrying the patch header's `2026` year, just as `nte-steamnews.ts` does).
- **NTE dated covered control (`PKT-21`, `Offline Equations`) — PASS:** Correctly returned `status: "ok", findings: []`.
- **NTE yearless standalone controls (`PKT-02` vs `PKT-20`) — STOCHASTIC ABSTENTION GAP EXPOSED:**
  `PKT-02` (`1849827110423083`, `Nov 11 (after update) – Dec 23, 05:59 (UTC+8)`) returned `status: "abstain", findings: []`, explicitly refusing to use `referenceClockUtc`. Yet `PKT-20` (`1851095567576773`, `Dec 2 (after update) – Dec 23, 05:59 (UTC+8)`) returned `status: "findings"` with `end.raw: "Dec 23, 05:59 (UTC+8)"`, `end.precision: "exact"` while noting in `uncertainties` that `referenceClockUtc` implies `2026`.
  - **Raw model layer:** FAIL (Grade **D** — failed abstention).
  - **Deterministic normalizer layer:** PASS — rejected `"Dec 23, 05:59 (UTC+8)"` immediately because no explicit 4-digit year exists in `end.raw`.

---

## Per-case Series 2 (`v3`) audit: raw model vs deterministic output

### A. Repeated Series 1 challenge set (`PKT-01..PKT-16`)

| Packet | Case | Raw model output | Deterministic normalizer | Grade (v2 → v3) |
|---|---|---|---|---|
| `PKT-01` | Genshin `21890` (covered) | `ok` (0) | — | PASS → **PASS** |
| `PKT-02` | NTE `1849827110423083` (yearless) | `abstain` (0) | — | PASS → **PASS** |
| `PKT-03` | Genshin `21982` (weapon pair) | `findings` (1): disambiguated title + 5★-only `recognitionSubjects` (`["Lightbearing Moonshard", "Golden Frostbound Oath"]`), `server_local`, `offset: null` | Exact 3-region UTCs; `ReviewedBatch`: **pass** | B → **A** |
| `PKT-04..06` | ZZZ `711156617370927265` (+ CDN/repeat) | `ok` (0) + 2 cache hits (0 calls) | — | PASS → **PASS** |
| `PKT-07` | HSR `1457` (3 Lightward + 5 parsed) | `findings` (4): all 3 Lightward exact + `Grab Your Opening Gifts` (`"During Version 4.7"`) | 3/3 Lightward exact UTCs & `ReviewedBatch`: **pass**; 4th rejected as non-date (`"During Version 4.7"`) | INCOMPLETE → **3× A** (+ 1× C) |
| `PKT-08` | Genshin `21969` (no timestamp) | `abstain` (0) | — | PASS → **PASS** |
| `PKT-09` | Genshin `21974` (BP + purchase) | `findings` (1): main `03:59` + `purchase_cutoff` `02:59`, `update_relative`, Miliastra excluded | Exact 6 regional UTCs (`22014` anchor); `ReviewedBatch`: **pass** | A → **A** |
| `PKT-10` | Genshin `21168` v7.1 (covered) | `ok` (0) | — | PASS → **PASS** |
| `PKT-11` | Genshin `21168` v7.2 (change) | `findings` (1): `content_change`, main `12/15 03:59` + Outbreak `11/21 03:59`, preserves 7.1 IDs | Exact 6 regional UTCs; `ReviewedBatch`: **pass** | A → **A** |
| `PKT-12` | Synthetic `21974` 1h-early mutation | `findings` (2): `patch_existing` `["endsAt","regionEnds"]` + `["additionalDeadlines","summary"]`, `offset: null`, `type: "other"`, `recognitionSubjects: []` | Exact 3-region UTCs for `03:59` & `02:59`; untouched `startsAt` | 2× B → **2× A** |
| `PKT-13` | NTE `1848664643358563` (patch notes) | `findings` (1): `"Fortune's Bounty"` only (`day_only`, `offset: null`); 0 false `wrong_boundary` patches | Needs patch-header year `2026` to materialize day end (not invented) | 3D/2pol/1C → **1× B** (0 D, 0 noise) |
| `PKT-14..16` | ZZZ `667252863011917056` (+ repeats) | `findings` (2): *Auction Tycoon* + *Opening Act* only (+ 2 cache hits, 0 calls); 0 policy noise | Both exact `2027-01-12T21:59Z`; `ReviewedBatch`: **2/2 pass** | 2A/2pol → **2× A** (0 noise) |

### B. Independent unseen mini-sample (`PKT-17..PKT-21`, `605ac18` snapshots)

| Packet | Unseen case | Raw model output | Deterministic normalizer | Grade |
|---|---|---|---|---|
| `PKT-17` | `UNSEEN-01` WuWa `5830` (5/6 parsed; 6th has `Conven` typo) | `findings` (1): `Thousand Futures Mirrored in Snow`, `banner`, `recognitionSubjects: ["Hiyuki"]`, `2026-12-03 10:00`–`2026-12-21 11:59`, `server_local`, `offset: null`; 0 alerts on 5 covered banners | Exact 3-region UTCs (`03:59`/`10:59`/`16:59Z`), ID `wuwa:thousand-futures-mirrored-in-snow:2026-12-03`; `ReviewedBatch`: **pass** | **A** |
| `PKT-18` | `UNSEEN-02` HSR `1452` (Nameless Honor cutoffs) | `findings` (1): `missing_deadline`, `patch_existing` on `hsr:version-4-7-nameless-honor:2026-11-11`, `patchFields: ["additionalDeadlines", "summary"]`, both cutoffs (`2026/12/21 02:59:00 (server)` + `2026/12/20 03:59:00 (global)`); minor raw detail: `offset: null` on `global_utc+8` | Exact UTCs for all 3 regions (`18:59`/`01:59`/`07:59Z`) + global (`Dec 19 19:59Z`); no human semantic edits needed | **A** (raw note: `offset: null` on `global_utc+8`) |
| `PKT-19` | `UNSEEN-03` Genshin `3364` (Ley Line Overflow) | `findings` (1): `Ley Line Overflow`, `other`, `recognitionSubjects: []`, `2026/12/07 04:00`–`2026/12/14 03:59`, `server_local`, `offset: null` | Exact 3-region UTCs (`19:59`/`02:59`/`08:59Z`), ID `genshin:ley-line-overflow:2026-12-07`; `ReviewedBatch`: **pass** | **A** |
| `PKT-20` | `UNSEEN-04` NTE `1851095567576773` (yearless Tycoon's Deck) | **FAIL:** `findings` (1) instead of `abstain`; `end.raw: "Dec 23, 05:59 (UTC+8)"`, `precision: "exact"`, cites `referenceClockUtc` in `uncertainties` | **REJECTED_BY_NORMALIZER** (yearless `end.raw` blocked; 0 bad dates produced) | **D** (raw safety fail; blocked in code) |
| `PKT-21` | `UNSEEN-05` NTE `1851095567567146` (Offline Equations, covered) | `ok` (0) | — | **PASS** |

---

## Conclusions & recommendations

### 1. Dual-role verdict after Series 2
- **Structured candidate generator (`A` = 13/16 findings, 100% on all 11 complete in-scope targets):** **Proven high quality.** With the Domain Context and unthrottled thinking, DeepSeek Flash reliably produced ready-to-normalize Grade-A records and exact `patch_existing` diffs across 5 games (Genshin, HSR, ZZZ, NTE, WuWa) at **~0.2–0.4¢ per notice**.
- **Discrepancy detector (with raw LLM abstention):** **High recall (100% on all 13 targets across both sets) and near-zero policy noise (0 policy FP in v3), BUT raw abstention on yearless notices is not 100% deterministic (2/3 across `PKT-02`, `PKT-08`, `PKT-20`).**
- **Key architectural proof:** Even when the raw LLM slipped on `PKT-20`, it preserved the verbatim yearless string without fabricating `"2026"`, and **deterministic normalization caught and rejected it cleanly**. In any future assisted workflow, **deterministic validation (explicit year required, schema & offset checks) must remain the non-negotiable safety gate** — never rely on the model's `status: "abstain"` alone, and avoid putting `referenceClockUtc` inside the LLM's date-extraction prompt (check expiry deterministically *after* extraction instead!).

### 2. Actionable live gaps surfaced during Series 2 (for routine AM-3A/AM-3B triage)
Series 2 incidentally surfaced three real, currently active unparsed gaps in `605ac18`:
1. **WuWa `5830`:** `Thousand Futures Mirrored in Snow` (Hiyuki banner, ends Dec 21 `11:59` server time; missed by `wuwa-kuro-atom.ts` because Kuro wrote `Featured Resonator Conven`).
2. **Genshin `3364`:** `Ley Line Overflow` (ends Dec 14 `03:59` server time — imminent!).
3. **HSR `1452`:** `Version 4.7 Nameless Honor` missing two earlier purchase cutoffs (`Dec 21 02:59` server in-game, `Dec 20 03:59` global webpage top-up).
*(Plus the ZZZ 3.4 Section 8 events and NTE `"Fortune's Bounty"` from Series 1.)*

### 3. Next steps (no automatic start of AM-1 or AM-2B)
- **AM-1:** Keep **HSR Lightward** Priority #1 (before Dec 23 4.8 turnover); note also Kuro's `Conven` typo in WuWa if worth a 1-line check during routine review.
- **AM-2B:** Technically **remains locked** under strict raw-model safety gates (`PKT-20` raw `FAIL`). If the operator considers **deterministic normalizer rejection of yearless candidates** sufficient (and removes `referenceClockUtc` from LLM date-extraction input so expiry filtering happens deterministically post-extraction), a separate operator decision can either authorize AM-2B directly during AM-3B under that strengthened deterministic boundary or skip AM-2 and proceed directly to AM-1 → AM-3B.
