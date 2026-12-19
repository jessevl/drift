/**
 * @file OptionManager.tsx
 * @description The options of a select, multi-select or status field: rename in place, recolor (the ten hues), reorder by dragging the grip or with the arrow keys on it, a status option's group (To do, In progress, Done), how many cells hold each option, and per option Merge into… (its cells take the other option) and Delete (its cells are cleared and keep its name as text, as a type conversion keeps what does not fit). Merge and delete rewrite the cells on the server (`POST /api/bases/{id}/fields/{fid}/options`); the rest are document edits, each one undo step.
 * Used by: the field settings of the field panel.
 */
import { useEffect, useState } from 'react';
import { GripVertical, MoreHorizontal, Plus } from '@/items/icons/lucide';
import { toastError, toastSuccess } from '@frameer/components';
import { Select } from '@frameer/components/ui';
import { useConfirmStore } from '@frameer/stores/confirmStore';
import { aggregateRows } from '@/api/baseRowsApi';
import { rewriteOption } from '@/api/baseFieldsApi';
import { HUES, hueChipStyle, toHue } from '@frameer/lib/hues';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import type { BaseDoc, FieldDef, SelectOption } from '@/items/bases/types';
import { addOption, moveOption, setOption } from '../docOps';

const DRAG_TYPE = 'application/x-drift-base-option';
const GROUPS = [
  { id: 'todo', label: 'To do' },
  { id: 'doing', label: 'In progress' },
  { id: 'done', label: 'Done' },
] as const;

interface Props {
  baseId: string;
  field: FieldDef;
  /** Changes the document as one undo step. */
  update: (change: (doc: BaseDoc) => BaseDoc, label: string) => void;
  /** The server rewrote cells and the field: read the document again. */
  onRewritten: () => void;
}

/** How many cells hold each option, from the server's aggregate (a multi-select row counts once per option). */
function useOptionCounts(baseId: string, field: FieldDef): Record<string, number> | null {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const optionKey = (field.config.options ?? []).map((o) => o.id).join(',');
  useEffect(() => {
    let live = true;
    aggregateRows(baseId, { groupBy: [{ field: field.id }], limit: 200 })
      .then((res) => {
        if (!live) return;
        const out: Record<string, number> = {};
        for (const g of res.groups) if (typeof g.key[0] === 'string') out[g.key[0]] = g.count;
        setCounts(out);
      })
      .catch(() => live && setCounts(null)); // offline: no counts
    return () => {
      live = false;
    };
  }, [baseId, field.id, optionKey]);
  return counts;
}

export function OptionManager({ baseId, field, update, onRewritten }: Props) {
  const options = field.config.options ?? [];
  const counts = useOptionCounts(baseId, field);
  const [adding, setAdding] = useState('');
  const [hueFor, setHueFor] = useState<{ option: SelectOption; anchor: PanelAnchor } | null>(null);
  const [menuFor, setMenuFor] = useState<{ option: SelectOption; anchor: PanelAnchor } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const status = field.type === 'status';
  const countOf = (id: string) => counts?.[id] ?? 0;

  const move = (option: SelectOption, to: number) => update((d) => moveOption(d, field.id, option.id, to), 'Reorder options');
  const rewrite = (option: SelectOption, into: SelectOption | null) => {
    const n = countOf(option.id);
    const cells = counts ? `${n.toLocaleString()} ${n === 1 ? 'cell holds' : 'cells hold'} it` : 'The cells that hold it';
    useConfirmStore.getState().requestConfirm({
      title: into ? `Merge "${option.name}" into "${into.name}"?` : `Delete "${option.name}"?`,
      message: into ? `${cells}; they take "${into.name}" and "${option.name}" is removed.` : `${cells}; they are cleared and keep "${option.name}" as text, shown in grey.`,
      detail: 'This rewrites the cells for everyone and cannot be undone with ⌘Z.',
      confirmLabel: into ? 'Merge' : 'Delete option',
      variant: into ? undefined : 'danger',
      onConfirm: () => {
        rewriteOption(baseId, field.id, into ? { op: 'merge', option: option.id, into: into.id } : { op: 'delete', option: option.id })
          .then((res) => {
            toastSuccess(`${into ? 'Merged' : 'Deleted'} “${option.name}”; ${res.rewritten.toLocaleString()} ${res.rewritten === 1 ? 'cell' : 'cells'} changed`);
            onRewritten();
          })
          .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not change the option'));
      },
    });
  };

  return (
    <section aria-label="Options" className="flex min-w-0 flex-col gap-1.5" data-testid="option-manager">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Options</h3>
      {options.length === 0 ? <p className="text-xs text-[var(--ink-2)]">No options yet. Add one below, or type a new name in a cell.</p> : null}
      <ul className="flex flex-col">
        {options.map((option, i) => (
          <li
            key={option.id}
            data-testid="option-row"
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
              e.preventDefault();
              setDropAt(i);
            }}
            onDragLeave={() => setDropAt(null)}
            onDrop={(e) => {
              const id = e.dataTransfer.getData(DRAG_TYPE);
              setDropAt(null);
              const dragged = options.find((o) => o.id === id);
              if (dragged) move(dragged, i);
            }}
            className={`flex items-center gap-1.5 border-t-2 py-0.5 ${dropAt === i ? 'border-[var(--coral)]' : 'border-transparent'}`}
          >
            <button
              type="button"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, option.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp' && i > 0) {
                  e.preventDefault();
                  move(option, i - 1);
                } else if (e.key === 'ArrowDown' && i < options.length - 1) {
                  e.preventDefault();
                  move(option, i + 1);
                }
              }}
              aria-label={`Move ${option.name} (arrow keys)`}
              className="flex h-7 w-5 cursor-grab items-center justify-center rounded text-[var(--ink-3)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
            >
              <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={`Color of ${option.name}`}
              aria-haspopup="dialog"
              onClick={(e) => setHueFor({ option, anchor: anchorOf(e.currentTarget) })}
              style={hueChipStyle(toHue(option.color) ?? 'gray')}
              className="h-5 w-5 flex-shrink-0 rounded-full border border-[var(--line-2)]"
            />
            <input
              key={option.name}
              defaultValue={option.name}
              aria-label={`Name of option ${option.name}`}
              onBlur={(e) => e.target.value.trim() !== option.name && e.target.value.trim() !== '' && update((d) => setOption(d, field.id, option.id, { name: e.target.value }), 'Rename option')}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 text-[13px] text-[var(--ink)] hover:border-[var(--line-2)] focus:border-[var(--focus-ring)] focus:outline-none"
            />
            {status ? (
              <Select aria-label={`Group of ${option.name}`} value={option.group ?? 'todo'} onChange={(v) => update((d) => setOption(d, field.id, option.id, { group: v === 'doing' || v === 'done' ? v : 'todo' }), 'Change status group')} className="h-7 w-28 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1 text-xs text-[var(--ink)]">
                {GROUPS.map((g) => (
                  <Select.Option key={g.id} value={g.id}>
                    {g.label}
                  </Select.Option>
                ))}
              </Select>
            ) : null}
            <span className="w-10 text-right text-xs tabular-nums text-[var(--ink-2)]" title="Cells that hold this option" data-testid="option-count">
              {counts ? countOf(option.id).toLocaleString() : ''}
            </span>
            <button type="button" aria-label={`More for ${option.name}`} aria-haspopup="menu" onClick={(e) => setMenuFor({ option, anchor: anchorOf(e.currentTarget) })} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)]">
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          const name = adding.trim();
          if (!name || options.some((o) => o.name.toLowerCase() === name.toLowerCase())) return;
          update((d) => addOption(d, field.id, name).doc, 'Add option');
          setAdding('');
        }}
      >
        <Plus className="h-4 w-4 text-[var(--ink-2)]" aria-hidden="true" />
        <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add an option" aria-label="New option name" className="h-7 min-w-0 flex-1 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-1.5 text-[13px] text-[var(--ink)] focus:border-[var(--focus-ring)] focus:outline-none" />
      </form>
      {hueFor ? (
        <FloatingPanel anchor={hueFor.anchor} onClose={() => setHueFor(null)} label={`Color of ${hueFor.option.name}`} className="p-2">
          <div role="radiogroup" aria-label="Color" className="grid grid-cols-5 gap-1">
            {HUES.map((h) => (
              <button
                key={h.name}
                type="button"
                role="radio"
                aria-checked={toHue(hueFor.option.color) === h.name}
                aria-label={h.label}
                title={h.label}
                style={hueChipStyle(h.name)}
                onClick={() => {
                  update((d) => setOption(d, field.id, hueFor.option.id, { color: h.name }), 'Recolor option');
                  setHueFor(null);
                }}
                className={`flex h-7 w-7 items-center justify-center rounded-full border text-[10px] font-bold ${toHue(hueFor.option.color) === h.name ? 'border-[var(--coral)] ring-2 ring-[var(--coral-line)]' : 'border-[var(--line-2)]'}`}
              >
                A
              </button>
            ))}
          </div>
        </FloatingPanel>
      ) : null}
      {menuFor ? (
        <FloatingPanel anchor={menuFor.anchor} onClose={() => setMenuFor(null)} label={`${menuFor.option.name} actions`} role="menu" className="w-56">
          <MenuList
            onDone={() => setMenuFor(null)}
            entries={[
              {
                id: 'merge',
                label: 'Merge into…',
                disabled: options.length < 2,
                onSelect: () => undefined,
                submenu: options.filter((o) => o.id !== menuFor.option.id).map((o) => ({ id: o.id, label: o.name, onSelect: () => rewrite(menuFor.option, o) })),
              },
              { id: 'delete', label: 'Delete option', danger: true, divider: true, onSelect: () => rewrite(menuFor.option, null) },
            ]}
          />
        </FloatingPanel>
      ) : null}
    </section>
  );
}
