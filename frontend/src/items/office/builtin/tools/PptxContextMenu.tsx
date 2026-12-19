/**
 * @file PptxContextMenu.tsx
 * @description The right-click menu of an object on a slide, as designed, on Drift's menu: Cut, Copy, Paste, Paste as plain text and Delete, then Arrange (to front, forward, backward, to back). A right click on the slide while an object is selected (or the Menu key, or Shift+F10) opens it at the pointer instead of the editor's own menu; anywhere else the editor's menu stays. The entries run the editor's commands.
 * Used by: PptxPane.
 */
import { useEffect, type RefObject } from 'react';
import { useContextMenu } from '@frameer/components/ui/useContextMenu';
import type { ContextMenuItem } from '@frameer/components/ui/ContextMenuContent';
import { MOD } from './menuKit';
import { ORDER } from './pptxShapes';
import { PPTX_DOM, type PptxStore } from '../boContract';

type Clip = 'cut' | 'copy' | 'paste' | 'pasteAsPlainText';

export function PptxContextMenu({ rootRef, store }: { rootRef: RefObject<HTMLElement | null>; store: PptxStore | null }) {
  const menu = useContextMenu(() => {
    if (!store) return [];
    const on = (id: Clip) => store.getState(id).enabled;
    const run = (id: Clip) => () => void store.execute(id, null);
    const items: ContextMenuItem[] = [
      { id: 'cut', label: 'Cut', line: 'cut', hint: `${MOD} X`, disabled: !on('cut'), onClick: run('cut') },
      { id: 'copy', label: 'Copy', line: 'clipboard', hint: `${MOD} C`, disabled: !on('copy'), onClick: run('copy') },
      { id: 'paste', label: 'Paste', line: 'paste', hint: `${MOD} V`, disabled: !on('paste'), onClick: run('paste') },
      { id: 'plain', label: 'Paste as plain text', line: 'pasteplain', hint: `${MOD} ⇧ V`, disabled: !on('pasteAsPlainText'), onClick: run('pasteAsPlainText') },
      { id: 'delete', label: 'Delete', line: 'trash', hint: 'Del', disabled: !store.getState('deleteObject').enabled, onClick: () => void store.execute('deleteObject', null) },
      {
        id: 'arrange',
        label: 'Arrange',
        line: 'toup',
        divider: true,
        onClick: () => undefined,
        children: ORDER.map((entry) => ({ id: entry.value, label: entry.label, line: entry.icon, hint: entry.keys, disabled: !store.getState('zOrder', { value: entry.value }).enabled, onClick: () => void store.execute('zOrder', { value: entry.value }) })),
      },
    ];
    return items;
  }, { label: 'Object actions' });

  const open = menu.open;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !store) return undefined;
    const selected = () => store.getState('deleteObject').enabled;
    const onContext = (event: MouseEvent) => {
      const slide = event.target instanceof Element ? event.target.closest(PPTX_DOM.slide) : null;
      if (!slide || !selected()) return;
      event.preventDefault();
      event.stopPropagation();
      open({ x: event.clientX, y: event.clientY }, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (!(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) || !selected()) return;
      const slide = root.querySelector(PPTX_DOM.slide);
      if (!slide || !slide.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      open(slide, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    };
    root.addEventListener('contextmenu', onContext, true);
    root.addEventListener('keydown', onKey, true);
    return () => {
      root.removeEventListener('contextmenu', onContext, true);
      root.removeEventListener('keydown', onKey, true);
    };
  }, [rootRef, store, open]);

  return <>{menu.menu}</>;
}
