/**
 * @file XlsxSheetBar.tsx
 * @description The spreadsheet's sheet bar as designed: the sheet tabs drawn as pills (xlsxSheets.css), All sheets (≡) at their left end, which lists every sheet with the current one checked and Add sheet, and the tab's own menu on a right click (or the Menu key, or a long press): Rename, Insert sheet, Delete sheet, Move left and right, and Drift's Turn into a base…, which opens Bases' import with that sheet chosen.
 *
 * The tabs are the editor's (BetterOffice 0.6.1 has no host API to list or open sheets): the bar reads them (`[role=tab]` under `xlsx-sheet-tabs`, their names and `aria-selected`) and opens a sheet by clicking its tab; the menu's actions are the editor's sheet commands, which act on the open sheet, so a right click opens that tab first. The editor's own tab menu is replaced.
 * Used by: XlsxPane.
 */
import { useEffect, useRef, useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { LineIcon } from '@frameer/icons/LineIcon';
import { useContextMenu } from '@frameer/components/ui/useContextMenu';
import type { ContextMenuItem } from '@frameer/components/ui/ContextMenuContent';
import { isTabularFile } from '@/items/registry';
import { useItemById } from '@/items/useItemById';
import { useImportRequestStore } from '@/stores/importRequestStore';
import './xlsxSheets.css';
import { XLSX_DOM, type XlsxStore } from '../boContract';

const TABS = XLSX_DOM.sheetTab;

interface Sheet {
  name: string;
  current: boolean;
}

function readSheets(root: HTMLElement): Sheet[] {
  return [...root.querySelectorAll<HTMLElement>(TABS)].map((tab) => ({ name: tab.textContent?.trim() ?? '', current: tab.getAttribute('aria-selected') === 'true' }));
}

function sameSheets(a: Sheet[], b: Sheet[]) {
  return a.length === b.length && a.every((sheet, index) => sheet.name === b[index]?.name && sheet.current === b[index]?.current);
}

function tabAt(root: HTMLElement | null, index: number) {
  return root?.querySelectorAll<HTMLElement>(TABS)[index] ?? null;
}

/** The editor's command state, kept current. */
function useEnabled(store: XlsxStore | null) {
  const [, bump] = useState(0);
  useEffect(() => store?.subscribe(() => bump((count) => count + 1)), [store]);
  return {
    left: store?.getState('moveSheet', { direction: 'left' }).enabled ?? false,
    right: store?.getState('moveSheet', { direction: 'right' }).enabled ?? false,
    remove: store?.getState('deleteSheet', null).enabled ?? false,
    rename: store?.getState('renameSheet', null).enabled ?? false,
  };
}

interface Props {
  store: XlsxStore | null;
  /** Adds a sheet after the open one (XlsxPane's addSheetAfter). */
  onAdd: () => void;
}

export function XlsxSheetBar({ store, onAdd }: Props) {
  const hostRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  // The sheet whose tab opened the menu (the tab is opened with it, but the list catches up a moment later).
  const menuSheet = useRef('');
  const enabled = useEnabled(store);
  const { id } = useParams({ strict: false });
  const item = useItemById(id);

  useEffect(() => {
    const root = hostRef.current?.closest<HTMLElement>('.drift-xlsx') ?? null;
    rootRef.current = root;
    if (!root) return undefined;
    const update = () => setSheets((old) => {
      const next = readSheets(root);
      return sameSheets(old, next) ? old : next;
    });
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-selected'] });
    return () => observer.disconnect();
  }, []);

  const exec = (run: () => unknown) => () => void run();
  const tabMenu = useContextMenu(
    () => {
      const sheet = menuSheet.current;
      const items: ContextMenuItem[] = [
        { id: 'rename', label: 'Rename', line: 'rename', disabled: !enabled.rename, onClick: exec(() => store?.execute('renameSheet', null)) },
        { id: 'insert', label: 'Insert sheet', line: 'plus', onClick: onAdd },
        { id: 'delete', label: 'Delete sheet', line: 'trash', variant: 'danger', disabled: !enabled.remove, onClick: exec(() => store?.execute('deleteSheet', null)) },
        { id: 'left', label: 'Move left', line: 'chevronleft', divider: true, disabled: !enabled.left, onClick: exec(() => store?.execute('moveSheet', { direction: 'left' })) },
        { id: 'right', label: 'Move right', line: 'chevronright', disabled: !enabled.right, onClick: exec(() => store?.execute('moveSheet', { direction: 'right' })) },
      ];
      if (item && sheet && isTabularFile(item)) {
        items.push({ id: 'base', label: 'Turn into a base…', line: 'bases', divider: true, onClick: () => useImportRequestStore.getState().open({ itemId: item.id, name: item.name, parent: item.parent, sheet }) });
      }
      return items;
    },
    { label: 'Sheet actions' },
  );
  const allMenu = useContextMenu(
    () => [
      ...sheets.map((sheet, index) => ({ id: `sheet-${index}`, label: sheet.name, checked: sheet.current, onClick: () => tabAt(rootRef.current, index)?.click() })),
      { id: 'add', label: 'Add sheet', line: 'plus' as const, divider: true, onClick: onAdd },
    ],
    { label: 'All sheets' },
  );

  // The tab's menu: a right click (or the Menu key) on a tab opens it and shows Drift's menu instead of the editor's.
  const openTabMenu = tabMenu.open;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const onContext = (event: MouseEvent) => {
      const tab = event.target instanceof Element ? event.target.closest<HTMLElement>(TABS) : null;
      if (!tab) return;
      event.preventDefault();
      event.stopPropagation();
      if (tab.getAttribute('aria-selected') !== 'true') tab.click();
      menuSheet.current = tab.textContent?.trim() ?? '';
      openTabMenu({ x: event.clientX, y: event.clientY }, tab);
    };
    const onKey = (event: KeyboardEvent) => {
      const tab = event.target instanceof Element ? event.target.closest<HTMLElement>(TABS) : null;
      if (!tab || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
      event.preventDefault();
      event.stopPropagation();
      menuSheet.current = tab.textContent?.trim() ?? '';
      openTabMenu(tab, tab);
    };
    root.addEventListener('contextmenu', onContext, true);
    root.addEventListener('keydown', onKey, true);
    return () => {
      root.removeEventListener('contextmenu', onContext, true);
      root.removeEventListener('keydown', onKey, true);
    };
  }, [openTabMenu]);

  return (
    <>
      <button
        ref={hostRef}
        type="button"
        aria-label="All sheets"
        title="All sheets"
        aria-haspopup="menu"
        aria-expanded={allMenu.isOpen}
        data-testid="xlsx-all-sheets"
        onClick={(event) => allMenu.open(event.currentTarget)}
        className="drift-xlsx-all-sheets absolute bottom-[5px] left-[6px] flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] outline-none hover:bg-[var(--paper-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        <LineIcon name="menu" size={16} inherit />
      </button>
      {allMenu.menu}
      {tabMenu.menu}
    </>
  );
}
