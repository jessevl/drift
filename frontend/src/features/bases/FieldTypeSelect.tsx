/**
 * @file FieldTypeSelect.tsx
 * @description The one picker of a field type: Frameer's Select with each type's icon before its label, in the trigger and in the list, so a type reads the same here as in a column header.
 * Used by: the field panel (a field's type, a new field's type) and the import wizard's mapping step.
 */
import { Select } from '@frameer/components/ui';
import type { FieldType } from '@/items/bases/types';
import { FieldTypeIcon } from './fieldIcons';
import { fieldTypeLabel } from './fieldLabels';

interface Props {
  value: FieldType;
  /** The types offered, in order, with their labels. */
  types: readonly { type: FieldType; label: string }[];
  onChange: (type: FieldType) => void;
  'aria-label': string;
  disabled?: boolean;
  className?: string;
}

export function FieldTypeSelect({ value, types, onChange, disabled, className, 'aria-label': label }: Props) {
  // A field of a type that cannot be chosen (a reverse relation's) still shows what it is.
  const listed = types.some((t) => t.type === value) ? types : [{ type: value, label: fieldTypeLabel({ id: '', name: '', type: value, config: {} }) }, ...types];
  return (
    <Select
      aria-label={label}
      value={value}
      disabled={disabled}
      className={className}
      onChange={(v) => {
        const next = listed.find((t) => t.type === v);
        if (next) onChange(next.type);
      }}
    >
      {listed.map((t) => (
        <Select.Option key={t.type} value={t.type} icon={<FieldTypeIcon type={t.type} className="h-4 w-4" />}>
          {t.label}
        </Select.Option>
      ))}
    </Select>
  );
}
