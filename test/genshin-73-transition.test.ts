import { expect, test } from "bun:test";
import { parseKqmGinNews } from "../src/ingest/parsers/kqm-ginews.ts";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import { mergeEvents } from "../src/ingest/merge.ts";
import { evaluateEventActive } from "../src/ingest/turnover-continuity.ts";

const raw = await Bun.file("test/fixtures/genshin/transition-7-3-2026-12-16.md").text();
const ctx = {
  now: "2026-12-17T09:34:24.089Z", sourceUrl: "https://api.github.com/repos/KQM-git/GINews/contents/readme.md",
  sourceId: "genshin-kqm-ginews", game: "genshin" as const,
};
const ids = {
  22037: "genshin:darkest-night-turns-to-dawn:2026-12-16",
  22038: "genshin:in-the-pale-stars-service:2026-12-16",
  22043: "genshin:epitome-invocation-version-7-3-phase-i:2026-12-16",
  22039: "genshin:the-world-she-loves-limited-time-archon-quest-rewards:2026-12-16",
  22042: "genshin:bequeathed-bounty-version-7-3-battle-pass:2026-12-16",
  21971: "genshin:where-kristall-roots-run-deep:2026-11-04",
  21892: "genshin:to-temper-thyself-and-journey-far:2026-11-02",
  22076: "genshin:winter-nears-its-end:2026-12-16",
} as const;
const study = "genshin:a-study-in-divergence:2026-12-18";
const afterUpdate = [ids[22037], ids[22038], ids[22043], ids[22039]];

test("7.3 titled update details anchor four relative notices without changing day precision", () => {
  const events = parseKqmGinNews(raw, ctx);
  expect(events.map(e => e.id).sort()).toEqual([study, ...afterUpdate].sort());
  for (const id of afterUpdate) {
    const e = events.find(x => x.id === id)!;
    expect(e).toMatchObject({ startsAt: "2026-12-16T00:00:00.000Z", startPrecision: "day", endPrecision: "day", regionScoped: false, regionEnds: null });
    expect(e.endsAt).toBe(id === ids[22039] ? "2027-01-26T00:00:00.000Z" : "2027-01-05T00:00:00.000Z");
  }
  expect(events.find(e => e.id === ids[22037])?.recognitionSubjects).toEqual(["Anastasya"]);
  expect(events.find(e => e.id === ids[22038])?.recognitionSubjects).toEqual(["Danica"]);
  expect(events.find(e => e.id === ids[22043])?.recognitionSubjects).toEqual(["Silverdawn", "Torrents of Spring"]);
  expect(events.find(e => e.id === study)).toMatchObject({ endsAt: "2026-12-28T00:00:00.000Z", startPrecision: "day", endPrecision: "day" });
  for (const heading of ['"The World She Loves" Version 7.3 Update Details', 'Version 7.3 Update Details']) {
    expect(parseKqmGinNews(raw.replace('Version 7.3 "The World She Loves" Update Details', heading), ctx)).toEqual(events);
  }
});

test("missing schedule, a maintenance preview, another version or broken quotation cannot anchor 7.3", () => {
  for (const invalid of [
    raw.replace(/^Update maintenance begins.*$/m, "Maintenance time not announced"),
    raw.replace('Version 7.3 "The World She Loves" Update Details', "Version 7.3 Update Maintenance Preview"),
    raw.replace('Version 7.3 "The World She Loves" Update Details', 'Version 7.2 "The World She Loves" Update Details'),
    raw.replace('Version 7.3 "The World She Loves" Update Details', 'Version 7.3 "The World She Loves Update Details'),
    raw.replace('Version 7.3 "The World She Loves" Update Details', 'Version 7.3 "The World She Loves" Update Details Preview'),
    raw.replace('Version 7.3 "The World She Loves" Update Details', 'Version 7.3 "The World She Loves" Update Details"'),
  ]) expect(parseKqmGinNews(invalid, ctx).map(e => e.id)).toEqual([study]);
  const conflicting = raw.split("\n-----\n")[0]!.replace("2026/12/16 06:00", "2026/12/17 06:00");
  expect(() => parseKqmGinNews(`${raw}\n${conflicting}`, ctx)).toThrow("conflicting Version 7.3 update days");
});

test("reviewed exact deadlines preserve parser identity and all regional windows; unsupported notices stay distinct", async () => {
  const automatic = parseKqmGinNews(raw, ctx);
  const { events: reviewed } = materializeReviewedBatch(await Bun.file("data/reviewed/genshin.json").json());
  const expectedEnds = {
    22037: ["2027-01-05T09:59:00.000Z", "2027-01-05T16:59:00.000Z", "2027-01-05T22:59:00.000Z"],
    22038: ["2027-01-05T09:59:00.000Z", "2027-01-05T16:59:00.000Z", "2027-01-05T22:59:00.000Z"],
    22043: ["2027-01-05T09:59:00.000Z", "2027-01-05T16:59:00.000Z", "2027-01-05T22:59:00.000Z"],
    22039: ["2027-01-26T06:59:00.000Z", "2027-01-26T13:59:00.000Z", "2027-01-26T19:59:00.000Z"],
    22042: ["2027-01-24T19:59:00.000Z", "2027-01-25T02:59:00.000Z", "2027-01-25T08:59:00.000Z"],
    21971: ["2027-01-26T06:59:00.000Z", "2027-01-26T13:59:00.000Z", "2027-01-26T19:59:00.000Z"],
    21892: ["2027-01-24T19:59:00.000Z", "2027-01-25T02:59:00.000Z", "2027-01-25T08:59:00.000Z"],
  } as const;
  for (const groups of [[reviewed, automatic], [automatic, reviewed]]) {
    const merged = mergeEvents(groups);
    expect(merged.conflicts).toEqual([]);
    expect(merged.events).toHaveLength(reviewed.length + 1);
    for (const [notice, id] of Object.entries(ids)) {
      const rows = merged.events.filter(e => e.id === id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ sourceId: "reviewed-genshin", sourceUrl: `https://github.com/KQM-git/GINews/blob/master/archive/${notice}.md`, provenanceStatus: "official", startPrecision: "day" });
      if (notice === "22076") {
        expect(rows[0]).toMatchObject({ endsAt: "2026-12-29T00:00:00.000Z", endPrecision: "day", regionScoped: false, regionEnds: null });
      } else {
        const [asia, europe, america] = expectedEnds[Number(notice) as keyof typeof expectedEnds];
        expect(rows[0]).toMatchObject({ endsAt: asia, endPrecision: "exact", regionScoped: true, regionEnds: { asia, europe, america } });
        expect(evaluateEventActive(rows[0]!, Date.parse(america) - 1).active).toBe(true);
        expect(evaluateEventActive(rows[0]!, america).active).toBe(false);
      }
    }
    const pass = merged.events.find(e => e.id === ids[22042])!;
    expect(pass.summary).toContain("02:59 server time");
    expect(pass.summary).toContain("03:59 server time");
    expect(merged.events.find(e => e.id === ids[22043])?.recognitionSubjects).toEqual(["Silverdawn", "Torrents of Spring"]);
  }
});
