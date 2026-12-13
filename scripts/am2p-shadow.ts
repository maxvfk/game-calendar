/**
 * AM-2P: Manual, report-only shadow validation harness.
 *
 * Defaults to `--dry-run` (zero paid API calls). Pass `--live` with `DEEPSEEK_API_KEY`
 * to run real DeepSeek Flash calls under a hard `--max-spend-usd` sequential cap.
 *
 * Output allowlist: inside the repository, writes are permitted ONLY under `tmp/am2p/`
 * (never `public/`, `data/`, `src/`, `snapshots/`, workflows, or tracked docs).
 */
import { lstat, mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  AM2P_CONTRACT_VERSION,
  AM2P_DOMAIN_CONTEXT_VERSION,
  AM2P_MAX_OUTPUT_TOKENS,
  AM2P_MODEL,
  AM2P_SYSTEM_PROMPT,
  am2pCacheFingerprint,
  am2pPromptHash,
  buildAm2pDeepSeekRequest,
  buildAm2pModelPacket,
  calcDeepSeekFlashCostUsd,
  estimateWorstCasePeakUsd,
} from "../src/editorial/am2p-contract.ts";
import {
  deriveUpdateAnchors,
  parseAm2pEnvelope,
  renderAm2pMarkdownReport,
  validateAm2pEnvelope,
  type Am2pCallLedgerEntry,
  type Am2pPacketValidationResult,
  type Am2pShadowReport,
} from "../src/editorial/am2p-validator.ts";
import { EvidenceSidecar, type ArticleNotice } from "../src/editorial/event-evidence.ts";
import { buildNoticeCoverage, COVERAGE_LIMITS } from "../src/editorial/notice-coverage.ts";
import { GachaEvent, type GameId } from "../src/shared/schema.ts";

const DEEPSEEK_ENDPOINT = "https://api.deepseek.com/chat/completions";
const DEFAULT_TIMEOUT_MS = 120_000;

export interface Am2pCacheEntry {
  fingerprint: string;
  cachedAtUtc: string;
  reportedAtUtc: string;
  contentHash: string;
  finishReason: string | null;
  rawContent: string | null;
}

export interface Am2pCacheFile {
  schemaVersion: 2;
  entries: Record<string, Am2pCacheEntry>;
}

function isAllowedResolvedPath(resolvedTarget: string, resolvedRepoRoot: string): boolean {
  const rel = relative(resolvedRepoRoot, resolvedTarget);
  const normRel = rel.replace(/\\/g, "/");
  // Explicitly outside the repository root (e.g. OS temp dir) is allowed.
  if (normRel.startsWith("../") || normRel === ".." || isAbsolute(rel)) {
    return true;
  }
  const lower = normRel.toLowerCase();
  return lower === "tmp/am2p" || lower.startsWith("tmp/am2p/");
}

/**
 * M6: Strict allowlist output guard + `lstat` symlink/non-regular file check.
 * Inside `repoRoot`, ONLY paths under `tmp/am2p/` are permitted.
 */
export async function assertShadowOutputPath(
  rawPath: string,
  repoRoot: string = process.cwd(),
): Promise<string> {
  const resolvedRoot = resolve(repoRoot);
  let realRoot = resolvedRoot;
  try {
    realRoot = await realpath(resolvedRoot);
  } catch {
    // Keep resolvedRoot if repoRoot does not exist yet
  }

  const resolvedTarget = resolve(resolvedRoot, rawPath);
  if (
    !isAllowedResolvedPath(resolvedTarget, resolvedRoot) ||
    !isAllowedResolvedPath(resolvedTarget, realRoot)
  ) {
    throw new Error(
      `AM-2P shadow output must stay inside tmp/am2p/ (or outside the repository): ${rawPath}`,
    );
  }

  // Reject existing symlinks or non-regular files at the target path itself
  try {
    const st = await lstat(resolvedTarget);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(
        `AM-2P shadow output refuses symlinks and non-regular files: ${rawPath}`,
      );
    }
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.startsWith("AM-2P shadow output")
    ) {
      throw err;
    }
    // ENOENT is expected for new files
  }

  // Verify the deepest existing ancestor's realpath also satisfies the allowlist
  let probe = dirname(resolvedTarget);
  while (true) {
    try {
      const realProbe = await realpath(probe);
      if (
        !isAllowedResolvedPath(realProbe, realRoot) &&
        realProbe !== realRoot &&
        !isAllowedResolvedPath(
          resolve(realProbe, relative(probe, resolvedTarget)),
          realRoot,
        )
      ) {
        throw new Error(
          `AM-2P shadow output ancestor symlink escapes allowlist: ${rawPath}`,
        );
      }
      break;
    } catch (err) {
      if (
        err instanceof Error &&
        err.message.startsWith("AM-2P shadow output")
      ) {
        throw err;
      }
      const parent = dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }

  return resolvedTarget;
}

export interface SelectedNoticeItem {
  notice: ArticleNotice;
  spanCount: number;
  unmatchedSpanCount: number;
}

export interface ExcludedNoticeItem {
  sourceId: string;
  game: GameId;
  noticeId: string;
  reason: "no_date_spans";
}

/**
 * Use C1a.1 (`buildNoticeCoverage`) as a deterministic pre-filter:
 * keep only notices that contain at least one recognized date span,
 * and return the explicit list of excluded notices (M1).
 */
export function selectShadowNotices(input: {
  sidecar: z.infer<typeof EvidenceSidecar>;
  finalEvents: GachaEvent[];
  onlySourceId?: string | undefined;
  onlyNoticeId?: string | undefined;
}): {
  noticesScanned: number;
  selected: SelectedNoticeItem[];
  excluded: ExcludedNoticeItem[];
} {
  const coverage = buildNoticeCoverage({
    sidecar: input.sidecar,
    finalEvents: input.finalEvents,
  });

  const noticeByKey = new Map<string, ArticleNotice>();
  for (const n of input.sidecar.notices) {
    noticeByKey.set(`${n.sourceId}::${n.noticeId}::${n.position}`, n);
  }

  let noticesScanned = 0;
  const selected: SelectedNoticeItem[] = [];
  const excluded: ExcludedNoticeItem[] = [];

  for (const source of coverage.sources) {
    if (input.onlySourceId && source.sourceId !== input.onlySourceId) continue;
    for (const rec of source.notices) {
      if (input.onlyNoticeId && rec.noticeId !== input.onlyNoticeId) continue;
      noticesScanned += 1;
      if (rec.spans.length === 0) {
        excluded.push({
          sourceId: rec.sourceId,
          game: rec.game,
          noticeId: rec.noticeId,
          reason: "no_date_spans",
        });
        continue;
      }
      const notice = noticeByKey.get(
        `${rec.sourceId}::${rec.noticeId}::${rec.position}`,
      );
      if (!notice) continue;
      selected.push({
        notice,
        spanCount: rec.spans.length,
        unmatchedSpanCount: rec.unmatchedSpans.length,
      });
    }
  }

  return { noticesScanned, selected, excluded };
}

export interface Am2pTransportResponse {
  status: number;
  ok: boolean;
  body: {
    choices?: Array<{
      finish_reason?: string | null;
      message?: { content?: string | null };
    }>;
    usage?: {
      prompt_tokens?: number;
      prompt_cache_hit_tokens?: number;
      prompt_cache_miss_tokens?: number;
      completion_tokens?: number;
    };
  } | null;
}

export type Am2pTransport = (
  requestBody: Record<string, unknown>,
  apiKey: string,
  timeoutMs: number,
) => Promise<Am2pTransportResponse>;

export const defaultDeepSeekTransport: Am2pTransport = async (
  requestBody,
  apiKey,
  timeoutMs,
) => {
  const resp = await fetch(DEEPSEEK_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!resp.ok) {
    return { status: resp.status, ok: false, body: null };
  }
  const body = (await resp.json()) as Am2pTransportResponse["body"];
  return { status: resp.status, ok: true, body };
};

interface ExecutedCallOutcome {
  ok: boolean;
  attempts: number;
  failedAttempts: number;
  finishReason: string | null;
  rawContent: string | null;
  cacheHitTokens: number | null;
  cacheMissTokens: number | null;
  completionTokens: number | null;
  usageComplete: boolean;
  errorDetail: string | null;
  atUtc: Date;
}

/**
 * H6: Bounded transport with explicit non-retry on 4xx, timeout via AbortSignal,
 * and exact attempt counting so every failed attempt is billed at worst-case reservation.
 */
async function executeDeepSeekCall(
  requestBody: Record<string, unknown>,
  apiKey: string,
  allowRetry: boolean,
  transport: Am2pTransport,
  timeoutMs: number,
): Promise<ExecutedCallOutcome> {
  const maxAttempts = allowRetry ? 2 : 1;
  let attempts = 0;
  let failedAttempts = 0;
  let lastError = "DeepSeek call failed";

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attempts += 1;
    try {
      const resp = await transport(requestBody, apiKey, timeoutMs);
      if (!resp.ok) {
        failedAttempts += 1;
        lastError = `DeepSeek HTTP ${resp.status}`;
        // H6d: NEVER retry 4xx client errors. Only retry 5xx when budget permits.
        if (resp.status >= 500 && attempt < maxAttempts) {
          continue;
        }
        return {
          ok: false,
          attempts,
          failedAttempts,
          finishReason: null,
          rawContent: null,
          cacheHitTokens: null,
          cacheMissTokens: null,
          completionTokens: null,
          usageComplete: false,
          errorDetail: lastError,
          atUtc: new Date(),
        };
      }

      const choice = resp.body?.choices?.[0];
      const usage = resp.body?.usage;
      const hasCompletion =
        typeof usage?.completion_tokens === "number" &&
        Number.isFinite(usage.completion_tokens) &&
        usage.completion_tokens >= 0;
      const hasPrompt =
        typeof usage?.prompt_tokens === "number" &&
        Number.isFinite(usage.prompt_tokens) &&
        usage.prompt_tokens >= 0;
      const usageComplete = hasCompletion && hasPrompt;

      let hit: number | null = null;
      let miss: number | null = null;
      if (usageComplete) {
        hit =
          typeof usage?.prompt_cache_hit_tokens === "number" &&
          Number.isFinite(usage.prompt_cache_hit_tokens)
            ? usage.prompt_cache_hit_tokens
            : 0;
        miss =
          typeof usage?.prompt_cache_miss_tokens === "number" &&
          Number.isFinite(usage.prompt_cache_miss_tokens)
            ? usage.prompt_cache_miss_tokens
            : Math.max(0, usage!.prompt_tokens! - hit);
      }

      return {
        ok: true,
        attempts,
        failedAttempts,
        finishReason: choice?.finish_reason ?? null,
        rawContent: choice?.message?.content ?? null,
        cacheHitTokens: hit,
        cacheMissTokens: miss,
        completionTokens: hasCompletion ? usage!.completion_tokens! : null,
        usageComplete,
        errorDetail: null,
        atUtc: new Date(),
      };
    } catch (err) {
      failedAttempts += 1;
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts) continue;
    }
  }

  return {
    ok: false,
    attempts,
    failedAttempts,
    finishReason: null,
    rawContent: null,
    cacheHitTokens: null,
    cacheMissTokens: null,
    completionTokens: null,
    usageComplete: false,
    errorDetail: lastError,
    atUtc: new Date(),
  };
}

export interface RunShadowHarnessOptions {
  sidecar: z.infer<typeof EvidenceSidecar>;
  finalEvents: GachaEvent[];
  cache: Am2pCacheFile;
  mode: "dry-run" | "live";
  maxSpendUsd: number;
  apiKey?: string | undefined;
  onlySourceId?: string | undefined;
  onlyNoticeId?: string | undefined;
  nowUtc?: string | undefined;
  timeoutMs?: number | undefined;
  transport?: Am2pTransport | undefined;
  onCacheUpdate?: ((cache: Am2pCacheFile) => Promise<void> | void) | undefined;
}

/**
 * Pure-orchestration entry point with injectable transport for offline testing (H6, M1).
 */
export async function runShadowHarness(
  options: RunShadowHarnessOptions,
): Promise<{ report: Am2pShadowReport; cache: Am2pCacheFile }> {
  const mode = options.mode;
  const apiKey = options.apiKey?.trim() ?? "";
  if (mode === "live" && !apiKey) {
    throw new Error("--live requires DEEPSEEK_API_KEY in the environment");
  }
  const transport = options.transport ?? defaultDeepSeekTransport;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const nowUtc = options.nowUtc ?? new Date().toISOString();
  const promptHash = am2pPromptHash();
  const cache: Am2pCacheFile = {
    schemaVersion: 2,
    entries: { ...options.cache.entries },
  };

  const { noticesScanned, selected, excluded } = selectShadowNotices({
    sidecar: options.sidecar,
    finalEvents: options.finalEvents,
    onlySourceId: options.onlySourceId,
    onlyNoticeId: options.onlyNoticeId,
  });

  // H5: Derive day-precision production update anchors from the sidecar notices themselves
  const updateAnchors = deriveUpdateAnchors(options.sidecar.notices);
  const seenRunEventIds = new Set<string>();

  let actualUsd = 0;
  let peakUsd = 0;
  let reservedPeakUsd = 0;
  let stoppedByBudget = false;
  let examinedCount = 0;
  let cacheHits = 0;
  let repeatSuppressed = 0;
  let dryRunSkipped = 0;
  let budgetSkipped = 0;
  let apiCalls = 0;
  let passedDeterministicChecks = 0;
  let needsAgentVerification = 0;
  let flagOnly = 0;
  let rejected = 0;
  let unresolved = 0;

  const ledger: Am2pCallLedgerEntry[] = [];
  const packets: Am2pShadowReport["packets"] = [];

  for (const item of selected) {
    const notice = item.notice;
    const packetId = `${notice.sourceId}:${notice.noticeId}`;

    const parserCandidates = options.sidecar.articleAttributions
      .filter(
        (a) =>
          a.event.sourceId === notice.sourceId &&
          a.noticeId === notice.noticeId &&
          a.noticePosition === notice.position,
      )
      .map((a) => a.event);

    const mergedWinners = options.finalEvents.filter(
      (e) => e.game === notice.game,
    );

    const packet = buildAm2pModelPacket({
      packetId,
      game: notice.game,
      sourceId: notice.sourceId,
      noticeId: notice.noticeId,
      sourceUrl: notice.sourceUrl,
      title: notice.title,
      noticeText: notice.content,
      parserCandidates,
      mergedWinners,
    });

    const fingerprint = am2pCacheFingerprint({
      sourceId: packet.sourceId,
      noticeId: packet.noticeId,
      sourceUrl: packet.sourceUrl,
      title: packet.title,
      noticeText: packet.noticeText,
      parserCandidates: packet.parserCandidates,
      mergedWinners: packet.mergedWinners,
      promptHash,
    });

    const cached = cache.entries[fingerprint];
    if (cached) {
      cacheHits += 1;
      // M1: Suppress repeat alerting for already-reported unchanged notices
      if (cached.reportedAtUtc) {
        repeatSuppressed += 1;
        packets.push({
          packetId,
          sourceId: notice.sourceId,
          game: notice.game,
          noticeId: notice.noticeId,
          sourceUrl: notice.sourceUrl,
          cacheFingerprint: fingerprint,
          cacheHit: true,
          repeatSuppressed: true,
          dryRunSkipped: false,
          budgetSkipped: false,
          validation: null,
        });
        continue;
      }

      examinedCount += 1;
      const env = parseAm2pEnvelope(
        cached.rawContent,
        cached.finishReason,
        packetId,
      );
      const validation = validateAm2pEnvelope(
        env,
        {
          game: notice.game,
          sourceId: notice.sourceId,
          noticeId: notice.noticeId,
          sourceUrl: notice.sourceUrl,
          noticeTitle: notice.title,
          noticeText: notice.content,
          mergedWinners,
          nowUtc,
          updateAnchors,
          seenRunEventIds,
        },
        packetId,
      );
      cached.reportedAtUtc = nowUtc;
      passedDeterministicChecks += validation.counts.passedDeterministicChecks;
      needsAgentVerification += validation.counts.needsAgentVerification;
      flagOnly += validation.counts.flagOnly;
      rejected += validation.counts.rejected;
      unresolved += validation.counts.unresolved;
      packets.push({
        packetId,
        sourceId: notice.sourceId,
        game: notice.game,
        noticeId: notice.noticeId,
        sourceUrl: notice.sourceUrl,
        cacheFingerprint: fingerprint,
        cacheHit: true,
        repeatSuppressed: false,
        dryRunSkipped: false,
        budgetSkipped: false,
        validation,
      });
      continue;
    }

    if (mode === "dry-run") {
      dryRunSkipped += 1;
      packets.push({
        packetId,
        sourceId: notice.sourceId,
        game: notice.game,
        noticeId: notice.noticeId,
        sourceUrl: notice.sourceUrl,
        cacheFingerprint: fingerprint,
        cacheHit: false,
        repeatSuppressed: false,
        dryRunSkipped: true,
        budgetSkipped: false,
        validation: null,
      });
      continue;
    }

    const requestBody = buildAm2pDeepSeekRequest(packet);
    const userChars = JSON.stringify(packet).length;
    const worstCaseUsd = estimateWorstCasePeakUsd(
      AM2P_SYSTEM_PROMPT.length,
      userChars,
    );

    if (stoppedByBudget || peakUsd + worstCaseUsd > options.maxSpendUsd) {
      stoppedByBudget = true;
      budgetSkipped += 1;
      packets.push({
        packetId,
        sourceId: notice.sourceId,
        game: notice.game,
        noticeId: notice.noticeId,
        sourceUrl: notice.sourceUrl,
        cacheFingerprint: fingerprint,
        cacheHit: false,
        repeatSuppressed: false,
        dryRunSkipped: false,
        budgetSkipped: true,
        validation: null,
      });
      continue;
    }

    const allowRetry = peakUsd + worstCaseUsd * 2 <= options.maxSpendUsd;
    reservedPeakUsd += worstCaseUsd;
    examinedCount += 1;

    const outcome = await executeDeepSeekCall(
      requestBody,
      apiKey,
      allowRetry,
      transport,
      timeoutMs,
    );
    apiCalls += outcome.attempts;

    // H6b & H6c: Bill EVERY failed attempt at full worst-case reservation, AND bill
    // missing/partial usage at full worst-case reservation (never $0!).
    const failedChargeUsd = outcome.failedAttempts * worstCaseUsd;
    let callActualUsd = failedChargeUsd;
    let callPeakUsd = failedChargeUsd;
    let usageFallback = !outcome.ok || !outcome.usageComplete;

    if (outcome.ok) {
      if (outcome.usageComplete) {
        const cost = calcDeepSeekFlashCostUsd(
          outcome.cacheHitTokens!,
          outcome.cacheMissTokens!,
          outcome.completionTokens!,
          outcome.atUtc,
        );
        callActualUsd += cost.actualUsd;
        callPeakUsd += cost.peakUsd;
      } else {
        callActualUsd += worstCaseUsd;
        callPeakUsd += worstCaseUsd;
      }

      if (
        outcome.completionTokens !== null &&
        outcome.completionTokens > AM2P_MAX_OUTPUT_TOKENS
      ) {
        stoppedByBudget = true;
      }
    }

    actualUsd += callActualUsd;
    peakUsd += callPeakUsd;

    ledger.push({
      packetId,
      noticeId: notice.noticeId,
      promptHash,
      attempts: outcome.attempts,
      reservedPeakUsd: Number(worstCaseUsd.toFixed(8)),
      actualUsd: Number(callActualUsd.toFixed(8)),
      peakUsd: Number(callPeakUsd.toFixed(8)),
      usageFallback,
      finishReason: outcome.finishReason,
      completionTokens: outcome.completionTokens,
    });

    let validation: Am2pPacketValidationResult;
    if (!outcome.ok) {
      validation = validateAm2pEnvelope(
        {
          ok: false,
          disposition: "unresolved",
          code: "incomplete_response",
          detail: outcome.errorDetail ?? "DeepSeek transport error",
        },
        {
          game: notice.game,
          sourceId: notice.sourceId,
          noticeId: notice.noticeId,
          sourceUrl: notice.sourceUrl,
          noticeTitle: notice.title,
          noticeText: notice.content,
          mergedWinners,
          nowUtc,
          updateAnchors,
          seenRunEventIds,
        },
        packetId,
      );
    } else {
      if (outcome.finishReason === "stop" && outcome.rawContent) {
        cache.entries[fingerprint] = {
          fingerprint,
          cachedAtUtc: outcome.atUtc.toISOString(),
          reportedAtUtc: nowUtc,
          contentHash: notice.contentHash,
          finishReason: outcome.finishReason,
          rawContent: outcome.rawContent,
        };
        if (options.onCacheUpdate) await options.onCacheUpdate(cache);
      }

      const env = parseAm2pEnvelope(
        outcome.rawContent,
        outcome.finishReason,
        packetId,
      );
      validation = validateAm2pEnvelope(
        env,
        {
          game: notice.game,
          sourceId: notice.sourceId,
          noticeId: notice.noticeId,
          sourceUrl: notice.sourceUrl,
          noticeTitle: notice.title,
          noticeText: notice.content,
          mergedWinners,
          nowUtc,
          updateAnchors,
          seenRunEventIds,
        },
        packetId,
      );
    }

    passedDeterministicChecks += validation.counts.passedDeterministicChecks;
    needsAgentVerification += validation.counts.needsAgentVerification;
    flagOnly += validation.counts.flagOnly;
    rejected += validation.counts.rejected;
    unresolved += validation.counts.unresolved;

    packets.push({
      packetId,
      sourceId: notice.sourceId,
      game: notice.game,
      noticeId: notice.noticeId,
      sourceUrl: notice.sourceUrl,
      cacheFingerprint: fingerprint,
      cacheHit: false,
      repeatSuppressed: false,
      dryRunSkipped: false,
      budgetSkipped: false,
      validation,
    });
  }

  const report: Am2pShadowReport = {
    schemaVersion: 2,
    contractVersion: AM2P_CONTRACT_VERSION,
    domainContextVersion: AM2P_DOMAIN_CONTEXT_VERSION,
    promptHash,
    model: AM2P_MODEL,
    mode,
    generatedAtUtc: nowUtc,
    budget: {
      maxSpendUsd: options.maxSpendUsd,
      actualUsd: Number(actualUsd.toFixed(8)),
      peakUsd: Number(peakUsd.toFixed(8)),
      reservedPeakUsd: Number(reservedPeakUsd.toFixed(8)),
      stoppedByBudget,
    },
    totals: {
      noticesScanned,
      excludedNoDateSpans: excluded.length,
      noticesSelected: selected.length,
      examinedCount,
      cacheHits,
      repeatSuppressed,
      dryRunSkipped,
      budgetSkipped,
      apiCalls,
      passedDeterministicChecks,
      needsAgentVerification,
      flagOnly,
      rejected,
      unresolved,
    },
    excludedNotices: excluded,
    ledger,
    packets,
  };

  return { report, cache };
}

async function readJsonCapped(path: string): Promise<unknown> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    throw new Error(`Input file not found: ${path}`);
  }
  if (file.size > COVERAGE_LIMITS.inputBytes) {
    throw new Error(`Input exceeds ${COVERAGE_LIMITS.inputBytes} bytes: ${path}`);
  }
  return file.json();
}

async function loadCache(path: string): Promise<Am2pCacheFile> {
  const file = Bun.file(path);
  if (!(await file.exists())) return { schemaVersion: 2, entries: {} };
  try {
    const raw = (await file.json()) as Partial<Am2pCacheFile>;
    if (
      raw &&
      raw.schemaVersion === 2 &&
      raw.entries &&
      typeof raw.entries === "object"
    ) {
      return { schemaVersion: 2, entries: raw.entries };
    }
  } catch {
    // Ignore corrupt/old cache and rebuild cleanly.
  }
  return { schemaVersion: 2, entries: {} };
}

async function runCli(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    options: {
      sidecar: { type: "string", default: "tmp/editorial/event-evidence.v1.json" },
      events: { type: "string", default: "public/data/events.v1.json" },
      cache: { type: "string", default: "tmp/am2p/cache.v2.json" },
      "out-json": { type: "string", default: "tmp/am2p/report.v2.json" },
      "out-md": { type: "string", default: "tmp/am2p/report.md" },
      only: { type: "string" },
      notice: { type: "string" },
      "max-spend-usd": { type: "string", default: "0.50" },
      live: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });

  if (values.live && values["dry-run"]) {
    throw new Error("Pass either --live or --dry-run, not both");
  }
  const mode: "dry-run" | "live" = values.live ? "live" : "dry-run";
  const maxSpendUsd = Number(values["max-spend-usd"]);
  if (!Number.isFinite(maxSpendUsd) || maxSpendUsd <= 0) {
    throw new Error(`Invalid --max-spend-usd: ${values["max-spend-usd"]}`);
  }

  const outJsonPath = await assertShadowOutputPath(values["out-json"]!);
  const outMdPath = await assertShadowOutputPath(values["out-md"]!);
  const cachePath = await assertShadowOutputPath(values.cache!);

  const sidecar = EvidenceSidecar.parse(await readJsonCapped(values.sidecar!));
  const rawEvents = (await readJsonCapped(values.events!)) as
    | { events?: unknown }
    | unknown[];
  const finalEvents = z
    .array(GachaEvent)
    .max(COVERAGE_LIMITS.events)
    .parse(Array.isArray(rawEvents) ? rawEvents : rawEvents?.events);

  const initialCache = await loadCache(cachePath);
  const saveCache = async (updated: Am2pCacheFile) => {
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFile(cachePath, JSON.stringify(updated, null, 2) + "\n", "utf8");
  };

  const { report, cache } = await runShadowHarness({
    sidecar,
    finalEvents,
    cache: initialCache,
    mode,
    maxSpendUsd,
    apiKey: process.env.DEEPSEEK_API_KEY,
    onlySourceId: values.only,
    onlyNoticeId: values.notice,
    onCacheUpdate: mode === "live" ? saveCache : undefined,
  });

  await mkdir(dirname(outJsonPath), { recursive: true });
  await mkdir(dirname(outMdPath), { recursive: true });
  await writeFile(outJsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(outMdPath, renderAm2pMarkdownReport(report), "utf8");

  if (mode === "live") {
    await saveCache(cache);
  }

  console.log(
    `AM-2P ${mode}: scanned=${report.totals.noticesScanned} excluded=${report.totals.excludedNoDateSpans} selected=${report.totals.noticesSelected} examined=${report.totals.examinedCount} cacheHits=${report.totals.cacheHits} repeatSuppressed=${report.totals.repeatSuppressed} apiCalls=${report.totals.apiCalls} passed=${report.totals.passedDeterministicChecks} verify=${report.totals.needsAgentVerification} flagOnly=${report.totals.flagOnly} rejected=${report.totals.rejected} unresolved=${report.totals.unresolved}`,
  );
  console.log(`JSON report: ${outJsonPath}`);
  console.log(`MD report:   ${outMdPath}`);
}

if (import.meta.main) {
  await runCli();
}
