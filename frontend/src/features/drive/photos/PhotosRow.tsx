/**
 * @file PhotosRow.tsx
 * @description Draws one virtual row of the Photos list: a day header, a month divider, a justified row of tiles, or a row of period cards. The row's height is fixed by the model, so nothing here measures.
 * Used by: PhotosView.
 */
import type { MouseEvent } from "react";
import type { Item } from "@/items/types";
import { DayHeader, type DaySelection } from "./DayHeader";
import { PeriodCard } from "./PeriodCard";
import { PhotoTile } from "./PhotoTile";
import type { PlaceLabels } from "./usePlaceLabels";
import { CARD_GAP, CARDS_INSET, DAY_GAP, DAY_HEADER_HEIGHT, TILE_GAP, type Card, type TimelineRow } from "./rowsModel";

export interface RowHandlers {
  selected: ReadonlySet<string>;
  starred: ReadonlySet<string>;
  selecting: boolean;
  /** The one tile that is a tab stop. */
  tabStopId: string | null;
  onOpen: (item: Item, event: MouseEvent) => void;
  onSelect: (item: Item, event: MouseEvent) => void;
  onToggleStar: (item: Item) => void;
  /** What dragging a tile carries (the selection when the tile is selected). */
  dragItems: (item: Item) => Item[];
  onToggleDay: (ids: readonly string[]) => void;
  onChooseCard: (card: Card) => void;
  /** Place names for the day headers and the month cards. */
  places: PlaceLabels;
  /** The rows run edge to edge (the phone's timeline): photos touch the screen's edges, text and cards keep a margin. */
  bleed?: boolean;
}

function daySelection(
  ids: readonly string[],
  selected: ReadonlySet<string>,
): DaySelection {
  const count = ids.filter((id) => selected.has(id)).length;
  return count === 0 ? "none" : count === ids.length ? "all" : "some";
}

type TilesRow = Extract<TimelineRow, { kind: "tiles" }>;

/** Several short days in one row: each day's header over its photos. */
function SharedDaysRow({ row, heads, handlers }: { row: TilesRow; heads: NonNullable<TilesRow["heads"]>; handlers: RowHandlers }) {
  const segment = (start: number, end: number) => row.widths.slice(start, end).reduce((sum, w) => sum + w, 0) + (end - start - 1) * TILE_GAP;
  return (
    <div role="row" data-testid="photos-row" data-shared-days="true" data-full={row.full} className="flex flex-col" style={{ height: row.height }}>
      <div className="flex flex-none items-end pb-2" style={{ height: DAY_HEADER_HEIGHT, gap: DAY_GAP }}>
        {heads.map((head) => (
          <div key={head.day} role="rowheader" className={`min-w-0 flex-none overflow-hidden [&_h2]:min-w-0 [&_h2]:flex-initial [&_h2]:truncate ${handlers.bleed && head.start === 0 ? "pl-4" : ""}`} style={{ width: segment(head.start, head.end) }}>
            <DayHeader
              label={head.label}
              count=""
              compact
              selection={daySelection(head.ids, handlers.selected)}
              selecting={handlers.selecting}
              onToggle={() => handlers.onToggleDay(head.ids)}
            />
          </div>
        ))}
      </div>
      <div className="flex" style={{ gap: DAY_GAP, height: row.tileHeight }}>
        {heads.map((head) => (
          <div key={head.day} className="flex flex-none" style={{ gap: TILE_GAP }}>
            {row.items.slice(head.start, head.end).map((item, i) => (
              <PhotoTile
                key={item.id}
                item={item}
                width={row.widths[head.start + i] ?? 0}
                height={row.tileHeight}
                selected={handlers.selected.has(item.id)}
                selecting={handlers.selecting}
                starred={handlers.starred.has(item.id)}
                tabStop={handlers.tabStopId === item.id}
                onOpen={handlers.onOpen}
                onSelect={handlers.onSelect}
                onToggleStar={handlers.onToggleStar}
                dragItems={handlers.dragItems}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PhotosRow({
  row,
  handlers,
}: {
  row: TimelineRow;
  handlers: RowHandlers;
}) {
  switch (row.kind) {
    case "day":
      return (
        <div role="row" className={`flex h-full items-end pb-2 ${handlers.bleed ? "px-4" : ""}`}>
          <div role="rowheader" className="min-w-0 flex-1">
            <DayHeader
              label={row.label}
              place={handlers.places.ofDay(row.day)}
              count={row.count}
              selection={daySelection(row.ids, handlers.selected)}
              selecting={handlers.selecting}
              onToggle={() => handlers.onToggleDay(row.ids)}
            />
          </div>
        </div>
      );
    case "divider":
      return (
        <div role="row" className={`flex h-full items-end pb-1.5 ${handlers.bleed ? "px-4" : ""}`}>
          <h2
            role="rowheader"
            data-testid="photos-month"
            data-month={row.month}
            className="m-0 text-[12.5px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-2)]"
          >
            {row.label}
          </h2>
        </div>
      );
    case "tiles":
      if (row.heads) return <SharedDaysRow row={row} heads={row.heads} handlers={handlers} />;
      return (
        <div
          role="row"
          className="flex"
          style={{ gap: TILE_GAP, height: row.tileHeight }}
          data-testid="photos-row"
          data-full={row.full}
        >
          {row.items.map((item, i) => (
            <PhotoTile
              key={item.id}
              item={item}
              width={row.widths[i] ?? 0}
              height={row.tileHeight}
              selected={handlers.selected.has(item.id)}
              selecting={handlers.selecting}
              starred={handlers.starred.has(item.id)}
              tabStop={handlers.tabStopId === item.id}
              onOpen={handlers.onOpen}
              onSelect={handlers.onSelect}
              onToggleStar={handlers.onToggleStar}
              dragItems={handlers.dragItems}
            />
          ))}
        </div>
      );
    default:
      return (
        <div
          role="row"
          className="flex"
          style={{ gap: CARD_GAP, height: row.cardHeight, paddingInline: handlers.bleed ? CARDS_INSET : 0 }}
        >
          {row.cards.map((card) => (
            <PeriodCard
              key={card.id}
              card={card}
              width={row.side}
              height={row.cardHeight}
              onChoose={handlers.onChooseCard}
              subtitle={
                card.kind === "month" ? handlers.places.ofMonth(card.period) : ""
              }
            />
          ))}
        </div>
      );
  }
}
