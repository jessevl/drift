/**
 * @file useSidePanelShown.ts
 * @description Whether the side panel shows: it is open, and this is not Home, which leaves the room to its desk, or Settings, which has nothing to show in it. Whether it is open is kept as it was, so it comes back when you leave Home.
 * Used by: the side panel and the docked bar.
 */
import { useLocation } from '@tanstack/react-router';
import { useNavigationStore } from '@/stores/navigationStore';
import { isSettingsPath } from './views';

export function useSidePanelShown(): boolean {
  const open = useNavigationStore((s) => s.sidePanelOpen);
  const { pathname } = useLocation();
  return open && pathname !== '/' && !isSettingsPath(pathname);
}
