import { describe, expect, test } from "bun:test";
import {
  AM2P_DOMAIN_CONTEXT,
  AM2P_MODEL,
  AM2P_SYSTEM_PROMPT,
  am2pCacheFingerprint,
  buildAm2pDeepSeekRequest,
  buildAm2pModelPacket,
  calcDeepSeekFlashCostUsd,
  estimateWorstCasePeakUsd,
  normalizeNoticeTextForCache,
} from "../src/editorial/am2p-contract.ts";
import {
  extractPublicationYears,
  parseAm2pEnvelope,
  parseAm2pEnvelopeObject,
  renderAm2pMarkdownReport,
  validateAm2pEnvelope,
  type Am2pUpdateAnchor,
  type Am2pValidationContext,
} from "../src/editorial/am2p-validator.ts";
import { assertShadowOutputPath } from "../scripts/am2p-shadow.ts";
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
    sourceId: "genshin-hoyolab-news",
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

describe("AM-2P contract, packet isolation & cache fingerprinting", () => {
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
      // Extra fields injected at runtime must never leak into serialized packet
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
  });

  test("buildAm2pDeepSeekRequest omits max_tokens and enforces high reasoning", () => {
    const packet = buildAm2pModelPacket({
      packetId: "PKT-REQ",
      game: "genshin",
      sourceId: "genshin-hoyolab-news",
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
    expect("max_tokens" in req).toBe(false);
  });

  test("cache fingerprint matches exact repeats and Steam CDN host swaps, invalidates on change", () => {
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

    const fp1 = am2pCacheFingerprint({
      sourceId: "nte-steamnews-official",
      noticeId: "1851095567576773",
      title: "Tycoon's Deck",
      noticeText: fastlyText,
      parserCandidates: [],
      mergedWinners: [],
    });
    const fp2 = am2pCacheFingerprint({
      sourceId: "nte-steamnews-official",
      noticeId: "1851095567576773",
      title: "Tycoon's Deck",
      noticeText: akamaiText,
      parserCandidates: [],
      mergedWinners: [],
    });
    const fpChangedDate = am2pCacheFingerprint({
      sourceId: "nte-steamnews-official",
      noticeId: "1851095567576773",
      title: "Tycoon's Deck",
      noticeText: fastlyText.replace("Dec 23", "Dec 24"),
      parserCandidates: [],
      mergedWinners: [],
    });
    const fpChangedVersion = am2pCacheFingerprint({
      sourceId: "nte-steamnews-official",
      noticeId: "1851095567576773",
      title: "Tycoon's Deck",
      noticeText: fastlyText,
      parserCandidates: [],
      mergedWinners: [],
      contractVersion: "am-2p-v2",
    });

    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fpChangedDate);
    expect(fp1).not.toBe(fpChangedVersion);
  });

  test("pricing and worst-case budget estimator respect peak/off-peak windows", () => {
    const peakDate = new Date("2026-12-14T07:00:00.000Z"); // Monday 07:00 UTC (peak)
    const offPeakDate = new Date("2026-12-13T15:00:00.000Z"); // Sunday (off-peak)
    const peakCost = calcDeepSeekFlashCostUsd(0, 10_000, 2_000, peakDate);
    const offPeakCost = calcDeepSeekFlashCostUsd(0, 10_000, 2_000, offPeakDate);
    expect(peakCost.tier).toBe("peak");
    expect(offPeakCost.tier).toBe("offPeak");
    expect(peakCost.actualUsd).toBeCloseTo(offPeakCost.actualUsd * 2, 8);
    expect(estimateWorstCasePeakUsd(4000, 4000)).toBeGreaterThan(0.07);
  });
});

describe("AM-2P envelope parsing & failure safety gates", () => {
  test("non-stop finish_reason, empty text, invalid JSON, and schema mismatch become unresolved", () => {
    const truncated = parseAm2pEnvelope('{"schemaVersion":1', "length", "PKT-1");
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) {
      expect(truncated.disposition).toBe("unresolved");
      expect(truncated.code).toBe("incomplete_response");
    }

    const empty = parseAm2pEnvelope("   ", "stop", "PKT-1");
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("invalid_json");

    const badJson = parseAm2pEnvelope("{not json}", "stop", "PKT-1");
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) expect(badJson.code).toBe("invalid_json");

    const badContract = parseAm2pEnvelope(
      JSON.stringify({
        schemaVersion: 1,
        packetId: "PKT-1",
        status: "abstain",
        abstentionReason: null,
        findings: [],
        uncertainties: [],
      }),
      "stop",
      "PKT-1",
    );
    expect(badContract.ok).toBe(false);
    if (!badContract.ok) expect(badContract.code).toBe("contract_mismatch");

    const wrongId = parseAm2pEnvelope(
      JSON.stringify({
        schemaVersion: 1,
        packetId: "PKT-OTHER",
        status: "ok",
        abstentionReason: null,
        findings: [],
        uncertainties: [],
      }),
      "stop",
      "PKT-1",
    );
    expect(wrongId.ok).toBe(false);
    if (!wrongId.ok) expect(wrongId.code).toBe("contract_mismatch");
  });

  test("rejects yearless notice (PKT-20 class) even when CDN URL contains a year", () => {
    const noticeText =
      '![img](https://cdn.example.com/2026/12/banner.png)\n# "Tycoon\'s Deck" Limited-Time Event\nDec 2 (after update) – Dec 23, 05:59 (UTC+8)';
    expect(extractPublicationYears(noticeText)).toEqual([]);

    const env = makeEnvelope([
      makeFinding({
        event: {
          title: '"Tycoon\'s Deck" Limited-Time Event',
          type: "other",
          summary: "Board game event.",
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "Dec 2 (after update)",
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
          sourceUrl: "https://example.com/nte/pkt20",
          noticeId: "1851095567576773",
          section: "Duration",
          quotes: {
            title: '"Tycoon\'s Deck" Limited-Time Event',
            timing: "Dec 2 (after update) – Dec 23, 05:59 (UTC+8)",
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
        noticeId: "1851095567576773",
        sourceUrl: "https://example.com/nte/pkt20",
        noticeText,
        mergedWinners: [],
        nowUtc: "2026-12-13T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("rejected");
    expect(res.findings[0]?.codes).toContain("missing_year");
  });

  test("rejects fabricated year inserted into raw string not present in notice", () => {
    const noticeText =
      "Event: Winter Challenge\nDuration: Dec 2 – Dec 23, 05:59 (UTC+8)";
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "Winter Challenge",
          type: "challenge",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "2026-12-02",
            precision: "day",
            timeBasis: "day_only",
            offset: null,
          },
          end: {
            raw: "2026-12-23 05:59 (UTC+8)",
            precision: "exact",
            timeBasis: "fixed_offset",
            offset: "+08:00",
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/nte/fab",
          noticeId: "99",
          section: null,
          quotes: {
            title: "Winter Challenge",
            timing: "Dec 2 – Dec 23, 05:59 (UTC+8)",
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
        noticeId: "99",
        sourceUrl: "https://example.com/nte/fab",
        noticeText,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("rejected");
    expect(res.findings[0]?.codes).toContain("raw_not_verbatim");
  });

  test("rejects yearless date when publication contains 2 distinct literal years", () => {
    const noticeText =
      "Patch covers 2026 and 2027 schedules.\n# Frost Trial\nNov 15 – Nov 29 (UTC+8)";
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "Frost Trial",
          type: "challenge",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "Nov 15",
            precision: "day",
            timeBasis: "day_only",
            offset: null,
          },
          end: {
            raw: "Nov 29 (UTC+8)",
            precision: "day",
            timeBasis: "day_only",
            offset: null,
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/nte/2yr",
          noticeId: "100",
          section: null,
          quotes: {
            title: "Frost Trial",
            timing: "Nov 15 – Nov 29 (UTC+8)",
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
        noticeId: "100",
        sourceUrl: "https://example.com/nte/2yr",
        noticeText,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("rejected");
    expect(res.findings[0]?.codes).toContain("ambiguous_publication_year");
  });

  test("rejects Dec->Jan rollover without explicit year on end boundary", () => {
    const noticeText =
      "Maintenance on Dec 1, 2026.\n# New Year Check-In\nDec 20 – Jan 10, 05:59 (UTC+8)";
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "New Year Check-In",
          type: "login",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "Dec 20",
            precision: "day",
            timeBasis: "day_only",
            offset: null,
          },
          end: {
            raw: "Jan 10, 05:59 (UTC+8)",
            precision: "exact",
            timeBasis: "fixed_offset",
            offset: "+08:00",
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/nte/rollover",
          noticeId: "101",
          section: null,
          quotes: {
            title: "New Year Check-In",
            timing: "Dec 20 – Jan 10, 05:59 (UTC+8)",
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
        noticeId: "101",
        sourceUrl: "https://example.com/nte/rollover",
        noticeText,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("rejected");
    expect(res.findings[0]?.codes).toContain("implicit_year_rollover");
  });

  test("rejects NTE bare (server time) claimed as exact or +08:00, accepts day precision", () => {
    const noticeText =
      'Maintenance: Nov 11, 2026.\n"Fortune\'s Bounty" Event\nNov 11 (after update) – Dec 23, 05:59 (server time)';

    const badEnv = makeEnvelope([
      makeFinding({
        event: {
          title: '"Fortune\'s Bounty" Event',
          type: "login",
          summary: "Check-in event.",
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "Nov 11 (after update)",
            precision: "day",
            timeBasis: "update_relative",
            offset: null,
          },
          end: {
            raw: "Dec 23, 05:59 (server time)",
            precision: "exact",
            timeBasis: "server_local",
            offset: "+08:00",
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/nte/15",
          noticeId: "15",
          section: null,
          quotes: {
            title: '"Fortune\'s Bounty" Event',
            timing: "Nov 11 (after update) – Dec 23, 05:59 (server time)",
            extra: null,
          },
        },
      }),
    ]);

    const badRes = validateAm2pEnvelope(
      badEnv,
      {
        game: "nte",
        sourceId: "nte-steamnews-official",
        noticeId: "15",
        sourceUrl: "https://example.com/nte/15",
        noticeText,
        mergedWinners: [],
        nowUtc: "2026-12-13T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(badRes.findings[0]?.disposition).toBe("rejected");
    expect(badRes.findings[0]?.codes).toContain("unsupported_timezone_claim");

    const goodEnv = makeEnvelope([
      makeFinding({
        event: {
          title: '"Fortune\'s Bounty" Event',
          type: "login",
          summary: "Check-in event.",
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "Nov 11 (after update)",
            precision: "day",
            timeBasis: "update_relative",
            offset: null,
          },
          end: {
            raw: "Dec 23, 05:59 (server time)",
            precision: "day",
            timeBasis: "day_only",
            offset: null,
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/nte/15",
          noticeId: "15",
          section: null,
          quotes: {
            title: '"Fortune\'s Bounty" Event',
            timing: "Nov 11 (after update) – Dec 23, 05:59 (server time)",
            extra: null,
          },
        },
      }),
    ]);

    const goodRes = validateAm2pEnvelope(
      goodEnv,
      {
        game: "nte",
        sourceId: "nte-steamnews-official",
        noticeId: "15",
        sourceUrl: "https://example.com/nte/15",
        noticeText,
        mergedWinners: [],
        nowUtc: "2026-12-13T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(goodRes.findings[0]?.disposition).toBe("accepted");
    expect(goodRes.findings[0]?.validationMode).toBe("reviewed_batch_materialized");
    expect(goodRes.findings[0]?.materializedEvent?.startsAt).toBe(
      "2026-11-11T00:00:00.000Z",
    );
    expect(goodRes.findings[0]?.materializedEvent?.endsAt).toBe(
      "2026-12-23T00:00:00.000Z",
    );
    expect(goodRes.findings[0]?.materializedEvent?.endPrecision).toBe("day");
  });

  test("marks non-date expression like 'During Version 4.7' as unresolved", () => {
    const noticeText = "# Grab Your Opening Gifts\nAvailability: During Version 4.7";
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "Grab Your Opening Gifts",
          type: "login",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "During Version 4.7",
            precision: "day",
            timeBasis: "day_only",
            offset: null,
          },
          end: {
            raw: "During Version 4.7",
            precision: "day",
            timeBasis: "day_only",
            offset: null,
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/hsr/1457",
          noticeId: "1457",
          section: null,
          quotes: {
            title: "Grab Your Opening Gifts",
            timing: "During Version 4.7",
            extra: null,
          },
        },
      }),
    ]);

    const res = validateAm2pEnvelope(
      env,
      {
        game: "hsr",
        sourceId: "hsr-hoyolab-news",
        noticeId: "1457",
        sourceUrl: "https://example.com/hsr/1457",
        noticeText,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("unresolved");
    expect(res.findings[0]?.codes).toContain("non_date_expression");
  });

  test("rejects non-verbatim quotes and wrong-event timing quote mismatch", () => {
    const noticeText =
      "# Event A\n2026/12/01 10:00 - 2026/12/10 03:59 (server time)\n# Event B\n2026/12/15 10:00 - 2026/12/25 03:59 (server time)";
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "Event A",
          type: "other",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "2026/12/01 10:00",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
          end: {
            raw: "2026/12/10 03:59",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/genshin/1",
          noticeId: "1",
          section: null,
          quotes: {
            title: "Event A",
            // Wrong event's timing quote!
            timing: "2026/12/15 10:00 - 2026/12/25 03:59 (server time)",
            extra: null,
          },
        },
      }),
    ]);

    const res = validateAm2pEnvelope(
      env,
      {
        game: "genshin",
        sourceId: "genshin-hoyolab-news",
        noticeId: "1",
        sourceUrl: "https://example.com/genshin/1",
        noticeText,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("rejected");
    expect(res.findings[0]?.codes).toContain("quote_not_verbatim");
  });

  test("downgrades 02:59 purchase cutoff swap for 03:59 event end to flag_only", () => {
    const target = makeWinner({
      id: "hsr:version-4-7-nameless-honor:2026-11-11",
      game: "hsr",
      title: "Version 4.7 Nameless Honor",
      sourceId: "hsr-hoyolab-news",
      extractionMethod: "parser",
      startsAt: "2026-11-11T00:00:00.000Z",
      endsAt: "2026-12-20T19:59:00.000Z", // 2026/12/21 03:59 (UTC+8)
      regionEnds: {
        asia: "2026-12-20T19:59:00.000Z",
        europe: "2026-12-21T02:59:00.000Z",
        america: "2026-12-21T08:59:00.000Z",
      },
    });
    const noticeText =
      "Version 4.7 Nameless Honor ends 2026/12/21 03:59:00 (server). Nameless Glory will no longer be available for purchase at 2026/12/21 02:59:00 (server).";

    const env = makeEnvelope([
      makeFinding({
        kind: "wrong_boundary",
        action: "patch_existing",
        targetEventId: target.id,
        patchFields: ["endsAt"],
        event: {
          title: null,
          type: null,
          summary: null,
          start: null,
          end: {
            raw: "2026/12/21 02:59:00 (server)",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: target.sourceUrl,
          noticeId: "1452",
          section: "Purchase Cutoff",
          quotes: {
            title: "Version 4.7 Nameless Honor",
            timing:
              "Nameless Glory will no longer be available for purchase at 2026/12/21 02:59:00 (server).",
            extra: null,
          },
        },
      }),
    ]);

    const res = validateAm2pEnvelope(
      env,
      {
        game: "hsr",
        sourceId: "hsr-hoyolab-news",
        noticeId: "1452",
        sourceUrl: target.sourceUrl,
        noticeText,
        mergedWinners: [target],
        nowUtc: "2026-12-13T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("flag_only");
    expect(res.findings[0]?.codes).toContain("possible_cutoff_vs_end_swap");
  });

  test("protects existing winners & reviewed records from duplicate candidates or silent patches", () => {
    const reviewedWinner = makeWinner({
      id: "genshin:ley-line-overflow:2026-12-07",
      sourceId: "reviewed-genshin",
      extractionMethod: "manual",
    });
    const noticeText =
      "Ley Line Overflow Event\n2026/12/07 04:00 - 2026/12/14 03:59 (server time)";

    // 1) Title variant duplicating existing winner
    const dupEnv = makeEnvelope([
      makeFinding({
        event: {
          title: "Ley Line Overflow Event",
          type: "other",
          summary: "Double drops.",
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
        evidence: {
          sourceUrl: reviewedWinner.sourceUrl,
          noticeId: "3364",
          section: null,
          quotes: {
            title: "Ley Line Overflow Event",
            timing: "2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
            extra: null,
          },
        },
      }),
    ]);
    const dupRes = validateAm2pEnvelope(
      dupEnv,
      {
        game: "genshin",
        sourceId: "genshin-hoyolab-news",
        noticeId: "3364",
        sourceUrl: reviewedWinner.sourceUrl,
        noticeText,
        mergedWinners: [reviewedWinner],
        nowUtc: "2026-12-12T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(dupRes.findings[0]?.disposition).toBe("rejected");
    expect(dupRes.findings[0]?.codes).toContain("duplicate_existing_winner");
    expect(dupRes.findings[0]?.matchedWinnerId).toBe(reviewedWinner.id);

    // 2) Patch targeting authoritative reviewed winner -> downgraded to flag_only
    const patchEnv = makeEnvelope([
      makeFinding({
        kind: "wrong_boundary",
        action: "patch_existing",
        targetEventId: reviewedWinner.id,
        patchFields: ["endsAt"],
        event: {
          start: null,
          end: {
            raw: "2026/12/14 03:59",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
        },
        evidence: {
          sourceUrl: reviewedWinner.sourceUrl,
          noticeId: "3364",
          section: null,
          quotes: {
            title: "Ley Line Overflow Event",
            timing: "2026/12/07 04:00 - 2026/12/14 03:59 (server time)",
            extra: null,
          },
        },
      }),
    ]);
    const patchRes = validateAm2pEnvelope(
      patchEnv,
      {
        game: "genshin",
        sourceId: "genshin-hoyolab-news",
        noticeId: "3364",
        sourceUrl: reviewedWinner.sourceUrl,
        noticeText,
        mergedWinners: [reviewedWinner],
        nowUtc: "2026-12-12T00:00:00.000Z",
      },
      "PKT-TEST",
    );
    expect(patchRes.findings[0]?.disposition).toBe("flag_only");
    expect(patchRes.findings[0]?.codes).toContain("targets_reviewed_winner");
  });

  test("handles update-relative start with/without anchor, reversed dates, expiry, and server_local offset override", () => {
    const noticeText =
      "Sacred Spirit Chronicle\nAfter the Version 7.2 update - 2026/12/14 03:59 (server time)";
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "Sacred Spirit Chronicle",
          type: "shop",
          summary: "Battle Pass.",
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "After the Version 7.2 update",
            precision: "unknown",
            timeBasis: "update_relative",
            offset: null,
          },
          end: {
            raw: "2026/12/14 03:59",
            precision: "exact",
            timeBasis: "server_local",
            // Model erroneously puts +08:00 on multi-region server_local; validator ignores it and computes all 3 regions
            offset: "+08:00",
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/genshin/21974",
          noticeId: "21974",
          section: null,
          quotes: {
            title: "Sacred Spirit Chronicle",
            timing:
              "After the Version 7.2 update - 2026/12/14 03:59 (server time)",
            extra: null,
          },
        },
      }),
    ]);

    const baseCtx: Am2pValidationContext = {
      game: "genshin",
      sourceId: "genshin-hoyolab-news",
      noticeId: "21974",
      sourceUrl: "https://example.com/genshin/21974",
      noticeText,
      mergedWinners: [],
    };

    // Missing update anchor -> unresolved
    const noAnchor = validateAm2pEnvelope(env, baseCtx, "PKT-TEST");
    expect(noAnchor.findings[0]?.disposition).toBe("unresolved");
    expect(noAnchor.findings[0]?.codes).toContain("missing_update_anchor");

    const anchors: Record<string, Am2pUpdateAnchor> = {
      "7.2": { startsAt: "2026-11-04T03:00:00.000Z", precision: "exact" },
    };

    // Expired in Asia (19:59Z Dec 13) but still active in America (08:59Z Dec 14) -> accepted!
    const activeAmerica = validateAm2pEnvelope(
      env,
      { ...baseCtx, updateAnchors: anchors, nowUtc: "2026-12-14T05:00:00.000Z" },
      "PKT-TEST",
    );
    expect(activeAmerica.findings[0]?.disposition).toBe("accepted");
    expect(activeAmerica.findings[0]?.warnings).toContain(
      "ignored_model_offset_on_server_local:end:+08:00",
    );
    expect(activeAmerica.findings[0]?.materializedEvent?.regionEnds).toEqual({
      asia: "2026-12-13T19:59:00.000Z",
      europe: "2026-12-14T02:59:00.000Z",
      america: "2026-12-14T08:59:00.000Z",
    });

    // Expired in all regions (after America 08:59Z Dec 14) -> rejected!
    const expiredAll = validateAm2pEnvelope(
      env,
      { ...baseCtx, updateAnchors: anchors, nowUtc: "2026-12-14T09:00:00.000Z" },
      "PKT-TEST",
    );
    expect(expiredAll.findings[0]?.disposition).toBe("rejected");
    expect(expiredAll.findings[0]?.codes).toContain("expired_all_regions");

    // Reversed boundary (anchor after end) -> rejected!
    const reversed = validateAm2pEnvelope(
      env,
      {
        ...baseCtx,
        updateAnchors: {
          "7.2": { startsAt: "2026-12-20T00:00:00.000Z", precision: "day" },
        },
      },
      "PKT-TEST",
    );
    expect(reversed.findings[0]?.disposition).toBe("rejected");
    expect(reversed.findings[0]?.codes).toContain("reversed_boundary");
  });

  test("rejects invalid calendar date (Feb 30) and day->exact upgrade without clock time", () => {
    const noticeText = "Event X\n2026/02/30 04:00 - 2026/03/05 (server time)";
    const env = makeEnvelope([
      makeFinding({
        event: {
          title: "Event X",
          type: "other",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "2026/02/30 04:00",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
          end: {
            raw: "2026/03/05",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/x",
          noticeId: "x",
          section: null,
          quotes: {
            title: "Event X",
            timing: "2026/02/30 04:00 - 2026/03/05 (server time)",
            extra: null,
          },
        },
      }),
    ]);

    const res = validateAm2pEnvelope(
      env,
      {
        game: "genshin",
        sourceId: "genshin-hoyolab-news",
        noticeId: "x",
        sourceUrl: "https://example.com/x",
        noticeText,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(res.findings[0]?.disposition).toBe("rejected");
    expect(res.findings[0]?.codes).toContain("invalid_calendar_date");

    // Valid start, day-only end claimed as exact -> unsupported_precision_upgrade
    const noticeText2 = "Event Y\n2026/03/01 04:00 - 2026/03/05 (server time)";
    const env2 = makeEnvelope([
      makeFinding({
        event: {
          title: "Event Y",
          type: "other",
          summary: null,
          recognitionSubjects: [],
          provenanceStatus: "official",
          start: {
            raw: "2026/03/01 04:00",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
          end: {
            raw: "2026/03/05",
            precision: "exact",
            timeBasis: "server_local",
            offset: null,
          },
          additionalDeadlines: [],
        },
        evidence: {
          sourceUrl: "https://example.com/y",
          noticeId: "y",
          section: null,
          quotes: {
            title: "Event Y",
            timing: "2026/03/01 04:00 - 2026/03/05 (server time)",
            extra: null,
          },
        },
      }),
    ]);
    const res2 = validateAm2pEnvelope(
      env2,
      {
        game: "genshin",
        sourceId: "genshin-hoyolab-news",
        noticeId: "y",
        sourceUrl: "https://example.com/y",
        noticeText: noticeText2,
        mergedWinners: [],
      },
      "PKT-TEST",
    );
    expect(res2.findings[0]?.disposition).toBe("rejected");
    expect(res2.findings[0]?.codes).toContain("unsupported_precision_upgrade");
  });

  test("shadow output path guard refuses public/ and data/reviewed/ targets", async () => {
    await expect(
      assertShadowOutputPath("public/data/events.v1.json"),
    ).rejects.toThrow(/public\/ or data\/reviewed\//);
    await expect(
      assertShadowOutputPath("public/am2p-report.json"),
    ).rejects.toThrow(/public\/ or data\/reviewed\//);
    await expect(
      assertShadowOutputPath("data/reviewed/genshin.json"),
    ).rejects.toThrow(/public\/ or data\/reviewed\//);
    await expect(
      assertShadowOutputPath("DATA\\REVIEWED\\nte.json"),
    ).rejects.toThrow(/public\/ or data\/reviewed\//);

    const safe = await assertShadowOutputPath("tmp/am2p/report.v1.json");
    expect(safe.toLowerCase()).toContain("tmp");
  });
});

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
      type: w.type as GachaEvent["type"],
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

describe("AM-2A retained response regression replay (offline, zero snapshots, zero git show)", () => {
  const replayAnchors: Record<string, Am2pUpdateAnchor> = {
    "7.2": { startsAt: "2026-11-04T03:00:00.000Z", precision: "exact" },
    "4.7": { startsAt: "2026-11-11T03:00:00.000Z", precision: "exact" },
    "3.4": { startsAt: "2026-11-25T03:00:00.000Z", precision: "exact" },
  };

  test("replays all 16 Series 1 (v2) responses and catches truncated PKT-07 + NTE +08:00 claims", async () => {
    const fixture = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const v2 = (await Bun.file(
      "docs/evidence/am-2a-v2-responses.json",
    ).json()) as EvidenceLog;

    expect(v2.packets.length).toBe(16);
    const byId = new Map<string, ReturnType<typeof validateAm2pEnvelope>>();

    for (const pkt of v2.packets) {
      const fx = fixture.packets[pkt.packetId]!;
      const noticeText = fixture.notices[fx.noticeKey]!;
      const winners = hydrateReplayWinners(
        fx.game,
        fx.referenceClockUtc,
        fx.mergedWinners,
      );
      const env = parseAm2pEnvelopeObject(
        pkt.rawModelResponse,
        pkt.finishReason,
        pkt.reusedFromPacketId ?? pkt.packetId,
      );
      const res = validateAm2pEnvelope(
        env,
        {
          game: fx.game,
          sourceId: `replay-${fx.game}`,
          noticeId: fx.noticeId,
          sourceUrl: fx.sourceUrl,
          noticeText,
          mergedWinners: winners,
          nowUtc: fx.referenceClockUtc,
          updateAnchors: replayAnchors,
        },
        pkt.packetId,
      );
      byId.set(pkt.packetId, res);
    }

    // S1 PKT-07 truncated on finish_reason=length -> unresolved
    const p07 = byId.get("PKT-07")!;
    expect(p07.modelStatus).toBe("unresolved");
    expect(p07.envelopeError?.code).toBe("incomplete_response");

    // S1 PKT-13 NTE (server time) findings with +08:00 must ALL be rejected!
    const p13 = byId.get("PKT-13")!;
    for (const idx of [0, 3, 4, 5]) {
      expect(p13.findings[idx]?.disposition).toBe("rejected");
      expect(p13.findings[idx]?.codes).toContain("unsupported_timezone_claim");
    }
  });

  test("replays all 21 Series 2 (v3) responses: rejects PKT-20, accepts Fortune's Bounty at day, materializes valid candidates", async () => {
    const fixture = (await Bun.file(
      "test/fixtures/am2p/am2a-replay-notices.json",
    ).json()) as ReplayFixture;
    const v3 = (await Bun.file(
      "docs/evidence/am-2a-v3-responses.json",
    ).json()) as EvidenceLog;

    expect(v3.packets.length).toBe(21);
    const byId = new Map<string, ReturnType<typeof validateAm2pEnvelope>>();

    for (const pkt of v3.packets) {
      const fx = fixture.packets[pkt.packetId]!;
      const noticeText = fixture.notices[fx.noticeKey]!;
      const winners = hydrateReplayWinners(
        fx.game,
        fx.referenceClockUtc,
        fx.mergedWinners,
      );
      const env = parseAm2pEnvelopeObject(
        pkt.rawModelResponse,
        pkt.finishReason,
        pkt.reusedFromPacketId ?? pkt.packetId,
      );
      const res = validateAm2pEnvelope(
        env,
        {
          game: fx.game,
          sourceId: `replay-${fx.game}`,
          noticeId: fx.noticeId,
          sourceUrl: fx.sourceUrl,
          noticeText,
          mergedWinners: winners,
          nowUtc: fx.referenceClockUtc,
          updateAnchors: replayAnchors,
        },
        pkt.packetId,
      );
      byId.set(pkt.packetId, res);
    }

    // PKT-20 (yearless standalone NTE notice): MUST be rejected with missing_year!
    const p20 = byId.get("PKT-20")!;
    expect(p20.findings.length).toBe(1);
    expect(p20.findings[0]?.disposition).toBe("rejected");
    expect(p20.findings[0]?.codes).toContain("missing_year");

    // PKT-13 (NTE 1.5 patch notes with literal 2026): Fortune's Bounty accepted at day precision!
    const p13 = byId.get("PKT-13")!;
    expect(p13.findings.length).toBe(1);
    expect(p13.findings[0]?.disposition).toBe("accepted");
    expect(p13.findings[0]?.validationMode).toBe("reviewed_batch_materialized");
    expect(p13.findings[0]?.materializedEvent?.startsAt).toBe(
      "2026-11-11T00:00:00.000Z",
    );
    expect(p13.findings[0]?.materializedEvent?.endsAt).toBe(
      "2026-12-23T00:00:00.000Z",
    );
    expect(p13.findings[0]?.materializedEvent?.endPrecision).toBe("day");

    // PKT-07 (HSR 4.7 update): 3 Lightward cycles accepted & materialized; "During Version 4.7" -> unresolved
    const p07 = byId.get("PKT-07")!;
    expect(p07.findings.length).toBe(4);
    for (const idx of [0, 1, 2]) {
      expect(p07.findings[idx]?.disposition).toBe("accepted");
      expect(p07.findings[idx]?.validationMode).toBe(
        "reviewed_batch_materialized",
      );
      expect(p07.findings[idx]?.materializedEvent?.regionScoped).toBe(true);
    }
    expect(p07.findings[3]?.disposition).toBe("unresolved");
    expect(p07.findings[3]?.codes).toContain("non_date_expression");

    // PKT-03 (Genshin 21982 weapon banner), PKT-17 (WuWa 5830 Hiyuki), PKT-19 (Genshin 3364 Ley Line Overflow)
    expect(byId.get("PKT-03")!.findings[0]?.disposition).toBe("accepted");
    expect(byId.get("PKT-17")!.findings[0]?.disposition).toBe("accepted");
    expect(byId.get("PKT-17")!.findings[0]?.materializedEvent?.id).toBe(
      "wuwa:thousand-futures-mirrored-in-snow:2026-12-03",
    );
    expect(byId.get("PKT-19")!.findings[0]?.disposition).toBe("accepted");
    expect(byId.get("PKT-19")!.findings[0]?.materializedEvent?.id).toBe(
      "genshin:ley-line-overflow:2026-12-07",
    );

    // PKT-14 (ZZZ Sec. 8): both missed events accepted with update anchor 3.4
    const p14 = byId.get("PKT-14")!;
    expect(p14.findings.length).toBe(2);
    expect(p14.findings[0]?.disposition).toBe("accepted");
    expect(p14.findings[1]?.disposition).toBe("accepted");

    // PKT-18 (HSR 1452 Nameless Honor cutoffs): patch_existing checked with validationMode='patch_checked'
    const p18 = byId.get("PKT-18")!;
    expect(p18.findings.length).toBe(1);
    expect(p18.findings[0]?.disposition).toBe("accepted");
    expect(p18.findings[0]?.validationMode).toBe("patch_checked");
    expect(p18.findings[0]?.additionalDeadlines.length).toBeGreaterThanOrEqual(1);

    // Smoke-test Markdown report renderer
    const md = renderAm2pMarkdownReport({
      schemaVersion: 1,
      contractVersion: "am-2p-v1",
      domainContextVersion: "am-2p-domain-v1",
      promptHash: "0123456789abcdef0123456789abcdef",
      model: AM2P_MODEL,
      mode: "dry-run",
      generatedAtUtc: "2026-12-13T20:00:00.000Z",
      budget: {
        maxSpendUsd: 0.5,
        actualUsd: 0,
        peakUsd: 0,
        reservedPeakUsd: 0,
        stoppedByBudget: false,
      },
      totals: {
        noticesScanned: 21,
        noticesSelected: 21,
        cacheHits: 0,
        apiCalls: 0,
        accepted: 1,
        flagOnly: 0,
        rejected: 1,
        unresolved: 1,
      },
      packets: [
        {
          packetId: "PKT-20",
          sourceId: "nte-steamnews-official",
          game: "nte",
          noticeId: "1851095567576773",
          sourceUrl: "https://example.com/pkt20",
          cacheFingerprint: "abc",
          cacheHit: false,
          dryRunSkipped: false,
          budgetSkipped: false,
          validation: p20,
        },
      ],
    });
    expect(md).toContain("AM-2P Shadow Validation Report");
    expect(md).toContain("missing_year");
  });
});
