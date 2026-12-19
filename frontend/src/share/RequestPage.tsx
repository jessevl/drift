/**
 * @file RequestPage.tsx
 * @description The public page of a file request (`/r/<token>`): the title and message, the sender's name when the request asks for it, a drop zone, and a progress line for each file. Files are sent two at a time; a failed one says why and can be tried again. The sender sees nothing of what the folder holds.
 * Used by: ShareApp.
 */
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Check, RotateCcw, UploadCloud } from '@/items/icons/lucide';
import { formatBytes } from '@/lib/format';
import { MessageCard, ShareFrame } from './ShareFrame';
import { PublicError, fetchRequestMeta, type RequestMeta } from './publicApi';
import { uploadFile } from './uploadFile';

interface Entry {
  id: number;
  file: File;
  progress: number;
  status: 'queued' | 'sending' | 'done' | 'error';
  error?: string;
}

const CONCURRENCY = 2;
let counter = 0;

export function RequestPage({ token }: { token: string }) {
  const [meta, setMeta] = useState<RequestMeta | 'gone' | 'failed' | null>(null);
  const [name, setName] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [dragging, setDragging] = useState(false);
  const [nameProblem, setNameProblem] = useState(false);
  const nameId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const running = useRef(0);

  useEffect(() => {
    document.title = 'Send files · Drift';
    let live = true;
    fetchRequestMeta(token).then(
      (loaded) => live && setMeta(loaded),
      (error: unknown) => live && setMeta(error instanceof PublicError && error.unavailable ? 'gone' : 'failed'),
    );
    return () => {
      live = false;
    };
  }, [token]);

  const patch = useCallback((id: number, change: Partial<Entry>) => setEntries((all) => all.map((entry) => (entry.id === id ? { ...entry, ...change } : entry))), []);

  // Starts queued files while fewer than CONCURRENCY are sending.
  useEffect(() => {
    if (!meta || typeof meta === 'string') return;
    for (const entry of entries) {
      if (entry.status !== 'queued' || running.current >= CONCURRENCY) continue;
      running.current += 1;
      patch(entry.id, { status: 'sending' });
      uploadFile(token, name.trim(), entry.file, { signal: new AbortController().signal, onProgress: (progress) => patch(entry.id, { progress }) }).then(
        () => patch(entry.id, { status: 'done', progress: 1 }),
        (error: unknown) => patch(entry.id, { status: 'error', error: error instanceof Error ? error.message : 'The file could not be sent' }),
      ).finally(() => {
        running.current -= 1;
        setEntries((all) => [...all]);
      });
    }
  }, [entries, meta, name, token, patch]);

  const add = (files: FileList | File[]) => {
    if (typeof meta === 'string' || !meta) return;
    if (meta.requireName && name.trim() === '') {
      setNameProblem(true);
      return;
    }
    setNameProblem(false);
    const added: Entry[] = [...files].map((file) => {
      const tooBig = meta.maxFileSize > 0 && file.size > meta.maxFileSize;
      return {
        id: ++counter,
        file,
        progress: 0,
        status: tooBig ? 'error' : 'queued',
        ...(tooBig ? { error: `This file is larger than the ${formatBytes(meta.maxFileSize)} the sender accepts` } : {}),
      };
    });
    setEntries((all) => [...all, ...added]);
  };

  const onPick = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) add(event.target.files);
    event.target.value = '';
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    add(event.dataTransfer.files);
  };

  if (meta === null) {
    return (
      <ShareFrame wide={false}>
        <p role="status" aria-busy="true" className="mt-24 text-center text-sm text-[var(--ink-2)]">
          Opening the link…
        </p>
      </ShareFrame>
    );
  }
  if (meta === 'gone' || meta === 'failed') {
    return (
      <ShareFrame wide={false}>
        <MessageCard title={meta === 'gone' ? 'This link is no longer available' : 'Could not open the link'} testId="request-gone">
          {meta === 'gone' ? 'The request was closed or it expired. Ask the person who sent it for a new one.' : 'Check your connection and try again.'}
        </MessageCard>
      </ShareFrame>
    );
  }

  const sent = entries.filter((entry) => entry.status === 'done').length;
  return (
    <ShareFrame wide={false}>
      <div className="mt-8 rounded-[var(--radius-card)] border border-[var(--line)] bg-[var(--paper)] p-6 shadow-sm md:p-8">
        <h1 data-testid="request-title" className="text-[24px] font-semibold text-[var(--ink)]">
          {meta.title || 'Send files'}
        </h1>
        {meta.message ? <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-[var(--ink-2)]">{meta.message}</p> : null}

        <div className="mt-6">
          <label htmlFor={nameId} className="block text-sm font-medium text-[var(--ink)]">
            Your name{meta.requireName ? '' : ' (optional)'}
          </label>
          <input
            id={nameId}
            value={name}
            maxLength={60}
            autoComplete="name"
            onChange={(event) => setName(event.target.value)}
            aria-invalid={nameProblem}
            className="mt-1.5 h-[46px] w-full rounded-xl border border-[var(--line-2)] bg-[var(--paper)] px-4 text-base text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          />
          {nameProblem ? (
            <p role="alert" className="mt-1.5 text-sm text-[var(--coral-ink)]">
              Please tell us your name first.
            </p>
          ) : null}
        </div>

        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          data-testid="request-dropzone"
          className={`mt-5 flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-4 py-10 text-center ${dragging ? 'border-[var(--coral-line)] bg-[var(--active)]' : 'border-[var(--line-2)] bg-[var(--paper-2)]'}`}
        >
          <UploadCloud className="h-7 w-7 text-[var(--ink-2)]" strokeWidth={1.5} aria-hidden="true" />
          <p className="text-sm text-[var(--ink)]">Drop files here</p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="h-10 rounded-full bg-[var(--coral-strong)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            Choose files
          </button>
          <input ref={inputRef} type="file" multiple onChange={onPick} className="sr-only" aria-label="Files to send" data-testid="request-input" />
          {meta.maxFileSize > 0 ? <p className="text-xs text-[var(--ink-2)]">Up to {formatBytes(meta.maxFileSize)} per file</p> : null}
        </div>

        {entries.length > 0 ? (
          <section aria-label="Files" className="mt-5">
            <p role="status" data-testid="request-summary" className="mb-2 text-sm text-[var(--ink-2)]">
              {sent} of {entries.length} sent
            </p>
            <ul className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)]">
              {entries.map((entry) => (
                <li key={entry.id} data-testid="request-file" data-status={entry.status} className="flex items-center gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--ink)]">{entry.file.name}</p>
                    {entry.status === 'error' ? (
                      <p role="alert" className="text-xs text-[var(--coral-ink)]">
                        {entry.error}
                      </p>
                    ) : (
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--paper-3)]" role="progressbar" aria-label={`Sending ${entry.file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(entry.progress * 100)}>
                        <div className="h-full rounded-full bg-[var(--coral-strong)] transition-[width]" style={{ width: `${Math.round(entry.progress * 100)}%` }} />
                      </div>
                    )}
                  </div>
                  <span className="flex-none text-xs tabular-nums text-[var(--ink-2)]">{formatBytes(entry.file.size)}</span>
                  {entry.status === 'done' ? <Check className="h-4 w-4 flex-none text-[var(--ink)]" aria-label="Sent" /> : null}
                  {entry.status === 'error' && entry.file.size <= (meta.maxFileSize || Infinity) ? (
                    <button type="button" aria-label={`Try ${entry.file.name} again`} onClick={() => patch(entry.id, { status: 'queued', progress: 0 })} className="flex h-8 w-8 flex-none items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </ShareFrame>
  );
}
