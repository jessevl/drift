/**
 * @file PaneHeadings.tsx
 * @description Each pane's heading: the view's name and the pane's "+" (New folder, Upload photos, New page, New task list, New whiteboard, New base; Settings has none), as Frameer's PaneHeading, with the sync dot after the name while the pane docks. The frame draws it in line with the docked bar, at the top of the docked or the floating pane, so the panes draw no heading of their own.
 * Why one table: the heading is the same row in every pane and only its name and action differ, so they are data next to the panes rather than a copy in each.
 * Used by: the app shell (AppFrame's `paneHeading`).
 */
import { PaneHeading } from '@frameer/shell/AppFrame';
import { Plus } from '@/items/icons/lucide';
import { AppSyncDot } from '@/sync/AppSyncDot';
import { createMenu, mainActionOf, type CreateMenuEntry } from '../createActions';
import { useCreate } from '../useCreate';
import { getView, type ViewId } from '../views';

/** The pane's "+": its label, and the entry it runs (left out: the view's main action, as the docked bar's add button). */
interface PaneAdd {
  label: string;
  entry?: () => CreateMenuEntry;
}

const ADD: Record<ViewId, PaneAdd | null> = {
  drive: { label: 'New folder' },
  photos: { label: 'Upload photos' },
  pages: { label: 'New page' },
  // The Tasks view's main action is a task; the pane's "+" makes a list.
  tasks: { label: 'New task list', entry: () => createMenu().find((entry) => entry.type === 'tasks') ?? mainActionOf('tasks') },
  whiteboards: { label: 'New whiteboard' },
  bases: { label: 'New base' },
  settings: null,
};

function PaneAddButton({ add }: { add: PaneAdd }) {
  const { run, runMain } = useCreate();
  return (
    <button
      type="button"
      onClick={() => void (add.entry ? run(add.entry()) : runMain())}
      aria-label={add.label}
      className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
    >
      <Plus className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}

/** The heading of a view's pane. */
/** `docked` puts the sync dot after the name (the docked bar then has none: its breadcrumb starts below the view). */
export function ViewPaneHeading({ view, docked }: { view: ViewId; docked: boolean }) {
  const add = ADD[view];
  return <PaneHeading title={getView(view).label} status={docked ? <AppSyncDot /> : undefined} actions={add ? <PaneAddButton add={add} /> : null} />;
}
