/**
 * @file BasesLanding.tsx
 * @description The Bases landing at `/bases`: the templates as cards, each filled by its clay object (a drawer for a blank base first, then a ledger for Budget tracker, a card file for CRM, a catalog, a reading list, a calendar) and a card for every base with its row count.
 * Used by: the `/bases` route.
 */
import { lazy, Suspense, useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Table2, Upload } from '@/items/icons/lucide';
import { toastError } from '@frameer/components';
import { ItemGlyph } from '@/items/ItemGlyph';
import { TemplateCards, type TemplateCard } from '@/items/ui/TemplateCards';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { relativeTime } from '@/lib/format';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT6 } from '@/lib/stageScroll';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { emptyBaseDoc } from '@/items/bases/types';
import { resolveSystemFolderId } from '@/app/shell/createActions';
import { useItemsStore } from '@/stores/itemsStore';
import { createLocalRow } from '@/sync/bases/baseRows';
import { baseRowCount, rowCountLabel } from './rowCount';
import { BASE_TEMPLATES, buildTemplate, type BaseTemplate } from './templates';
import { ItemMenuZone } from '@/items/ui/ItemMenuZone';

const ImportWizard = lazy(() => import('./transfer/ImportWizard').then((m) => ({ default: m.ImportWizard })));

// A blank base first, then the templates; each object is named after its template.
const BASE_CARDS: readonly TemplateCard[] = [
  { id: 'blank', object: 'blank', name: 'Blank base', description: 'A table with a Name field' },
  ...BASE_TEMPLATES.map((t) => ({ id: t.id, object: t.id, name: t.name, description: t.description })),
];

const CARD = 'flex h-full flex-col gap-2 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-3.5';

export function BasesLanding() {
  const navigate = useNavigate();
  const byId = useItemsStore((s) => s.byId);
  const bases = useMemo(
    () =>
      Object.values(byId)
        .filter((item) => item.type === 'base' && !item.hidden && !item.deleted)
        .sort((a, b) => b.updated.localeCompare(a.updated) || a.name.localeCompare(b.name)),
    [byId],
  );
  const [importing, setImporting] = useState(false);
  const folder = useMemo(() => Object.values(byId).find((item) => item.system === 'bases' && !item.deleted), [byId]);

  const create = useCallback(
    (template?: BaseTemplate) => {
      const built = template ? buildTemplate(template) : null;
      // The Bases folder can still be on its way from the first sync; a base made now waits for it instead of landing at the root.
      resolveSystemFolderId('bases')
        .then((parent) => useItemsStore.getState().createItem({ type: 'base', name: template?.name ?? 'Untitled base', parent, doc: built?.doc ?? emptyBaseDoc() }))
        .then(async (base) => {
          // The sample rows queue behind the base itself, so they reach the server after it exists.
          for (const cells of built?.rows ?? []) await createLocalRow(base.id, base.workspace, { cells });
          return navigate({ to: '/i/$id', params: { id: base.id } });
        })
        .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not make the base'));
    },
    [navigate],
  );

  const tools = useMemo<StageTool[]>(() => [{ id: 'new-base', label: 'New base', text: 'New base', motion: 'new', icon: Table2, desktopOnly: true, onClick: () => create() }], [create]);
  useStageTools(tools);

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`h-full overflow-y-auto px-4 pb-24 md:px-10 ${STAGE_SCROLL_PT6}`}>
      <TemplateCards
        set="bases"
        templates={BASE_CARDS}
        className="mb-8"
        onPick={(id) => create(BASE_TEMPLATES.find((t) => t.id === id))}
        action={
          <button
            type="button"
            data-testid="import-base"
            onClick={() => setImporting(true)}
            className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            Import a file
          </button>
        }
      />

      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Your bases</h2>
      {bases.length === 0 ? (
        <EmptyState kind="bases" testId="bases-empty" className="!py-8">
          No bases yet. Start one above.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3" aria-label="Bases">
          {bases.map((base) => (
            <li key={base.id}>
              <ItemMenuZone item={base}>
              <Link to="/i/$id" params={{ id: base.id }} className={`${CARD} hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none`}>
                <ItemGlyph item={base} size="md" />
                <span className="text-sm font-medium text-[var(--ink)]">{base.name.replace(/\.dbase$/i, '')}</span>
                <span className="text-xs text-[var(--ink-2)]">{rowCountLabel(baseRowCount(base))}</span>
                <span data-testid="item-time" className="mt-auto text-xs text-[var(--ink-2)]">Edited {relativeTime(base.updated)}</span>
              </Link>
              </ItemMenuZone>
            </li>
          ))}
        </ul>
      )}
      {importing ? (
        <Suspense fallback={null}>
          <ImportWizard target={{ parent: folder?.id ?? '' }} onClose={() => setImporting(false)} onImported={(id) => void navigate({ to: '/i/$id', params: { id } })} />
        </Suspense>
      ) : null}
    </section>
  );
}
