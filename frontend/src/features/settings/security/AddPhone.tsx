/**
 * @file AddPhone.tsx
 * @description "Add a phone" on Settings › Phones and apps (a row of Frameer's settings kit, and the steps in place under it): makes a one-time link code, shows it as a QR code and as copyable text with a countdown, waits until a phone claims it, and then says "Linked: <name>" so a wrong phone is noticed and can be removed from the list at once.
 * Used by: AppPasswordsSettings.
 */
import { ROW_BUTTON, Row, SAVE_BUTTON } from '@frameer/settings';
import { type AppPassword } from '@/api/appPasswordsApi';
import { linkUrl } from '@/lib/deviceLink';
import { CopyField } from './CopyField';
import { QrCode } from './QrCode';
import { usePhoneLink } from './usePhoneLink';

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

interface AddPhoneProps {
  /** Receives every list the polling reads, so the device appears in the list below as soon as it is linked. */
  onList: (list: AppPassword[]) => void;
}

export function AddPhone({ onList }: AddPhoneProps) {
  const { link, start, close } = usePhoneLink(onList);

  if (link.phase === 'idle' || link.phase === 'making') {
    return (
      <Row
        line="smartphone"
        label="Link a phone"
        hint="Back up its photos with Drift on the phone"
        control={
          <button type="button" className={SAVE_BUTTON} onClick={() => void start()} disabled={link.phase === 'making'}>
            Add a phone
          </button>
        }
      />
    );
  }

  if (link.phase === 'failed') {
    return (
      <div className="flex flex-col gap-2 px-3.5 py-3">
        <p role="alert" className="text-sm text-[var(--ink-2)]">Could not make a link code. Try again in a moment.</p>
        <div><button type="button" className={SAVE_BUTTON} onClick={() => void start()}>Try again</button></div>
      </div>
    );
  }

  if (link.phase === 'expired') {
    return (
      <section aria-label="Add a phone" className="flex flex-col gap-3 px-3.5 py-3">
        <p role="status" className="text-sm text-[var(--ink)]">This code has expired. A code works once, for five minutes.</p>
        <div className="flex gap-2">
          <button type="button" className={SAVE_BUTTON} onClick={() => void start()}>Make a new code</button>
          <button type="button" className={ROW_BUTTON} onClick={close}>Close</button>
        </div>
      </section>
    );
  }

  if (link.phase === 'claimed') {
    const detail = [link.device.model, link.device.platform].filter(Boolean).join(', ');
    return (
      <section aria-label="Add a phone" className="flex flex-col gap-3 px-3.5 py-3">
        <p role="status" className="text-sm text-[var(--ink)]">
          <strong>Linked: {link.device.name}</strong>
          {detail ? <span className="text-[var(--ink-2)]"> ({detail})</span> : null}
        </p>
        <p className="text-sm text-[var(--ink-2)]">It is in the list below. If this is not your phone, remove it there now.</p>
        <div><button type="button" className={SAVE_BUTTON} onClick={close}>Done</button></div>
      </section>
    );
  }

  const url = linkUrl(link.grant.server, link.grant.code);
  return (
    <section aria-label="Add a phone" className="flex flex-col gap-3 px-3.5 py-3">
      <p className="text-sm text-[var(--ink)]">
        Open Drift on your phone and scan this code. It links the phone to your account with full access to your Drift, and works once.
      </p>
      <div className="flex flex-wrap items-start gap-4">
        <QrCode text={url} label="QR code that links a phone to this Drift" />
        <div className="flex min-w-[200px] flex-1 flex-col gap-3">
          <CopyField label="Link" value={url} />
          <p className="text-sm text-[var(--ink-2)]" role="timer" aria-label="Time left">
            Expires in {clock(link.secondsLeft)}
          </p>
          <div><button type="button" className={ROW_BUTTON} onClick={close}>Cancel</button></div>
        </div>
      </div>
    </section>
  );
}
