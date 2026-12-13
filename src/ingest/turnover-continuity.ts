import type { GachaEvent, Precision, Region } from "../shared/schema.ts";
import { latestBoundaryMs } from "../shared/time.ts";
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
   * a claimed exact deadline.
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
 * event sets for one source at clock `now`.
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
 * Clean untrusted source strings before placing them into a GitHub Actions
 * `::warning::` annotation or a Markdown step summary table cell.
 */
export function tidyReportText(value: string, maxLength = 120): string {
  return sanitizeText(value, { maxLength })
    .replace(/[\r\n\x00-\x1f\x7f]+/g, " ")
    .trim();
}

const DEFAULT_MAX_WARNING_ITEMS = 5;

/** Single-line sanitized warning for logs and GitHub Actions `::warning::`. */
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

/** Markdown table section for `$GITHUB_STEP_SUMMARY`; empty when no losses. */
export function formatTurnoverSummaryMarkdown(
  losses: readonly SourceTurnoverLoss[],
): string {
  if (losses.length === 0) return "";
  const cell = (value: string, maxLength = 120) =>
    tidyReportText(value, maxLength).replaceAll("|", "\\|").replaceAll("`", "'");

  const rows: string[] = [];
  for (const loss of losses) {
    const sourceId = cell(loss.sourceId, 60);
    for (const item of loss.lost) {
      const id = cell(item.id, 100);
      const title = cell(item.title, 100);
      const latest = item.latestEndUtc ?? "unknown";
      const url = item.sourceUrl ? cell(item.sourceUrl, 200) : "—";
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
