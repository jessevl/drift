/**
 * @file WhiteboardsLanding.tsx
 * @description The Whiteboards page at `/whiteboards`: a title, a "New whiteboard" split button (Blank, or from a template) in the docked bar, the templates as cards, each filled by its clay object (Blank first, an easel), and a grid of the boards edited most recently, each a card with its thumbnail (the purple glyph on paper while it has none) and a "Folder · time" line. New boards go to the Whiteboards folder and open.
 * Based on `docs/design/README.md` (Whiteboards) and planneer@a73f6b2:frontend/src/views/PagesView.tsx (the landing structure)
 *
 * This file must not import Excalidraw: the page is part of the main bundle. A template's scene is expanded by
 * `templates/instantiate`, loaded only when a template is chosen.
 * Used by: the `/whiteboards` route.
 */
import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Plus, Presentation } from '@/items/icons/lucide';
import { toastError } from '@frameer/components';
import { resolveSystemFolderId } from '@/app/shell/createActions';
import { useThumbUrl } from '@/items/children/useThumbUrl';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import type { PanelAnchor } from '@/items/ui/anchor';
import { ItemName } from '@/items/ui/ItemName';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { relativeTime } from '@/lib/format';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT6 } from '@/lib/stageScroll';
import { useStageTools, type StageTool } from '@frameer/shell/stageTools';
import { useItemsStore } from '@/stores/itemsStore';
import { TEMPLATES, type WhiteboardTemplate } from './templates';
import { TemplateCards, type TemplateCard } from '@/items/ui/TemplateCards';
import { ItemMenuZone } from '@/items/ui/ItemMenuZone';

// The templates' objects are named after what they are, not the template ids.
const BOARD_OBJECT: Readonly<Record<string, string>> = { blank: 'blank', 'mood-board': 'mood', flowchart: 'flow', kanban: 'kanban', 'mind-map': 'mind', retrospective: 'retro' };
const BOARD_CARDS: readonly TemplateCard[] = TEMPLATES.map((t) => ({ id: t.id, object: BOARD_OBJECT[t.id] ?? 'blank', name: t.name, description: t.description }));

const RECENT_LIMIT = 24;

const kicker = 'mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]';
const card = 'overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

function BoardCard({ board, folder }: { board: Item; folder: string }) {
  const thumbnail = useThumbUrl(board);
  return (
    <Link to="/i/$id" params={{ id: board.id }} data-testid="board-card" className={`${card} flex flex-col hover:bg-[var(--hover)]`}>
      <div className="flex h-[136px] items-center justify-center overflow-hidden border-b border-[var(--line)] bg-[var(--paper-2)]">
        {thumbnail ? <img src={thumbnail} alt="" data-testid="board-thumbnail" className="h-full w-full object-contain" /> : <ItemGlyph item={board} size="lg" />}
      </div>
      <div className="flex flex-col gap-1 px-3 py-2.5">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-medium text-[var(--ink)]">
          <Presentation className="h-4 w-4 flex-shrink-0 text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
          <ItemName name={board.name} type={board.type} />
        </h3>
        <p className="truncate text-[12.5px] text-[var(--ink-2)]">
          {folder} · <span data-testid="item-time">{relativeTime(board.updated)}</span>
        </p>
      </div>
    </Link>
  );
}

export function WhiteboardsLanding() {
  const navigate = useNavigate();
  const byId = useItemsStore((s) => s.byId);
  const [menu, setMenu] = useState<PanelAnchor | null>(null);
  const boards = useMemo(
    () =>
      Object.values(byId)
        .filter((item) => item.type === 'whiteboard' && !item.hidden && !item.deleted)
        // Recent to the minute, then by name: boards made together keep one order from load to load.
        .sort((a, b) => b.updated.slice(0, 16).localeCompare(a.updated.slice(0, 16)) || a.name.localeCompare(b.name))
        .slice(0, RECENT_LIMIT),
    [byId],
  );
  const folderName = (board: Item): string => (board.parent === '' ? 'Drive' : (byId[board.parent]?.name ?? 'Drive'));

  const create = useCallback(
    async (template: WhiteboardTemplate) => {
      try {
        // The expanding needs Excalidraw; the blank board does not.
        const doc = template.id === 'blank' ? undefined : await (await import('./templates/instantiate')).documentForTemplate(template);
        const parent = await resolveSystemFolderId('whiteboards');
        const board = await useItemsStore.getState().createItem({ type: 'whiteboard', name: template.id === 'blank' ? 'Untitled board' : template.name, parent, doc });
        await navigate({ to: '/i/$id', params: { id: board.id } });
      } catch (error) {
        toastError(error instanceof Error ? error.message : 'Could not make the whiteboard');
      }
    },
    [navigate],
  );

  const blank = TEMPLATES[0];
  const tools = useMemo<StageTool[]>(
    () =>
      blank
        ? [{ id: 'new-whiteboard', label: 'New whiteboard', text: 'New whiteboard', motion: 'new', icon: Plus, desktopOnly: true, onClick: () => void create(blank), split: { label: 'New whiteboard from a template', onClick: setMenu, open: menu !== null } }]
        : [],
    [blank, create, menu],
  );
  useStageTools(tools);

  const entries: MenuEntry[] = TEMPLATES.map((template) => ({ id: template.id, label: template.id === 'blank' ? 'Blank' : template.name, divider: template.id === 'mood-board', onSelect: () => void create(template) }));

  return (
    <section aria-labelledby="stage-title" {...stageScroll} className={`h-full overflow-y-auto px-4 pb-24 md:px-10 ${STAGE_SCROLL_PT6}`}>
      <TemplateCards
        set="boards"
        templates={BOARD_CARDS}
        className="mb-8"
        onPick={(id) => {
          const template = TEMPLATES.find((t) => t.id === id);
          if (template) void create(template);
        }}
      />

      <h2 className={kicker}>Recent boards</h2>
      {boards.length === 0 ? (
        <EmptyState kind="whiteboards" testId="whiteboards-empty" className="!py-8">
          No whiteboards yet. Start one from a template above.
        </EmptyState>
      ) : (
        <ul aria-label="Recent whiteboards" className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-3">
          {boards.map((board) => (
            <li key={board.id}>
              <ItemMenuZone item={board}>
                <BoardCard board={board} folder={folderName(board)} />
              </ItemMenuZone>
            </li>
          ))}
        </ul>
      )}

      {menu ? (
        <FloatingPanel anchor={menu} onClose={() => setMenu(null)} label="New whiteboard" role="menu">
          <MenuList entries={entries} onDone={() => setMenu(null)} />
        </FloatingPanel>
      ) : null}
    </section>
  );
}
