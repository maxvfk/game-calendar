import { expect, test } from "bun:test";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import { parsePrydwenCzn } from "../src/ingest/parsers/prydwen-czn.ts";
import { mergeEvents } from "../src/ingest/merge.ts";
import { Region } from "../src/shared/schema.ts";
import { clockFor, dayOnlyEnd } from "../src/shared/time.ts";
import { assertExactBoundary, detailHtml } from "./helpers/verified-records.tsx";

const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/czn.json").json()).events;

const NEW_IDS = [
  "czn:basin-of-hyperspace-dimensional-twilight:2026-12-02",
  "czn:basin-of-hyperspace-dimensional-twilight:2026-12-27",
  "czn:full-scale-offensive:2026-11-11",
  "czn:full-scale-offensive:2027-01-03",
  "czn:special-tactical-training-200:2026-12-23",
  "czn:waiting-for-a-day-to-come:2026-12-23",
  "czn:etheas-cooking-class:2026-12-23",
  "czn:virtual-tactical-simulation-ethea:2026-12-23",
  "czn:arkhianon-supply:2026-12-23",
  "czn:galactic-disaster-season-6-immortality-a-hypothesis-main-content:2026-12-23",
] as const;

const added = reviewed.filter((e) => (NEW_IDS as readonly string[]).includes(e.id));

test("Season 6 & Dimensional Twilight recovery adds exactly 10 primary-STOVE verified records with unique IDs", () => {
  expect(added.map((e) => e.id)).toEqual([...NEW_IDS]);
  expect(new Set(reviewed.map((e) => e.id)).size).toBe(reviewed.length);
  for (const e of added) {
    expect(e).toMatchObject({
      game: "czn",
      regionScoped: false,
      regionEnds: null,
      provenanceStatus: "official",
      extractionMethod: "manual",
      confidence: 1,
    });
    expect(e.sourceUrl).toStartWith("https://page.onstove.com/chaoszeronightmare/en/view/");
  }
});

test("current and next Dimensional Twilight windows enforce exact 18:00 UTC rollover without extrapolation", () => {
  const current = added.find((e) => e.id === "czn:basin-of-hyperspace-dimensional-twilight:2026-12-02")!;
  const next = added.find((e) => e.id === "czn:basin-of-hyperspace-dimensional-twilight:2026-12-27")!;

  expect(current).toMatchObject({
    type: "challenge",
    startsAt: "2026-12-02T00:00:00.000Z",
    startPrecision: "day",
    endsAt: "2026-12-27T18:00:00.000Z",
    endPrecision: "exact",
    sourceUrl: "https://page.onstove.com/chaoszeronightmare/en/view/14659038",
  });
  expect(next).toMatchObject({
    type: "challenge",
    startsAt: "2026-12-27T18:00:00.000Z",
    startPrecision: "exact",
    endsAt: "2027-01-10T18:00:00.000Z",
    endPrecision: "exact",
    sourceUrl: "https://page.onstove.com/chaoszeronightmare/en/view/14690654",
  });

  // No extrapolated Twilight windows within the Dec 2026 – Jan 10, 2027 recovery range
  // (upper-bounded so future officially announced cycles do not break this test).
  const twilightInWindow = reviewed.filter(
    (e) =>
      e.id.startsWith("czn:basin-of-hyperspace-dimensional-twilight:") &&
      e.startsAt >= "2026-12-01" &&
      e.startsAt < next.endsAt!,
  );
  expect(twilightInWindow.map((e) => e.id)).toEqual([current.id, next.id]);

  for (const region of Region.options) {
    assertExactBoundary(current, region, "2026-12-27T18:00:00.000Z");
    assertExactBoundary(next, region, "2027-01-10T18:00:00.000Z");
    expect(clockFor(next, region, Date.parse("2026-12-27T17:59:59Z")).upcoming).toBe(true);
    expect(clockFor(next, region, Date.parse("2026-12-27T18:00:00Z")).live).toBe(true);
  }
});

test("current and next Full-Scale Offensive seasons enforce exact 18:00 UTC handoff without extrapolation", () => {
  const current = added.find((e) => e.id === "czn:full-scale-offensive:2026-11-11")!;
  const next = added.find((e) => e.id === "czn:full-scale-offensive:2027-01-03")!;

  expect(current).toMatchObject({
    type: "challenge",
    startsAt: "2026-11-11T00:00:00.000Z",
    startPrecision: "day",
    endsAt: "2027-01-03T18:00:00.000Z",
    endPrecision: "exact",
    sourceUrl: "https://page.onstove.com/chaoszeronightmare/en/view/14625528",
  });
  expect(next).toMatchObject({
    type: "challenge",
    startsAt: "2027-01-03T18:00:00.000Z",
    startPrecision: "exact",
    endsAt: "2027-01-31T18:00:00.000Z",
    endPrecision: "exact",
    sourceUrl: "https://page.onstove.com/chaoszeronightmare/en/view/14690654",
  });

  // No extrapolated Full-Scale Offensive windows before Jan 31, 2027
  // (upper-bounded so future officially announced seasons do not break this test).
  const fsoInWindow = reviewed.filter(
    (e) =>
      e.id.startsWith("czn:full-scale-offensive:") &&
      e.startsAt >= "2026-11-01" &&
      e.startsAt < next.endsAt!,
  );
  expect(fsoInWindow.map((e) => e.id)).toEqual([current.id, next.id]);

  for (const region of Region.options) {
    assertExactBoundary(current, region, "2027-01-03T18:00:00.000Z");
    assertExactBoundary(next, region, "2027-01-31T18:00:00.000Z");
  }
});

test("Special Tactical Training 200% ends exactly Dec 29 18:00 UTC while maintenance-ended Season 6 rows stay day-precision", () => {
  const training = added.find((e) => e.id === "czn:special-tactical-training-200:2026-12-23")!;
  expect(training).toMatchObject({
    startsAt: "2026-12-23T00:00:00.000Z",
    startPrecision: "day",
    endsAt: "2026-12-29T18:00:00.000Z",
    endPrecision: "exact",
    sourceUrl: "https://page.onstove.com/chaoszeronightmare/en/view/14690654",
  });
  for (const region of Region.options) {
    assertExactBoundary(training, region, "2026-12-29T18:00:00.000Z");
  }

  const maintenanceEnded = [
    ["czn:waiting-for-a-day-to-come:2026-12-23", "2027-01-13T00:00:00.000Z"],
    ["czn:etheas-cooking-class:2026-12-23", "2027-01-13T00:00:00.000Z"],
    ["czn:virtual-tactical-simulation-ethea:2026-12-23", "2027-01-13T00:00:00.000Z"],
    ["czn:arkhianon-supply:2026-12-23", "2027-02-03T00:00:00.000Z"],
    ["czn:galactic-disaster-season-6-immortality-a-hypothesis-main-content:2026-12-23", "2027-03-17T00:00:00.000Z"],
  ] as const;

  for (const [id, expectedEnd] of maintenanceEnded) {
    const e = added.find((row) => row.id === id)!;
    expect(e).toMatchObject({
      startsAt: "2026-12-23T00:00:00.000Z",
      startPrecision: "day",
      endsAt: expectedEnd,
      endPrecision: "day",
      sourceUrl: "https://page.onstove.com/chaoszeronightmare/en/view/14690654",
    });
    expect(dayOnlyEnd(e)).toBe(true);
    for (const region of Region.options) {
      expect(detailHtml(e, region, Date.parse("2026-12-27T14:00:00Z"))).toContain("Time unconfirmed");
    }
  }
});

test("Season 6 reviewed records merge cleanly with pinned Prydwen banners with zero new conflicts", async () => {
  const parsed = parsePrydwenCzn(
    await Bun.file("test/fixtures/czn/verified-banners-2026-10-22.html").text(),
    {
      game: "czn",
      sourceId: "czn-prydwen-banners",
      sourceUrl: "https://www.prydwen.gg/chaos-zero-nightmare/banners",
      now: "2026-12-27T14:18:00.000Z",
    },
  );
  const before = mergeEvents([reviewed.filter((e) => !(NEW_IDS as readonly string[]).includes(e.id)), parsed]);
  const after = mergeEvents([reviewed, parsed]);
  expect(after.conflicts).toEqual(before.conflicts);
  expect(after.events.filter((e) => !(NEW_IDS as readonly string[]).includes(e.id))).toEqual(before.events);
  for (const e of added) {
    expect(after.events.filter((m) => m.id === e.id)).toEqual([e]);
  }
});
