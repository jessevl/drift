/**
 * @file useClosedSidePanel.ts
 * @description A board opens with the side panel closed, even when it was open in another view: the canvas wants the whole stage. Leaving the board without touching the panel gives the previous state back; opening it on the board is the user's choice and stays.
 * Used by: the whiteboard view.
 */
import { useEffect } from 'react';
import { useNavigationStore } from '@/stores/navigationStore';

export function useClosedSidePanel(itemId: string): void {
  useEffect(() => {
    if (!useNavigationStore.getState().sidePanelOpen) return;
    useNavigationStore.setState({ sidePanelOpen: false });
    return () => {
      if (!useNavigationStore.getState().sidePanelOpen) useNavigationStore.setState({ sidePanelOpen: true });
    };
  }, [itemId]);
}
