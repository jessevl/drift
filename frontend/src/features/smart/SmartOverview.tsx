/**
 * @file SmartOverview.tsx
 * @description The smart folders overview at `/drive/smart`, opened from the Drive pane's one "Smart folders" row: the person's smart folders as cards (the glass icon, the rules as quiet chips, the live count and where the folder is placed: Rail, Today), then the built-in views, compact. Grid or list is one switch in the docked bar next to the one create button. Cards are links, and the usual item menu opens on right-click, a long press and the `…` button.
 *
 * The stored placements "Sidebar" and "Home" have no effect.
 * Used by: the `/drive/smart` route.
 */
import { useCallback, useMemo, useState } from 'react';
import { AppLink } from '@frameer/shell/AppLink';
import { countText } from '@/app/shell/statusText';
import { ItemGlyph } from '@/items/ItemGlyph';
import { itemHref } from '@/items/hrefs';
import { ItemMenuZone } from '@/items/ui/ItemMenuZone';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useSmartGalleryStore } from '@/stores/smartGalleryStore';
import { useSmartPrefsStore } from '@/stores/smartPrefsStore';
import { shownIn } from '@/stores/selectors/smart';
import { useStageText } from '@/stores/stageStatsStore';
import { smartChips } from './smartChips';
import { useSmartPlaced, type PlacedSmart } from './useSmartPlaced';
import { builtinHref } from './builtins';

type Display = 'grid' | 'list';
const DISPLAY_KEY = 'drift-smart-overview';

function readDisplay(): Display {
  try {
    return localStorage.getItem(DISPLAY_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function writeDisplay(display: Display): void {
  try {
    localStorage.setItem(DISPLAY_KEY, display);
  } catch {
    // Blocked storage only means the choice is not remembered.
  }
}

function Count({ placed }: { placed: PlacedSmart }) {
  if (placed.countLabel === undefined) return null;
  const attention = placed.style === 'attention';
  return (
    <span
      data-testid="smart-overview-count"
      className={attention ? 'inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--coral)] px-1.5 text-xs font-semibold tabular-nums text-[var(--color-button-primary-text)]' : 'text-xs tabular-nums text-[var(--ink-2)]'}
    >
      {placed.countLabel} {placed.total === 1 ? 'item' : 'items'}
    </span>
  );
}

function Chips({ chips }: { chips: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((chip, index) => (
        <span key={`${index}-${chip}`} className="rounded-md bg-[var(--paper-3)] px-1.5 py-0.5 text-xs text-[var(--ink-2)]">
          {chip}
        </span>
      ))}
    </span>
  );
}

const LINK = 'outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function SmartOverview() {
  const placed = useSmartPlaced('all');
  const byId = useItemsStore((s) => s.byId);
  const names = usePeopleStore((s) => s.names);
  const overrides = useSmartPrefsStore((s) => s.overrides);
  const hiddenBuiltins = useSmartPrefsStore((s) => s.hiddenBuiltins);
  const [display, setDisplay] = useState<Display>(readDisplay);
  const choose = useCallback((next: Display) => {
    writeDisplay(next);
    setDisplay(next);
  }, []);

  const tools = useMemo<StageTool[]>(
    () => [
      { id: 'smart-grid', label: 'Grid', line: 'allboards', section: 'Display', active: display === 'grid', onClick: () => choose('grid') },
      { id: 'smart-list', label: 'List', line: 'list', section: 'Display', active: display === 'list', onClick: () => choose('list') },
      { id: 'new', label: 'New smart folder', text: 'New smart folder', motion: 'new', line: 'new', onClick: () => useSmartGalleryStore.getState().show() },
    ],
    [display, choose],
  );
  useStageTools(tools);

  const own = placed.filter((p) => !p.entry.builtin);
  const builtIn = placed.filter((p) => p.entry.builtin);
  useStageText(countText(own.length + builtIn.length, 'smart folder', 'smart folders'));

  const prefs = useMemo(() => ({ overrides, hiddenBuiltins }), [overrides, hiddenBuiltins]);
  const sentenceNames = useMemo(() => ({ folder: (id: string) => (id === 'root' ? 'Drive' : (byId[id]?.name ?? '')), user: (id: string) => names[id] ?? '' }), [byId, names]);
  const placesOf = (p: PlacedSmart) => (['rail', 'today'] as const).filter((place) => shownIn(p.entry, place, prefs)).map((place) => (place === 'rail' ? 'Rail' : 'Today'));

  return (
    <section aria-label="Smart folders" {...stageScroll} className={`h-full overflow-y-auto ${STAGE_SCROLL}`} data-testid="smart-overview">
      <div className="flex flex-col gap-6 px-3.5 pb-24 pt-3.5 md:px-7 lg:pt-[26px]">
        <section aria-labelledby="smart-yours" className="flex flex-col gap-2.5">
          <h2 id="smart-yours" className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
            Yours
            <span className="rounded-full bg-[var(--paper-3)] px-1.5 py-px text-[11px] tabular-nums">{own.length}</span>
          </h2>
          <ul className={display === 'grid' ? 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'flex flex-col gap-2'}>
            {own.map((p) => {
              const item = p.entry.item;
              const places = placesOf(p);
              const body = (
                <AppLink
                  href={item ? itemHref(item.id) : builtinHref(p.entry.key)}
                  data-testid="smart-overview-card"
                  className={`flex min-w-0 gap-3 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-3.5 text-[var(--ink)] hover:bg-[var(--hover)] ${LINK} ${display === 'grid' ? 'flex-col' : 'items-center'}`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <ItemGlyph item={item ?? { type: 'smart', name: p.entry.name }} size="md" />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{p.entry.name}</span>
                  </span>
                  <Chips chips={smartChips(p.entry.doc, sentenceNames)} />
                  <span className={`flex items-center gap-2 text-xs text-[var(--ink-2)] ${display === 'list' ? 'ml-auto flex-none' : ''}`}>
                    <Count placed={p} />
                    {places.length > 0 ? <span data-testid="smart-overview-places">{places.join(' · ')}</span> : null}
                  </span>
                </AppLink>
              );
              return <li key={p.entry.key}>{item ? <ItemMenuZone item={item}>{body}</ItemMenuZone> : body}</li>;
            })}
            <li>
              <button
                type="button"
                onClick={() => useSmartGalleryStore.getState().show()}
                className={`flex h-full min-h-[88px] w-full flex-col items-start justify-center gap-0.5 rounded-[var(--radius-list)] border border-dashed border-[var(--line-2)] p-3.5 text-left hover:bg-[var(--hover)] ${LINK}`}
              >
                <span className="text-sm font-semibold text-[var(--ink)]">New smart folder</span>
                <span className="text-[13px] text-[var(--ink-2)]">Pick rules, it fills itself</span>
              </button>
            </li>
          </ul>
        </section>

        {builtIn.length > 0 ? (
          <section aria-labelledby="smart-builtin" className="flex flex-col gap-2.5">
            <h2 id="smart-builtin" className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
              Built in
            </h2>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {builtIn.map((p) => (
                <li key={p.entry.key}>
                  <AppLink
                    href={builtinHref(p.entry.key)}
                    data-testid="smart-overview-builtin"
                    className={`flex min-w-0 items-center gap-3 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] px-3 py-2 text-sm text-[var(--ink)] hover:bg-[var(--hover)] ${LINK}`}
                  >
                    <ItemGlyph item={{ type: 'smart', name: p.entry.name }} size="sm" />
                    <span className="min-w-0 flex-1 truncate font-medium">{p.entry.name}</span>
                    <Count placed={p} />
                  </AppLink>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </section>
  );
}
