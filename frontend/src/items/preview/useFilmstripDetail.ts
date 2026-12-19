/**
 * @file useFilmstripDetail.ts
 * @description Lets a viewer add a few words to Quick Look's count under the filmstrip ("6 of 12 · Page 1 of 4"); cleared when the viewer goes away. Outside Quick Look the text is simply never shown.
 * Used by: the PDF and comic viewers.
 */
import { useEffect } from 'react';
import { useQuickLookStore } from '@/stores/quickLookStore';

export function useFilmstripDetail(text: string | null): void {
  useEffect(() => {
    useQuickLookStore.getState().setDetail(text);
    return () => useQuickLookStore.getState().setDetail(null);
  }, [text]);
}
