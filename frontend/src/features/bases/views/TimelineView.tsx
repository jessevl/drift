/**
 * @file TimelineView.tsx
 * @description The timeline (Gantt) view: one bar per row from a start field to an end field, a header scale with four zoom levels (day, week, month, quarter), a line for today, drag a bar to move it or drag its edges to change its dates (Alt+arrows from the keyboard), finish-to-start lines from a self-relation field (red when a dependency is broken) that route around the bars and their labels, rows grouped by the view's first group field, and parent-child rows as expandable summary bars. Only the rows in view (and the lines that start or end at one) are in the DOM, like the table's.
 * Used by: the base view.
 */
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight } from '@/items/icons/lucide';
import { getTodayISO } from '@/lib/dateUtils';
import { cellOf, groupKeysOf } from '@/items/bases/evaluate';
import { cellText } from '@/items/bases/format';
import type { BaseRow } from '@/items/bases/types';
import { useRowColors } from '../colors';
import { setViewConfig } from '../docOps';
import { buildTree } from '../grid/treeModel';
import { groupLabel } from '../grid/layout';
import { addDays, diffDays } from './calendarModel';
import { pathOf, routeDependency, type Obstacle } from './timelineRoute';
import { PX_PER_DAY, barOf, dragWrites, spanOf, summaryOf, ticksOf, type DragKind, type Zoom } from './timelineModel';
import type { ViewSurfaceProps } from './types';
import { timelineConfig } from './viewConfig';

const ROW = 36;
const HEADER = 44;
const LABEL = 220;

interface Live {
  rowId: string;
  kind: DragKind;
  days: number;
}

type Line = { kind: 'row'; row: BaseRow; depth: number; hasChildren: boolean; collapsed: boolean } | { kind: 'group'; id: string; label: string };

export function TimelineView({ doc, view, rows, byId, actions, readOnly, onExpand, update, hasMore, onLoadMore }: ViewSurfaceProps) {
  const cfg = useMemo(() => timelineConfig(doc, view), [doc, view]);
  const colors = useRowColors(doc, view);
  const today = getTodayISO();
  const startField = doc.fields[cfg.startField];
  const endField = doc.fields[cfg.endField];
  const depField = doc.fields[cfg.dependencyField];
  const primary = doc.fields[doc.primaryField];
  const ppd = PX_PER_DAY[cfg.zoom];
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [live, setLive] = useState<Live | null>(null);
  const drag = useRef<{ rowId: string; kind: DragKind; x: number } | null>(null);

  const group = view.groups[0];
  const tree = useMemo(() => (group ? null : buildTree(rows, collapsed)), [group, rows, collapsed]);
  const lines = useMemo<Line[]>(() => {
    if (tree) return tree.rows.map((row) => ({ kind: 'row' as const, row, depth: tree.info.get(row.id)?.depth ?? 0, hasChildren: tree.info.get(row.id)?.hasChildren ?? false, collapsed: tree.info.get(row.id)?.collapsed ?? false }));
    const buckets = new Map<string, BaseRow[]>();
    for (const r of rows) for (const key of group ? groupKeysOf(r, group, doc) : ['']) buckets.set(key, [...(buckets.get(key) ?? []), r]);
    const keys = [...buckets.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a < b ? -1 : 1) * (group?.dir === 'desc' ? -1 : 1));
    return keys.flatMap((k) => [{ kind: 'group' as const, id: k, label: group ? groupLabel(doc, group, k) : '' }, ...(buckets.get(k) ?? []).map((row) => ({ kind: 'row' as const, row, depth: 0, hasChildren: false, collapsed: false }))]);
  }, [tree, rows, group, doc]);

  const bars = useMemo(() => new Map(rows.map((r) => [r.id, barOf(r, startField, endField)])), [rows, startField, endField]);
  const childrenOf = useMemo(() => {
    const m = new Map<string, BaseRow[]>();
    for (const r of rows) if (r.parentRow) m.set(r.parentRow, [...(m.get(r.parentRow) ?? []), r]);
    return m;
  }, [rows]);
  const summary = (row: BaseRow): ReturnType<typeof summaryOf> => {
    const kids = childrenOf.get(row.id) ?? [];
    return kids.length === 0 ? null : summaryOf([...kids.map((k) => summary(k) ?? bars.get(k.id) ?? null)]);
  };

  const all = [...bars.values()].filter((b): b is NonNullable<typeof b> => b !== null);
  const span = spanOf(all, today, cfg.zoom);
  const spanDays = diffDays(span.start, span.end) + 1;
  const ticks = ticksOf(span, cfg.zoom);
  const x = (day: string): number => diffDays(span.start, day) * ppd;
  const rowIndex = new Map<string, number>();
  lines.forEach((l, i) => l.kind === 'row' && rowIndex.set(l.row.id, i));
  const scroller = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer is only read in this component
  const virtual = useVirtualizer({ count: lines.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 10 });
  const items = virtual.getVirtualItems();
  const firstShown = items[0]?.index ?? 0;
  const lastShown = items[items.length - 1]?.index ?? -1;

  if (!startField) {
    return (
      <p className="p-6 text-sm text-[var(--ink-2)]" data-testid="timeline-setup">
        The timeline needs a date field for the start of each bar. Add one with Field in the toolbar, then pick it under Layout.
      </p>
    );
  }

  const shown = (rowId: string, bar: { start: string; end: string }) => {
    if (!live || live.rowId !== rowId) return bar;
    if (live.kind === 'move') return { start: addDays(bar.start, live.days), end: addDays(bar.end, live.days) };
    if (live.kind === 'start') return { start: addDays(bar.start, Math.min(live.days, diffDays(bar.start, bar.end))), end: bar.end };
    return { start: bar.start, end: addDays(bar.end, Math.max(live.days, -diffDays(bar.start, bar.end))) };
  };

  const finish = (rowId: string, kind: DragKind, days: number) => {
    const row = byId.get(rowId);
    if (!row || readOnly || days === 0) return;
    const writes = dragWrites(row, startField, endField, kind, days);
    if (writes.length === 0) return;
    actions.setCells({ [rowId]: Object.fromEntries(writes.map((w) => [w.field.id, w.value])) }, byId, kind === 'move' ? 'Move bar' : 'Resize bar');
  };

  const down = (e: PointerEvent, rowId: string, kind: DragKind) => {
    if (readOnly) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { rowId, kind, x: e.clientX };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const days = Math.round((e.clientX - d.x) / ppd);
    setLive((l) => (l && l.days === days && l.rowId === d.rowId ? l : { rowId: d.rowId, kind: d.kind, days }));
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d && live && live.rowId === d.rowId) finish(d.rowId, d.kind, live.days);
    setLive(null);
  };
  const onBarKey = (e: KeyboardEvent, rowId: string) => {
    if (!e.altKey || readOnly || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    finish(rowId, e.shiftKey ? 'end' : 'move', e.key === 'ArrowRight' ? 1 : -1);
  };

  const label = (row: BaseRow) => (primary ? cellText(primary, cellOf(row, primary)) : '') || 'Untitled';
  const toToday = () => scroller.current?.scrollTo({ left: Math.max(0, LABEL + x(today) - 200), behavior: 'smooth' });

  // Finish-to-start lines: from the end of each predecessor to the start of the row that depends on it, routed around every bar and label.
  const arrows: { id: string; d: string; broken: boolean }[] = [];
  if (depField) {
    const obstacles: Obstacle[] = [];
    lines.forEach((line, i) => {
      if (line.kind !== 'row') return;
      const own = bars.get(line.row.id) ?? null;
      const bar = line.hasChildren ? (summary(line.row) ?? own) : own;
      if (!bar) return;
      const drawn = shown(line.row.id, bar);
      const left = x(drawn.start);
      obstacles.push({ row: i, left, right: left + Math.max(ppd, (diffDays(drawn.start, drawn.end) + 1) * ppd) });
    });
    for (const line of lines) {
      if (line.kind !== 'row') continue;
      const to = bars.get(line.row.id);
      const ids = Array.isArray(line.row.data[depField.id]) ? (line.row.data[depField.id] as string[]) : [];
      if (!to) continue;
      for (const pid of ids) {
        const from = bars.get(pid);
        const fy = rowIndex.get(pid);
        const ty = rowIndex.get(line.row.id);
        if (!from || fy === undefined || ty === undefined) continue;
        // A line is drawn while one of its ends is in view; the routing then reads the bars between them.
        const inView = (r: number) => r >= firstShown && r <= lastShown;
        if (!inView(fy) && !inView(ty)) continue;
        const end = shown(pid, from).end;
        const start = shown(line.row.id, to).start;
        const points = routeDependency({ from: { x: x(addDays(end, 1)), y: fy * ROW + ROW / 2 }, fromRow: fy, to: { x: x(start), y: ty * ROW + ROW / 2 }, toRow: ty, rowHeight: ROW, obstacles });
        arrows.push({ id: `${pid}-${line.row.id}`, d: pathOf(points), broken: end >= start });
      }
    }
  }

  const zoomButton = (z: Zoom) => (
    <button key={z} type="button" aria-pressed={cfg.zoom === z} onClick={() => update((d) => setViewConfig(d, view.id, { zoom: z }))} className={`h-7 rounded-md px-2.5 text-[13px] capitalize ${cfg.zoom === z ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}>
      {z}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="timeline">
      <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
        <div role="group" aria-label="Timeline zoom" className="flex rounded-lg border border-[var(--line-2)] p-0.5">
          {(['day', 'week', 'month', 'quarter'] as const).map(zoomButton)}
        </div>
        <button type="button" onClick={toToday} className="h-8 rounded-md border border-[var(--line-2)] px-2.5 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
          Today
        </button>
        {hasMore ? (
          <button type="button" onClick={onLoadMore} className="ml-auto h-8 rounded-md border border-[var(--line)] px-3 text-[13px] text-[var(--ink-2)]">
            Load more rows
          </button>
        ) : null}
      </div>
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto bg-[var(--paper)]" role="region" aria-label="Timeline" tabIndex={0}>
        <div style={{ width: LABEL + spanDays * ppd, height: HEADER + lines.length * ROW }} className="relative">
          <div className="sticky top-0 z-30 flex border-b border-[var(--line)] bg-[var(--paper-2)]" style={{ height: HEADER }}>
            <div className="sticky left-0 z-10 flex-shrink-0 border-r border-[var(--line)] bg-[var(--paper-2)] px-3 py-3 text-xs font-medium text-[var(--ink-2)]" style={{ width: LABEL }}>
              {primary?.name ?? 'Name'}
            </div>
            <div className="relative flex-1" aria-hidden="true">
              {ticks.map((t) => (
                <div key={t.day} style={{ left: x(t.day) }} className={`absolute top-0 h-full whitespace-nowrap border-l pl-1.5 pt-3 text-xs ${t.major ? 'border-[var(--line-2)] font-medium text-[var(--ink)]' : 'border-[var(--line)] text-[var(--ink-2)]'}`}>
                  {t.label}
                </div>
              ))}
            </div>
          </div>

          {items.map((item) => {
            const i = item.index;
            const line = lines[i];
            if (!line) return null;
            const top = HEADER + i * ROW;
            if (line.kind === 'group') {
              return (
                <div key={`g-${line.id}`} style={{ top, height: ROW, width: LABEL + spanDays * ppd }} className="absolute left-0 flex items-center border-b border-[var(--line)] bg-[var(--paper-2)]">
                  <span className="sticky left-0 px-3 text-[13px] font-medium text-[var(--ink)]">{line.label || 'Empty'}</span>
                </div>
              );
            }
            const { row } = line;
            const own = bars.get(row.id) ?? null;
            const sum = line.hasChildren ? summary(row) : null;
            const bar = line.hasChildren ? (sum ?? own) : own;
            const drawn = bar ? shown(row.id, bar) : null;
            const tint = colors.row(row);
            const summaryBar = line.hasChildren;
            return (
              <div key={row.id} data-testid="timeline-row" style={{ top, height: ROW, width: LABEL + spanDays * ppd }} className="absolute left-0 flex border-b border-[var(--line)]">
                <div className="sticky left-0 z-20 flex flex-shrink-0 items-center gap-1 border-r border-[var(--line)] bg-[var(--paper)] pr-2 text-[13px] text-[var(--ink)]" style={{ width: LABEL, paddingLeft: 8 + line.depth * 16 }}>
                  {line.hasChildren ? (
                    <button type="button" aria-expanded={!line.collapsed} aria-label={line.collapsed ? 'Show sub-rows' : 'Hide sub-rows'} onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(row.id)) n.delete(row.id); else n.add(row.id); return n; })} className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded hover:bg-[var(--hover)]">
                      {line.collapsed ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  ) : (
                    <span className="inline-block w-5 flex-shrink-0" aria-hidden="true" />
                  )}
                  <button type="button" onClick={() => onExpand(row.id)} className="min-w-0 flex-1 truncate text-left hover:underline">
                    {label(row)}
                  </button>
                </div>
                <div className="relative flex-1">
                  {drawn ? (
                    summaryBar ? (
                      <div data-testid="timeline-summary" title={`${label(row)}: ${drawn.start} to ${drawn.end}`} style={{ left: x(drawn.start), width: (diffDays(drawn.start, drawn.end) + 1) * ppd, top: ROW / 2 - 4 }} className="absolute h-2 rounded-sm bg-[var(--ink-2)]" />
                    ) : (
                      <div
                        data-testid="timeline-bar"
                        style={{ left: x(drawn.start), width: Math.max(ppd, (diffDays(drawn.start, drawn.end) + 1) * ppd), top: 6, height: ROW - 12, ...(tint ?? { background: 'var(--tag-0-bg)', color: 'var(--tag-0-fg)' }) }}
                        className={`absolute flex items-center rounded-md border border-current ${live?.rowId === row.id ? 'opacity-80' : ''}`}
                      >
                        <span aria-hidden="true" onPointerDown={(e) => down(e, row.id, 'start')} onPointerMove={move} onPointerUp={up} className="h-full w-1.5 flex-shrink-0 cursor-ew-resize rounded-l-md bg-current opacity-40" />
                        <button
                          type="button"
                          aria-label={`${label(row)}, ${drawn.start} to ${drawn.end}`}
                          onPointerDown={(e) => down(e, row.id, 'move')}
                          onPointerMove={move}
                          onPointerUp={up}
                          onClick={() => !live && onExpand(row.id)}
                          onKeyDown={(e) => onBarKey(e, row.id)}
                          className="h-full min-w-0 flex-1 cursor-grab truncate px-1.5 text-left text-xs font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
                        >
                          {label(row)}
                        </button>
                        <span aria-hidden="true" onPointerDown={(e) => down(e, row.id, 'end')} onPointerMove={move} onPointerUp={up} className="h-full w-1.5 flex-shrink-0 cursor-ew-resize rounded-r-md bg-current opacity-40" />
                      </div>
                    )
                  ) : null}
                </div>
              </div>
            );
          })}

          <svg aria-hidden="true" width={spanDays * ppd} height={lines.length * ROW} style={{ left: LABEL, top: HEADER }} className="pointer-events-none absolute z-10">
            {arrows.map((a) => (
              <path key={a.id} d={a.d} fill="none" strokeWidth={1.5} className={a.broken ? 'stroke-[var(--color-danger-fg)]' : 'stroke-[var(--ink-2)]'} data-testid={a.broken ? 'dependency-broken' : 'dependency'} />
            ))}
          </svg>
          <div aria-hidden="true" data-testid="today-line" style={{ left: LABEL + x(today), top: HEADER, height: lines.length * ROW }} className="pointer-events-none absolute z-10 w-px border-l border-dashed border-[var(--ink-2)]" />
        </div>
      </div>
    </div>
  );
}
