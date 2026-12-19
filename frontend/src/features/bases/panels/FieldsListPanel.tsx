/**
 * @file FieldsListPanel.tsx
 * @description The Fields list: every field with an eye to hide or show it in this view, in schema order; drag a row or use Alt+↑ / ↓ on it to move the field; in a grid, Freeze and Wrap switches per field; and (where the base has a side panel) a pencil opens the field there.
 * Used by: the Fields section of a view's settings in the side panel (Customize › Fields), and the Fields popover of a base embedded in a page.
 */
import { useState } from 'react';
import { Eye, EyeOff, GripVertical, Pencil } from '@/items/icons/lucide';
import { liveFields, type BaseDoc, type ViewDef } from '@/items/bases/types';
import { isPinned } from '../grid/columns';

const FIELD_DRAG = 'application/x-drift-base-field';

interface Props {
  doc: BaseDoc;
  view: ViewDef;
  onToggle: (fieldId: string, hidden: boolean) => void;
  onMove?: (fieldId: string, beforeId: string | null) => void;
  /** Opens the field in the side panel. */
  onEdit?: (fieldId: string) => void;
  /** A grid's column switches: freeze the column, wrap its text. */
  onPin?: (fieldId: string, pinned: boolean) => void;
  onWrap?: (fieldId: string, wrap: boolean) => void;
}

const SWITCH = 'h-7 flex-shrink-0 rounded-md px-2 text-[12px] font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-50';
const switchClass = (on: boolean) => `${SWITCH} ${on ? 'bg-[var(--active)] text-[var(--ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'}`;

export function FieldsListPanel({ doc, view, onToggle, onMove, onEdit, onPin, onWrap }: Props) {
  const fields = liveFields(doc);
  const [dropAt, setDropAt] = useState<number | null>(null);
  return (
    <ul className="flex min-w-0 flex-col" aria-label="Fields" data-testid="fields-panel">
      {fields.map((f, i) => {
        const hidden = view.fields.some((v) => v.id === f.id && v.hidden);
        const primary = f.id === doc.primaryField;
        const pinned = isPinned(doc, view, f.id);
        const wrap = view.fields.some((v) => v.id === f.id && v.wrap === true);
        return (
          <li
            key={f.id}
            data-testid="fields-row"
            draggable={onMove !== undefined}
            onDragStart={(e) => {
              e.dataTransfer.setData(FIELD_DRAG, f.id);
              e.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(FIELD_DRAG)) return;
              e.preventDefault();
              setDropAt(i);
            }}
            onDragLeave={() => setDropAt(null)}
            onDrop={(e) => {
              const id = e.dataTransfer.getData(FIELD_DRAG);
              setDropAt(null);
              if (id) onMove?.(id, f.id);
            }}
            className={`flex items-center border-t-2 ${dropAt === i ? 'border-[var(--coral)]' : 'border-transparent'}`}
          >
            {onMove ? <GripVertical className="h-3.5 w-3.5 flex-shrink-0 cursor-grab text-[var(--ink-3)]" aria-hidden="true" /> : null}
            <button
              type="button"
              disabled={primary}
              aria-pressed={!hidden}
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              onClick={() => onToggle(f.id, !hidden)}
              onKeyDown={(e) => {
                if (!e.altKey || !onMove) return;
                if (e.key === 'ArrowUp' && i > 0) {
                  e.preventDefault();
                  onMove(f.id, fields[i - 1]?.id ?? null);
                } else if (e.key === 'ArrowDown' && i < fields.length - 1) {
                  e.preventDefault();
                  onMove(f.id, fields[i + 2]?.id ?? null);
                }
              }}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-60"
            >
              {hidden ? <EyeOff className="h-4 w-4 text-[var(--ink-3)]" aria-hidden="true" /> : <Eye className="h-4 w-4 text-[var(--ink-2)]" aria-hidden="true" />}
              <span className="truncate">{f.name}</span>
              <span className="sr-only">{hidden ? 'hidden' : 'shown'}</span>
            </button>
            {onPin ? (
              <button type="button" aria-pressed={pinned} aria-label={`Freeze ${f.name} column`} title={primary ? 'The first column is always frozen' : undefined} disabled={primary} onClick={() => onPin(f.id, !pinned)} className={switchClass(pinned)}>
                Freeze
              </button>
            ) : null}
            {onWrap ? (
              <button type="button" aria-pressed={wrap} aria-label={`Wrap ${f.name} text`} onClick={() => onWrap(f.id, !wrap)} className={switchClass(wrap)}>
                Wrap
              </button>
            ) : null}
            {onEdit ? (
              <button type="button" aria-label={`Edit ${f.name} field`} title="Edit field" onClick={() => onEdit(f.id)} className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
                <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
