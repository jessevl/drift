/**
 * @file FieldEditor.tsx
 * @description The sections of an existing field in the side panel, in one scroll: name and description; the type (a change the server can convert shows its preview first, "Convert field" applies it); the type's settings (number format, date, rating, members, a page field's folder and template) or its options (select, multi-select, status); a formula's editor or a link, lookup or rollup's settings with "Save field settings"; read-only; and Delete field last. Each control saves the way it always has: names, descriptions and settings at once, a formula or link on Save, a conversion on "Convert field".
 * Used by: the field panel.
 */
import { useState } from 'react';
import { Trash2 } from '@/items/icons/lucide';
import type { BaseDoc, BaseRow, FieldConfig, FieldDef, FieldType } from '@/items/bases/types';
import { ADDABLE_FIELD_TYPES, deleteField, renameField, setFieldConfig, setFieldDescription, setFieldReadOnly, setFieldType } from '../docOps';
import { FieldTypeSelect } from '../FieldTypeSelect';
import { ConvertPreview } from '../panels/ConvertPreview';
import { FieldConfigEditor } from '../panels/FieldConfig';
import { FieldSettings } from '../panels/FieldSettings';
import { PageFieldConfig } from '../panels/PageFieldConfig';
import { isConvertible, pendingConversion } from '../panels/convertTypes';
import { NEEDS_CONFIG, SETTINGS_TYPES, configProblem } from '../panels/fieldConfigModel';
import { Section } from './FieldSection';
import { FOCUS, INPUT, LABEL, NOTE, PRIMARY, SELECT, TEXTAREA } from './fieldPanelStyles';

const OPTION_TYPES: ReadonlySet<FieldType> = new Set(['select', 'multiSelect', 'status']);
const CONFIG_LABEL: Partial<Record<FieldType, string>> = { formula: 'Formula', relation: 'Link', lookup: 'Lookup', rollup: 'Rollup' };

interface Props {
  baseId: string;
  workspace: string | undefined;
  doc: BaseDoc;
  field: FieldDef;
  sampleRows: BaseRow[];
  /** Changes the document as one undo step. */
  update: (change: (doc: BaseDoc) => BaseDoc, label: string) => void;
  /** The server rewrote cells (a conversion, a merged or deleted option): read the document again. */
  onConverted: () => void;
  /** The field was deleted: the panel goes back. */
  onDeleted: () => void;
}

export function FieldEditor({ baseId, workspace, doc, field, sampleRows, update, onConverted, onDeleted }: Props) {
  const primary = field.id === doc.primaryField;
  const pending = pendingConversion(doc, field.id);
  const [convertTo, setConvertTo] = useState<FieldType | null>(pending ?? null);
  const setConfig = (config: FieldConfig) => update((d) => setFieldConfig(d, field.id, config), 'Change field settings');
  const changeType = (type: FieldType) => update((d) => setFieldType(d, field.id, type), 'Change field type');
  const settings = SETTINGS_TYPES.has(field.type) && pending === undefined;

  return (
    <div className="flex flex-col gap-4" data-testid="field-editor">
      <Section label="Name and description">
        <label className={LABEL}>
          Name
          <input
            key={`${field.id}:${field.name}`}
            aria-label="Field name"
            defaultValue={field.name}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== field.name && update((d) => renameField(d, field.id, e.target.value), 'Rename field')}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className={INPUT}
          />
        </label>
        <label className={LABEL}>
          Description
          <textarea
            key={`${field.id}:${field.description ?? ''}`}
            aria-label="Field description"
            placeholder="What this field holds (shown on the column header)"
            defaultValue={field.description ?? ''}
            rows={2}
            onBlur={(e) => e.target.value.trim() !== (field.description ?? '') && update((d) => setFieldDescription(d, field.id, e.target.value), 'Describe field')}
            className={TEXTAREA}
          />
        </label>
      </Section>

      <Section label="Type">
        <FieldTypeSelect
          aria-label="Field type"
          value={field.type}
          types={ADDABLE_FIELD_TYPES}
          disabled={primary || pending !== undefined}
          className={SELECT}
          onChange={(next) => {
            if (next === field.type) return;
            if (isConvertible(field.type, next)) setConvertTo(next);
            else changeType(next);
          }}
        />
        {primary ? <p className={NOTE}>The primary field names each record, so its type stays as it is.</p> : null}
        {pending ? (
          <p role="status" className={NOTE} data-testid="converting-note">
            A conversion to {pending} did not finish. Finish it to change the type; the cells converted so far stay as they are.
          </p>
        ) : null}
        {convertTo ? (
          <ConvertPreview
            key={convertTo}
            baseId={baseId}
            fieldId={field.id}
            to={convertTo}
            toLabel={ADDABLE_FIELD_TYPES.find((t) => t.type === convertTo)?.label ?? convertTo}
            onApplied={() => {
              setConvertTo(null);
              onConverted();
            }}
            onChangeAnyway={() => {
              changeType(convertTo);
              setConvertTo(null);
            }}
            onCancel={() => setConvertTo(null)}
          />
        ) : !primary ? (
          <p className={NOTE}>Changing the type shows what happens to the cells first; cells that do not fit are cleared and keep their text.</p>
        ) : null}
      </Section>

      {settings && OPTION_TYPES.has(field.type) ? (
        // The option manager is a section of its own ("Options").
        <FieldSettings type={field.type} config={field.config} onChange={(patch) => setConfig({ ...field.config, ...patch })} options={{ baseId, field, update, onRewritten: onConverted }} />
      ) : settings || field.type === 'page' ? (
        <Section label="Settings" testId="field-settings">
          {field.type === 'page' ? <PageFieldConfig config={field.config} onChange={setConfig} /> : null}
          {settings ? <FieldSettings type={field.type} config={field.config} onChange={(patch) => setConfig({ ...field.config, ...patch })} /> : null}
        </Section>
      ) : null}

      {NEEDS_CONFIG.has(field.type) ? (
        // Keyed by the type, so a type change starts from the new type's settings rather than a stale draft.
        <ComputedSection key={`${field.id}:${field.type}`} baseId={baseId} workspace={workspace} doc={doc} field={field} sampleRows={sampleRows} onSave={setConfig} />
      ) : null}

      <Section label="Editing">
        <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
          <input type="checkbox" className="accent-[var(--coral)]" aria-label="Read-only field" checked={field.readOnly === true} onChange={(e) => update((d) => setFieldReadOnly(d, field.id, e.target.checked), 'Change field settings')} />
          Read-only (cells cannot be edited)
        </label>
      </Section>

      {!primary ? (
        <button
          type="button"
          data-testid="delete-field"
          onClick={() => {
            update((d) => deleteField(d, field.id), 'Delete field');
            onDeleted();
          }}
          className={`flex h-9 items-center justify-center gap-2 self-start rounded-full border border-[var(--line-2)] px-4 text-[13px] font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] ${FOCUS}`}
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          Delete field
        </button>
      ) : null}
    </div>
  );
}

/** A formula's editor, or a link, lookup or rollup's settings: a draft that "Save field settings" writes once it is complete. */
function ComputedSection({ baseId, workspace, doc, field, sampleRows, onSave }: { baseId: string; workspace: string | undefined; doc: BaseDoc; field: FieldDef; sampleRows: BaseRow[]; onSave: (config: FieldConfig) => void }) {
  const [draft, setDraft] = useState<FieldConfig>(field.config);
  const problem = configProblem(doc, baseId, field, field.type, draft);
  return (
    <Section label={CONFIG_LABEL[field.type] ?? 'Settings'} testId="field-config">
      <FieldConfigEditor doc={doc} baseId={baseId} workspace={workspace} field={field} type={field.type} config={draft} onChange={setDraft} sampleRows={sampleRows} />
      <button type="button" disabled={problem !== '' || JSON.stringify(draft) === JSON.stringify(field.config)} onClick={() => onSave(draft)} className={PRIMARY} data-testid="save-field-config">
        Save field settings
      </button>
    </Section>
  );
}
