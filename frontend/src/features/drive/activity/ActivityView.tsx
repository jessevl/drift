/**
 * @file ActivityView.tsx
 * @description The workspace activity view (`/drive/activity`): everything people did, newest first, grouped by day, with bursts folded into one row ("You added 3 pages") that shows thumbnails of what was touched and an Undo where the action can be put back, filterable by action and by person.
 * Based on docs/api/home.md (the workspace activity feed)
 *
 * Used by: the `/drive/activity` route.
 */
import { useEffect, useMemo, useState } from 'react';
import { countText } from '@/app/shell/statusText';
import { useStageText } from '@/stores/stageStatsStore';
import dayjs from 'dayjs';
import { ChevronDown } from '@/items/icons/lucide';
import { fetchWorkspaceActivity, type ActivityAction, type ActivityEntry, type ActivityFilters } from '@/api/homeApi';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { usePeopleStore } from '@/stores/peopleStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';
import { groupActivity, type ActivityGroup } from '@/stores/selectors/activityGroups';
import { ActivityGroupRow } from './ActivityGroupRow';

const ACTIONS: Array<{ id: ActivityAction; label: string }> = [
  { id: 'created', label: 'Created' },
  { id: 'versioned', label: 'New versions' },
  { id: 'renamed', label: 'Renamed' },
  { id: 'moved', label: 'Moved' },
  { id: 'deleted', label: 'Deleted' },
  { id: 'restored', label: 'Restored' },
  { id: 'edited', label: 'Edited' },
];
const CHIP =
  'flex h-9 items-center gap-2 rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const PAGE = 30;

function toggled<T>(list: readonly T[] | undefined, value: T): T[] {
  const current = list ?? [];
  return current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
}

/** "Today", "Yesterday" or the date, for the day heading of an entry. */
function dayLabel(created: string): string {
  const day = dayjs(created.replace(' ', 'T'));
  if (day.isSame(dayjs(), 'day')) return 'Today';
  if (day.isSame(dayjs().subtract(1, 'day'), 'day')) return 'Yesterday';
  return day.format('dddd D MMMM');
}

export function ActivityView() {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const names = usePeopleStore((s) => s.names);
  const [filters, setFilters] = useState<ActivityFilters>({});
  const [open, setOpen] = useState<{ chip: 'actions' | 'actors'; anchor: PanelAnchor } | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; entries: ActivityEntry[]; next: string | null; failed: boolean } | null>(null);
  const [more, setMore] = useState(false);

  const key = `${workspace ?? ''}:${JSON.stringify(filters)}`;
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    fetchWorkspaceActivity(workspace, PAGE, undefined, filters).then(
      (page) => live && setLoaded({ key, entries: page.items, next: page.nextCursor, failed: false }),
      () => live && setLoaded({ key, entries: [], next: null, failed: true }),
    );
    return () => {
      live = false;
    };
    // `key` carries the workspace and the filters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const shown = loaded?.key === key ? loaded : null;
  const days = useMemo(() => groupByDay(groupActivity(shown?.entries ?? [])), [shown?.entries]);
  useStageText(shown && !shown.failed ? countText(shown.entries.length, 'event', 'events', shown.next !== null) : null);
  const showMore = async () => {
    if (!workspace || !shown?.next) return;
    setMore(true);
    try {
      const page = await fetchWorkspaceActivity(workspace, PAGE, shown.next, filters);
      setLoaded({ key, entries: [...shown.entries, ...page.items], next: page.nextCursor, failed: false });
    } catch {
      setLoaded({ ...shown, failed: true });
    } finally {
      setMore(false);
    }
  };

  const menus: Record<'actions' | 'actors', MenuEntry[]> = {
    actions: ACTIONS.map((a) => ({ id: a.id, label: a.label, checked: filters.actions?.includes(a.id) ?? false, onSelect: () => setFilters({ ...filters, actions: toggled(filters.actions, a.id) }) })),
    actors: Object.entries(names).map(([id, name]) => ({ id, label: name, checked: filters.actors?.includes(id) ?? false, onSelect: () => setFilters({ ...filters, actors: toggled(filters.actors, id) }) })),
  };
  const chips = [
    { id: 'actions' as const, label: 'Action', value: filters.actions?.length ? `${filters.actions.length}` : null },
    { id: 'actors' as const, label: 'People', value: filters.actors?.length ? filters.actors.map((id) => names[id] ?? 'Someone').join(', ') : null },
  ];

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`h-full overflow-y-auto ${STAGE_SCROLL}`}>
      <div className="flex flex-col gap-3 px-[18px] pb-3 pt-3.5">
        <div>
          <h1 id="stage-title" className="text-[22px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--ink)] md:text-[28px]">
            Activity
          </h1>
          <p className="text-[12.5px] text-[var(--ink-2)]">What people did in this workspace, newest first.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-haspopup="menu"
              aria-expanded={open?.chip === chip.id}
              onClick={(event) => setOpen({ chip: chip.id, anchor: anchorOf(event.currentTarget) })}
              className={`${CHIP} ${chip.value ? '!border-[var(--coral-line)] bg-[var(--coral-soft)]' : ''}`}
            >
              <span className="max-w-[200px] truncate">{chip.value ? `${chip.label}: ${chip.value}` : chip.label}</span>
              <ChevronDown className="h-[13px] w-[13px] text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
      <div className="px-[18px] pb-28">
        {shown === null ? (
          <p role="status" aria-busy="true" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Loading…
          </p>
        ) : shown.failed && shown.entries.length === 0 ? (
          <p role="alert" className="px-6 py-16 text-center text-sm text-[var(--ink-2)]">
            Could not load the activity.
          </p>
        ) : shown.entries.length === 0 ? (
          <EmptyState kind="activity" testId="activity-empty">
            Nothing matches. Changes people make show up here.
          </EmptyState>
        ) : (
          <>
            {days.map(({ day, groups }) => (
              <div key={`${day}-${groups[0]?.id}`} className="mb-4">
                <h2 className="pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{day}</h2>
                <ul aria-label={day} className="overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
                  {groups.map((group) => (
                    <ActivityGroupRow key={group.id} group={group} />
                  ))}
                </ul>
              </div>
            ))}
            {shown.next ? (
              <button type="button" onClick={() => void showMore()} disabled={more} className={`${CHIP} mx-auto disabled:opacity-50`}>
                {more ? 'Loading…' : 'Show older'}
              </button>
            ) : null}
          </>
        )}
      </div>
      {open ? (
        <FloatingPanel anchor={open.anchor} onClose={() => setOpen(null)} label={`${open.chip === 'actions' ? 'Action' : 'People'} filter`} role="menu" className="max-h-[320px] overflow-y-auto">
          <MenuList entries={menus[open.chip]} onDone={() => setOpen(null)} />
        </FloatingPanel>
      ) : null}
    </section>
  );
}

/** Consecutive groups of one day, in feed order. */
function groupByDay(groups: readonly ActivityGroup[]): Array<{ day: string; groups: ActivityGroup[] }> {
  const days: Array<{ day: string; groups: ActivityGroup[] }> = [];
  for (const group of groups) {
    const day = dayLabel(group.created);
    const last = days.at(-1);
    if (last?.day === day) last.groups.push(group);
    else days.push({ day, groups: [group] });
  }
  return days;
}
