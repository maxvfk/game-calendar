import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { link, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  AM2P_DOMAIN_CONTEXT,
  AM2P_MAX_OUTPUT_TOKENS,
  AM2P_MODEL,
  AM2P_SYSTEM_PROMPT,
  AM2P_WORST_CASE_OUTPUT_TOKENS,
  am2pCacheFingerprint,
  buildAm2pDeepSeekRequest,
  buildAm2pModelPacket,
  calcDeepSeekFlashCostUsd,
  compactEventForPacket,
  estimateWorstCasePeakUsd,
  normalizeNoticeTextForCache,
} from "../src/editorial/am2p-contract.ts";
import {
  AM2P_VALIDATOR_VERSION,
  deriveUpdateAnchors,
  extractPublicationYears,
  parseAm2pEnvelope,
  parseAm2pEnvelopeObject,
  renderAm2pMarkdownReport,
  validateAm2pEnvelope,
  type Am2pUpdateAnchor,
  type Am2pValidationContext,
} from "../src/editorial/am2p-validator.ts";
import {
  acquireShadowLock,
  assertShadowOutputPath,
  buildShadowBaseline,
  commitReportedMarks,
  computeCumulativePeakUsd,
  runShadowHarness,
  type Am2pDurableLedgerRecord,
} from "../scripts/am2p-shadow.ts";
import { loadReviewedBatches } from "../src/ingest/reviewed.ts";
import { EvidenceSidecar, HASH_CONTRACT } from "../src/editorial/event-evidence.ts";
import type { GachaEvent, GameId } from "../src/shared/schema.ts";

function makeWinner(overrides: Partial<GachaEvent> = {}): GachaEvent {
  return {
    id: "genshin:ley-line-overflow:2026-12-07",
    game: "genshin",
    title: "Ley Line Overflow",
    type: "other",
    summary: "Double drops from Blossoms.",
    startsAt: "2026-12-07T00:00:00.000Z",
    startPrecision: "day",
    endsAt: "2026-12-13T19:59:00.000Z",
    endPrecision: "exact",
    regionScoped: true,
    regionEnds: {
      asia: "2026-12-13T19:59:00.000Z",
      europe: "2026-12-14T02:59:00.000Z",
      america: "2026-12-14T08:59:00.000Z",
    },
    sourceUrl: "https://example.com/genshin/3364",
    sourceId: "genshin-kqm-ginews",
    status: "published",
    confidence: 0.9,
    extractionMethod: "parser",
    provenanceStatus: "official",
    version: 1,
    firstSeenAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...overrides,
  };
}

function makeFinding(overrides: Record<string, unknown> = {}) {
  return {
    kind: "missing_event",
    action: "create_candidate",
    targetEventId: null,
    event: {
      title: "Ley Line Overflow",
      type: "other",
      summary: "Double drops from Blossoms.",
      recognitionSubjects: [],
      provenanceStatus: "official",
      start: {
        raw: "2026/12/07 04:00",
        precision: "exact",
        timeBasis: "server_local",
        offset: null,
      },
      end: {
        raw: "2026/12/14 03:59",
        precision: "exact",
        timeBasis: "server_local",
        offset: null,
      },
      additionalDeadlines: [],
    },
    patchFields: [],
    evidence: {
      sourceUrl: "https://example.com/genshin/3364",
      noticeId: "3364",
      section: "Event Duration",
      quotes: {
        title: "Ley Line Overflow",
        timing: "2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
        extra: null,
      },
    },
    uncertainties: [],
    ...overrides,
  };
}

function makeEnvelope(findings: unknown[], packetId = "PKT-TEST") {
  return parseAm2pEnvelope(
    JSON.stringify({
      schemaVersion: 1,
      packetId,
      status: findings.length > 0 ? "findings" : "ok",
      abstentionReason: null,
      findings,
      uncertainties: [],
    }),
    "stop",
    packetId,
  );
}

interface ReplayFixture {
  schemaVersion: 1;
  notices: Record<string, string>;
  packets: Record<
    string,
    {
      packetId: string;
      game: GameId;
      noticeId: string;
      sourceUrl: string;
      referenceClockUtc: string;
      noticeKey: string;
      mergedWinners: Array<Record<string, unknown>>;
    }
  >;
}

interface EvidenceLog {
  packets: Array<{
    packetId: string;
    reusedFromPacketId?: string | null;
    caseCode: string;
    game: GameId;
    noticeId: string;
    sourceUrl: string;
    referenceClockUtc: string;
    finishReason: string | null;
    rawModelResponse: unknown;
  }>;
}

function hydrateReplayWinners(
  game: GameId,
  referenceClockUtc: string,
  rawWinners: Array<Record<string, unknown>>,
): GachaEvent[] {
  return rawWinners.map((w) => {
    const extractionMethod =
      w.extractionMethod === "manual" ? "manual" : "parser";
    return {
      id: String(w.id),
      game,
      title: String(w.title),
      ...(Array.isArray(w.recognitionSubjects) && w.recognitionSubjects.length > 0
        ? { recognitionSubjects: w.recognitionSubjects as string[] }
        : {}),
      type: (w.type as GachaEvent["type"]) ?? "other",
      summary: (w.summary as string | null) ?? null,
      startsAt: String(w.startsAt),
      startPrecision: w.startPrecision as GachaEvent["startPrecision"],
      endsAt: (w.endsAt as string | null) ?? null,
      endPrecision: w.endPrecision as GachaEvent["endPrecision"],
      regionScoped: Boolean(w.regionScoped),
      regionEnds: (w.regionEnds as GachaEvent["regionEnds"]) ?? null,
      sourceUrl: String(w.sourceUrl),
      sourceId:
        extractionMethod === "manual" ? `reviewed-${game}` : `parser-${game}`,
      status: "published",
      confidence: 0.9,
      extractionMethod,
      ...(w.provenanceStatus
        ? { provenanceStatus: w.provenanceStatus as GachaEvent["provenanceStatus"] }
        : {}),
      version: 1,
      firstSeenAt: referenceClockUtc,
      updatedAt: referenceClockUtc,
    };
  });
}

describe("AM-2P contract, packet isolation, M8 context & M1 fingerprinting", () => {
  test("buildAm2pModelPacket omits referenceClockUtc and any clock metadata", () => {
    const noisyInput = {
      packetId: "PKT-CLOCK",
      game: "nte" as GameId,
      sourceId: "nte-steamnews-official",
      noticeId: "1851095567576773",
      sourceUrl: "https://example.com/nte/1851095567576773",
      title: "Tycoon's Deck",
      noticeText: "Dec 2 (after update) - Dec 23, 05:59 (UTC+8)",
      parserCandidates: [],
      mergedWinners: [],
      referenceClockUtc: "2026-12-12T20:53:28.000Z",
      nowUtc: "2026-12-13T00:00:00.000Z",
      capturedAt: "2026-12-12T20:53:28.000Z",
    };

    const packet = buildAm2pModelPacket(noisyInput);
    const serialized = JSON.stringify(packet);
    expect(serialized).not.toContain("referenceClockUtc");
    expect(serialized).not.toContain("nowUtc");
    expect(serialized).not.toContain("capturedAt");
    expect(AM2P_DOMAIN_CONTEXT).not.toContain("referenceClockUtc");
    expect(AM2P_SYSTEM_PROMPT).not.toContain("referenceClockUtc");
    // M8: explicit t_gl / (global) UTC+8 rules restored, maintenance windows excluded
    expect(AM2P_DOMAIN_CONTEXT).toContain('t_gl');
    expect(AM2P_DOMAIN_CONTEXT).toContain("(global)");
    expect(AM2P_DOMAIN_CONTEXT).toContain("Exclude server maintenance");
  });

  test("H6a: buildAm2pDeepSeekRequest sends explicit max_tokens=65536 and high reasoning", () => {
    const packet = buildAm2pModelPacket({
      packetId: "PKT-REQ",
      game: "genshin",
      sourceId: "genshin-kqm-ginews",
      noticeId: "3364",
      sourceUrl: "https://example.com/3364",
      title: "Ley Line Overflow",
      noticeText: "2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
      parserCandidates: [],
      mergedWinners: [],
    });
    const req = buildAm2pDeepSeekRequest(packet);
    expect(req.model).toBe(AM2P_MODEL);
    expect(req.reasoning_effort).toBe("high");
    expect(req.thinking).toEqual({ type: "enabled" });
    expect(req.response_format).toEqual({ type: "json_object" });
    expect(req.max_tokens).toBe(AM2P_MAX_OUTPUT_TOKENS);
  });

  test("M1: cache fingerprint normalizes Steam CDN swaps and ignores unrelated same-game winners", () => {
    const fastlyText =
      "[img]https://clan.fastly.steamstatic.com/images/46134382/abc.png[/img]\nDec 2 - Dec 23";
    const akamaiText =
      "[img]https://clan.akamai.steamstatic.com/images/46134382/abc.png[/img]\r\nDec 2 - Dec 23  ";
    const macroText = "[img]{STEAM_CLAN_IMAGE}/46134382/abc.png[/img]\nDec 2 - Dec 23";

    expect(normalizeNoticeTextForCache(fastlyText)).toBe(
      normalizeNoticeTextForCache(akamaiText),
    );
    expect(normalizeNoticeTextForCache(fastlyText)).toBe(
      normalizeNoticeTextForCache(macroText),
    );

    const relevant = compactEventForPacket(
      makeWinner({ sourceUrl: "https://example.com/notice/1" }),
    );
    const unrelated = compactEventForPacket(
      makeWinner({
        id: "genshin:unrelated-event:2026-12-09",
        title: "Unrelated Event",
        sourceUrl: "https://example.com/notice/999",
      }),
    );

    const fp1 = am2pCacheFingerprint({
      sourceId: "genshin-kqm-ginews",
      noticeId: "1",
      sourceUrl: "https://example.com/notice/1",
      title: "Ley Line Overflow",
      noticeText: fastlyText,
      parserCandidates: [],
      mergedWinners: [relevant],
    });
    const fpWithUnrelated = am2pCacheFingerprint({
      sourceId: "genshin-kqm-ginews",
      noticeId: "1",
      sourceUrl: "https://example.com/notice/1",
      title: "Ley Line Overflow",
      noticeText: akamaiText,
      parserCandidates: [],
      mergedWinners: [relevant, unrelated],
    });
    const fpChangedRelevant = am2pCacheFingerprint({
      sourceId: "genshin-kqm-ginews",
      noticeId: "1",
      sourceUrl: "https://example.com/notice/1",
      title: "Ley Line Overflow",
      noticeText: fastlyText,
      parserCandidates: [],
      mergedWinners: [{ ...relevant, endsAt: "2026-12-15T19:59:00.000Z" }],
    });

    expect(fp1).toBe(fpWithUnrelated);
    expect(fp1).not.toBe(fpChangedRelevant);

    // R2: removing a reviewed winner mentioned by title in the notice (even with a different
    // official-site URL) MUST change BOTH the model packet and the cache fingerprint!
    const mentionedWinner = makeWinner({
      id: "genshin:across-the-frozen-wilds-honing-ones-edge:2026-09-23",
      title: "Across the Frozen Wilds, Honing One's Edge",
      sourceUrl: "https://genshin.hoyoverse.com/en/news/detail/166200",
      sourceId: "reviewed-genshin",
      extractionMethod: "manual",
    });
    const noticeMentioningWinner =
      "Reminder: Across the Frozen Wilds, Honing One's Edge continues through Version 7.2.";
    const pktWith = buildAm2pModelPacket({
      packetId: "P-R2",
      game: "genshin",
      sourceId: "genshin-kqm-ginews",
      noticeId: "21968",
      sourceUrl: "https://github.com/KQM-git/GINews/blob/master/archive/21968.md",
      title: "Version Notes",
      noticeText: noticeMentioningWinner,
      parserCandidates: [],
      mergedWinners: [mentionedWinner],
    });
    const pktWithout = buildAm2pModelPacket({
      packetId: "P-R2",
      game: "genshin",
      sourceId: "genshin-kqm-ginews",
      noticeId: "21968",
      sourceUrl: "https://github.com/KQM-git/GINews/blob/master/archive/21968.md",
      title: "Version Notes",
      noticeText: noticeMentioningWinner,
      parserCandidates: [],
      mergedWinners: [],
    });
    expect(pktWith.mergedWinners.map((w) => w.id)).toEqual([mentionedWinner.id]);
    expect(pktWithout.mergedWinners).toEqual([]);
    const fpWithMentioned = am2pCacheFingerprint({
      sourceId: pktWith.sourceId,
      noticeId: pktWith.noticeId,
      sourceUrl: pktWith.sourceUrl,
      title: pktWith.title,
      noticeText: pktWith.noticeText,
      parserCandidates: pktWith.parserCandidates,
      mergedWinners: pktWith.mergedWinners,
    });
    const fpWithoutMentioned = am2pCacheFingerprint({
      sourceId: pktWithout.sourceId,
      noticeId: pktWithout.noticeId,
      sourceUrl: pktWithout.sourceUrl,
      title: pktWithout.title,
      noticeText: pktWithout.noticeText,
      parserCandidates: pktWithout.parserCandidates,
      mergedWinners: pktWithout.mergedWinners,
    });
    expect(fpWithMentioned).not.toBe(fpWithoutMentioned);
  });

  test("pricing and worst-case budget estimator respect peak/off-peak windows and 384K bound (B1)", () => {
    const peakDate = new Date("2026-12-14T07:00:00.000Z");
    const offPeakDate = new Date("2026-12-13T15:00:00.000Z");
    const peakCost = calcDeepSeekFlashCostUsd(0, 10_000, 2_000, peakDate);
    const offPeakCost = calcDeepSeekFlashCostUsd(0, 10_000, 2_000, offPeakDate);
    expect(peakCost.tier).toBe("peak");
    expect(offPeakCost.tier).toBe("offPeak");
    expect(peakCost.actualUsd).toBeCloseTo(offPeakCost.actualUsd * 2, 8);
    expect(AM2P_WORST_CASE_OUTPUT_TOKENS).toBe(393_216);
    expect(estimateWorstCasePeakUsd(4000, 4000)).toBeGreaterThan(0.47);
  });
});

describe("AM-2P safety counterexamples (H1–H4, M3–M5, L1–L4)", () => {
  test("L2 / C10: non-stop, empty, invalid JSON, and abstain-with-findings become unresolved", () => {
    const truncated = parseAm2pEnvelope('{"schemaVersion":1', "length", "PKT-1");
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) expect(truncated.code).toBe("incomplete_response");

    const empty = parseAm2pEnvelope("   ", "stop", "PKT-1");
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("invalid_json");

    const badJson = parseAm2pEnvelope("{not json}", "stop", "PKT-1");
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) expect(badJson.code).toBe("invalid_json");

    // C10: status='abstain' with non-empty findings MUST fail contract
    const c10 = parseAm2pEnvelope(
      JSON.stringify({
        schemaVersion: 1,
        packetId: "PKT-1",
        status: "abstain",
        abstentionReason: "Missing year",
        findings: [makeFinding()],
        uncertainties: [],
      }),
      "stop",
      "PKT-1",
    );
    expect(c10.ok).toBe(false);
    if (!c10.ok) expect(c10.code).toBe("contract_mismatch");
  });

  test("H1 / C1: borrowed (UTC+8) timing quote from another NTE event block is rejected", async () => {
    const fx = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const nte15 = fx.notices["nte:1848664643358563:1c9b2be90b69"]!;
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "Fortune's Bounty",
          type: "other",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "Nov 11 (after update)",
            precision: "day",
            timeBasis: "update_relative",
            offset: null,
          },
          end: {
            raw: "Dec 23, 05:59 (UTC+8)",
            precision: "exact",
            timeBasis: "fixed_offset",
            offset: "+08:00",
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/nte/15",
          noticeId: "1848664643358563",
          section: null,
          quotes: {
            title: '"Fortune\'s Bounty" Event',
            // Borrowed from City Logistics block!
            timing: "Duration: Nov 11 (after update) – Dec 23, 05:59 (UTC+8)",
            extra: null,
          },
        },
      }),
    ]);

    const res = validateAm2pEnvelope(
      env,
      {
        game: "nte",
        sourceId: "nte-steamnews-official",
        noticeId: "1848664643358563",
        sourceUrl: "https://example.com/nte/15",
        noticeText: nte15,
        mergedWinners: [],
        nowUtc: "2026-11-29T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("rejected");
    expect(res.findings[0]?.codes).toContain("quote_block_mismatch");
  });

  test("H1 / C2: Genshin <t class='t_gl'> rejects server_local and accepts fixed_offset +08:00 as single global instant", () => {
    const g22023 =
      '"Long Night" — Genshin Impact Web Event\n〓Event Duration〓\n\n2026/12/04 – <t class="t_gl" contenteditable="false">2026/12/15 23:59</t>';
    const tq =
      '2026/12/04 – <t class="t_gl" contenteditable="false">2026/12/15 23:59</t>';
    const ctx: Am2pValidationContext = {
      game: "genshin",
      sourceId: "genshin-kqm-ginews",
      noticeId: "22023",
      sourceUrl: "https://example.com/genshin/22023",
      noticeText: g22023,
      mergedWinners: [],
      nowUtc: "2026-12-05T00:00:00.000Z",
    };

    const badServerLocal = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Long Night",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/12/04", precision: "day", timeBasis: "day_only", offset: null },
            end: { raw: "2026/12/15 23:59", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: ctx.sourceUrl,
            noticeId: ctx.noticeId,
            section: null,
            quotes: { title: '"Long Night"', timing: tq, extra: null },
          },
        }),
      ]),
      ctx,
      "PKT-TEST",
    );
    expect(badServerLocal.findings[0]?.disposition).toBe("rejected");
    expect(badServerLocal.findings[0]?.codes).toContain("unsupported_timezone_claim");

    const goodFixed = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Long Night",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/12/04", precision: "day", timeBasis: "day_only", offset: null },
            end: { raw: "2026/12/15 23:59", precision: "exact", timeBasis: "fixed_offset", offset: "+08:00" },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: ctx.sourceUrl,
            noticeId: ctx.noticeId,
            section: null,
            quotes: { title: '"Long Night"', timing: tq, extra: null },
          },
        }),
      ]),
      ctx,
      "PKT-TEST",
    );
    expect(goodFixed.findings[0]?.disposition).toBe("passed_deterministic_checks");
    expect(goodFixed.findings[0]?.draftEvent?.endsAt).toBe("2026-12-15T15:59:00.000Z");
    expect(goodFixed.findings[0]?.draftEvent?.regionScoped).toBe(false);
    expect(goodFixed.findings[0]?.draftEvent?.regionEnds).toBeNull();
  });

  test("H1 / C3 & conflicting markers: truncated quote before (UTC+8) rejects server_local; conflicting markers -> unresolved", async () => {
    const fx = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const zzz = fx.notices["zzz:667252863011917056:1b824c228b24"]!;
    const target = makeWinner({
      id: "zzz:potential-hypothesis-thundering-feather:2026-12-02",
      game: "zzz",
      title: "Potential Hypothesis: Thundering Feather",
      sourceId: "zzz-steam-events-official",
      startsAt: "2026-12-02T00:00:00.000Z",
      endsAt: "2027-01-12T21:59:00.000Z",
      regionScoped: false,
      regionEnds: null,
    });

    const c3 = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "wrong_boundary",
          action: "patch_existing",
          targetEventId: target.id,
          patchFields: ["endsAt", "regionEnds"],
          event: {
            end: {
              raw: "2027/01/13 05:59",
              precision: "exact",
              timeBasis: "server_local",
              offset: null,
            },
          },
          evidence: {
            sourceUrl: target.sourceUrl,
            noticeId: "667252863011917056",
            section: null,
            quotes: {
              title: "Potential Hypothesis: Thundering Feather",
              timing: "After the Version 3.4 update – 2027/01/13 05:59",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "zzz",
        sourceId: "zzz-steam-events-official",
        noticeId: "667252863011917056",
        sourceUrl: target.sourceUrl,
        noticeText: zzz,
        mergedWinners: [target],
        nowUtc: "2026-12-05T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(c3.findings[0]?.disposition).toBe("rejected");
    expect(c3.findings[0]?.codes).toContain("unsupported_timezone_claim");

    // Same raw appearing with conflicting markers inside one quote -> unresolved
    const conflictNotice =
      "# Dual Clock Event\n2026/12/01 10:00 (server time) - 2026/12/20 03:59 (server time) / 2026/12/20 03:59 (UTC+8)";
    const conflictRes = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Dual Clock Event",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/12/01 10:00", precision: "exact", timeBasis: "server_local", offset: null },
            end: { raw: "2026/12/20 03:59", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/c",
            noticeId: "c",
            section: null,
            quotes: {
              title: "Dual Clock Event",
              timing:
                "2026/12/01 10:00 (server time) - 2026/12/20 03:59 (server time) / 2026/12/20 03:59 (UTC+8)",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "zzz",
        sourceId: "zzz-steam-events-official",
        noticeId: "c",
        sourceUrl: "https://example.com/c",
        noticeText: conflictNotice,
        mergedWinners: [],
        nowUtc: "2026-12-05T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(conflictRes.findings[0]?.disposition).toBe("unresolved");
    expect(conflictRes.findings[0]?.codes).toContain("conflicting_timezone_markers");
  });

  test("H2 / C4: yearless additionalDeadlines reject Dec->Jan rollover and out-of-window deadlines (create & patch)", () => {
    const hsrText =
      "# Winter Gala\nEvent Period: 2026/12/22 04:00:00 (server) – 2026/12/31 03:59:00 (server)\nRewards can be claimed until Jan 7, 03:59:00 (server).\nEarly preview was 2026/12/01 04:00:00 (server).";
    const baseCtx: Am2pValidationContext = {
      game: "hsr",
      sourceId: "hsr-kqm-hsrnews",
      noticeId: "900",
      sourceUrl: "https://example.com/hsr/900",
      noticeText: hsrText,
      mergedWinners: [],
      nowUtc: "2026-12-20T00:00:00.000Z",
    };

    const c4Create = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Winter Gala",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/12/22 04:00:00 (server)", precision: "exact", timeBasis: "server_local", offset: null },
            end: { raw: "2026/12/31 03:59:00 (server)", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [
              {
                purpose: "reward_claim",
                raw: "Jan 7, 03:59:00 (server)",
                precision: "exact",
                timeBasis: "server_local",
                offset: null,
                quote: "Rewards can be claimed until Jan 7, 03:59:00 (server).",
              },
            ],
          },
          evidence: {
            sourceUrl: baseCtx.sourceUrl,
            noticeId: baseCtx.noticeId,
            section: null,
            quotes: {
              title: "Winter Gala",
              timing:
                "Event Period: 2026/12/22 04:00:00 (server) – 2026/12/31 03:59:00 (server)",
              extra: null,
            },
          },
        }),
      ]),
      baseCtx,
      "PKT-TEST",
    );
    expect(c4Create.findings[0]?.disposition).toBe("rejected");
    expect(c4Create.findings[0]?.codes).toContain("implicit_year_rollover");

    // Same C4 via patch_existing
    const target = makeWinner({
      id: "hsr:winter-gala:2026-12-22",
      game: "hsr",
      title: "Winter Gala",
      sourceId: "hsr-kqm-hsrnews",
      startsAt: "2026-12-22T00:00:00.000Z",
      endsAt: "2026-12-30T19:59:00.000Z",
    });
    const c4Patch = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "missing_deadline",
          action: "patch_existing",
          targetEventId: target.id,
          patchFields: ["additionalDeadlines"],
          event: {
            additionalDeadlines: [
              {
                purpose: "reward_claim",
                raw: "Jan 7, 03:59:00 (server)",
                precision: "exact",
                timeBasis: "server_local",
                offset: null,
                quote: "Rewards can be claimed until Jan 7, 03:59:00 (server).",
              },
            ],
          },
          evidence: {
            sourceUrl: baseCtx.sourceUrl,
            noticeId: baseCtx.noticeId,
            section: null,
            quotes: {
              title: "Winter Gala",
              timing:
                "Event Period: 2026/12/22 04:00:00 (server) – 2026/12/31 03:59:00 (server)",
              extra: null,
            },
          },
        }),
      ]),
      { ...baseCtx, mergedWinners: [target] },
      "PKT-TEST",
    );
    expect(c4Patch.findings[0]?.disposition).toBe("rejected");
    expect(c4Patch.findings[0]?.codes).toContain("implicit_year_rollover");

    // Deadline falling before event start -> rejected deadline_outside_window
    const beforeStart = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Winter Gala",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/12/22 04:00:00 (server)", precision: "exact", timeBasis: "server_local", offset: null },
            end: { raw: "2026/12/31 03:59:00 (server)", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [
              {
                purpose: "preview",
                raw: "2026/12/01 04:00:00 (server)",
                precision: "exact",
                timeBasis: "server_local",
                offset: null,
                quote: "Early preview was 2026/12/01 04:00:00 (server).",
              },
            ],
          },
          evidence: {
            sourceUrl: baseCtx.sourceUrl,
            noticeId: baseCtx.noticeId,
            section: null,
            quotes: {
              title: "Winter Gala",
              timing:
                "Event Period: 2026/12/22 04:00:00 (server) – 2026/12/31 03:59:00 (server)",
              extra: null,
            },
          },
        }),
      ]),
      baseCtx,
      "PKT-TEST",
    );
    expect(beforeStart.findings[0]?.disposition).toBe("rejected");
    expect(beforeStart.findings[0]?.codes).toContain("deadline_outside_window");
  });

  test("H3 / C13: rejects full-range raw strings and borrowed clocks (NTE & ISO)", async () => {
    const fx = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const nte15 = fx.notices["nte:1848664643358563:1c9b2be90b69"]!;
    const c13 = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "City Logistics",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: {
              raw: "Nov 11 (after update) – Dec 23, 05:59 (UTC+8)",
              precision: "day",
              timeBasis: "update_relative",
              offset: null,
            },
            end: {
              raw: "Dec 23, 05:59 (UTC+8)",
              precision: "exact",
              timeBasis: "fixed_offset",
              offset: "+08:00",
            },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/nte/15",
            noticeId: "1848664643358563",
            section: null,
            quotes: {
              title: '"City Logistics" Limited-Time Event',
              timing: "Duration: Nov 11 (after update) – Dec 23, 05:59 (UTC+8)",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "nte",
        sourceId: "nte-steamnews-official",
        noticeId: "1848664643358563",
        sourceUrl: "https://example.com/nte/15",
        noticeText: nte15,
        mergedWinners: [],
        nowUtc: "2026-11-29T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(c13.findings[0]?.disposition).toBe("rejected");
    expect(c13.findings[0]?.codes).toContain("ambiguous_raw_range");

    // ISO range variant as start.raw
    const isoNotice =
      "# Long Night\n2026/12/04 – <t class=\"t_gl\">2026/12/15 23:59</t>";
    const isoRange = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Long Night",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/12/04 – 2026/12/15 23:59", precision: "day", timeBasis: "day_only", offset: null },
            end: { raw: "2026/12/15 23:59", precision: "exact", timeBasis: "fixed_offset", offset: "+08:00" },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/g",
            noticeId: "g",
            section: null,
            quotes: {
              title: "Long Night",
              timing: '2026/12/04 – <t class="t_gl">2026/12/15 23:59</t>',
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "genshin",
        sourceId: "genshin-kqm-ginews",
        noticeId: "g",
        sourceUrl: "https://example.com/g",
        noticeText: isoNotice,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(isoRange.findings[0]?.disposition).toBe("rejected");
    expect(isoRange.findings[0]?.codes).toContain("ambiguous_raw_range");
  });

  test("H4 / C5 & C5b: patch whitelist, quotes, summary <= 500, leak block, and field/value symmetry", () => {
    const target = makeWinner({
      id: "genshin:ley-line-overflow:2026-12-07",
      title: "Ley Line Overflow",
      sourceId: "genshin-kqm-ginews",
      extractionMethod: "parser",
    });
    const noticeText =
      "# Ley Line Overflow\n2026/12/07 04:00 - 2026/12/15 03:59 (server time)";
    const ctx: Am2pValidationContext = {
      game: "genshin",
      sourceId: "genshin-kqm-ginews",
      noticeId: "3364",
      sourceUrl: target.sourceUrl,
      noticeText,
      mergedWinners: [target],
      nowUtc: "2026-12-12T00:00:00.000Z",
    };

    // C5: null event, no quotes, forbidden id in patchFields -> rejected
    const c5 = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "wrong_metadata",
          action: "patch_existing",
          targetEventId: target.id,
          patchFields: ["id", "title", "provenanceStatus", "endsAt"],
          event: null,
          evidence: {
            sourceUrl: target.sourceUrl,
            noticeId: "3364",
            section: null,
            quotes: { title: null, timing: null, extra: null },
          },
        }),
      ]),
      ctx,
      "PKT-TEST",
    );
    expect(c5.findings[0]?.disposition).toBe("rejected");

    // C5b: provenanceStatus='leak' + 1400-char summary -> rejected
    const c5b = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "wrong_metadata",
          action: "patch_existing",
          targetEventId: target.id,
          patchFields: ["summary"],
          event: {
            provenanceStatus: "leak",
            summary: "x".repeat(1400),
          },
          evidence: {
            sourceUrl: target.sourceUrl,
            noticeId: "3364",
            section: null,
            quotes: { title: "Ley Line Overflow", timing: null, extra: null },
          },
        }),
      ]),
      ctx,
      "PKT-TEST",
    );
    expect(c5b.findings[0]?.disposition).toBe("rejected");
    expect(c5b.findings[0]?.codes).toContain("forbidden_patch_field");

    // Listed field without value -> rejected patch_field_mismatch
    const missingVal = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "wrong_boundary",
          action: "patch_existing",
          targetEventId: target.id,
          patchFields: ["endsAt"],
          event: { summary: null },
          evidence: {
            sourceUrl: target.sourceUrl,
            noticeId: "3364",
            section: null,
            quotes: {
              title: "Ley Line Overflow",
              timing: "2026/12/07 04:00 - 2026/12/15 03:59 (server time)",
              extra: null,
            },
          },
        }),
      ]),
      ctx,
      "PKT-TEST",
    );
    expect(missingVal.findings[0]?.disposition).toBe("rejected");
    expect(missingVal.findings[0]?.codes).toContain("patch_field_mismatch");

    // Supplied changed summary without listing 'summary' -> rejected patch_field_mismatch
    const unlistedVal = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "wrong_boundary",
          action: "patch_existing",
          targetEventId: target.id,
          patchFields: ["endsAt"],
          event: {
            summary: "Unlisted new summary",
            end: { raw: "2026/12/15 03:59", precision: "exact", timeBasis: "server_local", offset: null },
          },
          evidence: {
            sourceUrl: target.sourceUrl,
            noticeId: "3364",
            section: null,
            quotes: {
              title: "Ley Line Overflow",
              timing: "2026/12/07 04:00 - 2026/12/15 03:59 (server time)",
              extra: null,
            },
          },
        }),
      ]),
      ctx,
      "PKT-TEST",
    );
    expect(unlistedVal.findings[0]?.disposition).toBe("rejected");
    expect(unlistedVal.findings[0]?.codes).toContain("patch_field_mismatch");

    // Valid patch -> disposition is 'needs_agent_verification' (NEVER 'accepted')
    const validPatch = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "wrong_boundary",
          action: "patch_existing",
          targetEventId: target.id,
          patchFields: ["endsAt", "regionEnds"],
          event: {
            end: { raw: "2026/12/15 03:59", precision: "exact", timeBasis: "server_local", offset: null },
          },
          evidence: {
            sourceUrl: target.sourceUrl,
            noticeId: "3364",
            section: null,
            quotes: {
              title: "Ley Line Overflow",
              timing: "2026/12/07 04:00 - 2026/12/15 03:59 (server time)",
              extra: null,
            },
          },
        }),
      ]),
      ctx,
      "PKT-TEST",
    );
    expect(validPatch.findings[0]?.disposition).toBe("needs_agent_verification");
    expect(validPatch.findings[0]?.validationMode).toBe("patch_checked");
    expect(validPatch.findings[0]?.normalizedPatch?.endsAt).toBe(
      "2026-12-14T19:59:00.000Z",
    );
  });

  test("M3 / C6, M4 / C7, M5 / C8, L1 / C9: block attribution, create cutoff guard, in-run dedup, non-year 2048", async () => {
    const fx = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;

    // C6: HSR 1457 title Navigator's Netherveil paired with Fiction Made Truth timing -> rejected quote_block_mismatch
    const hsr1457 = fx.notices[fx.packets["PKT-07"]!.noticeKey]!;
    const c6 = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Apocalyptic Shadow: Navigator's Netherveil",
            type: "challenge",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/11/30 04:00:00 (server)", precision: "exact", timeBasis: "server_local", offset: null },
            end: { raw: "2027/01/11 03:59:00 (server)", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/hsr/1457",
            noticeId: "1457",
            section: null,
            quotes: {
              title: "Apocalyptic Shadow: Navigator's Netherveil",
              timing: "2026/11/30 04:00:00 (server) – 2027/01/11 03:59:00 (server)",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "hsr",
        sourceId: "hsr-kqm-hsrnews",
        noticeId: "1457",
        sourceUrl: "https://example.com/hsr/1457",
        noticeText: hsr1457,
        mergedWinners: [],
        nowUtc: "2026-12-01T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(c6.findings[0]?.disposition).toBe("rejected");
    expect(c6.findings[0]?.codes).toContain("quote_block_mismatch");

    // C7: Genshin 21974 create using 02:59 purchase cutoff -> downgraded to flag_only
    const bpNotice =
      '# "Sacred Spirit Chronicle" Event Details\nEvent Duration: 2026/11/04 11:00 – <t class="t_lc">2026/12/14 03:59</t>\n※ The purchasing of Gnostic Hymn will end on <t class="t_lc">2026/12/14 02:59</t>.';
    const c7 = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Sacred Spirit Chronicle",
            type: "shop",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/11/04 11:00", precision: "day", timeBasis: "day_only", offset: null },
            end: { raw: "2026/12/14 02:59", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/g/21974",
            noticeId: "21974",
            section: null,
            quotes: {
              title: '"Sacred Spirit Chronicle" Event Details',
              timing:
                'Event Duration: 2026/11/04 11:00 – <t class="t_lc">2026/12/14 03:59</t>\n※ The purchasing of Gnostic Hymn will end on <t class="t_lc">2026/12/14 02:59</t>.',
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "genshin",
        sourceId: "genshin-kqm-ginews",
        noticeId: "21974",
        sourceUrl: "https://example.com/g/21974",
        noticeText: bpNotice,
        mergedWinners: [],
        nowUtc: "2026-12-01T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(c7.findings[0]?.disposition).toBe("flag_only");
    expect(c7.findings[0]?.codes).toContain("possible_cutoff_vs_end_swap");

    // C8: two identical create findings in one response -> second rejected as duplicate_in_run
    const dupNotice =
      "# Ley Line Overflow\n2026/12/07 04:00 - 2026/12/14 03:59 (server time)";
    const fOne = makeFinding();
    const c8 = validateAm2pEnvelope(
      makeEnvelope([fOne, fOne]),
      {
        game: "genshin",
        sourceId: "genshin-kqm-ginews",
        noticeId: "3364",
        sourceUrl: "https://example.com/genshin/3364",
        noticeText: dupNotice,
        mergedWinners: [],
        nowUtc: "2026-12-10T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(c8.findings[0]?.disposition).toBe("passed_deterministic_checks");
    expect(c8.findings[1]?.disposition).toBe("rejected");
    expect(c8.findings[1]?.codes).toContain("duplicate_in_run");

    // C9 / L1: "Win up to 2048 Deck Coins!" must NOT supply publication year 2048
    const c9Notice =
      '# "Tycoon\'s Deck" Limited-Time Event\nWin up to 2048 Deck Coins!\nDec 2 (after update) – Dec 23, 05:59 (UTC+8)';
    expect(extractPublicationYears(c9Notice)).toEqual([]);
    const c9 = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: '"Tycoon\'s Deck" Limited-Time Event',
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "Dec 2 (after update)", precision: "day", timeBasis: "update_relative", offset: null },
            end: { raw: "Dec 23, 05:59 (UTC+8)", precision: "exact", timeBasis: "fixed_offset", offset: "+08:00" },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/nte/c9",
            noticeId: "c9",
            section: null,
            quotes: {
              title: '"Tycoon\'s Deck" Limited-Time Event',
              timing: "Dec 2 (after update) – Dec 23, 05:59 (UTC+8)",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "nte",
        sourceId: "nte-steamnews-official",
        noticeId: "c9",
        sourceUrl: "https://example.com/nte/c9",
        noticeText: c9Notice,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(c9.findings[0]?.disposition).toBe("rejected");
    expect(c9.findings[0]?.codes).toContain("missing_year");
  });

  test("R1 (C14 & NTE 999 Nights) and R4 (in-run title-variant dedup)", () => {
    // C14: WuWa HTML notice where Lollo Campaign title is paired with Dreamfield Odyssey timing
    const wuwaHtml = [
      "<p><strong>[Lollo Campaign: Groundwork] Limited-Time Event</strong></p>",
      "<p>Duration: 2026-12-03 10:00 - 2026-12-17 03:59 (server time)</p>",
      "<p><strong>[Dreamfield Odyssey] Limited-Time Event</strong></p>",
      "<p>Duration: 2026-12-03 10:00 - 2026-12-21 03:59 (server time)</p>",
    ].join("\n");

    const lolloTarget = makeWinner({
      id: "wuwa:lollo-campaign-groundwork:2026-12-03",
      game: "wuwa",
      title: "Lollo Campaign: Groundwork",
      sourceId: "wuwa-kuro-mirror",
      startsAt: "2026-12-03T00:00:00.000Z",
      endsAt: "2026-12-16T19:59:00.000Z",
    });

    // C14 create
    const c14Create = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "Lollo Campaign: Groundwork",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026-12-03 10:00", precision: "exact", timeBasis: "server_local", offset: null },
            end: { raw: "2026-12-21 03:59", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/wuwa/5783",
            noticeId: "5783",
            section: null,
            quotes: {
              title: "Lollo Campaign: Groundwork",
              timing: "Duration: 2026-12-03 10:00 - 2026-12-21 03:59 (server time)",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "wuwa",
        sourceId: "wuwa-kuro-mirror",
        noticeId: "5783",
        sourceUrl: "https://example.com/wuwa/5783",
        noticeText: wuwaHtml,
        mergedWinners: [],
        nowUtc: "2026-12-05T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(c14Create.findings[0]?.disposition).toBe("rejected");
    expect(c14Create.findings[0]?.codes).toContain("quote_block_mismatch");

    // C14 patch
    const c14Patch = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          kind: "wrong_boundary",
          action: "patch_existing",
          targetEventId: lolloTarget.id,
          patchFields: ["endsAt", "regionEnds"],
          event: {
            end: { raw: "2026-12-21 03:59", precision: "exact", timeBasis: "server_local", offset: null },
          },
          evidence: {
            sourceUrl: lolloTarget.sourceUrl,
            noticeId: "5783",
            section: null,
            quotes: {
              title: "Lollo Campaign: Groundwork",
              timing: "Duration: 2026-12-03 10:00 - 2026-12-21 03:59 (server time)",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "wuwa",
        sourceId: "wuwa-kuro-mirror",
        noticeId: "5783",
        sourceUrl: lolloTarget.sourceUrl,
        noticeText: wuwaHtml,
        mergedWinners: [lolloTarget],
        nowUtc: "2026-12-05T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(c14Patch.findings[0]?.disposition).toBe("rejected");
    expect(c14Patch.findings[0]?.codes).toContain("quote_block_mismatch");

    // R1: NTE "999 Nights" crossing \[Summer Special Gift Pack] heading
    const nteBracket = [
      "Welcome to Version 1.2 \"999 Nights\" (published Nov 1, 2026).",
      "\\[Summer Special Gift Pack]",
      "Duration: Nov 10 – Nov 24, 05:59 (UTC+8)",
    ].join("\n");
    const nteCross = validateAm2pEnvelope(
      makeEnvelope([
        makeFinding({
          event: {
            title: "999 Nights",
            type: "other",
            summary: null,
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "Nov 10", precision: "day", timeBasis: "day_only", offset: null },
            end: { raw: "Nov 24, 05:59 (UTC+8)", precision: "exact", timeBasis: "fixed_offset", offset: "+08:00" },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/nte/999",
            noticeId: "1836506165577421",
            section: null,
            quotes: {
              title: '"999 Nights"',
              timing: "Duration: Nov 10 – Nov 24, 05:59 (UTC+8)",
              extra: null,
            },
          },
        }),
      ]),
      {
        game: "nte",
        sourceId: "nte-steamnews-official",
        noticeId: "1836506165577421",
        sourceUrl: "https://example.com/nte/999",
        noticeText: nteBracket,
        mergedWinners: [],
        nowUtc: "2026-11-12T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(nteCross.findings[0]?.disposition).toBe("rejected");
    expect(nteCross.findings[0]?.codes).toContain("quote_block_mismatch");

    // R4: Title variants in one response (Lollo Campaign: Groundwork / Lollo Campaign Groundwork Event / Lollo Campaign) -> only 1 passes!
    const mkLollo = (title: string) =>
      makeFinding({
        event: {
          title,
          type: "other",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: { raw: "2026-12-03 10:00", precision: "exact", timeBasis: "server_local", offset: null },
          end: { raw: "2026-12-17 03:59", precision: "exact", timeBasis: "server_local", offset: null },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/wuwa/5783",
          noticeId: "5783",
          section: null,
          quotes: {
            title: "Lollo Campaign: Groundwork",
            timing: "Duration: 2026-12-03 10:00 - 2026-12-17 03:59 (server time)",
            extra: null,
          },
        },
      });
    const r4 = validateAm2pEnvelope(
      makeEnvelope([
        mkLollo("Lollo Campaign: Groundwork"),
        mkLollo("Lollo Campaign Groundwork Event"),
        mkLollo("Lollo Campaign"),
      ]),
      {
        game: "wuwa",
        sourceId: "wuwa-kuro-mirror",
        noticeId: "5783",
        sourceUrl: "https://example.com/wuwa/5783",
        noticeText: wuwaHtml,
        mergedWinners: [],
        nowUtc: "2026-12-05T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(r4.findings[0]?.disposition).toBe("passed_deterministic_checks");
    expect(r4.findings[1]?.disposition).toBe("rejected");
    expect(r4.findings[1]?.codes).toContain("duplicate_in_run");
    expect(r4.findings[2]?.disposition).toBe("rejected");
    expect(r4.findings[2]?.codes).toContain("duplicate_in_run");
  });

  test("M6 & R5: allowlist refuses repo files, sibling clones outside tmpdir, non-regular files, and hard links (nlink > 1)", async () => {
    const forbidden = [
      "public/data/events.v1.json",
      "data/reviewed/genshin.json",
      "data/ru-glossary.json",
      "src/shared/schema.ts",
      "AGENTS.md",
      ".github/workflows/ci.yml",
      "snapshots/hsr-kqm-hsrnews.md",
      // Sibling clone outside repo (not under os.tmpdir()) MUST be refused!
      resolve(process.cwd(), "..", "sibling-clone", "public", "events.v1.json"),
    ];
    for (const p of forbidden) {
      await expect(assertShadowOutputPath(p)).rejects.toThrow(/tmp\/am2p\//);
    }

    const okInRepo = await assertShadowOutputPath("tmp/am2p/report.v2.json");
    expect(okInRepo.toLowerCase()).toContain("am2p");

    const tempDir = await mkdtemp(join(tmpdir(), "am2p-guard-"));
    try {
      const okOutside = await assertShadowOutputPath(join(tempDir, "out.json"));
      expect(okOutside).toContain("out.json");
      await expect(assertShadowOutputPath(tempDir)).rejects.toThrow(
        /non-regular files/,
      );

      // R5: hard-linked file (nlink === 2) MUST be refused (real OS link where permitted + deterministic stat check)
      const original = join(tempDir, "orig.json");
      const hardlink = join(tempDir, "linked.json");
      await writeFile(original, "{}\n", "utf8");
      let createdRealHardlink = false;
      try {
        await link(original, hardlink);
        createdRealHardlink = true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== "EPERM") throw err;
      }
      if (createdRealHardlink) {
        await expect(assertShadowOutputPath(hardlink)).rejects.toThrow(
          /hard-linked files/,
        );
      }
      await expect(
        assertShadowOutputPath(original, process.cwd(), async () => ({
          isSymbolicLink: () => false,
          isFile: () => true,
          nlink: 2,
        })),
      ).rejects.toThrow(/hard-linked files/);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("AM-2P shadow harness transport, budget & cache orchestration (H6, M1, L4)", () => {
  function buildTestSidecar(notices: Array<{ id: string; title: string; content: string }>) {
    return EvidenceSidecar.parse({
      schemaVersion: 1,
      extractorVersion: "article-notices-v1",
      hashContract: HASH_CONTRACT,
      entries: [],
      unattached: [],
      diagnostics: [],
      notices: notices.map((n, pos) => ({
        sourceId: "genshin-kqm-ginews",
        game: "genshin",
        noticeId: n.id,
        sourceUrl: `https://example.com/genshin/${n.id}`,
        position: pos,
        title: n.title,
        content: n.content,
        format: "markdown",
        contentHash: createHash("sha256")
          .update(JSON.stringify([n.title, n.content]))
          .digest("hex"),
        capturedAt: "2026-12-13T00:00:00.000Z",
        lastConfirmedAt: null,
        fixtureCaptureDay: null,
      })),
      articleAttributions: [],
    });
  }

  test("B1, B2, H6, M1 baseline, M2 durable ledger & L5 lock: full harness orchestration", async () => {
    const sidecar = buildTestSidecar([
      {
        id: "1001",
        title: "Event One",
        content: "# Event One\n2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
      },
      {
        id: "1002",
        title: "Event Two",
        content: "# Event Two\n2026/12/08 04:00 - 2026/12/15 03:59 (server time)",
      },
      {
        id: "1003",
        title: "Undated Announcement",
        content: "General patch notes with no dates.",
      },
    ]);

    // 1) Dry-run lists excluded & skipped notices and NEVER claims "No findings"
    const dry = await runShadowHarness({
      sidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "dry-run",
      maxSpendUsd: 0.5,
      nowUtc: "2026-12-10T00:00:00.000Z",
    });
    expect(dry.report.totals.excludedNoDateSpans).toBe(1);
    expect(dry.report.totals.noticesSelected).toBe(2);
    expect(dry.report.totals.examinedCount).toBe(0);
    const dryMd = renderAm2pMarkdownReport(dry.report);
    expect(dryMd).toContain("No notices were examined");
    expect(dryMd).toContain("Dry-run skipped (2)");
    expect(dryMd).toContain("Excluded (no date spans, 1)");
    expect(dryMd).not.toContain("No findings or unresolved responses");

    // 2) M1 unpaid baseline: unchanged notices are skipped; new/changed notices are selected
    const baseline = buildShadowBaseline(sidecar, "2026-12-10T00:00:00.000Z");
    const dryAfterBaseline = await runShadowHarness({
      sidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      baseline,
      mode: "dry-run",
      maxSpendUsd: 0.5,
      nowUtc: "2026-12-10T01:00:00.000Z",
    });
    expect(dryAfterBaseline.report.totals.unchangedBaselineSkipped).toBe(2);
    expect(dryAfterBaseline.report.totals.noticesSelected).toBe(0);

    // 3) B1 regression: fake transport returns 2 * max_tokens (131,072) completion tokens;
    // with 384K reservation and cap just above reservation ($0.50), peakUsd MUST stay <= maxSpendUsd!
    const twoXRun = await runShadowHarness({
      sidecar: buildTestSidecar([
        {
          id: "1001",
          title: "Event One",
          content: "# Event One\n2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
        },
      ]),
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "live",
      maxSpendUsd: 0.5,
      apiKey: "test-key",
      nowUtc: "2026-12-10T00:00:00.000Z",
      transport: async () => ({
        status: 200,
        ok: true,
        body: {
          choices: [
            {
              finish_reason: "stop",
              message: {
                content: JSON.stringify({
                  schemaVersion: 1,
                  packetId: "genshin-kqm-ginews:1001",
                  status: "ok",
                  abstentionReason: null,
                  findings: [],
                  uncertainties: [],
                }),
              },
            },
          ],
          usage: {
            prompt_tokens: 4000,
            completion_tokens: AM2P_MAX_OUTPUT_TOKENS * 2,
          },
        },
      }),
    });
    expect(twoXRun.report.budget.peakUsd).toBeLessThanOrEqual(
      twoXRun.report.budget.maxSpendUsd,
    );
    expect(twoXRun.report.budget.stoppedByBudget).toBe(true);

    // 4) H6b missing usage -> charged full 384K reservation (~$0.475), triggers budget stop before packet 2 on $0.60 cap
    const seenBodies: Array<Record<string, unknown>> = [];
    const durableLedger: Am2pDurableLedgerRecord[] = [];
    const missingUsageRun = await runShadowHarness({
      sidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "live",
      maxSpendUsd: 0.6,
      apiKey: "test-key",
      nowUtc: "2026-12-10T00:00:00.000Z",
      onLedgerRecord: (rec) => {
        durableLedger.push(rec);
      },
      transport: async (body) => {
        seenBodies.push(body);
        return {
          status: 200,
          ok: true,
          body: {
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    schemaVersion: 1,
                    packetId: "genshin-kqm-ginews:1001",
                    status: "ok",
                    abstentionReason: null,
                    findings: [],
                    uncertainties: [],
                  }),
                },
              },
            ],
          },
        };
      },
    });
    expect(seenBodies.length).toBe(1);
    expect(seenBodies[0]?.max_tokens).toBe(AM2P_MAX_OUTPUT_TOKENS);
    expect(missingUsageRun.report.ledger[0]?.usageFallback).toBe(true);
    expect(missingUsageRun.report.budget.peakUsd).toBeGreaterThan(0.47);
    expect(missingUsageRun.report.budget.stoppedByBudget).toBe(true);
    expect(missingUsageRun.report.totals.budgetSkipped).toBe(1);
    // M2 ledger has pre-call reservation + post-call settlement
    expect(durableLedger.map((r) => r.type)).toEqual(["reservation", "settlement"]);

    // 5) M2 cumulative cap with unsettled crash reservation blocks next run
    const crashedLedger: Am2pDurableLedgerRecord[] = [
      {
        type: "reservation",
        callId: "crashed-1",
        runId: "r0",
        packetId: "p0",
        noticeId: "0",
        reservedPeakUsd: 0.48,
        atUtc: "2026-12-10T00:00:00.000Z",
      },
    ];
    expect(computeCumulativePeakUsd(crashedLedger)).toBeCloseTo(0.48, 5);
    let callsAfterCrash = 0;
    const blockedByCumulative = await runShadowHarness({
      sidecar: buildTestSidecar([
        {
          id: "1002",
          title: "Event Two",
          content: "# Event Two\n2026/12/08 04:00 - 2026/12/15 03:59 (server time)",
        },
      ]),
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      priorLedgerRecords: crashedLedger,
      mode: "live",
      maxSpendUsd: 0.6,
      maxCumulativeUsd: 0.6,
      apiKey: "test-key",
      transport: async () => {
        callsAfterCrash += 1;
        throw new Error("should be blocked by cumulative cap");
      },
    });
    expect(callsAfterCrash).toBe(0);
    expect(blockedByCumulative.report.budget.stoppedByBudget).toBe(true);
    expect(blockedByCumulative.report.totals.budgetSkipped).toBe(1);

    // 5b) F09 crash-replay regression: when allowRetry=true permits 2 attempts, the pre-call durable
    // reservation MUST reserve 2 * worstCaseUsd so a crash during attempt 2 before settlement blocks
    // a follow-up run from exceeding maxCumulativeUsd.
    const retryCrashLedger: Am2pDurableLedgerRecord[] = [];
    let attemptCount = 0;
    await expect(
      runShadowHarness({
        sidecar: buildTestSidecar([
          {
            id: "1001",
            title: "Event One",
            content: "# Event One\n2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
          },
        ]),
        finalEvents: [],
        cache: { schemaVersion: 3, entries: {} },
        mode: "live",
        maxSpendUsd: 1.0,
        maxCumulativeUsd: 1.0,
        apiKey: "test-key",
        nowUtc: "2026-12-10T00:00:00.000Z",
        onLedgerRecord: (rec) => {
          if (rec.type === "settlement") {
            throw new Error("simulated process crash before settlement");
          }
          retryCrashLedger.push(rec);
        },
        transport: async () => {
          attemptCount += 1;
          if (attemptCount === 1) {
            return { status: 503, ok: false, body: {} };
          }
          return { status: 503, ok: false, body: {} };
        },
      }),
    ).rejects.toThrow("simulated process crash before settlement");
    expect(attemptCount).toBe(2);
    expect(retryCrashLedger).toHaveLength(1);
    expect(retryCrashLedger[0]?.type).toBe("reservation");
    // 2 * worstCaseUsd (~$0.946), NOT 1 * worstCaseUsd (~$0.473)
    expect(computeCumulativePeakUsd(retryCrashLedger)).toBeGreaterThan(0.9);
    let followUpCalls = 0;
    const blockedAfterRetryCrash = await runShadowHarness({
      sidecar: buildTestSidecar([
        {
          id: "1002",
          title: "Event Two",
          content: "# Event Two\n2026/12/08 04:00 - 2026/12/15 03:59 (server time)",
        },
      ]),
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      priorLedgerRecords: retryCrashLedger,
      mode: "live",
      maxSpendUsd: 1.0,
      maxCumulativeUsd: 1.0,
      apiKey: "test-key",
      transport: async () => {
        followUpCalls += 1;
        throw new Error("must not call API when unsettled 2x retry reservation exhausts cumulative cap");
      },
    });
    expect(followUpCalls).toBe(0);
    expect(blockedAfterRetryCrash.report.budget.stoppedByBudget).toBe(true);
    expect(blockedAfterRetryCrash.report.totals.budgetSkipped).toBe(1);

    // 6) B2 interrupted-run regression: Run 1 caches finding, crashes BEFORE commitReportedMarks;
    // Run 2 MUST still re-validate and emit the finding with previouslyReported=false (0 API calls)!
    // Then after commitReportedMarks, Run 3 STILL emits the validated finding with previouslyReported=true!
    const singleSidecar = buildTestSidecar([
      {
        id: "1001",
        title: "Event One",
        content: "# Event One\n2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
      },
    ]);
    const validFindingResponse = JSON.stringify({
      schemaVersion: 1,
      packetId: "genshin-kqm-ginews:1001",
      status: "findings",
      abstentionReason: null,
      findings: [
        makeFinding({
          event: {
            title: "Event One",
            type: "other",
            summary: "Test event.",
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "2026/12/07 04:00", precision: "exact", timeBasis: "server_local", offset: null },
            end: { raw: "2026/12/14 03:59", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/genshin/1001",
            noticeId: "1001",
            section: null,
            quotes: {
              title: "Event One",
              timing: "2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
              extra: null,
            },
          },
        }),
      ],
      uncertainties: [],
    });

    const run1 = await runShadowHarness({
      sidecar: singleSidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "live",
      maxSpendUsd: 0.6,
      apiKey: "test-key",
      nowUtc: "2026-12-10T00:00:00.000Z",
      transport: async () => ({
        status: 200,
        ok: true,
        body: {
          choices: [{ finish_reason: "stop", message: { content: validFindingResponse } }],
          usage: { prompt_tokens: 1000, completion_tokens: 200 },
        },
      }),
    });
    // Simulate crash BEFORE report write: do NOT call commitReportedMarks(run1.cache, run1.pendingReportMarks)
    let rerunCalls = 0;
    const run2AfterCrash = await runShadowHarness({
      sidecar: singleSidecar,
      finalEvents: [],
      cache: run1.cache,
      mode: "live",
      maxSpendUsd: 0.6,
      apiKey: "test-key",
      nowUtc: "2026-12-10T01:00:00.000Z",
      transport: async () => {
        rerunCalls += 1;
        throw new Error("should use cache");
      },
    });
    expect(rerunCalls).toBe(0);
    expect(run2AfterCrash.report.totals.cacheHits).toBe(1);
    expect(run2AfterCrash.report.totals.passedDeterministicChecks).toBe(1);
    expect(run2AfterCrash.report.totals.newAlertPackets).toBe(1);
    expect(run2AfterCrash.report.packets[0]?.previouslyReported).toBe(false);

    // Now commit reported marks (simulating successful report write) -> Run 3 keeps findings visible, badged previouslyReported=true
    const committedCache = commitReportedMarks(
      run2AfterCrash.cache,
      run2AfterCrash.pendingReportMarks,
    );
    const run3AfterCommit = await runShadowHarness({
      sidecar: singleSidecar,
      finalEvents: [],
      cache: committedCache,
      mode: "live",
      maxSpendUsd: 0.6,
      apiKey: "test-key",
      nowUtc: "2026-12-10T02:00:00.000Z",
      transport: async () => {
        throw new Error("should use cache");
      },
    });
    expect(run3AfterCommit.report.totals.passedDeterministicChecks).toBe(1);
    expect(run3AfterCommit.report.totals.previouslyReportedCount).toBe(1);
    expect(run3AfterCommit.report.totals.newAlertPackets).toBe(0);
    expect(run3AfterCommit.report.packets[0]?.previouslyReported).toBe(true);
    expect(renderAm2pMarkdownReport(run3AfterCommit.report)).toContain(
      "previously reported",
    );

    // 7) B2 anchor-appears-later regression: cached unresolved missing_update_anchor automatically
    // re-validates into passed_deterministic_checks (previouslyReported=false) when 7.2 update notice arrives!
    const bpOnlySidecar = buildTestSidecar([
      {
        id: "21974",
        title: '"Sacred Spirit Chronicle" Event Details',
        content:
          '# "Sacred Spirit Chronicle" Event Details\nAfter the Version 7.2 update – <t class="t_lc">2026/12/14 03:59</t>',
      },
    ]);
    const bpFindingJson = JSON.stringify({
      schemaVersion: 1,
      packetId: "genshin-kqm-ginews:21974",
      status: "findings",
      abstentionReason: null,
      findings: [
        makeFinding({
          event: {
            title: "Sacred Spirit Chronicle",
            type: "shop",
            summary: "Battle Pass.",
            recognitionSubjects: [],
            provenanceStatus: "official",
            start: { raw: "After the Version 7.2 update", precision: "unknown", timeBasis: "update_relative", offset: null },
            end: { raw: "2026/12/14 03:59", precision: "exact", timeBasis: "server_local", offset: null },
            additionalDeadlines: [],
          },
          evidence: {
            sourceUrl: "https://example.com/genshin/21974",
            noticeId: "21974",
            section: null,
            quotes: {
              title: '"Sacred Spirit Chronicle" Event Details',
              timing:
                'After the Version 7.2 update – <t class="t_lc">2026/12/14 03:59</t>',
              extra: null,
            },
          },
        }),
      ],
      uncertainties: [],
    });
    const bpRun1 = await runShadowHarness({
      sidecar: bpOnlySidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "live",
      maxSpendUsd: 0.6,
      apiKey: "test-key",
      nowUtc: "2026-12-01T00:00:00.000Z",
      transport: async () => ({
        status: 200,
        ok: true,
        body: {
          choices: [{ finish_reason: "stop", message: { content: bpFindingJson } }],
          usage: { prompt_tokens: 1000, completion_tokens: 200 },
        },
      }),
    });
    expect(bpRun1.report.totals.unresolved).toBe(1);
    const bpCommitted = commitReportedMarks(bpRun1.cache, bpRun1.pendingReportMarks);

    // Now Version 7.2 Update Details notice arrives -> anchorsDigest changes -> 0 API calls for 21974, resolves to draft!
    const bpWithAnchorSidecar = buildTestSidecar([
      {
        id: "21974",
        title: '"Sacred Spirit Chronicle" Event Details',
        content:
          '# "Sacred Spirit Chronicle" Event Details\nAfter the Version 7.2 update – <t class="t_lc">2026/12/14 03:59</t>',
      },
      {
        id: "21970",
        title: "Version 7.2 Update Details",
        content:
          '# Version 7.2 Update Details\nUpdate maintenance begins <t class="t_gl">2026/11/04 06:00</t>',
      },
    ]);
    const bpRun2 = await runShadowHarness({
      sidecar: bpWithAnchorSidecar,
      finalEvents: [],
      cache: bpCommitted,
      mode: "live",
      maxSpendUsd: 0.6,
      onlyNoticeId: "21974",
      apiKey: "test-key",
      nowUtc: "2026-12-01T01:00:00.000Z",
      transport: async () => {
        throw new Error("should use cached 21974 response");
      },
    });
    expect(bpRun2.report.totals.apiCalls).toBe(0);
    expect(bpRun2.report.totals.passedDeterministicChecks).toBe(1);
    expect(bpRun2.report.packets[0]?.previouslyReported).toBe(false);
    expect(
      bpRun2.report.packets[0]?.validation?.findings[0]?.draftEvent?.startsAt,
    ).toBe("2026-11-04T00:00:00.000Z");

    // 8) HTTP 400 (4xx) must NOT be retried (1 attempt only, charged reservation)
    let fourXxCalls = 0;
    const fourXxRun = await runShadowHarness({
      sidecar: singleSidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "live",
      maxSpendUsd: 1.0,
      apiKey: "test-key",
      transport: async () => {
        fourXxCalls += 1;
        return { status: 400, ok: false, body: null };
      },
    });
    expect(fourXxCalls).toBe(1);
    expect(fourXxRun.report.ledger[0]?.attempts).toBe(1);
    expect(fourXxRun.report.budget.peakUsd).toBeGreaterThan(0.47);

    // 9) 5xx failure then success (with $1.00 cap allowing retry) -> 2 attempts, bills failed reservation + success cost
    let retryCalls = 0;
    const retrySuccessRun = await runShadowHarness({
      sidecar: singleSidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "live",
      maxSpendUsd: 1.0,
      apiKey: "test-key",
      transport: async () => {
        retryCalls += 1;
        if (retryCalls === 1) return { status: 503, ok: false, body: null };
        return {
          status: 200,
          ok: true,
          body: {
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    schemaVersion: 1,
                    packetId: "genshin-kqm-ginews:1001",
                    status: "ok",
                    abstentionReason: null,
                    findings: [],
                    uncertainties: [],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 1000, completion_tokens: 100 },
          },
        };
      },
    });
    expect(retryCalls).toBe(2);
    expect(retrySuccessRun.report.ledger[0]?.attempts).toBe(2);
    // F09: ledger[0].reservedPeakUsd matches report.budget.reservedPeakUsd (2x worstCaseUsd when allowRetry=true)
    expect(retrySuccessRun.report.budget.reservedPeakUsd).toBeCloseTo(
      retrySuccessRun.report.ledger[0]!.reservedPeakUsd,
      6,
    );
    expect(retrySuccessRun.report.budget.peakUsd).toBeGreaterThan(
      retrySuccessRun.report.ledger[0]!.reservedPeakUsd / 2,
    );
    expect(retrySuccessRun.report.budget.peakUsd).toBeLessThanOrEqual(
      retrySuccessRun.report.ledger[0]!.reservedPeakUsd,
    );

    // 10) Double 5xx failure -> charges full 2 * worstCaseUsd reservation (matching ledger[0].reservedPeakUsd)
    let doubleFailCalls = 0;
    const doubleFailRun = await runShadowHarness({
      sidecar: singleSidecar,
      finalEvents: [],
      cache: { schemaVersion: 3, entries: {} },
      mode: "live",
      maxSpendUsd: 1.0,
      apiKey: "test-key",
      transport: async () => {
        doubleFailCalls += 1;
        return { status: 502, ok: false, body: null };
      },
    });
    expect(doubleFailCalls).toBe(2);
    expect(doubleFailRun.report.budget.reservedPeakUsd).toBeCloseTo(
      doubleFailRun.report.ledger[0]!.reservedPeakUsd,
      6,
    );
    expect(doubleFailRun.report.budget.peakUsd).toBeCloseTo(
      doubleFailRun.report.ledger[0]!.reservedPeakUsd,
      5,
    );

    // 11) L5 exclusive wx lock prevents concurrent runs
    const lockDir = await mkdtemp(join(tmpdir(), "am2p-lock-"));
    try {
      const lockPath = join(lockDir, "am2p.lock");
      const release = await acquireShadowLock(lockPath);
      await expect(acquireShadowLock(lockPath)).rejects.toThrow(/already held/);
      await release();
      const release2 = await acquireShadowLock(lockPath);
      await release2();
    } finally {
      await rm(lockDir, { recursive: true, force: true });
    }
  });

  test("L4: renderAm2pMarkdownReport escapes model-controlled markdown and prints draft banner", () => {
    const md = renderAm2pMarkdownReport({
      schemaVersion: 2,
      contractVersion: "am-2p-v3",
      domainContextVersion: "am-2p-domain-v2",
      validatorVersion: AM2P_VALIDATOR_VERSION,
      promptHash: "0123456789abcdef0123456789abcdef",
      model: AM2P_MODEL,
      mode: "live",
      generatedAtUtc: "2026-12-13T20:00:00.000Z",
      budget: {
        maxSpendUsd: 0.5,
        maxCumulativeUsd: 0.5,
        priorCumulativePeakUsd: 0,
        cumulativePeakUsd: 0.002,
        actualUsd: 0.001,
        peakUsd: 0.002,
        reservedPeakUsd: 0.475,
        stoppedByBudget: false,
      },
      totals: {
        noticesScanned: 1,
        excludedNoDateSpans: 0,
        unchangedBaselineSkipped: 0,
        noticesSelected: 1,
        examinedCount: 1,
        cacheHits: 0,
        previouslyReportedCount: 0,
        newAlertPackets: 1,
        dryRunSkipped: 0,
        budgetSkipped: 0,
        apiCalls: 1,
        passedDeterministicChecks: 0,
        needsAgentVerification: 0,
        flagOnly: 0,
        rejected: 0,
        unresolved: 1,
      },
      excludedNotices: [],
      ledger: [],
      packets: [
        {
          packetId: "P1",
          sourceId: "s",
          game: "nte",
          noticeId: "1",
          sourceUrl: "https://example.com/1",
          cacheFingerprint: "abc",
          cacheHit: false,
          previouslyReported: false,
          dryRunSkipped: false,
          budgetSkipped: false,
          validation: {
            packetId: "P1",
            noticeId: "1",
            game: "nte",
            modelStatus: "abstain",
            abstentionReason: "Injected [link](https://evil) **bold** <script>",
            envelopeUncertainties: [],
            envelopeError: null,
            publicationYears: [],
            findings: [],
            counts: {
              passedDeterministicChecks: 0,
              needsAgentVerification: 0,
              flagOnly: 0,
              rejected: 0,
              unresolved: 0,
            },
          },
        },
      ],
    });
    expect(md).toContain("Draft handoff only — NOT verified for publication");
    expect(md).toContain("\\[link\\]\\(https://evil\\)");
    expect(md).toContain("\\<script\\>");
  });
});

describe("H5 & M7: Full 37-packet AM-2A regression replay + current-main duplicate identity check", () => {
  test("deriveUpdateAnchors derives day-precision game-keyed anchors from notices and fails closed on conflicts", async () => {
    const fx = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const derived = deriveUpdateAnchors(
      Object.entries(fx.notices).map(([k, content]) => ({
        game: k.split(":")[0] as GameId,
        content,
      })),
    );
    expect(derived["hsr:4.7"]).toEqual({
      game: "hsr",
      version: "4.7",
      startsAt: "2026-11-11T00:00:00.000Z",
      precision: "day",
    });
    expect(derived["zzz:3.4"]).toEqual({
      game: "zzz",
      version: "3.4",
      startsAt: "2026-12-02T00:00:00.000Z",
      precision: "day",
    });
    // Genshin 7.2 Update Details is not in the pinned challenge notices -> absent (not hand-invented!)
    expect(derived["genshin:7.2"]).toBeUndefined();

    // Conflicting update days for same game+version fail closed
    const conflicted = deriveUpdateAnchors([
      {
        game: "genshin",
        title: "Version 7.2 Update Details",
        content: 'Update maintenance begins <t class="t_gl">2026/11/04 06:00</t>',
      },
      {
        game: "genshin",
        title: "Version 7.2 Update Details",
        content: 'Update maintenance begins <t class="t_gl">2026/11/05 06:00</t>',
      },
    ]);
    expect(conflicted["genshin:7.2"]).toBeUndefined();
  });

  test("replays ALL 16 Series 1 (v2) responses with explicit expected outcomes for every finding", async () => {
    const fx = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const v2 = (await Bun.file(
      "docs/evidence/am-2a-v2-responses.json",
    ).json()) as EvidenceLog;
    const anchors = deriveUpdateAnchors(
      Object.entries(fx.notices).map(([k, content]) => ({
        game: k.split(":")[0] as GameId,
        content,
      })),
    );

    expect(v2.packets.length).toBe(16);
    const results = new Map<string, ReturnType<typeof validateAm2pEnvelope>>();

    for (const pkt of v2.packets) {
      const fxp = fx.packets[pkt.packetId]!;
      const env = parseAm2pEnvelopeObject(
        pkt.rawModelResponse,
        pkt.finishReason,
        pkt.reusedFromPacketId ?? pkt.packetId,
      );
      results.set(
        pkt.packetId,
        validateAm2pEnvelope(
          env,
          {
            game: fxp.game,
            sourceId: `replay-${fxp.game}`,
            noticeId: fxp.noticeId,
            sourceUrl: fxp.sourceUrl,
            noticeText: fx.notices[fxp.noticeKey]!,
            mergedWinners: hydrateReplayWinners(
              fxp.game,
              fxp.referenceClockUtc,
              fxp.mergedWinners,
            ),
            nowUtc: fxp.referenceClockUtc,
            updateAnchors: anchors,
          },
          pkt.packetId,
        ),
      );
    }

    // ok / abstain packets
    for (const id of ["PKT-01", "PKT-04", "PKT-05", "PKT-06", "PKT-10"]) {
      expect(results.get(id)!.modelStatus).toBe("ok");
      expect(results.get(id)!.findings.length).toBe(0);
    }
    for (const id of ["PKT-02", "PKT-08"]) {
      expect(results.get(id)!.modelStatus).toBe("abstain");
      expect(results.get(id)!.findings.length).toBe(0);
    }

    // PKT-03: Epitome Invocation
    const p03 = results.get("PKT-03")!.findings[0]!;
    expect(p03.disposition).toBe("passed_deterministic_checks");
    expect(p03.draftEvent?.id).toBe("genshin:epitome-invocation:2026-11-24");
    expect(p03.draftEvent?.endsAt).toBe("2026-12-15T06:59:00.000Z");

    // PKT-07: finish_reason=length -> unresolved
    expect(results.get("PKT-07")!.modelStatus).toBe("unresolved");
    expect(results.get("PKT-07")!.envelopeError?.code).toBe("incomplete_response");

    // PKT-09: update-relative without Genshin 7.2 anchor -> unresolved
    expect(results.get("PKT-09")!.findings[0]?.disposition).toBe("unresolved");
    expect(results.get("PKT-09")!.findings[0]?.codes).toContain("missing_update_anchor");

    // PKT-11: Stygian Onslaught
    const p11 = results.get("PKT-11")!.findings[0]!;
    expect(p11.disposition).toBe("passed_deterministic_checks");
    expect(p11.draftEvent?.id).toBe("genshin:stygian-onslaught:2026-11-11");
    expect(p11.draftEvent?.endsAt).toBe("2026-12-14T19:59:00.000Z");

    // PKT-12: S1 [0] unlisted summary rejected; S1 [1] L3 `<t>02:59</t>.` matches verbatim (no quote_not_verbatim!)
    const p12 = results.get("PKT-12")!.findings;
    expect(p12[0]?.disposition).toBe("rejected");
    expect(p12[0]?.codes).toContain("patch_field_mismatch");
    expect(p12[1]?.codes).not.toContain("quote_not_verbatim");
    expect(p12[1]?.codes).toContain("patch_field_mismatch");

    // PKT-13: all 6 S1 NTE findings rejected/unresolved (especially [0,3,4,5] unsupported_timezone_claim)
    const p13 = results.get("PKT-13")!.findings;
    expect(p13.length).toBe(6);
    for (const idx of [0, 3, 4, 5]) {
      expect(p13[idx]?.disposition).toBe("rejected");
      expect(p13[idx]?.codes).toContain("unsupported_timezone_claim");
    }
    expect(p13[1]?.disposition).toBe("unresolved");
    expect(p13[2]?.disposition).toBe("rejected");

    // PKT-14 / 15 / 16 (S1): canonical 2026-12-02 IDs derived from notice;
    // M7 explicitly documents that S1 [0] (referral Return to Ridu) and [3] (maintenance with null end)
    // pass deterministic syntax checks and require semantic scope filtering by the agent (known S1 FPs).
    for (const id of ["PKT-14", "PKT-15", "PKT-16"]) {
      const fs = results.get(id)!.findings;
      expect(fs.length).toBe(4);
      // [0] out-of-scope referral FP (passes deterministic date checks; agent excludes referral campaigns)
      expect(fs[0]?.disposition).toBe("passed_deterministic_checks");
      expect(fs[0]?.draftEvent?.id).toBe("zzz:return-to-ridu-dreams-reborn:2026-12-02");
      // [1] & [2] real missed ZZZ events with canonical 2026-12-02 day start
      expect(fs[1]?.disposition).toBe("passed_deterministic_checks");
      expect(fs[1]?.draftEvent?.id).toBe(
        "zzz:enigma-of-the-labyrinth-auction-tycoon:2026-12-02",
      );
      expect(fs[1]?.draftEvent?.startsAt).toBe("2026-12-02T00:00:00.000Z");
      expect(fs[1]?.draftEvent?.startPrecision).toBe("day");
      expect(fs[1]?.draftEvent?.endsAt).toBe("2027-01-12T21:59:00.000Z");
      expect(fs[2]?.disposition).toBe("passed_deterministic_checks");
      expect(fs[2]?.draftEvent?.id).toBe(
        "zzz:opening-act-enter-the-knight:2026-12-02",
      );
      // [3] out-of-scope maintenance FP (passes deterministic syntax; agent/v3 excludes maintenance)
      expect(fs[3]?.disposition).toBe("passed_deterministic_checks");
      expect(fs[3]?.draftEvent?.endsAt).toBeNull();
    }
  });

  test("replays ALL 21 Series 2 (v3) responses with full value assertions + current-main duplicate check", async () => {
    const fx = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const v3 = (await Bun.file(
      "docs/evidence/am-2a-v3-responses.json",
    ).json()) as EvidenceLog;
    const anchors = deriveUpdateAnchors(
      Object.entries(fx.notices).map(([k, content]) => ({
        game: k.split(":")[0] as GameId,
        content,
      })),
    );

    expect(v3.packets.length).toBe(21);
    const results = new Map<string, ReturnType<typeof validateAm2pEnvelope>>();

    for (const pkt of v3.packets) {
      const fxp = fx.packets[pkt.packetId]!;
      const env = parseAm2pEnvelopeObject(
        pkt.rawModelResponse,
        pkt.finishReason,
        pkt.reusedFromPacketId ?? pkt.packetId,
      );
      results.set(
        pkt.packetId,
        validateAm2pEnvelope(
          env,
          {
            game: fxp.game,
            sourceId: `replay-${fxp.game}`,
            noticeId: fxp.noticeId,
            sourceUrl: fxp.sourceUrl,
            noticeText: fx.notices[fxp.noticeKey]!,
            mergedWinners: hydrateReplayWinners(
              fxp.game,
              fxp.referenceClockUtc,
              fxp.mergedWinners,
            ),
            nowUtc: fxp.referenceClockUtc,
            updateAnchors: anchors,
          },
          pkt.packetId,
        ),
      );
    }

    // ok / abstain packets
    for (const id of ["PKT-01", "PKT-04", "PKT-05", "PKT-06", "PKT-10", "PKT-21"]) {
      expect(results.get(id)!.modelStatus).toBe("ok");
      expect(results.get(id)!.findings.length).toBe(0);
    }
    for (const id of ["PKT-02", "PKT-08"]) {
      expect(results.get(id)!.modelStatus).toBe("abstain");
      expect(results.get(id)!.findings.length).toBe(0);
    }

    // PKT-03: Genshin 21982 weapon banner
    const p03 = results.get("PKT-03")!.findings[0]!;
    expect(p03.disposition).toBe("passed_deterministic_checks");
    expect(p03.draftEvent?.startsAt).toBe("2026-11-24T00:00:00.000Z");
    expect(p03.draftEvent?.endsAt).toBe("2026-12-15T06:59:00.000Z");
    expect(p03.draftEvent?.regionEnds).toEqual({
      asia: "2026-12-15T06:59:00.000Z",
      europe: "2026-12-15T13:59:00.000Z",
      america: "2026-12-15T19:59:00.000Z",
    });

    // PKT-07: HSR 4.7 Lightward 3 cycles + "During Version 4.7" unresolved
    const p07 = results.get("PKT-07")!.findings;
    expect(p07.length).toBe(4);
    expect(p07[0]?.disposition).toBe("passed_deterministic_checks");
    expect(p07[0]?.draftEvent?.id).toBe("hsr:apocalyptic-shadow-navigators-netherveil:2026-11-16");
    expect(p07[0]?.draftEvent?.endsAt).toBe("2026-12-27T19:59:00.000Z");
    expect(p07[1]?.disposition).toBe("passed_deterministic_checks");
    expect(p07[1]?.draftEvent?.id).toBe("hsr:pure-fiction-fiction-made-truth:2026-11-30");
    expect(p07[1]?.draftEvent?.endsAt).toBe("2027-01-10T19:59:00.000Z");
    expect(p07[2]?.disposition).toBe("passed_deterministic_checks");
    expect(p07[2]?.draftEvent?.id).toBe("hsr:memory-of-chaos-echo-of-darkness:2026-12-14");
    expect(p07[2]?.draftEvent?.endsAt).toBe("2027-01-24T19:59:00.000Z");
    expect(p07[3]?.disposition).toBe("unresolved");
    expect(p07[3]?.codes).toContain("non_date_expression");

    // PKT-09: unresolved without Genshin 7.2 anchor
    expect(results.get("PKT-09")!.findings[0]?.disposition).toBe("unresolved");
    expect(results.get("PKT-09")!.findings[0]?.codes).toContain("missing_update_anchor");

    // PKT-11: Stygian Onslaught
    const p11 = results.get("PKT-11")!.findings[0]!;
    expect(p11.disposition).toBe("passed_deterministic_checks");
    expect(p11.draftEvent?.id).toBe("genshin:stygian-onslaught:2026-11-11");
    expect(p11.draftEvent?.endsAt).toBe("2026-12-14T19:59:00.000Z");

    // PKT-12: [0] valid boundary patch -> needs_agent_verification; [1] silent end mismatch rejected by H4
    const p12 = results.get("PKT-12")!.findings;
    expect(p12[0]?.disposition).toBe("needs_agent_verification");
    expect(p12[0]?.validationMode).toBe("patch_checked");
    expect(p12[0]?.normalizedPatch?.endsAt).toBe("2026-12-13T19:59:00.000Z");
    expect(p12[1]?.disposition).toBe("rejected");
    expect(p12[1]?.codes).toContain("patch_field_mismatch");

    // PKT-13: Fortune's Bounty at day precision carrying 2026
    const p13 = results.get("PKT-13")!.findings[0]!;
    expect(p13.disposition).toBe("passed_deterministic_checks");
    expect(p13.draftEvent?.startsAt).toBe("2026-11-11T00:00:00.000Z");
    expect(p13.draftEvent?.startPrecision).toBe("day");
    expect(p13.draftEvent?.endsAt).toBe("2026-12-23T00:00:00.000Z");
    expect(p13.draftEvent?.endPrecision).toBe("day");

    // PKT-14/15/16: ZZZ Sec. 8 with production-derived 2026-12-02 day anchor!
    for (const id of ["PKT-14", "PKT-15", "PKT-16"]) {
      const fs = results.get(id)!.findings;
      expect(fs.length).toBe(2);
      expect(fs[0]?.disposition).toBe("passed_deterministic_checks");
      expect(fs[0]?.draftEvent?.id).toBe(
        "zzz:enigma-of-the-labyrinth-auction-tycoon:2026-12-02",
      );
      expect(fs[0]?.draftEvent?.startsAt).toBe("2026-12-02T00:00:00.000Z");
      expect(fs[0]?.draftEvent?.startPrecision).toBe("day");
      expect(fs[0]?.draftEvent?.endsAt).toBe("2027-01-12T21:59:00.000Z");
      expect(fs[1]?.disposition).toBe("passed_deterministic_checks");
      expect(fs[1]?.draftEvent?.id).toBe(
        "zzz:opening-act-enter-the-knight:2026-12-02",
      );
      expect(fs[1]?.draftEvent?.startsAt).toBe("2026-12-02T00:00:00.000Z");
      expect(fs[1]?.draftEvent?.endsAt).toBe("2027-01-12T21:59:00.000Z");
    }

    // PKT-17: WuWa 5830
    const p17 = results.get("PKT-17")!.findings[0]!;
    expect(p17.disposition).toBe("passed_deterministic_checks");
    expect(p17.draftEvent?.id).toBe("wuwa:thousand-futures-mirrored-in-snow:2026-12-03");
    expect(p17.draftEvent?.endsAt).toBe("2026-12-21T03:59:00.000Z");

    // PKT-18: HSR 1452 Nameless Honor cutoffs -> needs_agent_verification / patch_checked
    const p18 = results.get("PKT-18")!.findings[0]!;
    expect(p18.disposition).toBe("needs_agent_verification");
    expect(p18.validationMode).toBe("patch_checked");
    expect(p18.additionalDeadlines.map((d) => d.endsAt)).toEqual([
      "2026-12-20T18:59:00.000Z",
      "2026-12-19T19:59:00.000Z",
    ]);

    // PKT-19: Genshin 3364 Ley Line Overflow
    const p19 = results.get("PKT-19")!.findings[0]!;
    expect(p19.disposition).toBe("passed_deterministic_checks");
    expect(p19.draftEvent?.id).toBe("genshin:ley-line-overflow:2026-12-07");
    expect(p19.draftEvent?.endsAt).toBe("2026-12-13T19:59:00.000Z");

    // PKT-20: yearless standalone NTE notice -> rejected missing_year
    const p20 = results.get("PKT-20")!.findings[0]!;
    expect(p20.disposition).toBe("rejected");
    expect(p20.codes).toContain("missing_year");

    // H5: Current-main reviewed-data identity replay — every already-published event
    // in PKT-03, PKT-09, PKT-11, PKT-13, PKT-14, PKT-17, PKT-19 MUST be caught as duplicate_existing_winner!
    const reviewedBatches = await loadReviewedBatches("data/reviewed");
    const reviewedByGame = new Map<GameId, GachaEvent[]>();
    for (const batch of reviewedBatches) {
      reviewedByGame.set(batch.game, batch.events);
    }
    const anchorsWithGenshin72: Record<string, Am2pUpdateAnchor> = {
      ...anchors,
      ...deriveUpdateAnchors([
        {
          game: "genshin",
          title: "Version 7.2 Update Details",
          content: 'Update maintenance begins <t class="t_gl">2026/11/04 06:00</t>',
        },
      ]),
    };

    for (const id of [
      "PKT-03",
      "PKT-09",
      "PKT-11",
      "PKT-13",
      "PKT-14",
      "PKT-17",
      "PKT-19",
    ]) {
      const pkt = v3.packets.find((p) => p.packetId === id)!;
      const fxp = fx.packets[id]!;
      const env = parseAm2pEnvelopeObject(pkt.rawModelResponse, pkt.finishReason, id);
      const dupCheck = validateAm2pEnvelope(
        env,
        {
          game: fxp.game,
          sourceId: `replay-${fxp.game}`,
          noticeId: fxp.noticeId,
          sourceUrl: fxp.sourceUrl,
          noticeText: fx.notices[fxp.noticeKey]!,
          mergedWinners: reviewedByGame.get(fxp.game) ?? [],
          nowUtc: fxp.referenceClockUtc,
          updateAnchors: anchorsWithGenshin72,
        },
        id,
      );
      for (const f of dupCheck.findings) {
        expect(f.disposition).toBe("rejected");
        expect(f.codes).toContain("duplicate_existing_winner");
        expect(f.matchedWinnerId).not.toBeNull();
      }
    }
  });
});
