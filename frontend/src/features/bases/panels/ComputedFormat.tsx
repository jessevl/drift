/**
 * @file ComputedFormat.tsx
 * @description How a formula, lookup or rollup shows its values, offered by its result type: a number result gets the number format controls, a date result the date controls (the same ones number and date fields use). The result type itself is inferred (resultTypes.ts) and shown as a label.
 * Used by: the field settings editor (FieldConfig).
 */
import { stored } from '@/items/bases/formula/types';
import { valueType } from '@/items/bases/resultTypes';
import type { BaseDoc, FieldConfig as Config, FieldDef, FieldType } from '@/items/bases/types';
import { DateFormatControls } from './DateFormatControls';
import { NumberFormatControls } from './NumberFormatControls';

const LABEL: Record<string, string> = { number: 'a number', text: 'text', boolean: 'true or false', date: 'a date', list: 'a list' };

interface Props {
  doc: BaseDoc;
  field: FieldDef | null;
  type: FieldType;
  config: Config;
  set: (patch: Config) => void;
}

export function ComputedFormat({ doc, field, type, config, set }: Props) {
  const draft: FieldDef = { id: field?.id ?? '__new', name: field?.name ?? 'New field', type, config: { ...config, resultType: undefined } };
  const rt = stored(valueType(doc, draft));
  return (
    <div className="flex flex-col gap-2" data-testid="computed-format">
      <p className="text-xs text-[var(--ink-2)]" data-testid="computed-result-type">
        Holds {LABEL[rt] ?? rt}.
      </p>
      {rt === 'number' ? <NumberFormatControls config={config} onChange={set} /> : null}
      {rt === 'date' ? <DateFormatControls config={config} onChange={set} /> : null}
    </div>
  );
}
