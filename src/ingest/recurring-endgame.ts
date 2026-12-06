import { eventId, GachaEvent, Region } from "../shared/schema.ts";
import { serverOffsetUtc } from "../shared/time.ts";

const DAY = 86_400_000;
const HORIZON = 70 * DAY;
const LOOKBACK = 7 * DAY;

export interface ResetRule {
  game: "zzz" | "wuwa" | "genshin";
  mode: string;
  title: (day: string) => string;
  /** The mode's official Russian name, the same for every cycle. Never an ID input. */
  titleRu?: string;
  anchorDay: string;
  cadence: { days: 14 | 28 } | { monthDay: 1 | 16 };
  resetHour: number;
  sourceUrl: string;
  provenanceStatus: "official" | "estimated";
  confidence: number;
  /** A newer rule for the same mode supersedes this one from this start day. */
  effectiveFrom: string;
}

const monthName = (day: string) => new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

const cycleDay = (day: string) => new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", timeZone: "UTC",
}).format(new Date(`${day}T00:00:00Z`));

export const RESET_RULES: ResetRule[] = [
  { game: "wuwa", mode: "tower", title: () => "Tower of Adversity: Hazard Zone", anchorDay: "2025-02-03", cadence: { days: 28 }, resetHour: 4, effectiveFrom: "2025-02-03", sourceUrl: "https://wutheringwaves.kurogames.com/en/main/news/detail/2094", provenanceStatus: "estimated", confidence: 0.75 },
  { game: "wuwa", mode: "wastes", title: () => "Whimpering Wastes: Respawning Waters", anchorDay: "2025-03-17", cadence: { days: 28 }, resetHour: 4, effectiveFrom: "2025-03-17", sourceUrl: "https://wutheringwaves.kurogames.com/en/main/news/detail/2154", provenanceStatus: "estimated", confidence: 0.75 },
  { game: "genshin", mode: "abyss", title: d => `Spiral Abyss — ${monthName(d)} ${d.slice(0, 4)} Season`, anchorDay: "2024-07-16", cadence: { monthDay: 16 }, resetHour: 4, effectiveFrom: "2024-07-16", sourceUrl: "https://www.hoyolab.com/article/29513513", provenanceStatus: "estimated", confidence: 0.9 },
  { game: "genshin", mode: "theater", title: d => `Imaginarium Theater — ${monthName(d)} ${d.slice(0, 4)} Season`, anchorDay: "2024-08-01", cadence: { monthDay: 1 }, resetHour: 4, effectiveFrom: "2024-08-01", sourceUrl: "https://www.hoyolab.com/article/29513513", provenanceStatus: "estimated", confidence: 0.9 },
  // Gate and provenance: docs/research/zzz-endgame-reanchoring-2026.md.
  // The 2.5 anchor is official; generate only from the currently verified cycle,
  // without backfilling intervening historical schedule exceptions.
  { game: "zzz", mode: "shiyu-critical-node", title: d => `Shiyu Defense: Critical Node (${cycleDay(d)})`, titleRu: "Оборона Шиюй: критический узел", anchorDay: "2026-01-09", cadence: { days: 14 }, resetHour: 4, effectiveFrom: "2026-10-16", sourceUrl: "https://zenless.hoyoverse.com/en-us/news/161728", provenanceStatus: "estimated", confidence: 0.9 },
  // Independent dated observations, not an official 2026 phase-change notice.
  // Only the newly verified current cycle onward is enabled for this mode.
  { game: "zzz", mode: "deadly-assault", title: d => `Deadly Assault (${cycleDay(d)})`, titleRu: "Опасный штурм", anchorDay: "2026-01-16", cadence: { days: 14 }, resetHour: 4, effectiveFrom: "2026-10-23", sourceUrl: "https://labz55.com/zzzteamforge/en/deadly-assault", provenanceStatus: "estimated", confidence: 0.75 },
];

function nextDay(day: string, cadence: ResetRule["cadence"]): string {
  const start = new Date(`${day}T00:00:00.000Z`);
  if ("days" in cadence) start.setUTCDate(start.getUTCDate() + cadence.days);
  else start.setUTCMonth(start.getUTCMonth() + 1);
  return start.toISOString().slice(0, 10);
}

/**
 * Dates are server-calendar labels; the same row ends at different UTC instants by region.
 * With `history`, every cycle from the rule's effective day up to the horizon is returned,
 * ended ones included: the freeze check must still see a correction once its cycle is over.
 */
export function fixedResetCycles(rule: ResetRule, now: string, rules: readonly ResetRule[] = [rule],
  { history = false }: { history?: boolean } = {}): GachaEvent[] {
  const windowStart = history ? -Infinity : Date.parse(now) - LOOKBACK;
  const windowEnd = Date.parse(now) + HORIZON;
  const supersededAt = rules.filter(r => r.game === rule.game && r.mode === rule.mode && r.effectiveFrom > rule.effectiveFrom)
    .map(r => r.effectiveFrom).sort()[0];
  const out: GachaEvent[] = [];
  let day = rule.anchorDay;
  // A checked-in anchor and fixed 70-day horizon bound every build, even years later.
  for (let i = 0; i < 2000 && Date.parse(`${day}T00:00:00Z`) <= windowEnd; i++) {
    const next = nextDay(day, rule.cadence);
    if (day >= rule.effectiveFrom && (supersededAt === undefined || day < supersededAt) &&
      Date.parse(`${next}T00:00:00Z`) >= windowStart) {
      const regionEnds = Object.fromEntries(Region.options.map(region => [region,
        new Date(Date.parse(`${next}T00:00:00Z`) + (rule.resetHour - serverOffsetUtc(region, rule.game)) * 3_600_000 - 60_000).toISOString(),
      ])) as Record<typeof Region.options[number], string>;
      // ZZZ recovery publishes ongoing + upcoming cycles, retaining the current
      // one until its last regional deadline. Other schedules keep their lookback.
      if (!history && rule.game === "zzz" && Math.max(...Object.values(regionEnds).map(Date.parse)) < Date.parse(now)) {
        day = next;
        continue;
      }
      const title = rule.title(day);
      out.push(GachaEvent.parse({
        id: eventId(rule.game, title, `${day}T00:00:00.000Z`), game: rule.game, title,
        ...(rule.titleRu === undefined ? {} : { titleRu: rule.titleRu }),
        type: "challenge", summary: rule.game === "zzz"
          ? "Projected 14-day rotation from a verified reset rule; not an individually announced period."
          : `${rule.mode} reset cycle; source date is the server calendar day.`,
        startsAt: `${day}T00:00:00.000Z`, startPrecision: "day",
        endsAt: regionEnds.asia, endPrecision: "exact", regionScoped: true, regionEnds,
        sourceUrl: rule.sourceUrl, sourceId: `recurring-${rule.game}-${rule.mode}`,
        status: "published", confidence: rule.confidence,
        provenanceStatus: rule.provenanceStatus, extractionMethod: "manual", version: 1,
        firstSeenAt: now, updatedAt: now,
      }));
    }
    day = next;
  }
  if (Date.parse(`${day}T00:00:00Z`) <= windowEnd) throw new Error(`Recurring rule exceeded bound: ${rule.mode}`);
  return out;
}

/**
 * A sourced correction freezes this mode until a newly reviewed effective rule is
 * checked in. The freeze is checked against every cycle since the rule took effect,
 * not only those still in the window: otherwise it would lift by itself once the
 * corrected cycle ended, and the old grid would return beside the reviewed rows.
 */
export function recurringEndgame(now: string, rules: readonly ResetRule[] = RESET_RULES, sourced: readonly GachaEvent[] = []): GachaEvent[] {
  const candidates = rules.flatMap(rule => fixedResetCycles(rule, now, rules).map(event => ({ event, rule })));
  const checked = rules.flatMap(rule => fixedResetCycles(rule, now, rules, { history: true }).map(event => ({ event, rule })));
  const key = (event: GachaEvent, rule: ResetRule) => event.game === "zzz"
    ? `${event.sourceId}:${rule.effectiveFrom}` : event.sourceId;
  const frozen = new Set<string>();
  for (const { event: candidate, rule } of checked) {
    const observed = sourced.find(e => e.id === candidate.id && e.game === candidate.game && e.type === "challenge" && e.endPrecision === "exact");
    if (observed && (observed.endsAt !== candidate.endsAt ||
      (candidate.game === "zzz" && observed.startPrecision === "day" && observed.startsAt !== candidate.startsAt) ||
      Region.options.some(region => observed.regionEnds?.[region] !== candidate.regionEnds?.[region]))) {
      frozen.add(key(candidate, rule));
      console.warn(`  ! recurring rule ${candidate.sourceId} conflicts with sourced ${observed.id}; projections frozen`);
    }
  }
  return candidates.filter(({ event, rule }) => !frozen.has(key(event, rule)) || sourced.some(s => s.id === event.id))
    .map(({ event }) => event);
}

/**
 * NTE Beyond the Rails Special Routes: one global clock, a new route every 14 days
 * at 05:00 UTC+8 (21:00 UTC the day before). No server offsets, unlike ZZZ.
 * Gate and provenance: docs/research/nte-recurring-endgame.md. The anchor is the
 * official Whisper Circle notice (Sep 10 05:00 to Sep 24 04:59 UTC+8), and every
 * NTEBuild cycle through Glinting Circle (Nov 5 to Nov 19) sits on the same grid.
 */
export const NTE_BTR_ANCHOR = Date.parse("2026-07-15T21:00:00.000Z"); // Jul 16, 05:00 UTC+8
export const NTE_BTR_CYCLE_MS = 14 * DAY;
/** The first cycle NTEBuild no longer lists. Earlier cycles stay sourced only. */
export const NTE_BTR_EFFECTIVE_FROM = "2026-11-19";
const NTE_BTR_SOURCE_URL = "https://x.com/NTE_GL/status/2097565675191468435";
const UTC8 = 8 * 3_600_000;
const NTE_BTR_ANCHOR_DAY = Date.parse("2026-07-16T00:00:00.000Z");

/**
 * The stable ID of the cycle that starts on this UTC+8 day. Event IDs are
 * localStorage keys, so every row for a projected cycle, projected or sourced,
 * carries this one ID whatever the route is called.
 */
export function nteBtrCycleId(day: string): string {
  return eventId("nte", `Beyond the Rails (${cycleDay(day)})`, `${day}T00:00:00.000Z`);
}

/** The UTC+8 day a sourced BtR row starts on: an exact 05:00 instant or a day label. */
function sourcedCycleDay(e: GachaEvent): string {
  return e.startPrecision === "exact"
    ? new Date(Date.parse(e.startsAt) + UTC8).toISOString().slice(0, 10)
    : e.startsAt.slice(0, 10);
}

/**
 * Projected Beyond the Rails cycles. A sourced cycle starting the same UTC+8 day,
 * exact or date-only, replaces its projection; it should carry `nteBtrCycleId`,
 * and a warning names it when it does not. A sourced cycle off the grid means
 * the clock moved, so nothing is projected until the rule is reviewed again.
 */
export function nteBeyondTheRailsCycles(now: string, sourced: readonly GachaEvent[] = []): GachaEvent[] {
  const btr = sourced.filter(e => e.game === "nte" && e.type === "challenge" && /^Beyond the Rails\b/.test(e.title) &&
    (e.startPrecision === "exact" || e.startPrecision === "day") && sourcedCycleDay(e) >= NTE_BTR_EFFECTIVE_FROM);
  const offGrid = btr.find(e => (e.startPrecision === "exact"
    ? (Date.parse(e.startsAt) - NTE_BTR_ANCHOR) % NTE_BTR_CYCLE_MS !== 0
    : (Date.parse(`${sourcedCycleDay(e)}T00:00:00.000Z`) - NTE_BTR_ANCHOR_DAY) % NTE_BTR_CYCLE_MS !== 0) ||
    (e.startPrecision === "exact" && e.endPrecision === "exact" && e.endsAt !== null &&
      Date.parse(e.endsAt) - Date.parse(e.startsAt) !== NTE_BTR_CYCLE_MS - 60_000));
  if (offGrid !== undefined) {
    console.warn(`  ! recurring rule recurring-nte-beyond-the-rails conflicts with sourced ${offGrid.id}; projections frozen`);
    return [];
  }
  const covered = new Map(btr.map(e => [sourcedCycleDay(e), e]));
  const windowStart = Date.parse(now) - LOOKBACK;
  const windowEnd = Date.parse(now) + HORIZON;
  const out: GachaEvent[] = [];
  for (let start = NTE_BTR_ANCHOR; start <= windowEnd; start += NTE_BTR_CYCLE_MS) {
    const end = start + NTE_BTR_CYCLE_MS - 60_000;
    // The cycle's name is its UTC+8 calendar day, like the NTEBuild rows.
    const day = new Date(start + UTC8).toISOString().slice(0, 10);
    if (day < NTE_BTR_EFFECTIVE_FROM || end < windowStart) continue;
    const replacing = covered.get(day);
    if (replacing !== undefined) {
      if (replacing.id !== nteBtrCycleId(day)) {
        console.warn(`  ! ${replacing.id} replaces projected ${nteBtrCycleId(day)} under a different ID; saved progress does not carry over`);
      }
      continue;
    }
    const title = `Beyond the Rails (${cycleDay(day)})`;
    out.push(GachaEvent.parse({
      id: nteBtrCycleId(day), game: "nte", title, type: "challenge",
      summary: "Projected 14-day Special Route cycle from the 05:00 (UTC+8) reset; not an individually announced period.",
      startsAt: new Date(start).toISOString(), startPrecision: "exact",
      endsAt: new Date(end).toISOString(), endPrecision: "exact", regionScoped: false, regionEnds: null,
      sourceUrl: NTE_BTR_SOURCE_URL, sourceId: "recurring-nte-beyond-the-rails",
      status: "published", confidence: 0.6, provenanceStatus: "estimated", extractionMethod: "manual", version: 1,
      firstSeenAt: now, updatedAt: now,
    }));
  }
  return out;
}

/** The regular maintenance clock is an effective-dated rule, never a blanket historical conversion. */
export function cznMaintenanceBoundary(day: string, specific?: string): string | null {
  if (specific !== undefined) return specific;
  return day >= "2026-07-29" ? `${day}T00:00:00.000Z` : null;
}

/** Weekly cumulative rewards exist only inside an explicitly sourced Great Rift phase. */
export function greatRiftWeeklyRewards(phase: GachaEvent, now: string): GachaEvent[] {
  if (phase.game !== "czn" || !phase.title.startsWith("The Great Rift:") ||
      phase.endPrecision !== "exact" || phase.endsAt === null) return [];
  const start = Date.parse(phase.startsAt);
  const end = Date.parse(phase.endsAt);
  const out: GachaEvent[] = [];
  const first = new Date(start);
  first.setUTCHours(18, 0, 0, 0);
  first.setUTCDate(first.getUTCDate() + (7 - first.getUTCDay()) % 7);
  if (first.getTime() <= start) first.setUTCDate(first.getUTCDate() + 7);
  for (let deadline = first.getTime(); deadline < end; deadline += 7 * DAY) {
    if (deadline < Date.parse(now) - LOOKBACK) continue;
    const day = new Date(deadline).toISOString().slice(0, 10);
    const title = `Great Rift — Weekly Cumulative Rewards (${day})`;
    const windowStart = Math.max(start, deadline - 7 * DAY);
    out.push(GachaEvent.parse({
      id: eventId("czn", title, `${day}T00:00:00.000Z`), game: "czn", title,
      type: "challenge", summary: `Weekly cumulative reward deadline within ${phase.title}.`,
      startsAt: new Date(windowStart).toISOString(), startPrecision: "exact",
      endsAt: new Date(deadline).toISOString(), endPrecision: "exact", regionScoped: false, regionEnds: null,
      sourceUrl: "https://czn.gg/chaos-zero-nightmare-patch-notes-12-24-update/",
      sourceId: "recurring-czn-great-rift-weekly", status: "published", confidence: 0.9,
      provenanceStatus: "estimated", extractionMethod: "manual", version: 1,
      firstSeenAt: now, updatedAt: now,
    }));
  }
  return out;
}
