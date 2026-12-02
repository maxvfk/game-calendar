import { describe, expect, test } from "bun:test";
import { nteBuildBtrParser } from "../src/ingest/parsers/ntebuild-btr.ts";
import { mergeEvents } from "../src/ingest/merge.ts";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";

const raw = await Bun.file("fixtures/nte/ntebuild-btr-2026-09-22.html").text();
const ctx = { game: "nte" as const, sourceId: "nte-ntebuild-btr", sourceUrl: "https://www.ntebuild.com/events", now: "2026-09-22T00:00:00.000Z" };
const parse = (html = raw) => nteBuildBtrParser.parse(html, ctx);
const noBtr = await Bun.file("test/fixtures/nte/ntebuild-btr-2026-12-02.html").text();
const previous = await Bun.file("test/fixtures/nte/snapshots-418d518/nte-ntebuild-btr.html").text();

describe("NTEBuild Beyond the Rails parser", () => {
  test("official exact Whisper Circle replaces the same secondary cycle without duplicates", async () => {
    const official = materializeReviewedBatch(await Bun.file("data/reviewed/nte.json").json()).events.filter((e) => e.title === "Beyond the Rails: Whisper Circle");
    const merged = mergeEvents([official, parse()]);
    expect(merged.events).toHaveLength(3);
    expect(merged.events.find((e) => e.title.includes("Whisper Circle"))).toEqual(official[0]!);
    expect(merged.events.filter((e) => e.provenanceStatus === "estimated")).toHaveLength(2);
    expect(merged.conflicts).toEqual([]);
  });
  test("reads sourced cycles with the documented 05:00 UTC+8 boundaries", () => {
    expect(nteBuildBtrParser.canParse(raw)).toBe(true);
    expect(parse()).toMatchObject([
      { id: "nte:beyond-the-rails-rotation-sep-10:2026-09-10", title: "Beyond the Rails — Rotation (Sep 10)", startsAt: "2026-09-09T21:00:00.000Z", endsAt: "2026-09-23T20:59:00.000Z", startPrecision: "exact", endPrecision: "exact" },
      { id: "nte:beyond-the-rails-rotation-sep-24:2026-09-24", title: "Beyond the Rails — Rotation (Sep 24)", startsAt: "2026-09-23T21:00:00.000Z", endsAt: "2026-10-07T20:59:00.000Z", startPrecision: "exact", endPrecision: "exact" },
      { id: "nte:beyond-the-rails-sunset-circle:2026-10-08", title: "Beyond the Rails: Sunset Circle", startsAt: "2026-10-07T21:00:00.000Z", endsAt: "2026-10-21T20:59:00.000Z", startPrecision: "exact", endPrecision: "exact" },
    ]);
    expect(parse().every((event) => event.type === "challenge" && event.confidence === 0.7 && event.provenanceStatus === "estimated")).toBe(true);
    expect(parse().every((event) => event.sourceUrl === ctx.sourceUrl && event.regionScoped === false)).toBe(true);
    expect(parse().some((event) => event.startsAt <= "2026-09-23T23:30:00.000Z" && event.endsAt! > "2026-09-23T23:30:00.000Z")).toBe(true);
  });

  test("does not parse other NTE events", () => {
    expect(parse().every((event) => event.title.startsWith("Beyond the Rails"))).toBe(true);
    expect(parse()).toHaveLength(3);
  });

  test("rejects malformed structure and BtR dates", () => {
    expect(nteBuildBtrParser.canParse("<html></html>")).toBe(false);
    expect(() => parse(raw.replace("2026-09-10", "2026-02-30"))).toThrow();
    expect(() => parse(raw.replace('"@type":"ItemList"', '"@type":"Thing"'))).toThrow();
    expect(() => parse(raw.replace('"startDate":"2026-09-10"', '"startDate":"2026-09-10T04:00:00Z"'))).toThrow();
    expect(() => parse(raw.replace('"endDate":"2026-10-08"', '"endDate":"2026-10-09"'))).toThrow("conflicts with recurrence");
  });

  test("keeps an actually missing end unknown", () => {
    const missing = raw.replace(',"endDate":"2026-09-24"', "");
    const event = parse(missing).find((candidate) => candidate.title === "Beyond the Rails — Rotation (Sep 10)")!;
    expect(event).toMatchObject({ endsAt: null, endPrecision: "unknown" });
  });

  test("deduplicates identical IDs and rejects conflicting duplicate dates", () => {
    const graph = [...raw.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)][1]![1]!;
    const parsed = JSON.parse(graph);
    const list = parsed["@graph"].find((node: { [key: string]: unknown }) => node["@type"] === "ItemList");
    const first = list.itemListElement.find((entry: { item: { name: string } }) => entry.item.name === "Beyond the Rails — Rotation (Sep 10)");
    list.itemListElement.push(JSON.parse(JSON.stringify(first)));
    const duplicate = raw.replace(graph, JSON.stringify(parsed));
    expect(parse(duplicate)).toHaveLength(3);
    first.item.endDate = "2026-09-25";
    expect(() => parse(raw.replace(graph, JSON.stringify(parsed)))).toThrow("conflicts with recurrence");
  });
});

describe("NTEBuild list without a Beyond the Rails cycle (2026-12-02)", () => {
  // The page kept its layout; its Live & Upcoming list simply stopped carrying BtR.

  test("reads as the page listing none, not as a redesign", () => {
    expect(noBtr).toContain('"name":"Offline Equations: Exe Banner"');
    expect(noBtr).not.toContain("Beyond the Rails");
    expect(nteBuildBtrParser.canParse(noBtr)).toBe(true);
    expect(parse(noBtr)).toEqual([]);
    expect(nteBuildBtrParser.statesNoEvents!(noBtr)).toBe(true);
  });

  test("a page that still lists a cycle does not state emptiness", () => {
    expect(parse(previous).map((event) => event.id)).toEqual(["nte:beyond-the-rails-glinting-circle:2026-11-05"]);
    expect(nteBuildBtrParser.statesNoEvents!(previous)).toBe(false);
    expect(nteBuildBtrParser.statesNoEvents!(raw)).toBe(false);
  });

  test("a list with no dated events, or no list at all, is still a template mismatch", () => {
    const graph = [...noBtr.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)][1]![1]!;
    const parsed = JSON.parse(graph);
    parsed["@graph"].find((node: { [key: string]: unknown }) => node["@type"] === "ItemList").itemListElement = [];
    const emptied = noBtr.replace(graph, JSON.stringify(parsed));
    expect(nteBuildBtrParser.canParse(emptied)).toBe(false);
    expect(nteBuildBtrParser.statesNoEvents!(emptied)).toBe(false);
    const noList = noBtr.replace('"@type":"ItemList"', '"@type":"Thing"');
    expect(nteBuildBtrParser.canParse(noList)).toBe(false);
    expect(nteBuildBtrParser.statesNoEvents!(noList)).toBe(false);
  });

  test("only the named live list of well-formed dated events states emptiness", () => {
    // A redesign that leaves some other list of events behind is not the page answering.
    const renamed = noBtr.replace('"name":"NTE Live & Upcoming Events"', '"name":"Featured Banners"');
    expect(renamed).not.toBe(noBtr);
    expect(nteBuildBtrParser.canParse(renamed)).toBe(true);
    expect(nteBuildBtrParser.statesNoEvents!(renamed)).toBe(false);
    const undated = noBtr.replace('"startDate":"2026-12-02"', '"startDate":""');
    expect(undated).not.toBe(noBtr);
    expect(nteBuildBtrParser.statesNoEvents!(undated)).toBe(false);
  });

  test("a listed cycle from Nov 19 on keeps the projection's ID under its route name", () => {
    const graph = [...noBtr.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)][1]![1]!;
    const parsed = JSON.parse(graph);
    parsed["@graph"].find((node: { [key: string]: unknown }) => node["@type"] === "ItemList").itemListElement.push({
      "@type": "ListItem", position: 9,
      item: { "@type": "Event", name: "Beyond the Rails: Example Circle", startDate: "2026-12-03", endDate: "2026-12-17" },
    });
    const [row] = parse(noBtr.replace(graph, JSON.stringify(parsed)));
    expect(row).toMatchObject({
      id: "nte:beyond-the-rails-dec-3:2026-12-03", title: "Beyond the Rails: Example Circle",
      startsAt: "2026-12-02T21:00:00.000Z", endsAt: "2026-12-16T20:59:00.000Z",
    });
    // Cycles listed before the projection keep their published IDs.
    expect(parse(previous)[0]!.id).toBe("nte:beyond-the-rails-glinting-circle:2026-11-05");
  });
});
