/**
 * @file NavigationBlocker.tsx
 * @description Stops navigation while a component has unsaved changes and asks whether to leave. Also warns when the tab is closed or reloaded.
 * Ported from planneer@a73f6b2:frontend/src/components/common/NavigationBlocker.tsx
 *
 * Uses the router's resolver API instead of the deprecated `condition` option. The question is the shared discard dialog of the item UI kit.
 * Used by: the app shell.
 */
import { useBlocker } from '@tanstack/react-router';
import { ConfirmDiscardModal } from '@/items/ConfirmDiscardModal';
import { useNavigationBlockerStore } from '@frameer/stores';

export function NavigationBlocker() {
  const isDirty = useNavigationBlockerStore((s) => s.isDirty);
  const blocker = useBlocker({ shouldBlockFn: () => isDirty, enableBeforeUnload: () => isDirty, withResolver: true });

  const stay = () => blocker.reset?.();
  const leave = () => {
    useNavigationBlockerStore.getState().clearAllDirty();
    blocker.proceed?.();
  };

  return <ConfirmDiscardModal open={blocker.status === 'blocked'} onCancel={stay} onDiscard={leave} />;
}
