/**
 * @file PagesLanding.tsx
 * @description The Pages home at `/pages`, headed by the docked bar (its title is the section's heading; New page is a bar tool): the Today journal card (streak and the past week), the templates as clay stationery (one card each, the object filling it), and the four most recent pages as cards (a quiet tinted header with the page's icon, or its cover) with who edited them last; "Show all" lists the rest.
 * Based on planneer@a73f6b2:frontend/src/views/PagesView.tsx
 *
 * New pages go to the Pages system folder. Opening a page goes through `/i/<id>`.
 * Used by: the `/pages` route.
 */
import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Plus } from '@/items/icons/lucide';
import { toastError } from '@frameer/components';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { resolveSystemFolderId } from '@/app/shell/createActions';
import { useItemsStore } from '@/stores/itemsStore';
import { useRenameStore } from '@/stores/renameStore';
import { documentOf, PAGE_TEMPLATES, type PageTemplate } from './templates';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT6 } from '@/lib/stageScroll';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { ItemMenuZone } from '@/items/ui/ItemMenuZone';
import { JournalCard } from './JournalCard';
import { journalNameOf } from './journal';
import { RecentPageCard } from './RecentPageCard';
import { TemplateCards, type TemplateCard } from '@/items/ui/TemplateCards';
import { entryDays, lastEntryDay } from '@/items/streak';

// The templates' objects are named after what they are: a project is a plan on squared paper, a review the weekly planner.
const PAGE_OBJECT: Readonly<Record<string, string>> = { blank: 'blank', meeting: 'meeting', project: 'plan', review: 'weekly', reading: 'reading' };
const PAGE_CARDS: readonly TemplateCard[] = PAGE_TEMPLATES.map((t) => ({ id: t.id, object: PAGE_OBJECT[t.id] ?? 'blank', name: t.name, description: t.description }));

/** One row of the four-column grid; "Show all" lists the rest. */
const RECENT_LIMIT = 4;
const ALL_LIMIT = 48;

export function PagesLanding() {
  const navigate = useNavigate();
  const byId = useItemsStore((s) => s.byId);
  const [showAll, setShowAll] = useState(false);
  const pages = useMemo(
    () =>
      Object.values(byId)
        .filter((item) => item.type === 'page' && !item.hidden && !item.deleted)
        // Recent to the minute, then by name: pages made together (the starter pages) keep one order from load to load.
        .sort((a, b) => b.updated.slice(0, 16).localeCompare(a.updated.slice(0, 16)) || a.name.localeCompare(b.name)),
    [byId],
  );
  const shown = useMemo(() => pages.slice(0, showAll ? ALL_LIMIT : RECENT_LIMIT), [pages, showAll]);

  // The journal: the pages named by day inside the Journal folder.
  const journal = useMemo(() => {
    const folder = Object.values(byId).find((item) => item.system === 'journal' && !item.deleted);
    const entries = folder ? pages.filter((page) => page.parent === folder.id) : [];
    const days = entryDays(entries.map((page) => page.name));
    const latest = lastEntryDay(days);
    const lastPage = latest ? entries.find((page) => page.name.startsWith(latest)) : undefined;
    return { days, lastExcerpt: lastPage?.excerpt.trim().slice(0, 60) ?? '' };
  }, [byId, pages]);

  const create = useCallback(
    (template: PageTemplate) => {
      // The Pages folder can still be on its way from the first sync; wait for it instead of landing at the root.
      resolveSystemFolderId('pages')
        .then((parent) => useItemsStore.getState().createItem({ type: 'page', name: template.title, parent, doc: template.lines.length > 0 ? documentOf(template.lines) : undefined }))
        .then((page) => {
          void navigate({ to: '/i/$id', params: { id: page.id } });
          // A blank page opens with the caret in its title; a template keeps its own title.
          if (template.lines.length === 0) useRenameStore.getState().start(page.id, 'stage');
        })
        .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not make the page'));
    },
    [navigate],
  );

  const blank = PAGE_TEMPLATES[0];

  const addOpen = useCreateSheetStore((s) => s.open);
  // The chevron opens the add menu (where, then what), as the Drive's New does.
  const tools = useMemo<StageTool[]>(
    () => (blank ? [{ id: 'new-page', label: 'New page', text: 'New page', motion: 'new', icon: Plus, desktopOnly: true, onClick: () => create(blank), split: { label: 'More create options', onClick: (anchor) => useCreateSheetStore.getState().show({ anchor }), open: addOpen } }] : []),
    [blank, create, addOpen],
  );
  useStageTools(tools);

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`flex h-full flex-col gap-6 overflow-y-auto px-4 md:px-9 md:pb-24 ${STAGE_SCROLL_PT6}`}>
      <JournalCard days={journal.days} lastExcerpt={journal.lastExcerpt} today={journalNameOf()} />
      <TemplateCards
        set="pages"
        templates={PAGE_CARDS}
        onPick={(id) => {
          const template = PAGE_TEMPLATES.find((t) => t.id === id);
          if (template) create(template);
        }}
      />

      <section aria-labelledby="pages-recent" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="pages-recent" className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
            Recent
          </h2>
          {pages.length > RECENT_LIMIT ? (
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() => setShowAll((on) => !on)}
              className="rounded text-[12.5px] font-medium text-[var(--coral-ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] max-md:h-11"
            >
              {showAll ? 'Show fewer' : `Show all ${pages.length}`}
            </button>
          ) : null}
        </div>
        {shown.length === 0 ? (
          <EmptyState kind="pages" testId="pages-empty" className="!py-8">
            No pages yet. Start one above.
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Recent pages">
            {shown.map((page) => (
              <li key={page.id}>
                <ItemMenuZone item={page}>
                  <RecentPageCard page={page} />
                </ItemMenuZone>
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
