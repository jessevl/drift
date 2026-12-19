/**
 * @file FieldSettings.tsx
 * @description The settings of the plain field types, in the field panel (a new field's form and an existing field's sections): the number format (NumberFormatControls), the date format and time (DateFormatControls), a rating's highest value and symbol, whether a member field takes several people, and the options of a choice field (OptionManager, for an existing field). A change applies at once.
 * Used by: the field panel.
 */
import { Select } from '@frameer/components/ui';
import type { BaseDoc, FieldConfig, FieldDef, FieldType } from '@/items/bases/types';
import { DateFormatControls } from './DateFormatControls';
import { NumberFormatControls } from './NumberFormatControls';
import { OptionManager } from './OptionManager';
import { SETTING_LABEL, SETTING_SELECT } from './settingStyles';

interface Props {
  type: FieldType;
  config: FieldConfig;
  onChange: (patch: Partial<FieldConfig>) => void;
  /** The field being edited, for its options; absent while a field is being added. */
  options?: { baseId: string; field: FieldDef; update: (change: (doc: BaseDoc) => BaseDoc, label: string) => void; onRewritten: () => void };
}

export function FieldSettings({ type, config, onChange, options }: Props) {
  switch (type) {
    case 'number':
      return <NumberFormatControls config={config} onChange={onChange} />;
    case 'date':
      return <DateFormatControls config={config} onChange={onChange} />;
    case 'rating':
      return (
        <div className="flex gap-2" data-testid="rating-settings">
          <label className={`${SETTING_LABEL} flex-1`}>
            Highest rating
            <Select aria-label="Highest rating" value={String(config.max ?? 5)} onChange={(v) => onChange({ max: Number(v) })} className={SETTING_SELECT}>
              {Array.from({ length: 10 }, (_, i) => (
                <Select.Option key={i + 1} value={String(i + 1)}>
                  {String(i + 1)}
                </Select.Option>
              ))}
            </Select>
          </label>
          <label className={`${SETTING_LABEL} flex-1`}>
            Symbol
            <Select aria-label="Rating symbol" value={config.icon ?? 'star'} onChange={(v) => onChange({ icon: v === 'heart' || v === 'circle' ? v : undefined })} className={SETTING_SELECT}>
              <Select.Option value="star">Stars</Select.Option>
              <Select.Option value="heart">Hearts</Select.Option>
              <Select.Option value="circle">Dots</Select.Option>
            </Select>
          </label>
        </div>
      );
    case 'member':
      return (
        <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
          <input type="checkbox" className="accent-[var(--coral)]" checked={config.multiple === true} onChange={(e) => onChange({ multiple: e.target.checked || undefined })} />
          Allow several members
        </label>
      );
    case 'select':
    case 'multiSelect':
    case 'status':
      return options ? <OptionManager baseId={options.baseId} field={options.field} update={options.update} onRewritten={options.onRewritten} /> : null;
    default:
      return null;
  }
}
