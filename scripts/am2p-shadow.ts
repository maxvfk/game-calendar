/**
 * AM-2P: Manual, report-only shadow validation harness.
 *
 * Defaults to `--dry-run` (zero paid API calls).
 * Supports `--init-baseline` (unpaid) to pin current notice hashes so subsequent
 * runs examine only new or changed notices.
 * Pass `--live` with `DEEPSEEK_API_KEY` to run real DeepSeek Flash calls under
 * hard per-run (`--max-spend-usd`) and cumulative (`--max-cumulative-usd`) caps
 * backed by an append-only pre-call reservation ledger (`tmp/am2p/ledger.jsonl`),
 * an exclusive run lock (`tmp/am2p/am2p.lock`), and unique per-run directories.
 *
 * Output allowlist: inside the repository, writes are permitted ONLY under
 * `tmp/am2p/`; outside the repository, ONLY under `os.tmpdir()`. Symlinks,
 * hard links (`nlink > 1`), and non-regular files are refused, and writes use
 * atomic temp-file + rename.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  appendFile,
  lstat,
  mkdir,
  open,
  realpath,
  rename,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  AM2P_CONTRACT_VERSION,
  AM2P_DOMAIN_CONTEXT_VERSION,
  AM2P_MAX_OUTPUT_TOKENS,
  AM2P_MODEL,
  AM2P_SYSTEM_PROMPT,
  AM2P_WORST_CASE_OUTPUT_TOKENS,
  am2pCacheFingerprint,
  am2pPromptHash,
  buildAm2pDeepSeekRequest,
  buildAm2pModelPacket,
  calcDeepSeekFlashCostUsd,
  estimateWorstCasePeakUsd,
  normalizeNoticeTextForCache,
} from "../src/editorial/am2p-contract.ts";
import {
  AM2P_VALIDATOR_VERSION,
  deriveUpdateAnchors,
  parseAm2pEnvelope,
  renderAm2pMarkdownReport,
  validateAm2pEnvelope,
  type Am2pCallLedgerEntry,
  type Am2pPacketValidationResult,
  type Am2pShadowReport,
  type Am2pUpdateAnchor,
} from "../src/editorial/am2p-validator.ts";
import { EvidenceSidecar, type ArticleNotice } from "../src/editorial/event-evidence.ts";
import { buildNoticeCoverage, COVERAGE_LIMITS } from "../src/editorial/notice-coverage.ts";
import { GachaEvent, type GameId } from "../src/shared/schema.ts";

const DEEPSEEK_ENDPOINT = "https://api.deepseek.com/chat/completions";
const DEFAULT_TIMEOUT_MS = 120_000;

export interface Am2pCacheEntry {
  fingerprint: string;
  cachedAtUtc: string;
  contentHash: string;
  finishReason: string | null;
  rawContent: string | null;
  /** B2: Keys `(fingerprint, validatorVersion, anchorsDigest)` already durably reported. */
  reportedKeys: string[];
}

export interface Am2pCacheFile {
  schemaVersion: 3;
  entries: Record<string, Am2pCacheEntry>;
}

export interface Am2pBaselineEntry {
  sourceId: string;
  game: GameId;
  noticeId: string;
  normalizedHash: string;
}

export interface Am2pBaselineFile {
  schemaVersion: 1;
  createdAtUtc: string;
  entries: Record<string, Am2pBaselineEntry>;
}

export type Am2pDurableLedgerRecord =
  | {
      type: "reservation";
      callId: string;
      runId: string;
      packetId: string;
      noticeId: string;
      reservedPeakUsd: number;
      atUtc: string;
    }
  | {
      type: "settlement";
      callId: string;
      runId: string;
      packetId: string;
      noticeId: string;
      attempts: number;
      actualUsd: number;
      peakUsd: number;
      usageFallback: boolean;
      finishReason: string | null;
      completionTokens: number | null;
      atUtc: string;
    };

export interface PendingReportMark {
  fingerprint: string;
  reportedKey: string;
}

function isInsideDir(target: string, dir: string): boolean {
  const rel = relative(dir, target);
  const norm = rel.replace(/\\/g, "/");
  return norm === "" || (!norm.startsWith("../") && norm !== ".." && !isAbsolute(rel));
}

function isAllowedInRepo(resolvedTarget: string, resolvedRepoRoot: string): boolean {
  const rel = relative(resolvedRepoRoot, resolvedTarget);
  const normRel = rel.replace(/\\/g, "/").toLowerCase();
  return normRel === "tmp/am2p" || normRel.startsWith("tmp/am2p/");
}

/**
 * R5 / M6: Strict allowlist output guard + `lstat` symlink, hard-link (`nlink > 1`),
 * and non-regular file check.
 * - Inside `repoRoot`: ONLY `tmp/am2p/...` is permitted.
 * - Outside `repoRoot`: ONLY `os.tmpdir()` is permitted (refuses sibling clones).
 */
export async function assertShadowOutputPath(
  rawPath: string,
  repoRoot: string = process.cwd(),
  lstatFn: (
    p: string,
  ) => Promise<{
    isSymbolicLink(): boolean;
    isFile(): boolean;
    nlink: number;
  }> = lstat,
): Promise<string> {
  const resolvedRoot = resolve(repoRoot);
  let realRoot = resolvedRoot;
  try {
    realRoot = await realpath(resolvedRoot);
  } catch {
    // Keep resolvedRoot if unavailable
  }

  const resolvedTmp = resolve(tmpdir());
  let realTmp = resolvedTmp;
  try {
    realTmp = await realpath(resolvedTmp);
  } catch {
    // Keep resolvedTmp if unavailable
  }

  const isAllowed = (candidate: string, root: string, tmp: string): boolean => {
    if (isInsideDir(candidate, root)) {
      return isAllowedInRepo(candidate, root);
    }
    return isInsideDir(candidate, tmp);
  };

  const resolvedTarget = resolve(resolvedRoot, rawPath);
  if (
    !isAllowed(resolvedTarget, resolvedRoot, resolvedTmp) ||
    !isAllowed(resolvedTarget, realRoot, realTmp)
  ) {
    throw new Error(
      `AM-2P shadow output must stay inside tmp/am2p/ (or OS temp dir): ${rawPath}`,
    );
  }

  // Reject existing symlinks, non-regular files, and hard links (nlink > 1)
  try {
    const st = await lstatFn(resolvedTarget);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(
        `AM-2P shadow output refuses symlinks and non-regular files: ${rawPath}`,
      );
    }
    if (st.nlink > 1) {
      throw new Error(
        `AM-2P shadow output refuses hard-linked files (nlink=${st.nlink}): ${rawPath}`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("AM-2P shadow output")) {
      throw err;
    }
    // ENOENT is expected for new files
  }

  // Verify the deepest existing ancestor's realpath also stays inside the allowlist
  let probe = dirname(resolvedTarget);
  while (true) {
    try {
      const realProbe = await realpath(probe);
      const projected = resolve(realProbe, relative(probe, resolvedTarget));
      if (!isAllowed(projected, realRoot, realTmp)) {
        throw new Error(
          `AM-2P shadow output ancestor symlink escapes allowlist: ${rawPath}`,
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

  return resolvedTarget;
}

/**
 * R5: Atomic write via exclusive temp file (`wx`) + rename so hard-linked targets
 * are never overwritten in place and partial writes cannot corrupt files.
 */
export async function writeFileAtomic(
  targetPath: string,
  content: string,
  repoRoot: string = process.cwd(),
): Promise<void> {
  const safePath = await assertShadowOutputPath(targetPath, repoRoot);
  await mkdir(dirname(safePath), { recursive: true });
  const tempPath = `${safePath}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
  const handle = await open(tempPath, "wx");
  try {
    await handle.writeFile(content, "utf8");
  } finally {
    await handle.close();
  }
  await rename(tempPath, safePath);
}

/**
 * L5: Exclusive run lock using `open(..., "wx")` so concurrent AM-2P runs cannot
 * double-spend against the cap or race on cache updates.
 */
export async function acquireShadowLock(
  lockPath: string,
  repoRoot: string = process.cwd(),
): Promise<() => Promise<void>> {
  const safeLock = await assertShadowOutputPath(lockPath, repoRoot);
  await mkdir(dirname(safeLock), { recursive: true });
  let handle;
  try {
    handle = await open(safeLock, "wx");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EEXIST") {
      throw new Error(
        `AM-2P run lock already held (concurrent run or stale lock): ${safeLock}`,
      );
    }
    throw err;
  }
  try {
    await handle.writeFile(
      JSON.stringify({ pid: process.pid, startedAtUtc: new Date().toISOString() }) +
        "\n",
      "utf8",
    );
  } finally {
    await handle.close();
  }
  return async () => {
    await unlink(safeLock).catch(() => {});
  };
}

export function normalizedNoticeHash(notice: Pick<ArticleNotice, "title" | "content">): string {
  return createHash("sha256")
    .update(normalizeNoticeTextForCache(`${notice.title}\n${notice.content}`))
    .digest("hex");
}

export function buildShadowBaseline(
  sidecar: z.infer<typeof EvidenceSidecar>,
  nowUtc: string = new Date().toISOString(),
): Am2pBaselineFile {
  const entries: Record<string, Am2pBaselineEntry> = {};
  for (const n of sidecar.notices) {
    const key = `${n.sourceId}::${n.noticeId}`;
    entries[key] = {
      sourceId: n.sourceId,
      game: n.game,
      noticeId: n.noticeId,
      normalizedHash: normalizedNoticeHash(n),
    };
  }
  return { schemaVersion: 1, createdAtUtc: nowUtc, entries };
}

export function computeAnchorsDigest(
  anchors: Record<string, Am2pUpdateAnchor>,
): string {
  const sorted = Object.keys(anchors)
    .sort()
    .map((k) => [k, anchors[k]!.startsAt, anchors[k]!.precision]);
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex").slice(0, 16);
}

export function computeReportedKey(
  fingerprint: string,
  validatorVersion: string,
  anchorsDigest: string,
): string {
  return createHash("sha256")
    .update(JSON.stringify([fingerprint, validatorVersion, anchorsDigest]))
    .digest("hex")
    .slice(0, 24);
}

/**
 * B2: Mark reported keys on cache entries ONLY after report files have been durably written.
 */
export function commitReportedMarks(
  cache: Am2pCacheFile,
  marks: ReadonlyArray<PendingReportMark>,
): Am2pCacheFile {
  const next: Am2pCacheFile = {
    schemaVersion: 3,
    entries: { ...cache.entries },
  };
  for (const m of marks) {
    const entry = next.entries[m.fingerprint];
    if (!entry) continue;
    if (!entry.reportedKeys.includes(m.reportedKey)) {
      next.entries[m.fingerprint] = {
        ...entry,
        reportedKeys: [...entry.reportedKeys, m.reportedKey],
      };
    }
  }
  return next;
}

/**
 * M2: Compute cumulative peak spend across all runs from append-only ledger records.
 * Any reservation without a matching settlement (e.g. process crash mid-call) is
 * conservatively counted at its full `reservedPeakUsd`.
 */
export function computeCumulativePeakUsd(
  records: ReadonlyArray<Am2pDurableLedgerRecord>,
): number {
  const unsettled = new Map<string, number>();
  let settledTotal = 0;
  for (const rec of records) {
    if (rec.type === "reservation") {
      unsettled.set(rec.callId, rec.reservedPeakUsd);
    } else if (rec.type === "settlement") {
      unsettled.delete(rec.callId);
      settledTotal += rec.peakUsd;
    }
  }
  let pendingTotal = 0;
  for (const val of unsettled.values()) pendingTotal += val;
  return Number((settledTotal + pendingTotal).toFixed(8));
}

export async function loadDurableLedger(
  ledgerPath: string,
): Promise<Am2pDurableLedgerRecord[]> {
  const file = Bun.file(ledgerPath);
  if (!(await file.exists())) return [];
  const text = await file.text();
  const records: Am2pDurableLedgerRecord[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as Am2pDurableLedgerRecord;
      if (parsed && (parsed.type === "reservation" || parsed.type === "settlement")) {
        records.push(parsed);
      }
    } catch {
      // Ignore trailing truncated line on crash
    }
  }
  return records;
}

export async function appendDurableLedgerRecord(
  ledgerPath: string,
  record: Am2pDurableLedgerRecord,
  repoRoot: string = process.cwd(),
): Promise<void> {
  const safePath = await assertShadowOutputPath(ledgerPath, repoRoot);
  await mkdir(dirname(safePath), { recursive: true });
  await appendFile(safePath, JSON.stringify(record) + "\n", "utf8");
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
  reason: "no_date_spans" | "unchanged_baseline";
}

/**
 * Use C1a.1 (`buildNoticeCoverage`) as a deterministic date-bearing pre-filter,
 * optionally gated against a persisted unpaid baseline so only new or changed
 * notices are selected (M1).
 */
export function selectShadowNotices(input: {
  sidecar: z.infer<typeof EvidenceSidecar>;
  finalEvents: GachaEvent[];
  baseline?: Am2pBaselineFile | null | undefined;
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

      // M1 baseline gate: skip unchanged notices unless explicitly targeted via --notice
      if (input.baseline && !input.onlyNoticeId) {
        const baseEntry = input.baseline.entries[`${notice.sourceId}::${notice.noticeId}`];
        if (baseEntry && baseEntry.normalizedHash === normalizedNoticeHash(notice)) {
          excluded.push({
            sourceId: rec.sourceId,
            game: rec.game,
            noticeId: rec.noticeId,
            reason: "unchanged_baseline",
          });
          continue;
        }
      }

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

export interface RetainedPacketArtifact {
  packetId: string;
  packet: ReturnType<typeof buildAm2pModelPacket>;
  finishReason: string | null;
  rawContent: string | null;
  errorDetail: string | null;
  validation: Am2pPacketValidationResult;
}

export interface RunShadowHarnessOptions {
  sidecar: z.infer<typeof EvidenceSidecar>;
  finalEvents: GachaEvent[];
  cache: Am2pCacheFile;
  baseline?: Am2pBaselineFile | null | undefined;
  priorLedgerRecords?: ReadonlyArray<Am2pDurableLedgerRecord> | undefined;
  mode: "dry-run" | "live";
  maxSpendUsd: number;
  maxCumulativeUsd?: number | undefined;
  apiKey?: string | undefined;
  onlySourceId?: string | undefined;
  onlyNoticeId?: string | undefined;
  nowUtc?: string | undefined;
  runId?: string | undefined;
  runDir?: string | undefined;
  timeoutMs?: number | undefined;
  transport?: Am2pTransport | undefined;
  onCacheUpdate?: ((cache: Am2pCacheFile) => Promise<void> | void) | undefined;
  onLedgerRecord?:
    | ((record: Am2pDurableLedgerRecord) => Promise<void> | void)
    | undefined;
  onPacketArtifact?:
    | ((artifact: RetainedPacketArtifact) => Promise<void> | void)
    | undefined;
}

/**
 * Pure-orchestration entry point with injectable transport, baseline, ledger, and
 * deferred post-write report marking (B1, B2, M1, M2, R2, R4).
 */
export async function runShadowHarness(
  options: RunShadowHarnessOptions,
): Promise<{
  report: Am2pShadowReport;
  cache: Am2pCacheFile;
  pendingReportMarks: PendingReportMark[];
}> {
  const mode = options.mode;
  const apiKey = options.apiKey?.trim() ?? "";
  if (mode === "live" && !apiKey) {
    throw new Error("--live requires DEEPSEEK_API_KEY in the environment");
  }
  const transport = options.transport ?? defaultDeepSeekTransport;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const nowUtc = options.nowUtc ?? new Date().toISOString();
  const runId = options.runId ?? `run-${nowUtc.replace(/[:.]/g, "-")}`;
  const promptHash = am2pPromptHash();
  const maxCumulativeUsd = options.maxCumulativeUsd ?? options.maxSpendUsd;
  const priorCumulativePeakUsd = computeCumulativePeakUsd(
    options.priorLedgerRecords ?? [],
  );

  const cache: Am2pCacheFile = {
    schemaVersion: 3,
    entries: { ...options.cache.entries },
  };

  const { noticesScanned, selected, excluded } = selectShadowNotices({
    sidecar: options.sidecar,
    finalEvents: options.finalEvents,
    baseline: options.baseline,
    onlySourceId: options.onlySourceId,
    onlyNoticeId: options.onlyNoticeId,
  });

  const updateAnchors = deriveUpdateAnchors(options.sidecar.notices);
  const anchorsDigest = computeAnchorsDigest(updateAnchors);
  const seenRunDrafts: GachaEvent[] = [];
  const pendingReportMarks: PendingReportMark[] = [];

  let actualUsd = 0;
  let peakUsd = 0;
  let reservedPeakUsd = 0;
  let stoppedByBudget = false;
  let examinedCount = 0;
  let cacheHits = 0;
  let previouslyReportedCount = 0;
  let newAlertPackets = 0;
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

    const allGameWinners = options.finalEvents.filter(
      (e) => e.game === notice.game,
    );

    // R2: packet and fingerprint share the exact same relevant-winner set
    const packet = buildAm2pModelPacket({
      packetId,
      game: notice.game,
      sourceId: notice.sourceId,
      noticeId: notice.noticeId,
      sourceUrl: notice.sourceUrl,
      title: notice.title,
      noticeText: notice.content,
      parserCandidates,
      mergedWinners: allGameWinners,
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

    const reportedKey = computeReportedKey(
      fingerprint,
      AM2P_VALIDATOR_VERSION,
      anchorsDigest,
    );

    const cached = cache.entries[fingerprint];
    if (cached) {
      cacheHits += 1;
      examinedCount += 1;
      // B2: ALWAYS re-validate every cached response (offline & free) so findings
      // are never lost on crashes and newly available anchors/validator fixes take effect!
      const previouslyReported = cached.reportedKeys.includes(reportedKey);
      if (previouslyReported) previouslyReportedCount += 1;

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
          parserCandidates,
          mergedWinners: allGameWinners,
          nowUtc,
          updateAnchors,
          seenRunDrafts,
        },
        packetId,
      );

      if (!previouslyReported) {
        pendingReportMarks.push({ fingerprint, reportedKey });
        if (
          validation.envelopeError !== null ||
          validation.findings.length > 0
        ) {
          newAlertPackets += 1;
        }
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
        cacheHit: true,
        previouslyReported,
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
        previouslyReported: false,
        dryRunSkipped: true,
        budgetSkipped: false,
        validation: null,
      });
      continue;
    }

    const requestBody = buildAm2pDeepSeekRequest(packet);
    const userChars = JSON.stringify(packet).length;
    // B1: Reserve against the full documented 384K output ceiling so even a 2x or 384K call fits
    const worstCaseUsd = estimateWorstCasePeakUsd(
      AM2P_SYSTEM_PROMPT.length,
      userChars,
      AM2P_WORST_CASE_OUTPUT_TOKENS,
    );

    const fitsRunCap = peakUsd + worstCaseUsd <= options.maxSpendUsd;
    const fitsCumulativeCap =
      priorCumulativePeakUsd + peakUsd + worstCaseUsd <= maxCumulativeUsd;

    if (stoppedByBudget || !fitsRunCap || !fitsCumulativeCap) {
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
        previouslyReported: false,
        dryRunSkipped: false,
        budgetSkipped: true,
        validation: null,
      });
      continue;
    }

    const allowRetry =
      peakUsd + worstCaseUsd * 2 <= options.maxSpendUsd &&
      priorCumulativePeakUsd + peakUsd + worstCaseUsd * 2 <= maxCumulativeUsd;

    const callId = `${runId}:${packetId}:${randomUUID().slice(0, 8)}`;
    // F09: Reserve worst-case peak for ALL permitted attempts (2x when allowRetry is enabled)
    // so a crash during the retry attempt cannot under-count committed budget on replay.
    const maxCallPeakUsd = allowRetry ? worstCaseUsd * 2 : worstCaseUsd;
    reservedPeakUsd += maxCallPeakUsd;
    examinedCount += 1;

    // M2: Append pre-call reservation to durable ledger BEFORE invoking network transport
    if (options.onLedgerRecord) {
      await options.onLedgerRecord({
        type: "reservation",
        callId,
        runId,
        packetId,
        noticeId: notice.noticeId,
        reservedPeakUsd: Number(maxCallPeakUsd.toFixed(8)),
        atUtc: new Date().toISOString(),
      });
    }

    const outcome = await executeDeepSeekCall(
      requestBody,
      apiKey,
      allowRetry,
      transport,
      timeoutMs,
    );
    apiCalls += outcome.attempts;

    const failedChargeUsd = outcome.failedAttempts * worstCaseUsd;
    let callActualUsd = failedChargeUsd;
    let callPeakUsd = failedChargeUsd;
    const usageFallback = !outcome.ok || !outcome.usageComplete;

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

    // M2: Append post-call settlement to durable ledger
    if (options.onLedgerRecord) {
      await options.onLedgerRecord({
        type: "settlement",
        callId,
        runId,
        packetId,
        noticeId: notice.noticeId,
        attempts: outcome.attempts,
        actualUsd: Number(callActualUsd.toFixed(8)),
        peakUsd: Number(callPeakUsd.toFixed(8)),
        usageFallback,
        finishReason: outcome.finishReason,
        completionTokens: outcome.completionTokens,
        atUtc: outcome.atUtc.toISOString(),
      });
    }

    ledger.push({
      packetId,
      noticeId: notice.noticeId,
      promptHash,
      attempts: outcome.attempts,
      reservedPeakUsd: Number(maxCallPeakUsd.toFixed(8)),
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
          parserCandidates,
          mergedWinners: allGameWinners,
          nowUtc,
          updateAnchors,
          seenRunDrafts,
        },
        packetId,
      );
    } else {
      if (outcome.finishReason === "stop" && outcome.rawContent) {
        // B2: Save cached response with EMPTY `reportedKeys` — `reportedKey` is
        // committed ONLY after report files are durably written to disk!
        cache.entries[fingerprint] = {
          fingerprint,
          cachedAtUtc: outcome.atUtc.toISOString(),
          contentHash: notice.contentHash,
          finishReason: outcome.finishReason,
          rawContent: outcome.rawContent,
          reportedKeys: [],
        };
        pendingReportMarks.push({ fingerprint, reportedKey });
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
          parserCandidates,
          mergedWinners: allGameWinners,
          nowUtc,
          updateAnchors,
          seenRunDrafts,
        },
        packetId,
      );
    }

    if (validation.envelopeError !== null || validation.findings.length > 0) {
      newAlertPackets += 1;
    }

    // M2: Retain packet input, raw response, and validation output (even on failures/truncations)
    if (options.onPacketArtifact) {
      await options.onPacketArtifact({
        packetId,
        packet,
        finishReason: outcome.finishReason,
        rawContent: outcome.rawContent,
        errorDetail: outcome.errorDetail,
        validation,
      });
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
      previouslyReported: false,
      dryRunSkipped: false,
      budgetSkipped: false,
      validation,
    });
  }

  const excludedNoDate = excluded.filter((e) => e.reason === "no_date_spans").length;
  const unchangedBaselineSkipped = excluded.filter(
    (e) => e.reason === "unchanged_baseline",
  ).length;

  const report: Am2pShadowReport = {
    schemaVersion: 2,
    contractVersion: AM2P_CONTRACT_VERSION,
    domainContextVersion: AM2P_DOMAIN_CONTEXT_VERSION,
    validatorVersion: AM2P_VALIDATOR_VERSION,
    promptHash,
    model: AM2P_MODEL,
    mode,
    generatedAtUtc: nowUtc,
    ...(options.runDir ? { runDir: options.runDir } : {}),
    budget: {
      maxSpendUsd: options.maxSpendUsd,
      maxCumulativeUsd,
      priorCumulativePeakUsd: Number(priorCumulativePeakUsd.toFixed(8)),
      cumulativePeakUsd: Number((priorCumulativePeakUsd + peakUsd).toFixed(8)),
      actualUsd: Number(actualUsd.toFixed(8)),
      peakUsd: Number(peakUsd.toFixed(8)),
      reservedPeakUsd: Number(reservedPeakUsd.toFixed(8)),
      stoppedByBudget,
    },
    totals: {
      noticesScanned,
      excludedNoDateSpans: excludedNoDate,
      unchangedBaselineSkipped,
      noticesSelected: selected.length,
      examinedCount,
      cacheHits,
      previouslyReportedCount,
      newAlertPackets,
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

  return { report, cache, pendingReportMarks };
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
  if (!(await file.exists())) return { schemaVersion: 3, entries: {} };
  try {
    const raw = (await file.json()) as Partial<Am2pCacheFile>;
    if (
      raw &&
      raw.schemaVersion === 3 &&
      raw.entries &&
      typeof raw.entries === "object"
    ) {
      return { schemaVersion: 3, entries: raw.entries };
    }
  } catch {
    // Ignore corrupt/old cache and rebuild cleanly.
  }
  return { schemaVersion: 3, entries: {} };
}

async function loadBaseline(path: string): Promise<Am2pBaselineFile | null> {
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  const raw = (await file.json()) as Partial<Am2pBaselineFile>;
  if (
    raw &&
    raw.schemaVersion === 1 &&
    raw.entries &&
    typeof raw.entries === "object"
  ) {
    return raw as Am2pBaselineFile;
  }
  throw new Error(`Invalid AM-2P baseline file: ${path}`);
}

async function runCli(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    options: {
      sidecar: { type: "string", default: "tmp/editorial/event-evidence.v1.json" },
      events: { type: "string", default: "public/data/events.v1.json" },
      cache: { type: "string", default: "tmp/am2p/cache.v3.json" },
      baseline: { type: "string", default: "tmp/am2p/baseline.v1.json" },
      ledger: { type: "string", default: "tmp/am2p/ledger.jsonl" },
      lock: { type: "string", default: "tmp/am2p/am2p.lock" },
      "run-dir": { type: "string" },
      "out-json": { type: "string" },
      "out-md": { type: "string" },
      only: { type: "string" },
      notice: { type: "string" },
      "max-spend-usd": { type: "string", default: "0.50" },
      "max-cumulative-usd": { type: "string" },
      "init-baseline": { type: "boolean", default: false },
      live: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });

  if (values.live && values["dry-run"]) {
    throw new Error("Pass either --live or --dry-run, not both");
  }
  if (values["init-baseline"] && values.live) {
    throw new Error("--init-baseline is unpaid and cannot be combined with --live");
  }

  const sidecar = EvidenceSidecar.parse(await readJsonCapped(values.sidecar!));

  // M1: Unpaid baseline initialization (zero API calls)
  if (values["init-baseline"]) {
    const baselinePath = await assertShadowOutputPath(values.baseline!);
    const baseline = buildShadowBaseline(sidecar);
    await writeFileAtomic(baselinePath, JSON.stringify(baseline, null, 2) + "\n");
    console.log(
      `AM-2P baseline initialized (${Object.keys(baseline.entries).length} notices, 0 API calls): ${baselinePath}`,
    );
    return;
  }

  const mode: "dry-run" | "live" = values.live ? "live" : "dry-run";
  const maxSpendUsd = Number(values["max-spend-usd"]);
  if (!Number.isFinite(maxSpendUsd) || maxSpendUsd <= 0) {
    throw new Error(`Invalid --max-spend-usd: ${values["max-spend-usd"]}`);
  }
  const maxCumulativeUsd = values["max-cumulative-usd"]
    ? Number(values["max-cumulative-usd"])
    : maxSpendUsd;
  if (!Number.isFinite(maxCumulativeUsd) || maxCumulativeUsd <= 0) {
    throw new Error(
      `Invalid --max-cumulative-usd: ${values["max-cumulative-usd"]}`,
    );
  }

  const now = new Date();
  const runId = `${now.toISOString().replace(/[:.]/g, "-")}-${process.pid}`;
  const runDir = values["run-dir"] ?? `tmp/am2p/runs/${runId}`;
  const outJsonPath = await assertShadowOutputPath(
    values["out-json"] ?? join(runDir, "report.v2.json"),
  );
  const outMdPath = await assertShadowOutputPath(
    values["out-md"] ?? join(runDir, "report.md"),
  );
  const cachePath = await assertShadowOutputPath(values.cache!);
  const ledgerPath = await assertShadowOutputPath(values.ledger!);
  const baselinePath = await assertShadowOutputPath(values.baseline!);
  const lockPath = await assertShadowOutputPath(values.lock!);

  const rawEvents = (await readJsonCapped(values.events!)) as
    | { events?: unknown }
    | unknown[];
  const finalEvents = z
    .array(GachaEvent)
    .max(COVERAGE_LIMITS.events)
    .parse(Array.isArray(rawEvents) ? rawEvents : rawEvents?.events);

  // L5: Hold exclusive run lock across the entire run
  const releaseLock = await acquireShadowLock(lockPath);
  try {
    const initialCache = await loadCache(cachePath);
    const baseline = await loadBaseline(baselinePath);
    const priorLedger = await loadDurableLedger(ledgerPath);

    const saveCache = async (updated: Am2pCacheFile) => {
      await writeFileAtomic(cachePath, JSON.stringify(updated, null, 2) + "\n");
    };

    const { report, cache, pendingReportMarks } = await runShadowHarness({
      sidecar,
      finalEvents,
      cache: initialCache,
      baseline,
      priorLedgerRecords: priorLedger,
      mode,
      maxSpendUsd,
      maxCumulativeUsd,
      apiKey: process.env.DEEPSEEK_API_KEY,
      onlySourceId: values.only,
      onlyNoticeId: values.notice,
      nowUtc: now.toISOString(),
      runId,
      runDir,
      onCacheUpdate: mode === "live" ? saveCache : undefined,
      onLedgerRecord:
        mode === "live"
          ? async (rec) => appendDurableLedgerRecord(ledgerPath, rec)
          : undefined,
      onPacketArtifact:
        mode === "live"
          ? async (artifact) => {
              const safeName = artifact.packetId.replace(/[^a-zA-Z0-9._-]+/g, "_");
              const artifactPath = join(runDir, "artifacts", `${safeName}.json`);
              await writeFileAtomic(
                artifactPath,
                JSON.stringify(artifact, null, 2) + "\n",
              );
            }
          : undefined,
    });

    // Write durable per-run report files FIRST (atomic temp + rename)
    await writeFileAtomic(outJsonPath, JSON.stringify(report, null, 2) + "\n");
    await writeFileAtomic(outMdPath, renderAm2pMarkdownReport(report));

    // B2: Commit `reportedKeys` ONLY after the report files are durably on disk!
    if (pendingReportMarks.length > 0) {
      const committedCache = commitReportedMarks(cache, pendingReportMarks);
      await saveCache(committedCache);
    }

    console.log(
      `AM-2P ${mode}: scanned=${report.totals.noticesScanned} excludedNoDate=${report.totals.excludedNoDateSpans} unchangedBase=${report.totals.unchangedBaselineSkipped} selected=${report.totals.noticesSelected} examined=${report.totals.examinedCount} newAlerts=${report.totals.newAlertPackets} prevReported=${report.totals.previouslyReportedCount} apiCalls=${report.totals.apiCalls} passed=${report.totals.passedDeterministicChecks} verify=${report.totals.needsAgentVerification} flagOnly=${report.totals.flagOnly} rejected=${report.totals.rejected} unresolved=${report.totals.unresolved}`,
    );
    console.log(`Run dir:     ${runDir}`);
    console.log(`JSON report: ${outJsonPath}`);
    console.log(`MD report:   ${outMdPath}`);
  } finally {
    await releaseLock();
  }
}

if (import.meta.main) {
  await runCli();
}
