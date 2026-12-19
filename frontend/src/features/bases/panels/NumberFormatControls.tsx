/**
 * @file NumberFormatControls.tsx
 * @description The number format of a field: plain number, currency (any ISO 4217 code the browser knows) or percent, the decimals, whether thousands are grouped (the separator follows the viewer's locale), and a preview of a sample value as this viewer sees it. Reads and writes the `format`, `currency`, `decimals` and `grouping` keys of a field configuration, so it serves number fields and the result format of computed fields alike.
 * Used by: the field settings (FieldSettings.tsx); reusable for formula and rollup results.
 */
import { Select } from '@frameer/components/ui';
import { formatNumber } from '@/items/bases/format';
import type { FieldConfig } from '@/items/bases/types';
import { SETTING_LABEL, SETTING_SELECT } from './settingStyles';

/** A short list for browsers that cannot list their currencies. */
const COMMON_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CNY', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'PLN', 'INR', 'BRL'];

/** The ISO 4217 currency codes the browser can format. */
function currencyCodes(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  try {
    return supported ? supported('currency') : COMMON_CURRENCIES;
  } catch {
    return COMMON_CURRENCIES;
  }
}

/** The name of a currency in the viewer's language ("Euro"), or the code. */
function currencyName(code: string): string {
  try {
    return new Intl.DisplayNames(undefined, { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The sample a preview shows: a large number, or 12.5 for a percent (a percent field stores 12.5 for 12.5 %). */
function previewNumber(config: FieldConfig): string {
  const sample = config.format === 'percent' ? 12.5 : 1234567.891;
  return formatNumber(sample, { id: 'preview', name: 'Preview', type: 'number', config });
}

interface Props {
  config: FieldConfig;
  onChange: (patch: Partial<FieldConfig>) => void;
}

export function NumberFormatControls({ config, onChange }: Props) {
  const format = config.format ?? 'number';
  const codes = currencyCodes();
  return (
    <div className="flex flex-col gap-2" data-testid="number-format">
      <label className={SETTING_LABEL}>
        Format
        <Select aria-label="Number format" value={format} onChange={(v) => onChange({ format: v === 'currency' || v === 'percent' ? v : 'number' })} className={SETTING_SELECT}>
          <Select.Option value="number">Number</Select.Option>
          <Select.Option value="currency">Currency</Select.Option>
          <Select.Option value="percent">Percent</Select.Option>
        </Select>
      </label>
      {format === 'currency' ? (
        <label className={SETTING_LABEL}>
          Currency
          <Select aria-label="Currency" value={config.currency ?? 'USD'} onChange={(v) => onChange({ currency: v })} className={SETTING_SELECT}>
            {codes.map((code) => (
              <Select.Option key={code} value={code}>
                {`${code} · ${currencyName(code)}`}
              </Select.Option>
            ))}
          </Select>
        </label>
      ) : null}
      <label className={SETTING_LABEL}>
        Decimals
        <Select aria-label="Decimals" value={typeof config.decimals === 'number' ? String(config.decimals) : 'auto'} onChange={(v) => onChange({ decimals: v === 'auto' ? undefined : Number(v) })} className={SETTING_SELECT}>
          <Select.Option value="auto">As entered</Select.Option>
          {[0, 1, 2, 3, 4, 5, 6].map((n) => (
            <Select.Option key={n} value={String(n)}>
              {String(n)}
            </Select.Option>
          ))}
        </Select>
      </label>
      <label className="flex items-center gap-2 text-[13px] text-[var(--ink)]">
        <input type="checkbox" className="accent-[var(--coral)]" checked={config.grouping !== false} onChange={(e) => onChange({ grouping: e.target.checked ? undefined : false })} />
        Thousands separator (as your language writes it)
      </label>
      <p className="text-xs text-[var(--ink-2)]" data-testid="number-preview">
        Shows as <span className="font-medium tabular-nums text-[var(--ink)]">{previewNumber(config)}</span>
      </p>
    </div>
  );
}
