/**
 * AM-2P: Manual, report-only shadow validation harness.
 *
 * Defaults to `--dry-run` (zero paid API calls). Pass `--live` with `DEEPSEEK_API_KEY`
 * to run real DeepSeek Flash calls under a hard `--max-spend-usd` sequential cap.
 *
 * NEVER writes under `public/` or `data/reviewed/`.
 */
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  AM2P_CONTRACT_VERSION,
  AM2P_DOMAIN_CONTEXT_VERSION,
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
  parseAm2pEnvelope,
  renderAm2pMarkdownReport,
  validateAm2pEnvelope,
  type Am2pPacketValidationResult,
  type Am2pShadowReport,
} from "../src/editorial/am2p-validator.ts";
import { EvidenceSidecar, type ArticleNotice } from "../src/editorial/event-evidence.ts";
import { buildNoticeCoverage, COVERAGE_LIMITS } from "../src/editorial/notice-coverage.ts";
import { GachaEvent } from "../src/shared/schema.ts";
import { z } from "zod";

const DEEPSEEK_ENDPOINT = "https://api.deepseek.com/chat/completions";

export interface Am2pCacheEntry {
  fingerprint: string;
  cachedAtUtc: string;
  contentHash: string;
  finishReason: string | null;
  rawContent: string | null;
}

interface Am2pCacheFile {
  schemaVersion: 1;
  entries: Record<string, Am2pCacheEntry>;
}

function isForbiddenShadowTarget(candidatePath: string): boolean {
  const parts = candidatePath
    .split(/[\\/]/)
    .map((p) => p.toLowerCase())
    .filter(Boolean);
  if (parts.includes("public")) return true;
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === "data" && parts[i + 1] === "reviewed") return true;
  }
  return false;
}

/**
 * Hard write-path guard: refuses any path under `public/` or `data/reviewed/`,
 * checking both the raw resolved path and the deepest existing ancestor's realpath.
 */
export async function assertShadowOutputPath(rawPath: string): Promise<string> {
  const resolved = resolve(rawPath);
  if (isForbiddenShadowTarget(resolved)) {
    throw new Error(
      `AM-2P shadow output cannot target public/ or data/reviewed/: ${rawPath}`,
    );
  }
  let probe = dirname(resolved);
  while (true) {
    try {
      const real = await realpath(probe);
      if (isForbiddenShadowTarget(real)) {
        throw new Error(
          `AM-2P shadow output realpath cannot target public/ or data/reviewed/: ${rawPath}`,
        );
      }
      break;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("AM-2P shadow output")) {
        throw err;
      }
      const parent = dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }
  return resolved;
}

export interface SelectedNoticeItem {
  notice: ArticleNotice;
  spanCount: number;
  unmatchedSpanCount: number;
}

/**
 * Use C1a.1 (`buildNoticeCoverage`) as a deterministic pre-filter:
 * keep only notices that contain at least one recognized date span.
 */
export function selectShadowNotices(input: {
  sidecar: z.infer<typeof EvidenceSidecar>;
  finalEvents: GachaEvent[];
  onlySourceId?: string | undefined;
  onlyNoticeId?: string | undefined;
}): { noticesScanned: number; selected: SelectedNoticeItem[] } {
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

  for (const source of coverage.sources) {
    if (input.onlySourceId && source.sourceId !== input.onlySourceId) continue;
    for (const rec of source.notices) {
      if (input.onlyNoticeId && rec.noticeId !== input.onlyNoticeId) continue;
      noticesScanned += 1;
      if (rec.spans.length === 0) continue;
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

  return { noticesScanned, selected };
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
  if (!(await file.exists())) return { schemaVersion: 1, entries: {} };
  try {
    const raw = (await file.json()) as Partial<Am2pCacheFile>;
    if (raw && raw.schemaVersion === 1 && raw.entries && typeof raw.entries === "object") {
      return { schemaVersion: 1, entries: raw.entries };
    }
  } catch {
    // Ignore corrupt cache and rebuild cleanly.
  }
  return { schemaVersion: 1, entries: {} };
}

interface DeepSeekCallResult {
  finishReason: string | null;
  rawContent: string | null;
  cacheHitTokens: number;
  cacheMissTokens: number;
  completionTokens: number;
  atUtc: Date;
}

async function callDeepSeekFlash(
  body: Record<string, unknown>,
  apiKey: string,
  allowRetry: boolean,
): Promise<DeepSeekCallResult> {
  let lastError: Error | null = null;
  const maxAttempts = allowRetry ? 2 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(DEEPSEEK_ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });
      if (!resp.ok) {
        const err = new Error(`DeepSeek HTTP ${resp.status}`);
        if (resp.status >= 500 && attempt < maxAttempts) {
          lastError = err;
          continue;
        }
        throw err;
      }
      const json = (await resp.json()) as {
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
      };
      const choice = json.choices?.[0];
      const usage = json.usage ?? {};
      const hit = usage.prompt_cache_hit_tokens ?? 0;
      const miss =
        usage.prompt_cache_miss_tokens ??
        Math.max(0, (usage.prompt_tokens ?? 0) - hit);
      const completion = usage.completion_tokens ?? 0;
      return {
        finishReason: choice?.finish_reason ?? null,
        rawContent: choice?.message?.content ?? null,
        cacheHitTokens: hit,
        cacheMissTokens: miss,
        completionTokens: completion,
        atUtc: new Date(),
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt >= maxAttempts) throw lastError;
    }
  }
  throw lastError ?? new Error("DeepSeek call failed");
}

async function runCli(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    options: {
      sidecar: { type: "string", default: "tmp/editorial/event-evidence.v1.json" },
      events: { type: "string", default: "public/data/events.v1.json" },
      cache: { type: "string", default: "tmp/am2p/cache.v1.json" },
      "out-json": { type: "string", default: "tmp/am2p/report.v1.json" },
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

  const apiKey = process.env.DEEPSEEK_API_KEY?.trim() ?? "";
  if (mode === "live" && !apiKey) {
    throw new Error("--live requires DEEPSEEK_API_KEY in the environment");
  }

  const sidecar = EvidenceSidecar.parse(await readJsonCapped(values.sidecar!));
  const rawEvents = (await readJsonCapped(values.events!)) as
    | { events?: unknown }
    | unknown[];
  const finalEvents = z
    .array(GachaEvent)
    .max(COVERAGE_LIMITS.events)
    .parse(Array.isArray(rawEvents) ? rawEvents : rawEvents?.events);

  const { noticesScanned, selected } = selectShadowNotices({
    sidecar,
    finalEvents,
    onlySourceId: values.only,
    onlyNoticeId: values.notice,
  });

  const cache = await loadCache(cachePath);
  const promptHash = am2pPromptHash();
  const nowUtc = new Date().toISOString();

  let actualUsd = 0;
  let peakUsd = 0;
  let reservedPeakUsd = 0;
  let stoppedByBudget = false;
  let cacheHits = 0;
  let apiCalls = 0;
  let accepted = 0;
  let flagOnly = 0;
  let rejected = 0;
  let unresolved = 0;

  const packets: Am2pShadowReport["packets"] = [];

  for (const item of selected) {
    const notice = item.notice;
    const packetId = `${notice.sourceId}:${notice.noticeId}`;

    const parserCandidates = sidecar.articleAttributions
      .filter(
        (a) =>
          a.event.sourceId === notice.sourceId &&
          a.noticeId === notice.noticeId &&
          a.noticePosition === notice.position,
      )
      .map((a) => a.event);

    const mergedWinners = finalEvents.filter((e) => e.game === notice.game);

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
      title: packet.title,
      noticeText: packet.noticeText,
      parserCandidates: packet.parserCandidates,
      mergedWinners: packet.mergedWinners,
      promptHash,
    });

    const cached = cache.entries[fingerprint];
    if (cached) {
      cacheHits += 1;
      const env = parseAm2pEnvelope(cached.rawContent, cached.finishReason, packetId);
      const validation = validateAm2pEnvelope(
        env,
        {
          game: notice.game,
          sourceId: notice.sourceId,
          noticeId: notice.noticeId,
          sourceUrl: notice.sourceUrl,
          noticeText: notice.content,
          mergedWinners,
          nowUtc,
        },
        packetId,
      );
      accepted += validation.counts.accepted;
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
        dryRunSkipped: false,
        budgetSkipped: false,
        validation,
      });
      continue;
    }

    if (mode === "dry-run") {
      packets.push({
        packetId,
        sourceId: notice.sourceId,
        game: notice.game,
        noticeId: notice.noticeId,
        sourceUrl: notice.sourceUrl,
        cacheFingerprint: fingerprint,
        cacheHit: false,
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

    if (stoppedByBudget || peakUsd + worstCaseUsd > maxSpendUsd) {
      stoppedByBudget = true;
      packets.push({
        packetId,
        sourceId: notice.sourceId,
        game: notice.game,
        noticeId: notice.noticeId,
        sourceUrl: notice.sourceUrl,
        cacheFingerprint: fingerprint,
        cacheHit: false,
        dryRunSkipped: false,
        budgetSkipped: true,
        validation: null,
      });
      continue;
    }

    const allowRetry = peakUsd + worstCaseUsd * 2 <= maxSpendUsd;
    reservedPeakUsd += worstCaseUsd;
    apiCalls += 1;
    let validation: Am2pPacketValidationResult;
    try {
      const res = await callDeepSeekFlash(requestBody, apiKey, allowRetry);
      const cost = calcDeepSeekFlashCostUsd(
        res.cacheHitTokens,
        res.cacheMissTokens,
        res.completionTokens,
        res.atUtc,
      );
      actualUsd += cost.actualUsd;
      peakUsd += cost.peakUsd;

      if (res.finishReason === "stop" && res.rawContent) {
        cache.entries[fingerprint] = {
          fingerprint,
          cachedAtUtc: res.atUtc.toISOString(),
          contentHash: notice.contentHash,
          finishReason: res.finishReason,
          rawContent: res.rawContent,
        };
      }

      const env = parseAm2pEnvelope(res.rawContent, res.finishReason, packetId);
      validation = validateAm2pEnvelope(
        env,
        {
          game: notice.game,
          sourceId: notice.sourceId,
          noticeId: notice.noticeId,
          sourceUrl: notice.sourceUrl,
          noticeText: notice.content,
          mergedWinners,
          nowUtc,
        },
        packetId,
      );
    } catch (err) {
      // Conservatively charge worst-case peak cost on transport failure so retries/errors cannot exceed cap.
      peakUsd += worstCaseUsd;
      validation = validateAm2pEnvelope(
        {
          ok: false,
          disposition: "unresolved",
          code: "incomplete_response",
          detail: err instanceof Error ? err.message : String(err),
        },
        {
          game: notice.game,
          sourceId: notice.sourceId,
          noticeId: notice.noticeId,
          sourceUrl: notice.sourceUrl,
          noticeText: notice.content,
          mergedWinners,
          nowUtc,
        },
        packetId,
      );
    }

    accepted += validation.counts.accepted;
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
      dryRunSkipped: false,
      budgetSkipped: false,
      validation,
    });
  }

  const report: Am2pShadowReport = {
    schemaVersion: 1,
    contractVersion: AM2P_CONTRACT_VERSION,
    domainContextVersion: AM2P_DOMAIN_CONTEXT_VERSION,
    promptHash,
    model: AM2P_MODEL,
    mode,
    generatedAtUtc: nowUtc,
    budget: {
      maxSpendUsd,
      actualUsd: Number(actualUsd.toFixed(8)),
      peakUsd: Number(peakUsd.toFixed(8)),
      reservedPeakUsd: Number(reservedPeakUsd.toFixed(8)),
      stoppedByBudget,
    },
    totals: {
      noticesScanned,
      noticesSelected: selected.length,
      cacheHits,
      apiCalls,
      accepted,
      flagOnly,
      rejected,
      unresolved,
    },
    packets,
  };

  await mkdir(dirname(outJsonPath), { recursive: true });
  await mkdir(dirname(outMdPath), { recursive: true });
  await writeFile(outJsonPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(outMdPath, renderAm2pMarkdownReport(report), "utf8");

  if (mode === "live") {
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFile(cachePath, JSON.stringify(cache, null, 2) + "\n", "utf8");
  }

  console.log(
    `AM-2P ${mode}: scanned=${noticesScanned} selected=${selected.length} cacheHits=${cacheHits} apiCalls=${apiCalls} accepted=${accepted} flagOnly=${flagOnly} rejected=${rejected} unresolved=${unresolved}`,
  );
  console.log(`JSON report: ${outJsonPath}`);
  console.log(`MD report:   ${outMdPath}`);
}

if (import.meta.main) {
  await runCli();
}
