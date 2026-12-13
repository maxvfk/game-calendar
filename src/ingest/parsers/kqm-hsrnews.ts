import { eventId, GachaEvent, slugify, type EventType } from "../../shared/schema.ts";
import type { ParseContext } from "../adapters/types.ts";
import { clipSummary } from "../sanitize.ts";
import type { SourceParser } from "./types.ts";

const ARTICLE = /^# \[([^\n]+)\]\(archive\/(\d+)\.md\)\s*$/gm;
const CLOCK = /(20\d{2})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})\s*\((server|global)\)/gi;
const AFTER_UPDATE = /After the Version (\d+\.\d+) update/i;
const LIGHTWARD_MODE = /^- (Memory of Chaos: [^\n]+|Apocalyptic Shadow: [^\n]+|Pure Fiction: [^\n]+)$/;
const LIGHTWARD_PERIOD = new RegExp(`^(?:${AFTER_UPDATE.source}|${CLOCK.source})\\s*[-–—]\\s*${CLOCK.source}$`, "i");
// Full Update Details structure (AM-1a contract, docs/tasks/AM-1A-HSR-LIGHTWARD-DESIGN.md).
const OTHERS = /^\d+\. Others$/;
const SECTION = /^\d+\. /;
const HEADING = /^#{2,6}\s+/;
const LIGHTWARD_INTRO = /^(?:"Treasures Lightward"|Treasures Lightward):/;
// Any intro attempt, balanced or not: an unbalanced one must refuse, never vanish.
const LIGHTWARD_INTRO_LIKE = /^"?Treasures Lightward"?:/;
const MODE_LIKE = /^- (?:Forgotten Hall:\s*)?(?:Memory of Chaos|Apocalyptic Shadow|Pure Fiction):/;
// A malformed range, not prose: a hyphen inside a word ("follow-up", "20-30%") is not
// a separator; a spaced one, a dash/tilde, or a hyphen before another date is.
const PERIOD_LIKE = /^(?:After the Version \d+\.\d+ update\s*[-–—~]|20\d{2}\/\d{2}\/\d{2}.*(?:\s[-–—~]\s|[–—~]|-\s*\d{2,4}\/\d{2}))/i;
// Any subsection marker closes Gameplay, spaced or not ("■Stages", like 1488's "■2026/11/12").
const SUBSECTION = /^(?:\*\*)?■/;
const FULL_NOTICE_HEADING = /^### (?:Version Update Details|Adjustments and Optimizations|Bug Fixes)\b/;
// The repository's misread-year ceiling (docs/INGESTION.md § Stage 4), not a game cadence.
const MISREAD_YEAR_MS = 365 * 86_400_000;
const PARK_REWARDS: Record<string, { field: string; type: EventType; summary: string }> = {
  "Astral Imagea Park: Astral Trendible": {
    field: "Availability", type: "other",
    summary: "Limited Astral Trendible draw availability for this Imagea pool; the Astral Imagea Park itself remains accessible.",
  },
  "Astral Imagea Park: Park Souvenir": {
    field: "Claim Period", type: "login",
    summary: "Log in to claim six Trendible Vouchers before this reward claim period closes; the Astral Imagea Park itself remains accessible.",
  },
};
const PARK_PERIOD = new RegExp(`^${AFTER_UPDATE.source}\\s*[-–—]\\s*${CLOCK.source}$`, "i");

interface Article { heading: string; id: string; body: string }
interface Clock { day: string; utc8: string; zone: "server" | "global" }

export function discoverKqmHsrArticles(raw: string): Article[] {
  const matches = [...raw.matchAll(ARTICLE)];
  return matches.map((match, i) => ({
    heading: match[1]!, id: match[2]!,
    body: raw.slice(match.index! + match[0].length, matches[i + 1]?.index ?? raw.length),
  }));
}

function clocks(raw: string): Clock[] {
  return [...raw.matchAll(CLOCK)].map(m => {
    const [year, month, date, hour, minute, second] = m.slice(1, 7).map(Number);
    const ms = Date.UTC(year!, month! - 1, date!, hour!, minute!, second!);
    const normalized = new Date(ms).toISOString();
    if (normalized.slice(0, 10) !== `${m[1]}-${m[2]}-${m[3]}` ||
      normalized.slice(11, 19) !== `${m[4]}:${m[5]}:${m[6]}`) {
      throw new Error(`KQM HSRNews invalid calendar clock: ${m[0]}`);
    }
    return {
      day: `${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`,
      utc8: new Date(ms - 8 * 3_600_000).toISOString(),
      zone: m[7]!.toLowerCase() as "server" | "global",
    };
  });
}

function updateDays(archive: Article[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const article of archive) {
    const version = /Version (\d+\.\d+) .*Update Details/i.exec(article.heading)?.[1];
    const line = /^Begins at\s+(.+)$/mi.exec(article.body)?.[1];
    const first = line && clocks(line)[0];
    if (!version || !first || first.zone !== "global") continue;
    const old = result.get(version);
    if (old && old !== first.day) throw new Error(`KQM HSRNews conflicting update day: ${version}`);
    result.set(version, first.day);
  }
  return result;
}

function period(line: string, updates: Map<string, string>) {
  const found = clocks(line);
  const relative = AFTER_UPDATE.exec(line)?.[1];
  const startClock = relative ? null : found[0];
  const start = relative ? updates.get(relative) : startClock?.zone === "global" ? startClock.utc8 : startClock?.day;
  const end = relative ? found[0] : found[1];
  if (!start || !end) return null;
  const regionEnds = end.zone === "server" ? {
    asia: end.utc8,
    europe: new Date(Date.parse(end.utc8) + 7 * 3_600_000).toISOString(),
    america: new Date(Date.parse(end.utc8) + 13 * 3_600_000).toISOString(),
  } : null;
  return {
    start, startPrecision: startClock?.zone === "global" ? "exact" : "day",
    end: end.utc8, regionEnds,
  } as const;
}

function item(article: Article, title: string, type: EventType, line: string, updates: Map<string, string>, ctx: ParseContext, summary: string | null = null): GachaEvent | null {
  const dates = period(line, updates);
  if (!dates) return null;
  return GachaEvent.parse({
    id: eventId("hsr", title, dates.start), game: "hsr", title, type, summary,
    startsAt: dates.start, startPrecision: dates.startPrecision,
    endsAt: dates.end, endPrecision: "exact", regionScoped: dates.regionEnds !== null,
    regionEnds: dates.regionEnds,
    sourceUrl: `https://github.com/KQM-git/HSRNews/blob/master/archive/${article.id}.md`,
    sourceId: ctx.sourceId, status: "published", confidence: 0.8,
    extractionMethod: "parser", version: 1, firstSeenAt: ctx.now, updatedAt: ctx.now,
  });
}

function proseSummary(rows: readonly string[], stopPattern: RegExp): string | null {
  const picked: string[] = [];
  for (const row of rows) {
    if (!row) continue;
    if (stopPattern.test(row)) break;
    if (/^(?:##|!\[|---)/.test(row)) continue;
    if (/^(?:Dear Trailblazers,?$|20\d{2}\/)/.test(row)) continue;
    picked.push(row.replace(/^-\s*/, ""));
    if (picked.length >= 2) break;
  }
  return clipSummary(picked.join(" "));
}

function standaloneSummary(rows: readonly string[]): string | null {
  const intro = proseSummary(
    rows,
    /^###\s*(?:Event Period|Participation Requirements?|Event Requirements?|Unlock Requirements?|Eligibility|Event Details)\b/i,
  );
  if (intro) return intro;
  const detailsIdx = rows.findIndex(row => /^###\s*Event Details\b/i.test(row));
  return detailsIdx >= 0 ? proseSummary(rows.slice(detailsIdx + 1), /^###\s/) : null;
}

/** Rows `[from, to)` of the article's single `N. Others` section, or null without one. */
function othersRange(rows: readonly string[]): [number, number] | null {
  const starts = rows.flatMap((row, i) => OTHERS.test(row) ? [i] : []);
  if (starts.length > 1) throw new Error("KQM HSRNews Lightward: more than one Others section");
  if (!starts.length) return null;
  let to = starts[0]! + 1;
  while (to < rows.length && !SECTION.test(rows[to]!) && !HEADING.test(rows[to]!)) to++;
  return [starts[0]! + 1, to];
}

/**
 * Older factual excerpts list AS/PF bare under Others. A full notice must never
 * fall back here, whatever its subheading style, or MoC and integrity checks vanish.
 */
function isLegacyExcerpt(rows: readonly string[], others: [number, number] | null): boolean {
  if (!others || rows.slice(...others).some(row => SUBSECTION.test(row))) return false;
  return !rows.some(row => LIGHTWARD_INTRO_LIKE.test(row) || FULL_NOTICE_HEADING.test(row) ||
    /^- (?:Forgotten Hall:\s*)?Memory of Chaos:/.test(row));
}

function schedulePeriod(line: string | undefined): boolean {
  return !!line && (LIGHTWARD_PERIOD.test(line) || PERIOD_LIKE.test(line));
}

/**
 * Treasures Lightward phases of a full Update Details notice. The block opens at the
 * intro inside `N. Others` → `■ Gameplay` and closes with Gameplay; every phase takes
 * its own first nonempty line as the period, and anything schedule-like left over
 * refuses the whole notice rather than shrinking the phase count.
 */
function lightwardPhases(article: Article, rows: readonly string[], others: [number, number] | null,
  updates: Map<string, string>, ctx: ParseContext): GachaEvent[] {
  let block: readonly string[] | null = null;
  if (others) {
    const [from, to] = others;
    if (rows.slice(from, to).filter(row => LIGHTWARD_INTRO_LIKE.test(row)).length > 1) {
      throw new Error(`KQM HSRNews Lightward intro repeated in Others: archive/${article.id}`);
    }
    let gameplay = false;
    for (let i = from; i < to && !block; i++) {
      if (SUBSECTION.test(rows[i]!)) gameplay = rows[i] === "■ Gameplay";
      else if (gameplay && LIGHTWARD_INTRO.test(rows[i]!)) {
        let end = i + 1;
        while (end < to && !SUBSECTION.test(rows[end]!)) end++;
        block = rows.slice(i + 1, end);
      }
    }
  }
  if (!block) {
    const scheduled = rows.some((row, i) => MODE_LIKE.test(row) && schedulePeriod(rows.slice(i + 1).find(Boolean)));
    if (scheduled || rows.some(row => LIGHTWARD_INTRO_LIKE.test(row))) {
      throw new Error(`KQM HSRNews Lightward block not recognized: archive/${article.id}`);
    }
    return [];
  }
  const version = /Version (\d+\.\d+)/i.exec(article.heading)?.[1];
  const anchor = version ? updates.get(version) : undefined;
  const consumed = new Set<number>();
  const titles = new Set<string>();
  const spans = new Set<string>();
  const phases: GachaEvent[] = [];
  for (let i = 0; i < block.length; i++) {
    const mode = LIGHTWARD_MODE.exec(block[i]!);
    if (!mode) continue;
    const title = mode[1]!;
    let j = i + 1;
    while (j < block.length && !block[j]) j++;
    const line = block[j] ?? "";
    consumed.add(i).add(j);
    const relative = AFTER_UPDATE.exec(line)?.[1];
    let dates: ReturnType<typeof period> = null;
    try {
      if (LIGHTWARD_PERIOD.test(line) && (!relative || relative === version)) dates = period(line, updates);
    } catch (error) {
      throw new Error(`KQM HSRNews Lightward period missing or invalid: ${title}: ${String(error)}`);
    }
    if (!dates) throw new Error(`KQM HSRNews Lightward period missing or invalid: ${title}`);
    // Before GachaEvent.parse, so a reversed year names Lightward instead of a ZodError.
    const start = Date.parse(dates.start);
    const end = Date.parse(dates.end);
    if (end <= start) throw new Error(`KQM HSRNews Lightward period ends before it starts: ${title}`);
    if (end - start >= MISREAD_YEAR_MS || (anchor && Math.abs(start - Date.parse(anchor)) >= MISREAD_YEAR_MS)) {
      throw new Error(`KQM HSRNews Lightward period is a year or more off (misread year?): ${title}`);
    }
    if (titles.has(slugify(title))) throw new Error(`KQM HSRNews Lightward phase repeated: ${title}`);
    if (spans.has(`${dates.start}/${dates.end}`)) throw new Error(`KQM HSRNews Lightward period repeated: ${title}`);
    titles.add(slugify(title));
    spans.add(`${dates.start}/${dates.end}`);
    phases.push(item(article, title, "challenge", line, updates, ctx)!);
  }
  block.forEach((row, i) => {
    if (row && !consumed.has(i) && (schedulePeriod(row) || (MODE_LIKE.test(row) && !LIGHTWARD_MODE.test(row)))) {
      throw new Error(`KQM HSRNews Lightward block has an unmatched schedule line: ${row}`);
    }
  });
  if (!phases.length) throw new Error(`KQM HSRNews Lightward block has no phases: archive/${article.id}`);
  return phases;
}

export function parseKqmHsrNews(raw: string, ctx: ParseContext): GachaEvent[] {
  const archive = discoverKqmHsrArticles(raw);
  if (!archive.length) throw new Error("KQM HSRNews archive headings missing");
  const updates = updateDays(archive);
  const seen = new Map<string, GachaEvent>();
  const add = (value: GachaEvent | null) => {
    if (!value) return;
    const old = seen.get(value.id);
    if (old && (old.startsAt !== value.startsAt || old.endsAt !== value.endsAt ||
      JSON.stringify(old.regionEnds) !== JSON.stringify(value.regionEnds))) {
      throw new Error(`KQM HSRNews conflicting duplicate: ${value.id}`);
    }
    seen.set(value.id, value);
  };
  for (const article of archive) {
    const rows = article.body.split("\n").map(s => s.trim());
    const standalone = /^(.+?) Event:/.exec(article.heading)?.[1];
    if (standalone) {
      const index = rows.indexOf("### Event Period");
      if (index >= 0) add(item(article, standalone, "other",
        rows.slice(index + 1).find(Boolean) ?? "", updates, ctx,
        standaloneSummary(rows)));
    }
    if (/Version \d+\.\d+ .*Update Details/i.test(article.heading)) {
      // The mode is decided by structure, not by whether an intro happened to match.
      const others = othersRange(rows);
      const legacy = isLegacyExcerpt(rows, others);
      if (!legacy) for (const phase of lightwardPhases(article, rows, others, updates, ctx)) add(phase);
      let inEvents = false;
      for (let i = 0; i < rows.length; i++) {
        if (/^6\. New Events$/.test(rows[i]!)) { inEvents = true; continue; }
        if (/^\d+\. /.test(rows[i]!)) inEvents = false;
        const event = inEvents ? /^\*\*■ ([^*]+)\*\*$/.exec(rows[i]!) : null;
        const mode = legacy && others && i >= others[0] && i < others[1]
          ? /^- (Apocalyptic Shadow: [^\n]+|Pure Fiction: [^\n]+)$/.exec(rows[i]!) : null;
        if (!event && !mode) continue;
        const reward = event ? PARK_REWARDS[event[1]!] : undefined;
        if (reward && event) {
          const following = rows.slice(i + 1);
          const boundary = following.findIndex(row => /^(?:\*\*■ |\d+\. |■ )/.test(row));
          const block = boundary < 0 ? following : following.slice(0, boundary);
          const fields = block.filter(row => /^- (?:Availability|Claim Period):/.test(row));
          const prefix = `- ${reward.field}: `;
          const line = (fields[0] ?? "").startsWith(prefix) ? fields[0]!.slice(prefix.length) : "";
          const version = /Version (\d+\.\d+)/.exec(article.heading)?.[1];
          const dates = PARK_PERIOD.test(line) ? clocks(line) : [];
          const value = fields.length === 1 && AFTER_UPDATE.exec(line)?.[1] === version &&
            dates.length === 1 && dates[0]!.zone === "global"
            ? item(article, event[1]!, reward.type, line, updates, ctx) : null;
          if (!value) throw new Error(`KQM HSRNews Park reward period missing or invalid: ${event[1]}`);
          add({ ...value, summary: reward.summary });
          continue;
        }
        const near: string[] = [];
        for (const next of rows.slice(i + 1, i + 12)) {
          if (/^(?:\*\*■ |\d+\. |[-] (?:Apocalyptic Shadow:|Pure Fiction:))/.test(next)) break;
          near.push(next);
        }
        const line = event ? near.find(s => /^- Event Period:/.test(s)) : near.find(s => /^20\d{2}\//.test(s));
        if (!line) continue; // Gift of Odyssey has no announced schedule.
        const name = event?.[1] ?? mode![1]!;
        let summary: string | null = null;
        if (event) {
          const desc: string[] = [];
          for (const row of near) {
            if (/^-\s*(?:Event Period|Availability|Claim Period|Participation Requirements|Unlock Requirements):/i.test(row)) break;
            if (row.startsWith("- ")) desc.push(row.slice(2));
          }
          summary = clipSummary(desc.join(" "));
        }
        add(item(article, name, mode || /^(?:Overdrive|Minuscule)/.test(name) ? "challenge" : "other", line, updates, ctx, summary));
      }
    }
    const bp = /^Version (\d+\.\d+) "Nameless Honor" Update/i.exec(article.heading);
    if (bp) {
      const index = rows.indexOf("### Start Date");
      if (index < 0) throw new Error("KQM HSRNews Nameless Honor main period missing");
      add(item(article, `Version ${bp[1]} Nameless Honor`, "other",
        rows.slice(index + 1).find(Boolean) ?? "", updates, ctx,
        proseSummary(rows, /^###\s*(?:Start Date|Unlock Requirements?|Participation Requirements?|Eligibility)\b/i)));
    }
  }
  if (!seen.size) throw new Error("KQM HSRNews no dated calendar notices");
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export const kqmHsrNewsParser: SourceParser = {
  id: "kqm-hsrnews", label: "KQM HSRNews factual notice dates",
  canParse(raw) { return discoverKqmHsrArticles(raw).length > 0; },
  parse: parseKqmHsrNews,
};
