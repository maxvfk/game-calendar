/**
 * AM-2P: Deterministic safety validation boundary for DeepSeek Flash candidates.
 *
 * Pure and offline-testable. Never mutates production feed or reviewed files.
 * Every raw model output enters here and exits either as:
 * - `accepted` (materialized via `materializeReviewedBatch` for `create_candidate`,
 *   or labeled `patch_checked` for verified non-reviewed `patch_existing`),
 * - `flag_only` (downgraded for human inspection, e.g. targeting a `reviewed` row
 *   or suspicious purchase-cutoff swap),
 * - `rejected` (explicit typed safety/schema failure code), or
 * - `unresolved` (incomplete/invalid response, non-date expression, missing update anchor).
 */
import { GAMES } from "../shared/games.ts";
import { TRACKED_GAME_SET } from "../shared/project.ts";
import {
  eventId,
  type GachaEvent,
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

export type Am2pRejectionCode =
  | "incomplete_response"
  | "invalid_json"
  | "contract_mismatch"
  | "quote_not_verbatim"
  | "raw_not_verbatim"
  | "missing_year"
  | "ambiguous_publication_year"
  | "implicit_year_rollover"
  | "invalid_calendar_date"
  | "non_date_expression"
  | "unsupported_timezone_claim"
  | "unsupported_precision_upgrade"
  | "missing_update_anchor"
  | "reversed_boundary"
  | "expired_all_regions"
  | "duplicate_existing_winner"
  | "targets_reviewed_winner"
  | "possible_cutoff_vs_end_swap"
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
  startsAt: string;
  precision: Precision;
}

export interface Am2pValidationContext {
  game: GameId;
  sourceId: string;
  noticeId: string;
  sourceUrl: string;
  noticeText: string;
  mergedWinners: GachaEvent[];
  /**
   * Evaluation-side clock used ONLY for post-extraction expiry filtering and
   * `ReviewedBatch.reviewedAt` schema checks. NEVER passed to the model.
   */
  nowUtc?: string | undefined;
  /**
   * Optional verified version update anchors, keyed by version string (e.g. "7.2", "3.4")
   * or `"default"` for the notice's own update anchor.
   */
  updateAnchors?: Record<string, Am2pUpdateAnchor> | undefined;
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
  | "accepted"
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
  materializedEvent: GachaEvent | null;
  normalizedPatch: {
    targetEventId: string;
    patchFields: string[];
    startsAt?: string | undefined;
    startPrecision?: Precision | undefined;
    endsAt?: string | null | undefined;
    endPrecision?: Precision | undefined;
    regionScoped?: boolean | undefined;
    regionEnds?: Record<Region, string> | null | undefined;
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
  envelopeError: {
    code: "incomplete_response" | "invalid_json" | "contract_mismatch";
    detail: string;
  } | null;
  publicationYears: number[];
  findings: Am2pValidatedFinding[];
  counts: {
    accepted: number;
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

/**
 * Normalize markup/whitespace/quotes/dashes without altering digits, dates, or words.
 */
export function normalizeForVerbatim(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(
      /\[\/?(?:p|b|i|u|h[1-6]|url|img|list|\*|quote|code|spoiler|strike|table|tr|td|th|hr)(?:=[^\]]*)?(?:\s+[^\]]*)?\]/gi,
      " ",
    )
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\\([[\]()*_`])/g, "$1")
    .replace(/\*\*|__/g, "")
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−~]/g, "-")
    .replace(/×/g, "x")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function isVerbatimInNotice(needle: string, haystack: string): boolean {
  const trimmed = needle.trim();
  if (!trimmed) return false;
  if (haystack.includes(trimmed)) return true;
  const normNeedle = normalizeForVerbatim(trimmed);
  if (!normNeedle) return false;
  return normalizeForVerbatim(haystack).includes(normNeedle);
}

/**
 * Extract unique 4-digit years (`20xx`) from visible prose in a notice.
 * Strips URLs and HTML/BBCode tags first so CDN image paths (e.g. `/2026/10/18/`)
 * cannot supply a synthetic publication year to a yearless notice.
 */
export function extractPublicationYears(noticeText: string): number[] {
  const stripped = noticeText
    .replace(/https?:\/\/[^\s)"'\]]+/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[\/?[a-z*][^\]]*\]/gi, " ");
  const matches = stripped.match(/\b20\d{2}\b/g) ?? [];
  return [...new Set(matches.map(Number))].sort((a, b) => a - b);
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

function parseTimeTail(
  tail: string,
): { hour: number; minute: number; second: number } | "invalid" | null {
  const m = tail.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(AM|PM))?\b/i);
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
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return "invalid";
  }
  return { hour, minute, second };
}

function parseRawDateParts(raw: string): ParsedDateParts | "invalid_date" | null {
  const s = raw.trim();

  // Pattern 1: YYYY/MM/DD or YYYY-MM-DD (optionally with HH:MM[:SS])
  const iso = s.match(/\b(20\d{2})[/-](\d{1,2})[/-](\d{1,2})\b(.*)$/);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (!isValidCalendarDate(year, month, day)) return "invalid_date";
    const time = parseTimeTail(iso[4] ?? "");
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

  // Pattern 2: MonthName DD[, YYYY] (e.g. "Nov 11, 2026, 05:59 (UTC+8)", "Dec 23, 05:59 (server time)", "Nov 11 (after update)")
  const monthFirst = s.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:(?:,?\s+|\s+)(20\d{2})\b)?(.*)$/i,
  );
  if (monthFirst) {
    const month = MONTH_MAP[monthFirst[1]!.toLowerCase()];
    const day = Number(monthFirst[2]);
    const year = monthFirst[3] ? Number(monthFirst[3]) : null;
    if (!month) return null;
    if (!isValidCalendarDate(year ?? 2024, month, day)) return "invalid_date";
    if (year !== null && !isValidCalendarDate(year, month, day)) return "invalid_date";
    const time = parseTimeTail(monthFirst[4] ?? "");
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

  // Pattern 3: DD MonthName [YYYY] (e.g. "23 Dec 2026 05:59")
  const dayFirst = s.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?(?:(?:,?\s+|\s+)(20\d{2})\b)?(.*)$/i,
  );
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = MONTH_MAP[dayFirst[2]!.toLowerCase()];
    const year = dayFirst[3] ? Number(dayFirst[3]) : null;
    if (!month) return null;
    if (!isValidCalendarDate(year ?? 2024, month, day)) return "invalid_date";
    if (year !== null && !isValidCalendarDate(year, month, day)) return "invalid_date";
    const time = parseTimeTail(dayFirst[4] ?? "");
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

function detectTimezoneMarker(
  raw: string,
  timingQuote: string | null | undefined,
  game: GameId,
): DetectedTimezoneMarker {
  // Prefer explicit marker directly inside `raw`; fall back to paired `timingQuote`.
  for (const text of [raw, timingQuote ?? ""]) {
    const fixed = text.match(/\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?\b/i);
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
    if (/\(\s*UTC\s*\)|\bUTC\b(?!\s*[+-])/i.test(text)) {
      return { kind: "fixed_offset", offsetMinutes: 0, offsetLabel: "+00:00" };
    }
    if (/\bJST\b/i.test(text)) {
      return { kind: "fixed_offset", offsetMinutes: 540, offsetLabel: "+09:00" };
    }
    // Verified by `src/ingest/parsers/kqm-hsrnews.ts`: KQM HSRNews renders HoYoLAB
    // global UTC+8 timestamps (`<t class="t_gl">`) literally as `(global)`.
    if (game === "hsr" && /\(\s*global\s*\)/i.test(text)) {
      return { kind: "fixed_offset", offsetMinutes: 480, offsetLabel: "+08:00" };
    }
    if (
      /\bserver(?:\s+time)?\b/i.test(text) ||
      /<t\b[^>]*class=["']?t_lc["']?/i.test(text)
    ) {
      return { kind: "server_time", offsetMinutes: null, offsetLabel: null };
    }
  }
  return { kind: "none", offsetMinutes: null, offsetLabel: null };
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
  pubYears: number[];
  updateAnchors: Record<string, Am2pUpdateAnchor> | undefined;
}): BoundaryResult {
  const { role, boundary, game, noticeText, timingQuote, pubYears, updateAnchors } =
    input;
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

  // Raw boundary string must be verbatim in the notice.
  if (!isVerbatimInNotice(boundary.raw, noticeText)) {
    return {
      ok: false,
      disposition: "rejected",
      code: "raw_not_verbatim",
      detail: `${role}.raw "${boundary.raw}" is not verbatim in noticeText`,
    };
  }

  // When a timing quote is supplied, ensure the boundary belongs to the cited quote.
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

  // Check update-relative anchor BEFORE general date parsing when no calendar day exists.
  const parsedParts = parseRawDateParts(boundary.raw);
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
      const anchor =
        (version ? updateAnchors?.[version] : undefined) ??
        updateAnchors?.default;
      if (anchor) {
        const d = new Date(anchor.startsAt);
        return {
          ok: true,
          value: {
            iso: anchor.startsAt,
            precision: anchor.precision,
            regionScoped: false,
            regionEnds: null,
            explicitYear: d.getUTCFullYear(),
            resolvedYear: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            warnings,
          },
        };
      }
      return {
        ok: false,
        disposition: "unresolved",
        code: "missing_update_anchor",
        detail: `${role}.raw "${boundary.raw}" is update-relative and no verified update anchor was supplied`,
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
      },
    };
  }

  // Resolve year using single-literal-year-in-publication rule (nte-steamnews.ts).
  let resolvedYear = parsedParts.year;
  if (resolvedYear === null) {
    if (pubYears.length === 0) {
      return {
        ok: false,
        disposition: "rejected",
        code: "missing_year",
        detail: `${role}.raw "${boundary.raw}" omits the year and the publication contains no literal 4-digit year`,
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

  // Update-relative start with a literal calendar day (e.g. "Nov 11 (after update)")
  if (isUpdateRel && !parsedParts.hasExplicitTime) {
    if (boundary.precision === "exact") {
      return {
        ok: false,
        disposition: "rejected",
        code: "unsupported_precision_upgrade",
        detail: `${role}.raw "${boundary.raw}" has no explicit clock time for precision='exact'`,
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
      },
    };
  }

  // Detect timezone markers from the source text itself (not trusting model guesses).
  const marker = detectTimezoneMarker(boundary.raw, timingQuote, game);
  const knownTimeBasis = (AM2P_TIME_BASIS as readonly string[]).includes(
    boundary.timeBasis,
  );
  if (!knownTimeBasis && marker.kind !== "fixed_offset") {
    return {
      ok: false,
      disposition: "rejected",
      code: "unsupported_timezone_claim",
      detail: `${role}.timeBasis '${boundary.timeBasis}' is unrecognized without a verified explicit offset in source text`,
    };
  }

  // Case A: Explicit fixed offset in source text (e.g. UTC+8, UTC-5, UTC, JST)
  if (marker.kind === "fixed_offset" && marker.offsetMinutes !== null) {
    if (boundary.offset !== null) {
      const claimed = parseOffsetString(boundary.offset);
      if (claimed === null || claimed !== marker.offsetMinutes) {
        return {
          ok: false,
          disposition: "rejected",
          code: "unsupported_timezone_claim",
          detail: `${role}.offset '${boundary.offset}' contradicts explicit source offset '${marker.offsetLabel}'`,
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
      },
    };
  }

  // Case B: Unmapped server-time game (NTE) without explicit fixed offset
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
      },
    };
  }

  // Case C: Mapped multi-region server-time games (genshin, hsr, zzz, wuwa, endfield)
  if (
    MAPPED_SERVER_TIME_GAMES.has(game) &&
    (marker.kind === "server_time" || boundary.timeBasis === "server_local")
  ) {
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
        },
      };
    }

    // Never trust a single model offset on multi-region server_local boundaries.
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
      // Project convention (data/reviewed/*.json): server-local multi-region events
      // keep startPrecision='day' at server calendar midnight so eventId slugs stay
      // aligned with the announced server date rather than shifting Asia -8h back a day.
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
      },
    };
  }

  // Case D: Unmapped timezone / no marker in text
  if (
    boundary.precision === "exact" ||
    boundary.offset !== null ||
    boundary.timeBasis === "fixed_offset"
  ) {
    return {
      ok: false,
      disposition: "rejected",
      code: "unsupported_timezone_claim",
      detail: `${role}.raw "${boundary.raw}" lacks a verified timezone marker for exact precision or offset '${String(boundary.offset)}'`,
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
  // Day-only end remains active through the end of that UTC calendar day.
  return endPrecision === "day" ? base + 86_400_000 : base;
}

function looksLikePurchaseCutoffSwap(
  proposedEndRaw: string | null | undefined,
  timingQuote: string | null | undefined,
  proposedEndsAt: string | null,
  existingTarget: GachaEvent,
): boolean {
  if (!proposedEndsAt || !existingTarget.endsAt) return false;
  const deltaMs = Date.parse(existingTarget.endsAt) - Date.parse(proposedEndsAt);
  // Purchase cutoffs typically precede event end by 30m..2h (e.g. 02:59 vs 03:59)
  if (deltaMs <= 0 || deltaMs > 2 * 3_600_000) return false;
  const contextText = `${proposedEndRaw ?? ""} ${timingQuote ?? ""}`;
  return /\b(?:purchase|buy|unlock|sale|cutoff|cut-off|stop(?:ped|s)?\s+selling|no\s+longer\s+be\s+available\s+for\s+purchase)\b/i.test(
    contextText,
  );
}

function validateAdditionalDeadlines(
  deadlines: Am2pAdditionalDeadline[] | undefined,
  ctx: Am2pValidationContext,
  pubYears: number[],
): {
  valid: Am2pNormalizedDeadline[];
  errors: Array<{ code: Am2pRejectionCode; detail: string }>;
  warnings: string[];
} {
  const valid: Am2pNormalizedDeadline[] = [];
  const errors: Array<{ code: Am2pRejectionCode; detail: string }> = [];
  const warnings: string[] = [];

  for (const dl of deadlines ?? []) {
    if (!isVerbatimInNotice(dl.quote, ctx.noticeText)) {
      errors.push({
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
      pubYears,
      updateAnchors: ctx.updateAnchors,
    });
    if (!res.ok) {
      errors.push({ code: res.code, detail: res.detail });
      continue;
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

function validateSingleFinding(
  finding: Am2pFinding,
  findingIndex: number,
  ctx: Am2pValidationContext,
  pubYears: number[],
): Am2pValidatedFinding {
  const base = (): Am2pValidatedFinding => ({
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
    materializedEvent: null,
    normalizedPatch: null,
    additionalDeadlines: [],
    rawFinding: finding,
  });

  const out = base();

  if (!TRACKED_GAME_SET.has(ctx.game)) {
    out.codes.push("unsupported_game");
    out.detail = `Game '${ctx.game}' is outside TRACKED_GAMES`;
    return out;
  }

  // 1. Verbatim quote checks
  const q = finding.evidence.quotes;
  if (q.title && !isVerbatimInNotice(q.title, ctx.noticeText)) {
    out.codes.push("quote_not_verbatim");
    out.detail = `evidence.quotes.title is not verbatim in noticeText`;
    return out;
  }
  if (q.timing && !isVerbatimInNotice(q.timing, ctx.noticeText)) {
    out.codes.push("quote_not_verbatim");
    out.detail = `evidence.quotes.timing is not verbatim in noticeText`;
    return out;
  }
  if (q.extra && !isVerbatimInNotice(q.extra, ctx.noticeText)) {
    out.codes.push("quote_not_verbatim");
    out.detail = `evidence.quotes.extra is not verbatim in noticeText`;
    return out;
  }

  // Validate additional deadlines (if any)
  const dlCheck = validateAdditionalDeadlines(
    finding.event?.additionalDeadlines,
    ctx,
    pubYears,
  );
  out.additionalDeadlines = dlCheck.valid;
  out.warnings.push(...dlCheck.warnings);
  if (dlCheck.errors.length > 0) {
    out.codes.push(...dlCheck.errors.map((e) => e.code));
    out.detail = dlCheck.errors.map((e) => e.detail).join("; ");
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

  // 3. Patch existing event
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

    // Validate any supplied boundary edits first so bad timezone/year claims are still rejected!
    let resolvedStart: ResolvedBoundary | null = null;
    let resolvedEnd: ResolvedBoundary | null = null;

    if (finding.event?.start) {
      const sr = resolveBoundary({
        role: "start",
        boundary: finding.event.start,
        game: ctx.game,
        noticeText: ctx.noticeText,
        timingQuote: q.timing,
        pubYears,
        updateAnchors: ctx.updateAnchors,
      });
      if (!sr.ok) {
        out.disposition = sr.disposition;
        out.codes.push(sr.code);
        out.detail = sr.detail;
        return out;
      }
      resolvedStart = sr.value;
      out.warnings.push(...sr.value.warnings);
    }

    if (finding.event?.end) {
      const er = resolveBoundary({
        role: "end",
        boundary: finding.event.end,
        game: ctx.game,
        noticeText: ctx.noticeText,
        timingQuote: q.timing,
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
    }

    // Check implicit Dec->Jan year rollover on paired patch boundaries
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

    // Reversed boundary check against target or proposed start
    const effectiveStart = resolvedStart?.iso ?? target.startsAt;
    const effectiveEnd =
      resolvedEnd !== null ? resolvedEnd.iso : target.endsAt;
    if (effectiveEnd !== null && effectiveEnd <= effectiveStart) {
      out.codes.push("reversed_boundary");
      out.detail = `Proposed end (${effectiveEnd}) is not after start (${effectiveStart})`;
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

    // Guard against swapping a purchase cutoff (e.g. 02:59) for the event end (03:59)
    if (
      resolvedEnd &&
      looksLikePurchaseCutoffSwap(
        finding.event?.end?.raw,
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
      const endPrec = resolvedEnd?.precision ?? target.endPrecision;
      const regEnds =
        resolvedEnd !== null ? resolvedEnd.regionEnds : target.regionEnds;
      const endMs = latestEndMs(effectiveEnd, endPrec, regEnds);
      if (endMs !== null && endMs <= Date.parse(ctx.nowUtc)) {
        out.codes.push("expired_all_regions");
        out.detail = `Resulting event window is already expired in all regions at ${ctx.nowUtc}`;
        return out;
      }
    }

    out.disposition = "accepted";
    out.validationMode = "patch_checked";
    out.normalizedPatch = {
      targetEventId: target.id,
      patchFields: finding.patchFields,
      ...(resolvedStart?.iso
        ? { startsAt: resolvedStart.iso, startPrecision: resolvedStart.precision }
        : {}),
      ...(resolvedEnd !== null
        ? {
            endsAt: resolvedEnd.iso,
            endPrecision: resolvedEnd.precision,
            regionScoped: resolvedEnd.regionScoped,
            regionEnds: resolvedEnd.regionEnds,
          }
        : {}),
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
    out.detail = "create_candidate requires verbatim evidence.quotes.title and evidence.quotes.timing";
    return out;
  }

  const startRes = resolveBoundary({
    role: "start",
    boundary: ev.start,
    game: ctx.game,
    noticeText: ctx.noticeText,
    timingQuote: q.timing,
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
  };
  if (ev.end) {
    const endRes = resolveBoundary({
      role: "end",
      boundary: ev.end,
      game: ctx.game,
      noticeText: ctx.noticeText,
      timingQuote: q.timing,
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

  // Post-extraction expiry filter (by latest regional end)
  if (ctx.nowUtc) {
    const endMs = latestEndMs(endVal.iso, endVal.precision, endVal.regionEnds);
    if (endMs !== null && endMs <= Date.parse(ctx.nowUtc)) {
      out.codes.push("expired_all_regions");
      out.detail = `Candidate expired in all regions before ${ctx.nowUtc}`;
      return out;
    }
  }

  const derivedId = eventId(ctx.game, ev.title, startRes.value.iso);
  out.derivedEventId = derivedId;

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

  // Materialize through the project's canonical ReviewedBatch / GachaEvent Zod schema
  const provenanceStatus: ProvenanceStatus = ev.provenanceStatus ?? "official";
  const recognitionSubjects = (ev.recognitionSubjects ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const draftBatch = {
    schemaVersion: 1 as const,
    game: ctx.game,
    reviewedAt: ctx.nowUtc ?? "2026-12-13T00:00:00.000Z",
    reviewedBy: "am2p-shadow-validator",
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
    out.disposition = "accepted";
    out.validationMode = "reviewed_batch_materialized";
    out.materializedEvent = event;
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
  const pubYears = extractPublicationYears(ctx.noticeText);

  if (!envelope.ok) {
    return {
      packetId,
      noticeId: ctx.noticeId,
      game: ctx.game,
      modelStatus: "unresolved",
      envelopeError: { code: envelope.code, detail: envelope.detail },
      publicationYears: pubYears,
      findings: [],
      counts: { accepted: 0, flagOnly: 0, rejected: 0, unresolved: 1 },
    };
  }

  const findings = envelope.response.findings.map((finding, index) =>
    validateSingleFinding(finding, index, ctx, pubYears),
  );

  const counts = {
    accepted: findings.filter((f) => f.disposition === "accepted").length,
    flagOnly: findings.filter((f) => f.disposition === "flag_only").length,
    rejected: findings.filter((f) => f.disposition === "rejected").length,
    unresolved: findings.filter((f) => f.disposition === "unresolved").length,
  };

  return {
    packetId: envelope.response.packetId,
    noticeId: ctx.noticeId,
    game: ctx.game,
    modelStatus: envelope.response.status,
    envelopeError: null,
    publicationYears: pubYears,
    findings,
    counts,
  };
}

export interface Am2pShadowReport {
  schemaVersion: 1;
  contractVersion: string;
  domainContextVersion: string;
  promptHash: string;
  model: string;
  mode: "dry-run" | "live";
  generatedAtUtc: string;
  budget: {
    maxSpendUsd: number;
    actualUsd: number;
    peakUsd: number;
    reservedPeakUsd: number;
    stoppedByBudget: boolean;
  };
  totals: {
    noticesScanned: number;
    noticesSelected: number;
    cacheHits: number;
    apiCalls: number;
    accepted: number;
    flagOnly: number;
    rejected: number;
    unresolved: number;
  };
  packets: Array<{
    packetId: string;
    sourceId: string;
    game: GameId;
    noticeId: string;
    sourceUrl: string;
    cacheFingerprint: string;
    cacheHit: boolean;
    dryRunSkipped: boolean;
    budgetSkipped: boolean;
    validation: Am2pPacketValidationResult | null;
  }>;
}

export function renderAm2pMarkdownReport(report: Am2pShadowReport): string {
  const lines: string[] = [
    `# AM-2P Shadow Validation Report (${report.mode})`,
    "",
    `- Generated: \`${report.generatedAtUtc}\``,
    `- Contract: \`${report.contractVersion}\` / Context: \`${report.domainContextVersion}\` / Model: \`${report.model}\``,
    `- Prompt hash: \`${report.promptHash.slice(0, 16)}\``,
    `- Notices: ${report.totals.noticesScanned} scanned, ${report.totals.noticesSelected} selected (C1a.1 date-bearing), ${report.totals.cacheHits} cache hits, ${report.totals.apiCalls} API calls`,
    `- Outcomes: **${report.totals.accepted} accepted**, **${report.totals.flagOnly} flag_only**, **${report.totals.rejected} rejected**, **${report.totals.unresolved} unresolved**`,
    `- Budget: cap \$${report.budget.maxSpendUsd.toFixed(4)} | actual \$${report.budget.actualUsd.toFixed(5)} | peak \$${report.budget.peakUsd.toFixed(5)} | stoppedByBudget=${report.budget.stoppedByBudget}`,
    "",
  ];

  const interesting = report.packets.filter(
    (p) =>
      p.validation &&
      (p.validation.envelopeError !== null || p.validation.findings.length > 0),
  );

  if (interesting.length === 0) {
    lines.push("No findings or unresolved responses.");
    return lines.join("\n") + "\n";
  }

  lines.push("## Findings & Dispositions", "");
  for (const pkt of interesting) {
    const v = pkt.validation!;
    lines.push(
      `### ${pkt.packetId} — \`${pkt.game}\` notice \`${pkt.noticeId}\` (${pkt.cacheHit ? "cache hit" : "live"})`,
    );
    lines.push(`- Source: ${pkt.sourceUrl}`);
    if (v.envelopeError) {
      lines.push(
        `- **UNRESOLVED** (\`${v.envelopeError.code}\`): ${v.envelopeError.detail}`,
      );
      lines.push("");
      continue;
    }
    for (const f of v.findings) {
      const title =
        f.materializedEvent?.title ??
        f.rawFinding.event?.title ??
        f.targetEventId ??
        "(untitled)";
      const codeStr = f.codes.length ? ` [${f.codes.join(", ")}]` : "";
      const warnStr = f.warnings.length
        ? ` (warnings: ${f.warnings.join(", ")})`
        : "";
      lines.push(
        `- **${f.disposition.toUpperCase()}** (\`${f.validationMode}\`)${codeStr}: **${title}** (${f.kind}/${f.requestedAction})${warnStr}`,
      );
      if (f.materializedEvent) {
        lines.push(
          `  - ID: \`${f.materializedEvent.id}\` | ${f.materializedEvent.startsAt} (${f.materializedEvent.startPrecision}) -> ${f.materializedEvent.endsAt ?? "null"} (${f.materializedEvent.endPrecision}) | regionScoped=${f.materializedEvent.regionScoped}`,
        );
      }
      if (f.detail) {
        lines.push(`  - Detail: ${f.detail}`);
      }
    }
    lines.push("");
  }

  return lines.join("\n") + "\n";
}
