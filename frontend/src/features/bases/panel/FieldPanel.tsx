/**
 * @file FieldPanel.tsx
 * @description The side panel stepping into one field of the base, as RecordPanel steps into a record: a back arrow, "Base › Field" with the field's type icon, then one scroll of the field's sections (FieldEditor), or the new-field form (NewFieldForm) while a field is being made. Esc or the arrow returns to what the panel showed before (the open record, else About this base). The panel is wide while it shows a field, as it is for any form.
 * Used by: the base side panel.
 */
import { useEffect } from 'react';
import type { BaseDoc } from '@/items/bases/types';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useBaseRecordStore, type OpenField } from '@/stores/baseRecordStore';
import { FieldTypeIcon } from '../fieldIcons';
import { useRowActions } from '../grid/useRowActions';
import { FieldEditor } from './FieldEditor';
import { createField } from './newField';
import { NewFieldForm } from './NewFieldForm';
import { SubPanelHeader } from './SubPanel';
import { useSubPanel } from './useSubPanel';

interface Props {
  baseId: string;
  baseName: string;
  workspace: string | undefined;
  doc: BaseDoc;
  open: OpenField;
}

export function FieldPanel({ baseId, baseName, workspace, doc, open }: Props) {
  const rows = useBaseRecordStore((s) => s.rows);
  const backToRecord = useBaseRecordStore((s) => s.openRowId !== null);
  const closeField = useBaseRecordStore((s) => s.closeField);
  const actions = useRowActions(baseId);
  const update = actions.updateDoc;
  const field = open.kind === 'field' ? doc.fields[open.id] : undefined;
  const gone = open.kind === 'field' && (!field || field.deleted === true);

  // A field deleted (here, by a collaborator or by undo) leaves nothing to show: back to what was there.
  useEffect(() => {
    if (gone) closeField();
  }, [gone, closeField]);

  // The field's settings are a form: the panel is wide while it shows one, and Esc returns.
  useSubPanel(closeField);

  const title = field ? field.name : 'New field';
  return (
    <div data-testid="field-panel" className="flex flex-col">
      <SubPanelHeader
        backLabel={backToRecord ? 'Back to the record' : 'Back to the base'}
        backTestId="field-back"
        onBack={closeField}
        crumb={baseName}
        icon={field ? <FieldTypeIcon type={field.type} className="h-4 w-4 text-[var(--ink-2)]" /> : null}
        title={title}
        titleTestId="field-panel-title"
      />
      <div className="flex min-w-0 flex-col px-[18px] pb-[18px] pt-4">
        {open.kind === 'new' ? (
          <NewFieldForm
            doc={doc}
            baseId={baseId}
            workspace={workspace}
            sampleRows={rows}
            place={open.place}
            onCreate={(name, type, config, reverse) => {
              const id = createField({ baseId, baseName, name, type, config, reverse, place: open.place }, update);
              if (id) useBaseRecordStore.getState().openField({ kind: 'field', id });
            }}
          />
        ) : field && !gone ? (
          <FieldEditor
            key={field.id}
            baseId={baseId}
            workspace={workspace}
            doc={doc}
            field={field}
            sampleRows={rows}
            update={update}
            onConverted={() => void useBaseDocStore.getState().refresh(baseId)}
            onDeleted={closeField}
          />
        ) : null}
      </div>
    </div>
  );
}
