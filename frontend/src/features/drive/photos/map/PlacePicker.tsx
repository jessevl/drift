/**
 * @file PlacePicker.tsx
 * @description The map's place controls, floating over its top-left corner: a compact search field (type a place, pick from a small dropdown, Enter takes the first) and a Places button that opens the full countries, regions and cities list as an overlay panel (a sheet on a phone). Both close after a pick; Escape closes the dropdown or the panel and returns focus to where it came from. It is the keyboard and screen-reader route to the same photos as the markers.
 * Used by: MapPage.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PlaceNode } from "@/api/mapApi";
import { PlacesList } from "./PlacesList";
import { searchPlaces } from "./placesTree";

export function PlacePicker({
  places,
  currentKey,
  open,
  onOpen,
  onChoose,
}: {
  /** Null until the first answer. */
  places: readonly PlaceNode[] | null;
  currentKey: string | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChoose: (node: PlaceNode) => void;
}) {
  const listId = useId();
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);
  const hits = useMemo(() => searchPlaces(places ?? [], text), [places, text]);
  const showHits = focused && text.trim() !== "";
  const field = useRef<HTMLInputElement>(null);
  const pick = (node: PlaceNode) => {
    // The field keeps the chosen place's name and gives up the focus (and its ring); typing again starts a new search.
    setText(node.label);
    setFocused(false);
    field.current?.blur();
    onChoose(node);
  };

  return (
    <div className="absolute left-3.5 top-3.5 z-20 flex w-[300px] max-w-[calc(100%-1.75rem)] flex-col gap-2 max-md:left-3 max-md:right-3 max-md:w-auto max-md:max-w-none">
      <div className="flex items-start gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            ref={field}
            type="search"
            role="combobox"
            aria-label="Search places"
            aria-expanded={showHits}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showHits && hits[active] ? `${listId}-${active}` : undefined}
            placeholder="Search places"
            value={text}
            onFocus={(event) => {
              setFocused(true);
              event.currentTarget.select();
            }}
            onBlur={() => setFocused(false)}
            onChange={(event) => {
              setText(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && hits.length > 0) {
                event.preventDefault();
                setActive((i) => Math.min(hits.length - 1, i + 1));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setActive((i) => Math.max(0, i - 1));
              } else if (event.key === "Enter" && hits[active]) {
                event.preventDefault();
                pick(hits[active].node);
              } else if (event.key === "Escape" && text) {
                event.stopPropagation();
                setText("");
              }
            }}
            className="h-10 w-full rounded-full float-surface px-4 text-[13.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          />
          <ul
            id={listId}
            role="listbox"
            aria-label="Matching places"
            hidden={!showHits}
            className="absolute inset-x-0 top-11 m-0 list-none overflow-hidden rounded-2xl float-surface float-sheet p-1"
          >
            {hits.length === 0 ? <li className="px-3 py-2 text-[13px] text-[var(--ink-2)]">{places === null ? "Loading…" : "No place of that name."}</li> : null}
            {hits.map(({ node, context }, i) => (
              <li
                key={node.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                // mouse down, not click: the field would lose focus (and the list its place) before a click lands.
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(node);
                }}
                className={`flex cursor-pointer items-baseline gap-2 rounded-xl px-3 py-1.5 text-[13.5px] text-[var(--ink)] ${i === active ? "bg-[var(--hover)]" : ""}`}
              >
                <span className="min-w-0 flex-1 truncate">
                  {node.label}
                  {context.length > 0 ? <span className="text-[12px] text-[var(--ink-2)]">{`, ${context[context.length - 1]}`}</span> : null}
                </span>
                <span className="font-mono text-xs tabular-nums text-[var(--ink-2)]">{node.count.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        </div>
        <button
          ref={button}
          type="button"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => onOpen(!open)}
          className="h-10 flex-none cursor-pointer rounded-full float-surface px-4 text-[13.5px] text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          Places
        </button>
      </div>
      {open ? (
        <div
          ref={panel}
          tabIndex={-1}
          role="dialog"
          aria-label="All places"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              onOpen(false);
              button.current?.focus();
            }
          }}
          className="flex max-h-[min(70vh,520px)] min-h-0 flex-col overflow-hidden rounded-2xl float-surface float-sheet outline-none"
        >
          <PlacesList places={places} currentKey={currentKey} onChoose={onChoose} />
        </div>
      ) : null}
    </div>
  );
}
