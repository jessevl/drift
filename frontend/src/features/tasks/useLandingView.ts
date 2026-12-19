/**
 * @file useLandingView.ts
 * @description The presentation of a landing view (Inbox, Today, Upcoming, All tasks): its defaults with what the user changed on this device, and the functions to change or reset it.
 * Based on planneer@a73f6b2:frontend/src/stores/navigationStore.ts (getDefaultPreferences)
 *
 * Used by: the tasks landing.
 */
import { useCallback, useMemo } from 'react';
import { useTaskSavedViewsStore, type SavedLandingView } from '@/stores/taskSavedViewsStore';
import { useTaskViewPrefsStore } from '@/stores/taskViewPrefsStore';
import { LANDING_DEFAULTS, resolveTaskView, type LandingFilter, type TaskView } from './viewConfig';

export function useLandingView(filter: LandingFilter, viewId?: string): { view: TaskView; update: (patch: Partial<TaskView>) => void; reset: () => void; saved: SavedLandingView | undefined } {
  const stored = useTaskViewPrefsStore((s) => s.byFilter[filter]);
  // A saved view (`?view=`) carries its own presentation; what the chips change is kept in it.
  const saved = useTaskSavedViewsStore((s) => (viewId ? s.views.find((v) => v.id === viewId && v.base === filter) : undefined));
  const view = useMemo(() => saved?.view ?? resolveTaskView(stored, LANDING_DEFAULTS[filter]), [saved, stored, filter]);
  const savedId = saved?.id;
  const update = useCallback(
    (patch: Partial<TaskView>) => (savedId ? useTaskSavedViewsStore.getState().update(savedId, patch) : useTaskViewPrefsStore.getState().update(filter, patch)),
    [filter, savedId],
  );
  const reset = useCallback(() => (savedId ? useTaskSavedViewsStore.getState().update(savedId, LANDING_DEFAULTS[filter]) : useTaskViewPrefsStore.getState().reset(filter)), [filter, savedId]);
  return { view, update, reset, saved };
}
