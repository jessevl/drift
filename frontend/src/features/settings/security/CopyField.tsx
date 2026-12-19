/**
 * @file CopyField.tsx
 * @description A read-only field with a copy button, used for the secrets and addresses the security settings show once.
 * Used by: AppPasswordsSettings, AddPhone.
 */
import { useId } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { LineIcon } from '@frameer/icons/LineIcon';
import { FIELD } from '@frameer/settings';

async function copyText(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toastSuccess(`${label} copied`);
  } catch {
    toastError(`Could not copy the ${label.toLowerCase()}. Select it and copy by hand.`);
  }
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[12.5px] font-medium text-[var(--ink-2)]">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input id={id} className={FIELD} value={value} readOnly onFocus={(event) => event.target.select()} />
        <button
          type="button"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() => void copyText(value, label)}
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-[var(--ink-2)] shadow-[0_0_0_1px_var(--line-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] max-sm:h-11 max-sm:w-11"
        >
          <LineIcon name="copy" size={16} inherit />
        </button>
      </div>
    </div>
  );
}
