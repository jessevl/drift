/**
 * @file TokenInput.tsx
 * @description A text field that suggests while a token is typed (#list or #tag, @date or @person, /section, !priority, +tag): a combobox with a listbox under it, arrow keys to move, Tab accepts (Enter too, once the arrows moved into the list), Escape closes. Enter otherwise calls `onSubmit`, so a line ending in `#list` or `+tag` is added at once; a space after the token closes the list.
 * Based on planneer@a73f6b2:frontend/src/components/tasks/AddTaskForm.tsx (the title field and its token dropdown)
 *
 * The caller wraps it in a positioned element: the list opens below that wrapper (`top` sets how far below).
 * Used by: the quick-add field and the create form.
 */
import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import { applySuggestion, suggestionsAt, type SuggestionState } from './tokenSuggestions';
import type { QuickAddExtra, QuickAddList } from './parseQuickAdd';

interface TokenInputProps {
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  lists: readonly QuickAddList[];
  tags: readonly string[];
  /** People (`@name`) and sections (`/name`) to suggest. */
  extra?: QuickAddExtra | undefined;
  placeholder: string;
  label: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  className?: string;
  /** Where the suggestion list opens, as a CSS length from the top of the wrapper. */
  listTop?: string;
  /** Called with Escape when there is no list to close. */
  onEscape?: () => void;
  maxLength?: number;
  autoFocus?: boolean;
  /** Text pasted into the field; return true to take it (the paste then does not enter the field). */
  onPaste?: (text: string) => boolean;
  /** Backspace in an empty field (the quick-add field turns its last chip back into text). */
  onBackspaceEmpty?: () => void;
  /** Tab (Shift+Tab: `backwards`) while no suggestion is open. Return true when it was used, so the key does not move focus. */
  onTab?: (backwards: boolean) => boolean;
}

export function TokenInput({ value, onValueChange, onSubmit, lists, tags, extra, placeholder, label, inputRef, className = '', listTop = '100%', onEscape, maxLength, autoFocus, onBackspaceEmpty, onTab, onPaste }: TokenInputProps) {
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  // Enter adds the task unless the arrows moved into the suggestions; Tab always accepts.
  const [navigated, setNavigated] = useState(false);
  const listId = useId();

  const suggestion: SuggestionState | null = useMemo(() => (dismissed || /\s$/.test(value.slice(0, caret)) ? null : suggestionsAt(value, caret, lists, tags, extra)), [value, caret, lists, tags, extra, dismissed]);
  const selected = suggestion ? Math.min(active, suggestion.items.length - 1) : 0;

  const accept = (index: number) => {
    const item = suggestion?.items[index];
    if (!suggestion || !item) return;
    const next = applySuggestion(value, suggestion, item);
    onValueChange(next.value);
    setCaret(next.caret);
    setActive(0);
    requestAnimationFrame(() => inputRef?.current?.setSelectionRange(next.caret, next.caret));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (suggestion) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const count = suggestion.items.length;
        setActive((selected + (event.key === 'ArrowDown' ? 1 : count - 1)) % count);
        setNavigated(true);
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && navigated)) {
        event.preventDefault();
        accept(selected);
        setNavigated(false);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(true);
        return;
      }
    }
    if (event.key === 'Tab' && onTab?.(event.shiftKey)) {
      event.preventDefault();
    } else if (event.key === 'Backspace' && value === '' && onBackspaceEmpty) {
      event.preventDefault();
      onBackspaceEmpty();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      onSubmit();
    } else if (event.key === 'Escape') {
      onEscape?.();
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={suggestion !== null}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={suggestion ? `${listId}-${selected}` : undefined}
        autoComplete="off"
        autoFocus={autoFocus}
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          setCaret(event.target.selectionStart ?? event.target.value.length);
          setDismissed(false);
          setActive(0);
          setNavigated(false);
        }}
        onKeyUp={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
        onClick={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          if (onPaste?.(event.clipboardData.getData('text/plain'))) event.preventDefault();
        }}
        className={className}
      />
      {suggestion ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Suggestions"
          style={{ top: listTop }}
          className="absolute left-0 right-0 z-20 max-h-64 overflow-y-auto rounded-[var(--radius-thumb)] border border-[var(--line-2)] bg-[var(--paper)] p-1 shadow-[var(--shadow-float)]"
        >
          {suggestion.items.map((item, index) => (
            <li
              key={item.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === selected}
              // Keep the caret in the field when picking with the pointer.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => accept(index)}
              onMouseEnter={() => setActive(index)}
              className={`flex h-9 cursor-pointer items-center gap-2.5 rounded-[var(--radius-tree)] px-2.5 text-sm text-[var(--ink)] ${index === selected ? 'bg-[var(--hover)]' : ''}`}
            >
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              {item.hint ? <span className="flex-shrink-0 text-xs text-[var(--ink-2)]">{item.hint}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
