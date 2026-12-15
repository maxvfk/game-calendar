import { expect, test } from "bun:test";
import { mergeEvents } from "../src/ingest/merge.ts";
import { materializeReviewedBatch } from "../src/ingest/reviewed.ts";
import { recurringEndgame } from "../src/ingest/recurring-endgame.ts";
import { loadRussianGlossary } from "../src/presentation/timeline-label-glossary.ts";
import { eventId } from "../src/shared/schema.ts";

/**
 * Version 3.4 channels, audition and Deadly Assault phases (reviewed, 2026-12-02).
 *
 * Zenless.gg had not published the 3.4 channels on update day, so its feed held
 * only expired phases and no current ZZZ banner was shown. These rows come from
 * the publisher's own notices on zenless.hoyoverse.com. The pinned fixture is a
 * factual extract of them; the test derives every regional end from the stated
 * server-time period instead of trusting the rows.
 */

const notice = await Bun.file("test/fixtures/zzz/official-v3-4-2026-12-02.json").json() as {
  channels: { articleUrl: string; lines: string[]; ru: { lines: string[] } };
  updateNotes: { articleUrl: string; lines: string[]; ru: { lines: string[] } };
};
const reviewed = materializeReviewedBatch(await Bun.file("data/reviewed/zzz.json").json()).events;
const byTitle = (title: string, day = "2026-12-02") => reviewed.find(e => e.id === eventId("zzz", title, `${day}T00:00:00.000Z`))!;

// Fixed ZZZ server clocks: Asia UTC+8, Europe UTC+1, America UTC−5.
const SERVER_OFFSET_H = { asia: 8, europe: 1, america: -5 } as const;
const serverTimeToUtc = (stamp: string, offsetH: number) => {
  const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})$/.exec(stamp)!;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]! - offsetH, +m[5]!)).toISOString();
};

test("channels and the audition end at the notice's server-time end in every region", () => {
  const ends = notice.channels.lines.flatMap(l => /– (\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}) \(server time\)/.exec(l)?.[1] ?? []);
  expect(ends).toEqual(["2027/01/12 14:59", "2027/01/12 14:59"]);
  const regionEnds = Object.fromEntries(Object.entries(SERVER_OFFSET_H).map(([r, h]) => [r, serverTimeToUtc(ends[0]!, h)]));
  const rows = [
    ["Burning Night Into Day", "banner", ["Sunbringer"]],
    ["Dragonfire Mirage", "banner", ["Dragonfire Mirage"]],
    ["Radiant Timbre", "banner", ["Robin"]],
    ["Iridescent Starsong", "banner", ["Iridescent Starsong"]],
    ["The Final Callback - Audition Stage", "challenge", ["Sunbringer", "Robin"]],
  ] as const;
  for (const [title, type, subjects] of rows) {
    expect(notice.channels.lines.some(l => l.startsWith(`"${title}"`) || l.startsWith(title))).toBe(true);
    expect(byTitle(title)).toMatchObject({
      type, recognitionSubjects: [...subjects], startsAt: "2026-12-02T00:00:00.000Z", startPrecision: "day",
      endsAt: regionEnds.asia, endPrecision: "exact", regionScoped: true, regionEnds,
      provenanceStatus: "official", confidence: 1, sourceUrl: notice.channels.articleUrl,
    });
  }
  // Kafka's channel is not in this notice; nothing is invented for it.
  expect(reviewed.some(e => e.startsAt >= "2026-12-02" && /Final Act's Nocturne|Requiem Araneae|Kafka/.test(`${e.title} ${e.summary}`))).toBe(false);
});

test("Russian names come from the paired Russian notice and are glossary anchors", async () => {
  const glossary = await loadRussianGlossary("zzz");
  const ruText = [...notice.channels.ru.lines, ...notice.updateNotes.ru.lines].join("\n");
  for (const title of ["Burning Night Into Day", "Dragonfire Mirage", "Radiant Timbre", "Iridescent Starsong"]) {
    expect(ruText).toContain(`«${byTitle(title).titleRu}»`);
  }
  for (const en of ["Sunbringer", "Robin", "Kafka", "Dragonfire Mirage", "Iridescent Starsong", "Requiem Araneae", "Sleepwalkerboo"]) {
    const entry = glossary?.find(g => g.en === en);
    expect(entry, en).toBeDefined();
    expect(ruText).toContain(entry!.ru);
  }
});

test("Deadly Assault: Phase I timer-verified through Dec 18 03:59 server time; Phases II-III return to Friday grid", () => {
  const start = /Phase I of Version 3\.4's Deadly Assault will be updated on (\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}) \(UTC\+8\)/
    .exec(notice.updateNotes.lines.join("\n"))![1]!;
  expect(serverTimeToUtc(start, 8)).toBe("2026-12-01T20:00:00.000Z");
  expect(notice.updateNotes.lines.filter(l => /^Phase I+ \(Trial\)/.test(l))).toHaveLength(3);

  const regionalEnds = (stamp: string) =>
    Object.fromEntries(Object.entries(SERVER_OFFSET_H).map(([r, h]) => [r, serverTimeToUtc(stamp, h)]));

  const phase1Ends = regionalEnds("2026/12/18 03:59");
  expect(byTitle("Deadly Assault (Dec 2)", "2026-12-02")).toMatchObject({
    id: "zzz:deadly-assault-dec-2:2026-12-02",
    type: "challenge", titleRu: "Опасный штурм",
    startsAt: "2026-12-02T00:00:00.000Z", startPrecision: "day",
    endsAt: phase1Ends.asia, endPrecision: "exact",
    regionScoped: true, regionEnds: phase1Ends,
    provenanceStatus: "estimated", sourceUrl: notice.updateNotes.articleUrl,
    firstSeenAt: "2026-12-02T15:30:00.000Z",
  });
  // Observed Europe timer at 2026-12-15T21:45:00Z showed 2d 5h left (2d 5h 14m to 2026-12-18T02:59:00Z).
  const remainingMs = Date.parse(phase1Ends.europe!) - Date.parse("2026-12-15T21:45:00.000Z");
  expect(Math.floor(remainingMs / 3_600_000)).toBe(2 * 24 + 5);

  const phase2Ends = regionalEnds("2027/01/01 03:59");
  expect(byTitle("Deadly Assault (Dec 18)", "2026-12-18")).toMatchObject({
    id: "zzz:deadly-assault-dec-18:2026-12-18",
    type: "challenge", titleRu: "Опасный штурм",
    startsAt: "2026-12-18T00:00:00.000Z", startPrecision: "day",
    endsAt: phase2Ends.asia, endPrecision: "exact",
    regionScoped: true, regionEnds: phase2Ends,
    provenanceStatus: "estimated", sourceUrl: notice.updateNotes.articleUrl,
  });

  // Phase III end is left unknown until verified in-game (may close before 3.5 maintenance Jan 13 or on Friday Jan 15).
  expect(byTitle("Deadly Assault (Jan 1)", "2027-01-01")).toMatchObject({
    id: "zzz:deadly-assault-jan-1:2027-01-01",
    type: "challenge", titleRu: "Опасный штурм",
    startsAt: "2027-01-01T00:00:00.000Z", startPrecision: "day",
    endsAt: null, endPrecision: "unknown",
    regionScoped: false, regionEnds: null,
    provenanceStatus: "estimated", sourceUrl: notice.updateNotes.articleUrl,
  });

  // Old speculative Dec 16 / Dec 30 rows are absent.
  expect(reviewed.some(e => e.id === "zzz:deadly-assault-dec-16:2026-12-16" || e.id === "zzz:deadly-assault-dec-30:2026-12-30")).toBe(false);
});

test("the frozen 14-day projection publishes no unreviewed Deadly Assault row next to the reviewed phases", () => {
  // Under the freeze, recurringEndgame emits only grid IDs already carried by reviewed
  // rows (so merge lets reviewed win); unreviewed cycles (Dec 4, Jan 15, ...) stay suppressed.
  const reviewedIds = new Set(reviewed.map(e => e.id));
  const projected = recurringEndgame("2026-12-02T16:00:00.000Z", undefined, reviewed);
  const da = projected.filter(e => e.title.startsWith("Deadly Assault"));
  expect(da.map(e => e.id)).toEqual([
    "zzz:deadly-assault-nov-20:2026-11-20",
    "zzz:deadly-assault-dec-18:2026-12-18",
    "zzz:deadly-assault-jan-1:2027-01-01",
  ]);
  expect(da.every(e => reviewedIds.has(e.id))).toBe(true);
  const merged = mergeEvents([reviewed, da]);
  expect(merged.conflicts.map(c => c.kept.id)).toEqual(["zzz:deadly-assault-nov-20:2026-11-20"]);
  expect(merged.events.find(e => e.id === "zzz:deadly-assault-dec-18:2026-12-18")?.regionEnds?.europe).toBe("2027-01-01T02:59:00.000Z");
  expect(merged.events.find(e => e.id === "zzz:deadly-assault-jan-1:2027-01-01")?.endsAt).toBeNull();
});

test("the freeze holds after the corrected Nov 20 cycle has ended everywhere", () => {
  // Even after Nov 20 leaves the window, no unreviewed Friday cycle (Dec 4, Jan 15, Jan 29, ...)
  // returns; only IDs already in reviewed pass through for merge replacement, and post-3.4 is empty.
  const reviewedIds = new Set(reviewed.map(e => e.id));
  for (const now of ["2026-12-04T09:00:00.000Z", "2026-12-06T12:00:00.000Z", "2027-01-20T12:00:00.000Z"]) {
    const projected = recurringEndgame(now, undefined, reviewed);
    const da = projected.filter(e => e.title.startsWith("Deadly Assault"));
    expect(da.filter(e => !reviewedIds.has(e.id)), now).toEqual([]);
    if (now === "2027-01-20T12:00:00.000Z") expect(da, now).toEqual([]);
    // The other ZZZ mode keeps projecting.
    expect(projected.some(e => e.title.startsWith("Shiyu Defense")), now).toBe(true);
  }
});
