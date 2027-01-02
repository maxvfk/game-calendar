# Improvement backlog

Last reconciliation **2026-12-27** against `main` `823d30b`. Earlier decisions remain historical rationale.

**Current direction:** [AUTONOMOUS-MAINTENANCE](tasks/AUTONOMOUS-MAINTENANCE.md) → [MAINTENANCE.md](MAINTENANCE.md) (AM-5 candidate).
- **AM-0** accepted 2026-12-13 ([#215](https://github.com/maxvfk/game-calendar/pull/215), [#216](https://github.com/maxvfk/game-calendar/pull/216)); **AM-3A** recorded the [baseline](evidence/am-3a-baseline.md).
- **AM-2A** Series 1 `v2` & Series 2 `v3` both ended in `FAIL` (combined spend \$0.09936 actual / \$0.19872 peak). **AM-2B remains strictly locked.** Optional advisory **AM-2P** shipped in [#222](https://github.com/maxvfk/game-calendar/pull/222) (`33d1f30`).
- **AM-1** shipped **AM-1a** (HSR Lightward, [#224](https://github.com/maxvfk/game-calendar/pull/224), validated live on HSR 4.8) and **AM-1b** (`turnover-continuity`, [#221](https://github.com/maxvfk/game-calendar/pull/221), 2/2 real catches).
- **AM-3B** (Dec 14–27) and **AM-4** independent readiness audit (`READY FOR AM-5 WITH BLOCKERS`) are summarized in [am-3b-results.md](evidence/am-3b-results.md). Technical hardening (`F05`, `F09`, `F10`, `F11`) is prepared in [#237](https://github.com/maxvfk/game-calendar/pull/237).
- **Deferred AM-4 P2 items (backlog):**
  - **F12 (Windows / Linux parity):** Linux CI remains authoritative; document/maintain optional Windows smoke checks and clean up CRLF/symlink test sensitivity if prioritized.
  - **F13 (`scripts/czn-cutover/production.ts` path quoting):** `git -C <URL pathname>` breaks on checkout paths with spaces or `%`; safe checkout path is documented in [ACCOUNT-BACKUP.md](ACCOUNT-BACKUP.md#production-handoff--v3) — code fix requires a separate reviewed PR with isolated recovery drill.
Each milestone needs explicit GO.

**Deferred / non-blocking:** further Russian-label automation, artwork, recognition-first Event Detail, new UI features, optional Account/User S6b hardening, and Google OAuth publishing before open public sign-in. Timeline v2 [PR #115](https://github.com/maxvfk/game-calendar/pull/115) remains draft/NO GO. PR #175 was closed as superseded by the accepted Russian-label pilot.

Intake for observations from normal use on phone and desktop. Discuss and
refine feedback in ChatGPT before moving an item into an implementation group.
The older `docs/FEEDBACK.md` records a separate first-release review.

For each item, use this compact format:

- **Title:** short, searchable name
  - **Observation:** what happened and how to reproduce it, if known
  - **Desired behavior:** what should happen instead
  - **Area:** UI / interaction / data clarity / new feature / maintenance
  - **Priority:** urgency if known; otherwise undecided
  - **Status:** observed / refined / approved / in progress / resolved / deferred
  - **Notes / constraints:** optional evidence, screenshots, affected device,
    stable IDs or source-date limits

## Observed issues / feedback

- **Title:** Endfield Echoes of War — current Phantasia cycle deadline absent
  - **Observation:** operator's in-game screenshot (2026-10-22) shows `Сезон фантазий` 14.10–05.11.2026 and `Цикл фантазий` with **9h08 until the next cycle**, but the upcoming cycle transition is not visible in the calendar. This is not the Nov 5 season-end deadline.
  - **Desired behavior:** current, independently sourced Endfield cycle deadlines visible as Endgame/challenge rows without inventing recurrence or discarding contradicting timestamps.
  - **Area:** source ingestion / event coverage / time-sensitive endgame
  - **Priority:** WATCH: recheck only a newly confirmed missing cycle; do not reopen historical October deadlines
  - **Status:** historical cycle I/II corrected in [PR #58](https://github.com/maxvfk/game-calendar/pull/58); a western recurring Echoes wiki header slip was fixed in [PR #170](https://github.com/maxvfk/game-calendar/pull/170); future recurrence/source coverage remains evidence-gated
  - **Notes / constraints:** existing `docs/research/endfield-recurring-endgame.md` §16 confirms Phantasia's western Cycle I source contradiction and safe `rejected`/LKG behavior. New user screenshot is first-hand evidence of cycle-rotation impact, not proof of an exact UTC boundary; it contains user-identifying account UI and was not uploaded publicly. Focused follow-up: `docs/tasks/ENDFIELD-ECHOES-PHANTASIA-CYCLE-COVERAGE.md`. Do not weaken source-health or synthesize 7-day periods.

- **Title:** Audit real per-game daily reset clocks and regional server mappings
  - **Observation:** Historical 2026-10-21 report of disputed reset countdowns. The subsequent CZN GO 1–3 established and verified its separate 18:00 UTC reset; the seven-game clock research identified remaining game/region evidence gaps, notably NTE. Do not treat the old claim that CZN lacks a reset rule as current.
  - **Desired behavior:** verify authoritative per-game daily reset instants for shipped games and relevant regions, compare to calculated app times, distinguish known vs unknown and DST, then propose a separate safe correction.
  - **Area:** reset scheduling / data correctness / personal daily keys
  - **Priority:** operator-observed follow-up; research-first, separate from UI-polish
  - **Status:** research completed 2026-10-22 and CZN reset corrected/accepted; unverified clocks/regions remain WATCH, with no blanket reset migration approved
  - **Notes / constraints:** `docs/tasks/DAILY-RESET-CLOCK-AUDIT.md`. `dayKey` feeds persisted daily logs/streaks and account sync: changing clock constants without analyzing existing data can shift historic day keys. Do not guess unverified hours or mix event banner boundaries with daily-task resets.

- **Title:** Timeline Ending soonest hides titles rather than truncating on phone
  - **Observation:** Android Chrome operator screenshot 2026-10-21 has several otherwise visible event bars showing only game, TypeBadge and urgency dot, whereas wider desktop displays identities. `fitTimelineContent()` in `Ending soonest` currently returns `identity: 0` if the complete measured identity cannot fit after game+badge, even when part of it would fit; an old unit test codifies this.
  - **Desired behavior:** show an ellipsized event recognition/title fragment whenever genuinely usable measured width remains, retaining the accepted high-priority compact TypeBadge; game text can yield if it prevents an otherwise useful identity. Keep truthful deadlines and full accessible names.
  - **Area:** Timeline UI / responsive readability
  - **Priority:** resolved in PR #46
  - **Status:** resolved / operator accepted 2026-10-21
  - **Notes / constraints:** `docs/tasks/TIMELINE-LABEL-TRUNCATION-FIX.md`. Implemented in PR #46. The operator confirmed the deployed fix works normally after Work completion; the exact manual device/zoom coverage was not itemized. Preserved M2 temporal viewport, badge priority and accessibility. Narrow scrolled-off event tails may legitimately lack label.

- **Title:** Compact mobile header, account status and wrapped filters
  - **Observation:** after accepted Timeline M2, a phone screenshot showed that the independent account/sync text strip, live/upcoming subtitle, horizontal type-filter strip and Focus strip consume much of the usable viewport.
  - **Desired behavior:** use one compact phone header with small EVENTCLOCK logo, Filters toggle, Checklist/Timeline selector and truthful account/sync-status button at far right. Keep filters collapsed by default; expanded panel shows all type and enabled-game Focus chips with wrapping, a Reset filters control and an explicit collapse button. The header toggle must close it too.
  - **Area:** mobile UI / interaction / auth-status presentation
  - **Priority:** complete
  - **Status:** resolved in [PR #39](https://github.com/maxvfk/game-calendar/pull/39) and [PR #40](https://github.com/maxvfk/game-calendar/pull/40); implemented and browser-validated
  - **Notes / constraints:** Implemented compact mobile header, collapsible wrapped filters and account disclosure. The separate `All types` toggle was already completed in PR #37. Preserve existing behavior; the linked task is historical, not an instruction to reimplement.


- **Title:** Audit date/time precision downgrades against exact source timestamps
  - **Observation:** CZN Sereniel/Peko exposed day-only deadlines despite candidate machine clocks. Historical Oct 21 00:00Z end is now independently confirmed by official banner + maintenance notices; generic Prydwen timestamps still contain real conflicts.
  - **Desired behavior:** enrich only independently verified event boundaries, preserving conservative handling of ambiguous machine/server clocks.
  - **Area:** source ingestion / time precision / data clarity
  - **Priority:** verified individual corrections complete; further changes require fresh dated evidence
  - **Status:** CZN six verified boundaries fixed in [PR #59](https://github.com/maxvfk/game-calendar/pull/59), two Genshin regional Phase II ends in [PR #60](https://github.com/maxvfk/game-calendar/pull/60); unverified source-time cases remain WATCH
  - **Task:** [EVENT-TIME-PRECISION-AUDIT](tasks/EVENT-TIME-PRECISION-AUDIT.md); [full seven-game findings](research/event-time-precision-audit.md).
  - **Implementation handoffs:** [CZN verified banner precision](tasks/CZN-VERIFIED-BANNER-TIME-PRECISION.md), then independent [Genshin Phase II ends](tasks/GENSHIN-PHASE-II-VERIFIED-END-PRECISION.md). Exact Nine/Alcea and Tiphera/Tiana UTC periods, Rossweisse/Sig opening, and two Genshin regional ends confirmed. No blanket hidden-timestamp promotion.
  - **Notes / constraints:** historical Sereniel/Peko have left today's feed; do not resurrect them. Regional starts lack regionStarts representation; NTE server mapping and other Genshin tags remain evidence gaps. Preserve IDs/marks, provenance, per-row review times, source-health/LKG and Account Sync; no Daily Reset or Phantasia changes. Recognition metadata is separate scope.

- **Title:** Stronger weekly separators on the daily Timeline
  - **Observation:** adjacent weeks are not visually distinct enough when scanning the daily Timeline.
  - **Desired behavior:** make the boundary between Sunday and Monday more visible than ordinary day separators, for example with a slightly thicker and/or more contrasting divider.
  - **Area:** UI
  - **Priority:** complete
  - **Status:** implemented and browser-validated in [PR #44](https://github.com/maxvfk/game-calendar/pull/44); no separately documented final per-fix real-device smoke
  - **Notes / constraints:** operator explicitly requested implementation on 2026-10-21. Emphasize the Sunday→Monday local day boundary using a modest stronger grid line, while keeping it subordinate to TODAY and without adding mobile clutter, changing event/calendar geometry or interfering with M2 inspected-time preservation.
  - **Task:** `docs/tasks/UI-POLISH-SMALL-FIXES.md` — implemented with reset attribution and Event Detail dismissal; see IMPLEMENTATION-STATUS and browser evidence.

- **Title:** Per-game daily pass countdowns
  - **Observation:** the app has daily chores but no personal tracking for 30-day login/subscription passes such as Genshin's Blessing of the Welkin Moon.
  - **Desired behavior:** let the reader track remaining days for a daily pass in each enabled game, set or correct the remaining count, and extend an active pass by one standard period with a single action.
  - **Area:** new feature
  - **Priority:** complete; normal-use bug reports only
  - **Status:** PASS-1A [#171](https://github.com/maxvfk/game-calendar/pull/171), PASS-1B [#177](https://github.com/maxvfk/game-calendar/pull/177), PASS-2 [#178](https://github.com/maxvfk/game-calendar/pull/178), production activation [#179](https://github.com/maxvfk/game-calendar/pull/179) and UI polish [#180](https://github.com/maxvfk/game-calendar/pull/180), [#182](https://github.com/maxvfk/game-calendar/pull/182), [#183](https://github.com/maxvfk/game-calendar/pull/183) merged by 2026-11-19
  - **Notes / constraints:** Implemented profile-scoped, region-specific pass operations with +30, Undo, correction, export/import and Account Sync. The displayed countdown was adjusted to match the in-game number excluding today while preserving inclusive internal day semantics. No need to repeat PASS-0/PASS-2; a Timeline expiry visualization is a separate unapproved idea. Live in-game rollover evidence and authenticated production behavior were outside the original flag-on guest preview; investigate concrete issues during use.
  - **Canonical task and phased roadmap:** [DAILY-PASSES.md](tasks/DAILY-PASSES.md) — PASS-0 (read-only independent design gate) → PASS-1A (minimal model/DB/backup) → PASS-1B (offline/Sync/export) → PASS-2 (UI/smoke). Production rollout is separately gated.

- **Title:** Disambiguate mixed daily reset countdowns
  - **Observation:** the `Today's dailies` header currently shows a single `next reset in …` countdown even though enabled games can reset at different times; after one game's reset has already happened, the global-looking timer can imply that all games share the remaining countdown.
  - **Desired behavior:** keep the compact nearest-reset countdown but identify which game or reset group it belongs to, for example `next: Genshin · 4h 25m` or `next: Genshin +2 · 4h 25m` when several games reset together.
  - **Area:** UI / data clarity
  - **Priority:** complete
  - **Status:** implemented/browser-validated in [PR #44](https://github.com/maxvfk/game-calendar/pull/44); dedicated final real-device smoke not separately recorded
  - **Notes / constraints:** avoid adding a full per-game timer row to the collapsed dailies strip; the goal is to remove ambiguity without making the section taller. Per-game server/reset semantics already exist and should remain the source of truth.
  - **Task:** `docs/tasks/UI-POLISH-SMALL-FIXES.md` — implemented; see IMPLEMENTATION-STATUS and browser evidence.

- **Title:** Make event details explicitly dismissible
  - **Observation:** event details currently have no visible close control. On touch devices the reader must tap the backdrop, which can be awkward on a large bottom sheet; the browser/system Back button navigates away instead of dismissing the open details.
  - **Desired behavior:** add a clear close button inside the detail sheet and make browser/system Back dismiss the currently open event detail before normal page navigation resumes.
  - **Area:** interaction / UI
  - **Priority:** complete
  - **Status:** implemented/browser-validated in [PR #44](https://github.com/maxvfk/game-calendar/pull/44); dedicated final real-device smoke not separately recorded
  - **Notes / constraints:** preserve backdrop tap and Escape as secondary dismissal paths. The close control needs a comfortable mobile touch target and must remain visible/reachable when the sheet content scrolls. Opening/closing details should integrate with history without creating duplicate or sticky history entries.
  - **Task:** `docs/tasks/UI-POLISH-SMALL-FIXES.md` — implemented; see IMPLEMENTATION-STATUS and browser evidence.

- **Title:** Toggle all event types off from `All types`
  - **Observation:** `All types` selects every event category, but tapping it again while all categories are already selected does not provide a quick way to clear the selection.
  - **Desired behavior:** make `All types` a two-state aggregate toggle: when not all categories are selected, tapping it selects all; when all categories are selected, tapping it clears all categories.
  - **Area:** interaction / UI
  - **Priority:** complete
  - **Status:** resolved (PR #37; verified against current main 2026-10-21)
  - **Notes / constraints:** do not add a separate `None` button. `All types` should appear active only when every category is selected; with a partial or empty selection it should appear inactive. The implementation is assigned to `docs/tasks/UI-POLISH-MOBILE-HEADER-FILTERS.md`, not to the later remaining small-fix Work.

  - **Implementation:** shared `TypeFilters.tsx` aggregates `All types` as select-all/clear-all in desktop and mobile. Do not repeat in the next small UI-fix Work.


- **Title:** Use featured subjects as compact event labels
  - **Observation:** official banner/campaign names are poor recognition cues in the calendar. Readers usually identify a banner by the featured character/item, not by the marketing title, and the official title becomes even less useful when the game UI and calendar use different languages.
  - **Desired behavior:** use reliable featured subject names as the primary compact recognition label where appropriate, with the official title as fallback/secondary information.
  - **Area:** UI / data clarity
  - **Priority:** Timeline portion complete; Next Up/checklist follow-up not prioritized
  - **Status:** M1 `recognitionSubjects` contract and M2 recognition-first Timeline completed and operator-accepted 2026-10-21; Next Up/checklist surface behavior remains an independent deferred decision
  - **Notes / constraints:** M1 adds trusted ordered featured subjects with title fallback; M2 uses them on Timeline. Do not infer subjects from arbitrary marketing text. Additional use in Next Up/checklist requires its own scope; do not restart M1/M2 or change event IDs.



- **Title:** Bias the Timeline viewport toward future events
  - **Observation:** the daily Timeline currently places today near the center of the visible range. That spends roughly half of the immediately visible space on past days even though the main calendar task is understanding upcoming events and deadlines.
  - **Desired behavior:** position today closer to the left side of the default Timeline viewport so that most of the visible range shows future days. Keep a small amount of recent-past context rather than removing past days entirely.
  - **Area:** UI / data clarity
  - **Priority:** complete
  - **Status:** resolved in Timeline M2, with operator Android/PC acceptance 2026-10-21
  - **Notes / constraints:** M2 anchors the actual current moment at about 20% from the left on phone and 25% on desktop on initial opening or explicit Jump to today. Filter/group changes preserve inspected time where geometry allows; no reimplementation.

- **Title:** Show event deadlines directly on Timeline bars
  - **Observation:** identifying an event is not enough; the calendar's primary question is what ends first, but users currently have to infer or open details to read the relevant deadline.
  - **Desired behavior:** show the event's end date directly on its Timeline representation when space permits. Prefer an end-focused compact form such as `→ Oct 21`; when there is enough room, a start-to-end range such as `Sep 30 → Oct 21` may be shown.
  - **Area:** UI / data clarity
  - **Priority:** complete
  - **Status:** resolved in Timeline M2, with operator Android/PC acceptance 2026-10-21
  - **Notes / constraints:** The accepted Candidate A′ sticky bars show exact/day/unknown end semantics when space permits, preserving accessible labels and constrained-width degradation. No new milestone is needed for the already shipped behavior.

- **Title:** Group event types inside game-sorted Timeline views
  - **Observation:** when the Timeline is organized by game, a game's banners, normal events, endgame, login events and other rows can still be difficult to scan as one undifferentiated set.
  - **Desired behavior:** **deferred rather than implemented by default.** First ship/test the accepted recognition-first sticky bars. Revisit lightweight type grouping only if real dense `By game` smoke still shows a scanning failure.
  - **Area:** UI / data clarity
  - **Priority:** no current implementation priority
  - **Status:** deferred
  - **Notes / constraints:** Steps 3–5 of `TIMELINE-READABILITY-UX-RESEARCH.md` rejected category bands for Candidate A′ because of vertical cost and because grouping conflicts with the semantics of `Ending soonest`. Do not add a grouping toggle or category sub-hierarchy in M2. Candidate C remains a fallback only if post-implementation evidence justifies it.


## Separate feature tasks

These are larger product/data features and should not be bundled with the small
pre-Astra interaction and visual polish items above.

- **Title:** Improve event recognition with event artwork
  - **Observation:** event names are often poor recognition cues in actual play. Readers may not remember an event's title, and matching a calendar entry to the in-game event becomes substantially harder when the game and calendar use different languages. Event artwork/banner imagery provides a much stronger visual cue.
  - **Desired behavior:** use optional event artwork primarily as an identity/recognition aid rather than decoration. The first implementation should make the artwork available in event details, where it can help the reader confirm "this is the event I see in the game" without increasing Timeline density. After that is usable on mobile, separately evaluate whether small thumbnails add enough recognition value in Timeline/Next Up surfaces to justify their layout and caching cost.
  - **Area:** new feature / UI / data clarity / ingestion
  - **Priority:** undecided
  - **Status:** deferred
  - **Notes / constraints:** treat this as a separate feature milestone, not part of the current S6 → Timeline M1/M2 sequence. Revisit after the pre-Astra baseline/audit unless explicitly reprioritized. The governing UX principle is recognition-first presentation: show the visual/subject players actually recognize rather than privileging a source/database title. Artwork must remain optional because some event classes (maintenance, shop resets, recurring endgame phases, etc.) may not have a natural banner image. Before implementation, define an image-source/asset policy: stable source URL versus locally hosted asset, reuse/hotlink permission, provenance/attribution where required, broken-image fallback, and PWA/offline/cache behavior. Do not make an event's date/provenance confidence depend on artwork availability. Preserve existing event IDs and completion state. NTEBuild's event timeline is a useful UX reference for recognition and information hierarchy, not an automatic image/data source for this project.


- **Title:** Rework event details around recognition-first information hierarchy
  - **Observation:** event details currently expose technically correct calendar/source information, but the presentation is not optimized for the user's first questions: what activity this is, how to recognize it in the game, when it ends, and why it matters. Improving only individual fields would leave the overall information hierarchy unchanged.
  - **Desired behavior:** redesign the event detail experience as a dedicated milestone around a recognition-first hierarchy: event identity/featured subject and optional artwork first; current timing/status and deadline next; useful human-facing description and rewards/participation context after that; source, provenance, precision/conflict and other technical metadata remain available but visually secondary.
  - **Area:** new feature / UI / data clarity
  - **Priority:** undecided
  - **Status:** deferred
  - **Notes / constraints:** this is a larger product/UX milestone and must not be bundled into the current S6 → Timeline M1/M2 sequence or treated as a side effect of adding artwork. The earlier feedback point that **rewards can help identify an event** is intentionally folded into this milestone's `description/rewards/participation context` layer rather than tracked as a separate Timeline feature. Preserve source transparency and precision/conflict information; the goal is hierarchy, not hiding evidence. Define the final field order and mobile behavior from the actual current detail-sheet implementation before coding. It may consume the separate artwork and richer event-metadata work when those are available, but should not block smaller recognition/readability fixes elsewhere.



## Coordinating decision — 2026-10-06

The coordinating project chat accepted the eight-point recognition/readability set as the product direction. **This is the historical 2026-10-06 decision, not the current queue.** M1/M2, the mobile/small UI batch, and Daily Passes are now implemented. S6a is complete; S6b remains optional. The operator has not authorized the event-artwork redesign or the full independent audit.

Agreed sequencing recorded at that time:

1. complete Account/User **S6**;
2. implement Timeline Readability **M1 — Recognition Metadata Contract**;
3. implement Timeline Readability **M2 — Sticky Semantic Timeline** and perform the required phone/desktop smoke;
4. finish operator smoke of the implemented small UI batch (mixed reset attribution, explicit Event Detail Close/Back dismissal, stronger Monday separators); `All types` was already completed separately;
5. make an explicit product decision on **event artwork**;
6. if artwork is accepted, use that decision as an input to the separate **recognition-first Event Detail redesign**;
7. treat **per-game daily passes** as an independent personal-data feature that may be sequenced separately but is intended before the Astra baseline freeze;
8. freeze the resulting baseline, then run the independent **Astra audit**.

Important scope clarification:

- M1/M2 **do include** the accepted compact-label rule that character banners should prefer featured character names, and equivalent banners should prefer the corresponding featured item names, via trusted `recognitionSubjects` metadata with title fallback.
- The Event Detail redesign is **not** part of M1/M2.
- No implementation should begin automatically from this decision; CURRENT `main` and S6 status must be re-checked first.

## Pre-public release gate — Google OAuth publishing

- **Decision:** keep the current controlled/testing OAuth setup during
  development. Do not recreate the existing owner/wife Supabase users.
- **Trigger:** immediately before the calendar is shared in the intended open
  form — "here is the link; sign in with Google and use it" — without manually
  pre-authorizing each recipient.
- **Required check:** re-read current Google/Supabase OAuth guidance; confirm the
  app still requests only identity scopes; review Audience/Branding, redirect
  URIs and Supabase redirect configuration; determine any current verification
  or policy requirements.
- **Action after the check:** move Google OAuth to **Publish app / In
  production**, then smoke a genuinely new Google account from the public Pages
  URL and verify isolated profile creation, sync and sign-out/in without
  affecting existing users.
- **Scope boundary:** this is a release/configuration gate, not a user-data
  migration and not a blocker for Timeline M1/M2 or current household use.

## Feedback-chat reconciliation — 2026-10-06

The separate feedback chat's original eight recognition/readability observations are all accounted for:

1. **Featured subject over marketing title** → accepted semantic direction; M1 adds `recognitionSubjects`, M2 uses it on Timeline; Next Up/checklist remain a follow-up.
2. **Artwork as recognition aid** → preserved as the separate deferred artwork milestone; first scope remains Event Detail, not Timeline density.
3. **Semantic/type grouping** → researched and deliberately deferred; Candidate A′ ships without category bands.
4. **Deadline visible on the event** → accepted in Timeline M2 as sticky end-state/deadline content.
5. **Current/future context** → accepted in Timeline M2 as future-biased actual-now anchoring (~20% phone / ~25% desktop).
6. **Running vs upcoming state** → already present in current Timeline behavior and explicitly preserved by Candidate A′; no separate implementation task is needed.
7. **Rewards as another recognition cue** → retained inside the deferred recognition-first Event Detail redesign, not added to dense Timeline bars.
8. **Clear Event Detail hierarchy** → preserved as the separate deferred Event Detail redesign milestone.

Historical snapshot from 2026-10-21, reconciled 2026-11-20:

- mixed daily-reset attribution, Event Detail Close/Back dismissal, Monday separators: implemented in PR #44; final per-fix real-device smoke was not separately recorded;
- `All types` select-all/clear-all: completed in PR #37;
- Daily Passes: complete and activated in PRs #171–#183 (excluding unrelated #181); original pre-client status is obsolete.

## Historical source-coverage & parser queue (2026-11-21, revised 2026-11-24)

**Superseded in sequencing by [AUTONOMOUS-MAINTENANCE](tasks/AUTONOMOUS-MAINTENANCE.md), 2026-12-12.**

The earlier pre-Astra Timeline M1/M2 candidate list is closed: both milestones and operator phone/PC acceptance were completed on 2026-10-21. The compact mobile header and small UI batch were implemented in PRs #39/#40/#44.

- **Done:** [C0](https://github.com/maxvfk/game-calendar/pull/152), [C1a.0](https://github.com/maxvfk/game-calendar/pull/159), [C1a.1](https://github.com/maxvfk/game-calendar/pull/161). The previous C1a.1 `Next` entry in `IMPLEMENTATION-STATUS.md` is a historical pre-merge record.
- **Frozen (2026-11-21):** `C1b.1`, `CTX`, `C1b.2`, `C2`, and `C5.3` in [`SOURCE-COVERAGE-SIMPLE-SCHEME.md`](tasks/SOURCE-COVERAGE-SIMPLE-SCHEME.md) are frozen after the 2026-11-21 strategic review (disproportionate negative-proof complexity vs real failure modes: ZZZ CDN hash oscillation, noise ignores, stale feeds, and parser context/template gaps).
- **Historical [practical plan](tasks/PRACTICAL-PARSER-LABELS-PLAN.md), revised 2026-11-24:**
  - **Done:** PR #0 ([#185](https://github.com/maxvfk/game-calendar/pull/185): freeze, daily `timeline-labels.yml`) and PR #1 ([#186](https://github.com/maxvfk/game-calendar/pull/186): `recognitionSubjects` + `summary` in the 5 article parsers, IDs/dates unchanged).
  - **1. Liveness** shipped in #190 and #191. After a successful Pages deployment the heartbeat uses the newest confirmed scheduled snapshot accepted by that build. The refresh workflow maintains one advisory issue for scheduled sources unconfirmed for over 48 hours. Offline regressions use pinned inputs.
  - **2. Resolve `endfield-wikigg-echoes` (micro-PR) — done 2026-11-25:** retired from the schedule; Echoes cycle deadlines are reviewed rows per season from the version notes (Scattering added, and the Nov 25 maintenance end set on the Fervor-era rows); the three older Endfield banners without an end got official ends, and the current version's Endfield banners were added, the same day.
  - **3. Timeline labels in Russian (replaces the label-policy decision on the [PR #175](https://github.com/maxvfk/game-calendar/pull/175) case, 2026-11-26):** an EN/RU switch on the Timeline, a separate Russian label ledger with a glossary of in-game Russian terms and an anchor check, piloted on ZZZ ([TIMELINE-LABELS-RU-PILOT.md](tasks/TIMELINE-LABELS-RU-PILOT.md)). English labels stay as they are. **Pilot accepted 2026-11-26** in an in-game check ([#198](https://github.com/maxvfk/game-calendar/pull/198); data fixes [#200](https://github.com/maxvfk/game-calendar/pull/200)); #175 closed as superseded. Further glossary automation, other games and daily Russian processing are deferred by the operator on 2026-12-12. The manual ZZZ 3.4 glossary update shipped in #206.
  - The proposed template list and one-day probe were planning assumptions. See the current sequence below. Daily Passes was accepted in daily use on Nov 26 without a separate walkthrough of every [smoke step](tasks/DAILY-PASSES-SMOKE.md).

## Deferred or awaiting product decision

- **Further Russian-label automation:** retain the accepted ZZZ pilot and EN/RU fallback; defer paired-notice glossary extraction, expansion to other games and daily RU processing until separately prioritized.

- **Event artwork:** first define asset provenance, permission, fallback, PWA cache/offline strategy, then decide whether to show it in Event Detail.
- **Recognition-first Event Detail redesign:** separate UX/data milestone; preserve all source/date/provenance transparency.
- **Timeline event-type grouping:** deferred pending a demonstrated remaining usability issue after M2.
- **Daily Passes on Timeline:** discussed as a personal expiry bar or marker; **not approved or scoped for implementation**. Keep separate from completed Daily Passes.
- **Featured-subject recognition in Next Up/checklist:** M1/M2 do not automatically cover these surfaces.
- **Account/User S6b:** broader monitoring and cache cleanup remain deferred. The narrow [private v3 gate](evidence/am-3a-baseline.md#private-v3-gate-remains-open) remains required for transition. Private changes need separate approval.
- **Google OAuth publish-app gate:** only before open sign-in by arbitrary users; preserve existing user identities.
- **Timeline v2 editorial registry cutover [PR #115](https://github.com/maxvfk/game-calendar/pull/115):** remains draft/NO GO, not part of automatic coverage or summary rollout.
- **Official-name vs AI Timeline label:** resolved by the Russian-label track (step 3 above, accepted 2026-11-26). [PR #175](https://github.com/maxvfk/game-calendar/pull/175) is closed as superseded.

## Small findings from 2026-11-25/26 (not yet scheduled)

- **ZZZ Deadly Assault:** #206 and #211 cover 3.4 with reviewed phases and a persistent freeze. Even the first end is estimated. Recheck before the last covered end (Jan 12, 2027 at 19:59 UTC) and require evidence before resuming projections.
- **CI dispatch after refresh:** following the Nov 25 HTTP 502, a descendant published the snapshots 4h 25m after commit. [Delivery evidence](evidence/am-3a-baseline.md#delivery-and-recovery). Check for an existing run before retrying.
- **`serve.ts` returns 400 on Windows:** it compares the resolved path with `${ROOT}/`, but Windows paths use backslashes. This affects local preview only.
- **Liveness review leftovers** (deferred under the merge bar of #191):
  - one test needs `.git`, which the Docker image build lacks; only the inactive Gitea workflow builds that image;
  - Windows clones made before `.gitattributes` keep CRLF snapshot bodies until re-checked out.

## Implemented / resolved

- **December reconciliation:** ZZZ 3.4 data and manual glossary (#206); NTE 1.5 parsing (#203), BtR projection and sourced confirmation (#207/#208); live tests (#210); ZZZ projection freeze (#211); Show finished filter (#212); apt-mirror CI recovery (#213); prospective equipment/partner naming policy (#204). See implementation status. Automated RU glossary work is not complete and is deferred.

- **Timeline M1/M2, semantic bars, viewport and label truncation:** completed and accepted 2026-10-21 (M2 [PR #34](https://github.com/maxvfk/game-calendar/pull/34); truncation [PR #46](https://github.com/maxvfk/game-calendar/pull/46)).
- **Compact mobile header/filters:** [PR #39](https://github.com/maxvfk/game-calendar/pull/39), [PR #40](https://github.com/maxvfk/game-calendar/pull/40); `All types` [PR #37](https://github.com/maxvfk/game-calendar/pull/37).
- **Reset-attribution, Event Detail close and weekly separators:** [PR #44](https://github.com/maxvfk/game-calendar/pull/44); browser-validated, dedicated real-device smoke not separately documented.
- **Verified date precision:** CZN [PR #59](https://github.com/maxvfk/game-calendar/pull/59), Genshin [PR #60](https://github.com/maxvfk/game-calendar/pull/60); other unsourced clocks remain WATCH.
- **Daily Passes:** PASS-1A/1B/2, production activation and UI refinements, [PR #171](https://github.com/maxvfk/game-calendar/pull/171), [#177](https://github.com/maxvfk/game-calendar/pull/177)–[#183](https://github.com/maxvfk/game-calendar/pull/183) (with #181 being unrelated Pages CI repair).
- **Source Coverage preliminary stages:** C0/C1a.0/C1a.1, [PR #152](https://github.com/maxvfk/game-calendar/pull/152), [#159](https://github.com/maxvfk/game-calendar/pull/159), [#161](https://github.com/maxvfk/game-calendar/pull/161). Do not repeat the completed seven-game October audit/recovery wave without a new observed gap.

## Preferred sequence (2026-12-13)

Follow the [current roadmap](tasks/AUTONOMOUS-MAINTENANCE.md) and its exit criteria.

1. **AM-0** — accepted, seven restored winners.
2. **AM-3A** — [draft routine](tasks/AM-3A-RUNBOOK.md) and baseline prepared. Agree attention, cost and residual risk.
3. **AM-2A (optional)** — [offline feasibility](tasks/AM-2-EVALUATION.md) on frozen cases only. Separate GO and cap.
4. **AM-1** — select from [ranked candidates](evidence/am-3a-baseline.md#preliminary-am-1-ranking) and AM-2A findings if available. Reviewed-only outcomes are valid.
5. **AM-3B** — validate the routine on real transitions. Optional AM-2B after AM-2A passes needs fresh GO and cap to test residual value alongside this work. Neither trial gates readiness.
6. **AM-4** — independently audit a recorded baseline and the draft procedures.
7. **AM-5** — resolve blockers, verify the final runbook and obtain operator transition GO.

Keep deferred features and frozen coverage work out of this queue. Reconcile this backlog and implementation status at milestone boundaries.
