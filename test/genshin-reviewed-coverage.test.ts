import { expect, test } from "bun:test";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";

test("Genshin 7.1 coverage uses calendar dates without inventing server instants", async () => {
  const { events } = materializeReviewedBatch(await Bun.file("data/reviewed/genshin.json").json());
  // Original coverage subset; Phase II precision, Starlight and the 7.3 carry-over cycle have separate merge tests.
  expect(events.filter(e => e.startsAt < "2026-11-04" && !["genshin:void-stars-advent:2026-10-13",
    "genshin:la-chanson-cerise:2026-10-13",
    "genshin:starlight-voyage-heart-unbound:2026-10-19",
    "genshin:quest-completion-period-starlight-voyage-heart-unbound:2026-10-19",
    "genshin:overflowing-favor:2026-10-26",
    "genshin:epitome-invocation-azurelight-and-symphonist-of-scents:2026-10-13",
    "genshin:to-temper-thyself-and-journey-far:2026-11-02"].includes(e.id))).toHaveLength(17);
  expect(events.find(e => e.title === "Stygian Onslaught — Disturbance Outbreak (Version 7.1)"))
    .toMatchObject({ type: "challenge", endPrecision: "exact", regionScoped: true });
  for (const [title, start, end] of [
    ["To Temper Thyself and Journey Far — Cycle 5", "2026-08-10", "2026-11-02"],
    ["The Godforsaken Frostlands", "2026-08-12", "2026-11-03"],
  ] as const) {
    const event = events.find(e => e.title === title)!;
    expect(event).toMatchObject({ startPrecision: "day", endPrecision: "day", provenanceStatus: "official" });
    expect(event.startsAt.slice(0, 10)).toBe(start);
    expect(event.endsAt?.slice(0, 10)).toBe(end);
    expect(event.updatedAt).toBe("2026-09-23T00:08:13.000Z");
  }
  const missive = events.find(e => e.title === "Missive of Grace: A Thank-You Gift")!;
  expect(missive).toMatchObject({
    id: "genshin:missive-of-grace-a-thank-you-gift:2026-09-28",
    startPrecision: "day", endsAt: null, endPrecision: "unknown",
    firstSeenAt: "2026-09-21T19:31:13.000Z", updatedAt: "2026-09-23T00:08:13.000Z",
  });
  expect(events.find(e => e.title === "Resplendent Starlight")?.updatedAt).toBe("2026-09-21T19:31:13.000Z");
});

test("AM-0 keeps the pass end separate from purchase, the main challenge from Outbreak and both weapons together", async () => {
  const { events } = materializeReviewedBatch(await Bun.file("data/reviewed/genshin.json").json());
  const notice = (id: number) => events.filter(e => e.sourceUrl.endsWith(`/archive/${id}.md`) && e.startsAt >= "2026-11-04" && e.startsAt < "2026-12-16");
  expect(notice(21974)).toMatchObject([{
    id: "genshin:sacred-spirit-chronicle-version-7-2-battle-pass:2026-11-04",
    summary: expect.stringContaining("02:59 server time"),
    regionEnds: { asia: "2026-12-13T19:59:00.000Z", europe: "2026-12-14T02:59:00.000Z", america: "2026-12-14T08:59:00.000Z" },
  }]);
  expect(notice(21168)).toMatchObject([{
    id: "genshin:stygian-onslaught-version-7-2:2026-11-11",
    regionEnds: { asia: "2026-12-14T19:59:00.000Z", europe: "2026-12-15T02:59:00.000Z", america: "2026-12-15T08:59:00.000Z" },
  }]);
  expect(notice(21982)).toMatchObject([{
    id: "genshin:epitome-invocation-lightbearing-moonshard-and-golden-frostbound-oath:2026-11-24",
    recognitionSubjects: ["Lightbearing Moonshard", "Golden Frostbound Oath"],
    regionEnds: { asia: "2026-12-15T06:59:00.000Z", europe: "2026-12-15T13:59:00.000Z", america: "2026-12-15T19:59:00.000Z" },
  }]);
});
