/**
 * @file PaneParts.tsx
 * @description The building blocks every pane shares: the frame (the rows in a scroll box, and a footer), section kickers (with an optional action beside them), flat link rows with counts, and the row icon. The pane's heading is drawn by the frame (PaneHeadings).
 * Based on planneer@a73f6b2:frontend/src/components/layout/SidebarHeader.tsx and TreeSection.tsx (the section frame)
 *
 * Spacing: 10/10/12 px padding, kickers with 16 px above them.
 * Used by: the Drive, Pages, Tasks, Whiteboards and Settings panes.
 */
import type { ReactNode } from 'react';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { EmptyState, type EmptyKind } from '@frameer/components/ui/EmptyState';
import { Tree } from '../tree/Tree';
import type { TreeRowData } from '../tree/treeKeys';

/** The pane's frame: its rows in a scroll box, and a footer under them. The heading (the view's name and "+") is not here: the frame draws it in line with the docked bar (PaneHeadings). */
export function PaneFrame({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex h-full w-full flex-col px-2.5 pb-3 pt-2.5 [--icon-bg:var(--paper-2)]" data-testid="pane">
      {/* The negative margin gives focus rings room inside the scroll box. */}
      <div className="-mx-2.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 py-0.5">{children}</div>
      {footer ? <div className="flex-shrink-0 px-2 pb-0.5 pt-3">{footer}</div> : null}
    </div>
  );
}

/** An uppercase kicker with its content. A heading, so screen readers can jump between sections. */
export function PaneSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5" aria-label={title}>
      <div className="flex items-center pb-1.5 pt-4">
        <h3 className="flex-1 px-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A small fixed list of links (Recent, Starred, filters), as a tree so arrow keys work the same everywhere. */
export function LinkList({ label, rows }: { label: string; rows: TreeRowData[] }) {
  return <Tree label={label} rows={rows} />;
}

/** The Drift line icon of a pane link (its row is the `icon-hv` scope that moves it). */
export function PaneIcon({ name }: { name: LineName }) {
  return <LineIcon name={name} size={18} className="flex-shrink-0" />;
}

/** What a pane section says when it has nothing: the compact empty state, with the picture of the section. */
export function EmptyNote({ children, kind = 'folder' }: { children: ReactNode; kind?: EmptyKind }) {
  return (
    <EmptyState kind={kind} size="compact" className="mx-1 !px-2.5 !py-2">
      {children}
    </EmptyState>
  );
}
