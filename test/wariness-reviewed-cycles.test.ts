import { expect, test } from "bun:test";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import { mergeEvents } from "../src/ingest/merge.ts";
import { clockFor, effectiveEnd } from "../src/shared/time.ts";
import { GachaEvent, Region, eventId } from "../src/shared/schema.ts";

/**
 * Season of Wariness (reviewed): weekly cycle deadlines for Cycles I and II.
 *
 * Official notes (news 0740) state Season of Wariness starts Dec 16 12:00 server
 * time with 3 cycles until before the next version update/maintenance, without
 * dating that maintenance. Following the weekly 04:00 server-time pattern of
 * earlier seasons, Cycles I and II close at 03:59 server time (Asia UTC+8;
 * Americas/Europe UTC−5) on Dec 23 and Dec 30. No Cycle III row or season-level
 * override is added here; the wiki season row carries the season entry.
 */

const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/endfield.json").json()).events;
const cycles = reviewed.filter(e => e.title.startsWith("Echoes of War: Season of Wariness — Cycle"));

// The Event page row as the wiki published it in snapshots/endfield-wikigg-events.html (pinned).
const wikiSeason = GachaEvent.parse({
  id: "endfield:season-of-wariness:2026-12-16", game: "endfield", title: "Season of Wariness", type: "challenge",
  summary: "Echoes of War Event", startsAt: "2026-12-16T04:00:00.000Z", startPrecision: "exact",
  endsAt: "2027-01-06T22:00:00.000Z", endPrecision: "exact", regionScoped: true,
  regionEnds: { asia: "2027-01-06T22:00:00.000Z", america: "2027-01-06T22:00:00.000Z", europe: "2027-01-06T22:00:00.000Z" },
  sourceId: "endfield-wikigg-events", sourceUrl: "https://endfield.wiki.gg/wiki/Season_of_Wariness", status: "published",
  extractionMethod: "parser", confidence: 0.95, version: 1,
  firstSeenAt: "2026-12-16T04:00:00.000Z", updatedAt: "2026-12-20T19:00:00.000Z",
});

test("Cycles I and II have canonical day IDs, exact regional ends and estimated provenance", () => {
  expect(cycles.map(e => e.id)).toEqual([
    "endfield:echoes-of-war-season-of-wariness-cycle-i:2026-12-16",
    "endfield:echoes-of-war-season-of-wariness-cycle-ii:2026-12-23",
  ]);
  expect(cycles.map(e => e.regionEnds)).toEqual([
    { asia: "2026-12-22T19:59:00.000Z", europe: "2026-12-23T08:59:00.000Z", america: "2026-12-23T08:59:00.000Z" },
    { asia: "2026-12-29T19:59:00.000Z", europe: "2026-12-30T08:59:00.000Z", america: "2026-12-30T08:59:00.000Z" },
  ]);
  for (const e of cycles) {
    expect(e.id).toBe(eventId(e.game, e.title, e.startsAt));
    expect(e).toMatchObject({
      type: "challenge",
      startPrecision: "day",
      endPrecision: "exact",
      regionScoped: true,
      sourceId: "reviewed-endfield",
      sourceUrl: "https://endfield.gryphline.com/en-us/news/0740",
      extractionMethod: "manual",
      provenanceStatus: "estimated",
      confidence: 0.85,
    });
  }
  // Cycle III ends with the season; no Cycle III row or reviewed season override is added.
  expect(cycles.some(e => e.title.endsWith("Cycle III"))).toBe(false);
  expect(reviewed.some(e => e.id === "endfield:season-of-wariness:2026-12-16")).toBe(false);
});

test("Cycles I and II merge cleanly with the wiki season row in both orders", () => {
  for (const groups of [[cycles, [wikiSeason]], [[wikiSeason], cycles]]) {
    const merged = mergeEvents(groups);
    expect(merged.conflicts).toHaveLength(0);
    expect(merged.events).toHaveLength(3);
    expect(new Set(merged.events.map(e => e.id))).toEqual(new Set([
      "endfield:season-of-wariness:2026-12-16",
      "endfield:echoes-of-war-season-of-wariness-cycle-i:2026-12-16",
      "endfield:echoes-of-war-season-of-wariness-cycle-ii:2026-12-23",
    ]));
  }
  for (const region of Region.options) {
    const seasonEnd = Date.parse(effectiveEnd(wikiSeason, region)!);
    for (const cycle of cycles) {
      expect(Date.parse(effectiveEnd(cycle, region)!)).toBeLessThan(seasonEnd);
      expect(clockFor(cycle, region, seasonEnd).ended).toBe(true);
    }
  }
});
