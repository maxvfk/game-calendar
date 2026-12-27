import { z } from "zod";
import { GameId, Precision, type GachaEvent, type Region } from "../shared/schema.ts";
import { latestBoundaryMs } from "../shared/time.ts";
import { mergeEvents } from "./merge.ts";
import { sanitizeText } from "./sanitize.ts";

/** Why a previous event is still considered actionable at the turnover clock. */
export type ActiveEndReason =
  | "unknown_end"
  | "region_active"
  | "day_window_open"
  | "exact_active";

export interface ActiveEndEvaluation {
  active: boolean;
  /**
   * Latest UTC instant at which this event is still considered active across
   * applicable regions, or `null` when the end is unknown (`endsAt === null`).
   *
   * For `endPrecision === "day"` without `regionEnds`, this is the conservative
   * last-region server-reset boundary from `latestBoundaryMs` (`src/shared/time.ts`),
   * matching `clockFor` without upgrading the event's stored `day` precision to
   * a claimed exact deadline. Accepted residual boundary: a day-precision row
   * whose unstated cutoff is later on that day (e.g. 17:59 US time) shares
   * `clockFor`'s reset cutoff until exact/regional times are sourced.
   */
  latestEndUtc: string | null;
  reason: ActiveEndReason | null;
}

export interface LostActiveEvent {
  id: string;
  title: string;
  sourceUrl: string;
  endsAt: string | null;
  endPrecision: Precision;
  regionEnds: Record<Region, string> | null;
  latestEndUtc: string | null;
  reason: ActiveEndReason;
}

export interface TurnoverContinuityReport {
  previousCount: number;
  nextCount: number;
  previousActiveCount: number;
  lost: LostActiveEvent[];
}

export interface SourceTurnoverLoss extends TurnoverContinuityReport {
  sourceId: string;
}

/** Explicit reason a changed source snapshot could not be diffed for continuity. */
export type ContinuitySkipReason =
  | "first_capture"
  | "url_changed"
  | "previous_unreadable"
  | "previous_unparseable";

/** Per-source continuity execution status for every changed snapshot in a run. */
export interface SourceContinuityCheck {
  sourceId: string;
  game: GameId;
  status: "checked" | "skipped";
  skipReason: ContinuitySkipReason | null;
  previousCount: number | null;
  nextCount: number;
  previousActiveCount: number | null;
  /** Source-level lost active events (diagnostic; winner-level check decides handoff). */
  lost: LostActiveEvent[];
}

export type WinnerLossClassification = "unexplained" | "replaced";

/** Actionable merged-winner loss detected across a game's snapshot rotation. */
export interface WinnerTurnoverLoss extends LostActiveEvent {
  game: GameId;
  sourceId: string;
  classification: WinnerLossClassification;
  replacedById: string | null;
  replacedByTitle: string | null;
  replacedBySourceId: string | null;
}

/** Source-level active loss whose event ID survived in merged winners (diagnostic only). */
export interface CoveredSourceLoss {
  game: GameId;
  sourceId: string;
  coveredBySourceId: string;
  event: LostActiveEvent;
}

export interface GameTurnoverContinuity {
  game: GameId;
  previousWinnerCount: number;
  nextWinnerCount: number;
  previousActiveWinnerCount: number;
  winnerLosses: WinnerTurnoverLoss[];
  coveredLosses: CoveredSourceLoss[];
}

/** Serialized continuity report handed off from `refresh-sources` to the issue script. */
export interface TurnoverRunReport {
  schemaVersion: 1;
  generatedAt: string;
  winnerLosses: WinnerTurnoverLoss[];
  coveredLosses: CoveredSourceLoss[];
  checks: SourceContinuityCheck[];
}

const ActiveEndReasonSchema = z.enum([
  "unknown_end",
  "region_active",
  "day_window_open",
  "exact_active",
]);

const RegionEndsSchema = z.object({
  asia: z.string().datetime(),
  europe: z.string().datetime(),
  america: z.string().datetime(),
});

const LostActiveEventSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  sourceUrl: z.string(),
  endsAt: z.string().datetime().nullable(),
  endPrecision: Precision,
  regionEnds: RegionEndsSchema.nullable(),
  latestEndUtc: z.string().datetime().nullable(),
  reason: ActiveEndReasonSchema,
});

const WinnerTurnoverLossSchema = LostActiveEventSchema.extend({
  game: GameId,
  sourceId: z.string(),
  classification: z.enum(["unexplained", "replaced"]),
  replacedById: z.string().nullable(),
  replacedByTitle: z.string().nullable(),
  replacedBySourceId: z.string().nullable(),
});

const CoveredSourceLossSchema = z.object({
  game: GameId,
  sourceId: z.string().min(1),
  coveredBySourceId: z.string().min(1),
  event: LostActiveEventSchema,
});

const ContinuitySkipReasonSchema = z.enum([
  "first_capture",
  "url_changed",
  "previous_unreadable",
  "previous_unparseable",
]);

const SourceContinuityCheckSchema = z
  .object({
    sourceId: z.string().min(1),
    game: GameId,
    status: z.enum(["checked", "skipped"]),
    skipReason: ContinuitySkipReasonSchema.nullable(),
    previousCount: z.number().int().nonnegative().nullable(),
    nextCount: z.number().int().nonnegative(),
    previousActiveCount: z.number().int().nonnegative().nullable(),
    lost: z.array(LostActiveEventSchema),
  })
  .refine(
    (c) => (c.status === "skipped" ? c.skipReason !== null : c.skipReason === null),
    { message: "skipped checks require non-null skipReason; checked checks require skipReason=null" },
  );

export const TurnoverRunReportSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().datetime(),
  winnerLosses: z.array(WinnerTurnoverLossSchema),
  coveredLosses: z.array(CoveredSourceLossSchema),
  checks: z.array(SourceContinuityCheckSchema),
});

function parseNowMs(now: string | number | Date): number {
  const ms =
    typeof now === "number"
      ? now
      : typeof now === "string"
        ? Date.parse(now)
        : now.getTime();
  if (!Number.isFinite(ms)) {
    throw new RangeError(`invalid turnover continuity clock: ${String(now)}`);
  }
  return ms;
}

function isUsableEvent(event: GachaEvent | undefined | null): event is GachaEvent {
  return Boolean(event && typeof event.id === "string" && event.id.length > 0);
}

/**
 * Filter out partial test stubs before passing parsed arrays into `mergeEvents`,
 * which reads `game`, `title`, and `startsAt` on every row.
 */
export function isMergeableEvent(
  event: GachaEvent | undefined | null,
): event is GachaEvent {
  return (
    isUsableEvent(event) &&
    typeof event.game === "string" &&
    typeof event.title === "string" &&
    typeof event.startsAt === "string"
  );
}

/**
 * Decide whether a single parsed event is still active (actionable) at `now`.
 *
 * Unlike checking `Date.parse(event.endsAt)` directly — which uses the earliest
 * (Asia) cutoff for `regionScoped` rows and UTC midnight for `day`-precision
 * rows — this evaluates through the latest applicable regional boundary:
 *
 * 1. `endsAt === null` (or `endPrecision === "unknown"`): always active.
 * 2. `regionScoped && regionEnds`: active iff `max(regionEnds) > now`.
 * 3. `endPrecision === "day"` (without `regionEnds`): active iff
 *    `latestBoundaryMs(endsAt, "day", game) > now` (last region's server reset).
 * 4. Otherwise (`exact`): active iff `Date.parse(endsAt) > now`.
 */
export function evaluateEventActive(
  event: GachaEvent,
  now: string | number | Date,
): ActiveEndEvaluation {
  const nowMs = parseNowMs(now);
  const precision: Precision =
    event.endPrecision ?? (event.endsAt === null ? "unknown" : "exact");

  if (event.endsAt === null || precision === "unknown") {
    return { active: true, latestEndUtc: null, reason: "unknown_end" };
  }

  if (event.regionScoped && event.regionEnds !== null && event.regionEnds !== undefined) {
    const regionMs = Object.values(event.regionEnds)
      .filter((value): value is string => typeof value === "string")
      .map((value) => Date.parse(value))
      .filter(Number.isFinite);
    if (regionMs.length > 0) {
      const maxMs = Math.max(...regionMs);
      const active = maxMs > nowMs;
      return {
        active,
        latestEndUtc: new Date(maxMs).toISOString(),
        reason: active ? "region_active" : null,
      };
    }
  }

  if (precision === "day") {
    const cutoffMs = latestBoundaryMs(event.endsAt, "day", event.game);
    if (!Number.isFinite(cutoffMs)) {
      return { active: false, latestEndUtc: null, reason: null };
    }
    const active = cutoffMs > nowMs;
    return {
      active,
      latestEndUtc: new Date(cutoffMs).toISOString(),
      reason: active ? "day_window_open" : null,
    };
  }

  const endMs = Date.parse(event.endsAt);
  if (!Number.isFinite(endMs)) {
    return { active: false, latestEndUtc: null, reason: null };
  }
  const active = endMs > nowMs;
  return {
    active,
    latestEndUtc: new Date(endMs).toISOString(),
    reason: active ? "exact_active" : null,
  };
}

function compareLatestEnd(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1; // unknown ends sort after dated deadlines
  if (b === null) return -1;
  return a.localeCompare(b);
}

/**
 * Deterministic, report-only turnover continuity check between two parsed
 * event sets at clock `now`.
 *
 * Reports every event ID present in `previous` that is still actionable at
 * `now` and absent from `next`, regardless of whether the total row count
 * shrank, stayed flat, or grew.
 */
export function findLostActiveEvents(
  previous: readonly GachaEvent[],
  next: readonly GachaEvent[],
  now: string | number | Date,
): TurnoverContinuityReport {
  const nowMs = parseNowMs(now);
  const nextIds = new Set<string>();
  for (const event of next) {
    if (isUsableEvent(event)) nextIds.add(event.id);
  }

  // Deduplicate previous IDs defensively, keeping the most conservative (latest
  // or unknown) active evaluation if a source ever emitted a duplicate ID.
  const previousById = new Map<
    string,
    { event: GachaEvent; evaluation: ActiveEndEvaluation }
  >();
  for (const event of previous) {
    if (!isUsableEvent(event)) continue;
    const evaluation = evaluateEventActive(event, nowMs);
    const existing = previousById.get(event.id);
    if (existing === undefined) {
      previousById.set(event.id, { event, evaluation });
      continue;
    }
    if (!existing.evaluation.active && evaluation.active) {
      previousById.set(event.id, { event, evaluation });
      continue;
    }
    if (
      existing.evaluation.active &&
      evaluation.active &&
      compareLatestEnd(existing.evaluation.latestEndUtc, evaluation.latestEndUtc) < 0
    ) {
      previousById.set(event.id, { event, evaluation });
    }
  }

  let previousActiveCount = 0;
  const lost: LostActiveEvent[] = [];

  for (const { event, evaluation } of previousById.values()) {
    if (!evaluation.active || evaluation.reason === null) continue;
    previousActiveCount += 1;
    if (nextIds.has(event.id)) continue;

    const precision: Precision =
      event.endPrecision ?? (event.endsAt === null ? "unknown" : "exact");
    const regionEnds =
      event.regionScoped && event.regionEnds !== null && event.regionEnds !== undefined
        ? ({ ...event.regionEnds } as Record<Region, string>)
        : null;

    lost.push({
      id: event.id,
      title: typeof event.title === "string" && event.title.length > 0 ? event.title : event.id,
      sourceUrl: typeof event.sourceUrl === "string" ? event.sourceUrl : "",
      endsAt: event.endsAt ?? null,
      endPrecision: precision,
      regionEnds,
      latestEndUtc: evaluation.latestEndUtc,
      reason: evaluation.reason,
    });
  }

  lost.sort(
    (a, b) =>
      compareLatestEnd(a.latestEndUtc, b.latestEndUtc) ||
      a.id.localeCompare(b.id),
  );

  return {
    previousCount: previous.length,
    nextCount: next.length,
    previousActiveCount,
    lost,
  };
}

/**
 * Compare merged winners before and after snapshot rotation for a single game.
 *
 * - Active winner IDs missing from `nextWinners` are classified as:
 *   - `replaced` when a next winner merges with the lost event (`mergeEvents`
 *     reduces the pair to one row, meaning the `localStorage` identity moved);
 *   - `unexplained` otherwise.
 * - Source-level losses whose ID still survives in `nextWinners` (for example,
 *   covered by a reviewed record or another source) are separated as diagnostic
 *   `coveredLosses` and do not trigger handoff alerts.
 */
export function evaluateGameTurnoverContinuity(input: {
  game: GameId;
  now: string | number | Date;
  prevWinners: readonly GachaEvent[];
  nextWinners: readonly GachaEvent[];
  sourceChecks: readonly SourceContinuityCheck[];
}): GameTurnoverContinuity {
  const { game, now, prevWinners, nextWinners, sourceChecks } = input;
  const winnerReport = findLostActiveEvents(prevWinners, nextWinners, now);

  const prevById = new Map<string, GachaEvent>();
  for (const event of prevWinners) {
    if (isUsableEvent(event)) prevById.set(event.id, event);
  }
  const nextById = new Map<string, GachaEvent>();
  const mergeableNext: GachaEvent[] = [];
  for (const event of nextWinners) {
    if (isUsableEvent(event)) nextById.set(event.id, event);
    if (isMergeableEvent(event)) mergeableNext.push(event);
  }
  mergeableNext.sort((a, b) => a.id.localeCompare(b.id));

  const winnerLosses: WinnerTurnoverLoss[] = winnerReport.lost.map((item) => {
    const prevEvent = prevById.get(item.id);
    let replacement: GachaEvent | null = null;
    if (prevEvent !== undefined && isMergeableEvent(prevEvent)) {
      for (const candidate of mergeableNext) {
        // Pairwise check keeps `candidate.id` accurate even if `prevEvent` had
        // higher confidence and would win inside `mergeEvents([[candidate], [prevEvent]])`.
        if (mergeEvents([[candidate], [prevEvent]]).events.length === 1) {
          replacement = candidate;
          break;
        }
      }
    }

    return {
      ...item,
      game,
      sourceId: prevEvent?.sourceId ?? "",
      classification: replacement === null ? "unexplained" : "replaced",
      replacedById: replacement?.id ?? null,
      replacedByTitle: replacement?.title ?? null,
      replacedBySourceId: replacement?.sourceId ?? null,
    };
  });

  const coveredLosses: CoveredSourceLoss[] = [];
  const seenCovered = new Set<string>();
  for (const check of sourceChecks) {
    if (check.game !== game || check.status !== "checked") continue;
    for (const srcLost of check.lost) {
      const survivor = nextById.get(srcLost.id);
      if (survivor === undefined) continue;
      const dedupeKey = `${check.sourceId}|${srcLost.id}`;
      if (seenCovered.has(dedupeKey)) continue;
      seenCovered.add(dedupeKey);
      coveredLosses.push({
        game,
        sourceId: check.sourceId,
        coveredBySourceId: survivor.sourceId,
        event: srcLost,
      });
    }
  }
  coveredLosses.sort(
    (a, b) =>
      a.sourceId.localeCompare(b.sourceId) ||
      a.event.id.localeCompare(b.event.id),
  );

  return {
    game,
    previousWinnerCount: prevWinners.length,
    nextWinnerCount: nextWinners.length,
    previousActiveWinnerCount: winnerReport.previousActiveCount,
    winnerLosses,
    coveredLosses,
  };
}

/**
 * Clean untrusted source strings before placing them into a GitHub Actions
 * `::warning::` annotation, an issue line, or a Markdown step summary cell.
 */
export function tidyReportText(value: string, maxLength = 120): string {
  return sanitizeText(value, { maxLength })
    .replace(/[\r\n\x00-\x1f\x7f]+/g, " ")
    .trim();
}

const DEFAULT_MAX_WARNING_ITEMS = 5;

/** Single-line sanitized warning for logs and GitHub Actions `::warning::` (source-level helper). */
export function formatTurnoverWarning(
  loss: SourceTurnoverLoss,
  maxItems = DEFAULT_MAX_WARNING_ITEMS,
): string {
  const sourceId = tidyReportText(loss.sourceId, 60);
  const items = loss.lost.slice(0, maxItems).map((item) => {
    const id = tidyReportText(item.id, 100);
    const title = tidyReportText(item.title, 80);
    const url = tidyReportText(item.sourceUrl, 160);
    const latest = item.latestEndUtc ?? "unknown";
    const parts = [
      `"${title}"`,
      `latestEnd=${latest}`,
      `${item.endPrecision}/${item.reason}`,
    ];
    if (url.length > 0) parts.push(url);
    return `${id} (${parts.join(", ")})`;
  });
  const extra =
    loss.lost.length > maxItems
      ? `; (+${loss.lost.length - maxItems} more; see step summary)`
      : "";
  return (
    `${sourceId}: turnover continuity (report-only): ` +
    `${loss.lost.length}/${loss.previousActiveCount} still-active event(s) disappeared ` +
    `(${loss.previousCount} → ${loss.nextCount} rows): ` +
    `${items.join("; ")}${extra}`
  );
}

/** Single-line sanitized warning for winner-level losses of one game. */
export function formatWinnerTurnoverWarning(
  game: GameId,
  losses: readonly WinnerTurnoverLoss[],
  maxItems = DEFAULT_MAX_WARNING_ITEMS,
): string {
  const items = losses.slice(0, maxItems).map((item) => {
    const id = tidyReportText(item.id, 100);
    const title = tidyReportText(item.title, 80);
    const url = tidyReportText(item.sourceUrl, 160);
    const latest = item.latestEndUtc ?? "unknown";
    const status =
      item.classification === "replaced" && item.replacedById !== null
        ? `replaced → ${tidyReportText(item.replacedById, 100)}`
        : "unexplained";
    const parts = [
      status,
      `"${title}"`,
      `latestEnd=${latest}`,
      `${item.endPrecision}/${item.reason}`,
    ];
    if (url.length > 0) parts.push(url);
    return `${id} (${parts.join(", ")})`;
  });
  const extra =
    losses.length > maxItems
      ? `; (+${losses.length - maxItems} more; see step summary)`
      : "";
  return (
    `${tidyReportText(game, 30)}: turnover continuity (report-only): ` +
    `${losses.length} still-active winner(s) disappeared: ` +
    `${items.join("; ")}${extra}`
  );
}

/** Single-line warning when a changed source's previous baseline could not be checked. */
export function formatContinuitySkipWarning(check: SourceContinuityCheck): string {
  return `${tidyReportText(check.sourceId, 60)}: turnover continuity not checked (${check.skipReason ?? "unknown"})`;
}

function escapeCell(value: string, maxLength = 120): string {
  return tidyReportText(value, maxLength)
    .replaceAll("|", "\\|")
    .replaceAll("`", "'");
}

/** Legacy source-level Markdown table helper (kept exported for direct callers/tests). */
export function formatTurnoverSummaryMarkdown(
  losses: readonly SourceTurnoverLoss[],
): string {
  if (losses.length === 0) return "";
  const rows: string[] = [];
  for (const loss of losses) {
    const sourceId = escapeCell(loss.sourceId, 60);
    for (const item of loss.lost) {
      const id = escapeCell(item.id, 100);
      const title = escapeCell(item.title, 100);
      const latest = item.latestEndUtc ?? "unknown";
      const url = item.sourceUrl ? escapeCell(item.sourceUrl, 200) : "—";
      rows.push(
        `| \`${sourceId}\` | \`${id}\` | ${title} | ${item.endPrecision} | ${latest} | ${item.reason} | ${url} |`,
      );
    }
  }

  return (
    `\n#### Turnover continuity (report-only)\n\n` +
    `| source | event id | title | end precision | latest end (UTC) | reason | source url |\n` +
    `| --- | --- | --- | --- | --- | --- | --- |\n` +
    `${rows.join("\n")}\n`
  );
}

/**
 * Full Markdown section for `$GITHUB_STEP_SUMMARY` covering:
 * - actionable winner-level losses (`unexplained` / `replaced`),
 * - diagnostic `covered` source losses (no handoff), and
 * - explicit non-first-capture continuity skips (`url_changed`,
 *   `previous_unreadable`, `previous_unparseable`).
 *
 * Returns `""` when there is nothing to report.
 */
export function formatTurnoverReportMarkdown(input: {
  winnerLosses: readonly WinnerTurnoverLoss[];
  coveredLosses: readonly CoveredSourceLoss[];
  checks: readonly SourceContinuityCheck[];
}): string {
  const skipped = input.checks.filter(
    (c) => c.status === "skipped" && c.skipReason !== "first_capture",
  );
  if (
    input.winnerLosses.length === 0 &&
    input.coveredLosses.length === 0 &&
    skipped.length === 0
  ) {
    return "";
  }

  const sections: string[] = ["\n#### Turnover continuity (report-only)\n"];

  if (input.winnerLosses.length > 0) {
    const rows = input.winnerLosses.map((item) => {
      const game = escapeCell(item.game, 30);
      const source = escapeCell(item.sourceId || "—", 60);
      const id = escapeCell(item.id, 100);
      const cls =
        item.classification === "replaced" && item.replacedById !== null
          ? `replaced → \`${escapeCell(item.replacedById, 100)}\``
          : "unexplained";
      const title = escapeCell(item.title, 100);
      const latest = item.latestEndUtc ?? "unknown";
      const url = item.sourceUrl ? escapeCell(item.sourceUrl, 200) : "—";
      return `| \`${game}\` | \`${source}\` | \`${id}\` | ${cls} | ${title} | ${item.endPrecision} | ${latest} | ${item.reason} | ${url} |`;
    });
    sections.push(
      `| game | source | event id | classification | title | end precision | latest end (UTC) | reason | source url |\n` +
        `| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n` +
        `${rows.join("\n")}\n`,
    );
  }

  if (input.coveredLosses.length > 0) {
    const rows = input.coveredLosses.map((item) => {
      const game = escapeCell(item.game, 30);
      const source = escapeCell(item.sourceId, 60);
      const id = escapeCell(item.event.id, 100);
      const coveredBy = escapeCell(item.coveredBySourceId, 60);
      const title = escapeCell(item.event.title, 100);
      const latest = item.event.latestEndUtc ?? "unknown";
      return `| \`${game}\` | \`${source}\` | \`${id}\` | covered (diagnostic) by \`${coveredBy}\` | ${title} | ${latest} |`;
    });
    sections.push(
      `\n**Covered source losses (diagnostic, no handoff):**\n\n` +
        `| game | dropped from | event id | status | title | latest end (UTC) |\n` +
        `| --- | --- | --- | --- | --- | --- |\n` +
        `${rows.join("\n")}\n`,
    );
  }

  if (skipped.length > 0) {
    const lines = skipped.map(
      (c) =>
        `- \`${escapeCell(c.sourceId, 60)}\` (\`${escapeCell(c.game, 30)}\`): continuity not checked (\`${c.skipReason ?? "unknown"}\`)`,
    );
    sections.push(`\n**Skipped continuity checks:**\n\n${lines.join("\n")}\n`);
  }

  return sections.join("\n");
}
