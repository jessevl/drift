/**
 * @file DateFormatControls.tsx
 * @description The date settings of a field: whether a time of day is kept, and how the date shows (medium, short, long or ISO), each choice labelled with today as this viewer's locale writes it. Reads and writes the `time` and `dateFormat` keys of a field configuration, so it serves date fields and the result format of computed fields alike.
 * Used by: the field settings (FieldSettings.tsx); reusable for formula and rollup results.
 */
import { Select } from '@frameer/components/ui';
import type { FieldConfig } from '@/items/bases/types';
import { formatIsoDate, type DateStyle } from '@/items/bases/localeText';
import { SETTING_LABEL, SETTING_SELECT } from './settingStyles';

const STYLES: { id: DateStyle; label: string }[] = [
  { id: 'medium', label: 'Medium' },
  { id: 'short', label: 'Numeric' },
  { id: 'long', label: 'Long' },
  { id: 'iso', label: 'ISO' },
];

const pad = (n: number) => String(n).padStart(2, '0');

/** Now as an ISO date-time on this device, for the previews. */
function nowIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface Props {
  config: FieldConfig;
  onChange: (patch: Partial<FieldConfig>) => void;
}

export function DateFormatControls({ config, onChange }: Props) {
  const now = nowIso();
  const withTime = config.time === true;
  return (
    <div className="flex flex-col gap-2" data-testid="date-format">
      <label className={SETTING_LABEL}>
        Date format
        <Select aria-label="Date format" value={config.dateFormat ?? 'medium'} onChange={(v) => onChange({ dateFormat: v === 'medium' ? undefined : (v as DateStyle) })} className={SETTING_SELECT}>
          {STYLES.map((s) => (
            <Select.Option key={s.id} value={s.id}>
              {`${s.label} · ${formatIsoDate(withTime ? now : now.slice(0, 10), { style: s.id, withTime })}`}
            </Select.Option>
          ))}
        </Select>
      </label>
      <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
        <input type="checkbox" className="accent-[var(--coral)]" checked={withTime} onChange={(e) => onChange({ time: e.target.checked || undefined })} />
        Include time
      </label>
    </div>
  );
}
