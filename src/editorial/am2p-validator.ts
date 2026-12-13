/**
 * AM-2P: Deterministic safety validation boundary for DeepSeek Flash candidates.
 *
 * Pure and offline-testable. Never mutates production feed or reviewed files.
 * Every raw model output enters here and exits with an explicit non-authoritative
 * disposition:
 * - `passed_deterministic_checks`: `create_candidate` draft materialized through
 *   `ReviewedBatch` / `GachaEvent`; still requires independent agent verification
 *   before anything may be copied into `data/reviewed/`.
 * - `needs_agent_verification`: `patch_existing` proposal whose whitelisted fields,
 *   quotes, dates, and patched `GachaEvent` schema all passed deterministic checks.
 * - `flag_only`: downgraded for manual inspection (e.g. targeting a `reviewed` row,
 *   sensitive patch fields, or suspected purchase-cutoff vs event-end swap).
 * - `rejected`: explicit typed safety/schema/dedup failure code.
 * - `unresolved`: incomplete/invalid response, non-date expression, missing
 *   production-derived update anchor, or conflicting timezone markers.
 */
import { GAMES } from "../shared/games.ts";
import { TRACKED_GAME_SET } from "../shared/project.ts";
import {
  GachaEvent,
  eventId,
  type GameId,
  type Precision,
  type ProvenanceStatus,
  type Region,
} from "../shared/schema.ts";
import { titleExtends, titleSimilarity } from "../ingest/merge.ts";
import { materializeReviewedBatch } from "../ingest/reviewed.ts";
import {
  AM2P_TIME_BASIS,
  Am2pModelResponseSchema,
  type Am2pAdditionalDeadline,
  type Am2pDateBoundary,
  type Am2pFinding,
  type Am2pModelResponse,
} from "./am2p-contract.ts";

export const AM2P_VALIDATOR_VERSION = "am-2p-validator-v3" as const;

export type Am2pRejectionCode =
  | "incomplete_response"
  | "invalid_json"
  | "contract_mismatch"
  | "quote_not_verbatim"
  | "quote_block_mismatch"
  | "title_quote_mismatch"
  | "raw_not_verbatim"
  | "ambiguous_raw_range"
  | "missing_year"
  | "ambiguous_publication_year"
  | "implicit_year_rollover"
  | "invalid_calendar_date"
  | "non_date_expression"
  | "unsupported_timezone_claim"
  | "conflicting_timezone_markers"
  | "unsupported_precision_upgrade"
  | "missing_update_anchor"
  | "reversed_boundary"
  | "deadline_outside_window"
  | "expired_all_regions"
  | "duplicate_existing_winner"
  | "duplicate_in_run"
  | "targets_reviewed_winner"
  | "possible_cutoff_vs_end_swap"
  | "forbidden_patch_field"
  | "patch_field_mismatch"
  | "sensitive_patch_field"
  | "missing_target_event"
  | "unsupported_game"
  | "schema_validation_failed";

export type Am2pEnvelopeResult =
  | { ok: true; response: Am2pModelResponse }
  | {
      ok: false;
      disposition: "unresolved";
      code: "incomplete_response" | "invalid_json" | "contract_mismatch";
      detail: string;
    };

export interface Am2pUpdateAnchor {
  game: GameId;
  version: string;
  startsAt: string;
  precision: "day";
}

export interface Am2pValidationContext {
  game: GameId;
  sourceId: string;
  noticeId: string;
  sourceUrl: string;
  noticeTitle?: string | undefined;
  noticeText: string;
  parserCandidates?: GachaEvent[] | undefined;
  mergedWinners: GachaEvent[];
  /**
   * Evaluation-side clock used ONLY for post-extraction expiry filtering and
   * `ReviewedBatch.reviewedAt` schema checks. NEVER passed to the model.
   */
  nowUtc?: string | undefined;
  /**
   * Production-derived day-precision version update anchors, keyed by `${game}:${version}`
   * (e.g. `"genshin:7.2"`, `"hsr:4.7"`, `"zzz:3.4"`).
   */
  updateAnchors?: Record<string, Am2pUpdateAnchor> | undefined;
  /**
   * Optional list of draft events already passed in earlier packets of the same run
   * for cross-packet deduplication including title variants (R4 / M5).
   */
  seenRunDrafts?: GachaEvent[] | undefined;
}

export interface Am2pNormalizedDeadline {
  purpose: string;
  raw: string;
  precision: Precision;
  endsAt: string | null;
  regionScoped: boolean;
  regionEnds: Record<Region, string> | null;
  quote: string;
}

export type Am2pValidationDisposition =
  | "passed_deterministic_checks"
  | "needs_agent_verification"
  | "flag_only"
  | "rejected"
  | "unresolved";

export type Am2pValidationMode =
  | "reviewed_batch_materialized"
  | "patch_checked"
  | "flag_only"
  | "none";

export interface Am2pValidatedFinding {
  findingIndex: number;
  kind: Am2pFinding["kind"];
  requestedAction: Am2pFinding["action"];
  disposition: Am2pValidationDisposition;
  validationMode: Am2pValidationMode;
  codes: Am2pRejectionCode[];
  warnings: string[];
  detail: string | null;
  targetEventId: string | null;
  matchedWinnerId: string | null;
  derivedEventId: string | null;
  /** Draft event materialized through ReviewedBatch — NOT verified for publication. */
  draftEvent: GachaEvent | null;
  normalizedPatch: {
    targetEventId: string;
    patchFields: string[];
    endsAt?: string | null | undefined;
    endPrecision?: Precision | undefined;
    regionScoped?: boolean | undefined;
    regionEnds?: Record<Region, string> | null | undefined;
    summary?: string | null | undefined;
    additionalDeadlines: Am2pNormalizedDeadline[];
  } | null;
  additionalDeadlines: Am2pNormalizedDeadline[];
  rawFinding: Am2pFinding;
}

export interface Am2pPacketValidationResult {
  packetId: string;
  noticeId: string;
  game: GameId;
  modelStatus: Am2pModelResponse["status"] | "unresolved";
  abstentionReason: string | null;
  envelopeUncertainties: string[];
  envelopeError: {
    code: "incomplete_response" | "invalid_json" | "contract_mismatch";
    detail: string;
  } | null;
  publicationYears: number[];
  findings: Am2pValidatedFinding[];
  counts: {
    passedDeterministicChecks: number;
    needsAgentVerification: number;
    flagOnly: number;
    rejected: number;
    unresolved: number;
  };
}

const DEFAULT_REGION_OFFSETS: Record<Region, number> = {
  asia: 8,
  europe: 1,
  america: -5,
};

const MAPPED_SERVER_TIME_GAMES = new Set<GameId>([
  "genshin",
  "hsr",
  "zzz",
  "wuwa",
  "endfield",
]);

const UNMAPPED_SERVER_TIME_GAMES = new Set<GameId>(["nte"]);

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_NAMES_RE =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";

const ALLOWED_PATCH_FIELDS = new Set<string>([
  "endsAt",
  "endPrecision",
  "regionScoped",
  "regionEnds",
  "regionEnds.asia",
  "regionEnds.europe",
  "regionEnds.america",
  "end.raw",
  "end.precision",
  "end.timeBasis",
  "end.offset",
  "additionalDeadlines",
  "summary",
]);

const SENSITIVE_PATCH_FIELDS = new Set<string>([
  "title",
  "type",
  "provenanceStatus",
  "recognitionSubjects",
  "startsAt",
  "startPrecision",
  "start.raw",
  "start.precision",
  "start.timeBasis",
  "start.offset",
]);

const FORBIDDEN_PATCH_FIELDS = new Set<string>([
  "id",
  "sourceId",
  "game",
  "sourceUrl",
  "status",
  "extractionMethod",
]);

/**
 * Parse and validate the raw DeepSeek chat completion payload.
 * Any non-"stop" finish_reason, empty text, invalid JSON, or contract mismatch
 * becomes an explicit `unresolved` failure (never `ok`).
 */
export function parseAm2pEnvelope(
  rawText: string | null | undefined,
  finishReason: string | null | undefined,
  expectedPacketId?: string,
): Am2pEnvelopeResult {
  if (finishReason !== "stop") {
    return {
      ok: false,
      disposition: "unresolved",
      code: "incomplete_response",
      detail: `Expected finish_reason='stop', received '${String(finishReason ?? "null")}'`,
    };
  }
  if (typeof rawText !== "string" || !rawText.trim()) {
    return {
      ok: false,
      disposition: "unresolved",
      code: "invalid_json",
      detail: "Model returned empty content",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      disposition: "unresolved",
      code: "invalid_json",
      detail: `JSON.parse failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return parseAm2pEnvelopeObject(parsed, finishReason, expectedPacketId);
}

/**
 * Validate an already-decoded JSON object (e.g. from retained AM-2A evidence logs).
 */
export function parseAm2pEnvelopeObject(
  parsed: unknown,
  finishReason: string | null | undefined,
  expectedPacketId?: string,
): Am2pEnvelopeResult {
  if (finishReason !== "stop" && finishReason !== "cache_hit") {
    return {
      ok: false,
      disposition: "unresolved",
      code: "incomplete_response",
      detail: `Expected finish_reason='stop', received '${String(finishReason ?? "null")}'`,
    };
  }
  if (parsed === null || parsed === undefined) {
    return {
      ok: false,
      disposition: "unresolved",
      code: "invalid_json",
      detail: "Missing model response object",
    };
  }
  const checked = Am2pModelResponseSchema.safeParse(parsed);
  if (!checked.success) {
    const first = checked.error.issues[0];
    return {
      ok: false,
      disposition: "unresolved",
      code: "contract_mismatch",
      detail: first
        ? `${first.path.join(".") || "(root)"}: ${first.message}`
        : "Model response failed AM-2P Zod schema",
    };
  }
  if (expectedPacketId && checked.data.packetId !== expectedPacketId) {
    return {
      ok: false,
      disposition: "unresolved",
      code: "contract_mismatch",
      detail: `packetId mismatch: expected '${expectedPacketId}', got '${checked.data.packetId}'`,
    };
  }
  return { ok: true, response: checked.data };
}

interface NormalizedTextMap {
  text: string;
  /** Original start index in input string for each character in `text`. */
  origStarts: number[];
  /** Original exclusive end index in input string for each character in `text`. */
  origEnds: number[];
}

const INLINE_HTML_TAG_RE =
  /^<\/?(?:t|b|strong|i|em|u|span|a|code|small|sub|sup|font)\b[^>]*>/i;
const ANY_HTML_TAG_RE = /^<[^>]+>/;
const INLINE_BBCODE_TAG_RE =
  /^\[\/?(?:b|i|u|url|strike|spoiler|code)(?:=[^\]]*)?\]/i;
const BLOCK_BBCODE_TAG_RE =
  /^\[\/?(?:p|h[1-6]|img|list|\*|quote|table|tr|td|th|hr)(?:=[^\]]*)?(?:\s+[^\]]*)?\]/i;

/**
 * Normalize markup/whitespace/quotes/dashes while retaining exact source positions
 * for every normalized character. Inline tags (`<t>`, `<b>`, `[b]`, ...) strip to
 * empty string so punctuation like `<t>02:59</t>.` matches `02:59.` cleanly (L3).
 */
function normalizeWithPositions(input: string): NormalizedTextMap {
  let out = "";
  const origStarts: number[] = [];
  const origEnds: number[] = [];
  let pendingSpaceStart = -1;
  let pendingSpaceEnd = -1;

  const pushSpace = (start: number, end: number) => {
    if (out.length === 0) return;
    if (pendingSpaceStart === -1) {
      pendingSpaceStart = start;
      pendingSpaceEnd = end;
    } else {
      pendingSpaceEnd = end;
    }
  };

  const pushChar = (ch: string, start: number, end: number) => {
    if (pendingSpaceStart !== -1) {
      out += " ";
      origStarts.push(pendingSpaceStart);
      origEnds.push(pendingSpaceEnd);
      pendingSpaceStart = -1;
      pendingSpaceEnd = -1;
    }
    out += ch;
    origStarts.push(start);
    origEnds.push(end);
  };

  let i = 0;
  while (i < input.length) {
    const rest = input.slice(i);

    if (rest[0] === "<") {
      const inlineM = INLINE_HTML_TAG_RE.exec(rest);
      if (inlineM) {
        i += inlineM[0].length;
        continue;
      }
      const blockM = ANY_HTML_TAG_RE.exec(rest);
      if (blockM) {
        pushSpace(i, i + blockM[0].length);
        i += blockM[0].length;
        continue;
      }
    }

    if (rest[0] === "[") {
      const inlineBb = INLINE_BBCODE_TAG_RE.exec(rest);
      if (inlineBb) {
        i += inlineBb[0].length;
        continue;
      }
      const blockBb = BLOCK_BBCODE_TAG_RE.exec(rest);
      if (blockBb) {
        pushSpace(i, i + blockBb[0].length);
        i += blockBb[0].length;
        continue;
      }
    }

    if (rest[0] === "&") {
      const ent = /^&(nbsp|amp|quot|#39|apos|lt|gt);/i.exec(rest);
      if (ent) {
        const name = ent[1]!.toLowerCase();
        const len = ent[0].length;
        if (name === "nbsp") pushSpace(i, i + len);
        else if (name === "amp") pushChar("&", i, i + len);
        else if (name === "quot") pushChar('"', i, i + len);
        else if (name === "#39" || name === "apos") pushChar("'", i, i + len);
        else if (name === "lt") pushChar("<", i, i + len);
        else if (name === "gt") pushChar(">", i, i + len);
        i += len;
        continue;
      }
    }

    if (rest.startsWith("**") || rest.startsWith("__")) {
      i += 2;
      continue;
    }

    if (rest[0] === "\\" && rest.length >= 2 && /[[\]()*_`]/.test(rest[1]!)) {
      pushChar(rest[1]!.toLowerCase(), i, i + 2);
      i += 2;
      continue;
    }

    const ch = input[i]!;
    if (/\s/.test(ch)) {
      pushSpace(i, i + 1);
      i += 1;
      continue;
    }

    if (ch === "‘" || ch === "’" || ch === "`") {
      pushChar("'", i, i + 1);
    } else if (ch === "“" || ch === "”") {
      pushChar('"', i, i + 1);
    } else if (ch === "–" || ch === "—" || ch === "−" || ch === "~") {
      pushChar("-", i, i + 1);
    } else if (ch === "×") {
      pushChar("x", i, i + 1);
    } else {
      pushChar(ch.toLowerCase(), i, i + 1);
    }
    i += 1;
  }

  return { text: out, origStarts, origEnds };
}

export function normalizeForVerbatim(text: string): string {
  return normalizeWithPositions(text).text;
}

interface SourceOccurrence {
  origStart: number;
  origEnd: number;
}

function findAllOccurrences(
  needle: string,
  haystack: string,
  hayMap?: NormalizedTextMap,
): SourceOccurrence[] {
  const trimmed = needle.trim();
  if (!trimmed) return [];

  const normNeedle = normalizeWithPositions(trimmed).text;
  if (!normNeedle) return [];

  const map = hayMap ?? normalizeWithPositions(haystack);
  const results: SourceOccurrence[] = [];
  let from = 0;
  while (from <= map.text.length - normNeedle.length) {
    const idx = map.text.indexOf(normNeedle, from);
    if (idx === -1) break;
    const origStart = map.origStarts[idx]!;
    const origEnd = map.origEnds[idx + normNeedle.length - 1]!;
    results.push({ origStart, origEnd });
    from = idx + 1;
  }
  return results;
}

export function isVerbatimInNotice(needle: string, haystack: string): boolean {
  const trimmed = needle.trim();
  if (!trimmed) return false;
  if (haystack.includes(trimmed)) return true;
  return findAllOccurrences(trimmed, haystack).length > 0;
}

/**
 * Extract unique 4-digit years (`20xx`) from actual date expressions in visible prose
 * (including notice title, per L6). Strips URLs and tags first and ignores non-date
 * numbers like "2048 Deck Coins!" (L1).
 */
export function extractPublicationYears(
  noticeText: string,
  noticeTitle?: string,
): number[] {
  const combined = noticeTitle ? `${noticeTitle}\n${noticeText}` : noticeText;
  const stripped = combined
    .replace(/https?:\/\/[^\s)"'\]]+/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[\/?[a-z*][^\]]*\]/gi, " ");

  const years = new Set<number>();
  const patterns = [
    /\b(20\d{2})[/-]\d{1,2}[/-]\d{1,2}\b/g,
    new RegExp(
      `\\b(?:${MONTH_NAMES_RE})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+)(20\\d{2})\\b`,
      "gi",
    ),
    new RegExp(
      `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_NAMES_RE})\\.?(?:,?\\s+)(20\\d{2})\\b`,
      "gi",
    ),
    new RegExp(`\\b(?:${MONTH_NAMES_RE})\\.?,?\\s+(20\\d{2})\\b`, "gi"),
    /\b(20\d{2})年/g,
  ];
  for (const re of patterns) {
    for (const m of stripped.matchAll(re)) {
      if (m[1]) years.add(Number(m[1]));
    }
  }
  return [...years].sort((a, b) => a - b);
}

/**
 * Derive production-faithful, day-precision version update anchors from notices,
 * keyed by `${game}:${version}` (H5). Mirrors `kqm-ginews.ts`, `kqm-hsrnews.ts`,
 * and `zzz-steam-rss.ts` update-day logic; fails closed on conflicting days.
 */
export function deriveUpdateAnchors(
  notices: ReadonlyArray<{ game: GameId; title?: string; content: string }>,
): Record<string, Am2pUpdateAnchor> {
  const anchors = new Map<string, Am2pUpdateAnchor>();
  const conflicted = new Set<string>();

  const record = (game: GameId, version: string, year: number, month: number, day: number) => {
    if (!isValidCalendarDate(year, month, day)) return;
    const key = `${game}:${version}`;
    if (conflicted.has(key)) return;
    const startsAt = toUtcDayIso(year, month, day);
    const existing = anchors.get(key);
    if (existing && existing.startsAt !== startsAt) {
      anchors.delete(key);
      conflicted.add(key);
      return;
    }
    anchors.set(key, { game, version, startsAt, precision: "day" });
  };

  for (const n of notices) {
    const titleLine =
      n.title ?? n.content.split(/\r?\n/, 1)[0]?.replace(/^#+\s*/, "") ?? "";

    if (n.game === "genshin") {
      const ver = /Version (\d+\.\d+) Update Details/i.exec(titleLine)?.[1];
      if (!ver) continue;
      const line = /^Update maintenance begins\s+(.+)$/mi.exec(n.content)?.[1];
      const m =
        line &&
        /<t\s+class="t_(?:lc|gl)"[^>]*>(20\d{2})\/(\d{2})\/(\d{2})\s+\d{2}:\d{2}<\/t>/.exec(
          line,
        );
      if (m) record("genshin", ver, Number(m[1]), Number(m[2]), Number(m[3]));
    } else if (n.game === "hsr") {
      const ver = /Version (\d+\.\d+).*Update Details/i.exec(titleLine)?.[1];
      if (!ver) continue;
      const line = /^Begins at\s+(.+)$/mi.exec(n.content)?.[1];
      const m =
        line &&
        /(20\d{2})\/(\d{2})\/(\d{2})\s+\d{2}:\d{2}:\d{2}\s*\(global\)/i.exec(
          line,
        );
      if (m) record("hsr", ver, Number(m[1]), Number(m[2]), Number(m[3]));
    } else if (n.game === "zzz") {
      const ver = /Version (\d+\.\d+).+Update Announcement/i.exec(titleLine)?.[1];
      if (!ver) continue;
      const plainLines = n.content
        .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6])>/gi, "\n")
        .replace(/<[^>]*>/g, "")
        .split(/\r?\n/)
        .map((s) => s.replace(/\s+/g, " ").trim())
        .filter(Boolean);
      const idx = plainLines.findIndex((l) => /^\\?\[Update Start Time\]$/.test(l));
      if (idx >= 0) {
        const nextLine = plainLines[idx + 1] ?? "";
        const m =
          /^(20\d{2})\/(\d{2})\/(\d{2})\s+\d{2}:\d{2}\s*\(UTC\+8\)$/.exec(
            nextLine,
          );
        if (m) record("zzz", ver, Number(m[1]), Number(m[2]), Number(m[3]));
      }
    }
  }

  return Object.fromEntries(anchors.entries());
}

interface ParsedDateParts {
  year: number | null;
  month: number;
  day: number;
  hour: number | null;
  minute: number | null;
  second: number | null;
  hasExplicitTime: boolean;
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Count distinct calendar-date expressions inside a single `raw` string.
 * More than 1 date or a range separator means the model passed an entire range
 * instead of a single boundary (H3 / C13).
 */
function looksLikeDateRange(raw: string): boolean {
  if (/\s[-–—~]\s/.test(raw) || /(?:\d|\))\s*[–—~]\s*(?:\d|[A-Za-z])/.test(raw)) {
    return true;
  }
  const isoCount = (raw.match(/\b20\d{2}[/-]\d{1,2}[/-]\d{1,2}\b/g) ?? []).length;
  const monthFirstCount = (
    raw.match(
      new RegExp(
        `\\b(?:${MONTH_NAMES_RE})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`,
        "gi",
      ),
    ) ?? []
  ).length;
  const dayFirstCount = (
    raw.match(
      new RegExp(
        `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_NAMES_RE})\\.?\\b`,
        "gi",
      ),
    ) ?? []
  ).length;
  return isoCount + Math.max(monthFirstCount, dayFirstCount) > 1;
}

/**
 * Parse a clock time ONLY when it immediately follows its own date (with optional
 * comma / whitespace / "at"). Never skips across arbitrary text (H3).
 */
function parseImmediateTimeTail(
  tail: string,
): { hour: number; minute: number; second: number } | "invalid" | null {
  const m = tail.match(
    /^[\s,]*(?:at\s+)?(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?\b/i,
  );
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = m[3] ? Number(m[3]) : 0;
  const ampm = m[4]?.toUpperCase();
  if (ampm) {
    if (hour < 1 || hour > 12) return "invalid";
    if (ampm === "AM") hour = hour === 12 ? 0 : hour;
    else hour = hour === 12 ? 12 : hour + 12;
  }
  if (
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return "invalid";
  }
  return { hour, minute, second };
}

function parseRawDateParts(
  raw: string,
): ParsedDateParts | "invalid_date" | "range" | null {
  const s = raw.trim();
  if (looksLikeDateRange(s)) return "range";

  // Pattern 1: YYYY/MM/DD or YYYY-MM-DD (optionally followed immediately by HH:MM[:SS])
  const iso = s.match(/\b(20\d{2})[/-](\d{1,2})[/-](\d{1,2})\b(.*)$/);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (!isValidCalendarDate(year, month, day)) return "invalid_date";
    const time = parseImmediateTimeTail(iso[4] ?? "");
    if (time === "invalid") return "invalid_date";
    return {
      year,
      month,
      day,
      hour: time ? time.hour : null,
      minute: time ? time.minute : null,
      second: time ? time.second : null,
      hasExplicitTime: time !== null,
    };
  }

  // Pattern 2: MonthName DD[, YYYY]
  const monthFirst = s.match(
    new RegExp(
      `\\b(${MONTH_NAMES_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:(?:,?\\s+|\\s+)(20\\d{2})\\b)?(.*)$`,
      "i",
    ),
  );
  if (monthFirst) {
    const month = MONTH_MAP[monthFirst[1]!.toLowerCase()];
    const day = Number(monthFirst[2]);
    const year = monthFirst[3] ? Number(monthFirst[3]) : null;
    if (!month) return null;
    if (!isValidCalendarDate(year ?? 2024, month, day)) return "invalid_date";
    if (year !== null && !isValidCalendarDate(year, month, day)) {
      return "invalid_date";
    }
    const time = parseImmediateTimeTail(monthFirst[4] ?? "");
    if (time === "invalid") return "invalid_date";
    return {
      year,
      month,
      day,
      hour: time ? time.hour : null,
      minute: time ? time.minute : null,
      second: time ? time.second : null,
      hasExplicitTime: time !== null,
    };
  }

  // Pattern 3: DD MonthName [YYYY]
  const dayFirst = s.match(
    new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAMES_RE})\\.?(?:(?:,?\\s+|\\s+)(20\\d{2})\\b)?(.*)$`,
      "i",
    ),
  );
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = MONTH_MAP[dayFirst[2]!.toLowerCase()];
    const year = dayFirst[3] ? Number(dayFirst[3]) : null;
    if (!month) return null;
    if (!isValidCalendarDate(year ?? 2024, month, day)) return "invalid_date";
    if (year !== null && !isValidCalendarDate(year, month, day)) {
      return "invalid_date";
    }
    const time = parseImmediateTimeTail(dayFirst[4] ?? "");
    if (time === "invalid") return "invalid_date";
    return {
      year,
      month,
      day,
      hour: time ? time.hour : null,
      minute: time ? time.minute : null,
      second: time ? time.second : null,
      hasExplicitTime: time !== null,
    };
  }

  return null;
}

function isUpdateRelativeExpression(raw: string): boolean {
  return /\bafter\s+(?:the\s+)?(?:version|ver\.?)\s+[\d.]+\s+(?:update|maintenance)|\b(?:after|following)\s+(?:the\s+)?(?:version\s+)?update\b/i.test(
    raw,
  );
}

function extractVersionNumber(raw: string): string | null {
  const m = raw.match(/\b(?:version|ver\.?)\s+(\d+(?:\.\d+)+)\b/i);
  return m?.[1] ?? null;
}

function isNonDateExpression(raw: string): boolean {
  return /\b(?:during\s+(?:version|ver\.?)|permanent(?:ly)?|long[- ]term|until\s+further\s+notice|ongoing|tbd|tba|coming\s+soon)\b/i.test(
    raw,
  );
}

interface DetectedTimezoneMarker {
  kind: "fixed_offset" | "server_time" | "none";
  offsetMinutes: number | null;
  offsetLabel: string | null;
}

function markerKey(m: DetectedTimezoneMarker): string {
  return `${m.kind}:${m.offsetLabel ?? "none"}`;
}

function formatOffsetLabel(totalMinutes: number): string {
  const sign = totalMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(totalMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

function parseOffsetString(offset: string): number | null {
  const m = offset.match(/^([+-])(\d{2}):(\d{2})$/);
  if (!m) return null;
  const sign = m[1] === "+" ? 1 : -1;
  const hh = Number(m[2]);
  const mm = Number(m[3]);
  if (hh > 14 || mm > 59) return null;
  return sign * (hh * 60 + mm);
}

function scanLocalMarkerText(
  localText: string,
  game: GameId,
): DetectedTimezoneMarker {
  const fixed = localText.match(
    /\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i,
  );
  if (fixed) {
    const sign = fixed[1] === "+" ? 1 : -1;
    const hh = Number(fixed[2]);
    const mm = fixed[3] ? Number(fixed[3]) : 0;
    if (hh <= 14 && mm <= 59) {
      const mins = sign * (hh * 60 + mm);
      return {
        kind: "fixed_offset",
        offsetMinutes: mins,
        offsetLabel: formatOffsetLabel(mins),
      };
    }
  }
  if (/\(\s*UTC\s*\)|\bUTC\b(?!\s*[+-])/i.test(localText)) {
    return { kind: "fixed_offset", offsetMinutes: 0, offsetLabel: "+00:00" };
  }
  if (/\bJST\b/i.test(localText)) {
    return { kind: "fixed_offset", offsetMinutes: 540, offsetLabel: "+09:00" };
  }
  // Verified by `src/ingest/parsers/kqm-hsrnews.ts`: KQM HSRNews renders HoYoLAB
  // global UTC+8 timestamps (`<t class="t_gl">`) literally as `(global)`.
  if (game === "hsr" && /\(\s*global\s*\)/i.test(localText)) {
    return { kind: "fixed_offset", offsetMinutes: 480, offsetLabel: "+08:00" };
  }
  if (/\bserver(?:\s+time)?\b/i.test(localText)) {
    return { kind: "server_time", offsetMinutes: null, offsetLabel: null };
  }
  return { kind: "none", offsetMinutes: null, offsetLabel: null };
}

/**
 * Inspect ONLY the source text directly attached to one specific occurrence of `raw`
 * inside `noticeText` (enclosing `<t class="t_lc|t_gl">` tag, `raw` itself, and its
 * immediate trailing suffix up to the next range separator/newline/date).
 */
function markerAtSourceOccurrence(
  noticeText: string,
  occ: SourceOccurrence,
  role: "start" | "end" | "deadline",
  game: GameId,
): DetectedTimezoneMarker {
  // 1. Check for enclosing Genshin `<t class="t_lc|t_gl">` tag directly wrapping this occurrence
  const prefixWindow = noticeText.slice(Math.max(0, occ.origStart - 96), occ.origStart);
  const lastOpenT = prefixWindow.lastIndexOf("<t");
  const lastCloseT = prefixWindow.lastIndexOf("</t");
  if (lastOpenT > lastCloseT) {
    const tagFrag = prefixWindow.slice(lastOpenT);
    const cls = /\bclass=["']?(t_lc|t_gl)["']?/i.exec(tagFrag)?.[1]?.toLowerCase();
    if (cls === "t_gl" && game === "genshin") {
      return { kind: "fixed_offset", offsetMinutes: 480, offsetLabel: "+08:00" };
    }
    if (cls === "t_lc" && game === "genshin") {
      return { kind: "server_time", offsetMinutes: null, offsetLabel: null };
    }
  }

  const rawSlice = noticeText.slice(occ.origStart, occ.origEnd);
  // Immediate trailing suffix up to newline, block tag, range separator, sentence end, or next date
  let tail = noticeText.slice(occ.origEnd, occ.origEnd + 48);
  tail = tail.replace(/^<\/(?:t|b|strong|i|em|span)>/i, "");
  const stopIdx = tail.search(
    /\r|\n|<\/?(?:p|br|div|li|h[1-6])\b|\[\/?(?:p|b)\]|(?:\s[-–—~]\s)|[–—~]|\.\s|\b20\d{2}[/-]\d{1,2}[/-]\d{1,2}\b/i,
  );
  const immediateTail = stopIdx >= 0 ? tail.slice(0, stopIdx) : tail;
  const direct = scanLocalMarkerText(`${rawSlice} ${immediateTail}`, game);
  if (direct.kind !== "none") return direct;

  // 2. For the start half of a single paired range like `2026-12-03 10:00 - 2026-12-21 11:59 (server time)`,
  // inherit the shared trailing `(server time)` marker on the exact same line when no `<t>` tag separates them.
  if (role === "start") {
    const restOfLine = noticeText
      .slice(occ.origEnd, occ.origEnd + 80)
      .split(/\r|\n|<\/?(?:p|br|div|li)\b|\[\/?p\]/i, 1)[0] ?? "";
    if (
      /^\s*[-–—~]\s*(?:20\d{2}[/-]\d{1,2}[/-]\d{1,2}|[A-Za-z]{3,9}\.?\s+\d{1,2})/.test(
        restOfLine,
      ) &&
      !/<t\b/i.test(restOfLine)
    ) {
      const rangeTailMarker = scanLocalMarkerText(restOfLine, game);
      if (rangeTailMarker.kind !== "none") return rangeTailMarker;
    }
  }

  return { kind: "none", offsetMinutes: null, offsetLabel: null };
}

interface LocatedTimingScope {
  occurrences: SourceOccurrence[];
}

const SUBFIELD_BULLET_RE =
  /^(?:duration|event\s+duration|event\s+period|availability|time|schedule|overview|details|requirements|eligibility|rewards|unlock\s+requirement|claim\s+period|purchase|note|rules|gameplay|how\s+to\s+participate|participation|content|maintenance|bug\s+fix|distribution|update\s+start\s+time|update\s+details|how\s+to\s+update)\b/i;

const BBCODE_TAG_NAMES_RE =
  /^\/?(?:p|b|i|u|h[1-6]|url|img|list|\*|quote|code|spoiler|strike|table|tr|td|th|hr)(?:=|\s|$)/i;

/**
 * Detect markdown heading level (1..6) of the line containing `origStart`, or null.
 */
function lineMarkdownHeadingLevel(text: string, origStart: number): number | null {
  const lineStart = text.lastIndexOf("\n", Math.max(0, origStart - 1)) + 1;
  const prefix = text.slice(lineStart, origStart + 8);
  const m = /^\s*(#{1,6})\s+/.exec(prefix);
  return m ? m[1]!.length : null;
}

/**
 * True when the slice between `quotes.title` and `quotes.timing` crosses an
 * intervening sibling/parent heading, another event header (Markdown, BBCode,
 * WuWa HTML `<p><strong>[...]`, NTE `\[Title]`, HSR `**■ Title**`), or another
 * known event title (catches C1, C6, and C14), while allowing deeper child
 * sub-headings under a top-level `#` single-event markdown heading.
 */
function hasInterveningHeading(
  between: string,
  titleHeadingLevel: number | null,
  knownOtherTitles: readonly string[],
): boolean {
  // 1. Markdown headings: block any heading at equal or higher level than the title,
  // or any markdown heading when the title itself is a bullet/inline item.
  for (const m of between.matchAll(/(?:^|\n)\s*(#{1,6})\s+\S/g)) {
    const level = m[1]!.length;
    if (titleHeadingLevel === null || level <= titleHeadingLevel) return true;
  }
  // 2. HSR Lightward mode entries
  if (
    /(?:^|\n)\s*-\s+(?:Memory of Chaos|Apocalyptic Shadow|Pure Fiction):/i.test(
      between,
    )
  ) {
    return true;
  }
  // 3. HSR bold-square section headers (`**■ Title**` or leading `■ Title`)
  if (/(?:\*\*■\s*[^*\n]{3,120}\*\*|(?:^|\n)\s*■\s*[^\n]{3,120})/.test(between)) {
    return true;
  }
  // 4. WuWa HTML bracketed bold headings (`<p><strong>[Title]...</strong></p>`)
  for (const m of between.matchAll(
    /<(?:strong|b)\b[^>]*>\s*\[([^\]<]{3,120})\][^<]*<\/(?:strong|b)>/gi,
  )) {
    const label = m[1]!.trim();
    if (!SUBFIELD_BULLET_RE.test(label)) return true;
  }
  // 5. BBCode bold section headers (`[b]...[/b]`)
  for (const m of between.matchAll(/\[b\]([^[\]\n]{3,80})\[\/b\]/gi)) {
    const inner = m[1]!.replace(/\\|\[|\]/g, "").trim();
    if (!SUBFIELD_BULLET_RE.test(inner)) return true;
  }
  // 6. NTE / plain escaped-bracket section headers (`\[Title]` or `[Title]` at line/paragraph start)
  for (const m of between.matchAll(
    /(?:^|\n|\[p\]|<p[^>]*>)\s*\\?\[([^\]\n<]{3,100})\]/gi,
  )) {
    const label = m[1]!.trim();
    if (BBCODE_TAG_NAMES_RE.test(label)) continue;
    if (!SUBFIELD_BULLET_RE.test(label)) return true;
  }
  // 7. Bulleted event titles (● / •) separate sibling bullet events (e.g. NTE/ZZZ),
  // whereas inside a top-level `#` single-event markdown article they are body detail bullets.
  if (titleHeadingLevel === null) {
    for (const m of between.matchAll(
      /(?:^|\n|\[p\]|<p[^>]*>|<br\s*\/?>)\s*[●•]\s*([^\n[<]{3,120})/gi,
    )) {
      const label = m[1]!.trim();
      if (!SUBFIELD_BULLET_RE.test(label)) return true;
    }
  }
  // 8. Format-agnostic R1 check: any other known event title occurring between
  // `quotes.title` and `quotes.timing` indicates crossing into another event's block.
  if (knownOtherTitles.length > 0) {
    const normBetween = normalizeForVerbatim(between);
    if (normBetween.length > 0) {
      for (const other of knownOtherTitles) {
        if (normBetween.includes(other)) return true;
      }
    }
  }
  return false;
}

/**
 * Locate the cited `timingQuote` inside `noticeText`, requiring it to follow
 * `titleQuote` within the same block (no intervening heading or other known event
 * title) whenever `titleQuote` is present (M3 + H1 + R1).
 */
function locateTimingScope(
  noticeText: string,
  noticeMap: NormalizedTextMap,
  titleQuote: string | null | undefined,
  timingQuote: string | null | undefined,
  knownOtherTitles: readonly string[] = [],
):
  | { ok: true; scope: LocatedTimingScope }
  | { ok: false; code: "quote_not_verbatim" | "quote_block_mismatch"; detail: string } {
  if (!timingQuote || !timingQuote.trim()) {
    return { ok: true, scope: { occurrences: [] } };
  }
  const timingOccs = findAllOccurrences(timingQuote, noticeText, noticeMap);
  if (timingOccs.length === 0) {
    return {
      ok: false,
      code: "quote_not_verbatim",
      detail: "evidence.quotes.timing is not verbatim in noticeText",
    };
  }
  if (!titleQuote || !titleQuote.trim()) {
    return { ok: true, scope: { occurrences: timingOccs } };
  }
  const titleOccs = findAllOccurrences(titleQuote, noticeText, noticeMap);
  if (titleOccs.length === 0) {
    return {
      ok: false,
      code: "quote_not_verbatim",
      detail: "evidence.quotes.title is not verbatim in noticeText",
    };
  }

  const matched: SourceOccurrence[] = [];
  for (const tOcc of timingOccs) {
    const paired = titleOccs.some((hOcc) => {
      if (tOcc.origStart < hOcc.origStart) return false;
      const between = noticeText.slice(hOcc.origEnd, tOcc.origStart);
      const headingLevel = lineMarkdownHeadingLevel(noticeText, hOcc.origStart);
      if (between.length > (headingLevel === 1 ? 12000 : 4000)) return false;
      return !hasInterveningHeading(between, headingLevel, knownOtherTitles);
    });
    if (paired) matched.push(tOcc);
  }

  if (matched.length === 0) {
    return {
      ok: false,
      code: "quote_block_mismatch",
      detail:
        "evidence.quotes.timing does not follow evidence.quotes.title within the same event block",
    };
  }
  return { ok: true, scope: { occurrences: matched } };
}

function detectBoundTimezoneMarker(
  noticeText: string,
  raw: string,
  timingScope: LocatedTimingScope,
  role: "start" | "end" | "deadline",
  game: GameId,
):
  | { ok: true; marker: DetectedTimezoneMarker; rawOccurrences: SourceOccurrence[] }
  | { ok: false; code: "conflicting_timezone_markers"; detail: string } {
  const rawOccs: SourceOccurrence[] = [];
  for (const scopeOcc of timingScope.occurrences) {
    const slice = noticeText.slice(scopeOcc.origStart, scopeOcc.origEnd);
    const localOccs = findAllOccurrences(raw, slice);
    for (const lo of localOccs) {
      rawOccs.push({
        origStart: scopeOcc.origStart + lo.origStart,
        origEnd: scopeOcc.origStart + lo.origEnd,
      });
    }
  }
  if (rawOccs.length === 0) {
    rawOccs.push(...findAllOccurrences(raw, noticeText));
  }

  const markers = rawOccs.map((occ) =>
    markerAtSourceOccurrence(noticeText, occ, role, game),
  );
  const distinct = new Map<string, DetectedTimezoneMarker>();
  for (const m of markers) distinct.set(markerKey(m), m);

  if (distinct.size > 1) {
    return {
      ok: false,
      code: "conflicting_timezone_markers",
      detail: `${role}.raw "${raw}" matches multiple occurrences with conflicting timezone markers (${[...distinct.keys()].join(", ")})`,
    };
  }
  const only = markers[0] ?? { kind: "none", offsetMinutes: null, offsetLabel: null };
  return { ok: true, marker: only, rawOccurrences: rawOccs };
}

function regionOffsetsForGame(game: GameId): Record<Region, number> {
  const overrides = GAMES[game].resetOffsets;
  return {
    asia: overrides?.asia ?? DEFAULT_REGION_OFFSETS.asia,
    europe: overrides?.europe ?? DEFAULT_REGION_OFFSETS.europe,
    america: overrides?.america ?? DEFAULT_REGION_OFFSETS.america,
  };
}

function toUtcIsoFromLocal(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  offsetMinutes: number,
): string {
  const ms =
    Date.UTC(year, month - 1, day, hour, minute, second) -
    offsetMinutes * 60_000;
  return new Date(ms).toISOString();
}

function toUtcDayIso(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0)).toISOString();
}

interface ResolvedBoundary {
  iso: string | null;
  precision: Precision;
  regionScoped: boolean;
  regionEnds: Record<Region, string> | null;
  explicitYear: number | null;
  resolvedYear: number | null;
  month: number | null;
  warnings: string[];
  rawOccurrences: SourceOccurrence[];
}

type BoundaryResult =
  | { ok: true; value: ResolvedBoundary }
  | {
      ok: false;
      disposition: "rejected" | "unresolved";
      code: Am2pRejectionCode;
      detail: string;
    };

function resolveBoundary(input: {
  role: "start" | "end" | "deadline";
  boundary: Am2pDateBoundary;
  game: GameId;
  noticeText: string;
  timingQuote: string | null | undefined;
  timingScope: LocatedTimingScope;
  pubYears: number[];
  updateAnchors: Record<string, Am2pUpdateAnchor> | undefined;
}): BoundaryResult {
  const {
    role,
    boundary,
    game,
    noticeText,
    timingQuote,
    timingScope,
    pubYears,
    updateAnchors,
  } = input;
  const warnings: string[] = [];

  if (boundary.raw === null) {
    if (boundary.precision === "unknown") {
      return {
        ok: true,
        value: {
          iso: null,
          precision: "unknown",
          regionScoped: false,
          regionEnds: null,
          explicitYear: null,
          resolvedYear: null,
          month: null,
          warnings,
          rawOccurrences: [],
        },
      };
    }
    return {
      ok: false,
      disposition: "rejected",
      code: "raw_not_verbatim",
      detail: `${role}.raw is null while precision is '${boundary.precision}'`,
    };
  }

  if (!isVerbatimInNotice(boundary.raw, noticeText)) {
    return {
      ok: false,
      disposition: "rejected",
      code: "raw_not_verbatim",
      detail: `${role}.raw "${boundary.raw}" is not verbatim in noticeText`,
    };
  }

  if (
    timingQuote &&
    timingQuote.trim() &&
    !isVerbatimInNotice(boundary.raw, timingQuote)
  ) {
    return {
      ok: false,
      disposition: "rejected",
      code: "quote_not_verbatim",
      detail: `${role}.raw "${boundary.raw}" is not contained in evidence.quotes.timing`,
    };
  }

  const parsedParts = parseRawDateParts(boundary.raw);
  if (parsedParts === "range") {
    return {
      ok: false,
      disposition: "rejected",
      code: "ambiguous_raw_range",
      detail: `${role}.raw "${boundary.raw}" contains a date range instead of a single boundary`,
    };
  }
  if (parsedParts === "invalid_date") {
    return {
      ok: false,
      disposition: "rejected",
      code: "invalid_calendar_date",
      detail: `${role}.raw "${boundary.raw}" contains an invalid calendar date or clock time`,
    };
  }

  const isUpdateRel =
    boundary.timeBasis === "update_relative" ||
    isUpdateRelativeExpression(boundary.raw);

  if (parsedParts === null) {
    if (isUpdateRel) {
      const version = extractVersionNumber(boundary.raw);
      const anchor = version ? updateAnchors?.[`${game}:${version}`] : undefined;
      if (anchor && anchor.game === game) {
        const d = new Date(anchor.startsAt);
        return {
          ok: true,
          value: {
            iso: anchor.startsAt,
            precision: "day",
            regionScoped: false,
            regionEnds: null,
            explicitYear: d.getUTCFullYear(),
            resolvedYear: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            warnings,
            rawOccurrences: [],
          },
        };
      }
      return {
        ok: false,
        disposition: "unresolved",
        code: "missing_update_anchor",
        detail: `${role}.raw "${boundary.raw}" is update-relative and no production-derived day anchor for ${game}:${version ?? "?"} is available`,
      };
    }

    if (isNonDateExpression(boundary.raw) || boundary.precision !== "unknown") {
      return {
        ok: false,
        disposition: "unresolved",
        code: "non_date_expression",
        detail: `${role}.raw "${boundary.raw}" is not a concrete calendar date`,
      };
    }

    return {
      ok: true,
      value: {
        iso: null,
        precision: "unknown",
        regionScoped: false,
        regionEnds: null,
        explicitYear: null,
        resolvedYear: null,
        month: null,
        warnings,
        rawOccurrences: [],
      },
    };
  }

  // Resolve year using single-literal-year-in-publication rule
  let resolvedYear = parsedParts.year;
  if (resolvedYear === null) {
    if (pubYears.length === 0) {
      return {
        ok: false,
        disposition: "rejected",
        code: "missing_year",
        detail: `${role}.raw "${boundary.raw}" omits the year and the publication contains no dated 4-digit year`,
      };
    }
    if (pubYears.length > 1) {
      return {
        ok: false,
        disposition: "rejected",
        code: "ambiguous_publication_year",
        detail: `${role}.raw "${boundary.raw}" omits the year and the publication contains multiple years (${pubYears.join(", ")})`,
      };
    }
    resolvedYear = pubYears[0]!;
    if (!isValidCalendarDate(resolvedYear, parsedParts.month, parsedParts.day)) {
      return {
        ok: false,
        disposition: "rejected",
        code: "invalid_calendar_date",
        detail: `${role}.raw "${boundary.raw}" is not a valid date in carried year ${resolvedYear}`,
      };
    }
  }

  // H3: Never take a clock time for an update-relative boundary (e.g. "Nov 11 (after update)")
  if (isUpdateRel) {
    if (boundary.precision === "exact" || parsedParts.hasExplicitTime) {
      return {
        ok: false,
        disposition: "rejected",
        code: "unsupported_precision_upgrade",
        detail: `${role}.raw "${boundary.raw}" is update-relative and cannot carry exact clock precision`,
      };
    }
    return {
      ok: true,
      value: {
        iso: toUtcDayIso(resolvedYear, parsedParts.month, parsedParts.day),
        precision: "day",
        regionScoped: false,
        regionEnds: null,
        explicitYear: parsedParts.year,
        resolvedYear,
        month: parsedParts.month,
        warnings,
        rawOccurrences: [],
      },
    };
  }

  // H1: Bind timezone marker strictly to the cited occurrence(s) in noticeText
  const bound = detectBoundTimezoneMarker(
    noticeText,
    boundary.raw,
    timingScope,
    role,
    game,
  );
  if (!bound.ok) {
    return {
      ok: false,
      disposition: "unresolved",
      code: bound.code,
      detail: bound.detail,
    };
  }
  const { marker, rawOccurrences } = bound;

  const knownTimeBasis = (AM2P_TIME_BASIS as readonly string[]).includes(
    boundary.timeBasis,
  );
  if (!knownTimeBasis && marker.kind !== "fixed_offset") {
    return {
      ok: false,
      disposition: "rejected",
      code: "unsupported_timezone_claim",
      detail: `${role}.timeBasis '${boundary.timeBasis}' is unrecognized without a verified explicit offset attached to '${boundary.raw}'`,
    };
  }

  // Case A: Explicit fixed offset attached to this exact occurrence (UTC+8, t_gl, HSR (global), JST, UTC)
  if (marker.kind === "fixed_offset" && marker.offsetMinutes !== null) {
    if (boundary.timeBasis === "server_local") {
      return {
        ok: false,
        disposition: "rejected",
        code: "unsupported_timezone_claim",
        detail: `${role}.timeBasis 'server_local' contradicts attached global fixed offset '${marker.offsetLabel}' on '${boundary.raw}'`,
      };
    }
    if (boundary.offset !== null) {
      const claimed = parseOffsetString(boundary.offset);
      if (claimed === null || claimed !== marker.offsetMinutes) {
        return {
          ok: false,
          disposition: "rejected",
          code: "unsupported_timezone_claim",
          detail: `${role}.offset '${boundary.offset}' contradicts attached source offset '${marker.offsetLabel}'`,
        };
      }
    }
    if (!parsedParts.hasExplicitTime) {
      if (boundary.precision === "exact") {
        return {
          ok: false,
          disposition: "rejected",
          code: "unsupported_precision_upgrade",
          detail: `${role}.raw "${boundary.raw}" has no clock time for precision='exact'`,
        };
      }
      return {
        ok: true,
        value: {
          iso: toUtcDayIso(resolvedYear, parsedParts.month, parsedParts.day),
          precision: "day",
          regionScoped: false,
          regionEnds: null,
          explicitYear: parsedParts.year,
          resolvedYear,
          month: parsedParts.month,
          warnings,
          rawOccurrences,
        },
      };
    }
    const iso = toUtcIsoFromLocal(
      resolvedYear,
      parsedParts.month,
      parsedParts.day,
      parsedParts.hour!,
      parsedParts.minute!,
      parsedParts.second ?? 0,
      marker.offsetMinutes,
    );
    return {
      ok: true,
      value: {
        iso,
        precision: "exact",
        regionScoped: false,
        regionEnds: null,
        explicitYear: parsedParts.year,
        resolvedYear,
        month: parsedParts.month,
        warnings,
        rawOccurrences,
      },
    };
  }

  // Case B: Server-time marker attached to this occurrence
  if (marker.kind === "server_time") {
    if (UNMAPPED_SERVER_TIME_GAMES.has(game)) {
      if (
        boundary.precision === "exact" ||
        boundary.offset !== null ||
        boundary.timeBasis === "fixed_offset"
      ) {
        return {
          ok: false,
          disposition: "rejected",
          code: "unsupported_timezone_claim",
          detail: `Game '${game}' has no verified UTC mapping for '${boundary.raw}'; exact precision or offset '${String(boundary.offset)}' is forbidden`,
        };
      }
      return {
        ok: true,
        value: {
          iso: toUtcDayIso(resolvedYear, parsedParts.month, parsedParts.day),
          precision: "day",
          regionScoped: false,
          regionEnds: null,
          explicitYear: parsedParts.year,
          resolvedYear,
          month: parsedParts.month,
          warnings,
          rawOccurrences,
        },
      };
    }

    if (MAPPED_SERVER_TIME_GAMES.has(game)) {
      if (boundary.timeBasis === "fixed_offset") {
        return {
          ok: false,
          disposition: "rejected",
          code: "unsupported_timezone_claim",
          detail: `${role}.timeBasis 'fixed_offset' contradicts attached server-time marker on '${boundary.raw}'`,
        };
      }
      if (!parsedParts.hasExplicitTime) {
        if (boundary.precision === "exact") {
          return {
            ok: false,
            disposition: "rejected",
            code: "unsupported_precision_upgrade",
            detail: `${role}.raw "${boundary.raw}" has no clock time for precision='exact'`,
          };
        }
        return {
          ok: true,
          value: {
            iso: toUtcDayIso(resolvedYear, parsedParts.month, parsedParts.day),
            precision: "day",
            regionScoped: false,
            regionEnds: null,
            explicitYear: parsedParts.year,
            resolvedYear,
            month: parsedParts.month,
            warnings,
            rawOccurrences,
          },
        };
      }

      if (boundary.offset !== null) {
        warnings.push(
          `ignored_model_offset_on_server_local:${role}:${boundary.offset}`,
        );
      }

      const offsets = regionOffsetsForGame(game);
      const regionEnds: Record<Region, string> = {
        asia: toUtcIsoFromLocal(
          resolvedYear,
          parsedParts.month,
          parsedParts.day,
          parsedParts.hour!,
          parsedParts.minute!,
          parsedParts.second ?? 0,
          offsets.asia * 60,
        ),
        europe: toUtcIsoFromLocal(
          resolvedYear,
          parsedParts.month,
          parsedParts.day,
          parsedParts.hour!,
          parsedParts.minute!,
          parsedParts.second ?? 0,
          offsets.europe * 60,
        ),
        america: toUtcIsoFromLocal(
          resolvedYear,
          parsedParts.month,
          parsedParts.day,
          parsedParts.hour!,
          parsedParts.minute!,
          parsedParts.second ?? 0,
          offsets.america * 60,
        ),
      };

      if (role === "start") {
        return {
          ok: true,
          value: {
            iso: toUtcDayIso(resolvedYear, parsedParts.month, parsedParts.day),
            precision: "day",
            regionScoped: false,
            regionEnds: null,
            explicitYear: parsedParts.year,
            resolvedYear,
            month: parsedParts.month,
            warnings,
            rawOccurrences,
          },
        };
      }

      return {
        ok: true,
        value: {
          iso: regionEnds.asia,
          precision: "exact",
          regionScoped: true,
          regionEnds,
          explicitYear: parsedParts.year,
          resolvedYear,
          month: parsedParts.month,
          warnings,
          rawOccurrences,
        },
      };
    }
  }

  // Case C: NO attached timezone marker on this occurrence — NEVER let model timeBasis
  // invent server_local or fixed_offset; at most day precision is allowed (H1).
  if (
    boundary.precision === "exact" ||
    boundary.offset !== null ||
    boundary.timeBasis === "server_local" ||
    boundary.timeBasis === "fixed_offset"
  ) {
    return {
      ok: false,
      disposition: "rejected",
      code: "unsupported_timezone_claim",
      detail: `${role}.raw "${boundary.raw}" has no attached timezone marker in noticeText; '${boundary.timeBasis}' / precision='${boundary.precision}' is not permitted`,
    };
  }

  return {
    ok: true,
    value: {
      iso: toUtcDayIso(resolvedYear, parsedParts.month, parsedParts.day),
      precision: "day",
      regionScoped: false,
      regionEnds: null,
      explicitYear: parsedParts.year,
      resolvedYear,
      month: parsedParts.month,
      warnings,
      rawOccurrences,
    },
  };
}

function isReviewedWinner(event: GachaEvent): boolean {
  return (
    event.extractionMethod === "manual" ||
    event.sourceId.startsWith("reviewed-")
  );
}

function findMatchingWinner(
  game: GameId,
  title: string,
  startsAt: string,
  derivedId: string,
  winners: GachaEvent[],
): GachaEvent | null {
  for (const w of winners) {
    if (w.game !== game) continue;
    if (w.id === derivedId) return w;
    const sim = titleSimilarity(title, w.title);
    const ext = titleExtends(title, w.title);
    if (sim >= 0.72 || ext) {
      const startDeltaHours =
        Math.abs(Date.parse(startsAt) - Date.parse(w.startsAt)) / 3_600_000;
      if (startDeltaHours <= 72) return w;
    }
  }
  return null;
}

function titlesCompatible(a: string, b: string): boolean {
  if (titleSimilarity(a, b) >= 0.35 || titleExtends(a, b)) return true;
  const na = normalizeForVerbatim(a);
  const nb = normalizeForVerbatim(b);
  if (!na || !nb) return false;
  return na.includes(nb) || nb.includes(na);
}

function latestEndMs(
  endsAt: string | null,
  endPrecision: Precision,
  regionEnds: Partial<Record<Region, string>> | null,
): number | null {
  if (endsAt === null) return null;
  if (regionEnds) {
    const times = Object.values(regionEnds)
      .filter((v): v is string => typeof v === "string")
      .map(Date.parse);
    if (times.length > 0) return Math.max(...times);
  }
  const base = Date.parse(endsAt);
  return endPrecision === "day" ? base + 86_400_000 : base;
}

const CUTOFF_VOCAB_RE =
  /\b(?:no\s+longer\s+be\s+available\s+for\s+purchase|purchas(?:e|ing)\s+of\b[^.\n]{0,120}\b(?:closed|end|stop)|purchase\s+cut-?off|available\s+for\s+purchase\s+until|sales?\s+(?:end|close)|stop(?:ped|s)?\s+selling|top-?up\s+center\b[^.\n]{0,60}\bdeadline)\b/i;

function looksLikePatchCutoffSwap(
  proposedEndRaw: string | null | undefined,
  timingQuote: string | null | undefined,
  proposedEndsAt: string | null,
  existingTarget: GachaEvent,
): boolean {
  if (!proposedEndsAt || !existingTarget.endsAt) return false;
  const deltaMs = Date.parse(existingTarget.endsAt) - Date.parse(proposedEndsAt);
  if (deltaMs <= 0 || deltaMs > 2 * 3_600_000) return false;
  const contextText = `${proposedEndRaw ?? ""} ${timingQuote ?? ""}`;
  return (
    CUTOFF_VOCAB_RE.test(contextText) ||
    /\b(?:purchase|buy|unlock|sale|cut-?off)\b/i.test(contextText)
  );
}

/**
 * M4: Detect when a `create_candidate` end boundary sits inside a purchase-cutoff
 * sentence (e.g. Genshin 21974 02:59 purchase cutoff instead of 03:59 event end).
 */
function looksLikeCreateCutoffSwap(
  noticeText: string,
  endOccurrences: SourceOccurrence[],
): boolean {
  for (const occ of endOccurrences) {
    const lineStart = Math.max(0, noticeText.lastIndexOf("\n", occ.origStart));
    const nextNl = noticeText.indexOf("\n", occ.origEnd);
    const lineEnd = nextNl >= 0 ? nextNl : noticeText.length;
    const sentence = noticeText.slice(lineStart, lineEnd);
    if (CUTOFF_VOCAB_RE.test(sentence)) return true;
  }
  return false;
}

const MAX_DEADLINE_AFTER_END_MS = 31 * 86_400_000;

function validateAdditionalDeadlines(
  deadlines: Am2pAdditionalDeadline[] | undefined,
  ctx: Am2pValidationContext,
  noticeMap: NormalizedTextMap,
  pubYears: number[],
  window: { startIso: string | null; startMonth: number | null; endIso: string | null },
): {
  valid: Am2pNormalizedDeadline[];
  errors: Array<{ disposition: "rejected" | "unresolved"; code: Am2pRejectionCode; detail: string }>;
  warnings: string[];
} {
  const valid: Am2pNormalizedDeadline[] = [];
  const errors: Array<{ disposition: "rejected" | "unresolved"; code: Am2pRejectionCode; detail: string }> = [];
  const warnings: string[] = [];

  for (const dl of deadlines ?? []) {
    const dlOccs = findAllOccurrences(dl.quote, ctx.noticeText, noticeMap);
    if (dlOccs.length === 0) {
      errors.push({
        disposition: "rejected",
        code: "quote_not_verbatim",
        detail: `additionalDeadline quote "${dl.quote}" is not verbatim in noticeText`,
      });
      continue;
    }
    const res = resolveBoundary({
      role: "deadline",
      boundary: {
        raw: dl.raw,
        precision: dl.precision,
        timeBasis: dl.timeBasis,
        offset: dl.offset,
      },
      game: ctx.game,
      noticeText: ctx.noticeText,
      timingQuote: dl.quote,
      timingScope: { occurrences: dlOccs },
      pubYears,
      updateAnchors: ctx.updateAnchors,
    });
    if (!res.ok) {
      errors.push({
        disposition: res.disposition,
        code: res.code,
        detail: res.detail,
      });
      continue;
    }

    // H2: Apply implicit_year_rollover & window checks to every yearless/dated deadline
    if (
      window.startMonth !== null &&
      res.value.month !== null &&
      res.value.month < window.startMonth &&
      res.value.explicitYear === null
    ) {
      errors.push({
        disposition: "rejected",
        code: "implicit_year_rollover",
        detail: `additionalDeadline "${dl.raw}" month (${res.value.month}) precedes event start month (${window.startMonth}) without an explicit 4-digit year`,
      });
      continue;
    }
    if (res.value.iso && window.startIso) {
      const dlMs = Date.parse(res.value.iso);
      const startMs = Date.parse(window.startIso);
      if (dlMs < startMs) {
        errors.push({
          disposition: "rejected",
          code: "deadline_outside_window",
          detail: `additionalDeadline (${res.value.iso}) falls before event start (${window.startIso})`,
        });
        continue;
      }
    }
    if (res.value.iso && window.endIso) {
      const dlMs = Date.parse(res.value.iso);
      const endMs = Date.parse(window.endIso);
      if (dlMs - endMs > MAX_DEADLINE_AFTER_END_MS) {
        errors.push({
          disposition: "rejected",
          code: "deadline_outside_window",
          detail: `additionalDeadline (${res.value.iso}) is more than 31 days after event end (${window.endIso})`,
        });
        continue;
      }
    }

    warnings.push(...res.value.warnings);
    valid.push({
      purpose: dl.purpose,
      raw: dl.raw,
      precision: res.value.precision,
      endsAt: res.value.iso,
      regionScoped: res.value.regionScoped,
      regionEnds: res.value.regionEnds,
      quote: dl.quote,
    });
  }

  return { valid, errors, warnings };
}

function isEndPatchField(field: string): boolean {
  return (
    field === "endsAt" ||
    field === "endPrecision" ||
    field === "regionScoped" ||
    field === "regionEnds" ||
    field.startsWith("regionEnds.") ||
    field.startsWith("end.")
  );
}

function isStartPatchField(field: string): boolean {
  return (
    field === "startsAt" ||
    field === "startPrecision" ||
    field.startsWith("start.")
  );
}

function collectOtherKnownTitles(
  ownTitles: Array<string | null | undefined>,
  allCandidateTitles: readonly string[],
): string[] {
  const ownList = ownTitles.filter((t): t is string => Boolean(t && t.trim()));
  const others = new Set<string>();
  for (const raw of allCandidateTitles) {
    const trimmed = raw.trim();
    if (trimmed.length < 6) continue;
    if (ownList.some((own) => titlesCompatible(own, trimmed))) continue;
    const norm = normalizeForVerbatim(trimmed);
    if (norm.length >= 6) others.add(norm);
  }
  return [...others];
}

function validateSingleFinding(
  finding: Am2pFinding,
  findingIndex: number,
  ctx: Am2pValidationContext,
  noticeMap: NormalizedTextMap,
  pubYears: number[],
  seenDrafts: GachaEvent[],
  seenPatchKeys: Set<string>,
  allKnownTitles: readonly string[],
): Am2pValidatedFinding {
  const out: Am2pValidatedFinding = {
    findingIndex,
    kind: finding.kind,
    requestedAction: finding.action,
    disposition: "rejected",
    validationMode: "none",
    codes: [],
    warnings: [],
    detail: null,
    targetEventId: finding.targetEventId,
    matchedWinnerId: null,
    derivedEventId: null,
    draftEvent: null,
    normalizedPatch: null,
    additionalDeadlines: [],
    rawFinding: finding,
  };

  if (!TRACKED_GAME_SET.has(ctx.game)) {
    out.codes.push("unsupported_game");
    out.detail = `Game '${ctx.game}' is outside TRACKED_GAMES`;
    return out;
  }

  // 1. Verbatim quote checks
  const q = finding.evidence.quotes;
  if (q.title && !isVerbatimInNotice(q.title, ctx.noticeText)) {
    out.codes.push("quote_not_verbatim");
    out.detail = "evidence.quotes.title is not verbatim in noticeText";
    return out;
  }
  if (q.timing && !isVerbatimInNotice(q.timing, ctx.noticeText)) {
    out.codes.push("quote_not_verbatim");
    out.detail = "evidence.quotes.timing is not verbatim in noticeText";
    return out;
  }
  if (q.extra && !isVerbatimInNotice(q.extra, ctx.noticeText)) {
    out.codes.push("quote_not_verbatim");
    out.detail = "evidence.quotes.extra is not verbatim in noticeText";
    return out;
  }

  // 2. Flag-only pass-through (still requires at least one verbatim quote)
  if (finding.action === "flag_only") {
    if (!q.title && !q.timing && !q.extra) {
      out.codes.push("quote_not_verbatim");
      out.detail = "flag_only finding requires at least one verbatim quote";
      return out;
    }
    out.disposition = "flag_only";
    out.validationMode = "flag_only";
    return out;
  }

  // 3. Patch existing event (H4)
  if (finding.action === "patch_existing") {
    if (!finding.targetEventId) {
      out.codes.push("missing_target_event");
      out.detail = "patch_existing requires a non-null targetEventId";
      return out;
    }
    const target = ctx.mergedWinners.find(
      (w) => w.id === finding.targetEventId && w.game === ctx.game,
    );
    if (!target) {
      out.codes.push("missing_target_event");
      out.detail = `targetEventId '${finding.targetEventId}' was not found in mergedWinners`;
      return out;
    }
    out.matchedWinnerId = target.id;

    if (!finding.event || finding.patchFields.length === 0) {
      out.codes.push("patch_field_mismatch");
      out.detail = "patch_existing requires non-null event payload and non-empty patchFields";
      return out;
    }

    // Check whitelist, forbidden fields, and sensitive fields
    let hasSensitiveField = false;
    for (const f of finding.patchFields) {
      if (FORBIDDEN_PATCH_FIELDS.has(f)) {
        out.codes.push("forbidden_patch_field");
        out.detail = `patchFields cannot modify immutable identity field '${f}'`;
        return out;
      }
      if (SENSITIVE_PATCH_FIELDS.has(f)) {
        hasSensitiveField = true;
        continue;
      }
      if (!ALLOWED_PATCH_FIELDS.has(f)) {
        out.codes.push("forbidden_patch_field");
        out.detail = `patchFields contains unsupported field '${f}'`;
        return out;
      }
    }

    // Reject leak provenance or oversized summary regardless of patchFields
    if (finding.event.provenanceStatus === "leak") {
      out.codes.push("forbidden_patch_field");
      out.detail = "patch_existing cannot set provenanceStatus='leak'";
      return out;
    }
    if (
      typeof finding.event.summary === "string" &&
      finding.event.summary.length > 500
    ) {
      out.codes.push("schema_validation_failed");
      out.detail = `patch_existing summary exceeds 500 characters (${finding.event.summary.length})`;
      return out;
    }

    const listsEnd = finding.patchFields.some(isEndPatchField);
    const listsStart = finding.patchFields.some(isStartPatchField);
    const listsDeadlines = finding.patchFields.includes("additionalDeadlines");
    const listsSummary = finding.patchFields.includes("summary");
    const listsTitle = finding.patchFields.includes("title");
    const listsType = finding.patchFields.includes("type");
    const listsProv = finding.patchFields.includes("provenanceStatus");
    const listsSubj = finding.patchFields.includes("recognitionSubjects");

    // Require verbatim quotes on patches
    if (!q.title || !titlesCompatible(q.title, target.title)) {
      out.codes.push("title_quote_mismatch");
      out.detail =
        "patch_existing requires a verbatim evidence.quotes.title compatible with targetEventId's title";
      return out;
    }
    if ((listsEnd || listsStart || listsDeadlines) && !q.timing) {
      out.codes.push("quote_not_verbatim");
      out.detail =
        "patch_existing touching boundaries or deadlines requires verbatim evidence.quotes.timing";
      return out;
    }

    const knownOtherTitles = collectOtherKnownTitles(
      [target.title, q.title, finding.event.title],
      allKnownTitles,
    );
    const timingScopeRes = locateTimingScope(
      ctx.noticeText,
      noticeMap,
      q.title,
      q.timing,
      knownOtherTitles,
    );
    if (!timingScopeRes.ok) {
      out.codes.push(timingScopeRes.code);
      out.detail = timingScopeRes.detail;
      return out;
    }

    // Verify listed fields have values
    if (listsEnd && !finding.event.end) {
      out.codes.push("patch_field_mismatch");
      out.detail = "patchFields lists end boundary fields but event.end is missing";
      return out;
    }
    if (listsStart && !finding.event.start) {
      out.codes.push("patch_field_mismatch");
      out.detail = "patchFields lists start boundary fields but event.start is missing";
      return out;
    }
    if (listsDeadlines && (finding.event.additionalDeadlines?.length ?? 0) === 0) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "patchFields lists 'additionalDeadlines' but event.additionalDeadlines is empty";
      return out;
    }
    if (
      listsSummary &&
      (typeof finding.event.summary !== "string" || !finding.event.summary.trim())
    ) {
      out.codes.push("patch_field_mismatch");
      out.detail = "patchFields lists 'summary' but event.summary is empty";
      return out;
    }
    if (listsTitle && !finding.event.title) {
      out.codes.push("patch_field_mismatch");
      out.detail = "patchFields lists 'title' but event.title is missing";
      return out;
    }
    if (listsType && !finding.event.type) {
      out.codes.push("patch_field_mismatch");
      out.detail = "patchFields lists 'type' but event.type is missing";
      return out;
    }
    if (listsProv && !finding.event.provenanceStatus) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "patchFields lists 'provenanceStatus' but event.provenanceStatus is missing";
      return out;
    }
    if (listsSubj && (finding.event.recognitionSubjects?.length ?? 0) === 0) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "patchFields lists 'recognitionSubjects' but event.recognitionSubjects is empty";
      return out;
    }

    // Verify supplied mutations are listed in patchFields (no smuggled unlisted edits)
    if (
      !listsDeadlines &&
      (finding.event.additionalDeadlines?.length ?? 0) > 0
    ) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "event.additionalDeadlines was supplied without listing 'additionalDeadlines' in patchFields";
      return out;
    }
    if (
      !listsSummary &&
      typeof finding.event.summary === "string" &&
      finding.event.summary.trim() !== (target.summary ?? "").trim()
    ) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "event.summary differs from target without listing 'summary' in patchFields";
      return out;
    }
    if (
      !listsTitle &&
      typeof finding.event.title === "string" &&
      finding.event.title.trim() !== target.title.trim()
    ) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "event.title differs from target without listing 'title' in patchFields";
      return out;
    }
    if (
      !listsProv &&
      finding.event.provenanceStatus &&
      target.provenanceStatus &&
      finding.event.provenanceStatus !== target.provenanceStatus
    ) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "event.provenanceStatus differs from target without listing 'provenanceStatus' in patchFields";
      return out;
    }
    // R3: Reject unlisted type / recognitionSubjects mutations as well
    if (!listsType && finding.event.type && finding.event.type !== target.type) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "event.type differs from target without listing 'type' in patchFields";
      return out;
    }
    if (
      !listsSubj &&
      (finding.event.recognitionSubjects?.length ?? 0) > 0 &&
      JSON.stringify(finding.event.recognitionSubjects) !==
        JSON.stringify(target.recognitionSubjects ?? [])
    ) {
      out.codes.push("patch_field_mismatch");
      out.detail =
        "event.recognitionSubjects differs from target without listing 'recognitionSubjects' in patchFields";
      return out;
    }

    // Validate supplied boundaries
    let resolvedStart: ResolvedBoundary | null = null;
    let resolvedEnd: ResolvedBoundary | null = null;

    if (finding.event.start) {
      const sr = resolveBoundary({
        role: "start",
        boundary: finding.event.start,
        game: ctx.game,
        noticeText: ctx.noticeText,
        timingQuote: q.timing,
        timingScope: timingScopeRes.scope,
        pubYears,
        updateAnchors: ctx.updateAnchors,
      });
      if (listsStart) {
        if (!sr.ok) {
          out.disposition = sr.disposition;
          out.codes.push(sr.code);
          out.detail = sr.detail;
          return out;
        }
        resolvedStart = sr.value;
        out.warnings.push(...sr.value.warnings);
      } else if (sr.ok && sr.value.iso && sr.value.iso !== target.startsAt) {
        // R3: Unlisted start mutation that differs from target is rejected
        out.codes.push("patch_field_mismatch");
        out.detail =
          "event.start differs from target without listing a start field in patchFields";
        return out;
      }
    }

    if (finding.event.end && (listsEnd || listsDeadlines)) {
      const er = resolveBoundary({
        role: "end",
        boundary: finding.event.end,
        game: ctx.game,
        noticeText: ctx.noticeText,
        timingQuote: q.timing,
        timingScope: timingScopeRes.scope,
        pubYears,
        updateAnchors: ctx.updateAnchors,
      });
      if (!er.ok) {
        out.disposition = er.disposition;
        out.codes.push(er.code);
        out.detail = er.detail;
        return out;
      }
      resolvedEnd = er.value;
      out.warnings.push(...er.value.warnings);
      // If end was supplied without listing end fields, ensure it doesn't silently alter target end
      if (
        !listsEnd &&
        (resolvedEnd.iso !== target.endsAt ||
          resolvedEnd.regionScoped !== target.regionScoped)
      ) {
        out.codes.push("patch_field_mismatch");
        out.detail =
          "event.end differs from target without listing an end field in patchFields";
        return out;
      }
    }

    const effectiveStart = resolvedStart?.iso ?? target.startsAt;
    const effectiveEnd =
      listsEnd && resolvedEnd !== null ? resolvedEnd.iso : target.endsAt;

    if (
      resolvedStart?.month &&
      resolvedEnd?.month &&
      resolvedStart.month > resolvedEnd.month &&
      resolvedEnd.explicitYear === null
    ) {
      out.codes.push("implicit_year_rollover");
      out.detail =
        "Patch end month precedes start month without an explicit 4-digit year on end.raw";
      return out;
    }

    if (effectiveEnd !== null && effectiveEnd <= effectiveStart) {
      out.codes.push("reversed_boundary");
      out.detail = `Proposed end (${effectiveEnd}) is not after start (${effectiveStart})`;
      return out;
    }

    // Validate additionalDeadlines against the event's start/end window (H2)
    const startMonth = new Date(effectiveStart).getUTCMonth() + 1;
    const dlCheck = validateAdditionalDeadlines(
      finding.event.additionalDeadlines,
      ctx,
      noticeMap,
      pubYears,
      { startIso: effectiveStart, startMonth, endIso: effectiveEnd },
    );
    out.additionalDeadlines = dlCheck.valid;
    out.warnings.push(...dlCheck.warnings);
    if (dlCheck.errors.length > 0) {
      out.disposition = dlCheck.errors.some((e) => e.disposition === "unresolved")
        ? "unresolved"
        : "rejected";
      out.codes.push(...dlCheck.errors.map((e) => e.code));
      out.detail = dlCheck.errors.map((e) => e.detail).join("; ");
      return out;
    }

    // Guard against replacing a reviewed winner silently
    if (isReviewedWinner(target)) {
      out.disposition = "flag_only";
      out.validationMode = "flag_only";
      out.codes.push("targets_reviewed_winner");
      out.detail = `Target '${target.id}' is an authoritative reviewed record (${target.sourceId}); downgraded to flag_only`;
      return out;
    }

    // Sensitive patch fields (title, startsAt, provenanceStatus, ...) -> flag_only
    if (hasSensitiveField) {
      out.disposition = "flag_only";
      out.validationMode = "flag_only";
      out.codes.push("sensitive_patch_field");
      out.detail = `patchFields includes sensitive field(s) requiring manual review: ${finding.patchFields.filter((f) => SENSITIVE_PATCH_FIELDS.has(f)).join(", ")}`;
      return out;
    }

    // Guard against swapping a purchase cutoff (02:59) for the event end (03:59)
    if (
      listsEnd &&
      resolvedEnd &&
      looksLikePatchCutoffSwap(
        finding.event.end?.raw,
        q.timing,
        resolvedEnd.iso,
        target,
      )
    ) {
      out.disposition = "flag_only";
      out.validationMode = "flag_only";
      out.codes.push("possible_cutoff_vs_end_swap");
      out.detail = `Proposed end (${resolvedEnd.iso}) looks like a purchase cutoff earlier than existing end (${target.endsAt}); downgraded to flag_only`;
      return out;
    }

    // Post-extraction expiry check on the resulting event window
    if (ctx.nowUtc) {
      const endPrec =
        listsEnd && resolvedEnd ? resolvedEnd.precision : target.endPrecision;
      const regEnds =
        listsEnd && resolvedEnd ? resolvedEnd.regionEnds : target.regionEnds;
      const endMs = latestEndMs(effectiveEnd, endPrec, regEnds);
      if (endMs !== null && endMs <= Date.parse(ctx.nowUtc)) {
        out.codes.push("expired_all_regions");
        out.detail = `Resulting event window is already expired in all regions at ${ctx.nowUtc}`;
        return out;
      }
    }

    // Re-parse patched target's fields through canonical `GachaEvent` schema (H4)
    const patchedCandidate = {
      ...target,
      ...(listsEnd && resolvedEnd
        ? {
            endsAt: resolvedEnd.iso,
            endPrecision: resolvedEnd.precision,
            regionScoped: resolvedEnd.regionScoped,
            regionEnds: resolvedEnd.regionEnds,
          }
        : {}),
      ...(listsSummary ? { summary: finding.event.summary ?? null } : {}),
    };
    const schemaCheck = GachaEvent.safeParse(patchedCandidate);
    if (!schemaCheck.success) {
      out.codes.push("schema_validation_failed");
      out.detail =
        schemaCheck.error.issues[0]?.message ??
        "Patched event failed GachaEvent schema validation";
      return out;
    }

    // In-run patch deduplication (M5)
    const patchKey = JSON.stringify([
      target.id,
      [...finding.patchFields].sort(),
      listsEnd ? resolvedEnd?.iso : null,
      dlCheck.valid.map((d) => d.endsAt).sort(),
    ]);
    if (seenPatchKeys.has(patchKey)) {
      out.codes.push("duplicate_in_run");
      out.detail = `Duplicate patch proposal for '${target.id}' in the same run`;
      return out;
    }
    seenPatchKeys.add(patchKey);

    out.disposition = "needs_agent_verification";
    out.validationMode = "patch_checked";
    out.normalizedPatch = {
      targetEventId: target.id,
      patchFields: finding.patchFields,
      ...(listsEnd && resolvedEnd !== null
        ? {
            endsAt: resolvedEnd.iso,
            endPrecision: resolvedEnd.precision,
            regionScoped: resolvedEnd.regionScoped,
            regionEnds: resolvedEnd.regionEnds,
          }
        : {}),
      ...(listsSummary ? { summary: finding.event.summary ?? null } : {}),
      additionalDeadlines: dlCheck.valid,
    };
    return out;
  }

  // 4. Create new candidate
  const ev = finding.event;
  if (!ev || !ev.title || !ev.type || !ev.start) {
    out.codes.push("contract_mismatch");
    out.detail = "create_candidate requires event.title, event.type, and event.start";
    return out;
  }
  if (!q.title || !q.timing) {
    out.codes.push("quote_not_verbatim");
    out.detail =
      "create_candidate requires verbatim evidence.quotes.title and evidence.quotes.timing";
    return out;
  }

  // M3: Title must resemble title quote, and timing quote must follow title quote in same block
  if (!titlesCompatible(ev.title, q.title)) {
    out.codes.push("title_quote_mismatch");
    out.detail = `event.title "${ev.title}" does not match evidence.quotes.title "${q.title}"`;
    return out;
  }
  const knownOtherTitles = collectOtherKnownTitles(
    [ev.title, q.title],
    allKnownTitles,
  );
  const timingScopeRes = locateTimingScope(
    ctx.noticeText,
    noticeMap,
    q.title,
    q.timing,
    knownOtherTitles,
  );
  if (!timingScopeRes.ok) {
    out.codes.push(timingScopeRes.code);
    out.detail = timingScopeRes.detail;
    return out;
  }

  const startRes = resolveBoundary({
    role: "start",
    boundary: ev.start,
    game: ctx.game,
    noticeText: ctx.noticeText,
    timingQuote: q.timing,
    timingScope: timingScopeRes.scope,
    pubYears,
    updateAnchors: ctx.updateAnchors,
  });
  if (!startRes.ok) {
    out.disposition = startRes.disposition;
    out.codes.push(startRes.code);
    out.detail = startRes.detail;
    return out;
  }
  if (startRes.value.iso === null) {
    out.disposition = "unresolved";
    out.codes.push("non_date_expression");
    out.detail = "create_candidate start resolved to unknown timestamp";
    return out;
  }
  out.warnings.push(...startRes.value.warnings);

  let endVal: ResolvedBoundary = {
    iso: null,
    precision: "unknown",
    regionScoped: false,
    regionEnds: null,
    explicitYear: null,
    resolvedYear: null,
    month: null,
    warnings: [],
    rawOccurrences: [],
  };
  if (ev.end) {
    const endRes = resolveBoundary({
      role: "end",
      boundary: ev.end,
      game: ctx.game,
      noticeText: ctx.noticeText,
      timingQuote: q.timing,
      timingScope: timingScopeRes.scope,
      pubYears,
      updateAnchors: ctx.updateAnchors,
    });
    if (!endRes.ok) {
      out.disposition = endRes.disposition;
      out.codes.push(endRes.code);
      out.detail = endRes.detail;
      return out;
    }
    endVal = endRes.value;
    out.warnings.push(...endRes.value.warnings);
  }

  // Dec -> Jan rollover without explicit year on end.raw is forbidden
  if (
    startRes.value.month !== null &&
    endVal.month !== null &&
    startRes.value.month > endVal.month &&
    endVal.explicitYear === null
  ) {
    out.codes.push("implicit_year_rollover");
    out.detail =
      "End month precedes start month without an explicit 4-digit year on end.raw";
    return out;
  }

  // Reversed boundary check
  if (endVal.iso !== null && endVal.iso <= startRes.value.iso) {
    out.codes.push("reversed_boundary");
    out.detail = `endsAt (${endVal.iso}) is not after startsAt (${startRes.value.iso})`;
    return out;
  }

  // H2: Validate additionalDeadlines against the resolved event window
  const dlCheck = validateAdditionalDeadlines(
    ev.additionalDeadlines,
    ctx,
    noticeMap,
    pubYears,
    {
      startIso: startRes.value.iso,
      startMonth: startRes.value.month,
      endIso: endVal.iso,
    },
  );
  out.additionalDeadlines = dlCheck.valid;
  out.warnings.push(...dlCheck.warnings);
  if (dlCheck.errors.length > 0) {
    out.disposition = dlCheck.errors.some((e) => e.disposition === "unresolved")
      ? "unresolved"
      : "rejected";
    out.codes.push(...dlCheck.errors.map((e) => e.code));
    out.detail = dlCheck.errors.map((e) => e.detail).join("; ");
    return out;
  }

  // Post-extraction expiry filter (by latest regional end)
  if (ctx.nowUtc) {
    const endMs = latestEndMs(endVal.iso, endVal.precision, endVal.regionEnds);
    if (endMs !== null && endMs <= Date.parse(ctx.nowUtc)) {
      out.codes.push("expired_all_regions");
      out.detail = `Candidate expired in all regions before ${ctx.nowUtc}`;
      return out;
    }
  }

  // M4: Purchase-cutoff guard on creates (e.g. Genshin 21974 02:59 purchase cutoff)
  if (
    endVal.rawOccurrences.length > 0 &&
    looksLikeCreateCutoffSwap(ctx.noticeText, endVal.rawOccurrences)
  ) {
    out.disposition = "flag_only";
    out.validationMode = "flag_only";
    out.codes.push("possible_cutoff_vs_end_swap");
    out.detail =
      "Candidate end boundary sits inside a purchase-cutoff sentence; downgraded to flag_only";
    return out;
  }

  const derivedId = eventId(ctx.game, ev.title, startRes.value.iso);
  out.derivedEventId = derivedId;

  // R4 / M5: Deduplicate within the same response / run using both exact ID and title similarity
  const priorDrafts = [...seenDrafts, ...(ctx.seenRunDrafts ?? [])];
  const inRunDuplicate = findMatchingWinner(
    ctx.game,
    ev.title,
    startRes.value.iso,
    derivedId,
    priorDrafts,
  );
  if (inRunDuplicate) {
    out.matchedWinnerId = inRunDuplicate.id;
    out.codes.push("duplicate_in_run");
    out.detail = `Candidate duplicates draft '${inRunDuplicate.id}' already emitted in this run`;
    return out;
  }

  // Duplicate / existing winner / reviewed protection
  const duplicate = findMatchingWinner(
    ctx.game,
    ev.title,
    startRes.value.iso,
    derivedId,
    ctx.mergedWinners,
  );
  if (duplicate) {
    out.matchedWinnerId = duplicate.id;
    out.codes.push("duplicate_existing_winner");
    out.detail = isReviewedWinner(duplicate)
      ? `Candidate duplicates authoritative reviewed winner '${duplicate.id}'`
      : `Candidate duplicates existing merged winner '${duplicate.id}'`;
    return out;
  }

  // Materialize draft through the canonical ReviewedBatch / GachaEvent Zod schema
  const provenanceStatus: ProvenanceStatus = ev.provenanceStatus ?? "official";
  const recognitionSubjects = (ev.recognitionSubjects ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const draftBatch = {
    schemaVersion: 1 as const,
    game: ctx.game,
    reviewedAt: ctx.nowUtc ?? "2026-12-13T00:00:00.000Z",
    reviewedBy: "am2p-shadow-draft-unverified",
    statesNoEvents: false,
    events: [
      {
        id: derivedId,
        title: ev.title.trim(),
        ...(recognitionSubjects.length > 0 ? { recognitionSubjects } : {}),
        type: ev.type,
        summary: ev.summary ?? null,
        startsAt: startRes.value.iso,
        startPrecision: startRes.value.precision,
        endsAt: endVal.iso,
        endPrecision: endVal.precision,
        regionScoped: endVal.regionScoped,
        regionEnds: endVal.regionEnds,
        sourceUrl: ctx.sourceUrl,
        provenanceStatus,
        confidence: 0.9,
      },
    ],
  };

  try {
    const materialized = materializeReviewedBatch(draftBatch, {
      includeLeaks: true,
    });
    const event = materialized.events[0];
    if (!event) {
      out.codes.push("schema_validation_failed");
      out.detail = "materializeReviewedBatch returned zero events";
      return out;
    }
    seenDrafts.push(event);
    ctx.seenRunDrafts?.push(event);
    out.disposition = "passed_deterministic_checks";
    out.validationMode = "reviewed_batch_materialized";
    out.draftEvent = event;
    return out;
  } catch (err) {
    out.codes.push("schema_validation_failed");
    out.detail = err instanceof Error ? err.message : String(err);
    return out;
  }
}

/**
 * Validate a parsed AM-2P envelope against deterministic safety rules.
 */
export function validateAm2pEnvelope(
  envelope: Am2pEnvelopeResult,
  ctx: Am2pValidationContext,
  packetId: string,
): Am2pPacketValidationResult {
  const pubYears = extractPublicationYears(ctx.noticeText, ctx.noticeTitle);

  if (!envelope.ok) {
    return {
      packetId,
      noticeId: ctx.noticeId,
      game: ctx.game,
      modelStatus: "unresolved",
      abstentionReason: null,
      envelopeUncertainties: [],
      envelopeError: { code: envelope.code, detail: envelope.detail },
      publicationYears: pubYears,
      findings: [],
      counts: {
        passedDeterministicChecks: 0,
        needsAgentVerification: 0,
        flagOnly: 0,
        rejected: 0,
        unresolved: 1,
      },
    };
  }

  const noticeMap = normalizeWithPositions(ctx.noticeText);
  const seenDrafts: GachaEvent[] = [];
  const seenPatchKeys = new Set<string>();

  // R1: Collect all known event titles for format-agnostic cross-event block boundary checks
  const allKnownTitles: string[] = [
    ...ctx.mergedWinners.filter((w) => w.game === ctx.game).map((w) => w.title),
    ...(ctx.parserCandidates ?? [])
      .filter((c) => c.game === ctx.game)
      .map((c) => c.title),
    ...envelope.response.findings
      .flatMap((f) => [f.event?.title, f.evidence.quotes.title])
      .filter((t): t is string => Boolean(t && t.trim())),
  ];

  const findings = envelope.response.findings.map((finding, index) =>
    validateSingleFinding(
      finding,
      index,
      ctx,
      noticeMap,
      pubYears,
      seenDrafts,
      seenPatchKeys,
      allKnownTitles,
    ),
  );

  const counts = {
    passedDeterministicChecks: findings.filter(
      (f) => f.disposition === "passed_deterministic_checks",
    ).length,
    needsAgentVerification: findings.filter(
      (f) => f.disposition === "needs_agent_verification",
    ).length,
    flagOnly: findings.filter((f) => f.disposition === "flag_only").length,
    rejected: findings.filter((f) => f.disposition === "rejected").length,
    unresolved: findings.filter((f) => f.disposition === "unresolved").length,
  };

  return {
    packetId: envelope.response.packetId,
    noticeId: ctx.noticeId,
    game: ctx.game,
    modelStatus: envelope.response.status,
    abstentionReason: envelope.response.abstentionReason ?? null,
    envelopeUncertainties: envelope.response.uncertainties,
    envelopeError: null,
    publicationYears: pubYears,
    findings,
    counts,
  };
}

export interface Am2pCallLedgerEntry {
  packetId: string;
  noticeId: string;
  promptHash: string;
  attempts: number;
  reservedPeakUsd: number;
  actualUsd: number;
  peakUsd: number;
  usageFallback: boolean;
  finishReason: string | null;
  completionTokens: number | null;
}

export interface Am2pShadowReport {
  schemaVersion: 2;
  contractVersion: string;
  domainContextVersion: string;
  validatorVersion: string;
  promptHash: string;
  model: string;
  mode: "dry-run" | "live";
  generatedAtUtc: string;
  runDir?: string | undefined;
  budget: {
    maxSpendUsd: number;
    maxCumulativeUsd: number;
    priorCumulativePeakUsd: number;
    cumulativePeakUsd: number;
    actualUsd: number;
    peakUsd: number;
    reservedPeakUsd: number;
    stoppedByBudget: boolean;
  };
  totals: {
    noticesScanned: number;
    excludedNoDateSpans: number;
    unchangedBaselineSkipped: number;
    noticesSelected: number;
    examinedCount: number;
    cacheHits: number;
    previouslyReportedCount: number;
    newAlertPackets: number;
    dryRunSkipped: number;
    budgetSkipped: number;
    apiCalls: number;
    passedDeterministicChecks: number;
    needsAgentVerification: number;
    flagOnly: number;
    rejected: number;
    unresolved: number;
  };
  excludedNotices: Array<{
    sourceId: string;
    game: GameId;
    noticeId: string;
    reason: "no_date_spans" | "unchanged_baseline";
  }>;
  ledger: Am2pCallLedgerEntry[];
  packets: Array<{
    packetId: string;
    sourceId: string;
    game: GameId;
    noticeId: string;
    sourceUrl: string;
    cacheFingerprint: string;
    cacheHit: boolean;
    previouslyReported: boolean;
    dryRunSkipped: boolean;
    budgetSkipped: boolean;
    validation: Am2pPacketValidationResult | null;
  }>;
}

/** Escape Markdown metacharacters in untrusted model/notice strings (L4). */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/([`*_[\]()#<>|])/g, "\\$1")
    .replace(/\r?\n/g, " ");
}

export function renderAm2pMarkdownReport(report: Am2pShadowReport): string {
  const lines: string[] = [
    `# AM-2P Shadow Validation Report (${report.mode})`,
    "",
    "> [!WARNING]",
    "> **Draft handoff only — NOT verified for publication.**",
    "> Items labelled `passed_deterministic_checks` or `needs_agent_verification` passed offline deterministic checks only and **must not** be copied into `data/reviewed/` without independent semantic verification against the official notice.",
    "",
    `- Generated: \`${report.generatedAtUtc}\``,
    `- Contract: \`${report.contractVersion}\` / Context: \`${report.domainContextVersion}\` / Validator: \`${report.validatorVersion}\` / Model: \`${report.model}\``,
    `- Prompt hash: \`${report.promptHash.slice(0, 16)}\``,
    `- Notices: ${report.totals.noticesScanned} scanned | ${report.totals.excludedNoDateSpans} excluded (no date spans) | ${report.totals.unchangedBaselineSkipped} unchanged (baseline) | ${report.totals.noticesSelected} selected | ${report.totals.examinedCount} examined (${report.totals.newAlertPackets} new-alert, ${report.totals.previouslyReportedCount} previously reported) | ${report.totals.dryRunSkipped} dry-run skipped | ${report.totals.budgetSkipped} budget-skipped | ${report.totals.apiCalls} API calls`,
    `- Outcomes: **${report.totals.passedDeterministicChecks} passed_deterministic_checks**, **${report.totals.needsAgentVerification} needs_agent_verification**, **${report.totals.flagOnly} flag_only**, **${report.totals.rejected} rejected**, **${report.totals.unresolved} unresolved**`,
    `- Budget: run cap $${report.budget.maxSpendUsd.toFixed(4)} | cumulative cap $${report.budget.maxCumulativeUsd.toFixed(4)} (prior $${report.budget.priorCumulativePeakUsd.toFixed(5)} -> total $${report.budget.cumulativePeakUsd.toFixed(5)}) | run actual $${report.budget.actualUsd.toFixed(5)} | run peak $${report.budget.peakUsd.toFixed(5)} | stoppedByBudget=${report.budget.stoppedByBudget}`,
    "",
  ];

  const skippedPackets = report.packets.filter(
    (p) => p.dryRunSkipped || p.budgetSkipped,
  );
  if (skippedPackets.length > 0 || report.excludedNotices.length > 0) {
    lines.push("## Skipped & Excluded Notices", "");
    const noDates = report.excludedNotices.filter(
      (e) => e.reason === "no_date_spans",
    );
    if (noDates.length > 0) {
      lines.push(
        `- Excluded (no date spans, ${noDates.length}): ${noDates
          .slice(0, 20)
          .map((e) => `\`${e.game}:${e.noticeId}\``)
          .join(", ")}${noDates.length > 20 ? " …" : ""}`,
      );
    }
    const unchangedBase = report.excludedNotices.filter(
      (e) => e.reason === "unchanged_baseline",
    );
    if (unchangedBase.length > 0) {
      lines.push(
        `- Excluded (unchanged since baseline, ${unchangedBase.length}): ${unchangedBase
          .slice(0, 20)
          .map((e) => `\`${e.game}:${e.noticeId}\``)
          .join(", ")}${unchangedBase.length > 20 ? " …" : ""}`,
      );
    }
    const budgetList = report.packets.filter((p) => p.budgetSkipped);
    if (budgetList.length > 0) {
      lines.push(
        `- Budget-skipped (${budgetList.length}): ${budgetList
          .slice(0, 20)
          .map((p) => `\`${p.game}:${p.noticeId}\``)
          .join(", ")}${budgetList.length > 20 ? " …" : ""}`,
      );
    }
    const dryList = report.packets.filter((p) => p.dryRunSkipped);
    if (dryList.length > 0) {
      lines.push(
        `- Dry-run skipped (${dryList.length}): ${dryList
          .slice(0, 20)
          .map((p) => `\`${p.game}:${p.noticeId}\``)
          .join(", ")}${dryList.length > 20 ? " …" : ""}`,
      );
    }
    lines.push("");
  }

  if (report.totals.examinedCount === 0) {
    lines.push(
      `No notices were examined in this \`${report.mode}\` run (selected=${report.totals.noticesSelected}, unchangedBaseline=${report.totals.unchangedBaselineSkipped}, dryRunSkipped=${report.totals.dryRunSkipped}, budgetSkipped=${report.totals.budgetSkipped}).`,
    );
    return lines.join("\n") + "\n";
  }

  const interesting = report.packets.filter(
    (p) =>
      p.validation &&
      (p.validation.envelopeError !== null ||
        p.validation.modelStatus === "abstain" ||
        p.validation.findings.length > 0),
  );

  if (interesting.length === 0) {
    lines.push(
      `Examined ${report.totals.examinedCount} notice(s): all returned \`ok\` with zero findings or unresolved errors.`,
    );
    return lines.join("\n") + "\n";
  }

  lines.push("## Findings & Dispositions (Requires Agent Verification)", "");
  for (const pkt of interesting) {
    const v = pkt.validation!;
    const repeatBadge = pkt.previouslyReported ? " — previously reported" : "";
    lines.push(
      `### \`${escapeMarkdown(pkt.packetId)}\` — \`${pkt.game}\` notice \`${escapeMarkdown(pkt.noticeId)}\` (${pkt.cacheHit ? "cache hit" : "live"}${repeatBadge})`,
    );
    lines.push(`- Source: ${pkt.sourceUrl}`);
    if (v.envelopeError) {
      lines.push(
        `- **UNRESOLVED** (\`${v.envelopeError.code}\`): ${escapeMarkdown(v.envelopeError.detail)}`,
      );
      lines.push("");
      continue;
    }
    if (v.modelStatus === "abstain") {
      lines.push(
        `- **ABSTAIN**: ${escapeMarkdown(v.abstentionReason ?? "(no reason)")}`,
      );
      lines.push("");
      continue;
    }
    for (const f of v.findings) {
      const rawTitle =
        f.draftEvent?.title ??
        f.rawFinding.event?.title ??
        f.targetEventId ??
        "(untitled)";
      const title = escapeMarkdown(rawTitle);
      const codeStr = f.codes.length ? ` [${f.codes.join(", ")}]` : "";
      const warnStr = f.warnings.length
        ? ` (warnings: ${f.warnings.map(escapeMarkdown).join(", ")})`
        : "";
      lines.push(
        `- **${f.disposition.toUpperCase()}** (\`${f.validationMode}\`)${codeStr}: **${title}** (${f.kind}/${f.requestedAction})${warnStr}`,
      );
      if (f.draftEvent) {
        lines.push(
          `  - Draft ID (unverified): \`${escapeMarkdown(f.draftEvent.id)}\` | ${f.draftEvent.startsAt} (${f.draftEvent.startPrecision}) -> ${f.draftEvent.endsAt ?? "null"} (${f.draftEvent.endPrecision}) | regionScoped=${f.draftEvent.regionScoped}`,
        );
      }
      if (f.normalizedPatch) {
        lines.push(
          `  - Patch target: \`${escapeMarkdown(f.normalizedPatch.targetEventId)}\` | fields: \`${f.normalizedPatch.patchFields.join(", ")}\``,
        );
      }
      if (f.detail) {
        lines.push(`  - Detail: ${escapeMarkdown(f.detail)}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n") + "\n";
}
