/**
 * @file useInfoNameContext.ts
 * @description Which names the Info pane shows with their extension: only Drive's file views do. Pages, Tasks, Photos and every other app view read the plain name ("Quotes", not "Quotes.dpage"), also in the "Linked from" rows.
 * Used by: InfoPanel, InfoRows, VersionsShell.
 */
import { useLocation } from '@tanstack/react-router';
import type { NameContext } from '@/items/registry';

/** The name context for a path: Drive's file views, not Photos (which lives under /drive too). */
export function nameContextOf(pathname: string): NameContext {
  const inDrive = pathname === '/drive' || pathname.startsWith('/drive/');
  return inDrive && !pathname.startsWith('/drive/photos') ? 'drive' : 'app';
}

export function useInfoNameContext(): NameContext {
  return nameContextOf(useLocation().pathname);
}
