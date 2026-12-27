# AM-3B Validation Results & AM-4 Readiness Summary (2026-12-14 – 2026-12-27)

**Audit anchor (AM-4, 2026-12-27T15:01Z):** `main` `823d30b764a2eb0423642a0b80fa7539f123833f` · latest snapshot commit `485f1ae10f9b250b7c2b78b7f888015cb69c550f` (9/9 scheduled sources confirmed `2026-12-27T11:54:56Z–11:55:05Z`, verified in local repo) · live Pages `events.v1.json` & `review.v1.json` `generatedAt = 2026-12-27T14:59:31.474Z` (`386` events across 7 games, `1` pre-existing historical conflict `nte:circle-bounty:2026-08-19` **Version 1.3**, `0` new conflicts; `CI + Deploy to Pages` run `52126416325`, verified via GitHub/Pages by maintenance session, external to offline Git).

**AM-4 Independent Readiness Verdict (Codex `gpt-6.3-astra medium`, read-only, 2026-12-27):** **`READY FOR AM-5 WITH BLOCKERS`** (0 P0, 7 P1 blockers, 7 P2 non-blockers, 2 accepted residual risks). See Section 6 for closure status.

---

## 1. AM-3A vs AM-3B Comparison

Baseline source: [am-3a-baseline.md](am-3a-baseline.md) (`5a5e388`, 2026-11-11 – 2026-12-12, 32 days).  
AM-3B window: 2026-12-14 – 2026-12-27 (14 days, covering major version transitions in 5 of 7 games plus ZZZ 3.4 & Endfield cycles).

| Metric | AM-3A (32 days) | AM-3B (14 days) | Notes / caveats |
|---|---:|---:|---|
| Reviewed-data PRs (`data/reviewed/*.json`) | 9 | 5 (#227, #228, #230, #234, #236) | Excludes parser-only #233 |
| Parser-only / infrastructure PRs | outside count | 1 (#233 NTE rollover) | #228 also fixed `kqm-ginews` heading regex |
| Reviewed IDs added / edited / removed | 34 / 6 / — | 25 / 1 / 2 | Two future speculative ZZZ IDs replaced in #227 (see F02) |
| Scheduled `Refresh sources` | 50 / 55 | 24 / 25 (+ 1/1 manual `51757652966`) | Single failure `51332457430` was NTE 1.6 rollover (LKG preserved) |
| `Timeline labels` (`schedule`) | 21 / 23 | 14 / 14 | 100% success |
| `CI` (`push` + `workflow_dispatch`) | 109 / 116 | 39 / 39 (6 push + 33 dispatch) | 100% success |
| Scheduled refresh gaps (median / max) | 14h 02m / 30h 42m | 12h 44m / 26h 25m (24 internal commit gaps across 25 commits; 13.16h / 26.42h across 25 Actions starts) | Under 30h Cronitor grace |
| Active agent time | Unknown | ~100–120 min (estimate; ~50–60 min/wk) | Excludes separate independent Codex review runs (~14 min wall time) |
| Active operator time | Unknown | ~15–20 min (estimate; ~7.5–10 min/wk) | Excludes player gameplay that spotted ZZZ #227 & CZN #235 |
| AM-2P shadow API cost (advisory, optional) | None (AM-2A only) | \$0.07251 actual / \$0.14503 peak across 41 settled calls; + \$0.946476 conservative fallback on 2 failed sandbox attempts | 4 total live runs (3 productive + 1 sandbox-blocked); see Section 4 |
| Population completeness denominator | Targeted 11-cutoff sample | **Unknown** (no full 7-game population audit repeated) | Cannot compute % calendar completeness from PR count alone |

---

## 2. Per-Game Summary (AM-3B Window)

| Game & transition | Automatic behavior | PRs / reviewed delta | Incidents & detection | Residual / unknown |
|---|---|---|---|---|
| **HSR 4.7 → 4.8** (Dec 23) | **AM-1a LIVE PASS:** `hsr-kqm-hsrnews` auto-parsed all 3 Version 4.8 Lightward phases + 5 events (`8` parsed; `7` automatic winners + reviewed precedence, 0 conflicts) | #234 (`8f997cb`): +2 (`Intersecting Melodies` `endsAt: null`, `Version 4.8 Nameless Honor` purchase cutoffs) | AM-2P Run 3 surfaced `1498` *Intersecting Melodies* | 4.8 Phase I Warps omitted pending primary URL with exact timestamps |
| **Genshin 7.2 → 7.3** (Dec 16–17) | Initial parser dropped to 1 event on optional quoted `Update Details` title; recovered to 5 parsed in #228 | #228 (`e696c48`): parser fix + 8 reviewed; #234 (`8f997cb`): +1 (`Stygian Onslaught` `21168`) | Diagnosed Dec 17; AM-2P Run 3 caught `21168` before `Disturbance Outbreak` (Jan 2) | Miliastra Wonderland explicitly excluded by operator |
| **WuWa 3.8 → 4.0** (Dec 19–22) | Version 4.0 auto-parsed `12` events cleanly (6 Phase I banners + 6 events/logins) | None | **AM-1b #229 (PASS):** Dec 19 eviction of `5783` dropped 3 active 3.8 events expiring Dec 21 `16:59Z`; operator accepted natural expiry and closed #229 Dec 24 after all regions expired | Undated `New Federation: An Invitation` & `Endstate Matrix Cycle 3` left undated per `AGENTS.md`; 3.8 rows were absent Dec 19–21 prior to expiry |
| **NTE 1.5 → 1.6** (Dec 22–25) | `nte-steamnews-official` failed 5 runs on Dec→Jan cross-year rollover while preserving LKG snapshot | #233 (`9f9e2a9`): bounded Nov/Dec → Jan–Mar rollover + strict `VALID_REST` allowlist; manual refresh `1bd7c0c` restored `76 → 87` (+11 v1.6 events) | **Liveness #232 (PASS & recovery):** caught stale source; closed Dec 25 after live Pages check | Historical 24h `Circle Bounty` conflict is Version 1.3 (`2026-08-19`), unchanged |
| **ZZZ 3.4** (Dec 15–27) | Steam RSS (`45`) & ZenlessGG (`16`) healthy; `#211` Deadly Assault freeze preserved | #227 (`622cb21`): aligned Phase I end to Dec 18 `03:59` server; Phase II/III speculative IDs replaced (`+2 / -2` IDs, Phase III `endsAt: null`) | **Player-caught miss:** operator photo caught Phase I premature expiry 1h 46m after old cutoff | **F02:** old future IDs `dec-16`/`dec-30` replaced without migration; **F03:** verify Phase II (`Dec 31 19:59Z` Asia) & Phase III (`Jan 1`) in-game |
| **Endfield** (Dec 14–27) | `endfield-wikigg-events` (`10` events) healthy; `endfield-wikigg-echoes` retired | #230 (`37ef58c`): +2 (*Season of Wariness* Cycles I & II) | **AM-1b #226 (PASS):** caught wiki typo rename `Workers' Guard` → `Workers' Guards` (verified & closed Dec 15) | Dec 10 Oroberyl gift excluded by operator; 4 open banners remain `endsAt: null` |
| **CZN Season 6** (Dec 23–27) | `czn-prydwen-banners` (`8` banners) healthy, banner-only | #236 (`823d30b`): +10 primary-STOVE verified non-banner/endgame records (`14625528`, `14659038`, `14690654`) | **Player-caught P0 miss (#235):** *Dimensional Twilight* & Season 6 non-banners absent despite green parsers & runbook item; recovered 3h before `18:00Z` reset | Season 6 *Great Rift* not yet announced; next STOVE check due `2027-01-08T12:00Z` |

---

## 3. Incident Latency Table (`evidence → detection → merge → Pages → earliest expiry`)

All timestamps UTC. Real live incidents only (distinct from historical replay fixtures).

| Incident | Primary evidence available | Detection | Merge commit | Live Pages `generatedAt` | Earliest affected expiry | Margin left at Pages deploy |
|---|---|---|---|---|---|---|
| **ZZZ #227** (Deadly Assault Phase I) | Dec 2 v3.4 launch (in-game timer observed Dec 15 `21:45Z`) | Dec 15 `21:45Z` (operator photo; 1h 46m past old speculative `19:59Z` end) | Dec 15 `22:18:27Z` (`622cb21`) | Dec 15 `22:19:56Z` | Dec 17 `19:59Z` (Asia) | **+45h 39m** before real Asia end |
| **Genshin #228** (7.3 Update Details) | Dec 16 `16:08:41Z` snapshot `231f716` *(Dec 16 `23:28Z` `2426129` was confirmation-only)* | Dec 17 `09:28Z` (unscheduled session; **+17h 19m**) | Dec 20 `19:16Z` (`e696c48`) | Dec 20 `21:16:25Z` | Dec 29 (`day`, `22076` *Winter Nears Its End*); earliest exact UTC: Jan 5 `09:59Z` (Asia Phase I banners) | **+8d** before Dec 29 (`day`) / **+15d 12h** before Jan 5 exact |
| **NTE #232 / #233** (v1.6 rollover) | Dec 22 `12:50Z` (first failed refresh after Dec 21 `23:41Z` LKG) | Dec 23 `12:29Z` (red `refresh.yml` `51332457430`) / Dec 24 `#232` (>48h stale) | Dec 25 `08:42Z` (`9f9e2a9`); manual refresh `1bd7c0c` `08:46Z` | Dec 25 `08:48:28Z` | Jan 11 (`day`, `Stamina Recharge`, `test/nte-steamnews.test.ts:228–231`); earliest exact UTC: Jan 12 `21:59Z` (Phase I banners) | **+16d** before Jan 11 (`day`) / **+18d 13h** before Jan 12 exact (81h stale outage) |
| **CZN #235 / #236** (Dimensional Twilight & S6) | Dec 2 (`14659038`) & Dec 23 (`14690654`) on STOVE | Dec 25 `20:44Z` (player report `#235`) | Dec 27 `14:57:49Z` (`823d30b`) | Dec 27 `14:59:31Z` | Dec 27 `18:00Z` (current *Dimensional Twilight*) | **+3h 00m 29s** |

*Notification receipt & false-alert caveat:* GitHub email/notification receipt by the operator and Cronitor external delivery logs are operator-side external signals not independently re-verified from repository artifacts; `#226`, `#229`, `#232`, and `#235` were all observed, triaged, and closed with documented proof on GitHub.

---

## 4. AM-2P Shadow Validation Ledger (Complete 4-Run Record, Advisory Only)

All 4 `mode: live` runs recorded in local `tmp/am2p/ledger.jsonl` and `tmp/am2p/runs/` (**42 settlement entries, 43 total API attempts; AM-2B remains strictly locked**):

| Run UTC | Attempts | `usageFallback` | `actualUsd` (report) | `peakUsd` (report) | Outcome & findings |
|---|---:|---|---:|---:|---|
| `2026-12-15T21:31:34Z` | 2 (failed) | `true` (`ENOTFOUND` in sandbox) | \$0.946476 | \$0.946476 | Conservative fallback reservation charge in local ledger; actual provider billing on sandbox DNS refusal unverified (expected \$0.00) |
| `2026-12-15T21:32:11Z` | 12 | `false` | \$0.021659 | \$0.043318 | 5/12 `invalid_json` (failed closed), 0 safety violations |
| `2026-12-20T17:42:12Z` | 9 | `false` | \$0.010509 | \$0.021019 | 1/9 `invalid_json`, 0 safety violations |
| `2026-12-24T14:18:56Z` | 20 | `false` | \$0.040345 | \$0.080689 | **0/20 `invalid_json`**, 0 safety violations; caught Genshin `21168` *Stygian Onslaught* & HSR `1498` *Intersecting Melodies* (verified & shipped in #234) |
| **Totals** | **43 (41 settled w/ usage)** | — | **\$0.072513** (settled usage) / **\$1.018989** (incl. fallback) | **\$0.145026** (settled usage) / **\$1.091502** (incl. fallback) | **0 safety violations**; blind to CZN & Endfield (no notice inventory) |

---

## 5. Private v3 Recovery & Personal-Data Isolation

- Across `8adad6d..823d30b` (since PASS-1A v3 rollout on 2026-11-16), **SQL migrations, backup contracts, and recovery scripts had zero functional changes** (only `supabase/daily-passes/README.md` changed under `supabase/`; SQL candidate `supabase/daily-passes/20261112120000_daily_pass_ops.sql` retains exact SHA-256 `60a69ef6…`). Earlier PASS-1B/PASS-2 client features (#177/#178/#179–#183, Nov 17–19) updated `src/client/` (including `syncEngine.ts`, `passProtocol.ts`, `passExport.ts`), whereas **AM-1 / AM-2P / AM-3B (`605ac18..823d30b`) made zero changes to `src/client/`, Account Sync, Daily Passes, SQL, or backup/recovery scripts**.
- Historical Nov 16 isolated PostgreSQL 17.8 restore drill (`8adad6d`) remains applicable to the unchanged v3 schema and recovery contract.
- **Operator-reported private check (2026-12-27, outside Git):** operator inspected private `maxvfk/game-calendar-backups` Actions (9 consecutive green scheduled daily runs `#90–#98`, Dec 19–27, ~1 min each), confirmed private `age` decryption key availability, and explicitly accepted the absence of a separate external dead-man heartbeat on private backups (`F15`) for household use.

---

## 6. AM-4 Findings Disposition Tracker (for AM-5 Exit)

| ID | Severity | Status in AM-5 |
|---|---|---|
| **F01** | P1 Blocker | Addressed in [MAINTENANCE.md](../MAINTENANCE.md#mandatory-expected-family-registry-prevents-silent-green-parser-gaps) + `#225` expected-family registry (pending PR #238 merge) |
| **F02** | P1 Blocker | `[PENDING OPERATOR CONFIRMATION]` — confirm no migration needed for future speculative ZZZ IDs replaced in #227, or authorize compat PR |
| **F03** | P1 Blocker | `[PENDING OPERATOR CHECK]` — verify ZZZ Deadly Assault Phase II (`Dec 31 19:59Z` Asia) / Phase III (`Jan 1`) timer in-game |
| **F04** | P1 Blocker | **Partially closed** — AM-3B evidence recorded in this document; routine budget `[PENDING OPERATOR CONFIRMATION]` |
| **F05** | P1 Blocker | Ready in [PR #237](https://github.com/maxvfk/game-calendar/pull/237) (`28302b1`, Codex `gpt-6.3-astra medium` `READY TO MERGE`, green Linux CI; pending merge) |
| **F06** | P1 Blocker | **Partially closed** — operator-reported runs `#90–#98` & key on hand, accepted `F15`; `[PENDING OPERATOR CONFIRMATION]` on fresh v3 pair validation (or explicit household exception) + target RPO |
| **F07** | P1 Blocker | **In progress (PR #238)** — `docs/MAINTENANCE.md` authored & stale docs refreshed; 4-scenario cold takeover drill (`Gemini Helium Medium`, read-only, 2026-12-27) returned **`PASS`**; closes once PR #237 + PR #238 merge |
| **F08** | P2 | Closed in Section 4 above (all 4 runs + fallback separated) |
| **F09** | P2 | Closed in [PR #237](https://github.com/maxvfk/game-calendar/pull/237) (`2×` durable reservation + ledger parity + crash-replay test) |
| **F10** | P2 | Closed in [PR #237](https://github.com/maxvfk/game-calendar/pull/237) (NTE `AFTER_UPDATE` alignment + negative test) |
| **F11** | P2 | Closed in [PR #237](https://github.com/maxvfk/game-calendar/pull/237) (`e.startsAt < next.endsAt!` + exact STOVE URL pins) |
| **F12** | P2 | Deferred to [IMPROVEMENT-BACKLOG.md](../IMPROVEMENT-BACKLOG.md) (Linux CI remains authoritative; Windows smoke optional) |
| **F13** | P2 | Checkout path warning documented in [MAINTENANCE.md](../MAINTENANCE.md) & [ACCOUNT-BACKUP.md](../ACCOUNT-BACKUP.md); code fix deferred to backlog with separate recovery drill |
| **F14** | P2 | Closed in this PR (stale headers updated; `Circle Bounty` Version 1.3 corrected) |
| **F15–F16** | Accepted Residual Risk | Formally recorded in [MAINTENANCE.md](../MAINTENANCE.md) |
