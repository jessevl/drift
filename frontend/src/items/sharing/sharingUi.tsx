/**
 * @file sharingUi.tsx
 * @description The small components the share dialog and the Shared view have in common: the confirmation's copy field, a status chip, and the dialog's segment, option row and switch.
 * Used by: ShareDialog, LinkPanel, RequestPanel, the Shared view.
 */
import type { ReactNode } from 'react';
import { Check } from '@/items/icons/lucide';
import type { LinkStatus } from '@/api/sharingApi';
import { copyText } from './sharingFormat';
import { Select } from '@frameer/components/ui';

/** The new link, shown once: a coral-soft field with the address and one Copy button. */
export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2" data-testid="share-copy-field">
      <input
        aria-label={label}
        value={value}
        readOnly
        onFocus={(event) => event.target.select()}
        className="h-[42px] min-w-0 flex-1 rounded-xl border border-[var(--coral-line)] bg-[var(--coral-soft)] px-3 font-mono text-[13px] text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      />
      <button
        type="button"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => void copyText(value, label)}
        className="flex h-[42px] items-center rounded-full bg-[var(--coral-strong)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none"
      >
        Copy
      </button>
    </div>
  );
}

/** The confirmation after a link or a request is made: the address, why it is shown once, and the way back. */
export function Created({ title, detail, label, url, note, onBack, backLabel }: { title: string; detail: string; label: string; url: string; note: string; onBack: () => void; backLabel: string }) {
  return (
    <div data-testid="share-created" className="flex flex-col gap-3.5 px-[22px] pb-5 pt-2">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-[var(--coral-strong)] text-[var(--color-button-primary-text)]">
          <Check className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <b className="text-[15px] font-semibold text-[var(--ink)]">{title}</b>
          <span className="truncate text-[12.5px] text-[var(--ink-2)]">{detail}</span>
        </div>
      </div>
      <CopyField label={label} value={url} />
      <p className="text-[12.5px] leading-[1.5] text-[var(--ink-2)]">{note}</p>
      <button type="button" onClick={onBack} className="self-start rounded-full px-3 py-1.5 text-sm font-medium text-[var(--coral-ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        {backLabel}
      </button>
    </div>
  );
}

const LABEL: Record<LinkStatus, string> = { active: 'Active', expired: 'Expired', revoked: 'Revoked', exhausted: 'Limit reached' };

export function StatusChip({ status }: { status: LinkStatus }) {
  return (
    <span data-testid="link-status" className={`inline-flex h-6 items-center rounded-full border px-2.5 text-xs font-medium border-[var(--line-2)] text-[var(--ink-2)]`}>
      {LABEL[status]}
    </span>
  );
}

/** An option of a RowSelect (the themed Select takes its own option element, not a native `<option>`). */
export const RowOption = Select.Option;

/** The select of an option row: the value on the right, named for screen readers by the row's label. */
export function RowSelect({ label, value, onChange, children }: { label: string; value: string | number; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={(v) => onChange(v)}
      className="h-8 rounded-[9px] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-[13px] text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
    >
      {children}
    </Select>
  );
}

/** One option of a form card: its drawing, its name, and the control on the right. `muted` greys it out. */
export function OptionRow({ icon, label, muted = false, onToggle, children }: { icon: ReactNode | null; label: string; muted?: boolean; onToggle?: () => void; children: ReactNode }) {
  return (
    <div className={`flex min-h-10 items-center gap-2.5 text-[13.5px] ${muted ? 'text-[var(--ink-2)]' : 'text-[var(--ink)]'}`}>
      {icon === null ? null : <span className={`flex h-[18px] w-[18px] flex-none items-center justify-center ${muted ? 'opacity-60' : ''}`}>{icon}</span>}
      {/* A row with a switch toggles it from its label too: the 30 px switch alone is a small target. */}
      <span className={`flex-1 ${onToggle ? 'cursor-pointer self-stretch py-2.5' : ''}`} onClick={onToggle}>
        {label}
      </span>
      {children}
    </div>
  );
}

/** A switch: a real button with `role="switch"`. */
export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[18px] w-[30px] flex-none rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 ${checked ? 'bg-[var(--coral-strong)]' : 'bg-[var(--line-2)]'}`}
    >
      <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-[left] ${checked ? 'left-[14px]' : 'left-0.5'}`} />
    </button>
  );
}

/** A two-way segment (paper pill for the pressed one), like the Drive header's display toggle. */
export function Segment<T extends string | boolean>({ label, value, choices, onChange }: { label: string; value: T; choices: { value: T; label: string; icon?: ReactNode }[]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex gap-0.5 rounded-full bg-[var(--paper-3)] p-0.5">
      {choices.map((choice) => (
        <button
          key={String(choice.value)}
          type="button"
          aria-pressed={value === choice.value}
          onClick={() => onChange(choice.value)}
          className={`flex h-8 flex-1 items-center justify-center gap-2 rounded-full px-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            value === choice.value ? 'bg-[var(--paper)] text-[var(--coral-ink)] shadow-[var(--shadow-pill)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          {choice.icon}
          {choice.label}
        </button>
      ))}
    </div>
  );
}
