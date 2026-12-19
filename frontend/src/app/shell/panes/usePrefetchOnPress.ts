/**
 * @file usePrefetchOnPress.ts
 * @description A press on a link to a page in the Pages app (the tree, the home, a list) starts fetching the page's document at once: it travels while the app draws the page around it, instead of after the device's copy was read, so a page opened for the first time shows its text sooner. Only items that have a document are fetched; the press itself is left alone.
 * Used by: PagesPane.
 */
import { useEffect } from 'react';
import { docMergeOf } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';
import { syncEngine } from '@/sync/engine';
import { itemIdOfPath } from '../views';

export function usePrefetchOnPress(): void {
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const href = event.target.closest('a[href]')?.getAttribute('href');
      const id = href ? itemIdOfPath(href) : null;
      if (!id || id === itemIdOfPath(window.location.pathname)) return;
      const item = useItemsStore.getState().byId[id];
      if (item && docMergeOf(item.type) !== null) syncEngine.prefetchDoc(id);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, []);
}
