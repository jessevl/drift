/**
 * @file tasksUndo.ts
 * @description The undo steps of the Tasks views: every task action that offers an Undo toast registers its step here too, so Cmd/Ctrl+Z undoes the latest one. A step runs once, whether it is run by the toast or the shortcut. Scoped to tasks on purpose; it is not a global undo.
 * A step may be tied to the toast that offers it (`attachToast`): running the step, from the toast's button or the shortcut, takes that toast away at once. Toasts of the same kind in quick succession are one toast that counts (`groupedToast`): "3 tasks completed" with one Undo for all three, not a pile of three. Things done more than GROUP_GAP_MS apart get a toast each, so a slow shopper can take back just the last tick; Cmd/Ctrl+Z always undoes the latest single action, and a counting toast then counts one less. A step taken back before it was written (a tick ticked again, `withdrawTaskUndo`) leaves its toast too.
 * Used by: the tasks store (registers steps), the Tasks views (the shortcut), quick add.
 */

import { useToastStore } from '@frameer/components';

const LIMIT = 30;
/** Things of one kind done within this long of the last are counted in its toast; later ones get their own. */
export const GROUP_GAP_MS = 4000;
const steps: Array<() => void> = [];
let group: Group | null = null;
/** The toast a step is offered by; the holder follows the toast when a group replaces it. */
type ToastHolder = { id: string };
const toastOf = new WeakMap<() => void, ToastHolder>();
/** The counting toast a step is part of. */
const groupOf = new WeakMap<() => void, Group>();
/** A step that stands in for another (a tick's real step for its announcement): running it counts as running that one. */
const standsFor = new WeakMap<() => void, () => void>();

/** Ties a step to its toast, so running the step takes the toast away. */
export function attachToast(step: () => void, holder: ToastHolder): void {
  toastOf.set(step, holder);
}

/** Takes a step off the stack without running it. */
function dropTaskUndo(step: () => void): void {
  const at = steps.indexOf(step);
  if (at >= 0) steps.splice(at, 1);
}

/** A step that will not run after all (a tick taken back before it was written): off the stack, out of its counting toast, and its toast gone when it was alone in it. */
export function withdrawTaskUndo(step: () => void): void {
  dropTaskUndo(step);
  settle(step);
}

/** Puts `next` (just registered, so on top) in the place of `old`: a tick's real step takes its announcement's turn, so a later action stays the one Cmd/Ctrl+Z undoes first. Running `next` counts as running `old` for its toast. */
export function replaceTaskUndo(old: () => void, next: () => void): void {
  standsFor.set(next, old);
  const at = steps.indexOf(old);
  const top = steps.indexOf(next);
  if (at < 0 || top < 0) return;
  steps.splice(top, 1);
  steps[steps.indexOf(old)] = next;
}

/** Takes the toast that offered `step` away, or, for a step of a counting toast, makes that toast count one less. */
function settle(step: () => void): void {
  const member = standsFor.get(step) ?? step;
  const owner = groupOf.get(member);
  if (owner) withdraw(owner, member);
  else {
    const holder = toastOf.get(step);
    if (holder?.id) useToastStore.getState().removeToast(holder.id);
  }
  // Whatever toast offers this step as its Undo goes too, attached or not: it has nothing left to offer (as pagesUndo does).
  const { toasts, removeToast } = useToastStore.getState();
  for (const toast of toasts) if (toast.onUndo === step) removeToast(toast.id);
}

/** Registers an undo step. Returns the step to give a toast: it runs once and leaves the stack. */
export function registerTaskUndo(undo: () => void): () => void {
  let done = false;
  const step = () => {
    if (done) return;
    done = true;
    const at = steps.indexOf(step);
    if (at >= 0) steps.splice(at, 1);
    settle(step);
    undo();
  };
  steps.push(step);
  if (steps.length > LIMIT) steps.shift();
  return step;
}

/** Undoes the latest task action. Returns false when there is nothing to undo. */
export function undoLastTaskAction(): boolean {
  const step = steps[steps.length - 1];
  if (!step) return false;
  step();
  return true;
}

export function clearTaskUndo(): void {
  steps.length = 0;
  group = null;
}

/** What a toast of a group says for `count` things. */
export interface GroupedToastSpec {
  message: string;
  action?: { label: string; onClick: () => void };
  duration?: number;
}

interface Member {
  step: () => void;
  count: number;
  spec: (total: number) => GroupedToastSpec;
}

interface Group {
  kind: string;
  count: number;
  members: Member[];
  holder: ToastHolder;
  /** When the last thing joined it. */
  at: number;
  /** Its Undo is running every member: they leave without the toast being drawn again for each. */
  closing: boolean;
}

/** Draws the group's toast: one member's own words, or the count of several, whose Undo runs every member (it is not on the Cmd/Ctrl+Z stack: the shortcut undoes one thing). */
function show(owner: Group): void {
  const store = useToastStore.getState();
  const only = owner.members.length === 1 ? owner.members[0] : undefined;
  const latest = owner.members[owner.members.length - 1];
  if (!latest) return;
  let offered: () => void;
  if (only) offered = only.step;
  else {
    let ran = false;
    offered = () => {
      if (ran) return;
      ran = true;
      owner.closing = true;
      useToastStore.getState().removeToast(owner.holder.id);
      for (const member of [...owner.members].reverse()) member.step();
      owner.members = [];
      if (group === owner) group = null;
    };
  }
  const { message, action, duration } = (only ?? latest).spec(owner.count);
  owner.holder.id = store.addToast({ type: 'success', message, onUndo: offered, ...(action ? { action } : {}), ...(duration ? { duration } : {}) });
}

/** A member left (it ran, or will never run): the toast counts one less, or goes with the last one. */
function withdraw(owner: Group, step: () => void): void {
  const at = owner.members.findIndex((m) => m.step === step);
  if (at < 0) return;
  const [member] = owner.members.splice(at, 1);
  owner.count -= member?.count ?? 0;
  groupOf.delete(step);
  if (owner.closing) return;
  useToastStore.getState().removeToast(owner.holder.id);
  if (owner.members.length === 0) {
    if (group === owner) group = null;
    return;
  }
  show(owner);
}

/**
 * Shows the toast of something just done, or, when the toast of the same `kind` is still up and its last thing was done
 * less than GROUP_GAP_MS ago, replaces it with one that counts: "3 tasks completed", whose Undo takes all three back
 * (Cmd/Ctrl+Z takes back only the latest). `step` undoes this one thing (a step from `registerTaskUndo`); `count` is how
 * many things it covers. `spec(total)` words the toast. Returns the holder of the toast's id, for steps that are bound later.
 */
export function groupedToast(kind: string, step: () => void, spec: (total: number) => GroupedToastSpec, count = 1): { id: string } {
  const store = useToastStore.getState();
  const now = Date.now();
  const joins = group && group.kind === kind && !group.closing && now - group.at <= GROUP_GAP_MS && group.holder.id && store.toasts.some((t) => t.id === group?.holder.id) ? group : null;
  const owner: Group = joins ?? { kind, count: 0, members: [], holder: { id: '' }, at: now, closing: false };
  if (joins) store.removeToast(joins.holder.id);
  owner.members.push({ step, count, spec });
  owner.count += count;
  owner.at = now;
  groupOf.set(step, owner);
  show(owner);
  group = owner;
  return owner.holder;
}
