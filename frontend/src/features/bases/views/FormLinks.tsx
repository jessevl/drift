/**
 * @file FormLinks.tsx
 * @description The "Public link" part of the form builder: make a link anyone can fill the form through (the address is shown once), with an optional expiry, and the form's active links with Revoke. A visitor of the link sees the questions a public form may ask (no member, relation or link questions) and can add rows, never read them.
 * Used by: the form builder.
 */
import { useEffect, useState } from 'react';
import { toastError } from '@frameer/components';
import { Select } from '@frameer/components/ui';
import { createFormLink, fetchFormLinks, updateLink, type ShareLink } from '@/api/sharingApi';
import { expiryFrom, expiryText, publicUrl } from '@/items/sharing/sharingFormat';
import { Created } from '@/items/sharing/sharingUi';
import { CONTROL } from '../fields/controls';

const BUTTON = 'h-8 rounded-md border border-[var(--line-2)] px-3 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-50';
const EXPIRY = [
  { hours: 0, label: 'Never expires' },
  { hours: 24, label: 'Expires in a day' },
  { hours: 24 * 7, label: 'Expires in a week' },
  { hours: 24 * 30, label: 'Expires in 30 days' },
];

export function FormLinks({ baseId, viewId, skipped }: { baseId: string; viewId: string; skipped: string[] }) {
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [hours, setHours] = useState(0);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetchFormLinks(baseId, viewId).then(
      (found) => live && setLinks(found),
      () => live && setLinks([]),
    );
    return () => {
      live = false;
    };
  }, [baseId, viewId]);

  const make = async () => {
    setBusy(true);
    try {
      const made = await createFormLink(baseId, viewId, expiryFrom(hours));
      setLinks((l) => [made.row, ...(l ?? [])]);
      setCreated(publicUrl(made.url));
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Could not make the link');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    try {
      const row = await updateLink(id, { revoked: true });
      setLinks((l) => (l ?? []).map((x) => (x.id === id ? row : x)));
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Could not revoke the link');
    }
  };

  const active = (links ?? []).filter((l) => l.status === 'active');
  return (
    <section aria-label="Public link" data-testid="form-links" className="flex flex-col gap-2 rounded-lg border border-[var(--line)] p-3">
      <h3 className="text-[13px] font-medium text-[var(--ink)]">Public link</h3>
      {created ? (
        <Created
          title="Form link ready"
          detail="Anyone with the link can send a response"
          label="Form link"
          url={created}
          note="Copy it now: Drift keeps only a fingerprint of the link, so it cannot show it again. You can always make a new one."
          onBack={() => setCreated(null)}
          backLabel="Back to the form"
        />
      ) : (
        <>
          <p className="text-xs text-[var(--ink-2)]">Anyone with the link can fill out this form without signing in. They add rows and cannot see any.</p>
          {skipped.length > 0 ? <p className="text-xs text-[var(--ink-2)]">Not asked through the link: {skipped.join(', ')}.</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Link expiry" value={String(hours)} onChange={(v) => setHours(Number(v))} className={`${CONTROL} h-8 w-48`}>
              {EXPIRY.map((e) => (
                <Select.Option key={e.hours} value={String(e.hours)}>
                  {e.label}
                </Select.Option>
              ))}
            </Select>
            <button type="button" disabled={busy} onClick={() => void make()} className={BUTTON}>
              Make a link
            </button>
          </div>
          {active.length > 0 ? (
            <ul className="flex flex-col gap-1" aria-label="Active form links">
              {active.map((l) => (
                <li key={l.id} data-testid="form-link" className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
                  <span className="min-w-0 flex-1 truncate">
                    Link made {new Date(l.created.replace(' ', 'T')).toLocaleDateString()} · {expiryText(l.expires)}
                  </span>
                  <button type="button" onClick={() => void revoke(l.id)} className="h-7 rounded-md px-2 text-[13px] text-[var(--coral-ink)] hover:bg-[var(--hover)]">
                    Revoke
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
