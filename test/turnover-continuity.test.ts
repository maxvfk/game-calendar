import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  annotations,
  outputs,
  parseArgs,
  persistTurnoverReport,
  runRefresh,
  stepSummary,
  type RefreshOptions,
  type RefreshSummary,
  type RobotsGate,
} from "../scripts/refresh-sources.ts";
import {
  buildListBotCommentsArgs,
  createGhTurnoverClient,
  runTurnoverIssueCli,
} from "../scripts/turnover-continuity-issue.ts";
import { adapterById } from "../src/ingest/adapters/index.ts";
import type { Adapter } from "../src/ingest/adapters/types.ts";
import { SnapshotStore } from "../src/ingest/snapshots.ts";
import {
  evaluateEventActive,
  evaluateGameTurnoverContinuity,
  findLostActiveEvents,
  formatTurnoverSummaryMarkdown,
  formatTurnoverWarning,
  type TurnoverRunReport,
} from "../src/ingest/turnover-continuity.ts";
import {
  applyTurnoverIssue,
  itemsFromTurnoverReport,
  keysFromTurnoverBody,
  linesFromTurnoverBody,
  planTurnoverIssue,
  TURNOVER_ISSUE_TITLE,
  type TurnoverIssueClient,
} from "../src/ingest/turnover-issue.ts";
import type { GachaEvent } from "../src/shared/schema.ts";

function makeEvent(overrides: Partial<GachaEvent> = {}): GachaEvent {
  return {
    id: "genshin:sample-event:2026-11-20",
    game: "genshin",
    title: "Sample Event",
    type: "other",
    summary: null,
    startsAt: "2026-11-20T00:00:00.000Z",
    startPrecision: "day",
    endsAt: "2026-12-01T00:00:00.000Z",
    endPrecision: "exact",
    regionScoped: false,
    regionEnds: null,
    sourceUrl: "https://example.test/events/1",
    sourceId: "genshin-kqm-ginews",
    status: "published",
    confidence: 0.9,
    extractionMethod: "parser",
    version: 1,
    firstSeenAt: "2026-11-20T00:00:00.000Z",
    updatedAt: "2026-11-20T00:00:00.000Z",
    ...overrides,
  };
}

describe("turnover continuity — unit checks", () => {
  const NOW = "2026-11-30T01:00:00.000Z";

  test("treats endsAt: null (unknown end) as active", () => {
    const unknown = makeEvent({
      id: "hsr:unknown-end:2026-11-01",
      game: "hsr",
      title: "Open-Ended Campaign",
      endsAt: null,
      endPrecision: "unknown",
    });

    const evalResult = evaluateEventActive(unknown, NOW);
    expect(evalResult).toEqual({
      active: true,
      latestEndUtc: null,
      reason: "unknown_end",
    });

    const report = findLostActiveEvents([unknown], [], NOW);
    expect(report.previousActiveCount).toBe(1);
    expect(report.lost).toEqual([
      {
        id: unknown.id,
        title: unknown.title,
        sourceUrl: unknown.sourceUrl,
        endsAt: null,
        endPrecision: "unknown",
        regionEnds: null,
        latestEndUtc: null,
        reason: "unknown_end",
      },
    ]);
  });

  test("catches regionScoped events expired in Asia but still live in Europe/America", () => {
    const regional = makeEvent({
      id: "hsr:regional-phase:2026-11-01",
      game: "hsr",
      title: "Regional Phase",
      // Asia already ended 2026-11-29T19:59Z, while Europe (02:59Z) and America (08:59Z) are still open at 01:00Z.
      endsAt: "2026-11-29T19:59:00.000Z",
      endPrecision: "exact",
      regionScoped: true,
      regionEnds: {
        asia: "2026-11-29T19:59:00.000Z",
        europe: "2026-11-30T02:59:00.000Z",
        america: "2026-11-30T08:59:00.000Z",
      },
    });

    // Live in Europe & America
    const report = findLostActiveEvents([regional], [], NOW);
    expect(report.lost).toHaveLength(1);
    expect(report.lost[0]).toMatchObject({
      id: regional.id,
      endsAt: "2026-11-29T19:59:00.000Z",
      latestEndUtc: "2026-11-30T08:59:00.000Z",
      reason: "region_active",
      regionEnds: regional.regionEnds,
    });

    // Still live in America only (after Europe ended at 02:59Z)
    const usOnly = findLostActiveEvents([regional], [], "2026-11-30T05:00:00.000Z");
    expect(usOnly.lost).toHaveLength(1);
    expect(usOnly.lost[0]?.latestEndUtc).toBe("2026-11-30T08:59:00.000Z");
  });

  test("excludes regionScoped events already expired in all three regions", () => {
    const expiredEverywhere = makeEvent({
      id: "hsr:ended-phase:2026-10-01",
      game: "hsr",
      title: "Ended Regional Phase",
      endsAt: "2026-11-29T19:59:00.000Z",
      endPrecision: "exact",
      regionScoped: true,
      regionEnds: {
        asia: "2026-11-29T19:59:00.000Z",
        europe: "2026-11-30T02:59:00.000Z",
        america: "2026-11-30T08:59:00.000Z",
      },
    });

    // Exact boundary (strictly later than now required) and after boundary
    expect(findLostActiveEvents([expiredEverywhere], [], "2026-11-30T08:59:00.000Z").lost).toEqual([]);
    expect(findLostActiveEvents([expiredEverywhere], [], "2026-11-30T09:00:00.000Z").lost).toEqual([]);
  });

  test("catches day-precision events disappearing before EU/US server-reset window closes", () => {
    const dayEvent = makeEvent({
      id: "genshin:day-only-event:2026-11-20",
      game: "genshin",
      title: "Day Precision Event",
      endsAt: "2026-11-30T00:00:00.000Z",
      endPrecision: "day",
      regionScoped: false,
      regionEnds: null,
    });

    // At 01:00Z (after UTC midnight placeholder, still open in EU 03:00Z and US 09:00Z)
    const afterMidnight = findLostActiveEvents([dayEvent], [], "2026-11-30T01:00:00.000Z");
    expect(afterMidnight.lost).toEqual([
      {
        id: dayEvent.id,
        title: dayEvent.title,
        sourceUrl: dayEvent.sourceUrl,
        endsAt: "2026-11-30T00:00:00.000Z",
        endPrecision: "day",
        regionEnds: null,
        latestEndUtc: "2026-11-30T09:00:00.000Z",
        reason: "day_window_open",
      },
    ]);

    // At 05:00Z (past EU 03:00Z reset, still open in US 09:00Z reset)
    const beforeUsReset = findLostActiveEvents([dayEvent], [], "2026-11-30T05:00:00.000Z");
    expect(beforeUsReset.lost).toHaveLength(1);

    // At 09:00Z (all regions passed server reset) -> excluded
    expect(findLostActiveEvents([dayEvent], [], "2026-11-30T09:00:00.000Z").lost).toEqual([]);
    expect(findLostActiveEvents([dayEvent], [], "2026-11-30T17:27:00.000Z").lost).toEqual([]);
  });

  test("respects per-game reset hours for day-precision windows", () => {
    const r1999Event = makeEvent({
      id: "r1999:day-event:2026-11-20",
      game: "r1999",
      title: "R1999 Event",
      endsAt: "2026-11-30T00:00:00.000Z",
      endPrecision: "day",
    });

    // Reverse: 1999 rolls at 05:00 UTC-5 -> 10:00Z
    expect(findLostActiveEvents([r1999Event], [], "2026-11-30T09:30:00.000Z").lost).toHaveLength(1);
    expect(findLostActiveEvents([r1999Event], [], "2026-11-30T10:00:00.000Z").lost).toEqual([]);
  });

  test("catches upcoming events (future startsAt) that vanish on refresh", () => {
    const upcomingExact = makeEvent({
      id: "genshin:upcoming-exact:2026-12-05",
      title: "Upcoming Exact",
      startsAt: "2026-12-05T10:00:00.000Z",
      startPrecision: "exact",
      endsAt: "2026-12-20T10:00:00.000Z",
      endPrecision: "exact",
    });
    const upcomingUnknown = makeEvent({
      id: "genshin:upcoming-unknown:2026-12-05",
      title: "Upcoming Unknown",
      startsAt: "2026-12-05T00:00:00.000Z",
      startPrecision: "day",
      endsAt: null,
      endPrecision: "unknown",
    });

    const report = findLostActiveEvents([upcomingUnknown, upcomingExact], [], NOW);
    expect(report.lost.map((e) => [e.id, e.reason])).toEqual([
      ["genshin:upcoming-exact:2026-12-05", "exact_active"],
      ["genshin:upcoming-unknown:2026-12-05", "unknown_end"],
    ]);
  });

  test("still catches a lost active event when the total row count grows (6 -> 10)", () => {
    const kept = Array.from({ length: 5 }, (_, i) =>
      makeEvent({ id: `genshin:kept-${i}:2026-11-20`, title: `Kept ${i}` }),
    );
    const lost = makeEvent({
      id: "genshin:quietly-dropped:2026-11-20",
      title: "Quietly Dropped Active Event",
      endsAt: "2026-12-10T10:00:00.000Z",
      endPrecision: "exact",
    });
    const added = Array.from({ length: 5 }, (_, i) =>
      makeEvent({ id: `genshin:new-${i}:2026-11-30`, title: `New ${i}` }),
    );

    const report = findLostActiveEvents([...kept, lost], [...kept, ...added], NOW);
    expect(report.previousCount).toBe(6);
    expect(report.nextCount).toBe(10);
    expect(report.previousActiveCount).toBe(6);
    expect(report.lost.map((e) => e.id)).toEqual([lost.id]);
  });

  test("returns empty losses when IDs are unchanged or only expired events are removed", () => {
    const active = makeEvent({
      id: "genshin:still-live:2026-11-20",
      endsAt: "2026-12-10T00:00:00.000Z",
      endPrecision: "exact",
    });
    const expiredExact = makeEvent({
      id: "genshin:expired-exact:2026-11-01",
      endsAt: "2026-11-29T23:59:59.000Z",
      endPrecision: "exact",
    });
    const expiredDay = makeEvent({
      id: "genshin:expired-day:2026-11-01",
      endsAt: "2026-11-29T00:00:00.000Z",
      endPrecision: "day",
    });

    expect(findLostActiveEvents([active], [active], NOW).lost).toEqual([]);
    expect(
      findLostActiveEvents([active, expiredExact, expiredDay], [active], NOW).lost,
    ).toEqual([]);
  });

  test("sorts losses deterministically (soonest latestEndUtc first, unknown last, tie-break by id)", () => {
    const later = makeEvent({ id: "genshin:b-later:2026-11-20", endsAt: "2026-12-05T00:00:00.000Z" });
    const tieB = makeEvent({ id: "genshin:z-tie:2026-11-20", endsAt: "2026-12-02T00:00:00.000Z" });
    const tieA = makeEvent({ id: "genshin:a-tie:2026-11-20", endsAt: "2026-12-02T00:00:00.000Z" });
    const unknown = makeEvent({ id: "genshin:unknown:2026-11-20", endsAt: null, endPrecision: "unknown" });

    const report = findLostActiveEvents([unknown, later, tieB, tieA], [], NOW);
    expect(report.lost.map((e) => e.id)).toEqual([
      "genshin:a-tie:2026-11-20",
      "genshin:z-tie:2026-11-20",
      "genshin:b-later:2026-11-20",
      "genshin:unknown:2026-11-20",
    ]);
  });

  test("rejects an invalid clock", () => {
    expect(() => findLostActiveEvents([], [], "not-a-date")).toThrow(RangeError);
  });

  test("sanitizes formatting for annotations and markdown step summary", () => {
    const hostile = makeEvent({
      id: "genshin:bad\nid|pipe:2026-11-20",
      title: "Line1\nLine2 | `tick` <script>x</script>",
      sourceUrl: "https://example.test/a|b\nc",
    });
    const report = findLostActiveEvents([hostile], [], NOW);
    const loss = { sourceId: "genshin-kqm-ginews", ...report };

    const warning = formatTurnoverWarning(loss);
    expect(warning).not.toInclude("\n");
    expect(warning).not.toInclude("\r");
    expect(warning).not.toInclude("<script>");

    const md = formatTurnoverSummaryMarkdown([loss]);
    expect(md).toContain("#### Turnover continuity (report-only)");
    expect(md).toContain("\\|");
    expect(md).not.toInclude("<script>");
    // Each data row must stay on one line with the exact column count.
    const dataRows = md
      .split("\n")
      .filter((line) => line.startsWith("| `genshin-kqm-ginews`"));
    expect(dataRows).toHaveLength(1);
    expect(formatTurnoverSummaryMarkdown([])).toBe("");
  });
});

describe("turnover continuity — pinned historical replay fixtures", () => {
  test("HSR 94bf198 -> 3661dab excludes expired Crossing the Afterlife and catches exactly 3 active Lightward phases", async () => {
    const adapter = adapterById("hsr-kqm-hsrnews")!;
    const now = "2026-11-11T12:49:16.754Z";
    const ctx = {
      now,
      sourceUrl: adapter.url,
      sourceId: adapter.id,
      game: adapter.game,
    };

    const prevRaw = await Bun.file("fixtures/turnover/hsr-94bf198-prev.md").text();
    const nextRaw = await Bun.file("fixtures/turnover/hsr-3661dab-next.md").text();
    const prev = adapter.parse(prevRaw, ctx);
    const next = adapter.parse(nextRaw, ctx);

    expect(prev).toHaveLength(9);
    // 6 before AM-1a; the full 4.7 notice 1457 now adds its 3 Lightward phases.
    expect(next).toHaveLength(9);

    const report = findLostActiveEvents(prev, next, now);
    expect(report.previousCount).toBe(9);
    expect(report.nextCount).toBe(9);
    expect(report.previousActiveCount).toBe(3);
    expect(report.lost.map((e) => e.id)).toEqual([
      "hsr:apocalyptic-shadow-dominance-of-oblivion:2026-10-05",
      "hsr:pure-fiction-imagined-words:2026-10-19",
      "hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02",
    ]);
    expect(report.lost.map((e) => e.title)).toEqual([
      "Apocalyptic Shadow: Dominance of Oblivion",
      "Pure Fiction: Imagined Words",
      "Memory of Chaos: Survival of the Fittest",
    ]);
    expect(report.lost.map((e) => e.latestEndUtc)).toEqual([
      "2026-11-16T08:59:00.000Z",
      "2026-11-30T08:59:00.000Z",
      "2026-12-14T08:59:00.000Z",
    ]);
    expect(report.lost.every((e) => e.reason === "region_active")).toBe(true);
    expect(report.lost.every((e) => e.sourceUrl === "https://github.com/KQM-git/HSRNews/blob/master/archive/1437.md")).toBe(true);
    expect(
      report.lost.some((e) => e.title.includes("Crossing the Afterlife")),
    ).toBe(false);
  });

  test("Genshin 21978 (9515204 -> 102a367) and 21979 (612f40e -> f14e2b4) catch both day-precision losses without upgrading precision", async () => {
    const adapter = adapterById("genshin-kqm-ginews")!;

    const replay21978Now = "2026-11-29T23:12:37.419Z";
    const ctx21978 = {
      now: replay21978Now,
      sourceUrl: adapter.url,
      sourceId: adapter.id,
      game: adapter.game,
    };
    const prev21978 = adapter.parse(
      await Bun.file("fixtures/turnover/genshin-9515204-prev.md").text(),
      ctx21978,
    );
    const next21978 = adapter.parse(
      await Bun.file("fixtures/turnover/genshin-102a367-next.md").text(),
      ctx21978,
    );
    expect(prev21978).toHaveLength(6);
    expect(next21978).toHaveLength(5);

    const report21978 = findLostActiveEvents(prev21978, next21978, replay21978Now);
    expect(report21978.lost).toEqual([
      {
        id: "genshin:stress-block-smashing-project:2026-11-20",
        title: "Stress Block Smashing Project",
        sourceUrl: "https://github.com/KQM-git/GINews/blob/master/archive/21978.md",
        endsAt: "2026-11-30T00:00:00.000Z",
        endPrecision: "day",
        regionEnds: null,
        latestEndUtc: "2026-11-30T09:00:00.000Z",
        reason: "day_window_open",
      },
    ]);

    const replay21979Now = "2026-12-06T23:28:13.293Z";
    const ctx21979 = {
      now: replay21979Now,
      sourceUrl: adapter.url,
      sourceId: adapter.id,
      game: adapter.game,
    };
    const prev21979 = adapter.parse(
      await Bun.file("fixtures/turnover/genshin-612f40e-prev.md").text(),
      ctx21979,
    );
    const next21979 = adapter.parse(
      await Bun.file("fixtures/turnover/genshin-f14e2b4-next.md").text(),
      ctx21979,
    );
    expect(prev21979).toHaveLength(5);
    expect(next21979).toHaveLength(4);

    const report21979 = findLostActiveEvents(prev21979, next21979, replay21979Now);
    expect(report21979.lost).toEqual([
      {
        id: "genshin:frames-of-fierce-splendor:2026-11-27",
        title: "Frames of Fierce Splendor",
        sourceUrl: "https://github.com/KQM-git/GINews/blob/master/archive/21979.md",
        endsAt: "2026-12-07T00:00:00.000Z",
        endPrecision: "day",
        regionEnds: null,
        latestEndUtc: "2026-12-07T09:00:00.000Z",
        reason: "day_window_open",
      },
    ]);
  });
});

describe("turnover continuity — refresh-sources integration", () => {
  const ALLOW_ALL: RobotsGate = {
    allows: async () => ({ allowed: true, reason: "robots.txt ok" }),
  };

  let root: string;
  let store: SnapshotStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "game-calendar-turnover-"));
    store = new SnapshotStore(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function buildRefreshOptions(
    adapters: readonly Adapter[],
    now: Date,
    responder: (url: string) => Response,
    extra: Partial<RefreshOptions> = {},
  ): { opts: RefreshOptions; logs: string[]; rebuilds: { count: number } } {
    const logs: string[] = [];
    const rebuilds = { count: 0 };
    const opts: RefreshOptions = {
      adapters,
      store,
      robots: ALLOW_ALL,
      fetchImpl: async (url) => responder(url),
      userAgent: "gacha-event-tracker/1.0 (+https://example.test)",
      now: () => now,
      sleep: async () => {},
      dryRun: false,
      only: null,
      force: false,
      timeoutMs: 1000,
      log: (line) => logs.push(line),
      rebuildFeed: async () => {
        rebuilds.count += 1;
      },
      ...extra,
    };
    return { opts, logs, rebuilds };
  }

  test("accepts HSR 94bf198 -> 3661dab rotation while reporting the 3 lost Lightward phases", async () => {
    const hsrAdapter = adapterById("hsr-kqm-hsrnews")!;
    const prevBody = await Bun.file("fixtures/turnover/hsr-94bf198-prev.md").text();
    const nextBody = await Bun.file("fixtures/turnover/hsr-3661dab-next.md").text();
    const turnoverNow = new Date("2026-11-11T12:49:16.754Z");

    await store.save(hsrAdapter.id, {
      contentKind: "markdown",
      url: hsrAdapter.url,
      body: prevBody,
      etag: '"prev"',
      lastModified: null,
      at: "2026-11-10T22:25:49.000Z",
      eventCount: 9,
    });

    const { opts, logs, rebuilds } = buildRefreshOptions(
      [hsrAdapter],
      turnoverNow,
      () => new Response(nextBody, { headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    );
    const summary = await runRefresh(opts);

    // Report-only: rotation is accepted, stored, and feed rebuilt.
    expect(summary.outcomes[0]?.result).toBe("fetched");
    expect(summary.outcomes[0]?.eventCount).toBe(9); // incl. the 3 AM-1a 1457 phases
    expect(summary.outcomes[0]?.note).toContain("3 still-active winner(s) disappeared (report-only)");
    expect(summary.changed).toBe(1);
    expect(summary.hardFailure).toBeNull();
    expect(rebuilds.count).toBe(1);
    expect((await store.read(hsrAdapter.id))?.html).toBe(nextBody);

    // Continuity report captures the exact 3 active Lightward phases as unexplained winner losses.
    expect(summary.turnoverChecks).toEqual([
      expect.objectContaining({
        sourceId: hsrAdapter.id,
        game: "hsr",
        status: "checked",
        skipReason: null,
      }),
    ]);
    expect(summary.turnoverWinnerLosses?.map((e) => [e.id, e.classification])).toEqual([
      ["hsr:apocalyptic-shadow-dominance-of-oblivion:2026-10-05", "unexplained"],
      ["hsr:pure-fiction-imagined-words:2026-10-19", "unexplained"],
      ["hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02", "unexplained"],
    ]);
    expect(summary.turnoverCoveredLosses).toEqual([]);

    // Surfaced in log, warnings, GitHub Actions annotations, and step summary.
    expect(logs.some((l) => l.includes("hsr: turnover continuity (report-only)"))).toBe(true);
    expect(summary.warnings).toHaveLength(1);
    expect(summary.warnings[0]).toContain("hsr: turnover continuity (report-only)");
    expect(summary.warnings[0]).toContain("hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02");
    expect(summary.warnings[0]).not.toContain("crossing-the-afterlife");

    const ann = annotations(summary);
    expect(ann).toHaveLength(1);
    expect(ann[0]).toStartWith("::warning title=refresh::hsr: turnover continuity (report-only)");
    expect(ann[0]).not.toInclude("\n");

    const md = stepSummary(summary);
    expect(md).toContain("#### Turnover continuity (report-only)");
    expect(md).toContain("hsr:apocalyptic-shadow-dominance-of-oblivion:2026-10-05");
    expect(md).toContain("hsr:pure-fiction-imagined-words:2026-10-19");
    expect(md).toContain("hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02");
    expect(md).not.toContain("crossing-the-afterlife");
  });

  test("accepts Genshin 21978 rotation while reporting the day-precision loss", async () => {
    const giAdapter = adapterById("genshin-kqm-ginews")!;
    const prevBody = await Bun.file("fixtures/turnover/genshin-9515204-prev.md").text();
    const nextBody = await Bun.file("fixtures/turnover/genshin-102a367-next.md").text();
    const turnoverNow = new Date("2026-11-29T23:12:37.419Z");

    await store.save(giAdapter.id, {
      contentKind: "markdown",
      url: giAdapter.url,
      body: prevBody,
      etag: '"prev"',
      lastModified: null,
      at: "2026-11-29T14:24:47.000Z",
      eventCount: 6,
    });

    const { opts } = buildRefreshOptions(
      [giAdapter],
      turnoverNow,
      () => new Response(nextBody, { headers: { "Content-Type": "text/plain; charset=utf-8" } }),
    );
    const summary = await runRefresh(opts);

    expect(summary.outcomes[0]?.result).toBe("fetched");
    expect(summary.outcomes[0]?.eventCount).toBe(5);
    expect(summary.turnoverLosses).toHaveLength(1);
    expect(summary.turnoverLosses?.[0]?.lost.map((e) => e.id)).toEqual([
      "genshin:stress-block-smashing-project:2026-11-20",
    ]);
    expect(summary.warnings[0]).toContain("day/day_window_open");
    expect(stepSummary(summary)).toContain("genshin:stress-block-smashing-project:2026-11-20");
  });

  test("reports an Asia-expired but EU/US-live loss even when total row count grows (2 -> 5)", async () => {
    const now = new Date("2026-11-30T01:00:00.000Z");
    const syntheticAdapter: Adapter = {
      id: "synthetic-turnover-source",
      game: "genshin",
      url: "https://example.test/events",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 0,
      contentKind: "json",
      parse(raw: string): GachaEvent[] {
        return JSON.parse(raw) as GachaEvent[];
      },
    };

    const kept = makeEvent({
      id: "genshin:kept:2026-11-20",
      title: "Kept Event",
      endsAt: "2026-12-10T00:00:00.000Z",
      sourceId: syntheticAdapter.id,
    });
    const asiaExpiredUsLive = makeEvent({
      id: "genshin:eu-us-live:2026-11-20",
      title: "Pipe | Title\nWith Newline",
      endsAt: "2026-11-29T19:59:00.000Z",
      endPrecision: "exact",
      regionScoped: true,
      regionEnds: {
        asia: "2026-11-29T19:59:00.000Z",
        europe: "2026-11-30T02:59:00.000Z",
        america: "2026-11-30T08:59:00.000Z",
      },
      sourceId: syntheticAdapter.id,
    });
    const added = Array.from({ length: 4 }, (_, i) =>
      makeEvent({
        id: `genshin:added-${i}:2026-11-30`,
        title: `Added ${i}`,
        endsAt: "2026-12-15T00:00:00.000Z",
        sourceId: syntheticAdapter.id,
      }),
    );

    await store.save(syntheticAdapter.id, {
      contentKind: "json",
      url: syntheticAdapter.url,
      body: JSON.stringify([kept, asiaExpiredUsLive]),
      etag: null,
      lastModified: null,
      at: "2026-11-29T12:00:00.000Z",
      eventCount: 2,
    });

    const nextBody = JSON.stringify([kept, ...added]);
    const { opts } = buildRefreshOptions(
      [syntheticAdapter],
      now,
      () => new Response(nextBody, { headers: { "Content-Type": "application/json" } }),
    );
    const summary = await runRefresh(opts);

    expect(summary.outcomes[0]?.result).toBe("fetched");
    expect(summary.outcomes[0]?.eventCount).toBe(5);
    expect(summary.turnoverLosses).toHaveLength(1);
    expect(summary.turnoverLosses?.[0]?.lost.map((e) => e.id)).toEqual([asiaExpiredUsLive.id]);
    expect(annotations(summary)[0]).not.toInclude("\n");
    expect(stepSummary(summary)).toContain("Pipe \\| Title With Newline");
  });

  test("emits no continuity warning when bytes are unchanged or only expired events roll off", async () => {
    const now = new Date("2026-11-30T12:00:00.000Z");
    const syntheticAdapter: Adapter = {
      id: "synthetic-clean-source",
      game: "genshin",
      url: "https://example.test/clean",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 0,
      contentKind: "json",
      parse(raw: string): GachaEvent[] {
        return JSON.parse(raw) as GachaEvent[];
      },
    };

    const live = makeEvent({
      id: "genshin:live:2026-11-20",
      endsAt: "2026-12-10T00:00:00.000Z",
      sourceId: syntheticAdapter.id,
    });
    const expired = makeEvent({
      id: "genshin:expired:2026-11-01",
      endsAt: "2026-11-29T00:00:00.000Z",
      endPrecision: "day",
      sourceId: syntheticAdapter.id,
    });

    await store.save(syntheticAdapter.id, {
      contentKind: "json",
      url: syntheticAdapter.url,
      body: JSON.stringify([live, expired]),
      etag: null,
      lastModified: null,
      at: "2026-11-29T00:00:00.000Z",
      eventCount: 2,
    });

    const { opts } = buildRefreshOptions(
      [syntheticAdapter],
      now,
      () => new Response(JSON.stringify([live]), { headers: { "Content-Type": "application/json" } }),
    );
    const summary = await runRefresh(opts);

    expect(summary.outcomes[0]?.result).toBe("fetched");
    expect(summary.turnoverLosses).toEqual([]);
    expect(summary.warnings).toEqual([]);
    expect(stepSummary(summary)).not.toContain("Turnover continuity");
  });

  test("preserves existing hard-reject guard without double-reporting as turnover loss", async () => {
    const now = new Date("2026-11-30T01:00:00.000Z");
    const syntheticAdapter: Adapter = {
      id: "synthetic-guard-source",
      game: "genshin",
      url: "https://example.test/guard",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 0,
      contentKind: "json",
      parse(raw: string): GachaEvent[] {
        return JSON.parse(raw) as GachaEvent[];
      },
    };

    const prevEvents = Array.from({ length: 8 }, (_, i) =>
      makeEvent({
        id: `genshin:live-${i}:2026-11-20`,
        title: `Live ${i}`,
        endsAt: "2026-12-10T00:00:00.000Z",
        sourceId: syntheticAdapter.id,
      }),
    );
    const prevBody = JSON.stringify(prevEvents);
    await store.save(syntheticAdapter.id, {
      contentKind: "json",
      url: syntheticAdapter.url,
      body: prevBody,
      etag: null,
      lastModified: null,
      at: "2026-11-29T00:00:00.000Z",
      eventCount: 8,
    });

    const { opts } = buildRefreshOptions(
      [syntheticAdapter],
      now,
      () => new Response(JSON.stringify([prevEvents[0]!]), { headers: { "Content-Type": "application/json" } }),
    );
    const summary = await runRefresh(opts);

    expect(summary.outcomes[0]?.result).toBe("rejected");
    expect(summary.outcomes[0]?.note).toContain("7/8 still-live events disappeared");
    expect(summary.turnoverLosses).toEqual([]);
    expect((await store.read(syntheticAdapter.id))?.html).toBe(prevBody);
  });

  test("skips continuity reporting on identical 200 bytes and survives unparseable previous snapshot", async () => {
    const now = new Date("2026-11-30T01:00:00.000Z");
    const syntheticAdapter: Adapter = {
      id: "synthetic-edge-source",
      game: "genshin",
      url: "https://example.test/edge",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 0,
      contentKind: "json",
      parse(raw: string): GachaEvent[] {
        return JSON.parse(raw) as GachaEvent[];
      },
    };

    const live = makeEvent({
      id: "genshin:live:2026-11-20",
      endsAt: "2026-12-10T00:00:00.000Z",
      sourceId: syntheticAdapter.id,
    });
    const body = JSON.stringify([live]);

    // 1. Identical 200 bytes -> unchanged, no turnover warning.
    await store.save(syntheticAdapter.id, {
      contentKind: "json",
      url: syntheticAdapter.url,
      body,
      etag: null,
      lastModified: null,
      at: "2026-11-29T00:00:00.000Z",
      eventCount: 1,
    });
    const identical = await runRefresh(
      buildRefreshOptions(
        [syntheticAdapter],
        now,
        () => new Response(body, { headers: { "Content-Type": "application/json" } }),
      ).opts,
    );
    expect(identical.outcomes[0]?.result).toBe("unchanged");
    expect(identical.turnoverLosses).toEqual([]);
    expect(identical.warnings).toEqual([]);

    // 2. Corrupt/unparseable previous snapshot -> new valid body still accepted,
    //    and an explicit `skipped:previous_unparseable` marker + warning is emitted.
    await store.save(syntheticAdapter.id, {
      contentKind: "json",
      url: syntheticAdapter.url,
      body: "{not-valid-json",
      etag: null,
      lastModified: null,
      at: "2026-11-29T00:00:00.000Z",
      eventCount: 1,
    });
    const recovered = await runRefresh(
      buildRefreshOptions(
        [syntheticAdapter],
        new Date(now.getTime() + 7 * 3_600_000),
        () => new Response(body, { headers: { "Content-Type": "application/json" } }),
      ).opts,
    );
    expect(recovered.outcomes[0]?.result).toBe("fetched");
    expect(recovered.outcomes[0]?.note).toContain("continuity not checked (previous_unparseable)");
    expect(recovered.turnoverWinnerLosses).toEqual([]);
    expect(recovered.turnoverChecks).toEqual([
      expect.objectContaining({
        sourceId: syntheticAdapter.id,
        status: "skipped",
        skipReason: "previous_unparseable",
      }),
    ]);
    expect(recovered.warnings).toEqual([
      "synthetic-edge-source: turnover continuity not checked (previous_unparseable)",
    ]);
    expect(stepSummary(recovered)).toContain("continuity not checked (`previous_unparseable`)");
  });

  test("B2/C1: loss covered by a reviewed winner with the same ID is classified covered and emits no alert or handoff", async () => {
    const now = new Date("2026-11-30T01:00:00.000Z");
    const adapter: Adapter = {
      id: "hsr-kqm-hsrnews",
      game: "hsr",
      url: "https://example.test/hsr",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 0,
      contentKind: "json",
      parse: (raw) => JSON.parse(raw) as GachaEvent[],
    };

    const namelessHonor = makeEvent({
      id: "hsr:version-4-7-nameless-honor:2026-11-11",
      game: "hsr",
      title: "Version 4.7 Nameless Honor",
      startsAt: "2026-11-11T00:00:00.000Z",
      endsAt: "2026-12-20T19:59:00.000Z",
      endPrecision: "exact",
      regionScoped: true,
      regionEnds: {
        asia: "2026-12-20T19:59:00.000Z",
        europe: "2026-12-21T02:59:00.000Z",
        america: "2026-12-21T08:59:00.000Z",
      },
      sourceId: adapter.id,
    });
    const otherEvent = makeEvent({
      id: "hsr:relic-recon:2026-11-11",
      game: "hsr",
      title: "Relic Recon",
      startsAt: "2026-11-11T00:00:00.000Z",
      endsAt: "2026-12-22T19:59:00.000Z",
      sourceId: adapter.id,
    });
    const reviewedWinner = {
      ...namelessHonor,
      sourceId: "reviewed-hsr",
      confidence: 1,
      extractionMethod: "manual" as const,
    };

    await store.save(adapter.id, {
      contentKind: "json",
      url: adapter.url,
      body: JSON.stringify([namelessHonor, otherEvent]),
      etag: null,
      lastModified: null,
      at: "2026-11-29T00:00:00.000Z",
      eventCount: 2,
    });

    const { opts } = buildRefreshOptions(
      [adapter],
      now,
      () => new Response(JSON.stringify([otherEvent]), { headers: { "Content-Type": "application/json" } }),
      { reviewedEvents: [reviewedWinner] },
    );
    const summary = await runRefresh(opts);

    expect(summary.outcomes[0]?.result).toBe("fetched");
    expect(summary.outcomes[0]?.note).toContain("covered by winner");
    expect(summary.turnoverWinnerLosses).toEqual([]);
    expect(summary.warnings).toEqual([]);
    expect(summary.turnoverCoveredLosses).toEqual([
      expect.objectContaining({
        game: "hsr",
        sourceId: adapter.id,
        coveredBySourceId: "reviewed-hsr",
        event: expect.objectContaining({ id: namelessHonor.id }),
      }),
    ]);
    expect(stepSummary(summary)).toContain("covered (diagnostic) by `reviewed-hsr`");

    const report: TurnoverRunReport = {
      schemaVersion: 1,
      generatedAt: now.toISOString(),
      winnerLosses: summary.turnoverWinnerLosses ?? [],
      coveredLosses: summary.turnoverCoveredLosses ?? [],
      checks: summary.turnoverChecks ?? [],
    };
    expect(itemsFromTurnoverReport(report)).toEqual([]);
    expect(planTurnoverIssue(null, report)).toEqual({ kind: "none" });
  });

  test("B2/C2: winner-ID replacement with zero source-level losses is reported as replaced", async () => {
    const now = new Date("2026-12-02T01:00:00.000Z");
    const sourceA: Adapter = {
      id: "hsr-source-a",
      game: "hsr",
      url: "https://example.test/a",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 10,
      contentKind: "json",
      parse: (raw) => JSON.parse(raw) as GachaEvent[],
    };
    const sourceB: Adapter = {
      id: "hsr-source-b",
      game: "hsr",
      url: "https://example.test/b",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 5,
      contentKind: "json",
      parse: (raw) => JSON.parse(raw) as GachaEvent[],
    };

    const rowX = makeEvent({
      id: "hsr:golden-gift-festival:2026-12-01",
      game: "hsr",
      title: "Golden Gift Festival",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      confidence: 0.6,
      sourceId: sourceA.id,
    });
    const fillerB = makeEvent({
      id: "hsr:unrelated-b:2026-12-01",
      game: "hsr",
      title: "Unrelated Event",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      confidence: 0.9,
      sourceId: sourceB.id,
    });
    const rowY = makeEvent({
      id: "hsr:golden-gift-festival-event:2026-12-01",
      game: "hsr",
      title: "Golden Gift Festival Event",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      confidence: 0.9,
      sourceId: sourceB.id,
    });

    await store.save(sourceA.id, {
      contentKind: "json",
      url: sourceA.url,
      body: JSON.stringify([rowX]),
      etag: null,
      lastModified: null,
      at: "2026-12-01T00:00:00.000Z",
      eventCount: 1,
    });
    await store.save(sourceB.id, {
      contentKind: "json",
      url: sourceB.url,
      body: JSON.stringify([fillerB]),
      etag: null,
      lastModified: null,
      at: "2026-12-01T00:00:00.000Z",
      eventCount: 1,
    });

    const { opts } = buildRefreshOptions([sourceA, sourceB], now, (url) =>
      url === sourceA.url
        ? new Response(JSON.stringify([rowX]), { headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify([fillerB, rowY]), { headers: { "Content-Type": "application/json" } }),
    );
    const summary = await runRefresh(opts);

    // Zero source-level losses, yet winner ID moved from X -> Y.
    expect(summary.turnoverLosses).toEqual([]);
    expect(summary.turnoverWinnerLosses).toEqual([
      expect.objectContaining({
        id: rowX.id,
        game: "hsr",
        sourceId: sourceA.id,
        classification: "replaced",
        replacedById: rowY.id,
        replacedBySourceId: sourceB.id,
      }),
    ]);
    expect(summary.warnings[0]).toContain(`replaced → ${rowY.id}`);
    expect(stepSummary(summary)).toContain(`replaced → \`${rowY.id}\``);
  });

  test("B2: pairwise replacement keeps candidate.id even when lost event had higher confidence", () => {
    const prevHigherConf = makeEvent({
      id: "hsr:golden-gift-festival:2026-12-01",
      game: "hsr",
      title: "Golden Gift Festival",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      confidence: 0.95,
      sourceId: "source-a",
    });
    const nextLowerConf = makeEvent({
      id: "hsr:golden-gift-festival-event:2026-12-01",
      game: "hsr",
      title: "Golden Gift Festival Event",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      confidence: 0.6,
      sourceId: "source-b",
    });

    const result = evaluateGameTurnoverContinuity({
      game: "hsr",
      now: "2026-12-02T00:00:00.000Z",
      prevWinners: [prevHigherConf],
      nextWinners: [nextLowerConf],
      sourceChecks: [],
    });
    expect(result.winnerLosses).toEqual([
      expect.objectContaining({
        id: prevHigherConf.id,
        classification: "replaced",
        replacedById: nextLowerConf.id,
      }),
    ]);
  });

  test("B2: two sources of the same game rotating in one cycle produce one winner-level finding", async () => {
    const now = new Date("2026-12-02T01:00:00.000Z");
    const sourceA: Adapter = {
      id: "zzz-source-a",
      game: "zzz",
      url: "https://example.test/zzz-a",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 10,
      contentKind: "json",
      parse: (raw) => JSON.parse(raw) as GachaEvent[],
    };
    const sourceB: Adapter = {
      id: "zzz-source-b",
      game: "zzz",
      url: "https://example.test/zzz-b",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 5,
      contentKind: "json",
      parse: (raw) => JSON.parse(raw) as GachaEvent[],
    };

    const sharedLost = makeEvent({
      id: "zzz:shared-channel:2026-12-01",
      game: "zzz",
      title: "Shared Channel",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      sourceId: sourceA.id,
    });
    const keptA = makeEvent({
      id: "zzz:kept-a:2026-12-01",
      game: "zzz",
      title: "Kept A",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      sourceId: sourceA.id,
    });
    const keptB = makeEvent({
      id: "zzz:kept-b:2026-12-01",
      game: "zzz",
      title: "Kept B",
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2026-12-20T00:00:00.000Z",
      sourceId: sourceB.id,
    });

    await store.save(sourceA.id, {
      contentKind: "json",
      url: sourceA.url,
      body: JSON.stringify([sharedLost, keptA]),
      etag: null,
      lastModified: null,
      at: "2026-12-01T00:00:00.000Z",
      eventCount: 2,
    });
    await store.save(sourceB.id, {
      contentKind: "json",
      url: sourceB.url,
      body: JSON.stringify([{ ...sharedLost, sourceId: sourceB.id }, keptB]),
      etag: null,
      lastModified: null,
      at: "2026-12-01T00:00:00.000Z",
      eventCount: 2,
    });

    const { opts } = buildRefreshOptions([sourceA, sourceB], now, (url) =>
      url === sourceA.url
        ? new Response(JSON.stringify([keptA]), { headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify([keptB]), { headers: { "Content-Type": "application/json" } }),
    );
    const summary = await runRefresh(opts);

    // Both sources dropped it, yet winner-level emits exactly ONE finding.
    expect(summary.turnoverLosses).toHaveLength(2);
    expect(summary.turnoverWinnerLosses).toHaveLength(1);
    expect(summary.turnoverWinnerLosses?.[0]?.id).toBe(sharedLost.id);
    expect(summary.warnings).toHaveLength(1);
  });

  test("B3: URL change and missing previous body record explicit skipped markers", async () => {
    const now = new Date("2026-12-02T01:00:00.000Z");
    const live = makeEvent({
      id: "endfield:season-cycle:2026-12-01",
      game: "endfield",
      title: "Season Cycle",
      endsAt: "2026-12-20T00:00:00.000Z",
      sourceId: "endfield-season",
    });
    const urlAdapter: Adapter = {
      id: "endfield-season",
      game: "endfield",
      url: "https://example.test/season-2",
      parserId: "synthetic",
      minIntervalMs: 6 * 3_600_000,
      priority: 0,
      contentKind: "json",
      parse: (raw) => JSON.parse(raw) as GachaEvent[],
    };

    // 1. Seed snapshot at season-1 URL, refresh at season-2 URL with new season bytes -> skipped:url_changed
    const season2 = makeEvent({
      id: "endfield:season-2-cycle:2026-12-02",
      game: "endfield",
      title: "Season 2 Cycle",
      startsAt: "2026-12-02T00:00:00.000Z",
      endsAt: "2026-12-28T00:00:00.000Z",
      sourceId: "endfield-season",
    });
    await store.save(urlAdapter.id, {
      contentKind: "json",
      url: "https://example.test/season-1",
      body: JSON.stringify([live]),
      etag: null,
      lastModified: null,
      at: "2026-12-01T00:00:00.000Z",
      eventCount: 1,
    });
    const urlRotated = await runRefresh(
      buildRefreshOptions([urlAdapter], now, () =>
        new Response(JSON.stringify([season2]), { headers: { "Content-Type": "application/json" } }),
      ).opts,
    );
    expect(urlRotated.outcomes[0]?.result).toBe("fetched");
    expect(urlRotated.outcomes[0]?.note).toContain("continuity not checked (url_changed)");
    expect(urlRotated.turnoverChecks).toEqual([
      expect.objectContaining({
        sourceId: urlAdapter.id,
        status: "skipped",
        skipReason: "url_changed",
      }),
    ]);
    // Planned URL change is visible in stepSummary, without paging the B1 issue.
    expect(stepSummary(urlRotated)).toContain("continuity not checked (`url_changed`)");
    expect(urlRotated.warnings).toEqual([]);

    // 2. Orphaned metadata (body deleted while meta remains at same URL) -> skipped:previous_unreadable
    await rm(store.bodyPath(urlAdapter.id, "json"));
    const unreadable = await runRefresh(
      buildRefreshOptions(
        [urlAdapter],
        new Date(now.getTime() + 7 * 3_600_000),
        () => new Response(JSON.stringify([live]), { headers: { "Content-Type": "application/json" } }),
      ).opts,
    );
    expect(unreadable.outcomes[0]?.result).toBe("fetched");
    expect(unreadable.outcomes[0]?.note).toContain("continuity not checked (previous_unreadable)");
    expect(unreadable.turnoverChecks).toEqual([
      expect.objectContaining({
        sourceId: urlAdapter.id,
        status: "skipped",
        skipReason: "previous_unreadable",
      }),
    ]);
    expect(unreadable.warnings).toEqual([
      "endfield-season: turnover continuity not checked (previous_unreadable)",
    ]);
    expect(stepSummary(unreadable)).toContain("continuity not checked (`previous_unreadable`)");
  });
});

describe("B1 — durable turnover continuity issue planner and workflow wiring", () => {
  const sampleReport = (overrides: Partial<TurnoverRunReport> = {}): TurnoverRunReport => ({
    schemaVersion: 1,
    generatedAt: "2026-11-11T12:49:16.754Z",
    winnerLosses: [
      {
        game: "hsr",
        sourceId: "hsr-kqm-hsrnews",
        id: "hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02",
        title: "Memory of Chaos: Survival of the Fittest",
        sourceUrl: "https://github.com/KQM-git/HSRNews/blob/master/archive/1437.md",
        endsAt: "2026-12-13T19:59:00.000Z",
        endPrecision: "exact",
        regionEnds: {
          asia: "2026-12-13T19:59:00.000Z",
          europe: "2026-12-14T02:59:00.000Z",
          america: "2026-12-14T08:59:00.000Z",
        },
        latestEndUtc: "2026-12-14T08:59:00.000Z",
        reason: "region_active",
        classification: "unexplained",
        replacedById: null,
        replacedByTitle: null,
        replacedBySourceId: null,
      },
    ],
    coveredLosses: [],
    checks: [],
    ...overrides,
  });

  test("opens on first loss, suppresses identical repeats, comments on new keys, and never auto-closes", () => {
    const clean: TurnoverRunReport = {
      schemaVersion: 1,
      generatedAt: "2026-11-11T12:49:16.754Z",
      winnerLosses: [],
      coveredLosses: [],
      checks: [],
    };
    expect(planTurnoverIssue(null, clean)).toEqual({ kind: "none" });

    // 1. Open on first actionable loss
    const first = planTurnoverIssue(null, sampleReport(), {
      runUrl: "https://github.com/maxvfk/game-calendar/actions/runs/1",
    });
    expect(first.kind).toBe("open");
    if (first.kind !== "open") throw new Error("expected open");
    expect(keysFromTurnoverBody(first.body)).toHaveLength(1);
    expect(linesFromTurnoverBody(first.body)).toHaveLength(1);
    expect(first.body).toContain("`hsr` · `hsr-kqm-hsrnews` · `hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02` · 2026-12-14T08:59:00.000Z");
    expect(first.body).toContain("never closed automatically");

    const openIssue = { number: 42, body: first.body };

    // 2. Clean cycle while open -> NEVER auto-closes
    expect(planTurnoverIssue(openIssue, clean)).toEqual({ kind: "none" });

    // 3. Identical repeat -> suppressed (no edit, no comment)
    expect(planTurnoverIssue(openIssue, sampleReport())).toEqual({ kind: "none" });

    // 4. New key arrives -> update preserves existing line + comments ONLY the new item
    const secondReport = sampleReport({
      generatedAt: "2026-11-29T23:12:37.419Z",
      winnerLosses: [
        ...sampleReport().winnerLosses,
        {
          game: "genshin",
          sourceId: "genshin-kqm-ginews",
          id: "genshin:stress-block-smashing-project:2026-11-20",
          title: "Stress Block Smashing Project",
          sourceUrl: "https://github.com/KQM-git/GINews/blob/master/archive/21978.md",
          endsAt: "2026-11-30T00:00:00.000Z",
          endPrecision: "day",
          regionEnds: null,
          latestEndUtc: "2026-11-30T09:00:00.000Z",
          reason: "day_window_open",
          classification: "unexplained",
          replacedById: null,
          replacedByTitle: null,
          replacedBySourceId: null,
        },
      ],
    });
    const updated = planTurnoverIssue(openIssue, secondReport, {
      runUrl: "https://github.com/maxvfk/game-calendar/actions/runs/2",
    });
    expect(updated.kind).toBe("update");
    if (updated.kind !== "update") throw new Error("expected update");
    expect(updated.number).toBe(42);
    expect(keysFromTurnoverBody(updated.body)).toHaveLength(2);
    expect(linesFromTurnoverBody(updated.body)).toHaveLength(2);
    expect(updated.comment).toContain("genshin:stress-block-smashing-project:2026-11-20");
    expect(updated.comment).not.toContain("survival-of-the-fittest");

    // 5. applyTurnoverIssue posts comment BEFORE editing the body marker
    const calls: string[] = [];
    const client: TurnoverIssueClient = {
      create(title) {
        calls.push(`create:${title}`);
        return "https://github.com/maxvfk/game-calendar/issues/42";
      },
      comment(num) {
        calls.push(`comment:${num}`);
      },
      edit(num) {
        calls.push(`edit:${num}`);
      },
    };
    expect(applyTurnoverIssue(first, client)).toContain("opened");
    expect(applyTurnoverIssue(updated, client)).toBe("updated #42 with a comment");
    expect(calls).toEqual([`create:${TURNOVER_ISSUE_TITLE}`, "comment:42", "edit:42"]);
  });

  test("S1: neutralises @mentions, #issue refs, links, images, and backticks inside inline code spans in body and comment", () => {
    const hostileTitle =
      "Event @octocat [click](https://evil.example) ![i](https://evil.example/p.png) `break` <b>x</b> #1";
    const firstReport = sampleReport({
      winnerLosses: [
        {
          ...sampleReport().winnerLosses[0]!,
          id: "hsr:hostile-open:2026-12-01",
          title: hostileTitle,
          sourceUrl: "https://example.test/notice/1",
        },
      ],
    });
    const opened = planTurnoverIssue(null, firstReport);
    expect(opened.kind).toBe("open");
    if (opened.kind !== "open") throw new Error("expected open");

    const secondReport = sampleReport({
      generatedAt: "2026-12-02T01:00:00.000Z",
      winnerLosses: [
        ...firstReport.winnerLosses,
        {
          ...sampleReport().winnerLosses[0]!,
          id: "hsr:hostile-comment:2026-12-02",
          title: hostileTitle,
          sourceUrl: "javascript:alert(1) @octocat #99",
        },
      ],
    });
    const updated = planTurnoverIssue({ number: 42, body: opened.body }, secondReport);
    expect(updated.kind).toBe("update");
    if (updated.kind !== "update") throw new Error("expected update");

    const expectedSpan =
      "`Event @octocat [click](https://evil.example) ![i](https://evil.example/p.png) 'break' x #1`";
    for (const text of [opened.body, updated.body, updated.comment]) {
      expect(text).toContain(expectedSpan);
      // Strip all inline code spans and verify zero bare mentions, issue refs,
      // markdown links, images, or non-http(s) URLs remain outside code spans.
      const outsideCode = text.replace(/`[^`]*`/g, "");
      expect(outsideCode).not.toContain("@octocat");
      expect(outsideCode).not.toContain("#1");
      expect(outsideCode).not.toContain("#99");
      expect(outsideCode).not.toContain("[click]");
      expect(outsideCode).not.toContain("![i]");
      expect(outsideCode).not.toContain("javascript:");
    }
  });

  test("escalates baseline read/parse skips to issue, while excluding first_capture and url_changed", () => {
    const report: TurnoverRunReport = {
      schemaVersion: 1,
      generatedAt: "2026-12-02T01:00:00.000Z",
      winnerLosses: [],
      coveredLosses: [],
      checks: [
        { sourceId: "s-first", game: "hsr", status: "skipped", skipReason: "first_capture", previousCount: null, nextCount: 3, previousActiveCount: null, lost: [] },
        { sourceId: "s-url", game: "endfield", status: "skipped", skipReason: "url_changed", previousCount: null, nextCount: 3, previousActiveCount: null, lost: [] },
        { sourceId: "s-unreadable", game: "genshin", status: "skipped", skipReason: "previous_unreadable", previousCount: null, nextCount: 3, previousActiveCount: null, lost: [] },
        { sourceId: "s-unparseable", game: "zzz", status: "skipped", skipReason: "previous_unparseable", previousCount: null, nextCount: 3, previousActiveCount: null, lost: [] },
      ],
    };
    const items = itemsFromTurnoverReport(report);
    expect(items.map((i) => i.key)).toEqual([
      "skip|genshin|s-unreadable|previous_unreadable",
      "skip|zzz|s-unparseable|previous_unparseable",
    ]);
    expect(items.every((i) => i.line.startsWith("- [low-priority skip]"))).toBe(true);
  });

  test("parseArgs accepts --turnover-report and rejects missing value", () => {
    expect(parseArgs(["--turnover-report", "/tmp/report.json"]).turnoverReport).toBe("/tmp/report.json");
    expect(() => parseArgs(["--turnover-report"])).toThrow("--turnover-report requires a value");
  });

  test(".github/workflows/refresh.yml wires turnover continuity issue on main only, advisory, before health gate", async () => {
    const workflow = await Bun.file(
      new URL("../.github/workflows/refresh.yml", import.meta.url),
    ).text();
    expect(workflow).toContain("--turnover-report");
    const step = workflow.indexOf("Turnover continuity issue");
    const health = workflow.indexOf("Report source health");
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(health);
    const block = workflow.slice(step, health);
    expect(block).toContain("id: turnover_issue");
    expect(block).toContain("github.ref == 'refs/heads/main'");
    expect(block).toContain("inputs.dry_run != true");
    expect(block).toContain("continue-on-error: true");
    expect(block).toContain("bun scripts/turnover-continuity-issue.ts");
    expect(block).toContain("Upload undelivered turnover report");
    expect(block).toContain("steps.turnover_issue.outcome == 'failure'");
    const healthBlock = workflow.slice(health);
    expect(healthBlock).toContain("TURNOVER_REPORT_FAILED");
    expect(healthBlock).toContain("TURNOVER_ISSUE_OUTCOME");
  });

  test("F05: persistTurnoverReport surfaces write failures in warnings, annotations, step summary, and outputs", async () => {
    const summary: RefreshSummary = {
      changed: 1,
      attempted: 1,
      confirmed: 1,
      outcomes: [],
      warnings: [],
      broken: [],
      newlyBroken: [],
      hardFailure: null,
      assumedRobots: [],
      forced: [],
      turnoverWinnerLosses: sampleReport().winnerLosses,
      turnoverCoveredLosses: [],
      turnoverChecks: sampleReport().checks,
    };

    const ok = await persistTurnoverReport(
      "/nonexistent/turnover-continuity.v1.json",
      summary,
      "2026-12-27T15:00:00.000Z",
      async () => {
        throw new Error("ENOSPC: disk full");
      },
    );
    expect(ok).toBe(false);
    expect(summary.turnoverReportError).toContain("ENOSPC: disk full");
    expect(summary.warnings.some((w) => w.includes("ENOSPC: disk full"))).toBe(true);
    expect(
      annotations(summary).some((a) =>
        a.startsWith("::error title=Turnover continuity report write failed::"),
      ),
    ).toBe(true);
    expect(stepSummary(summary)).toContain("Turnover report diagnostic error:");
    expect(outputs(summary)).toContain("turnoverReportFailed=true");

    const dir = await mkdtemp(join(tmpdir(), "turnover-persist-ok-"));
    try {
      const reportFile = join(dir, "report.json");
      const recovered = await persistTurnoverReport(
        reportFile,
        summary,
        "2026-12-27T15:05:00.000Z",
      );
      expect(recovered).toBe(true);
      expect(summary.turnoverReportError).toBeNull();
      expect(outputs(summary)).toContain("turnoverReportFailed=false");
      const written = (await Bun.file(reportFile).json()) as TurnoverRunReport;
      expect(written.schemaVersion).toBe(1);
      expect(written.winnerLosses).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("F05: runTurnoverIssueCli fails visibly on missing/corrupt report and GitHub API outage, and recovers on replay", async () => {
    const dir = await mkdtemp(join(tmpdir(), "turnover-cli-f05-"));
    try {
      // 1. Missing report MUST exit 1 (never silent exit 0)
      const missingLogs: string[] = [];
      const missingErrs: string[] = [];
      const missingCode = await runTurnoverIssueCli({
        reportPath: join(dir, "missing.json"),
        isGitHubActions: true,
        log: (l) => missingLogs.push(l),
        error: (l) => missingErrs.push(l),
      });
      expect(missingCode).toBe(1);
      expect(missingLogs.some((l) => l.includes("::error title=Turnover continuity report missing::"))).toBe(true);
      expect(missingErrs.some((l) => l.includes("missing.json"))).toBe(true);

      // 2. Corrupt JSON / invalid schema MUST exit 1
      const badJson = join(dir, "corrupt.json");
      await Bun.write(badJson, "{not json");
      expect(
        await runTurnoverIssueCli({
          reportPath: badJson,
          isGitHubActions: true,
          log: () => {},
          error: () => {},
        }),
      ).toBe(1);

      const wrongSchema = join(dir, "wrong-schema.json");
      await Bun.write(wrongSchema, JSON.stringify({ schemaVersion: 99 }));
      expect(
        await runTurnoverIssueCli({
          reportPath: wrongSchema,
          isGitHubActions: true,
          log: () => {},
          error: () => {},
        }),
      ).toBe(1);

      // 2b. Nested malformed elements in checks / winnerLosses / coveredLosses / generatedAt MUST fail closed (exit 1)
      const malformedPayloads: Array<[string, unknown]> = [
        [
          "skipped-check-missing-skipReason.json",
          {
            schemaVersion: 1,
            generatedAt: "2026-12-27T15:00:00.000Z",
            winnerLosses: [],
            coveredLosses: [],
            checks: [{ status: "skipped" }],
          },
        ],
        [
          "bad-generatedAt.json",
          {
            schemaVersion: 1,
            generatedAt: "not-a-timestamp",
            winnerLosses: [],
            coveredLosses: [],
            checks: [],
          },
        ],
        [
          "bad-winnerLoss.json",
          {
            schemaVersion: 1,
            generatedAt: "2026-12-27T15:00:00.000Z",
            winnerLosses: [{ id: "hsr:broken:2026-12-01" }],
            coveredLosses: [],
            checks: [],
          },
        ],
        [
          "bad-coveredLoss.json",
          {
            schemaVersion: 1,
            generatedAt: "2026-12-27T15:00:00.000Z",
            winnerLosses: [],
            coveredLosses: [{ game: "hsr", sourceId: "hsr-kqm-hsrnews" }],
            checks: [],
          },
        ],
      ];
      for (const [name, payload] of malformedPayloads) {
        const p = join(dir, name);
        await Bun.write(p, JSON.stringify(payload));
        const errLogs: string[] = [];
        const code = await runTurnoverIssueCli({
          reportPath: p,
          isGitHubActions: true,
          log: (l) => errLogs.push(l),
          error: () => {},
        });
        expect(code).toBe(1);
        expect(
          errLogs.some((l) => l.includes("::error title=Turnover continuity report invalid::")),
        ).toBe(true);
      }

      // 3. GitHub Issues API outage exits 1, logs undelivered items, and preserved JSON replays cleanly later
      const preserved = join(dir, "preserved-turnover.v1.json");
      await Bun.write(preserved, JSON.stringify(sampleReport(), null, 2));

      const outageLogs: string[] = [];
      const outageErrs: string[] = [];
      const outageCode = await runTurnoverIssueCli({
        reportPath: preserved,
        isGitHubActions: true,
        runUrl: "https://github.com/maxvfk/game-calendar/actions/runs/999",
        findOpenIssue: () => {
          throw new Error("HTTP 503 %Service\nUnavailable");
        },
        log: (l) => outageLogs.push(l),
        error: (l) => outageErrs.push(l),
      });
      expect(outageCode).toBe(1);
      expect(
        outageLogs.some(
          (l) =>
            l.includes("::error title=Turnover continuity issue delivery failed::") &&
            l.includes("%25Service") &&
            !l.includes("\n"),
        ),
      ).toBe(true);
      expect(outageErrs.some((l) => l.includes("hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02"))).toBe(true);

      // 4. Replay the preserved report artifact after API recovers -> delivers the lost item cleanly
      const delivered: string[] = [];
      const replayCode = await runTurnoverIssueCli({
        reportPath: preserved,
        runUrl: "https://github.com/maxvfk/game-calendar/actions/runs/999",
        findOpenIssue: () => null,
        client: {
          create(title, body) {
            delivered.push(title);
            delivered.push(body);
            return "https://github.com/maxvfk/game-calendar/issues/77";
          },
          edit() {},
          comment() {},
        },
        log: () => {},
        error: () => {},
      });
      expect(replayCode).toBe(0);
      expect(delivered[0]).toBe(TURNOVER_ISSUE_TITLE);
      expect(delivered[1]).toContain("hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02");

      // 5. Partial API failure (comment succeeds, edit fails with 503) -> replay skips duplicate comment and finishes edit
      const secondReport = sampleReport({
        generatedAt: "2026-11-29T23:12:37.419Z",
        winnerLosses: [
          ...sampleReport().winnerLosses,
          {
            game: "genshin",
            sourceId: "genshin-kqm-ginews",
            id: "genshin:stress-block-smashing-project:2026-11-20",
            title: "Stress Block Smashing Project",
            sourceUrl: "https://github.com/KQM-git/GINews/blob/master/archive/21978.md",
            endsAt: "2026-11-30T00:00:00.000Z",
            endPrecision: "day",
            regionEnds: null,
            latestEndUtc: "2026-11-30T09:00:00.000Z",
            reason: "day_window_open",
            classification: "unexplained",
            replacedById: null,
            replacedByTitle: null,
            replacedBySourceId: null,
          },
        ],
      });
      const partialPath = join(dir, "partial-replay.v1.json");
      await Bun.write(partialPath, JSON.stringify(secondReport, null, 2));

      let issueBody = delivered[1]!;
      const botComments: string[] = [];
      let failEdit = true;
      const partialClient: TurnoverIssueClient = {
        create() {
          throw new Error("unexpected create");
        },
        comment(_num, body) {
          botComments.push(body);
        },
        edit(_num, body) {
          if (failEdit) throw new Error("HTTP 503 during edit");
          issueBody = body;
        },
        listBotComments() {
          return botComments;
        },
      };

      const partialExit = await runTurnoverIssueCli({
        reportPath: partialPath,
        findOpenIssue: () => ({ number: 77, body: issueBody }),
        client: partialClient,
        log: () => {},
        error: () => {},
      });
      expect(partialExit).toBe(1);
      expect(botComments).toHaveLength(1);
      expect(keysFromTurnoverBody(issueBody)).toHaveLength(1);

      failEdit = false;
      const replayLogs: string[] = [];
      const replayAfterPartial = await runTurnoverIssueCli({
        reportPath: partialPath,
        findOpenIssue: () => ({ number: 77, body: issueBody }),
        client: partialClient,
        log: (l) => replayLogs.push(l),
        error: () => {},
      });
      expect(replayAfterPartial).toBe(0);
      expect(botComments).toHaveLength(1); // NO duplicate comment posted on replay!
      expect(keysFromTurnoverBody(issueBody)).toHaveLength(2);
      expect(replayLogs.some((l) => l.includes("skipped duplicate comment"))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("F05: createGhTurnoverClient.listBotComments passes explicit --method GET and filters bot comments", () => {
    const seenArgs: string[][] = [];
    const ghClient = createGhTurnoverClient((args) => {
      seenArgs.push(args);
      return JSON.stringify([
        [
          { body: "human note", user: { login: "maxvfk" } },
          { body: "<!-- turnover-continuity-comment-keys: [\"k1\"] -->\nbot page 1", user: { login: "github-actions[bot]" } },
        ],
        [
          { body: "bot page 2", user: { login: "github-actions[bot]" } },
        ],
      ]);
    });
    const args = buildListBotCommentsArgs(42);
    expect(args).toEqual([
      "api",
      "--method",
      "GET",
      "--paginate",
      "--slurp",
      "repos/{owner}/{repo}/issues/42/comments",
      "-f",
      "per_page=100",
    ]);
    const comments = ghClient.listBotComments!(42);
    expect(seenArgs).toEqual([args]);
    expect(comments).toEqual([
      "<!-- turnover-continuity-comment-keys: [\"k1\"] -->\nbot page 1",
      "bot page 2",
    ]);
  });
});
