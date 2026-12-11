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
          <>
            <h3 className="eyebrow mb-1.5 mt-3">Progress</h3>
            <div className="filter-chips flex flex-wrap items-center gap-1.5">{children}</div>
          </>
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
          // Pushed to the far end of the row, behind a rule, so it reads as its
          // own control rather than the last of the type chips.
          <div className="ml-auto flex shrink-0 items-center gap-2 pl-4">
            <span aria-hidden className="h-4 w-px shrink-0 bg-hairline" />
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Show or hide the events the reader has marked finished.
 *
 * A switch, not another chip: it sits next to the type chips but answers a
 * different question (have I done it, not what kind of event is it), and a
 * pill would read as a seventh type. The track carries the on/off state, so
 * the label can stay readable in both states. On is the default.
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
      role="switch"
      aria-checked={shown}
      onClick={() => onChange(!shown)}
      className="finished-switch inline-flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-xs text-muted transition-colors hover:text-ink"
    >
      <span>Show finished</span>
      <span
        aria-hidden
        className={`relative inline-block h-4 w-7 shrink-0 rounded-full border transition-colors ${
          // Off is drawn in `muted`, not `hairline`: the track and knob must stay
          // visible against the page when they are the only sign of the state.
          shown ? "border-near bg-near/30" : "border-muted bg-transparent"
        }`}
      >
        <span
          className={`absolute top-1/2 size-2.5 -translate-y-1/2 rounded-full transition-all ${
            shown ? "left-[0.875rem] bg-near" : "left-[0.1875rem] bg-muted"
          }`}
        />
      </span>
    </button>
  );
}
