/**
 * @file BlockFrame.tsx
 * @description The card around one dashboard block, ringed in coral line while the side panel shows its settings. For editors it adds a drag handle (drag to reorder; arrow keys move it, Shift+arrows resize), a resize grip at the corner (drag to change the width in columns and the height in steps; arrow keys do the same), and a footer with the width list, move earlier or later, the filter-bar opt-in, extra controls and remove. Every pointer gesture has a keyboard or button equivalent.
 * Used by: the dashboard view.
 */
import { useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, GripVertical, MoveDiagonal2, Trash2 } from '@/items/icons/lucide';
import { snapResize, stepHeight, stepSpan, type DashboardBlock, type Span } from './dashboardBlocks';
import type { ChartHeight } from './chartSpec';
import { Select } from '@frameer/components/ui';

const ICON_BTN = 'flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40';
const SPAN_CLASS = { 1: 'md:col-span-1', 2: 'md:col-span-2', 3: 'md:col-span-3' } as const;
/** Pixels of pointer travel that make one height step. */
const ROW_STEP = 90;
const LABELS: Record<BlockKind, string> = { chart: 'Chart block', pivot: 'Pivot block', text: 'Text block', slice: 'Grid slice block', image: 'Image block' };
type BlockKind = DashboardBlock['kind'];

export interface FrameChange {
  span?: Span;
  height?: ChartHeight;
}

interface Props {
  block: DashboardBlock;
  /** The height step the block shows now (a chart keeps it in its spec). */
  height: ChartHeight;
  index: number;
  count: number;
  editable: boolean;
  /** The side panel shows this block's settings: it is the current block. */
  current?: boolean;
  dragId: string | null;
  onDragId: (id: string | null) => void;
  onDropOn: (fromId: string, toId: string) => void;
  onMove: (by: -1 | 1) => void;
  onResize: (change: FrameChange) => void;
  onToggleFilter: (on: boolean) => void;
  onRemove: () => void;
  /** Controls that belong to this kind of block (view and row count of a slice). */
  extra?: ReactNode;
  children: ReactNode;
}

export function BlockFrame({ block, height, index, count, editable, current = false, dragId, onDragId, onDropOn, onMove, onResize, onToggleFilter, onRemove, extra, children }: Props) {
  const section = useRef<HTMLElement>(null);
  const [over, setOver] = useState(false);
  const [ghost, setGhost] = useState<{ span: Span; height: ChartHeight; w: number; h: number } | null>(null);
  const filterable = block.kind === 'chart' || block.kind === 'pivot' || block.kind === 'slice';

  const keys = (event: KeyboardEvent, resizeOnly: boolean) => {
    const resize = resizeOnly || event.shiftKey;
    const k = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) return;
    event.preventDefault();
    if (resize) {
      if (k === 'ArrowRight' || k === 'ArrowLeft') onResize({ span: stepSpan(block.span, k === 'ArrowRight' ? 1 : -1) });
      else onResize({ height: stepHeight(height, k === 'ArrowDown' ? 1 : -1) });
    } else onMove(k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 1);
  };

  const startResize = (event: PointerEvent<HTMLButtonElement>) => {
    const el = section.current;
    const grid = el?.parentElement;
    if (!el || !grid) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = { x: event.clientX, y: event.clientY, w: el.offsetWidth, h: el.offsetHeight };
    const column = (grid.clientWidth + 16) / 3;
    const next = (e: globalThis.PointerEvent) => {
      const snapped = snapResize({ span: block.span, height }, { dx: e.clientX - start.x, dy: e.clientY - start.y }, column, ROW_STEP);
      setGhost({ ...snapped, w: column * snapped.span - 16, h: start.h + (snapped.height === height ? 0 : (HEIGHT_INDEX[snapped.height] - HEIGHT_INDEX[height]) * ROW_STEP) });
    };
    const finish = (e: globalThis.PointerEvent) => {
      window.removeEventListener('pointermove', next);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      const snapped = snapResize({ span: block.span, height }, { dx: e.clientX - start.x, dy: e.clientY - start.y }, column, ROW_STEP);
      setGhost(null);
      if (e.type === 'pointerup' && (snapped.span !== block.span || snapped.height !== height)) onResize(snapped);
    };
    window.addEventListener('pointermove', next);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const dragStart = (event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', block.id);
    if (section.current) event.dataTransfer.setDragImage(section.current, 16, 16);
    onDragId(block.id);
  };

  const dropTarget = editable && dragId !== null && dragId !== block.id;
  return (
    <section
      ref={section}
      data-testid="dashboard-block"
      data-block-id={block.id}
      data-span={block.span}
      aria-label={LABELS[block.kind]}
      aria-current={current ? 'true' : undefined}
      onDragOver={
        dropTarget
          ? (e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setOver(true);
            }
          : undefined
      }
      onDragLeave={() => setOver(false)}
      onDrop={
        dropTarget
          ? (e) => {
              e.preventDefault();
              setOver(false);
              onDropOn(dragId, block.id);
            }
          : undefined
      }
      className={`group/block relative min-w-0 rounded-[var(--radius-list)] border bg-[var(--paper)] p-[18px] ${editable ? 'pt-9' : ''} ${SPAN_CLASS[block.span]} ${over || current ? 'border-[var(--coral-line)] ring-2 ring-[var(--coral-line)]' : 'border-[var(--line)]'} ${dragId === block.id ? 'opacity-50' : ''}`}
    >
      {editable ? (
        <div className="absolute top-1.5 left-1.5 z-10">
          <button
            type="button"
            draggable
            data-testid="block-handle"
            data-handle={block.id}
            aria-label={`Move block ${index + 1} of ${count}`}
            aria-description="Drag to reorder. Arrow keys move the block, Shift with arrow keys resizes it."
            onDragStart={dragStart}
            onDragEnd={() => {
              onDragId(null);
              setOver(false);
            }}
            onKeyDown={(e) => keys(e, false)}
            className={`${ICON_BTN} cursor-grab bg-[var(--paper)]/80`}
          >
            <GripVertical className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {children}
      {editable ? (
        <>
          <div className="mt-2 mr-7 flex flex-wrap items-center gap-1 border-t border-[var(--line)] pt-2">
            <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
              Width
              <Select aria-label="Block width" value={block.span} onChange={(v) => onResize({ span: Number(v) as Span })} className="h-7 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1 text-xs text-[var(--ink)]">
                <Select.Option value={1}>1 column</Select.Option>
                <Select.Option value={2}>2 columns</Select.Option>
                <Select.Option value={3}>3 columns</Select.Option>
              </Select>
            </label>
            <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
              Height
              <Select aria-label="Block height" value={height} onChange={(v) => onResize({ height: v as ChartHeight })} className="h-7 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1 text-xs text-[var(--ink)]">
                {(['S', 'M', 'L', 'XL'] as const).map((h) => (
                  <Select.Option key={h} value={h}>
                    {h}
                  </Select.Option>
                ))}
              </Select>
            </label>
            {filterable ? (
              <label className="flex items-center gap-1 text-xs text-[var(--ink-2)]">
                <input type="checkbox" checked={block.useFilter} onChange={(e) => onToggleFilter(e.target.checked)} data-testid="block-use-filter" />
                Use the filter bar
              </label>
            ) : null}
            {extra}
            <span className="flex-1" />
            <button type="button" aria-label="Move earlier" className={ICON_BTN} disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Move later" className={ICON_BTN} disabled={index === count - 1} onClick={() => onMove(1)}>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" aria-label="Remove block" className={ICON_BTN} data-testid="block-remove" onClick={onRemove}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            data-testid="block-resize"
            aria-label="Resize block"
            aria-description="Drag to resize. Arrow keys change the width and the height."
            onPointerDown={startResize}
            onKeyDown={(e) => keys(e, true)}
            className="absolute right-1 bottom-1 flex h-6 w-6 cursor-nwse-resize touch-none items-center justify-center rounded-md text-[var(--ink-2)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          >
            <MoveDiagonal2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </>
      ) : null}
      {ghost ? (
        <div aria-hidden="true" data-testid="block-resize-ghost" data-span={ghost.span} data-height={ghost.height} className="pointer-events-none absolute top-0 left-0 rounded-[var(--radius-list)] border-2 border-dashed border-[var(--coral-line)]" style={{ width: ghost.w, height: ghost.h }} />
      ) : null}
    </section>
  );
}

const HEIGHT_INDEX: Record<ChartHeight, number> = { S: 0, M: 1, L: 2, XL: 3 };
