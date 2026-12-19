/**
 * @file MappingStep.tsx
 * @description The mapping step of the import wizard: one row per file column with a sample of its values, where it goes (skip, an existing field, or a new field) and, for a new field, the detected type with a menu to change it (each type with its icon) (a column whose workbook formula translated can also be a formula field). For an existing base, whether rows are added or update the records that match on a field, with a dry run that counts what would happen.
 * Used by: the import wizard.
 */
import { liveFields, type BaseDoc, type FieldDef } from '@/items/bases/types';
import { Select } from '@frameer/components/ui';
import { Button } from '@frameer/components';
import { FieldTypeIcon } from '../fieldIcons';
import { fieldTypeLabel } from '../fieldLabels';
import { FieldTypeSelect } from '../FieldTypeSelect';
import { IMPORT_TYPES, importable, type ColumnTarget } from './convert';
import type { UpsertPreview } from './runImport';
import type { ColumnProfile } from './sheetTable';
import { CONTROL } from './wizardStyles';

interface Props {
  doc: BaseDoc;
  columns: ColumnProfile[];
  targets: ColumnTarget[];
  onChange: (column: number, target: ColumnTarget) => void;
}

/** The type of the existing field a column goes to, as its icon and label. */
function ExistingType({ field }: { field: FieldDef | undefined }) {
  if (!field) return null;
  return (
    <span className="flex items-center gap-1.5 text-[var(--ink-2)]">
      <FieldTypeIcon type={field.type} className="h-4 w-4" />
      {fieldTypeLabel(field)}
    </span>
  );
}

export function MappingStep({ doc, columns, targets, onChange }: Props) {
  const fields = liveFields(doc).filter(importable);
  return (
    <table className="w-full text-left text-[13px]" data-testid="import-mapping">
      <caption className="sr-only">Where each column of the file goes</caption>
      <thead>
        <tr className="text-xs text-[var(--ink-2)]">
          <th scope="col" className="pb-1 font-medium">Column in the file</th>
          <th scope="col" className="pb-1 font-medium">Goes to</th>
          <th scope="col" className="pb-1 font-medium">Type</th>
        </tr>
      </thead>
      <tbody>
        {columns.map((column, col) => {
          const header = column.header;
          const target = targets[col] ?? { kind: 'skip' };
          const value = target.kind === 'skip' ? 'skip' : target.kind === 'field' ? `field:${target.fieldId}` : 'new';
          const formula = column.formula?.kind === 'formula' ? column.formula.formula : undefined;
          const types = formula ? [...IMPORT_TYPES, { type: 'formula' as const, label: 'Formula' }] : IMPORT_TYPES;
          return (
            <tr key={col} className="border-t border-[var(--line)] align-top">
              <td className="py-2 pr-3">
                <div className="font-medium text-[var(--ink)]">{header}</div>
                <div className="max-w-[220px] truncate text-xs text-[var(--ink-2)]">{column.sample || 'No values'}</div>
              </td>
              <td className="py-2 pr-3">
                <Select
                  aria-label={`Where ${header} goes`}
                  value={value}
                  onChange={(v) => {
                    if (v === 'skip') onChange(col, { kind: 'skip' });
                    else if (v === 'new') onChange(col, { kind: 'new', name: header, type: target.kind === 'new' ? target.type : column.detected.type, ...(formula ? { formula } : {}) });
                    else onChange(col, { kind: 'field', fieldId: v.slice('field:'.length) });
                  }}
                  className={`${CONTROL} w-44`}
                >
                  <Select.Option value="skip">Do not import</Select.Option>
                  <Select.Option value="new">New field</Select.Option>
                  {fields.map((f) => (
                    <Select.Option key={f.id} value={`field:${f.id}`} icon={<FieldTypeIcon type={f.type} className="h-4 w-4" />}>
                      {f.name}
                    </Select.Option>
                  ))}
                </Select>
              </td>
              <td className="py-2">
                {target.kind === 'new' ? (
                  <FieldTypeSelect aria-label={`Type of ${header}`} value={target.type} types={types} onChange={(type) => onChange(col, { ...target, type, ...(formula ? { formula } : {}) })} className={`${CONTROL} w-36`} />
                ) : target.kind === 'field' && doc.fields[target.fieldId] ? (
                  <ExistingType field={doc.fields[target.fieldId]} />
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

interface UpdateProps {
  keys: FieldDef[];
  /** The field to match on, or null to add every row. */
  upsertKey: string | null;
  onKey: (key: string | null) => void;
  preview: UpsertPreview | null;
  checking: boolean;
  onCheck: () => void;
  duplicates: { count: number; examples: string[] } | null;
}

/** "Add as new records" or "Update records that match on <field>", with the dry run's counts. */
export function UpdateChoice({ keys, upsertKey, onKey, preview, checking, onCheck, duplicates }: UpdateProps) {
  return (
    <fieldset className="flex flex-col gap-1.5 text-[13px] text-[var(--ink)]" data-testid="import-mode">
      <legend className="sr-only">Add or update</legend>
      <label className="flex items-center gap-1.5">
        <input type="radio" name="import-mode" className="accent-[var(--coral)]" checked={upsertKey === null} onChange={() => onKey(null)} /> Add as new records
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="flex items-center gap-1.5">
          <input type="radio" name="import-mode" className="accent-[var(--coral)]" disabled={keys.length === 0} checked={upsertKey !== null} onChange={() => onKey(keys[0]?.id ?? null)} /> Update records that match on
        </label>
        <Select aria-label="Field to match on" value={upsertKey ?? keys[0]?.id ?? ''} onChange={(v) => onKey(v)} className={`${CONTROL} w-40`} disabled={keys.length === 0}>
          {keys.map((f) => (
            <Select.Option key={f.id} value={f.id}>
              {f.name}
            </Select.Option>
          ))}
        </Select>
        {upsertKey !== null ? (
          <Button type="button" variant="ghost" size="sm" onClick={onCheck} disabled={checking}>
            {checking ? 'Checking…' : 'Check'}
          </Button>
        ) : null}
      </div>
      {keys.length === 0 ? <p className="text-xs text-[var(--ink-2)]">Map a column to an existing text, number, date or select field to update by it.</p> : null}
      {upsertKey !== null && preview ? (
        <p className="text-xs text-[var(--ink-2)]" role="status" data-testid="import-dry-run">
          {preview.created.toLocaleString()} new, {preview.updated.toLocaleString()} updated, {preview.unchanged.toLocaleString()} unchanged
        </p>
      ) : null}
      {upsertKey !== null && duplicates && duplicates.count > 0 ? (
        <p className="text-xs text-[var(--ink-2)]">
          {duplicates.count.toLocaleString()} rows repeat a value of the file ({duplicates.examples.slice(0, 3).join(', ')}); the last of each wins.
        </p>
      ) : null}
    </fieldset>
  );
}
