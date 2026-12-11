import { Window, type Element as HappyElement } from "happy-dom";
import { act } from "react";
import { mock } from "bun:test";
import assert from "node:assert/strict";

// Mounts the real App on a two-event feed, one event marked finished, and drives
// the "Show finished" chips, the Settings checkbox and "Reset filters" by click.
const win = new Window({ url: "https://example.test/" });
Object.assign(globalThis, { window: win, document: win.document, localStorage: win.localStorage,
  navigator: win.navigator, location: win.location, history: win.history, Node: win.Node,
  ResizeObserver: win.ResizeObserver, matchMedia: win.matchMedia.bind(win), IS_REACT_ACT_ENVIRONMENT: true });

const { materializeReviewedBatch } = await import("../../src/ingest/reviewed.ts");
const { defaults } = await import("../../src/client/state/usePrefs.ts");
const { profileKeys } = await import("../../src/client/state/storage.ts");

const now = Date.now();
const day = 86_400_000;
const base = materializeReviewedBatch(await Bun.file("data/reviewed/genshin.json").json()).events[0]!;
const live = (id: string, title: string, game: "genshin" | "zzz" = "genshin") => ({
  ...base, id, title, game, type: "event" as const,
  startsAt: new Date(now - day).toISOString(), startPrecision: "exact" as const,
  endsAt: new Date(now + 5 * day).toISOString(), endPrecision: "exact" as const,
  regionScoped: false, regionEnds: undefined,
});
const feed = {
  schemaVersion: 1, generatedAt: new Date(now).toISOString(), dateConflicts: [],
  sources: [], events: [live("genshin:finished-one:test", "Finished One"), live("genshin:open-one:test", "Open One"),
    live("zzz:other-game:test", "Other Game", "zzz"),
    // Starts in two days: on the checklist only with "Show events that haven't started".
    { ...live("genshin:later-one:test", "Later One"), startsAt: new Date(now + 2 * day).toISOString() }],
};
mock.module("../../src/client/api.ts", () => ({ fetchFeed: async () => feed }));
// No real auth client: its refresh timer would keep this process alive.
mock.module("@supabase/supabase-js", () => ({ createClient: () => ({
  auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
}) }));

const keys = profileKeys("local:finished-filter");
localStorage.setItem(keys.prefs, JSON.stringify({ ...defaults(), onboarded: true, regionConfirmed: true,
  view: "soon", knownGames: ["genshin", "zzz"], hiddenGames: [] }));
localStorage.setItem(keys.progress, JSON.stringify({ "genshin:finished-one:test": { status: "done" } }));

const { App } = await import("../../src/client/App.tsx");
const { createRoot } = await import("react-dom/client");
const host = win.document.createElement("div"); win.document.body.append(host);
const root = createRoot(host as unknown as HTMLElement);
await act(async () => { root.render(<App storageKeys={keys} accountControl={null} />); });
for (let i = 0; i < 20 && !host.textContent!.includes("Open One"); i++) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
}

const click = (el: HappyElement) => act(async () => { el.dispatchEvent(new win.MouseEvent("click", { bubbles: true })); });
const chips = () => [...host.querySelectorAll("button")].filter(b => b.textContent === "Show finished");
const settingsBox = () => [...host.querySelectorAll("label")]
  .find(l => l.textContent!.includes("Show events I've finished"))!.querySelector("input")! as unknown as HTMLInputElement;
const listed = () => [...host.querySelectorAll("h3, p, span")].some(el => el.textContent === "Finished One");
const filtersLabel = () => host.querySelector(".mobile-filters-trigger")!.getAttribute("aria-label");
const state = () => ({
  chips: chips().map(b => b.getAttribute("role") === "switch" && b.getAttribute("aria-checked")),
  settings: settingsBox().checked,
  listed: listed(),
  filters: filtersLabel(),
});
const shown = { chips: ["true", "true"], settings: true, listed: true, filters: "Filters" };
const hidden = { chips: ["false", "false"], settings: false, listed: false, filters: "Filters — active" };

assert(host.textContent!.includes("Open One"), "the feed rendered");
assert.equal(chips().length, 2, "one chip in the phone panel, one in the desktop row");
assert.deepEqual(state(), shown);

// The desktop chip hides finished events; both chips and Settings follow.
await click(chips()[1]!);
assert.deepEqual(state(), hidden);
assert(host.textContent!.includes("Open One"), "unfinished events stay");

// The Settings checkbox is the same switch.
await click(settingsBox() as unknown as HappyElement);
assert.deepEqual(state(), shown);

// Open the phone Filters panel through its trigger, use its switch, then
// "Reset filters" brings finished events back.
const trigger = host.querySelector(".mobile-filters-trigger")!;
const panel = host.querySelector("#mobile-filters")!;
assert.equal(panel.hasAttribute("hidden"), true);
await click(trigger);
assert.equal(trigger.getAttribute("aria-expanded"), "true");
assert.equal(panel.hasAttribute("hidden"), false);
assert(panel.contains(chips()[0]!), "the first switch is the panel's");
await click(chips()[0]!);
assert.deepEqual(state(), hidden);
await click([...host.querySelectorAll("button")].find(b => b.textContent === "Reset filters")!);
assert.deepEqual(state(), shown);

// Finish every Genshin event, hide finished ones and focus Genshin: the empty
// checklist names the switch, not "try another game".
await act(async () => { root.unmount(); });
localStorage.setItem(keys.progress, JSON.stringify({ "genshin:finished-one:test": { status: "done" },
  "genshin:open-one:test": { status: "done" }, "genshin:later-one:test": { status: "done" } }));
const again = createRoot(host as unknown as HTMLElement);
await act(async () => { again.render(<App storageKeys={keys} accountControl={null} />); });
for (let i = 0; i < 20 && !host.textContent!.includes("Other Game"); i++) {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
}
await click(chips()[1]!);
assert.doesNotMatch(host.textContent!, /finished events? (is|are) hidden/, "other games still have work");
const genshinFocus = [...host.querySelectorAll("button")]
  .find(b => b.getAttribute("aria-pressed") !== null && b.textContent!.startsWith("Genshin"));
assert(genshinFocus, "a Genshin focus chip");
await click(genshinFocus);
// The finished upcoming event is not counted: switching on would not list it.
assert.match(host.textContent!, /2 finished events are hidden/);
assert.doesNotMatch(host.textContent!, /Try another game/);
// With unstarted events on the checklist, it is.
const upcomingBox = [...host.querySelectorAll("label")]
  .find(l => l.textContent!.includes("Show events that haven't started"))!.querySelector("input")!;
await click(upcomingBox);
assert.match(host.textContent!, /3 finished events are hidden/);
await click(upcomingBox);
assert.match(host.textContent!, /2 finished events are hidden/);

// With finished events shown again, nothing is empty and the hint goes.
await click(chips()[1]!);
assert.doesNotMatch(host.textContent!, /finished events? (is|are) hidden/);
assert(listed(), "finished events are back");

// With a type selected that has no events, the hint does not point at the
// switch, which would bring nothing back.
await click(chips()[1]!);
await click([...host.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Banners")!);
await click([...host.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Events")!);
assert.doesNotMatch(host.textContent!, /finished events? (is|are) hidden/);

await act(async () => again.unmount());
await win.happyDOM.close();
console.log("Finished filter mounted checks passed");
