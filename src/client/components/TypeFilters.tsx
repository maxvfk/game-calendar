import type { ReactNode } from "react";
import {
  allCategories,
  EVENT_CATEGORIES,
  toggleCategory,
  type EventCategory,
} from "../state/eventCategories.ts";

/**
 * Multi-select, shared by the checklist and timeline.
 *
 * `children` are further filters that share the row on desktop (the finished
 * toggle). They sit after a divider, outside the "Event types" group, because
 * they answer a different question than which kinds of event to show.
 */
export function TypeFilters({
  selected,
  onChange,
  wrapped = false,
  children,
}: {
  wrapped?: boolean;
  selected: readonly EventCategory[];
  onChange: (selected: EventCategory[]) => void;
  children?: ReactNode;
}) {
  const all = selected.length === EVENT_CATEGORIES.length;
  const chips = (
    <>
      <button
        type="button"
        aria-pressed={all}
        onClick={() => onChange(all ? [] : allCategories())}
        className={`rounded-full border px-2.5 py-1 text-xs ${all ? "border-ink text-ink" : "border-hairline text-muted"}`}
      >
        All types
      </button>
      {EVENT_CATEGORIES.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          aria-label={label}
          aria-pressed={selected.includes(id)}
          onClick={() => onChange(toggleCategory(selected, id))}
          className={`rounded-full border px-2.5 py-1 text-xs ${selected.includes(id) ? "border-ink/60 bg-raised text-ink" : "border-hairline text-faint"}`}
        >
          {wrapped && id === "login" ? "Login" : wrapped && id === "shop" ? "Shop" : label}
        </button>
      ))}
    </>
  );

  if (wrapped) {
    return (
      <div className="wrapped-type-filters">
        <div className="filter-chips flex flex-wrap items-center gap-1.5" role="group" aria-label="Event types">
          {chips}
        </div>
        {children !== undefined && (
          <div className="filter-chips mt-3 flex flex-wrap items-center gap-1.5">{children}</div>
        )}
      </div>
    );
  }

  return (
    <div className="border-b border-hairline px-4 py-2.5">
      <div className="scroll-x flex items-center gap-1.5 whitespace-nowrap pb-1">
        <div className="flex items-center gap-1.5" role="group" aria-label="Event types">
          {chips}
        </div>
        {children !== undefined && (
          <>
            <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-hairline" />
            {children}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Show or hide the events the reader has marked finished.
 *
 * One pressed-state chip rather than a checkbox, so it reads as part of the
 * filter row it sits in. Pressed means finished events are on screen, which
 * is the default: the chip is pressed for a fresh reader exactly as "All
 * types" is.
 */
export function FinishedToggle({
  shown,
  onChange,
}: {
  shown: boolean;
  onChange: (shown: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={shown}
      onClick={() => onChange(!shown)}
      title={shown ? "Hide the events you've marked finished" : "Show the events you've marked finished"}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${shown ? "border-ink/60 bg-raised text-ink" : "border-hairline text-faint"}`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 8.5l3.2 3L13 4.5" />
      </svg>
      Show finished
    </button>
  );
}
