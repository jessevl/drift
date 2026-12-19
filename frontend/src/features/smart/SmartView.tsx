/**
 * @file SmartView.tsx
 * @description The view of a `.dsmart` item at `/i/$id`: the saved question and its live results, "Edit rules" opens the rules as a sheet in the side panel; the full rule editor takes the stage while the sheet's "Open full editor" (or a new folder) has it on.
 * Used by: the item view slot of the `smart` type.
 */
import { useMemo } from 'react';
import { ItemGlyph } from '@/items/ItemGlyph';
import { splitExtension } from '@/items/registry';
import { stageScroll } from '@frameer/shell/stageScroll';
import { STAGE_SCROLL_PT18 } from '@/lib/stageScroll';
import { useItemsStore } from '@/stores/itemsStore';
import { useSmartDoc, useSmartDocStore } from '@/stores/smartDocStore';
import { openRulesSheet } from '@/items/smart/openRulesSheet';
import { useSmartUiStore } from '@/stores/smartUiStore';
import { SmartEditor } from './SmartEditor';
import { SmartSavedView } from './SmartSavedView';
import { emptySmartDoc } from '@/items/smartDoc';

export function SmartView({ itemId }: { itemId: string }) {
  const item = useItemsStore((s) => s.byId[itemId]);
  const doc = useSmartDoc(itemId);
  const editing = useSmartUiStore((s) => s.editing[itemId] === true);
  const question = useMemo(() => ({ id: itemId }), [itemId]);

  if (!item || doc === undefined) return <p className="px-6 pt-6 text-sm text-[var(--ink-2)]">Opening the smart folder…</p>;
  if (editing) return <SmartEditor itemId={itemId} stored={doc ?? emptySmartDoc()} />;

  const name = splitExtension(item.name, item.type).base;
  // Rules that can be read open as a sheet in the side panel; rules that cannot start over in the full editor.
  const edit = () => useSmartUiStore.getState().startEdit(itemId);
  const editRules = () => openRulesSheet(item);
  if (doc === null) {
    return (
      <div {...stageScroll} className={`flex flex-col gap-3 px-6 ${STAGE_SCROLL_PT18}`}>
        <h1 className="text-[30px] font-bold tracking-[-0.025em] text-[var(--ink)]">{name}</h1>
        <p className="text-sm text-[var(--ink-2)]">These rules cannot be read. You can start them over.</p>
        <button type="button" onClick={edit} className="self-start rounded-[10px] bg-[var(--coral-strong)] px-3.5 py-2 text-[13.5px] font-semibold text-[var(--color-button-primary-text)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Edit rules
        </button>
      </div>
    );
  }
  return <SmartSavedView name={name} glyph={<ItemGlyph item={item} size="lg" />} doc={doc} question={question} onChange={(next) => void useSmartDocStore.getState().save(itemId, next)} primary={{ label: 'Edit rules', onClick: editRules }} />;
}
