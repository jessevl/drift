/**
 * @file SectionManager.tsx
 * @description The dialog for a task list's sections (the columns of its board and the groups of its list): add a section with a name and color, rename or recolor it, delete it, and change the order with the up and down buttons.
 * Ported from planneer@a73f6b2:frontend/src/components/pages/SectionManager.tsx and SectionManagerModal.tsx
 *
 * The sections are in the list's document, so a change is written as a whole; deleting shows an Undo toast instead of
 * asking first (tasks of a deleted section show under "No section"; undo brings the section back). Reordering by keys
 * is new: the arrows work without a mouse.
 * Used by: the shell (once), opened from the list's board and list views.
 */
import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from '@/items/icons/lucide';
import { ColorPicker, Modal, toastSuccess } from '@frameer/components';
import { HUE_OPTIONS, strokeOf, toHue } from '@frameer/lib/hues';
import { useItemsStore } from '@/stores/itemsStore';
import { useTaskListDocStore, useTaskListDoc } from '@/stores/taskListDocStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import type { Section } from '../types';
import { addSection, deleteSection, editSection, moveSection } from './sectionOps';

const iconButton = 'flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-40 disabled:hover:bg-transparent';
const field = 'h-9 min-w-0 flex-1 rounded-[var(--radius-tab)] border border-[var(--line-2)] bg-[var(--paper)] px-3 text-sm text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

function SectionRow({ section, index, count, editing, onEdit, onCancel, onSave, onDelete, onMove }: {
  section: Section;
  index: number;
  count: number;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (name: string, color: string | undefined) => void;
  onDelete: () => void;
  onMove: (direction: -1 | 1) => void;
}) {
  const [name, setName] = useState(section.name);
  const [color, setColor] = useState(toHue(section.color) ?? '');
  if (editing) {
    return (
      <li className="flex flex-col gap-2 rounded-[var(--radius-thumb)] border border-[var(--coral-line)] p-3">
        <ColorPicker options={HUE_OPTIONS} selectedColor={color} onChange={setColor} className="gap-1.5" />
        <div className="flex items-center gap-2">
          <input
            aria-label="Section name"
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && name.trim()) onSave(name.trim(), color || undefined);
              if (event.key === 'Escape') onCancel();
            }}
            className={field}
          />
          <button type="button" onClick={() => name.trim() && onSave(name.trim(), color || undefined)} className="h-9 rounded-full bg-[var(--coral-strong)] px-4 text-sm font-medium text-white focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:outline-none">
            Save
          </button>
          <button type="button" onClick={onCancel} className="h-9 rounded-full px-3 text-sm text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Cancel
          </button>
        </div>
      </li>
    );
  }
  return (
    <li className="flex items-center gap-2 rounded-[var(--radius-thumb)] border border-[var(--line)] px-3 py-2">
      <span className="h-3.5 w-3.5 flex-shrink-0 rounded-full border border-[var(--line-2)]" style={section.color ? { backgroundColor: strokeOf(section.color) } : undefined} aria-hidden="true" />
      <button type="button" onClick={onEdit} className="min-w-0 flex-1 truncate rounded text-left text-sm font-medium text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none" aria-label={`Edit section ${section.name}`}>
        {section.name}
      </button>
      <button type="button" className={iconButton} aria-label={`Move ${section.name} up`} disabled={index === 0} onClick={() => onMove(-1)}>
        <ArrowUp className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
      </button>
      <button type="button" className={iconButton} aria-label={`Move ${section.name} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
        <ArrowDown className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
      </button>
      <button type="button" className={`${iconButton} hover:!text-[var(--coral-ink)]`} aria-label={`Delete section ${section.name}`} onClick={onDelete}>
        <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
      </button>
    </li>
  );
}

function SectionManager({ listId, onClose }: { listId: string; onClose: () => void }) {
  const doc = useTaskListDoc(listId);
  const list = useItemsStore((s) => s.byId[listId]);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('');
  const sections = doc?.sections ?? [];
  const save = (next: Section[]) => void useTaskListDocStore.getState().update(listId, { sections: next });

  const add = () => {
    if (!name.trim()) return;
    save(addSection(sections, name.trim(), color || undefined));
    setName('');
    setColor('');
    setAdding(false);
  };

  return (
    <Modal isOpen onClose={onClose} size="lg" title={list ? `Sections of ${list.name}` : 'Sections'} mobileFullScreen={false}>
      <div className="flex flex-col gap-3">
        <ul aria-label="Sections" className="flex flex-col gap-2">
          {sections.map((section, index) => (
            <SectionRow
              key={section.id}
              section={section}
              index={index}
              count={sections.length}
              editing={editing === section.id}
              onEdit={() => setEditing(section.id)}
              onCancel={() => setEditing(null)}
              onSave={(nextName, nextColor) => {
                save(editSection(sections, section.id, nextName, nextColor));
                setEditing(null);
              }}
              onDelete={() => {
                const before = sections;
                save(deleteSection(sections, section.id));
                toastSuccess(`Deleted section “${section.name}”`, () => save(before));
              }}
              onMove={(direction) => {
                const target = sections[index + direction];
                if (target) save(moveSection(sections, section.id, target.id));
              }}
            />
          ))}
          {sections.length === 0 && !adding ? <li className="px-1 py-2 text-sm text-[var(--ink-2)]">No sections yet. Sections are the columns of the board and the groups of the list.</li> : null}
        </ul>

        {adding ? (
          <div className="flex flex-col gap-2 rounded-[var(--radius-thumb)] border border-dashed border-[var(--coral-line)] p-3">
            <ColorPicker options={HUE_OPTIONS} selectedColor={color} onChange={setColor} className="gap-1.5" />
            <div className="flex items-center gap-2">
              <input
                aria-label="Section name"
                autoFocus
                placeholder="Section name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') add();
                  if (event.key === 'Escape') setAdding(false);
                }}
                className={field}
              />
              <button type="button" onClick={add} className="h-9 rounded-full bg-[var(--coral-strong)] px-4 text-sm font-medium text-white focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:outline-none">
                Add section
              </button>
              <button type="button" onClick={() => setAdding(false)} className="h-9 rounded-full px-3 text-sm text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="flex h-10 items-center gap-2 rounded-[var(--radius-thumb)] border border-dashed border-[var(--line-2)] px-3 text-sm font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <Plus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
            Add section
          </button>
        )}
      </div>
    </Modal>
  );
}

/** Mounted once by the shell; shows the manager for the list the task UI store names. */
export function SectionManagerModal() {
  const listId = useTaskUiStore((s) => s.sectionManagerList);
  const close = useTaskUiStore((s) => s.closeSectionManager);
  return listId ? <SectionManager key={listId} listId={listId} onClose={close} /> : null;
}
