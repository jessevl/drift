/**
 * @file RequestPanel.tsx
 * @description The "Request files" tab of the share dialog (folders only): the folder's file requests with Revoke, a card that makes a new one (title, message, ask for a name, size cap, expiry) and a confirmation with the address and Copy once it is made.
 * Used by: ShareDialog.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Input, Textarea, toastError, toastSuccess } from '@frameer/components';
import { createRequest, fetchFolderRequests, removeRequest, updateRequest, type FileRequest } from '@/api/sharingApi';
import type { Item } from '@/items/types';
import { relativeTime } from '@/lib/format';
import { EXPIRY_CHOICES, expiryFrom, publicUrl, requestSummary } from './sharingFormat';
import { Created, OptionRow, RowOption, RowSelect, StatusChip, Switch } from './sharingUi';

const message = (error: unknown, fallback: string): string => (error instanceof Error && error.message ? error.message : fallback);
const MB = 1024 * 1024;
// 32 px with a pointer; a real 44 px target on touch, with negative margins so the rows keep their spacing.
const GHOST = 'h-8 pointer-coarse:-my-1.5 pointer-coarse:h-11 rounded-full px-3 text-sm font-medium outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';

export function RequestPanel({ item }: { item: Item }) {
  const [requests, setRequests] = useState<FileRequest[] | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [requireName, setRequireName] = useState(true);
  const [maxMb, setMaxMb] = useState('');
  const [hours, setHours] = useState(24 * 7);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    fetchFolderRequests(item.id).then(setRequests, () => setRequests([]));
  }, [item.id]);
  useEffect(load, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const made = await createRequest(item.id, {
        title: title.trim(),
        message: note.trim(),
        requireName,
        maxFileSize: maxMb ? Math.round(Number(maxMb) * MB) : 0,
        expires: expiryFrom(hours),
      });
      setCreated(publicUrl(made.url));
      load();
    } catch (error) {
      toastError(message(error, 'Could not create the request'));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (request: FileRequest) => {
    try {
      await updateRequest(request.id, { revoked: true });
      toastSuccess('Request closed');
      load();
    } catch (error) {
      toastError(message(error, 'Could not close the request'));
    }
  };

  const remove = async (request: FileRequest) => {
    try {
      await removeRequest(request.id);
      load();
    } catch (error) {
      toastError(message(error, 'Could not remove the request'));
    }
  };

  if (created) {
    return (
      <Created
        title="Request ready"
        detail={`Anyone with the link can send files into “${item.name}”`}
        label="Request link"
        url={created}
        note="Copy it now: Drift keeps only a fingerprint of the link, so it cannot show it again. You can always make a new request."
        onBack={() => setCreated(null)}
        backLabel="Back to requests"
      />
    );
  }

  return (
    <div className="flex flex-col">
      <p className="px-[22px] pb-3 text-sm text-[var(--ink-2)]">Anyone with the link can send files into “{item.name}” without an account. They cannot see what is in it.</p>
      <form onSubmit={(event) => void submit(event)} aria-label="New file request" className="mx-3 mb-3 flex flex-col gap-3 rounded-[18px] border border-[var(--line)] bg-[var(--paper-2)] px-3.5 pb-3.5 pt-4">
        <Input label="Title" value={title} maxLength={200} placeholder="Send us your photos" onChange={(event) => setTitle(event.target.value)} />
        <Textarea label="Message" value={note} maxLength={2000} rows={3} onChange={(event) => setNote(event.target.value)} />
        <div className="flex flex-col">
          <OptionRow icon={null} label="Ask for their name" onToggle={() => setRequireName(!requireName)}>
            <Switch label="Ask for their name" checked={requireName} onChange={setRequireName} />
          </OptionRow>
          <OptionRow icon={null} label="Largest file (MB)">
            <input
              type="number"
              min={0}
              inputMode="numeric"
              aria-label="Largest file (MB)"
              placeholder="No limit"
              value={maxMb}
              onChange={(event) => setMaxMb(event.target.value)}
              className="h-8 w-28 rounded-[9px] border border-[var(--line-2)] bg-[var(--paper)] px-2.5 text-right text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            />
          </OptionRow>
          <OptionRow icon={null} label="Closes">
            <RowSelect label="Closes" value={hours} onChange={(value) => setHours(Number(value))}>
              {EXPIRY_CHOICES.map((choice) => (
                <RowOption key={choice.hours} value={choice.hours}>
                  {choice.label}
                </RowOption>
              ))}
            </RowSelect>
          </OptionRow>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="flex h-10 items-center rounded-full bg-[var(--coral-strong)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] outline-none hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 disabled:opacity-60"
          >
            Create request
          </button>
        </div>
      </form>

      <section aria-label="Existing requests" className="flex flex-col gap-2 px-[22px] pb-5">
        <h3 className="pb-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Requests for this folder</h3>
        {requests === null ? <p className="text-sm text-[var(--ink-2)]">Loading…</p> : null}
        {requests?.length === 0 ? <p className="text-sm text-[var(--ink-2)]">No requests yet.</p> : null}
        <ul className="flex flex-col gap-2">
          {requests?.map((request) => (
            <li key={request.id} data-testid="file-request-row" className="flex items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-2">
                  <StatusChip status={request.status} />
                  <span className="text-xs text-[var(--ink-2)]">Made {relativeTime(request.created)}</span>
                </span>
                <span className="text-[12.5px] leading-5 text-[var(--ink-2)]">{requestSummary(request)}</span>
              </div>
              {request.status === 'active' ? (
                <button type="button" onClick={() => void revoke(request)} className={`${GHOST} text-[var(--coral-ink)]`}>
                  Close
                </button>
              ) : (
                <button type="button" onClick={() => void remove(request)} className={`${GHOST} text-[var(--ink-2)]`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
