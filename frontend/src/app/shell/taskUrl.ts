/**
 * @file taskUrl.ts
 * @description Keeps the open task in the URL (`?task=<id>`): opening a task from nothing adds one history entry (so Back, and Android's back on the phone sheet, closes it), moving to another task replaces that entry, a reload reopens it and a link to a task opens it. `planTaskUrl` is the pure decision; `useTaskUrl` applies it to the router and the stores.
 *
 * Used by: AppSidePanel (it knows whether the Details panel is the one showing).
 */
import { useEffect, useRef } from 'react';
import { useLocation, useRouter, useSearch } from '@tanstack/react-router';
import { useNavigationStore } from '@/stores/navigationStore';
import { useTaskUiStore } from '@/stores/taskUiStore';

export const TASK_PARAM_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

export type TaskUrlPlan = 'none' | 'applyUrl' | 'push' | 'replace' | 'close';

/**
 * What to do when the URL's task (`param`) or the open task (`want`: the selected task while the Details panel shows it) changed.
 * The URL wins when it is what changed (Back, a link, a reload); otherwise the store moved and the URL follows.
 */
export function planTaskUrl(param: string | undefined, want: string | undefined, prevParam: string | undefined, prevWant: string | undefined): TaskUrlPlan {
  if (param === want) return 'none';
  if (param !== prevParam) return 'applyUrl';
  if (want === prevWant) return 'none';
  if (want === undefined) return 'close';
  return param === undefined ? 'push' : 'replace';
}

/** `taskId` of the search, only when it looks like an id. */
export function taskParamOf(search: unknown): string | undefined {
  const raw = (search as { task?: unknown } | null)?.task;
  return typeof raw === 'string' && TASK_PARAM_PATTERN.test(raw) ? raw : undefined;
}

/** Ties the open task to `?task=`. `active` is whether the Details panel is the panel of this context. */
export function useTaskUrl(active: boolean): void {
  const router = useRouter();
  const { pathname } = useLocation();
  const param = taskParamOf(useSearch({ strict: false }));
  const selected = useTaskUiStore((s) => s.selectedTaskId);
  const open = useNavigationStore((s) => s.sidePanelOpen);
  const want = active && open && selected ? selected : undefined;
  const prev = useRef<{ param: string | undefined; want: string | undefined; path: string; open: boolean }>({ param: undefined, want: undefined, path: pathname, open });
  /** We pushed the entry that carries the task, so closing goes back over it instead of piling up another. */
  const pushed = useRef(false);
  /** The panel was closed when the task opened it: going back closes it again. */
  const openedPanel = useRef(false);

  useEffect(() => {
    const before = prev.current;
    prev.current = { param, want, path: pathname, open };
    if (before.path !== pathname) pushed.current = false;
    const plan = planTaskUrl(param, want, before.param, before.want);
    const setSearch = (task: string | undefined, replace: boolean) =>
      void router.navigate({ to: '.', search: ((s: Record<string, unknown>) => ({ ...s, task })) as never, replace });
    if (plan === 'applyUrl') {
      const ui = useTaskUiStore.getState();
      const nav = useNavigationStore.getState();
      if (param) {
        openedPanel.current = !nav.sidePanelOpen;
        ui.selectTask(param);
        if (!nav.sidePanelOpen) useNavigationStore.setState({ sidePanelOpen: true });
      } else {
        ui.selectTask(null);
        if (openedPanel.current) useNavigationStore.setState({ sidePanelOpen: false });
        openedPanel.current = false;
      }
      pushed.current = false;
    } else if (plan === 'push') {
      pushed.current = true;
      openedPanel.current = !before.open;
      setSearch(want, false);
    } else if (plan === 'replace') {
      setSearch(want, true);
    } else if (plan === 'close') {
      if (pushed.current) router.history.back();
      else setSearch(undefined, true);
      pushed.current = false;
    }
  }, [param, want, pathname, open, router]);
}
