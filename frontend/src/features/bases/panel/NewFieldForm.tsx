/**
 * @file NewFieldForm.tsx
 * @description The side panel's "New field" state: a name, the type (with each type's icon) and the settings the type needs before it can exist (a formula's expression, a link's base and its reverse field, a lookup or rollup's link and field, a number's format, a rating's scale…), then "Create field". Nothing is written until then; the new field then opens in the panel, in its place when it was asked for to the left or right of a column.
 * Used by: the field panel.
 */
import { useState } from 'react';
import type { BaseDoc, BaseRow, FieldConfig, FieldType } from '@/items/bases/types';
import type { NewFieldPlace } from '@/stores/baseRecordStore';
import { ADDABLE_FIELD_TYPES, defaultConfig } from '../docOps';
import { FieldTypeSelect } from '../FieldTypeSelect';
import { FieldConfigEditor } from '../panels/FieldConfig';
import { FieldSettings } from '../panels/FieldSettings';
import { NEEDS_CONFIG, SETTINGS_TYPES, configProblem } from '../panels/fieldConfigModel';
import { Section } from './FieldSection';
import { INPUT, NOTE, PRIMARY, SELECT } from './fieldPanelStyles';

const OPTION_TYPES: ReadonlySet<FieldType> = new Set(['select', 'multiSelect', 'status']);

interface Props {
  doc: BaseDoc;
  baseId: string;
  workspace: string | undefined;
  sampleRows: BaseRow[];
  place?: NewFieldPlace;
  onCreate: (name: string, type: FieldType, config: FieldConfig, reverse: boolean) => void;
}

export function NewFieldForm({ doc, baseId, workspace, sampleRows, place, onCreate }: Props) {
  const [name, setName] = useState('');
  const [type, setType] = useState<FieldType>('text');
  const [config, setConfig] = useState<FieldConfig>(() => defaultConfig('text'));
  const [reverse, setReverse] = useState(false);
  const problem = NEEDS_CONFIG.has(type) ? configProblem(doc, baseId, null, type, config) : '';
  const next = place ? doc.fields[place.next] : undefined;
  return (
    <form
      className="flex flex-col gap-4"
      data-testid="add-field-panel"
      onSubmit={(e) => {
        e.preventDefault();
        if (!problem) onCreate(name, type, config, reverse);
      }}
    >
      {next && place ? <p className={NOTE}>The new field goes to the {place.side} of {next.name}.</p> : null}
      <Section label="Name">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Field name" aria-label="Field name" className={INPUT} />
      </Section>
      <Section label="Type">
        <FieldTypeSelect
          aria-label="Field type"
          value={type}
          types={ADDABLE_FIELD_TYPES}
          className={SELECT}
          onChange={(t) => {
            setType(t);
            setConfig(defaultConfig(t));
          }}
        />
      </Section>
      {SETTINGS_TYPES.has(type) && !OPTION_TYPES.has(type) ? (
        <Section label="Settings">
          <FieldSettings type={type} config={config} onChange={(patch) => setConfig({ ...config, ...patch })} />
        </Section>
      ) : null}
      {NEEDS_CONFIG.has(type) ? (
        <Section label={type === 'formula' ? 'Formula' : 'Settings'}>
          <FieldConfigEditor doc={doc} baseId={baseId} workspace={workspace} field={null} type={type} config={config} onChange={setConfig} reverse={reverse} onReverse={setReverse} sampleRows={sampleRows} />
        </Section>
      ) : null}
      {OPTION_TYPES.has(type) ? <p className={NOTE}>Add its options once the field exists, here or by typing them into a cell.</p> : null}
      <button type="submit" disabled={problem !== ''} className={PRIMARY}>
        Create field
      </button>
    </form>
  );
}
