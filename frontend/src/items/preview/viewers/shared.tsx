/**
 * @file shared.tsx
 * @description Small parts every viewer uses: a centered message with an optional Download link, and the loading line.
 * Used by: the viewers and the generic file card.
 */
import type { ReactNode } from 'react';
import { Download } from '@/items/icons/lucide';
import type { FileSource } from '../useFileSource';
import { OUTLINED_LINK } from './helpers';

/** A quiet message in the middle of a viewer, with a Download link when the file can still be saved. */
export function ViewerMessage({ children, source, testId }: { children: ReactNode; source?: FileSource | undefined; testId?: string }) {
  return (
    <div role="status" data-testid={testId ?? 'viewer-message'} className="mx-auto flex h-full min-h-[96px] w-full max-w-[420px] flex-col rounded-[18px] bg-[var(--paper)] items-center justify-center gap-3 p-4 text-center text-sm text-[var(--ink-2)]">
      <p>{children}</p>
      {source ? (
        <a href={source.downloadUrl} download={source.name} className={OUTLINED_LINK}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </a>
      ) : null}
    </div>
  );
}

export function ViewerLoading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p role="status" aria-busy="true" className="flex h-full min-h-[96px] w-full items-center justify-center p-4 text-sm text-[var(--ink-2)]">
      {label}
    </p>
  );
}
