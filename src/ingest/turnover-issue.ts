/**
 * Durable GitHub issue handoff planner for turnover continuity findings (AM-1b).
 *
 * Follows the `src/ingest/liveness.ts` / `scripts/stale-source-issue.ts` pattern:
 * - one bot-authored issue found by `TURNOVER_ISSUE_LABEL` and author login;
 * - one line per `game · source · event id · latest end` for actionable
 *   winner-level losses (`unexplained` and `replaced`), plus low-priority lines
 *   for baseline read/parse skips (`previous_unreadable`, `previous_unparseable`);
 * - suppresses identical repeats;
 * - comments only when new keys arrive so GitHub notifies the operator;
 * - NEVER closes the issue automatically — an agent or the operator closes it
 *   after verifying a fix, expiry across all regions, or sourced withdrawal.
 */
import type { OpenIssue } from "./liveness.ts";
import { sanitizeUrl } from "./sanitize.ts";
import {
  tidyReportText,
  type ContinuitySkipReason,
  type SourceContinuityCheck,
  type TurnoverRunReport,
  type WinnerTurnoverLoss,
} from "./turnover-continuity.ts";

/** Issue lookup key: label + bot author login, never title alone. */
export const TURNOVER_ISSUE_LABEL = "turnover-continuity";
export const TURNOVER_ISSUE_TITLE =
  "Turnover continuity: active events disappeared at snapshot rotation";

const KEYS_MARKER = /<!-- turnover-continuity-keys: ([\s\S]*?) -->/;
const COMMENT_KEYS_MARKER = /<!-- turnover-continuity-comment-keys: ([\s\S]*?) -->/;
const ITEMS_BLOCK =
  /<!-- turnover-continuity-items:start -->\r?\n([\s\S]*?)\r?\n<!-- turnover-continuity-items:end -->/;

/** Skip reasons escalated as low-priority baseline errors into the handoff issue. */
const ISSUE_SKIP_REASONS = new Set<ContinuitySkipReason>([
  "previous_unreadable",
  "previous_unparseable",
]);

export interface TurnoverIssueItem {
  kind: "loss" | "skip";
  key: string;
  line: string;
}

function cleanToken(value: string, maxLength = 100): string {
  return tidyReportText(value, maxLength)
    .replaceAll("`", "'")
    .replaceAll("-->", "--")
    .replaceAll("|", "/");
}

function lossKey(item: WinnerTurnoverLoss): string {
  const cls =
    item.classification === "replaced" && item.replacedById !== null
      ? `replaced:${cleanToken(item.replacedById, 100)}`
      : "unexplained";
  return [
    "loss",
    cleanToken(item.game, 30),
    cleanToken(item.sourceId || "unknown", 60),
    cleanToken(item.id, 100),
    item.latestEndUtc ?? "unknown",
    cls,
  ].join("|");
}

function lossLine(item: WinnerTurnoverLoss, observedAt: string): string {
  const game = cleanToken(item.game, 30);
  const source = cleanToken(item.sourceId || "unknown", 60);
  const id = cleanToken(item.id, 100);
  const latest = item.latestEndUtc ?? "unknown";
  const title = cleanToken(item.title, 100);
  const cls =
    item.classification === "replaced" && item.replacedById !== null
      ? `replaced → \`${cleanToken(item.replacedById, 100)}\``
      : "unexplained";
  const safeUrl = sanitizeUrl(item.sourceUrl);
  const url = safeUrl ? ` · ${safeUrl}` : "";
  // Wrap untrusted title in an inline code span (`cleanToken` strips backticks)
  // so GitHub cannot interpret `@mentions`, `#N` issue refs, links, or images.
  return `- \`${game}\` · \`${source}\` · \`${id}\` · ${latest} · **${cls}** · \`${title}\` (${item.endPrecision}/${item.reason})${url} · observed ${observedAt}`;
}

function skipKey(check: SourceContinuityCheck): string {
  return [
    "skip",
    cleanToken(check.game, 30),
    cleanToken(check.sourceId, 60),
    check.skipReason ?? "unknown",
  ].join("|");
}

function skipLine(check: SourceContinuityCheck, observedAt: string): string {
  const game = cleanToken(check.game, 30);
  const source = cleanToken(check.sourceId, 60);
  const reason = check.skipReason ?? "unknown";
  return `- [low-priority skip] \`${game}\` · \`${source}\` · continuity not checked (\`${reason}\`) · observed ${observedAt}`;
}

/**
 * Extract actionable handoff items from a refresh turnover report.
 *
 * Excludes diagnostic `coveredLosses`, `first_capture` skips, and planned
 * `url_changed` skips so the issue only carries actionable winner losses and
 * genuine baseline read/parse failures.
 */
export function itemsFromTurnoverReport(
  report: TurnoverRunReport,
): TurnoverIssueItem[] {
  const observedAt = tidyReportText(report.generatedAt, 40);
  const byKey = new Map<string, TurnoverIssueItem>();

  for (const loss of report.winnerLosses) {
    const key = lossKey(loss);
    if (!byKey.has(key)) {
      byKey.set(key, {
        kind: "loss",
        key,
        line: lossLine(loss, observedAt),
      });
    }
  }

  for (const check of report.checks) {
    if (
      check.status !== "skipped" ||
      check.skipReason === null ||
      !ISSUE_SKIP_REASONS.has(check.skipReason)
    ) {
      continue;
    }
    const key = skipKey(check);
    if (!byKey.has(key)) {
      byKey.set(key, {
        kind: "skip",
        key,
        line: skipLine(check, observedAt),
      });
    }
  }

  return [...byKey.values()];
}

/** Recorded dedupe keys from an existing issue body, or null if absent/invalid. */
export function keysFromTurnoverBody(body: string): string[] | null {
  const match = KEYS_MARKER.exec(body);
  if (match === null) return null;
  try {
    const parsed = JSON.parse(match[1]!.trim()) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
  } catch {
    return null;
  }
}

/** Recorded added keys from an existing bot notification comment, or null if absent/invalid. */
export function keysFromTurnoverComment(body: string): string[] | null {
  const match = COMMENT_KEYS_MARKER.exec(body);
  if (match === null) return null;
  try {
    const parsed = JSON.parse(match[1]!.trim()) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
  } catch {
    return null;
  }
}

/** Previously recorded item lines preserved verbatim across updates. */
export function linesFromTurnoverBody(body: string): string[] {
  const match = ITEMS_BLOCK.exec(body);
  if (match === null) return [];
  return match[1]!
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
}

export function turnoverIssueBody(
  keys: readonly string[],
  lines: readonly string[],
  updatedAt: string,
  runUrl?: string | null,
): string {
  const sortedKeys = [...new Set(keys)].sort();
  const safeJson = JSON.stringify(sortedKeys).replaceAll("-->", "--\\>");
  const runNote =
    runUrl && runUrl.trim().length > 0
      ? `\nLatest refresh run: ${tidyReportText(runUrl, 240)}`
      : "";

  return [
    `<!-- turnover-continuity-keys: ${safeJson} -->`,
    "Active merged-winner events disappeared (or had their identity replaced) during scheduled snapshot rotation, or a source baseline could not be checked.",
    "This issue is report-only: snapshots are not rejected by this check, and this issue is **never closed automatically**.",
    "Link this issue from the Maintenance handoff and close it manually only after verifying a correction, expiry in all regions, or sourced withdrawal.",
    "",
    "<!-- turnover-continuity-items:start -->",
    ...lines,
    "<!-- turnover-continuity-items:end -->",
    "",
    `Last updated at ${tidyReportText(updatedAt, 40)}.${runNote}`,
    "",
  ].join("\n");
}

/**
 * Planned issue operation. Deliberately omits `close` so the automation can
 * never auto-close an unresolved continuity finding.
 */
export type TurnoverIssueAction =
  | { kind: "none" }
  | { kind: "open"; body: string }
  | { kind: "update"; number: number; body: string; comment: string; addedKeys: string[] };

export function planTurnoverIssue(
  open: OpenIssue | null,
  report: TurnoverRunReport,
  options: { runUrl?: string | null } = {},
): TurnoverIssueAction {
  const incoming = itemsFromTurnoverReport(report);
  if (incoming.length === 0) return { kind: "none" };

  if (open === null) {
    return {
      kind: "open",
      body: turnoverIssueBody(
        incoming.map((item) => item.key),
        incoming.map((item) => item.line),
        report.generatedAt,
        options.runUrl,
      ),
    };
  }

  const existingKeys = new Set(keysFromTurnoverBody(open.body) ?? []);
  const added = incoming.filter((item) => !existingKeys.has(item.key));
  if (added.length === 0) return { kind: "none" };

  const addedKeys = [...new Set(added.map((item) => item.key))].sort();
  const safeAddedJson = JSON.stringify(addedKeys).replaceAll("-->", "--\\>");
  const existingLines = linesFromTurnoverBody(open.body);
  const allKeys = [...existingKeys, ...addedKeys];
  const allLines = [...existingLines, ...added.map((item) => item.line)];

  const runSuffix =
    options.runUrl && options.runUrl.trim().length > 0
      ? `\n\nRefresh run: ${tidyReportText(options.runUrl, 240)}`
      : "";
  const comment = [
    `<!-- turnover-continuity-comment-keys: ${safeAddedJson} -->`,
    `New turnover continuity finding(s) recorded at ${tidyReportText(report.generatedAt, 40)}:`,
    "",
    ...added.map((item) => item.line),
  ].join("\n") + runSuffix;

  return {
    kind: "update",
    number: open.number,
    body: turnoverIssueBody(allKeys, allLines, report.generatedAt, options.runUrl),
    comment,
    addedKeys,
  };
}

export interface TurnoverIssueClient {
  create(title: string, body: string): string;
  edit(number: number, body: string): void;
  comment(number: number, body: string): void;
  /** Optional bot-comment lookup so replay after a partial `comment -> edit` failure avoids duplicate comments. */
  listBotComments?(number: number): readonly string[];
}

/**
 * Execute a planned turnover issue action.
 *
 * Just like `applyStaleIssue`, posts the notification comment *before* updating
 * the body marker so a partial failure cannot silently swallow an alert. When
 * replaying after a partial failure where the bot comment already landed before
 * `edit` failed, `listBotComments` prevents duplicating the notification comment.
 */
export function applyTurnoverIssue(
  action: TurnoverIssueAction,
  client: TurnoverIssueClient,
): string {
  switch (action.kind) {
    case "none":
      return "no new turnover continuity findings";
    case "open":
      return `opened ${client.create(TURNOVER_ISSUE_TITLE, action.body)}`;
    case "update": {
      let alreadyCommented = false;
      if (client.listBotComments) {
        const covered = new Set<string>();
        for (const body of client.listBotComments(action.number)) {
          for (const key of keysFromTurnoverComment(body) ?? []) {
            covered.add(key);
          }
        }
        alreadyCommented = action.addedKeys.every((key) => covered.has(key));
      }
      if (!alreadyCommented) {
        client.comment(action.number, action.comment);
      }
      client.edit(action.number, action.body);
      return alreadyCommented
        ? `updated #${action.number} (skipped duplicate comment)`
        : `updated #${action.number} with a comment`;
    }
  }
}
