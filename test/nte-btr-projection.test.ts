import { expect, test } from "bun:test";
import { NTE_BTR_ANCHOR, NTE_BTR_CYCLE_MS, NTE_BTR_EFFECTIVE_FROM, nteBeyondTheRailsCycles, nteBtrCycleId } from "../src/ingest/recurring-endgame.ts";
import { nteBuildBtrParser } from "../src/ingest/parsers/ntebuild-btr.ts";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import { GachaEvent } from "../src/shared/schema.ts";

/**
 * Beyond the Rails 14-day projection (2026-12-02).
 *
 * NTEBuild stopped listing BtR cycles after Glinting Circle (Nov 5-19). The mode
 * keeps one global clock, a new Special Route every 14 days at 05:00 UTC+8
 * (docs/research/nte-recurring-endgame.md), so the cycles it leaves out are
 * projected as estimates, and a sourced cycle replaces its projection.
 */

const NOW = "2026-12-02T16:00:00.000Z";
const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/nte.json").json()).events;
const ntebuild = nteBuildBtrParser.parse(await Bun.file("test/fixtures/nte/snapshots-418d518/nte-ntebuild-btr.html").text(), {
  game: "nte", sourceId: "nte-ntebuild-btr", sourceUrl: "https://www.ntebuild.com/events", now: NOW,
});
// Replay the sources available at NOW, before the Convergence Circle confirmation.
const sourced = [...reviewed.filter(e => e.updatedAt <= NOW), ...ntebuild];

test("every sourced cycle sits on the 05:00 UTC+8 grid the projection uses", () => {
  const btr = sourced.filter(e => e.title.startsWith("Beyond the Rails") && Date.parse(e.startsAt) >= NTE_BTR_ANCHOR);
  expect(btr.map(e => e.id).sort()).toEqual(["nte:beyond-the-rails-glinting-circle:2026-11-05", "nte:beyond-the-rails-whisper-circle:2026-09-09"]);
  for (const e of btr) {
    expect((Date.parse(e.startsAt) - NTE_BTR_ANCHOR) % NTE_BTR_CYCLE_MS).toBe(0);
    expect(Date.parse(e.endsAt!) - Date.parse(e.startsAt)).toBe(NTE_BTR_CYCLE_MS - 60_000);
  }
  // Whisper Circle: official Sep 10 05:00 to Sep 24 04:59 (UTC+8).
  expect(reviewed.find(e => e.id === "nte:beyond-the-rails-whisper-circle:2026-09-09")).toMatchObject({
    startsAt: "2026-09-09T21:00:00.000Z", endsAt: "2026-09-23T20:59:00.000Z", provenanceStatus: "official",
  });
});

test("projects the cycles after Glinting Circle with exact global boundaries", () => {
  const cycles = nteBeyondTheRailsCycles(NOW, sourced);
  expect(cycles.map(e => [e.id, e.startsAt, e.endsAt])).toEqual([
    ["nte:beyond-the-rails-nov-19:2026-11-19", "2026-11-18T21:00:00.000Z", "2026-12-02T20:59:00.000Z"],
    ["nte:beyond-the-rails-dec-3:2026-12-03", "2026-12-02T21:00:00.000Z", "2026-12-16T20:59:00.000Z"],
    ["nte:beyond-the-rails-dec-17:2026-12-17", "2026-12-16T21:00:00.000Z", "2026-12-30T20:59:00.000Z"],
    ["nte:beyond-the-rails-dec-31:2026-12-31", "2026-12-30T21:00:00.000Z", "2027-01-13T20:59:00.000Z"],
    ["nte:beyond-the-rails-jan-14:2027-01-14", "2027-01-13T21:00:00.000Z", "2027-01-27T20:59:00.000Z"],
    ["nte:beyond-the-rails-jan-28:2027-01-28", "2027-01-27T21:00:00.000Z", "2027-02-10T20:59:00.000Z"],
  ]);
  for (const e of cycles) {
    expect(GachaEvent.parse(e)).toEqual(e);
    expect(e).toMatchObject({
      game: "nte", type: "challenge", startPrecision: "exact", endPrecision: "exact",
      regionScoped: false, regionEnds: null, provenanceStatus: "estimated", confidence: 0.6,
      sourceId: "recurring-nte-beyond-the-rails",
    });
  }
  // Exactly one cycle is live at any instant, with no gap at the 05:00 UTC+8 handover.
  for (const at of ["2026-12-02T20:59:00.000Z", "2026-12-02T21:00:00.000Z", "2026-12-02T23:30:00.000Z"]) {
    expect(cycles.filter(e => e.startsAt <= at && e.endsAt! >= at)).toHaveLength(1);
  }
});

test("nothing is projected over the cycles the source covered", () => {
  const early = nteBeyondTheRailsCycles("2026-11-01T00:00:00.000Z", sourced);
  expect(early[0]!.id).toBe("nte:beyond-the-rails-nov-19:2026-11-19");
  expect(early.every(e => e.startsAt >= "2026-11-18T21:00:00.000Z")).toBe(true);
});

test("a sourced cycle replaces its projection under the same ID; an off-grid one freezes the rule", () => {
  const dec3 = "nte:beyond-the-rails-dec-3:2026-12-03";
  expect(nteBtrCycleId("2026-12-03")).toBe(dec3);
  const named = { ...ntebuild[0]!, id: dec3, title: "Beyond the Rails: Example Circle",
    startsAt: "2026-12-02T21:00:00.000Z", endsAt: "2026-12-16T20:59:00.000Z" };
  const replaced = nteBeyondTheRailsCycles(NOW, [...sourced, named]);
  expect(replaced.map(e => e.id)).not.toContain(dec3);
  expect(replaced).toHaveLength(5);
  // The feed then has exactly one row for the cycle, under the key saved progress uses.
  const feedIds = [...replaced, named].map(e => e.id);
  expect(feedIds.filter(id => id === dec3)).toHaveLength(1);

  // A date-only reviewed row for the same UTC+8 day also replaces it, and is checked against the grid.
  const reviewedDay = { ...named, sourceId: "reviewed-nte", startsAt: "2026-12-03T00:00:00.000Z", startPrecision: "day" as const,
    endsAt: null, endPrecision: "unknown" as const };
  expect(nteBeyondTheRailsCycles(NOW, [...sourced, reviewedDay]).map(e => e.id)).not.toContain(dec3);
  expect(nteBeyondTheRailsCycles(NOW, [...sourced, { ...reviewedDay, startsAt: "2026-12-04T00:00:00.000Z" }])).toEqual([]);

  const moved = { ...named, startsAt: "2026-12-03T21:00:00.000Z", endsAt: "2026-12-17T20:59:00.000Z" };
  expect(nteBeyondTheRailsCycles(NOW, [...sourced, moved])).toEqual([]);
  const shortened = { ...named, endsAt: "2026-12-09T20:59:00.000Z" };
  expect(nteBeyondTheRailsCycles(NOW, [...sourced, shortened])).toEqual([]);
});

test("reviewed rows for projected cycles use the projection's ID", () => {
  // Event IDs are localStorage keys: a reviewed row for a cycle from Nov 19 on must
  // carry the projected ID, or the cycle's saved progress would be lost.
  for (const e of reviewed.filter(e => e.title.startsWith("Beyond the Rails"))) {
    const day = e.startPrecision === "exact" ? new Date(Date.parse(e.startsAt) + 8 * 3_600_000).toISOString().slice(0, 10) : e.startsAt.slice(0, 10);
    if (day >= NTE_BTR_EFFECTIVE_FROM) expect(e.id).toBe(nteBtrCycleId(day));
  }
});
