// AM-1a fixed-clock replays (contract docs/tasks/AM-1A-HSR-LIGHTWARD-DESIGN.md, E1–E3):
// adapter → merge → feed through the real build script on the pinned corpus.
import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeEvents } from "../src/ingest/merge.ts";
import { parseKqmHsrNews } from "../src/ingest/parsers/kqm-hsrnews.ts";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import type { GachaEvent } from "../src/shared/schema.ts";
import { clockFor, effectiveEnd } from "../src/shared/time.ts";
import { stageSnapshotFixtures } from "./helpers/snapshot-fixtures.ts";

const root = join(import.meta.dir, "..");
const now = "2026-12-13T12:00:00.000Z";
const ctx = { now, game: "hsr" as const, sourceId: "hsr-kqm-hsrnews",
  sourceUrl: "https://api.github.com/repos/KQM-git/HSRNews/contents/readme.md" };
const PHASES = {
  "hsr:apocalyptic-shadow-navigators-netherveil:2026-11-16": ["2026-12-27T19:59:00.000Z", "2026-12-28T02:59:00.000Z", "2026-12-28T08:59:00.000Z"],
  "hsr:pure-fiction-fiction-made-truth:2026-11-30": ["2027-01-10T19:59:00.000Z", "2027-01-11T02:59:00.000Z", "2027-01-11T08:59:00.000Z"],
  "hsr:memory-of-chaos-echo-of-darkness:2026-12-14": ["2027-01-24T19:59:00.000Z", "2027-01-25T02:59:00.000Z", "2027-01-25T08:59:00.000Z"],
} as const;
const SURVIVAL = "hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02";
const AM0 = [...Object.keys(PHASES), SURVIVAL];

const f3 = readFileSync(join(root, "test/fixtures/hsr/snapshots-418d518/hsr-kqm-hsrnews.md"), "utf8");
const f2 = readFileSync(join(root, "test/fixtures/editorial/c0/hsr-1437-complete.md"), "utf8");
// "Before": the pinned notice without its Lightward block, which main parses exactly as
// main parsed the full notice (pinned by the golden output below).
const withoutBlock = f3.slice(0, f3.indexOf("Treasures Lightward: Regular")) + f3.slice(f3.indexOf("- The power of the Voracity"));
const golden = JSON.parse(readFileSync(join(root, "test/fixtures/hsr/am-1a-golden-main-fffebbd.json"), "utf8")) as {
  outputs: Record<string, GachaEvent[]>;
};

interface Build { feed: any; review: string; queue: string }
function build(hsrBody: string, dropReviewed: readonly string[] = []): Build {
  const dir = mkdtempSync(join(tmpdir(), "am1a-feed-"));
  try {
    // Copies rather than symlinks, so the replay also runs where symlinks are not allowed.
    for (const path of ["fixtures", "data/reviewed", "data/presentation"]) cpSync(join(root, path), join(dir, path), { recursive: true });
    if (dropReviewed.length) {
      const file = join(dir, "data/reviewed/hsr.json");
      const batch = JSON.parse(readFileSync(file, "utf8"));
      batch.events = batch.events.filter((e: { id: string }) => !dropReviewed.includes(e.id));
      writeFileSync(file, JSON.stringify(batch, null, 2));
    }
    stageSnapshotFixtures(join(dir, "snapshots"));
    writeFileSync(join(dir, "snapshots/hsr-kqm-hsrnews.md"), hsrBody);
    const clock = join(dir, "clock.ts");
    writeFileSync(clock, `const Original=Date; globalThis.Date=class extends Original { constructor(v?:string|number) { super(v??${JSON.stringify(now)}); } static now() { return Original.parse(${JSON.stringify(now)}); } } as DateConstructor;`);
    const run = Bun.spawnSync([process.execPath, "--preload", clock, join(root, "scripts/build-feed.ts")], {
      cwd: dir, env: { ...process.env, SNAPSHOT_DIR: join(dir, "snapshots") },
    });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    const read = (path: string) => readFileSync(join(dir, path), "utf8");
    return { feed: JSON.parse(read("public/data/events.v1.json")), review: read("public/data/review.v1.json"),
      queue: read("public/data/timeline-label-queue.v1.json") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the 'before' input reproduces main's parse of the pinned notice", () => {
  expect(parseKqmHsrNews(withoutBlock, ctx)).toEqual(golden.outputs["test/fixtures/hsr/snapshots-418d518/hsr-kqm-hsrnews.md"]!);
});

test("E1. with reviewed data every public output stays byte-identical except +3 parsed HSR rows", () => {
  const before = build(withoutBlock);
  const after = build(f3);
  expect(after.feed.events).toEqual(before.feed.events);
  expect(after.feed.dateConflicts).toEqual(before.feed.dateConflicts);
  expect(after.review).toBe(before.review);
  expect(after.queue).toBe(before.queue);
  const health = (b: Build) => b.feed.sources.find((s: { sourceId: string }) => s.sourceId === "hsr-kqm-hsrnews");
  expect(health(after)).toEqual({ ...health(before), eventCount: health(before).eventCount + 3, parsedCount: health(before).parsedCount + 3 });
  expect(after.feed.sources.filter((s: { sourceId: string }) => s.sourceId !== "hsr-kqm-hsrnews"))
    .toEqual(before.feed.sources.filter((s: { sourceId: string }) => s.sourceId !== "hsr-kqm-hsrnews"));
}, 120_000);

test("E2. without the AM-0 rows the parser alone publishes all three 4.7 phases to the minute", () => {
  const before = build(withoutBlock, AM0);
  const after = build(f3, AM0);
  for (const id of Object.keys(PHASES)) expect(before.feed.events.some((e: GachaEvent) => e.id === id)).toBe(false);
  for (const [id, [asia, europe, america]] of Object.entries(PHASES)) {
    const event = after.feed.events.find((e: GachaEvent) => e.id === id) as GachaEvent;
    expect(event).toMatchObject({ sourceId: "hsr-kqm-hsrnews", regionScoped: true, regionEnds: { asia, europe, america } });
    for (const region of ["asia", "europe", "america"] as const) {
      const deadline = Date.parse(effectiveEnd(event, region)!);
      expect(deadline).toBe(Date.parse(event.regionEnds![region]!));
      expect(clockFor(event, region, deadline - 1).ended).toBe(false);
      expect(clockFor(event, region, deadline).ended).toBe(true);
      expect(clockFor(event, region, deadline + 1).ended).toBe(true);
    }
  }
}, 120_000);

test("E3. the Nov 11 rotation drops 1437 rows; AM-1a does not resurrect them, reviewed keeps Survival", () => {
  const before = parseKqmHsrNews(f2, ctx);
  const after = parseKqmHsrNews(f3, ctx);
  expect(before.some(e => e.id === SURVIVAL)).toBe(true);
  for (const old of before) expect(after.some(e => e.id === old.id)).toBe(false);
  const reviewed = materializeReviewedBatch(JSON.parse(readFileSync(join(root, "data/reviewed/hsr.json"), "utf8"))).events;
  const { events, conflicts } = mergeEvents([reviewed, after]);
  expect(conflicts).toEqual([]);
  expect(events.filter(e => e.id === SURVIVAL)).toMatchObject([{ sourceId: "reviewed-hsr" }]);
});
