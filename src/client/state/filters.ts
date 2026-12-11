import type { LaneId } from "../../shared/custom.ts";
import { allCategories, EVENT_CATEGORIES } from "./eventCategories.ts";
import type { Prefs } from "./usePrefs.ts";

/**
 * What the Filters panel narrows, and what "Reset filters" puts back.
 *
 * Finished events sit here beside the type chips and the game focus because
 * hiding them is the same kind of act: it narrows what is on screen for a
 * while and is meant to be undone. The setting is the one in Settings → "What
 * you see" (`showCompleted`); both controls write the same field, so they can
 * never disagree.
 */
export type FilterPrefs = Pick<Prefs, "visibleCategories" | "showCompleted">;

/** True when anything in the panel hides rows a fresh reader would see. */
export function filtersActive(prefs: FilterPrefs, focus: LaneId | null): boolean {
  return (
    prefs.visibleCategories.length !== EVENT_CATEGORIES.length ||
    !prefs.showCompleted ||
    focus !== null
  );
}

/** The patch behind "Reset filters": every type, finished events shown, all games. */
export function resetFilters(): Pick<Prefs, "visibleCategories" | "showCompleted" | "focusGame"> {
  return { visibleCategories: allCategories(), showCompleted: true, focusGame: null };
}
