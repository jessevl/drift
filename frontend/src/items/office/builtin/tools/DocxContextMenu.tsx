/**
 * @file DocxContextMenu.tsx
 * @description The Word text's right-click menu as designed, on Drift's menu: Cut, Copy, Paste, Paste as plain text, Delete and Select all, then Comment and Link. A right click (or the Menu key, or Shift+F10) in the document opens it at the pointer instead of the editor's own menu; the header and footer editor keeps its own. The entries run the editor's commands (Delete is the key, Comment the row's popover; docxKeys).
 * Used by: DocxPane.
 */
import { useEffect } from 'react';
import type { DocxEditorRef } from '@betteroffice/docx-react';
import { useContextMenu } from '@frameer/components/ui/useContextMenu';
import type { ContextMenuItem } from '@frameer/components/ui/ContextMenuContent';
import { pressDelete, openComment } from './docxKeys';
import { MOD } from './menuKit';
import { DOCX_DOM, type DocxStore } from '../boContract';

/** Where a right click belongs to the document (not the header and footer editor, a field or Drift's own surfaces). */
function inDocument(target: EventTarget | null): target is Element {
  return target instanceof Element && target.closest(DOCX_DOM.pages) !== null && target.closest(`${DOCX_DOM.headerFooterEditor}, input, textarea`) === null;
}

export function DocxContextMenu({ store, api, editable }: { store: DocxStore | null; api: DocxEditorRef | null; editable: boolean }) {
  const menu = useContextMenu(() => {
    if (!store) return [];
    const on = (id: 'cut' | 'copy' | 'paste' | 'pasteAsPlainText' | 'selectAll' | 'insertLink') => store.getState(id).enabled;
    const run = (id: 'cut' | 'copy' | 'paste' | 'pasteAsPlainText' | 'selectAll' | 'insertLink') => () => void store.execute(id, null);
    const items: ContextMenuItem[] = [
      { id: 'cut', label: 'Cut', line: 'cut', hint: `${MOD} X`, disabled: !editable || !on('cut'), onClick: run('cut') },
      { id: 'copy', label: 'Copy', line: 'clipboard', hint: `${MOD} C`, disabled: !on('copy'), onClick: run('copy') },
      { id: 'paste', label: 'Paste', line: 'paste', hint: `${MOD} V`, disabled: !editable || !on('paste'), onClick: run('paste') },
      { id: 'plain', label: 'Paste as plain text', line: 'pasteplain', hint: `${MOD} ⇧ V`, disabled: !editable || !on('pasteAsPlainText'), onClick: run('pasteAsPlainText') },
      { id: 'delete', label: 'Delete', line: 'trash', hint: 'Del', disabled: !editable, onClick: () => pressDelete(api) },
      { id: 'all', label: 'Select all', line: 'select', hint: `${MOD} A`, disabled: !on('selectAll'), onClick: run('selectAll') },
      { id: 'comment', label: 'Comment', line: 'comment', hint: `${MOD} Alt M`, divider: true, disabled: !editable, onClick: openComment },
      { id: 'link', label: 'Link', line: 'link', hint: `${MOD} K`, disabled: !editable || !on('insertLink'), onClick: run('insertLink') },
    ];
    return items;
  }, { label: 'Text actions' });

  const open = menu.open;
  useEffect(() => {
    const onContext = (event: MouseEvent) => {
      if (!inDocument(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      open({ x: event.clientX, y: event.clientY }, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
      const caret = document.querySelector(DOCX_DOM.textInput);
      if (!caret || document.activeElement !== caret) return;
      event.preventDefault();
      event.stopPropagation();
      open(caret, caret instanceof HTMLElement ? caret : null);
    };
    window.addEventListener('contextmenu', onContext, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('contextmenu', onContext, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return <>{menu.menu}</>;
}
