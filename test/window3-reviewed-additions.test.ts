import { expect, test } from "bun:test";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import { parseKqmHsrNews } from "../src/ingest/parsers/kqm-hsrnews.ts";
import { mergeEvents } from "../src/ingest/merge.ts";
import { eventId } from "../src/shared/schema.ts";

test("Genshin Stygian Onslaught 7.3 reviewed record has exact regional ends and is distinct from 7.2", async () => {
  const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/genshin.json").json()).events;
  const v73Id = "genshin:stygian-onslaught-version-7-3:2026-12-23";
  const v72Id = "genshin:stygian-onslaught-version-7-2:2026-11-11";
  const v73 = reviewed.find((e) => e.id === v73Id);
  const v72 = reviewed.find((e) => e.id === v72Id);

  expect(v72).toBeDefined();
  expect(v73).toBeDefined();
  expect(v73!.id).toBe(eventId("genshin", "Stygian Onslaught — Version 7.3", "2026-12-23T00:00:00.000Z"));
  expect(v73!.id).not.toBe(v72!.id);
  expect(v73).toMatchObject({
    id: v73Id,
    game: "genshin",
    title: "Stygian Onslaught — Version 7.3",
    type: "challenge",
    startsAt: "2026-12-23T00:00:00.000Z",
    startPrecision: "day",
    endsAt: "2027-01-25T19:59:00.000Z",
    endPrecision: "exact",
    regionScoped: true,
    regionEnds: {
      asia: "2027-01-25T19:59:00.000Z",
      europe: "2027-01-26T02:59:00.000Z",
      america: "2027-01-26T08:59:00.000Z",
    },
    sourceUrl: "https://github.com/KQM-git/GINews/blob/master/archive/21168.md",
    provenanceStatus: "official",
    confidence: 1,
  });
  expect(v73!.summary).toContain("Disturbance Outbreak");
  expect(v73!.summary).toContain("January 2 at 03:59 server time");
});

test("HSR Intersecting Melodies reviewed record uses unknown end date for unannounced Version 5.0 close", async () => {
  const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/hsr.json").json()).events;
  const id = "hsr:intersecting-melodies:2026-12-23";
  const record = reviewed.find((e) => e.id === id);

  expect(record).toBeDefined();
  expect(record!.id).toBe(eventId("hsr", "Intersecting Melodies", "2026-12-23T00:00:00.000Z"));
  expect(record).toMatchObject({
    id,
    game: "hsr",
    title: "Intersecting Melodies",
    type: "login",
    startsAt: "2026-12-23T00:00:00.000Z",
    startPrecision: "day",
    endsAt: null,
    endPrecision: "unknown",
    regionScoped: false,
    regionEnds: null,
    sourceUrl: "https://github.com/KQM-git/HSRNews/blob/master/archive/1498.md",
    provenanceStatus: "official",
    confidence: 1,
  });
  expect(record!.summary).toContain("Astra Yao");
  expect(record!.summary).toContain("Version 5.0 end date is not yet announced");
});

test("HSR Version 4.8 Nameless Honor reviewed record overrides parser cleanly in both merge orders", async () => {
  const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/hsr.json").json()).events;
  const id = "hsr:version-4-8-nameless-honor:2026-12-23";
  const record = reviewed.find((e) => e.id === id);

  expect(record).toBeDefined();
  expect(record!.id).toBe(eventId("hsr", "Version 4.8 Nameless Honor", "2026-12-23T00:00:00.000Z"));
  expect(record).toMatchObject({
    id,
    game: "hsr",
    title: "Version 4.8 Nameless Honor",
    type: "other",
    startsAt: "2026-12-23T00:00:00.000Z",
    startPrecision: "day",
    endsAt: "2027-01-31T19:59:00.000Z",
    endPrecision: "exact",
    regionScoped: false,
    regionEnds: null,
    sourceUrl: "https://github.com/KQM-git/HSRNews/blob/master/archive/1491.md",
    provenanceStatus: "official",
    confidence: 1,
  });
  expect(record!.summary).toContain("2027/02/01 02:59 global");
  expect(record!.summary).toContain("2027/01/31 03:59 global");

  // Pinned factual excerpt of Version 4.8 Update Details (1498) + Nameless Honor (1491)
  // so this blocking unit test never depends on the rolling HSR snapshot.
  const raw = [
    '# [Version 4.8 "Traveler from the Film Reel" Update Details](archive/1498.md)',
    "### Update and Compensation Details",
    "Begins at 2026/12/23 06:00:00 (global). The update will take approximately 5 hours.",
    "-----",
    '# [Version 4.8 "Nameless Honor" Update](archive/1491.md)',
    "### Start Date",
    "After the Version 4.8 update — 2027/02/01 03:59:00 (global)",
    "### Attention",
    "- The purchase of Nameless Glory, Nameless Medal, and Honor Badge will be closed for this period at **2027/02/01 02:59:00 (global)**.",
    "- In the webpage top-up center, the purchase deadline for Nameless Glory, Nameless Medal, and Honor Badge will be **2027/01/31 03:59:00 (global)**.",
    "-----",
  ].join("\n");
  const parsed = parseKqmHsrNews(raw, {
    game: "hsr",
    sourceId: "hsr-kqm-hsrnews",
    sourceUrl: "https://api.github.com/repos/KQM-git/HSRNews/contents/readme.md",
    now: "2026-12-24T16:15:35.543Z",
  });
  const parsedHonor = parsed.find((e) => e.id === id);
  expect(parsedHonor).toBeDefined();

  for (const groups of [
    [reviewed, parsed],
    [parsed, reviewed],
  ]) {
    const merged = mergeEvents(groups);
    expect(merged.conflicts).toHaveLength(0);
    const winners = merged.events.filter((e) => e.id === id);
    expect(winners).toHaveLength(1);
    expect(winners[0]!.extractionMethod).toBe("manual");
    expect(winners[0]!.summary).toBe(record!.summary);
  }
});
