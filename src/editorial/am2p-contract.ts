/**
 * AM-2P: Report-only shadow contract for DeepSeek Flash candidate extraction.
 *
 * Internal editorial tooling only — NEVER import from src/client/ or public feed builders.
 * Every model proposal produced under this contract must pass the deterministic
 * safety boundary in `src/editorial/am2p-validator.ts`.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  EventType,
  Precision,
  ProvenanceStatus,
  type GachaEvent,
  type GameId,
} from "../shared/schema.ts";

export const AM2P_CONTRACT_VERSION = "am-2p-v3" as const;
export const AM2P_DOMAIN_CONTEXT_VERSION = "am-2p-domain-v2" as const;
export const AM2P_MODEL = "deepseek-flash" as const;
export const AM2P_REASONING_EFFORT = "high" as const;
/**
 * Explicit output ceiling sent in every request (`max_tokens: 65536`).
 */
export const AM2P_MAX_OUTPUT_TOKENS = 65_536 as const;
/**
 * B1: Documented DeepSeek Flash hard maximum output ceiling (384K = 393,216 tokens).
 * AM-2A Series 1 (`PKT-07`) showed DeepSeek billing 2x `max_tokens` in thinking mode;
 * reserving against the full documented 384K hard maximum guarantees that even an
 * extreme call cannot breach `--max-spend-usd` / `--max-cumulative-usd`.
 */
export const AM2P_WORST_CASE_OUTPUT_TOKENS = 393_216 as const;
export const AM2P_USER_PROMPT_PREFIX =
  "Inspect this notice packet and return ONLY the JSON response matching the schema:\n" as const;

/**
 * Verified DeepSeek Flash API rates (USD per 1M tokens, checked 2026-12-13).
 * Peak window: Mon-Fri 01:00-04:00 UTC and 06:00-10:00 UTC.
 */
export const DEEPSEEK_FLASH_RATES = {
  offPeak: { inputHit: 0.003, inputMiss: 0.15, output: 0.6 },
  peak: { inputHit: 0.006, inputMiss: 0.3, output: 1.2 },
} as const;

export function isDeepSeekPeakUtc(at: Date): boolean {
  const day = at.getUTCDay(); // 0 = Sun, 6 = Sat
  if (day === 0 || day === 6) return false;
  const hour = at.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

export function calcDeepSeekFlashCostUsd(
  cacheHitTokens: number,
  cacheMissTokens: number,
  completionTokens: number,
  atUtc: Date = new Date(),
): { tier: "peak" | "offPeak"; actualUsd: number; peakUsd: number } {
  const tier = isDeepSeekPeakUtc(atUtc) ? "peak" : "offPeak";
  const r = DEEPSEEK_FLASH_RATES[tier];
  const p = DEEPSEEK_FLASH_RATES.peak;
  const actualUsd =
    (cacheHitTokens * r.inputHit +
      cacheMissTokens * r.inputMiss +
      completionTokens * r.output) /
    1_000_000;
  const peakUsd =
    (cacheHitTokens * p.inputHit +
      cacheMissTokens * p.inputMiss +
      completionTokens * p.output) /
    1_000_000;
  return { tier, actualUsd, peakUsd };
}

/**
 * Conservative sequential worst-case reservation before each live API call.
 * Assumes peak pricing, zero cache hits, 1 token per 2 chars of input (including
 * user-message prefix), and the full documented 384K (`AM2P_WORST_CASE_OUTPUT_TOKENS`)
 * hard output maximum so a single call can never push spend past the cap (B1).
 */
export function estimateWorstCasePeakUsd(
  systemPromptChars: number,
  userPromptChars: number,
  maxOutputTokens: number = AM2P_WORST_CASE_OUTPUT_TOKENS,
): number {
  const estPromptTokens = Math.ceil(
    (systemPromptChars + AM2P_USER_PROMPT_PREFIX.length + userPromptChars) / 2,
  );
  return (
    (estPromptTokens * DEEPSEEK_FLASH_RATES.peak.inputMiss +
      maxOutputTokens * DEEPSEEK_FLASH_RATES.peak.output) /
    1_000_000
  );
}

/**
 * Compact, general-purpose domain rules supplied to DeepSeek alongside each packet.
 *
 * Provenance of rules (maintained against repository code & AGENTS.md):
 * - Server offsets: `src/shared/games.ts` (GAMES + default asia:+8, europe:+1, america:-5)
 * - Genshin `<t class="t_lc">` vs `<t class="t_gl">`: `src/ingest/parsers/kqm-ginews.ts`
 * - HSR `(server)` vs `(global)`: `src/ingest/parsers/kqm-hsrnews.ts`
 * - ZZZ `(server time)` vs `(UTC+8)`: `src/ingest/parsers/zzz-steam-rss.ts`
 * - NTE unmapped `(server time)` & year rule: `src/ingest/parsers/nte-steamnews.ts`
 * - Schema & precision invariants: `src/shared/schema.ts`, `AGENTS.md`
 * - Reviewed precedence: `src/ingest/reviewed.ts`, `src/ingest/merge.ts`
 *
 * Intentionally omits:
 * - Any reference clock / current date (`referenceClockUtc` is NEVER sent to the model)
 * - Unresolved product taxonomy rules
 * - Challenge-specific hints or historical bug references
 */
export const AM2P_DOMAIN_CONTEXT = [
  "PROJECT DOMAIN RULES (maxvfk/game-calendar):",
  "1. CORE SAFETY INVARIANTS:",
  "   - A wrong confident date is worse than a missing date.",
  "   - NEVER guess or fabricate a missing year, clock time, timezone offset, or end date.",
  "   - Every finding MUST be backed by verbatim quotes copied directly from noticeText, from the same event block as the cited title.",
  "   - Copy each single boundary expression into start.raw / end.raw verbatim as written in noticeText (NEVER put an entire 'start - end' range into start.raw or end.raw).",
  "   - Do NOT invent canonical event IDs or compute regional UTC timestamps; downstream deterministic code computes all UTC timestamps and event IDs.",
  "2. TIMEZONE & PRECISION RULES BY GAME AND MARKER:",
  "   - genshin: '<t class=\"t_lc\">' or explicit 'server time' -> timeBasis='server_local', precision='exact', offset=null (downstream maps Asia UTC+8, Europe UTC+1, America UTC-5). '<t class=\"t_gl\">' -> global UTC+8: use timeBasis='fixed_offset', offset='+08:00', precision='exact'.",
  "   - hsr: '(server)' or 'server time' -> timeBasis='server_local', precision='exact', offset=null. '(global)' -> global UTC+8: use timeBasis='fixed_offset', offset='+08:00', precision='exact'.",
  "   - zzz, wuwa: '(server time)' -> timeBasis='server_local', precision='exact', offset=null. '(UTC+8)' -> timeBasis='fixed_offset', offset='+08:00', precision='exact'.",
  "   - endfield: explicit server time -> timeBasis='server_local', offset=null (downstream maps Asia UTC+8, Europe/America UTC-5).",
  "   - nte: '(server time)' has NO verified UTC offset mapping in this project. Only an EXPLICIT offset like '(UTC+8)' attached to that event's own date allows timeBasis='fixed_offset' and precision='exact'. For bare NTE '(server time)', NEVER set offset='+08:00' or precision='exact'; use precision='day', timeBasis='day_only', offset=null (or abstain if day-level dates are also ambiguous).",
  "   - Any game with an explicit timezone attached to the date (e.g. 'UTC+8', 'UTC-5', 'UTC', 'GMT+8', 'JST'): use timeBasis='fixed_offset', offset='±HH:MM', precision='exact'.",
  "   - If no timezone marker is attached to a date in the source text, do NOT invent server_local or fixed_offset; use day precision at most.",
  "   - Update-relative boundaries (e.g. 'After the Version X.Y update', 'Nov 11 (after update)'): use timeBasis='update_relative', offset=null, precision='day' (if a calendar day is stated) or 'unknown' (if no calendar day is stated).",
  "   - Non-date expressions (e.g. 'During Version X.Y', 'Permanent', 'Long-term'): NEVER assign precision='day' or 'exact'; use precision='unknown', timeBasis='unknown', offset=null (or abstain).",
  "   - Missing year: if a boundary has no 4-digit year and the same notice contains no unambiguous 4-digit dated year anchor, abstain rather than inventing a year. Never add a year to raw that is not in the quoted span.",
  "3. INCLUSION, EXCLUSION & CLASSIFICATION:",
  "   - Include limited-time in-game banners, endgame/combat cycles, login/check-in campaigns, limited shops/battle passes, and limited-time story/events.",
  "   - Exclude server maintenance downtime notices, permanent content without a limited-time end, web/social/referral/merch/livestream contests, pure bugfix lists, and events already accurately covered by parserCandidates or mergedWinners.",
  "   - Event types: banner | story | rerun | challenge | login | shop | maintenance | other.",
  "   - Multi-deadline notices: keep primary event end in end, and record distinct secondary deadlines (e.g. purchase cutoff, reward redemption deadline) in additionalDeadlines with verbatim quotes. Never substitute an earlier purchase cutoff for the primary event end. Keep separate limited-time modes/phases as separate findings when each has its own calendar window.",
  "4. METADATA & PRECEDENCE:",
  "   - recognitionSubjects: list only explicit featured characters, weapons, or named co-headliners stated in the notice; otherwise [].",
  "   - Existing records with extractionMethod='manual' or sourceId starting with 'reviewed-' are authoritative reviewed entries. Never propose creating a duplicate or overwriting them silently; if you spot a factual discrepancy on a reviewed record, use action='flag_only'.",
  "   - For existing non-reviewed events with a concrete discrepancy, prefer action='patch_existing' with targetEventId, verbatim title and timing quotes, and specific patchFields from the allowed set rather than creating a duplicate candidate.",
].join("\n");

export const AM2P_TIME_BASIS = [
  "server_local",
  "fixed_offset",
  "day_only",
  "update_relative",
  "unknown",
] as const;
export type Am2pTimeBasis = (typeof AM2P_TIME_BASIS)[number];

export const AM2P_FINDING_KINDS = [
  "missing_event",
  "wrong_boundary",
  "missing_deadline",
  "content_change",
  "wrong_metadata",
  "duplicate_or_conflict",
  "other",
] as const;
export type Am2pFindingKind = (typeof AM2P_FINDING_KINDS)[number];

export const AM2P_FINDING_ACTIONS = [
  "create_candidate",
  "patch_existing",
  "flag_only",
] as const;
export type Am2pFindingAction = (typeof AM2P_FINDING_ACTIONS)[number];

export const Am2pDateBoundarySchema = z
  .object({
    raw: z.string().min(1).max(300).nullable(),
    precision: Precision,
    timeBasis: z.string().min(1).max(64),
    offset: z
      .string()
      .regex(/^[+-]\d{2}:\d{2}$/, "offset must be ±HH:MM")
      .nullable(),
  })
  .strict();
export type Am2pDateBoundary = z.infer<typeof Am2pDateBoundarySchema>;

export const Am2pAdditionalDeadlineSchema = z
  .object({
    purpose: z.string().min(1).max(200),
    raw: z.string().min(1).max(300),
    precision: Precision,
    timeBasis: z.string().min(1).max(64),
    offset: z
      .string()
      .regex(/^[+-]\d{2}:\d{2}$/, "offset must be ±HH:MM")
      .nullable(),
    quote: z.string().min(1).max(600),
  })
  .strict();
export type Am2pAdditionalDeadline = z.infer<typeof Am2pAdditionalDeadlineSchema>;

export const Am2pEventPayloadSchema = z
  .object({
    title: z.string().min(1).max(200).nullable().optional(),
    type: EventType.nullable().optional(),
    // Bounded at envelope intake; strict 500-char GachaEvent limit is enforced per finding
    // by `materializeReviewedBatch` / patch checks so one verbose summary cannot mask safety errors.
    summary: z.string().max(1500).nullable().optional(),
    recognitionSubjects: z.array(z.string().min(1).max(200)).max(20).optional(),
    provenanceStatus: ProvenanceStatus.nullable().optional(),
    start: Am2pDateBoundarySchema.nullable().optional(),
    end: Am2pDateBoundarySchema.nullable().optional(),
    additionalDeadlines: z.array(Am2pAdditionalDeadlineSchema).max(16).optional(),
  })
  .strict();
export type Am2pEventPayload = z.infer<typeof Am2pEventPayloadSchema>;

export const Am2pEvidenceSchema = z
  .object({
    sourceUrl: z.string().url(),
    noticeId: z.string().min(1).max(300),
    section: z.string().max(300).nullable().optional(),
    quotes: z
      .object({
        title: z.string().max(600).nullable().optional(),
        timing: z.string().max(1000).nullable().optional(),
        extra: z.string().max(1000).nullable().optional(),
      })
      .strict(),
  })
  .strict();
export type Am2pEvidence = z.infer<typeof Am2pEvidenceSchema>;

export const Am2pFindingSchema = z
  .object({
    kind: z.enum(AM2P_FINDING_KINDS),
    action: z.enum(AM2P_FINDING_ACTIONS),
    targetEventId: z.string().min(1).max(300).nullable(),
    event: Am2pEventPayloadSchema.nullable(),
    patchFields: z.array(z.string().min(1).max(100)).max(32).default([]),
    evidence: Am2pEvidenceSchema,
    uncertainties: z.array(z.string().min(1).max(500)).max(20).default([]),
  })
  .strict();
export type Am2pFinding = z.infer<typeof Am2pFindingSchema>;

export const Am2pModelResponseSchema = z
  .object({
    schemaVersion: z.literal(1),
    packetId: z.string().min(1).max(200),
    status: z.enum(["ok", "abstain", "findings"]),
    abstentionReason: z.string().max(1000).nullable().optional(),
    findings: z.array(Am2pFindingSchema).max(32),
    uncertainties: z.array(z.string().min(1).max(500)).max(32).default([]),
  })
  .strict()
  .superRefine((res, ctx) => {
    if (res.status === "ok" && res.findings.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "status 'ok' must have an empty findings array",
        path: ["findings"],
      });
    }
    if (res.status === "abstain") {
      if (!res.abstentionReason || !res.abstentionReason.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "status 'abstain' requires a non-empty abstentionReason",
          path: ["abstentionReason"],
        });
      }
      if (res.findings.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "status 'abstain' must have an empty findings array",
          path: ["findings"],
        });
      }
    }
    if (res.status === "findings" && res.findings.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "status 'findings' requires at least one finding",
        path: ["findings"],
      });
    }
  });
export type Am2pModelResponse = z.infer<typeof Am2pModelResponseSchema>;

export const AM2P_SYSTEM_PROMPT = [
  "You are a read-only calendar maintenance analyst for maxvfk/game-calendar.",
  "Inspect one official game notice alongside existing parserCandidates and mergedWinners for the same game.",
  "Detect genuine missed limited-time events, boundary errors, or missing deadlines, and return structured evidence-backed findings.",
  "",
  AM2P_DOMAIN_CONTEXT,
  "",
  "OUTPUT FORMAT:",
  "Return ONLY a single JSON object (no Markdown fences, no prose outside JSON) matching:",
  JSON.stringify({
    schemaVersion: 1,
    packetId: "<copy packetId from input>",
    status: "ok | abstain | findings",
    abstentionReason: "string | null",
    findings: [
      {
        kind: "missing_event | wrong_boundary | missing_deadline | content_change | wrong_metadata | duplicate_or_conflict | other",
        action: "create_candidate | patch_existing | flag_only",
        targetEventId: "string | null",
        event: {
          title: "string | null",
          type: "banner | story | rerun | challenge | login | shop | maintenance | other | null",
          summary: "string | null",
          recognitionSubjects: ["string"],
          provenanceStatus: "official | estimated | datamined | leak | null",
          start: {
            raw: "verbatim single boundary from noticeText | null",
            precision: "exact | day | unknown",
            timeBasis: "server_local | fixed_offset | day_only | update_relative | unknown",
            offset: "±HH:MM | null",
          },
          end: {
            raw: "verbatim single boundary from noticeText | null",
            precision: "exact | day | unknown",
            timeBasis: "server_local | fixed_offset | day_only | update_relative | unknown",
            offset: "±HH:MM | null",
          },
          additionalDeadlines: [
            {
              purpose: "string",
              raw: "verbatim single boundary from noticeText",
              precision: "exact | day | unknown",
              timeBasis: "server_local | fixed_offset | day_only | update_relative | unknown",
              offset: "±HH:MM | null",
              quote: "verbatim quote from noticeText",
            },
          ],
        },
        patchFields: ["fieldName"],
        evidence: {
          sourceUrl: "copy input sourceUrl",
          noticeId: "copy input noticeId",
          section: "heading/section path | null",
          quotes: {
            title: "verbatim quote from noticeText | null",
            timing: "verbatim quote from noticeText | null",
            extra: "verbatim quote from noticeText | null",
          },
        },
        uncertainties: ["string"],
      },
    ],
    uncertainties: ["string"],
  }),
].join("\n");

export function am2pPromptHash(): string {
  return createHash("sha256").update(AM2P_SYSTEM_PROMPT).digest("hex");
}

export interface Am2pCompactEvent {
  id: string;
  title: string;
  type: GachaEvent["type"];
  startsAt: string;
  startPrecision: GachaEvent["startPrecision"];
  endsAt: string | null;
  endPrecision: GachaEvent["endPrecision"];
  regionScoped: boolean;
  regionEnds: GachaEvent["regionEnds"];
  sourceId: string;
  sourceUrl: string;
  extractionMethod: GachaEvent["extractionMethod"];
  provenanceStatus: GachaEvent["provenanceStatus"] | null;
  summary: string | null;
  recognitionSubjects: string[];
}

/**
 * Neutral packet sent to the model.
 * Deliberately NEVER contains `referenceClockUtc`, `nowUtc`, or capture timestamps.
 */
export interface Am2pModelPacket {
  contractVersion: typeof AM2P_CONTRACT_VERSION;
  packetId: string;
  game: GameId;
  sourceId: string;
  noticeId: string;
  sourceUrl: string;
  title: string;
  noticeText: string;
  parserCandidates: Am2pCompactEvent[];
  mergedWinners: Am2pCompactEvent[];
}

export function compactEventForPacket(event: GachaEvent): Am2pCompactEvent {
  return {
    id: event.id,
    title: event.title,
    type: event.type,
    startsAt: event.startsAt,
    startPrecision: event.startPrecision,
    endsAt: event.endsAt,
    endPrecision: event.endPrecision,
    regionScoped: event.regionScoped,
    regionEnds: event.regionEnds,
    sourceId: event.sourceId,
    sourceUrl: event.sourceUrl,
    extractionMethod: event.extractionMethod,
    provenanceStatus: event.provenanceStatus ?? null,
    summary: event.summary,
    recognitionSubjects: event.recognitionSubjects ?? [],
  };
}

function normalizeForTitleMatch(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/\[\/?[a-z*][^\]]*\]/gi, " ")
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * R2: Select the exact set of winners relevant to a notice — matching `sourceUrl`,
 * attributed `parserCandidates`, or whose title is mentioned inside the notice text
 * (title or body). Used identically by BOTH `buildAm2pModelPacket` and
 * `am2pCacheFingerprint` so the model never sees any winner excluded from the cache key.
 */
export function selectRelevantWinners(
  noticeSourceUrl: string,
  noticeText: string,
  parserCandidates: ReadonlyArray<Pick<Am2pCompactEvent, "id">>,
  mergedWinners: ReadonlyArray<Am2pCompactEvent>,
): Am2pCompactEvent[] {
  const candidateIds = new Set(parserCandidates.map((c) => c.id));
  const normNotice = normalizeForTitleMatch(noticeText);
  return mergedWinners.filter((w) => {
    if (w.sourceUrl === noticeSourceUrl || candidateIds.has(w.id)) return true;
    const normTitle = normalizeForTitleMatch(w.title);
    if (normTitle.length >= 4 && normNotice.includes(normTitle)) return true;
    // Also match base title before a version/subtitle separator (e.g. "Foo — Version 7.2 Battle Pass")
    const baseTitle = normTitle.split(/\s+-\s+/)[0]?.trim() ?? "";
    return baseTitle.length >= 6 && normNotice.includes(baseTitle);
  });
}

/**
 * Build the exact JSON packet sent to DeepSeek.
 * Explicitly picks only neutral fields so clock metadata can never leak into model input,
 * and filters `mergedWinners` through `selectRelevantWinners` so packet and cache
 * fingerprint always cover the exact same winner set (R2).
 */
export function buildAm2pModelPacket(input: {
  packetId: string;
  game: GameId;
  sourceId: string;
  noticeId: string;
  sourceUrl: string;
  title: string;
  noticeText: string;
  parserCandidates: GachaEvent[];
  mergedWinners: GachaEvent[];
}): Am2pModelPacket {
  const compactCandidates = input.parserCandidates.map(compactEventForPacket);
  const compactWinners = input.mergedWinners.map(compactEventForPacket);
  const relevantWinners = selectRelevantWinners(
    input.sourceUrl,
    `${input.title}\n${input.noticeText}`,
    compactCandidates,
    compactWinners,
  );
  return {
    contractVersion: AM2P_CONTRACT_VERSION,
    packetId: input.packetId,
    game: input.game,
    sourceId: input.sourceId,
    noticeId: input.noticeId,
    sourceUrl: input.sourceUrl,
    title: input.title,
    noticeText: input.noticeText,
    parserCandidates: compactCandidates,
    mergedWinners: relevantWinners,
  };
}

/**
 * Normalize benign Steam static image CDN host rotations and line endings
 * so repeated unchanged notices share a cache fingerprint.
 */
export function normalizeNoticeTextForCache(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(
      /https?:\/\/(?:clan|shared)\.(?:fastly|akamai)\.steamstatic\.com\/images\//gi,
      "<STEAM_CLAN_IMAGE>/",
    )
    .replace(/\{STEAM_CLAN_IMAGE\}\//gi, "<STEAM_CLAN_IMAGE>/")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

export function am2pCacheFingerprint(input: {
  sourceId: string;
  noticeId: string;
  sourceUrl?: string | undefined;
  title: string;
  noticeText: string;
  parserCandidates: Am2pCompactEvent[];
  mergedWinners: Am2pCompactEvent[];
  contractVersion?: string;
  domainContextVersion?: string;
  promptHash?: string;
  model?: string;
}): string {
  const relevantWinners = input.sourceUrl
    ? selectRelevantWinners(
        input.sourceUrl,
        `${input.title}\n${input.noticeText}`,
        input.parserCandidates,
        input.mergedWinners,
      )
    : input.mergedWinners;

  const stableEvents = (rows: Am2pCompactEvent[]) =>
    [...rows]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((e) => ({
        id: e.id,
        title: e.title,
        type: e.type,
        startsAt: e.startsAt,
        startPrecision: e.startPrecision,
        endsAt: e.endsAt,
        endPrecision: e.endPrecision,
        regionScoped: e.regionScoped,
        regionEnds: e.regionEnds,
        sourceId: e.sourceId,
        extractionMethod: e.extractionMethod,
        provenanceStatus: e.provenanceStatus,
        summary: e.summary,
        recognitionSubjects: e.recognitionSubjects,
      }));

  return createHash("sha256")
    .update(
      JSON.stringify({
        contractVersion: input.contractVersion ?? AM2P_CONTRACT_VERSION,
        domainContextVersion:
          input.domainContextVersion ?? AM2P_DOMAIN_CONTEXT_VERSION,
        promptHash: input.promptHash ?? am2pPromptHash(),
        model: input.model ?? AM2P_MODEL,
        sourceId: input.sourceId,
        noticeId: input.noticeId,
        normalizedTitle: normalizeNoticeTextForCache(input.title),
        normalizedText: normalizeNoticeTextForCache(input.noticeText),
        parserCandidates: stableEvents(input.parserCandidates),
        relevantWinners: stableEvents(relevantWinners),
      }),
    )
    .digest("hex");
}

/**
 * Build the DeepSeek chat/completions request body.
 * Explicitly sets `max_tokens: AM2P_MAX_OUTPUT_TOKENS` (65,536) so the
 * worst-case spend reservation is enforced by the request rather than relying
 * on an external provider default.
 */
export function buildAm2pDeepSeekRequest(
  packet: Am2pModelPacket,
): Record<string, unknown> {
  return {
    model: AM2P_MODEL,
    thinking: { type: "enabled" },
    reasoning_effort: AM2P_REASONING_EFFORT,
    response_format: { type: "json_object" },
    max_tokens: AM2P_MAX_OUTPUT_TOKENS,
    stream: false,
    messages: [
      { role: "system", content: AM2P_SYSTEM_PROMPT },
      {
        role: "user",
        content: AM2P_USER_PROMPT_PREFIX + JSON.stringify(packet),
      },
    ],
  };
}
