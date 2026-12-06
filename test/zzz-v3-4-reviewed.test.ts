import { expect, test } from "bun:test";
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

test("Deadly Assault: three contiguous 14-day phases from the announced Phase I start", () => {
  const start = /Phase I of Version 3\.4's Deadly Assault will be updated on (\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}) \(UTC\+8\)/
    .exec(notice.updateNotes.lines.join("\n"))![1]!;
  const phaseIStart = serverTimeToUtc(start, 8);
  expect(phaseIStart).toBe("2026-12-01T20:00:00.000Z");
  expect(notice.updateNotes.lines.filter(l => /^Phase I+ \(Trial\)/.test(l))).toHaveLength(3);
  const phases = [["Deadly Assault (Dec 2)", "2026-12-02"], ["Deadly Assault (Dec 16)", "2026-12-16"], ["Deadly Assault (Dec 30)", "2026-12-30"]] as const;
  phases.forEach(([title, day], i) => {
    const end = new Date(Date.parse(phaseIStart) + (i + 1) * 14 * 86_400_000 - 60_000).toISOString();
    expect(byTitle(title, day)).toMatchObject({
      type: "challenge", titleRu: "Опасный штурм", startsAt: `${day}T00:00:00.000Z`, startPrecision: "day",
      endsAt: end, endPrecision: "exact", regionEnds: { asia: end, europe: end, america: end },
      provenanceStatus: "estimated", sourceUrl: notice.updateNotes.articleUrl,
    });
  });
  // Phase III ends before the Version 3.5 update (2027/01/13 06:00 UTC+8).
  expect(byTitle("Deadly Assault (Dec 30)", "2026-12-30").endsAt! < serverTimeToUtc("2027/01/13 06:00", 8)).toBe(true);
});

test("the frozen 14-day projection publishes no Deadly Assault row next to the reviewed phases", () => {
  // Only the Nov 20 cycle is still projected, and only because the reviewed row with the
  // same ID replaces it in the merge; no 14-day cycle (Dec 4, Dec 18, ...) is published.
  const projected = recurringEndgame("2026-12-02T16:00:00.000Z", undefined, reviewed);
  expect(projected.filter(e => e.title.startsWith("Deadly Assault")).map(e => e.id)).toEqual(["zzz:deadly-assault-nov-20:2026-11-20"]);
});

test("the freeze holds after the corrected Nov 20 cycle has ended everywhere", () => {
  // The projected Nov 20 cycle ran to Dec 4 08:59 UTC (America). Once it left the window
  // the freeze lifted and the Dec 4 / Dec 18 / ... grid came back beside the 3.4 phases.
  for (const now of ["2026-12-04T09:00:00.000Z", "2026-12-06T12:00:00.000Z", "2027-01-20T12:00:00.000Z"]) {
    const projected = recurringEndgame(now, undefined, reviewed);
    expect(projected.filter(e => e.title.startsWith("Deadly Assault")), now).toEqual([]);
    // The other ZZZ mode keeps projecting.
    expect(projected.some(e => e.title.startsWith("Shiyu Defense")), now).toBe(true);
  }
});
