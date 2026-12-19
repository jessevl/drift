/**
 * @file warmPopovers.tsx
 * @description Draws the Tasks popovers (the due calendar, the tag panel, the priority and filter menus) once, off screen, while the browser is idle after the Tasks view opened. Without it the first opening of each takes about twice as long as the second: the difference is code that has not run yet and styles nobody has resolved yet, not a chunk to fetch (they are all in the Tasks chunk). Drawing them early moves that cost out of the click. Nothing is focused, announced or kept: the host is inert, hidden from assistive tech and removed again after two frames.
 * Used by: the task collection (`useWarmPopovers`).
 */
import { createRoot } from 'react-dom/client';
import { MenuList } from '@/items/ui/MenuList';
import { Flag } from '@/items/icons/lucide';
import { TagsPanel } from './properties/TagsPanel';
import { CalendarPicker } from './ui/CalendarPicker';
import { PRIORITIES, priorityColor } from './ui/priority';
import { filterEntries } from './taskViewMenus';
import { DEFAULT_TASK_FILTER_OPTIONS, type TaskView } from './viewConfig';

const noop = () => undefined;
const VIEW: TaskView = { mode: 'list', groupBy: 'none', showCompleted: false, sortBy: 'date', sortDirection: 'asc', filters: DEFAULT_TASK_FILTER_OPTIONS };

let warmed = false;

/** Runs `run` when the browser is idle (Safari has no idle callback: a short timer). Returns the cancel. */
export function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(run, { timeout: 2000 });
    return () => window.cancelIdleCallback(handle);
  }
  const handle = window.setTimeout(run, 800);
  return () => window.clearTimeout(handle);
}

/** Draws the popovers once per page load; returns a cancel for a view that closes first. */
export function warmPopovers(): () => void {
  if (warmed) return noop;
  warmed = true;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.inert = true;
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:320px;height:480px;overflow:hidden;visibility:hidden;pointer-events:none;contain:strict';
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(
    <div>
      <CalendarPicker value={undefined} onChange={noop} onClear={noop} />
      <TagsPanel tags={[]} known={['home', 'work']} onChange={noop} />
      <MenuList onDone={noop} entries={PRIORITIES.map((p) => ({ id: p, label: p, icon: <Flag className="h-4 w-4" style={{ color: priorityColor(p) }} strokeWidth={1.7} />, onSelect: noop }))} />
      <MenuList onDone={noop} entries={filterEntries(VIEW, ['home', 'work'], noop)} />
    </div>,
  );
  let frames = 0;
  let handle = 0;
  const finish = () => {
    root.unmount();
    host.remove();
  };
  const wait = () => {
    handle = requestAnimationFrame(frames++ < 2 ? wait : finish);
  };
  wait();
  return () => {
    cancelAnimationFrame(handle);
    finish();
  };
}
