/**
 * @file useTaskDraft.ts
 * @description The text of a task while it is edited (title and description) with the automatic save: changes are written 600 ms after the last key, a pending change is written when the editor goes away, and the status moves from saving to saved and back to idle.
 * Based on planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx (the auto-save effects)
 *
 * Someone else's edit of the open task arrives while it is open: a field the reader has not touched shows it at once; a field they are typing in keeps their text and reports a conflict (`conflicts`), and that field is not saved until they choose ("Use theirs" or "Keep mine"), so neither version is lost silently.
 * Properties (date, priority, ...) save at once, in the picker that sets them; only text needs a pause. A title cannot be
 * saved empty: the task keeps its old title until a new one is typed.
 * Used by: the task detail pane.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTasksStore } from '@/stores/tasksStore';
import type { Task } from './types';

export type SaveStatus = 'idle' | 'saving' | 'saved';

const SAVE_DELAY_MS = 600;
const SAVED_HOLD_MS = 1500;

export function useTaskDraft(task: Task) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? '');
  const [justSaved, setJustSaved] = useState(false);
  // The stored text this draft was last in step with: a change of the task away from it is somebody else's edit.
  const [base, setBase] = useState({ title: task.title, description: task.description ?? '' });
  const remote = { title: task.title, description: task.description ?? '' };
  if (remote.title !== base.title || remote.description !== base.description) {
    // Adjusting state while rendering (not in an effect): a field that is untouched, or already says the same, follows the task.
    const next = { ...base };
    if (remote.title !== base.title && (title === base.title || title === remote.title)) {
      if (title === base.title) setTitle(remote.title);
      next.title = remote.title;
    }
    if (remote.description !== base.description && (description === base.description || description === remote.description)) {
      if (description === base.description) setDescription(remote.description);
      next.description = remote.description;
    }
    if (next.title !== base.title || next.description !== base.description) setBase(next);
  }
  const conflicts = {
    title: remote.title !== base.title && title !== base.title && title !== remote.title,
    description: remote.description !== base.description && description !== base.description && description !== remote.description,
  };
  const latest = useRef({ title, description, task, conflicts: { title: false, description: false } });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latest.current = { title, description, task, conflicts };
  });

  /** Writes what differs from the stored task. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const { title: nextTitle, description: nextDescription, task: current, conflicts: held } = latest.current;
    const updates: Partial<Task> = {};
    if (!held.title && nextTitle.trim() && nextTitle !== current.title) updates.title = nextTitle;
    if (!held.description && nextDescription !== (current.description ?? '')) updates.description = nextDescription || undefined;
    if (Object.keys(updates).length === 0) return false;
    useTasksStore.getState().updateTask(current.id, updates);
    return true;
  }, []);

  // A change waits for the pause while the text differs from the stored task.
  const pending = (!conflicts.title && title.trim() !== '' && title !== task.title) || (!conflicts.description && description !== (task.description ?? ''));

  useEffect(() => {
    if (!pending) return;
    timer.current = setTimeout(() => {
      if (flush()) {
        setJustSaved(true);
        if (hold.current) clearTimeout(hold.current);
        hold.current = setTimeout(() => setJustSaved(false), SAVED_HOLD_MS);
      }
    }, SAVE_DELAY_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [pending, title, description, flush]);

  // A change made just before the editor closes is not lost to the pause.
  useEffect(
    () => () => {
      flush();
      if (hold.current) clearTimeout(hold.current);
    },
    [flush],
  );

  const status: SaveStatus = pending ? 'saving' : justSaved ? 'saved' : 'idle';

  /** Takes the other person's text for a field. */
  const takeTheirs = (field: 'title' | 'description') => {
    if (field === 'title') setTitle(remote.title);
    else setDescription(remote.description);
    setBase((b) => ({ ...b, [field]: remote[field] }));
  };
  /** Keeps the reader's text: the field is saved over the other edit, at the reader's choice. */
  const keepMine = (field: 'title' | 'description') => setBase((b) => ({ ...b, [field]: remote[field] }));

  return { title, setTitle, description, setDescription, status, conflicts, takeTheirs, keepMine };
}
