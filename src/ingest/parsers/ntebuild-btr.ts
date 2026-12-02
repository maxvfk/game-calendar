import { eventId, GachaEvent } from "../../shared/schema.ts";
import type { ParseContext } from "../adapters/types.ts";
import type { SourceParser } from "./types.ts";
import {
  NTE_BTR_ANCHOR as BTR_ANCHOR, NTE_BTR_CYCLE_MS as BTR_CYCLE_MS, NTE_BTR_EFFECTIVE_FROM, nteBtrCycleId,
} from "../recurring-endgame.ts";

type JsonObject = Record<string, unknown>;
type BtREvent = { name: string; startDate: string; endDate?: string; description?: string };

const SCRIPT = /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TITLE_PREFIX = "Beyond the Rails";

function object(value: unknown, label: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`NTEBuild BTR malformed ${label}`);
  }
  return value as JsonObject;
}

function graphLists(html: string): JsonObject[] {
  const scripts = [...html.matchAll(SCRIPT)];
  if (scripts.length === 0) throw new Error("NTEBuild BTR JSON-LD missing");
  const lists: JsonObject[] = [];
  for (const match of scripts) {
    let parsed: unknown;
    try { parsed = JSON.parse(match[1]!); } catch { throw new Error("NTEBuild BTR malformed JSON-LD"); }
    const root = object(parsed, "JSON-LD");
    if (root["@graph"] === undefined) continue;
    if (!Array.isArray(root["@graph"])) throw new Error("NTEBuild BTR malformed @graph");
    for (const nodeValue of root["@graph"]) {
      const node = object(nodeValue, "graph node");
      if (node["@type"] === "ItemList") lists.push(node);
    }
  }
  if (lists.length === 0) throw new Error("NTEBuild BTR ItemList missing");
  return lists;
}

const LIVE_LIST_NAME = "NTE Live & Upcoming Events";

/**
 * Reads the "Live & Upcoming Events" list. `listed` counts every Event in it with
 * a valid calendar date, BtR or not, and `undated` every Event without one. A
 * page states that it lists no BtR cycle only when the list is the named one and
 * every entry in it is a well-formed dated event; a list with no dated events at
 * all is a page we no longer understand.
 */
function read(html: string): { listed: number; undated: number; named: boolean; btr: BtREvent[] } {
  const lists = graphLists(html);
  const result: BtREvent[] = [];
  let listed = 0;
  let undated = 0;
  let named = false;
  for (const list of lists) {
    if (list.name === LIVE_LIST_NAME) named = true;
    if (!Array.isArray(list.itemListElement)) throw new Error("NTEBuild BTR malformed ItemList");
    for (const listItemValue of list.itemListElement) {
      const listItem = object(listItemValue, "ItemList item");
      const item = object(listItem.item, "ItemList event");
      if (item["@type"] !== "Event") continue;
      if (typeof item.name !== "string") throw new Error("NTEBuild BTR event name missing");
      if (typeof item.startDate === "string" && isDay(item.startDate)) listed += 1;
      else undated += 1;
      if (!item.name.startsWith(TITLE_PREFIX)) continue;
      if (typeof item.startDate !== "string") throw new Error(`NTEBuild BTR startDate missing: ${item.name}`);
      if (item.endDate !== undefined && typeof item.endDate !== "string") {
        throw new Error(`NTEBuild BTR endDate malformed: ${item.name}`);
      }
      if (item.description !== undefined && typeof item.description !== "string") {
        throw new Error(`NTEBuild BTR description malformed: ${item.name}`);
      }
      const event: BtREvent = { name: item.name, startDate: item.startDate };
      if (item.endDate !== undefined) event.endDate = item.endDate;
      if (item.description !== undefined) event.description = item.description;
      result.push(event);
    }
  }
  if (listed === 0) throw new Error("NTEBuild BTR event list empty");
  return { listed, undated, named, btr: result };
}

function items(html: string): BtREvent[] {
  return read(html).btr;
}

function isDay(raw: string): boolean {
  try { day(raw, "date", ""); return true; } catch { return false; }
}

function day(raw: string, field: string, title: string): string {
  const match = DAY.exec(raw);
  if (!match) throw new Error(`NTEBuild BTR invalid ${field}: ${title}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, date));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) {
    throw new Error(`NTEBuild BTR invalid ${field}: ${title}`);
  }
  return `${raw}T00:00:00.000Z`;
}

function parseBtr(html: string, ctx: ParseContext): GachaEvent[] {
  const seen = new Map<string, GachaEvent>();
  for (const source of items(html)) {
    const startDay = day(source.startDate, "startDate", source.name);
    const cycle = (Date.parse(startDay) - Date.parse("2026-07-16T00:00:00.000Z")) / BTR_CYCLE_MS;
    if (!Number.isInteger(cycle) || cycle < 0) {
      throw new Error(`NTEBuild BTR disagrees with documented 14-day anchor: ${source.name}`);
    }
    const startsAt = new Date(BTR_ANCHOR + cycle * BTR_CYCLE_MS).toISOString();
    const endDay = source.endDate === undefined ? null : day(source.endDate, "endDate", source.name);
    if (endDay !== null && Date.parse(endDay) - Date.parse(startDay) !== BTR_CYCLE_MS) {
      throw new Error(`NTEBuild BTR cycle duration conflicts with recurrence: ${source.name}`);
    }
    const endsAt = endDay === null ? null : new Date(Date.parse(startsAt) + BTR_CYCLE_MS - 60_000).toISOString();
    const event = GachaEvent.parse({
      // Identity is the source's Sep 24 date, not its UTC Sep 23 instant. From the
      // first projected cycle on, a listed cycle keeps the projection's ID, so a
      // route name arriving later does not change the saved-progress key.
      id: source.startDate >= NTE_BTR_EFFECTIVE_FROM ? nteBtrCycleId(source.startDate) : eventId("nte", source.name, startDay),
      game: "nte", title: source.name, type: "challenge",
      summary: source.description ?? null, startsAt, startPrecision: "exact", endsAt,
      endPrecision: endsAt === null ? "unknown" : "exact", regionScoped: false, regionEnds: null,
      sourceUrl: ctx.sourceUrl, sourceId: ctx.sourceId, status: "published", confidence: 0.7,
      extractionMethod: "parser", provenanceStatus: "estimated", version: 1,
      firstSeenAt: ctx.now, updatedAt: ctx.now,
    });
    const previous = seen.get(event.id);
    if (previous) {
      if (previous.startsAt !== event.startsAt || previous.endsAt !== event.endsAt) {
        throw new Error(`NTEBuild BTR conflicting duplicate: ${event.id}`);
      }
      continue;
    }
    seen.set(event.id, event);
  }
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export const nteBuildBtrParser: SourceParser = {
  id: "ntebuild-btr",
  label: "NTEBuild Beyond the Rails",
  canParse(html) {
    try { return read(html).listed > 0; } catch { return false; }
  },
  // NTEBuild stopped listing BtR cycles after Glinting Circle (Nov 5-19, 2026)
  // while its list of live and upcoming banners carried on. That is the page
  // answering "no BtR listed", not a redesign; the checked-in 14-day projection
  // in recurring-endgame.ts covers the cycles it leaves out.
  statesNoEvents(html) {
    try {
      const page = read(html);
      return page.named && page.listed > 0 && page.undated === 0 && page.btr.length === 0;
    } catch { return false; }
  },
  parse: parseBtr,
};
