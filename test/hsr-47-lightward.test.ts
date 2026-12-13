// AM-1a: Treasures Lightward in full Update Details notices.
// Contract: docs/tasks/AM-1A-HSR-LIGHTWARD-DESIGN.md (section numbers below refer to it).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { missingLightwardPhase } from "../src/ingest/lightward-monitor.ts";
import { mergeEvents } from "../src/ingest/merge.ts";
import { parseKqmHsrNews } from "../src/ingest/parsers/kqm-hsrnews.ts";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import type { GachaEvent } from "../src/shared/schema.ts";

const golden = await Bun.file("test/fixtures/hsr/am-1a-golden-main-fffebbd.json").json() as {
  ctx: { now: string; game: "hsr"; sourceId: string; sourceUrl: string };
  outputs: Record<string, GachaEvent[]>;
};
const ctx = golden.ctx;
const F1 = "fixtures/hsr/kqm-hsrnews-4.6-lightward-2026-10-27.md";
const F2 = "test/fixtures/editorial/c0/hsr-1437-complete.md";
const F3 = "test/fixtures/hsr/snapshots-418d518/hsr-kqm-hsrnews.md";
const F4 = "fixtures/hsr/kqm-hsrnews-2026-09-23.md";
const f1 = await Bun.file(F1).text();
const f2 = await Bun.file(F2).text();
const f3 = await Bun.file(F3).text();
const parse = (raw: string) => parseKqmHsrNews(raw, ctx);
const isPhase = (e: GachaEvent) => /^(?:Memory of Chaos|Apocalyptic Shadow|Pure Fiction):/.test(e.title) &&
  e.sourceUrl.endsWith("/1457.md");
const phasesOf = (raw: string) => parse(raw).filter(isPhase);

const AS = "- Apocalyptic Shadow: Navigator's Netherveil";
const PF = "- Pure Fiction: Fiction Made Truth";
const MOC = "- Memory of Chaos: Echo of Darkness";
const AS_P = "2026/11/16 04:00:00 (server) – 2026/12/28 03:59:00 (server)";
const PF_P = "2026/11/30 04:00:00 (server) – 2027/01/11 03:59:00 (server)";
const MOC_P = "2026/12/14 04:00:00 (server) – 2027/01/25 03:59:00 (server)";
const INTRO = "Treasures Lightward: Regular game modes";
const VORACITY = "- The power of the Voracity";
const DECOY = "- Memory of Chaos: Unannounced\n\n2027/01/25 04:00:00 (server) – 2027/03/08 03:59:00 (server)\n";

/** The 1457 article inside F3, and a helper that edits only inside it. */
const start1457 = f3.indexOf("archive/1457.md)");
const end1457 = f3.indexOf("\n# [", start1457);
function edit1457(change: (article: string) => string): string {
  const changed = change(f3.slice(start1457, end1457));
  expect(changed).not.toBe(f3.slice(start1457, end1457));
  return f3.slice(0, start1457) + changed + f3.slice(end1457);
}
/** Replace the first `from` after `anchor` inside 1457. */
const after = (anchor: string, from: string, to: string) => edit1457(article => {
  const at = article.indexOf(from, article.indexOf(anchor));
  expect(at).toBeGreaterThan(-1);
  return article.slice(0, at) + to + article.slice(at + from.length);
});
const othersRegion = (change: (others: string) => string) => edit1457(article => {
  const from = article.indexOf("8. Others");
  const to = article.indexOf("### Adjustments and Optimizations");
  return article.slice(0, from) + change(article.slice(from, to)) + article.slice(to);
});
/** `### Adjustments…` directly after the Gameplay block (■ Stages … ■ Others removed). */
const headingAfterGameplay = (extra = "") => edit1457(article => {
  const from = article.indexOf("■ Stages", article.indexOf("8. Others"));
  const to = article.indexOf("### Adjustments and Optimizations");
  return article.slice(0, from) + article.slice(to).replace("### Adjustments and Optimizations\n", `### Adjustments and Optimizations\n${extra}`);
});

const reference = [
  ["Apocalyptic Shadow: Navigator's Netherveil", "hsr:apocalyptic-shadow-navigators-netherveil:2026-11-16", "2026-11-16", "2026-12-27", "2026-12-28"],
  ["Pure Fiction: Fiction Made Truth", "hsr:pure-fiction-fiction-made-truth:2026-11-30", "2026-11-30", "2027-01-10", "2027-01-11"],
  ["Memory of Chaos: Echo of Darkness", "hsr:memory-of-chaos-echo-of-darkness:2026-12-14", "2026-12-14", "2027-01-24", "2027-01-25"],
] as const;

test("1. full 4.7 notice 1457 yields exactly the three reference Lightward phases", () => {
  const phases = phasesOf(f3).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  expect(phases).toHaveLength(3);
  for (const [i, [title, id, start, asiaDay, otherDay]] of reference.entries()) {
    expect(phases[i]).toMatchObject({
      id, title, type: "challenge", game: "hsr",
      startsAt: `${start}T00:00:00.000Z`, startPrecision: "day",
      endsAt: `${asiaDay}T19:59:00.000Z`, endPrecision: "exact", regionScoped: true,
      regionEnds: { asia: `${asiaDay}T19:59:00.000Z`, europe: `${otherDay}T02:59:00.000Z`, america: `${otherDay}T08:59:00.000Z` },
      sourceUrl: "https://github.com/KQM-git/HSRNews/blob/master/archive/1457.md",
      sourceId: "hsr-kqm-hsrnews", extractionMethod: "parser",
    });
  }
});

test("2. every other output is byte-identical to main, captured before the change", () => {
  for (const [input, expected] of Object.entries(golden.outputs)) {
    const actual = parse(readFileSync(input, "utf8"));
    if (input === F3) {
      expect(actual.filter(e => !isPhase(e))).toEqual(expected);
      expect(actual).toHaveLength(expected.length + 3);
    } else {
      expect(actual).toEqual(expected);
    }
  }
  // F4 stays a legacy excerpt: AS and PF only, no MoC.
  expect(golden.outputs[F4]!.filter(e => e.type === "challenge").map(e => e.title.split(":")[0]).sort())
    .toEqual(expect.arrayContaining(["Apocalyptic Shadow", "Pure Fiction"]));
  expect(golden.outputs[F4]!.some(e => e.title.startsWith("Memory of Chaos"))).toBe(false);
});

test("3. equivalent layouts give the same result", () => {
  const phases = phasesOf(f3);
  expect(phasesOf(f3.replace(INTRO, `"Treasures Lightward": Regular game modes`))).toEqual(phases);
  expect(parse(f3.replace("8. Others", "9. Others"))).toEqual(parse(f3));
  expect(phasesOf(f3.replace(`${AS}\n\n${AS_P}`, `${AS}\n${AS_P}`))).toEqual(phases);
  expect(parse(headingAfterGameplay())).toEqual(parse(f3));
  expect(parseKqmHsrNews(f1.replace('"Treasures Lightward":', "Treasures Lightward:"), ctx))
    .toEqual(parseKqmHsrNews(f1, ctx));
});

test("4. full-notice mutations refuse with a Lightward error, never fewer phases", () => {
  const refuse = (raw: string, message: string | RegExp = /^KQM HSRNews Lightward/) =>
    expect(() => parse(raw)).toThrow(message);
  refuse(f3.replace(INTRO, "Treasure Lightward: Regular game modes")); // a
  refuse(after("8. Others", "■ Gameplay", "■ Game Modes")); // b
  refuse(f3.replace("8. Others", "8. Changes")); // c
  refuse(f3.replace(`${AS}\n\n`, "")); // d
  refuse(f3.replace(AS, "- Forgotten Hall: Memory of Chaos: Navigator's Netherveil")); // e, first
  refuse(f3.replace(MOC, "- Forgotten Hall: Memory of Chaos: Echo of Darkness")); // e, last
  refuse(f3.replace(VORACITY, `${AS}\n\n2026/12/28 04:00:00 (server) – 2027/02/08 03:59:00 (server)\n\n${VORACITY}`), "Lightward phase repeated"); // f
  refuse(f3.replace(PF_P, AS_P), "Lightward period repeated"); // g
  refuse(f3.replace("2027/01/25 03:59:00", "2026/01/25 03:59:00"), "Lightward period ends before it starts"); // h
  for (const period of [ // i: the 4.6 mutations, on 1457
    AS_P.replace("04:00:00 (server)", "04:00:00"),
    "After the Version 4.6 update – 2026/12/28 03:59:00 (server)",
    AS_P.replace("2026/11/16", "2026/02/30"),
    `${AS_P}\n${AS_P.replace("2026/12/28", "2026/12/29")}`,
    "Duration: 6 weeks",
  ]) refuse(f3.replace(AS_P, period));
  refuse(f3.replace(VORACITY, `"Treasures Lightward": repeated\n\n${VORACITY}`), "intro repeated"); // j, same Gameplay
  refuse(after("8. Others", "■ Relics", `■ Gameplay\n\nTreasures Lightward: repeated\n\n■ Relics`), "intro repeated"); // j, second Gameplay
  refuse(othersRegion(others => others.replace(/^■ (.+)$/gm, "**■ $1**")), "block not recognized"); // k, bold
  refuse(after("8. Others", "■ Gameplay", "■Gameplay"), "block not recognized"); // k, no space
  refuse(f3.replace("### Adjustments and Optimizations", "9. Others\n\n### Adjustments and Optimizations"), "more than one Others"); // l
  refuse(f3.replace(VORACITY, `${AS}\n\n${AS_P}\n\n${VORACITY}`), "Lightward phase repeated"); // m, same dates
  refuse(f3.replace(VORACITY, `- Apocalyptic Shadow: Navigators Netherveil\n\n2026/12/28 04:00:00 (server) – 2027/02/08 03:59:00 (server)\n\n${VORACITY}`), "Lightward phase repeated"); // m, variant
  refuse(f3.replace(`${MOC}\n\n${MOC_P}`, "- Forgotten Hall: Memory of Chaos: Echo of Darkness\n\n2026/12/14 04:00:00 – 2027/01/25 03:59:00"), "unmatched schedule line"); // n
  refuse(f3.replace(INTRO, `"Treasures Lightward: Regular game modes`), "block not recognized"); // o
  refuse(f3.replace(INTRO, `Treasures Lightward": Regular game modes`), "block not recognized"); // o
  refuse(f3.replace("2027/01/25 03:59:00", "2028/01/25 03:59:00"), "misread year"); // p, 407 days
  refuse(f3.replace(MOC_P, "2027/12/14 04:00:00 (server) – 2028/01/25 03:59:00 (server)"), "misread year"); // p, both shifted
  // Orphan malformed ranges with no phase heading are still schedule lines (rule б).
  for (const orphan of [
    "After the Version 4.7 update ~ 2027/01/25 03:59:00 (server)",
    "2026/12/14 04:00:00 (server) – 01/25 03:59:00 (server)",
    "After the Version 4.7 update – TBD",
    "2026/12/14 04:00:00 (server) - 2027/01/25 03:59",
  ]) refuse(f3.replace(VORACITY, `${orphan}\n\n${VORACITY}`), "unmatched schedule line");
  // An open block needs at least one phase (§1.2): the intro alone must not pass as zero.
  refuse(edit1457(article => article.slice(0, article.indexOf(AS)) + article.slice(article.indexOf(VORACITY))), "block has no phases");
});

test("5. an after-update period and the same explicit update-day period are one period", () => {
  const changed = f2.replace("2026/10/05 04:00:00 (server) – 2026/11/16 03:59:00 (server)",
    "2026/09/28 04:00:00 (server) – 2026/11/02 03:59:00 (server)");
  expect(() => parseKqmHsrNews(changed, ctx)).toThrow("Lightward period repeated");
});

test("6. decoys outside the recognized block are ignored", () => {
  const expected = parse(f3);
  for (const changed of [
    after("8. Others", "■ Gameplay", `${DECOY}\n■ Gameplay`),
    f3.replace(INTRO, `${DECOY}\n${INTRO}`),
    after("8. Others", "■ Stages\n", `■ Stages\n\n${DECOY}`),
    after("### Bug Fixes", "■ Gameplay\n", `■ Gameplay\n\n"Treasures Lightward": copy\n\n${AS}\n\n2026/11/17 04:00:00 (server) – 2026/12/29 03:59:00 (server)\n`),
    f3.replace(PF, `The buff peaks before 2026/12/20 04:00:00 (server) in this phase.\n\n${PF}`),
  ]) expect(parse(changed)).toEqual(expected);
  // Ordinary prose that starts like a schedule but has only in-word hyphens (review F1).
  for (const prose of [
    "After the Version 4.7 update, allies deal 20% more follow-up ATK DMG.",
    "After the Version 4.7 update, Trailblazers can claim limited-time rewards.",
    "2026/11/16 marks the first-half buff activation.",
    "2026/11/16 buffs deal 20-30% more single-target DMG.",
  ]) expect(parse(f3.replace(VORACITY, `${prose}\n\n${VORACITY}`))).toEqual(expected);
  // An unspaced subsection marker still closes Gameplay (review F2).
  expect(parse(after("8. Others", "■ Stages", `■Stages\n\n${DECOY}`))).toEqual(expected);
  // A period right under a heading that closes the block is outside it; an
  // implementation that lets the last phase run on fails here.
  expect(parse(headingAfterGameplay(`\n${MOC_P}\n`))).toEqual(expected);
});

test("6a. a lowercase version heading keeps the after-update anchor and R2 anchor (review F4)", () => {
  const lower = f3.replace('[Version 4.7 "Now', '[version 4.7 "Now');
  expect(lower).not.toBe(f3);
  expect(phasesOf(lower)).toEqual(phasesOf(f3));
  const relative = phasesOf(lower.replace(AS_P, "After the Version 4.7 update – 2026/12/28 03:59:00 (server)"));
  expect(relative.find(e => e.title.startsWith("Apocalyptic"))).toMatchObject({
    startsAt: "2026-11-11T00:00:00.000Z", startPrecision: "day", endsAt: "2026-12-27T19:59:00.000Z",
  });
  expect(() => parse(lower.replace(MOC_P, "2027/12/14 04:00:00 (server) – 2028/01/25 03:59:00 (server)"))).toThrow("misread year");
});

test("7. positive controls: no cadence cap, and global ends stay independent", () => {
  const short = phasesOf(f3.replace(AS_P, "2026/11/16 04:00:00 (server) – 2026/11/21 03:59:00 (server)"));
  expect(short.find(e => e.title.startsWith("Apocalyptic"))?.endsAt).toBe("2026-11-20T19:59:00.000Z");
  const long = phasesOf(f3.replace(MOC_P, "2026/12/14 04:00:00 (server) – 2027/03/14 03:59:00 (server)"));
  expect(long.find(e => e.title.startsWith("Memory"))?.endsAt).toBe("2027-03-13T19:59:00.000Z");
  const global = phasesOf(f3.replace(PF_P, PF_P.replace("2027/01/11 03:59:00 (server)", "2027/01/11 03:59:00 (global)")));
  expect(global.find(e => e.title.startsWith("Pure"))).toMatchObject({
    endsAt: "2027-01-10T19:59:00.000Z", regionScoped: false, regionEnds: null,
  });
  expect(global.filter(e => !e.title.startsWith("Pure"))).toEqual(phasesOf(f3).filter(e => !e.title.startsWith("Pure")));
});

test("8. a phase missing from the notice entirely cannot be seen by the parser", () => {
  const removed = f3.replace(/- Pure Fiction: Fiction Made Truth\n\n.*\n\n.*\n\n/, "");
  expect(removed).not.toBe(f3);
  expect(phasesOf(removed).map(e => e.title).sort()).toEqual([
    "Apocalyptic Shadow: Navigator's Netherveil", "Memory of Chaos: Echo of Darkness",
  ]);
});

test("9. duplicate articles deduplicate; a contradictory duplicate stops extraction", () => {
  expect(parse(`${f3}\n${f3}`)).toEqual(parse(f3));
  expect(() => parse(`${f3}\n${f3.replace("2027/01/25 03:59:00", "2027/01/25 04:59:00")}`)).toThrow("conflicting duplicate");
});

const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/hsr.json").json()).events;
const AM0 = [...reference.map(r => r[1]), "hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02"];

test("M1. reviewed wins in both merge orders with byte-identical winners", () => {
  const baseline = mergeEvents([reviewed]);
  const parsed = parse(f3);
  for (const groups of [[reviewed, parsed], [parsed, reviewed]]) {
    const { events, conflicts } = mergeEvents(groups);
    expect(conflicts).toEqual([]);
    for (const winner of baseline.events) expect(events.find(e => e.id === winner.id)).toEqual(winner);
    expect(new Set(events.map(e => e.id)).size).toBe(events.length);
    for (const id of AM0) expect(events.filter(e => e.id === id)).toMatchObject([{ sourceId: "reviewed-hsr" }]);
  }
});

test("M2. without reviewed, the parser alone supplies the same windows field for field", () => {
  const fields = (e: GachaEvent) => [e.id, e.startsAt, e.startPrecision, e.endsAt, e.regionScoped, e.regionEnds];
  const byId = (events: GachaEvent[]) => events.filter(e => AM0.slice(0, 3).includes(e.id)).map(fields).sort();
  expect(byId(parse(f3))).toEqual(byId(reviewed));
});

test("M3. the review-only monitor sees the next phase from parser rows alone", () => {
  const phases = phasesOf(f3);
  expect(missingLightwardPhase("2026-12-20T23:59:59.999Z", phases)).toBeNull();
  expect(missingLightwardPhase("2026-12-21T00:00:00.000Z", phases)).toContain("Apocalyptic Shadow expected around 2026-12-28");
});
