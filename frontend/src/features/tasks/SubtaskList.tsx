/**
 * @file SubtaskList.tsx
 * @description The subtask checklist of a task: square check boxes, rename in place, delete, and an add field. Empty, it is a single "Add subtasks" button.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/SubtaskList.tsx
 *
 * 18 px square boxes (ink when done), the done title struck through in muted text. Enter adds a
 * subtask; on Android the soft keyboard's Enter arrives as a `beforeinput` line break while an IME is composing, so that
 * is handled too (once, if both arrive).
 * Used by: the task form, the task detail pane.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Check, Plus, Trash2 } from '@/items/icons/lucide';
import type { Subtask } from './types';

/** Window in which a beforeinput line break following a handled Enter is ignored. */
const ENTER_DEDUPE_MS = 300;

/**
 * Calls `onEnter` for Android soft-keyboard Enter presses that never surface as a usable `keydown`: with an IME composing,
 * `keydown` is keyCode 229, but the line break still arrives as a `beforeinput` of type `insertLineBreak`. Native rather
 * than React's `onBeforeInput`, whose synthetic event carries no `inputType`.
 */
function useAndroidEnterFallback(ref: RefObject<HTMLInputElement | null>, onEnter: () => void, lastEnterAt: RefObject<number>, enabled: boolean): void {
  useEffect(() => {
    const node = ref.current;
    if (!node || !enabled) return;
    const onBeforeInput = (event: InputEvent) => {
      if (event.inputType !== 'insertLineBreak') return;
      event.preventDefault();
      if (Date.now() - lastEnterAt.current < ENTER_DEDUPE_MS) return;
      lastEnterAt.current = Date.now();
      onEnter();
    };
    node.addEventListener('beforeinput', onBeforeInput);
    return () => node.removeEventListener('beforeinput', onBeforeInput);
  }, [ref, onEnter, lastEnterAt, enabled]);
}

interface SubtaskListProps {
  subtasks: Subtask[];
  onChange: (subtasks: Subtask[]) => void;
  readOnly?: boolean;
}

export function SubtaskList({ subtasks, onChange, readOnly = false }: SubtaskListProps) {
  const [newTitle, setNewTitle] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [opened, setOpened] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLInputElement>(null);
  const lastAddEnterAt = useRef(0);
  const lastEditEnterAt = useRef(0);

  // Subtasks that exist keep the list open; the empty list opens when asked.
  const expanded = opened || subtasks.length > 0;
  const total = subtasks.length;

  const add = useCallback(() => {
    if (!newTitle.trim()) return;
    const subtask: Subtask = { id: `subtask_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`, title: newTitle.trim(), completed: false };
    onChange([...subtasks, subtask]);
    setNewTitle('');
    inputRef.current?.focus();
  }, [newTitle, subtasks, onChange]);

  const onAddKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      lastAddEnterAt.current = Date.now();
      add();
    },
    [add],
  );
  useAndroidEnterFallback(inputRef, add, lastAddEnterAt, !readOnly && (expanded || subtasks.length > 0));

  const saveEdit = useCallback(() => {
    if (editingId && editingTitle.trim()) onChange(subtasks.map((s) => (s.id === editingId ? { ...s, title: editingTitle.trim() } : s)));
    setEditingId(null);
    setEditingTitle('');
  }, [editingId, editingTitle, subtasks, onChange]);

  const onEditKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        lastEditEnterAt.current = Date.now();
        saveEdit();
      } else if (event.key === 'Escape') {
        setEditingId(null);
        setEditingTitle('');
      }
    },
    [saveEdit],
  );
  useAndroidEnterFallback(editRef, saveEdit, lastEditEnterAt, editingId !== null);

  if (!expanded && total === 0 && !readOnly) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpened(true);
          setTimeout(() => inputRef.current?.focus(), 0);
        }}
        className="flex items-center gap-1.5 rounded-md py-1 text-sm text-[var(--ink-2)] [@media(pointer:coarse)]:min-h-11 hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        <Plus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        Add subtasks
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      {total > 0 ? (
        <ul className="flex max-h-[min(40vh,18rem)] flex-col overflow-y-auto">
          {subtasks.map((subtask) => (
            <li key={subtask.id} className="group -mx-1 flex items-start gap-3 rounded-md px-1 py-0.5 hover:bg-[var(--hover)]">
              <button
                type="button"
                role="checkbox"
                aria-checked={subtask.completed}
                aria-label={subtask.title}
                disabled={readOnly}
                onClick={() => onChange(subtasks.map((s) => (s.id === subtask.id ? { ...s, completed: !s.completed } : s)))}
                className={`mt-[3px] flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center rounded-[6px] border-[1.5px] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${
                  subtask.completed ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]' : 'border-[var(--line-2)]'
                }`}
              >
                {subtask.completed ? <Check className="h-[11px] w-[11px]" strokeWidth={2.6} aria-hidden="true" /> : null}
              </button>

              {editingId === subtask.id ? (
                <input
                  ref={editRef}
                  // Saving ends the edit, so "done" (which dismisses the keyboard) rather than the focus-advancing "next".
                  enterKeyHint="done"
                  type="text"
                  aria-label="Subtask title"
                  value={editingTitle}
                  onChange={(event) => setEditingTitle(event.target.value)}
                  onBlur={saveEdit}
                  onKeyDown={onEditKeyDown}
                  className="flex-1 border-none bg-transparent text-sm leading-[22px] text-[var(--ink)] focus:outline-none"
                />
              ) : (
                <span
                  className={`flex-1 cursor-text text-sm leading-[22px] ${subtask.completed ? 'text-[var(--ink-2)] line-through' : 'text-[var(--ink)]'}`}
                  onClick={() => {
                    if (readOnly) return;
                    setEditingId(subtask.id);
                    setEditingTitle(subtask.title);
                    setTimeout(() => editRef.current?.focus(), 0);
                  }}
                >
                  {subtask.title}
                </span>
              )}

              {!readOnly ? (
                <button
                  type="button"
                  onClick={() => onChange(subtasks.filter((s) => s.id !== subtask.id))}
                  aria-label={`Delete subtask ${subtask.title}`}
                  className="mt-0.5 rounded p-1 text-[var(--ink-3)] opacity-0 hover:text-[var(--coral-ink)] focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none group-hover:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {!readOnly ? (
        <div className="flex items-center gap-2 py-1">
          <Plus className="h-4 w-4 text-[var(--ink-3)]" strokeWidth={1.7} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            // The field sits inside the task form with more fields after it; without this Android's IME shows "Next",
            // which jumps to the tag field instead of sending Enter. "enter" keeps the keyboard open for the next one.
            enterKeyHint="enter"
            aria-label="Add subtask"
            placeholder="Add subtask..."
            value={newTitle}
            onChange={(event) => setNewTitle(event.target.value)}
            onKeyDown={onAddKeyDown}
            className="flex-1 border-none bg-transparent text-sm text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:outline-none"
          />
        </div>
      ) : null}
    </div>
  );
}
