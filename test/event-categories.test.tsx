import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FinishedToggle, TypeFilters } from "../src/client/components/TypeFilters.tsx";
import { filtersActive, resetFilters } from "../src/client/state/filters.ts";
import { TypeBadge } from "../src/client/components/TypeBadge.tsx";
import {
  allCategories,
  categoryFor,
  categoryColor,
  EVENT_CATEGORIES,
  toggleCategory,
} from "../src/client/state/eventCategories.ts";
import { defaults, restorePrefsValue } from "../src/client/state/usePrefs.ts";
import { EventType } from "../src/shared/schema.ts";

test("every existing schema type is assigned to exactly one user category", () => {
  expect(EventType.options.map(categoryFor)).toEqual([
    "banner", "event", "event", "challenge", "login", "shop", "maintenance", "event",
  ]);
  expect(new Set(allCategories()).size).toBe(EVENT_CATEGORIES.length);
});

test("multiple categories can be selected without resetting completion preferences", () => {
  const selected = toggleCategory(toggleCategory([], "banner"), "challenge");
  expect(selected).toEqual(["banner", "challenge"]);
  const restored = restorePrefsValue({ visibleCategories: selected, showCompleted: false });
  expect(restored.visibleCategories).toEqual(selected);
  expect(restored.showCompleted).toBe(false);
  expect(toggleCategory(selected, "banner")).toEqual(["challenge"]);
});

test("older and malformed preferences keep all types visible; an empty choice persists", () => {
  expect(restorePrefsValue({}).visibleCategories).toEqual(allCategories());
  expect(restorePrefsValue({ visibleCategories: "banner" }).visibleCategories).toEqual(allCategories());
  expect(restorePrefsValue({ visibleCategories: ["shop", "shop", "unknown"] }).visibleCategories).toEqual(["shop"]);
  expect(restorePrefsValue({ visibleCategories: [] }).visibleCategories).toEqual([]);
  expect(defaults().visibleCategories).toEqual(allCategories());
});

test("filters expose six pressed choices and badges convey type in text", () => {
  const filters = renderToStaticMarkup(<TypeFilters selected={["banner", "shop"]} onChange={() => {}} />);
  expect(filters).toContain('role="group" aria-label="Event types"');
  expect([...filters.matchAll(/aria-pressed="true"/g)]).toHaveLength(2);
  for (const category of EVENT_CATEGORIES) expect(filters).toContain(category.label);
  expect(renderToStaticMarkup(<TypeBadge type="challenge" />)).toContain("Challenge");
  expect(renderToStaticMarkup(<TypeBadge type="shop" compact />)).toContain('aria-label="Type: Shop"');
});

test("the finished switch shares the filter row but stays outside the type group", () => {
  for (const wrapped of [false, true]) {
    const html = renderToStaticMarkup(
      <TypeFilters wrapped={wrapped} selected={allCategories()} onChange={() => {}}>
        <FinishedToggle shown={false} onChange={() => {}} />
      </TypeFilters>,
    );
    // The type group holds only buttons, so its first closing div ends it.
    const start = html.indexOf('aria-label="Event types"');
    const end = html.indexOf("</div>", start);
    expect(start).toBeGreaterThan(-1);
    expect(html.indexOf("Show finished")).toBeGreaterThan(end);
    // "All types" and the six categories pressed inside the group; the switch, off, after it.
    expect([...html.slice(start, end).matchAll(/aria-pressed="true"/g)]).toHaveLength(EVENT_CATEGORIES.length + 1);
    expect(html.slice(end)).toMatch(/role="switch" aria-checked="false"[^>]*>.*Show finished/);
    expect(html.slice(end)).not.toContain("aria-pressed");
  }
  // A switch, not a seventh pressed chip.
  const on = renderToStaticMarkup(<FinishedToggle shown onChange={() => {}} />);
  expect(on).toContain('role="switch" aria-checked="true"');
  expect(on).not.toContain("aria-pressed");
  // On the phone panel it gets its own heading, apart from "Types".
  const wrapped = renderToStaticMarkup(
    <TypeFilters wrapped selected={allCategories()} onChange={() => {}}><FinishedToggle shown onChange={() => {}} /></TypeFilters>,
  );
  expect(wrapped.indexOf(">Progress</h3>")).toBeGreaterThan(wrapped.indexOf('aria-label="Event types"'));
  expect(wrapped.indexOf(">Progress</h3>")).toBeLessThan(wrapped.indexOf("Show finished"));
});

test("mounted app: both switches and Settings share one state, Reset restores it, the empty list names the switch", async () => {
  // Its own limit, so a timer left running fails here with output rather than
  // only as this test's timeout.
  const child = Bun.spawn([process.execPath, "run", "test/helpers/finished-filter-dom.tsx"],
    { stdout: "pipe", stderr: "pipe", timeout: 15000 });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  expect({ code, err }).toEqual({ code: 0, err: "" });
  expect(out).toContain("Finished filter mounted checks passed");
}, 20000);

test("hiding finished events counts as an active filter, and reset shows them again", () => {
  const fresh = { visibleCategories: allCategories(), showCompleted: true };
  expect(filtersActive(fresh, null)).toBe(false);
  expect(filtersActive({ ...fresh, showCompleted: false }, null)).toBe(true);
  expect(filtersActive({ ...fresh, visibleCategories: ["banner"] }, null)).toBe(true);
  expect(filtersActive(fresh, "genshin")).toBe(true);
  const reset = resetFilters();
  expect(reset).toEqual({ visibleCategories: allCategories(), showCompleted: true, focusGame: null });
  expect(filtersActive(reset, reset.focusGame)).toBe(false);
  // Reset matches what a fresh reader gets.
  expect(defaults().showCompleted).toBe(reset.showCompleted);
});

test("stable category colours are independent of game, urgency and aliased event type", () => {
  expect(EventType.options.map(categoryColor)).toEqual([
    "var(--color-type-banner)", "var(--color-type-event)", "var(--color-type-event)",
    "var(--color-type-challenge)", "var(--color-type-login)", "var(--color-type-shop)",
    "var(--color-type-maintenance)", "var(--color-type-event)",
  ]);
  expect(new Set(EVENT_CATEGORIES.map(category => categoryColor(category.id === "event" ? "story" : category.id))).size).toBe(6);
});

test("colour is supplementary: full/compact badges keep category text and accessible labels", () => {
  for (const category of EVENT_CATEGORIES) for (const compact of [false, true]) {
    const type = category.id === "event" ? "story" : category.id;
    const html = renderToStaticMarkup(<TypeBadge type={type} compact={compact} />);
    expect(html).toContain(`data-event-category="${category.id}"`);
    expect(html).toContain(`color:${categoryColor(type)}`);
    expect(html).toContain(`aria-label="Type: ${category.badge}"`);
    expect(html).toContain(`>${compact ? category.short : category.badge}</span>`);
  }
  for (const type of ["story", "rerun", "other"] as const) {
    expect(renderToStaticMarkup(<TypeBadge type={type} compact />)).toContain('data-event-category="event"');
  }
});
