import { z } from "zod";
import { eventId, GachaEvent, type EventType } from "../../shared/schema.ts";
import type { ParseContext } from "../adapters/types.ts";
import { decodeEntities } from "../html.ts";
import { clipSummary, sanitizeRecognitionSubjects } from "../sanitize.ts";
import type { SourceParser } from "./types.ts";

const Feed = z.object({ appnews: z.object({
  appid: z.literal(4508340),
  newsitems: z.array(z.object({
    gid: z.string(), title: z.string(), contents: z.string(), url: z.string().url(),
    appid: z.literal(4508340), feedname: z.string(), date: z.number().int(),
  })),
}) });
export type Post = z.infer<typeof Feed>["appnews"]["newsitems"][number];

export function discoverNteSteamPosts(raw: string): Post[] {
  return Feed.parse(JSON.parse(raw)).appnews.newsitems;
}

// Paragraph boundaries, not a global date scan. Unknown BBCode is left alone.
function lines(raw: string): string[] {
  return decodeEntities(raw)
    .replace(/\[\/?(?:p|h[1-6]|list|\*)\]/gi, "\n")
    .replace(/\[\/?(?:b|i|u)\]/gi, "")
    .replace(/[“”]/g, '"')
    .split(/\n/).map((s) => s.trim()).filter(Boolean);
}

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];
// Version 1.5 notes abbreviate the month ("Nov 11 – Dec 2"); earlier notes spell it out.
const MONTH_ABBREVIATIONS = ["Jan", "Feb", "Mar", "Apr", "Jun", "Jul", "Aug", "Sept", "Sep", "Oct", "Nov", "Dec"];
const DATE = new RegExp(`^(${[...MONTHS, ...MONTH_ABBREVIATIONS].join("|")})\\.?\\s+(\\d{1,2})\\b(?:(?:\\s*,\\s*|\\s+)(20\\d{2})\\b)?`, "i");
const AFTER_UPDATE = /after (?:the )?(?:Version \d+\.\d+ )?(?:update|maintenance)/i;
// Strict positive grammar for any suffix after "Month Day[, Year]". Anything
// else (malformed years like ", 2026x" or "(2026)", extra digits, etc.) fails closed.
const VALID_REST = /^(?:(?:\s*,\s*(?:at\s+)?|\s+at\s+|\s+)(?:\d{1,2}:\d{2}))?(?:\s*\((?:after (?:the )?(?:Version \d+\.\d+ )?(?:update|maintenance)|UTC\s*\+\s*8|server time)\))*\s*\.?$/i;
type Boundary = { at: string; precision: "exact" | "day"; month: number; year: number };

function monthIndex(token: string): number {
  return MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === token.slice(0, 3).toLowerCase());
}

function boundary(raw: string, year: number | undefined, utc8: boolean): Boundary | null {
  const trimmed = raw.trim();
  const match = DATE.exec(trimmed);
  if (!match) return null;
  const rest = trimmed.slice(match[0].length);
  if (!VALID_REST.test(rest)) throw new Error(`Invalid NTE date: ${raw}`);
  const y = match[3] ? Number(match[3]) : year;
  if (y === undefined) return null;
  const month = monthIndex(match[1]!);
  const day = Number(match[2]);
  const date = new Date(Date.UTC(y, month, day));
  if (date.getUTCMonth() !== month || date.getUTCDate() !== day) throw new Error(`Invalid NTE date: ${raw}`);
  const clock = /\b(\d{1,2}):(\d{2})\b/.exec(rest);
  const exact = utc8 && clock !== null && !AFTER_UPDATE.test(raw);
  if (clock && (Number(clock[1]) > 23 || Number(clock[2]) > 59)) throw new Error(`Invalid NTE time: ${raw}`);
  if (exact) date.setTime(date.getTime() + (Number(clock[1]) * 60 + Number(clock[2]) - 480) * 60_000);
  return { at: date.toISOString(), precision: exact ? "exact" : "day", month, year: y };
}

export function parseNtePeriod(raw: string, year?: number) {
  const utc8 = /UTC\s*\+\s*8\b/i.test(raw) && !/server time/i.test(raw);
  const parts = raw.split(/\s*[–—]\s*|\s+-\s+|(?<=\d)-(?!\d{4})|\s+to\s+/i);
  if (parts.length > 2) throw new Error(`Ambiguous NTE period: ${raw}`);
  const start = boundary(parts[0]!, year, utc8);
  if (!start) return null;
  if (!parts[1]) return { start, end: null };
  let endText = parts[1];
  // Maintenance prints the date once, then two clocks.
  if (/^\d{1,2}:\d{2}/.test(endText)) {
    const printedDate = DATE.exec(parts[0]!)![0];
    endText = `${printedDate}, ${endText}`;
  }
  const endMatch = DATE.exec(endText.trim());
  if (!endMatch) throw new Error(`Unreadable NTE end: ${raw}`);
  // Resolve bounded Nov/Dec -> Jan/Feb/Mar rollover before calendar validation
  // so valid leap-year Feb 29 ends validate against start.year + 1.
  const rolledYear = !endMatch[3] && start.month >= 10 && monthIndex(endMatch[1]!) <= 2;
  const end = boundary(endText, rolledYear ? start.year + 1 : start.year, utc8);
  if (!end) throw new Error(`Unreadable NTE end: ${raw}`);
  if (end.at <= start.at || (rolledYear && Date.parse(end.at) - Date.parse(start.at) > 120 * 86_400_000)) {
    throw new Error(`Reversed/ambiguous NTE period: ${raw}`);
  }
  return { start, end };
}

type Entity = { title: string; type: EventType };
function entity(heading: string, section: string): Entity | null {
  const quoted = /"([^"]+)"/.exec(heading)?.[1];
  if (/S-Class Character/i.test(heading)) {
    const board = /"([^"]+)"\s+Limited Board/i.exec(section)?.[1];
    return board ? { title: board, type: "banner" } : null;
  }
  if (/S-Class Arc/i.test(heading)) {
    const title = quoted ?? heading.split(":").slice(1).join(":").trim();
    return title ? { title, type: "banner" } : null;
  }
  if (/Limited Board|Limited Arc|Arc Research/i.test(heading)) {
    return { title: quoted ?? heading.replace(/\s+(?:Limited Board|Limited Arc|Arc Research).*$/i, "").trim(), type: "banner" };
  }
  if (/Limited-Time Event|Login Event|check-in|Mystery Box Event|Circle Bounty|Gameplay Guide/i.test(heading)) {
    if (!quoted) return null;
    return { title: quoted, type: /Login|check-in/i.test(heading) ? "login"
      : /^(?:Runaway Echoes|Hunter's Crucible(?:: .+)?|Surf Breaker)$/.test(quoted) ? "challenge" : "other" };
  }
  return null;
}

function nteContext(
  heading: string,
  title: string,
  type: EventType,
  body: readonly string[],
  maintenance: boolean,
): { recognitionSubjects?: string[]; summary: string | null } {
  if (maintenance) return { summary: "Scheduled maintenance; actual completion may vary." };
  if (type === "banner") {
    const isArc = /S-Class Arc|Limited Arc|Arc Research/i.test(heading);
    if (isArc) {
      const guide = body.find(l => /^Research Guide:\s*/i.test(l))?.replace(/^Research Guide:\s*/i, "")
        ?? body.find(l => /^Details:\s*/i.test(l))?.replace(/^Details:\s*/i, "");
      const recognitionSubjects = sanitizeRecognitionSubjects([title]);
      return {
        ...(recognitionSubjects ? { recognitionSubjects } : {}),
        summary: clipSummary(guide),
      };
    }
    const boardLine = body.find(l => /^Board Details:\s*/i.test(l));
    const charMatch = boardLine && /features\s+(?:the\s+)?(?:(?:limited|exclusive|returning)\s+)*S-Class\s+(?:character|resonator)\s+([^,!.]+?)(?:,|\.|!|\s+along\s+with|\s+and\b|$)/i.exec(boardLine);
    const headingMatch = /S-Class Character(?:\s+Rerun)?:\s*"?([^"\n]+?)"?$/i.exec(heading);
    const rawSubject = charMatch?.[1] ?? headingMatch?.[1];
    const recognitionSubjects = sanitizeRecognitionSubjects(rawSubject ? [rawSubject] : undefined);
    const summaryText = boardLine?.replace(/^Board Details:\s*/i, "")
      ?? body.find(l => /^Details:\s*/i.test(l))?.replace(/^Details:\s*/i, "");
    return {
      ...(recognitionSubjects ? { recognitionSubjects } : {}),
      summary: clipSummary(summaryText),
    };
  }
  const details = body.find(l => /^Details:\s*/i.test(l))?.replace(/^Details:\s*/i, "");
  if (details) return { summary: clipSummary(details) };
  const prose = body.find(l =>
    !/^(?:●\s*)?(?:Event\s+)?(?:Available|Duration|Period|Unlock\s+Requirement|Requirements?|Eligibility|※|\*For full details|\[img)/i.test(l) &&
    !DATE.test(l),
  );
  return { summary: clipSummary(prose) };
}

// A publisher reward-release template already present in the approved feed.
// Keep this lane limited to the confirmed gameplay rewards; admitting the whole
// release would also backfill historical banners, paid boxes and web events.
const REWARD_RELEASE_TITLE = /^Log in to NTE's new version for Solid Dice x20, a limited frame, and more!$/i;
const REWARD_RELEASE_ITEMS = new Set(["Circle Gifts", "Terminal Depths", "Pukaland Travelogue", "Coal Lump's Treasure", "Circle Bounty"]);

type Candidate = { event: GachaEvent; date: number; standalone: boolean; bountyVersion: string | null };
function candidates(post: Post, ctx: ParseContext): Candidate[] {
  if (post.feedname !== "steam_community_announcements") return [];
  if (/preview|special program|livestream|trailer|\bPV\b|giveaway|discord|artwork|points shop/i.test(post.title)) return [];
  const rewardRelease = REWARD_RELEASE_TITLE.test(post.title);
  if (!rewardRelease && !/maintenance notice|patch notes|update(?: details)?|limited board|limited arc|arc research|limited-time event|login|check-in|gameplay guide/i.test(post.title)) return [];
  const text = lines(post.contents);
  // A year must be literally present in this publication, never inferred from
  // the current clock or another post. Yearless standalone guides are skipped.
  const years = [...new Set(`${post.title}\n${text.join("\n")}`.match(/\b20\d{2}\b/g) ?? [])];
  const year = years.length === 1 ? Number(years[0]) : undefined;
  if (rewardRelease) {
    const version = /\ball-new Version (\d+\.\d+) "[^"]+" will go live!/.exec(text.find(line => /^NTE will undergo maintenance on /.test(line)) ?? "")?.[1];
    if (!version || year === undefined ||
      !text.some(line => /^\\?\[Update Details\]$/.test(line)) ||
      !text.includes(`● Version ${version} "Circle Bounty" Guide`)) {
      throw new Error("NTE reward release version/year context missing or ambiguous");
    }
  }
  const sections: Array<{ heading: string; body: string[] }> = [];
  let current = { heading: post.title, body: [] as string[] };
  sections.push(current);
  for (const line of text) {
    if (/^(?:●|\d+\.|\\\[)/.test(line) && !/^●\s*(?:Duration|Available|Availability|Maintenance Period)\b/i.test(line)) {
      current = { heading: line.replace(/^●\s*|^\d+\.\s*/, ""), body: [] };
      sections.push(current);
    } else current.body.push(line);
  }
  const result: Candidate[] = [];
  for (const section of sections) {
    const maintenance = /Maintenance(?: Window)?\s*&\s*Compensation/i.test(section.heading);
    const item = maintenance
      ? { title: post.title, type: "maintenance" as const }
      : entity(section.heading, section.body.join("\n"));
    if (!item || (rewardRelease && !REWARD_RELEASE_ITEMS.has(item.title))) continue;
    if (rewardRelease && section.body.filter(s => /^(?:●\s*)?(?:Event |Maintenance )?(?:Available|Availability|Duration|Period)\b/i.test(s)).length !== 1) {
      throw new Error(`NTE reward release period missing or duplicated: ${item.title}`);
    }
    const i = section.body.findIndex((s) => /^(?:●\s*)?(?:Event |Maintenance )?(?:Available|Availability|Duration|Period)\b/i.test(s));
    if (i < 0) continue;
    const line = section.body[i]!.replace(/^(?:●\s*)?(?:Event |Maintenance )?(?:Available|Availability|Duration|Period)\s*:?\s*/i, "");
    const period = parseNtePeriod(line || section.body[i + 1] || "", year);
    if (rewardRelease && (!period?.end || period.end.precision !== "exact")) {
      throw new Error(`NTE reward release period missing or invalid: ${item.title}`);
    }
    if (!period) continue;
    // Permanent unlocks never became entities above. A genuine limited item
    // with an announced start but missing end may retain an unknown end.
    const context = nteContext(section.heading, item.title, item.type, section.body, maintenance);
    const event = GachaEvent.parse({
      id: eventId("nte", item.title, period.start.at), game: "nte", ...item,
      ...(rewardRelease && item.title === "Terminal Depths" ? { type: "challenge" } : {}),
      ...context,
      startsAt: period.start.at, startPrecision: period.start.precision,
      endsAt: period.end?.at ?? null, endPrecision: period.end?.precision ?? "unknown",
      regionScoped: false, regionEnds: null,
      sourceUrl: post.url, sourceId: ctx.sourceId,
      status: "published", confidence: 1, extractionMethod: "parser", provenanceStatus: "official",
      version: 1, firstSeenAt: ctx.now, updatedAt: ctx.now,
    });
    result.push({ event, date: post.date, standalone: !rewardRelease && !/patch notes|maintenance|update/i.test(post.title),
      bountyVersion: item.title === "Circle Bounty"
        ? /^Version (\d+\.\d+) "Circle Bounty" (?:Guide|Overview)$/.exec(section.heading)?.[1] ?? null : null });
  }
  // Version 1.5 changed the wording and the parser silently returned nothing for
  // three weeks. Patch notes always carry dated limited content, so an empty
  // result is a format change to fix, not a quiet notice.
  if (/patch notes/i.test(post.title) && !result.some(c => c.event.type !== "maintenance")) {
    throw new Error(`NTE patch notes yielded no dated limited content; check the notice format: ${post.url}`);
  }
  if (rewardRelease && new Set(result.map(c => c.event.title)).size !== REWARD_RELEASE_ITEMS.size) {
    throw new Error("NTE reward release expected gameplay reward sections missing");
  }
  return result;
}

function sameCycle(a: GachaEvent, b: GachaEvent) {
  if (a.title !== b.title) return false;
  if (a.id === b.id) return true;
  // Day precision is the printed date; exact UTC+8 may fall on the previous UTC day.
  const day = (e: GachaEvent) => e.startPrecision === "exact"
    ? new Date(Date.parse(e.startsAt) + 480 * 60_000).toISOString().slice(0, 10)
    : e.startsAt.slice(0, 10);
  if (day(a) === day(b)) return true;
  // Overlapping windows of the same named item with shifted starts need review,
  // not two copies. Disjoint rotations (Fons Rush) stay separate.
  return a.endsAt !== null && b.endsAt !== null && a.startsAt < b.endsAt && b.startsAt < a.endsAt;
}

export function parseNteSteamNews(raw: string, ctx: ParseContext): GachaEvent[] {
  const posts = discoverNteSteamPosts(raw);
  const kept: Candidate[] = [];
  for (const next of posts.flatMap((p) => candidates(p, ctx))) {
    const i = kept.findIndex((c) => {
      // Explicitly labelled version seasons are distinct even when a day-only
      // after-update start overlaps the previous notice's disputed exact end.
      // Same IDs or same/unknown versions retain the normal conflict checks.
      if (c.event.id !== next.event.id && c.bountyVersion && next.bountyVersion &&
        c.bountyVersion !== next.bountyVersion) return false;
      return sameCycle(c.event, next.event);
    });
    if (i < 0) { kept.push(next); continue; }
    const old = kept[i]!;
    for (const [field, precision] of [["startsAt", "startPrecision"], ["endsAt", "endPrecision"]] as const) {
      if (old.event[precision] === "exact" && next.event[precision] === "exact" && old.event[field] !== next.event[field]) {
        throw new Error(`NTE official date conflict: ${next.event.title} ${field}: ${old.event.sourceUrl} vs ${next.event.sourceUrl}`);
      }
    }
    const score = (c: Candidate) => (c.event.startPrecision === "exact" ? 2 : 0)
      + (c.event.endPrecision === "exact" ? 1 : 0);
    if (score(next) > score(old) || (score(next) === score(old) &&
      (Number(next.standalone) > Number(old.standalone) || (next.standalone === old.standalone && next.date > old.date)))) kept[i] = next;
  }
  return kept.map((c) => c.event).sort((a, b) => a.id.localeCompare(b.id));
}

export const nteSteamNewsParser: SourceParser = {
  id: "nte-steamnews", label: "NTE official Steam announcements",
  canParse(raw) { try { return Feed.safeParse(JSON.parse(raw)).success; } catch { return false; } },
  parse: parseNteSteamNews,
};
