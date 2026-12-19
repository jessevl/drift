/**
 * @file useOutline.ts
 * @description Loads the outline of a presentation or text document from the server once per version of the file.
 * Used by: SlidesViewer, OdtViewer.
 */
import { useEffect, useState } from 'react';
import { fetchOutline, type Outline } from '@/api/previewApi';

export type OutlineState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; outline: Outline };

/** `enabled` false skips the request (a viewer that shows the file's thumbnail instead). */
export function useOutline(itemId: string, sha: string, enabled = true): OutlineState {
  const [state, setState] = useState<{ key: string; value: Outline | 'error' } | null>(null);
  const key = `${itemId}:${sha}`;

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fetchOutline(itemId).then(
      (outline) => live && setState({ key, value: outline }),
      () => live && setState({ key, value: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [itemId, key, enabled]);

  if (state?.key !== key) return { status: 'loading' };
  return state.value === 'error' ? { status: 'error' } : { status: 'ready', outline: state.value };
}
